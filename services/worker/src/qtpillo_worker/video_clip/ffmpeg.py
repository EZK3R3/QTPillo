"""Adaptador ffmpeg del worker de video (CA-worker-video-clip, T2 del plan).

Sondaje (`ffprobe`) + remux `-c copy` con `+faststart` + extraccion de 5
fotogramas clave equidistantes. Reglas del contrato (no redisenar):

- Sin `shell=True`: siempre lista de argumentos. Timeout acotado por constante.
- Sin re-encode en este CA: el remux copia streams (`-c copy`); si la copia no
  es posible, se falla (`ffmpeg_fallo` reintentable), NUNCA se recurre a
  re-encode (el contrato al modelo lo define CA-4).
- El original nunca se escribe: el material remuxeado y los JPG viven en un
  `TemporaryDirectory` que se borra siempre (exito y fallo).
- Entrada ilegible/corrupta -> `salida_invalida` (no reintentable); binario
  ausente, timeout o fallo operativo -> `ffmpeg_fallo` (reintentable).
- PII: nunca se loguea ruta completa, bytes ni contenido; solo etapa/codigo.

Env: usa los binarios `ffmpeg`/`ffprobe` del `PATH` (ffmpeg 9.0.2 vigente); no
importa el paquete `imageio-ffmpeg` del runtime aislado.
"""

from __future__ import annotations

import json
import os
import subprocess
import tempfile

from .errores import ErrorVideoClip, ref_nueva

FFMPEG_TIMEOUT_S = 120
DURACION_MINIMA_S = 1.0
DURACION_MAXIMA_S = 23.0
NUM_FOTOGRAMAS_CLAVE = 5
FRACCIONES_T = (0.1, 0.3, 0.5, 0.7, 0.9)
MAGIC_JPEG = b"\xff\xd8"

_MARCAS_MP4 = (b"isom", b"iso2", b"mp41", b"mp42", b"avc1", b"dash")
_MAGIC_EBML = b"\x1a\x45\xdf\xa3"
#: Techo de resolución del video: el mismo lado máximo que las imágenes del worker.
LADO_MAXIMO_PX = 4096
#: Techo de fotogramas decodificados por clip (23 s a 60 fps, con holgura).
FOTOGRAMAS_MAXIMOS = 1500
#: Demuxer forzado por el contenedor detectado: ffmpeg no adivina el formato por contenido.
_DEMUXER = {"video/mp4": "mov", "video/webm": "matroska"}


def argumentos_entrada(ruta: str, mime: str) -> list[str]:
    """Opciones de entrada endurecidas: solo archivos locales y el demuxer del contenedor.

    `-protocol_whitelist file` impide que un contenedor manipulado haga abrir a ffmpeg
    URLs, otros archivos referenciados o listas de reproducción; `-f` evita que se
    pruebe otro demuxer distinto del que dicen los bytes mágicos.
    """
    demuxer = _DEMUXER.get(mime)
    if demuxer is None:
        raise ValueError("contenedor_no_admitido")
    return ["-protocol_whitelist", "file", "-f", demuxer, "-i", ruta]


def detectar_contenedor(contenido: bytes) -> str | None:
    """MIME por bytes magicos: MP4 `....ftyp(isom|...)` y WebM `EBML 1A45DFA3`/`RIFF...WEBM`."""
    if len(contenido) >= 12 and contenido[4:8] == b"ftyp" and contenido[8:12] in _MARCAS_MP4:
        return "video/mp4"
    if contenido.startswith(_MAGIC_EBML):
        return "video/webm"
    if len(contenido) >= 12 and contenido[:4] == b"RIFF" and contenido[8:12] == b"WEBM":
        return "video/webm"
    return None


def _env_minima() -> dict[str, str]:
    """Entorno minimo para subprocess: solo PATH/locale, sin secretos."""
    env: dict[str, str] = {"LC_ALL": "C", "LANG": "C"}
    path = os.environ.get("PATH")
    if path:
        env["PATH"] = path
    return env


def _fallo(etapa: str, ref: str, reintentable: bool) -> ErrorVideoClip:
    return ErrorVideoClip("ffmpeg_fallo" if reintentable else "salida_invalida", reintentable, ref, etapa)


