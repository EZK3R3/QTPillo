-- =============================================================================
-- QTPillo · test 46 · perfil v8 y proyección append-only de IA generada
-- Cubre CA8 (CA-pixelguard-ia-generada) · valida lote 67
-- =============================================================================
begin;
select plan(15);
select ok(exists (select 1 from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v8'), 'perfil v8 publicado');
select ok(exists (select 1 from public.configuraciones where clave = 'pipeline' and version = 8), 'pipeline v8 publicado');
select ok((select valor ->> 'version' from public.configuraciones where clave = 'pipeline' and version = 8) = 'v8', 'pipeline v8 declara version v8');
select ok((select valor #>> '{ia_generada,modo}' from public.configuraciones where clave = 'pipeline' and version = 8) = 'shadow', 'ia_generada queda en shadow');
select ok((select valor #>> '{ia_generada,servicio}' from public.configuraciones where clave = 'pipeline' and version = 8) = 'innti-dev', 'servicio cerrado innti-dev');
select ok((select valor -> 'recaptura' is not null from public.configuraciones where clave = 'pipeline' and version = 8), 'recaptura CA7 se conserva en v8');
select ok(exists (select 1 from antifraude.perfil_modelos pm join public.modelos_ia m on m.id = pm.modelo_id where pm.perfil_id = (select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v8') and m.clave = 'innti-dev'), 'modelo innti-dev asociado a v8');
select ok(not exists (select 1 from antifraude.perfil_modelos pm join public.modelos_ia m on m.id = pm.modelo_id where pm.perfil_id = (select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v8') and m.clave = 'detector-ia-siglip-dinov2'), 'modelo histórico no se asocia a v8');
select ok((select count(*) from antifraude.perfiles_ejecucion where clave in ('perfil-2026-09-v5','perfil-2026-09-v6','perfil-2026-09-v7')) >= 3, 'perfiles históricos preservados');
select ok(not exists (select 1 from public.configuraciones c, jsonb_array_elements(c.valor #> '{compuertas,splicing,cualquiera}') x where c.clave = 'pipeline' and c.version = 8 and x ->> 'clave' = 'ia_generada_prob'), 'ia_generada_prob no compuerta splicing en v8');
select ok(not exists (select 1 from public.configuraciones c, jsonb_array_elements(c.valor -> 'familias_obligatorias') x where c.clave = 'pipeline' and c.version = 8 and x = '"ia_generada"'::jsonb), 'ia_generada no es familia obligatoria en v8');
select ok((select antifraude.politica_senal_perfil((select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v8'), 'ia_generada_prob')::text) = 'degradante', 'ia_generada_prob v8 es no bloqueante');
select ok((select antifraude.politica_senal_perfil((select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v8'), 'moire_fft')::text) = 'degradante', 'moire_fft v8 es no bloqueante');
select ok((select configuracion_umbrales_id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v8') = (select cu.id from antifraude.perfiles_ejecucion p join public.configuraciones cu on cu.id = p.configuracion_umbrales_id where p.clave = 'perfil-2026-09-v8' and (cu.valor #>> '{senales,ia_generada_prob,veto}') is null), 'veto IA anulado en los umbrales de v8');
select ok((select (cu.valor #>> '{senales,moire_fft,veto}') is null from antifraude.perfiles_ejecucion p join public.configuraciones cu on cu.id = p.configuracion_umbrales_id where p.clave = 'perfil-2026-09-v8'), 'veto recaptura anulado en los umbrales de v8');
select * from finish();
rollback;
