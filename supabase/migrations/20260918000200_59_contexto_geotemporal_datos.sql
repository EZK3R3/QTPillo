-- =============================================================================
-- QTPillo · migración 59 · contexto geotemporal CA6
-- Forward-only: la fila sigue siendo 1:1 y los simuladores legacy no se endurecen.
-- =============================================================================
begin;

alter table public.contexto_reporte
  add column if not exists instante_objetivo timestamptz,
  add column if not exists timezone text,
  add column if not exists azimut_solar_deg numeric(6,2),
  add column if not exists fuentes_disponibles smallint,
  add column if not exists fuentes_reales smallint,
   add column if not exists contexto_version text;

-- CONTEXTO_REPORTE_V1_SCHEMA_BEGIN
-- Literal generado desde packages/contracts/schemas/contexto_reporte.v1.json.
create or replace function public.contexto_reporte_v1_schema()
returns json
language sql immutable
set search_path = '' as $$
  select $context${"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/contexto_reporte.v1.json","title":"contexto_reporte.v1","description":"Contexto geotemporal minimizado, reproducible e idempotente de un reporte.","type":"object","additionalProperties":false,"required":["version","direccion_aproximada","barrio","comuna","es_dia_habil","es_festivo","hora_local","posicion_sol","elevacion_solar_deg","azimut_solar_deg","clima","osm_tags","mapillary","fuentes","origen_dato","calculado_en","pipeline_version","instante_objetivo","timezone","fuentes_disponibles","fuentes_reales"],"properties":{"version":{"const":"contexto_reporte.v1"},"direccion_aproximada":{"type":["string","null"],"maxLength":120},"barrio":{"type":["string","null"],"maxLength":100},"comuna":{"type":["string","null"],"maxLength":100},"es_dia_habil":{"type":["boolean","null"]},"es_festivo":{"type":["boolean","null"]},"hora_local":{"type":["string","null"],"pattern":"^(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$"},"posicion_sol":{"enum":["dia","crepusculo","noche",null]},"elevacion_solar_deg":{"type":["number","null"],"minimum":-90,"maximum":90},"azimut_solar_deg":{"type":["number","null"],"minimum":0,"exclusiveMaximum":360},"clima":{"oneOf":[{"type":"null"},{"type":"object","additionalProperties":false,"properties":{"weather_code":{"type":["integer","null"],"minimum":0,"maximum":99},"cloud_cover":{"type":["number","null"],"minimum":0,"maximum":100},"precipitation":{"type":["number","null"],"minimum":0},"rain":{"type":["number","null"],"minimum":0},"snowfall":{"type":["number","null"],"minimum":0}},"required":["weather_code","cloud_cover","precipitation","rain","snowfall"]}]},"osm_tags":{"oneOf":[{"type":"null"},{"type":"object","additionalProperties":false,"properties":{"name":{"type":["string","null"],"maxLength":120},"highway":{"type":["string","null"],"maxLength":60},"cycleway":{"type":["string","null"],"maxLength":60},"cycleway:left":{"type":["string","null"],"maxLength":60},"cycleway:right":{"type":["string","null"],"maxLength":60},"busway":{"type":["string","null"],"maxLength":60},"sidewalk":{"type":["string","null"],"maxLength":60},"surface":{"type":["string","null"],"maxLength":60},"lit":{"type":["string","null"],"maxLength":20},"lanes":{"type":["string","null"],"maxLength":20},"oneway":{"type":["string","null"],"maxLength":20},"maxspeed":{"type":["string","null"],"maxLength":20}}}]},"mapillary":{"const":null},"fuentes":{"type":"array","minItems":4,"maxItems":4,"uniqueItems":true,"x-uniqueItemsBy":["nombre"],"items":{"$ref":"#/$defs/fuente"}},"origen_dato":{"enum":["real","simulado"]},"calculado_en":{"type":"string","format":"date-time"},"pipeline_version":{"const":"contexto-geotemporal.v1"},"instante_objetivo":{"type":["string","null"],"format":"date-time"},"timezone":{"type":["string","null"],"maxLength":80},"fuentes_disponibles":{"type":"integer","minimum":0,"maximum":4},"fuentes_reales":{"type":"integer","minimum":0,"maximum":4}},"$defs":{"fuente":{"type":"object","additionalProperties":false,"required":["nombre","proveedor","estado","causa","instante_objetivo","consultado_en","dato_fuente_en","desfase_s","intentos","latencias_ms","cache_usada","cache_edad_s"],"properties":{"nombre":{"enum":["solar","calendario","open_meteo","osm_overpass"]},"proveedor":{"type":"string","minLength":1,"maxLength":100},"estado":{"enum":["real","simulada","no_disponible","no_aplicable"]},"causa":{"enum":["ok","precondicion_ubicacion","precondicion_instante","ciudad_no_disponible","fuera_cobertura","respuesta_vacia","fecha_no_soportada","ubicacion_no_soportada","timeout","conectividad","http_transitorio","http_invalido","salida_invalida","presupuesto_agotado","cache"]},"instante_objetivo":{"type":["string","null"],"format":"date-time"},"consultado_en":{"type":["string","null"],"format":"date-time"},"dato_fuente_en":{"type":["string","null"],"format":"date-time"},"desfase_s":{"type":["number","null"]},"intentos":{"type":"integer","minimum":0,"maximum":2},"latencias_ms":{"type":"array","maxItems":2,"items":{"type":"number","minimum":0}},"cache_usada":{"type":"boolean"},"cache_edad_s":{"type":["number","null"],"minimum":0}}}}}$context$::json;
