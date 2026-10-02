"""Pruebas deterministas del adaptador visual NeuroCNT; nunca usan red real."""

from __future__ import annotations

import base64
import hashlib
import json
from io import BytesIO
from pathlib import Path

import httpx
import pytest
from PIL import Image

from qtpillo_clasificador.contratos import HechosInvalidos
from qtpillo_clasificador.percepcion import componer_solicitud_visual, extraer_hechos
from qtpillo_worker.adaptadores.inferencia.neurocnt_vlm import (
    CATALOGO_VERSION_NEUROCNT_VLM,
    PROMPT_VERSION_NEUROCNT_VLM,
    PROMPT_VERSIONS_NEUROCNT_VLM_ADMITIDAS,
    PROMPT_VISUAL,
    PROMPTS_VISUALES,
    PROMPTS_VISUALES_SHA256,
    REGION_EXAMINADA_COMPLETA,
    REVISION_NEUROCNT_VLM,
    ErrorNeuroCNTVLM,
    NeuroCNTVLMInntiDev,
)
from qtpillo_worker.config import ConfiguracionInvalida, ConfiguracionNeuroCNTVLM, cargar_configuracion_neurocnt_vlm

MODELO = "11111111-1111-4111-8111-111111111111"
#: URL base aprobada del gateway de Quipux que sirve `innti-dev`.
DESTINO = "https://litellm.quipux.com/v1"
EXTRACCION = "22222222-2222-4222-8222-222222222222"
EVIDENCIA = "33333333-3333-4333-8333-333333333333"


def _png(width: int = 8, height: int = 8) -> bytes:
    buffer = BytesIO()
    Image.new("RGB", (width, height), (10, 20, 30)).save(buffer, format="PNG")
    return buffer.getvalue()


def _catalogo() -> list[dict[str, object]]:
    return [
        {"clave": "conductor.casco", "tipo_valor": "texto", "valores_permitidos": ["presente", "ausente"], "cardinalidad": "unico", "requiere_soporte_visual": True, "version": 1},
        {"clave": "vehiculo.tipo", "tipo_valor": "texto", "valores_permitidos": ["motocicleta", "automovil", "camion", "bus", "bicicleta", "otro"], "cardinalidad": "unico", "requiere_soporte_visual": True, "version": 1},
        {"clave": "vehiculo.posicion", "tipo_valor": "texto", "valores_permitidos": ["calzada", "anden", "cicloruta", "zona_prohibida", "otro"], "cardinalidad": "unico", "requiere_soporte_visual": True, "version": 1},
        {"clave": "calzada.bloqueada", "tipo_valor": "booleano", "valores_permitidos": [True, False], "cardinalidad": "unico", "requiere_soporte_visual": True, "version": 1},
        {"clave": "personas.cantidad", "tipo_valor": "numero", "valores_permitidos": None, "cardinalidad": "multiple", "requiere_soporte_visual": True, "version": 1},
    ]


def _solicitud(total: int = 1) -> tuple[dict[str, object], dict[str, bytes]]:
    datos: dict[str, bytes] = {}
    evidencias = []
    for indice in range(total):
        evidencia_id = f"{indice + 1:08d}-3333-4333-8333-333333333333"
        imagen = _png()
        datos[evidencia_id] = imagen
        evidencias.append({
            "evidencia_id": evidencia_id,
            "orden": indice + 1,
            "transformacion_version": "redactada.v1",
            "mime_type": "image/png",
            "bytes": len(imagen),
            "longitud_px": 8,
            "altura_px": 8,
        })
    return componer_solicitud_visual(
        extraccion_id=EXTRACCION,
        modelo_id=MODELO,
        prompt_version=PROMPT_VERSION_NEUROCNT_VLM,
        catalogo_version=CATALOGO_VERSION_NEUROCNT_VLM,
        evidencias=evidencias,
        catalogo=_catalogo(),
    ), datos


def _config(**cambios: object) -> ConfiguracionNeuroCNTVLM:
    valores = {"habilitado": True, "base_url": DESTINO, "modelo_id": MODELO, "api_key": "secreto", "timeout_s": 60, "max_intentos": 2}
    valores.update(cambios)
    return ConfiguracionNeuroCNTVLM(**valores)


def _respuesta(salida: object, *, status_code: int = 200, usage: dict[str, int] | None = None) -> httpx.Response:
    return httpx.Response(status_code, json={"choices": [{"message": {"content": json.dumps(salida)}}], "usage": usage or {"prompt_tokens": 3, "completion_tokens": 2, "total_tokens": 5}})


def test_solicitud_de_20_evidencias_es_un_post_completo() -> None:
    solicitud, datos = _solicitud(20)
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return _respuesta({"schema_version": "neurocnt_hechos_visuales.v1", "hechos": []})

    adaptador = NeuroCNTVLMInntiDev(configuracion=_config(), resolver_derivada=datos.__getitem__, transporte=httpx.MockTransport(handler))
    assert adaptador.observar(solicitud) == {"schema_version": "neurocnt_hechos_visuales.v1", "hechos": []}
    assert len(requests) == 1
    cuerpo = json.loads(requests[0].content)
    assert len(cuerpo["messages"][1]["content"]) == 21
    assert "[0,0,1,1]" in cuerpo["messages"][0]["content"]
    assert cuerpo["model"] == "innti-dev"
    assert cuerpo["response_format"]["json_schema"]["schema"]["$id"].endswith("neurocnt_hechos_visuales.v1.json")
    assert all(item["image_url"]["url"].startswith("data:image/png;base64,") for item in cuerpo["messages"][1]["content"][1:])


