-- =============================================================================
-- QTPillo · lote 119 · aviso 2026-10-v4 y exclusión de las fotos del entrenamiento
-- Fuente: docs/arquitectura/modelo-datos.md (§5.1 avisos_legales, §5.4 reportes, §7.2
--         crear_reporte) · docs/arquitectura/decisiones.md (DA-68 aviso versionado con huella y
--         reconsentimiento, DA-86 dataset en dos niveles, DA-88 finalidad de entrenamiento con
--         exclusión opcional e irreversible) · packages/contracts/schemas/ingesta_reporte.v1.json
--         (excluir_fotos_entrenamiento) y preferencia_entrenamiento.v1.json · Ley 1581 de 2012
--         (art. 12) y Decreto 1377 de 2013 (art. 15): contenido mínimo del aviso.
-- Depende de: 03 (app_es_anonimo), 04 (avisos_legales, trg_avisos_legales_inmutable), 06
--             (reportes, reportes_antes_insert), 10 (auditoria_log), 96 (crear_reporte con
--             p_metadatos_captura), 110 (aviso 2026-09-v3 vigente)
-- Idempotente: sí (el cierre solo toca avisos vigentes distintos de 2026-10-v4; insert … on
--              conflict (version) do update con los mismos valores; add column if not exists;
--              drop constraint/trigger if exists + create; la firma vieja de crear_reporte se
--              elimina con drop function if exists; revoke y grant repetibles)
-- =============================================================================
-- Qué garantiza:
--   1. 2026-10-v4 es el único aviso vigente; 2026-09-v3 se cierra solo por vigente_hasta.
--      Declara la finalidad de entrenar y mejorar el sistema con las fotos difuminadas, la
--      placa leída, los datos del reporte y las correcciones del personal (con seudónimo y sin
--      original, ubicación exacta, descripción ni contacto), a Cloudflare R2 como encargado
--      que guarda esa copia, el derecho a excluir las fotos al reportar y después, y el retiro
--      de la copia cuando se borra el expediente. Su huella es la del texto revisado; la
--      comprobación final aborta si no coincide. Con v4 vigente, un consentimiento v3 falla en
--      reportes_antes_insert con aviso_legal_no_vigente (reconsentimiento).
--   2. reportes.entrenamiento_fotos_excluidas (default false) solo pasa de false a true; la
--      fecha (entrenamiento_excluido_en) la fija trg_reportes_exclusion_entrenamiento y la vía
--      (captura | mis_reportes) la declara la puerta. Lo inverso, o cambiar fecha o vía, aborta
--      con P0001 exclusion_entrenamiento_irreversible.
--   3. crear_reporte tiene UNA sola firma, la de 16 parámetros con
--      p_excluir_fotos_entrenamiento boolean default false al final; la de 15 se elimina y los
--      grants son los del lote 96 (EXECUTE solo authenticated). Con true el reporte nace
--      excluido por la vía captura.
--   4. excluir_reporte_entrenamiento(p_reporte_id) deja al autor (también su sesión anónima)
--      excluir las fotos después, idempotente y auditado (entrenamiento.exclusion, sin datos
--      personales en el detalle); preferencia_entrenamiento(p_reporte_id) le devuelve
--      preferencia_entrenamiento.v1. A cualquier otro, 42501 exclusion_no_autorizada.
-- =============================================================================
begin;

-- -----------------------------------------------------------------------------
-- 1. Cierre del aviso vigente (solo vigente_hasta)
-- -----------------------------------------------------------------------------
update public.avisos_legales a
   set vigente_hasta = now()
 where a.vigente_hasta is null
   and a.version <> '2026-10-v4';

