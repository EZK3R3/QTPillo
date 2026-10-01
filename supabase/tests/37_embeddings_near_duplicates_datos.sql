-- =============================================================================
-- QTPillo · test 37 · datos CA5 embeddings durables y near-duplicates aislados
-- Cubre CA5 (CA-pixelguard-embeddings-near-duplicates) · valida lotes 51, 53, 54 y 55
-- Garantia: el checkpoint DINOv2 es write-once por RPC del worker; lectura y
-- búsqueda comparten la guarda de original/no derivada, activación y par
-- modelo/perfil; la búsqueda aísla autor directo y cliente empresarial, excluye el
-- propio reporte, filas posteriores, derivadas y preactivación, y aplica hard cap 5;
-- el cierre determinístico no reencola; ningún rol interactivo accede a los RPC. La
-- activación se mide desde el perfil CA5 publicado (vigente o ya retirado por un
-- sucesor). El vector se construye con extensions.vector(768), que el arnés adapta a
-- texto: allí la distancia es constante y el orden cae en fecha y UUID, igual que con
-- vectores idénticos en Supabase. Todo revierte.
-- =============================================================================
begin;
select plan(41);

-- Los RPC se ejercitan como el único rol autorizado, no mediante INSERT directo.
grant qtpillo_worker to postgres;
grant usage on schema extensions to qtpillo_worker;

select has_column('public', 'reportes', 'cliente_integracion_id',
  'reportes declara cliente_integracion_id');
select has_column('antifraude', 'evidencia_embeddings', 'revision_modelo',
  'embeddings declara revision_modelo');
select has_function('antifraude', 'fijar_embedding_ca5',
  'fijar_embedding_ca5 existe');
select has_function('antifraude', 'obtener_embedding_ca5',
  'obtener_embedding_ca5 existe');
select has_function('antifraude', 'buscar_near_duplicates_ca5',
  'buscar_near_duplicates_ca5 existe');
select has_function('public', 'marcar_analisis_incompleto_definitivo',
  'marcador definitivo existe');
select has_function('antifraude', 'buscar_near_duplicates',
  'RPC legacy permanece disponible');
select ok(
  (select count(*) = 1 from public.modelos_ia
    where clave = 'embedding-dinov2-base-f9e44c8'
      and version = 'f9e44c814b77203eaa57a6bdbbd535f21ede1415'
      and dimension_embedding = 768 and licencia = 'Apache-2.0'),
  'modelo DINOv2 CA5 es exacto y Apache-2.0');
select ok(
  (select count(*) = 1 from antifraude.perfiles_ejecucion p
    where p.clave = 'perfil-2026-09-v5'
      and p.aprobado_en is not null
      and (p.estado = 'vigente'
           or (p.estado = 'retirado' and upper(p.vigencia) is not null))
      and (select count(*) from antifraude.perfil_modelos pm
             join public.modelos_ia m on m.id = pm.modelo_id
            where pm.perfil_id = p.id
              and m.clave = 'embedding-dinov2-base-f9e44c8'
              and pm.etapa in ('embeddings', 'duplicados')) = 2),
  'perfil CA5 publicado y aprobado con DINOv2 en embeddings y duplicados');

create or replace function pg_temp.ca5_modelo() returns uuid
language sql stable as $$
  select id from public.modelos_ia where clave = 'embedding-dinov2-base-f9e44c8'
$$;
create or replace function pg_temp.ca5_perfil() returns uuid
language sql stable as $$
  select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v5'
$$;
create or replace function pg_temp.ca5_revision() returns text
language sql stable as $$
  select version from public.modelos_ia where id = pg_temp.ca5_modelo()
$$;
create or replace function pg_temp.ca5_activacion() returns timestamptz
language sql stable as $$
  select greatest(m.creado_en, p.aprobado_en)
    from public.modelos_ia m
    cross join antifraude.perfiles_ejecucion p
   where m.id = pg_temp.ca5_modelo() and p.id = pg_temp.ca5_perfil()
