-- =============================================================================
-- QTPillo · test 147 · recuperación de NeuroCNT · valida lote 147
-- Cubre DA-56 (operación durable NeuroCNT) y DA-82 (cola con posesión).
-- Garantía: una llamada abierta de un intento perdido se cierra con las filas que su cierre
-- exige (extraccion_evidencias; evaluacion_hechos) y el cierre diferido la acepta; sin ellas lo
-- rechaza con neurocnt_snapshot_evidencias. recuperar_neurocnt_colgados() no toca leases vivos
-- ni subtrabajos de análisis abiertos; cierra los leases vencidos en fallida_reintentable o
-- fallida_definitiva (neurocnt_lease_expirado) según intentos y análisis (cerrado o reservado al
-- simulador), cierra como neurocnt_analisis_cerrado los subtrabajos vivos de un análisis
-- cerrado, sigue con las demás cuando una no se deja cerrar y registra la custodia; solo
-- pg_cron la ejecuta (job neurocnt_recuperar_colgados). tomar_neurocnt_de cierra igual el
-- intento perdido. reintentar_analisis con neurocnt_ejecucion_no_tomada y un subtrabajo vivo
-- espera al vencimiento del lease y no consume el primer intento de la racha (custodia
-- pospuesto); el siguiente sí lo consume y agota la corrida; sin subtrabajo vivo conserva el
-- backoff. Todo revierte.
-- =============================================================================
begin;
grant qtpillo_worker to postgres;
select * from no_plan();

-- -----------------------------------------------------------------------------
-- Datos propios: diez reportes con su análisis en proceso, dos con evidencia redactada, y
-- modelos visual y normativo de prueba.
-- -----------------------------------------------------------------------------
insert into auth.users(instance_id,id,aud,role,email,created_at,updated_at) values
('00000000-0000-0000-0000-000000000000','14700000-0000-4000-8000-000000000001','authenticated','authenticated','autor@t147.test',now(),now());
insert into public.reportes(id,autor_id,ubicacion,aviso_legal_id,consentimiento_hash)
 select ('14700000-0000-4000-8000-0000000000a' || v.n)::uuid,'14700000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.58,6.24),4326)::extensions.geography,a.id,a.sha256
   from public.avisos_legales a
  cross join (values ('0'),('1'),('2'),('3'),('4'),('5'),('6'),('7'),('8'),('9')) v(n)
  where a.vigente_hasta is null;
insert into public.analisis(id,reporte_id)
 select ('14700000-0000-4000-8000-0000000000c' || v.n)::uuid, ('14700000-0000-4000-8000-0000000000a' || v.n)::uuid
   from (values ('0'),('1'),('2'),('3'),('4'),('5'),('6'),('7'),('8'),('9')) v(n);
update public.analisis a
   set estado='en_proceso',
       pipeline_version=(select c.valor->>'version' from antifraude.perfiles_ejecucion p
                           join public.configuraciones c on c.id=p.configuracion_pipeline_id
                          where p.id=a.perfil_ejecucion_id)
 where a.reporte_id::text like '14700000-0000-4000-8000-0000000000a_';

-- Evidencias: original y redactada de los reportes a1 y a2.
insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                               tamano_bytes, sha256_servidor, hash_cliente)
select ('14700000-0000-4000-8000-0000000000d' || v.n)::uuid, r.id, 'original', 1, 'evidencias-originales',
       r.autor_id::text || '/' || r.id::text || '/14700000-0000-4000-8000-0000000000d' || v.n || '.jpg',
       'image/jpeg', 500000, encode(extensions.digest('t147-o' || v.n, 'sha256'), 'hex'),
       encode(extensions.digest('t147-o' || v.n, 'sha256'), 'hex')
  from (values ('1'),('2')) v(n)
  join public.reportes r on r.id = ('14700000-0000-4000-8000-0000000000a' || v.n)::uuid;
insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                               tamano_bytes, sha256_servidor, derivada_de, modelo_id,
                               regiones_redactadas, ancho_px, alto_px, integridad_verificada_en)
