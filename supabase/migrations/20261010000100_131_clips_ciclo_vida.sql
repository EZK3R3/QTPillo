-- =============================================================================
-- QTPillo · lote 131 · ciclo de vida completo de los clips (purga de huérfanos y retención)
-- Fuente: Engram #7906 (plan CA-ingesta-clips-endurecimiento, T4/T5) · #7903 (CA)
-- Depende de: 119_clips_storage, 120_reportes_clips, 123_clips_auditoria, 124_endurecimiento_seguridad
--             (purgar_huerfanos_storage canónico + storage_purgas_huerfanos + url_codificar_segmento),
--             125_cola_posesion_y_limites (ejecutar_retencion por lotes), 127_clips_fotogramas,
--             128_clips_videos_temporales
-- Idempotente: sí (create or replace + revoke repetibles)
-- Forward-only: no elimina ni revierte objetos de 119–130 ni cambia firmas heredadas.
-- =============================================================================
-- Verificación de intención en el REMOTO por OBJETOS antes de numerar (heurísticas
-- `colisión de versión de migración` y `credenciales de proveedores remotos`, solo SELECT):
--   to_regclass('public.reportes_clips')            -> reportes_clips
--   to_regclass('public.clips_fotogramas')          -> clips_fotogramas
--   to_regclass('public.clips_videos_temporales')   -> clips_videos_temporales
--   to_regclass('public.video_hechos')              -> NULL
--   to_regclass('public.video_propuestas')          -> NULL
--   proname LIKE '%huerfano%'                        -> purgar_huerfanos_storage
--   proname LIKE '%retencion%'                        -> ejecutar_retencion,reconciliar_retencion,retencion_eventos_uso
--   firma purgar_huerfanos_storage(integer DEFAULT 1000) / ejecutar_retencion(boolean DEFAULT false)
--   storage.buckets evidencias-clips-originales / evidencias-videos-temporales -> presentes
--   schema_migrations: max(version)=20261007000200 (lote 128); 20261010000100 AUSENTE
--   columnas de lease de 129 en reportes_clips/clips_videos_temporales -> NONE (129 no aplicado)
-- => La INTENCIÓN de este lote NO estaba aplicada; el lote 131 se crea sin duplicar ni revertir.
--
-- Qué garantiza:
--   1. purgar_huerfanos_storage() extiende su unión de buckets a `evidencias-clips-originales`
--      y `evidencias-videos-temporales`, con el MISMO umbral de fotos (>8 días = recibo de 7
--      días + 1 de margen), sin repetición en 24 h y con fallo por objeto aislado. La firma y
--      el `returns integer` no cambian (compatibilidad con tests 124/125).
--   2. ejecutar_retencion() aplica las políticas activas de politicas_retencion a los datos de
--      video: al purgar un reporte (expediente/reporte_descartado) borra los objetos y las filas
--      de reportes_clips y clips_fotogramas, y sus videos temporales; además purga los videos
--      temporales con `expira_en` pasado (TTL propio del worker, sin plazos nuevos). La forma de
--      salida conserva simulado/ejecutado_en/expediente/pii_perfil y agrega conteos de video.
-- =============================================================================
begin;

-- Un candado ocupado aborta la migración en 10 s en lugar de esperarla detrás del tráfico.
set local lock_timeout = '10s';

-- -----------------------------------------------------------------------------
-- 1. Purga de huérfanos de Storage: clips originales y videos temporales
-- -----------------------------------------------------------------------------
create or replace function public.purgar_huerfanos_storage(p_lote integer default 1000)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url  text;
  v_key  text;
  v_req  bigint;
  v_ruta text;
  r      record;
  v_n    integer := 0;
