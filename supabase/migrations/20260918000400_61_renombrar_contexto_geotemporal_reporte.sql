-- =============================================================================
-- QTPillo · migración 61 · nombres funcionales para contexto geotemporal
-- =============================================================================
-- La migración 59 ya aplicada conserva sus nombres históricos. Este cambio es
-- forward-only: renombra las mismas funciones y el mismo modelo sin modificar
-- contratos, datos, permisos efectivos ni semántica de persistencia.
begin;

alter function public.preparar_contexto_ca6(uuid)
  rename to obtener_contexto_geotemporal_reporte;
alter function public.fijar_contexto_ca6(uuid, jsonb)
  rename to persistir_contexto_geotemporal_reporte;

update public.modelos_ia
   set clave = 'contexto-geotemporal-reporte',
       nombre = 'Contexto geotemporal del reporte'
 where clave = 'contexto-geotemporal-ca6';

-- La migración 60 materializó estas proyecciones con la clave histórica del
-- modelo. Al renombrarla, se conserva el contrato completo de la proyección
-- actualizando únicamente las condiciones funcionales del modelo geotemporal.
create or replace function antifraude.perfil_vigente()
returns table (perfil_id uuid, clave text, calibrado boolean, pipeline jsonb, pesos jsonb, umbrales jsonb, bandas jsonb, regla_agregacion jsonb, modelos jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id,p.clave,p.calibracion_id is not null,cp.valor,cw.valor,
     cu.valor || jsonb_build_object('senales',coalesce((select jsonb_object_agg(x.key,x.value || jsonb_build_object('familia',sc.familia::text,'politica',antifraude.politica_senal_perfil(p.id,x.key))) from jsonb_each(cu.valor->'senales') x join antifraude.senales_catalogo sc on sc.clave=x.key),'{}'::jsonb)),
     cb.valor,p.regla_agregacion,coalesce((select jsonb_agg(jsonb_build_object('etapa',pm.etapa::text,'modelo_id',pm.modelo_id::text,'clave',m.clave,'version',m.version,'productor_id',case when m.clave='contexto-geotemporal-reporte' then 'contexto_geotemporal_reporte' when m.clave='hash-phash-imagehash' then 'duplicados_hashes' else m.clave end,'senales_esperadas',case when m.clave='contexto-geotemporal-reporte' then jsonb_build_array('hora_vs_sol','clima_coherente','osm_coherente') when m.clave='motor-reglas-pico-placa' and p.clave='perfil-2026-09-v6' then jsonb_build_array('gps_en_ciudad','exif_gps_desvio') when m.clave='motor-reglas-pico-placa' then jsonb_build_array('gps_en_ciudad','hora_vs_sol','exif_gps_desvio','clima_coherente','osm_coherente') else '[]'::jsonb end,'insumos',case when m.clave='contexto-geotemporal-reporte' then jsonb_build_array('contexto') when m.clave='motor-reglas-pico-placa' then jsonb_build_array('metadatos','resultados_previos') else jsonb_build_array('original') end) order by pm.etapa::text,m.clave) from antifraude.perfil_modelos pm join public.modelos_ia m on m.id=pm.modelo_id where pm.perfil_id=p.id),'[]'::jsonb)
  from antifraude.perfiles_ejecucion p join public.configuraciones cp on cp.id=p.configuracion_pipeline_id join public.configuraciones cw on cw.id=p.configuracion_pesos_id join public.configuraciones cu on cu.id=p.configuracion_umbrales_id join public.configuraciones cb on cb.id=p.configuracion_bandas_id
 where p.estado='vigente' and p.vigencia @> now() and not public.app_es_anonimo() limit 1;
$$;

create or replace function antifraude.perfil_por_id(p_perfil_id uuid)
returns table (perfil_id uuid, clave text, calibrado boolean, pipeline jsonb, pesos jsonb, umbrales jsonb, bandas jsonb, regla_agregacion jsonb, modelos jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id,p.clave,p.calibracion_id is not null,cp.valor,cw.valor,
     cu.valor || jsonb_build_object('senales',coalesce((select jsonb_object_agg(x.key,x.value || jsonb_build_object('familia',sc.familia::text,'politica',antifraude.politica_senal_perfil(p.id,x.key))) from jsonb_each(cu.valor->'senales') x join antifraude.senales_catalogo sc on sc.clave=x.key),'{}'::jsonb)),
     cb.valor,p.regla_agregacion,coalesce((select jsonb_agg(jsonb_build_object('etapa',pm.etapa::text,'modelo_id',pm.modelo_id::text,'clave',m.clave,'version',m.version,'productor_id',case when m.clave='contexto-geotemporal-reporte' then 'contexto_geotemporal_reporte' when m.clave='hash-phash-imagehash' then 'duplicados_hashes' else m.clave end,'senales_esperadas',case when m.clave='contexto-geotemporal-reporte' then jsonb_build_array('hora_vs_sol','clima_coherente','osm_coherente') when m.clave='motor-reglas-pico-placa' and p.clave='perfil-2026-09-v6' then jsonb_build_array('gps_en_ciudad','exif_gps_desvio') when m.clave='motor-reglas-pico-placa' then jsonb_build_array('gps_en_ciudad','hora_vs_sol','exif_gps_desvio','clima_coherente','osm_coherente') else '[]'::jsonb end,'insumos',case when m.clave='contexto-geotemporal-reporte' then jsonb_build_array('contexto') when m.clave='motor-reglas-pico-placa' then jsonb_build_array('metadatos','resultados_previos') else jsonb_build_array('original') end) order by pm.etapa::text,m.clave) from antifraude.perfil_modelos pm join public.modelos_ia m on m.id=pm.modelo_id where pm.perfil_id=p.id),'[]'::jsonb)
  from antifraude.perfiles_ejecucion p join public.configuraciones cp on cp.id=p.configuracion_pipeline_id join public.configuraciones cw on cw.id=p.configuracion_pesos_id join public.configuraciones cu on cu.id=p.configuracion_umbrales_id join public.configuraciones cb on cb.id=p.configuracion_bandas_id
 where p.id=p_perfil_id and p.estado in ('vigente','retirado') and (coalesce(nullif(current_setting('role',true),'none'),session_user)='qtpillo_worker' or public.app_es_validador());
$$;

revoke all on function public.obtener_contexto_geotemporal_reporte(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.persistir_contexto_geotemporal_reporte(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.obtener_contexto_geotemporal_reporte(uuid)
  to qtpillo_worker;
grant execute on function public.persistir_contexto_geotemporal_reporte(uuid, jsonb)
  to qtpillo_worker;

commit;
