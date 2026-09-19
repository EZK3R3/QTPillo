-- =============================================================================
-- QTPillo · migración 60 · activación forward-only del perfil CA6 v6
-- =============================================================================
begin;

-- La restricción histórica de pipeline no conoce el bloque CA6. Se reemplaza
-- solo en esta migración forward por la guardia de publicación v6; el contrato
-- completo continúa siendo validado por el schema/gate de contracts.
alter table public.configuraciones drop constraint if exists config_pipeline_esquema;
alter table public.configuraciones add constraint config_pipeline_esquema check (
  clave <> 'pipeline'
  or (
    jsonb_typeof(valor) = 'object'
    and valor->>'version' is not null
    and jsonb_typeof(valor->'etapas') = 'array'
    and (
      valor->>'version' <> 'v6'
      or (
        jsonb_typeof(valor->'contexto_geotemporal') = 'object'
        and valor->'contexto_geotemporal'->>'pipeline_version' = 'contexto-geotemporal.v1'
        and valor->'contexto_geotemporal'->>'precision_gps_max_m' = '100'
        and valor->'contexto_geotemporal'->>'captura_futuro_tolerancia_s' = '300'
      )
    )
  )
);

do $$
declare v_pipeline uuid; v_pipeline5 uuid; v_perfil5 uuid; v_perfil6 uuid; v_modelo uuid;
begin
  select id into v_pipeline5 from public.configuraciones where clave='pipeline' and version=5 and vigente_hasta is null;
  select id into v_perfil5 from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v5' limit 1;
  if v_pipeline5 is null or v_perfil5 is null then raise exception 'ca5_v5_requerido'; end if;
  update public.configuraciones
     set vigente_hasta = coalesce(vigente_hasta, now())
   where id = v_pipeline5 and vigente_hasta is null;
  select id into v_pipeline from public.configuraciones where clave='pipeline' and version=6;
  if v_pipeline is null then
    insert into public.configuraciones(clave,version,valor,descripcion)
    select 'pipeline',6,
      jsonb_set(c.valor,'{version}','"v6"'::jsonb) || jsonb_build_object(
        'contexto_geotemporal', jsonb_build_object(
          'version',1,'pipeline_version','contexto-geotemporal.v1','precision_gps_max_m',100,
          'captura_futuro_tolerancia_s',300,'calendario_anios_confiables',jsonb_build_array(2026),
          'presupuesto_global_ms',jsonb_build_object('desarrollo',7000,'produccion',7000),
          'reintento_espera_ms',250,'solar',jsonb_build_object('dia_min',0,'crepusculo_min',-6),
          'open_meteo',jsonb_build_object('timeout_ms',jsonb_build_object('desarrollo',2000,'produccion',2000),'cache_ttl_s',86400,'cache_max_entries',512,'concurrencia_max',2,'intervalo_minimo_ms',500),
          'overpass',jsonb_build_object('timeout_ms',jsonb_build_object('desarrollo',3000,'produccion',3000),'cache_ttl_s',900,'cache_max_entries',512,'concurrencia_max',1,'intervalo_minimo_ms',1000),
          'destinos_permitidos',jsonb_build_object('open_meteo',jsonb_build_array('https://archive-api.open-meteo.com/v1/archive'),'overpass',jsonb_build_array('https://overpass-api.de/api/interpreter')))),
      'Pipeline CA6: contexto geotemporal reproducible y minimizado.'
    from public.configuraciones c where c.id=v_pipeline5 returning id into v_pipeline;
  end if;
  select id into v_modelo from public.modelos_ia where clave='contexto-geotemporal-reporte';
  if v_modelo is null then
    insert into public.modelos_ia(clave,nombre,proveedor,tipo,version,licencia,parametros)
    values('contexto-geotemporal-reporte','Contexto geotemporal del reporte','QTPillo','motor_reglas','contexto-geotemporal.v1','Apache-2.0','{"fuentes":["solar","calendario","open_meteo","osm_overpass"],"observacion_visual":false}'::jsonb)
    returning id into v_modelo;
  end if;
  select id into v_perfil6 from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v6';
  if v_perfil6 is null then
    update antifraude.perfiles_ejecucion set estado='retirado', vigencia=tstzrange(lower(vigencia),now(),'[)') where id=v_perfil5 and estado='vigente';
    insert into antifraude.perfiles_ejecucion(clave,estado,configuracion_pipeline_id,configuracion_pesos_id,configuracion_umbrales_id,configuracion_bandas_id,calibracion_id,regla_agregacion,vigencia,aprobado_en,aprobacion_origen,notas)
    select 'perfil-2026-09-v6','borrador',v_pipeline,configuracion_pesos_id,configuracion_umbrales_id,configuracion_bandas_id,calibracion_id,regla_agregacion,tstzrange(now(),null,'[)'),now(),'migracion','Perfil CA6: señales geotemporales no evaluables sin observación visual.'
      from antifraude.perfiles_ejecucion where id=v_perfil5 returning id into v_perfil6;
    insert into antifraude.perfil_modelos(perfil_id,etapa,modelo_id)
      select v_perfil6,etapa,modelo_id from antifraude.perfil_modelos where perfil_id=v_perfil5 on conflict do nothing;
    insert into antifraude.perfil_modelos(perfil_id,etapa,modelo_id) values(v_perfil6,'contexto',v_modelo);
    update antifraude.perfiles_ejecucion set estado='vigente' where id=v_perfil6;
  end if;
end $$;

