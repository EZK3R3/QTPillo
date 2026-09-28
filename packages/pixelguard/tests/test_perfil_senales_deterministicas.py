"""Tests para configuración de señales determinísticas en el perfil.

Task 6 del plan CA-pixelguard-senales-deterministicas.
"""

import pytest
from copy import deepcopy

from qtpillo_pixelguard.contratos import ConfiguracionCaptura, BandaPrecisionGPS
from qtpillo_pixelguard.perfil import cargar_perfil, PerfilInvalido
from test_frontera_contractual import PERFIL_ID, perfil_valido


class TestBandaPrecisionGPS:
    """Tests para el modelo BandaPrecisionGPS."""
    
    def test_happy_path_banda_valida(self):
        """Banda con nombre y max_m >= 0 es válida."""
        banda = BandaPrecisionGPS(nombre="fina", max_m=10.0)
        assert banda.nombre == "fina"
        assert banda.max_m == 10.0
    
    def test_banda_nombre_vacio(self):
        """Nombre vacío es rechazado."""
        with pytest.raises(Exception):  # Pydantic ValidationError
            BandaPrecisionGPS(nombre="", max_m=10.0)
    
    def test_banda_max_m_negativo(self):
        """max_m negativo es rechazado."""
        with pytest.raises(ValueError):
            BandaPrecisionGPS(nombre="fina", max_m=-1.0)
    
    def test_banda_rechaza_campo_extra(self):
        """Modelo rechaza campos extra."""
        with pytest.raises(Exception):  # Pydantic ValidationError
            BandaPrecisionGPS(nombre="fina", max_m=10.0, extra="no_permitido")


class TestConfiguracionCaptura:
    """Tests para el modelo ConfiguracionCaptura."""
    
    def test_happy_path_configuracion_completa(self):
        """Configuración con clientes y bandas válidas."""
        config = ConfiguracionCaptura(
            clientes_compatibles=("qtpillo-pwa", "qtpillo-mobile"),
            bandas_precision_gps=(
                BandaPrecisionGPS(nombre="fina", max_m=10.0),
                BandaPrecisionGPS(nombre="aceptable", max_m=50.0),
                BandaPrecisionGPS(nombre="maxima", max_m=200.0),
            ),
        )
        assert len(config.clientes_compatibles) == 2
        assert len(config.bandas_precision_gps) == 3
    
    def test_clientes_vacios(self):
        """Lista de clientes vacía es rechazada."""
        with pytest.raises(ValueError, match="clientes_compatibles no puede estar vacío"):
            ConfiguracionCaptura(
                clientes_compatibles=(),
                bandas_precision_gps=(
                    BandaPrecisionGPS(nombre="fina", max_m=10.0),
                ),
            )
    
    def test_cliente_vacio(self):
        """Cliente vacío en la lista es rechazado."""
        with pytest.raises(ValueError, match="cliente no puede estar vacío"):
            ConfiguracionCaptura(
                clientes_compatibles=("qtpillo-pwa", ""),
                bandas_precision_gps=(
                    BandaPrecisionGPS(nombre="fina", max_m=10.0),
                ),
            )
    
    def test_cliente_largo(self):
        """Cliente con más de 40 caracteres es rechazado."""
        cliente_largo = "x" * 41
        with pytest.raises(ValueError, match="supera 40 caracteres"):
            ConfiguracionCaptura(
                clientes_compatibles=(cliente_largo,),
                bandas_precision_gps=(
                    BandaPrecisionGPS(nombre="fina", max_m=10.0),
                ),
            )
    
    def test_clientes_duplicados(self):
        """Clientes duplicados son rechazados."""
        with pytest.raises(ValueError, match="clientes_compatibles no puede tener duplicados"):
            ConfiguracionCaptura(
                clientes_compatibles=("qtpillo-pwa", "qtpillo-pwa"),
                bandas_precision_gps=(
                    BandaPrecisionGPS(nombre="fina", max_m=10.0),
                ),
            )
    
    def test_bandas_vacias(self):
        """Lista de bandas vacía es rechazada."""
        with pytest.raises(ValueError, match="bandas_precision_gps no puede estar vacío"):
            ConfiguracionCaptura(
                clientes_compatibles=("qtpillo-pwa",),
                bandas_precision_gps=(),
            )
    
    def test_bandas_nombres_duplicados(self):
        """Bandas con nombres duplicados son rechazadas."""
        with pytest.raises(ValueError, match="nombres duplicados"):
            ConfiguracionCaptura(
                clientes_compatibles=("qtpillo-pwa",),
                bandas_precision_gps=(
                    BandaPrecisionGPS(nombre="fina", max_m=10.0),
                    BandaPrecisionGPS(nombre="fina", max_m=50.0),
                ),
            )
    
    def test_bandas_limites_no_crecientes(self):
        """Bandas con límites no crecientes son rechazadas."""
        with pytest.raises(ValueError, match="límites estrictamente crecientes"):
            ConfiguracionCaptura(
                clientes_compatibles=("qtpillo-pwa",),
                bandas_precision_gps=(
                    BandaPrecisionGPS(nombre="fina", max_m=50.0),
                    BandaPrecisionGPS(nombre="aceptable", max_m=10.0),
                ),
            )
    
    def test_bandas_limites_iguales(self):
        """Bandas con límites iguales son rechazadas."""
        with pytest.raises(ValueError, match="límites estrictamente crecientes"):
            ConfiguracionCaptura(
                clientes_compatibles=("qtpillo-pwa",),
                bandas_precision_gps=(
                    BandaPrecisionGPS(nombre="fina", max_m=10.0),
                    BandaPrecisionGPS(nombre="aceptable", max_m=10.0),
                ),
            )


