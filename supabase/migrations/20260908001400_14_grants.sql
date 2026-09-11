-- =============================================================================
-- QTPillo · lote 14 · privilegios (esquemas public y antifraude)
-- Fuente: docs/arquitectura/modelo-datos.md (deny-by-default)
-- Depende de: 13_rls, el rol qtpillo_worker (lote 03) y el esquema antifraude (lote 01)
-- Idempotente: sí
-- =============================================================================
-- Las políticas RLS y los GRANT son DOS capas independientes: una política permisiva
-- sobre una tabla sin GRANT no concede nada, y un GRANT sin política tampoco. Aquí se
-- concede el mínimo, y la política decide qué filas.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Punto de partida: revocar todo, en los dos esquemas
-- -----------------------------------------------------------------------------
revoke all on all tables    in schema public     from anon, authenticated, qtpillo_worker, qtpillo_api;
revoke all on all sequences in schema public     from anon, authenticated, qtpillo_worker, qtpillo_api;
revoke all on all functions in schema public     from anon, authenticated;
revoke all on all tables    in schema antifraude from anon, authenticated, qtpillo_worker, qtpillo_api;
revoke all on all sequences in schema antifraude from anon, authenticated, qtpillo_worker, qtpillo_api;
revoke all on all functions in schema antifraude from anon, authenticated;

grant usage on schema public     to anon, authenticated, qtpillo_worker, qtpillo_api;
grant usage on schema antifraude to anon, authenticated, qtpillo_worker, qtpillo_api;

-- -----------------------------------------------------------------------------
-- 2. Catálogos de lectura pública
-- -----------------------------------------------------------------------------
do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('public',     'avisos_legales'),
      ('public',     'infracciones'),
      ('public',     'infraccion_literales'),
      ('public',     'parametros_anuales'),
      ('public',     'valores_comparendo'),
      ('public',     'ciudades'),
      ('public',     'reglas_pico_placa'),
      ('public',     'dias_no_habiles'),
      ('public',     'modelos_ia'),
      ('public',     'claves_firma'),
      ('antifraude', 'senales_catalogo')
    ) as v(esquema, tabla)
  loop
    execute format('grant select on %I.%I to anon, authenticated, qtpillo_worker, qtpillo_api', t.esquema, t.tabla);
    execute format('grant insert, update on %I.%I to authenticated', t.esquema, t.tabla);
  end loop;
end
$$;

-- -----------------------------------------------------------------------------
-- 3. Configuración y perfiles de ejecución
-- -----------------------------------------------------------------------------
grant select                 on public.configuraciones            to authenticated, qtpillo_worker;
grant insert, update         on public.configuraciones            to authenticated;
grant select                 on public.politicas_retencion        to authenticated, qtpillo_worker;
grant insert, update         on public.politicas_retencion        to authenticated;
grant select                 on antifraude.perfiles_ejecucion     to authenticated, qtpillo_worker;
grant insert, update         on antifraude.perfiles_ejecucion     to authenticated;
grant select                 on antifraude.perfil_modelos         to authenticated, qtpillo_worker;
grant insert, update         on antifraude.perfil_modelos         to authenticated;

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
-- 6. Análisis (public) y resultados del motor (antifraude)
-- -----------------------------------------------------------------------------
-- INSERT en analisis para authenticated: lo necesita crear_reporte(), que es SECURITY
-- INVOKER y crea la corrida v1 con la sesión del ciudadano. La política
-- analisis_insert_propio (lote 13) acota la fila a la que crea la ingesta.
grant select, insert         on public.analisis                 to authenticated;
grant select, update         on public.analisis                 to qtpillo_worker;
grant select                 on public.analisis_etapas          to authenticated;
grant select, insert, update on public.analisis_etapas          to qtpillo_worker;
grant select                 on public.clasificaciones          to authenticated;
grant select, insert         on public.clasificaciones          to qtpillo_worker;
grant select                 on public.vehiculos_reporte        to authenticated;
grant select, insert, update on public.vehiculos_reporte        to qtpillo_worker;
grant select                 on public.contexto_reporte         to authenticated;
grant select, insert, update on public.contexto_reporte         to qtpillo_worker;

