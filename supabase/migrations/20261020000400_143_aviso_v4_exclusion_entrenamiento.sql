-- =============================================================================
-- QTPillo · lote 143 · aviso 2026-10-v4 y exclusión de las fotos del entrenamiento
-- Fuente: docs/arquitectura/modelo-datos.md (§5.1 avisos_legales, §5.4 reportes, §7.2
--         crear_reporte) · docs/arquitectura/decisiones.md (DA-68 aviso versionado con huella y
--         reconsentimiento, DA-91 dataset en dos niveles, DA-93 finalidad de entrenamiento con
--         exclusión opcional e irreversible) · packages/contracts/schemas/ingesta_reporte.v1.json
--         (excluir_fotos_entrenamiento) y preferencia_entrenamiento.v1.json · Ley 1581 de 2012
--         (art. 12) y Decreto 1377 de 2013 (art. 15): contenido mínimo del aviso.
-- Depende de: 03 (app_es_anonimo), 04 (avisos_legales, trg_avisos_legales_inmutable), 06
--             (reportes, reportes_antes_insert), 10 (auditoria_log), 96 (crear_reporte con
--             p_metadatos_captura), 110 (aviso 2026-09-v3 vigente), 120 reportes_clips, 121
--             crear_reporte_clip (cuerpo vigente de la ingesta por clip), 122 clips_checks
--             (EXECUTE de crear_reporte_clip), 124 endurecimiento_seguridad (cuerpo vigente de
--             crear_reporte, storage_objeto_vigente)
-- Idempotente: sí (el cierre solo toca avisos vigentes distintos de 2026-10-v4; insert … on
--              conflict (version) do update con los mismos valores; add column if not exists;
--              drop constraint/trigger if exists + create; las firmas viejas de crear_reporte y
--              crear_reporte_clip se eliminan con drop function if exists; revoke y grant
--              repetibles)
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
--      p_excluir_fotos_entrenamiento boolean default false al final, sobre el cuerpo endurecido
--      del lote 124 (endurecimiento_seguridad); la de 15 se elimina y el revoke y el grant son
--      los del lote 124 (EXECUTE solo authenticated). Con true el reporte nace
--      excluido por la vía captura.
--   4. crear_reporte_clip tiene UNA sola firma, la de 17 parámetros con
--      p_excluir_fotos_entrenamiento boolean default false al final, sobre el cuerpo del lote
--      121 (validación del clip, idempotencia por material, reportes_clips y auditoría) y con
--      el revoke y el grant del lote 122 (EXECUTE authenticated y qtpillo_api); la de 16 se
--      elimina. La elección llega tal cual a crear_reporte, así que un clip con true nace con
--      las fotos excluidas por la vía captura, igual que un reporte de fotos.
--   5. excluir_reporte_entrenamiento(p_reporte_id) deja al autor (también su sesión anónima)
--      excluir las fotos después, idempotente y auditado (entrenamiento.exclusion, sin datos
--      personales en el detalle); preferencia_entrenamiento(p_reporte_id) le devuelve
--      preferencia_entrenamiento.v1. A cualquier otro, 42501 exclusion_no_autorizada.
-- =============================================================================
begin;
-- Un candado ocupado aborta la migración en 10 s en lugar de dejarla esperando detrás del
-- tráfico de producción.
set local lock_timeout = '10s';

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
  'La persona excluyó las fotos de este reporte del entrenamiento (DA-93): al reportar o después '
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
-- La firma de 15 parámetros (la que deja el lote 124) se elimina y nace la de 16 con un
-- solo CREATE: dos firmas dejarían ambigua la llamada con argumentos por nombre. Es el
-- cuerpo vigente del lote 124 (validaciones de forma, ubicación, precisión, hora, tap y
-- textos con 22023, duplicado con 23505 antes de tomar número y original en Storage con su
-- dueño y su tamaño) con un solo cambio: p_excluir_fotos_entrenamiento, al final y con
-- default (ausente = incluidas), que se escribe en la columna. Mismo SECURITY DEFINER y los
-- mismos revoke y grant que el lote 124.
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
  v_excluir   boolean := coalesce(p_excluir_fotos_entrenamiento, false);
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

  -- 7) El reporte, con la procedencia declarada de la captura y la elección sobre el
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
    p_metadatos_captura,
    v_excluir,
    case when v_excluir then 'captura' end)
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
  jsonb, boolean) is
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
  'declaradas por el cliente que el motor anti-fraude lee. p_excluir_fotos_entrenamiento '
  '(default false) es la elección de la persona al reportar: con true el reporte nace con '
  'las fotos excluidas del entrenamiento (vía captura), irreversible. Devuelve reporte_id, estado, '
  'recibido_en y numero_expediente. SECURITY DEFINER: es la única puerta de ingesta de una '
  'sesión de Auth, que no tiene INSERT sobre reportes, evidencias ni analisis.';