select ('14700000-0000-4000-8000-0000000000e' || v.n)::uuid, r.id, 'redactada', 1, 'evidencias-derivadas',
       r.autor_id::text || '/' || r.id::text || '/14700000-0000-4000-8000-0000000000e' || v.n || '_redactada.jpg',
       'image/jpeg', 500, encode(extensions.digest('t147-r' || v.n, 'sha256'), 'hex'),
       ('14700000-0000-4000-8000-0000000000d' || v.n)::uuid,
       (select m.id from public.modelos_ia m where m.clave = 'redaccion-egoblur-gen2'),
       '[{"tipo":"rostro","bbox":[0.05,0.05,0.2,0.25]}]'::jsonb, 100, 100, now()
  from (values ('1'),('2')) v(n)
  join public.reportes r on r.id = ('14700000-0000-4000-8000-0000000000a' || v.n)::uuid;

insert into public.modelos_ia(id,clave,nombre,proveedor,tipo,version,prompt_version,licencia) values
('14700000-0000-4000-8000-0000000000f1','t147-vlm','t147-vlm','mock','vlm','1','visual.t147','MIT'),
('14700000-0000-4000-8000-0000000000f2','t147-llm','t147-llm','mock','llm','1','normativo.t147','MIT');

-- registrar(n, clave, max): subtrabajo NeuroCNT del análisis c<n>.
create temporary table e147 (nombre text primary key, id uuid not null);
create function pg_temp.registrar(p_n text, p_max smallint default 3) returns uuid
language plpgsql as $f$
declare v_id uuid;
begin
  v_id := public.registrar_neurocnt(('14700000-0000-4000-8000-0000000000c' || p_n)::uuid,
                                    ('14700000-0000-4000-8000-0000000000a' || p_n)::uuid,
                                    (select pipeline_version from public.analisis
                                      where id = ('14700000-0000-4000-8000-0000000000c' || p_n)::uuid),
                                    't147-' || p_n, 1::smallint, p_max);
  insert into e147 values (p_n, v_id);
  return v_id;
end $f$;
create function pg_temp.e(p_n text) returns uuid language sql as $f$ select id from e147 where nombre = p_n $f$;
-- tomar(n, worker): toma la ejecución y fija su token en la transacción.
create function pg_temp.tomar(p_n text, p_worker text) returns integer
language plpgsql as $f$
declare v_n integer;
begin
  select count(*) into v_n from public.tomar_neurocnt_de(p_worker, pg_temp.e(p_n));
  perform set_config('qtpillo.neurocnt_token',
                     (select token::text from public.neurocnt_ejecuciones where id = pg_temp.e(p_n)), true);
  return v_n;
end $f$;
create function pg_temp.estado(p_n text) returns text language sql as $f$
  select estado::text || ':' || coalesce(error_codigo, '') from public.neurocnt_ejecuciones where id = pg_temp.e(p_n) $f$;
-- extraccion(id, n, evidencia, prompt_entrada): extracción abierta como la deja el worker antes
-- de llamar al VLM: entrada completa y sin extraccion_evidencias.
create function pg_temp.extraccion(p_id uuid, p_n text, p_evidencia uuid, p_prompt_entrada text default 'visual.t147')
returns void language sql as $f$
  insert into public.extracciones_visuales(id,ejecucion_id,modelo_id,prompt_version,schema_version,entrada_canonica)
  values (p_id, pg_temp.e(p_n), '14700000-0000-4000-8000-0000000000f1', 'visual.t147', 'neurocnt_hechos_visuales.v1',
    jsonb_build_object('schema_version','neurocnt_solicitud_visual.v1','extraccion_id',p_id,
      'modelo_id','14700000-0000-4000-8000-0000000000f1','prompt_version',p_prompt_entrada,
      'schema_salida','neurocnt_hechos_visuales.v1','catalogo_version',1,
      'evidencias',jsonb_build_array(jsonb_build_object('evidencia_id',p_evidencia,'orden',1,
        'transformacion_version','redaccion.v1','mime_type','image/jpeg','bytes',500,'longitud_px',100,'altura_px',100)),
      'catalogo',(select jsonb_agg(to_jsonb(h)-'activo') from public.hechos_catalogo h
                   where h.clave='conductor.casco' and h.version=1)));