def test_configuracion_deshabilitada_no_resuelve_bytes_ni_abre_http() -> None:
    solicitud, datos = _solicitud()
    llamadas = 0

    def resolver(_evidencia_id: str) -> bytes:
        nonlocal llamadas
        llamadas += 1
        return datos[_evidencia_id]

    adaptador = NeuroCNTVLMInntiDev(configuracion=_config(habilitado=False), resolver_derivada=resolver)
    with pytest.raises(ErrorNeuroCNTVLM) as exc:
        adaptador.observar(solicitud)
    assert exc.value.codigo == "neurocnt_vlm_no_habilitado"
    assert llamadas == 0


def test_fallo_de_una_derivada_no_envia_subconjunto() -> None:
    solicitud, datos = _solicitud(10)
    requests: list[httpx.Request] = []

    def resolver(evidencia_id: str) -> bytes:
        if evidencia_id == "00000007-3333-4333-8333-333333333333":
            raise OSError("no visible en el test")
        return datos[evidencia_id]

    adaptador = NeuroCNTVLMInntiDev(
        configuracion=_config(), resolver_derivada=resolver,
        transporte=httpx.MockTransport(lambda request: requests.append(request) or _respuesta({"schema_version": "neurocnt_hechos_visuales.v1", "hechos": []})),
    )
    with pytest.raises(ErrorNeuroCNTVLM) as exc:
        adaptador.observar(solicitud)
    assert exc.value.codigo == "neurocnt_vlm_evidencia_no_disponible"
    assert exc.value.reintentable is True
    assert requests == []


def test_timeout_se_reintenta_una_vez_con_la_misma_traza() -> None:
    solicitud, datos = _solicitud()
    requests: list[httpx.Request] = []
    intentos = iter((httpx.TimeoutException("timeout"), _respuesta({"schema_version": "neurocnt_hechos_visuales.v1", "hechos": []})))

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        respuesta = next(intentos)
        if isinstance(respuesta, Exception):
            raise respuesta
        return respuesta

    eventos: list[dict[str, object]] = []
    adaptador = NeuroCNTVLMInntiDev(configuracion=_config(), resolver_derivada=datos.__getitem__, transporte=httpx.MockTransport(handler), generador_traza=lambda: "traza-fija", observador=eventos.append)
    adaptador.observar(solicitud)
    assert len(requests) == 2
    assert [request.headers["X-Request-ID"] for request in requests] == ["traza-fija", "traza-fija"]
    assert eventos[-1]["intentos"] == 2
    assert eventos[-1]["tokens_total"] == 5


def test_http_401_no_se_reintenta() -> None:
    solicitud, datos = _solicitud()
    llamadas = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal llamadas
        llamadas += 1
        return httpx.Response(401)

    adaptador = NeuroCNTVLMInntiDev(configuracion=_config(), resolver_derivada=datos.__getitem__, transporte=httpx.MockTransport(handler))
    with pytest.raises(ErrorNeuroCNTVLM) as exc:
        adaptador.observar(solicitud)
    assert exc.value.codigo == "neurocnt_vlm_rechazo"
    assert llamadas == 1


def test_bbox_pixel_explicita_se_normaliza_y_extraer_hechos_revalida() -> None:
    solicitud, datos = _solicitud()
    salida = {"schema_version": "neurocnt_hechos_visuales.v1", "hechos": [{
        "clave": "conductor.casco", "catalogo_version": 1, "valor": "presente", "indeterminado": False, "confianza": 0.9,
        "soportes": [{"evidencia_id": EVIDENCIA, "bbox": {"x": 1, "y": 1, "ancho": 2, "alto": 2, "unidad": "pixel"}, "descripcion": "casco visible"}],
    }]}
    # El helper usa otro UUID para la primera evidencia; alinea el soporte.
    salida["hechos"][0]["soportes"][0]["evidencia_id"] = solicitud["evidencias"][0]["evidencia_id"]
    adaptador = NeuroCNTVLMInntiDev(configuracion=_config(), resolver_derivada=datos.__getitem__, transporte=httpx.MockTransport(lambda _request: _respuesta(salida)))
    resultado = extraer_hechos(solicitud, proveedor=adaptador)
    assert resultado["hechos"][0]["soportes"][0]["bbox"] == [0.125, 0.125, 0.25, 0.25]


