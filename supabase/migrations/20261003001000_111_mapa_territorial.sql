-- =============================================================================
-- QTPillo · lote 111 · mapa territorial: territorios, fuentes geográficas y reportes
--           agregados por división territorial con supresión k por grupo de hermanos
-- Fuente: docs/arquitectura/decisiones.md (DA-12, DA-13, DA-14, DA-15, DA-66, DA-67)
--         · packages/contracts/schemas/territorios_geojson.v1.json, mapa_territorial.v1.json,
--           detalle_territorial.v1.json
-- Depende de: 01 (postgis en extensions), 02 (estado_reporte, tipo_vehiculo, origen_dato),
--             03 (app_es_validador, set_actualizado_en), 04 (ciudades, configuraciones),
--             06 (reportes), 08 (analisis, clasificaciones), 09 (antifraude.scores),
--             37 (configuración mapa_calor)
-- Idempotente: sí (tipo con comprobación de pg_type, create table/index if not exists,
--              create or replace, drop trigger if exists + create, revoke/grant repetibles)
-- =============================================================================
-- Qué garantiza:
--   1. public.territorios guarda la jerarquía municipio → comuna/corregimiento →
--      barrio/vereda con geometría MultiPolygon 4326 válida (CHECK st_isvalid). Todo id
--      empieza por el de su padre seguido de «-» (trigger territorios_jerarquia), así que
--      los descendientes de un territorio se obtienen por prefijo del id.
--   2. public.fuentes_geograficas registra cada conjunto de origen con su licencia, su
--      atribución y la huella SHA-256 del archivo descargado. Ambas tablas tienen RLS sin
--      políticas y ningún privilegio de cliente: solo se leen a través de las funciones.
--   3. Cada reporte cuenta a lo sumo en una hoja (el territorio sin hijos cuyo polígono
--      cubre su ubicación; en un borde compartido, el de menor id) y un territorio suma
--      sus hojas. Los reportes que ninguna hoja cubre cuentan como fuera del área mapeada.
--   4. Ninguna cifra publicada está entre 1 y k-1: k = greatest(5, k_minimo de la
--      configuración vigente mapa_calor); una cifra suprimida sale como null.
--   5. Con unas mismas fechas, filtros y orígenes, y salvo lo del punto 6, ninguna cifra
--      suprimida de un territorio, de una categoría del detalle ni de un origen se puede
--      despejar sumando o restando las cifras que publican las tres funciones en cualquier
--      nivel y alcance:
--      - partición raíz (municipios de la ciudad y reportes fuera del área mapeada): solo
--        supresión primaria; si alguna celda queda suprimida, se ocultan también su total
--        (reportes_filtrados) y los totales que la incluyen (reportes_dentro, que es el
--        alcance del nivel 1, y el reparto por origen de ese alcance);
--      - toda otra partición (hijos de un territorio, categorías del detalle, orígenes de un
--        territorio), cuyo total se publica en otro nivel: supresión complementaria de
--        supresion_k, en orden fijo (DA-66);
--      - un territorio solo se publica si también lo están todos sus ancestros; el detalle y
--        el reparto por origen de un territorio suprimido tampoco se publican.
--   6. No se protegen, y es un riesgo aceptado por el usuario el 2026-09-28 porque la
--      audiencia (validación y administración, DA-14) ya lee cada reporte con la política
--      reportes_select_backoffice: las restas entre tablas enlazadas (las categorías o los
--      orígenes de un territorio frente a los de sus hermanos, su padre o la ciudad, como
--      ciudad_por_codigo) y entre consultas distintas: con fechas, filtros u orígenes
--      distintos, o de otras funciones del backoffice que publican el total exacto de la
--      ciudad con los mismos filtros, serie_reportes y mapa_calor_reportes (lote 40), cuyo
--      total, restado de las cifras publicadas de la partición raíz, despeja una celda
--      suprimida de esa partición.
--   7. El origen de un reporte es el origen_dato del análisis de su score vigente, o
--      sin_origen si no tiene score (DA-67). p_origenes admite un subconjunto no vacío de
--      {real, simulado, sin_origen}; por defecto solo real. Mezclar orígenes es exclusivo de
--      este mapa del backoffice, y la salida lo declara siempre en meta.origenes y
--      por_origen para que la web lo señale.
--   8. Solo validador y administrador consultan las funciones (DA-14). Nunca salen puntos,
--      identificadores, placas ni textos de reportes.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Tipo de territorio
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1
      from pg_catalog.pg_type ty
      join pg_catalog.pg_namespace ns on ns.oid = ty.typnamespace
     where ty.typname = 'tipo_territorio' and ns.nspname = 'public'
  ) then
    create type public.tipo_territorio as enum
      ('municipio', 'comuna', 'corregimiento', 'barrio', 'vereda',
       'area_institucional', 'area_especial');
  end if;
end
$$;

comment on type public.tipo_territorio is
  'QTPillo: clase de división territorial. Nivel 1 municipio; nivel 2 comuna, '
  'corregimiento o área especial; nivel 3 barrio, vereda, área institucional o área '
  'especial (CHECK territorios_nivel_tipo).';

