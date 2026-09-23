-- QTPillo · migración 81 · perfil v10 append-only con la revisión ia-generada.v2
-- Forward-only: no toca los snapshots 09/26/62–78 ni reescribe los perfiles v1–v9.
-- Reutiliza los umbrales de v9 (no hay señal nueva): solo cambia la revisión del
-- prompt del productor de IA generada. El pin exacto por versión vive en runtime.
begin;

do $$
declare
  v_pipeline9 uuid;
  v_perfil9 uuid;
  v_perfil10 uuid;
  v_valor jsonb;
begin
  select id into v_pipeline9 from public.configuraciones
   where clave = 'pipeline' and version = 9 order by id desc limit 1;
  select id into v_perfil9 from antifraude.perfiles_ejecucion
   where clave = 'perfil-2026-09-v9' order by id desc limit 1;
  if v_pipeline9 is null or v_perfil9 is null then
    raise exception 'ia_generada_v10_requiere_perfil_v9';
  end if;

  -- 1. Clonar el pipeline v9 y publicar v10 con la revisión v2 del prompt.
  select valor into v_valor from public.configuraciones where id = v_pipeline9;
  v_valor := jsonb_set(v_valor, '{ia_generada,revision_autorizada}',
                       '"innti-dev+prompt:ia-generada.v2"'::jsonb);
  v_valor := jsonb_set(v_valor, '{ia_generada,prompt_version}', '"ia-generada.v2"'::jsonb);
  v_valor := jsonb_set(v_valor, '{version}', '"v10"'::jsonb);
  update public.configuraciones
     set vigente_hasta = coalesce(vigente_hasta, now())
   where id = v_pipeline9 and vigente_hasta is null;
  insert into public.configuraciones (clave, version, valor, descripcion)
  values ('pipeline', 10, v_valor,
          'Pipeline v10: revision ia-generada.v2 del prompt del productor remoto.');

  -- 2. Clonar el perfil v9 y publicar v10 reutilizando sus umbrales.
  insert into antifraude.perfiles_ejecucion
    (clave, estado, configuracion_pipeline_id, configuracion_pesos_id,
     configuracion_umbrales_id, configuracion_bandas_id, calibracion_id,
     regla_agregacion, vigencia, aprobado_en, aprobacion_origen, notas)
  select 'perfil-2026-09-v10', 'borrador',
         (select id from public.configuraciones where clave = 'pipeline' and version = 10
           order by id desc limit 1),
         configuracion_pesos_id, configuracion_umbrales_id, configuracion_bandas_id,
         calibracion_id, regla_agregacion, tstzrange(now(), null, '[)'), now(), 'migracion',
         'Perfil v10: revision ia-generada.v2 del prompt; sin senal nueva ni cambio de umbrales.'
    from antifraude.perfiles_ejecucion where id = v_perfil9
  returning id into v_perfil10;

  -- v9 ya asocia todos los productores (incluido splicing): se copian tal cual.
  insert into antifraude.perfil_modelos (perfil_id, etapa, modelo_id)
    select v_perfil10, etapa, modelo_id from antifraude.perfil_modelos
     where perfil_id = v_perfil9;

  update antifraude.perfiles_ejecucion
     set estado = 'retirado', vigencia = tstzrange(lower(vigencia), now(), '[)')
   where id = v_perfil9 and estado = 'vigente';
  update antifraude.perfiles_ejecucion set estado = 'vigente' where id = v_perfil10;
end $$;

-- Las señales shadow siguen siendo observables y nunca bloquean; v10 se suma a las
-- ramas existentes sin abrir ninguna compuerta productiva.
create or replace function antifraude.politica_senal_perfil(
  p_perfil_id uuid, p_clave text
) returns public.politica_senal
language sql stable security definer set search_path = '' as $$
  select case
    when p.clave in ('perfil-2026-09-v7', 'perfil-2026-09-v8', 'perfil-2026-09-v9', 'perfil-2026-09-v10')
      and p_clave = 'moire_fft'
      then 'degradante'::public.politica_senal
    when p.clave in ('perfil-2026-09-v8', 'perfil-2026-09-v9', 'perfil-2026-09-v10')
      and p_clave = 'ia_generada_prob'
      then 'degradante'::public.politica_senal
    when p.clave in ('perfil-2026-09-v9', 'perfil-2026-09-v10')
      and p_clave in ('splicing_prob', 'trufor_prob')
      then 'degradante'::public.politica_senal
    when p_clave = 'phash_dup'
      and (cu.valor #>> '{senales,phash_dup,veto}') is not null
      then 'bloqueante'::public.politica_senal
    when p_clave = 'phash_dup'
      and coalesce((cw.valor -> 'familias' -> 'duplicado' -> 'senales' ->> 'phash_dup')::numeric, 0) > 0
      then 'bloqueante'::public.politica_senal
    else coalesce(sc.politica, 'informativa'::public.politica_senal)
  end
    from antifraude.perfiles_ejecucion p
    join public.configuraciones cw on cw.id = p.configuracion_pesos_id
    join public.configuraciones cu on cu.id = p.configuracion_umbrales_id
    left join antifraude.senales_catalogo sc on sc.clave = p_clave
   where p.id = p_perfil_id;
$$;

revoke all on function antifraude.politica_senal_perfil(uuid, text)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
grant execute on function antifraude.politica_senal_perfil(uuid, text) to qtpillo_worker;

commit;
