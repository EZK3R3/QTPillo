-- =============================================================================
-- QTPillo · lote 101 · completar un análisis deja de arrastrar el error del intento anterior
-- Fuente: hotfix/HF-error-codigo-obsoleto-completado · docs/arquitectura/modelo-datos.md
-- Depende de: 08 (analisis, analisis_transicion_estado, analisis_emitir_custodia),
--             16 (reintentar_analisis deja error_codigo del intento fallido),
--             25 (completar_analisis y sus grants)
-- Idempotente: sí (create or replace con la misma firma; grant/revoke repetibles; el
--              backfill solo toca error_codigo/error_ultimo y no cambia el estado)
-- =============================================================================
-- Qué garantiza:
--   1. Al completar, la corrida queda estado='completado' y error_codigo/error_ultimo NULL
--      en la MISMA sentencia: el payload de analisis_completado (coalesce(new.error_codigo,''))
--      deja de arrastrar el código de un intento anterior. No existe un «completado con error
--      vigente» que el backoffice lea como «El análisis necesita atención».
--   2. El historial del fallo NO se pierde: lo conservan los eventos custodia_eventos
--      analisis_fallido / analisis_reintentado de los intentos previos.
--   3. Backfill: las corridas ya completadas con error_codigo/error_ultimo se limpian. No
--      cambia el estado, así que ningún trigger de transición ni de custodia emite un evento.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. completar_analisis limpia el diagnóstico del intento anterior al cerrar con éxito.
--    Mismo contrato, errores, security definer y search_path vacío que la versión vigente
--    del lote 25.
-- -----------------------------------------------------------------------------
create or replace function public.completar_analisis(p_analisis_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.analisis
     set estado       = 'completado',
         error_codigo = null,
         error_ultimo = null
   where id = p_analisis_id and estado = 'en_proceso';
  if not found then
    raise exception 'analisis_no_en_proceso: %', p_analisis_id;
  end if;
end;
$$;
revoke all on function public.completar_analisis(uuid) from public, anon, authenticated;
grant execute on function public.completar_analisis(uuid) to qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 2. Backfill: las corridas ya completadas no deben mostrar un error obsoleto.
--    Solo error_codigo/error_ultimo (el estado no cambia): la cadena de custodia no
--    recibe eventos nuevos y el historial de fallos/reintentos queda intacto.
-- -----------------------------------------------------------------------------
update public.analisis
   set error_codigo = null, error_ultimo = null
 where estado = 'completado'
   and (error_codigo is not null or error_ultimo is not null);
