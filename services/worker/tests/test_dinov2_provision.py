"""Pruebas del provisionador offline e inmutable de DINOv2."""

import hashlib
import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parents[1] / "src"))
sys.path.insert(0, str(Path(__file__).parents[1] / "scripts"))

from descargar_dinov2 import _manifiesto, check_only, provision  # noqa: E402
from qtpillo_worker.adaptadores.inferencia.dinov2 import (  # noqa: E402
    REPOSITORIO_DINOV2,
    REVISION_DINOV2,
)


def _snapshot(root: Path, content: bytes = b"offline-model") -> None:
    weights = root / "weights.bin"
    weights.write_bytes(content)
    manifest = {
        "repo_id": REPOSITORIO_DINOV2,
        "revision": REVISION_DINOV2,
        "license": "Apache-2.0",
        "files": [{
            "path": weights.name,
            "size": len(content),
            "sha256": hashlib.sha256(content).hexdigest(),
        }],
    }
    (root / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")


def test_check_only_no_descarga_y_reutiliza_snapshot_valido():
    with TemporaryDirectory() as directory:
        root = Path(directory) / "snapshot"
        root.mkdir()
        _snapshot(root)
        with patch.dict(sys.modules, {"huggingface_hub": SimpleNamespace(
            snapshot_download=lambda **_: (_ for _ in ()).throw(AssertionError("red no permitida"))
        )}):
            assert check_only(root) == 0
            assert provision(root) == 0


def test_provision_fallido_conserva_instalacion_previa():
    with TemporaryDirectory() as directory:
        parent = Path(directory)
        target = parent / "snapshot"
        target.mkdir()
        marker = target / "previous.bin"
        marker.write_bytes(b"previous")
        (target / "manifest.json").write_text("{}", encoding="utf-8")

        def fail_download(*_args, **_kwargs):
            raise RuntimeError("download failed")

        with patch.dict(sys.modules, {"huggingface_hub": SimpleNamespace(
            snapshot_download=fail_download
        )}):
            assert provision(target) == 1
        assert marker.read_bytes() == b"previous"


def test_manifiesto_cierra_tamano_y_sha256():
    with TemporaryDirectory() as directory:
        root = Path(directory)
        (root / "a.bin").write_bytes(b"a")
        manifest = _manifiesto(root)
        assert manifest["revision"] == REVISION_DINOV2
        assert manifest["files"] == [{
            "path": "a.bin", "size": 1,
            "sha256": hashlib.sha256(b"a").hexdigest(),
        }]
