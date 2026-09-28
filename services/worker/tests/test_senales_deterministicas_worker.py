"""Adaptadores y persistencia Worker para señales determinísticas CA3."""

from io import BytesIO

from PIL import Image

from qtpillo_worker.adaptadores.fuentes.c2pa import verificar_c2pa
from qtpillo_worker.adaptadores.fuentes.exif import extraer_exif_saneado
from qtpillo_worker.adaptadores.persistencia.postgres import PostgresRepositorio
from qtpillo_worker.adaptadores.postgres import PostgresWorker
from qtpillo_worker.adaptadores.inferencia import (
    construir_productores_por_etapa,
)
from qtpillo_pixelguard.contratos import ProductorDeclaracion
from types import SimpleNamespace


def _jpeg_con_exif() -> bytes:
    imagen = Image.new("RGB", (4, 3), color=(20, 40, 60))
    exif = Image.Exif()
    exif[271] = "QTPillo"
    exif[272] = "Synthetic Camera"
    exif[36867] = "2026:09:15 10:20:30"
    exif[274] = 1
    salida = BytesIO()
    imagen.save(salida, format="JPEG", exif=exif)
    return salida.getvalue()


def test_exif_extrae_solo_whitelist_y_distingue_fallo():
    hechos = extraer_exif_saneado(_jpeg_con_exif())
    assert hechos.estado_fuente == "disponible"
    assert hechos.make == "QTPillo"
    assert hechos.model == "Synthetic Camera"
    assert set(hechos.model_dump()) == {
        "estado_fuente",
        "motivo_fallo",
        "make",
        "model",
        "datetime_original",
        "gps_lat",
        "gps_lon",
        "gps_alt",
        "orientation",
        "software",
    }
    assert extraer_exif_saneado(b"no-es-imagen").estado_fuente == "fallida"


def test_c2pa_sin_manifiesto_es_neutral_y_error_es_fallido():
    ausente = verificar_c2pa(_jpeg_con_exif())
    assert ausente.estado_verificacion == "evaluada"
    assert ausente.presente is False
    assert ausente.valida is None

    fallida = verificar_c2pa(b"no-es-imagen")
    assert fallida.estado_verificacion == "fallida"
    assert fallida.presente is False
    assert fallida.valida is None
    assert fallida.nota == "error local del verificador C2PA"


class _CursorLectura:
    def __init__(self, row):
        self.row = row
        self.executed = []

    def execute(self, sql, params):
        self.executed.append((sql, params))

    def fetchone(self):
        return self.row

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return None


class _ConexionLectura:
    def __init__(self, row):
        self.cursor_obj = _CursorLectura(row)

    def cursor(self):
        return self.cursor_obj

    def commit(self):
        return None

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return None


def test_metadatos_query_usa_columna_c2pa_y_propaga_hora_servidor():
    row = {
        "mime": "image/jpeg",
        "ancho_px": 4,
        "alto_px": 3,
        "sha256_servidor": "a" * 64,
        "hash_cliente": "a" * 64,
        "origen_captura": "live",
        "cliente_version": "qtpillo-pwa/1.0",
        "capturado_en": "2026-09-15T10:19:00Z",
        "precision_gps_m": 8,
        "latitud": 6.2442,
        "longitud": -75.5812,
        "recibido_en": "2026-09-15T10:20:00Z",
        "exif_saneado": {"make": "QTPillo"},
        "c2pa": {"presente": False},
    }
    connection = _ConexionLectura(row)
    postgres = PostgresWorker("postgres://test", connect=lambda _url: connection)
    resultado = postgres.metadatos_por_evidencia(["evidencia-1"])[0]

    sql = connection.cursor_obj.executed[0][0]
    assert "e.c2pa" in sql
    assert "c2pa_resumen" not in sql
    assert resultado["hora_recepcion_servicio"] == "2026-09-15T10:20:00Z"
    assert resultado["origen_captura"] == "live"
    assert resultado["cliente_version"] == "qtpillo-pwa/1.0"
    assert resultado["c2pa"] == {"presente": False}


