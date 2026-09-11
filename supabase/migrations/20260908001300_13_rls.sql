-- =============================================================================
-- QTPillo · lote 13 · Row Level Security
-- Fuente: docs/arquitectura/modelo-datos.md (matriz rol × tabla × operación)
-- Depende de: todas las tablas (lotes 04-12) y los helpers app_rol/app_es_validador/
--             app_es_anonimo (lote 03)
-- Idempotente: sí (drop policy if exists antes de cada create policy)
-- =============================================================================
-- DENY-BY-DEFAULT: RLS habilitada en las 35 tablas (26 de public + 9 de antifraude).
-- Una celda vacía de la matriz significa DENEGADO: no existe política, y sin política
-- la RLS deniega. La ausencia es la regla, no un olvido.
--
-- NO se aplica `force row level security` en custodia_eventos, decisiones ni evidencias,
-- y el motivo es técnico:
--   * FORCE somete al OWNER de la tabla a la RLS. Todas las funciones emisoras
--     (emitir_custodia, decisiones_aplicar, ejecutar_retencion, reconciliar_retencion,
--     tomar_analisis) son SECURITY DEFINER con owner postgres. Si postgres NO tiene
--     BYPASSRLS, FORCE las rompe: la cadena de custodia dejaría de poder escribirse.
--   * Si postgres SÍ tiene BYPASSRLS (el caso en Supabase), FORCE es decorativo:
--     BYPASSRLS gana sobre FORCE, así que no protege de nada.
--   * En ambos escenarios la protección REAL la dan los triggers custodia_inmutable,
--     abortar_mutacion y evidencias_write_once, que se disparan para TODO rol,
--     incluido el owner y incluido un rol con BYPASSRLS, que es precisamente lo
--     que FORCE no consigue.
-- Verificación en el primer apply:
--     select rolname, rolbypassrls from pg_roles where rolname in ('postgres','qtpillo_worker');
--
-- Frontera entre esquemas: `antifraude` decide cómo se mide el fraude (qué se mide es
-- público; cuánto pesa y qué salió, no); `public` decide cómo ese resultado se
-- identifica, persiste, protege, audita, retiene y conecta con el expediente.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Habilitar RLS en las 35 tablas, por (esquema, tabla)
-- -----------------------------------------------------------------------------
do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('public',     'perfiles'),
      ('public',     'avisos_legales'),
      ('public',     'infracciones'),
      ('public',     'infraccion_literales'),
      ('public',     'parametros_anuales'),
      ('public',     'valores_comparendo'),
      ('public',     'ciudades'),
      ('public',     'reglas_pico_placa'),
      ('public',     'dias_no_habiles'),
      ('public',     'modelos_ia'),
      ('public',     'configuraciones'),
      ('public',     'politicas_retencion'),
      ('public',     'reportes'),
      ('public',     'evidencias'),
      ('public',     'sellos_tiempo'),
      ('public',     'analisis'),
      ('public',     'analisis_etapas'),
      ('public',     'clasificaciones'),
      ('public',     'vehiculos_reporte'),
      ('public',     'contexto_reporte'),
      ('public',     'decisiones'),
      ('public',     'custodia_eventos'),
      ('public',     'auditoria_log'),
      ('public',     'claves_firma'),
      ('public',     'dataset_muestras'),
      ('public',     'clientes_integracion'),
      ('antifraude', 'senales_catalogo'),
      ('antifraude', 'perfiles_ejecucion'),
      ('antifraude', 'perfil_modelos'),
      ('antifraude', 'calibraciones'),
      ('antifraude', 'calibracion_senales'),
      ('antifraude', 'senales_antifraude'),
      ('antifraude', 'scores_evidencia'),
      ('antifraude', 'scores'),
      ('antifraude', 'evidencia_embeddings')
    ) as v(esquema, tabla)
  loop
    execute format('alter table %I.%I enable row level security', t.esquema, t.tabla);
  end loop;
end
$$;

