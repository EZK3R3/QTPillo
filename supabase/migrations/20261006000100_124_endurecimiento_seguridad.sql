-- =============================================================================
-- QTPillo · lote 124 · endurecimiento de seguridad del modelo
-- Fuente: docs/arquitectura/modelo-datos.md (§3 roles y grants, §5 expediente y custodia,
--         §6 auditoría, §8 Storage, §9 jobs) · docs/arquitectura/decisiones.md (DA-84
--         escrituras de administración auditadas y cuotas de Storage)
-- Depende de: 02 (actor_tipo, resultado_auditoria, estado_reporte, rol_usuario),
--             03 (app_rol, app_es_validador, app_es_administrador, qtpillo_worker),
--             06 (reportes, evidencias, numero_expediente_seq, reportes_expediente_formato),
--             07 (senales_catalogo, perfiles_ejecucion, configuraciones), 10 (emitir_custodia,
--             custodia_eventos, auditoria_log), 12 (clientes_integracion,
--             autenticar_cliente_integracion), 13 y 14 (políticas y grants de auditoria_log,
--             custodia_eventos y perfiles), 15 y 36 (políticas de storage.objects),
--             17 (vault_secreto, patrón de jobs), 35 (verificar_expediente),
--             36 (registrar_acceso_evidencia), 38 (limites_ingesta), 73 (registrar_evaluacion_corrida
--             y su guarda de rol en registrar_evaluacion_corrida_v1), 95 (tablas mcp_oauth_* y
--             mcp_confirmaciones_decision), 96 (crear_reporte, asignar_numero_expediente)
-- Idempotente: sí (drop policy if exists, create table/index if not exists, create or replace
--              con la misma firma, drop/create trigger, drop constraint if exists, revoke y
--              grant repetibles, cron.unschedule antes de cron.schedule)
-- =============================================================================
-- Qué garantiza:
--   1. auditoria_log solo la escriben funciones SECURITY DEFINER, qtpillo_api y
--      qtpillo_simulador: authenticated y qtpillo_worker no tienen INSERT ni política de
--      INSERT. authenticated lee por columna id, ocurrido_en, actor_tipo, rol, accion,
--      objeto_tipo, objeto_id, reporte_id, cliente_integracion_id, resultado y duracion_ms;
--      nunca ip, user_agent, actor_id ni detalle. La RLS sigue decidiendo qué filas.
--   2. qtpillo_worker no inserta en custodia_eventos (la cadena la escriben los triggers y
--      emitir_custodia()) ni ejecuta autenticar_cliente_integracion().
--   3. registrar_acceso_evidencia() emite un solo evento evidencia_accedida y una sola fila
--      evidencia.url_firmada por actor identificado (actor_id no nulo), evidencia y motivo
--      cada 60 s: una repetición en esa ventana devuelve el mismo bucket, ruta y TTL sin
--      escribir. Un actor sin identidad (el worker, la integración) registra cada llamada.
--      Las llamadas concurrentes se serializan con un candado consultivo de transacción.
--   4. verificar_expediente() agrega las consultas sin expediente en
--      auditoria_rechazos_agregados (un contador por minuto UTC, acción y resultado) en vez
--      de una fila por llamada; la consulta exitosa sigue dejando su fila en auditoria_log.
--      La tabla no tiene políticas ni grants de cliente; purgar_rechazos_agregados() borra
--      lo que supera 90 días (job diario auditoria_rechazos_purgar).
--   5. Subir un original exige nombre de original (<uid>/<uuid>/<uuid>.<ext>, el que generan
--      la PWA y la API) y cuota: storage_cuota_originales_disponible() cuenta los objetos
--      vigentes de la carpeta <uid>/ del bucket evidencias-originales creados en la ventana
--      de limites_ingesta y admite la subida mientras sean menos que
--      max_por_autor × max_fotos (10 × 3 = 30 por hora con la configuración sembrada;
--      sin configuración, 30 por 60 minutos). purgar_huerfanos_storage(p_lote) pide a la
--      Storage API, cada hora y en lotes, el borrado de los originales sin fila en evidencias
--      de más de 8 días (la vigencia de 7 días del recibo de subida más un día de margen),
--      con la URL codificada por segmento; registra cada solicitud en
--      storage_purgas_huerfanos y no repite un objeto en 24 h, así un objeto que no se borra
--      no detiene la purga (job storage_huerfanos_purgar).
--   6. Una señal referenciada por un perfil vigente o retirado (pesos o umbrales) no cambia
--      clave, politica, normalizacion, tipo_valor, direccion ni params_default:
--      trg_senales_catalogo_publicada_inmutable lo rechaza con senal_publicada_inmutable
--      (P0001). Para cambiar su comportamiento se publica un perfil nuevo.
--   7. Toda escritura sobre los catálogos de administración (politicas_retencion,
--      reglas_pico_placa, dias_no_habiles, parametros_anuales, valores_comparendo,
--      ciudades, modelos_ia, avisos_legales, hechos_catalogo, antifraude.calibraciones,
--      antifraude.calibracion_senales, antifraude.senales_catalogo) deja una fila en
--      auditoria_log: acción <tabla>.creada|cambiada|borrada, actor y rol de la sesión
--      (sistema sin sesión), objeto_id cuando la fila tiene id uuid y detalle con la tabla,
--      la clave natural y el sha256 de la fila antes y después. Un UPDATE que no cambia
--      nada (salvo actualizado_en) no deja fila. politicas_retencion exige dias >= 30.
--   8. authenticated solo actualiza perfiles.alias y perfiles.rol (la RLS y
--      perfiles_rol_guardia deciden quién y qué rol); activo, anonimizado_en y las marcas
--      de tiempo no las toca ningún cliente.
--   9. crear_reporte() valida todo lo que puede rechazar el INSERT antes de que el trigger
--      tome número de la secuencia: evidencias (forma, ruta, mime, tamaño, dimensiones,
--      sha256, orden y ruta sin repetir), ubicación (lat ∈ [-90, 90], lon ∈ [-180, 180],
--      finitas; ubicacion_invalida, 22023), precisión (0..999 999,9 m, finita, el límite de
--      ingesta_reporte.v1; precision_gps_invalida, 22023), capturado_en (solo valores
--      imposibles: anterior a 2000-01-01 o más de un año en el futuro; la hora del
--      dispositivo es informativa y su desfase no se rechaza; capturado_en_invalido, 22023),
--      tap ([0, 1]; tap_invalido, 22023), longitudes y
--      formatos de descripción, versión de cliente, huella de dispositivo e id externo
--      (22023), reporte o ruta ya registrados (23505) y existencia de cada original en
--      storage.objects, vigente (sin archived_at ni is_delete_marker cuando Storage los
--      tiene), con su tamaño (evidencia_no_subida, P0001; tamaño distinto,
--      evidencias_invalidas, P0001). El dueño del objeto es la sesión o ninguno (subida
--      de servicio); el CHECK de metadatos_captura (pg_jsonschema) sigue evaluándose en el
--      INSERT.
--  10. El número de expediente no se trunca: asignar_numero_expediente() rellena a 6 dígitos
--      como mínimo y usa más cuando la secuencia los necesita; reportes_expediente_formato
--      admite 6 o más.
--  11. verificar_cadena(uuid) no la ejecuta anon: la verificación pública es
--      verificar_expediente().
--  12. registrar_evaluacion_corrida(jsonb) comprueba el rol (qtpillo_worker,
--      qtpillo_simulador o administración; evaluacion_no_autorizada, 42501) antes de
--      cualquier validación de bloques.
--  13. purgar_mcp_vencidos() borra cada hora (job mcp_oauth_purgar) los access tokens, las
--      conexiones, los códigos y las confirmaciones no aplicadas vencidos o revocados hace
--      más de un día, y los clientes OAuth sin conexiones ni códigos inactivos 30 días.
--  14. autenticar_cliente_integracion() actualiza ultimo_uso_en solo si es NULL o tiene más
--      de 5 minutos.
--  15. conteos_bandeja() devuelve en una consulta los nueve conteos por estado que muestra
--      la bandeja del backoffice (validación y administración; bandeja_no_autorizada, 42501).
-- =============================================================================
begin;

