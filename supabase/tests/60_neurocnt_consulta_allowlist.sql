-- =============================================================================
-- QTPillo · test 60 · allowlist normativa: administracion auditada y marca de prueba (lote 82)
-- Cubre CA-neurocnt-consulta · garantia: la allowlist solo se escribe por la RPC
-- auditada, el alta nace inactiva y sin verificar, la marca `simulada` es inmutable,
-- la definicion de una fuente usada queda congelada salvo `activa`, DELETE siempre
-- falla y ningun rechazo se audita como ok.
-- =============================================================================
begin;
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
select * from no_plan();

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
create function pg_temp.denegado(p_tabla text) returns text
language sql immutable as $f$
  select '^ERROR 42501: (permission denied for table|permiso denegado a la tabla) ' || p_tabla || '\M'
$f$;

-- ── Identidades ─────────────────────────────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','60000000-0000-4000-8000-000000000001','authenticated','authenticated','admin@t60.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','60000000-0000-4000-8000-000000000002','authenticated','authenticated','val@t60.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','60000000-0000-4000-8000-000000000003','authenticated','authenticated','ciu@t60.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'administrador' where id = '60000000-0000-4000-8000-000000000001';
update public.perfiles set rol = 'validador'     where id = '60000000-0000-4000-8000-000000000002';

-- =============================================================================
-- 1. Estructura y superficie
-- =============================================================================
select has_column('public','fuentes_normativas','simulada','fuentes_normativas.simulada');
select col_default_is('public','fuentes_normativas','simulada','false','una fuente nace no simulada');
select has_function('public','publicar_fuente_normativa', array['jsonb'],'via humana unica de la allowlist');
select ok(not has_table_privilege('service_role','public.fuentes_normativas','INSERT')
      and not has_table_privilege('service_role','public.fuentes_normativas','UPDATE')
      and not has_table_privilege('service_role','public.fuentes_normativas','DELETE'),
  'service_role no escribe la allowlist');
select is((select count(*)::int from pg_policies
            where (schemaname,tablename)=('public','fuentes_normativas') and cmd <> 'SELECT'), 0,
  'sin politicas de escritura en la allowlist');

-- =============================================================================
-- 2. Solo la administracion entra por la RPC
-- =============================================================================
select matches(pg_temp.como('authenticated','60000000-0000-4000-8000-000000000002',
  $$select public.publicar_fuente_normativa('{"op":"insertar","fuente":{"tipo":"ley","titulo":"x","dominio":"x.example.test","url_base":"https://x.example.test/ley","referencia_oficial":"r"}}'::jsonb)::text$$),
  '^ERROR 42501: fuente_no_autorizada', 'un validador no administra la allowlist');
select matches(pg_temp.como('authenticated','60000000-0000-4000-8000-000000000003',
  $$select public.publicar_fuente_normativa('{"op":"insertar","fuente":{"tipo":"ley","titulo":"x","dominio":"x.example.test","url_base":"https://x.example.test/ley","referencia_oficial":"r"}}'::jsonb)::text$$),
  '^ERROR 42501: fuente_no_autorizada', 'un ciudadano no administra la allowlist');

-- =============================================================================
-- 3. Alta, activacion y verificacion auditadas
-- =============================================================================
select set_config('request.jwt.claims','{"sub":"60000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"s60"}',true);
create temporary table t60_f1 as select public.publicar_fuente_normativa($j${
  "op":"insertar",
  "fuente":{"tipo":"ley","titulo":"Fuente 60","dominio":"normativa60.example.test",
            "url_base":"https://normativa60.example.test/ley","referencia_oficial":"Ref 60",
            "jurisdiccion":"co-60","vigente_desde":"2026-01-01","simulada":false}}$j$::jsonb) as id;
select matches((select id::text from t60_f1), '^[0-9a-f]{8}-', 'el alta devuelve el id de la fuente');
select is((select activa::text||'/'||verificada::text||'/'||simulada::text from public.fuentes_normativas where id=(select id from t60_f1)),
  'false/false/false', 'el alta nace inactiva, sin verificar y no simulada');
select is((select count(*)::int from public.auditoria_log
            where accion='neurocnt.fuente_insertada' and objeto_id=(select id from t60_f1) and actor_tipo='administrador'), 1,
  'el alta deja exactamente una entrada de auditoria');
