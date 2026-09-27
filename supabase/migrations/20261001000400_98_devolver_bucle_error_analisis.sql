-- =============================================================================
-- QTPillo · lote 98 · cerrar el bucle del error de análisis tras una devolución
-- Fuente: CA-devolver-bucle-error-analisis · docs/arquitectura/modelo-datos.md
-- Depende de: 02 (accion_decision, categoria_motivo), 06 (reportes, transiciones),
--             08 (analisis, analisis_transicion_estado), 11 (decisiones,
--             decisiones_aplicar), 25 (decisiones_referencias), 55
--             (marcar_analisis_incompleto_definitivo), 86 (registrar_decision_canal)
-- Idempotente: sí (create or replace con la misma firma; drop constraint if exists;
--              revoke/grant explícitos y repetibles)
-- =============================================================================
-- Qué garantiza:
--   1. Una corrida posterior a una devolución que termina `fallido` o `incompleto`
--      después de aquella decisión se acredita con es_error_analisis_recurrente(): es
--      el hecho que distingue el primer error del bucle. `version > 1` no se usa.
--   2. En `error_analisis` la salida depende de ese hecho: el primer error solo admite
--      `devolver`; el recurrente, solo `rechazar`. Fuera de ese estado se conserva la
--      política de `en_revision`. La regla vive en las DOS guardas (referencias y
--      aplicar) para que ningún canal ni carrera la saltee.
--   3. El rechazo excepcional es la única acción que puede omitir el score: el CHECK
--      `decisiones_score` lo admite solo para `devolver` y `rechazar`, y el contexto lo
--      completa decisiones_referencias. Un rechazo ordinario sin score sigue fallando.
--      El rechazo recurrente exige categoría `evidencia_insuficiente` u `otro`.
--   4. La transición `error_analisis -> rechazado` solo es alcanzable desde el trigger
--      de la decisión: la barrera humana de reportes_transicion_estado sigue en pie. El
--      cierre fija decision_final_en y lo deja elegible para la purga ya existente.
--   5. Los canales API y MCP normalizan esa fila a `score_id = null` aunque el reporte
--      todavía apunte a un score histórico; el reintento MCP de la decisión excepcional
--      sigue siendo idempotente sin volver a atribuirle el score vigente.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Helper interno: ¿el error de análisis es producto de una devolución fallida?
-- -----------------------------------------------------------------------------
create or replace function public.es_error_analisis_recurrente(p_reporte_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.decisiones d
      join public.analisis a on a.reporte_id = d.reporte_id
     where d.reporte_id = p_reporte_id
       and d.accion = 'devolver'
       and a.estado in ('fallido','incompleto')
       and a.finalizado_en is not null
       and a.finalizado_en >= d.creado_en);
$$;

comment on function public.es_error_analisis_recurrente(uuid) is
  'QTPillo: hecho interno del bucle de análisis. Verdadero si el reporte tiene una decisión '
  'devolver persistida y una corrida del mismo reporte terminó fallida o incompleta con '
  'finalizado_en igual o posterior al creado_en de aquella decisión. No es API pública: la '
  'consumen decisiones_referencias, decisiones_aplicar y registrar_decision_canal.';

revoke all on function public.es_error_analisis_recurrente(uuid)
  from public, anon, authenticated, qtpillo_api, qtpillo_worker, qtpillo_simulador;

-- -----------------------------------------------------------------------------
-- 2. CHECK del score: la omisión solo puede ser de devolver o de rechazar; el contexto
--    del rechazo excepcional lo completa decisiones_referencias.
-- -----------------------------------------------------------------------------
alter table public.decisiones drop constraint if exists decisiones_score;
alter table public.decisiones add constraint decisiones_score
  check (accion in ('devolver','rechazar') or score_id is not null);

-- -----------------------------------------------------------------------------
-- 3. Guarda previa (BEFORE INSERT): misma regla de estado que decisiones_aplicar y el
--    contexto del score y la categoría del rechazo excepcional.
-- -----------------------------------------------------------------------------
create or replace function public.decisiones_referencias()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_score      uuid;
  v_estado     public.estado_reporte;
  v_recurrente boolean := false;
