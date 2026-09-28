"""CA-neuralmask-plate-recognizer-produccion: lectura OCR de la placa objetivo.

Prueba de costura productiva (heurística `corrección urgente`): la composición,
el puente post-boundary, el upsert de la ficha objetivo y el consumo en la
corrida reales, con dobles SOLO en los bordes (transporte Cloud, Storage/DB y
cursor falsos). No se abre red ni base.

Cubre T1 (config fail-closed), T2 (wiring + hardening del puente), T3
(persistencia con normalización al formato de la base) y T4 (higiene sin PII).
"""

from __future__ import annotations

import hashlib
import io
import logging
import os
import sys
from decimal import Decimal
from types import SimpleNamespace
from unittest import mock

import pytest
from PIL import Image

AQUI = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.abspath(os.path.join(AQUI, "..", "..", ".."))
sys.path.insert(0, os.path.join(RAIZ, "services", "worker", "src"))
sys.path.insert(0, os.path.join(RAIZ, "packages", "pixelguard", "src"))
sys.path.insert(0, os.path.join(RAIZ, "packages", "pixelguard", "tests"))

from qtpillo_worker.adaptadores.persistencia.postgres import (  # noqa: E402
    PostgresRepositorio,
    normalizar_placa_base,
)
from qtpillo_worker.composicion import (  # noqa: E402
    construir_dependencias_corrida,
    construir_ocr_por_evidencia,
)
from qtpillo_worker.config import ConfiguracionOCR, cargar_configuracion_ocr  # noqa: E402
from qtpillo_worker.orquestacion.analisis import (  # noqa: E402
    _persistir_lectura_placa,
    _resolver_ocr_por_evidencia,
    procesar_corrida,
)
from qtpillo_worker.orquestacion.redaccion import coordinar_redaccion  # noqa: E402
from neuralmask.redaccion import NeuralMaskError  # noqa: E402
from qtpillo_pixelguard.perfil import cargar_perfil  # noqa: E402
from test_frontera_contractual import perfil_valido  # noqa: E402

MODELO_PERFIL = "11111111-1111-4111-8111-111111111111"
MODELO_FALLBACK = "22222222-2222-4222-8222-222222222222"
SECRETO = "token-secreto-de-prueba"
URL_VALIDA = "https://api.plate-recognizer.example.com/v1"


def _config(**overrides) -> ConfiguracionOCR:
    base = dict(
        habilitado=True, url=URL_VALIDA, token=SECRETO,
        timeout_ms=10000, confianza_min=0.80,
    )
    base.update(overrides)
    return ConfiguracionOCR(**base)


def _imagen_jpeg(ancho: int = 64, alto: int = 48) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (ancho, alto), (30, 60, 90)).save(buf, format="JPEG")
    return buf.getvalue()


# ---------------------------------------------------------------------------
# T1 — Configuración fail-closed por entorno
# ---------------------------------------------------------------------------


class TestConfigOCR:
    def test_defaults_apagados_sin_entorno(self):
        c = cargar_configuracion_ocr({})
        assert c.habilitado is False
        assert c.habilitado_efectivo is False
        assert c.timeout_ms == 10000
        assert c.confianza_min == 0.80

    def test_happy_valores_exactos(self):
        c = cargar_configuracion_ocr({
            "NEURALMASK_OCR_HABILITADO": "1",
            "NEURALMASK_PLATE_RECOGNIZER_URL": URL_VALIDA,
            "NEURALMASK_PLATE_RECOGNIZER_TOKEN": SECRETO,
            "NEURALMASK_PLATE_RECOGNIZER_TIMEOUT_MS": "5000",
            "NEURALMASK_OCR_CONFIANZA_MIN": "0.9",
        })
        assert c.habilitado_efectivo is True
        assert c.timeout_ms == 5000
        assert c.confianza_min == 0.9

    def test_habilitado_sin_token_no_es_efectivo(self):
        c = cargar_configuracion_ocr({
            "NEURALMASK_OCR_HABILITADO": "1",
            "NEURALMASK_PLATE_RECOGNIZER_URL": URL_VALIDA,
        })
        assert c.habilitado is True
        assert c.habilitado_efectivo is False

    def test_token_sin_habilitado_no_es_efectivo(self):
        c = cargar_configuracion_ocr({
            "NEURALMASK_PLATE_RECOGNIZER_URL": URL_VALIDA,
            "NEURALMASK_PLATE_RECOGNIZER_TOKEN": SECRETO,
        })
        assert c.habilitado_efectivo is False

    @pytest.mark.parametrize("timeout,confianza,e_timeout,e_conf", [
        ("-3", "7", 10000, 0.80),
        ("0", "0", 10000, 0.80),
        ("999999", "0.5", 10000, 0.5),
        ("abc", "abc", 10000, 0.80),
    ])
    def test_invalidos_a_default(self, timeout, confianza, e_timeout, e_conf):
        c = cargar_configuracion_ocr({
            "NEURALMASK_OCR_HABILITADO": "1",
            "NEURALMASK_PLATE_RECOGNIZER_URL": URL_VALIDA,
            "NEURALMASK_PLATE_RECOGNIZER_TOKEN": SECRETO,
            "NEURALMASK_PLATE_RECOGNIZER_TIMEOUT_MS": timeout,
            "NEURALMASK_OCR_CONFIANZA_MIN": confianza,
        })
        assert c.timeout_ms == e_timeout
        assert c.confianza_min == e_conf

    @pytest.mark.parametrize("url", [
        "http://api.ejemplo.com/v1",                 # no https
        "https://api.ejemplo.com:8443/v1",           # puerto
        "https://api.ejemplo.com/v1?q=1",            # query
        "https://user:pass@api.ejemplo.com/v1",      # credenciales
        "https://api.ejemplo.com/v1#frag",           # fragmento
    ])
    def test_url_invalida_se_vacia_sin_raise(self, url):
        c = cargar_configuracion_ocr({
            "NEURALMASK_OCR_HABILITADO": "1",
            "NEURALMASK_PLATE_RECOGNIZER_URL": url,
            "NEURALMASK_PLATE_RECOGNIZER_TOKEN": SECRETO,
        })
        assert c.url == ""
        assert c.habilitado_efectivo is False

    def test_repr_sin_secretos(self):
        r = repr(cargar_configuracion_ocr({
            "NEURALMASK_OCR_HABILITADO": "1",
            "NEURALMASK_PLATE_RECOGNIZER_URL": URL_VALIDA,
            "NEURALMASK_PLATE_RECOGNIZER_TOKEN": SECRETO,
        }))
        assert SECRETO not in r
        assert "plate-recognizer.example.com" not in r
        assert "url_configurada=True" in r
        assert "token_configurado=True" in r


