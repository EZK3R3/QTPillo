-- =============================================================================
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

alter table public.avisos_salientes drop constraint if exists avisos_salientes_cuerpo_esquema;
alter table public.avisos_salientes add constraint avisos_salientes_cuerpo_esquema check (extensions.json_matches_schema('{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/aviso_decision.v1.json","title":"aviso_decision.v1","description":"Aviso saliente de una decisión humana final (aprobado/rechazado/duplicado) hacia el destino configurado. Cinco bloques cerrados que declaran disponibilidad; los opcionales sin valor se omiten (nunca null). Sin motivo libre, validador, propietario, imágenes, ubicación exacta ni RUNT: additionalProperties:false es la barrera contra datos personales.","type":"object","additionalProperties":false,"required":["sobre","recomendacion","decision","vehiculo","integridad"],"properties":{"sobre":{"type":"object","additionalProperties":false,"required":["version","aviso_id","numero_expediente","estado_notificado","decidido_en"],"properties":{"version":{"const":1},"aviso_id":{"type":"string","minLength":1,"maxLength":36,"format":"uuid"},"numero_expediente":{"type":"string","minLength":1,"maxLength":15,"pattern":"^QTP-[0-9]{4}-[0-9]{6}$"},"estado_notificado":{"type":"string","enum":["aprobado","rechazado","duplicado"]},"decidido_en":{"type":"string","minLength":1,"maxLength":40,"format":"date-time"}}},"recomendacion":{"type":"object","additionalProperties":false,"required":["disponible"],"properties":{"disponible":{"type":"string","enum":["disponible","no_disponible"]},"codigo":{"type":"string","minLength":1,"maxLength":4,"pattern":"^[A-H][.][0-9]{2}$"},"literal":{"type":"string","minLength":1,"maxLength":200},"confianza":{"type":"number","minimum":0,"maximum":1},"puntaje":{"type":"number","minimum":0,"maximum":100},"banda":{"type":"string","enum":["descartar","revisar","aceptar"]},"sugerencia":{"type":"string","enum":["aprobar","rechazar","devolver","marcar_duplicado"]}}},"decision":{"type":"object","additionalProperties":false,"required":["accion","decidido_en"],"properties":{"accion":{"type":"string","enum":["aprobar","rechazar","marcar_duplicado"]},"decidido_en":{"type":"string","minLength":1,"maxLength":40,"format":"date-time"},"codigo_confirmado":{"type":"string","minLength":1,"maxLength":4,"pattern":"^[A-H][.][0-9]{2}$"},"categoria_motivo":{"type":"string","enum":["evidencia_insuficiente","fraude_sospechado","no_es_infraccion","duplicado","datos_incompletos","fuera_de_jurisdiccion","otro"]}}},"vehiculo":{"type":"object","additionalProperties":false,"required":["disponible"],"properties":{"disponible":{"type":"string","enum":["disponible","no_disponible"]},"tipo_vehiculo":{"type":"string","enum":["carro","moto","taxi","bus","camion","bicicleta","otro"]},"placa":{"type":"string","minLength":6,"maxLength":6,"pattern":"^[A-Z]{3}[0-9]{3}$"},"placa_legible":{"type":"boolean"},"marca":{"type":"string","minLength":1,"maxLength":60},"color":{"type":"string","minLength":1,"maxLength":40}}},"integridad":{"type":"object","additionalProperties":false,"required":["evento_id","secuencia","hash"],"properties":{"evento_id":{"type":"integer","minimum":0},"secuencia":{"type":"integer","minimum":0},"hash":{"type":"string","minLength":1,"maxLength":64,"pattern":"^[0-9a-f]{64}$"},"sello_estado":{"type":"string","enum":["pendiente","confirmado","no_solicitado"]},"sello_id":{"type":"string","minLength":1,"maxLength":36,"format":"uuid"}}}}}'::json, cuerpo::json));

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
  clave in ('umbrales_score', 'pesos_senales', 'umbrales_senales', 'limites_captura', 'pipeline', 'limites_ingesta', 'mapa_calor', 'metas_reto', 'dataset_limites', 'integracion_demo', 'webhook_saliente'));
alter table public.configuraciones drop constraint if exists config_webhook_saliente_esquema;
alter table public.configuraciones add constraint config_webhook_saliente_esquema check (
  clave <> 'webhook_saliente' or extensions.json_matches_schema('{"type":"object","additionalProperties":false,"required":["version","destino","timeout_ms"],"properties":{"version":{"const":1},"destino":{"type":"string","enum":["mock","real"]},"url_real":{"type":"string","minLength":8,"maxLength":2048,"pattern":"^https://"},"timeout_ms":{"const":5000}}}'::json, valor::json));