class TestPerfilConCaptura:
    """Tests para integración de configuración de captura en el perfil."""
    
    @pytest.fixture
    def perfil_base(self):
        """Perfil base sin señales de captura."""
        return {
            "perfil_id": "01234567-89ab-cdef-0123-456789abcdef",
            "clave": "perfil-test-v1",
            "pipeline": {
                "version": "1",
                "etapas": ["integridad", "exif_gps"],
                "compuertas": {},
                "minimo_senales": 3,
                "familias_obligatorias": ["metadatos"],
                "near_dup_umbral": 0.9,
                "phash_hamming_max": 10,
            },
            "pesos": {
                "familias": {
                    "metadatos": {"peso": 1.0, "senales": {"exif_consistente": 1.0}},
                }
            },
            "umbrales": {
                "senales": {
                    "exif_consistente": {
                        "familia": "metadatos",
                        "politica": "informativa",
                        "normalizacion": "identidad",
                        "params": {},
                    }
                }
            },
            "bandas": {"umbral_bajo": 40, "umbral_alto": 70},
            "regla_agregacion": {
                "metodo": "minimo_con_consenso",
                "divergencia_max_puntos": 10.0,
                "confianza_minima_veto": 0.7,
            },
            "calibrado": False,
            "modelos": [],
        }
    
    def test_perfil_sin_senales_captura_no_exige_configuracion(self, perfil_base):
        """Perfil sin señales de captura no exige configuración."""
        perfil = cargar_perfil(perfil_base)
        assert perfil.captura is None
    
    def test_perfil_con_senales_captura_exige_configuracion(self, perfil_base):
        """Perfil con señales de captura exige configuración."""
        perfil_base["pipeline"]["etapas"] = ["integridad"]
        perfil_base["umbrales"]["senales"]["captura_en_vivo"] = {
            "familia": "captura",
            "politica": "degradante",
            "normalizacion": "escalon",
            "params": {"p_verdadero": 100, "p_falso": 0, "p_nulo": 50},
        }
        perfil_base["pesos"]["familias"]["captura"] = {"peso": 0.0, "senales": {"captura_en_vivo": 1.0}}
        with pytest.raises(PerfilInvalido, match="falta configuración 'captura'"):
            cargar_perfil(perfil_base)
    
    def test_perfil_con_captura_valida(self, perfil_base):
        """Perfil con configuración de captura válida carga correctamente."""
        perfil_base["pipeline"]["etapas"] = ["integridad"]
        perfil_base["umbrales"]["senales"]["captura_en_vivo"] = {
            "familia": "captura",
            "politica": "degradante",
            "normalizacion": "escalon",
            "params": {"p_verdadero": 100, "p_falso": 0, "p_nulo": 50},
        }
        perfil_base["umbrales"]["senales"]["precision_gps"] = {
            "familia": "captura",
            "politica": "degradante",
            "normalizacion": "escalon",
            "params": {"p_verdadero": 100, "p_falso": 0, "p_nulo": 50},
        }
        perfil_base["umbrales"]["senales"]["hash_coincide"] = {
            "familia": "hash_cliente",
            "politica": "bloqueante",
            "normalizacion": "escalon",
            "params": {"p_verdadero": 100, "p_falso": 0, "p_nulo": 0},
        }
        perfil_base["pesos"]["familias"]["captura"] = {"peso": 0.0, "senales": {"captura_en_vivo": 0.5, "precision_gps": 0.5}}
        perfil_base["pesos"]["familias"]["hash_cliente"] = {"peso": 0.0, "senales": {"hash_coincide": 1.0}}
        
        perfil_base["pipeline"]["captura"] = {
            "clientes_compatibles": ["qtpillo-pwa", "qtpillo-mobile"],
            "bandas_precision_gps": [
                {"nombre": "fina", "max_m": 10},
                {"nombre": "aceptable", "max_m": 50},
                {"nombre": "maxima", "max_m": 200},
            ],
        }
        
        perfil = cargar_perfil(perfil_base)
        assert perfil.captura is not None
        assert len(perfil.captura.clientes_compatibles) == 2
        assert len(perfil.captura.bandas_precision_gps) == 3
        assert perfil.captura.clientes_compatibles[0] == "qtpillo-pwa"
        assert perfil.captura.bandas_precision_gps[0].nombre == "fina"
        assert perfil.captura.bandas_precision_gps[0].max_m == 10.0
    
    def test_perfil_captura_clientes_vacios(self, perfil_base):
        """Configuración con clientes vacíos es rechazada."""
        perfil_base["pipeline"]["etapas"] = ["integridad"]
        perfil_base["umbrales"]["senales"]["captura_en_vivo"] = {
            "familia": "captura",
            "politica": "degradante",
            "normalizacion": "escalon",
            "params": {"p_verdadero": 100, "p_falso": 0, "p_nulo": 50},
        }
        perfil_base["pesos"]["familias"]["captura"] = {"peso": 0.0, "senales": {"captura_en_vivo": 1.0}}
        perfil_base["pipeline"]["captura"] = {
            "clientes_compatibles": [],
            "bandas_precision_gps": [{"nombre": "fina", "max_m": 10}],
        }
        with pytest.raises(PerfilInvalido, match="clientes_compatibles: lista no vacía"):
            cargar_perfil(perfil_base)
    
    def test_perfil_captura_bandas_desordenadas(self, perfil_base):
        """Configuración con bandas desordenadas es rechazada."""
        perfil_base["pipeline"]["etapas"] = ["integridad"]
        perfil_base["umbrales"]["senales"]["captura_en_vivo"] = {
            "familia": "captura",
            "politica": "degradante",
            "normalizacion": "escalon",
            "params": {"p_verdadero": 100, "p_falso": 0, "p_nulo": 50},
        }
        perfil_base["pesos"]["familias"]["captura"] = {"peso": 0.0, "senales": {"captura_en_vivo": 1.0}}
        perfil_base["pipeline"]["captura"] = {
            "clientes_compatibles": ["qtpillo-pwa"],
            "bandas_precision_gps": [
                {"nombre": "maxima", "max_m": 200},
                {"nombre": "fina", "max_m": 10},
            ],
        }
        with pytest.raises(PerfilInvalido, match="estrictamente crecientes"):
            cargar_perfil(perfil_base)


