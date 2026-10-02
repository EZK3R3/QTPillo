-- =============================================================================
-- QTPillo · lote 151 · mapa territorial estratégico: cifras exactas y resumen del alcance
-- Fuente: docs/arquitectura/decisiones.md (DA-14, DA-67, DA-73, DA-97)
--         · packages/contracts/schemas/mapa_territorial.v1.json, detalle_territorial.v1.json,
--           resumen_territorial.v1.json
-- Depende de: 02 (estado_reporte, tipo_vehiculo), 03 (app_es_validador), 04 (ciudades),
--             111 (territorios, mapa_territorial_parametros, mapa_territorial_universo,
--             mapa_territorial_publicacion, supresion_k, mapa_territorial_celdas)
-- Idempotente: sí (create or replace con las mismas firmas, comment, revoke y grant
--              repetibles; sin datos)
-- =============================================================================
-- Qué garantiza:
--   1. mapa_territorial_reportes y detalle_territorial_reportes publican cifras exactas: k
--      sale de mapa_territorial_k(), que vale 1, así que la supresión primaria (1 a k-1) y,
--      con ella, la complementaria y la jerárquica no ocultan nada (DA-97). El mapa es una
--      vista interna de validación y administración (DA-14), que ya lee cada reporte con la
--      política reportes_select_backoffice. meta.k_minimo vale 1 y el formato de las
--      salidas no cambia. La configuración mapa_calor ya no interviene en el mapa
--      territorial; sigue rigiendo mapa_calor_reportes y casos_parecidos.
--   2. resumen_territorial_reportes(...) devuelve resumen_territorial.v1 con los mismos
--      argumentos, validaciones, errores, periodo anterior y reglas de conteo que
--      mapa_territorial_reportes: los reportes de las hojas bajo alcance_id (todas las
--      hojas de la ciudad en el nivel 1 sin padre), por código vigente con su cuenta en el
--      periodo anterior, por estado, por tipo de vehículo declarado, por día ISO × hora de
--      America/Bogota y los decididos con su mediana y percentil 90 de horas a la decisión.
--      n es reportes_alcance de mapa_territorial_reportes con los mismos argumentos.
--   3. Solo validador y administrador consultan las funciones (42501
--      mapa_territorial_no_autorizado). Nunca salen puntos, identificadores, placas ni
--      textos de reportes. mapa_territorial_k no la ejecuta ningún rol de cliente.
-- =============================================================================
begin;

-- -----------------------------------------------------------------------------
-- 1. mapa_territorial_k — umbral de publicación del mapa territorial
-- -----------------------------------------------------------------------------
-- Las funciones del mapa territorial lo leen de aquí, y no de la configuración mapa_calor:
-- cifras exactas para validación y administración (DA-97).
create or replace function public.mapa_territorial_k()
returns integer
language sql
immutable
set search_path = ''
as $$
  select 1
$$;

comment on function public.mapa_territorial_k() is
  'QTPillo: k del mapa territorial del backoffice. Vale 1: cifras exactas para validación y '
  'administración (DA-97). Uso interno de mapa_territorial_reportes, '
  'detalle_territorial_reportes y resumen_territorial_reportes.';

