"""Pruebas de carga estrictamente local del adaptador DINOv2."""

import hashlib
import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from types import ModuleType, SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parents[1] / "src"))

from qtpillo_worker.adaptadores.inferencia.dinov2 import (  # noqa: E402
    DinoV2Inferencia,
    REPOSITORIO_DINOV2,
    REVISION_DINOV2,
)


def _snapshot(root: Path) -> None:
    weights = root / "weights.bin"
    weights.write_bytes(b"weights")
    (root / "manifest.json").write_text(json.dumps({
        "repo_id": REPOSITORIO_DINOV2,
        "revision": REVISION_DINOV2,
        "license": "Apache-2.0",
        "files": [{"path": "weights.bin", "size": 7,
                   "sha256": hashlib.sha256(b"weights").hexdigest()}],
    }), encoding="utf-8")


class _Model:
    def to(self, device):
        assert device == "cpu"
        return self

    def eval(self):
        return self


def test_carga_modelo_solo_desde_ruta_local():
    llamadas = []
    transformers = ModuleType("transformers")
    transformers.AutoModel = SimpleNamespace(
        from_pretrained=lambda path, **kwargs: llamadas.append(("model", path, kwargs)) or _Model()
    )
    torch = ModuleType("torch")
    with TemporaryDirectory() as directory:
        root = Path(directory)
        _snapshot(root)
        instance = DinoV2Inferencia.__new__(DinoV2Inferencia)
        instance.model_dir = root
        instance.revision = REVISION_DINOV2
        instance._torch = None
        instance._processor = None
        instance._model = None
        instance.manifest = {"revision": REVISION_DINOV2}
        with patch.dict(sys.modules, {"torch": torch, "transformers": transformers}):
            instance._cargar_local()
    assert [item[0] for item in llamadas] == ["model"]
    assert all(item[1] == str(root) for item in llamadas)
    assert all(item[2] == {"local_files_only": True} for item in llamadas)


def test_snapshot_alterado_falla_cerrado_antes_de_cargar():
    with TemporaryDirectory() as directory:
        root = Path(directory)
        _snapshot(root)
        (root / "weights.bin").write_bytes(b"tampered")
        try:
            DinoV2Inferencia(root, torch_module=object(), processor=object(), model=object())
        except Exception as exc:
            assert getattr(exc, "codigo", "") == "dinov2_checksum_invalido"
        else:
            raise AssertionError("snapshot alterado aceptado")
