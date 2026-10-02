"""CA-ingesta-clip-video — `recibir_clip_original` e `ingerir_reporte_clip`: límites, MIME, constancia e idempotencia."""

from __future__ import annotations

import re
from datetime import timedelta

import dobles_dominio as d
import pytest
from qtpillo_contratos import ReciboClipOriginalV1, ReporteCreadoV1
from qtpillo_dominio.casos_uso.ingesta_clip import (
    TAMANO_MAXIMO_CLIP,
    detectar_mime_clip,
    ingerir_reporte_clip,
    recibir_clip_original,
)
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import Usuario
from qtpillo_dominio.modelos import DatosRecibo, IngestaClipV1

RUTA_SHA256 = d.sha256_hex(d.RUTA_CLIP.encode("utf-8"))


@pytest.fixture
def recibir_clip(usuario, almacen, servicio, huella, recibos, reloj):
    def _recibir(
        contenido: bytes = d.MP4,
        mime: str = "video/mp4",
        nombre: str | None = d.NOMBRE_CLIP,
        duracion_s: float | None = 5.0,
        quien: Usuario = usuario,
    ):
        return recibir_clip_original(
            quien,
            d.REPORTE_ID,
            contenido,
            mime,
            nombre,
            duracion_s,
            almacen=almacen,
            servicio=servicio,
            huella=huella,
            emisor=recibos,
            reloj=reloj,
        )

    return _recibir


def test_clip_nuevo_sube_con_el_jwt_registra_constancia_y_emite_recibo(recibir_clip, usuario, almacen, servicio, recibos) -> None:
    recibo, creado = recibir_clip()

    assert creado is True
    assert isinstance(recibo, ReciboClipOriginalV1)
    assert almacen.llamadas == [(usuario, d.RUTA_CLIP, d.MP4, "video/mp4")]
    assert servicio.llamadas == ["registrar_constancia_clip"]
    assert servicio.constancias_clip[(d.UID, RUTA_SHA256)] == d.sha256_hex(d.MP4)
    assert recibo.ruta_storage == d.RUTA_CLIP
    assert recibo.sha256_servidor == d.sha256_hex(d.MP4)
    assert recibo.tamano_bytes == len(d.MP4)
    assert recibo.mime == "video/mp4"
    assert recibo.expira_en == "2026-09-22T12:00:00+00:00"
    assert recibos.emitidos[recibo.recibo] == DatosRecibo(
        uid=d.UID,
        ruta=d.RUTA_CLIP,
        sha256=d.sha256_hex(d.MP4),
        tamano=len(d.MP4),
        mime="video/mp4",
        expira_en=d.AHORA + timedelta(days=7),
    )


def test_clip_existente_con_el_mismo_sha256_devuelve_recibo_nuevo_sin_crear(recibir_clip, almacen, servicio) -> None:
    almacen.resultado = "existente"
    servicio.constancias_clip[(d.UID, RUTA_SHA256)] = d.sha256_hex(d.MP4)

    recibo, creado = recibir_clip()

    assert creado is False
    assert recibo.sha256_servidor == d.sha256_hex(d.MP4)
    assert "registrar_constancia_clip" not in servicio.llamadas
    assert "constancia_clip" in servicio.llamadas
    assert servicio.acciones() == ["api.recibo_clip_reemitido"]


def test_clip_existente_con_sha256_distinto_es_conflicto(recibir_clip, almacen, servicio, recibos) -> None:
    almacen.resultado = "existente"
    servicio.constancias_clip[(d.UID, RUTA_SHA256)] = "ff" * 32

    with pytest.raises(ErrorDominio) as excinfo:
        recibir_clip()

    assert (excinfo.value.code, excinfo.value.tipo) == ("original_ya_subido", "conflicto")
    assert recibos.emitidos == {}


def test_clip_demasiado_grande_no_toca_almacen_ni_base(recibir_clip, almacen, servicio) -> None:
    grande = d.MP4 + b"\x00" * (TAMANO_MAXIMO_CLIP + 1 - len(d.MP4))

    with pytest.raises(ErrorDominio) as excinfo:
        recibir_clip(contenido=grande)

    assert (excinfo.value.code, excinfo.value.tipo) == ("clip_demasiado_grande", "invalido")
    assert excinfo.value.detalle == {"maximo": 33_554_432}
    assert almacen.llamadas == []
    assert servicio.llamadas == []


