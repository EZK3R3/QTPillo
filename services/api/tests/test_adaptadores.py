"""Adaptadores con `httpx.MockTransport` y conexión psycopg falsa: cabeceras, transacciones, claims y mapeo SQLSTATE+prefijo."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from uuid import UUID

import httpx
import psycopg
import pytest

import dobles_api as da
import dobles_dominio as d
from qtpillo_api.adaptadores.auditoria import ServicioConContexto
from qtpillo_api.adaptadores.firma import FirmadorEd25519, cargar_privada
from qtpillo_api.adaptadores.huella import HuellaSha256
from qtpillo_api.adaptadores.postgres import (
    SQL_CONSTANCIA_CLIP,
    SQL_FIRMAR_EVENTO,
    SQL_INSERT_AUDITORIA,
    SQL_REGISTRAR_CONSTANCIA_CLIP,
    SQL_REGISTRAR_DECISION,
    SQL_SET_CLAIMS,
    SQL_SOLICITAR_SELLO,
    RepositorioPostgres,
    claims_para_base,
)
from qtpillo_api.adaptadores.postgrest import RepositorioPostgrest
from qtpillo_api.adaptadores.recibos import RecibosHmac
from qtpillo_api.adaptadores.reloj import RelojSistema
from qtpillo_api.adaptadores.sellos import CalendarioOts
from qtpillo_api.adaptadores.storage import AlmacenStorage, FirmadorUrlsStorage
from qtpillo_api.adaptadores.traduccion import LISTA_DECISION, traducir
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.modelos import RegistroAuditoria

USUARIO = da.usuario()
DSN = "postgresql://qtpillo_api:x@127.0.0.1:54322/postgres"

# ============================================================================= PostgREST


def test_crear_reporte_reenvia_el_jwt_del_usuario_y_la_anon_key() -> None:
    def manejar(peticion: httpx.Request) -> httpx.Response:
        assert peticion.url.path == "/rest/v1/rpc/crear_reporte"
        assert peticion.headers["apikey"] == da.ANON_KEY
        assert peticion.headers["authorization"] == f"Bearer {USUARIO.jwt}"
        assert da.SERVICE_ROLE_KEY not in peticion.headers["authorization"]
        assert da.cuerpo_json(peticion)["p_reporte_id"] == str(d.REPORTE_ID)
        return da.respuesta_json(200, {"reporte_id": str(d.REPORTE_ID), "estado": "recibido", "recibido_en": "2026-09-15T12:00:01+00:00"})

    cliente, _ = da.cliente_http(manejar)
    repo = RepositorioPostgrest(da.SUPABASE_URL, da.ANON_KEY, cliente)
    creado = repo.crear_reporte(USUARIO, {"p_reporte_id": str(d.REPORTE_ID)})
    assert creado.estado == "recibido"


def test_crear_reporte_devuelve_el_numero_de_expediente_y_envia_los_metadatos() -> None:
    metadatos = d.metadatos_captura("galeria")

    def manejar(peticion: httpx.Request) -> httpx.Response:
        assert da.cuerpo_json(peticion)["p_metadatos_captura"] == metadatos
        return da.respuesta_json(
            200,
            [{"reporte_id": str(d.REPORTE_ID), "estado": "recibido", "recibido_en": "2026-09-15T12:00:01+00:00", "numero_expediente": "QTP-2026-000042"}],
        )

    cliente, _ = da.cliente_http(manejar)
    creado = RepositorioPostgrest(da.SUPABASE_URL, da.ANON_KEY, cliente).crear_reporte(USUARIO, {"p_metadatos_captura": metadatos})
    assert creado.numero_expediente == "QTP-2026-000042"


def test_crear_reporte_con_numero_fuera_de_formato_es_respuesta_invalida() -> None:
    fila = {"reporte_id": str(d.REPORTE_ID), "estado": "recibido", "recibido_en": "2026-09-15T12:00:01+00:00", "numero_expediente": "42"}
    cliente, _ = da.cliente_http(lambda p: da.respuesta_json(200, fila))
    with pytest.raises(ErrorDominio) as exc:
        RepositorioPostgrest(da.SUPABASE_URL, da.ANON_KEY, cliente).crear_reporte(USUARIO, {})
    assert (exc.value.code, exc.value.tipo) == ("respuesta_invalida", "dependencia")


def test_crear_reporte_acepta_la_fila_como_lista() -> None:
    cliente, _ = da.cliente_http(lambda p: da.respuesta_json(200, [{"reporte_id": str(d.REPORTE_ID), "estado": "recibido", "recibido_en": "2026-09-15T12:00:01+00:00"}]))
    assert RepositorioPostgrest(da.SUPABASE_URL, da.ANON_KEY, cliente).crear_reporte(USUARIO, {}).reporte_id == str(d.REPORTE_ID)


@pytest.mark.parametrize(
    ("status", "cuerpo", "code", "tipo"),
    [
        (400, {"code": "P0001", "message": "limite_ingesta: se alcanzo el maximo", "details": json.dumps({"eje": "autor", "ventana_minutos": 60, "maximo": 5}), "hint": None}, "limite_ingesta", "limite"),
        (400, {"code": "P0001", "message": "limite_ingesta: se alcanzo el maximo", "details": None, "hint": None}, "limite_ingesta", "limite"),
        (409, {"code": "23505", "message": "duplicate key value violates unique constraint \"reportes_pkey\""}, "reporte_ya_recibido", "conflicto"),
        (401, {"code": "PGRST301", "message": "JWT expired"}, "token_invalido", "no_autenticado"),
        (400, {"code": "P0001", "message": "sesion_requerida: crear_reporte exige una sesion"}, "token_invalido", "no_autenticado"),
        (400, {"code": "P0001", "message": "evidencias_invalidas: se esperan entre 1 y 3"}, "evidencias_invalidas", "invalido"),
        (400, {"code": "P0001", "message": "ruta_storage_invalida: x no cuelga de y"}, "ruta_storage_invalida", "invalido"),
        (403, {"code": "42501", "message": "permission denied for function crear_reporte"}, "acceso_denegado", "prohibido"),
        (400, {"code": "22P02", "message": "invalid input syntax for type uuid"}, "contrato_invalido", "invalido"),
        (400, {"code": "23514", "message": "new row violates check constraint"}, "contrato_invalido", "invalido"),
        (400, {"code": "P0001", "message": "metadatos_incoherentes: via camara no corresponde a origen_captura galeria"}, "metadatos_incoherentes", "invalido"),
        (400, {"code": "P0001", "message": "consentimiento_invalido: el hash enviado no corresponde al aviso vigente"}, "consentimiento_invalido", "invalido"),
        (400, {"code": "P0001", "message": "aviso_legal_no_vigente: el aviso x no existe o ya fue cerrado"}, "aviso_legal_no_vigente", "invalido"),
        (400, {"code": "23514", "message": "new row for relation \"reportes\" violates check constraint \"reportes_metadatos_captura_esquema\""}, "contrato_invalido", "invalido"),
        (500, {"code": "XX000", "message": "internal error con detalle"}, "base_datos_no_disponible", "dependencia"),
        (503, "no json", "base_datos_no_disponible", "dependencia"),
    ],
)
def test_crear_reporte_traduce_los_errores_de_postgrest(status: int, cuerpo, code: str, tipo: str) -> None:  # noqa: ANN001
    respuesta = da.respuesta_json(status, cuerpo) if not isinstance(cuerpo, str) else httpx.Response(status, text=cuerpo)
    cliente, _ = da.cliente_http(lambda p: respuesta)
    with pytest.raises(ErrorDominio) as exc:
        RepositorioPostgrest(da.SUPABASE_URL, da.ANON_KEY, cliente).crear_reporte(USUARIO, {})
    assert (exc.value.code, exc.value.tipo) == (code, tipo)
    if code == "limite_ingesta" and cuerpo["details"]:
        assert exc.value.detalle == {"eje": "autor", "ventana_minutos": 60, "maximo": 5}


def test_crear_reporte_sin_red_es_base_no_disponible() -> None:
    def manejar(peticion: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("rechazada", request=peticion)

    cliente, _ = da.cliente_http(manejar)
    with pytest.raises(ErrorDominio) as exc:
        RepositorioPostgrest(da.SUPABASE_URL, da.ANON_KEY, cliente).crear_reporte(USUARIO, {})
    assert exc.value.code == "base_datos_no_disponible"


def test_registrar_acceso_evidencia_pasa_el_motivo_nulo_y_traduce() -> None:
    peticiones: list[dict] = []

    def manejar(peticion: httpx.Request) -> httpx.Response:
        assert peticion.url.path == "/rest/v1/rpc/registrar_acceso_evidencia"
        cuerpo = da.cuerpo_json(peticion)
        peticiones.append(cuerpo)
        if cuerpo["p_evidencia_id"] == str(d.EVIDENCIA_ID):
            return da.respuesta_json(200, {"bucket": "evidencias-derivadas", "ruta_storage": "a/b.jpg", "ttl_segundos": 300})
        return da.respuesta_json(400, {"code": "P0001", "message": f"evidencia_inexistente: {cuerpo['p_evidencia_id']}"})

    cliente, _ = da.cliente_http(manejar)
    repo = RepositorioPostgrest(da.SUPABASE_URL, da.ANON_KEY, cliente)
    acceso = repo.registrar_acceso_evidencia(USUARIO, d.EVIDENCIA_ID, None)
    assert (acceso.bucket, acceso.ruta_storage, acceso.ttl_segundos) == ("evidencias-derivadas", "a/b.jpg", 300)
    assert peticiones[0] == {"p_evidencia_id": str(d.EVIDENCIA_ID), "p_motivo": None}
    with pytest.raises(ErrorDominio) as exc:
        repo.registrar_acceso_evidencia(USUARIO, d.OTRO_UID, "peritaje_judicial")
    assert exc.value.code == "evidencia_no_encontrada" and exc.value.tipo == "no_encontrado"


@pytest.mark.parametrize(
    ("mensaje", "code"),
    [("acceso_denegado: no autorizado", "acceso_denegado"), ("motivo_no_codificado: el acceso exige motivo", "motivo_invalido")],
)
def test_registrar_acceso_evidencia_prefijos(mensaje: str, code: str) -> None:
    cliente, _ = da.cliente_http(lambda p: da.respuesta_json(400, {"code": "P0001", "message": mensaje}))
    with pytest.raises(ErrorDominio) as exc:
        RepositorioPostgrest(da.SUPABASE_URL, da.ANON_KEY, cliente).registrar_acceso_evidencia(USUARIO, d.EVIDENCIA_ID, None)
    assert exc.value.code == code


# ============================================================================= Storage


def test_subir_con_el_jwt_del_usuario_sin_upsert() -> None:
    def manejar(peticion: httpx.Request) -> httpx.Response:
        assert peticion.url.path == f"/storage/v1/object/evidencias-originales/{d.RUTA}"
        assert peticion.headers["authorization"] == f"Bearer {USUARIO.jwt}"
        assert peticion.headers["apikey"] == da.ANON_KEY
        assert peticion.headers["x-upsert"] == "false" and peticion.headers["content-type"] == "image/jpeg"
        assert peticion.content == d.JPEG
        return da.respuesta_json(200, {"Key": f"evidencias-originales/{d.RUTA}"})

    cliente, _ = da.cliente_http(manejar)
    assert AlmacenStorage(da.SUPABASE_URL, da.ANON_KEY, cliente).subir(USUARIO, d.RUTA, d.JPEG, "image/jpeg") == "creado"


def test_subir_clip_usa_el_bucket_separado_de_clips() -> None:
    def manejar(peticion: httpx.Request) -> httpx.Response:
        assert peticion.url.path == f"/storage/v1/object/evidencias-clips-originales/{d.RUTA_CLIP}"
        assert peticion.headers["authorization"] == f"Bearer {USUARIO.jwt}"
        assert peticion.headers["content-type"] == "video/mp4"
        assert peticion.content == d.MP4
        return da.respuesta_json(200, {"Key": f"evidencias-clips-originales/{d.RUTA_CLIP}"})

    cliente, _ = da.cliente_http(manejar)
    assert AlmacenStorage(da.SUPABASE_URL, da.ANON_KEY, cliente).subir(USUARIO, d.RUTA_CLIP, d.MP4, "video/mp4") == "creado"


@pytest.mark.parametrize(
    ("status", "cuerpo", "esperado"),
    [
        (409, {"statusCode": "409", "error": "Duplicate", "message": "The resource already exists"}, "existente"),
        (400, {"statusCode": "409", "error": "Duplicate", "message": "The resource already exists"}, "existente"),
        (403, {"statusCode": "403", "error": "Unauthorized", "message": "new row violates row-level security policy"}, "ruta_ajena"),
        (400, {"statusCode": "403", "error": "Unauthorized", "message": "new row violates row-level security policy"}, "ruta_ajena"),
        (401, {"statusCode": "401", "error": "InvalidJWT", "message": "jwt expired"}, "token_invalido"),
        (500, {"statusCode": "500", "error": "InternalError", "message": "boom"}, "storage_no_disponible"),
    ],
)
def test_subir_traduce_conflicto_rls_y_fallos(status: int, cuerpo: dict, esperado: str) -> None:
    cliente, _ = da.cliente_http(lambda p: da.respuesta_json(status, cuerpo))
    almacen = AlmacenStorage(da.SUPABASE_URL, da.ANON_KEY, cliente)
    if esperado == "existente":
        assert almacen.subir(USUARIO, d.RUTA, d.JPEG, "image/jpeg") == "existente"
    else:
        with pytest.raises(ErrorDominio) as exc:
            almacen.subir(USUARIO, d.RUTA, d.JPEG, "image/jpeg")
        assert exc.value.code == esperado


def test_firmar_url_usa_service_role_solo_en_object_sign() -> None:
    def manejar(peticion: httpx.Request) -> httpx.Response:
        assert peticion.url.path == "/storage/v1/object/sign/evidencias-derivadas/a/b.jpg"
        assert peticion.headers["authorization"] == f"Bearer {da.SERVICE_ROLE_KEY}"
        assert da.cuerpo_json(peticion) == {"expiresIn": 300}
        return da.respuesta_json(200, {"signedURL": "/object/sign/evidencias-derivadas/a/b.jpg?token=abc"})

    cliente, registro = da.cliente_http(manejar)
    url = FirmadorUrlsStorage(da.SUPABASE_URL, da.SERVICE_ROLE_KEY, cliente).firmar("evidencias-derivadas", "a/b.jpg", 300)
    assert url == f"{da.SUPABASE_URL}/storage/v1/object/sign/evidencias-derivadas/a/b.jpg?token=abc"
    assert registro.rutas() == ["POST /storage/v1/object/sign/evidencias-derivadas/a/b.jpg"]


def test_firmar_url_rechaza_buckets_ajenos_y_fallos() -> None:
    cliente, registro = da.cliente_http(lambda p: da.respuesta_json(500, {}))
    firmador = FirmadorUrlsStorage(da.SUPABASE_URL, da.SERVICE_ROLE_KEY, cliente)
    with pytest.raises(ErrorDominio):
        firmador.firmar("dataset", "a/b.jpg", 60)
    assert registro.peticiones == []
    with pytest.raises(ErrorDominio) as exc:
        firmador.firmar("evidencias-originales", "a/b.jpg", 60)
    assert exc.value.code == "storage_no_disponible"


def test_el_service_role_no_viaja_en_ninguna_otra_peticion() -> None:
    registro = da.Registro()

    def manejar(peticion: httpx.Request) -> httpx.Response:
        if peticion.url.path.startswith("/storage/v1/object/sign/"):
            return da.respuesta_json(200, {"signedURL": "/object/sign/x?token=1"})
        if peticion.url.path.startswith("/storage/v1/object/"):
            return da.respuesta_json(200, {})
        return da.respuesta_json(200, {"bucket": "evidencias-derivadas", "ruta_storage": "x", "ttl_segundos": 300})

    cliente = httpx.Client(transport=da.transporte(manejar, registro))
    AlmacenStorage(da.SUPABASE_URL, da.ANON_KEY, cliente).subir(USUARIO, d.RUTA, d.JPEG, "image/jpeg")
    RepositorioPostgrest(da.SUPABASE_URL, da.ANON_KEY, cliente).registrar_acceso_evidencia(USUARIO, d.EVIDENCIA_ID, None)
    FirmadorUrlsStorage(da.SUPABASE_URL, da.SERVICE_ROLE_KEY, cliente).firmar("evidencias-derivadas", "x", 300)
    con_service_role = [p.url.path for p in registro.peticiones if da.SERVICE_ROLE_KEY in p.headers.get("authorization", "") + p.headers.get("apikey", "")]
    assert con_service_role == ["/storage/v1/object/sign/evidencias-derivadas/x"]


# ============================================================================= psycopg (qtpillo_api)

FILA_DECISION = (d.DECISION_ID, datetime(2026, 9, 15, 12, 0, tzinfo=UTC), "aprobado", 41, 7, d.HASH_EVENTO)


def responder_ok(sql: str, params):  # noqa: ANN001
    if sql == SQL_REGISTRAR_DECISION:
        return FILA_DECISION
    if sql == SQL_SET_CLAIMS:
        return (params[0],)
    if sql == SQL_SOLICITAR_SELLO:
        return (d.SELLO_ID,)
    if "verificar_expediente" in sql:
        return (d.expediente_valido(),)
    if "autenticar_cliente_integracion" in sql:
        return (d.CLIENTE_ID, "innti", ["integridad:verificar"])
    if "claves_firma" in sql:
        return (d.CLAVE_FIRMA_ID,)
    if "firma is not null" in sql:
        return (True,)
    if "detalle->>'sha256'" in sql:
        return ("ab" * 32,)
    return None


def test_registrar_decision_fija_los_claims_en_la_misma_transaccion_y_confirma() -> None:
    conectar, conexiones = da.fabrica_conexiones(responder_ok)
    base = RepositorioPostgres(DSN, conectar=conectar).registrar_decision(USUARIO, d.REPORTE_ID, {"accion": "aprobar", "motivo": "m" * 10})
    assert base.decision_id == d.DECISION_ID and base.estado_reporte == "aprobado"
    assert (base.evento.id, base.evento.secuencia, base.evento.hash) == (41, 7, d.HASH_EVENTO)
    assert isinstance(base.evento.secuencia, int)
    assert len(conexiones) == 1
    conexion = conexiones[0]
    assert conexion.kwargs["autocommit"] is False and conexion.kwargs["prepare_threshold"] is None
    assert conexion.estados == ["commit"] and conexion.cerrada
    [(sql_claims, params_claims), (sql_decision, params_decision)] = conexion.transacciones[0]
    assert sql_claims == SQL_SET_CLAIMS and sql_decision == SQL_REGISTRAR_DECISION
    claims = json.loads(params_claims[0])
    assert claims == {"sub": str(d.UID), "role": "authenticated", "is_anonymous": False}
    assert params_decision[0] == d.REPORTE_ID and json.loads(params_decision[1]) == {"accion": "aprobar", "motivo": "m" * 10}


def test_claims_para_base_solo_lleva_los_claims_minimos() -> None:
    usuario = da.usuario(d.OTRO_UID, anonimo=True)
    claims = json.loads(claims_para_base(usuario))
    assert claims == {"sub": str(d.OTRO_UID), "role": "authenticated", "is_anonymous": True}
    con_extra = json.loads(claims_para_base(type(usuario)(uid=d.UID, anonimo=False, jwt="x", claims={"sub": "otro", "exp": 1, "email": "a@b.c", "role": "service_role"})))
    assert con_extra == {"sub": str(d.UID), "role": "authenticated", "exp": 1, "is_anonymous": False}


@pytest.mark.parametrize(
    ("sqlstate", "mensaje", "code", "tipo"),
    [
        ("42501", "decision_sin_identidad: la decision exige una persona identificada", "decision_sin_identidad", "no_autenticado"),
        ("42501", "decision_no_autorizada: la decision exige rol de validacion", "decision_no_autorizada", "prohibido"),
        ("22023", "decision_solicitud_invalida: la solicitud debe ser un objeto", "decision_solicitud_invalida", "invalido"),
        ("P0002", f"reporte_no_encontrado: {d.REPORTE_ID}", "reporte_no_encontrado", "no_encontrado"),
        ("P0001", "score_desactualizado: el score citado no es el vigente", "score_desactualizado", "conflicto"),
        ("23502", "null value in column \"motivo\" violates not-null constraint", "contrato_invalido", "invalido"),
        ("P0001", "decision_autoevaluacion: el autor no decide sobre su reporte", "decision_autoevaluacion", "prohibido"),
        ("P0001", "decision_estado_invalido: el reporte no esta en revision", "decision_estado_invalido", "conflicto"),
        ("P0001", "reporte_inexistente: no existe", "reporte_no_encontrado", "no_encontrado"),
        ("23514", "new row violates check constraint \"decisiones_score\"", "contrato_invalido", "invalido"),
        ("23514", "new row violates check constraint \"decisiones_aprobar_codigo\"", "contrato_invalido", "invalido"),
        ("23514", "new row violates check constraint \"decisiones_motivo_cat\"", "contrato_invalido", "invalido"),
        ("23514", "new row violates check constraint \"decisiones_duplicado\"", "contrato_invalido", "invalido"),
        ("23514", "new row violates check constraint \"decisiones_motivo_largo\"", "contrato_invalido", "invalido"),
        ("22P02", "invalid input syntax for type uuid", "contrato_invalido", "invalido"),
        ("42501", "permission denied for function registrar_decision_api", "acceso_denegado", "prohibido"),
        ("23505", "duplicate key", "decision_duplicada", "conflicto"),
        ("XX000", "internal error", "base_datos_no_disponible", "dependencia"),
        ("57P01", "terminating connection", "base_datos_no_disponible", "dependencia"),
    ],
)
def test_registrar_decision_traduce_cada_sqlstate_y_prefijo_y_deshace(sqlstate: str, mensaje: str, code: str, tipo: str) -> None:
    def responder(sql: str, params):  # noqa: ANN001
        if sql == SQL_REGISTRAR_DECISION:
            raise da.error_pg(sqlstate, mensaje)
        return None

    conectar, conexiones = da.fabrica_conexiones(responder)
    with pytest.raises(ErrorDominio) as exc:
        RepositorioPostgres(DSN, conectar=conectar).registrar_decision(USUARIO, d.REPORTE_ID, {"accion": "aprobar"})
    assert (exc.value.code, exc.value.tipo) == (code, tipo)
    assert conexiones[0].estados == ["rollback"] and conexiones[0].cerrada
    assert mensaje not in repr(exc.value)


def test_traducir_no_acepta_prefijos_fuera_de_la_lista_blanca() -> None:
    error = traducir(sqlstate="P0001", mensaje="mutacion_prohibida: la tabla es append-only", lista=LISTA_DECISION)
    assert error.code == "base_datos_no_disponible"


def test_firma_y_sello_van_en_transacciones_propias_sin_claims() -> None:
    conectar, conexiones = da.fabrica_conexiones(responder_ok)
    repo = RepositorioPostgres(DSN, conectar=conectar)
    repo.registrar_decision(USUARIO, d.REPORTE_ID, {"accion": "aprobar", "motivo": "m" * 10})
    assert repo.clave_firma_vigente(d.HUELLA_CLAVE) == d.CLAVE_FIRMA_ID
    repo.firmar_evento(41, d.CLAVE_FIRMA_ID, b"\x01" * 64)
    assert repo.evento_firmado(41) is True
    assert repo.solicitar_sello(d.REPORTE_ID, d.HASH_EVENTO, b"\x00ots", {"calendario": "https://a", "http_status": 200}) == d.SELLO_ID
    assert len(conexiones) == 5
    for conexion in conexiones[1:]:
        assert conexion.estados == ["commit"]
        assert all(sql != SQL_SET_CLAIMS for sql, _ in conexion.transacciones[0])
    [(sql_firma, params_firma)] = conexiones[2].transacciones[0]
    assert sql_firma == SQL_FIRMAR_EVENTO and params_firma == (41, d.CLAVE_FIRMA_ID, b"\x01" * 64)
    [(sql_sello, params_sello)] = conexiones[4].transacciones[0]
    assert sql_sello == SQL_SOLICITAR_SELLO
    assert params_sello[:3] == (d.REPORTE_ID, d.HASH_EVENTO, b"\x00ots") and json.loads(params_sello[3]) == {"calendario": "https://a", "http_status": 200}


def test_firmar_evento_ya_firmado_es_custodia_inmutable() -> None:
    def responder(sql: str, params):  # noqa: ANN001
        raise da.error_pg("P0001", "custodia_inmutable: el evento ya estaba firmado")

    conectar, _ = da.fabrica_conexiones(responder)
    with pytest.raises(ErrorDominio) as exc:
        RepositorioPostgres(DSN, conectar=conectar).firmar_evento(41, d.CLAVE_FIRMA_ID, b"\x01" * 64)
    assert (exc.value.code, exc.value.tipo) == ("custodia_inmutable", "conflicto")


def test_solicitar_sello_traduce_los_22023() -> None:
    def responder(sql: str, params):  # noqa: ANN001
        raise da.error_pg("22023", "sello_hash_ajeno: el hash no pertenece a la cadena")

    conectar, _ = da.fabrica_conexiones(responder)
    with pytest.raises(ErrorDominio) as exc:
        RepositorioPostgres(DSN, conectar=conectar).solicitar_sello(d.REPORTE_ID, d.HASH_EVENTO, None, {})
    assert exc.value.code == "sello_hash_ajeno"


def test_verificar_autenticar_y_constancias() -> None:
    conectar, conexiones = da.fabrica_conexiones(responder_ok)
    repo = RepositorioPostgres(DSN, conectar=conectar)
    assert repo.verificar_expediente("QTP-2026-000123")["numero_expediente"] == "QTP-2026-000123"
    cliente = repo.autenticar_cliente(d.API_KEY)
    assert cliente is not None and cliente.id == d.CLIENTE_ID and cliente.scopes == frozenset({"integridad:verificar"})
    assert repo.constancia_original(d.UID, "cd" * 32) == "ab" * 32
    repo.registrar_constancia_original(d.UID, sha256="ab" * 32, ruta_sha256="cd" * 32, tamano=10, mime="image/jpeg")
    [(sql, params)] = conexiones[-1].transacciones[0]
    assert sql == SQL_INSERT_AUDITORIA
    assert params[:4] == ("sistema", d.UID, "api", "api.original_recibido") and params[5] is None
    assert json.loads(params[9]) == {"sha256": "ab" * 32, "ruta_sha256": "cd" * 32, "tamano_bytes": 10, "mime": "image/jpeg"}
    assert params[10:] == (None, None, None)
    assert all(conexion.estados == ["commit"] for conexion in conexiones)


def test_constancia_clip_usa_las_funciones_dedicadas() -> None:
    def responder(sql: str, params):  # noqa: ANN001
        if sql == SQL_CONSTANCIA_CLIP:
            return ("ab" * 32,)
        return None

    conectar, conexiones = da.fabrica_conexiones(responder)
    repo = RepositorioPostgres(DSN, conectar=conectar)
    assert repo.constancia_clip(d.UID, "cd" * 32) == "ab" * 32
    repo.registrar_constancia_clip(d.UID, sha256="ab" * 32, ruta_sha256="cd" * 32, tamano=10, mime="video/mp4", duracion_s=5.0)
    [(sql, params)] = conexiones[-1].transacciones[0]
    assert sql == SQL_REGISTRAR_CONSTANCIA_CLIP
    assert params == (d.UID, "ab" * 32, "cd" * 32, 10, "video/mp4", 5.0)
    assert all(conexion.estados == ["commit"] for conexion in conexiones)


def test_verificar_y_autenticar_devuelven_none_sin_filas() -> None:
    conectar, _ = da.fabrica_conexiones(lambda sql, params: None)
    repo = RepositorioPostgres(DSN, conectar=conectar)
    assert repo.verificar_expediente("QTP-2026-000123") is None
    assert repo.autenticar_cliente(d.API_KEY) is None
    assert repo.clave_firma_vigente(d.HUELLA_CLAVE) is None
    assert repo.evento_firmado(41) is False
    assert repo.constancia_original(d.UID, "cd" * 32) is None
    conectar, _ = da.fabrica_conexiones(lambda sql, params: (None,))
    assert RepositorioPostgres(DSN, conectar=conectar).verificar_expediente("QTP-2026-000123") is None


def test_auditar_con_contexto_completa_rol_ip_y_user_agent() -> None:
    conectar, conexiones = da.fabrica_conexiones(responder_ok)
    repo = RepositorioPostgres(DSN, conectar=conectar)
    registro = RegistroAuditoria(accion="api.url_evidencia_firmada", actor_tipo="sistema", resultado="ok", actor_id=d.UID, detalle={"original": False}, duracion_ms=12)
    repo.auditar_con_contexto(registro, ip="127.0.0.1", user_agent="ua/1.0")
    [(sql, params)] = conexiones[0].transacciones[0]
    assert sql == SQL_INSERT_AUDITORIA
    assert params == (
        "sistema", d.UID, "api", "api.url_evidencia_firmada", None, "127.0.0.1", "ua/1.0", "ok", 12, '{"original":false}',
        None, None, None,
    )
    repo.auditar(registro)
    assert conexiones[1].transacciones[0][0][1][5] is None


def test_sin_conexion_es_base_no_disponible() -> None:
    def conectar(dsn: str, **kwargs):  # noqa: ANN001, ANN003
        raise psycopg.OperationalError("connection refused")

    with pytest.raises(ErrorDominio) as exc:
        RepositorioPostgres(DSN, conectar=conectar).verificar_expediente("QTP-2026-000123")
    assert exc.value.code == "base_datos_no_disponible"


def test_una_fila_incompleta_es_respuesta_invalida() -> None:
    conectar, _ = da.fabrica_conexiones(lambda sql, params: (d.DECISION_ID, datetime(2026, 9, 15, tzinfo=UTC), "aprobado", None, None, None))
    with pytest.raises(ErrorDominio) as exc:
        RepositorioPostgres(DSN, conectar=conectar).registrar_decision(USUARIO, d.REPORTE_ID, {})
    assert exc.value.code == "respuesta_invalida"


# ============================================================================= auditoría con contexto


def test_servicio_con_contexto_delega_y_nunca_falla() -> None:
    servicio = d.RepositorioServicioFalso(fallo_auditar=RuntimeError("caida"))
    envuelto = ServicioConContexto(servicio, ip="127.0.0.1", user_agent="ua")
    envuelto.auditar(RegistroAuditoria(accion="api.reporte_ingerido", actor_tipo="sistema", resultado="ok"))
    assert servicio.acciones() == ["api.reporte_ingerido"]
    assert envuelto.constancia_original(d.UID, "x") is None and "constancia_original" in servicio.llamadas

    class ConContexto:
        recibido: dict = {}

        def auditar_con_contexto(self, registro: RegistroAuditoria, *, ip=None, user_agent=None) -> None:  # noqa: ANN001
            self.recibido = {"accion": registro.accion, "ip": ip, "user_agent": user_agent}

        def auditar(self, registro: RegistroAuditoria) -> None:
            raise AssertionError("debe usar auditar_con_contexto")

    base = ConContexto()
    ServicioConContexto(base, ip="10.0.0.1", user_agent="ua/2").auditar(RegistroAuditoria(accion="api.x", actor_tipo="sistema", resultado="ok"))
    assert base.recibido == {"accion": "api.x", "ip": "10.0.0.1", "user_agent": "ua/2"}


# ============================================================================= recibos, firma, sellos, reloj, huella


def test_recibo_hmac_ida_y_vuelta_y_forma_del_contrato() -> None:
    recibos = RecibosHmac(b"\x07" * 32)
    datos = d.datos_recibo()
    recibo = recibos.emitir(datos)
    from qtpillo_contratos.recibo_original_v1 import ReciboOriginalV1

    ReciboOriginalV1(ruta_storage=d.RUTA, sha256_servidor=datos.sha256, tamano_bytes=datos.tamano, mime="image/jpeg", recibo=recibo, expira_en="2026-09-22T12:00:00+00:00")
    verificado = recibos.verificar(recibo, d.AHORA)
    assert verificado == datos
    assert recibos.emitir(datos) == recibo


@pytest.mark.parametrize("alterar", ["carga", "mac", "version", "partes", "clave", "json"])
def test_recibo_alterado_es_invalido(alterar: str) -> None:
    recibos = RecibosHmac(b"\x07" * 32)
    version, carga, mac = recibos.emitir(d.datos_recibo()).split(".")
    if alterar == "carga":
        recibo = f"{version}.{carga[:-2]}AA.{mac}"
    elif alterar == "mac":
        recibo = f"{version}.{carga}.{'A' * 43}"
    elif alterar == "version":
        recibo = f"v2.{carga}.{mac}"
    elif alterar == "partes":
        recibo = f"{version}.{carga}"
    elif alterar == "clave":
        recibo = RecibosHmac(b"\x08" * 32).emitir(d.datos_recibo())
    else:
        import base64

        cuerpo = base64.urlsafe_b64encode(b'{"e":1}').decode().rstrip("=")
        recibo = f"{version}.{cuerpo}.{recibos._mac(cuerpo)}"
    with pytest.raises(ErrorDominio) as exc:
        recibos.verificar(recibo, d.AHORA)
    assert exc.value.code == "recibo_original_invalido"


def test_recibos_exigen_clave_de_32_bytes() -> None:
    with pytest.raises(ValueError):
        RecibosHmac(b"corta")


def test_firmador_ed25519_firma_verificable_y_huella(tmp_path) -> None:  # noqa: ANN001
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

    privada = Ed25519PrivateKey.generate()
    ruta = tmp_path / "firma.pem"
    ruta.write_bytes(privada.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    firmador = FirmadorEd25519.desde_pem(ruta)
    firma = firmador.firmar(d.HASH_EVENTO.encode("ascii"))
    assert len(firma) == 64
    privada.public_key().verify(firma, d.HASH_EVENTO.encode("ascii"))
    import hashlib

    publica = privada.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    assert firmador.huella == hashlib.sha256(publica).hexdigest() and len(publica) == 32
    import base64

    assert base64.b64decode(firmador.clave_publica_base64) == publica
    with pytest.raises(ValueError):
        cargar_privada(da.PEM_PRIVADA)


def test_calendario_ots_prueba_del_primero_que_responde() -> None:
    def manejar(peticion: httpx.Request) -> httpx.Response:
        assert peticion.headers["accept"] == "application/vnd.opentimestamps.v1"
        assert peticion.content == bytes.fromhex(d.HASH_EVENTO)
        if peticion.url.host == "a.calendar":
            return httpx.Response(500)
        assert peticion.url.path == "/digest"
        return httpx.Response(200, content=b"\x00ots-prueba")

    cliente, registro = da.cliente_http(manejar)
    resultado = CalendarioOts(["https://a.calendar", "https://b.calendar/"], cliente).enviar(d.HASH_EVENTO)
    assert resultado.prueba == b"\x00ots-prueba"
    assert resultado.detalle == {"calendario": "https://b.calendar", "http_status": 200}
    assert registro.rutas() == ["POST /digest", "POST /digest"]


def test_calendario_ots_caido_o_prueba_enorme() -> None:
    def caido(peticion: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("timeout", request=peticion)

    cliente, _ = da.cliente_http(caido)
    resultado = CalendarioOts(["https://a.calendar"], cliente).enviar(d.HASH_EVENTO)
    assert resultado.prueba is None and resultado.detalle == {"calendario": "https://a.calendar", "error": "calendario_no_disponible"}
    cliente, _ = da.cliente_http(lambda p: httpx.Response(200, content=b"x" * 9000))
    resultado = CalendarioOts(["https://a.calendar"], cliente).enviar(d.HASH_EVENTO)
    assert resultado.prueba is None and resultado.detalle["error"] == "prueba_invalida"
    assert set(resultado.detalle) <= {"calendario", "http_status", "error"}
    with pytest.raises(ValueError):
        CalendarioOts([], cliente)


def test_reloj_y_huella() -> None:
    ahora = RelojSistema().ahora()
    assert ahora.tzinfo is not None and ahora.utcoffset() is not None
    assert HuellaSha256().sha256_hex(d.JPEG) == d.sha256_hex(d.JPEG)
    assert UUID(str(d.UID)) == d.UID
