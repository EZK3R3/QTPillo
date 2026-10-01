-- =============================================================================
-- QTPillo · lote 116 · comparador de atributos del vehículo objetivo
-- Fuente: ca/CA-runt-comparador-alerta/artifact/plan
-- Depende de: 08 (vehiculos_reporte), 26 (contratos), 105 (perfil v12 con VLM innti)
-- Idempotente: sí (if not exists, drop/add de CHECK y add value if not exists)
-- =============================================================================
-- La observación visual (color/marca/clase) vive en columnas *_obs propias y
-- NO contamina lo registral (`color`/`marca`, que siguen siendo de la ficha
-- RUNT simulada de CA1). La comparación determinística se persiste como DATO
-- en `comparacion_vehiculo` (jsonb), validada por el CHECK copia literal de
-- `comparacion_vehiculo.v1.json`: el front solo presenta, nunca reinterpreta.
-- La fila es la MISMA del vehículo objetivo (UPDATE-only, `vehiculos_objetivo_uq`);
-- el comparador nunca crea fila (la crean detección/OCR con bbox).
-- =============================================================================

-- El valor nuevo del enum va fuera de la transacción: un valor añadido no se
-- puede USAR en la misma transacción que lo agrega.
alter type public.etapa_analisis add value if not exists 'comparador_vehiculo';

begin;

-- 1. Columnas de la observación visual y de la comparación (registral vs observado; mock simulado).
alter table public.vehiculos_reporte
  add column if not exists color_obs          text,
  add column if not exists marca_obs          text,
  add column if not exists clase_obs          text,
  add column if not exists color_obs_conf     numeric(5,4),
  add column if not exists marca_obs_conf     numeric(5,4),
  add column if not exists clase_obs_conf     numeric(5,4),
  add column if not exists comparacion_vehiculo jsonb;

-- 2. Confianzas en [0, 1] (espeja `atributos_vehiculo.v1`) y textos ≤200.
alter table public.vehiculos_reporte
  drop constraint if exists vehiculos_obs_conf_rango;
alter table public.vehiculos_reporte
  add constraint vehiculos_obs_conf_rango check (
    (color_obs_conf is null or color_obs_conf between 0 and 1) and
    (marca_obs_conf is null or marca_obs_conf between 0 and 1) and
    (clase_obs_conf is null or clase_obs_conf between 0 and 1) and
    (color_obs is null or length(color_obs) <= 200) and
    (marca_obs is null or length(marca_obs) <= 200) and
    (clase_obs is null or length(clase_obs) <= 200));

-- 3. Copia literal del contrato `comparacion_vehiculo.v1.json` (pg_jsonschema).
alter table public.vehiculos_reporte
  drop constraint if exists vehiculos_comparacion_esquema;
alter table public.vehiculos_reporte
  add constraint vehiculos_comparacion_esquema check (
    comparacion_vehiculo is null or extensions.json_matches_schema(
      '{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/comparacion_vehiculo.v1.json","title":"comparacion_vehiculo.v1","description":"Resultado DETERMINISTICO de comparar los atributos observados del vehiculo (VLM sobre la derivada redactada) contra la ficha registral minimizada. Un atributo solo coincide/discrepa cuando ambos lados son confiables; en cualquier otro caso queda indeterminado (nunca se convierte una ausencia o una baja certeza en discrepancia). clase es null cuando no aplica. fuente_ficha declara que la ficha comparada es simulada (mock). additionalProperties=false: el front solo presenta, nunca reinterpreta. El objeto comparacion se repite inline en color/marca/clase para que el literal del CHECK sea autocontenido para pg_jsonschema.","type":"object","additionalProperties":false,"required":["color","marca","fuente_ficha"],"properties":{"color":{"type":"object","additionalProperties":false,"required":["resultado"],"properties":{"observado":{"type":["string","null"],"maxLength":200},"registral":{"type":["string","null"],"maxLength":200},"resultado":{"enum":["coincide","discrepa","indeterminado"]},"confianzas":{"type":["object","null"],"additionalProperties":false,"properties":{"observado":{"type":["number","null"],"minimum":0,"maximum":1},"registral":{"type":["number","null"],"minimum":0,"maximum":1}}}}},"marca":{"type":"object","additionalProperties":false,"required":["resultado"],"properties":{"observado":{"type":["string","null"],"maxLength":200},"registral":{"type":["string","null"],"maxLength":200},"resultado":{"enum":["coincide","discrepa","indeterminado"]},"confianzas":{"type":["object","null"],"additionalProperties":false,"properties":{"observado":{"type":["number","null"],"minimum":0,"maximum":1},"registral":{"type":["number","null"],"minimum":0,"maximum":1}}}}},"clase":{"type":["object","null"],"additionalProperties":false,"required":["resultado"],"properties":{"observado":{"type":["string","null"],"maxLength":200},"registral":{"type":["string","null"],"maxLength":200},"resultado":{"enum":["coincide","discrepa","indeterminado"]},"confianzas":{"type":["object","null"],"additionalProperties":false,"properties":{"observado":{"type":["number","null"],"minimum":0,"maximum":1},"registral":{"type":["number","null"],"minimum":0,"maximum":1}}}}},"fuente_ficha":{"enum":["mock"]}}}'::json,
      comparacion_vehiculo::json));

comment on column public.vehiculos_reporte.color_obs is
  'Color OBSERVADO por el VLM sobre la derivada redactada (registral vs observado; mock simulado). '
  'Nunca la ficha registral: la observación es a ciegas de la ficha RUNT.';
comment on column public.vehiculos_reporte.marca_obs is
  'Marca OBSERVADA por el VLM sobre la derivada redactada (registral vs observado; mock simulado).';
comment on column public.vehiculos_reporte.clase_obs is
  'Clase OBSERVADA por el VLM sobre la derivada redactada (registral vs observado; mock simulado).';
comment on column public.vehiculos_reporte.comparacion_vehiculo is
  'Comparación determinística registral↔observado por atributo (coincide/discrepa/indeterminado) con '
  'fuente_ficha=mock. Es un DATO del servidor: el front solo lo presenta.';
comment on constraint vehiculos_comparacion_esquema on public.vehiculos_reporte is
  'Copia literal de comparacion_vehiculo.v1.json (additionalProperties=false): ninguna clave extra cabe.';

commit;
