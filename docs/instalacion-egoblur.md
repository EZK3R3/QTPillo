# Instalación reproducible del par EgoBlur Gen2 (rostro + placa)

Guía operativa del CA `CA-neuralmask-instalacion-egoblur` + corrección
`CA-neuralmask-correccion-runtime-egoblur`: deja el blur local ejecutable
de forma reproducible en cualquier entorno de desarrollo compatible, con
el par completo rostro+placa bajo la ruta canónica `modelos/` y ejecución
homologable en el **runtime aislado oficial**.

> Estado honesto a 2026-09-11 (CA-neuralmask-correccion-runtime-egoblur):
> la inferencia homologable exige el runtime aislado
> (Python 3.12.x + egoblur==2.0.1 + torch==2.9.1 + torchvision==0.24.1,
> `3.12.x + 2.0.1 + 2.9.1 + 0.24.1`) verificado por `check.py`. Sin el
> runtime provisionado, homologación/detección/smoke cierran fail-closed
> (`MODELO_NO_DISPONIBLE`, exit 3 en smoke). El manifiesto canónico
> `modelos/MANIFIESTO.json` sigue NO_APTO a propósito (solo camino
> fail-closed); el positivo usa el operativo `modelos/MANIFIESTO.local.json`
> (ignorado por git, nunca se commitea).

No confundir con `docs/instalacion.md` (ámbito Supabase/migraciones): esa guía
sigue vigente para base de datos y no se toca desde este CA.

## 1. Requisitos del entorno compatible

| Requisito | Workspace (worker/API/MCP) | Runtime aislado EgoBlur (homologable) |
|---|---|---|
| Python | `>=3.13` (fijado en `services/worker/pyproject.toml`) | `3.12.x` (`>=3.12,<3.13` en `services/worker/runtime-egoblur/pyproject.toml`) |
| Gestor Python | `uv >=0.12` | `uv >=0.12` (mismo binario, proyecto separado) |
| Paquetes blur | `torch==2.8.0` (CPU) + `Pillow==11.3.0` — el worker **nunca** importa torch/egoblur en proceso para esta capacidad | `egoblur==2.0.1` + `torch==2.9.1` + `torchvision==0.24.1` (lock propio con hashes: `services/worker/runtime-egoblur/requirements.lock`; en Linux x86_64, `requirements.linux-cpu.lock`) |
| Comprobación | `uv lock --check` limpio en la raíz; `torch 2.8.0` intacto en `uv.lock` | `EGOBLUR_RUNTIME_DIR=<dir> <dir>/.venv/bin/python <dir>/check.py` → exit 0 + `{"ok":true,"python":"3.12.x","egoblur":"2.0.1","torch":"2.9.1","torchvision":"0.24.1"}` |
| Red | Solo para la descarga inicial del instalador; **el runtime jamás usa red** | Solo para `bootstrap.sh` (instalación del lock); inferencia/smoke con `red_aislada()` y sin sockets |

`EGOBLUR_RUNTIME_DIR` es **obligatoria y sin default oculto**: ausente →
`MODELO_NO_DISPONIBLE` reintentable en homologación, detección y smoke. El
cargador de la configuración local (`source scripts/entorno.sh worker`) la fija,
si falta, al `services/worker/runtime-egoblur` del mismo checkout, y
`--comprobar` lo muestra con origen «por defecto».
`EGOBLUR_RUNTIME_PYTHON` deriva a `<runtime-dir>/.venv/bin/python`
(`<runtime-dir>/.venv/Scripts/python.exe` en Windows); un venv creado fuera de
`<runtime-dir>` (`EGOBLUR_RUNTIME_VENV` de `bootstrap.sh`) se declara en
`EGOBLUR_RUNTIME_PYTHON`.

Windows (Git Bash): `bootstrap.sh` instala el mismo lock con sus hashes salvo
`vrs` (lectura de grabaciones VRS de Aria, sin rueda para Windows y sin uso en
`infer.py`), sin resolver dependencias de plataforma. La rueda de torch para
Windows se publica como `2.9.1+cpu`; `check.py` y la frontera comparan la versión
pública (PEP 440), así que `2.9.1+cpu` cumple `torch==2.9.1`.

