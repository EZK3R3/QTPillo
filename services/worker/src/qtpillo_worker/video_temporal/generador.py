"""Generación del video anonimizado temporal y purga de vencidos (CA-backoffice-visor-secuencia, D5/D10).

Reglas del contrato (no rediseñar):

- El video se genera SOLO ante una solicitud explícita (`clips_videos_temporales` en `pendiente`).
  El procesamiento ordinario del clip (CA-3) sigue sin producir mp4.
- Fail-closed: cualquier etapa que falle deja la solicitud en `fallido` con `error_codigo`, borra
  el temporal y NO sube un parcial como `listo`. Los fotogramas quedan intactos.
- Integridad: se descarga el original con `service_role`, se verifica `sha256` contra
  `reportes_clips.sha256_servidor`; una discrepancia es `clip_no_verificable` sin generar.
- Anonimización: cada fotograma pasa por EgoBlur fail-closed. Por defecto se ocultan TODOS los
  rostros y TODAS las placas; solo se conserva una placa si hay un objetivo inequívoco (un único
  `es_objetivo=true` con id no vacío vinculado por la detección). La ambigüedad oculta todo.
- El original nunca se reescribe ni se envía al navegador; el mp4 vive solo en el bucket temporal
  y su vencimiento es lógico (`expira_en`).
- Sin PII: logs y `detalle` solo llevan `reporte_id`/`solicitud_id`/`etapa`/`codigo`.
"""

from __future__ import annotations

import datetime
import hashlib
import json
import logging
import os
import subprocess
import tempfile
import uuid
from collections.abc import Callable
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any, Iterator

BUCKET_ORIGINALES = "evidencias-clips-originales"
BUCKET_TEMPORALES = "evidencias-videos-temporales"
MIME_MP4 = "video/mp4"
FFMPEG_TIMEOUT_S = 300
MODELO_VIDEO = "redaccion-egoblur-gen2"
TTL_DEFAULT_S = 900
MAX_PENDIENTES = 4

CODIGOS_ERROR = (
    "solicitud_inexistente",
    "clip_no_verificable",
    "storage_fallo",
    "anonimizacion_fallida",
    "ffmpeg_fallo",
    "salida_invalida",
    "persistencia_fallo",
)

_log = logging.getLogger("video_temporal")


class ErrorVideoTemporal(Exception):
    """Fallo fail-closed de la generación, con código cerrado y sin PII."""

    def __init__(self, codigo: str, etapa: str = "desconocida", reintentable: bool = False) -> None:
        if codigo not in CODIGOS_ERROR:
            raise ValueError("codigo fuera del enum cerrado: %r" % (codigo,))
        super().__init__(codigo)
        self.codigo = codigo
        self.etapa = etapa
        self.reintentable = bool(reintentable)


def log_video_temporal(etapa: str, solicitud_id: str, *, codigo: str | None = None, estado: str = "ok") -> None:
    """Línea de log saneada: solo etapa, solicitud y código (nunca ruta, bytes ni URL)."""
    _log.info(
        "[VideoTemporal] etapa=%s solicitud=%s estado=%s codigo=%s",
        etapa, solicitud_id, estado, codigo or "-",
    )


# --------------------------------------------------------------------------- ffmpeg real


def _env_minima() -> dict[str, str]:
    env: dict[str, str] = {"LC_ALL": "C", "LANG": "C"}
    path = os.environ.get("PATH")
    if path:
        env["PATH"] = path
    return env


def _run(cmd: list[str]) -> None:
    try:
        proc = subprocess.run(cmd, shell=False, capture_output=True, timeout=FFMPEG_TIMEOUT_S, env=_env_minima())
    except (FileNotFoundError, PermissionError, subprocess.TimeoutExpired, OSError) as exc:
        raise ErrorVideoTemporal("ffmpeg_fallo", "ffmpeg", True) from exc
    if proc.returncode != 0:
        raise ErrorVideoTemporal("ffmpeg_fallo", "ffmpeg", True)


def _framerate(contenido: bytes, directorio: str) -> str:
    """Framerate del clip por `ffprobe`; `30` si no se puede leer."""
    origen = os.path.join(directorio, "entrada.bin")
    with open(origen, "wb") as fh:
        fh.write(contenido)
    try:
        proc = subprocess.run(
            ["ffprobe", "-v", "error", "-select_streams", "v:0",
             "-show_entries", "stream=avg_frame_rate", "-of", "json", origen],
            shell=False, capture_output=True, timeout=FFMPEG_TIMEOUT_S, env=_env_minima(),
        )
        informe = json.loads(proc.stdout.decode("utf-8", "ignore") or "{}")
        cadena = str((informe.get("streams") or [{}])[0].get("avg_frame_rate") or "30/1")
        num, _, den = cadena.partition("/")
        valor = float(num) / float(den or 1)
        return str(int(valor)) if valor > 0 else "30"
    except (ValueError, KeyError, IndexError, OSError, TypeError):
        return "30"


