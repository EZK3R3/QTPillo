-- =============================================================================
-- QTPillo · test 125 · cola con posesion de la corrida, limites por rol y escala
-- · valida lote 125
-- Garantia: latir, completar, reintentar, marcar_analisis_incompleto y
-- marcar_analisis_incompleto_definitivo aceptan worker_id e intento opcionales; con ellos,
-- latir devuelve false y las demas fallan con analisis_posesion_perdida si la corrida ya no
-- es en_proceso de ese worker en ese intento, sin cambiar nada; sin ellos conservan su
-- comportamiento. liberar_analisis devuelve a pendiente, disponible ya y sin consumir el
-- intento, la corrida propia (custodia analisis_reintentado con resultado liberado); la
-- transicion en_proceso -> pendiente no existe fuera de ella, y su marca de transaccion no
-- da UPDATE sobre analisis ni al worker ni a una sesion de Auth. recuperar_analisis_colgados
-- bloquea con SKIP LOCKED. Solo qtpillo_worker ejecuta la cola y no quedan firmas
-- anteriores. Los roles de conexion tienen statement_timeout e
-- idle_in_transaction_session_timeout; ejecutar_retencion procesa por lotes y los indices de
-- las claves foraneas recorridas existen.
-- =============================================================================
begin;
grant qtpillo_worker to postgres;
select plan(55);

create function pg_temp.puede(p_rol text, p_firma text) returns boolean
language sql stable as $f$
  select case when to_regrole(p_rol) is null or to_regprocedure(p_firma) is null then null
              else has_function_privilege(p_rol::name, to_regprocedure(p_firma)::oid, 'EXECUTE') end
$f$;
grant execute on function pg_temp.puede(text, text) to public;

-- ── Escenario: dos reportes con su corrida, solas en la cola ──────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','11600000-0000-4000-8000-000000000001',
        'authenticated','authenticated','t116@qtpillo.test',now(),now())
on conflict (id) do nothing;

update public.analisis set disponible_en = now() + interval '1 day' where estado = 'pendiente';

insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
select v.id::uuid, '11600000-0000-4000-8000-000000000001',
       extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
       (select id from public.avisos_legales where vigente_hasta is null),
       (select sha256 from public.avisos_legales where vigente_hasta is null)
  from (values ('11600000-0000-4000-8000-0000000000a1'), ('11600000-0000-4000-8000-0000000000a2')) as v(id);
insert into public.analisis (id, reporte_id, version, prioridad) values
  ('11600000-0000-4000-8000-0000000000c1', '11600000-0000-4000-8000-0000000000a1', 1, 0),
  ('11600000-0000-4000-8000-0000000000c2', '11600000-0000-4000-8000-0000000000a2', 1, 0);
update public.analisis set disponible_en = now() + interval '1 day'
 where id = '11600000-0000-4000-8000-0000000000c2';

-- =============================================================================
-- 1. Firmas y EXECUTE
-- =============================================================================
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public'
              and p.proname in ('latir_analisis','completar_analisis','reintentar_analisis',
                                'marcar_analisis_incompleto','marcar_analisis_incompleto_definitivo',
                                'liberar_analisis')), 6,
  'una sola firma por funcion de la cola: sin sobrecargas ambiguas');
select ok(to_regprocedure('public.latir_analisis(uuid)') is null, 'la firma latir_analisis(uuid) ya no existe');
select is(pg_temp.puede('qtpillo_worker', 'public.liberar_analisis(uuid,text,integer)'), true,
  'qtpillo_worker ejecuta liberar_analisis');
select is(
  array(select r || ' ' || f
          from unnest(array['anon','authenticated','qtpillo_api','qtpillo_simulador']) r
         cross join unnest(array['public.latir_analisis(uuid,text,integer)',
                                 'public.completar_analisis(uuid,text,integer)',
                                 'public.reintentar_analisis(uuid,text,text,boolean,text,integer)',
                                 'public.marcar_analisis_incompleto(uuid,text,text,text,integer)',
                                 'public.marcar_analisis_incompleto_definitivo(uuid,text,text,text,integer)',
                                 'public.liberar_analisis(uuid,text,integer)']) f
         where pg_temp.puede(r, f) is distinct from false),
  array[]::text[], 'ningun otro rol ejecuta la cola');
