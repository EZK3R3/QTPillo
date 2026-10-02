-- =============================================================================
-- QTPillo · lote 126 · MCP: confirmación consumida con la decisión y refresh OAuth ligado
-- Fuente: reto1-seguridad-escalabilidad · docs/arquitectura/integracion.md §10
-- Depende de: 95 (broker OAuth y confirmaciones de OpenCode), 86 (registrar_decision_mcp),
--             98 (registrar_decision_canal: idempotencia con repetida)
-- Idempotente: sí (add column/index if not exists; drop function if exists + create para
--              las firmas que cambian; create or replace conserva las demás; revoke/grant
--              repetibles; la comprobación final describe el estado)
-- =============================================================================
-- Qué garantiza:
--   1. Una confirmación pasa a `aplicada` en la MISMA transacción que registra la decisión
--      (registrar_decision_mcp_confirmada). Si la decisión falla, la transacción entera se
--      revierte y la confirmación sigue `confirmada` solo hasta su vencimiento: una
--      confirmación vencida, pendiente, cancelada o de otro cuerpo nunca permite escribir.
--   2. `aplicada` solo cubre la repetición idempotente de la MISMA decisión ya registrada
--      (repetida = true y el decision_id guardado); cualquier otra escritura exige una
--      confirmación nueva. Una aplicada sin decision_id no cubre ninguna escritura.
--   3. mcp_confirmacion_resolver no consume: informa confirmada | aplicada | cancelada |
--      pendiente | ninguna sobre la confirmación más reciente del intento exacto.
--      mcp_confirmacion_solicitar reutiliza esa más reciente solo si está pendiente o
--      confirmada y vigente; si no, crea una pendiente nueva.
--   4. El refresh rota solo para el client_id que lo obtuvo. Presentar un refresh ya
--      rotado revoca el grant completo y sus tokens (detección de reutilización), salvo el
--      inmediatamente previo dentro de los 30 s de gracia que siguen a su rotación: dos
--      refresh casi simultáneos del mismo cliente reciben un error recuperable (sin filas)
--      y el grant sigue vigente con el refresh recién emitido.
--      mcp_oauth_revocar_grant revoca el grant a partir de su refresh vigente, de uno
--      ya rotado o de cualquiera de sus access tokens.
-- =============================================================================
begin;

-- Un candado ocupado (mcp_oauth_grants, mcp_confirmaciones_decision) aborta la migración en
-- 10 s en lugar de dejarla esperando detrás del tráfico de producción.
set local lock_timeout = '10s';

-- -----------------------------------------------------------------------------
-- 1. Columnas nuevas (sin tablas nuevas: las del broker siguen siendo cinco)
-- -----------------------------------------------------------------------------
alter table public.mcp_oauth_grants
  add column if not exists refresh_anteriores text[] not null default '{}';

comment on column public.mcp_oauth_grants.refresh_anteriores is
  'QTPillo: SHA-256 de los refresh ya rotados de este grant. Presentar uno revoca el grant completo '
  '(detección de reutilización). Solo hashes; nunca el token en claro.';

create index if not exists mcp_oauth_grants_refresh_anteriores_idx
  on public.mcp_oauth_grants using gin (refresh_anteriores);

alter table public.mcp_confirmaciones_decision
  add column if not exists decision_id uuid;

comment on column public.mcp_confirmaciones_decision.decision_id is
  'QTPillo: decisión registrada en la misma transacción que aplicó la confirmación. Una '
  'confirmación aplicada solo cubre la repetición idempotente de esa decisión.';

-- -----------------------------------------------------------------------------
-- 2. Refresh ligado al cliente, con detección de reutilización
-- -----------------------------------------------------------------------------
drop function if exists public.mcp_oauth_rotar_refresh(text, text, text, timestamptz);