-- Un candado ocupado (storage.objects, reportes) aborta la migración en 10 s en lugar de
-- dejarla esperando detrás del tráfico de producción.
set local lock_timeout = '10s';

-- -----------------------------------------------------------------------------
-- 1. auditoria_log: escritura solo por funciones y roles de servicio; lectura por columna
-- -----------------------------------------------------------------------------
drop policy if exists auditoria_log_insert_cuenta on public.auditoria_log;
drop policy if exists auditoria_log_insert_worker on public.auditoria_log;
revoke insert on public.auditoria_log from authenticated, qtpillo_worker;

-- El REVOKE de tabla retira también los privilegios por columna; el GRANT por columna los
-- deja exactamente en la lista que leen el backoffice y la administración.
revoke select on public.auditoria_log from authenticated;
grant select (id, ocurrido_en, actor_tipo, rol, accion, objeto_tipo, objeto_id, reporte_id,
              cliente_integracion_id, resultado, duracion_ms)
  on public.auditoria_log to authenticated;

-- La línea de tiempo unificada es security_invoker: lee de auditoria_log solo las columnas
-- que authenticated puede leer. Las entradas de auditoría no llevan actor_id ni detalle.
create or replace view public.v_trazabilidad
with (security_invoker = true) as
select
  'custodia:' || ce.id::text          as id_evento,
  'custodia'::text                    as origen,
  ce.ocurrido_en,
  ce.reporte_id,
  ce.accion::text                     as accion,
  ce.actor_tipo,
  ce.actor_id,
  ce.objeto_tipo,
  ce.objeto_id,
  ce.hash,
  ce.payload                          as detalle
from public.custodia_eventos ce
union all
select
  'auditoria:' || al.id::text,
  'auditoria'::text,
  al.ocurrido_en,
  al.reporte_id,
  al.accion,
  al.actor_tipo,
  null::uuid,
  al.objeto_tipo,
  al.objeto_id,
  null::text,                          -- el log global NO está encadenado
  null::jsonb
from public.auditoria_log al;

comment on view public.v_trazabilidad is
  'QTPillo: línea de tiempo unificada del backoffice. La columna hash vacía es la señal VISIBLE '
  'de que esa entrada no es criptográficamente verificable. Las entradas de auditoría van sin '
  'actor_id ni detalle (minimización); las de custodia llevan su payload sin PII.';

comment on table public.auditoria_log is
  'QTPillo: registro operativo append-only (no encadenado). Lo escriben funciones SECURITY '
  'DEFINER, qtpillo_api (cada llamada de integración) y qtpillo_simulador; ninguna sesión de '
  'Auth ni el worker insertan. authenticated lee por columna sin ip, user_agent, actor_id ni '
  'detalle; la RLS limita al validador a filas con reporte_id y a la administración a todo.';

