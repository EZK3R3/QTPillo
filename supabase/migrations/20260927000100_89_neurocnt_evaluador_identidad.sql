-- NeuroCNT evaluador: identidad separada, versionada e idempotente.
-- No modifica ni reutiliza la identidad shadow `innti-dev` ni la identidad VLM.
do $$
declare
  v_parametros jsonb := '{"uso":"neurocnt_evaluacion_normativa","servicio":"innti-dev","openai_compatible":true,"schema_salida":"neurocnt_resultado_normativo.v1","catalogo_version":1,"confianza_version":"confianza-informativa.v1","temperature":0,"max_candidatas":50,"timeout_s":60,"max_intentos":2,"transporte":"texto_preparado","sin_imagenes":true,"navegacion_libre":false}'::jsonb;
begin
  insert into public.modelos_ia
    (clave, nombre, proveedor, tipo, version, prompt_version, licencia, parametros, activo)
  values
    ('neurocnt-evaluador-innti-dev', 'Evaluación normativa NeuroCNT (innti-dev)', 'innti', 'llm',
     'innti-dev+prompt:neurocnt-evaluacion.v1', 'neurocnt-evaluacion.v1', 'comercial', v_parametros, true)
  on conflict (clave) do nothing;

  if not exists (
    select 1
      from public.modelos_ia
     where clave = 'neurocnt-evaluador-innti-dev'
       and nombre = 'Evaluación normativa NeuroCNT (innti-dev)'
       and proveedor = 'innti'
       and tipo = 'llm'
       and version = 'innti-dev+prompt:neurocnt-evaluacion.v1'
       and prompt_version = 'neurocnt-evaluacion.v1'
       and licencia = 'comercial'
       and parametros = v_parametros
       and activo = true
  ) then
    raise exception using errcode = 'P0001', message = 'neurocnt_evaluador_identidad_incompatible';
  end if;
end $$;
