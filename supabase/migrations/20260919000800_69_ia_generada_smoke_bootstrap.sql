-- QTPillo · migración 69 · bootstrap de smoke, aceptación y cierres de IA generada
-- Forward-only: no toca los snapshots 09/26/62–68.
--
-- 1. Exime `contexto='smoke'` del guard de aceptación en la reserva: el smoke es
--    la evidencia que CREA la aceptación, así que exigirla antes sería un
--    deadlock. Autorización, destino HTTPS, retención y costo siguen validándose.
--    `corrida` y `benchmark` continúan exigiendo aceptación previa.
-- 2. Expone la aceptación vigente por combinación servicio/modelo/revisión/prompt
--    para que el adapter consulte el estado real en vez de un `True` fijo.
-- 3. Expone si quedan transferencias sin cerrar para una versión, de modo que la
--    oficialidad del benchmark se derive del estado persistido.
begin;

-- -----------------------------------------------------------------------------
-- 1. Reserva: smoke sin aceptación previa
-- -----------------------------------------------------------------------------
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
    -- El smoke no exige aceptación previa: es el acto que la crea.
    if p_contexto <> 'smoke' and not exists (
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

-- -----------------------------------------------------------------------------
-- 2. Aceptación vigente por combinación cerrada
-- -----------------------------------------------------------------------------
create or replace function public.consultar_aceptacion_proveedor_ia_generada(
  p_servicio text, p_modelo text, p_revision text, p_prompt text
) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.dataset_proveedores_aceptacion a
      join public.dataset_proveedores_remotos p on p.id = a.proveedor_id
     where a.servicio = p_servicio and a.modelo = p_modelo
       and a.revision = p_revision and a.prompt = p_prompt
       and a.revocado_en is null and p.autorizado);
$$;
revoke all on function public.consultar_aceptacion_proveedor_ia_generada(text,text,text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.consultar_aceptacion_proveedor_ia_generada(text,text,text,text)
  to qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 3. Transferencias abiertas de una versión (oficialidad real del benchmark)
-- -----------------------------------------------------------------------------
create or replace function public.transferencias_ia_generadas_abiertas(p_version text)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.dataset_transferencias t
      join public.dataset_versiones v on v.id = t.version_id
     where v.clave = p_version and t.resultado = 'iniciada');
$$;
revoke all on function public.transferencias_ia_generadas_abiertas(text)
  from public, anon, authenticated, service_role;
grant execute on function public.transferencias_ia_generadas_abiertas(text)
  to qtpillo_worker;

commit;
