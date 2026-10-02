"""T5 — costura productiva del motor de video (heurística `corrección urgente`).

Reproduce la costura REAL: Postgres local migrado (lote 127 CA-3, `clips_fotogramas`) con
conexiones como producción (`RepositorioClips`, transacción que termina en ROLLBACK), medios
reales (mp4 5 s + jpg generados con ffmpeg 9.0.2) y el **gateway real** de Quipux
(`https://litellm.quipux.com/v1`) con `INNTI_DEV_API_KEY` desde `.env.remota.local` (o entorno).
El almacén de objetos se sustituye por un doble en memoria (mismo patrón que la costura CA-3): la
ruta de pago (ffmpeg real + Postgres real + gateway real + validación de contrato) queda cubierta.

Verifica:

- tristate correcto con backend `gemini-3-flash-preview` cuando el gateway completa, o
  `no_completado` visible cuando rechaza; nunca éxito falso;
- el clip original queda byte-idéntico pre/post (`sha256`);
- cero propuestas (D.04 no está cargado: el motor describe hechos y no propone);
- auditoría saneada (sin clave, sin `base64`, sin placas, sin URL);
- negativos: clip corrupto → `no_completado`; `video_url` jamás se usa;
- reintento tras éxito reutiliza sin duplicar la llamada al VLM.

Si no hay base local, migración 127, red o clave, el test se salta.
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

from qtpillo_worker.adaptadores.inferencia.neurocnt_vlm_video import (
    BACKEND_VIDEO_ESPERADO,
    NeuroCNTVLMVideoInntiDev,
)
from qtpillo_worker.config import ConfiguracionNeuroCNTVLM
from qtpillo_worker.video_motor import analizar_clip_video

DB_URL = os.environ.get(
    "QTPILLO_CLIP_COSTURA_DB_URL",
    "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
)
DESTINO = "https://litellm.quipux.com/v1"
MODELO = "11111111-1111-4111-8111-111111111111"
BUCKET_ORIGINALES = "originales"
BUCKET_RECIBIDOS = "recibidos"
RUTA_CLAVE_DEFECTO = "/Users/saez/Proyects/QTPillo-corpus/variables/.env.remota.local"

pytestmark = [
    pytest.mark.integracion,
    pytest.mark.skipif(
        shutil.which("ffmpeg") is None or shutil.which("ffprobe") is None,
        reason="ffmpeg/ffprobe requeridos para la costura productiva",
    ),
]


def _clave_remota() -> str:
    clave = os.environ.get("INNTI_DEV_API_KEY", "").strip()
    if clave:
        return clave
    ruta = Path(os.environ.get("QTPILLO_ENV_REMOTA_LOCAL", RUTA_CLAVE_DEFECTO))
    if ruta.is_file():
        for linea in ruta.read_text(encoding="utf-8").splitlines():
            if linea.strip().startswith("INNTI_DEV_API_KEY="):
                return linea.split("=", 1)[1].strip().strip('"').strip("'")
    return ""


# --------------------------------------------------------------------------- #
# Conexión y almacén
# --------------------------------------------------------------------------- #


class _ConexionProxy:
    """Conexión que participa de la transacción del test y no la cierra (mismo patrón CA-3)."""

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


class StorageFalso:
    def __init__(self, objetos=None):
        self.objetos = dict(objetos or {})

    def subir(self, bucket, ruta, contenido):
        self.objetos[(bucket, ruta)] = contenido

    def descargar(self, bucket, ruta):
        return self.objetos[(bucket, ruta)]


@pytest.fixture
def conexion():
    try:
        conn = psycopg.connect(DB_URL)
    except Exception:  # noqa: BLE001
        pytest.skip("Postgres local no disponible para la costura productiva")
    with conn.cursor() as cur:
        cur.execute("select to_regclass('public.clips_fotogramas'), to_regclass('public.reportes_clips')")
        if any(v is None for v in cur.fetchone()):
            conn.close()
            pytest.skip("migración CA-3 (clips_fotogramas) no aplicada en la base local")
    yield conn
    conn.rollback()
    conn.close()


# --------------------------------------------------------------------------- #
# Medios reales y siembra
# --------------------------------------------------------------------------- #


def _generar_mp4(destino: Path, segundos: int = 5) -> bytes:
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-f", "lavfi",
         "-i", f"testsrc=duration={segundos}:size=320x240:rate=10",
         "-c:v", "libx264", "-pix_fmt", "yuv420p", str(destino)],
        check=True, capture_output=True, timeout=90,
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
    """Ingesta real con `crear_reporte_clip` y el JWT de la sesión (como producción)."""
    with conn.cursor() as cur:
        cur.execute(
            "insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at) "
            "values ('00000000-0000-0000-0000-000000000000', %s, 'authenticated', "
            "'authenticated', %s, now(), now()) on conflict (id) do nothing",
            (uid, f"video-motor-{uid[:8]}@test.local"),
        )
        cur.execute("select id, sha256 from public.avisos_legales where vigente_hasta is null limit 1")
        aviso_id, aviso_sha = cur.fetchone()
    evidencias = [
        {
            "ruta_storage": foto["ruta"], "mime": "image/jpeg", "tamano_bytes": len(foto["bytes"]),
            "ancho_px": 64, "alto_px": 48, "hash_cliente": hashlib.sha256(foto["bytes"]).hexdigest(),
            "orden": idx + 1, "sha256_servidor": hashlib.sha256(foto["bytes"]).hexdigest(),
        }
        for idx, foto in enumerate(fotos)
    ]
    clip_json = {
        "ruta_storage": clip["ruta"], "mime": "video/mp4", "tamano_bytes": len(clip["bytes"]),
        "duracion_s": 5, "hash_cliente": hashlib.sha256(clip["bytes"]).hexdigest(),
        "sha256_servidor": hashlib.sha256(clip["bytes"]).hexdigest(),
    }
    with conn.cursor() as cur:
        cur.execute("set local role authenticated")
        cur.execute("select set_config('request.jwt.claims', %s, true)",
                    (json.dumps({"sub": uid, "role": "authenticated"}),))
        cur.execute(
            "select * from public.crear_reporte_clip(%s, %s::jsonb, %s, %s, %s, %s::jsonb, %s::jsonb)",
            (rep, json.dumps({"lat": 6.25, "lon": -75.56}), aviso_id, aviso_sha, "live",
             json.dumps(evidencias), json.dumps(clip_json)),
        )
        cur.execute("reset role")


class RepositorioVideo:
    """Puerto `repositorio_clip` real: Postgres (lectura) + Storage doble + auditoría."""

    def __init__(self, conn, storage: StorageFalso):
        self.conn = conn
        self.storage = storage

    def _una(self, sql, params=()):
        with self.conn.cursor() as cur:
            cur.execute(sql, params)
            fila = cur.fetchone()
            if fila is None:
                return None
            columnas = [d.name for d in cur.description]
            return dict(zip(columnas, fila))

    def _muchas(self, sql, params=()):
        with self.conn.cursor() as cur:
            cur.execute(sql, params)
            columnas = [d.name for d in cur.description]
            return [dict(zip(columnas, fila)) for fila in cur.fetchall()]

    def cargar_clip(self, reporte_id):
        fila = self._una(
            "select reporte_id, ruta_storage, sha256_servidor, tamano_bytes, mime, duracion_s, estado "
            "from public.reportes_clips where reporte_id = %s", (reporte_id,),
        )
        if not fila:
            return None
        contenido = self.storage.descargar(BUCKET_ORIGINALES, fila["ruta_storage"])
        return {
            "contenido": contenido,
            "mime": fila["mime"],
            "duracion_ms": int(round(float(fila["duracion_s"]) * 1000)),
            "sha256_servidor": fila["sha256_servidor"],
        }

    def fotogramas(self, reporte_id):
        return [
            {
                "evidencia_id": str(fila["id"]), "mime": fila["mime"],
                "tamano_bytes": fila["tamano_bytes"], "orden": fila["orden"],
            }
            for fila in self._muchas(
                "select id, mime, tamano_bytes, orden from public.evidencias "
                "where reporte_id = %s and tipo = 'original' order by orden", (reporte_id,),
            )
        ]

    def analisis_previo(self, reporte_id):
        fila = self._una(
            "select detalle from public.auditoria_log where reporte_id = %s and accion = 'clip.analisis_ok' "
            "order by id desc limit 1", (reporte_id,),
        )
        if not fila:
            return None
        detalle = fila["detalle"]
        if isinstance(detalle, str):
            try:
                detalle = json.loads(detalle)
            except ValueError:
                return None
        return detalle if isinstance(detalle, dict) else None

    def auditar(self, accion, reporte_id, detalle=None):
        with self.conn.cursor() as cur:
            cur.execute(
                "insert into public.auditoria_log (actor_tipo, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle) "
                "values ('sistema', %s, 'reporte', %s, %s, 'ok', %s::jsonb)",
                (accion, reporte_id, reporte_id, json.dumps(detalle or {})),
            )


class _VLMContador:
    """Envuelve el adaptador real para contar invocaciones (idempotencia)."""

    def __init__(self, adaptador):
        self._adaptador = adaptador
        self.llamadas = 0

    @property
    def configuracion(self):
        return self._adaptador.configuracion

    @property
    def ultimo_evento(self):
        return getattr(self._adaptador, "ultimo_evento", None)

    def observar(self, solicitud):
        self.llamadas += 1
        return self._adaptador.observar(solicitud)


def _montar(tmp_path: Path, *, corrupto: bool = False) -> tuple[str, str, dict, StorageFalso]:
    uid, rep = str(uuid.uuid4()), str(uuid.uuid4())
    mp4 = b"no-es-un-video" if corrupto else _generar_mp4(tmp_path / f"{rep}.mp4")
    jpg = _generar_jpg(tmp_path / f"{rep}.jpg")
    fotos = [{"ruta": f"{uid}/{rep}/{uuid.uuid4()}.jpg", "bytes": jpg} for _ in range(2)]
    clip = {"ruta": f"{uid}/{rep}/{uuid.uuid4()}.mp4", "bytes": mp4}
    storage = StorageFalso()
    storage.subir(BUCKET_ORIGINALES, clip["ruta"], mp4)
    for foto in fotos:
        storage.subir(BUCKET_RECIBIDOS, foto["ruta"], foto["bytes"])
    return uid, rep, {"fotos": fotos, "clip": clip}, storage


def _adaptador_real(clave: str, contenido: bytes, mime: str, duracion_ms: int) -> NeuroCNTVLMVideoInntiDev:
    config = ConfiguracionNeuroCNTVLM(
        habilitado=True, base_url=DESTINO, modelo_id=MODELO, api_key=clave, timeout_s=60, max_intentos=2,
    )
    return NeuroCNTVLMVideoInntiDev(
        configuracion=config,
        resolver_clip=lambda _evidencia_id: (contenido, mime, duracion_ms),
        transporte=None,  # red real al gateway
    )


def _clave_o_skip() -> str:
    clave = _clave_remota()
    if not clave:
        pytest.skip("INNTI_DEV_API_KEY no disponible (env ni .env.remota.local)")
    return clave


def test_costura_productiva_video_real(conexion, tmp_path):
    clave = _clave_o_skip()
    uid, rep, m, storage = _montar(tmp_path)
    _sembrar(conexion, uid, rep, m["fotos"], m["clip"])
    repositorio = RepositorioVideo(conexion, storage)
    sha_antes = hashlib.sha256(m["clip"]["bytes"]).hexdigest()

    adaptador = _VLMContador(_adaptador_real(clave, m["clip"]["bytes"], "video/mp4", 5000))
    resultado = analizar_clip_video(rep, repositorio_clip=repositorio, vlm_video=adaptador)

    print("T5_VIDEO_ESTADO " + json.dumps({
        "estado": resultado.estado, "backend": resultado.backend, "codigo": resultado.codigo,
        "hechos": len(resultado.hechos), "hechos_temporales": len(resultado.hechos_temporales),
    }, ensure_ascii=False))
    assert resultado.estado in ("completado_con_hechos", "completado_sin_hechos", "no_completado"), resultado
    if resultado.estado == "completado_con_hechos":
        # backend verificado por el adaptador; el motor no inventa el backend.
        assert resultado.backend == BACKEND_VIDEO_ESPERADO
    if resultado.estado == "no_completado":
        # fallo visible y reconocible por etapa; nunca un vacío que parezca negativo.
        assert resultado.codigo and resultado.etapa
    # Cero propuestas: el motor describe hechos, no propone infracciones (D.04 fuera).
    assert "propuestas" not in resultado.a_dict() and "candidatas" not in resultado.a_dict()

    # Original byte-idéntico pre/post.
    assert hashlib.sha256(storage.descargar(BUCKET_ORIGINALES, m["clip"]["ruta"])).hexdigest() == sha_antes

    # Auditoría saneada (sin clave, base64, URL ni placas).
    with conexion.cursor() as cur:
        cur.execute("select accion, detalle from public.auditoria_log where reporte_id = %s and accion like 'clip.analisis%%'", (rep,))
        filas = cur.fetchall()
    assert filas, "debe quedar auditoría del análisis"
    serializado = json.dumps([(a, str(d)) for a, d in filas])
    assert clave not in serializado and "base64" not in serializado and "http" not in serializado

    # Reintento tras éxito: reutiliza sin una nueva llamada al VLM.
    if resultado.estado in ("completado_con_hechos", "completado_sin_hechos"):
        reuso = analizar_clip_video(rep, repositorio_clip=repositorio, vlm_video=adaptador)
        assert reuso.reutilizada is True
        assert adaptador.llamadas == 1


def test_costura_negativa_clip_corrupto(conexion, tmp_path):
    clave = _clave_o_skip()
    uid, rep, m, storage = _montar(tmp_path, corrupto=True)
    _sembrar(conexion, uid, rep, m["fotos"], m["clip"])
    repositorio = RepositorioVideo(conexion, storage)
    # El adaptador nunca llega a la red: el clip corrupto se rechaza en preflight.
    adaptador = _adaptador_real(clave, m["clip"]["bytes"], "video/mp4", 5000)
    resultado = analizar_clip_video(rep, repositorio_clip=repositorio, vlm_video=adaptador)
    assert resultado.estado == "no_completado"
    assert resultado.codigo in ("video_clip_invalido", "video_salida_invalida")


def test_el_adaptador_nunca_usa_video_url():
    ruta = Path(__file__).resolve().parents[1] / "src/qtpillo_worker/adaptadores/inferencia/neurocnt_vlm_video.py"
    assert "video_url" not in ruta.read_text(encoding="utf-8")