$f$;

-- Escenarios:
--   1: lease que vencerá con una extracción abierta; análisis abierto.
--   2: extracción válida y evaluación abierta; el análisis se cerrará.
--   3: el análisis volverá a pendiente reservado para el simulador.
--   4: presupuesto de un intento, ya usado.
--   5: fallida_reintentable cuyo análisis se cerrará.
--   6: pendiente con el análisis abierto.
--   7: extracción abierta que cita la evidencia de otro reporte: no se deja cerrar.
select pg_temp.registrar(n) from (values ('1'),('2'),('3'),('5'),('6'),('7')) v(n);
select pg_temp.registrar('4', 1::smallint);

select pg_temp.tomar('1', 'w147-a');
select pg_temp.extraccion('14700000-0000-4000-8000-000000000101', '1', '14700000-0000-4000-8000-0000000000e1');

select pg_temp.tomar('2', 'w147-a');
select pg_temp.extraccion('14700000-0000-4000-8000-000000000102', '2', '14700000-0000-4000-8000-0000000000e2');
insert into public.extraccion_evidencias values('14700000-0000-4000-8000-000000000102','14700000-0000-4000-8000-0000000000e2',1);
insert into public.hechos_visuales(id,extraccion_id,orden,clave,catalogo_version,valor_texto,confianza)
values('14700000-0000-4000-8000-000000000302','14700000-0000-4000-8000-000000000102',1,'conductor.casco',1,'ausente',0.93);
insert into public.hechos_evidencias
values('14700000-0000-4000-8000-000000000302','14700000-0000-4000-8000-0000000000e2',0.1,0.2,0.3,0.4,'Region cabeza');
update public.extracciones_visuales set estado='valida',
  respuesta_canonica='{"schema_version":"neurocnt_hechos_visuales.v1","hechos":[{"clave":"conductor.casco","catalogo_version":1,"valor":"ausente","indeterminado":false,"confianza":0.93,"soportes":[{"evidencia_id":"14700000-0000-4000-8000-0000000000e2","bbox":[0.1,0.2,0.3,0.4],"descripcion":"Region cabeza"}]}]}'
 where id='14700000-0000-4000-8000-000000000102';
set constraints all immediate;
set constraints all deferred;
insert into public.evaluaciones_normativas(id,ejecucion_id,modelo_id,prompt_version,schema_version,entrada_canonica)
select '14700000-0000-4000-8000-000000000202',pg_temp.e('2'),'14700000-0000-4000-8000-0000000000f2','normativo.t147','neurocnt_resultado_normativo.v1',
 jsonb_build_object('schema_version','neurocnt_solicitud_evaluacion_normativa.v1','evaluacion_id','14700000-0000-4000-8000-000000000202',
   'modelo_id','14700000-0000-4000-8000-0000000000f2','prompt_version','normativo.t147','schema_salida','neurocnt_resultado_normativo.v1',
   'catalogo_version',1,'confianza_version','autodeclarada.v1',
   'caso',jsonb_build_object('schema_version','neurocnt_caso_clasificacion.v1','ejecucion_id',pg_temp.e('2'),
     'hechos',jsonb_build_array(jsonb_build_object('hecho_id','14700000-0000-4000-8000-000000000302','clave','conductor.casco',
       'catalogo_version',1,'valor','ausente','indeterminado',false,'confianza',0.93)),
     'contexto',jsonb_build_object('disponible',false,'ciudad_id',null,'fecha_hora_local',null),'vehiculo',null,
     'capacidades_evaluables',jsonb_build_array('casco'),'capacidades_omitidas','[]'::jsonb),
   'consultas','[]'::jsonb,
   'catalogo_habilitado',jsonb_build_array(jsonb_build_object('codigo','C.24','literal','e')));

select pg_temp.tomar('3', 'w147-a');
select pg_temp.tomar('4', 'w147-a');
select pg_temp.tomar('5', 'w147-a');
select public.finalizar_neurocnt(pg_temp.e('5'),
  (select token from public.neurocnt_ejecuciones where id = pg_temp.e('5')),
  'fallida_reintentable', 'prueba_transitoria');