Linux x86_64 (servidor y contenedor del worker): la rueda de torch de PyPI declara
los paquetes `nvidia-*` de CUDA, que `requirements.lock` no fija, y
`--require-hashes` la rechaza. `bootstrap.sh` instala allí
`requirements.linux-cpu.lock`: las mismas versiones en su rueda CPU
(`torch==2.9.1+cpu`, `torchvision==0.24.1+cpu`) desde el índice de PyTorch
(`--torch-backend cpu`), con hashes y sin CUDA. Se regenera con el comando de su
cabecera. El arranque del worker con la configuración local centralizada está en
[services/worker/README.md](../services/worker/README.md), y su imagen de
producción en [infra/contenedores](../infra/contenedores/README.md).

### 1.1. Manifiesto dual: canónico vs operativo

La instalación admite dos modos explícitos, sin convertir uno en el otro:

- **Canónico/default fail-closed**: usa `modelos/MANIFIESTO.json`, el
  sentinela versionado con campos de atestación nulos. Es el modo seguro por
  defecto: permanece `NO_APTO`, no recibe información ni rutas locales y
  homologación/smoke terminan sin habilitar el blur.
- **Local operativo explícito**: usa
  `modelos/MANIFIESTO.local.json`, ignorado por git, que contiene la
  atestación y el binding de los artefactos disponibles en el entorno local.
  Solo este modo puede producir el camino operativo positivo; nunca modifica
  ni sustituye al sentinela canónico.

| Manifiesto | Rol | Versión en git |
|---|---|---|
| `modelos/MANIFIESTO.json` (canónico) | Deliberadamente NO_APTO (tamaños/SHA nulos). Solo camino fail-closed del smoke (exit 3). **Nunca** recibe rutas personales ni hashes locales ni se usa para el positivo. | Sí (única excepción de `modelos/*` en `.gitignore`) |
| `modelos/MANIFIESTO.local.json` (operativo) | Única entrada válida para smoke positivo (exit 0), homologación real y tests reales. Contiene `tamano_bytes` + SHA-256 medidos localmente (materializado por HF-egoblur-pesos-locales). Si falta, el smoke lo re-materializa en disco midiendo los JIT, sin tocar el canónico. | No (ignorado: `modelos/*` en `.gitignore`) |

Verificar con `git status --porcelain`: no debe listar `modelos/*.jit`,
`modelos/MANIFIESTO.local.json` ni `services/worker/runtime-egoblur/.venv`.

Nota de compatibilidad (verificada 2026-09-11): `torch==2.8.0` +
`Pillow==11.3.0` resuelven e instalan sobre Python 3.13.15 con
`uv lock` + `uv sync --frozen --all-packages` en verde (`uv 0.12.13`,
`uv lock --check` limpio, `torch 2.8.0` importable). El proveedor oficial
(facebookresearch/EgoBlur) declara soporte Python 3.10–3.12; la combinación
del proyecto sobre 3.13 queda así verificada a nivel de resolución e
instalación — la homologación del blur sigue bloqueada por T1 (sin pesos).

## 2. Fuentes oficiales (T1)

- Repo oficial: `facebookresearch/EgoBlur` (modelos Gen2 `ego_blur_face_gen2.jit`
  y `ego_blur_lp_gen2.jit`, licencia `Apache-2.0`).
- Obtención: descarga manual con aceptación en el sitio oficial de Project Aria
  (herramienta EgoBlur). No existe URL directa/SHA-256/tamaño publicados:
  **no se registra ningún valor sin medirlo localmente**.
- Por artefacto, el operador debe atestar únicamente en
  `modelos/MANIFIESTO.local.json` (nunca en el canónico):
  `origen.{fuente,evidencia,verificada:true}`, `url_directa` (`https://` o
  `file://` transitoria para medición), `tamano_bytes` (>0), `sha256`
  (64 hex minúsculas), `licencia.{spdx=Apache-2.0,evidencia_url,verificada:true}`,
  `version=gen2`, `formato=jit`, `runtime.nombre=egoblur-jit`.
- Un mirror solo se acepta con `origen.tipo=excepcional` +
  `aprobacion_excepcional` completa (`aprobada:true`, `aprobada_por`,
  `fecha` ISO, `evidencia`).
