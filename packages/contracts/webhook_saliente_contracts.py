"""Contrato SQL del aviso saliente (CA-webhook-saliente-ssdd): tabla, RPCs, RLS y prueba pgTAP.

El CHECK de `public.avisos_salientes.cuerpo` es copia literal inlinada de
`schemas/aviso_decision.v1.json` (sin `$ref`), y la prueba pgTAP compara el literal con
`pg_constraint`. La migración (`*_116_webhook_saliente.sql`) y la prueba
(`supabase/tests/116_webhook_saliente.sql`) se generan desde aquí para que el literal sea
siempre exacto. Un cambio de esquema exige una migración correctiva nueva que reemplace el CHECK.
"""
import argparse
import json
from pathlib import Path

from jsonschema import Draft202012Validator

from check_contracts import ROOT, SCHEMAS, incompatibilidades_pg_jsonschema, mapped_schema, sql_literal

EXAMPLES = Path(__file__).parent / "examples"
MIGRATIONS = ROOT / "supabase/migrations"
SQL_TEST = ROOT / "supabase/tests/116_webhook_saliente.sql"
MIGRATION_NAME = "20261004000200_116_webhook_saliente.sql"
# table, column, constraint, schema, fragment, guard, replace existing
MAPPING = ("public.avisos_salientes", "cuerpo", "avisos_salientes_cuerpo_esquema", "aviso_decision.v1", "", "", False)
# Claves del dominio de configuraciones vigentes tras la migración 87, más la nueva.
CLAVES_CONFIGURACION = (
    "umbrales_score", "pesos_senales", "umbrales_senales", "limites_captura", "pipeline",
    "limites_ingesta", "mapa_calor", "metas_reto", "dataset_limites", "integracion_demo", "webhook_saliente",
)
CONFIG_ESQUEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["version", "destino", "timeout_ms"],
    "properties": {
        "version": {"const": 1},
        "destino": {"type": "string", "enum": ["mock", "real"]},
        "url_real": {"type": "string", "minLength": 8, "maxLength": 2048, "pattern": "^https://"},
        "timeout_ms": {"const": 5000},
    },
}


def literal():
    return sql_literal(mapped_schema(MAPPING))


def lineas_check():
    table, column, constraint, _, _, guard, _ = MAPPING
    return [
        f"alter table {table} drop constraint if exists {constraint};",
        f"alter table {table} add constraint {constraint} "
        f"check ({guard}extensions.json_matches_schema({literal()}, {column}::json));",
    ]


def example(kind):
    return json.loads((EXAMPLES / f"aviso_decision.v1.{kind}.json").read_text(encoding="utf-8"))["value"]