begin
  select score_vigente_id, estado into v_score, v_estado
    from public.reportes where id = new.reporte_id for update;

  -- Estado: en error_analisis la salida depende de la recurrencia; en_revision conserva
  -- sus cuatro acciones. Un reporte inexistente lo juzga la FK (v_estado nulo no decide aquí).
  if v_estado = 'error_analisis' then
    v_recurrente := public.es_error_analisis_recurrente(new.reporte_id);
    if v_recurrente then
      if new.accion <> 'rechazar' then
        raise exception 'decision_estado_invalido: tras el reanalisis fallido solo se admite '
                        'rechazar, no %', new.accion;
      end if;
    elsif new.accion <> 'devolver' then
      raise exception 'decision_estado_invalido: el error de analisis inicial solo admite '
                      'devolver, no %', new.accion;
    end if;
  elsif v_estado is not null and v_estado <> 'en_revision' then
    raise exception 'decision_estado_invalido: el reporte no admite la decision';
  end if;

  -- Rechazo excepcional: la categoría no puede describir fraude ni inexistencia; el
  -- motivo libre sigue siendo obligatorio por el CHECK decisiones_motivo_cat.
  if v_estado = 'error_analisis' and v_recurrente and new.accion = 'rechazar'
     and new.categoria_motivo is not null
     and new.categoria_motivo not in ('evidencia_insuficiente','otro') then
    raise exception 'decision_categoria_invalida: el rechazo excepcional exige categoria '
                    'evidencia_insuficiente u otro';
  end if;

  -- Score ausente en un rechazo: solo legal para el rechazo excepcional de la recurrencia.
  -- Aprobar y marcar duplicado sin score los sigue rechazando el CHECK decisiones_score.
  if new.score_id is null
     and new.accion = 'rechazar'
     and not (v_estado = 'error_analisis' and v_recurrente) then
    raise exception 'decision_score_requerido: el rechazo exige el score vigente salvo el '
                    'rechazo excepcional del reanalisis fallido';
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

-- -----------------------------------------------------------------------------
-- 4. Aplicar (AFTER INSERT): idéntica regla de estado antes de mover el reporte.
-- -----------------------------------------------------------------------------
create or replace function public.decisiones_aplicar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reporte  public.reportes%rowtype;
  v_rol      public.rol_usuario;
  v_estado   public.estado_reporte;
  v_clas_id  uuid;
  v_version  smallint;
