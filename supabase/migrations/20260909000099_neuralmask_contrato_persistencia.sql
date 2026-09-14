-- =============================================================================
-- QTPillo · NeuralMask contrato de persistencia y privacidad
-- CA: CA-neuralmask-contrato-persistencia-y-privacidad
-- Fuente: docs/arquitectura/modelo-datos.md §3.3.2, §5.21, §5.23/5.24, §6, §7, §8.1
-- Depende de: 20260904001500_funciones_publicas (registrar_acceso_evidencia vigente),
--              20260904000600_reportes_evidencias (evidencias + write-once),
--              20260904000800_custodia_auditoria (cadena sin PII, INC-05),
--              20260904001400_jobs (retencion), 20260904002000_datos_parametros_2026 (seeds)
-- Idempotente: si (CREATE OR REPLACE + ADD CONSTRAINT solo si falta + upserts)
-- =============================================================================
-- Contrato:
--   - Acceso excepcional SOLO-A con motivo codificado SOLO para originales;
--     derivadas usan la matriz ordinaria SIN motivo (motivo se ignora).
--   - TTLs reutilizados: 60s originales / 300s derivadas. Sin valores nuevos.
--   - Guards de derivada: derivada_de + modelo_id + regiones NOT NULL para
--     tipos redactada/miniatura; regiones validadas contra regiones_redactadas.v1.
--   - Idempotencia simple: UNIQUE (derivada_de, tipo, modelo_id) para
--     redactada/miniatura + helper neuralmask_derivada_valida() + write-once
--     vigente (UPDATE de columnas probatorias ya aborta).
--   - Reconciliacion Storage<->fila antes de declarar exito (helper + worker).
--   - Retencion: upsert de los 6 defaults del CA (no DELETE, no filas nuevas).
--   - NUNCA: tablas nuevas, tercera imagen, binarios codificados en texto,
--     enlaces firmados o recortes persistidos,
--     motivo en claro en cadena, service_role fuera de §6.5, db push/reset.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. registrar_acceso_evidencia ramificada por tipo
--    Firma compatible: p_motivo pasa a DEFAULT NULL (antes 'consulta').
--    - tipo='original': exige app_rol()='administrador' AND p_motivo IN enum
--      cerrado; otro rol -> 'acceso_denegado'; admin sin motivo valido ->
--      'motivo_no_codificado'. Payload con motivo_codigo. TTL 60.
--    - derivada (redactada/miniatura/mapa_forense): matriz ordinaria SIN motivo
--      (autor derivadas propias, V/A todas, worker); p_motivo se ignora.
--      Payload SIN motivo_codigo. TTL 300.
--    El read interno del pipeline (services/worker con service_role para generar
--    derivadas) NO usa este camino; la rama worker aqui no cambia por compat.
-- -----------------------------------------------------------------------------
create or replace function public.registrar_acceso_evidencia(
  p_evidencia_id uuid,
  p_motivo       text default null)
