-- QTPillo · migración 70 · datos y gobierno del productor local CAT-Net de splicing
-- Forward-only: no toca los snapshots 09/23/62-69.
begin;

-- -----------------------------------------------------------------------------
-- 1. Catálogo: CAT-Net v2 fijo (shadow, sin autorización operativa todavía)
-- -----------------------------------------------------------------------------
-- `splicing-catnet` y `splicing-trufor` fueron sembrados en la migración 23 con
-- la revisión marcador `[COMMIT-A-FIJAR-EN-APPLY]` y ya están referenciados por
-- perfiles retirados/vigentes. El trigger `modelo_publicado_inmutable` bloquea
-- toda mutación de un modelo referenciado; CA9 finaliza aquí esa revisión
-- marcador de forma explícita y auditada: se deshabilita el trigger solo para
-- esta sentencia, se fija la identidad autorizada y se restaura en la misma
-- transacción. Re-aplicar la migración es idempotente (mismos valores).
alter table public.modelos_ia disable trigger trg_modelo_publicado_inmutable;

update public.modelos_ia
   set nombre = 'CAT-Net v2 local (RGB + DCT)',
       proveedor = 'mjkwon2021',
       tipo = 'splicing',
       version = '331b8059c3f55efec1d9075de79dd153413f2061',
       prompt_version = null,
       licencia = 'Apache-2.0 (código) / CC-BY-4.0 (pesos) — pendiente de registro',
       parametros = '{"modo":"shadow","cpu":true,"pesos_clave":"CAT_full_v2","pesos_sha256":null,"salida_mapa":true,"corte_localizacion":0.5,"mapa_max_lado_px":1024,"indicador_agregacion":"percentil_99","timeout_ms_por_evidencia":150000,"timeout_ms_corrida":450000,"licencia_aprobada":false,"autorizacion_operativa":false,"evidencia_licencia":null}'::jsonb,
       activo = true
 where clave = 'splicing-catnet';

update public.modelos_ia
   set nombre = 'TruFor (RGB + Noiseprint++)',
       tipo = 'splicing',
       version = 'licencia_no_aprobada',
       licencia = 'pendiente de confirmación y aprobación',
       parametros = '{"modo":"desactivado","causa":"licencia_no_aprobada","autorizacion_operativa":false}'::jsonb,
       activo = false
 where clave = 'splicing-trufor';

alter table public.modelos_ia enable trigger trg_modelo_publicado_inmutable;

-- -----------------------------------------------------------------------------
-- 2. Etiquetas de splicing/copy-move en dataset_muestras (cerradas)
-- -----------------------------------------------------------------------------
alter table public.dataset_muestras
  add column if not exists etiquetas_splicing jsonb;
alter table public.dataset_muestras
  drop constraint if exists dataset_etiquetas_splicing_esquema;
alter table public.dataset_muestras
  add constraint dataset_etiquetas_splicing_esquema check (
    etiquetas_splicing is null or extensions.json_matches_schema(
      '{"type":"object","additionalProperties":false,
        "required":["tipo","metodo","semilla","zona","variante","origen_dato"],
        "properties":{
          "tipo":{"enum":["splicing","copy_move"]},
          "metodo":{"const":"splicing-controlado.v1"},
          "semilla":{"type":"integer","minimum":0},
          "zona":{"type":"object","additionalProperties":false,
                  "required":["x","y","ancho","alto"],
                  "properties":{"x":{"type":"number","minimum":0,"maximum":1},
                                "y":{"type":"number","minimum":0,"maximum":1},
                                "ancho":{"type":"number","exclusiveMinimum":0,"maximum":1},
                                "alto":{"type":"number","exclusiveMinimum":0,"maximum":1}}},
          "variante":{"enum":["sin_variante","recompresion_jpeg_q85","redimensionado_075","recorte_centrado_090"]},
          "origen_dato":{"enum":["real","simulado"]},
          "sha256_objetivo":{"type":"string","pattern":"^[0-9a-f]{64}$"},
          "sha256_fuente":{"type":"string","pattern":"^[0-9a-f]{64}$"}}}'::json,
      etiquetas_splicing::json)
  );

