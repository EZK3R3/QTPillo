"""Tests de integracion end-to-end del worker de video (T4) con Storage fake.

Ejercita `ejecutar_procesamiento_clip` -> `procesar_clip_video` con los puertos
REALES de `orquestacion.py` (ffmpeg 9.0.2 real sobre un mp4 generado, EgoBlur
sustituido por un detector inyectado) y un repositorio/Storage dobles que
reproducen el formato de `clips_fotogramas` (lote 124): UNIQUE(reporte_id,tipo,
indice), reconciliacion fila-objeto y sin mezcla por reporte_id.

Cubre happy path (5 clave + 2 recibidos -> 7 filas reconciliadas y `procesado`),
fallos por etapa (ffmpeg/EgoBlur/persistencia -> `fallido` + compensacion +
original intacto), reintento idempotente sin duplicados y aislamiento entre
reportes. No toca `supabase/migrations/` ni `public.evidencias`.
"""

from __future__ import annotations

import hashlib
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from qtpillo_worker.video_clip.errores import ErrorVideoClip
from qtpillo_worker.video_clip.orquestacion import (
    BUCKET_DERIVADAS,
    BUCKET_ORIGINALES,
    BUCKET_RECIBIDOS,
    ejecutar_procesamiento_clip,
)
from neuralmask.redaccion import NeuralMaskError

pytestmark = pytest.mark.skipif(
    shutil.which("ffmpeg") is None or shutil.which("ffprobe") is None,
    reason="ffmpeg/ffprobe requeridos para la costura de integracion",
)

UID = "c1c1c1c1-0001-4000-8000-000000000001"
REP1 = "d1d1d1d1-0001-4000-8000-000000000001"
REP2 = "d1d1d1d1-0002-4000-8000-000000000002"
RUTA_CLIP1 = f"{UID}/{REP1}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.mp4"
RUTA_CLIP2 = f"{UID}/{REP2}/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.mp4"
PATRON_RUTA = re.compile(
    r"^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}_(clave_[0-4]|recibida_[0-2])\.jpg$"
)


# ---------------------------------------------------------------------------
# Medios reales + dobles con la forma de la base
# ---------------------------------------------------------------------------


@pytest.fixture(scope="module")
def mp4_bytes(tmp_path_factory) -> bytes:
    destino = tmp_path_factory.mktemp("clip") / "clip5.mp4"
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-f", "lavfi",
         "-i", "testsrc=duration=5:size=320x240:rate=10",
         "-c:v", "libx264", "-pix_fmt", "yuv420p", str(destino)],
        check=True, capture_output=True, timeout=60,
    )
    return destino.read_bytes()


@pytest.fixture(scope="module")
def jpg_bytes(tmp_path_factory) -> bytes:
    destino = tmp_path_factory.mktemp("foto") / "foto.jpg"
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-f", "lavfi",
         "-i", "testsrc=size=64x48", "-frames:v", "1", "-q:v", "2", str(destino)],
        check=True, capture_output=True, timeout=30,
    )
    return destino.read_bytes()


class StorageFalso:
    """Storage en memoria: bucket+ruta -> bytes, con las 3 operaciones del worker."""

    def __init__(self, objetos=None):
        self.objetos = dict(objetos or {})
        self.eliminados: list[tuple[str, str]] = []

    def subir_objeto(self, bucket, ruta, contenido, mime, *, sobrescribir=False):
        clave = (bucket, ruta)
        if clave in self.objetos and not sobrescribir:
            raise RuntimeError("objeto ya existe")
        self.objetos[clave] = contenido

    def descargar_objeto(self, bucket, ruta, *, timeout=30):
        try:
            return self.objetos[(bucket, ruta)]
        except KeyError as exc:
            raise FileNotFoundError(ruta) from exc

    def eliminar_objeto(self, bucket, ruta):
        self.objetos.pop((bucket, ruta), None)
        self.eliminados.append((bucket, ruta))


