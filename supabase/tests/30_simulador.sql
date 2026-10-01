-- =============================================================================
-- QTPillo · test 30 · simulador aislado del pipeline real
-- Cubre E11 (sdd/reto1-bo-base-datos/spec) · valida lote 42
-- Garantia: qtpillo_simulador existe sin BYPASSRLS y sin heredar de qtpillo_worker; no
-- ejecuta la cola del worker ni registrar_acceso_evidencia; solo la persona
-- administradora reserva una corrida pendiente para simulacion; tomar_analisis() ignora
-- las corridas reservadas y tomar_analisis_simulado() solo toma esas; los envoltorios
-- rechazan corridas del worker; una corrida reservada no pasa a origen real; el
-- simulador escribe resultados solo sobre sus corridas en proceso, lee su perfil con
-- perfil_por_id() y no llega a decisiones, sellos, clientes ni configuraciones.
-- =============================================================================
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
-- Membresia y acceso a pgTAP se revierten con el ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'qtpillo_simulador') then
    execute 'grant qtpillo_simulador to postgres';
    execute 'grant usage on schema extensions to qtpillo_simulador';
  end if;
end
$$;
select plan(111);

-- q() y q_como() devuelven el resultado como texto o 'ERROR <sqlstate>: <mensaje>'; q_como()
-- ejecuta con el rol indicado y devuelve 'ERROR rol_inexistente' si el rol no existe.
-- puede() es NULL si el rol o la firma no existen.
create function pg_temp.q(p_sql text) returns text
language plpgsql as $f$
declare v text;
begin
  execute p_sql into v;
  return v;
exception when others then
  return 'ERROR ' || sqlstate || ': ' || sqlerrm;
end $f$;
create function pg_temp.q_como(p_rol text, p_sql text) returns text
language plpgsql as $f$
declare v text;
begin
  if not exists (select 1 from pg_roles where rolname = p_rol) then
    return 'ERROR rol_inexistente: ' || p_rol;
  end if;
  begin
    execute format('set local role %I', p_rol);
    -- INSERT, UPDATE o DELETE sin RETURNING no admiten INTO: se ejecutan y devuelven NULL.
    if p_sql ~* '^\s*(insert|update|delete)\M' and p_sql !~* '\mreturning\M' then
      execute p_sql;
    else
      execute p_sql into v;
    end if;
    reset role;
    return v;
  exception when others then
    return 'ERROR ' || sqlstate || ': ' || sqlerrm;
  end;
end $f$;
create function pg_temp.puede(p_rol text, p_firma text) returns boolean
language sql stable as $f$
  select case when to_regrole(p_rol) is null or to_regprocedure(p_firma) is null then null
              else has_function_privilege(p_rol::name, to_regprocedure(p_firma)::oid, 'EXECUTE') end
$f$;
grant execute on function pg_temp.q(text), pg_temp.puede(text, text) to public;

-- ── Identidades y cola ──────────────────────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','30000000-0000-4000-8000-000000000001','authenticated','authenticated','autor@t30.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','30000000-0000-4000-8000-000000000002','authenticated','authenticated','val@t30.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','30000000-0000-4000-8000-000000000003','authenticated','authenticated','admin@t30.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'validador'     where id = '30000000-0000-4000-8000-000000000002';
update public.perfiles set rol = 'administrador' where id = '30000000-0000-4000-8000-000000000003';

-- Cualquier corrida pendiente ajena a la prueba se aparta.
update public.analisis set disponible_en = now() + interval '1 day' where estado = 'pendiente';

insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
select v.id::uuid, '30000000-0000-4000-8000-000000000001',
       extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
       (select id from public.avisos_legales where vigente_hasta is null),
       (select sha256 from public.avisos_legales where vigente_hasta is null)
  from (values ('30000000-0000-4000-8000-0000000000a1'), ('30000000-0000-4000-8000-0000000000a2'),
               ('30000000-0000-4000-8000-0000000000a3'), ('30000000-0000-4000-8000-0000000000a4')) as v(id);