-- -----------------------------------------------------------------------------
-- 2. Catálogos de lectura pública
-- -----------------------------------------------------------------------------
-- SELECT para todo el mundo (incluido anon): la explicabilidad de L15/L16 y el debido
-- proceso de L03 llegan hasta el ciudadano y el verificador anónimo. Escritura: solo
-- administrador. antifraude.senales_catalogo entra aquí porque QUÉ se mide es público;
-- cuánto pesa (perfiles) y qué salió (scores) no lo es.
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
    execute format('drop policy if exists %I on %I.%I', t.tabla || '_select_publico', t.esquema, t.tabla);
    execute format(
      'create policy %I on %I.%I for select to anon, authenticated, qtpillo_worker, qtpillo_api using (true)',
      t.tabla || '_select_publico', t.esquema, t.tabla);

    execute format('drop policy if exists %I on %I.%I', t.tabla || '_insert_admin', t.esquema, t.tabla);
    execute format(
      'create policy %I on %I.%I for insert to authenticated '
      'with check ((select public.app_rol()) = ''administrador'')',
      t.tabla || '_insert_admin', t.esquema, t.tabla);

    execute format('drop policy if exists %I on %I.%I', t.tabla || '_update_admin', t.esquema, t.tabla);
    execute format(
      'create policy %I on %I.%I for update to authenticated '
      'using ((select public.app_rol()) = ''administrador'') '
      'with check ((select public.app_rol()) = ''administrador'')',
      t.tabla || '_update_admin', t.esquema, t.tabla);
    -- Sin política DELETE: los expedientes históricos dependen de estas filas por FK.
  end loop;
end
$$;

-- -----------------------------------------------------------------------------
-- 3. Configuración sensible: pesos, umbrales, perfiles y políticas de retención
-- -----------------------------------------------------------------------------
-- Los umbrales son información sensible frente al fraude (L23): una sesión ANÓNIMA
-- de Auth no los ve, y el público sin sesión tampoco.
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

-- El UPDATE de administrador es PLENO, sin restricción de columnas: los plazos están
-- pendientes de confirmación jurídica y ajustarlos no puede exigir un despliegue.
drop policy if exists politicas_retencion_update_admin on public.politicas_retencion;
create policy politicas_retencion_update_admin on public.politicas_retencion
  for update to authenticated
  using ((select public.app_rol()) = 'administrador')
  with check ((select public.app_rol()) = 'administrador');

-- El perfil de ejecución es la combinación aprobada de pesos, umbrales, bandas y
-- modelos: lo lee el worker (es su ÚNICA lectura de configuración) y el backoffice
-- con cuenta real. Una sesión anónima no lo ve por la misma razón que no ve
-- configuraciones. Solo administrador lo crea o cambia de estado.
do $$
declare
  t text;
begin
  foreach t in array array['perfiles_ejecucion','perfil_modelos'] loop
    execute format('drop policy if exists %I on antifraude.%I', t || '_select_cuenta', t);
    execute format(
      'create policy %I on antifraude.%I for select to authenticated, qtpillo_worker '
      'using (not public.app_es_anonimo())',
      t || '_select_cuenta', t);

    execute format('drop policy if exists %I on antifraude.%I', t || '_insert_admin', t);
    execute format(
      'create policy %I on antifraude.%I for insert to authenticated '
      'with check ((select public.app_rol()) = ''administrador'')',
      t || '_insert_admin', t);

    execute format('drop policy if exists %I on antifraude.%I', t || '_update_admin', t);
    execute format(
      'create policy %I on antifraude.%I for update to authenticated '
      'using ((select public.app_rol()) = ''administrador'') '
      'with check ((select public.app_rol()) = ''administrador'')',
      t || '_update_admin', t);
    -- Sin DELETE: un perfil que ya corrió es citado por antifraude.scores; se retira.
  end loop;
end
$$;

-- -----------------------------------------------------------------------------
-- 4. perfiles
-- -----------------------------------------------------------------------------
drop policy if exists perfiles_select_propio on public.perfiles;
create policy perfiles_select_propio on public.perfiles
  for select to authenticated using (id = (select auth.uid()));

drop policy if exists perfiles_select_backoffice on public.perfiles;
create policy perfiles_select_backoffice on public.perfiles
  for select to authenticated using ((select public.app_es_validador()));