def test_prompts_declaran_region_examinada_completa() -> None:
    assert PROMPT_VERSION_NEUROCNT_VLM == "neurocnt-percepcion.v3"
    assert REVISION_NEUROCNT_VLM == "innti-dev+prompt:neurocnt-percepcion.v3"
    assert PROMPT_VERSIONS_NEUROCNT_VLM_ADMITIDAS == ("neurocnt-percepcion.v2", "neurocnt-percepcion.v3")
    assert PROMPT_VISUAL == PROMPTS_VISUALES["neurocnt-percepcion.v3"]
    assert all("[0,0,1,1]" in texto for texto in PROMPTS_VISUALES.values())
    assert REGION_EXAMINADA_COMPLETA == (0.0, 0.0, 1.0, 1.0)


def test_huella_de_cada_prompt_visual() -> None:
    """Ningún cambio de texto pasa sin versión nueva; la v2 es la que la base publicó (lote 77)."""
    assert set(PROMPTS_VISUALES) == set(PROMPTS_VISUALES_SHA256) == set(PROMPT_VERSIONS_NEUROCNT_VLM_ADMITIDAS)
    for version, texto in PROMPTS_VISUALES.items():
        assert hashlib.sha256(texto.encode("utf-8")).hexdigest() == PROMPTS_VISUALES_SHA256[version]


def test_prompt_v3_fija_vehiculo_objetivo_cardinalidad_y_un_soporte_por_evidencia() -> None:
    texto = PROMPTS_VISUALES["neurocnt-percepcion.v3"]
    assert "vehículo objetivo" in texto
    assert 'cardinalidad "unico" aparece como máximo una vez' in texto
    assert "como máximo un soporte por evidencia" in texto
    assert "máximo 160 caracteres" in texto
    assert "no transcribas letreros, textos, placas ni cifras" in texto


@pytest.mark.parametrize("version", ["neurocnt-percepcion.v2", "neurocnt-percepcion.v3"])
def test_el_prompt_enviado_es_el_de_la_version_de_la_identidad(version: str) -> None:
    solicitud, datos = _solicitud()
    solicitud["prompt_version"] = version
    requests: list[httpx.Request] = []
    eventos: list[dict[str, object]] = []
    adaptador = NeuroCNTVLMInntiDev(
        configuracion=_config(), resolver_derivada=datos.__getitem__, observador=eventos.append,
        transporte=httpx.MockTransport(lambda request: requests.append(request) or _respuesta(
            {"schema_version": "neurocnt_hechos_visuales.v1", "hechos": []})),
    )
    adaptador.observar(solicitud)
    cuerpo = json.loads(requests[0].content)
    assert cuerpo["messages"][0] == {"role": "system", "content": PROMPTS_VISUALES[version]}
    assert eventos[-1]["prompt_version"] == version
    assert eventos[-1]["revision_modelo"] == f"innti-dev+prompt:{version}"


def test_version_de_prompt_desconocida_no_abre_red() -> None:
    solicitud, datos = _solicitud()
    solicitud["prompt_version"] = "neurocnt-percepcion.v9"
    requests: list[httpx.Request] = []
    eventos: list[dict[str, object]] = []
    adaptador = NeuroCNTVLMInntiDev(
        configuracion=_config(), resolver_derivada=datos.__getitem__, observador=eventos.append,
        transporte=httpx.MockTransport(lambda request: requests.append(request) or httpx.Response(200)),
    )
    with pytest.raises(ErrorNeuroCNTVLM) as exc:
        adaptador.observar(solicitud)
    assert exc.value.codigo == "neurocnt_vlm_incompatibilidad_contractual"
    assert requests == []
    # La versión no admitida no se atribuye a la vigente del código.
    assert eventos[-1]["prompt_version"] is None
    assert eventos[-1]["revision_modelo"] is None


# ---------------------------------------------------------------------------
# Costura real: respuestas del gateway `innti-dev` (imagen sintética, sin PII)
# ---------------------------------------------------------------------------
FIXTURES = Path(__file__).parent / "fixtures" / "neurocnt"


def _catalogo_produccion() -> list[dict[str, object]]:
    """`hechos_catalogo` v1 tal como lo entrega la base de producción: todas las claves `unico`."""
    return [dict(entrada, cardinalidad="unico") for entrada in _catalogo()]


def _jpeg(width: int, height: int) -> bytes:
    buffer = BytesIO()
    Image.new("RGB", (width, height), (90, 90, 90)).save(buffer, format="JPEG", quality=60)
    return buffer.getvalue()


def _caso_gateway(nombre: str) -> tuple[dict[str, object], dict[str, bytes], httpx.Response]:
    caso = json.loads((FIXTURES / nombre).read_text(encoding="utf-8"))
    evidencia = caso["evidencia"]
    imagen = _jpeg(evidencia["longitud_px"], evidencia["altura_px"])
    solicitud = componer_solicitud_visual(
        extraccion_id=EXTRACCION, modelo_id=MODELO, prompt_version=caso["prompt_version"],
        catalogo_version=CATALOGO_VERSION_NEUROCNT_VLM,
        evidencias=[{
            "evidencia_id": evidencia["evidencia_id"], "orden": 1,
            "transformacion_version": "redaccion-egoblur-gen2", "mime_type": evidencia["mime_type"],
            "bytes": len(imagen), "longitud_px": evidencia["longitud_px"], "altura_px": evidencia["altura_px"],
        }],
        catalogo=_catalogo_produccion(),
    )
    respuesta = httpx.Response(200, content=json.dumps(caso["sobre"]).encode("utf-8"),
                               headers={"content-type": "application/json"})
    return solicitud, {evidencia["evidencia_id"]: imagen}, respuesta


