"""Pruebas del productor remoto gobernado de IA generada en shadow (CA8).

No hay red real: httpx.MockTransport + callbacks de gobierno en memoria. Los
casos cubren gobierno previo a red, request único, caché reproducible, estados
seguros y ausencia de secretos en resultados.
"""

from __future__ import annotations

import json
import uuid

import httpx
import pytest

from qtpillo_worker.adaptadores.inferencia.ia_generada import (
    GobiernoIA,
    IAGeneradaError,
    IAGeneradaRemota,
    REVISION_IA_GENERADA,
    SENAL_IA_GENERADA,
    USER_AGENT_IA_GENERADA,
)

def _png() -> bytes:
    from io import BytesIO

    from PIL import Image

    buffer = BytesIO()
    Image.new("RGB", (8, 8), (10, 20, 30)).save(buffer, format="PNG")
    return buffer.getvalue()


PNG = _png()
#: Destino que autoriza la base para `innti-dev`: el gateway de Quipux.
GATEWAY = "https://litellm.quipux.com/v1"
EVID = "22222222-2222-4222-8222-222222222222"


def _respuesta(estado="evaluada", clasificacion="ia_generada", indicador=0.8, confianza=0.7):
    salida = {"estado": estado, "clasificacion": clasificacion,
              "indicador": indicador, "confianza": confianza}
    if estado == "abstencion":
        salida = {"estado": "abstencion", "clasificacion": None, "indicador": None, "confianza": None}
    return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(salida)}}]})


class _Gobierno:
    def __init__(self, *, autorizado=True, aceptado=True, cache=None, reserva_error=False,
                 destino=None):
        self.autorizado = autorizado
        self.destino = destino or GATEWAY
        self.aceptado = aceptado
        self.cache = cache or {}
        self.reserva_error = reserva_error
        self.reservas = 0
        self.cierres = []
        self.cache_fijada = []
        self.aceptaciones = 0

    def gobierno(self) -> GobiernoIA:
        return GobiernoIA(
            autorizacion=lambda: {
                "autorizado": self.autorizado,
                "destino_base_url": self.destino,
                "retencion_modo": "zdr_contrato",
                "retencion_dias": 0,
                "retencion_vigencia": "2026-12-31",
                "limite_costo_usd": 0,
            },
            aceptacion=self._aceptar,
            reservar=self._reservar,
            cerrar=self._cerrar,
            consultar_cache=lambda sha, *_a: self.cache.get(sha),
            fijar_cache=self._fijar,
        )

    def _reservar(self, **kwargs):
        if self.reserva_error:
            raise RuntimeError("sin proveedor")
        self.reservas += 1
        return f"tx-{self.reservas}"

    def _aceptar(self, *_a):
        self.aceptaciones += 1
        return self.aceptado

    def _cerrar(self, transferencia_id, resultado, *_a):
        self.cierres.append((transferencia_id, resultado))

    def _fijar(self, sha, *_a):
        # (servicio, servicio, modelo, revision, prompt, estado, clasificacion, indicador, confianza)
        estado, clasificacion, indicador, confianza = _a[5], _a[6], _a[7], _a[8]
        self.cache_fijada.append(sha)
        self.cache[sha] = {"estado": estado, "clasificacion": clasificacion,
                           "indicador": indicador, "confianza": confianza}
        return self.cache[sha]


def _adaptador(handler, gobierno: _Gobierno, *, version_dataset: str | None = "ds-2026-09-v1", **kwargs):
    transporte = httpx.MockTransport(handler)
    return IAGeneradaRemota(
        api_key="clave-secreta", transporte=transporte,
        gobierno=gobierno.gobierno(), version_dataset=version_dataset,
        timeout_ms_por_evidencia=1000, timeout_ms_corrida=3000, **kwargs,
    )


def _handler(resultado):
    def _h(request: httpx.Request) -> httpx.Response:
        _handler.llamadas.append(request)
        return resultado
    return _h


_handler.llamadas = []


