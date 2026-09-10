# infra — ejecución local y despliegue

## Estado

- [pg-harness](pg-harness/README.md): arnés existente de migraciones y pgTAP con limitaciones de plataforma documentadas.
- [contenedores](contenedores/README.md): reserva para composición de los futuros servicios, sin Dockerfile/compose funcionales.
- [despliegue](despliegue/README.md): reserva de configuración por entorno; alojamiento aún por decidir.
- El workflow de base ya existe en `.github/workflows/base.yml`. Su presencia no demuestra una ejecución remota aprobada.

## Fronteras

Supabase local se gestiona mediante su CLI y el proyecto canónico. API, worker y MCP podrán tener procesos y despliegues separados dentro de este monorepo. No se añaden scripts que arranquen servicios antes de implementar sus entradas, dependencias y pruebas de salud.

Las credenciales, pesos y datos reales permanecen fuera de Git. Los pasos actuales de instalación están en [instalacion.md](../docs/instalacion.md); el alcance de esta entrega está en el [mapa de componentes](../docs/arquitectura/estructura-componentes.md).
