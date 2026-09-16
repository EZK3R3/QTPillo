"""E1 — `recibir_original`: tamaño, MIME por bytes mágicos, subida con el JWT, constancia, idempotencia y recibo."""

from __future__ import annotations

import re
from datetime import timedelta

import dobles_dominio as d
import pytest
from qtpillo_contratos import ReciboOriginalV1
from qtpillo_dominio.casos_uso.ingesta import TAMANO_MAXIMO_ORIGINAL, detectar_mime, recibir_original
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import Usuario
from qtpillo_dominio.modelos import DatosRecibo

RUTA_SHA256 = d.sha256_hex(d.RUTA.encode("utf-8"))


@pytest.fixture
def recibir(usuario, almacen, servicio, huella, recibos, reloj):
    def _recibir(contenido: bytes = d.JPEG, mime: str = "image/jpeg", nombre: str | None = d.NOMBRE, quien: Usuario = usuario):
        return recibir_original(
            quien,
            d.REPORTE_ID,
            contenido,
            mime,
            nombre,
            almacen=almacen,
            servicio=servicio,
            huella=huella,
            emisor=recibos,
            reloj=reloj,
        )

    return _recibir


def test_original_nuevo_sube_con_el_jwt_registra_constancia_y_emite_recibo(recibir, usuario, almacen, servicio, recibos) -> None:
    recibo, creado = recibir()

    assert creado is True
    assert isinstance(recibo, ReciboOriginalV1)
    assert almacen.llamadas == [(usuario, d.RUTA, d.JPEG, "image/jpeg")]
    assert servicio.llamadas == ["registrar_constancia_original"]
    assert servicio.constancias[(d.UID, RUTA_SHA256)] == d.sha256_hex(d.JPEG)
    assert recibo.ruta_storage == d.RUTA
    assert recibo.sha256_servidor == d.sha256_hex(d.JPEG)
    assert recibo.tamano_bytes == len(d.JPEG)
    assert recibo.mime == "image/jpeg"
    assert recibo.expira_en == "2026-09-22T12:00:00+00:00"
    assert recibos.emitidos[recibo.recibo] == DatosRecibo(
        uid=d.UID,
        ruta=d.RUTA,
        sha256=d.sha256_hex(d.JPEG),
        tamano=len(d.JPEG),
        mime="image/jpeg",
        expira_en=d.AHORA + timedelta(days=7),
    )


def test_original_existente_con_el_mismo_sha256_devuelve_recibo_nuevo_sin_crear(recibir, almacen, servicio) -> None:
    almacen.resultado = "existente"
    servicio.constancias[(d.UID, RUTA_SHA256)] = d.sha256_hex(d.JPEG)

    recibo, creado = recibir()

    assert creado is False
    assert recibo.sha256_servidor == d.sha256_hex(d.JPEG)
    assert "registrar_constancia_original" not in servicio.llamadas
    assert "constancia_original" in servicio.llamadas
    assert servicio.acciones() == ["api.recibo_reemitido"]
    assert servicio.auditorias[0].actor_id == d.UID
    assert servicio.auditorias[0].actor_tipo == "sistema"


def test_original_existente_con_sha256_distinto_es_conflicto(recibir, almacen, servicio, recibos) -> None:
    almacen.resultado = "existente"
    servicio.constancias[(d.UID, RUTA_SHA256)] = "ff" * 32

    with pytest.raises(ErrorDominio) as excinfo:
        recibir()

    assert (excinfo.value.code, excinfo.value.tipo) == ("original_ya_subido", "conflicto")
    assert recibos.emitidos == {}


def test_original_existente_sin_constancia_es_conflicto(recibir, almacen, recibos) -> None:
    almacen.resultado = "existente"

    with pytest.raises(ErrorDominio) as excinfo:
        recibir()

    assert excinfo.value.code == "original_ya_subido"
    assert recibos.emitidos == {}


def test_original_demasiado_grande_no_toca_almacen_ni_base(recibir, almacen, servicio) -> None:
    grande = d.JPEG + b"\x00" * (TAMANO_MAXIMO_ORIGINAL + 1 - len(d.JPEG))

    with pytest.raises(ErrorDominio) as excinfo:
        recibir(contenido=grande)

    assert (excinfo.value.code, excinfo.value.tipo) == ("original_demasiado_grande", "invalido")
    assert excinfo.value.detalle == {"maximo": 1_572_864}
    assert almacen.llamadas == []
    assert servicio.llamadas == []


