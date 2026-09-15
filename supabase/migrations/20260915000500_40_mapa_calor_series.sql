-- =============================================================================
-- QTPillo · lote 40 · mapa de calor por celdas hexagonales y series de reportes
-- Fuente: docs/arquitectura/decisiones.md (DA-13, DA-14) ·
--         packages/contracts/schemas/mapa_calor.v1.json
-- Depende de: 01 (postgis en extensions), 04 (ciudades.limite, configuraciones),
--             06 (reportes), 08 (clasificaciones), 37 (configuración mapa_calor)
-- Idempotente: sí (create or replace, create index if not exists)
-- =============================================================================
-- Qué garantiza:
--   1. Ninguna coordenada individual sale de la base: el mapa devuelve celdas
--      hexagonales GeoJSON con su conteo, sin puntos, identificadores, placas ni autores.
--   2. Una celda se publica solo con n >= greatest(5, k_minimo): el piso de 5 lo impone la
--      base aunque la configuración diga menos. Las celdas suprimidas se cuentan en meta.
--   3. Solo validador y administrador consultan el mapa y las series (DA-14).
--   4. Tamaños de celda 250, 500, 1.000 y 2.000 m y rango máximo de 366 días, con días de
--      America/Bogota; los reportes purgados no cuentan.
-- Las celdas se calculan con ST_HexagonGrid en EPSG:3857 (metros). La malla se genera
-- sobre la extensión de los reportes filtrados de la ciudad: los índices i:j de
-- ST_HexagonGrid dependen del origen del sistema de referencia y no de la caja, así que
-- identifican la misma celda que la malla del límite completo con mucho menos cálculo.
-- =============================================================================

create index if not exists reportes_ciudad_recibido_idx on public.reportes (ciudad_id, recibido_en);

-- -----------------------------------------------------------------------------
-- 1. mapa_calor_reportes
-- -----------------------------------------------------------------------------
-- Errores, en este orden:
--   42501 mapa_calor_no_autorizado   la sesión no es de validación ni administración
--   22023 rango_fechas_invalido      fechas nulas, hasta < desde o más de 366 días
--   22023 tamano_celda_no_permitido  tamaño fuera de {250, 500, 1000, 2000}
--   P0002 ciudad_inexistente
--   22023 ciudad_sin_limite          la ciudad no tiene polígono
create or replace function public.mapa_calor_reportes(
  p_ciudad_id      text,
  p_desde          date,
  p_hasta          date,
  p_tamano_celda_m integer default 500,
  p_estados        public.estado_reporte[] default null,
  p_codigos        text[] default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tiene_limite boolean;
  v_k            integer;
  v_inicio       timestamptz;
  v_fin          timestamptz;
  v_resultado    jsonb;
begin
  if not public.app_es_validador() then
    raise exception using errcode = '42501',
      message = 'mapa_calor_no_autorizado: el mapa es de validacion y administracion';
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 366 then
    raise exception using errcode = '22023',
      message = 'rango_fechas_invalido: desde <= hasta y como maximo 366 dias';
  end if;
  if p_tamano_celda_m is null or p_tamano_celda_m not in (250, 500, 1000, 2000) then
    raise exception using errcode = '22023',
      message = 'tamano_celda_no_permitido: 250, 500, 1000 o 2000 metros';
  end if;

  select c.limite is not null into v_tiene_limite
    from public.ciudades c
   where c.codigo_dane = p_ciudad_id;
  if not found then
    raise exception using errcode = 'P0002',
      message = format('ciudad_inexistente: %s', p_ciudad_id);
  end if;
  if not v_tiene_limite then
    raise exception using errcode = '22023',
      message = format('ciudad_sin_limite: %s no tiene poligono', p_ciudad_id);
  end if;

  v_k := greatest(5, coalesce((
    select (c.valor ->> 'k_minimo')::integer
      from public.configuraciones c
     where c.clave = 'mapa_calor' and c.vigente_hasta is null), 5));

  v_inicio := p_desde::timestamp at time zone 'America/Bogota';
  v_fin    := (p_hasta + 1)::timestamp at time zone 'America/Bogota';

  with universo as (
    select r.id as reporte_id,
           extensions.st_transform(r.ubicacion::extensions.geometry, 3857) as geom
      from public.reportes r
      left join public.clasificaciones cl on cl.id = r.clasificacion_vigente_id
     where r.ciudad_id = p_ciudad_id
       and r.recibido_en >= v_inicio
       and r.recibido_en <  v_fin
       and r.estado <> 'purgado'
       and (p_estados is null or r.estado = any (p_estados))
       and (p_codigos is null or cl.codigo_infraccion = any (p_codigos))
  ),
  caja as (
    select extensions.st_setsrid(extensions.st_extent(u.geom)::extensions.geometry, 3857) as geom
      from universo u
  ),
  malla as (
    select h.geom, h.i, h.j
      from caja
     cross join lateral extensions.st_hexagongrid(p_tamano_celda_m::double precision, caja.geom) as h
     where caja.geom is not null
  ),
  asignacion as (
    -- Un punto sobre el borde de dos celdas cuenta una sola vez.
    select distinct on (u.reporte_id) u.reporte_id, m.i, m.j, m.geom
      from universo u
      join malla m on extensions.st_intersects(m.geom, u.geom)
     order by u.reporte_id, m.i, m.j
  ),
  celdas as (
    select a.i, a.j, (array_agg(a.geom))[1] as geom, count(*)::integer as n
      from asignacion a
     group by a.i, a.j
  )
  select jsonb_build_object(
           'type', 'FeatureCollection',
           'features', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'type', 'Feature',
                      'geometry', extensions.st_asgeojson(extensions.st_transform(c.geom, 4326), 6)::jsonb,
                      'properties', jsonb_build_object('celda', c.i || ':' || c.j, 'n', c.n))
                    order by c.i, c.j)
               from celdas c
              where c.n >= v_k), '[]'::jsonb),
           'meta', jsonb_build_object(
             'ciudad_id', p_ciudad_id,
             'desde', p_desde,
             'hasta', p_hasta,
             'tamano_celda_m', p_tamano_celda_m,
             'k_minimo', v_k,
             'reportes_filtrados', (select count(*) from universo),
             'reportes_en_celdas_publicadas', coalesce((select sum(c.n) from celdas c where c.n >= v_k), 0),
             'celdas_suprimidas', (select count(*) from celdas c where c.n < v_k)))
    into v_resultado;

  return v_resultado;