-- -----------------------------------------------------------------------------
-- 2. Aviso 2026-10-v4
-- -----------------------------------------------------------------------------
insert into public.avisos_legales (version, titulo, contenido_md)
values (
  '2026-10-v4',
  'Autorización de tratamiento de datos personales — QTPillo',
$aviso$Al tocar «Acepto y continúo» autorizas, de forma previa, expresa e informada, el tratamiento de tus datos según la **Ley 1581 de 2012** y aceptas los Términos y condiciones de uso.

### Quién trata tus datos

**Responsable:** Organismo de tránsito del piloto (demostración), Carrera 00 n.º 00-00, Medellín, Antioquia; teléfono +57 604 000 0000; correo datos.personales@qtpillo.example (datos de demostración). **Encargado:** Quipux S.A.S., operador tecnológico.

### Qué datos tratamos

- Fotos tomadas en vivo, con fecha, hora, ubicación y su precisión, y marca y modelo del teléfono.
- Sistema operativo, ajustes de la cámara y el vehículo que marcaste.
- Huella del dispositivo, calculada con datos de tu navegador y tu pantalla.
- Tipo de vehículo y la descripción que escribes, si la das.
- Una sesión anónima o, si vinculas una cuenta, tu correo.
- Dirección IP y datos del navegador, en registros de seguridad.

No pedimos datos sensibles ni de niñas, niños o adolescentes; responder sobre ellos sería opcional.

### Para qué los usamos

Para registrar tu reporte, prevenir abusos, comprobar que la evidencia es auténtica, proponer el código de la infracción y que la autoridad de tránsito decida si inicia un proceso. Para proponer ese código, la inteligencia artificial analiza también la descripción que escribes, tratada siempre como una alegación tuya no verificada. La inteligencia artificial no sanciona y ninguna infracción se aprueba sin revisión de una persona. Si el sistema no logra comprobar las fotos o ya las había recibido, cierra el reporte sin revisión humana; eso no es una acusación. Quien revisa ve ocultos los rostros y las placas de terceros.

También usamos tu reporte para entrenar y mejorar el sistema, por ejemplo la lectura de placas y la propuesta del código: las fotos difuminadas, la placa leída del vehículo reportado, los datos del reporte y las correcciones que hace el personal de la autoridad. Esa copia lleva un seudónimo en lugar de tu identificación y nunca incluye la foto original, tu ubicación exacta, la descripción que escribes ni tus datos de contacto.

### Excluir tus fotos del entrenamiento

Es opcional. Puedes excluir tus fotos al reportar, con la casilla «Excluir mis fotos del entrenamiento», o después, desde Mis reportes. Si las excluyes, retiramos las fotos y la placa de esa copia y solo quedan datos del reporte sin fotos, sin placa y sin texto. La exclusión no se puede deshacer y no cambia el trámite de tu reporte.

### Proveedores y envío fuera de Colombia

Supabase, sobre Amazon Web Services, guarda los datos y las fotos, y Hostinger aloja la aplicación y el análisis, en Estados Unidos, país con nivel adecuado de protección según la Superintendencia de Industria y Comercio (SIC). La inteligencia artificial de Quipux analiza la foto difuminada, la descripción que escribes y, para detectar imágenes generadas artificialmente, la original, sin conservarla. Cloudflare guarda, en su servicio R2, la copia para entrenar y mejorar el sistema. Servicios públicos de clima y mapas reciben la ubicación y la fecha. Si alguno trata datos en otro país, al aceptar autorizas ese envío de forma expresa.

### Cuánto tiempo los guardamos

Borramos las fotos originales 90 días después de la decisión final y, a los 365 días (30 si quedó «No verificable»), la descripción, la placa leída y el motivo de la decisión. Cuando borramos esos datos de un reporte, retiramos también su copia del entrenamiento. Los demás plazos están en la Política.

### Tus derechos

Puedes conocer, actualizar, rectificar y suprimir tus datos, pedir prueba de esta autorización, saber cómo los usamos, revocarla, excluir tus fotos del entrenamiento y acceder gratis a ellos. Escribe al correo del responsable. Después de acudir a nosotros, puedes quejarte ante la SIC.

### Más información

La Política de tratamiento de datos personales y los Términos están en el pie de página. En el Centro de privacidad ves y borras lo que guarda tu teléfono, incluidos los reportes pendientes con sus fotos. Si cambia algo importante, te pediremos tu autorización otra vez.$aviso$)
on conflict (version) do update
  set titulo       = excluded.titulo,
      contenido_md = excluded.contenido_md;

