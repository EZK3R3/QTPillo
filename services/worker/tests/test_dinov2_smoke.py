"""Smoke offline opt-in contra el snapshot real provisionado localmente."""

import os

import pytest


@pytest.mark.model
def test_dinov2_snapshot_real_reproduce_vector():
    model_dir = os.environ.get("DINOV2_MODELO_DIR")
    if not model_dir:
        pytest.skip("DINOV2_MODELO_DIR no configurado")
    pytest.importorskip("PIL")
    from PIL import Image
    from io import BytesIO

    from qtpillo_worker.adaptadores.inferencia.dinov2 import DinoV2Inferencia

    image = Image.new("RGB", (256, 256), (17, 31, 47))
    stream = BytesIO()
    image.save(stream, format="PNG")
    contextos = {"11111111-1111-4111-8111-111111111111": {
        "original": stream.getvalue(),
        "modelo_id": "22222222-2222-4222-8222-222222222222",
    }}
    adapter = DinoV2Inferencia(model_dir)
    first = adapter(contextos)["embeddings"][0]
    second = adapter(contextos)["embeddings"][0]
    assert first["revision_modelo"] == adapter.revision
    assert len(first["embedding"]) == 768
    assert first["embedding"] == pytest.approx(second["embedding"], abs=1e-6)
