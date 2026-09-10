-- =============================================================================
-- QTPillo · lote 06 · núcleo probatorio: reportes, evidencias y sellos de tiempo
-- Fuente: docs/arquitectura/modelo-datos.md
-- Depende de: 20260908000400_04_catalogos.sql, 20260908000500_05_identidad.sql,
--             postgis, pg_jsonschema
-- Idempotente: sí
-- =============================================================================
-- Los triggers de este lote invocan public.emitir_custodia(), que se define en el
-- lote 10. PL/pgSQL resuelve las referencias en tiempo de ejecución, no de creación,
-- así que la referencia adelantada es legítima y evita duplicar la lógica.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- reportes
-- -----------------------------------------------------------------------------
create table if not exists public.reportes (
  id                       uuid primary key default gen_random_uuid(),
  autor_id                 uuid not null default auth.uid() references auth.users(id),
  numero_expediente        text unique,
  estado                   public.estado_reporte not null default 'recibido',
  estado_cambiado_en       timestamptz not null default now(),
  recibido_en              timestamptz not null default now(),
  capturado_en             timestamptz,
  ubicacion                extensions.geography(Point, 4326) not null,
  precision_gps_m          numeric(7,1),
  latitud                  double precision generated always as
                             (extensions.st_y(ubicacion::extensions.geometry)) stored,
  longitud                 double precision generated always as
                             (extensions.st_x(ubicacion::extensions.geometry)) stored,
  ciudad_id                text references public.ciudades(codigo_dane),
  tap_x                    numeric(5,4),
  tap_y                    numeric(5,4),
  tipo_vehiculo_declarado  public.tipo_vehiculo,
  descripcion_ciudadano    text,
  origen_captura           public.origen_captura not null default 'desconocido',
  fingerprint_dispositivo  text,
  reporte_externo_id       text,
  aviso_legal_id           uuid not null references public.avisos_legales(id),
  consentimiento_hash      text not null,
  consentimiento_en        timestamptz not null default now(),
  cliente_version          text,
  duplicado_de             uuid references public.reportes(id),
  score_vigente_id         uuid,          -- FK a antifraude.scores: se añade en el lote 09
  clasificacion_vigente_id uuid,          -- FK a clasificaciones: se añade en el lote 08
  decision_final_en        timestamptz,
  purgado_en               timestamptz,
  creado_en                timestamptz not null default now(),
  actualizado_en           timestamptz not null default now(),
  constraint reportes_expediente_formato check (
    numero_expediente is null or numero_expediente ~ '^QTP-[0-9]{4}-[0-9]{6}$'),
  constraint reportes_precision_gps  check (precision_gps_m is null or precision_gps_m >= 0),
  constraint reportes_tap_x          check (tap_x is null or (tap_x >= 0 and tap_x <= 1)),
  constraint reportes_tap_y          check (tap_y is null or (tap_y >= 0 and tap_y <= 1)),
  constraint reportes_descripcion    check (descripcion_ciudadano is null
                                            or length(descripcion_ciudadano) <= 500),
  constraint reportes_cliente_version check (cliente_version is null
                                             or length(cliente_version) <= 40),
  constraint reportes_no_autoduplicado check (duplicado_de is null or duplicado_de <> id),
  constraint reportes_consentimiento_hex check (consentimiento_hash ~ '^[0-9a-f]{64}$'),
  constraint reportes_fingerprint_formato check (
    fingerprint_dispositivo is null or fingerprint_dispositivo ~ '^[0-9a-f]{16,64}$'),
  constraint reportes_externo_largo check (
    reporte_externo_id is null or length(reporte_externo_id) between 1 and 80)
);

create index if not exists reportes_ubicacion_gix on public.reportes using gist (ubicacion);
create index if not exists reportes_autor_idx     on public.reportes (autor_id, creado_en desc);
create index if not exists reportes_ciudad_idx    on public.reportes (ciudad_id, recibido_en desc);
create index if not exists reportes_estado_abierto_idx on public.reportes (estado)
  where estado in ('recibido','en_analisis','en_revision','error_analisis');
create index if not exists reportes_duplicado_idx on public.reportes (duplicado_de)
  where duplicado_de is not null;
-- La consulta que necesitará una señal de ráfaga por dispositivo: «cuántos envíos del
-- mismo aparato en la última ventana».
create index if not exists reportes_fingerprint_idx
  on public.reportes (fingerprint_dispositivo, recibido_en desc)
  where fingerprint_dispositivo is not null;
create index if not exists reportes_externo_idx
  on public.reportes (reporte_externo_id) where reporte_externo_id is not null;

