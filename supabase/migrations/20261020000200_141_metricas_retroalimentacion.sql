-- =============================================================================
-- QTPillo · lote 141 · métricas de la retroalimentación del equipo
-- Fuente: docs/arquitectura/modelo-datos.md (§5.7 retroalimentación, §7.2 métricas) ·
--         docs/arquitectura/decisiones.md (DA-12, DA-67 origen por el score vigente, DA-79
--         evaluación continua y sesgo de verificación, DA-90 acierto por campo y fuente sin
--         doble cuenta, descartes como auditoría por muestreo) ·
--         packages/contracts/schemas/metricas_retroalimentacion.v1.json
-- Depende de: 02 (origen_dato), 03 (app_es_validador, app_es_anonimo), 11 (decisiones),
--             114 (metricas_guardas, metricas_universo,
--             reportes_recibido_idx), 140 (retroalimentaciones, campo_retroalimentacion,
--             fuente_sugerencia, veredicto_retroalimentacion)
-- Idempotente: sí (create or replace con la misma firma, revoke y grant repetibles; sin datos)
-- =============================================================================
-- Qué garantiza:
--   1. metricas_guardas exige validación o administración CON CUENTA: una sesión anónima
--      recibe 42501 metricas_no_autorizadas aunque su perfil tuviera ese rol. Misma firma,
--      seguridad, volatilidad y EXECUTE (ninguno) que en el lote 114, así que la guarda cubre
--      también metricas_evaluacion_continua y metricas_impacto.
--   2. metricas_retroalimentacion(p_origen, p_desde, p_hasta, p_ciudad_id) devuelve
--      metricas_retroalimentacion.v1, solo a validación y administración con cuenta, con los
--      errores y el orden de metricas_guardas (42501 metricas_no_autorizadas; P0001
--      origen_invalido, rango_fechas_invalido, ciudad_invalida).
--   3. El universo es el de metricas_universo (reportes del origen recibidos en el rango de días
--      de America/Bogota, de la ciudad si se filtra, por el origen del análisis de su score
--      vigente); los reportes del rango sin score vigente solo cuentan en universo.sin_origen.
--   4. Solo cuentan las retroalimentaciones vigentes (las que nadie reemplazó), de cualquier
--      persona del equipo. por_campo agrupa por campo y fuente de la sugerencia; cobertura
--      mide qué parte de lo revisado (reportes con decisión humana) tiene retroalimentación;
--      descartados es la auditoría por muestreo de los descartes de la IA (veredictos sobre la
--      evaluación de autenticidad); acuerdo cuenta, por campo, los pares de personas que
--      opinaron sobre el mismo objetivo y cuántos coinciden en el veredicto.
--   5. Mide solo lo que el equipo revisó y opinó (sesgo de verificación) y no repite la
--      concordancia del código propuesto con el confirmado de metricas_evaluacion_continua.
--      Solo conteos y enums: ningún uuid, placa, coordenada, texto ni identificador de persona.
--   6. EXECUTE solo authenticated (la guarda de rol va dentro).
-- =============================================================================
begin;