revoke all on function public.mapa_territorial_k() from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. mapa_territorial_reportes — cifras exactas
-- -----------------------------------------------------------------------------
-- Igual que en el lote 111 salvo el cálculo de k (mapa_territorial_k) y el comentario.
create or replace function public.mapa_territorial_reportes(
  p_ciudad_id       text,
  p_desde           date,
  p_hasta           date,
  p_nivel           smallint,
  p_padre_id        text default null,
  p_origenes        text[] default array['real'],
  p_estados         public.estado_reporte[] default null,
  p_codigos         text[] default null,
  p_tipos_vehiculo  public.tipo_vehiculo[] default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_padre_nivel      smallint;
  v_padre_ciudad     text;
  v_origenes         text[];
  v_filtros          jsonb;
  v_k                integer;
  v_dias             integer;
  v_ant_desde        date;
  v_ant_hasta        date;
  v_inicio           timestamptz;
  v_fin              timestamptz;
  v_inicio_ant       timestamptz;
  v_alcance_id       text;
  v_territorios      jsonb;
  v_total            integer;
  v_con_reportes     integer;
  v_suprimidos       integer;
  v_dentro           integer;
  v_dentro_pub       boolean;
  v_fuera            integer;
  v_fuera_pub        boolean;
  v_dentro_ant       integer;
  v_dentro_ant_pub   boolean;
  v_fuera_ant        integer;
  v_fuera_ant_pub    boolean;
  v_alcance_n        integer;
  v_alcance_n_ant    integer;
  v_origen_n         integer[];
  v_origen_celdas    jsonb;
  v_reportes_dentro  integer;
  v_reportes_dentro_ant integer;
begin
  if not public.app_es_validador() then
    raise exception using errcode = '42501',
      message = 'mapa_territorial_no_autorizado: el mapa es de validacion y administracion';
  end if;
  perform 1 from public.ciudades c where c.codigo_dane = p_ciudad_id;
  if not found then
    raise exception using errcode = 'P0002',
      message = format('ciudad_inexistente: %s', p_ciudad_id);
  end if;
  if p_nivel is null or p_nivel not between 1 and 3 then
    raise exception using errcode = '22023', message = 'nivel_invalido: 1, 2 o 3';
  end if;
  if p_padre_id is not null then
    select t.nivel, t.ciudad_id into v_padre_nivel, v_padre_ciudad
      from public.territorios t
     where t.id = p_padre_id;
    if not found then
      raise exception using errcode = 'P0002',
        message = format('territorio_inexistente: %s', p_padre_id);
    end if;
    if v_padre_ciudad <> p_ciudad_id or v_padre_nivel >= p_nivel then
      raise exception using errcode = '22023',
        message = format('padre_no_corresponde: %s no esta por encima del nivel %s en %s',
                         p_padre_id, p_nivel, p_ciudad_id);
    end if;
  end if;

  select p.origenes, p.filtros into v_origenes, v_filtros
    from public.mapa_territorial_parametros(p_desde, p_hasta, p_origenes, p_estados,
                                            p_codigos, p_tipos_vehiculo) p;

  v_k := public.mapa_territorial_k();

  v_dias       := p_hasta - p_desde + 1;
  v_ant_hasta  := p_desde - 1;
  v_ant_desde  := p_desde - v_dias;
  v_inicio     := p_desde::timestamp at time zone 'America/Bogota';
  v_fin        := (p_hasta + 1)::timestamp at time zone 'America/Bogota';
  v_inicio_ant := v_ant_desde::timestamp at time zone 'America/Bogota';

  if p_padre_id is not null then
    v_alcance_id := p_padre_id;
  elsif p_nivel >= 2 then
    select t.id into v_alcance_id
      from public.territorios t
     where t.id = 'M' || p_ciudad_id and t.ciudad_id = p_ciudad_id;
  end if;

  with u as materialized (
    select x.hoja,
           x.origen,
           x.estado,
           x.codigo,
           x.recibido_en >= v_inicio as actual
      from public.mapa_territorial_universo(p_ciudad_id, v_inicio_ant, v_fin, v_origenes,
                                            p_estados, p_codigos, p_tipos_vehiculo) x
  ),
  por_hoja as (
    select u.actual, u.hoja, count(*)::integer as n
      from u
     where u.hoja is not null
     group by u.actual, u.hoja
  ),
  -- Cifras de toda la ciudad en cada periodo, con la supresión jerárquica.
  pa as materialized (
    select p.*
      from public.mapa_territorial_publicacion(
             p_ciudad_id,
             array(select h.hoja from por_hoja h where h.actual order by h.hoja),
             array(select h.n from por_hoja h where h.actual order by h.hoja),
             (select count(*)::integer from u where u.actual and u.hoja is null),
             v_k) p
  ),
  pan as materialized (
    select p.*
      from public.mapa_territorial_publicacion(
             p_ciudad_id,
             array(select h.hoja from por_hoja h where not h.actual order by h.hoja),
             array(select h.n from por_hoja h where not h.actual order by h.hoja),
             (select count(*)::integer from u where not u.actual and u.hoja is null),
             v_k) p
  ),
  -- Ancestro de nivel p_nivel de cada reporte del periodo asignado: los p_nivel primeros
  -- segmentos del id de su hoja (todo id empieza por el de su padre).
  categorias as (
    select array_to_string((string_to_array(u.hoja, '-'))[1:p_nivel], '-') as id,
           array[
             count(*) filter (where u.estado = 'recibido'),
             count(*) filter (where u.estado = 'en_analisis'),
             count(*) filter (where u.estado = 'error_analisis'),
             count(*) filter (where u.estado = 'descartado'),
             count(*) filter (where u.estado = 'en_revision'),
             count(*) filter (where u.estado = 'aprobado'),
             count(*) filter (where u.estado = 'rechazado'),
             count(*) filter (where u.estado = 'devuelto'),
             count(*) filter (where u.estado = 'duplicado')
           ]::integer[] as estados,
           array[
             count(*) filter (where u.codigo = 'C.02'),
             count(*) filter (where u.codigo = 'C.03'),
             count(*) filter (where u.codigo = 'C.14'),
             count(*) filter (where u.codigo = 'C.24'),
             count(*) filter (where u.codigo = 'B.03'),
             count(*) filter (where u.codigo is not null
                                and u.codigo not in ('C.02', 'C.03', 'C.14', 'C.24', 'B.03')),
             count(*) filter (where u.codigo is null)
           ]::integer[] as codigos
      from u
     where u.actual
       and u.hoja is not null
       and cardinality(string_to_array(u.hoja, '-')) >= p_nivel
     group by 1
  ),
  filas as (
    select t.id, t.area_km2, a.publicado as n_pub, b.publicado as n_ant_pub,
           coalesce(c.estados, array_fill(0, array[9])) as estados,
           coalesce(c.codigos, array_fill(0, array[7])) as codigos
      from public.territorios t
      join pa a on a.id = t.id
      join pan b on b.id = t.id
      left join categorias c on c.id = t.id
     where t.ciudad_id = p_ciudad_id
       and t.nivel = p_nivel
       and (p_padre_id is null or starts_with(t.id, p_padre_id || '-'))
  ),
  -- Estados en el orden del enum sin purgado: 4 descartado, 6 aprobado, 7 rechazado.
  derivadas as (
    select f.id, f.n_pub, f.n_ant_pub,
           case when f.n_pub is not null
                then trim_scale(round(f.n_pub / f.area_km2, 4)) end as densidad_km2,
           case when f.n_pub is not null and f.n_ant_pub > 0
                then trim_scale(round((f.n_pub - f.n_ant_pub)::numeric / f.n_ant_pub, 4)) end as variacion,
           case when se.est[6] is not null and se.est[7] is not null and se.est[6] + se.est[7] >= v_k
                then trim_scale(round(se.est[6]::numeric / (se.est[6] + se.est[7]), 4)) end as tasa_aprobacion,
           case when se.est[4] is not null
                then trim_scale(round(se.est[4]::numeric / f.n_pub, 4)) end as tasa_descarte,
           pr.clave as codigo_principal,
           case when pr.clave is not null
                then trim_scale(round(pr.v::numeric / f.n_pub, 4)) end as participacion_principal
      from filas f
      left join lateral (
        select s.publicados as est
          from public.supresion_k(f.estados, v_k) s
         where f.n_pub > 0) se on true
      left join lateral (
        select x.clave, x.v
          from public.supresion_k(f.codigos, v_k) s
         cross join lateral unnest(array['C.02', 'C.03', 'C.14', 'C.24', 'B.03'], s.publicados[1:5])
               with ordinality as x(clave, v, i)
         where f.n_pub > 0 and x.v > 0
         order by x.v desc, x.i
         limit 1) pr on true
  ),
  origen_alcance as (
    select array_agg(coalesce(c.n, 0) order by o.i)::integer[] as ns
      from unnest(v_origenes) with ordinality as o(origen, i)
      left join (
        select u.origen, count(*)::integer as n
          from u
         where u.actual
           and u.hoja is not null
           and (v_alcance_id is null or u.hoja = v_alcance_id
                or starts_with(u.hoja, v_alcance_id || '-'))
         group by u.origen) c on c.origen = o.origen
  )
  select coalesce((
           select jsonb_agg(jsonb_build_object(
                    'id', d.id,
                    'n', d.n_pub,
                    'suprimido', d.n_pub is null,
                    'n_anterior', d.n_ant_pub,
                    'suprimido_anterior', d.n_ant_pub is null,
                    'densidad_km2', d.densidad_km2,
                    'variacion', d.variacion,
                    'tasa_aprobacion', d.tasa_aprobacion,
                    'tasa_descarte', d.tasa_descarte,
                    'codigo_principal', d.codigo_principal,
                    'participacion_principal', d.participacion_principal)
                  order by d.id)
             from derivadas d), '[]'::jsonb),
         (select count(*)::integer from derivadas),
         (select count(*)::integer from derivadas d where d.n_pub > 0),
         (select count(*)::integer from derivadas d where d.n_pub is null),
         (select coalesce(sum(a.n), 0)::integer from pa a where a.nivel = 1),
         (select coalesce(bool_and(a.publicado is not null), true) from pa a where a.nivel = 1),
         (select a.n from pa a where a.nivel = 0),
         (select a.publicado is not null from pa a where a.nivel = 0),
         (select coalesce(sum(a.n), 0)::integer from pan a where a.nivel = 1),
         (select coalesce(bool_and(a.publicado is not null), true) from pan a where a.nivel = 1),
         (select a.n from pan a where a.nivel = 0),
         (select a.publicado is not null from pan a where a.nivel = 0),
         (select a.publicado from pa a where a.id = v_alcance_id),
         (select a.publicado from pan a where a.id = v_alcance_id),
         (select oa.ns from origen_alcance oa)
    into v_territorios, v_total, v_con_reportes, v_suprimidos,
         v_dentro, v_dentro_pub, v_fuera, v_fuera_pub,
         v_dentro_ant, v_dentro_ant_pub, v_fuera_ant, v_fuera_ant_pub,
         v_alcance_n, v_alcance_n_ant, v_origen_n;

  v_reportes_dentro     := case when v_dentro_pub then v_dentro end;
  v_reportes_dentro_ant := case when v_dentro_ant_pub then v_dentro_ant end;
  if v_alcance_id is null then
    v_alcance_n     := v_reportes_dentro;
    v_alcance_n_ant := v_reportes_dentro_ant;
  end if;

  -- Reparto de reportes_alcance entre los orígenes seleccionados; con el total suprimido,
  -- todas las cifras de origen se suprimen (su suma lo revelaría).
  v_origen_celdas := public.mapa_territorial_celdas(
    (select jsonb_agg(jsonb_build_object('clave', o.origen) order by o.i)
       from unnest(v_origenes) with ordinality as o(origen, i)),
    v_origen_n, v_k, v_alcance_n is null);

  return jsonb_build_object(
    'version', 1,
    'meta', jsonb_build_object(
      'ciudad_id', p_ciudad_id,
      'nivel', p_nivel,
      'padre_id', p_padre_id,
      'alcance_id', v_alcance_id,
      'desde', p_desde,
      'hasta', p_hasta,
      'anterior_desde', v_ant_desde,
      'anterior_hasta', v_ant_hasta,
      'origenes', to_jsonb(v_origenes),
      'por_origen', jsonb_build_object('real', null, 'simulado', null, 'sin_origen', null)
                    || (select jsonb_object_agg(e ->> 'clave', e - 'clave')
                          from jsonb_array_elements(v_origen_celdas) e),
      'k_minimo', v_k,
      'filtros', v_filtros,
      'reportes_filtrados', jsonb_build_object(
        'n', case when v_dentro_pub and v_fuera_pub then v_dentro + v_fuera end,
        'suprimido', not (v_dentro_pub and v_fuera_pub)),
      'reportes_dentro', jsonb_build_object('n', v_reportes_dentro, 'suprimido', not v_dentro_pub),
      'reportes_fuera', jsonb_build_object('n', case when v_fuera_pub then v_fuera end,
                                           'suprimido', not v_fuera_pub),
      'reportes_alcance', jsonb_build_object('n', v_alcance_n, 'suprimido', v_alcance_n is null),
      'reportes_filtrados_anterior', jsonb_build_object(
        'n', case when v_dentro_ant_pub and v_fuera_ant_pub then v_dentro_ant + v_fuera_ant end,
        'suprimido', not (v_dentro_ant_pub and v_fuera_ant_pub)),
      'reportes_alcance_anterior', jsonb_build_object('n', v_alcance_n_ant,
                                                      'suprimido', v_alcance_n_ant is null),
      'territorios_total', v_total,
      'territorios_con_reportes', v_con_reportes,
      'territorios_suprimidos', v_suprimidos),
    'territorios', v_territorios);
end;
$$;

comment on function public.mapa_territorial_reportes(text, date, date, smallint, text, text[], public.estado_reporte[], text[], public.tipo_vehiculo[]) is
  'QTPillo: reportes por territorio (mapa_territorial.v1) del nivel pedido, todos o los '
  'descendientes de p_padre_id, con el periodo anterior de igual número de días. Cifras '
  'exactas: k = mapa_territorial_k() = 1, así que ninguna cifra sale suprimida (DA-97); la '
  'supresión jerárquica de mapa_territorial_publicacion y supresion_k se aplica con ese k. '
  'p_origenes: subconjunto no vacío de real, simulado, sin_origen (por defecto real). Solo '
  'validador y administrador. Errores: 42501 mapa_territorial_no_autorizado; P0002 '
  'ciudad_inexistente | territorio_inexistente; 22023 nivel_invalido | padre_no_corresponde | '
  'rango_fechas_invalido | origen_invalido | codigo_invalido | estado_invalido | '
  'tipo_vehiculo_invalido.';

revoke all on function public.mapa_territorial_reportes(text, date, date, smallint, text, text[], public.estado_reporte[], text[], public.tipo_vehiculo[])
  from public, anon, authenticated, service_role;
grant execute on function public.mapa_territorial_reportes(text, date, date, smallint, text, text[], public.estado_reporte[], text[], public.tipo_vehiculo[])
  to authenticated;


-- -----------------------------------------------------------------------------
-- 3. detalle_territorial_reportes — cifras exactas
-- -----------------------------------------------------------------------------
-- Igual que en el lote 111 salvo el cálculo de k (mapa_territorial_k) y el comentario.
create or replace function public.detalle_territorial_reportes(
  p_territorio_id   text,
  p_desde           date,
  p_hasta           date,
  p_origenes        text[] default array['real'],
  p_estados         public.estado_reporte[] default null,
  p_codigos         text[] default null,
  p_tipos_vehiculo  public.tipo_vehiculo[] default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c_codigos       constant text[] := array['C.02', 'C.03', 'C.14', 'C.24', 'B.03', 'otros', 'sin_clasificar'];
  c_estados       constant text[] := array['recibido', 'en_analisis', 'error_analisis', 'descartado',
                                           'en_revision', 'aprobado', 'rechazado', 'devuelto', 'duplicado'];
  c_vehiculos     constant text[] := array['carro', 'moto', 'taxi', 'bus', 'camion', 'bicicleta', 'otro',
                                           'no_declarado'];
  v_id            text;
  v_nombre        text;
  v_tipo          public.tipo_territorio;
  v_nivel         smallint;
  v_padre         text;
  v_ciudad        text;
  v_area          numeric;
  v_origenes      text[];
  v_filtros       jsonb;
  v_k             integer;
  v_inicio        timestamptz;
  v_fin           timestamptz;
  v_territorio    jsonb;
  v_meta          jsonb;
  v_n_pub         integer;
  v_n             integer;
  v_dentro        integer;
  v_dentro_pub    boolean;
  v_origen_n      integer[];
  v_codigo_n      integer[];
  v_estado_n      integer[];
  v_vehiculo_n    integer[];
  v_dia_franja_n  integer[];
  v_semanas       date[];
  v_semana_n      integer[];
  v_ciudad_cod_n  integer[];
  v_mediana       numeric;
begin
  if not public.app_es_validador() then
    raise exception using errcode = '42501',
      message = 'mapa_territorial_no_autorizado: el mapa es de validacion y administracion';
  end if;
  select t.id, t.nombre, t.tipo, t.nivel, t.padre_id, t.ciudad_id, t.area_km2
    into v_id, v_nombre, v_tipo, v_nivel, v_padre, v_ciudad, v_area
    from public.territorios t
   where t.id = p_territorio_id;
  if not found then
    raise exception using errcode = 'P0002',
      message = format('territorio_inexistente: %s', p_territorio_id);
  end if;

  select p.origenes, p.filtros into v_origenes, v_filtros
    from public.mapa_territorial_parametros(p_desde, p_hasta, p_origenes, p_estados,
                                            p_codigos, p_tipos_vehiculo) p;

  v_k := public.mapa_territorial_k();
  v_inicio := p_desde::timestamp at time zone 'America/Bogota';
  v_fin    := (p_hasta + 1)::timestamp at time zone 'America/Bogota';

  v_territorio := jsonb_build_object(
    'id', v_id, 'nombre', v_nombre, 'tipo', v_tipo, 'nivel', v_nivel,
    'padre_id', v_padre, 'area_km2', trim_scale(v_area));
  v_meta := jsonb_build_object(
    'desde', p_desde, 'hasta', p_hasta, 'origenes', to_jsonb(v_origenes),
    'k_minimo', v_k, 'filtros', v_filtros);

  v_semanas := array(
    select g::date
      from generate_series(date_trunc('week', p_desde::timestamp),
                           date_trunc('week', p_hasta::timestamp),
                           interval '7 days') as g
     order by 1);

  with u as materialized (
    select x.hoja,
           x.origen,
           x.estado,
           x.codigo,
           x.tipo_vehiculo,
           x.recibido_en at time zone 'America/Bogota' as local,
           x.recibido_en,
           x.decision_final_en,
           (x.hoja = v_id or starts_with(x.hoja, v_id || '-')) is true as en_t
      from public.mapa_territorial_universo(v_ciudad, v_inicio, v_fin, v_origenes,
                                            p_estados, p_codigos, p_tipos_vehiculo) x
  ),
  por_hoja as (
    select u.hoja, count(*)::integer as n
      from u
     where u.hoja is not null
     group by u.hoja
  ),
  pa as materialized (
    select p.*
      from public.mapa_territorial_publicacion(
             v_ciudad,
             array(select h.hoja from por_hoja h order by h.hoja),
             array(select h.n from por_hoja h order by h.hoja),
             (select count(*)::integer from u where u.hoja is null),
             v_k) p
  )
  select (select a.publicado from pa a where a.id = v_id),
         (select coalesce(sum(a.n), 0)::integer from pa a where a.nivel = 1),
         (select coalesce(bool_and(a.publicado is not null), true) from pa a where a.nivel = 1),
         count(*) filter (where u.en_t)::integer,
         array(select count(*) filter (where u2.en_t and u2.origen = o.origen)::integer
                 from unnest(v_origenes) with ordinality as o(origen, i)
                 left join u u2 on true
                group by o.i order by o.i),
         array[
           count(*) filter (where u.en_t and u.codigo = 'C.02'),
           count(*) filter (where u.en_t and u.codigo = 'C.03'),
           count(*) filter (where u.en_t and u.codigo = 'C.14'),
           count(*) filter (where u.en_t and u.codigo = 'C.24'),
           count(*) filter (where u.en_t and u.codigo = 'B.03'),
           count(*) filter (where u.en_t and u.codigo is not null
                              and u.codigo not in ('C.02', 'C.03', 'C.14', 'C.24', 'B.03')),
           count(*) filter (where u.en_t and u.codigo is null)
         ]::integer[],
         array[
           count(*) filter (where u.en_t and u.estado = 'recibido'),
           count(*) filter (where u.en_t and u.estado = 'en_analisis'),
           count(*) filter (where u.en_t and u.estado = 'error_analisis'),
           count(*) filter (where u.en_t and u.estado = 'descartado'),
           count(*) filter (where u.en_t and u.estado = 'en_revision'),
           count(*) filter (where u.en_t and u.estado = 'aprobado'),
           count(*) filter (where u.en_t and u.estado = 'rechazado'),
           count(*) filter (where u.en_t and u.estado = 'devuelto'),
           count(*) filter (where u.en_t and u.estado = 'duplicado')
         ]::integer[],
         array[
           count(*) filter (where u.en_t and u.tipo_vehiculo = 'carro'),
           count(*) filter (where u.en_t and u.tipo_vehiculo = 'moto'),
           count(*) filter (where u.en_t and u.tipo_vehiculo = 'taxi'),
           count(*) filter (where u.en_t and u.tipo_vehiculo = 'bus'),
           count(*) filter (where u.en_t and u.tipo_vehiculo = 'camion'),
           count(*) filter (where u.en_t and u.tipo_vehiculo = 'bicicleta'),
           count(*) filter (where u.en_t and u.tipo_vehiculo = 'otro'),
           count(*) filter (where u.en_t and u.tipo_vehiculo is null)
         ]::integer[],
         array(select count(u2.local)::integer
                 from generate_series(1, 7) as d(dia)
                cross join generate_series(0, 3) as f(franja)
                 left join u u2
                   on u2.en_t
                  and extract(isodow from u2.local)::integer = d.dia
                  and (extract(hour from u2.local)::integer / 6) = f.franja
                group by d.dia, f.franja
                order by d.dia, f.franja),
         array(select count(u2.local)::integer
                 from unnest(v_semanas) with ordinality as w(semana, i)
                 left join u u2
                   on u2.en_t
                  and date_trunc('week', u2.local)::date = w.semana
                group by w.i
                order by w.i),
         array[
           count(*) filter (where u.hoja is not null and u.codigo = 'C.02'),
           count(*) filter (where u.hoja is not null and u.codigo = 'C.03'),
           count(*) filter (where u.hoja is not null and u.codigo = 'C.14'),
           count(*) filter (where u.hoja is not null and u.codigo = 'C.24'),
           count(*) filter (where u.hoja is not null and u.codigo = 'B.03'),
           count(*) filter (where u.hoja is not null and u.codigo is not null
                              and u.codigo not in ('C.02', 'C.03', 'C.14', 'C.24', 'B.03')),
           count(*) filter (where u.hoja is not null and u.codigo is null)
         ]::integer[],
         case when count(*) filter (where u.en_t and u.decision_final_en is not null) >= v_k
              then round((percentile_cont(0.5) within group (
                     order by extract(epoch from (u.decision_final_en - u.recibido_en)) / 3600.0)
                     filter (where u.en_t and u.decision_final_en is not null))::numeric, 1) end
    into v_n_pub, v_dentro, v_dentro_pub, v_n, v_origen_n, v_codigo_n, v_estado_n, v_vehiculo_n,
         v_dia_franja_n, v_semana_n, v_ciudad_cod_n, v_mediana
    from u;

  if v_n_pub is null then
    return jsonb_build_object('version', 1, 'territorio', v_territorio, 'suprimido', true,
                              'meta', v_meta);
  end if;

  return jsonb_build_object(
    'version', 1,
    'territorio', v_territorio,
    'suprimido', false,
    'meta', v_meta,
    'n', v_n,
    'por_origen', jsonb_build_object('real', null, 'simulado', null, 'sin_origen', null)
                  || (select jsonb_object_agg(e ->> 'clave', e - 'clave')
                        from jsonb_array_elements(public.mapa_territorial_celdas(
                               (select jsonb_agg(jsonb_build_object('clave', o.origen) order by o.i)
                                  from unnest(v_origenes) with ordinality as o(origen, i)),
                               v_origen_n, v_k)) e),
    'por_codigo', public.mapa_territorial_celdas(
      (select jsonb_agg(jsonb_build_object('clave', c.clave) order by c.i)
         from unnest(c_codigos) with ordinality as c(clave, i)),
      v_codigo_n, v_k),
    'por_estado', public.mapa_territorial_celdas(
      (select jsonb_agg(jsonb_build_object('clave', c.clave) order by c.i)
         from unnest(c_estados) with ordinality as c(clave, i)),
      v_estado_n, v_k),
    'por_tipo_vehiculo', public.mapa_territorial_celdas(
      (select jsonb_agg(jsonb_build_object('clave', c.clave) order by c.i)
         from unnest(c_vehiculos) with ordinality as c(clave, i)),
      v_vehiculo_n, v_k),
    'por_dia_franja', public.mapa_territorial_celdas(
      (select jsonb_agg(jsonb_build_object('dia', d.dia, 'franja', f.franja) order by d.dia, f.franja)
         from generate_series(1, 7) as d(dia)
        cross join generate_series(0, 3) as f(franja)),
      v_dia_franja_n, v_k),
    'serie_semanal', public.mapa_territorial_celdas(
      (select jsonb_agg(jsonb_build_object('semana', w.semana) order by w.i)
         from unnest(v_semanas) with ordinality as w(semana, i)),
      v_semana_n, v_k),
    'ciudad_n', jsonb_build_object('n', case when v_dentro_pub then v_dentro end,
                                   'suprimido', not v_dentro_pub),
    'ciudad_por_codigo', public.mapa_territorial_celdas(
      (select jsonb_agg(jsonb_build_object('clave', c.clave) order by c.i)
         from unnest(c_codigos) with ordinality as c(clave, i)),
      v_ciudad_cod_n, v_k, not v_dentro_pub),
    'mediana_horas_decision', v_mediana);
end;
$$;

comment on function public.detalle_territorial_reportes(text, date, date, text[], public.estado_reporte[], text[], public.tipo_vehiculo[]) is
  'QTPillo: detalle de un territorio (detalle_territorial.v1) con los mismos filtros, '
  'orígenes y k que mapa_territorial_reportes: k = mapa_territorial_k() = 1, cifras exactas '
  '(DA-97). Trae n y sus particiones por origen, código, estado, tipo de vehículo, día × '
  'franja y semana, las cifras de la ciudad y la mediana de horas a la decisión (null sin '
  'decididos). Solo validador y administrador. Errores: 42501 mapa_territorial_no_autorizado; '
  'P0002 territorio_inexistente; 22023 rango_fechas_invalido | origen_invalido | '
  'codigo_invalido | estado_invalido | tipo_vehiculo_invalido.';

revoke all on function public.detalle_territorial_reportes(text, date, date, text[], public.estado_reporte[], text[], public.tipo_vehiculo[])
  from public, anon, authenticated, service_role;
grant execute on function public.detalle_territorial_reportes(text, date, date, text[], public.estado_reporte[], text[], public.tipo_vehiculo[])
  to authenticated;

-- -----------------------------------------------------------------------------
-- 4. resumen_territorial_reportes — lectura estratégica del alcance
-- -----------------------------------------------------------------------------
-- Errores, en este orden (los de mapa_territorial_reportes):
--   42501 mapa_territorial_no_autorizado  la sesión no es de validación ni administración
--   P0002 ciudad_inexistente
--   22023 nivel_invalido                   nivel fuera de 1..3
--   P0002 territorio_inexistente           p_padre_id no existe
--   22023 padre_no_corresponde             el padre es de otra ciudad o no está por encima del nivel
--   22023 rango_fechas_invalido | origen_invalido | codigo_invalido | estado_invalido |
--         tipo_vehiculo_invalido           (mapa_territorial_parametros)
-- Alcance: alcance_id es p_padre_id; M<ciudad> en los niveles 2 y 3 sin padre; null en el
-- nivel 1 sin padre, donde entran todas las hojas de la ciudad. Los reportes fuera del área
-- mapeada no entran en ningún alcance.
create or replace function public.resumen_territorial_reportes(
  p_ciudad_id       text,
  p_desde           date,
  p_hasta           date,
  p_nivel           smallint,
  p_padre_id        text default null,
  p_origenes        text[] default array['real'],
  p_estados         public.estado_reporte[] default null,
  p_codigos         text[] default null,
  p_tipos_vehiculo  public.tipo_vehiculo[] default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c_estados      constant text[] := array['recibido', 'en_analisis', 'error_analisis', 'descartado',
                                          'en_revision', 'aprobado', 'rechazado', 'devuelto', 'duplicado'];
  c_vehiculos    constant text[] := array['carro', 'moto', 'taxi', 'bus', 'camion', 'bicicleta', 'otro',
                                          'no_declarado'];
  v_padre_nivel  smallint;
  v_padre_ciudad text;
  v_origenes     text[];
  v_filtros      jsonb;
  v_dias         integer;
  v_ant_desde    date;
  v_ant_hasta    date;
  v_inicio       timestamptz;
  v_fin          timestamptz;
  v_inicio_ant   timestamptz;
  v_alcance_id   text;
  v_cuerpo       jsonb;
begin
  if not public.app_es_validador() then
    raise exception using errcode = '42501',
      message = 'mapa_territorial_no_autorizado: el mapa es de validacion y administracion';
  end if;
  perform 1 from public.ciudades c where c.codigo_dane = p_ciudad_id;
  if not found then
    raise exception using errcode = 'P0002',
      message = format('ciudad_inexistente: %s', p_ciudad_id);
  end if;
  if p_nivel is null or p_nivel not between 1 and 3 then
    raise exception using errcode = '22023', message = 'nivel_invalido: 1, 2 o 3';
  end if;
  if p_padre_id is not null then
    select t.nivel, t.ciudad_id into v_padre_nivel, v_padre_ciudad
      from public.territorios t
     where t.id = p_padre_id;
    if not found then
      raise exception using errcode = 'P0002',
        message = format('territorio_inexistente: %s', p_padre_id);
    end if;
    if v_padre_ciudad <> p_ciudad_id or v_padre_nivel >= p_nivel then
      raise exception using errcode = '22023',
        message = format('padre_no_corresponde: %s no esta por encima del nivel %s en %s',
                         p_padre_id, p_nivel, p_ciudad_id);
    end if;
  end if;

  select p.origenes, p.filtros into v_origenes, v_filtros
    from public.mapa_territorial_parametros(p_desde, p_hasta, p_origenes, p_estados,
                                            p_codigos, p_tipos_vehiculo) p;

  v_dias       := p_hasta - p_desde + 1;
  v_ant_hasta  := p_desde - 1;
  v_ant_desde  := p_desde - v_dias;
  v_inicio     := p_desde::timestamp at time zone 'America/Bogota';
  v_fin        := (p_hasta + 1)::timestamp at time zone 'America/Bogota';
  v_inicio_ant := v_ant_desde::timestamp at time zone 'America/Bogota';

  if p_padre_id is not null then
    v_alcance_id := p_padre_id;
  elsif p_nivel >= 2 then
    select t.id into v_alcance_id
      from public.territorios t
     where t.id = 'M' || p_ciudad_id and t.ciudad_id = p_ciudad_id;
  end if;

  with u as materialized (
    select x.estado,
           x.codigo,
           x.tipo_vehiculo,
           x.recibido_en,
           x.recibido_en at time zone 'America/Bogota' as local,
           x.decision_final_en,
           x.recibido_en >= v_inicio as actual
      from public.mapa_territorial_universo(p_ciudad_id, v_inicio_ant, v_fin, v_origenes,
                                            p_estados, p_codigos, p_tipos_vehiculo) x
     where x.hoja is not null
       and (v_alcance_id is null or x.hoja = v_alcance_id
            or starts_with(x.hoja, v_alcance_id || '-'))
  ),
  a as (
    select * from u where u.actual
  ),
  codigos as (
    select coalesce(u.codigo, 'sin_clasificar') as codigo,
           count(*) filter (where u.actual)::integer as n,
           count(*) filter (where not u.actual)::integer as n_anterior
      from u
     group by 1
  ),
  decididos as (
    select a.estado, extract(epoch from (a.decision_final_en - a.recibido_en)) / 3600.0 as horas
      from a
     where a.decision_final_en is not null
  )
  select jsonb_build_object(
           'n', (select count(*)::integer from a),
           'n_anterior', (select count(*)::integer from u where not u.actual),
           'por_codigo', coalesce((
             select jsonb_agg(jsonb_build_object('codigo', c.codigo, 'n', c.n, 'n_anterior', c.n_anterior)
                              order by c.n desc, c.n_anterior desc, c.codigo collate "C")
               from codigos c), '[]'::jsonb),
           'por_estado', (
             select jsonb_agg(jsonb_build_object('estado', e.estado, 'n',
                                (select count(*)::integer from a where a.estado::text = e.estado))
                              order by e.i)
               from unnest(c_estados) with ordinality as e(estado, i)),
           'por_tipo_vehiculo', (
             select jsonb_agg(jsonb_build_object('tipo', v.tipo, 'n',
                                (select count(*)::integer from a
                                  where coalesce(a.tipo_vehiculo::text, 'no_declarado') = v.tipo))
                              order by v.i)
               from unnest(c_vehiculos) with ordinality as v(tipo, i)),
           'por_dia_hora', (
             select jsonb_agg(jsonb_build_object('dia', g.dia, 'hora', g.hora, 'n', g.n)
                              order by g.dia, g.hora)
               from (select d.dia, h.hora, count(a.local)::integer as n
                       from generate_series(1, 7) as d(dia)
                      cross join generate_series(0, 23) as h(hora)
                       left join a
                         on extract(isodow from a.local)::integer = d.dia
                        and extract(hour from a.local)::integer = h.hora
                      group by d.dia, h.hora) g),
           'decision', (
             select jsonb_build_object(
                      'decididos', count(*)::integer,
                      'aprobados', (count(*) filter (where x.estado = 'aprobado'))::integer,
                      'rechazados', (count(*) filter (where x.estado = 'rechazado'))::integer,
                      'mediana_horas', round((percentile_cont(0.5) within group (order by x.horas))::numeric, 1),
                      'p90_horas', round((percentile_cont(0.9) within group (order by x.horas))::numeric, 1))
               from decididos x))
    into v_cuerpo;

  return jsonb_build_object(
    'version', 1,
    'meta', jsonb_build_object(
      'ciudad_id', p_ciudad_id,
      'nivel', p_nivel,
      'padre_id', p_padre_id,
      'alcance_id', v_alcance_id,
      'desde', p_desde,
      'hasta', p_hasta,
      'anterior_desde', v_ant_desde,
      'anterior_hasta', v_ant_hasta,
      'origenes', to_jsonb(v_origenes),
      'filtros', v_filtros)) || v_cuerpo;
end;
$$;

comment on function public.resumen_territorial_reportes(text, date, date, smallint, text, text[], public.estado_reporte[], text[], public.tipo_vehiculo[]) is
  'QTPillo: lectura estratégica del alcance del mapa territorial (resumen_territorial.v1) con '
  'los argumentos, errores y reglas de conteo de mapa_territorial_reportes: reportes del '
  'alcance en el periodo y en el anterior, por código vigente (con el periodo anterior), por '
  'estado, por tipo de vehículo, por día ISO × hora de America/Bogota y decididos con mediana '
  'y percentil 90 de horas a la decisión. Cifras exactas (DA-97). Solo validador y '
  'administrador.';

revoke all on function public.resumen_territorial_reportes(text, date, date, smallint, text, text[], public.estado_reporte[], text[], public.tipo_vehiculo[])
  from public, anon, authenticated, service_role;
grant execute on function public.resumen_territorial_reportes(text, date, date, smallint, text, text[], public.estado_reporte[], text[], public.tipo_vehiculo[])
  to authenticated;

commit;
