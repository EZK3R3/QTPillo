-- =============================================================================
-- QTPillo · test 49 · perfil v9 y proyección append-only de splicing
-- Cubre CA9 (CA-pixelguard-splicing-copy-move) · valida lote 71
-- =============================================================================
begin;
select plan(22);
select ok(exists (select 1 from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v9'), 'perfil v9 publicado');
select ok(exists (select 1 from public.configuraciones where clave = 'pipeline' and version = 9), 'pipeline v9 publicado');
select ok((select valor ->> 'version' from public.configuraciones where clave = 'pipeline' and version = 9) = 'v9', 'pipeline v9 declara version v9');
select ok((select valor #>> '{splicing,modo}' from public.configuraciones where clave = 'pipeline' and version = 9) = 'shadow', 'splicing queda en shadow');
select ok((select valor #>> '{splicing,revision_autorizada}' from public.configuraciones where clave = 'pipeline' and version = 9) = '331b8059c3f55efec1d9075de79dd153413f2061', 'revision CAT exacta');
select ok((select valor #>> '{splicing,pesos_clave}' from public.configuraciones where clave = 'pipeline' and version = 9) = 'CAT_full_v2', 'pesos logicos CAT_full_v2');
select ok((select (valor #>> '{splicing,corte_localizacion}')::numeric = 0.5 from public.configuraciones where clave = 'pipeline' and version = 9), 'corte de localizacion 0.5');
select ok((select (valor #>> '{splicing,mapa_max_lado_px}')::integer = 1024 from public.configuraciones where clave = 'pipeline' and version = 9), 'mapa maximo 1024');
select ok((select valor #>> '{splicing,indicador_agregacion}' from public.configuraciones where clave = 'pipeline' and version = 9) = 'percentil_99', 'agregacion percentil_99');
select ok((select valor -> 'recaptura' is not null from public.configuraciones where clave = 'pipeline' and version = 9), 'recaptura CA7 se conserva en v9');
select ok((select valor -> 'ia_generada' is not null from public.configuraciones where clave = 'pipeline' and version = 9), 'ia_generada CA8 se conserva en v9');
select is((select jsonb_array_length(valor #> '{compuertas,splicing,todas}') from public.configuraciones where clave = 'pipeline' and version = 9), 1, 'compuerta splicing con una sola clausula');
select ok((select valor #>> '{compuertas,splicing,todas,0,clave}' = 'embedding_near_dup' from public.configuraciones where clave = 'pipeline' and version = 9), 'la clausula es embedding_near_dup');
select ok((select valor #>> '{compuertas,splicing,todas,0,operador}' = 'gte' from public.configuraciones where clave = 'pipeline' and version = 9), 'la clausula usa gte');
select ok((select (valor #>> '{compuertas,splicing,todas,0,valor}')::numeric = (valor ->> 'near_dup_umbral')::numeric from public.configuraciones where clave = 'pipeline' and version = 9), 'la clausula iguala near_dup_umbral');
select ok(not exists (select 1 from public.configuraciones c, jsonb_array_elements(c.valor -> 'familias_obligatorias') x where c.clave = 'pipeline' and c.version = 9 and x = '"splicing"'::jsonb), 'splicing no es familia obligatoria en v9');
select ok(exists (select 1 from antifraude.perfil_modelos pm join public.modelos_ia m on m.id = pm.modelo_id where pm.perfil_id = (select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v9') and m.clave = 'splicing-catnet'), 'modelo CAT-Net asociado a v9');
select ok(exists (select 1 from antifraude.perfil_modelos pm join public.modelos_ia m on m.id = pm.modelo_id where pm.perfil_id = (select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v9') and m.clave = 'splicing-trufor'), 'modelo TruFor asociado a v9');
select ok((select antifraude.politica_senal_perfil((select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v9'), 'splicing_prob')::text) = 'degradante', 'splicing_prob v9 es no bloqueante');
select ok((select antifraude.politica_senal_perfil((select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v9'), 'trufor_prob')::text) = 'degradante', 'trufor_prob v9 es no bloqueante');
select ok((select (cu.valor #>> '{senales,splicing_prob,veto}') is null from antifraude.perfiles_ejecucion p join public.configuraciones cu on cu.id = p.configuracion_umbrales_id where p.clave = 'perfil-2026-09-v9'), 'veto splicing anulado');
select ok((select (cu.valor #>> '{senales,trufor_prob,veto}') is null from antifraude.perfiles_ejecucion p join public.configuraciones cu on cu.id = p.configuracion_umbrales_id where p.clave = 'perfil-2026-09-v9'), 'veto trufor anulado');
select * from finish();
rollback;