returns table (bucket text, ruta_storage text, ttl_segundos integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  e           public.evidencias%rowtype;
  v_autor     uuid;
  v_uid       uuid := (select auth.uid());
  v_rol       public.rol_usuario := public.app_rol();
  v_actor     public.actor_tipo;
  v_permitido boolean := false;
  v_motivo    text;
  -- En SECURITY DEFINER current_user es el OWNER; v_rol_conexion detecta el rol
  -- efectivo del caller (set role / sesion inicial = session_user).
  v_rol_conexion text := coalesce(nullif(current_setting('role', true), 'none'), session_user);
begin
  select * into e from public.evidencias x where x.id = p_evidencia_id;
  if not found then
    raise exception 'evidencia_inexistente: %', p_evidencia_id;
  end if;

  select r.autor_id into v_autor from public.reportes r where r.id = e.reporte_id;

  -- Rama ORIGINAL: acceso excepcional solo-A con motivo codificado.
  if e.tipo = 'original' then
    if v_rol_conexion = 'qtpillo_worker' then
      v_permitido := true;
      v_actor := 'ia';
    elsif v_rol = 'administrador'
      and p_motivo in ('peritaje_judicial','auditoria_custodia','investigacion_fraude') then
      v_permitido := true;
      v_actor := 'administrador';
      -- motivo_codigo pasa (igualdad exacta, nunca like); 'motivo' en claro NUNCA
      -- entra a la cadena (§5.3/INC-05). Solo se setea en la rama admin.
      v_motivo := p_motivo;
    elsif v_rol = 'administrador' then
      raise exception 'motivo_no_codificado: el acceso al original exige motivo en '
        '(peritaje_judicial, auditoria_custodia, investigacion_fraude)';
    else
      raise exception 'acceso_denegado: no autorizado a la evidencia %', p_evidencia_id;
    end if;

    if not v_permitido then
      raise exception 'acceso_denegado: no autorizado a la evidencia %', p_evidencia_id;
    end if;

    -- Worker (lectura interna del pipeline): su acceso NO es humano, el evento
    -- sale sin motivo_codigo en cadena y sin detalle en auditoria_log, igual que
    -- las derivadas. Admin (acceso humano): motivo_codigo SI va a la cadena y
    -- a auditoria_log.detalle.
    if v_actor = 'ia' then
      perform public.emitir_custodia(
        e.reporte_id, 'evidencia_accedida', v_actor, v_uid, 'evidencia', e.id,
        jsonb_build_object('evidencia_id', e.id::text,
                           'tipo', e.tipo::text));

      insert into public.auditoria_log
        (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, reporte_id,
         resultado)
      values (v_actor, v_uid, v_rol::text, 'evidencia.url_firmada', 'evidencia', e.id,
              e.reporte_id, 'ok');
    else
      perform public.emitir_custodia(
        e.reporte_id, 'evidencia_accedida', v_actor, v_uid, 'evidencia', e.id,
        jsonb_build_object('evidencia_id', e.id::text,
                           'tipo', e.tipo::text,
                           'motivo_codigo', left(v_motivo, 40)));

      insert into public.auditoria_log
        (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, reporte_id,
         resultado, detalle)
      values (v_actor, v_uid, v_rol::text, 'evidencia.url_firmada', 'evidencia', e.id,
              e.reporte_id, 'ok',
              jsonb_build_object('motivo_codigo', left(v_motivo, 40)));
    end if;

    bucket       := e.bucket;
    ruta_storage := e.ruta_storage;
    ttl_segundos := 60;
    return next;
    return;
  end if;

  -- Rama DERIVADA: matriz ordinaria vigente, SIN motivo (se ignora p_motivo).
  if v_uid is not null and v_uid = v_autor then
    v_permitido := true;
    v_actor := 'ciudadano';
  elsif v_rol in ('validador','administrador') then
    v_permitido := true;
    v_actor := case v_rol when 'administrador' then 'administrador'::public.actor_tipo
                          else 'validador'::public.actor_tipo end;
  elsif v_rol_conexion = 'qtpillo_worker' then
    v_permitido := true;
    v_actor := 'ia';
  end if;

  if not v_permitido then
    raise exception 'acceso_denegado: no autorizado a la evidencia %', p_evidencia_id;
  end if;

  perform public.emitir_custodia(
    e.reporte_id, 'evidencia_accedida', v_actor, v_uid, 'evidencia', e.id,
    jsonb_build_object('evidencia_id', e.id::text,
                       'tipo', e.tipo::text));

  insert into public.auditoria_log
    (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado)
  values (v_actor, v_uid, v_rol::text, 'evidencia.url_firmada', 'evidencia', e.id,
          e.reporte_id, 'ok');

  bucket       := e.bucket;
  ruta_storage := e.ruta_storage;
  ttl_segundos := 300;
  return next;
end;
$$;

comment on function public.registrar_acceso_evidencia(uuid, text) is
  'QTPillo NeuralMask §3 CA + §5.21: acceso excepcional SOLO-A con motivo codificado '
  'SOLO para originales (peritaje_judicial|auditoria_custodia|investigacion_fraude); '
  'derivadas usan la matriz ordinaria SIN motivo (p_motivo se ignora) y su payload '
  'NO lleva motivo_codigo. TTL 60s originales / 300s derivadas. Texto libre solo en '
  'auditoria_log.detalle.motivo_detalle (<=200), nunca en custodia (clave motivo '
  'prohibida por §5.3/INC-05). Validador pierde el acceso a originales por este '
  'camino (cambia el vigente). Worker usa v_rol_conexion para detectar el rol '
  'efectivo en SECURITY DEFINER; su lectura interna no incluye motivo_codigo en '
  'cadena (no es acceso humano).';

revoke execute on function public.registrar_acceso_evidencia(uuid, text) from public;
grant  execute on function public.registrar_acceso_evidencia(uuid, text)
       to authenticated, qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 2. Guards de derivada: derivada_de + modelo_id + regiones NOT NULL para
--    redactada/miniatura; regiones validadas contra regiones_redactadas.v1
--    (tipo rostro|placa, bbox 0..1, max 64, sin contenido, additionalProperties
--    false). Mismo JSON en PG y app (contract-first).
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'evidencias_derivada_guards') then
    alter table public.evidencias
      add constraint evidencias_derivada_guards check (
        tipo not in ('redactada','miniatura')
        or (derivada_de is not null and modelo_id is not null
            and regiones_redactadas is not null));
  end if;

  if not exists (select 1 from pg_constraint where conname = 'evidencias_regiones_esquema') then
    alter table public.evidencias
      add constraint evidencias_regiones_esquema check (
        regiones_redactadas is null or extensions.json_matches_schema(
          '{"type":"array","maxItems":64,"items":{"type":"object",'
          '"additionalProperties":false,"required":["tipo","bbox"],'
          '"properties":{"tipo":{"type":"string","enum":["rostro","placa"]},'
          '"bbox":{"type":"array","minItems":4,"maxItems":4,'
          '"items":{"type":"number","minimum":0,"maximum":1}}}}}'::json,
          regiones_redactadas::json));
  end if;
