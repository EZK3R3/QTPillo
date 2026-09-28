"""E2E del productor local CAT-Net de splicing en shadow (CA9).

El caso puro corre sin Postgres; el caso ``integracion`` se salta sin
``QTPILLO_TEST_PG_URL`` y nunca es gate de CI.
"""

from __future__ import annotations

import os
from types import SimpleNamespace

import pytest

from qtpillo_pixelguard.contratos import ProductorDeclaracion, ProductorEjecutor
from qtpillo_pixelguard.perfil import cargar_perfil
from qtpillo_pixelguard.pipeline import componer_corrida

PERFIL_ID = "33333333-3333-4333-8333-333333333333"
MODELO = "11111111-1111-4111-8111-111111111111"
EVID = "22222222-2222-4222-8222-222222222222"
EVID2 = "22222222-2222-4222-8222-222222222223"
EVID3 = "22222222-2222-4222-8222-222222222224"
MAPA = "55555555-5555-4555-8555-555555555555"
REVISION = "331b8059c3f55efec1d9075de79dd153413f2061"
NEAR_DUP = 0.92


def _perfil_v9() -> dict:
    return {
        "perfil_id": PERFIL_ID,
        "clave": "perfil-2026-09-v9",
        "pipeline": {
            "version": "v9",
            "etapas": ["splicing"],
            "compuertas": {
                "splicing": {"todas": [
                    {"clave": "embedding_near_dup", "operador": "gte", "valor": NEAR_DUP}
                ]}
            },
            "minimo_senales": 1,
            "familias_obligatorias": ["hash_cliente"],
            "near_dup_umbral": NEAR_DUP,
            "captura": {
                "clientes_compatibles": ["qtpillo-pwa"],
                "bandas_precision_gps": [{"nombre": "fina", "max_m": 10}],
            },
            "recaptura": {
                "modo": "shadow", "revision_autorizada": "recaptura_fft_cpu.v1",
                "categorias_visibles": ["moire", "cuadricula_pixeles", "bandas_refresco", "reflejos"],
                "timeout_ms_por_evidencia": 500, "timeout_ms_corrida": 1500,
                "licencia_aprobada": True,
            },
            "ia_generada": {
                "modo": "shadow", "servicio": "innti-dev",
                "revision_autorizada": "innti-dev+prompt:ia-generada.v1",
                "prompt_version": "ia-generada.v1",
                "timeout_ms_por_evidencia": 10000, "timeout_ms_corrida": 30000,
            },
            "splicing": {
                "modo": "shadow", "revision_autorizada": REVISION,
                "pesos_clave": "CAT_full_v2",
                "timeout_ms_por_evidencia": 150000, "timeout_ms_corrida": 450000,
                "indicador_agregacion": "percentil_99", "corte_localizacion": 0.5,
                "mapa_max_lado_px": 1024, "categorias_visibles": ["splicing", "copy_move"],
            },
        },
        "pesos": {
            "familias": {
                "hash_cliente": {"peso": 1.0, "senales": {"hash_coincide": 1.0}},
                "splicing": {
                    "peso": 0.0,
                    "senales": {"splicing_prob": 0.5, "trufor_prob": 0.5},
                },
            }
        },
        "umbrales": {
            "senales": {
                "hash_coincide": {
                    "normalizacion": "escalon",
                    "params": {"p_verdadero": 100, "p_falso": 0, "p_nulo": 50},
                    "umbral": 60, "veto": None, "familia": "hash_cliente",
                    "politica": "bloqueante",
                },
                "splicing_prob": {
                    "normalizacion": "rampa",
                    "params": {"v_bueno": 0.0, "v_malo": 1.0},
                    "umbral": 0.5, "veto": None, "familia": "splicing",
                    "politica": "degradante",
                },
                "trufor_prob": {
                    "normalizacion": "rampa",
                    "params": {"v_bueno": 0.0, "v_malo": 1.0},
                    "umbral": 0.5, "veto": None, "familia": "splicing",
                    "politica": "degradante",
                },
                "embedding_near_dup": {
                    "normalizacion": "rampa",
                    "params": {"v_bueno": 0.0, "v_malo": 1.0},
                    "umbral": NEAR_DUP, "veto": None, "familia": "duplicado",
                    "politica": "degradante",
                },
            }
        },
        "bandas": {"umbral_bajo": 40.0, "umbral_alto": 70.0},
        "regla_agregacion": {
            "version": 1, "metodo": "minimo_con_consenso",
            "divergencia_max_puntos": 10.0, "confianza_minima_veto": 0.80,
        },
        "modelos": [
            {"etapa": "splicing", "modelo_id": MODELO, "clave": "splicing-catnet"},
            {"etapa": "splicing", "modelo_id": MODELO, "clave": "splicing-trufor"},
        ],
        "calibrado": False,
    }


