-- =============================================================================
-- QTPillo · lote 86 · decisiones por canal: API y MCP
-- Fuente: docs/arquitectura/decisiones.md (DA-22, DA-36, DA-42, DA-50) ·
--         docs/arquitectura/modelo-datos.md §5.7, §7.2, §14.5, §17
-- Depende de: 02 (via_decision), 03 (qtpillo_api, app_es_validador, app_es_anonimo),
--             06 (reportes), 08 (clasificaciones), 10 (custodia_eventos, auditoria_log),
--             11 (decisiones, decisiones_mcp_cliente, decisiones_aplicar),
--             12 (clientes_integracion, vistas de metricas), 13 (politicas de
--             dataset_muestras), 14 (grants de qtpillo_api), 39 (vistas de metricas),
--             42 (qtpillo_simulador), 45 (decisiones_motivo_obligatorio,
--             decisiones_append_only), 50 (registrar_decision_api, decisiones solo por RPC)
-- Idempotente: sí (create or replace conserva firmas; revoke/grant son repetibles; la
--              comprobación final describe el estado y no depende de la pasada)
-- =============================================================================
-- Qué garantiza:
--   1. registrar_decision_canal(reporte, solicitud, via, cliente) es el único cuerpo que
--      registra una decisión humana llegada por un canal de integración. Juzga, en este
--      orden y antes de escribir: persona identificada en los claims (42501
--      decision_sin_identidad); cuenta real con rol de validación (42501
--      decision_no_autorizada); solicitud objeto con solo las claves de
--      decision_solicitud.v1, clasificacion_ia_id del propio reporte y
--      reporte_duplicado_de distinto del reporte (22023 decision_solicitud_invalida);
--      canal coherente: via 'api' sin cliente y via 'mcp' con un cliente de integración
--      activo y no vencido, la misma condición que autenticar_cliente_integracion()
--      (22023 decision_solicitud_invalida); reporte existente (P0002
--      reporte_no_encontrado); score citado igual al vigente (P0001 score_desactualizado).
--      Inserta con la via y el cliente del canal y validador_id = auth.uid(); los triggers
--      de decisiones siguen juzgando (decisiones_aplicar: autoevaluación, estado,
--      custodia y auditoría con el cliente; CHECK de la tabla, 23514). Nadie la ejecuta
--      directamente: la llaman, como owner, las puertas por canal.
--   2. Idempotencia del canal MCP: una integración reintenta por red. Si la última
--      decisión del reporte es de la misma persona, por la misma via y el mismo cliente, y
--      la solicitud normalizada ENTERA coincide con lo que esa decisión dejó escrito
--      —accion, motivo, codigo_confirmado, literal_confirmado, categoria_motivo,
--      clasificacion_ia_id, reporte_duplicado_de y el score, que sin score_id es el vigente
--      del reporte—, la función devuelve esa decisión con repetida = true, sin insertar
--      fila, evento de custodia, auditoría ni firma. Basta que un campo difiera para que no
--      sea un reintento sino otra decisión sobre un reporte ya decidido, que sigue el
--      camino normal y recibe de decisiones_aplicar P0001 decision_estado_invalido: así el
--      expediente del integrador no puede quedarse con un literal, una propuesta o un
--      duplicado que el expediente de QTPillo no tiene. La via 'api' no repite: conserva
--      exactamente su comportamiento.
--   3. registrar_decision_api(uuid, jsonb) conserva firma, las 6 columnas, ACL y
--      comportamiento: es la puerta del canal api sobre el cuerpo común.
--   4. registrar_decision_mcp(uuid, jsonb, uuid) es la puerta del canal mcp: 7 columnas
--      (las 6 de la API y repetida), EXECUTE solo para qtpillo_api, que la invoca con los
--      claims del JWT del validador humano y el cliente que autenticó la api key.
--   5. qtpillo_api lee de verdad las vistas que alimentan las estadísticas de integración
--      (v_metricas_fraude, v_metricas_clasificacion, v_metricas_ocr, v_metricas_guardrails,
--      v_latencias_etapas, v_integridad_cadena, v_cobertura_metricas, v_trazabilidad). El
--      SELECT sobre las vistas viene del lote 14, pero son security_invoker y cuatro de ellas
--      leen public.dataset_muestras, donde qtpillo_api no tenía privilegio ni política. Se le
--      concede lo mínimo que esas cuatro vistas usan: SELECT de cinco columnas (reporte_id,
--      categoria, etiqueta_fraude, codigo_esperado, placa_esperada) y la política
--      dataset_muestras_select_api, limitada a las muestras vinculadas a un reporte, que es
--      el filtro de las cuatro vistas. Quedan fuera las rutas, licencias, fuentes, notas,
--      anotador y etiquetas del dataset. placa_esperada es la placa de un reporte que
--      qtpillo_api ya lee en vehiculos_reporte; la minimización hacia el cliente la aplica
--      packages/dominio, que solo entrega agregados. Alternativa descartada: una función
--      SECURITY DEFINER de estadísticas, que duplicaría la lógica de las vistas y cambiaría
--      el puerto de la API.
--   6. Comprobación final: la migración falla si una puerta pierde su ACL o su SECURITY
--      DEFINER, si el cuerpo común es ejecutable por algún rol de aplicación o PUBLIC, si
--      alguna sesión de Auth recupera escritura sobre decisiones, si qtpillo_api pierde
--      la lectura de las vistas de métricas o de las cinco columnas de dataset_muestras, o
--      si lee otra columna del dataset.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Cuerpo común: registrar_decision_canal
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

  -- 5) Repeticion por el canal de integracion: la ultima decision del reporte es la misma
  --    decision de la misma persona por el mismo cliente. Se devuelve tal cual, sin fila,
  --    evento, auditoria ni firma nuevos. La comparacion abarca TODO lo que el INSERT del
  --    paso 7 escribiria, campo por campo y normalizado igual que alli (el score ausente es
  --    el vigente del reporte): una solicitud que difiera en cualquier campo no es un
  --    reintento y sigue el camino normal, donde decisiones_aplicar la rechaza por el estado
  --    del reporte. Comparar de menos dejaria expedientes divergentes entre los dos lados.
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
       and v_previa.score_id is not distinct from coalesce((p_solicitud ->> 'score_id')::uuid,
                                                           v_reporte.score_vigente_id) then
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

  -- 6) El score que la persona tuvo delante tiene que ser el vigente del reporte.
  if p_solicitud ->> 'score_id' is not null
     and (p_solicitud ->> 'score_id')::uuid is distinct from v_reporte.score_vigente_id then
    raise exception using errcode = 'P0001',
      message = 'score_desactualizado: el score citado no es el vigente del reporte';
  end if;
  v_score := coalesce((p_solicitud ->> 'score_id')::uuid, v_reporte.score_vigente_id);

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
  'inserta con via, cliente y validador_id = auth.uid(). Por mcp, la misma decision de la misma '
  'persona y el mismo cliente devuelve la fila existente con repetida = true. Errores: 42501 '
  'decision_sin_identidad | decision_no_autorizada; 22023 decision_solicitud_invalida; P0002 '
  'reporte_no_encontrado; P0001 score_desactualizado; y los de los triggers y CHECK de decisiones.';

