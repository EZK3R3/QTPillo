"""A-01 — tope del cuerpo antes de leerlo: 413 `problema.v1` por `Content-Length` o cortando el stream, sin tocar Storage, base ni JWKS."""

from __future__ import annotations

import asyncio
import re
from collections.abc import Iterator
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

import dobles_api as da
import dobles_dominio as d
from qtpillo_api.composicion import crear_app_para_documentacion
from qtpillo_api.rutas.errores import DETALLES_FIJOS
from qtpillo_api.seguridad.cuerpo import MARGEN_MULTIPART, TOPE_CLIP, TOPE_JSON, TOPE_ORIGINAL, longitud_declarada, ruta_de, tope_para
from qtpillo_contratos import ReporteCreadoV1
from qtpillo_dominio.casos_uso.ingesta import TAMANO_MAXIMO_ORIGINAL
from qtpillo_dominio.casos_uso.ingesta_clip import TAMANO_MAXIMO_CLIP

RUTA_ORIGINALES = f"/v1/reportes/{d.REPORTE_ID}/originales"
RUTA_CLIP = f"/v1/reportes/{d.REPORTE_ID}/clip"
RUTA_REPORTES = "/v1/reportes"
RUTA_DECISIONES = f"/v1/reportes/{d.REPORTE_ID}/decisiones"
RUTA_ASISTENTE = "/v1/asistente/respuestas"
TRES_MIB = 3 * 1024 * 1024
CIEN_KIB = 100 * 1024
TROZO = 16 * 1024
LIMITE = "qtpillo-prueba-limite"
JSON = {"Content-Type": "application/json"}
MULTIPART = {"Content-Type": f"multipart/form-data; boundary={LIMITE}"}
PREAMBULO = (
    f"--{LIMITE}\r\nContent-Disposition: form-data; name=\"archivo\"; filename=\"foto.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n"
).encode("ascii")


def jpeg_de(tamano: int) -> bytes:
    return b"\xff\xd8\xff\xe0" + b"\x00" * (tamano - 4)


def json_grande(tamano: int) -> bytes:
    return b'{"descripcion": "' + b"a" * tamano + b'"}'


def trozos(datos: bytes, tamano: int = TROZO) -> Iterator[bytes]:
    for inicio in range(0, len(datos), tamano):
        yield datos[inicio : inicio + tamano]


def subir(cliente: TestClient, contenido: bytes, cabeceras: dict | None = None):  # noqa: ANN001
    headers = da.bearer(da.token()) if cabeceras is None else cabeceras
    return cliente.post(RUTA_ORIGINALES, files={"archivo": ("foto.jpg", contenido, "image/jpeg")}, data={"nombre": d.NOMBRE}, headers=headers)


def problema_413(respuesta, code: str) -> dict:  # noqa: ANN001
    assert respuesta.status_code == 413, respuesta.text
    assert respuesta.headers["content-type"].startswith("application/problem+json")
    cuerpo = respuesta.json()
    assert cuerpo["code"] == code and cuerpo["status"] == 413 and cuerpo["type"].endswith(f"/problemas/{code}")
    assert "aaaa" not in respuesta.text and "traceback" not in respuesta.text.lower()
    return cuerpo


def nada_invocado(mundo) -> None:  # noqa: ANN001
    assert mundo.almacen.llamadas == [] and mundo.repo.llamadas == [] and mundo.servicio.llamadas == []
    assert mundo.firmador_urls.llamadas == [] and mundo.calendario.llamadas == []


# ----------------------------------------------------------------------------- Content-Length por encima del tope


