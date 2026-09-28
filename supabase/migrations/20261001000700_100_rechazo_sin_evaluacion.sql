-- =============================================================================
-- QTPillo · lote 100 · cerrar un expediente sin evaluación vigente
-- Fuente: hotfix/HF-rechazo-sin-evaluacion · docs/arquitectura/modelo-datos.md
-- Depende de: 02 (accion_decision, categoria_motivo), 06 (reportes, transiciones),
--             11 (decisiones, decisiones_aplicar), 25 (decisiones_referencias),
--             98 (decisiones_score, es_error_analisis_recurrente)
-- Idempotente: sí (create or replace con la misma firma; drop trigger if exists;
--              create trigger)
-- =============================================================================
-- Qué garantiza:
--   1. Un reporte sin evaluación vigente (`reportes.score_vigente_id is null`) no puede
--      aprobarse ni marcarse duplicado: la persona no puede fundamentarse en un score que
--      no existe (el CHECK decisiones_score lo sigue exigiendo fuera de devolver/rechazar).
--   2. En `en_revision` sin score el rechazo es una salida válida: se guarda con
--      `score_id = null` y solo con categoría `evidencia_insuficiente` u `otro`, igual que
--      el rechazo excepcional del reanálisis fallido (lote 98). Sin evaluación oficial la
--      persona no puede describir fraude ni inexistencia: la ausencia de prueba no prueba
--      nada sobre el fondo.
--   3. Se reemplaza ÍNTEGRA la guarda `decisiones_referencias` del lote 98 cambiando solo
--      el contexto del score y de la categoría; la máquina de estados, la regla de
--      recurrencia y la normalización del canal API/MCP no cambian.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Guarda previa (BEFORE INSERT): misma regla de estado que decisiones_aplicar y el
--    contexto del score y la categoría del rechazo sin evaluación.
-- -----------------------------------------------------------------------------
create or replace function public.decisiones_referencias()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_score      uuid;
  v_estado     public.estado_reporte;
  v_recurrente boolean := false;
begin
  select score_vigente_id, estado into v_score, v_estado
    from public.reportes where id = new.reporte_id for update;

  -- Estado: en error_analisis la salida depende de la recurrencia; en_revision conserva
  -- sus cuatro acciones. Un reporte inexistente lo juzga la FK (v_estado nulo no decide aquí).
  if v_estado = 'error_analisis' then
    v_recurrente := public.es_error_analisis_recurrente(new.reporte_id);
    if v_recurrente then
      if new.accion <> 'rechazar' then
        raise exception 'decision_estado_invalido: tras el reanalisis fallido solo se admite '
                        'rechazar, no %', new.accion;
      end if;
    elsif new.accion <> 'devolver' then
      raise exception 'decision_estado_invalido: el error de analisis inicial solo admite '
                      'devolver, no %', new.accion;
    end if;
  elsif v_estado is not null and v_estado <> 'en_revision' then
    raise exception 'decision_estado_invalido: el reporte no admite la decision';
  end if;

  -- Rechazo sin evaluación: la categoría no puede describir fraude ni inexistencia; el
  -- motivo libre sigue siendo obligatorio por el CHECK decisiones_motivo_cat. Cubre el
  -- rechazo excepcional del reanálisis fallido y cualquier reporte sin score vigente.
  if new.accion = 'rechazar'
     and new.categoria_motivo is not null
     and new.categoria_motivo not in ('evidencia_insuficiente','otro')
     and ((v_estado = 'error_analisis' and v_recurrente) or v_score is null) then
    raise exception 'decision_categoria_invalida: el rechazo sin evaluacion exige categoria '
                    'evidencia_insuficiente u otro';
  end if;

  -- Score ausente en un rechazo: legal para el rechazo excepcional de la recurrencia y para
  -- un reporte que nunca fijó score vigente. Aprobar y marcar duplicado sin score los sigue
  -- rechazando el CHECK decisiones_score.
  if new.score_id is null
     and new.accion = 'rechazar'
     and not ((v_estado = 'error_analisis' and v_recurrente) or v_score is null) then
    raise exception 'decision_score_requerido: el rechazo exige el score vigente salvo el '
                    'rechazo excepcional del reanalisis fallido o un reporte sin evaluacion';
  end if;

  if new.score_id is not null and new.score_id is distinct from v_score
     and exists (select 1 from antifraude.scores where id=new.score_id) then
    raise exception 'decision_score_no_vigente: el score debe ser el oficial del reporte';
  end if;
  -- La fecha probatoria de la decisión nunca viene del cliente.
  new.creado_en := now();
  return new;
end;
$$;
drop trigger if exists trg_decisiones_referencias on public.decisiones;
create trigger trg_decisiones_referencias before insert on public.decisiones
for each row execute function public.decisiones_referencias();
