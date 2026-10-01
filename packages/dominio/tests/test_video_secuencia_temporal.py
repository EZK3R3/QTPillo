"""Pruebas del dominio de secuencia y video temporal (CA-backoffice-visor-secuencia, T2).

Dobles locales: no tocan red ni base. Verifican orden/posición/aislamiento, el envelope cerrado
`ErrorVideoSecuencia`, el TTL config→env→default y que una solicitud vencida nunca se re-firma.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest

import dobles_dominio as d
from qtpillo_dominio.casos_uso.video_secuencia import obtener_secuencia_clip
from qtpillo_dominio.casos_uso.video_temporal import (
    TTL_DEFAULT_S,
    ErrorVideoSecuencia,
    estado_video,
    resolver_ttl,
    solicitar_video,
    url_video,
)
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.modelos import AccesoFotograma, AccesoVideoTemporal, SolicitudVideoTemporal

REPORTE_A = UUID("22222222-2222-4222-8222-222222222222")
REPORTE_B = UUID("33333333-3333-4333-8333-333333333333")
SOLICITUD = UUID("44444444-4444-4444-8444-444444444444")


@dataclass
class RepoVideoFalso:
    secuencias: dict[UUID, dict] = field(default_factory=dict)
    acceso_fotograma: AccesoFotograma | Exception | None = None
    solicitud: SolicitudVideoTemporal | Exception | None = None
    acceso_video: AccesoVideoTemporal | Exception | None = None
    estado: tuple[str, str, datetime | None] | Exception | None = None
    llamadas: list[tuple] = field(default_factory=list)

    def leer_secuencia_clip(self, usuario, reporte_id):
        self.llamadas.append(("leer_secuencia", reporte_id))
        return self.secuencias.get(reporte_id, {"estado_clip": "no_encontrado", "duracion_s": 0.0, "fotogramas": []})

    def registrar_acceso_fotograma_clip(self, usuario, fotograma_id):
        self.llamadas.append(("acceso_fotograma", fotograma_id))
        if isinstance(self.acceso_fotograma, Exception):
            raise self.acceso_fotograma
        assert self.acceso_fotograma is not None
        return self.acceso_fotograma

    def solicitar_video_temporal(self, usuario, reporte_id):
        self.llamadas.append(("solicitar", reporte_id))
        if isinstance(self.solicitud, Exception):
            raise self.solicitud
        assert self.solicitud is not None
        return self.solicitud

    def url_video_temporal(self, usuario, solicitud_id):
        self.llamadas.append(("url", solicitud_id))
        if isinstance(self.acceso_video, Exception):
            raise self.acceso_video
        assert self.acceso_video is not None
        return self.acceso_video

    def estado_video_temporal(self, usuario, reporte_id, solicitud_id=None):
        self.llamadas.append(("estado", reporte_id, solicitud_id))
        if isinstance(self.estado, Exception):
            raise self.estado
        assert self.estado is not None
        return self.estado


def _secuencia(duracion_s: float = 10.0, clave: int = 5, recibida: int = 2, reporte=REPORTE_A) -> dict:
    fotos = [
        {"id": str(uuid4()), "tipo": "clave", "indice": i, "ancho_px": 640, "alto_px": 480}
        for i in range(clave)
    ] + [
        {"id": str(uuid4()), "tipo": "recibida", "indice": j, "ancho_px": 640, "alto_px": 480}
        for j in range(recibida)
    ]
    return {"estado_clip": "procesado", "duracion_s": duracion_s, "fotogramas": fotos}


def _acceso_fotograma() -> AccesoFotograma:
    return AccesoFotograma(bucket="evidencias-derivadas", ruta_storage=f"{uuid4()}/x.jpg", ttl_segundos=300)


def test_secuencia_orden_temporal_y_recibida_sin_tiempo(usuario, auditor) -> None:
    repo = RepoVideoFalso(secuencias={REPORTE_A: _secuencia()}, acceso_fotograma=_acceso_fotograma())
    firmador = d.FirmadorUrlsFalso()
    salida = obtener_secuencia_clip(usuario, REPORTE_A, repo=repo, firmador_urls=firmador, auditor=auditor)
    assert [f.tipo for f in salida.fotogramas] == ["clave"] * 5 + ["recibida"] * 2
    claves = [f for f in salida.fotogramas if f.tipo == "clave"]
    assert [f.t_ms for f in claves] == [1000, 3000, 5000, 7000, 9000]
    assert all(f.t_ms is None for f in salida.fotogramas if f.tipo == "recibida")
    assert all(f.url_firmada and f.url_firmada.startswith("https://") for f in salida.fotogramas)
    assert salida.mensaje is None


def test_secuencia_sin_fotogramas_no_ofrece_original(usuario, auditor) -> None:
    repo = RepoVideoFalso(secuencias={REPORTE_A: {"estado_clip": "recibido", "duracion_s": 5.0, "fotogramas": []}})
    salida = obtener_secuencia_clip(usuario, REPORTE_A, repo=repo, firmador_urls=d.FirmadorUrlsFalso(), auditor=auditor)
    assert salida.fotogramas == []
    assert salida.mensaje == "sin_fotogramas"
    assert salida.estado_clip == "recibido"


def test_secuencia_reporte_sin_clip_no_encontrado(usuario, auditor) -> None:
    repo = RepoVideoFalso()
    salida = obtener_secuencia_clip(usuario, REPORTE_A, repo=repo, firmador_urls=d.FirmadorUrlsFalso(), auditor=auditor)
    assert salida.estado_clip == "no_encontrado"
    assert salida.fotogramas == []


def test_secuencia_aislamiento_entre_reportes(usuario, auditor) -> None:
    repo = RepoVideoFalso(
        secuencias={REPORTE_A: _secuencia(clave=5, recibida=0), REPORTE_B: _secuencia(clave=5, recibida=3)},
        acceso_fotograma=_acceso_fotograma(),
    )
    a = obtener_secuencia_clip(usuario, REPORTE_A, repo=repo, firmador_urls=d.FirmadorUrlsFalso(), auditor=auditor)
    b = obtener_secuencia_clip(usuario, REPORTE_B, repo=repo, firmador_urls=d.FirmadorUrlsFalso(), auditor=auditor)
    assert len(a.fotogramas) == 5
    assert len(b.fotogramas) == 8


def test_secuencia_acceso_denegado_se_propaga(usuario, auditor) -> None:
    repo = RepoVideoFalso(
        secuencias={REPORTE_A: _secuencia()},
        acceso_fotograma=ErrorDominio("no_autorizado", "prohibido"),
    )
    with pytest.raises(ErrorVideoSecuencia) as exc:
        obtener_secuencia_clip(usuario, REPORTE_A, repo=repo, firmador_urls=d.FirmadorUrlsFalso(), auditor=auditor)
    assert exc.value.code == "no_autorizado"
    assert exc.value.reintentable is False


def test_solicitar_video_crea_pendiente(usuario) -> None:
    repo = RepoVideoFalso(
        solicitud=SolicitudVideoTemporal(solicitud_id=SOLICITUD, estado="pendiente", expira_en=None, reutilizada=False)
    )
    resultado = solicitar_video(usuario, REPORTE_A, repo=repo)
    assert resultado.solicitud_id == SOLICITUD
    assert resultado.estado == "pendiente"


def test_url_video_vigente_firma(usuario, reloj) -> None:
    expira = reloj.ahora() + timedelta(minutes=10)
    repo = RepoVideoFalso(
        acceso_video=AccesoVideoTemporal(
            bucket="evidencias-videos-temporales", ruta_storage=f"{uuid4()}/v.mp4", ttl_segundos=280, expira_en=expira
        )
    )
    salida = url_video(usuario, SOLICITUD, repo=repo, firmador_urls=d.FirmadorUrlsFalso(), reloj=reloj)
    assert salida.ttl_segundos == 280
    assert salida.url.startswith("https://")


def test_url_video_vencida_no_refirma(usuario, reloj) -> None:
    repo = RepoVideoFalso(acceso_video=ErrorDominio("video_vencido", "no_encontrado"))
    with pytest.raises(ErrorVideoSecuencia) as exc:
        url_video(usuario, SOLICITUD, repo=repo, firmador_urls=d.FirmadorUrlsFalso(), reloj=reloj)
    assert exc.value.code == "video_vencido"


def test_url_video_en_proceso_es_reintentable(usuario, reloj) -> None:
    repo = RepoVideoFalso(acceso_video=ErrorDominio("video_en_proceso", "conflicto"))
    with pytest.raises(ErrorVideoSecuencia) as exc:
        url_video(usuario, SOLICITUD, repo=repo, firmador_urls=d.FirmadorUrlsFalso(), reloj=reloj)
    assert exc.value.code == "video_en_proceso"
    assert exc.value.reintentable is True


def test_estado_video(usuario) -> None:
    expira = datetime(2026, 9, 15, 12, 30, tzinfo=UTC)
    repo = RepoVideoFalso(estado=(str(SOLICITUD), "listo", expira))
    salida = estado_video(usuario, REPORTE_A, SOLICITUD, repo=repo)
    assert salida.estado == "listo"
    assert salida.expira_en is not None


@pytest.mark.parametrize(
    ("config", "env", "esperado"),
    [
        ({"video_temporal_ttl_s": 60}, {"QTPILLO_VIDEO_TEMPORAL_TTL_S": "120"}, 60),
        ({}, {"QTPILLO_VIDEO_TEMPORAL_TTL_S": "120"}, 120),
        ({}, {}, TTL_DEFAULT_S),
        ({"video_temporal_ttl_s": "x"}, {}, TTL_DEFAULT_S),
        ({"video_temporal_ttl_s": 99999}, {}, TTL_DEFAULT_S),
    ],
)
def test_resolver_ttl(config, env, esperado) -> None:
    assert resolver_ttl(config, env) == esperado
