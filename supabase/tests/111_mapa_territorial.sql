-- =============================================================================
-- QTPillo · test 111 · mapa territorial del backoffice
-- Cubre MT-01, MT-02, MT-03, MT-04, MT-06, MT-10, MT-11, MT-20, MT-21, MT-22, MT-23, MT-24,
-- MT-25, MT-26, MT-30, MT-31, MT-32, MT-40, MT-41, MT-42, MT-43, MT-44, MT-50, MT-51, MT-85 y
-- MT-90 (sdd/reto1-mapa-territorial/spec) · valida lotes 111, 112 y 151
-- Garantia: el Valle de Aburra queda cargado como 10 municipios, 23 comunas, corregimientos y
-- areas especiales de Medellin y 332 barrios, veredas y areas, con una jerarquia cuyo id empieza
-- por el de su padre (lo impone un trigger) y tres fuentes con licencia y atribucion; las
-- tablas tienen RLS sin politicas y ningun privilegio de cliente; las tres RPC son SECURITY
-- DEFINER con search_path vacio, solo las ejecuta authenticated y solo responden a validacion
-- y administracion, con filtros acotados (200 codigos, 10 estados, 7 tipos de vehiculo);
-- supresion_k es una funcion pura sin EXECUTE de clientes que oculta toda cuenta entre 1 y k-1
-- y, si oculto alguna, en el orden fijo de la particion las celdas positivas publicadas hasta que
-- las ocultas sumen 2k con alguna no primaria, o todas si no se alcanza (en particiones pequenas
-- ninguna oculta ni su multiconjunto quedan fijados); la raiz (municipios y
-- fuera) solo lleva primaria y oculta los totales que incluyen una celda oculta; un territorio
-- se publica solo si lo estan sus ancestros; cada reporte cuenta en una sola hoja, los purgados
-- nunca cuentan, los dias son de Bogota, el periodo anterior tiene los mismos dias y la misma
-- supresion, el origen de un reporte es el del analisis de su score vigente, los origenes se
-- piden como subconjunto no vacio y sin repetidos de real, simulado y sin_origen y reparten el
-- total del nodo con su propia supresion, y el detalle de un territorio suprimido (o con un
-- ancestro suprimido) no revela nada mas que que esta suprimido. Ninguna resta dentro de una
-- respuesta, ni entre niveles del mismo estado, fija una cifra oculta (regresion de E1, E4 y E5).
-- En el arnes con stubs de PostGIS st_covers es siempre verdadero: todo reporte cae en la
-- primera hoja por id, que es donde estan todas las fixtures sin PostGIS real, asi que forma,
-- supresion, jerarquia y origenes se prueban igual de extremo a extremo. La validez de las
-- geometrias, las areas hijo/padre, la etiqueta dentro del poligono, el indice GiST, el tamano
-- del nivel 3, la asignacion de puntos conocidos (dentro de un barrio, en un borde compartido y
-- fuera del Valle de Aburra) y los casos con reportes en varios municipios solo corren con
-- PostGIS real (pg_temp.postgis_real()); con stubs se reportan con skip.
-- Las funciones toman k de mapa_territorial_k(), que vale 1 (cifras exactas, lote 151; la prueba
-- 151 lo cubre). Para probar la supresion con k > 1, este archivo la redefine a 5 y despues a 8
-- dentro de la transaccion, revertida con el ROLLBACK final.
-- =============================================================================
begin;
select plan(282);

-- Configuracion de prueba, revertida con el ROLLBACK final: este archivo crea mas reportes por
-- autor que el limite de ingesta sembrado.
update public.configuraciones set vigente_hasta = now()
 where clave = 'limites_ingesta' and vigente_hasta is null;
insert into public.configuraciones (clave, version, valor, descripcion)
select 'limites_ingesta', max(version) + 1,
       '{"version":1,"ventana_minutos":60,"max_por_autor":1000,"max_por_dispositivo":1000}',
       'limite de prueba 111'
  from public.configuraciones where clave = 'limites_ingesta';

-- k de la supresion en este archivo: 5.
create or replace function public.mapa_territorial_k() returns integer
language sql immutable set search_path = '' as $f$ select 5 $f$;

-- Resultados de las RPC (texto o 'ERROR <sqlstate>: <mensaje>') e identificadores derivados de
-- los datos cargados.
create temp table t111 (clave text primary key, valor text);
create temp table t111_id (clave text primary key, id text);

-- postgis_real(): la rama espacial corre solo con la extension real (Supabase o el arnes con
-- HARNESS_POSTGIS=real).
create function pg_temp.postgis_real() returns boolean
language sql stable as $f$
  select exists (select 1 from pg_extension where extname = 'postgis')
$f$;
-- como(rol, claims, sql) ejecuta sql con ese rol y esos claims; devuelve el texto o
-- 'ERROR <sqlstate>: <mensaje>'.
create function pg_temp.como(p_rol text, p_claims text, p_sql text) returns text
language plpgsql as $f$
declare v text;
begin
  if to_regrole(p_rol) is null then
    return 'ERROR rol_inexistente: ' || p_rol;
  end if;
  begin
    perform set_config('request.jwt.claims', coalesce(p_claims, ''), true);
    execute format('set local role %I', p_rol);
    execute p_sql into v;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return v;
  exception when others then
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return 'ERROR ' || sqlstate || ': ' || sqlerrm;
  end;
end $f$;
create function pg_temp.claims(p_sub text, p_anonimo boolean default false) returns text
language sql immutable as $f$
  select json_build_object('sub', p_sub, 'role', 'authenticated', 'is_anonymous', p_anonimo)::text
$f$;
-- q(sql) ejecuta como el propietario de la prueba; intento(sql) ejecuta una escritura y la
-- deshace siempre: devuelve 'OK' o el error.
create function pg_temp.q(p_sql text) returns text
language plpgsql as $f$
declare v text;
begin
  execute p_sql into v;
  return v;
exception when others then
  return 'ERROR ' || sqlstate || ': ' || sqlerrm;
end $f$;
create function pg_temp.intento(p_sql text) returns text
language plpgsql as $f$
begin
  begin
    execute p_sql;
    raise exception using errcode = 'QT111', message = 'intento_revertido';
  exception when others then
    return case when sqlstate = 'QT111' then 'OK' else 'ERROR ' || sqlstate || ': ' || sqlerrm end;
  end;
end $f$;
-- puede() es NULL si el rol o la firma no existen.
create function pg_temp.puede(p_rol text, p_firma text) returns boolean
language sql stable as $f$
  select case when to_regrole(p_rol) is null or to_regprocedure(p_firma) is null then null
              else has_function_privilege(p_rol::name, to_regprocedure(p_firma)::oid, 'EXECUTE') end
$f$;
create function pg_temp.id(p_clave text) returns text
language sql stable as $f$
  select id from t111_id where clave = p_clave
$f$;
-- j(clave): resultado guardado como jsonb (null si fue un error).
create function pg_temp.j(p_clave text) returns jsonb
language plpgsql stable as $f$
declare v text;
begin
  select t.valor into v from t111 t where t.clave = p_clave;
  return v::jsonb;
exception when others then
  return null;
end $f$;
-- guardar(clave, sub, sql): la respuesta de la RPC con los claims de ese usuario.
create function pg_temp.guardar(p_clave text, p_sub text, p_sql text) returns void
language sql as $f$
  insert into t111 (clave, valor)
  values (p_clave, pg_temp.como('authenticated', pg_temp.claims(p_sub), p_sql))
  on conflict (clave) do update set valor = excluded.valor;
$f$;
-- Llamadas con argumentos nombrados; un argumento null se omite y rige el default de la RPC.
create function pg_temp.sql_geojson(p_nivel int, p_padre text default null, p_ciudad text default '05001')
returns text language sql immutable as $f$
  select format('select public.territorios_geojson(p_ciudad_id => %L, p_nivel => %s::smallint', p_ciudad, p_nivel)
      || case when p_padre is not null then format(', p_padre_id => %L', p_padre) else '' end
      || ')::text'
$f$;
create function pg_temp.sql_mapa(p_nivel int, p_padre text, p_desde date, p_hasta date,
  p_origenes text default null, p_estados text default null, p_codigos text default null,
  p_tipos text default null)
returns text language sql immutable as $f$
  select format('select public.mapa_territorial_reportes(p_ciudad_id => %L, p_desde => %L::date, '
                'p_hasta => %L::date, p_nivel => %s::smallint', '05001', p_desde, p_hasta, p_nivel)
      || case when p_padre is not null then format(', p_padre_id => %L', p_padre) else '' end
      || case when p_origenes is not null then format(', p_origenes => %L::text[]', p_origenes) else '' end
      || case when p_estados is not null then format(', p_estados => %L::public.estado_reporte[]', p_estados) else '' end
      || case when p_codigos is not null then format(', p_codigos => %L::text[]', p_codigos) else '' end
      || case when p_tipos is not null then format(', p_tipos_vehiculo => %L::public.tipo_vehiculo[]', p_tipos) else '' end
      || ')::text'
$f$;
create function pg_temp.sql_detalle(p_territorio text, p_desde date, p_hasta date,
  p_origenes text default null)
returns text language sql immutable as $f$
  select format('select public.detalle_territorial_reportes(p_territorio_id => %L, p_desde => %L::date, '
                'p_hasta => %L::date', p_territorio, p_desde, p_hasta)
      || case when p_origenes is not null then format(', p_origenes => %L::text[]', p_origenes) else '' end
      || ')::text'
$f$;
-- sub(j, claves): proyeccion de un objeto; claves(j): sus claves ordenadas.
create function pg_temp.sub(p_j jsonb, p_claves text[]) returns jsonb
language sql immutable as $f$
  select jsonb_object_agg(k, coalesce(p_j -> k, 'null'::jsonb)) from unnest(p_claves) as k
$f$;
create function pg_temp.claves(p_j jsonb) returns text
language sql immutable as $f$
  select string_agg(k, ',' order by k collate "C") from jsonb_object_keys(p_j) as k
$f$;
-- fila(clave, id): la fila de un territorio en la respuesta de mapa_territorial_reportes.
create function pg_temp.fila(p_clave text, p_id text) returns jsonb
language sql stable as $f$
  select e from jsonb_array_elements(pg_temp.j(p_clave) -> 'territorios') as e where e ->> 'id' = p_id
$f$;
-- con_reportes(clave): 'id:n' de las filas no nulas en cero, en orden; una suprimida sale 'id:s'.
create function pg_temp.con_reportes(p_clave text) returns text
language sql stable as $f$
  select coalesce(string_agg((e ->> 'id') || ':' || coalesce(e ->> 'n', 's'), ',' order by o), '')
    from jsonb_array_elements(pg_temp.j(p_clave) -> 'territorios') with ordinality as x(e, o)
   where coalesce((e ->> 'n')::int, -1) <> 0
$f$;
-- ids(clave, lista): ids en el orden de la respuesta.
create function pg_temp.ids(p_clave text, p_lista text) returns text
language sql stable as $f$
  select string_agg(coalesce(e -> 'properties' ->> 'id', e ->> 'id'), ',' order by o)
    from jsonb_array_elements(pg_temp.j(p_clave) -> p_lista) with ordinality as x(e, o)
$f$;
-- celdas(clave, lista): 'clave:n' de una particion del detalle, en orden; suprimida = 's'.
create function pg_temp.celdas(p_clave text, p_lista text) returns text
language sql stable as $f$
  select string_agg((e ->> 'clave') || ':' || coalesce(e ->> 'n', 's'), ',' order by o)
    from jsonb_array_elements(pg_temp.j(p_clave) -> p_lista) with ordinality as x(e, o)
$f$;

-- ── Identidades ─────────────────────────────────────────────────────────────
-- 1 administrador · 2 validador · 3 ciudadano (autor de los reportes) · 4 sesion anonima
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', ('11100000-0000-4000-8000-00000000000' || n)::uuid,
       'authenticated', 'authenticated', 'u' || n || '@t111.test', now(), now()
  from generate_series(1, 3) as n
on conflict (id) do nothing;
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at, is_anonymous)
values ('00000000-0000-0000-0000-000000000000', '11100000-0000-4000-8000-000000000004',
        'authenticated', 'authenticated', null, now(), now(), true)
on conflict (id) do nothing;
update public.perfiles set rol = 'administrador' where id = '11100000-0000-4000-8000-000000000001';
update public.perfiles set rol = 'validador'     where id = '11100000-0000-4000-8000-000000000002';

-- =============================================================================
-- 1. Estructura
-- =============================================================================
-- MT-01, MT-02
select is(enum_range(null::public.tipo_territorio)::text[],
  array['municipio', 'comuna', 'corregimiento', 'barrio', 'vereda', 'area_institucional', 'area_especial'],
  'tipo_territorio: municipio, comuna, corregimiento, barrio, vereda, area_institucional, area_especial');
select has_table('public', 'territorios', 'existe public.territorios');
select has_table('public', 'fuentes_geograficas', 'existe public.fuentes_geograficas');
select columns_are('public', 'territorios',
  array['id', 'nivel', 'tipo', 'codigo_fuente', 'nombre', 'padre_id', 'ciudad_id', 'municipio_dane',
        'area_km2', 'etiqueta_lon', 'etiqueta_lat', 'geom', 'fuente_codigo', 'creado_en', 'actualizado_en'],
  'territorios: jerarquia, nombre, area, etiqueta, geometria y fuente; ningun dato de reporte');
select columns_are('public', 'fuentes_geograficas',
  array['codigo', 'entidad', 'conjunto', 'url', 'licencia', 'atribucion', 'consultado_en', 'huella_sha256',
        'creado_en'],
  'fuentes_geograficas: entidad, conjunto, URL, licencia, atribucion, fecha de consulta y huella');
select col_is_pk('public', 'territorios', 'id', 'territorios.id es la clave primaria');
select col_is_pk('public', 'fuentes_geograficas', 'codigo', 'fuentes_geograficas.codigo es la clave primaria');
select fk_ok('public', 'territorios', 'padre_id', 'public', 'territorios', 'id',
  'territorios.padre_id referencia territorios.id');
select fk_ok('public', 'territorios', 'ciudad_id', 'public', 'ciudades', 'codigo_dane',
  'territorios.ciudad_id referencia ciudades.codigo_dane');
select fk_ok('public', 'territorios', 'fuente_codigo', 'public', 'fuentes_geograficas', 'codigo',
  'territorios.fuente_codigo referencia fuentes_geograficas.codigo');
select is(
  (select array_agg(conname::text order by conname::text collate "C") from pg_constraint
    where conrelid = 'public.territorios'::regclass and contype = 'c'
      and conname in ('territorios_nivel_tipo', 'territorios_raiz', 'territorios_id_nivel', 'territorios_geom_valida')),
  array['territorios_geom_valida', 'territorios_id_nivel', 'territorios_nivel_tipo', 'territorios_raiz'],
  'territorios declara los CHECK de nivel/tipo, raiz, id por nivel y geometria valida');
select ok(exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'territorios'
                    and indexname = 'territorios_ciudad_nivel_padre_idx'),
  'existe el indice (ciudad_id, nivel, padre_id)');
select case when pg_temp.postgis_real()
  then ok(pg_temp.q($q$select indexdef from pg_indexes where schemaname = 'public' and indexname = 'territorios_geom_gix'$q$)
          ~* 'using gist \(geom\)', 'existe el indice GiST territorios_geom_gix sobre geom')
  else skip('el indice GiST de geom exige PostGIS real', 1) end;
select case when pg_temp.postgis_real()
  then is(pg_temp.q($q$select regexp_replace(format_type(a.atttypid, a.atttypmod), '^extensions\.', '')
                        from pg_attribute a where a.attrelid = 'public.territorios'::regclass and a.attname = 'geom'$q$),
          'geometry(MultiPolygon,4326)', 'territorios.geom es geometry(MultiPolygon,4326)')
  else skip('el tipo geometry exige PostGIS real', 1) end;
-- MT-02: la jerarquia la impone un trigger
select trigger_is('public', 'territorios', 'territorios_jerarquia', 'public', 'territorios_validar_jerarquia',
  'territorios_jerarquia ejecuta public.territorios_validar_jerarquia()');
select is((select count(*)::int from pg_trigger tg join pg_proc p on p.oid = tg.tgfoid
            where tg.tgrelid = 'public.territorios'::regclass and not tg.tgisinternal
              and p.proname = 'set_actualizado_en'), 1,
  'territorios mantiene actualizado_en con public.set_actualizado_en()');

