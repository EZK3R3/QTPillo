-- QTPillo · migración 66 · datos y gobierno del productor remoto de IA generada
-- Forward-only: no toca los snapshots 09/26/62-65.
begin;

-- -----------------------------------------------------------------------------
-- 1. Autorización enriquecida del proveedor remoto
-- -----------------------------------------------------------------------------
alter table public.dataset_proveedores_remotos
  add column if not exists destino_base_url text;
alter table public.dataset_proveedores_remotos
  add column if not exists retencion_modo text;
alter table public.dataset_proveedores_remotos
  add column if not exists retencion_dias integer not null default 0;
alter table public.dataset_proveedores_remotos
  add column if not exists retencion_vigencia date;

alter table public.dataset_proveedores_remotos
  drop constraint if exists dataset_proveedores_destino_https;
alter table public.dataset_proveedores_remotos
  add constraint dataset_proveedores_destino_https check (
    destino_base_url is null or destino_base_url ~ '^https://[^[:space:]]+$');
alter table public.dataset_proveedores_remotos
  drop constraint if exists dataset_proveedores_retencion_modo;
alter table public.dataset_proveedores_remotos
  add constraint dataset_proveedores_retencion_modo check (
    retencion_modo is null or retencion_modo in ('api','zdr_contrato'));
alter table public.dataset_proveedores_remotos
  drop constraint if exists dataset_proveedores_retencion_dias;
alter table public.dataset_proveedores_remotos
  add constraint dataset_proveedores_retencion_dias check (
    retencion_dias >= 0 and retencion_dias <= 365);

-- -----------------------------------------------------------------------------
-- 2. Transferencias: contexto, reserva previa y cierre único
-- -----------------------------------------------------------------------------
alter table public.dataset_transferencias
  add column if not exists contexto text;
alter table public.dataset_transferencias
  add column if not exists autorizacion_snapshot jsonb;
alter table public.dataset_transferencias
  add column if not exists servicio text;
alter table public.dataset_transferencias
  add column if not exists modelo text;
alter table public.dataset_transferencias
  add column if not exists revision text;
alter table public.dataset_transferencias
  add column if not exists prompt text;
alter table public.dataset_transferencias
  add column if not exists datos_transferidos text[];
alter table public.dataset_transferencias
  add column if not exists reservado_en timestamptz;
alter table public.dataset_transferencias
  add column if not exists cerrado_en timestamptz;

alter table public.dataset_transferencias
  drop constraint if exists dataset_transferencias_resultado;
alter table public.dataset_transferencias
  add constraint dataset_transferencias_resultado check (
    resultado in ('iniciada','exito','fallo','abstencion'));
alter table public.dataset_transferencias
  drop constraint if exists dataset_transferencias_contexto;
alter table public.dataset_transferencias
  add constraint dataset_transferencias_contexto check (
    contexto is null or contexto in ('corrida','benchmark','smoke'));
alter table public.dataset_transferencias
  drop constraint if exists dataset_transferencias_cierre;
alter table public.dataset_transferencias
  add constraint dataset_transferencias_cierre check (
    (resultado = 'iniciada' and cerrado_en is null)
    or (resultado <> 'iniciada' and cerrado_en is not null));

create unique index if not exists dataset_transferencias_abierta_uq
  on public.dataset_transferencias (muestra_id, servicio, modelo, revision, prompt)
  where resultado = 'iniciada';

-- -----------------------------------------------------------------------------
-- 3. Aceptación de smoke por combinación proveedor/servicio/modelo/revisión
-- -----------------------------------------------------------------------------
create table if not exists public.dataset_proveedores_aceptacion (
  id                uuid primary key default gen_random_uuid(),
  proveedor_id      uuid not null references public.dataset_proveedores_remotos(id),
  servicio          text not null,
  modelo            text not null,
  revision          text not null,
  prompt            text not null,
  imagen_sha256     text not null,
  transferencia_id  uuid references public.dataset_transferencias(id),
  aceptado_en       timestamptz not null default now(),
  revocado_en       timestamptz,

  constraint dataset_aceptacion_sha check (imagen_sha256 ~ '^[0-9a-f]{64}$'),
  constraint dataset_aceptacion_identidad_uq
    unique (proveedor_id, servicio, modelo, revision, prompt)
);