def _transcodificar_ffmpeg(contenido: bytes, anonimizar: Callable[[bytes], dict], ref: str) -> bytes:
    """Decodifica a frames, anonimiza cada uno y re-encodea a mp4 libx264 faststart."""
    with tempfile.TemporaryDirectory(prefix="qtpillo-video-temporal-") as directorio:
        framerate = _framerate(contenido, directorio)
        origen = os.path.join(directorio, "entrada.bin")
        # ffmpeg 9 eliminó `-vsync`; `-fps_mode passthrough` conserva cada frame sin duplicar.
        _run(["ffmpeg", "-y", "-v", "error", "-i", origen, "-fps_mode", "passthrough",
              os.path.join(directorio, "f_%05d.jpg")])
        frames = sorted(f for f in os.listdir(directorio) if f.startswith("f_") and f.endswith(".jpg"))
        if not frames:
            raise ErrorVideoTemporal("salida_invalida", "decodificacion")
        for indice, nombre in enumerate(frames):
            ruta = os.path.join(directorio, nombre)
            with open(ruta, "rb") as fh:
                jpeg = fh.read()
            resultado = anonimizar(jpeg)
            redactada = resultado.get("anonimizada_jpg") or b""
            if not redactada:
                raise ErrorVideoTemporal("anonimizacion_fallida", "anonimizacion")
            with open(os.path.join(directorio, "f_%05d.jpg" % (indice + 1)), "wb") as fh:
                fh.write(redactada)
        salida = os.path.join(directorio, "out.mp4")
        _run(["ffmpeg", "-y", "-v", "error", "-framerate", framerate,
              "-i", os.path.join(directorio, "f_%05d.jpg"),
              "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "23",
              "-movflags", "+faststart", salida])
        if not os.path.exists(salida):
            raise ErrorVideoTemporal("ffmpeg_fallo", "reencode", True)
        with open(salida, "rb") as fh:
            return fh.read()


# --------------------------------------------------------------------------- persistencia


SQL_LEER_SOLICITUD = """
    select id, reporte_id, ruta_storage, estado, intento_n, expira_en
      from public.clips_videos_temporales where id = %s
"""

SQL_LEER_CLIP = """
    select c.reporte_id, c.ruta_storage, c.sha256_servidor, c.duracion_s, r.autor_id
      from public.reportes_clips c
      join public.reportes r on r.id = c.reporte_id
     where c.reporte_id = %s
"""

SQL_LISTAR_OBJETIVOS = """
    select id, es_objetivo from public.vehiculos_reporte
     where reporte_id = %s and es_objetivo = true
"""

SQL_MARCAR_GENERANDO = """
    update public.clips_videos_temporales
       set estado = 'generando', intento_n = least(intento_n + 1, 10)
     where id = %s and estado = 'pendiente'
"""

SQL_MARCAR_LISTO = """
    update public.clips_videos_temporales
       set estado = 'listo', sha256 = %s, tamano_bytes = %s, expira_en = %s, error_codigo = null
     where id = %s
"""

SQL_MARCAR_FALLIDO = """
    update public.clips_videos_temporales set estado = 'fallido', error_codigo = %s where id = %s
"""

SQL_LISTAR_PENDIENTES = """
    select id from public.clips_videos_temporales
     where estado = 'pendiente' order by creado_en limit %s
"""

SQL_LISTAR_VENCIDOS = """
    select id, reporte_id, ruta_storage from public.clips_videos_temporales
     where (estado = 'listo' and expira_en is not null and expira_en < now())
        or estado = 'vencido'
"""

SQL_BORRAR = "delete from public.clips_videos_temporales where id = %s"

SQL_AUDITAR = """
    insert into public.auditoria_log
      (actor_tipo, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
    values ('sistema', %s, 'video_temporal', %s, %s, %s, %s::jsonb)
"""


