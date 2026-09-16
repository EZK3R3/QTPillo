-- =============================================================================
-- QTPillo · test 36 · perfil CA4 y fronteras contractuales
-- Garantia: CA3 v3 queda historico, CA4 v4 es el unico vigente, conserva las
-- configuraciones publicadas y proyecta timeout_ms=1000 solo en duplicados_hashes
-- desde ambos RPC de perfil. Todo revierte al terminar el test.
-- =============================================================================
begin;
select plan(30);

select ok((select count(*) from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v3') = 1, 'perfil CA3 v3 preservado');
select ok((select count(*) from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v4') = 1, 'perfil CA4 v4 creado');
select is((select clave from antifraude.perfiles_ejecucion where estado='vigente'), 'perfil-2026-09-v4', 'solo v4 queda vigente');
select ok((select count(*) from public.configuraciones where clave='pipeline' and version=4) = 1, 'pipeline v4');
select ok((select count(*) from public.configuraciones where clave='pesos_senales' and version=2) = 1, 'pesos v2');
select ok((select count(*) from public.configuraciones where clave='umbrales_senales' and version=2) = 1, 'umbrales v2');
select is((select valor ->> 'version' from public.configuraciones where clave='pipeline' and version=4), 'v4', 'pipeline conserva payload v4');
select is((select (valor ->> 'duplicados_ventana_dias')::integer from public.configuraciones where clave='pipeline' and version=4), 365, 'default ventana 365');
select is((select (valor ->> 'duplicados_limite_candidatos')::integer from public.configuraciones where clave='pipeline' and version=4), 500, 'default candidatos 500');
select ok((select (valor #>> '{familias,duplicado,senales,sha256_dup}')::numeric from public.configuraciones where clave='pesos_senales' and version=2) = 0.40, 'peso SHA 0.40');
select ok((select (valor #>> '{familias,duplicado,senales,phash_dup}')::numeric from public.configuraciones where clave='pesos_senales' and version=2) = 0, 'pHash no puntúa');
select ok((select count(*) from antifraude.perfiles_ejecucion where estado='vigente') = 1, 'un perfil vigente');
select is((select (valor #>> '{familias,duplicado,senales,phash_dup}')::numeric from public.configuraciones where clave='pesos_senales' and version=1), 0.40::numeric, 'payload histórico intacto');
select ok((select vigente_hasta is not null from public.configuraciones where clave='pesos_senales' and version=1), 'vigencia histórica cerrada');
select ok((select pg_get_triggerdef(oid) like '%UPDATE OF valor%' from pg_trigger where tgname='trg_configuraciones_2_pesos_catalogo' and not tgisinternal), 'trigger de pesos valida solo valor');
select ok((select pg_get_triggerdef(oid) like '%UPDATE OF valor%' from pg_trigger where tgname='trg_configuraciones_3_umbrales_catalogo' and not tgisinternal), 'trigger de umbrales valida solo valor');
select ok((select pg_get_triggerdef(oid) like '%UPDATE OF valor%' from pg_trigger where tgname='trg_configuraciones_1_pesos_suman' and not tgisinternal), 'trigger de suma valida solo valor');
select is((select count(*) from antifraude.perfil_modelos pm join antifraude.perfiles_ejecucion p on p.id=pm.perfil_id where p.clave='perfil-2026-09-v4'), 12::bigint, 'perfil v4 conserva 12 modelos');
select ok((select not (valor ? 'timeout_ms') from public.configuraciones where clave='pipeline' and version=4), 'timeout no contamina payload pipeline');

-- Las fronteras pertenecen al schema de pipeline; los defaults publicados no cambian.
select lives_ok(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta)
    select 'pipeline', 400,
      jsonb_set(jsonb_set(valor, '{duplicados_ventana_dias}', '3650'::jsonb),
                '{duplicados_limite_candidatos}', '1000'::jsonb), now()
      from public.configuraciones where clave='pipeline' and version=4$$,
  'acepta máximos contractuales 3650 y 1000');
select is((select (valor ->> 'duplicados_ventana_dias')::integer from public.configuraciones where clave='pipeline' and version=400), 3650, 'persiste ventana máxima 3650');
select is((select (valor ->> 'duplicados_limite_candidatos')::integer from public.configuraciones where clave='pipeline' and version=400), 1000, 'persiste limite máximo 1000');
select throws_ok(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta)
    select 'pipeline', 401, jsonb_set(valor, '{duplicados_ventana_dias}', '0'::jsonb), now()
      from public.configuraciones where clave='pipeline' and version=4$$,
  '23514', null, 'rechaza ventana cero en el schema');
select throws_ok(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta)
    select 'pipeline', 402, jsonb_set(valor, '{duplicados_limite_candidatos}', '0'::jsonb), now()
      from public.configuraciones where clave='pipeline' and version=4$$,
  '23514', null, 'rechaza limite cero en el schema');
select throws_ok(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta)
    select 'pipeline', 403, jsonb_set(valor, '{duplicados_ventana_dias}', '3651'::jsonb), now()
      from public.configuraciones where clave='pipeline' and version=4$$,
  '23514', null, 'rechaza ventana sobre máximo en el schema');
select throws_ok(
  $$insert into public.configuraciones (clave, version, valor, vigente_hasta)
    select 'pipeline', 404, jsonb_set(valor, '{duplicados_limite_candidatos}', '1001'::jsonb), now()
      from public.configuraciones where clave='pipeline' and version=4$$,
  '23514', null, 'rechaza limite sobre máximo en el schema');

-- La proyeccion por ID permite validadores autenticados; el claim modela ese
-- caller sin cambiar el rol de la conexion de pgTAP.
set local request.jwt.claims to
  '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}';
select is(
  (select count(*)::int from antifraude.perfil_vigente() p,
      lateral jsonb_array_elements(p.modelos) m where m->>'timeout_ms' = '1000'),
  1, 'perfil_vigente proyecta timeout 1000 en un solo productor');
select ok(
  (select count(*) filter (where m ? 'timeout_ms') = 1
          and count(*) filter (where m ? 'timeout_ms' and m->>'productor_id' <> 'duplicados_hashes') = 0
     from antifraude.perfil_vigente() p, lateral jsonb_array_elements(p.modelos) m),
  'perfil_vigente limita timeout a duplicados_hashes');
select is(
  (select count(*)::int from antifraude.perfil_por_id(
      (select id from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v4')) p,
      lateral jsonb_array_elements(p.modelos) m where m->>'timeout_ms' = '1000'),
  1, 'perfil_por_id proyecta timeout 1000 en un solo productor');
select ok(
  (select count(*) filter (where m ? 'timeout_ms') = 1
          and count(*) filter (where m ? 'timeout_ms' and m->>'productor_id' <> 'duplicados_hashes') = 0
     from antifraude.perfil_por_id(
       (select id from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v4')) p,
       lateral jsonb_array_elements(p.modelos) m),
  'perfil_por_id limita timeout a duplicados_hashes');

select * from finish();
rollback;
