-- QTPillo · lote 109 · identidad del evaluador normativo a prompt v2 (relato del ciudadano)
-- Fuente: CA-relato-ciudadano-evaluador-neurocnt · docs/arquitectura/neurocnt.md (evaluación) ·
--         plan en Engram (artifact/plan) · patrón de identidad de la migración 89 y de la baja
--         auditada de la migración 79 (modelo_publicado_inmutable).
-- Depende de: 89 (neurocnt-evaluador-innti-dev v1), 108 (contrato de entrada v1-o-v2).
-- Idempotente: sí (el update fija los mismos valores y la comprobación final describe el estado).
-- Forward-only: la misma clave pasa a la versión v2; no se crea una clave nueva. La identidad v1
-- queda dada de baja por su versión de prompt, no por borrado: las evaluaciones v1 históricas
-- siguen siendo legibles y atribuibles.
-- -----------------------------------------------------------------------------
-- Qué garantiza:
--   1. `neurocnt-evaluador-innti-dev` declara la revisión y el prompt v2 y el esquema de entrada v2.
--   2. La fila se actualiza con el trigger de inmutabilidad deshabilitado solo para esa sentencia y
--      restaurado en la misma transacción (la identidad ya está referenciada por evaluaciones).
--   3. Si la fila existe con una definición divergente, la migración aborta con
--      `P0001 neurocnt_evaluador_identidad_incompatible`; reaplicar es no-op.
-- =============================================================================
begin;

alter table public.modelos_ia disable trigger trg_modelo_publicado_inmutable;

do $$
declare
  v_parametros jsonb := '{"uso":"neurocnt_evaluacion_normativa","servicio":"innti-dev","openai_compatible":true,"schema_entrada":"neurocnt_solicitud_evaluacion_normativa.v2","schema_salida":"neurocnt_resultado_normativo.v1","catalogo_version":1,"confianza_version":"confianza-informativa.v1","temperature":0,"max_candidatas":50,"timeout_s":60,"max_intentos":2,"transporte":"texto_preparado","sin_imagenes":true,"navegacion_libre":false}'::jsonb;
begin
  insert into public.modelos_ia
    (clave, nombre, proveedor, tipo, version, prompt_version, licencia, parametros, activo)
  values
    ('neurocnt-evaluador-innti-dev', 'Evaluación normativa NeuroCNT (innti-dev)', 'innti', 'llm',
     'innti-dev+prompt:neurocnt-evaluacion.v2', 'neurocnt-evaluacion.v2', 'comercial', v_parametros, true)
  on conflict (clave) do nothing;

  update public.modelos_ia
     set version = 'innti-dev+prompt:neurocnt-evaluacion.v2',
         prompt_version = 'neurocnt-evaluacion.v2',
         parametros = v_parametros
   where clave = 'neurocnt-evaluador-innti-dev';

  if not exists (
    select 1
      from public.modelos_ia
     where clave = 'neurocnt-evaluador-innti-dev'
       and nombre = 'Evaluación normativa NeuroCNT (innti-dev)'
       and proveedor = 'innti'
       and tipo = 'llm'
       and version = 'innti-dev+prompt:neurocnt-evaluacion.v2'
       and prompt_version = 'neurocnt-evaluacion.v2'
       and licencia = 'comercial'
       and parametros = v_parametros
       and activo = true
  ) then
    raise exception using errcode = 'P0001', message = 'neurocnt_evaluador_identidad_incompatible';
  end if;
end $$;

alter table public.modelos_ia enable trigger trg_modelo_publicado_inmutable;

commit;