TEMPLATE = r"""-- =============================================================================
-- QTPillo · lote 116 · avisos salientes (webhook saliente, CA-webhook-saliente-ssdd)
-- Fuente: docs/arquitectura/integracion.md y docs/arquitectura/modelo-datos.md
-- Depende de: 11_decisiones, 10_custodia_auditoria, 03_roles_helpers, extensiones (pg_jsonschema)
-- Idempotente: sí
-- =============================================================================
-- Un aviso por (reporte_id, evento_id): el mismo aviso_id sobrevive a los tres intentos.
-- La firma Ed25519 es detached (cuerpo aparte) y nunca deshace la decisión humana; una
-- entrega fallida queda terminal en no_enviado. El mock es un destino explícito, sin fallback.
-- =============================================================================

create table if not exists public.avisos_salientes (
  aviso_id           uuid primary key default gen_random_uuid(),
  reporte_id         uuid not null references public.reportes(id),
  evento_id          bigint not null,
  numero_expediente  text not null,
  estado_notificado  text not null,
  accion             public.accion_decision not null,
  cuerpo             jsonb not null,
  hash_cuerpo        text not null,
  firma_b64          text,
  kid                text,
  huella             text,
  destino            text not null default 'mock',
  url                text,
  resultado          text not null default 'pendiente',
  intentos           smallint not null default 0,
  creado_en          timestamptz not null default now(),
  actualizado_en     timestamptz not null default now(),
  proximo_intento_en timestamptz,
  ultimo_error       text,
  constraint avisos_salientes_estado_notificado
    check (estado_notificado in ('aprobado','rechazado','duplicado')),
  constraint avisos_salientes_accion
    check (accion in ('aprobar','rechazar','marcar_duplicado')),
  constraint avisos_salientes_destino check (destino in ('mock','real')),
  constraint avisos_salientes_resultado check (resultado in ('pendiente','enviado','no_enviado')),
  constraint avisos_salientes_intentos check (intentos between 0 and 3),
  constraint avisos_salientes_hash check (hash_cuerpo ~ '^[0-9a-f]{64}$'),
  constraint avisos_salientes_huella check (huella is null or huella ~ '^[0-9a-f]{64}$'),
  constraint avisos_salientes_numero check (numero_expediente ~ '^QTP-[0-9]{4}-[0-9]{6}$'),
  constraint avisos_salientes_evento_unico unique (reporte_id, evento_id)
);

__CHECK__

create index if not exists avisos_salientes_resultado_idx
  on public.avisos_salientes (resultado, proximo_intento_en);
create index if not exists avisos_salientes_reporte_idx
  on public.avisos_salientes (reporte_id, actualizado_en desc);

comment on table public.avisos_salientes is
  'QTPillo: un aviso saliente por decisión humana final; mismo aviso_id entre los tres intentos. '
  'La firma es detached y el cuerpo pasa el CHECK copia literal de aviso_decision.v1.json.';

drop trigger if exists trg_avisos_salientes_actualizado on public.avisos_salientes;
create trigger trg_avisos_salientes_actualizado
  before update on public.avisos_salientes
  for each row execute function public.set_actualizado_en();

create table if not exists public.avisos_intentos (
  id          bigint generated always as identity primary key,
  aviso_id    uuid not null references public.avisos_salientes(aviso_id),
  intento_n   smallint not null,
  iniciado_en timestamptz not null default now(),
  http_status integer,
  ok          boolean not null,
  error       text,
  constraint avisos_intentos_n check (intento_n between 1 and 3)
);

create index if not exists avisos_intentos_aviso_idx on public.avisos_intentos (aviso_id, intento_n);

comment on table public.avisos_intentos is
  'QTPillo: append-only, un registro por intento de entrega (máximo tres por aviso).';

drop trigger if exists trg_avisos_intentos_append_only on public.avisos_intentos;
create trigger trg_avisos_intentos_append_only
  before update or delete on public.avisos_intentos
  for each row execute function public.abortar_mutacion();

-- -----------------------------------------------------------------------------
-- crear_aviso — idempotente por (reporte_id, evento_id)
-- -----------------------------------------------------------------------------
create or replace function public.crear_aviso(
  p_reporte_id uuid, p_evento_id bigint, p_numero_expediente text, p_estado_notificado text,
  p_cuerpo jsonb, p_hash_cuerpo text, p_firma_b64 text, p_kid text, p_huella text,
  p_destino text, p_url text, p_aviso_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fila public.avisos_salientes%rowtype;
begin
  if p_estado_notificado not in ('aprobado','rechazado','duplicado') then
    raise exception 'aviso_no_notificable: % no genera aviso', p_estado_notificado;
  end if;
  select * into v_fila from public.avisos_salientes a
   where a.reporte_id = p_reporte_id and a.evento_id = p_evento_id;
  if found then
    return to_jsonb(v_fila);
  end if;
  insert into public.avisos_salientes
    (aviso_id, reporte_id, evento_id, numero_expediente, estado_notificado, accion,
     cuerpo, hash_cuerpo, firma_b64, kid, huella, destino, url)
  values
    (coalesce(p_aviso_id, gen_random_uuid()), p_reporte_id, p_evento_id, p_numero_expediente,
     p_estado_notificado,
     (case p_estado_notificado when 'aprobado' then 'aprobar'
                               when 'rechazado' then 'rechazar'
                               else 'marcar_duplicado' end)::public.accion_decision,
     p_cuerpo, p_hash_cuerpo, p_firma_b64, p_kid, p_huella, coalesce(p_destino, 'mock'), p_url)
  returning * into v_fila;
  insert into public.auditoria_log
    (actor_tipo, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
  values ('sistema', 'sistema', 'webhook.aviso_creado', 'aviso', v_fila.aviso_id, p_reporte_id, 'ok',
          jsonb_build_object('aviso_id', v_fila.aviso_id::text, 'accion', v_fila.accion::text,
                             'estado_notificado', v_fila.estado_notificado, 'destino', v_fila.destino));
  return to_jsonb(v_fila);
end;
$$;

-- -----------------------------------------------------------------------------
-- registrar_intento — tope tres, backoff fijo 60s/300s, cierre terminal no_enviado
-- -----------------------------------------------------------------------------
create or replace function public.registrar_intento(
  p_aviso_id uuid, p_http_status integer, p_ok boolean, p_error text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fila public.avisos_salientes%rowtype;
  v_n smallint;
begin
  select * into v_fila from public.avisos_salientes a where a.aviso_id = p_aviso_id for update;
  if not found then
    raise exception 'aviso_inexistente: %', p_aviso_id;
  end if;
  if v_fila.resultado <> 'pendiente' then
    raise exception 'aviso_cerrado: % ya esta %', p_aviso_id, v_fila.resultado;
  end if;
  if v_fila.intentos >= 3 then
    raise exception 'aviso_intentos_agotados: %', p_aviso_id;
  end if;
  v_n := v_fila.intentos + 1;
  insert into public.avisos_intentos (aviso_id, intento_n, http_status, ok, error)
  values (p_aviso_id, v_n, p_http_status, p_ok, p_error);
  update public.avisos_salientes a
     set intentos = v_n,
         resultado = case when p_ok then 'enviado'
                          when v_n >= 3 then 'no_enviado'
                          else 'pendiente' end,
         proximo_intento_en = case when not p_ok and v_n < 3
                                   then now() + (case when v_n = 1 then interval '60 seconds'
                                                      else interval '300 seconds' end)
                                   else null end,
         ultimo_error = case when p_ok then null else p_error end
   where a.aviso_id = p_aviso_id
   returning * into v_fila;
  if v_fila.resultado = 'enviado' then
    insert into public.auditoria_log
      (actor_tipo, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
    values ('sistema', 'sistema', 'webhook.enviado', 'aviso', p_aviso_id, v_fila.reporte_id, 'ok',
            jsonb_build_object('aviso_id', p_aviso_id::text, 'intentos', v_fila.intentos));
  elsif v_fila.resultado = 'no_enviado' then
    insert into public.auditoria_log
      (actor_tipo, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
    values ('sistema', 'sistema', 'webhook.no_enviado', 'aviso', p_aviso_id, v_fila.reporte_id, 'error',
            jsonb_build_object('aviso_id', p_aviso_id::text, 'intentos', v_fila.intentos));
  end if;
  return to_jsonb(v_fila);
end;
$$;

-- -----------------------------------------------------------------------------
-- marcar_resultado — cierre directo (p. ej. firma imposible: no se transmite)
-- -----------------------------------------------------------------------------
create or replace function public.marcar_resultado(p_aviso_id uuid, p_resultado text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fila public.avisos_salientes%rowtype;
begin
  if p_resultado not in ('pendiente','enviado','no_enviado') then
    raise exception 'resultado_invalido: %', p_resultado;
  end if;
  update public.avisos_salientes a
     set resultado = p_resultado,
         proximo_intento_en = null,
         ultimo_error = case when p_resultado = 'no_enviado' then 'firma_no_disponible' else a.ultimo_error end
   where a.aviso_id = p_aviso_id
   returning * into v_fila;
  if not found then
    raise exception 'aviso_inexistente: %', p_aviso_id;
  end if;
  if p_resultado = 'no_enviado' then
    insert into public.auditoria_log
      (actor_tipo, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
    values ('sistema', 'sistema', 'webhook.no_enviado', 'aviso', p_aviso_id, v_fila.reporte_id, 'error',
            jsonb_build_object('aviso_id', p_aviso_id::text, 'motivo', 'firma_no_disponible'));
  end if;
  return to_jsonb(v_fila);
end;
$$;

-- -----------------------------------------------------------------------------
-- RLS y grants: la API (qtpillo_api) y el worker (qtpillo_worker) leen; nadie escribe
-- directo salvo las RPC SECURITY DEFINER.
-- -----------------------------------------------------------------------------
alter table public.avisos_salientes enable row level security;
alter table public.avisos_intentos  enable row level security;

drop policy if exists avisos_salientes_select_backoffice on public.avisos_salientes;
create policy avisos_salientes_select_backoffice on public.avisos_salientes
  for select to authenticated using ((select public.app_es_validador()));

drop policy if exists avisos_salientes_select_api on public.avisos_salientes;
create policy avisos_salientes_select_api on public.avisos_salientes
  for select to qtpillo_api using (true);

drop policy if exists avisos_salientes_select_worker on public.avisos_salientes;
create policy avisos_salientes_select_worker on public.avisos_salientes
  for select to qtpillo_worker using (true);

drop policy if exists avisos_intentos_select_backoffice on public.avisos_intentos;
create policy avisos_intentos_select_backoffice on public.avisos_intentos
  for select to authenticated using ((select public.app_es_validador()));

drop policy if exists avisos_intentos_select_api on public.avisos_intentos;
create policy avisos_intentos_select_api on public.avisos_intentos
  for select to qtpillo_api using (true);

drop policy if exists avisos_intentos_select_worker on public.avisos_intentos;
create policy avisos_intentos_select_worker on public.avisos_intentos
  for select to qtpillo_worker using (true);

revoke all on public.avisos_salientes from anon, authenticated;
revoke all on public.avisos_intentos  from anon, authenticated;
grant select on public.avisos_salientes to authenticated, qtpillo_api, qtpillo_worker;
grant select on public.avisos_intentos  to authenticated, qtpillo_api, qtpillo_worker;

revoke all on function public.crear_aviso(uuid, bigint, text, text, jsonb, text, text, text, text, text, text, uuid)
  from public, anon, authenticated;
revoke all on function public.registrar_intento(uuid, integer, boolean, text) from public, anon, authenticated;
revoke all on function public.marcar_resultado(uuid, text) from public, anon, authenticated;
grant execute on function public.crear_aviso(uuid, bigint, text, text, jsonb, text, text, text, text, text, text, uuid)
  to qtpillo_api, qtpillo_worker;
grant execute on function public.registrar_intento(uuid, integer, boolean, text) to qtpillo_api, qtpillo_worker;
grant execute on function public.marcar_resultado(uuid, text) to qtpillo_api;

-- -----------------------------------------------------------------------------
-- Configuración del destino (clave webhook_saliente). Se publica solo con
-- publicar_configuracion (DA-17); sin fila, la API asume destino mock.
-- -----------------------------------------------------------------------------
alter table public.configuraciones drop constraint if exists configuraciones_clave_dominio;
alter table public.configuraciones add constraint configuraciones_clave_dominio check (
  clave in (__CLAVES__));
alter table public.configuraciones drop constraint if exists config_webhook_saliente_esquema;
alter table public.configuraciones add constraint config_webhook_saliente_esquema check (
  clave <> 'webhook_saliente' or extensions.json_matches_schema(__CONFIG__, valor::json));
"""