begin
  select * into v_reporte from public.reportes r where r.id = new.reporte_id for update;
  if not found then
    raise exception 'reporte_inexistente: %', new.reporte_id;
  end if;

  -- 1) Quien decide tiene que poder decidir…
  select p.rol into v_rol from public.perfiles p where p.id = new.validador_id;
  if v_rol is null or v_rol not in ('validador','administrador') then
    raise exception 'decision_no_autorizada: % no tiene rol de validacion', new.validador_id;
  end if;

  -- 2) …y no puede ser el autor del reporte.
  if new.validador_id = v_reporte.autor_id then
    raise exception 'decision_autoevaluacion: nadie decide sobre su propio reporte';
  end if;

  -- 3) El reporte tiene que estar en el estado correcto. En error_analisis, la salida
  --    depende de si el reanálisis posterior a una devolución volvió a fallar.
  if v_reporte.estado = 'error_analisis' then
    if public.es_error_analisis_recurrente(new.reporte_id) then
      if new.accion <> 'rechazar' then
        raise exception 'decision_estado_invalido: tras el reanalisis fallido solo se admite '
                        'rechazar, no %', new.accion;
      end if;
    elsif new.accion <> 'devolver' then
      raise exception 'decision_estado_invalido: el error de analisis inicial solo admite '
                      'devolver, no %', new.accion;
    end if;
  elsif v_reporte.estado <> 'en_revision' then
    raise exception 'decision_estado_invalido: % exige el reporte en_revision, no %',
      new.accion, v_reporte.estado;
  end if;

  -- 4) Al aprobar, la palabra final la escribe la PERSONA, no la IA.
  if new.accion = 'aprobar' then
    insert into public.clasificaciones
      (analisis_id, reporte_id, fuente, codigo_infraccion, literal, confianza,
       razonamiento, esquema_valido, creado_por)
    values
      (null, new.reporte_id, 'humano', new.codigo_confirmado, new.literal_confirmado, 1,
       'Clasificación confirmada por validación humana.', true, new.validador_id)
    returning id into v_clas_id;
  end if;

  v_estado := case new.accion
    when 'aprobar'          then 'aprobado'::public.estado_reporte
    when 'rechazar'         then 'rechazado'::public.estado_reporte
    when 'devolver'         then 'devuelto'::public.estado_reporte
    when 'marcar_duplicado' then 'duplicado'::public.estado_reporte
  end;

  update public.reportes r
     set estado = v_estado,
         duplicado_de = case when new.accion = 'marcar_duplicado'
                             then new.reporte_duplicado_de else r.duplicado_de end,
         clasificacion_vigente_id = coalesce(v_clas_id, r.clasificacion_vigente_id),
         -- aprobado, rechazado y duplicado fijan el ancla de retención.
         -- devuelto NO la fija: el caso vuelve a estar vivo.
         decision_final_en = case when new.accion in ('aprobar','rechazar','marcar_duplicado')
                                  then coalesce(r.decision_final_en, now())
                                  else r.decision_final_en end
   where r.id = new.reporte_id;

  -- 5) Devolver crea una corrida nueva; NUNCA se reabre la anterior. El trigger
  --    encolar_analisis le fija el perfil vigente y la deja lista para el worker.
  if new.accion = 'devolver' then
    select coalesce(max(a.version), 0) + 1 into v_version
      from public.analisis a where a.reporte_id = new.reporte_id;
    insert into public.analisis (reporte_id, version) values (new.reporte_id, v_version);
  end if;

  -- 6) Constancia en la cadena. El motivo va HASHEADO: «motivo» es clave prohibida.
  perform public.emitir_custodia(
    new.reporte_id, 'decision_registrada',
    case v_rol when 'administrador' then 'administrador'::public.actor_tipo
               else 'validador'::public.actor_tipo end,
    new.validador_id, 'decision', new.id,
    jsonb_build_object(
      'decision_id',       new.id::text,
      'accion',            new.accion::text,
      'codigo_confirmado', coalesce(new.codigo_confirmado, ''),
      'literal_confirmado', coalesce(new.literal_confirmado, ''),
      'categoria',         coalesce(new.categoria_motivo::text, ''),
      'score_id',          coalesce(new.score_id::text, ''),
      'via',               new.via::text,
      'hash_motivo',       encode(extensions.digest(convert_to(new.motivo, 'UTF8'), 'sha256'), 'hex')));

  insert into public.auditoria_log
    (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, reporte_id,
     cliente_integracion_id, resultado)
  values
    (case v_rol when 'administrador' then 'administrador'::public.actor_tipo
                else 'validador'::public.actor_tipo end,
     new.validador_id, v_rol::text, 'decision.' || new.accion::text, 'decision', new.id,
     new.reporte_id, new.cliente_integracion_id, 'ok');

  return null;
end;
$$;

drop trigger if exists trg_decisiones_aplicar on public.decisiones;
create trigger trg_decisiones_aplicar
  after insert on public.decisiones
  for each row execute function public.decisiones_aplicar();

-- -----------------------------------------------------------------------------
-- 5. Máquina de estados del reporte: la única arista nueva es error_analisis -> rechazado,
--    y solo la pueden cruzar los triggers de decisión (barrera humana más abajo).
-- -----------------------------------------------------------------------------
create or replace function public.reportes_transicion_estado()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_permitida boolean := false;
  v_de text := old.estado::text;
  v_a  text := new.estado::text;