-- MT-06: RLS sin politicas y ningun privilegio de cliente
select is((select array_agg(c.relrowsecurity order by c.relname) from pg_class c
            where c.oid in ('public.territorios'::regclass, 'public.fuentes_geograficas'::regclass)),
  array[true, true], 'territorios y fuentes_geograficas tienen RLS habilitada');
select is((select count(*)::int from pg_policies
            where schemaname = 'public' and tablename in ('territorios', 'fuentes_geograficas')), 0,
  'ninguna politica: la unica lectura es por las RPC');
select ok(not has_table_privilege(r, t, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'),
  r || ' no tiene privilegios sobre ' || t)
  from unnest(array['public.territorios', 'public.fuentes_geograficas']) as t
 cross join unnest(array['anon', 'authenticated', 'service_role', 'qtpillo_api', 'qtpillo_worker',
                         'qtpillo_simulador']) as r;

-- MT-90: firmas, SECURITY DEFINER, search_path vacio y EXECUTE
select ok(to_regprocedure(f) is not null, 'existe ' || f)
  from unnest(array[
    'public.territorios_geojson(text,smallint,text)',
    'public.mapa_territorial_reportes(text,date,date,smallint,text,text[],public.estado_reporte[],text[],public.tipo_vehiculo[])',
    'public.detalle_territorial_reportes(text,date,date,text[],public.estado_reporte[],text[],public.tipo_vehiculo[])',
    'public.supresion_k(integer[],integer)']) as f;
select is((select proargnames from pg_proc where oid = to_regprocedure('public.territorios_geojson(text,smallint,text)')),
  array['p_ciudad_id', 'p_nivel', 'p_padre_id'], 'territorios_geojson: argumentos con nombre para la RPC');
select is((select proargnames from pg_proc
            where oid = to_regprocedure('public.mapa_territorial_reportes(text,date,date,smallint,text,text[],public.estado_reporte[],text[],public.tipo_vehiculo[])')),
  array['p_ciudad_id', 'p_desde', 'p_hasta', 'p_nivel', 'p_padre_id', 'p_origenes', 'p_estados', 'p_codigos',
        'p_tipos_vehiculo'], 'mapa_territorial_reportes: argumentos con nombre para la RPC');
select is((select proargnames from pg_proc
            where oid = to_regprocedure('public.detalle_territorial_reportes(text,date,date,text[],public.estado_reporte[],text[],public.tipo_vehiculo[])')),
  array['p_territorio_id', 'p_desde', 'p_hasta', 'p_origenes', 'p_estados', 'p_codigos', 'p_tipos_vehiculo'],
  'detalle_territorial_reportes: argumentos con nombre para la RPC');
select is((select proargnames from pg_proc where oid = to_regprocedure('public.supresion_k(integer[],integer)')),
  array['p_valores', 'p_k', 'publicados', 'total_publicable'], 'supresion_k(p_valores, p_k, out publicados, out total_publicable)');
-- MT-51: por defecto solo reales
select ok(pg_get_function_arguments(to_regprocedure(f))
           ~ 'p_origenes text\[\] DEFAULT (ARRAY\[''real''::text\]|''\{real\}''::text\[\])',
  'p_origenes vale por defecto {real} en ' || f)
  from unnest(array[
    'public.mapa_territorial_reportes(text,date,date,smallint,text,text[],public.estado_reporte[],text[],public.tipo_vehiculo[])',
    'public.detalle_territorial_reportes(text,date,date,text[],public.estado_reporte[],text[],public.tipo_vehiculo[])']) as f;
select is(
  (select array_agg(p.proname || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':'
                    || pg_get_function_result(p.oid) || ':' || coalesce(array_to_string(p.proconfig, ';'), '-')
                    order by p.proname collate "C")
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('territorios_geojson', 'mapa_territorial_reportes', 'detalle_territorial_reportes', 'supresion_k')),
  array['detalle_territorial_reportes:true:s:jsonb:search_path=""',
        'mapa_territorial_reportes:true:s:jsonb:search_path=""',
        'supresion_k:false:i:record:search_path=""',
        'territorios_geojson:true:s:jsonb:search_path=""'],
  'una sola sobrecarga de cada una: las RPC son SECURITY DEFINER, STABLE y devuelven jsonb; supresion_k es IMMUTABLE e INVOKER; todas con search_path vacio');
select is((select p.prosecdef::text || ':' || p.provolatile::text || ':' || pg_get_function_result(p.oid)
             from pg_proc p
            where p.oid = to_regprocedure('public.mapa_territorial_publicacion(text,text[],integer[],integer,integer)')),
  'false:s:TABLE(id text, nivel smallint, n integer, publicado integer)',
  'mapa_territorial_publicacion: interna STABLE e INVOKER que devuelve id, nivel, n y la cifra publicable de cada territorio');
select is((select array_to_string(p.proconfig, ';') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = 'territorios_validar_jerarquia'),
  'search_path=""', 'el trigger de jerarquia fija search_path vacio');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and pg_get_userbyid(p.proowner) = 'postgres'
              and p.proname in ('territorios_geojson', 'mapa_territorial_reportes', 'detalle_territorial_reportes')), 3,
  'las tres RPC pertenecen a postgres: leen territorios y reportes como su propietario');
select is(pg_temp.puede(r.rol, f.firma), r.rol = 'authenticated',
  r.rol || case when r.rol = 'authenticated' then ' ejecuta ' else ' no ejecuta ' end || f.firma)
  from (values ('public.territorios_geojson(text,smallint,text)'),
               ('public.mapa_territorial_reportes(text,date,date,smallint,text,text[],public.estado_reporte[],text[],public.tipo_vehiculo[])'),
               ('public.detalle_territorial_reportes(text,date,date,text[],public.estado_reporte[],text[],public.tipo_vehiculo[])')) as f(firma)
 cross join (values ('anon'), ('authenticated'), ('service_role'), ('qtpillo_api'), ('qtpillo_worker'),
                    ('qtpillo_simulador')) as r(rol);
select is(pg_temp.puede(r, 'public.supresion_k(integer[],integer)'), false,
  r || ' no ejecuta supresion_k: solo la usan las RPC')
  from unnest(array['anon', 'authenticated', 'service_role', 'qtpillo_api', 'qtpillo_worker', 'qtpillo_simulador']) as r;
select is((select count(*)::int from pg_proc p
            cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
            where p.oid in (to_regprocedure('public.territorios_geojson(text,smallint,text)'),
                            to_regprocedure('public.mapa_territorial_reportes(text,date,date,smallint,text,text[],public.estado_reporte[],text[],public.tipo_vehiculo[])'),
                            to_regprocedure('public.detalle_territorial_reportes(text,date,date,text[],public.estado_reporte[],text[],public.tipo_vehiculo[])'),
                            to_regprocedure('public.supresion_k(integer[],integer)'))
              and a.grantee = 0 and a.privilege_type = 'EXECUTE'), 0,
  'PUBLIC no ejecuta ninguna de las cuatro funciones');
-- Las funciones internas del mapa (parametros, universo filtrado, celdas, trigger de jerarquia y
-- supresion_k) no las ejecuta ningun rol de cliente, cualquiera que sea su nombre dentro del prefijo.
select is((select coalesce(string_agg(r || ' ' || p.oid::regprocedure::text, ', '
                                      order by r, p.oid::regprocedure::text), '')
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            cross join unnest(array['anon', 'authenticated', 'service_role', 'qtpillo_api', 'qtpillo_worker',
                                    'qtpillo_simulador']) as r
            where n.nspname = 'public'
              and (p.proname ~ '^(mapa_territorial_|territorios_)' or p.proname = 'supresion_k')
              and p.proname not in ('mapa_territorial_reportes', 'territorios_geojson')
              and to_regrole(r) is not null
              and has_function_privilege(r, p.oid, 'EXECUTE')), '',
  'ningun rol de cliente ejecuta las funciones internas del mapa territorial');
select is((select coalesce(string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text), '')
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public'
              and (p.proname ~ '^(mapa_territorial_|territorios_|detalle_territorial_)' or p.proname = 'supresion_k')
              and p.proconfig is distinct from array['search_path=""']), '',
  'toda funcion del mapa territorial fija search_path vacio');
select ok(obj_description('public.territorios'::regclass, 'pg_class') is not null
          and obj_description('public.fuentes_geograficas'::regclass, 'pg_class') is not null
          and (select bool_and(obj_description(p.oid, 'pg_proc') is not null) from pg_proc p
                 join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public'
                  and p.proname in ('territorios_geojson', 'mapa_territorial_reportes',
                                    'detalle_territorial_reportes', 'supresion_k')),
  'las dos tablas y las cuatro funciones estan documentadas con COMMENT');

-- =============================================================================
-- 2. Datos del Valle de Aburra (lote 112)
-- =============================================================================
-- MT-01
select is((select string_agg(nivel || ':' || n, ',' order by nivel)
             from (select nivel, count(*) as n from public.territorios where ciudad_id = '05001' group by nivel) s),
  '1:10,2:23,3:332', '365 territorios del Valle de Aburra: 10 municipios, 23 de nivel 2 y 332 de nivel 3');
select is((select count(*)::int from public.territorios where ciudad_id <> '05001'), 0,
  'todos los territorios cuelgan de la ciudad 05001');
select is((select string_agg(id, ',' order by id) from public.territorios where nivel = 1),
  'M05001,M05079,M05088,M05129,M05212,M05266,M05308,M05360,M05380,M05631',
  'nivel 1: Medellin y los nueve municipios del Valle de Aburra, con id M<DANE>');
select is((select count(*)::int from public.territorios
            where municipio_dane <> substr(id, 2, 5) or municipio_dane is null), 0,
  'municipio_dane es el codigo DANE del municipio al que pertenece cada territorio');
select is((select string_agg(id, ',' order by id) from public.territorios where nivel = 2),
  (select string_agg('M05001-C' || c, ',' order by 'M05001-C' || c)
     from unnest(array['01','02','03','04','05','06','07','08','09','10','11','12','13','14','15','16',
                       '50','60','70','80','90','SN01','SN02']) as c),
  'nivel 2: comunas 01 a 16, corregimientos 50 a 90 y las areas SN01 y SN02');
select is((select string_agg(tipo || ':' || n, ',' order by tipo::text collate "C")
             from (select tipo::text as tipo, count(*) as n from public.territorios
                    where nivel = 2 and padre_id = 'M05001' group by tipo) s),
  'area_especial:2,comuna:16,corregimiento:5', 'nivel 2: 16 comunas, 5 corregimientos y 2 areas especiales, hijos de M05001');
select is((select string_agg(tipo || ':' || n, ',' order by tipo::text collate "C")
             from (select tipo::text as tipo, count(*) as n from public.territorios where nivel = 3 group by tipo) s),
  'area_especial:10,area_institucional:20,barrio:249,vereda:53',
  'nivel 3: 249 barrios, 53 veredas, 20 areas institucionales y 10 areas especiales');
-- MT-02
select is((select count(*)::int from public.territorios t join public.territorios p on p.id = t.padre_id
            where p.nivel <> t.nivel - 1 or left(t.id, length(p.id) + 1) <> p.id || '-'
               or p.ciudad_id <> t.ciudad_id), 0,
  'todo id empieza por el de su padre seguido de un guion, y el padre es del nivel anterior y de la misma ciudad');
select is((select count(*)::int from public.territorios t
            where t.ciudad_id = '05001' and not exists (select 1 from public.territorios h where h.padre_id = t.id)), 341,
  'hojas: los 332 de nivel 3 y los 9 municipios vecinos; M05001 y los 23 de nivel 2 tienen hijos');
select is((select count(*)::int from public.territorios
            where (id = 'M05001-CSN01' and nombre ~ '\(SN01\)$') or (id = 'M05001-CSN02' and nombre ~ '\(SN02\)$')), 2,
  'las areas SN01 y SN02, sin nombre oficial, se nombran con su codigo');
-- MT-03
select is((select string_agg(codigo || ':' || licencia, ',' order by codigo collate "C") from public.fuentes_geograficas),
  'dane_mgn2024_municipios:CC BY 4.0,geomedellin_barrios_veredas:CC BY-SA 4.0,geomedellin_comunas_corregimientos:CC BY-SA 4.0',
  'tres fuentes: DANE MGN 2024 (CC BY 4.0) y las dos capas de GeoMedellin (CC BY-SA 4.0)');
select is((select count(*) filter (where (municipio_dane = '05001') <> (fuente_codigo like 'geomedellin\_%'))
                  || '/' || count(*) filter (where municipio_dane <> '05001' and fuente_codigo = 'dane_mgn2024_municipios')
             from public.territorios where ciudad_id = '05001'),
  '0/9', 'los nueve municipios vecinos citan el MGN del DANE y todo territorio de Medellin cita GeoMedellin');

-- =============================================================================
-- 3. Jerarquia impuesta por la base
-- =============================================================================
-- MT-02: una ciudad de prueba inactiva (la geocerca no la asigna) con un municipio raiz.
insert into public.ciudades (codigo_dane, nombre, departamento, centro, activa)
values ('98111', 'Ciudad de prueba 111', 'Prueba',
        extensions.st_setsrid(extensions.st_makepoint(-75.58, 6.24), 4326)::extensions.geography, false)
on conflict (codigo_dane) do nothing;
select lives_ok($$
  insert into public.territorios (id, nivel, tipo, codigo_fuente, nombre, padre_id, ciudad_id, municipio_dane,
                                  area_km2, etiqueta_lon, etiqueta_lat, geom, fuente_codigo)
  select 'M98111', 1, 'municipio', '98111', 'Municipio de prueba', null, '98111', '98111',
         area_km2, etiqueta_lon, etiqueta_lat, geom, fuente_codigo
    from public.territorios where id = 'M05079'$$,
  'un municipio raiz de otra ciudad se inserta sin padre');
-- ins(id, nivel, tipo, padre, ciudad): insercion de prueba con la geometria de M05079.
create function pg_temp.ins(p_id text, p_nivel int, p_tipo text, p_padre text, p_ciudad text) returns text
language sql as $f$
  select format('insert into public.territorios (id, nivel, tipo, codigo_fuente, nombre, padre_id, ciudad_id, '
                'municipio_dane, area_km2, etiqueta_lon, etiqueta_lat, geom, fuente_codigo) '
                'select %L, %s, %L::public.tipo_territorio, %L, %L, %L, %L, %L, area_km2, etiqueta_lon, etiqueta_lat, '
                'geom, fuente_codigo from public.territorios where id = %L',
                p_id, p_nivel, p_tipo, 'T111', 'Territorio de prueba', p_padre, p_ciudad, substr(p_id, 2, 5), 'M05079')
$f$;
select is(pg_temp.intento(pg_temp.ins('M98111-C01', 2, 'comuna', 'M98111', '98111')), 'OK',
  'un hijo con el prefijo, el nivel y la ciudad de su padre se acepta');
select matches(pg_temp.intento(pg_temp.ins('M05001-C77-B1', 3, 'barrio', 'M05001-C77', '05001')),
  '^ERROR 23514: territorio_jerarquia_invalida', 'un padre inexistente se rechaza con territorio_jerarquia_invalida');
select matches(pg_temp.intento(pg_temp.ins('M05001-C01-BT111', 3, 'barrio', 'M05001', '05001')),
  '^ERROR 23514: territorio_jerarquia_invalida', 'un nivel 3 colgado de un nivel 1 se rechaza');
select matches(pg_temp.intento(pg_temp.ins('M05001-C02-BT111', 3, 'barrio', 'M05001-C01', '05001')),
  '^ERROR 23514: territorio_jerarquia_invalida', 'un id que no empieza por el de su padre se rechaza');
select matches(pg_temp.intento(pg_temp.ins('M98111-C02', 2, 'comuna', 'M98111', '05001')),
  '^ERROR 23514: territorio_jerarquia_invalida', 'un hijo de otra ciudad que su padre se rechaza');
select matches(pg_temp.intento($$update public.territorios set padre_id = 'M05001-C02' where id = 'M05001-C01'$$),
  '^ERROR 23514: territorio_jerarquia_invalida', 'la jerarquia tambien se valida al actualizar');
select matches(pg_temp.intento(pg_temp.ins('M98111-C03', 2, 'comuna', null, '98111')),
  '^ERROR 23514: .*(territorio_jerarquia_invalida|territorios_raiz)', 'un nivel 2 sin padre se rechaza');
