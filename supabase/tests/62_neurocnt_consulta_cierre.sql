-- =============================================================================
-- QTPillo · test 62 · integridad de cierre de consulta normativa (lote 84)
-- Cubre CA-neurocnt-consulta · garantia: fallida ⇔ error_codigo; el motivo es un codigo
-- seguro snake_case; completada ⇔ fragmentos>0 (diferido del lote 28) se conserva y
-- tomar_neurocnt sigue cerrando el lease vencido con lease_expirado.
-- =============================================================================
begin;
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
select * from no_plan();

-- =============================================================================
-- 1. Fixture
-- =============================================================================
insert into public.fuentes_normativas(id,tipo,titulo,dominio,url_base,referencia_oficial,activa,verificada,simulada) values
 ('62000000-0000-4000-8000-000000000050','ley','Real 62','normativa62.example.test','https://normativa62.example.test/ley','Ref 62',true,true,false);
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','62000000-0000-4000-8000-00000000000a','authenticated','authenticated','autor@t62.test',now(),now())
on conflict (id) do nothing;
insert into public.reportes(id,autor_id,ubicacion,aviso_legal_id,consentimiento_hash)
 select '62000000-0000-4000-8000-000000000010','62000000-0000-4000-8000-00000000000a',
        extensions.st_setsrid(extensions.st_makepoint(-75.58,6.24),4326)::extensions.geography,id,sha256
   from public.avisos_legales where vigente_hasta is null;
insert into public.reportes(id,autor_id,ubicacion,aviso_legal_id,consentimiento_hash)
 select '62000000-0000-4000-8000-000000000011','62000000-0000-4000-8000-00000000000a',
        extensions.st_setsrid(extensions.st_makepoint(-75.58,6.24),4326)::extensions.geography,id,sha256
   from public.avisos_legales where vigente_hasta is null;

-- Crea una ejecucion en_proceso con posesion y devuelve su id.
create function pg_temp.ejecucion62(p_analisis uuid, p_reporte uuid, p_clave text) returns uuid
language plpgsql as $f$
declare v uuid;
begin
  insert into public.analisis(id,reporte_id) values(p_analisis,p_reporte);
  update public.analisis a set estado='en_proceso',
    pipeline_version=(select c.valor->>'version' from antifraude.perfiles_ejecucion p
                       join public.configuraciones c on c.id=p.configuracion_pipeline_id where p.id=a.perfil_ejecucion_id)
   where a.id=p_analisis;
  v := public.registrar_neurocnt(p_analisis,p_reporte,
    (select pipeline_version from public.analisis where id=p_analisis),p_clave);
  return v;
end $f$;
create function pg_temp.consulta62(p_id uuid, p_ejecucion uuid, p_paso text) returns void
language sql as $f$
  insert into public.consultas_normativas(id,ejecucion_id,fuente_id,entrada_canonica,terminos_busqueda,url_solicitada,proveedor_version,paso_clave)
  values (p_id,p_ejecucion,'62000000-0000-4000-8000-000000000050',
    jsonb_build_object('schema_version','neurocnt_solicitud_consulta_normativa.v1','fuente_id','62000000-0000-4000-8000-000000000050',
      'ejecucion_id',p_ejecucion::text,'hechos','[]'::jsonb,'jurisdiccion',null,'fecha',null,'codigos_habilitados',jsonb_build_array('C.24')),
    'caso 62','https://normativa62.example.test/ley/caso','consulta-normativa-web.v1',p_paso)
$f$;
-- Cierra una consulta y fuerza las restricciones diferidas.
create function pg_temp.cierre62(p_id uuid, p_estado text, p_error text) returns void
language plpgsql as $f$
begin
  update public.consultas_normativas
     set estado=p_estado::public.estado_consulta_normativa, error_codigo=p_error
   where id=p_id;
  set constraints all immediate;
end $f$;

create temporary table t62_a as select pg_temp.ejecucion62(
  '62000000-0000-4000-8000-000000000030','62000000-0000-4000-8000-000000000010','t62a') as ejecucion;
select count(*) from public.tomar_neurocnt('t62a-worker');
select set_config('qtpillo.neurocnt_token',
  (select token::text from public.neurocnt_ejecuciones where id=(select ejecucion from t62_a)), true);