select pg_temp.tomar('7', 'w147-a');
select pg_temp.extraccion('14700000-0000-4000-8000-000000000107', '7', '14700000-0000-4000-8000-0000000000e1');

-- =============================================================================
-- 1. Firmas, privilegios y job
-- =============================================================================
select has_function('public','recuperar_neurocnt_colgados','existe recuperar_neurocnt_colgados()');
select has_function('public','neurocnt_cerrar_llamadas_abiertas',array['uuid'],'existe neurocnt_cerrar_llamadas_abiertas(uuid)');
select is((select prosecdef from pg_proc where oid='public.recuperar_neurocnt_colgados()'::regprocedure),true,
  'recuperar_neurocnt_colgados es security definer');
select is((select proconfig from pg_proc where oid='public.recuperar_neurocnt_colgados()'::regprocedure),
  array['search_path=""','lock_timeout=5s'],'recuperar_neurocnt_colgados fija search_path vacío y lock_timeout de 5 s');
select is((select prosecdef from pg_proc where oid='public.neurocnt_cerrar_llamadas_abiertas(uuid)'::regprocedure),false,
  'neurocnt_cerrar_llamadas_abiertas es security invoker: corre con el owner de quien la llama');
select is((select proconfig from pg_proc where oid='public.neurocnt_cerrar_llamadas_abiertas(uuid)'::regprocedure),
  array['search_path=""'],'neurocnt_cerrar_llamadas_abiertas fija search_path vacío');
select ok(not has_function_privilege(r,f,'EXECUTE'), r || ' no ejecuta ' || f)
  from unnest(array['anon','authenticated','service_role','qtpillo_api','qtpillo_worker','qtpillo_simulador']) r
 cross join unnest(array['public.recuperar_neurocnt_colgados()','public.neurocnt_cerrar_llamadas_abiertas(uuid)']) f;
select ok(has_function_privilege('qtpillo_worker',f,'EXECUTE'), 'qtpillo_worker sigue ejecutando ' || f)
  from unnest(array['public.tomar_neurocnt(text)','public.tomar_neurocnt_de(text,uuid)',
                    'public.reintentar_analisis(uuid,text,text,boolean,text,integer)']) f;
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace
            where n.nspname='public' and p.proname in ('tomar_neurocnt','tomar_neurocnt_de','reintentar_analisis',
                                                       'recuperar_neurocnt_colgados','neurocnt_cerrar_llamadas_abiertas')),5,
  'una sola firma por función: sin sobrecargas');
select is((select schedule from cron.job where jobname='neurocnt_recuperar_colgados'),'*/5 * * * *',
  'neurocnt_recuperar_colgados cada 5 minutos');
select ok((select command like '%public.recuperar_neurocnt_colgados()%' from cron.job where jobname='neurocnt_recuperar_colgados'),
  'y llama a recuperar_neurocnt_colgados()');
select is((select count(*)::int from cron.job where jobname='neurocnt_recuperar_colgados'),1,
  'un solo job por nombre: la migración desprograma antes de programar');

-- =============================================================================
-- 2. El cierre de una extracción abierta exige sus extraccion_evidencias
-- =============================================================================
create function pg_temp.cerrar_sin_hijos() returns void language plpgsql as $f$
begin
  perform set_config('qtpillo.neurocnt_token',
                     (select token::text from public.neurocnt_ejecuciones where id = pg_temp.e('1')), true);
  update public.extracciones_visuales set estado = 'fallida' where id = '14700000-0000-4000-8000-000000000101';
  set constraints public.trg_extracciones_cierre immediate;
end $f$;
select throws_ok('select pg_temp.cerrar_sin_hijos()', 'P0001', 'neurocnt_snapshot_evidencias',
  'cerrar como fallida una extracción abierta sin sus extraccion_evidencias lo rechaza el cierre diferido');

