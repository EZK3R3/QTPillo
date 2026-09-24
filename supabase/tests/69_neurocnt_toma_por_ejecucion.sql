-- =============================================================================
-- QTPillo · test 69 · NeuroCNT: toma por ejecución y cierre independiente
-- Cubre DA-56 (operación durable NeuroCNT) · valida lote 92
-- Garantia: tomar_neurocnt_de entrega exactamente la ejecución pedida aunque la cola
-- tenga otra más antigua; no entrega una ejecución ya tomada con lease vivo; recupera
-- una con lease vencido rotando token e intento; cierra fallida_definitiva al agotar
-- intentos; solo qtpillo_worker la ejecuta y es security definer con search_path
-- vacío. registrar_neurocnt no trata max_intentos como identidad. La guardia del
-- análisis bloquea completar con un subtrabajo vivo y admite uno terminal, incluido
-- fallida_definitiva. Todo revierte.
-- =============================================================================
begin;
grant qtpillo_worker to postgres;
select * from no_plan();

-- Datos propios: dos reportes con un análisis en proceso cada uno.
insert into auth.users(instance_id,id,aud,role,email,created_at,updated_at) values
('00000000-0000-0000-0000-000000000000','69000000-0000-4000-8000-000000000001','authenticated','authenticated','autor@t69.test',now(),now());
insert into public.reportes(id,autor_id,ubicacion,aviso_legal_id,consentimiento_hash)
 select v.id::uuid,'69000000-0000-4000-8000-000000000001',extensions.st_setsrid(extensions.st_makepoint(-75.58,6.24),4326)::extensions.geography,a.id,a.sha256
   from public.avisos_legales a
  cross join (values ('69000000-0000-4000-8000-000000000010'),('69000000-0000-4000-8000-000000000011')) v(id)
  where a.vigente_hasta is null;
insert into public.analisis(id,reporte_id) values
 ('69000000-0000-4000-8000-000000000030','69000000-0000-4000-8000-000000000010'),
 ('69000000-0000-4000-8000-000000000031','69000000-0000-4000-8000-000000000011');
update public.analisis a set estado='en_proceso',pipeline_version=(select c.valor->>'version' from antifraude.perfiles_ejecucion p join public.configuraciones c on c.id=p.configuracion_pipeline_id where p.id=a.perfil_ejecucion_id)
 where a.id in ('69000000-0000-4000-8000-000000000030','69000000-0000-4000-8000-000000000031');

-- B se registra primero: es el trabajo más antiguo de la cola.
create temporary table ej69 (nombre text primary key, id uuid not null);
insert into ej69 select 'b', public.registrar_neurocnt('69000000-0000-4000-8000-000000000031','69000000-0000-4000-8000-000000000011',(select pipeline_version from public.analisis where id='69000000-0000-4000-8000-000000000031'),'t69-b');
insert into ej69 select 'a', public.registrar_neurocnt('69000000-0000-4000-8000-000000000030','69000000-0000-4000-8000-000000000010',(select pipeline_version from public.analisis where id='69000000-0000-4000-8000-000000000030'),'t69-a');

-- 1. Firma, definer, search_path y privilegios
select has_function('public','tomar_neurocnt_de',array['text','uuid'],'existe tomar_neurocnt_de(text, uuid)');
select is((select prosecdef from pg_proc where oid='public.tomar_neurocnt_de(text,uuid)'::regprocedure),true,'tomar_neurocnt_de es security definer');
select is((select proconfig from pg_proc where oid='public.tomar_neurocnt_de(text,uuid)'::regprocedure),array['search_path=""'],'tomar_neurocnt_de fija search_path vacío');
select ok(has_function_privilege('qtpillo_worker','public.tomar_neurocnt_de(text,uuid)','EXECUTE'),'qtpillo_worker ejecuta tomar_neurocnt_de');
select ok(not has_function_privilege('anon','public.tomar_neurocnt_de(text,uuid)','EXECUTE'),'anon no ejecuta tomar_neurocnt_de');
select ok(not has_function_privilege('authenticated','public.tomar_neurocnt_de(text,uuid)','EXECUTE'),'authenticated no ejecuta tomar_neurocnt_de');
select ok(not has_function_privilege('qtpillo_api','public.tomar_neurocnt_de(text,uuid)','EXECUTE'),'qtpillo_api no ejecuta tomar_neurocnt_de');

