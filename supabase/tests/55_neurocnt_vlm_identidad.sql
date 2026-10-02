-- QTPillo · test 55 · identidad VLM NeuroCNT (CA-neurocnt-vlm) · valida lotes 77 y 146
-- La identidad neurocnt-vlm-innti-dev declara el prompt neurocnt-percepcion.v3 con los
-- parámetros visuales exactos; reaplicar la guardia del lote 146 es no-op y una definición
-- divergente aborta con P0001 neurocnt_vlm_identidad_incompatible; abrir una extracción con el
-- prompt v2 contra la identidad v3 se rechaza (neurocnt_modelo_invalido) y con v3 se admite.
-- Incluye la comprobación de la convención de la región examinada completa [0,0,1,1]
-- sobre el CHECK posicional de la bbox (neurocnt_visual_salida_bbox_positiva).
begin;
grant qtpillo_worker to postgres;
select plan(30);

-- Reproduce la guardia idempotente del lote 146 dentro de la transacción de prueba: el no-op y
-- la colisión divergente quedan ejecutables por pgTAP sin una función auxiliar de producción.
create or replace function pg_temp.aplicar_identidad_vlm() returns void
language plpgsql as $f$
declare
  v_parametros jsonb := '{"uso":"neurocnt_percepcion_visual","servicio":"innti-dev","openai_compatible":true,"schema_salida":"neurocnt_hechos_visuales.v1","catalogo_version":1,"temperature":0,"min_evidencias":1,"max_evidencias":20,"timeout_s":60,"max_intentos":2,"transporte":"derivadas_minimizadas"}'::jsonb;
begin
  insert into public.modelos_ia
    (clave, nombre, proveedor, tipo, version, prompt_version, licencia, parametros, activo)
  values
    ('neurocnt-vlm-innti-dev', 'Percepción visual NeuroCNT (innti-dev)', 'innti', 'vlm',
     'innti-dev+prompt:neurocnt-percepcion.v3', 'neurocnt-percepcion.v3', 'comercial', v_parametros, true)
  on conflict (clave) do nothing;

  if not exists (
    select 1 from public.modelos_ia
     where clave = 'neurocnt-vlm-innti-dev'
       and nombre = 'Percepción visual NeuroCNT (innti-dev)'
       and proveedor = 'innti'
       and tipo = 'vlm'
       and version = 'innti-dev+prompt:neurocnt-percepcion.v3'
       and prompt_version = 'neurocnt-percepcion.v3'
       and licencia = 'comercial'
       and parametros = v_parametros
       and activo = true
  ) then
    raise exception using errcode = 'P0001', message = 'neurocnt_vlm_identidad_incompatible';
  end if;
end
$f$;

