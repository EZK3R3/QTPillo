#!/usr/bin/env python3
"""Provisiona o verifica el snapshot local inmutable de DINOv2 CA5."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import tempfile
from pathlib import Path

# Keep the command's import surface small: check-only must not import torch or
# transformers.  The adapter imports those libraries only when it loads a
# model, not while validating a local manifest.
from qtpillo_worker.adaptadores.inferencia.dinov2 import (
    REPOSITORIO_DINOV2, REVISION_DINOV2, validar_snapshot,
)


def _manifiesto(root: Path) -> dict:
    archivos = []
    for path in sorted(p for p in root.rglob("*") if p.is_file() and p.name != "manifest.json"):
        archivos.append({"path": str(path.relative_to(root)), "size": path.stat().st_size,
                         "sha256": hashlib.sha256(path.read_bytes()).hexdigest()})
    return {"repo_id": REPOSITORIO_DINOV2, "revision": REVISION_DINOV2,
            "license": "Apache-2.0", "files": archivos}


def check_only(model_dir: Path) -> int:
    try:
        validar_snapshot(model_dir)
    except Exception:
        return 1
    return 0


def provision(model_dir: Path) -> int:
    model_dir.parent.mkdir(parents=True, exist_ok=True)
    if model_dir.exists():
        try:
            validar_snapshot(model_dir)
            return 0
        except Exception:
            pass
    staging = Path(tempfile.mkdtemp(prefix=f".{model_dir.name}.", dir=model_dir.parent))
    try:
        from huggingface_hub import snapshot_download
        snapshot_download(REPOSITORIO_DINOV2, revision=REVISION_DINOV2,
                          local_dir=str(staging))
        manifest = _manifiesto(staging)
        (staging / "manifest.json").write_text(
            json.dumps(manifest, indent=2, sort_keys=True), encoding="utf-8")
        validar_snapshot(staging)
        if model_dir.exists():
            shutil.rmtree(model_dir)
        os.replace(staging, model_dir)
        return 0
    except Exception:
        shutil.rmtree(staging, ignore_errors=True)
        return 1


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model-dir", default=os.environ.get("DINOV2_MODELO_DIR", ""))
    parser.add_argument("--check-only", action="store_true")
    parser.add_argument("--provision", action="store_true")
    args = parser.parse_args()
    if not args.model_dir or args.check_only == args.provision:
        parser.error("indique exactamente --check-only o --provision y --model-dir")
    root = Path(args.model_dir)
    return check_only(root) if args.check_only else provision(root)


if __name__ == "__main__":
    raise SystemExit(main())
