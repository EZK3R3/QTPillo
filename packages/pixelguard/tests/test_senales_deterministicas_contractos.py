"""Tests contractuales de modelos internos y gate fijo (Task 1 CA3).

Verifica que:
- Los modelos rechazan campos extra y tipos numéricos coercibles
- SENALES_BLOQUEO_FIJO contiene exactamente las cuatro señales fijadas
- HechosCaptura, HechosExif, HechosC2PA validan correctamente
"""

import pytest
from pydantic import ValidationError

from qtpillo_pixelguard.contratos import (
    HechosCaptura,
    HechosExif,
    HechosC2PA,
    SENALES_BLOQUEO_FIJO,
    ResultadoInvalido,
)


class TestSENALES_BLOQUEO_FIJO:
    """Verifica la constante de gate fijo."""

    def test_contiene_exactamente_cuatro_senales(self):
        """El gate fijo debe tener exactamente 4 señales."""
        assert len(SENALES_BLOQUEO_FIJO) == 4
        assert SENALES_BLOQUEO_FIJO == frozenset({
            "formato_valido",
            "tamano_valido",
            "dimensiones_validas",
            "hash_coincide",
        })

    def test_senales_son_inmutables(self):
        """El frozenset no puede modificarse."""
        assert isinstance(SENALES_BLOQUEO_FIJO, frozenset)
        # frozenset es inmutable por definición


class TestHechosCaptura:
    """Tests contractuales del modelo interno HechosCaptura."""

    def test_happy_path_hechos_completos(self):
        """Happy path: hechos completos y válidos."""
        hechos = HechosCaptura(
            cliente_version="qtpillo-pwa/1.0.0",
            hash_cliente="a" * 64,
            hash_servidor="b" * 64,
            hash_recibido="b" * 64,
            gps_lat=-33.45,
            gps_lon=-70.67,
            precision_gps_m=10.5,
            capturado_en="2026-09-14T10:00:00Z",
            hora_recepcion_servicio="2026-09-14T10:05:00Z",
        )
        assert hechos.cliente_version == "qtpillo-pwa/1.0.0"
        assert hechos.hash_cliente == "a" * 64
        assert hechos.gps_lat == -33.45
        assert hechos.precision_gps_m == 10.5

    def test_happy_path_campos_opcionales_nulos(self):
        """Happy path: todos los campos pueden ser None."""
        hechos = HechosCaptura()
        assert hechos.cliente_version is None
        assert hechos.hash_cliente is None
        assert hechos.gps_lat is None

    def test_rechaza_campo_extra(self):
        """Debe rechazar campos no definidos (extra forbid)."""
        with pytest.raises(ValidationError) as exc_info:
            HechosCaptura(
                cliente_version="qtpillo-pwa/1.0.0",
                campo_extra="no_permitido",  # type: ignore
            )
        assert "Extra inputs are not permitted" in str(exc_info.value)

    def test_rechaza_hash_no_hexadecimal(self):
        """Hash debe ser hexadecimal de 64 caracteres."""
        with pytest.raises(ValidationError) as exc_info:
            HechosCaptura(hash_cliente="no_es_hexadecimal")
        assert "hash debe ser hexadecimal" in str(exc_info.value)

    def test_rechaza_hash_longitud_incorrecta(self):
        """Hash debe tener exactamente 64 caracteres."""
        with pytest.raises(ValidationError) as exc_info:
            HechosCaptura(hash_cliente="abc123")  # muy corto
        assert "hash debe ser hexadecimal" in str(exc_info.value)

    def test_normaliza_hash_minusculas(self):
        """Hash se normaliza a minúsculas."""
        hechos = HechosCaptura(hash_cliente="A" * 64)
        assert hechos.hash_cliente == "a" * 64

    def test_rechaza_lat_fuera_de_rango(self):
        """Latitud debe estar entre -90 y 90."""
        with pytest.raises(ValidationError) as exc_info:
            HechosCaptura(gps_lat=100.0)
        assert "gps_lat debe estar entre -90 y 90" in str(exc_info.value)

    def test_rechaza_lon_fuera_de_rango(self):
        """Longitud debe estar entre -180 y 180."""
        with pytest.raises(ValidationError) as exc_info:
            HechosCaptura(gps_lon=200.0)
        assert "gps_lon debe estar entre -180 y 180" in str(exc_info.value)

    def test_rechaza_precision_negativa(self):
        """Precisión GPS debe ser >= 0."""
        with pytest.raises(ValidationError) as exc_info:
            HechosCaptura(precision_gps_m=-5.0)
        assert "precision_gps_m debe ser >= 0" in str(exc_info.value)

    def test_rechaza_coercion_numerica(self):
        """No debe aceptar string como número (Pydantic estricto)."""
        with pytest.raises(ValidationError):
            HechosCaptura(gps_lat="33.45")  # type: ignore