-- -----------------------------------------------------------------------------
-- 2. fuentes_geograficas
-- -----------------------------------------------------------------------------
create table if not exists public.fuentes_geograficas (
  codigo        text primary key,
  entidad       text not null,
  conjunto      text not null,
  url           text not null,
  licencia      text not null,
  atribucion    text not null,
  consultado_en date not null,
  huella_sha256 text not null,
  creado_en     timestamptz not null default now(),
  constraint fuentes_geograficas_codigo_formato check (codigo ~ '^[a-z0-9_]{3,40}$'),
  constraint fuentes_geograficas_entidad_largo check (length(btrim(entidad)) between 1 and 120),
  constraint fuentes_geograficas_conjunto_largo check (length(btrim(conjunto)) between 1 and 200),
  constraint fuentes_geograficas_url_https check (url ~ '^https://' and length(url) <= 500),
  constraint fuentes_geograficas_licencia check (licencia in ('CC BY 4.0', 'CC BY-SA 4.0')),
  constraint fuentes_geograficas_atribucion_largo check (length(atribucion) between 10 and 300),
  constraint fuentes_geograficas_huella_hex check (huella_sha256 ~ '^[0-9a-f]{64}$')
);

comment on table public.fuentes_geograficas is
  'QTPillo: conjuntos de datos geográficos de los que proviene public.territorios, con su '
  'licencia y la atribución que la web muestra junto al mapa. territorios_geojson() devuelve '
  'siempre todas las filas: la licencia compartir igual (CC BY-SA 4.0) alcanza al conjunto '
  'derivado entero. Se carga con migraciones de datos generadas por '
  'infra/territorios/preparar_territorios.mjs.';
comment on column public.fuentes_geograficas.huella_sha256 is
  'SHA-256 del archivo descargado (infra/territorios/fuentes.json): la regeneración de la '
  'migración de datos verifica que los crudos sean los mismos antes de compararla byte a byte.';
comment on column public.fuentes_geograficas.consultado_en is
  'Día en que se descargó el archivo cuya huella figura en huella_sha256.';

-- -----------------------------------------------------------------------------
-- 3. territorios
-- -----------------------------------------------------------------------------
create table if not exists public.territorios (
  id             text collate "C" primary key,
  nivel          smallint not null,
  tipo           public.tipo_territorio not null,
  codigo_fuente  text not null,
  nombre         text not null,
  padre_id       text collate "C" references public.territorios(id),
  ciudad_id      text not null references public.ciudades(codigo_dane),
  municipio_dane text not null,
  area_km2       numeric(10,3) not null,
  etiqueta_lon   numeric(9,6) not null,
  etiqueta_lat   numeric(8,6) not null,
  geom           extensions.geometry(MultiPolygon, 4326) not null,
  fuente_codigo  text not null references public.fuentes_geograficas(codigo),
  creado_en      timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  constraint territorios_id_formato check (id ~ '^M[0-9]{5}(-C[0-9A-Z]{2,4}(-B[0-9A-Z]{1,8})?)?$'),
  constraint territorios_nivel_rango check (nivel between 1 and 3),
  constraint territorios_nivel_tipo check (
    (nivel = 1 and tipo = 'municipio')
    or (nivel = 2 and tipo in ('comuna', 'corregimiento', 'area_especial'))
    or (nivel = 3 and tipo in ('barrio', 'vereda', 'area_institucional', 'area_especial'))),
  constraint territorios_raiz check ((nivel = 1) = (padre_id is null)),
  constraint territorios_id_nivel check (nivel = 1 + (id ~ '-C')::integer + (id ~ '-B')::integer),
  constraint territorios_codigo_fuente_largo check (length(codigo_fuente) between 1 and 20),
  constraint territorios_nombre_largo check (length(btrim(nombre)) between 1 and 120),
  constraint territorios_municipio_formato check (municipio_dane ~ '^[0-9]{5}$'),
  constraint territorios_area_positiva check (area_km2 > 0),
  constraint territorios_etiqueta_rango check (
    etiqueta_lon between -180 and 180 and etiqueta_lat between -90 and 90),
  constraint territorios_geom_valida check (extensions.st_isvalid(geom))
);

-- El índice espacial acelera la asignación de reportes a hojas (st_covers).
create index if not exists territorios_geom_gix on public.territorios using gist (geom);
create index if not exists territorios_ciudad_nivel_padre_idx
  on public.territorios (ciudad_id, nivel, padre_id);
create index if not exists territorios_padre_idx on public.territorios (padre_id);

comment on table public.territorios is
  'QTPillo: divisiones territoriales para el mapa del backoffice. id jerárquico: M<DANE> '
  '(nivel 1), <padre>-C<comuna> (nivel 2) y <padre>-B<barrio> (nivel 3); todo id empieza '
  'por el de su padre seguido de «-». Una hoja es un territorio sin hijos: los reportes se '
  'asignan a hojas y cada nivel suma sus descendientes. Polígonos simplificados para '
  'visualización, no límites jurídicos.';
comment on column public.territorios.codigo_fuente is
  'Código oficial del territorio en su fuente: DIVIPOLA del municipio, código de comuna o '
  'corregimiento, o código del barrio o la vereda en GeoMedellín.';