select is((select detalle->>'sesion_id' from public.auditoria_log
            where accion='neurocnt.fuente_insertada' and objeto_id=(select id from t60_f1)), 's60',
  'la auditoria conserva la sesion del JWT');
select is((select detalle->'columnas'->'simulada'->>'nuevo' from public.auditoria_log
            where accion='neurocnt.fuente_insertada' and objeto_id=(select id from t60_f1)), 'false',
  'la auditoria del alta registra el valor de simulada');

select public.publicar_fuente_normativa(jsonb_build_object('op','actualizar','fuente_id',(select id::text from t60_f1),
  'esperado',(select jsonb_build_object('activa',activa,'verificada',verificada,'titulo',titulo,'dominio',dominio,'url_base',url_base,'referencia_oficial',referencia_oficial,'jurisdiccion',jurisdiccion,'vigente_desde',vigente_desde,'vigente_hasta',vigente_hasta) from public.fuentes_normativas where id=(select id from t60_f1)),
  'nuevo',(select jsonb_build_object('activa',true,'verificada',verificada,'titulo',titulo,'dominio',dominio,'url_base',url_base,'referencia_oficial',referencia_oficial,'jurisdiccion',jurisdiccion,'vigente_desde',vigente_desde,'vigente_hasta',vigente_hasta) from public.fuentes_normativas where id=(select id from t60_f1))));
select public.publicar_fuente_normativa(jsonb_build_object('op','actualizar','fuente_id',(select id::text from t60_f1),
  'esperado',(select jsonb_build_object('activa',activa,'verificada',verificada,'titulo',titulo,'dominio',dominio,'url_base',url_base,'referencia_oficial',referencia_oficial,'jurisdiccion',jurisdiccion,'vigente_desde',vigente_desde,'vigente_hasta',vigente_hasta) from public.fuentes_normativas where id=(select id from t60_f1)),
  'nuevo',(select jsonb_build_object('activa',activa,'verificada',true,'titulo',titulo,'dominio',dominio,'url_base',url_base,'referencia_oficial',referencia_oficial,'jurisdiccion',jurisdiccion,'vigente_desde',vigente_desde,'vigente_hasta',vigente_hasta) from public.fuentes_normativas where id=(select id from t60_f1))));
select is((select activa::text||'/'||verificada::text from public.fuentes_normativas where id=(select id from t60_f1)),
  'true/true', 'activar y verificar dejan la fuente consultable');
select is((select count(*)::int from public.auditoria_log
            where accion='neurocnt.fuente_actualizada' and objeto_id=(select id from t60_f1)), 2,
  'cada actualizacion efectiva deja una entrada');

-- =============================================================================
-- 4. `simulada` no se acepta en actualizar y es inmutable
-- =============================================================================
select throws_ok($$select public.publicar_fuente_normativa(jsonb_build_object('op','actualizar','fuente_id',(select id::text from t60_f1),
  'esperado',(select jsonb_build_object('activa',activa,'verificada',verificada,'titulo',titulo,'dominio',dominio,'url_base',url_base,'referencia_oficial',referencia_oficial,'jurisdiccion',jurisdiccion,'vigente_desde',vigente_desde,'vigente_hasta',vigente_hasta) from public.fuentes_normativas where id=(select id from t60_f1)),
  'nuevo',(select jsonb_build_object('activa',activa,'verificada',verificada,'titulo',titulo,'dominio',dominio,'url_base',url_base,'referencia_oficial',referencia_oficial,'jurisdiccion',jurisdiccion,'vigente_desde',vigente_desde,'vigente_hasta',vigente_hasta,'simulada',true) from public.fuentes_normativas where id=(select id from t60_f1))))$$,
  '22023', null, 'actualizar no admite la clave simulada');
select throws_ok($$update public.fuentes_normativas set simulada=true where id=(select id from t60_f1)$$,
  'P0001','neurocnt_fuente_simulada_inmutable','la marca simulada es inmutable incluso para el owner');
select is((select simulada::text from public.fuentes_normativas where id=(select id from t60_f1)), 'false',
  'el intento de cambiar simulada deja la fila intacta');

