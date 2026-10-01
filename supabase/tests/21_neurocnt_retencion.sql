-- NeuroCNT: retencion privilegiada; grafo sintetico completo sin desactivar triggers.
-- Fixture equivalente a test19, IDs propios para ejecucion independiente.
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
-- Membresia y acceso a pgTAP se revierten con el ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
-- Fixture honesto: la fuente de prueba esta marcada simulada y la guardia de llamada
-- (lote 83) solo admite simuladas con qtpillo.entorno=desarrollo (fail-closed).
select set_config('qtpillo.entorno','desarrollo',true);
select * from no_plan();
-- El catalogo se habilita por la via humana auditada (lote 75) tras crear la identidad administradora.
insert into auth.users(instance_id,id,aud,role,email,created_at,updated_at) values
('00000000-0000-0000-0000-000000000000','21000000-0000-4000-8000-000000000001','authenticated','authenticated','autor@t21.test',now(),now()),
('00000000-0000-0000-0000-000000000000','21000000-0000-4000-8000-000000000002','authenticated','authenticated','val@t21.test',now(),now()),
('00000000-0000-0000-0000-000000000000','21000000-0000-4000-8000-000000000003','authenticated','authenticated','admin@t21.test',now(),now());
update public.perfiles set rol='validador' where id='21000000-0000-4000-8000-000000000002';
update public.perfiles set rol='administrador' where id='21000000-0000-4000-8000-000000000003';
-- Habilitar C.24 por la unica via humana (publicar_corpus_cnt), nunca UPDATE directo.
select set_config('request.jwt.claims','{"sub":"21000000-0000-4000-8000-000000000003","role":"authenticated"}',true);
select public.publicar_corpus_cnt(jsonb_build_array(
  jsonb_build_object('op','actualizar','objeto','infraccion','codigo','C.24',
    'esperado',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado,'aplica',aplica) from public.infracciones where codigo='C.24'),
    'nuevo',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',true,'verificado',true,'aplica',aplica) from public.infracciones where codigo='C.24'))
));
select set_config('request.jwt.claims','',true);
insert into public.reportes(id,autor_id,ubicacion,aviso_legal_id,consentimiento_hash)
 select '21000000-0000-4000-8000-000000000010','21000000-0000-4000-8000-000000000001',extensions.st_setsrid(extensions.st_makepoint(-75.58,6.24),4326)::extensions.geography,id,sha256 from public.avisos_legales where vigente_hasta is null;
