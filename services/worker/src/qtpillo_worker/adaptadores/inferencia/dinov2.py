"""Adaptador offline y reproducible para DINOv2 Base."""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path
from typing import Any

REVISION_DINOV2 = "f9e44c814b77203eaa57a6bdbbd535f21ede1415"
REPOSITORIO_DINOV2 = "facebook/dinov2-base"
DIMENSION_DINOV2 = 768


class DinoV2Error(RuntimeError):
    def __init__(self, codigo: str, mensaje: str, *, reintentable: bool = False):
        super().__init__(mensaje)
        self.codigo, self.fase, self.reintentable = codigo, "generacion", reintentable


class DinoV2NoDisponible(DinoV2Error):
    pass


def validar_snapshot(model_dir: str | Path, *, revision: str = REVISION_DINOV2) -> dict[str, Any]:
    """Verifica manifiesto y archivos antes de cargar cualquier modelo."""
    root = Path(model_dir)
    manifest_path = root / "manifest.json"
    if not root.is_dir() or not manifest_path.is_file():
        raise DinoV2NoDisponible("dinov2_snapshot_invalido", "snapshot local no disponible")
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        raise DinoV2NoDisponible("dinov2_manifest_invalido", "manifiesto ilegible") from exc
    if manifest.get("repo_id") != REPOSITORIO_DINOV2 or manifest.get("revision") != revision:
        raise DinoV2NoDisponible("dinov2_revision_invalida", "revisión local no aprobada")
    if manifest.get("license") not in ("Apache-2.0", "apache-2.0"):
        raise DinoV2NoDisponible("dinov2_licencia_invalida", "licencia de snapshot inválida")
    archivos = manifest.get("files")
    if not isinstance(archivos, list) or not archivos:
        raise DinoV2NoDisponible("dinov2_manifest_invalido", "manifiesto sin archivos")
    for entrada in archivos:
        if (not isinstance(entrada, dict)
                or not isinstance(entrada.get("path"), str)
                or not isinstance(entrada.get("size"), int)
                or isinstance(entrada.get("size"), bool)
                or not isinstance(entrada.get("sha256"), str)
                or len(entrada["sha256"]) != 64):
            raise DinoV2NoDisponible("dinov2_manifest_invalido", "entrada de archivo inválida")
        ruta = (root / entrada["path"]).resolve()
        if root.resolve() not in ruta.parents or not ruta.is_file():
            raise DinoV2NoDisponible("dinov2_archivo_ausente", "archivo del snapshot ausente")
        if ruta.stat().st_size != entrada["size"]:
            raise DinoV2NoDisponible("dinov2_checksum_invalido", "tamaño del snapshot inválido")
        digest = hashlib.sha256(ruta.read_bytes()).hexdigest()
        if digest != entrada["sha256"]:
            raise DinoV2NoDisponible("dinov2_checksum_invalido", "checksum del snapshot inválido")
    return manifest


class DinoV2Inferencia:
    """Carga una instalación local una vez y expone el productor CA5."""

    def __init__(self, model_dir: str | Path, *, revision: str = REVISION_DINOV2,
                 torch_module: Any = None, processor: Any = None, model: Any = None):
        self.model_dir = Path(model_dir)
        self.revision = revision
        self.manifest = validar_snapshot(self.model_dir, revision=revision)
        self._torch = torch_module
        self._processor = processor
        self._model = model
        if self._processor is None or self._model is None:
            self._cargar_local()

    def _cargar_local(self) -> None:
        try:
            import torch
            from transformers import AutoModel
            self._torch = self._torch or torch
            self._model = self._model or AutoModel.from_pretrained(
                str(self.model_dir), local_files_only=True)
            self._model.to("cpu").eval()
        except Exception as exc:  # noqa: BLE001
            raise DinoV2NoDisponible("dinov2_carga_fallida", "no se pudo cargar snapshot local") from exc

    @staticmethod
    def _rgb(image_bytes: bytes) -> Any:
        from PIL import Image
        from neuralmask.imagen_segura import decodificar_rgb
        try:
            # Solo JPEG/PNG/WebP y dentro del techo de píxeles del worker.
            image = decodificar_rgb(image_bytes)
        except Exception as exc:  # noqa: BLE001
            raise DinoV2Error("imagen_ilegible", "imagen no legible", reintentable=True) from exc
        lado = min(image.size)
        escala = 256 / lado
        size = (round(image.width * escala), round(image.height * escala))
        image = image.resize(size, Image.Resampling.BICUBIC)
        left, top = (image.width - 224) // 2, (image.height - 224) // 2
        return image.crop((left, top, left + 224, top + 224))

    def _tensor(self, image_bytes: bytes) -> Any:
        image = self._rgb(image_bytes)
        pixels = list(image.getdata())
        values = [((float(channel) / 255.0) - mean) / std
                  for pixel in pixels for channel, mean, std in zip(
                      pixel, (0.485, 0.456, 0.406), (0.229, 0.224, 0.225))]
        tensor = self._torch.tensor(values, dtype=self._torch.float32).reshape(224, 224, 3)
        return tensor.permute(2, 0, 1)

    def producir(self, contextos: dict[str, dict[str, Any]]) -> dict[str, Any]:
        ids = list(contextos)
        if not 1 <= len(ids) <= 3:
            raise DinoV2Error("embedding_cardinalidad_invalida", "se esperan 1..3 imágenes")
        batch = self._torch.stack([self._tensor(contextos[eid]["original"]) for eid in ids])
        try:
            with self._torch.no_grad():
                salida = self._model(pixel_values=batch)
            estados = getattr(salida, "last_hidden_state", None)
            cls = estados[:, 0, :]
            cls = cls.to(dtype=self._torch.float32, device="cpu")
            norma = self._torch.linalg.vector_norm(cls, dim=1, keepdim=True)
            vectores = cls / norma
            valores = vectores.tolist()
        except DinoV2Error:
            raise
        except Exception as exc:  # noqa: BLE001
            raise DinoV2Error("embedding_inferencia_fallida", "inferencia DINOv2 fallida", reintentable=True) from exc
        if len(valores) != len(ids) or any(len(v) != DIMENSION_DINOV2 for v in valores):
            raise DinoV2Error("embedding_dimension_invalida", "salida DINOv2 incompatible")
        if any(not math.isfinite(float(x)) for v in valores for x in v):
            raise DinoV2Error("embedding_salida_invalida", "salida DINOv2 no finita")
        return {
            "embeddings": [
                {"evidencia_id": eid, "modelo_id": contextos[eid].get("modelo_id"),
                 "revision_modelo": self.revision, "embedding": vector}
                for eid, vector in zip(ids, valores)
            ],
            "metricas": {"embeddings_generados": len(ids)},
        }

    __call__ = producir


__all__ = ["REVISION_DINOV2", "REPOSITORIO_DINOV2", "DinoV2Error", "DinoV2NoDisponible",
           "validar_snapshot", "DinoV2Inferencia"]