-- =============================================================================
-- 3. Leases vivos y análisis abiertos: nada que cerrar
-- =============================================================================
-- Contra una base con datos propios, una pasada previa cierra lo que ya estuviera colgado: los
-- recuentos siguientes son solo los de esta prueba (todo revierte con el rollback final).
select public.recuperar_neurocnt_colgados();
select is(public.recuperar_neurocnt_colgados(), 0, 'con los leases vivos y los análisis abiertos no cierra nada');
select is(pg_temp.estado('1'), 'en_proceso:', 'la ejecución con lease vivo sigue en_proceso');
select is((select estado::text from public.extracciones_visuales where id='14700000-0000-4000-8000-000000000101'),'en_proceso',
  'su extracción sigue abierta');
select is(pg_temp.estado('5'), 'fallida_reintentable:prueba_transitoria', 'un reintentable con el análisis abierto no se toca');
select is(pg_temp.estado('6'), 'pendiente:', 'un pendiente con el análisis abierto no se toca');

-- =============================================================================
-- 4. Leases vencidos y análisis cerrados
-- =============================================================================
create temporary table token147 as select id, token, latido_en from public.neurocnt_ejecuciones where id in (select id from e147);
update public.neurocnt_ejecuciones set latido_en = clock_timestamp() - interval '20 minutes'
 where id in (pg_temp.e('1'), pg_temp.e('2'), pg_temp.e('3'), pg_temp.e('4'), pg_temp.e('7'));
update public.analisis set estado='incompleto', error_codigo='prueba_cerrada'
 where id in ('14700000-0000-4000-8000-0000000000c2','14700000-0000-4000-8000-0000000000c5');
select public.reintentar_analisis('14700000-0000-4000-8000-0000000000c3', 'prueba_fallo', 'fallo de prueba');
update public.analisis set consumidor='simulador' where id='14700000-0000-4000-8000-0000000000c3';

select is(public.recuperar_neurocnt_colgados(), 5,
  'cierra cinco ejecuciones: la que no se deja cerrar no detiene a las demás');

select is(pg_temp.estado('1'), 'fallida_reintentable:neurocnt_lease_expirado',
  'lease vencido con intentos y análisis abierto: fallida_reintentable con neurocnt_lease_expirado');
select ok((select token is null and finalizado_en is not null from public.neurocnt_ejecuciones where id=pg_temp.e('1')),
  'sin token y con finalizado_en');
select is((select estado::text from public.extracciones_visuales where id='14700000-0000-4000-8000-000000000101'),'fallida',
  'la extracción abierta queda fallida');
select is((select jsonb_agg(jsonb_build_object('evidencia_id',evidencia_id,'orden',orden))
             from public.extraccion_evidencias where extraccion_id='14700000-0000-4000-8000-000000000101'),
          jsonb_build_array(jsonb_build_object('evidencia_id','14700000-0000-4000-8000-0000000000e1','orden',1)),
  'con las extraccion_evidencias de su entrada');
select is((select count(*)::int from public.custodia_eventos
            where objeto_id=pg_temp.e('1') and accion='neurocnt_estado' and payload->>'estado'='fallida_reintentable'),1,
  'la custodia registra el paso a fallida_reintentable');
select throws_ok(format('select public.latido_neurocnt(%L, %L)', pg_temp.e('1'), (select token from token147 where id=pg_temp.e('1'))),
  'P0001','neurocnt_posesion_invalida','el token del intento perdido ya no late');

select is(pg_temp.estado('2'), 'fallida_definitiva:neurocnt_lease_expirado',
  'lease vencido con el análisis cerrado: fallida_definitiva aunque queden intentos');
select is((select estado::text||':'||(respuesta_canonica->>'estado') from public.evaluaciones_normativas
            where id='14700000-0000-4000-8000-000000000202'),'fallida:fallida',
  'la evaluación abierta queda fallida con su respuesta fallida');
select is((select array_agg(hecho_id) from public.evaluacion_hechos where evaluacion_id='14700000-0000-4000-8000-000000000202'),
          array['14700000-0000-4000-8000-000000000302'::uuid],
  'con los evaluacion_hechos de su entrada');
select is((select estado::text from public.extracciones_visuales where id='14700000-0000-4000-8000-000000000102'),'valida',
  'la fase confirmada sobrevive');

select is(pg_temp.estado('3'), 'fallida_definitiva:neurocnt_lease_expirado',
  'lease vencido con el análisis reservado al simulador: fallida_definitiva');