comment on table public.reportes is
  'QTPillo: raíz única del expediente. No existe DELETE para ningún rol: «borrar» '
  'es purgado_en + estado purgado. El id lo genera el CLIENTE antes de subir los '
  'binarios, y crear_reporte() valida que las rutas de Storage cuelguen de auth.uid()/<ese id>/.';
comment on column public.reportes.capturado_en is
  'Hora declarada por el dispositivo. INFORMATIVA, nunca probatoria: la probatoria es '
  'recibido_en, que la fija el servidor.';
comment on column public.reportes.decision_final_en is
  'ANCLA DE RETENCIÓN. La fijan exactamente tres caminos: la transición a descartado, '
  'la transición a duplicado, y decisiones_aplicar en aprobado/rechazado/duplicado. '
  'devuelto NO la fija (el caso sigue vivo). Un estado terminal sin esta columna es un '
  'expediente que la retención no puede alcanzar.';
comment on column public.reportes.origen_captura is
  'ENTRADA de la señal `captura_en_vivo` (familia `captura`). `galeria` NO se rechaza: se '
  'registra y penaliza, porque bloquearla solo empujaría el fraude a fotografiar la '
  'pantalla, que es lo que detecta el frente de recaptura.';
comment on column public.reportes.fingerprint_dispositivo is
  'Huella no identificativa del dispositivo (hex de 16 a 64), calculada en el cliente. '
  'NO es un dato personal: no identifica a la persona, agrupa envíos del mismo aparato. '
  'Es la entrada de una señal de ráfaga por dispositivo; el índice va por '
  '(fingerprint, recibido_en desc) porque esa es la consulta que la señal necesita.';
comment on column public.reportes.reporte_externo_id is
  'Identificador del reporte en el sistema que lo originó (SSDD, Dei, Innti). Nullable '
  'porque un reporte nacido en la PWA no viene de ninguno. NO es UNIQUE: dos sistemas '
  'distintos pueden usar el mismo identificador y no hay forma de saberlo desde aquí.';
comment on column public.reportes.score_vigente_id is
  'Score OFICIAL del reporte (antifraude.scores). Lo fija el trigger scores_fijar_vigente '
  'al insertar cada score: el worker no lo escribe a mano.';

-- -----------------------------------------------------------------------------
-- evidencias
-- -----------------------------------------------------------------------------
create table if not exists public.evidencias (
  id                       uuid primary key default gen_random_uuid(),
  reporte_id               uuid not null references public.reportes(id),
  tipo                     public.tipo_evidencia not null,
  orden                    smallint not null default 1,
  es_principal             boolean generated always as (orden = 1) stored,
  bucket                   text not null,
  ruta_storage             text not null unique,
  mime                     text not null,
  tamano_bytes             integer not null,
  ancho_px                 integer,
  alto_px                  integer,
  sha256_servidor          text not null,
  hash_cliente             text,
  hash_coincide            boolean generated always as (hash_cliente = sha256_servidor) stored,
  integridad_verificada_en timestamptz,
  phash                    bit(64),
  exif_saneado             jsonb,
  c2pa                     jsonb,
  derivada_de              uuid references public.evidencias(id),
  modelo_id                uuid references public.modelos_ia(id),
  regiones_redactadas      jsonb,
  detecciones              jsonb,
  purga_request_id         bigint,
  purgado_en               timestamptz,
  creado_en                timestamptz not null default now(),

  constraint evidencias_orden        check (orden between 1 and 3),
  constraint evidencias_bucket       check (bucket in ('evidencias-originales','evidencias-derivadas')),
  -- El original vive en el bucket WORM; toda derivada, en el de derivadas.
  constraint evidencias_bucket_tipo  check (
    (tipo = 'original'  and bucket = 'evidencias-originales') or
    (tipo <> 'original' and bucket = 'evidencias-derivadas')),
  -- El original acepta lo que el bucket de originales acepta; la derivada la produce el
  -- worker y siempre se reencoda a jpeg o webp (mismo dominio que el bucket de derivadas).
  constraint evidencias_mime         check (
    (tipo = 'original'  and mime in ('image/jpeg','image/png','image/webp','image/heic')) or
    (tipo <> 'original' and mime in ('image/jpeg','image/webp'))),
  -- El original está acotado por el límite del bucket; la derivada puede crecer al reencodar.
  constraint evidencias_tamano       check (
    (tipo = 'original'  and tamano_bytes between 1 and 1572864) or
    (tipo <> 'original' and tamano_bytes between 1 and 2097152)),
  constraint evidencias_ancho        check (ancho_px is null or ancho_px <= 4096),
  constraint evidencias_alto         check (alto_px  is null or alto_px  <= 4096),
  constraint evidencias_sha_hex      check (sha256_servidor ~ '^[0-9a-f]{64}$'),
  constraint evidencias_hash_cli_hex check (hash_cliente is null or hash_cliente ~ '^[0-9a-f]{64}$'),
  -- Acopla ruta e identidad: <autor_uid>/<reporte_id>/<evidencia_id>[_sufijo].<ext>
  constraint evidencias_ruta_formato check (
    ruta_storage ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}(_(redactada|miniatura|mapa_[a-z0-9_]{3,40}))?\.(jpg|jpeg|png|webp|heic)$'),
  constraint evidencias_derivada     check ((tipo = 'original') = (derivada_de is null)),
  -- exif_saneado: lista blanca de 8 etiquetas, nada más (minimización).
  constraint evidencias_exif_esquema check (
    exif_saneado is null or extensions.json_matches_schema(
      '{"type":"object","additionalProperties":false,"properties":{
          "make":{"type":"string"},"model":{"type":"string"},
          "datetime_original":{"type":"string"},"gps_lat":{"type":"number"},
          "gps_lon":{"type":"number"},"gps_alt":{"type":"number"},
          "orientation":{"type":"integer"},"software":{"type":"string"}}}'::json,
      exif_saneado::json)),
  -- detecciones.v1
  constraint evidencias_detecciones_esquema check (
    detecciones is null or extensions.json_matches_schema(
      '{"type":"array","maxItems":64,"items":{"type":"object","additionalProperties":false,
          "required":["clase","bbox","confianza"],
          "properties":{
            "clase":{"type":"string","maxLength":40},
            "bbox":{"type":"array","minItems":4,"maxItems":4,
                    "items":{"type":"number","minimum":0,"maximum":1}},
            "confianza":{"type":"number","minimum":0,"maximum":1},
            "vehiculo_id":{"type":"string"}}}}'::json,
      detecciones::json))
);