-- -----------------------------------------------------------------------------
-- 3. Exclusión de las fotos del entrenamiento, por reporte e irreversible
-- -----------------------------------------------------------------------------
alter table public.reportes
  add column if not exists entrenamiento_fotos_excluidas boolean not null default false,
  add column if not exists entrenamiento_excluido_en timestamptz,
  add column if not exists entrenamiento_exclusion_via text;

alter table public.reportes drop constraint if exists reportes_entrenamiento_exclusion_via;
alter table public.reportes add constraint reportes_entrenamiento_exclusion_via check (
  entrenamiento_exclusion_via is null or entrenamiento_exclusion_via in ('captura', 'mis_reportes'));
alter table public.reportes drop constraint if exists reportes_entrenamiento_exclusion_coherente;
alter table public.reportes add constraint reportes_entrenamiento_exclusion_coherente check (
  (not entrenamiento_fotos_excluidas and entrenamiento_excluido_en is null and entrenamiento_exclusion_via is null)
  or (entrenamiento_fotos_excluidas and entrenamiento_excluido_en is not null and entrenamiento_exclusion_via is not null));

comment on column public.reportes.entrenamiento_fotos_excluidas is
  'La persona excluyó las fotos de este reporte del entrenamiento (DA-88): al reportar o después '
  'desde Mis reportes. Solo pasa de false a true. Excluido, el caso se exporta en nivel reducido: '
  'sin fotos, placa ni texto.';
comment on column public.reportes.entrenamiento_excluido_en is
  'Cuándo se excluyeron las fotos; lo fija trg_reportes_exclusion_entrenamiento.';
comment on column public.reportes.entrenamiento_exclusion_via is
  'Por dónde se excluyeron: captura (casilla al reportar) o mis_reportes (después).';

-- La fecha es un hecho de la base; la vía la declara la puerta que excluye. Lo inverso, o
-- cambiar la fecha o la vía de una exclusión, aborta.
create or replace function public.reportes_exclusion_entrenamiento()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.entrenamiento_fotos_excluidas then
      new.entrenamiento_excluido_en := clock_timestamp();
      new.entrenamiento_exclusion_via := coalesce(new.entrenamiento_exclusion_via, 'captura');
    else
      new.entrenamiento_excluido_en := null;
      new.entrenamiento_exclusion_via := null;
    end if;
    return new;
  end if;

  if old.entrenamiento_fotos_excluidas then
    if not new.entrenamiento_fotos_excluidas
       or new.entrenamiento_excluido_en is distinct from old.entrenamiento_excluido_en
       or new.entrenamiento_exclusion_via is distinct from old.entrenamiento_exclusion_via then
      raise exception using errcode = 'P0001',
        message = 'exclusion_entrenamiento_irreversible: la exclusion de las fotos del entrenamiento no se deshace ni se cambia';
    end if;
  elsif new.entrenamiento_fotos_excluidas then
    new.entrenamiento_excluido_en := clock_timestamp();
    new.entrenamiento_exclusion_via := coalesce(new.entrenamiento_exclusion_via, 'mis_reportes');
  elsif new.entrenamiento_excluido_en is not null or new.entrenamiento_exclusion_via is not null then
    raise exception using errcode = 'P0001',
      message = 'exclusion_entrenamiento_irreversible: sin exclusion no hay fecha ni via de exclusion';
  end if;
  return new;
end;
$$;

comment on function public.reportes_exclusion_entrenamiento() is
  'QTPillo: la exclusión de las fotos del entrenamiento solo pasa de false a true; fija la '
  'fecha y conserva la vía declarada (captura por defecto al insertar, mis_reportes al '
  'actualizar). Lo inverso aborta con exclusion_entrenamiento_irreversible.';

drop trigger if exists trg_reportes_exclusion_entrenamiento on public.reportes;
create trigger trg_reportes_exclusion_entrenamiento
  before insert or update of entrenamiento_fotos_excluidas, entrenamiento_excluido_en,
                             entrenamiento_exclusion_via
  on public.reportes
  for each row execute function public.reportes_exclusion_entrenamiento();

