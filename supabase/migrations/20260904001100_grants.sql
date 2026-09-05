-- =============================================================================
-- QTPillo · lote 06 · privilegios
-- Fuente: docs/arquitectura/modelo-datos.md §7.4 (deny-by-default)
-- Depende de: 20260904001000_rls.sql y el rol qtpillo_worker (lote 01)
-- Idempotente: sí
-- =============================================================================
-- Las políticas RLS y los GRANT son DOS capas independientes: una política permisiva
-- sobre una tabla sin GRANT no concede nada, y un GRANT sin política tampoco. Aquí se
-- concede el mínimo, y la política decide qué filas.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Punto de partida: revocar todo
-- -----------------------------------------------------------------------------
revoke all on all tables    in schema public from anon, authenticated, qtpillo_worker;
revoke all on all sequences in schema public from anon, authenticated, qtpillo_worker;
revoke all on all functions in schema public from anon, authenticated;

grant usage on schema public to anon, authenticated, qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 2. Catálogos de lectura pública
-- -----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'avisos_legales','infracciones','infraccion_literales','parametros_anuales',
    'valores_comparendo','ciudades','reglas_pico_placa','dias_no_habiles','modelos_ia',
    'claves_firma','senales_catalogo']
  loop
    execute format('grant select on public.%I to anon, authenticated, qtpillo_worker', t);
    execute format('grant insert, update on public.%I to authenticated', t);
  end loop;
end
$$;

-- -----------------------------------------------------------------------------
-- 3. Configuración
-- -----------------------------------------------------------------------------
grant select                 on public.configuraciones     to authenticated, qtpillo_worker;
grant insert, update         on public.configuraciones     to authenticated;
grant select                 on public.politicas_retencion to authenticated, qtpillo_worker;
grant insert, update         on public.politicas_retencion to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Identidad
-- -----------------------------------------------------------------------------
grant select, update on public.perfiles to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Núcleo probatorio
-- -----------------------------------------------------------------------------
grant select, insert         on public.reportes      to authenticated;
grant select, update         on public.reportes      to qtpillo_worker;
grant select, insert         on public.evidencias    to authenticated;
grant select, insert, update on public.evidencias    to qtpillo_worker;
grant select                 on public.sellos_tiempo to authenticated;
grant select, insert, update on public.sellos_tiempo to qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 6. Análisis
-- -----------------------------------------------------------------------------
grant select                 on public.analisis             to authenticated;
grant select, update         on public.analisis             to qtpillo_worker;
grant select                 on public.analisis_etapas      to authenticated;
grant select, insert, update on public.analisis_etapas      to qtpillo_worker;
grant select                 on public.senales_antifraude   to authenticated;
grant select, insert         on public.senales_antifraude   to qtpillo_worker;
grant select                 on public.scores               to authenticated;
grant select, insert         on public.scores               to qtpillo_worker;
grant select                 on public.clasificaciones      to authenticated;
grant select, insert         on public.clasificaciones      to qtpillo_worker;
grant select                 on public.vehiculos_reporte    to authenticated;
grant select, insert, update on public.vehiculos_reporte    to qtpillo_worker;
grant select                 on public.contexto_reporte     to authenticated;
grant select, insert, update on public.contexto_reporte     to qtpillo_worker;
grant select                 on public.evidencia_embeddings to authenticated;
grant select, insert         on public.evidencia_embeddings to qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 7. Decisión, custodia y auditoría
-- -----------------------------------------------------------------------------
grant select, insert on public.decisiones       to authenticated;
grant select         on public.custodia_eventos to authenticated;
grant select, insert on public.custodia_eventos to qtpillo_worker;
grant select, insert on public.auditoria_log    to authenticated;
grant insert         on public.auditoria_log    to qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 8. Operación y calibración
-- -----------------------------------------------------------------------------
grant select, insert, update, delete on public.dataset_muestras     to authenticated;
grant select, insert, update         on public.dataset_muestras     to qtpillo_worker;
grant select, insert, update         on public.clientes_integracion to authenticated;
grant select, insert, update         on public.calibraciones        to authenticated;
grant select, insert, update         on public.calibracion_senales  to authenticated;

