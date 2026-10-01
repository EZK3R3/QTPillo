-- NeuroCNT: aislamiento, pertenencia, snapshots, cierre atomico y cola durable.
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
-- Membresia y acceso a pgTAP se revierten con el ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
-- Fixture honesto: la fuente de prueba esta marcada simulada y la guardia de llamada
-- (lote 83) solo admite simuladas con qtpillo.entorno=desarrollo (fail-closed).
select set_config('qtpillo.entorno','desarrollo',true);
select * from no_plan();
select has_table('public','neurocnt_ejecuciones','cola durable NeuroCNT');
select has_table('public','evaluacion_consultas','entrada normativa completa');
insert into auth.users(instance_id,id,aud,role,email,created_at,updated_at) values
('00000000-0000-0000-0000-000000000000','19000000-0000-4000-8000-000000000001','authenticated','authenticated','autor@t19.test',now(),now()),
('00000000-0000-0000-0000-000000000000','19000000-0000-4000-8000-000000000002','authenticated','authenticated','val@t19.test',now(),now()),
('00000000-0000-0000-0000-000000000000','19000000-0000-4000-8000-000000000003','authenticated','authenticated','admin@t19.test',now(),now());
update public.perfiles set rol='validador' where id='19000000-0000-4000-8000-000000000002';
update public.perfiles set rol='administrador' where id='19000000-0000-4000-8000-000000000003';
insert into public.reportes(id,autor_id,ubicacion,aviso_legal_id,consentimiento_hash)
 select '19000000-0000-4000-8000-000000000010','19000000-0000-4000-8000-000000000001',extensions.st_setsrid(extensions.st_makepoint(-75.58,6.24),4326)::extensions.geography,id,sha256 from public.avisos_legales where vigente_hasta is null;