-- C1 se reservara: nace real y con la mayor prioridad. C2 y C4 son del worker; C3 ya esta en proceso.
insert into public.analisis (id, reporte_id, version, prioridad, origen_dato) values
  ('30000000-0000-4000-8000-0000000000c1', '30000000-0000-4000-8000-0000000000a1', 1, 0, 'real'),
  ('30000000-0000-4000-8000-0000000000c2', '30000000-0000-4000-8000-0000000000a2', 1, 1, 'real'),
  ('30000000-0000-4000-8000-0000000000c3', '30000000-0000-4000-8000-0000000000a3', 1, 2, 'real'),
  ('30000000-0000-4000-8000-0000000000c4', '30000000-0000-4000-8000-0000000000a4', 1, 5, 'real');
update public.analisis set estado = 'en_proceso', worker_id = 'w-t30-previo'
 where id = '30000000-0000-4000-8000-0000000000c3';
select set_config('qtpillo.t30_perfil',
  (select perfil_ejecucion_id::text from public.analisis where id = '30000000-0000-4000-8000-0000000000c1'), false);

-- =============================================================================
-- 1. El rol
-- =============================================================================
-- E11: el rol existe sin BYPASSRLS y no hereda de los roles del pipeline real
select has_role('qtpillo_simulador', 'existe el rol de conexion qtpillo_simulador');
select is((select rolbypassrls from pg_roles where rolname = 'qtpillo_simulador'), false,
  'sin BYPASSRLS: la RLS decide que filas del pipeline toca');
select is((select rolcanlogin from pg_roles where rolname = 'qtpillo_simulador'), true,
  'con LOGIN: es un proceso con credencial propia');
select is((select rolsuper from pg_roles where rolname = 'qtpillo_simulador'), false, 'y no es superusuario');
select is(pg_temp.q($$select pg_has_role('qtpillo_simulador', 'qtpillo_worker', 'MEMBER')::text$$), 'false',
  'no hereda los privilegios de qtpillo_worker');
select is(pg_temp.q($$select pg_has_role('qtpillo_simulador', 'qtpillo_api', 'MEMBER')::text$$), 'false',
  'ni los de qtpillo_api');

-- =============================================================================
-- 2. La corrida declara su consumidor
-- =============================================================================
select has_enum('public', 'consumidor_analisis', 'existe el enum public.consumidor_analisis');
select enum_has_labels('public', 'consumidor_analisis', array['worker','simulador'], 'con worker y simulador');
select has_column('public', 'analisis', 'consumidor', 'analisis declara su consumidor');
select col_not_null('public', 'analisis', 'consumidor', 'consumidor no admite NULL');
select is(pg_temp.q($$select consumidor::text from public.analisis where id = '30000000-0000-4000-8000-0000000000c2'$$),
  'worker', 'una corrida nace para el worker');
select is(pg_get_function_result(to_regprocedure('public.tomar_analisis_simulado(text)')),
  pg_get_function_result('public.tomar_analisis(text)'::regprocedure),
  'tomar_analisis_simulado devuelve las mismas columnas que tomar_analisis');
select is_definer('public', f.nombre::name, f.args, f.nombre || ' es SECURITY DEFINER')
  from (values ('tomar_analisis_simulado',             array['text']::name[]),
               ('latir_analisis_simulado',             array['uuid']::name[]),
               ('completar_analisis_simulado',         array['uuid']::name[]),
               ('reintentar_analisis_simulado',        array['uuid','text','text','boolean']::name[]),
               ('marcar_analisis_incompleto_simulado', array['uuid','text','text']::name[]),
               ('reservar_analisis_simulacion',        array['uuid']::name[])) as f(nombre, args);

-- =============================================================================
-- 3. EXECUTE
-- =============================================================================
-- E11: el simulador no ejecuta la cola del worker ni el acceso a evidencias
select is(pg_temp.puede('qtpillo_simulador', f), true, 'qtpillo_simulador ejecuta ' || f)
  from (values ('public.tomar_analisis_simulado(text)'), ('public.latir_analisis_simulado(uuid)'),
               ('public.completar_analisis_simulado(uuid)'),
               ('public.reintentar_analisis_simulado(uuid,text,text,boolean)'),
               ('public.marcar_analisis_incompleto_simulado(uuid,text,text)'),
               ('antifraude.perfil_por_id(uuid)')) as v(f);
