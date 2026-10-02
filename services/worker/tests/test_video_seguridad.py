"""Endurecimiento de ffmpeg en el procesamiento de clips y del video temporal.

ffmpeg no está en todos los entornos de prueba: se intercepta `subprocess.run` y se
verifican los argumentos reales que construye el adaptador productivo.
"""

from __future__ import annotations

import json
import subprocess

import pytest

from qtpillo_worker.video_clip import ffmpeg as modulo
from qtpillo_worker.video_clip.errores import ErrorVideoClip

MP4 = b"\x00\x00\x00\x18ftypisom" + b"\x00" * 64


def _sondeo(ancho: int, alto: int, duracion: float = 5.0):
    salida = {"format": {"duration": str(duracion), "size": str(len(MP4))},
              "streams": [{"codec_type": "video", "codec_name": "h264", "width": ancho, "height": alto}]}
    return subprocess.CompletedProcess([], 0, stdout=json.dumps(salida).encode(), stderr=b"")


def test_sondaje_rechaza_resolucion_sobre_el_techo(monkeypatch):
    monkeypatch.setattr(modulo.subprocess, "run", lambda *a, **k: _sondeo(8192, 4320))
    with pytest.raises(ErrorVideoClip) as error:
        modulo.sondar_clip(MP4)
    assert error.value.codigo == "salida_invalida" and error.value.reintentable is False


def test_sondaje_usa_solo_archivo_local_y_el_demuxer_del_contenedor(monkeypatch):
    vistos: list[list[str]] = []

    def run(cmd, **kwargs):
        vistos.append(cmd)
        assert kwargs["shell"] is False and kwargs["timeout"] == modulo.FFMPEG_TIMEOUT_S
        assert set(kwargs["env"]) <= {"PATH", "LANG", "LC_ALL"}
        return _sondeo(1920, 1080)

    monkeypatch.setattr(modulo.subprocess, "run", run)
    assert modulo.sondar_clip(MP4)["duracion_s"] == 5.0
    cmd = vistos[0]
    assert cmd[cmd.index("-protocol_whitelist") + 1] == "file"
    assert cmd[cmd.index("-f") + 1] == "mov"


def test_remux_y_extraccion_con_entrada_endurecida(monkeypatch):
    vistos: list[list[str]] = []

    def run(cmd, **_kwargs):
        vistos.append(cmd)
        destino = cmd[-1]
        with open(destino, "wb") as fh:
            fh.write(b"\xff\xd8\xff" if destino.endswith(".jpg") else MP4)
        return subprocess.CompletedProcess(cmd, 0, stdout=b"", stderr=b"")

    monkeypatch.setattr(modulo.subprocess, "run", run)
    remux = modulo.remuxar_clip(MP4)
    modulo.extraer_fotogramas_clave(remux, 5.0)
    for cmd in vistos:
        assert "-nostdin" in cmd
        assert cmd[cmd.index("-protocol_whitelist") + 1] == "file"
        assert cmd[cmd.index("-f") + 1] == "mov"


def test_contenedor_desconocido_no_llega_a_ffmpeg(monkeypatch):
    monkeypatch.setattr(modulo.subprocess, "run", lambda *a, **k: pytest.fail("no debe ejecutar ffmpeg"))
    with pytest.raises(ErrorVideoClip):
        modulo.remuxar_clip(b"#EXTM3U\nfile:///etc/passwd\n")


def test_video_temporal_sondea_y_acota_fotogramas(monkeypatch):
    from qtpillo_worker.video_temporal import generador

    vistos: list[list[str]] = []

    def run(cmd, **_kwargs):
        vistos.append(cmd)
        if cmd[0] == "ffprobe":
            return _sondeo(1280, 720)
        return subprocess.CompletedProcess(cmd, 1, stdout=b"", stderr=b"")  # corta tras decodificar

    monkeypatch.setattr(modulo.subprocess, "run", run)
    monkeypatch.setattr(generador.subprocess, "run", run)
    with pytest.raises(generador.ErrorVideoTemporal):
        generador._transcodificar_ffmpeg(MP4, lambda _jpeg: {}, "ref")
    decodificacion = next(cmd for cmd in vistos if cmd[0] == "ffmpeg")
    assert decodificacion[decodificacion.index("-frames:v") + 1] == str(modulo.FOTOGRAMAS_MAXIMOS)
    assert decodificacion[decodificacion.index("-protocol_whitelist") + 1] == "file"


def test_video_temporal_rechaza_resolucion_enorme_sin_decodificar(monkeypatch):
    from qtpillo_worker.video_temporal import generador

    vistos: list[list[str]] = []

    def run(cmd, **_kwargs):
        vistos.append(cmd)
        return _sondeo(16000, 16000)

    monkeypatch.setattr(modulo.subprocess, "run", run)
    monkeypatch.setattr(generador.subprocess, "run", run)
    with pytest.raises(generador.ErrorVideoTemporal) as error:
        generador._transcodificar_ffmpeg(MP4, lambda _jpeg: {}, "ref")
    assert error.value.codigo == "salida_invalida"
    assert all(cmd[0] == "ffprobe" for cmd in vistos)
