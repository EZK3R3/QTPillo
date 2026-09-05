-- =============================================================================
-- QTPillo · lote 08 · retención automática y jobs programados
-- Fuente: docs/arquitectura/modelo-datos.md §5.23 a §5.29
-- Depende de: colas, custodia_auditoria, operacion, catálogos, pg_cron/pg_net/Vault
-- Idempotente: sí (cron.unschedule previo a cada cron.schedule)
-- =============================================================================
-- L06 exige que el ciclo de vida sea LEGAL, no solo automático: cada borrado deja su
-- evento de custodia citando la política que lo ordenó, y la CADENA SOBREVIVE a la
-- purga. Los hashes permanecen aunque el archivo desaparezca (C13-E1).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 5.23  ejecutar_retencion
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
  v_url      text;
  v_key      text;
  v_req      bigint;
  v_result   jsonb := '{}'::jsonb;
  v_n        integer;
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
      )
      update public.perfiles p
         set alias = null, anonimizado_en = now()
        from objetivo o where p.id = o.id;
      get diagnostics v_n = row_count;
      v_result := v_result || jsonb_build_object(pol.clave, v_n);

    -- ---------------------------------------------------------------------
    -- auditoría: anonimizar a 90 días / borrar filas a 365 (INC-20, dos políticas)
    -- ---------------------------------------------------------------------
    elsif pol.accion = 'anonimizar' and pol.clave like 'auditoria_ip_ua%' then
      update public.auditoria_log al
         set ip = null, user_agent = null
       where (al.ip is not null or al.user_agent is not null)
         and al.ocurrido_en < now() - make_interval(days => pol.dias);
      get diagnostics v_n = row_count;
      v_result := v_result || jsonb_build_object(pol.clave, v_n);

    elsif pol.accion = 'borrar_filas' and pol.clave like 'auditoria_ip_ua%' then
      delete from public.auditoria_log al
       where al.ocurrido_en < now() - make_interval(days => pol.dias);
      get diagnostics v_n = row_count;
      v_result := v_result || jsonb_build_object(pol.clave, v_n);

    -- ---------------------------------------------------------------------
    -- expediente / reporte_descartado: vacía lo identificable, conserva la cadena
    -- ---------------------------------------------------------------------
    elsif pol.accion = 'purgar_reporte' then
      v_n := 0;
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
      loop
        delete from public.contexto_reporte c where c.reporte_id = r.id;
        update public.vehiculos_reporte v set placa = null where v.reporte_id = r.id;
        -- INC-22: el motivo es texto libre de hasta 2000 caracteres escrito por una
        -- persona y puede contener datos de terceros. Su hash ya está en la cadena,
        -- así que anular el texto conserva la PRUEBA sin conservar el dato.
        update public.decisiones d set motivo = null where d.reporte_id = r.id;

        update public.reportes rp
           set descripcion_ciudadano = null,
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
      v_result := v_result || jsonb_build_object(pol.clave, v_n);
    end if;

  end loop;

  -- ---------------------------------------------------------------------
  -- Huérfanos de Storage: objetos de más de 24 h sin fila en evidencias, que
  -- deja un crear_reporte() abortado después de que el binario ya se subió.
  -- ---------------------------------------------------------------------
  if not p_simular then
    v_n := 0;
    for r in
      select o.name from storage.objects o
       where o.bucket_id = 'evidencias-originales'
         and o.created_at < now() - interval '24 hours'
         and not exists (select 1 from public.evidencias e where e.ruta_storage = o.name)
       limit 200
    loop
      select net.http_delete(
               url     := v_url || '/storage/v1/object/evidencias-originales/' || r.name,
               headers := jsonb_build_object('Authorization', 'Bearer ' || v_key))
        into v_req;
      v_n := v_n + 1;
    end loop;
    v_result := v_result || jsonb_build_object('huerfanos_storage', v_n);
  end if;

  return v_result || jsonb_build_object('simulado', p_simular, 'ejecutado_en', now());
end;
$$;

