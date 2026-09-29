"""DA-74 — `MotorVoz`: WAV PCM16 mono, pico a 0,95, silencios, velocidad, tope de lo preparado, carga y privacidad."""

from __future__ import annotations

import io
import logging
import os
import threading
import wave
from pathlib import Path
from typing import Any

import numpy as np
import pytest

import dobles_voz as dv
from qtpillo_api.voz.motor import (
    MOTIVO_LECTURA_LARGA,
    PICO_MAXIMO,
    SILENCIO_FINAL_SEGUNDOS,
    SILENCIO_INICIAL_SEGUNDOS,
    MotorVoz,
    TextoNoAdmitido,
    VozNoDisponible,
    a_pcm16,
    con_margenes,
    idioma_de,
    wav_pcm16,
)

PICO_PCM = round(PICO_MAXIMO * 32767)
SILENCIO = round(dv.SAMPLE_RATE * 0.12)
INICIAL = round(dv.SAMPLE_RATE * SILENCIO_INICIAL_SEGUNDOS)
FINAL = round(dv.SAMPLE_RATE * SILENCIO_FINAL_SEGUNDOS)


def leer_wav(datos: bytes) -> tuple[Any, np.ndarray]:
    with wave.open(io.BytesIO(datos), "rb") as entrada:
        return entrada.getparams(), np.frombuffer(entrada.readframes(entrada.getnframes()), dtype="<i2")


# ----------------------------------------------------------------------------- WAV y pico


def test_sintesis_es_wav_riff_pcm16_mono_al_sample_rate_del_modelo() -> None:
    sintesis = dv.motor_listo().sintetizar("Toma la foto en vivo.", 1)
    assert sintesis.wav[:4] == b"RIFF" and sintesis.wav[8:12] == b"WAVE" and sintesis.wav[12:16] == b"fmt "
    parametros, muestras = leer_wav(sintesis.wav)
    assert (parametros.nchannels, parametros.sampwidth, parametros.framerate) == (1, 2, 16000)
    assert parametros.comptype == "NONE" and muestras.size == parametros.nframes > 0
    assert sintesis.frases == 1 and sintesis.caracteres == len("Toma la foto en vivo.")
    assert sintesis.normalizados == len("Toma la foto en vivo")
    assert sintesis.duracion_audio_ms == round(muestras.size * 1000 / dv.SAMPLE_RATE)
    assert int.from_bytes(sintesis.wav[4:8], "little") == len(sintesis.wav) - 8


@pytest.mark.parametrize("amplitud", [3.0, 0.5, 0.1])
def test_el_pico_queda_en_0_95_sin_saturar(amplitud: float) -> None:
    _, muestras = leer_wav(dv.motor_listo(dv.SesionFalsa(amplitud=amplitud)).sintetizar("Hola.", 1).wav)
    assert int(np.max(np.abs(muestras))) == PICO_PCM
    assert not np.any(np.abs(muestras) >= 32767)


def test_un_audio_casi_mudo_no_se_amplifica_mas_de_95_veces_y_nan_es_silencio() -> None:
    muestras = a_pcm16(np.full(100, 0.001, dtype=np.float32))
    assert int(np.max(np.abs(muestras))) == round(0.001 * PICO_MAXIMO / 0.01 * 32767)
    raro = a_pcm16(np.array([np.nan, np.inf, -np.inf, 0.5], dtype=np.float32))
    assert raro.tolist() == [0, 0, 0, PICO_PCM]
    assert a_pcm16(np.zeros(0, dtype=np.float32)).size == 0


def test_wav_pcm16_escribe_la_cabecera_de_datos() -> None:
    datos = wav_pcm16(np.array([0, 1, -1, 32767], dtype="<i2"), 16000)
    parametros, muestras = leer_wav(datos)
    assert parametros.framerate == 16000 and muestras.tolist() == [0, 1, -1, 32767]


# ----------------------------------------------------------------------------- frases, silencios y velocidad


