-- =============================================================================
-- QTPillo · test 40 · contrato, RPC, ACL e idempotencia del contexto geotemporal
-- Cubre CA6 (CA-pixelguard-contexto-geotemporal) · valida lotes 59 y 61
-- contexto_reporte.v1 sha256:c2d7e59cd00461071ab27104361957a3811c27fa137db953f77bbe76509cd2f3
-- packages/contracts/contexto_geotemporal_contracts.py --check
-- Los rechazos que dependen de contexto_reporte.v1 (claves desconocidas, mapillary)
-- los aplica json_matches_schema: solo se evalúan con pg_jsonschema real; en el arnés
-- se omiten con skip().
-- =============================================================================
begin;
select plan(31);
grant qtpillo_worker to postgres;
grant usage on schema extensions to qtpillo_worker;

select has_column('public','contexto_reporte','instante_objetivo','contexto: instante objetivo');
select has_column('public','contexto_reporte','timezone','contexto: timezone canónica');
select has_column('public','contexto_reporte','azimut_solar_deg','contexto: azimut solar');
select has_column('public','contexto_reporte','fuentes_disponibles','contexto: fuentes disponibles');
select has_column('public','contexto_reporte','fuentes_reales','contexto: fuentes reales');
select has_column('public','contexto_reporte','contexto_version','contexto: versión');
select has_function('public','obtener_contexto_geotemporal_reporte', ARRAY['uuid'],'obtener_contexto_geotemporal_reporte existe');
select has_function('public','persistir_contexto_geotemporal_reporte', ARRAY['uuid','jsonb'],'persistir_contexto_geotemporal_reporte existe');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
           where n.nspname='public' and p.proname='persistir_contexto_geotemporal_reporte'), 1::bigint,
          'una RPC de fijación');
select ok(has_table_privilege('qtpillo_worker','public.contexto_reporte','SELECT'),
          'worker conserva SELECT para reconstruir el contexto previo');
select ok(not has_table_privilege('qtpillo_worker','public.contexto_reporte','INSERT'),
          'worker no inserta directamente contexto');
select ok(not has_table_privilege('qtpillo_worker','public.contexto_reporte','UPDATE'),
          'worker no actualiza directamente contexto');
select ok(has_function_privilege('qtpillo_worker','public.obtener_contexto_geotemporal_reporte(uuid)','EXECUTE'),
          'worker puede preparar por RPC');
select ok(has_function_privilege('qtpillo_worker','public.persistir_contexto_geotemporal_reporte(uuid,jsonb)','EXECUTE'),
          'worker puede fijar por RPC');

insert into auth.users (instance_id,id,aud,role,email,created_at,updated_at)
values ('00000000-0000-0000-0000-000000000000',
        '40000000-0000-4000-8000-000000000001','authenticated','authenticated',
        't40-author@qtpillo.test',now(),now())
on conflict (id) do nothing;

insert into public.reportes
  (id,autor_id,ubicacion,precision_gps_m,capturado_en,ciudad_id,aviso_legal_id,consentimiento_hash)
select '40000000-0000-4000-8000-000000000010',
       '40000000-0000-4000-8000-000000000001',
       extensions.st_setsrid(extensions.st_makepoint(-75.56,6.25),4326)::extensions.geography,
       10, clock_timestamp() - interval '1 minute', '05001', a.id, a.sha256
  from public.avisos_legales a where a.vigente_hasta is null limit 1;
insert into public.analisis (id,reporte_id,version,estado)
values ('40000000-0000-4000-8000-000000000011',
        '40000000-0000-4000-8000-000000000010',1,'en_proceso');

do $$
declare
  v_objetivo timestamptz := (select capturado_en from public.reportes
    where id='40000000-0000-4000-8000-000000000010');
  v_consultado timestamptz := clock_timestamp();
  v_payload jsonb;
  v_parcial jsonb;