class RepositorioVideoTemporal:
    """Acceso real a `clips_videos_temporales`, `reportes_clips` y `vehiculos_reporte`."""

    def __init__(self, database_url: str, *, connect: Callable[..., Any] | None = None) -> None:
        self.database_url = database_url
        self._connect = connect

    def _factory(self) -> Callable[..., Any]:
        if self._connect is not None:
            return self._connect
        import psycopg

        return psycopg.connect

    @contextmanager
    def _call(self, sql: str, params: tuple[Any, ...] = ()) -> Iterator[Any]:
        with self._factory()(self.database_url) as connection:
            with connection.cursor() as cursor:
                cursor.execute(sql, params)
                yield cursor
            connection.commit()

    @staticmethod
    def _one(cursor: Any) -> dict[str, Any] | None:
        fila = cursor.fetchone()
        if fila is None:
            return None
        if hasattr(fila, "keys"):
            return dict(fila)
        nombres = [d.name if hasattr(d, "name") else d[0] for d in cursor.description]
        return dict(zip(nombres, fila))

    @staticmethod
    def _many(cursor: Any) -> list[dict[str, Any]]:
        filas = cursor.fetchall()
        if not filas:
            return []
        if hasattr(filas[0], "keys"):
            return [dict(f) for f in filas]
        nombres = [d.name if hasattr(d, "name") else d[0] for d in cursor.description]
        return [dict(zip(nombres, f)) for f in filas]

    def leer_solicitud(self, solicitud_id: str) -> dict[str, Any] | None:
        with self._call(SQL_LEER_SOLICITUD, (solicitud_id,)) as cur:
            return self._one(cur)

    def leer_clip(self, reporte_id: str) -> dict[str, Any] | None:
        with self._call(SQL_LEER_CLIP, (reporte_id,)) as cur:
            return self._one(cur)

    def listar_objetivos(self, reporte_id: str) -> list[dict[str, Any]]:
        with self._call(SQL_LISTAR_OBJETIVOS, (reporte_id,)) as cur:
            return self._many(cur)

    def marcar_generando(self, solicitud_id: str) -> None:
        with self._call(SQL_MARCAR_GENERANDO, (solicitud_id,)):
            pass

    def marcar_listo(self, solicitud_id: str, *, sha256: str, tamano_bytes: int, expira_en: datetime.datetime) -> None:
        with self._call(SQL_MARCAR_LISTO, (sha256, tamano_bytes, expira_en, solicitud_id)):
            pass

    def marcar_fallido(self, solicitud_id: str, codigo: str) -> None:
        with self._call(SQL_MARCAR_FALLIDO, (codigo, solicitud_id)):
            pass

    def listar_pendientes(self, limite: int = MAX_PENDIENTES) -> list[str]:
        with self._call(SQL_LISTAR_PENDIENTES, (limite,)) as cur:
            return [str(f["id"]) for f in self._many(cur)]

    def listar_vencidos(self) -> list[dict[str, Any]]:
        with self._call(SQL_LISTAR_VENCIDOS) as cur:
            return self._many(cur)

    def borrar(self, solicitud_id: str) -> None:
        with self._call(SQL_BORRAR, (solicitud_id,)):
            pass

    def auditar(self, accion: str, reporte_id: str, detalle: dict[str, Any], *, resultado: str = "ok") -> None:
        with self._call(SQL_AUDITAR, (accion, reporte_id, reporte_id, resultado, json.dumps(detalle, ensure_ascii=False))):
            pass


# --------------------------------------------------------------------------- orquestación


@dataclass
class DependenciasVideoTemporal:
    """Dependencias inyectables de una corrida (todo IO vive aquí)."""

    repositorio: Any
    storage: Any
    detector: Any = None
    ttl_segundos: int = TTL_DEFAULT_S
    transcodificar: Callable[[bytes, Callable[[bytes], dict], str], bytes] | None = None
    reloj: Callable[[], datetime.datetime] | None = None

    def ahora(self) -> datetime.datetime:
        if self.reloj is not None:
            return self.reloj()
        return datetime.datetime.now(datetime.UTC)


def _objetivos_inequivocos(filas: list[dict[str, Any]]) -> list[dict[str, Any]] | None:
    """Solo pasa los vehículos objetivo si hay EXACTAMENTE uno con id no vacío (vínculo inequívoco)."""
    objetivos = [
        {"id": str(f.get("id")), "es_objetivo": True}
        for f in filas
        if f.get("es_objetivo") is True and str(f.get("id") or "").strip() != ""
    ]
    return objetivos if len(objetivos) == 1 else None


