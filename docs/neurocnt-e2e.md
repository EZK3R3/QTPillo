# Recorrido E2E aislado de NeuroCNT en local

Cómo verificar que NeuroCNT funciona como unidad aislada en local: un solo comando
levanta el entorno, rehace la base y corre el recorrido completo contra
infraestructura real con las decisiones de IA y la fuente normativa simuladas.

```bash
pnpm worker:neurocnt:e2e
```

## Qué hace el comando

`scripts/neurocnt_e2e.sh` ejecuta, en orden:

1. `pnpm db:start` — levanta Postgres, Auth y Storage de Supabase local.
2. `pnpm db:reset` — aplica migraciones y `seed.sql` desde cero (base desechable).
3. `supabase status -o env` — extrae `API_URL`, `DB_URL` y `SERVICE_ROLE_KEY`
   (con respaldo `SERVICE_KEY`) sin `eval`; falla con exit 2 si falta alguna.
4. `uv run --directory services/worker python -m qtpillo_worker.neurocnt_e2e_cli`
   — corre el arnés y propaga su exit.

El arnés construye en runtime el expediente de cada escenario (reporte, evidencia
original y derivada redactada en Storage, vehículo objetivo, fuente normativa
simulada y publicación del corpus de prueba por la vía humana auditada), ejecuta
la operación durable real y verifica el resultado leyendo la base.

## Requisitos

- Docker Desktop activo (vía A de [instalacion.md](instalacion.md) §0).
- La CLI de Supabase y `uv` en el `PATH`.

Sin Docker o sin CLI el comando falla con el mensaje de la herramienta.

## Qué verifica

Cuatro escenarios exigibles, con las dos llamadas de IA y la fuente normativa
**simuladas congeladas**; Postgres y Storage son reales:

| Escenario | Desenlace exigible |
|---|---|
| Feliz | ejecución `completada`, 1 candidata persistida |
| Vacío válido | evaluación `sin_coincidencias`, ejecución `completada`, 0 candidatas |
| Fuente caída | ejecución `fallida_reintentable` con `error_codigo='conectividad'`, consulta cerrada |
| Muerte + reanudación | SIGKILL real, lease vencido, reanudación sin repetir la extracción, `intentos=2`, sin duplicados |

Además, por cada candidata el arnés verifica la **reconstruibilidad** leyendo la
base: ejecución → evaluación (modelo/prompt/schema) → hechos citados y sus
soportes visuales → fragmentos citados con `url_final`, `referencia_detectada`,
`recuperado_en` y `hash_fragmento` (calculado por PostgreSQL) → fuente y fecha →
explicación, incertidumbres y omisiones.

El orden de ejecución deja la fuente caída al final (deja una ejecución
reintentable que `tomar_neurocnt` volvería a tomar); el informe se lista en el
orden de los escenarios.

## Cómo leer el informe y los exits

La salida es un JSON con `escenarios` (esperado y obtenido de cada uno),
`reconstruccion` y un `resumen` (`escenarios`, `conformes`, `candidatas`,
`local`). Publica identificadores, conteos y huellas: nunca el texto de los
fragmentos ni valores de placa.

| Exit | Significado |
|---|---|
| 0 | Cuatro escenarios conformes y reconstruibilidad completa |
| 2 | Desvío o guarda (`neurocnt_e2e_entorno_invalido`, `neurocnt_e2e_destino_no_local`, `neurocnt_e2e_base_no_limpia`, `neurocnt_e2e_configuracion_invalida`) |
| 3 | Sin opt-in (`NEUROCNT_E2E=1`) |

Invocar el módulo directo sin `NEUROCNT_E2E=1` sale 3 y no carga configuración.
Cada corrida rehace la base; la repetibilidad se compara por los campos
deterministas del informe (estados, códigos, conteos), nunca por los ids que
genera la base.

## Límites declarados

Este arnés acredita la operación durable y las fronteras de persistencia,
consulta y almacenamiento reales. **No** acredita interoperabilidad con los
proveedores reales de IA (fuera, en las comprobaciones de cada adaptador), ni el
corpus con firma humana, ni la cadena front→API→worker. Tampoco abre red externa
ni tiene costo.
