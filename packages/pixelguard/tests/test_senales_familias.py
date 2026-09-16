"""Tests de estados de familia y fusión de mediciones (Task 2 CA3).

Verifica que:
- calcular_estado_familia aplica precedencia correcta
- fusionar_mediciones rechaza colisiones
- metricas_estados_familias produce métricas escalares válidas
"""

import pytest

from qtpillo_pixelguard.contratos import ResultadoInvalido
from qtpillo_pixelguard.senales.familia import (
    calcular_estado_familia,
    fusionar_mediciones,
    metricas_estados_familias,
    FAMILIAS_DETERMINISTAS,
    METRICAS_ESTADO_FAMILIA,
)


class TestCalcularEstadoFamilia:
    """Tests de cálculo de estado de familia."""

    def test_happy_path_evaluada(self):
        """Todas evaluadas → estado evaluada."""
        mediciones = [
            {"clave": "formato_valido", "estado": "evaluada"},
            {"clave": "tamano_valido", "estado": "evaluada"},
        ]
        assert calcular_estado_familia(mediciones) == "evaluada"

    def test_happy_path_omitida(self):
        """Todas omitidas → estado omitida."""
        mediciones = [
            {"clave": "hash_coincide", "estado": "omitida", "motivo_omision": "dato_ausente"},
            {"clave": "captura_en_vivo", "estado": "omitida", "motivo_omision": "dato_ausente"},
        ]
        assert calcular_estado_familia(mediciones) == "omitida"

    def test_precedencia_fallida_sobre_evaluada(self):
        """Una fallida + otras evaluadas → estado fallida."""
        mediciones = [
            {"clave": "formato_valido", "estado": "evaluada"},
            {"clave": "tamano_valido", "estado": "fallida", "motivo_omision": "recurso_no_accesible"},
        ]
        assert calcular_estado_familia(mediciones) == "fallida"

    def test_precedencia_fallida_sobre_omitida(self):
        """Una fallida + otras omitidas → estado fallida."""
        mediciones = [
            {"clave": "formato_valido", "estado": "omitida", "motivo_omision": "dato_ausente"},
            {"clave": "tamano_valido", "estado": "fallida", "motivo_omision": "recurso_no_accesible"},
        ]
        assert calcular_estado_familia(mediciones) == "fallida"

    def test_precedencia_evaluada_sobre_omitida(self):
        """Una evaluada + otras omitidas → estado evaluada."""
        mediciones = [
            {"clave": "formato_valido", "estado": "evaluada"},
            {"clave": "tamano_valido", "estado": "omitida", "motivo_omision": "dato_ausente"},
        ]
        assert calcular_estado_familia(mediciones) == "evaluada"

    def test_error_sin_mediciones(self):
        """Sin mediciones → ResultadoInvalido."""
        with pytest.raises(ResultadoInvalido) as exc_info:
            calcular_estado_familia([])
        assert "familia sin mediciones" in str(exc_info.value)

    def test_error_estado_invalido(self):
        """Estado no reconocido → ResultadoInvalido."""
        mediciones = [
            {"clave": "formato_valido", "estado": "invalido"},
        ]
        with pytest.raises(ResultadoInvalido) as exc_info:
            calcular_estado_familia(mediciones)
        assert "estado de medición inválido" in str(exc_info.value)


class TestFusionarMediciones:
    """Tests de fusión de mediciones."""

    def test_happy_path_sin_solapamiento(self):
        """Fusionar sin colisiones."""
        existentes = {
            "ev-1": [{"clave": "formato_valido", "estado": "evaluada"}],
        }
        nuevas = {
            "ev-1": [{"clave": "tamano_valido", "estado": "evaluada"}],
            "ev-2": [{"clave": "formato_valido", "estado": "evaluada"}],
        }
        resultado = fusionar_mediciones(existentes, nuevas)
        
        assert len(resultado["ev-1"]) == 2
        assert len(resultado["ev-2"]) == 1
        claves_ev1 = {m["clave"] for m in resultado["ev-1"]}
        assert claves_ev1 == {"formato_valido", "tamano_valido"}

    def test_error_colision_misma_senal(self):
        """Dos productores para la misma señal → ResultadoInvalido."""
        existentes = {
            "ev-1": [{"clave": "formato_valido", "estado": "evaluada"}],
        }
        nuevas = {
            "ev-1": [{"clave": "formato_valido", "estado": "evaluada"}],
        }
        with pytest.raises(ResultadoInvalido) as exc_info:
            fusionar_mediciones(existentes, nuevas)
        assert "colisión de señal" in str(exc_info.value)
        assert "formato_valido" in str(exc_info.value)

    def test_happy_path_evidencias_distintas(self):
        """Misma señal en evidencias distintas → permitido."""
        existentes = {
            "ev-1": [{"clave": "formato_valido", "estado": "evaluada"}],
        }
        nuevas = {
            "ev-2": [{"clave": "formato_valido", "estado": "evaluada"}],
        }
        resultado = fusionar_mediciones(existentes, nuevas)
        
        assert len(resultado) == 2
        assert resultado["ev-1"][0]["clave"] == "formato_valido"
        assert resultado["ev-2"][0]["clave"] == "formato_valido"