-- -----------------------------------------------------------------------------
-- 2. qtpillo_worker: sin INSERT directo en la cadena ni autenticación de integraciones
-- -----------------------------------------------------------------------------
drop policy if exists custodia_eventos_insert_worker on public.custodia_eventos;
revoke insert on public.custodia_eventos from qtpillo_worker;
revoke execute on function public.autenticar_cliente_integracion(text) from qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 3. registrar_acceso_evidencia — un registro por actor, evidencia y motivo dentro del TTL
-- -----------------------------------------------------------------------------
-- Índice de la deduplicación: evidencia y momento de los accesos registrados.
create index if not exists auditoria_acceso_evidencia_idx
  on public.auditoria_log (objeto_id, ocurrido_en desc)
  where accion = 'evidencia.url_firmada';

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
  v_ttl          integer;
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
      v_motivo := left(p_motivo, 40);
    elsif public.app_es_administrador() then
      raise exception 'motivo_no_codificado: el acceso al original exige motivo en '
        '(peritaje_judicial, auditoria_custodia, investigacion_fraude)';
    else
      raise exception 'acceso_denegado: no autorizado a la evidencia %', p_evidencia_id;
    end if;
    v_ttl := 60;
  else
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
    v_ttl := 300;
  end if;

  bucket       := e.bucket;
  ruta_storage := e.ruta_storage;
  ttl_segundos := v_ttl;

  -- Un actor identificado (actor_id) que repite el acceso a la misma evidencia con el mismo
  -- motivo en menos de 60 s ya tiene su acceso registrado: no agrega eventos a la cadena
  -- inmutable. 60 s es el TTL más corto, así ninguna URL se sirve más allá de dos ventanas
  -- sin registro. Un actor sin identidad (worker, integración) no se deduplica: sus
  -- llamadas no se pueden atribuir a una misma persona o cliente. El candado serializa las
  -- llamadas simultáneas del mismo actor.
  if v_actor_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(
      'acceso_evidencia:' || e.id::text || ':' || v_actor::text || ':'
        || v_actor_id::text || ':' || coalesce(v_motivo, ''), 0));

    if exists (
      select 1
        from public.auditoria_log al
       where al.accion = 'evidencia.url_firmada'
         and al.objeto_id = e.id
         and al.resultado = 'ok'
         and al.actor_tipo = v_actor
         and al.actor_id = v_actor_id
         and coalesce(al.detalle ->> 'motivo_codigo', '') = coalesce(v_motivo, '')
         and al.ocurrido_en > clock_timestamp() - interval '60 seconds') then
      return next;
      return;
    end if;
  end if;

  -- motivo_codigo solo en el acceso humano al original; el texto libre nunca entra en la cadena.
  perform public.emitir_custodia(
    e.reporte_id, 'evidencia_accedida', v_actor, v_actor_id, 'evidencia', e.id,
    jsonb_build_object('evidencia_id', e.id::text, 'tipo', e.tipo::text)
      || case when v_motivo is null then '{}'::jsonb
              else jsonb_build_object('motivo_codigo', v_motivo) end);

  insert into public.auditoria_log
    (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
  values (v_actor, v_actor_id, v_rol::text, 'evidencia.url_firmada', 'evidencia', e.id,
          e.reporte_id, 'ok',
          case when v_motivo is null then '{}'::jsonb
               else jsonb_build_object('motivo_codigo', v_motivo) end);

  return next;
end;
$$;

comment on function public.registrar_acceso_evidencia(uuid, text) is
  'QTPillo: registra evidencia_accedida en la cadena y en auditoria_log ANTES de que exista '
  'una URL firmada. Original (TTL 60): qtpillo_worker como ia, o administrador con motivo en '
  '(peritaje_judicial, auditoria_custodia, investigacion_fraude). Derivada (TTL 300): autor '
  'solo redactada y miniatura; validador y administrador todas; qtpillo_worker como ia; '
  'qtpillo_api como integracion sin actor_id. El mapa forense nunca llega al autor. Un actor '
  'identificado que repite el acceso a la misma evidencia con el mismo motivo en menos de 60 s '
  'recibe lo mismo sin escribir; un actor sin actor_id registra cada llamada.';

revoke all on function public.registrar_acceso_evidencia(uuid, text)
  from public, anon, authenticated, service_role, qtpillo_simulador;
grant execute on function public.registrar_acceso_evidencia(uuid, text)
  to authenticated, qtpillo_worker, qtpillo_api;

-- -----------------------------------------------------------------------------
-- 4. verificar_expediente — las consultas sin expediente se agregan por minuto
-- -----------------------------------------------------------------------------
create table if not exists public.auditoria_rechazos_agregados (
  ventana    timestamptz not null,
  accion     text        not null,
  resultado  public.resultado_auditoria not null,
  total      integer     not null default 1,
  ultimo_en  timestamptz not null default now(),
  constraint auditoria_rechazos_agregados_pkey primary key (ventana, accion, resultado),
  constraint auditoria_rechazos_accion_formato check (accion ~ '^[a-z_.]{3,60}$'),
  constraint auditoria_rechazos_total          check (total >= 1)
);

comment on table public.auditoria_rechazos_agregados is
  'QTPillo: contador por minuto UTC (ventana), acción y resultado de las consultas públicas '
  'rechazadas o sin resultado (verify.publico denegado). Una consulta sin expediente suma 1 al '
  'minuto en lugar de escribir una fila de auditoria_log: el volumen no depende de cuántas '
  'veces se consulte el endpoint público. Sin datos de la '
  'consulta ni del consultante. Sin políticas ni grants de cliente; '
  'purgar_rechazos_agregados() borra lo que supera 90 días.';

alter table public.auditoria_rechazos_agregados enable row level security;
revoke all on public.auditoria_rechazos_agregados
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;

create or replace function public.verificar_expediente(p_numero_expediente text)
returns jsonb
language plpgsql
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

  -- No se distingue «no existe» de «sin permiso»: el endpoint no puede ser un oráculo
  -- de enumeración de expedientes. La consulta sin resultado suma en el contador del
  -- minuto; no deja una fila por llamada.
  if r.id is null then
    insert into public.auditoria_rechazos_agregados as a (ventana, accion, resultado, total, ultimo_en)
    values (date_trunc('minute', now(), 'UTC'), 'verify.publico', 'denegado', 1, now())
    on conflict (ventana, accion, resultado)
    do update set total = a.total + 1, ultimo_en = excluded.ultimo_en;
    return null;
  end if;

  insert into public.auditoria_log (actor_tipo, accion, objeto_tipo, objeto_id, reporte_id, resultado)
  values ('anonimo', 'verify.publico', 'reporte', r.id, r.id, 'ok');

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
    -- Minimización deliberada: recibido_en al MINUTO (UTC, con Z) y decision_final_en a
    -- la FECHA de Bogotá, para que la salida pública no permita correlacionar a la
    -- persona por la hora exacta.
    'recibido_en',       to_char(r.recibido_en at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"'),
    'decision_final_en', to_char(r.decision_final_en at time zone 'America/Bogota', 'YYYY-MM-DD'),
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
  'alias y el payload de los eventos. decision_final_en es la fecha en America/Bogota; '
  'recibido_en y las horas de la cadena van en UTC al minuto con sufijo Z. Un expediente '
  'PURGADO sigue verificándose: los sha256 permanecen y cadena.integra debe seguir siendo true. '
  'La consulta exitosa deja una fila verify.publico ok en auditoria_log; la que no encuentra '
  'expediente suma en auditoria_rechazos_agregados.';

revoke execute on function public.verificar_expediente(text)
  from public, service_role, qtpillo_worker, qtpillo_simulador;
grant  execute on function public.verificar_expediente(text) to anon, authenticated, qtpillo_api;

create or replace function public.purgar_rechazos_agregados()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  delete from public.auditoria_rechazos_agregados a
   where a.ventana < now() - interval '90 days';
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

comment on function public.purgar_rechazos_agregados() is
  'QTPillo: borra los contadores de auditoria_rechazos_agregados de más de 90 días. Solo '
  'pg_cron (job auditoria_rechazos_purgar).';

-- -----------------------------------------------------------------------------
-- 5. Storage: cuota de subida de originales y purga horaria de huérfanos
-- -----------------------------------------------------------------------------
-- Un objeto de Storage es vigente si no está archivado ni es una marca de borrado. Las dos
-- columnas existen en las versiones de Storage con versionado; se leen desde la fila en
-- jsonb para que la comprobación valga también donde no existen (null = vigente).
create or replace function public.storage_objeto_vigente(p_objeto jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (p_objeto ->> 'archived_at') is null
     and coalesce((p_objeto ->> 'is_delete_marker')::boolean, false) = false;
$$;

comment on function public.storage_objeto_vigente(jsonb) is
  'QTPillo: true si la fila de storage.objects (en jsonb) no tiene archived_at ni '
  'is_delete_marker = true; las columnas ausentes cuentan como vigentes.';

revoke all on function public.storage_objeto_vigente(jsonb)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;

-- Cuenta por prefijo de nombre con comparación en collation "C": el intervalo
-- [<uid>/, <uid>0) es exactamente la carpeta del usuario ('0' sigue a '/' en ASCII) y lo
-- sirve el índice (bucket_id, name COLLATE "C") de storage.objects. El conteo se corta en
-- la cuota: nunca recorre más objetos de los que decide.
create or replace function public.storage_cuota_originales_disponible()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_ingesta jsonb;
  v_captura jsonb;
  v_ventana integer;
  v_max     integer;
  v_n       integer;
begin
  if v_uid is null then
    return false;
  end if;

  select c.valor into v_ingesta
    from public.configuraciones c
   where c.clave = 'limites_ingesta' and c.vigente_hasta is null
   order by c.version desc
   limit 1;
  select c.valor into v_captura
    from public.configuraciones c
   where c.clave = 'limites_captura' and c.vigente_hasta is null
   order by c.version desc
   limit 1;

  v_ventana := coalesce((v_ingesta ->> 'ventana_minutos')::integer, 60);
  v_max     := coalesce((v_ingesta ->> 'max_por_autor')::integer, 10)
             * coalesce((v_captura ->> 'max_fotos')::integer, 3);

  select count(*) into v_n
    from (select 1
            from storage.objects o
           where o.bucket_id = 'evidencias-originales'
             and o.name collate "C" >= (v_uid::text || '/')
             and o.name collate "C" <  (v_uid::text || '0')
             and o.created_at >= now() - make_interval(mins => v_ventana)
             and public.storage_objeto_vigente(to_jsonb(o))
           limit v_max) s;

  return v_n < v_max;
end;
$$;

comment on function public.storage_cuota_originales_disponible() is
  'QTPillo: true si la sesión puede subir otro original: los objetos de su carpeta <uid>/ en '
  'evidencias-originales creados en la ventana de limites_ingesta son menos que '
  'max_por_autor × max_fotos (limites_ingesta × limites_captura; 30 por 60 minutos sin '
  'configuración). La usa la política originales_insert_propia_carpeta. Sin sesión, false.';

revoke all on function public.storage_cuota_originales_disponible()
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
grant execute on function public.storage_cuota_originales_disponible() to authenticated;

-- Carpeta propia, dos niveles (<uid>/<reporte_id>/), nombre de original
-- (<uuid>.<ext>, el mismo que generan la PWA y la API y que exige crear_reporte) y cuota:
-- una sesión solo sube objetos que pueden llegar a ser evidencias, y no más deprisa de lo
-- que puede crear reportes.
drop policy if exists originales_insert_propia_carpeta on storage.objects;
create policy originales_insert_propia_carpeta on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'evidencias-originales'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and array_length(storage.foldername(name), 1) = 2
    and name ~ ('^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/'
                || '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/'
                || '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
                || '[.](jpg|jpeg|png|webp|heic)$')
    and (select public.storage_cuota_originales_disponible())
  );

-- Huérfanos: originales sin fila en evidencias (un crear_reporte() que no llegó a
-- completarse después de subir el binario). Se borran a los 8 días: la API entrega un recibo
-- de subida que vale 7 días (VIGENCIA_RECIBO) y una cola offline con recibo vigente crea el
-- reporte sin volver a subir; el día de margen cubre el reloj del cliente y el reintento.
-- Cada solicitud de borrado queda en storage_purgas_huerfanos; un objeto ya solicitado no
-- se vuelve a pedir en 24 h, de modo que uno que la Storage API no borra no ocupa el lote
-- de las corridas siguientes.
create table if not exists public.storage_purgas_huerfanos (
  bucket_id     text        not null,
  nombre        text        not null,
  solicitado_en timestamptz not null default now(),
  intentos      integer     not null default 1,
  request_id    bigint,
  constraint storage_purgas_huerfanos_pkey primary key (bucket_id, nombre),
  constraint storage_purgas_huerfanos_intentos check (intentos >= 1)
);

comment on table public.storage_purgas_huerfanos is
  'QTPillo: última solicitud de borrado de cada original huérfano (bucket, nombre, hora, '
  'intentos y request_id de pg_net). Evita repetir en 24 h la solicitud de un objeto que la '
  'Storage API no borró. nombre empieza por el uid del autor, un identificador seudónimo: '
  'la fila no lleva otro dato de la persona y purgar_huerfanos_storage() la borra a los 30 '
  'días. Sin políticas ni grants de cliente.';

alter table public.storage_purgas_huerfanos enable row level security;
revoke all on public.storage_purgas_huerfanos
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;

-- Codifica un segmento de ruta para una URL: deja [A-Za-z0-9._~-] y escribe el resto en
-- %XX sobre sus bytes UTF-8.
create or replace function public.url_codificar_segmento(p text)
returns text
language sql
stable
strict
set search_path = ''
as $$
  select coalesce(string_agg(
           case when b.ch ~ '^[A-Za-z0-9._~-]$' then b.ch
                else (select string_agg('%' || upper(lpad(to_hex(get_byte(convert_to(b.ch, 'UTF8'), i)), 2, '0')), ''
                                        order by i)
                        from generate_series(0, octet_length(convert_to(b.ch, 'UTF8')) - 1) i)
           end, '' order by b.pos), '')
    from regexp_split_to_table(p, '') with ordinality as b(ch, pos);
$$;

comment on function public.url_codificar_segmento(text) is
  'QTPillo: codificación por porcentaje de un segmento de ruta (RFC 3986, caracteres no '
  'reservados sin codificar). La usa purgar_huerfanos_storage() para armar la URL de borrado.';

revoke all on function public.url_codificar_segmento(text)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;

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
    select o.name
      from storage.objects o
     where o.bucket_id = 'evidencias-originales'
       and o.created_at < now() - interval '8 days'
       and public.storage_objeto_vigente(to_jsonb(o))
       and not exists (select 1 from public.evidencias e where e.ruta_storage = o.name)
       and not exists (select 1 from public.storage_purgas_huerfanos p
                        where p.bucket_id = o.bucket_id and p.nombre = o.name
                          and p.solicitado_en > now() - interval '24 hours')
     order by o.created_at
     limit p_lote
  loop
    -- Cada segmento de la ruta va codificado; un objeto que falla al pedirse no detiene a
    -- los demás.
    begin
      select string_agg(public.url_codificar_segmento(seg), '/' order by pos)
        into v_ruta
        from regexp_split_to_table(r.name, '/') with ordinality as t(seg, pos);

      select net.http_delete(
               url     := v_url || '/storage/v1/object/evidencias-originales/' || v_ruta,
               headers := jsonb_build_object('Authorization', 'Bearer ' || v_key))
        into v_req;

      insert into public.storage_purgas_huerfanos as p (bucket_id, nombre, solicitado_en, intentos, request_id)
      values ('evidencias-originales', r.name, now(), 1, v_req)
      on conflict (bucket_id, nombre)
      do update set solicitado_en = excluded.solicitado_en,
                    intentos      = p.intentos + 1,
                    request_id    = excluded.request_id;
      v_n := v_n + 1;
    exception when others then
      raise warning 'purgar_huerfanos_storage: no se pudo pedir el borrado de %: %', r.name, sqlerrm;
    end;
  end loop;

  delete from public.storage_purgas_huerfanos p
   where p.solicitado_en < now() - interval '30 days';

  return v_n;
end;
$$;

comment on function public.purgar_huerfanos_storage(integer) is
  'QTPillo: pide a la Storage API el borrado de hasta p_lote originales vigentes de más de 8 '
  'días sin fila en evidencias (por antigüedad), con la ruta codificada por segmento, y '
  'registra cada solicitud en storage_purgas_huerfanos; no repite un objeto en 24 h ni se '
  'detiene si una solicitud falla. Solo pg_cron (job storage_huerfanos_purgar, cada hora) y '
  'ejecutar_retencion().';

-- -----------------------------------------------------------------------------
-- 6. senales_catalogo — una señal publicada no cambia su semántica
-- -----------------------------------------------------------------------------
create or replace function antifraude.senal_referenciada_por_perfil_publicado(p_clave text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from antifraude.perfiles_ejecucion p
      join public.configuraciones cw on cw.id = p.configuracion_pesos_id
      join public.configuraciones cu on cu.id = p.configuracion_umbrales_id
     where p.estado in ('vigente', 'retirado')
       and (
         exists (
           select 1
             from jsonb_each(case when jsonb_typeof(cw.valor -> 'familias') = 'object'
                                  then cw.valor -> 'familias' else '{}'::jsonb end) f
            where jsonb_typeof(f.value -> 'senales') = 'object'
              and (f.value -> 'senales') ? p_clave)
         or (jsonb_typeof(cu.valor -> 'senales') = 'object'
             and (cu.valor -> 'senales') ? p_clave)));
$$;

comment on function antifraude.senal_referenciada_por_perfil_publicado(text) is
  'QTPillo: true si algún perfil vigente o retirado declara la señal en sus pesos '
  '(familias.*.senales) o en sus umbrales (senales). Lo usa la guarda de senales_catalogo.';

revoke all on function antifraude.senal_referenciada_por_perfil_publicado(text)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;

create or replace function antifraude.senales_catalogo_publicada_inmutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.clave, new.politica, new.normalizacion, new.tipo_valor, new.direccion, new.params_default)
     is distinct from
     (old.clave, old.politica, old.normalizacion, old.tipo_valor, old.direccion, old.params_default)
     and antifraude.senal_referenciada_por_perfil_publicado(old.clave) then
    raise exception using
      errcode = 'P0001',
      message = 'senal_publicada_inmutable: la senal ' || old.clave || ' la usa un perfil '
                'vigente o retirado; clave, politica, normalizacion, tipo_valor, direccion y '
                'params_default no cambian (se publica un perfil nuevo)';
  end if;
  return new;
end;
$$;

comment on function antifraude.senales_catalogo_publicada_inmutable() is
  'QTPillo: rechaza (senal_publicada_inmutable, P0001) el cambio de clave, politica, '
  'normalizacion, tipo_valor, direccion o params_default de una señal que usa un perfil '
  'vigente o retirado: politica_senal_perfil() y el score card la leen en vivo y un perfil '
  'publicado no cambia de comportamiento.';

revoke all on function antifraude.senales_catalogo_publicada_inmutable()
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;

drop trigger if exists trg_senales_catalogo_publicada_inmutable on antifraude.senales_catalogo;
create trigger trg_senales_catalogo_publicada_inmutable
  before update on antifraude.senales_catalogo
  for each row execute function antifraude.senales_catalogo_publicada_inmutable();

-- -----------------------------------------------------------------------------
-- 7. Catálogos de administración: toda escritura deja rastro; piso legal de retención
-- -----------------------------------------------------------------------------
-- Los argumentos del trigger son las columnas de la clave natural de cada tabla.
create or replace function public.auditar_escritura_administracion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_antes   jsonb;
  v_despues jsonb;
  v_fila    jsonb;
  v_clave   jsonb := '{}'::jsonb;
  v_columna text;
  v_uid     uuid := (select auth.uid());
  v_rol     text;
  v_actor   public.actor_tipo;
  v_objeto  uuid;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    v_antes := to_jsonb(old);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    v_despues := to_jsonb(new);
  end if;
  -- Un UPDATE sin cambios (una migración de datos reaplicada) no es una escritura.
  if tg_op = 'UPDATE' and (v_antes - 'actualizado_en') = (v_despues - 'actualizado_en') then
    return null;
  end if;

  v_fila := coalesce(v_despues, v_antes);
  foreach v_columna in array tg_argv loop
    v_clave := v_clave || jsonb_build_object(v_columna, v_fila -> v_columna);
  end loop;

  if (v_fila ->> 'id') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_objeto := (v_fila ->> 'id')::uuid;
  end if;

  if v_uid is null then
    v_actor := 'sistema';
  else
    v_rol := public.app_rol()::text;
    v_actor := case v_rol
                 when 'administrador' then 'administrador'::public.actor_tipo
                 when 'validador'     then 'validador'::public.actor_tipo
                 else 'ciudadano'::public.actor_tipo
               end;
  end if;

  insert into public.auditoria_log
    (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, resultado, detalle)
  values (
    v_actor, v_uid, v_rol,
    tg_table_name || '.' || case tg_op when 'INSERT' then 'creada'
                                       when 'UPDATE' then 'cambiada'
                                       else 'borrada' end,
    tg_table_name, v_objeto, 'ok',
    jsonb_build_object(
      'tabla',        tg_table_schema || '.' || tg_table_name,
      'clave',        v_clave,
      'hash_antes',   case when v_antes is null then null
                           else encode(extensions.digest(v_antes::text, 'sha256'), 'hex') end,
      'hash_despues', case when v_despues is null then null
                           else encode(extensions.digest(v_despues::text, 'sha256'), 'hex') end));
  return null;
end;
$$;

comment on function public.auditar_escritura_administracion() is
  'QTPillo: AFTER INSERT/UPDATE/DELETE de los catálogos de administración. Escribe en '
  'auditoria_log <tabla>.creada|cambiada|borrada con actor y rol de la sesión (sistema sin '
  'sesión), objeto_id si la fila tiene id uuid y detalle {tabla, clave natural (argumentos '
  'del trigger), hash_antes, hash_despues} con el sha256 de la fila en jsonb. Sin el '
  'contenido: los catálogos no llevan datos personales y el hash prueba qué cambió.';

revoke all on function public.auditar_escritura_administracion()
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;

do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('public',     'politicas_retencion',  array['clave']),
      ('public',     'reglas_pico_placa',    array['ciudad_id', 'tipo_vehiculo', 'dia_semana', 'vigente_desde']),
      ('public',     'dias_no_habiles',      array['fecha', 'ciudad_id']),
      ('public',     'parametros_anuales',   array['anio']),
      ('public',     'valores_comparendo',   array['codigo_infraccion', 'anio']),
      ('public',     'ciudades',             array['codigo_dane']),
      ('public',     'modelos_ia',           array['clave']),
      ('public',     'avisos_legales',       array['version']),
      ('public',     'hechos_catalogo',      array['clave', 'version']),
      ('antifraude', 'calibraciones',        array['clave']),
      ('antifraude', 'calibracion_senales',  array['calibracion_id', 'clave']),
      ('antifraude', 'senales_catalogo',     array['clave'])
    ) as v(esquema, tabla, claves)
  loop
    execute format('drop trigger if exists trg_zz_auditoria_administracion on %I.%I',
                   t.esquema, t.tabla);
    execute format(
      'create trigger trg_zz_auditoria_administracion after insert or update or delete on %I.%I '
      'for each row execute function public.auditar_escritura_administracion(%s)',
      t.esquema, t.tabla,
      (select string_agg(quote_literal(c), ', ') from unnest(t.claves) c));
  end loop;