comment on column public.territorios.ciudad_id is
  'Ciudad del piloto a la que pertenece el mapa (public.ciudades): los municipios vecinos '
  'del Valle de Aburrá se agregan con la ciudad cuyo geofence los cubre.';
comment on column public.territorios.municipio_dane is
  'Municipio (DIVIPOLA) al que pertenece el territorio; se hereda del padre.';
comment on column public.territorios.area_km2 is
  'Área del polígono publicado en km², calculada en una proyección de áreas iguales.';
comment on column public.territorios.etiqueta_lon is
  'Punto de etiqueta (interior del polígono), longitud WGS 84.';
comment on column public.territorios.etiqueta_lat is
  'Punto de etiqueta (interior del polígono), latitud WGS 84.';
comment on column public.territorios.fuente_codigo is
  'Conjunto de origen del territorio (public.fuentes_geograficas): GeoMedellín para Medellín '
  'y sus divisiones (la capa de comunas y corregimientos, que da el nombre oficial, en el '
  'nivel 2, cuyo polígono es la disolución de sus barrios y veredas) y el MGN del DANE para '
  'los municipios vecinos (infra/territorios/README.md).';

-- -----------------------------------------------------------------------------
-- 4. Jerarquía: el id desciende del padre, un nivel por debajo y en la misma ciudad
-- -----------------------------------------------------------------------------
-- Error: 23514 territorio_jerarquia_invalida.
create or replace function public.territorios_validar_jerarquia()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_nivel     smallint;
  v_ciudad    text;
  v_municipio text;
begin
  if new.padre_id is null then
    if new.id is distinct from 'M' || new.municipio_dane then
      raise exception using errcode = '23514',
        message = format('territorio_jerarquia_invalida: un municipio se identifica como M%s, no %s',
                         new.municipio_dane, new.id);
    end if;
    return new;
  end if;

  select p.nivel, p.ciudad_id, p.municipio_dane
    into v_nivel, v_ciudad, v_municipio
    from public.territorios p
   where p.id = new.padre_id;

  if not found
     or v_nivel <> new.nivel - 1
     or v_ciudad is distinct from new.ciudad_id
     or v_municipio is distinct from new.municipio_dane
     or left(new.id, length(new.padre_id) + 1) is distinct from new.padre_id || '-' then
    raise exception using errcode = '23514',
      message = format('territorio_jerarquia_invalida: %s no desciende de %s', new.id, new.padre_id);
  end if;
  return new;
end;
$$;

comment on function public.territorios_validar_jerarquia() is
  'QTPillo: trigger de public.territorios. Un municipio se identifica como M<DANE>; un '
  'territorio con padre está un nivel por debajo, en la misma ciudad y el mismo municipio, '
  'y su id empieza por el del padre seguido de «-». Error 23514 territorio_jerarquia_invalida.';

revoke all on function public.territorios_validar_jerarquia() from public, anon, authenticated, service_role;

drop trigger if exists territorios_jerarquia on public.territorios;
create trigger territorios_jerarquia
  before insert or update on public.territorios
  for each row execute function public.territorios_validar_jerarquia();

drop trigger if exists trg_territorios_actualizado on public.territorios;
create trigger trg_territorios_actualizado
  before update on public.territorios
  for each row execute function public.set_actualizado_en();

-- -----------------------------------------------------------------------------
-- 5. Seguridad de las tablas: RLS sin políticas y ningún privilegio de cliente
-- -----------------------------------------------------------------------------
alter table public.fuentes_geograficas enable row level security;
alter table public.territorios enable row level security;

revoke all on table public.fuentes_geograficas, public.territorios
  from public, anon, authenticated, service_role, qtpillo_worker, qtpillo_api, qtpillo_simulador;

-- -----------------------------------------------------------------------------
-- 6. supresion_k — supresión de una partición cuyo total se publica en otro nivel
-- -----------------------------------------------------------------------------
-- Particiones: los hijos de un territorio publicado, las categorías del detalle de un
-- territorio y los orígenes de un territorio. La partición raíz (municipios y reportes
-- fuera) no pasa por aquí: solo lleva supresión primaria y, si suprime algo, oculta su total
-- (mapa_territorial_publicacion).
-- (1) Primaria: cada valor v con 0 < v < p_k se publica como null; el 0 se publica.
-- (2) Complementaria, si hubo alguna primaria: se suprime además, una a una, la primera celda
--     positiva que siga publicada en el orden recibido, que es un orden fijo (hermanos por
--     id; categorías en el orden del contrato; orígenes real, simulado, sin_origen), nunca
--     elegida por su valor (DA-66), hasta que las suprimidas sumen al menos 2·p_k e incluyan
--     alguna no primaria.
-- (3) Si ni suprimiendo todas las celdas positivas se cumple (2), se suprimen todas, también
--     los ceros.
-- Con el total conocido (0 o al menos p_k) o sin él, la salida no determina ninguna celda
-- primaria ni el multiconjunto de las suprimidas: comprobado de forma exhaustiva con k = 5 y
-- particiones de hasta 5 celdas.
-- total_publicable: el total es 0 o al menos p_k y no hubo primaria o se cumplió (2).
-- Error: 22023 supresion_argumentos_invalidos (valores nulos o negativos, arreglo nulo o
-- multidimensional, p_k nulo o menor que 1).
create or replace function public.supresion_k(
  p_valores            integer[],
  p_k                  integer,
  out publicados       integer[],
  out total_publicable boolean)
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_valores        integer[];
  v_n              integer;
  v_suma           bigint := 0;
  v_suprimida      bigint := 0;
  v_primaria       boolean := false;
  v_complementaria boolean := false;
  v_cumple         boolean;
  v_siguiente      integer;
