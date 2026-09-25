-- =============================================================================
-- QTPillo · arnés local · stubs de la plataforma Supabase y de las extensiones
-- que no existen en un PostgreSQL 17 «de fábrica».
-- =============================================================================
-- Este archivo NO es una migración y NUNCA se aplica a un proyecto Supabase.
-- Emula lo justo para que las migraciones de supabase/migrations/ se apliquen en
-- orden, los triggers y la RLS se ejecuten y las pruebas pgTAP corran. Lo que emula
-- y lo que NO cubre está en infra/pg-harness/README.md.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Roles de Supabase
-- -----------------------------------------------------------------------------
do $$
declare r text;
begin
  foreach r in array array['anon','authenticated','service_role'] loop
    if not exists (select 1 from pg_roles where rolname = r) then
      execute format('create role %I nologin', r);
    end if;
  end loop;
end
$$;

-- -----------------------------------------------------------------------------
-- 1. Esquema extensions: pgcrypto REAL + stubs de PostGIS, pgvector y pg_jsonschema
-- -----------------------------------------------------------------------------
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
-- Supabase concede USAGE sobre `extensions` a los roles de cliente (initial-schema de la
-- imagen supabase/postgres). Sin esto, toda funcion SECURITY INVOKER que nombre
-- extensions.* (crear_reporte) falla con «permiso denegado al esquema extensions».
grant usage on schema extensions to anon, authenticated, service_role;

-- pg_jsonschema: el stub ACEPTA cualquier JSON. Los CHECK de esquema no se verifican.
create or replace function extensions.json_matches_schema(schema json, instance json)
returns boolean language sql immutable as $$ select true $$;
create or replace function extensions.jsonb_matches_schema(schema json, instance jsonb)
returns boolean language sql immutable as $$ select true $$;

-- PostGIS: un punto se representa como texto 'lon lat'. adapt.sed sustituye los tipos.
create or replace function extensions.st_makepoint(lon double precision, lat double precision)
returns text language sql immutable as $$ select lon::text || ' ' || lat::text $$;
create or replace function extensions.st_setsrid(g text, srid integer)
returns text language sql immutable as $$ select g $$;
create or replace function extensions.st_x(g text)
returns double precision language sql immutable as $$ select split_part(g, ' ', 1)::double precision $$;
create or replace function extensions.st_y(g text)
returns double precision language sql immutable as $$ select split_part(g, ' ', 2)::double precision $$;
-- El geofence devuelve TRUE para cualquier polígono no nulo: toda ciudad activa con
-- límite «contiene» cualquier punto. Suficiente para ejercitar la asignación.
create or replace function extensions.st_contains(a text, b text)
returns boolean language sql immutable as $$ select a is not null $$;
create or replace function extensions.st_dwithin(a text, b text, d double precision)
returns boolean language sql immutable as $$ select false $$;
create or replace function extensions.st_geomfromtext(t text, srid integer default 4326)
returns text language sql immutable as $$ select t $$;
create or replace function extensions.st_multi(t text)
returns text language sql immutable as $$ select t $$;
create or replace function extensions.st_makeenvelope(
  xmin double precision, ymin double precision, xmax double precision, ymax double precision, srid integer default 4326)
returns text language sql immutable as $$
  select format('BOX(%s %s,%s %s)', xmin, ymin, xmax, ymax)
$$;

-- pgvector: el vector se guarda como texto y la distancia coseno es 1 (nada se parece).
create or replace function extensions.harness_cosine(a text, b text)
returns double precision language sql immutable as $$ select 1.0::double precision $$;
do $$
begin
  if not exists (
    select 1 from pg_operator o join pg_namespace n on n.oid = o.oprnamespace
     where n.nspname = 'extensions' and o.oprname = '<=>') then
    create operator extensions.<=> (leftarg = text, rightarg = text, function = extensions.harness_cosine);
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 2. Esquema auth (GoTrue)
-- -----------------------------------------------------------------------------
create schema if not exists auth;
create table if not exists auth.users (
  instance_id        uuid,
  id                 uuid primary key,
  aud                text,
  role               text,
  email              text,
  encrypted_password text,
  email_confirmed_at timestamptz,
  is_anonymous       boolean not null default false,
  raw_app_meta_data  jsonb,
  raw_user_meta_data jsonb,
  confirmation_token     text,
  recovery_token         text,
  email_change_token_new text,
  email_change           text,
  created_at         timestamptz default now(),
  updated_at         timestamptz default now()
);

