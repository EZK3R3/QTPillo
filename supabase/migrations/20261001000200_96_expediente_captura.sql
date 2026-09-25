-- =============================================================================
-- QTPillo · lote 96 · expediente al crear y metadatos de captura
-- Fuente: docs/arquitectura/modelo-datos.md (reportes, custodia_eventos, crear_reporte) ·
--         packages/contracts/schemas/metadatos_captura.v1.json ·
--         packages/contracts/schemas/ingesta_reporte.v1.json (clave metadatos_captura)
-- Depende de: 02 (public.origen_captura), 06 (public.reportes, reportes_emitir_creado,
--             asignar_numero_expediente, numero_expediente_seq, trg_reportes_antes_insert),
--             10 (emitir_custodia, firmar_evento, claves_firma, custodia_inmutable),
--             14 y 31 (grants y ACL de funciones), 48 y 86 (decisiones que emiten
--             decision_registrada),
--             13 (políticas de INSERT del ciudadano), 17 (ejecutar_retencion),
--             18 (crear_reporte), 25 (INSERT por columna de authenticated sobre reportes,
--             evidencias y analisis), 38 (trg_reportes_zz_limite_ingesta),
--             45 (patrón de excepción de la retención en una guarda de inmutabilidad)
-- Idempotente: sí (add column if not exists, drop constraint/trigger if exists, drop de la
--              firma de 14 argumentos + create or replace de la de 15, backfill que solo
--              toca filas sin número, create or replace de firmar_evento y de
--              ejecutar_retencion con la misma firma, drop policy if exists, revoke y
--              grant que se reaplican igual)
-- =============================================================================
-- Qué garantiza:
--   1. Todo reporte nace con número de expediente QTP-YYYY-NNNNNN. Lo fija el trigger
--      BEFORE INSERT trg_reportes_zz_numero_expediente con asignar_numero_expediente(),
--      siempre, ignorando el valor que envíe quien inserta. Los triggers BEFORE del mismo
--      evento se disparan por orden de nombre: el sufijo zz_numero lo coloca después de
--      trg_reportes_antes_insert (sesión, aviso legal, geofence) y de
--      trg_reportes_zz_limite_ingesta, de modo que un rechazo por consentimiento o por
--      límite de ingesta no consume la secuencia. Un error posterior de la misma
--      transacción (una evidencia inválida) sí la consume: la secuencia garantiza
--      unicidad, no continuidad.
--   2. La cadena de custodia del reporte empieza con reporte_creado (secuencia 1) y
--      sigue con expediente_asignado {numero_expediente} (secuencia 2), ambos emitidos
--      por reportes_emitir_creado en el mismo trigger AFTER INSERT. La rama de
--      reportes_transicion_estado y reportes_emitir_custodia que asigna el número al
--      entrar en revisión solo actúa sobre filas sin número y queda sin efecto para
--      reportes nuevos.
--   3. Los reportes existentes sin número, salvo los purgados, reciben uno en orden de
--      recibido_en y su evento expediente_asignado emitido con emitir_custodia(). El
--      UPDATE de numero_expediente solo dispara trg_reportes_actualizado: los triggers
--      de transición, de custodia de estado, de retención NeuroCNT y de guardia del
--      worker están declarados sobre otras columnas. Un purgado no se numera: su
--      expediente ya no existe y la cadena solo conserva hashes.
--   4. reportes.metadatos_captura guarda metadatos_captura.v1 tal como lo declara la
--      PWA (vía, plataforma, ajustes de cámara, formato de origen, EXIF escrito y
--      procedencia de cada dato). El CHECK reportes_metadatos_captura_esquema es copia
--      literal del esquema; el contenido no lleva coordenadas ni nombres de archivo.
--      El CHECK reportes_metadatos_origen_coherente exige además, en toda escritura y
--      para cualquier rol, que la vía corresponda al origen: camara con live, galeria
--      con galeria. Es inmutable: trg_reportes_metadatos_inmutables rechaza cualquier
--      cambio con metadatos_inmutables (P0001), salvo la anonimización de la retención
--      (punto 8). Lo lee quien ya lee el reporte (SELECT de tabla de authenticated
--      filtrado por RLS, qtpillo_worker, qtpillo_api).
--   5. crear_reporte recibe p_metadatos_captura jsonb (último argumento, opcional) y lo
--      guarda; si viene, su vía debe corresponder al origen declarado: camara con live,
--      galeria con galeria (metadatos_incoherentes, P0001). Devuelve además
--      numero_expediente. Se elimina la firma de 14 argumentos: dos sobrecargas harían
--      ambigua una llamada con argumentos por defecto.
--      crear_reporte es la ÚNICA puerta de ingesta de una sesión de Auth: authenticated
--      pierde el INSERT (de tabla y por columna) sobre reportes, evidencias y analisis
--      y se retiran sus políticas de INSERT (reportes_insert_propio,
--      evidencias_insert_propio, analisis_insert_propio). crear_reporte pasa a SECURITY
--      DEFINER y conserva dentro todo lo que esas políticas garantizaban: el autor lo
--      fija trg_reportes_antes_insert desde auth.uid() (sesión obligatoria), las
--      evidencias son originales del reporte que la misma llamada acaba de crear y
--      cuelgan de <uid>/<id>/, y la corrida v1 nace con los valores por defecto. Un
--      INSERT directo de authenticated o anon falla con 42501 en el GRANT, antes de
--      cualquier trigger; sin política de INSERT, un GRANT futuro seguiría denegado por
--      la RLS. postgres, qtpillo_worker, qtpillo_api, qtpillo_simulador y service_role
--      conservan sus privilegios.
--   6. firmar_evento solo firma lo que el diseño firma: un evento decision_registrada
--      existente, con una firma de 64 bytes (tamaño de una firma Ed25519) y una clave de
--      claves_firma con algoritmo ed25519 vigente en el instante de la firma. Cada
--      rechazo es P0001 con un código estable: evento_inexistente,
--      firma_evento_no_firmable, firma_longitud_invalida, clave_firma_no_vigente; un
--      evento ya firmado lo rechaza custodia_inmutable. La base NO verifica la firma
--      criptográficamente: la verifica quien lee (el backoffice en el navegador, un
--      verificador externo) con la clave pública de claves_firma sobre los 64 hex del
--      hash. La ejecuta solo qtpillo_api: el worker no firma eventos.
--   7. verificar_expediente y la restricción sobre capturado_en no cambian: la hora
--      declarada por el dispositivo sigue siendo informativa.
--   8. La retención anonimiza los metadatos de captura al purgar un expediente:
--      metadatos_captura_anonimizados() quita dispositivo.modelo, exif_escrito.make,
--      exif_escrito.model, su procedencia (campos.make, campos.model) y su mención en
--      campos_completados; el resultado sigue cumpliendo metadatos_captura.v1.
--      ejecutar_retencion() lo aplica en el mismo UPDATE que marca el reporte purgado y
--      lo declara en el evento retencion_datos_anonimizados (campo metadatos_captura).
--      La guarda de inmutabilidad admite ese cambio y ningún otro: lo ejecuta el owner
--      de la tabla (ejecutar_retencion es SECURITY DEFINER), el reporte pasa a purgado
--      en la misma sentencia y el valor nuevo es exactamente el anonimizado del anterior.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. reportes.metadatos_captura: columna, contrato, lectura e inmutabilidad
-- -----------------------------------------------------------------------------
alter table public.reportes add column if not exists metadatos_captura jsonb;