-- -----------------------------------------------------------------------------
-- 9. Vistas
-- -----------------------------------------------------------------------------
-- INC-41: las vistas de métricas se conceden a V, A y W. El worker las lee para
-- autoevaluar sus corridas, y ese acceso es legítimo. Heredan la RLS de las tablas base.
grant select on public.v_metricas_fraude        to authenticated, qtpillo_worker;
grant select on public.v_metricas_clasificacion to authenticated, qtpillo_worker;
grant select on public.v_metricas_ocr           to authenticated, qtpillo_worker;
grant select on public.v_metricas_guardrails    to authenticated, qtpillo_worker;
grant select on public.v_latencias_etapas       to authenticated, qtpillo_worker;
grant select on public.v_integridad_cadena      to authenticated, qtpillo_worker;
grant select on public.v_trazabilidad           to authenticated, qtpillo_worker;
grant select on public.v_calibracion_vigente    to authenticated, qtpillo_worker;
grant select on public.v_mis_reportes           to authenticated;

-- -----------------------------------------------------------------------------
-- 10. Secuencias y colas
-- -----------------------------------------------------------------------------
grant usage on sequence public.numero_expediente_seq to qtpillo_worker;

-- pgmq no es una tabla de negocio: se controla con GRANT, no con RLS.
grant usage on schema pgmq to qtpillo_worker;
grant execute on all functions in schema pgmq to qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 11. Funciones: re-concesión explícita tras el revoke en bloque del paso 1
-- -----------------------------------------------------------------------------
-- INC-55: el `revoke all on all functions ... from anon, authenticated` del paso 1
-- se lleva por delante los GRANT que hicieron los lotes anteriores, incluidos los de
-- app_rol() y app_es_validador(). Sin volver a concederlos, TODA política RLS que los
-- invoca falla con «permiso denegado a la función», y el sistema queda inutilizable
-- para los roles de cliente. Este bloque es el que cierra el deny-by-default: primero
-- se revoca todo, y aquí se concede exactamente el mínimo.

-- Helpers de las políticas: los necesita cualquiera que consulte una tabla con RLS.
grant execute on function public.app_rol()           to authenticated, qtpillo_worker;
grant execute on function public.app_es_validador()  to authenticated, qtpillo_worker;
grant execute on function public.app_es_anonimo()    to authenticated, qtpillo_worker;

-- Verificación de la cadena: la puede llamar cualquiera, con o sin sesión.
grant execute on function public.verificar_cadena(uuid)              to anon, authenticated, qtpillo_worker;
grant execute on function public.custodia_hash_canonico(jsonb)       to anon, authenticated, qtpillo_worker;
grant execute on function public.custodia_payload_valido(jsonb)      to anon, authenticated, qtpillo_worker;

-- Solo el worker.
grant execute on function public.config_vigente(text)                       to qtpillo_worker;
grant execute on function public.buscar_near_duplicates(uuid, real, integer) to qtpillo_worker;
grant execute on function public.autenticar_cliente_integracion(text)       to qtpillo_worker;
grant execute on function public.firmar_evento(bigint, uuid, bytea)         to qtpillo_worker;
grant execute on function public.emitir_custodia(uuid, public.accion_custodia,
      public.actor_tipo, uuid, text, uuid, jsonb)                           to qtpillo_worker;

-- NO se conceden aquí `crear_reporte`, `registrar_acceso_evidencia`,
-- `verificar_expediente`, `reintentar_analisis` ni `cancelar_analisis`: todavía no
-- existen en este punto del orden (nacen en los lotes 08 y 09, después de este archivo).
-- Precisamente por eso el revoke en bloque del paso 1 NO las alcanza, y los GRANT que
-- hacen sus propias migraciones son los definitivos.

-- Lo que NO se concede a nadie, y es deliberado:
--   vault_secreto()        -> solo postgres: es la puerta a los secretos
--   ejecutar_retencion()   -> solo pg_cron: es un proceso destructivo e irreversible
--   reconciliar_retencion(), encolar_sellos_pendientes(), ping_actividad() -> solo pg_cron
--   asignar_numero_expediente() -> solo el trigger de transición de estado

-- -----------------------------------------------------------------------------
-- 12. Privilegios por defecto para objetos futuros
-- -----------------------------------------------------------------------------
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on functions from public;
