"""Pruebas del contrato de snapshot local DINOv2 CA5."""

import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1] / "src"))

from qtpillo_worker.adaptadores.inferencia.dinov2 import (  # noqa: E402
    DinoV2NoDisponible,
    REVISION_DINOV2,
    REPOSITORIO_DINOV2,
    validar_snapshot,
)


class TestDinoV2Snapshot(unittest.TestCase):
    def test_valida_revision_licencia_y_checksum(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            pesos = root / "weights.bin"
            pesos.write_bytes(b"offline-model")
            manifest = {
                "repo_id": REPOSITORIO_DINOV2,
                "revision": REVISION_DINOV2,
                "license": "Apache-2.0",
                "files": [{
                    "path": pesos.name,
                    "size": pesos.stat().st_size,
                    "sha256": hashlib.sha256(pesos.read_bytes()).hexdigest(),
                }],
            }
            (root / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
            self.assertEqual(validar_snapshot(root)["revision"], REVISION_DINOV2)

    def test_rechaza_revision_no_aprobada(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "manifest.json").write_text(json.dumps({
                "repo_id": REPOSITORIO_DINOV2,
                "revision": "otra-revision",
                "license": "Apache-2.0",
                "files": [{"path": "weights.bin"}],
            }), encoding="utf-8")
            (root / "weights.bin").write_bytes(b"weights")
            with self.assertRaisesRegex(DinoV2NoDisponible, "revisión"):
                validar_snapshot(root)

    def test_rechaza_manifest_sin_tamano_o_checksum(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "weights.bin").write_bytes(b"weights")
            (root / "manifest.json").write_text(json.dumps({
                "repo_id": REPOSITORIO_DINOV2,
                "revision": REVISION_DINOV2,
                "license": "Apache-2.0",
                "files": [{"path": "weights.bin"}],
            }), encoding="utf-8")
            with self.assertRaisesRegex(DinoV2NoDisponible, "entrada"):
                validar_snapshot(root)


if __name__ == "__main__":
    unittest.main()