begin
  if p_valores is null or p_k is null or p_k < 1
     or coalesce(array_ndims(p_valores), 1) <> 1
     or exists (select 1 from unnest(p_valores) as x(v) where x.v is null or x.v < 0) then
    raise exception using errcode = '22023',
      message = 'supresion_argumentos_invalidos: arreglo unidimensional de enteros >= 0 y k >= 1';
  end if;

  v_valores  := array(select x.v from unnest(p_valores) with ordinality as x(v, o) order by x.o);
  v_n        := coalesce(cardinality(v_valores), 0);
  publicados := v_valores;

  for i in 1 .. v_n loop
    v_suma := v_suma + v_valores[i];
    if v_valores[i] > 0 and v_valores[i] < p_k then
      publicados[i] := null;
      v_primaria    := true;
      v_suprimida   := v_suprimida + v_valores[i];
    end if;
  end loop;

  v_cumple := not v_primaria;
  if v_primaria then
    loop
      v_cumple := v_suprimida >= 2 * p_k and v_complementaria;
      exit when v_cumple;
      v_siguiente := null;
      for i in 1 .. v_n loop
        if publicados[i] is not null and v_valores[i] > 0 then
          v_siguiente := i;
          exit;
        end if;
      end loop;
      exit when v_siguiente is null;
      publicados[v_siguiente] := null;
      v_suprimida      := v_suprimida + v_valores[v_siguiente];
      v_complementaria := true;
    end loop;
    if not v_cumple then
      publicados := array_fill(null::integer, array[v_n]);
    end if;
  end if;

  total_publicable := (v_suma = 0 or v_suma >= p_k) and v_cumple;
end;
$$;

comment on function public.supresion_k(integer[], integer) is
  'QTPillo: supresión k de una partición cuyo total se publica en otro nivel. publicados: '
  'null donde 0 < v < k y, si hubo alguna, también las primeras celdas positivas publicadas en '
  'el orden recibido (nunca por valor) hasta que las suprimidas sumen al menos 2k e incluyan '
  'una no primaria; si no se alcanza, todas las celdas, ceros incluidos. total_publicable: el total '
  'es 0 o >= k y la partición quedó protegida. Error 22023 supresion_argumentos_invalidos. '
  'Uso interno de las funciones del mapa territorial.';

revoke all on function public.supresion_k(integer[], integer) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 7. Auxiliares internas del mapa territorial (sin EXECUTE de clientes)
-- -----------------------------------------------------------------------------
-- 7.1 Parámetros comunes: periodo, orígenes y filtros.
-- Errores, en este orden (todos 22023): rango_fechas_invalido | origen_invalido |
-- codigo_invalido (formato distinto de X.00 y sin_clasificar, o más de 200) |
-- estado_invalido (más de 10) | tipo_vehiculo_invalido (más de 7). Los límites cuentan los
-- elementos recibidos, repetidos incluidos, y coinciden con los del contrato.
-- origenes: los seleccionados en el orden real, simulado, sin_origen.
-- filtros: eco normalizado (sin repetidos ni nulos, en el orden del enum o del código);
-- null significa sin filtro.
create or replace function public.mapa_territorial_parametros(
  p_desde           date,
  p_hasta           date,
  p_origenes        text[],
  p_estados         public.estado_reporte[],
  p_codigos         text[],
  p_tipos_vehiculo  public.tipo_vehiculo[],
  out origenes      text[],
  out filtros       jsonb)
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_desde is null or p_hasta is null or p_hasta < p_desde or p_hasta - p_desde > 366 then
    raise exception using errcode = '22023',
      message = 'rango_fechas_invalido: desde <= hasta y como maximo 366 dias';
  end if;

  if p_origenes is null
     or coalesce(cardinality(p_origenes), 0) = 0
     or exists (select 1 from unnest(p_origenes) as x(o)
                 where x.o is null or x.o not in ('real', 'simulado', 'sin_origen'))
     or cardinality(p_origenes) <> (select count(distinct x.o) from unnest(p_origenes) as x(o)) then
    raise exception using errcode = '22023',
      message = 'origen_invalido: subconjunto no vacio y sin repetidos de real, simulado y sin_origen';
  end if;
  origenes := array(select c.o
                      from unnest(array['real', 'simulado', 'sin_origen']) with ordinality as c(o, i)
                     where c.o = any (p_origenes)
                     order by c.i);

  if p_codigos is not null
     and (cardinality(p_codigos) > 200
          or exists (select 1 from unnest(p_codigos) as x(c)
                      where x.c is null or not (x.c ~ '^[A-Z]\.[0-9]{2}$' or x.c = 'sin_clasificar'))) then
    raise exception using errcode = '22023',
      message = 'codigo_invalido: como maximo 200 codigos con el formato X.00 o sin_clasificar';
  end if;
  if p_estados is not null and cardinality(p_estados) > 10 then
    raise exception using errcode = '22023', message = 'estado_invalido: como maximo 10 estados';
  end if;
  if p_tipos_vehiculo is not null and cardinality(p_tipos_vehiculo) > 7 then
    raise exception using errcode = '22023',
      message = 'tipo_vehiculo_invalido: como maximo 7 tipos de vehiculo';
  end if;

  filtros := jsonb_build_object(
    'estados', case when p_estados is null then null else
      (select coalesce(jsonb_agg(d.e order by d.e), '[]'::jsonb)
         from (select distinct x.e from unnest(p_estados) as x(e) where x.e is not null) d) end,
    'codigos', case when p_codigos is null then null else
      (select coalesce(jsonb_agg(d.c order by d.c collate "C"), '[]'::jsonb)
         from (select distinct x.c from unnest(p_codigos) as x(c)) d) end,
    'tipos_vehiculo', case when p_tipos_vehiculo is null then null else
      (select coalesce(jsonb_agg(d.t order by d.t), '[]'::jsonb)
         from (select distinct x.t from unnest(p_tipos_vehiculo) as x(t) where x.t is not null) d) end);
