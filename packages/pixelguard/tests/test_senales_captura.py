"""Tests del evaluador puro de captura (Task 3 CA3)."""

import pytest

from qtpillo_pixelguard.contratos import HechosCaptura, ResultadoInvalido
from qtpillo_pixelguard.senales.captura import evaluar_captura


class TestEvaluarCaptura:
    """Tests del evaluador de captura."""

    @pytest.fixture
    def config_valida(self):
        return {
            "clientes_compatibles": ["qtpillo-pwa", "qtpillo-native"],
            "bandas_precision_gps": [
                {"nombre": "fina", "max_m": 10},
                {"nombre": "aceptable", "max_m": 50},
                {"nombre": "maxima", "max_m": 200},
            ],
        }

    def test_happy_path_hashes_iguales(self, config_valida):
        """Hashes iguales → hash_coincide=true."""
        hechos = HechosCaptura(
            hash_cliente="a" * 64,
            hash_servidor="a" * 64,
            hash_recibido="a" * 64,
        )
        mediciones = evaluar_captura(hechos, config_valida)
        
        assert len(mediciones) >= 3
        hash_med = next(m for m in mediciones if m["clave"] == "hash_coincide")
        assert hash_med["valor_bool"] is True
        assert hash_med["estado"] == "evaluada"

    def test_happy_path_hashes_diferentes(self, config_valida):
        """Hashes diferentes → hash_coincide=false."""
        hechos = HechosCaptura(
            hash_cliente="a" * 64,
            hash_servidor="b" * 64,
            hash_recibido="a" * 64,
        )
        mediciones = evaluar_captura(hechos, config_valida)
        
        hash_med = next(m for m in mediciones if m["clave"] == "hash_coincide")
        assert hash_med["valor_bool"] is False
        assert hash_med["estado"] == "evaluada"

    def test_hash_ausente(self, config_valida):
        """Hash ausente → hash_coincide omitida."""
        hechos = HechosCaptura()
        mediciones = evaluar_captura(hechos, config_valida)
        
        hash_med = next(m for m in mediciones if m["clave"] == "hash_coincide")
        assert hash_med["valor_bool"] is None
        assert hash_med["estado"] == "omitida"
        assert hash_med["motivo_omision"] == "dato_ausente"

    def test_precision_gps_presente(self, config_valida):
        """GPS presente → precision_gps evaluada."""
        hechos = HechosCaptura(
            precision_gps_m=15.5,
        )
        mediciones = evaluar_captura(hechos, config_valida)
        
        gps_med = next(m for m in mediciones if m["clave"] == "precision_gps")
        assert gps_med["valor"] == 15.5
        assert gps_med["estado"] == "evaluada"
        assert gps_med["detalle"]["nota"] == "aceptable"
        assert "precision_m" not in gps_med["detalle"]

    def test_captura_en_vivo_exige_origen_cliente_y_gps(self, config_valida):
        hechos = HechosCaptura(
            origen_captura="live",
            cliente_version="qtpillo-pwa/1.2.3",
            gps_lat=6.2442,
            gps_lon=-75.5812,
            precision_gps_m=9.0,
        )
        mediciones = evaluar_captura(hechos, config_valida)
        captura = next(m for m in mediciones if m["clave"] == "captura_en_vivo")
        assert captura["valor_bool"] is True

    @pytest.mark.parametrize(
        "cambio",
        [
            {"origen_captura": "galeria"},
            {"cliente_version": "cliente-desconocido"},
            {"gps_lat": None, "gps_lon": None, "precision_gps_m": None},
        ],
    )
    def test_captura_en_vivo_rechaza_origen_cliente_o_gps(self, config_valida, cambio):
        datos = {
            "origen_captura": "live",
            "cliente_version": "qtpillo-pwa",
            "gps_lat": 6.2442,
            "gps_lon": -75.5812,
            "precision_gps_m": 9.0,
            **cambio,
        }
        captura = next(
            m for m in evaluar_captura(HechosCaptura(**datos), config_valida)
            if m["clave"] == "captura_en_vivo"
        )
        assert captura["valor_bool"] is False

    def test_precision_gps_ausente(self, config_valida):
        """GPS ausente → precision_gps omitida."""
        hechos = HechosCaptura()
        mediciones = evaluar_captura(hechos, config_valida)
        
        gps_med = next(m for m in mediciones if m["clave"] == "precision_gps")
        assert gps_med["valor"] is None
        assert gps_med["estado"] == "omitida"
        assert gps_med["motivo_omision"] == "dato_ausente"

    def test_hora_recepcion_servicio_presente(self, config_valida):
        """Hora de servicio presente → métrica escalar."""
        hechos = HechosCaptura(
            hora_recepcion_servicio="2026-09-14T10:05:00Z",
        )
        mediciones = evaluar_captura(hechos, config_valida)
        
        hora_med = next(
            (m for m in mediciones if m["clave"] == "hora_recepcion_servicio_confiable"),
            None
        )
        assert hora_med is not None
        assert hora_med["valor_bool"] is True
        assert hora_med["estado"] == "evaluada"

    def test_error_configuracion_clientes_vacia(self):
        """Clientes compatibles vacío → ResultadoInvalido."""
        hechos = HechosCaptura()
        config = {"clientes_compatibles": [], "bandas_precision_gps": [{}]}
        
        with pytest.raises(ResultadoInvalido) as exc_info:
            evaluar_captura(hechos, config)
        assert "clientes_compatibles" in str(exc_info.value)

    def test_error_configuracion_bandas_vacia(self):
        """Bandas GPS vacía → ResultadoInvalido."""
        hechos = HechosCaptura()
        config = {"clientes_compatibles": ["qtpillo"], "bandas_precision_gps": []}
        
        with pytest.raises(ResultadoInvalido) as exc_info:
            evaluar_captura(hechos, config)
        assert "bandas_precision_gps" in str(exc_info.value)

    def test_no_loguea_hashes_crudos(self, config_valida):
        """Detalle no contiene hashes crudos."""
        hechos = HechosCaptura(
            hash_cliente="a" * 64,
            hash_servidor="b" * 64,
            hash_recibido="a" * 64,
        )
        mediciones = evaluar_captura(hechos, config_valida)
        
        for med in mediciones:
            detalle_str = str(med["detalle"])
            assert "a" * 64 not in detalle_str
            assert "b" * 64 not in detalle_str