def test_original_en_el_limite_exacto_se_admite(recibir) -> None:
    justo = d.JPEG + b"\x00" * (TAMANO_MAXIMO_ORIGINAL - len(d.JPEG))
    recibo, _ = recibir(contenido=justo)
    assert recibo.tamano_bytes == 1_572_864


@pytest.mark.parametrize(
    ("contenido", "mime", "nombre"),
    [
        (d.PNG, "image/jpeg", d.NOMBRE),  # bytes de PNG declarados como JPEG
        (d.JPEG, "image/png", d.NOMBRE),  # cabecera falsa
        (d.JPEG, "image/jpeg", d.NOMBRE[:-3] + "png"),  # extensión distinta del contenido
        (b"GIF89a" + b"\x00" * 100, "image/gif", d.NOMBRE),  # tipo no admitido
        (b"RIFF\x00\x00\x00\x00WAVE" + b"\x00" * 100, "image/webp", d.NOMBRE[:-3] + "webp"),
        (d.JPEG, "image/jpeg; charset=binary", d.NOMBRE[:-3] + "webp"),
    ],
)
def test_mime_falso_o_no_admitido_es_mime_no_permitido(recibir, almacen, contenido: bytes, mime: str, nombre: str) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        recibir(contenido=contenido, mime=mime, nombre=nombre)

    assert (excinfo.value.code, excinfo.value.tipo) == ("mime_no_permitido", "invalido")
    assert almacen.llamadas == []


def test_contenido_vacio_es_contrato_invalido(recibir, almacen) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        recibir(contenido=b"")
    assert excinfo.value.code == "contrato_invalido"
    assert almacen.llamadas == []


@pytest.mark.parametrize(
    ("contenido", "esperado"),
    [
        (d.JPEG, "image/jpeg"),
        (d.PNG, "image/png"),
        (d.WEBP, "image/webp"),
        (d.HEIC, "image/heic"),
        (b"\x00\x00\x00\x18ftypheix" + b"\x00" * 20, "image/heic"),
        (b"\x00\x00\x00\x18ftypmif1" + b"\x00" * 20, "image/heic"),
        (b"\x00\x00\x00\x18ftypavif" + b"\x00" * 20, None),
        (b"RIFF\x10\x00\x00\x00WAVE" + b"\x00" * 20, None),
        (b"\xff\xd8", None),
        (b"", None),
    ],
)
def test_detectar_mime_por_bytes_magicos(contenido: bytes, esperado: str | None) -> None:
    assert detectar_mime(contenido) == esperado


@pytest.mark.parametrize("nombre", ["../x.jpg", "foto.jpg", d.NOMBRE[:-3] + "jpeg", d.NOMBRE.upper(), d.NOMBRE + "/", ""])
def test_nombre_fuera_del_patron_es_contrato_invalido(recibir, almacen, nombre: str) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        recibir(nombre=nombre)
    assert (excinfo.value.code, excinfo.value.tipo) == ("contrato_invalido", "invalido")
    assert almacen.llamadas == []


def test_sin_nombre_se_genera_uuid_con_la_extension_del_mime(recibir, almacen) -> None:
    recibo_a, _ = recibir(contenido=d.PNG, mime="image/png", nombre=None)
    recibo_b, _ = recibir(contenido=d.PNG, mime="image/png", nombre=None)

    patron = rf"^{d.UID}/{d.REPORTE_ID}/[0-9a-f]{{8}}-[0-9a-f]{{4}}-4[0-9a-f]{{3}}-[89ab][0-9a-f]{{3}}-[0-9a-f]{{12}}\.png$"
    assert re.match(patron, recibo_a.ruta_storage)
    assert recibo_a.ruta_storage != recibo_b.ruta_storage
    assert [llamada[1] for llamada in almacen.llamadas] == [recibo_a.ruta_storage, recibo_b.ruta_storage]


def test_fallo_de_storage_es_dependencia_sin_tocar_la_base(recibir, almacen, servicio) -> None:
    almacen.fallo = RuntimeError("timeout")

    with pytest.raises(ErrorDominio) as excinfo:
        recibir()

    assert (excinfo.value.code, excinfo.value.tipo) == ("storage_no_disponible", "dependencia")
    assert servicio.llamadas == []


