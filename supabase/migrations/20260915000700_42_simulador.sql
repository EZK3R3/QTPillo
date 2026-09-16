-- =============================================================================
-- QTPillo · lote 42 · simulador aislado del pipeline real
-- Fuente: docs/arquitectura/decisiones.md (DA-28, DA-34, DA-35) ·
--         docs/arquitectura/modelo-datos.md (cola de análisis, matriz RLS)
-- Depende de: 08 (analisis y tablas del pipeline), 09 (antifraude.*), 13 (políticas del
--             worker), 14 (grants), 16 (cola: tomar_analisis y funciones base),
--             25 (completar_analisis, perfil_por_id, reportes_clasificacion_worker_guardia),
--             36 (app_es_administrador), 39 (evaluaciones, registrar_evaluacion_corrida)
-- Idempotente: sí (rol y enum condicionales, add column if not exists, create or replace,
--              drop policy/trigger if exists + create)
-- =============================================================================
-- Qué garantiza:
--   1. qtpillo_simulador es un rol de conexión propio, LOGIN y sin BYPASSRLS; nunca usa la
--      credencial de qtpillo_worker ni hereda sus privilegios. Su contraseña se provisiona
--      después de las migraciones.
--   2. Una corrida declara su consumidor. Solo la persona administradora reserva una
--      corrida pendiente del worker para el simulador, y una corrida reservada es siempre
--      simulada y no vuelve al worker.
--   3. tomar_analisis() ignora las corridas reservadas; tomar_analisis_simulado() solo toma
--      esas, y los envoltorios de la cola rechazan corridas del worker (42501
--      analisis_no_simulado). El simulador no ejecuta las funciones base de la cola.
--   4. El simulador escribe resultados solo sobre sus corridas reservadas en proceso y
--      recibe 42501 antes de que un trigger de coherencia describa una corrida ajena. No
--      lee ni escribe decisiones, sellos, clientes de integración, configuraciones ni la
--      cadena, no tiene política de Storage y no abre originales: sube derivadas por la
--      API de Storage (DA-35) y registra aquí sus filas.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Rol de conexión
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'qtpillo_simulador') then
    create role qtpillo_simulador login nobypassrls;
  end if;
  alter role qtpillo_simulador login nobypassrls password null;
end
$$;

comment on role qtpillo_simulador is
  'QTPillo: rol del simulador (services/simulador). Sin BYPASSRLS y sin membresía en '
  'qtpillo_worker: su acceso son las políticas <tabla>_<op>_simulador sobre corridas reservadas.';

grant usage on schema public     to qtpillo_simulador;
grant usage on schema antifraude to qtpillo_simulador;

-- -----------------------------------------------------------------------------
-- 2. Consumidor de la corrida
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_type t join pg_catalog.pg_namespace n on n.oid = t.typnamespace
     where n.nspname = 'public' and t.typname = 'consumidor_analisis') then
    create type public.consumidor_analisis as enum ('worker', 'simulador');
  end if;
end
$$;

comment on type public.consumidor_analisis is
  'QTPillo: qué proceso toma la corrida. worker = pipeline real; simulador = corrida reservada '
  'por la administración para el simulador, siempre con origen_dato simulado.';

alter table public.analisis
  add column if not exists consumidor public.consumidor_analisis not null default 'worker';

comment on column public.analisis.consumidor is
  'QTPillo: worker por defecto. Solo reservar_analisis_simulacion() lo cambia a simulador, con '
  'la corrida pendiente; el cambio es definitivo.';

create index if not exists analisis_cola_simulador_idx
  on public.analisis (prioridad, disponible_en)
  where estado = 'pendiente' and consumidor = 'simulador';

create or replace function public.analisis_consumidor_guardia()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.consumidor is distinct from old.consumidor
     and not (old.consumidor = 'worker' and new.consumidor = 'simulador' and old.estado = 'pendiente') then
    raise exception 'analisis_consumidor_inmutable: una corrida solo pasa del worker al simulador '
                    'mientras esta pendiente, y no vuelve';
  end if;
  if new.consumidor = 'simulador' and new.origen_dato is distinct from 'simulado' then
    raise exception 'analisis_simulada_no_real: una corrida reservada para simulacion es siempre simulada';
  end if;
  return new;
end;
$$;