# ---------------------------------------------------------------------------
# T2 — Costura productiva: puente post-boundary + builder de la composición
# ---------------------------------------------------------------------------


def _escritores():
    publicaciones = []
    marcadas = []

    def escribir(eid, tipo, contenido, *, ancho_px, alto_px, modelo_id,
                 regiones_redactadas=None):
        artefacto = {
            "id": f"derivada-{tipo}", "evidencia_id": eid, "tipo": tipo,
            "ruta_storage": f"{eid}/{eid}_{tipo}.jpg",
            "sha256": hashlib.sha256(contenido).hexdigest(),
            "mime": "image/jpeg", "tamano_bytes": len(contenido),
            "ancho_px": ancho_px, "alto_px": alto_px, "modelo_id": modelo_id,
            "regiones_redactadas": regiones_redactadas,
        }
        publicaciones.append(artefacto)
        return artefacto

    def confirmar(artefacto):
        return artefacto

    return escribir, confirmar, publicaciones, marcadas


def _escritores_forma_real():
    """Dobles con la FORMA real de producción (heurística `corrección urgente`).

    `composicion.escribir_derivada` devuelve un artefacto SIN `"id"`, y
    `PostgresRepositorio.registrar_derivada` devuelve `{**artefacto, "id": <id>}`.
    El fake conveniente `_escritores` inyecta `"id"` ya en la escritura y hace
    identidad en la confirmación: esa costura NO existe en producción y ocultaba
    el `KeyError: 'id'` de `orquestacion/redaccion.py:108`.
    """
    publicaciones = []
    confirmaciones = []
    marcadas = []

    def escribir(eid, tipo, contenido, *, ancho_px, alto_px, modelo_id,
                 regiones_redactadas=None):
        artefacto = {
            "evidencia_id": eid, "tipo": tipo,
            "ruta_storage": f"{eid}/{eid}_{tipo}.jpg",
            "sha256": hashlib.sha256(contenido).hexdigest(),
            "mime": "image/jpeg", "tamano_bytes": len(contenido),
            "ancho_px": ancho_px, "alto_px": alto_px, "modelo_id": modelo_id,
            "regiones_redactadas": regiones_redactadas,
        }
        publicaciones.append(artefacto)
        return artefacto

    def confirmar(artefacto):
        confirmado = {**artefacto, "id": f"confirmada-{artefacto['tipo']}"}
        confirmaciones.append(confirmado)
        return confirmado

    return escribir, confirmar, publicaciones, confirmaciones, marcadas


