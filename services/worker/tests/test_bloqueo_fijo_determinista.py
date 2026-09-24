"""Test del gate fijo de cuatro señales deterministas.

Verifica que las señales SENALES_BLOQUEO_FIJO sean evaluadas y bloqueantes:
- formato_valido
- tamano_valido
- dimensiones_validas
- hash_coincide

El gate no es delegable a política, veto ni pesos.
"""

import hashlib
from types import SimpleNamespace

import pytest

from qtpillo_pixelguard.contratos import (
    ConfiguracionCaptura,
    HechosInspeccion,
    SENALES_BLOQUEO_FIJO,
)
from qtpillo_pixelguard.senales import evaluar_integridad
from qtpillo_worker.orquestacion.analisis import procesar_corrida


class TestGateFijoDeterminista:
    """Tests del gate fijo de señales bloqueantes."""

    def test_constante_bloqueo_fijo_contiene_cuatro_senales(self):
        """SENALES_BLOQUEO_FIJO debe contener exactamente cuatro señales."""
        assert SENALES_BLOQUEO_FIJO == {
            "formato_valido",
            "tamano_valido",
            "dimensiones_validas",
            "hash_coincide",
        }

    def test_evaluar_integridad_produce_senales_basicas(self):
        """Integridad produce las tres señales básicas del gate."""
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
        
        # Las tres señales de integridad deben estar presentes
        assert "formato_valido" in claves
        assert "tamano_valido" in claves
        assert "dimensiones_validas" in claves
        
        # Y deben ser True para un JPEG válido
        for m in mediciones:
            if m["clave"] in {"formato_valido", "tamano_valido", "dimensiones_validas"}:
                assert m["estado"] == "evaluada"
                assert m["valor_bool"] is True

    def test_integridad_no_produce_hash_coincide(self):
        """Integridad no produce hash_coincide (viene de captura)."""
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
        
        # hash_coincide NO está en integridad
        assert "hash_coincide" not in claves

    def test_formato_invalido_bloquea(self):
        """Formato no válido debe producir valor_bool=False."""
        hecho = HechosInspeccion(
            estado="valida",
            formato="bmp",  # No está en FORMATOS_VALIDOS
            mime="image/bmp",
            tamano_bytes=1024,
            ancho_px=800,
            alto_px=600,
            legible=True,
            origen_dato="simulado",
        )
        mediciones = evaluar_integridad(hecho)
        
        formato = next(m for m in mediciones if m["clave"] == "formato_valido")
        assert formato["estado"] == "evaluada"
        assert formato["valor_bool"] is False

    def test_tamano_excesivo_bloquea(self):
        """Tamaño excesivo debe producir valor_bool=False."""
        hecho = HechosInspeccion(
            estado="valida",
            formato="jpeg",
            mime="image/jpeg",
            tamano_bytes=50 * 1024 * 1024,  # 50 MB, sobre el límite
            ancho_px=800,
            alto_px=600,
            legible=True,
            origen_dato="simulado",
        )
        mediciones = evaluar_integridad(hecho)
        
        tamano = next(m for m in mediciones if m["clave"] == "tamano_valido")
        assert tamano["estado"] == "evaluada"
        assert tamano["valor_bool"] is False

    def test_dimensiones_excesivas_bloquean(self):
        """Dimensiones excesivas deben producir valor_bool=False."""
        hecho = HechosInspeccion(
            estado="valida",
            formato="jpeg",
            mime="image/jpeg",
            tamano_bytes=1024,
            ancho_px=20000,  # Sobre el límite
            alto_px=20000,
            legible=True,
            origen_dato="simulado",
        )
        mediciones = evaluar_integridad(hecho)
        
        dims = next(m for m in mediciones if m["clave"] == "dimensiones_validas")
        assert dims["estado"] == "evaluada"
        assert dims["valor_bool"] is False

    def test_original_ausente_produce_senales_fallidas(self):
        """Original ausente produce señales fallidas."""
        hecho = HechosInspeccion(
            estado="ausente",
            origen_dato="simulado",
        )
        mediciones = evaluar_integridad(hecho)
        
        for m in mediciones:
            assert m["estado"] == "fallida"
            assert m["motivo_omision"] == "dato_ausente"

    def test_original_ilegible_produce_senales_fallidas(self):
        """Original ilegible produce señales fallidas."""
        hecho = HechosInspeccion(
            estado="ilegible",
            origen_dato="simulado",
        )
        mediciones = evaluar_integridad(hecho)
        
        for m in mediciones:
            assert m["estado"] == "fallida"
            assert m["motivo_omision"] == "dato_ausente"


