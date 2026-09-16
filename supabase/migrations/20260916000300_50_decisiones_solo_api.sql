-- =============================================================================
-- QTPillo · lote 50 · decisiones solo por la API
-- Fuente: docs/arquitectura/decisiones.md (DA-22, DA-36) ·
--         docs/arquitectura/modelo-datos.md §5.7, §7.2, §11, §14.2, §14.4
-- Depende de: 03 (qtpillo_api, app_es_validador, app_es_anonimo), 06 (reportes),
--             08 (clasificaciones), 10 (custodia_eventos), 11 (decisiones,
--             decisiones_aplicar), 13 (decisiones_insert_validador), 14 (grants),
--             45 (decisiones_motivo_obligatorio, decisiones_append_only),
--             48 (registrar_decision_api)
-- Idempotente: sí (revoke y drop policy if exists son repetibles; create or replace
--              conserva firma y ACL; la comprobación final describe el estado y no
--              depende de la pasada)
-- =============================================================================
-- Qué garantiza:
--   1. Ninguna sesión de Supabase Auth (anon, authenticated) inserta en public.decisiones:
--      sin privilegio INSERT y sin política de INSERT. La negación es de privilegio
--      (42501 permission denied for table decisiones), anterior a la RLS, y alcanza por
--      igual a validador, administrador, ciudadano y anónimo. Toda decisión humana entra
--      por registrar_decision_api() como qtpillo_api con los claims verificados del JWT,
--      de modo que la API la firma con Ed25519 y solicita su sello en la misma operación
--      (DA-22, DA-36). El INSERT lo ejecuta el owner de la función; no depende de ningún
--      grant ni política de las sesiones.
--   2. La lectura no cambia: decisiones_select_backoffice (validador y administrador) y
--      decisiones_select_api (qtpillo_api). qtpillo_worker y qtpillo_simulador siguen sin
--      privilegio alguno sobre la tabla; service_role conserva lo que tenía. La única
--      mutación admitida sigue siendo la anulación del motivo por la retención, como owner
--      (decisiones_append_only, lote 45).
--   3. registrar_decision_api() exige además que las referencias que cita la solicitud
--      pertenezcan al reporte que se decide: clasificacion_ia_id, si viene, es una
--      clasificación de ese reporte, y reporte_duplicado_de no es el propio reporte. Los
--      dos rechazos usan 22023 con el prefijo decision_solicitud_invalida, dentro del
--      bloque que juzga la forma de la solicitud (después de identidad y rol, antes del
--      reporte y del score) y antes de cualquier escritura; la API ya traduce ese código,
--      así que no aparece ninguna clase de error nueva.
--   4. La función conserva firma, columnas devueltas y ACL: EXECUTE solo para qtpillo_api.
--   5. Comprobación final del estado: la migración falla si alguna sesión conserva INSERT
--      sobre decisiones o si queda una política que no sea de lectura para anon o
--      authenticated.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Privilegios: ninguna sesión de Auth inserta en decisiones
-- -----------------------------------------------------------------------------
revoke insert on public.decisiones from anon, authenticated;

-- -----------------------------------------------------------------------------
-- 2. Políticas: sin INSERT de validador; la función de la API es la única puerta
-- -----------------------------------------------------------------------------
drop policy if exists decisiones_insert_validador on public.decisiones;

-- -----------------------------------------------------------------------------
-- 3. registrar_decision_api: las referencias de la solicitud pertenecen al reporte
-- -----------------------------------------------------------------------------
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
  'QTPillo: registra la decision humana que llega por la API; es la unica puerta de escritura de '
  'decisiones (ninguna sesion tiene INSERT). Solo qtpillo_api, con los claims verificados del JWT '
  'en request.jwt.claims; inserta en decisiones con via = api y validador_id = auth.uid(), y '
  'devuelve la decision, el estado del reporte y el evento decision_registrada. Errores: 42501 '
  'decision_sin_identidad | decision_no_autorizada; 22023 decision_solicitud_invalida (forma, '
  'claves, clasificacion_ia_id de otro reporte, reporte_duplicado_de igual al reporte); P0002 '
  'reporte_no_encontrado; P0001 score_desactualizado; y los de los triggers y CHECK de decisiones.';

-- -----------------------------------------------------------------------------
-- 4. ACL de la función: solo qtpillo_api
-- -----------------------------------------------------------------------------
revoke all on function public.registrar_decision_api(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.registrar_decision_api(uuid, jsonb) to qtpillo_api;

-- -----------------------------------------------------------------------------
-- 5. Comprobación del estado: la migración falla si alguna sesión conserva escritura
-- -----------------------------------------------------------------------------
-- Si una migración posterior volviera a conceder INSERT a las sesiones o a crear una
-- política de escritura, este bloque lo señala al aplicarla y no en una auditoría tardía.
do $$
declare
  v text;
begin
  select string_agg(r.rol || ':' || p.priv, ', ' order by r.rol, p.priv)
    into v
    from unnest(array['anon', 'authenticated']) as r(rol)
   cross join unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as p(priv)
   where pg_catalog.has_table_privilege(r.rol, 'public.decisiones', p.priv);
  if v is not null then
    raise exception 'decisiones_solo_api: privilegio de escritura inesperado sobre decisiones (%)', v;
  end if;

  select string_agg(pol.policyname, ', ' order by pol.policyname)
    into v
    from pg_catalog.pg_policies pol
   where pol.schemaname = 'public'
     and pol.tablename = 'decisiones'
     and pol.cmd <> 'SELECT'
     and (pol.roles && array['anon', 'authenticated', 'public']::name[]);
  if v is not null then
    raise exception 'decisiones_solo_api: politica de escritura inesperada sobre decisiones (%)', v;
  end if;
end
$$;