begin
  v_payload := jsonb_build_object(
    'version','contexto_reporte.v1',
    'direccion_aproximada','Carrera 43A','barrio','La Candelaria','comuna','Medellín',
     'es_dia_habil',(
       extract(isodow from (v_objetivo at time zone 'America/Bogota')) between 1 and 5
       and not exists (
         select 1 from public.dias_no_habiles d
          where d.verificado
            and d.fecha = (v_objetivo at time zone 'America/Bogota')::date
            and (d.ciudad_id is null or d.ciudad_id = '05001')
       )
     ),
     'es_festivo',exists (
       select 1 from public.dias_no_habiles d
        where d.verificado
          and d.fecha = (v_objetivo at time zone 'America/Bogota')::date
          and (d.ciudad_id is null or d.ciudad_id = '05001')
     ),
     'hora_local',to_char(v_objetivo at time zone 'America/Bogota','HH24:MI:SS'),
    'posicion_sol','dia','elevacion_solar_deg',48.1,'azimut_solar_deg',271.0,
    'clima',jsonb_build_object('weather_code',2,'cloud_cover',20,'precipitation',0,'rain',0,'snowfall',0),
    'osm_tags',jsonb_build_object('name','Carrera 43A','highway','tertiary'),
    'mapillary',null,
    'fuentes',jsonb_build_array(
      jsonb_build_object('nombre','solar','proveedor','astral','estado','real','causa','ok','instante_objetivo',v_objetivo,'consultado_en',v_consultado,'dato_fuente_en',v_objetivo,'desfase_s',0,'intentos',1,'latencias_ms',jsonb_build_array(0),'cache_usada',false,'cache_edad_s',null),
      jsonb_build_object('nombre','calendario','proveedor','qtpillo','estado','real','causa','ok','instante_objetivo',v_objetivo,'consultado_en',v_consultado,'dato_fuente_en',v_objetivo,'desfase_s',0,'intentos',1,'latencias_ms',jsonb_build_array(0),'cache_usada',false,'cache_edad_s',null),
      jsonb_build_object('nombre','open_meteo','proveedor','open-meteo','estado','real','causa','ok','instante_objetivo',v_objetivo,'consultado_en',v_consultado,'dato_fuente_en',v_objetivo,'desfase_s',0,'intentos',1,'latencias_ms',jsonb_build_array(1),'cache_usada',false,'cache_edad_s',null),
      jsonb_build_object('nombre','osm_overpass','proveedor','overpass','estado','real','causa','ok','instante_objetivo',v_objetivo,'consultado_en',v_consultado,'dato_fuente_en',v_consultado,'desfase_s',60,'intentos',1,'latencias_ms',jsonb_build_array(1),'cache_usada',false,'cache_edad_s',null)
    ),
    'origen_dato','real','calculado_en',v_consultado,
    'pipeline_version','contexto-geotemporal.v1','instante_objetivo',v_objetivo,
    'timezone','America/Bogota','fuentes_disponibles',4,'fuentes_reales',4
  );
  v_parcial := v_payload || jsonb_build_object(
    'direccion_aproximada',null,'barrio',null,'comuna',null,'clima',null,'osm_tags',null,
    'fuentes_disponibles',2,'fuentes_reales',2,
    'fuentes',jsonb_build_array(
      v_payload->'fuentes'->0, v_payload->'fuentes'->1,
      jsonb_build_object('nombre','open_meteo','proveedor','open-meteo','estado','no_disponible','causa','respuesta_vacia','instante_objetivo',v_objetivo,'consultado_en',v_consultado,'dato_fuente_en',null,'desfase_s',null,'intentos',1,'latencias_ms',jsonb_build_array(1),'cache_usada',false,'cache_edad_s',null),
      jsonb_build_object('nombre','osm_overpass','proveedor','overpass','estado','no_disponible','causa','respuesta_vacia','instante_objetivo',v_objetivo,'consultado_en',v_consultado,'dato_fuente_en',null,'desfase_s',null,'intentos',1,'latencias_ms',jsonb_build_array(1),'cache_usada',false,'cache_edad_s',null)
    )
  );
  perform set_config('qtpillo.t40_payload',v_payload::text,true);
  perform set_config('qtpillo.t40_partial',v_parcial::text,true);
end $$;

set local role qtpillo_worker;
select is((select timezone from public.obtener_contexto_geotemporal_reporte(
  '40000000-0000-4000-8000-000000000011')),'America/Bogota',
  'preparar devuelve la timezone de la ciudad activa');
select is((select capturado_en from public.obtener_contexto_geotemporal_reporte(
  '40000000-0000-4000-8000-000000000011')),
  (select capturado_en from public.reportes where id='40000000-0000-4000-8000-000000000010'),
  'preparar devuelve el instante canónico del reporte');
select ok((select contexto_previo is null from public.obtener_contexto_geotemporal_reporte(
  '40000000-0000-4000-8000-000000000011')),
  'preparar distingue una fila previa inexistente');
select is((select estado from public.persistir_contexto_geotemporal_reporte(
  '40000000-0000-4000-8000-000000000011',current_setting('qtpillo.t40_partial')::jsonb)),
  'insertado','retry inicial persiste contexto parcial');
