# Instalación reproducible del par EgoBlur Gen2 (rostro + placa)

Guía operativa del CA `CA-neuralmask-instalacion-egoblur`: deja el blur local
ejecutable de forma reproducible en cualquier entorno de desarrollo compatible,
con el par completo rostro+placa bajo la ruta canónica `modelos/`.

> Estado honesto a 2026-09-11 (base `60ce47b`): la instalación está
> **NO APTA (fail-closed)** porque las fuentes oficiales exigen descarga manual
> con aceptación de licencia y no publican URL directa/SHA-256/tamaño. Este
> documento describe el procedimiento completo y qué falta para declararla APTA,
> sin inventar ningún valor. El runtime permanece inactivo hasta entonces.

No confundir con `docs/instalacion.md` (ámbito Supabase/migraciones): esa guía
sigue vigente para base de datos y no se toca desde este CA.

## 1. Requisitos del entorno compatible

| Requisito | Valor | Comprobación |
|---|---|---|
| Python | `>=3.13` (fijado en `services/worker/pyproject.toml`) | `python3 --version` |
| Gestor Python | `uv >=0.12` (verificado con `0.12.13`; ver `docs/instalacion.md`) | `uv --version` |
| Runtime blur | `torch==2.8.0` (CPU, `map_location="cpu"`) + `Pillow==11.3.0` | `python3 -c "import torch; from PIL import Image"` |
| SO/arch | Los declarados por el proyecto como desarrollo compatible | — |
| Red | Solo para la descarga inicial del instalador; **el runtime jamás usa red** | smoke con `red_aislada()` |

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
- Por artefacto, el operador debe atestar en `modelos/MANIFIESTO.json`:
  `origen.{fuente,evidencia,verificada:true}`, `url_directa` (`https://` o
  `file://` transitoria para medición), `tamano_bytes` (>0), `sha256`
  (64 hex minúsculas), `licencia.{spdx=Apache-2.0,evidencia_url,verificada:true}`,
  `version=gen2`, `formato=jit`, `runtime.nombre=egoblur-jit`.
- Un mirror solo se acepta con `origen.tipo=excepcional` +
  `aprobacion_excepcional` completa (`aprobada:true`, `aprobada_por`,
  `fecha` ISO, `evidencia`).

## 3. Instalación paso a paso

```bash
# 0) Entorno reproducible (desde la raíz del repo)
python -m pip install uv==0.12.12
uv sync --frozen --all-packages --all-extras

# 1) Validar el manifiesto (no toca disco fuera de stdout)
python3 services/worker/scripts/descargar_egoblur.py \
  --check-only --manifiesto ./modelos/MANIFIESTO.json
# Esperado APTA: exit 0, {"estado":"apto",...}
# Esperado NO APTA (estado actual): exit 2, {"estado":"no_apto","fallos":[...]}

# 2) Provisionar el par completo (única vía de obtención de pesos)
python3 services/worker/scripts/descargar_egoblur.py \
  --provision --artefacto todos \
  --manifiesto ./modelos/MANIFIESTO.json --out-dir ./modelos
# Esperado: exit 0 y ambos
#   modelos/egoblur-gen2-rostro.jit + modelos/egoblur-gen2-placa.jit
# Reejecutar es idempotente: {"reutilizado":true} sin redescargar.

# 3) Smoke real sin red (ambos artefactos)
python3 services/worker/scripts/smoke_egoblur.py \
  --manifiesto ./modelos/MANIFIESTO.json --modelos-dir ./modelos \
  --artefacto todos
# Esperado APTA: exit 0, una línea por artefacto con
# {"estado":"homologado","bytes_ok":true,"salida_valida":true,
#  "smoke_ok":true,"homologado":true,"runtime":{"nombre":"egoblur-jit"}}
```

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
| `--check-only` | exit 0 `estado:apto` | exit 2 `estado:no_apto` + `fallos[{artefacto,campo,codigo}]` |
| `--provision --artefacto todos` | exit 0, ambos JIT verifican `verificar_bytes()` | exit 1, destinos previos intactos, sin `*.tmp` |
| `smoke_egoblur.py --artefacto todos` | exit 0, ambos `homologado` | exit 3, `no_homologado` con `MODELO_NO_DISPONIBLE` (ausente/pendiente) o `SALIDA_INVALIDA` (alterado/mezcla) |

Tests de no-regresión (sintéticos + fixture crudo; fotos reales jamás en repo):

```bash
python3 -m pytest services/worker/tests/test_egoblur_provision.py \
  services/worker/tests/test_egoblur_homologacion.py -q
```

Observabilidad segura: logs solo vía `log_neuralmask()` con
`artefacto/campo/codigo` o `sha16` truncado (`[:16]+"…"`). Jamás PII, texto de
placa, bbox, imagen, URL, hash completo ni secretos.

## 5. Reproducción en segundo entorno

1. Checkout limpio de `60ce47b` + cambios de este CA.
2. Seguir §3 al pie de la letra, sin pasos manuales extra.
3. Comparar: mismas versiones (`torch`, `Pillow` según `uv.lock`), mismos
   `tamano_bytes` + `SHA-256` por artefacto, mismas rutas
   `modelos/egoblur-gen2-{rostro,placa}.jit`, mismo smoke exit 0.
4. Contraprueba de no-estado-oculto:
   ```bash
   MODELOS_DIR=/tmp/modelos-vacio python3 services/worker/scripts/smoke_egoblur.py \
     --manifiesto ./modelos/MANIFIESTO.json --modelos-dir /tmp/modelos-vacio \
     --artefacto todos; echo exit=$?
   # Esperado: exit 3, ambos no_homologado (MODELO_NO_DISPONIBLE):
   # sin la instalación, el runtime permanece inactivo; no hay cache oculta.
   ```

## 6. Pendientes declarados (no se ocultan)

- **T1 — Atestación del manifiesto**: pendiente de operador con acceso a la
  descarga oficial (medir tamaño+SHA-256 y registrar fuente/evidencia/licencia
  por artefacto). Hasta entonces `modelos/MANIFIESTO.json` queda NO_APTO,
  `--check-only` sale 2 y el smoke sale 3. Nada de esto habilita el blur.
- **T2 — `uv.lock`**: resuelto y verificado 2026-09-11 —
  `services/worker/pyproject.toml` fija `torch==2.8.0` + `Pillow==11.3.0`,
  `uv.lock` regenerado con `uv lock` (Python 3.13.15, `uv 0.12.13`) y
  `uv sync --frozen --all-packages` + `uv lock --check` en verde;
  `pyproject.toml` + `uv.lock` se versionan juntos.
- **T5 — Segundo entorno**: pendiente del punto anterior; el procedimiento es
  el de §5 y el criterio es el del CA §6.

## 7. Tabla de fallos seguros (qué sale y qué hacer)

| Síntoma | Código | Qué hacer (sin secretos) |
|---|---|---|
| Campo del manifiesto pendiente | `MODELO_NO_DISPONIBLE` | Completar el campo indicado en `fallos[].campo`; no inventar valores |
| Mezcla de versiones / formato ajeno / backend distinto | `SALIDA_INVALIDA` | Unificar a `gen2`/`jit`/`egoblur-jit`; parcial = NO_APTA |
| Pesos ausentes / runtime sin torch | `MODELO_NO_DISPONIBLE` | Ejecutar §3 (instalador pre-activación); el runtime nunca descarga |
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
