-- =============================================================================
-- QTPillo · test 56 · dataset: reutilizacion de contenido y retiro condicionado
-- Cubre DA-38 · valida lote 78
-- Garantia: el mismo sha256 puede vivir en dos versiones pero no dos veces en la misma; la
-- clave contenido = sha256 y el techo del bucket dataset es 64 MiB; dataset_limites v1 nace
-- vigente con su CHECK de esquema; crear y retirar versiones solo por funciones acotadas a
-- service_role y qtpillo_worker; el retiro desvincula sin borrar filas y protege el contenido
-- compartido con una version no retirada; dataset_retiros_version mantiene el balance y su
-- detalle no lleva rutas; dataset_estado_corpus suma las excluidas en vez de contar filas.
-- =============================================================================
begin;
select plan(47);

-- arnes() distingue el PostgreSQL local sin pg_jsonschema de Supabase. como() ejecuta con un
-- rol y un sub de JWT y devuelve el resultado como texto o 'ERROR <sqlstate>: <mensaje>'.
create function pg_temp.arnes() returns boolean
language sql stable as $f$
  select coalesce(current_setting('qtpillo.harness', true), '') = 'true'
$f$;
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

-- Identidades: 1 administradora, 2 validadora, 3 ciudadano.
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', ('56000000-0000-4000-8000-00000000000' || n)::uuid,
       'authenticated', 'authenticated', 'u' || n || '@t56.test', now(), now()
  from generate_series(1, 3) as n
on conflict (id) do nothing;
update public.perfiles set rol = 'administrador' where id = '56000000-0000-4000-8000-000000000001';
update public.perfiles set rol = 'validador'     where id = '56000000-0000-4000-8000-000000000002';

-- =============================================================================
-- 1. Unicidad compuesta (dataset_version, sha256)
-- =============================================================================
select ok(
  (select i.indisunique and pg_get_indexdef(i.indexrelid) ~ 'dataset_version, sha256'
     from pg_index i where i.indexrelid = to_regclass('public.dataset_muestras_version_sha_uq')),
  'existe el indice unico (dataset_version, sha256)');
select ok(not exists (
    select 1 from pg_constraint
     where conrelid = 'public.dataset_muestras'::regclass
       and conname = 'dataset_muestras_sha256_key'),
  'el UNIQUE global de sha256 fue eliminado');
select ok(to_regclass('public.dataset_muestras_sha_idx') is not null,
  'existe el indice por sha256 para reutilizar entre versiones');

-- Aislamiento: ninguna version activa previa interfiere con el indice unico parcial.
update public.dataset_versiones set estado = 'retirado', retirado_en = now() where estado = 'activo';
insert into public.dataset_versiones (id, clave, estado, validado_en, activado_en) values
  ('56000000-0000-4000-8000-000000000101', 'ds-2099-56-v1', 'activo',   now(), now()),
  ('56000000-0000-4000-8000-000000000102', 'ds-2099-56-v2', 'validado', now(), null);
insert into public.dataset_versiones (id, clave) values
  ('56000000-0000-4000-8000-000000000103', 'ds-2099-56-v3');

select lives_ok($$
  insert into public.dataset_muestras (nombre_archivo, categoria, licencia, sha256, ruta_storage, dataset_version, split) values
    ('a.jpg','autentica','CC-BY-4.0', repeat('a',64), repeat('a',64), 'ds-2099-56-v1','test'),
    ('b.jpg','editada','CC-BY-4.0',   repeat('b',64), repeat('b',64), 'ds-2099-56-v1','train'),
    ('b2.jpg','recaptura','CC-BY-4.0',repeat('b',64), repeat('b',64), 'ds-2099-56-v2','valid')
$$, 'el mismo sha256 vive en dos versiones distintas');
select throws_ok($$
  insert into public.dataset_muestras (nombre_archivo, categoria, licencia, sha256, ruta_storage, dataset_version, split) values
    ('a2.jpg','autentica','CC-BY-4.0', repeat('a',64), repeat('a',64), 'ds-2099-56-v1','test')
$$, '23505', null, 'el mismo sha256 dos veces en la MISMA version choca (23505)');