revoke all on function public.analisis_consumidor_guardia() from public, anon, authenticated, service_role;

drop trigger if exists trg_analisis_consumidor_guardia on public.analisis;
create trigger trg_analisis_consumidor_guardia
  before insert or update on public.analisis
  for each row execute function public.analisis_consumidor_guardia();

-- -----------------------------------------------------------------------------
-- 3. Reserva de corridas
-- -----------------------------------------------------------------------------
-- Errores: 42501 reservar_analisis_simulacion_no_autorizado; P0002 analisis_inexistente;
-- 22023 analisis_no_reservable (no pendiente o ya reservada).
create or replace function public.reservar_analisis_simulacion(p_analisis_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_estado     public.estado_analisis;
  v_consumidor public.consumidor_analisis;
  v_reporte    uuid;
begin
  if not public.app_es_administrador() then
    raise exception using errcode = '42501',
      message = 'reservar_analisis_simulacion_no_autorizado: solo la administracion reserva corridas';
  end if;

  select a.estado, a.consumidor, a.reporte_id into v_estado, v_consumidor, v_reporte
    from public.analisis a
   where a.id = p_analisis_id
     for update;
  if not found then
    raise exception using errcode = 'P0002',
      message = format('analisis_inexistente: %s', p_analisis_id);
  end if;
  if v_estado <> 'pendiente' or v_consumidor <> 'worker' then
    raise exception using errcode = '22023',
      message = format('analisis_no_reservable: solo se reserva una corrida pendiente del worker (%s, %s)',
                       v_estado, v_consumidor);
  end if;

  update public.analisis a
     set consumidor = 'simulador', origen_dato = 'simulado'
   where a.id = p_analisis_id;

  insert into public.auditoria_log (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado)
  values ('administrador', (select auth.uid()), 'administrador', 'analisis.reservado_simulacion',
          'analisis', p_analisis_id, v_reporte, 'ok');
end;
$$;

comment on function public.reservar_analisis_simulacion(uuid) is
  'QTPillo: reserva una corrida pendiente del worker para el simulador y la declara simulada. '
  'Solo administración; auditado. El worker deja de verla en tomar_analisis().';

revoke all on function public.reservar_analisis_simulacion(uuid) from public, anon, authenticated, service_role;
grant execute on function public.reservar_analisis_simulacion(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Cola: el worker ignora las reservas; el simulador solo toma reservas
-- -----------------------------------------------------------------------------
create or replace function public.tomar_analisis(p_worker_id text)
returns table (
  analisis_id         uuid,
  reporte_id          uuid,
  version             smallint,
  intento             smallint,
  perfil_ejecucion_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id     uuid;
  v_perfil uuid;
begin
  if p_worker_id is null or length(p_worker_id) = 0 then
    raise exception 'worker_id_requerido: tomar_analisis exige identificar al worker';
  end if;

  select a.id, a.perfil_ejecucion_id
    into v_id, v_perfil
    from public.analisis a
   where a.estado = 'pendiente'
     and a.disponible_en <= now()
     and a.consumidor = 'worker'
   order by a.prioridad, a.disponible_en
     for update skip locked
   limit 1;

  if v_id is null then
    return;
  end if;

  if v_perfil is null then
    select p.id into v_perfil
      from antifraude.perfiles_ejecucion p
     where p.estado = 'vigente'
       and p.vigencia @> now()
     limit 1;

    if v_perfil is null then
      raise exception 'sin_perfil_vigente: no hay ningún perfil de ejecución vigente; '
                      'la corrida % queda pendiente', v_id;
    end if;
  end if;

  return query
  update public.analisis a
     set estado              = 'en_proceso',
         worker_id           = p_worker_id,
         perfil_ejecucion_id = v_perfil
   where a.id = v_id
  returning a.id, a.reporte_id, a.version, a.intento, a.perfil_ejecucion_id;
end;
$$;

comment on function public.tomar_analisis(text) is
  'QTPillo: toma la corrida pendiente del worker (consumidor worker) más prioritaria y más '
  'antigua cuyo disponible_en ya pasó, con FOR UPDATE SKIP LOCKED. Las corridas reservadas para '
  'el simulador no se entregan. Devuelve 0 filas si la cola está vacía; falla con '
  'sin_perfil_vigente si no hay perfil.';

create or replace function public.tomar_analisis_simulado(p_simulador_id text)
returns table (
  analisis_id         uuid,
  reporte_id          uuid,
  version             smallint,
  intento             smallint,
  perfil_ejecucion_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id     uuid;
  v_perfil uuid;
begin
  if p_simulador_id is null or p_simulador_id !~ '^[a-z0-9_-]{3,40}$' then
    raise exception using errcode = '22023',
      message = 'simulador_id_invalido: se esperan de 3 a 40 minusculas, digitos, guion o guion bajo';
  end if;

  select a.id, a.perfil_ejecucion_id
    into v_id, v_perfil
    from public.analisis a
   where a.estado = 'pendiente'
     and a.disponible_en <= now()
     and a.consumidor = 'simulador'
   order by a.prioridad, a.disponible_en
     for update skip locked
   limit 1;

  if v_id is null then
    return;
  end if;

  if v_perfil is null then
    select p.id into v_perfil
      from antifraude.perfiles_ejecucion p
     where p.estado = 'vigente'
       and p.vigencia @> now()
     limit 1;

    if v_perfil is null then
      raise exception 'sin_perfil_vigente: no hay ningún perfil de ejecución vigente; '
                      'la corrida % queda pendiente', v_id;
    end if;
  end if;

  return query
  update public.analisis a
     set estado              = 'en_proceso',
         worker_id           = 'simulador:' || p_simulador_id,
         perfil_ejecucion_id = v_perfil
   where a.id = v_id
  returning a.id, a.reporte_id, a.version, a.intento, a.perfil_ejecucion_id;
end;
$$;

comment on function public.tomar_analisis_simulado(text) is
  'QTPillo: toma la corrida reservada para el simulador más prioritaria, con FOR UPDATE SKIP '
  'LOCKED, y la marca con worker_id simulador:<id>. Solo qtpillo_simulador.';

-- Envoltorios: exigen una corrida reservada y delegan en la función base de la cola.
create or replace function public.latir_analisis_simulado(p_analisis_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.analisis a
                  where a.id = p_analisis_id and a.consumidor = 'simulador') then
    raise exception using errcode = '42501',
      message = 'analisis_no_simulado: la corrida no esta reservada para simulacion';
  end if;
  perform public.latir_analisis(p_analisis_id);
end;
$$;

create or replace function public.completar_analisis_simulado(p_analisis_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.analisis a
                  where a.id = p_analisis_id and a.consumidor = 'simulador') then
    raise exception using errcode = '42501',
      message = 'analisis_no_simulado: la corrida no esta reservada para simulacion';
  end if;
  perform public.completar_analisis(p_analisis_id);
end;
$$;

create or replace function public.reintentar_analisis_simulado(
  p_analisis_id  uuid,
  p_error_codigo text,
  p_error        text,
  p_incompleto   boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.analisis a
                  where a.id = p_analisis_id and a.consumidor = 'simulador') then
    raise exception using errcode = '42501',
      message = 'analisis_no_simulado: la corrida no esta reservada para simulacion';
  end if;
  perform public.reintentar_analisis(p_analisis_id, p_error_codigo, p_error, p_incompleto);
end;
$$;

create or replace function public.marcar_analisis_incompleto_simulado(
  p_analisis_id  uuid,
  p_error_codigo text,
  p_error        text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.analisis a
                  where a.id = p_analisis_id and a.consumidor = 'simulador') then
    raise exception using errcode = '42501',
      message = 'analisis_no_simulado: la corrida no esta reservada para simulacion';
  end if;
  perform public.reintentar_analisis(p_analisis_id, p_error_codigo, p_error, true);
end;
$$;

revoke all on function public.tomar_analisis(text) from public, anon, authenticated;
grant execute on function public.tomar_analisis(text) to qtpillo_worker;

revoke all on function public.tomar_analisis_simulado(text) from public, anon, authenticated, service_role;
revoke all on function public.latir_analisis_simulado(uuid) from public, anon, authenticated, service_role;
revoke all on function public.completar_analisis_simulado(uuid) from public, anon, authenticated, service_role;
revoke all on function public.reintentar_analisis_simulado(uuid, text, text, boolean)
  from public, anon, authenticated, service_role;
revoke all on function public.marcar_analisis_incompleto_simulado(uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.tomar_analisis_simulado(text) to qtpillo_simulador;
grant execute on function public.latir_analisis_simulado(uuid) to qtpillo_simulador;
grant execute on function public.completar_analisis_simulado(uuid) to qtpillo_simulador;
grant execute on function public.reintentar_analisis_simulado(uuid, text, text, boolean) to qtpillo_simulador;
grant execute on function public.marcar_analisis_incompleto_simulado(uuid, text, text) to qtpillo_simulador;

-- -----------------------------------------------------------------------------
-- 5. Ayudas de las políticas del simulador
-- -----------------------------------------------------------------------------
create or replace function public.app_analisis_simulado(p_analisis_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.analisis a
                  where a.id = p_analisis_id and a.consumidor = 'simulador' and a.estado = 'en_proceso')
$$;

create or replace function public.app_reporte_en_simulacion(p_reporte_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.analisis a
                  where a.reporte_id = p_reporte_id and a.consumidor = 'simulador' and a.estado = 'en_proceso')
$$;

comment on function public.app_analisis_simulado(uuid) is
  'QTPillo: la corrida está reservada para el simulador y en proceso.';
comment on function public.app_reporte_en_simulacion(uuid) is
  'QTPillo: el reporte tiene una corrida reservada para el simulador en proceso.';

revoke all on function public.app_analisis_simulado(uuid) from public, anon, authenticated, service_role;
revoke all on function public.app_reporte_en_simulacion(uuid) from public, anon, authenticated, service_role;
grant execute on function public.app_analisis_simulado(uuid) to qtpillo_simulador;
grant execute on function public.app_reporte_en_simulacion(uuid) to qtpillo_simulador;

-- Los triggers de coherencia son SECURITY DEFINER y se ejecutan antes que la RLS de
-- INSERT: sus mensajes describirían una corrida ajena. Esta guarda, primera en orden
-- alfabético, devuelve 42501 al simulador antes que ellos. SECURITY INVOKER para que
-- current_user sea el rol que inserta.
create or replace function public.simulador_escritura_guardia()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_permitido boolean;
begin
  if current_user <> 'qtpillo_simulador' then
    return new;
  end if;
  if tg_table_name in ('contexto_reporte', 'evidencias') then
    v_permitido := public.app_reporte_en_simulacion(new.reporte_id);
  else
    v_permitido := public.app_analisis_simulado(new.analisis_id);
  end if;
  if not coalesce(v_permitido, false) then
    raise exception using errcode = '42501',
      message = 'simulador_fuera_de_reserva: el simulador solo escribe sobre sus corridas reservadas en proceso';
  end if;
  return new;
end;
$$;

revoke all on function public.simulador_escritura_guardia() from public, anon, authenticated, service_role;

do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('public', 'analisis_etapas'), ('public', 'clasificaciones'), ('public', 'contexto_reporte'),
      ('public', 'evidencias'), ('antifraude', 'senales_antifraude'),
      ('antifraude', 'scores_evidencia'), ('antifraude', 'scores')
    ) as v(esquema, tabla)
  loop
    execute format('drop trigger if exists trg_aa_simulador_guardia on %I.%I', t.esquema, t.tabla);
    execute format(
      'create trigger trg_aa_simulador_guardia before insert on %I.%I '
      'for each row execute function public.simulador_escritura_guardia()', t.esquema, t.tabla);
  end loop;
end
$$;

-- -----------------------------------------------------------------------------
-- 6. Privilegios y políticas <tabla>_<op>_simulador
-- -----------------------------------------------------------------------------
grant select, update (clasificacion_vigente_id) on public.reportes to qtpillo_simulador;
grant select, insert on public.evidencias to qtpillo_simulador;
grant select, update (pipeline_version) on public.analisis to qtpillo_simulador;
grant select, insert, update on public.analisis_etapas to qtpillo_simulador;
grant select, insert on public.clasificaciones to qtpillo_simulador;
grant select, insert on public.contexto_reporte to qtpillo_simulador;
grant select, insert on antifraude.senales_antifraude, antifraude.scores_evidencia, antifraude.scores
  to qtpillo_simulador;
grant insert on public.auditoria_log to qtpillo_simulador;
grant select on public.evaluaciones_corridas, public.evaluacion_resultados to qtpillo_simulador;

-- Lectura
drop policy if exists reportes_select_simulador on public.reportes;
create policy reportes_select_simulador on public.reportes
  for select to qtpillo_simulador using (public.app_reporte_en_simulacion(id));

drop policy if exists evidencias_select_simulador on public.evidencias;
create policy evidencias_select_simulador on public.evidencias
  for select to qtpillo_simulador using (public.app_reporte_en_simulacion(reporte_id));

drop policy if exists analisis_select_simulador on public.analisis;
create policy analisis_select_simulador on public.analisis
  for select to qtpillo_simulador using (consumidor = 'simulador');

drop policy if exists analisis_etapas_select_simulador on public.analisis_etapas;
create policy analisis_etapas_select_simulador on public.analisis_etapas
  for select to qtpillo_simulador using (public.app_analisis_simulado(analisis_id));

drop policy if exists clasificaciones_select_simulador on public.clasificaciones;
create policy clasificaciones_select_simulador on public.clasificaciones
  for select to qtpillo_simulador using (public.app_analisis_simulado(analisis_id));

drop policy if exists contexto_reporte_select_simulador on public.contexto_reporte;
create policy contexto_reporte_select_simulador on public.contexto_reporte
  for select to qtpillo_simulador using (public.app_reporte_en_simulacion(reporte_id));

do $$
declare
  t text;
begin
  foreach t in array array['senales_antifraude', 'scores_evidencia', 'scores'] loop
    execute format('drop policy if exists %I on antifraude.%I', t || '_select_simulador', t);
    execute format(
      'create policy %I on antifraude.%I for select to qtpillo_simulador '
      'using (public.app_analisis_simulado(analisis_id))', t || '_select_simulador', t);
    execute format('drop policy if exists %I on antifraude.%I', t || '_insert_simulador', t);
    execute format(
      'create policy %I on antifraude.%I for insert to qtpillo_simulador '
      'with check (public.app_analisis_simulado(analisis_id))', t || '_insert_simulador', t);
  end loop;
end
$$;

drop policy if exists evaluaciones_corridas_select_simulador on public.evaluaciones_corridas;
create policy evaluaciones_corridas_select_simulador on public.evaluaciones_corridas
  for select to qtpillo_simulador using (origen_dato = 'simulado');

drop policy if exists evaluacion_resultados_select_simulador on public.evaluacion_resultados;
create policy evaluacion_resultados_select_simulador on public.evaluacion_resultados
  for select to qtpillo_simulador using (exists (
    select 1 from public.evaluaciones_corridas c
     where c.id = evaluacion_resultados.corrida_id and c.origen_dato = 'simulado'));

-- Inserción
drop policy if exists analisis_etapas_insert_simulador on public.analisis_etapas;
create policy analisis_etapas_insert_simulador on public.analisis_etapas
  for insert to qtpillo_simulador with check (public.app_analisis_simulado(analisis_id));

drop policy if exists clasificaciones_insert_simulador on public.clasificaciones;
create policy clasificaciones_insert_simulador on public.clasificaciones
  for insert to qtpillo_simulador
  with check (fuente in ('vlm', 'motor_reglas') and public.app_analisis_simulado(analisis_id));

drop policy if exists contexto_reporte_insert_simulador on public.contexto_reporte;
create policy contexto_reporte_insert_simulador on public.contexto_reporte
  for insert to qtpillo_simulador
  with check (origen_dato = 'simulado' and public.app_reporte_en_simulacion(reporte_id));

drop policy if exists evidencias_insert_simulador on public.evidencias;
create policy evidencias_insert_simulador on public.evidencias
  for insert to qtpillo_simulador
  with check (tipo in ('redactada', 'miniatura') and public.app_reporte_en_simulacion(reporte_id));

drop policy if exists auditoria_log_insert_simulador on public.auditoria_log;
create policy auditoria_log_insert_simulador on public.auditoria_log
  for insert to qtpillo_simulador with check (actor_tipo = 'sistema');

-- Actualización
drop policy if exists analisis_update_simulador on public.analisis;
create policy analisis_update_simulador on public.analisis
  for update to qtpillo_simulador
  using (public.app_analisis_simulado(id)) with check (public.app_analisis_simulado(id));

drop policy if exists analisis_etapas_update_simulador on public.analisis_etapas;
create policy analisis_etapas_update_simulador on public.analisis_etapas
  for update to qtpillo_simulador
  using (public.app_analisis_simulado(analisis_id)) with check (public.app_analisis_simulado(analisis_id));

drop policy if exists reportes_update_simulador on public.reportes;
create policy reportes_update_simulador on public.reportes
  for update to qtpillo_simulador
  using (public.app_reporte_en_simulacion(id)) with check (public.app_reporte_en_simulacion(id));

-- Catálogos: la misma lectura que el worker.
do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('public', 'avisos_legales'), ('public', 'infracciones'), ('public', 'infraccion_literales'),
      ('public', 'parametros_anuales'), ('public', 'valores_comparendo'), ('public', 'ciudades'),
      ('public', 'reglas_pico_placa'), ('public', 'dias_no_habiles'), ('public', 'modelos_ia'),
      ('public', 'claves_firma'), ('antifraude', 'senales_catalogo')
    ) as v(esquema, tabla)
  loop
    execute format('grant select on %I.%I to qtpillo_simulador', t.esquema, t.tabla);
    execute format('drop policy if exists %I on %I.%I', t.tabla || '_select_simulador', t.esquema, t.tabla);
    execute format('create policy %I on %I.%I for select to qtpillo_simulador using (true)',
                   t.tabla || '_select_simulador', t.esquema, t.tabla);
  end loop;
end
$$;

-- -----------------------------------------------------------------------------
-- 7. Funciones compartidas con el worker
-- -----------------------------------------------------------------------------
create or replace function antifraude.perfil_por_id(p_perfil_id uuid)
returns table (perfil_id uuid, clave text, calibrado boolean, pipeline jsonb,
 pesos jsonb, umbrales jsonb, bandas jsonb, regla_agregacion jsonb, modelos jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id, p.clave, p.calibracion_id is not null, cp.valor, cw.valor, cu.valor,
         cb.valor, p.regla_agregacion,
         coalesce((select jsonb_agg(jsonb_build_object('etapa',pm.etapa::text,
                    'modelo_id',pm.modelo_id::text,'clave',m.clave,'version',m.version)
                    order by pm.etapa::text,m.clave)
                   from antifraude.perfil_modelos pm join public.modelos_ia m on m.id=pm.modelo_id
                   where pm.perfil_id=p.id),'[]'::jsonb)
    from antifraude.perfiles_ejecucion p
    join public.configuraciones cp on cp.id=p.configuracion_pipeline_id
    join public.configuraciones cw on cw.id=p.configuracion_pesos_id
    join public.configuraciones cu on cu.id=p.configuracion_umbrales_id
    join public.configuraciones cb on cb.id=p.configuracion_bandas_id
   where p.id=p_perfil_id and p.estado in ('vigente','retirado')
     and (coalesce(nullif(current_setting('role',true),'none'),session_user)
            in ('qtpillo_worker', 'qtpillo_simulador')
          or public.app_es_validador());
$$;

comment on function antifraude.perfil_por_id(uuid) is
  'QTPillo: el perfil con el que corre una corrida, aunque ya esté retirado. Legible por '
  'qtpillo_worker, qtpillo_simulador, validador y administrador.';

revoke all on function antifraude.perfil_por_id(uuid) from public, anon, authenticated;
grant execute on function antifraude.perfil_por_id(uuid) to authenticated, qtpillo_worker, qtpillo_simulador;

-- El pipeline publica la clasificación mientras analiza; una decisión humana o una corrida
-- cerrada ya no admiten sustituirla, tampoco desde el simulador.
create or replace function public.reportes_clasificacion_worker_guardia()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if current_user in ('qtpillo_worker', 'qtpillo_simulador')
     and new.clasificacion_vigente_id is distinct from old.clasificacion_vigente_id
     and old.estado <> 'en_analisis' then
    raise exception 'clasificacion_fuera_de_analisis: el pipeline no sustituye una clasificacion cerrada';
  end if;
  return new;
end;
$$;
revoke all on function public.reportes_clasificacion_worker_guardia() from public, anon, authenticated;

grant execute on function public.registrar_evaluacion_corrida(jsonb) to qtpillo_simulador;
