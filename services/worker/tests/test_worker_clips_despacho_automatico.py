"""T6 — costura productiva del despacho automático de clips con el rol REAL `qtpillo_worker`.

Reproduce la costura de producción (CA-worker-clips-automatico): Postgres local migrado al
lote 129, medios reales (mp4/jpg con ffmpeg) y escrituras del worker SÓLO por las RPC
`SECURITY DEFINER` (el rol `qtpillo_worker` no tiene INSERT/UPDATE directo sobre las tablas).

- El SEMBRADO inicial usa `crear_reporte_clip` como `authenticated` (ingesta real) con las filas
  de `storage.objects` presentes; las ASERCIONES corren como `postgres`. Todo dentro de una
  transacción que termina en ROLLBACK (sin filas residuales).
- Las escrituras del flujo (reclamo, fotogramas, estados, auditoría, purga) corren con
  `set role qtpillo_worker`; si un paso necesitara `postgres`/`service_role` para escribir, la
  prueba falla por permiso denegado (esa es la señal buscada).
- Skip opt-in si falta la base local, la migración 129 o ffmpeg/ffprobe.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import uuid
from pathlib import Path

import psycopg
import pytest
from qtpillo_worker.video_clip.despacho import (
    DependenciasDespacho,
    ciclo_despacho_clips,
)
from qtpillo_worker.video_clip.orquestacion import (
    BUCKET_DERIVADAS,
    BUCKET_ORIGINALES,
    BUCKET_RECIBIDOS,
)
from qtpillo_worker.video_clip.persistencia_rpc import RepositorioClipsRpc
from qtpillo_worker.video_temporal import (
    DependenciasVideoTemporal,
    RepositorioVideoTemporal,
)
from qtpillo_worker.video_temporal.despacho import (
    DependenciasDespachoTemporal,
    ciclo_despacho_video_temporal,
)

DB_URL = os.environ.get(
    "QTPILLO_CLIP_COSTURA_DB_URL",
    "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
)
pytestmark = [
    pytest.mark.integracion,
    pytest.mark.skipif(
        shutil.which("ffmpeg") is None or shutil.which("ffprobe") is None,
        reason="ffmpeg/ffprobe requeridos para la costura productiva",
    ),
]

WORKER_ID = "worker-costura-1"


class _ConexionProxy:
    """Conexión que participa de la transacción del test y no la cierra (todo con ROLLBACK)."""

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
def db_conexion():
    try:
        conn = psycopg.connect(DB_URL)
    except Exception:  # noqa: BLE001 - entorno sin base local: el test se salta
        pytest.skip("Postgres local no disponible para la costura productiva")
    with conn.cursor() as cur:
        cur.execute("select to_regclass('public.clips_fotogramas'), "
                    "to_regprocedure('public.reclamar_clip(uuid,text,integer)'), "
                    "to_regprocedure('public.registrar_fotograma_clip(uuid,text,smallint,text,text,text,integer,integer,integer,text,jsonb)')")
        fotogramas, reclamar, registrar = cur.fetchone()
        if fotogramas is None or reclamar is None or registrar is None:
            conn.close()
            pytest.skip("migraciones 127/129 no aplicadas en la base local")
    yield conn
    conn.rollback()
    conn.close()


class StorageFalso:
    def __init__(self, objetos=None):
        self.objetos = dict(objetos or {})

    def subir_objeto(self, bucket, ruta, contenido, mime, *, sobrescribir=False):
        clave = (bucket, ruta)
        if clave in self.objetos and not sobrescribir:
            raise RuntimeError("objeto ya existe")
        self.objetos[clave] = contenido

    def descargar_objeto(self, bucket, ruta, *, timeout=30):
        return self.objetos[(bucket, ruta)]

    def eliminar_objeto(self, bucket, ruta):
        self.objetos.pop((bucket, ruta), None)


def _detector_vacio(_jpeg, ref_ejecucion=""):
    return []


def _detector_timeout(_jpeg, ref_ejecucion=""):
    from neuralmask.redaccion import NeuralMaskError

    raise NeuralMaskError("TIMEOUT", True, "ref-costura")


def _detector_placa_sin_objetivo(_jpeg, ref_ejecucion=""):
    return [
        {"clase": "rostro", "bbox": [0.1, 0.1, 0.2, 0.2], "confianza": 0.9},
        {"clase": "placa", "bbox": [0.5, 0.5, 0.2, 0.1], "confianza": 0.9, "vehiculo_id": "v2"},
    ]


def _generar_mp4(destino: Path) -> bytes:
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-f", "lavfi",
         "-i", "testsrc=duration=5:size=320x240:rate=10",
         "-c:v", "libx264", "-pix_fmt", "yuv420p", str(destino)],
        check=True, capture_output=True, timeout=60,
    )
    return destino.read_bytes()


def _generar_jpg(destino: Path) -> bytes:
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-f", "lavfi",
         "-i", "testsrc=size=64x48", "-frames:v", "1", "-q:v", "2", str(destino)],
        check=True, capture_output=True, timeout=30,
    )
    return destino.read_bytes()


def _sembrar(conn, uid: str, rep: str, fotos: list[dict], clip: dict) -> None:
    """Ingesta real por `crear_reporte_clip` (authenticated) con storage.objects presentes."""
    with conn.cursor() as cur:
        cur.execute(
            "insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at) "
            "values ('00000000-0000-0000-0000-000000000000', %s, 'authenticated', "
            "'authenticated', %s, now(), now()) on conflict (id) do nothing",
            (uid, f"clip-despacho-{uid[:8]}@test.local"),
        )
        cur.execute("select id, sha256 from public.avisos_legales where vigente_hasta is null limit 1")
        aviso_id, aviso_sha = cur.fetchone()
        for foto in fotos:
            cur.execute(
                "insert into storage.objects (bucket_id, name, metadata) values "
                "('evidencias-originales', %s, %s::jsonb) "
                "on conflict (bucket_id, name) do update set metadata = excluded.metadata",
                (foto["ruta"], json.dumps({"size": len(foto["bytes"]), "mimetype": "image/jpeg"})),
            )

    evidencias = []
    for idx, foto in enumerate(fotos):
        evidencias.append({
            "ruta_storage": foto["ruta"],
            "mime": "image/jpeg",
            "tamano_bytes": len(foto["bytes"]),
            "ancho_px": 64,
            "alto_px": 48,
            "hash_cliente": hashlib.sha256(foto["bytes"]).hexdigest(),
            "orden": idx + 1,
            "sha256_servidor": hashlib.sha256(foto["bytes"]).hexdigest(),
        })
    clip_json = {
        "ruta_storage": clip["ruta"],
        "mime": "video/mp4",
        "tamano_bytes": len(clip["bytes"]),
        "duracion_s": 5,
        "hash_cliente": hashlib.sha256(clip["bytes"]).hexdigest(),
        "sha256_servidor": hashlib.sha256(clip["bytes"]).hexdigest(),
    }
    with conn.cursor() as cur:
        cur.execute("set local role authenticated")
        cur.execute(
            "select set_config('request.jwt.claims', %s, true)",
            (json.dumps({"sub": uid, "role": "authenticated"}),),
        )
        cur.execute(
            "select * from public.crear_reporte_clip(%s, %s::jsonb, %s, %s, %s, %s::jsonb, %s::jsonb)",
            (rep, json.dumps({"lat": 6.25, "lon": -75.56}), aviso_id, aviso_sha, "live",
             json.dumps(evidencias), json.dumps(clip_json)),
        )
        cur.execute("reset role")


def _montar(tmp_path: Path, n_fotos: int) -> tuple[str, str, dict, StorageFalso]:
    uid = str(uuid.uuid4())
    rep = str(uuid.uuid4())
    mp4 = _generar_mp4(tmp_path / f"{rep}.mp4")
    jpg = _generar_jpg(tmp_path / f"{rep}.jpg")
    fotos = [{"ruta": f"{uid}/{rep}/{uuid.uuid4()}.jpg", "bytes": jpg} for _ in range(n_fotos)]
    clip = {"ruta": f"{uid}/{rep}/{uuid.uuid4()}.mp4", "bytes": mp4}
    storage = StorageFalso({(BUCKET_ORIGINALES, clip["ruta"]): mp4})
    for foto in fotos:
        storage.objetos[(BUCKET_RECIBIDOS, foto["ruta"])] = foto["bytes"]
    return uid, rep, {"fotos": fotos, "clip": clip}, storage


def _repo(conn, worker_id: str = WORKER_ID) -> RepositorioClipsRpc:
    return RepositorioClipsRpc(
        DB_URL, worker_id=worker_id, lease_s=300, connect=lambda _url: _ConexionProxy(conn)
    )


def _como_worker(conn) -> None:
    with conn.cursor() as cur:
        cur.execute("grant qtpillo_worker to postgres")
        cur.execute("set role qtpillo_worker")


def _como_postgres(conn) -> None:
    with conn.cursor() as cur:
        cur.execute("reset role")


def _estado(conn, rep: str) -> str:
    with conn.cursor() as cur:
        cur.execute("select estado from public.reportes_clips where reporte_id = %s", (rep,))
        return cur.fetchone()[0]


def _contar(conn, sql, params) -> int:
    with conn.cursor() as cur:
        cur.execute(sql, params)
        return cur.fetchone()[0]


# ---------------------------------------------------------------------------
# Escenarios
# ---------------------------------------------------------------------------


def test_despacho_happy_path_con_rol_real(db_conexion, tmp_path):
    uid, rep, m, storage = _montar(tmp_path, 2)
    _sembrar(db_conexion, uid, rep, m["fotos"], m["clip"])

    llamadas: list[str] = []
    deps = DependenciasDespacho(
        repositorio=_repo(db_conexion), storage=storage, worker_id=WORKER_ID,
        detector=_detector_vacio, heartbeat_interval_s=1.0, limite=4,
        motor=lambda rid: llamadas.append(rid),
    )
    _como_worker(db_conexion)
    try:
        informe = ciclo_despacho_clips(deps)
    finally:
        _como_postgres(db_conexion)

    assert informe["procesados"] == 1, informe
    assert _estado(db_conexion, rep) == "procesado"
    assert _contar(db_conexion,
                   "select count(*) from public.clips_fotogramas where reporte_id = %s", (rep,)) == 7
    assert _contar(db_conexion,
                   "select count(*) from public.auditoria_log where reporte_id = %s and accion = 'clip.procesado'",
                   (rep,)) == 1
    assert llamadas == [rep]
    derivadas = [k for k in storage.objetos if k[0] == BUCKET_DERIVADAS]
    assert len(derivadas) == 7 and all(k[1].endswith(".jpg") for k in derivadas)


def test_reclamo_exclusivo_y_cliente_sin_privilegios(db_conexion, tmp_path):
    uid, rep, m, _storage = _montar(tmp_path, 1)
    _sembrar(db_conexion, uid, rep, m["fotos"], m["clip"])

    _como_worker(db_conexion)
    try:
        with db_conexion.cursor() as cur:
            cur.execute("select reporte_id from public.reclamar_clip(%s, 'w1', 300)", (rep,))
            primero = cur.fetchone()
            cur.execute("select reporte_id from public.reclamar_clip(%s, 'w2', 300)", (rep,))
            segundo = cur.fetchone()
        assert primero is not None and segundo is None
        assert _estado(db_conexion, rep) == "procesando"
    finally:
        _como_postgres(db_conexion)

    # anon y authenticated no pueden ejecutar la RPC de escritura.
    for rol in ("anon", "authenticated"):
        with db_conexion.cursor() as cur:
            cur.execute("savepoint sp_rol")
        try:
            with db_conexion.cursor() as cur:
                cur.execute(f"set role {rol}")
                cur.execute("select public.reclamar_clip(%s, 'w', 300)", (rep,))
            pytest.fail(f"{rol} no deberia poder reclamar")
        except psycopg.Error:
            pass
        finally:
            with db_conexion.cursor() as cur:
                cur.execute("rollback to savepoint sp_rol")


def test_fallo_reintentable_reencola_y_terminal_conserva(db_conexion, tmp_path):
    uid, rep, m, storage = _montar(tmp_path, 1)
    _sembrar(db_conexion, uid, rep, m["fotos"], m["clip"])

    # 1) Fallo transitorio (EgoBlur timeout) -> reintentable -> vuelve a la cola.
    deps_falla = DependenciasDespacho(
        repositorio=_repo(db_conexion), storage=storage, worker_id=WORKER_ID,
        detector=_detector_timeout, heartbeat_interval_s=1.0, limite=1,
    )
    _como_worker(db_conexion)
    try:
        ciclo_despacho_clips(deps_falla)
    finally:
        _como_postgres(db_conexion)
    assert _estado(db_conexion, rep) == "recibido"

    # 2) Reintento con detector sano: completa sin duplicar fotogramas.
    deps_ok = DependenciasDespacho(
        repositorio=_repo(db_conexion), storage=storage, worker_id=WORKER_ID,
        detector=_detector_vacio, heartbeat_interval_s=1.0, limite=1,
    )
    _como_worker(db_conexion)
    try:
        ciclo_despacho_clips(deps_ok)
    finally:
        _como_postgres(db_conexion)
    assert _estado(db_conexion, rep) == "procesado"
    assert _contar(db_conexion,
                   "select count(*) from public.clips_fotogramas where reporte_id = %s", (rep,)) == 6

    # 3) Fallo terminal (hash no coincide) -> fallido conservado, nunca procesado.
    uid2, rep2, m2, storage2 = _montar(tmp_path, 1)
    _sembrar(db_conexion, uid2, rep2, m2["fotos"], m2["clip"])
    storage2.objetos[(BUCKET_ORIGINALES, m2["clip"]["ruta"])] = b"bytes-distintos"
    deps_terminal = DependenciasDespacho(
        repositorio=_repo(db_conexion), storage=storage2, worker_id=WORKER_ID,
        detector=_detector_vacio, heartbeat_interval_s=1.0, limite=1,
    )
    _como_worker(db_conexion)
    try:
        ciclo_despacho_clips(deps_terminal)
    finally:
        _como_postgres(db_conexion)
    assert _estado(db_conexion, rep2) == "fallido"
    with db_conexion.cursor() as cur:
        cur.execute("select error_codigo from public.reportes_clips where reporte_id = %s", (rep2,))
        assert cur.fetchone()[0] == "hash_mismatch"


def test_motivo_no_vinculo_registrado_sin_fallar(db_conexion, tmp_path):
    uid, rep, m, storage = _montar(tmp_path, 1)
    _sembrar(db_conexion, uid, rep, m["fotos"], m["clip"])
    # Sin objetivos declarados para el reporte -> todas las placas ocultas + motivo.
    deps = DependenciasDespacho(
        repositorio=_repo(db_conexion), storage=storage, worker_id=WORKER_ID,
        detector=_detector_placa_sin_objetivo, heartbeat_interval_s=1.0, limite=1,
    )
    _como_worker(db_conexion)
    try:
        ciclo_despacho_clips(deps)
    finally:
        _como_postgres(db_conexion)

    assert _estado(db_conexion, rep) == "procesado"
    with db_conexion.cursor() as cur:
        cur.execute(
            "select detalle from public.auditoria_log "
            "where reporte_id = %s and accion = 'clip.no_vinculo' order by id desc limit 1",
            (rep,),
        )
        fila = cur.fetchone()
    assert fila is not None
    detalle = fila[0] if isinstance(fila[0], dict) else json.loads(fila[0])
    assert detalle.get("motivo") == "sin_objetivo"


def test_falla_de_rpc_visible_no_oculta(db_conexion, tmp_path):
    uid, rep, m, _storage = _montar(tmp_path, 1)
    _sembrar(db_conexion, uid, rep, m["fotos"], m["clip"])

    with db_conexion.cursor() as cur:
        cur.execute("savepoint sp_revoke")
        cur.execute("revoke execute on function public.reclamar_clip(uuid, text, integer) from qtpillo_worker")
    _como_worker(db_conexion)
    try:
        with pytest.raises(psycopg.Error), db_conexion.cursor() as cur:
            cur.execute("select public.reclamar_clip(%s, 'w', 300)", (rep,))
    finally:
        # rollback al savepoint restaura el GRANT y el rol (el SET ROLE es posterior).
        with db_conexion.cursor() as cur:
            cur.execute("rollback to savepoint sp_revoke")
        _como_postgres(db_conexion)


def test_purga_conserva_vigentes_y_elimina_vencidos(db_conexion, tmp_path):
    uid, rep, m, _storage = _montar(tmp_path, 1)
    _sembrar(db_conexion, uid, rep, m["fotos"], m["clip"])

    def _ruta() -> str:
        return f"{uid}/{rep}/{uuid.uuid4()}_temporal.mp4"

    with db_conexion.cursor() as cur:
        cur.execute(
            "insert into public.clips_videos_temporales (reporte_id, solicitado_por, ruta_storage, estado, expira_en) "
            "values (%s, %s, %s, 'listo', now() + interval '1 hour') returning id",
            (rep, uid, _ruta()),
        )
        vigente = str(cur.fetchone()[0])
        cur.execute(
            "insert into public.clips_videos_temporales (reporte_id, solicitado_por, ruta_storage, estado, expira_en) "
            "values (%s, %s, %s, 'vencido', now() - interval '1 hour') returning id",
            (rep, uid, _ruta()),
        )
        vencido = str(cur.fetchone()[0])

    _como_worker(db_conexion)
    try:
        with db_conexion.cursor() as cur:
            cur.execute(
                "select public.purgar_videos_vencidos_obs(array[%s, %s]::uuid[])", (vigente, vencido)
            )
            purgados = cur.fetchone()[0]
    finally:
        _como_postgres(db_conexion)

    assert purgados == 1
    with db_conexion.cursor() as cur:
        cur.execute("select count(*) from public.clips_videos_temporales where id = %s", (vigente,))
        assert cur.fetchone()[0] == 1
        cur.execute("select count(*) from public.clips_videos_temporales where id = %s", (vencido,))
        assert cur.fetchone()[0] == 0


def test_video_temporal_automatico_con_rol_real(db_conexion, tmp_path):
    uid, rep, m, storage = _montar(tmp_path, 1)
    _sembrar(db_conexion, uid, rep, m["fotos"], m["clip"])

    ruta_temporal = f"{uid}/{rep}/{uuid.uuid4()}_temporal.mp4"
    with db_conexion.cursor() as cur:
        cur.execute(
            "insert into public.clips_videos_temporales (reporte_id, solicitado_por, ruta_storage, estado) "
            "values (%s, %s, %s, 'pendiente') returning id",
            (rep, uid, ruta_temporal),
        )
        solicitud = str(cur.fetchone()[0])

    repo = RepositorioVideoTemporal(
        DB_URL, worker_id=WORKER_ID, lease_s=300, connect=lambda _url: _ConexionProxy(db_conexion)
    )
    deps = DependenciasDespachoTemporal(
        video=DependenciasVideoTemporal(
            repositorio=repo, storage=storage, detector=_detector_vacio,
            transcodificar=lambda contenido, anonimizar, ref: b"\x00\x00\x00\x18ftypisom" + b"\x00" * 64,
        ),
        heartbeat_interval_s=1.0,
    )
    _como_worker(db_conexion)
    try:
        informe = ciclo_despacho_video_temporal(deps)
    finally:
        _como_postgres(db_conexion)

    assert informe["generados"] == 1, informe
    with db_conexion.cursor() as cur:
        cur.execute("select estado, expira_en from public.clips_videos_temporales where id = %s", (solicitud,))
        estado, expira_en = cur.fetchone()
    assert estado == "listo" and expira_en is not None


def test_preflight_ruidoso_sin_ffmpeg(monkeypatch):
    from qtpillo_worker import __main__ as entrypoint

    monkeypatch.setenv("PATH", "")
    with pytest.raises(entrypoint.RuntimeVideoNoDisponible) as exc:
        entrypoint.comprobar_ffmpeg()
    assert exc.value.fase == "runtime"
    assert "ffmpeg" in exc.value.motivo or "ffprobe" in exc.value.motivo

    informe = entrypoint.diagnosticar_sondas({"comprobar_ffmpeg": entrypoint.comprobar_ffmpeg})
    assert informe["listo"] is False
    assert informe["sondas"]["ffmpeg"]["ok"] is False
    assert informe["sondas"]["ffmpeg"]["fase"] == "runtime"


def test_anonimizacion_no_escribe_tablas_directo(db_conexion):
    """El rol real no tiene INSERT directo: la escritura del worker pasa por RPC."""
    with db_conexion.cursor() as cur:
        cur.execute("savepoint sp_insert")
    _como_worker(db_conexion)
    try:
        with pytest.raises(psycopg.Error), db_conexion.cursor() as cur:
            cur.execute(
                    "insert into public.clips_fotogramas "
                    "(reporte_id, tipo, indice, ruta_storage, sha256, mime, tamano_bytes, ancho_px, alto_px) "
                    "values (gen_random_uuid(), 'clave', 0, %s, %s, 'image/jpeg', 10, 4, 4)",
                    (f"{uuid.uuid4()}/{uuid.uuid4()}/{uuid.uuid4()}_clave_0.jpg", "a" * 64),
                )
    finally:
        with db_conexion.cursor() as cur:
            cur.execute("rollback to savepoint sp_insert")
        _como_postgres(db_conexion)