begin
  if new.estado = old.estado then
    return new;
  end if;

  -- Tabla de transiciones del reporte.
  v_permitida := case
    when v_de = 'recibido'       and v_a in ('en_analisis','duplicado')                     then true
    when v_de = 'en_analisis'    and v_a in ('error_analisis','descartado','en_revision','duplicado') then true
    when v_de = 'error_analisis' and v_a in ('en_analisis','devuelto','rechazado')           then true
    when v_de = 'en_revision'    and v_a in ('aprobado','rechazado','devuelto','duplicado') then true
    when v_de = 'devuelto'       and v_a = 'en_analisis'                                    then true
    when v_de in ('aprobado','rechazado','descartado','duplicado') and v_a = 'purgado'      then true
    else false
  end;

  if not v_permitida then
    raise exception 'transicion_no_permitida: % -> %', v_de, v_a;
  end if;

  -- aprobado / rechazado / devuelto SOLO desde dentro de decisiones_aplicar: la IA nunca sanciona.
  if v_a in ('aprobado','rechazado','devuelto') and pg_trigger_depth() <= 1 then
    raise exception 'transicion_no_permitida: % -> % exige una decision humana registrada '
                    'en la tabla decisiones', v_de, v_a;
  end if;

  new.estado_cambiado_en := now();

  -- Número de expediente al entrar en revisión, una sola vez.
  if v_a = 'en_revision' and new.numero_expediente is null then
    new.numero_expediente := public.asignar_numero_expediente();
  end if;

  -- Ancla de retención: descartado siempre; duplicado cuando lo marca el worker (fuera
  -- de un trigger de decisión). aprobado/rechazado los fija decisiones_aplicar.
  if v_a = 'descartado' or (v_a = 'duplicado' and pg_trigger_depth() <= 1) then
    new.decision_final_en := coalesce(new.decision_final_en, now());
  end if;

  if v_a = 'duplicado' and new.duplicado_de is null then
    raise exception 'duplicado_sin_origen: marcar duplicado exige duplicado_de';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_reportes_transicion on public.reportes;
create trigger trg_reportes_transicion
  before update of estado on public.reportes
  for each row execute function public.reportes_transicion_estado();

-- -----------------------------------------------------------------------------
-- 6. Cuerpo común de decisión por canal: misma excepción por API y MCP.
-- -----------------------------------------------------------------------------
create or replace function public.registrar_decision_canal(
  p_reporte_id             uuid,
  p_solicitud              jsonb,
  p_via                    public.via_decision,
  p_cliente_integracion_id uuid)