class TestMapeoFamiliasEtapas:
    """Tests para el mapeo de señales determinísticas a etapas."""
    
    def test_senal_hash_coincide_mapeada_a_integridad(self):
        """hash_coincide se mapea a familia hash_cliente en etapa integridad."""
        perfil = {
            "perfil_id": "01234567-89ab-cdef-0123-456789abcdef",
            "clave": "perfil-test-v1",
            "pipeline": {
                "version": "1",
                "etapas": ["integridad"],
                "compuertas": {},
                "minimo_senales": 1,
                "familias_obligatorias": ["hash_cliente"],
                "near_dup_umbral": 0.9,
                "phash_hamming_max": 10,
                "captura": {
                    "clientes_compatibles": ["qtpillo-pwa"],
                    "bandas_precision_gps": [{"nombre": "fina", "max_m": 10}],
                },
            },
            "pesos": {
                "familias": {
                    "hash_cliente": {"peso": 1.0, "senales": {"hash_coincide": 1.0}},
                }
            },
            "umbrales": {
                "senales": {
                    "hash_coincide": {
                        "familia": "hash_cliente",
                        "politica": "bloqueante",
                        "normalizacion": "escalon",
                        "params": {"p_verdadero": 100, "p_falso": 0, "p_nulo": 0},
                    }
                }
            },
            "bandas": {"umbral_bajo": 40, "umbral_alto": 70},
            "regla_agregacion": {
                "metodo": "minimo_con_consenso",
                "divergencia_max_puntos": 10.0,
                "confianza_minima_veto": 0.7,
            },
            "calibrado": False,
            "modelos": [],
        }
        
        resultado = cargar_perfil(perfil)
        assert resultado.productores_por_etapa == {}
        assert resultado.umbrales["hash_coincide"]["familia"] == "hash_cliente"
    
    def test_senal_exif_consistente_mapeada_a_exif_gps(self):
        """exif_consistente se mapea a familia metadatos en etapa exif_gps."""
        perfil = {
            "perfil_id": "01234567-89ab-cdef-0123-456789abcdef",
            "clave": "perfil-test-v1",
            "pipeline": {
                "version": "1",
                "etapas": ["exif_gps"],
                "compuertas": {},
                "minimo_senales": 1,
                "familias_obligatorias": ["metadatos"],
                "near_dup_umbral": 0.9,
                "phash_hamming_max": 10,
            },
            "pesos": {
                "familias": {
                    "metadatos": {"peso": 1.0, "senales": {"exif_consistente": 1.0}},
                }
            },
            "umbrales": {
                "senales": {
                    "exif_consistente": {
                        "familia": "metadatos",
                        "politica": "informativa",
                        "normalizacion": "identidad",
                        "params": {},
                    }
                }
            },
            "bandas": {"umbral_bajo": 40, "umbral_alto": 70},
            "regla_agregacion": {
                "metodo": "minimo_con_consenso",
                "divergencia_max_puntos": 10.0,
                "confianza_minima_veto": 0.7,
            },
            "calibrado": False,
            "modelos": [],
        }
        
        resultado = cargar_perfil(perfil)
        assert resultado.productores_por_etapa == {}
        assert resultado.umbrales["exif_consistente"]["familia"] == "metadatos"