insert into public.evidencias(id,reporte_id,tipo,orden,bucket,ruta_storage,mime,tamano_bytes,sha256_servidor,derivada_de,modelo_id,regiones_redactadas,ancho_px,alto_px,integridad_verificada_en) values
('21000000-0000-4000-8000-000000000020','21000000-0000-4000-8000-000000000010','original',1,'evidencias-originales','21000000-0000-4000-8000-000000000001/21000000-0000-4000-8000-000000000010/21000000-0000-4000-8000-000000000020.jpg','image/jpeg',500,repeat('1',64),null,null,null,100,100,now()),
('21000000-0000-4000-8000-000000000021','21000000-0000-4000-8000-000000000010','redactada',1,'evidencias-derivadas','21000000-0000-4000-8000-000000000001/21000000-0000-4000-8000-000000000010/21000000-0000-4000-8000-000000000021_redactada.jpg','image/jpeg',500,repeat('2',64),'21000000-0000-4000-8000-000000000020',(select id from public.modelos_ia where clave='redaccion-egoblur-gen2'),'[{"tipo":"rostro","bbox":[0.05,0.05,0.2,0.25]}]'::jsonb,100,100,now());
insert into public.analisis(id,reporte_id) values('21000000-0000-4000-8000-000000000030','21000000-0000-4000-8000-000000000010');
update public.analisis a set estado='en_proceso',pipeline_version=(select c.valor->>'version' from antifraude.perfiles_ejecucion p join public.configuraciones c on c.id=p.configuracion_pipeline_id where p.id=a.perfil_ejecucion_id) where a.id='21000000-0000-4000-8000-000000000030';
insert into public.modelos_ia(id,clave,nombre,proveedor,tipo,version,prompt_version,licencia) values
('21000000-0000-4000-8000-000000000040','t21-vlm','t21-vlm','mock','vlm','1','visual.v1','MIT'),
('21000000-0000-4000-8000-000000000041','t21-llm','t21-llm','mock','llm','1','normativo.v1','MIT');
insert into public.fuentes_normativas(id,tipo,titulo,dominio,url_base,referencia_oficial,activa,verificada,simulada) values
('21000000-0000-4000-8000-000000000050','ley','Fuente simulada de prueba','normativa.example.test','https://normativa.example.test/ley','Solo prueba',true,true,true);
create temporary table ids21 as select public.registrar_neurocnt('21000000-0000-4000-8000-000000000030','21000000-0000-4000-8000-000000000010',(select pipeline_version from public.analisis where id='21000000-0000-4000-8000-000000000030'),'test21') as ejecucion;
select count(*) from public.tomar_neurocnt('test21-worker');
select set_config('qtpillo.neurocnt_token',(select token::text from public.neurocnt_ejecuciones where id=(select ejecucion from ids21)),true);
-- Snapshot completo de entrada, sin bytes/URLs firmadas ni placa.
insert into public.extracciones_visuales(id,ejecucion_id,modelo_id,prompt_version,schema_version,entrada_canonica)
select '21000000-0000-4000-8000-000000000060',ejecucion,'21000000-0000-4000-8000-000000000040','visual.v1','neurocnt_hechos_visuales.v1',
jsonb_build_object('schema_version','neurocnt_solicitud_visual.v1','extraccion_id','21000000-0000-4000-8000-000000000060','modelo_id','21000000-0000-4000-8000-000000000040','prompt_version','visual.v1','schema_salida','neurocnt_hechos_visuales.v1','catalogo_version',1,
'evidencias',jsonb_build_array(jsonb_build_object('evidencia_id','21000000-0000-4000-8000-000000000021','orden',1,'transformacion_version','redaccion.v1','mime_type','image/jpeg','bytes',500,'longitud_px',100,'altura_px',100)),
'catalogo',(select jsonb_agg(to_jsonb(h)-'activo') from public.hechos_catalogo h where clave='conductor.casco' and version=1)) from ids21;
insert into public.extraccion_evidencias values('21000000-0000-4000-8000-000000000060','21000000-0000-4000-8000-000000000021',1);
insert into public.hechos_visuales(id,extraccion_id,orden,clave,catalogo_version,valor_texto,confianza) values('21000000-0000-4000-8000-000000000070','21000000-0000-4000-8000-000000000060',1,'conductor.casco',1,'ausente',0.93);
insert into public.hechos_evidencias values('21000000-0000-4000-8000-000000000070','21000000-0000-4000-8000-000000000021',0.1,0.2,0.3,0.4,'Region cabeza');
update public.extracciones_visuales set traza_id='traza-visual-sintetica',estado='valida',respuesta_canonica='{"schema_version":"neurocnt_hechos_visuales.v1","hechos":[{"clave":"conductor.casco","catalogo_version":1,"valor":"ausente","indeterminado":false,"confianza":0.93,"soportes":[{"evidencia_id":"21000000-0000-4000-8000-000000000021","bbox":[0.1,0.2,0.3,0.4],"descripcion":"Region cabeza"}]}]}' where id='21000000-0000-4000-8000-000000000060';
set constraints all immediate;
set constraints all deferred;
insert into public.consultas_normativas(id,ejecucion_id,fuente_id,entrada_canonica,terminos_busqueda,url_solicitada,proveedor_version)
select '21000000-0000-4000-8000-000000000080',ejecucion,'21000000-0000-4000-8000-000000000050',jsonb_build_object('schema_version','neurocnt_solicitud_consulta_normativa.v1','fuente_id','21000000-0000-4000-8000-000000000050','ejecucion_id',ejecucion,'hechos',jsonb_build_array(jsonb_build_object('hecho_id','21000000-0000-4000-8000-000000000070','clave','conductor.casco','catalogo_version',1,'valor','ausente','indeterminado',false,'confianza',0.93)),'jurisdiccion',null,'fecha',null,'codigos_habilitados',jsonb_build_array('C.24')),'casco','https://normativa.example.test/ley/casco','mock.v1' from ids21;
insert into public.consulta_resultados(consulta_id,orden,url_final,titulo,referencia_detectada,fragmento_snapshot,puntaje_recuperacion) values('21000000-0000-4000-8000-000000000080',1,'https://normativa.example.test/ley/casco','Prueba','Referencia simulada','Texto normativo simulado de prueba',0.9);
update public.consultas_normativas set estado='completada' where id='21000000-0000-4000-8000-000000000080';
set constraints all immediate;
set constraints all deferred;
insert into public.evaluaciones_normativas(id,ejecucion_id,modelo_id,prompt_version,schema_version,entrada_canonica)
select '21000000-0000-4000-8000-000000000090',ejecucion,'21000000-0000-4000-8000-000000000041','normativo.v1','neurocnt_resultado_normativo.v1',
jsonb_build_object('schema_version','neurocnt_solicitud_evaluacion_normativa.v1','evaluacion_id','21000000-0000-4000-8000-000000000090','modelo_id','21000000-0000-4000-8000-000000000041','prompt_version','normativo.v1','schema_salida','neurocnt_resultado_normativo.v1','catalogo_version',1,'confianza_version','autodeclarada.v1',
'caso',jsonb_build_object('schema_version','neurocnt_caso_clasificacion.v1','ejecucion_id',ejecucion,'hechos',jsonb_build_array(jsonb_build_object('hecho_id','21000000-0000-4000-8000-000000000070','clave','conductor.casco','catalogo_version',1,'valor','ausente','indeterminado',false,'confianza',0.93)),'contexto',jsonb_build_object('disponible',false,'ciudad_id',null,'fecha_hora_local',null),'vehiculo',null,'capacidades_evaluables',jsonb_build_array('casco'),'capacidades_omitidas','[]'::jsonb),
'consultas',jsonb_build_array(jsonb_build_object('consulta_id','21000000-0000-4000-8000-000000000080','fuente_id','21000000-0000-4000-8000-000000000050','estado','completada','resultados',(select jsonb_agg(to_jsonb(r)-'consulta_id') from public.consulta_resultados r where consulta_id='21000000-0000-4000-8000-000000000080'))),
'catalogo_habilitado',jsonb_build_array(jsonb_build_object('codigo','C.24','literal',null))) from ids21;
insert into public.evaluacion_hechos values('21000000-0000-4000-8000-000000000090','21000000-0000-4000-8000-000000000070');
insert into public.evaluacion_consultas values('21000000-0000-4000-8000-000000000090','21000000-0000-4000-8000-000000000080');
insert into public.clasificaciones(id,analisis_id,reporte_id,fuente,codigo_infraccion,confianza,razonamiento,esquema_valido,modelo_id,prompt_version,neurocnt_ejecucion_id,evaluacion_normativa_id,metodo)
select '21000000-0000-4000-8000-000000000100','21000000-0000-4000-8000-000000000030','21000000-0000-4000-8000-000000000010','neurocnt','C.24',0.86,'Fundamento de prueba',true,'21000000-0000-4000-8000-000000000041','normativo.v1',ejecucion,'21000000-0000-4000-8000-000000000090','llm_fundamentado' from ids21;
insert into public.clasificacion_hechos values('21000000-0000-4000-8000-000000000100','21000000-0000-4000-8000-000000000070');
insert into public.clasificacion_soportes_normativos values('21000000-0000-4000-8000-000000000100','21000000-0000-4000-8000-000000000080',1);
update public.evaluaciones_normativas set traza_id='traza-normativa-sintetica',estado='con_candidatas',respuesta_canonica='{"schema_version":"neurocnt_resultado_normativo.v1","estado":"con_candidatas","candidatas":[{"codigo":"C.24","literal":null,"confianza":0.86,"hechos_ids":["21000000-0000-4000-8000-000000000070"],"soportes_normativos":[{"consulta_id":"21000000-0000-4000-8000-000000000080","resultado_orden":1}],"explicacion":"Fundamento de prueba","incertidumbres":[]}],"omisiones":[]}' where id='21000000-0000-4000-8000-000000000090';
set constraints all immediate;
set constraints all deferred;
select public.finalizar_neurocnt((select ejecucion from ids21),(select token from public.neurocnt_ejecuciones where id=(select ejecucion from ids21)),'completada');
-- Congelar contenido probatorio antes de la purga para comprobar igualdad exacta.
create temporary table antes21 as
select (select to_jsonb(x)-array['entrada_canonica','respuesta_canonica','traza_id','anonimizado_en'] from public.extracciones_visuales x where id='21000000-0000-4000-8000-000000000060') visual,
 (select to_jsonb(x)-array['entrada_canonica','respuesta_canonica','traza_id','anonimizado_en'] from public.evaluaciones_normativas x where id='21000000-0000-4000-8000-000000000090') evaluacion,
 (select to_jsonb(x)-array['entrada_canonica','terminos_busqueda','anonimizado_en'] from public.consultas_normativas x where id='21000000-0000-4000-8000-000000000080') consulta,
 (select to_jsonb(x) from public.consulta_resultados x where consulta_id='21000000-0000-4000-8000-000000000080') fragmento,
 (select to_jsonb(x) from public.hechos_visuales x where id='21000000-0000-4000-8000-000000000070') hecho,
 (select jsonb_agg(to_jsonb(x) order by x.id) from public.custodia_eventos x where reporte_id='21000000-0000-4000-8000-000000000010') custodia;
