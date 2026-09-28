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

## Runtime en contenedor

El `runtime_python` de la frontera es el **envoltorio Docker versionado**
`runtime_python_docker.py`. No se instala Python 3.6 ni un venv en el host: el
child corre dentro de la imagen `qtpillo-catnet-py36-full` (linux/amd64).

**Prerrequisitos:** Docker con emulación `linux/amd64` y la imagen construida
localmente. La receta de la imagen vive **fuera del repo**
(`QTPillo-corpus/cat-net/provision/{Dockerfile,README.md}`) y no se versiona;
ver también `infra/contenedores/README.md`.

**Configuración (entorno):**

| Variable | Default | Descripción |
|---|---|---|
| `CATNET_RUNTIME_PYTHON` | `${CATNET_RUNTIME_DIR}/runtime_python_docker.py` | Envoltorio versionado. |
| `CATNET_DOCKER_IMAGE` | — (requerida) | Imagen del runtime. Dev: tag local; producción: digest inmutable `@sha256:…`. |
| `CATNET_DOCKER_CPUS` | `4` | Tope de CPU del contenedor. |
| `CATNET_DOCKER_MEMORY` | `8g` | Tope de memoria del contenedor. |

Sin `CATNET_DOCKER_IMAGE`, docker ausente o imagen ausente el productor falla
cerrado con `contenedor_no_disponible` (medición `recurso_no_accesible`).

**Montajes y aislamiento.** El envoltorio lee `pesos` y `source_dir` del mismo
payload que recibe el child y monta esos paths, más el `runtime_dir`, en la
**misma ruta absoluta** dentro del contenedor, en solo lectura. El contenedor
arranca con `-w <source_dir>` porque el upstream resuelve
`experiments/CAT_full.yaml` relativo al cwd. Flags fijos: `--platform
linux/amd64 --network none --read-only --tmpfs /tmp:rw,size=512m` y
`PYTHONDONTWRITEBYTECODE=1`/`MPLCONFIGDIR=/tmp/matplotlib`.

**Timeout con liberación.** El padre envía `CATNET_CHILD_TIMEOUT_MS` por entorno
en cada llamada; el contenedor ejecuta `timeout -s KILL <max(1, ms/1000 - 5)>`
(margen de arranque de 5 s), de modo que el contenedor muere **antes** que el
plazo del padre. Exit 124 sin JSON → causa `timeout`.

**Contrato del envoltorio.** Se invoca como
`runtime_python_docker.py <script>` con el payload JSON por stdin y emite una
línea JSON por stdout:

- salida del child: reenvía su última línea JSON y propaga su exit;
- `{"ok": false, "codigo": "timeout", "detalle": {...}}` si el contenedor agota
  su `timeout`; el `detalle` trae `ancho_px`/`alto_px` del JPEG intentado,
  `memoria_disponible` y `timeout_ms`;
- `{"ok": false, "codigo": "memoria_insuficiente", "detalle": {...}}` si el
  contenedor recibe SIGKILL (exit 137, típicamente OOM; el `timeout` interno
  sale 124, por eso es distinguible);
- `{"ok": false, "codigo": "contenedor_no_disponible"}` si docker/imagen no están;
- `{"ok": false, "codigo": "salida_invalida"}` con payload inválido o child sin JSON;
- `{"ok": false, "codigo": "fallo_interno"}` ante otro fallo interno.

## Runtime en la imagen del worker

En producción el runtime aprobado viaja dentro de la imagen del worker
(`infra/contenedores/worker.Dockerfile`), sin Docker ni privilegios: el sistema de
archivos de una imagen `python:3.6-slim-buster` con torch `1.1.0` y torchvision
`0.3.0` CPU (más jpegio, torch_dct, yacs y el resto de dependencias del commit
autorizado, con versiones fijadas) se copia en `/opt/catnet/root`, y
`/opt/catnet/python` (`infra/contenedores/catnet-python.sh`) lo ejecuta con su
propio cargador y `--library-path`, de modo que sus bibliotecas no alcanzan a los
procesos que lance. Hace lo mismo que el envoltorio Docker: entra en
`CATNET_SOURCE_DIR` (el upstream resuelve `experiments/CAT_full.yaml` relativo al
directorio de trabajo), sin escribir bytecode y con la caché de matplotlib en `/tmp`.
La frontera lo recibe en `CATNET_RUNTIME_PYTHON` y aplica su propio timeout al
proceso; el tope de memoria es el del contenedor del worker. La imagen corre
`check.py` al construirse, y la atestación se hace con
`--runtime-python /opt/catnet/python`.