-- metadatos_captura.v1.json -> public.reportes.metadatos_captura
alter table public.reportes drop constraint if exists reportes_metadatos_captura_esquema;
alter table public.reportes add constraint reportes_metadatos_captura_esquema check (metadatos_captura is null or extensions.json_matches_schema('{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/metadatos_captura.v1.json","title":"metadatos_captura.v1","description":"Metadatos de la captura que la PWA declara junto al reporte: via (camara en vivo o archivo de galeria), plataforma y modelo del dispositivo por UA Client Hints (nunca el User-Agent completo), ajustes de la pista de camara (track.getSettings()), formato del archivo de origen (nunca su nombre), espejo de las etiquetas EXIF que la PWA escribio en el JPEG y la procedencia de cada dato. Sin coordenadas: la ubicacion viaja solo en ingesta_reporte.v1.ubicacion; exif_escrito.gps dice unicamente si el JPEG lleva GPS. Coherencia: via camara exige camara y excluye archivo; via galeria exige archivo y excluye camara (if/then/else, aplicado por pg_jsonschema). Sin placa, correo, nombre, documento, IP ni coordenadas. dispositivo.modelo y exif_escrito.make/model identifican el telefono del autor: la retencion los elimina al purgar el expediente.","type":"object","additionalProperties":false,"required":["version","via","dispositivo","exif_escrito","campos","campos_completados"],"properties":{"version":{"type":"integer","const":1},"via":{"description":"camara: foto tomada con getUserMedia en la PWA; galeria: archivo elegido por el ciudadano.","type":"string","enum":["camara","galeria"]},"dispositivo":{"description":"UA Client Hints (navigator.userAgentData): plataforma y movil son de baja entropia; modelo es de alta entropia (getHighEntropyValues) e identifica el telefono del autor, por eso la retencion lo elimina al purgar el expediente. Nunca el User-Agent completo.","type":"object","additionalProperties":false,"properties":{"plataforma":{"type":"string","minLength":1,"maxLength":40},"modelo":{"type":"string","minLength":1,"maxLength":60},"movil":{"type":"boolean"}}},"camara":{"description":"Ajustes efectivos de la pista de video (MediaStreamTrack.getSettings()) al tomar la foto.","type":"object","additionalProperties":false,"required":["ancho_px","alto_px"],"properties":{"ancho_px":{"type":"integer","minimum":1,"maximum":8192},"alto_px":{"type":"integer","minimum":1,"maximum":8192},"fps":{"type":"number","minimum":0,"maximum":240},"facing_mode":{"type":"string","enum":["user","environment","left","right"]},"zoom":{"type":"number","minimum":0,"maximum":100},"torch":{"type":"boolean"}}},"archivo":{"description":"Archivo de galeria de origen: MIME declarado, si traia EXIF y si la PWA lo convirtio a JPEG. Nunca el nombre del archivo.","type":"object","additionalProperties":false,"required":["mime_origen","exif_presente","convertido"],"properties":{"mime_origen":{"type":"string","enum":["image/jpeg","image/png","image/webp","image/heic","image/heif"]},"exif_presente":{"type":"boolean"},"convertido":{"type":"boolean"}}},"exif_escrito":{"description":"Espejo de las etiquetas EXIF que la PWA escribio en el JPEG subido. Nunca coordenadas: gps solo indica si el JPEG lleva el bloque GPS.","type":"object","additionalProperties":false,"required":["gps"],"properties":{"make":{"type":"string","minLength":1,"maxLength":60},"model":{"type":"string","minLength":1,"maxLength":60},"datetime_original":{"description":"DateTimeOriginal con el formato EXIF ''YYYY:MM:DD HH:MM:SS'' (hora local del dispositivo, sin zona).","type":"string","pattern":"^[0-9]{4}:[0-9]{2}:[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}$"},"orientation":{"type":"integer","minimum":1,"maximum":8},"software":{"type":"string","minLength":1,"maxLength":60},"gps":{"type":"boolean"}}},"campos":{"description":"Procedencia de cada dato de la captura: camara (sensor en vivo), exif_archivo (EXIF del archivo de galeria), gps_dispositivo (Geolocation API), generado (la PWA lo completo) o manual (lo declaro el ciudadano).","type":"object","additionalProperties":false,"required":["capturado_en","ubicacion"],"properties":{"capturado_en":{"type":"string","enum":["camara","exif_archivo","gps_dispositivo","generado","manual"]},"ubicacion":{"type":"string","enum":["camara","exif_archivo","gps_dispositivo","generado","manual"]},"make":{"type":"string","enum":["camara","exif_archivo","gps_dispositivo","generado","manual"]},"model":{"type":"string","enum":["camara","exif_archivo","gps_dispositivo","generado","manual"]},"orientacion":{"type":"string","enum":["camara","exif_archivo","gps_dispositivo","generado","manual"]}}},"campos_completados":{"description":"Datos que la PWA completo porque el origen no los traia (por ejemplo, una foto de galeria sin EXIF).","type":"array","maxItems":5,"uniqueItems":true,"items":{"type":"string","enum":["capturado_en","ubicacion","make","model","orientacion"]}},"escenario_demo":{"description":"Clave del escenario de demostracion que origino la captura; ausente en capturas reales.","type":"string","pattern":"^[a-z0-9_]{3,40}$"},"objetivo":{"description":"Vehiculo objetivo elegido en la PWA: caja del detector en el navegador (misma forma que detecciones.v1) o la caja bajo el tap del ciudadano.","type":"object","additionalProperties":false,"required":["bbox","clase","confianza","detector","seleccion"],"properties":{"bbox":{"description":"[x, y, ancho, alto] desde la esquina superior izquierda, normalizado en [0, 1], con items de un solo esquema como detecciones.v1.","type":"array","minItems":4,"maxItems":4,"items":{"type":"number","minimum":0,"maximum":1}},"clase":{"type":"string","enum":["car","truck","bus","motorcycle","bicycle"]},"confianza":{"type":"number","minimum":0,"maximum":1},"detector":{"type":"string","const":"efficientdet-lite0"},"seleccion":{"type":"string","enum":["detector","tap"]}}}},"if":{"required":["via"],"properties":{"via":{"const":"camara"}}},"then":{"required":["camara"],"not":{"required":["archivo"]}},"else":{"required":["archivo"],"not":{"required":["camara"]}}}'::json, metadatos_captura::json));