select matches(pg_temp.intento(pg_temp.ins('M98112', 1, 'comuna', null, '98111')),
  '^ERROR 23514: .*territorios_nivel_tipo', 'el tipo tiene que corresponder al nivel');
select matches(pg_temp.intento(pg_temp.ins('M98111-C04-B1', 2, 'comuna', 'M98111', '98111')),
  '^ERROR 23514: .*territorios_id_nivel', 'el nivel tiene que corresponder a la forma del id');
select is(pg_temp.q($q$update public.territorios set nombre = nombre where id = 'M05079'
                      returning (actualizado_en = now())::text$q$), 'true',
  'actualizar un territorio fija actualizado_en');

-- =============================================================================
-- 4. supresion_k, funcion pura (k = 5)
-- =============================================================================
-- MT-41, MT-42, MT-44: primaria 0 < v < k; si la hubo, se ocultan en el orden fijo de la
-- particion, una a una, las celdas positivas publicadas hasta que las ocultas sumen al menos 2k
-- con alguna no primaria; si no se alcanza, se ocultan todas, tambien los ceros.
select is(pg_temp.q($q$select format('%s|%s', publicados, total_publicable::text) from public.supresion_k(array[3,7,0], 5)$q$),
  '{NULL,NULL,0}|true', '[3,7,0]: la primaria oculta el 3 y la complementaria el 7 (ocultas 10 = 2k); el 0 se publica');
select is(pg_temp.q($q$select format('%s|%s', publicados, total_publicable::text) from public.supresion_k(array[3,9,7], 5)$q$),
  '{NULL,NULL,7}|true', '[3,9,7]: la complementaria sigue el orden fijo: oculta el 9, el primero publicado, aunque el 7 sea menor');
select is(pg_temp.q($q$select format('%s|%s', publicados, total_publicable::text) from public.supresion_k(array[3,0,0], 5)$q$),
  '{NULL,NULL,NULL}|false', '[3,0,0]: sin otra celda positiva no se protege: se ocultan todas, ceros incluidos, y el total');
select is(pg_temp.q($q$select format('%s|%s', publicados, total_publicable::text) from public.supresion_k(array[1,1], 5)$q$),
  '{NULL,NULL}|false', '[1,1]: las dos se ocultan y el total 2 < k tampoco se publica');
select is(pg_temp.q($q$select format('%s|%s', publicados, total_publicable::text) from public.supresion_k(array[0,0], 5)$q$),
  '{0,0}|true', '[0,0]: los ceros se publican');
select is(pg_temp.q($q$select format('%s|%s', publicados, total_publicable::text) from public.supresion_k(array[7,8], 5)$q$),
  '{7,8}|true', '[7,8]: nada que ocultar');
select is(pg_temp.q($q$select format('%s|%s', publicados, total_publicable::text) from public.supresion_k(array[]::integer[], 5)$q$),
  '{}|true', '[]: particion vacia, total publicable');
select is(pg_temp.q($q$select format('%s|%s', publicados, total_publicable::text) from public.supresion_k(array[20,1,1], 5)$q$),
  '{NULL,NULL,NULL}|true', '[20,1,1]: dos primarias suman 2 < 2k: se oculta tambien el 20 y el total 22 sigue publicable');
select is(pg_temp.q($q$select format('%s|%s', publicados, total_publicable::text) from public.supresion_k(array[4,4,0], 5)$q$),
  '{NULL,NULL,NULL}|false', '[4,4,0]: solo primarias: se ocultan todas, el cero incluido, y el total');
select is(pg_temp.q($q$select format('%s|%s', publicados, total_publicable::text) from public.supresion_k(array[1,5], 5)$q$),
  '{NULL,NULL}|false', '[1,5]: ocultas 6 < 2k sin mas celdas: todas ocultas y el total no se publica');
select is(pg_temp.q($q$select format('%s|%s', publicados, total_publicable::text) from public.supresion_k(array[6,6,4], 5)$q$),
  '{NULL,6,NULL}|true', '[6,6,4]: la complementaria oculta el primer 6 por orden; las ocultas (6 y 4) ya suman 2k');
select is(pg_temp.q($q$select format('%s|%s', publicados, total_publicable::text) from public.supresion_k(array[4,6,7], 5)$q$),
  '{NULL,NULL,7}|true', '[4,6,7]: la primaria oculta el 4 y la complementaria el 6; el 7 se publica');
select is(pg_temp.q($q$select format('%s|%s', publicados, total_publicable::text) from public.supresion_k(array[0,4,6,7], 5)$q$),
  '{0,NULL,NULL,7}|true', '[0,4,6,7]: la complementaria salta el 0 y oculta el 6, el primero positivo publicado');
-- Criterio del oraculo de T-AUD-01, exhaustivo sobre particiones pequenas con el total conocido
-- (se publica si es 0 o al menos k): para cada salida posible, ninguna celda primaria oculta vale
-- lo mismo en todas sus preimagenes (despeje) y el multiconjunto de las ocultas no es unico.
create function pg_temp.auditar_supresion(p_n integer, p_vmax integer, p_pmax integer, p_k integer default 5)
returns text language sql as $f$
  with recursive vec(v) as (
    select array[]::integer[]
    union all
    select vec.v || g from vec cross join generate_series(0, p_pmax) as g where cardinality(vec.v) < p_n
  ),
  w as (
    select x.v, s.publicados as p, (select sum(e) from unnest(x.v) as e) as t
      from vec x cross join lateral public.supresion_k(x.v, p_k) as s
     where cardinality(x.v) = p_n
  ),
  m as (
    select w.v,
           w.p::text || '|' || coalesce(case when w.t = 0 or w.t >= p_k then w.t::text end, '-') as salida,
           array(select i from generate_subscripts(w.p, 1) as i where w.p[i] is null order by i) as ocultas,
           array(select w.v[i] from generate_subscripts(w.p, 1) as i where w.p[i] is null order by 1) as multi,
           (select max(e) from unnest(w.v) as e) <= p_vmax as en_rango
      from w
  ),
  despejes as (
    select m.salida, i
      from m cross join unnest(m.ocultas) as i
     group by m.salida, i
    having count(distinct m.v[i]) = 1 and min(m.v[i]) between 1 and p_k - 1 and bool_or(m.en_rango)
  ),
  multis as (
    select m.salida
      from m
     where not exists (select 1 from despejes d where d.salida = m.salida)
     group by m.salida
    having count(distinct m.multi) = 1 and bool_or(m.en_rango)
       and min(m.multi) && array(select generate_series(1, p_k - 1))
  )
  select format('despejes=%s multiconjuntos=%s', (select count(*) from despejes), (select count(*) from multis))
         || coalesce(' ej=' || (select min(salida) from multis), '')
$f$;
select is(pg_temp.auditar_supresion(3, 10, 20), 'despejes=0 multiconjuntos=0',
  'particiones de 3 celdas (valores hasta 10, preimagenes hasta 20): ninguna oculta queda fijada ni su multiconjunto');
select is(pg_temp.auditar_supresion(4, 6, 12), 'despejes=0 multiconjuntos=0',
  'particiones de 4 celdas (valores hasta 6, preimagenes hasta 12): ninguna oculta queda fijada ni su multiconjunto');
select matches(pg_temp.q($q$select format('%s', publicados) from public.supresion_k(null, 5)$q$),
  '^ERROR 22023: supresion_argumentos_invalidos', 'un arreglo nulo se rechaza');
select matches(pg_temp.q($q$select format('%s', publicados) from public.supresion_k(array[4,null]::integer[], 5)$q$),
  '^ERROR 22023: supresion_argumentos_invalidos', 'un elemento nulo se rechaza');
select matches(pg_temp.q($q$select format('%s', publicados) from public.supresion_k(array[4,-1], 5)$q$),
  '^ERROR 22023: supresion_argumentos_invalidos', 'una cuenta negativa se rechaza');
select matches(pg_temp.q($q$select format('%s', publicados) from public.supresion_k(array[4,6], 0)$q$),
  '^ERROR 22023: supresion_argumentos_invalidos', 'k menor que 1 se rechaza');

-- =============================================================================
-- 5. Fixtures de reportes
-- =============================================================================
-- MT-40: la configuracion mapa_calor no interviene: con k_minimo = 2 configurado, k sigue siendo
-- el de mapa_territorial_k().
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000001'),
  $$select public.publicar_configuracion('mapa_calor', '{"version":1,"k_minimo":2}', 'prueba 111')::text$$),
  '^[0-9a-f]{8}-', 'la administracion configura k_minimo = 2');

-- Hoja 1: la primera hoja de la ciudad por id. Con stubs, st_covers es siempre verdadero y todo
-- reporte cae en ella; con PostGIS real, su etiqueta esta dentro de su poligono y ninguna hoja
-- de id menor la cubre.
insert into t111_id (clave, id)
select 'hoja', t.id from public.territorios t
 where t.ciudad_id = '05001' and not exists (select 1 from public.territorios h where h.padre_id = t.id)
 order by t.id limit 1;
insert into t111_id (clave, id)
select 'padre_hoja', padre_id from public.territorios where id = pg_temp.id('hoja');
select is((select t.nivel || ':' || p.padre_id from public.territorios t join public.territorios p on p.id = t.padre_id
            where t.id = pg_temp.id('hoja')), '3:M05001',
  'la hoja 1 es de nivel 3 y su padre es hijo de M05001');

create function pg_temp.reporte(p_id uuid, p_lon double precision, p_lat double precision,
                                p_recibido timestamptz, p_vehiculo public.tipo_vehiculo default null)
returns void language plpgsql as $f$
begin
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash, tipo_vehiculo_declarado)
  values (p_id, '11100000-0000-4000-8000-000000000003',
          extensions.st_setsrid(extensions.st_makepoint(p_lon, p_lat), 4326)::extensions.geography,
          (select id from public.avisos_legales where vigente_hasta is null),
          (select sha256 from public.avisos_legales where vigente_hasta is null),
          p_vehiculo);
  update public.reportes set recibido_en = p_recibido, ciudad_id = '05001' where id = p_id;
end $f$;
-- reporte_en(id, territorio, recibido, vehiculo): en la etiqueta del territorio.
create function pg_temp.reporte_en(p_id uuid, p_territorio text, p_recibido timestamptz,
                                   p_vehiculo public.tipo_vehiculo default null)
returns void language sql as $f$
  select pg_temp.reporte(p_id, t.etiqueta_lon::double precision, t.etiqueta_lat::double precision, p_recibido, p_vehiculo)
    from public.territorios t where t.id = p_territorio
$f$;
-- Proyeccion de las mediciones persistidas en score_card.v3 (la de las pruebas 16 y 76).
create function pg_temp.card_evidencias(p_analisis uuid) returns jsonb
language sql as $card$
 select jsonb_agg(jsonb_build_object(
 'evidencia_id', e.evidencia_id, 'orden', f.orden, 'score', e.score,
 'score_bruto', e.score_bruto, 'decision_umbral', e.decision_umbral,
 'probabilidad_plagio', e.probabilidad_plagio, 'senales_evaluadas', e.senales_evaluadas,
 'confianza_media', e.confianza_media, 'vetos', e.vetos_aplicados, 'omitidas', e.senales_omitidas,
 'senales', (select jsonb_agg(jsonb_build_object(
 'clave', s.clave, 'familia', s.familia, 'estado_evaluacion', s.estado_evaluacion,
 'motivo_omision', s.motivo_omision, 'valor', s.valor, 'valor_bool', s.valor_bool,
 'puntaje', s.puntaje, 'confianza', s.confianza, 'peso_nominal', s.peso_nominal,
 'peso', s.peso, 'contribucion', s.contribucion, 'penalizacion', s.penalizacion,
 'umbral_aplicado', s.umbral_aplicado, 'modelo_id', s.modelo_id,
 'explicacion', s.explicacion, 'evidencia_salida_id', s.evidencia_salida_id) order by s.clave)
 from antifraude.senales_antifraude s where s.analisis_id=p_analisis and s.evidencia_id=e.evidencia_id)
 ) order by f.orden)
 from antifraude.scores_evidencia e join public.evidencias f on f.id=e.evidencia_id
 where e.analisis_id=p_analisis
$card$;
-- puntuar(reporte, puntaje, real) completa una corrida con score uniforme y origen real o
-- simulado; el score se vuelve el vigente del reporte. 95 acepta y 55 revisa: el reporte queda
-- en_revision.
create function pg_temp.puntuar(p_reporte uuid, p_puntaje numeric, p_real boolean) returns uuid
language plpgsql as $f$
declare
  v_ana       uuid;
  v_perfil    uuid;
  v_bajo      numeric;
  v_alto      numeric;
  v_banda     public.decision_umbral;
  v_plagio    numeric;
  v_evidencia uuid := gen_random_uuid();
  v_sha       text := encode(extensions.digest(v_evidencia::text, 'sha256'), 'hex');
begin
  insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                                 tamano_bytes, sha256_servidor, hash_cliente)
  values (v_evidencia, p_reporte, 'original', 1, 'evidencias-originales',
          '11100000-0000-4000-8000-000000000003/' || p_reporte::text || '/' || v_evidencia::text || '.jpg',
          'image/jpeg', 500000, v_sha, v_sha);
  insert into public.analisis (reporte_id, version, origen_dato)
  values (p_reporte, 1, case when p_real then 'real' else 'simulado' end::public.origen_dato)
  returning id into v_ana;
  update public.analisis set estado = 'en_proceso', worker_id = 'w-test-111' where id = v_ana;
  select a.perfil_ejecucion_id into v_perfil from public.analisis a where a.id = v_ana;
  select (cb.valor ->> 'umbral_bajo')::numeric, (cb.valor ->> 'umbral_alto')::numeric
    into v_bajo, v_alto
    from antifraude.perfiles_ejecucion p
    join public.configuraciones cb on cb.id = p.configuracion_bandas_id
   where p.id = v_perfil;
  insert into antifraude.senales_antifraude
    (analisis_id, evidencia_id, familia, clave, valor, valor_bool, puntaje, confianza,
     peso_nominal, peso, modelo_id, explicacion)
  values
    (v_ana, v_evidencia, 'ia_generada',  'ia_generada_prob',   0.30, null, p_puntaje, 0.90, 0.2200, 0.25,
       (select id from public.modelos_ia where clave = 'detector-ia-siglip-dinov2'), 'ia'),
    (v_ana, v_evidencia, 'recaptura',    'moire_fft',          0.20, null, p_puntaje, 0.90, 0.1800, 0.20,
       (select id from public.modelos_ia where clave = 'recaptura-fft-gb'), 'moire'),
    (v_ana, v_evidencia, 'hash_cliente', 'hash_coincide',      null, true, p_puntaje, 1.00, 0.0600, 0.10, null, 'hash'),
    (v_ana, v_evidencia, 'duplicado',    'embedding_near_dup', 0.50, null, p_puntaje, 0.90, 0.0780, 0.15,
       (select id from public.modelos_ia where clave = 'embedding-dinov2-base'), 'dup'),
    (v_ana, v_evidencia, 'duplicado',    'phash_dup',          20,   null, p_puntaje, 0.90, 0.0520, 0.10,
       (select id from public.modelos_ia where clave = 'hash-phash-imagehash'), 'phash'),
    (v_ana, v_evidencia, 'gps_hora',     'gps_en_ciudad',      null, true, p_puntaje, 1.00, 0.0385, 0.20, null, 'gps');
  v_banda  := antifraude.banda_score(p_puntaje, v_bajo, v_alto);
  v_plagio := round((100 - p_puntaje) / 100, 4);
  insert into antifraude.scores_evidencia
    (analisis_id, evidencia_id, score_bruto, score, decision_umbral, probabilidad_plagio,
     senales_evaluadas, confianza_media)
  values (v_ana, v_evidencia, p_puntaje, p_puntaje, v_banda, v_plagio, 6, 0.930);
  insert into antifraude.scores
    (analisis_id, reporte_id, perfil_ejecucion_id, score_bruto, score, umbral_bajo, umbral_alto,
     decision_umbral, revision_sugerida, evidencia_determinante_id, probabilidad_plagio,
     agregacion, score_card)
  values (v_ana, p_reporte, v_perfil, p_puntaje, p_puntaje, v_bajo, v_alto, v_banda, false,
          v_evidencia, v_plagio,
          jsonb_build_object('metodo', 'minimo_con_consenso', 'promedio', p_puntaje,
                             'divergencia', 0, 'revision_sugerida', false,
                             'evidencia_determinante_id', v_evidencia::text),
          jsonb_build_object('version', 3, 'score', p_puntaje, 'score_bruto', p_puntaje,
                             'decision_umbral', v_banda, 'perfil_id', v_perfil::text,
                             'calibrado', false, 'umbral_bajo', v_bajo, 'umbral_alto', v_alto,
                             'perfil_clave', (select clave from antifraude.perfiles_ejecucion where id = v_perfil),
                             'probabilidad_plagio', v_plagio, 'probabilidad_fraude', null,
                             'revision_sugerida', false, 'evidencia_determinante_id', v_evidencia,
                             'senales_evaluadas', 6, 'senales_catalogo', 17,
                             'evidencias', pg_temp.card_evidencias(v_ana),
                             'agregacion', jsonb_build_object('metodo', 'minimo_con_consenso',
                               'promedio', p_puntaje, 'divergencia', 0, 'revision_sugerida', false,
                               'evidencia_determinante_id', v_evidencia),
                             'vetos', '[]'::jsonb, 'omitidas', '[]'::jsonb));
  update public.analisis set estado = 'completado' where id = v_ana;
  return v_ana;
