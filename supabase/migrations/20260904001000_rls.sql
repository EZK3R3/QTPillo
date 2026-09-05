-- =============================================================================
-- QTPillo · lote 06 · Row Level Security
-- Fuente: docs/arquitectura/modelo-datos.md §7 (matriz rol × tabla × operación) · §15.10
-- Depende de: todas las tablas (lotes 02-05) y los helpers app_rol/app_es_validador/
--             app_es_anonimo (lote 01)
-- Idempotente: sí (drop policy if exists antes de cada create policy)
-- =============================================================================
-- P7 DENY-BY-DEFAULT: RLS habilitada en las 32 tablas. Una celda vacía de la matriz
-- de §7.2 significa DENEGADO — no existe política, y sin política la RLS deniega.
-- La ausencia es la regla, no un olvido.
--
-- INC-52 (detectado al escribir el SQL): §7.4 e INC-42 pedían `force row level
-- security` en custodia_eventos, decisiones y evidencias. NO se aplica, y el motivo
-- es técnico, no de comodidad:
--   * FORCE somete al OWNER de la tabla a la RLS. Todas nuestras funciones emisoras
--     (emitir_custodia, decisiones_aplicar, ejecutar_retencion, reconciliar_retencion)
--     son SECURITY DEFINER con owner postgres. Si postgres NO tiene BYPASSRLS, FORCE
--     las rompe: la cadena de custodia dejaría de poder escribirse.
--   * Si postgres SÍ tiene BYPASSRLS (el caso en Supabase), FORCE es decorativo:
--     BYPASSRLS gana sobre FORCE, así que no protege de nada.
--   * En ambos escenarios la protección REAL la dan los triggers custodia_inmutable,
--     abortar_mutacion y evidencias_write_once, que se disparan para TODO rol,
--     incluido el owner y incluido un rol con BYPASSRLS — que es precisamente lo
--     que FORCE no consigue.
-- Verificación pendiente en el primer apply:
--     select rolname, rolbypassrls from pg_roles where rolname in ('postgres','qtpillo_worker');
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Habilitar RLS en las 32 tablas
-- -----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'perfiles','avisos_legales','infracciones','infraccion_literales','parametros_anuales',
    'valores_comparendo','ciudades','reglas_pico_placa','dias_no_habiles','modelos_ia',
    'configuraciones','politicas_retencion','reportes','evidencias','sellos_tiempo',
    'analisis','analisis_etapas','senales_antifraude','scores','clasificaciones',
    'vehiculos_reporte','contexto_reporte','evidencia_embeddings','decisiones',
    'custodia_eventos','auditoria_log','claves_firma','dataset_muestras',
    'clientes_integracion','senales_catalogo','calibraciones','calibracion_senales']
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end
$$;

-- -----------------------------------------------------------------------------
-- 2. Catálogos de lectura pública
-- -----------------------------------------------------------------------------
-- SELECT para todo el mundo (incluido anon): la explicabilidad de L15/L16 y el debido
-- proceso de L03 llegan hasta el ciudadano y el verificador anónimo. Escritura: solo A.
do $$
declare
  t text;
begin
  foreach t in array array[
    'avisos_legales','infracciones','infraccion_literales','parametros_anuales',
    'valores_comparendo','ciudades','reglas_pico_placa','dias_no_habiles','modelos_ia',
    'claves_firma','senales_catalogo']
  loop
    execute format('drop policy if exists %I on public.%I', t || '_select_publico', t);
    execute format(
      'create policy %I on public.%I for select to anon, authenticated, qtpillo_worker using (true)',
      t || '_select_publico', t);

    execute format('drop policy if exists %I on public.%I', t || '_insert_admin', t);
    execute format(
      'create policy %I on public.%I for insert to authenticated '
      'with check ((select public.app_rol()) = ''administrador'')',
      t || '_insert_admin', t);

    execute format('drop policy if exists %I on public.%I', t || '_update_admin', t);
    execute format(
      'create policy %I on public.%I for update to authenticated '
      'using ((select public.app_rol()) = ''administrador'') '
      'with check ((select public.app_rol()) = ''administrador'')',
      t || '_update_admin', t);
    -- Sin política DELETE: los expedientes históricos dependen de estas filas por FK.
  end loop;
end
$$;