begin
  if p_lote is null or p_lote < 1 or p_lote > 10000 then
    raise exception using errcode = '22023',
      message = 'lote_invalido: el lote de purga va de 1 a 10000';
  end if;

  v_url := public.vault_secreto('supabase_url');
  v_key := public.vault_secreto('service_role_key');

  for r in
    select o.bucket_id, o.name, o.created_at
      from storage.objects o
     where (
       -- Fotos: original vigente >8 días sin fila en evidencias (predicado heredado intacto).
       ( o.bucket_id = 'evidencias-originales'
         and o.created_at < now() - interval '8 days'
         and public.storage_objeto_vigente(to_jsonb(o))
         and not exists (select 1 from public.evidencias e where e.ruta_storage = o.name) )
       or
       -- Clips: original vigente >8 días sin fila en reportes_clips ni constancia vigente de
       -- subida (api.clip_recibido, ruta_sha256 del objeto, últimos 7 días del recibo).
       ( o.bucket_id = 'evidencias-clips-originales'
         and o.created_at < now() - interval '8 days'
         and public.storage_objeto_vigente(to_jsonb(o))
         and not exists (select 1 from public.reportes_clips c where c.ruta_storage = o.name)
         and not exists (select 1 from public.auditoria_log al
                          where al.accion = 'api.clip_recibido'
                            and al.actor_id::text = split_part(o.name, '/', 1)
                            and al.detalle ->> 'ruta_sha256' = encode(extensions.digest(o.name, 'sha256'), 'hex')
                            and al.ocurrido_en > now() - interval '7 days') )
       or
       -- Videos temporales >8 días sin solicitud que los referencie (fuera de vencido).
       ( o.bucket_id = 'evidencias-videos-temporales'
         and o.created_at < now() - interval '8 days'
         and not exists (select 1 from public.clips_videos_temporales t
                          where t.ruta_storage = o.name and t.estado <> 'vencido') )
     )
       and not exists (select 1 from public.storage_purgas_huerfanos p
                        where p.bucket_id = o.bucket_id and p.nombre = o.name
                          and p.solicitado_en > now() - interval '24 hours')
     order by o.created_at
     limit p_lote
  loop
    -- Cada segmento de la ruta va codificado; un objeto que falla al pedirse no detiene a los demás.
    begin
      select string_agg(public.url_codificar_segmento(seg), '/' order by pos)
        into v_ruta
        from regexp_split_to_table(r.name, '/') with ordinality as t(seg, pos);

      select net.http_delete(
               url     := v_url || '/storage/v1/object/' || r.bucket_id || '/' || v_ruta,
               headers := jsonb_build_object('Authorization', 'Bearer ' || v_key))
        into v_req;

      insert into public.storage_purgas_huerfanos as p (bucket_id, nombre, solicitado_en, intentos, request_id)
      values (r.bucket_id, r.name, now(), 1, v_req)
      on conflict (bucket_id, nombre)
      do update set solicitado_en = excluded.solicitado_en,
                    intentos      = p.intentos + 1,
                    request_id    = excluded.request_id;
      v_n := v_n + 1;
    exception when others then
      raise warning 'purgar_huerfanos_storage: no se pudo pedir el borrado de %/%: %', r.bucket_id, r.name, sqlerrm;
    end;
  end loop;

  delete from public.storage_purgas_huerfanos p
   where p.solicitado_en < now() - interval '30 days';

  return v_n;
end;
$$;

comment on function public.purgar_huerfanos_storage(integer) is
  'QTPillo: pide a la Storage API el borrado de hasta p_lote objetos huérfanos de más de 8 días '
  'vigentes (fotos sin fila en evidencias; clips sin fila en reportes_clips ni constancia de '
  'subida; videos temporales sin solicitud que los referencie), con la ruta codificada por '
  'segmento, y registra cada solicitud en storage_purgas_huerfanos; no repite un objeto en 24 h '
  'ni se detiene si una solicitud falla. Solo pg_cron (job storage_huerfanos_purgar, cada hora) '
  'y ejecutar_retencion().';

revoke all on function public.purgar_huerfanos_storage(integer)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;