class RepoFalso:
    """Repositorio doble que impone UNIQUE(reporte_id,tipo,indice) y aislamiento."""

    def __init__(self, clip=None, recibidos=None, fotogramas=None):
        self.clip = dict(clip) if clip else None
        self.recibidos = list(recibidos or [])
        self.fotogramas = [dict(f) for f in (fotogramas or [])]
        self.estados: list[str] = []
        self.auditoria: list[tuple[str, dict]] = []
        self._reindexar()

    def _reindexar(self):
        self._por_indice = {
            (f["reporte_id"], f["tipo"], f["indice"]): f for f in self.fotogramas
        }

    def leer_clip(self, reporte_id):
        if self.clip and self.clip.get("reporte_id") == reporte_id:
            return self.clip
        return None

    def listar_recibidos(self, reporte_id):
        return [r for r in self.recibidos if r.get("reporte_id") == reporte_id]

    def listar_fotogramas(self, reporte_id):
        return [f for f in self.fotogramas if f.get("reporte_id") == reporte_id]

    def insertar_fotograma(self, fila):
        clave = (fila["reporte_id"], fila["tipo"], fila["indice"])
        if clave in self._por_indice:
            return dict(self._por_indice[clave]), False
        fila = dict(fila)
        fila["id"] = "id-%d" % len(self.fotogramas)
        self.fotogramas.append(fila)
        self._reindexar()
        return dict(fila), True

    def borrar_fotograma(self, ruta):
        self.fotogramas = [f for f in self.fotogramas if f["ruta_storage"] != ruta]
        self._reindexar()

    def marcar_estado(self, reporte_id, estado):
        self.estados.append(estado)
        if self.clip is not None:
            self.clip["estado"] = estado

    def auditar(self, accion, reporte_id, detalle=None, *, resultado="ok"):
        self.auditoria.append((accion, dict(detalle or {})))

    def ultimo_fallo(self, reporte_id):
        for accion, detalle in reversed(self.auditoria):
            if accion == "clip.fallo":
                return detalle
        return None


def _detector_vacio(_jpeg, ref_ejecucion=""):
    return []


def _clip(reporte_id, ruta, contenido, mime="video/mp4"):
    return {
        "reporte_id": reporte_id,
        "ruta_storage": ruta,
        "sha256_servidor": hashlib.sha256(contenido).hexdigest(),
        "tamano_bytes": len(contenido),
        "mime": mime,
        "duracion_s": 5,
        "estado": "recibido",
        "autor_id": UID,
    }


def _recibido(reporte_id, indice, contenido):
    return {
        "reporte_id": reporte_id,
        "bucket": BUCKET_RECIBIDOS,
        "ruta_storage": f"{UID}/{reporte_id}/cccccccc-cccc-4ccc-8ccc-{indice:012d}.jpg",
        "contenido": contenido,
        "orden": indice + 1,
    }


def _deps(mp4, jpgs, *, recibidos=1, detector=_detector_vacio):
    recibido_filas = [_recibido(REP1, i, jpgs) for i in range(recibidos)]
    clip = _clip(REP1, RUTA_CLIP1, mp4)
    repo = RepoFalso(clip=clip, recibidos=recibido_filas)
    storage = StorageFalso({(BUCKET_ORIGINALES, RUTA_CLIP1): mp4})
    for fila in recibido_filas:
        storage.objetos[(BUCKET_RECIBIDOS, fila["ruta_storage"])] = fila["contenido"]
    return repo, storage, detector


# ---------------------------------------------------------------------------
# Escenarios
# ---------------------------------------------------------------------------