-- La vía declarada corresponde al origen en toda escritura, venga de donde venga. «is not
-- distinct from» y no «=»: sin vía la comparación daría NULL y un CHECK con NULL no rechaza.
alter table public.reportes drop constraint if exists reportes_metadatos_origen_coherente;
alter table public.reportes add constraint reportes_metadatos_origen_coherente check (
  metadatos_captura is null
  or ((metadatos_captura ->> 'via') is not distinct from 'camara'  and origen_captura = 'live')
  or ((metadatos_captura ->> 'via') is not distinct from 'galeria' and origen_captura = 'galeria'));

comment on column public.reportes.metadatos_captura is
  'QTPillo: metadatos_captura.v1 declarados por la PWA al crear el reporte: vía (camara en '
  'vivo o galeria), plataforma por UA Client Hints, ajustes de la pista de cámara, formato del '
  'archivo de origen, espejo del EXIF escrito en el JPEG y la procedencia de cada dato. Sin '
  'coordenadas (la ubicación es la columna ubicacion) ni nombres de archivo. La vía corresponde '
  'al origen_captura (reportes_metadatos_origen_coherente). Inmutable salvo la retención, que al '
  'purgar quita la marca y el modelo del teléfono (metadatos_captura_anonimizados). Nullable: '
  'una integración que no captura no los tiene. Son declaraciones del cliente, no pruebas: el '
  'análisis las contrasta con la evidencia.';