returns table (
  decision_id    uuid,
  creado_en      timestamptz,
  estado_reporte public.estado_reporte,
  evento_id      bigint,
  secuencia      integer,
  hash           text,
  repetida       boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := (select auth.uid());
  v_reporte   public.reportes%rowtype;
  v_previa    public.decisiones%rowtype;
  v_score     uuid;
  v_recurrente boolean := false;
  v_id        uuid;
  v_creado_en timestamptz;
begin
  -- 1) Persona identificada en los claims reenviados por el canal.
  if v_uid is null then
    raise exception using errcode = '42501',
      message = 'decision_sin_identidad: la decision exige una persona identificada en los claims';
  end if;

  -- 2) Cuenta real con rol de validacion (administrador incluido).
  if public.app_es_anonimo() or not public.app_es_validador() then
    raise exception using errcode = '42501',
      message = 'decision_no_autorizada: la decision exige rol de validacion en una cuenta real';
  end if;

  -- 3) Solicitud: un objeto con solo las claves de decision_solicitud.v1, cuyas referencias
  --    pertenecen al reporte que se decide. Se juzga antes de buscar el reporte: una
  --    solicitud incoherente se rechaza igual exista o no el reporte.
  if p_solicitud is null or jsonb_typeof(p_solicitud) <> 'object' then
    raise exception using errcode = '22023',
      message = 'decision_solicitud_invalida: la solicitud debe ser un objeto';
  end if;
  if exists (
       select 1 from jsonb_object_keys(p_solicitud) as k
        where k not in ('accion', 'motivo', 'categoria_motivo', 'codigo_confirmado',
                        'literal_confirmado', 'reporte_duplicado_de', 'clasificacion_ia_id',
                        'score_id')) then
    raise exception using errcode = '22023',
      message = 'decision_solicitud_invalida: solo accion, motivo, categoria_motivo, '
                'codigo_confirmado, literal_confirmado, reporte_duplicado_de, '
                'clasificacion_ia_id y score_id';
  end if;
  -- La propuesta que la persona tuvo delante es una clasificacion de ESTE reporte; un uuid
  -- valido de otro expediente, o inexistente, no es una referencia valida.
  if p_solicitud ->> 'clasificacion_ia_id' is not null
     and not exists (
           select 1 from public.clasificaciones c
            where c.id = (p_solicitud ->> 'clasificacion_ia_id')::uuid
              and c.reporte_id = p_reporte_id) then
    raise exception using errcode = '22023',
      message = 'decision_solicitud_invalida: clasificacion_ia_id no es una clasificacion del reporte';
  end if;
  -- Un reporte no es duplicado de si mismo.
  if (p_solicitud ->> 'reporte_duplicado_de')::uuid = p_reporte_id then
    raise exception using errcode = '22023',
      message = 'decision_solicitud_invalida: reporte_duplicado_de no puede ser el propio reporte';
  end if;

  -- 3b) Canal: la API decide sin cliente; MCP, solo a traves de un cliente de integracion
  --     activo y no vencido, la misma condicion con la que se autentico su api key.
  if p_via = 'api' then
    if p_cliente_integracion_id is not null then
      raise exception using errcode = '22023',
        message = 'decision_solicitud_invalida: el canal api no lleva cliente de integracion';
    end if;
  elsif p_via = 'mcp' then
    if p_cliente_integracion_id is null
       or not exists (
            select 1 from public.clientes_integracion c
             where c.id = p_cliente_integracion_id
               and c.activo
               and (c.expira_en is null or c.expira_en > now())) then
      raise exception using errcode = '22023',
        message = 'decision_solicitud_invalida: el canal mcp exige un cliente de integracion activo';
    end if;
  else
    raise exception using errcode = '22023',
      message = format('decision_solicitud_invalida: canal %s sin puerta de decision',
                       coalesce(p_via::text, 'null'));
  end if;

  -- 4) Reporte.
  select r.* into v_reporte from public.reportes r where r.id = p_reporte_id;
  if not found then
    raise exception using errcode = 'P0002',
      message = format('reporte_no_encontrado: %s', coalesce(p_reporte_id::text, 'null'));
  end if;

  -- 4b) Recurrencia: el reporte volvio a error_analisis tras una devolucion fallida, o ya
  --     quedo rechazado por esa misma excepcion (para el reintento MCP). Es la señal que
  --     normaliza el rechazo excepcional a score nulo y la que hace idempotente su reintento.
  v_recurrente := v_reporte.estado in ('error_analisis','rechazado')
                  and public.es_error_analisis_recurrente(v_reporte.id);

  -- 5) Repeticion por el canal de integracion: la ultima decision del reporte es la misma
  --    decision de la misma persona por el mismo cliente. Se devuelve tal cual, sin fila,
  --    evento, auditoria ni firma nuevos. La comparacion abarca TODO lo que el INSERT del
  --    paso 7 escribiria, campo por campo y normalizado igual que alli: el score ausente es
  --    el vigente del reporte, salvo en el rechazo excepcional, que se escribe nulo. Una
  --    solicitud que difiera en cualquier campo no es un reintento y sigue el camino normal,
  --    donde decisiones_aplicar la rechaza por el estado del reporte.
  if p_via = 'mcp' then
    select d.* into v_previa
      from public.decisiones d
     where d.reporte_id = v_reporte.id
     order by d.creado_en desc, d.id desc
     limit 1;
    if found
       and v_previa.validador_id = v_uid
       and v_previa.via = p_via
       and v_previa.cliente_integracion_id is not distinct from p_cliente_integracion_id
       and v_previa.accion::text = p_solicitud ->> 'accion'
       and v_previa.motivo is not distinct from p_solicitud ->> 'motivo'
       and v_previa.codigo_confirmado is not distinct from p_solicitud ->> 'codigo_confirmado'
       and v_previa.literal_confirmado is not distinct from p_solicitud ->> 'literal_confirmado'
       and v_previa.categoria_motivo::text is not distinct from p_solicitud ->> 'categoria_motivo'
       and v_previa.clasificacion_ia_id
             is not distinct from (p_solicitud ->> 'clasificacion_ia_id')::uuid
       and v_previa.reporte_duplicado_de
             is not distinct from (p_solicitud ->> 'reporte_duplicado_de')::uuid
       and v_previa.score_id is not distinct from
             (case when v_recurrente and v_previa.accion = 'rechazar' then null
                   else coalesce((p_solicitud ->> 'score_id')::uuid,
                                 v_reporte.score_vigente_id) end) then
      select r.estado into estado_reporte from public.reportes r where r.id = v_reporte.id;
      select ce.id, ce.secuencia, ce.hash into evento_id, secuencia, hash
        from public.custodia_eventos ce
       where ce.reporte_id = v_reporte.id
         and ce.accion = 'decision_registrada'
         and ce.objeto_tipo = 'decision'
         and ce.objeto_id = v_previa.id
       order by ce.secuencia desc
       limit 1;
      decision_id := v_previa.id;
      creado_en   := v_previa.creado_en;
      repetida    := true;
      return next;
      return;
    end if;
  end if;

  -- 6) El score que la persona tuvo delante tiene que ser el vigente del reporte. El
  --    rechazo excepcional se guarda con score nulo aunque el reporte aun apunte a un
  --    score historico: ese score es de otra corrida y no decide este cierre.
  if p_solicitud ->> 'score_id' is not null
     and (p_solicitud ->> 'score_id')::uuid is distinct from v_reporte.score_vigente_id then
    raise exception using errcode = 'P0001',
      message = 'score_desactualizado: el score citado no es el vigente del reporte';
  end if;
  v_score := coalesce((p_solicitud ->> 'score_id')::uuid, v_reporte.score_vigente_id);
  if v_recurrente and (p_solicitud ->> 'accion') = 'rechazar' then
    v_score := null;
  end if;

  -- 7) La decision, a nombre de la persona de los claims, por la via y el cliente del canal.
  insert into public.decisiones as d
    (reporte_id, validador_id, accion, score_id, clasificacion_ia_id, codigo_confirmado,
     literal_confirmado, categoria_motivo, motivo, reporte_duplicado_de, via,
     cliente_integracion_id)
  values
    (v_reporte.id,
     v_uid,
     (p_solicitud ->> 'accion')::public.accion_decision,
     v_score,
     (p_solicitud ->> 'clasificacion_ia_id')::uuid,
     p_solicitud ->> 'codigo_confirmado',
     p_solicitud ->> 'literal_confirmado',
     (p_solicitud ->> 'categoria_motivo')::public.categoria_motivo,
     p_solicitud ->> 'motivo',
     (p_solicitud ->> 'reporte_duplicado_de')::uuid,
     p_via,
     p_cliente_integracion_id)
  returning d.id, d.creado_en into v_id, v_creado_en;

  -- 8) Lo que dejaron los triggers: estado del reporte y evento de la cadena.
  select r.estado into estado_reporte from public.reportes r where r.id = v_reporte.id;
  select ce.id, ce.secuencia, ce.hash into evento_id, secuencia, hash
    from public.custodia_eventos ce
   where ce.reporte_id = v_reporte.id
     and ce.accion = 'decision_registrada'
     and ce.objeto_tipo = 'decision'
     and ce.objeto_id = v_id
   order by ce.secuencia desc
   limit 1;

  decision_id := v_id;
  creado_en   := v_creado_en;
  repetida    := false;
  return next;
end;
$$;

comment on function public.registrar_decision_canal(uuid, jsonb, public.via_decision, uuid) is
  'QTPillo: cuerpo comun de la decision humana por canal (api, mcp). Nadie la ejecuta '
  'directamente: la llaman como owner registrar_decision_api y registrar_decision_mcp. Exige '
  'claims de una persona con rol de validacion, solicitud de decision_solicitud.v1, canal '
  'coherente (api sin cliente; mcp con cliente activo), reporte existente y score vigente; '
  'inserta con via, cliente y validador_id = auth.uid(). Si el reporte volvio a error_analisis '
  'tras una devolucion fallida, el rechazar se guarda con score_id nulo y solo admite categoria '
  'evidencia_insuficiente u otro. Por mcp, la misma decision de la misma persona y el mismo '
  'cliente devuelve la fila existente con repetida = true, incluido el reintento del rechazo '
  'excepcional sin score. Errores: 42501 decision_sin_identidad | decision_no_autorizada; '
  '22023 decision_solicitud_invalida; P0002 reporte_no_encontrado; P0001 score_desactualizado; '
  'y los de los triggers y CHECK de decisiones.';

revoke all on function public.registrar_decision_canal(uuid, jsonb, public.via_decision, uuid)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