def _perfil_v13() -> dict:
    """Perfil v13 (pipeline v10): compuerta de splicing amplia (clave ausente)."""
    perfil = _perfil_v9()
    perfil["clave"] = "perfil-2026-09-v13"
    perfil["pipeline"]["version"] = "v10"
    perfil["pipeline"]["ia_generada"]["revision_autorizada"] = (
        "innti-dev+prompt:ia-generada.v2"
    )
    perfil["pipeline"]["ia_generada"]["prompt_version"] = "ia-generada.v2"
    perfil["pipeline"]["compuertas"] = {}
    return perfil


def _medicion_splicing_shadow(pipeline: str = "v9") -> dict:
    return {
        "clave": "splicing_prob", "familia": "splicing", "estado": "shadow",
        "motivo_omision": None, "valor": 0.81, "valor_bool": None,
        "confianza": None, "modelo_id": MODELO,
        "explicacion": "indicios compatibles con manipulación local (splicing o clonado)",
        "evidencia_salida_id": MAPA,
        "detalle": {
            "revision_modelo": REVISION, "revision_pesos_sha256": "a" * 64,
            "estado_detector": "evaluada", "causa": None, "modo": "shadow",
            "pipeline": pipeline, "productor_id": "catnet_splicing_shadow",
            "categorias_forenses": ["splicing"], "indicador_agregacion": "percentil_99",
            "formato_entrada": "jpeg", "area_sospechosa_pct": 12.0,
            "mapa_evidencia_id": MAPA, "duracion_ms": 1.0, "origen_dato": "real",
        },
    }


def _productores(splicing: bool, *, pipeline: str = "v9"):
    def splicing_callable(ctxs):
        return {
            "mediciones_por_evidencia": {
                eid: [_medicion_splicing_shadow(pipeline)] for eid in ctxs
            },
            "artefactos": [], "embeddings": [], "metricas": {},
        }

    def trufor_callable(ctxs):
        return {
            "mediciones_por_evidencia": {
                eid: [{
                    "clave": "trufor_prob", "familia": "splicing", "estado": "omitida",
                    "motivo_omision": "desactivada_por_configuracion", "valor": None,
                    "valor_bool": None, "confianza": None,
                    "explicacion": "trufor desactivada",
                    "detalle": {"causa": "licencia_no_aprobada", "modo": "desactivado"},
                }] for eid in ctxs
            },
            "artefactos": [], "embeddings": [], "metricas": {},
        }

    prods = [
        ProductorEjecutor(
            ProductorDeclaracion(
                productor_id="splicing_trufor_shadow", modelo_id=MODELO,
                modelo_clave="splicing-trufor", senales_esperadas=("trufor_prob",),
                insumos=("original",),
            ),
            trufor_callable,
        )
    ]
    if splicing:
        prods.insert(0, ProductorEjecutor(
            ProductorDeclaracion(
                productor_id="catnet_splicing_shadow", modelo_id=MODELO,
                modelo_clave="splicing-catnet", senales_esperadas=("splicing_prob",),
                insumos=("original",),
            ),
            splicing_callable,
        ))
    return {"splicing": prods}


def _medicion_hash() -> dict:
    return {
        "clave": "hash_coincide", "familia": "hash_cliente", "estado": "evaluada",
        "motivo_omision": None, "valor": None, "valor_bool": True,
        "confianza": 0.9, "explicacion": "hash ok", "detalle": {},
    }


def test_corrida_shadow_neutral_con_splicing():
    perfil = cargar_perfil(_perfil_v9())
    ctxs = {EVID: {"original": b"\xff\xd8\xff\xe0jpeg"}}
    con = componer_corrida(
        perfil, {EVID: [_medicion_hash()]}, productores=_productores(True),
        contextos_por_evidencia=ctxs,
        valores_para_compuertas={"embedding_near_dup": NEAR_DUP},
    )
    sin = componer_corrida(
        perfil, {EVID: [_medicion_hash()]}, productores=_productores(False),
        contextos_por_evidencia=ctxs,
        valores_para_compuertas={"embedding_near_dup": NEAR_DUP},
    )
    assert isinstance(con, dict) and isinstance(sin, dict)
    splicing = next(
        s for e in con["evidencias"] for s in e["senales"]
        if s["clave"] == "splicing_prob"
    )
    assert splicing["estado_evaluacion"] == "shadow"
    assert splicing["valor"] == 0.81
    assert splicing["peso"] == 0.0 and splicing["contribucion"] == 0.0
    assert splicing["evidencia_salida_id"] == MAPA
    # Neutralidad: score y decisión no cambian al añadir splicing shadow.
    assert con["score"] == sin["score"]
    assert con["decision_umbral"] == sin["decision_umbral"]