def test_evaluada_conserva_indicador_y_confianza():
    gobierno = _Gobierno()
    adaptador = _adaptador(_handler(_respuesta()), gobierno)
    _handler.llamadas = []
    resultado = adaptador.evaluar(PNG, evidencia_id=EVID)
    assert resultado["indicador"] == 0.8
    assert resultado["confianza"] == 0.7
    assert resultado["clasificacion"] == "ia_generada"
    medicion = resultado["medicion"]
    assert medicion["estado"] == "shadow"
    assert medicion["valor"] == 0.8
    assert medicion["confianza"] == 0.7
    assert medicion["detalle"]["servicio"] == "innti-dev"
    assert gobierno.reservas == 1 and gobierno.cierres == [("tx-1", "exito")]
    assert len(_handler.llamadas) == 1


def test_pedido_canonico_y_pin_de_digest():
    """El body del request usa exactamente el prompt canónico y la revisión v2.

    El pin de sha256 obliga a revisar la versión al cambiar una sola palabra.
    """
    import hashlib

    from qtpillo_worker.adaptadores.inferencia.ia_generada import (
        ESQUEMA_SALIDA,
        PROMPT_IA_GENERADA,
        PROMPT_VERSION_IA_GENERADA,
    )

    gobierno = _Gobierno()
    adaptador = _adaptador(_handler(_respuesta()), gobierno)
    _handler.llamadas = []
    adaptador.evaluar(PNG, evidencia_id=EVID)
    cuerpo = json.loads(_handler.llamadas[-1].content)
    textos = [parte["text"] for parte in cuerpo["messages"][0]["content"]
              if parte["type"] == "text"]
    assert textos == [PROMPT_IA_GENERADA]
    assert cuerpo["response_format"]["json_schema"]["schema"] == ESQUEMA_SALIDA
    assert hashlib.sha256(PROMPT_IA_GENERADA.encode("utf-8")).hexdigest() == (
        "d2c04356d36ee16f643321b92432c2cb45a18c861e75aa80341c5ae37013dc28"
    )
    assert PROMPT_VERSION_IA_GENERADA == "ia-generada.v2"
    assert REVISION_IA_GENERADA == "innti-dev+prompt:ia-generada.v2"


def test_sin_autorizacion_no_hace_requests():
    gobierno = _Gobierno(autorizado=False)
    adaptador = _adaptador(_handler(_respuesta()), gobierno)
    _handler.llamadas = []
    resultado = adaptador.evaluar(PNG, evidencia_id=EVID)
    assert resultado["medicion"]["estado"] == "omitida"
    assert resultado["detalle"]["causa"] == "proveedor_no_autorizado"
    assert _handler.llamadas == []
    assert gobierno.reservas == 0


def test_sin_aceptacion_no_hace_requests():
    gobierno = _Gobierno(aceptado=False)
    adaptador = _adaptador(_handler(_respuesta()), gobierno)
    _handler.llamadas = []
    resultado = adaptador.evaluar(PNG, evidencia_id=EVID)
    assert resultado["detalle"]["causa"] == "aceptacion_pendiente"
    assert _handler.llamadas == []


def test_timeout_cierra_fallo_sin_fabricar_valor():
    def handler(_request):
        raise httpx.TimeoutException("boom")
    gobierno = _Gobierno()
    adaptador = _adaptador(handler, gobierno)
    resultado = adaptador.evaluar(PNG, evidencia_id=EVID)
    assert resultado["indicador"] is None
    assert resultado["detalle"]["causa"] == "timeout"
    # El enum cerrado de senal_detalle.v1 no admite `timeout`: se publica `fallida`.
    assert resultado["detalle"]["estado_detector"] == "fallida"
    assert gobierno.cierres == [("tx-1", "fallo")]


def test_cache_hit_no_abre_http_ni_transferencia():
    import hashlib
    sha = hashlib.sha256(PNG).hexdigest()
    gobierno = _Gobierno(cache={sha: {
        "estado": "evaluada", "clasificacion": "no_ia", "indicador": 0.1, "confianza": 0.9}})
    adaptador = _adaptador(_handler(_respuesta()), gobierno)
    _handler.llamadas = []
    resultado = adaptador.evaluar(PNG, evidencia_id=EVID)
    assert resultado["indicador"] == 0.1
    assert resultado.get("cache") is True
    assert _handler.llamadas == []
    assert gobierno.reservas == 0


def test_salida_invalida_se_rechaza():
    def handler(_request):
        return httpx.Response(200, json={"choices": [{"message": {"content": "no-json"}}]})
    gobierno = _Gobierno()
    adaptador = _adaptador(handler, gobierno)
    resultado = adaptador.evaluar(PNG, evidencia_id=EVID)
    assert resultado["detalle"]["causa"] == "salida_invalida"
    assert resultado["detalle"]["estado_detector"] == "fallida"
    assert resultado["indicador"] is None
    assert gobierno.cierres == [("tx-1", "fallo")]


