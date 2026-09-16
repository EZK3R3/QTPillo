"""Test del pipeline con señales determinísticas.

Verifica la fusión de mediciones determinísticas, métricas de estados de familia,
y el gate fijo de cuatro señales.
"""

import pytest

from qtpillo_pixelguard.contratos import (
    SENALES_BLOQUEO_FIJO,
    ResultadoInvalido,
    HechosInspeccion,
    HechosCaptura,
    HechosExif,
    HechosC2PA,
)
from qtpillo_pixelguard.senales import (
    evaluar_integridad,
    evaluar_captura,
    evaluar_exif,
    evaluar_c2pa,
    fusionar_mediciones,
    metricas_estados_familias,
    calcular_estado_familia,
)
from qtpillo_pixelguard.perfil import cargar_perfil
from qtpillo_pixelguard.pipeline import componer_corrida
from test_frontera_contractual import EV1, mediciones_evidencia, perfil_valido


class TestFusionMediciones:
    """Tests de fusión de mediciones sin colisiones."""

    def test_fusionar_mediciones_sin_conflicto(self):
        """Fusionar mediciones de dos productores sin colisión."""
        existentes = {
            "e1": [
                {"clave": "formato_valido", "familia": "calidad", "estado": "evaluada", "valor_bool": True},
            ]
        }
        nuevas = {
            "e1": [
                {"clave": "hash_coincide", "familia": "captura", "estado": "evaluada", "valor_bool": True},
            ]
        }
        
        resultado = fusionar_mediciones(existentes, nuevas)
        
        assert len(resultado["e1"]) == 2
        claves = {m["clave"] for m in resultado["e1"]}
        assert claves == {"formato_valido", "hash_coincide"}

    def test_fusionar_mediciones_con_colision_lanza_error(self):
        """Fusionar mediciones con colisión de señales lanza error."""
        existentes = {
            "e1": [
                {"clave": "formato_valido", "familia": "calidad", "estado": "evaluada", "valor_bool": True},
            ]
        }
        nuevas = {
            "e1": [
                {"clave": "formato_valido", "familia": "calidad", "estado": "evaluada", "valor_bool": False},
            ]
        }
        
        with pytest.raises(ResultadoInvalido, match="colisión"):
            fusionar_mediciones(existentes, nuevas)

    def test_fusionar_preserva_multiples_evidencias(self):
        """Fusionar mediciones de múltiples evidencias."""
        existentes = {
            "e1": [{"clave": "s1", "familia": "f1", "estado": "evaluada"}],
            "e2": [{"clave": "s2", "familia": "f2", "estado": "evaluada"}],
        }
        nuevas = {
            "e1": [{"clave": "s3", "familia": "f3", "estado": "evaluada"}],
            "e2": [{"clave": "s4", "familia": "f4", "estado": "evaluada"}],
        }
        
        resultado = fusionar_mediciones(existentes, nuevas)
        
        assert len(resultado["e1"]) == 2
        assert len(resultado["e2"]) == 2
        assert {m["clave"] for m in resultado["e1"]} == {"s1", "s3"}
        assert {m["clave"] for m in resultado["e2"]} == {"s2", "s4"}


class TestEstadosFamilia:
    """Tests de cálculo de estados de familia."""

    def test_estado_evaluada(self):
        """Estado evaluada cuando todas las señales están evaluadas."""
        mediciones = [
            {"estado": "evaluada", "valor_bool": True},
            {"estado": "evaluada", "valor_bool": False},
        ]
        assert calcular_estado_familia(mediciones) == "evaluada"

    def test_estado_fallida_precedencia(self):
        """Estado fallida tiene precedencia sobre evaluada."""
        mediciones = [
            {"estado": "evaluada", "valor_bool": True},
            {"estado": "fallida", "motivo_omision": "error_modelo"},
        ]
        assert calcular_estado_familia(mediciones) == "fallida"

    def test_estado_omitida(self):
        """Estado omitida cuando todas están omitidas."""
        mediciones = [
            {"estado": "omitida", "motivo_omision": "dato_ausente"},
            {"estado": "omitida", "motivo_omision": "dato_ausente"},
        ]
        assert calcular_estado_familia(mediciones) == "omitida"

    def test_estado_fallida_tiene_precedencia_sobre_omitida(self):
        """Estado fallida tiene precedencia sobre omitida."""
        mediciones = [
            {"estado": "omitida", "motivo_omision": "dato_ausente"},
            {"estado": "fallida", "motivo_omision": "error_modelo"},
        ]
        assert calcular_estado_familia(mediciones) == "fallida"


