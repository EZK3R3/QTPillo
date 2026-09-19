-- QTPillo · migración 71 · perfil v9 append-only para splicing/copy-move en shadow
begin;

do $$
declare
  v_pipeline8 uuid;
  v_pipeline9 uuid;
  v_perfil8 uuid;
  v_perfil9 uuid;
  v_modelo_catnet uuid;
  v_modelo_trufor uuid;
  v_umbrales_origen uuid;
  v_umbrales_version integer;
  v_valor jsonb;
  v_umbrales_valor jsonb;
  v_near_dup numeric;
begin
  select id into v_pipeline8 from public.configuraciones
   where clave = 'pipeline' and version = 8 order by id desc limit 1;
  select id into v_perfil8 from antifraude.perfiles_ejecucion
   where clave = 'perfil-2026-09-v8' order by id desc limit 1;
  if v_pipeline8 is null or v_perfil8 is null then
    raise exception 'splicing_v9_requiere_perfil_v8';
  end if;

  select id into v_modelo_catnet from public.modelos_ia where clave = 'splicing-catnet';
  select id into v_modelo_trufor from public.modelos_ia where clave = 'splicing-trufor';
  if v_modelo_catnet is null or v_modelo_trufor is null then
    raise exception 'splicing_modelo_no_registrado';
  end if;

  -- 1. Clonar los umbrales vigentes y anular los vetos de las señales shadow.
  select configuracion_umbrales_id into v_umbrales_origen
    from antifraude.perfiles_ejecucion where id = v_perfil8;
  select coalesce(max(version), 0) + 1 into v_umbrales_version
    from public.configuraciones where clave = 'umbrales_senales';
  select valor into v_umbrales_valor from public.configuraciones where id = v_umbrales_origen;
  v_umbrales_valor := jsonb_set(v_umbrales_valor, '{senales,splicing_prob,veto}', 'null'::jsonb);
  v_umbrales_valor := jsonb_set(v_umbrales_valor, '{senales,trufor_prob,veto}', 'null'::jsonb);
  update public.configuraciones
     set vigente_hasta = coalesce(vigente_hasta, now())
   where id = v_umbrales_origen and vigente_hasta is null;
  insert into public.configuraciones (clave, version, valor, descripcion)
  values ('umbrales_senales', v_umbrales_version, v_umbrales_valor,
          'Umbrales v9: splicing shadow sin veto productivo.')
  returning id into v_umbrales_origen;

  -- 2. Clonar el pipeline v8 y publicar v9 con la compuerta única por similitud.
  select valor into v_valor from public.configuraciones where id = v_pipeline8;
  v_near_dup := (v_valor ->> 'near_dup_umbral')::numeric;
  v_valor := jsonb_set(
    v_valor,
    '{familias_obligatorias}',
    jsonb_path_query_array(v_valor->'familias_obligatorias', '$[*] ? (@ != "splicing")')
  );
  v_valor := jsonb_set(
    v_valor,
    '{compuertas,splicing}',
    jsonb_build_object('todas', jsonb_build_array(
      jsonb_build_object('clave', 'embedding_near_dup', 'operador', 'gte', 'valor', v_near_dup)
    ))
  );
  v_valor := v_valor || jsonb_build_object(
    'version', 'v9',
    'splicing', jsonb_build_object(
      'modo', 'shadow',
      'revision_autorizada', '331b8059c3f55efec1d9075de79dd153413f2061',
      'pesos_clave', 'CAT_full_v2',
      'timeout_ms_por_evidencia', 150000,
      'timeout_ms_corrida', 450000,
      'indicador_agregacion', 'percentil_99',
      'corte_localizacion', 0.5,
      'mapa_max_lado_px', 1024,
      'categorias_visibles', jsonb_build_array('splicing', 'copy_move')
    )
  );
  update public.configuraciones
     set vigente_hasta = coalesce(vigente_hasta, now())
   where id = v_pipeline8 and vigente_hasta is null;
  insert into public.configuraciones (clave, version, valor, descripcion)
  values ('pipeline', 9, v_valor,
          'Pipeline v9: splicing/copy-move local observable en shadow, sin score.')
  returning id into v_pipeline9;

  -- 3. Clonar el perfil v8 y publicar v9.
  insert into antifraude.perfiles_ejecucion
    (clave, estado, configuracion_pipeline_id, configuracion_pesos_id,
     configuracion_umbrales_id, configuracion_bandas_id, calibracion_id,
     regla_agregacion, vigencia, aprobado_en, aprobacion_origen, notas)
  select 'perfil-2026-09-v9', 'borrador', v_pipeline9, configuracion_pesos_id,
         v_umbrales_origen, configuracion_bandas_id, calibracion_id,
         regla_agregacion, tstzrange(now(), null, '[)'), now(), 'migracion',
         'Perfil v9: splicing local CAT-Net en shadow; sin score, veto ni compuerta abierta.'
    from antifraude.perfiles_ejecucion where id = v_perfil8
  returning id into v_perfil9;

  -- Se clona v8 sin la etapa splicing (ya la trae v8) y se asocian los dos
  -- productores de splicing exactamente una vez; la PK (perfil_id, etapa,
  -- modelo_id) rechazaría el duplicado.
  insert into antifraude.perfil_modelos (perfil_id, etapa, modelo_id)
    select v_perfil9, etapa, modelo_id from antifraude.perfil_modelos
     where perfil_id = v_perfil8 and etapa <> 'splicing';
  insert into antifraude.perfil_modelos (perfil_id, etapa, modelo_id)
    values (v_perfil9, 'splicing', v_modelo_catnet),
           (v_perfil9, 'splicing', v_modelo_trufor);

  update antifraude.perfiles_ejecucion
     set estado = 'retirado', vigencia = tstzrange(lower(vigencia), now(), '[)')
   where id = v_perfil8 and estado = 'vigente';
  update antifraude.perfiles_ejecucion set estado = 'vigente' where id = v_perfil9;