end $f$;
-- decidir(reporte, accion, codigo) registra la decision del validador 2.
create function pg_temp.decidir(p_reporte uuid, p_accion public.accion_decision, p_codigo text default null)
returns void language sql as $f$
  insert into public.decisiones (reporte_id, validador_id, accion, score_id, codigo_confirmado,
                                 categoria_motivo, motivo)
  values (p_reporte, '11100000-0000-4000-8000-000000000002', p_accion,
          (select r.score_vigente_id from public.reportes r where r.id = p_reporte), p_codigo,
          case when p_accion in ('rechazar', 'devolver') then 'evidencia_insuficiente'::public.categoria_motivo end,
          'Decision sintetica de la prueba 111.');
$f$;

-- Ventana A: la semana ISO del lunes 5 al domingo 11 de febrero de 2024 de Bogota; su periodo
-- anterior va del 29 de enero al 4 de febrero. Todo en la hoja 1.
--   a0001-a0010 reales (carro), lunes 10:00; a0001-a0005 aprobados C.02, a0006-a0010 rechazados
--   b0001-b0003 simulados (sin vehiculo declarado), martes 15:00, en_revision
--   c0001-c0006 sin score vigente (moto), miercoles 20:00; c0006 con una corrida real pendiente
--   c0007 sin score vigente (moto), domingo 23:30 de Bogota (04:30 UTC del lunes 12)
--   c0008 sin score vigente (moto), lunes 12 00:30 de Bogota: fuera de la ventana
--   c0009 sin score vigente, jueves: duplicado de c0001 y purgado
--   d0001-d0005 sin score vigente, 1 de febrero: periodo anterior
-- Ventana C: la semana del 4 al 10 de marzo de 2024, e0001-e0003 sin score vigente en la hoja 1.
do $$
declare v_hoja text := pg_temp.id('hoja');
begin
  perform pg_temp.reporte_en(('11100000-0000-4000-8000-0000000a' || lpad(g::text, 4, '0'))::uuid, v_hoja,
                             timestamptz '2024-02-05 10:00:00-05', 'carro') from generate_series(1, 10) as g;
  perform pg_temp.reporte_en(('11100000-0000-4000-8000-0000000b' || lpad(g::text, 4, '0'))::uuid, v_hoja,
                             timestamptz '2024-02-06 15:00:00-05') from generate_series(1, 3) as g;
  perform pg_temp.reporte_en(('11100000-0000-4000-8000-0000000c' || lpad(g::text, 4, '0'))::uuid, v_hoja,
                             timestamptz '2024-02-07 20:00:00-05', 'moto') from generate_series(1, 6) as g;
  perform pg_temp.reporte_en('11100000-0000-4000-8000-0000000c0007', v_hoja, timestamptz '2024-02-11 23:30:00-05', 'moto');
  perform pg_temp.reporte_en('11100000-0000-4000-8000-0000000c0008', v_hoja, timestamptz '2024-02-12 00:30:00-05', 'moto');
  perform pg_temp.reporte_en('11100000-0000-4000-8000-0000000c0009', v_hoja, timestamptz '2024-02-08 12:00:00-05', 'moto');
  perform pg_temp.reporte_en(('11100000-0000-4000-8000-0000000d' || lpad(g::text, 4, '0'))::uuid, v_hoja,
                             timestamptz '2024-02-01 12:00:00-05') from generate_series(1, 5) as g;
  perform pg_temp.reporte_en(('11100000-0000-4000-8000-0000000e' || lpad(g::text, 4, '0'))::uuid, v_hoja,
                             timestamptz '2024-03-05 12:00:00-05') from generate_series(1, 3) as g;

  perform pg_temp.puntuar(('11100000-0000-4000-8000-0000000a' || lpad(g::text, 4, '0'))::uuid, 95, true)
     from generate_series(1, 10) as g;
  perform pg_temp.puntuar(('11100000-0000-4000-8000-0000000b' || lpad(g::text, 4, '0'))::uuid, 55, false)
     from generate_series(1, 3) as g;
  perform pg_temp.decidir(('11100000-0000-4000-8000-0000000a' || lpad(g::text, 4, '0'))::uuid, 'aprobar', 'C.02')
     from generate_series(1, 5) as g;
  perform pg_temp.decidir(('11100000-0000-4000-8000-0000000a' || lpad(g::text, 4, '0'))::uuid, 'rechazar')
     from generate_series(6, 10) as g;

  -- MT-50: una corrida real sin score no le da origen al reporte.
  insert into public.analisis (reporte_id, version, origen_dato)
  values ('11100000-0000-4000-8000-0000000c0006', 1, 'real');

  -- MT-23: en_revision -> duplicado -> purgado
  update public.reportes set estado = 'en_analisis' where id = '11100000-0000-4000-8000-0000000c0009';
  update public.reportes set estado = 'en_revision' where id = '11100000-0000-4000-8000-0000000c0009';
  update public.reportes set duplicado_de = '11100000-0000-4000-8000-0000000c0001', estado = 'duplicado'
   where id = '11100000-0000-4000-8000-0000000c0009';
  update public.reportes set estado = 'purgado', purgado_en = now() where id = '11100000-0000-4000-8000-0000000c0009';
end $$;

select is((select string_agg(estado::text || '=' || n, ',' order by estado::text collate "C")
             from (select estado, count(*) as n from public.reportes
                    where autor_id = '11100000-0000-4000-8000-000000000003' and ciudad_id = '05001'
                    group by estado) s),
  'aprobado=5,en_revision=3,purgado=1,rechazado=5,recibido=16',
  'fixture: 30 reportes en la ciudad 05001 con los estados previstos');
select is((select string_agg(o || '=' || n, ',' order by o collate "C")
             from (select coalesce(a.origen_dato::text, 'sin_origen') as o, count(*) as n
                     from public.reportes r
                     left join antifraude.scores s on s.id = r.score_vigente_id
                     left join public.analisis a on a.id = s.analisis_id
                    where r.autor_id = '11100000-0000-4000-8000-000000000003'
                    group by 1) s),
  'real=10,simulado=3,sin_origen=17', 'fixture: 10 reales y 3 simulados por su score vigente, 17 sin score vigente');
select is((select count(*)::int from public.reportes
            where autor_id <> '11100000-0000-4000-8000-000000000003' and ciudad_id = '05001'
              and recibido_en >= timestamptz '2024-01-01 00:00:00-05'
              and recibido_en <  timestamptz '2024-08-01 00:00:00-05'), 0,
  'fixture: ningun otro reporte de la ciudad cae en las ventanas de la prueba');

-- =============================================================================
-- 6. Autorizacion y validacion de argumentos
-- =============================================================================
-- MT-11, MT-26, MT-90: solo validacion y administracion
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000003'), pg_temp.sql_geojson(1)),
  '^ERROR 42501: mapa_territorial_no_autorizado', 'un ciudadano no consulta las geometrias');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000003'),
                            pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11')),
  '^ERROR 42501: mapa_territorial_no_autorizado', 'un ciudadano no consulta el mapa territorial');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000003'),
                            pg_temp.sql_detalle('M05001', '2024-02-05', '2024-02-11')),
  '^ERROR 42501: mapa_territorial_no_autorizado', 'un ciudadano no consulta el detalle de un territorio');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000004', true), pg_temp.sql_geojson(1)),
  '^ERROR 42501: mapa_territorial_no_autorizado', 'una sesion anonima no consulta las geometrias');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000004', true),
                            pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11')),
  '^ERROR 42501: mapa_territorial_no_autorizado', 'una sesion anonima no consulta el mapa territorial');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000004', true),
                            pg_temp.sql_detalle('M05001', '2024-02-05', '2024-02-11')),
  '^ERROR 42501: mapa_territorial_no_autorizado', 'una sesion anonima no consulta el detalle');
select matches(pg_temp.como('authenticated', '', pg_temp.sql_geojson(1)),
  '^ERROR 42501: mapa_territorial_no_autorizado', 'una sesion sin perfil tampoco');
select matches(pg_temp.como('anon', null, pg_temp.sql_geojson(1)), '^ERROR 42501', 'anon no ejecuta territorios_geojson');
select matches(pg_temp.como('anon', null, pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11')), '^ERROR 42501',
  'anon no ejecuta mapa_territorial_reportes');
select matches(pg_temp.como('anon', null, pg_temp.sql_detalle('M05001', '2024-02-05', '2024-02-11')), '^ERROR 42501',
  'anon no ejecuta detalle_territorial_reportes');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000003'),
                            pg_temp.sql_mapa(1, null, '2024-02-11', '2024-02-05', '{}')),
  '^ERROR 42501: mapa_territorial_no_autorizado', 'la autorizacion se comprueba antes que los argumentos');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            $$select format('%s', publicados) from public.supresion_k(array[1], 5)$$),
  '^ERROR 42501', 'ni un validador ejecuta supresion_k directamente');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            $$select count(*)::text from public.territorios$$),
  '^ERROR 42501', 'ni un validador lee territorios directamente: la lectura es la RPC');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            $$select count(*)::text from public.fuentes_geograficas$$),
  '^ERROR 42501', 'ni fuentes_geograficas');

-- MT-11: argumentos de territorios_geojson (como validador)
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'), pg_temp.sql_geojson(1, null, '99999')),
  '^ERROR P0002: ciudad_inexistente', 'una ciudad inexistente falla con P0002');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'), pg_temp.sql_geojson(0)),
  '^ERROR 22023: nivel_invalido', 'el nivel 0 no existe');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'), pg_temp.sql_geojson(4)),
  '^ERROR 22023: nivel_invalido', 'el nivel 4 no existe');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            $$select public.territorios_geojson('05001', null::smallint)::text$$),
  '^ERROR 22023: nivel_invalido', 'un nivel nulo se rechaza');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'), pg_temp.sql_geojson(3, 'M05001-C99')),
  '^ERROR P0002: territorio_inexistente', 'un padre inexistente falla con P0002');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'), pg_temp.sql_geojson(1, 'M05001')),
  '^ERROR 22023: padre_no_corresponde', 'el padre tiene que ser de un nivel anterior al pedido');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'), pg_temp.sql_geojson(2, pg_temp.id('hoja'))),
  '^ERROR 22023: padre_no_corresponde', 'un barrio no es padre de comunas');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'), pg_temp.sql_geojson(2, 'M98111')),
  '^ERROR 22023: padre_no_corresponde', 'un padre de otra ciudad no corresponde');

-- MT-26: argumentos de mapa_territorial_reportes
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_mapa(1, null, '2024-02-11', '2024-02-05')),
  '^ERROR 22023: rango_fechas_invalido', 'hasta anterior a desde es un rango invalido');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_mapa(1, null, '2024-01-01', '2025-01-02')),
  '^ERROR 22023: rango_fechas_invalido', 'mas de 366 dias entre desde y hasta es un rango invalido');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            $$select public.mapa_territorial_reportes('05001', null, '2024-02-11', 1::smallint)::text$$),
  '^ERROR 22023: rango_fechas_invalido', 'un desde nulo es un rango invalido');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_mapa(1, null, '2024-01-01', '2025-01-01')),
  '^\{', '366 dias entre desde y hasta es un rango valido');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', '{}')),
  '^ERROR 22023: origen_invalido', 'MT-51: ningun origen se rechaza');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            $$select public.mapa_territorial_reportes('05001', '2024-02-05', '2024-02-11', 1::smallint,
                                                                      null, null)::text$$),
  '^ERROR 22023: origen_invalido', 'MT-51: un conjunto de origenes nulo se rechaza');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', '{real,real}')),
  '^ERROR 22023: origen_invalido', 'MT-51: un origen repetido se rechaza');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', '{real,mixto}')),
  '^ERROR 22023: origen_invalido', 'MT-51: un origen ajeno se rechaza');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', '{real,NULL}')),
  '^ERROR 22023: origen_invalido', 'MT-51: un origen nulo dentro del conjunto se rechaza');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', null, null, '{C2}')),
  '^ERROR 22023: codigo_invalido', 'un codigo sin la forma X.NN se rechaza');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', null, null, '{c.02}')),
  '^ERROR 22023: codigo_invalido', 'un codigo en minusculas se rechaza');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_mapa(4, null, '2024-02-05', '2024-02-11')),
  '^ERROR 22023: nivel_invalido', 'el mapa no tiene nivel 4');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_mapa(3, 'M05001-C99', '2024-02-05', '2024-02-11')),
  '^ERROR P0002: territorio_inexistente', 'un padre inexistente falla con P0002');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            $$select public.mapa_territorial_reportes('99999', '2024-02-05', '2024-02-11', 1::smallint)::text$$),
  '^ERROR P0002: ciudad_inexistente', 'una ciudad inexistente falla con P0002');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_mapa(1, 'M05001', '2024-02-05', '2024-02-11')),
  '^ERROR 22023: padre_no_corresponde', 'el padre tiene que ser de un nivel anterior al pedido');

-- MT-26: argumentos de detalle_territorial_reportes
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_detalle('M05001-C99', '2024-02-05', '2024-02-11')),
  '^ERROR P0002: territorio_inexistente', 'el detalle de un territorio inexistente falla con P0002');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_detalle('M05001', '2024-02-11', '2024-02-05')),
  '^ERROR 22023: rango_fechas_invalido', 'el detalle rechaza un rango invertido');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_detalle('M05001', '2024-01-01', '2025-01-02')),
  '^ERROR 22023: rango_fechas_invalido', 'el detalle rechaza mas de 366 dias');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_detalle('M05001', '2024-02-05', '2024-02-11', '{}')),
  '^ERROR 22023: origen_invalido', 'el detalle rechaza un conjunto de origenes vacio');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_detalle('M05001', '2024-02-05', '2024-02-11', '{simulado,simulado}')),
  '^ERROR 22023: origen_invalido', 'el detalle rechaza un origen repetido');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            $$select public.detalle_territorial_reportes('M05001', '2024-02-05', '2024-02-11',
                                                                         p_codigos => '{X}')::text$$),
  '^ERROR 22023: codigo_invalido', 'el detalle rechaza un codigo invalido');

-- MT-26: limites de los filtros (los del contrato) y orden de las validaciones: rango, origen,
-- codigo, estado, tipo de vehiculo. Los limites cuentan los elementos recibidos.
create function pg_temp.codigos(p_n int) returns text
language sql immutable as $f$
  select array_agg(chr(65 + g / 100) || '.' || lpad((g % 100)::text, 2, '0') order by g)::text
    from generate_series(0, p_n - 1) as g
$f$;
create function pg_temp.estados(p_n int) returns text
language sql immutable as $f$ select array_fill('recibido'::public.estado_reporte, array[p_n])::text $f$;
create function pg_temp.vehiculos(p_n int) returns text
language sql immutable as $f$ select array_fill('carro'::public.tipo_vehiculo, array[p_n])::text $f$;
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', null, null, pg_temp.codigos(200))),
  '^\{', '200 codigos se aceptan');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', null, null, pg_temp.codigos(201))),
  '^ERROR 22023: codigo_invalido', '201 codigos se rechazan');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', null, pg_temp.estados(10))),
  '^\{', '10 estados se aceptan');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', null, pg_temp.estados(11))),
  '^ERROR 22023: estado_invalido', '11 estados se rechazan, aunque se repitan');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', null, null, null, pg_temp.vehiculos(7))),
  '^\{', '7 tipos de vehiculo se aceptan');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', null, null, null, pg_temp.vehiculos(8))),
  '^ERROR 22023: tipo_vehiculo_invalido', '8 tipos de vehiculo se rechazan');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', null, pg_temp.estados(11),
                                             pg_temp.codigos(201), pg_temp.vehiculos(8))),
  '^ERROR 22023: codigo_invalido', 'con codigos, estados y tipos fuera de limite responde primero por los codigos');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', null, pg_temp.estados(11),
                                             null, pg_temp.vehiculos(8))),
  '^ERROR 22023: estado_invalido', 'y con estados y tipos fuera de limite, por los estados');