insert into public.evidencias(id,reporte_id,tipo,orden,bucket,ruta_storage,mime,tamano_bytes,sha256_servidor,derivada_de,modelo_id,regiones_redactadas,ancho_px,alto_px,integridad_verificada_en) values
('19000000-0000-4000-8000-000000000020','19000000-0000-4000-8000-000000000010','original',1,'evidencias-originales','19000000-0000-4000-8000-000000000001/19000000-0000-4000-8000-000000000010/19000000-0000-4000-8000-000000000020.jpg','image/jpeg',500,repeat('1',64),null,null,null,100,100,now()),
('19000000-0000-4000-8000-000000000021','19000000-0000-4000-8000-000000000010','redactada',1,'evidencias-derivadas','19000000-0000-4000-8000-000000000001/19000000-0000-4000-8000-000000000010/19000000-0000-4000-8000-000000000021_redactada.jpg','image/jpeg',500,repeat('2',64),'19000000-0000-4000-8000-000000000020',(select id from public.modelos_ia where clave='redaccion-egoblur-gen2'),'[{"tipo":"rostro","bbox":[0.05,0.05,0.2,0.25]}]'::jsonb,100,100,now());
insert into public.analisis(id,reporte_id) values('19000000-0000-4000-8000-000000000030','19000000-0000-4000-8000-000000000010');
update public.analisis a set estado='en_proceso',pipeline_version=(select c.valor->>'version' from antifraude.perfiles_ejecucion p join public.configuraciones c on c.id=p.configuracion_pipeline_id where p.id=a.perfil_ejecucion_id) where a.id='19000000-0000-4000-8000-000000000030';
insert into public.modelos_ia(id,clave,nombre,proveedor,tipo,version,prompt_version,licencia) values
('19000000-0000-4000-8000-000000000040','t19-vlm','t19-vlm','mock','vlm','1','visual.v1','MIT'),
('19000000-0000-4000-8000-000000000041','t19-llm','t19-llm','mock','llm','1','normativo.v1','MIT');
insert into public.fuentes_normativas(id,tipo,titulo,dominio,url_base,referencia_oficial,activa,verificada,simulada) values
('19000000-0000-4000-8000-000000000050','ley','Fuente simulada de prueba','normativa.example.test','https://normativa.example.test/ley','Solo prueba',true,true,true);
-- Aprobacion del catalogo SOLO por la via humana auditada (lote 75), nunca UPDATE directo.
select set_config('request.jwt.claims','{"sub":"19000000-0000-4000-8000-000000000003","role":"authenticated"}',true);
select public.publicar_corpus_cnt(jsonb_build_array(
  jsonb_build_object('op','actualizar','objeto','infraccion','codigo','C.24',
    'esperado',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado,'aplica',aplica) from public.infracciones where codigo='C.24'),
    'nuevo',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',true,'aplica',aplica) from public.infracciones where codigo='C.24')),
  jsonb_build_object('op','actualizar','objeto','literal','codigo_infraccion','C.24','literal','e',
    'esperado',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado,'aplica',aplica) from public.infraccion_literales where codigo_infraccion='C.24' and literal='e'),
    'nuevo',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',true,'verificado',true,'aplica',aplica) from public.infraccion_literales where codigo_infraccion='C.24' and literal='e'))
));
select set_config('request.jwt.claims','',true);
create temporary table ids19 as select public.registrar_neurocnt('19000000-0000-4000-8000-000000000030','19000000-0000-4000-8000-000000000010',(select pipeline_version from public.analisis where id='19000000-0000-4000-8000-000000000030'),'test19') as ejecucion;
select is(public.registrar_neurocnt('19000000-0000-4000-8000-000000000030','19000000-0000-4000-8000-000000000010',(select pipeline_version from public.analisis where id='19000000-0000-4000-8000-000000000030'),'test19'),(select ejecucion from ids19),'registro idempotente');
select throws_ok($$select public.registrar_neurocnt('19000000-0000-4000-8000-000000000030','19000000-0000-4000-8000-000000000010','otro','test19')$$,'P0001','neurocnt_pipeline_no_fijado','no ultima configuracion implicita');
select count(*) from public.tomar_neurocnt('test19-worker');
select set_config('qtpillo.neurocnt_token',(select token::text from public.neurocnt_ejecuciones where id=(select ejecucion from ids19)),true);
select is((select intento::integer from public.neurocnt_ejecuciones where id=(select ejecucion from ids19)),1,'intento server');
select is((select count(*)::integer from public.tomar_neurocnt('otro-worker')),0,'trabajo poseido no se entrega dos veces');
-- Snapshot completo de entrada, sin bytes/URLs firmadas ni placa.
insert into public.extracciones_visuales(id,ejecucion_id,modelo_id,prompt_version,schema_version,entrada_canonica)
select '19000000-0000-4000-8000-000000000060',ejecucion,'19000000-0000-4000-8000-000000000040','visual.v1','neurocnt_hechos_visuales.v1',
jsonb_build_object('schema_version','neurocnt_solicitud_visual.v1','extraccion_id','19000000-0000-4000-8000-000000000060','modelo_id','19000000-0000-4000-8000-000000000040','prompt_version','visual.v1','schema_salida','neurocnt_hechos_visuales.v1','catalogo_version',1,
'evidencias',jsonb_build_array(jsonb_build_object('evidencia_id','19000000-0000-4000-8000-000000000021','orden',1,'transformacion_version','redaccion.v1','mime_type','image/jpeg','bytes',500,'longitud_px',100,'altura_px',100)),
'catalogo',(select jsonb_agg(to_jsonb(h)-'activo') from public.hechos_catalogo h where clave='conductor.casco' and version=1)) from ids19;
select throws_ok($$insert into public.extraccion_evidencias values('19000000-0000-4000-8000-000000000060','19000000-0000-4000-8000-000000000020',1)$$,'P0001','neurocnt_evidencia_no_procesable','original no es entrada minimizada');
insert into public.extraccion_evidencias values('19000000-0000-4000-8000-000000000060','19000000-0000-4000-8000-000000000021',1);
insert into public.hechos_visuales(id,extraccion_id,orden,clave,catalogo_version,valor_texto,confianza) values('19000000-0000-4000-8000-000000000070','19000000-0000-4000-8000-000000000060',1,'conductor.casco',1,'ausente',0.93);
select throws_ok($$insert into public.hechos_visuales(extraccion_id,orden,clave,catalogo_version,valor_texto,confianza) values('19000000-0000-4000-8000-000000000060',2,'conductor.casco',1,'ausente',0.5)$$,'P0001','neurocnt_hecho_duplicado','cardinalidad unica');
select throws_ok($$insert into public.hechos_evidencias values('19000000-0000-4000-8000-000000000070','19000000-0000-4000-8000-000000000020',0,0,1,1,'region')$$,'P0001','neurocnt_soporte_no_entregado','no soporte sobre imagen no enviada');
select throws_ok($$insert into public.hechos_evidencias values('19000000-0000-4000-8000-000000000070','19000000-0000-4000-8000-000000000021',0.9,0,0.2,1,'region')$$,'23514',null,'bbox no excede imagen');
insert into public.hechos_evidencias values('19000000-0000-4000-8000-000000000070','19000000-0000-4000-8000-000000000021',0.1,0.2,0.3,0.4,'Region cabeza');
update public.extracciones_visuales set estado='valida',respuesta_canonica='{"schema_version":"neurocnt_hechos_visuales.v1","hechos":[{"clave":"conductor.casco","catalogo_version":1,"valor":"ausente","indeterminado":false,"confianza":0.93,"soportes":[{"evidencia_id":"19000000-0000-4000-8000-000000000021","bbox":[0.1,0.2,0.3,0.4],"descripcion":"Region cabeza"}]}]}' where id='19000000-0000-4000-8000-000000000060';
set constraints all immediate;
set constraints all deferred;
select throws_ok($$update public.extracciones_visuales set traza_id='otra' where id='19000000-0000-4000-8000-000000000060'$$,'P0001','neurocnt_llamada_cerrada','snapshot cerrado inmutable');
select throws_ok($$insert into public.hechos_visuales(extraccion_id,orden,clave,catalogo_version,valor_texto,confianza) values('19000000-0000-4000-8000-000000000060',2,'vehiculo.tipo',1,'motocicleta',0.8)$$,'P0001','neurocnt_padre_cerrado','no append despues cierre');
select throws_ok($$update public.modelos_ia set version='2' where id='19000000-0000-4000-8000-000000000040'$$,'P0001','modelo_publicado_inmutable: crear una nueva version del modelo','modelo invocado congelado');
insert into public.consultas_normativas(id,ejecucion_id,fuente_id,entrada_canonica,terminos_busqueda,url_solicitada,proveedor_version)
select '19000000-0000-4000-8000-000000000080',ejecucion,'19000000-0000-4000-8000-000000000050',jsonb_build_object('schema_version','neurocnt_solicitud_consulta_normativa.v1','fuente_id','19000000-0000-4000-8000-000000000050','ejecucion_id',ejecucion,'hechos',jsonb_build_array(jsonb_build_object('hecho_id','19000000-0000-4000-8000-000000000070','clave','conductor.casco','catalogo_version',1,'valor','ausente','indeterminado',false,'confianza',0.93)),'jurisdiccion',null,'fecha',null,'codigos_habilitados',jsonb_build_array('C.24')),'casco','https://normativa.example.test/ley/casco','mock.v1' from ids19;
select throws_ok($$insert into public.consulta_resultados(consulta_id,orden,url_final,fragmento_snapshot) values('19000000-0000-4000-8000-000000000080',1,'https://normativa.example.test/ley-falsa','Texto')$$,'P0001','neurocnt_url_final_no_permitida','frontera exacta ruta');
insert into public.consulta_resultados(consulta_id,orden,url_final,titulo,referencia_detectada,fragmento_snapshot,puntaje_recuperacion) values('19000000-0000-4000-8000-000000000080',1,'https://normativa.example.test/ley/casco','Prueba','Referencia simulada','Texto normativo simulado de prueba',0.9);
update public.consultas_normativas set estado='completada' where id='19000000-0000-4000-8000-000000000080';
set constraints all immediate;
set constraints all deferred;
select is((select hash_fragmento from public.consulta_resultados where consulta_id='19000000-0000-4000-8000-000000000080'),encode(extensions.digest('Texto normativo simulado de prueba','sha256'),'hex'),'hash server');
select throws_ok($$update public.fuentes_normativas set dominio='otro.example.test',url_base='https://otro.example.test/ley' where id='19000000-0000-4000-8000-000000000050'$$,'P0001','neurocnt_fuente_usada','fuente consultada congelada');
-- Reloj real en las columnas de hecho: now() se congela al abrir la transaccion y
-- fecharia el hecho antes de ocurrir. La guarda de recuperado_en compara instantes
-- del mismo reloj y tolera +-1 s de deriva entre el reloj del worker y el de la base.
create function pg_temp.default19(p_tabla regclass,p_columna text) returns text language sql stable as $$
 select pg_get_expr(d.adbin,d.adrelid) from pg_attrdef d join pg_attribute a on a.attrelid=d.adrelid and a.attnum=d.adnum where d.adrelid=p_tabla and a.attname=p_columna $$;
