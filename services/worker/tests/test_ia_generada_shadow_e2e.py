"""E2E del productor remoto de IA generada en shadow.

El caso puro corre sin Postgres; el caso ``integracion`` se salta sin
``QTPILLO_TEST_PG_URL`` y nunca es gate de CI.
"""

from __future__ import annotations

import json
import os
from types import SimpleNamespace

import httpx
import pytest

from qtpillo_pixelguard.contratos import ProductorDeclaracion
from qtpillo_pixelguard.pipeline import componer_corrida
from qtpillo_pixelguard.perfil import cargar_perfil
from qtpillo_worker.adaptadores.inferencia.ia_generada import (
    GobiernoIA,
    IAGeneradaRemota,
)

PERFIL_ID = "33333333-3333-4333-8333-333333333333"
EVID = "11111111-1111-4111-8111-111111111111"


def _png() -> bytes:
    from io import BytesIO

    from PIL import Image

    buffer = BytesIO()
    Image.new("RGB", (16, 16), (30, 60, 90)).save(buffer, format="PNG")
    return buffer.getvalue()


def _perfil_v8() -> dict:
    return {
        "perfil_id": PERFIL_ID,
        "clave": "perfil-2026-09-v8",
        "pipeline": {
            "version": "v8",
            "etapas": ["integridad", "ia_generada", "score"],
            "compuertas": {},
            "minimo_senales": 1,
            "familias_obligatorias": ["hash_cliente"],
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
        },
        "pesos": {
            "familias": {
                "hash_cliente": {"peso": 1.0, "senales": {"hash_coincide": 1.0}},
                "ia_generada": {"peso": 0.0, "senales": {"ia_generada_prob": 1.0}},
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
                "ia_generada_prob": {
                    "normalizacion": "rampa",
                    "params": {"v_bueno": 0.0, "v_malo": 1.0},
                    "umbral": 0.5, "veto": None, "familia": "ia_generada",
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
            {"etapa": "integridad", "modelo_id": PERFIL_ID},
            {"etapa": "ia_generada", "modelo_id": PERFIL_ID, "clave": "innti-dev"},
        ],
        "calibrado": False,
    }


def _adaptador(handler, gobierno: GobiernoIA) -> IAGeneradaRemota:
    return IAGeneradaRemota(
        api_key="k", transporte=httpx.MockTransport(handler), gobierno=gobierno,
        version_dataset="ds-2026-09-v1",
    )


def _respuesta(indicador: float = 0.9) -> httpx.Response:
    salida = {"estado": "evaluada", "clasificacion": "ia_generada",
              "indicador": indicador, "confianza": 0.8}
    return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(salida)}}]})


def _perfil_y_ejecutor(handler, *, destino="https://litellm.quipux.com/v1", registro=None):
    perfil = cargar_perfil(_perfil_v8())
    registro = registro if registro is not None else {}
    gobierno = GobiernoIA(
        autorizacion=lambda: {
            "autorizado": True, "destino_base_url": destino,
            "retencion_modo": "zdr_contrato", "retencion_dias": 0,
            "retencion_vigencia": "2026-12-31"},
        aceptacion=lambda *_a: True,
        reservar=lambda **_k: registro.setdefault("reservas", []).append(1) or "tx-1",
        cerrar=lambda *_a: None,
        consultar_cache=lambda *_a: None,
        fijar_cache=lambda *_a: None,
    )
    adaptador = _adaptador(handler, gobierno)
    declaracion = ProductorDeclaracion(
        productor_id="ia_generada_remota_shadow", modelo_id=PERFIL_ID,
        modelo_clave="innti-dev", senales_esperadas=("ia_generada_prob",),
        timeout_ms=30000, insumos=("original",),
    )
    from qtpillo_pixelguard.contratos import ProductorEjecutor

    return perfil, {"ia_generada": [ProductorEjecutor(
        declaracion=declaracion, callable=adaptador)]}


def _mediciones_deterministas() -> dict:
    return {
        EVID: [{
            "clave": "hash_coincide", "familia": "hash_cliente", "estado": "evaluada",
            "motivo_omision": None, "valor": None, "valor_bool": True, "confianza": 1.0,
            "detalle": {}, "explicacion": "hash valido",
        }],
    }


def test_corrida_shadow_persiste_valor_y_no_cambia_score():
    perfil, productores = _perfil_y_ejecutor(lambda _r: _respuesta())
    resultado = componer_corrida(
        perfil, _mediciones_deterministas(), productores=productores,
        contextos_por_evidencia={EVID: {"original": _png(), "origen_dato": "real"}},
        origen_dato="real",
    )
    senal = next(s for s in resultado["evidencias"][0]["senales"] if s["clave"] == "ia_generada_prob")
    assert senal["estado_evaluacion"] == "shadow"
    assert senal["valor"] == 0.9
    assert senal["confianza"] == 0.8
    assert senal["peso"] == senal["contribucion"] == 0.0
    assert resultado["score"] == 100.0  # el hash no veta y la señal shadow no puntúa