class TestWiringOCR:
    def test_marca_derivada_con_id_confirmado_costura_real(self):
        # Regresión HF-pipeline-derivada-confirmada: antes del fix el pipeline
        # apilaba el objeto PRE-confirmación (sin "id") y `marcar_derivada_verificada`
        # levantaba KeyError, abortando OCR/VLM. Aquí la escritura no trae "id" y
        # la confirmación sí, como en producción.
        escribir, confirmar, publicaciones, _conf, marcadas = _escritores_forma_real()
        salida = coordinar_redaccion(
            "ev-1", _imagen_jpeg(), modelo_id=MODELO_PERFIL,
            detecciones=[{"clase": "placa", "bbox": [0.4, 0.4, 0.2, 0.2], "confianza": 0.9}],
            placa_objetivo_bbox=[0.4, 0.4, 0.2, 0.2],
            consultar_derivada=lambda *_a: None,
            escribir_derivada=escribir, confirmar_registro=confirmar,
            marcar_derivada_verificada=marcadas.append,
            ocr_consumidor=None,
        )

        # El pre-confirm NO trae `id`: marcar con él levantaría KeyError.
        assert "id" not in publicaciones[0]
        # Se marca con el id CONFIRMADO, sin KeyError.
        assert marcadas == ["confirmada-redactada"]
        assert salida["derivada_id"] == "confirmada-redactada"

    def test_entrega_ocr_desde_derivada_protegida_sin_red(self):
        escribir, confirmar, publicaciones, marcadas = _escritores()
        llamadas = {"n": 0, "crop_jpeg": False}

        def transporte(crop, _timeout):
            llamadas["n"] += 1
            llamadas["crop_jpeg"] = crop[:2] == b"\xff\xd8"
            return {"results": [{"plate": "ABC123", "score": 0.92}]}

        salida = coordinar_redaccion(
            "ev-1", _imagen_jpeg(), modelo_id=MODELO_PERFIL,
            detecciones=[{"clase": "placa", "bbox": [0.4, 0.4, 0.2, 0.2], "confianza": 0.9}],
            placa_objetivo_bbox=[0.4, 0.4, 0.2, 0.2],
            consultar_derivada=lambda *_a: None,
            escribir_derivada=escribir, confirmar_registro=confirmar,
            marcar_derivada_verificada=marcadas.append,
            ocr_consumidor={"transport": transporte, "umbral": 0.80, "timeout_ms": 10000},
        )

        assert salida["reutilizada"] is False
        assert salida["ocr_entrega"]["estado"] == "entregada"
        assert salida["ocr_entrega"]["texto"] == "ABC123"
        assert salida["ocr_entrega"]["confianza_informada"] == pytest.approx(0.92)
        assert llamadas == {"n": 1, "crop_jpeg": True}
        assert marcadas == ["derivada-redactada"]
        assert [p["tipo"] for p in publicaciones] == ["redactada", "miniatura"]

    def test_fallo_ocr_aislado_conserva_redaccion(self):
        escribir, confirmar, publicaciones, marcadas = _escritores()

        def transporte(_crop, _timeout):
            raise NeuralMaskError("TIMEOUT", True, "ref-prueba")

        salida = coordinar_redaccion(
            "ev-1", _imagen_jpeg(), modelo_id=MODELO_PERFIL,
            detecciones=[{"clase": "placa", "bbox": [0.4, 0.4, 0.2, 0.2], "confianza": 0.9}],
            placa_objetivo_bbox=[0.4, 0.4, 0.2, 0.2],
            consultar_derivada=lambda *_a: None,
            escribir_derivada=escribir, confirmar_registro=confirmar,
            marcar_derivada_verificada=marcadas.append,
            ocr_consumidor={
                "transport": transporte, "umbral": 0.80, "timeout_ms": 10000,
                "cola_send": None,
            },
        )

        # `cola_send=None` + fallo temporal -> SALIDA_INVALIDA del adaptador; el
        # puente lo aísla y la redacción sigue intacta.
        assert salida["ocr_entrega"] is None
        assert salida["reutilizada"] is False
        assert [p["tipo"] for p in publicaciones] == ["redactada", "miniatura"]
        assert marcadas == ["derivada-redactada"]

    def test_sin_consumidor_no_llama_ocr(self):
        escribir, confirmar, _publicaciones, _marcadas = _escritores()
        salida = coordinar_redaccion(
            "ev-1", _imagen_jpeg(), modelo_id=MODELO_PERFIL,
            detecciones=[{"clase": "placa", "bbox": [0.4, 0.4, 0.2, 0.2], "confianza": 0.9}],
            placa_objetivo_bbox=[0.4, 0.4, 0.2, 0.2],
            consultar_derivada=lambda *_a: None,
            escribir_derivada=escribir, confirmar_registro=confirmar,
            ocr_consumidor=None,
        )
        assert salida["ocr_entrega"] is None

    def test_reuso_de_derivada_no_dispara_ocr(self):
        def transporte(*_a):
            raise AssertionError("el OCR no debe correr al reutilizar la derivada")

        salida = coordinar_redaccion(
            "ev-1", _imagen_jpeg(), modelo_id=MODELO_PERFIL,
            placa_objetivo_bbox=[0.4, 0.4, 0.2, 0.2],
            consultar_derivada=lambda *_a: "derivada-existente",
            marcar_derivada_verificada=lambda *_a: None,
            ocr_consumidor={"transport": transporte, "umbral": 0.80, "timeout_ms": 10000},
        )
        assert salida["reutilizada"] is True
        assert salida["ocr_entrega"] is None

    def test_builder_solo_arma_consumidores_del_objetivo(self):
        puerto = construir_ocr_por_evidencia(_config(timeout_ms=5000, confianza_min=0.9))
        mapa = {"ev-1": [0.4, 0.4, 0.2, 0.2], "ev-2": [0.1, 0.1, 0.2, 0.2]}
        consumidores = puerto("rep-1", ["ev-1", "ev-2", "ev-3"], mapa)

        assert set(consumidores) == {"ev-1", "ev-2"}
        assert consumidores["ev-1"]["umbral"] == 0.9
        assert consumidores["ev-1"]["timeout_ms"] == 5000
        assert consumidores["ev-1"]["cola_send"] is None
        assert callable(consumidores["ev-1"]["transport"])

    def test_builder_apagado_o_sin_credencial_no_arma(self):
        assert construir_ocr_por_evidencia(None) is None
        assert construir_ocr_por_evidencia(_config(habilitado=False)) is None
        assert construir_ocr_por_evidencia(_config(url="")) is None
        assert construir_ocr_por_evidencia(_config(token="")) is None

    def test_composicion_inyecta_clave_solo_si_efectivo(self):
        deps = _deps_composicion(_config())
        assert callable(deps["ocr_por_evidencia"])
        assert callable(deps["registrar_lectura_placa"])
        consumidores = deps["ocr_por_evidencia"](
            "rep-1", ["ev-1", "ev-2"], {"ev-1": [0.4, 0.4, 0.2, 0.2]}
        )
        assert set(consumidores) == {"ev-1"}

        deps_apagada = _deps_composicion(_config(habilitado=False))
        assert "ocr_por_evidencia" not in deps_apagada

        deps_sin_credencial = _deps_composicion(_config(token=""))
        assert "ocr_por_evidencia" not in deps_sin_credencial

    def test_composicion_sin_config_ocr_no_inyecta(self):
        deps = _deps_composicion(None)
        assert "ocr_por_evidencia" not in deps


def _deps_composicion(config_ocr, *, repositorio=None, storage=None):
    """Dobles mínimos de la raíz de composición; no abre red ni base."""
    return construir_dependencias_corrida(
        config=SimpleNamespace(
            worker_id="w-prueba", heartbeat_interval_s=30,
            max_run_seconds=540, cierre_detalle="minimo",
        ),
        postgres=mock.MagicMock(),
        repositorio=repositorio if repositorio is not None else mock.MagicMock(),
        storage=storage if storage is not None else mock.MagicMock(),
        coordinador_contexto=mock.MagicMock(),
        incluir_neurocnt=False,
        config_ocr=config_ocr,
    )


# ---------------------------------------------------------------------------
# T1 (CA-lectura-placa-hasta-backoffice) — reintento OCR en la rama de reuso
# ---------------------------------------------------------------------------


