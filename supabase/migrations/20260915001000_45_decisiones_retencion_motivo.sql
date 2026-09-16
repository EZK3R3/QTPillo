-- =============================================================================
-- QTPillo · lote 45 · decisiones append-only compatible con la retención del motivo
-- Fuente: docs/arquitectura/modelo-datos.md (decisiones, retención) ·
--         docs/arquitectura/decisiones.md · Ley 1581/2012
-- Depende de: 03 (abortar_mutacion), 04 (politicas_retencion), 06 (reportes),
--             11 (decisiones, trg_decisiones_append_only), 17 (ejecutar_retencion)
-- Idempotente: sí (alter column drop not null, create or replace, drop trigger if exists)
-- =============================================================================
-- Qué garantiza:
--   1. public.decisiones sigue siendo append-only: todo DELETE, todo TRUNCATE y todo
--      UPDATE abortan con «mutacion_prohibida: la tabla public.decisiones es append-only».
--   2. Única excepción: la purga de un expediente anula el texto del motivo. El UPDATE
--      pasa solo si a la vez
--        a) lo ejecuta el owner de la tabla (ejecutar_retencion es SECURITY DEFINER del
--           owner; ningún rol de aplicación tiene UPDATE sobre decisiones),
--        b) motivo pasa de un texto a null y el resto de la fila es idéntico,
--        c) el reporte de la decisión cumple, en ese instante, el predicado con el que
--           ejecutar_retencion() elige los reportes de una política activa
--           purgar_reporte (expediente o reporte_descartado) y aún no está purgado.
--      La condición c) reproduce el predicado del bucle y no el estado 'purgado' porque
--      la rama purgar_reporte anula el motivo ANTES de marcar el reporte como purgado;
--      es la comprobación más estricta que la base puede verificar en ese punto.
--   3. El motivo sigue siendo obligatorio al decidir: el INSERT sin motivo aborta con
--      SQLSTATE 23502. La columna deja de ser NOT NULL solo para admitir el valor que
--      deja la retención; su hash permanece en la cadena de custodia (hash_motivo).
--   4. Sin cambios de grants: anon, authenticated, qtpillo_worker, qtpillo_api y
--      qtpillo_simulador siguen sin UPDATE, DELETE ni TRUNCATE sobre decisiones.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Motivo obligatorio en el INSERT
-- -----------------------------------------------------------------------------
alter table public.decisiones alter column motivo drop not null;

create or replace function public.decisiones_motivo_obligatorio()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.motivo is null then
    raise exception 'null value in column "motivo" of relation "decisiones" violates not-null constraint'
      using errcode = 'not_null_violation', column = 'motivo', table = 'decisiones', schema = 'public';
  end if;
  return new;
end;
$$;

comment on function public.decisiones_motivo_obligatorio() is
  'QTPillo: una decisión humana siempre nace con motivo (SQLSTATE 23502). La columna admite '
  'null únicamente para el motivo que anula la retención del expediente.';

revoke all on function public.decisiones_motivo_obligatorio()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_decisiones_motivo_obligatorio on public.decisiones;
create trigger trg_decisiones_motivo_obligatorio
  before insert on public.decisiones
  for each row execute function public.decisiones_motivo_obligatorio();

-- -----------------------------------------------------------------------------
-- 2. Guarda append-only con la excepción de la retención
-- -----------------------------------------------------------------------------
-- SECURITY INVOKER a propósito: current_user debe ser el rol efectivo de quien escribe
-- (dentro de ejecutar_retencion, su owner). En una función SECURITY DEFINER current_user
-- sería siempre el owner de la guarda y la condición a) no filtraría nada.
create or replace function public.decisiones_append_only()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_owner name;
begin
  if tg_op <> 'UPDATE' then
    raise exception 'mutacion_prohibida: la tabla %.% es append-only', tg_table_schema, tg_table_name
      using errcode = 'raise_exception';
  end if;

  select pg_catalog.pg_get_userbyid(c.relowner) into v_owner
    from pg_catalog.pg_class c
   where c.oid = tg_relid;

  if current_user is distinct from v_owner
     or new.motivo is not null
     or old.motivo is null
     or (pg_catalog.to_jsonb(new) - 'motivo') is distinct from (pg_catalog.to_jsonb(old) - 'motivo')
     or not exists (
          select 1
            from public.reportes rp
            join public.politicas_retencion pol
              on pol.activa
             and pol.accion = 'purgar_reporte'
           where rp.id = old.reporte_id
             and rp.estado <> 'purgado'
             and (
               (pol.clave = 'expediente'
                  and rp.decision_final_en is not null
                  and rp.decision_final_en < now() - make_interval(days => pol.dias))
               or
               (pol.clave = 'reporte_descartado'
                  and rp.estado = 'descartado'
                  and rp.estado_cambiado_en < now() - make_interval(days => pol.dias)))) then
    raise exception 'mutacion_prohibida: la tabla %.% es append-only', tg_table_schema, tg_table_name
      using errcode = 'raise_exception';
  end if;

  return new;
end;
$$;

comment on function public.decisiones_append_only() is
  'QTPillo: decisiones es append-only. Solo el owner, durante la purga de un expediente '
  'elegible por una política purgar_reporte activa, puede anular el texto del motivo con el '
  'resto de la fila intacto. Cualquier otro UPDATE, DELETE o TRUNCATE aborta.';

revoke all on function public.decisiones_append_only()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_decisiones_append_only on public.decisiones;
create trigger trg_decisiones_append_only
  before update or delete on public.decisiones
  for each row execute function public.decisiones_append_only();

-- TRUNCATE no dispara triggers de fila: se aborta con uno de sentencia.
drop trigger if exists trg_decisiones_sin_truncate on public.decisiones;
create trigger trg_decisiones_sin_truncate
  before truncate on public.decisiones
  for each statement execute function public.abortar_mutacion();