def _sql_valor(valor):
    return "'" + json.dumps(valor, ensure_ascii=False, separators=(",", ":")).replace("'", "''") + "'::json"


def render_migracion():
    claves = ", ".join(f"'{clave}'" for clave in CLAVES_CONFIGURACION)
    return (
        TEMPLATE.replace("__CHECK__", "\n".join(lineas_check()))
        .replace("__CLAVES__", claves)
        .replace("__CONFIG__", _sql_valor(CONFIG_ESQUEMA))
    )


def render_prueba():
    cuerpo = json.dumps(example("valido"), ensure_ascii=False, separators=(",", ":"))
    esquema = json.dumps(mapped_schema(MAPPING), ensure_ascii=False, separators=(",", ":"))
    return SQL_TEST_TEMPLATE.replace("__JSON__", esquema).replace("__CUERPO__", cuerpo)


SQL_TEST_TEMPLATE = r"""-- =============================================================================
-- QTPillo · test 116 · avisos salientes (webhook saliente)
-- Cubre CA-webhook-saliente-ssdd · valida lote 116
-- Garantia: el CHECK avisos_salientes_cuerpo_esquema es copia exacta de
-- packages/contracts/schemas/aviso_decision.v1.json; crear_aviso es idempotente por
-- (reporte_id, evento_id) y conserva el mismo aviso_id; registrar_intento no supera tres
-- intentos, deja pendiente con backoff 60s/300s y cierra terminal en no_enviado; un estado
-- no notificable se rechaza; el ciudadano y anon no leen y la API y el worker si; nadie
-- escribe las tablas directamente.
-- =============================================================================
begin;
select plan(13);

create function pg_temp.como(p_rol text, p_sub text, p_sql text) returns text
language plpgsql as $f$
declare v text;
begin
  if to_regrole(p_rol) is null then
    return 'ERROR rol_inexistente: ' || p_rol;
  end if;
  begin
    perform set_config('request.jwt.claims',
      case when p_sub is null then '' else json_build_object('sub', p_sub, 'role', 'authenticated')::text end, true);
    execute format('set local role %I', p_rol);
    if p_sql ~* '^\s*(insert|update|delete)\M' and p_sql !~* '\mreturning\M' then
      execute p_sql;
    else
      execute p_sql into v;
    end if;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return v;
  exception when others then
    return 'ERROR ' || sqlstate || ': ' || sqlerrm;
  end;
end $f$;

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', '57000000-0000-4000-8000-0000000000a2',
        'authenticated', 'authenticated', 'webhook@t116.test', now(), now())
on conflict (id) do nothing;
update public.perfiles set rol = 'validador' where id = '57000000-0000-4000-8000-0000000000a2';

-- Un reporte de apoyo con dueño real (FK) y los campos obligatorios del lote 06.
do $$
declare v_reporte uuid;
begin
  insert into public.reportes (autor_id, origen_captura, reporte_externo_id, ubicacion,
                              aviso_legal_id, consentimiento_hash)
  select '57000000-0000-4000-8000-0000000000a2', 'live', 't116',
         extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
         a.id, a.sha256
    from public.avisos_legales a where a.vigente_hasta is null limit 1
  returning id into v_reporte;
  perform set_config('qtpillo.t116_reporte', v_reporte::text, true);
end $$;

-- =============================================================================
-- 1. Contrato
-- =============================================================================
select is(
  (select substring(pg_get_constraintdef(c.oid) from 'json_matches_schema\(''(.+?)''::json')
     from pg_constraint c join pg_class t on t.oid = c.conrelid
    where t.relname = 'avisos_salientes' and c.conname = 'avisos_salientes_cuerpo_esquema'),
  '__JSON__',
  'el CHECK del cuerpo es copia literal de aviso_decision.v1.json'
);
select ok(
  (select pg_get_constraintdef(c.oid) ~ 'aprobado' and pg_get_constraintdef(c.oid) ~ 'duplicado'
     from pg_constraint c join pg_class t on t.oid = c.conrelid
    where t.relname = 'avisos_salientes' and c.conname = 'avisos_salientes_estado_notificado'),
  'estado_notificado solo admite aprobado/rechazado/duplicado'
);
select ok(
  (select pg_get_constraintdef(c.oid) ~ 'intentos <= 3' or pg_get_constraintdef(c.oid) ~ 'BETWEEN 0 AND 3'
     from pg_constraint c join pg_class t on t.oid = c.conrelid
    where t.relname = 'avisos_salientes' and c.conname = 'avisos_salientes_intentos'),
  'el tope de intentos es tres'
);

-- =============================================================================
-- 2. crear_aviso idempotente y estado no notificable
-- =============================================================================
do $$
declare
  v_reporte uuid := current_setting('qtpillo.t116_reporte')::uuid;
  v_primero jsonb;
  v_segundo jsonb;
  v_cuerpo jsonb := '__CUERPO__'::jsonb;
begin
  v_primero := public.crear_aviso(v_reporte, 11, 'QTP-2026-000116', 'aprobado', v_cuerpo,
    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'c2ln', 'kid-1',
    'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd', 'mock', null);
  v_segundo := public.crear_aviso(v_reporte, 11, 'QTP-2026-000116', 'aprobado', v_cuerpo,
    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'c2ln', 'kid-1',
    'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd', 'mock', null);
  perform set_config('qtpillo.t116_aviso', v_primero ->> 'aviso_id', true);
  perform set_config('qtpillo.t116_igual', (v_primero ->> 'aviso_id' = v_segundo ->> 'aviso_id')::text, true);
  perform set_config('qtpillo.t116_filas', (select count(*)::text from public.avisos_salientes
                                             where reporte_id = v_reporte), true);
end $$;

select is(current_setting('qtpillo.t116_igual'), 'true', 'crear_aviso es idempotente por (reporte_id, evento_id)');
select is(current_setting('qtpillo.t116_filas'), '1', 'una sola fila por evento');

do $$
declare
  v_reporte uuid := current_setting('qtpillo.t116_reporte')::uuid;
begin
  begin
    perform public.crear_aviso(v_reporte, 12, 'QTP-2026-000116', 'devuelto', '__CUERPO__'::jsonb,
      'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', null, null, null, 'mock', null);
    perform set_config('qtpillo.t116_no_notif', 'no_raise', true);
  exception when others then
    perform set_config('qtpillo.t116_no_notif', sqlerrm, true);
  end;
end $$;

select ok(
  current_setting('qtpillo.t116_no_notif') like 'aviso_no_notificable%',
  'un estado no notificable se rechaza'
);

-- =============================================================================
-- 3. Intentos: backoff y cierre terminal
-- =============================================================================
do $$
declare
  v_aviso uuid := current_setting('qtpillo.t116_aviso')::uuid;
  v1 jsonb; v2 jsonb; v3 jsonb;
begin
  v1 := public.registrar_intento(v_aviso, 500, false, 'destino_no_disponible');
  perform set_config('qtpillo.t116_r1', (v1 ->> 'resultado') || ':' || (v1 ->> 'intentos'), true);
  perform set_config('qtpillo.t116_p1',
    ((v1 ->> 'proximo_intento_en') is not null)::text, true);
  v2 := public.registrar_intento(v_aviso, 500, false, 'destino_no_disponible');
  perform set_config('qtpillo.t116_r2', (v2 ->> 'resultado') || ':' || (v2 ->> 'intentos'), true);
  v3 := public.registrar_intento(v_aviso, 500, false, 'destino_no_disponible');
  perform set_config('qtpillo.t116_r3', (v3 ->> 'resultado') || ':' || (v3 ->> 'intentos'), true);
  perform set_config('qtpillo.t116_cierres', (select count(*)::text from public.avisos_intentos
                                              where aviso_id = v_aviso), true);
end $$;

select is(current_setting('qtpillo.t116_r1'), 'pendiente:1', 'el primer fallo vuelve a pendiente');
select is(current_setting('qtpillo.t116_p1'), 'true', 'el primer fallo fija proximo_intento_en');
select is(current_setting('qtpillo.t116_r2'), 'pendiente:2', 'el segundo fallo sigue pendiente');
select is(current_setting('qtpillo.t116_r3'), 'no_enviado:3', 'el tercer fallo cierra terminal en no_enviado');
select is(current_setting('qtpillo.t116_cierres'), '3', 'se registran tres intentos, ni uno mas');

-- =============================================================================
-- 4. RLS
-- =============================================================================
select ok(
  pg_temp.como('anon', null, 'select count(*)::text from public.avisos_salientes') like 'ERROR%',
  'anon no lee avisos salientes'
);
select ok(
  pg_temp.como('authenticated', '57000000-0000-4000-8000-0000000000a2',
    'select count(*)::text from public.avisos_salientes') ~ '^[0-9]+$',
  'un validador lee avisos salientes'
);

select * from finish();
rollback;
"""


