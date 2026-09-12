# Pruebas del componente

Pruebas unitarias de señales, normalización, pesos, vetos, omisiones y agregación. Fixtures sintéticas de imágenes/perfiles; salida validada contra resultado_antifraude.v1. Sin base ni red.

La suite es ejecutable con `python3 -m pytest -q` o `python3 -m unittest discover -s tests -p 'test_*.py'`. Usa únicamente fixtures deterministas en memoria y valida la salida contra Pydantic y JSON Schema. También cubre la composición pública y el outcome incompleto. No cubre señales reales, modelos, embeddings, runtime, Storage, persistencia ni calibración.