end;
$$;

comment on function public.mapa_territorial_parametros(date, date, text[], public.estado_reporte[], text[], public.tipo_vehiculo[]) is
  'QTPillo: valida el periodo, los orígenes y los filtros del mapa territorial y devuelve '
  'los orígenes en orden canónico y el eco normalizado de los filtros. Errores 22023 '
  'rango_fechas_invalido | origen_invalido | codigo_invalido | estado_invalido | '
  'tipo_vehiculo_invalido. Uso interno.';

revoke all on function public.mapa_territorial_parametros(date, date, text[], public.estado_reporte[], text[], public.tipo_vehiculo[])
  from public, anon, authenticated, service_role;

-- 7.2 Universo filtrado y asignado a hojas: una fila por reporte de la ciudad en
-- [p_inicio, p_fin), sin purgados, con los filtros y orígenes. hoja es el territorio sin
-- hijos de menor id cuyo polígono cubre la ubicación, o null si ninguno la cubre.
create or replace function public.mapa_territorial_universo(
  p_ciudad_id       text,
  p_inicio          timestamptz,
  p_fin             timestamptz,
  p_origenes        text[],
  p_estados         public.estado_reporte[],
  p_codigos         text[],
  p_tipos_vehiculo  public.tipo_vehiculo[])
returns table (
  hoja              text,
  origen            text,
  estado            public.estado_reporte,
  codigo            text,
  tipo_vehiculo     public.tipo_vehiculo,
  recibido_en       timestamptz,
  decision_final_en timestamptz)
language sql
stable
security invoker
set search_path = ''
as $$
  -- El universo se materializa en orden de geohash con la ubicación ya convertida a
  -- geometry: la conversión se hace una vez por reporte y puntos vecinos consultan el mismo
  -- polígono seguido, así que PostGIS reutiliza su geometría preparada.
  with universo as materialized (
    select r.id,
           r.ubicacion::extensions.geometry as punto,
           coalesce(a.origen_dato::text, 'sin_origen') as origen,
           r.estado,
           cl.codigo_infraccion as codigo,
           r.tipo_vehiculo_declarado,
           r.recibido_en,
           r.decision_final_en
      from public.reportes r
      left join public.clasificaciones cl on cl.id = r.clasificacion_vigente_id
      left join antifraude.scores s on s.id = r.score_vigente_id
      left join public.analisis a on a.id = s.analisis_id
     where r.ciudad_id = p_ciudad_id
       and r.recibido_en >= p_inicio
       and r.recibido_en <  p_fin
       and r.estado <> 'purgado'
       and (p_estados is null or r.estado = any (p_estados))
       and (p_tipos_vehiculo is null or r.tipo_vehiculo_declarado = any (p_tipos_vehiculo))
       and (p_codigos is null
            or cl.codigo_infraccion = any (p_codigos)
            or ('sin_clasificar' = any (p_codigos) and cl.codigo_infraccion is null))
       and coalesce(a.origen_dato::text, 'sin_origen') = any (p_origenes)
     order by extensions.st_geohash(r.ubicacion::extensions.geometry, 6)
  ),
  -- Hojas por encima del nivel 3 (municipios o comunas sin divisiones); todo territorio de
  -- nivel 3 es hoja.
  hojas_superiores as materialized (
    select coalesce(array_agg(t.id), '{}') as ids
      from public.territorios t
     where t.ciudad_id = p_ciudad_id
       and t.nivel < 3
       and not exists (select 1 from public.territorios h where h.padre_id = t.id)
  )
  -- Hoja de cada reporte: la de menor id entre las que cubren su ubicación, de modo que un
  -- punto sobre el borde de dos hojas cuenta una sola vez. El índice espacial propone los
  -- candidatos y la condición de hoja se evalúa antes que st_covers: los polígonos de los
  -- territorios con divisiones no se prueban.
  select (select t.id
            from public.territorios t
           where t.ciudad_id = p_ciudad_id
             and (t.nivel = 3 or t.id = any ((select h.ids from hojas_superiores h)::text[]))
             and extensions.st_covers(t.geom, u.punto)
           order by t.id
           limit 1)::text,
         u.origen, u.estado, u.codigo, u.tipo_vehiculo_declarado,
         u.recibido_en, u.decision_final_en
    from universo u