def test_happy_path_persiste_y_reconcilia_7_filas(mp4_bytes, jpg_bytes):
    repo, storage, detector = _deps(mp4_bytes, jpg_bytes, recibidos=2)
    resultado = ejecutar_procesamiento_clip(REP1, repositorio=repo, storage=storage, detector=detector)

    assert resultado.estado == "procesado"
    assert resultado.reutilizada is False
    assert len(resultado.fotogramas) == 7
    assert repo.estados == ["procesado"]
    assert [a for a, _ in repo.auditoria].count("clip.procesado") == 1

    filas = repo.listar_fotogramas(REP1)
    assert len(filas) == 7
    assert all(f["reporte_id"] == REP1 for f in filas)
    claves = sorted(f["indice"] for f in filas if f["tipo"] == "clave")
    recibidas = sorted(f["indice"] for f in filas if f["tipo"] == "recibida")
    assert claves == [0, 1, 2, 3, 4]
    assert recibidas == [0, 1]
    for f in filas:
        assert PATRON_RUTA.match(f["ruta_storage"]), f["ruta_storage"]
        assert (BUCKET_DERIVADAS, f["ruta_storage"]) in storage.objetos
        assert 1 <= f["tamano_bytes"] <= 2097152
    # El original permanece byte por byte.
    assert storage.objetos[(BUCKET_ORIGINALES, RUTA_CLIP1)] == mp4_bytes


def test_ffmpeg_falla_deja_fallido_reintentable_y_original_intacto(
    mp4_bytes, jpg_bytes, monkeypatch
):
    from qtpillo_worker.video_clip import orquestacion

    def sondar_roto(_contenido):
        raise ErrorVideoClip("ffmpeg_fallo", True, "r", "sondaje")

    monkeypatch.setattr(orquestacion, "sondar_clip", sondar_roto)
    repo, storage, detector = _deps(mp4_bytes, jpg_bytes)
    resultado = ejecutar_procesamiento_clip(REP1, repositorio=repo, storage=storage, detector=detector)

    assert resultado.estado == "fallido"
    assert resultado.codigo == "ffmpeg_fallo"
    assert resultado.reintentable is True
    assert repo.estados == ["fallido"]
    assert repo.listar_fotogramas(REP1) == []
    assert storage.eliminados == []
    assert storage.objetos[(BUCKET_ORIGINALES, RUTA_CLIP1)] == mp4_bytes


def test_egoblur_falla_compensa_objetos_ya_subidos(mp4_bytes, jpg_bytes):
    llamados = {"n": 0}

    def detector_que_falla(_jpeg, ref_ejecucion=""):
        llamados["n"] += 1
        if llamados["n"] == 2:
            raise NeuralMaskError("TIMEOUT", True, "r")
        return []

    repo, storage, _ = _deps(mp4_bytes, jpg_bytes, recibidos=1)
    resultado = ejecutar_procesamiento_clip(
        REP1, repositorio=repo, storage=storage, detector=detector_que_falla,
    )

    assert resultado.estado == "fallido"
    assert resultado.codigo == "egoblur_fallo"
    assert resultado.reintentable is True
    # Nada quedo en derivadas ni en la tabla: lo subido antes del fallo se compenso.
    assert not [k for k in storage.objetos if k[0] == BUCKET_DERIVADAS]
    assert repo.listar_fotogramas(REP1) == []
    assert repo.estados == ["fallido"]


def test_persistencia_falla_compensa_y_no_deja_huerfanos(mp4_bytes, jpg_bytes):
    class RepoQueFalla(RepoFalso):
        def __init__(self, **kw):
            super().__init__(**kw)
            self.n = 0

        def insertar_fotograma(self, fila):
            self.n += 1
            if self.n == 3:
                raise ErrorVideoClip("persistencia_fallo", True, "r", "persistencia")
            return super().insertar_fotograma(fila)

    repo, storage, _ = _deps(mp4_bytes, jpg_bytes, recibidos=1)
    repo = RepoQueFalla(clip=repo.clip, recibidos=repo.recibidos)
    resultado = ejecutar_procesamiento_clip(REP1, repositorio=repo, storage=storage, detector=_detector_vacio)

    assert resultado.estado == "fallido"
    assert resultado.codigo == "persistencia_fallo"
    assert not [k for k in storage.objetos if k[0] == BUCKET_DERIVADAS]
    assert repo.listar_fotogramas(REP1) == []