def test_gateway_v2_con_dos_vehiculos_viola_la_cardinalidad_unica() -> None:
    """Reproduce `neurocnt_worker_extraccion_invalida`: con v2 el modelo describe cada vehículo de la escena."""
    solicitud, datos, respuesta = _caso_gateway("innti_dev_v2_dos_vehiculos.json")
    adaptador = NeuroCNTVLMInntiDev(configuracion=_config(), resolver_derivada=datos.__getitem__,
                                    transporte=httpx.MockTransport(lambda _request: respuesta))
    with pytest.raises(HechosInvalidos) as exc:
        extraer_hechos(solicitud, proveedor=adaptador)
    errores = exc.value.detalle["errores"]
    assert "hechos.clave[vehiculo.tipo].cardinalidad_unica_repetida" in errores
    assert "hechos.clave[vehiculo.posicion].cardinalidad_unica_repetida" in errores


def test_gateway_v3_describe_solo_el_vehiculo_objetivo() -> None:
    solicitud, datos, respuesta = _caso_gateway("innti_dev_v3_vehiculo_objetivo.json")
    requests: list[httpx.Request] = []
    adaptador = NeuroCNTVLMInntiDev(
        configuracion=_config(), resolver_derivada=datos.__getitem__,
        transporte=httpx.MockTransport(lambda request: requests.append(request) or respuesta))
    salida = extraer_hechos(solicitud, proveedor=adaptador)
    claves = [hecho["clave"] for hecho in salida["hechos"]]
    assert sorted(claves) == sorted(set(claves)) and len(claves) == 5
    assert json.loads(requests[0].content)["messages"][0]["content"] == PROMPTS_VISUALES["neurocnt-percepcion.v3"]


def _salida_un_hecho(evidencia_id: str, **soporte: object) -> dict[str, object]:
    return {"schema_version": "neurocnt_hechos_visuales.v1", "hechos": [{
        "clave": "conductor.casco", "catalogo_version": 1, "valor": "presente", "indeterminado": False,
        "confianza": 0.9,
        "soportes": [{"evidencia_id": evidencia_id, "bbox": [0.1, 0.1, 0.2, 0.2], "descripcion": "casco", **soporte}],
    }]}


def _rechazo(cuerpo: httpx.Response) -> tuple[ErrorNeuroCNTVLM, list[dict[str, object]]]:
    solicitud, datos = _solicitud()
    eventos: list[dict[str, object]] = []
    adaptador = NeuroCNTVLMInntiDev(configuracion=_config(), resolver_derivada=datos.__getitem__,
                                    observador=eventos.append,
                                    transporte=httpx.MockTransport(lambda _request: cuerpo))
    with pytest.raises(ErrorNeuroCNTVLM) as exc:
        adaptador.observar(solicitud)
    return exc.value, eventos


def test_descripcion_larga_rechazada_con_ruta_y_palabra_clave_sin_texto() -> None:
    texto = "Motocicleta azul " * 20
    solicitud, _ = _solicitud()
    evidencia_id = solicitud["evidencias"][0]["evidencia_id"]
    error, eventos = _rechazo(_respuesta(_salida_un_hecho(evidencia_id, descripcion=texto)))
    assert error.codigo == "neurocnt_vlm_salida_invalida" and error.etapa == "validacion"
    assert error.motivos == ("esquema $/hechos/0/soportes/0/descripcion: no cumple 'maxLength'",)
    assert eventos[-1]["motivos"] == list(error.motivos)
    assert "Motocicleta" not in json.dumps(eventos[-1]) and "Motocicleta" not in repr(error)


def test_guarda_de_contenido_nombra_la_guarda_y_la_ruta_sin_el_texto() -> None:
    solicitud, _ = _solicitud()
    evidencia_id = solicitud["evidencias"][0]["evidencia_id"]
    error, eventos = _rechazo(_respuesta(_salida_un_hecho(evidencia_id, descripcion="ABC-123 merece multa")))
    assert "guarda identificador_vehicular en hechos[0].soportes[0].descripcion" in error.motivos
    assert "guarda termino_juridico en hechos[0].soportes[0].descripcion" in error.motivos
    assert "ABC" not in json.dumps(eventos[-1]) and "ABC" not in repr(error)


