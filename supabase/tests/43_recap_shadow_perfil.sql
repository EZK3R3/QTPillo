-- QTPillo · test 43 · perfil v7 y proyección append-only
-- Cubre CA7 (CA-pixelguard-recaptura) · valida lote 64
begin;
select plan(7);
select ok(exists (select 1 from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v7'), 'perfil v7 publicado');
select ok(exists (select 1 from public.configuraciones where clave = 'pipeline' and version = 7), 'pipeline v7 publicado');
select ok(not exists (select 1 from antifraude.perfil_modelos pm join public.modelos_ia m on m.id = pm.modelo_id where pm.perfil_id = (select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v7') and m.clave = 'recaptura-fft-gb'), 'modelo histórico no se asocia a v7');
select ok(exists (select 1 from antifraude.perfil_modelos pm join public.modelos_ia m on m.id = pm.modelo_id where pm.perfil_id = (select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v7') and m.clave = 'recaptura-qtpillo-fft-v1'), 'modelo propio asociado a v7');
select ok((select count(*) from antifraude.perfiles_ejecucion where clave in ('perfil-2026-09-v5','perfil-2026-09-v6')) >= 2, 'perfiles históricos preservados');
select ok(not exists (select 1 from public.configuraciones c, jsonb_array_elements(c.valor #> '{compuertas,splicing,cualquiera}') x where c.clave = 'pipeline' and c.version = 7 and x ->> 'clave' = 'moire_fft'), 'moire shadow no compuerta splicing');
select ok((select antifraude.politica_senal_perfil((select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v7'), 'moire_fft')::text) = 'degradante', 'moire v7 es no bloqueante');
select * from finish();
rollback;
