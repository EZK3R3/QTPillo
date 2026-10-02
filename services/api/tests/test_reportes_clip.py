"""CA-ingesta-clip-video — `POST /v1/reportes/{id}/clip` y `POST /v1/reportes` con clip.

Cubre: 201/200/400/403/409/413/415/422/502 del recibo de clip, la ingesta write-first con
cabecera `Qtpillo-Recibo-Clip`, la idempotencia verificada por material (200 con ya_recibido)
y la cuota de originales compartida con las fotos (429 `limite_originales` por sesión y por IP
en la ruta real, sin registrar la carga rechazada).
"""

from __future__ import annotations

from uuid import UUID

import pytest
from fastapi.testclient import TestClient

import dobles_api as da
import dobles_dominio as d
from qtpillo_contratos import ReciboClipOriginalV1, ReporteCreadoV1
from qtpillo_dominio.casos_uso.ingesta_clip import TAMANO_MAXIMO_CLIP
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_api.composicion import crear_app
from qtpillo_api.configuracion import Configuracion

RUTA_CLIP = f"/v1/reportes/{d.REPORTE_ID}/clip"
RUTA_INGESTA = "/v1/reportes"


def config_con(**variables: str) -> Configuracion:
    return Configuracion.desde_entorno({**da.ENTORNO_PRUEBA, **variables})


def componer(config: Configuracion, mundo, verificador_jwt) -> TestClient:  # noqa: ANN001
    app = crear_app(config, mundo.adaptadores(), verificador_jwt=verificador_jwt,
                    conocimiento_asistente=da.CONOCIMIENTO_MINIMO)
    return TestClient(app, raise_server_exceptions=False)



def subir_clip(  # noqa: ANN001
    cliente: TestClient,
    contenido: bytes = d.MP4,
    mime: str = "video/mp4",
    nombre: str | None = d.NOMBRE_CLIP,
    duracion_s: float = 5.0,
    cabeceras=None,
):
    datos = {"duracion_s": str(duracion_s)}
    if nombre is not None:
        datos["nombre"] = nombre
    return cliente.post(RUTA_CLIP, files={"archivo": ("clip.mp4", contenido, mime)}, data=datos, headers=cabeceras or da.bearer(da.token()))


def preparar_reporte(mundo, *, creado: bool = True, reporte: ReporteCreadoV1 | Exception | None = None) -> None:  # noqa: ANN001
    if isinstance(reporte, Exception):
        mundo.repo.reporte_clip = reporte
    else:
        mundo.repo.reporte_clip = (reporte or ReporteCreadoV1(reporte_id=str(d.REPORTE_ID), estado="recibido", recibido_en="2026-09-15T12:00:01+00:00"), creado)


def enviar_clip(  # noqa: ANN001
    cliente: TestClient,
    cuerpo: dict,
    recibo_clip: str | None,
    recibos: str | None,
    cabeceras: dict | None = None,
):
    headers = dict(cabeceras or da.bearer(da.token()))
    if recibo_clip is not None:
        headers["Qtpillo-Recibo-Clip"] = recibo_clip
    if recibos is not None:
        headers["Qtpillo-Recibos"] = recibos
    return cliente.post(RUTA_INGESTA, json=cuerpo, headers=headers)


# --------------------------------------------------------------------- POST /reportes/{id}/clip