select matches(pg_temp.como('authenticated', pg_temp.claims('11100000-0000-4000-8000-000000000002'),
                            format('select public.detalle_territorial_reportes(%L, %L::date, %L::date, p_tipos_vehiculo => %L::public.tipo_vehiculo[])::text',
                                   'M05001', '2024-02-05', '2024-02-11', pg_temp.vehiculos(8))),
  '^ERROR 22023: tipo_vehiculo_invalido', 'el detalle aplica los mismos limites');

-- =============================================================================
-- 7. Consultas del validador y del administrador
-- =============================================================================
do $$
declare
  v_val  constant text := '11100000-0000-4000-8000-000000000002';
  v_adm  constant text := '11100000-0000-4000-8000-000000000001';
  v_hoja text := pg_temp.id('hoja');
  v_pad  text := pg_temp.id('padre_hoja');
begin
  perform pg_temp.guardar('g1', v_val, pg_temp.sql_geojson(1));
  perform pg_temp.guardar('g1_admin', v_adm, pg_temp.sql_geojson(1));
  perform pg_temp.guardar('g2', v_val, pg_temp.sql_geojson(2));
  perform pg_temp.guardar('g2p', v_val, pg_temp.sql_geojson(2, 'M05001'));
  perform pg_temp.guardar('g3p', v_val, pg_temp.sql_geojson(3, v_pad));
  perform pg_temp.guardar('g3m', v_val, pg_temp.sql_geojson(3, 'M05001'));
  perform pg_temp.guardar('g3', v_val, pg_temp.sql_geojson(3));

  perform pg_temp.guardar('m1', v_val, pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11'));
  perform pg_temp.guardar('m1_admin', v_adm, pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11'));
  perform pg_temp.guardar('m1_explicito', v_val,
    $q$select public.mapa_territorial_reportes('05001', '2024-02-05', '2024-02-11', 1::smallint, null,
                                               '{real}', null, null, null)::text$q$);
  perform pg_temp.guardar('m2', v_val, pg_temp.sql_mapa(2, null, '2024-02-05', '2024-02-11'));
  perform pg_temp.guardar('m2p', v_val, pg_temp.sql_mapa(2, 'M05001', '2024-02-05', '2024-02-11'));
  perform pg_temp.guardar('m3p', v_val, pg_temp.sql_mapa(3, v_pad, '2024-02-05', '2024-02-11'));
  perform pg_temp.guardar('m3m', v_val, pg_temp.sql_mapa(3, 'M05001', '2024-02-05', '2024-02-11'));
  perform pg_temp.guardar('m3', v_val, pg_temp.sql_mapa(3, null, '2024-02-05', '2024-02-11'));
  perform pg_temp.guardar('m_barbosa', v_val, pg_temp.sql_mapa(2, 'M05079', '2024-02-05', '2024-02-11'));
  perform pg_temp.guardar('m1_sr', v_val, pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', '{sin_origen,real}'));
  perform pg_temp.guardar('m1_s', v_val, pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', '{simulado}'));
  perform pg_temp.guardar('m1_ss', v_val, pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', '{simulado,sin_origen}'));
  perform pg_temp.guardar('m1_todos', v_val, pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', '{sin_origen,simulado,real}'));
  perform pg_temp.guardar('m3p_s', v_val, pg_temp.sql_mapa(3, v_pad, '2024-02-05', '2024-02-11', '{simulado}'));
  perform pg_temp.guardar('m3p_todos', v_val, pg_temp.sql_mapa(3, v_pad, '2024-02-05', '2024-02-11', '{real,simulado,sin_origen}'));
  perform pg_temp.guardar('m1_aprob', v_val, pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', null, '{aprobado}'));
  perform pg_temp.guardar('m1_purg', v_val, pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', '{real,simulado,sin_origen}', '{purgado}'));
  perform pg_temp.guardar('m1_c02', v_val, pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', null, null, '{C.02}'));
  perform pg_temp.guardar('m1_sincl', v_val, pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', null, null, '{sin_clasificar}'));
  perform pg_temp.guardar('m1_c02sincl', v_val, pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', null, null, '{C.02,sin_clasificar}'));
  perform pg_temp.guardar('m1_carro', v_val, pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', null, null, null, '{carro}'));
  perform pg_temp.guardar('m1_moto_so', v_val, pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', '{sin_origen}', null, null, '{moto}'));
  perform pg_temp.guardar('mC_sr', v_val, pg_temp.sql_mapa(1, null, '2024-03-04', '2024-03-10', '{real,sin_origen}'));
  perform pg_temp.guardar('mC_r', v_val, pg_temp.sql_mapa(1, null, '2024-03-04', '2024-03-10'));

  perform pg_temp.guardar('d1', v_val, pg_temp.sql_detalle(v_hoja, '2024-02-05', '2024-02-11'));
  perform pg_temp.guardar('d1_admin', v_adm, pg_temp.sql_detalle(v_hoja, '2024-02-05', '2024-02-11'));
  perform pg_temp.guardar('d1_so', v_val, pg_temp.sql_detalle(v_hoja, '2024-02-05', '2024-02-11', '{sin_origen}'));
  perform pg_temp.guardar('d1_s', v_val, pg_temp.sql_detalle(v_hoja, '2024-02-05', '2024-02-11', '{simulado}'));
  perform pg_temp.guardar('d1_todos', v_val, pg_temp.sql_detalle(v_hoja, '2024-02-05', '2024-02-11', '{real,simulado,sin_origen}'));
  perform pg_temp.guardar('d1_2sem', v_val, pg_temp.sql_detalle(v_hoja, '2024-02-07', '2024-02-13', '{sin_origen}'));
  perform pg_temp.guardar('d_m05001', v_val, pg_temp.sql_detalle('M05001', '2024-02-05', '2024-02-11'));

  -- Jerarquia: con solo simulados Medellin tiene 3 (< k).
  perform pg_temp.guardar('m2_s', v_val, pg_temp.sql_mapa(2, null, '2024-02-05', '2024-02-11', '{simulado}'));
  perform pg_temp.guardar('m3m_s', v_val, pg_temp.sql_mapa(3, 'M05001', '2024-02-05', '2024-02-11', '{simulado}'));
  perform pg_temp.guardar('d_m05001_s', v_val, pg_temp.sql_detalle('M05001', '2024-02-05', '2024-02-11', '{simulado}'));
  perform pg_temp.guardar('d_comuna_s', v_val, pg_temp.sql_detalle(v_pad, '2024-02-05', '2024-02-11', '{simulado}'));
  perform pg_temp.guardar('d_bello_s', v_val, pg_temp.sql_detalle('M05088', '2024-02-05', '2024-02-11', '{simulado}'));
  -- Periodo anterior: la semana del 11 al 17 de marzo tiene por anterior la ventana C (3 sin origen).
  perform pg_temp.guardar('m_ant', v_val, pg_temp.sql_mapa(1, null, '2024-03-11', '2024-03-17', '{sin_origen}'));
end $$;

select is((select coalesce(string_agg(clave || ' => ' || left(valor, 160), ' | ' order by clave), '')
             from t111 where valor like 'ERROR %'), '',
  'todas las consultas validas del validador y del administrador responden');

-- =============================================================================
-- 8. territorios_geojson
-- =============================================================================
-- MT-10
select is((pg_temp.j('g1') ->> 'type') || ':' || (pg_temp.j('g1') ->> 'version') || ':' || pg_temp.claves(pg_temp.j('g1')),
  'FeatureCollection:1:features,meta,type,version', 'FeatureCollection version 1 con meta y features');
select is((pg_temp.j('g1') -> 'meta') - 'fuentes',
  '{"ciudad_id":"05001","nivel":1,"padre_id":null,"licencia_conjunto":"CC BY-SA 4.0"}'::jsonb,
  'meta: ciudad, nivel, padre y la licencia CC BY-SA 4.0 del conjunto derivado');
select is((select jsonb_agg(f order by f ->> 'codigo') from jsonb_array_elements(pg_temp.j('g1') -> 'meta' -> 'fuentes') as f),
  (select jsonb_agg(jsonb_build_object('codigo', codigo, 'entidad', entidad, 'conjunto', conjunto, 'url', url,
                                       'licencia', licencia, 'atribucion', atribucion,
                                       'consultado_en', to_char(consultado_en, 'YYYY-MM-DD')) order by codigo)
     from public.fuentes_geograficas),
  'meta.fuentes trae siempre las tres fuentes con su atribucion y fecha de consulta, sin la huella');
select is(pg_temp.ids('g1', 'features'),
  'M05001,M05079,M05088,M05129,M05212,M05266,M05308,M05360,M05380,M05631', 'nivel 1: los 10 municipios, por id');
select is((select count(*) filter (where pg_temp.claves(f) <> 'geometry,id,properties,type' or f ->> 'type' <> 'Feature'
                                          or f ->> 'id' is distinct from f -> 'properties' ->> 'id'
                                          or jsonb_typeof(f -> 'geometry') <> 'object')
                  || '/' || count(*)
             from jsonb_array_elements(pg_temp.j('g1') -> 'features') as f),
  '0/10', 'cada Feature lleva type, id (el del territorio), geometry y properties');
select is((select count(*) filter (where pg_temp.claves(f -> 'properties') <> 'area_km2,cp,id,nivel,nombre,padre_id,tiene_hijos,tipo')
                  || '/' || count(*)
             from jsonb_array_elements(pg_temp.j('g1') -> 'features') as f),
  '0/10', 'properties: id, nombre, tipo, nivel, padre_id, area_km2, cp y tiene_hijos, nada mas');
select is((select count(*) filter (where f -> 'properties' -> 'nombre' <> to_jsonb(t.nombre)
                                      or f -> 'properties' ->> 'tipo' <> t.tipo::text
                                      or (f -> 'properties' ->> 'nivel')::int <> t.nivel
                                      or f -> 'properties' -> 'padre_id' <> coalesce(to_jsonb(t.padre_id), 'null'::jsonb)
                                      or (f -> 'properties' ->> 'area_km2')::numeric <> t.area_km2
                                      or jsonb_array_length(f -> 'properties' -> 'cp') <> 2
                                      or abs((f -> 'properties' -> 'cp' ->> 0)::numeric - t.etiqueta_lon) > 0.00001
                                      or abs((f -> 'properties' -> 'cp' ->> 1)::numeric - t.etiqueta_lat) > 0.00001)
                  || '/' || count(*)
             from jsonb_array_elements(pg_temp.j('g1') -> 'features') as f
             join public.territorios t on t.id = f ->> 'id'),
  '0/10', 'properties reproduce el territorio: nombre, tipo, nivel, padre, area y cp = [etiqueta_lon, etiqueta_lat]');
select is((select string_agg(f ->> 'id', ',') from jsonb_array_elements(pg_temp.j('g1') -> 'features') as f
            where (f -> 'properties' ->> 'tiene_hijos')::boolean),
  'M05001', 'nivel 1: solo Medellin tiene hijos');
select is(pg_temp.j('g1_admin'), pg_temp.j('g1'), 'la administracion recibe las mismas geometrias');
select is((select count(*) || ':' || count(*) filter (where f -> 'properties' ->> 'padre_id' = 'M05001')
                  || ':' || count(*) filter (where (f -> 'properties' ->> 'tiene_hijos')::boolean)
             from jsonb_array_elements(pg_temp.j('g2') -> 'features') as f),
  '23:23:23', 'nivel 2 completo: 23 hijos de M05001, todos con hijos');
select is(pg_temp.j('g2p') -> 'features', pg_temp.j('g2') -> 'features',
  'nivel 2 con padre M05001 devuelve las mismas 23 features');
select is(coalesce(pg_temp.j('g2') -> 'meta' ->> 'padre_id', 'null') || ':' || (pg_temp.j('g2p') -> 'meta' ->> 'padre_id'),
  'null:M05001', 'meta.padre_id refleja el padre pedido');
select is(pg_temp.ids('g3p', 'features'),
  (select string_agg(id, ',' order by id) from public.territorios where padre_id = pg_temp.id('padre_hoja')),
  'nivel 3 con padre: sus hijos, por id');
select is((select count(*) filter (where (f -> 'properties' ->> 'tiene_hijos')::boolean or (f -> 'properties' ->> 'nivel')::int <> 3)
                  || '/' || count(*)
             from jsonb_array_elements(pg_temp.j('g3p') -> 'features') as f),
  '0/' || (select count(*) from public.territorios where padre_id = pg_temp.id('padre_hoja')),
  'los de nivel 3 no tienen hijos');
select is(jsonb_array_length(pg_temp.j('g3m') -> 'features') || ':' || (pg_temp.j('g3m') -> 'features' = pg_temp.j('g3') -> 'features')::text,
  '332:true', 'nivel 3 con padre M05001 (descendientes) y sin padre (nivel completo): los 332');
-- MT-85 (PostGIS real): tamano y geometrias
select case when pg_temp.postgis_real()
  then ok(octet_length((select valor from t111 where clave = 'g3')) <= 600 * 1024,
          'el nivel 3 completo pesa como mucho 600 KB')
  else skip('el tamano del nivel 3 depende de st_asgeojson real', 1) end;
select case when pg_temp.postgis_real()
  then is((select count(*) filter (where f -> 'geometry' ->> 'type' <> 'MultiPolygon') || '/' || count(*)
             from jsonb_array_elements(pg_temp.j('g1') -> 'features') as f),
          '0/10', 'cada geometria sale como MultiPolygon GeoJSON')
  else skip('la geometria GeoJSON exige st_asgeojson real', 1) end;

-- =============================================================================
-- 9. mapa_territorial_reportes
-- =============================================================================
-- MT-20, MT-24
select is((pg_temp.j('m1') ->> 'version') || ':' || pg_temp.claves(pg_temp.j('m1')), '1:meta,territorios,version',
  'version 1 con meta y territorios');
select is(pg_temp.claves(pg_temp.j('m1') -> 'meta'),
  'alcance_id,anterior_desde,anterior_hasta,ciudad_id,desde,filtros,hasta,k_minimo,nivel,origenes,padre_id,por_origen,'
  'reportes_alcance,reportes_alcance_anterior,reportes_dentro,reportes_filtrados,reportes_filtrados_anterior,'
  'reportes_fuera,territorios_con_reportes,territorios_suprimidos,territorios_total',
  'meta trae exactamente las claves del contrato');
-- MT-22, MT-40
select is(pg_temp.sub(pg_temp.j('m1') -> 'meta', array['ciudad_id', 'nivel', 'padre_id', 'alcance_id', 'desde', 'hasta',
                                                       'anterior_desde', 'anterior_hasta', 'k_minimo', 'filtros']),
  '{"ciudad_id":"05001","nivel":1,"padre_id":null,"alcance_id":null,"desde":"2024-02-05","hasta":"2024-02-11",
    "anterior_desde":"2024-01-29","anterior_hasta":"2024-02-04","k_minimo":5,
    "filtros":{"estados":null,"codigos":null,"tipos_vehiculo":null}}'::jsonb,
  'periodo anterior de los mismos 7 dias, k = greatest(5, 2) y filtros nulos');
-- MT-50, MT-51
select is(pg_temp.sub(pg_temp.j('m1') -> 'meta', array['origenes', 'por_origen']),
  '{"origenes":["real"],"por_origen":{"real":{"n":10,"suprimido":false},"simulado":null,"sin_origen":null}}'::jsonb,
  'por defecto solo reales: por_origen publica real y deja en null los no seleccionados');
-- MT-21, MT-24
select is(pg_temp.sub(pg_temp.j('m1') -> 'meta', array['reportes_filtrados', 'reportes_dentro', 'reportes_fuera',
                                                       'reportes_alcance', 'reportes_filtrados_anterior',
                                                       'reportes_alcance_anterior', 'territorios_total',
                                                       'territorios_con_reportes', 'territorios_suprimidos']),
  '{"reportes_filtrados":{"n":10,"suprimido":false},"reportes_dentro":{"n":10,"suprimido":false},
    "reportes_fuera":{"n":0,"suprimido":false},"reportes_alcance":{"n":10,"suprimido":false},
    "reportes_filtrados_anterior":{"n":0,"suprimido":false},"reportes_alcance_anterior":{"n":0,"suprimido":false},
    "territorios_total":10,"territorios_con_reportes":1,"territorios_suprimidos":0}'::jsonb,
  'los 10 reales caen dentro del area mapeada; sin simulados, sin los que no tienen score y sin el purgado');
select is(pg_temp.ids('m1', 'territorios'),
  'M05001,M05079,M05088,M05129,M05212,M05266,M05308,M05360,M05380,M05631', 'una fila por municipio, incluidos los de 0, por id');
select is((select count(*) filter (where pg_temp.claves(e) <> 'codigo_principal,densidad_km2,id,n,n_anterior,'
                                         'participacion_principal,suprimido,suprimido_anterior,tasa_aprobacion,'
                                         'tasa_descarte,variacion') || '/' || count(*)
             from jsonb_array_elements(pg_temp.j('m1') -> 'territorios') as e),
  '0/10', 'cada fila trae exactamente las claves del contrato');
-- MT-25
select is(pg_temp.fila('m1', 'M05001') - 'densidad_km2',
  '{"id":"M05001","n":10,"suprimido":false,"n_anterior":0,"suprimido_anterior":false,"variacion":null,
    "tasa_aprobacion":0.5,"tasa_descarte":0,"codigo_principal":"C.02","participacion_principal":0.5}'::jsonb,
  'Medellin: 10 reales, 5 aprobados y 5 rechazados, C.02 principal; sin variacion porque el anterior es 0');
select ok(abs((pg_temp.fila('m1', 'M05001') ->> 'densidad_km2')::numeric
              - round(10 / (select area_km2 from public.territorios where id = 'M05001'), 4)) < 0.0001,
  'densidad_km2 = n / area_km2 con 4 decimales');
select is(pg_temp.fila('m1', 'M05079'),
  '{"id":"M05079","n":0,"suprimido":false,"n_anterior":0,"suprimido_anterior":false,"densidad_km2":0,"variacion":null,
    "tasa_aprobacion":null,"tasa_descarte":null,"codigo_principal":null,"participacion_principal":null}'::jsonb,
  'un municipio sin reportes publica 0 y deja nulas las derivadas sin denominador');
select is(pg_temp.j('m1_admin'), pg_temp.j('m1'), 'la administracion recibe el mismo agregado');
-- MT-23
select is(pg_temp.j('m1_explicito'), pg_temp.j('m1'), 'origenes {real} y filtros nulos explicitos equivalen a los defaults');
select is((pg_temp.j('m2') -> 'meta' ->> 'alcance_id') || ':' || jsonb_array_length(pg_temp.j('m2') -> 'territorios')
          || ':' || pg_temp.con_reportes('m2') || ':' || (pg_temp.j('m2') -> 'meta' -> 'reportes_alcance')::text,
  'M05001:23:' || pg_temp.id('padre_hoja') || ':10:{"n": 10, "suprimido": false}',
  'nivel 2 sin padre: alcance M05001, 23 filas y los 10 reportes en la comuna de la hoja 1');
select is(pg_temp.j('m2p') -> 'territorios', pg_temp.j('m2') -> 'territorios',
  'nivel 2 con padre M05001 devuelve las mismas filas');
select is(pg_temp.ids('m3p', 'territorios'),
  (select string_agg(id, ',' order by id) from public.territorios where padre_id = pg_temp.id('padre_hoja')),
  'nivel 3 con padre: una fila por hijo, incluidos los de 0, por id');
select is(pg_temp.con_reportes('m3p') || ':' || (pg_temp.j('m3p') -> 'meta' -> 'reportes_alcance')::text,
  pg_temp.id('hoja') || ':10:{"n": 10, "suprimido": false}',
  'la hoja 1 suma sus 10 reportes y reportes_alcance es la cifra del padre en su grupo');
select is(jsonb_array_length(pg_temp.j('m3m') -> 'territorios') || ':' || pg_temp.con_reportes('m3m'),
  '332:' || pg_temp.id('hoja') || ':10', 'nivel 3 bajo M05001: 332 filas y una sola con reportes');
select is(pg_temp.j('m3') -> 'territorios', pg_temp.j('m3m') -> 'territorios',
  'nivel 3 sin padre devuelve las mismas 332 filas');
select is(jsonb_array_length(pg_temp.j('m_barbosa') -> 'territorios') || ':' || (pg_temp.j('m_barbosa') -> 'meta' ->> 'territorios_total'),
  '0:0', 'un municipio vecino no tiene nivel 2: el alcance queda vacio');

-- MT-50, MT-51, MT-44: origenes
select is(pg_temp.sub(pg_temp.j('m1_sr') -> 'meta', array['origenes', 'por_origen', 'reportes_alcance']),
  '{"origenes":["real","sin_origen"],
    "por_origen":{"real":{"n":10,"suprimido":false},"simulado":null,"sin_origen":{"n":7,"suprimido":false}},
    "reportes_alcance":{"n":17,"suprimido":false}}'::jsonb,
  '{sin_origen,real}: origenes en orden canonico, simulado null y la corrida real pendiente no da origen');
select is((select sum((v ->> 'n')::int) from jsonb_each(pg_temp.j('m1_sr') -> 'meta' -> 'por_origen') as x(k, v)
            where jsonb_typeof(v) = 'object')::int,
  (pg_temp.j('m1_sr') -> 'meta' -> 'reportes_alcance' ->> 'n')::int,
  'los origenes seleccionados reparten exactamente reportes_alcance');
select is(pg_temp.fila('m1_sr', 'M05001') - 'densidad_km2',
  '{"id":"M05001","n":17,"suprimido":false,"n_anterior":5,"suprimido_anterior":false,"variacion":2.4,
    "tasa_aprobacion":0.5,"tasa_descarte":0,"codigo_principal":"C.02","participacion_principal":0.2941}'::jsonb,
  'con reales y sin origen: variacion (17-5)/5 y participacion de C.02 5/17');
select is(pg_temp.sub(pg_temp.j('m1_sr') -> 'meta', array['reportes_filtrados_anterior', 'reportes_alcance_anterior']),
  '{"reportes_filtrados_anterior":{"n":5,"suprimido":false},"reportes_alcance_anterior":{"n":5,"suprimido":false}}'::jsonb,
  'MT-22: el periodo anterior cuenta los 5 reportes del 1 de febrero');
select is(pg_temp.fila('m1_s', 'M05001'),
  '{"id":"M05001","n":null,"suprimido":true,"n_anterior":0,"suprimido_anterior":false,"densidad_km2":null,
    "variacion":null,"tasa_aprobacion":null,"tasa_descarte":null,"codigo_principal":null,
    "participacion_principal":null}'::jsonb,
  'MT-41: 3 simulados < k: la cuenta y todas sus derivadas se suprimen');
select is(pg_temp.sub(pg_temp.j('m1_s') -> 'meta', array['reportes_dentro', 'reportes_fuera', 'reportes_filtrados',
                                                         'reportes_alcance', 'territorios_suprimidos']),
  '{"reportes_dentro":{"n":null,"suprimido":true},"reportes_fuera":{"n":0,"suprimido":false},
    "reportes_filtrados":{"n":null,"suprimido":true},"reportes_alcance":{"n":null,"suprimido":true},
    "territorios_suprimidos":1}'::jsonb,
  'MT-44: un municipio suprimido oculta reportes_dentro, el alcance del nivel 1 y reportes_filtrados');
select is(pg_temp.j('m1_s') -> 'meta' -> 'por_origen',
  '{"real":null,"simulado":{"n":null,"suprimido":true},"sin_origen":null}'::jsonb,
  'con el total suprimido, el unico origen seleccionado tambien');
select is(pg_temp.sub(pg_temp.j('m1_ss') -> 'meta', array['por_origen', 'reportes_alcance']),
  '{"por_origen":{"real":null,"simulado":{"n":null,"suprimido":true},"sin_origen":{"n":null,"suprimido":true}},
    "reportes_alcance":{"n":10,"suprimido":false}}'::jsonb,
  'MT-42: [3,7] -> la primaria oculta simulado y la complementaria sin_origen; el total 10 se publica');
select is(pg_temp.j('m1_todos') -> 'meta' -> 'origenes', '["real","simulado","sin_origen"]'::jsonb,
  'MT-51: los tres origenes pedidos en otro orden salen en orden canonico');
select is(pg_temp.sub(pg_temp.j('m1_todos') -> 'meta', array['por_origen', 'reportes_alcance']),
  '{"por_origen":{"real":{"n":null,"suprimido":true},"simulado":{"n":null,"suprimido":true},
                  "sin_origen":{"n":7,"suprimido":false}},
    "reportes_alcance":{"n":20,"suprimido":false}}'::jsonb,
  'MT-42: [10,3,7] -> la primaria oculta simulado y la complementaria real, el primero por orden, no el menor');
select is(pg_temp.fila('m1_todos', 'M05001') - 'densidad_km2',
  '{"id":"M05001","n":20,"suprimido":false,"n_anterior":5,"suprimido_anterior":false,"variacion":3.0,
    "tasa_aprobacion":0.5,"tasa_descarte":0,"codigo_principal":"C.02","participacion_principal":0.25}'::jsonb,
  'con los tres origenes: en_revision (3) y recibido (el primero por orden) se ocultan; aprobados y rechazados siguen publicados');
-- MT-44 (ventana C): con el total suprimido, un origen seleccionado en 0 tampoco se publica
select is(pg_temp.sub(pg_temp.j('mC_sr') -> 'meta', array['por_origen', 'reportes_dentro', 'reportes_filtrados', 'reportes_alcance']),
  '{"por_origen":{"real":{"n":null,"suprimido":true},"simulado":null,"sin_origen":{"n":null,"suprimido":true}},
    "reportes_dentro":{"n":null,"suprimido":true},"reportes_filtrados":{"n":null,"suprimido":true},
    "reportes_alcance":{"n":null,"suprimido":true}}'::jsonb,
  '3 sin origen y 0 reales: con el total suprimido, el 0 de real tambien se suprime (su resta lo revelaria)');