def test_las_frases_se_unen_con_120_ms_de_silencio() -> None:
    sesion = dv.SesionFalsa(muestras_por_id=100)
    sintesis = dv.motor_listo(sesion).sintetizar("Primera frase. Segunda.", 1)
    _, muestras = leer_wav(sintesis.wav)
    largo_1, largo_2 = (e["input"].shape[1] * 100 for e in sesion.entradas)
    assert sintesis.frases == 2 and muestras.size == INICIAL + largo_1 + SILENCIO + largo_2 + FINAL
    voz = muestras[INICIAL : muestras.size - FINAL]
    assert not np.any(voz[largo_1 : largo_1 + SILENCIO])
    assert np.any(voz[:largo_1]) and np.any(voz[largo_1 + SILENCIO :])


def test_cada_wav_lleva_100_ms_de_silencio_al_inicio_y_250_ms_al_final() -> None:
    sesion = dv.SesionFalsa(muestras_por_id=100)
    sintesis = dv.motor_listo(sesion).sintetizar("Tu reporte.", 1)
    _, muestras = leer_wav(sintesis.wav)
    voz = sesion.entradas[-1]["input"].shape[1] * 100
    assert (SILENCIO_INICIAL_SEGUNDOS, SILENCIO_FINAL_SEGUNDOS) == (0.10, 0.25)
    assert (INICIAL, FINAL) == (1600, 4000)
    assert muestras.size == INICIAL + voz + FINAL
    assert not np.any(muestras[:INICIAL]) and not np.any(muestras[-FINAL:])
    assert muestras[INICIAL] == 0 and np.any(muestras[INICIAL : INICIAL + 10]), "la voz empieza justo tras el margen"
    assert np.any(muestras[INICIAL + voz - 10 : INICIAL + voz])
    assert sintesis.duracion_audio_ms == round(muestras.size * 1000 / dv.SAMPLE_RATE) == round(voz / 16) + 350


def test_los_margenes_no_cambian_el_escalado_del_pico() -> None:
    _, muestras = leer_wav(dv.motor_listo(dv.SesionFalsa(amplitud=3.0)).sintetizar("Hola.", 1).wav)
    voz = muestras[INICIAL : muestras.size - FINAL]
    assert int(np.max(np.abs(voz))) == PICO_PCM
    assert con_margenes(np.array([5, -5], dtype="<i2"), 20).tolist() == [0, 0, 5, -5, 0, 0, 0, 0, 0]


@pytest.mark.parametrize(("velocidad", "length_scale"), [(0.75, 1 / 0.75), (1, 1.0), (1.25, 0.8)])
def test_la_velocidad_divide_el_length_scale_del_modelo(velocidad: float, length_scale: float) -> None:
    sesion = dv.SesionFalsa()
    dv.motor_listo(sesion).sintetizar("Una frase corta.", velocidad)
    entradas = sesion.entradas[-1]
    assert entradas["scales"].dtype == np.float32
    assert entradas["scales"].tolist() == pytest.approx([0.667, length_scale, 0.8], rel=1e-6)
    assert entradas["input"].dtype == np.int64 and entradas["input"].shape == (1, 9)
    assert entradas["input_lengths"].dtype == np.int64 and entradas["input_lengths"].tolist() == [9]


def test_mas_lento_es_mas_largo() -> None:
    lento = dv.motor_listo().sintetizar("Una frase.", 0.75).duracion_audio_ms
    rapido = dv.motor_listo().sintetizar("Una frase.", 1.25).duracion_audio_ms
    assert lento > rapido


# ----------------------------------------------------------------------------- texto no admitido y tope de lo preparado