class TestReuseOCR:
    """La corrida que reutiliza la derivada reintenta la lectura UNA vez.

    Cubre la devolución de un expediente: los bytes salen de la derivada ya
    publicada (fake de descarga), nunca del original. `coordinar_redaccion` es la
    real; los dobles están solo en los bordes (transporte, descarga y marca).
    """

    def test_reuso_lee_una_vez_sobre_la_derivada_publicada(self):
        marcadas = []
        descargas = []
        llamadas = {"n": 0}

        def descargar_derivada(derivada_id):
            descargas.append(derivada_id)
            return _imagen_jpeg()

        def transporte(crop, _timeout):
            llamadas["n"] += 1
            assert crop[:2] == b"\xff\xd8"
            return {"results": [{"plate": "ABC123", "score": 0.92}]}

        salida = coordinar_redaccion(
            "ev-1", _imagen_jpeg(), modelo_id=MODELO_PERFIL,
            placa_objetivo_bbox=[0.4, 0.4, 0.2, 0.2],
            consultar_derivada=lambda *_a: "derivada-existente",
            descargar_derivada=descargar_derivada,
            marcar_derivada_verificada=marcadas.append,
            ocr_consumidor={
                "transport": transporte, "umbral": 0.80, "timeout_ms": 10000,
                "cola_send": None,
            },
        )

        assert salida["reutilizada"] is True
        assert salida["derivada_id"] == "derivada-existente"
        # No se publica ni escribe una derivada nueva.
        assert salida["artefactos"] == []
        assert salida["ocr_entrega"]["estado"] == "entregada"
        assert salida["ocr_entrega"]["texto"] == "ABC123"
        assert salida["ocr_entrega"]["confianza_informada"] == pytest.approx(0.92)
        assert salida["intento_placa"] == "obtenida"
        assert marcadas == ["derivada-existente"]
        assert descargas == ["derivada-existente"]
        assert llamadas == {"n": 1}

    def test_reuso_sin_consumidor_no_intenta(self):
        def descargar(*_a):
            raise AssertionError("sin consumidor no debe descargar la derivada")

        salida = coordinar_redaccion(
            "ev-1", _imagen_jpeg(), modelo_id=MODELO_PERFIL,
            placa_objetivo_bbox=[0.4, 0.4, 0.2, 0.2],
            consultar_derivada=lambda *_a: "derivada-existente",
            descargar_derivada=descargar,
            marcar_derivada_verificada=lambda *_a: None,
            ocr_consumidor=None,
        )
        assert salida["reutilizada"] is True
        assert salida["ocr_entrega"] is None
        assert salida["intento_placa"] == "no_intentada"

    def test_reuso_sin_bbox_no_intenta(self):
        def descargar(*_a):
            raise AssertionError("sin ubicación objetivo no debe descargar")

        salida = coordinar_redaccion(
            "ev-1", _imagen_jpeg(), modelo_id=MODELO_PERFIL,
            placa_objetivo_bbox=None,
            consultar_derivada=lambda *_a: "derivada-existente",
            descargar_derivada=descargar,
            marcar_derivada_verificada=lambda *_a: None,
            ocr_consumidor={"transport": lambda *_a: None, "umbral": 0.80, "timeout_ms": 10000},
        )
        assert salida["reutilizada"] is True
        assert salida["ocr_entrega"] is None
        assert salida["intento_placa"] == "no_intentada"

    def test_reuso_sin_puerto_descarga_no_intenta(self):
        def transporte(*_a):
            raise AssertionError("sin puerto de descarga no debe haber OCR")

        salida = coordinar_redaccion(
            "ev-1", _imagen_jpeg(), modelo_id=MODELO_PERFIL,
            placa_objetivo_bbox=[0.4, 0.4, 0.2, 0.2],
            consultar_derivada=lambda *_a: "derivada-existente",
            marcar_derivada_verificada=lambda *_a: None,
            ocr_consumidor={"transport": transporte, "umbral": 0.80, "timeout_ms": 10000},
        )
        assert salida["reutilizada"] is True
        assert salida["ocr_entrega"] is None
        assert salida["intento_placa"] == "no_intentada"

    def test_reuso_descarga_fallida_deja_sin_resultado(self):
        def descargar(*_a):
            raise RuntimeError("Storage no disponible")

        salida = coordinar_redaccion(
            "ev-1", _imagen_jpeg(), modelo_id=MODELO_PERFIL,
            placa_objetivo_bbox=[0.4, 0.4, 0.2, 0.2],
            consultar_derivada=lambda *_a: "derivada-existente",
            descargar_derivada=descargar,
            marcar_derivada_verificada=lambda *_a: None,
            ocr_consumidor={
                "transport": lambda *_a: None, "umbral": 0.80, "timeout_ms": 10000,
                "cola_send": None,
            },
        )
        assert salida["reutilizada"] is True
        assert salida["ocr_entrega"] is None
        assert salida["intento_placa"] == "sin_resultado"

    def test_reuso_fallo_de_transporte_deja_sin_resultado(self):
        def transporte(_crop, _timeout):
            raise NeuralMaskError("TIMEOUT", True, "ref-prueba")

        salida = coordinar_redaccion(
            "ev-1", _imagen_jpeg(), modelo_id=MODELO_PERFIL,
            placa_objetivo_bbox=[0.4, 0.4, 0.2, 0.2],
            consultar_derivada=lambda *_a: "derivada-existente",
            descargar_derivada=lambda _id: _imagen_jpeg(),
            marcar_derivada_verificada=lambda *_a: None,
            ocr_consumidor={
                "transport": transporte, "umbral": 0.80, "timeout_ms": 10000,
                "cola_send": None,
            },
        )
        assert salida["reutilizada"] is True
        assert salida["ocr_entrega"] is None
        assert salida["intento_placa"] == "sin_resultado"

    def test_composicion_cablea_descarga_de_la_derivada(self):
        repositorio = mock.MagicMock()
        repositorio.ruta_derivada_por_id = lambda derivada_id: {
            "bucket": "evidencias-derivadas",
            "ruta_storage": f"{derivada_id}/{derivada_id}_redactada.jpg",
        }

        def descargar_origen(bucket, ruta):
            return f"{bucket}:{ruta}".encode()

        storage = mock.MagicMock()
        storage.descargar_origen = descargar_origen
        deps = _deps_composicion(
            None, repositorio=repositorio, storage=storage,
        )

        assert callable(deps["descargar_derivada"])
        assert deps["descargar_derivada"]("der-1") == (
            b"evidencias-derivadas:der-1/der-1_redactada.jpg"
        )

    def test_composicion_sin_accesor_de_ruta_no_inyecta_descarga(self):
        repositorio = mock.MagicMock()
        repositorio.ruta_derivada_por_id = None
        deps = _deps_composicion(None, repositorio=repositorio)
        assert "descargar_derivada" not in deps


# ---------------------------------------------------------------------------
# T3 — Persistencia: normalización + upsert en la ficha objetivo
# ---------------------------------------------------------------------------