select is(pg_temp.puede('qtpillo_simulador', f), false, 'qtpillo_simulador no ejecuta ' || f)
  from (values ('public.tomar_analisis(text)'), ('public.latir_analisis(uuid,text,integer)'),
               ('public.completar_analisis(uuid,text,integer)'),
               ('public.reintentar_analisis(uuid,text,text,boolean,text,integer)'),
               ('public.marcar_analisis_incompleto(uuid,text,text,text,integer)'),
               ('public.liberar_analisis(uuid,text,integer)'), ('public.cancelar_analisis(uuid)'),
               ('public.registrar_acceso_evidencia(uuid,text)'),
               ('public.neuralmask_derivada_valida(uuid,uuid)'),
               ('public.reservar_analisis_simulacion(uuid)')) as v(f);
select is(pg_temp.puede(r.rol, f.firma), false, r.rol || ' no ejecuta ' || f.firma)
  from (values ('qtpillo_worker'), ('qtpillo_api'), ('authenticated'), ('anon')) as r(rol)
 cross join (values ('public.tomar_analisis_simulado(text)'), ('public.latir_analisis_simulado(uuid)'),
                    ('public.completar_analisis_simulado(uuid)'),
                    ('public.reintentar_analisis_simulado(uuid,text,text,boolean)'),
                    ('public.marcar_analisis_incompleto_simulado(uuid,text,text)')) as f(firma);
select is(pg_temp.puede('authenticated', 'public.reservar_analisis_simulacion(uuid)'), true,
  'authenticated ejecuta reservar_analisis_simulacion: la guarda de administracion esta dentro');
select is(pg_temp.puede(r, 'public.reservar_analisis_simulacion(uuid)'), false, r || ' no ejecuta reservar_analisis_simulacion')
  from (values ('anon'), ('qtpillo_worker'), ('qtpillo_api')) as v(r);

-- =============================================================================
-- 4. Reservar es de la persona administradora
-- =============================================================================
-- E11: reservar solo administrador; solo pendiente del worker
set local role authenticated;
set local request.jwt.claims to '{"sub":"30000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select public.reservar_analisis_simulacion('30000000-0000-4000-8000-0000000000c1')$$,
  '42501', null, 'un validador no reserva corridas para simulacion');
select throws_like($$select public.reservar_analisis_simulacion('30000000-0000-4000-8000-0000000000c1')$$,
  '%reservar_analisis_simulacion_no_autorizado%', 'con el codigo reservar_analisis_simulacion_no_autorizado');
reset role; set local request.jwt.claims to '';

set local role authenticated;
set local request.jwt.claims to '{"sub":"30000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select public.reservar_analisis_simulacion('30000000-0000-4000-8000-0000000000c1')$$,
  '42501', null, 'un ciudadano tampoco');
reset role; set local request.jwt.claims to '';

set local role authenticated;
set local request.jwt.claims to '{"sub":"30000000-0000-4000-8000-000000000003","role":"authenticated"}';
select lives_ok($$select public.reservar_analisis_simulacion('30000000-0000-4000-8000-0000000000c1')$$,
  'la persona administradora reserva una corrida pendiente del worker');
select throws_ok($$select public.reservar_analisis_simulacion('30000000-0000-4000-8000-0000000000c1')$$,
  '22023', null, 'una corrida ya reservada no se reserva otra vez');
select throws_ok($$select public.reservar_analisis_simulacion('30000000-0000-4000-8000-0000000000c3')$$,
  '22023', null, 'una corrida en proceso no es reservable');
select throws_like($$select public.reservar_analisis_simulacion('30000000-0000-4000-8000-0000000000c3')$$,
  '%analisis_no_reservable%', 'con el codigo analisis_no_reservable');