-- -----------------------------------------------------------------------------
-- 3. RPCs de gobierno reutilizando las tablas de proveedores/transferencias.
--    Solo `turbolens`; contextos benchmark|smoke; nunca `corrida`.
-- -----------------------------------------------------------------------------
create or replace function public.autorizar_proveedor_splicing(
  p_nombre text, p_proposito text, p_destino_base_url text, p_datos text[],
  p_retencion_modo text, p_retencion_dias integer, p_retencion_vigencia date,
  p_limite_costo_usd numeric, p_limite_segundos integer, p_autorizado_por uuid
) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if p_nombre <> 'turbolens' then
    raise exception using errcode = '22023', message = 'proveedor_splicing_invalido: nombre_no_admitido';
  end if;
  if p_destino_base_url is null or p_destino_base_url !~ '^https://[^[:space:]]+$' then
    raise exception using errcode = '22023', message = 'proveedor_splicing_invalido: destino_https_requerido';
  end if;
  if p_datos is null or 'imagen_original' = any(p_datos) then
    if p_retencion_modo not in ('api','zdr_contrato') or p_retencion_dias is null
       or p_retencion_vigencia is null then
      raise exception using errcode = '22023', message = 'proveedor_splicing_invalido: retencion_requerida';
    end if;
    if p_retencion_modo = 'zdr_contrato' and p_retencion_dias <> 0 then
      raise exception using errcode = '22023', message = 'proveedor_splicing_invalido: zdr_exige_retencion_cero';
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
revoke all on function public.autorizar_proveedor_splicing(text,text,text,text[],text,integer,date,numeric,integer,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.autorizar_proveedor_splicing(text,text,text,text[],text,integer,date,numeric,integer,uuid)
  to qtpillo_worker;

create or replace function public.registrar_aceptacion_proveedor_splicing(
  p_proveedor_id uuid, p_servicio text, p_modelo text, p_revision text, p_prompt text,
  p_imagen_sha256 text, p_transferencia_id uuid
) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if p_imagen_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'aceptacion_splicing_invalida: sha256_requerido';
  end if;
  if not exists (
    select 1 from public.dataset_proveedores_remotos
     where id = p_proveedor_id and autorizado
       and destino_base_url ~ '^https://[^[:space:]]+$') then
    raise exception using errcode = '22023', message = 'aceptacion_splicing_invalida: proveedor_no_autorizado';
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
revoke all on function public.registrar_aceptacion_proveedor_splicing(uuid,text,text,text,text,text,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.registrar_aceptacion_proveedor_splicing(uuid,text,text,text,text,text,uuid)
  to qtpillo_worker;

create or replace function public.consultar_aceptacion_proveedor_splicing(
  p_servicio text, p_modelo text, p_revision text, p_prompt text
) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.dataset_proveedores_aceptacion a
     join public.dataset_proveedores_remotos p on p.id = a.proveedor_id
    where p.nombre = 'turbolens' and p.autorizado
      and a.servicio = p_servicio and a.modelo = p_modelo
      and a.revision = p_revision and a.prompt = p_prompt
      and a.revocado_en is null);
$$;
revoke all on function public.consultar_aceptacion_proveedor_splicing(text,text,text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.consultar_aceptacion_proveedor_splicing(text,text,text,text)
  to qtpillo_worker;

create or replace function public.reservar_transferencia_splicing(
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
  if p_proveedor_nombre <> 'turbolens' then
    raise exception using errcode = '22023', message = 'transferencia_splicing_invalida: proveedor_no_admitido';
  end if;
  -- El contexto productivo `corrida` no se habilita en este CA.
  if p_contexto not in ('benchmark','smoke') then
    raise exception using errcode = '22023', message = 'transferencia_splicing_invalida: contexto_no_habilitado';
  end if;
  select * into v_prov from public.dataset_proveedores_remotos
   where nombre = p_proveedor_nombre and autorizado;
  if not found then
    raise exception using errcode = '22023', message = 'transferencia_splicing_invalida: proveedor_no_autorizado';
  end if;
  if v_prov.destino_base_url is null or v_prov.destino_base_url !~ '^https://[^[:space:]]+$' then
    raise exception using errcode = '22023', message = 'transferencia_splicing_invalida: destino_no_https';
  end if;
  if v_tiene_original then
    if v_prov.retencion_modo not in ('api','zdr_contrato') then
      raise exception using errcode = '22023', message = 'transferencia_splicing_invalida: retencion_no_verificada';
    end if;
    if v_prov.retencion_vigencia is not null and v_prov.retencion_vigencia < current_date then
      raise exception using errcode = '22023', message = 'transferencia_splicing_invalida: retencion_vencida';
    end if;
    if p_contexto <> 'smoke' and not exists (
      select 1 from public.dataset_proveedores_aceptacion
       where proveedor_id = v_prov.id and servicio = p_servicio and modelo = p_modelo
         and revision = p_revision and prompt = p_prompt and revocado_en is null) then
      raise exception using errcode = '22023', message = 'transferencia_splicing_invalida: aceptacion_pendiente';
    end if;
  end if;
  if p_costo_estimado is not null and p_costo_estimado > v_prov.limite_costo_usd then
    raise exception using errcode = '22023', message = 'transferencia_splicing_invalida: presupuesto_excedido';
  end if;
  select id into v_version from public.dataset_versiones where clave = p_version;
  if v_version is null then
    raise exception using errcode = '22023', message = 'transferencia_splicing_invalida: version_inexistente';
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
revoke all on function public.reservar_transferencia_splicing(text,text,text,uuid,text,text,text,text,numeric,text[])
  from public, anon, authenticated, service_role;
grant execute on function public.reservar_transferencia_splicing(text,text,text,uuid,text,text,text,text,numeric,text[])
  to qtpillo_worker;

create or replace function public.cerrar_transferencia_splicing(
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
    raise exception using errcode = '22023', message = 'cierre_splicing_invalido: transferencia_inexistente';
  end if;
  if v_tx.resultado <> 'iniciada' then
    raise exception using errcode = '22023', message = 'cierre_splicing_invalido: cierre_unico';
  end if;
  if p_resultado not in ('exito','fallo','abstencion') then
    raise exception using errcode = '22023', message = 'cierre_splicing_invalido: resultado_invalido';
  end if;
  if coalesce(p_volumen_bytes, 0) < 0 or coalesce(p_costo_usd, 0) < 0 then
    raise exception using errcode = '22023', message = 'cierre_splicing_invalido: montos_invalidos';
  end if;
  v_snapshot := v_tx.autorizacion_snapshot;
  if v_snapshot is not null
     and (v_snapshot ->> 'limite_costo_usd')::numeric < coalesce(p_costo_usd, 0) then
    raise exception using errcode = '22023', message = 'cierre_splicing_invalido: costo_excedido';
  end if;
  if p_resultado = 'exito' and not coalesce(p_eliminacion_verificada, false) then
    if not (v_snapshot ->> 'retencion_modo' = 'zdr_contrato'
            and (v_snapshot ->> 'retencion_dias')::integer = 0) then
      raise exception using errcode = '22023', message = 'cierre_splicing_invalido: eliminacion_no_verificada';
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
revoke all on function public.cerrar_transferencia_splicing(uuid,text,bigint,numeric,boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.cerrar_transferencia_splicing(uuid,text,bigint,numeric,boolean)
  to qtpillo_worker;

create or replace function public.transferencias_splicing_abiertas(p_version text)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.dataset_transferencias t
     join public.dataset_versiones v on v.id = t.version_id
    where v.clave = p_version and t.contexto in ('benchmark','smoke') and t.resultado = 'iniciada');
$$;
revoke all on function public.transferencias_splicing_abiertas(text)
  from public, anon, authenticated, service_role;
grant execute on function public.transferencias_splicing_abiertas(text)
  to qtpillo_worker;

commit;
