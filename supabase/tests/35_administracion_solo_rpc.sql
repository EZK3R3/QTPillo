-- =============================================================================
-- QTPillo · test 35 · administracion solo por RPC
-- Cubre DA-17 (docs/arquitectura/decisiones.md) · valida lote 49
-- Garantia: configuraciones, antifraude.perfiles_ejecucion, antifraude.perfil_modelos y
-- claves_firma no admiten INSERT, UPDATE ni DELETE de ninguna sesion de Auth: la negacion
-- es de privilegio (42501 permission denied for table, antes de la RLS) y alcanza por
-- igual a administrador, validador, ciudadano y anon; las cuatro RPC de administracion
-- (publicar_configuracion, crear_borrador_perfil, publicar_perfil, registrar_clave_firma)
-- siguen escribiendo como owner y auditando; la lectura no cambia (backoffice, worker,
-- claves_firma publica) y los roles de conexion conservan sus privilegios.
-- =============================================================================
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
-- Membresia y acceso a pgTAP se revierten con el ROLLBACK final.
grant qtpillo_worker to postgres;
grant usage on schema extensions to qtpillo_worker;
select plan(61);

-- como() ejecuta con un rol y un sub de JWT (null = sin claims) y devuelve el resultado
-- como texto o 'ERROR <sqlstate>: <mensaje>'. Un fallo no aborta la transaccion.
create function pg_temp.como(p_rol text, p_sub text, p_sql text) returns text
language plpgsql as $f$
declare v text;
begin
  if to_regrole(p_rol) is null then
    return 'ERROR rol_inexistente: ' || p_rol;
  end if;
  begin
    perform set_config('request.jwt.claims',
      case when p_sub is null then '' else json_build_object('sub', p_sub, 'role', 'authenticated')::text end, true);
    execute format('set local role %I', p_rol);
    if p_sql ~* '^\s*(insert|update|delete)\M' and p_sql !~* '\mreturning\M' then
      execute p_sql;
    else
      execute p_sql into v;
    end if;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return v;
  exception when others then
    return 'ERROR ' || sqlstate || ': ' || sqlerrm;
  end;
end $f$;
-- denegado() es el mensaje de PostgreSQL para 42501 por falta de privilegio sobre una
-- tabla, en ingles (Supabase) o en espanol (PostgreSQL local). La RLS dice otra cosa
-- (row-level security / seguridad de registros): si aparece, la barrera no es el privilegio.
create function pg_temp.denegado(p_tabla text) returns text
language sql immutable as $f$
  select '^ERROR 42501: (permission denied for table|permiso denegado a la tabla) ' || p_tabla || '\M'
$f$;

-- ── Identidades ─────────────────────────────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','35000000-0000-4000-8000-000000000001','authenticated','authenticated','admin@t35.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','35000000-0000-4000-8000-000000000002','authenticated','authenticated','val@t35.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','35000000-0000-4000-8000-000000000003','authenticated','authenticated','ciu@t35.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'administrador' where id = '35000000-0000-4000-8000-000000000001';
update public.perfiles set rol = 'validador'     where id = '35000000-0000-4000-8000-000000000002';

-- =============================================================================
-- 1. Privilegios: sin escritura para las sesiones; la lectura y los roles de conexion, igual
-- =============================================================================
select is(
  (select string_agg(t.tabla || ':' || r.rol || ':' || p.priv, ',' order by t.tabla, r.rol, p.priv)
     from unnest(array['public.configuraciones', 'antifraude.perfiles_ejecucion',
                       'antifraude.perfil_modelos', 'public.claves_firma']) as t(tabla)
    cross join unnest(array['anon', 'authenticated']) as r(rol)
    cross join unnest(array['INSERT', 'UPDATE', 'DELETE']) as p(priv)
    where has_table_privilege(r.rol, t.tabla, p.priv)), null,
  'ni anon ni authenticated tienen INSERT, UPDATE ni DELETE sobre configuraciones, perfiles_ejecucion, perfil_modelos ni claves_firma');
select ok(has_table_privilege('authenticated', 'public.configuraciones', 'SELECT')
      and has_table_privilege('authenticated', 'antifraude.perfiles_ejecucion', 'SELECT')
      and has_table_privilege('authenticated', 'antifraude.perfil_modelos', 'SELECT')
      and has_table_privilege('authenticated', 'public.claves_firma', 'SELECT'),
  'authenticated conserva SELECT sobre las cuatro tablas: la RLS decide las filas');
