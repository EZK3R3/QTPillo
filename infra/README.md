# infra — ejecución local y despliegue

## Estado

- [pg-harness](pg-harness/README.md): arnés existente de migraciones y pgTAP con limitaciones de plataforma documentadas.
- [contenedores](contenedores/README.md): imágenes de producción de la web (portal y backoffice), la API, el MCP y el worker.
- [despliegue](despliegue/README.md): producción en un VPS de Hostinger con Dokploy, dominios `*.qtpillo.com`, configuración por app, modelos del worker, tarea programada de la exportación del dataset y operación.
- [supabase-remoto](supabase-remoto/README.md): credenciales de los roles de servicio y Auth del proyecto del reto.
- [cloudflare-r2](cloudflare-r2/README.md): bucket privado del dataset de entrenamiento; el MCP oficial lo configura y `configurar_r2.py` reproduce el mismo estado y verifica la deriva.
- El workflow de base ya existe en `.github/workflows/base.yml`. Su presencia no demuestra una ejecución remota aprobada.

## Fronteras

Supabase local se gestiona mediante su CLI y el proyecto canónico; en producción la base sigue en Supabase y el VPS solo ejecuta los servicios. El dataset de entrenamiento sale de la base hacia Cloudflare R2 solo por la tarea programada del worker, nunca desde la base. Web, API, MCP y worker tienen imagen y despliegue propios dentro de este monorepo.

Las credenciales, pesos y datos reales permanecen fuera de Git. Los pasos actuales de instalación están en [instalacion.md](../docs/instalacion.md); el alcance de esta entrega está en el [mapa de componentes](../docs/arquitectura/estructura-componentes.md).
