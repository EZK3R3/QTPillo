-- =============================================================================
-- QTPillo · test 105 · capacidades VLM innti y perfil v12 sobre pipeline v10
-- Cubre la migración forward 105 (CA-capacidades-vlm-innti) · valida lote 105
-- Garantía: el catálogo ofrece vlm-innti-dev/dsp y retira soft vlm-claude-haiku-4-5;
-- el perfil v12 queda vigente tras la 105 o retirado con la vigencia cerrada al publicarse un
-- perfil posterior (v13, migración 106), y corre sobre un pipeline que declara v10 (B2),
-- asigna ocr_placa→ocr-plate-recognizer y clasificacion_vlm/deteccion→vlm-innti-dev,
-- declara 13 asignaciones en 11 etapas, y las cuatro señales shadow siguen degradantes.
-- Invariantes, no estado sembrado: vale igual en el arnés y en el remoto.
-- =============================================================================
begin;
-- Preparación exclusiva de pruebas: postgres alojado no es superusuario.
grant qtpillo_worker to postgres;
grant usage on schema extensions to qtpillo_worker;
select plan(18);

-- ── 1. Catálogo VLM innti ────────────────────────────────────────────────────
select ok(exists (select 1 from public.modelos_ia
                   where clave = 'vlm-innti-dev' and proveedor = 'innti' and tipo = 'vlm'
                     and prompt_version = 'clasificacion.v1' and licencia = 'comercial' and activo),
          'vlm-innti-dev existe como VLM innti activo');                                             -- 1
select ok(exists (select 1 from public.modelos_ia
                   where clave = 'vlm-innti-dsp' and proveedor = 'innti' and tipo = 'vlm'
                     and prompt_version = 'clasificacion.v1' and licencia = 'comercial' and activo),
          'vlm-innti-dsp existe como VLM innti alterno');                                            -- 2
select ok((select activo = false from public.modelos_ia where clave = 'vlm-claude-haiku-4-5'),
          'vlm-claude-haiku-4-5 queda retirado (activo=false), no borrado');                         -- 3

-- ── 2. Perfil v12 publicado, vigente o retirado, sobre pipeline v10 ──────────
select ok(exists (select 1 from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v12'),
          'perfil-2026-09-v12 publicado');                                                           -- 4
select is((select count(*)::int from antifraude.perfiles_ejecucion
            where estado = 'vigente' and vigencia @> now() and upper_inf(vigencia)), 1,
          'hay exactamente un perfil vigente');                                                       -- 5
select ok((select (estado = 'vigente' and upper_inf(vigencia))
                    or (estado = 'retirado' and not upper_inf(vigencia))
             from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v12'),
          'perfil-2026-09-v12 esta vigente, o retirado con la vigencia cerrada por una publicacion posterior'); -- 6
select ok(
  (select p.configuracion_pipeline_id = (select id from public.configuraciones
                                          where clave = 'pipeline' and version = 10)
     from antifraude.perfiles_ejecucion p where p.clave = 'perfil-2026-09-v12'),
  'perfil-2026-09-v12 corre sobre el pipeline v10 conservado');                                      -- 7
select ok(not exists (select 1 from public.configuraciones
                       where clave = 'pipeline' and valor ->> 'version' = 'v11'),
          'ningun pipeline declara la version v11: la linea sigue en v10 (B2)');                     -- 8

-- ── 3. Asignaciones del CA ───────────────────────────────────────────────────
select is(
  (select count(*)::int from antifraude.perfil_modelos pm
     join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id
    where p.clave = 'perfil-2026-09-v12'), 13,
  'perfil-2026-09-v12 declara 13 asignaciones de modelo');                                           -- 9
select is(
  (select count(distinct pm.etapa)::int from antifraude.perfil_modelos pm
     join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id
    where p.clave = 'perfil-2026-09-v12'), 11,
  'perfil-2026-09-v12 declara 11 etapas');                                                           -- 10
select is(
  (select m.clave from antifraude.perfil_modelos pm
     join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id
     join public.modelos_ia m on m.id = pm.modelo_id
    where p.clave = 'perfil-2026-09-v12' and pm.etapa = 'ocr_placa'),
  'ocr-plate-recognizer',
  'ocr_placa apunta al lector real ocr-plate-recognizer');                                          -- 11
select is(
  (select array_agg(distinct m.clave order by m.clave) from antifraude.perfil_modelos pm
     join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id
     join public.modelos_ia m on m.id = pm.modelo_id
    where p.clave = 'perfil-2026-09-v12' and pm.etapa in ('clasificacion_vlm', 'deteccion')),
  array['vlm-innti-dev'],
  'clasificacion_vlm y deteccion apuntan a vlm-innti-dev');                                         -- 12

-- ── 4. Shadow intacto (B2) ───────────────────────────────────────────────────
select is_empty(
  $$select s.clave from unnest(array['moire_fft', 'ia_generada_prob', 'splicing_prob', 'trufor_prob']) as s(clave)
     where antifraude.politica_senal_perfil(
             (select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v12'),
             s.clave) <> 'degradante'::public.politica_senal$$,
  'las cuatro señales shadow siguen degradantes en v12 (pipeline v10)');                            -- 13

-- ── 5. Lectura por rol: v12 y proyección de modelos ──────────────────────────
set local role qtpillo_worker;
select ok((select clave from antifraude.perfil_vigente())
            = (select clave from antifraude.perfiles_ejecucion where estado = 'vigente' and vigencia @> now()),
          'perfil_vigente() devuelve al unico perfil vigente');                                       -- 14
select ok(
  (select count(*)::int = 3
     from antifraude.perfil_por_id((select id from antifraude.perfiles_ejecucion
                                     where clave = 'perfil-2026-09-v12')) p,
          lateral jsonb_array_elements(p.modelos) m
    where m ->> 'clave' in ('ocr-plate-recognizer', 'vlm-innti-dev')),
  'perfil_por_id() proyecta ocr-plate-recognizer y vlm-innti-dev (ocr_placa + 2 capacidades)');       -- 15
reset role;

-- ── 6. Retiro de la vigente previa (genérico, sin hardcodear v10/v11) ─────────
select is_empty(
  $$select clave from antifraude.perfiles_ejecucion
     where estado = 'vigente' and clave not in ('perfil-2026-09-v12', 'perfil-2026-09-v13', 'perfil-2026-09-v14')$$,
  'ninguna otra clave queda vigente tras el retiro genérico (v12 en la 105, v13 en la 106, v14 en la 117)');        -- 16
select is_empty(
  $$select clave from antifraude.perfiles_ejecucion
     where estado = 'retirado' and upper_inf(vigencia)$$,
  'todo perfil retirado tiene la vigencia cerrada');                                                  -- 17
select ok(
  (select count(*)::int from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v12') = 1,
  'v12 no se duplica (idempotente)');                                                                 -- 18

select * from finish();
rollback;