-- El ciudadano solo cambia su alias; trg_perfiles_rol bloquea la autopromoción.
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
-- Sin política INSERT: la fila solo nace por trg_auth_users_perfil.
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

-- El administrador NO tiene UPDATE sobre reportes. Devolver es insertar en decisiones.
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
-- Join POLIMÓRFICO explícito: objetivo_id no tiene FK, así que el discriminante
-- objetivo_tipo es el que elige la rama.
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

-- El worker consulta directamente los sellos pendientes: no hay cola aparte para ellos.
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

-- INSERT de la corrida v1: crear_reporte() es SECURITY INVOKER (para que las políticas
-- del ciudadano se apliquen de verdad sobre reportes y evidencias) y hace
-- `insert into public.analisis` con la sesión del ciudadano. Sin esta política, con RLS
-- activa, la ingesta entera fallaría en su último paso. La política describe EXACTAMENTE
-- la fila que crear_reporte() inserta —versión 1, recién nacida, con los valores por
-- defecto de cola— y nada más: por PostgREST nadie puede usarla para reencolar una
-- corrida, adelantarla en la cola, fijarle un perfil o inflarle los intentos.
-- Las corridas N+1 (al devolver) las crea decisiones_aplicar (SECURITY DEFINER) y no
-- pasan por aquí.
drop policy if exists analisis_insert_propio on public.analisis;
create policy analisis_insert_propio on public.analisis
  for insert to authenticated with check (
    version = 1
    and estado = 'pendiente'
    and intento = 0
    and prioridad = 100
    and perfil_ejecucion_id is null
    and exists (
      select 1 from public.reportes r
       where r.id = analisis.reporte_id and r.autor_id = (select auth.uid())));

-- El worker NO tiene política INSERT ni UPDATE directo de estado: toma, late, reintenta
-- y cancela por las funciones SECURITY DEFINER del lote 16, que son las que hacen
-- cumplir la máquina de estados. El UPDATE que sí conserva es para los campos de
-- telemetría de la corrida (pipeline_version, origen_dato, worker_id).
drop policy if exists analisis_update_worker on public.analisis;
create policy analisis_update_worker on public.analisis
  for update to qtpillo_worker using (true) with check (true);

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
-- 9. antifraude: señales, scores por evidencia, scores y embeddings
-- -----------------------------------------------------------------------------
-- El ciudadano NO las lee. El desglose señal por señal ES el score: la suma de
-- contribucion lo reproduce. Darle SELECT al autor anularía en la práctica la decisión
-- de no mostrárselo, porque por PostgREST le bastaría una consulta directa.
-- Append-only: sin UPDATE ni DELETE para nadie. Una señal o un score registrado no
-- se corrige, se recalcula en una corrida nueva.
do $$
declare
  t text;
begin
  foreach t in array array['senales_antifraude','scores_evidencia','scores','evidencia_embeddings'] loop
    execute format('drop policy if exists %I on antifraude.%I', t || '_select_backoffice', t);
    execute format(
      'create policy %I on antifraude.%I for select to authenticated '
      'using ((select public.app_es_validador()))',
      t || '_select_backoffice', t);

    execute format('drop policy if exists %I on antifraude.%I', t || '_select_worker', t);
    execute format(
      'create policy %I on antifraude.%I for select to qtpillo_worker using (true)',
      t || '_select_worker', t);

    execute format('drop policy if exists %I on antifraude.%I', t || '_insert_worker', t);
    execute format(
      'create policy %I on antifraude.%I for insert to qtpillo_worker with check (true)',
      t || '_insert_worker', t);
  end loop;
end
$$;
-- Los vectores, además, en conjunto permiten inferencias sobre evidencias ajenas y son
-- la superficie de ataque de la búsqueda de duplicados: por eso tampoco los ve el autor.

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
-- 11. vehiculos_reporte y contexto_reporte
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