@pytest.mark.parametrize(("mensaje", "finish_reason", "motivo"), [
    ({"role": "assistant", "content": "```json\n{}\n```"}, "stop", "contenido_con_cerco_markdown"),
    ({"role": "assistant", "content": '{"schema_version": "neurocnt_hechos_visuales.v1", "hechos": [{"cla'}, "length", "contenido_truncado"),
    ({"role": "assistant", "content": None, "tool_calls": [{"id": "x"}]}, "tool_calls", "contenido_no_texto"),
    ({"role": "assistant", "content": "No puedo describir la imagen."}, "stop", "contenido_no_json"),
])
def test_forma_del_sobre_rechazada_con_motivo(mensaje: dict[str, object], finish_reason: str, motivo: str) -> None:
    error, eventos = _rechazo(httpx.Response(200, json={
        "model": "innti-dev", "choices": [{"index": 0, "finish_reason": finish_reason, "message": mensaje}]}))
    assert error.codigo == "neurocnt_vlm_salida_invalida"
    assert error.motivos == (motivo,)
    assert eventos[-1]["motivos"] == [motivo]


def _indeterminados_con_relleno(evidencia_id: str) -> dict[str, object]:
    """Forma que delatan los motivos del smoke vivo del 2026-10-02 (PNG sintético 32x32, prompt v3).

    El gateway devolvió cinco hechos con `$/hechos/N/valor: no cumple 'type'`: hechos indeterminados
    con un valor escalar de relleno. Los escalares de abajo son representativos; el texto exacto del
    proveedor no se conservó.
    """
    rellenos = {"conductor.casco": "no_determinable", "vehiculo.tipo": "", "vehiculo.posicion": "indeterminado",
                "calzada.bloqueada": False, "personas.cantidad": 0}
    return {"schema_version": "neurocnt_hechos_visuales.v1", "hechos": [{
        "clave": clave, "catalogo_version": 1, "valor": valor, "indeterminado": True, "confianza": 0.2,
        "soportes": [{"evidencia_id": evidencia_id, "bbox": [0, 0, 1, 1], "descripcion": "Imagen sin escena vial"}],
    } for clave, valor in rellenos.items()]}


def test_valor_de_relleno_en_hecho_indeterminado_se_anula_y_se_cuenta() -> None:
    solicitud, datos = _solicitud()
    evidencia_id = solicitud["evidencias"][0]["evidencia_id"]
    eventos: list[dict[str, object]] = []
    adaptador = NeuroCNTVLMInntiDev(
        configuracion=_config(), resolver_derivada=datos.__getitem__, observador=eventos.append,
        transporte=httpx.MockTransport(lambda _request: _respuesta(_indeterminados_con_relleno(evidencia_id))))
    salida = extraer_hechos(solicitud, proveedor=adaptador)
    assert [hecho["valor"] for hecho in salida["hechos"]] == [None] * 5
    assert all(hecho["indeterminado"] is True for hecho in salida["hechos"])
    assert eventos[-1]["valores_indeterminados_anulados"] == 5
    assert eventos[-1]["hechos_indeterminados"] == 5


def test_valores_anulados_se_cuentan_tambien_en_el_rechazo() -> None:
    solicitud, _ = _solicitud()
    evidencia_id = solicitud["evidencias"][0]["evidencia_id"]
    salida = _indeterminados_con_relleno(evidencia_id)
    salida["hechos"][0]["soportes"][0]["descripcion"] = "x" * 300
    error, eventos = _rechazo(_respuesta(salida))
    assert error.codigo == "neurocnt_vlm_salida_invalida"
    assert error.anulados == 5
    assert eventos[-1]["valores_indeterminados_anulados"] == 5


@pytest.mark.parametrize(("hecho", "motivo"), [
    ({"indeterminado": True, "valor": {"tipo": "moto"}},
     "esquema $/hechos/0/valor: no cumple 'type' (recibido object, indeterminado=true)"),
    ({"indeterminado": False, "valor": None},
     "esquema $/hechos/0/valor: no cumple 'not' (recibido null, indeterminado=false)"),
])
def test_valor_que_no_se_normaliza_sigue_invalido_con_su_tipo(hecho: dict[str, object], motivo: str) -> None:
    solicitud, _ = _solicitud()
    salida = _salida_un_hecho(solicitud["evidencias"][0]["evidencia_id"])
    salida["hechos"][0].update(hecho)
    error, eventos = _rechazo(_respuesta(salida))
    assert motivo in error.motivos
    assert "moto" not in json.dumps(eventos[-1])


def test_dos_soportes_en_la_misma_evidencia_los_rechaza_el_nucleo_antes_de_persistir() -> None:
    solicitud, datos = _solicitud()
    evidencia_id = solicitud["evidencias"][0]["evidencia_id"]
    salida = {"schema_version": "neurocnt_hechos_visuales.v1", "hechos": [{
        "clave": "personas.cantidad", "catalogo_version": 1, "valor": 2, "indeterminado": False, "confianza": 0.9,
        "soportes": [
            {"evidencia_id": evidencia_id, "bbox": [0.1, 0.4, 0.1, 0.3], "descripcion": "Persona de pie"},
            {"evidencia_id": evidencia_id, "bbox": [0.5, 0.4, 0.1, 0.3], "descripcion": "Otra persona de pie"},
        ],
    }]}
    adaptador = NeuroCNTVLMInntiDev(configuracion=_config(), resolver_derivada=datos.__getitem__,
                                    transporte=httpx.MockTransport(lambda _request: _respuesta(salida)))
    with pytest.raises(HechosInvalidos) as exc:
        extraer_hechos(solicitud, proveedor=adaptador)
    assert "hechos[0].soportes[1].evidencia_repetida" in exc.value.detalle["errores"]