def test_clip_en_el_limite_exacto_se_admite(recibir_clip) -> None:
    justo = d.MP4 + b"\x00" * (TAMANO_MAXIMO_CLIP - len(d.MP4))
    recibo, _ = recibir_clip(contenido=justo)
    assert recibo.tamano_bytes == 33_554_432


@pytest.mark.parametrize(
    ("contenido", "mime", "nombre"),
    [
        (d.WEBM, "video/mp4", d.NOMBRE_CLIP),  # bytes de WebM declarados como MP4
        (d.MP4, "video/webm", d.NOMBRE_CLIP),  # cabecera falsa
        (d.MP4, "video/mp4", d.NOMBRE_CLIP[:-3] + "webm"),  # extensión distinta del contenido
        (b"GIF89a" + b"\x00" * 100, "video/mp4", d.NOMBRE_CLIP),  # tipo no admitido
        (d.JPEG, "video/mp4", d.NOMBRE_CLIP),  # bytes de foto declarados como clip
    ],
)
def test_mime_de_clip_falso_o_no_admitido_es_mime_no_permitido(recibir_clip, almacen, contenido, mime, nombre) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        recibir_clip(contenido=contenido, mime=mime, nombre=nombre)

    assert (excinfo.value.code, excinfo.value.tipo) == ("mime_no_permitido", "invalido")
    assert almacen.llamadas == []


@pytest.mark.parametrize("duracion_s", [0, 0.5, 24, 100, None])
def test_duracion_fuera_de_rango_es_clip_duracion_invalida(recibir_clip, almacen, duracion_s) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        recibir_clip(duracion_s=duracion_s)
    assert (excinfo.value.code, excinfo.value.tipo) == ("clip_duracion_invalida", "invalido")
    assert almacen.llamadas == []


def test_duracion_en_los_limites_se_admite(recibir_clip) -> None:
    assert recibir_clip(duracion_s=1)[1] is True
    assert recibir_clip(duracion_s=23)[1] is True


@pytest.mark.parametrize("nombre", ["../x.mp4", "clip.mp4", d.NOMBRE_CLIP[:-3] + "MP4", d.NOMBRE_CLIP.upper(), d.NOMBRE_CLIP + "/", ""])
def test_nombre_fuera_del_patron_es_contrato_invalido(recibir_clip, almacen, nombre) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        recibir_clip(nombre=nombre)
    assert (excinfo.value.code, excinfo.value.tipo) == ("contrato_invalido", "invalido")
    assert almacen.llamadas == []


def test_sin_nombre_se_genera_uuid_con_la_extension_del_mime(recibir_clip, almacen) -> None:
    recibo, _ = recibir_clip(contenido=d.WEBM, mime="video/webm", nombre=None)
    patron = rf"^{d.UID}/{d.REPORTE_ID}/[0-9a-f]{{8}}-[0-9a-f]{{4}}-4[0-9a-f]{{3}}-[89ab][0-9a-f]{{3}}-[0-9a-f]{{12}}\.webm$"
    assert re.match(patron, recibo.ruta_storage)


def test_fallo_de_storage_es_dependencia_sin_tocar_la_base(recibir_clip, almacen, servicio) -> None:
    almacen.fallo = RuntimeError("timeout")
    with pytest.raises(ErrorDominio) as excinfo:
        recibir_clip()
    assert (excinfo.value.code, excinfo.value.tipo) == ("storage_no_disponible", "dependencia")
    assert servicio.llamadas == []


def test_fallo_de_la_constancia_es_auditoria_no_disponible(recibir_clip, servicio, recibos) -> None:
    servicio.fallo_constancia_clip = RuntimeError("conexion")
    with pytest.raises(ErrorDominio) as excinfo:
        recibir_clip()
    assert (excinfo.value.code, excinfo.value.tipo) == ("auditoria_no_disponible", "dependencia")
    assert recibos.emitidos == {}


