-- =============================================================================
-- QTPillo · test 67 · identidad del evaluador normativo NeuroCNT (CA-neurocnt-evaluador)
-- Valida el estado que dejan las migraciones 20260927000100_89 (identidad v1) y
-- 20261003000200_109 (identidad a prompt v2 con el relato del ciudadano) y 20261020000600_145
-- (prompt v3 con los casos de referencia): una sola fila neurocnt-evaluador-innti-dev con tipo,
-- proveedor, revision, prompt v3, licencia, esquema de entrada v3 y parametros exactos; UUID distinto de innti-dev y de la identidad VLM;
-- la unicidad de la clave que sostiene su on conflict (clave) do nothing; la lectura del
-- worker, que la resuelve por clave; una sola identidad activa para el uso de evaluacion
-- normativa; y la inmutabilidad de su definicion en cuanto una evaluacion normativa la
-- referencia (trg_modelo_publicado_inmutable). La reaplicacion sin cambios la ejercen las
-- pasadas del arnes y de supabase db reset: si su comprobacion final fallara, la migracion
-- no aplicaria y todo este archivo fallaria.
-- =============================================================================
begin;
select plan(31);

select is((select count(*)::int from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 1,
          'existe una sola identidad del evaluador NeuroCNT');
select is((select tipo::text from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 'llm',
          'la identidad del evaluador es de tipo LLM');
select is((select proveedor from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 'innti',
          'el proveedor es innti');
select is((select version from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 'innti-dev+prompt:neurocnt-evaluacion.v3',
          'la revisión del modelo y prompt es exacta');
select is((select prompt_version from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 'neurocnt-evaluacion.v3',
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
select is((select parametros->>'schema_entrada' from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), 'neurocnt_solicitud_evaluacion_normativa.v3',
          'el esquema de entrada v3 (relato y casos de referencia) está fijado');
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
          '{"uso":"neurocnt_evaluacion_normativa","servicio":"innti-dev","openai_compatible":true,"schema_entrada":"neurocnt_solicitud_evaluacion_normativa.v3","schema_salida":"neurocnt_resultado_normativo.v1","catalogo_version":1,"confianza_version":"confianza-informativa.v1","temperature":0,"max_candidatas":50,"timeout_s":60,"max_intentos":2,"transporte":"texto_preparado","sin_imagenes":true,"navegacion_libre":false}'::jsonb,
          'los parámetros completos del evaluador son exactos');
select ok((select id <> (select id from public.modelos_ia where clave = 'innti-dev')
              from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'),
           'el evaluador y la identidad shadow tienen UUID distintos');
select ok((select id <> (select id from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev')
              from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'),
           'el evaluador y la identidad VLM tienen UUID distintos');
select is((select tipo::text from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'), 'vlm',
           'la identidad VLM permanece intacta');
select is((select version from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'), 'innti-dev+prompt:neurocnt-percepcion.v3',
           'la revisión VLM es la del lote 146');

-- ── Efectos sobre el catalogo que no son la propia fila ──────────────────────
select ok(exists (
  select 1 from pg_index i
   where i.indrelid = 'public.modelos_ia'::regclass and i.indisunique and i.indnatts = 1
     and i.indkey[0] = (select attnum from pg_attribute
                         where attrelid = 'public.modelos_ia'::regclass and attname = 'clave')),
  'modelos_ia.clave es unica: el on conflict (clave) de la migracion no puede duplicar la identidad');
select is((select count(*)::int from public.modelos_ia
            where activo and tipo = 'llm' and parametros ->> 'uso' = 'neurocnt_evaluacion_normativa'), 1,
          'una sola identidad activa para la evaluacion normativa: el worker no puede resolver otra');
select ok(exists (
  select 1 from pg_constraint c
   where c.conrelid = 'public.evaluaciones_normativas'::regclass and c.contype = 'f'
     and c.confrelid = 'public.modelos_ia'::regclass),
  'evaluaciones_normativas referencia modelos_ia: cada evaluacion queda atada a este UUID');
select ok(exists (
  select 1 from pg_trigger t
   where t.tgrelid = 'public.modelos_ia'::regclass and t.tgname = 'trg_modelo_publicado_inmutable'
     and not t.tgisinternal and t.tgenabled <> 'D')
  and pg_get_functiondef('public.modelo_publicado_inmutable()'::regprocedure) ~ 'evaluaciones_normativas',
  'la definicion queda inmutable en cuanto una evaluacion normativa la usa');

-- El worker resuelve la identidad por clave con su propio rol.
do $$ begin
  perform set_config('qtpillo.t67_id',
    (select id::text from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'), true);
end $$;
grant qtpillo_worker to postgres;
set local role qtpillo_worker;
select is((select id::text || '|' || tipo::text || '|' || prompt_version || '|' || activo::text
             from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'),
          current_setting('qtpillo.t67_id') || '|llm|neurocnt-evaluacion.v3|true',
          'qtpillo_worker lee la identidad del evaluador por su clave: el mismo UUID, tipo y prompt');
reset role;

select * from finish();
rollback;
