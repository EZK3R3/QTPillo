-- Contratos forward-only de señales determinísticas CA3. Todo revierte.
begin;
select * from no_plan();

select ok(
  exists(
    select 1 from pg_constraint
     where conrelid = 'public.evidencias'::regclass
       and conname = 'evidencias_c2pa_esquema'
  ),
  'evidencias.c2pa tiene CHECK cerrado'
);

select is(
  (select valor -> 'captura' -> 'clientes_compatibles'
     from public.configuraciones
    where clave = 'pipeline' and version = 3),
  '["qtpillo-pwa"]'::jsonb,
  'pipeline v3 publica cliente compatible explicito'
);

select is(
  (select valor -> 'captura' -> 'bandas_precision_gps'
     from public.configuraciones
    where clave = 'pipeline' and version = 3),
  '[{"nombre":"fina","max_m":10},{"nombre":"aceptable","max_m":50},{"nombre":"maxima","max_m":200}]'::jsonb,
  'pipeline v3 publica bandas GPS ordenadas'
);

select ok(
  not ((select valor -> 'etapas' from public.configuraciones
         where clave = 'pipeline' and version = 3) ?| array['captura','exif','c2pa']),
  'pipeline conserva etapas publicas canonicas'
);

select is(
  (select estado::text from antifraude.perfiles_ejecucion
    where clave = 'perfil-2026-09-v3'),
  'vigente',
  'perfil CA3 forward-only queda vigente'
);

select is(
  (select count(*) from antifraude.perfil_modelos pm
    join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id
   where p.clave = 'perfil-2026-09-v3'),
  12::bigint,
  'perfil v3 conserva sus 12 asociaciones de modelos'
);

select ok(
  position('senales_esperadas' in pg_get_functiondef('antifraude.perfil_por_id(uuid)'::regprocedure)) > 0
  and position('catalogo.familia' in pg_get_functiondef('antifraude.perfil_por_id(uuid)'::regprocedure)) > 0
  and position('catalogo.politica' in pg_get_functiondef('antifraude.perfil_por_id(uuid)'::regprocedure)) > 0,
  'RPC de perfil publica ownership y familia/politica contractuales'
);

select throws_ok(
  $$insert into public.configuraciones(clave, version, valor, descripcion, vigente_hasta)
    values ('pipeline', 998,
      '{"version":"v998","etapas":["integridad"],"captura":{"clientes_compatibles":["qtpillo-pwa"],"bandas_precision_gps":[{"nombre":"fina","max_m":10,"extra":true}]}}',
      'invalida de prueba', now())$$,
  '23514', null,
  'CHECK rechaza extras en banda GPS'
);

select ok(
  (select count(*) > 0 from public.evidencias where tipo = 'original'),
  'hay evidencia original para probar CHECK C2PA'
);

select throws_ok(
  $$update public.evidencias
       set c2pa = '{"presente":true,"manifiesto":{"claims":[]}}'::jsonb
     where id = (select id from public.evidencias where tipo = 'original' limit 1)$$,
  '23514', null,
  'CHECK C2PA rechaza manifiesto completo'
);

select lives_ok(
  $$update public.evidencias
       set c2pa = '{"presente":false,"valida":null,"fuente":"c2pa-python","origen_dato":"real"}'::jsonb
     where id = (select id from public.evidencias where tipo = 'original' limit 1)$$,
  'CHECK C2PA acepta resumen seguro'
);

select ok(
  has_column_privilege('qtpillo_worker', 'public.evidencias', 'exif_saneado', 'UPDATE')
  and has_column_privilege('qtpillo_worker', 'public.evidencias', 'c2pa', 'UPDATE')
  and has_column_privilege('qtpillo_worker', 'public.evidencias', 'integridad_verificada_en', 'UPDATE'),
  'worker puede persistir solo la fase deterministica autorizada'
);

select * from finish();
rollback;