Los negativos de `smoke_catnet.py --live` son propios del contenedor (imagen Docker
inexistente); con este runtime se ejecutan los chequeos estáticos y la inferencia
real (`_inferencia_live`, directa y por pedazos, con `--repetir 2`).

## Medición por pedazos

Cuando el lado mayor del JPEG supera **1024 px**, el shim no corre el modelo
sobre la imagen completa: recorta el **tensor upstream** `(RGB + DCTvol)` en
pedazos fijos de **1024×1024** — sin solape, en orden fila-mayor (y exterior, x
interior), con pegado simple —, corre el mismo forward por pedazo y pega un
único mapa completo. La imagen **nunca** se reencoda: el recorte es del tensor,
alineado a 8 px (RGB es un recorte de píxeles y `DCTvol` se calcula por posición
desde los coeficientes indexados por bloque), equivalente exacto a correr el
upstream sobre el recorte.

- El mapa conserva la resolución del upstream: **1/4 de la entrada** (`ESCALA_MAPA`).
- La memoria queda acotada por pedazo (≈ 1 GiB a 1024²) en vez de crecer con la
  imagen completa (≈ 1 GiB por megapíxel).
- Con lado mayor ≤ 1024 el camino es el de siempre, sin división, y el mapa es
  idéntico al actual.
- Pedazo, umbral, orden y pegado son **fijos y re-atestados**: no se configuran
  por entorno; un cambio exige re-atestar el shim.
- La costura entre pedazos es un límite conocido: sin solape puede partir una
  zona sospechosa.

El tope duro por evidencia es **150 s** (`TIMEOUT_MS_POR_EVIDENCIA`, techo en
`FronteraCATNet.inferir`): una imagen extrema que no entra aun con pedazos queda
no-medible con causa estable más tamaño intentado y memoria disponible, sin
caídas del ejecutor y sin valores inventados.

## Provisión y atestación

El código y los pesos **no** se versionan. Se obtienen con el provisionador:

```
python services/worker/scripts/provisionar_catnet.py --check-only
python services/worker/scripts/provisionar_catnet.py --provision
```

`provisionar_catnet.py` descarga a *staging*, verifica tamaño/SHA-256 y publica
atómicamente. El worker y este child **nunca** descargan ni acceden a red.

La atestación local la materializa `atestar_catnet.py`: mide los artefactos
reales, escribe `modelos/CATNET_MANIFIESTO.local.json` (ignorado por Git) y el
marcador `.catnet_source.json` del checkout, y re-ejecuta `--check-only`.

```
uv run --frozen python services/worker/scripts/atestar_catnet.py \
    --aprobador "<responsable>" \
    --tarball-codigo /ruta/CAT-Net.tar.gz
```

`codigo_sha256` es **TOFU**: se mide del tarball local (`--tarball-codigo`) o del
archive del commit autorizado (los archives de GitHub se regeneran; conservá el
tarball del corpus para re-provisionar). El `runtime_freeze` se toma de
`check.py` por el envoltorio o de `--freeze-json`. `--aprobador` es obligatorio y
el script nunca versiona nada.

El sentinela versionado `modelos/CATNET_MANIFIESTO.json` es deliberadamente
`NO_APTO`: sin URL/fuente, tamaño, SHA-256, evidencia de licencia, aprobador y
revisión exacta, el productor queda desactivado y no se descarga ni carga nada.
El manifiesto local **nunca** se versiona.

Además del checkout y los pesos, el manifiesto local debe atestar el
`runtime_freeze` (Python `3.6.x`, torch `1.1.0`, torchvision `0.3.0`, CPU-only).
La frontera padre lo **exige** antes de inferir: ausente o vacío → CAT
desactivado con `runtime_no_verificado`; presente pero discordante →
`dependencia_incompatible`. `check.py` imprime el objeto exacto a copiar en ese
campo.