comment on column public.reportes.numero_expediente is
  'QTPillo: QTP-YYYY-NNNNNN, asignado por la base al crear el reporte '
  '(trg_reportes_zz_numero_expediente) y emitido en la cadena como expediente_asignado. '
  'Único; el valor que envíe quien inserta se ignora.';

-- Lo que la retención conserva de los metadatos: todo menos lo que identifica el teléfono.
create or replace function public.metadatos_captura_anonimizados(p jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p is null then null
    else (p #- '{dispositivo,modelo}' #- '{exif_escrito,make}' #- '{exif_escrito,model}'
            #- '{campos,make}' #- '{campos,model}')
         || case when jsonb_typeof(p -> 'campos_completados') = 'array'
              then jsonb_build_object('campos_completados', coalesce(
                     (select jsonb_agg(c.valor order by c.pos)
                        from jsonb_array_elements(p -> 'campos_completados')
                             with ordinality as c(valor, pos)
                       where c.valor #>> '{}' not in ('make', 'model')),
                     '[]'::jsonb))
              else '{}'::jsonb end
  end
$$;

comment on function public.metadatos_captura_anonimizados(jsonb) is
  'QTPillo: metadatos_captura sin dispositivo.modelo, exif_escrito.make, exif_escrito.model, '
  'campos.make, campos.model ni su mención en campos_completados. Es lo que la retención deja al '
  'purgar un expediente; el resultado sigue cumpliendo metadatos_captura.v1.';

revoke all on function public.metadatos_captura_anonimizados(jsonb)
  from public, anon, authenticated, service_role;

-- SECURITY INVOKER a propósito: current_user es el rol efectivo de quien escribe (dentro de
-- ejecutar_retencion, el owner de la tabla); en una función DEFINER sería siempre el owner.
create or replace function public.reportes_metadatos_inmutables()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_owner name;
begin
  if new.metadatos_captura is not distinct from old.metadatos_captura then
    return new;
  end if;

  -- Única excepción: la purga de la retención deja los metadatos anonimizados.
  select pg_catalog.pg_get_userbyid(c.relowner) into v_owner
    from pg_catalog.pg_class c
   where c.oid = tg_relid;

  if current_user = v_owner
     and old.estado <> 'purgado'
     and new.estado = 'purgado'
     and new.metadatos_captura is not distinct from
         public.metadatos_captura_anonimizados(old.metadatos_captura) then
    return new;
  end if;

  raise exception using
    errcode = 'P0001',
    message = 'metadatos_inmutables: los metadatos de captura se fijan al crear el reporte';
end;
$$;

comment on function public.reportes_metadatos_inmutables() is
  'QTPillo: rechaza con metadatos_inmutables (P0001) cualquier cambio de '
  'reportes.metadatos_captura: lo declarado en la captura no se reescribe. Admite solo la '
  'anonimización de la retención: owner de la tabla, transición a purgado en la misma '
  'sentencia y valor nuevo igual a metadatos_captura_anonimizados(valor anterior).';

revoke all on function public.reportes_metadatos_inmutables()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_reportes_metadatos_inmutables on public.reportes;
create trigger trg_reportes_metadatos_inmutables
  before update of metadatos_captura on public.reportes
  for each row execute function public.reportes_metadatos_inmutables();

-- -----------------------------------------------------------------------------
-- 2. Número de expediente al crear
-- -----------------------------------------------------------------------------
comment on function public.asignar_numero_expediente() is
  'QTPillo: QTP-YYYY-NNNNNN. El año sale de la hora LOCAL de Bogotá, no de UTC. '
  'La secuencia es global y sin reinicio anual: el año es informativo y la unicidad la '
  'garantiza el contador. La invocan el trigger de creación de reportes '
  '(reportes_asignar_numero) y la numeración de reportes existentes sin número.';

create or replace function public.reportes_asignar_numero()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Siempre: el número es un hecho de la base, no un dato del cliente.
  new.numero_expediente := public.asignar_numero_expediente();
  return new;
end;
$$;

comment on function public.reportes_asignar_numero() is
  'QTPillo: fija numero_expediente en cada INSERT de reportes con asignar_numero_expediente(), '
  'ignorando el valor recibido. Su trigger se nombra zz_numero para ejecutarse después de los '
  'BEFORE INSERT que pueden rechazar la fila.';

revoke all on function public.reportes_asignar_numero()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_reportes_zz_numero_expediente on public.reportes;
create trigger trg_reportes_zz_numero_expediente
  before insert on public.reportes
  for each row execute function public.reportes_asignar_numero();

-- reporte_creado idéntico al del lote 06; a continuación, el número asignado.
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

  if new.numero_expediente is not null then
    perform public.emitir_custodia(
      new.id, 'expediente_asignado', 'sistema', null, 'reporte', new.id,
      jsonb_build_object('numero_expediente', new.numero_expediente));
  end if;
  return null;
end;
$$;

comment on function public.reportes_emitir_creado() is
  'QTPillo: primeros eslabones de la cadena de un reporte: reporte_creado (aviso legal, ciudad, '
  'origen de la captura) y expediente_asignado (número). Los emite la base para que ningún '
  'camino de ingesta pueda saltárselos ni necesite escribir en la cadena.';

-- -----------------------------------------------------------------------------
-- 3. Reportes existentes sin número
-- -----------------------------------------------------------------------------
do $$
declare
  r   record;
  v_n text;
begin
  for r in
    select x.id
      from public.reportes x
     where x.numero_expediente is null
       and x.estado <> 'purgado'
     order by x.recibido_en, x.id
       for update
  loop
    v_n := public.asignar_numero_expediente();
    update public.reportes
       set numero_expediente = v_n
     where id = r.id
       and numero_expediente is null;
    perform public.emitir_custodia(
      r.id, 'expediente_asignado', 'sistema', null, 'reporte', r.id,
      jsonb_build_object('numero_expediente', v_n));
  end loop;

  if exists (select 1 from public.reportes x
              where x.numero_expediente is null and x.estado <> 'purgado') then
    raise exception 'expediente_sin_numero: queda un reporte no purgado sin numero de expediente';
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 4. crear_reporte con metadatos de captura y número de expediente
-- -----------------------------------------------------------------------------
drop function if exists public.crear_reporte(uuid, jsonb, numeric, timestamptz, jsonb,
  public.tipo_vehiculo, text, uuid, text, text, jsonb, public.origen_captura, text, text);

-- SECURITY DEFINER: es la única puerta de ingesta de una sesión de Auth, que no tiene
-- INSERT sobre reportes, evidencias ni analisis. Lo que las políticas de INSERT del
-- ciudadano garantizaban lo garantiza esta función: sesión obligatoria y autor = auth.uid()
-- (trg_reportes_antes_insert), evidencias originales del reporte recién creado bajo
-- <uid>/<id>/, y la corrida v1 con los valores por defecto.
-- El id lo genera el cliente y es el primer parámetro: nombra el reporte antes de subir
-- los binarios y hace comprobable que cada ruta cuelgue de <uid>/<id>/.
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

  -- 3) El reporte, con la procedencia declarada de la captura. El número de expediente
  --    lo fija trg_reportes_zz_numero_expediente.
  insert into public.reportes (
    id, ubicacion, precision_gps_m, capturado_en, tap_x, tap_y,
    tipo_vehiculo_declarado, descripcion_ciudadano, aviso_legal_id,
    consentimiento_hash, cliente_version,
    origen_captura, fingerprint_dispositivo, reporte_externo_id, metadatos_captura)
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
    p_metadatos_captura)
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
  jsonb) is
  'QTPillo: ingesta write-first. Todo ocurre en una sola transacción: reporte con su número '
  'de expediente, evidencias, eventos de custodia (reporte_creado, expediente_asignado, '
  'evidencia_recibida, analisis_encolado) y la corrida v1 pendiente. p_origen_captura, '
  'p_fingerprint_dispositivo, p_reporte_externo_id y p_metadatos_captura '
  '(metadatos_captura.v1; su vía debe corresponder a p_origen_captura) son las ENTRADAS '
  'declaradas por el cliente que el motor anti-fraude lee. Devuelve reporte_id, estado, '
  'recibido_en y numero_expediente. SECURITY DEFINER: es la única puerta de ingesta de una '
  'sesión de Auth, que no tiene INSERT sobre reportes, evidencias ni analisis.';

