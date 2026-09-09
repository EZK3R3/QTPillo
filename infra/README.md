# infra — contenedores, CI y despliegue

**Estado**: contiene el arnés local de migraciones (`pg-harness/`, ver su README); contenedores, CI y despliegue llegan en changes posteriores (`reto1-infra-ci`, `reto1-despliegue`).

Previsto (roadmap §4.5):

- `docker-compose.yml` con `api`, `worker`, `mcp` (un `Dockerfile` por servicio; el worker es pesado por ONNX/pesos) apuntando a
  Supabase local (`supabase start`, fuera de compose) o al proyecto remoto vía `.env`.
- CI (GitHub Actions): `supabase start` → `supabase db reset` → `supabase test db` (pgTAP) → `supabase gen types` (diff limpio)
  → `pytest` por servicio → `pnpm lint`/`test` → validación de contratos (`packages/contracts`).
- Entrega: Oracle Cloud Always Free ARM (2 OCPU/12 GB desde 18-ago-2026) o Hetzner (~€4/mes) / Fly.io; TLS 1.2+ y HSTS por
  proxy (Cloudflare); desarrollo local expuesto por Cloudflare Tunnel/Tailscale.
- Anti-pausa del free tier de Supabase: job `pg_cron` `ping_actividad` cada 6 h + visita semanal al dashboard (ver `docs/HANDOVER.md`).