select is((select estado from public.persistir_contexto_geotemporal_reporte(
  '40000000-0000-4000-8000-000000000011',current_setting('qtpillo.t40_partial')::jsonb)),
  'conservado','payload idéntico es idempotente');
select is((select estado from public.persistir_contexto_geotemporal_reporte(
  '40000000-0000-4000-8000-000000000011',current_setting('qtpillo.t40_payload')::jsonb)),
  'actualizado','retry completo mejora el contexto parcial');
select is((select count(*)::int from public.contexto_reporte
           where reporte_id='40000000-0000-4000-8000-000000000010'),1,
          'la persistencia sigue siendo 1:1');
select is((select fuentes_disponibles::int from public.contexto_reporte
           where reporte_id='40000000-0000-4000-8000-000000000010'),4,
          'fuentes_disponibles se materializa desde las fuentes');
select is((select fuentes_reales::int from public.contexto_reporte
           where reporte_id='40000000-0000-4000-8000-000000000010'),4,
          'fuentes_reales se materializa desde las fuentes');
select is((select mapillary from public.contexto_reporte
           where reporte_id='40000000-0000-4000-8000-000000000010'),null::jsonb,
          'mapillary permanece nulo');
select is((select estado from public.persistir_contexto_geotemporal_reporte(
  '40000000-0000-4000-8000-000000000011',current_setting('qtpillo.t40_partial')::jsonb)),
  'conservado','un retry con menor completitud no hace downgrade');

select case
  when not exists (select 1 from pg_extension where extname = 'pg_jsonschema')
    then skip('pg_jsonschema no disponible en el arnes: contexto_reporte.v1 solo se evalua en Supabase', 1)
  else throws_like($$select * from public.persistir_contexto_geotemporal_reporte(
    '40000000-0000-4000-8000-000000000011',
    current_setting('qtpillo.t40_payload')::jsonb || '{"campo_personal":"no"}'::jsonb)$$,
    '%contexto_payload_invalido%','una clave top-level desconocida se rechaza')
end;
select case
  when not exists (select 1 from pg_extension where extname = 'pg_jsonschema')
    then skip('pg_jsonschema no disponible en el arnes: contexto_reporte.v1 solo se evalua en Supabase', 1)
  else throws_like($$select * from public.persistir_contexto_geotemporal_reporte(
    '40000000-0000-4000-8000-000000000011',
    jsonb_set(current_setting('qtpillo.t40_payload')::jsonb,'{clima,campo_extra}','1'::jsonb))$$,
    '%contexto_payload_invalido%','una clave de clima desconocida se rechaza')
end;
select throws_like($$select * from public.persistir_contexto_geotemporal_reporte(
  '40000000-0000-4000-8000-000000000011',
  jsonb_set(current_setting('qtpillo.t40_payload')::jsonb,'{fuentes_disponibles}','3'::jsonb))$$,
  '%contexto_invariantes_fuentes_invalidas%','los conteos no pueden ser declarativos');
select throws_like($$select * from public.persistir_contexto_geotemporal_reporte(
  '40000000-0000-4000-8000-000000000011',
  jsonb_set(current_setting('qtpillo.t40_payload')::jsonb,'{instante_objetivo}',to_jsonb('2025-01-01T00:00:00Z'::text)))$$,
  '%contexto_objetivo_no_canonico%','un instante objetivo falso se rechaza');
select case
  when not exists (select 1 from pg_extension where extname = 'pg_jsonschema')
    then skip('pg_jsonschema no disponible en el arnes: contexto_reporte.v1 solo se evalua en Supabase', 1)
  else throws_like($$select * from public.persistir_contexto_geotemporal_reporte(
    '40000000-0000-4000-8000-000000000011',
    jsonb_set(current_setting('qtpillo.t40_payload')::jsonb,'{mapillary}','{}'::jsonb))$$,
    '%contexto_payload_invalido%','mapillary no puede activarse')
end;
reset role;

update public.analisis set estado='fallido', error_codigo='t40_cerrado'
 where id='40000000-0000-4000-8000-000000000011';
set local role qtpillo_worker;
select throws_like($$select * from public.persistir_contexto_geotemporal_reporte(
  '40000000-0000-4000-8000-000000000011',current_setting('qtpillo.t40_payload')::jsonb)$$,
  '%analisis_inexistente_o_cerrado%','una corrida cerrada no admite reprocesamiento');
reset role;

select * from finish();
rollback;
