# syntax=docker/dockerfile:1.7
# Web de QTPillo (apps/web) para una superficie: portal, backoffice o todo (PUBLIC_SUPERFICIE, DA-54).
# Etapa 1: build de producción de Angular con las variables PUBLIC_* como argumentos de build (valores públicos:
# la guarda de scripts/generar-environment.mjs rechaza secretos). Etapa 2: nginx sin privilegios con las cabeceras de
# scripts/cabeceras-hosting.mjs, generadas por scripts/generar-nginx.mjs. Contexto: raíz del monorepo.
# Normativa: docs/arquitectura/web.md §10 y docs/instalacion.md §6.6–6.7; despliegue: infra/despliegue/README.md.

FROM node:22.23.2-bookworm-slim AS build
ENV CI=1 NODE_OPTIONS=--max-old-space-size=4096
RUN corepack enable && corepack prepare pnpm@10.29.3 --activate
WORKDIR /repo

# Dependencias primero: la capa se reutiliza mientras no cambie el lock.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=qtpillo-pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts

COPY packages/contracts packages/contracts
COPY apps/web apps/web

ARG PUBLIC_SUPABASE_URL
ARG PUBLIC_SUPABASE_ANON_KEY
ARG PUBLIC_SUPERFICIE=todo
ARG PUBLIC_INGESTA_ADAPTADOR=rpc
ARG PUBLIC_DECISION_ADAPTADOR
ARG PUBLIC_API_URL
ARG PUBLIC_MCP_URL
ARG PUBLIC_BACKOFFICE_URL
ARG PUBLIC_PORTAL_URL
ARG PUBLIC_CAPTCHA_PROVEEDOR
ARG PUBLIC_CAPTCHA_SITE_KEY
ARG PUBLIC_POLLING_MS=30000
ARG PUBLIC_CAPTURA_GALERIA
# El detector de vehículos de la captura es obligatorio en la imagen: sin él el build falla en vez de salir sin modelo.
ARG QX_DETECTOR_OBLIGATORIO=1

RUN pnpm --filter web build \
 && node apps/web/scripts/generar-nginx.mjs --salida /tmp/qtpillo-web.conf --puerto 8080

FROM nginxinc/nginx-unprivileged:1.28-alpine
COPY --from=build /tmp/qtpillo-web.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/web/dist/web/browser /usr/share/nginx/html
# Una configuración inválida corta el build aquí, no en el arranque del contenedor.
RUN nginx -t
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1