- Par homologado del proyecto, medido de la descarga oficial
  (`ego_blur_face_gen2.zip` y `ego_blur_lp_gen2.zip`) el 2026-09-26:

  | artefacto | archivo oficial | bytes | SHA-256 |
  |---|---|---|---|
  | rostro | `ego_blur_face_gen2.jit` | 419 594 295 | `2ba183ff74a66752f6457846efb4379b351727d1c9eaef461ed4be8db18cc2e8` |
  | placa | `ego_blur_lp_gen2.jit` | 419 594 103 | `1d6b3fc37fce4158d3b7d4a364290cfeeccc86a9cd84a376c443d560f11497f4` |

  `scripts/instalar_egoblur.sh` (`pnpm worker:egoblur:instalar`) solo instala
  archivos idénticos a este par (`PAR_HOMOLOGADO` de
  `services/worker/scripts/instalar_egoblur.py`) y después corre el smoke, que
  atesta el operativo `MANIFIESTO.local.json`. El canónico sigue siendo el
  sentinela `NO_APTO`. Si Meta publica otro par, se homologa en un ciclo nuevo y
  se actualiza esta tabla junto con `PAR_HOMOLOGADO`.

## 3. Instalación paso a paso

```bash
# 0) Entorno reproducible (desde la raíz del repo)
python -m pip install uv==0.12.12
uv sync --frozen --all-packages --all-extras

# 0b) Runtime aislado EgoBlur (requiere python3.12 en PATH; con red solo aquí)
export EGOBLUR_RUNTIME_DIR=$(pwd)/services/worker/runtime-egoblur
bash services/worker/runtime-egoblur/bootstrap.sh
# Esperado: exit 0 + {"ok":true,"python":"3.12.x","egoblur":"2.0.1",
#   "torch":"2.9.1","torchvision":"0.24.1"}. Instala requirements.lock
# (requirements.linux-cpu.lock en Linux x86_64), con hashes, en
# <runtime-dir>/.venv sin tocar el workspace global.

# 1) Validar el manifiesto (no toca disco fuera de stdout)
python3 services/worker/scripts/descargar_egoblur.py \
  --check-only --manifiesto ./modelos/MANIFIESTO.json
# Esperado NO APTA (canónico a propósito): exit 2, {"estado":"no_apto","fallos":[...]}
# Para el operativo local:
python3 services/worker/scripts/descargar_egoblur.py \
  --check-only --manifiesto ./modelos/MANIFIESTO.local.json
# Esperado con par real: exit 0. Si el local falta, el smoke lo
# re-materializa (§3b); nunca se edita el canónico a mano con valores locales.

# 2) Provisionar/reutilizar el par completo (solo con el manifiesto operativo)
#    El canónico NO_APTO no se completa ni se usa para provisionar.
python3 services/worker/scripts/descargar_egoblur.py \
  --provision --artefacto todos \
  --manifiesto ./modelos/MANIFIESTO.local.json --out-dir ./modelos
# Esperado: exit 0 y ambos
#   modelos/egoblur-gen2-rostro.jit + modelos/egoblur-gen2-placa.jit
# Reejecutar es idempotente: {"reutilizado":true} sin redescargar.

# 3) Smoke real sin red, vía runtime aislado (ambos artefactos, par atómico)
EGOBLUR_RUNTIME_DIR=$(pwd)/services/worker/runtime-egoblur \
python3 services/worker/scripts/smoke_egoblur.py \
  --manifiesto ./modelos/MANIFIESTO.local.json --modelos-dir ./modelos \
  --artefacto todos
# Esperado APTA: exit 0, una línea por artefacto con
# {"estado":"homologado","bytes_ok":true,"salida_valida":true,
#  "smoke_ok":true,"homologado":true,"runtime":{"nombre":"egoblur-jit",...}}
# Camino fail-closed (canónico): mismo comando con MANIFIESTO.json → exit 3.
```

### 3b. Materialización del operativo local (si falta)

Si `./modelos/MANIFIESTO.local.json` no existe y ambos JIT están en
`--modelos-dir`, el smoke lo crea midiendo `tamano_bytes` + SHA-256 por
streaming y atestando `origen`/`licencia` (Apache-2.0), sin tocar
`MANIFIESTO.json` y sin commitearlo (ignorado por `.gitignore`). Si falta
algún JIT, el smoke sale 3 con `MODELO_NO_DISPONIBLE` sin crear nada.

Reglas que el instalador impone y esta guía no negocia:

- La vía canónica es **siempre `--artefacto todos`**. `--artefacto rostro|placa`
  es solo diagnóstico: emite `advertencia: parcial-diagnostico-no-valida` y
  jamás constituye instalación válida ni habilita el blur.