def test_fixture_rpc_v3_carga_con_ownership_unico_y_deterministas_sin_productor():
    """La forma real del RPC v3 carga sin autoasignar señales CA3 a modelos."""
    payload = perfil_valido()
    payload["clave"] = "perfil-2026-09-v3"
    payload["pipeline"]["version"] = "v3"
    payload["pipeline"]["etapas"] = [
        "integridad",
        "exif_gps",
        "contexto",
        "duplicados",
        "recaptura",
        "ia_generada",
        "splicing",
        "redaccion",
        "deteccion",
        "ocr_placa",
        "runt",
        "motor_reglas",
        "clasificacion_vlm",
        "embeddings",
        "miniatura",
        "score",
    ]
    modelos = [
        ("ia_generada", "detector-ia-siglip-dinov2"),
        ("recaptura", "recaptura-fft-gb"),
        ("splicing", "splicing-trufor"),
        ("splicing", "splicing-catnet"),
        ("duplicados", "hash-phash-imagehash"),
        ("duplicados", "embedding-dinov2-base"),
        ("embeddings", "embedding-dinov2-base"),
        ("redaccion", "redaccion-egoblur-gen2"),
        ("ocr_placa", "ocr-fast-alpr"),
        ("deteccion", "deteccion-objetos"),
        ("clasificacion_vlm", "vlm-innti-dev"),
        ("motor_reglas", "motor-reglas-pico-placa"),
    ]
    payload["modelos"] = [
        {
            "etapa": etapa,
            "modelo_id": PERFIL_ID,
            "clave": clave,
            "version": "fixture-rpc",
        }
        for etapa, clave in modelos
    ]

    perfil = cargar_perfil(payload)

    ownership = {
        senal: productor.productor_id
        for productores in perfil.productores_por_etapa.values()
        for productor in productores
        for senal in productor.senales_esperadas
    }
    assert ownership["trufor_prob"] != ownership["splicing_prob"]
    assert ownership["embedding_near_dup"] != ownership["phash_dup"]
    assert not {
        "hash_coincide",
        "captura_en_vivo",
        "precision_gps",
        "exif_consistente",
        "c2pa_valida",
    } & set(ownership)