$$;
-- CONTEXTO_REPORTE_V1_SCHEMA_END

-- PostgreSQL no permite subconsultas directamente dentro de una restricción
-- CHECK. La función es inmutable porque solo inspecciona el JSON recibido.
create or replace function public.contexto_fuentes_unicas(p_fuentes jsonb)
returns boolean
language sql immutable
set search_path = '' as $$
  select case
    when jsonb_typeof(p_fuentes) <> 'array'
      or jsonb_array_length(p_fuentes) <> 4 then false
    else
      (select count(distinct f->>'nombre') = 4
         from jsonb_array_elements(p_fuentes) f)
      and
      (select count(*) = 4
         from jsonb_array_elements(p_fuentes) f
        where f->>'nombre' in ('solar','calendario','open_meteo','osm_overpass'))
  end;
$$;

create or replace function public.contexto_completitud_derivada(
  p_fuentes jsonb, p_disponibles jsonb, p_reales jsonb
)
returns boolean
language sql immutable
set search_path = '' as $$
  select (p_disponibles #>> '{}')::smallint = (
           select count(*) filter (where f->>'estado' in ('real','simulada'))::smallint
           from jsonb_array_elements(p_fuentes) f)
     and (p_reales #>> '{}')::smallint = (
           select count(*) filter (where f->>'estado' = 'real')::smallint
           from jsonb_array_elements(p_fuentes) f);
$$;

create or replace function public.contexto_estados_coherentes(p_payload jsonb)
returns boolean
language sql immutable
set search_path = '' as $$
  with fuente as (
    select f->>'nombre' as nombre, f->>'estado' as estado
      from jsonb_array_elements(p_payload->'fuentes') f
  )
  select
    -- A materialized solar value is the only thing that can justify a
    -- successful solar source; a degraded source must leave all three null.
     ((select estado in ('real','simulada') from fuente where nombre='solar')
        = (p_payload->>'posicion_sol' is not null
           and p_payload->>'elevacion_solar_deg' is not null
           and p_payload->>'azimut_solar_deg' is not null))
    and
    ((select estado in ('real','simulada') from fuente where nombre='calendario')
       = (p_payload->>'hora_local' is not null
          and p_payload->'es_dia_habil' is not null
          and p_payload->'es_festivo' is not null))
    and
     ((select estado in ('real','simulada') from fuente where nombre='open_meteo')
        = (jsonb_typeof(p_payload->'clima') <> 'null'))
    and
     ((select estado in ('real','simulada') from fuente where nombre='osm_overpass')
        = (jsonb_typeof(p_payload->'osm_tags') <> 'null'
          or p_payload->>'direccion_aproximada' is not null
          or p_payload->>'barrio' is not null
          or p_payload->>'comuna' is not null));
$$;

alter table public.contexto_reporte
  drop constraint if exists contexto_geotemporal_v1_completo;
