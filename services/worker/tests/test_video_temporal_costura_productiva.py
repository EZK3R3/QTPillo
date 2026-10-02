"""T6 — costura productiva del generador de video temporal (CA-backoffice-visor-secuencia).

Usa ffmpeg 9.0.2 REAL + PIL (redacción por fotograma) con un detector doble (sin EgoBlur JIT). Reproduce la costura:
clip real → descarga verificada → decodificación por frames → anonimización fail-closed → re-encode libx264 faststart
→ subida al bucket temporal → `listo` con `expira_en`. Sin red ni base: repositorio y Storage dobles.
"""

from __future__ import annotations

import datetime
import hashlib
import json
import shutil
import subprocess
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

import pytest

from qtpillo_worker.video_temporal import (
    BUCKET_ORIGINALES,
    BUCKET_TEMPORALES,
    DependenciasVideoTemporal,
    generar_video_temporal,
)

SOLICITUD = "44444444-4444-4444-8444-444444444444"
REPORTE = "22222222-2222-4222-8222-222222222222"
RUTA_ORIGINAL = f"uid/{REPORTE}/clip.mp4"
RUTA_TEMPORAL = f"uid/{REPORTE}/temp_temporal.mp4"

pytestmark = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg no disponible")


def _clip_de_prueba() -> bytes:
    """mp4 real de 2 s con `testsrc` (cajas de colores) y sin audio."""
    with tempfile.TemporaryDirectory(prefix="qtpillo-clip-") as directorio:
        salida = Path(directorio) / "clip.mp4"
        subprocess.run(
            ["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=10:duration=2",
             "-c:v", "libx264", "-pix_fmt", "yuv420p", str(salida)],
            shell=False, check=True, capture_output=True, timeout=120,
        )
        return salida.read_bytes()


@dataclass
class RepoFalso:
    clip: dict
    solicitud: dict = field(default_factory=lambda: {
        "id": SOLICITUD, "reporte_id": REPORTE, "ruta_storage": RUTA_TEMPORAL,
        "estado": "pendiente", "intento_n": 1,
    })
    objetivos: list = field(default_factory=list)
    listos: list = field(default_factory=list)
    fallidos: list = field(default_factory=list)
    auditorias: list = field(default_factory=list)

    def leer_solicitud(self, solicitud_id):
        return self.solicitud

    def marcar_generando(self, solicitud_id):
        pass

    def leer_clip(self, reporte_id):
        return self.clip

    def listar_objetivos(self, reporte_id):
        return self.objetivos

    def marcar_listo(self, solicitud_id, *, sha256, tamano_bytes, expira_en):
        self.listos.append((sha256, tamano_bytes, expira_en))

    def marcar_fallido(self, solicitud_id, codigo, *, reintentable=False):
        self.fallidos.append(codigo)

    def listar_vencidos(self):
        return []

    def borrar(self, solicitud_id):
        pass

    def auditar(self, accion, reporte_id, detalle, *, resultado="ok"):
        self.auditorias.append((accion, resultado))


@dataclass
class StorageFalso:
    objetos: dict = field(default_factory=dict)
    subidas: list = field(default_factory=list)

    def descargar_objeto(self, bucket, ruta, *, timeout=30):
        return self.objetos[(bucket, ruta)]

    def subir_objeto(self, bucket, ruta, contenido, mime, *, sobrescribir=False):
        self.subidas.append((bucket, ruta, contenido))
        self.objetos[(bucket, ruta)] = contenido

    def eliminar_objeto(self, bucket, ruta):
        self.objetos.pop((bucket, ruta), None)


class DetectorVacio:
    """Detector doble: ninguna detección (paridad con 'sin rostros ni placas')."""

    def detectar(self, jpeg, ref_ejecucion=""):
        return []


def _probar_mp4(contenido: bytes) -> dict:
    with tempfile.TemporaryDirectory(prefix="qtpillo-probe-") as directorio:
        ruta = Path(directorio) / "out.mp4"
        ruta.write_bytes(contenido)
        proc = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration,format_name",
             "-show_entries", "stream=codec_name,width,height", "-of", "json", str(ruta)],
            shell=False, capture_output=True, timeout=60,
        )
        assert proc.returncode == 0, proc.stderr
        return json.loads(proc.stdout.decode())


def test_costura_genera_mp4_real_anonimizado_y_listo() -> None:
    original = _clip_de_prueba()
    repo = RepoFalso(clip={
        "reporte_id": REPORTE, "ruta_storage": RUTA_ORIGINAL,
        "sha256_servidor": hashlib.sha256(original).hexdigest(), "duracion_s": 2.0, "autor_id": "uid",
    })
    storage = StorageFalso(objetos={(BUCKET_ORIGINALES, RUTA_ORIGINAL): original})
    deps = DependenciasVideoTemporal(
        repositorio=repo, storage=storage, detector=DetectorVacio(),
        reloj=lambda: datetime.datetime(2026, 9, 15, 12, 0, tzinfo=datetime.UTC),
    )
    resultado = generar_video_temporal(SOLICITUD, deps)
    assert resultado["estado"] == "listo", resultado
    assert storage.subidas and storage.subidas[0][0] == BUCKET_TEMPORALES
    mp4 = storage.subidas[0][2]
    informe = _probar_mp4(mp4)
    assert informe["format"]["format_name"].startswith("mov")
    assert float(informe["format"]["duration"]) > 1.0
    assert informe["streams"][0]["codec_name"] == "h264"
    sha, tamano, expira = repo.listos[0]
    assert sha == hashlib.sha256(mp4).hexdigest() and tamano == len(mp4)
    assert expira == datetime.datetime(2026, 9, 15, 12, 15, tzinfo=datetime.UTC)
    assert ("clip.video_listo", "ok") in repo.auditorias
    assert not repo.fallidos


def test_costura_sha_mismatch_falla_sin_generar() -> None:
    original = _clip_de_prueba()
    repo = RepoFalso(clip={
        "reporte_id": REPORTE, "ruta_storage": RUTA_ORIGINAL,
        "sha256_servidor": "ab" * 32, "duracion_s": 2.0, "autor_id": "uid",
    })
    storage = StorageFalso(objetos={(BUCKET_ORIGINALES, RUTA_ORIGINAL): original})
    resultado = generar_video_temporal(SOLICITUD, DependenciasVideoTemporal(repositorio=repo, storage=storage))
    assert resultado["estado"] == "fallido" and resultado["codigo"] == "clip_no_verificable"
    assert storage.subidas == []
