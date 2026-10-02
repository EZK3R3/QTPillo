-- =============================================================================
-- QTPillo · test 118 · envío manual de avisos salientes
-- Cubre CA-avisos-envio-manual · valida lote 118
-- Garantia: registrar_intervencion_manual deja una fila append-only con actor/
-- hora/resultado y NO toca avisos_salientes.intentos; el historial distingue el
-- origen auto (avisos_intentos) del manual (intervenciones); un fallo manual
-- conserva el estado recuperable; las estadisticas del periodo agregan por
-- destino y causa; anon no lee y las tablas son append-only.
-- =============================================================================
begin;
select plan(19);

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
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return 'ERROR ' || sqlstate || ': ' || sqlerrm;
  end;
end $f$;

-- Roles de prueba: un validador dueño del reporte.
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', '58000000-0000-4000-8000-0000000000b1',
        'authenticated', 'authenticated', 'manual@t118.test', now(), now())
on conflict (id) do nothing;
update public.perfiles set rol = 'validador' where id = '58000000-0000-4000-8000-0000000000b1';

do $$
declare v_reporte uuid;
begin
  insert into public.reportes (autor_id, origen_captura, reporte_externo_id, ubicacion,
                              aviso_legal_id, consentimiento_hash)
  select '58000000-0000-4000-8000-0000000000b1', 'live', 't118',
         extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
         a.id, a.sha256
    from public.avisos_legales a where a.vigente_hasta is null limit 1
  returning id into v_reporte;
  perform set_config('qtpillo.t118_reporte', v_reporte::text, true);
end $$;

-- =============================================================================
-- 1. causa_visible_desde
-- =============================================================================
select is(public.causa_visible_desde('timeout after 5000ms'), 'timeout', 'timeout se normaliza');
select is(public.causa_visible_desde('error_red'), 'red', 'error de red se normaliza');
select is(public.causa_visible_desde('api_key=xxx secreta'), 'desconocido', 'un error con secreto cae en desconocido');
select is(public.causa_visible_desde(null), 'desconocido', 'sin error es desconocido');

-- =============================================================================
-- 2. Aviso con 3 automaticos agotados, luego intervencion manual recuperadora
-- =============================================================================
do $$
declare
  v_reporte uuid := current_setting('qtpillo.t118_reporte')::uuid;
  v_aviso jsonb;
  v1 jsonb; v2 jsonb; v3 jsonb;
begin
  v_aviso := public.crear_aviso(v_reporte, 21, 'QTP-2026-000118', 'aprobado',
    '{"sobre":{"version":1,"aviso_id":"20000000-0000-4000-8000-0000000000c1","numero_expediente":"QTP-2026-000123","estado_notificado":"aprobado","decidido_en":"2026-10-01T12:30:00Z"},"recomendacion":{"disponible":"no_disponible"},"decision":{"accion":"aprobar","decidido_en":"2026-10-01T12:29:00Z"},"vehiculo":{"disponible":"no_disponible"},"integridad":{"evento_id":7,"secuencia":3,"hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}}'::jsonb,
    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'c2ln', 'kid-1',
    'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd', 'mock', null);
  perform set_config('qtpillo.t118_aviso', v_aviso ->> 'aviso_id', true);
  v1 := public.registrar_intento((v_aviso ->> 'aviso_id')::uuid, 500, false, 'destino_no_disponible');
  v2 := public.registrar_intento((v_aviso ->> 'aviso_id')::uuid, 500, false, 'destino_no_disponible');
  v3 := public.registrar_intento((v_aviso ->> 'aviso_id')::uuid, 500, false, 'destino_no_disponible');
  perform set_config('qtpillo.t118_auto', (v3 ->> 'resultado') || ':' || (v3 ->> 'intentos'), true);
end $$;

select is(current_setting('qtpillo.t118_auto'), 'no_enviado:3', 'tres fallos automaticos cierran en no_enviado');

-- La intervencion manual recupera el aviso sin tocar `intentos`.
do $$
declare
  v_aviso uuid := current_setting('qtpillo.t118_aviso')::uuid;
  r jsonb;
begin
  r := public.registrar_intervencion_manual(v_aviso, '30000000-0000-4000-8000-000000000010', 'reintentar',
    '58000000-0000-4000-8000-0000000000b1', 'validador', true, 200, null, null);
  perform set_config('qtpillo.t118_res', (r ->> 'resultado') || ':' || (r ->> 'intentos'), true);
  perform set_config('qtpillo.t118_inter', (select count(*)::text from public.avisos_intervenciones_manuales
                                            where aviso_id = v_aviso), true);
  perform set_config('qtpillo.t118_actor', (select actor_rol || ':' || (http_status::text)
                                            from public.avisos_intervenciones_manuales where aviso_id = v_aviso), true);
end $$;

