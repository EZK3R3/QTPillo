# Contenedores pendientes

Reserva de composición local de API, worker y MCP. Los Dockerfile de cada servicio se añadirán junto a su entrada ejecutable, dependencias y comprobación de salud reales. No hay compose ni contenedores funcionales de aplicación.

La base Supabase local usa su CLI y configuración propia; evitar crear otra base competidora. Los pesos y secretos se suministran fuera del repositorio.
