-- =============================================================================
-- QTPillo · lote 18 · funciones públicas: ingesta, acceso a evidencia y verificación
-- Fuente: docs/arquitectura/modelo-datos.md
-- Depende de: 16_cola_analisis (trigger encolar_analisis), 10_custodia_auditoria,
--             06_reportes_evidencias, 15_storage, 02_enums (origen_captura)
-- Idempotente: sí
-- =============================================================================
-- Cada función pública se define UNA sola vez, con su firma definitiva: dos
-- sobrecargas conviviendo volverían ambigua una llamada con argumentos por defecto.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- crear_reporte — la ingesta write-first, en UNA sola transacción
-- -----------------------------------------------------------------------------
-- SECURITY INVOKER a propósito: así las políticas RLS del ciudadano se aplican de
-- verdad (reportes_insert_propio, evidencias_insert_propio, analisis_insert_propio).
-- Si fuera DEFINER, esas políticas serían decorativas.
--
-- El id lo genera el CLIENTE, y es el PRIMER parámetro. Tres razones:
--   1. Una sola llamada: sin id previo haría falta un viaje de ida y vuelta para
--      reservar el identificador antes de construir la ruta de Storage.
--   2. Hace CIERTA la restricción de formato de ruta_storage: el segundo segmento
--      ya no es «por convención» el reporte, ES el reporte, y el servidor lo comprueba.
--   3. La cola offline: quien captura en un sótano debe poder encolar el reporte
--      completo en el dispositivo, y para encolarlo hay que poder nombrarlo.
create or replace function public.crear_reporte(
  p_reporte_id             uuid,
  p_ubicacion              jsonb,
  p_precision_gps_m        numeric      default null,
  p_capturado_en           timestamptz  default null,
  p_tap                    jsonb        default null,
  p_tipo_vehiculo          public.tipo_vehiculo default null,
  p_descripcion            text         default null,
  p_aviso_legal_id         uuid         default null,
  p_consentimiento_hash    text         default null,
  p_cliente_version        text         default null,
  p_evidencias             jsonb        default '[]'::jsonb,
  p_origen_captura         public.origen_captura default 'desconocido',
  p_fingerprint_dispositivo text        default null,
  p_reporte_externo_id     text         default null)
returns table (reporte_id uuid, estado public.estado_reporte, recibido_en timestamptz)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid       uuid := (select auth.uid());
  v_prefijo   text;
  ev          jsonb;
  v_n         integer;
  v_ev_id     uuid;
  v_reporte   public.reportes%rowtype;
begin
  if v_uid is null then
    raise exception 'sesion_requerida: crear_reporte exige una sesion de Supabase Auth';
  end if;

  -- 1) Entre 1 y 3 evidencias, todas colgando de <uid>/<p_reporte_id>/
  v_n := jsonb_array_length(coalesce(p_evidencias, '[]'::jsonb));
  if v_n < 1 or v_n > 3 then
    raise exception 'evidencias_invalidas: se esperan entre 1 y 3 evidencias, llegaron %', v_n;
  end if;

  v_prefijo := v_uid::text || '/' || p_reporte_id::text || '/';
  for ev in select value from jsonb_array_elements(p_evidencias) loop
    if left(ev ->> 'ruta_storage', length(v_prefijo)) <> v_prefijo then
      raise exception 'ruta_storage_invalida: % no cuelga de %', ev ->> 'ruta_storage', v_prefijo;
    end if;
  end loop;

  -- 2) El reporte, con la procedencia declarada de la captura.
  insert into public.reportes (
    id, ubicacion, precision_gps_m, capturado_en, tap_x, tap_y,
    tipo_vehiculo_declarado, descripcion_ciudadano, aviso_legal_id,
    consentimiento_hash, cliente_version,
    origen_captura, fingerprint_dispositivo, reporte_externo_id)
  values (
    p_reporte_id,
    extensions.st_setsrid(extensions.st_makepoint(
      (p_ubicacion ->> 'lon')::double precision,
      (p_ubicacion ->> 'lat')::double precision), 4326)::extensions.geography,
    p_precision_gps_m,
    p_capturado_en,
    (p_tap ->> 'x')::numeric,
    (p_tap ->> 'y')::numeric,
    p_tipo_vehiculo,
    p_descripcion,
    p_aviso_legal_id,
    p_consentimiento_hash,
    p_cliente_version,
    p_origen_captura,
    p_fingerprint_dispositivo,
    p_reporte_externo_id)
  returning * into v_reporte;

  -- 3) Las 1..3 evidencias originales.
  for ev in select value from jsonb_array_elements(p_evidencias) loop
    insert into public.evidencias (
      reporte_id, tipo, orden, bucket, ruta_storage, mime, tamano_bytes,
      ancho_px, alto_px, sha256_servidor, hash_cliente)
    values (
      p_reporte_id, 'original', coalesce((ev ->> 'orden')::smallint, 1),
      'evidencias-originales', ev ->> 'ruta_storage', ev ->> 'mime',
      (ev ->> 'tamano_bytes')::integer,
      (ev ->> 'ancho_px')::integer, (ev ->> 'alto_px')::integer,
      ev ->> 'sha256_servidor', ev ->> 'hash_cliente')
    returning id into v_ev_id;
  end loop;

  -- 4) El análisis v1. La corrida ES el mensaje de la cola: nace pendiente en ESTA
  --    transacción, y el trigger encolar_analisis le fija el perfil de ejecución
  --    vigente y emite analisis_encolado en la cadena.
  insert into public.analisis (reporte_id, version) values (p_reporte_id, 1);

  reporte_id  := v_reporte.id;
  estado      := v_reporte.estado;
  recibido_en := v_reporte.recibido_en;
  return next;