class CursorFalso:
    #: Confirmación por filas que exige el repositorio (T3): el doble declara
    #: una fila afectada por defecto y cada test lo ajusta si necesita 0.
    rowcount = 1

    def __init__(self, respuestas):
        self.respuestas = list(respuestas)
        self.sentencias: list[tuple[str, tuple]] = []
        self.cerrado = False

    def execute(self, sql, params):
        self.sentencias.append((sql, params))

    def fetchone(self):
        return self.respuestas.pop(0) if self.respuestas else None

    def close(self):
        self.cerrado = True


class ConexionFalsa:
    def __init__(self, cursor):
        self.cursor_falso = cursor
        self.commits = 0
        self.rollbacks = 0

    def cursor(self):
        return self.cursor_falso

    def commit(self):
        self.commits += 1

    def rollback(self):
        self.rollbacks += 1

    def close(self):
        return None


def _repo(respuestas):
    cursor = CursorFalso(respuestas)
    conexion = ConexionFalsa(cursor)
    repo = PostgresRepositorio("postgres://test", connect=lambda _url: conexion)
    return repo, cursor, conexion


def _sentencias(cursor) -> str:
    return " ".join(sql for sql, _ in cursor.sentencias).lower()


@pytest.mark.parametrize("texto,esperado", [
    ("abc123", "ABC123"),
    ("ABC-123", "ABC123"),
    ("ab c12d", "ABC12D"),
    ("AB12", None),
    ("abc1234", None),
    ("", None),
    (None, None),
])
def test_normalizar_placa_base(texto, esperado):
    assert normalizar_placa_base(texto) == esperado


class TestPersistenciaLectura:
    def test_inserta_fila_objetivo_normalizada(self):
        repo, cursor, conexion = _repo([("modelo-uuid",), None])

        resultado = repo.registrar_lectura_placa(
            "rep-1", "ev-1", [0.4, 0.4, 0.2, 0.2], "abc-123", 0.92,
        )

        assert resultado == {"estado": "registrada"}
        assert "insert into public.vehiculos_reporte" in _sentencias(cursor)
        insert_sql, insert_params = next(
            (sql, params) for sql, params in cursor.sentencias
            if "insert into public.vehiculos_reporte" in sql.lower()
        )
        assert "es_objetivo" in insert_sql.lower()
        assert "true" in insert_sql.lower()
        assert insert_params[0] == "rep-1"
        assert insert_params[1] == "ev-1"
        assert "ABC123" in insert_params
        assert " " not in insert_params[insert_params.index("ABC123")]
        assert "-" not in insert_params[insert_params.index("ABC123")]
        assert pytest.approx(0.92) == float(insert_params[4])
        assert "modelo-uuid" in insert_params
        assert conexion.commits == 1
        assert conexion.rollbacks == 0

    def test_actualiza_fila_objetivo_existente(self):
        repo, cursor, conexion = _repo([("modelo-uuid",), ("fila-objetivo",)])

        resultado = repo.registrar_lectura_placa(
            "rep-1", "ev-2", [0.1, 0.1, 0.2, 0.2], "XYZ987", 0.88,
        )

        assert resultado == {"estado": "actualizada"}
        assert "update public.vehiculos_reporte" in _sentencias(cursor)
        assert "insert into public.vehiculos_reporte" not in _sentencias(cursor)
        assert conexion.commits == 1

    @pytest.mark.parametrize("texto,confianza,bbox,motivo", [
        ("AB12", 0.9, [0.4, 0.4, 0.2, 0.2], "formato_no_admitido"),
        ("ABC123", 0, [0.4, 0.4, 0.2, 0.2], "confianza_invalida"),
        ("ABC123", 9, [0.4, 0.4, 0.2, 0.2], "confianza_invalida"),
        ("ABC123", 0.9, [1.5, 0.0, 0.1, 0.1], "bbox_invalida"),
    ])
    def test_descarta_sin_escribir(self, texto, confianza, bbox, motivo):
        repo, cursor, conexion = _repo([])

        resultado = repo.registrar_lectura_placa(
            "rep-1", "ev-1", bbox, texto, confianza,
        )

        assert resultado == {"estado": "descartada", "motivo": motivo}
        assert cursor.sentencias == []
        assert conexion.commits == 0
        assert conexion.rollbacks == 0

    def test_modelo_sin_alta_no_escribe_fila(self):
        repo, cursor, conexion = _repo([None])

        resultado = repo.registrar_lectura_placa(
            "rep-1", "ev-1", [0.4, 0.4, 0.2, 0.2], "ABC123", 0.9,
        )

        assert resultado == {"estado": "no_registrada", "motivo": "modelo_sin_alta"}
        assert "insert into public.vehiculos_reporte" not in _sentencias(cursor)
        assert "update public.vehiculos_reporte" not in _sentencias(cursor)
        assert conexion.commits == 1

    def test_acepta_decimal_de_la_base(self):
        # `placa_confianza` es `numeric(5,4)`: llega/parte como `Decimal`.
        repo, cursor, _conexion = _repo([("modelo-uuid",), None])

        resultado = repo.registrar_lectura_placa(
            "rep-1", "ev-1", [0.4, 0.4, 0.2, 0.2],
            "ABC123", Decimal("0.9200"),
        )

        assert resultado == {"estado": "registrada"}

    def test_ruta_derivada_por_id_devuelve_ubicacion_viva(self):
        derivada_id = "11111111-1111-4111-8111-111111111111"
        repo, cursor, conexion = _repo([("evidencias-derivadas", "ev-1/ev-1_redactada.jpg")])

        resultado = repo.ruta_derivada_por_id(derivada_id)

        assert resultado == {
            "bucket": "evidencias-derivadas",
            "ruta_storage": "ev-1/ev-1_redactada.jpg",
        }
        sql, params = cursor.sentencias[0]
        normalizado = " ".join(sql.lower().split())
        assert "from public.evidencias" in normalizado
        assert "tipo = 'redactada'" in normalizado
        assert "purgado_en is null" in normalizado
        assert params == (derivada_id,)
        assert conexion.commits == 1

    @pytest.mark.parametrize("derivada_id,respuestas", [
        ("11111111-1111-4111-8111-111111111111", [None]),
        ("11111111-1111-4111-8111-111111111111", [("evidencias-derivadas", None)]),
        ("no-es-uuid", []),
        (None, []),
        ("", []),
    ])
    def test_ruta_derivada_por_id_ausente_o_invalida_no_lanza(self, derivada_id, respuestas):
        repo, cursor, _ = _repo(respuestas)

        assert repo.ruta_derivada_por_id(derivada_id) is None

        if not isinstance(derivada_id, str) or derivada_id != (
            "11111111-1111-4111-8111-111111111111"
        ):
            assert cursor.sentencias == []


