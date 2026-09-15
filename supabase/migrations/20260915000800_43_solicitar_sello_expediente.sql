-- =============================================================================
-- QTPillo · lote 43 · solicitud de sellos de tiempo del expediente
-- Fuente: docs/arquitectura/decisiones.md (DA-23) ·
--         docs/arquitectura/modelo-datos.md (sellos_tiempo, cadena de custodia)
-- Depende de: 06 (sellos_tiempo, sellos_uq, trg_sellos_validar),
--             10 (custodia_eventos, trg_sellos_custodia)
-- Idempotente: sí (create or replace, revoke/grant explícitos)
-- =============================================================================
-- Qué garantiza:
--   1. qtpillo_api solicita un sello OpenTimestamps del expediente sin escribir
--      sellos_tiempo directamente: el EXECUTE es la guarda y ningún otro rol lo tiene.
--   2. Solo se sella un hash que ya existe en la cadena de ese reporte; el detalle se
--      limita a calendario, http_status y error (sin datos personales) y la prueba a
--      8 KiB.
--   3. La solicitud es idempotente por sellos_uq y emite sello_solicitado en la cadena por
--      el trigger de sellos_tiempo.
-- =============================================================================

-- Errores 22023, en este orden: sello_hash_invalido | sello_hash_ajeno |
-- sello_detalle_invalido | sello_prueba_invalida.
create or replace function public.solicitar_sello_expediente(
  p_reporte_id   uuid,
  p_hash_sellado text,
  p_prueba       bytea default null,
  p_detalle      jsonb default '{}'::jsonb)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_detalle jsonb := coalesce(p_detalle, '{}'::jsonb);
  v_id      uuid;
begin
  if p_hash_sellado is null or p_hash_sellado !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023',
      message = 'sello_hash_invalido: se espera un SHA-256 hexadecimal en minusculas';
  end if;

  if p_reporte_id is null or not exists (
       select 1 from public.custodia_eventos ce
        where ce.reporte_id = p_reporte_id and ce.hash = p_hash_sellado) then
    raise exception using errcode = '22023',
      message = 'sello_hash_ajeno: el hash no pertenece a la cadena del expediente';
  end if;

  if jsonb_typeof(v_detalle) <> 'object' then
    raise exception using errcode = '22023',
      message = 'sello_detalle_invalido: el detalle debe ser un objeto';
  end if;
  if exists (select 1 from jsonb_object_keys(v_detalle) as k
              where k not in ('calendario', 'http_status', 'error'))
     or octet_length(v_detalle::text) > 1024 then
    raise exception using errcode = '22023',
      message = 'sello_detalle_invalido: solo calendario, http_status y error, hasta 1024 bytes';
  end if;

  if p_prueba is not null and octet_length(p_prueba) > 8192 then
    raise exception using errcode = '22023',
      message = 'sello_prueba_invalida: la prueba no supera 8192 bytes';
  end if;

  insert into public.sellos_tiempo (objetivo_tipo, objetivo_id, hash_sellado, proveedor, estado, prueba, detalle)
  values ('expediente', p_reporte_id, p_hash_sellado, 'opentimestamps', 'pendiente', p_prueba, v_detalle)
  on conflict on constraint sellos_uq do nothing
  returning id into v_id;

  if v_id is null then
    select s.id into v_id
      from public.sellos_tiempo s
     where s.objetivo_tipo = 'expediente'
       and s.objetivo_id   = p_reporte_id
       and s.proveedor     = 'opentimestamps'
       and s.hash_sellado  = p_hash_sellado;
  end if;

  return v_id;
end;
$$;

comment on function public.solicitar_sello_expediente(uuid, text, bytea, jsonb) is
  'QTPillo: inserta un sello OpenTimestamps pendiente del expediente para un hash de su cadena, '
  'idempotente por sellos_uq; emite sello_solicitado. Solo qtpillo_api. Errores 22023: '
  'sello_hash_invalido | sello_hash_ajeno | sello_detalle_invalido | sello_prueba_invalida.';

revoke all on function public.solicitar_sello_expediente(uuid, text, bytea, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.solicitar_sello_expediente(uuid, text, bytea, jsonb) to qtpillo_api;
