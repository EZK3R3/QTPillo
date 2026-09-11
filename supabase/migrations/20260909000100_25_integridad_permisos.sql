-- QTPillo: permisos mínimos y referencias históricas del expediente.
-- Las credenciales de servicio se provisionan DESPUÉS de las migraciones.
-- Esta corrección revoca cualquier contraseña anterior de los dos roles del proyecto.
alter role qtpillo_worker password null;
alter role qtpillo_api password null;

revoke update on public.reportes, public.analisis from qtpillo_worker;
grant update (clasificacion_vigente_id) on public.reportes to qtpillo_worker;
grant update (pipeline_version, origen_dato) on public.analisis to qtpillo_worker;

-- El worker publica la clasificación mientras analiza. Una decisión humana o una
-- corrida cerrada ya no admiten sustituir el resultado visible del expediente.
-- INVOKER distingue UPDATE del worker de los triggers DEFINER de decisión.
create or replace function public.reportes_clasificacion_worker_guardia()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if current_user = 'qtpillo_worker'
     and new.clasificacion_vigente_id is distinct from old.clasificacion_vigente_id
     and old.estado <> 'en_analisis' then
    raise exception 'clasificacion_fuera_de_analisis: el worker no sustituye una clasificacion cerrada';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_reportes_clasificacion_worker on public.reportes;
create trigger trg_reportes_clasificacion_worker before update of clasificacion_vigente_id on public.reportes
for each row execute function public.reportes_clasificacion_worker_guardia();
revoke all on function public.reportes_clasificacion_worker_guardia() from public, anon, authenticated;

-- El ciudadano crea únicamente una corrida inicial con defaults del servidor.
revoke insert on public.analisis from authenticated;
grant insert (reporte_id, version) on public.analisis to authenticated;