def test_corrida_v13_amplia_sin_near_dup():
    """v13: la etapa corre sobre todas las evidencias aunque no haya near-dup."""
    perfil = cargar_perfil(_perfil_v13())
    ctxs = {
        EVID: {"original": b"\xff\xd8\xff\xe0jpeg1"},
        EVID2: {"original": b"\xff\xd8\xff\xe0jpeg2"},
        EVID3: {"original": b"\xff\xd8\xff\xe0jpeg3"},
    }
    base = {eid: [_medicion_hash()] for eid in ctxs}
    con = componer_corrida(
        perfil, base, productores=_productores(True, pipeline="v10"),
        contextos_por_evidencia=ctxs,
    )
    sin = componer_corrida(
        perfil, base, productores=_productores(False),
        contextos_por_evidencia=ctxs,
    )
    assert isinstance(con, dict) and isinstance(sin, dict)
    splicing = [
        s for e in con["evidencias"] for s in e["senales"]
        if s["clave"] == "splicing_prob"
    ]
    # Sin señal de duplicado, las tres evidencias igual se miden.
    assert len(splicing) == 3
    assert all(s["estado_evaluacion"] == "shadow" for s in splicing)
    assert all(s["peso"] == 0.0 and s["contribucion"] == 0.0 for s in splicing)
    # Shadow neutral: score y decisión idénticos al control sin splicing.
    assert con["score"] == sin["score"]
    assert con["decision_umbral"] == sin["decision_umbral"]


@pytest.mark.integracion
def test_corrida_v9_shadow_e2e_postgres():
    """E2E real opt-in: migraciones 70–72 aplicadas y RPCs de CA9 disponibles.

    Sigue el patrón de CA8 (conexión psycopg real) y comprueba además que el
    catálogo, el perfil v9, la columna de etiquetas y el validador del wrapper
    quedan operativos. No es gate de CI.
    """
    database_url = os.environ.get("QTPILLO_TEST_PG_URL")
    if not database_url:
        pytest.skip("QTPILLO_TEST_PG_URL requerido para el E2E PostgreSQL explícito")
    import json

    import psycopg

    with psycopg.connect(database_url) as conexion:
        with conexion.cursor() as cur:
            for firma in (
                "public.validar_splicing_shadow(jsonb)",
                "public.registrar_evaluacion_corrida(jsonb)",
                "public.registrar_evaluacion_corrida_ca8(jsonb)",
                "public.preparar_benchmark_splicing(text,text)",
                "public.autorizar_proveedor_splicing(text,text,text,text[],text,integer,date,numeric,integer,uuid)",
                "public.consultar_aceptacion_proveedor_splicing(text,text,text,text)",
                "public.reservar_transferencia_splicing(text,text,text,uuid,text,text,text,text,numeric,text[])",
                "public.cerrar_transferencia_splicing(uuid,text,bigint,numeric,boolean)",
                "public.transferencias_splicing_abiertas(text)",
            ):
                cur.execute("select to_regprocedure(%s) is not null", (firma,))
                assert cur.fetchone()[0] is True, firma
            cur.execute(
                "select count(*) from information_schema.columns "
                "where table_schema='public' and table_name='dataset_muestras' "
                "and column_name='etiquetas_splicing'"
            )
            assert cur.fetchone()[0] == 1
            cur.execute(
                "select version, (parametros->>'autorizacion_operativa')::boolean, "
                "(parametros->>'pesos_clave') from public.modelos_ia where clave='splicing-catnet'"
            )
            version, autorizacion, pesos = cur.fetchone()
            assert version == REVISION
            assert autorizacion is True and pesos == "CAT_full_v2"
            cur.execute("select count(*) from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v9'")
            assert cur.fetchone()[0] == 1

            # El wrapper CA9 valida el bloque shadow antes de delegar en CA8:
            # un payload no oficial válido no lanza y uno con modo activo sí.
            valido = {
                "resultados": {"splicing_shadow": {
                    "modo": "shadow", "servicio": "splicing-catnet", "revision": REVISION,
                    "revision_pesos_sha256": "a" * 64, "corte_evaluacion": 0.5,
                    "origen_dato": "simulado", "oficialidad": "no_oficial",
                    "candidatos_excluidos": [],
                    "resultados": [{
                        "candidato": "splicing-catnet", "corte_evaluacion": 0.5,
                        "tp": 1, "tn": 1, "fp": 0, "fn": 0,
                        "abstenciones": 0, "no_evaluables": 0, "fallos": 0,
                        "costo_usd": 0, "volumen_bytes": 0,
                        "latencias_ms": {"p50": 1, "p95": 2},
                    }],
                }}
            }
            cur.execute("select public.validar_splicing_shadow(%s::jsonb)", (json.dumps(valido),))
            activo = json.loads(json.dumps(valido))
            activo["resultados"]["splicing_shadow"]["modo"] = "activo"
            with pytest.raises(psycopg.errors.Error):
                cur.execute("select public.validar_splicing_shadow(%s::jsonb)", (json.dumps(activo),))
            conexion.rollback()

            # Regla de oficialidad por productor (migración 88): la exclusión de
            # gobernanza no bloquea al principal; la operativa sí. El caso oficial
            # exige un corpus activo y listo: si el entorno no lo tiene, se salta.
            cur.execute(
                "select dv.clave, dv.dataset_hash from public.dataset_versiones dv "
                "where dv.estado = 'activo' and dv.dataset_hash is not null "
                "and public.dataset_estado_corpus(dv.id) ->> 'estado' = 'listo' limit 1"
            )
            fila = cur.fetchone()
            if fila is None:
                pytest.skip("sin corpus activo listo para el caso oficial de splicing")
            version, dataset_hash = fila
            oficial = {
                "dataset": {"version": version, "hash": dataset_hash,
                            "particion": "test", "semilla": 0},
                "resultados": {"splicing_shadow": {
                    "servicio": "splicing-catnet", "revision": REVISION,
                    "revision_pesos_sha256": "a" * 64, "modo": "shadow",
                    "origen_dato": "real", "corte_evaluacion": 0.5,
                    "resultados": [{
                        "candidato": "splicing-catnet", "tipo": "local",
                        "corte_evaluacion": 0.5, "tp": 1, "tn": 1, "fp": 0, "fn": 0,
                        "abstenciones": 0, "no_evaluables": 0, "fallos": 0,
                        "costo_usd": 0, "volumen_bytes": 0,
                        "latencias_ms": {"p50": 1, "p95": 2},
                    }],
                    "variantes": [], "localizacion": {},
                    "oficialidad": "oficial", "causas_no_oficialidad": [],
                    "candidatos_excluidos": [
                        {"candidato": "turbolens", "causa": "autorizacion_ausente"},
                        {"candidato": "splicing-trufor", "causa": "licencia_no_aprobada"},
                    ],
                }},
            }
            # Gobernanza: no lanza (la exclusión queda visible pero no bloquea).
            cur.execute("select public.validar_splicing_shadow(%s::jsonb)",
                        (json.dumps(oficial),))
            operativa = json.loads(json.dumps(oficial))
            operativa["resultados"]["splicing_shadow"]["candidatos_excluidos"] = [
                {"candidato": "turbolens", "causa": "adaptador_no_disponible"}
            ]
            with pytest.raises(psycopg.errors.Error):
                cur.execute("select public.validar_splicing_shadow(%s::jsonb)",
                            (json.dumps(operativa),))
            conexion.rollback()