-- -----------------------------------------------------------------------------
-- 3. Configuración sensible: pesos, umbrales y políticas de retención
-- -----------------------------------------------------------------------------
-- Los umbrales son información sensible frente al fraude (L23): una sesión ANÓNIMA
-- de Auth no los ve (C01-E3), y el público sin sesión tampoco.
drop policy if exists configuraciones_select_cuenta on public.configuraciones;
create policy configuraciones_select_cuenta on public.configuraciones
  for select to authenticated, qtpillo_worker
  using (not public.app_es_anonimo());

drop policy if exists configuraciones_insert_admin on public.configuraciones;
create policy configuraciones_insert_admin on public.configuraciones
  for insert to authenticated
  with check ((select public.app_rol()) = 'administrador');

drop policy if exists configuraciones_update_admin on public.configuraciones;
create policy configuraciones_update_admin on public.configuraciones
  for update to authenticated
  using ((select public.app_rol()) = 'administrador')
  with check ((select public.app_rol()) = 'administrador');

drop policy if exists politicas_retencion_select_cuenta on public.politicas_retencion;
create policy politicas_retencion_select_cuenta on public.politicas_retencion
  for select to authenticated, qtpillo_worker
  using (not public.app_es_anonimo());

drop policy if exists politicas_retencion_insert_admin on public.politicas_retencion;
create policy politicas_retencion_insert_admin on public.politicas_retencion
  for insert to authenticated
  with check ((select public.app_rol()) = 'administrador');

-- INC-13: aquí el UPDATE de A es PLENO, sin restricción de columnas: los plazos son
-- [DEFAULT] pendientes de confirmación jurídica y ajustarlos no puede exigir un despliegue.
drop policy if exists politicas_retencion_update_admin on public.politicas_retencion;
create policy politicas_retencion_update_admin on public.politicas_retencion
  for update to authenticated
  using ((select public.app_rol()) = 'administrador')
  with check ((select public.app_rol()) = 'administrador');

-- -----------------------------------------------------------------------------
-- 4. perfiles
-- -----------------------------------------------------------------------------
drop policy if exists perfiles_select_propio on public.perfiles;
create policy perfiles_select_propio on public.perfiles
  for select to authenticated using (id = (select auth.uid()));

drop policy if exists perfiles_select_backoffice on public.perfiles;
create policy perfiles_select_backoffice on public.perfiles
  for select to authenticated using ((select public.app_es_validador()));

-- El ciudadano solo cambia su alias; trg_perfiles_rol bloquea la autopromoción (C01-E2).
drop policy if exists perfiles_update_propio on public.perfiles;
create policy perfiles_update_propio on public.perfiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

drop policy if exists perfiles_update_admin on public.perfiles;
create policy perfiles_update_admin on public.perfiles
  for update to authenticated
  using ((select public.app_rol()) = 'administrador')
  with check ((select public.app_rol()) = 'administrador');
-- Sin política INSERT: la fila solo nace por trg_auth_users_perfil (C01-E1).
-- Sin política DELETE: solo el CASCADE desde auth.users.

-- -----------------------------------------------------------------------------
-- 5. reportes
-- -----------------------------------------------------------------------------
drop policy if exists reportes_select_propio on public.reportes;
create policy reportes_select_propio on public.reportes
  for select to authenticated using (autor_id = (select auth.uid()));

drop policy if exists reportes_select_backoffice on public.reportes;
create policy reportes_select_backoffice on public.reportes
  for select to authenticated using ((select public.app_es_validador()));

drop policy if exists reportes_select_worker on public.reportes;
create policy reportes_select_worker on public.reportes
  for select to qtpillo_worker using (true);

-- El ciudadano nunca inserta directamente: pasa por crear_reporte(), que es SECURITY
-- INVOKER precisamente para que esta política se aplique de verdad.
drop policy if exists reportes_insert_propio on public.reportes;
create policy reportes_insert_propio on public.reportes
  for insert to authenticated with check (autor_id = (select auth.uid()));

-- INC-15: A ya NO tiene UPDATE sobre reportes. Devolver es insertar en decisiones.
drop policy if exists reportes_update_worker on public.reportes;
create policy reportes_update_worker on public.reportes
  for update to qtpillo_worker using (true) with check (true);
-- Sin política DELETE para nadie: «borrar» es purgado_en + estado purgado.

-- -----------------------------------------------------------------------------
-- 6. evidencias
-- -----------------------------------------------------------------------------
drop policy if exists evidencias_select_propio on public.evidencias;
create policy evidencias_select_propio on public.evidencias
  for select to authenticated using (exists (
    select 1 from public.reportes r
     where r.id = evidencias.reporte_id and r.autor_id = (select auth.uid())));