create index if not exists dataset_aceptacion_vigente_idx
  on public.dataset_proveedores_aceptacion (proveedor_id, servicio, modelo, revision, prompt)
  where revocado_en is null;

alter table public.dataset_proveedores_aceptacion enable row level security;

-- -----------------------------------------------------------------------------
-- 4. Caché reproducible por original + proveedor + modelo + revisión + prompt
-- -----------------------------------------------------------------------------
create table if not exists public.cache_ia_generada (
  id              uuid primary key default gen_random_uuid(),
  sha256_original text not null,
  proveedor_id    uuid not null references public.dataset_proveedores_remotos(id),
  servicio        text not null,
  modelo          text not null,
  revision        text not null,
  prompt          text not null,
  estado          text not null,
  clasificacion   text,
  indicador       numeric(6,5),
  confianza       numeric(6,5),
  creado_en       timestamptz not null default now(),

  constraint cache_ia_sha check (sha256_original ~ '^[0-9a-f]{64}$'),
  constraint cache_ia_estado check (estado in ('evaluada','abstencion')),
  constraint cache_ia_clasificacion check (
    (estado = 'evaluada' and clasificacion in ('ia_generada','no_ia')
     and indicador is not null and indicador between 0 and 1
     and confianza is not null and confianza between 0 and 1)
    or (estado = 'abstencion' and clasificacion is null
        and indicador is null and confianza is null)),
  constraint cache_ia_identidad_uq
    unique (sha256_original, servicio, modelo, revision, prompt)
);

alter table public.cache_ia_generada enable row level security;

-- -----------------------------------------------------------------------------
-- 5. Etiquetas IA generada en dataset_muestras (cerradas)
-- -----------------------------------------------------------------------------
alter table public.dataset_muestras
  add column if not exists etiquetas_ia_generada jsonb;
alter table public.dataset_muestras
  drop constraint if exists dataset_etiquetas_ia_generada_esquema;
alter table public.dataset_muestras
  add constraint dataset_etiquetas_ia_generada_esquema check (
    etiquetas_ia_generada is null or extensions.json_matches_schema(
      '{"type":"object","additionalProperties":false,"properties":{
        "generador":{"type":"string","maxLength":80},
        "procedencia":{"type":"string","maxLength":80},
        "variantes":{"type":"array","maxItems":4,"items":{"enum":["recompresion","redimensionado","edicion_convencional","recaptura"]}}}}'::json,
      etiquetas_ia_generada::json)
  );

-- -----------------------------------------------------------------------------
-- 6. Registro de los dos candidatos cerrados
-- -----------------------------------------------------------------------------
insert into public.modelos_ia
  (clave, nombre, proveedor, tipo, version, prompt_version, licencia, parametros)
values
  ('innti-dev', 'Productor remoto de indicios IA (innti-dev)', 'innti', 'detector_ia',
   'innti-dev+prompt:ia-generada.v1', 'ia-generada.v1', 'comercial',
   '{"modo":"shadow","openai_compatible":true,"temperature":0,"max_tokens":128,"prompt_version":"ia-generada.v1","timeout_ms_por_evidencia":10000,"timeout_ms_corrida":30000}'::jsonb),
  ('deepseek-v4-flash-vision-exp', 'Baseline remoto DeepSeek Vision', 'opencode-go',
   'detector_ia', 'deepseek-v4-flash-vision-exp+prompt:ia-generada.v1',
   'ia-generada.v1', 'comercial',
   '{"modo":"shadow","openai_compatible":true,"temperature":0,"max_tokens":128,"prompt_version":"ia-generada.v1","costo_entrada_usd_mtok":0.30,"costo_salida_usd_mtok":1.20,"zdr_vigencia":"2026-09-30"}'::jsonb)
