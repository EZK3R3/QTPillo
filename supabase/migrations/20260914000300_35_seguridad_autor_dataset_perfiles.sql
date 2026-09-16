-- =============================================================================
-- QTPillo · lote 35 · visibilidad del autor, gobierno del dataset y publicación de perfiles
-- Fuente: docs/arquitectura/modelo-datos.md §5.3, §5.6, §5.8, §5.9, §6.4, §7, §11
-- Depende de: 03 (app_rol, app_es_validador), 07 (perfiles_ejecucion, perfil_vigente,
--             trg_perfiles_ejecucion_modelos), 10 (custodia_eventos), 13 (políticas),
--             18 (verificar_expediente), 25 (perfil_retirado_inmutable), 31 (ACL de
--             funciones), 33 (tablas y funciones dataset_*)
-- Idempotente: sí (enable row level security repetible, drop policy if exists +
--              create policy, create or replace function, revoke/grant explícitos)
-- =============================================================================
-- Qué garantiza:
--   1. El autor de un reporte lee de su cadena de custodia SOLO los hechos cuyo payload
--      no describe el análisis anti-fraude. La cadena, sus hashes y su verificación no
--      cambian: se restringe la visibilidad, no el dato.
--   2. Pesos, umbrales, bandas y perfiles de ejecución los leen validador, administrador
--      y el worker. Una cuenta ciudadana, con correo vinculado o anónima, no los ve.
--      limites_captura() sigue siendo la única puerta pública a configuraciones.
--   3. Las cinco tablas del gobierno del dataset tienen la RLS habilitada y lectura
--      limitada a validación/administración y worker; sus cuatro funciones SECURITY
--      DEFINER, que no comprueban el rol del llamante, no son ejecutables por clientes.
--   4. Publicar un perfil de ejecución es una sola llamada atómica.
--   5. verificar_expediente() publica la fecha de la decisión en hora de Bogotá.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. custodia_eventos: el autor ve siete acciones, sin el análisis
-- -----------------------------------------------------------------------------
-- Lista blanca por acción, no lista negra: una acción nueva del enum queda invisible
-- para el autor hasta que alguien decida lo contrario. Se comprobó el payload de cada
-- una (lotes 06, 10, 11, 16):
--   reporte_creado      aviso_legal_id, ciudad_id, origen_captura
--   evidencia_recibida  orden, sha256, tamano_bytes, hash_cliente_presente
--   analisis_encolado   version, perfil_id (identificador opaco; el perfil no es legible)
--   analisis_iniciado   version, intento, error_codigo
--   analisis_completado version, intento, error_codigo
--   estado_cambiado     de, a (el mismo estado que el autor ya ve en reportes)
--   decision_registrada decision_id, accion, codigo_confirmado, literal_confirmado,
--                       categoria, score_id (identificador opaco), via, hash_motivo
-- Además, evidencia_accedida SOLO cuando el actor es el propio autor (actor_tipo
-- ciudadano y actor_id = auth.uid(), que custodia_encadenar fija desde la sesión): es
-- el registro de sus propias descargas de derivadas (evidencia_id, tipo). El acceso de
-- un validador o administrador, con su actor_id y, para originales, su motivo_codigo,
-- no es visible para el autor.
-- Quedan fuera, entre otras: score_calculado (score, banda, vetos, revisión sugerida),
-- clasificacion_generada (confianza, modelo, prompt), evidencia_derivada_creada
-- (modelo), evidencia_verificada, analisis_fallido y analisis_reintentado (códigos de
-- error del motor), expediente_asignado, duplicado_marcado (id de otro reporte),
-- sellos y retención. Validador, administrador, worker y qtpillo_api conservan sus
-- políticas de lectura completas; verificar_cadena() y verificar_expediente() son
-- SECURITY DEFINER y recorren la cadena entera.
drop policy if exists custodia_eventos_select_propio on public.custodia_eventos;
create policy custodia_eventos_select_propio on public.custodia_eventos
  for select to authenticated using (
    (accion in ('reporte_creado', 'evidencia_recibida', 'analisis_encolado',
                'analisis_iniciado', 'analisis_completado', 'estado_cambiado',
                'decision_registrada')
     or (accion = 'evidencia_accedida' and actor_tipo = 'ciudadano'
         and actor_id = (select auth.uid())))
    and exists (
      select 1 from public.reportes r
       where r.id = custodia_eventos.reporte_id and r.autor_id = (select auth.uid())));