create or replace function public.completar_analisis(p_analisis_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.analisis set estado = 'completado'
   where id = p_analisis_id and estado = 'en_proceso';
  if not found then
    raise exception 'analisis_no_en_proceso: %', p_analisis_id;
  end if;
end;
$$;
revoke all on function public.completar_analisis(uuid) from public, anon, authenticated;
grant execute on function public.completar_analisis(uuid) to qtpillo_worker;

create or replace function public.marcar_reporte_duplicado(p_reporte_id uuid, p_original_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.reportes set estado = 'duplicado', duplicado_de = p_original_id
   where id = p_reporte_id and estado in ('recibido','en_analisis');
  if not found then
    raise exception 'reporte_no_duplicable: %', p_reporte_id;
  end if;
  -- No queda un mensaje pendiente capaz de reabrir el reporte duplicado.
  update public.analisis set estado = 'cancelado'
   where reporte_id = p_reporte_id and estado in ('pendiente','en_proceso','incompleto','fallido');
end;
$$;
revoke all on function public.marcar_reporte_duplicado(uuid,uuid) from public, anon, authenticated;
grant execute on function public.marcar_reporte_duplicado(uuid,uuid) to qtpillo_worker;

-- La publicación congela también los perfiles retirados y sus relaciones con modelos.
create or replace function antifraude.perfil_retirado_inmutable()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.estado = 'vigente' then
    -- Serializa la publicación con una edición de la definición del modelo.
    perform m.id from public.modelos_ia m
     join antifraude.perfil_modelos pm on pm.modelo_id=m.id
     where pm.perfil_id=new.id order by m.id for share of m;
  end if;
  if old.estado = 'retirado' and
     (to_jsonb(new) - array['notas','actualizado_en']) is distinct from
     (to_jsonb(old) - array['notas','actualizado_en']) then
    raise exception 'perfil_retirado_inmutable: crear otro perfil para publicar cambios';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_perfil_retirado_inmutable on antifraude.perfiles_ejecucion;
drop trigger if exists trg_zz_perfil_retirado_inmutable on antifraude.perfiles_ejecucion;
create trigger trg_zz_perfil_retirado_inmutable before update on antifraude.perfiles_ejecucion
for each row execute function antifraude.perfil_retirado_inmutable();

create or replace function antifraude.perfil_modelos_inmutable()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_estado public.estado_perfil;
begin
  if tg_op = 'UPDATE' and new is not distinct from old then return new; end if;
  if tg_op in ('UPDATE','DELETE') then
    select estado into v_estado from antifraude.perfiles_ejecucion
     where id=old.perfil_id for update;
    if v_estado <> 'borrador' then
      raise exception 'perfil_modelos_inmutable: perfil publicado %', old.perfil_id;
    end if;
  end if;
  if tg_op in ('INSERT','UPDATE') then
    select estado into v_estado from antifraude.perfiles_ejecucion
     where id=new.perfil_id for update;
    if v_estado <> 'borrador' then
      raise exception 'perfil_modelos_inmutable: perfil publicado %', new.perfil_id;
    end if;
    return new;
  end if;
  return old;
end;
$$;
drop trigger if exists trg_perfil_modelos_inmutable on antifraude.perfil_modelos;
create trigger trg_perfil_modelos_inmutable before insert or update or delete on antifraude.perfil_modelos
for each row execute function antifraude.perfil_modelos_inmutable();

create or replace function public.modelo_publicado_inmutable()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- Retirar el modelo no altera lo ejecutado. Su definición sí exige otra fila.
  if (to_jsonb(new) - 'activo') is distinct from (to_jsonb(old) - 'activo')
     and exists (select 1 from antifraude.perfil_modelos pm
                  join antifraude.perfiles_ejecucion p on p.id=pm.perfil_id
                  where pm.modelo_id=old.id and p.estado in ('vigente','retirado')) then
    raise exception 'modelo_publicado_inmutable: crear una nueva version del modelo';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_modelo_publicado_inmutable on public.modelos_ia;
create trigger trg_modelo_publicado_inmutable before update on public.modelos_ia
for each row execute function public.modelo_publicado_inmutable();
revoke all on function public.modelo_publicado_inmutable() from public, anon, authenticated;

-- Lookup por ID: una corrida conserva sus versiones aunque se retire su perfil.
create or replace function antifraude.perfil_por_id(p_perfil_id uuid)
returns table (perfil_id uuid, clave text, calibrado boolean, pipeline jsonb,
 pesos jsonb, umbrales jsonb, bandas jsonb, regla_agregacion jsonb, modelos jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id, p.clave, p.calibracion_id is not null, cp.valor, cw.valor, cu.valor,
         cb.valor, p.regla_agregacion,
         coalesce((select jsonb_agg(jsonb_build_object('etapa',pm.etapa::text,
                    'modelo_id',pm.modelo_id::text,'clave',m.clave,'version',m.version)
                    order by pm.etapa::text,m.clave)
                   from antifraude.perfil_modelos pm join public.modelos_ia m on m.id=pm.modelo_id
                   where pm.perfil_id=p.id),'[]'::jsonb)
    from antifraude.perfiles_ejecucion p
    join public.configuraciones cp on cp.id=p.configuracion_pipeline_id
    join public.configuraciones cw on cw.id=p.configuracion_pesos_id
    join public.configuraciones cu on cu.id=p.configuracion_umbrales_id
    join public.configuraciones cb on cb.id=p.configuracion_bandas_id
   where p.id=p_perfil_id and p.estado in ('vigente','retirado')
     and (coalesce(nullif(current_setting('role',true),'none'),session_user) = 'qtpillo_worker'
          or public.app_es_validador());
$$;
revoke all on function antifraude.perfil_por_id(uuid) from public, anon, authenticated;
grant execute on function antifraude.perfil_por_id(uuid) to authenticated, qtpillo_worker;

-- FK compuestas: el ID existente no basta; también debe pertenecer al expediente.
do $$ begin
  if not exists (select 1 from pg_constraint where conname='analisis_id_reporte_uq' and conrelid='public.analisis'::regclass) then
    alter table public.analisis add constraint analisis_id_reporte_uq unique(id,reporte_id);
  end if;
  if not exists (select 1 from pg_constraint where conname='evidencias_id_reporte_uq' and conrelid='public.evidencias'::regclass) then
    alter table public.evidencias add constraint evidencias_id_reporte_uq unique(id,reporte_id);
  end if;
  if not exists (select 1 from pg_constraint where conname='clasificaciones_id_reporte_uq' and conrelid='public.clasificaciones'::regclass) then
    alter table public.clasificaciones add constraint clasificaciones_id_reporte_uq unique(id,reporte_id);
  end if;
  if not exists (select 1 from pg_constraint where conname='scores_id_reporte_uq' and conrelid='antifraude.scores'::regclass) then
    alter table antifraude.scores add constraint scores_id_reporte_uq unique(id,reporte_id);
  end if;
  if not exists (select 1 from pg_constraint where conname='clasificaciones_analisis_reporte_fk' and conrelid='public.clasificaciones'::regclass) then
    alter table public.clasificaciones add constraint clasificaciones_analisis_reporte_fk
 foreign key(analisis_id,reporte_id) references public.analisis(id,reporte_id);
  end if;
  if not exists (select 1 from pg_constraint where conname='vehiculos_evidencia_reporte_fk' and conrelid='public.vehiculos_reporte'::regclass) then
    alter table public.vehiculos_reporte add constraint vehiculos_evidencia_reporte_fk
 foreign key(evidencia_id,reporte_id) references public.evidencias(id,reporte_id);
  end if;
  if not exists (select 1 from pg_constraint where conname='evidencias_derivada_reporte_fk' and conrelid='public.evidencias'::regclass) then
    alter table public.evidencias add constraint evidencias_derivada_reporte_fk
 foreign key(derivada_de,reporte_id) references public.evidencias(id,reporte_id);
  end if;
  if not exists (select 1 from pg_constraint where conname='reportes_score_reporte_fk' and conrelid='public.reportes'::regclass) then
    alter table public.reportes add constraint reportes_score_reporte_fk
 foreign key(score_vigente_id,id) references antifraude.scores(id,reporte_id);
  end if;
  if not exists (select 1 from pg_constraint where conname='reportes_clasificacion_reporte_fk' and conrelid='public.reportes'::regclass) then
    alter table public.reportes add constraint reportes_clasificacion_reporte_fk
 foreign key(clasificacion_vigente_id,id) references public.clasificaciones(id,reporte_id);
  end if;
  if not exists (select 1 from pg_constraint where conname='decisiones_score_reporte_fk' and conrelid='public.decisiones'::regclass) then
    alter table public.decisiones add constraint decisiones_score_reporte_fk
 foreign key(score_id,reporte_id) references antifraude.scores(id,reporte_id);
  end if;
  if not exists (select 1 from pg_constraint where conname='decisiones_clasificacion_reporte_fk' and conrelid='public.decisiones'::regclass) then
    alter table public.decisiones add constraint decisiones_clasificacion_reporte_fk
 foreign key(clasificacion_ia_id,reporte_id) references public.clasificaciones(id,reporte_id);
  end if;
end $$;

create or replace function public.decisiones_referencias()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_score uuid; v_estado public.estado_reporte;
begin
  select score_vigente_id,estado into v_score,v_estado from public.reportes where id=new.reporte_id for update;
  if (new.accion = 'devolver' and v_estado not in ('en_revision','error_analisis'))
     or (new.accion <> 'devolver' and v_estado <> 'en_revision') then
    raise exception 'decision_estado_invalido: el reporte no admite la decision';
  end if;
  if new.score_id is not null and new.score_id is distinct from v_score
     and exists (select 1 from antifraude.scores where id=new.score_id) then
    raise exception 'decision_score_no_vigente: el score debe ser el oficial del reporte';
  end if;
  -- La fecha probatoria de la decisión nunca viene del cliente.
  new.creado_en := now();
  return new;
end;
$$;
drop trigger if exists trg_decisiones_referencias on public.decisiones;
create trigger trg_decisiones_referencias before insert on public.decisiones
for each row execute function public.decisiones_referencias();

create or replace function antifraude.senales_referencias()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_reporte uuid; v_evidencia_reporte uuid;
begin
  select reporte_id into v_reporte from public.analisis where id=new.analisis_id for share;
  select reporte_id into v_evidencia_reporte from public.evidencias where id=new.evidencia_id for share;
  if v_reporte is distinct from v_evidencia_reporte then
    raise exception 'senal_reporte_incoherente: evidencia ajena a la corrida';
  end if;
  if new.evidencia_salida_id is not null then
    select reporte_id into v_evidencia_reporte from public.evidencias where id=new.evidencia_salida_id for share;
    if v_reporte is distinct from v_evidencia_reporte then
      raise exception 'senal_reporte_incoherente: salida ajena a la corrida';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_senales_referencias on antifraude.senales_antifraude;
create trigger trg_senales_referencias before insert on antifraude.senales_antifraude
for each row execute function antifraude.senales_referencias();

revoke all on function antifraude.perfil_retirado_inmutable(), antifraude.perfil_modelos_inmutable(),
 public.decisiones_referencias(), antifraude.senales_referencias() from public, anon, authenticated;

-- Entradas declaradas: los hechos y las salidas del motor no son columnas de ingesta.
revoke insert on public.reportes, public.evidencias from authenticated;
grant insert (id,ubicacion,precision_gps_m,capturado_en,tap_x,tap_y,
 tipo_vehiculo_declarado,descripcion_ciudadano,aviso_legal_id,consentimiento_hash,
 cliente_version,origen_captura,fingerprint_dispositivo,reporte_externo_id)
 on public.reportes to authenticated;
grant insert (id,reporte_id,tipo,orden,bucket,ruta_storage,mime,tamano_bytes,
 ancho_px,alto_px,sha256_servidor,hash_cliente) on public.evidencias to authenticated;

-- El código de acceso es cerrado: nunca se conserva texto libre en custodia.
create or replace function public.registrar_acceso_evidencia(
  p_evidencia_id uuid,
  p_motivo       text default 'consulta')
returns table (bucket text, ruta_storage text, ttl_segundos integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  e          public.evidencias%rowtype;
  v_autor    uuid;
  v_uid      uuid := (select auth.uid());
  v_rol      public.rol_usuario := public.app_rol();
  -- Dentro de una función SECURITY DEFINER, current_user es el OWNER: no sirve para
  -- saber quién llama. El rol efectivo es el de `set role` si lo hubo, y si no el rol
  -- con el que se abrió la sesión (que es como se conectan el worker y la API).
  v_rol_conexion text := coalesce(nullif(current_setting('role', true), 'none'), session_user);
  v_actor    public.actor_tipo;
  v_permitido boolean := false;
begin
  select * into e from public.evidencias x where x.id = p_evidencia_id;
  if not found then
    raise exception 'evidencia_inexistente: %', p_evidencia_id;
  end if;

  select r.autor_id into v_autor from public.reportes r where r.id = e.reporte_id;

  -- El AUTOR solo puede pedir DERIVADAS de sus propios reportes.
  if v_uid is not null and v_uid = v_autor and e.tipo <> 'original' then
    v_permitido := true;
    v_actor := 'ciudadano';
  elsif v_rol in ('validador','administrador') then
    v_permitido := true;
    v_actor := case v_rol when 'administrador' then 'administrador'::public.actor_tipo
                          else 'validador'::public.actor_tipo end;
  elsif v_rol_conexion = 'qtpillo_worker' then
    v_permitido := true;
    v_actor := 'ia';
  elsif v_rol_conexion = 'qtpillo_api' then
    -- Cliente de integración autenticado por api key (sin usuario humano detrás).
    v_permitido := true;
    v_actor := 'integracion';
  end if;

  if not v_permitido then
    raise exception 'acceso_denegado: no autorizado a la evidencia %', p_evidencia_id;
  end if;

  if coalesce(p_motivo,'consulta') not in ('consulta','revision','analisis','mcp','verificacion_integridad') then
    raise exception 'motivo_codigo_invalido: se requiere un codigo de acceso permitido';
  end if;

  -- El motivo en TEXTO no entra a la cadena: 'motivo' es clave prohibida del payload.
  perform public.emitir_custodia(
    e.reporte_id, 'evidencia_accedida', v_actor, v_uid, 'evidencia', e.id,
    jsonb_build_object('evidencia_id', e.id::text,
                       'tipo', e.tipo::text,
                       'motivo_codigo', coalesce(p_motivo, 'consulta')));

  insert into public.auditoria_log
    (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado)
  values (v_actor, v_uid, v_rol::text, 'evidencia.url_firmada', 'evidencia', e.id,
          e.reporte_id, 'ok');

  bucket       := e.bucket;
  ruta_storage := e.ruta_storage;
  -- TTL corto en el original: limita la ventana en que el enlace sirve si se filtra.
  ttl_segundos := case when e.tipo = 'original' then 60 else 300 end;
  return next;
end;
$$;