def test_limite_duro_de_caracteres_texto_vacio_y_velocidad_fuera_del_enum() -> None:
    motor = dv.motor_listo(max_caracteres=10)
    with pytest.raises(TextoNoAdmitido) as exc:
        motor.sintetizar("x" * 11, 1)
    assert (exc.value.ruta, exc.value.motivo) == ("$/texto", "no cumple 'maxLength'")
    motor.sintetizar("x" * 10, 1)
    with pytest.raises(TextoNoAdmitido) as exc:
        motor.sintetizar("   ", 1)
    assert exc.value.ruta == "$/texto"
    with pytest.raises(TextoNoAdmitido) as exc:
        motor.sintetizar("¡¿...?!", 1)
    assert exc.value.motivo == "sin_texto_pronunciable"
    with pytest.raises(TextoNoAdmitido) as exc:
        motor.sintetizar("Hola.", 2)
    assert exc.value.ruta == "$/velocidad"


def test_lo_preparado_tiene_tope_de_caracteres_normalizados_antes_de_inferir() -> None:
    sesion = dv.SesionFalsa()
    motor = dv.motor_listo(sesion, max_normalizados=40)
    motor.sintetizar("a" * 40, 1)
    antes = len(sesion.entradas)
    with pytest.raises(TextoNoAdmitido) as exc:
        motor.sintetizar("a" * 41, 1)
    assert (exc.value.ruta, exc.value.motivo) == ("$/texto", MOTIVO_LECTURA_LARGA)
    assert len(sesion.entradas) == antes, "el tope se aplica sin llegar a la inferencia"


def test_lo_preparado_tiene_tope_de_frases() -> None:
    motor = dv.motor_listo(max_frases=3)
    assert motor.sintetizar("Uno. Dos. Tres.", 1).frases == 3
    with pytest.raises(TextoNoAdmitido) as exc:
        motor.sintetizar("Uno. Dos. Tres. Cuatro.", 1)
    assert exc.value.motivo == MOTIVO_LECTURA_LARGA


def test_una_normalizacion_que_multiplica_el_texto_se_corta_por_el_tope() -> None:
    def expandir(texto: str, config: Any) -> list[dv.FraseFalsa]:
        # «%» se lee «por ciento»: 300 signos se vuelven miles de caracteres y varias frases
        return [dv.FraseFalsa("por ciento " * 27, "f", (1,) * 600) for _ in range(12)]

    sesion = dv.SesionFalsa()
    motor = MotorVoz.con_sesion(sesion, dv.ConfigVozFalsa(), expandir)
    with pytest.raises(TextoNoAdmitido) as exc:
        motor.sintetizar("%" * 300, 1)
    assert exc.value.motivo == MOTIVO_LECTURA_LARGA and not sesion.entradas


def test_los_errores_no_llevan_el_texto() -> None:
    motor = dv.motor_listo(max_caracteres=30, max_normalizados=10)
    for texto in ("dato-privado-muy-largo-123-y-mas", "!!!", "dato privado largo"):
        with pytest.raises(TextoNoAdmitido) as exc:
            motor.sintetizar(texto, 1)
        assert texto not in str(exc.value) and texto not in repr(exc.value)


def test_un_fallo_de_la_preparacion_es_422_sin_el_mensaje_ni_el_valor(caplog: pytest.LogCaptureFixture) -> None:
    def romper(texto: str, config: Any) -> list:
        raise ValueError(f"no pude leer {texto}")

    sesion = dv.SesionFalsa()
    motor = MotorVoz.con_sesion(sesion, dv.ConfigVozFalsa(), romper)
    with caplog.at_level(logging.DEBUG), pytest.raises(TextoNoAdmitido) as exc:
        motor.preparar("dato privado ZETA-99", 1)
    assert (exc.value.ruta, exc.value.motivo) == ("$/texto", "sin_texto_pronunciable")
    assert exc.value.__cause__ is None and exc.value.__suppress_context__
    assert "voz preparar_fallido tipo=ValueError" in caplog.text
    assert "ZETA-99" not in caplog.text and "no pude leer" not in caplog.text and not sesion.entradas