def test_resultado_desconocido_del_almacen_es_respuesta_invalida(recibir_clip, almacen) -> None:
    almacen.resultado = "raro"
    with pytest.raises(ErrorDominio) as excinfo:
        recibir_clip()
    assert (excinfo.value.code, excinfo.value.tipo) == ("respuesta_invalida", "dependencia")


@pytest.mark.parametrize(
    ("contenido", "esperado"),
    [
        (d.MP4, "video/mp4"),
        (b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 20, "video/mp4"),
        (b"\x00\x00\x00\x18ftypdash" + b"\x00" * 20, "video/mp4"),
        (d.WEBM, "video/webm"),
        (b"RIFF\x10\x00\x00\x00WEBM" + b"\x00" * 20, "video/webm"),
        (d.JPEG, None),
        (b"GIF89a" + b"\x00" * 20, None),
        (b"\x00\x00\x00\x18ftypavif" + b"\x00" * 20, None),
        (b"", None),
    ],
)
def test_detectar_mime_clip_por_bytes_magicos(contenido, esperado) -> None:
    assert detectar_mime_clip(contenido) == esperado


# --------------------------------------------------------------------------- ingerir_reporte_clip


def _reporte(creado: bool = True) -> tuple[ReporteCreadoV1, bool]:
    reporte = ReporteCreadoV1(reporte_id=str(d.REPORTE_ID), estado="recibido", recibido_en="2026-09-15T12:00:01+00:00")
    return reporte, creado


def test_ingerir_valido_verifica_recibos_y_delega_en_crear_reporte_clip(repo, servicio, recibos, auditor) -> None:
    repo.reporte_clip = _reporte(True)
    recibo_clip = recibos.emitir(d.datos_recibo_clip())
    recibo_foto = recibos.emitir(d.datos_recibo())
    cuerpo = IngestaClipV1.model_validate(d.cuerpo_ingesta_clip())

    reporte, creado = ingerir_reporte_clip(
        repo=repo, verificador=recibos, reloj=d.RelojFijo(), auditor=auditor,
        usuario=Usuario(uid=d.UID, anonimo=False, jwt="x", claims={}), cuerpo=cuerpo,
        recibo_clip=recibo_clip, recibos=[recibo_foto],
    )

    assert creado is True
    assert reporte.reporte_id == str(d.REPORTE_ID)
    _, _, argumentos = repo.llamadas[0]
    assert argumentos["p_clip"]["sha256_servidor"] == d.sha256_hex(d.MP4)
    assert argumentos["p_evidencias"][0]["sha256_servidor"] == d.sha256_hex(d.JPEG)
    assert auditor.acciones() == ["api.reporte_clip_ingerido"]


def test_ingerir_reintento_idempotente_devuelve_creado_falso(repo, servicio, recibos, auditor) -> None:
    repo.reporte_clip = _reporte(False)
    recibo_clip = recibos.emitir(d.datos_recibo_clip())
    recibo_foto = recibos.emitir(d.datos_recibo())
    cuerpo = IngestaClipV1.model_validate(d.cuerpo_ingesta_clip())

    _, creado = ingerir_reporte_clip(
        repo=repo, verificador=recibos, reloj=d.RelojFijo(), auditor=auditor,
        usuario=Usuario(uid=d.UID, anonimo=False, jwt="x", claims={}), cuerpo=cuerpo,
        recibo_clip=recibo_clip, recibos=[recibo_foto],
    )

    assert creado is False


def test_ingerir_sin_recibo_clip_o_ajeno_es_recibo_clip_invalido(repo, servicio, recibos, auditor) -> None:
    repo.reporte_clip = _reporte(True)
    cuerpo = IngestaClipV1.model_validate(d.cuerpo_ingesta_clip())
    recibo_foto = recibos.emitir(d.datos_recibo())

    with pytest.raises(ErrorDominio) as excinfo:
        ingerir_reporte_clip(
            repo=repo, verificador=recibos, reloj=d.RelojFijo(), auditor=auditor,
            usuario=Usuario(uid=d.UID, anonimo=False, jwt="x", claims={}), cuerpo=cuerpo,
            recibo_clip="v1.alterado." + "x" * 43, recibos=[recibo_foto],
        )
    assert excinfo.value.code == "recibo_clip_invalido"
    assert repo.llamadas == []


