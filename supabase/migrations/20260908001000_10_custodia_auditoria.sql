-- =============================================================================
-- QTPillo · lote 10 · cadena de custodia y auditoría
-- Fuente: docs/arquitectura/modelo-datos.md
-- Depende de: 06_reportes_evidencias, 08_analisis, 04_catalogos, 03_roles_helpers, pgcrypto
-- Idempotente: sí
-- =============================================================================
-- Este lote implementa L09 (cadena inalterable) y L21 (audit log). La diferencia
-- entre las dos tablas es deliberada y no cosmética:
--   custodia_eventos -> encadenada por hash, SIN datos personales, sobrevive a la purga
--   auditoria_log    -> global, CON ip/user_agent, purgable a 90/365 días
--
-- Los triggers emisores de los lotes 08 y 09 (analisis, clasificaciones, scores)
-- invocan public.emitir_custodia(), que nace aquí. Es válido porque PL/pgSQL resuelve
-- las referencias en EJECUCIÓN, no al crear la función: ningún trigger dispara antes
-- de que este lote exista.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- claves_firma  (la PÚBLICA; la privada nunca toca el repositorio)
-- -----------------------------------------------------------------------------
create table if not exists public.claves_firma (
  id            uuid primary key default gen_random_uuid(),
  nombre        text not null unique,
  algoritmo     text not null default 'ed25519',
  clave_publica text not null,
  huella        text not null unique,
  vigente_desde timestamptz not null default now(),
  vigente_hasta timestamptz,
  creado_en     timestamptz not null default now(),
  constraint claves_firma_algoritmo check (algoritmo = 'ed25519'),
  constraint claves_firma_huella_hex check (huella ~ '^[0-9a-f]{64}$')
);

comment on table public.claves_firma is
  'QTPillo: catálogo PÚBLICO de claves públicas Ed25519. Sin lectura anónima, la '
  'verificación por terceros sería imposible. Sin DELETE: borrar una clave invalidaría las '
  'firmas históricas; rotar es cerrar vigente_hasta e insertar otra.';

-- -----------------------------------------------------------------------------
-- custodia_payload_valido — el filtro de datos personales del payload
-- -----------------------------------------------------------------------------
-- Recorre el JSON recursivamente. Rechaza:
--   1) cualquier clave de la lista negra, por IGUALDAD EXACTA del nombre
--   2) cualquier número no entero  -> sin ambigüedad de coma flotante en el hash
--   3) cualquier texto de más de 200 caracteres
create or replace function public.custodia_payload_valido(p jsonb)
returns boolean
language plpgsql
immutable
security invoker
set search_path = ''
as $$
declare
  k    text;
  v    jsonb;
  elem jsonb;