def test_perfil_rechaza_productor_dueño_de_senal_deterministica():
    payload = perfil_valido()
    payload["pipeline"]["etapas"] = ["integridad"]
    payload["modelos"] = [
        {
            "etapa": "integridad",
            "modelo_id": PERFIL_ID,
            "senales_esperadas": ["hash_coincide"],
        }
    ]
    with pytest.raises(PerfilInvalido, match="determinísticas preevaluadas"):
        cargar_perfil(payload)


def test_perfil_v5_rechaza_drift_entre_umbral_pipeline_y_senal():
    payload = deepcopy(perfil_valido())
    payload["pipeline"]["version"] = "v5"
    payload["pipeline"]["embeddings"] = {
        "generacion_timeout_ms": {"desarrollo": 30000, "produccion": 10000},
        "busqueda_timeout_ms": {"desarrollo": 1000, "produccion": 1000},
    }
    payload["umbrales"]["senales"]["embedding_near_dup"]["umbral"] = 0.92
    assert cargar_perfil(payload).embeddings["generacion_timeout_ms"]["produccion"] == 10000

    payload["pipeline"]["near_dup_umbral"] = 0.91
    with pytest.raises(PerfilInvalido, match="debe coincidir"):
        cargar_perfil(payload)


def _perfil_v8() -> dict:
    """Perfil v8 mínimo: recaptura CA7 + productor remoto IA en shadow."""
    payload = perfil_valido()
    payload["clave"] = "perfil-2026-09-v8"
    payload["pipeline"]["version"] = "v8"
    payload["pipeline"]["etapas"] = [
        "integridad", "duplicados", "recaptura", "ia_generada", "score",
    ]
    payload["pipeline"]["familias_obligatorias"] = ["hash_cliente"]
    payload["pipeline"]["recaptura"] = {
        "modo": "shadow", "revision_autorizada": "recaptura_fft_cpu.v1",
        "categorias_visibles": ["moire", "cuadricula_pixeles", "bandas_refresco", "reflejos"],
        "timeout_ms_por_evidencia": 500, "timeout_ms_corrida": 1500,
        "licencia_aprobada": True,
    }
    payload["pipeline"]["ia_generada"] = {
        "modo": "shadow", "servicio": "innti-dev",
        "revision_autorizada": "innti-dev+prompt:ia-generada.v1",
        "prompt_version": "ia-generada.v1",
        "timeout_ms_por_evidencia": 10000, "timeout_ms_corrida": 30000,
    }
    payload["modelos"] = [
        {"etapa": "integridad", "modelo_id": PERFIL_ID},
        {"etapa": "duplicados", "modelo_id": PERFIL_ID},
        {"etapa": "recaptura", "modelo_id": PERFIL_ID, "clave": "recaptura-qtpillo-fft-v1"},
        {"etapa": "ia_generada", "modelo_id": PERFIL_ID, "clave": "innti-dev"},
    ]
    # El perfil v8 publica ambas señales shadow como degradantes y sin veto.
    for clave in ("ia_generada_prob", "moire_fft"):
        payload["umbrales"]["senales"][clave]["politica"] = "degradante"
        payload["umbrales"]["senales"][clave]["veto"] = None
    return payload


