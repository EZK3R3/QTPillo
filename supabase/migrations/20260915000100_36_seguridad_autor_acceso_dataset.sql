-- =============================================================================
-- QTPillo · lote 36 · superficie del autor, acceso a evidencias y gobierno del dataset
-- Fuente: docs/arquitectura/decisiones.md (DA-02 a DA-07, DA-16, DA-34) ·
--         docs/arquitectura/modelo-datos.md §5.3, §5.21, §6, §7
-- Depende de: 03 (app_rol, app_es_validador), 10 (emitir_custodia, auditoria_log),
--             12 (v_mis_reportes), 13 (políticas), 15 (políticas de Storage),
--             0099 (registrar_acceso_evidencia, neuralmask_derivada_valida),
--             31 (ACL de funciones), 33 y 35 (dataset_versiones y sus políticas)
-- Idempotente: sí (create or replace, drop policy if exists + create policy,
--              create unique index if not exists, revoke/grant explícitos)
-- =============================================================================
-- Qué garantiza:
--   1. public.app_es_administrador() es el único criterio de administración de las RPC.
--   2. neuralmask_derivada_valida() solo la ejecuta el worker, en cualquier orden de
--      aplicación de las migraciones.
--   3. El mapa forense no llega al autor por ninguna de sus tres barreras: la fila de
--      evidencias, la política de Storage y registrar_acceso_evidencia().
--   4. El autor lee sus derivadas redactada y miniatura por pertenencia al reporte, sin
--      depender de la ruta en la que el worker escribe el objeto.
--   5. qtpillo_api abre derivadas como actor integracion; un original solo lo abre el
--      pipeline (actor ia) o una persona administradora con motivo codificado.
--   6. El autor no lee analisis, clasificaciones ni decisiones: su superficie es
--      v_mis_reportes sobre mis_reportes(), con una lista blanca de diez columnas.
--   7. dataset_versiones cambia solo por funciones, con transiciones válidas, columnas
--      de identidad inmutables y una única versión activa.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. app_es_administrador — el criterio único de administración
-- -----------------------------------------------------------------------------
-- Las personas desarrolladoras usan el rol administrador; toda RPC de administración
-- pregunta aquí y en ningún otro sitio. Una sesión anónima o sin perfil no administra.
create or replace function public.app_es_administrador()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.app_rol() = 'administrador', false)
$$;

comment on function public.app_es_administrador() is
  'QTPillo: true solo para una persona con rol administrador en public.perfiles. Es la guarda '
  'de todas las RPC de administración; separar un rol técnico cambiaría esta función y no '
  'cada política.';

revoke all on function public.app_es_administrador() from public, anon, authenticated, service_role;
grant execute on function public.app_es_administrador() to authenticated;