-- =============================================================================
-- 2. Bucket dataset a 64 MiB
-- =============================================================================
select is((select file_size_limit from storage.buckets where id = 'dataset'),
  67108864::bigint, 'el techo del bucket dataset es 64 MiB, igual al maximo configurable');

-- =============================================================================
-- 3. Dominio, siembra y esquema de dataset_limites
-- =============================================================================
select ok(
  (select pg_get_constraintdef(c.oid) ~ 'dataset_limites'
     from pg_constraint c
    where c.conrelid = 'public.configuraciones'::regclass
      and c.conname = 'configuraciones_clave_dominio'),
  'el dominio de configuraciones admite dataset_limites');
select is((select valor from public.configuraciones where clave = 'dataset_limites' and version = 1),
  '{"version":1,"limite_bytes":16777216}'::jsonb,
  'dataset_limites v1: 16 MiB por muestra');
select is((select count(*)::int from public.configuraciones
            where clave = 'dataset_limites' and version = 1
              and vigente_hasta is null and creado_por is null and length(descripcion) > 0), 1,
  'la v1 nace vigente, sin autor y con descripcion');
select ok(exists (select 1 from pg_constraint
                   where conrelid = 'public.configuraciones'::regclass
                     and conname = 'config_dataset_limites_esquema'),
  'existe el CHECK config_dataset_limites_esquema');
select case when pg_temp.arnes()
  then skip('pg_jsonschema no existe en el arnes: config_dataset_limites_esquema solo rechaza en Supabase', 1)
  else matches(pg_temp.como('authenticated', '56000000-0000-4000-8000-000000000001',
    $$select public.publicar_configuracion('dataset_limites', '{"version":1,"limite_bytes":0}')::text$$),
    '^ERROR 23514', 'limite_bytes bajo el minimo incumple dataset_limites.v1') end;
select case when pg_temp.arnes()
  then skip('pg_jsonschema no existe en el arnes: config_dataset_limites_esquema solo rechaza en Supabase', 1)
  else matches(pg_temp.como('authenticated', '56000000-0000-4000-8000-000000000001',
    $$select public.publicar_configuracion('dataset_limites', '{"version":1,"limite_bytes":16777216,"x":1}')::text$$),
    '^ERROR 23514', 'una clave extra incumple dataset_limites.v1 (additionalProperties false)') end;

-- =============================================================================
-- 4. publicar_configuracion: guardas
-- =============================================================================
select matches(pg_temp.como('authenticated', '56000000-0000-4000-8000-000000000001',
  $$select public.publicar_configuracion('dataset_limites', '{"version":1,"limite_bytes":8388608}')::text$$),
  '^[0-9a-f]{8}-', 'la administracion publica dataset_limites');
select is((select string_agg(version::text || ':' || (vigente_hasta is null)::text, ',' order by version)
             from public.configuraciones where clave = 'dataset_limites'),
  '1:false,2:true', 'solo la ultima version de dataset_limites queda vigente');
select matches(pg_temp.como('authenticated', '56000000-0000-4000-8000-000000000002',
  $$select public.publicar_configuracion('dataset_limites', '{"version":1,"limite_bytes":8388608}')::text$$),
  '^ERROR 42501: publicar_configuracion_no_autorizado', 'un validador no publica configuraciones');
select matches(pg_temp.como('authenticated', '56000000-0000-4000-8000-000000000003',
  $$select public.publicar_configuracion('dataset_limites', '{"version":1,"limite_bytes":8388608}')::text$$),
  '^ERROR 42501: publicar_configuracion_no_autorizado', 'un ciudadano tampoco');
select matches(pg_temp.como('anon', null,
  $$select public.publicar_configuracion('dataset_limites', '{"version":1,"limite_bytes":8388608}')::text$$),
  '^ERROR 42501', 'anon no ejecuta publicar_configuracion');

-- =============================================================================
-- 5. dataset_crear_version: permisos y validaciones
-- =============================================================================
select matches(pg_temp.como('service_role', null,
  $$select public.dataset_crear_version('ds-2099-56-v4', 10, 7,
      '{"autentica":1,"recaptura":1,"editada":1,"ia_generada":1,"duplicada":1,"adversarial":1}'::jsonb, 0)::text$$),
  '^[0-9a-f]{8}-', 'service_role crea una version y recibe su id');
