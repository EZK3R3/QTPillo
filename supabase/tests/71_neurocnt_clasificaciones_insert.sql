-- =============================================================================
-- QTPillo · test 71 · RLS de candidatas NeuroCNT: el worker inserta fuente neurocnt
-- Cubre CA-neurocnt-e2e · valida lote 94
-- Garantia: la politica clasificaciones_insert_worker admite las tres fuentes que
-- el pipeline produce hoy (vlm, motor_reglas, neurocnt) y no humano; bajo el rol
-- qtpillo_worker una candidata fuente='neurocnt' con posesion vigente persiste.
-- El INSERT positivo falla contra la politica del lote 13 (42501) y pasa con el
-- lote 94: es la regresion de la politica. Todo revierte.
-- =============================================================================
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
-- Membresia y acceso a pgTAP se revierten con el ROLLBACK final.
grant qtpillo_worker to postgres;
grant usage on schema extensions to qtpillo_worker;
select * from no_plan();

-- =============================================================================
-- 1. Contenido de la politica (lote 94)
-- =============================================================================
select is(
  (select cmd from pg_policies
    where schemaname = 'public' and tablename = 'clasificaciones'
      and policyname = 'clasificaciones_insert_worker'),
  'INSERT',
  'clasificaciones_insert_worker es una politica de INSERT');
select is(
  (select roles::text from pg_policies
    where schemaname = 'public' and tablename = 'clasificaciones'
      and policyname = 'clasificaciones_insert_worker'),
  '{qtpillo_worker}',
  'clasificaciones_insert_worker aplica solo al rol qtpillo_worker');
select ok(
  (select with_check like '%vlm%' and with_check like '%motor_reglas%'
      and with_check like '%neurocnt%' and with_check not like '%humano%'
     from pg_policies
    where schemaname = 'public' and tablename = 'clasificaciones'
      and policyname = 'clasificaciones_insert_worker'),
  'la politica admite vlm, motor_reglas y neurocnt, y no menciona humano');

-- =============================================================================
-- 2. Fixture minimo del agregado (como owner, patron del test 19)
-- =============================================================================
insert into auth.users(instance_id,id,aud,role,email,created_at,updated_at) values
 ('00000000-0000-0000-0000-000000000000','69000000-0000-4000-8000-000000000001','authenticated','authenticated','autor@t69.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','69000000-0000-4000-8000-000000000003','authenticated','authenticated','admin@t69.test',now(),now());
-- Sin JWT, el guardia de perfiles permite al owner elevar el rol del admin.
update public.perfiles set rol = 'administrador' where id = '69000000-0000-4000-8000-000000000003';
insert into public.reportes(id,autor_id,ubicacion,aviso_legal_id,consentimiento_hash)
 select '69000000-0000-4000-8000-000000000010','69000000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.58,6.24),4326)::extensions.geography,id,sha256
   from public.avisos_legales where vigente_hasta is null;
insert into public.analisis(id,reporte_id) values('69000000-0000-4000-8000-000000000030','69000000-0000-4000-8000-000000000010');
update public.analisis a set estado='en_proceso',
  pipeline_version=(select c.valor->>'version' from antifraude.perfiles_ejecucion p
                     join public.configuraciones c on c.id=p.configuracion_pipeline_id where p.id=a.perfil_ejecucion_id)
 where a.id='69000000-0000-4000-8000-000000000030';

-- El catalogo del corpus se aprueba SOLO por la via humana auditada (lote 75).
select set_config('request.jwt.claims','{"sub":"69000000-0000-4000-8000-000000000003","role":"authenticated"}',true);
select public.publicar_corpus_cnt(jsonb_build_array(
  jsonb_build_object('op','actualizar','objeto','infraccion','codigo','C.24',
    'esperado',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado,'aplica',aplica) from public.infracciones where codigo='C.24'),
    'nuevo',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',true,'aplica',aplica) from public.infracciones where codigo='C.24')),
  jsonb_build_object('op','actualizar','objeto','literal','codigo_infraccion','C.24','literal','e',
    'esperado',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado,'aplica',aplica) from public.infraccion_literales where codigo_infraccion='C.24' and literal='e'),
    'nuevo',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',true,'verificado',true,'aplica',aplica) from public.infraccion_literales where codigo_infraccion='C.24' and literal='e'))
));
select set_config('request.jwt.claims','',true);