create index if not exists evidencias_reporte_idx on public.evidencias (reporte_id);
create index if not exists evidencias_sha_idx     on public.evidencias (sha256_servidor);
create index if not exists evidencias_phash_idx   on public.evidencias (phash) where phash is not null;

-- El UNIQUE (reporte_id, tipo, orden) es PARCIAL, porque un mismo original puede tener
-- DOS mapas forenses (TruFor y CAT-Net) con el mismo orden.
create unique index if not exists evidencias_reporte_tipo_orden_uq
  on public.evidencias (reporte_id, tipo, orden) where tipo <> 'mapa_forense';

-- La identidad de un mapa forense es «de qué original y con qué modelo».
create unique index if not exists evidencias_mapa_forense_uq
  on public.evidencias (derivada_de, modelo_id) where tipo = 'mapa_forense';

comment on table public.evidencias is
  'QTPillo: el original es WORM (write once, read many). El write-once lo garantizan '
  'tres capas independientes: la ausencia de política UPDATE/DELETE en storage.objects, el '
  'REVOKE, y el trigger evidencias_write_once.';
comment on column public.evidencias.purga_request_id is
  'request_id de net.http_delete durante la retención. Fuera del UPDATE del worker: '
  'solo la escriben ejecutar_retencion() y reconciliar_retencion(), SECURITY DEFINER.';

-- Write-once: nadie reescribe las columnas que sostienen el valor probatorio.
create or replace function public.evidencias_write_once()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'evidencias_write_once: una evidencia no se borra; la purga es purgado_en';
  end if;

  if new.reporte_id      is distinct from old.reporte_id
  or new.tipo            is distinct from old.tipo
  or new.orden           is distinct from old.orden
  or new.bucket          is distinct from old.bucket
  or new.ruta_storage    is distinct from old.ruta_storage
  or new.mime            is distinct from old.mime
  or new.tamano_bytes    is distinct from old.tamano_bytes
  or new.sha256_servidor is distinct from old.sha256_servidor
  or new.hash_cliente    is distinct from old.hash_cliente
  or new.derivada_de     is distinct from old.derivada_de
  or new.creado_en       is distinct from old.creado_en then
    raise exception 'evidencias_write_once: % no es actualizable en evidencias', 'columna probatoria';
  end if;

  -- Una vez verificada la integridad, la marca no se mueve.
  if old.integridad_verificada_en is not null
     and new.integridad_verificada_en is distinct from old.integridad_verificada_en then
    raise exception 'evidencias_write_once: integridad_verificada_en ya estaba fijada';
  end if;

  return new;