end
$$;

-- Piso legal: ninguna política de retención baja de 30 días (pii_perfil y
-- reporte_descartado, las más cortas, valen 30).
alter table public.politicas_retencion drop constraint if exists politicas_retencion_dias_minimo;
alter table public.politicas_retencion add constraint politicas_retencion_dias_minimo
  check (dias >= 30);

-- -----------------------------------------------------------------------------
-- 8. perfiles: authenticated actualiza solo alias y rol
-- -----------------------------------------------------------------------------
revoke update on public.perfiles from authenticated;
grant update (alias, rol) on public.perfiles to authenticated;

-- -----------------------------------------------------------------------------
-- 9. crear_reporte — todo lo rechazable se valida antes de tomar número
-- -----------------------------------------------------------------------------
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
  p_reporte_externo_id     text         default null,
  p_metadatos_captura      jsonb        default null)
returns table (reporte_id uuid, estado public.estado_reporte, recibido_en timestamptz,
               numero_expediente text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := (select auth.uid());
  v_prefijo   text;
  v_via       text;
  ev          jsonb;
  v_n         integer;
  v_ev_id     uuid;
  v_reporte   public.reportes%rowtype;
  v_ruta      text;
  v_rutas     text[] := array[]::text[];
  v_orden     text;
  v_ordenes   text[] := array[]::text[];
  v_tamano    text;
  v_dim       text;
  v_lat       double precision;
  v_lon       double precision;
  v_tap_x     numeric;
  v_tap_y     numeric;
  v_obj       record;
begin
  if v_uid is null then
    raise exception 'sesion_requerida: crear_reporte exige una sesion de Supabase Auth';
  end if;

  -- 1) Entre 1 y 3 evidencias originales bien formadas, bajo <uid>/<p_reporte_id>/, con
  --    los mismos límites que los CHECK de evidencias. Nada se inserta antes de esto: el
  --    trigger de reportes toma número de la secuencia y un rechazo posterior lo gastaría.
  if p_evidencias is null or jsonb_typeof(p_evidencias) <> 'array' then
    raise exception 'evidencias_invalidas: p_evidencias debe ser un arreglo';
  end if;
  v_n := jsonb_array_length(p_evidencias);
  if v_n < 1 or v_n > 3 then
    raise exception 'evidencias_invalidas: se esperan entre 1 y 3 evidencias, llegaron %', v_n;
  end if;

  v_prefijo := v_uid::text || '/' || p_reporte_id::text || '/';
  for ev in select value from jsonb_array_elements(p_evidencias) loop
    if jsonb_typeof(ev) <> 'object' then
      raise exception 'evidencias_invalidas: cada evidencia es un objeto';
    end if;

    v_ruta := ev ->> 'ruta_storage';
    if v_ruta is null or left(v_ruta, length(v_prefijo)) <> v_prefijo then
      raise exception 'ruta_storage_invalida: % no cuelga de %', v_ruta, v_prefijo;
    end if;
    if v_ruta !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|jpeg|png|webp|heic)$' then
      raise exception 'ruta_storage_invalida: % no es el nombre de un original', v_ruta;
    end if;
    if v_ruta = any (v_rutas) then
      raise exception 'evidencias_invalidas: la ruta % se repite', v_ruta;
    end if;
    v_rutas := v_rutas || v_ruta;

    v_orden := coalesce(ev ->> 'orden', '1');
    if v_orden !~ '^[1-3]$' then
      raise exception 'evidencias_invalidas: orden % fuera de 1..3', v_orden;
    end if;
    if v_orden = any (v_ordenes) then
      raise exception 'evidencias_invalidas: el orden % se repite', v_orden;
    end if;
    v_ordenes := v_ordenes || v_orden;

    if coalesce(ev ->> 'mime', '') not in ('image/jpeg', 'image/png', 'image/webp', 'image/heic') then
      raise exception 'evidencias_invalidas: mime % no admitido', ev ->> 'mime';
    end if;

    v_tamano := ev ->> 'tamano_bytes';
    if v_tamano is null or v_tamano !~ '^[0-9]{1,9}$'
       or v_tamano::integer < 1 or v_tamano::integer > 1572864 then
      raise exception 'evidencias_invalidas: tamano_bytes % fuera de 1..1572864', v_tamano;
    end if;

    foreach v_dim in array array[ev ->> 'ancho_px', ev ->> 'alto_px'] loop
      if v_dim is not null and (v_dim !~ '^[0-9]{1,5}$' or v_dim::integer > 4096) then
        raise exception 'evidencias_invalidas: dimension % fuera de 0..4096', v_dim;
      end if;
    end loop;

    if coalesce(ev ->> 'sha256_servidor', '') !~ '^[0-9a-f]{64}$' then
      raise exception 'evidencias_invalidas: sha256_servidor no es un sha256 hexadecimal';
    end if;
    if ev ->> 'hash_cliente' is not null and ev ->> 'hash_cliente' !~ '^[0-9a-f]{64}$' then
      raise exception 'evidencias_invalidas: hash_cliente no es un sha256 hexadecimal';
    end if;
  end loop;

  -- 2) Ubicación, precisión, hora de captura y tap: valores finitos y en rango. PostGIS
  --    ajustaría en silencio una coordenada fuera de rango; aquí se rechaza.
  if p_ubicacion is null or jsonb_typeof(p_ubicacion) <> 'object' then
    raise exception using errcode = '22023',
      message = 'ubicacion_invalida: se espera {lat, lon}';
  end if;
  begin
    v_lat := (p_ubicacion ->> 'lat')::double precision;
    v_lon := (p_ubicacion ->> 'lon')::double precision;
  exception when invalid_text_representation or numeric_value_out_of_range then
    raise exception using errcode = '22023',
      message = 'ubicacion_invalida: lat y lon deben ser numeros';
  end;
  if v_lat is null or v_lon is null
     or v_lat = 'NaN'::double precision or v_lon = 'NaN'::double precision
     or v_lat < -90 or v_lat > 90 or v_lon < -180 or v_lon > 180 then
    raise exception using errcode = '22023',
      message = 'ubicacion_invalida: lat en [-90, 90] y lon en [-180, 180], finitas';
  end if;

  -- El límite de ingesta_reporte.v1 (la PWA envía la precisión que da el navegador).
  if p_precision_gps_m is not null
     and (p_precision_gps_m = 'NaN'::numeric or p_precision_gps_m < 0
          or p_precision_gps_m > 999999.9) then
    raise exception using errcode = '22023',
      message = 'precision_gps_invalida: precision_gps_m en [0, 999999.9] metros, finita';
  end if;

  -- La hora del dispositivo es informativa: su desfase no se rechaza (una foto de galería
  -- puede tener semanas). Solo se rechazan valores imposibles.
  if p_capturado_en is not null
     and (p_capturado_en < '2000-01-01 00:00:00+00'::timestamptz
          or p_capturado_en > now() + interval '1 year') then
    raise exception using errcode = '22023',
      message = 'capturado_en_invalido: anterior a 2000-01-01 o mas de un ano en el futuro';
  end if;

  if p_tap is not null then
    begin
      v_tap_x := (p_tap ->> 'x')::numeric;
      v_tap_y := (p_tap ->> 'y')::numeric;
    exception when invalid_text_representation or numeric_value_out_of_range then
      raise exception using errcode = '22023', message = 'tap_invalido: x e y deben ser numeros';
    end;
    if (v_tap_x is not null and (v_tap_x = 'NaN'::numeric or v_tap_x < 0 or v_tap_x > 1))
       or (v_tap_y is not null and (v_tap_y = 'NaN'::numeric or v_tap_y < 0 or v_tap_y > 1)) then
      raise exception using errcode = '22023', message = 'tap_invalido: x e y en [0, 1]';
    end if;
  end if;

  -- 3) Texto y formatos que los CHECK de reportes rechazarían.
  if p_descripcion is not null and length(p_descripcion) > 500 then
    raise exception using errcode = '22023', message = 'descripcion_invalida: hasta 500 caracteres';
  end if;
  if p_cliente_version is not null and length(p_cliente_version) > 40 then
    raise exception using errcode = '22023', message = 'cliente_version_invalida: hasta 40 caracteres';
  end if;
  if p_fingerprint_dispositivo is not null and p_fingerprint_dispositivo !~ '^[0-9a-f]{16,64}$' then
    raise exception using errcode = '22023',
      message = 'fingerprint_invalido: de 16 a 64 caracteres hexadecimales';
  end if;
  if p_reporte_externo_id is not null
     and (length(p_reporte_externo_id) < 1 or length(p_reporte_externo_id) > 80) then
    raise exception using errcode = '22023', message = 'reporte_externo_invalido: de 1 a 80 caracteres';
  end if;

  -- 4) Los metadatos de captura, si vienen, describen la misma vía que el origen declarado.
  if p_metadatos_captura is not null then
    v_via := p_metadatos_captura ->> 'via';
    -- Sin vía no hay correspondencia que comprobar: se rechaza igual que una vía distinta.
    if v_via is null
       or not ((v_via = 'camara'  and p_origen_captura = 'live')
            or (v_via = 'galeria' and p_origen_captura = 'galeria')) then
      raise exception 'metadatos_incoherentes: via % no corresponde a origen_captura %',
        coalesce(v_via, 'ausente'), p_origen_captura;
    end if;
  end if;

  -- 5) Un reporte o una ruta ya registrados son un duplicado (23505, como la clave única),
  --    detectado antes de tomar número.
  if exists (select 1 from public.reportes r where r.id = p_reporte_id)
     or exists (select 1 from public.evidencias e where e.ruta_storage = any (v_rutas)) then
    raise exception using errcode = '23505',
      message = 'reporte_ya_recibido: el reporte o una de sus evidencias ya existe';
  end if;

  -- 6) Cada original está en Storage, vigente (no archivado ni marca de borrado) y con el
  --    tamaño declarado. El dueño del objeto es la sesión, o ninguno cuando lo subió un
  --    proceso con service_role; la carpeta <uid>/ solo la escriben la sesión dueña
  --    (originales_insert_propia_carpeta) y service_role.
  for ev in select value from jsonb_array_elements(p_evidencias) loop
    select o.metadata,
           coalesce(to_jsonb(o) ->> 'owner_id', o.owner::text) as dueno
      into v_obj
      from storage.objects o
     where o.bucket_id = 'evidencias-originales'
       and o.name = ev ->> 'ruta_storage'
       and public.storage_objeto_vigente(to_jsonb(o))
     order by o.created_at desc
     limit 1;
    if not found then
      raise exception 'evidencia_no_subida: % no esta en Storage', ev ->> 'ruta_storage';
    end if;
    if (v_obj.dueno is not null and v_obj.dueno <> v_uid::text)
       or coalesce(v_obj.metadata ->> 'size', '') !~ '^[0-9]{1,12}$' then
      raise exception 'evidencia_no_subida: % no esta en Storage', ev ->> 'ruta_storage';
    end if;
    if (v_obj.metadata ->> 'size')::bigint <> (ev ->> 'tamano_bytes')::bigint then
      raise exception 'evidencias_invalidas: el tamano declarado de % no coincide con el objeto subido',
        ev ->> 'ruta_storage';
    end if;
  end loop;

  -- 7) El reporte, con la procedencia declarada de la captura. El número de expediente
  --    lo fija trg_reportes_zz_numero_expediente.
  insert into public.reportes (
    id, ubicacion, precision_gps_m, capturado_en, tap_x, tap_y,
    tipo_vehiculo_declarado, descripcion_ciudadano, aviso_legal_id,
    consentimiento_hash, cliente_version,
    origen_captura, fingerprint_dispositivo, reporte_externo_id, metadatos_captura)
  values (
    p_reporte_id,
    extensions.st_setsrid(extensions.st_makepoint(v_lon, v_lat), 4326)::extensions.geography,
    p_precision_gps_m,
    p_capturado_en,
    v_tap_x,
    v_tap_y,
    p_tipo_vehiculo,
    p_descripcion,
    p_aviso_legal_id,
    p_consentimiento_hash,
    p_cliente_version,
    p_origen_captura,
    p_fingerprint_dispositivo,
    p_reporte_externo_id,
    p_metadatos_captura)
  returning * into v_reporte;

  -- 8) Las 1..3 evidencias originales.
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

  -- 9) El análisis v1. La corrida ES el mensaje de la cola: nace pendiente en ESTA
  --    transacción, y el trigger encolar_analisis le fija el perfil de ejecución
  --    vigente y emite analisis_encolado en la cadena.
  insert into public.analisis (reporte_id, version) values (p_reporte_id, 1);

  reporte_id        := v_reporte.id;
  estado            := v_reporte.estado;
  recibido_en       := v_reporte.recibido_en;
  numero_expediente := v_reporte.numero_expediente;
  return next;
