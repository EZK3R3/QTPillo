"""Tests del adaptador ffmpeg de video (T2) con el binario real (ffmpeg 9.0.2).

No usa fixtures sinteticos de bytes: genera clips mp4/webm reales con `ffmpeg`
y verifica sondaje/remux/extraccion sobre ellos. Cubre los negativos de la
aceptacion: corrupto y duracion fuera de rango -> `salida_invalida`; timeout y
binario ausente -> `ffmpeg_fallo` reintentable; temporales siempre borrados.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
from pathlib import Path

import pytest

from qtpillo_worker.video_clip import ffmpeg as ff
from qtpillo_worker.video_clip.errores import ErrorVideoClip

pytestmark = pytest.mark.skipif(
    shutil.which("ffmpeg") is None or shutil.which("ffprobe") is None,
    reason="ffmpeg/ffprobe requeridos para la costura del adaptador",
)


def _generar(destino: Path, *, duracion: float = 5.0, codec: str = "libx264") -> bytes:
    cmd = [
        "ffmpeg", "-y", "-v", "error",
        "-f", "lavfi", "-i", f"testsrc=duration={duracion}:size=320x240:rate=10",
    ]
    if codec:
        cmd += ["-c:v", codec]
    if codec == "libx264":
        cmd += ["-pix_fmt", "yuv420p"]
    cmd += [str(destino)]
    subprocess.run(cmd, check=True, capture_output=True, timeout=60)
    return destino.read_bytes()


@pytest.fixture
def mp4_bytes(tmp_path: Path) -> bytes:
    return _generar(tmp_path / "clip5.mp4", duracion=5.0, codec="libx264")


@pytest.fixture
def webm_bytes(tmp_path: Path) -> bytes:
    return _generar(tmp_path / "clip5.webm", duracion=5.0, codec="libvpx")


def _codec_de(contenido: bytes) -> str:
    with tempfile.TemporaryDirectory() as d:
        ruta = Path(d) / "x.bin"
        ruta.write_bytes(contenido)
        proc = subprocess.run(
            ["ffprobe", "-v", "error", "-select_streams", "v:0",
             "-show_entries", "stream=codec_name", "-of", "json", str(ruta)],
            check=True, capture_output=True, timeout=30,
        )
        return json.loads(proc.stdout)["streams"][0]["codec_name"]


def test_ffmpeg_version_9_0_2():
    proc = subprocess.run(["ffmpeg", "-version"], capture_output=True, text=True, timeout=30)
    assert "9.0.2" in proc.stdout.splitlines()[0]


def test_sondar_mp4_y_webm(mp4_bytes, webm_bytes):
    info_mp4 = ff.sondar_clip(mp4_bytes)
    assert info_mp4["mime"] == "video/mp4"
    assert info_mp4["duracion_s"] == pytest.approx(5.0, abs=0.2)
    assert info_mp4["tamano_bytes"] == len(mp4_bytes)

    info_webm = ff.sondar_clip(webm_bytes)
    assert info_webm["mime"] == "video/webm"
    assert info_webm["duracion_s"] == pytest.approx(5.0, abs=0.2)


def test_remux_copy_faststart_sin_reencode(mp4_bytes):
    remux = ff.remuxar_clip(mp4_bytes)
    assert remux != mp4_bytes  # byte-distinto
    assert _codec_de(remux) == _codec_de(mp4_bytes) == "h264"  # sin re-encode
    info = ff.sondar_clip(remux)
    assert info["duracion_s"] == pytest.approx(5.0, abs=0.2)


def test_extrae_exactamente_cinco_jpg_legibles(mp4_bytes):
    remux = ff.remuxar_clip(mp4_bytes)
    claves = ff.extraer_fotogramas_clave(remux, 5.0)
    assert len(claves) == ff.NUM_FOTOGRAMAS_CLAVE == 5
    for jpg in claves:
        assert len(jpg) > 0
        assert jpg.startswith(ff.MAGIC_JPEG)


def test_preparar_fotogramas_clave_devuelve_duracion_y_cinco(mp4_bytes):
    duracion, claves = ff.preparar_fotogramas_clave(mp4_bytes)
    assert duracion == pytest.approx(5.0, abs=0.2)
    assert len(claves) == 5


def test_entrada_corrupta_es_salida_invalida():
    with pytest.raises(ErrorVideoClip) as exc:
        ff.sondar_clip(b"\x00\x01\x02" * 1000)
    assert exc.value.codigo == "salida_invalida"
    assert exc.value.reintentable is False


def test_duracion_fuera_de_rango_es_salida_invalida(tmp_path):
    corto = _generar(tmp_path / "corto.mp4", duracion=0.2, codec="libx264")
    with pytest.raises(ErrorVideoClip) as exc:
        ff.sondar_clip(corto)
    assert exc.value.codigo == "salida_invalida"
    assert exc.value.reintentable is False


def test_timeout_es_ffmpeg_fallo_reintentable(mp4_bytes, monkeypatch):
    monkeypatch.setattr(ff, "FFMPEG_TIMEOUT_S", 0.000001)
    with pytest.raises(ErrorVideoClip) as exc:
        ff.remuxar_clip(mp4_bytes)
    assert exc.value.codigo == "ffmpeg_fallo"
    assert exc.value.reintentable is True


def test_binario_ausente_es_runtime_ausente_no_reintentable(mp4_bytes, monkeypatch):
    # CA-worker-clips-automatico T4: la ausencia de binario es una falla operativa del worker,
    # distinguible del error del clip y NO reintentable (el binario no aparece solo).
    monkeypatch.setenv("PATH", "")
    with pytest.raises(ErrorVideoClip) as exc:
        ff.remuxar_clip(mp4_bytes)
    assert exc.value.codigo == "runtime_ausente"
    assert exc.value.reintentable is False


def test_temporales_siempre_borrados(mp4_bytes):
    antes = {p.name for p in Path(tempfile.gettempdir()).glob("qtpillo-video-*")}
    ff.preparar_fotogramas_clave(mp4_bytes)
    despues = {p.name for p in Path(tempfile.gettempdir()).glob("qtpillo-video-*")}
    assert despues <= antes


def test_detectar_contenedor():
    assert ff.detectar_contenedor(b"\x00\x00\x00\x18ftypisom" + b"\x00" * 16) == "video/mp4"
    assert ff.detectar_contenedor(b"\x1a\x45\xdf\xa3" + b"\x00" * 16) == "video/webm"
    assert ff.detectar_contenedor(b"RIFF\x00\x00\x00\x00WEBM" + b"\x00") == "video/webm"
    assert ff.detectar_contenedor(b"nope") is None