select throws_ok($$select public.reservar_analisis_simulacion(gen_random_uuid())$$,
  'P0002', null, 'una corrida inexistente falla con P0002');
select throws_like($$select public.reservar_analisis_simulacion(gen_random_uuid())$$,
  '%analisis_inexistente%', 'con el codigo analisis_inexistente');
reset role; set local request.jwt.claims to '';

select is(pg_temp.q($$select consumidor::text from public.analisis where id = '30000000-0000-4000-8000-0000000000c1'$$),
  'simulador', 'la corrida reservada queda para el simulador');
select is((select origen_dato from public.analisis where id = '30000000-0000-4000-8000-0000000000c1'),
  'simulado'::public.origen_dato, 'y queda declarada simulada aunque naciera real');
select is((select estado from public.analisis where id = '30000000-0000-4000-8000-0000000000c1'),
  'pendiente'::public.estado_analisis, 'y sigue pendiente');
select is((select count(*)::int from public.auditoria_log
            where accion = 'analisis.reservado_simulacion'
              and (objeto_id = '30000000-0000-4000-8000-0000000000c1'
                   or reporte_id = '30000000-0000-4000-8000-0000000000a1')), 1,
  'la reserva queda en auditoria_log');

-- E11: una reservada no pasa a real ni vuelve al worker
set local role qtpillo_worker;
select throws_like(
  $$update public.analisis set origen_dato = 'real' where id = '30000000-0000-4000-8000-0000000000c1'$$,
  '%analisis_simulada_no_real%', 'una corrida reservada no pasa a origen real, ni por el worker');
reset role;
select throws_ok(
  $$update public.analisis set consumidor = 'worker' where id = '30000000-0000-4000-8000-0000000000c1'$$,
  'P0001', null, 'una corrida reservada no vuelve al worker');

-- =============================================================================
-- 5. Toma de corridas
-- =============================================================================
-- E11: tomar_analisis ignora reservas; tomar_analisis_simulado solo toma reservas
set local role qtpillo_worker;
select is((select analisis_id from public.tomar_analisis('w-t30')), '30000000-0000-4000-8000-0000000000c2'::uuid,
  'tomar_analisis entrega la corrida del worker aunque la reservada tenga mas prioridad');
reset role;
select is((select estado from public.analisis where id = '30000000-0000-4000-8000-0000000000c1'),
  'pendiente'::public.estado_analisis, 'la corrida reservada sigue pendiente');

select is(left(pg_temp.q_como('qtpillo_simulador', $$select count(*)::text from public.tomar_analisis('sim_t30')$$), 11),
  'ERROR 42501', 'el simulador no ejecuta tomar_analisis()');
select ok(pg_temp.q_como('qtpillo_simulador', $$select count(*)::text from public.tomar_analisis_simulado('Sim T30!')$$)
          like 'ERROR 22023:%simulador_id_invalido%',
  'tomar_analisis_simulado exige un identificador en minusculas, digitos, guion o guion bajo');
select is(pg_temp.q_como('qtpillo_simulador', $$select analisis_id::text from public.tomar_analisis_simulado('sim_t30')$$),
  '30000000-0000-4000-8000-0000000000c1', 'tomar_analisis_simulado toma la corrida reservada');
select is((select worker_id from public.analisis where id = '30000000-0000-4000-8000-0000000000c1'),
  'simulador:sim_t30', 'y la marca con worker_id simulador:<id>');
select is((select estado from public.analisis where id = '30000000-0000-4000-8000-0000000000c1'),
  'en_proceso'::public.estado_analisis, 'y la pasa a en_proceso');
select is(pg_temp.q_como('qtpillo_simulador', $$select count(*)::text from public.tomar_analisis_simulado('sim_t30')$$),
  '0', 'sin reservas pendientes devuelve 0 filas aunque el worker tenga corridas pendientes');

-- E11: los envoltorios rechazan corridas del worker
select ok(pg_temp.q_como('qtpillo_simulador',
            $$select public.latir_analisis_simulado('30000000-0000-4000-8000-0000000000c2')::text$$)
          like 'ERROR 42501:%analisis_no_simulado%',
  'latir_analisis_simulado rechaza la corrida del worker');