$$;
create or replace function pg_temp.ca5_vector(p_axis integer default 1)
returns extensions.vector(768) language sql immutable as $$
  select case p_axis
    when 1 then ('[1,' || repeat('0,', 766) || '0]')::extensions.vector(768)
    when 2 then ('[0,1,' || repeat('0,', 765) || '0]')::extensions.vector(768)
    else ('[-1,' || repeat('0,', 766) || '0]')::extensions.vector(768)
  end
$$;

grant execute on function pg_temp.ca5_modelo() to qtpillo_worker;
grant execute on function pg_temp.ca5_perfil() to qtpillo_worker;
grant execute on function pg_temp.ca5_revision() to qtpillo_worker;
grant execute on function pg_temp.ca5_activacion() to qtpillo_worker;
grant execute on function pg_temp.ca5_vector(integer) to qtpillo_worker;

-- ── Fixtures: nominales post-activación y un caso preactivación separado ───────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000000', '37000000-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 't37-author-a@qtpillo.test', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '37000000-0000-4000-8000-000000000002',
   'authenticated', 'authenticated', 't37-author-b@qtpillo.test', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '37000000-0000-4000-8000-000000000003',
   'authenticated', 'authenticated', 't37-author-c@qtpillo.test', now(), now())
on conflict (id) do nothing;

create temporary table ca5_clientes (
  clave text primary key,
  cliente_id uuid not null
) on commit drop;

with clientes_insertados as (
  insert into public.clientes_integracion
    (nombre, prefijo_clave, api_key_hash, scopes)
  values
    ('t37-cliente-a', 't37ca001', repeat('a', 64), '{expedientes:leer}'),
    ('t37-cliente-b', 't37cb001', repeat('b', 64), '{expedientes:leer}')
  returning id, nombre
)
insert into pg_temp.ca5_clientes (clave, cliente_id)
select case nombre
         when 't37-cliente-a' then 'cliente-a'
         when 't37-cliente-b' then 'cliente-b'
       end,
       id
  from clientes_insertados;

select ok(
  (select count(*) = 2
      and count(cliente_id) = 2
      and count(distinct cliente_id) = 2
     from pg_temp.ca5_clientes),
  'las fixtures empresariales capturan dos clientes distintos y no nulos');

insert into public.reportes
  (id, autor_id, cliente_integracion_id, creado_en, ubicacion, aviso_legal_id, consentimiento_hash)
 select x.id, x.autor_id, c.cliente_id, x.creado_en,
       extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
       a.id, a.sha256
  -- La activación se toma del modelo/perfil aplicados por las migraciones 51/52;
  -- los nominales quedan inequívocamente después de esa barrera.
  from (values
    ('37000000-0000-4000-8000-000000001001'::uuid, '37000000-0000-4000-8000-000000000001'::uuid, null::text, pg_temp.ca5_activacion() + interval '14 days'),
    ('37000000-0000-4000-8000-000000001002'::uuid, '37000000-0000-4000-8000-000000000001'::uuid, null::text, pg_temp.ca5_activacion() + interval '13 days'),
    ('37000000-0000-4000-8000-000000001003'::uuid, '37000000-0000-4000-8000-000000000001'::uuid, null::text, pg_temp.ca5_activacion() + interval '12 days'),
    ('37000000-0000-4000-8000-000000001004'::uuid, '37000000-0000-4000-8000-000000000001'::uuid, null::text, pg_temp.ca5_activacion() + interval '11 days'),
    ('37000000-0000-4000-8000-000000001005'::uuid, '37000000-0000-4000-8000-000000000001'::uuid, null::text, pg_temp.ca5_activacion() + interval '10 days'),
    ('37000000-0000-4000-8000-000000001006'::uuid, '37000000-0000-4000-8000-000000000001'::uuid, null::text, pg_temp.ca5_activacion() + interval '9 days'),
    ('37000000-0000-4000-8000-000000001007'::uuid, '37000000-0000-4000-8000-000000000001'::uuid, null::text, pg_temp.ca5_activacion() + interval '8 days'),
    ('37000000-0000-4000-8000-000000001008'::uuid, '37000000-0000-4000-8000-000000000002'::uuid, null::text, pg_temp.ca5_activacion() + interval '13 days'),
    ('37000000-0000-4000-8000-000000001009'::uuid, '37000000-0000-4000-8000-000000000002'::uuid, 'cliente-a'::text, pg_temp.ca5_activacion() + interval '13 days'),
    ('37000000-0000-4000-8000-000000001010'::uuid, '37000000-0000-4000-8000-000000000003'::uuid, 'cliente-b'::text, pg_temp.ca5_activacion() + interval '13 days'),
    ('37000000-0000-4000-8000-000000001011'::uuid, '37000000-0000-4000-8000-000000000001'::uuid, null::text, pg_temp.ca5_activacion() + interval '16 days'),
    ('37000000-0000-4000-8000-000000001015'::uuid, '37000000-0000-4000-8000-000000000001'::uuid, null::text, pg_temp.ca5_activacion() - interval '2 seconds')
  ) as x(id, autor_id, cliente_clave, creado_en)
  left join pg_temp.ca5_clientes c on c.clave = x.cliente_clave
  cross join lateral (select id, sha256 from public.avisos_legales where vigente_hasta is null limit 1) a;