def _hecho(clave: str, *, indeterminado: bool, valor: object, bbox: object, descripcion: str, evidencia_id: str) -> dict[str, object]:
    return {
        "clave": clave,
        "catalogo_version": 1,
        "valor": valor,
        "indeterminado": indeterminado,
        "confianza": 0.0 if indeterminado else 0.9,
        "soportes": [{"evidencia_id": evidencia_id, "bbox": bbox, "descripcion": descripcion}],
    }


def _salida_con(hecho: dict[str, object]) -> dict[str, object]:
    return {"schema_version": "neurocnt_hechos_visuales.v1", "hechos": [hecho]}


def test_forma_del_hallazgo_indeterminados_sin_region_usan_region_completa() -> None:
    solicitud, datos = _solicitud()
    evidencia_id = solicitud["evidencias"][0]["evidencia_id"]
    claves = [entrada["clave"] for entrada in _catalogo()]
    salida = {
        "schema_version": "neurocnt_hechos_visuales.v1",
        "hechos": [
            _hecho(clave, indeterminado=True, valor=None, bbox=[0, 0, 0, 0], descripcion=f"sin region {clave}", evidencia_id=evidencia_id)
            for clave in claves
        ],
    }
    requests: list[httpx.Request] = []
    adaptador = NeuroCNTVLMInntiDev(
        configuracion=_config(), resolver_derivada=datos.__getitem__,
        transporte=httpx.MockTransport(lambda request: requests.append(request) or _respuesta(salida)),
    )
    resultado = extraer_hechos(solicitud, proveedor=adaptador)
    assert len(requests) == 1
    assert len(resultado["hechos"]) == 5
    assert all(hecho["indeterminado"] is True for hecho in resultado["hechos"])
    assert all(hecho["valor"] is None for hecho in resultado["hechos"])
    assert all(soporte["bbox"] == [0, 0, 1, 1] for hecho in resultado["hechos"] for soporte in hecho["soportes"])


def test_bbox_pixel_degenerada_en_indeterminado_usa_region_completa() -> None:
    solicitud, datos = _solicitud()
    evidencia_id = solicitud["evidencias"][0]["evidencia_id"]
    hecho = _hecho("conductor.casco", indeterminado=True, valor=None, bbox={"x": 0, "y": 0, "ancho": 0, "alto": 0, "unidad": "pixel"}, descripcion="sin region", evidencia_id=evidencia_id)
    adaptador = NeuroCNTVLMInntiDev(configuracion=_config(), resolver_derivada=datos.__getitem__, transporte=httpx.MockTransport(lambda _request: _respuesta(_salida_con(hecho))))
    resultado = extraer_hechos(solicitud, proveedor=adaptador)
    assert resultado["hechos"][0]["soportes"][0]["bbox"] == [0, 0, 1, 1]


def test_indeterminado_con_region_positiva_se_conserva() -> None:
    solicitud, datos = _solicitud()
    evidencia_id = solicitud["evidencias"][0]["evidencia_id"]
    hecho = _hecho("conductor.casco", indeterminado=True, valor=None, bbox=[0.1, 0.1, 0.2, 0.2], descripcion="region parcial", evidencia_id=evidencia_id)
    adaptador = NeuroCNTVLMInntiDev(configuracion=_config(), resolver_derivada=datos.__getitem__, transporte=httpx.MockTransport(lambda _request: _respuesta(_salida_con(hecho))))
    resultado = extraer_hechos(solicitud, proveedor=adaptador)
    assert resultado["hechos"][0]["soportes"][0]["bbox"] == [0.1, 0.1, 0.2, 0.2]


def test_determinado_sin_area_lo_rechaza_el_nucleo() -> None:
    solicitud, datos = _solicitud()
    evidencia_id = solicitud["evidencias"][0]["evidencia_id"]
    hecho = _hecho("conductor.casco", indeterminado=False, valor="presente", bbox=[0, 0, 0, 0], descripcion="casco visible", evidencia_id=evidencia_id)
    adaptador = NeuroCNTVLMInntiDev(configuracion=_config(), resolver_derivada=datos.__getitem__, transporte=httpx.MockTransport(lambda _request: _respuesta(_salida_con(hecho))))
    with pytest.raises(HechosInvalidos) as exc:
        extraer_hechos(solicitud, proveedor=adaptador)
    assert any("bbox_sin_area" in motivo for motivo in exc.value.detalle["errores"])


def test_indeterminado_fuera_de_bordes_lo_rechaza_el_nucleo() -> None:
    solicitud, datos = _solicitud()
    evidencia_id = solicitud["evidencias"][0]["evidencia_id"]
    hecho = _hecho("conductor.casco", indeterminado=True, valor=None, bbox=[0.9, 0.9, 0.2, 0.2], descripcion="region excedida", evidencia_id=evidencia_id)
    adaptador = NeuroCNTVLMInntiDev(configuracion=_config(), resolver_derivada=datos.__getitem__, transporte=httpx.MockTransport(lambda _request: _respuesta(_salida_con(hecho))))
    with pytest.raises(HechosInvalidos) as exc:
        extraer_hechos(solicitud, proveedor=adaptador)
    assert any("bbox_fuera_de_bordes" in motivo for motivo in exc.value.detalle["errores"])