revoke execute on function public.crear_reporte(uuid, jsonb, numeric, timestamptz, jsonb,
  public.tipo_vehiculo, text, uuid, text, text, jsonb, public.origen_captura, text, text,
  jsonb, boolean) from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
grant execute on function public.crear_reporte(uuid, jsonb, numeric, timestamptz, jsonb,
  public.tipo_vehiculo, text, uuid, text, text, jsonb, public.origen_captura, text, text,
  jsonb, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. crear_reporte_clip con la misma elección, una sola firma
-- -----------------------------------------------------------------------------
-- La firma de 16 parámetros (la del lote 121) se elimina y nace la de 17 con un solo CREATE.
-- Es el cuerpo vigente del lote 121 (1-3 fotos bajo <uid>/<p_reporte_id>/, clip con mime,
-- ruta, sha256, tamaño y duración, idempotencia por material, reportes_clips y la auditoría
-- reporte_clip.ingerido) con un solo cambio: p_excluir_fotos_entrenamiento, al final y con
-- default (ausente = incluidas), que pasa tal cual a crear_reporte. El reenvío idéntico
-- devuelve la fila existente sin tocarla: la cola del cliente reenvía la misma elección. Mismo
-- SECURITY DEFINER y los mismos revoke y grant que el lote 122.
drop function if exists public.crear_reporte_clip(uuid, jsonb, uuid, text, text, jsonb, jsonb,
  numeric, timestamptz, jsonb, public.tipo_vehiculo, text, text, text, text, jsonb);

create or replace function public.crear_reporte_clip(
  p_reporte_id              uuid,
  p_ubicacion               jsonb,
  p_aviso_legal_id          uuid,
  p_consentimiento_hash     text,
  p_origen_captura          text,
  p_evidencias              jsonb,
  p_clip                    jsonb,
  p_precision_gps_m         numeric            default null,
  p_capturado_en            timestamptz        default null,
  p_tap                     jsonb              default null,
  p_tipo_vehiculo           public.tipo_vehiculo default null,
  p_descripcion             text               default null,
  p_cliente_version         text               default null,
  p_fingerprint_dispositivo text               default null,
  p_reporte_externo_id      text               default null,
  p_metadatos_captura       jsonb              default null,
  p_excluir_fotos_entrenamiento boolean        default false)
returns table (reporte_id uuid, estado public.estado_reporte, recibido_en timestamptz,
               numero_expediente text, ya_recibido boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid          uuid := (select auth.uid());
  v_prefijo      text;
  v_n            integer;
  v_existente    public.reportes%rowtype;
  v_clip_sha     text;
  v_evidencias_n integer;
  v_coinciden    boolean;
  v_creado       record;
  ev             jsonb;
begin
  if v_uid is null then
    raise exception 'sesion_requerida: crear_reporte_clip exige una sesion de Supabase Auth';
  end if;

  -- 1) Entre 1 y 3 fotos, todas colgando de <uid>/<p_reporte_id>/
  v_n := jsonb_array_length(coalesce(p_evidencias, '[]'::jsonb));
  if v_n < 1 or v_n > 3 then
    raise exception 'evidencias_invalidas: se esperan entre 1 y 3 evidencias, llegaron %', v_n;
  end if;
  v_prefijo := v_uid::text || '/' || p_reporte_id::text || '/';
  for ev in select value from jsonb_array_elements(p_evidencias) loop
    if left(coalesce(ev ->> 'ruta_storage', ''), length(v_prefijo)) <> v_prefijo then
      raise exception 'ruta_storage_invalida: % no cuelga de %', ev ->> 'ruta_storage', v_prefijo;
    end if;
  end loop;

  -- 2) El clip: mime, tamano, duracion, ruta bajo la propia carpeta y sha256 hex.
  if p_clip is null or jsonb_typeof(p_clip) <> 'object' then
    raise exception 'clip_original_invalido: falta el clip';
  end if;
  if coalesce(p_clip ->> 'mime', '') not in ('video/mp4', 'video/webm') then
    raise exception 'clip_original_invalido: mime % no permitido', coalesce(p_clip ->> 'mime', 'ausente');
  end if;
  if left(coalesce(p_clip ->> 'ruta_storage', ''), length(v_prefijo)) <> v_prefijo then
    raise exception 'clip_original_invalido: la ruta del clip no cuelga de %', v_prefijo;
  end if;
  if coalesce(p_clip ->> 'sha256_servidor', '') !~ '^[0-9a-f]{64}$' then
    raise exception 'clip_original_invalido: sha256_servidor del clip fuera de forma';
  end if;
  begin
    if (p_clip ->> 'tamano_bytes')::integer not between 1 and 33554432 then
      raise exception 'clip_original_invalido: tamano fuera de rango';
    end if;
    if (p_clip ->> 'duracion_s')::numeric not between 1 and 23 then
      raise exception 'clip_original_invalido: duracion fuera de rango';
    end if;
  exception when others then
    raise exception 'clip_original_invalido: metadatos del clip invalidos';
  end;

  -- 3) Idempotencia por material: si el reporte existe, todo debe coincidir.
  select * into v_existente from public.reportes r where r.id = p_reporte_id;
  if found then
    select c.sha256_servidor into v_clip_sha
      from public.reportes_clips c where c.reporte_id = p_reporte_id;
    if v_clip_sha is null then
      raise exception 'reporte_ya_recibido: el reporte % existe sin clip', p_reporte_id;
    end if;
    if v_clip_sha <> (p_clip ->> 'sha256_servidor') then
      raise exception 'reporte_ya_recibido: el sha256 del clip no coincide con el registrado';
    end if;
    select count(*)::integer into v_evidencias_n
      from public.evidencias e where e.reporte_id = p_reporte_id and e.tipo = 'original';
    select (count(*) = v_n
            and coalesce(bool_and(exists (
              select 1 from public.evidencias e
               where e.reporte_id = p_reporte_id and e.tipo = 'original'
                 and e.sha256_servidor = (item.value ->> 'sha256_servidor'))), false))
      into v_coinciden
      from jsonb_array_elements(p_evidencias) as item;
    if v_evidencias_n <> v_n or not coalesce(v_coinciden, false) then
      raise exception 'reporte_ya_recibido: el conjunto de fotos no coincide con el registrado';
    end if;
    reporte_id        := v_existente.id;
    estado            := v_existente.estado;
    recibido_en       := v_existente.recibido_en;
    numero_expediente := v_existente.numero_expediente;
    ya_recibido       := true;
    return next;
    return;
  end if;

  -- 4) Reporte + fotos + corrida v1 por la via existente (una sola transaccion), con la
  --    eleccion de exclusion de las fotos del entrenamiento.
  select * into v_creado from public.crear_reporte(
    p_reporte_id, p_ubicacion, p_precision_gps_m, p_capturado_en, p_tap, p_tipo_vehiculo,
    p_descripcion, p_aviso_legal_id, p_consentimiento_hash, p_cliente_version, p_evidencias,
    p_origen_captura::public.origen_captura, p_fingerprint_dispositivo, p_reporte_externo_id,
    p_metadatos_captura, p_excluir_fotos_entrenamiento);

  -- 5) El clip original (WORM) en su tabla hija.
  insert into public.reportes_clips
    (reporte_id, ruta_storage, ruta_sha256, sha256_servidor, tamano_bytes, mime, duracion_s)
  values (
    p_reporte_id,
    p_clip ->> 'ruta_storage',
    encode(extensions.digest(p_clip ->> 'ruta_storage', 'sha256'), 'hex'),
    p_clip ->> 'sha256_servidor',
    (p_clip ->> 'tamano_bytes')::integer,
    p_clip ->> 'mime',
    (p_clip ->> 'duracion_s')::numeric);

  insert into public.auditoria_log
    (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
  values (
    'sistema', v_uid, 'api', 'reporte_clip.ingerido', 'reporte', p_reporte_id, p_reporte_id, 'ok',
    jsonb_build_object('mime', p_clip ->> 'mime', 'tamano_bytes', (p_clip ->> 'tamano_bytes')::integer,
                       'evidencias', v_n));

  reporte_id        := v_creado.reporte_id;
  estado            := v_creado.estado;
  recibido_en       := v_creado.recibido_en;
  numero_expediente := v_creado.numero_expediente;
  ya_recibido       := false;
  return next;
end;
$$;

comment on function public.crear_reporte_clip(uuid, jsonb, uuid, text, text, jsonb, jsonb,
  numeric, timestamptz, jsonb, public.tipo_vehiculo, text, text, text, text, jsonb, boolean) is
  'QTPillo: ingesta write-first de un clip original con sus 1-3 fotogramas. Delega el reporte, '
  'las evidencias y la corrida v1 en crear_reporte y anade reportes_clips en la misma '
  'transaccion. La idempotencia es POR MATERIAL: compara sha256 del clip y el conjunto de '
  'sha256 de las fotos; solo si todo coincide devuelve ya_recibido = true, y si algo difiere '
  'aborta con reporte_ya_recibido. p_excluir_fotos_entrenamiento (default false) pasa tal '
  'cual a crear_reporte: con true el reporte nace con las fotos excluidas del entrenamiento '
  '(via captura), irreversible. SECURITY DEFINER: el autor no tiene INSERT directo.';

revoke all on function public.crear_reporte_clip(uuid, jsonb, uuid, text, text, jsonb, jsonb,
  numeric, timestamptz, jsonb, public.tipo_vehiculo, text, text, text, text, jsonb, boolean)
  from public, anon, authenticated;
grant execute on function public.crear_reporte_clip(uuid, jsonb, uuid, text, text, jsonb, jsonb,
  numeric, timestamptz, jsonb, public.tipo_vehiculo, text, text, text, text, jsonb, boolean)
  to authenticated, qtpillo_api;

-- -----------------------------------------------------------------------------
-- 6. preferencia_entrenamiento — lo que la persona ve de su elección
-- -----------------------------------------------------------------------------
-- Solo el autor, también con su sesión anónima. Un reporte ajeno o inexistente responde lo
-- mismo (42501), así que la función no revela qué reportes existen. retiro_fotos lee el
-- registro de exportación del lote 144 cuando existe (plpgsql resuelve la tabla al ejecutar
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
-- 7. excluir_reporte_entrenamiento — la exclusión posterior, desde Mis reportes
-- -----------------------------------------------------------------------------
-- Idempotente: si ya estaba excluido devuelve la preferencia sin cambiar nada ni auditar
-- otra vez. El retiro de las fotos ya exportadas lo encola trg_entrenamiento_retiro (lote
-- 144) en la misma transacción.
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
-- 8. EXECUTE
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
-- 9. Comprobación final del estado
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
    raise exception 'lote_143: el unico aviso vigente debe ser 2026-10-v4 (vigentes: %, version: %)',
      v_vigentes, v_version;
  end if;
  if v_sha is distinct from '8fae2211db6d6cc3fe2a285dbd0ce9b6a0cf983c7a9130d1abc8d0560c34f505' then
    raise exception 'lote_143: la huella del aviso 2026-10-v4 no es la del texto revisado (%)', v_sha;
  end if;
  if exists (select 1 from public.avisos_legales a
              where a.version = '2026-09-v3' and a.vigente_hasta is null) then
    raise exception 'lote_143: el aviso 2026-09-v3 sigue vigente';
  end if;

  if (select count(*) from pg_catalog.pg_proc p
        join pg_catalog.pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'crear_reporte') <> 1 then
    raise exception 'lote_143: crear_reporte debe tener una sola firma';
  end if;
  -- El endurecimiento del lote 124 sigue en el cuerpo.
  if not exists (select 1 from pg_catalog.pg_proc p
                  where p.proname = 'crear_reporte'
                    and pg_catalog.pg_get_functiondef(p.oid) like '%evidencia_no_subida%'
                    and pg_catalog.pg_get_functiondef(p.oid) like '%reporte_ya_recibido%'
                    and pg_catalog.pg_get_functiondef(p.oid) like '%entrenamiento_fotos_excluidas%') then
    raise exception 'lote_143: crear_reporte perdio el endurecimiento del lote 124 o la exclusion';
  end if;
  foreach v_rol in array array['anon', 'authenticated', 'service_role', 'qtpillo_api',
                               'qtpillo_worker', 'qtpillo_simulador'] loop
    if has_function_privilege(v_rol,
         'public.crear_reporte(uuid,jsonb,numeric,timestamptz,jsonb,public.tipo_vehiculo,text,uuid,text,text,jsonb,public.origen_captura,text,text,jsonb,boolean)',
         'EXECUTE') <> (v_rol = 'authenticated') then
      raise exception 'lote_143: EXECUTE de % sobre crear_reporte no es el del lote 124', v_rol;
    end if;
  end loop;

  -- crear_reporte_clip: una sola firma, el cuerpo del lote 121 con la elección pasada a
  -- crear_reporte y el EXECUTE del lote 122.
  if (select count(*) from pg_catalog.pg_proc p
        join pg_catalog.pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'crear_reporte_clip') <> 1 then
    raise exception 'lote_143: crear_reporte_clip debe tener una sola firma';
  end if;
  if not exists (select 1 from pg_catalog.pg_proc p
                  where p.oid = 'public.crear_reporte_clip(uuid,jsonb,uuid,text,text,jsonb,jsonb,numeric,timestamptz,jsonb,public.tipo_vehiculo,text,text,text,text,jsonb,boolean)'::regprocedure
                    and p.prosecdef
                    and p.proconfig = array['search_path=""']
                    and pg_catalog.pg_get_functiondef(p.oid) like '%clip_original_invalido%'
                    and pg_catalog.pg_get_functiondef(p.oid) like '%reporte_ya_recibido%'
                    and pg_catalog.pg_get_functiondef(p.oid) like '%reporte_clip.ingerido%'
                    and pg_catalog.pg_get_functiondef(p.oid) like '%p_metadatos_captura, p_excluir_fotos_entrenamiento);%') then
    raise exception 'lote_143: crear_reporte_clip perdio el cuerpo del lote 121 o no pasa la exclusion';
  end if;
  foreach v_rol in array array['anon', 'authenticated', 'qtpillo_api', 'qtpillo_worker',
                               'qtpillo_simulador'] loop
    if has_function_privilege(v_rol,
         'public.crear_reporte_clip(uuid,jsonb,uuid,text,text,jsonb,jsonb,numeric,timestamptz,jsonb,public.tipo_vehiculo,text,text,text,text,jsonb,boolean)',
         'EXECUTE') <> (v_rol in ('authenticated', 'qtpillo_api')) then
      raise exception 'lote_143: EXECUTE de % sobre crear_reporte_clip no es el del lote 122', v_rol;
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
      raise exception 'lote_143: % no es security definer, % y con search_path vacio', f.firma, f.volatilidad;
    end if;
    foreach v_rol in array array['anon', 'authenticated', 'service_role', 'qtpillo_api',
                                 'qtpillo_worker', 'qtpillo_simulador'] loop
      if has_function_privilege(v_rol, f.firma, 'EXECUTE') <> (v_rol = any (f.roles)) then
        raise exception 'lote_143: EXECUTE de % sobre % no es el esperado', v_rol, f.firma;
      end if;
    end loop;
  end loop;

  if not exists (select 1 from pg_catalog.pg_trigger t
                  where t.tgrelid = 'public.reportes'::regclass
                    and t.tgname = 'trg_reportes_exclusion_entrenamiento') then
    raise exception 'lote_143: falta trg_reportes_exclusion_entrenamiento';
  end if;
end
$$;

commit;
