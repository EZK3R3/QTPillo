-- QTPillo · test 67 · identidad del evaluador normativo NeuroCNT (CA-neurocnt-evaluador)
-- Reproduce la aserción idempotente de la migración 89 dentro de la transacción de
-- prueba: no-op al reaplicar, colisión divergente con el error estable y rollback.
begin;
select plan(29);

-- Reproduce the idempotent assertion of migration 89 inside the test transaction.
-- This makes both the no-op and the divergent-collision contract executable by
-- pgTAP, without creating a production helper function.
create or replace function pg_temp.aplicar_identidad_evaluador() returns void
language plpgsql as $f$
declare
  v_parametros jsonb := '{"uso":"neurocnt_evaluacion_normativa","servicio":"innti-dev","openai_compatible":true,"schema_salida":"neurocnt_resultado_normativo.v1","catalogo_version":1,"confianza_version":"confianza-informativa.v1","temperature":0,"max_candidatas":50,"timeout_s":60,"max_intentos":2,"transporte":"texto_preparado","sin_imagenes":true,"navegacion_libre":false}'::jsonb;
begin
  insert into public.modelos_ia
    (clave, nombre, proveedor, tipo, version, prompt_version, licencia, parametros, activo)
  values
    ('neurocnt-evaluador-innti-dev', 'Evaluación normativa NeuroCNT (innti-dev)', 'innti', 'llm',
     'innti-dev+prompt:neurocnt-evaluacion.v1', 'neurocnt-evaluacion.v1', 'comercial', v_parametros, true)
  on conflict (clave) do nothing;

  if not exists (
    select 1 from public.modelos_ia
     where clave = 'neurocnt-evaluador-innti-dev'
       and nombre = 'Evaluación normativa NeuroCNT (innti-dev)'
       and proveedor = 'innti'
       and tipo = 'llm'
       and version = 'innti-dev+prompt:neurocnt-evaluacion.v1'
       and prompt_version = 'neurocnt-evaluacion.v1'
       and licencia = 'comercial'
       and parametros = v_parametros
       and activo = true
  ) then
    raise exception using errcode = 'P0001', message = 'neurocnt_evaluador_identidad_incompatible';
  end if;
end
$f$;

select is((select count(*)::int from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 1,
          'existe una sola identidad del evaluador NeuroCNT');
select is((select tipo::text from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 'llm',
          'la identidad del evaluador es de tipo LLM');
select is((select proveedor from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 'innti',
          'el proveedor es innti');
select is((select version from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 'innti-dev+prompt:neurocnt-evaluacion.v1',
          'la revisión del modelo y prompt es exacta');
select is((select prompt_version from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 'neurocnt-evaluacion.v1',
          'la versión del prompt es exacta');
select ok((select activo from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'),
          'la identidad del evaluador queda activa');
select is((select licencia from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 'comercial',
          'la licencia es comercial');
select is((select parametros->>'uso' from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 'neurocnt_evaluacion_normativa',
          'el uso de evaluación está cerrado');
select is((select parametros->>'servicio' from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 'innti-dev',
          'el servicio está fijado');
select is((select (parametros->>'openai_compatible')::boolean from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), true,
          'la compatibilidad OpenAI está fijada');
select is((select parametros->>'schema_salida' from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 'neurocnt_resultado_normativo.v1',
          'el esquema de salida está fijado');
select is((select (parametros->>'catalogo_version')::int from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 1,
          'el catálogo de hechos es v1');
select is((select parametros->>'confianza_version' from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 'confianza-informativa.v1',
          'la semántica de confianza está versionada');
select is((select (parametros->>'temperature')::numeric from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 0::numeric,
          'la temperatura está fijada en cero');
select is((select (parametros->>'max_candidatas')::int from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 50,
          'el máximo de candidatas es cincuenta');
select is((select (parametros->>'timeout_s')::int from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 60,
          'el timeout es sesenta segundos');
select is((select (parametros->>'max_intentos')::int from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 2,
          'el máximo de intentos es dos');
select is((select parametros->>'transporte' from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 'texto_preparado',
          'el transporte exige el texto preparado');
select is((select (parametros->>'sin_imagenes')::boolean from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), true,
          'la entrega excluye imágenes');
select is((select (parametros->>'navegacion_libre')::boolean from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), false,
          'la entrega excluye navegación libre');
select is((select parametros from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'),
          '{"uso":"neurocnt_evaluacion_normativa","servicio":"innti-dev","openai_compatible":true,"schema_salida":"neurocnt_resultado_normativo.v1","catalogo_version":1,"confianza_version":"confianza-informativa.v1","temperature":0,"max_candidatas":50,"timeout_s":60,"max_intentos":2,"transporte":"texto_preparado","sin_imagenes":true,"navegacion_libre":false}'::jsonb,
          'los parámetros completos del evaluador son exactos');
select ok((select id <> (select id from public.modelos_ia where clave = 'innti-dev')
              from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'),
           'el evaluador y la identidad shadow tienen UUID distintos');
select ok((select id <> (select id from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev')
              from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'),
           'el evaluador y la identidad VLM tienen UUID distintos');
select is((select tipo::text from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'), 'vlm',
           'la identidad VLM permanece intacta');
select is((select version from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'), 'innti-dev+prompt:neurocnt-percepcion.v2',
           'la revisión VLM permanece exacta');

select lives_ok('select pg_temp.aplicar_identidad_evaluador()',
                'reaplicar la identidad sin drift es un no-op');
select lives_ok('select pg_temp.aplicar_identidad_evaluador()',
                'reaplicar una segunda vez sigue siendo un no-op');

savepoint identidad_evaluador_colision;
update public.modelos_ia
   set parametros = parametros || '{"temperature":0.1}'::jsonb
 where clave = 'neurocnt-evaluador-innti-dev';
select throws_ok('select pg_temp.aplicar_identidad_evaluador()', 'P0001',
                 'neurocnt_evaluador_identidad_incompatible',
                 'una colisión divergente aborta con el error estable');
rollback to savepoint identidad_evaluador_colision;
select is((select parametros from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'),
          '{"uso":"neurocnt_evaluacion_normativa","servicio":"innti-dev","openai_compatible":true,"schema_salida":"neurocnt_resultado_normativo.v1","catalogo_version":1,"confianza_version":"confianza-informativa.v1","temperature":0,"max_candidatas":50,"timeout_s":60,"max_intentos":2,"transporte":"texto_preparado","sin_imagenes":true,"navegacion_libre":false}'::jsonb,
          'el rollback del conflicto restaura la identidad exacta');

select * from finish();
rollback;
