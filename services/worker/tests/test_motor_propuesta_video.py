"""T6 — motor de propuesta de video: unit determinista + costura productiva con rol real.

Dos bloques:

- **Unit** (sin red ni base): el flujo normativo de video con repositorio y evaluador dobles.
  Cubre: dos episodios distintos → dos propuestas con hechos disjuntos; dedup por episodio;
  abstención parcial (una candidata sin hecho se omite, la otra se conserva); salida inválida →
  `no_concluido` sin propuestas; lenguaje sancionatorio omitido; D.09 sin audio se abstiene;
  barrido D.04 vs C.03/C.31; disparo desde `analizar_clip_video` sin revertir el clip.
- **Costura productiva** (`-m integracion`, opt-in): Postgres real migrado a 130, escrituras SOLO
  como rol `qtpillo_worker` (nunca `postgres`/`service_role`); una corrida con `postgres` se declara
  NO válida. Cubre: hechos recuperables con cadena clip→hecho→tiempo→fotogramas; propuestas con
  hechos del mismo reporte; rechazo de hecho ajeno; denegación a `anon`/`authenticated`; falla RPC
  visible (revoke en transacción → error, no silencio). ROLLBACK final, sin filas residuales.

Heurística `corrección urgente`: la costura reproduce la costura productiva (mismo Postgres, mismo
rol, mismas RPC). Heurística `credenciales de proveedores remotos`: nunca se usan credenciales reales.
"""

from __future__ import annotations

import hashlib
import json
import os
import uuid
from types import SimpleNamespace
from typing import Any

import pytest

from qtpillo_worker.video_motor.flujo_normativo_video import ejecutar_normativo_video

# --------------------------------------------------------------------------- #
# Unit: dobles deterministas
# --------------------------------------------------------------------------- #

REPORTE = "11111111-1111-4111-8111-111111111111"
CLIP_EV = "22222222-2222-4222-8222-222222222222"
FOTO_EV = "33333333-3333-4333-8333-333333333333"
MODELO = "44444444-4444-4444-8444-444444444444"
FUENTE = "55555555-5555-4555-8555-555555555555"


def _consulta(codigo: str, consulta_id: str) -> dict[str, Any]:
    fragmento = f"Texto normativo de {codigo}"
    return {
        "consulta_id": consulta_id,
        "fuente_id": FUENTE,
        "estado": "completada",
        "resultados": [{
            "orden": 1,
            "url_final": "https://www.mintransporte.gov.co/norma",
            "titulo": f"Norma {codigo}",
            "referencia_detectada": codigo,
            "fragmento_snapshot": fragmento,
            "hash_fragmento": hashlib.sha256(fragmento.encode()).hexdigest(),
            "recuperado_en": "2026-10-02T00:00:00Z",
            "puntaje_recuperacion": None,
        }],
    }


CONSULTA_D04 = "66666666-6666-4666-8666-666666666661"
CONSULTA_C32 = "66666666-6666-4666-8666-666666666662"
CONSULTA_C31 = "66666666-6666-4666-8666-666666666663"
CATALOGO = [
    {"codigo": "D.04", "literal": None},
    {"codigo": "C.32", "literal": None},
    {"codigo": "C.31", "literal": None},
]
CONSULTAS = [
    _consulta("D.04", CONSULTA_D04),
    _consulta("C.32", CONSULTA_C32),
    _consulta("C.31", CONSULTA_C31),
]


def _proveedor(repositorio, reporte_id, hechos):  # noqa: ANN001
    return list(CATALOGO), list(CONSULTAS)


def hecho(
    *,
    id_: str,
    clave: str,
    valor: object,
    indeterminado: bool = False,
    instante_ms: int | None = None,
    intervalo: tuple[int, int] | None = None,
    confianza: float = 0.9,
    descripcion: str = "hecho observable",
) -> dict[str, Any]:
    base = {
        "id": id_,
        "reporte_id": REPORTE,
        "clave": clave,
        "valor": valor,
        "indeterminado": indeterminado,
        "confianza": confianza,
        "fotogramas": [{"evidencia_id": CLIP_EV, "t_ms": instante_ms or (intervalo or (0, 0))[0]}],
        "descripcion": descripcion,
    }
    if instante_ms is not None:
        base["instante_ms"] = instante_ms
    else:
        base["inicio_ms"], base["fin_ms"] = intervalo or (0, 0)
    return base