select is(pg_temp.sub(pg_temp.j('mC_r') -> 'meta', array['por_origen', 'reportes_alcance']),
  '{"por_origen":{"real":{"n":0,"suprimido":false},"simulado":null,"sin_origen":null},
    "reportes_alcance":{"n":0,"suprimido":false}}'::jsonb,
  'la misma semana solo con reales publica el 0');

-- MT-23: filtros
select is((pg_temp.fila('m1_aprob', 'M05001') ->> 'n') || ':' || (pg_temp.j('m1_aprob') -> 'meta' -> 'filtros')::text,
  '5:{"codigos": null, "estados": ["aprobado"], "tipos_vehiculo": null}', 'filtra por estado y lo refleja en meta.filtros');
select is((pg_temp.fila('m1_purg', 'M05001') ->> 'n') || ':' || (pg_temp.j('m1_purg') -> 'meta' -> 'reportes_dentro')::text,
  '0:{"n": 0, "suprimido": false}', 'un purgado nunca cuenta, ni filtrando por purgado');
select is((pg_temp.fila('m1_c02', 'M05001') ->> 'n') || ':' || (pg_temp.j('m1_c02') -> 'meta' -> 'filtros' -> 'codigos')::text,
  '5:["C.02"]', 'filtra por el codigo de la clasificacion vigente');
select is(pg_temp.fila('m1_sincl', 'M05001') ->> 'n', '5', 'sin_clasificar son los reportes sin clasificacion vigente');
select is(pg_temp.fila('m1_c02sincl', 'M05001') ->> 'n', '10', 'un codigo y sin_clasificar se suman');
select is((pg_temp.fila('m1_carro', 'M05001') ->> 'n') || ':' || (pg_temp.j('m1_carro') -> 'meta' -> 'filtros' -> 'tipos_vehiculo')::text,
  '10:["carro"]', 'filtra por el tipo de vehiculo declarado');
select is(pg_temp.fila('m1_moto_so', 'M05001') ->> 'n', '7',
  'los dias son de Bogota: cuenta el de las 23:30 del domingo 11 y no el de las 00:30 del lunes 12');

-- MT-43: el detalle coincide con el agregado
select is((pg_temp.fila('m3p', pg_temp.id('hoja')) ->> 'n') || ':' || (pg_temp.j('d1') ->> 'n'), '10:10',
  'la cuenta de la hoja 1 es la misma en el agregado y en el detalle');
select is((pg_temp.fila('m3p_s', pg_temp.id('hoja')) ->> 'suprimido') || ':' || (pg_temp.j('d1_s') ->> 'suprimido'), 'true:true',
  'la hoja 1, suprimida porque lo esta su municipio, lo esta tambien en el detalle');
select is(pg_temp.j('d1_todos') -> 'por_origen', pg_temp.j('m3p_todos') -> 'meta' -> 'por_origen',
  'el reparto por origen del detalle coincide con el del agregado del mismo alcance');

-- =============================================================================
-- 10. detalle_territorial_reportes
-- =============================================================================
-- MT-30
select is(pg_temp.claves(pg_temp.j('d1')),
  'ciudad_n,ciudad_por_codigo,mediana_horas_decision,meta,n,por_codigo,por_dia_franja,por_estado,por_origen,'
  'por_tipo_vehiculo,serie_semanal,suprimido,territorio,version',
  'el detalle publicado trae exactamente las claves del contrato');
select is(pg_temp.j('d1') -> 'territorio',
  (select jsonb_build_object('id', id, 'nombre', nombre, 'tipo', tipo, 'nivel', nivel, 'padre_id', padre_id, 'area_km2', area_km2)
     from public.territorios where id = pg_temp.id('hoja')),
  'territorio: id, nombre, tipo, nivel, padre y area');
select is(pg_temp.sub(pg_temp.j('d1'), array['version', 'suprimido', 'n', 'meta']),
  '{"version":1,"suprimido":false,"n":10,
    "meta":{"desde":"2024-02-05","hasta":"2024-02-11","origenes":["real"],"k_minimo":5,
            "filtros":{"estados":null,"codigos":null,"tipos_vehiculo":null}}}'::jsonb,
  'version 1, no suprimido, 10 reportes y meta con periodo, origenes, k y filtros');
select is(pg_temp.j('d1') -> 'por_origen',
  '{"real":{"n":10,"suprimido":false},"simulado":null,"sin_origen":null}'::jsonb, 'por_origen del detalle');
select is(pg_temp.celdas('d1', 'por_codigo'), 'C.02:5,C.03:0,C.14:0,C.24:0,B.03:0,otros:0,sin_clasificar:5',
  'por_codigo: 7 claves en orden fijo');
select is(pg_temp.celdas('d1', 'por_estado'),
  'recibido:0,en_analisis:0,error_analisis:0,descartado:0,en_revision:0,aprobado:5,rechazado:5,devuelto:0,duplicado:0',
  'por_estado: los 9 estados del enum sin purgado, en su orden');
select is(pg_temp.celdas('d1', 'por_tipo_vehiculo'), 'carro:10,moto:0,taxi:0,bus:0,camion:0,bicicleta:0,otro:0,no_declarado:0',
  'por_tipo_vehiculo: 8 claves, no_declarado al final');
select is((select string_agg((e ->> 'dia') || '.' || (e ->> 'franja'), ',' order by o)
             from jsonb_array_elements(pg_temp.j('d1') -> 'por_dia_franja') with ordinality as x(e, o)),
  (select string_agg(d || '.' || f, ',' order by d, f) from generate_series(1, 7) as d cross join generate_series(0, 3) as f),
  'por_dia_franja: 28 celdas, dia ISO 1-7 por franja 0-3');
select is((select coalesce(string_agg((e ->> 'dia') || '.' || (e ->> 'franja') || ':' || coalesce(e ->> 'n', 's'), ',' order by o), '')
             from jsonb_array_elements(pg_temp.j('d1') -> 'por_dia_franja') with ordinality as x(e, o)
            where coalesce((e ->> 'n')::int, -1) <> 0),
  '1.1:10', 'PD-5: los 10 del lunes a las 10:00 de Bogota caen en la franja 06-12 del dia 1');