$$;

comment on function public.mapa_territorial_universo(text, timestamptz, timestamptz, text[], public.estado_reporte[], text[], public.tipo_vehiculo[]) is
  'QTPillo: reportes filtrados del mapa territorial asignados a su hoja (null = fuera del '
  'área mapeada), sin identificadores ni ubicaciones. Uso interno de las funciones del mapa, '
  'que lo invocan como propietario.';

revoke all on function public.mapa_territorial_universo(text, timestamptz, timestamptz, text[], public.estado_reporte[], text[], public.tipo_vehiculo[])
  from public, anon, authenticated, service_role;

-- 7.3 Celdas de una partición: cada objeto de p_claves (en orden) recibe n y suprimido
-- según supresion_k(p_valores, p_k). Con p_suprimir_todo, todas salen suprimidas: se usa
-- cuando el total del nodo está suprimido y la suma de las celdas lo revelaría.
create or replace function public.mapa_territorial_celdas(
  p_claves         jsonb,
  p_valores        integer[],
  p_k              integer,
  p_suprimir_todo  boolean default false)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_agg(
           c.clave || jsonb_build_object(
             'n', case when p_suprimir_todo then null else z.v end,
             'suprimido', p_suprimir_todo or z.v is null)
           order by z.i), '[]'::jsonb)
    from public.supresion_k(p_valores, p_k) s
   cross join lateral unnest(s.publicados) with ordinality as z(v, i)
    join jsonb_array_elements(p_claves) with ordinality as c(clave, i) on c.i = z.i
$$;

comment on function public.mapa_territorial_celdas(jsonb, integer[], integer, boolean) is
  'QTPillo: celdas {<clave>, n, suprimido} de una partición con supresión k en el orden de '
  'p_claves; p_suprimir_todo las suprime todas. Uso interno.';

revoke all on function public.mapa_territorial_celdas(jsonb, integer[], integer, boolean)
  from public, anon, authenticated, service_role;

-- 7.4 Publicación jerárquica de las cifras de una ciudad en un periodo. Recibe los reportes
-- por hoja (p_hojas y p_cuentas en la misma posición) y los que ninguna hoja cubre, y
-- devuelve una fila por territorio de la ciudad con su cuenta (n, que suma sus hojas) y su
-- cifra publicable (publicado, null si está suprimida), más una fila con id null y nivel 0
-- para los reportes fuera del área mapeada.
--   Nivel 1 y fuera forman la partición raíz: solo supresión primaria (0 < n < k). Su total
--   no se publica en ningún otro nivel, así que, en vez de ocultar celdas complementarias,
--   quien la usa oculta los totales que incluyan una celda suprimida (reportes_dentro si lo
--   está algún municipio; reportes_filtrados si lo está cualquier celda): un municipio no se
--   oculta porque otro tenga pocos reportes.
--   Niveles 2 y 3: los hijos de cada territorio publicado pasan por supresion_k (el total, la
--   cifra del padre, está publicado); los de un territorio suprimido se suprimen todos, de
--   modo que un territorio solo se publica si también lo están sus ancestros.
-- Los niveles son tres, los que admite territorios_nivel_rango.
create or replace function public.mapa_territorial_publicacion(
  p_ciudad_id text,
  p_hojas     text[],
  p_cuentas   integer[],
  p_fuera     integer,
  p_k         integer)
returns table (id text, nivel smallint, n integer, publicado integer)
language sql
stable
security invoker
set search_path = ''
as $$
  with ancestros as (
    -- cada hoja suma en ella misma y en todos sus ancestros (los prefijos de su id)
    select array_to_string((string_to_array(h.id, '-'))[1:s.i], '-') as id, h.n
      from unnest(p_hojas, p_cuentas) as h(id, n)
     cross join lateral generate_series(1, cardinality(string_to_array(h.id, '-'))) as s(i)
  ),
  cuentas as (
    select t.id, t.nivel, t.padre_id, coalesce(sum(a.n), 0)::integer as n
      from public.territorios t
      left join ancestros a on a.id = t.id
     where t.ciudad_id = p_ciudad_id
     group by t.id, t.nivel, t.padre_id
  ),
  nivel1 as (
    select c.id, c.n, case when c.n > 0 and c.n < p_k then null else c.n end as publicado
      from cuentas c
     where c.nivel = 1
  ),
  nivel2 as (
    select z.id, z.n, case when p.publicado is null then null else z.publicado end as publicado
      from (select c.padre_id,
                   array_agg(c.id order by c.id) as ids,
                   array_agg(c.n order by c.id)  as ns
              from cuentas c
             where c.nivel = 2
             group by c.padre_id) g
      join nivel1 p on p.id = g.padre_id
     cross join lateral public.supresion_k(g.ns, p_k) s
     cross join lateral unnest(g.ids, g.ns, s.publicados) as z(id, n, publicado)
  ),
  nivel3 as (
    select z.id, z.n, case when p.publicado is null then null else z.publicado end as publicado
      from (select c.padre_id,
                   array_agg(c.id order by c.id) as ids,
                   array_agg(c.n order by c.id)  as ns
              from cuentas c
             where c.nivel = 3
             group by c.padre_id) g
      join nivel2 p on p.id = g.padre_id
     cross join lateral public.supresion_k(g.ns, p_k) s
     cross join lateral unnest(g.ids, g.ns, s.publicados) as z(id, n, publicado)
  )
  select x.id::text, 1::smallint, x.n, x.publicado from nivel1 x
  union all
  select x.id::text, 2::smallint, x.n, x.publicado from nivel2 x
  union all
  select x.id::text, 3::smallint, x.n, x.publicado from nivel3 x
  union all
  select null::text, 0::smallint, p_fuera,
         case when p_fuera > 0 and p_fuera < p_k then null else p_fuera end