def test_el_motor_nunca_recorta_lo_preparado() -> None:
    def muchas(texto: str, config: Any) -> list[dv.FraseFalsa]:
        return [dv.FraseFalsa(f"frase {i}", "f", (1, 2, 3)) for i in range(7)]

    sesion = dv.SesionFalsa()
    motor = MotorVoz.con_sesion(sesion, dv.ConfigVozFalsa(), muchas, max_frases=6)
    with pytest.raises(TextoNoAdmitido) as exc:
        motor.sintetizar("Siete frases.", 1)
    assert exc.value.motivo == MOTIVO_LECTURA_LARGA and not sesion.entradas
    motor = MotorVoz.con_sesion(sesion, dv.ConfigVozFalsa(), muchas, max_frases=7)
    assert motor.sintetizar("Siete frases.", 1).frases == 7 and len(sesion.entradas) == 7, "todas se sintetizan"


def test_preparar_y_generar_por_separado() -> None:
    motor = dv.motor_listo()
    lectura = motor.preparar("Una frase. Otra.", 1.25)
    assert (lectura.caracteres, lectura.normalizados, len(lectura.frases), lectura.velocidad) == (16, 13, 2, 1.25)
    assert motor.generar(lectura).frases == 2


def test_un_fallo_de_inferencia_no_deja_estado() -> None:
    sesion = dv.SesionFalsa(fallar=True)
    motor = dv.motor_listo(sesion)
    with pytest.raises(RuntimeError):
        motor.sintetizar("Hola.", 1)
    sesion.fallar = False
    assert motor.sintetizar("Hola.", 1).frases == 1


def test_el_idioma_sale_del_nombre_de_la_voz() -> None:
    assert idioma_de("es_ES-carlfm-x_low") == "es-ES"
    assert idioma_de("es_MX-otra-medium") == "es-MX"
    assert idioma_de("voz") == "es"
    assert dv.motor_listo().idioma == "es-ES"


# ----------------------------------------------------------------------------- carga y disponibilidad


def archivos_modelo(carpeta: Path) -> Path:
    modelo = carpeta / "es_ES-carlfm-x_low.onnx"
    modelo.write_bytes(b"onnx")
    (carpeta / "es_ES-carlfm-x_low.onnx.json").write_text("{}", encoding="utf-8")
    return modelo


def test_sin_cargar_no_esta_disponible() -> None:
    motor = MotorVoz(modelo=Path("no-existe.onnx"))
    assert motor.estado == "sin_cargar" and not motor.disponible
    with pytest.raises(VozNoDisponible):
        motor.sintetizar("Hola.", 1)


def test_deshabilitada_no_carga_nada(caplog: pytest.LogCaptureFixture) -> None:
    llamadas: list[object] = []
    motor = MotorVoz(modelo=Path("x.onnx"), habilitada=False, crear_sesion=lambda *a: llamadas.append(a))
    with caplog.at_level(logging.INFO, logger="qtpillo_api.voz"):
        assert motor.cargar() is False
    assert motor.estado == "deshabilitada" and not llamadas and "voz deshabilitada" in caplog.text