def test_indicador_fuera_de_rango_se_rechaza():
    gobierno = _Gobierno()
    adaptador = _adaptador(_handler(_respuesta(indicador=1.4)), gobierno)
    resultado = adaptador.evaluar(PNG, evidencia_id=EVID)
    assert resultado["detalle"]["causa"] == "salida_invalida"


def test_abstencion_valida_se_cachea():
    gobierno = _Gobierno()
    adaptador = _adaptador(_handler(_respuesta(estado="abstencion")), gobierno)
    resultado = adaptador.evaluar(PNG, evidencia_id=EVID)
    assert resultado["detalle"]["estado_detector"] == "abstencion"
    assert resultado["indicador"] is None
    assert gobierno.cierres == [("tx-1", "abstencion")]
    assert gobierno.cache_fijada


def test_original_ausente_no_gobierna():
    gobierno = _Gobierno()
    adaptador = _adaptador(_handler(_respuesta()), gobierno)
    resultado = adaptador.evaluar(b"", evidencia_id=EVID)
    assert resultado["detalle"]["causa"] == "original_ausente"
    assert gobierno.reservas == 0


def test_repr_no_expone_api_key():
    adaptador = _adaptador(_handler(_respuesta()), _Gobierno())
    assert "clave-secreta" not in repr(adaptador)


def test_producir_tres_evidencias_emite_senales_shadow_independientes():
    gobierno = _Gobierno()
    adaptador = _adaptador(_handler(_respuesta()), gobierno)
    _handler.llamadas = []
    contextos = {f"e{i}": {"original": PNG + bytes([i]), "origen_dato": "real"} for i in range(3)}
    salida = adaptador.producir(contextos)
    assert set(salida["mediciones_por_evidencia"]) == {"e0", "e1", "e2"}
    for mediciones in salida["mediciones_por_evidencia"].values():
        assert mediciones[0]["estado"] == "shadow"
        assert mediciones[0]["valor"] is not None
    assert len(_handler.llamadas) == 3


def test_producir_rechaza_cardinalidad_invalida():
    adaptador = _adaptador(_handler(_respuesta()), _Gobierno())
    with pytest.raises(IAGeneradaError):
        adaptador.producir({})


def test_servicio_no_disponible_cierra_fallo():
    gobierno = _Gobierno()
    adaptador = _adaptador(lambda _r: httpx.Response(503), gobierno)
    resultado = adaptador.evaluar(PNG, evidencia_id=EVID)
    assert resultado["detalle"]["causa"] == "servicio_no_disponible"
    assert resultado["detalle"]["estado_detector"] == "fallida"
    assert gobierno.cierres == [("tx-1", "fallo")]


def test_smoke_no_exige_aceptacion_previa():
    """El smoke es el bootstrap: evalúa sin aceptación y luego la registra."""
    gobierno = _Gobierno(aceptado=False)
    adaptador = _adaptador(_handler(_respuesta()), gobierno)
    resultado = adaptador.evaluar(PNG, contexto="smoke", evidencia_id=EVID)
    assert resultado["detalle"]["estado_detector"] == "evaluada"
    assert gobierno.reservas == 1


def test_corrida_exige_aceptacion_previa():
    gobierno = _Gobierno(aceptado=False)
    adaptador = _adaptador(_handler(_respuesta()), gobierno)
    resultado = adaptador.evaluar(PNG, contexto="corrida", evidencia_id=EVID)
    assert resultado["detalle"]["causa"] == "aceptacion_pendiente"
    assert gobierno.reservas == 0


def test_sin_version_dataset_no_reserva_y_queda_no_evaluable():
    """Fail-closed del wiring: sin versión de dataset el adapter no reserva.

    La reserva se rechazaría por `version_inexistente` y el resultado observable
    sería el mismo `no_evaluable`; el guard evita el RPC inútil y su warning por
    corrida (intención documentada en `__main__.py`).
    """
    gobierno = _Gobierno()
    adaptador = _adaptador(_handler(_respuesta()), gobierno, version_dataset=None)
    _handler.llamadas = []
    resultado = adaptador.evaluar(PNG, evidencia_id=EVID)
    assert resultado["detalle"]["causa"] == "proveedor_no_autorizado"
    assert resultado["indicador"] is None
    assert gobierno.reservas == 0
    assert _handler.llamadas == []