select is(pg_temp.puede('qtpillo_worker', 'public.analisis_exigir_posesion(public.analisis,text,integer)'), false,
  'la guarda de posesion no la ejecuta nadie directamente');

-- =============================================================================
-- 2. Posesion
-- =============================================================================
set local role qtpillo_worker;
select is((select intento::int from public.tomar_analisis('w-a')), 1, 'w-a toma la corrida en su intento 1');
select is(public.latir_analisis('11600000-0000-4000-8000-0000000000c1', 'w-a', 1), true,
  'latir con su worker e intento devuelve true');
select is(public.latir_analisis('11600000-0000-4000-8000-0000000000c1', 'w-b', 1), false,
  'latir con otro worker devuelve false');
select is(public.latir_analisis('11600000-0000-4000-8000-0000000000c1', 'w-a', 2), false,
  'latir con otro intento devuelve false');
select is(public.latir_analisis('11600000-0000-4000-8000-0000000000c1'), true,
  'latir sin identidad conserva el comportamiento anterior');
select throws_like($$select public.completar_analisis('11600000-0000-4000-8000-0000000000c1', 'w-b', 1)$$,
  'analisis_posesion_perdida%', 'completar con otro worker falla con analisis_posesion_perdida');
select throws_like($$select public.reintentar_analisis('11600000-0000-4000-8000-0000000000c1', 'fallo_prueba', 'x', false, 'w-a', 2)$$,
  'analisis_posesion_perdida%', 'reintentar con otro intento tambien');
select throws_like($$select public.marcar_analisis_incompleto('11600000-0000-4000-8000-0000000000c1', 'fallo_prueba', 'x', 'w-b', 1)$$,
  'analisis_posesion_perdida%', 'y marcar_analisis_incompleto');
select throws_like($$select public.marcar_analisis_incompleto_definitivo('11600000-0000-4000-8000-0000000000c1', 'fallo_prueba', 'x', 'w-b', 1)$$,
  'analisis_posesion_perdida%', 'y marcar_analisis_incompleto_definitivo');
select throws_like($$select public.completar_analisis('11600000-0000-4000-8000-0000000000c1', 'w-a', 1)$$,
  'analisis_sin_score%', 'con su posesion, completar llega a la regla del score (la posesion no lo detuvo)');
reset role;
select ok((select estado = 'en_proceso' and worker_id = 'w-a' and intento = 1 and error_codigo is null
             from public.analisis where id = '11600000-0000-4000-8000-0000000000c1'),
  'los rechazos por posesion no cambiaron la corrida');

-- =============================================================================
-- 3. Liberacion ordenada
-- =============================================================================
set local role qtpillo_worker;
select throws_ok($$select public.liberar_analisis('11600000-0000-4000-8000-0000000000c1', null, 1)$$,
  '22023', null, 'liberar exige worker_id e intento');
select is(public.liberar_analisis('11600000-0000-4000-8000-0000000000c1', 'w-b', 1), false,
  'otro worker no la libera');
select is(public.liberar_analisis('11600000-0000-4000-8000-0000000000c1', 'w-a', 1), true,
  'su worker la libera');
reset role;
select ok((select estado = 'pendiente' and intento = 0 and disponible_en <= now()
                  and tomado_en is null and latido_en is null and finalizado_en is null
             from public.analisis where id = '11600000-0000-4000-8000-0000000000c1'),
  'queda pendiente, disponible ya y con el intento sin consumir');
select is((select payload ->> 'resultado' from public.custodia_eventos
            where objeto_id = '11600000-0000-4000-8000-0000000000c1' and accion = 'analisis_reintentado'
            order by secuencia desc limit 1), 'liberado',
  'la cadena registra analisis_reintentado con resultado liberado');
select is((select integra from public.verificar_cadena('11600000-0000-4000-8000-0000000000a1')), true,
  'y la cadena del reporte sigue integra');

set local role qtpillo_worker;
select is(public.latir_analisis('11600000-0000-4000-8000-0000000000c1', 'w-a', 1), false,
  'el worker que la libero ya no late');