end;
$$;

comment on function public.crear_reporte is
  'QTPillo: ingesta write-first. Todo ocurre en una sola transacción: reporte, evidencias, '
  'eventos de custodia y la corrida v1 pendiente. p_origen_captura, '
  'p_fingerprint_dispositivo y p_reporte_externo_id son las ENTRADAS declaradas por el '
  'cliente que el motor anti-fraude necesita leer.';

revoke execute on function public.crear_reporte(uuid, jsonb, numeric, timestamptz, jsonb,
       public.tipo_vehiculo, text, uuid, text, text, jsonb,
       public.origen_captura, text, text) from public;
grant  execute on function public.crear_reporte(uuid, jsonb, numeric, timestamptz, jsonb,
       public.tipo_vehiculo, text, uuid, text, text, jsonb,
       public.origen_captura, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- registrar_acceso_evidencia — la URL firmada NO existe antes del evento
-- -----------------------------------------------------------------------------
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

  -- El motivo en TEXTO no entra a la cadena: 'motivo' es clave prohibida del payload.
  perform public.emitir_custodia(
    e.reporte_id, 'evidencia_accedida', v_actor, v_uid, 'evidencia', e.id,
    jsonb_build_object('evidencia_id', e.id::text,
                       'tipo', e.tipo::text,
                       'motivo_codigo', left(coalesce(p_motivo, 'consulta'), 40)));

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

revoke execute on function public.registrar_acceso_evidencia(uuid, text) from public;
grant  execute on function public.registrar_acceso_evidencia(uuid, text)
       to authenticated, qtpillo_worker, qtpillo_api;

-- -----------------------------------------------------------------------------
-- verificar_expediente — la superficie pública, sin datos personales
-- -----------------------------------------------------------------------------
-- VOLATILE, no STABLE: PostgreSQL PROHÍBE INSERT dentro de una función no volátil,
-- y esta función DEBE registrar cada consulta en auditoria_log. Declararla STABLE la
-- haría fallar en el primer llamado.
create or replace function public.verificar_expediente(p_numero_expediente text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r          public.reportes%rowtype;
  v_cadena   record;
  v_out      jsonb;
  v_evid     jsonb;
  v_sellos   jsonb;
  v_eventos  jsonb;
  v_firma    jsonb;
  v_articulo text;
  v_codigo   text;
begin
  select * into r from public.reportes x where x.numero_expediente = p_numero_expediente;

  insert into public.auditoria_log (actor_tipo, accion, objeto_tipo, objeto_id, reporte_id, resultado)
  values ('anonimo', 'verify.publico', 'reporte', r.id, r.id,
          case when r.id is null then 'denegado'::public.resultado_auditoria
               else 'ok'::public.resultado_auditoria end);

  -- No se distingue «no existe» de «sin permiso»: el endpoint no puede ser un oráculo
  -- de enumeración de expedientes.
  if r.id is null then
    return null;
  end if;

  select cl.codigo_infraccion, i.articulo_cnt into v_codigo, v_articulo
    from public.clasificaciones cl
    left join public.infracciones i on i.codigo = cl.codigo_infraccion
   where cl.id = r.clasificacion_vigente_id;

  select * into v_cadena from public.verificar_cadena(r.id);

  select coalesce(jsonb_agg(jsonb_build_object(
           'id',                    e.id,
           'tipo',                  e.tipo,
           'orden',                 e.orden,
           'sha256',                e.sha256_servidor,
           'tamano_bytes',          e.tamano_bytes,
           'hash_cliente_coincide', e.hash_coincide,
           'purgada',               (e.purgado_en is not null))
         order by e.tipo, e.orden), '[]'::jsonb)
    into v_evid
    from public.evidencias e where e.reporte_id = r.id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'proveedor',    s.proveedor,
           'estado',       s.estado,
           'hash_sellado', s.hash_sellado,
           'confirmado_en', s.confirmado_en)), '[]'::jsonb)
    into v_sellos
    from public.sellos_tiempo s
   where (s.objetivo_tipo = 'expediente' and s.objetivo_id = r.id)
      or (s.objetivo_tipo = 'evidencia'
          and s.objetivo_id in (select e.id from public.evidencias e where e.reporte_id = r.id));

  -- El PAYLOAD de los eventos está PROHIBIDO en la salida pública.
  select coalesce(jsonb_agg(jsonb_build_object(
           'secuencia',   ce.secuencia,
           'accion',      ce.accion,
           'actor_tipo',  ce.actor_tipo,
           'ocurrido_en', to_char(ce.ocurrido_en at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"'),
           'hash',        ce.hash)
         order by ce.secuencia), '[]'::jsonb)
    into v_eventos
    from public.custodia_eventos ce where ce.reporte_id = r.id;

  select jsonb_build_object(
           'clave_firma_id',   max(ce.clave_firma_id::text),
           'huella',           max(cf.huella),
           'eventos_firmados', count(*) filter (where ce.firma is not null))
    into v_firma
    from public.custodia_eventos ce
    left join public.claves_firma cf on cf.id = ce.clave_firma_id
   where ce.reporte_id = r.id;

  v_out := jsonb_build_object(
    'numero_expediente', r.numero_expediente,
    'estado',            r.estado,
    'ciudad',            (select c.nombre from public.ciudades c where c.codigo_dane = r.ciudad_id),
    -- Minimización deliberada: recibido_en al MINUTO y decision_final_en a la FECHA,
    -- para que la salida pública no permita correlacionar a la persona por la hora exacta.
    'recibido_en',       to_char(r.recibido_en at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"'),
    'decision_final_en', to_char(r.decision_final_en at time zone 'UTC', 'YYYY-MM-DD'),
    'codigo_infraccion', case when r.estado = 'aprobado' then v_codigo else null end,
    'articulo_cnt',      case when r.estado = 'aprobado' then v_articulo else null end,
    'evidencias',        v_evid,
    'cadena', jsonb_build_object(
      'integra',         v_cadena.integra,
      'eventos',         v_cadena.eventos,
      'hash_genesis',    repeat('0', 64),
      'hash_cabeza',     v_cadena.hash_cabeza,
      'primer_evento_en',(select to_char(min(ce.ocurrido_en) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"')
                            from public.custodia_eventos ce where ce.reporte_id = r.id),
      'ultimo_evento_en',(select to_char(max(ce.ocurrido_en) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"')
                            from public.custodia_eventos ce where ce.reporte_id = r.id),
      'eventos_detalle', v_eventos),
    'sellos',            v_sellos,
    'firma',             v_firma,
    'verificado_en',     to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));

  return v_out;
end;
$$;

comment on function public.verificar_expediente(text) is
  'QTPillo: PROHIBIDO en la salida: actor_id, ubicación, placa, descripción, motivos, '
  'alias y el payload de los eventos. Un expediente PURGADO sigue verificándose: los sha256 '
  'permanecen y cadena.integra debe seguir siendo true.';

revoke execute on function public.verificar_expediente(text) from public;
grant  execute on function public.verificar_expediente(text) to anon, authenticated, qtpillo_api;

-- -----------------------------------------------------------------------------
-- limites_captura — lo único de configuraciones que la PWA necesita leer
-- -----------------------------------------------------------------------------
-- config_vigente() es SECURITY DEFINER y devuelve cualquier clave, incluidos pesos y
-- umbrales, que NO son públicos. Por eso no se concede al cliente: esta función
-- expone solo la clave limites_captura, que es el contrato PWA <-> bucket de originales
-- y no revela nada del anti-fraude. Ejecutable también por sesiones anónimas.
create or replace function public.limites_captura()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select c.valor
    from public.configuraciones c
   where c.clave = 'limites_captura' and c.vigente_hasta is null
   order by c.version desc
   limit 1;
$$;

comment on function public.limites_captura() is
  'QTPillo: tamaño, lado máximo, número de fotos y MIME que la PWA acepta antes de subir. '
  'Única puerta pública a configuraciones; el resto de claves (pesos, umbrales, pipeline) '
  'solo las lee el worker vía antifraude.perfil_vigente().';

revoke execute on function public.limites_captura() from public;
grant  execute on function public.limites_captura() to anon, authenticated;