def test_sin_modelo_en_disco_queda_no_disponible_con_una_linea_sin_ruta(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    motor = MotorVoz(modelo=tmp_path / "privado" / "es_ES-carlfm-x_low.onnx")
    with caplog.at_level(logging.INFO, logger="qtpillo_api.voz"):
        assert motor.cargar() is False
    assert motor.estado == "sin_modelo" and not motor.disponible
    assert len([r for r in caplog.records if r.name == "qtpillo_api.voz"]) == 1 and "causa=sin_modelo" in caplog.text
    assert "voz=es_ES-carlfm-x_low" in caplog.text
    assert str(tmp_path) not in caplog.text and "privado" not in caplog.text


def test_modelo_sin_su_json_es_sin_modelo(tmp_path: Path) -> None:
    modelo = archivos_modelo(tmp_path)
    (tmp_path / "es_ES-carlfm-x_low.onnx.json").unlink()
    assert MotorVoz(modelo=modelo).cargar() is False


def test_carga_con_sesion_inyectada_calienta_y_queda_lista(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    sesion = dv.SesionFalsa()
    abiertos: list[tuple[str, int]] = []

    def crear(modelo: Path, hilos: int) -> dv.SesionFalsa:
        abiertos.append((modelo.name, hilos))
        return sesion

    motor = MotorVoz(modelo=archivos_modelo(tmp_path), hilos=1, crear_sesion=crear,
                     cargar_config=lambda ruta: dv.ConfigVozFalsa(), preparar=dv.preparar_falso)
    with caplog.at_level(logging.INFO, logger="qtpillo_api.voz"):
        assert motor.cargar() is True
    assert motor.disponible and abiertos == [("es_ES-carlfm-x_low.onnx", 1)] and len(sesion.entradas) == 1
    assert "voz lista voz=es_ES-carlfm-x_low sample_rate=16000 hilos=1" in caplog.text and str(tmp_path) not in caplog.text
    assert motor.cargar() is True and len(abiertos) == 1, "la carga es una sola vez"
    assert motor.sintetizar("Hola.", 1).frases == 1


def test_un_error_de_carga_deja_la_voz_no_disponible_sin_lanzar(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    def crear(modelo: Path, hilos: int) -> dv.SesionFalsa:
        raise RuntimeError(f"no se pudo abrir {modelo}")

    motor = MotorVoz(modelo=archivos_modelo(tmp_path), crear_sesion=crear,
                     cargar_config=lambda ruta: dv.ConfigVozFalsa(), preparar=dv.preparar_falso)
    with caplog.at_level(logging.INFO, logger="qtpillo_api.voz"):
        assert motor.cargar() is False
    assert motor.estado == "error" and "causa=error_carga" in caplog.text and "tipo=RuntimeError" in caplog.text
    assert str(tmp_path) not in caplog.text


def test_la_carga_en_segundo_plano_no_bloquea(tmp_path: Path) -> None:
    permiso = threading.Event()

    def crear(modelo: Path, hilos: int) -> dv.SesionFalsa:
        permiso.wait(5)
        return dv.SesionFalsa()

    motor = MotorVoz(modelo=archivos_modelo(tmp_path), crear_sesion=crear,
                     cargar_config=lambda ruta: dv.ConfigVozFalsa(), preparar=dv.preparar_falso)
    hilo = motor.cargar_en_segundo_plano()
    assert hilo.daemon and motor.estado in {"cargando", "sin_cargar"}
    assert not motor.disponible
    permiso.set()
    hilo.join(5)
    assert motor.disponible


# ----------------------------------------------------------------------------- modelo real (opcional, fuera de CI)


@pytest.mark.integracion
def test_modelo_real_sintetiza_una_frase_del_producto() -> None:
    ruta = os.environ.get("QTPILLO_VOZ_MODELO", "")
    if not ruta or not Path(ruta).is_file():
        pytest.skip("QTPILLO_VOZ_MODELO no apunta a un modelo en disco (descargar_voz.py)")
    motor = MotorVoz(modelo=Path(ruta), hilos=2)
    assert motor.cargar(), "el modelo real no cargo (revisar el log qtpillo_api.voz)"
    sintesis = motor.sintetizar("Tu reporte quedó recibido con el número QTP-2026-000123.", 1)
    parametros, muestras = leer_wav(sintesis.wav)
    inicial = round(parametros.framerate * SILENCIO_INICIAL_SEGUNDOS)
    final = round(parametros.framerate * SILENCIO_FINAL_SEGUNDOS)
    assert parametros.framerate == 16000 and sintesis.duracion_audio_ms > 1000
    assert int(np.max(np.abs(muestras))) == PICO_PCM
    assert not np.any(muestras[:inicial]) and not np.any(muestras[-final:])
    for multiplicador in ("1% " * 100, "12345678901 " * 25, "ABC123 " * 42):
        with pytest.raises(TextoNoAdmitido) as exc:
            motor.sintetizar(multiplicador, 1)
        assert exc.value.motivo == MOTIVO_LECTURA_LARGA
