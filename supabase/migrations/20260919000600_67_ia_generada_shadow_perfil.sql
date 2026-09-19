-- QTPillo · migración 67 · perfil v8 append-only para indicios IA remotos en shadow
begin;

do $$
declare
  v_pipeline7 uuid;
  v_pipeline8 uuid;
  v_perfil7 uuid;
  v_perfil8 uuid;
  v_modelo uuid;
  v_umbrales_origen uuid;
  v_umbrales_version integer;
  v_valor jsonb;
  v_umbrales_valor jsonb;
begin
  select id into v_pipeline7 from public.configuraciones
   where clave = 'pipeline' and version = 7 order by id desc limit 1;
  select id into v_perfil7 from antifraude.perfiles_ejecucion
   where clave = 'perfil-2026-09-v7' order by id desc limit 1;
  if v_pipeline7 is null or v_perfil7 is null then
    raise exception 'ia_generada_v8_requiere_perfil_v7';
  end if;

  select id into v_modelo from public.modelos_ia where clave = 'innti-dev';
  if v_modelo is null then
    raise exception 'ia_generada_modelo_no_registrado';
  end if;

  -- 1. Clonar los umbrales vigentes y anular los vetos de las señales shadow.
  --    Un veto no bloqueante con tope bajo el umbral_bajo no puede forzar un
  --    descarte: la señal es observable y jamás productiva.
  select configuracion_umbrales_id into v_umbrales_origen
    from antifraude.perfiles_ejecucion where id = v_perfil7;
  select coalesce(max(version), 0) + 1 into v_umbrales_version
    from public.configuraciones where clave = 'umbrales_senales';
  select valor into v_umbrales_valor from public.configuraciones where id = v_umbrales_origen;
  v_umbrales_valor := jsonb_set(v_umbrales_valor, '{senales,ia_generada_prob,veto}', 'null'::jsonb);
  v_umbrales_valor := jsonb_set(v_umbrales_valor, '{senales,moire_fft,veto}', 'null'::jsonb);
  update public.configuraciones
     set vigente_hasta = coalesce(vigente_hasta, now())
   where id = v_umbrales_origen and vigente_hasta is null;
  insert into public.configuraciones (clave, version, valor, descripcion)
  values ('umbrales_senales', v_umbrales_version, v_umbrales_valor,
          'Umbrales v8: señales shadow sin veto productivo.')
  returning id into v_umbrales_origen;

  -- 2. Clonar el pipeline v7 y publicar v8.
  select valor into v_valor from public.configuraciones where id = v_pipeline7;
  v_valor := jsonb_set(
    v_valor,
    '{familias_obligatorias}',
    jsonb_path_query_array(v_valor->'familias_obligatorias', '$[*] ? (@ != "ia_generada")')
  );
  v_valor := jsonb_set(v_valor, '{compuertas}', (v_valor->'compuertas') - 'ia_generada');
  v_valor := jsonb_set(
    v_valor,
    '{compuertas,splicing,cualquiera}',
    coalesce((
      select jsonb_agg(clausula order by ord)
        from jsonb_array_elements(
          coalesce(v_valor #> '{compuertas,splicing,cualquiera}', '[]'::jsonb)
        ) with ordinality as elementos(clausula, ord)
       where clausula ->> 'clave' <> 'ia_generada_prob'
    ), '[]'::jsonb)
  );
  v_valor := v_valor || jsonb_build_object(
    'version', 'v8',
    'ia_generada', jsonb_build_object(
      'modo', 'shadow', 'servicio', 'innti-dev',
      'revision_autorizada', 'innti-dev+prompt:ia-generada.v1',
      'prompt_version', 'ia-generada.v1',
      'timeout_ms_por_evidencia', 10000, 'timeout_ms_corrida', 30000
    )
  );
  update public.configuraciones
     set vigente_hasta = coalesce(vigente_hasta, now())
   where id = v_pipeline7 and vigente_hasta is null;
  insert into public.configuraciones (clave, version, valor, descripcion)
  values ('pipeline', 8, v_valor,
          'Pipeline v8: indicios IA remotos observables en shadow, sin score.')
  returning id into v_pipeline8;

  -- 3. Clonar el perfil v7 y publicar v8.
  insert into antifraude.perfiles_ejecucion
    (clave, estado, configuracion_pipeline_id, configuracion_pesos_id,
     configuracion_umbrales_id, configuracion_bandas_id, calibracion_id,
     regla_agregacion, vigencia, aprobado_en, aprobacion_origen, notas)
  select 'perfil-2026-09-v8', 'borrador', v_pipeline8, configuracion_pesos_id,
         v_umbrales_origen, configuracion_bandas_id, calibracion_id,
         regla_agregacion, tstzrange(now(), null, '[)'), now(), 'migracion',
         'Perfil v8: productor remoto IA en shadow; sin score, veto ni compuerta.'
    from antifraude.perfiles_ejecucion where id = v_perfil7
  returning id into v_perfil8;

  insert into antifraude.perfil_modelos (perfil_id, etapa, modelo_id)
    select v_perfil8, etapa, modelo_id from antifraude.perfil_modelos
     where perfil_id = v_perfil7
       and not exists (
         select 1 from public.modelos_ia m
          where m.id = antifraude.perfil_modelos.modelo_id
            and m.clave = 'detector-ia-siglip-dinov2'
       );
  insert into antifraude.perfil_modelos (perfil_id, etapa, modelo_id)
    values (v_perfil8, 'ia_generada', v_modelo);
  update antifraude.perfiles_ejecucion
     set estado = 'retirado', vigencia = tstzrange(lower(vigencia), now(), '[)')
   where id = v_perfil7 and estado = 'vigente';
  update antifraude.perfiles_ejecucion set estado = 'vigente' where id = v_perfil8;
end $$;

-- A shadow signal may be degraded, but can never make a corrida incomplete.
create or replace function antifraude.politica_senal_perfil(
  p_perfil_id uuid, p_clave text
) returns public.politica_senal
language sql stable security definer set search_path = '' as $$
  select case
    when p.clave in ('perfil-2026-09-v7', 'perfil-2026-09-v8') and p_clave = 'moire_fft'
      then 'degradante'::public.politica_senal
    when p.clave = 'perfil-2026-09-v8' and p_clave = 'ia_generada_prob'
      then 'degradante'::public.politica_senal
    when p_clave = 'phash_dup'
      and (cu.valor #>> '{senales,phash_dup,veto}') is not null
      then 'bloqueante'::public.politica_senal
    when p_clave = 'phash_dup'
      and coalesce((cw.valor -> 'familias' -> 'duplicado' -> 'senales' ->> 'phash_dup')::numeric, 0) > 0
      then 'bloqueante'::public.politica_senal
    else coalesce(sc.politica, 'informativa'::public.politica_senal)
  end
    from antifraude.perfiles_ejecucion p
    join public.configuraciones cw on cw.id = p.configuracion_pesos_id
    join public.configuraciones cu on cu.id = p.configuracion_umbrales_id
    left join antifraude.senales_catalogo sc on sc.clave = p_clave
   where p.id = p_perfil_id;
$$;

-- La proyección se mantiene funcional y append-only: v5/v6/v7 no se reescriben.
create or replace function antifraude.perfil_vigente()
returns table (perfil_id uuid, clave text, calibrado boolean, pipeline jsonb, pesos jsonb,
               umbrales jsonb, bandas jsonb, regla_agregacion jsonb, modelos jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id, p.clave, p.calibracion_id is not null, cp.valor, cw.valor,
         cu.valor || jsonb_build_object('senales', coalesce((select jsonb_object_agg(x.key,
           x.value || jsonb_build_object('familia', sc.familia::text,
           'politica', antifraude.politica_senal_perfil(p.id, x.key))) from jsonb_each(cu.valor->'senales') x
           join antifraude.senales_catalogo sc on sc.clave = x.key), '{}'::jsonb)),
         cb.valor, p.regla_agregacion,
         coalesce((select jsonb_agg(jsonb_build_object('etapa', pm.etapa::text,
           'modelo_id', pm.modelo_id::text, 'clave', m.clave, 'version', m.version,
           'productor_id', case when m.clave = 'recaptura-qtpillo-fft-v1' then 'recaptura_pantalla_shadow'
                                when m.clave = 'innti-dev' then 'ia_generada_remota_shadow'
                                when m.clave = 'contexto-geotemporal-reporte' then 'contexto_geotemporal_reporte'
                                when m.clave = 'hash-phash-imagehash' then 'duplicados_hashes' else m.clave end,
           'senales_esperadas', case when m.clave = 'recaptura-qtpillo-fft-v1' then jsonb_build_array('moire_fft')
                                     when m.clave = 'innti-dev' then jsonb_build_array('ia_generada_prob')
                                     when m.clave = 'contexto-geotemporal-reporte' then jsonb_build_array('hora_vs_sol','clima_coherente','osm_coherente')
                                     when m.clave = 'motor-reglas-pico-placa' and p.clave in ('perfil-2026-09-v6', 'perfil-2026-09-v7', 'perfil-2026-09-v8') then jsonb_build_array('gps_en_ciudad','exif_gps_desvio')
                                     when m.clave = 'motor-reglas-pico-placa' then jsonb_build_array('gps_en_ciudad','hora_vs_sol','exif_gps_desvio','clima_coherente','osm_coherente')
                                     else '[]'::jsonb end,
           'insumos', case when m.clave = 'innti-dev' then jsonb_build_array('original')
                           when m.clave = 'contexto-geotemporal-reporte' then jsonb_build_array('contexto')
                           when m.clave = 'motor-reglas-pico-placa' then jsonb_build_array('metadatos','resultados_previos')
                           else jsonb_build_array('original') end
           || case when m.clave = 'recaptura-qtpillo-fft-v1'
                   then jsonb_build_object('timeout_ms', 1500)
                   when m.clave = 'innti-dev'
                   then jsonb_build_object('timeout_ms', 30000)
                   else '{}'::jsonb end)
           order by pm.etapa::text, m.clave) from antifraude.perfil_modelos pm join public.modelos_ia m on m.id = pm.modelo_id
           where pm.perfil_id = p.id), '[]'::jsonb)
    from antifraude.perfiles_ejecucion p join public.configuraciones cp on cp.id = p.configuracion_pipeline_id
    join public.configuraciones cw on cw.id = p.configuracion_pesos_id
    join public.configuraciones cu on cu.id = p.configuracion_umbrales_id
    join public.configuraciones cb on cb.id = p.configuracion_bandas_id
   where p.estado = 'vigente' and p.vigencia @> now() and not public.app_es_anonimo() limit 1;
 $$;

create or replace function antifraude.perfil_por_id(p_perfil_id uuid)
returns table (perfil_id uuid, clave text, calibrado boolean, pipeline jsonb, pesos jsonb,
               umbrales jsonb, bandas jsonb, regla_agregacion jsonb, modelos jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id, p.clave, p.calibracion_id is not null, cp.valor, cw.valor,
         cu.valor || jsonb_build_object('senales', coalesce((select jsonb_object_agg(x.key,
           x.value || jsonb_build_object('familia', sc.familia::text,
           'politica', antifraude.politica_senal_perfil(p.id, x.key))) from jsonb_each(cu.valor->'senales') x
           join antifraude.senales_catalogo sc on sc.clave = x.key), '{}'::jsonb)),
         cb.valor, p.regla_agregacion,
         coalesce((select jsonb_agg(jsonb_build_object('etapa', pm.etapa::text,
           'modelo_id', pm.modelo_id::text, 'clave', m.clave, 'version', m.version,
           'productor_id', case when m.clave = 'recaptura-qtpillo-fft-v1' then 'recaptura_pantalla_shadow'
                                when m.clave = 'innti-dev' then 'ia_generada_remota_shadow'
                                when m.clave = 'contexto-geotemporal-reporte' then 'contexto_geotemporal_reporte'
                                when m.clave = 'hash-phash-imagehash' then 'duplicados_hashes' else m.clave end,
           'senales_esperadas', case when m.clave = 'recaptura-qtpillo-fft-v1' then jsonb_build_array('moire_fft')
                                     when m.clave = 'innti-dev' then jsonb_build_array('ia_generada_prob')
                                     when m.clave = 'contexto-geotemporal-reporte' then jsonb_build_array('hora_vs_sol','clima_coherente','osm_coherente')
                                     when m.clave = 'motor-reglas-pico-placa' and p.clave in ('perfil-2026-09-v6', 'perfil-2026-09-v7', 'perfil-2026-09-v8') then jsonb_build_array('gps_en_ciudad','exif_gps_desvio')
                                     when m.clave = 'motor-reglas-pico-placa' then jsonb_build_array('gps_en_ciudad','hora_vs_sol','exif_gps_desvio','clima_coherente','osm_coherente')
                                     else '[]'::jsonb end,
           'insumos', case when m.clave = 'innti-dev' then jsonb_build_array('original')
                           when m.clave = 'contexto-geotemporal-reporte' then jsonb_build_array('contexto')
                           when m.clave = 'motor-reglas-pico-placa' then jsonb_build_array('metadatos','resultados_previos')
                           else jsonb_build_array('original') end
           || case when m.clave = 'recaptura-qtpillo-fft-v1'
                   then jsonb_build_object('timeout_ms', 1500)
                   when m.clave = 'innti-dev'
                   then jsonb_build_object('timeout_ms', 30000)
                   else '{}'::jsonb end)
           order by pm.etapa::text, m.clave) from antifraude.perfil_modelos pm
           join public.modelos_ia m on m.id = pm.modelo_id where pm.perfil_id = p.id), '[]'::jsonb)
    from antifraude.perfiles_ejecucion p
    join public.configuraciones cp on cp.id = p.configuracion_pipeline_id
    join public.configuraciones cw on cw.id = p.configuracion_pesos_id
    join public.configuraciones cu on cu.id = p.configuracion_umbrales_id
    join public.configuraciones cb on cb.id = p.configuracion_bandas_id
   where p.id = p_perfil_id and p.estado in ('vigente', 'retirado')
     and (coalesce(nullif(current_setting('role', true), 'none'), session_user) = 'qtpillo_worker'
          or public.app_es_validador());
 $$;

commit;