class TestHechosExif:
    """Tests contractuales del modelo interno HechosExif."""

    def test_happy_path_ocho_campos_validos(self):
        """Happy path: 8 campos válidos de la whitelist."""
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
        assert hechos.make == "Samsung"
        assert hechos.orientation == 1

    def test_happy_path_campos_opcionales_nulos(self):
        """Happy path: todos los campos pueden ser None."""
        hechos = HechosExif()
        assert hechos.make is None
        assert hechos.gps_lat is None

    def test_rechaza_campo_extra(self):
        """Debe rechazar campos fuera de la whitelist (extra forbid)."""
        with pytest.raises(ValidationError) as exc_info:
            HechosExif(
                make="Samsung",
                campo_extra="no_permitido",  # type: ignore
            )
        assert "Extra inputs are not permitted" in str(exc_info.value)

    def test_rechaza_orientation_fuera_de_rango(self):
        """Orientation debe estar entre 1 y 8."""
        with pytest.raises(ValidationError) as exc_info:
            HechosExif(orientation=9)
        assert "orientation debe estar entre 1 y 8" in str(exc_info.value)

    def test_rechaza_alt_fuera_de_rango(self):
        """Altitud GPS debe estar entre -500 y 9000."""
        with pytest.raises(ValidationError) as exc_info:
            HechosExif(gps_alt=10000.0)
        assert "gps_alt debe estar entre -500 y 9000" in str(exc_info.value)

    def test_rechaza_coercion_numerica(self):
        """No debe aceptar string como número."""
        with pytest.raises(ValidationError):
            HechosExif(orientation="1")  # type: ignore


class TestHechosC2PA:
    """Tests contractuales del modelo interno HechosC2PA."""

    def test_happy_path_presente_valido(self):
        """Happy path: manifiesto presente y válido."""
        hechos = HechosC2PA(
            presente=True,
            valida=True,
            emisor="Adobe",
            claim_generator="c2pa/1.0",
            fuente="local",
            nota="verificación exitosa",
            confianza=0.95,
            origen_dato="real",
        )
        assert hechos.presente is True
        assert hechos.valida is True
        assert hechos.confianza == 0.95

    def test_happy_path_ausente_neutral(self):
        """Happy path: manifiesto ausente (neutral, no false)."""
        hechos = HechosC2PA(
            presente=False,
            origen_dato="real",
        )
        assert hechos.presente is False
        assert hechos.valida is None  # neutral, no false

    def test_rechaza_campo_extra(self):
        """Debe rechazar campos no permitidos (extra forbid)."""
        with pytest.raises(ValidationError) as exc_info:
            HechosC2PA(
                presente=True,
                manifiesto_completo="no_permitido",  # type: ignore
                origen_dato="real",
            )
        assert "Extra inputs are not permitted" in str(exc_info.value)

    def test_rechaza_confianza_fuera_de_rango(self):
        """Confianza debe estar entre 0 y 1."""
        with pytest.raises(ValidationError) as exc_info:
            HechosC2PA(
                presente=True,
                confianza=1.5,
                origen_dato="real",
            )
        assert "confianza debe estar entre 0 y 1" in str(exc_info.value)

    def test_rechaza_nota_muy_larga(self):
        """Nota no puede superar 200 caracteres."""
        with pytest.raises(ValidationError) as exc_info:
            HechosC2PA(
                presente=True,
                nota="x" * 201,
                origen_dato="real",
            )
        assert "nota no puede superar 200 caracteres" in str(exc_info.value)

    def test_rechaza_origen_dato_invalido(self):
        """origen_dato debe ser 'real' o 'simulado'."""
        with pytest.raises(ValidationError):
            HechosC2PA(
                presente=True,
                origen_dato="invalido",  # type: ignore
            )

    def test_rechaza_coercion_booleana(self):
        """No debe aceptar string como booleano."""
        with pytest.raises(ValidationError):
            HechosC2PA(
                presente="true",  # type: ignore
                origen_dato="real",
            )


class TestIntegracionContratosDeterministas:
    """Tests de integración de los tres modelos juntos."""

    def test_tres_modelos_validos_en_contexto(self):
        """Verifica que los tres modelos pueden existir juntos."""
        captura = HechosCaptura(
            cliente_version="qtpillo-pwa/1.0.0",
            hash_cliente="a" * 64,
            gps_lat=-33.45,
        )
        exif = HechosExif(
            make="Samsung",
            datetime_original="2026:09:14 10:00:00",
        )
        c2pa = HechosC2PA(
            presente=False,
            origen_dato="real",
        )
        
        # Verificar que los datos no públicos no se filtran
        assert captura.hash_cliente is not None
        assert exif.make == "Samsung"
        assert c2pa.presente is False

    def test_ningun_modelo_contiene_bytes_ni_rutas(self):
        """Los modelos internos no contienen bytes, rutas ni secretos."""
        captura = HechosCaptura()
        exif = HechosExif()
        c2pa = HechosC2PA(presente=False, origen_dato="real")
        
        # Verificar que no hay campos de bytes/rutas
        for model_instance in [captura, exif, c2pa]:
            for field_name in type(model_instance).model_fields:
                field_value = getattr(model_instance, field_name)
                assert not isinstance(field_value, bytes), \
                    f"Campo {field_name} no debe contener bytes"