def test_indeterminado_con_coordenada_fuera_de_rango_no_se_normaliza() -> None:
    solicitud, datos = _solicitud()
    evidencia_id = solicitud["evidencias"][0]["evidencia_id"]
    hecho = _hecho("conductor.casco", indeterminado=True, valor=None, bbox=[0, 0, 1.2, 0.5], descripcion="coordenada fuera de rango", evidencia_id=evidencia_id)
    adaptador = NeuroCNTVLMInntiDev(configuracion=_config(), resolver_derivada=datos.__getitem__, transporte=httpx.MockTransport(lambda _request: _respuesta(_salida_con(hecho))))
    with pytest.raises(ErrorNeuroCNTVLM) as exc:
        adaptador.observar(solicitud)
    assert exc.value.codigo == "neurocnt_vlm_salida_invalida"
    assert exc.value.etapa == "validacion"
    assert exc.value.reintentable is False


def test_indeterminado_sin_soportes_lo_rechaza_el_adaptador() -> None:
    solicitud, datos = _solicitud()
    hecho = _hecho("conductor.casco", indeterminado=True, valor=None, bbox=[0, 0, 1, 1], descripcion="sin soportes", evidencia_id=solicitud["evidencias"][0]["evidencia_id"])
    hecho["soportes"] = []
    adaptador = NeuroCNTVLMInntiDev(configuracion=_config(), resolver_derivada=datos.__getitem__, transporte=httpx.MockTransport(lambda _request: _respuesta(_salida_con(hecho))))
    with pytest.raises(ErrorNeuroCNTVLM) as exc:
        adaptador.observar(solicitud)
    assert exc.value.codigo == "neurocnt_vlm_salida_invalida"
    assert exc.value.etapa == "validacion"


def test_guard_rechaza_descripcion_juridica_completa() -> None:
    solicitud, datos = _solicitud()
    salida = {"schema_version": "neurocnt_hechos_visuales.v1", "hechos": [{
        "clave": "conductor.casco", "catalogo_version": 1, "valor": "presente", "indeterminado": False, "confianza": 0.9,
        "soportes": [{"evidencia_id": solicitud["evidencias"][0]["evidencia_id"], "bbox": [0, 0, 0.5, 0.5], "descripcion": "ABC-123 debe multarse"}],
    }]}
    adaptador = NeuroCNTVLMInntiDev(configuracion=_config(), resolver_derivada=datos.__getitem__, transporte=httpx.MockTransport(lambda _request: _respuesta(salida)))
    with pytest.raises(ErrorNeuroCNTVLM) as exc:
        adaptador.observar(solicitud)
    assert exc.value.codigo == "neurocnt_vlm_salida_invalida"
    assert exc.value.reintentable is False


def test_repr_no_expone_secretos() -> None:
    adaptador = NeuroCNTVLMInntiDev(configuracion=_config(), resolver_derivada=lambda _id: _png())
    assert "secreto" not in repr(adaptador)
    assert "secreto" not in repr(adaptador.configuracion)
    assert base64.b64encode(b"secreto").decode() not in repr(adaptador)


def test_loader_visual_es_fail_closed_y_redacta_secretos() -> None:
    config = cargar_configuracion_neurocnt_vlm({"INNTI_DEV_API_KEY": "clave", "NEUROCNT_VLM_MODELO_ID": MODELO})
    assert config.habilitado is False
    assert "clave" not in repr(config)


@pytest.mark.parametrize("entorno", ["produccion", "desarrollo"])
def test_loader_visual_exige_host_aprobado_en_todo_entorno(entorno: str) -> None:
    """La API key de innti-dev solo viaja a un host aprobado, en cualquier entorno."""
    base = {
        "NEUROCNT_VLM_HABILITADO": "1",
        "NEUROCNT_VLM_MODELO_ID": MODELO,
        "INNTI_DEV_API_KEY": "clave",
        "QTPILLO_ENTORNO": entorno,
    }
    for destino in ("https://otro.example.com", "https://litellm.quipux.com.evil.test",
                    "https://api.innti.dev", "https://api.innti.dev/v1"):
        with pytest.raises(ConfiguracionInvalida):
            cargar_configuracion_neurocnt_vlm({**base, "NEUROCNT_VLM_BASE_URL": destino})
    config = cargar_configuracion_neurocnt_vlm({**base, "NEUROCNT_VLM_BASE_URL": DESTINO})
    assert config.base_url == DESTINO


@pytest.mark.parametrize("destino", ["https://otro.example.com", "https://api.innti.dev"])
def test_destino_visual_no_aprobado_no_envia_la_clave(destino: str) -> None:
    enviados: list[httpx.Request] = []
    adaptador = NeuroCNTVLMInntiDev(
        configuracion=_config(base_url=destino),
        resolver_derivada=lambda _id: _png(),
        transporte=httpx.MockTransport(lambda request: enviados.append(request) or httpx.Response(200)),
    )
    with pytest.raises(ErrorNeuroCNTVLM) as exc:
        adaptador._request({"model": "x"}, "traza")
    assert exc.value.codigo == "neurocnt_vlm_destino_no_aprobado"
    assert enviados == []