# ---------------------------------------------------------------------------
# Analisis — la lectura nunca tumba la corrida
# ---------------------------------------------------------------------------


class _BloqueFijo(Exception):
    pass


def _perfil_ocr():
    bruto = perfil_valido(minimo_senales=1, familias_obligatorias=["metadatos"])
    bruto["modelos"] = [
        {"etapa": etapa, "modelo_id": MODELO_PERFIL}
        for etapa in bruto["pipeline"]["etapas"]
    ]
    bruto["modelos"].append({"etapa": "redaccion", "modelo_id": MODELO_PERFIL})
    return cargar_perfil(bruto)


def _deps_corrida_ocr(evidencias, *, registro_placa):
    llamadas = {"persistidos": 0, "completados": 0, "placa_args": []}
    trabajo = {
        "analisis_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        "reporte_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        "perfil_ejecucion_id": "perfil-2026-09-v2",
        "modelo_id": MODELO_FALLBACK,
        "evidencia_ids": list(evidencias),
    }

    def coordinar(evidencia_id, original, **kwargs):
        return {
            "evidencia_id": evidencia_id,
            "derivada_id": f"derivada-{evidencia_id}",
            "reutilizada": False,
            "artefactos": [{"evidencia_id": evidencia_id, "tipo": "redactada"}],
            "ocr_entrega": {
                "estado": "entregada", "texto": "ABC123",
                "confianza_informada": 0.92,
            },
        }

    def registrar_placa(*args):
        llamadas["placa_args"].append(args)
        return registro_placa(*args)

    deps = {
        "tomar_analisis": lambda: trabajo,
        "perfil_por_id": lambda _pid: _perfil_ocr(),
        "registrar_acceso": lambda *_a: None,
        "descargar_origen": lambda ids: [b"original:" + eid.encode() for eid in ids],
        "buscar_vecinos": lambda _ids: [],
        "coordinar_redaccion": coordinar,
        "consultar_derivada": lambda _eid, _modelo: None,
        "placa_objetivo_por_evidencia": {eid: [0.4, 0.4, 0.2, 0.2] for eid in evidencias},
        "ocr_por_evidencia": {eid: {"transport": lambda *_a: None} for eid in evidencias},
        "registrar_lectura_placa": registrar_placa,
        "llamar_pixelguard": lambda originales, _vecinos, _perfil, *_a, **_kw: {
            "version": 1,
            "evidencias": [
                {"evidencia_id": eid, "linaje": "original->derivada->pixelguard"}
                for eid in evidencias
            ],
            "score": 50.0,
            "agregacion": {"metodo": "minimo_con_consenso"},
            "origen_dato": "simulado",
            "etapas": [
                {
                    "etapa": etapa, "orden": i + 1, "estado": "ok",
                    "iniciado_en": None, "finalizado_en": None, "motivo_omision": None,
                    "error": None, "metricas": {}, "senales_omitidas": [],
                    "senales_fallidas": [], "trazabilidad": [],
                }
                for i, etapa in enumerate(getattr(_perfil, "pipeline_etapas", []))
            ],
            "embeddings": [],
            "artefactos": [],
            "score_bruto": 50.0,
            "decision_umbral": "revisar",
            "revision_sugerida": False,
            "evidencia_determinante_id": evidencias[0] if evidencias else None,
            "probabilidad_plagio": None,
            "probabilidad_fraude": None,
            "perfil_id": _perfil.perfil_id,
        },
        "validar": lambda *_a, **_kw: None,
        "persistir": lambda *_a: llamadas.update(persistidos=llamadas["persistidos"] + 1),
        "completar": lambda *_a: llamadas.update(completados=llamadas["completados"] + 1),
        "reintentar": lambda *_a: llamadas.update(accion="reintentar"),
        "marcar_incompleto": lambda *_a: llamadas.update(accion="incompleto"),
        "latir": lambda _aid: None,
    }

    # `_perfil` se resuelve una sola vez para el fake de pixelguard.
    perfil = deps["perfil_por_id"](trabajo["perfil_ejecucion_id"])
    deps["llamar_pixelguard"] = lambda originales, _vecinos, _p, *_a, **_kw: {
        "version": 1,
        "evidencias": [
            {"evidencia_id": eid, "linaje": "original->derivada->pixelguard"}
            for eid in evidencias
        ],
        "score": 50.0,
        "agregacion": {"metodo": "minimo_con_consenso"},
        "origen_dato": "simulado",
        "etapas": [
            {
                "etapa": etapa, "orden": i + 1, "estado": "ok",
                "iniciado_en": None, "finalizado_en": None, "motivo_omision": None,
                "error": None, "metricas": {}, "senales_omitidas": [],
                "senales_fallidas": [], "trazabilidad": [],
            }
            for i, etapa in enumerate(getattr(perfil, "pipeline_etapas", []))
        ],
        "embeddings": [], "artefactos": [], "score_bruto": 50.0,
        "decision_umbral": "revisar", "revision_sugerida": False,
        "evidencia_determinante_id": evidencias[0] if evidencias else None,
        "probabilidad_plagio": None, "probabilidad_fraude": None,
        "perfil_id": perfil.perfil_id,
    }
    return deps, llamadas