select is(pg_temp.estado('4'), 'fallida_definitiva:neurocnt_lease_expirado',
  'lease vencido sin intentos: fallida_definitiva');
select is(pg_temp.estado('5'), 'fallida_definitiva:neurocnt_analisis_cerrado',
  'reintentable cuyo análisis se cerró: fallida_definitiva con neurocnt_analisis_cerrado');
select is(pg_temp.estado('6'), 'pendiente:', 'el pendiente con el análisis abierto sigue pendiente');

select is(pg_temp.estado('7'), 'en_proceso:', 'la ejecución que no se deja cerrar sigue en_proceso');
select is((select estado::text from public.extracciones_visuales where id='14700000-0000-4000-8000-000000000107'),'en_proceso',
  'y su extracción sigue abierta: el bloque se revirtió');
select ok((select latido_en < clock_timestamp() - interval '10 minutes' from public.neurocnt_ejecuciones where id=pg_temp.e('7')),
  'con su lease vencido: la pasada siguiente la vuelve a intentar');

select lives_ok('set constraints all immediate', 'los cierres diferidos de todas las llamadas cerradas son válidos');
set constraints all deferred;

select is(public.recuperar_neurocnt_colgados(), 0, 'una segunda pasada no vuelve a cerrar lo cerrado');

-- =============================================================================
-- 5. La toma por ejecución cierra igual el intento perdido
-- =============================================================================
select is(pg_temp.tomar('1', 'w147-b'), 1, 'la ejecución fallida_reintentable se vuelve a tomar');
select is((select intento::int from public.neurocnt_ejecuciones where id=pg_temp.e('1')), 2, 'en el segundo intento');
select pg_temp.extraccion('14700000-0000-4000-8000-000000000111', '1', '14700000-0000-4000-8000-0000000000e1');
update public.neurocnt_ejecuciones set latido_en = clock_timestamp() - interval '20 minutes' where id = pg_temp.e('1');
select is(pg_temp.tomar('1', 'w147-c'), 1, 'tomar_neurocnt_de recupera el lease vencido');
select is((select estado::text from public.extracciones_visuales where id='14700000-0000-4000-8000-000000000111'),'fallida',
  'y cierra fallida la extracción abierta del intento perdido');
select is((select count(*)::int from public.extraccion_evidencias where extraccion_id='14700000-0000-4000-8000-000000000111'),1,
  'con sus extraccion_evidencias');
select lives_ok('set constraints all immediate', 'el cierre diferido de la toma es válido');
set constraints all deferred;

-- =============================================================================
-- 6. reintentar_analisis con neurocnt_ejecucion_no_tomada
-- =============================================================================
-- c8: subtrabajo en_proceso de otro intento con el lease vivo.
select pg_temp.registrar('8');
select pg_temp.tomar('8', 'w147-x');
create temporary table latido147 as select latido_en from public.neurocnt_ejecuciones where id = pg_temp.e('8');
select public.reintentar_analisis('14700000-0000-4000-8000-0000000000c8', 'neurocnt_ejecucion_no_tomada', 'subtrabajo ocupado');
select is((select estado::text || ':' || intento from public.analisis where id='14700000-0000-4000-8000-0000000000c8'),
  'pendiente:0', 'el primer no_tomada con el subtrabajo vivo vuelve a pendiente sin consumir el intento');
select is((select disponible_en from public.analisis where id='14700000-0000-4000-8000-0000000000c8'),
  (select latido_en + interval '10 minutes 30 seconds' from latido147),
  'y espera al vencimiento del lease más 30 s');
select is((select error_codigo from public.analisis where id='14700000-0000-4000-8000-0000000000c8'),
  'neurocnt_ejecucion_no_tomada', 'el código del intento queda registrado');
select is((select estado::text from public.reportes where id='14700000-0000-4000-8000-0000000000a8'), 'en_analisis',
  'el reporte sigue en_analisis');
select is((select payload->>'error_codigo' || ':' || (payload->>'intento') from public.custodia_eventos
            where objeto_id='14700000-0000-4000-8000-0000000000c8' and accion='analisis_fallido'
            order by secuencia desc limit 1), 'neurocnt_ejecucion_no_tomada:1',
  'la custodia registra el intento fallido');
