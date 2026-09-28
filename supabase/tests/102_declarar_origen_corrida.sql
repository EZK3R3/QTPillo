-- =============================================================================
-- QTPillo · prueba 102 · la corrida declara su origen efectivo (real/simulado)
-- Cubre CA-origen-dato-metricas · valida lote 102
-- Garantia: una corrida en_proceso declara su origen apenas lo conoce con el RPC
-- declarar_origen_analisis (solo `real`; declare-once; no reetiqueta); una corrida
-- reservada para simulacion permanece siempre simulada; el reintento conserva el
-- origen declarado; las metricas oficiales siguen contando solo corridas reales y
-- ninguna corrida historica cambia.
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
select * from no_plan();

-- q() y q_como() devuelven el resultado como texto o 'ERROR <sqlstate>: <mensaje>'.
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

-- ── Identidades ─────────────────────────────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','10200000-0000-4000-8000-000000000001','authenticated','authenticated','t102@qtpillo.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','10200000-0000-4000-8000-000000000002','authenticated','authenticated','admin102@qtpillo.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'administrador' where id = '10200000-0000-4000-8000-000000000002';

-- Cualquier corrida pendiente ajena a la prueba se aparta.
update public.analisis set disponible_en = now() + interval '1 day' where estado = 'pendiente';

-- Línea base de las métricas de cobertura (antes de las fixtures).
create temp table t102_antes on commit drop as
  select corridas_totales, corridas_reales, corridas_simuladas from public.v_cobertura_metricas;

-- Helper: reporte + corrida. `p_en_proceso` la deja tomable/en curso.
create function pg_temp.corrida(
  p_reporte uuid, p_autor uuid, p_origen text, p_en_proceso boolean default true)
returns uuid language plpgsql as $$
declare
  v_ana uuid;
begin
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
  values (p_reporte, p_autor,
    extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null));
  insert into public.analisis (reporte_id, version, origen_dato)
  values (p_reporte, 1, p_origen::public.origen_dato)
  returning id into v_ana;
  if p_en_proceso then
    update public.analisis set estado = 'en_proceso', worker_id = 'w-t102' where id = v_ana;
  end if;
  return v_ana;
end $$;

-- =============================================================================
-- 1. Estructura, firma y privilegios
-- =============================================================================
select ok(to_regprocedure('public.declarar_origen_analisis(uuid,public.origen_dato)') is not null,
  'existe public.declarar_origen_analisis(uuid, public.origen_dato)');
select is((select prosecdef from pg_proc
            where oid = 'public.declarar_origen_analisis(uuid,public.origen_dato)'::regprocedure), true,
  'declarar_origen_analisis es SECURITY DEFINER');
select has_trigger('public', 'analisis', 'trg_analisis_origen_inmutable',
  'existe el trigger de inmutabilidad del origen');

select is(pg_temp.puede('qtpillo_worker', 'public.declarar_origen_analisis(uuid,public.origen_dato)'), true,
  'qtpillo_worker ejecuta la declaracion');
select is(pg_temp.puede(r.rol, 'public.declarar_origen_analisis(uuid,public.origen_dato)'), false,
  r.rol || ' no ejecuta la declaracion')
  from (values ('qtpillo_simulador'), ('qtpillo_api'), ('authenticated'), ('anon')) as r(rol);

-- =============================================================================
-- 2. Declaración real: declare-once, solo en_proceso, solo real
-- =============================================================================
select set_config('qtpillo.t102_real',
  pg_temp.corrida('10200000-0000-4000-8000-0000000000a1',
                  '10200000-0000-4000-8000-000000000001', 'simulado')::text, false);

set local role qtpillo_worker;
select lives_ok(
  $$select public.declarar_origen_analisis(current_setting('qtpillo.t102_real')::uuid, 'real')$$,
  'el worker declara real una corrida simulada en_proceso');
reset role;
select is((select origen_dato from public.analisis where id = current_setting('qtpillo.t102_real')::uuid),
  'real'::public.origen_dato, 'la corrida queda real');

