"""T4 — generación del video anonimizado temporal y purga (CA-backoffice-visor-secuencia).

Con dobles: sin red, sin ffmpeg y sin EgoBlur. Verifican el cierre fail-closed (sha mismatch,
fallo de transcodificación, parcial nunca `listo`), la idempotencia y la purga de vencidos.
"""

from __future__ import annotations

import datetime
from dataclasses import dataclass, field

from qtpillo_worker.video_temporal import (
    BUCKET_ORIGINALES,
    BUCKET_TEMPORALES,
    TTL_DEFAULT_S,
    DependenciasVideoTemporal,
    generar_video_temporal,
    purgar_videos_vencidos,
)

SOLICITUD = "44444444-4444-4444-8444-444444444444"
REPORTE = "22222222-2222-4222-8222-222222222222"
RUTA_ORIGINAL = f"uid/{REPORTE}/clip.mp4"
RUTA_TEMPORAL = f"uid/{REPORTE}/temp_temporal.mp4"
MP4 = b"\x00\x00\x00\x18ftypisom" + b"\x00" * 64


@dataclass
class RepoFalso:
    solicitud: dict | None = None
    clip: dict | None = None
    objetivos: list = field(default_factory=list)
    vencidos: list = field(default_factory=list)
    estados: list = field(default_factory=list)
    auditorias: list = field(default_factory=list)
    listos: list = field(default_factory=list)

    def leer_solicitud(self, solicitud_id):
        return self.solicitud

    def marcar_generando(self, solicitud_id):
        self.estados.append(("generando", solicitud_id))

    def leer_clip(self, reporte_id):
        return self.clip

    def listar_objetivos(self, reporte_id):
        return self.objetivos

    def marcar_listo(self, solicitud_id, *, sha256, tamano_bytes, expira_en):
        self.estados.append(("listo", solicitud_id))
        self.listos.append((sha256, tamano_bytes, expira_en))

    def marcar_fallido(self, solicitud_id, codigo, *, reintentable=False):
        self.estados.append(("fallido", solicitud_id, codigo))

    def listar_vencidos(self):
        return self.vencidos

    def purgar(self, ids):
        # La RPC borra filas vencidas y audita cada purga (lote 129).
        self.estados.append(("purgado", tuple(ids)))
        self.auditorias.append(("clip.video_purgado", "ok"))
        return len(ids)

    def auditar(self, accion, reporte_id, detalle, *, resultado="ok"):
        self.auditorias.append((accion, resultado))


@dataclass
class StorageFalso:
    objetos: dict = field(default_factory=dict)
    subidas: list = field(default_factory=list)
    borrados: list = field(default_factory=list)
    fallo_descarga: Exception | None = None

    def descargar_objeto(self, bucket, ruta, *, timeout=30):
        if self.fallo_descarga is not None:
            raise self.fallo_descarga
        return self.objetos[(bucket, ruta)]

    def subir_objeto(self, bucket, ruta, contenido, mime, *, sobrescribir=False):
        self.subidas.append((bucket, ruta, contenido))
        self.objetos[(bucket, ruta)] = contenido

    def eliminar_objeto(self, bucket, ruta):
        self.borrados.append((bucket, ruta))
        self.objetos.pop((bucket, ruta), None)


def _deps(repo, storage, **kw) -> DependenciasVideoTemporal:
    return DependenciasVideoTemporal(
        repositorio=repo,
        storage=storage,
        transcodificar=kw.pop("transcodificar", lambda contenido, anonimizar, ref: MP4),
        reloj=kw.pop("reloj", lambda: datetime.datetime(2026, 9, 15, 12, 0, tzinfo=datetime.UTC)),
        ttl_segundos=kw.pop("ttl_segundos", TTL_DEFAULT_S),
    )


def _solicitud(estado="pendiente") -> dict:
    return {"id": SOLICITUD, "reporte_id": REPORTE, "ruta_storage": RUTA_TEMPORAL, "estado": estado, "intento_n": 1}


def _clip(sha=None) -> dict:
    import hashlib

    return {
        "reporte_id": REPORTE,
        "ruta_storage": RUTA_ORIGINAL,
        "sha256_servidor": sha or hashlib.sha256(MP4).hexdigest(),
        "duracion_s": 5.0,
        "autor_id": "uid",
    }


def test_happy_deja_listo_con_expiracion_y_sube_al_bucket_temporal() -> None:
    repo = RepoFalso(solicitud=_solicitud(), clip=_clip())
    storage = StorageFalso(objetos={(BUCKET_ORIGINALES, RUTA_ORIGINAL): MP4})
    resultado = generar_video_temporal(SOLICITUD, _deps(repo, storage))
    assert resultado["estado"] == "listo"
    assert storage.subidas and storage.subidas[0][0] == BUCKET_TEMPORALES
    assert storage.subidas[0][1] == RUTA_TEMPORAL
    _, _, expira = repo.listos[0]
    assert expira == datetime.datetime(2026, 9, 15, 12, 15, tzinfo=datetime.UTC)
    assert ("clip.video_listo", "ok") in repo.auditorias


def test_sha_mismatch_falla_sin_generar_ni_subir() -> None:
    repo = RepoFalso(solicitud=_solicitud(), clip=_clip(sha="ab" * 32))
    storage = StorageFalso(objetos={(BUCKET_ORIGINALES, RUTA_ORIGINAL): MP4})
    resultado = generar_video_temporal(SOLICITUD, _deps(repo, storage))
    assert resultado["estado"] == "fallido" and resultado["codigo"] == "clip_no_verificable"
    assert storage.subidas == []
    assert repo.estados[-1][0] == "fallido"


def test_fallo_de_transcodificacion_deja_fallido_y_no_sube_parcial() -> None:
    from qtpillo_worker.video_temporal import ErrorVideoTemporal

    def falla(contenido, anonimizar, ref):
        raise ErrorVideoTemporal("ffmpeg_fallo", "reencode", True)

    repo = RepoFalso(solicitud=_solicitud(), clip=_clip())
    storage = StorageFalso(objetos={(BUCKET_ORIGINALES, RUTA_ORIGINAL): MP4})
    resultado = generar_video_temporal(SOLICITUD, _deps(repo, storage, transcodificar=falla))
    assert resultado["estado"] == "fallido" and resultado["codigo"] == "ffmpeg_fallo"
    assert storage.subidas == []
    assert ("clip.video_fallo", "error") in repo.auditorias


def test_solicitud_ya_resuelta_no_regenera() -> None:
    repo = RepoFalso(solicitud=_solicitud(estado="listo"), clip=_clip())
    storage = StorageFalso(objetos={(BUCKET_ORIGINALES, RUTA_ORIGINAL): MP4})
    resultado = generar_video_temporal(SOLICITUD, _deps(repo, storage))
    assert resultado["reutilizada"] is True and resultado["estado"] == "listo"
    assert storage.subidas == []


def test_purga_borra_vencidos_y_audita() -> None:
    repo = RepoFalso(vencidos=[{"id": SOLICITUD, "reporte_id": REPORTE, "ruta_storage": RUTA_TEMPORAL}])
    storage = StorageFalso(objetos={(BUCKET_TEMPORALES, RUTA_TEMPORAL): MP4})
    purgados = purgar_videos_vencidos(_deps(repo, storage))
    assert purgados == 1
    assert storage.borrados == [(BUCKET_TEMPORALES, RUTA_TEMPORAL)]
    assert ("clip.video_purgado", "ok") in repo.auditorias