revoke execute on function public.crear_reporte(uuid, jsonb, numeric, timestamptz, jsonb,
  public.tipo_vehiculo, text, uuid, text, text, jsonb, public.origen_captura, text, text,
  jsonb) from public, anon, authenticated;
grant execute on function public.crear_reporte(uuid, jsonb, numeric, timestamptz, jsonb,
  public.tipo_vehiculo, text, uuid, text, text, jsonb, public.origen_captura, text, text,
  jsonb) to authenticated;

-- Sin INSERT directo de las sesiones de Auth: la ingesta pasa solo por crear_reporte.
-- REVOKE de tabla retira también los INSERT por columna del lote 25.
revoke insert on public.reportes, public.evidencias, public.analisis from authenticated, anon;
drop policy if exists reportes_insert_propio on public.reportes;
drop policy if exists evidencias_insert_propio on public.evidencias;
drop policy if exists analisis_insert_propio on public.analisis;

-- -----------------------------------------------------------------------------
-- 5. Origen de la captura
-- -----------------------------------------------------------------------------
comment on type public.origen_captura is
  'QTPillo: procedencia DECLARADA de la imagen. Es una etiqueta del cliente, no una prueba '
  'criptográfica: por eso alimenta una señal con peso, y no una restricción. `live` es la '
  'cámara en vivo de la PWA; `galeria` es una captura de demostración declarada (archivo '
  'elegido por el ciudadano): se registra y el análisis la penaliza, no se veta; '
  '`desconocido` es el valor de una integración que no la declara.';