grant select                 on antifraude.senales_antifraude   to authenticated;
grant select, insert         on antifraude.senales_antifraude   to qtpillo_worker;
grant select                 on antifraude.scores_evidencia     to authenticated;
grant select, insert         on antifraude.scores_evidencia     to qtpillo_worker;
grant select                 on antifraude.scores               to authenticated;
grant select, insert         on antifraude.scores               to qtpillo_worker;
grant select                 on antifraude.evidencia_embeddings to authenticated;
grant select, insert         on antifraude.evidencia_embeddings to qtpillo_worker;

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
grant select, insert, update, delete on public.dataset_muestras         to authenticated;
grant select, insert, update         on public.dataset_muestras         to qtpillo_worker;
grant select, insert, update         on public.clientes_integracion     to authenticated;
grant select, insert, update         on antifraude.calibraciones        to authenticated;
grant select, insert, update         on antifraude.calibracion_senales  to authenticated;

-- -----------------------------------------------------------------------------
-- 9. Vistas
-- -----------------------------------------------------------------------------
-- Las vistas de métricas se conceden a validador, administrador y worker. El worker
-- las lee para autoevaluar sus corridas, y ese acceso es legítimo. Heredan la RLS de
-- las tablas base (security_invoker).
grant select on public.v_metricas_fraude          to authenticated, qtpillo_worker;
grant select on public.v_metricas_clasificacion   to authenticated, qtpillo_worker;
grant select on public.v_metricas_ocr             to authenticated, qtpillo_worker;
grant select on public.v_metricas_guardrails      to authenticated, qtpillo_worker;
grant select on public.v_latencias_etapas         to authenticated, qtpillo_worker;
grant select on public.v_integridad_cadena        to authenticated, qtpillo_worker;
grant select on public.v_cobertura_metricas       to authenticated, qtpillo_worker;
grant select on public.v_trazabilidad             to authenticated, qtpillo_worker;
grant select on antifraude.v_calibracion_vigente  to authenticated, qtpillo_worker;
grant select on public.v_mis_reportes             to authenticated;

-- -----------------------------------------------------------------------------
-- 10. Secuencias
-- -----------------------------------------------------------------------------
grant usage on sequence public.numero_expediente_seq to qtpillo_worker;
-- Las columnas identity (custodia_eventos.id, auditoria_log.id) no necesitan USAGE
-- sobre su secuencia: PostgreSQL omite esa comprobación para el nextval implícito de
-- una columna identity.

-- -----------------------------------------------------------------------------
-- 11. Funciones: re-concesión explícita tras el revoke en bloque del paso 1
-- -----------------------------------------------------------------------------
-- El `revoke all on all functions ... from anon, authenticated` del paso 1 se lleva
-- por delante los GRANT que hicieron los lotes anteriores, incluidos los de app_rol()
-- y app_es_validador(). Sin volver a concederlos, TODA política RLS que los invoca
-- falla con «permiso denegado a la función», y el sistema queda inutilizable para los
-- roles de cliente. Este bloque es el que cierra el deny-by-default: primero se revoca
-- todo, y aquí se concede exactamente el mínimo.

-- Helpers de las políticas: los necesita cualquiera que consulte una tabla con RLS.
grant execute on function public.app_rol()           to authenticated, qtpillo_worker;
grant execute on function public.app_es_validador()  to authenticated, qtpillo_worker;
grant execute on function public.app_es_anonimo()    to authenticated, qtpillo_worker;

-- Verificación de la cadena: la puede llamar cualquiera, con o sin sesión.
grant execute on function public.verificar_cadena(uuid)              to anon, authenticated, qtpillo_worker;
grant execute on function public.custodia_hash_canonico(jsonb)       to anon, authenticated, qtpillo_worker;
grant execute on function public.custodia_payload_valido(jsonb)      to anon, authenticated, qtpillo_worker;

-- El perfil vigente es la ÚNICA lectura de configuración del worker; el backoffice
-- (cuenta real, según su RLS) lo muestra. config_vigente(text) se conserva para
-- limites_captura.
grant execute on function antifraude.perfil_vigente()                to authenticated, qtpillo_worker;

