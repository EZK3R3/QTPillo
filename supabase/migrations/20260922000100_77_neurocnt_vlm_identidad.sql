-- NeuroCNT VLM: identidad separada, versionada e idempotente.
-- No modifica ni reutiliza la identidad shadow `innti-dev`.
do $$
declare
  v_parametros jsonb := '{"uso":"neurocnt_percepcion_visual","servicio":"innti-dev","openai_compatible":true,"schema_salida":"neurocnt_hechos_visuales.v1","catalogo_version":1,"temperature":0,"min_evidencias":1,"max_evidencias":20,"timeout_s":60,"max_intentos":2,"transporte":"derivadas_minimizadas"}'::jsonb;
begin
  insert into public.modelos_ia
    (clave, nombre, proveedor, tipo, version, prompt_version, licencia, parametros, activo)
  values
    ('neurocnt-vlm-innti-dev', 'Percepción visual NeuroCNT (innti-dev)', 'innti', 'vlm',
     'innti-dev+prompt:neurocnt-percepcion.v2', 'neurocnt-percepcion.v2', 'comercial', v_parametros, true)
  on conflict (clave) do nothing;

  if not exists (
    select 1
      from public.modelos_ia
     where clave = 'neurocnt-vlm-innti-dev'
       and nombre = 'Percepción visual NeuroCNT (innti-dev)'
       and proveedor = 'innti'
       and tipo = 'vlm'
       and version = 'innti-dev+prompt:neurocnt-percepcion.v2'
       and prompt_version = 'neurocnt-percepcion.v2'
       and licencia = 'comercial'
       and parametros = v_parametros
       and activo = true
  ) then
    raise exception using errcode = 'P0001', message = 'neurocnt_vlm_identidad_incompatible';
  end if;
end $$;