insert into public.evidencias
  (id, reporte_id, tipo, orden, bucket, ruta_storage, mime, tamano_bytes,
   sha256_servidor, derivada_de, creado_en)
values
  ('37000000-0000-4000-8000-000000002001', '37000000-0000-4000-8000-000000001001', 'original', 1, 'evidencias-originales',
   '37000000-0000-4000-8000-000000000001/37000000-0000-4000-8000-000000001001/37000000-0000-4000-8000-000000002001.jpg', 'image/jpeg', 1000, repeat('a', 64), null, pg_temp.ca5_activacion() + interval '14 days'),
  ('37000000-0000-4000-8000-000000002002', '37000000-0000-4000-8000-000000001002', 'original', 1, 'evidencias-originales',
   '37000000-0000-4000-8000-000000000001/37000000-0000-4000-8000-000000001002/37000000-0000-4000-8000-000000002002.jpg', 'image/jpeg', 1000, repeat('b', 64), null, pg_temp.ca5_activacion() + interval '13 days'),
  ('37000000-0000-4000-8000-000000002003', '37000000-0000-4000-8000-000000001003', 'original', 1, 'evidencias-originales',
   '37000000-0000-4000-8000-000000000001/37000000-0000-4000-8000-000000001003/37000000-0000-4000-8000-000000002003.jpg', 'image/jpeg', 1000, repeat('c', 64), null, pg_temp.ca5_activacion() + interval '12 days'),
  ('37000000-0000-4000-8000-000000002004', '37000000-0000-4000-8000-000000001004', 'original', 1, 'evidencias-originales',
   '37000000-0000-4000-8000-000000000001/37000000-0000-4000-8000-000000001004/37000000-0000-4000-8000-000000002004.jpg', 'image/jpeg', 1000, repeat('d', 64), null, pg_temp.ca5_activacion() + interval '11 days'),
  ('37000000-0000-4000-8000-000000002005', '37000000-0000-4000-8000-000000001005', 'original', 1, 'evidencias-originales',
   '37000000-0000-4000-8000-000000000001/37000000-0000-4000-8000-000000001005/37000000-0000-4000-8000-000000002005.jpg', 'image/jpeg', 1000, repeat('e', 64), null, pg_temp.ca5_activacion() + interval '10 days'),
  ('37000000-0000-4000-8000-000000002006', '37000000-0000-4000-8000-000000001006', 'original', 1, 'evidencias-originales',
   '37000000-0000-4000-8000-000000000001/37000000-0000-4000-8000-000000001006/37000000-0000-4000-8000-000000002006.jpg', 'image/jpeg', 1000, repeat('f', 64), null, pg_temp.ca5_activacion() + interval '9 days'),
  ('37000000-0000-4000-8000-000000002007', '37000000-0000-4000-8000-000000001007', 'original', 1, 'evidencias-originales',
   '37000000-0000-4000-8000-000000000001/37000000-0000-4000-8000-000000001007/37000000-0000-4000-8000-000000002007.jpg', 'image/jpeg', 1000, repeat('0', 64), null, pg_temp.ca5_activacion() + interval '8 days'),
  ('37000000-0000-4000-8000-000000002008', '37000000-0000-4000-8000-000000001008', 'original', 1, 'evidencias-originales',
   '37000000-0000-4000-8000-000000000002/37000000-0000-4000-8000-000000001008/37000000-0000-4000-8000-000000002008.jpg', 'image/jpeg', 1000, repeat('1', 64), null, pg_temp.ca5_activacion() + interval '13 days'),
  ('37000000-0000-4000-8000-000000002009', '37000000-0000-4000-8000-000000001009', 'original', 1, 'evidencias-originales',
   '37000000-0000-4000-8000-000000000002/37000000-0000-4000-8000-000000001009/37000000-0000-4000-8000-000000002009.jpg', 'image/jpeg', 1000, repeat('2', 64), null, pg_temp.ca5_activacion() + interval '13 days'),
  ('37000000-0000-4000-8000-000000002010', '37000000-0000-4000-8000-000000001010', 'original', 1, 'evidencias-originales',
   '37000000-0000-4000-8000-000000000003/37000000-0000-4000-8000-000000001010/37000000-0000-4000-8000-000000002010.jpg', 'image/jpeg', 1000, repeat('3', 64), null, pg_temp.ca5_activacion() + interval '13 days'),
  ('37000000-0000-4000-8000-000000002011', '37000000-0000-4000-8000-000000001011', 'original', 1, 'evidencias-originales',
   '37000000-0000-4000-8000-000000000001/37000000-0000-4000-8000-000000001011/37000000-0000-4000-8000-000000002011.jpg', 'image/jpeg', 1000, repeat('4', 64), null, pg_temp.ca5_activacion() + interval '16 days'),
   ('37000000-0000-4000-8000-000000002013', '37000000-0000-4000-8000-000000001011', 'original', 2, 'evidencias-originales',
     '37000000-0000-4000-8000-000000000001/37000000-0000-4000-8000-000000001011/37000000-0000-4000-8000-000000002013.png', 'image/png', 1000, repeat('6', 64), null, pg_temp.ca5_activacion() + interval '17 days'),
   ('37000000-0000-4000-8000-000000002014', '37000000-0000-4000-8000-000000001015', 'original', 1, 'evidencias-originales',
     '37000000-0000-4000-8000-000000000001/37000000-0000-4000-8000-000000001015/37000000-0000-4000-8000-000000002014.webp', 'image/webp', 1000, repeat('7', 64), null,
     pg_temp.ca5_activacion() - interval '1 second');

