#!/usr/bin/env bash
# =============================================================================
# QTPillo · cargador único de la configuración local (Git Bash, Linux, macOS)
#
# La configuración con secretos vive FUERA de git, en un solo directorio (QTPILLO_ENV_DIR;
# por defecto la raíz del repositorio, o la del árbol principal desde un worktree) y repartida por uso:
#
#   .env.supabase-deploy.local   CLI de Supabase: ref, token de acceso, contraseña y pooler de postgres
#   .env.supabase-runtime.local  URL y claves del proyecto y URLs de los roles de servicio
#                                (qtpillo_worker, qtpillo_api, qtpillo_simulador)
#   .env.api.local               API de custodia: clave del recibo, clave privada de firma, calendarios OTS
#   .env.remota.local            secretos de los proveedores remotos del worker (INNTI_DEV_API_KEY,
#                                OPENCODE_GO_API_KEY, NEURALMASK_PLATE_RECOGNIZER_TOKEN); el perfil api
#                                toma de aquí solo INNTI_DEV_API_KEY (motor del asistente)
#   .env.worker.local            parámetros del worker sin secretos (id, entorno, modelos, NeuralMask,
#                                NeuroCNT, CAT-Net, tiempos)
#   .env.mcp.local               servidor MCP (opcional)
#   .env.web-e2e.local           usuarios de prueba de los e2e de apps/web
#   .env.smtp.local              SMTP propio de Auth (Resend): SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS,
#                                SMTP_REMITENTE, SMTP_NOMBRE. Solo lo carga el perfil auth, que además toma
#                                de .env.supabase-deploy.local solo el ref y el token de acceso
#                                (infra/supabase-remoto/configurar_auth.py)
#   .env.cloudflare.local        Cloudflare R2 del dataset: CLOUDFLARE_API_TOKEN (cuenta, solo para
#                                infra/cloudflare-r2/configurar_r2.py), CLOUDFLARE_ACCOUNT_ID, R2_BUCKET,
#                                R2_LOCATION_HINT, R2_ACCESS_KEY_ID y R2_SECRET_ACCESS_KEY (token de objetos del
#                                worker) y QTPILLO_DATASET_SAL. Lo carga el perfil cloudflare; el perfil worker
#                                toma de aquí todo salvo CLOUDFLARE_API_TOKEN
#
# La plantilla con TODOS los nombres es `.env.example` (versionada, sin valores).
#
# Uso:
#   source scripts/entorno.sh <perfil>        exporta las variables del perfil en la shell actual
#   bash scripts/entorno.sh --comprobar <perfil>   lista qué variables hay y cuáles faltan (sin valores)
#   bash scripts/entorno.sh --dir                  imprime el directorio de configuración resuelto
#
# Perfiles: deploy | remoto | api | mcp | simulador | worker | e2e | auth | cloudflare | todo
#
# Reglas:
#   - Nunca imprime valores. Nunca ejecuta el contenido de los archivos (sin eval ni source).
#   - Un perfil puede tomar de un archivo solo las variables que necesita (`_qtp_parciales`): la API
#     local no recibe los demás secretos de los proveedores del worker.
#   - Una variable que ya existe en el proceso tiene prioridad sobre la del archivo.
#   - Tolera finales de línea CRLF, comillas simples o dobles y el prefijo `export`.
#   - `${NOMBRE}` se sustituye por el valor ya definido (proceso o línea anterior), como en
#     `.env.example` (`${MODELOS_DIR}/…`); sin definir queda literal. Entre comillas simples no
#     se sustituye nada, y `$(…)`, las comillas invertidas y `$NOMBRE` sin llaves nunca se interpretan.
# =============================================================================

_qtp_raiz="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

_qtp_tiene_env() { [ -f "$1/.env.supabase-runtime.local" ] || [ -f "$1/.env.supabase-deploy.local" ]; }