- Provisión **atómica con rollback**: ambos artefactos se descargan a `*.tmp`,
  se verifican (tamaño + SHA-256 por streaming) y **solo si los dos verifican**
  se respaldan los destinos previos a `*.bak` y se hace `os.replace()` a
  `modelos/`. Si falla cualquier reemplazo: exit 1, se restauran los destinos
  previos desde `*.bak`, se eliminan los `*.tmp` (y los `*.bak` ya
  consumados), nunca queda par mezclado y el par anterior queda intacto.
- `modelos/*.jit` **nunca se commitea** (ver `.gitignore`): solo
  `modelos/MANIFIESTO.json` se versiona. Verificar con
  `git status --porcelain` (no debe listar pesos).
- Variables de entorno (defaults; overrides solo por despliegue):
  `MODELOS_DIR` (`./modelos`), `NEURALMASK_EGOBLUR_BACKEND=egoblur-jit`,
  `NEURALMASK_EGOBLUR_VERSION=gen2`, `NEURALMASK_EGOBLUR_MANIFIESTO`,
  `NEURALMASK_EGOBLUR_ROSTRO_JIT`, `NEURALMASK_EGOBLUR_PLACA_JIT`,
  `NEURALMASK_EGOBLUR_TIMEOUT_MS=15000`.

## 4. Verificación (sales y contratos)

| Comando | Verde | Rojo (fail-closed) |
|---|---|---|
| `--check-only` (canónico) | — (nunca exit 0) | exit 2 `estado:no_apto` + `fallos[{artefacto,campo,codigo}]` |
| `--provision --artefacto todos` | exit 0, ambos JIT verifican `verificar_bytes()` | exit 1, destinos previos intactos, sin `*.tmp` |
| `smoke_egoblur.py --manifiesto MANIFIESTO.local.json --artefacto todos` (vía `EGOBLUR_RUNTIME_DIR`) | exit 0, ambos `homologado` | exit 3, `no_homologado` con `MODELO_NO_DISPONIBLE` (ausente/pendiente/sin runtime) o `SALIDA_INVALIDA` (alterado/mezcla) |
| `smoke_egoblur.py --manifiesto MANIFIESTO.json` (canónico) | — (nunca exit 0) | exit 3, ambos `no_homologado` |

La vía canónica del smoke es **siempre `--artefacto todos`**.
`--artefacto rostro|placa` es solo diagnóstico: emite por stderr
`advertencia: parcial-diagnostico-no-valida` y jamás constituye
instalación válida ni habilita el blur (sin activación parcial: un solo
JIT homologado → exit 3 global).

Tests de no-regresión (sintéticos + sonda no-sensible; fotos reales jamás en repo):

```bash
python3 -m pytest services/worker/tests/test_egoblur_homologacion.py \
  services/worker/tests/test_egoblur_runtime_aislado.py -q
```

Con par real + runtime aislado (solo entorno operativo, vía
`MODELOS_DIR`, `NEURALMASK_EGOBLUR_MANIFIESTO` y `EGOBLUR_RUNTIME_DIR`),
los tests de `test_egoblur_runtime_aislado.py` ejercitan el positivo real
(ambos JIT + sonda no-sensible → homologado); sin esos activos hacen skip
elegante sin marcar fail.

Observabilidad segura: logs solo vía `log_neuralmask()` con
`artefacto/campo/codigo` o `sha16` truncado (`[:16]+"…"`). Jamás PII, texto de
placa, bbox, imagen, URL, hash completo ni secretos.

## 5. Reproducción en segundo entorno

1. Checkout limpio + cambios de este CA.
2. Seguir §3 al pie de la letra (`bootstrap.sh` con el lock aislado,
   JIT verificados contra el operativo, local re-materializado si falta),
   sin pasos manuales extra.
3. Comparar: mismas versiones (`3.12.x + 2.0.1 + 2.9.1 + 0.24.1` según
   `check.py`), mismos `tamano_bytes` + `SHA-256` por artefacto (solo
   `sha16` truncado en logs), mismas rutas
   `modelos/egoblur-gen2-{rostro,placa}.jit`, mismo smoke operativo exit 0.