-- -----------------------------------------------------------------------------
-- 4. crear_reporte con la elección de exclusión, una sola firma
-- -----------------------------------------------------------------------------
-- La firma de 15 parámetros se elimina y nace la de 16 con un solo CREATE: dos firmas
-- dejarían ambigua la llamada con argumentos por nombre. Mismo cuerpo, mismo SECURITY
-- DEFINER y los mismos grants que el lote 96; p_excluir_fotos_entrenamiento va al final y
-- con default, así que una llamada que no lo envía sigue igual (ausente = incluidas).
drop function if exists public.crear_reporte(uuid, jsonb, numeric, timestamptz, jsonb,
  public.tipo_vehiculo, text, uuid, text, text, jsonb, public.origen_captura, text, text, jsonb);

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
  p_metadatos_captura      jsonb        default null,
  p_excluir_fotos_entrenamiento boolean default false)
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
  v_excluir   boolean := coalesce(p_excluir_fotos_entrenamiento, false);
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

  -- 2) Los metadatos de captura, si vienen, describen la misma vía que el origen declarado.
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

  -- 3) El reporte, con la procedencia declarada de la captura y la elección sobre el
  --    entrenamiento. El número de expediente lo fija trg_reportes_zz_numero_expediente y la
  --    fecha de la exclusión, trg_reportes_exclusion_entrenamiento.
  insert into public.reportes (
    id, ubicacion, precision_gps_m, capturado_en, tap_x, tap_y,
    tipo_vehiculo_declarado, descripcion_ciudadano, aviso_legal_id,
    consentimiento_hash, cliente_version,
    origen_captura, fingerprint_dispositivo, reporte_externo_id, metadatos_captura,
    entrenamiento_fotos_excluidas, entrenamiento_exclusion_via)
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
    p_reporte_externo_id,
    p_metadatos_captura,
    v_excluir,
    case when v_excluir then 'captura' end)
  returning * into v_reporte;

  -- 4) Las 1..3 evidencias originales.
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

  -- 5) El análisis v1. La corrida ES el mensaje de la cola: nace pendiente en ESTA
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
  jsonb, boolean) is
  'QTPillo: ingesta write-first. Todo ocurre en una sola transacción: reporte con su número '
  'de expediente, evidencias, eventos de custodia (reporte_creado, expediente_asignado, '
  'evidencia_recibida, analisis_encolado) y la corrida v1 pendiente. p_origen_captura, '
  'p_fingerprint_dispositivo, p_reporte_externo_id y p_metadatos_captura '
  '(metadatos_captura.v1; su vía debe corresponder a p_origen_captura) son las ENTRADAS '
  'declaradas por el cliente que el motor anti-fraude lee. p_excluir_fotos_entrenamiento '
  '(default false) es la elección de la persona al reportar: con true el reporte nace con '
  'las fotos excluidas del entrenamiento (vía captura), irreversible. Devuelve reporte_id, '
  'estado, recibido_en y numero_expediente. SECURITY DEFINER: es la única puerta de ingesta '
  'de una sesión de Auth, que no tiene INSERT sobre reportes, evidencias ni analisis.';

revoke execute on function public.crear_reporte(uuid, jsonb, numeric, timestamptz, jsonb,
  public.tipo_vehiculo, text, uuid, text, text, jsonb, public.origen_captura, text, text,
  jsonb, boolean) from public, anon, authenticated;