select ok(pg_temp.q_como('qtpillo_simulador',
            $$select public.completar_analisis_simulado('30000000-0000-4000-8000-0000000000c2')::text$$)
          like 'ERROR 42501:%analisis_no_simulado%',
  'completar_analisis_simulado tambien');
select ok(pg_temp.q_como('qtpillo_simulador',
            $$select public.reintentar_analisis_simulado('30000000-0000-4000-8000-0000000000c2', 'fallo_simulado', 'x')::text$$)
          like 'ERROR 42501:%analisis_no_simulado%',
  'reintentar_analisis_simulado tambien');
select ok(pg_temp.q_como('qtpillo_simulador',
            $$select public.marcar_analisis_incompleto_simulado('30000000-0000-4000-8000-0000000000c2', 'fallo_simulado', 'x')::text$$)
          like 'ERROR 42501:%analisis_no_simulado%',
  'marcar_analisis_incompleto_simulado tambien');
select is((select estado from public.analisis where id = '30000000-0000-4000-8000-0000000000c2'),
  'en_proceso'::public.estado_analisis, 'la corrida del worker sigue en proceso');
select is(pg_temp.q_como('qtpillo_simulador',
            $$select public.latir_analisis_simulado('30000000-0000-4000-8000-0000000000c1')::text$$),
  '', 'el simulador late su corrida reservada');

-- =============================================================================
-- 6. Lo que el simulador lee y escribe
-- =============================================================================
-- E11: solo corridas reservadas en proceso
select is(pg_temp.q_como('qtpillo_simulador',
            $$select count(*)::text from public.analisis where id = '30000000-0000-4000-8000-0000000000c1'$$),
  '1', 'el simulador lee su corrida reservada');
select is(pg_temp.q_como('qtpillo_simulador',
            $$select count(*)::text from public.analisis
               where id in ('30000000-0000-4000-8000-0000000000c2','30000000-0000-4000-8000-0000000000c4')$$),
  '0', 'y no ve las corridas del worker');
select is(pg_temp.q_como('qtpillo_simulador',
            $$select count(*)::text from public.reportes where id = '30000000-0000-4000-8000-0000000000a1'$$),
  '1', 'lee el reporte de su corrida en proceso');
select is(pg_temp.q_como('qtpillo_simulador',
            $$select count(*)::text from public.reportes where id = '30000000-0000-4000-8000-0000000000a2'$$),
  '0', 'pero no el de una corrida del worker');

select is(pg_temp.q_como('qtpillo_simulador',
            $$insert into public.analisis_etapas (analisis_id, etapa, orden, estado)
              values ('30000000-0000-4000-8000-0000000000c1', 'integridad', 1, 'ok')$$),
  null, 'escribe etapas de su corrida en proceso');
select is(left(pg_temp.q_como('qtpillo_simulador',
            $$insert into public.analisis_etapas (analisis_id, etapa, orden, estado)
              values ('30000000-0000-4000-8000-0000000000c2', 'integridad', 1, 'ok')$$), 11),
  'ERROR 42501', 'no escribe etapas de una corrida del worker');
select is(left(pg_temp.q_como('qtpillo_simulador',
            $$insert into antifraude.scores (analisis_id, reporte_id, perfil_ejecucion_id, score_bruto, score,
                umbral_bajo, umbral_alto, decision_umbral, agregacion, score_card)
              values ('30000000-0000-4000-8000-0000000000c2', '30000000-0000-4000-8000-0000000000a2',
                      current_setting('qtpillo.t30_perfil')::uuid, 99, 99, 40, 70, 'aceptar', '{}', '{}')$$), 11),
  'ERROR 42501', 'ni un score sobre una corrida no reservada');

select is(pg_temp.q_como('qtpillo_simulador',
            $$update public.analisis set pipeline_version = 'sim-t30'
               where id = '30000000-0000-4000-8000-0000000000c1'$$),
  null, 'fija pipeline_version de su corrida');