def generar_video_temporal(solicitud_id: str, deps: DependenciasVideoTemporal) -> dict[str, Any]:
    """Genera el mp4 anonimizado de una solicitud `pendiente` y la deja `listo` con `expira_en`.

    Idempotente: una solicitud ya resuelta (`listo`/`fallido`/`vencido`) no se regenera.
    """
    solicitud = deps.repositorio.leer_solicitud(solicitud_id)
    if not solicitud:
        raise ErrorVideoTemporal("solicitud_inexistente", "lectura")
    estado = str(solicitud.get("estado") or "")
    if estado != "pendiente":
        return {"solicitud_id": solicitud_id, "estado": estado, "reutilizada": True}

    reporte_id = str(solicitud["reporte_id"])
    ruta_temporal = str(solicitud["ruta_storage"])
    deps.repositorio.marcar_generando(solicitud_id)
    deps.repositorio.auditar("clip.video_acceso", reporte_id, {"solicitud_id": solicitud_id})

    try:
        clip = deps.repositorio.leer_clip(reporte_id)
        if not clip:
            raise ErrorVideoTemporal("clip_no_verificable", "lectura", False)
        contenido = deps.storage.descargar_objeto(BUCKET_ORIGINALES, clip["ruta_storage"])
        sha = hashlib.sha256(contenido).hexdigest()
        if sha != str(clip.get("sha256_servidor") or ""):
            raise ErrorVideoTemporal("clip_no_verificable", "hash", False)

        objetivos = _objetivos_inequivocos(deps.repositorio.listar_objetivos(reporte_id) or [])

        from ..video_clip.anonimizacion import anonimizar_fotograma_clip

        def anonimizar(jpeg: bytes) -> dict:
            return anonimizar_fotograma_clip(jpeg, vehiculos=objetivos, ubicacion_objetivo=None, detector=deps.detector)

        transcodificar = deps.transcodificar or _transcodificar_ffmpeg
        mp4 = transcodificar(contenido, anonimizar, uuid.uuid4().hex)
        if not mp4:
            raise ErrorVideoTemporal("salida_invalida", "reencode", False)

        deps.storage.subir_objeto(BUCKET_TEMPORALES, ruta_temporal, mp4, MIME_MP4, sobrescribir=True)
        sha_mp4 = hashlib.sha256(mp4).hexdigest()
        expira_en = deps.ahora() + datetime.timedelta(seconds=int(deps.ttl_segundos))
        deps.repositorio.marcar_listo(solicitud_id, sha256=sha_mp4, tamano_bytes=len(mp4), expira_en=expira_en)
        deps.repositorio.auditar("clip.video_listo", reporte_id, {"solicitud_id": solicitud_id, "etapa": "listo"})
        log_video_temporal("cierre", solicitud_id, estado="ok")
        return {"solicitud_id": solicitud_id, "estado": "listo", "reutilizada": False}
    except ErrorVideoTemporal as exc:
        _cerrar_fallo(deps, solicitud_id, reporte_id, exc)
        return {"solicitud_id": solicitud_id, "estado": "fallido", "codigo": exc.codigo}
    except Exception:  # noqa: BLE001 - fallo inesperado: cierre fail-closed
        seguro = ErrorVideoTemporal("persistencia_fallo", "persistencia", True)
        _cerrar_fallo(deps, solicitud_id, reporte_id, seguro)
        return {"solicitud_id": solicitud_id, "estado": "fallido", "codigo": seguro.codigo}


def _cerrar_fallo(deps: DependenciasVideoTemporal, solicitud_id: str, reporte_id: str, exc: ErrorVideoTemporal) -> None:
    try:
        deps.repositorio.marcar_fallido(solicitud_id, exc.codigo)
    except Exception:  # noqa: BLE001 - el cierre no debe enmascarar el fallo original
        pass
    try:
        deps.repositorio.auditar(
            "clip.video_fallo", reporte_id,
            {"solicitud_id": solicitud_id, "etapa": exc.etapa, "codigo": exc.codigo}, resultado="error",
        )
    except Exception:  # noqa: BLE001
        pass
    log_video_temporal(exc.etapa, solicitud_id, codigo=exc.codigo, estado="fallida")


def purgar_videos_vencidos(deps: DependenciasVideoTemporal) -> int:
    """Borra los objetos y filas de las copias vencidas; audita cada purga. Devuelve cuántas purgó."""
    purgados = 0
    for fila in deps.repositorio.listar_vencidos():
        ruta = fila.get("ruta_storage")
        solicitud_id = str(fila.get("id"))
        reporte_id = str(fila.get("reporte_id"))
        try:
            if ruta:
                deps.storage.eliminar_objeto(BUCKET_TEMPORALES, str(ruta))
            deps.repositorio.borrar(solicitud_id)
            deps.repositorio.auditar("clip.video_purgado", reporte_id, {"solicitud_id": solicitud_id})
            purgados += 1
        except Exception:  # noqa: BLE001 - una purga fallida no detiene las demás
            log_video_temporal("purga", solicitud_id, estado="fallida")
    return purgados


__all__ = [
    "BUCKET_ORIGINALES",
    "BUCKET_TEMPORALES",
    "CODIGOS_ERROR",
    "FFMPEG_TIMEOUT_S",
    "MAX_PENDIENTES",
    "MIME_MP4",
    "MODELO_VIDEO",
    "TTL_DEFAULT_S",
    "DependenciasVideoTemporal",
    "ErrorVideoTemporal",
    "RepositorioVideoTemporal",
    "generar_video_temporal",
    "log_video_temporal",
    "purgar_videos_vencidos",
]