-- 2. Toma por id bajo el rol del worker, con una ejecución más antigua en la cola
-- El id viaja por un GUC de la transacción: la tabla temporal es de postgres.
select set_config('t69.ejecucion_a',(select id::text from ej69 where nombre='a'),true);
set local role qtpillo_worker;
select count(*) from public.tomar_neurocnt_de('w69-a',current_setting('t69.ejecucion_a')::uuid);
reset role;
select is((select estado::text from public.neurocnt_ejecuciones where id=(select id from ej69 where nombre='a')),'en_proceso','la ejecución pedida queda en_proceso');
select is((select analisis_id from public.neurocnt_ejecuciones where id=(select id from ej69 where nombre='a')),'69000000-0000-4000-8000-000000000030'::uuid,'la ejecución tomada es la del análisis A');
select is((select worker_id from public.neurocnt_ejecuciones where id=(select id from ej69 where nombre='a')),'w69-a','worker_id del que tomó');
select is((select intento::integer from public.neurocnt_ejecuciones where id=(select id from ej69 where nombre='a')),1,'primer intento');
select ok((select token is not null and latido_en is not null from public.neurocnt_ejecuciones where id=(select id from ej69 where nombre='a')),'token y latido asignados');
select is((select estado::text from public.neurocnt_ejecuciones where id=(select id from ej69 where nombre='b')),'pendiente','la ejecución más antigua (B) no se toca');
create temporary table token69 as select token from public.neurocnt_ejecuciones where id=(select id from ej69 where nombre='a');

-- 3. Rechazo: una ejecución ya tomada con lease vivo no se entrega a otro worker
select is((select count(*)::integer from public.tomar_neurocnt_de('w69-otro',(select id from ej69 where nombre='a'))),0,'ejecución ya tomada: cero filas');
select is((select worker_id from public.neurocnt_ejecuciones where id=(select id from ej69 where nombre='a')),'w69-a','la posesión no cambia');
select is((select count(*)::integer from public.tomar_neurocnt_de('w69-b',(select id from ej69 where nombre='b'))),1,'otra ejecución se toma de forma independiente');
select is((select count(*)::integer from public.tomar_neurocnt_de('w69-a','69000000-0000-4000-8000-0000000000ff')),0,'ejecución inexistente: cero filas');
select throws_ok($$select * from public.tomar_neurocnt_de('w69-a',null)$$,'P0001','neurocnt_ejecucion_invalida','ejecución nula rechazada');
select throws_ok($$select * from public.tomar_neurocnt_de('',(select id from ej69 where nombre='a'))$$,'P0001','neurocnt_worker_invalido','worker vacío rechazado');

-- 4. Lease vencido: se recupera con token nuevo e intento + 1
update public.neurocnt_ejecuciones set latido_en=clock_timestamp()-interval '20 minutes' where id=(select id from ej69 where nombre='a');
select is((select count(*)::integer from public.tomar_neurocnt_de('w69-c',(select id from ej69 where nombre='a'))),1,'lease vencido: se recupera');
select is((select intento::integer from public.neurocnt_ejecuciones where id=(select id from ej69 where nombre='a')),2,'intento incrementa');
select is((select worker_id from public.neurocnt_ejecuciones where id=(select id from ej69 where nombre='a')),'w69-c','nuevo poseedor');
select ok((select e.token is distinct from t.token from public.neurocnt_ejecuciones e, token69 t where e.id=(select id from ej69 where nombre='a')),'token rotado');
select throws_ok($$select public.latido_neurocnt((select id from ej69 where nombre='a'),(select token from token69))$$,'P0001','neurocnt_posesion_invalida','el token del intento perdido ya no late');