$$;

comment on function public.mapa_territorial_publicacion(text, text[], integer[], integer, integer) is
  'QTPillo: cifras de todos los territorios de una ciudad en un periodo a partir de los '
  'reportes por hoja: n (suma de sus hojas) y publicado (null si se suprime). Partición raíz '
  '(municipios y fuera, fila con id null) con solo supresión primaria; hijos de un territorio '
  'publicado con supresion_k; descendientes de uno suprimido, suprimidos. Uso interno.';

revoke all on function public.mapa_territorial_publicacion(text, text[], integer[], integer, integer)
  from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 8. territorios_geojson
-- -----------------------------------------------------------------------------
-- Errores, en este orden:
--   42501 mapa_territorial_no_autorizado  la sesión no es de validación ni administración
--   P0002 ciudad_inexistente
--   22023 nivel_invalido                  nivel fuera de 1..3
--   P0002 territorio_inexistente          p_padre_id no existe
--   22023 padre_no_corresponde            el padre es de otra ciudad o no está por encima del nivel
create or replace function public.territorios_geojson(
  p_ciudad_id text,
  p_nivel     smallint,
  p_padre_id  text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_padre_nivel  smallint;
  v_padre_ciudad text;
  v_resultado    jsonb;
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

  select jsonb_build_object(
           'type', 'FeatureCollection',
           'version', 1,
           'meta', jsonb_build_object(
             'ciudad_id', p_ciudad_id,
             'nivel', p_nivel,
             'padre_id', p_padre_id,
             'licencia_conjunto', (
               select case when coalesce(bool_or(f.licencia = 'CC BY-SA 4.0'), false)
                           then 'CC BY-SA 4.0' else 'CC BY 4.0' end
                 from public.fuentes_geograficas f),
             'fuentes', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'codigo', f.codigo,
                        'entidad', f.entidad,
                        'conjunto', f.conjunto,
                        'url', f.url,
                        'licencia', f.licencia,
                        'atribucion', f.atribucion,
                        'consultado_en', f.consultado_en)
                      order by f.codigo collate "C")
                 from public.fuentes_geograficas f), '[]'::jsonb)),
           'features', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'type', 'Feature',
                      'id', t.id,
                      'geometry', extensions.st_asgeojson(t.geom, 5)::jsonb,
                      'properties', jsonb_build_object(
                        'id', t.id,
                        'nombre', t.nombre,
                        'tipo', t.tipo,
                        'nivel', t.nivel,
                        'padre_id', t.padre_id,
                        'area_km2', trim_scale(t.area_km2),
                        'cp', jsonb_build_array(trim_scale(t.etiqueta_lon), trim_scale(t.etiqueta_lat)),
                        'tiene_hijos', exists (select 1 from public.territorios h where h.padre_id = t.id)))
                    order by t.id)
               from public.territorios t
              where t.ciudad_id = p_ciudad_id
                and t.nivel = p_nivel
                and (p_padre_id is null or starts_with(t.id, p_padre_id || '-'))), '[]'::jsonb))
    into v_resultado;

  return v_resultado;
end;
$$;

comment on function public.territorios_geojson(text, smallint, text) is
  'QTPillo: FeatureCollection (territorios_geojson.v1) con los territorios del nivel pedido '
  'de la ciudad, todos o los descendientes de p_padre_id, por id; properties {id, nombre, '
  'tipo, nivel, padre_id, area_km2, cp, tiene_hijos} y meta {ciudad_id, nivel, padre_id, '
  'licencia_conjunto, fuentes (todas)}. Solo validador y administrador. Errores: 42501 '
  'mapa_territorial_no_autorizado; P0002 ciudad_inexistente | territorio_inexistente; 22023 '
  'nivel_invalido | padre_no_corresponde.';

revoke all on function public.territorios_geojson(text, smallint, text)
  from public, anon, authenticated, service_role;