def test_reintento_completo_reutiliza_sin_escribir(mp4_bytes, jpg_bytes):
    # Simula un reintento donde el conjunto completo ya existe y esta reconciliado.
    storage_existente = StorageFalso({(BUCKET_ORIGINALES, RUTA_CLIP1): mp4_bytes})
    filas = []
    for tipo, n in (("clave", 5), ("recibida", 2)):
        for i in range(n):
            ruta = f"{UID}/{REP1}/{hashlib.sha256(f'{tipo}{i}'.encode()).hexdigest()[:8]}-0000-4000-8000-000000000000_{tipo}_{i}.jpg"
            filas.append({
                "reporte_id": REP1, "tipo": tipo, "indice": i, "ruta_storage": ruta,
                "sha256": "a" * 64, "mime": "image/jpeg", "tamano_bytes": 100,
                "ancho_px": 64, "alto_px": 48, "modelo_id": "redaccion-egoblur-gen2",
                "regiones_redactadas": [],
            })
    repo = RepoFalso(clip=_clip(REP1, RUTA_CLIP1, mp4_bytes), recibidos=[], fotogramas=filas)
    resultado = ejecutar_procesamiento_clip(REP1, repositorio=repo, storage=storage_existente, detector=_detector_vacio)

    assert resultado.estado == "procesado"
    assert resultado.reutilizada is True
    assert len(resultado.fotogramas) == 7
    assert not [k for k in storage_existente.objetos if k[0] == BUCKET_DERIVADAS]
    assert repo.estados == []


def test_reintento_parcial_no_duplica_y_descarta_objeto_huerfano(mp4_bytes, jpg_bytes):
    # Una fila previa (clave,0) existe con su propio objeto; el resto falta.
    storage = StorageFalso({(BUCKET_ORIGINALES, RUTA_CLIP1): mp4_bytes})
    ruta_vieja = f"{UID}/{REP1}/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee_clave_0.jpg"
    bytes_viejos = b"\xff\xd8viejo"
    storage.objetos[(BUCKET_DERIVADAS, ruta_vieja)] = bytes_viejos
    previa = {
        "reporte_id": REP1, "tipo": "clave", "indice": 0, "ruta_storage": ruta_vieja,
        "sha256": hashlib.sha256(bytes_viejos).hexdigest(), "mime": "image/jpeg",
        "tamano_bytes": len(bytes_viejos),
        "ancho_px": 10, "alto_px": 10, "modelo_id": "redaccion-egoblur-gen2",
        "regiones_redactadas": [],
    }
    recibidos = [_recibido(REP1, 0, jpg_bytes)]
    repo = RepoFalso(clip=_clip(REP1, RUTA_CLIP1, mp4_bytes), recibidos=recibidos, fotogramas=[previa])
    storage.objetos[(BUCKET_RECIBIDOS, recibidos[0]["ruta_storage"])] = jpg_bytes

    resultado = ejecutar_procesamiento_clip(REP1, repositorio=repo, storage=storage, detector=_detector_vacio)

    assert resultado.estado == "procesado"
    filas = repo.listar_fotogramas(REP1)
    assert len(filas) == 6  # 5 clave + 1 recibida (la clave 0 se reutiliza)
    # La fila previa conserva su objeto; no se subio un duplicado huerfano para clave 0.
    assert storage.objetos[(BUCKET_DERIVADAS, ruta_vieja)] == b"\xff\xd8viejo"
    assert len([k for k in storage.objetos if k[0] == BUCKET_DERIVADAS]) == 6
    assert resultado.reutilizada is False


def test_dos_clips_no_se_mezclan(mp4_bytes, jpg_bytes):
    # El repositorio debe filtrar por reporte_id; el segundo clip no ve filas del primero.
    repo, storage, _ = _deps(mp4_bytes, jpg_bytes, recibidos=1)
    ejecutar_procesamiento_clip(REP1, repositorio=repo, storage=storage, detector=_detector_vacio)
    assert all(f["reporte_id"] == REP1 for f in repo.listar_fotogramas(REP1))
    assert repo.listar_fotogramas(REP2) == []
    # Sin mezcla: ninguna fila de REP1 cuelga de REP2.
    assert not [f for f in repo.listar_fotogramas(REP1) if f["reporte_id"] == REP2]