select is(pg_temp.default19('public.consulta_resultados','recuperado_en'),'clock_timestamp()','consulta_resultados.recuperado_en toma el reloj real');
select is(pg_temp.default19('public.neurocnt_ejecuciones','creado_en'),'clock_timestamp()','neurocnt_ejecuciones.creado_en toma el reloj real');
select is(pg_temp.default19('public.extracciones_visuales','creado_en'),'clock_timestamp()','extracciones_visuales.creado_en toma el reloj real');
select is(pg_temp.default19('public.consultas_normativas','creado_en'),'clock_timestamp()','consultas_normativas.creado_en toma el reloj real');
select is(pg_temp.default19('public.evaluaciones_normativas','creado_en'),'clock_timestamp()','evaluaciones_normativas.creado_en toma el reloj real');
select is(pg_temp.default19('public.hechos_visuales','creado_en'),'clock_timestamp()','hechos_visuales.creado_en toma el reloj real');
insert into public.consultas_normativas(id,ejecucion_id,fuente_id,entrada_canonica,terminos_busqueda,url_solicitada,proveedor_version,paso_clave)
select '19000000-0000-4000-8000-000000000081',ejecucion,'19000000-0000-4000-8000-000000000050',jsonb_build_object('schema_version','neurocnt_solicitud_consulta_normativa.v1','fuente_id','19000000-0000-4000-8000-000000000050','ejecucion_id',ejecucion,'hechos','[]'::jsonb,'jurisdiccion',null,'fecha',null,'codigos_habilitados',jsonb_build_array('C.24')),'casco reloj','https://normativa.example.test/ley/casco','mock.v1','reloj' from ids19;
select throws_like($$insert into public.consulta_resultados(consulta_id,orden,url_final,fragmento_snapshot,recuperado_en) values('19000000-0000-4000-8000-000000000081',1,'https://normativa.example.test/ley/casco','Fragmento fechado antes de su consulta',clock_timestamp()-interval '5 seconds')$$,'%neurocnt_fecha_recuperacion_invalida%','recuperacion anterior a su consulta fuera de tolerancia');
select throws_ok($$insert into public.consulta_resultados(consulta_id,orden,url_final,fragmento_snapshot,recuperado_en) values('19000000-0000-4000-8000-000000000081',1,'https://normativa.example.test/ley/casco','Fragmento fechado en el futuro',clock_timestamp()+interval '2 seconds')$$,'P0001','neurocnt_fecha_recuperacion_invalida','recuperacion futura fuera de tolerancia');
select lives_ok($$insert into public.consulta_resultados(consulta_id,orden,url_final,fragmento_snapshot,recuperado_en) values('19000000-0000-4000-8000-000000000081',1,'https://normativa.example.test/ley/casco','Fragmento con deriva de reloj admitida',clock_timestamp()+interval '500 milliseconds')$$,'deriva de reloj del worker dentro de tolerancia');
select lives_ok($$insert into public.consulta_resultados(consulta_id,orden,url_final,fragmento_snapshot) values('19000000-0000-4000-8000-000000000081',2,'https://normativa.example.test/ley/casco','Fragmento fechado por el default de la base')$$,'default de recuperado_en aceptado por su propia guarda');
update public.consultas_normativas set estado='completada' where id='19000000-0000-4000-8000-000000000081';
set constraints all immediate;
set constraints all deferred;
select throws_ok($$insert into public.consultas_normativas(ejecucion_id,fuente_id,entrada_canonica,terminos_busqueda,url_solicitada,proveedor_version,paso_clave) select ejecucion_id,fuente_id,jsonb_set(entrada_canonica,'{hechos,0,valor}','"presente"'),'consulta alterada',url_solicitada,proveedor_version,'adversaria' from public.consultas_normativas where id='19000000-0000-4000-8000-000000000080'$$,'P0001','neurocnt_consulta_hecho_ajeno_o_alterado','web tampoco puede invertir hechos de UUID valido');
insert into public.evaluaciones_normativas(id,ejecucion_id,modelo_id,prompt_version,schema_version,entrada_canonica)
select '19000000-0000-4000-8000-000000000090',ejecucion,'19000000-0000-4000-8000-000000000041','normativo.v1','neurocnt_resultado_normativo.v1',
jsonb_build_object('schema_version','neurocnt_solicitud_evaluacion_normativa.v1','evaluacion_id','19000000-0000-4000-8000-000000000090','modelo_id','19000000-0000-4000-8000-000000000041','prompt_version','normativo.v1','schema_salida','neurocnt_resultado_normativo.v1','catalogo_version',1,'confianza_version','autodeclarada.v1',
'caso',jsonb_build_object('schema_version','neurocnt_caso_clasificacion.v1','ejecucion_id',ejecucion,'hechos',jsonb_build_array(jsonb_build_object('hecho_id','19000000-0000-4000-8000-000000000070','clave','conductor.casco','catalogo_version',1,'valor','ausente','indeterminado',false,'confianza',0.93)),'contexto',jsonb_build_object('disponible',false,'ciudad_id',null,'fecha_hora_local',null),'vehiculo',null,'capacidades_evaluables',jsonb_build_array('casco'),'capacidades_omitidas','[]'::jsonb),
'consultas',jsonb_build_array(jsonb_build_object('consulta_id','19000000-0000-4000-8000-000000000080','fuente_id','19000000-0000-4000-8000-000000000050','estado','completada','resultados',(select jsonb_agg(to_jsonb(r)-'consulta_id') from public.consulta_resultados r where consulta_id='19000000-0000-4000-8000-000000000080'))),
'catalogo_habilitado',jsonb_build_array(jsonb_build_object('codigo','C.24','literal','e'))) from ids19;
insert into public.evaluacion_hechos values('19000000-0000-4000-8000-000000000090','19000000-0000-4000-8000-000000000070');
insert into public.evaluacion_consultas values('19000000-0000-4000-8000-000000000090','19000000-0000-4000-8000-000000000080');
-- Una respuesta con_candidatas no puede cerrar vacia, incluso en transaccion. Dos capas
-- responden y el CHECK de esquema, inmediato, actua antes que el trigger diferido: cada capa
-- se prueba con la carga que solo ella rechaza.
create function pg_temp.cierre19(p_candidatas jsonb) returns void language plpgsql as $$ begin
 update public.evaluaciones_normativas set estado='con_candidatas',
  respuesta_canonica=jsonb_build_object('schema_version','neurocnt_resultado_normativo.v1','estado','con_candidatas','candidatas',p_candidatas,'omisiones','[]'::jsonb)
  where id='19000000-0000-4000-8000-000000000090';
 set constraints all immediate;