select is(public.liberar_analisis('11600000-0000-4000-8000-0000000000c1', 'w-a', 1), false,
  'ni la vuelve a liberar');
select is((select intento::int from public.tomar_analisis('w-b')), 1,
  'w-b la toma en el intento 1: la liberacion no gasto intento');
select is(public.latir_analisis('11600000-0000-4000-8000-0000000000c1', 'w-a', 1), false,
  'w-a, con el mismo numero de intento, no late la corrida de w-b');
select throws_like($$select public.reintentar_analisis('11600000-0000-4000-8000-0000000000c1', 'fallo_prueba', 'x', false, 'w-a', 1)$$,
  'analisis_posesion_perdida%', 'ni cierra su intento');
select lives_ok($$select public.reintentar_analisis('11600000-0000-4000-8000-0000000000c1', 'fallo_prueba', 'x', false, 'w-b', 1)$$,
  'w-b registra el fallo de su intento');
reset role;
select ok((select estado = 'pendiente' and error_codigo = 'fallo_prueba' and intento = 1
                  and disponible_en > now()
             from public.analisis where id = '11600000-0000-4000-8000-0000000000c1'),
  'y la corrida vuelve a pendiente con backoff y el intento consumido');
set local role qtpillo_worker;
select throws_like($$select public.completar_analisis('11600000-0000-4000-8000-0000000000c1', 'w-b', 1)$$,
  'analisis_posesion_perdida%', 'una corrida que ya no esta en_proceso tampoco es de quien la tuvo');
select throws_like($$select public.completar_analisis('11600000-0000-4000-8000-0000000000c1')$$,
  'analisis_no_en_proceso%', 'y sin identidad conserva el error de antes');
reset role;

-- Fuera de liberar_analisis, en_proceso -> pendiente no es una transicion.
update public.analisis set disponible_en = now() - interval '1 second'
 where id = '11600000-0000-4000-8000-0000000000c2';
set local role qtpillo_worker;
select is((select analisis_id from public.tomar_analisis('w-c')), '11600000-0000-4000-8000-0000000000c2'::uuid,
  'w-c toma la segunda corrida');
reset role;
select throws_like($$update public.analisis set estado = 'pendiente' where id = '11600000-0000-4000-8000-0000000000c2'$$,
  'transicion_no_permitida%', 'un UPDATE directo en_proceso -> pendiente se rechaza');

-- La marca de liberacion no abre la transicion a nadie mas: ni el worker ni una sesion
-- de Auth tienen UPDATE sobre analisis.estado, la fijen o no.
select set_config('qtpillo.analisis_liberacion', '11600000-0000-4000-8000-0000000000c2', true);
set local role qtpillo_worker;
select throws_ok($$update public.analisis set estado = 'pendiente' where id = '11600000-0000-4000-8000-0000000000c2'$$,
  '42501', null, 'qtpillo_worker no actualiza analisis.estado aunque fije la marca de liberacion');
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub":"11600000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$update public.analisis set estado = 'pendiente' where id = '11600000-0000-4000-8000-0000000000c2'$$,
  '42501', null, 'authenticated tampoco');
reset role; set local request.jwt.claims to '';
select set_config('qtpillo.analisis_liberacion', '', true);

-- =============================================================================
-- 4. Recuperacion de colgadas
-- =============================================================================
select ok(pg_get_functiondef('public.recuperar_analisis_colgados(interval)'::regprocedure) ilike '%for update skip locked%',
  'recuperar_analisis_colgados selecciona con FOR UPDATE SKIP LOCKED');
update public.analisis set latido_en = now() - interval '1 hour', tomado_en = now() - interval '1 hour'
 where id = '11600000-0000-4000-8000-0000000000c2';
select ok(public.recuperar_analisis_colgados() >= 1, 'recupera la corrida sin latido');
select ok((select estado = 'pendiente' and error_codigo = 'worker_sin_latido'
             from public.analisis where id = '11600000-0000-4000-8000-0000000000c2'),
  'y la deja pendiente con worker_sin_latido');
set local role qtpillo_worker;
select is(public.latir_analisis('11600000-0000-4000-8000-0000000000c2', 'w-c', 1), false,
  'el worker que la tenia se entera al latir: false');