-- -----------------------------------------------------------------------------
-- 2. neuralmask_derivada_valida — solo el worker
-- -----------------------------------------------------------------------------
-- Revela si existe una derivada reconciliada de un original: es información del pipeline.
revoke all on function public.neuralmask_derivada_valida(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.neuralmask_derivada_valida(uuid, uuid) to qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 3. registrar_acceso_evidencia — acceso auditado por tipo y por actor
-- -----------------------------------------------------------------------------
-- Original (TTL 60):
--   qtpillo_worker                              -> actor ia, sin motivo (DA-34)
--   administrador con motivo codificado         -> actor administrador, motivo_codigo en la cadena
--   administrador sin motivo codificado         -> motivo_no_codificado
--   cualquier otro (validador y qtpillo_api)    -> acceso_denegado
-- Derivada (TTL 300, sin motivo):
--   autor, solo redactada y miniatura           -> actor ciudadano
--   validador o administrador, cualquier tipo   -> actor validador | administrador
--   qtpillo_worker                              -> actor ia
--   qtpillo_api                                 -> actor integracion, actor_id null
--   cualquier otro                              -> acceso_denegado
-- El rol de conexión se lee de current_setting('role') con session_user de respaldo:
-- dentro de SECURITY DEFINER current_user es el owner.
create or replace function public.registrar_acceso_evidencia(
  p_evidencia_id uuid,
  p_motivo       text default null)
returns table (bucket text, ruta_storage text, ttl_segundos integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  e              public.evidencias%rowtype;
  v_autor        uuid;
  v_uid          uuid := (select auth.uid());
  v_rol          public.rol_usuario := public.app_rol();
  v_rol_conexion text := coalesce(nullif(current_setting('role', true), 'none'), session_user);
  v_actor        public.actor_tipo;
  v_actor_id     uuid;
  v_motivo       text;
begin
  select * into e from public.evidencias x where x.id = p_evidencia_id;
  if not found then
    raise exception 'evidencia_inexistente: %', p_evidencia_id;
  end if;

  select r.autor_id into v_autor from public.reportes r where r.id = e.reporte_id;

  if e.tipo = 'original' then
    if v_rol_conexion = 'qtpillo_worker' then
      v_actor := 'ia';
      v_actor_id := v_uid;
    elsif public.app_es_administrador()
      and p_motivo in ('peritaje_judicial', 'auditoria_custodia', 'investigacion_fraude') then
      v_actor := 'administrador';
      v_actor_id := v_uid;
      v_motivo := p_motivo;
    elsif public.app_es_administrador() then
      raise exception 'motivo_no_codificado: el acceso al original exige motivo en '
        '(peritaje_judicial, auditoria_custodia, investigacion_fraude)';
    else
      raise exception 'acceso_denegado: no autorizado a la evidencia %', p_evidencia_id;
    end if;

    -- motivo_codigo solo en el acceso humano; el texto libre nunca entra en la cadena.
    perform public.emitir_custodia(
      e.reporte_id, 'evidencia_accedida', v_actor, v_actor_id, 'evidencia', e.id,
      case when v_motivo is null
           then jsonb_build_object('evidencia_id', e.id::text, 'tipo', e.tipo::text)
           else jsonb_build_object('evidencia_id', e.id::text, 'tipo', e.tipo::text,
                                   'motivo_codigo', left(v_motivo, 40)) end);

    insert into public.auditoria_log
      (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
    values (v_actor, v_actor_id, v_rol::text, 'evidencia.url_firmada', 'evidencia', e.id,
            e.reporte_id, 'ok',
            case when v_motivo is null then '{}'::jsonb
                 else jsonb_build_object('motivo_codigo', left(v_motivo, 40)) end);

    bucket       := e.bucket;
    ruta_storage := e.ruta_storage;
    ttl_segundos := 60;
    return next;
    return;
  end if;

  if v_uid is not null and v_uid = v_autor and e.tipo in ('redactada', 'miniatura') then
    v_actor := 'ciudadano';
    v_actor_id := v_uid;
  elsif public.app_es_validador() then
    v_actor := case when public.app_es_administrador() then 'administrador'::public.actor_tipo
                    else 'validador'::public.actor_tipo end;
    v_actor_id := v_uid;
  elsif v_rol_conexion = 'qtpillo_worker' then
    v_actor := 'ia';
    v_actor_id := v_uid;
  elsif v_rol_conexion = 'qtpillo_api' then
    v_actor := 'integracion';
    v_actor_id := null;
  else
    raise exception 'acceso_denegado: no autorizado a la evidencia %', p_evidencia_id;
  end if;

  perform public.emitir_custodia(
    e.reporte_id, 'evidencia_accedida', v_actor, v_actor_id, 'evidencia', e.id,
    jsonb_build_object('evidencia_id', e.id::text, 'tipo', e.tipo::text));

  insert into public.auditoria_log
    (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado)
  values (v_actor, v_actor_id, v_rol::text, 'evidencia.url_firmada', 'evidencia', e.id,
          e.reporte_id, 'ok');

  bucket       := e.bucket;
  ruta_storage := e.ruta_storage;
  ttl_segundos := 300;
  return next;
end;
$$;

comment on function public.registrar_acceso_evidencia(uuid, text) is
  'QTPillo: registra evidencia_accedida en la cadena y en auditoria_log ANTES de que exista '
  'una URL firmada. Original (TTL 60): qtpillo_worker como ia, o administrador con motivo en '
  '(peritaje_judicial, auditoria_custodia, investigacion_fraude). Derivada (TTL 300): autor '
  'solo redactada y miniatura; validador y administrador todas; qtpillo_worker como ia; '
  'qtpillo_api como integracion sin actor_id. El mapa forense nunca llega al autor.';

revoke all on function public.registrar_acceso_evidencia(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.registrar_acceso_evidencia(uuid, text)
  to authenticated, qtpillo_worker, qtpillo_api;

-- -----------------------------------------------------------------------------
-- 4. evidencias — el autor no lee la fila de su mapa forense
-- -----------------------------------------------------------------------------
-- El mapa forense localiza la manipulación con más detalle que el score: devolverlo a
-- quien envió la evidencia es un oráculo de calibración.
drop policy if exists evidencias_select_propio on public.evidencias;
create policy evidencias_select_propio on public.evidencias
  for select to authenticated using (
    evidencias.tipo <> 'mapa_forense'
    and exists (
      select 1 from public.reportes r
       where r.id = evidencias.reporte_id and r.autor_id = (select auth.uid())));

-- -----------------------------------------------------------------------------
-- 5. Storage evidencias-derivadas — lectura del autor por pertenencia
-- -----------------------------------------------------------------------------
-- El objeto se une con su fila de evidencias y con el reporte del autor. La regla no
-- depende de la carpeta: sirve la ruta del worker {evidencia_id}/{evidencia_id}/
-- {evidencia_id}_{tipo}.jpg. Solo redactada y miniatura no purgadas.
drop policy if exists derivadas_select_autor on storage.objects;
create policy derivadas_select_autor on storage.objects
  for select to authenticated
  using (
    bucket_id = 'evidencias-derivadas'
    and exists (
      select 1
        from public.evidencias e
        join public.reportes r on r.id = e.reporte_id
       where e.bucket = 'evidencias-derivadas'
         and e.ruta_storage = storage.objects.name
         and e.tipo in ('redactada', 'miniatura')
         and e.purgado_en is null
         and r.autor_id = (select auth.uid()))
  );

-- -----------------------------------------------------------------------------
-- 6. mis_reportes() y v_mis_reportes — la superficie del autor
-- -----------------------------------------------------------------------------
-- La RLS filtra filas, no columnas: una política de lectura del autor sobre analisis,
-- clasificaciones o decisiones le daría confianza, modelo, prompt, motivo y validador.
-- La función DEFINER devuelve exactamente diez columnas de sus propios reportes y la
-- vista, security_invoker, conserva el contrato de lectura de la PWA.
create or replace function public.mis_reportes()
returns table (
  reporte_id                 uuid,
  numero_expediente          text,
  estado                     public.estado_reporte,
  analisis_estado            public.estado_analisis,
  analisis_version           smallint,
  analisis_creado_en         timestamptz,
  analisis_finalizado_en     timestamptz,
  decision_accion            public.accion_decision,
  decision_codigo_confirmado text,
  decision_creado_en         timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id,
         r.numero_expediente,
         r.estado,
         a.estado,
         a.version,
         a.creado_en,
         a.finalizado_en,
         d.accion,
         d.codigo_confirmado,
         d.creado_en
    from public.reportes r
    left join lateral (
      select x.estado, x.version, x.creado_en, x.finalizado_en
        from public.analisis x
       where x.reporte_id = r.id
       order by x.version desc
       limit 1) a on true
    left join lateral (
      select y.accion, y.codigo_confirmado, y.creado_en
        from public.decisiones y
       where y.reporte_id = r.id
       order by y.creado_en desc
       limit 1) d on true
   where r.autor_id = (select auth.uid())
$$;

comment on function public.mis_reportes() is
  'QTPillo: los reportes de la sesión con el estado del reporte, de su corrida más reciente y '
  'de la última decisión humana. Lista blanca de diez columnas: sin score, sin clasificación, '
  'sin motivo y sin validador.';

revoke all on function public.mis_reportes() from public, anon, authenticated, service_role;
grant execute on function public.mis_reportes() to authenticated;

create or replace view public.v_mis_reportes
with (security_invoker = true) as
select * from public.mis_reportes();

comment on view public.v_mis_reportes is
  'QTPillo: la única superficie del ciudadano sobre su expediente, apoyada en mis_reportes(). '
  'El score no se expone al autor: le permitiría calibrar falsificaciones por ensayo y error.';

grant select on public.v_mis_reportes to authenticated;

drop policy if exists analisis_select_propio on public.analisis;
drop policy if exists clasificaciones_select_propio on public.clasificaciones;
drop policy if exists decisiones_select_propio on public.decisiones;

-- -----------------------------------------------------------------------------
-- 7. dataset_versiones — escritura por funciones, transiciones y una versión activa
-- -----------------------------------------------------------------------------
revoke insert, update on public.dataset_versiones from authenticated;

-- borrador -> borrador | validado; validado -> validado | activo; activo -> retirado.
-- La identidad de la versión no cambia, y dataset_hash solo se fija al validar.
create or replace function public.dataset_versiones_transicion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new is not distinct from old then
    return new;
  end if;

  if new.id                     is distinct from old.id
  or new.clave                  is distinct from old.clave
  or new.cantidad_objetivo      is distinct from old.cantidad_objetivo
  or new.semilla                is distinct from old.semilla
  or new.distribucion_declarada is distinct from old.distribucion_declarada
  or new.retention_period_dias  is distinct from old.retention_period_dias
  or new.creado_en              is distinct from old.creado_en then
    raise exception 'dataset_version_inmutable: id, clave, cantidad_objetivo, semilla, '
                    'distribucion_declarada, retention_period_dias y creado_en no cambian';
  end if;

  if new.dataset_hash is distinct from old.dataset_hash
     and not (old.dataset_hash is null and old.estado = 'borrador' and new.estado = 'validado') then
    raise exception 'dataset_version_hash_inmutable: dataset_hash solo se fija al pasar de '
                    'borrador a validado';
  end if;

  if not ((old.estado = 'borrador' and new.estado in ('borrador', 'validado'))
       or (old.estado = 'validado' and new.estado in ('validado', 'activo'))
       or (old.estado = 'activo'   and new.estado = 'retirado')) then
    raise exception 'dataset_version_transicion_invalida: % -> %', old.estado, new.estado;
  end if;

  return new;
end;
$$;

comment on function public.dataset_versiones_transicion() is
  'QTPillo: máquina de estados de dataset_versiones (borrador -> validado -> activo -> '
  'retirado) e inmutabilidad de la identidad de la versión. Activar una versión sin validar '
  'rompería la reproducibilidad de las métricas.';

revoke all on function public.dataset_versiones_transicion() from public, anon, authenticated, service_role;

drop trigger if exists trg_dataset_versiones_transicion on public.dataset_versiones;
create trigger trg_dataset_versiones_transicion
  before update on public.dataset_versiones
  for each row execute function public.dataset_versiones_transicion();

-- Dos versiones activas a la vez harían ambiguo con qué corpus se midió.
create unique index if not exists dataset_versiones_un_activo
  on public.dataset_versiones ((estado)) where estado = 'activo';

-- Políticas de escritura sin GRANT que las haga efectivas: se retiran para que la matriz
-- declare lo que de verdad ocurre.
drop policy if exists dataset_versiones_admin_write on public.dataset_versiones;
drop policy if exists dataset_versiones_insert_worker on public.dataset_versiones;
drop policy if exists dataset_distribucion_admin_write on public.dataset_distribucion;
drop policy if exists dataset_retiros_admin_write on public.dataset_retiros;
drop policy if exists dataset_proveedores_admin_all on public.dataset_proveedores_remotos;
drop policy if exists dataset_transferencias_admin_all on public.dataset_transferencias;