class TestMetricasEstadosFamilias:
    """Tests de métricas escalares de estados de familias."""

    def test_happy_path_cuatro_familias_evaluadas(self):
        """Cuatro familias evaluadas → cuatro métricas escalares."""
        mediciones = {
            "ev-1": [
                {"clave": "formato_valido", "estado": "evaluada"},
                {"clave": "hash_coincide", "estado": "evaluada"},
                {"clave": "exif_consistente", "estado": "evaluada"},
                {"clave": "c2pa_valida", "estado": "evaluada"},
            ],
        }
        familias = {
            "formato_valido": "integridad",
            "hash_coincide": "captura",
            "exif_consistente": "exif",
            "c2pa_valida": "c2pa",
        }
        metricas = metricas_estados_familias(mediciones, familias)
        
        assert "familia_integridad_estado" in metricas
        assert "familia_captura_estado" in metricas
        assert "familia_exif_estado" in metricas
        assert "familia_c2pa_estado" in metricas
        assert metricas["familia_integridad_estado"] == "evaluada"
        assert metricas["familia_captura_estado"] == "evaluada"
        assert metricas["familia_exif_estado"] == "evaluada"
        assert metricas["familia_c2pa_estado"] == "evaluada"

    def test_mezcla_estados_familias(self):
        """Diferentes estados por familia."""
        mediciones = {
            "ev-1": [
                {"clave": "formato_valido", "estado": "evaluada"},
                {"clave": "hash_coincide", "estado": "fallida", "motivo_omision": "recurso_no_accesible"},
                {"clave": "exif_consistente", "estado": "omitida", "motivo_omision": "dato_ausente"},
                {"clave": "c2pa_valida", "estado": "evaluada"},
            ],
        }
        familias = {
            "formato_valido": "integridad",
            "hash_coincide": "captura",
            "exif_consistente": "exif",
            "c2pa_valida": "c2pa",
        }
        metricas = metricas_estados_familias(mediciones, familias)
        
        assert metricas["familia_integridad_estado"] == "evaluada"
        assert metricas["familia_captura_estado"] == "fallida"
        assert metricas["familia_exif_estado"] == "omitida"
        assert metricas["familia_c2pa_estado"] == "evaluada"

    def test_familia_sin_mediciones_no_aparece(self):
        """Familia sin mediciones → no aparece en métricas."""
        mediciones = {
            "ev-1": [
                {"clave": "formato_valido", "estado": "evaluada"},
            ],
        }
        familias = {
            "formato_valido": "integridad",
        }
        metricas = metricas_estados_familias(mediciones, familias)
        
        assert "familia_integridad_estado" in metricas
        assert "familia_captura_estado" not in metricas
        assert "familia_exif_estado" not in metricas
        assert "familia_c2pa_estado" not in metricas


class TestConstantes:
    """Tests de constantes y contratos."""

    def test_familias_deterministas_definidas(self):
        """Las cuatro familias deterministas están definidas."""
        assert len(FAMILIAS_DETERMINISTAS) == 4
        assert "integridad" in FAMILIAS_DETERMINISTAS
        assert "captura" in FAMILIAS_DETERMINISTAS
        assert "exif" in FAMILIAS_DETERMINISTAS
        assert "c2pa" in FAMILIAS_DETERMINISTAS

    def test_metricas_escalar_nombres_validos(self):
        """Los nombres de métricas cumplen el patrón público."""
        import re
        patron = re.compile(r"^[a-z][a-z0-9_]{1,39}$")
        
        for metrica in METRICAS_ESTADO_FAMILIA.values():
            assert patron.match(metrica), f"Métrica {metrica!r} no cumple el patrón"

    def test_mapeo_metricas_completo(self):
        """Cada familia tiene su métrica correspondiente."""
        for familia in FAMILIAS_DETERMINISTAS:
            assert familia in METRICAS_ESTADO_FAMILIA
            metrica = METRICAS_ESTADO_FAMILIA[familia]
            assert f"familia_{familia}_estado" == metrica