end;
$$;

comment on function public.crear_reporte(uuid, jsonb, numeric, timestamptz, jsonb,
  public.tipo_vehiculo, text, uuid, text, text, jsonb, public.origen_captura, text, text,
  jsonb) is
  'QTPillo: ingesta write-first. Todo ocurre en una sola transacción: reporte con su número '
  'de expediente, evidencias, eventos de custodia (reporte_creado, expediente_asignado, '
  'evidencia_recibida, analisis_encolado) y la corrida v1 pendiente. Antes de insertar valida '
  'evidencias (evidencias_invalidas, ruta_storage_invalida), ubicación, precisión, hora de '
  'captura, tap y formatos (22023: ubicacion_invalida, precision_gps_invalida, '
  'capturado_en_invalido (solo valores imposibles), tap_invalido, descripcion_invalida, cliente_version_invalida, '
  'fingerprint_invalido, reporte_externo_invalido), duplicados (23505) y que cada original esté '
  'en Storage con su tamaño (evidencia_no_subida): un rechazo no gasta número de expediente. '
  'p_origen_captura, p_fingerprint_dispositivo, p_reporte_externo_id y p_metadatos_captura '
  '(metadatos_captura.v1; su vía debe corresponder a p_origen_captura) son las ENTRADAS '
  'declaradas por el cliente que el motor anti-fraude lee. Devuelve reporte_id, estado, '
  'recibido_en y numero_expediente. SECURITY DEFINER: es la única puerta de ingesta de una '
  'sesión de Auth, que no tiene INSERT sobre reportes, evidencias ni analisis.';