revoke all on function public.registrar_decision_canal(uuid, jsonb, public.via_decision, uuid)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;

-- -----------------------------------------------------------------------------
-- 2. Puerta del canal api: misma firma, columnas, ACL y comportamiento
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
begin
  -- El owner ejecuta el cuerpo comun; los claims de la sesion viajan en request.jwt.claims.
  return query
    select c.decision_id, c.creado_en, c.estado_reporte, c.evento_id, c.secuencia, c.hash
      from public.registrar_decision_canal(p_reporte_id, p_solicitud, 'api', null) as c;
end;
$$;

comment on function public.registrar_decision_api(uuid, jsonb) is
  'QTPillo: registra la decision humana que llega por la API (via = api, sin cliente) sobre el '
  'cuerpo comun registrar_decision_canal. Ninguna sesion tiene INSERT sobre decisiones. Solo '
  'qtpillo_api, con los claims verificados del JWT en request.jwt.claims; devuelve la decision, '
  'el estado del reporte y el evento decision_registrada. Errores: 42501 decision_sin_identidad | '
  'decision_no_autorizada; 22023 decision_solicitud_invalida (forma, claves, clasificacion_ia_id '
  'de otro reporte, reporte_duplicado_de igual al reporte); P0002 reporte_no_encontrado; P0001 '
  'score_desactualizado; y los de los triggers y CHECK de decisiones.';