-- Proyección enriquecida: el motor de pico y placa ya no es dueño de señales CA6.
drop function if exists antifraude.perfil_vigente();
create function antifraude.perfil_vigente()
returns table (perfil_id uuid, clave text, calibrado boolean, pipeline jsonb, pesos jsonb, umbrales jsonb, bandas jsonb, regla_agregacion jsonb, modelos jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id,p.clave,p.calibracion_id is not null,cp.valor,cw.valor,
     cu.valor || jsonb_build_object('senales',coalesce((select jsonb_object_agg(x.key,x.value || jsonb_build_object('familia',sc.familia::text,'politica',antifraude.politica_senal_perfil(p.id,x.key))) from jsonb_each(cu.valor->'senales') x join antifraude.senales_catalogo sc on sc.clave=x.key),'{}'::jsonb)),
     cb.valor,p.regla_agregacion,coalesce((select jsonb_agg(jsonb_build_object('etapa',pm.etapa::text,'modelo_id',pm.modelo_id::text,'clave',m.clave,'version',m.version,'productor_id',case when m.clave='contexto-geotemporal-reporte' then 'contexto_geotemporal_reporte' when m.clave='hash-phash-imagehash' then 'duplicados_hashes' else m.clave end,'senales_esperadas',case when m.clave='contexto-geotemporal-reporte' then jsonb_build_array('hora_vs_sol','clima_coherente','osm_coherente') when m.clave='motor-reglas-pico-placa' and p.clave='perfil-2026-09-v6' then jsonb_build_array('gps_en_ciudad','exif_gps_desvio') when m.clave='motor-reglas-pico-placa' then jsonb_build_array('gps_en_ciudad','hora_vs_sol','exif_gps_desvio','clima_coherente','osm_coherente') else '[]'::jsonb end,'insumos',case when m.clave='contexto-geotemporal-reporte' then jsonb_build_array('contexto') when m.clave='motor-reglas-pico-placa' then jsonb_build_array('metadatos','resultados_previos') else jsonb_build_array('original') end) order by pm.etapa::text,m.clave) from antifraude.perfil_modelos pm join public.modelos_ia m on m.id=pm.modelo_id where pm.perfil_id=p.id),'[]'::jsonb)
  from antifraude.perfiles_ejecucion p join public.configuraciones cp on cp.id=p.configuracion_pipeline_id join public.configuraciones cw on cw.id=p.configuracion_pesos_id join public.configuraciones cu on cu.id=p.configuracion_umbrales_id join public.configuraciones cb on cb.id=p.configuracion_bandas_id
 where p.estado='vigente' and p.vigencia @> now() and not public.app_es_anonimo() limit 1;
$$;

-- `perfil_por_id` is the Worker lookup path; keep it on the same enriched
-- projection as `perfil_vigente`, otherwise the v6 context producer would be
-- present in the table but absent from the validated runtime profile.
drop function if exists antifraude.perfil_por_id(uuid);
create function antifraude.perfil_por_id(p_perfil_id uuid)
returns table (perfil_id uuid, clave text, calibrado boolean, pipeline jsonb, pesos jsonb, umbrales jsonb, bandas jsonb, regla_agregacion jsonb, modelos jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id,p.clave,p.calibracion_id is not null,cp.valor,cw.valor,
     cu.valor || jsonb_build_object('senales',coalesce((select jsonb_object_agg(x.key,x.value || jsonb_build_object('familia',sc.familia::text,'politica',antifraude.politica_senal_perfil(p.id,x.key))) from jsonb_each(cu.valor->'senales') x join antifraude.senales_catalogo sc on sc.clave=x.key),'{}'::jsonb)),
      cb.valor,p.regla_agregacion,coalesce((select jsonb_agg(jsonb_build_object('etapa',pm.etapa::text,'modelo_id',pm.modelo_id::text,'clave',m.clave,'version',m.version,'productor_id',case when m.clave='contexto-geotemporal-reporte' then 'contexto_geotemporal_reporte' when m.clave='hash-phash-imagehash' then 'duplicados_hashes' else m.clave end,'senales_esperadas',case when m.clave='contexto-geotemporal-reporte' then jsonb_build_array('hora_vs_sol','clima_coherente','osm_coherente') when m.clave='motor-reglas-pico-placa' and p.clave='perfil-2026-09-v6' then jsonb_build_array('gps_en_ciudad','exif_gps_desvio') when m.clave='motor-reglas-pico-placa' then jsonb_build_array('gps_en_ciudad','hora_vs_sol','exif_gps_desvio','clima_coherente','osm_coherente') else '[]'::jsonb end,'insumos',case when m.clave='contexto-geotemporal-reporte' then jsonb_build_array('contexto') when m.clave='motor-reglas-pico-placa' then jsonb_build_array('metadatos','resultados_previos') else jsonb_build_array('original') end) order by pm.etapa::text,m.clave) from antifraude.perfil_modelos pm join public.modelos_ia m on m.id=pm.modelo_id where pm.perfil_id=p.id),'[]'::jsonb)
  from antifraude.perfiles_ejecucion p join public.configuraciones cp on cp.id=p.configuracion_pipeline_id join public.configuraciones cw on cw.id=p.configuracion_pesos_id join public.configuraciones cu on cu.id=p.configuracion_umbrales_id join public.configuraciones cb on cb.id=p.configuracion_bandas_id
  where p.id=p_perfil_id and p.estado in ('vigente','retirado') and (coalesce(nullif(current_setting('role',true),'none'),session_user)='qtpillo_worker' or public.app_es_validador());
$$;

revoke all on function antifraude.perfil_vigente() from public,anon,authenticated,service_role;
grant execute on function antifraude.perfil_vigente() to qtpillo_worker;
revoke all on function antifraude.perfil_por_id(uuid) from public,anon,authenticated,service_role;
grant execute on function antifraude.perfil_por_id(uuid) to authenticated,qtpillo_worker;
commit;