-- -----------------------------------------------------------------------------
-- 2. Retención: las políticas activas alcanzan también los datos de video
-- -----------------------------------------------------------------------------
create or replace function public.ejecutar_retencion(p_simular boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  pol        public.politicas_retencion%rowtype;
  r          record;
  rc         record;
  v_url      text;
  v_key      text;
  v_req      bigint;
  v_result   jsonb := '{}'::jsonb;
  v_n        integer;
  v_n_clip   integer;
  v_n_foto   integer;
  v_n_temp   integer;
  -- Tope por corrida: el trabajo pendiente lo continúa la corrida siguiente.
  v_lote        constant integer := 500;
  v_lote_filas  constant integer := 20000;
begin
  if not p_simular then
    v_url := public.vault_secreto('supabase_url');
    v_key := public.vault_secreto('service_role_key');
  end if;

  for pol in select * from public.politicas_retencion p where p.activa loop

    -- ---------------------------------------------------------------------
    -- evidencia_original: borra el BINARIO; la fila y su sha256 permanecen
    -- ---------------------------------------------------------------------
    if pol.clave = 'evidencia_original' then
      v_n := 0;
      for r in
        select e.id, e.bucket, e.ruta_storage, e.sha256_servidor, e.reporte_id
          from public.evidencias e
          join public.reportes rp on rp.id = e.reporte_id
         where e.tipo = 'original'
           and e.purgado_en is null
           and e.purga_request_id is null
           and rp.decision_final_en is not null
           and rp.decision_final_en < now() - make_interval(days => pol.dias)
         order by rp.decision_final_en
         limit v_lote
      loop
        perform public.emitir_custodia(
          r.reporte_id, 'retencion_solicitada', 'sistema', null, 'evidencia', r.id,
          jsonb_build_object('politica_id', pol.id::text, 'politica', pol.clave,
                             'dias', pol.dias, 'sha256', r.sha256_servidor));

        if not p_simular then
          select net.http_delete(
                   url     := v_url || '/storage/v1/object/' || r.bucket || '/' || r.ruta_storage,
                   headers := jsonb_build_object('Authorization', 'Bearer ' || v_key))
            into v_req;
          update public.evidencias e set purga_request_id = v_req where e.id = r.id;
        end if;
        v_n := v_n + 1;
      end loop;
      v_result := v_result || jsonb_build_object(pol.clave, v_n);

    -- ---------------------------------------------------------------------
    -- pii_perfil: anula el alias, deja rol e historial de autoría intactos
    -- ---------------------------------------------------------------------
    elsif pol.clave = 'pii_perfil' then
      with objetivo as (
        select p.id from public.perfiles p
         where p.alias is not null
           and p.anonimizado_en is null
           and not exists (
             select 1 from public.reportes rp
              where rp.autor_id = p.id
                and rp.estado not in ('aprobado','rechazado','descartado','duplicado','purgado'))
           and coalesce((select max(rp.decision_final_en) from public.reportes rp
                          where rp.autor_id = p.id), p.creado_en)
               < now() - make_interval(days => pol.dias)
         limit v_lote
      )
      update public.perfiles p
         set alias = null, anonimizado_en = now()
        from objetivo o where p.id = o.id;
      get diagnostics v_n = row_count;
      v_result := v_result || jsonb_build_object(pol.clave, v_n);

    -- ---------------------------------------------------------------------
    -- auditoría: anonimizar a 90 días / borrar filas a 365 (dos políticas)
    -- ---------------------------------------------------------------------
    elsif pol.accion = 'anonimizar' and pol.clave like 'auditoria_ip_ua%' then
      update public.auditoria_log al
         set ip = null, user_agent = null
       where al.id in (
         select x.id from public.auditoria_log x
          where (x.ip is not null or x.user_agent is not null)
            and x.ocurrido_en < now() - make_interval(days => pol.dias)
          limit v_lote_filas);
      get diagnostics v_n = row_count;
      v_result := v_result || jsonb_build_object(pol.clave, v_n);

    elsif pol.accion = 'borrar_filas' and pol.clave like 'auditoria_ip_ua%' then
      delete from public.auditoria_log al
       where al.id in (
         select x.id from public.auditoria_log x
          where x.ocurrido_en < now() - make_interval(days => pol.dias)
          order by x.ocurrido_en
          limit v_lote_filas);
      get diagnostics v_n = row_count;
      v_result := v_result || jsonb_build_object(pol.clave, v_n);

    -- ---------------------------------------------------------------------
    -- expediente / reporte_descartado: vacía lo identificable, conserva la cadena.
    -- Además arrastra el ciclo de vida del video del reporte: objetos y filas de
    -- reportes_clips y clips_fotogramas, y sus videos temporales.
    -- ---------------------------------------------------------------------
    elsif pol.accion = 'purgar_reporte' then
      v_n := 0;
      v_n_clip := 0;
      v_n_foto := 0;
      v_n_temp := 0;
      for r in
        select rp.id, rp.ubicacion
          from public.reportes rp
         where rp.estado <> 'purgado'
           and (
             (pol.clave = 'expediente'
                and rp.decision_final_en is not null
                and rp.decision_final_en < now() - make_interval(days => pol.dias))
             or
             (pol.clave = 'reporte_descartado'
                and rp.estado = 'descartado'
                and rp.estado_cambiado_en < now() - make_interval(days => pol.dias)))
         limit v_lote
      loop
        -- Clip original: pide el borrado del objeto WORM y elimina su fila.
        for rc in
          select c.reporte_id, c.ruta_storage, c.sha256_servidor
            from public.reportes_clips c
           where c.reporte_id = r.id
        loop
          perform public.emitir_custodia(
            r.id, 'retencion_solicitada', 'sistema', null, 'evidencia', rc.reporte_id,
            jsonb_build_object('politica', pol.clave, 'dias', pol.dias, 'objeto', 'clip',
                               'bucket', 'evidencias-clips-originales', 'sha256', rc.sha256_servidor));
          if not p_simular then
            select net.http_delete(
                     url     := v_url || '/storage/v1/object/evidencias-clips-originales/' || rc.ruta_storage,
                     headers := jsonb_build_object('Authorization', 'Bearer ' || v_key))
              into v_req;
          end if;
          delete from public.reportes_clips c where c.reporte_id = rc.reporte_id;
          v_n_clip := v_n_clip + 1;
        end loop;

        -- Fotogramas anonimizados: borra el objeto derivado y su fila.
        for rc in
          select f.id, f.ruta_storage, f.sha256
            from public.clips_fotogramas f
           where f.reporte_id = r.id
        loop
          perform public.emitir_custodia(
            r.id, 'retencion_solicitada', 'sistema', null, 'evidencia', rc.id,
            jsonb_build_object('politica', pol.clave, 'dias', pol.dias, 'objeto', 'fotograma',
                               'bucket', 'evidencias-derivadas', 'sha256', rc.sha256));
          if not p_simular then
            select net.http_delete(
                     url     := v_url || '/storage/v1/object/evidencias-derivadas/' || rc.ruta_storage,
                     headers := jsonb_build_object('Authorization', 'Bearer ' || v_key))
              into v_req;
          end if;
          delete from public.clips_fotogramas f where f.id = rc.id;
          v_n_foto := v_n_foto + 1;
        end loop;

        -- Videos temporales del reporte: borra el objeto efímero y su fila.
        for rc in
          select t.id, t.ruta_storage
            from public.clips_videos_temporales t
           where t.reporte_id = r.id
        loop
          perform public.emitir_custodia(
            r.id, 'retencion_solicitada', 'sistema', null, 'evidencia', rc.id,
            jsonb_build_object('politica', pol.clave, 'dias', pol.dias, 'objeto', 'video_temporal',
                               'bucket', 'evidencias-videos-temporales'));
          if not p_simular then
            select net.http_delete(
                     url     := v_url || '/storage/v1/object/evidencias-videos-temporales/' || rc.ruta_storage,
                     headers := jsonb_build_object('Authorization', 'Bearer ' || v_key))
              into v_req;
          end if;
          delete from public.clips_videos_temporales t where t.id = rc.id;
          v_n_temp := v_n_temp + 1;
        end loop;

        delete from public.contexto_reporte c where c.reporte_id = r.id;
        update public.vehiculos_reporte v set placa = null where v.reporte_id = r.id;
        -- El motivo es texto libre de hasta 2000 caracteres escrito por una persona y
        -- puede contener datos de terceros. Su hash ya está en la cadena, así que
        -- anular el texto conserva la PRUEBA sin conservar el dato.
        update public.decisiones d set motivo = null where d.reporte_id = r.id;

        -- Constancia de QUÉ se anonimizó y bajo qué política, antes del cambio de estado
        -- (que emite reporte_purgado por su propio trigger).
        perform public.emitir_custodia(
          r.id, 'retencion_datos_anonimizados', 'sistema', null, 'politica_retencion', pol.id,
          jsonb_build_object('politica', pol.clave, 'dias', pol.dias,
                             'campos', jsonb_build_array('descripcion_ciudadano', 'ubicacion',
                                                         'contexto_reporte', 'placa', 'motivo',
                                                         'metadatos_captura')));

        update public.reportes rp
           set descripcion_ciudadano = null,
               -- Sin marca ni modelo del teléfono (trg_reportes_metadatos_inmutables lo admite
               -- solo en esta transición a purgado).
               metadatos_captura = public.metadatos_captura_anonimizados(rp.metadatos_captura),
               -- ~100 m de resolución: sigue situando el hecho, deja de señalar un punto
               ubicacion  = extensions.st_setsrid(extensions.st_makepoint(
                              round(extensions.st_x(rp.ubicacion::extensions.geometry)::numeric, 3)::double precision,
                              round(extensions.st_y(rp.ubicacion::extensions.geometry)::numeric, 3)::double precision
                            ), 4326)::extensions.geography,
               purgado_en = now(),
               estado     = 'purgado'
         where rp.id = r.id;
        v_n := v_n + 1;
      end loop;
      v_result := v_result || jsonb_build_object(pol.clave, v_n)
                          || jsonb_build_object('clips_originales',
                               coalesce((v_result ->> 'clips_originales')::integer, 0) + v_n_clip)
                          || jsonb_build_object('clips_fotogramas',
                               coalesce((v_result ->> 'clips_fotogramas')::integer, 0) + v_n_foto)
                          || jsonb_build_object('clips_temporales',
                               coalesce((v_result ->> 'clips_temporales')::integer, 0) + v_n_temp);
    end if;

  end loop;

  -- ---------------------------------------------------------------------
  -- Videos temporales vencidos por su propio TTL (expira_en pasado) o ya marcados
  -- vencido: independientes del reporte. El TTL lo fija el worker; aquí no hay plazo nuevo.
  -- ---------------------------------------------------------------------
  v_n_temp := 0;
  for rc in
    select t.id, t.reporte_id, t.ruta_storage
      from public.clips_videos_temporales t
     where t.estado = 'vencido'
        or (t.estado = 'listo' and t.expira_en is not null and t.expira_en < now())
     order by t.expira_en
     limit v_lote
  loop
    perform public.emitir_custodia(
      rc.reporte_id, 'retencion_solicitada', 'sistema', null, 'evidencia', rc.id,
      jsonb_build_object('politica', 'video_temporal_vencido', 'objeto', 'video_temporal',
                         'bucket', 'evidencias-videos-temporales'));
    if not p_simular then
      select net.http_delete(
               url     := v_url || '/storage/v1/object/evidencias-videos-temporales/' || rc.ruta_storage,
               headers := jsonb_build_object('Authorization', 'Bearer ' || v_key))
        into v_req;
    end if;
    delete from public.clips_videos_temporales t where t.id = rc.id;
    v_n_temp := v_n_temp + 1;
  end loop;
  v_result := v_result || jsonb_build_object('clips_temporales_vencidos', v_n_temp);

  -- Huérfanos de Storage: los purga también el job horario storage_huerfanos_purgar.
  if not p_simular then
    v_result := v_result || jsonb_build_object('huerfanos_storage',
                                               public.purgar_huerfanos_storage(1000));
  end if;

  return v_result || jsonb_build_object('simulado', p_simular, 'ejecutado_en', now());
end;
$$;

comment on function public.ejecutar_retencion(boolean) is
  'QTPillo: aplica las políticas activas de politicas_retencion (binarios, PII, auditoría y '
  'purga de expedientes) y, al purgar un reporte, borra también los objetos y filas de video '
  '(reportes_clips, clips_fotogramas y sus videos temporales); además purga los videos '
  'temporales con expira_en pasado. Acota cada política por lote; los huérfanos los purga '
  'purgar_huerfanos_storage(1000). La forma de salida conserva simulado/ejecutado_en y suma '
  'conteos de video. Solo pg_cron (owner).';

revoke all on function public.ejecutar_retencion(boolean)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;

commit;