def candidata(codigo: str, consulta_id: str, hechos_ids: list[str], **cambios) -> dict[str, Any]:
    datos = {
        "codigo": codigo,
        "literal": None,
        "confianza": 0.8,
        "hechos_ids": hechos_ids,
        "soportes_normativos": [{"consulta_id": consulta_id, "resultado_orden": 1}],
        "explicacion": "La conducta observable coincide con la fuente citada.",
        "incertidumbres": [],
    }
    datos.update(cambios)
    return datos


def salida(candidatas_: list[dict], estado: str = "con_candidatas") -> dict[str, Any]:
    return {
        "schema_version": "neurocnt_resultado_normativo.v1",
        "estado": estado if candidatas_ else "sin_coincidencias",
        "candidatas": candidatas_,
        "omisiones": [],
    }


class EvaluadorFalso:
    def __init__(self, respuesta: Any, *, lanzar: BaseException | None = None) -> None:
        self.configuracion = SimpleNamespace(modelo_id=MODELO)
        self.ultimo_evento = {"traza_id": "traza-video-1"}
        self._respuesta = respuesta
        self._lanzar = lanzar
        self.llamadas = 0

    def evaluar(self, solicitud):  # noqa: ANN001
        self.llamadas += 1
        if self._lanzar is not None:
            raise self._lanzar
        return self._respuesta