def test_respuesta_visual_se_lee_con_tope() -> None:
    from qtpillo_worker.adaptadores.inferencia.neurocnt_vlm import LIMITE_RESPUESTA_BYTES

    class _Flujo(httpx.SyncByteStream):
        def __iter__(self):
            for _ in range(64):
                yield b"x" * 65536

    adaptador = NeuroCNTVLMInntiDev(
        configuracion=_config(), resolver_derivada=lambda _id: _png(),
        transporte=httpx.MockTransport(lambda _request: httpx.Response(200, stream=_Flujo())),
    )
    respuesta = adaptador._request({"model": "x"}, "traza")
    assert respuesta.excedida is True and len(respuesta.content) <= LIMITE_RESPUESTA_BYTES
    with pytest.raises(ErrorNeuroCNTVLM) as exc:
        adaptador._parsear(respuesta, {})
    assert exc.value.codigo == "neurocnt_vlm_salida_invalida"


@pytest.mark.parametrize("base_url", ["http://litellm.quipux.com/v1", "https://usuario:clave@litellm.quipux.com/v1", "https://litellm.quipux.com/v1?token=secreto", "https://litellm.quipux.com:443/v1"])
def test_loader_habilitado_rechaza_destinos_no_aprobados(base_url: str) -> None:
    with pytest.raises(ConfiguracionInvalida):
        cargar_configuracion_neurocnt_vlm({
            "NEUROCNT_VLM_HABILITADO": "1",
            "NEUROCNT_VLM_BASE_URL": base_url,
            "NEUROCNT_VLM_MODELO_ID": MODELO,
            "INNTI_DEV_API_KEY": "clave",
        })


def test_429_respeta_retry_after_antes_de_reintentar() -> None:
    from qtpillo_worker.adaptadores.inferencia.resiliencia import Circuito

    solicitud, datos = _solicitud()
    respuestas = iter((
        httpx.Response(429, headers={"Retry-After": "2"}),
        _respuesta({"schema_version": "neurocnt_hechos_visuales.v1", "hechos": []}),
    ))
    esperas: list[float] = []
    adaptador = NeuroCNTVLMInntiDev(
        configuracion=_config(), resolver_derivada=datos.__getitem__,
        transporte=httpx.MockTransport(lambda _request: next(respuestas)),
        dormir=esperas.append, circuito=Circuito(),
    )
    adaptador.observar(solicitud)
    assert esperas == [2.0]


def test_retry_after_mayor_al_tope_no_reintenta() -> None:
    solicitud, datos = _solicitud()
    llamadas: list[httpx.Request] = []
    esperas: list[float] = []
    adaptador = NeuroCNTVLMInntiDev(
        configuracion=_config(), resolver_derivada=datos.__getitem__,
        transporte=httpx.MockTransport(
            lambda request: llamadas.append(request) or httpx.Response(429, headers={"Retry-After": "3600"})),
        dormir=esperas.append,
    )
    with pytest.raises(ErrorNeuroCNTVLM) as exc:
        adaptador.observar(solicitud)
    assert exc.value.reintentable is True
    assert len(llamadas) == 1 and esperas == []


def test_circuito_abierto_falla_sin_abrir_red() -> None:
    from qtpillo_worker.adaptadores.inferencia.resiliencia import CIRCUITO_FALLOS, Circuito

    solicitud, datos = _solicitud()
    circuito = Circuito()
    for _ in range(CIRCUITO_FALLOS):
        circuito.fallo()
    llamadas: list[httpx.Request] = []
    adaptador = NeuroCNTVLMInntiDev(
        configuracion=_config(), resolver_derivada=datos.__getitem__,
        transporte=httpx.MockTransport(lambda request: llamadas.append(request) or httpx.Response(200)),
        circuito=circuito,
    )
    with pytest.raises(ErrorNeuroCNTVLM) as exc:
        adaptador.observar(solicitud)
    assert exc.value.codigo == "neurocnt_vlm_no_disponible" and exc.value.reintentable is True
    assert llamadas == []


def test_sin_presupuesto_de_corrida_no_abre_red() -> None:
    import time

    from qtpillo_worker.presupuesto import presupuesto_corrida

    solicitud, datos = _solicitud()
    llamadas: list[httpx.Request] = []
    adaptador = NeuroCNTVLMInntiDev(
        configuracion=_config(), resolver_derivada=datos.__getitem__,
        transporte=httpx.MockTransport(lambda request: llamadas.append(request) or httpx.Response(200)),
    )
    with presupuesto_corrida(time.monotonic() - 1), pytest.raises(ErrorNeuroCNTVLM) as exc:
        adaptador.observar(solicitud)
    assert exc.value.codigo == "neurocnt_vlm_timeout"
    assert llamadas == []