drop policy if exists evidencias_select_backoffice on public.evidencias;
create policy evidencias_select_backoffice on public.evidencias
  for select to authenticated using ((select public.app_es_validador()));

drop policy if exists evidencias_select_worker on public.evidencias;
create policy evidencias_select_worker on public.evidencias
  for select to qtpillo_worker using (true);

-- El ciudadano solo inserta ORIGINALES de su propio reporte, y solo dentro de crear_reporte().
drop policy if exists evidencias_insert_propio on public.evidencias;
create policy evidencias_insert_propio on public.evidencias
  for insert to authenticated with check (
    tipo = 'original' and exists (
      select 1 from public.reportes r
       where r.id = evidencias.reporte_id and r.autor_id = (select auth.uid())));

drop policy if exists evidencias_insert_worker on public.evidencias;
create policy evidencias_insert_worker on public.evidencias
  for insert to qtpillo_worker
  with check (tipo in ('redactada','miniatura','mapa_forense'));

drop policy if exists evidencias_update_worker on public.evidencias;
create policy evidencias_update_worker on public.evidencias
  for update to qtpillo_worker using (true) with check (true);
-- El trigger evidencias_write_once acota qué columnas puede tocar realmente.

-- -----------------------------------------------------------------------------
-- 7. sellos_tiempo
-- -----------------------------------------------------------------------------
-- Join POLIMÓRFICO explícito (INC-36): objetivo_id no tiene FK, así que el
-- discriminante objetivo_tipo es el que elige la rama.
drop policy if exists sellos_tiempo_select_propio on public.sellos_tiempo;
create policy sellos_tiempo_select_propio on public.sellos_tiempo
  for select to authenticated using (
    (objetivo_tipo = 'expediente' and exists (
       select 1 from public.reportes r
        where r.id = sellos_tiempo.objetivo_id and r.autor_id = (select auth.uid())))
    or
    (objetivo_tipo = 'evidencia' and exists (
       select 1 from public.evidencias e
         join public.reportes r on r.id = e.reporte_id
        where e.id = sellos_tiempo.objetivo_id and r.autor_id = (select auth.uid()))));

drop policy if exists sellos_tiempo_select_backoffice on public.sellos_tiempo;
create policy sellos_tiempo_select_backoffice on public.sellos_tiempo
  for select to authenticated using ((select public.app_es_validador()));

drop policy if exists sellos_tiempo_select_worker on public.sellos_tiempo;
create policy sellos_tiempo_select_worker on public.sellos_tiempo
  for select to qtpillo_worker using (true);

drop policy if exists sellos_tiempo_insert_worker on public.sellos_tiempo;
create policy sellos_tiempo_insert_worker on public.sellos_tiempo
  for insert to qtpillo_worker with check (true);

drop policy if exists sellos_tiempo_update_worker on public.sellos_tiempo;
create policy sellos_tiempo_update_worker on public.sellos_tiempo
  for update to qtpillo_worker using (true) with check (true);

-- -----------------------------------------------------------------------------
-- 8. analisis y analisis_etapas
-- -----------------------------------------------------------------------------
drop policy if exists analisis_select_propio on public.analisis;
create policy analisis_select_propio on public.analisis
  for select to authenticated using (exists (
    select 1 from public.reportes r
     where r.id = analisis.reporte_id and r.autor_id = (select auth.uid())));

drop policy if exists analisis_select_backoffice on public.analisis;
create policy analisis_select_backoffice on public.analisis
  for select to authenticated using ((select public.app_es_validador()));

drop policy if exists analisis_select_worker on public.analisis;
create policy analisis_select_worker on public.analisis
  for select to qtpillo_worker using (true);

drop policy if exists analisis_update_worker on public.analisis;
create policy analisis_update_worker on public.analisis
  for update to qtpillo_worker using (true) with check (true);
-- Sin política INSERT para NINGÚN rol (INC-17): la v1 la crea crear_reporte() bajo la
-- política del ciudadano; la vN+1 la crea decisiones_aplicar (SECURITY DEFINER).

-- analisis_etapas: telemetría interna. El ciudadano NO la ve (L07).
drop policy if exists analisis_etapas_select_backoffice on public.analisis_etapas;
create policy analisis_etapas_select_backoffice on public.analisis_etapas
  for select to authenticated using ((select public.app_es_validador()));

drop policy if exists analisis_etapas_select_worker on public.analisis_etapas;
create policy analisis_etapas_select_worker on public.analisis_etapas
  for select to qtpillo_worker using (true);