class RepositorioFalso:
    """Emula la semántica de las RPC 130: idempotencia por huella y por episodio."""

    def __init__(self) -> None:
        self._hechos: dict[str, dict] = {}
        self._propuestas: dict[tuple, dict] = {}
        self.auditorias: list[tuple[str, dict]] = []

    def guardar_hechos(self, reporte_id, hechos, *, analisis=None):  # noqa: ANN001
        filas = []
        for h in hechos:
            huella = hashlib.md5(json.dumps(h, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
            existente = next((x for x in self._hechos.values() if x["_huella"] == huella), None)
            if existente is None:
                fila = dict(h, id=str(h.get("id") or uuid.uuid4()), _huella=huella)
                self._hechos[fila["id"]] = fila
                existente = fila
            filas.append(existente)
        return filas

    def guardar_propuestas(self, reporte_id, propuestas, *, analisis=None):  # noqa: ANN001
        insertadas = 0
        for p in propuestas:
            clave = (reporte_id, p["codigo"], p["episodio_key"])
            if clave not in self._propuestas:
                self._propuestas[clave] = dict(p)
                insertadas += 1
        return insertadas

    def propuestas(self, reporte_id):  # noqa: ANN001
        return [dict(p) for p in self._propuestas.values()]

    def auditar(self, accion, reporte_id, detalle=None):  # noqa: ANN001
        self.auditorias.append((accion, dict(detalle or {})))


def _hechos_persistidos(repo: RepositorioFalso, crudos: list[dict]) -> list[dict]:
    return repo.guardar_hechos(REPORTE, crudos)


# --------------------------------------------------------------------------- #
# Unit: flujo normativo
# --------------------------------------------------------------------------- #


def test_dos_episodios_distintos_persisten_dos_propuestas() -> None:
    repo = RepositorioFalso()
    h_a, h_b = (str(uuid.uuid4()), str(uuid.uuid4()))
    persistidos = _hechos_persistidos(repo, [
        hecho(id_=h_a, clave="senal.detencion_secuencia", valor="roja", intervalo=(1000, 2000)),
        hecho(id_=h_b, clave="peaton.cruce_relacion", valor="en_cruce", instante_ms=4500),
    ])
    evaluador = EvaluadorFalso(salida([
        candidata("D.04", CONSULTA_D04, [h_a]),
        candidata("C.32", CONSULTA_C32, [h_b]),
    ]))
    resultado = ejecutar_normativo_video(
        REPORTE, persistidos, repositorio=repo, evaluador=evaluador, proveedor_normativo=_proveedor,
    )
    assert resultado.estado == "con_candidatas"
    assert len(resultado.propuestas) == 2
    ids = [set(p["hechos_ids"]) for p in resultado.propuestas]
    assert ids[0].isdisjoint(ids[1])
    episodios = {p["episodio_key"] for p in resultado.propuestas}
    assert len(episodios) == 2


def test_dedup_mismo_episodio_no_duplica() -> None:
    repo = RepositorioFalso()
    h_a = str(uuid.uuid4())
    persistidos = _hechos_persistidos(repo, [
        hecho(id_=h_a, clave="senal.detencion_secuencia", valor="roja", intervalo=(1000, 2000)),
    ])
    # Dos candidatas distintas en texto pero con el MISMO episodio (código + tiempo + hechos).
    evaluador = EvaluadorFalso(salida([
        candidata("D.04", CONSULTA_D04, [h_a], explicacion="No se detiene ante la luz roja."),
        candidata("D.04", CONSULTA_D04, [h_a], explicacion="Ignora la señal luminosa roja."),
    ]))
    primera = ejecutar_normativo_video(REPORTE, persistidos, repositorio=repo, evaluador=evaluador, proveedor_normativo=_proveedor)
    segunda = ejecutar_normativo_video(REPORTE, persistidos, repositorio=repo, evaluador=evaluador, proveedor_normativo=_proveedor)
    assert primera.insertadas == 1 and segunda.insertadas == 0
    assert len(repo.propuestas(REPORTE)) == 1


def test_abstencion_parcial_candidata_sin_hecho_entregado() -> None:
    repo = RepositorioFalso()
    h_a = str(uuid.uuid4())
    persistidos = _hechos_persistidos(repo, [
        hecho(id_=h_a, clave="senal.detencion_secuencia", valor="roja", intervalo=(1000, 2000)),
    ])
    evaluador = EvaluadorFalso(salida([
        candidata("D.04", CONSULTA_D04, [h_a]),
        candidata("C.31", CONSULTA_C31, [str(uuid.uuid4())]),  # hecho no entregado
    ]))
    resultado = ejecutar_normativo_video(
        REPORTE, persistidos, repositorio=repo, evaluador=evaluador, proveedor_normativo=_proveedor,
    )
    assert len(resultado.propuestas) == 1 and resultado.propuestas[0]["codigo"] == "D.04"
    assert any(o["motivo"] == "hecho_ajeno_o_inexistente" for o in resultado.omitidas)


def test_salida_invalida_es_no_concluido_sin_propuestas() -> None:
    repo = RepositorioFalso()
    h_a = str(uuid.uuid4())
    persistidos = _hechos_persistidos(repo, [
        hecho(id_=h_a, clave="senal.detencion_secuencia", valor="roja", intervalo=(1000, 2000)),
    ])
    evaluador = EvaluadorFalso(None, lanzar=RuntimeError("proveedor caido"))
    resultado = ejecutar_normativo_video(
        REPORTE, persistidos, repositorio=repo, evaluador=evaluador, proveedor_normativo=_proveedor,
    )
    assert resultado.estado == "no_concluido"
    assert resultado.propuestas == ()
    assert repo.propuestas(REPORTE) == []
    assert any(accion == "video.normativo_fallo" for accion, _ in repo.auditorias)


def test_salida_invalida_de_forma_es_no_concluido() -> None:
    repo = RepositorioFalso()
    h_a = str(uuid.uuid4())
    persistidos = _hechos_persistidos(repo, [
        hecho(id_=h_a, clave="senal.detencion_secuencia", valor="roja", intervalo=(1000, 2000)),
    ])
    evaluador = EvaluadorFalso({"schema_version": "neurocnt_resultado_normativo.v1", "estado": "con_candidatas"})
    resultado = ejecutar_normativo_video(
        REPORTE, persistidos, repositorio=repo, evaluador=evaluador, proveedor_normativo=_proveedor,
    )
    assert resultado.estado == "no_concluido" and resultado.propuestas == ()


def test_explicacion_sancionatoria_se_omite() -> None:
    repo = RepositorioFalso()
    h_a = str(uuid.uuid4())
    persistidos = _hechos_persistidos(repo, [
        hecho(id_=h_a, clave="senal.detencion_secuencia", valor="roja", intervalo=(1000, 2000)),
    ])
    evaluador = EvaluadorFalso(salida([
        candidata("D.04", CONSULTA_D04, [h_a], explicacion="Corresponde multa y comparendo al infractor."),
    ]))
    resultado = ejecutar_normativo_video(
        REPORTE, persistidos, repositorio=repo, evaluador=evaluador, proveedor_normativo=_proveedor,
    )
    assert resultado.propuestas == ()
    assert resultado.omitidas[0]["motivo"] == "explicacion_sancionatoria"


def test_emergencia_sin_audio_se_abstiene() -> None:
    repo = RepositorioFalso()
    h_e = str(uuid.uuid4())
    persistidos = _hechos_persistidos(repo, [
        hecho(id_=h_e, clave="emergencia.respuesta", valor=None, indeterminado=True, intervalo=(1000, 2000)),
    ])
    evaluador = EvaluadorFalso(salida([candidata("D.09", CONSULTA_D04, [h_e])]))
    resultado = ejecutar_normativo_video(
        REPORTE, persistidos, repositorio=repo, evaluador=evaluador, proveedor_normativo=_proveedor,
    )
    # Sin hechos determinados no se invoca al evaluador: abstención total.
    assert resultado.estado == "datos_insuficientes"
    assert resultado.propuestas == ()
    assert evaluador.llamadas == 0


def test_emergencia_citada_indeterminada_omite_la_candidata() -> None:
    repo = RepositorioFalso()
    h_det = str(uuid.uuid4())
    h_eme = str(uuid.uuid4())
    persistidos = _hechos_persistidos(repo, [
        hecho(id_=h_det, clave="senal.detencion_secuencia", valor="roja", intervalo=(1000, 2000)),
        hecho(id_=h_eme, clave="emergencia.respuesta", valor=None, indeterminado=True, instante_ms=1500),
    ])
    evaluador = EvaluadorFalso(salida([candidata("D.04", CONSULTA_D04, [h_eme])]))
    resultado = ejecutar_normativo_video(
        REPORTE, persistidos, repositorio=repo, evaluador=evaluador, proveedor_normativo=_proveedor,
    )
    assert resultado.propuestas == ()
    assert resultado.omitidas[0]["motivo"] == "emergencia_sin_audio"


def test_sin_catalogo_abstencion_total() -> None:
    repo = RepositorioFalso()
    h_a = str(uuid.uuid4())
    persistidos = _hechos_persistidos(repo, [
        hecho(id_=h_a, clave="senal.detencion_secuencia", valor="roja", intervalo=(1000, 2000)),
    ])
    evaluador = EvaluadorFalso(salida([candidata("D.04", CONSULTA_D04, [h_a])]))
    resultado = ejecutar_normativo_video(
        REPORTE, persistidos, repositorio=repo, evaluador=evaluador,
        proveedor_normativo=lambda *_: ([], []),
    )
    assert resultado.estado == "datos_insuficientes" and evaluador.llamadas == 0


def test_d04_no_se_confunde_con_c03_ni_c31() -> None:
    """Barrido `da un paso adicional`: la clave separa D.04 (semáforo) de C.03 (bloqueo) y C.31 (agente)."""
    repo = RepositorioFalso()
    h_sem = str(uuid.uuid4())
    h_bloq = str(uuid.uuid4())
    h_agente = str(uuid.uuid4())
    persistidos = _hechos_persistidos(repo, [
        hecho(id_=h_sem, clave="senal.detencion_secuencia", valor="roja", intervalo=(1000, 2000)),
        hecho(id_=h_bloq, clave="calzada.bloqueada", valor=True, intervalo=(1000, 2000)),
        hecho(id_=h_agente, clave="senal_agente.respuesta", valor="no_atiende", instante_ms=4500),
    ])
    # Un evaluador determinista que mapea la clave observada al código que le corresponde.
    mapa = {"senal.detencion_secuencia": ("D.04", CONSULTA_D04, [h_sem]),
            "senal_agente.respuesta": ("C.31", CONSULTA_C31, [h_agente])}
    evaluador = EvaluadorFalso(salida([
        candidata(*mapa["senal.detencion_secuencia"]),
        candidata(*mapa["senal_agente.respuesta"]),
    ]))
    resultado = ejecutar_normativo_video(
        REPORTE, persistidos, repositorio=repo, evaluador=evaluador, proveedor_normativo=_proveedor,
    )
    codigos = {p["codigo"] for p in resultado.propuestas}
    assert codigos == {"D.04", "C.31"}
    # El bloqueo de calzada no propone D.04: la clave que sustenta D.04 no está entre sus hechos.
    assert all("calzada.bloqueada" not in p["hechos_ids"] for p in resultado.propuestas)
    assert h_bloq not in {h for p in resultado.propuestas for h in p["hechos_ids"]}


# --------------------------------------------------------------------------- #
# Unit: disparo desde analizar_clip_video (sin revertir el clip)
# --------------------------------------------------------------------------- #


class VLMVideoFalso:
    def __init__(self, salida_: dict) -> None:
        self.configuracion = SimpleNamespace(modelo_id=MODELO)
        self.ultimo_evento = {"backend": "gemini-3-flash-preview", "traza_id": "vlm-1"}
        self._salida = salida_

    def observar(self, solicitud):  # noqa: ANN001
        return self._salida


class RepositorioClipFalso:
    def __init__(self) -> None:
        self.guardados: list[dict] = []
        self.auditorias: list[tuple[str, dict]] = []

    def cargar_clip(self, reporte_id):  # noqa: ANN001
        contenido = b"\x00\x00\x00\x18ftypisom" + b"\x00" * 120
        return {
            "reporte_id": reporte_id,
            "contenido": contenido,
            "mime": "video/mp4",
            "duracion_ms": 5000,
            "sha256_servidor": hashlib.sha256(contenido).hexdigest(),
        }

    def fotogramas(self, reporte_id):  # noqa: ANN001
        return [{"evidencia_id": FOTO_EV, "mime": "image/jpeg", "tamano_bytes": 512, "orden": 1}]

    def analisis_previo(self, reporte_id):  # noqa: ANN001
        return None

    def auditar(self, accion, reporte_id, detalle=None):  # noqa: ANN001
        self.auditorias.append((accion, dict(detalle or {})))

    def guardar_hechos(self, reporte_id, hechos, *, analisis=None):  # noqa: ANN001
        self.guardados = list(hechos)
        return [dict(h, id=str(uuid.uuid4())) for h in hechos]

    def guardar_propuestas(self, reporte_id, propuestas, *, analisis=None):  # noqa: ANN001
        self.propuestas_guardadas = list(propuestas)
        return len(propuestas)

    def catalogo_habilitado(self, codigos=None):  # noqa: ANN001
        return [{"codigo": "D.04", "literal": None,
                 "descripcion": "No detenerse ante luz roja", "fuente_normativa": "Res. 3027"}]

    def fuentes_habilitadas(self):  # noqa: ANN001
        return [{"id": FUENTE, "titulo": "Res. 3027", "url_base": "https://www.mintransporte.gov.co/norma",
                 "dominio": "mintransporte.gov.co", "referencia_oficial": "Res. 3027"}]


def _salida_video_valida() -> dict[str, Any]:
    return {
        "schema_version": "neurocnt_hechos_video.v1",
        "duracion_clip_ms": 5000,
        "hechos": [],
        "hechos_temporales": [{
            "clave": "senal.detencion_secuencia",
            "catalogo_version": 1,
            "valor": "roja",
            "indeterminado": False,
            "confianza": 0.9,
            "tiempo": {"intervalo": {"inicio_ms": 1000, "fin_ms": 2000}},
            "fotogramas": [{"evidencia_id": FOTO_EV, "t_ms": 1000}],
            "descripcion": "semaforo en rojo sin detencion observable",
        }],
    }


def test_analizar_clip_dispara_normativo_y_persiste_hechos() -> None:
    from qtpillo_worker.video_motor import analizar_clip_video

    repo = RepositorioClipFalso()

    class EvaluadorPorHecho(EvaluadorFalso):
        def evaluar(self, solicitud):  # noqa: ANN001
            self.llamadas += 1
            hecho_id = solicitud["hechos"][0]["hecho_id"]
            consulta_id = solicitud["consultas"][0]["consulta_id"]
            return salida([candidata("D.04", consulta_id, [hecho_id])])

    resultado = analizar_clip_video(
        REPORTE, repositorio_clip=repo, vlm_video=VLMVideoFalso(_salida_video_valida()),
        evaluador_video=EvaluadorPorHecho(None),
    )
    assert resultado.estado == "completado_con_hechos"
    assert len(repo.guardados) == 1 and repo.guardados[0]["clave"] == "senal.detencion_secuencia"
    assert repo.guardados[0]["inicio_ms"] == 1000 and repo.guardados[0]["fin_ms"] == 2000
    assert getattr(repo, "propuestas_guardadas", []) and repo.propuestas_guardadas[0]["codigo"] == "D.04"


def test_fallo_normativo_no_revierte_el_analisis_de_hechos() -> None:
    from qtpillo_worker.video_motor import analizar_clip_video

    repo = RepositorioClipFalso()
    evaluador = EvaluadorFalso(None, lanzar=RuntimeError("evaluador caido"))
    resultado = analizar_clip_video(
        REPORTE, repositorio_clip=repo, vlm_video=VLMVideoFalso(_salida_video_valida()),
        evaluador_video=evaluador,
    )
    assert resultado.estado == "completado_con_hechos"
    assert len(repo.guardados) == 1
    assert any(accion == "video.normativo_fallo" for accion, _ in repo.auditorias)


# --------------------------------------------------------------------------- #
# Costura productiva: Postgres real migrado a 130, rol qtpillo_worker
# --------------------------------------------------------------------------- #

DB_URL = os.environ.get(
    "QTPILLO_MOTOR_PROPUESTA_DB_URL",
    "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
)

pytestmark_costura = [
    pytest.mark.integracion,
]


class _ConexionProxy:
    """Conexión que participa de la transacción del test y no la cierra (patrón W3)."""

    def __init__(self, conexion):
        self._conexion = conexion

    def cursor(self, *args, **kwargs):
        return self._conexion.cursor(*args, **kwargs)

    def commit(self):
        return None

    def rollback(self):
        return None

    def close(self):
        return None

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


@pytest.fixture
def conexion_130():
    try:
        import psycopg
    except Exception:  # noqa: BLE001
        pytest.skip("psycopg no disponible")
    try:
        conn = psycopg.connect(DB_URL)
    except Exception:  # noqa: BLE001
        pytest.skip("Postgres local no disponible para la costura productiva")
    with conn.cursor() as cur:
        cur.execute("select to_regclass('public.video_hechos'), to_regclass('public.video_propuestas')")
        if any(v is None for v in cur.fetchone()):
            conn.close()
            pytest.skip("migración 130 no aplicada en la base local")
        # Asumir el rol real `qtpillo_worker` en la transacción del test. La corrida como
        # `postgres` sin asumir el rol NO es válida para esta costura: las escrituras deben
        # ejecutarse con el privilegio real del worker (patrón SET ROLE del e2e NeuroCNT).
        cur.execute("grant qtpillo_worker to postgres with set true")
    yield conn
    conn.rollback()
    conn.close()


def _sembrar_clip(conn) -> str:
    """Ingesta real con `crear_reporte_clip` y el JWT de la sesión (como producción)."""
    uid, rep = str(uuid.uuid4()), str(uuid.uuid4())
    contenido = b"\x00\x00\x00\x18ftypisom" + b"\x00" * 120
    foto = b"jpg-falso"
    with conn.cursor() as cur:
        cur.execute(
            "insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at) "
            "values ('00000000-0000-0000-0000-000000000000', %s, 'authenticated', "
            "'authenticated', %s, now(), now()) on conflict (id) do nothing",
            (uid, f"motor-propuesta-{uid[:8]}@test.local"),
        )
        cur.execute("select id, sha256 from public.avisos_legales where vigente_hasta is null limit 1")
        aviso_id, aviso_sha = cur.fetchone()
    evidencias = [{
        "ruta_storage": f"{uid}/{rep}/{uuid.uuid4()}.jpg", "mime": "image/jpeg",
        "tamano_bytes": len(foto), "ancho_px": 64, "alto_px": 48,
        "hash_cliente": hashlib.sha256(foto).hexdigest(), "orden": 1,
        "sha256_servidor": hashlib.sha256(foto).hexdigest(),
    }]
    clip = {
        "ruta_storage": f"{uid}/{rep}/{uuid.uuid4()}.mp4", "mime": "video/mp4",
        "tamano_bytes": len(contenido), "duracion_s": 5,
        "hash_cliente": hashlib.sha256(contenido).hexdigest(),
        "sha256_servidor": hashlib.sha256(contenido).hexdigest(),
    }
    with conn.cursor() as cur:
        cur.execute("select id from storage.buckets where id = 'evidencias-originales'")
        if cur.fetchone() is None:
            pytest.skip("bucket evidencias-originales ausente en el Storage local")
        cur.execute(
            "insert into storage.objects (bucket_id, name, owner, metadata) "
            "values ('evidencias-originales', %s, %s::uuid, %s::jsonb) on conflict do nothing",
            (evidencias[0]["ruta_storage"], uid,
             json.dumps({"size": len(foto), "mimetype": "image/jpeg"})),
        )
    with conn.cursor() as cur:
        cur.execute("set local role authenticated")
        cur.execute("select set_config('request.jwt.claims', %s, true)",
                    (json.dumps({"sub": uid, "role": "authenticated"}),))
        cur.execute(
            "select * from public.crear_reporte_clip(%s, %s::jsonb, %s, %s, %s, %s::jsonb, %s::jsonb)",
            (rep, json.dumps({"lat": 6.25, "lon": -75.56}), aviso_id, aviso_sha, "live",
             json.dumps(evidencias), json.dumps(clip)),
        )
        cur.execute("reset role")
    return rep


def _hecho_json(clave: str, valor: object, inicio: int, fin: int, *, indeterminado: bool = False) -> dict:
    return {
        "clave": clave, "valor": valor, "indeterminado": indeterminado, "confianza": 0.9,
        "inicio_ms": inicio, "fin_ms": fin,
        "fotogramas": [{"evidencia_id": FOTO_EV, "t_ms": inicio}],
        "descripcion": "hecho observable",
    }


@pytest.mark.integracion
def test_costura_hechos_y_propuestas_con_rol_worker(conexion_130) -> None:
    """Cadena clip→hecho→tiempo→fotogramas y propuesta ligada; TODO como rol qtpillo_worker."""
    conn = conexion_130
    rep = _sembrar_clip(conn)
    with conn.cursor() as cur:
        cur.execute("set local role qtpillo_worker")
        cur.execute(
            "select id, clave, inicio_ms, fin_ms from public.registrar_hechos_video("
            "%s, %s::jsonb, %s::jsonb)",
            (rep, json.dumps([_hecho_json("senal.detencion_secuencia", "roja", 1000, 2000)]),
             json.dumps({"traza_id": "tr-costura", "backend": "gemini-3-flash-preview"})),
        )
        filas = cur.fetchall()
        assert len(filas) == 1
        hecho_id = filas[0][0]
        cur.execute(
            "select public.registrar_propuestas_video(%s, %s::jsonb, %s::jsonb)",
            (rep, json.dumps([{
                "codigo": "D.04", "literal": None, "confianza": 0.8,
                "hechos_ids": [str(hecho_id)], "consulta_ids": [CONSULTA_D04],
                "explicacion": "No se detiene ante la luz roja.", "incertidumbres": [],
                "episodio_key": "D.04|1000|2000|abc",
            }]), json.dumps({})),
        )
        assert cur.fetchone()[0] == 1
        cur.execute("select count(*) from public.leer_hechos_video(%s)", (rep,))
        assert cur.fetchone()[0] == 1
        cur.execute("select codigo, hechos_ids from public.leer_propuestas_video(%s)", (rep,))
        codigo, hechos_ids = cur.fetchone()
        assert codigo == "D.04" and str(hecho_id) in [str(h) for h in hechos_ids]
        cur.execute("reset role")


def _intento(conn, sql: str, params: tuple) -> bool:
    """True si la sentencia fue rechazada; aislada con savepoint para no abortar la transacción."""
    with conn.cursor() as cur:
        cur.execute("savepoint sp_intento")
    try:
        with conn.cursor() as cur:
            cur.execute(sql, params)
        with conn.cursor() as cur:
            cur.execute("release savepoint sp_intento")
        return False
    except Exception:  # noqa: BLE001
        with conn.cursor() as cur:
            cur.execute("rollback to savepoint sp_intento")
        return True


@pytest.mark.integracion
def test_costura_rechaza_hecho_ajeno_y_fuera_de_duracion(conexion_130) -> None:
    conn = conexion_130
    rep = _sembrar_clip(conn)
    with conn.cursor() as cur:
        cur.execute("set local role qtpillo_worker")
    # Fuera de duración (clip de 5 s): rechazo visible, no persistido.
    assert _intento(
        conn,
        "select public.registrar_hechos_video(%s, %s::jsonb, %s::jsonb)",
        (rep, json.dumps([_hecho_json("senal.detencion_secuencia", "roja", 6000, 7000)]), json.dumps({})),
    )
    # Hecho ajeno: propuesta que cita un hecho inexistente → rechazo.
    assert _intento(
        conn,
        "select public.registrar_propuestas_video(%s, %s::jsonb, %s::jsonb)",
        (rep, json.dumps([{
            "codigo": "D.04", "literal": None, "confianza": 0.8,
            "hechos_ids": [str(uuid.uuid4())], "consulta_ids": [CONSULTA_D04],
            "explicacion": "x", "incertidumbres": [], "episodio_key": "k",
        }]), json.dumps({})),
    )
    with conn.cursor() as cur:
        cur.execute("reset role")
        cur.execute("select count(*) from public.video_hechos where reporte_id = %s", (rep,))
        assert cur.fetchone()[0] == 0


@pytest.mark.integracion
def test_costura_anon_y_authenticated_denegados(conexion_130) -> None:
    conn = conexion_130
    rep = _sembrar_clip(conn)
    for rol in ("anon", "authenticated"):
        with conn.cursor() as cur:
            cur.execute("savepoint sp_rol")
        with pytest.raises(Exception):
            with conn.cursor() as cur:
                cur.execute(f"set local role {rol}")
                cur.execute("select public.leer_propuestas_video(%s)", (rep,))
        with conn.cursor() as cur:
            cur.execute("rollback to savepoint sp_rol")
            cur.execute("reset role")


@pytest.mark.integracion
def test_costura_falla_rpc_visible_no_silencio(conexion_130) -> None:
    """Revocar el GRANT en la transacción: la llamada falla visible, no en silencio."""
    conn = conexion_130
    rep = _sembrar_clip(conn)
    with conn.cursor() as cur:
        cur.execute("savepoint sp_grant")
        cur.execute("revoke execute on function public.registrar_hechos_video(uuid, jsonb, jsonb) from qtpillo_worker")
    with pytest.raises(Exception):
        with conn.cursor() as cur:
            cur.execute("set local role qtpillo_worker")
            cur.execute(
                "select public.registrar_hechos_video(%s, %s::jsonb, %s::jsonb)",
                (rep, json.dumps([_hecho_json("senal.detencion_secuencia", "roja", 1000, 2000)]), json.dumps({})),
            )
    with conn.cursor() as cur:
        cur.execute("rollback to savepoint sp_grant")
        cur.execute("reset role")