-- -----------------------------------------------------------------------------
-- 6. Firma de eventos de custodia: decision_registrada, Ed25519, clave vigente, solo la API
-- -----------------------------------------------------------------------------
-- Misma firma y mismo SECURITY DEFINER: create or replace conserva los grants
-- (qtpillo_api) y la revocación de public, anon y authenticated.
create or replace function public.firmar_evento(
  p_id bigint, p_clave_firma_id uuid, p_firma bytea)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_accion public.accion_custodia;
begin
  -- La fila queda bloqueada hasta el UPDATE: dos firmas concurrentes del mismo evento se
  -- serializan y la segunda la rechaza custodia_inmutable.
  select ce.accion into v_accion
    from public.custodia_eventos ce
   where ce.id = p_id
     for update;
  if not found then
    raise exception using errcode = 'P0001',
      message = format('evento_inexistente: no hay evento de custodia %s', p_id);
  end if;

  -- Por diseño solo se firma la decisión humana: es el acto con consecuencias jurídicas.
  if v_accion is distinct from 'decision_registrada' then
    raise exception using errcode = 'P0001',
      message = format('firma_evento_no_firmable: el evento %s es %s; solo se firma decision_registrada',
                       p_id, v_accion);
  end if;

  -- Una firma Ed25519 mide exactamente 64 bytes.
  if p_firma is null or length(p_firma) <> 64 then
    raise exception using errcode = 'P0001',
      message = format('firma_longitud_invalida: se esperan 64 bytes (Ed25519), llegaron %s',
                       coalesce(length(p_firma)::text, 'ninguno'));
  end if;

  -- La clave tiene que estar vigente en el instante de la firma, no solo existir.
  if not exists (
    select 1 from public.claves_firma k
     where k.id = p_clave_firma_id
       and k.algoritmo = 'ed25519'
       and k.vigente_desde <= now()
       and (k.vigente_hasta is null or k.vigente_hasta > now())) then
    raise exception using errcode = 'P0001',
      message = 'clave_firma_no_vigente: la clave de firma no existe, no es ed25519 o no esta vigente';
  end if;

  -- La firma es Ed25519 sobre el HASH (los 64 hex tal como están almacenados), no sobre
  -- el canon: firmar un evento NO altera la cadena ni invalida los hashes posteriores.
  -- Un evento ya firmado lo rechaza custodia_inmutable.
  update public.custodia_eventos ce
     set firma = p_firma, clave_firma_id = p_clave_firma_id
   where ce.id = p_id;
