-- =============================================================================
-- QTPillo · test 36 · perfil CA4 y fronteras contractuales
-- Cubre CA4 (CA-pixelguard-duplicados-phash) · valida lote 36 (perfil CA4 y su reconciliación)
-- Garantia: v3 queda historico; v4 se publicó sobre pipeline v4, pesos v2 y
-- umbrales v2 y quedó retirado por v5 con vigencia contigua; hay un único perfil
-- vigente; las configuraciones publicadas no se reescriben; el schema de pipeline
-- acota ventana (1..3650) y límite (1..1000); ambos RPC de perfil proyectan
-- timeout_ms=1000 para duplicados_hashes y la proyección histórica de v4 no lo
-- extiende a otros productores. Los CHECK de JSON Schema solo se evalúan con
-- pg_jsonschema real: en el arnés se omiten con skip(). Todo revierte.
-- =============================================================================
begin;
select plan(30);
-- Las aserciones bajo `set local role qtpillo_worker` resuelven pgTAP en el esquema
-- extensions (Supabase): el worker necesita USAGE dentro de la transacción.
grant qtpillo_worker to postgres;
grant usage on schema extensions to qtpillo_worker;

select ok((select count(*) from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v3') = 1, 'perfil CA3 v3 preservado');
select ok((select count(*) from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v4') = 1, 'perfil CA4 v4 creado');
select ok(
  (select p4.estado = 'retirado'
          and upper(p4.vigencia) is not null
          and upper(p4.vigencia) = lower(p5.vigencia)
          and p4.configuracion_pipeline_id = (select id from public.configuraciones where clave='pipeline' and version=4)
          and p4.configuracion_pesos_id = (select id from public.configuraciones where clave='pesos_senales' and version=2)
          and p4.configuracion_umbrales_id = (select id from public.configuraciones where clave='umbrales_senales' and version=2)
     from antifraude.perfiles_ejecucion p4
     join antifraude.perfiles_ejecucion p5 on p5.clave = 'perfil-2026-09-v5'
    where p4.clave = 'perfil-2026-09-v4'),
  'v4 se publico con pipeline 4, pesos 2 y umbrales 2 y quedo retirado por v5 con vigencia contigua');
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
select case
  when not exists (select 1 from pg_extension where extname = 'pg_jsonschema')
    then skip('pg_jsonschema no disponible en el arnes: el schema de pipeline solo se evalua en Supabase', 1)
  else throws_ok(
    $$insert into public.configuraciones (clave, version, valor, vigente_hasta)
      select 'pipeline', 401, jsonb_set(valor, '{duplicados_ventana_dias}', '0'::jsonb), now()
        from public.configuraciones where clave='pipeline' and version=4$$,
    '23514', null, 'rechaza ventana cero en el schema')
end;
select case
  when not exists (select 1 from pg_extension where extname = 'pg_jsonschema')
    then skip('pg_jsonschema no disponible en el arnes: el schema de pipeline solo se evalua en Supabase', 1)
  else throws_ok(
    $$insert into public.configuraciones (clave, version, valor, vigente_hasta)
      select 'pipeline', 402, jsonb_set(valor, '{duplicados_limite_candidatos}', '0'::jsonb), now()
        from public.configuraciones where clave='pipeline' and version=4$$,
    '23514', null, 'rechaza limite cero en el schema')
end;
select case
  when not exists (select 1 from pg_extension where extname = 'pg_jsonschema')
    then skip('pg_jsonschema no disponible en el arnes: el schema de pipeline solo se evalua en Supabase', 1)
  else throws_ok(
    $$insert into public.configuraciones (clave, version, valor, vigente_hasta)
      select 'pipeline', 403, jsonb_set(valor, '{duplicados_ventana_dias}', '3651'::jsonb), now()
        from public.configuraciones where clave='pipeline' and version=4$$,
    '23514', null, 'rechaza ventana sobre máximo en el schema')
end;
select case
  when not exists (select 1 from pg_extension where extname = 'pg_jsonschema')
    then skip('pg_jsonschema no disponible en el arnes: el schema de pipeline solo se evalua en Supabase', 1)
  else throws_ok(
    $$insert into public.configuraciones (clave, version, valor, vigente_hasta)
      select 'pipeline', 404, jsonb_set(valor, '{duplicados_limite_candidatos}', '1001'::jsonb), now()
        from public.configuraciones where clave='pipeline' and version=4$$,
    '23514', null, 'rechaza limite sobre máximo en el schema')
end;

-- Los RPC de perfil son la frontera del worker (adaptadores/postgres.py): se
-- consultan con su rol. La proyeccion historica de v4 no gana productores posteriores.
set local role qtpillo_worker;
select is(
  (select count(*)::int from antifraude.perfil_vigente() p,
      lateral jsonb_array_elements(p.modelos) m where m->>'timeout_ms' = '1000'),
  1, 'perfil_vigente proyecta timeout 1000 en un solo productor');
-- Otros productores pueden publicar su propio timeout; el de 1000 ms es de duplicados_hashes.
select ok(
  (select count(*) filter (where m->>'productor_id' = 'duplicados_hashes' and m->>'timeout_ms' = '1000') = 1
          and count(*) filter (where m->>'timeout_ms' = '1000' and m->>'productor_id' <> 'duplicados_hashes') = 0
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
reset role;

select * from finish();
rollback;