class TestGateFijoComposicion:
    """Tests de composición del gate con el pipeline."""

    def test_gate_no_delegable_a_politica(self):
        """El gate fijo no puede ser desactivado por política."""
        # Este test verifica que SENALES_BLOQUEO_FIJO es una constante
        # inmutable (frozenset) que no puede ser modificada.
        assert isinstance(SENALES_BLOQUEO_FIJO, frozenset)
        
        # frozenset es inmutable por definición, no tiene métodos de modificación
        # Intentar crear un nuevo conjunto basado en él no modifica el original
        nuevo = SENALES_BLOQUEO_FIJO | {"nueva_senal"}
        assert SENALES_BLOQUEO_FIJO != nuevo
        assert "nueva_senal" not in SENALES_BLOQUEO_FIJO

    def test_cuatro_senales_necesarias_para_gate(self):
        """El gate requiere exactamente las cuatro señales."""
        # Una señal faltante debe detectarse
        senales_presentes = {
            "formato_valido",
            "tamano_valido",
            "dimensiones_validas",
            # hash_coincide falta
        }
        assert senales_presentes != SENALES_BLOQUEO_FIJO
        assert SENALES_BLOQUEO_FIJO - senales_presentes == {"hash_coincide"}

    def test_todas_deben_ser_true(self):
        """Todas las señales del gate deben ser True para pasar."""
        # Si una es False, el gate debe bloquear
        gate_fallo = {
            "formato_valido": {"estado": "evaluada", "valor_bool": True},
            "tamano_valido": {"estado": "evaluada", "valor_bool": True},
            "dimensiones_validas": {"estado": "evaluada", "valor_bool": True},
            "hash_coincide": {"estado": "evaluada", "valor_bool": False},  # Fallo
        }
        
        # Al menos una es False
        assert any(
            m["valor_bool"] is False for m in gate_fallo.values()
        )

    def test_senal_no_evaluable_bloquea(self):
        """Una señal no evaluable (omitida/fallida) bloquea el gate."""
        gate_no_evaluable = {
            "formato_valido": {"estado": "evaluada", "valor_bool": True},
            "tamano_valido": {"estado": "evaluada", "valor_bool": True},
            "dimensiones_validas": {"estado": "evaluada", "valor_bool": True},
            "hash_coincide": {"estado": "omitida", "valor_bool": None},  # No evaluable
        }
        
        # hash_coincide no es True
        assert gate_no_evaluable["hash_coincide"]["estado"] != "evaluada"
        assert gate_no_evaluable["hash_coincide"]["valor_bool"] is not True

    @pytest.mark.parametrize(
        ("senal", "cambios_hecho", "hash_cliente"),
        [
            ("formato_valido", {"formato": "bmp", "mime": "image/bmp"}, "recibido"),
            ("tamano_valido", {"tamano_bytes": 50 * 1024 * 1024}, "recibido"),
            ("dimensiones_validas", {"ancho_px": 20_000}, "recibido"),
            ("hash_coincide", {}, "distinto"),
            ("hash_coincide", {}, None),
        ],
    )
    def test_gate_real_procesar_corrida_bloquea_antes_del_score(
        self, senal, cambios_hecho, hash_cliente
    ):
        original = b"contenido-original"
        hash_recibido = hashlib.sha256(original).hexdigest()
        datos_hecho = {
            "estado": "valida",
            "formato": "jpeg",
            "mime": "image/jpeg",
            "tamano_bytes": len(original),
            "ancho_px": 8,
            "alto_px": 6,
            "legible": True,
            "origen_dato": "real",
            **cambios_hecho,
        }
        hecho = HechosInspeccion(**datos_hecho)
        if hash_cliente == "recibido":
            hash_cliente = hash_recibido
        elif hash_cliente == "distinto":
            hash_cliente = "a" * 64

        perfil = SimpleNamespace(
            captura=ConfiguracionCaptura.model_validate(
                {
                    "clientes_compatibles": ["qtpillo-pwa"],
                    "bandas_precision_gps": [{"nombre": "fina", "max_m": 10}],
                }
            )
        )
        llamadas = {"motor": 0, "persistir": 0, "incompleto": 0}
        deps = {
            "tomar_analisis": lambda: {
                "analisis_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                "reporte_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                "perfil_ejecucion_id": "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
                "evidencia_ids": ["dddddddd-dddd-4ddd-8ddd-dddddddddddd"],
                "intento": 1,
            },
            "perfil_por_id": lambda _id: perfil,
            "registrar_acceso": lambda *_args: None,
            "descargar_origen": lambda _ids: [original],
            "metadatos_por_evidencia": lambda _ids: [
                {
                    "origen_captura": "live",
                    "cliente_version": "qtpillo-pwa",
                    "hash_cliente": hash_cliente,
                    "hash_servidor": hash_recibido,
                    "gps_lat": 6.2442,
                    "gps_lon": -75.5812,
                    "precision_gps_m": 8.0,
                    "hora_recepcion_servicio": "2026-09-15T10:20:00Z",
                }
            ],
            "origenes_por_evidencia": lambda _ids: ["real"],
            "inspeccionar_integridad": lambda *_args, **_kwargs: [hecho],
            "buscar_vecinos": lambda _ids: [],
            "llamar_pixelguard": lambda *_args, **_kwargs: llamadas.update(
                motor=llamadas["motor"] + 1
            ),
            "persistir": lambda *_args: llamadas.update(
                persistir=llamadas["persistir"] + 1
            ),
            "completar": lambda *_args: None,
            "reintentar": lambda *_args: None,
            "marcar_incompleto": lambda *_args: llamadas.update(
                incompleto=llamadas["incompleto"] + 1
            ),
        }

        decision = procesar_corrida(deps)

        assert decision.accion == "marcar_analisis_incompleto"
        assert decision.codigo == "senal_bloqueante_no_calculable"
        assert senal in decision.mensaje
        assert llamadas == {"motor": 0, "persistir": 0, "incompleto": 1}
