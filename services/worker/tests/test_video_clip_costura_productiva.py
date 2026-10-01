"""Costura productiva del worker de video (T6): DB real migrada a 124.

Reproduce el FORMATO real de la base (lote 124 `clips_fotogramas`, `UNIQUE`,
CHECKs, FK, RLS) con conexiones como produccion (`RepositorioClips` sobre el
MISMO Postgres local, dentro de una transaccion que termina en ROLLBACK), medios
reales (mp4 + jpg generados con ffmpeg 9.0.2) y el pipeline de anonimizacion real
de NeuralMask (PIL). Verifica:

- 2 reportes: 5 clave + 2 recibidos (7) y 5 clave + 3 recibidos (8) en
  `clips_fotogramas`, sin mezcla por `reporte_id`, estado `procesado`;
- el original queda intacto byte por byte y no se retiene ningun `.mp4`
  anonimizado en derivadas;
- `public.evidencias` no recibe filas del worker video (constraints intactas);
- `UNIQUE(reporte_id,tipo,indice)` y los CHECK de ruta/sha/mime/indice rechazan
  filas invalidas;
- el reintento reutiliza sin duplicar.

Si la base local no responde o la migracion 124 no esta aplicada, el test se
salta: es una costura opt-in de entorno con Supabase local.

El detector EgoBlur se inyecta como doble (sin pesos/manifiesto en este
entorno); la ruta de pago (ffmpeg real + PIL + Postgres real) queda cubierta.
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

from qtpillo_worker.video_clip.orquestacion import (
    BUCKET_DERIVADAS,
    BUCKET_ORIGINALES,
    BUCKET_RECIBIDOS,
    ejecutar_procesamiento_clip,
)
from qtpillo_worker.video_clip.persistencia import RepositorioClips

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


class _ConexionProxy:
    """Conexion que participa de la transaccion del test y no la cierra.

    `RepositorioClips` abre y cierra una conexion por llamada; el proxy delega el
    cursor pero neutraliza commit/close para que TODO ocurra en la transaccion del
    test y el ROLLBACK final no deje filas.
    """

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
        cur.execute("select to_regclass('public.clips_fotogramas')")
        if cur.fetchone()[0] is None:
            conn.close()
            pytest.skip("migracion 124 clips_fotogramas no aplicada en la base local")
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
    """Ingesta real por `crear_reporte_clip` con el JWT de la sesion (como produccion)."""
    with conn.cursor() as cur:
        cur.execute(
            "insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at) "
            "values ('00000000-0000-0000-0000-000000000000', %s, 'authenticated', "
            "'authenticated', %s, now(), now()) on conflict (id) do nothing",
            (uid, f"clip-costura-{uid[:8]}@test.local"),
        )
        cur.execute("select id, sha256 from public.avisos_legales where vigente_hasta is null limit 1")
        aviso_id, aviso_sha = cur.fetchone()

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
            (
                rep,
                json.dumps({"lat": 6.25, "lon": -75.56}),
                aviso_id,
                aviso_sha,
                "live",
                json.dumps(evidencias),
                json.dumps(clip_json),
            ),
        )
        cur.execute("reset role")


def _repo(conn) -> RepositorioClips:
    return RepositorioClips(DB_URL, connect=lambda _url: _ConexionProxy(conn))


def _montar(tmp_path: Path, n_fotos: int) -> tuple[str, str, dict, StorageFalso]:
    uid = str(uuid.uuid4())
    rep = str(uuid.uuid4())
    mp4 = _generar_mp4(tmp_path / f"{rep}.mp4")
    jpg = _generar_jpg(tmp_path / f"{rep}.jpg")
    fotos = [
        {"ruta": f"{uid}/{rep}/{uuid.uuid4()}.jpg", "bytes": jpg} for _ in range(n_fotos)
    ]
    clip = {"ruta": f"{uid}/{rep}/{uuid.uuid4()}.mp4", "bytes": mp4}
    storage = StorageFalso({(BUCKET_ORIGINALES, clip["ruta"]): mp4})
    for foto in fotos:
        storage.objetos[(BUCKET_RECIBIDOS, foto["ruta"])] = foto["bytes"]
    return uid, rep, {"fotos": fotos, "clip": clip}, storage


def _intento(conn, sql, params) -> bool:
    """True si la sentencia fue rechazada; aislada con savepoint para no abortar la txn."""
    with conn.cursor() as cur:
        cur.execute("savepoint sp_intento")
    try:
        with conn.cursor() as cur:
            cur.execute(sql, params)
        with conn.cursor() as cur:
            cur.execute("release savepoint sp_intento")
        return False
    except psycopg.Error:
        with conn.cursor() as cur:
            cur.execute("rollback to savepoint sp_intento")
        return True


def test_costura_productiva_dos_reportes_sin_mezcla(db_conexion, tmp_path):
    repo = _repo(db_conexion)

    uid1, rep1, m1, storage1 = _montar(tmp_path, 2)
    _sembrar(db_conexion, uid1, rep1, m1["fotos"], m1["clip"])
    r1 = ejecutar_procesamiento_clip(rep1, repositorio=repo, storage=storage1, detector=_detector_vacio)
    assert r1.estado == "procesado", (r1.estado, r1.codigo, r1.etapa)

    uid2, rep2, m2, storage2 = _montar(tmp_path, 3)
    _sembrar(db_conexion, uid2, rep2, m2["fotos"], m2["clip"])
    r2 = ejecutar_procesamiento_clip(rep2, repositorio=repo, storage=storage2, detector=_detector_vacio)
    assert r2.estado == "procesado", (r2.estado, r2.codigo, r2.etapa)

    filas1 = repo.listar_fotogramas(rep1)
    filas2 = repo.listar_fotogramas(rep2)
    assert len(filas1) == 7  # 5 clave + 2 recibidos
    assert len(filas2) == 8  # 5 clave + 3 recibidos
    assert sum(1 for f in filas1 if f["tipo"] == "clave") == 5
    assert sum(1 for f in filas1 if f["tipo"] == "recibida") == 2
    assert all(str(f["reporte_id"]) == rep1 for f in filas1)
    assert all(str(f["reporte_id"]) == rep2 for f in filas2)
    assert {f["ruta_storage"] for f in filas1}.isdisjoint({f["ruta_storage"] for f in filas2})

    clip1 = repo.leer_clip(rep1)
    assert clip1["estado"] == "procesado"
    assert clip1["ruta_storage"] == m1["clip"]["ruta"]
    assert clip1["sha256_servidor"] == hashlib.sha256(m1["clip"]["bytes"]).hexdigest()

    # Original intacto byte por byte; sin video anonimizado retenido.
    assert storage1.objetos[(BUCKET_ORIGINALES, m1["clip"]["ruta"])] == m1["clip"]["bytes"]
    derivadas1 = [k for k in storage1.objetos if k[0] == BUCKET_DERIVADAS]
    assert len(derivadas1) == 7
    assert all(k[1].endswith(".jpg") for k in derivadas1)
    assert not [k for k in derivadas1 if k[1].endswith((".mp4", ".webm"))]

    # evidencias no recibe filas del worker video (siguen solo los originales de CA-2).
    with db_conexion.cursor() as cur:
        cur.execute("select count(*) from public.evidencias where reporte_id = %s", (rep1,))
        assert cur.fetchone()[0] == 2
        cur.execute(
            "select count(*) from public.auditoria_log where reporte_id = %s and accion = 'clip.procesado'",
            (rep1,),
        )
        assert cur.fetchone()[0] == 1

    # Reintento: reutiliza sin duplicar.
    r1b = ejecutar_procesamiento_clip(rep1, repositorio=repo, storage=storage1, detector=_detector_vacio)
    assert r1b.estado == "procesado"
    assert r1b.reutilizada is True
    assert len(repo.listar_fotogramas(rep1)) == 7


def test_costura_productiva_constraints_rechazan(db_conexion, tmp_path):
    repo = _repo(db_conexion)
    uid, rep, m, storage = _montar(tmp_path, 1)
    _sembrar(db_conexion, uid, rep, m["fotos"], m["clip"])
    r = ejecutar_procesamiento_clip(rep, repositorio=repo, storage=storage, detector=_detector_vacio)
    assert r.estado == "procesado"
    filas = repo.listar_fotogramas(rep)
    base_indice = int(filas[0]["indice"])

    insert = (
        "insert into public.clips_fotogramas "
        "(reporte_id, tipo, indice, ruta_storage, sha256, mime, tamano_bytes, ancho_px, alto_px) "
        "values (%s, %s, %s, %s, %s, %s, %s, %s, %s)"
    )
    nueva_ruta = f"{uid}/{rep}/{uuid.uuid4()}_clave_1.jpg"
    # UNIQUE(reporte_id, tipo, indice) con ruta distinta.
    assert _intento(db_conexion, insert, (rep, "clave", base_indice, nueva_ruta, "a" * 64, "image/jpeg", 10, 4, 4))
    # indice fuera de rango para clave.
    assert _intento(db_conexion, insert, (rep, "clave", 5, f"{uid}/{rep}/{uuid.uuid4()}_clave_5.jpg", "a" * 64, "image/jpeg", 10, 4, 4))
    # mime fuera de la lista.
    assert _intento(db_conexion, insert, (rep, "recibida", 0, f"{uid}/{rep}/{uuid.uuid4()}_recibida_0.jpg", "a" * 64, "image/png", 10, 4, 4))
    # ruta con sufijo invalido.
    assert _intento(db_conexion, insert, (rep, "recibida", 0, f"{uid}/{rep}/{uuid.uuid4()}.jpg", "a" * 64, "image/jpeg", 10, 4, 4))
    # sha256 corto.
    assert _intento(db_conexion, insert, (rep, "recibida", 0, f"{uid}/{rep}/{uuid.uuid4()}_recibida_0.jpg", "abc", "image/jpeg", 10, 4, 4))
    # tamano fuera de rango.
    assert _intento(db_conexion, insert, (rep, "recibida", 0, f"{uid}/{rep}/{uuid.uuid4()}_recibida_0.jpg", "a" * 64, "image/jpeg", 0, 4, 4))

    # Las filas validas del procesamiento siguen intactas tras los rechazos.
    assert len(repo.listar_fotogramas(rep)) == 6  # 5 clave + 1 recibido