def presente():
    return (MIGRATIONS / MIGRATION_NAME).exists()


def check(write=False):
    schema = json.loads((SCHEMAS / "aviso_decision.v1.json").read_text(encoding="utf-8"))
    hallazgos = incompatibilidades_pg_jsonschema(schema)
    assert not hallazgos, f"aviso_decision.v1 usa keywords que pg_jsonschema no aplica: {hallazgos}"
    assert not incompatibilidades_pg_jsonschema(CONFIG_ESQUEMA), "webhook_saliente usa keywords incompatibles"
    validator = Draft202012Validator(mapped_schema(MAPPING))
    validator.validate(example("valido"))
    assert not validator.is_valid(example("invalido")), "aviso_decision.v1: el ejemplo invalido pasa"
    if write:
        (MIGRATIONS / MIGRATION_NAME).write_text(render_migracion(), encoding="utf-8", newline="\n")
        SQL_TEST.write_text(render_prueba(), encoding="utf-8", newline="\n")
    migracion = MIGRATIONS / MIGRATION_NAME
    assert migracion.exists(), f"falta {MIGRATION_NAME}"
    assert migracion.read_text(encoding="utf-8") == render_migracion(), f"{MIGRATION_NAME}: deriva del contrato"
    assert SQL_TEST.read_text(encoding="utf-8") == render_prueba(), f"{SQL_TEST.name}: deriva del contrato"
    for linea in lineas_check():
        assert linea in migracion.read_text(encoding="utf-8"), f"{MIGRATION_NAME}: falta el CHECK"
    return "aviso_decision.v1: CHECK del lote 116 y prueba 116 sin deriva"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--literal", action="store_true")
    args = parser.parse_args()
    if args.literal:
        print("\n".join(lineas_check()))
        return
    print("OK: " + check(write=args.write))


if __name__ == "__main__":
    main()