def test_perfil_por_id_carga_forma_rpc_enriquecida_v3():
    row = {
        "perfil_id": "01234567-89ab-cdef-0123-456789abcdef",
        "clave": "perfil-2026-09-v3",
        "calibrado": False,
        "pipeline": {
            "version": "v3",
            "etapas": ["integridad"],
            "compuertas": {},
            "minimo_senales": 1,
            "familias_obligatorias": ["hash_cliente"],
            "near_dup_umbral": 0.92,
            "phash_hamming_max": 6,
            "captura": {
                "clientes_compatibles": ["qtpillo-pwa"],
                "bandas_precision_gps": [{"nombre": "fina", "max_m": 10}],
            },
        },
        "pesos": {
            "familias": {
                "hash_cliente": {
                    "peso": 1.0,
                    "senales": {"hash_coincide": 1.0},
                }
            }
        },
        "umbrales": {
            "senales": {
                "hash_coincide": {
                    "normalizacion": "escalon",
                    "params": {"p_verdadero": 100, "p_falso": 0, "p_nulo": 40},
                    "umbral": None,
                    "veto": {"valor": 0, "operador": "lte", "tope_score": 39},
                    "familia": "hash_cliente",
                    "politica": "bloqueante",
                }
            }
        },
        "bandas": {"umbral_bajo": 40, "umbral_alto": 70},
        "regla_agregacion": {
            "metodo": "minimo_con_consenso",
            "divergencia_max_puntos": 25,
            "confianza_minima_veto": 0.8,
        },
        "modelos": [],
    }
    connection = _ConexionLectura(row)
    postgres = PostgresWorker("postgres://test", connect=lambda _url: connection)

    perfil = postgres.perfil_por_id(row["perfil_id"])

    assert perfil.clave == "perfil-2026-09-v3"
    assert perfil.captura.clientes_compatibles == ("qtpillo-pwa",)
    assert perfil.productores_por_etapa == {}


def test_factory_productores_instala_stub_omitido_si_falta_adaptador():
    declaracion = ProductorDeclaracion(
        productor_id="ia-real",
        modelo_id="modelo-real",
        senales_esperadas=("ia_generada_prob",),
        insumos=("original",),
    )
    perfil = SimpleNamespace(productores_por_etapa={"ia_generada": (declaracion,)})

    productores = construir_productores_por_etapa(perfil)

    ejecutor = productores["ia_generada"][0]
    # La marca `no_disponible` es la única autoridad de "sin implementación".
    assert getattr(ejecutor.callable, "no_disponible", False) is True
    salida = ejecutor.callable({"e1": {"original": b"jpeg", "origen_dato": "real"}})
    medicion = salida["mediciones_por_evidencia"]["e1"][0]
    assert medicion["clave"] == "ia_generada_prob"
    assert medicion["estado"] == "omitida"
    assert medicion["motivo_omision"] == "desactivada_por_configuracion"
    assert medicion["valor"] is None
    assert medicion["valor_bool"] is None
    assert medicion["confianza"] is None
    assert medicion["detalle"]["causa"] == "adaptador_no_disponible"


def test_factory_productores_conecta_adaptador_registrado():
    declaracion = ProductorDeclaracion(
        productor_id="ia-real",
        modelo_id="modelo-real",
        senales_esperadas=("ia_generada_prob",),
    )
    perfil = SimpleNamespace(productores_por_etapa={"ia_generada": (declaracion,)})
    esperado = {"mediciones_por_evidencia": {"e1": []}}

    productores = construir_productores_por_etapa(
        perfil, {"ia-real": lambda _contextos: esperado}
    )

    assert productores["ia_generada"][0].callable({"e1": {}}) == esperado


class _CursorEscritura:
    def __init__(self):
        self.sentencias = []

    def execute(self, sql, params):
        self.sentencias.append((sql, params))

    def close(self):
        return None


class _ConexionEscritura:
    def __init__(self):
        self.cursor_obj = _CursorEscritura()
        self.commits = 0
        self.rollbacks = 0

    def cursor(self):
        return self.cursor_obj

    def commit(self):
        self.commits += 1

    def rollback(self):
        self.rollbacks += 1

    def close(self):
        return None


def test_persistencia_deterministica_es_idempotente_y_no_toca_original():
    conexiones = []

    def connect(_url):
        conexion = _ConexionEscritura()
        conexiones.append(conexion)
        return conexion

    repo = PostgresRepositorio("postgres://test", connect=connect)
    resumen = [
        {
            "evidencia_id": "evidencia-1",
            "integridad_verificada": True,
            "exif_saneado": {"make": "QTPillo"},
            "c2pa": {"presente": False, "origen_dato": "real"},
        }
    ]
    repo.persistir_senales_deterministicas(resumen)
    repo.persistir_senales_deterministicas(resumen)

    assert [c.commits for c in conexiones] == [1, 1]
    for conexion in conexiones:
        sql, params = conexion.cursor_obj.sentencias[0]
        normalizado = " ".join(sql.lower().split())
        assert "set exif_saneado = coalesce" in normalizado
        assert "c2pa = coalesce" in normalizado
        assert "integridad_verificada_en" in normalizado
        assert "sha256_servidor" not in normalizado
        assert "ruta_storage" not in normalizado
        assert params[3] == "evidencia-1"
