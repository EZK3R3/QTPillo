-- QTPillo · migración 63 · contratos y datos observables de recaptura
begin;

alter table antifraude.senales_antifraude
  drop constraint if exists senales_estado_coherente;
alter table antifraude.senales_antifraude
  add constraint senales_estado_coherente check (
    (estado_evaluacion = 'shadow' and puntaje is null and peso_nominal = 0 and peso = 0
      and contribucion = 0 and penalizacion = 0 and motivo_omision is null)
    or (estado_evaluacion = 'evaluada' and puntaje is not null and motivo_omision is null)
    or (estado_evaluacion <> 'evaluada' and estado_evaluacion <> 'shadow'
      and puntaje is null and peso = 0 and motivo_omision is not null)
  );

alter table public.dataset_muestras
  add column if not exists etiquetas_recaptura jsonb;
alter table public.dataset_muestras
  drop constraint if exists dataset_etiquetas_recaptura_esquema;
alter table public.dataset_muestras
  add constraint dataset_etiquetas_recaptura_esquema check (
    etiquetas_recaptura is null or extensions.json_matches_schema(
      '{"type":"object","additionalProperties":false,"properties":{
        "dispositivo_captura":{"type":"string","maxLength":80},
        "tipo_pantalla":{"type":"string","maxLength":80},
        "resolucion":{"type":"string","maxLength":40},
        "iluminacion":{"type":"string","maxLength":80},
        "artefactos":{"type":"array","maxItems":12,"items":{"type":"string","maxLength":80}},
        "variante":{"type":"string","maxLength":80}}}'::json,
      etiquetas_recaptura::json)
  );

insert into public.modelos_ia
  (clave, nombre, proveedor, tipo, version, licencia, parametros)
values
  ('recaptura-qtpillo-fft-v1', 'Detector FFT CPU de recaptura', 'QTPillo',
   'motor_reglas', 'recaptura_fft_cpu.v1', 'propia',
   '{"modo":"shadow","cpu":true,"random":false,"timeout_ms_por_evidencia":500,"timeout_ms_corrida":1500}'::jsonb)
on conflict (clave) do update set
  nombre = excluded.nombre, proveedor = excluded.proveedor, version = excluded.version,
  licencia = excluded.licencia, parametros = excluded.parametros, activo = true;

-- El payload conserva v1 previo: el bloque específico es opcional y cerrado.
alter table public.evaluaciones_corridas
  drop constraint if exists evaluaciones_corridas_payload_esquema;
alter table public.evaluaciones_corridas
  add constraint evaluaciones_corridas_payload_esquema check (
    jsonb_typeof(payload) = 'object'
    and payload ? 'version' and payload ? 'resultados'
    and (not (payload->'resultados' ? 'recaptura_shadow')
      or jsonb_typeof(payload->'resultados'->'recaptura_shadow') = 'object')
  );

-- Semantic validation for the optional CA7 block.  JSON Schema closes the
-- shape; this function closes arithmetic, coverage, metadata and officiality
-- before the historical v1 writer is allowed to insert anything.
create or replace function public.validar_recaptura_shadow(p_corrida jsonb)
returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_bloque jsonb := p_corrida #> '{resultados,recaptura_shadow}';
  v_corte jsonb;
  v_segmento jsonb;
  v_esperadas integer;
  v_evaluadas integer;
  v_total integer;
  v_tp_base integer := null;
  v_tn_base integer := null;
  v_tp integer;
  v_fp integer;
  v_fn integer;
  v_tn integer;
  v_eval integer;
  v_cobertura numeric;
  v_esperada_corte numeric;
  v_oficialidad text;
  v_ds_version text := p_corrida #>> '{dataset,version}';
  v_ds_hash text := p_corrida #>> '{dataset,hash}';
  v_estado jsonb;
  v_modelo boolean := false;
  v_version_estado text;
  v_version_hash text;
  v_latencia jsonb;
  v_p50 numeric;
  v_p95 numeric;
  v_orden integer;