4. Contraprueba de no-estado-oculto:
   ```bash
   MODELOS_DIR=/tmp/modelos-vacio python3 services/worker/scripts/smoke_egoblur.py \
     --manifiesto ./modelos/MANIFIESTO.local.json --modelos-dir /tmp/modelos-vacio \
     --artefacto todos; echo exit=$?
   # Esperado: exit 3, ambos no_homologado (MODELO_NO_DISPONIBLE):
   # sin la instalación, el runtime permanece inactivo; no hay cache oculta.
   ```

## 6. Pendientes declarados (no se ocultan)

- **T1 — Atestación del manifiesto operativo**: pendiente de operador con
  acceso a la descarga oficial (medir tamaño+SHA-256 y registrar
  fuente/evidencia/licencia por artefacto) exclusivamente en
  `modelos/MANIFIESTO.local.json`. `modelos/MANIFIESTO.json` no es un objetivo
  pendiente: permanece versionado, incompleto y fail-closed como sentinela;
  `--check-only` sobre él sale 2 y el smoke sale 3. Nada de esto habilita el
  blur por el modo canónico.
- **T2 — `uv.lock`**: resuelto y verificado 2026-09-11 —
  `services/worker/pyproject.toml` fija `torch==2.8.0` + `Pillow==11.3.0`,
  `uv.lock` regenerado con `uv lock` (Python 3.13.15, `uv 0.12.13`) y
  `uv sync --frozen --all-packages` + `uv lock --check` en verde;
  `pyproject.toml` + `uv.lock` se versionan juntos.
- **T5 — Segundo entorno**: pendiente de repetir la instalación operativa
  explícita del punto anterior en otro entorno; el procedimiento es el de §5 y
  el criterio es el del CA §6. El sentinela canónico no se provisiona ni se
  completa en ese proceso.

## 7. Tabla de fallos seguros (qué sale y qué hacer)

| Síntoma | Código | Qué hacer (sin secretos) |
|---|---|---|
| Campo del manifiesto operativo pendiente | `MODELO_NO_DISPONIBLE` | Materializar/medir `MANIFIESTO.local.json`; no editar ni completar el canónico |
| Mezcla de versiones / formato ajeno / backend distinto | `SALIDA_INVALIDA` | Unificar a `gen2`/`jit`/`egoblur-jit`; parcial = NO_APTA |
| Pesos ausentes / runtime sin torch | `MODELO_NO_DISPONIBLE` | Ejecutar §3 (instalador pre-activación); el runtime nunca descarga |
| `EGOBLUR_RUNTIME_DIR` ausente o sin `.venv`/binario | `MODELO_NO_DISPONIBLE` (reintentable) | Exportar `EGOBLUR_RUNTIME_DIR` al runtime de §0b; sin default oculto |
| Runtime con versiones distintas de `3.12.x + 2.0.1 + 2.9.1 + 0.24.1` | `MODELO_NO_DISPONIBLE` (reintentable) | Reejecutar `bootstrap.sh` (lock con hashes); no mezclar con el workspace |
| `MANIFIESTO.local.json` ausente | `MODELO_NO_DISPONIBLE` + instrucción de materialización | El smoke lo re-materializa solo si ambos JIT existen (§3b); si falta un JIT, proveer el par |
| Salida no-ScriptedInstances / clases ajenas / NaN / texto-OCR | `SALIDA_INVALIDA` | Revisar JIT (no reserializar) y reejecutar `--provision --artefacto todos`; el par anterior sigue intacto |
| JIT alterado o corrupto | `SALIDA_INVALIDA` | Reejecutar `--provision --artefacto todos`; el par anterior sigue intacto |
| Provisión conjunta con un fallo (descarga, verificación o publicación) | exit 1 `no_provisionado` | Revisar el artefacto fallido; nada fue reemplazado (rollback desde `*.bak` si falló la publicación); reintentar el par |
| Timeout de inferencia | `TIMEOUT` (reintentable) | Reintentar; revisar `NEURALMASK_EGOBLUR_TIMEOUT_MS` y recursos CPU |
| Cualquier intento de red en runtime/smoke | `SALIDA_INVALIDA` | No hay red legítima en runtime: solo el instalador usa red pre-activación |

## 8. Fuera de alcance (próximos CAs)

Plate Recognizer y sus secretos, evaluación PWA (fotos, recalls, latencias,
calibración de umbrales — `UMBRALES_VERSION=v1-provisional` queda como
referencia), despliegue remoto, Supabase remoto e integración live completa.
Este CA no solicita secretos, no instala Plate Recognizer y no hace despliegue
remoto ni integración live.
