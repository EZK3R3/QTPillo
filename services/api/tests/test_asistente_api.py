"""`POST /v1/asistente/respuestas`: SSE válido evento a evento, cabeceras, audiencias, errores previos al stream y log."""

from __future__ import annotations

import json
import logging
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator

import dobles_api as da
import dobles_dominio as d
from qtpillo_api.composicion import crear_app
from qtpillo_api.seguridad.limites import LimitadorAsistente
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.puertos import FinMotor, LlamadaMotor, TextoMotor

RAIZ = Path(__file__).resolve().parents[3]
RUTA = "/v1/asistente/respuestas"
ESQUEMA_EVENTO = Draft202012Validator(
    json.loads((RAIZ / "packages/contracts/schemas/asistente_evento.v1.json").read_text(encoding="utf-8"))
)
TODAS = ["consultar_infracciones", "consultar_pico_y_placa", "verificar_expediente", "consultar_cifras_publicas"]
PREGUNTA = "¿Cómo reporto una infracción? Mi correo es ana@example.com y mi placa ABC123"


def consulta(texto: str = PREGUNTA, *, superficie: str = "portal", ruta: str = "/como-funciona", mensajes: list | None = None) -> dict:
    return {"mensajes": mensajes or [{"rol": "usuario", "texto": texto}],
            "contexto": {"superficie": superficie, "ruta": ruta, "herramientas": TODAS}}


def eventos_sse(respuesta) -> list[dict]:  # noqa: ANN001
    """Cada bloque del stream es exactamente `data: <json>`; el JSON cumple asistente_evento.v1."""
    assert respuesta.text.endswith("\n\n")
    eventos = []
    for bloque in respuesta.text.split("\n\n")[:-1]:
        assert bloque.startswith("data: ") and "\n" not in bloque, bloque
        evento = json.loads(bloque[len("data: "):])
        errores = [e.message for e in ESQUEMA_EVENTO.iter_errors(evento)]
        assert not errores, (evento, errores)
        eventos.append(evento)
    assert [e["tipo"] for e in eventos].count("fin") + [e["tipo"] for e in eventos].count("error") == 1
    assert eventos[-1]["tipo"] in {"fin", "error"}
    return eventos


def cabeceras_sse(respuesta) -> None:  # noqa: ANN001
    assert respuesta.status_code == 200
    assert respuesta.headers["content-type"] == "text/event-stream; charset=utf-8"
    assert respuesta.headers["cache-control"] == "no-store" and respuesta.headers["x-accel-buffering"] == "no"


def problema(respuesta, estado: int, code: str) -> dict:  # noqa: ANN001
    assert respuesta.status_code == estado, respuesta.text
    assert respuesta.headers["content-type"].startswith("application/problem+json")
    cuerpo = respuesta.json()
    assert cuerpo["code"] == code and cuerpo["status"] == estado
    return cuerpo


def fin() -> FinMotor:
    return FinMotor(modelo="innti-dev", motivo="stop", tokens_entrada=900, tokens_salida=30)


def app_con(config, mundo, verificador_jwt, **extra) -> TestClient:  # noqa: ANN001
    app = crear_app(config, mundo.adaptadores(), verificador_jwt=verificador_jwt, conocimiento_asistente=da.CONOCIMIENTO_MINIMO, **extra)
    return TestClient(app, raise_server_exceptions=False)


# ----------------------------------------------------------------------------- modo guía y motor