-- -----------------------------------------------------------------------------
-- 12. decisiones — validador Y administrador solo firman a su propio nombre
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
-- El worker NO aparece: ninguna IA decide.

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
-- Sin política INSERT para authenticated, y no hace falta: el ciudadano escribe en la
-- cadena únicamente a través de emitir_custodia(), que es SECURITY DEFINER (owner
-- postgres) y no está sujeta a esta RLS. anon llega a la cadena SOLO por
-- verificar_expediente() (SECURITY DEFINER, sin datos personales).

-- El validador solo ve actividad ligada a expedientes, nunca el log administrativo.
drop policy if exists auditoria_log_select_validador on public.auditoria_log;
create policy auditoria_log_select_validador on public.auditoria_log
  for select to authenticated using (
    (select public.app_rol()) = 'validador' and reporte_id is not null);

drop policy if exists auditoria_log_select_admin on public.auditoria_log;
create policy auditoria_log_select_admin on public.auditoria_log
  for select to authenticated using ((select public.app_rol()) = 'administrador');

-- Un JWT con is_anonymous=true NO puede escribir en el log.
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

-- Invisible incluso para el validador. El worker jamás lee api_key_hash: compara
-- dentro de la función.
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
-- 15. antifraude.calibraciones y antifraude.calibracion_senales
-- -----------------------------------------------------------------------------
-- El worker NO las lee: no necesita saber cómo se calibró, solo aplicar el perfil
-- vigente, que obtiene con antifraude.perfil_vigente(). El validador sí, para poder
-- explicarle a un impugnante de dónde sale un umbral.
do $$
declare
  t text;
begin
  foreach t in array array['calibraciones','calibracion_senales'] loop
    execute format('drop policy if exists %I on antifraude.%I', t || '_select_backoffice', t);
    execute format(
      'create policy %I on antifraude.%I for select to authenticated '
      'using ((select public.app_es_validador()))',
      t || '_select_backoffice', t);

    execute format('drop policy if exists %I on antifraude.%I', t || '_insert_admin', t);
    execute format(
      'create policy %I on antifraude.%I for insert to authenticated '
      'with check ((select public.app_rol()) = ''administrador'')',
      t || '_insert_admin', t);

    execute format('drop policy if exists %I on antifraude.%I', t || '_update_admin', t);
    execute format(
      'create policy %I on antifraude.%I for update to authenticated '
      'using ((select public.app_rol()) = ''administrador'') '
      'with check ((select public.app_rol()) = ''administrador'')',
      t || '_update_admin', t);
  end loop;
end
$$;

-- -----------------------------------------------------------------------------
-- 16. Rol de servicio de la API y del MCP (qtpillo_api): lectura del expediente
-- -----------------------------------------------------------------------------
-- Las operaciones con usuario detrás usan el JWT del usuario y las políticas de arriba.
-- Estas cubren lo que la API y el MCP hacen SIN usuario: servir un expediente o un
-- listado a un cliente de integración autenticado por api key, firmar eventos y auditar.
-- Solo SELECT; la única escritura es auditoria_log. La minimización (placa enmascarada,
-- sin autor) la aplica el código de packages/dominio sobre lo que estas políticas dejan ver.
do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('public','reportes'),           ('public','evidencias'),        ('public','sellos_tiempo'),
      ('public','analisis'),           ('public','analisis_etapas'),   ('public','clasificaciones'),
      ('public','vehiculos_reporte'),  ('public','contexto_reporte'),  ('public','decisiones'),
      ('public','custodia_eventos'),   ('public','perfiles'),
      ('antifraude','scores'),         ('antifraude','scores_evidencia'),
      ('antifraude','senales_antifraude')
    ) as v(esquema, tabla)
  loop
    execute format('drop policy if exists %I on %I.%I', t.tabla || '_select_api', t.esquema, t.tabla);
    execute format('create policy %I on %I.%I for select to qtpillo_api using (true)',
                   t.tabla || '_select_api', t.esquema, t.tabla);
  end loop;
end
$$;

drop policy if exists auditoria_log_insert_api on public.auditoria_log;
create policy auditoria_log_insert_api on public.auditoria_log
  for insert to qtpillo_api with check (true);

drop policy if exists auditoria_log_select_api on public.auditoria_log;
create policy auditoria_log_select_api on public.auditoria_log
  for select to qtpillo_api using (true);
