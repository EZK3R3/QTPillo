-- =============================================================================
-- QTPillo · lote 01 · rol del worker, secuencia y helpers transversales
-- Fuente: docs/arquitectura/modelo-datos.md §5.16 a §5.20, §5.25
-- Depende de: 20260904000100_extensiones.sql (pgcrypto, supabase_vault)
-- Idempotente: sí
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Rol del worker de inferencia
-- -----------------------------------------------------------------------------
-- LOGIN, SIN bypassrls: el worker tiene políticas RLS explícitas (P7 deny-by-default).
-- La contraseña es un marcador; se rota en P5 y se guarda en el gestor del equipo.
do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'qtpillo_worker') then
    create role qtpillo_worker login password 'cambiar_en_p5' nobypassrls;
  else
    alter role qtpillo_worker login nobypassrls;
  end if;
end
$$;

grant usage on schema public to qtpillo_worker;

comment on role qtpillo_worker is
  'QTPillo: rol del servicio de inferencia (services/worker). NUNCA bypassrls: '
  'su acceso se define por políticas explícitas en la matriz de modelo-datos.md §7.2.';

-- -----------------------------------------------------------------------------
-- 2. Secuencia del número de expediente (§5.13)
-- -----------------------------------------------------------------------------
-- Global y sin reinicio anual: el año del número QTP-YYYY-NNNNNN es informativo,
-- la unicidad la garantiza el contador.
create sequence if not exists public.numero_expediente_seq as bigint start with 1 increment by 1;

-- -----------------------------------------------------------------------------
-- 3. Trigger genérico: actualizado_en (§5.16)
-- -----------------------------------------------------------------------------
create or replace function public.set_actualizado_en()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- now() = hora de inicio de la transacción, a diferencia de custodia_eventos,
  -- que usa clock_timestamp() para poder ordenar dentro de una misma transacción.
  new.actualizado_en := now();
  return new;
end;
$$;

comment on function public.set_actualizado_en() is
  'QTPillo §5.16: fija actualizado_en = now() e ignora lo que envíe el cliente.';

-- -----------------------------------------------------------------------------
-- 4. Trigger genérico: abortar cualquier mutación (§5.17)
-- -----------------------------------------------------------------------------
create or replace function public.abortar_mutacion()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  raise exception 'mutacion_prohibida: la tabla %.% es append-only',
    tg_table_schema, tg_table_name
    using errcode = 'raise_exception';
end;
$$;

comment on function public.abortar_mutacion() is
  'QTPillo §5.17: aborta UPDATE/DELETE en tablas append-only. Duplica en el motor '
  'la garantía que ya dan los REVOKE, para cubrir privilegios heredados.';

-- -----------------------------------------------------------------------------
-- 5. Helper de rol (§5.18) — decisión D9: el rol vive en una tabla, no en el JWT
-- -----------------------------------------------------------------------------
-- SECURITY DEFINER porque necesita leer public.perfiles sin quedar atrapada en
-- la RLS de esa misma tabla. Las políticas la invocan SIEMPRE como (select app_rol())
-- para que PostgreSQL la evalúe como InitPlan: una lectura por sentencia, no por fila.
-- INC-53: va en PL/pgSQL y NO en SQL. Una función `language sql` resuelve sus
-- referencias EN TIEMPO DE CREACIÓN, y public.perfiles todavía no existe en este lote
-- (se crea en el lote 03). PL/pgSQL las resuelve en ejecución, que es lo que permite
-- mantener el helper aquí, donde lo necesitan todas las políticas. La optimización que
-- importa no se pierde: viene del envoltorio `(select app_rol())` de las políticas, que
-- PostgreSQL evalúa como InitPlan una vez por sentencia, no del inlining de SQL.
create or replace function public.app_rol()
returns public.rol_usuario
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rol public.rol_usuario;
begin
  select p.rol into v_rol from public.perfiles p where p.id = (select auth.uid());
  return v_rol;
end;
$$;

comment on function public.app_rol() is
  'QTPillo §5.18: rol efectivo del llamante. NULL = sin sesión o sin perfil, y las '
  'políticas deben tratarlo como denegación. Invocar siempre como (select app_rol()).';

-- -----------------------------------------------------------------------------
-- 6. Helper de validación (§5.19)
-- -----------------------------------------------------------------------------
create or replace function public.app_es_validador()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.app_rol() in ('validador', 'administrador'), false);
$$;

comment on function public.app_es_validador() is
  'QTPillo §5.19: administrador es superconjunto de validador. Devuelve false (no null) '
  'cuando no hay rol, para que las políticas sean deny-by-default sin coalesce.';

-- -----------------------------------------------------------------------------
-- 7. Helper de sesión anónima (§5.20)
-- -----------------------------------------------------------------------------
-- Distingue las dos clases de `authenticated` que Supabase mezcla: la sesión
-- anónima (L17, baja fricción) y la cuenta real. Resuelve además de forma
-- EXPLÍCITA el lint 0012 de Supabase.
-- INC-56: SECURITY DEFINER, no INVOKER. Solo lee un claim del JWT de la sesión —el
-- SECURITY DEFINER no cambia ese valor, porque auth.jwt() lee un GUC de sesión—, pero
-- evita que la función dependa de que el rol llamante tenga acceso al esquema `auth`.
-- Deja además los tres helpers con la misma seguridad, que es más fácil de auditar.
create or replace function public.app_es_anonimo()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false);
$$;

comment on function public.app_es_anonimo() is
  'QTPillo §5.20: true solo para sesiones anónimas de Supabase Auth. Si el claim no '
  'viene, asume cuenta real: Supabase solo lo emite para sesiones anónimas.';

-- -----------------------------------------------------------------------------
-- 8. Lectura de secretos de Vault (§5.25)
-- -----------------------------------------------------------------------------
-- Existe para que NINGÚN archivo de migración contenga una credencial: las
-- migraciones referencian el nombre del secreto, jamás su valor.
create or replace function public.vault_secreto(p_nombre text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select s.decrypted_secret from vault.decrypted_secrets s where s.name = p_nombre;
$$;

comment on function public.vault_secreto(text) is
  'QTPillo §5.25: valor descifrado de un secreto de Vault (service_role_key, supabase_url). '
  'EXECUTE solo para postgres.';

-- -----------------------------------------------------------------------------
-- 9. Cierre de privilegios por defecto sobre las funciones de este lote
-- -----------------------------------------------------------------------------
revoke execute on function public.app_rol()          from public;
revoke execute on function public.app_es_validador() from public;
revoke execute on function public.app_es_anonimo()   from public;
revoke execute on function public.vault_secreto(text) from public;
revoke execute on function public.set_actualizado_en() from public;
revoke execute on function public.abortar_mutacion()   from public;

grant execute on function public.app_rol()          to authenticated, qtpillo_worker;
grant execute on function public.app_es_validador() to authenticated, qtpillo_worker;
grant execute on function public.app_es_anonimo()   to authenticated, qtpillo_worker;
-- vault_secreto: SOLO postgres (owner). No se concede a nadie más.