select is((select count(*)::int from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'), 1,
          'existe una sola identidad VLM NeuroCNT');
select is((select tipo::text from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'), 'vlm',
          'la identidad visual es de tipo VLM');
select is((select proveedor from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'), 'innti',
          'el proveedor es innti');
select is((select version from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'), 'innti-dev+prompt:neurocnt-percepcion.v3',
          'la revisión del modelo y prompt es exacta: v3');
select is((select prompt_version from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'), 'neurocnt-percepcion.v3',
          'la versión del prompt es exacta: v3');
select ok((select activo from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'),
          'la identidad visual queda activa');
select is((select licencia from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'), 'comercial',
          'la licencia es comercial');
select is((select parametros->>'uso' from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'), 'neurocnt_percepcion_visual',
          'el uso visual está cerrado');
select is((select parametros->>'servicio' from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'), 'innti-dev',
          'el servicio está fijado');
select is((select (parametros->>'catalogo_version')::int from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'), 1,
          'el catálogo visual es v1');
select is((select (parametros->>'min_evidencias')::int from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'), 1,
          'el mínimo de evidencias es uno');
select is((select (parametros->>'max_evidencias')::int from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'), 20,
          'el máximo de evidencias es veinte');
select is((select (parametros->>'timeout_s')::int from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'), 60,
          'el timeout es sesenta segundos');
select is((select (parametros->>'max_intentos')::int from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'), 2,
          'el máximo de intentos es dos');
select is((select parametros->>'schema_salida' from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'), 'neurocnt_hechos_visuales.v1',
           'el esquema visual está fijado');
select is((select parametros from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'),
          '{"uso":"neurocnt_percepcion_visual","servicio":"innti-dev","openai_compatible":true,"schema_salida":"neurocnt_hechos_visuales.v1","catalogo_version":1,"temperature":0,"min_evidencias":1,"max_evidencias":20,"timeout_s":60,"max_intentos":2,"transporte":"derivadas_minimizadas"}'::jsonb,
          'los parámetros visuales completos son exactos');
select is((select (parametros->>'openai_compatible')::boolean from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'), true,
          'la compatibilidad OpenAI está fijada');
select is((select (parametros->>'temperature')::numeric from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'), 0::numeric,
          'la temperatura está fijada en cero');
select is((select parametros->>'transporte' from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'), 'derivadas_minimizadas',
          'el transporte exige derivadas minimizadas');
select is((select tipo::text from public.modelos_ia where clave = 'innti-dev'), 'detector_ia',
           'la identidad shadow permanece detector_ia');
select is((select prompt_version from public.modelos_ia where clave = 'innti-dev'), 'ia-generada.v2',
          'la identidad shadow declara su prompt v2');
select ok((select id <> (select id from public.modelos_ia where clave = 'innti-dev')
              from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'),
           'las identidades tienen UUID distintos');

select lives_ok('select pg_temp.aplicar_identidad_vlm()',
                'reaplicar la identidad sin drift es un no-op');
select lives_ok('select pg_temp.aplicar_identidad_vlm()',
                'reaplicar una segunda vez sigue siendo un no-op');

-- La identidad ya está referenciada por extracciones: la divergencia de prueba se escribe con el
-- trigger de inmutabilidad deshabilitado, como lo hace la migración.
savepoint identidad_vlm_colision;
alter table public.modelos_ia disable trigger trg_modelo_publicado_inmutable;
update public.modelos_ia
   set parametros = parametros || '{"temperature":0.1}'::jsonb
 where clave = 'neurocnt-vlm-innti-dev';
alter table public.modelos_ia enable trigger trg_modelo_publicado_inmutable;
select throws_ok('select pg_temp.aplicar_identidad_vlm()', 'P0001',
                 'neurocnt_vlm_identidad_incompatible',
                 'una colisión divergente aborta con el error estable');
rollback to savepoint identidad_vlm_colision;
select is((select parametros from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'),
          '{"uso":"neurocnt_percepcion_visual","servicio":"innti-dev","openai_compatible":true,"schema_salida":"neurocnt_hechos_visuales.v1","catalogo_version":1,"temperature":0,"min_evidencias":1,"max_evidencias":20,"timeout_s":60,"max_intentos":2,"transporte":"derivadas_minimizadas"}'::jsonb,
          'el rollback del conflicto restaura la identidad exacta');

-- La guarda de llamada (lote 28) contra la identidad v3: abrir una extracción exige su prompt.
insert into auth.users(instance_id,id,aud,role,email,created_at,updated_at) values
('00000000-0000-0000-0000-000000000000','55000000-0000-4000-8000-000000000001','authenticated','authenticated','autor@t55.test',now(),now());
insert into public.reportes(id,autor_id,ubicacion,aviso_legal_id,consentimiento_hash)
 select '55000000-0000-4000-8000-000000000010','55000000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.58,6.24),4326)::extensions.geography,a.id,a.sha256
   from public.avisos_legales a where a.vigente_hasta is null;
insert into public.analisis(id,reporte_id) values ('55000000-0000-4000-8000-000000000030','55000000-0000-4000-8000-000000000010');
update public.analisis a
   set estado='en_proceso',
       pipeline_version=(select c.valor->>'version' from antifraude.perfiles_ejecucion p
                           join public.configuraciones c on c.id=p.configuracion_pipeline_id
                          where p.id=a.perfil_ejecucion_id)
 where a.id='55000000-0000-4000-8000-000000000030';
create temporary table e55 as
 select public.registrar_neurocnt('55000000-0000-4000-8000-000000000030','55000000-0000-4000-8000-000000000010',
          (select pipeline_version from public.analisis where id='55000000-0000-4000-8000-000000000030'),'t55') as id;
select count(*) from public.tomar_neurocnt_de('w55', (select id from e55));
select set_config('qtpillo.neurocnt_token', (select token::text from public.neurocnt_ejecuciones where id=(select id from e55)), true);
create function pg_temp.abrir_extraccion55(p_id uuid, p_prompt text) returns void language sql as $f$
  insert into public.extracciones_visuales(id,ejecucion_id,modelo_id,prompt_version,schema_version,entrada_canonica)
  select p_id, (select id from e55), m.id, p_prompt, 'neurocnt_hechos_visuales.v1',
         jsonb_build_object('schema_version','neurocnt_solicitud_visual.v1','extraccion_id',p_id,'modelo_id',m.id,
           'prompt_version',p_prompt,'schema_salida','neurocnt_hechos_visuales.v1','catalogo_version',1,
           'evidencias',jsonb_build_array(jsonb_build_object('evidencia_id','55000000-0000-4000-8000-000000000021','orden',1,
             'transformacion_version','redaccion.v1','mime_type','image/jpeg','bytes',500,'longitud_px',100,'altura_px',100)),
           'catalogo',(select jsonb_agg(to_jsonb(h)-'activo') from public.hechos_catalogo h
                        where h.clave='conductor.casco' and h.version=1))
    from public.modelos_ia m where m.clave = 'neurocnt-vlm-innti-dev';
$f$;
select throws_ok($$select pg_temp.abrir_extraccion55('55000000-0000-4000-8000-000000000060', 'neurocnt-percepcion.v2')$$,
  'P0001', 'neurocnt_modelo_invalido', 'una extracción con el prompt v2 contra la identidad v3 se rechaza');
select lives_ok($$select pg_temp.abrir_extraccion55('55000000-0000-4000-8000-000000000061', 'neurocnt-percepcion.v3')$$,
  'una extracción con el prompt v3 se admite');

-- Convención de la región examinada completa sobre el CHECK posicional de la bbox.
-- Se usa jsonb_path_exists directo (mismo patrón que el test 33) para que corra igual en el arnés y en Supabase.
select is(jsonb_path_exists(('{"schema_version":"neurocnt_hechos_visuales.v1","hechos":[{"clave":"conductor.casco","catalogo_version":1,"valor":null,"indeterminado":true,"confianza":0.0,"soportes":[{"evidencia_id":"2f3a9c1e-8b47-4d2a-9f31-6c0e5a7b8d90","bbox":[0,0,1,1],"descripcion":"Región examinada completa; sin región localizable"}]}]}'::json)::jsonb, '$.hechos[*].soportes[*].bbox[2,3] ? (@ <= 0)'), false,
          'neurocnt_visual_salida_bbox_positiva: accepts the examined full region [0,0,1,1]');
select is(jsonb_path_exists(('{"schema_version":"neurocnt_hechos_visuales.v1","hechos":[{"clave":"conductor.casco","catalogo_version":1,"valor":null,"indeterminado":true,"confianza":0.0,"soportes":[{"evidencia_id":"2f3a9c1e-8b47-4d2a-9f31-6c0e5a7b8d90","bbox":[0,0,0,0],"descripcion":"Sin región localizable"}]}]}'::json)::jsonb, '$.hechos[*].soportes[*].bbox[2,3] ? (@ <= 0)'), true,
          'neurocnt_visual_salida_bbox_positiva: rejects the bbox without area');

select * from finish();
rollback;