def test_ingerir_clip_vencido_es_recibo_clip_invalido(repo, servicio, recibos, auditor) -> None:
    repo.reporte_clip = _reporte(True)
    cuerpo = IngestaClipV1.model_validate(d.cuerpo_ingesta_clip())
    recibo_clip = recibos.emitir(d.datos_recibo_clip(expira_en=d.AHORA))
    recibo_foto = recibos.emitir(d.datos_recibo())

    with pytest.raises(ErrorDominio) as excinfo:
        ingerir_reporte_clip(
            repo=repo, verificador=recibos, reloj=d.RelojFijo(), auditor=auditor,
            usuario=Usuario(uid=d.UID, anonimo=False, jwt="x", claims={}), cuerpo=cuerpo,
            recibo_clip=recibo_clip, recibos=[recibo_foto],
        )
    assert excinfo.value.detalle == {"motivo": "vencido"}


def test_ingerir_cantidad_de_recibos_de_foto_incoherente(repo, servicio, recibos, auditor) -> None:
    repo.reporte_clip = _reporte(True)
    cuerpo = IngestaClipV1.model_validate(d.cuerpo_ingesta_clip(d.evidencia_ingesta(), d.evidencia_ingesta(ruta=f"{d.UID}/{d.REPORTE_ID}/55555555-5555-4555-8555-555555555555.jpg")))
    recibo_clip = recibos.emitir(d.datos_recibo_clip())
    recibo_foto = recibos.emitir(d.datos_recibo())

    with pytest.raises(ErrorDominio) as excinfo:
        ingerir_reporte_clip(
            repo=repo, verificador=recibos, reloj=d.RelojFijo(), auditor=auditor,
            usuario=Usuario(uid=d.UID, anonimo=False, jwt="x", claims={}), cuerpo=cuerpo,
            recibo_clip=recibo_clip, recibos=[recibo_foto],
        )
    assert (excinfo.value.code, excinfo.value.detalle) == ("recibo_original_invalido", {"motivo": "cantidad"})
    assert repo.llamadas == []


# --------------------------------------------------------------------------- exclusion del entrenamiento (DA-94)


def _ingerir_clip_con(repo, recibos, auditor, extra: dict) -> dict:  # noqa: ANN001
    repo.reporte_clip = _reporte(True)
    cuerpo = IngestaClipV1.model_validate(d.cuerpo_ingesta_clip() | extra)
    ingerir_reporte_clip(
        repo=repo, verificador=recibos, reloj=d.RelojFijo(), auditor=auditor,
        usuario=Usuario(uid=d.UID, anonimo=False, jwt="x", claims={}), cuerpo=cuerpo,
        recibo_clip=recibos.emitir(d.datos_recibo_clip()), recibos=[recibos.emitir(d.datos_recibo())],
    )
    return repo.llamadas[-1][2]


def test_clip_con_fotos_excluidas_del_entrenamiento_envia_p_excluir_fotos_entrenamiento(repo, servicio, recibos, auditor) -> None:
    argumentos = _ingerir_clip_con(repo, recibos, auditor, {"excluir_fotos_entrenamiento": True})
    assert argumentos["p_excluir_fotos_entrenamiento"] is True


@pytest.mark.parametrize("extra", [{}, {"excluir_fotos_entrenamiento": False}])
def test_clip_sin_exclusion_o_con_false_no_envia_el_parametro(repo, servicio, recibos, auditor, extra) -> None:
    argumentos = _ingerir_clip_con(repo, recibos, auditor, extra)
    assert "p_excluir_fotos_entrenamiento" not in argumentos


@pytest.mark.parametrize("valor", ["true", 1, None, 0, "false"])
def test_clip_exclusion_no_booleana_se_rechaza_en_el_contrato_sin_coercion(repo, valor) -> None:
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        IngestaClipV1.model_validate(d.cuerpo_ingesta_clip() | {"excluir_fotos_entrenamiento": valor})
    assert repo.llamadas == []