insert into public.evidencias
  (id, reporte_id, tipo, orden, bucket, ruta_storage, mime, tamano_bytes,
   sha256_servidor, derivada_de, modelo_id, regiones_redactadas, creado_en)
values
  ('37000000-0000-4000-8000-000000002012', '37000000-0000-4000-8000-000000001002', 'redactada', 1, 'evidencias-derivadas',
   '37000000-0000-4000-8000-000000000001/37000000-0000-4000-8000-000000001002/37000000-0000-4000-8000-000000002012_redactada.webp', 'image/webp', 1000,
   repeat('5', 64), '37000000-0000-4000-8000-000000002002',
   (select id from public.modelos_ia where clave = 'redaccion-egoblur-gen2'),
   '[{"tipo":"rostro","bbox":[0.1,0.1,0.2,0.2]}]'::jsonb,
   pg_temp.ca5_activacion() + interval '13 days');

-- Fila adversarial: simula un checkpoint legado/directo que nunca pasó por el RPC.
-- Las lecturas CA5 deben seguir aplicando la guardia común antes de reutilizarlo.
insert into antifraude.evidencia_embeddings
  (evidencia_id, modelo_id, revision_modelo, embedding)
values
  ('37000000-0000-4000-8000-000000002014', pg_temp.ca5_modelo(),
   pg_temp.ca5_revision(), pg_temp.ca5_vector(1));