end;
$$;

comment on function public.firmar_evento(bigint, uuid, bytea) is
  'QTPillo: fija firma y clave_firma_id de un evento decision_registrada, una sola vez. Exige '
  'firma de 64 bytes (Ed25519) y clave de claves_firma ed25519 vigente en el instante de la '
  'firma. Errores P0001: evento_inexistente | firma_evento_no_firmable | firma_longitud_invalida | '
  'clave_firma_no_vigente | custodia_inmutable (ya firmado). La base no verifica la firma '
  'criptográficamente: la verifica quien lee (backoffice en el navegador, verificador externo) con '
  'la clave pública sobre los 64 hex del hash. La ejecuta solo qtpillo_api.';

revoke execute on function public.firmar_evento(bigint, uuid, bytea) from qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 7. Retención: la purga anonimiza también los metadatos de captura
-- -----------------------------------------------------------------------------
-- Cuerpo del lote 17 con dos cambios en la rama purgar_reporte: metadatos_captura pasa por
-- metadatos_captura_anonimizados() en el UPDATE que marca el reporte purgado, y el evento
-- retencion_datos_anonimizados lo incluye en sus campos. Misma firma, mismo SECURITY
-- DEFINER y mismos grants (solo pg_cron, como owner).
create or replace function public.ejecutar_retencion(p_simular boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  pol        public.politicas_retencion%rowtype;
  r          record;
  v_url      text;
  v_key      text;
  v_req      bigint;
  v_result   jsonb := '{}'::jsonb;
  v_n        integer;
begin
  if not p_simular then
    v_url := public.vault_secreto('supabase_url');
    v_key := public.vault_secreto('service_role_key');
  end if;

  for pol in select * from public.politicas_retencion p where p.activa loop

    -- ---------------------------------------------------------------------
    -- evidencia_original: borra el BINARIO; la fila y su sha256 permanecen
    -- ---------------------------------------------------------------------
    if pol.clave = 'evidencia_original' then
      v_n := 0;
      for r in
        select e.id, e.bucket, e.ruta_storage, e.sha256_servidor, e.reporte_id
          from public.evidencias e
          join public.reportes rp on rp.id = e.reporte_id
         where e.tipo = 'original'
           and e.purgado_en is null
           and e.purga_request_id is null
           and rp.decision_final_en is not null
           and rp.decision_final_en < now() - make_interval(days => pol.dias)
      loop
        perform public.emitir_custodia(
          r.reporte_id, 'retencion_solicitada', 'sistema', null, 'evidencia', r.id,
          jsonb_build_object('politica_id', pol.id::text, 'politica', pol.clave,
                             'dias', pol.dias, 'sha256', r.sha256_servidor));

        if not p_simular then
          select net.http_delete(
                   url     := v_url || '/storage/v1/object/' || r.bucket || '/' || r.ruta_storage,
                   headers := jsonb_build_object('Authorization', 'Bearer ' || v_key))
            into v_req;
          update public.evidencias e set purga_request_id = v_req where e.id = r.id;
        end if;
        v_n := v_n + 1;
      end loop;
      v_result := v_result || jsonb_build_object(pol.clave, v_n);

    -- ---------------------------------------------------------------------
    -- pii_perfil: anula el alias, deja rol e historial de autoría intactos
    -- ---------------------------------------------------------------------
    elsif pol.clave = 'pii_perfil' then
      with objetivo as (
        select p.id from public.perfiles p
         where p.alias is not null
           and p.anonimizado_en is null
           and not exists (
             select 1 from public.reportes rp
              where rp.autor_id = p.id
                and rp.estado not in ('aprobado','rechazado','descartado','duplicado','purgado'))
           and coalesce((select max(rp.decision_final_en) from public.reportes rp
                          where rp.autor_id = p.id), p.creado_en)
               < now() - make_interval(days => pol.dias)
      )
      update public.perfiles p
         set alias = null, anonimizado_en = now()
        from objetivo o where p.id = o.id;
      get diagnostics v_n = row_count;
      v_result := v_result || jsonb_build_object(pol.clave, v_n);

    -- ---------------------------------------------------------------------
    -- auditoría: anonimizar a 90 días / borrar filas a 365 (dos políticas)
    -- ---------------------------------------------------------------------
    elsif pol.accion = 'anonimizar' and pol.clave like 'auditoria_ip_ua%' then
      update public.auditoria_log al
         set ip = null, user_agent = null
       where (al.ip is not null or al.user_agent is not null)
         and al.ocurrido_en < now() - make_interval(days => pol.dias);
      get diagnostics v_n = row_count;
      v_result := v_result || jsonb_build_object(pol.clave, v_n);

    elsif pol.accion = 'borrar_filas' and pol.clave like 'auditoria_ip_ua%' then
      delete from public.auditoria_log al
       where al.ocurrido_en < now() - make_interval(days => pol.dias);
      get diagnostics v_n = row_count;
      v_result := v_result || jsonb_build_object(pol.clave, v_n);

    -- ---------------------------------------------------------------------
    -- expediente / reporte_descartado: vacía lo identificable, conserva la cadena
    -- ---------------------------------------------------------------------
    elsif pol.accion = 'purgar_reporte' then
      v_n := 0;
      for r in
        select rp.id, rp.ubicacion
          from public.reportes rp
         where rp.estado <> 'purgado'
           and (
             (pol.clave = 'expediente'
                and rp.decision_final_en is not null
                and rp.decision_final_en < now() - make_interval(days => pol.dias))
             or
             (pol.clave = 'reporte_descartado'
                and rp.estado = 'descartado'
                and rp.estado_cambiado_en < now() - make_interval(days => pol.dias)))
      loop
        delete from public.contexto_reporte c where c.reporte_id = r.id;
        update public.vehiculos_reporte v set placa = null where v.reporte_id = r.id;
        -- El motivo es texto libre de hasta 2000 caracteres escrito por una persona y
        -- puede contener datos de terceros. Su hash ya está en la cadena, así que
        -- anular el texto conserva la PRUEBA sin conservar el dato.
        update public.decisiones d set motivo = null where d.reporte_id = r.id;

        -- Constancia de QUÉ se anonimizó y bajo qué política, antes del cambio de estado
        -- (que emite reporte_purgado por su propio trigger).
        perform public.emitir_custodia(
          r.id, 'retencion_datos_anonimizados', 'sistema', null, 'politica_retencion', pol.id,
          jsonb_build_object('politica', pol.clave, 'dias', pol.dias,
                             'campos', jsonb_build_array('descripcion_ciudadano', 'ubicacion',
                                                         'contexto_reporte', 'placa', 'motivo',
                                                         'metadatos_captura')));

        update public.reportes rp
           set descripcion_ciudadano = null,
               -- Sin marca ni modelo del teléfono (trg_reportes_metadatos_inmutables lo admite
               -- solo en esta transición a purgado).
               metadatos_captura = public.metadatos_captura_anonimizados(rp.metadatos_captura),
               -- ~100 m de resolución: sigue situando el hecho, deja de señalar un punto
               ubicacion  = extensions.st_setsrid(extensions.st_makepoint(
                              round(extensions.st_x(rp.ubicacion::extensions.geometry)::numeric, 3)::double precision,
                              round(extensions.st_y(rp.ubicacion::extensions.geometry)::numeric, 3)::double precision
                            ), 4326)::extensions.geography,
               purgado_en = now(),
               estado     = 'purgado'
         where rp.id = r.id;
        v_n := v_n + 1;
      end loop;
      v_result := v_result || jsonb_build_object(pol.clave, v_n);
    end if;

  end loop;

  -- ---------------------------------------------------------------------
  -- Huérfanos de Storage: objetos de más de 24 h sin fila en evidencias, que
  -- deja un crear_reporte() abortado después de que el binario ya se subió.
  -- ---------------------------------------------------------------------
  if not p_simular then
    v_n := 0;
    for r in
      select o.name from storage.objects o
       where o.bucket_id = 'evidencias-originales'
         and o.created_at < now() - interval '24 hours'
         and not exists (select 1 from public.evidencias e where e.ruta_storage = o.name)
       limit 200
    loop
      select net.http_delete(
               url     := v_url || '/storage/v1/object/evidencias-originales/' || r.name,
               headers := jsonb_build_object('Authorization', 'Bearer ' || v_key))
        into v_req;
      v_n := v_n + 1;
    end loop;
    v_result := v_result || jsonb_build_object('huerfanos_storage', v_n);
  end if;

  return v_result || jsonb_build_object('simulado', p_simular, 'ejecutado_en', now());
end;
$$;