revoke execute on function public.crear_reporte(uuid, jsonb, numeric, timestamptz, jsonb,
  public.tipo_vehiculo, text, uuid, text, text, jsonb, public.origen_captura, text, text,
  jsonb) from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
grant execute on function public.crear_reporte(uuid, jsonb, numeric, timestamptz, jsonb,
  public.tipo_vehiculo, text, uuid, text, text, jsonb, public.origen_captura, text, text,
  jsonb) to authenticated;

-- -----------------------------------------------------------------------------
-- 10. Número de expediente sin truncar
-- -----------------------------------------------------------------------------
create or replace function public.asignar_numero_expediente()
returns text
language sql
security definer
set search_path = ''
as $$
  select 'QTP-'
      || to_char(now() at time zone 'America/Bogota', 'YYYY')
      || '-'
      || lpad(s.n, greatest(6, length(s.n)), '0')
    from (select nextval('public.numero_expediente_seq')::text as n) s;
$$;

comment on function public.asignar_numero_expediente() is
  'QTPillo: QTP-YYYY-NNNNNN. El año sale de la hora LOCAL de Bogotá, no de UTC. '
  'La secuencia es global y sin reinicio anual: el año es informativo y la unicidad la '
  'garantiza el contador, que se rellena a 6 dígitos como mínimo y nunca se trunca. '
  'La invocan el trigger de creación de reportes (reportes_asignar_numero) y la numeración '
  'de reportes existentes sin número.';