insert into public.reportes
  (id, autor_id, cliente_integracion_id, creado_en, ubicacion, aviso_legal_id, consentimiento_hash)
 select x.id, x.autor_id, c.cliente_id, x.creado_en,
       extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
       a.id, a.sha256
  -- 001015/002014 es el único caso adversarial anterior a la activación.
  from (values
      ('37000000-0000-4000-8000-000000001012'::uuid, '37000000-0000-4000-8000-000000000002'::uuid, 'cliente-a'::text, pg_temp.ca5_activacion() + interval '20 days'),
      ('37000000-0000-4000-8000-000000001013'::uuid, '37000000-0000-4000-8000-000000000003'::uuid, 'cliente-a'::text, pg_temp.ca5_activacion() + interval '19 days'),
      ('37000000-0000-4000-8000-000000001014'::uuid, '37000000-0000-4000-8000-000000000003'::uuid, 'cliente-b'::text, pg_temp.ca5_activacion() + interval '19 days')
   ) as x(id, autor_id, cliente_clave, creado_en)
   left join pg_temp.ca5_clientes c on c.clave = x.cliente_clave
  cross join lateral (select id, sha256 from public.avisos_legales where vigente_hasta is null limit 1) a;

insert into public.evidencias
  (id, reporte_id, tipo, orden, bucket, ruta_storage, mime, tamano_bytes,
   sha256_servidor, derivada_de, creado_en)
values
  ('37000000-0000-4000-8000-000000002016', '37000000-0000-4000-8000-000000001012', 'original', 1, 'evidencias-originales',
   '37000000-0000-4000-8000-000000000002/37000000-0000-4000-8000-000000001012/37000000-0000-4000-8000-000000002016.jpg', 'image/jpeg', 1000, repeat('8', 64), null, pg_temp.ca5_activacion() + interval '20 days'),
  ('37000000-0000-4000-8000-000000002017', '37000000-0000-4000-8000-000000001013', 'original', 1, 'evidencias-originales',
   '37000000-0000-4000-8000-000000000003/37000000-0000-4000-8000-000000001013/37000000-0000-4000-8000-000000002017.jpg', 'image/jpeg', 1000, repeat('9', 64), null, pg_temp.ca5_activacion() + interval '19 days'),
  ('37000000-0000-4000-8000-000000002018', '37000000-0000-4000-8000-000000001014', 'original', 1, 'evidencias-originales',
   '37000000-0000-4000-8000-000000000003/37000000-0000-4000-8000-000000001014/37000000-0000-4000-8000-000000002018.jpg', 'image/jpeg', 1000, repeat('c', 64), null, pg_temp.ca5_activacion() + interval '19 days');

-- ── RPC reales: fijación, reanudación y conflictos append-only ────────────────
set local role qtpillo_worker;
select is((select estado::text from antifraude.fijar_embedding_ca5(
  '37000000-0000-4000-8000-000000002001', pg_temp.ca5_modelo(), pg_temp.ca5_perfil(), pg_temp.ca5_revision(), pg_temp.ca5_vector(1))),
  'insertado', 'fijar_embedding_ca5 inserta el primer checkpoint');
select is((select estado::text from antifraude.fijar_embedding_ca5(
  '37000000-0000-4000-8000-000000002001', pg_temp.ca5_modelo(), pg_temp.ca5_perfil(), pg_temp.ca5_revision(), pg_temp.ca5_vector(1))),
  'reutilizado', 'fijar_embedding_ca5 es idempotente con la misma huella');
select throws_like($$select * from antifraude.fijar_embedding_ca5(
  '37000000-0000-4000-8000-000000002001', pg_temp.ca5_modelo(), pg_temp.ca5_perfil(), pg_temp.ca5_revision(), pg_temp.ca5_vector(2))$$,
  '%embedding_inmutable%', 'una huella distinta no reemplaza el checkpoint');
select is((select count(*)::int from antifraude.evidencia_embeddings
  where evidencia_id = '37000000-0000-4000-8000-000000002001' and modelo_id = pg_temp.ca5_modelo()), 1,
  'el conflicto conserva una sola fila histórica');
