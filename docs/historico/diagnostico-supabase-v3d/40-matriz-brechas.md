# 40 — Matriz de brechas (factual, read-only)

> CA: CA-neuralmask-diagnostico-supabase · Baseline: docs/arquitectura/modelo-datos.md v3d (manda §15) · Generado: 2026-09-09T22:35:14Z · Alcance: solo lectura, sin escritura en Supabase ni en producto.

Diagnostico parcial: el remoto no estaba disponible (sin project_ref, sin URL de solo lectura, CLI no disponible). Todo lo dependiente del remoto queda `no verificable`. La documentacion local, las migraciones y el arnes son expectativa, no prueba de paridad remota. No se infieren causas.

## Brechas ordenadas por severidad

| severidad | objeto | esperado | observado | estado | impacto NeuralMask | fuente |
|---|---|---|---|---|---|---|
| Bloqueante | historial migraciones remotas | 25 migraciones aplicadas en orden | no verificable (REMOTE_UNAVAILABLE) | no verificable | Sin historial confirmado no se planifica persistencia de anonimizacion. | migration list no ejecutable; 00-baseline.json |
| Bloqueante | esquema estructural remoto | 32 tablas v3d con columnas §15.16 | no verificable (REMOTE_UNAVAILABLE) | no verificable | Sin esquema confirmado no se valida el contrato de escritura futura. | information_schema no accesible |
| Bloqueante | extensiones remotas | 8 extensiones instaladas | no verificable (REMOTE_UNAVAILABLE) | no verificable | Condicionan validacion de contratos y vectores que NeuralMask reutiliza. | pg_extension no accesible |
| Bloqueante | matriz RLS remota | ~90 politicas deny-by-default | no verificable (REMOTE_UNAVAILABLE) | no verificable | Sin matriz confirmada no se garantiza visibilidad de la derivada. | pg_policies no accesible |
| Bloqueante | buckets y politicas Storage | 3 buckets con politicas WORM/autor/validador | no verificable (REMOTE_UNAVAILABLE) | no verificable | Sin buckets confirmados el flujo no tiene destino probado. | storage.buckets no accesible |
| Alta | colas pgmq remotas | 3 colas operativas | no verificable (REMOTE_UNAVAILABLE) | no verificable | Sin colas confirmadas no hay garantia de disparo del paso. | vista pgmq no accesible |
| Alta | jobs pg_cron remotos | 4 jobs activos | no verificable (REMOTE_UNAVAILABLE) | no verificable | Sin jobs el ciclo de vida de evidencias queda sin probar. | cron.job no accesible |
| Alta | seeds y configuraciones | catalogos + 3 claves | no verificable (REMOTE_UNAVAILABLE) | no verificable | Sin conteos no se confirma la base operativa del worker. | conteos no ejecutables |
| Media | enums, vistas y funciones | 26 enums, 10 vistas, ~40 rutinas | no verificable (REMOTE_UNAVAILABLE) | no verificable | Divergencias futuras afectarian trazabilidad. | catalogos no accesibles |
| Informativa | seed demo remoto | 3 usuarios + 1 reporte | no verificable (REMOTE_UNAVAILABLE) | no verificable | Nulo sobre produccion; el seed es demo. | conteo no ejecutable |

## Notas de metodo

- Taxonomia cerrada: presente / ausente / divergente / no verificable. Todo lo remoto-dependiente es no verificable en este ciclo.
- Cada comprobante lleva timestamp UTC y fuente. Fallos con codigo REMOTE_UNAVAILABLE, sin secretos ni contenido sensible.
- Detalle maquina-legible en 40-matriz-brechas.json (misma severidad y timestamps).