alter table public.contexto_reporte
  add constraint contexto_geotemporal_v1_completo check (
    pipeline_version <> 'contexto-geotemporal.v1' or
    extensions.json_matches_schema(
      public.contexto_reporte_v1_schema(),
      jsonb_build_object(
        'version', contexto_version,
        'direccion_aproximada', direccion_aproximada,
        'barrio', barrio,
        'comuna', comuna,
        'es_dia_habil', es_dia_habil,
        'es_festivo', es_festivo,
        'hora_local', case when hora_local is null then null else to_char(hora_local, 'HH24:MI:SS') end,
        'posicion_sol', posicion_sol,
        'elevacion_solar_deg', elevacion_solar_deg,
        'azimut_solar_deg', azimut_solar_deg,
        'clima', clima,
        'osm_tags', osm_tags,
        'mapillary', mapillary,
        'fuentes', fuentes,
        'origen_dato', origen_dato::text,
        'calculado_en', calculado_en,
        'pipeline_version', pipeline_version,
        'instante_objetivo', instante_objetivo,
        'timezone', timezone,
        'fuentes_disponibles', fuentes_disponibles,
        'fuentes_reales', fuentes_reales
      )::json
    )
  );
alter table public.contexto_reporte
  drop constraint if exists contexto_geotemporal_fuentes_unicas;
alter table public.contexto_reporte
  add constraint contexto_geotemporal_fuentes_unicas check (
    pipeline_version <> 'contexto-geotemporal.v1'
   or public.contexto_fuentes_unicas(fuentes)
  );
alter table public.contexto_reporte
  drop constraint if exists contexto_geotemporal_estados_coherentes;
alter table public.contexto_reporte
  add constraint contexto_geotemporal_estados_coherentes check (
    pipeline_version <> 'contexto-geotemporal.v1'
    or public.contexto_estados_coherentes(jsonb_build_object(
      'version', contexto_version,
      'posicion_sol', posicion_sol,
      'elevacion_solar_deg', elevacion_solar_deg,
      'azimut_solar_deg', azimut_solar_deg,
      'hora_local', case when hora_local is null then null else to_char(hora_local, 'HH24:MI:SS') end,
      'es_dia_habil', es_dia_habil,
      'es_festivo', es_festivo,
      'clima', clima,
      'osm_tags', osm_tags,
      'direccion_aproximada', direccion_aproximada,
      'barrio', barrio,
      'comuna', comuna,
      'fuentes', fuentes
    ))
  );

comment on column public.contexto_reporte.instante_objetivo is
  'capturado_en validado; nunca se sustituye por recibido_en o procesamiento.';
comment on column public.contexto_reporte.contexto_version is
  'Contrato cerrado de CA6. La fila legacy del simulador puede permanecer sin valor.';

create or replace function public.preparar_contexto_ca6(p_analisis_id uuid)
returns table (
  analisis_id uuid, reporte_id uuid, capturado_en timestamptz, recibido_en timestamptz,
  latitud double precision, longitud double precision, precision_gps_m numeric,
  ciudad_id text, timezone text, calendario jsonb, contexto_previo jsonb
)
language plpgsql security definer set search_path = '' as $$
declare v_estado text;
begin
  select a.estado::text into v_estado from public.analisis a where a.id = p_analisis_id;
  if v_estado is null or v_estado <> 'en_proceso' then
    raise exception 'analisis_inexistente_o_cerrado';
  end if;
  return query
  select a.id, r.id, r.capturado_en, r.recibido_en, r.latitud, r.longitud,
         r.precision_gps_m, r.ciudad_id, c.timezone,
         coalesce((select jsonb_agg(jsonb_build_object(
           'fecha', d.fecha, 'ciudad_id', d.ciudad_id, 'verificado', d.verificado))
           from public.dias_no_habiles d
          where d.verificado and extract(year from d.fecha) = 2026
            and (d.ciudad_id is null or d.ciudad_id = r.ciudad_id)), '[]'::jsonb),
         to_jsonb(cr)
    from public.analisis a
    join public.reportes r on r.id = a.reporte_id
    left join public.ciudades c on c.codigo_dane = r.ciudad_id and c.activa
    left join public.contexto_reporte cr on cr.reporte_id = r.id
   where a.id = p_analisis_id;
end;
$$;

create or replace function public.fijar_contexto_ca6(p_analisis_id uuid, p_payload jsonb)
returns table (estado text, reporte_id uuid, fuentes_disponibles smallint, fuentes_reales smallint)
language plpgsql security definer set search_path = '' as $$
declare
  v_reporte uuid; v_estado text; v_prev public.contexto_reporte%rowtype;
  v_capturado timestamptz; v_ciudad_id text; v_timezone text;
  v_calculado timestamptz; v_objetivo timestamptz;
  v_disponibles smallint; v_reales smallint; v_pipeline text;
  v_festivo boolean; v_dia_habil boolean;