-- =============================================================================
-- 5. Escritura directa denegada por privilegio
-- =============================================================================
select matches(pg_temp.como('authenticated','60000000-0000-4000-8000-000000000001',
  $$insert into public.fuentes_normativas (tipo,titulo,dominio,url_base,referencia_oficial) values ('ley','d','d.example.test','https://d.example.test/ley','r')$$),
  pg_temp.denegado('fuentes_normativas'), 'authenticated: INSERT directo denegado');
select matches(pg_temp.como('authenticated','60000000-0000-4000-8000-000000000001',
  $$update public.fuentes_normativas set titulo='d' where id=(select id from t60_f1)$$),
  pg_temp.denegado('fuentes_normativas'), 'authenticated: UPDATE directo denegado');
select matches(pg_temp.como('authenticated','60000000-0000-4000-8000-000000000001',
  $$delete from public.fuentes_normativas where id=(select id from t60_f1)$$),
  pg_temp.denegado('fuentes_normativas'), 'authenticated: DELETE directo denegado');
select matches(pg_temp.como('anon', null, $$update public.fuentes_normativas set titulo='d'$$),
  pg_temp.denegado('fuentes_normativas'), 'anon: sin escritura sobre la allowlist');

-- =============================================================================
-- 6. Conflicto optimista y cambio vacio (sin auditar rechazos)
-- =============================================================================
select set_config('qtpillo.t60_aud', (select count(*)::text from public.auditoria_log
  where objeto_id=(select id from t60_f1) and accion like 'neurocnt.fuente%'), true);
select throws_ok($$select public.publicar_fuente_normativa(jsonb_build_object('op','actualizar','fuente_id',(select id::text from t60_f1),
  'esperado',jsonb_build_object('activa',false,'verificada',false,'titulo','Fuente 60','dominio','normativa60.example.test','url_base','https://normativa60.example.test/ley','referencia_oficial','Ref 60','jurisdiccion','co-60','vigente_desde','2026-01-01','vigente_hasta',null),
  'nuevo',jsonb_build_object('activa',false,'verificada',false,'titulo','Fuente 60b','dominio','normativa60.example.test','url_base','https://normativa60.example.test/ley','referencia_oficial','Ref 60','jurisdiccion','co-60','vigente_desde','2026-01-01','vigente_hasta',null)))$$,
  '40001', null, 'un esperado obsoleto falla 40001');
select throws_ok($$select public.publicar_fuente_normativa(jsonb_build_object('op','actualizar','fuente_id',(select id::text from t60_f1),
  'esperado',(select jsonb_build_object('activa',activa,'verificada',verificada,'titulo',titulo,'dominio',dominio,'url_base',url_base,'referencia_oficial',referencia_oficial,'jurisdiccion',jurisdiccion,'vigente_desde',vigente_desde,'vigente_hasta',vigente_hasta) from public.fuentes_normativas where id=(select id from t60_f1)),
  'nuevo',(select jsonb_build_object('activa',activa,'verificada',verificada,'titulo',titulo,'dominio',dominio,'url_base',url_base,'referencia_oficial',referencia_oficial,'jurisdiccion',jurisdiccion,'vigente_desde',vigente_desde,'vigente_hasta',vigente_hasta) from public.fuentes_normativas where id=(select id from t60_f1))))$$,
  '22023', null, 'una actualizacion sin cambios falla fuente_cambio_vacio');
select is((select count(*)::text from public.auditoria_log
            where objeto_id=(select id from t60_f1) and accion like 'neurocnt.fuente%'), current_setting('qtpillo.t60_aud'),
  'ningun rechazo se audita como ok');

-- =============================================================================
-- 7. Congelamiento tras uso: solo `activa` cambia; DELETE siempre falla
-- =============================================================================
insert into public.reportes(id,autor_id,ubicacion,aviso_legal_id,consentimiento_hash)
 select '60000000-0000-4000-8000-000000000010','60000000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.58,6.24),4326)::extensions.geography,id,sha256
   from public.avisos_legales where vigente_hasta is null;
insert into public.analisis(id,reporte_id) values('60000000-0000-4000-8000-000000000030','60000000-0000-4000-8000-000000000010');
update public.analisis a set estado='en_proceso',
  pipeline_version=(select c.valor->>'version' from antifraude.perfiles_ejecucion p
                     join public.configuraciones c on c.id=p.configuracion_pipeline_id where p.id=a.perfil_ejecucion_id)
 where a.id='60000000-0000-4000-8000-000000000030';