def test_con_version_dataset_reserva_antes_del_request():
    gobierno = _Gobierno()
    adaptador = _adaptador(_handler(_respuesta()), gobierno)
    _handler.llamadas = []
    resultado = adaptador.evaluar(PNG, evidencia_id=EVID)
    assert resultado["detalle"]["estado_detector"] == "evaluada"
    assert gobierno.reservas == 1
    assert len(_handler.llamadas) == 1


def test_limite_segundos_autorizado_acota_el_request():
    """El presupuesto del proveedor no puede exceder `limite_segundos`."""
    adaptador = IAGeneradaRemota(
        api_key="k", gobierno=_Gobierno().gobierno(),
        version_dataset="ds-2026-09-v1", timeout_ms_por_evidencia=30000,
    )
    adaptador._gobierno = GobiernoIA(
        autorizacion=lambda: {
            "autorizado": True, "destino_base_url": GATEWAY,
            "retencion_modo": "zdr_contrato", "retencion_dias": 0,
            "retencion_vigencia": "2026-12-31", "limite_segundos": 1},
        aceptacion=lambda *_a: True,
        reservar=lambda **_k: "tx-1",
        cerrar=lambda *_a: None,
        consultar_cache=lambda *_a: None,
        fijar_cache=lambda *_a: None,
    )
    tiempos: list[float] = []
    adaptador._request = (  # type: ignore[method-assign]
        lambda original, destino, timeout_s: tiempos.append(timeout_s) or _respuesta())
    resultado = adaptador.evaluar(PNG, evidencia_id=EVID)
    assert resultado["detalle"]["estado_detector"] == "evaluada"
    assert tiempos == [1.0]


def test_request_envia_session_uuid_y_user_agent_propio():
    """Contrato de cliente opencode-go: session id v4 + UA propio, sin perder auth."""
    gobierno = _Gobierno()
    adaptador = _adaptador(_handler(_respuesta()), gobierno)
    _handler.llamadas = []
    adaptador.evaluar(PNG, evidencia_id=EVID)
    assert len(_handler.llamadas) == 1
    cabeceras = _handler.llamadas[-1].headers
    session = cabeceras.get("x-opencode-session")
    assert session is not None
    assert uuid.UUID(session).version == 4
    assert cabeceras.get("user-agent") == USER_AGENT_IA_GENERADA
    assert not cabeceras.get("user-agent", "").startswith("python-httpx")
    assert cabeceras.get("authorization") == "Bearer clave-secreta"


def test_dos_evaluaciones_producen_session_ids_distintos():
    """Una sesión por request: muestras independientes no comparten conversación."""
    gobierno = _Gobierno()
    adaptador = _adaptador(_handler(_respuesta()), gobierno)
    _handler.llamadas = []
    adaptador.evaluar(PNG, evidencia_id=EVID)
    adaptador.evaluar(PNG + bytes([1]), evidencia_id=EVID)
    assert len(_handler.llamadas) == 2
    sesiones = [request.headers.get("x-opencode-session") for request in _handler.llamadas]
    assert all(sesion is not None for sesion in sesiones)
    assert sesiones[0] != sesiones[1]


# ── Allowlist de hosts por proveedor ────────────────────────────────────────


@pytest.mark.parametrize("destino", [
    "https://api.innti.dev",
    "https://api.innti.dev/v1",
    "https://otro.example.com/v1",
    "https://litellm.quipux.com.evil.test/v1",
    "https://litellm.quipux.com:8443/v1",
    "https://usuario:clave@litellm.quipux.com/v1",
    "https://litellm.quipux.com/v1?token=x",
    "https://opencode.ai/zen/go/v1",
])
def test_destino_fuera_de_la_allowlist_no_acepta_ni_reserva_ni_envia(destino, caplog):
    """La base autoriza el destino, pero la clave de innti-dev solo viaja a su gateway."""
    gobierno = _Gobierno(destino=destino)
    adaptador = _adaptador(_handler(_respuesta()), gobierno)
    _handler.llamadas = []
    with caplog.at_level("WARNING", logger="qtpillo_worker.adaptadores.inferencia.ia_generada"):
        resultado = adaptador.evaluar(PNG, evidencia_id=EVID)
    assert resultado["detalle"]["causa"] == "destino_no_aprobado"
    # Desacuerdo entre la base y la allowlist: `fallida` visible, no una omisión.
    assert resultado["detalle"]["estado_detector"] == "fallida"
    assert resultado["medicion"]["estado"] == "shadow"
    assert resultado["medicion"]["motivo_omision"] is None
    assert [r.getMessage() for r in caplog.records] == [
        "ia_generada_destino_no_aprobado servicio=innti-dev"]
    assert resultado["indicador"] is None
    assert _handler.llamadas == []
    assert gobierno.reservas == 0
    assert gobierno.aceptaciones == 0
    assert gobierno.cierres == []
    assert "clave-secreta" not in json.dumps(resultado)