end $$;
-- Capa 1, CHECK neurocnt_evaluacion_salida_esquema: neurocnt_resultado_normativo.v1 ya prohibe
-- con_candidatas con la lista vacia (solo con pg_jsonschema real).
select case when exists (select 1 from pg_extension where extname='pg_jsonschema')
 then throws_ok($v$select pg_temp.cierre19('[]'::jsonb)$v$,'23514',null,'el esquema de salida rechaza con_candidatas con candidatas vacias')
 else skip(1,'requiere pg_jsonschema real: el arnes acepta cualquier JSON y la carga vacia llegaria al trigger') end;
-- Capa 2, trigger: candidata valida para el esquema que no tiene fila en clasificaciones.
select throws_ok($v$select pg_temp.cierre19('[{"codigo":"C.24","literal":"e","confianza":0.86,"hechos_ids":["19000000-0000-4000-8000-000000000070"],"soportes_normativos":[{"consulta_id":"19000000-0000-4000-8000-000000000080","resultado_orden":1}],"explicacion":"Fundamento de prueba","incertidumbres":[]}]'::jsonb)$v$,'P0001','neurocnt_candidatas_estado','con_candidatas requiere filas reales');
insert into public.clasificaciones(id,analisis_id,reporte_id,fuente,codigo_infraccion,literal,confianza,razonamiento,esquema_valido,modelo_id,prompt_version,neurocnt_ejecucion_id,evaluacion_normativa_id,metodo)
select '19000000-0000-4000-8000-000000000100','19000000-0000-4000-8000-000000000030','19000000-0000-4000-8000-000000000010','neurocnt','C.24','e',0.86,'Fundamento de prueba',true,'19000000-0000-4000-8000-000000000041','normativo.v1',ejecucion,'19000000-0000-4000-8000-000000000090','llm_fundamentado' from ids19;
insert into public.clasificacion_hechos values('19000000-0000-4000-8000-000000000100','19000000-0000-4000-8000-000000000070');
insert into public.clasificacion_soportes_normativos values('19000000-0000-4000-8000-000000000100','19000000-0000-4000-8000-000000000080',1);
select throws_ok($$insert into public.clasificaciones(id,analisis_id,reporte_id,fuente,codigo_infraccion,literal,confianza,razonamiento,esquema_valido,modelo_id,prompt_version,neurocnt_ejecucion_id,evaluacion_normativa_id,metodo) select gen_random_uuid(),analisis_id,reporte_id,fuente,codigo_infraccion,literal,confianza,razonamiento,esquema_valido,modelo_id,prompt_version,neurocnt_ejecucion_id,evaluacion_normativa_id,metodo from public.clasificaciones where id='19000000-0000-4000-8000-000000000100'$$,'23505',null,'la candidata unica no se evade');
-- Retiro sin borrado por la via humana: la candidata historica se conserva y una nueva se rechaza.
select set_config('request.jwt.claims','{"sub":"19000000-0000-4000-8000-000000000003","role":"authenticated"}',true);
select public.publicar_corpus_cnt(jsonb_build_array(
  jsonb_build_object('op','actualizar','objeto','literal','codigo_infraccion','C.24','literal','e',
    'esperado',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado,'aplica',aplica) from public.infraccion_literales where codigo_infraccion='C.24' and literal='e'),
    'nuevo',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',false,'verificado',verificado,'aplica',aplica) from public.infraccion_literales where codigo_infraccion='C.24' and literal='e'))
));
select throws_ok($$insert into public.clasificaciones(id,analisis_id,reporte_id,fuente,codigo_infraccion,literal,confianza,razonamiento,esquema_valido,modelo_id,prompt_version,neurocnt_ejecucion_id,evaluacion_normativa_id,metodo) select gen_random_uuid(),analisis_id,reporte_id,fuente,'C.24','e',0.80,'candidata con literal retirado',true,modelo_id,prompt_version,neurocnt_ejecucion_id,evaluacion_normativa_id,metodo from public.clasificaciones where id='19000000-0000-4000-8000-000000000100'$$,'P0001','neurocnt_codigo_no_habilitado','un literal retirado no habilita clasificaciones nuevas');
select public.publicar_corpus_cnt(jsonb_build_array(
  jsonb_build_object('op','actualizar','objeto','infraccion','codigo','C.24',
    'esperado',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado,'aplica',aplica) from public.infracciones where codigo='C.24'),
    'nuevo',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',false,'verificado',verificado,'aplica',aplica) from public.infracciones where codigo='C.24'))
));
select throws_ok($$insert into public.clasificaciones(id,analisis_id,reporte_id,fuente,codigo_infraccion,confianza,razonamiento,esquema_valido,modelo_id,prompt_version,neurocnt_ejecucion_id,evaluacion_normativa_id,metodo) select gen_random_uuid(),analisis_id,reporte_id,fuente,'C.24',0.80,'candidata con codigo retirado',true,modelo_id,prompt_version,neurocnt_ejecucion_id,evaluacion_normativa_id,metodo from public.clasificaciones where id='19000000-0000-4000-8000-000000000100'$$,'P0001','neurocnt_codigo_no_habilitado','un codigo retirado no habilita clasificaciones nuevas');
select set_config('request.jwt.claims','',true);
select is((select count(*)::int from public.clasificaciones c join public.infraccion_literales l on l.codigo_infraccion=c.codigo_infraccion and l.literal=c.literal where c.id='19000000-0000-4000-8000-000000000100'),1,'retirar no borra: la clasificacion historica y su FK compuesta siguen resolviendo');
update public.evaluaciones_normativas set estado='con_candidatas',respuesta_canonica='{"schema_version":"neurocnt_resultado_normativo.v1","estado":"con_candidatas","candidatas":[{"codigo":"C.24","literal":"e","confianza":0.86,"hechos_ids":["19000000-0000-4000-8000-000000000070"],"soportes_normativos":[{"consulta_id":"19000000-0000-4000-8000-000000000080","resultado_orden":1}],"explicacion":"Fundamento de prueba","incertidumbres":[]}],"omisiones":[]}' where id='19000000-0000-4000-8000-000000000090';
set constraints all immediate;
set constraints all deferred;
-- Mismo UUID de hecho pero valor opuesto y subconjunto de fragmentos falseado.
create function pg_temp.snapshot_falso19(p_modo text) returns void language plpgsql as $$
declare v_id uuid:=gen_random_uuid(); v_input jsonb;
begin
 select entrada_canonica into v_input from public.evaluaciones_normativas where id='19000000-0000-4000-8000-000000000090';
 v_input:=jsonb_set(v_input,'{evaluacion_id}',to_jsonb(v_id::text));
 case p_modo
  when 'valor' then v_input:=jsonb_set(v_input,'{caso,hechos,0,valor}','"presente"');
  when 'fragmento_alterado' then v_input:=jsonb_set(v_input,'{consultas,0,resultados,0,fragmento_snapshot}','"Texto normativo alterado de prueba"');
  when 'resultados_vacios' then v_input:=jsonb_set(v_input,'{consultas,0,resultados}','[]');
 end case;
 insert into public.evaluaciones_normativas(id,ejecucion_id,modelo_id,prompt_version,schema_version,entrada_canonica,paso_clave)
 select v_id,ejecucion_id,modelo_id,prompt_version,schema_version,v_input,'prueba_invalida' from public.evaluaciones_normativas where id='19000000-0000-4000-8000-000000000090';
 insert into public.evaluacion_hechos values(v_id,'19000000-0000-4000-8000-000000000070');
 insert into public.evaluacion_consultas values(v_id,'19000000-0000-4000-8000-000000000080');
 update public.evaluaciones_normativas set estado='sin_coincidencias',respuesta_canonica='{"schema_version":"neurocnt_resultado_normativo.v1","estado":"sin_coincidencias","candidatas":[],"omisiones":[]}' where id=v_id;
 set constraints all immediate;