on conflict (clave) do update set
  nombre = excluded.nombre, proveedor = excluded.proveedor, version = excluded.version,
  prompt_version = excluded.prompt_version, licencia = excluded.licencia,
  parametros = excluded.parametros, activo = true;

-- -----------------------------------------------------------------------------
-- 7. RPCs de gobierno (solo qtpillo_worker)
-- -----------------------------------------------------------------------------
create or replace function public.autorizar_proveedor_ia_generada(
  p_nombre text, p_proposito text, p_destino_base_url text, p_datos text[],
  p_retencion_modo text, p_retencion_dias integer, p_retencion_vigencia date,
  p_limite_costo_usd numeric, p_limite_segundos integer, p_autorizado_por uuid
) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if p_nombre is null or p_nombre = '' then
    raise exception using errcode = '22023', message = 'proveedor_ia_invalido: nombre requerido';
  end if;
  if p_destino_base_url is null or p_destino_base_url !~ '^https://[^[:space:]]+$' then
    raise exception using errcode = '22023', message = 'proveedor_ia_invalido: destino HTTPS requerido';
  end if;
  if p_datos is null or 'imagen_original' = any(p_datos) then
    if p_retencion_modo not in ('api','zdr_contrato') or p_retencion_dias is null then
      raise exception using errcode = '22023', message = 'proveedor_ia_invalido: retencion requerida';
    end if;
    if p_retencion_modo = 'zdr_contrato' and p_retencion_dias <> 0 then
      raise exception using errcode = '22023', message = 'proveedor_ia_invalido: zdr exige retencion cero';
    end if;
    if p_retencion_vigencia is null then
      raise exception using errcode = '22023', message = 'proveedor_ia_invalido: vigencia requerida';
    end if;
  end if;
  insert into public.dataset_proveedores_remotos
    (nombre, autorizado, proposito, datos_transferidos, condiciones_retencion,
     limite_costo_usd, limite_segundos, autorizado_por, autorizado_en,
     destino_base_url, retencion_modo, retencion_dias, retencion_vigencia)
  values
    (p_nombre, true, p_proposito, coalesce(p_datos, array[]::text[]),
     'retencion ' || coalesce(p_retencion_modo, 'api') || ' ' || coalesce(p_retencion_dias, 0) || 'd',
     coalesce(p_limite_costo_usd, 0), coalesce(p_limite_segundos, 300), p_autorizado_por, now(),
     p_destino_base_url, p_retencion_modo, coalesce(p_retencion_dias, 0), p_retencion_vigencia)
  on conflict (nombre) do update set
    autorizado = true, proposito = excluded.proposito,
    datos_transferidos = excluded.datos_transferidos,
    condiciones_retencion = excluded.condiciones_retencion,
    limite_costo_usd = excluded.limite_costo_usd,
    limite_segundos = excluded.limite_segundos,
    autorizado_por = excluded.autorizado_por, autorizado_en = now(),
    destino_base_url = excluded.destino_base_url, retencion_modo = excluded.retencion_modo,
    retencion_dias = excluded.retencion_dias, retencion_vigencia = excluded.retencion_vigencia
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.autorizar_proveedor_ia_generada(text,text,text,text[],text,integer,date,numeric,integer,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.autorizar_proveedor_ia_generada(text,text,text,text[],text,integer,date,numeric,integer,uuid)
  to qtpillo_worker;

create or replace function public.registrar_aceptacion_proveedor(
  p_proveedor_id uuid, p_servicio text, p_modelo text, p_revision text, p_prompt text,
  p_imagen_sha256 text, p_transferencia_id uuid
) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if p_imagen_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'aceptacion_invalida: sha256 requerido';
  end if;
  if not exists (
    select 1 from public.dataset_proveedores_remotos
     where id = p_proveedor_id and autorizado
       and destino_base_url ~ '^https://[^[:space:]]+$') then
    raise exception using errcode = '22023', message = 'aceptacion_invalida: proveedor no autorizado';
  end if;
  insert into public.dataset_proveedores_aceptacion
    (proveedor_id, servicio, modelo, revision, prompt, imagen_sha256, transferencia_id)
  values (p_proveedor_id, p_servicio, p_modelo, p_revision, p_prompt, p_imagen_sha256, p_transferencia_id)
  on conflict (proveedor_id, servicio, modelo, revision, prompt) do update set
    imagen_sha256 = excluded.imagen_sha256,
    transferencia_id = excluded.transferencia_id,
    aceptado_en = now(), revocado_en = null
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.registrar_aceptacion_proveedor(uuid,text,text,text,text,text,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.registrar_aceptacion_proveedor(uuid,text,text,text,text,text,uuid)
  to qtpillo_worker;

create or replace function public.reservar_transferencia_ia_generada(
  p_version text, p_proveedor_nombre text, p_contexto text, p_muestra_id uuid,
  p_servicio text, p_modelo text, p_revision text, p_prompt text,
  p_costo_estimado numeric, p_datos text[]
) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_prov public.dataset_proveedores_remotos%rowtype;
  v_version uuid;
  v_id uuid;
  v_tiene_original boolean := coalesce('imagen_original' = any(p_datos), false);
begin
  if p_contexto not in ('corrida','benchmark','smoke') then
    raise exception using errcode = '22023', message = 'transferencia_ia_invalida: contexto invalido';
  end if;
  select * into v_prov from public.dataset_proveedores_remotos
   where nombre = p_proveedor_nombre and autorizado;
  if not found then
    raise exception using errcode = '22023', message = 'transferencia_ia_invalida: proveedor_no_autorizado';
  end if;
  if v_prov.destino_base_url is null or v_prov.destino_base_url !~ '^https://[^[:space:]]+$' then
    raise exception using errcode = '22023', message = 'transferencia_ia_invalida: destino_no_https';
  end if;
  if v_tiene_original then
    if v_prov.retencion_modo not in ('api','zdr_contrato') then
      raise exception using errcode = '22023', message = 'transferencia_ia_invalida: retencion_no_verificada';
    end if;
    if v_prov.retencion_vigencia is not null and v_prov.retencion_vigencia < current_date then
      raise exception using errcode = '22023', message = 'transferencia_ia_invalida: retencion_vencida';
    end if;
    if not exists (
      select 1 from public.dataset_proveedores_aceptacion
       where proveedor_id = v_prov.id and servicio = p_servicio and modelo = p_modelo
         and revision = p_revision and prompt = p_prompt and revocado_en is null) then
      raise exception using errcode = '22023', message = 'transferencia_ia_invalida: aceptacion_pendiente';
    end if;
  end if;
  if p_costo_estimado is not null and p_costo_estimado > v_prov.limite_costo_usd then
    raise exception using errcode = '22023', message = 'transferencia_ia_invalida: presupuesto_excedido';
  end if;
  select id into v_version from public.dataset_versiones where clave = p_version;
  if v_version is null then
    raise exception using errcode = '22023', message = 'transferencia_ia_invalida: version_inexistente';
  end if;
  insert into public.dataset_transferencias
    (version_id, proveedor_id, muestra_id, resultado, reservado_en, contexto,
     autorizacion_snapshot, servicio, modelo, revision, prompt, datos_transferidos)
  values
    (v_version, v_prov.id, p_muestra_id, 'iniciada', now(), p_contexto,
     to_jsonb(v_prov), p_servicio, p_modelo, p_revision, p_prompt, p_datos)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.reservar_transferencia_ia_generada(text,text,text,uuid,text,text,text,text,numeric,text[])
  from public, anon, authenticated, service_role;
grant execute on function public.reservar_transferencia_ia_generada(text,text,text,uuid,text,text,text,text,numeric,text[])
  to qtpillo_worker;

create or replace function public.cerrar_transferencia_ia_generada(
  p_id uuid, p_resultado text, p_volumen_bytes bigint, p_costo_usd numeric,
  p_eliminacion_verificada boolean
) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_tx public.dataset_transferencias%rowtype;
  v_snapshot jsonb;
begin
  select * into v_tx from public.dataset_transferencias where id = p_id for update;
  if not found then
    raise exception using errcode = '22023', message = 'cierre_ia_invalido: transferencia_inexistente';
  end if;
  if v_tx.resultado <> 'iniciada' then
    raise exception using errcode = '22023', message = 'cierre_ia_invalido: cierre_unico';
  end if;
  if p_resultado not in ('exito','fallo','abstencion') then
    raise exception using errcode = '22023', message = 'cierre_ia_invalido: resultado_invalido';
  end if;
  if coalesce(p_volumen_bytes, 0) < 0 or coalesce(p_costo_usd, 0) < 0 then
    raise exception using errcode = '22023', message = 'cierre_ia_invalido: montos_invalidos';
  end if;
  v_snapshot := v_tx.autorizacion_snapshot;
  if v_snapshot is not null
     and (v_snapshot ->> 'limite_costo_usd')::numeric < coalesce(p_costo_usd, 0) then
    raise exception using errcode = '22023', message = 'cierre_ia_invalido: costo_excedido';
  end if;
  if p_resultado = 'exito' and not coalesce(p_eliminacion_verificada, false) then
    if not (v_snapshot ->> 'retencion_modo' = 'zdr_contrato'
            and (v_snapshot ->> 'retencion_dias')::integer = 0) then
      raise exception using errcode = '22023', message = 'cierre_ia_invalido: eliminacion_no_verificada';
    end if;
  end if;
  update public.dataset_transferencias
     set resultado = p_resultado,
         volumen_bytes = coalesce(p_volumen_bytes, volumen_bytes),
         costo_usd = coalesce(p_costo_usd, costo_usd),
         eliminacion_verificada = coalesce(p_eliminacion_verificada, false),
         eliminado_en = case when coalesce(p_eliminacion_verificada, false) then now() else eliminado_en end,
         cerrado_en = now()
   where id = p_id;
end;
$$;
revoke all on function public.cerrar_transferencia_ia_generada(uuid,text,bigint,numeric,boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.cerrar_transferencia_ia_generada(uuid,text,bigint,numeric,boolean)
  to qtpillo_worker;

create or replace function public.consultar_cache_ia_generada(
  p_sha256 text, p_servicio text, p_modelo text, p_revision text, p_prompt text
) returns table (id uuid, estado text, clasificacion text, indicador numeric, confianza numeric)
language sql stable security definer set search_path = '' as $$
  select c.id, c.estado, c.clasificacion, c.indicador, c.confianza
    from public.cache_ia_generada c
   where c.sha256_original = p_sha256 and c.servicio = p_servicio
     and c.modelo = p_modelo and c.revision = p_revision and c.prompt = p_prompt;
$$;
revoke all on function public.consultar_cache_ia_generada(text,text,text,text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.consultar_cache_ia_generada(text,text,text,text,text)
  to qtpillo_worker;

create or replace function public.fijar_cache_ia_generada(
  p_sha256 text, p_proveedor_nombre text, p_servicio text, p_modelo text,
  p_revision text, p_prompt text, p_estado text, p_clasificacion text,
  p_indicador numeric, p_confianza numeric
) returns table (id uuid, estado text, clasificacion text, indicador numeric, confianza numeric)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_prov_id uuid;
begin
  if p_estado not in ('evaluada','abstencion') then
    raise exception using errcode = '22023', message = 'cache_ia_invalida: estado_no_cacheable';
  end if;
  select id into v_prov_id from public.dataset_proveedores_remotos
   where nombre = p_proveedor_nombre;
  if v_prov_id is null then
    raise exception using errcode = '22023', message = 'cache_ia_invalida: proveedor_inexistente';
  end if;
  insert into public.cache_ia_generada
    (sha256_original, proveedor_id, servicio, modelo, revision, prompt,
     estado, clasificacion, indicador, confianza)
  values (p_sha256, v_prov_id, p_servicio, p_modelo, p_revision, p_prompt,
          p_estado, p_clasificacion, p_indicador, p_confianza)
  on conflict (sha256_original, servicio, modelo, revision, prompt) do update set
    proveedor_id = excluded.proveedor_id, estado = excluded.estado,
    clasificacion = excluded.clasificacion, indicador = excluded.indicador,
    confianza = excluded.confianza, creado_en = now();
  return query
    select c.id, c.estado, c.clasificacion, c.indicador, c.confianza
      from public.cache_ia_generada c
     where c.sha256_original = p_sha256 and c.servicio = p_servicio
       and c.modelo = p_modelo and c.revision = p_revision and c.prompt = p_prompt;
end;
$$;
revoke all on function public.fijar_cache_ia_generada(text,text,text,text,text,text,text,text,numeric,numeric)
  from public, anon, authenticated, service_role;
grant execute on function public.fijar_cache_ia_generada(text,text,text,text,text,text,text,text,numeric,numeric)
  to qtpillo_worker;

create or replace function public.preparar_benchmark_ia_generada(
  p_version text, p_particion text)
returns table (dataset_version text, particion text, muestra_id uuid,
              categoria public.categoria_muestra, sha256 text,
              ruta_storage text, etiquetas_ia_generada jsonb,
              dataset_hash text, dataset_estado text, dataset_activo boolean,
              semilla integer)
language sql stable security definer set search_path = '' as $$
   select dm.dataset_version, dm.split, dm.id, dm.categoria, dm.sha256,
          dm.ruta_storage, dm.etiquetas_ia_generada, dv.dataset_hash,
          (public.dataset_estado_corpus(dv.id) ->> 'estado'),
          (dv.estado = 'activo'), dv.semilla
     from public.dataset_muestras dm
     join public.dataset_versiones dv on dv.clave = dm.dataset_version
    where dm.dataset_version = p_version
      and dm.split = p_particion
      and p_particion = 'test'
      and dv.estado = 'activo'
      and dv.dataset_hash is not null
      and dv.dataset_hash ~ '^[0-9a-f]{64}$'
      and public.dataset_estado_corpus(dv.id) ->> 'estado' = 'listo'
      and dm.sha256 ~ '^[0-9a-f]{64}$'
      and dm.ruta_storage is not null
      and not exists (
        select 1 from public.dataset_retiros dr where dr.muestra_id = dm.id
      )
    order by dm.id;
$$;
revoke all on function public.preparar_benchmark_ia_generada(text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.preparar_benchmark_ia_generada(text, text)
  to qtpillo_worker;

create or replace function public.consultar_autorizacion_proveedor_ia_generada(p_nombre text)
returns table (id uuid, nombre text, autorizado boolean, destino_base_url text,
              retencion_modo text, retencion_dias integer, retencion_vigencia date,
              limite_costo_usd numeric, limite_segundos integer, datos_transferidos text[])
language sql stable security definer set search_path = '' as $$
  select p.id, p.nombre, p.autorizado, p.destino_base_url, p.retencion_modo,
         p.retencion_dias, p.retencion_vigencia, p.limite_costo_usd,
         p.limite_segundos, p.datos_transferidos
    from public.dataset_proveedores_remotos p
   where p.nombre = p_nombre and p.autorizado;
$$;
revoke all on function public.consultar_autorizacion_proveedor_ia_generada(text)
  from public, anon, authenticated, service_role;
grant execute on function public.consultar_autorizacion_proveedor_ia_generada(text)
  to qtpillo_worker;

commit;