select ok((select entrada_hash is not null and respuesta_hash is not null and entrada_canonica is not null and respuesta_canonica is not null and traza_id is not null from public.extracciones_visuales where id='21000000-0000-4000-8000-000000000060'),'fixture visual contiene datos y huellas antes de borrar');
select ok((select entrada_hash is not null and respuesta_hash is not null and traza_id is not null from public.evaluaciones_normativas where id='21000000-0000-4000-8000-000000000090'),'fixture evaluacion contiene huellas y traza antes de borrar');

-- El worker real no obtiene una excepcion de inmutabilidad para anonimizar.
set local role qtpillo_worker;
select throws_like($$update public.extracciones_visuales set entrada_canonica=null,respuesta_canonica=null,traza_id=null,anonimizado_en=clock_timestamp() where id='21000000-0000-4000-8000-000000000060'$$,'%neurocnt_%','worker no anonimiza extraccion cerrada');
select throws_like($$update public.evaluaciones_normativas set entrada_canonica=null,respuesta_canonica=null,traza_id=null,anonimizado_en=clock_timestamp() where id='21000000-0000-4000-8000-000000000090'$$,'%neurocnt_%','worker no anonimiza evaluacion cerrada');
select throws_like($$update public.consultas_normativas set entrada_canonica=null,terminos_busqueda='[anonimizado]',anonimizado_en=clock_timestamp() where id='21000000-0000-4000-8000-000000000080'$$,'%neurocnt_%','worker no anonimiza consulta cerrada');
select throws_ok($$select public.neurocnt_es_anonimizacion('extracciones_visuales','{}','{}')$$,'42501',null,'worker no invoca helper privilegiado');
reset role;
select throws_like($$update public.extracciones_visuales set entrada_canonica=null,respuesta_canonica=null,traza_id=null,anonimizado_en=clock_timestamp() where id='21000000-0000-4000-8000-000000000060'$$,'%neurocnt_%','incluso owner requiere reporte purgado antes de anonimizar');