# Directorio de configuración: QTPILLO_ENV_DIR; la raíz del repo si tiene archivos de
# configuración; en un worktree de git, la raíz del árbol principal si los tiene; si no,
# `.temp/QTPillo-env` (convención previa de pgtap_remoto.sh) o la raíz.
qtp_env_dir() {
  local comun principal
  if [ -n "${QTPILLO_ENV_DIR:-}" ]; then printf '%s\n' "$QTPILLO_ENV_DIR"; return 0; fi
  if _qtp_tiene_env "$_qtp_raiz"; then printf '%s\n' "$_qtp_raiz"; return 0; fi
  comun="$(git -C "$_qtp_raiz" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)"
  if [ -n "$comun" ]; then
    principal="$(cd "$(dirname "$comun")" 2>/dev/null && pwd)"
    if [ -n "$principal" ] && [ "$principal" != "$_qtp_raiz" ] && _qtp_tiene_env "$principal"; then
      printf '%s\n' "$principal"; return 0
    fi
  fi
  if [ -d "$_qtp_raiz/.temp/QTPillo-env" ]; then printf '%s\n' "$_qtp_raiz/.temp/QTPillo-env"; return 0; fi
  printf '%s\n' "$_qtp_raiz"
}

# Archivos por perfil (en orden: los posteriores no pisan a los anteriores ni al proceso).
_qtp_archivos() {
  case "$1" in
    deploy)    echo ".env.supabase-deploy.local" ;;
    remoto)    echo ".env.supabase-deploy.local .env.supabase-runtime.local" ;;
    api)       echo ".env.supabase-runtime.local .env.api.local" ;;
    mcp)       echo ".env.supabase-runtime.local .env.api.local .env.mcp.local" ;;
    simulador) echo ".env.supabase-runtime.local" ;;
    worker)    echo ".env.supabase-runtime.local .env.remota.local .env.worker.local" ;;
    e2e)       echo ".env.web-e2e.local" ;;
    auth)      echo ".env.smtp.local" ;;
    cloudflare) echo ".env.cloudflare.local" ;;
    todo)      echo ".env.supabase-deploy.local .env.supabase-runtime.local .env.api.local .env.remota.local .env.worker.local .env.mcp.local .env.web-e2e.local" ;;
    *)         return 1 ;;
  esac
}

# Archivos de los que un perfil toma solo algunas variables: «archivo:VAR1,VAR2» separados por espacio.
_qtp_parciales() {
  case "$1" in
    api)  echo ".env.remota.local:INNTI_DEV_API_KEY" ;;
    auth) echo ".env.supabase-deploy.local:SUPABASE_PROJECT_REF,SUPABASE_ACCESS_TOKEN" ;;
    # El worker exporta el dataset con el token de objetos; el token de cuenta queda solo en el perfil cloudflare.
    worker|todo) echo ".env.cloudflare.local:CLOUDFLARE_ACCOUNT_ID,R2_BUCKET,R2_ACCESS_KEY_ID,R2_SECRET_ACCESS_KEY,QTPILLO_DATASET_SAL" ;;
    *)    echo "" ;;
  esac
}

# Variables obligatorias por perfil (las opcionales no bloquean).
_qtp_obligatorias() {
  case "$1" in
    deploy)    echo "SUPABASE_PROJECT_REF SUPABASE_ACCESS_TOKEN SUPABASE_DB_PASSWORD SUPABASE_POOL" ;;
    remoto)    echo "SUPABASE_PROJECT_REF SUPABASE_POOL" ;;
    api)       echo "SUPABASE_URL SUPABASE_ANON_KEY SUPABASE_SERVICE_ROLE_KEY SUPABASE_API_DB_URL QTPILLO_API_RECIBO_CLAVE" ;;
    mcp)       echo "SUPABASE_URL SUPABASE_API_DB_URL" ;;
    simulador) echo "SUPABASE_URL SUPABASE_ANON_KEY QTPILLO_SIMULADOR_DB_URL" ;;
    worker)    echo "QTPILLO_WORKER_ID QTPILLO_DATABASE_URL SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY QTPILLO_ENTORNO DINOV2_MODELO_DIR" ;;
    e2e)       echo "E2E_SUPABASE_URL E2E_VALIDADOR_EMAIL E2E_VALIDADOR_PASSWORD E2E_ADMIN_EMAIL E2E_ADMIN_PASSWORD" ;;
    auth)      echo "SUPABASE_PROJECT_REF SUPABASE_ACCESS_TOKEN SMTP_HOST SMTP_PORT SMTP_USER SMTP_PASS SMTP_REMITENTE SMTP_NOMBRE" ;;
    cloudflare) echo "CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID R2_BUCKET" ;;
    todo)      echo "" ;;
  esac
}

