-- =============================================================================
-- QTPillo · lote 05 · identidad de aplicación
-- Fuente: docs/arquitectura/modelo-datos.md
-- Depende de: 20260908000200_02_enums.sql, 20260908000300_03_roles_helpers.sql
-- Idempotente: sí
-- =============================================================================

create table if not exists public.perfiles (
  id             uuid primary key references auth.users(id) on delete cascade,
  rol            public.rol_usuario not null default 'ciudadano',
  alias          text,
  activo         boolean not null default true,
  anonimizado_en timestamptz,
  creado_en      timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  constraint perfiles_alias_largo check (alias is null or length(alias) <= 40)
);

create index if not exists perfiles_rol_idx on public.perfiles (rol);

comment on table public.perfiles is
  'QTPillo: identidad de aplicación 1:1 con auth.users y ÚNICO lugar del modelo '
  'donde vive el rol (el rol en tabla, no en los claims del JWT, para que un token no '
  'pueda auto-otorgarse validador). La fila NUNCA se borra por retención: la política '
  'pii_perfil anula el alias y sella anonimizado_en.';
comment on column public.perfiles.alias is
  'Apodo de hasta 40 caracteres. NO es el nombre legal: es la materialización de la '
  'minimización de datos y de que nada sea obligatorio al registrarse.';

-- -----------------------------------------------------------------------------
-- Alta automática del perfil (incluida la sesión anónima de la PWA)
-- -----------------------------------------------------------------------------
create or replace function public.auth_users_crear_perfil()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.perfiles (id, rol)
  values (new.id, 'ciudadano')
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists trg_auth_users_perfil on auth.users;
create trigger trg_auth_users_perfil
  after insert on auth.users
  for each row execute function public.auth_users_crear_perfil();

comment on function public.auth_users_crear_perfil() is
  'QTPillo: crea el perfil con rol ciudadano en el alta de Auth. La aplicación '
  'nunca inserta en perfiles: no hay política INSERT para ningún rol.';

-- -----------------------------------------------------------------------------
-- Nadie se auto-promueve: solo un administrador cambia el rol
-- -----------------------------------------------------------------------------
create or replace function public.perfiles_rol_guardia()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.rol is distinct from old.rol then
    -- La regla que importa es: NADIE CON SESIÓN se auto-promueve. Por eso la
    -- condición se ancla en auth.uid(): si hay JWT, el llamante debe ser administrador.
    -- Sin JWT no hay usuario de aplicación detrás — es el owner ejecutando SQL directo
    -- (una migración de datos, el seed local o una operación de plataforma), que ya está
    -- fuera de la RLS y queda trazado en el historial de migraciones. Anclarlo en
    -- pg_trigger_depth() bloquearía también al owner, y el propio seed no podría crear
    -- un validador de desarrollo.
    if (select auth.uid()) is not null
       and coalesce(public.app_rol(), 'ciudadano') <> 'administrador' then
      raise exception 'rol_no_autorizado: solo un administrador puede cambiar perfiles.rol';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_perfiles_rol on public.perfiles;
create trigger trg_perfiles_rol
  before update on public.perfiles
  for each row execute function public.perfiles_rol_guardia();

drop trigger if exists trg_perfiles_actualizado on public.perfiles;
create trigger trg_perfiles_actualizado
  before update on public.perfiles
  for each row execute function public.set_actualizado_en();