select is(current_setting('qtpillo.t118_res'), 'enviado:3', 'el exito manual mueve a enviado sin tocar intentos');
select is(current_setting('qtpillo.t118_inter'), '1', 'queda una fila de intervencion');
select is(current_setting('qtpillo.t118_actor'), 'validador:200', 'la intervencion guarda actor y resultado');

-- El historial distingue los tres automaticos del manual.
do $$
declare v_aviso uuid := current_setting('qtpillo.t118_aviso')::uuid;
begin
  perform set_config('qtpillo.t118_hist_auto',
    (select count(*)::text from public.historial_aviso(v_aviso) h where h.origen = 'auto'), true);
  perform set_config('qtpillo.t118_hist_manual',
    (select count(*)::text from public.historial_aviso(v_aviso) h where h.origen = 'manual'), true);
  perform set_config('qtpillo.t118_hist_actor',
    (select h.actor_sub from public.historial_aviso(v_aviso) h where h.origen = 'manual'), true);
end $$;

select is(current_setting('qtpillo.t118_hist_auto'), '3', 'el historial conserva los 3 intentos automaticos');
select is(current_setting('qtpillo.t118_hist_manual'), '1', 'el historial distingue 1 intervencion manual');
select is(current_setting('qtpillo.t118_hist_actor'), '58000000-0000-4000-8000-0000000000b1', 'el historial manual trae al actor');

-- =============================================================================
-- 3. Un fallo manual NO borra el historial ni incrementa intentos
-- =============================================================================
do $$
declare
  v_reporte uuid := current_setting('qtpillo.t118_reporte')::uuid;
  v_aviso jsonb;
  r jsonb;
begin
  v_aviso := public.crear_aviso(v_reporte, 22, 'QTP-2026-000119', 'rechazado',
    '{"sobre":{"version":1,"aviso_id":"20000000-0000-4000-8000-0000000000c2","numero_expediente":"QTP-2026-000123","estado_notificado":"rechazado","decidido_en":"2026-10-01T12:30:00Z"},"recomendacion":{"disponible":"no_disponible"},"decision":{"accion":"rechazar","decidido_en":"2026-10-01T12:29:00Z"},"vehiculo":{"disponible":"no_disponible"},"integridad":{"evento_id":8,"secuencia":4,"hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}}'::jsonb,
    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'c2ln', 'kid-1',
    'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd', 'mock', null);
  r := public.registrar_intervencion_manual((v_aviso ->> 'aviso_id')::uuid, null, 'enviar',
    '58000000-0000-4000-8000-0000000000b1', 'validador', false, 500, 'destino_no_disponible', 'destino_no_disponible');
  perform set_config('qtpillo.t118_fallo', (r ->> 'resultado') || ':' || (r ->> 'intentos'), true);
  perform set_config('qtpillo.t118_fallo_causa',
    (select causa_visible from public.avisos_intervenciones_manuales
      where aviso_id = (v_aviso ->> 'aviso_id')::uuid), true);
end $$;

select is(current_setting('qtpillo.t118_fallo'), 'pendiente:0', 'un fallo manual conserva el aviso (intentos intactos)');
select is(current_setting('qtpillo.t118_fallo_causa'), 'destino_no_disponible', 'el fallo manual guarda la causa');

-- =============================================================================
-- 4. Estadisticas del periodo
-- =============================================================================
do $$
declare v jsonb;
begin
  v := public.estadisticas_avisos(now() - interval '1 hour', now() + interval '1 hour');
  perform set_config('qtpillo.t118_stats_enviados', (v ->> 'enviados'), true);
  perform set_config('qtpillo.t118_stats_keys', (select string_agg(k, ',' order by k) from jsonb_object_keys(v) k), true);
  perform set_config('qtpillo.t118_stats_destino', (v -> 'por_destino' -> 0 ->> 'destino'), true);
end $$;

select is(current_setting('qtpillo.t118_stats_enviados'), '1', 'las estadisticas del periodo cuentan el enviado manual');
select is(current_setting('qtpillo.t118_stats_keys'), 'enviados,fallidos,pendientes,por_causa,por_destino', 'estadisticas con las cinco claves');
select is(current_setting('qtpillo.t118_stats_destino'), 'mock', 'el desglose por destino agrupa el aviso');

-- =============================================================================
-- 5. RLS y append-only
-- =============================================================================
select ok(
  pg_temp.como('anon', null, 'select count(*)::text from public.avisos_intervenciones_manuales') like 'ERROR%',
  'anon no lee las intervenciones manuales'
);
select ok(
  pg_temp.como('authenticated', '58000000-0000-4000-8000-0000000000b1',
    'select count(*)::text from public.avisos_intervenciones_manuales') ~ '^[0-9]+$',
  'un validador lee las intervenciones manuales'
);
select ok(
  pg_temp.como('postgres', null,
    format('update public.avisos_intervenciones_manuales set ok = true where aviso_id = %L',
           current_setting('qtpillo.t118_aviso'))) like 'ERROR%',
  'una intervencion no se puede modificar (append-only)'
);

select * from finish();
rollback;