select ok(has_table_privilege('anon', 'public.claves_firma', 'SELECT')
      and not has_table_privilege('anon', 'public.configuraciones', 'SELECT')
      and not has_table_privilege('anon', 'antifraude.perfiles_ejecucion', 'SELECT')
      and not has_table_privilege('anon', 'antifraude.perfil_modelos', 'SELECT'),
  'anon conserva SELECT solo sobre claves_firma');
select ok(has_table_privilege('qtpillo_worker', 'public.configuraciones', 'SELECT')
      and has_table_privilege('qtpillo_worker', 'antifraude.perfiles_ejecucion', 'SELECT')
      and has_table_privilege('qtpillo_worker', 'antifraude.perfil_modelos', 'SELECT')
      and has_table_privilege('qtpillo_worker', 'public.claves_firma', 'SELECT'),
  'qtpillo_worker conserva SELECT sobre las cuatro tablas');
select is(
  (select string_agg(t.tabla || ':' || r.rol || ':' || p.priv, ',' order by t.tabla, r.rol, p.priv)
     from unnest(array['public.configuraciones', 'antifraude.perfiles_ejecucion',
                       'antifraude.perfil_modelos', 'public.claves_firma']) as t(tabla)
    cross join unnest(array['qtpillo_worker', 'qtpillo_api', 'qtpillo_simulador']) as r(rol)
    cross join unnest(array['INSERT', 'UPDATE', 'DELETE']) as p(priv)
    where to_regrole(r.rol) is not null and has_table_privilege(r.rol, t.tabla, p.priv)), null,
  'ningun rol de conexion escribe las cuatro tablas: el worker y el simulador las leen, no las administran');
select ok(has_table_privilege('qtpillo_api', 'public.claves_firma', 'SELECT')
      and not has_table_privilege('qtpillo_api', 'public.configuraciones', 'SELECT'),
  'qtpillo_api lee claves_firma (la huella de la firma) y sigue sin leer configuraciones');
select ok(has_table_privilege('qtpillo_simulador', 'public.claves_firma', 'SELECT')
      and not has_table_privilege('qtpillo_simulador', 'public.configuraciones', 'SELECT')
      and not has_table_privilege('qtpillo_simulador', 'antifraude.perfiles_ejecucion', 'SELECT'),
  'qtpillo_simulador lee claves_firma y sigue sin leer configuraciones ni perfiles: su perfil llega por perfil_por_id()');

-- =============================================================================
-- 2. Politicas: solo lectura en las cuatro tablas
-- =============================================================================
select policies_are('public', 'configuraciones',
  array['configuraciones_select_backoffice', 'configuraciones_select_worker'],
  'configuraciones: solo politicas de lectura (validacion y worker)');
select policies_are('antifraude', 'perfiles_ejecucion',
  array['perfiles_ejecucion_select_backoffice', 'perfiles_ejecucion_select_worker'],
  'perfiles_ejecucion: solo politicas de lectura (validacion y worker)');
select policies_are('antifraude', 'perfil_modelos',
  array['perfil_modelos_select_backoffice', 'perfil_modelos_select_worker'],
  'perfil_modelos: solo politicas de lectura (validacion y worker)');
select policies_are('public', 'claves_firma',
  array['claves_firma_select_publico', 'claves_firma_select_simulador'],
  'claves_firma: solo politicas de lectura (publica y simulador)');
select is((select count(*)::int from pg_policies
            where (schemaname, tablename) in (('public', 'configuraciones'), ('antifraude', 'perfiles_ejecucion'),
                                              ('antifraude', 'perfil_modelos'), ('public', 'claves_firma'))
              and cmd <> 'SELECT'), 0,
  'ninguna politica de INSERT, UPDATE, DELETE ni ALL sobre las cuatro tablas');