select is((select count(*)::int from antifraude.obtener_embedding_ca5(
  '37000000-0000-4000-8000-000000002001', pg_temp.ca5_modelo(), pg_temp.ca5_perfil(), pg_temp.ca5_revision())), 1,
  'obtener_embedding_ca5 lee el checkpoint por el RPC CA5');
select throws_like($$select * from antifraude.fijar_embedding_ca5(
  '37000000-0000-4000-8000-000000002012', pg_temp.ca5_modelo(), pg_temp.ca5_perfil(), pg_temp.ca5_revision(), pg_temp.ca5_vector(1))$$,
  '%evidencia_original_inexistente%', 'fijar rechaza derivadas');
select throws_like($$select * from antifraude.obtener_embedding_ca5(
  '37000000-0000-4000-8000-000000002012', pg_temp.ca5_modelo(), pg_temp.ca5_perfil(), pg_temp.ca5_revision())$$,
  '%evidencia_original_inexistente%', 'obtener comparte la guarda de original/no derivada');
select throws_like($$select * from antifraude.fijar_embedding_ca5(
  '37000000-0000-4000-8000-000000002014', pg_temp.ca5_modelo(), pg_temp.ca5_perfil(), pg_temp.ca5_revision(), pg_temp.ca5_vector(1))$$,
  '%embedding_evidencia_preactivacion%', 'fijar rechaza evidencia preactivación');
select throws_like($$select * from antifraude.obtener_embedding_ca5(
  '37000000-0000-4000-8000-000000002014', pg_temp.ca5_modelo(), pg_temp.ca5_perfil(), pg_temp.ca5_revision())$$,
  '%embedding_evidencia_preactivacion%', 'obtener rechaza checkpoint preactivación');
select throws_like($$select * from antifraude.fijar_embedding_ca5(
  '37000000-0000-4000-8000-000000002001', pg_temp.ca5_modelo(), pg_temp.ca5_perfil(), 'revision-movil', pg_temp.ca5_vector(1))$$,
  '%embedding_modelo_perfil_invalido%', 'la revisión móvil no satisface modelo/perfil');
select throws_like($$select * from antifraude.obtener_embedding_ca5(
  '37000000-0000-4000-8000-000000002001', gen_random_uuid(), pg_temp.ca5_perfil(), pg_temp.ca5_revision())$$,
  '%embedding_modelo_perfil_invalido%', 'un modelo no enlazado al perfil se rechaza');
select throws_like($$select * from antifraude.obtener_embedding_ca5(
  '37000000-0000-4000-8000-000000002001', pg_temp.ca5_modelo(), gen_random_uuid(), pg_temp.ca5_revision())$$,
  '%embedding_modelo_perfil_invalido%', 'un perfil inexistente se rechaza');

select (antifraude.fijar_embedding_ca5(
  x.evidencia_id, pg_temp.ca5_modelo(), pg_temp.ca5_perfil(), pg_temp.ca5_revision(), pg_temp.ca5_vector(1))).estado
  from (values
    ('37000000-0000-4000-8000-000000002002'::uuid),
    ('37000000-0000-4000-8000-000000002003'::uuid),
    ('37000000-0000-4000-8000-000000002004'::uuid),
    ('37000000-0000-4000-8000-000000002005'::uuid),
    ('37000000-0000-4000-8000-000000002006'::uuid),
    ('37000000-0000-4000-8000-000000002007'::uuid),
    ('37000000-0000-4000-8000-000000002008'::uuid),
    ('37000000-0000-4000-8000-000000002009'::uuid),
    ('37000000-0000-4000-8000-000000002010'::uuid),
    ('37000000-0000-4000-8000-000000002011'::uuid),
    ('37000000-0000-4000-8000-000000002013'::uuid),
    ('37000000-0000-4000-8000-000000002016'::uuid),
    ('37000000-0000-4000-8000-000000002017'::uuid),
    ('37000000-0000-4000-8000-000000002018'::uuid)
  ) as x(evidencia_id);