begin
  if jsonb_typeof(v_bloque) is distinct from 'object' then
    raise exception using errcode = '22023',
      message = 'recaptura_shadow_invalido: bloque ausente o no es objeto';
  end if;
  if v_bloque ->> 'modo' <> 'shadow'
     or v_bloque ->> 'modelo_id' <> 'recaptura-qtpillo-fft-v1'
     or v_bloque ->> 'revision' <> 'recaptura_fft_cpu.v1' then
    raise exception using errcode = '22023',
      message = 'recaptura_shadow_invalido: modelo, revision o modo no autorizados';
  end if;
  if v_bloque ->> 'origen_dato' not in ('real', 'simulado') then
    raise exception using errcode = '22023',
      message = 'recaptura_shadow_invalido: origen_dato invalido';
  end if;
  v_esperadas := (v_bloque ->> 'muestras_esperadas')::integer;
  v_evaluadas := (v_bloque ->> 'muestras_evaluadas')::integer;
  if v_esperadas < 0 or v_evaluadas < 0 or v_evaluadas > v_esperadas then
    raise exception using errcode = '22023',
      message = 'recaptura_shadow_invalido: cardinalidad de muestras invalida';
  end if;
  if jsonb_array_length(v_bloque -> 'cortes') <> 9 then
    raise exception using errcode = '22023',
      message = 'recaptura_shadow_invalido: curva debe contener nueve cortes';
  end if;

  for v_corte, v_orden in
    select value, ordinality::integer
      from jsonb_array_elements(v_bloque -> 'cortes') with ordinality
  loop
    if round((v_corte ->> 'corte')::numeric, 2) <> round(v_orden / 10.0, 2) then
      raise exception using errcode = '22023',
        message = 'recaptura_shadow_invalido: cortes duplicados, incompletos o desordenados';
    end if;
    v_tp := (v_corte ->> 'tp')::integer;
    v_fp := (v_corte ->> 'fp')::integer;
    v_fn := (v_corte ->> 'fn')::integer;
    v_tn := (v_corte ->> 'tn')::integer;
    v_eval := v_tp + v_fp + v_fn + v_tn;
    if v_tp < 0 or v_fp < 0 or v_fn < 0 or v_tn < 0
       or v_eval > v_esperadas
       or v_eval + (v_corte ->> 'abstenciones')::integer
          + (v_corte ->> 'no_evaluables')::integer
          + (v_corte ->> 'fallos')::integer <> v_esperadas then
      raise exception using errcode = '22023',
        message = 'recaptura_shadow_invalido: aritmetica de curva incoherente';
    end if;
    if v_tp_base is null then
      v_tp_base := v_tp + v_fn;
      v_tn_base := v_fp + v_tn;
    elsif v_tp + v_fn <> v_tp_base or v_fp + v_tn <> v_tn_base then
      raise exception using errcode = '22023',
        message = 'recaptura_shadow_invalido: universo binario cambia entre cortes';
    end if;
    v_cobertura := (v_eval::numeric / nullif(v_esperadas, 0));
    v_esperada_corte := (v_corte ->> 'cobertura')::numeric;
    if (v_esperadas = 0 and v_esperada_corte <> 0)
       or (v_esperadas > 0 and abs(v_esperada_corte - v_cobertura) > 0.000001) then
      raise exception using errcode = '22023',
        message = 'recaptura_shadow_invalido: cobertura de corte incoherente';
    end if;
  end loop;

  if v_esperadas = 0 and (v_bloque ->> 'cobertura')::numeric <> 0
     or v_esperadas > 0
        and abs((v_bloque ->> 'cobertura')::numeric
                - v_evaluadas::numeric / v_esperadas) > 0.000001 then
    raise exception using errcode = '22023',
      message = 'recaptura_shadow_invalido: cobertura agregada incoherente';
  end if;
  for v_latencia in select value from jsonb_each(v_bloque -> 'latencias_ms') loop
    if jsonb_typeof(v_latencia) is distinct from 'number'
       or (v_latencia #>> '{}')::numeric < 0 then
      raise exception using errcode = '22023',
        message = 'recaptura_shadow_invalido: latencia invalida';
    end if;
  end loop;
  if (v_bloque #>> '{latencias_ms,p50}')::numeric
     > (v_bloque #>> '{latencias_ms,p95}')::numeric then
    raise exception using errcode = '22023',
      message = 'recaptura_shadow_invalido: p50 mayor que p95';
  end if;
  for v_segmento in select value from jsonb_array_elements(v_bloque -> 'segmentos') loop
    if (v_segmento ->> 'muestras')::integer < 0
       or (v_segmento ->> 'evaluadas')::integer < 0
       or (v_segmento ->> 'evaluadas')::integer > (v_segmento ->> 'muestras')::integer
       or ((v_segmento ->> 'muestras')::integer = 0
           and (v_segmento ->> 'cobertura')::numeric <> 0)
       or ((v_segmento ->> 'muestras')::integer > 0
           and abs((v_segmento ->> 'cobertura')::numeric
                   - (v_segmento ->> 'evaluadas')::numeric
                   / (v_segmento ->> 'muestras')::numeric) > 0.000001) then
      raise exception using errcode = '22023',
        message = 'recaptura_shadow_invalido: segmento incoherente';
    end if;
  end loop;

  select dv.estado::text, dv.dataset_hash,
         public.dataset_estado_corpus(dv.id)
    into v_version_estado, v_version_hash, v_estado
    from public.dataset_versiones dv
   where dv.clave = v_ds_version;
  select exists(
    select 1 from public.modelos_ia m
     where m.clave = v_bloque ->> 'modelo_id'
       and m.version = v_bloque ->> 'revision'
       and m.licencia = 'propia' and m.activo
  ) into v_modelo;
  v_oficialidad := v_bloque ->> 'oficialidad';
  if v_oficialidad = 'oficial' and (
       v_bloque ->> 'origen_dato' <> 'real'
       or v_ds_version is null or v_ds_hash is null
       or v_version_estado <> 'activo'
       or v_version_hash is distinct from v_ds_hash
       or jsonb_typeof(v_estado) is distinct from 'object'
       or v_estado ->> 'estado' <> 'listo'
       or not v_modelo
       or v_evaluadas <> v_esperadas
       or coalesce(v_bloque -> 'causas_no_oficialidad', '[]'::jsonb) <> '[]'::jsonb
     ) then
    raise exception using errcode = '22023',
      message = 'recaptura_shadow_invalido: oficialidad no respaldada por metadata';
  end if;
end;
$$;
revoke all on function public.validar_recaptura_shadow(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.validar_recaptura_shadow(jsonb) to qtpillo_worker;

-- Keep the already-proven v1 implementation and put the CA7 semantic gate in
-- the public RPC entry point.  This is forward-only and preserves its ACL,
-- idempotent SHA lookup, result rows and audit behavior.
alter function public.registrar_evaluacion_corrida(jsonb)
  rename to registrar_evaluacion_corrida_v1;
create or replace function public.registrar_evaluacion_corrida(p_corrida jsonb)
returns uuid
language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_corrida #> '{resultados,recaptura_shadow}' is not null then
    perform public.validar_recaptura_shadow(p_corrida);
  end if;
  return public.registrar_evaluacion_corrida_v1(p_corrida);
end;
$$;
revoke all on function public.registrar_evaluacion_corrida(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.registrar_evaluacion_corrida(jsonb)
  to authenticated, qtpillo_worker;

create or replace function public.preparar_benchmark_recaptura(
  p_version text, p_particion text)
returns table (dataset_version text, particion text, muestra_id uuid,
              categoria public.categoria_muestra, sha256 text,
              ruta_storage text, etiquetas_recaptura jsonb,
              dataset_hash text, dataset_estado text, dataset_activo boolean,
              semilla integer)
language sql stable security definer set search_path = '' as $$
   select dm.dataset_version, dm.split, dm.id, dm.categoria, dm.sha256,
          dm.ruta_storage, dm.etiquetas_recaptura, dv.dataset_hash,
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

revoke all on function public.preparar_benchmark_recaptura(text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.preparar_benchmark_recaptura(text, text)
  to qtpillo_worker;

commit;