revoke all on function public.registrar_decision_api(uuid, jsonb)
  from public, anon, authenticated, service_role, qtpillo_worker, qtpillo_simulador;
grant execute on function public.registrar_decision_api(uuid, jsonb) to qtpillo_api;

-- -----------------------------------------------------------------------------
-- 3. Puerta del canal mcp
-- -----------------------------------------------------------------------------
create or replace function public.registrar_decision_mcp(
  p_reporte_id             uuid,
  p_solicitud              jsonb,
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
begin
  -- El owner ejecuta el cuerpo comun; los claims son los del JWT del validador humano.
  return query
    select c.decision_id, c.creado_en, c.estado_reporte, c.evento_id, c.secuencia, c.hash,
           c.repetida
      from public.registrar_decision_canal(p_reporte_id, p_solicitud, 'mcp',
                                           p_cliente_integracion_id) as c;
end;
$$;

comment on function public.registrar_decision_mcp(uuid, jsonb, uuid) is
  'QTPillo: registra la decision humana que llega por MCP o por el espejo REST de integracion '
  '(via = mcp) sobre el cuerpo comun registrar_decision_canal. Solo qtpillo_api, con los claims '
  'verificados del JWT del validador humano en request.jwt.claims y el cliente de integracion que '
  'autentico la api key. La misma decision repetida por la misma persona y el mismo cliente '
  'devuelve la fila existente con repetida = true. Errores: 42501 decision_sin_identidad | '
  'decision_no_autorizada; 22023 decision_solicitud_invalida (incluye cliente nulo, inactivo o '
  'inexistente); P0002 reporte_no_encontrado; P0001 score_desactualizado | '
  'decision_estado_invalido | decision_autoevaluacion; 23514 CHECK de decisiones.';

revoke all on function public.registrar_decision_mcp(uuid, jsonb, uuid)
  from public, anon, authenticated, service_role, qtpillo_worker, qtpillo_simulador;
grant execute on function public.registrar_decision_mcp(uuid, jsonb, uuid) to qtpillo_api;

-- -----------------------------------------------------------------------------
-- 4. Lectura de las vistas de métricas por qtpillo_api
-- -----------------------------------------------------------------------------
grant select (reporte_id, categoria, etiqueta_fraude, codigo_esperado, placa_esperada)
  on public.dataset_muestras to qtpillo_api;

drop policy if exists dataset_muestras_select_api on public.dataset_muestras;
create policy dataset_muestras_select_api on public.dataset_muestras
  for select to qtpillo_api using (reporte_id is not null);

-- -----------------------------------------------------------------------------
-- 5. Comprobación del estado
-- -----------------------------------------------------------------------------
do $$
declare
  v text;
  c_canal constant regprocedure :=
    'public.registrar_decision_canal(uuid,jsonb,public.via_decision,uuid)'::regprocedure;
  c_api   constant regprocedure := 'public.registrar_decision_api(uuid,jsonb)'::regprocedure;
  c_mcp   constant regprocedure := 'public.registrar_decision_mcp(uuid,jsonb,uuid)'::regprocedure;
begin
  -- Las tres funciones son SECURITY DEFINER con search_path vacio.
  select string_agg(p.oid::regprocedure::text, ', ')
    into v
    from pg_catalog.pg_proc p
   where p.oid in (c_canal, c_api, c_mcp)
     and not (p.prosecdef and coalesce(p.proconfig @> array['search_path=""'], false));
  if v is not null then
    raise exception 'decisiones_mcp: funcion sin SECURITY DEFINER o sin search_path vacio (%)', v;
  end if;

  -- PUBLIC no ejecuta ninguna: ACL explicita y sin la entrada de PUBLIC.
  select string_agg(p.oid::regprocedure::text, ', ')
    into v
    from pg_catalog.pg_proc p
   where p.oid in (c_canal, c_api, c_mcp)
     and (p.proacl is null
          or exists (select 1 from pg_catalog.aclexplode(p.proacl) a
                      where a.grantee = 0 and a.privilege_type = 'EXECUTE'));
  if v is not null then
    raise exception 'decisiones_mcp: PUBLIC conserva EXECUTE (%)', v;
  end if;

  -- El cuerpo comun no lo ejecuta ningun rol de aplicacion; las puertas, solo qtpillo_api.
  select string_agg(f.nombre || ':' || r.rol, ', ' order by f.nombre, r.rol)
    into v
    from (values ('registrar_decision_canal', c_canal, false),
                 ('registrar_decision_api',   c_api,   true),
                 ('registrar_decision_mcp',   c_mcp,   true)) as f(nombre, oid, api_ejecuta)
   cross join (values ('anon'), ('authenticated'), ('service_role'), ('qtpillo_api'),
                      ('qtpillo_worker'), ('qtpillo_simulador')) as r(rol)
   where pg_catalog.to_regrole(r.rol) is not null
     and pg_catalog.has_function_privilege(r.rol, f.oid, 'EXECUTE')
         is distinct from (f.api_ejecuta and r.rol = 'qtpillo_api');
  if v is not null then
    raise exception 'decisiones_mcp: EXECUTE inesperado o ausente (%)', v;
  end if;

  -- Ninguna sesion de Auth escribe en decisiones (lote 50).
  select string_agg(r.rol || ':' || p.priv, ', ' order by r.rol, p.priv)
    into v
    from unnest(array['anon', 'authenticated']) as r(rol)
   cross join unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as p(priv)
   where pg_catalog.has_table_privilege(r.rol, 'public.decisiones', p.priv);
  if v is not null then
    raise exception 'decisiones_mcp: privilegio de escritura inesperado sobre decisiones (%)', v;
  end if;
  select string_agg(pol.policyname, ', ' order by pol.policyname)
    into v
    from pg_catalog.pg_policies pol
   where pol.schemaname = 'public'
     and pol.tablename = 'decisiones'
     and pol.cmd <> 'SELECT'
     and (pol.roles && array['anon', 'authenticated', 'public']::name[]);
  if v is not null then
    raise exception 'decisiones_mcp: politica de escritura inesperada sobre decisiones (%)', v;
  end if;

  -- qtpillo_api lee las vistas que alimentan las estadisticas de integracion.
  select string_agg(vw, ', ' order by vw)
    into v
    from unnest(array['public.v_metricas_fraude', 'public.v_metricas_clasificacion',
                      'public.v_metricas_ocr', 'public.v_metricas_guardrails',
                      'public.v_latencias_etapas', 'public.v_integridad_cadena',
                      'public.v_cobertura_metricas', 'public.v_trazabilidad']) as vw
   where not pg_catalog.has_table_privilege('qtpillo_api', vw, 'SELECT');
  if v is not null then
    raise exception 'decisiones_mcp: qtpillo_api sin SELECT sobre (%)', v;
  end if;

  -- ...y las columnas de dataset_muestras que leen esas vistas, sin la tabla completa.
  select string_agg(col, ', ' order by col)
    into v
    from unnest(array['reporte_id', 'categoria', 'etiqueta_fraude', 'codigo_esperado',
                      'placa_esperada']) as col
   where not pg_catalog.has_column_privilege('qtpillo_api', 'public.dataset_muestras', col, 'SELECT');
  if v is not null then
    raise exception 'decisiones_mcp: qtpillo_api sin SELECT sobre dataset_muestras (%)', v;
  end if;
  select string_agg(col, ', ' order by col)
    into v
    from unnest(array['ruta_storage', 'nombre_archivo', 'anotador_id', 'notas', 'fuente',
                      'licencia', 'sha256']) as col
   where pg_catalog.has_column_privilege('qtpillo_api', 'public.dataset_muestras', col, 'SELECT');
  if v is not null then
    raise exception 'decisiones_mcp: qtpillo_api lee columnas de dataset_muestras fuera de las metricas (%)', v;
  end if;
  if not exists (select 1 from pg_catalog.pg_policies pol
                  where pol.schemaname = 'public' and pol.tablename = 'dataset_muestras'
                    and pol.policyname = 'dataset_muestras_select_api' and pol.cmd = 'SELECT'
                    and pol.roles = array['qtpillo_api']::name[]) then
    raise exception 'decisiones_mcp: falta dataset_muestras_select_api';
  end if;
  if exists (select 1 from pg_catalog.pg_policies pol
              where pol.schemaname = 'public' and pol.tablename = 'dataset_muestras'
                and 'qtpillo_api' = any(pol.roles) and pol.cmd <> 'SELECT') then
    raise exception 'decisiones_mcp: qtpillo_api con politica de escritura sobre dataset_muestras';
  end if;
end
$$;