-- =============================================================================
-- 3. La administracion no escribe directamente: 42501 por privilegio, no por RLS
-- =============================================================================
select matches(pg_temp.como('authenticated', '35000000-0000-4000-8000-000000000001', f.sql_texto),
               pg_temp.denegado(f.tabla), 'administrador: ' || f.etiqueta)
  from (values
    ($$insert into public.configuraciones (clave, version, valor) values ('mapa_calor', 99, '{"version":1,"k_minimo":6}')$$,
     'configuraciones', 'INSERT directo en configuraciones denegado por privilegio'),
    ($$update public.configuraciones set vigente_hasta = now() where clave = 'mapa_calor'$$,
     'configuraciones', 'UPDATE directo en configuraciones denegado por privilegio'),
    ($$delete from public.configuraciones where clave = 'mapa_calor' and version = 99$$,
     'configuraciones', 'DELETE directo en configuraciones denegado por privilegio'),
    ($$insert into antifraude.perfiles_ejecucion (clave, configuracion_pipeline_id, configuracion_pesos_id,
         configuracion_umbrales_id, configuracion_bandas_id, regla_agregacion)
      select 'perfil-2099-03-v9', p.configuracion_pipeline_id, p.configuracion_pesos_id,
             p.configuracion_umbrales_id, p.configuracion_bandas_id, p.regla_agregacion
        from antifraude.perfiles_ejecucion p where p.estado = 'vigente'$$,
     'perfiles_ejecucion', 'INSERT directo en perfiles_ejecucion denegado por privilegio'),
    ($$update antifraude.perfiles_ejecucion set notas = 'directo' where estado = 'vigente'$$,
     'perfiles_ejecucion', 'UPDATE directo en perfiles_ejecucion denegado por privilegio'),
    ($$delete from antifraude.perfiles_ejecucion where estado = 'borrador'$$,
     'perfiles_ejecucion', 'DELETE directo en perfiles_ejecucion denegado por privilegio'),
    ($$insert into antifraude.perfil_modelos (perfil_id, etapa, modelo_id)
      select pm.perfil_id, pm.etapa, pm.modelo_id from antifraude.perfil_modelos pm limit 1$$,
     'perfil_modelos', 'INSERT directo en perfil_modelos denegado por privilegio'),
    ($$update antifraude.perfil_modelos set modelo_id = modelo_id where false$$,
     'perfil_modelos', 'UPDATE directo en perfil_modelos denegado por privilegio'),
    ($$delete from antifraude.perfil_modelos where false$$,
     'perfil_modelos', 'DELETE directo en perfil_modelos denegado por privilegio'),
    ($$insert into public.claves_firma (nombre, clave_publica, huella)
      values ('directa t35', encode(decode(repeat('36', 32), 'hex'), 'base64'), repeat('36', 32))$$,
     'claves_firma', 'INSERT directo en claves_firma denegado por privilegio'),
    ($$update public.claves_firma set vigente_hasta = now() where false$$,
     'claves_firma', 'UPDATE directo en claves_firma denegado por privilegio'),
    ($$delete from public.claves_firma where false$$,
     'claves_firma', 'DELETE directo en claves_firma denegado por privilegio')
  ) as f(sql_texto, tabla, etiqueta);

-- =============================================================================
-- 4. Validador, ciudadano y anon: la misma barrera
-- =============================================================================
select matches(pg_temp.como('authenticated', r.sub, f.sql_texto), pg_temp.denegado(f.tabla), r.rol || ': ' || f.etiqueta)
  from (values ('35000000-0000-4000-8000-000000000002', 'validador'),
               ('35000000-0000-4000-8000-000000000003', 'ciudadano')) as r(sub, rol)
  cross join (values
    ($$insert into public.configuraciones (clave, version, valor) values ('mapa_calor', 98, '{"version":1,"k_minimo":6}')$$,
     'configuraciones', 'INSERT en configuraciones denegado por privilegio'),
    ($$insert into antifraude.perfiles_ejecucion (clave) values ('perfil-2099-03-v8')$$,
     'perfiles_ejecucion', 'INSERT en perfiles_ejecucion denegado por privilegio'),
    ($$update antifraude.perfil_modelos set modelo_id = modelo_id where false$$,
     'perfil_modelos', 'UPDATE en perfil_modelos denegado por privilegio'),
    ($$insert into public.claves_firma (nombre, clave_publica, huella)
      values ('directa t35 b', encode(decode(repeat('37', 32), 'hex'), 'base64'), repeat('37', 32))$$,
     'claves_firma', 'INSERT en claves_firma denegado por privilegio')
  ) as f(sql_texto, tabla, etiqueta);