end
$$;

comment on constraint evidencias_derivada_guards on public.evidencias is
  'NeuralMask: derivada (redactada/miniatura) siempre trazable: derivada_de + '
  'modelo_id + regiones_redactadas NOT NULL. Originales con modelo_id/regiones NULL.';
comment on constraint evidencias_regiones_esquema on public.evidencias is
  'NeuralMask regiones_redactadas.v1: [{tipo rostro|placa, bbox [x,y,w,h] 0..1}], '
  'max 64, sin contenido oculto. Misma forma que detecciones.v1 (bbox 0..1).';

-- -----------------------------------------------------------------------------
-- 3. Idempotencia simple: una derivada por (original, tipo, modelo). El reintento
--    con derivada valida reutiliza (helper abajo); este UNIQUE impide duplicados
--    y el trigger evidencias_write_once vigente impide sobrescribir bytes
--    distintos por UPDATE (sha256/tamano/ruta/derivada_de son write-once).
-- -----------------------------------------------------------------------------
create unique index if not exists evidencias_derivada_unica
  on public.evidencias (derivada_de, tipo, modelo_id)
  where tipo in ('redactada','miniatura');

-- -----------------------------------------------------------------------------
-- 4. Helper de reconciliacion: retorna la derivada existente solo si fila +
--    objeto Storage estan reconciliados (objeto presente, sha con formato, fila
--    no purgada). El worker lo llama antes de generar (reuse sin nueva
--    fila/evento/objeto). La verificacion byte-a-byte (tamano+sha contra el
--    objeto) la hace el worker tras descargar; aqui no se declara exito
--    descoordinado: sin objeto reconciliado se retorna NULL.
-- -----------------------------------------------------------------------------
create or replace function public.neuralmask_derivada_valida(
  p_original_id uuid,
  p_modelo_id   uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  select e.id into v_id
    from public.evidencias e
   where e.tipo = 'redactada'
     and e.derivada_de = p_original_id
     and e.modelo_id = p_modelo_id
     and e.purgado_en is null
     and e.sha256_servidor ~ '^[0-9a-f]{64}$'
     and e.tamano_bytes between 1 and 2097152
     and exists (select 1 from storage.objects o
                  where o.bucket_id = e.bucket
                    and o.name = e.ruta_storage)
   order by e.creado_en asc
   limit 1;
  return v_id;
end;
$$;

comment on function public.neuralmask_derivada_valida(uuid, uuid) is
  'NeuralMask idempotencia simple: retorna la redactada existente si fila + objeto '
  'Storage estan reconciliados; NULL si no hay derivada valida (generar de nuevo). '
  'Primera gana: nunca sobrescribir bytes distintos (write-once + UNIQUE).';

revoke execute on function public.neuralmask_derivada_valida(uuid, uuid) from public;
grant  execute on function public.neuralmask_derivada_valida(uuid, uuid)
       to authenticated, qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 5. Retencion: upsert de los 6 defaults del CA (INC-20). Sin DELETE, sin filas
--    nuevas. Plazos editables por A sin migracion.
-- -----------------------------------------------------------------------------
insert into public.politicas_retencion (clave, tipo_dato, dias, desde_evento, accion, base_legal)
values
  ('evidencia_original',
   'objeto Storage original', 90, 'decision_final', 'borrar_objeto',
   'Ley 1581/2012 art. 4 lit. g (finalidad/temporalidad) [DEFAULT: a confirmar por el equipo]'),
  ('expediente',
   'reporte + derivados + contexto + placa + motivo de la decisión', 365, 'decision_final',
   'purgar_reporte',
   'Ley 1581/2012 art. 4 lit. g + caducidad del comparendo (Ley 769/2002 art. 161) [DEFAULT]'),
  ('pii_perfil',
   'alias del perfil', 30, 'ultimo_reporte_cerrado', 'anonimizar',
   'Ley 1581/2012 [DEFAULT]'),
  ('auditoria_ip_ua_anonimizar',
   'ip / user_agent de auditoria_log', 90, 'creado', 'anonimizar',
   'Ley 1581/2012 [DEFAULT]'),
  ('auditoria_ip_ua_borrar',
   'filas de auditoria_log', 365, 'creado', 'borrar_filas',
   'Ley 1581/2012 [DEFAULT]'),
  ('reporte_descartado',
   'reportes en estado descartado', 30, 'estado_cambiado', 'purgar_reporte',
   'principio de minimización, L07 [DEFAULT]')
on conflict (clave) do update
  set tipo_dato    = excluded.tipo_dato,
      dias         = excluded.dias,
      desde_evento = excluded.desde_evento,
      accion       = excluded.accion,
      base_legal   = excluded.base_legal;