def test_perfil_v8_shadow_valido_con_ownership_unico():
    perfil = cargar_perfil(_perfil_v8())
    assert perfil.ia_generada["modo"] == "shadow"
    ownership = {
        senal: productor.productor_id
        for productores in perfil.productores_por_etapa.values()
        for productor in productores
        for senal in productor.senales_esperadas
    }
    assert "ia_generada_prob" in ownership
    assert ownership["ia_generada_prob"] != ownership["moire_fft"]
    assert "ia_generada" not in perfil.familias_obligatorias


def test_perfil_v8_rechaza_modo_activo():
    payload = _perfil_v8()
    payload["pipeline"]["ia_generada"]["modo"] = "activo"
    with pytest.raises(PerfilInvalido, match="activa_requiere"):
        cargar_perfil(payload)


def test_perfil_v8_rechaza_candidato_no_autorizado():
    payload = _perfil_v8()
    payload["modelos"] = [
        model for model in payload["modelos"] if model.get("clave") != "innti-dev"
    ] + [{"etapa": "ia_generada", "modelo_id": PERFIL_ID, "clave": "kimi-k3"}]
    with pytest.raises(PerfilInvalido, match="innti-dev"):
        cargar_perfil(payload)


def test_perfil_v8_rechaza_familia_obligatoria_ia():
    payload = _perfil_v8()
    payload["pipeline"]["familias_obligatorias"] = ["hash_cliente", "ia_generada"]
    with pytest.raises(PerfilInvalido, match="obligatoria"):
        cargar_perfil(payload)


def test_perfil_v8_rechaza_compuerta_ia():
    payload = _perfil_v8()
    payload["pipeline"]["compuertas"] = {
        "ia_generada": {"cualquiera": [{"clave": "ia_generada_prob", "operador": "gte", "valor": 0.5}]}
    }
    with pytest.raises(PerfilInvalido, match="compuertas"):
        cargar_perfil(payload)


def _perfil_v10(*, revision: str = "innti-dev+prompt:ia-generada.v2") -> dict:
    """Perfil v10 mínimo: recaptura CA7 + IA generada v2 + splicing CA9, en shadow."""
    payload = _perfil_v8()
    payload["clave"] = "perfil-2026-09-v10"
    payload["pipeline"]["version"] = "v10"
    payload["pipeline"]["etapas"] = [
        "integridad", "duplicados", "recaptura", "ia_generada", "splicing", "score",
    ]
    payload["pipeline"]["ia_generada"]["revision_autorizada"] = revision
    payload["pipeline"]["ia_generada"]["prompt_version"] = revision.split(":")[-1]
    payload["pipeline"]["compuertas"] = {
        "splicing": {"todas": [
            {"clave": "embedding_near_dup", "operador": "gte",
             "valor": payload["pipeline"]["near_dup_umbral"]},
        ]}
    }
    payload["pipeline"]["splicing"] = {
        "modo": "shadow",
        "revision_autorizada": "331b8059c3f55efec1d9075de79dd153413f2061",
        "pesos_clave": "CAT_full_v2",
        "timeout_ms_por_evidencia": 150000, "timeout_ms_corrida": 450000,
        "indicador_agregacion": "percentil_99", "corte_localizacion": 0.5,
        "mapa_max_lado_px": 1024,
        "categorias_visibles": ["splicing", "copy_move"],
    }
    payload["modelos"] = [
        {"etapa": "integridad", "modelo_id": PERFIL_ID},
        {"etapa": "duplicados", "modelo_id": PERFIL_ID},
        {"etapa": "recaptura", "modelo_id": PERFIL_ID, "clave": "recaptura-qtpillo-fft-v1"},
        {"etapa": "ia_generada", "modelo_id": PERFIL_ID, "clave": "innti-dev"},
        {"etapa": "splicing", "modelo_id": PERFIL_ID, "clave": "splicing-catnet"},
        {"etapa": "splicing", "modelo_id": PERFIL_ID, "clave": "splicing-trufor"},
    ]
    for clave in ("ia_generada_prob", "moire_fft", "splicing_prob", "trufor_prob"):
        payload["umbrales"]["senales"][clave]["politica"] = "degradante"
        payload["umbrales"]["senales"][clave]["veto"] = None
    return payload