create or replace function auth.jwt()
returns jsonb language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim', true), ''),
    nullif(current_setting('request.jwt.claims', true), ''))::jsonb
$$;
create or replace function auth.uid()
returns uuid language sql stable as $$
  select nullif(coalesce(
    current_setting('request.jwt.claim.sub', true),
    (auth.jwt() ->> 'sub')), '')::uuid
$$;
create or replace function auth.role()
returns text language sql stable as $$ select auth.jwt() ->> 'role' $$;

grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid(), auth.jwt(), auth.role() to anon, authenticated, service_role;
grant select on auth.users to anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Esquema storage
-- -----------------------------------------------------------------------------
create schema if not exists storage;
create table if not exists storage.buckets (
  id                 text primary key,
  name               text not null unique,
  public             boolean default false,
  file_size_limit    bigint,
  allowed_mime_types text[],
  created_at         timestamptz default now()
);
create table if not exists storage.objects (
  id         uuid primary key default gen_random_uuid(),
  bucket_id  text references storage.buckets(id),
  name       text,
  owner      uuid,
  created_at timestamptz default now(),
  metadata   jsonb
);
create or replace function storage.foldername(name text)
returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1 : array_length(string_to_array(name, '/'), 1) - 1]
$$;
-- Supabase entrega storage.objects con RLS habilitada: las politicas del lote 15 solo
-- significan algo si la tabla la aplica.
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated, service_role;
grant select on storage.buckets, storage.objects to anon, authenticated, service_role;
grant execute on function storage.foldername(text) to anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 4. Esquema cron (pg_cron)
-- -----------------------------------------------------------------------------
create schema if not exists cron;
create table if not exists cron.job (
  jobid    bigint generated always as identity primary key,
  jobname  text unique,
  schedule text,
  command  text,
  active   boolean default true
);
create or replace function cron.schedule(job_name text, schedule text, command text)
returns bigint language plpgsql as $$
declare v bigint;
begin
  insert into cron.job (jobname, schedule, command) values (job_name, schedule, command)
  on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
  returning jobid into v;
  return v;
end $$;
create or replace function cron.unschedule(job_name text)
returns boolean language plpgsql as $$
begin
  delete from cron.job where jobname = job_name;
  return found;
end $$;

-- -----------------------------------------------------------------------------
-- 5. Esquema net (pg_net)
-- -----------------------------------------------------------------------------
create schema if not exists net;
create table if not exists net._http_response (
  id          bigint primary key,
  status_code integer,
  content     text,
  created     timestamptz default now()
);
create sequence if not exists net.harness_req_seq;
create or replace function net.http_delete(
  url text, params jsonb default '{}'::jsonb, headers jsonb default '{}'::jsonb,
  timeout_milliseconds integer default 5000)
returns bigint language plpgsql as $$
declare v bigint := nextval('net.harness_req_seq');
begin
  -- Se registra como 200 para que reconciliar_retencion() cierre el ciclo.
  insert into net._http_response (id, status_code) values (v, 200);
  return v;
end $$;

-- -----------------------------------------------------------------------------
-- 6. Esquema vault (supabase_vault)
-- -----------------------------------------------------------------------------
create schema if not exists vault;
create table if not exists vault.decrypted_secrets (
  id               uuid primary key default gen_random_uuid(),
  name             text unique,
  decrypted_secret text,
  created_at       timestamptz default now()
);
create or replace function vault.create_secret(new_secret text, new_name text default null)
returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into vault.decrypted_secrets (name, decrypted_secret) values (new_name, new_secret)
  on conflict (name) do update set decrypted_secret = excluded.decrypted_secret
  returning id into v;
  return v;
end $$;
insert into vault.decrypted_secrets (name, decrypted_secret)
values ('supabase_url', 'http://harness.local'), ('service_role_key', 'harness')
on conflict (name) do nothing;