comment on function public.ejecutar_retencion(boolean) is
  'QTPillo §5.23. Con p_simular := true NO llama a pg_net, lo que hace la función testeable '
  'sin red (C13-E1). NINGUNA acción toca custodia_eventos: tras purgar, verificar_cadena() '
  'debe seguir devolviendo integra = true. Esa es la prueba de que la retención no destruye '
  'la prueba.';

-- -----------------------------------------------------------------------------
-- 5.24  reconciliar_retencion — cierra el ciclo asíncrono del borrado
-- -----------------------------------------------------------------------------
create or replace function public.reconciliar_retencion()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r      record;
  v_n    integer := 0;
begin
  for r in
    select e.id, e.reporte_id, e.sha256_servidor, e.purga_request_id, resp.status_code
      from public.evidencias e
      join net._http_response resp on resp.id = e.purga_request_id
     where e.purga_request_id is not null
       and e.purgado_en is null
  loop
    -- 200 = borrado; 404 = ya no estaba. Ambos cierran el ciclo.
    if r.status_code in (200, 404) then
      update public.evidencias e set purgado_en = now() where e.id = r.id;
      perform public.emitir_custodia(
        r.reporte_id, 'retencion_evidencia_borrada', 'sistema', null, 'evidencia', r.id,
        jsonb_build_object('evidencia_id', r.id::text,
                           'sha256', r.sha256_servidor,   -- el hash SOBREVIVE al archivo
                           'status', r.status_code));
      v_n := v_n + 1;
    end if;
    -- Cualquier otro status: se deja pendiente y se reintenta al día siguiente.
  end loop;

  return jsonb_build_object('reconciliadas', v_n, 'ejecutado_en', now());
end;
$$;

-- -----------------------------------------------------------------------------
-- 5.28  encolar_sellos_pendientes
-- -----------------------------------------------------------------------------
create or replace function public.encolar_sellos_pendientes()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r   record;
  v_n integer := 0;
begin
  for r in
    select s.id, s.proveedor, s.hash_sellado
      from public.sellos_tiempo s
     where s.estado = 'pendiente'
       and s.solicitado_en < now() - interval '30 minutes'
  loop
    perform pgmq.send('sellos', jsonb_build_object(
      'sello_id', r.id::text, 'proveedor', r.proveedor::text, 'hash', r.hash_sellado));
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- -----------------------------------------------------------------------------
-- 5.29  ping_actividad — mitigación de la pausa por inactividad del free tier
-- -----------------------------------------------------------------------------
create or replace function public.ping_actividad()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.auditoria_log (actor_tipo, accion, resultado)
  values ('sistema', 'sistema.ping', 'ok');
end;
$$;

comment on function public.ping_actividad() is
  'QTPillo §5.29: NO es una garantía formal. La actividad interna de pg_cron puede no '
  'contar como uso del proyecto para el proveedor; por eso el HANDOVER exige ADEMÁS una '
  'visita semanal manual al dashboard.';

-- -----------------------------------------------------------------------------
-- Los cuatro jobs (C13-E3)
-- -----------------------------------------------------------------------------
do $$
declare
  j record;
begin
  for j in
    select * from (values
      ('retencion_diaria',      '15 3 * * *',    'select public.ejecutar_retencion();'),
      ('retencion_reconciliar', '*/10 * * * *',  'select public.reconciliar_retencion();'),
      ('sellos_pendientes',     '*/30 * * * *',  'select public.encolar_sellos_pendientes();'),
      ('ping_actividad',        '0 */6 * * *',   'select public.ping_actividad();')
    ) as v(nombre, horario, sentencia)
  loop
    -- Idempotencia: desprogramar antes de programar evita duplicados al reaplicar.
    if exists (select 1 from cron.job c where c.jobname = j.nombre) then
      perform cron.unschedule(j.nombre);
    end if;
    perform cron.schedule(j.nombre, j.horario, j.sentencia);
  end loop;
end
$$;

-- Solo pg_cron (como postgres) ejecuta la retención: ningún rol de aplicación.
revoke execute on function public.ejecutar_retencion(boolean)   from public;
revoke execute on function public.reconciliar_retencion()       from public;
revoke execute on function public.encolar_sellos_pendientes()   from public;
revoke execute on function public.ping_actividad()              from public;