def test_timeout_conserva_corrida_y_detalle_valido():
    """Un timeout no invalida la corrida y el detalle cumple senal_detalle.v1."""
    import json
    from pathlib import Path

    import jsonschema

    def handler(_request):
        raise httpx.TimeoutException("boom")

    perfil, productores = _perfil_y_ejecutor(handler)
    resultado = componer_corrida(
        perfil, _mediciones_deterministas(), productores=productores,
        contextos_por_evidencia={EVID: {"original": _png(), "origen_dato": "real"}},
        origen_dato="real",
    )
    senal = next(s for s in resultado["evidencias"][0]["senales"] if s["clave"] == "ia_generada_prob")
    assert senal["estado_evaluacion"] == "shadow"
    assert senal["valor"] is None
    assert senal["detalle"]["estado_detector"] == "fallida"
    assert senal["detalle"]["causa"] == "timeout"
    # La corrida completa sigue siendo válida: el timeout solo afecta a su señal.
    assert resultado["score"] == 100.0
    esquema = json.loads(
        (Path(__file__).resolve().parents[3]
         / "packages/contracts/schemas/senal_detalle.v1.json").read_text(encoding="utf-8")
    )
    jsonschema.validate(senal["detalle"], esquema)


def test_destino_no_aprobado_no_invalida_la_corrida():
    """Destino fuera de la allowlist: señal omitida, sin reserva ni request, corrida válida."""
    import json
    from pathlib import Path

    import jsonschema

    llamadas: list[httpx.Request] = []
    registro: dict = {}
    perfil, productores = _perfil_y_ejecutor(
        lambda request: llamadas.append(request) or _respuesta(),
        destino="https://api.innti.dev", registro=registro)
    resultado = componer_corrida(
        perfil, _mediciones_deterministas(), productores=productores,
        contextos_por_evidencia={EVID: {"original": _png(), "origen_dato": "real"}},
        origen_dato="real",
    )
    senal = next(s for s in resultado["evidencias"][0]["senales"] if s["clave"] == "ia_generada_prob")
    assert senal["estado_evaluacion"] == "shadow"
    assert senal["valor"] is None
    assert senal["detalle"]["estado_detector"] == "fallida"
    assert senal["detalle"]["causa"] == "destino_no_aprobado"
    assert senal["peso"] == senal["contribucion"] == 0.0
    assert llamadas == [] and "reservas" not in registro
    # La corrida conserva su score: la señal shadow no puntúa ni bloquea.
    assert resultado["score"] == 100.0
    esquema = json.loads(
        (Path(__file__).resolve().parents[3]
         / "packages/contracts/schemas/senal_detalle.v1.json").read_text(encoding="utf-8")
    )
    jsonschema.validate(senal["detalle"], esquema)


@pytest.mark.integracion
def test_ia_generada_shadow_e2e_postgres():
    database_url = os.environ.get("QTPILLO_TEST_PG_URL")
    if not database_url:
        pytest.skip("QTPILLO_TEST_PG_URL requerido para el E2E PostgreSQL explícito")
    # El E2E live conserva el contrato: migraciones 66-68 aplicadas y RPC de
    # autorización disponible para el rol worker.
    import psycopg

    with psycopg.connect(database_url) as conexion:
        with conexion.cursor() as cur:
            cur.execute("select to_regprocedure('public.validar_ia_generada_shadow(jsonb)') is not null")
            assert cur.fetchone()[0] is True


@pytest.mark.integracion
def test_ia_generada_rpcs_aceptan_float_y_llegan_al_dominio():
    """Las 3 RPCs resuelven con ``float`` y alcanzan su validación de dominio.

    Sin el cast ``::numeric`` Postgres falla con ``UndefinedFunction`` antes de
    ejecutar el cuerpo (mensaje con "does not exist"). Con el cast la función
    resuelve y el error observado es el de dominio esperado.
    """
    database_url = os.environ.get("QTPILLO_TEST_PG_URL")
    if not database_url:
        pytest.skip("QTPILLO_TEST_PG_URL requerido para el E2E PostgreSQL explícito")

    import uuid

    from qtpillo_worker.adaptadores.postgres import PostgresWorker
    from qtpillo_worker.errores import ErrorClasificado

    worker = PostgresWorker(database_url)

    casos = [
        (
            "version_inexistente",
            lambda: worker.reservar_transferencia_ia_generada(
                version=f"inexistente-{uuid.uuid4()}", proveedor_nombre="innti-dev",
                contexto="smoke", muestra_id=None, servicio="innti-dev",
                modelo="modelo-inexistente", revision="r", prompt="p",
                costo_estimado=0.0, datos=[],
            ),
        ),
        (
            "transferencia_inexistente",
            lambda: worker.cerrar_transferencia_ia_generada(
                transferencia_id=str(uuid.uuid4()), resultado="exito",
                volumen_bytes=0, costo_usd=0.0, eliminacion_verificada=True,
            ),
        ),
        (
            "proveedor_inexistente",
            lambda: worker.fijar_cache_ia_generada(
                sha256="b" * 64, proveedor_nombre=f"inexistente-{uuid.uuid4()}",
                servicio="innti-dev", modelo="m", revision="r", prompt="p",
                estado="evaluada", clasificacion="ia_generada",
                indicador=0.5, confianza=0.5,
            ),
        ),
    ]

    for codigo_dominio, llamada in casos:
        with pytest.raises(ErrorClasificado) as raised:
            llamada()
        mensaje = raised.value.__cause__.diag.message_primary or ""
        assert codigo_dominio in mensaje, mensaje
        assert "does not exist" not in mensaje
