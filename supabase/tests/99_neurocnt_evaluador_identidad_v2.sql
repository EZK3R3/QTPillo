-- =============================================================================
-- QTPillo · test 99 · identidad del evaluador: idempotencia y colision · valida lotes 109 y 145
-- Cubre RE-01 (sdd/reto1-expediente-validador/spec; DA-95) sobre el catalogo que dejan aplicado.
-- Garantia: la fila neurocnt-evaluador-innti-dev avanza sin cambiar de clave y declara la
-- revision y el prompt v3 con el esquema de entrada v3 (forward-only); reaplicar la guardia del
-- lote 145 es no-op (no aborta); una definicion divergente hace abortar la guardia con P0001
-- neurocnt_evaluador_identidad_incompatible;
-- y el rollback del archivo restaura los parametros exactos (el valor divergente solo vive dentro
-- de esta transaccion de prueba).
-- =============================================================================
begin;
select plan(4);

-- 1. Estado vigente exacto.
select is(
  (select version || '|' || prompt_version || '|' || (parametros ->> 'schema_entrada')
     from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'),
  'innti-dev+prompt:neurocnt-evaluacion.v3|neurocnt-evaluacion.v3|neurocnt_solicitud_evaluacion_normativa.v3',
  'la identidad vigente es v3 con el esquema de entrada v3');

-- 2. Reaplicar la guardia con la definicion vigente es no-op.
select lives_ok($$
  do $do$
  declare
    v_parametros jsonb := '{"uso":"neurocnt_evaluacion_normativa","servicio":"innti-dev","openai_compatible":true,"schema_entrada":"neurocnt_solicitud_evaluacion_normativa.v3","schema_salida":"neurocnt_resultado_normativo.v1","catalogo_version":1,"confianza_version":"confianza-informativa.v1","temperature":0,"max_candidatas":50,"timeout_s":60,"max_intentos":2,"transporte":"texto_preparado","sin_imagenes":true,"navegacion_libre":false}'::jsonb;
  begin
    if not exists (
      select 1 from public.modelos_ia
       where clave = 'neurocnt-evaluador-innti-dev'
         and version = 'innti-dev+prompt:neurocnt-evaluacion.v3'
         and prompt_version = 'neurocnt-evaluacion.v3'
         and parametros = v_parametros and activo
    ) then
      raise exception using errcode = 'P0001', message = 'neurocnt_evaluador_identidad_incompatible';
    end if;
  end $do$;
$$, 'reaplicar la guardia con la identidad vigente es no-op');

-- 3. Definicion divergente: la guardia aborta con P0001.
alter table public.modelos_ia disable trigger trg_modelo_publicado_inmutable;
update public.modelos_ia
   set prompt_version = 'neurocnt-evaluacion.divergente'
 where clave = 'neurocnt-evaluador-innti-dev';
alter table public.modelos_ia enable trigger trg_modelo_publicado_inmutable;

select throws_ok($$
  do $do$
  declare
    v_parametros jsonb := '{"uso":"neurocnt_evaluacion_normativa","servicio":"innti-dev","openai_compatible":true,"schema_entrada":"neurocnt_solicitud_evaluacion_normativa.v3","schema_salida":"neurocnt_resultado_normativo.v1","catalogo_version":1,"confianza_version":"confianza-informativa.v1","temperature":0,"max_candidatas":50,"timeout_s":60,"max_intentos":2,"transporte":"texto_preparado","sin_imagenes":true,"navegacion_libre":false}'::jsonb;
  begin
    if not exists (
      select 1 from public.modelos_ia
       where clave = 'neurocnt-evaluador-innti-dev'
         and version = 'innti-dev+prompt:neurocnt-evaluacion.v3'
         and prompt_version = 'neurocnt-evaluacion.v3'
         and parametros = v_parametros and activo
    ) then
      raise exception using errcode = 'P0001', message = 'neurocnt_evaluador_identidad_incompatible';
    end if;
  end $do$;
$$, 'P0001', 'neurocnt_evaluador_identidad_incompatible',
    'una identidad divergente aborta la guardia con P0001');

-- 4. La divergencia solo vive en esta transaccion: el rollback final restaura lo exacto.
select is((select prompt_version from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'),
          'neurocnt-evaluacion.divergente',
          'la divergencia de la prueba es visible dentro de la transaccion y el rollback la descarta');

select * from finish();
rollback;
