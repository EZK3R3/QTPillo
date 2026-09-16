-- =============================================================================
-- QTPillo · lote 38 · límite de ingesta por autor y por dispositivo
-- Fuente: docs/arquitectura/decisiones.md (DA-08) ·
--         packages/contracts/schemas/limites_ingesta.v1.json
-- Depende de: 06 (public.reportes, trg_reportes_antes_insert, reportes_fingerprint_idx),
--             37 (configuración limites_ingesta)
-- Idempotente: sí (create or replace, drop trigger if exists, create index if not exists)
-- =============================================================================
-- Qué garantiza:
--   1. Ningún camino de ingesta (crear_reporte, API, integraciones) inserta más de
--      max_por_autor reportes del mismo autor ni más de max_por_dispositivo de la misma
--      huella dentro de ventana_minutos. El límite vive en la base porque el CAPTCHA
--      protege la creación de la sesión, no el volumen por sesión, y una cuota por IP
--      castigaría a ciudadanos detrás de CGNAT móvil.
--   2. El rechazo es SQLSTATE P0001 con el prefijo limite_ingesta: y un detalle JSON con
--      eje, ventana y máximo; nunca lleva uuid, huella ni ubicación. La API lo traduce a
--      HTTP 429 problema.v1 con code limite_ingesta.
--   3. Dos inserciones concurrentes del mismo autor o dispositivo se serializan con un
--      advisory lock de transacción: no pueden superar juntas el máximo.
-- El trigger se llama trg_reportes_zz_limite_ingesta para ejecutarse después de
-- trg_reportes_antes_insert, que fija autor_id y recibido_en desde la sesión.
-- Sin configuración vigente no se limita: la ingesta write-first no falla por
-- configuración (la siembra del lote 37 garantiza que exista).
-- =============================================================================

create or replace function public.reportes_limite_ingesta()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_valor       jsonb;
  v_ventana     integer;
  v_max_autor   integer;
  v_max_disp    integer;
  v_desde       timestamptz;
  v_n           integer;
begin
  select c.valor into v_valor
    from public.configuraciones c
   where c.clave = 'limites_ingesta' and c.vigente_hasta is null;

  if v_valor is null then
    return new;
  end if;

  v_ventana   := (v_valor ->> 'ventana_minutos')::integer;
  v_max_autor := (v_valor ->> 'max_por_autor')::integer;
  v_max_disp  := (v_valor ->> 'max_por_dispositivo')::integer;
  if v_ventana is null then
    return new;
  end if;
  v_desde := now() - make_interval(mins => v_ventana);

  if new.autor_id is not null and v_max_autor is not null then
    perform pg_advisory_xact_lock(hashtextextended('limite_ingesta:autor:' || new.autor_id::text, 0));
    select count(*) into v_n
      from public.reportes r
     where r.autor_id = new.autor_id
       and r.recibido_en >= v_desde;
    if v_n >= v_max_autor then
      raise exception using
        errcode = 'P0001',
        message = 'limite_ingesta: se alcanzo el maximo de reportes por autor en la ventana',
        detail  = jsonb_build_object('eje', 'autor', 'ventana_minutos', v_ventana,
                                     'maximo', v_max_autor)::text;
    end if;
  end if;

  if new.fingerprint_dispositivo is not null and v_max_disp is not null then
    perform pg_advisory_xact_lock(
      hashtextextended('limite_ingesta:dispositivo:' || new.fingerprint_dispositivo, 0));
    select count(*) into v_n
      from public.reportes r
     where r.fingerprint_dispositivo = new.fingerprint_dispositivo
       and r.recibido_en >= v_desde;
    if v_n >= v_max_disp then
      raise exception using
        errcode = 'P0001',
        message = 'limite_ingesta: se alcanzo el maximo de reportes por dispositivo en la ventana',
        detail  = jsonb_build_object('eje', 'dispositivo', 'ventana_minutos', v_ventana,
                                     'maximo', v_max_disp)::text;
    end if;
  end if;

  return new;
end;
$$;

comment on function public.reportes_limite_ingesta() is
  'QTPillo: rechaza con limite_ingesta (P0001) la inserción que supera max_por_autor o '
  'max_por_dispositivo de la configuración limites_ingesta vigente dentro de ventana_minutos. '
  'Mensaje y detalle sin datos personales.';

revoke all on function public.reportes_limite_ingesta() from public, anon, authenticated, service_role;

drop trigger if exists trg_reportes_zz_limite_ingesta on public.reportes;
create trigger trg_reportes_zz_limite_ingesta
  before insert on public.reportes
  for each row execute function public.reportes_limite_ingesta();

-- La consulta del eje autor filtra por recibido_en, que es la hora probatoria del servidor.
create index if not exists reportes_autor_recibido_idx
  on public.reportes (autor_id, recibido_en desc);