_qtp_opcionales() {
  case "$1" in
    auth)   echo "QTPILLO_SUPABASE_REFS_PERMITIDOS" ;;
    cloudflare) echo "R2_LOCATION_HINT R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY QTPILLO_DATASET_SAL QTPILLO_CLOUDFLARE_CUENTAS_PERMITIDAS" ;;
    api)    echo "QTPILLO_FIRMA_PRIVADA_PATH OTS_CALENDARS QTPILLO_SUPABASE_REFS_PERMITIDOS QTPILLO_JWT_ALGORITMOS QTPILLO_ASISTENTE_HABILITADO INNTI_DEV_API_KEY QTPILLO_ASISTENTE_BASE_URL QTPILLO_ASISTENTE_MODELO QTPILLO_ASISTENTE_RAZONAMIENTO" ;;
    mcp)    echo "QTPILLO_MCP_API_KEY QTPILLO_MCP_TRANSPORTE QTPILLO_FIRMA_PRIVADA_PATH QTPILLO_SUPABASE_REFS_PERMITIDOS" ;;
    worker) echo "MODELOS_DIR NEURALMASK_EGOBLUR_ROSTRO_JIT NEURALMASK_EGOBLUR_PLACA_JIT NEURALMASK_EGOBLUR_MANIFIESTO NEURALMASK_EGOBLUR_TIMEOUT_MS EGOBLUR_RUNTIME_DIR EGOBLUR_RUNTIME_PYTHON INNTI_DEV_API_KEY OPENCODE_GO_API_KEY NEURALMASK_PLATE_RECOGNIZER_TOKEN NEUROCNT_VLM_HABILITADO NEUROCNT_VLM_BASE_URL NEUROCNT_VLM_MODELO_ID NEUROCNT_EVALUADOR_HABILITADO NEUROCNT_EVALUADOR_BASE_URL NEUROCNT_EVALUADOR_MODELO_ID NEUROCNT_CONSULTA_HABILITADA DATASET_VERSION_INICIAL WORKER_CONCURRENCY WORKER_LOG_LEVEL QTPILLO_EXPORTACION_HABILITADA QTPILLO_EXPORTACION_LIMITE CLOUDFLARE_ACCOUNT_ID R2_BUCKET R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY QTPILLO_DATASET_SAL" ;;
    *)      echo "" ;;
  esac
}

# Sustituye cada ${NOMBRE} por el valor ya definido y deja el resultado en _QTP_EXPANDIDO (sin
# subshell). Pura sustitución de texto: el valor sustituido no se vuelve a expandir.
_qtp_expandir() {
  local resto="$1" salida="" nombre antes patron='\$\{([A-Za-z_][A-Za-z0-9_]*)\}'
  while [[ "$resto" =~ $patron ]]; do
    nombre="${BASH_REMATCH[1]}"
    antes="${resto%%"${BASH_REMATCH[0]}"*}"
    if [ -n "${!nombre:-}" ]; then salida+="$antes${!nombre}"; else salida+="$antes${BASH_REMATCH[0]}"; fi
    resto="${resto#*"${BASH_REMATCH[0]}"}"
  done
  _QTP_EXPANDIDO="$salida$resto"
}