reset role;

-- =============================================================================
-- 5. Limites por rol
-- =============================================================================
create function pg_temp.config_rol(p_rol text, p_param text) returns text
language sql stable as $f$
  select split_part(c, '=', 2) from pg_roles r, unnest(r.rolconfig) c
   where r.rolname = p_rol and split_part(c, '=', 1) = p_param
$f$;
select is(pg_temp.config_rol('qtpillo_api', 'statement_timeout'), '15s', 'qtpillo_api: statement_timeout 15 s');
select is(pg_temp.config_rol('qtpillo_worker', 'statement_timeout'), '60s', 'qtpillo_worker: 60 s');
select is(pg_temp.config_rol('qtpillo_simulador', 'statement_timeout'), '60s', 'qtpillo_simulador: 60 s');
select is(pg_temp.config_rol('qtpillo_api', 'idle_in_transaction_session_timeout'), '60s',
  'qtpillo_api: idle_in_transaction_session_timeout 60 s');
select is(pg_temp.config_rol('qtpillo_worker', 'idle_in_transaction_session_timeout'), '60s', 'qtpillo_worker: 60 s');
select is(pg_temp.config_rol('qtpillo_simulador', 'idle_in_transaction_session_timeout'), '60s', 'qtpillo_simulador: 60 s');

-- =============================================================================
-- 6. Retencion por lotes
-- =============================================================================
select ok(pg_get_functiondef('public.ejecutar_retencion(boolean)'::regprocedure) ilike '%limit v_lote%',
  'ejecutar_retencion acota cada politica por lote');
select ok(pg_get_functiondef('public.ejecutar_retencion(boolean)'::regprocedure) ilike '%purgar_huerfanos_storage(1000)%',
  'y delega los huerfanos en purgar_huerfanos_storage');
select ok((select public.ejecutar_retencion(true) ?& array['simulado','ejecutado_en','expediente','pii_perfil']),
  'ejecutar_retencion(true) conserva su salida');

-- =============================================================================
-- 7. Indices de claves foraneas
-- =============================================================================
select is(
  array(select i from unnest(array['clasificaciones_analisis_idx','decisiones_score_idx',
                                   'senales_antifraude_evidencia_idx','vehiculos_reporte_evidencia_idx',
                                   'analisis_perfil_idx','scores_perfil_idx',
                                   'dataset_muestras_evidencia_idx','custodia_eventos_clave_firma_idx',
                                   'mcp_oauth_codigos_client_idx','mcp_oauth_grants_client_idx']) i
         where to_regclass('public.' || i) is null and to_regclass('antifraude.' || i) is null),
  array[]::text[], 'existen los indices de las claves foraneas recorridas');
select is(
  (select count(*)::int from pg_indexes
    where schemaname = 'public' and tablename = 'clasificaciones' and indexname = 'clasificaciones_analisis_idx'
      and indexdef like '%(analisis_id, reporte_id)%'), 1,
  'clasificaciones_analisis_idx cubre la clave compuesta (analisis_id, reporte_id)');

-- Las variantes del simulador siguen resolviendo sus llamadas a las funciones de la cola.
select ok(pg_get_functiondef('public.latir_analisis_simulado(uuid)'::regprocedure) like '%public.latir_analisis(p_analisis_id)%',
  'latir_analisis_simulado llama a latir_analisis sin identidad');
select ok(to_regprocedure('public.reintentar_analisis(uuid,text,text,boolean)') is null,
  'reintentar_analisis(uuid,text,text,boolean) ya no existe: las llamadas posicionales usan la firma nueva');
select ok(to_regprocedure('public.completar_analisis(uuid)') is null, 'ni completar_analisis(uuid)');
select ok(to_regprocedure('public.marcar_analisis_incompleto(uuid,text,text)') is null,
  'ni marcar_analisis_incompleto(uuid,text,text)');
select ok(to_regprocedure('public.marcar_analisis_incompleto_definitivo(uuid,text,text)') is null,
  'ni marcar_analisis_incompleto_definitivo(uuid,text,text)');

select * from finish();
rollback;