-- Ejecucion durable con posesion vigente.
create temporary table t69_ej as select public.registrar_neurocnt(
  '69000000-0000-4000-8000-000000000030','69000000-0000-4000-8000-000000000010',
  (select pipeline_version from public.analisis where id='69000000-0000-4000-8000-000000000030'),'t69') as ejecucion;
select count(*) from public.tomar_neurocnt('t69-worker');
select set_config('qtpillo.neurocnt_token',
  (select token::text from public.neurocnt_ejecuciones where id=(select ejecucion from t69_ej)),true);

-- Evaluacion normativa abierta con la identidad del evaluador (lote 89) y el
-- snapshot minimo valido de neurocnt_solicitud_evaluacion_normativa.v1.
insert into public.evaluaciones_normativas(id,ejecucion_id,modelo_id,prompt_version,schema_version,entrada_canonica)
select '69000000-0000-4000-8000-000000000090',ejecucion,m.id,m.prompt_version,'neurocnt_resultado_normativo.v1',
 jsonb_build_object(
  'schema_version','neurocnt_solicitud_evaluacion_normativa.v1',
  'evaluacion_id','69000000-0000-4000-8000-000000000090',
  'modelo_id',m.id::text,'prompt_version',m.prompt_version,
  'schema_salida','neurocnt_resultado_normativo.v1','catalogo_version',1,
  'confianza_version','autodeclarada.v1',
  'caso',jsonb_build_object('schema_version','neurocnt_caso_clasificacion.v1','ejecucion_id',ejecucion::text,
    'hechos','[]'::jsonb,
    'contexto',jsonb_build_object('disponible',false,'ciudad_id',null,'fecha_hora_local',null),
    'vehiculo',null,'capacidades_evaluables','[]'::jsonb,'capacidades_omitidas','[]'::jsonb),
  'consultas','[]'::jsonb,
  'catalogo_habilitado',jsonb_build_array(jsonb_build_object('codigo','C.24','literal','e')))
 from t69_ej, public.modelos_ia m where m.clave='neurocnt-evaluador-innti-dev';

-- El INSERT del worker no puede leer tablas de fixture (no tiene privilegio sobre
-- la temporal ni necesita leer modelos); la identidad del agregado viaja por GUC.
select set_config('t69.ejecucion',(select ejecucion::text from t69_ej),true);
select set_config('t69.modelo',(select id::text from public.modelos_ia where clave='neurocnt-evaluador-innti-dev'),true);
select set_config('t69.prompt',(select prompt_version from public.modelos_ia where clave='neurocnt-evaluador-innti-dev'),true);

-- =============================================================================
-- 3. Negativo: el worker no inserta una clasificacion de fuente humano
-- =============================================================================
set local role qtpillo_worker;
select throws_ok($$
  insert into public.clasificaciones(reporte_id,fuente,codigo_infraccion,literal,confianza,razonamiento,esquema_valido,creado_por)
  values('69000000-0000-4000-8000-000000000010','humano','C.24','e',1,'Candidata humana de prueba',true,'69000000-0000-4000-8000-000000000003')
$$,'42501',null,'el worker no puede insertar una clasificacion de fuente humano');

-- =============================================================================
-- 4. Positivo: el worker inserta una candidata fuente neurocnt con posesion vigente
-- =============================================================================
select lives_ok($$
  insert into public.clasificaciones(id,analisis_id,reporte_id,fuente,codigo_infraccion,literal,confianza,razonamiento,esquema_valido,modelo_id,prompt_version,neurocnt_ejecucion_id,evaluacion_normativa_id,metodo)
  values('69000000-0000-4000-8000-000000000100','69000000-0000-4000-8000-000000000030','69000000-0000-4000-8000-000000000010',
         'neurocnt','C.24','e',0.86,'Fundamento de prueba',true,
         current_setting('t69.modelo')::uuid,current_setting('t69.prompt'),
         current_setting('t69.ejecucion')::uuid,'69000000-0000-4000-8000-000000000090','llm_fundamentado')
$$,'el worker inserta la candidata neurocnt con posesion vigente');
reset role;

select is(
  (select count(*)::integer from public.clasificaciones where id='69000000-0000-4000-8000-000000000100'),
  1,'la candidata neurocnt del worker persiste');
select is(
  (select count(*)::integer from public.clasificaciones where reporte_id='69000000-0000-4000-8000-000000000010' and fuente='humano'),
  0,'la clasificacion humana rechazada no persiste');

select * from finish();
rollback;