update public.reportes set estado='en_analisis' where id='21000000-0000-4000-8000-000000000010' and estado='recibido';
update public.reportes set estado='descartado' where id='21000000-0000-4000-8000-000000000010';
select lives_ok($$update public.reportes set estado='purgado',purgado_en=clock_timestamp() where id='21000000-0000-4000-8000-000000000010'$$,'owner purga expediente y anonimiza NeuroCNT atomicamente');
select lives_ok($$set constraints all immediate$$,'purga respeta CHECK diferidos y FKs del grafo cerrado');
select ok((select entrada_canonica is null and respuesta_canonica is null and traza_id is null and anonimizado_en is not null from public.extracciones_visuales where id='21000000-0000-4000-8000-000000000060'),'extraccion pierde snapshots y traza');
select ok((select entrada_canonica is null and respuesta_canonica is null and traza_id is null and anonimizado_en is not null from public.evaluaciones_normativas where id='21000000-0000-4000-8000-000000000090'),'evaluacion pierde snapshots y traza');
select ok((select entrada_canonica is null and terminos_busqueda='[anonimizado]' and anonimizado_en is not null from public.consultas_normativas where id='21000000-0000-4000-8000-000000000080'),'consulta pierde entrada y terminos del caso');
select is((select descripcion from public.hechos_evidencias where hecho_id='21000000-0000-4000-8000-000000000070'),'[anonimizado]','descripcion visual saneada');
select ok((select razonamiento='[anonimizado]' and detalle='{}'::jsonb and respuesta_cruda is null and traza_id is null from public.clasificaciones where id='21000000-0000-4000-8000-000000000100'),'candidata pierde explicacion y detalles del caso');
select is((select to_jsonb(x)-array['entrada_canonica','respuesta_canonica','traza_id','anonimizado_en'] from public.extracciones_visuales x where id='21000000-0000-4000-8000-000000000060'),(select visual from antes21),'extraccion conserva exactamente IDs, hashes, modelo y estado');
select is((select to_jsonb(x)-array['entrada_canonica','respuesta_canonica','traza_id','anonimizado_en'] from public.evaluaciones_normativas x where id='21000000-0000-4000-8000-000000000090'),(select evaluacion from antes21),'evaluacion conserva exactamente IDs, hashes, modelo y estado');
select is((select to_jsonb(x)-array['entrada_canonica','terminos_busqueda','anonimizado_en'] from public.consultas_normativas x where id='21000000-0000-4000-8000-000000000080'),(select consulta from antes21),'consulta conserva fuente, URL, hash y estado');
select is((select to_jsonb(x) from public.consulta_resultados x where consulta_id='21000000-0000-4000-8000-000000000080'),(select fragmento from antes21),'fragmento institucional y hash permanecen exactos');
select is((select to_jsonb(x) from public.hechos_visuales x where id='21000000-0000-4000-8000-000000000070'),(select hecho from antes21),'hecho tipado permanece exacto');
select is((select count(*)::integer from public.clasificaciones c join public.clasificacion_hechos h on h.clasificacion_id=c.id join public.hechos_visuales v on v.id=h.hecho_id join public.hechos_evidencias s on s.hecho_id=v.id join public.extraccion_evidencias e on e.extraccion_id=v.extraccion_id and e.evidencia_id=s.evidencia_id join public.evaluacion_hechos eh on eh.evaluacion_id=c.evaluacion_normativa_id and eh.hecho_id=v.id join public.clasificacion_soportes_normativos n on n.clasificacion_id=c.id join public.consulta_resultados r on r.consulta_id=n.consulta_id and r.orden=n.resultado_orden join public.evaluacion_consultas ec on ec.evaluacion_id=c.evaluacion_normativa_id and ec.consulta_id=r.consulta_id where c.id='21000000-0000-4000-8000-000000000100'),1,'todas las relaciones de soporte y entrada sobreviven la purga');
select ok(not exists(select 1 from antes21 a,jsonb_array_elements(a.custodia) anterior where not exists(select 1 from public.custodia_eventos c where to_jsonb(c)=anterior)),'eventos previos de custodia permanecen byte-equivalentes en JSONB');
select is((select count(*)::integer from public.custodia_eventos where reporte_id='21000000-0000-4000-8000-000000000010' and accion='retencion_datos_anonimizados' and payload->'campos' @> '["neurocnt_snapshots"]'::jsonb),1,'custodia registra una anonimizacion NeuroCNT');
select lives_ok($$update public.reportes set estado='purgado' where id='21000000-0000-4000-8000-000000000010'$$,'repetir estado purgado no reescribe snapshots');
select is((select count(*)::integer from public.custodia_eventos where reporte_id='21000000-0000-4000-8000-000000000010' and accion='retencion_datos_anonimizados' and payload->'campos' @> '["neurocnt_snapshots"]'::jsonb),1,'repeticion no duplica custodia de anonimizado');
select throws_like($$update public.extracciones_visuales set entrada_hash=repeat('f',64) where id='21000000-0000-4000-8000-000000000060'$$,'%neurocnt_%','purga no habilita alterar hashes conservados');
select * from finish();
rollback;
