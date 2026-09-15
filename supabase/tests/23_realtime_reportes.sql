-- =============================================================================
-- QTPillo · test 23 · Realtime sobre reportes
-- Cubre: la publicación supabase_realtime existe, publica INSERT y UPDATE y
-- contiene public.reportes una sola vez; la identidad de réplica sigue siendo la
-- PK; el bloque idempotente del lote 34 puede repetirse dos veces sin error y
-- sin duplicar la tabla; la RLS de reportes sigue filtrando al suscriptor
-- (el ciudadano B no ve el reporte de A; A sí lo ve). Valida lote 34.
-- =============================================================================
begin;
select plan(11);

-- 1. Publicación y tabla --------------------------------------------------------
select ok(exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime'),
  'la publicacion supabase_realtime existe');

select ok(exists (
    select 1 from pg_catalog.pg_publication
     where pubname = 'supabase_realtime' and pubinsert and pubupdate),
  'supabase_realtime publica INSERT y UPDATE');

select is(
  (select count(*)::int from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'reportes'),
  1, 'public.reportes esta en supabase_realtime exactamente una vez');

select is(
  (select relreplident::text from pg_catalog.pg_class where oid = 'public.reportes'::regclass),
  'd', 'reportes conserva la identidad de replica por clave primaria');

-- 2. Idempotencia del lote 34 ---------------------------------------------------
-- Mismo bloque que la migracion: repetirlo no falla ni duplica la tabla.
create or replace function pg_temp.lote_34() returns void language plpgsql as $f$
begin
  if not exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if exists (select 1 from pg_catalog.pg_publication
              where pubname = 'supabase_realtime' and puballtables) then
    return;
  end if;
  if not exists (select 1 from pg_catalog.pg_publication_tables
                  where pubname = 'supabase_realtime'
                    and schemaname = 'public' and tablename = 'reportes') then
    alter publication supabase_realtime add table public.reportes;
  end if;
end
$f$;

select lives_ok('select pg_temp.lote_34()', 'el lote 34 se reaplica sin error (1a vez)');
select lives_ok('select pg_temp.lote_34()', 'el lote 34 se reaplica sin error (2a vez)');
select is(
  (select count(*)::int from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'reportes'),
  1, 'tras reaplicar, public.reportes sigue una sola vez en la publicacion');

-- 3. La RLS que Realtime aplica al suscriptor sigue filtrando --------------------
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','23000000-0000-4000-8000-000000000001','authenticated','authenticated','a@t23.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','23000000-0000-4000-8000-000000000002','authenticated','authenticated','b@t23.test',now(),now())
on conflict (id) do nothing;

insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('23000000-0000-4000-8000-0000000000aa', '23000000-0000-4000-8000-000000000001',
  extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
  (select id from public.avisos_legales where vigente_hasta is null),
  (select sha256 from public.avisos_legales where vigente_hasta is null));

select ok(exists (select 1 from pg_catalog.pg_policies
  where schemaname = 'public' and tablename = 'reportes' and policyname = 'reportes_select_propio'),
  'reportes_select_propio sigue definida');

set local role authenticated;
set local request.jwt.claims to '{"sub":"23000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.reportes where id = '23000000-0000-4000-8000-0000000000aa'),
  1, 'el ciudadano A ve su propio reporte');
reset role; set local request.jwt.claims to '';

set local role authenticated;
set local request.jwt.claims to '{"sub":"23000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.reportes where id = '23000000-0000-4000-8000-0000000000aa'),
  0, 'el ciudadano B no ve el reporte de A');
select is((select count(*)::int from public.reportes where autor_id = '23000000-0000-4000-8000-000000000001'),
  0, 'el filtro autor_id=eq.<uid de A> tampoco expone nada a B');
reset role; set local request.jwt.claims to '';

select * from finish();
rollback;