end;
$$;

comment on function public.mapa_calor_reportes(text, date, date, integer, public.estado_reporte[], text[]) is
  'QTPillo: FeatureCollection de celdas hexagonales con properties {celda i:j, n} y meta '
  '{ciudad_id, desde, hasta, tamano_celda_m, k_minimo efectivo, reportes_filtrados, '
  'reportes_en_celdas_publicadas, celdas_suprimidas}. Solo validador y administrador. Nunca '
  'puntos ni identificadores. Errores: 42501 mapa_calor_no_autorizado; 22023 '
  'rango_fechas_invalido | tamano_celda_no_permitido | ciudad_sin_limite; P0002 ciudad_inexistente.';

revoke all on function public.mapa_calor_reportes(text, date, date, integer, public.estado_reporte[], text[])
  from public, anon, authenticated, service_role;
grant execute on function public.mapa_calor_reportes(text, date, date, integer, public.estado_reporte[], text[])
  to authenticated;

-- -----------------------------------------------------------------------------
-- 2. serie_reportes
-- -----------------------------------------------------------------------------
-- Conteo por día o semana de Bogotá, estado y código de la clasificación vigente (null
-- sin clasificación). Es un agregado temporal sin ubicación: no aplica supresión k.
create or replace function public.serie_reportes(
  p_desde        date,
  p_hasta        date,
  p_granularidad text default 'dia',
  p_ciudad_id    text default null,
  p_estados      public.estado_reporte[] default null,
  p_codigos      text[] default null)
returns table (periodo date, estado public.estado_reporte, codigo_infraccion text, n integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_inicio timestamptz;
  v_fin    timestamptz;
  v_campo  text;
begin
  if not public.app_es_validador() then
    raise exception using errcode = '42501',
      message = 'serie_no_autorizada: las series son de validacion y administracion';
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 366 then
    raise exception using errcode = '22023',
      message = 'rango_fechas_invalido: desde <= hasta y como maximo 366 dias';
  end if;
  if p_granularidad is null or p_granularidad not in ('dia', 'semana') then
    raise exception using errcode = '22023',
      message = 'granularidad_no_permitida: dia o semana';
  end if;

  v_campo  := case p_granularidad when 'semana' then 'week' else 'day' end;
  v_inicio := p_desde::timestamp at time zone 'America/Bogota';
  v_fin    := (p_hasta + 1)::timestamp at time zone 'America/Bogota';

  return query
  select date_trunc(v_campo, r.recibido_en at time zone 'America/Bogota')::date,
         r.estado,
         cl.codigo_infraccion,
         count(*)::integer
    from public.reportes r
    left join public.clasificaciones cl on cl.id = r.clasificacion_vigente_id
   where r.recibido_en >= v_inicio
     and r.recibido_en <  v_fin
     and r.estado <> 'purgado'
     and (p_ciudad_id is null or r.ciudad_id = p_ciudad_id)
     and (p_estados is null or r.estado = any (p_estados))
     and (p_codigos is null or cl.codigo_infraccion = any (p_codigos))
   group by 1, 2, 3
   order by 1, 2, 3;
end;
$$;

comment on function public.serie_reportes(date, date, text, text, public.estado_reporte[], text[]) is
  'QTPillo: reportes por periodo (día o semana de America/Bogota), estado y código de '
  'infracción, sin purgados. Solo validador y administrador. Errores: 42501 '
  'serie_no_autorizada; 22023 rango_fechas_invalido | granularidad_no_permitida.';

revoke all on function public.serie_reportes(date, date, text, text, public.estado_reporte[], text[])
  from public, anon, authenticated, service_role;
grant execute on function public.serie_reportes(date, date, text, text, public.estado_reporte[], text[])
  to authenticated;