end;
$$;

-- La verificación de integridad (SHA-256 recalculado por el worker sobre el objeto de
-- Storage) es un hecho del expediente: entra en la cadena cuando se fija por primera vez.
create or replace function public.evidencias_emitir_verificada()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.integridad_verificada_en is null and new.integridad_verificada_en is not null then
    perform public.emitir_custodia(
      new.reporte_id, 'evidencia_verificada', 'ia', null, 'evidencia', new.id,
      jsonb_build_object('sha256', new.sha256_servidor,
                         'hash_cliente_coincide', coalesce(new.hash_coincide, false)));
  end if;
  return null;
end;
$$;

drop trigger if exists trg_evidencias_verificada on public.evidencias;
create trigger trg_evidencias_verificada
  after update of integridad_verificada_en on public.evidencias
  for each row execute function public.evidencias_emitir_verificada();

drop trigger if exists trg_evidencias_write_once on public.evidencias;
create trigger trg_evidencias_write_once
  before update or delete on public.evidencias
  for each row execute function public.evidencias_write_once();

-- -----------------------------------------------------------------------------
-- sellos_tiempo
-- -----------------------------------------------------------------------------
create table if not exists public.sellos_tiempo (
  id             uuid primary key default gen_random_uuid(),
  objetivo_tipo  public.objetivo_sello not null,
  objetivo_id    uuid not null,               -- referencia POLIMÓRFICA, sin FK
  hash_sellado   text not null,
  proveedor      public.proveedor_sello not null,
  estado         public.estado_sello not null default 'pendiente',
  prueba         bytea,
  detalle        jsonb not null default '{}'::jsonb,
  solicitado_en  timestamptz not null default now(),
  confirmado_en  timestamptz,
  constraint sellos_hash_hex check (hash_sellado ~ '^[0-9a-f]{64}$'),
  constraint sellos_uq unique (objetivo_tipo, objetivo_id, proveedor, hash_sellado)
);

-- El worker consulta los pendientes directamente por este índice: no hay cola de sellos.
create index if not exists sellos_pendientes_idx
  on public.sellos_tiempo (estado, solicitado_en) where estado = 'pendiente';

-- El objetivo es polimórfico: el trigger sustituye a la FK que no se puede declarar.
create or replace function public.sellos_validar_objetivo()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.objetivo_tipo = 'evidencia' then
    if not exists (select 1 from public.evidencias e where e.id = new.objetivo_id) then
      raise exception 'sello_objetivo_inexistente: no hay evidencia %', new.objetivo_id;
    end if;
  else
    if not exists (select 1 from public.reportes r where r.id = new.objetivo_id) then
      raise exception 'sello_objetivo_inexistente: no hay reporte %', new.objetivo_id;
    end if;
  end if;

  -- Con el sello confirmado, la prueba y el hash quedan congelados.
  if tg_op = 'UPDATE' and old.estado = 'confirmado' then
    if new.hash_sellado is distinct from old.hash_sellado
    or new.prueba       is distinct from old.prueba then
      raise exception 'sello_inmutable: prueba y hash_sellado no cambian tras confirmar';
    end if;
  end if;

  if tg_op = 'UPDATE' and new.estado = 'confirmado' and new.confirmado_en is null then
    new.confirmado_en := now();
  end if;

  return new;
end;
$$;

drop trigger if exists trg_sellos_validar on public.sellos_tiempo;
create trigger trg_sellos_validar
  before insert or update on public.sellos_tiempo
  for each row execute function public.sellos_validar_objetivo();