end $$;

-- Las señales de splicing son observables en shadow y nunca bloquean.
create or replace function antifraude.politica_senal_perfil(
  p_perfil_id uuid, p_clave text
) returns public.politica_senal
language sql stable security definer set search_path = '' as $$
  select case
    when p.clave in ('perfil-2026-09-v7', 'perfil-2026-09-v8', 'perfil-2026-09-v9')
      and p_clave = 'moire_fft'
      then 'degradante'::public.politica_senal
    when p.clave in ('perfil-2026-09-v8', 'perfil-2026-09-v9')
      and p_clave = 'ia_generada_prob'
      then 'degradante'::public.politica_senal
    when p.clave = 'perfil-2026-09-v9'
      and p_clave in ('splicing_prob', 'trufor_prob')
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

-- La proyección se mantiene funcional y append-only: v5/v6/v7/v8 no se reescriben.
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
                                when m.clave = 'splicing-catnet' then 'catnet_splicing_shadow'
                                when m.clave = 'splicing-trufor' then 'splicing_trufor_shadow'
                                when m.clave = 'contexto-geotemporal-reporte' then 'contexto_geotemporal_reporte'
                                when m.clave = 'hash-phash-imagehash' then 'duplicados_hashes' else m.clave end,
           'senales_esperadas', case when m.clave = 'recaptura-qtpillo-fft-v1' then jsonb_build_array('moire_fft')
                                     when m.clave = 'innti-dev' then jsonb_build_array('ia_generada_prob')
                                     when m.clave = 'splicing-catnet' then jsonb_build_array('splicing_prob')
                                     when m.clave = 'splicing-trufor' then jsonb_build_array('trufor_prob')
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
                   when m.clave = 'splicing-catnet'
                   then jsonb_build_object('timeout_ms', 450000)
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
                                when m.clave = 'splicing-catnet' then 'catnet_splicing_shadow'
                                when m.clave = 'splicing-trufor' then 'splicing_trufor_shadow'
                                when m.clave = 'contexto-geotemporal-reporte' then 'contexto_geotemporal_reporte'
                                when m.clave = 'hash-phash-imagehash' then 'duplicados_hashes' else m.clave end,
           'senales_esperadas', case when m.clave = 'recaptura-qtpillo-fft-v1' then jsonb_build_array('moire_fft')
                                     when m.clave = 'innti-dev' then jsonb_build_array('ia_generada_prob')
                                     when m.clave = 'splicing-catnet' then jsonb_build_array('splicing_prob')
                                     when m.clave = 'splicing-trufor' then jsonb_build_array('trufor_prob')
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
                   when m.clave = 'splicing-catnet'
                   then jsonb_build_object('timeout_ms', 450000)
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