@pytest.mark.integracion
def test_corrida_v13_amplia_e2e_postgres():
    """E2E real opt-in: v13 vigente sobre pipeline v10 con la compuerta amplia.

    No es gate de CI. Comprueba el estado publicado por la migración 106 y que
    las cuatro señales shadow siguen degradantes (guardia contra el volteo
    silencioso a bloqueante).
    """
    database_url = os.environ.get("QTPILLO_TEST_PG_URL")
    if not database_url:
        pytest.skip("QTPILLO_TEST_PG_URL requerido para el E2E PostgreSQL explícito")
    import psycopg

    with psycopg.connect(database_url) as conexion:
        with conexion.cursor() as cur:
            cur.execute(
                "select count(*) from antifraude.perfiles_ejecucion "
                "where clave = 'perfil-2026-09-v13'"
            )
            assert cur.fetchone()[0] == 1
            cur.execute(
                "select count(*) from antifraude.perfiles_ejecucion "
                "where estado = 'vigente'"
            )
            assert cur.fetchone()[0] == 1
            cur.execute(
                "select cp.valor ->> 'version', cp.valor #>> '{compuertas,splicing}', "
                "cp.valor #>> '{splicing,timeout_ms_por_evidencia}', "
                "cp.valor #>> '{splicing,timeout_ms_corrida}' "
                "from antifraude.perfiles_ejecucion p "
                "join public.configuraciones cp on cp.id = p.configuracion_pipeline_id "
                "where p.clave = 'perfil-2026-09-v13'"
            )
            version, compuerta, por_evidencia, por_corrida = cur.fetchone()
            assert version == "v10"
            assert compuerta is None
            assert por_evidencia == "150000" and por_corrida == "450000"
            cur.execute(
                "select antifraude.politica_senal_perfil(p.id, s)::text "
                "from antifraude.perfiles_ejecucion p, "
                "unnest(array['moire_fft','ia_generada_prob','splicing_prob','trufor_prob']) s "
                "where p.clave = 'perfil-2026-09-v13'"
            )
            assert [fila[0] for fila in cur.fetchall()] == ["degradante"] * 4
            conexion.rollback()
