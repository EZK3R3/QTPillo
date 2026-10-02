"""Tests del caso de uso `procesar_clip_video` (T1) con puertos inyectados.

Cubre: hash ok -> procesado; mismatch -> fallido no reintentable; hash no
verificable; remux falla -> fallido reintentable; parcial nunca como completo;
compensacion de pendientes; idempotencia (reutiliza sin segunda fila/objeto);
sin mezcla por reporte_id; logs sin PII. No toca `supabase/migrations/`.
"""

from __future__ import annotations

import hashlib

import pytest

from qtpillo_worker.video_clip.caso_uso import (
    MODELO_CLAVE,
    FotogramaClave,
    PuertosClip,
    procesar_clip_video,
)
from qtpillo_worker.video_clip.errores import ErrorVideoClip

CLIP = b"\x1a\x45\xdf\xa3CLIP-BYTES"
_SHA = hashlib.sha256(CLIP).hexdigest()
REPORTE = "d1d1d1d1-0001-4000-8000-000000000001"


def _jpeg(n: int) -> bytes:
    return b"\xff\xd8" + bytes([n]) * 16


def _puertos(**overrides) -> PuertosClip:
    base = dict(
        descargar_clip=lambda: CLIP,
        leer_hash_servidor=lambda: _SHA,
        sondar=lambda _c: {"duracion_s": 5.0},
        remuxar=lambda _c: b"REMUX",
        extraer_clave=lambda _r, _d: [_jpeg(i) for i in range(5)],
        anonimizar=lambda _j: {
            "anonimizada_jpg": b"\xff\xd8red",
            "miniatura_webp": b"RIFFmini",
            "regiones": [],
            "meta": {"ancho_px": 64, "alto_px": 48},
        },
        descargar_recibidos=lambda: [_jpeg(10), _jpeg(11)],
        consultar_derivadas=lambda _rid, _mid: [],
        publicar=lambda arte: {
            "ruta_storage": "00000000-0000-4000-8000-00000000000%d.jpg" % arte["indice"],
            "sha256": hashlib.sha256(arte["contenido"]).hexdigest(),
            "tipo": arte["tipo"],
            "ancho_px": arte["ancho_px"],
            "alto_px": arte["alto_px"],
        },
        reconciliar=lambda _f: True,
        borrar_derivada=lambda _r: None,
        marcar_estado=lambda _e: None,
        auditar=lambda _a, _d: None,
    )
    base.update(overrides)
    return PuertosClip(**base)


def test_happy_path_deja_procesado_con_todos_los_fotogramas():
    estados: list[str] = []
    publicadas: list[dict] = []
    puertos = _puertos(
        marcar_estado=estados.append,
        publicar=lambda arte: publicadas.append(arte) or {
            "ruta_storage": "r-%s-%d.jpg" % (arte["tipo"], arte["indice"]),
            "sha256": hashlib.sha256(arte["contenido"]).hexdigest(),
            "tipo": arte["tipo"],
            "ancho_px": 64,
            "alto_px": 48,
        },
    )
    resultado = procesar_clip_video(REPORTE, puertos)

    assert resultado.estado == "procesado"
    assert resultado.reutilizada is False
    assert len(resultado.fotogramas) == 7  # 5 clave + 2 recibidos
    assert estados == ["procesado"]
    assert len(publicadas) == 7


def test_hash_mismatch_es_fallido_no_reintentable():
    resultado = procesar_clip_video(REPORTE, _puertos(leer_hash_servidor=lambda: "0" * 64))
    assert resultado.estado == "fallido"
    assert resultado.codigo == "hash_mismatch"
    assert resultado.reintentable is False
    assert resultado.fotogramas == ()


@pytest.mark.parametrize("declarado", ["", "abc", "Z" * 64, None, "0" * 63])
def test_hash_no_verificable(declarado):
    resultado = procesar_clip_video(REPORTE, _puertos(leer_hash_servidor=lambda: declarado))
    assert resultado.estado == "fallido"
    assert resultado.codigo == "hash_no_verificable"
    assert resultado.reintentable is False


def test_remux_falla_es_fallido_reintentable():
    def remuxar(_c):
        raise ErrorVideoClip("ffmpeg_fallo", True, "r", "remux")

    resultado = procesar_clip_video(REPORTE, _puertos(remuxar=remuxar))
    assert resultado.estado == "fallido"
    assert resultado.codigo == "ffmpeg_fallo"
    assert resultado.reintentable is True


