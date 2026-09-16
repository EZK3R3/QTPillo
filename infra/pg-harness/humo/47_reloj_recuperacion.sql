-- Humo del defecto de reloj de NeuroCNT (lote 47). No es una prueba pgTAP: no
-- vive en supabase/tests. Reproduce la latencia real que el arnés no tiene y
-- muestra el veredicto de la guarda neurocnt_fecha_recuperacion_invalida.
-- Uso: psql -X -w -v ON_ERROR_STOP=1 -d <base del arnés> -f este archivo
-- Antes del lote 47 la insercion es RECHAZADA; despues es ACEPTADA.
-- Termina siempre en rollback: no deja filas.
begin;
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;

insert into auth.users(instance_id,id,aud,role,email,created_at,updated_at) values
('00000000-0000-0000-0000-000000000000','47000000-0000-4000-8000-000000000001','authenticated','authenticated','autor@h47.test',now(),now());
insert into public.reportes(id,autor_id,ubicacion,aviso_legal_id,consentimiento_hash)
 select '47000000-0000-4000-8000-000000000010','47000000-0000-4000-8000-000000000001',extensions.st_setsrid(extensions.st_makepoint(-75.58,6.24),4326)::text,id,sha256 from public.avisos_legales where vigente_hasta is null;
insert into public.evidencias(id,reporte_id,tipo,orden,bucket,ruta_storage,mime,tamano_bytes,sha256_servidor,ancho_px,alto_px,integridad_verificada_en) values
('47000000-0000-4000-8000-000000000020','47000000-0000-4000-8000-000000000010','original',1,'evidencias-originales','47000000-0000-4000-8000-000000000001/47000000-0000-4000-8000-000000000010/47000000-0000-4000-8000-000000000020.jpg','image/jpeg',500,repeat('1',64),100,100,now());
insert into public.analisis(id,reporte_id) values('47000000-0000-4000-8000-000000000030','47000000-0000-4000-8000-000000000010');
update public.analisis a set estado='en_proceso',pipeline_version=(select c.valor->>'version' from antifraude.perfiles_ejecucion p join public.configuraciones c on c.id=p.configuracion_pipeline_id where p.id=a.perfil_ejecucion_id) where a.id='47000000-0000-4000-8000-000000000030';
insert into public.fuentes_normativas(id,tipo,titulo,dominio,url_base,referencia_oficial,activa,verificada) values
('47000000-0000-4000-8000-000000000050','ley','Fuente simulada de humo','normativa.example.test','https://normativa.example.test/ley','Solo prueba',true,true);
create temporary table ids47 as select public.registrar_neurocnt('47000000-0000-4000-8000-000000000030','47000000-0000-4000-8000-000000000010',(select pipeline_version from public.analisis where id='47000000-0000-4000-8000-000000000030'),'humo47') as ejecucion;
select count(*) from public.tomar_neurocnt('humo47-worker');
select set_config('qtpillo.neurocnt_token',(select token::text from public.neurocnt_ejecuciones where id=(select ejecucion from ids47)),true);

-- Latencia real simulada: en la transaccion, now() ya no avanza y
-- clock_timestamp() si. Contra el pooler remoto la deriva medida fue de 2,716 s.
select pg_sleep(3);

insert into public.consultas_normativas(id,ejecucion_id,fuente_id,entrada_canonica,terminos_busqueda,url_solicitada,proveedor_version)
select '47000000-0000-4000-8000-000000000080',ejecucion,'47000000-0000-4000-8000-000000000050',
 jsonb_build_object('schema_version','neurocnt_solicitud_consulta_normativa.v1','fuente_id','47000000-0000-4000-8000-000000000050','ejecucion_id',ejecucion,'hechos','[]'::jsonb,'jurisdiccion',null,'fecha',null,'codigos_habilitados',jsonb_build_array('C.24')),
 'casco','https://normativa.example.test/ley/casco','mock.v1' from ids47;

select 'deriva' as medida,
 now() as reloj_transaccion,
 clock_timestamp() as reloj_real,
 (select creado_en from public.consultas_normativas where id='47000000-0000-4000-8000-000000000080') as consulta_creado_en,
 (select creado_en from public.consultas_normativas where id='47000000-0000-4000-8000-000000000080') - now() as consulta_menos_now,
 (select pg_get_expr(d.adbin,d.adrelid) from pg_attrdef d join pg_attribute a on a.attrelid=d.adrelid and a.attnum=d.adnum where d.adrelid='public.consulta_resultados'::regclass and a.attname='recuperado_en') as default_recuperado_en;

do $$
begin
 insert into public.consulta_resultados(consulta_id,orden,url_final,titulo,referencia_detectada,fragmento_snapshot,puntaje_recuperacion)
 values('47000000-0000-4000-8000-000000000080',1,'https://normativa.example.test/ley/casco','Prueba','Referencia simulada','Texto normativo simulado de prueba',0.9);
 raise notice 'RESULTADO: insercion ACEPTADA; recuperado_en=% ; creado_en=%',
  (select recuperado_en from public.consulta_resultados where consulta_id='47000000-0000-4000-8000-000000000080' and orden=1),
  (select creado_en from public.consultas_normativas where id='47000000-0000-4000-8000-000000000080');
exception when others then
 raise notice 'RESULTADO: insercion RECHAZADA; sqlstate=% mensaje=%', sqlstate, sqlerrm;
end $$;

rollback;