def test_error_dominio_del_almacen_se_propaga_tal_cual(recibir, almacen) -> None:
    almacen.fallo = ErrorDominio("ruta_ajena", "prohibido")
    with pytest.raises(ErrorDominio) as excinfo:
        recibir()
    assert (excinfo.value.code, excinfo.value.tipo) == ("ruta_ajena", "prohibido")


def test_fallo_de_la_constancia_es_auditoria_no_disponible_y_no_emite_recibo(recibir, servicio, recibos) -> None:
    servicio.fallo_constancia = RuntimeError("conexion")

    with pytest.raises(ErrorDominio) as excinfo:
        recibir()

    assert (excinfo.value.code, excinfo.value.tipo) == ("auditoria_no_disponible", "dependencia")
    assert recibos.emitidos == {}


def test_fallo_consultando_la_constancia_es_auditoria_no_disponible(recibir, almacen, servicio) -> None:
    almacen.resultado = "existente"
    servicio.fallo_consulta_constancia = RuntimeError("conexion")
    with pytest.raises(ErrorDominio) as excinfo:
        recibir()
    assert excinfo.value.code == "auditoria_no_disponible"


def test_recibo_reemitido_no_falla_si_la_auditoria_falla(recibir, almacen, servicio) -> None:
    almacen.resultado = "existente"
    servicio.constancias[(d.UID, RUTA_SHA256)] = d.sha256_hex(d.JPEG)
    servicio.fallo_auditar = RuntimeError("auditoria caida")

    _, creado = recibir()

    assert creado is False


def test_error_dominio_de_la_constancia_se_propaga_tal_cual(recibir, servicio) -> None:
    servicio.fallo_constancia = ErrorDominio("base_datos_no_disponible", "dependencia")
    with pytest.raises(ErrorDominio) as excinfo:
        recibir()
    assert excinfo.value.code == "base_datos_no_disponible"


def test_error_dominio_al_consultar_la_constancia_se_propaga_tal_cual(recibir, almacen, servicio) -> None:
    almacen.resultado = "existente"
    servicio.fallo_consulta_constancia = ErrorDominio("base_datos_no_disponible", "dependencia")
    with pytest.raises(ErrorDominio) as excinfo:
        recibir()
    assert excinfo.value.code == "base_datos_no_disponible"


def test_resultado_desconocido_del_almacen_es_respuesta_invalida(recibir, almacen, servicio) -> None:
    almacen.resultado = "raro"
    with pytest.raises(ErrorDominio) as excinfo:
        recibir()
    assert (excinfo.value.code, excinfo.value.tipo) == ("respuesta_invalida", "dependencia")
    assert servicio.llamadas == []


def test_recibo_emitido_fuera_del_contrato_es_respuesta_invalida(usuario, almacen, servicio, huella, reloj) -> None:
    class EmisorRoto:
        def emitir(self, datos):
            return "v1.corto.x"

    with pytest.raises(ErrorDominio) as excinfo:
        recibir_original(
            usuario,
            d.REPORTE_ID,
            d.JPEG,
            "image/jpeg",
            d.NOMBRE,
            almacen=almacen,
            servicio=servicio,
            huella=huella,
            emisor=EmisorRoto(),
            reloj=reloj,
        )
    assert excinfo.value.code == "respuesta_invalida"


def test_usuario_anonimo_sube_bajo_su_propio_uid(recibir, anonimo, almacen) -> None:
    recibo, creado = recibir(quien=anonimo)
    assert creado is True
    assert recibo.ruta_storage.startswith(f"{d.OTRO_UID}/{d.REPORTE_ID}/")
    assert almacen.llamadas[0][0] is anonimo


@pytest.mark.parametrize(
    ("contenido", "mime", "extension"),
    [(d.PNG, "image/png", "png"), (d.WEBP, "image/webp", "webp"), (d.HEIC, "image/heic", "heic")],
)
def test_los_cuatro_mime_admitidos_se_reciben(recibir, contenido: bytes, mime: str, extension: str) -> None:
    recibo, _ = recibir(contenido=contenido, mime=mime, nombre=d.NOMBRE[:-3] + extension)
    assert recibo.mime == mime
    assert recibo.ruta_storage.endswith("." + extension)