grant execute on function public.crear_reporte(uuid, jsonb, numeric, timestamptz, jsonb,
  public.tipo_vehiculo, text, uuid, text, text, jsonb, public.origen_captura, text, text,
  jsonb, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. preferencia_entrenamiento — lo que la persona ve de su elección
-- -----------------------------------------------------------------------------
-- Solo el autor, también con su sesión anónima. Un reporte ajeno o inexistente responde lo
-- mismo (42501), así que la función no revela qué reportes existen. retiro_fotos lee el
-- registro de exportación del lote 120 cuando existe (plpgsql resuelve la tabla al ejecutar
-- la sentencia, no al crear la función).
create or replace function public.preferencia_entrenamiento(p_reporte_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_reporte public.reportes%rowtype;
  v_v4      timestamptz;
  v_desde   timestamptz;
  v_retiro  text := 'no_aplica';
begin
  select * into v_reporte from public.reportes r where r.id = p_reporte_id;
  if v_uid is null or not found or v_reporte.autor_id is distinct from v_uid then
    raise exception using errcode = '42501',
      message = 'exclusion_no_autorizada: solo el autor del reporte gestiona el uso de sus fotos';
  end if;

  select a.vigente_desde into v_v4 from public.avisos_legales a where a.version = '2026-10-v4';
  select a.vigente_desde into v_desde from public.avisos_legales a where a.id = v_reporte.aviso_legal_id;

  if v_reporte.entrenamiento_fotos_excluidas
     and to_regclass('public.casos_entrenamiento_exportados') is not null then
    select case when c.fotos_retiradas_en is not null or c.retirado_en is not null then 'completado'
                when c.retiro_fotos_solicitado_en is not null then 'pendiente'
                else 'no_aplica' end
      into v_retiro
      from public.casos_entrenamiento_exportados c
     where c.reporte_id = p_reporte_id;
    v_retiro := coalesce(v_retiro, 'no_aplica');
  end if;

  return jsonb_build_object(
    'version',                1,
    'reporte_id',             v_reporte.id,
    'fotos_excluidas',        v_reporte.entrenamiento_fotos_excluidas,
    'excluidas_en',           v_reporte.entrenamiento_excluido_en,
    'via',                    v_reporte.entrenamiento_exclusion_via,
    'fotos_en_entrenamiento', not v_reporte.entrenamiento_fotos_excluidas
                              and v_reporte.estado <> 'purgado'
                              and v_v4 is not null and v_desde is not null and v_desde >= v_v4,
    'retiro_fotos',           v_retiro);
end;
$$;

comment on function public.preferencia_entrenamiento(uuid) is
  'QTPillo: preferencia_entrenamiento.v1 de un reporte para su autor (también con sesión '
  'anónima): si excluyó las fotos del entrenamiento, cuándo y por dónde, si sus fotos entran '
  'en el entrenamiento (aviso 2026-10-v4 o posterior, sin exclusión ni purga) y el estado del '
  'retiro de las ya exportadas. 42501 exclusion_no_autorizada a cualquier otro.';

-- -----------------------------------------------------------------------------
-- 6. excluir_reporte_entrenamiento — la exclusión posterior, desde Mis reportes
-- -----------------------------------------------------------------------------
-- Idempotente: si ya estaba excluido devuelve la preferencia sin cambiar nada ni auditar
-- otra vez. El retiro de las fotos ya exportadas lo encola trg_entrenamiento_retiro (lote
-- 120) en la misma transacción.
create or replace function public.excluir_reporte_entrenamiento(p_reporte_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_reporte public.reportes%rowtype;
begin
  select * into v_reporte from public.reportes r where r.id = p_reporte_id for update;
  if v_uid is null or not found or v_reporte.autor_id is distinct from v_uid then
    raise exception using errcode = '42501',
      message = 'exclusion_no_autorizada: solo el autor del reporte gestiona el uso de sus fotos';
  end if;

  if not v_reporte.entrenamiento_fotos_excluidas then
    update public.reportes r
       set entrenamiento_fotos_excluidas = true,
           entrenamiento_exclusion_via   = 'mis_reportes'
     where r.id = p_reporte_id;

    insert into public.auditoria_log (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id,
                                      reporte_id, resultado, detalle)
    values (case when public.app_es_anonimo() then 'anonimo' else 'ciudadano' end::public.actor_tipo,
            v_uid, 'ciudadano', 'entrenamiento.exclusion', 'reporte', p_reporte_id, p_reporte_id, 'ok',
            jsonb_build_object('via', 'mis_reportes'));
  end if;

  return public.preferencia_entrenamiento(p_reporte_id);
end;
$$;

comment on function public.excluir_reporte_entrenamiento(uuid) is
  'QTPillo: el autor excluye las fotos de su reporte del entrenamiento (vía mis_reportes, '
  'irreversible e idempotente; también con sesión anónima) y recibe preferencia_entrenamiento.v1. '
  'Auditada (entrenamiento.exclusion, sin datos personales en el detalle). 42501 '
  'exclusion_no_autorizada a cualquier otro.';

-- -----------------------------------------------------------------------------
-- 7. EXECUTE
-- -----------------------------------------------------------------------------
revoke all on function public.reportes_exclusion_entrenamiento()
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.preferencia_entrenamiento(uuid)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.excluir_reporte_entrenamiento(uuid)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
grant execute on function public.preferencia_entrenamiento(uuid) to authenticated;
grant execute on function public.excluir_reporte_entrenamiento(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 8. Comprobación final del estado
-- -----------------------------------------------------------------------------
do $$
declare
  v_vigentes integer;
  v_version  text;
  v_sha      text;
  v_rol      text;
  f          record;
begin
  select count(*) into v_vigentes from public.avisos_legales a where a.vigente_hasta is null;
  select a.version, a.sha256 into v_version, v_sha
    from public.avisos_legales a
   where a.vigente_hasta is null;
  if v_vigentes <> 1 or v_version is distinct from '2026-10-v4' then
    raise exception 'lote_119: el unico aviso vigente debe ser 2026-10-v4 (vigentes: %, version: %)',
      v_vigentes, v_version;
  end if;
  if v_sha is distinct from '8fae2211db6d6cc3fe2a285dbd0ce9b6a0cf983c7a9130d1abc8d0560c34f505' then
    raise exception 'lote_119: la huella del aviso 2026-10-v4 no es la del texto revisado (%)', v_sha;
  end if;
  if exists (select 1 from public.avisos_legales a
              where a.version = '2026-09-v3' and a.vigente_hasta is null) then
    raise exception 'lote_119: el aviso 2026-09-v3 sigue vigente';
  end if;

  if (select count(*) from pg_catalog.pg_proc p
        join pg_catalog.pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'crear_reporte') <> 1 then
    raise exception 'lote_119: crear_reporte debe tener una sola firma';
  end if;
  foreach v_rol in array array['anon', 'authenticated', 'qtpillo_api', 'qtpillo_worker',
                               'qtpillo_simulador'] loop
    if has_function_privilege(v_rol,
         'public.crear_reporte(uuid,jsonb,numeric,timestamptz,jsonb,public.tipo_vehiculo,text,uuid,text,text,jsonb,public.origen_captura,text,text,jsonb,boolean)',
         'EXECUTE') <> (v_rol = 'authenticated') then
      raise exception 'lote_119: EXECUTE de % sobre crear_reporte no es el del lote 96', v_rol;
    end if;
  end loop;

  for f in
    select * from (values
      ('public.preferencia_entrenamiento(uuid)',      's', array['authenticated']),
      ('public.excluir_reporte_entrenamiento(uuid)',  'v', array['authenticated']),
      ('public.reportes_exclusion_entrenamiento()',   'v', array[]::text[])
    ) as v(firma, volatilidad, roles)
  loop
    if not exists (select 1 from pg_catalog.pg_proc p
                    where p.oid = f.firma::regprocedure
                      and p.prosecdef
                      and p.provolatile = f.volatilidad
                      and p.proconfig = array['search_path=""']) then
      raise exception 'lote_119: % no es security definer, % y con search_path vacio', f.firma, f.volatilidad;
    end if;
    foreach v_rol in array array['anon', 'authenticated', 'service_role', 'qtpillo_api',
                                 'qtpillo_worker', 'qtpillo_simulador'] loop
      if has_function_privilege(v_rol, f.firma, 'EXECUTE') <> (v_rol = any (f.roles)) then
        raise exception 'lote_119: EXECUTE de % sobre % no es el esperado', v_rol, f.firma;
      end if;
    end loop;
  end loop;

  if not exists (select 1 from pg_catalog.pg_trigger t
                  where t.tgrelid = 'public.reportes'::regclass
                    and t.tgname = 'trg_reportes_exclusion_entrenamiento') then
    raise exception 'lote_119: falta trg_reportes_exclusion_entrenamiento';
  end if;
end
$$;

commit;