def test_clip_201_con_recibo_valido_y_constancia(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    respuesta = subir_clip(cliente)
    assert respuesta.status_code == 201, respuesta.text
    recibo = ReciboClipOriginalV1.model_validate(respuesta.json())
    assert recibo.ruta_storage == d.RUTA_CLIP and recibo.sha256_servidor == d.sha256_hex(d.MP4)
    assert recibo.tamano_bytes == len(d.MP4) and recibo.mime == "video/mp4"
    assert mundo.almacen.llamadas[0][1] == d.RUTA_CLIP and mundo.almacen.llamadas[0][2] == d.MP4
    assert mundo.servicio.llamadas == ["registrar_constancia_clip"]


def test_clip_200_cuando_el_mismo_contenido_ya_fue_subido(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.almacen.resultado = "existente"
    mundo.servicio.constancias_clip[(d.UID, d.sha256_hex(d.RUTA_CLIP.encode()))] = d.sha256_hex(d.MP4)
    respuesta = subir_clip(cliente)
    assert respuesta.status_code == 200, respuesta.text
    assert "api.recibo_clip_reemitido" in mundo.servicio.acciones()


def test_clip_409_cuando_existe_otro_contenido(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.almacen.resultado = "existente"
    mundo.servicio.constancias_clip[(d.UID, d.sha256_hex(d.RUTA_CLIP.encode()))] = "ff" * 32
    respuesta = subir_clip(cliente)
    assert respuesta.status_code == 409 and respuesta.json()["code"] == "original_ya_subido"


def test_clip_413_por_tamano(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    respuesta = subir_clip(cliente, contenido=d.MP4 + b"\x00" * (TAMANO_MAXIMO_CLIP + 1 - len(d.MP4)))
    assert respuesta.status_code == 413
    cuerpo = respuesta.json()
    assert cuerpo["code"] == "clip_demasiado_grande" and "33554432" in cuerpo["detail"]
    assert mundo.almacen.llamadas == []


def test_clip_415_por_mime_falso_o_incoherente(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    assert subir_clip(cliente, contenido=b"no es un video" * 8).status_code == 415
    assert subir_clip(cliente, contenido=d.WEBM, mime="video/mp4").status_code == 415
    assert subir_clip(cliente, contenido=d.MP4, mime="video/mp4", nombre=d.NOMBRE_CLIP[:-3] + "webm").status_code == 415
    assert mundo.almacen.llamadas == []


def test_clip_400_por_nombre_fuera_de_patron_o_archivo_vacio(cliente: TestClient) -> None:
    respuesta = subir_clip(cliente, nombre="../../otra/ruta.mp4")
    assert respuesta.status_code == 400
    assert respuesta.json()["code"] == "contrato_invalido" and respuesta.json()["errores"] == [{"ruta": "$/nombre", "mensaje": "no cumple el contrato"}]
    respuesta = subir_clip(cliente, contenido=b"")
    assert respuesta.status_code == 400 and respuesta.json()["errores"][0]["ruta"] == "$/archivo"


def test_clip_422_por_duracion_fuera_de_rango(cliente: TestClient) -> None:
    respuesta = subir_clip(cliente, duracion_s=24)
    assert respuesta.status_code == 422 and respuesta.json()["code"] == "clip_duracion_invalida"


def test_clip_422_sin_la_parte_archivo(cliente: TestClient) -> None:
    respuesta = cliente.post(RUTA_CLIP, data={"duracion_s": "5"}, headers=da.bearer(da.token()))
    assert respuesta.status_code == 422 and respuesta.json()["code"] == "contrato_invalido"


def test_clip_403_ruta_ajena_desde_storage(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.almacen.fallo = ErrorDominio("ruta_ajena", "prohibido")
    respuesta = subir_clip(cliente)
    assert respuesta.status_code == 403 and respuesta.json()["code"] == "ruta_ajena"


def test_clip_502_cuando_storage_o_la_constancia_fallan(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.almacen.fallo = RuntimeError("socket cerrado con-detalle-interno")
    respuesta = subir_clip(cliente)
    assert respuesta.status_code == 502 and respuesta.json()["code"] == "storage_no_disponible"
    assert "detalle-interno" not in respuesta.text
    mundo.almacen.fallo = None
    mundo.servicio.fallo_constancia_clip = RuntimeError("base caida")
    respuesta = subir_clip(cliente)
    assert respuesta.status_code == 502 and respuesta.json()["code"] == "auditoria_no_disponible"


def test_clip_401_sin_jwt(cliente: TestClient) -> None:
    respuesta = cliente.post(RUTA_CLIP, files={"archivo": ("clip.mp4", d.MP4, "video/mp4")}, data={"duracion_s": "5"})
    assert respuesta.status_code == 401 and respuesta.json()["code"] == "token_invalido"


# ------------------------------------------------- cuota de originales compartida (misma que fotos)


def test_clip_429_por_sesion_sin_tocar_storage(mundo, verificador_jwt) -> None:  # noqa: ANN001
    config = config_con(QTPILLO_API_ORIGINALES_POR_HORA="2")
    with componer(config, mundo, verificador_jwt) as cliente:
        assert [subir_clip(cliente).status_code for _ in range(2)] == [201, 201]
        tercera = subir_clip(cliente)
    assert tercera.status_code == 429
    assert tercera.json()["code"] == "limite_originales"
    assert 3000 <= int(tercera.headers["retry-after"]) <= 3600
    assert len(mundo.almacen.llamadas) == 2


def test_clip_429_por_direccion_aunque_cambie_la_sesion(mundo, verificador_jwt) -> None:  # noqa: ANN001
    config = config_con(QTPILLO_API_ORIGINALES_POR_HORA_IP="3")
    xff = {"X-Forwarded-For": "198.51.100.20"}
    with componer(config, mundo, verificador_jwt) as cliente:
        for uid in (d.UID, d.OTRO_UID, UUID("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")):
            assert subir_clip(cliente, cabeceras={**da.bearer(da.token(uid)), **xff}).status_code in {200, 201}
        cuarta = subir_clip(cliente, cabeceras={**da.bearer(da.token(d.OTRO_UID)), **xff})
        assert cuarta.status_code == 429 and cuarta.json()["code"] == "limite_originales"
        # Cambiar la IP esquiva el límite por dirección (la sesión ya estaba saturada).
        otra = subir_clip(cliente, cabeceras={**da.bearer(da.token(d.OTRO_UID)), "X-Forwarded-For": "198.51.100.21"})
        assert otra.status_code in {200, 201}


def test_clip_429_no_registra_carga_exitosa(mundo, verificador_jwt) -> None:  # noqa: ANN001
    config = config_con(QTPILLO_API_ORIGINALES_POR_HORA="1")
    with componer(config, mundo, verificador_jwt) as cliente:
        assert subir_clip(cliente).status_code == 201
        rechazado = subir_clip(cliente)
    assert rechazado.status_code == 429 and rechazado.json()["code"] == "limite_originales"
    # El rechazado no tocó Storage ni dejó constancia: solo cuenta la carga permitida.
    assert len(mundo.almacen.llamadas) == 1
    assert mundo.servicio.llamadas == ["registrar_constancia_clip"]


# --------------------------------------------------------------------- POST /v1/reportes con clip


def test_ingesta_clip_201_con_recibos_validos(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    preparar_reporte(mundo, creado=True)
    recibo_clip = mundo.recibos.emitir(d.datos_recibo_clip())
    recibo_foto = mundo.recibos.emitir(d.datos_recibo())
    respuesta = enviar_clip(cliente, d.cuerpo_ingesta_clip(), recibo_clip, recibo_foto)
    assert respuesta.status_code == 201, respuesta.text
    assert ReporteCreadoV1.model_validate(respuesta.json()).reporte_id == str(d.REPORTE_ID)
    _, usuario, argumentos = mundo.repo.llamadas[0]
    assert usuario.uid == d.UID
    assert argumentos["p_clip"]["sha256_servidor"] == d.sha256_hex(d.MP4)
    assert argumentos["p_evidencias"][0]["sha256_servidor"] == d.sha256_hex(d.JPEG)
    assert "api.reporte_clip_ingerido" in mundo.servicio.acciones()


def test_ingesta_clip_reintento_identico_200_con_ya_recibido(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    reporte = ReporteCreadoV1(
        reporte_id=str(d.REPORTE_ID), estado="recibido", recibido_en="2026-09-15T12:00:01+00:00",
        numero_expediente="QTP-2026-000042", ya_recibido=True,
    )
    preparar_reporte(mundo, creado=False, reporte=reporte)
    recibo_clip = mundo.recibos.emitir(d.datos_recibo_clip())
    recibo_foto = mundo.recibos.emitir(d.datos_recibo())
    respuesta = enviar_clip(cliente, d.cuerpo_ingesta_clip(), recibo_clip, recibo_foto)
    assert respuesta.status_code == 200, respuesta.text
    assert respuesta.json()["ya_recibido"] is True
    assert respuesta.json()["numero_expediente"] == "QTP-2026-000042"


def test_ingesta_clip_sin_cabecera_de_recibo_clip_es_422(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    preparar_reporte(mundo, creado=True)
    recibo_foto = mundo.recibos.emitir(d.datos_recibo())
    respuesta = enviar_clip(cliente, d.cuerpo_ingesta_clip(), None, recibo_foto)
    assert respuesta.status_code == 422 and respuesta.json()["code"] == "contrato_invalido"
    assert mundo.repo.llamadas == []


def test_ingesta_clip_recibo_ajeno_o_vencido_es_422(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    preparar_reporte(mundo, creado=True)
    recibo_foto = mundo.recibos.emitir(d.datos_recibo())
    casos = {
        "v1.alterado." + "x" * 43: "formato",
        mundo.recibos.emitir(d.datos_recibo_clip(uid=d.OTRO_UID)): "ajeno",
        mundo.recibos.emitir(d.datos_recibo_clip(expira_en=d.AHORA)): "vencido",
        mundo.recibos.emitir(d.datos_recibo_clip(tamano=1)): "contenido",
    }
    for recibo, motivo in casos.items():
        respuesta = enviar_clip(cliente, d.cuerpo_ingesta_clip(), recibo, recibo_foto)
        assert respuesta.status_code == 422, (motivo, respuesta.text)
        assert respuesta.json()["code"] == "recibo_clip_invalido"
        assert respuesta.json()["detail"] == f"motivo: {motivo}"
    assert mundo.repo.llamadas == []


def test_ingesta_clip_409_cuando_la_base_detecta_material_distinto(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    preparar_reporte(mundo, reporte=ErrorDominio("reporte_ya_recibido", "conflicto"))
    recibo_clip = mundo.recibos.emitir(d.datos_recibo_clip())
    recibo_foto = mundo.recibos.emitir(d.datos_recibo())
    respuesta = enviar_clip(cliente, d.cuerpo_ingesta_clip(), recibo_clip, recibo_foto)
    assert respuesta.status_code == 409 and respuesta.json()["code"] == "reporte_ya_recibido"


def test_ingesta_clip_422_metadatos_incoherentes_sin_tocar_la_base(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    preparar_reporte(mundo, creado=True)
    recibo_clip = mundo.recibos.emitir(d.datos_recibo_clip())
    recibo_foto = mundo.recibos.emitir(d.datos_recibo())
    cuerpo = d.cuerpo_ingesta_clip(origen_captura="live", metadatos_captura=d.metadatos_captura("galeria"))
    respuesta = enviar_clip(cliente, cuerpo, recibo_clip, recibo_foto)
    assert respuesta.status_code == 422 and respuesta.json()["code"] == "metadatos_incoherentes"
    assert mundo.repo.llamadas == []


# --------------------------------------------------------------------- exclusion del entrenamiento (DA-93)


def _enviar_clip_con(cliente: TestClient, mundo, extra: dict):  # noqa: ANN001, ANN202
    preparar_reporte(mundo, creado=True)
    recibo_clip = mundo.recibos.emitir(d.datos_recibo_clip())
    recibo_foto = mundo.recibos.emitir(d.datos_recibo())
    return enviar_clip(cliente, d.cuerpo_ingesta_clip() | extra, recibo_clip, recibo_foto)


def test_ingesta_clip_201_fotos_excluidas_del_entrenamiento_llegan_a_crear_reporte_clip(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    respuesta = _enviar_clip_con(cliente, mundo, {"excluir_fotos_entrenamiento": True})
    assert respuesta.status_code == 201, respuesta.text
    nombre, _, argumentos = mundo.repo.llamadas[0]
    assert nombre == "crear_reporte_clip" and argumentos["p_excluir_fotos_entrenamiento"] is True


@pytest.mark.parametrize("extra", [{}, {"excluir_fotos_entrenamiento": False}])
def test_ingesta_clip_201_sin_exclusion_no_envia_el_parametro(cliente: TestClient, mundo, extra) -> None:  # noqa: ANN001
    respuesta = _enviar_clip_con(cliente, mundo, extra)
    assert respuesta.status_code == 201, respuesta.text
    assert "p_excluir_fotos_entrenamiento" not in mundo.repo.llamadas[0][2]


@pytest.mark.parametrize("valor", ["true", 1, None, 0, "false", "valor-rechazado-77"])
def test_ingesta_clip_422_exclusion_no_booleana_sin_coercion_ni_eco(cliente: TestClient, mundo, valor) -> None:  # noqa: ANN001
    respuesta = _enviar_clip_con(cliente, mundo, {"excluir_fotos_entrenamiento": valor})
    assert respuesta.status_code == 422 and respuesta.json()["code"] == "contrato_invalido", respuesta.text
    assert "valor-rechazado-77" not in respuesta.text
    assert mundo.repo.llamadas == []