select is(pg_temp.j('d1') -> 'serie_semanal', '[{"semana":"2024-02-05","n":10,"suprimido":false}]'::jsonb,
  'serie_semanal: la semana que empieza el lunes 5');
select is(pg_temp.sub(pg_temp.j('d1'), array['ciudad_n', 'ciudad_por_codigo']),
  jsonb_build_object('ciudad_n', '{"n":10,"suprimido":false}'::jsonb, 'ciudad_por_codigo', pg_temp.j('d1') -> 'por_codigo'),
  'ciudad_n y ciudad_por_codigo cuentan los reportes dentro del area mapeada');
-- MT-32
select ok(abs((pg_temp.j('d1') ->> 'mediana_horas_decision')::numeric
              - round((extract(epoch from now() - timestamptz '2024-02-05 10:00:00-05') / 3600)::numeric, 1)) <= 0.1,
  'mediana_horas_decision: horas entre la recepcion y la decision final de los 10 decididos');
select is(pg_temp.j('d1_admin') ->> 'n', '10', 'la administracion consulta el detalle');
-- sin origen
select is((select count(*) filter (where (e ->> 'suprimido')::boolean and e -> 'n' = 'null'::jsonb) || '/' || count(*)
             from jsonb_array_elements(pg_temp.j('d1_so') -> 'por_dia_franja') as e),
  '28/28',
  'MT-42: 6 el miercoles y 1 el domingo no se pueden proteger (las ocultas suman 7 < 2k): las 28 celdas, ceros incluidos, se ocultan');
select is(pg_temp.celdas('d1_so', 'por_estado') || '|' || pg_temp.celdas('d1_so', 'por_tipo_vehiculo'),
  'recibido:7,en_analisis:0,error_analisis:0,descartado:0,en_revision:0,aprobado:0,rechazado:0,devuelto:0,duplicado:0'
  '|carro:0,moto:7,taxi:0,bus:0,camion:0,bicicleta:0,otro:0,no_declarado:0',
  'sin origen: 7 recibidos en moto');
select is(coalesce(pg_temp.j('d1_so') ->> 'mediana_horas_decision', 'null'), 'null',
  'MT-32: sin k decididos la mediana es nula');
-- MT-31
select is(pg_temp.claves(pg_temp.j('d1_s')) || '|' || (pg_temp.j('d1_s') ->> 'suprimido') || '|'
          || (pg_temp.j('d1_s') -> 'meta' -> 'origenes')::text || '|' || (pg_temp.j('d1_s') -> 'territorio' = pg_temp.j('d1') -> 'territorio')::text,
  'meta,suprimido,territorio,version|true|["simulado"]|true',
  'un territorio suprimido en su grupo solo devuelve version, territorio, suprimido y meta');
select is(pg_temp.celdas('d1_todos', 'por_estado'),
  'recibido:s,en_analisis:0,error_analisis:0,descartado:0,en_revision:s,aprobado:5,rechazado:5,devuelto:0,duplicado:0',
  'MT-42: en_revision (3) se oculta y la complementaria oculta recibido, el primero por orden');
select is(pg_temp.celdas('d1_todos', 'por_tipo_vehiculo'),
  'carro:s,moto:7,taxi:0,bus:0,camion:0,bicicleta:0,otro:0,no_declarado:s',
  'MT-42: no_declarado (3) se oculta y la complementaria oculta carro, el primero por orden');
select is((pg_temp.j('d1_2sem') ->> 'n') || '|' || (pg_temp.j('d1_2sem') -> 'serie_semanal')::text,
  '8|[{"n": null, "semana": "2024-02-05", "suprimido": true}, {"n": null, "semana": "2024-02-12", "suprimido": true}]',
  'serie_semanal: las dos semanas que tocan el rango; el 1 del lunes 12 y el 7 (ocultas 8 < 2k) se ocultan');
select is((pg_temp.j('d_m05001') ->> 'n') || ':' || (pg_temp.j('d_m05001') -> 'territorio' ->> 'nivel')
          || ':' || coalesce(pg_temp.j('d_m05001') -> 'territorio' ->> 'padre_id', 'null'),
  '10:1:null', 'el detalle de un municipio suma todas sus hojas');

-- MT-44 (jerarquia): un territorio se publica solo si lo estan sus ancestros. Con solo simulados
-- Medellin tiene 3: se ocultan todas sus comunas y barrios, tambien los de 0, y sus detalles.
select is((select count(*) filter (where (e ->> 'suprimido')::boolean) || '/' || count(*)
             from jsonb_array_elements(pg_temp.j('m2_s') -> 'territorios') as e)
          || ':' || (pg_temp.j('m2_s') -> 'meta' -> 'reportes_alcance' ->> 'suprimido')
          || ':' || (pg_temp.j('m2_s') -> 'meta' -> 'reportes_dentro' ->> 'suprimido'),
  '23/23:true:true', 'nivel 2 con Medellin suprimido: las 23 filas, el alcance y reportes_dentro se ocultan');
select is((select count(*) filter (where (e ->> 'suprimido')::boolean) || '/' || count(*)
             from jsonb_array_elements(pg_temp.j('m3m_s') -> 'territorios') as e),
  '332/332', 'nivel 3 bajo Medellin suprimido: los 332 se ocultan, ceros incluidos');
select is((pg_temp.j('d_m05001_s') ->> 'suprimido') || ':' || (pg_temp.j('d_comuna_s') ->> 'suprimido')
          || ':' || (pg_temp.j('d1_s') ->> 'suprimido') || ':' || (pg_temp.j('d_comuna_s') ? 'n')::text,
  'true:true:true:false', 'el detalle de Medellin, de la comuna y del barrio sale suprimido y sin cifras');
select is((pg_temp.j('d_bello_s') ->> 'suprimido') || '|' || (pg_temp.j('d_bello_s') ->> 'n') || '|'
          || (pg_temp.j('d_bello_s') -> 'ciudad_n')::text || '|'
          || (select count(*) filter (where (e ->> 'suprimido')::boolean) || '/' || count(*)
                from jsonb_array_elements(pg_temp.j('d_bello_s') -> 'ciudad_por_codigo') as e),
  'false|0|{"n": null, "suprimido": true}|7/7',
  'un municipio publicado (Bello, 0) muestra su detalle, pero ciudad_n y ciudad_por_codigo se ocultan si lo esta reportes_dentro');
-- MT-22 y MT-44 en el periodo anterior: la semana del 11 de marzo tiene por anterior la ventana C
select is((pg_temp.fila('m_ant', 'M05001') ->> 'suprimido_anterior') || ':'
          || (pg_temp.j('m_ant') -> 'meta' -> 'reportes_filtrados_anterior' ->> 'suprimido') || ':'
          || (pg_temp.j('m_ant') -> 'meta' -> 'reportes_alcance_anterior' ->> 'suprimido') || ':'
          || (pg_temp.j('m_ant') -> 'meta' -> 'reportes_dentro')::text,
  'true:true:true:{"n": 0, "suprimido": false}',
  'el periodo anterior aplica la misma regla: Medellin con 3 oculta su n_anterior y los totales anteriores');

-- Regresion E5 (T-AUD-01): 20 carro, 1 moto y 1 bus en un barrio. La primaria oculta moto y bus
-- (suman 2 < 2k) y la complementaria el carro: n - publicadas = 22 se reparte en tres ocultas.
do $$
declare v_hoja text := pg_temp.id('hoja');
begin
  perform pg_temp.reporte_en(('11100000-0000-4000-8000-000000a1' || lpad(g::text, 4, '0'))::uuid, v_hoja,
                             timestamptz '2024-07-02 10:00:00-05', 'carro') from generate_series(1, 20) as g;
  perform pg_temp.reporte_en('11100000-0000-4000-8000-000000a10021', v_hoja, timestamptz '2024-07-02 10:00:00-05', 'moto');
  perform pg_temp.reporte_en('11100000-0000-4000-8000-000000a10022', v_hoja, timestamptz '2024-07-02 10:00:00-05', 'bus');
  perform pg_temp.guardar('d_e5', '11100000-0000-4000-8000-000000000002',
                          pg_temp.sql_detalle(v_hoja, '2024-07-01', '2024-07-07', '{sin_origen}'));
end $$;
select is((pg_temp.j('d_e5') ->> 'n') || '|' || pg_temp.celdas('d_e5', 'por_tipo_vehiculo'),
  '22|carro:s,moto:s,taxi:0,bus:s,camion:0,bicicleta:0,otro:0,no_declarado:0',
  'E5: con n = 22 publicado, moto y bus no se despejan: la complementaria oculta tambien el carro');

-- MT-90: ninguna salida lleva datos de un reporte individual
select is((select coalesce(string_agg(clave, ','), '') from t111
            where clave !~ '^g' and valor ~ '11100000-|"(autor_id|ubicacion|placa|latitud|longitud|reporte_id)"'),
  '', 'ni el agregado ni el detalle llevan identificadores, autores, placas ni coordenadas de reportes');

-- =============================================================================
-- 11. PostGIS real: geometrias y asignacion de puntos conocidos
-- =============================================================================
-- hoja_de(reporte): asignacion independiente, la primera hoja por id que cubre el punto.
create function pg_temp.hoja_de(p_reporte uuid) returns text
language plpgsql as $f$
declare v text;
begin
  execute $q$select t.id from public.territorios t, public.reportes r
               where r.id = $1 and t.ciudad_id = '05001'
                 and not exists (select 1 from public.territorios h where h.padre_id = t.id)
                 and extensions.st_covers(t.geom, r.ubicacion::extensions.geometry)
               order by t.id limit 1$q$ into v using p_reporte;
  return v;
end $f$;
create function pg_temp.hojas_que_cubren(p_reporte uuid) returns integer
language plpgsql as $f$
declare v integer;
begin
  execute $q$select count(*)::int from public.territorios t, public.reportes r
               where r.id = $1 and t.ciudad_id = '05001'
                 and not exists (select 1 from public.territorios h where h.padre_id = t.id)
                 and extensions.st_covers(t.geom, r.ubicacion::extensions.geometry)$q$ into v using p_reporte;
  return v;
end $f$;
-- Ventana B1 (1-7 abr 2024): 5 en la etiqueta del primer barrio (por id) de otra comuna y 5 en
-- la de Envigado. Ventana B2 (8-14 abr): 5 en un vertice compartido por dos barrios hermanos.
-- Ventana B3 (15-21 abr): 8 en la etiqueta de la hoja 1 y 3 en Rionegro, fuera del Valle.
do $$
declare
  v_b   text;
  v_par record;
  v_x   double precision;
  v_y   double precision;
begin
  if not pg_temp.postgis_real() then
    return;
  end if;
  select t.id into v_b from public.territorios t
   where t.ciudad_id = '05001' and t.nivel = 3 and t.padre_id <> pg_temp.id('padre_hoja')
   order by t.id limit 1;
  perform pg_temp.reporte_en(('11100000-0000-4000-8000-0000000f01' || lpad(g::text, 2, '0'))::uuid, v_b,
                             timestamptz '2024-04-02 12:00:00-05') from generate_series(1, 5) as g;
  perform pg_temp.reporte_en(('11100000-0000-4000-8000-0000000f02' || lpad(g::text, 2, '0'))::uuid, 'M05266',
                             timestamptz '2024-04-03 12:00:00-05') from generate_series(1, 5) as g;
  for v_par in
    select a.id as a_id, b.id as b_id
      from public.territorios a join public.territorios b on b.padre_id = a.padre_id and b.id > a.id
     where a.ciudad_id = '05001' and a.nivel = 3
     order by a.id, b.id
  loop
    execute $q$select extensions.st_x(d.geom), extensions.st_y(d.geom)
                 from public.territorios a
                 join public.territorios b on b.id = $2
                cross join lateral extensions.st_dumppoints(a.geom) as d
                where a.id = $1 and extensions.st_intersects(a.geom, b.geom)
                  and extensions.st_covers(b.geom, d.geom)
                order by d.path limit 1$q$ into v_x, v_y using v_par.a_id, v_par.b_id;
    exit when v_x is not null;
  end loop;
  if v_x is not null then
    perform pg_temp.reporte(('11100000-0000-4000-8000-0000000f03' || lpad(g::text, 2, '0'))::uuid, v_x, v_y,
                            timestamptz '2024-04-09 12:00:00-05') from generate_series(1, 5) as g;
  end if;
  perform pg_temp.reporte_en(('11100000-0000-4000-8000-0000000f04' || lpad(g::text, 2, '0'))::uuid, pg_temp.id('hoja'),
                             timestamptz '2024-04-16 12:00:00-05') from generate_series(1, 8) as g;
  perform pg_temp.reporte(('11100000-0000-4000-8000-0000000f05' || lpad(g::text, 2, '0'))::uuid, -75.3747, 6.1553,
                          timestamptz '2024-04-17 12:00:00-05') from generate_series(1, 3) as g;

  insert into t111_id (clave, id) values
    ('b1_hoja', pg_temp.hoja_de('11100000-0000-4000-8000-0000000f0101')),
    ('b2_hoja', pg_temp.hoja_de('11100000-0000-4000-8000-0000000f0301'));
  insert into t111_id (clave, id)
  select 'b1_padre', padre_id from public.territorios where id = pg_temp.id('b1_hoja');
  insert into t111_id (clave, id)
  select 'b2_padre', padre_id from public.territorios where id = pg_temp.id('b2_hoja');
  insert into t111 (clave, valor) values
    ('esp_b1_n1', (select string_agg(m || ':' || c, ',' order by m)
                     from (select left(pg_temp.hoja_de(r.id), 6) as m, count(*) as c
                             from public.reportes r
                            where r.id::text like '11100000-0000-4000-8000-0000000f01%'
                               or r.id::text like '11100000-0000-4000-8000-0000000f02%'
                            group by 1) s)),
    ('esp_b2_cubren', coalesce(pg_temp.hojas_que_cubren('11100000-0000-4000-8000-0000000f0301'), 0)::text),
    ('esp_rionegro', pg_temp.hojas_que_cubren('11100000-0000-4000-8000-0000000f0501')::text);

  perform pg_temp.guardar('rb1_n1', '11100000-0000-4000-8000-000000000002',
                          pg_temp.sql_mapa(1, null, '2024-04-01', '2024-04-07', '{sin_origen}'));
  perform pg_temp.guardar('rb1_n3', '11100000-0000-4000-8000-000000000002',
                          pg_temp.sql_mapa(3, pg_temp.id('b1_padre'), '2024-04-01', '2024-04-07', '{sin_origen}'));
  perform pg_temp.guardar('rb2_n1', '11100000-0000-4000-8000-000000000002',
                          pg_temp.sql_mapa(1, null, '2024-04-08', '2024-04-14', '{sin_origen}'));
  perform pg_temp.guardar('rb2_n3', '11100000-0000-4000-8000-000000000002',
                          pg_temp.sql_mapa(3, pg_temp.id('b2_padre'), '2024-04-08', '2024-04-14', '{sin_origen}'));
  perform pg_temp.guardar('rb3_n1', '11100000-0000-4000-8000-000000000002',
                          pg_temp.sql_mapa(1, null, '2024-04-15', '2024-04-21', '{real,sin_origen}'));
end $$;

-- MT-02, MT-04
select case when pg_temp.postgis_real()
  then is(pg_temp.q($q$select coalesce(string_agg(id, ',' order by id), 'ninguno') from public.territorios
                        where not extensions.st_isvalid(geom)$q$), 'ninguno', 'las 365 geometrias son validas')
  else skip('st_isvalid exige PostGIS real', 1) end;
select case when pg_temp.postgis_real()
  then is(pg_temp.q($q$select coalesce(string_agg(t.id, ',' order by t.id), 'ninguno') from public.territorios t
                        where t.ciudad_id = '05001'
                          and not extensions.st_covers(t.geom, extensions.st_setsrid(extensions.st_makepoint(
                                t.etiqueta_lon::double precision, t.etiqueta_lat::double precision), 4326))$q$),
          'ninguno', 'la etiqueta de cada territorio esta dentro de su poligono')
  else skip('st_covers exige PostGIS real', 1) end;
select case when pg_temp.postgis_real()
  then is(pg_temp.q($q$select coalesce(string_agg(id || '=' || round((dif * 100)::numeric, 2) || '%', ',' order by id), 'ninguno')
                        from (select p.id,
                                     abs(sum(extensions.st_area(h.geom::extensions.geography))
                                         - extensions.st_area(p.geom::extensions.geography))
                                     / extensions.st_area(p.geom::extensions.geography) as dif
                                from public.territorios p join public.territorios h on h.padre_id = p.id
                               where p.ciudad_id = '05001'
                               group by p.id, p.geom) s
                       where dif > 0.01$q$), 'ninguno',
          'la suma de las areas de los hijos difiere de la del padre en 1 % o menos')
  else skip('st_area exige PostGIS real', 1) end;