def _run(cmd: list[str], ref: str, etapa: str) -> subprocess.CompletedProcess:
    """Ejecuta un binario sin shell.

    Binario ausente en la imagen (FileNotFoundError/PermissionError, o OSError ENOENT) ->
    `runtime_ausente` NO reintentable (falla operativa del worker, no del clip). Timeout y
    fallos operativos transitorios -> `ffmpeg_fallo` reintentable.
    """
    try:
        return subprocess.run(
            cmd,
            shell=False,
            capture_output=True,
            timeout=FFMPEG_TIMEOUT_S,
            env=_env_minima(),
        )
    except (FileNotFoundError, PermissionError) as exc:
        raise ErrorVideoClip("runtime_ausente", False, ref, etapa) from exc
    except subprocess.TimeoutExpired as exc:
        raise _fallo(etapa, ref, True) from exc
    except OSError as exc:
        if getattr(exc, "errno", None) in (2, 13, 20):  # ENOENT/ EACCES / ENOTDIR
            raise ErrorVideoClip("runtime_ausente", False, ref, etapa) from exc
        raise _fallo(etapa, ref, True) from exc


def _es_entrada_ilegible(stderr: bytes) -> bool:
    """Heuristica cerrada: marca una entrada corrupta como no reintentable."""
    texto = (stderr or b"").decode("utf-8", "ignore").lower()
    marcas = (
        "invalid data found",
        "moov atom not found",
        "could not find codec parameters",
        "end of file",
    )
    return any(marca in texto for marca in marcas)


def _escribir(directorio: str, nombre: str, contenido: bytes) -> str:
    ruta = os.path.join(directorio, nombre)
    with open(ruta, "wb") as fh:
        fh.write(contenido)
    return ruta


def _leer(ruta: str) -> bytes:
    with open(ruta, "rb") as fh:
        return fh.read()


def sondar_clip(contenido: bytes, *, ref_ejecucion: str = "") -> dict:
    """Sonda el clip con `ffprobe` y valida duracion 1..23 s.

    Devuelve `{duracion_s, tamano_bytes, mime, streams}`. Entrada vacia,
    corrupta, contenedor desconocido o duracion fuera de rango -> `salida_invalida`.
    """
    ref = ref_ejecucion or ref_nueva()
    if not contenido:
        raise ErrorVideoClip("salida_invalida", False, ref, "sondaje")
    mime = detectar_contenedor(contenido)
    if mime is None:
        raise ErrorVideoClip("salida_invalida", False, ref, "sondaje")
    with tempfile.TemporaryDirectory(prefix="qtpillo-video-") as directorio:
        origen = _escribir(directorio, "entrada.bin", contenido)
        proc = _run(
            [
                "ffprobe", "-v", "error",
                "-show_entries", "format=duration,size",
                "-show_entries", "stream=codec_type,codec_name,width,height,avg_frame_rate,duration",
                "-of", "json", *argumentos_entrada(origen, mime),
            ],
            ref, "sondaje",
        )
        if proc.returncode != 0:
            raise ErrorVideoClip("salida_invalida", False, ref, "sondaje")
        try:
            informe = json.loads(proc.stdout.decode("utf-8", "ignore") or "{}")
            formato = informe.get("format") or {}
            streams = informe.get("streams") or []
        except (ValueError, AttributeError) as exc:
            raise ErrorVideoClip("salida_invalida", False, ref, "sondaje") from exc
        duracion = _a_float(formato.get("duration"))
        if duracion is None:
            duraciones = [_a_float(s.get("duration")) for s in streams if isinstance(s, dict)]
            duraciones = [d for d in duraciones if d is not None]
            duracion = max(duraciones) if duraciones else None
        if duracion is None or not (DURACION_MINIMA_S <= duracion <= DURACION_MAXIMA_S):
            raise ErrorVideoClip("salida_invalida", False, ref, "sondaje")
        # Resolución acotada: un video enorme agotaría memoria al decodificar fotogramas.
        videos = [s for s in streams if isinstance(s, dict) and s.get("codec_type") in (None, "video")
                  and (s.get("width") is not None or s.get("height") is not None)]
        if not videos:
            raise ErrorVideoClip("salida_invalida", False, ref, "sondaje")
        for stream in videos:
            ancho, alto = _a_int(stream.get("width")), _a_int(stream.get("height"))
            if not ancho or not alto or ancho > LADO_MAXIMO_PX or alto > LADO_MAXIMO_PX:
                raise ErrorVideoClip("salida_invalida", False, ref, "sondaje")
        tamano = _a_int(formato.get("size")) or len(contenido)
        streams_limpios = [
            {
                "codec_name": s.get("codec_name"),
                "width": _a_int(s.get("width")),
                "height": _a_int(s.get("height")),
            }
            for s in streams
            if isinstance(s, dict)
        ]
    return {"duracion_s": float(duracion), "tamano_bytes": int(tamano), "mime": mime, "streams": streams_limpios}


def _a_float(valor) -> float | None:
    try:
        return float(valor)
    except (TypeError, ValueError):
        return None


def _a_int(valor) -> int | None:
    try:
        return int(valor)
    except (TypeError, ValueError):
        return None