drop policy if exists analisis_etapas_insert_worker on public.analisis_etapas;
create policy analisis_etapas_insert_worker on public.analisis_etapas
  for insert to qtpillo_worker with check (true);

drop policy if exists analisis_etapas_update_worker on public.analisis_etapas;
create policy analisis_etapas_update_worker on public.analisis_etapas
  for update to qtpillo_worker using (true) with check (true);

-- -----------------------------------------------------------------------------
-- 9. senales_antifraude y scores — el ciudadano NO las lee (D12 / INC-06 / INC-47)
-- -----------------------------------------------------------------------------
-- El desglose señal por señal ES el score: la suma de contribucion lo reproduce. Darle
-- SELECT al autor anulaba en la práctica la decisión de no mostrárselo, porque por
-- PostgREST le bastaba una consulta directa.
drop policy if exists senales_antifraude_select_backoffice on public.senales_antifraude;
create policy senales_antifraude_select_backoffice on public.senales_antifraude
  for select to authenticated using ((select public.app_es_validador()));

drop policy if exists senales_antifraude_select_worker on public.senales_antifraude;
create policy senales_antifraude_select_worker on public.senales_antifraude
  for select to qtpillo_worker using (true);

drop policy if exists senales_antifraude_insert_worker on public.senales_antifraude;
create policy senales_antifraude_insert_worker on public.senales_antifraude
  for insert to qtpillo_worker with check (true);
-- Append-only: sin UPDATE ni DELETE. Una señal registrada no se corrige, se recalcula.

drop policy if exists scores_select_backoffice on public.scores;
create policy scores_select_backoffice on public.scores
  for select to authenticated using ((select public.app_es_validador()));

drop policy if exists scores_select_worker on public.scores;
create policy scores_select_worker on public.scores
  for select to qtpillo_worker using (true);

drop policy if exists scores_insert_worker on public.scores;
create policy scores_insert_worker on public.scores
  for insert to qtpillo_worker with check (true);

-- -----------------------------------------------------------------------------
-- 10. clasificaciones — el autor las ve solo a partir de en_revision
-- -----------------------------------------------------------------------------
drop policy if exists clasificaciones_select_propio on public.clasificaciones;
create policy clasificaciones_select_propio on public.clasificaciones
  for select to authenticated using (exists (
    select 1 from public.reportes r
     where r.id = clasificaciones.reporte_id
       and r.autor_id = (select auth.uid())
       and r.estado in ('en_revision','aprobado','rechazado','devuelto','duplicado','purgado')));

drop policy if exists clasificaciones_select_backoffice on public.clasificaciones;
create policy clasificaciones_select_backoffice on public.clasificaciones
  for select to authenticated using ((select public.app_es_validador()));

drop policy if exists clasificaciones_select_worker on public.clasificaciones;
create policy clasificaciones_select_worker on public.clasificaciones
  for select to qtpillo_worker using (true);

drop policy if exists clasificaciones_insert_worker on public.clasificaciones;
create policy clasificaciones_insert_worker on public.clasificaciones
  for insert to qtpillo_worker with check (fuente in ('vlm','motor_reglas'));

-- -----------------------------------------------------------------------------
-- 11. vehiculos_reporte, contexto_reporte, evidencia_embeddings
-- -----------------------------------------------------------------------------
drop policy if exists vehiculos_reporte_select_propio on public.vehiculos_reporte;
create policy vehiculos_reporte_select_propio on public.vehiculos_reporte
  for select to authenticated using (exists (
    select 1 from public.reportes r
     where r.id = vehiculos_reporte.reporte_id and r.autor_id = (select auth.uid())));

drop policy if exists vehiculos_reporte_select_backoffice on public.vehiculos_reporte;
create policy vehiculos_reporte_select_backoffice on public.vehiculos_reporte
  for select to authenticated using ((select public.app_es_validador()));

drop policy if exists vehiculos_reporte_select_worker on public.vehiculos_reporte;
create policy vehiculos_reporte_select_worker on public.vehiculos_reporte
  for select to qtpillo_worker using (true);

drop policy if exists vehiculos_reporte_insert_worker on public.vehiculos_reporte;
create policy vehiculos_reporte_insert_worker on public.vehiculos_reporte
  for insert to qtpillo_worker with check (true);

drop policy if exists vehiculos_reporte_update_worker on public.vehiculos_reporte;
create policy vehiculos_reporte_update_worker on public.vehiculos_reporte
  for update to qtpillo_worker using (true) with check (true);