begin
  select a.reporte_id, a.estado::text, r.capturado_en, r.ciudad_id, c.timezone
    into v_reporte, v_estado, v_capturado, v_ciudad_id, v_timezone
    from public.analisis a
    join public.reportes r on r.id = a.reporte_id
    left join public.ciudades c on c.codigo_dane = r.ciudad_id and c.activa
   where a.id = p_analisis_id for update of a, r;
  if v_reporte is null or v_estado <> 'en_proceso' then
    raise exception 'analisis_inexistente_o_cerrado';
  end if;
  -- First and only structural validation: the JSON Schema is the authority.
  -- Cross-field checks below must never cast or reimplement field ranges before
  -- this gate has rejected unknown keys, wrong types and malformed timestamps.
  if not extensions.json_matches_schema(public.contexto_reporte_v1_schema(), p_payload::json)
  then raise exception 'contexto_payload_invalido'; end if;
   if not public.contexto_fuentes_unicas(p_payload->'fuentes')
      or not public.contexto_completitud_derivada(
        p_payload->'fuentes', p_payload->'fuentes_disponibles', p_payload->'fuentes_reales')
      or not public.contexto_estados_coherentes(p_payload)
   then raise exception 'contexto_invariantes_fuentes_invalidas'; end if;
  v_pipeline := p_payload->>'pipeline_version';
  v_objetivo := (p_payload->>'instante_objetivo')::timestamptz;
  v_calculado := (p_payload->>'calculado_en')::timestamptz;
  if v_objetivo is distinct from v_capturado then
    raise exception 'contexto_objetivo_no_canonico';
  end if;
  if p_payload->>'timezone' is distinct from v_timezone then
    raise exception 'contexto_timezone_no_canonico';
  end if;
  if abs(extract(epoch from (clock_timestamp() - v_calculado))) > 7 then
    raise exception 'contexto_calculado_fuera_de_presupuesto';
  end if;
  if v_timezone is not null and v_objetivo is not null
     and extract(year from (v_objetivo at time zone v_timezone)) = 2026 then
    if p_payload->>'hora_local' is distinct from to_char(v_objetivo at time zone v_timezone, 'HH24:MI:SS') then
      raise exception 'contexto_hora_local_no_canonica';
    end if;
    v_festivo := exists (select 1 from public.dias_no_habiles d
      where d.verificado and d.fecha = (v_objetivo at time zone v_timezone)::date
        and (d.ciudad_id is null or d.ciudad_id = v_ciudad_id));
    v_dia_habil := extract(isodow from (v_objetivo at time zone v_timezone)) between 1 and 5 and not v_festivo;
    if (p_payload->>'es_festivo')::boolean is distinct from v_festivo
       or (p_payload->>'es_dia_habil')::boolean is distinct from v_dia_habil then
      raise exception 'contexto_calendario_no_canonico';
    end if;
  elsif p_payload->>'hora_local' is not null
     or p_payload->>'es_festivo' is not null
     or p_payload->>'es_dia_habil' is not null then
    raise exception 'contexto_calendario_no_aplicable_invalido';
  end if;
  if v_timezone is null then
    if not exists (select 1 from jsonb_array_elements(p_payload->'fuentes') f
                   where f->>'nombre' = 'calendario'
                     and f->>'estado' = 'no_aplicable'
                     and f->>'causa' = 'ciudad_no_disponible') then
      raise exception 'contexto_calendario_no_aplicable_invalido';
    end if;
  elsif v_objetivo is null then
    if not exists (select 1 from jsonb_array_elements(p_payload->'fuentes') f
                   where f->>'nombre' = 'calendario'
                     and f->>'estado' = 'no_aplicable'
                     and f->>'causa' = 'precondicion_instante') then
      raise exception 'contexto_calendario_no_aplicable_invalido';
    end if;
  elsif extract(year from (v_objetivo at time zone v_timezone)) <> 2026 then
    if p_payload->>'hora_local' is not null
       or not exists (select 1 from jsonb_array_elements(p_payload->'fuentes') f
                      where f->>'nombre' = 'calendario'
                        and f->>'estado' = 'no_disponible'
                        and f->>'causa' = 'fuera_cobertura') then
      raise exception 'contexto_calendario_fuera_cobertura_invalido';
    end if;
  else
    if not exists (select 1 from jsonb_array_elements(p_payload->'fuentes') f
                   where f->>'nombre' = 'calendario'
                     and f->>'estado' = 'real'
                     and f->>'causa' = 'ok') then
      raise exception 'contexto_calendario_no_canonico';
    end if;
  end if;
  v_disponibles := (p_payload->>'fuentes_disponibles')::smallint;
  v_reales := (p_payload->>'fuentes_reales')::smallint;
  if v_disponibles not between 0 and 4 or v_reales not between 0 and v_disponibles then
    raise exception 'contexto_completitud_invalida';
  end if;
  if (exists (select 1 from jsonb_array_elements(p_payload->'fuentes') f where f->>'estado' = 'simulada'))
     <> (p_payload->>'origen_dato' = 'simulado') then
    raise exception 'contexto_origen_incoherente';
  end if;
   select cr.* into v_prev
     from public.contexto_reporte cr
    where cr.reporte_id = v_reporte
    for update;
   if found and v_prev.pipeline_version = v_pipeline
      and v_prev.fuentes_disponibles = v_disponibles
      and v_prev.fuentes_reales = v_reales
      and v_prev.fuentes = p_payload->'fuentes'
      and v_prev.calculado_en = v_calculado then
     return query select 'conservado', v_reporte, v_prev.fuentes_disponibles, v_prev.fuentes_reales;
     return;
   end if;
   if found and v_prev.pipeline_version = v_pipeline
     and (coalesce(v_prev.fuentes_disponibles,0) > v_disponibles
       or (coalesce(v_prev.fuentes_disponibles,0) = v_disponibles
           and coalesce(v_prev.fuentes_reales,0) > v_reales)) then
    return query select 'conservado', v_reporte, v_prev.fuentes_disponibles, v_prev.fuentes_reales;
    return;
  end if;
  insert into public.contexto_reporte(
    reporte_id, direccion_aproximada, barrio, comuna, es_dia_habil, es_festivo,
    hora_local, posicion_sol, elevacion_solar_deg, azimut_solar_deg, clima,
    osm_tags, mapillary, fuentes, origen_dato, calculado_en, pipeline_version,
    instante_objetivo, timezone, fuentes_disponibles, fuentes_reales, contexto_version)
  select v_reporte, p_payload->>'direccion_aproximada', p_payload->>'barrio',
    p_payload->>'comuna', (p_payload->>'es_dia_habil')::boolean,
    (p_payload->>'es_festivo')::boolean, (p_payload->>'hora_local')::time,
    p_payload->>'posicion_sol', (p_payload->>'elevacion_solar_deg')::numeric,
    (p_payload->>'azimut_solar_deg')::numeric, p_payload->'clima',
    p_payload->'osm_tags', null, p_payload->'fuentes',
    case when p_payload->>'origen_dato' = 'real' then 'real'::public.origen_dato else 'simulado'::public.origen_dato end,
    (p_payload->>'calculado_en')::timestamptz, v_pipeline,
    (p_payload->>'instante_objetivo')::timestamptz, p_payload->>'timezone',
    v_disponibles, v_reales, p_payload->>'version'
   on conflict on constraint contexto_reporte_pkey do update set
    direccion_aproximada=excluded.direccion_aproximada, barrio=excluded.barrio,
    comuna=excluded.comuna, es_dia_habil=excluded.es_dia_habil, es_festivo=excluded.es_festivo,
    hora_local=excluded.hora_local, posicion_sol=excluded.posicion_sol,
    elevacion_solar_deg=excluded.elevacion_solar_deg, azimut_solar_deg=excluded.azimut_solar_deg,
    clima=excluded.clima, osm_tags=excluded.osm_tags, mapillary=null,
    fuentes=excluded.fuentes, origen_dato=excluded.origen_dato, calculado_en=excluded.calculado_en,
    pipeline_version=excluded.pipeline_version, instante_objetivo=excluded.instante_objetivo,
    timezone=excluded.timezone, fuentes_disponibles=excluded.fuentes_disponibles,
    fuentes_reales=excluded.fuentes_reales, contexto_version=excluded.contexto_version;
  return query select case when v_prev.reporte_id is null then 'insertado' else 'actualizado' end,
    v_reporte, v_disponibles, v_reales;
end;
$$;

revoke insert, update on public.contexto_reporte from qtpillo_worker;
grant select on public.contexto_reporte to qtpillo_worker;
revoke all on function public.preparar_contexto_ca6(uuid) from public, anon, authenticated, service_role;
revoke all on function public.fijar_contexto_ca6(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.preparar_contexto_ca6(uuid) to qtpillo_worker;
grant execute on function public.fijar_contexto_ca6(uuid, jsonb) to qtpillo_worker;

commit;
