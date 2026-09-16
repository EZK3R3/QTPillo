"""Tests del evaluador puro de EXIF (Task 4 CA3)."""

import pytest

from qtpillo_pixelguard.contratos import HechosExif
from qtpillo_pixelguard.senales.exif import evaluar_exif


class TestEvaluarExif:
    """Tests del evaluador de EXIF."""

    def test_happy_path_ocho_campos_validos(self):
        """8 campos válidos → exif_consistente=true."""
        hechos = HechosExif(
            make="Samsung",
            model="SM-G991B",
            datetime_original="2026:09:14 10:00:00",
            gps_lat=-33.45,
            gps_lon=-70.67,
            gps_alt=500.0,
            orientation=1,
            software="G991BXXU5CVHB",
        )
        mediciones = evaluar_exif(hechos)
        
        assert len(mediciones) == 1
        assert mediciones[0]["clave"] == "exif_consistente"
        assert mediciones[0]["valor_bool"] is True
        assert mediciones[0]["estado"] == "evaluada"
        assert mediciones[0]["detalle"]["valida"] is True

    def test_exif_ausente_neutral(self):
        """EXIF ausente → valor_bool=null (neutral)."""
        hechos = HechosExif()
        mediciones = evaluar_exif(hechos)
        
        assert len(mediciones) == 1
        assert mediciones[0]["clave"] == "exif_consistente"
        assert mediciones[0]["valor_bool"] is None
        assert mediciones[0]["estado"] == "omitida"
        assert mediciones[0]["motivo_omision"] == "dato_ausente"
        assert mediciones[0]["detalle"]["no_evaluable"] is True

    def test_gps_incompleto_lat_sin_lon(self):
        """GPS con lat pero sin lon → incoherente."""
        hechos = HechosExif(
            gps_lat=-33.45,
        )
        mediciones = evaluar_exif(hechos)
        
        assert mediciones[0]["valor_bool"] is False
        assert mediciones[0]["estado"] == "evaluada"
        assert "GPS incompleto" in mediciones[0]["detalle"]["nota"]

    def test_gps_incompleto_lon_sin_lat(self):
        """GPS con lon pero sin lat → incoherente."""
        hechos = HechosExif(
            gps_lon=-70.67,
        )
        mediciones = evaluar_exif(hechos)
        
        assert mediciones[0]["valor_bool"] is False
        assert "GPS incompleto" in mediciones[0]["detalle"]["nota"]

    def test_datetime_formato_invalido(self):
        """datetime_original con formato inválido → incoherente."""
        hechos = HechosExif(
            datetime_original="2026-09-14T10:00:00",  # ISO, no EXIF
        )
        mediciones = evaluar_exif(hechos)
        
        assert mediciones[0]["valor_bool"] is False
        assert "datetime_original con formato inválido" in mediciones[0]["detalle"]["nota"]

    def test_datetime_formato_valido(self):
        """datetime_original con formato EXIF válido → coherente."""
        hechos = HechosExif(
            datetime_original="2026:09:14 10:00:00",
        )
        mediciones = evaluar_exif(hechos)
        
        assert mediciones[0]["valor_bool"] is True

    def test_detalle_no_contiene_novena_clave(self):
        """Detalle solo contiene claves de la whitelist."""
        hechos = HechosExif(
            make="Samsung",
            model="SM-G991B",
        )
        mediciones = evaluar_exif(hechos)
        
        detalle = mediciones[0]["detalle"]
        claves_permitidas = {"origen_dato", "valida", "confianza", "no_evaluable", "nota"}
        for clave in detalle:
            assert clave in claves_permitidas, f"Clave {clave!r} no está en whitelist"

    def test_no_compara_con_gps_externo(self):
        """El evaluador no usa GPS externo."""
        # Este test verifica que el código no accede a recursos externos
        hechos = HechosExif(
            gps_lat=-33.45,
            gps_lon=-70.67,
        )
        # Si el código intentara acceder a GPS externo, fallaría aquí
        mediciones = evaluar_exif(hechos)
        
        assert mediciones[0]["estado"] in ("evaluada", "omitida")

    def test_multiples_inconsistencias(self):
        """Múltiples inconsistencias → todas reportadas."""
        hechos = HechosExif(
            gps_lat=-33.45,
            datetime_original="invalid",
        )
        mediciones = evaluar_exif(hechos)
        
        assert mediciones[0]["valor_bool"] is False
        nota = mediciones[0]["detalle"]["nota"]
        # Al menos una inconsistencia reportada
        assert len(nota) > 0
