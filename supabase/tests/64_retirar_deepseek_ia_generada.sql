-- =============================================================================
-- QTPillo · test 64 · retiro del candidato DeepSeek de IA generada
-- Cubre la migracion forward 86 · valida lote 86
-- Garantia: `deepseek-v4-flash-vision-exp` queda retirado por estado
-- (`modelos_ia.activo=false`) y sin autorizacion de proveedor vigente, sin
-- borrarse y sin alterar su definicion; `innti-dev` sigue activo. El validador
-- SQL NO cambia: un payload historico con ambos candidatos sigue validando y uno
-- con solo `innti-dev` tambien, mientras un candidato fuera del conjunto cerrado
-- sigue rechazado. `modelo_publicado_inmutable` permite cambiar `activo` (lo
-- excluye de la comparacion) incluso en un modelo publicado. Todo se revierte.
-- =============================================================================
begin;
select plan(10);

-- ── 1. Retiro por estado: inactivo pero conservado ──────────────────────────
select is((select activo from public.modelos_ia where clave = 'deepseek-v4-flash-vision-exp'),
  false, 'deepseek-v4-flash-vision-exp queda retirado (activo=false)');
select is((select count(*)::int from public.modelos_ia where clave = 'deepseek-v4-flash-vision-exp'),
  1, 'el modelo retirado no se borra (la fila permanece)');
select is((select activo from public.modelos_ia where clave = 'innti-dev'),
  true, 'innti-dev sigue activo como candidato vigente');

-- ── 2. Definicion intacta: el retiro no muta la identidad del modelo ─────────
select is((select version from public.modelos_ia where clave = 'deepseek-v4-flash-vision-exp'),
  'deepseek-v4-flash-vision-exp+prompt:ia-generada.v1',
  'el retiro no altera la definicion del modelo (solo activo)');

-- ── 3. Autorizacion del proveedor revocada ──────────────────────────────────
select is(coalesce((select autorizado from public.dataset_proveedores_remotos
                     where nombre = 'deepseek-v4-flash-vision-exp'), false),
  false, 'deepseek no tiene autorizacion de proveedor vigente (revocada o ausente)');
select is((select count(*)::int from public.consultar_autorizacion_proveedor_ia_generada(
             'deepseek-v4-flash-vision-exp')),
  0, 'la RPC de autorizacion no devuelve al candidato retirado');

-- ── 4. El validador SQL no cambia: los payloads historicos siguen validando ─
select set_config('qtpillo.t64_ambos', jsonb_build_object(
  'resultados', jsonb_build_object(
    'ia_generada_shadow', jsonb_build_object(
      'modo', 'shadow', 'servicio', 'innti-dev',
      'revision', 'innti-dev+prompt:ia-generada.v2', 'origen_dato', 'simulado',
      'resultados', jsonb_build_array(
        jsonb_build_object('candidato', 'innti-dev', 'tp', 1, 'tn', 1, 'fp', 0, 'fn', 0,
          'abstenciones', 0, 'no_evaluables', 0, 'fallos', 0, 'costo_usd', 0,
          'volumen_bytes', 10, 'latencias_ms', jsonb_build_object('p50', 1, 'p95', 2)),
        jsonb_build_object('candidato', 'deepseek-v4-flash-vision-exp', 'tp', 0, 'tn', 1,
          'fp', 1, 'fn', 0, 'abstenciones', 0, 'no_evaluables', 0, 'fallos', 0,
          'costo_usd', 0, 'volumen_bytes', 10,
          'latencias_ms', jsonb_build_object('p50', 1, 'p95', 2))),
      'oficialidad', 'no_oficial',
      'causas_no_oficialidad', jsonb_build_array('smoke_ausente'))))::text, true);

select lives_ok(
  format('select public.validar_ia_generada_shadow(%L::jsonb)',
         current_setting('qtpillo.t64_ambos')),
  'un payload historico con ambos candidatos sigue validando');

select set_config('qtpillo.t64_innti', jsonb_build_object(
  'resultados', jsonb_build_object(
    'ia_generada_shadow', jsonb_build_object(
      'modo', 'shadow', 'servicio', 'innti-dev',
      'revision', 'innti-dev+prompt:ia-generada.v2', 'origen_dato', 'simulado',
      'resultados', jsonb_build_array(
        jsonb_build_object('candidato', 'innti-dev', 'tp', 1, 'tn', 1, 'fp', 0, 'fn', 0,
          'abstenciones', 0, 'no_evaluables', 0, 'fallos', 0, 'costo_usd', 0,
          'volumen_bytes', 10, 'latencias_ms', jsonb_build_object('p50', 1, 'p95', 2))),
      'oficialidad', 'no_oficial',
      'causas_no_oficialidad', jsonb_build_array('smoke_ausente'))))::text, true);

select lives_ok(
  format('select public.validar_ia_generada_shadow(%L::jsonb)',
         current_setting('qtpillo.t64_innti')),
  'un payload con solo innti-dev valida (la oficialidad no exige al retirado)');

-- ── 5. El conjunto cerrado de candidatos del validador NO se relajo ─────────
select throws_ok(
  format('select public.validar_ia_generada_shadow(%L::jsonb)',
    (select jsonb_set(current_setting('qtpillo.t64_innti')::jsonb,
       '{resultados,ia_generada_shadow,resultados,0,candidato}', '"kimi-k3"'::jsonb)::text)),
  '22023', 'ia_generada_shadow_invalido: candidato no autorizado',
  'un candidato fuera del conjunto autorizado sigue rechazado');

-- ── 6. `modelo_publicado_inmutable` excluye `activo` de la comparacion ───────
select lives_ok(
  $$update public.modelos_ia set activo = false where clave = 'innti-dev'$$,
  'cambiar activo en un modelo publicado esta permitido (el trigger lo excluye)');

select * from finish();
rollback;