-- -----------------------------------------------------------------------------
-- 2. Configuración anti-fraude: validación, administración y worker
-- -----------------------------------------------------------------------------
-- Una sesión anónima que vincula un correo deja de ser anónima sin dejar de ser
-- ciudadana; por eso el criterio es el rol, no is_anonymous. Una política por
-- audiencia, con el nombre de su alcance.
drop policy if exists configuraciones_select_cuenta on public.configuraciones;
drop policy if exists configuraciones_select_backoffice on public.configuraciones;
create policy configuraciones_select_backoffice on public.configuraciones
  for select to authenticated using ((select public.app_es_validador()));
drop policy if exists configuraciones_select_worker on public.configuraciones;
create policy configuraciones_select_worker on public.configuraciones
  for select to qtpillo_worker using (true);

do $$
declare
  t text;
begin
  foreach t in array array['perfiles_ejecucion', 'perfil_modelos'] loop
    execute format('drop policy if exists %I on antifraude.%I', t || '_select_cuenta', t);
    execute format('drop policy if exists %I on antifraude.%I', t || '_select_backoffice', t);
    execute format(
      'create policy %I on antifraude.%I for select to authenticated '
      'using ((select public.app_es_validador()))',
      t || '_select_backoffice', t);
    execute format('drop policy if exists %I on antifraude.%I', t || '_select_worker', t);
    execute format(
      'create policy %I on antifraude.%I for select to qtpillo_worker using (true)',
      t || '_select_worker', t);
  end loop;
end
$$;