class TestCapturaEnVivoFormatoClienteVersion:
    """captura_en_vivo según el formato de cliente_version que envía la PWA.

    La configuración replica `pipeline.captura` del perfil vigente
    (clientes_compatibles = ["qtpillo-pwa"]): el cliente es compatible si
    coincide exactamente con un identificador de la lista o si empieza por
    '<identificador>/' (identificador + versión separada por barra).
    """

    @pytest.fixture
    def config_perfil(self):
        return {
            "clientes_compatibles": ["qtpillo-pwa"],
            "bandas_precision_gps": [
                {"nombre": "fina", "max_m": 10},
                {"nombre": "aceptable", "max_m": 50},
                {"nombre": "maxima", "max_m": 200},
            ],
        }

    @staticmethod
    def _captura_en_vivo(config, **cambios):
        datos = {
            "origen_captura": "live",
            "cliente_version": "qtpillo-pwa/1.2.3",
            "gps_lat": 6.2442,
            "gps_lon": -75.5812,
            "precision_gps_m": 9.0,
            **cambios,
        }
        return next(
            m for m in evaluar_captura(HechosCaptura(**datos), config)
            if m["clave"] == "captura_en_vivo"
        )

    def test_pwa_con_version_live_y_gps_es_en_vivo(self, config_perfil):
        medicion = self._captura_en_vivo(config_perfil, cliente_version="qtpillo-pwa/1.2.3")
        assert medicion["estado"] == "evaluada"
        assert medicion["valor_bool"] is True

    def test_identificador_exacto_es_en_vivo(self, config_perfil):
        medicion = self._captura_en_vivo(config_perfil, cliente_version="qtpillo-pwa")
        assert medicion["estado"] == "evaluada"
        assert medicion["valor_bool"] is True

    def test_formato_pwa_guion_version_es_incompatible(self, config_perfil):
        """'pwa-0.0.0' no es '<identificador>' ni '<identificador>/<version>'."""
        medicion = self._captura_en_vivo(config_perfil, cliente_version="pwa-0.0.0")
        assert medicion["estado"] == "evaluada"
        assert medicion["valor_bool"] is False

    def test_origen_galeria_no_es_en_vivo_aunque_cliente_compatible(self, config_perfil):
        medicion = self._captura_en_vivo(
            config_perfil, origen_captura="galeria", cliente_version="qtpillo-pwa/1.2.3"
        )
        assert medicion["estado"] == "evaluada"
        assert medicion["valor_bool"] is False

    @pytest.mark.parametrize(
        "cliente_version",
        ["qtpillo-pwa-evil/1", "qtpillo-pwax/1", "qtpillo-pwa-evil", "qtpillo-pwax", "qtpillo-pwa.1"],
    )
    def test_prefijo_sin_barra_es_incompatible(self, config_perfil, cliente_version):
        """El prefijo solo cuenta cuando va seguido de '/'."""
        medicion = self._captura_en_vivo(config_perfil, cliente_version=cliente_version)
        assert medicion["valor_bool"] is False

    @pytest.mark.parametrize("cliente_version", ["QTPILLO-PWA/1.2.3", "x/qtpillo-pwa/1.2.3"])
    def test_comparacion_sensible_a_mayusculas_y_anclada_al_inicio(
        self, config_perfil, cliente_version
    ):
        medicion = self._captura_en_vivo(config_perfil, cliente_version=cliente_version)
        assert medicion["valor_bool"] is False
