"""DA-74 — `GET /v1/voz` y `POST /v1/voz/audio`: contrato, no-store, tope, cola acotada fuera del threadpool, límites
por costo, cliente desconectado y log sin texto."""

from __future__ import annotations

import asyncio
import io
import json
import logging
import threading
import time
import wave
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

import dobles_api as da
import dobles_dominio as d
import dobles_voz as dv
from qtpillo_contratos import ProblemaV1, VozEstadoV1
from qtpillo_api.composicion import crear_app, crear_app_desde_entorno
from qtpillo_api.configuracion import Configuracion
from qtpillo_api.seguridad.limites import COSTO_FIJO_VOZ, LimitadorVoz
from qtpillo_api.voz.cola import ColaVoz
from qtpillo_api.voz.motor import MotorVoz

ESTADO = "/v1/voz"
AUDIO = "/v1/voz/audio"
TEXTO = "Toma la foto en vivo, con la placa y la infraccion a la vista."


def solicitud(texto: str = TEXTO, velocidad: float = 1, **extra: object) -> dict[str, object]:
    return {"version": 1, "texto": texto, "velocidad": velocidad, **extra}


def ip(valor: str) -> dict[str, str]:
    return {"X-Forwarded-For": valor}


def crear(config, mundo, verificador_jwt, *, motor=None, limitador=None, cola=None):  # noqa: ANN001, ANN201
    return crear_app(config, mundo.adaptadores(), verificador_jwt=verificador_jwt, conocimiento_asistente=da.CONOCIMIENTO_MINIMO,
                     motor_voz=motor if motor is not None else dv.motor_listo(), limitador_voz=limitador, cola_voz=cola)


def app_voz(config, mundo, verificador_jwt, **extra: Any) -> TestClient:  # noqa: ANN001
    return TestClient(crear(config, mundo, verificador_jwt, **extra), raise_server_exceptions=False)


def problema(respuesta, estado: int, code: str) -> dict:  # noqa: ANN001
    assert respuesta.status_code == estado, respuesta.text
    assert respuesta.headers["content-type"] == "application/problem+json"
    cuerpo = respuesta.json()
    ProblemaV1.model_validate(cuerpo)
    assert cuerpo["code"] == code
    return cuerpo


def en_hilo(cliente: TestClient, resultados: list, *args: Any, **kwargs: Any) -> threading.Thread:
    hilo = threading.Thread(target=lambda: resultados.append(cliente.post(*args, **kwargs)))
    hilo.start()
    return hilo


# ----------------------------------------------------------------------------- GET /v1/voz