-- Solo el worker.
grant execute on function public.config_vigente(text)                           to qtpillo_worker;
grant execute on function antifraude.buscar_near_duplicates(uuid, real, integer) to qtpillo_worker;
grant execute on function public.autenticar_cliente_integracion(text)           to qtpillo_worker;
grant execute on function public.firmar_evento(bigint, uuid, bytea)             to qtpillo_worker;
grant execute on function public.emitir_custodia(uuid, public.accion_custodia,
      public.actor_tipo, uuid, text, uuid, jsonb)                               to qtpillo_worker;

-- NO se conceden aquí `tomar_analisis`, `latir_analisis`, `reintentar_analisis`,
-- `marcar_analisis_incompleto`, `cancelar_analisis` (lote 16) ni `crear_reporte`,
-- `registrar_acceso_evidencia`, `verificar_expediente` (lote 18): todavía no existen
-- en este punto del orden. Precisamente por eso el revoke en bloque del paso 1 NO las
-- alcanza, y los GRANT que hacen sus propias migraciones son los definitivos.

-- Lo que NO se concede a nadie, y es deliberado:
--   vault_secreto()                 -> solo postgres: es la puerta a los secretos
--   ejecutar_retencion()            -> solo pg_cron: es un proceso destructivo e irreversible
--   reconciliar_retencion(), recuperar_analisis_colgados(), ping_actividad() -> solo pg_cron
--   asignar_numero_expediente()     -> solo el trigger de transición de estado
--   encolar_analisis()              -> solo el trigger AFTER INSERT de analisis

-- -----------------------------------------------------------------------------
-- 12. Privilegios por defecto para objetos futuros, en los dos esquemas
-- -----------------------------------------------------------------------------
alter default privileges in schema public     revoke all on tables    from anon, authenticated;
alter default privileges in schema public     revoke all on functions from public;
alter default privileges in schema antifraude revoke all on tables    from anon, authenticated;
alter default privileges in schema antifraude revoke all on functions from public;

-- -----------------------------------------------------------------------------
-- 13. Rol de servicio de la API y del MCP (qtpillo_api)
-- -----------------------------------------------------------------------------
-- Lectura del expediente y de las vistas, escritura solo en auditoria_log, y las funciones
-- que necesita: autenticar clientes, firmar eventos, verificar la cadena y registrar
-- accesos. Nada de INSERT/UPDATE sobre el expediente: eso va con el JWT del usuario.
do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('public','reportes'),           ('public','evidencias'),        ('public','sellos_tiempo'),
      ('public','analisis'),           ('public','analisis_etapas'),   ('public','clasificaciones'),
      ('public','vehiculos_reporte'),  ('public','contexto_reporte'),  ('public','decisiones'),
      ('public','custodia_eventos'),   ('public','perfiles'),          ('public','auditoria_log'),
      ('antifraude','scores'),         ('antifraude','scores_evidencia'),
      ('antifraude','senales_antifraude')
    ) as v(esquema, tabla)
  loop
    execute format('grant select on %I.%I to qtpillo_api', t.esquema, t.tabla);
  end loop;
end
$$;
grant insert on public.auditoria_log to qtpillo_api;

grant select on public.v_metricas_fraude, public.v_metricas_clasificacion, public.v_metricas_ocr,
                public.v_metricas_guardrails, public.v_latencias_etapas, public.v_integridad_cadena,
                public.v_cobertura_metricas, public.v_trazabilidad to qtpillo_api;

grant execute on function public.app_rol()                                     to qtpillo_api;
grant execute on function public.app_es_validador()                            to qtpillo_api;
grant execute on function public.app_es_anonimo()                              to qtpillo_api;
grant execute on function public.verificar_cadena(uuid)                        to qtpillo_api;
grant execute on function public.custodia_hash_canonico(jsonb)                 to qtpillo_api;
grant execute on function public.custodia_payload_valido(jsonb)                to qtpillo_api;
grant execute on function public.autenticar_cliente_integracion(text)          to qtpillo_api;
grant execute on function public.firmar_evento(bigint, uuid, bytea)            to qtpillo_api;
-- registrar_acceso_evidencia y verificar_expediente se conceden en el lote 18, donde nacen.