class TestConsumoOCR:
    def test_persiste_lectura_entregada_con_bbox_objetivo(self):
        deps, llamadas = _deps_corrida_ocr(
            ["ev-1"], registro_placa=lambda *_a: {"estado": "registrada"},
        )

        decision = procesar_corrida(deps)

        assert decision.accion == "completar"
        assert llamadas["completados"] == 1
        assert llamadas["placa_args"] == [
            ("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "ev-1",
             [0.4, 0.4, 0.2, 0.2], "ABC123", 0.92)
        ]

    def test_fallo_de_persistencia_no_tumba_la_corrida(self, caplog):
        def boom(*_a):
            raise RuntimeError("fallo de persistencia con ABC123")

        deps, llamadas = _deps_corrida_ocr(["ev-1"], registro_placa=boom)

        with caplog.at_level(logging.WARNING):
            decision = procesar_corrida(deps)

        assert decision.accion == "completar"
        assert llamadas["completados"] == 1
        assert "lectura_placa_no_persistida" in caplog.text
        assert "ABC123" not in caplog.text

    def test_sin_puerto_ocr_la_corrida_sigue(self):
        deps, llamadas = _deps_corrida_ocr(
            ["ev-1"], registro_placa=lambda *_a: {"estado": "registrada"},
        )
        deps.pop("ocr_por_evidencia")
        deps.pop("registrar_lectura_placa")

        decision = procesar_corrida(deps)

        assert decision.accion == "completar"
        assert llamadas["placa_args"] == []


# ---------------------------------------------------------------------------
# T2 (CA-lectura-placa-hasta-backoffice) — constancia sin_resultado en descarte
# ---------------------------------------------------------------------------


class TestConstanciaDescarte:
    """Todo intento de lectura no utilizable deja `sin_resultado` (nunca `en_curso`)."""

    def _trabajo(self):
        return {"reporte_id": "rep-1", "analisis_id": "an-1"}

    def test_entrega_no_utilizable_deja_sin_resultado(self, caplog):
        registro = []
        deps = {
            "registrar_lectura_placa": lambda *_a: (_ for _ in ()).throw(
                AssertionError("una entrega no utilizable no debe persistir lectura")
            ),
            "registrar_intento_placa": lambda rep, ev, estado, bbox: registro.append(
                (rep, ev, estado)
            ),
        }
        with caplog.at_level(logging.WARNING):
            _persistir_lectura_placa(
                deps, self._trabajo(), "an-1", "ev-1",
                {"ocr_entrega": {
                    "estado": "archivada",
                    "envelope": {"codigo": "SALIDA_INVALIDA"},
                }},
                {"ev-1": [0.4, 0.4, 0.2, 0.2]},
            )
        assert registro == [("rep-1", "ev-1", "sin_resultado")]
        assert "ocr_lectura_no_utilizable" in caplog.text

    def test_descarte_del_puerto_deja_sin_resultado(self):
        registro = []
        deps = {
            "registrar_lectura_placa": lambda *_a: {
                "estado": "descartada", "motivo": "formato_no_admitido",
            },
            "registrar_intento_placa": lambda rep, ev, estado, bbox: registro.append(estado),
        }
        _persistir_lectura_placa(
            deps, self._trabajo(), "an-1", "ev-1",
            {"intento_placa": "obtenida", "ocr_entrega": {
                "estado": "entregada", "texto": "AB12", "confianza_informada": 0.9,
            }},
            {"ev-1": [0.4, 0.4, 0.2, 0.2]},
        )
        assert registro == ["sin_resultado"]

    def test_modelo_sin_alta_deja_sin_resultado(self):
        registro = []
        deps = {
            "registrar_lectura_placa": lambda *_a: {
                "estado": "no_registrada", "motivo": "modelo_sin_alta",
            },
            "registrar_intento_placa": lambda rep, ev, estado, bbox: registro.append(estado),
        }
        _persistir_lectura_placa(
            deps, self._trabajo(), "an-1", "ev-1",
            {"intento_placa": "obtenida", "ocr_entrega": {
                "estado": "entregada", "texto": "ABC123", "confianza_informada": 0.9,
            }},
            {"ev-1": [0.4, 0.4, 0.2, 0.2]},
        )
        assert registro == ["sin_resultado"]

    def test_lectura_registrada_no_registra_intento(self):
        registro = []
        deps = {
            "registrar_lectura_placa": lambda *_a: {"estado": "registrada"},
            "registrar_intento_placa": lambda *a: registro.append(a),
        }
        _persistir_lectura_placa(
            deps, self._trabajo(), "an-1", "ev-1",
            {"intento_placa": "obtenida", "ocr_entrega": {
                "estado": "entregada", "texto": "ABC123", "confianza_informada": 0.9,
            }},
            {"ev-1": [0.4, 0.4, 0.2, 0.2]},
        )
        assert registro == []

    def test_fallo_de_persistencia_deja_sin_resultado_sin_tumbar(self, caplog):
        registro = []

        def boom(*_a):
            raise RuntimeError("detalle con ABC123")

        deps = {
            "registrar_lectura_placa": boom,
            "registrar_intento_placa": lambda rep, ev, estado, bbox: registro.append(estado),
        }
        with caplog.at_level(logging.WARNING):
            _persistir_lectura_placa(
                deps, self._trabajo(), "an-1", "ev-1",
                {"intento_placa": "obtenida", "ocr_entrega": {
                    "estado": "entregada", "texto": "ABC123", "confianza_informada": 0.9,
                }},
                {"ev-1": [0.4, 0.4, 0.2, 0.2]},
            )
        assert registro == ["sin_resultado"]
        assert "lectura_placa_no_persistida" in caplog.text
        assert "ABC123" not in caplog.text

    def test_intento_no_pisa_una_placa_obtenida(self):
        # `registrar_intento_placa` real: una fila con placa nunca se degrada.
        repo, cursor, conexion = _repo([("fila-objetivo", "ABC123")])

        resultado = repo.registrar_intento_placa(
            "rep-1", "ev-1", "sin_resultado", [0.4, 0.4, 0.2, 0.2],
        )

        assert resultado == {"estado": "conservada", "intento": "sin_resultado"}
        assert "update public.vehiculos_reporte" not in _sentencias(cursor)
        assert conexion.commits == 1


# ---------------------------------------------------------------------------
# T4 — Higiene sin PII
# ---------------------------------------------------------------------------