select matches(pg_temp.como('anon', null,
  $$insert into public.claves_firma (nombre, clave_publica, huella)
    values ('anonima t35', encode(decode(repeat('38', 32), 'hex'), 'base64'), repeat('38', 32))$$),
  pg_temp.denegado('claves_firma'), 'anon: INSERT en claves_firma denegado por privilegio');
select matches(pg_temp.como('anon', null, $$update public.claves_firma set vigente_hasta = now() where false$$),
  pg_temp.denegado('claves_firma'), 'anon: UPDATE en claves_firma denegado por privilegio');

-- =============================================================================
-- 5. Las RPC siguen escribiendo como owner y auditando
-- =============================================================================
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where p.prosecdef and pg_get_userbyid(p.proowner) = 'postgres'
              and (n.nspname, p.proname) in (('public', 'publicar_configuracion'), ('antifraude', 'crear_borrador_perfil'),
                                             ('antifraude', 'publicar_perfil'), ('public', 'registrar_clave_firma'))), 4,
  'las cuatro RPC de administracion son SECURITY DEFINER con owner postgres: no dependen del grant de la sesion');

-- publicar_configuracion
select set_config('qtpillo.t35_version', (select max(version)::text from public.configuraciones where clave = 'mapa_calor'), true);
do $$ begin
  perform set_config('qtpillo.t35_config', pg_temp.como('authenticated', '35000000-0000-4000-8000-000000000001',
    $q$select public.publicar_configuracion('mapa_calor', '{"version":1,"k_minimo":6}', 'prueba 35')::text$q$), true);
end $$;
select matches(current_setting('qtpillo.t35_config'), '^[0-9a-f]{8}-', 'la administracion publica una configuracion por RPC');
select is((select version::text || ':' || (vigente_hasta is null)::text from public.configuraciones
            where id::text = current_setting('qtpillo.t35_config')),
  (current_setting('qtpillo.t35_version')::int + 1)::text || ':true', 'la RPC inserta la version siguiente, vigente');
select is((select count(*)::int from public.auditoria_log
            where accion = 'configuracion.publicada' and objeto_id::text = current_setting('qtpillo.t35_config')
              and actor_id = '35000000-0000-4000-8000-000000000001'), 1,
  'y la audita con la persona administradora');

-- crear_borrador_perfil y publicar_perfil
select set_config('qtpillo.t35_vigente', (select id::text from antifraude.perfiles_ejecucion where estado = 'vigente'), true);
do $$ begin
  perform set_config('qtpillo.t35_borrador', pg_temp.como('authenticated', '35000000-0000-4000-8000-000000000001',
    $q$select antifraude.crear_borrador_perfil('perfil-2099-03-v1', p_notas => 'borrador de la prueba 35')::text$q$), true);
end $$;
select matches(current_setting('qtpillo.t35_borrador'), '^[0-9a-f]{8}-', 'la administracion crea un borrador de perfil por RPC');
select is((select estado::text from antifraude.perfiles_ejecucion where id::text = current_setting('qtpillo.t35_borrador')),
  'borrador', 'el borrador nace en estado borrador');
select is((select count(*)::int from antifraude.perfil_modelos where perfil_id::text = current_setting('qtpillo.t35_borrador')),
  (select count(*)::int from antifraude.perfil_modelos where perfil_id::text = current_setting('qtpillo.t35_vigente')),
  'y copia los modelos por etapa del vigente: perfil_modelos se escribe solo desde la RPC');
select is((select count(*)::int from public.auditoria_log
            where accion = 'perfil.borrador_creado' and objeto_id::text = current_setting('qtpillo.t35_borrador')), 1,
  'la creacion del borrador queda auditada');
select is(pg_temp.como('authenticated', '35000000-0000-4000-8000-000000000001',
  $$select antifraude.publicar_perfil(current_setting('qtpillo.t35_borrador')::uuid)::text$$),
  current_setting('qtpillo.t35_borrador'), 'la administracion publica el borrador por RPC');
select is((select string_agg(id::text || ':' || estado, ',' order by estado) from antifraude.perfiles_ejecucion
            where id::text in (current_setting('qtpillo.t35_borrador'), current_setting('qtpillo.t35_vigente'))),
  current_setting('qtpillo.t35_borrador') || ':vigente,' || current_setting('qtpillo.t35_vigente') || ':retirado',
  'el borrador queda vigente y el anterior retirado');