select matches(pg_temp.como('authenticated', '56000000-0000-4000-8000-000000000001',
  $$select public.dataset_crear_version('ds-2099-56-v5', 10)::text$$),
  '^ERROR 42501', 'ni la administracion crea versiones directamente');
select matches(pg_temp.como('anon', null,
  $$select public.dataset_crear_version('ds-2099-56-v6', 10)::text$$),
  '^ERROR 42501', 'anon no crea versiones');
select matches(pg_temp.como('qtpillo_worker', null,
  $$select public.dataset_crear_version('ds-2099-56-v7', 10)::text$$),
  '^ERROR 42501', 'el worker no crea versiones');
select matches(pg_temp.como('service_role', null,
  $$select public.dataset_crear_version('no-valida', 10)::text$$),
  '^ERROR 22023: dataset_clave_invalida', 'clave fuera del patron (22023)');
select matches(pg_temp.como('service_role', null,
  $$select public.dataset_crear_version('ds-2099-56-v8', 0)::text$$),
  '^ERROR 22023: dataset_cantidad_invalida', 'cantidad objetivo no positiva (22023)');
select matches(pg_temp.como('service_role', null,
  $$select public.dataset_crear_version('ds-2099-56-v9', 10, null, '{"autentica":1}'::jsonb)::text$$),
  '^ERROR 22023: dataset_distribucion_incompleta', 'distribucion sin las 6 categorias (22023)');
select matches(pg_temp.como('service_role', null,
  $$select public.dataset_crear_version('ds-2099-56-v4', 10, null,
      '{"autentica":1,"recaptura":1,"editada":1,"ia_generada":1,"duplicada":1,"adversarial":1}'::jsonb)::text$$),
  '^ERROR 23505: dataset_version_duplicada', 'clave repetida (23505)');

-- =============================================================================
-- 6. INSERT directo a dataset_versiones denegado
-- =============================================================================
select matches(pg_temp.como('service_role', null,
  $$insert into public.dataset_versiones (clave) values ('ds-2099-56-v0')$$),
  '^ERROR 42501', 'service_role no inserta versiones directamente');
select matches(pg_temp.como('authenticated', '56000000-0000-4000-8000-000000000001',
  $$insert into public.dataset_versiones (clave) values ('ds-2099-56-v11')$$),
  '^ERROR 42501', 'authenticated tampoco');

-- =============================================================================
-- 7. dataset_retirar_version: compartidos vs huerfanos, idempotencia y rechazos
-- =============================================================================
select is((public.dataset_retirar_version('56000000-0000-4000-8000-000000000101'))->>'estado_previo',
  'activo', 'retirar la version activa reporta su estado previo');
select is((public.dataset_retirar_version('56000000-0000-4000-8000-000000000101'))->>'muestras_desvinculadas',
  '2', 'las dos muestras de la version quedan desvinculadas');
select is(
  (with r as (select public.dataset_retirar_version('56000000-0000-4000-8000-000000000101') as j)
   select (j->>'contenidos_compartidos') || '/' || (j->>'contenidos_huerfanos') from r),
  '1/1', 'b esta compartido con la version validada (protegido) y a es huerfano');
select is((select jsonb_build_object(
             'h', (public.dataset_retirar_version('56000000-0000-4000-8000-000000000101'))->>'contenidos_huerfanos',
             'c', (public.dataset_retirar_version('56000000-0000-4000-8000-000000000101'))->>'contenidos_compartidos',
             'd', (public.dataset_retirar_version('56000000-0000-4000-8000-000000000101'))->>'muestras_desvinculadas')),
  '{"h":"1","c":"1","d":"2"}'::jsonb, 'el reintento es idempotente');
select is((public.dataset_retirar_version('56000000-0000-4000-8000-000000000101'))->'huerfanos',
  jsonb_build_array(jsonb_build_object('sha256', repeat('a',64), 'ruta_storage', repeat('a',64))),
  'el huerfano lista solo el sha exclusivo con su clave de contenido');
select is((select estado::text from public.dataset_versiones where id = '56000000-0000-4000-8000-000000000101'),
  'retirado', 'la version activa quedo retirada');
