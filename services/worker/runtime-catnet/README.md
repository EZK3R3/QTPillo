# runtime-catnet

Runtime aislado y **aprobado** de CAT-Net v2 para la etapa `splicing` de
PixelGuard (CA9). El worker Python 3.13 **nunca** importa `torch` ni CAT-Net:
lo invoca por subprocess con una línea JSON por stdin/stdout, CPU-only y sin
red.

## Runtime aprobado

El upstream fijado exige:

| Componente   | Versión exacta |
|--------------|----------------|
| Python       | `3.6.x`        |
| torch        | `1.1.0`        |
| torchvision  | `0.3.0`        |
| Código       | `mjkwon2021/CAT-Net@331b8059c3f55efec1d9075de79dd153413f2061` |
| Pesos        | `CAT_full_v2.pth.tar` |

Cualquier otra combinación queda `dependencia_incompatible` y desactiva el
productor. No se usa rama flotante, `latest`, v1 ni DCT-only.

## Instalación

```
python3.6 -m venv services/worker/runtime-catnet/.venv
services/worker/runtime-catnet/.venv/bin/pip install torch==1.1.0 torchvision==0.3.0
# más las dependencias congeladas que documente el manifiesto local
```

El código y los pesos **no** se versionan. Se obtienen con el provisionador:

```
python services/worker/scripts/provisionar_catnet.py --check-only
python services/worker/scripts/provisionar_catnet.py --provision
```

`provisionar_catnet.py` descarga a *staging*, verifica tamaño/SHA-256 y publica
atómicamente. El worker y este child **nunca** descargan ni acceden a red.

## Atestación local

La ejecución real requiere `modelos/CATNET_MANIFIESTO.local.json` (ignorado por
Git). El sentinela versionado `modelos/CATNET_MANIFIESTO.json` es
deliberadamente `NO_APTO`: sin URL/fuente, tamaño, SHA-256, evidencia de
licencia, aprobador y revisión exacta, el productor queda desactivado y no se
descarga ni carga nada.

Además del checkout y los pesos, el manifiesto local debe atestar el
`runtime_freeze` (Python `3.6.x`, torch `1.1.0`, torchvision `0.3.0`,
CPU-only). La frontera padre lo **exige** antes de inferir: ausente o vacío
→ CAT desactivado con `runtime_no_verificado`; presente pero discordante
→ `dependencia_incompatible`. `check.py` imprime el objeto exacto a copiar en
ese campo.

También debe atestar el SHA-256 del
shim versionado (`shim_sha256`). `catnet_shim.py` es **código propio del repo**
(no se descarga); es el único lugar que conoce la API del upstream fijado
(`CAT_full_v2`, `softmax(dim=0)[1]`). La frontera padre (`catnet.py`) y
`provisionar_catnet.py` comparan el hash del archivo contra el manifiesto; una
discrepancia o ausencia deja CAT-Net desactivado con `revision_no_autorizada`.

**Obligación del operador:** al cambiar `catnet_shim.py` —o cualquier revisión
del upstream— hay que recalcular su SHA-256
(`shasum -a 256 services/worker/runtime-catnet/catnet_shim.py`) y actualizar
`modelos/CATNET_MANIFIESTO.local.json` antes de provisionar. El sentinela
versionado nunca se rellena y permanece `NO_APTO`.

## Verificación operativa (`check.py`)

`check.py` es un paso operativo **manual** previo a habilitar el productor:
ejecutado con el intérprete aislado imprime una línea JSON y sale 0 solo si el
runtime es exactamente Python `3.6.x`, torch `1.1.0`, torchvision `0.3.0`,
CPU-only y con las dependencias del freeze presentes. No se invoca desde la
suite normal ni desde el CI. El padre tampoco lo ejecuta en cada corrida:
exige, antes de inferir, que el `runtime_freeze` atestado en el manifiesto
local declare exactamente esas versiones. Uso:

```
services/worker/runtime-catnet/.venv/bin/python services/worker/runtime-catnet/check.py
```

## Contrato child

Éxito (exactamente estas claves):

```json
{"ok": true, "revision_codigo": "...", "revision_pesos_sha256": "...",
 "indicador": 0.0, "area_sospechosa_pct": 0.0, "mapa_png_b64": "...",
 "ancho_px": 0, "alto_px": 0, "duracion_ms": 0.0}
```

Fallo: `{"ok": false, "codigo": "<código cerrado>"}`.

Campos extra, NaN/Inf, dimensiones inválidas, PNG > 2 MiB, revisión/hash
discordantes o salida no JSON son `salida_invalida`.

## Entradas evaluables

Solo originales **JPEG** válidos. PNG, WebP, HEIC u otro formato quedan
`no_evaluable/formato_no_soportado_catnet`: recompromirlos a JPEG fabricaría la
huella de compresión que CAT-Net pretende medir.
