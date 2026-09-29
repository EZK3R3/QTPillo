# Contenedores

Imágenes de producción de QTPillo. Todas se construyen con el contexto en la raíz del monorepo (el [`.dockerignore`](../../.dockerignore) deja fuera secretos, pesos, entornos locales y artefactos de build) y no llevan configuración ni credenciales: las reciben del orquestador. El despliegue que las usa está en [infra/despliegue](../despliegue/README.md).

| Imagen | Base | Contenido | Arranque | Salud |
|---|---|---|---|---|
| `web.Dockerfile` | `node:22.23.2-bookworm-slim` → `nginxinc/nginx-unprivileged:1.28-alpine` | build de producción de `apps/web` para la superficie de `PUBLIC_SUPERFICIE`, con el detector de vehículos verificado por SHA-256; nginx con las cabeceras de `cabeceras-hosting.mjs` (generadas por `apps/web/scripts/generar-nginx.mjs`) y el mismo fallback SPA que `servir-dist.mjs` | nginx en el puerto 8080, sin root | `GET /` |
| `api.Dockerfile` | `python:3.13-slim-bookworm` + uv 0.12.12 | entorno exacto de `uv.lock` para `qtpillo-api`, sin dependencias de desarrollo, y la voz Piper `es_ES-carlfm-x_low` en `/app/modelos/voz` (capa propia, verificada por SHA-256 con `services/api/voz.manifiesto.json`) | `uvicorn … qtpillo_api.composicion:crear_app_desde_entorno --factory` en el puerto 8000, con `--proxy-headers` | `GET /v1/salud` |
| `mcp.Dockerfile` | `python:3.13-slim-bookworm` + uv 0.12.12 | entorno de `uv.lock` para `qtpillo-mcp`; `QTPILLO_MCP_TRANSPORTE=http` por defecto | `python -m qtpillo_mcp` en el puerto 8100 | `GET /salud` |
| `worker.Dockerfile` | `python:3.13-slim-bookworm` + uv 0.12.12 | entorno de `uv.lock` para `qtpillo-worker` (torch 2.8.0), runtime aislado de EgoBlur en Python 3.12 (`/opt/egoblur/.venv`, instalado por `runtime-egoblur/bootstrap.sh` con `requirements.linux-cpu.lock`) y runtime aprobado de CAT-Net (Python 3.6, torch 1.1.0, torchvision 0.3.0: sistema de archivos `python:3.6-slim-buster` en `/opt/catnet/root`, ejecutado por `/opt/catnet/python` = `catnet-python.sh`, verificado con `check.py` al construir) | `python -m qtpillo_worker` desde `services/worker` | readiness interna; `--preflight` para comprobar |

Las imágenes Python corren con el usuario `qtpillo` (uid 10001): los archivos montados (clave de firma, modelos) deben ser legibles por ese uid.

## Construir en local

```bash
docker build -f infra/contenedores/api.Dockerfile -t qtpillo/api .
docker build -f infra/contenedores/mcp.Dockerfile -t qtpillo/mcp .
docker build -f infra/contenedores/worker.Dockerfile -t qtpillo/worker .
docker build -f infra/contenedores/web.Dockerfile -t qtpillo/web-portal \
  --build-arg PUBLIC_SUPABASE_URL=https://<ref>.supabase.co --build-arg PUBLIC_SUPABASE_ANON_KEY=<anon> \
  --build-arg PUBLIC_SUPERFICIE=portal --build-arg PUBLIC_API_URL=https://api.qtpillo.com \
  --build-arg PUBLIC_PORTAL_URL=https://app.qtpillo.com --build-arg PUBLIC_BACKOFFICE_URL=https://backoffice.qtpillo.com .
```

La imagen web falla en el build si la guarda de entorno rechaza una variable, si falta el modelo del detector (`QX_DETECTOR_OBLIGATORIO=1`) o si `nginx -t` no valida la configuración generada. La del worker falla si `check.py` no confirma las versiones del runtime de EgoBlur. La de la API falla si la voz no queda verificada, salvo con `--build-arg QTPILLO_VOZ_OBLIGATORIA=0`, que la construye sin voz (`GET /v1/voz` responde `disponible: false`).

La base Supabase local sigue gestionándose con su CLI (`supabase start`): estas imágenes no incluyen ni sustituyen una base de datos.
