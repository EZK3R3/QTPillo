-- =============================================================================
-- QTPillo · lote 95 · OAuth 2.1 remoto de OpenCode: grants, tokens y confirmaciones
-- Fuente: CA-decision-externa-mcp (plan #6666) · docs/arquitectura/integracion.md
-- Depende de: 03 (qtpillo_api, app_es_validador/anónimo), 05 (perfiles, auth.users),
--             12 (clientes_integracion), 11 (decisiones), 10 (custodia_eventos, auditoria_log),
--             86 (invariantes del canal MCP que NO se modifican)
-- Idempotente: sí (create table if not exists; create or replace conserva firmas;
--              revoke/grant repetibles; la comprobación final describe el estado)
-- =============================================================================
-- Qué garantiza:
--   1. El broker OAuth de OpenCode guarda SOLO hashes SHA-256 y metadatos: nunca el
--      JWT de Supabase, la api key del cliente ni el motivo de una decisión. Las cinco
--      tablas son privadas al broker (RLS deny-by-default, sin grants a sesiones).
--   2. Cada puerta SECURITY DEFINER con search_path='' y ACL exclusiva de qtpillo_api:
--      registrar cliente (DCR), leer cliente, crear/aprobar/cancelar la transacción de
--      autorización, canjear el código (uso único), resolver/rotar/revocar tokens y
--      crear/confirmar/cancelar/listar/consumir confirmaciones de decisión.
--   3. Consumo atómico: un código usado no vuelve a canjearse, un refresh rotado no
--      vuelve a funcionar, un grant revocado no resuelve tokens y una confirmación
--      confirmada se aplica una sola vez. La rotación del refresh NUNCA extiende el
--      vencimiento absoluto del grant.
--   4. Una confirmación liga uid OAuth + cliente de integración + expediente + acción +
--      SHA-256 del cuerpo canónico. No escribe `decisiones` ni custodia: solo autoriza
--      que el reintento exacto invoque el caso de uso. Una confirmación aplicada habilita
--      la idempotencia existente; cualquier variación vuelve a pedir confirmación.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Tablas privadas al broker
-- -----------------------------------------------------------------------------
create table if not exists public.mcp_oauth_clientes (
  client_id        text primary key,
  nombre           text,
  redirect_uris    text[] not null,
  creado_en        timestamptz not null default now(),
  ultima_autz_en   timestamptz,
  constraint mcp_oauth_clientes_id_largo   check (length(client_id) between 20 and 200),
  constraint mcp_oauth_clientes_redirects  check (cardinality(redirect_uris) between 1 and 10),
  constraint mcp_oauth_clientes_nombre     check (nombre is null or length(nombre) <= 120)
);

comment on table public.mcp_oauth_clientes is
  'QTPillo: clientes OAuth registrados dinámicamente (DCR) por OpenCode. Sin client secret. '
  'Solo el broker (security definer) la toca; ninguna sesión tiene privilegio.';

create table if not exists public.mcp_oauth_grants (
  id             uuid primary key default gen_random_uuid(),
  client_id      text not null references public.mcp_oauth_clientes(client_id) on delete cascade,
  uid            uuid not null references auth.users(id) on delete cascade,
  refresh_hash   text not null unique,
  creado_en      timestamptz not null default now(),
  expira_en      timestamptz not null,
  ultimo_refresh_en timestamptz,
  revocado_en    timestamptz,
  constraint mcp_oauth_grants_refresh_hex check (refresh_hash ~ '^[0-9a-f]{64}$')
);

comment on table public.mcp_oauth_grants is
  'QTPillo: conexión OAuth de una cuenta QTPillo con OpenCode. Guarda el hash del refresh '
  'vigente y el vencimiento ABSOLUTO de la sesión (8 h por defecto). Rotar el refresh no lo extiende.';

create index if not exists mcp_oauth_grants_uid_idx on public.mcp_oauth_grants (uid);

create table if not exists public.mcp_oauth_codigos (
  id                uuid primary key default gen_random_uuid(),
  transaccion_hash  text not null unique,
  codigo_hash       text unique,
  client_id         text not null references public.mcp_oauth_clientes(client_id) on delete cascade,
  redirect_uri      text not null,
  state             text not null,
  code_challenge    text not null,
  code_challenge_metodo text not null default 'S256',
  uid               uuid references auth.users(id) on delete cascade,
  estado            text not null default 'pendiente',
  creado_en         timestamptz not null default now(),
  aprobada_en       timestamptz,
  usado_en          timestamptz,
  expira_en         timestamptz not null,
  constraint mcp_oauth_codigos_estado   check (estado in ('pendiente','aprobada','usada','cancelada')),
  constraint mcp_oauth_codigos_metodo   check (code_challenge_metodo = 'S256'),
  constraint mcp_oauth_codigos_state    check (length(state) between 1 and 200),
  constraint mcp_oauth_codigos_tx_hex   check (transaccion_hash ~ '^[0-9a-f]{64}$'),
  constraint mcp_oauth_codigos_codigo   check (codigo_hash is null or codigo_hash ~ '^[0-9a-f]{64}$'),
  constraint mcp_oauth_codigos_challenge check (length(code_challenge) between 43 and 128)
);

comment on table public.mcp_oauth_codigos is
  'QTPillo: transacción de autorización y su código de un solo uso (PKCE S256). La transacción '
  'se crea en /oauth/authorize y se aprueba desde la web; el código se canjea una sola vez en /oauth/token.';

create table if not exists public.mcp_oauth_tokens (
  id            uuid primary key default gen_random_uuid(),
  grant_id      uuid not null references public.mcp_oauth_grants(id) on delete cascade,
  access_hash   text not null unique,
  creado_en     timestamptz not null default now(),
  expira_en     timestamptz not null,
  revocado_en   timestamptz,
  constraint mcp_oauth_tokens_access_hex check (access_hash ~ '^[0-9a-f]{64}$')
);

comment on table public.mcp_oauth_tokens is
  'QTPillo: access tokens opacos (qto_) del broker OAuth. Solo el hash SHA-256 y su vencimiento '
  '(5 min por defecto); nunca el token en claro.';

create index if not exists mcp_oauth_tokens_grant_idx on public.mcp_oauth_tokens (grant_id);

create table if not exists public.mcp_confirmaciones_decision (
  id                uuid primary key default gen_random_uuid(),
  uid               uuid not null references auth.users(id) on delete cascade,
  cliente_integracion_id uuid not null references public.clientes_integracion(id) on delete cascade,
  numero_expediente text not null,
  accion            text not null,
  cuerpo_hash       text not null,
  estado            text not null default 'pendiente',
  creado_en         timestamptz not null default now(),
  confirmada_en     timestamptz,
  aplicada_en       timestamptz,
  expira_en         timestamptz not null,
  constraint mcp_confirmaciones_accion   check (accion in ('aprobar','rechazar')),
  constraint mcp_confirmaciones_estado   check (estado in ('pendiente','confirmada','cancelada','aplicada')),
  constraint mcp_confirmaciones_numero   check (numero_expediente ~ '^QTP-[0-9]{4}-[0-9]{6}$'),
  constraint mcp_confirmaciones_hash_hex check (cuerpo_hash ~ '^[0-9a-f]{64}$')
);

comment on table public.mcp_confirmaciones_decision is
  'QTPillo: confirmación humana por operación del canal OpenCode. Liga uid OAuth + cliente de '
  'integración + expediente + acción + hash SHA-256 del cuerpo canónico. NO es una decisión.';

create index if not exists mcp_confirmaciones_uid_idx
  on public.mcp_confirmaciones_decision (uid, estado, creado_en desc);
create index if not exists mcp_confirmaciones_match_idx
  on public.mcp_confirmaciones_decision (uid, cliente_integracion_id, numero_expediente, accion, cuerpo_hash, creado_en desc);

-- -----------------------------------------------------------------------------
-- 2. RLS deny-by-default (sin políticas): solo el broker (owner) toca las tablas
-- -----------------------------------------------------------------------------
alter table public.mcp_oauth_clientes             enable row level security;
alter table public.mcp_oauth_grants               enable row level security;
alter table public.mcp_oauth_codigos              enable row level security;
alter table public.mcp_oauth_tokens               enable row level security;
alter table public.mcp_confirmaciones_decision    enable row level security;

revoke all on public.mcp_oauth_clientes          from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker;
revoke all on public.mcp_oauth_grants            from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker;
revoke all on public.mcp_oauth_codigos           from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker;
revoke all on public.mcp_oauth_tokens            from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker;
revoke all on public.mcp_confirmaciones_decision from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 3. Puertas del broker (SECURITY DEFINER, search_path='', ACL solo qtpillo_api)
-- -----------------------------------------------------------------------------
create or replace function public.mcp_oauth_registrar_cliente(
  p_client_id     text,
  p_nombre        text,
  p_redirect_uris text[])
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_in text;
begin
  if p_client_id is null or length(p_client_id) < 20 then
    raise exception using errcode = '22023', message = 'mcp_oauth_cliente_invalido';
  end if;
  if p_redirect_uris is null or cardinality(p_redirect_uris) = 0 then
    raise exception using errcode = '22023', message = 'mcp_oauth_redirect_invalido';
  end if;
  insert into public.mcp_oauth_clientes (client_id, nombre, redirect_uris)
  values (p_client_id, nullif(left(coalesce(p_nombre, ''), 120), ''), p_redirect_uris)
  on conflict (client_id) do nothing
  returning client_id into v_in;
  return v_in is not null;
end;
$$;

create or replace function public.mcp_oauth_cliente(p_client_id text)
returns table (client_id text, nombre text, redirect_uris text[])
language sql
stable
security definer
set search_path = ''
as $$
  select c.client_id, c.nombre, c.redirect_uris
    from public.mcp_oauth_clientes c
   where c.client_id = p_client_id;
$$;

create or replace function public.mcp_oauth_crear_transaccion(
  p_transaccion_hash text,
  p_client_id        text,
  p_redirect_uri     text,
  p_challenge        text,
  p_state            text,
  p_expira_en        timestamptz)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not exists (select 1 from public.mcp_oauth_clientes c where c.client_id = p_client_id) then
    raise exception using errcode = '22023', message = 'mcp_oauth_cliente_desconocido';
  end if;
  insert into public.mcp_oauth_codigos
    (transaccion_hash, client_id, redirect_uri, state, code_challenge, code_challenge_metodo, expira_en)
  values
    (p_transaccion_hash, p_client_id, p_redirect_uri, p_state, p_challenge, 'S256', p_expira_en)
  returning id into v_id;
  return v_id is not null;
end;
$$;

create or replace function public.mcp_oauth_transaccion(p_transaccion_hash text)
returns table (client_id text, redirect_uri text, state text, challenge text, metodo text, estado text, expira_en timestamptz, uid uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select c.client_id, c.redirect_uri, c.state, c.code_challenge, c.code_challenge_metodo,
         c.estado, c.expira_en, c.uid
    from public.mcp_oauth_codigos c
   where c.transaccion_hash = p_transaccion_hash;
$$;

create or replace function public.mcp_oauth_aprobar_transaccion(
  p_transaccion_hash text,
  p_codigo_hash      text,
  p_uid              uuid,
  p_expira_en        timestamptz)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  update public.mcp_oauth_codigos c
     set uid = p_uid,
         codigo_hash = p_codigo_hash,
         estado = 'aprobada',
         aprobada_en = now(),
         expira_en = p_expira_en
   where c.transaccion_hash = p_transaccion_hash
     and c.estado = 'pendiente'
     and c.expira_en > now()
   returning c.id into v_id;
  if v_id is null then
    return false;
  end if;
  update public.mcp_oauth_clientes c set ultima_autz_en = now() where c.client_id =
    (select client_id from public.mcp_oauth_codigos where id = v_id);
  return true;
end;
$$;

create or replace function public.mcp_oauth_cancelar_transaccion(p_transaccion_hash text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  update public.mcp_oauth_codigos c
     set estado = 'cancelada'
   where c.transaccion_hash = p_transaccion_hash
     and c.estado = 'pendiente'
   returning c.id into v_id;
  return v_id is not null;
end;
$$;

-- Verificación PKCE S256 en la base, dentro del mismo UPDATE atómico: el challenge es
-- base64url(sha256(verifier)) sin relleno. Un verifier distinto no consume el código.
create or replace function public.mcp_oauth_canjear_codigo(
  p_codigo_hash    text,
  p_client_id      text,
  p_redirect_uri   text,
  p_code_verifier  text,
  p_access_hash    text,
  p_access_expira  timestamptz,
  p_refresh_hash   text,
  p_grant_expira   timestamptz)
returns table (uid uuid, grant_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid   uuid;
  v_grant uuid;
begin
  update public.mcp_oauth_codigos c
     set estado = 'usada',
         usado_en = now()
   where c.codigo_hash = p_codigo_hash
     and c.estado = 'aprobada'
     and c.usado_en is null
     and c.expira_en > now()
     and c.client_id = p_client_id
     and c.redirect_uri = p_redirect_uri
     and c.code_challenge = rtrim(replace(replace(encode(
           extensions.digest(convert_to(p_code_verifier, 'UTF8'), 'sha256'), 'base64'), '+', '-'), '/', '_'), '=')
   returning c.uid into v_uid;
  if v_uid is null then
    return;
  end if;

  insert into public.mcp_oauth_grants (client_id, uid, refresh_hash, expira_en)
  values (p_client_id, v_uid, p_refresh_hash, p_grant_expira)
  returning id into v_grant;

  insert into public.mcp_oauth_tokens (grant_id, access_hash, expira_en)
  values (v_grant, p_access_hash, p_access_expira);

  uid := v_uid;
  grant_id := v_grant;
  return next;
end;
$$;

create or replace function public.mcp_oauth_resolver_access(p_access_hash text)
returns table (uid uuid, client_id text, grant_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select g.uid, g.client_id, g.id
    from public.mcp_oauth_tokens t
    join public.mcp_oauth_grants g on g.id = t.grant_id
   where t.access_hash = p_access_hash
     and t.revocado_en is null
     and t.expira_en > now()
     and g.revocado_en is null
     and g.expira_en > now();
$$;

create or replace function public.mcp_oauth_rotar_refresh(
  p_refresh_hash       text,
  p_nuevo_refresh_hash text,
  p_access_hash        text,
  p_access_expira      timestamptz)
returns table (uid uuid, client_id text, grant_id uuid, expira_en timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_grant public.mcp_oauth_grants%rowtype;
begin
  update public.mcp_oauth_grants g
     set refresh_hash = p_nuevo_refresh_hash,
         ultimo_refresh_en = now()
   where g.refresh_hash = p_refresh_hash
     and g.revocado_en is null
     and g.expira_en > now()
   returning * into v_grant;
  if v_grant.id is null then
    return;
  end if;

  insert into public.mcp_oauth_tokens (grant_id, access_hash, expira_en)
  values (v_grant.id, p_access_hash, p_access_expira);

  uid := v_grant.uid;
  client_id := v_grant.client_id;
  grant_id := v_grant.id;
  expira_en := v_grant.expira_en;
  return next;
end;
$$;

create or replace function public.mcp_oauth_revocar_grant(p_refresh_hash text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  update public.mcp_oauth_grants g
     set revocado_en = coalesce(g.revocado_en, now())
   where g.refresh_hash = p_refresh_hash
   returning g.id into v_id;
  update public.mcp_oauth_tokens t
     set revocado_en = coalesce(t.revocado_en, now())
   where t.grant_id in (select g.id from public.mcp_oauth_grants g where g.refresh_hash = p_refresh_hash);
  return v_id is not null;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Puertas de confirmación por operación
-- -----------------------------------------------------------------------------
create or replace function public.mcp_confirmacion_solicitar(
  p_uid        uuid,
  p_cliente    uuid,
  p_numero     text,
  p_accion     text,
  p_cuerpo_hash text,
  p_expira_en  timestamptz)
returns table (id uuid, estado text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id     uuid;
  v_estado text;
  v_expira timestamptz;
begin
  select c.id, c.estado, c.expira_en into v_id, v_estado, v_expira
    from public.mcp_confirmaciones_decision c
   where c.uid = p_uid
     and c.cliente_integracion_id = p_cliente
     and c.numero_expediente = p_numero
     and c.accion = p_accion
     and c.cuerpo_hash = p_cuerpo_hash
     and c.estado in ('pendiente','confirmada','aplicada')
   order by c.creado_en desc
   limit 1;

  if v_id is not null and (
       v_estado = 'aplicada'
       or (v_estado in ('pendiente','confirmada') and v_expira > now())) then
    id := v_id; estado := v_estado; return next; return;
  end if;

  insert into public.mcp_confirmaciones_decision
    (uid, cliente_integracion_id, numero_expediente, accion, cuerpo_hash, expira_en)
  values (p_uid, p_cliente, p_numero, p_accion, p_cuerpo_hash, p_expira_en)
  returning mcp_confirmaciones_decision.id into v_id;
  id := v_id; estado := 'pendiente'; return next;
end;
$$;

create or replace function public.mcp_confirmacion_resolver(
  p_uid        uuid,
  p_cliente    uuid,
  p_numero     text,
  p_accion     text,
  p_cuerpo_hash text)
returns table (id uuid, estado text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.mcp_confirmaciones_decision%rowtype;
begin
  select * into v_row
    from public.mcp_confirmaciones_decision c
   where c.uid = p_uid
     and c.cliente_integracion_id = p_cliente
     and c.numero_expediente = p_numero
     and c.accion = p_accion
     and c.cuerpo_hash = p_cuerpo_hash
   order by c.creado_en desc
   limit 1;

  if not found then
    id := null; estado := 'ninguna'; return next; return;
  end if;

  if v_row.estado = 'aplicada' then
    id := v_row.id; estado := 'aplicada'; return next; return;
  end if;
  if v_row.estado = 'cancelada' then
    id := v_row.id; estado := 'cancelada'; return next; return;
  end if;
  if v_row.estado = 'confirmada' and v_row.expira_en > now() then
    update public.mcp_confirmaciones_decision c
       set estado = 'aplicada', aplicada_en = now()
     where c.id = v_row.id and c.estado = 'confirmada';
    id := v_row.id; estado := 'aplicada'; return next; return;
  end if;
  -- pendiente o vencida (incluye confirmada vencida): requiere una nueva confirmación.
  id := v_row.id; estado := 'pendiente'; return next;
end;
$$;

create or replace function public.mcp_confirmacion_confirmar(p_id uuid, p_uid uuid, p_expira_en timestamptz)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  update public.mcp_confirmaciones_decision c
     set estado = 'confirmada', confirmada_en = now(), expira_en = p_expira_en
   where c.id = p_id
     and c.uid = p_uid
     and c.estado = 'pendiente'
     and c.expira_en > now()
   returning c.id into v_id;
  return v_id is not null;
end;
$$;

create or replace function public.mcp_confirmacion_cancelar(p_id uuid, p_uid uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  update public.mcp_confirmaciones_decision c
     set estado = 'cancelada'
   where c.id = p_id
     and c.uid = p_uid
     and c.estado = 'pendiente'
   returning c.id into v_id;
  return v_id is not null;
end;
$$;

create or replace function public.mcp_confirmacion_pendientes(p_uid uuid)
returns table (id uuid, numero_expediente text, accion text, expira_en timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.numero_expediente, c.accion, c.expira_en
    from public.mcp_confirmaciones_decision c
   where c.uid = p_uid
     and c.estado = 'pendiente'
     and c.expira_en > now()
   order by c.creado_en desc;
$$;

-- -----------------------------------------------------------------------------
-- 5. ACL: solo qtpillo_api ejecuta las puertas; PUBLIC no ejecuta ninguna
-- -----------------------------------------------------------------------------
revoke all on function public.mcp_oauth_registrar_cliente(text, text, text[]) from public, anon, authenticated, service_role, qtpillo_worker;
revoke all on function public.mcp_oauth_cliente(text) from public, anon, authenticated, service_role, qtpillo_worker;
revoke all on function public.mcp_oauth_crear_transaccion(text, text, text, text, text, timestamptz) from public, anon, authenticated, service_role, qtpillo_worker;
revoke all on function public.mcp_oauth_transaccion(text) from public, anon, authenticated, service_role, qtpillo_worker;
revoke all on function public.mcp_oauth_aprobar_transaccion(text, text, uuid, timestamptz) from public, anon, authenticated, service_role, qtpillo_worker;
revoke all on function public.mcp_oauth_cancelar_transaccion(text) from public, anon, authenticated, service_role, qtpillo_worker;
revoke all on function public.mcp_oauth_canjear_codigo(text, text, text, text, text, timestamptz, text, timestamptz) from public, anon, authenticated, service_role, qtpillo_worker;
revoke all on function public.mcp_oauth_resolver_access(text) from public, anon, authenticated, service_role, qtpillo_worker;
revoke all on function public.mcp_oauth_rotar_refresh(text, text, text, timestamptz) from public, anon, authenticated, service_role, qtpillo_worker;
revoke all on function public.mcp_oauth_revocar_grant(text) from public, anon, authenticated, service_role, qtpillo_worker;
revoke all on function public.mcp_confirmacion_solicitar(uuid, uuid, text, text, text, timestamptz) from public, anon, authenticated, service_role, qtpillo_worker;
revoke all on function public.mcp_confirmacion_resolver(uuid, uuid, text, text, text) from public, anon, authenticated, service_role, qtpillo_worker;
revoke all on function public.mcp_confirmacion_confirmar(uuid, uuid, timestamptz) from public, anon, authenticated, service_role, qtpillo_worker;
revoke all on function public.mcp_confirmacion_cancelar(uuid, uuid) from public, anon, authenticated, service_role, qtpillo_worker;
revoke all on function public.mcp_confirmacion_pendientes(uuid) from public, anon, authenticated, service_role, qtpillo_worker;

grant execute on function public.mcp_oauth_registrar_cliente(text, text, text[]) to qtpillo_api;
grant execute on function public.mcp_oauth_cliente(text) to qtpillo_api;
grant execute on function public.mcp_oauth_crear_transaccion(text, text, text, text, text, timestamptz) to qtpillo_api;
grant execute on function public.mcp_oauth_transaccion(text) to qtpillo_api;
grant execute on function public.mcp_oauth_aprobar_transaccion(text, text, uuid, timestamptz) to qtpillo_api;
grant execute on function public.mcp_oauth_cancelar_transaccion(text) to qtpillo_api;
grant execute on function public.mcp_oauth_canjear_codigo(text, text, text, text, text, timestamptz, text, timestamptz) to qtpillo_api;
grant execute on function public.mcp_oauth_resolver_access(text) to qtpillo_api;
grant execute on function public.mcp_oauth_rotar_refresh(text, text, text, timestamptz) to qtpillo_api;
grant execute on function public.mcp_oauth_revocar_grant(text) to qtpillo_api;
grant execute on function public.mcp_confirmacion_solicitar(uuid, uuid, text, text, text, timestamptz) to qtpillo_api;
grant execute on function public.mcp_confirmacion_resolver(uuid, uuid, text, text, text) to qtpillo_api;
grant execute on function public.mcp_confirmacion_confirmar(uuid, uuid, timestamptz) to qtpillo_api;
grant execute on function public.mcp_confirmacion_cancelar(uuid, uuid) to qtpillo_api;
grant execute on function public.mcp_confirmacion_pendientes(uuid) to qtpillo_api;

-- -----------------------------------------------------------------------------
-- 6. Comprobación del estado
-- -----------------------------------------------------------------------------
do $$
declare
  v text;
  c_firmas constant text[] := array[
    'public.mcp_oauth_registrar_cliente(text,text,text[])',
    'public.mcp_oauth_cliente(text)',
    'public.mcp_oauth_crear_transaccion(text,text,text,text,text,timestamptz)',
    'public.mcp_oauth_transaccion(text)',
    'public.mcp_oauth_aprobar_transaccion(text,text,uuid,timestamptz)',
    'public.mcp_oauth_cancelar_transaccion(text)',
    'public.mcp_oauth_canjear_codigo(text,text,text,text,text,timestamptz,text,timestamptz)',
    'public.mcp_oauth_resolver_access(text)',
    'public.mcp_oauth_rotar_refresh(text,text,text,timestamptz)',
    'public.mcp_oauth_revocar_grant(text)',
    'public.mcp_confirmacion_solicitar(uuid,uuid,text,text,text,timestamptz)',
    'public.mcp_confirmacion_resolver(uuid,uuid,text,text,text)',
    'public.mcp_confirmacion_confirmar(uuid,uuid,timestamptz)',
    'public.mcp_confirmacion_cancelar(uuid,uuid)',
    'public.mcp_confirmacion_pendientes(uuid)'
  ];
  c_tablas constant text[] := array[
    'public.mcp_oauth_clientes',
    'public.mcp_oauth_grants',
    'public.mcp_oauth_codigos',
    'public.mcp_oauth_tokens',
    'public.mcp_confirmaciones_decision'
  ];
begin
  -- Todas las puertas: SECURITY DEFINER con search_path vacio.
  select string_agg(f, ', ') into v
    from unnest(c_firmas) as f
   where to_regprocedure(f) is null
      or not (select p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false)
                from pg_catalog.pg_proc p where p.oid = to_regprocedure(f));
  if v is not null then
    raise exception 'mcp_oauth: puerta sin SECURITY DEFINER o sin search_path vacio (%)', v;
  end if;

  -- PUBLIC no ejecuta ninguna.
  select string_agg(f, ', ') into v
    from unnest(c_firmas) as f
   where exists (select 1 from pg_catalog.pg_proc p
                  where p.oid = to_regprocedure(f)
                    and (p.proacl is null or exists (select 1 from pg_catalog.aclexplode(p.proacl) a
                                                      where a.grantee = 0 and a.privilege_type = 'EXECUTE')));
  if v is not null then
    raise exception 'mcp_oauth: PUBLIC conserva EXECUTE (%)', v;
  end if;

  -- Las puertas solo las ejecuta qtpillo_api (owner aparte).
  select string_agg(f || ':' || r.rol, ', ' order by f, r.rol) into v
    from unnest(c_firmas) as f
   cross join (values ('anon'), ('authenticated'), ('service_role'), ('qtpillo_api'), ('qtpillo_worker')) as r(rol)
   where to_regrole(r.rol) is not null
     and has_function_privilege(r.rol, to_regprocedure(f), 'EXECUTE') is distinct from (r.rol = 'qtpillo_api');
  if v is not null then
    raise exception 'mcp_oauth: EXECUTE inesperado o ausente (%)', v;
  end if;

  -- Ninguna sesión ni qtpillo_api lee ni escribe las tablas del broker directamente.
  select string_agg(t || ':' || r.rol || ':' || p.priv, ', ' order by t, r.rol, p.priv) into v
    from unnest(c_tablas) as t
   cross join unnest(array['anon','authenticated','service_role','qtpillo_api','qtpillo_worker']) as r(rol)
   cross join unnest(array['SELECT','INSERT','UPDATE','DELETE']) as p(priv)
   where to_regrole(r.rol) is not null
     and has_table_privilege(r.rol, t, p.priv);
  if v is not null then
    raise exception 'mcp_oauth: privilegio directo inesperado sobre tablas del broker (%)', v;
  end if;

  -- RLS habilitado en las cinco tablas, sin políticas que las abran.
  select string_agg(t, ', ' order by t) into v
    from unnest(c_tablas) as t
   where not (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = t::regclass);
  if v is not null then
    raise exception 'mcp_oauth: tabla sin RLS (%)', v;
  end if;
  select string_agg(pol.tablename || '.' || pol.policyname, ', ') into v
    from pg_catalog.pg_policies pol
   where pol.schemaname = 'public' and pol.tablename = any(array[
           'mcp_oauth_clientes','mcp_oauth_grants','mcp_oauth_codigos','mcp_oauth_tokens','mcp_confirmaciones_decision']);
  if v is not null then
    raise exception 'mcp_oauth: politica inesperada sobre las tablas del broker (%)', v;
  end if;
end
$$;