drop policy if exists contexto_reporte_select_propio on public.contexto_reporte;
create policy contexto_reporte_select_propio on public.contexto_reporte
  for select to authenticated using (exists (
    select 1 from public.reportes r
     where r.id = contexto_reporte.reporte_id and r.autor_id = (select auth.uid())));

drop policy if exists contexto_reporte_select_backoffice on public.contexto_reporte;
create policy contexto_reporte_select_backoffice on public.contexto_reporte
  for select to authenticated using ((select public.app_es_validador()));

drop policy if exists contexto_reporte_select_worker on public.contexto_reporte;
create policy contexto_reporte_select_worker on public.contexto_reporte
  for select to qtpillo_worker using (true);

drop policy if exists contexto_reporte_insert_worker on public.contexto_reporte;
create policy contexto_reporte_insert_worker on public.contexto_reporte
  for insert to qtpillo_worker with check (true);

-- Única tabla del bloque donde el UPDATE es normal: es derivada y recomputable.
drop policy if exists contexto_reporte_update_worker on public.contexto_reporte;
create policy contexto_reporte_update_worker on public.contexto_reporte
  for update to qtpillo_worker using (true) with check (true);

-- Los vectores NO se exponen al ciudadano: en conjunto permiten inferencias sobre
-- evidencias ajenas y son la superficie de ataque de la búsqueda de duplicados.
drop policy if exists evidencia_embeddings_select_backoffice on public.evidencia_embeddings;
create policy evidencia_embeddings_select_backoffice on public.evidencia_embeddings
  for select to authenticated using ((select public.app_es_validador()));

drop policy if exists evidencia_embeddings_select_worker on public.evidencia_embeddings;
create policy evidencia_embeddings_select_worker on public.evidencia_embeddings
  for select to qtpillo_worker using (true);

drop policy if exists evidencia_embeddings_insert_worker on public.evidencia_embeddings;
create policy evidencia_embeddings_insert_worker on public.evidencia_embeddings
  for insert to qtpillo_worker with check (true);

-- -----------------------------------------------------------------------------
-- 12. decisiones — INC-21: validador Y administrador solo firman a su propio nombre
-- -----------------------------------------------------------------------------
drop policy if exists decisiones_select_propio on public.decisiones;
create policy decisiones_select_propio on public.decisiones
  for select to authenticated using (exists (
    select 1 from public.reportes r
     where r.id = decisiones.reporte_id and r.autor_id = (select auth.uid())));

drop policy if exists decisiones_select_backoffice on public.decisiones;
create policy decisiones_select_backoffice on public.decisiones
  for select to authenticated using ((select public.app_es_validador()));

drop policy if exists decisiones_insert_validador on public.decisiones;
create policy decisiones_insert_validador on public.decisiones
  for insert to authenticated
  with check ((select public.app_es_validador()) and validador_id = (select auth.uid()));
-- W NO aparece: ninguna IA decide.

-- -----------------------------------------------------------------------------
-- 13. custodia_eventos y auditoria_log
-- -----------------------------------------------------------------------------
drop policy if exists custodia_eventos_select_propio on public.custodia_eventos;
create policy custodia_eventos_select_propio on public.custodia_eventos
  for select to authenticated using (exists (
    select 1 from public.reportes r
     where r.id = custodia_eventos.reporte_id and r.autor_id = (select auth.uid())));

drop policy if exists custodia_eventos_select_backoffice on public.custodia_eventos;
create policy custodia_eventos_select_backoffice on public.custodia_eventos
  for select to authenticated using ((select public.app_es_validador()));

drop policy if exists custodia_eventos_select_worker on public.custodia_eventos;
create policy custodia_eventos_select_worker on public.custodia_eventos
  for select to qtpillo_worker using (true);

drop policy if exists custodia_eventos_insert_worker on public.custodia_eventos;
create policy custodia_eventos_insert_worker on public.custodia_eventos
  for insert to qtpillo_worker with check (true);
-- anon llega a la cadena SOLO por verificar_expediente() (SECURITY DEFINER, sin PII).

-- El validador solo ve actividad ligada a expedientes, nunca el log administrativo.
drop policy if exists auditoria_log_select_validador on public.auditoria_log;
create policy auditoria_log_select_validador on public.auditoria_log
  for select to authenticated using (
    (select public.app_rol()) = 'validador' and reporte_id is not null);

drop policy if exists auditoria_log_select_admin on public.auditoria_log;
create policy auditoria_log_select_admin on public.auditoria_log
  for select to authenticated using ((select public.app_rol()) = 'administrador');

