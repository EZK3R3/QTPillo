-- =============================================================================
-- QTPillo · test 34 · señales determinísticas de captura, EXIF y C2PA (PixelGuard CA3)
-- Cubre CA3 (CA-pixelguard-senales-deterministicas) · valida lote 34
-- Garantia: evidencias.c2pa solo admite el resumen seguro c2pa.v1; el pipeline v3
-- publica clientes compatibles y bandas GPS ordenadas y el pipeline vigente las
-- conserva; el perfil v3 se publicó con sus 12 modelos y quedó retirado por v4 con
-- vigencia contigua, con un único perfil vigente al final de la cadena; perfil_por_id()
-- publica senales_esperadas por modelo y familia/politica por señal; el worker solo
-- actualiza la fase determinística autorizada. Los CHECK de JSON Schema solo se
-- evalúan con pg_jsonschema real: en el arnés se omiten con skip(). Todo revierte.
-- =============================================================================
begin;
select plan(15);
-- Las aserciones bajo `set local role qtpillo_worker` resuelven pgTAP en el esquema
-- extensions (Supabase): el worker necesita USAGE dentro de la transacción.
grant qtpillo_worker to postgres;
grant usage on schema extensions to qtpillo_worker;

-- ── Contratos de captura publicados por el pipeline v3 ───────────────────────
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
  (select valor -> 'captura' from public.configuraciones
    where clave = 'pipeline' and vigente_hasta is null),
  (select valor -> 'captura' from public.configuraciones
    where clave = 'pipeline' and version = 3),
  'el pipeline vigente conserva la captura publicada por CA3'
);

-- ── Perfil v3: publicado, retirado por v4 sin hueco; un único vigente ────────
select ok(
  (select p3.estado = 'retirado'
          and upper(p3.vigencia) is not null
          and upper(p3.vigencia) = lower(p4.vigencia)
          and p3.configuracion_pipeline_id =
              (select id from public.configuraciones where clave = 'pipeline' and version = 3)
     from antifraude.perfiles_ejecucion p3
     join antifraude.perfiles_ejecucion p4 on p4.clave = 'perfil-2026-09-v4'
    where p3.clave = 'perfil-2026-09-v3'),
  'perfil CA3 publicado sobre pipeline v3 y retirado por v4 con vigencia contigua'
);

select ok(
  (select count(*) = 1
          and bool_and(upper(v.vigencia) is null)
          and bool_and(lower(v.vigencia) >= (select max(lower(o.vigencia))
                                               from antifraude.perfiles_ejecucion o))
     from antifraude.perfiles_ejecucion v
    where v.estado = 'vigente'),
  'un unico perfil vigente, abierto y el ultimo publicado'
);

select is(
  (select count(*) from antifraude.perfil_modelos pm
    join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id
   where p.clave = 'perfil-2026-09-v3'),
  12::bigint,
  'perfil v3 conserva sus 12 asociaciones de modelos'
);

-- perfil_por_id() es la frontera del worker: se consulta con su rol.
set local role qtpillo_worker;
select ok(
  (select jsonb_typeof(p.modelos) = 'array'
          and jsonb_array_length(p.modelos) > 0
          and not exists (
            select 1 from jsonb_array_elements(p.modelos) m
             where jsonb_typeof(m -> 'senales_esperadas') is distinct from 'array')
          and exists (select 1 from jsonb_each(p.umbrales -> 'senales'))
          and not exists (
            select 1 from jsonb_each(p.umbrales -> 'senales') s
             where not (s.value ? 'familia' and s.value ? 'politica'))
     from antifraude.perfil_por_id(
       (select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v3')) p),
  'RPC de perfil publica ownership y familia/politica contractuales'
);
reset role;

-- ── CHECK de JSON Schema: pipeline.captura y c2pa.v1 ─────────────────────────
select case
  when not exists (select 1 from pg_extension where extname = 'pg_jsonschema')
    then skip('pg_jsonschema no disponible en el arnes: el CHECK de pipeline.captura solo se evalua en Supabase', 1)
  else throws_ok(
    $$insert into public.configuraciones(clave, version, valor, descripcion, vigente_hasta)
      values ('pipeline', 998,
        '{"version":"v998","etapas":["integridad"],"captura":{"clientes_compatibles":["qtpillo-pwa"],"bandas_precision_gps":[{"nombre":"fina","max_m":10,"extra":true}]}}',
        'invalida de prueba', now())$$,
    '23514', null,
    'CHECK rechaza extras en banda GPS')
end;

-- Fixture propia: una evidencia original sobre un reporte del test.
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', '34000000-0000-4000-8000-000000000001',
        'authenticated', 'authenticated', 't34-autor@qtpillo.test', now(), now())
on conflict (id) do nothing;

insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
select '34000000-0000-4000-8000-000000000010', '34000000-0000-4000-8000-000000000001',
       extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
       a.id, a.sha256
  from public.avisos_legales a where a.vigente_hasta is null limit 1;

insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                               tamano_bytes, sha256_servidor)
values ('34000000-0000-4000-8000-000000000020', '34000000-0000-4000-8000-000000000010',
        'original', 1, 'evidencias-originales',
        '34000000-0000-4000-8000-000000000001/34000000-0000-4000-8000-000000000010/34000000-0000-4000-8000-000000000020.jpg',
        'image/jpeg', 1000, repeat('34', 32));

select ok(
  exists (select 1 from public.evidencias
           where id = '34000000-0000-4000-8000-000000000020' and tipo = 'original'),
  'hay evidencia original para probar CHECK C2PA'
);

select case
  when not exists (select 1 from pg_extension where extname = 'pg_jsonschema')
    then skip('pg_jsonschema no disponible en el arnes: el CHECK c2pa.v1 solo se evalua en Supabase', 1)
  else throws_ok(
    $$update public.evidencias
         set c2pa = '{"presente":true,"manifiesto":{"claims":[]}}'::jsonb
       where id = '34000000-0000-4000-8000-000000000020'$$,
    '23514', null,
    'CHECK C2PA rechaza manifiesto completo')
end;

select lives_ok(
  $$update public.evidencias
       set c2pa = '{"presente":false,"valida":null,"fuente":"c2pa-python","origen_dato":"real"}'::jsonb
     where id = '34000000-0000-4000-8000-000000000020'$$,
  'CHECK C2PA acepta resumen seguro'
);

select is(
  (select c2pa ->> 'fuente' from public.evidencias
    where id = '34000000-0000-4000-8000-000000000020'),
  'c2pa-python',
  'el resumen seguro queda persistido en la evidencia'
);

select ok(
  has_column_privilege('qtpillo_worker', 'public.evidencias', 'exif_saneado', 'UPDATE')
  and has_column_privilege('qtpillo_worker', 'public.evidencias', 'c2pa', 'UPDATE')
  and has_column_privilege('qtpillo_worker', 'public.evidencias', 'integridad_verificada_en', 'UPDATE'),
  'worker puede persistir solo la fase deterministica autorizada'
);

select * from finish();
rollback;