-- Segunda declaración (real y simulado) es no-op idempotente.
set local role qtpillo_worker;
select lives_ok(
  $$select public.declarar_origen_analisis(current_setting('qtpillo.t102_real')::uuid, 'real')$$,
  'una segunda declaracion real es no-op sin error');
select lives_ok(
  $$select public.declarar_origen_analisis(current_setting('qtpillo.t102_real')::uuid, 'simulado')$$,
  'declarar simulado sobre una corrida real es no-op sin error');
reset role;
select is((select origen_dato from public.analisis where id = current_setting('qtpillo.t102_real')::uuid),
  'real'::public.origen_dato, 'el origen real no se reetiqueta');

-- Falla temprana: una corrida pendiente no anticipa real.
select set_config('qtpillo.t102_pend',
  pg_temp.corrida('10200000-0000-4000-8000-0000000000a2',
                  '10200000-0000-4000-8000-000000000001', 'simulado', false)::text, false);
set local role qtpillo_worker;
select throws_like(
  $$select public.declarar_origen_analisis(current_setting('qtpillo.t102_pend')::uuid, 'real')$$,
  '%analisis_no_en_proceso%', 'una corrida pendiente no declara su origen');
reset role;
select is((select origen_dato from public.analisis where id = current_setting('qtpillo.t102_pend')::uuid),
  'simulado'::public.origen_dato, 'y permanece simulada');

set local role qtpillo_worker;
select throws_like(
  $$select public.declarar_origen_analisis(gen_random_uuid(), 'real')$$,
  '%analisis_inexistente%', 'una corrida inexistente falla con analisis_inexistente');
reset role;

-- =============================================================================
-- 3. Inmutabilidad: real nunca vuelve a simulado (trigger)
-- =============================================================================
select throws_like(
  $$update public.analisis set origen_dato = 'simulado'
     where id = current_setting('qtpillo.t102_real')::uuid$$,
  '%analisis_origen_inmutable%', 'un UPDATE real -> simulado se rechaza');
select is((select origen_dato from public.analisis where id = current_setting('qtpillo.t102_real')::uuid),
  'real'::public.origen_dato, 'la corrida sigue real tras el intento');

-- Un UPDATE sin cambio de origen no molesta a la guardia.
select lives_ok(
  $$update public.analisis set origen_dato = 'real'
     where id = current_setting('qtpillo.t102_real')::uuid$$,
  'un UPDATE con el mismo valor es no-op');

-- =============================================================================
-- 4. Simulador blindado: jamás queda real por ninguna vía
-- =============================================================================
-- Una pendiente del worker que nació real se reserva: pasa a simulada.
select set_config('qtpillo.t102_sim',
  pg_temp.corrida('10200000-0000-4000-8000-0000000000a3',
                  '10200000-0000-4000-8000-000000000001', 'real', false)::text, false);
set local role authenticated;
set local request.jwt.claims to '{"sub":"10200000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok(
  $$select public.reservar_analisis_simulacion(current_setting('qtpillo.t102_sim')::uuid)$$,
  'la administracion reserva una corrida pendiente del worker');
reset role; set local request.jwt.claims to '';
select is((select origen_dato from public.analisis where id = current_setting('qtpillo.t102_sim')::uuid),
  'simulado'::public.origen_dato, 'la corrida reservada queda simulada aunque naciera real');

-- El worker la toma para el simulador no aplica; la toma el simulador.
select is((select consumidor::text from public.analisis where id = current_setting('qtpillo.t102_sim')::uuid),
  'simulador', 'la corrida queda reservada al simulador');
select is(pg_temp.q_como('qtpillo_simulador',
            $$select analisis_id::text from public.tomar_analisis_simulado('sim_t102')$$),
  current_setting('qtpillo.t102_sim'), 'el simulador la toma');
select is((select estado from public.analisis where id = current_setting('qtpillo.t102_sim')::uuid),
  'en_proceso'::public.estado_analisis, 'y queda en_proceso');