select ok((select count(*) = 16 from antifraude.evidencia_embeddings
            where evidencia_id::text like '37000000-0000-4000-8000-000000002%'),
  'los checkpoints de fixtures se escriben mediante el RPC CA5');
reset role;

-- ── RPC real de búsqueda: ownership, origen, activación, filas posteriores y hard cap ──
set local role qtpillo_worker;
select throws_like($$select * from antifraude.buscar_near_duplicates_ca5(
  '37000000-0000-4000-8000-000000002001', pg_temp.ca5_modelo(), pg_temp.ca5_perfil(), pg_temp.ca5_revision(), 0)$$,
  '%near_duplicates_limite_invalido%', 'el límite cero se rechaza');
select throws_like($$select * from antifraude.buscar_near_duplicates_ca5(
  '37000000-0000-4000-8000-000000002001', pg_temp.ca5_modelo(), pg_temp.ca5_perfil(), pg_temp.ca5_revision(), 6)$$,
  '%near_duplicates_limite_invalido%', 'el límite sobre cinco se rechaza');
select is((select count(*)::int from antifraude.buscar_near_duplicates_ca5(
  '37000000-0000-4000-8000-000000002001', pg_temp.ca5_modelo(), pg_temp.ca5_perfil(), pg_temp.ca5_revision(), 5)), 5,
  'la búsqueda aplica hard cap 5 aunque existan seis candidatos autorizados');
select is((select array_agg(evidencia_similar_id order by creado_en desc, evidencia_similar_id)
  from antifraude.buscar_near_duplicates_ca5(
    '37000000-0000-4000-8000-000000002001', pg_temp.ca5_modelo(), pg_temp.ca5_perfil(), pg_temp.ca5_revision(), 5)),
  array['37000000-0000-4000-8000-000000002002'::uuid,
        '37000000-0000-4000-8000-000000002003'::uuid,
        '37000000-0000-4000-8000-000000002004'::uuid,
        '37000000-0000-4000-8000-000000002005'::uuid,
        '37000000-0000-4000-8000-000000002006'::uuid],
  'el orden de fecha descendente y UUID ascendente es determinista');
select ok(not exists (select 1 from antifraude.buscar_near_duplicates_ca5(
  '37000000-0000-4000-8000-000000002001', pg_temp.ca5_modelo(), pg_temp.ca5_perfil(), pg_temp.ca5_revision(), 5)
  where evidencia_similar_id in ('37000000-0000-4000-8000-000000002001'::uuid,
                                 '37000000-0000-4000-8000-000000002011'::uuid)),
  'excluye el propio reporte y la fila posterior');
select ok(not exists (select 1 from antifraude.buscar_near_duplicates_ca5(
  '37000000-0000-4000-8000-000000002001', pg_temp.ca5_modelo(), pg_temp.ca5_perfil(), pg_temp.ca5_revision(), 5)
  where evidencia_similar_id in ('37000000-0000-4000-8000-000000002008'::uuid,
                                 '37000000-0000-4000-8000-000000002009'::uuid,
                                 '37000000-0000-4000-8000-000000002010'::uuid)),
  'aísla autor directo, cliente empresarial y cliente distinto');
select is((select count(*)::int from antifraude.buscar_near_duplicates_ca5(
  '37000000-0000-4000-8000-000000002016', pg_temp.ca5_modelo(), pg_temp.ca5_perfil(), pg_temp.ca5_revision(), 5)
  where evidencia_similar_id = '37000000-0000-4000-8000-000000002017'), 1,
  'dos reportes empresariales del mismo cliente sí pueden compararse');
select ok(not exists (select 1 from antifraude.buscar_near_duplicates_ca5(
  '37000000-0000-4000-8000-000000002016', pg_temp.ca5_modelo(), pg_temp.ca5_perfil(), pg_temp.ca5_revision(), 5)
  where evidencia_similar_id = '37000000-0000-4000-8000-000000002018'),
  'dos clientes empresariales distintos quedan aislados');
