-- =============================================================================
-- QTPillo · test 70 · cobertura de metricas sin corridas canceladas
-- Valida la migracion 20260929000300_93_cobertura_sin_canceladas
-- Garantia: una corrida cancelada, que conserva el DEFAULT simulado de origen_dato
-- porque nunca se ejecuto, no cuenta en v_cobertura_metricas: ni en corridas_totales ni
-- en corridas_simuladas, y no baja pct_real; una corrida pendiente o real si cuenta;
-- reales + simuladas = totales; la vista conserva security_invoker y sus grants. Las
-- cifras se miden relativas al estado de partida, asi que la prueba vale sobre cualquier
-- base. Sin la migracion 93 las aserciones de la corrida cancelada fallan.
-- =============================================================================
begin;
select plan(12);

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', '70000000-0000-4000-8000-000000000001',
        'authenticated', 'authenticated', 't70@qtpillo.test', now(), now())
on conflict (id) do nothing;

-- reporte(id) crea un reporte con su corrida v1 pendiente (origen_dato por defecto).
create function pg_temp.reporte(p_id uuid) returns uuid
language plpgsql as $f$
declare v_ana uuid;
begin
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
  values (p_id, '70000000-0000-4000-8000-000000000001',
    extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null));
  insert into public.analisis (reporte_id, version) values (p_id, 1) returning id into v_ana;
  return v_ana;
end $f$;

-- Estado de partida.
create temp table t70_antes as select * from public.v_cobertura_metricas;

-- Una corrida pendiente, sin procedencia declarada, cuenta como simulada.
do $$ begin
  perform set_config('qtpillo.t70_pendiente', pg_temp.reporte('70000000-0000-4000-8000-0000000000a1')::text, true);
end $$;
select is((select origen_dato::text from public.analisis where id::text = current_setting('qtpillo.t70_pendiente')),
  'simulado', 'la corrida nace con el DEFAULT simulado');
select is((select corridas_totales - (select corridas_totales from t70_antes) from public.v_cobertura_metricas), 1::bigint,
  'la corrida pendiente cuenta en corridas_totales');
select is((select corridas_simuladas - (select corridas_simuladas from t70_antes) from public.v_cobertura_metricas), 1::bigint,
  'y en corridas_simuladas');

-- Al cancelarla deja de contar: no se ejecuto y no es real ni simulada.
select lives_ok($$select public.cancelar_analisis(current_setting('qtpillo.t70_pendiente')::uuid)$$,
  'cancelar_analisis cancela la corrida pendiente');
select is((select estado::text || '|' || origen_dato::text from public.analisis
            where id::text = current_setting('qtpillo.t70_pendiente')),
  'cancelado|simulado', 'la cancelada conserva el DEFAULT simulado');
select is((select corridas_totales from public.v_cobertura_metricas), (select corridas_totales from t70_antes),
  'la corrida cancelada no cuenta en corridas_totales');
select is((select corridas_simuladas from public.v_cobertura_metricas), (select corridas_simuladas from t70_antes),
  'ni en corridas_simuladas');
select is((select pct_real from public.v_cobertura_metricas), (select pct_real from t70_antes),
  'y no mueve pct_real');

-- Una corrida real, en cambio, cuenta como real.
do $$ declare v uuid; begin
  v := pg_temp.reporte('70000000-0000-4000-8000-0000000000a2');
  update public.analisis set origen_dato = 'real' where id = v;
end $$;
select is((select corridas_reales - (select corridas_reales from t70_antes) from public.v_cobertura_metricas), 1::bigint,
  'una corrida real no cancelada cuenta en corridas_reales');
select is((select corridas_reales + corridas_simuladas - corridas_totales from public.v_cobertura_metricas), 0::bigint,
  'reales + simuladas = totales sobre las corridas no canceladas');

-- Forma y seguridad de la vista.
select ok((select 'security_invoker=true' = any(reloptions) from pg_class
            where oid = 'public.v_cobertura_metricas'::regclass),
  'v_cobertura_metricas sigue siendo security_invoker');
select ok(has_table_privilege('authenticated', 'public.v_cobertura_metricas', 'SELECT')
          and has_table_privilege('qtpillo_worker', 'public.v_cobertura_metricas', 'SELECT')
          and has_table_privilege('qtpillo_api', 'public.v_cobertura_metricas', 'SELECT')
          and not has_table_privilege('anon', 'public.v_cobertura_metricas', 'SELECT'),
  'y conserva sus grants: authenticated, qtpillo_worker y qtpillo_api leen; anon no');

select * from finish();
rollback;