-- 5. Intentos agotados: la toma cierra fallida_definitiva y no entrega fila
insert into ej69 select 'a2', public.registrar_neurocnt('69000000-0000-4000-8000-000000000030','69000000-0000-4000-8000-000000000010',(select pipeline_version from public.analisis where id='69000000-0000-4000-8000-000000000030'),'t69-a2',2::smallint,1::smallint);
select is((select count(*)::integer from public.tomar_neurocnt_de('w69-d',(select id from ej69 where nombre='a2'))),1,'presupuesto de un intento: primera toma');
update public.neurocnt_ejecuciones set latido_en=clock_timestamp()-interval '20 minutes' where id=(select id from ej69 where nombre='a2');
select is((select count(*)::integer from public.tomar_neurocnt_de('w69-e',(select id from ej69 where nombre='a2'))),0,'agotado: cero filas');
select is((select estado::text||':'||error_codigo from public.neurocnt_ejecuciones where id=(select id from ej69 where nombre='a2')),'fallida_definitiva:intentos_agotados','agotado: cierre definitivo');

-- 6. Registro idempotente: max_intentos no es identidad
select is(public.registrar_neurocnt('69000000-0000-4000-8000-000000000030','69000000-0000-4000-8000-000000000010',(select pipeline_version from public.analisis where id='69000000-0000-4000-8000-000000000030'),'t69-a',1::smallint,5::smallint),(select id from ej69 where nombre='a'),'otro presupuesto devuelve la misma ejecución');
select is((select max_intentos::integer from public.neurocnt_ejecuciones where id=(select id from ej69 where nombre='a')),3,'se conserva el presupuesto del primer registro');
select throws_ok($$select public.registrar_neurocnt('69000000-0000-4000-8000-000000000031','69000000-0000-4000-8000-000000000011',(select pipeline_version from public.analisis where id='69000000-0000-4000-8000-000000000031'),'t69-a')$$,'P0001','neurocnt_idempotencia_conflicto','la clave de otro análisis sigue en conflicto');

-- 7. Guardia del análisis sobre una tabla espejo: bloquea solo un subtrabajo vivo.
--    La tabla temporal tiene las columnas que lee la función, de modo que el trigger se
--    prueba aislado de las demás guardias de public.analisis.
create temporary table analisis69 (id uuid primary key, estado public.estado_analisis not null, perfil_ejecucion_id uuid, pipeline_version text);
create trigger t69_guardia before update on analisis69 for each row execute function public.neurocnt_analisis_pendiente_guardia();
insert into analisis69 select id,'en_proceso',perfil_ejecucion_id,pipeline_version from public.analisis where id in ('69000000-0000-4000-8000-000000000030','69000000-0000-4000-8000-000000000031');
select throws_ok($$update analisis69 set estado='completado' where id='69000000-0000-4000-8000-000000000031'$$,'P0001','neurocnt_analisis_subtrabajo_pendiente','subtrabajo en_proceso bloquea completar');
select set_config('qtpillo.neurocnt_token',(select token::text from public.neurocnt_ejecuciones where id=(select id from ej69 where nombre='b')),true);
select public.finalizar_neurocnt((select id from ej69 where nombre='b'),(select token from public.neurocnt_ejecuciones where id=(select id from ej69 where nombre='b')),'fallida_definitiva','neurocnt_worker_candidatas_rechazadas');
select lives_ok($$update analisis69 set estado='completado' where id='69000000-0000-4000-8000-000000000031'$$,'subtrabajo fallida_definitiva no bloquea completar el antifraude');
select is((select estado::text from public.neurocnt_ejecuciones where id=(select id from ej69 where nombre='b')),'fallida_definitiva','el subtrabajo conserva su propio estado');
select throws_ok($$update analisis69 set pipeline_version='otra' where id='69000000-0000-4000-8000-000000000030'$$,'P0001','neurocnt_analisis_configuracion_fijada','la configuración sigue fijada');

select * from finish();
rollback;