select is((select count(*)::int from public.dataset_muestras where dataset_version = 'ds-2099-56-v1'),
  2, 'el retiro NO borra las filas de la version: solo desvincula');
select is((select count(*)::int from public.dataset_muestras where dataset_version = 'ds-2099-56-v2' and sha256 = repeat('b',64)),
  1, 'el contenido compartido sigue referenciado por la version no retirada');
select matches(pg_temp.como('service_role', null,
  $$select public.dataset_retirar_version('56000000-0000-4000-8000-000000000103')::text$$),
  '^ERROR P0001: dataset_version_no_retirable:borrador', 'borrador no es retirable (P0001)');
select matches(pg_temp.como('service_role', null,
  $$select public.dataset_retirar_version('56000000-0000-4000-8000-000000000102')::text$$),
  '^ERROR P0001: dataset_version_no_retirable:validado', 'validado no es retirable (P0001)');
select matches(pg_temp.como('service_role', null,
  $$select public.dataset_retirar_version('56000000-0000-4000-8000-000000000999')::text$$),
  '^ERROR P0002', 'version inexistente (P0002)');
select is(
  (select count(*)::int
     from (values ('anon'), ('authenticated')) r(rol)
    where has_function_privilege(r.rol, 'public.dataset_retirar_version(uuid)', 'EXECUTE')), 0,
  'ni anon ni authenticated ejecutan dataset_retirar_version');
select ok(has_function_privilege('qtpillo_worker', 'public.dataset_retirar_version(uuid)', 'EXECUTE'),
  'el worker ejecuta dataset_retirar_version');
select ok(has_function_privilege('service_role', 'public.dataset_retirar_version(uuid)', 'EXECUTE'),
  'service_role ejecuta dataset_retirar_version');

-- =============================================================================
-- 8. dataset_retiros_version: balance, largo y detalle sin rutas
-- =============================================================================
select lives_ok($$
  insert into public.dataset_retiros_version
    (version_id, clave, muestras_desvinculadas, contenidos_compartidos, contenidos_huerfanos,
     borrados, pendientes, detalle)
  values ('56000000-0000-4000-8000-000000000101', 'ds-2099-56-v1', 2, 1, 1, 0, 1,
          jsonb_build_object('borrados', '[]'::jsonb, 'pendientes', to_jsonb(array[repeat('a',64)]),
                             'compartidos', to_jsonb(array[repeat('b',64)])))
$$, 'una constancia coherente entra');
select throws_ok($$
  insert into public.dataset_retiros_version
    (version_id, clave, contenidos_huerfanos, borrados, pendientes)
  values ('56000000-0000-4000-8000-000000000101', 'ds-2099-56-v1', 2, 0, 0)
$$, '23514', null, 'borrados + pendientes = huerfanos es un CHECK (23514)');
select throws_ok($$
  insert into public.dataset_retiros_version
    (version_id, clave, detalle)
  values ('56000000-0000-4000-8000-000000000101', 'ds-2099-56-v1', jsonb_build_object('x', repeat('z', 20000)))
$$, '23514', null, 'un detalle mayor a 16 KiB se rechaza (23514)');
select ok(not ((select detalle::text from public.dataset_retiros_version
                 where version_id = '56000000-0000-4000-8000-000000000101') ~ '/'),
  'el detalle guardado no contiene rutas de Storage');
select policies_are('public', 'dataset_retiros_version',
  array['dataset_retiros_version_insert_worker','dataset_retiros_version_select_backoffice',
        'dataset_retiros_version_select_worker'],
  'dataset_retiros_version: lectura de validacion y worker; insercion del worker');

-- =============================================================================
-- 9. dataset_estado_corpus suma las excluidas
-- =============================================================================
insert into public.dataset_distribucion
  (version_id, categoria, cantidad_declarada, cantidad_encontrada, cantidad_valida, cantidad_excluida)
values
  ('56000000-0000-4000-8000-000000000103', 'autentica', 5, 5, 2, 3);
select is((public.dataset_estado_corpus('56000000-0000-4000-8000-000000000103'))->>'cantidad_excluida',
  '3', 'cantidad_excluida suma la distribucion (3), no cuenta filas (1)');

select * from finish();
rollback;
