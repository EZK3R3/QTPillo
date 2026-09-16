-- =============================================================================
-- QTPillo · lote 48 · canal de decisiones de la API
-- Fuente: docs/arquitectura/decisiones.md (DA-22, DA-36) ·
--         docs/arquitectura/modelo-datos.md (decisiones, cadena de custodia)
-- Depende de: 03 (qtpillo_api, app_es_validador, app_es_anonimo), 06 (reportes),
--             10 (custodia_eventos), 11 (decisiones, decisiones_aplicar),
--             45 (decisiones_motivo_obligatorio, decisiones_append_only)
-- Idempotente: si (create or replace, revoke/grant explicitos)
-- =============================================================================
-- Que garantiza:
--   1. La API registra una decision humana sin INSERT directo sobre decisiones: abre una
--      transaccion como qtpillo_api, reenvia los claims verificados del JWT con
--      set_config('request.jwt.claims', ..., true) y llama a esta funcion. El EXECUTE es
--      la guarda del llamante; la identidad humana la aportan los claims, que auth.uid()
--      y los helpers app_es_* leen igual que en una sesion de Supabase Auth.
--   2. Antes de escribir exige, en este orden: persona identificada (42501
--      decision_sin_identidad), cuenta real con rol de validacion (42501
--      decision_no_autorizada), solicitud objeto con solo las claves del contrato
--      decision_solicitud.v1 (22023 decision_solicitud_invalida), reporte existente
--      (P0002 reporte_no_encontrado) y, si la solicitud cita score_id, que sea el
--      score vigente del reporte (P0001 score_desactualizado). Sin score_id, o con
--      score_id null, la decision cita el vigente; null solo pasa el CHECK
--      decisiones_score al devolver.
--   3. Inserta con via = 'api' y validador_id = auth.uid(). El INSERT lo ejecuta el owner,
--      pero los triggers de decisiones siguen actuando: decisiones_motivo_obligatorio
--      (23502), decisiones_aplicar (decision_no_autorizada por perfiles,
--      decision_autoevaluacion, decision_estado_invalido; cambio de estado, corrida N+1,
--      clasificacion humana, evento decision_registrada y auditoria) y los CHECK de la
--      tabla (23514). La cadena la emite decisiones_aplicar; nada aqui la escribe.
--   4. Devuelve lo que la API necesita para firmar y sellar sin releer con otro rol: la
--      decision (id, creado_en), el estado en que quedo el reporte y el evento
--      decision_registrada (id, secuencia, hash) tal como estan en custodia_eventos.
--   5. Solo qtpillo_api ejecuta la funcion: anon, authenticated, service_role,
--      qtpillo_worker y qtpillo_simulador quedan sin EXECUTE.
-- =============================================================================

create or replace function public.registrar_decision_api(p_reporte_id uuid, p_solicitud jsonb)
returns table (
  decision_id    uuid,
  creado_en      timestamptz,
  estado_reporte public.estado_reporte,
  evento_id      bigint,
  secuencia      integer,
  hash           text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := (select auth.uid());
  v_reporte   public.reportes%rowtype;
  v_score     uuid;
  v_id        uuid;
  v_creado_en timestamptz;
begin
  -- 1) Persona identificada en los claims reenviados por la API.
  if v_uid is null then
    raise exception using errcode = '42501',
      message = 'decision_sin_identidad: la decision exige una persona identificada en los claims';
  end if;

  -- 2) Cuenta real con rol de validacion (administrador incluido).
  if public.app_es_anonimo() or not public.app_es_validador() then
    raise exception using errcode = '42501',
      message = 'decision_no_autorizada: la decision exige rol de validacion en una cuenta real';
  end if;

  -- 3) Solicitud: un objeto con solo las claves de decision_solicitud.v1.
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

  -- 4) Reporte.
  select r.* into v_reporte from public.reportes r where r.id = p_reporte_id;
  if not found then
    raise exception using errcode = 'P0002',
      message = format('reporte_no_encontrado: %s', coalesce(p_reporte_id::text, 'null'));
  end if;

  -- 5) El score que la persona tuvo delante tiene que ser el vigente del reporte.
  if p_solicitud ->> 'score_id' is not null
     and (p_solicitud ->> 'score_id')::uuid is distinct from v_reporte.score_vigente_id then
    raise exception using errcode = 'P0001',
      message = 'score_desactualizado: el score citado no es el vigente del reporte';
  end if;
  v_score := coalesce((p_solicitud ->> 'score_id')::uuid, v_reporte.score_vigente_id);

  -- 6) La decision, a nombre de la persona de los claims y por la via api.
  insert into public.decisiones as d
    (reporte_id, validador_id, accion, score_id, clasificacion_ia_id, codigo_confirmado,
     literal_confirmado, categoria_motivo, motivo, reporte_duplicado_de, via)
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
     'api')
  returning d.id, d.creado_en into v_id, v_creado_en;

  -- 7) Lo que dejaron los triggers: estado del reporte y evento de la cadena.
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
  return next;
end;
$$;

comment on function public.registrar_decision_api(uuid, jsonb) is
  'QTPillo: registra la decision humana que llega por la API. Solo qtpillo_api, con los claims '
  'verificados del JWT en request.jwt.claims; inserta en decisiones con via = api y validador_id = '
  'auth.uid(), y devuelve la decision, el estado del reporte y el evento decision_registrada. '
  'Errores: 42501 decision_sin_identidad | decision_no_autorizada; 22023 decision_solicitud_invalida; '
  'P0002 reporte_no_encontrado; P0001 score_desactualizado; y los de los triggers y CHECK de decisiones.';

revoke all on function public.registrar_decision_api(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.registrar_decision_api(uuid, jsonb) to qtpillo_api;