def test_sin_motor_responde_la_guia_en_sse_valido(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    respuesta = cliente.post(RUTA, json=consulta())
    cabeceras_sse(respuesta)
    eventos = eventos_sse(respuesta)
    assert eventos[0]["tipo"] == "texto" and eventos[0]["texto"].startswith("Te respondo con la guía de QTPillo")
    ultimo = eventos[-1]
    assert ultimo["motivo"] == "degradado" and ultimo["motor"]["degradado"] is True and ultimo["motor"]["modelo"] is None
    assert ultimo["motor"]["audiencia"] == "publico" and "guia.pasos" in [f["id"] for f in ultimo["fuentes"]]
    assert "ana@example.com" not in respuesta.text and "ABC123" not in respuesta.text
    assert mundo.repo.llamadas == [] and mundo.servicio.llamadas == []


def test_con_motor_transmite_texto_limpio_y_cierra_completo(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    mundo.motor_asistente = da.MotorGuionadoApi([[TextoMotor("Abre "), TextoMotor("[Reportar](/reportar) 🚗"), fin()]])
    with app_con(config, mundo, verificador_jwt) as cliente:
        eventos = eventos_sse(cliente.post(RUTA, json=consulta()))
    assert "".join(e["texto"] for e in eventos if e["tipo"] == "texto") == "Abre [Reportar](/reportar) "
    assert eventos[-1]["motivo"] == "completo" and eventos[-1]["enlaces"] == [{"ruta": "/reportar", "etiqueta": "Reportar una infracción"}]
    peticion = mundo.motor_asistente.peticiones[0]
    enviado = json.dumps([m.texto for m in peticion.mensajes], ensure_ascii=False)
    assert "ana@example.com" not in enviado and "ABC123" not in enviado and "[correo]" in enviado and "[PLACA]" in enviado


def test_herramientas_se_emiten_para_la_web(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    mundo.motor_asistente = da.MotorGuionadoApi([[LlamadaMotor("call_1", "consultar_pico_y_placa", '{"ciudad": "Cali", "digito": 7}'), fin()]])
    with app_con(config, mundo, verificador_jwt) as cliente:
        eventos = eventos_sse(cliente.post(RUTA, json=consulta("¿Pico y placa en Cali para el 7?")))
    assert eventos == [
        {"tipo": "herramientas", "llamadas": [{"id": "call_1", "nombre": "consultar_pico_y_placa", "argumentos": {"ciudad": "Cali", "digito": 7}}]},
        {"tipo": "fin", "motivo": "herramientas", "enlaces": [], "sugerencias": [], "fuentes": [],
         "motor": {"modelo": "innti-dev", "degradado": False, "audiencia": "publico", "prompt_version": eventos[-1]["motor"]["prompt_version"]}},
    ]


def test_corte_a_mitad_cierra_con_error_motor_interrumpido(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    mundo.motor_asistente = da.MotorGuionadoApi([[TextoMotor("Primero abre la app"), ErrorDominio("motor_interrumpido", "dependencia")]])
    limitador = LimitadorAsistente()
    with app_con(config, mundo, verificador_jwt, limitador_asistente=limitador) as cliente:
        eventos = eventos_sse(cliente.post(RUTA, json=consulta()))
    assert eventos[-1] == {"tipo": "error", "code": "motor_interrumpido", "detail": "La respuesta se cortó. Puedes intentarlo de nuevo."}
    assert limitador.en_curso == 0


def test_una_falla_inesperada_en_mitad_del_stream_cierra_con_error_interno(cliente: TestClient, monkeypatch) -> None:  # noqa: ANN001
    import qtpillo_api.rutas.asistente as ruta
    from qtpillo_contratos import AsistenteEventoV1

    def roto(turno, **_):  # noqa: ANN001, ANN202
        yield AsistenteEventoV1(tipo="texto", texto="Hola")
        raise RuntimeError("fallo con dato sensible ana@example.com")

    monkeypatch.setattr(ruta, "responder_asistente", roto)
    respuesta = cliente.post(RUTA, json=consulta())
    eventos = eventos_sse(respuesta)
    assert eventos[-1] == {"tipo": "error", "code": "error_interno"} and "sensible" not in respuesta.text


# ----------------------------------------------------------------------------- audiencias (AC-10.1)


def test_audiencia_publica_sin_token_con_token_invalido_o_anonimo(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    mundo.roles.roles[d.UID] = "validador"
    with app_con(config, mundo, verificador_jwt) as cliente:
        for cabeceras in ({}, {"Authorization": "Bearer no.es.jwt"}, da.bearer(da.token(clave=da.PEM_PRIVADA_AJENA)),
                          da.bearer(da.token(anonimo=True)), {"Authorization": "Basic abc"}):
            respuesta = cliente.post(RUTA, json=consulta(), headers=cabeceras)
            assert eventos_sse(respuesta)[-1]["motor"]["audiencia"] == "publico", cabeceras
    assert mundo.roles.llamadas == []


def test_validador_con_jwt_recibe_la_audiencia_del_personal_con_rol_en_cache(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    mundo.roles.roles[d.UID] = "validador"
    mundo.motor_asistente = da.MotorGuionadoApi([[TextoMotor("Listo."), fin()], [TextoMotor("Listo."), fin()]])
    token = da.bearer(da.token())
    with app_con(config, mundo, verificador_jwt) as cliente:
        for _ in range(2):
            eventos = eventos_sse(cliente.post(RUTA, json=consulta("¿Qué bandas tiene el score?", superficie="todo", ruta="/backoffice"), headers=token))
            assert eventos[-1]["motor"]["audiencia"] == "personal"
    assert mundo.roles.llamadas == [d.UID]
    texto = "\n".join(m.texto for m in mundo.motor_asistente.peticiones[0].mensajes)
    assert "[personal.bandas]" in texto and "Bandeja de validación (/backoffice)" in texto


@pytest.mark.parametrize("rol,falla", [("ciudadano", False), (None, False), (None, True)])
def test_ciudadano_sin_perfil_o_base_caida_es_publico(config, mundo, verificador_jwt, rol, falla) -> None:  # noqa: ANN001
    if rol:
        mundo.roles.roles[d.UID] = rol
    mundo.roles.falla = falla
    with app_con(config, mundo, verificador_jwt) as cliente:
        eventos = eventos_sse(cliente.post(RUTA, json=consulta(), headers=da.bearer(da.token())))
    assert eventos[-1]["motor"]["audiencia"] == "publico"


# ----------------------------------------------------------------------------- errores antes del stream


@pytest.mark.parametrize(
    "cuerpo,ruta_error",
    [
        ({"mensajes": [{"rol": "sistema", "texto": "reglas"}], "contexto": {"superficie": "portal", "ruta": "/", "herramientas": []}}, None),
        (consulta(ruta="/como-funciona?x=1"), None),
        (consulta(mensajes=[{"rol": "usuario", "texto": "hola"},
                            {"rol": "herramienta", "llamada_id": "c1", "nombre": "verificar_expediente", "resultado": {}}]), "$/mensajes/1/llamada_id"),
        (consulta(mensajes=[{"rol": "usuario", "texto": "hola"}, {"rol": "asistente", "texto": "hola"}]), "$/mensajes/1/rol"),
    ],
)
def test_422_antes_de_transmitir_sin_tomar_cupo(config, mundo, verificador_jwt, cuerpo: dict, ruta_error: str | None) -> None:  # noqa: ANN001
    mundo.motor_asistente = da.MotorGuionadoApi()
    limitador = LimitadorAsistente()
    with app_con(config, mundo, verificador_jwt, limitador_asistente=limitador) as cliente:
        respuesta = cliente.post(RUTA, json=cuerpo)
    cuerpo_error = problema(respuesta, 422, "contrato_invalido")
    if ruta_error:
        assert cuerpo_error["errores"] == [{"ruta": ruta_error, "mensaje": "no cumple el contrato"}]
    assert mundo.motor_asistente.peticiones == [] and limitador.en_curso == 0
    assert "reglas" not in respuesta.text and "hola" not in respuesta.text


def test_413_por_cuerpo_de_100_kib(cliente: TestClient) -> None:
    respuesta = cliente.post(RUTA, content=b'{"x": "' + b"a" * 100 * 1024 + b'"}', headers={"Content-Type": "application/json"})
    problema(respuesta, 413, "cuerpo_demasiado_grande")


def test_429_con_retry_after_y_limite_por_ip_real(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    limitador = LimitadorAsistente(mensajes_por_ventana=2)
    with app_con(config, mundo, verificador_jwt, limitador_asistente=limitador) as cliente:
        for falsa in ("1.1.1.1", "2.2.2.2"):
            assert cliente.post(RUTA, json=consulta(), headers={"X-Forwarded-For": f"{falsa}, 181.51.0.10"}).status_code == 200
        respuesta = cliente.post(RUTA, json=consulta(), headers={"X-Forwarded-For": "3.3.3.3, 181.51.0.10"})
        cuerpo = problema(respuesta, 429, "limite_asistente")
        assert int(respuesta.headers["retry-after"]) > 0 and cuerpo["detail"].startswith("Reintenta")
        assert cliente.post(RUTA, json=consulta(), headers={"X-Forwarded-For": "181.51.0.11"}).status_code == 200


def test_el_personal_se_limita_por_su_sub(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    mundo.roles.roles[d.UID] = "administrador"
    limitador = LimitadorAsistente(mensajes_por_ventana=1)
    with app_con(config, mundo, verificador_jwt, limitador_asistente=limitador) as cliente:
        assert cliente.post(RUTA, json=consulta(), headers=da.bearer(da.token()) | {"X-Forwarded-For": "10.0.0.1"}).status_code == 200
        segunda = cliente.post(RUTA, json=consulta(), headers=da.bearer(da.token()) | {"X-Forwarded-For": "10.0.0.2"})
        problema(segunda, 429, "limite_asistente")


def test_503_sin_cupo_y_el_cupo_se_libera_al_terminar(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    limitador = LimitadorAsistente(concurrencia=1)
    with app_con(config, mundo, verificador_jwt, limitador_asistente=limitador) as cliente:
        ocupado = limitador.tomar_cupo()
        respuesta = cliente.post(RUTA, json=consulta())
        problema(respuesta, 503, "asistente_ocupado")
        assert respuesta.headers["retry-after"] == "5"
        ocupado.liberar()
        cabeceras_sse(cliente.post(RUTA, json=consulta()))
    assert limitador.en_curso == 0


def test_cors_permite_el_origen_configurado_con_authorization(cliente: TestClient) -> None:
    respuesta = cliente.options(RUTA, headers={"Origin": da.ORIGEN_PERMITIDO, "Access-Control-Request-Method": "POST",
                                               "Access-Control-Request-Headers": "authorization,content-type"})
    assert respuesta.status_code == 200 and respuesta.headers["access-control-allow-origin"] == da.ORIGEN_PERMITIDO
    ajeno = cliente.options(RUTA, headers={"Origin": da.ORIGEN_AJENO, "Access-Control-Request-Method": "POST"})
    assert "access-control-allow-origin" not in ajeno.headers


# ----------------------------------------------------------------------------- log sin contenido (AC-17.1)


def test_una_linea_de_log_con_metricas_y_sin_contenido(config, mundo, verificador_jwt, caplog) -> None:  # noqa: ANN001
    mundo.roles.roles[d.UID] = "validador"
    respuesta_modelo = "RESPUESTA-DEL-MODELO-QUE-NO-SE-REGISTRA"
    mundo.motor_asistente = da.MotorGuionadoApi([[TextoMotor(respuesta_modelo), fin()]])
    token = da.token()
    with caplog.at_level(logging.DEBUG), app_con(config, mundo, verificador_jwt) as cliente:
        eventos_sse(cliente.post(RUTA, json=consulta(), headers=da.bearer(token)))
    lineas = [r.getMessage() for r in caplog.records if r.name.startswith("qtpillo")]
    resumen = [linea for linea in lineas if linea.startswith("asistente_respuesta ")]
    assert len(resumen) == 1
    assert "audiencia=personal" in resumen[0] and "motivo=completo" in resumen[0] and "tokens_entrada=900" in resumen[0]
    assert "degradado=False" in resumen[0] and "primer_texto_ms=" in resumen[0] and "cancelado=False" in resumen[0]
    assert "causa_motor=None" in resumen[0] and "marcado_retirado=False" in resumen[0]
    todo = "\n".join(r.getMessage() + str(r.args) for r in caplog.records)
    for secreto in ("ana@example.com", "ABC123", "Cómo reporto", respuesta_modelo, token, str(d.UID)):
        assert secreto not in todo, secreto


def test_dd_04_una_desconexion_cierra_el_generador_libera_el_cupo_y_registra_cancelado(caplog) -> None:  # noqa: ANN001
    from qtpillo_api.rutas.asistente import transmitir
    from qtpillo_contratos import AsistenteEventoV1
    from qtpillo_dominio.asistente import MetricasTurno

    cerrado: list[bool] = []

    def eventos():  # noqa: ANN202
        try:
            yield AsistenteEventoV1(tipo="texto", texto="Hola")
            yield AsistenteEventoV1(tipo="texto", texto="nunca se envía")
        finally:
            cerrado.append(True)

    liberados: list[bool] = []
    stream = transmitir(eventos(), lambda: liberados.append(True), MetricasTurno(), 0.0)
    with caplog.at_level(logging.INFO):
        assert next(stream) == b'data: {"tipo":"texto","texto":"Hola"}\n\n'
        stream.close()
    assert cerrado == [True] and liberados == [True]
    assert any("asistente_respuesta" in r.getMessage() and "cancelado=True" in r.getMessage() for r in caplog.records)



# ----------------------------------------------------------------------------- auditoría F4: A-04, A-07, A-08


def test_a04_con_el_cupo_diario_agotado_responde_la_guia_y_lo_registra(config, mundo, verificador_jwt, caplog) -> None:  # noqa: ANN001
    mundo.motor_asistente = da.MotorGuionadoApi([[TextoMotor("Con IA."), fin()]])
    limitador = LimitadorAsistente(diario=1)
    with caplog.at_level(logging.INFO), app_con(config, mundo, verificador_jwt, limitador_asistente=limitador) as cliente:
        primera = eventos_sse(cliente.post(RUTA, json=consulta()))
        segunda = eventos_sse(cliente.post(RUTA, json=consulta()))
    assert primera[-1]["motor"]["degradado"] is False and len(mundo.motor_asistente.peticiones) == 1
    assert segunda[-1]["motivo"] == "degradado" and segunda[-1]["motor"]["modelo"] is None
    assert any("causa=cupo_diario_agotado" in r.getMessage() for r in caplog.records)


def test_a04_sin_motor_el_cupo_diario_no_se_consume(cliente: TestClient, app) -> None:  # noqa: ANN001
    for _ in range(3):
        eventos_sse(cliente.post(RUTA, json=consulta()))
    assert app.state.limitador_asistente.consumir_diario()


def test_a07_un_resultado_anidado_en_exceso_es_422(cliente: TestClient) -> None:
    resultado: dict = {}
    nivel = resultado
    for _ in range(100):
        nivel["a"] = {}
        nivel = nivel["a"]
    llamada = {"id": "c1", "nombre": "consultar_cifras_publicas", "argumentos": {}}
    cuerpo = consulta(mensajes=[{"rol": "usuario", "texto": "¿Cuántos?"}, {"rol": "asistente", "texto": "", "llamadas": [llamada]},
                                {"rol": "herramienta", "llamada_id": "c1", "nombre": "consultar_cifras_publicas", "resultado": resultado}])
    problema_ = problema(cliente.post(RUTA, json=cuerpo), 422, "contrato_invalido")
    assert problema_["errores"] == [{"ruta": "$/mensajes/2/resultado", "mensaje": "no cumple el contrato"}]


def test_a08_la_cache_de_roles_olvida_los_sub_vencidos() -> None:
    from qtpillo_api.dependencias import CacheRoles

    reloj = {"t": 0.0}
    roles = da.RolesFalsos(roles={d.UID: "validador"})
    cache = CacheRoles(roles, ttl_segundos=300, reloj=lambda: reloj["t"])
    assert cache.rol(da.usuario()) == "validador" and len(cache) == 1
    reloj["t"] = 361.0
    cache.podar()
    assert len(cache) == 0
    assert cache.rol(da.usuario()) == "validador" and roles.llamadas == [d.UID, d.UID]



def test_una_llamada_invalida_queda_en_el_log_por_campo_y_tipo_sin_valores(config, mundo, verificador_jwt, caplog) -> None:  # noqa: ANN001
    mundo.motor_asistente = da.MotorGuionadoApi([
        [LlamadaMotor("c1", "consultar_pico_y_placa", '{"ciudad": "Ciudad ABC123", "placa": "[PLACA_1]"}'), fin()],
        [TextoMotor("Dime la ciudad, por favor."), fin()],
    ])
    with caplog.at_level(logging.INFO), app_con(config, mundo, verificador_jwt) as cliente:
        eventos_sse(cliente.post(RUTA, json=consulta("Mi placa es [PLACA_1], ¿tengo pico y placa?")))
    resumen = next(r.getMessage() for r in caplog.records if r.getMessage().startswith("asistente_respuesta "))
    assert "invalidas=consultar_pico_y_placa:ciudad.string_pattern_mismatch" in resumen
    assert "ABC123" not in resumen and "Ciudad" not in resumen