def test_413_en_originales_por_content_length_sin_storage_ni_base(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    respuesta = subir(cliente, jpeg_de(TRES_MIB))
    cuerpo = problema_413(respuesta, "original_demasiado_grande")
    assert int(respuesta.request.headers["content-length"]) > TOPE_ORIGINAL.maximo
    assert str(TAMANO_MAXIMO_ORIGINAL) in cuerpo["detail"]
    assert respuesta.headers.get("connection") == "close"
    nada_invocado(mundo)


def test_el_413_del_tope_se_decide_antes_de_autenticar_y_sin_consultar_el_jwks(cliente_contando_jwks: TestClient, jwks_contador, mundo) -> None:  # noqa: ANN001
    sin_token = cliente_contando_jwks.post(RUTA_ORIGINALES, files={"archivo": ("foto.jpg", jpeg_de(TRES_MIB), "image/jpeg")})
    problema_413(sin_token, "original_demasiado_grande")
    con_token = subir(cliente_contando_jwks, jpeg_de(TRES_MIB))
    problema_413(con_token, "original_demasiado_grande")
    assert jwks_contador.llamadas == 0
    nada_invocado(mundo)


@pytest.mark.parametrize("ruta", [RUTA_REPORTES, RUTA_DECISIONES, RUTA_ASISTENTE])
def test_413_json_de_100_kib_por_content_length(cliente: TestClient, mundo, ruta: str) -> None:  # noqa: ANN001
    respuesta = cliente.post(ruta, content=json_grande(CIEN_KIB), headers=da.bearer(da.token()) | JSON)
    cuerpo = problema_413(respuesta, "cuerpo_demasiado_grande")
    assert str(TOPE_JSON.maximo) in cuerpo["detail"]
    assert respuesta.headers.get("connection") == "close"
    nada_invocado(mundo)


def test_el_413_del_tope_lleva_cors_para_el_origen_permitido(cliente: TestClient) -> None:
    respuesta = cliente.post(RUTA_REPORTES, content=json_grande(CIEN_KIB), headers=da.bearer(da.token()) | JSON | {"Origin": da.ORIGEN_PERMITIDO})
    problema_413(respuesta, "cuerpo_demasiado_grande")
    assert respuesta.headers.get("access-control-allow-origin") == da.ORIGEN_PERMITIDO


# ----------------------------------------------------------------------------- sin Content-Length (chunked): tope sobre el stream


def test_413_chunked_sin_content_length_en_json_y_en_multipart(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    respuesta = cliente.post(RUTA_REPORTES, content=trozos(json_grande(CIEN_KIB)), headers=da.bearer(da.token()) | JSON)
    assert "content-length" not in respuesta.request.headers and respuesta.request.headers["transfer-encoding"] == "chunked"
    problema_413(respuesta, "cuerpo_demasiado_grande")

    multipart = PREAMBULO + jpeg_de(TRES_MIB) + f"\r\n--{LIMITE}--\r\n".encode("ascii")
    respuesta = cliente.post(RUTA_ORIGINALES, content=trozos(multipart), headers=da.bearer(da.token()) | MULTIPART)
    assert "content-length" not in respuesta.request.headers
    problema_413(respuesta, "original_demasiado_grande")
    nada_invocado(mundo)


def escenario(metodo: str, ruta: str, cabeceras: list[tuple[bytes, bytes]]) -> dict:
    return {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": metodo,
        "scheme": "http",
        "path": ruta,
        "raw_path": ruta.encode("ascii"),
        "root_path": "",
        "query_string": b"",
        "headers": [(b"host", b"testserver"), (b"transfer-encoding", b"chunked"), *cabeceras],
        "server": ("testserver", 80),
        "client": ("testclient", 50000),
    }


@pytest.mark.parametrize(
    ("ruta", "tipo", "primer_trozo", "tope"),
    [
        pytest.param(RUTA_REPORTES, b"application/json", b"a" * TROZO, TOPE_JSON, id="json"),
        pytest.param(RUTA_ORIGINALES, MULTIPART["Content-Type"].encode("ascii"), PREAMBULO + b"\x00" * (TROZO - len(PREAMBULO)), TOPE_ORIGINAL, id="multipart"),
    ],
)
def test_el_stream_se_corta_al_superar_el_tope_sin_consumir_el_resto(app, mundo, ruta: str, tipo: bytes, primer_trozo: bytes, tope) -> None:  # noqa: ANN001
    """Un cuerpo chunked sin fin: la app pide exactamente los trozos necesarios para superar el tope y responde 413."""
    entregados = 0
    enviados: list[dict] = []

    async def receive() -> dict:
        nonlocal entregados
        entregados += 1
        return {"type": "http.request", "body": primer_trozo if entregados == 1 else b"\x00" * TROZO, "more_body": True}

    async def send(mensaje: dict) -> None:
        enviados.append(mensaje)

    token = da.token().encode("ascii")
    asyncio.run(app(escenario("POST", ruta, [(b"content-type", tipo), (b"authorization", b"Bearer " + token)]), receive, send))
    inicio = next(m for m in enviados if m["type"] == "http.response.start")
    assert inicio["status"] == 413
    cabeceras = {k.decode(): v.decode() for k, v in inicio["headers"]}
    assert cabeceras["content-type"].startswith("application/problem+json") and cabeceras["connection"] == "close"
    cuerpo = b"".join(m.get("body", b"") for m in enviados if m["type"] == "http.response.body")
    assert f'"code":"{tope.code}"' in cuerpo.decode().replace(" ", "")
    assert entregados == tope.maximo // TROZO + 1
    nada_invocado(mundo)


# ----------------------------------------------------------------------------- dentro del tope: nada cambia


def test_los_cuerpos_dentro_del_tope_siguen_su_curso(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    respuesta = subir(cliente, jpeg_de(TAMANO_MAXIMO_ORIGINAL))
    assert respuesta.status_code == 201, respuesta.text
    assert TAMANO_MAXIMO_ORIGINAL < int(respuesta.request.headers["content-length"]) <= TOPE_ORIGINAL.maximo
    assert "connection" not in respuesta.headers
    assert mundo.almacen.llamadas[0][1] == d.RUTA and mundo.servicio.llamadas == ["registrar_constancia_original"]

    mundo.repo.reporte_creado = ReporteCreadoV1(reporte_id=str(d.REPORTE_ID), estado="recibido", recibido_en="2026-09-15T12:00:01+00:00")
    recibo = mundo.recibos.emitir(d.datos_recibo())
    respuesta = cliente.post(RUTA_REPORTES, json=d.cuerpo_ingesta(), headers=da.bearer(da.token()) | {"Qtpillo-Recibos": recibo})
    assert respuesta.status_code == 201, respuesta.text
    assert int(respuesta.request.headers["content-length"]) <= TOPE_JSON.maximo


def test_la_segunda_barrera_del_dominio_sigue_activa_entre_el_maximo_y_el_tope(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    respuesta = subir(cliente, jpeg_de(TAMANO_MAXIMO_ORIGINAL + 1))
    assert TAMANO_MAXIMO_ORIGINAL < int(respuesta.request.headers["content-length"]) <= TOPE_ORIGINAL.maximo
    problema_413(respuesta, "original_demasiado_grande")
    assert "connection" not in respuesta.headers, "la respondio el dominio tras leer el multipart, no el tope"
    assert mundo.almacen.llamadas == []


# ----------------------------------------------------------------------------- guardas de deriva


def test_tope_para_clasifica_las_rutas_del_openapi_y_los_post_declaran_el_413() -> None:
    documento = crear_app_para_documentacion().openapi()
    topes_por_operacion = {"recibirOriginal": TOPE_ORIGINAL, "recibirClip": TOPE_CLIP}
    for ruta, operaciones in documento["paths"].items():
        concreta = re.sub(r"\{[^}]+\}", str(uuid4()), ruta)
        for metodo, operacion in operaciones.items():
            esperado = topes_por_operacion.get(operacion["operationId"], TOPE_JSON)
            assert tope_para(metodo, concreta) is esperado, (metodo, ruta)
            if metodo == "post":
                assert "413" in operacion["responses"], (ruta, metodo)
                assert esperado.code in operacion["responses"]["413"]["description"]
    assert tope_para("GET", RUTA_ORIGINALES) is TOPE_JSON and tope_para("POST", RUTA_ORIGINALES + "/") is TOPE_ORIGINAL
    assert tope_para("GET", RUTA_CLIP) is TOPE_JSON and tope_para("POST", RUTA_CLIP + "/") is TOPE_CLIP
    assert TOPE_ORIGINAL.maximo == TAMANO_MAXIMO_ORIGINAL + MARGEN_MULTIPART == 1_589_248 and TOPE_JSON.maximo == 65_536
    assert TOPE_CLIP.maximo == TAMANO_MAXIMO_CLIP + MARGEN_MULTIPART and TOPE_CLIP.code == "clip_demasiado_grande"


def test_los_detalles_fijos_citan_los_topes_vigentes() -> None:
    assert str(TAMANO_MAXIMO_ORIGINAL) in DETALLES_FIJOS["original_demasiado_grande"]
    assert str(TAMANO_MAXIMO_CLIP) in DETALLES_FIJOS["clip_demasiado_grande"]
    assert str(TOPE_JSON.maximo) in DETALLES_FIJOS["cuerpo_demasiado_grande"]


def test_longitud_declarada_y_ruta_sin_root_path() -> None:
    assert longitud_declarada([(b"content-length", b"1024")]) == 1024
    assert longitud_declarada([(b"host", b"x"), (b"content-length", b" 7 ")]) == 7
    for valor in (b"abc", b"-5", b"1e3", b"", b"\xb2", b"10 20"):
        assert longitud_declarada([(b"content-length", valor)]) is None, valor
    assert longitud_declarada([(b"host", b"x")]) is None
    assert ruta_de({"path": "/api/v1/reportes", "root_path": "/api"}) == "/v1/reportes"
    assert ruta_de({"path": "/v1/reportes", "root_path": ""}) == "/v1/reportes"
    assert ruta_de({"path": "/apix/v1", "root_path": "/api"}) == "/apix/v1"