class TestMetricasEstadosFamilias:
    """Tests de métricas escalares de estados de familia."""

    def test_metricas_estados_familias_integridad(self):
        """Calcular métricas de estado para familia integridad."""
        mediciones_por_evidencia = {
            "e1": [
                {"clave": "formato_valido", "familia": "integridad", "estado": "evaluada", "valor_bool": True},
                {"clave": "tamano_valido", "familia": "integridad", "estado": "evaluada", "valor_bool": True},
            ]
        }
        familias_por_senal = {
            "formato_valido": "integridad",
            "tamano_valido": "integridad",
        }
        
        metricas = metricas_estados_familias(mediciones_por_evidencia, familias_por_senal)
        
        assert "familia_integridad_estado" in metricas
        assert metricas["familia_integridad_estado"] == "evaluada"

    def test_metricas_estados_familias_multiples_familias(self):
        """Calcular métricas para múltiples familias."""
        mediciones_por_evidencia = {
            "e1": [
                {"clave": "formato_valido", "familia": "integridad", "estado": "evaluada"},
                {"clave": "hash_coincide", "familia": "captura", "estado": "evaluada"},
                {"clave": "exif_consistente", "familia": "exif", "estado": "omitida"},
            ]
        }
        familias_por_senal = {
            "formato_valido": "integridad",
            "hash_coincide": "captura",
            "exif_consistente": "exif",
        }
        
        metricas = metricas_estados_familias(mediciones_por_evidencia, familias_por_senal)
        
        assert metricas["familia_integridad_estado"] == "evaluada"
        assert metricas["familia_captura_estado"] == "evaluada"
        assert metricas["familia_exif_estado"] == "omitida"


class TestPipelineConSenalesDeterministicas:
    """Tests de integración del pipeline con señales determinísticas."""

    def test_pipeline_recibe_mediciones_deterministicas(self):
        """El pipeline puede recibir mediciones determinísticas pre-evaluadas."""
        perfil_payload = perfil_valido()
        perfil_payload["pipeline"]["etapas"].insert(1, "exif_gps")
        perfil = cargar_perfil(perfil_payload)
        mediciones = {EV1: mediciones_evidencia()}
        metricas = metricas_estados_familias(mediciones)

        resultado = componer_corrida(
            perfil,
            mediciones,
            ejecutores={},
            metricas_deterministicas=metricas,
        )

        assert isinstance(resultado, dict)
        claves = {senal["clave"] for senal in resultado["evidencias"][0]["senales"]}
        assert {
            "hash_coincide",
            "captura_en_vivo",
            "precision_gps",
            "exif_consistente",
            "c2pa_valida",
        } <= claves
        por_etapa = {etapa["etapa"]: etapa for etapa in resultado["etapas"]}
        assert por_etapa["integridad"]["metricas"]["familia_captura_estado"] == "evaluada"
        assert por_etapa["exif_gps"]["metricas"]["familia_exif_estado"] == "evaluada"

    def test_pipeline_preserva_bloqueante_false_para_gate_worker(self):
        """La composición no pierde el false que el gate Worker debe bloquear."""
        perfil = cargar_perfil(perfil_valido())
        mediciones = mediciones_evidencia(sobreescribir={"hash_coincide": False})

        resultado = componer_corrida(
            perfil,
            {EV1: mediciones},
            ejecutores={},
        )

        assert isinstance(resultado, dict)
        hash_salida = next(
            senal
            for senal in resultado["evidencias"][0]["senales"]
            if senal["clave"] == "hash_coincide"
        )
        assert hash_salida["valor_bool"] is False