-- -----------------------------------------------------------------------------
-- 1. metricas_guardas — V/A con cuenta
-- -----------------------------------------------------------------------------
-- Cuerpo del lote 114 con una condición más en el primer error: la sesión anónima. Errores,
-- en este orden:
--   42501 metricas_no_autorizadas  sin rol de validación o administración, o sesión anónima
--   P0001 origen_invalido          p_origen nulo
--   P0001 rango_fechas_invalido    fechas nulas, hasta < desde o más de 366 días
--   P0001 ciudad_invalida          p_ciudad_id que no es un código DANE de 5 dígitos
create or replace function public.metricas_guardas(
  p_origen    public.origen_dato,
  p_desde     date,
  p_hasta     date,
  p_ciudad_id text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.app_es_validador() or public.app_es_anonimo() then
    raise exception using errcode = '42501',
      message = 'metricas_no_autorizadas: las metricas son de validacion y administracion';
  end if;
  if p_origen is null then
    raise exception using errcode = 'P0001',
      message = 'origen_invalido: el origen es real o simulado';
  end if;
  if p_desde is null or p_hasta is null or p_hasta < p_desde or (p_hasta - p_desde) + 1 > 366 then
    raise exception using errcode = 'P0001',
      message = 'rango_fechas_invalido: desde <= hasta y como maximo 366 dias';
  end if;
  if p_ciudad_id is not null and p_ciudad_id !~ '^[0-9]{5}$' then
    raise exception using errcode = 'P0001',
      message = 'ciudad_invalida: la ciudad es un codigo DANE de 5 digitos';
  end if;
end;
$$;

comment on function public.metricas_guardas(public.origen_dato, date, date, text) is
  'QTPillo: guardas comunes de metricas_evaluacion_continua, metricas_impacto y '
  'metricas_retroalimentacion (rol de validación o administración con cuenta, origen, rango '
  'de 1 a 366 días y ciudad DANE), con los errores y el orden de metricas_operacion. Sin '
  'EXECUTE para clientes.';

-- -----------------------------------------------------------------------------
-- 2. metricas_retroalimentacion
-- -----------------------------------------------------------------------------
-- «Nadie la reemplazó» usa retroalimentaciones_reemplaza_uq y el filtro por reporte
-- retroalimentaciones_reporte_idx (lote 140).
create or replace function public.metricas_retroalimentacion(
  p_origen    public.origen_dato,
  p_desde     date,
  p_hasta     date,
  p_ciudad_id text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_inicio    timestamptz;
  v_fin       timestamptz;
  v_resultado jsonb;
begin
  perform public.metricas_guardas(p_origen, p_desde, p_hasta, p_ciudad_id);

  v_inicio := p_desde::timestamp at time zone 'America/Bogota';
  v_fin    := (p_hasta + 1)::timestamp at time zone 'America/Bogota';

  with u as materialized (
    select m.reporte_id,
           m.resultado,
           exists (select 1 from public.decisiones d where d.reporte_id = m.reporte_id) as revisado
      from public.metricas_universo(p_origen, p_desde, p_hasta, p_ciudad_id) m
  ),
  -- Vigentes: las que ninguna otra reemplaza.
  v as materialized (
    select r.reporte_id, r.validador_id, r.campo, r.fuente, r.veredicto,
           r.objetivo_tipo, r.objetivo_id, r.objetivo_clave, r.objetivo_evidencia_id
      from public.retroalimentaciones r
      join u on u.reporte_id = r.reporte_id
     where not exists (select 1 from public.retroalimentaciones x where x.reemplaza_id = r.id)
  ),
  por_campo as (
    select v.campo, v.fuente,
           count(*)                                          as n,
           count(*) filter (where v.veredicto = 'correcto')     as correctos,
           count(*) filter (where v.veredicto = 'incorrecto')   as incorrectos,
           count(*) filter (where v.veredicto = 'parcial')      as parciales,
           count(*) filter (where v.veredicto = 'no_evaluable') as no_evaluables
      from v
     group by v.campo, v.fuente
  ),
  cobertura_campo as (
    select v.campo, count(distinct v.reporte_id) as reportes
      from v
      join u on u.reporte_id = v.reporte_id and u.revisado
     group by v.campo
  ),
  -- Un objetivo es la misma sugerencia: reporte, campo y objetivo completo. Cada persona
  -- tiene a lo sumo una vigente por objetivo (registrar_retroalimentacion lo garantiza).
  objetivos as (
    select v.campo,
           count(*) as personas,
           count(*) filter (where v.veredicto = 'correcto')     as c,
           count(*) filter (where v.veredicto = 'incorrecto')   as i,
           count(*) filter (where v.veredicto = 'parcial')      as p,
           count(*) filter (where v.veredicto = 'no_evaluable') as ne
      from v
     group by v.reporte_id, v.campo, v.objetivo_tipo, v.objetivo_id, v.objetivo_clave,
              v.objetivo_evidencia_id
    having count(*) >= 2
  ),
  acuerdo as (
    select o.campo,
           count(*) as objetivos,
           sum(o.personas * (o.personas - 1) / 2) as pares,
           sum(o.c * (o.c - 1) / 2 + o.i * (o.i - 1) / 2 + o.p * (o.p - 1) / 2
               + o.ne * (o.ne - 1) / 2) as coinciden
      from objetivos o
     group by o.campo
  )
  select jsonb_build_object(
    'version',     1,
    'origen',      p_origen,
    'desde',       to_char(p_desde, 'YYYY-MM-DD'),
    'hasta',       to_char(p_hasta, 'YYYY-MM-DD'),
    'ciudad_id',   p_ciudad_id,
    'generado_en', now(),
    'universo', jsonb_build_object(
      'reportes',              (select count(*) from u),
      'con_decision',          (select count(*) from u where u.revisado),
      'con_retroalimentacion', (select count(distinct v.reporte_id) from v),
      'sin_origen',            (select count(*) from public.reportes r
                                 where r.recibido_en >= v_inicio
                                   and r.recibido_en <  v_fin
                                   and (p_ciudad_id is null or r.ciudad_id = p_ciudad_id)
                                   and r.score_vigente_id is null)),
    'por_campo', coalesce((
      select jsonb_agg(jsonb_build_object('campo', pc.campo, 'fuente', pc.fuente, 'n', pc.n,
                                          'correctos', pc.correctos, 'incorrectos', pc.incorrectos,
                                          'parciales', pc.parciales, 'no_evaluables', pc.no_evaluables)
                       order by pc.campo, pc.fuente)
        from por_campo pc), '[]'::jsonb),
    'cobertura', jsonb_build_object(
      'revisados',             (select count(*) from u where u.revisado),
      'con_retroalimentacion', (select count(distinct v.reporte_id) from v
                                  join u on u.reporte_id = v.reporte_id and u.revisado),
      'por_campo', coalesce((
        select jsonb_agg(jsonb_build_object('campo', cc.campo, 'reportes', cc.reportes)
                         order by cc.campo)
          from cobertura_campo cc), '[]'::jsonb)),
    'descartados', jsonb_build_object(
      'reportes',              (select count(*) from u where u.resultado = 'descartado_ia'),
      'con_retroalimentacion', (select count(distinct v.reporte_id) from v
                                  join u on u.reporte_id = v.reporte_id
                                 where u.resultado = 'descartado_ia'),
      'correctos',     (select count(*) from v join u on u.reporte_id = v.reporte_id
                         where u.resultado = 'descartado_ia' and v.campo = 'evaluacion_autenticidad'
                           and v.veredicto = 'correcto'),
      'incorrectos',   (select count(*) from v join u on u.reporte_id = v.reporte_id
                         where u.resultado = 'descartado_ia' and v.campo = 'evaluacion_autenticidad'
                           and v.veredicto = 'incorrecto'),
      'no_evaluables', (select count(*) from v join u on u.reporte_id = v.reporte_id
                         where u.resultado = 'descartado_ia' and v.campo = 'evaluacion_autenticidad'
                           and v.veredicto = 'no_evaluable')),
    'acuerdo', coalesce((
      select jsonb_agg(jsonb_build_object('campo', a.campo, 'objetivos', a.objetivos,
                                          'pares', a.pares, 'coinciden', a.coinciden)
                       order by a.campo)
        from acuerdo a), '[]'::jsonb))
    into v_resultado;

  return v_resultado;
end;
$$;

comment on function public.metricas_retroalimentacion(public.origen_dato, date, date, text) is
  'QTPillo: metricas_retroalimentacion.v1 de un solo origen (el del análisis del score '
  'vigente; sin score vigente solo en universo.sin_origen): acierto de las sugerencias por '
  'campo y fuente según las retroalimentaciones vigentes del equipo, cobertura sobre lo '
  'revisado, auditoría de los descartes de la IA y acuerdo entre personas. Mide lo que el '
  'equipo revisó (sesgo de verificación) y no repite la concordancia del código de '
  'metricas_evaluacion_continua. Solo conteos y enums. Solo validador y administrador. '
  'Errores: 42501 metricas_no_autorizadas; P0001 origen_invalido | rango_fechas_invalido | '
  'ciudad_invalida.';

-- -----------------------------------------------------------------------------
-- 3. EXECUTE
-- -----------------------------------------------------------------------------
revoke all on function public.metricas_guardas(public.origen_dato, date, date, text)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.metricas_retroalimentacion(public.origen_dato, date, date, text)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
grant execute on function public.metricas_retroalimentacion(public.origen_dato, date, date, text)
  to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Comprobación final del estado
-- -----------------------------------------------------------------------------
do $$
declare
  v_rol   text;
  v_firma text := 'public.metricas_retroalimentacion(public.origen_dato,date,date,text)';
begin
  if not exists (select 1 from pg_catalog.pg_proc p
                  where p.oid = v_firma::regprocedure
                    and p.prosecdef
                    and p.provolatile = 's'
                    and p.proconfig = array['search_path=""']) then
    raise exception 'lote_141: % no es security definer, stable y con search_path vacio', v_firma;
  end if;
  foreach v_rol in array array['anon', 'authenticated', 'service_role', 'qtpillo_api',
                               'qtpillo_worker', 'qtpillo_simulador'] loop
    if has_function_privilege(v_rol, v_firma, 'EXECUTE') <> (v_rol = 'authenticated') then
      raise exception 'lote_141: EXECUTE de % sobre % no es el esperado', v_rol, v_firma;
    end if;
  end loop;
  if exists (select 1 from pg_catalog.pg_proc p
              cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
              where p.oid = v_firma::regprocedure
                and a.grantee = 0
                and a.privilege_type = 'EXECUTE') then
    raise exception 'lote_141: PUBLIC conserva EXECUTE sobre %', v_firma;
  end if;
  -- metricas_guardas: misma seguridad que en el lote 114 y sin EXECUTE para nadie.
  if not exists (select 1 from pg_catalog.pg_proc p
                  where p.oid = 'public.metricas_guardas(public.origen_dato,date,date,text)'::regprocedure
                    and p.prosecdef and p.provolatile = 's'
                    and p.proconfig = array['search_path=""']
                    and pg_catalog.pg_get_functiondef(p.oid) like '%app_es_anonimo()%') then
    raise exception 'lote_141: metricas_guardas no exige cuenta no anonima';
  end if;
  foreach v_rol in array array['anon', 'authenticated', 'service_role', 'qtpillo_api',
                               'qtpillo_worker', 'qtpillo_simulador'] loop
    if has_function_privilege(v_rol, 'public.metricas_guardas(public.origen_dato,date,date,text)', 'EXECUTE') then
      raise exception 'lote_141: % ejecuta metricas_guardas', v_rol;
    end if;
  end loop;
  if (select count(*) from pg_catalog.pg_proc p
        join pg_catalog.pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'metricas_guardas') <> 1 then
    raise exception 'lote_141: metricas_guardas debe tener una sola firma';
  end if;
end
$$;

commit;