También debe atestar el SHA-256 del shim versionado (`shim_sha256`).
`catnet_shim.py` es **código propio del repo** (no se descarga); es el único
lugar que conoce la API del upstream fijado (`CAT_full_v2`,
`softmax(dim=0)[1]`). La frontera padre (`catnet.py`) y `provisionar_catnet.py`
comparan el hash del archivo contra el manifiesto; una discrepancia o ausencia
deja CAT-Net desactivado con `revision_no_autorizada`.

**Obligación del operador:** al cambiar `catnet_shim.py` —o cualquier revisión
del upstream— hay que re-atestar con
`atestar_catnet.py --forzar --aprobador "<responsable>" --tarball-codigo <CAT-Net.tar.gz>`:
el `shim_sha256` previo queda stale y el productor falla cerrado con
`revision_no_autorizada` hasta la re-atestación. La división por pedazos es parte
del shim: este cambio exige `--forzar` antes de medir y la secuencia
`--forzar → check-only → smoke --live --repetir 2`. El sentinela versionado nunca
se rellena y permanece `NO_APTO`.

## Smoke operativo (`smoke_catnet.py`)

Smoke opt-in con una línea JSON por chequeo (exit 0 apto / 3 algún fallo / 2
error de configuración). Los chequeos estáticos no requieren Docker: verifican
`check_only`, la carga del manifiesto, el `runtime_freeze` y el envoltorio. El
camino `--live` (requiere Docker, imagen y pesos) ejecuta `check.py` por el
envoltorio, dos inferencias reales sobre JPEG sintéticos deterministas (256×256
sin división y 1152×1152 por pedazos), la reproducibilidad exacta (`--repetir 2`)
de ambos caminos y negativos (imagen Docker inexistente → `contenedor_no_disponible`;
JPEG corrupto → error seguro sin mapa; manifiesto ausente → `revision_no_autorizada`).

```
uv run --frozen python services/worker/scripts/smoke_catnet.py --live --repetir 2
```

**Secuencia operativa completa:**

```
atestar_catnet.py --forzar --aprobador "<responsable>" --tarball-codigo <CAT-Net.tar.gz>
provisionar_catnet.py --check-only
smoke_catnet.py --live --repetir 2
```

El `--forzar` aplica cuando el manifiesto local ya existe. Los scripts proveen
el timeout del child al envoltorio (`CATNET_CHILD_TIMEOUT_MS`), así que no se
necesita definir ningún timeout por entorno: solo `CATNET_DOCKER_IMAGE`.

## Verificación operativa (`check.py`)

`check.py` es un paso operativo **manual** previo a habilitar el productor:
ejecutado por el envoltorio (dentro del contenedor) imprime una línea JSON y
sale 0 solo si el runtime es exactamente Python `3.6.x`, torch `1.1.0`,
torchvision `0.3.0`, CPU-only y con las dependencias del freeze presentes. No se
invoca desde la suite normal ni desde el CI. El padre tampoco lo ejecuta en cada
corrida: exige, antes de inferir, que el `runtime_freeze` atestado en el
manifiesto local declare exactamente esas versiones.

## Contrato child

Éxito (exactamente estas claves):

```json
{"ok": true, "revision_codigo": "...", "revision_pesos_sha256": "...",
 "indicador": 0.0, "area_sospechosa_pct": 0.0, "mapa_png_b64": "...",
 "ancho_px": 0, "alto_px": 0, "duracion_ms": 0.0}
```

`ancho_px`/`alto_px` son las dimensiones del **mapa PNG emitido** — el upstream
devuelve el mapa a 1/4 de la entrada y el PNG nunca supera `mapa_max_lado_px` —,
nunca las de la imagen de entrada.

Fallo: `{"ok": false, "codigo": "<código cerrado>"}`.

Campos extra, NaN/Inf, dimensiones inválidas, PNG > 2 MiB, revisión/hash
discordantes o salida no JSON son `salida_invalida`.

## Entradas evaluables

Solo originales **JPEG** válidos. PNG, WebP, HEIC u otro formato quedan
`no_evaluable/formato_no_soportado_catnet`: recompromirlos a JPEG fabricaría la
huella de compresión que CAT-Net pretende medir.