# Lee KEY=VALOR de un archivo sin ejecutarlo; exporta solo lo que el proceso no define.
# Con un segundo argumento («VAR1,VAR2») ignora cualquier otra variable del archivo.
# Deja en _QTP_ORIGEN_<KEY> el archivo del que salió cada variable (para --comprobar).
_qtp_cargar_archivo() {
  local archivo="$1" permitidas="${2:-}" linea clave valor literal
  [ -f "$archivo" ] || return 0
  while IFS= read -r linea || [ -n "$linea" ]; do
    linea="${linea%$'\r'}"
    linea="${linea#"${linea%%[![:space:]]*}"}"
    case "$linea" in ''|'#'*) continue ;; esac
    linea="${linea#export }"
    case "$linea" in *=*) ;; *) continue ;; esac
    clave="${linea%%=*}"
    clave="${clave%"${clave##*[![:space:]]}"}"
    [[ "$clave" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    if [ -n "$permitidas" ]; then case ",$permitidas," in *",$clave,"*) ;; *) continue ;; esac; fi
    valor="${linea#*=}"
    valor="${valor#"${valor%%[![:space:]]*}"}"
    valor="${valor%"${valor##*[![:space:]]}"}"
    literal=0
    if [[ "$valor" == \"*\" && ${#valor} -ge 2 ]]; then valor="${valor:1:${#valor}-2}"
    elif [[ "$valor" == \'*\' && ${#valor} -ge 2 ]]; then valor="${valor:1:${#valor}-2}"; literal=1
    fi
    if [ -z "${!clave+x}" ] || [ -z "${!clave}" ]; then
      if [ "$literal" -eq 0 ] && [[ "$valor" == *'${'* ]]; then _qtp_expandir "$valor"; valor="$_QTP_EXPANDIDO"; fi
      [ -n "$valor" ] || continue
      export "$clave=$valor"
      printf -v "_QTP_ORIGEN_$clave" '%s' "${archivo##*/}"
    fi
  done < "$archivo"
}

# Ruta que entiende un proceso nativo (Python en Windows): `cygpath -m` en Git Bash, igual en el resto.
_qtp_ruta_nativa() {
  if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s\n' "$1"; fi
}

# Valores derivados y por defecto (no secretos) de cada perfil.
_qtp_derivados() {
  case "$1" in
    worker|todo)
      if [ -z "${QTPILLO_DATABASE_URL:-}" ] && [ -n "${SUPABASE_DB_URL:-}" ]; then
        export QTPILLO_DATABASE_URL="$SUPABASE_DB_URL"; _QTP_ORIGEN_QTPILLO_DATABASE_URL="SUPABASE_DB_URL"
      fi
      if [ -z "${QTPILLO_WORKER_ID:-}" ]; then
        local anfitrion; anfitrion="$(hostname 2>/dev/null | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9-')"
        export QTPILLO_WORKER_ID="worker-local-${anfitrion:-equipo}"; _QTP_ORIGEN_QTPILLO_WORKER_ID="por defecto"
      fi
      if [ -z "${QTPILLO_ENTORNO:-}" ]; then export QTPILLO_ENTORNO="desarrollo"; _QTP_ORIGEN_QTPILLO_ENTORNO="por defecto"; fi
      if [ -z "${DINOV2_MODELO_DIR:-}" ] && [ -n "${HOME:-}" ]; then
        export DINOV2_MODELO_DIR; DINOV2_MODELO_DIR="$(_qtp_ruta_nativa "$HOME/.qtpillo/modelos/dinov2-base")"
        _QTP_ORIGEN_DINOV2_MODELO_DIR="por defecto"
      fi
      # infer.py y check.py del runtime aislado salen del mismo checkout que la frontera del worker.
      if [ -z "${EGOBLUR_RUNTIME_DIR:-}" ] && [ -d "$_qtp_raiz/services/worker/runtime-egoblur" ]; then
        export EGOBLUR_RUNTIME_DIR; EGOBLUR_RUNTIME_DIR="$(_qtp_ruta_nativa "$_qtp_raiz/services/worker/runtime-egoblur")"
        _QTP_ORIGEN_EGOBLUR_RUNTIME_DIR="por defecto"
      fi
      ;;
  esac
  # auth no deduce QTPILLO_SUPABASE_REFS_PERMITIDOS del ref cargado: la guarda de configurar_auth.py
  # admite por defecto solo el proyecto del reto.
  case "$1" in
    api|mcp|todo)
      if [ -z "${QTPILLO_SUPABASE_REFS_PERMITIDOS:-}" ] && [ -n "${SUPABASE_PROJECT_REF:-}" ]; then
        export QTPILLO_SUPABASE_REFS_PERMITIDOS="$SUPABASE_PROJECT_REF"; _QTP_ORIGEN_QTPILLO_SUPABASE_REFS_PERMITIDOS="SUPABASE_PROJECT_REF"
      fi
      ;;
  esac
  case "$1" in
    remoto)
      if [ -z "${SUPABASE_POOL:-}" ] && [ -n "${SUPABASE_DB_URL:-}" ]; then
        export SUPABASE_POOL="$SUPABASE_DB_URL"; _QTP_ORIGEN_SUPABASE_POOL="SUPABASE_DB_URL"
      fi
      ;;
  esac
}

# Carga un perfil. Devuelve 1 si falta alguna obligatoria (y las nombra por stderr, sin valores).
qtp_cargar() {
  local perfil="$1" dir archivo parcial faltan=""
  _qtp_archivos "$perfil" >/dev/null || { echo "entorno: perfil desconocido «$perfil» (deploy|remoto|api|mcp|simulador|worker|e2e|auth|cloudflare|todo)" >&2; return 2; }
  dir="$(qtp_env_dir)"
  for archivo in $(_qtp_archivos "$perfil"); do _qtp_cargar_archivo "$dir/$archivo"; done
  for parcial in $(_qtp_parciales "$perfil"); do _qtp_cargar_archivo "$dir/${parcial%%:*}" "${parcial#*:}"; done
  _qtp_derivados "$perfil"
  for clave in $(_qtp_obligatorias "$perfil"); do
    [ -n "${!clave:-}" ] || faltan="$faltan $clave"
  done
  if [ -n "$faltan" ]; then
    echo "entorno: perfil $perfil incompleto; faltan:$faltan (directorio: $dir)" >&2
    return 1
  fi
  return 0
}

# Informe sin valores: nombre, estado y origen.
qtp_comprobar() {
  local perfil="$1" dir clave origen estado archivo parcial rc=0
  dir="$(qtp_env_dir)"
  qtp_cargar "$perfil" 2>/dev/null || rc=$?
  [ "$rc" -eq 2 ] && { qtp_cargar "$perfil"; return 2; }
  echo "entorno: perfil $perfil · directorio $dir"
  for archivo in $(_qtp_archivos "$perfil"); do
    if [ -f "$dir/$archivo" ]; then echo "  archivo  $archivo"; else echo "  archivo  $archivo (no existe)"; fi
  done
  for parcial in $(_qtp_parciales "$perfil"); do
    archivo="${parcial%%:*}"
    if [ -f "$dir/$archivo" ]; then echo "  archivo  $archivo (solo ${parcial#*:})"; else echo "  archivo  $archivo (no existe; solo ${parcial#*:})"; fi
  done
  for clave in $(_qtp_obligatorias "$perfil") $(_qtp_opcionales "$perfil"); do
    origen="_QTP_ORIGEN_$clave"
    if [ -n "${!clave:-}" ]; then estado="ok      "; else estado="falta   "; fi
    case " $(_qtp_obligatorias "$perfil") " in *" $clave "*) ;; *) [ -n "${!clave:-}" ] || estado="vacía   " ;; esac
    printf '  %s %-38s %s\n' "$estado" "$clave" "${!origen:-${!clave:+proceso}}"
  done
  return "$rc"
}

# ---------------------------------------------------------------------------
# Punto de entrada: `source` carga el perfil; ejecutado, admite --comprobar y --dir.
if [ "${BASH_SOURCE[0]}" != "$0" ]; then
  [ -n "${1:-}" ] || { echo "uso: source scripts/entorno.sh <perfil>" >&2; return 2; }
  qtp_cargar "$1"
  return $?
fi

case "${1:-}" in
  --comprobar) [ -n "${2:-}" ] || { echo "uso: bash scripts/entorno.sh --comprobar <perfil>" >&2; exit 2; }
               qtp_comprobar "$2"; exit $? ;;
  --dir)       qtp_env_dir; exit 0 ;;
  *)           echo "uso: source scripts/entorno.sh <perfil> | bash scripts/entorno.sh --comprobar <perfil> | --dir" >&2; exit 2 ;;
esac