def test_destino_aprobado_lleva_la_clave_solo_al_gateway():
    gobierno = _Gobierno()
    adaptador = _adaptador(_handler(_respuesta()), gobierno)
    _handler.llamadas = []
    resultado = adaptador.evaluar(PNG, evidencia_id=EVID)
    assert resultado["detalle"]["estado_detector"] == "evaluada"
    assert [str(request.url) for request in _handler.llamadas] == [
        "https://litellm.quipux.com/v1/chat/completions"]
    assert _handler.llamadas[0].headers.get("authorization") == "Bearer clave-secreta"


def _adaptador_de(servicio, destino, *, hosts_aprobados=None):
    gobierno = _Gobierno(destino=destino)
    adaptador = IAGeneradaRemota(
        servicio=servicio, api_key="clave-del-proveedor",
        transporte=httpx.MockTransport(_handler(_respuesta())), gobierno=gobierno.gobierno(),
        version_dataset="ds-2026-09-v1", timeout_ms_por_evidencia=1000,
        timeout_ms_corrida=3000, hosts_aprobados=hosts_aprobados,
    )
    return adaptador, gobierno


@pytest.mark.parametrize(("servicio", "destino", "viaja"), [
    ("innti-dev", GATEWAY, True),
    ("innti-dev", "https://opencode.ai/zen/go/v1", False),
    ("deepseek-v4-flash-vision-exp", "https://opencode.ai/zen/go/v1", True),
    ("deepseek-v4-flash-vision-exp", GATEWAY, False),
    ("servicio-sin-proveedor", GATEWAY, False),
    ("servicio-sin-proveedor", "https://opencode.ai/zen/go/v1", False),
])
def test_cada_clave_solo_viaja_al_gateway_de_su_proveedor(servicio, destino, viaja):
    adaptador, gobierno = _adaptador_de(servicio, destino)
    _handler.llamadas = []
    resultado = adaptador.evaluar(PNG, evidencia_id=EVID)
    if viaja:
        assert resultado["detalle"]["estado_detector"] == "evaluada"
        assert len(_handler.llamadas) == 1 and gobierno.reservas == 1
    else:
        assert resultado["detalle"]["causa"] == "destino_no_aprobado"
        assert _handler.llamadas == [] and gobierno.reservas == 0


def test_hosts_declarados_por_quien_elige_la_clave_mandan():
    cerrado, gobierno = _adaptador_de("innti-dev", GATEWAY, hosts_aprobados=frozenset())
    _handler.llamadas = []
    assert cerrado.evaluar(PNG, evidencia_id=EVID)["detalle"]["causa"] == "destino_no_aprobado"
    assert _handler.llamadas == [] and gobierno.reservas == 0
    abierto, _ = _adaptador_de("innti-dev", GATEWAY,
                               hosts_aprobados=frozenset({"litellm.quipux.com"}))
    assert abierto.evaluar(PNG, evidencia_id=EVID)["detalle"]["estado_detector"] == "evaluada"


def test_request_directo_a_destino_no_aprobado_no_sale():
    """Aunque se salte `evaluar`, `_request` no envía la clave fuera de la allowlist."""
    adaptador = _adaptador(_handler(_respuesta()), _Gobierno())
    _handler.llamadas = []
    with pytest.raises(IAGeneradaError) as exc:
        adaptador._request(PNG, "https://api.innti.dev", 1.0)
    assert exc.value.causa == "destino_no_aprobado"
    assert _handler.llamadas == []
