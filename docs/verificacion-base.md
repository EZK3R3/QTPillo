# Verificación de la base de desarrollo

Alcance: esquema de persistencia, contratos, permisos, arquitectura compartida y herramientas locales. El repositorio contiene la base de desarrollo; todavía no implementa API, worker, PWA ni MCP.

## Hallazgos corregidos

| Hallazgo | Protección vigente | Evidencia |
|---|---|---|
| Worker podía reescribir campos del expediente y de la cola | Grants UPDATE por columna; cierre y duplicado por funciones autorizadas | Lote 25, prueba 17 |
| Ciudadano podía proporcionar campos de control de la ingesta | INSERT limitado a columnas de entrada; defaults y hechos asignados por servidor | Lote 25, pruebas 03/07/17 |
| Perfil retirado o sus modelos podían cambiar resultados históricos | Definición de perfiles publicados y retirados, asociaciones y modelos protegidos por triggers | Lote 25, pruebas 14/17 |
| Worker leía configuración vigente distinta de la fijada al encolar | `perfil_por_id(perfil_ejecucion_id)` para ejecutar y reproducir corridas | Lote 25, prueba 17 |
| Referencias válidas podían apuntar a otro reporte | FK compuestas y validaciones de pertenencia; decisión contra score vigente | Lote 25, pruebas 08/17 |
| Motivo libre de acceso podía introducir datos personales en custodia | Códigos cerrados: consulta, revision, analisis, mcp, verificacion_integridad | Lote 25, prueba 17 |
| Puntero de clasificación podía cambiar tras decisión humana | Worker solo lo modifica durante `en_analisis`; triggers propietarios aplican decisión | Lote 25, prueba 17 |
| Credenciales de ejemplo permitían login si no se rotaban | Lote 25 anula ambas contraseñas; provisionar después del despliegue | Migración y guía de instalación |
| CHECK SQL eran subconjuntos laxos del contrato compartido | 21 CHECK generados desde contratos, verificación de divergencias y fixtures completas | Lote 26, prueba 18, pruebas Python |
| NeuroCNT podía mezclar UUID válidos con valores de otra entrada | Comparación exacta de hechos, catálogo, imágenes y fragmentos, pertenencia y soportes obligatorios | Lote 28, prueba 19 |
| Reintentos podían duplicar fases o confirmar resultados con posesión antigua | Paso estable, intento, token y lease; cierre por RPC con resultados calculados por servidor | Lote 28, prueba 19 |
| Snapshots nuevos podían sobrevivir a la purga del expediente | Anonimización privilegiada de textos/trazas preservando hashes y relaciones | Lote 30, prueba 21 |
| Arnés podía anunciar éxito con fallos o TAP incompleto | Retorno no exitoso, comprobación de plan y proceso, exportación de fixtures JSON | `test_tap.py`, `run.sh`, checker de contratos |

Revisión independiente: SQL y contratos revisados por agentes con responsabilidades separadas; correcciones principales reproducidas con pruebas que fallaban antes y pasaban después. La revisión no prueba todas las carreras concurrentes posibles.

## Gates

| Gate | Ejecución | Resultado |
|---|---|---|
| Base compartida | `pnpm verify` | Documentación/TOML/fronteras, 28 schemas/28 CHECK, 20 pruebas de contratos y 3 de TAP aprobados |
| PostgreSQL local | `PYTHON=<python de .venv> PGPASSWORD=<local> bash infra/pg-harness/run.sh --tests --keep` | 30 migraciones ×3, seed ×2, salida 0; 1.209 aserciones ejecutadas aprobadas +42 omitidas explícitamente =1.251 entradas TAP; 21 archivos sin fallos; 629 valores JSON exportados válidos (incluye fixtures repetidas) |
| Supabase real | `supabase start`, `supabase db reset`, `supabase test db` | No ejecutado: Docker Desktop no responde en esta máquina |
| CI | `.github/workflows/base.yml` | Configurado para la base y Supabase real; ejecución remota no realizada en esta sesión |

El arnés valida los JSON persistidos antes de cada rollback con `jsonschema`. Se omiten 35 negativos de `pg_jsonschema` (21 base y 14 NeuroCNT) y 7 comprobaciones de extensión/índices/JSON de las pruebas base: 42 omisiones en total. No confundir la validación de datos con verificar el rechazo de una escritura dentro de PostgreSQL real.

Tras fijar el SQL final, los lotes 28–30 se aplicaron tres veces adicionales sin errores; las regresiones 19 y 21 se repitieron con 48 y 25 aserciones aprobadas. La prueba específica de retención también validó 27 JSON antes de anonimizar. Los 629 del gate completo incluyen fixtures repetidas y valores conservados después de purgar.

## Límites y puesta en marcha

- NeuroCNT: falta probar consumidores simultáneos y recuperación de lease vencido con procesos reales; se verificaron toma única, rotación de token, reintentos finitos y rechazo de escritura sin posesión. Los adaptadores de red/inferencia y métricas nuevas corresponden al runtime pendiente.
- Falta ejecutar PostGIS, pgvector, `pg_jsonschema`, jobs, Storage y PostgREST reales. Los stubs no demuestran geofence, vecinos, servicios de red ni autorización a través de HTTP. CI prepara parte de ese gate; el despliegue requiere además una prueba de integración de servicios.
- Los tipos TypeScript de base deben generarse con Supabase real; no se fabricaron tipos a partir de stubs.
- El `project_ref` del reto no está disponible. No se conectó ni modificó ningún proyecto remoto.
- Catálogos con fuente pendiente, plazos legales y licencias/versiones de modelos siguen marcados para validación del equipo. El perfil inicial es heurístico; no representa probabilidad de fraude calibrada.
- Para iniciar código: seguir `desarrollo.md`; primero PixelGuard con fixtures, luego worker. En NeuroCNT, cada respuesta, sus hijos y el cierre de fase se confirman juntos; los checkpoints cerrados se reutilizan al reintentar. Verificar concurrencia, posesión de la corrida e idempotencia en la implementación del worker.

## Limpieza

Los documentos normativos describen el estado actual. La planificación técnica histórica `RoadmapReto1.md` se retiró después de conservar requisitos y decisiones vigentes en sus documentos canónicos. Se mantienen la fuente oficial `LineamientosTecnicos.pdf` y la guía de marca, porque aportan información primaria. Las versiones de JSON Schema identifican contratos, no borradores obsoletos.

Los archivos personales del asistente, entornos, caches, credenciales y pesos siguen ignorados por Git. Las migraciones correctivas se conservan: eliminarlas invalidaría el orden reproducible del modelo.

La integración NeuroCNT consolida las cuatro propuestas originales en [arquitectura/neurocnt.md](arquitectura/neurocnt.md). Se retiraron los originales tras preservar contratos, persistencia, límites de seguridad y secuencia de implementación; los README y la arquitectura general apuntan al flujo vigente.