select ok(not exists (select 1 from antifraude.buscar_near_duplicates_ca5(
  '37000000-0000-4000-8000-000000002001', pg_temp.ca5_modelo(), pg_temp.ca5_perfil(), pg_temp.ca5_revision(), 5)
  where evidencia_similar_id in ('37000000-0000-4000-8000-000000002012'::uuid,
                                 '37000000-0000-4000-8000-000000002014'::uuid)),
  'excluye derivadas y preactivación aunque tengan checkpoint');
reset role;

-- ── Cierre determinístico sin reencolar ni consumir intentos ──────────────────
insert into public.reportes
  (id, autor_id, creado_en, ubicacion, aviso_legal_id, consentimiento_hash)
select '37000000-0000-4000-8000-000000001099', '37000000-0000-4000-8000-000000000001', now(),
       extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
       a.id, a.sha256
  from public.avisos_legales a where a.vigente_hasta is null limit 1;
update public.reportes set estado = 'en_analisis'
 where id = '37000000-0000-4000-8000-000000001099';
insert into public.analisis
  (id, reporte_id, perfil_ejecucion_id, estado, intento, max_intentos, disponible_en)
values
  ('37000000-0000-4000-8000-000000001199', '37000000-0000-4000-8000-000000001099',
   pg_temp.ca5_perfil(), 'en_proceso', 1, 3, now() + interval '1 hour');
set local role qtpillo_worker;
select lives_ok($$select public.marcar_analisis_incompleto_definitivo(
  '37000000-0000-4000-8000-000000001199', 'embedding_revision_invalida', 'fallo determinístico')$$,
  'el cierre definitivo acepta códigos saneados');
reset role;
select ok((select estado = 'incompleto' and intento = 1 and finalizado_en is not null
             and disponible_en > now() + interval '50 minutes'
            from public.analisis where id = '37000000-0000-4000-8000-000000001199'),
  'el cierre definitivo no reencola ni incrementa intentos');
select is((select estado::text from public.reportes
  where id = '37000000-0000-4000-8000-000000001099'), 'error_analisis',
  'el cierre definitivo mueve el reporte a error_analisis');

-- ── ACL: ningún rol interactivo accede a vectores o RPCs CA5 ──────────────────
-- fijar_embedding_ca5 recibe extensions.vector(768): se resuelve por OID para que la
-- firma no dependa de cómo el entorno represente el tipo.
create or replace function pg_temp.ca5_fijar_oid() returns oid
language sql stable as $$
  select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'antifraude' and p.proname = 'fijar_embedding_ca5'
$$;
select ok(not has_function_privilege('public', pg_temp.ca5_fijar_oid(), 'EXECUTE'),
  'public no puede fijar embeddings CA5');
select ok(not has_function_privilege('anon',
  'antifraude.obtener_embedding_ca5(uuid,uuid,uuid,text)', 'EXECUTE'),
  'anon no puede leer embeddings CA5');
select ok(not has_function_privilege('authenticated',
  'antifraude.buscar_near_duplicates_ca5(uuid,uuid,uuid,text,integer)', 'EXECUTE'),
  'authenticated no puede consultar near-duplicates CA5');
select ok(not has_function_privilege('service_role',
  'public.marcar_analisis_incompleto_definitivo(uuid,text,text,text,integer)', 'EXECUTE'),
  'service_role no puede cerrar fallos determinísticos');
select ok(not has_function_privilege('public',
  'antifraude._ca5_validar_contexto(uuid,uuid,uuid,text)', 'EXECUTE'),
  'la guardia SQL común no es una superficie pública');
select ok(has_function_privilege('qtpillo_worker', pg_temp.ca5_fijar_oid(), 'EXECUTE')
  and has_function_privilege('qtpillo_worker',
  'antifraude.obtener_embedding_ca5(uuid,uuid,uuid,text)', 'EXECUTE')
  and has_function_privilege('qtpillo_worker',
  'antifraude.buscar_near_duplicates_ca5(uuid,uuid,uuid,text,integer)', 'EXECUTE'),
  'qtpillo_worker conserva las tres capacidades CA5');

select * from finish();
rollback;