def test_perfil_v10_valido_con_ia_generada_v2_y_splicing():
    perfil = cargar_perfil(_perfil_v10())
    assert perfil.ia_generada["revision_autorizada"] == "innti-dev+prompt:ia-generada.v2"
    assert perfil.ia_generada["prompt_version"] == "ia-generada.v2"
    assert perfil.splicing["modo"] == "shadow"


def test_perfil_v10_rechaza_revision_v1():
    payload = _perfil_v10()
    payload["pipeline"]["ia_generada"]["revision_autorizada"] = "innti-dev+prompt:ia-generada.v1"
    with pytest.raises(PerfilInvalido, match="revision_autorizada"):
        cargar_perfil(payload)


def test_perfil_v10_rechaza_prompt_v1():
    payload = _perfil_v10()
    payload["pipeline"]["ia_generada"]["prompt_version"] = "ia-generada.v1"
    with pytest.raises(PerfilInvalido, match="prompt_version"):
        cargar_perfil(payload)


def test_perfil_v9_historico_conserva_v1():
    payload = _perfil_v10(revision="innti-dev+prompt:ia-generada.v1")
    payload["pipeline"]["version"] = "v9"
    payload["clave"] = "perfil-2026-09-v9"
    perfil = cargar_perfil(payload)
    assert perfil.ia_generada["prompt_version"] == "ia-generada.v1"


def test_perfil_vlm_innti_ownership_por_etapa():
    """El VLM innti resuelve su ownership por etapa: deteccion sí, clasificacion no."""
    payload = perfil_valido()
    payload["pipeline"]["etapas"] = [
        "integridad", "contexto", "duplicados", "deteccion", "clasificacion_vlm", "score",
    ]
    payload["modelos"] = [
        {"etapa": "integridad", "modelo_id": PERFIL_ID},
        {"etapa": "contexto", "modelo_id": PERFIL_ID},
        {"etapa": "duplicados", "modelo_id": PERFIL_ID},
        {"etapa": "deteccion", "modelo_id": PERFIL_ID, "clave": "vlm-innti-dev"},
        {"etapa": "clasificacion_vlm", "modelo_id": PERFIL_ID, "clave": "vlm-innti-dsp"},
    ]

    perfil = cargar_perfil(payload)

    assert perfil.productores_por_etapa["deteccion"][0].senales_esperadas == ("calidad_imagen",)
    assert perfil.productores_por_etapa["clasificacion_vlm"][0].senales_esperadas == ()


def test_perfil_vlm_innti_clasificacion_no_colisiona_con_deteccion():
    """Ambas etapas declaran la misma clave VLM sin colisión de señales."""
    payload = perfil_valido()
    payload["pipeline"]["etapas"] = ["deteccion", "clasificacion_vlm", "score"]
    payload["modelos"] = [
        {"etapa": "deteccion", "modelo_id": PERFIL_ID, "clave": "vlm-innti-dev"},
        {"etapa": "clasificacion_vlm", "modelo_id": PERFIL_ID, "clave": "vlm-innti-dev"},
    ]
    perfil = cargar_perfil(payload)
    ownership = [
        senal
        for prods in perfil.productores_por_etapa.values()
        for prod in prods
        for senal in prod.senales_esperadas
    ]
    assert ownership == ["calidad_imagen"]