select is((select (payload->>'resultado') || ':' || (payload->>'intento') from public.custodia_eventos
            where objeto_id='14700000-0000-4000-8000-0000000000c8' and accion='analisis_reintentado'
            order by secuencia desc limit 1), 'pospuesto:0',
  'y la espera como analisis_reintentado con resultado = pospuesto e intento restituido');

update public.analisis set estado='en_proceso' where id='14700000-0000-4000-8000-0000000000c8';
select public.reintentar_analisis('14700000-0000-4000-8000-0000000000c8', 'neurocnt_ejecucion_no_tomada', 'subtrabajo ocupado');
select is((select estado::text || ':' || intento from public.analisis where id='14700000-0000-4000-8000-0000000000c8'),
  'pendiente:1', 'un no_tomada seguido sí consume el intento');
select is((select disponible_en from public.analisis where id='14700000-0000-4000-8000-0000000000c8'),
  (select latido_en + interval '10 minutes 30 seconds' from latido147),
  'y sigue esperando al lease, no al backoff de 120 s');
select ok((select not (payload ? 'resultado') from public.custodia_eventos
            where objeto_id='14700000-0000-4000-8000-0000000000c8' and accion='analisis_reintentado'
            order by secuencia desc limit 1), 'ese reintento no es una espera');

update public.analisis set estado='en_proceso' where id='14700000-0000-4000-8000-0000000000c8';
select public.reintentar_analisis('14700000-0000-4000-8000-0000000000c8', 'neurocnt_ejecucion_no_tomada', 'subtrabajo ocupado');
update public.analisis set estado='en_proceso' where id='14700000-0000-4000-8000-0000000000c8';
select public.reintentar_analisis('14700000-0000-4000-8000-0000000000c8', 'neurocnt_ejecucion_no_tomada', 'subtrabajo ocupado');
select is((select estado::text || ':' || intento from public.analisis where id='14700000-0000-4000-8000-0000000000c8'),
  'fallido:3', 'una posesión que no vence agota la corrida');
select is((select estado::text from public.reportes where id='14700000-0000-4000-8000-0000000000a8'), 'error_analisis',
  'y el reporte pasa a error_analisis');

-- c9: sin subtrabajo NeuroCNT, el mismo código conserva el backoff.
select public.reintentar_analisis('14700000-0000-4000-8000-0000000000c9', 'neurocnt_ejecucion_no_tomada', 'sin subtrabajo');
select is((select estado::text || ':' || intento from public.analisis where id='14700000-0000-4000-8000-0000000000c9'),
  'pendiente:1', 'sin subtrabajo vivo consume el intento');
select is((select disponible_en from public.analisis where id='14700000-0000-4000-8000-0000000000c9'),
  now() + interval '120 seconds', 'con el backoff de 120 s');

-- c6: subtrabajo pendiente (sin lease): espera 30 s sin consumir el intento.
select public.reintentar_analisis('14700000-0000-4000-8000-0000000000c6', 'neurocnt_ejecucion_no_tomada', 'subtrabajo bloqueado');
select is((select estado::text || ':' || intento from public.analisis where id='14700000-0000-4000-8000-0000000000c6'),
  'pendiente:0', 'con el subtrabajo pendiente tampoco consume el primer intento');
select is((select disponible_en from public.analisis where id='14700000-0000-4000-8000-0000000000c6'),
  now() + interval '30 seconds', 'y vuelve a intentarlo en 30 s');

-- c0: otro código no cambia de comportamiento aunque haya un subtrabajo vivo.
select pg_temp.registrar('0');
select public.reintentar_analisis('14700000-0000-4000-8000-0000000000c0', 'worker_sin_latido', 'sin latido');
select is((select estado::text || ':' || intento from public.analisis where id='14700000-0000-4000-8000-0000000000c0'),
  'pendiente:1', 'otro código consume el intento');
select is((select disponible_en from public.analisis where id='14700000-0000-4000-8000-0000000000c0'),
  now() + interval '120 seconds', 'con el backoff de 120 s');

select * from finish();
rollback;