-- El worker no declara real una corrida reservada; el simulador no puede ejecutar el RPC.
set local role qtpillo_worker;
select throws_like(
  $$select public.declarar_origen_analisis(current_setting('qtpillo.t102_sim')::uuid, 'real')$$,
  '%analisis_simulada_no_real%', 'el worker no declara real una corrida reservada');
reset role;
select is(left(pg_temp.q_como('qtpillo_simulador',
            $$select public.declarar_origen_analisis('10200000-0000-4000-8000-0000000000a3'::uuid, 'real')::text$$), 11),
  'ERROR 42501', 'el simulador no ejecuta declarar_origen_analisis');
select throws_like(
  $$update public.analisis set origen_dato = 'real'
     where id = current_setting('qtpillo.t102_sim')::uuid$$,
  '%analisis_simulada_no_real%', 'un UPDATE directo a real sobre la reservada se rechaza');
select is((select origen_dato from public.analisis where id = current_setting('qtpillo.t102_sim')::uuid),
  'simulado'::public.origen_dato, 'la corrida reservada sigue simulada');

-- =============================================================================
-- 5. El reintento conserva el origen declarado
-- =============================================================================
set local role qtpillo_worker;
select lives_ok(
  $$select public.reintentar_analisis(current_setting('qtpillo.t102_real')::uuid,
      'resultado_invalido', 'fallo inyectado por la prueba')$$,
  'la corrida real se reintenta');
reset role;
select is((select origen_dato from public.analisis where id = current_setting('qtpillo.t102_real')::uuid),
  'real'::public.origen_dato, 'el reintento conserva el origen real');
select is((select estado from public.analisis where id = current_setting('qtpillo.t102_real')::uuid),
  'pendiente'::public.estado_analisis, 'y vuelve a pendiente');
update public.analisis set disponible_en = now() - interval '1 second'
 where id = current_setting('qtpillo.t102_real')::uuid;
set local role qtpillo_worker;
select is((select analisis_id from public.tomar_analisis('w-t102-b')),
  current_setting('qtpillo.t102_real')::uuid, 'el segundo intento la toma de nuevo');
reset role;
select is((select origen_dato from public.analisis where id = current_setting('qtpillo.t102_real')::uuid),
  'real'::public.origen_dato, 'y sigue real en el segundo intento');

-- =============================================================================
-- 6. Métricas oficiales: cuentan la real y excluyen la simulada; histórico intacto
-- =============================================================================
select is((select corridas_reales from public.v_cobertura_metricas),
  (select count(*) from public.analisis where origen_dato = 'real' and estado <> 'cancelado'),
  'corridas_reales = las corridas reales no canceladas');
select is((select corridas_simuladas from public.v_cobertura_metricas),
  (select count(*) from public.analisis where origen_dato = 'simulado' and estado <> 'cancelado'),
  'corridas_simuladas = las simuladas no canceladas');
select is((select corridas_reales from public.v_cobertura_metricas),
  (select corridas_reales + 1 from t102_antes),
  'la corrida declarada real suma exactamente una en las metricas oficiales');

-- Sin backfill: ninguna corrida histórica cambió su origen.
select is((select count(*)::int from public.analisis a
            where a.creado_en < (select min(creado_en) from public.analisis
                                  where id in (current_setting('qtpillo.t102_real')::uuid,
                                               current_setting('qtpillo.t102_sim')::uuid,
                                               current_setting('qtpillo.t102_pend')::uuid))
              and a.origen_dato <> 'simulado'), 0,
  'ninguna corrida anterior a la correccion quedo real (sin reetiquetado historico)');
select is((select corridas_simuladas from public.v_cobertura_metricas),
  (select corridas_simuladas + 2 from t102_antes),
  'las dos fixtures simuladas suman; la reservada que nacio real cuenta como simulada');
select is((select corridas_totales from public.v_cobertura_metricas),
  (select corridas_totales + 3 from t102_antes),
  'las tres fixtures estan dentro de la cobertura total');

select * from finish();
rollback;