end $$;
select throws_ok($v$select pg_temp.snapshot_falso19('valor')$v$,'P0001','neurocnt_snapshot_hecho_valor','snapshot no puede invertir valor de UUID valido');
-- Capa trigger: la consulta entregada conserva su unico fragmento (entrada valida para
-- neurocnt_solicitud_evaluacion_normativa.v1) pero con el texto alterado.
select throws_ok($v$select pg_temp.snapshot_falso19('fragmento_alterado')$v$,'P0001','neurocnt_snapshot_fragmentos','consulta entregada incluye todos fragmentos');
-- Capa CHECK neurocnt_evaluacion_entrada_esquema: una consulta completada sin fragmentos ni
-- siquiera llega al trigger (solo con pg_jsonschema real).
select case when exists (select 1 from pg_extension where extname='pg_jsonschema')
 then throws_ok($v$select pg_temp.snapshot_falso19('resultados_vacios')$v$,'23514',null,'el esquema de entrada rechaza una consulta completada sin fragmentos')
 else skip(1,'requiere pg_jsonschema real: el arnes acepta cualquier JSON y la consulta vacia llegaria al trigger') end;
select throws_ok($$insert into public.evaluaciones_normativas(ejecucion_id,modelo_id,prompt_version,schema_version,entrada_canonica) select ejecucion_id,modelo_id,prompt_version,schema_version,entrada_canonica from public.evaluaciones_normativas where id='19000000-0000-4000-8000-000000000090'$$,'P0001','neurocnt_paso_ya_confirmado','paso exitoso no se invoca otra vez');
select throws_ok($$select public.finalizar_neurocnt((select ejecucion from ids19),(select token from public.neurocnt_ejecuciones where id=(select ejecucion from ids19)),'completada_con_omisiones')$$,'P0001','neurocnt_omisiones_estado','omisiones exige motivo');
select throws_ok($$select public.finalizar_neurocnt((select ejecucion from ids19),(select token from public.neurocnt_ejecuciones where id=(select ejecucion from ids19)),'fallida_reintentable')$$,'P0001','neurocnt_error_estado','fallo exige codigo seguro');
select lives_ok($$select public.finalizar_neurocnt((select ejecucion from ids19),(select token from public.neurocnt_ejecuciones where id=(select ejecucion from ids19)),'completada')$$,'cierre completo tras candidatas soportadas');
select is((select count(*)::integer from public.custodia_eventos where objeto_tipo='neurocnt' and objeto_id=(select ejecucion from ids19)),3,'custodia registro inicio cierre');
select is((select resultado_canonico->'clasificaciones_ids' from public.neurocnt_ejecuciones where id=(select ejecucion from ids19)),'["19000000-0000-4000-8000-000000000100"]'::jsonb,'resultado server refleja candidatas persistidas');
select throws_ok($$select public.latido_neurocnt((select ejecucion from ids19),gen_random_uuid())$$,'P0001','neurocnt_posesion_invalida','token incorrecto rechazado');
select ok(not has_table_privilege('qtpillo_worker','public.neurocnt_ejecuciones','INSERT,UPDATE,DELETE'),'cola solo RPC');
select ok(not has_table_privilege('qtpillo_api','public.evaluaciones_normativas','INSERT,UPDATE,DELETE'),'API lectura');
select ok(not has_function_privilege('authenticated','public.tomar_neurocnt(text)','EXECUTE'),'ciudadano no toma trabajo');
select ok(not has_table_privilege('anon','public.extracciones_visuales','SELECT'),'anon sin privilegio internals');
select ok(not has_table_privilege('qtpillo_worker','public.fuentes_normativas','INSERT,UPDATE'),'worker no habilita sus fuentes');
select ok(not public.neurocnt_url_permitida('https://normativa.example.test.evil/ley','normativa.example.test','https://normativa.example.test/ley'),'dominio sufijo malicioso');
select ok(not public.neurocnt_url_permitida('https://normativa.example.test/ley/%2e%2e/secret','normativa.example.test','https://normativa.example.test/ley'),'traversal codificado');
select ok(not public.neurocnt_url_permitida('https://normativa.example.test/ley?token=secret','normativa.example.test','https://normativa.example.test/ley'),'sin URL firmada');
-- Reintentos finitos, token rota y los fallos previos permanecen.
select public.registrar_neurocnt('19000000-0000-4000-8000-000000000030','19000000-0000-4000-8000-000000000010',(select pipeline_version from public.analisis where id='19000000-0000-4000-8000-000000000030'),'test19-retry',2::smallint,2::smallint);
create temporary table retry19 as select id,token from public.tomar_neurocnt('retry-worker');
select lives_ok($$select public.finalizar_neurocnt((select id from retry19),(select token from retry19),'fallida_reintentable','proveedor_temporal')$$,'fallo reintentable persistido');
select count(*) from public.tomar_neurocnt('retry-worker-2');
select is((select intento::integer from public.neurocnt_ejecuciones where id=(select id from retry19)),2,'segundo intento incrementa');
select throws_ok($$select public.latido_neurocnt((select id from retry19),(select token from retry19))$$,'P0001','neurocnt_posesion_invalida','token viejo revocado tras retry');
select lives_ok($$select public.finalizar_neurocnt((select id from retry19),(select token from public.neurocnt_ejecuciones where id=(select id from retry19)),'fallida_reintentable','proveedor_temporal')$$,'agotamiento cierra definitivamente');
select is((select estado::text from public.neurocnt_ejecuciones where id=(select id from retry19)),'fallida_definitiva','max intentos finito');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"19000000-0000-4000-8000-000000000001","is_anonymous":false}',true);
select is((select count(*)::integer from public.hechos_visuales),0,'ciudadano propio no lee internals');
select set_config('request.jwt.claims','{"sub":"19000000-0000-4000-8000-000000000004","is_anonymous":false}',true);
select is((select count(*)::integer from public.hechos_visuales),0,'sesion ajena no lee internals');
select set_config('request.jwt.claims','{"sub":"19000000-0000-4000-8000-000000000002","is_anonymous":false}',true);
select is((select count(*)::integer from public.hechos_visuales),1,'validador lee soporte');
select set_config('request.jwt.claims','{"sub":"19000000-0000-4000-8000-000000000002","is_anonymous":true}',true);
select is((select count(*)::integer from public.hechos_visuales),0,'sesion anonima no lee soporte');
reset role;
set local role qtpillo_api;
select is((select count(*)::integer from public.hechos_visuales),1,'API lee soporte');
reset role;
set local role qtpillo_worker;
select is((select count(*)::integer from public.hechos_visuales),1,'worker lee soporte sin bypassrls');
select throws_ok($$update public.neurocnt_ejecuciones set estado='pendiente'$$,'42501',null,'worker no salta RPC de cola');
reset role;
select * from finish();
rollback;