class TestHigieneOCR:
    def test_resolver_ocr_no_filtra_ni_propaga(self, caplog):
        deps = {"ocr_por_evidencia": lambda *_a: (_ for _ in ()).throw(RuntimeError("ABC123"))}
        with caplog.at_level(logging.WARNING):
            resultado = _resolver_ocr_por_evidencia(
                deps, {"analisis_id": "an-1"}, ["ev-1"], {"ev-1": [0.4, 0.4, 0.2, 0.2]},
            )
        assert resultado == {}
        assert "ocr_por_evidencia_fallido" in caplog.text
        assert "ABC123" not in caplog.text

    def test_logs_de_persistencia_sin_placa_ni_token(self, caplog):
        def boom(*_a):
            raise RuntimeError("detalle con ABC123 y " + SECRETO)

        with caplog.at_level(logging.WARNING):
            _persistir_lectura_placa(
                {"registrar_lectura_placa": lambda *_a: None},
                {"reporte_id": "rep-1", "analisis_id": "an-1"}, "an-1", "ev-1",
                {"ocr_entrega": {"estado": "agotada", "envelope": {"codigo": "TIMEOUT"}}},
                {"ev-1": [0.4, 0.4, 0.2, 0.2]},
            )
            _persistir_lectura_placa(
                {"registrar_lectura_placa": boom},
                {"reporte_id": "rep-1", "analisis_id": "an-1"}, "an-1", "ev-1",
                {"ocr_entrega": {
                    "estado": "entregada", "texto": "ABC123", "confianza_informada": 0.92,
                }},
                {"ev-1": [0.4, 0.4, 0.2, 0.2]},
            )

        assert "ocr_lectura_no_utilizable" in caplog.text
        assert "lectura_placa_no_persistida" in caplog.text
        assert "ABC123" not in caplog.text
        assert SECRETO not in caplog.text

    def test_entrega_de_fallo_no_lleva_placa(self):
        # El envelope de diagnóstico del adaptador nunca incluye la lectura.
        resultado = _persistir_lectura_placa(
            {"registrar_lectura_placa": lambda *_a: None},
            {"reporte_id": "rep-1", "analisis_id": "an-1"}, "an-1", "ev-1",
            {"ocr_entrega": {"estado": "agotada", "envelope": {"codigo": "SALIDA_INVALIDA"}}},
            {"ev-1": [0.4, 0.4, 0.2, 0.2]},
        )
        assert resultado is None

    def test_reuso_fallido_no_filtra_sensibles(self):
        # `log_neuralmask` es un formateador puro: se captura su salida para
        # comprobar que ni el código de descarga ni el de OCR portan PII.
        capturado = []

        def descargar(*_a):
            raise RuntimeError("ABC123 " + SECRETO + " " + URL_VALIDA)

        with mock.patch(
            "qtpillo_worker.orquestacion.redaccion.log_neuralmask",
            side_effect=lambda _fuente, _ref, msg: capturado.append(msg),
        ):
            salida = coordinar_redaccion(
                "ev-1", _imagen_jpeg(), modelo_id=MODELO_PERFIL,
                placa_objetivo_bbox=[0.4, 0.4, 0.2, 0.2],
                consultar_derivada=lambda *_a: "derivada-existente",
                descargar_derivada=descargar,
                marcar_derivada_verificada=lambda *_a: None,
                ocr_consumidor={
                    "transport": lambda *_a: None, "umbral": 0.80,
                    "timeout_ms": 10000, "cola_send": None,
                },
            )

        assert salida["intento_placa"] == "sin_resultado"
        assert capturado, "el fallo de descarga debe registrarse saneado"
        unido = " ".join(capturado)
        assert "ocr_reuso_fallido" in unido
        assert "ABC123" not in unido
        assert SECRETO not in unido
        assert URL_VALIDA not in unido


# ---------------------------------------------------------------------------
# HF-ocr-crop-tap-grande — costura: crop grande se ajusta por downscale
# ---------------------------------------------------------------------------


class TestCropGrandeDownscale:
    """Regresión HF-ocr-crop-tap-grande (heurística `corrección urgente`).

    Reproduce la costura productiva con la FORMA real de la base: derivada JPEG
    de imagen grande, caja tap 0.3 (postgres) y margen OCR 0.5. Antes del fix el
    crop 480x720 superaba LADO_MAX_RECORTE y el OCR de la placa objetivo nunca
    corría; ahora se reduce por downscale y el proveedor se invoca una sola vez.
    """

    def test_crop_grande_se_reduce_y_ocr_entrega(self):
        from neuralmask.ocr_placas import (
            ampliar_bbox_con_margen,
            extraer_crop_desde_derivada,
            procesar_ocr_objetivo,
        )

        derivada = _imagen_jpeg(800, 1200)
        objetivo = [0.3, 0.3, 0.3, 0.3]

        rgb_crop, w_crop, h_crop = extraer_crop_desde_derivada(
            derivada, objetivo, 0.5, "ref-crop-grande",
        )
        assert max(w_crop, h_crop) <= 640
        assert (w_crop, h_crop) == (427, 640)
        assert len(rgb_crop) == w_crop * h_crop * 3

        llamadas = {"n": 0}

        def transporte(crop, _timeout):
            llamadas["n"] += 1
            assert crop[:2] == b"\xff\xd8"
            return {"results": [{"plate": "ABC123", "score": 0.92}]}

        salida = procesar_ocr_objetivo(
            derivada, objetivo, transporte, umbral=0.80, timeout_ms=10000,
            ref_ejecucion="ref-ocr-grande",
        )
        assert salida["ocr_entrega"]["estado"] == "entregada"
        assert salida["ocr_entrega"]["texto"] == "ABC123"
        assert llamadas == {"n": 1}

        # Cubre-toda sigue fallando cerrado (contrato preservado).
        with pytest.raises(NeuralMaskError):
            ampliar_bbox_con_margen([0.0, 0.0, 1.0, 1.0], 800, 1200, 0.5)
        with pytest.raises(NeuralMaskError):
            extraer_crop_desde_derivada(derivada, [0.0, 0.0, 1.0, 1.0], 0.5, "ref-cubre")


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-q"]))