-- MT-21: puntos conocidos
select case when pg_temp.postgis_real()
  then is((select valor from t111 where clave = 'esp_rionegro'), '0',
          'el punto de Rionegro no lo cubre ningun territorio')
  else skip('la asignacion espacial exige PostGIS real', 1) end;
select case when pg_temp.postgis_real()
  then is(pg_temp.con_reportes('rb1_n1'), (select valor from t111 where clave = 'esp_b1_n1'),
          'n por municipio = conteo independiente con st_covers (un barrio de Medellin y Envigado)')
  else skip('la asignacion espacial exige PostGIS real', 1) end;
select case when pg_temp.postgis_real()
  then is(pg_temp.con_reportes('rb1_n3'), pg_temp.id('b1_hoja') || ':5',
          'los 5 del barrio caen en su hoja y en ninguna hermana')
  else skip('la asignacion espacial exige PostGIS real', 1) end;
select case when pg_temp.postgis_real()
  then ok((select valor from t111 where clave = 'esp_b2_cubren')::int >= 2,
          'el punto de borde lo cubren al menos dos barrios hermanos')
  else skip('la asignacion espacial exige PostGIS real', 1) end;
select case when pg_temp.postgis_real()
  then is(pg_temp.con_reportes('rb2_n3'), pg_temp.id('b2_hoja') || ':5',
          'un punto de borde cuenta una sola vez, en la hoja de menor id que lo cubre')
  else skip('la asignacion espacial exige PostGIS real', 1) end;
select case when pg_temp.postgis_real()
  then is(pg_temp.con_reportes('rb2_n1') || ':' || (pg_temp.j('rb2_n1') -> 'meta' -> 'reportes_dentro')::text,
          'M05001:5:{"n": 5, "suprimido": false}', 'el municipio suma 5, no 10')
  else skip('la asignacion espacial exige PostGIS real', 1) end;
-- MT-44: 8 dentro y 3 fuera
select case when pg_temp.postgis_real()
  then is(pg_temp.sub(pg_temp.j('rb3_n1') -> 'meta', array['reportes_dentro', 'reportes_fuera', 'reportes_filtrados',
                                                           'reportes_alcance', 'por_origen']),
          '{"reportes_dentro":{"n":8,"suprimido":false},"reportes_fuera":{"n":null,"suprimido":true},
            "reportes_filtrados":{"n":null,"suprimido":true},"reportes_alcance":{"n":8,"suprimido":false},
            "por_origen":{"real":{"n":0,"suprimido":false},"simulado":null,"sin_origen":{"n":8,"suprimido":false}}}'::jsonb,
          'la raiz solo lleva primaria: fuera (3) se oculta y con el reportes_filtrados; dentro (8) y su reparto se publican')
  else skip('reportes fuera del area mapeada exigen PostGIS real', 1) end;
select case when pg_temp.postgis_real()
  then is(pg_temp.con_reportes('rb3_n1'), 'M05001:8', 'los 8 de dentro cuentan en Medellin')
  else skip('reportes fuera del area mapeada exigen PostGIS real', 1) end;

-- Raiz, jerarquia y regresion de T-AUD-01 con reportes en varios municipios (sin origen):
--   R  (6-12 may 2024): Medellin 30 (hoja 1), Bello 20 y Envigado 1.
--   P  (20-26 may):     Medellin 3 (hoja 1) y Bello 20.
--   E1 (3-9 jun):       20 en el primer barrio de cada una de 5 comunas (Medellin 100) y 3 en Bello.
--   E4 (17-23 jun):     Medellin 20 (hoja 1), Bello 1 y Envigado 1.
do $$
declare
  v_val  constant text := '11100000-0000-4000-8000-000000000002';
  v_hoja text := pg_temp.id('hoja');
  v_b    record;
  v_g    integer := 0;
begin
  if not pg_temp.postgis_real() then
    return;
  end if;
  perform pg_temp.reporte_en(('11100000-0000-4000-8000-000000a2' || lpad(g::text, 4, '0'))::uuid, v_hoja,
                             timestamptz '2024-05-07 10:00:00-05') from generate_series(1, 30) as g;
  perform pg_temp.reporte_en(('11100000-0000-4000-8000-000000a2' || lpad(g::text, 4, '0'))::uuid, 'M05088',
                             timestamptz '2024-05-07 10:00:00-05') from generate_series(31, 50) as g;
  perform pg_temp.reporte_en('11100000-0000-4000-8000-000000a20051', 'M05266', timestamptz '2024-05-07 10:00:00-05');

  perform pg_temp.reporte_en(('11100000-0000-4000-8000-000000a3' || lpad(g::text, 4, '0'))::uuid, v_hoja,
                             timestamptz '2024-05-21 10:00:00-05') from generate_series(1, 3) as g;
  perform pg_temp.reporte_en(('11100000-0000-4000-8000-000000a3' || lpad(g::text, 4, '0'))::uuid, 'M05088',
                             timestamptz '2024-05-21 10:00:00-05') from generate_series(4, 23) as g;

  for v_b in select distinct on (t.padre_id) t.id, t.padre_id
               from public.territorios t
              where t.ciudad_id = '05001' and t.nivel = 3 and t.tipo = 'barrio'
              order by t.padre_id, t.id
              limit 5 loop
    insert into t111_id (clave, id) values ('e1_comuna_' || v_b.padre_id, v_b.padre_id);
    perform pg_temp.reporte_en(('11100000-0000-4000-8000-000000a4' || lpad((v_g + g)::text, 4, '0'))::uuid, v_b.id,
                               timestamptz '2024-06-04 10:00:00-05') from generate_series(1, 20) as g;
    v_g := v_g + 20;
  end loop;
  perform pg_temp.reporte_en(('11100000-0000-4000-8000-000000a4' || lpad(g::text, 4, '0'))::uuid, 'M05088',
                             timestamptz '2024-06-04 10:00:00-05') from generate_series(101, 103) as g;

  perform pg_temp.reporte_en(('11100000-0000-4000-8000-000000a5' || lpad(g::text, 4, '0'))::uuid, v_hoja,
                             timestamptz '2024-06-18 10:00:00-05') from generate_series(1, 20) as g;
  perform pg_temp.reporte_en('11100000-0000-4000-8000-000000a50021', 'M05088', timestamptz '2024-06-18 10:00:00-05');
  perform pg_temp.reporte_en('11100000-0000-4000-8000-000000a50022', 'M05266', timestamptz '2024-06-18 10:00:00-05');

  perform pg_temp.guardar('rR_n1', v_val, pg_temp.sql_mapa(1, null, '2024-05-06', '2024-05-12', '{sin_origen}'));
  perform pg_temp.guardar('rR_n2', v_val, pg_temp.sql_mapa(2, null, '2024-05-06', '2024-05-12', '{sin_origen}'));
  perform pg_temp.guardar('rR_dm', v_val, pg_temp.sql_detalle('M05001', '2024-05-06', '2024-05-12', '{sin_origen}'));
  perform pg_temp.guardar('rP_n1', v_val, pg_temp.sql_mapa(1, null, '2024-05-20', '2024-05-26', '{sin_origen}'));
  perform pg_temp.guardar('rP_n2', v_val, pg_temp.sql_mapa(2, null, '2024-05-20', '2024-05-26', '{sin_origen}'));
  perform pg_temp.guardar('rP_dm', v_val, pg_temp.sql_detalle('M05001', '2024-05-20', '2024-05-26', '{sin_origen}'));
  perform pg_temp.guardar('rP_dc', v_val, pg_temp.sql_detalle(pg_temp.id('padre_hoja'), '2024-05-20', '2024-05-26', '{sin_origen}'));
  perform pg_temp.guardar('rP_dh', v_val, pg_temp.sql_detalle(v_hoja, '2024-05-20', '2024-05-26', '{sin_origen}'));
  perform pg_temp.guardar('rP_db', v_val, pg_temp.sql_detalle('M05088', '2024-05-20', '2024-05-26', '{sin_origen}'));
  perform pg_temp.guardar('rE1_n1', v_val, pg_temp.sql_mapa(1, null, '2024-06-03', '2024-06-09', '{sin_origen}'));
  perform pg_temp.guardar('rE1_n2', v_val, pg_temp.sql_mapa(2, null, '2024-06-03', '2024-06-09', '{sin_origen}'));
  perform pg_temp.guardar('rE4_n1', v_val, pg_temp.sql_mapa(1, null, '2024-06-17', '2024-06-23', '{sin_origen}'));
end $$;

-- Raiz: un municipio con 1 se oculta sin ocultar a los demas, y con el se ocultan los totales
-- que lo incluyen (reportes_dentro, el alcance del nivel 1, su reparto por origen y
-- reportes_filtrados) en cualquier nivel.
select case when pg_temp.postgis_real()
  then is(pg_temp.con_reportes('rR_n1'), 'M05001:30,M05088:20,M05266:s',
          'raiz: Envigado (1) se oculta; Medellin (30) y Bello (20) se publican')
  else skip('reportes en varios municipios exigen PostGIS real', 1) end;
select case when pg_temp.postgis_real()
  then is(pg_temp.sub(pg_temp.j('rR_n1') -> 'meta', array['reportes_dentro', 'reportes_fuera', 'reportes_filtrados',
                                                          'reportes_alcance', 'por_origen']),
          '{"reportes_dentro":{"n":null,"suprimido":true},"reportes_fuera":{"n":0,"suprimido":false},
            "reportes_filtrados":{"n":null,"suprimido":true},"reportes_alcance":{"n":null,"suprimido":true},
            "por_origen":{"real":null,"simulado":null,"sin_origen":{"n":null,"suprimido":true}}}'::jsonb,
          'raiz: con Envigado oculto no se publican dentro, filtrados, el alcance ni su reparto (su resta lo daria)')
  else skip('reportes en varios municipios exigen PostGIS real', 1) end;
select case when pg_temp.postgis_real()
  then is(pg_temp.sub(pg_temp.j('rR_n2') -> 'meta', array['reportes_alcance', 'reportes_dentro', 'reportes_filtrados',
                                                          'por_origen']),
          '{"reportes_alcance":{"n":30,"suprimido":false},"reportes_dentro":{"n":null,"suprimido":true},
            "reportes_filtrados":{"n":null,"suprimido":true},
            "por_origen":{"real":null,"simulado":null,"sin_origen":{"n":30,"suprimido":false}}}'::jsonb,
          'nivel 2: el alcance (Medellin, 30) se publica y reportes_dentro sigue oculto en cualquier respuesta')
  else skip('reportes en varios municipios exigen PostGIS real', 1) end;
select case when pg_temp.postgis_real()
  then is((pg_temp.j('rR_dm') ->> 'n') || '|' || (pg_temp.j('rR_dm') -> 'ciudad_n')::text || '|'
          || (select count(*) filter (where (e ->> 'suprimido')::boolean) || '/' || count(*)
                from jsonb_array_elements(pg_temp.j('rR_dm') -> 'ciudad_por_codigo') as e),
          '30|{"n": null, "suprimido": true}|7/7',
          'el detalle de Medellin se publica, pero ciudad_n y ciudad_por_codigo se ocultan enteros')
  else skip('reportes en varios municipios exigen PostGIS real', 1) end;
-- Jerarquia (P2): Medellin 3 y Bello 20
select case when pg_temp.postgis_real()
  then is(pg_temp.con_reportes('rP_n1') || '|'
          || (select count(*) filter (where (e ->> 'suprimido')::boolean) || '/' || count(*)
                from jsonb_array_elements(pg_temp.j('rP_n2') -> 'territorios') as e)
          || '|' || (pg_temp.j('rP_n2') -> 'meta' -> 'reportes_alcance' ->> 'suprimido'),
          'M05001:s,M05088:20|23/23|true',
          'Medellin (3) se oculta y con el sus 23 hijos, tambien los de 0; Bello (20) se publica')
  else skip('reportes en varios municipios exigen PostGIS real', 1) end;
select case when pg_temp.postgis_real()
  then is((pg_temp.j('rP_dm') ->> 'suprimido') || ':' || (pg_temp.j('rP_dc') ->> 'suprimido') || ':'
          || (pg_temp.j('rP_dh') ->> 'suprimido') || ':' || (pg_temp.j('rP_db') ->> 'suprimido') || ':'
          || (pg_temp.j('rP_db') ->> 'n'),
          'true:true:true:false:20',
          'los detalles de Medellin, de su comuna y de su barrio salen suprimidos; el de Bello publica 20')
  else skip('reportes en varios municipios exigen PostGIS real', 1) end;
-- Regresion E1 (T-AUD-01): Medellin 100 en 5 comunas y Bello 3. Sin reportes_dentro publicado, ni la
-- respuesta de nivel 1 ni la de nivel 2 dejan despejar a Bello restando.
select case when pg_temp.postgis_real()
  then is(pg_temp.con_reportes('rE1_n1') || '|' || (pg_temp.j('rE1_n1') -> 'meta' -> 'reportes_dentro' ->> 'suprimido')
          || '|' || (pg_temp.j('rE1_n1') -> 'meta' -> 'reportes_filtrados' ->> 'suprimido'),
          'M05001:100,M05088:s|true|true', 'E1 nivel 1: Bello oculto y ningun total que lo incluya publicado')
  else skip('reportes en varios municipios exigen PostGIS real', 1) end;
select case when pg_temp.postgis_real()
  then is(pg_temp.con_reportes('rE1_n2') || '|' || (pg_temp.j('rE1_n2') -> 'meta' -> 'reportes_alcance')::text
          || '|' || (pg_temp.j('rE1_n2') -> 'meta' -> 'reportes_dentro' ->> 'suprimido')
          || '|' || (pg_temp.j('rE1_n2') -> 'meta' -> 'reportes_filtrados' ->> 'suprimido'),
          (select string_agg(id || ':20', ',' order by id) from t111_id where clave like 'e1\_comuna\_%')
          || '|{"n": 100, "suprimido": false}|true|true',
          'E1 nivel 2: las 5 comunas y Medellin (100) se publican, pero reportes_dentro y filtrados siguen ocultos')
  else skip('reportes en varios municipios exigen PostGIS real', 1) end;
-- Regresion E4 (T-AUD-01): Medellin 20, Bello 1 y Envigado 1 en una sola respuesta
select case when pg_temp.postgis_real()
  then is(pg_temp.con_reportes('rE4_n1') || '|' || (pg_temp.j('rE4_n1') -> 'meta' -> 'reportes_dentro' ->> 'suprimido')
          || '|' || (pg_temp.j('rE4_n1') -> 'meta' -> 'reportes_filtrados' ->> 'suprimido')
          || '|' || (pg_temp.j('rE4_n1') -> 'meta' -> 'reportes_alcance' ->> 'suprimido'),
          'M05001:20,M05088:s,M05266:s|true|true|true',
          'E4: dos municipios de 1 no se despejan: dentro, filtrados y el alcance se ocultan')
  else skip('reportes en varios municipios exigen PostGIS real', 1) end;

-- =============================================================================
-- 12. Otro k
-- =============================================================================
-- MT-40
select lives_ok($q$create or replace function public.mapa_territorial_k() returns integer
  language sql immutable set search_path = '' as $f$ select 8 $f$ $q$, 'mapa_territorial_k pasa a 8');
do $$ begin
  perform pg_temp.guardar('m1_k8_so', '11100000-0000-4000-8000-000000000002',
                          pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11', '{sin_origen}'));
  perform pg_temp.guardar('m1_k8_r', '11100000-0000-4000-8000-000000000002',
                          pg_temp.sql_mapa(1, null, '2024-02-05', '2024-02-11'));
end $$;
select is((pg_temp.j('m1_k8_so') -> 'meta' ->> 'k_minimo') || ':' || (pg_temp.fila('m1_k8_so', 'M05001') ->> 'suprimido'),
  '8:true', 'con k = 8 los 7 sin origen se suprimen');
select is((pg_temp.j('m1_k8_r') -> 'meta' ->> 'k_minimo') || ':' || (pg_temp.fila('m1_k8_r', 'M05001') ->> 'n'),
  '8:10', 'y los 10 reales se publican');

select * from finish();
rollback;