def remuxar_clip(contenido: bytes, *, ref_ejecucion: str = "") -> bytes:
    """Remux `-c copy` a mp4 con `+faststart`; nunca re-encodea.

    Entrada corrupta -> `salida_invalida`; fallo operativo -> `ffmpeg_fallo`
    reintentable. El original no se toca: todo ocurre en un temporal.
    """
    ref = ref_ejecucion or ref_nueva()
    if not contenido:
        raise ErrorVideoClip("salida_invalida", False, ref, "remux")
    mime = detectar_contenedor(contenido)
    if mime is None:
        raise ErrorVideoClip("salida_invalida", False, ref, "remux")
    with tempfile.TemporaryDirectory(prefix="qtpillo-video-") as directorio:
        origen = _escribir(directorio, "entrada.bin", contenido)
        destino = os.path.join(directorio, "remux.mp4")
        proc = _run(
            [
                "ffmpeg", "-nostdin", "-y", "-v", "error",
                *argumentos_entrada(origen, mime),
                "-c", "copy",
                "-movflags", "+faststart",
                "-map_metadata", "0",
                destino,
            ],
            ref, "remux",
        )
        if proc.returncode != 0:
            if _es_entrada_ilegible(proc.stderr):
                raise ErrorVideoClip("salida_invalida", False, ref, "remux")
            raise ErrorVideoClip("ffmpeg_fallo", True, ref, "remux")
        if not os.path.exists(destino):
            raise ErrorVideoClip("ffmpeg_fallo", True, ref, "remux")
        salida = _leer(destino)
        if not salida:
            raise ErrorVideoClip("salida_invalida", False, ref, "remux")
    return salida


def extraer_fotogramas_clave(
    remux: bytes, duracion_s: float, *, ref_ejecucion: str = ""
) -> list[bytes]:
    """Extrae exactamente `NUM_FOTOGRAMAS_CLAVE` JPG en `t = fraccion * duracion_s`.

    Un `-ss` por timestamp (seek determinista). Cada JPG no vacio con magic
    `FFD8`; fallo operativo -> `ffmpeg_fallo` reintentable, salida invalida ->
    `salida_invalida`. Temporal siempre borrado.
    """
    ref = ref_ejecucion or ref_nueva()
    try:
        duracion = float(duracion_s)
    except (TypeError, ValueError) as exc:
        raise ErrorVideoClip("salida_invalida", False, ref, "extraccion") from exc
    if duracion <= 0:
        raise ErrorVideoClip("salida_invalida", False, ref, "extraccion")
    if not remux:
        raise ErrorVideoClip("salida_invalida", False, ref, "extraccion")
    salidas: list[bytes] = []
    with tempfile.TemporaryDirectory(prefix="qtpillo-video-") as directorio:
        origen = _escribir(directorio, "remux.mp4", remux)
        for indice, fraccion in enumerate(FRACCIONES_T[:NUM_FOTOGRAMAS_CLAVE]):
            instante = duracion * fraccion
            destino = os.path.join(directorio, "clave_%d.jpg" % indice)
            proc = _run(
                [
                    "ffmpeg", "-nostdin", "-y", "-v", "error",
                    "-ss", "%.3f" % instante,
                    *argumentos_entrada(origen, "video/mp4"),
                    "-frames:v", "1",
                    "-q:v", "2",
                    destino,
                ],
                ref, "extraccion",
            )
            if proc.returncode != 0 or not os.path.exists(destino):
                raise ErrorVideoClip("ffmpeg_fallo", True, ref, "extraccion")
            jpg = _leer(destino)
            if not jpg or not jpg.startswith(MAGIC_JPEG):
                raise ErrorVideoClip("salida_invalida", False, ref, "extraccion")
            salidas.append(jpg)
    return salidas


def preparar_fotogramas_clave(contenido: bytes, *, ref_ejecucion: str = "") -> tuple[float, list[bytes]]:
    """Conveniencia: sondea, remuxea y extrae; devuelve `(duracion_s, [5 JPG])`."""
    ref = ref_ejecucion or ref_nueva()
    info = sondar_clip(contenido, ref_ejecucion=ref)
    remux = remuxar_clip(contenido, ref_ejecucion=ref)
    claves = extraer_fotogramas_clave(remux, info["duracion_s"], ref_ejecucion=ref)
    return float(info["duracion_s"]), claves


__all__ = [
    "FOTOGRAMAS_MAXIMOS",
    "LADO_MAXIMO_PX",
    "argumentos_entrada",
    "DURACION_MAXIMA_S",
    "DURACION_MINIMA_S",
    "FFMPEG_TIMEOUT_S",
    "FRACCIONES_T",
    "NUM_FOTOGRAMAS_CLAVE",
    "detectar_contenedor",
    "extraer_fotogramas_clave",
    "preparar_fotogramas_clave",
    "remuxar_clip",
    "sondar_clip",
]
