"""Voz de QTPillo: texto en español → fonemas IPA estilo espeak-ng → ids del modelo Piper.

La voz del producto es `es_ES-carlfm-x_low` (espeak `es`, 16 kHz); el G2P también reproduce la variante `es-419`.

| módulo | hace |
|---|---|
| `normalizacion` | `normalizar(texto)`: números, fechas, horas, placas, siglas, léxico, abreviaturas, URL y símbolos |
| `fonetica` | `fonemizar(texto_normalizado, voz)`: G2P propio en Python puro que reproduce espeak-ng `es` y `es-419` |
| `piper` | `cargar_config`, `ids_fonemas`, `dividir_frases` y `preparar(texto, config)` → `FrasePreparada` |
| `motor` | síntesis con el modelo de la voz en ONNX Runtime |

Ningún módulo del paquete depende de espeak-ng ni de phonemizer (GPL-3): espeak solo se usa fuera del producto, como
referencia de desarrollo, para regenerar los corpus dorados de las pruebas
(`services/api/herramientas/voz_referencia.py`).
Este `__init__` no importa nada: cada módulo carga lo suyo al usarse.
"""