-- Un JWT con is_anonymous=true NO puede escribir en el log (C01-E3).
drop policy if exists auditoria_log_insert_cuenta on public.auditoria_log;
create policy auditoria_log_insert_cuenta on public.auditoria_log
  for insert to authenticated
  with check (actor_id = (select auth.uid()) and not public.app_es_anonimo());

drop policy if exists auditoria_log_insert_worker on public.auditoria_log;
create policy auditoria_log_insert_worker on public.auditoria_log
  for insert to qtpillo_worker with check (true);

-- -----------------------------------------------------------------------------
-- 14. dataset_muestras y clientes_integracion
-- -----------------------------------------------------------------------------
drop policy if exists dataset_muestras_select_backoffice on public.dataset_muestras;
create policy dataset_muestras_select_backoffice on public.dataset_muestras
  for select to authenticated using ((select public.app_es_validador()));

drop policy if exists dataset_muestras_select_worker on public.dataset_muestras;
create policy dataset_muestras_select_worker on public.dataset_muestras
  for select to qtpillo_worker using (true);

drop policy if exists dataset_muestras_insert_admin on public.dataset_muestras;
create policy dataset_muestras_insert_admin on public.dataset_muestras
  for insert to authenticated with check ((select public.app_rol()) = 'administrador');

drop policy if exists dataset_muestras_insert_worker on public.dataset_muestras;
create policy dataset_muestras_insert_worker on public.dataset_muestras
  for insert to qtpillo_worker with check (true);

drop policy if exists dataset_muestras_update_admin on public.dataset_muestras;
create policy dataset_muestras_update_admin on public.dataset_muestras
  for update to authenticated
  using ((select public.app_rol()) = 'administrador')
  with check ((select public.app_rol()) = 'administrador');

drop policy if exists dataset_muestras_update_worker on public.dataset_muestras;
create policy dataset_muestras_update_worker on public.dataset_muestras
  for update to qtpillo_worker using (true) with check (true);

-- ÚNICO DELETE de aplicación del modelo: retirar una muestra con licencia incompatible
-- o etiqueta inválida. Es material de evaluación, no expediente.
drop policy if exists dataset_muestras_delete_admin on public.dataset_muestras;
create policy dataset_muestras_delete_admin on public.dataset_muestras
  for delete to authenticated using ((select public.app_rol()) = 'administrador');

-- Invisible incluso para V. W jamás lee api_key_hash: compara dentro de la función.
drop policy if exists clientes_integracion_select_admin on public.clientes_integracion;
create policy clientes_integracion_select_admin on public.clientes_integracion
  for select to authenticated using ((select public.app_rol()) = 'administrador');

drop policy if exists clientes_integracion_insert_admin on public.clientes_integracion;
create policy clientes_integracion_insert_admin on public.clientes_integracion
  for insert to authenticated with check ((select public.app_rol()) = 'administrador');

drop policy if exists clientes_integracion_update_admin on public.clientes_integracion;
create policy clientes_integracion_update_admin on public.clientes_integracion
  for update to authenticated
  using ((select public.app_rol()) = 'administrador')
  with check ((select public.app_rol()) = 'administrador');

-- -----------------------------------------------------------------------------
-- 15. calibraciones y calibracion_senales (v3 §15.10)
-- -----------------------------------------------------------------------------
-- W NO las lee: el worker no necesita saber cómo se calibró, solo aplicar los umbrales
-- vigentes, que obtiene con config_vigente('umbrales_senales'). V sí, para poder
-- explicarle a un impugnante de dónde sale un umbral.
do $$
declare
  t text;
begin
  foreach t in array array['calibraciones','calibracion_senales'] loop
    execute format('drop policy if exists %I on public.%I', t || '_select_backoffice', t);
    execute format(
      'create policy %I on public.%I for select to authenticated '
      'using ((select public.app_es_validador()))',
      t || '_select_backoffice', t);

    execute format('drop policy if exists %I on public.%I', t || '_insert_admin', t);
    execute format(
      'create policy %I on public.%I for insert to authenticated '
      'with check ((select public.app_rol()) = ''administrador'')',
      t || '_insert_admin', t);

    execute format('drop policy if exists %I on public.%I', t || '_update_admin', t);
    execute format(
      'create policy %I on public.%I for update to authenticated '
      'using ((select public.app_rol()) = ''administrador'') '
      'with check ((select public.app_rol()) = ''administrador'')',
      t || '_update_admin', t);
  end loop;
end
$$;