-- perfil_vigente() es SECURITY DEFINER y no pasa por la RLS de arriba: la guarda está
-- en la propia consulta. Mismo criterio que perfil_por_id() (lote 25): el rol efectivo
-- de la conexión (current_user es el owner dentro de SECURITY DEFINER) para el worker y
-- el owner postgres (migraciones, pg_cron), app_es_validador() para el backoffice.
-- Firma, columnas y volatilidad idénticas a las del lote 07.
create or replace function antifraude.perfil_vigente()
returns table (
  perfil_id        uuid,
  clave            text,
  calibrado        boolean,
  pipeline         jsonb,
  pesos            jsonb,
  umbrales         jsonb,
  bandas           jsonb,
  regla_agregacion jsonb,
  modelos          jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id,
         p.clave,
         (p.calibracion_id is not null),
         cp.valor,
         cw.valor,
         cu.valor,
         cb.valor,
         p.regla_agregacion,
         coalesce((
           select jsonb_agg(jsonb_build_object(
                    'etapa',     pm.etapa::text,
                    'modelo_id', pm.modelo_id::text,
                    'clave',     m.clave,
                    'version',   m.version)
                  order by pm.etapa::text, m.clave)
             from antifraude.perfil_modelos pm
             join public.modelos_ia m on m.id = pm.modelo_id
            where pm.perfil_id = p.id), '[]'::jsonb)
    from antifraude.perfiles_ejecucion p
    join public.configuraciones cp on cp.id = p.configuracion_pipeline_id
    join public.configuraciones cw on cw.id = p.configuracion_pesos_id
    join public.configuraciones cu on cu.id = p.configuracion_umbrales_id
    join public.configuraciones cb on cb.id = p.configuracion_bandas_id
   where p.estado = 'vigente'
     and p.vigencia @> now()
     and (coalesce(nullif(current_setting('role', true), 'none'), session_user)
            in ('qtpillo_worker', 'postgres')
          or public.app_es_validador())
   limit 1;
$$;

comment on function antifraude.perfil_vigente() is
  'QTPillo: el perfil vigente con sus cuatro JSON de configuración, la regla de agregación '
  'y los modelos por etapa. Cero filas salvo para qtpillo_worker, postgres, validador y '
  'administrador: cuánto pesa cada señal no es información ciudadana. El worker, por '
  'corrida, lee antifraude.perfil_por_id(perfil_ejecucion_id).';

revoke execute on function antifraude.perfil_vigente() from public, anon, authenticated;
grant  execute on function antifraude.perfil_vigente() to authenticated, qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 3. Gobierno del dataset: RLS efectiva y funciones fuera del alcance de clientes
-- -----------------------------------------------------------------------------
-- Sin enable row level security las políticas del lote 33 no se evaluaban y el GRANT
-- SELECT a authenticated abría las tablas a cualquier cuenta. La lectura se alinea con
-- dataset_muestras (lote 13): validador y administrador por app_es_validador(), worker
-- por política propia. Proveedores y transferencias siguen siendo solo administrador.
do $$
declare
  t text;
begin
  foreach t in array array['dataset_versiones', 'dataset_distribucion',
                           'dataset_proveedores_remotos', 'dataset_transferencias',
                           'dataset_retiros'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;

  foreach t in array array['dataset_versiones', 'dataset_distribucion', 'dataset_retiros'] loop
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_select_backoffice', t);
    execute format(
      'create policy %I on public.%I for select to authenticated '
      'using ((select public.app_es_validador()))',
      t || '_select_backoffice', t);
    execute format('drop policy if exists %I on public.%I', t || '_select_worker', t);
    execute format(
      'create policy %I on public.%I for select to qtpillo_worker using (true)',
      t || '_select_worker', t);
  end loop;
end
$$;

-- Las cuatro funciones son SECURITY DEFINER sin comprobación de rol: validar y activar
-- cambian el estado de una versión, y las dos restantes leen el corpus privado. No hay
-- consumidor con JWT (ni la PWA ni el backoffice las llaman); las operan el worker y
-- los scripts de evaluación con service_role. Una operación desde el backoffice exigiría
-- una RPC con guarda de rol explícita.
revoke execute on function public.dataset_estado_corpus(uuid),
  public.dataset_calcular_hash(uuid), public.dataset_validar_version(uuid),
  public.dataset_activar_version(uuid)
  from public, anon, authenticated;
grant execute on function public.dataset_estado_corpus(uuid), public.dataset_calcular_hash(uuid)
  to qtpillo_worker, qtpillo_api, service_role;
grant execute on function public.dataset_validar_version(uuid) to qtpillo_worker, service_role;
grant execute on function public.dataset_activar_version(uuid) to service_role;

-- -----------------------------------------------------------------------------
-- 4. antifraude.publicar_perfil — retirar el vigente y publicar el borrador a la vez
-- -----------------------------------------------------------------------------
-- Con dos UPDATE desde el cliente, un fallo del segundo deja el sistema sin perfil
-- vigente (retirado es terminal y perfiles_un_vigente impide publicar antes de retirar),
-- y tomar_analisis() deja de entregar corridas. Aquí todo ocurre en la transacción de la
-- llamada. La validación la hacen los mismos triggers que protegen la tabla:
--   trg_perfiles_ejecucion_coherente  transición, coherencia de configuraciones,
--                                     aprobado_por = auth.uid(), aprobacion_origen
--   trg_zz_perfil_retirado_inmutable  serialización con la edición de modelos_ia
--   trg_perfiles_ejecucion_modelos    modelos para las etapas del piso; es diferido, por
--                                     eso se evalúa en el momento con SET CONSTRAINTS y
--                                     se devuelve a diferido
--   perfiles_un_vigente               un solo vigente en cada instante
-- Cualquier error revierte el retiro del vigente anterior junto con todo lo demás.
-- Bloqueo en orden de id sobre el borrador y el vigente: dos publicaciones concurrentes
-- se serializan y ninguna encuentra un estado intermedio.
create or replace function antifraude.publicar_perfil(p_borrador_id uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_estado public.estado_perfil;
begin
  if (select public.app_rol()) is distinct from 'administrador' then
    raise exception using
      errcode = '42501',
      message = 'publicar_perfil_no_autorizado: solo un administrador publica perfiles de ejecucion';
  end if;

  perform 1
     from antifraude.perfiles_ejecucion p
    where p.id = p_borrador_id or p.estado = 'vigente'
    order by p.id
      for update;

  select p.estado into v_estado
    from antifraude.perfiles_ejecucion p
   where p.id = p_borrador_id;

  if not found then
    raise exception using
      errcode = 'P0002',
      message = format('perfil_inexistente: %s', p_borrador_id);
  end if;

  if v_estado <> 'borrador' then
    raise exception 'perfil_no_borrador: el perfil % esta en %; solo se publica un borrador',
      p_borrador_id, v_estado;
  end if;

  update antifraude.perfiles_ejecucion
     set estado = 'retirado'
   where estado = 'vigente';

  update antifraude.perfiles_ejecucion
     set estado = 'vigente'
   where id = p_borrador_id;

  set constraints antifraude.trg_perfiles_ejecucion_modelos immediate;
  set constraints antifraude.trg_perfiles_ejecucion_modelos deferred;

  return p_borrador_id;
end;
$$;

comment on function antifraude.publicar_perfil(uuid) is
  'QTPillo: publica un perfil en borrador y retira el vigente en una sola transacción. '
  'Solo administrador (42501 publicar_perfil_no_autorizado). Errores: perfil_inexistente '
  '(P0002), perfil_no_borrador, perfil_sin_modelos, perfil_configuracion_incoherente '
  '(P0001). Si falla, el perfil vigente anterior sigue vigente.';

revoke execute on function antifraude.publicar_perfil(uuid) from public, anon, authenticated;
grant  execute on function antifraude.publicar_perfil(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. verificar_expediente — fecha de la decisión en hora de Bogotá
-- -----------------------------------------------------------------------------
-- decision_final_en se publica como FECHA, y la fecha que tiene sentido para el
-- ciudadano y el agente de tránsito es la de Colombia: truncada en UTC, una decisión
-- registrada desde las 19:00 aparecía con el día siguiente. recibido_en y la hora de
-- los eventos siguen en UTC al minuto con sufijo Z: llevan zona explícita y no se
-- truncan a fecha. Todo lo demás es la definición del lote 18: firma, VOLATILE,
-- SECURITY DEFINER, search_path vacío, registro en auditoria_log y claves de salida.
create or replace function public.verificar_expediente(p_numero_expediente text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r          public.reportes%rowtype;
  v_cadena   record;
  v_out      jsonb;
  v_evid     jsonb;
  v_sellos   jsonb;
  v_eventos  jsonb;
  v_firma    jsonb;
  v_articulo text;
  v_codigo   text;
begin
  select * into r from public.reportes x where x.numero_expediente = p_numero_expediente;

  insert into public.auditoria_log (actor_tipo, accion, objeto_tipo, objeto_id, reporte_id, resultado)
  values ('anonimo', 'verify.publico', 'reporte', r.id, r.id,
          case when r.id is null then 'denegado'::public.resultado_auditoria
               else 'ok'::public.resultado_auditoria end);

  -- No se distingue «no existe» de «sin permiso»: el endpoint no puede ser un oráculo
  -- de enumeración de expedientes.
  if r.id is null then
    return null;
  end if;

  select cl.codigo_infraccion, i.articulo_cnt into v_codigo, v_articulo
    from public.clasificaciones cl
    left join public.infracciones i on i.codigo = cl.codigo_infraccion
   where cl.id = r.clasificacion_vigente_id;

  select * into v_cadena from public.verificar_cadena(r.id);

  select coalesce(jsonb_agg(jsonb_build_object(
           'id',                    e.id,
           'tipo',                  e.tipo,
           'orden',                 e.orden,
           'sha256',                e.sha256_servidor,
           'tamano_bytes',          e.tamano_bytes,
           'hash_cliente_coincide', e.hash_coincide,
           'purgada',               (e.purgado_en is not null))
         order by e.tipo, e.orden), '[]'::jsonb)
    into v_evid
    from public.evidencias e where e.reporte_id = r.id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'proveedor',    s.proveedor,
           'estado',       s.estado,
           'hash_sellado', s.hash_sellado,
           'confirmado_en', s.confirmado_en)), '[]'::jsonb)
    into v_sellos
    from public.sellos_tiempo s
   where (s.objetivo_tipo = 'expediente' and s.objetivo_id = r.id)
      or (s.objetivo_tipo = 'evidencia'
          and s.objetivo_id in (select e.id from public.evidencias e where e.reporte_id = r.id));

  -- El PAYLOAD de los eventos está PROHIBIDO en la salida pública.
  select coalesce(jsonb_agg(jsonb_build_object(
           'secuencia',   ce.secuencia,
           'accion',      ce.accion,
           'actor_tipo',  ce.actor_tipo,
           'ocurrido_en', to_char(ce.ocurrido_en at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"'),
           'hash',        ce.hash)
         order by ce.secuencia), '[]'::jsonb)
    into v_eventos
    from public.custodia_eventos ce where ce.reporte_id = r.id;

  select jsonb_build_object(
           'clave_firma_id',   max(ce.clave_firma_id::text),
           'huella',           max(cf.huella),
           'eventos_firmados', count(*) filter (where ce.firma is not null))
    into v_firma
    from public.custodia_eventos ce
    left join public.claves_firma cf on cf.id = ce.clave_firma_id
   where ce.reporte_id = r.id;

  v_out := jsonb_build_object(
    'numero_expediente', r.numero_expediente,
    'estado',            r.estado,
    'ciudad',            (select c.nombre from public.ciudades c where c.codigo_dane = r.ciudad_id),
    -- Minimización deliberada: recibido_en al MINUTO (UTC, con Z) y decision_final_en a
    -- la FECHA de Bogotá, para que la salida pública no permita correlacionar a la
    -- persona por la hora exacta.
    'recibido_en',       to_char(r.recibido_en at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"'),
    'decision_final_en', to_char(r.decision_final_en at time zone 'America/Bogota', 'YYYY-MM-DD'),
    'codigo_infraccion', case when r.estado = 'aprobado' then v_codigo else null end,
    'articulo_cnt',      case when r.estado = 'aprobado' then v_articulo else null end,
    'evidencias',        v_evid,
    'cadena', jsonb_build_object(
      'integra',         v_cadena.integra,
      'eventos',         v_cadena.eventos,
      'hash_genesis',    repeat('0', 64),
      'hash_cabeza',     v_cadena.hash_cabeza,
      'primer_evento_en',(select to_char(min(ce.ocurrido_en) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"')
                            from public.custodia_eventos ce where ce.reporte_id = r.id),
      'ultimo_evento_en',(select to_char(max(ce.ocurrido_en) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"')
                            from public.custodia_eventos ce where ce.reporte_id = r.id),
      'eventos_detalle', v_eventos),
    'sellos',            v_sellos,
    'firma',             v_firma,
    'verificado_en',     to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));

  return v_out;
end;
$$;

comment on function public.verificar_expediente(text) is
  'QTPillo: PROHIBIDO en la salida: actor_id, ubicación, placa, descripción, motivos, '
  'alias y el payload de los eventos. decision_final_en es la fecha en America/Bogota; '
  'recibido_en y las horas de la cadena van en UTC al minuto con sufijo Z. Un expediente '
  'PURGADO sigue verificándose: los sha256 permanecen y cadena.integra debe seguir siendo true.';

revoke execute on function public.verificar_expediente(text) from public;
grant  execute on function public.verificar_expediente(text) to anon, authenticated, qtpillo_api;