create or replace function public.mcp_oauth_rotar_refresh(
  p_refresh_hash       text,
  p_client_id          text,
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
  c_gracia  constant interval := interval '30 seconds';
  v_grant   public.mcp_oauth_grants%rowtype;
  v_reusado uuid;
  v_gracia  boolean;
begin
  -- Un refresh ya rotado delata una copia: se revoca el grant completo y sus tokens. El
  -- inmediatamente previo, dentro de la gracia que sigue a su rotación, es la carrera de dos
  -- refresh del mismo cliente: no rota ni revoca (error recuperable).
  select g.id,
         g.refresh_anteriores[cardinality(g.refresh_anteriores)] = p_refresh_hash
           and g.client_id = p_client_id
           and g.ultimo_refresh_en > now() - c_gracia
    into v_reusado, v_gracia
    from public.mcp_oauth_grants g
   where g.refresh_anteriores @> array[p_refresh_hash]
   limit 1;
  if v_reusado is not null then
    if not coalesce(v_gracia, false) then
      update public.mcp_oauth_grants g
         set revocado_en = coalesce(g.revocado_en, now())
       where g.id = v_reusado;
      update public.mcp_oauth_tokens t
         set revocado_en = coalesce(t.revocado_en, now())
       where t.grant_id = v_reusado;
    end if;
    return;
  end if;

  update public.mcp_oauth_grants g
     set refresh_hash = p_nuevo_refresh_hash,
         refresh_anteriores = g.refresh_anteriores || g.refresh_hash,
         ultimo_refresh_en = now()
   where g.refresh_hash = p_refresh_hash
     and g.client_id = p_client_id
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

comment on function public.mcp_oauth_rotar_refresh(text, text, text, text, timestamptz) is
  'QTPillo: rota el refresh vigente del grant de ese client_id sin extender su vencimiento absoluto '
  'y emite un access nuevo. Un refresh de otro cliente no rota; uno ya rotado revoca el grant y sus '
  'tokens y no devuelve filas, salvo el inmediatamente previo del mismo cliente dentro de los 30 s que '
  'siguen a su rotación (carrera de dos refresh): no devuelve filas y el grant sigue vigente. Solo hashes SHA-256.';

drop function if exists public.mcp_oauth_revocar_grant(text);

create or replace function public.mcp_oauth_revocar_grant(p_token_hash text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  select g.id into v_id
    from public.mcp_oauth_grants g
   where g.refresh_hash = p_token_hash
      or g.refresh_anteriores @> array[p_token_hash]
      or g.id = (select t.grant_id from public.mcp_oauth_tokens t where t.access_hash = p_token_hash)
   limit 1;
  if v_id is null then
    return false;
  end if;
  update public.mcp_oauth_grants g
     set revocado_en = coalesce(g.revocado_en, now())
   where g.id = v_id;
  update public.mcp_oauth_tokens t
     set revocado_en = coalesce(t.revocado_en, now())
   where t.grant_id = v_id;
  return true;
end;
$$;

comment on function public.mcp_oauth_revocar_grant(text) is
  'QTPillo: revoca el grant completo y todos sus access tokens a partir del SHA-256 de su refresh '
  'vigente, de uno ya rotado o de uno de sus access tokens. Idempotente; false si no lo reconoce.';

-- -----------------------------------------------------------------------------
-- 3. Confirmaciones: resolver sin consumir y solicitar sobre la más reciente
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
   order by c.creado_en desc, c.id desc
   limit 1;

  if v_id is not null and v_estado in ('pendiente','confirmada') and v_expira > now() then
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
stable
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
   order by c.creado_en desc, c.id desc
   limit 1;

  if not found then
    id := null; estado := 'ninguna'; return next; return;
  end if;
  id := v_row.id;
  estado := case
    when v_row.estado in ('aplicada','cancelada') then v_row.estado
    when v_row.estado = 'confirmada' and v_row.expira_en > now() then 'confirmada'
    else 'pendiente'  -- pendiente o vencida (incluye confirmada vencida): requiere confirmar de nuevo
  end;
  return next;
end;
$$;

comment on function public.mcp_confirmacion_resolver(uuid, uuid, text, text, text) is
  'QTPillo: estado de la confirmación más reciente del intento exacto (uid + cliente + expediente + '
  'acción + hash del cuerpo): confirmada (vigente), aplicada, cancelada, pendiente (incluye vencida) '
  'o ninguna. No consume: la confirmación se aplica en registrar_decision_mcp_confirmada.';

-- -----------------------------------------------------------------------------
-- 4. Decisión confirmada: confirmación y decisión en la misma transacción
-- -----------------------------------------------------------------------------
create or replace function public.registrar_decision_mcp_confirmada(
  p_reporte_id             uuid,
  p_solicitud              jsonb,
  p_cliente_integracion_id uuid,
  p_numero                 text,
  p_cuerpo_hash            text)
returns table (
  decision_id    uuid,
  creado_en      timestamptz,
  estado_reporte public.estado_reporte,
  evento_id      bigint,
  secuencia      integer,
  hash           text,
  repetida       boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid  uuid := auth.uid();
  v_conf public.mcp_confirmaciones_decision%rowtype;
  v_res  record;
begin
  if v_uid is null then
    raise exception using errcode = '42501',
      message = 'decision_sin_identidad: la decision confirmada exige la persona en los claims';
  end if;
  if not exists (select 1 from public.reportes r
                  where r.id = p_reporte_id and r.numero_expediente = p_numero) then
    raise exception using errcode = 'P0002',
      message = 'reporte_no_encontrado: el expediente no corresponde al reporte';
  end if;

  -- La confirmación más reciente del intento exacto, bloqueada hasta el fin de la transacción:
  -- dos reintentos simultáneos se serializan y el segundo ve la confirmación ya aplicada.
  select * into v_conf
    from public.mcp_confirmaciones_decision c
   where c.uid = v_uid
     and c.cliente_integracion_id = p_cliente_integracion_id
     and c.numero_expediente = p_numero
     and c.accion = p_solicitud ->> 'accion'
     and c.cuerpo_hash = p_cuerpo_hash
   order by c.creado_en desc, c.id desc
   limit 1
   for update;

  if not found
     or v_conf.estado = 'pendiente'
     or (v_conf.estado = 'confirmada' and v_conf.expira_en <= now()) then
    raise exception using errcode = 'P0001',
      message = 'confirmacion_requerida: la persona debe confirmar el expediente y la accion';
  end if;
  if v_conf.estado = 'cancelada' then
    raise exception using errcode = 'P0001',
      message = 'confirmacion_rechazada: la persona cancelo la confirmacion';
  end if;

  select * into v_res
    from public.registrar_decision_mcp(p_reporte_id, p_solicitud, p_cliente_integracion_id) as r;

  if v_conf.estado = 'aplicada' then
    -- Solo la repetición idempotente de la decisión que aplicó esta confirmación.
    if not (v_res.repetida and v_res.decision_id is not distinct from v_conf.decision_id)
       or v_conf.decision_id is null then
      raise exception using errcode = 'P0001',
        message = 'confirmacion_requerida: la confirmacion ya se aplico a otra decision';
    end if;
  else
    update public.mcp_confirmaciones_decision c
       set estado = 'aplicada', aplicada_en = now(), decision_id = v_res.decision_id
     where c.id = v_conf.id;
  end if;

  decision_id := v_res.decision_id;
  creado_en := v_res.creado_en;
  estado_reporte := v_res.estado_reporte;
  evento_id := v_res.evento_id;
  secuencia := v_res.secuencia;
  hash := v_res.hash;
  repetida := v_res.repetida;
  return next;
end;
$$;

comment on function public.registrar_decision_mcp_confirmada(uuid, jsonb, uuid, text, text) is
  'QTPillo: decisión del canal OpenCode. En una sola transacción toma la confirmación más reciente '
  'del intento exacto (uid de los claims + cliente + expediente + acción + hash del cuerpo), registra '
  'la decisión con registrar_decision_mcp y marca la confirmación aplicada con su decision_id. Si la '
  'decisión falla, nada cambia. Una aplicada solo admite la repetición idempotente de esa decisión. '
  'Errores: 42501 decision_sin_identidad; P0002 reporte_no_encontrado; P0001 confirmacion_requerida | '
  'confirmacion_rechazada; y los de registrar_decision_mcp.';

-- -----------------------------------------------------------------------------
-- 5. ACL: solo qtpillo_api ejecuta las puertas; PUBLIC no ejecuta ninguna
-- -----------------------------------------------------------------------------
revoke all on function public.mcp_oauth_rotar_refresh(text, text, text, text, timestamptz)
  from public, anon, authenticated, service_role, qtpillo_worker, qtpillo_simulador;
revoke all on function public.mcp_oauth_revocar_grant(text)
  from public, anon, authenticated, service_role, qtpillo_worker, qtpillo_simulador;
revoke all on function public.mcp_confirmacion_solicitar(uuid, uuid, text, text, text, timestamptz)
  from public, anon, authenticated, service_role, qtpillo_worker, qtpillo_simulador;
revoke all on function public.mcp_confirmacion_resolver(uuid, uuid, text, text, text)
  from public, anon, authenticated, service_role, qtpillo_worker, qtpillo_simulador;
revoke all on function public.registrar_decision_mcp_confirmada(uuid, jsonb, uuid, text, text)
  from public, anon, authenticated, service_role, qtpillo_worker, qtpillo_simulador;

grant execute on function public.mcp_oauth_rotar_refresh(text, text, text, text, timestamptz) to qtpillo_api;
grant execute on function public.mcp_oauth_revocar_grant(text) to qtpillo_api;
grant execute on function public.mcp_confirmacion_solicitar(uuid, uuid, text, text, text, timestamptz) to qtpillo_api;
grant execute on function public.mcp_confirmacion_resolver(uuid, uuid, text, text, text) to qtpillo_api;
grant execute on function public.registrar_decision_mcp_confirmada(uuid, jsonb, uuid, text, text) to qtpillo_api;

-- -----------------------------------------------------------------------------
-- 6. Comprobación del estado
-- -----------------------------------------------------------------------------
do $$
declare
  v text;
  c_firmas constant text[] := array[
    'public.mcp_oauth_rotar_refresh(text,text,text,text,timestamptz)',
    'public.mcp_oauth_revocar_grant(text)',
    'public.mcp_confirmacion_solicitar(uuid,uuid,text,text,text,timestamptz)',
    'public.mcp_confirmacion_resolver(uuid,uuid,text,text,text)',
    'public.registrar_decision_mcp_confirmada(uuid,jsonb,uuid,text,text)'
  ];
begin
  -- La rotación existe solo con client_id: sin sobrecargas ambiguas.
  if to_regprocedure('public.mcp_oauth_rotar_refresh(text,text,text,timestamptz)') is not null then
    raise exception 'mcp_117: existe una rotación sin client_id';
  end if;

  select string_agg(f, ', ') into v
    from unnest(c_firmas) as f
   where to_regprocedure(f) is null
      or not (select p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false)
                from pg_catalog.pg_proc p where p.oid = to_regprocedure(f));
  if v is not null then
    raise exception 'mcp_117: puerta sin SECURITY DEFINER o sin search_path vacio (%)', v;
  end if;

  select string_agg(f, ', ') into v
    from unnest(c_firmas) as f
   where exists (select 1 from pg_catalog.pg_proc p
                  where p.oid = to_regprocedure(f)
                    and (p.proacl is null or exists (select 1 from pg_catalog.aclexplode(p.proacl) a
                                                      where a.grantee = 0 and a.privilege_type = 'EXECUTE')));
  if v is not null then
    raise exception 'mcp_117: PUBLIC conserva EXECUTE (%)', v;
  end if;

  select string_agg(f || ':' || r.rol, ', ' order by f, r.rol) into v
    from unnest(c_firmas) as f
   cross join (values ('anon'), ('authenticated'), ('service_role'), ('qtpillo_api'), ('qtpillo_worker'),
                      ('qtpillo_simulador')) as r(rol)
   where to_regrole(r.rol) is not null
     and has_function_privilege(r.rol, to_regprocedure(f), 'EXECUTE') is distinct from (r.rol = 'qtpillo_api');
  if v is not null then
    raise exception 'mcp_117: EXECUTE inesperado o ausente (%)', v;
  end if;

  if not exists (select 1 from pg_catalog.pg_attribute
                  where attrelid = 'public.mcp_oauth_grants'::regclass and attname = 'refresh_anteriores'
                    and not attisdropped)
     or not exists (select 1 from pg_catalog.pg_attribute
                     where attrelid = 'public.mcp_confirmaciones_decision'::regclass and attname = 'decision_id'
                       and not attisdropped) then
    raise exception 'mcp_117: faltan columnas del lote';
  end if;
end
$$;

commit;