create temporary table t60_ej as select public.registrar_neurocnt(
  '60000000-0000-4000-8000-000000000030','60000000-0000-4000-8000-000000000010',
  (select pipeline_version from public.analisis where id='60000000-0000-4000-8000-000000000030'),'t60') as ejecucion;
select count(*) from public.tomar_neurocnt('t60-worker');
select set_config('qtpillo.neurocnt_token',
  (select token::text from public.neurocnt_ejecuciones where id=(select ejecucion from t60_ej)), true);
insert into public.consultas_normativas(id,ejecucion_id,fuente_id,entrada_canonica,terminos_busqueda,url_solicitada,proveedor_version)
 select '60000000-0000-4000-8000-000000000080',ejecucion,(select id from t60_f1),
   jsonb_build_object('schema_version','neurocnt_solicitud_consulta_normativa.v1','fuente_id',(select id from t60_f1)::text,
     'ejecucion_id',ejecucion::text,'hechos','[]'::jsonb,'jurisdiccion',null,'fecha',null,'codigos_habilitados',jsonb_build_array('C.24')),
   'caso 60','https://normativa60.example.test/ley/caso','consulta-normativa-web.v1'
 from t60_ej;
select is((select count(*)::int from public.consultas_normativas where fuente_id=(select id from t60_f1)), 1,
  'la consulta historica queda registrada contra la fuente');
select lives_ok($$select public.publicar_fuente_normativa(jsonb_build_object('op','actualizar','fuente_id',(select id::text from t60_f1),
  'esperado',(select jsonb_build_object('activa',activa,'verificada',verificada,'titulo',titulo,'dominio',dominio,'url_base',url_base,'referencia_oficial',referencia_oficial,'jurisdiccion',jurisdiccion,'vigente_desde',vigente_desde,'vigente_hasta',vigente_hasta) from public.fuentes_normativas where id=(select id from t60_f1)),
  'nuevo',(select jsonb_build_object('activa',false,'verificada',verificada,'titulo',titulo,'dominio',dominio,'url_base',url_base,'referencia_oficial',referencia_oficial,'jurisdiccion',jurisdiccion,'vigente_desde',vigente_desde,'vigente_hasta',vigente_hasta) from public.fuentes_normativas where id=(select id from t60_f1))))$$,
  'tras el uso, activa sigue siendo modificable por la RPC');
select throws_ok($$select public.publicar_fuente_normativa(jsonb_build_object('op','actualizar','fuente_id',(select id::text from t60_f1),
  'esperado',(select jsonb_build_object('activa',activa,'verificada',verificada,'titulo',titulo,'dominio',dominio,'url_base',url_base,'referencia_oficial',referencia_oficial,'jurisdiccion',jurisdiccion,'vigente_desde',vigente_desde,'vigente_hasta',vigente_hasta) from public.fuentes_normativas where id=(select id from t60_f1)),
  'nuevo',(select jsonb_build_object('activa',activa,'verificada',verificada,'titulo','Fuente 60 renombrada','dominio',dominio,'url_base',url_base,'referencia_oficial',referencia_oficial,'jurisdiccion',jurisdiccion,'vigente_desde',vigente_desde,'vigente_hasta',vigente_hasta) from public.fuentes_normativas where id=(select id from t60_f1))))$$,
  'P0001','neurocnt_fuente_usada','tras el uso, la definicion queda congelada');
select throws_ok($$update public.fuentes_normativas set titulo='otro' where id=(select id from t60_f1)$$,
  'P0001','neurocnt_fuente_usada','el UPDATE directo de la definicion tambien queda congelado');
select throws_ok($$delete from public.fuentes_normativas where id=(select id from t60_f1)$$,
  'P0001','neurocnt_catalogo_inmutable','DELETE siempre falla, tambien como owner');
select is((select count(*)::int from public.consultas_normativas where fuente_id=(select id from t60_f1)), 1,
  'las consultas historicas siguen legibles tras congelar la fuente');
select set_config('request.jwt.claims','',true);

select * from finish();
rollback;