-- -----------------------------------------------------------------------------
-- reportes_antes_insert
-- -----------------------------------------------------------------------------
-- Trigger ÚNICO de la inserción: el geofence vive aquí y NO en un trigger aparte.
create or replace function public.reportes_antes_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sha_vigente text;
begin
  -- 1) La hora la pone SIEMPRE el servidor. Lo que envíe el cliente se ignora.
  new.recibido_en       := now();
  new.consentimiento_en := now();
  new.estado            := 'recibido';
  new.estado_cambiado_en := now();

  -- 2) Nadie reporta en nombre de otro.
  if (select auth.uid()) is not null then
    new.autor_id := (select auth.uid());
  end if;
  if new.autor_id is null then
    raise exception 'autor_desconocido: crear_reporte exige una sesion de Supabase Auth';
  end if;

  -- 3) Consentimiento informado: el hash debe ser el del aviso VIGENTE.
  select a.sha256 into v_sha_vigente
    from public.avisos_legales a
   where a.id = new.aviso_legal_id and a.vigente_hasta is null;

  if v_sha_vigente is null then
    raise exception 'aviso_legal_no_vigente: el aviso % no existe o ya fue cerrado',
      new.aviso_legal_id;
  end if;
  if v_sha_vigente <> new.consentimiento_hash then
    raise exception 'consentimiento_invalido: el hash enviado no corresponde al aviso vigente';
  end if;

  -- 4) Geofence: asignación de ciudad por polígono.
  --    Si el GPS cae fuera de todas las ciudades activas, ciudad_id queda NULL y el
  --    reporte se acepta igual: la ciudad no es obligatoria.
  select c.codigo_dane into new.ciudad_id
    from public.ciudades c
   where c.activa
     and c.limite is not null
     and extensions.st_contains(c.limite, new.ubicacion::extensions.geometry)
   limit 1;

  return new;
end;
$$;

-- El nacimiento del expediente es el primer eslabón de la cadena, y lo emite la BASE:
-- si lo emitiera quien inserta, ese rol necesitaría poder escribir en la cadena, que es
-- justo lo que el modelo impide. Con un trigger, ningún camino de ingesta puede saltárselo.
create or replace function public.reportes_emitir_creado()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.emitir_custodia(
    new.id, 'reporte_creado', 'ciudadano', new.autor_id, 'reporte', new.id,
    jsonb_build_object('aviso_legal_id', new.aviso_legal_id::text,
                       'ciudad_id',      coalesce(new.ciudad_id, ''),
                       'origen_captura', new.origen_captura::text));
  return null;
end;
$$;

drop trigger if exists trg_reportes_emitir_creado on public.reportes;
create trigger trg_reportes_emitir_creado
  after insert on public.reportes
  for each row execute function public.reportes_emitir_creado();

drop trigger if exists trg_reportes_antes_insert on public.reportes;
create trigger trg_reportes_antes_insert
  before insert on public.reportes
  for each row execute function public.reportes_antes_insert();

-- -----------------------------------------------------------------------------
-- asignar_numero_expediente
-- -----------------------------------------------------------------------------
create or replace function public.asignar_numero_expediente()
returns text
language sql
volatile
security definer
set search_path = ''
as $$
  select 'QTP-'
      || to_char(now() at time zone 'America/Bogota', 'YYYY')
      || '-'
      || lpad(nextval('public.numero_expediente_seq')::text, 6, '0');
$$;

comment on function public.asignar_numero_expediente() is
  'QTPillo: QTP-YYYY-NNNNNN. El año sale de la hora LOCAL de Bogotá, no de UTC. '
  'La secuencia es global y sin reinicio anual: el año es informativo y la unicidad la '
  'garantiza el contador.';

-- -----------------------------------------------------------------------------
-- reportes_transicion_estado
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
    when v_de = 'error_analisis' and v_a in ('en_analisis','devuelto')                      then true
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

-- Emisión de custodia del cambio de estado: AFTER, y en su propio trigger, para no
-- mezclar la validación (BEFORE, que puede abortar) con el registro (AFTER, que ya
-- observa un hecho consumado).
create or replace function public.reportes_emitir_custodia()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.estado is distinct from old.estado then
    perform public.emitir_custodia(
      new.id, 'estado_cambiado', 'sistema', null, 'reporte', new.id,
      jsonb_build_object('de', old.estado::text, 'a', new.estado::text));

    if new.numero_expediente is not null and old.numero_expediente is null then
      perform public.emitir_custodia(
        new.id, 'expediente_asignado', 'sistema', null, 'reporte', new.id,
        jsonb_build_object('numero_expediente', new.numero_expediente));
    end if;

    if new.estado = 'duplicado' then
      perform public.emitir_custodia(
        new.id, 'duplicado_marcado', 'sistema', null, 'reporte', new.id,
        jsonb_build_object('duplicado_de', new.duplicado_de::text));
    end if;

    if new.estado = 'purgado' then
      perform public.emitir_custodia(
        new.id, 'reporte_purgado', 'sistema', null, 'reporte', new.id, '{}'::jsonb);
    end if;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_reportes_emitir_custodia on public.reportes;
create trigger trg_reportes_emitir_custodia
  after update of estado on public.reportes
  for each row execute function public.reportes_emitir_custodia();

drop trigger if exists trg_reportes_actualizado on public.reportes;
create trigger trg_reportes_actualizado
  before update on public.reportes
  for each row execute function public.set_actualizado_en();