class TestSenalesBloqueoFijo:
    """Tests específicos del gate fijo de bloqueo."""

    def test_constante_bloqueo_fijo_es_frozenset(self):
        """SENALES_BLOQUEO_FIJO es inmutable."""
        assert isinstance(SENALES_BLOQUEO_FIJO, frozenset)

    def test_constante_bloqueo_fijo_contiene_cuatro(self):
        """SENALES_BLOQUEO_FIJO contiene exactamente cuatro señales."""
        assert SENALES_BLOQUEO_FIJO == {
            "formato_valido",
            "tamano_valido",
            "dimensiones_validas",
            "hash_coincide",
        }

    def test_evaluar_integridad_produce_tres_senales_basicas(self):
        """Integridad produce tres de las cuatro señales del gate."""
        hecho = HechosInspeccion(
            estado="valida",
            formato="jpeg",
            mime="image/jpeg",
            tamano_bytes=1024,
            ancho_px=800,
            alto_px=600,
            legible=True,
            origen_dato="simulado",
        )
        mediciones = evaluar_integridad(hecho)
        claves = {m["clave"] for m in mediciones}
        
        # Tres señales de integridad
        assert "formato_valido" in claves
        assert "tamano_valido" in claves
        assert "dimensiones_validas" in claves
        
        # hash_coincide NO está en integridad
        assert "hash_coincide" not in claves

    def test_evaluar_captura_produce_hash_coincide(self):
        """Captura produce hash_coincide."""
        # Hash SHA-256 válido (64 caracteres hexadecimales)
        hash_valido = "a" * 64
        hechos = HechosCaptura(
            hash_cliente=hash_valido,
            hash_servidor=hash_valido,
            hash_recibido=hash_valido,
        )
        config = {
            "clientes_compatibles": ["qtpillo-pwa"],
            "bandas_precision_gps": [
                {"nombre": "fina", "max_m": 10},
                {"nombre": "aceptable", "max_m": 50},
            ]
        }
        mediciones = evaluar_captura(hechos, config)
        claves = {m["clave"] for m in mediciones}
        
        assert "hash_coincide" in claves


class TestEvaluadoresPuros:
    """Tests de los evaluadores puros de señales determinísticas."""

    def test_evaluar_captura_con_hashes_iguales(self):
        """hash_coincide es True cuando los tres hashes son iguales."""
        hash_valido = "a" * 64
        hechos = HechosCaptura(
            hash_cliente=hash_valido,
            hash_servidor=hash_valido,
            hash_recibido=hash_valido,
        )
        config = {
            "clientes_compatibles": ["qtpillo-pwa"],
            "bandas_precision_gps": [
                {"nombre": "fina", "max_m": 10},
            ]
        }
        mediciones = evaluar_captura(hechos, config)
        
        hash_med = next(m for m in mediciones if m["clave"] == "hash_coincide")
        assert hash_med["estado"] == "evaluada"
        assert hash_med["valor_bool"] is True

    def test_evaluar_captura_con_hashes_diferentes(self):
        """hash_coincide es False cuando los hashes difieren."""
        hash1 = "a" * 64
        hash2 = "b" * 64
        hechos = HechosCaptura(
            hash_cliente=hash1,
            hash_servidor=hash2,  # Diferente
            hash_recibido=hash1,
        )
        config = {
            "clientes_compatibles": ["qtpillo-pwa"],
            "bandas_precision_gps": [{"nombre": "fina", "max_m": 10}]
        }
        mediciones = evaluar_captura(hechos, config)
        
        hash_med = next(m for m in mediciones if m["clave"] == "hash_coincide")
        assert hash_med["estado"] == "evaluada"
        assert hash_med["valor_bool"] is False

    def test_evaluar_captura_sin_hashes(self):
        """hash_coincide es None cuando faltan hashes."""
        hechos = HechosCaptura(
            hash_cliente=None,
            hash_servidor=None,
            hash_recibido=None,
        )
        config = {
            "clientes_compatibles": ["qtpillo-pwa"],
            "bandas_precision_gps": [{"nombre": "fina", "max_m": 10}]
        }
        mediciones = evaluar_captura(hechos, config)
        
        hash_med = next(m for m in mediciones if m["clave"] == "hash_coincide")
        assert hash_med["estado"] == "omitida"
        assert hash_med["valor_bool"] is None