begin
  if p is null then
    return false;
  end if;

  case jsonb_typeof(p)
    when 'object' then
      for k, v in select key, value from jsonb_each(p) loop
        -- IGUALDAD EXACTA, nunca subcadena: 'hash_motivo' y 'motivo_codigo' DEBEN pasar.
        -- Con una comparación por subcadena, 'motivo' atraparía a las dos y TODA decisión
        -- humana quedaría bloqueada al emitir su evento de custodia.
        if k = any (array['email','correo','nombre','apellido','telefono','celular',
                          'documento','cedula','ip','user_agent','direccion','placa',
                          'descripcion','motivo']) then
          return false;
        end if;
        if not public.custodia_payload_valido(v) then
          return false;
        end if;
      end loop;
      return true;

    when 'array' then
      for elem in select value from jsonb_array_elements(p) loop
        if not public.custodia_payload_valido(elem) then
          return false;
        end if;
      end loop;
      return true;

    when 'number' then
      -- Los decimales viajan escalados a entero (score_x100, confianza_x10000).
      return (p::numeric) = trunc(p::numeric);

    when 'string' then
      return length(p #>> '{}') <= 200;

    else  -- boolean, null
      return true;
  end case;
end;
$$;

comment on function public.custodia_payload_valido(jsonb) is
  'QTPillo: filtro del payload de la cadena. La lista negra es por NOMBRE EXACTO de '
  'clave; los emisores usan a propósito nombres derivados (hash_motivo, motivo_codigo) que '
  'no SON ninguna clave prohibida, y esta regla es lo que hace que esa estrategia funcione.';

-- -----------------------------------------------------------------------------
-- custodia_hash_canonico
-- -----------------------------------------------------------------------------
create or replace function public.custodia_hash_canonico(p jsonb)
returns text
language sql
immutable
security invoker
set search_path = ''
as $$
  select encode(extensions.digest(convert_to(p::text, 'UTF8'), 'sha256'), 'hex');
$$;

comment on function public.custodia_hash_canonico(jsonb) is
  'QTPillo: SHA-256 de la serialización jsonb::text (determinista: las claves '
  'se ordenan por longitud y luego byte a byte). 64 hex en minúscula.';

-- -----------------------------------------------------------------------------
-- custodia_eventos
-- -----------------------------------------------------------------------------
create table if not exists public.custodia_eventos (
  id             bigint generated always as identity primary key,
  reporte_id     uuid not null references public.reportes(id),
  secuencia      integer not null,
  accion         public.accion_custodia not null,
  actor_tipo     public.actor_tipo not null,
  actor_id       uuid,                       -- SIN FK: la cadena sobrevive al borrado
  objeto_tipo    text,
  objeto_id      uuid,                       -- SIN FK, por la misma razón
  payload        jsonb not null default '{}'::jsonb,
  ocurrido_en    timestamptz not null default clock_timestamp(),
  hash_anterior  text not null,
  hash           text not null unique,
  clave_firma_id uuid references public.claves_firma(id),
  firma          bytea,
  constraint custodia_secuencia_uq unique (reporte_id, secuencia),
  -- Los perfiles de ejecución NO son objeto de custodia: no pertenecen a un reporte.
  -- El score que se emitió con un perfil sí cita su perfil_id en el payload.
  constraint custodia_objeto_tipo check (objeto_tipo is null or objeto_tipo in (
    'reporte','evidencia','analisis','score','clasificacion','decision','sello',
    'politica_retencion')),
  constraint custodia_hash_hex     check (hash          ~ '^[0-9a-f]{64}$'),
  constraint custodia_hash_ant_hex check (hash_anterior ~ '^[0-9a-f]{64}$'),
  constraint custodia_payload_sin_pii check (public.custodia_payload_valido(payload))
);

create index if not exists custodia_accion_idx on public.custodia_eventos (accion, ocurrido_en);

comment on table public.custodia_eventos is
  'QTPillo: la cadena de custodia. Una cadena por REPORTE (no hay cadena global), '
  'encadenada por hash al hecho anterior del mismo reporte. Sin datos personales, para que '
  'sobreviva intacta a la purga por retención (L06 + L09 a la vez).';

-- -----------------------------------------------------------------------------
-- custodia_encadenar
-- -----------------------------------------------------------------------------
create or replace function public.custodia_encadenar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_canon jsonb;
begin
  -- Serializa las inserciones concurrentes sobre la MISMA cadena; las de reportes
  -- distintos siguen siendo paralelas.
  perform pg_advisory_xact_lock(hashtextextended(new.reporte_id::text, 0));

  new.secuencia := coalesce(
    (select max(ce.secuencia) from public.custodia_eventos ce
      where ce.reporte_id = new.reporte_id), 0) + 1;

  new.hash_anterior := coalesce(
    (select ce.hash from public.custodia_eventos ce
      where ce.reporte_id = new.reporte_id
      order by ce.secuencia desc limit 1),
    repeat('0', 64));

  -- La hora la pone SIEMPRE el servidor (L10). clock_timestamp() y no now(), para poder
  -- ordenar varios eventos dentro de una misma transacción.
  new.ocurrido_en := clock_timestamp();

  -- Nadie puede atribuir un acto a otra persona.
  if new.actor_tipo in ('ciudadano','validador','administrador') then
    new.actor_id := coalesce((select auth.uid()), new.actor_id);
  end if;

  v_canon := jsonb_build_object(
    'v',             1,
    'reporte_id',    new.reporte_id::text,
    'secuencia',     new.secuencia,
    'accion',        new.accion::text,
    'actor_tipo',    new.actor_tipo::text,
    'actor_id',      coalesce(new.actor_id::text, ''),
    'objeto_tipo',   coalesce(new.objeto_tipo, ''),
    'objeto_id',     coalesce(new.objeto_id::text, ''),
    'payload',       new.payload,
    'ts_us',         (extract(epoch from new.ocurrido_en) * 1000000)::bigint,
    'hash_anterior', new.hash_anterior);

  new.hash := public.custodia_hash_canonico(v_canon);
  return new;
end;
$$;

drop trigger if exists trg_custodia_encadenar on public.custodia_eventos;
create trigger trg_custodia_encadenar
  before insert on public.custodia_eventos
  for each row execute function public.custodia_encadenar();

-- -----------------------------------------------------------------------------
-- custodia_inmutable
-- -----------------------------------------------------------------------------
create or replace function public.custodia_inmutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'custodia_inmutable: un evento de custodia no se borra, ni por retención';
  end if;

  -- Única mutación permitida: firmar un evento que no estaba firmado.
  if new.id             is distinct from old.id
  or new.reporte_id     is distinct from old.reporte_id
  or new.secuencia      is distinct from old.secuencia
  or new.accion         is distinct from old.accion
  or new.actor_tipo     is distinct from old.actor_tipo
  or new.actor_id       is distinct from old.actor_id
  or new.objeto_tipo    is distinct from old.objeto_tipo
  or new.objeto_id      is distinct from old.objeto_id
  or new.payload        is distinct from old.payload
  or new.ocurrido_en    is distinct from old.ocurrido_en
  or new.hash_anterior  is distinct from old.hash_anterior
  or new.hash           is distinct from old.hash then
    raise exception 'custodia_inmutable: solo se permite fijar firma y clave_firma_id de null a valor';
  end if;

  if old.firma is not null and new.firma is distinct from old.firma then
    raise exception 'custodia_inmutable: el evento ya estaba firmado';
  end if;
  if old.clave_firma_id is not null and new.clave_firma_id is distinct from old.clave_firma_id then
    raise exception 'custodia_inmutable: la clave de firma ya estaba fijada';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_custodia_inmutable on public.custodia_eventos;
create trigger trg_custodia_inmutable
  before update or delete on public.custodia_eventos
  for each row execute function public.custodia_inmutable();

-- -----------------------------------------------------------------------------
-- verificar_cadena
-- -----------------------------------------------------------------------------
create or replace function public.verificar_cadena(p_reporte_id uuid)
returns table (integra boolean, eventos integer, primera_ruptura integer, hash_cabeza text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r            record;
  v_esperada   integer := 1;
  v_anterior   text := repeat('0', 64);
  v_ruptura    integer := null;
  v_n          integer := 0;
  v_cabeza     text := null;
  v_canon      jsonb;
  v_recalculado text;
begin
  for r in
    select * from public.custodia_eventos ce
     where ce.reporte_id = p_reporte_id
     order by ce.secuencia
  loop
    v_n := v_n + 1;
    v_cabeza := r.hash;

    if v_ruptura is null then
      -- (a) secuencia consecutiva desde 1
      if r.secuencia <> v_esperada then
        v_ruptura := r.secuencia;
      -- (b) enlace con el evento previo
      elsif r.hash_anterior <> v_anterior then
        v_ruptura := r.secuencia;
      else
        -- (c) y (d) recomputar el hash con el algoritmo canónico
        v_canon := jsonb_build_object(
          'v',             1,
          'reporte_id',    r.reporte_id::text,
          'secuencia',     r.secuencia,
          'accion',        r.accion::text,
          'actor_tipo',    r.actor_tipo::text,
          'actor_id',      coalesce(r.actor_id::text, ''),
          'objeto_tipo',   coalesce(r.objeto_tipo, ''),
          'objeto_id',     coalesce(r.objeto_id::text, ''),
          'payload',       r.payload,
          'ts_us',         (extract(epoch from r.ocurrido_en) * 1000000)::bigint,
          'hash_anterior', r.hash_anterior);
        v_recalculado := public.custodia_hash_canonico(v_canon);
        if v_recalculado <> r.hash then
          v_ruptura := r.secuencia;
        end if;
      end if;
    end if;

    v_anterior := r.hash;
    v_esperada := v_esperada + 1;
  end loop;

  integra         := (v_ruptura is null);
  eventos         := v_n;
  primera_ruptura := v_ruptura;
  hash_cabeza     := v_cabeza;
  return next;
end;
$$;

comment on function public.verificar_cadena(uuid) is
  'QTPillo: debe seguir devolviendo integra=true DESPUÉS de la purga por retención: '
  'la retención borra binarios y campos de negocio, nunca eventos.';

-- -----------------------------------------------------------------------------
-- firmar_evento — la única mutación que custodia_inmutable deja pasar
-- -----------------------------------------------------------------------------
create or replace function public.firmar_evento(
  p_id bigint, p_clave_firma_id uuid, p_firma bytea)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- La firma es Ed25519 sobre el HASH (los 64 hex tal como están almacenados), no sobre
  -- el canon: firmar un evento NO altera la cadena ni invalida los hashes posteriores.
  update public.custodia_eventos ce
     set firma = p_firma, clave_firma_id = p_clave_firma_id
   where ce.id = p_id;
  if not found then
    raise exception 'evento_inexistente: no hay evento de custodia %', p_id;
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Helper de emisión: única puerta por la que los triggers escriben en la cadena
-- -----------------------------------------------------------------------------
create or replace function public.emitir_custodia(
  p_reporte_id  uuid,
  p_accion      public.accion_custodia,
  p_actor_tipo  public.actor_tipo,
  p_actor_id    uuid,
  p_objeto_tipo text,
  p_objeto_id   uuid,
  p_payload     jsonb default '{}'::jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  insert into public.custodia_eventos
    (reporte_id, accion, actor_tipo, actor_id, objeto_tipo, objeto_id, payload)
  values
    (p_reporte_id, p_accion, p_actor_tipo, p_actor_id, p_objeto_tipo, p_objeto_id,
     coalesce(p_payload, '{}'::jsonb))
  returning id into v_id;
  return v_id;
end;
$$;

comment on function public.emitir_custodia(uuid, public.accion_custodia, public.actor_tipo,
                                           uuid, text, uuid, jsonb) is
  'QTPillo: única puerta de escritura en la cadena para los triggers emisores. Centralizarla '
  'evita repetir el INSERT en cada trigger y garantiza que todos pasen por custodia_encadenar. '
  'Es SECURITY DEFINER: quien la invoca no necesita política INSERT sobre custodia_eventos.';

-- -----------------------------------------------------------------------------
-- Emisores AFTER de evidencias derivadas y sellos
-- -----------------------------------------------------------------------------
create or replace function public.evidencias_emitir_custodia()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- El original es el acto probatorio del ciudadano; la derivada, un artefacto del
  -- worker. Los dos entran en la cadena, con acción y actor distintos.
  if new.tipo = 'original' then
    perform public.emitir_custodia(
      new.reporte_id, 'evidencia_recibida', 'ciudadano',
      (select r.autor_id from public.reportes r where r.id = new.reporte_id),
      'evidencia', new.id,
      jsonb_build_object('orden', new.orden,
                         'sha256', new.sha256_servidor,
                         'tamano_bytes', new.tamano_bytes,
                         'hash_cliente_presente', (new.hash_cliente is not null)));
  else
    perform public.emitir_custodia(
      new.reporte_id, 'evidencia_derivada_creada', 'ia', null, 'evidencia', new.id,
      jsonb_build_object('tipo', new.tipo::text,
                         'sha256', new.sha256_servidor,
                         'modelo_id', coalesce(new.modelo_id::text, ''),
                         'derivada_de', coalesce(new.derivada_de::text, '')));
  end if;
  return null;
end;
$$;

drop trigger if exists trg_evidencias_custodia on public.evidencias;
create trigger trg_evidencias_custodia
  after insert on public.evidencias
  for each row execute function public.evidencias_emitir_custodia();

create or replace function public.sellos_emitir_custodia()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reporte uuid;
begin
  if new.objetivo_tipo = 'expediente' then
    v_reporte := new.objetivo_id;
  else
    select e.reporte_id into v_reporte from public.evidencias e where e.id = new.objetivo_id;
  end if;
  if v_reporte is null then
    return null;
  end if;

  if tg_op = 'INSERT' then
    perform public.emitir_custodia(
      v_reporte, 'sello_solicitado', 'sistema', null, 'sello', new.id,
      jsonb_build_object('sello_id', new.id::text,
                         'proveedor', new.proveedor::text,
                         'hash_sellado', new.hash_sellado));
  elsif new.estado = 'confirmado' and old.estado is distinct from 'confirmado' then
    perform public.emitir_custodia(
      v_reporte, 'sello_confirmado', 'sistema', null, 'sello', new.id,
      jsonb_build_object('sello_id', new.id::text,
                         'proveedor', new.proveedor::text,
                         'hash_sellado', new.hash_sellado));
  end if;
  return null;
end;
$$;

drop trigger if exists trg_sellos_custodia on public.sellos_tiempo;
create trigger trg_sellos_custodia
  after insert or update of estado on public.sellos_tiempo
  for each row execute function public.sellos_emitir_custodia();

-- -----------------------------------------------------------------------------
-- auditoria_log
-- -----------------------------------------------------------------------------
create table if not exists public.auditoria_log (
  id                     bigint generated always as identity primary key,
  ocurrido_en            timestamptz not null default clock_timestamp(),
  actor_tipo             public.actor_tipo not null,
  actor_id               uuid,
  rol                    text,
  accion                 text not null,
  objeto_tipo            text,
  objeto_id              uuid,
  reporte_id             uuid references public.reportes(id),
  cliente_integracion_id uuid,          -- FK diferida al lote 12 (clientes_integracion)
  ip                     inet,
  user_agent             text,
  resultado              public.resultado_auditoria not null default 'ok',
  duracion_ms            integer,
  detalle                jsonb not null default '{}'::jsonb,
  constraint auditoria_accion_formato check (accion ~ '^[a-z_.]{3,60}$')
);

create index if not exists auditoria_ocurrido_idx on public.auditoria_log (ocurrido_en desc);
create index if not exists auditoria_reporte_idx  on public.auditoria_log (reporte_id);
create index if not exists auditoria_actor_idx    on public.auditoria_log (actor_id, ocurrido_en desc);
create index if not exists auditoria_cliente_idx  on public.auditoria_log (cliente_integracion_id);

comment on table public.auditoria_log is
  'QTPillo: registro global de actividad. A diferencia de custodia_eventos SÍ lleva ip y '
  'user_agent y por eso se anonimiza y purga por retención; NO está encadenado.';

-- Append-only con UNA excepción: anular ip y user_agent, que es lo que hace la
-- retención a los 90 días. Cualquier otro cambio se aborta. El trigger genérico no
-- sirve aquí porque bloquearía también esa anonimización, que es obligatoria por ley.
create or replace function public.auditoria_append_only()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- El DELETE existe para UNA cosa: la política de retención que elimina las entradas
  -- de más de 365 días, y corre como owner desde ejecutar_retencion(). Cualquier otro
  -- borrado se aborta. Sin esta excepción, el propio trigger impediría la retención que
  -- su mensaje anuncia, y el fallo no aparecería hasta el primer año de operación.
  if tg_op = 'DELETE' then
    if current_user <> (select t.tableowner from pg_catalog.pg_tables t
                         where t.schemaname = 'public' and t.tablename = 'auditoria_log') then
      raise exception 'mutacion_prohibida: una entrada de auditoria no se borra a mano; '
                      'solo la retencion la elimina a los 365 dias';
    end if;
    return old;
  end if;

  if new.id          is distinct from old.id
  or new.ocurrido_en is distinct from old.ocurrido_en
  or new.actor_tipo  is distinct from old.actor_tipo
  or new.actor_id    is distinct from old.actor_id
  or new.rol         is distinct from old.rol
  or new.accion      is distinct from old.accion
  or new.objeto_tipo is distinct from old.objeto_tipo
  or new.objeto_id   is distinct from old.objeto_id
  or new.reporte_id  is distinct from old.reporte_id
  or new.cliente_integracion_id is distinct from old.cliente_integracion_id
  or new.resultado   is distinct from old.resultado
  or new.duracion_ms is distinct from old.duracion_ms
  or new.detalle     is distinct from old.detalle then
    raise exception 'mutacion_prohibida: la tabla public.auditoria_log es append-only; '
                    'solo la retencion puede anular ip y user_agent';
  end if;

  -- ip y user_agent solo pueden ir a null, nunca cambiar a otro valor.
  if new.ip is not null and new.ip is distinct from old.ip then
    raise exception 'mutacion_prohibida: ip solo puede anularse, no reescribirse';
  end if;
  if new.user_agent is not null and new.user_agent is distinct from old.user_agent then
    raise exception 'mutacion_prohibida: user_agent solo puede anularse, no reescribirse';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_auditoria_append_only on public.auditoria_log;
create trigger trg_auditoria_append_only
  before update or delete on public.auditoria_log
  for each row execute function public.auditoria_append_only();

-- -----------------------------------------------------------------------------
-- v_trazabilidad — la línea de tiempo unificada del backoffice
-- -----------------------------------------------------------------------------
create or replace view public.v_trazabilidad
with (security_invoker = true) as
select
  'custodia:' || ce.id::text          as id_evento,
  'custodia'::text                    as origen,
  ce.ocurrido_en,
  ce.reporte_id,
  ce.accion::text                     as accion,
  ce.actor_tipo,
  ce.actor_id,
  ce.objeto_tipo,
  ce.objeto_id,
  ce.hash,
  ce.payload                          as detalle
from public.custodia_eventos ce
union all
select
  'auditoria:' || al.id::text,
  'auditoria'::text,
  al.ocurrido_en,
  al.reporte_id,
  al.accion,
  al.actor_tipo,
  al.actor_id,
  al.objeto_tipo,
  al.objeto_id,
  null::text,                          -- el log global NO está encadenado
  al.detalle
from public.auditoria_log al;

comment on view public.v_trazabilidad is
  'QTPillo: la columna hash vacía es la señal VISIBLE de que esa entrada no es '
  'criptográficamente verificable. Solo validador y administrador: el detalle de '
  'auditoría sí puede contener datos sensibles.';

-- -----------------------------------------------------------------------------
-- REVOKEs: la segunda barrera, por debajo de los triggers
-- -----------------------------------------------------------------------------
revoke update, delete, truncate on public.custodia_eventos from anon, authenticated, qtpillo_worker;
revoke update, delete, truncate on public.auditoria_log    from anon, authenticated, qtpillo_worker;

revoke execute on function public.emitir_custodia(uuid, public.accion_custodia,
       public.actor_tipo, uuid, text, uuid, jsonb) from public;
revoke execute on function public.firmar_evento(bigint, uuid, bytea) from public;
revoke execute on function public.custodia_encadenar() from public;
revoke execute on function public.custodia_inmutable() from public;

grant execute on function public.custodia_hash_canonico(jsonb)   to anon, authenticated, qtpillo_worker;
grant execute on function public.custodia_payload_valido(jsonb)  to anon, authenticated, qtpillo_worker;
grant execute on function public.verificar_cadena(uuid)          to anon, authenticated, qtpillo_worker;
grant execute on function public.emitir_custodia(uuid, public.accion_custodia,
      public.actor_tipo, uuid, text, uuid, jsonb) to qtpillo_worker;
grant execute on function public.firmar_evento(bigint, uuid, bytea) to qtpillo_worker;