select is((select pipeline_version from public.analisis where id = '30000000-0000-4000-8000-0000000000c1'),
  'sim-t30', 'y el valor queda escrito');
select is(pg_temp.q_como('qtpillo_simulador',
            $$update public.analisis set pipeline_version = 'sim-t30'
               where id = '30000000-0000-4000-8000-0000000000c2'$$),
  null, 'un UPDATE sobre la corrida del worker no lanza error: la RLS filtra la fila...');
select is((select pipeline_version from public.analisis where id = '30000000-0000-4000-8000-0000000000c2'),
  null, '...y la corrida del worker sigue intacta');
select is(left(pg_temp.q_como('qtpillo_simulador',
            $$update public.analisis set origen_dato = 'real' where id = '30000000-0000-4000-8000-0000000000c1'$$), 11),
  'ERROR 42501', 'el simulador no declara origen_dato');

select is(pg_temp.q_como('qtpillo_simulador',
            $$select count(*)::text from antifraude.perfil_por_id(current_setting('qtpillo.t30_perfil')::uuid)$$),
  '1', 'lee el perfil de su corrida con perfil_por_id()');

-- E11: nada fuera del pipeline
select is(left(pg_temp.q_como('qtpillo_simulador', $$select count(*)::text from public.decisiones$$), 11),
  'ERROR 42501', 'el simulador no lee decisiones');
select is(left(pg_temp.q_como('qtpillo_simulador',
            $$insert into public.decisiones (reporte_id, validador_id, accion, motivo, categoria_motivo)
              values ('30000000-0000-4000-8000-0000000000a1', '30000000-0000-4000-8000-000000000002',
                      'devolver', 'el simulador quiere devolver este caso', 'datos_incompletos')$$), 11),
  'ERROR 42501', 'ni inserta decisiones: ninguna simulacion decide');
select is(left(pg_temp.q_como('qtpillo_simulador', $$select count(*)::text from public.sellos_tiempo$$), 11),
  'ERROR 42501', 'ni lee sellos_tiempo');
select is(left(pg_temp.q_como('qtpillo_simulador', $$select count(*)::text from public.clientes_integracion$$), 11),
  'ERROR 42501', 'ni clientes_integracion');
select is(left(pg_temp.q_como('qtpillo_simulador', $$select count(*)::text from public.configuraciones$$), 11),
  'ERROR 42501', 'ni configuraciones directas');
select is((select count(*)::int from pg_policies
            where 'qtpillo_simulador' = any(roles)
              and (schemaname = 'storage'
                   or tablename in ('decisiones','sellos_tiempo','clientes_integracion','configuraciones'))), 0,
  'ninguna politica abre al simulador Storage, decisiones, sellos, clientes ni configuraciones');
select is((select count(*)::int from pg_policies where 'qtpillo_simulador' = any(roles) and cmd in ('DELETE','ALL')), 0,
  'y ninguna le permite borrar');

-- =============================================================================
-- 7. Un reintento conserva la reserva
-- =============================================================================
-- E11
select is(pg_temp.q_como('qtpillo_simulador',
            $$select public.reintentar_analisis_simulado('30000000-0000-4000-8000-0000000000c1',
                'fallo_simulado', 'fallo inyectado por la prueba')::text$$),
  '', 'el simulador reintenta su corrida');
select is((select estado from public.analisis where id = '30000000-0000-4000-8000-0000000000c1'),
  'pendiente'::public.estado_analisis, 'la corrida vuelve a pendiente');
select is(pg_temp.q($$select consumidor::text from public.analisis where id = '30000000-0000-4000-8000-0000000000c1'$$),
  'simulador', 'y sigue reservada para el simulador');
update public.analisis set disponible_en = now() where id = '30000000-0000-4000-8000-0000000000c1';
set local role qtpillo_worker;
select is((select analisis_id from public.tomar_analisis('w-t30-b')), '30000000-0000-4000-8000-0000000000c4'::uuid,
  'tras el reintento, tomar_analisis sigue sin tocar la corrida reservada');
reset role;

select * from finish();
rollback;