def test_estado_disponible_cumple_el_contrato_y_no_se_guarda(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    with app_voz(config, mundo, verificador_jwt) as cliente:
        respuesta = cliente.get(ESTADO)
    assert respuesta.status_code == 200 and respuesta.headers["cache-control"] == "no-store"
    cuerpo = respuesta.json()
    VozEstadoV1.model_validate(cuerpo)
    assert cuerpo == {"version": 1, "disponible": True, "voz": "es_ES-carlfm-x_low", "idioma": "es-ES",
                      "max_caracteres": 300, "velocidades": [0.75, 1, 1.25]}


def test_estado_sin_cargar_dice_no_disponible_y_el_nombre_de_la_voz(cliente: TestClient) -> None:
    cuerpo = cliente.get(ESTADO).json()
    assert cuerpo["disponible"] is False and cuerpo["voz"] == "es_ES-carlfm-x_low" and cuerpo["idioma"] == "es-ES"


def test_estado_publica_el_tope_configurado(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    with app_voz(config, mundo, verificador_jwt, motor=dv.motor_listo(max_caracteres=120)) as cliente:
        assert cliente.get(ESTADO).json()["max_caracteres"] == 120


# ----------------------------------------------------------------------------- POST /v1/voz/audio: 200


def test_audio_es_wav_no_store_con_content_length(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    with app_voz(config, mundo, verificador_jwt) as cliente:
        respuesta = cliente.post(AUDIO, json=solicitud(velocidad=0.75))
    assert respuesta.status_code == 200
    assert respuesta.headers["content-type"] == "audio/wav"
    assert respuesta.headers["cache-control"] == "no-store"
    assert int(respuesta.headers["content-length"]) == len(respuesta.content)
    with wave.open(io.BytesIO(respuesta.content), "rb") as entrada:
        assert (entrada.getnchannels(), entrada.getsampwidth(), entrada.getframerate()) == (1, 2, 16000)
        assert entrada.getnframes() > 0


def test_la_sintesis_corre_en_el_ejecutor_de_la_voz(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    sesion = dv.SesionFalsa()
    with app_voz(config, mundo, verificador_jwt, motor=dv.motor_listo(sesion)) as cliente:
        assert cliente.post(AUDIO, json=solicitud()).status_code == 200
    assert sesion.hilos and all(nombre.startswith("qtpillo-voz") for nombre in sesion.hilos)


def test_con_jwt_valido_tambien_responde(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    with app_voz(config, mundo, verificador_jwt) as cliente:
        assert cliente.post(AUDIO, json=solicitud(), headers=da.bearer(da.token())).status_code == 200
        assert cliente.post(AUDIO, json=solicitud(), headers=da.bearer("no.es.jwt")).status_code == 200


# ----------------------------------------------------------------------------- 422


@pytest.mark.parametrize(
    ("cuerpo", "ruta"),
    [
        (solicitud(texto=""), "$/texto"),
        (solicitud(texto="a" * 301), "$/texto"),
        (solicitud(texto="    "), "$/texto"),
        (solicitud(velocidad=2), "$/velocidad"),
        (solicitud(velocidad=0.5), "$/velocidad"),
        ({"texto": TEXTO, "velocidad": 1}, "$"),
        (solicitud(version=2), "$/version"),
        (solicitud(correo="persona@example.test"), "$"),
    ],
)
def test_422_por_contrato_sin_repetir_el_valor(config, mundo, verificador_jwt, cuerpo, ruta) -> None:  # noqa: ANN001
    with app_voz(config, mundo, verificador_jwt) as cliente:
        respuesta = cliente.post(AUDIO, json=cuerpo)
    datos = problema(respuesta, 422, "contrato_invalido")
    assert ruta in {e["ruta"] for e in datos.get("errores", [])}, datos
    assert "persona@example.test" not in respuesta.text and "aaaaaaaaaa" not in respuesta.text


def test_422_por_tope_de_caracteres_texto_sin_nada_pronunciable_y_lectura_larga(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    sesion = dv.SesionFalsa()
    motor = dv.motor_listo(sesion, max_caracteres=40, max_normalizados=30)
    with app_voz(config, mundo, verificador_jwt, motor=motor) as cliente:
        largo = cliente.post(AUDIO, json=solicitud(texto="Una frase de mas de cuarenta caracteres en total."))
        signos = cliente.post(AUDIO, json=solicitud(texto="¡¿...?!"))
        lectura = cliente.post(AUDIO, json=solicitud(texto="Treinta y cinco caracteres leidos."))
    assert problema(largo, 422, "contrato_invalido")["errores"] == [{"ruta": "$/texto", "mensaje": "no cumple 'maxLength'"}]
    assert problema(signos, 422, "contrato_invalido")["errores"] == [{"ruta": "$/texto", "mensaje": "sin_texto_pronunciable"}]
    assert problema(lectura, 422, "contrato_invalido")["errores"] == [{"ruta": "$/texto", "mensaje": "lectura_demasiado_larga"}]
    assert "cuarenta" not in largo.text and "Treinta" not in lectura.text and not sesion.entradas


def test_velocidad_1_0_en_json_se_admite(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    with app_voz(config, mundo, verificador_jwt) as cliente:
        respuesta = cliente.post(AUDIO, content=b'{"version":1,"texto":"Hola.","velocidad":1.0}',
                                 headers={"content-type": "application/json"})
    assert respuesta.status_code == 200


# ----------------------------------------------------------------------------- 503 y cola


def test_503_voz_no_disponible_antes_de_contar_el_limite(cliente: TestClient, app) -> None:  # noqa: ANN001
    respuesta = cliente.post(AUDIO, json=solicitud())
    datos = problema(respuesta, 503, "voz_no_disponible")
    assert "retry-after" not in respuesta.headers and datos["detail"].startswith("Usa la voz del dispositivo")
    assert app.state.limitador_voz.identidades == 0 and app.state.cola_voz.en_curso == 0


def test_cola_llena_es_503_al_instante_con_retry_after(config, mundo, verificador_jwt, caplog) -> None:  # noqa: ANN001
    bloqueo = threading.Event()
    sesion = dv.SesionFalsa(bloqueo=bloqueo)
    cola = ColaVoz(concurrencia=1, en_espera=0)
    resultados: list = []
    with caplog.at_level(logging.INFO), app_voz(config, mundo, verificador_jwt, motor=dv.motor_listo(sesion),
                                                cola=cola) as cliente:
        hilo = en_hilo(cliente, resultados, AUDIO, json=solicitud(), headers=ip("198.51.100.1"))
        assert sesion.en_curso.wait(5)
        inicio = time.monotonic()
        segunda = cliente.post(AUDIO, json=solicitud(), headers=ip("198.51.100.2"))
        demora = time.monotonic() - inicio
        bloqueo.set()
        hilo.join(10)
    problema(segunda, 503, "voz_ocupada")
    assert segunda.headers["retry-after"] == "2" and demora < 1
    assert resultados[0].status_code == 200 and cola.en_curso == 0
    assert "resultado=voz_ocupada causa=cola_llena" in caplog.text


def test_como_mucho_dos_lecturas_en_curso_por_identidad(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    bloqueo = threading.Event()
    sesion = dv.SesionFalsa(bloqueo=bloqueo)
    cola = ColaVoz(concurrencia=1, en_espera=8, en_curso_por_identidad=2, espera_segundos=30)
    resultados: list = []
    with app_voz(config, mundo, verificador_jwt, motor=dv.motor_listo(sesion), cola=cola) as cliente:
        hilos = [en_hilo(cliente, resultados, AUDIO, json=solicitud(), headers=ip("198.51.100.7")) for _ in range(2)]
        assert sesion.en_curso.wait(5)
        for _ in range(100):
            if cola.en_curso == 2:
                break
            time.sleep(0.01)
        tercera = cliente.post(AUDIO, json=solicitud(), headers=ip("198.51.100.7"))
        bloqueo.set()
        for hilo in hilos:
            hilo.join(10)
    problema(tercera, 503, "voz_ocupada")
    assert sorted(r.status_code for r in resultados) == [200, 200]


def test_turno_que_no_llega_en_la_espera_maxima_es_503_a_tiempo_y_sin_sintetizar(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    bloqueo = threading.Event()
    sesion = dv.SesionFalsa(bloqueo=bloqueo)
    cola = ColaVoz(concurrencia=1, en_espera=4, espera_segundos=0.3)
    resultados: list = []
    with app_voz(config, mundo, verificador_jwt, motor=dv.motor_listo(sesion), cola=cola) as cliente:
        hilo = en_hilo(cliente, resultados, AUDIO, json=solicitud(), headers=ip("198.51.100.1"))
        assert sesion.en_curso.wait(5)
        inicio = time.monotonic()
        segunda = cliente.post(AUDIO, json=solicitud(texto="Otra frase."), headers=ip("198.51.100.2"))
        demora = time.monotonic() - inicio
        seguia_bloqueada = not bloqueo.is_set()
        bloqueo.set()
        hilo.join(10)
    problema(segunda, 503, "voz_ocupada")
    assert segunda.headers["retry-after"] == "2" and seguia_bloqueada and demora < 1.0, demora
    assert resultados[0].status_code == 200
    assert len(sesion.entradas) == 1, "la lectura vencida no llega a la inferencia"
    assert cola.en_curso == 0


def test_el_ciclo_de_vida_abre_y_cierra_el_ejecutor_de_la_voz(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    app = crear(config, mundo, verificador_jwt)
    cola: ColaVoz = app.state.cola_voz
    with TestClient(app, raise_server_exceptions=False) as cliente:
        assert cola.abierta and cliente.post(AUDIO, json=solicitud()).status_code == 200
    assert not cola.abierta, "al apagar la app, el ejecutor se cierra"
    with TestClient(app, raise_server_exceptions=False) as cliente:
        assert cola.abierta and cliente.post(AUDIO, json=solicitud()).status_code == 200


def test_con_lecturas_en_espera_la_salud_responde_en_menos_de_200_ms(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    bloqueo = threading.Event()
    sesion = dv.SesionFalsa(bloqueo=bloqueo)
    cola = ColaVoz(concurrencia=1, en_espera=4, espera_segundos=30)
    resultados: list = []
    with app_voz(config, mundo, verificador_jwt, motor=dv.motor_listo(sesion), cola=cola) as cliente:
        hilos = [en_hilo(cliente, resultados, AUDIO, json=solicitud(), headers=ip(f"198.51.100.{i}")) for i in range(12)]
        assert sesion.en_curso.wait(5)
        for _ in range(200):
            if len(resultados) >= 7:
                break
            time.sleep(0.01)
        assert cola.en_curso == 5, "una sintetizando y cuatro esperando; el resto ya recibio 503"
        tiempos = []
        for _ in range(20):
            inicio = time.monotonic()
            assert cliente.get("/v1/salud").status_code == 200
            tiempos.append(time.monotonic() - inicio)
        bloqueo.set()
        for hilo in hilos:
            hilo.join(20)
    assert max(tiempos) < 0.2, tiempos
    codigos = sorted(r.status_code for r in resultados)
    assert codigos == [200] * 5 + [503] * 7


def test_si_el_cliente_ya_se_fue_no_se_sintetiza(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    sesion = dv.SesionFalsa()
    app = crear(config, mundo, verificador_jwt, motor=dv.motor_listo(sesion))
    cuerpo = json.dumps(solicitud()).encode()
    mensajes = [{"type": "http.request", "body": cuerpo, "more_body": False}, {"type": "http.disconnect"}]
    enviados: list[dict] = []

    async def recibir() -> dict:
        return mensajes.pop(0) if mensajes else {"type": "http.disconnect"}

    async def enviar(mensaje: dict) -> None:
        enviados.append(mensaje)

    alcance = {
        "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "POST", "scheme": "http",
        "path": AUDIO, "raw_path": AUDIO.encode(), "query_string": b"", "root_path": "",
        "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(cuerpo)).encode())],
        "client": ("198.51.100.30", 5000), "server": ("testserver", 80),
    }
    asyncio.run(app(alcance, recibir, enviar))
    assert enviados[0]["status"] == 499 and not sesion.entradas
    assert app.state.cola_voz.en_curso == 0


# ----------------------------------------------------------------------------- 429 por costo e identidad


def test_el_limite_cobra_los_caracteres_leidos_y_no_infiere_si_no_caben(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    sesion = dv.SesionFalsa()
    texto = "b" * 39 + "."  # 39 caracteres leidos
    limitador = LimitadorVoz(caracteres_por_ventana=100)
    with app_voz(config, mundo, verificador_jwt, motor=dv.motor_listo(sesion), limitador=limitador) as cliente:
        assert cliente.post(AUDIO, json=solicitud(texto=texto), headers=ip("198.51.100.40")).status_code == 200
        segunda = cliente.post(AUDIO, json=solicitud(texto=texto), headers=ip("198.51.100.40"))
        corta = cliente.post(AUDIO, json=solicitud(texto="Hola."), headers=ip("198.51.100.40"))
    problema(segunda, 429, "limite_voz")
    assert 1 <= int(segunda.headers["retry-after"]) <= 600
    assert corta.status_code == 200, "una lectura corta aun cabe: el limite pesa por costo, no por peticion"
    assert len(sesion.entradas) == 2
    assert limitador._por_identidad["ip:198.51.100.40"].suma == 39 + COSTO_FIJO_VOZ + 4 + COSTO_FIJO_VOZ


def test_sin_presupuesto_es_429_antes_de_hacer_cola_o_preparar(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    preparados: list[str] = []

    def preparar(texto: str, config: Any) -> list:
        preparados.append("x")
        return dv.preparar_falso(texto, config)

    motor = MotorVoz.con_sesion(dv.SesionFalsa(), dv.ConfigVozFalsa(), preparar, nombre=dv.NOMBRE_VOZ)
    limitador = LimitadorVoz(caracteres_por_ventana=59)
    with app_voz(config, mundo, verificador_jwt, motor=motor, limitador=limitador) as cliente:
        assert cliente.post(AUDIO, json=solicitud(texto="b" * 39 + "."), headers=ip("198.51.100.41")).status_code == 200
        agotado = cliente.post(AUDIO, json=solicitud(texto="Hola."), headers=ip("198.51.100.41"))
    problema(agotado, 429, "limite_voz")
    assert len(preparados) == 1


def test_429_global_por_minuto(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    limitador = LimitadorVoz(caracteres_por_minuto=2 * (len(TEXTO) - 1 + COSTO_FIJO_VOZ))
    with app_voz(config, mundo, verificador_jwt, limitador=limitador) as cliente:
        for direccion in ("203.0.113.1", "203.0.113.2"):
            assert cliente.post(AUDIO, json=solicitud(), headers=ip(direccion)).status_code == 200
        respuesta = cliente.post(AUDIO, json=solicitud(), headers=ip("203.0.113.3"))
    problema(respuesta, 429, "limite_voz")


def test_la_identidad_es_la_ultima_ip_del_x_forwarded_for(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    limitador = LimitadorVoz(caracteres_por_ventana=100)
    with app_voz(config, mundo, verificador_jwt, limitador=limitador) as cliente:
        assert cliente.post(AUDIO, json=solicitud(), headers=ip("1.1.1.1, 198.51.100.9")).status_code == 200
        falsa = cliente.post(AUDIO, json=solicitud(), headers=ip("2.2.2.2, 198.51.100.9"))
        otra = cliente.post(AUDIO, json=solicitud(), headers=ip("198.51.100.9, 198.51.100.10"))
    assert falsa.status_code == 429, "inventar la primera IP no evade el limite"
    assert otra.status_code == 200
    assert set(limitador._por_identidad) == {"ip:198.51.100.9", "ip:198.51.100.10"}


def test_con_jwt_la_identidad_es_el_sub(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    limitador = LimitadorVoz(caracteres_por_ventana=100)
    cabeceras = {**da.bearer(da.token()), **ip("198.51.100.20")}
    with app_voz(config, mundo, verificador_jwt, limitador=limitador) as cliente:
        assert cliente.post(AUDIO, json=solicitud(), headers=cabeceras).status_code == 200
        assert cliente.post(AUDIO, json=solicitud(), headers=cabeceras).status_code == 429
        sin_jwt = cliente.post(AUDIO, json=solicitud(), headers=ip("198.51.100.20"))
        anonimo = cliente.post(AUDIO, json=solicitud(), headers={**da.bearer(da.token(anonimo=True)), **ip("198.51.100.21")})
    assert sin_jwt.status_code == 200 and anonimo.status_code == 200
    assert set(limitador._por_identidad) == {f"sub:{d.UID}", "ip:198.51.100.20", "ip:198.51.100.21"}


# ----------------------------------------------------------------------------- log sin texto, IP ni JWT


def test_el_log_tiene_metricas_y_nunca_el_texto_la_ip_ni_el_jwt(config, mundo, verificador_jwt, caplog) -> None:  # noqa: ANN001
    marcador = "Frase privada ZETA-7731 de la pantalla."
    token = da.token()
    cabeceras = {**da.bearer(token), **ip("203.0.113.77")}
    with caplog.at_level(logging.INFO), app_voz(config, mundo, verificador_jwt,
                                                limitador=LimitadorVoz(caracteres_por_ventana=60)) as cliente:
        cliente.post(AUDIO, json=solicitud(texto=marcador), headers=cabeceras)
        cliente.post(AUDIO, json=solicitud(texto=marcador), headers=cabeceras)
    lineas = [r.getMessage() for r in caplog.records if r.getMessage().startswith("voz_audio")]
    assert len(lineas) == 2
    assert lineas[0].startswith(f"voz_audio caracteres={len(marcador)} normalizados=38 velocidad=1.0 frases=1 "
                                "duracion_audio_ms=")
    assert "espera_ms=" in lineas[0] and lineas[0].endswith("resultado=ok causa=None")
    assert lineas[1].endswith("resultado=limite_voz causa=None")
    for texto in ("ZETA-7731", "privada", "203.0.113.77", token, str(d.UID)):
        assert texto not in caplog.text


# ----------------------------------------------------------------------------- composición


def test_la_api_arranca_sin_modelo_y_la_voz_dice_no_disponible(tmp_path: Path, monkeypatch, caplog) -> None:  # noqa: ANN001
    for nombre, valor in {**da.ENTORNO_PRUEBA, "QTPILLO_VOZ_MODELO": str(tmp_path / "es_ES-carlfm-x_low.onnx")}.items():
        monkeypatch.setenv(nombre, valor)
    with caplog.at_level(logging.INFO, logger="qtpillo_api.voz"):
        app = crear_app_desde_entorno()
        try:
            app.state.carga_voz.join(10)
            with TestClient(app, raise_server_exceptions=False) as cliente:
                assert cliente.get("/v1/salud").status_code == 200
                assert cliente.get(ESTADO).json()["disponible"] is False
                problema(cliente.post(AUDIO, json=solicitud()), 503, "voz_no_disponible")
        finally:
            app.state.poda_asistente.set()
    assert app.state.motor_voz.estado == "sin_modelo" and "causa=sin_modelo" in caplog.text
    assert str(tmp_path) not in caplog.text


def test_con_la_voz_deshabilitada_no_se_carga(monkeypatch) -> None:  # noqa: ANN001
    for nombre, valor in {**da.ENTORNO_PRUEBA, "QTPILLO_VOZ_HABILITADA": "0"}.items():
        monkeypatch.setenv(nombre, valor)
    app = crear_app_desde_entorno()
    try:
        app.state.carga_voz.join(10)
        assert app.state.motor_voz.estado == "deshabilitada"
        with TestClient(app, raise_server_exceptions=False) as cliente:
            assert cliente.get(ESTADO).json()["disponible"] is False
    finally:
        app.state.poda_asistente.set()


def test_crear_app_toma_los_limites_de_la_configuracion(mundo, verificador_jwt) -> None:  # noqa: ANN001
    config = Configuracion.desde_entorno({**da.ENTORNO_PRUEBA, "QTPILLO_VOZ_CARACTERES_POR_VENTANA": "1000",
                                          "QTPILLO_VOZ_MAX_CARACTERES": "50", "QTPILLO_VOZ_EN_ESPERA": "0"})
    app = crear_app(config, mundo.adaptadores(), verificador_jwt=verificador_jwt)
    assert isinstance(app.state.motor_voz, MotorVoz) and app.state.motor_voz.max_caracteres == 50
    assert app.state.motor_voz.estado == "sin_cargar", "crear_app no carga el modelo"
    assert app.state.cola_voz._capacidad == 1 and app.state.cola_voz._ejecutor._max_workers == 1
    app.state.limitador_voz.admitir("ip:1", 1000)
    with pytest.raises(Exception, match="limite_voz"):
        app.state.limitador_voz.admitir("ip:1", 1)