alter table public.reportes drop constraint if exists reportes_expediente_formato;
alter table public.reportes add constraint reportes_expediente_formato check (
  numero_expediente is null or numero_expediente ~ '^QTP-[0-9]{4}-[0-9]{6,}$');

-- -----------------------------------------------------------------------------
-- 11. verificar_cadena: sin anon
-- -----------------------------------------------------------------------------
revoke execute on function public.verificar_cadena(uuid) from public, anon;

-- -----------------------------------------------------------------------------
-- 12. registrar_evaluacion_corrida: el rol se comprueba antes que los bloques
-- -----------------------------------------------------------------------------
create or replace function public.registrar_evaluacion_corrida(p_corrida jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rol_conexion text := coalesce(nullif(current_setting('role', true), 'none'), session_user);
begin
  -- Misma guarda que registrar_evaluacion_corrida_v1, antes de leer dataset_versiones al
  -- validar el bloque splicing_shadow.
  if v_rol_conexion not in ('qtpillo_worker', 'qtpillo_simulador')
     and not public.app_es_administrador() then
    raise exception using
      errcode = '42501',
      message = 'evaluacion_no_autorizada: registran corridas el worker, el simulador y la administracion';
  end if;

  if p_corrida #> '{resultados,splicing_shadow}' is not null then
    perform public.validar_splicing_shadow(p_corrida);
  end if;
  return public.registrar_evaluacion_corrida_ca8(p_corrida);
end;
$$;

revoke all on function public.registrar_evaluacion_corrida(jsonb)
  from public, anon, service_role, qtpillo_api;
grant execute on function public.registrar_evaluacion_corrida(jsonb)
  to authenticated, qtpillo_worker, qtpillo_simulador;

-- -----------------------------------------------------------------------------
-- 13. MCP OAuth y confirmaciones: purga de lo vencido
-- -----------------------------------------------------------------------------
create index if not exists mcp_oauth_codigos_client_idx on public.mcp_oauth_codigos (client_id);
create index if not exists mcp_oauth_grants_client_idx  on public.mcp_oauth_grants (client_id);

-- Margen de un día sobre el vencimiento: lo que se borra ya no autentica ni confirma nada
-- desde hace al menos 24 h. Las confirmaciones aplicadas se conservan.
create or replace function public.purgar_mcp_vencidos()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limite        timestamptz := now() - interval '1 day';
  v_tokens        integer;
  v_grants        integer;
  v_codigos       integer;
  v_clientes      integer;
  v_confirmaciones integer;
begin
  delete from public.mcp_oauth_tokens t
   where t.expira_en < v_limite
      or t.revocado_en < v_limite;
  get diagnostics v_tokens = row_count;

  delete from public.mcp_oauth_grants g
   where g.expira_en < v_limite
      or g.revocado_en < v_limite;
  get diagnostics v_grants = row_count;

  delete from public.mcp_oauth_codigos c
   where c.expira_en < v_limite;
  get diagnostics v_codigos = row_count;

  delete from public.mcp_oauth_clientes cl
   where coalesce(cl.ultima_autz_en, cl.creado_en) < now() - interval '30 days'
     and not exists (select 1 from public.mcp_oauth_grants g where g.client_id = cl.client_id)
     and not exists (select 1 from public.mcp_oauth_codigos c where c.client_id = cl.client_id);
  get diagnostics v_clientes = row_count;

  delete from public.mcp_confirmaciones_decision d
   where d.estado <> 'aplicada'
     and d.expira_en < v_limite;
  get diagnostics v_confirmaciones = row_count;

  return jsonb_build_object(
    'tokens', v_tokens, 'grants', v_grants, 'codigos', v_codigos,
    'clientes', v_clientes, 'confirmaciones', v_confirmaciones);
end;
$$;

comment on function public.purgar_mcp_vencidos() is
  'QTPillo: borra los access tokens, las conexiones y los códigos OAuth del broker MCP '
  'vencidos o revocados hace más de un día, los clientes OAuth sin conexiones ni códigos e '
  'inactivos 30 días, y las confirmaciones de decisión no aplicadas vencidas hace más de un '
  'día. Solo pg_cron (job mcp_oauth_purgar, cada hora).';

-- -----------------------------------------------------------------------------
-- 14. autenticar_cliente_integracion: ultimo_uso_en con resolución de 5 minutos
-- -----------------------------------------------------------------------------
create or replace function public.autenticar_cliente_integracion(p_api_key text)
returns table (id uuid, nombre text, scopes text[])
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash text;
  v_row  public.clientes_integracion%rowtype;
begin
  v_hash := encode(extensions.digest(convert_to(p_api_key, 'UTF8'), 'sha256'), 'hex');

  select * into v_row
    from public.clientes_integracion c
   where c.api_key_hash = v_hash
     and c.activo
     and (c.expira_en is null or c.expira_en > now());

  if not found then
    return;                       -- clave inválida: devuelve 0 filas, nunca un error hablador
  end if;

  -- Una escritura por cliente cada 5 minutos como máximo, no una por llamada.
  if v_row.ultimo_uso_en is null or v_row.ultimo_uso_en < now() - interval '5 minutes' then
    update public.clientes_integracion c set ultimo_uso_en = now() where c.id = v_row.id;
  end if;

  id := v_row.id; nombre := v_row.nombre; scopes := v_row.scopes;
  return next;
end;
$$;

revoke all on function public.autenticar_cliente_integracion(text)
  from public, anon, authenticated, service_role, qtpillo_worker, qtpillo_simulador;
grant execute on function public.autenticar_cliente_integracion(text) to qtpillo_api;

-- -----------------------------------------------------------------------------
-- 15. conteos_bandeja — los nueve conteos de la bandeja en una consulta
-- -----------------------------------------------------------------------------
-- Mismo universo que la bandeja: la validación ve todos los reportes
-- (reportes_select_backoffice); un estado sin reportes cuenta 0.
create or replace function public.conteos_bandeja()
returns table (estado public.estado_reporte, total bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not coalesce(public.app_es_validador(), false) then
    raise exception using
      errcode = '42501',
      message = 'bandeja_no_autorizada: los conteos de la bandeja son de validacion y administracion';
  end if;

  return query
  select b.estado, coalesce(c.total, 0)::bigint
    from unnest(array['en_revision', 'error_analisis', 'devuelto', 'en_analisis', 'recibido',
                      'aprobado', 'rechazado', 'duplicado', 'descartado']::public.estado_reporte[])
           with ordinality as b(estado, orden)
    left join (select r.estado, count(*) as total
                 from public.reportes r
                group by r.estado) c on c.estado = b.estado
   order by b.orden;
end;
$$;

comment on function public.conteos_bandeja() is
  'QTPillo: una fila por estado de la bandeja del backoffice (en_revision, error_analisis, '
  'devuelto, en_analisis, recibido, aprobado, rechazado, duplicado, descartado, en ese orden) '
  'con el total de reportes en ese estado; 0 si no hay. Solo validación y administración '
  '(bandeja_no_autorizada, 42501).';

revoke all on function public.conteos_bandeja()
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
grant execute on function public.conteos_bandeja() to authenticated;

-- -----------------------------------------------------------------------------
-- 16. Funciones de jobs: solo pg_cron
-- -----------------------------------------------------------------------------
revoke all on function public.purgar_rechazos_agregados()
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.purgar_huerfanos_storage(integer)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.purgar_mcp_vencidos()
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;

-- -----------------------------------------------------------------------------
-- 17. Jobs (corren como postgres; horario de pg_cron en UTC)
-- -----------------------------------------------------------------------------
do $$
declare
  j record;
begin
  for j in
    select * from (values
      ('storage_huerfanos_purgar',   '35 * * * *', 'select public.purgar_huerfanos_storage();'),
      ('mcp_oauth_purgar',           '23 * * * *', 'select public.purgar_mcp_vencidos();'),
      ('auditoria_rechazos_purgar',  '55 3 * * *', 'select public.purgar_rechazos_agregados();')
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

commit;
