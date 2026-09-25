-- =============================================================================
-- QTPillo · test 59 · perfil v10 y proyección append-only con ia-generada.v2
-- Cubre la migracion forward 81 (CA10) · valida lote 81
-- Garantia: v10 queda vigente con el prompt v2 y la etapa splicing (o lo retira solo la
-- publicacion de un perfil aprobado por una persona), reutiliza los umbrales de v9, v9
-- queda retirado con vigencia cerrada y legible por perfil_por_id, las cuatro señales
-- shadow siguen siendo degradantes, perfil_vigente() devuelve al worker el perfil vigente
-- y un pipeline v10 con una revisión desconocida se rechaza por el CHECK.
-- =============================================================================
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
grant qtpillo_worker to postgres;
grant usage on schema extensions to qtpillo_worker;
select plan(17);

-- ── 1. Perfil v10 vigente y v9 retirado ─────────────────────────────────────
select ok(exists (select 1 from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v10'), 'perfil v10 publicado');
select ok(
  (select (v10.estado = 'vigente' and upper_inf(v10.vigencia))
       or (v10.estado = 'retirado' and not upper_inf(v10.vigencia)
           and exists (select 1 from antifraude.perfiles_ejecucion s
                        where lower(s.vigencia) = upper(v10.vigencia)
                          and s.aprobacion_origen = 'backoffice' and s.aprobado_por is not null))
     from antifraude.perfiles_ejecucion v10 where v10.clave = 'perfil-2026-09-v10'),
  'perfil v10 vigente, o retirado por la publicacion de un perfil aprobado por una persona');
select ok((select estado = 'retirado' from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v9'), 'perfil v9 retirado');
select ok((select not upper_inf(vigencia) from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v9'), 'v9 con vigencia cerrada');

-- ── 2. Pipeline v10 con la revisión v2 ──────────────────────────────────────
select ok(exists (select 1 from public.configuraciones where clave = 'pipeline' and version = 10), 'pipeline v10 publicado');
select is((select valor ->> 'version' from public.configuraciones where clave = 'pipeline' and version = 10), 'v10', 'pipeline v10 declara version v10');
select is((select valor #>> '{ia_generada,revision_autorizada}' from public.configuraciones where clave = 'pipeline' and version = 10), 'innti-dev+prompt:ia-generada.v2', 'pipeline v10 declara la revision ia-generada.v2');
select is((select valor #>> '{ia_generada,prompt_version}' from public.configuraciones where clave = 'pipeline' and version = 10), 'ia-generada.v2', 'pipeline v10 declara el prompt ia-generada.v2');

-- ── 3. v10 conserva splicing y reutiliza los umbrales de v9 ─────────────────
select ok(exists (
  select 1 from antifraude.perfil_modelos pm join public.modelos_ia m on m.id = pm.modelo_id
   where pm.perfil_id = (select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v10')
     and m.clave = 'splicing-catnet'), 'v10 conserva la etapa splicing');
select is(
  (select configuracion_umbrales_id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v10'),
  (select configuracion_umbrales_id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v9'),
  'v10 reutiliza los umbrales de v9');

-- ── 4. Las cuatro señales shadow son degradantes en v10 ─────────────────────
select ok((select antifraude.politica_senal_perfil((select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v10'), 'moire_fft')::text) = 'degradante', 'moire_fft v10 es no bloqueante');
select ok((select antifraude.politica_senal_perfil((select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v10'), 'ia_generada_prob')::text) = 'degradante', 'ia_generada_prob v10 es no bloqueante');
select ok((select antifraude.politica_senal_perfil((select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v10'), 'splicing_prob')::text) = 'degradante', 'splicing_prob v10 es no bloqueante');
select ok((select antifraude.politica_senal_perfil((select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v10'), 'trufor_prob')::text) = 'degradante', 'trufor_prob v10 es no bloqueante');

-- ── 5. Lectura por rol: el vigente y el histórico v9 ────────────────────────
set local role qtpillo_worker;
select ok((select clave from antifraude.perfil_vigente())
            = (select clave from antifraude.perfiles_ejecucion where estado = 'vigente' and vigencia @> now()),
  'perfil_vigente() devuelve el perfil vigente');
select is((select count(*)::int from antifraude.perfil_por_id(
            (select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v9'))), 1,
  'perfil_por_id() lee el perfil v9 retirado');
reset role;

-- ── 6. Revisión desconocida rechazada por el contrato ───────────────────────
select case when current_setting('qtpillo.harness', true) = 'true'
  then skip('pg_jsonschema no disponible en arnes; validacion Python separada', 1)
  else throws_ok(
    $$insert into public.configuraciones (clave, version, valor, vigente_hasta)
      select 'pipeline', 1051,
             jsonb_set(valor, '{ia_generada,revision_autorizada}', '"innti-dev+prompt:ia-generada.v9"'::jsonb),
             now()
        from public.configuraciones where clave = 'pipeline' and version = 10$$,
    '23514', null, 'un pipeline v10 con revision desconocida se rechaza') end;

select * from finish();
rollback;
