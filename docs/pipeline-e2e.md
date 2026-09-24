# Recorrido E2E local del pipeline

Arnés que lleva un reporte sintético de punta a punta (ingreso → análisis por etapas →
puntaje → persistencia final) contra Postgres, la cola, la RPC de perfil, Storage y la
persistencia de Supabase **locales**, con la inteligencia artificial congelada y sin
tocar datos remotos. Es la referencia ejecutable del recorrido completo (DA-59).

## Qué hace

1. Levanta el stack local y rehace la base (`supabase start` + `supabase db reset`).
2. Comprime una imagen real del corpus (inyecta EXIF sintético documentado para que
   `exif_consistente` sea evaluable) y la sube a `evidencias-originales`.
3. Siembra por SQL owner un reporte+evidencia candidato de near-duplicate (mismo autor,
   `creado_en` previo) con el mismo vector determinista.
4. Ingresa el reporte sintético por la costura productiva `public.crear_reporte` como
   `authenticated`; el trigger fija el perfil vigente y el worker toma el trabajo con
   `tomar_analisis` real (conexión `SET ROLE qtpillo_worker`).
5. Corre la MISMA composición que producción (`construir_dependencias_corrida`) con la
   IA congelada por semilla del registro (dobles deterministas de embeddings, redacción,
   `ia_generada` y `catnet`) e `incluir_neurocnt=False` (el subtrabajo tiene su propio
   arnés, `pnpm worker:neurocnt:e2e`).
6. Verifica por tramo leyendo la base: análisis `completado`, una fila por etapa del
   perfil con estado declarado, `embedding_near_dup` evaluada con valor y candidato,
   conteo de señales evaluadas por evidencia ≥ `perfil.minimo_senales`, `scores` con
   `score_card`, cadena de custodia íntegra, derivadas registradas (redactada +
   miniatura) y **cero desvíos** entre el perfil local y el snapshot congelado.
7. Publica un informe JSON determinista (identificadores, conteos y huellas; nunca PII,
   placas, credenciales ni rutas absolutas) y limpia lo borrable del fixture.

## Requisitos

- Docker Desktop activo y la CLI de Supabase ([instalacion.md](instalacion.md) §0).
- La imagen del corpus en `QTPILLO_E2E_IMAGEN` o el default documentado
  (`Proyects/QTPillo-corpus/corpus/autentica/c02-carro-mal-parqueado/c02-carro-mal-parqueado-009.jpeg`).
- La base local se rehace en cada corrida (la cadena de custodia es inmutable); el
  arnés exige base limpia y falla con `pipeline_e2e_base_no_limpia` si el fixture ya está.

## Comandos

```
pnpm worker:pipeline:e2e   # recorrido completo (exit 0 conforme · 2 desvío/guarda · 3 sin opt-in)
pnpm worker:contratos      # verificación barata: capacidad + coherencia + formato
pnpm worker:neurocnt:e2e   # arnés precedente de la operación durable (no regresión)
pnpm worker:contratos      # (sin DB ni red; exit 2 con hallazgos del perfil vigente)
```

El arnés lee `QTPILLO_ENTORNO=desarrollo`, `QTPILLO_DATABASE_URL`, `SUPABASE_URL` y
`SUPABASE_SERVICE_ROLE_KEY` del entorno local que exporta `scripts/pipeline_e2e.sh`.

## Exits

| Código | Significado |
|---|---|
| 0 | Recorrido conforme (análisis completado, near-dup evaluada, piso de señales alcanzado, score, cadena, etapas esperadas, reglas locales == snapshot) |
| 2 | Desvío de etapa inesperada (`pipeline_e2e_etapa_inesperada`), guarda (`pipeline_e2e_*`) o defecto de integración |
| 3 | Sin opt-in (`PIPELINE_E2E=1`): sale sin cargar configuración |

## Hallazgos vs desvíos

El informe separa `hallazgos` (productores declarados sin capacidad — hoy
`motor-reglas-pico-placa`, `deteccion-objetos` y los productores sin señales
`redaccion-egoblur-gen2`, `ocr-fast-alpr`, `vlm-claude-haiku-4-5` — y etapas `fallido`
con su motivo persistido) de `desvios` (etapas que no coinciden con la tabla pinneada,
una regresión). Los `fallido` por productores sin implementación no detienen el recorrido
y se listan; un desvío sí sale 2. El informe publica además `minimo_senales`,
`observado.senales_evaluadas_min` y `desvio_snapshot`: un `desvio_snapshot.iguales=false`
(reglas locales distintas a las congeladas) o un conteo de señales por debajo del piso
también salen 2.

## Límites

- La IA está congelada: el recorrido no acredita interoperabilidad con proveedores reales;
  la corrida live de confirmación contra el remoto es un paso aparte (GAP 1).
- No cubre navegador, cámara, geolocalización real ni fluctuaciones de red local.
- La verificación barata (`worker:contratos`) señala los productores declarados sin
  capacidad; su arreglo es lote aparte salvo que bloquee el recorrido.