select pg_temp.consulta62('62000000-0000-4000-8000-000000000081',(select ejecucion from t62_a),'c1');
select pg_temp.consulta62('62000000-0000-4000-8000-000000000082',(select ejecucion from t62_a),'c2');
select pg_temp.consulta62('62000000-0000-4000-8000-000000000083',(select ejecucion from t62_a),'c3');
select pg_temp.consulta62('62000000-0000-4000-8000-000000000084',(select ejecucion from t62_a),'c4');
select pg_temp.consulta62('62000000-0000-4000-8000-000000000085',(select ejecucion from t62_a),'c5');
select pg_temp.consulta62('62000000-0000-4000-8000-000000000086',(select ejecucion from t62_a),'c6');

-- =============================================================================
-- 2. Coherencia inmediata fallida ⇔ error_codigo
-- =============================================================================
select throws_ok($$update public.consultas_normativas set estado='fallida' where id='62000000-0000-4000-8000-000000000081'$$,
  '23514', null, 'fallida sin motivo es rechazada');
select throws_ok($$update public.consultas_normativas set estado='fallida', error_codigo='ab' where id='62000000-0000-4000-8000-000000000084'$$,
  '23514', null, 'un motivo con formato invalido es rechazado');
select throws_ok($$update public.consultas_normativas set estado='sin_resultados', error_codigo='lease_expirado' where id='62000000-0000-4000-8000-000000000083'$$,
  '23514', null, 'un estado distinto de fallida no lleva motivo');
select lives_ok($$update public.consultas_normativas set estado='fallida', error_codigo='lease_expirado' where id='62000000-0000-4000-8000-000000000082'$$,
  'fallida con motivo seguro se acepta');
select is((select estado::text||'/'||error_codigo from public.consultas_normativas where id='62000000-0000-4000-8000-000000000082'),
  'fallida/lease_expirado', 'el cierre fallido queda coherente');
select is((select error_codigo is null from public.consultas_normativas where id='62000000-0000-4000-8000-000000000081'),
  true, 'el rechazo no altera la fila');

-- =============================================================================
-- 3. Cierre diferido existente: completada ⇔ fragmentos>0
-- =============================================================================
select throws_ok($$select pg_temp.cierre62('62000000-0000-4000-8000-000000000085','completada',null)$$,
  'P0001','neurocnt_consulta_resultados_estado','completada sin fragmentos falla el diferido');
set constraints all deferred;
insert into public.consulta_resultados(consulta_id,orden,url_final,fragmento_snapshot)
values('62000000-0000-4000-8000-000000000086',1,'https://normativa62.example.test/ley/caso','Fragmento de prueba 62');
select throws_ok($$select pg_temp.cierre62('62000000-0000-4000-8000-000000000086','sin_resultados',null)$$,
  'P0001','neurocnt_consulta_resultados_estado','sin_resultados con fragmentos falla el diferido');
set constraints all deferred;

-- =============================================================================
-- 4. tomar_neurocnt sigue cerrando el lease vencido con lease_expirado
-- =============================================================================
create temporary table t62_b as select pg_temp.ejecucion62(
  '62000000-0000-4000-8000-000000000031','62000000-0000-4000-8000-000000000011','t62b') as ejecucion;
select count(*) from public.tomar_neurocnt('t62b-worker');
select set_config('qtpillo.neurocnt_token',
  (select token::text from public.neurocnt_ejecuciones where id=(select ejecucion from t62_b)), true);
select pg_temp.consulta62('62000000-0000-4000-8000-000000000087',(select ejecucion from t62_b),'lease');
select set_config('qtpillo.neurocnt_token','',true);
update public.neurocnt_ejecuciones set latido_en=clock_timestamp()-interval '20 minutes'
 where id=(select ejecucion from t62_b);
select count(*) from public.tomar_neurocnt('t62b-retry');
select is((select estado::text||'/'||error_codigo from public.consultas_normativas where id='62000000-0000-4000-8000-000000000087'),
  'fallida/lease_expirado','el lease vencido cierra la consulta con lease_expirado');

select * from finish();
rollback;