select is((select count(*)::int from public.auditoria_log
            where accion = 'perfil.publicado' and objeto_id::text = current_setting('qtpillo.t35_borrador')), 1,
  'la publicacion queda auditada');

-- registrar_clave_firma
do $$ begin
  perform set_config('qtpillo.t35_clave', pg_temp.como('authenticated', '35000000-0000-4000-8000-000000000001',
    $q$select public.registrar_clave_firma('firma t35', encode(decode(repeat('35', 32), 'hex'), 'base64'))::text$q$), true);
end $$;
select matches(current_setting('qtpillo.t35_clave'), '^[0-9a-f]{8}-', 'la administracion registra una clave de firma por RPC');
select is((select huella || ':' || (vigente_hasta is null)::text from public.claves_firma
            where id::text = current_setting('qtpillo.t35_clave')),
  encode(sha256(decode(repeat('35', 32), 'hex')), 'hex') || ':true', 'la clave queda vigente con su huella SHA-256');
select is((select count(*)::int from public.auditoria_log
            where accion = 'clave_firma.registrada' and objeto_id::text = current_setting('qtpillo.t35_clave')), 1,
  'el registro queda auditado');

-- la guarda de las RPC sigue siendo la barrera para los demas roles
select matches(pg_temp.como('authenticated', '35000000-0000-4000-8000-000000000002',
  $$select public.publicar_configuracion('mapa_calor', '{"version":1,"k_minimo":6}')::text$$),
  '^ERROR 42501: publicar_configuracion_no_autorizado', 'un validador no publica configuraciones por RPC');
select matches(pg_temp.como('authenticated', '35000000-0000-4000-8000-000000000003',
  $$select public.registrar_clave_firma('firma ciudadana', encode(decode(repeat('39', 32), 'hex'), 'base64'))::text$$),
  '^ERROR 42501: registrar_clave_firma_no_autorizado', 'un ciudadano no registra claves por RPC');

-- =============================================================================
-- 6. Lecturas intactas
-- =============================================================================
select is(pg_temp.como('authenticated', '35000000-0000-4000-8000-000000000001',
  $$select (count(*) > 0)::text from public.configuraciones$$), 'true', 'la administracion lee configuraciones completa');
select is(pg_temp.como('authenticated', '35000000-0000-4000-8000-000000000001',
  $$select (count(*) > 0)::text from antifraude.perfiles_ejecucion$$), 'true', 'y los perfiles de ejecucion');
select is(pg_temp.como('authenticated', '35000000-0000-4000-8000-000000000001',
  $$select (count(*) > 0)::text from antifraude.perfil_modelos$$), 'true', 'y sus modelos');
select is(pg_temp.como('authenticated', '35000000-0000-4000-8000-000000000001',
  format($$select count(*)::text from public.claves_firma where id = %L$$, current_setting('qtpillo.t35_clave'))), '1',
  'y la clave que acaba de registrar');
select is(pg_temp.como('authenticated', '35000000-0000-4000-8000-000000000002',
  $$select (count(*) > 0)::text from public.configuraciones$$), 'true', 'el validador lee configuraciones');
select is(pg_temp.como('authenticated', '35000000-0000-4000-8000-000000000003',
  $$select count(*)::text from public.configuraciones$$), '0',
  'el ciudadano sigue sin ver configuraciones: la RLS, no el privilegio, le devuelve cero filas');
select is(pg_temp.como('authenticated', '35000000-0000-4000-8000-000000000003',
  format($$select count(*)::text from public.claves_firma where id = %L$$, current_setting('qtpillo.t35_clave'))), '1',
  'el ciudadano lee claves_firma: la verificacion por terceros necesita la clave publica');
select is(pg_temp.como('anon', null,
  format($$select count(*)::text from public.claves_firma where id = %L$$, current_setting('qtpillo.t35_clave'))), '1',
  'anon lee claves_firma');
select matches(pg_temp.como('anon', null, $$select count(*)::text from public.configuraciones$$), '^ERROR 42501',
  'anon sigue sin leer configuraciones');

set local role qtpillo_worker;
select is((select count(*)::int from antifraude.perfil_vigente()), 1, 'el worker lee el perfil vigente por perfil_vigente()');
select is((select perfil_id::text from antifraude.perfil_vigente()), current_setting('qtpillo.t35_borrador'),
  'y es el que la administracion acaba de publicar por RPC');
reset role;

select * from finish();
rollback;