def test_parcial_nunca_es_procesado_y_compensa_pendientes():
    borradas: list[str] = []
    contador = {"n": 0}

    def anonimizar(_j):
        contador["n"] += 1
        if contador["n"] == 3:
            raise ErrorVideoClip("egoblur_fallo", True, "r", "anonimizacion")
        return {"anonimizada_jpg": b"\xff\xd8x", "miniatura_webp": b"RIFFx", "regiones": [],
                "meta": {"ancho_px": 64, "alto_px": 48}}

    contador_pub = {"n": 0}

    def publicar(arte):
        contador_pub["n"] += 1
        return {"ruta_storage": "ruta-%d.jpg" % contador_pub["n"], "sha256": "a" * 64,
                "tipo": arte["tipo"], "ancho_px": 64, "alto_px": 48}

    estados: list[str] = []
    resultado = procesar_clip_video(REPORTE, _puertos(
        anonimizar=anonimizar, publicar=publicar, borrar_derivada=borradas.append,
        marcar_estado=estados.append,
    ))
    assert resultado.estado == "fallido"
    assert resultado.codigo == "egoblur_fallo"
    assert resultado.fotogramas == ()
    assert estados == ["fallido"]
    # Los 2 objetos ya publicados antes del fallo se compensan.
    assert borradas == ["ruta-1.jpg", "ruta-2.jpg"]


def test_persistencia_falla_tras_subir_compensa():
    borradas: list[str] = []
    contador = {"n": 0}

    def publicar(arte):
        contador["n"] += 1
        if contador["n"] == 4:
            raise ErrorVideoClip("persistencia_fallo", True, "r", "persistencia")
        return {"ruta_storage": "r-%d.jpg" % contador["n"], "sha256": "b" * 64,
                "tipo": arte["tipo"], "ancho_px": 64, "alto_px": 48}

    resultado = procesar_clip_video(REPORTE, _puertos(publicar=publicar, borrar_derivada=borradas.append))
    assert resultado.estado == "fallido"
    assert resultado.codigo == "persistencia_fallo"
    assert borradas == ["r-1.jpg", "r-2.jpg", "r-3.jpg"]


def test_reconciliacion_falsa_es_fallido():
    resultado = procesar_clip_video(REPORTE, _puertos(reconciliar=lambda _f: False))
    assert resultado.estado == "fallido"
    assert resultado.codigo == "persistencia_fallo"


def test_reintento_identico_reutiliza_sin_segunda_fila():
    existentes = [
        {"ruta_storage": "r-%d.jpg" % i, "sha256": "c" * 64, "tipo": "clave",
         "ancho_px": 64, "alto_px": 48}
        for i in range(7)
    ]
    llamado = {"descarga": 0, "publicar": 0}

    def descargar():
        llamado["descarga"] += 1
        return CLIP

    def publicar(arte):
        llamado["publicar"] += 1
        return arte

    resultado = procesar_clip_video(REPORTE, _puertos(
        consultar_derivadas=lambda _r, _m: existentes,
        descargar_clip=descargar,
        publicar=publicar,
    ))
    assert resultado.estado == "procesado"
    assert resultado.reutilizada is True
    assert len(resultado.fotogramas) == 7
    assert llamado == {"descarga": 0, "publicar": 0}


def test_consulta_de_derivadas_filtra_por_reporte_y_modelo():
    visto = {}

    def consultar(reporte_id, modelo_id):
        visto["reporte"] = reporte_id
        visto["modelo"] = modelo_id
        return []

    procesar_clip_video(REPORTE, _puertos(consultar_derivadas=consultar))
    assert visto == {"reporte": REPORTE, "modelo": MODELO_CLAVE}


def test_logs_sin_pii(caplog):
    import logging

    with caplog.at_level(logging.INFO, logger="video_worker"):
        procesar_clip_video(REPORTE, _puertos())
    texto = caplog.text.lower()
    assert "[videoworker]" in texto
    for prohibido in ("placa", "bbox", "http", "eyj", "service_role"):
        assert prohibido not in texto


def test_reporte_id_vacio_es_error_de_programacion():
    with pytest.raises(ValueError):
        procesar_clip_video("", _puertos())


def test_fotograma_clave_a_dict():
    f = FotogramaClave(ruta_storage="x", sha256="a" * 64, tipo="clave", ancho_px=1, alto_px=2)
    assert f.a_dict() == {"ruta_storage": "x", "sha256": "a" * 64, "tipo": "clave", "ancho_px": 1, "alto_px": 2}