grant execute on function public.territorios_geojson(text, smallint, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 9. mapa_territorial_reportes
-- -----------------------------------------------------------------------------
-- Errores, en este orden:
--   42501 mapa_territorial_no_autorizado
--   P0002 ciudad_inexistente
--   22023 nivel_invalido
--   P0002 territorio_inexistente
--   22023 padre_no_corresponde
--   22023 rango_fechas_invalido            fechas nulas, hasta < desde o más de 366 días
--   22023 origen_invalido                  p_origenes nulo, vacío, con nulos, ajeno o repetido
--   22023 codigo_invalido                  código que no es X.00 ni sin_clasificar, o más de 200
--   22023 estado_invalido                  más de 10 estados
--   22023 tipo_vehiculo_invalido           más de 7 tipos de vehículo
-- Alcance: territorios del nivel pedido, todos o los descendientes de p_padre_id. La cifra
-- de cada territorio en cada periodo es la de mapa_territorial_publicacion (partición raíz,
-- supresion_k entre hermanos y supresión de los descendientes de un territorio suprimido).
-- reportes_alcance es la cifra de alcance_id: p_padre_id; M<ciudad> en los niveles 2 y 3 sin
-- padre; en el nivel 1 sin padre no hay alcance_id y vale reportes_dentro.
-- reportes_dentro se publica solo si lo están todos los municipios de la ciudad, y
-- reportes_filtrados solo si además lo está reportes_fuera. por_origen reparte
-- reportes_alcance con supresion_k y sale suprimido entero si reportes_alcance lo está.
-- Las derivadas de un territorio se calculan solo con su cifra publicada y con celdas
-- publicadas de sus particiones por estado y por código (supresion_k).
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

  v_k := greatest(5, coalesce((
    select (c.valor ->> 'k_minimo')::integer
      from public.configuraciones c
     where c.clave = 'mapa_calor' and c.vigente_hasta is null), 5));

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
  'descendientes de p_padre_id, con el periodo anterior de igual número de días. Supresión '
  'k: partición raíz (municipios y fuera) solo primaria y con sus totales ocultos si suprime '
  'algo; hermanos con supresion_k; descendientes de un territorio suprimido, suprimidos; '
  'derivadas solo con cifras publicadas. p_origenes: subconjunto no vacío de real, simulado, '
  'sin_origen (por defecto real). Solo validador y administrador. Errores: 42501 '
  'mapa_territorial_no_autorizado; P0002 ciudad_inexistente | territorio_inexistente; 22023 '
  'nivel_invalido | padre_no_corresponde | rango_fechas_invalido | origen_invalido | '
  'codigo_invalido | estado_invalido | tipo_vehiculo_invalido.';

revoke all on function public.mapa_territorial_reportes(text, date, date, smallint, text, text[], public.estado_reporte[], text[], public.tipo_vehiculo[])
  from public, anon, authenticated, service_role;
grant execute on function public.mapa_territorial_reportes(text, date, date, smallint, text, text[], public.estado_reporte[], text[], public.tipo_vehiculo[])
  to authenticated;

-- -----------------------------------------------------------------------------
-- 10. detalle_territorial_reportes
-- -----------------------------------------------------------------------------
-- Errores, en este orden:
--   42501 mapa_territorial_no_autorizado
--   P0002 territorio_inexistente
--   22023 rango_fechas_invalido | origen_invalido | codigo_invalido | estado_invalido |
--         tipo_vehiculo_invalido
-- Con los mismos filtros y orígenes, el territorio tiene la cifra de
-- mapa_territorial_reportes (mapa_territorial_publicacion). Si está suprimido, por sí mismo o
-- porque lo está un ancestro, la respuesta no trae cifras ni particiones. Si no, cada
-- partición de su n pasa por supresion_k; ciudad_n es reportes_dentro (suprimido si lo está
-- algún municipio) y ciudad_por_codigo sale suprimido entero si ciudad_n lo está.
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

  v_k := greatest(5, coalesce((
    select (c.valor ->> 'k_minimo')::integer
      from public.configuraciones c
     where c.clave = 'mapa_calor' and c.vigente_hasta is null), 5));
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
  'orígenes y k que mapa_territorial_reportes. Si el territorio está suprimido, por sí mismo '
  'o porque lo está un ancestro, devuelve solo {version, territorio, suprimido: true, meta}; '
  'si no, n y las particiones por origen, código, estado, tipo de vehículo, día x franja '
  '(America/Bogota sobre recibido_en) y semana ISO, cada una con supresion_k, más las cifras '
  'de la ciudad y la mediana de horas a la decisión (null con menos de k decididos). Solo '
  'validador y administrador. Errores: 42501 mapa_territorial_no_autorizado; P0002 '
  'territorio_inexistente; 22023 rango_fechas_invalido | origen_invalido | codigo_invalido | '
  'estado_invalido | tipo_vehiculo_invalido.';

revoke all on function public.detalle_territorial_reportes(text, date, date, text[], public.estado_reporte[], text[], public.tipo_vehiculo[])
  from public, anon, authenticated, service_role;
grant execute on function public.detalle_territorial_reportes(text, date, date, text[], public.estado_reporte[], text[], public.tipo_vehiculo[])
  to authenticated;
