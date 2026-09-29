-- =============================================================================
-- QTPillo · lote 114 · métricas de evaluación continua e impacto
-- Fuente: docs/arquitectura/modelo-datos.md (§5.4 reportes, §5.5 analisis, §5.7 decisiones,
--         §7 antifraude) · docs/arquitectura/decisiones.md (DA-12, DA-67, DA-79 evaluación
--         continua con la decisión humana como referencia y sesgo de verificación, DA-80
--         analítica de impacto sin identificables con cifras exactas para validación y
--         administración) · packages/contracts/schemas/metricas_evaluacion_continua.v1.json
--         y metricas_impacto.v1.json
-- Depende de: 02 (origen_dato, estado_reporte, decision_umbral, categoria_motivo,
--             tipo_vehiculo, accion_decision, via_decision, etapa_analisis, estado_etapa,
--             familia_senal, politica_senal, estado_senal), 03 (app_es_validador),
--             04 (avisos_legales), 06 (reportes), 07 (senales_catalogo, perfiles_ejecucion),
--             08 (analisis, analisis_etapas, clasificaciones, vehiculos_reporte),
--             09 (antifraude.scores, senales_antifraude), 10 (custodia_eventos),
--             11 (decisiones), 14 y 31 (revoke por defecto y ACL de funciones),
--             28 (neurocnt_ejecuciones, extracciones_visuales, evaluaciones_normativas),
--             62 (estado_senal shadow), 97 (antifraude.politica_senal_perfil: política
--             efectiva de una señal en un perfil), 99 (guardas y mensajes de
--             metricas_operacion), 102 (vehiculos_reporte.intento_estado y consulta_fallida)
-- Idempotente: sí (create index if not exists, create or replace con la misma firma,
--              revoke y grant repetibles; sin datos)
-- =============================================================================
-- Qué garantiza:
--   1. metricas_evaluacion_continua(p_origen, p_desde, p_hasta, p_ciudad_id) devuelve
--      metricas_evaluacion_continua.v1 y metricas_impacto(...) devuelve metricas_impacto.v1,
--      las dos solo a validación y administración, con los errores de metricas_operacion en
--      el mismo orden (42501 metricas_no_autorizadas; P0001 origen_invalido,
--      rango_fechas_invalido, ciudad_invalida), que concentra metricas_guardas().
--   2. El universo de ambas lo fija metricas_universo(): reportes recibidos en
--      [desde, hasta] (días de America/Bogota sobre recibido_en, extremos incluidos), de la
--      ciudad si se filtra, cuyo score vigente sale de un análisis con origen_dato = p_origen
--      (DA-67). Un reporte real y uno simulado nunca caen en la misma respuesta; los
--      reportes del rango sin score vigente solo cuentan en universo.sin_origen. Los datos
--      por corrida (señales, etapas, clasificaciones, costo) son los de corridas del mismo
--      origen; la lectura de placa y el tipo de vehículo detectado son los del reporte
--      (vehiculos_reporte no tiene analisis_id) y pueden venir de una corrida anterior a la
--      del score vigente. Un reporte purgado cuenta con el estado que tenía al purgarse
--      (evento estado_cambiado de la custodia), como en metricas_operacion.
--   3. resultado de cada reporte: aprobado, rechazado o devuelto por su estado;
--      duplicado_humano si la última decisión es marcar_duplicado y duplicado_ia si no;
--      descartado_ia; en_espera (en_revision); en_proceso para el resto. motivo es la
--      categoria_motivo de la última decisión (creado_en desc, id desc) solo cuando el
--      resultado es rechazado o devuelto.
--   4. Las salidas solo llevan conteos, percentiles, umbrales, enums y claves o códigos de
--      catálogo: ningún uuid, placa, coordenada, número de expediente, texto libre ni
--      identificador de autor o validador, y ninguna lista por placa, autor o reporte. Las
--      cifras de impacto son exactas (sin supresión k): la audiencia es validación y
--      administración, como en metricas_operacion (DA-80).
--   5. Ninguna de las dos recalcula verificar_cadena(): la integridad no forma parte de
--      estas salidas. Cada arreglo está acotado por el dominio de sus claves (los maxItems
--      del contrato); umbrales y pares se limitan además a su maxItems.
--   6. EXECUTE: las dos RPC solo authenticated (la guarda de rol va dentro);
--      metricas_guardas y metricas_universo no las ejecuta ningún rol de cliente ni de
--      conexión. reportes_recibido_idx sirve el filtro por rango sin ciudad.
-- =============================================================================
begin;

-- -----------------------------------------------------------------------------
-- 1. Índice del rango de recepción (sin filtro de ciudad)
-- -----------------------------------------------------------------------------
-- reportes_ciudad_recibido_idx (ciudad_id, recibido_en) solo sirve con ciudad; sin ella el
-- rango de fechas necesita su propio índice.
create index if not exists reportes_recibido_idx on public.reportes (recibido_en);

-- -----------------------------------------------------------------------------
-- 2. metricas_guardas — rol y parámetros de las métricas del backoffice
-- -----------------------------------------------------------------------------
-- Errores, en este orden (idénticos a metricas_operacion):
--   42501 metricas_no_autorizadas  la sesión no es de validación ni administración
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
  if not public.app_es_validador() then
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
  'QTPillo: guardas comunes de metricas_evaluacion_continua y metricas_impacto (rol de '
  'validación o administración, origen, rango de 1 a 366 días y ciudad DANE), con los '
  'errores y el orden de metricas_operacion. Sin EXECUTE para clientes.';

-- -----------------------------------------------------------------------------
-- 3. metricas_universo — reportes de un origen en el rango, con su resultado
-- -----------------------------------------------------------------------------
-- Una fila por reporte recibido en [p_desde, p_hasta] (días de Bogotá), de la ciudad si se
-- filtra, cuyo score vigente sale de un análisis con origen_dato = p_origen. No aplica
-- guardas: solo la invocan las RPC después de metricas_guardas(). Es security invoker: corre
-- con los privilegios de la RPC definer que la llama y no concentra privilegios propios.
create or replace function public.metricas_universo(
  p_origen    public.origen_dato,
  p_desde     date,
  p_hasta     date,
  p_ciudad_id text)
returns table (
  reporte_id              uuid,
  autor_id                uuid,
  estado_final            public.estado_reporte,
  tipo_vehiculo_declarado public.tipo_vehiculo,
  aviso_legal_id          uuid,
  con_relato              boolean,
  analisis_id             uuid,
  score_id                uuid,
  perfil_ejecucion_id     uuid,
  score                   numeric,
  banda                   public.decision_umbral,
  umbral_bajo             numeric,
  umbral_alto             numeric,
  revision_sugerida       boolean,
  vetado                  boolean,
  resultado               text,
  motivo                  public.categoria_motivo)
language sql
stable
security invoker
set search_path = ''
as $$
  with base as (
    select r.id,
           r.autor_id,
           r.estado,
           r.tipo_vehiculo_declarado,
           r.aviso_legal_id,
           nullif(btrim(r.descripcion_ciudadano), '') is not null as con_relato,
           s.analisis_id,
           s.id                  as score_id,
           s.perfil_ejecucion_id,
           s.score,
           s.decision_umbral,
           s.umbral_bajo,
           s.umbral_alto,
           s.revision_sugerida,
           jsonb_array_length(s.vetos_aplicados) > 0 as vetado
      from public.reportes r
      join antifraude.scores s on s.id = r.score_vigente_id
      join public.analisis a   on a.id = s.analisis_id
     where r.recibido_en >= (p_desde::timestamp at time zone 'America/Bogota')
       and r.recibido_en <  ((p_hasta + 1)::timestamp at time zone 'America/Bogota')
       and (p_ciudad_id is null or r.ciudad_id = p_ciudad_id)
       and a.origen_dato = p_origen
  ),
  con_estado as (
    select b.*,
           case when b.estado = 'purgado'
                then coalesce((
                  select (ce.payload ->> 'de')::public.estado_reporte
                    from public.custodia_eventos ce
                   where ce.reporte_id = b.id
                     and ce.accion = 'estado_cambiado'
                     and ce.payload ->> 'a' = 'purgado'
                   order by ce.secuencia desc
                   limit 1), b.estado)
                else b.estado end as final,
           ud.accion           as ultima_accion,
           ud.categoria_motivo as ultimo_motivo
      from base b
      left join lateral (
        select d.accion, d.categoria_motivo
          from public.decisiones d
         where d.reporte_id = b.id
         order by d.creado_en desc, d.id desc
         limit 1) ud on true
  )
  select c.id,
         c.autor_id,
         c.final,
         c.tipo_vehiculo_declarado,
         c.aviso_legal_id,
         c.con_relato,
         c.analisis_id,
         c.score_id,
         c.perfil_ejecucion_id,
         c.score,
         c.decision_umbral,
         c.umbral_bajo,
         c.umbral_alto,
         c.revision_sugerida,
         c.vetado,
         case c.final
           when 'aprobado'    then 'aprobado'
           when 'rechazado'   then 'rechazado'
           when 'devuelto'    then 'devuelto'
           when 'duplicado'   then case when c.ultima_accion = 'marcar_duplicado'
                                        then 'duplicado_humano' else 'duplicado_ia' end
           when 'descartado'  then 'descartado_ia'
           when 'en_revision' then 'en_espera'
           else 'en_proceso'
         end,
         case when c.final in ('rechazado', 'devuelto') then c.ultimo_motivo end
    from con_estado c
$$;

comment on function public.metricas_universo(public.origen_dato, date, date, text) is
  'QTPillo: universo de metricas_evaluacion_continua y metricas_impacto: reportes de un '
  'origen (el origen_dato del análisis de su score vigente) recibidos en el rango de días '
  'de America/Bogota, con estado final (el previo a purgado si se purgó), resultado y '
  'motivo. Uso interno de las RPC; sin EXECUTE para clientes.';

-- -----------------------------------------------------------------------------
-- 4. metricas_evaluacion_continua — subpestaña Producción de Evaluación
-- -----------------------------------------------------------------------------
-- Bloques (contrato metricas_evaluacion_continua.v1):
--   triage         bins least(100, floor(score)) × banda × resultado × motivo
--   umbrales       por perfil y par de umbrales, con el último cálculo
--   clasificacion  reportes cuya última decisión es aprobar; pares propuesta–confirmación
--                  con en_candidatas (el código confirmado aparece en alguna clasificación
--                  no humana del análisis vigente)
--   guardrails     clasificaciones no humanas de los análisis vigentes, por fuente
--   costo          todas las corridas del origen de los reportes del universo (también las
--                  no vigentes): VLM, extracción y evaluación de NeuroCNT
--   etapas         analisis_etapas de los análisis vigentes; p50/p95 de las etapas ok
--   total          duración de los análisis vigentes completados
--   senales        mediciones de los análisis vigentes por señal del catálogo; politica =
--                  antifraude.politica_senal_perfil del perfil del score vigente más
--                  reciente del universo (la efectiva, no la del catálogo); vetos =
--                  entradas de vetos_aplicados de los scores vigentes con esa clave
--   placa          vehículo objetivo de cada reporte (conteos, nunca la placa); la lectura
--                  es la del reporte y puede venir de una corrida anterior a la del score
--                  vigente
create or replace function public.metricas_evaluacion_continua(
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
    select * from public.metricas_universo(p_origen, p_desde, p_hasta, p_ciudad_id)
  ),
  triage as (
    select least(100, floor(u.score))::integer as score, u.banda, u.resultado, u.motivo,
           count(*) as n
      from u
     group by 1, 2, 3, 4
  ),
  umbrales as (
    select p.clave as perfil_clave, u.umbral_bajo, u.umbral_alto, count(*) as reportes,
           max(s.calculado_en) as ultimo_calculo
      from u
      join antifraude.perfiles_ejecucion p on p.id = u.perfil_ejecucion_id
      join antifraude.scores s             on s.id = u.score_id
     group by 1, 2, 3
  ),
  -- Las búsquedas por reporte filtran también por reporte_id para usar
  -- clasificaciones_reporte_idx (no hay índice por analisis_id).
  aprobaciones as (
    select ud.codigo_confirmado, ud.clasificacion_ia_id,
           exists (select 1 from public.clasificaciones c2
                    where c2.reporte_id = u.reporte_id
                      and c2.analisis_id = u.analisis_id
                      and c2.fuente <> 'humano'
                      and c2.codigo_infraccion = ud.codigo_confirmado) as en_candidatas
      from u
      cross join lateral (
        select d.accion, d.codigo_confirmado, d.clasificacion_ia_id
          from public.decisiones d
         where d.reporte_id = u.reporte_id
         order by d.creado_en desc, d.id desc
         limit 1) ud
     where ud.accion = 'aprobar'
  ),
  pares as (
    select cl.codigo_infraccion as propuesto,
           cl.fuente::text      as fuente,
           ap.codigo_confirmado as confirmado,
           ap.en_candidatas,
           count(*) as n
      from aprobaciones ap
      left join public.clasificaciones cl
             on cl.id = ap.clasificacion_ia_id and cl.fuente <> 'humano'
     group by 1, 2, 3, 4
  ),
  guardrails as (
    select c.fuente::text as fuente,
           count(*) as clasificaciones,
           count(*) filter (where c.esquema_valido) as esquema_valido,
           count(*) filter (where coalesce((c.guardrails ->> 'texto_en_imagen') = 'true', false))      as texto_en_imagen,
           count(*) filter (where coalesce((c.guardrails ->> 'inyeccion_sospechosa') = 'true', false)) as inyeccion_sospechosa,
           count(*) filter (where coalesce((c.guardrails ->> 'salida_truncada') = 'true', false))      as salida_truncada,
           count(*) filter (where coalesce((c.guardrails ->> 'fuera_de_catalogo') = 'true', false))    as fuera_de_catalogo
      from public.clasificaciones c
     where c.analisis_id in (select u.analisis_id from u)
       and c.fuente <> 'humano'
     group by 1
  ),
  corridas as (
    select a.id
      from public.analisis a
     where a.reporte_id in (select u.reporte_id from u)
       and a.origen_dato = p_origen
  ),
  costo as (
    select 'clasificacion_vlm' as componente, 1 as orden,
           count(*) as llamadas, count(c.costo_usd) as con_costo,
           coalesce(sum(c.tokens_entrada), 0) as tokens_entrada,
           coalesce(sum(c.tokens_salida), 0)  as tokens_salida,
           sum(c.costo_usd) as costo_usd
      from public.clasificaciones c
     where c.fuente = 'vlm'
       and c.analisis_id in (select k.id from corridas k)
    union all
    select 'neurocnt_extraccion', 2,
           count(*), count(ev.costo_usd),
           coalesce(sum(ev.tokens_entrada), 0), coalesce(sum(ev.tokens_salida), 0),
           sum(ev.costo_usd)
      from public.extracciones_visuales ev
      join public.neurocnt_ejecuciones ne on ne.id = ev.ejecucion_id
     where ne.analisis_id in (select k.id from corridas k)
    union all
    select 'neurocnt_evaluacion', 3,
           count(*), count(en.costo_usd),
           coalesce(sum(en.tokens_entrada), 0), coalesce(sum(en.tokens_salida), 0),
           sum(en.costo_usd)
      from public.evaluaciones_normativas en
      join public.neurocnt_ejecuciones ne on ne.id = en.ejecucion_id
     where ne.analisis_id in (select k.id from corridas k)
  ),
  etapas_vigentes as (
    select e.etapa, e.orden, e.estado, e.motivo_omision, e.duracion_ms
      from public.analisis_etapas e
     where e.analisis_id in (select u.analisis_id from u)
  ),
  etapas as (
    select ev.etapa,
           percentile_disc(0.5) within group (order by ev.orden) as orden,
           count(*) as corridas,
           count(*) filter (where ev.estado = 'ok')      as ok,
           count(*) filter (where ev.estado = 'omitida') as omitidas,
           count(*) filter (where ev.estado = 'fallido') as fallidas,
           round((percentile_cont(0.5) within group (order by ev.duracion_ms)
                    filter (where ev.estado = 'ok' and ev.duracion_ms >= 0))::numeric, 1) as p50_ms,
           round((percentile_cont(0.95) within group (order by ev.duracion_ms)
                    filter (where ev.estado = 'ok' and ev.duracion_ms >= 0))::numeric, 1) as p95_ms
      from etapas_vigentes ev
     group by ev.etapa
  ),
  omisiones as (
    select ev.etapa, ev.motivo_omision as motivo, count(*) as n
      from etapas_vigentes ev
     where ev.estado = 'omitida'
       and ev.motivo_omision is not null
     group by 1, 2
  ),
  mediciones as (
    select sa.clave, sa.estado_evaluacion, sa.puntaje, u.reporte_id, u.resultado, u.motivo
      from antifraude.senales_antifraude sa
      join u on u.analisis_id = sa.analisis_id
  ),
  vetos as (
    select v.elemento ->> 'clave' as clave, count(*) as n
      from u
      join antifraude.scores s on s.id = u.score_id
      cross join lateral jsonb_array_elements(s.vetos_aplicados) as v(elemento)
     group by 1
  ),
  por_senal as (
    select m.clave,
           count(*) as mediciones,
           count(*) filter (where m.estado_evaluacion = 'evaluada') as evaluadas,
           count(*) filter (where m.estado_evaluacion = 'omitida')  as omitidas,
           count(*) filter (where m.estado_evaluacion = 'fallida')  as fallidas,
           round((percentile_cont(0.5) within group (order by m.puntaje)
                    filter (where m.estado_evaluacion = 'evaluada' and m.puntaje is not null))::numeric, 2)
             as puntaje_p50
      from mediciones m
     group by m.clave
  ),
  minimos as (
    select m.clave, m.reporte_id,
           bool_or(m.resultado = 'aprobado') as aprobado,
           bool_or(m.resultado = 'rechazado' and m.motivo = 'fraude_sospechado') as rechazado_fraude,
           min(m.puntaje) as minimo
      from mediciones m
     where m.estado_evaluacion = 'evaluada'
       and m.puntaje is not null
     group by 1, 2
  ),
  por_grupo as (
    select mi.clave,
           count(*) filter (where mi.aprobado) as aprobados,
           round((percentile_cont(0.5) within group (order by mi.minimo)
                    filter (where mi.aprobado))::numeric, 2) as aprobados_p50,
           count(*) filter (where mi.rechazado_fraude) as rechazados_fraude,
           round((percentile_cont(0.5) within group (order by mi.minimo)
                    filter (where mi.rechazado_fraude))::numeric, 2) as rechazados_fraude_p50
      from minimos mi
     group by mi.clave
  ),
  perfil_referencia as (
    select s.perfil_ejecucion_id as perfil_id
      from u
      join antifraude.scores s on s.id = u.score_id
     order by s.calculado_en desc, s.id desc
     limit 1
  ),
  senales as (
    select k.clave,
           coalesce(ps.mediciones, 0) as mediciones,
           coalesce(ps.evaluadas, 0)  as evaluadas,
           coalesce(ps.omitidas, 0)   as omitidas,
           coalesce(ps.fallidas, 0)   as fallidas,
           coalesce(v.n, 0)           as vetos,
           ps.puntaje_p50,
           jsonb_build_object('reportes', coalesce(pg.aprobados, 0),
                              'puntaje_p50', pg.aprobados_p50) as aprobados,
           jsonb_build_object('reportes', coalesce(pg.rechazados_fraude, 0),
                              'puntaje_p50', pg.rechazados_fraude_p50) as rechazados_fraude
      from (select m.clave from mediciones m union select vt.clave from vetos vt) k
      left join por_senal ps on ps.clave = k.clave
      left join por_grupo pg on pg.clave = k.clave
      left join vetos v      on v.clave = k.clave
  )
  select jsonb_build_object(
    'version', 1,
    'origen', p_origen,
    'desde', to_char(p_desde, 'YYYY-MM-DD'),
    'hasta', to_char(p_hasta, 'YYYY-MM-DD'),
    'ciudad_id', p_ciudad_id,
    'generado_en', now(),
    'universo', jsonb_build_object(
      'reportes', (select count(*) from u),
      'con_decision', (select count(*) from u
                        where exists (select 1 from public.decisiones d where d.reporte_id = u.reporte_id)),
      'sin_origen', (select count(*) from public.reportes r
                      where r.recibido_en >= v_inicio
                        and r.recibido_en <  v_fin
                        and (p_ciudad_id is null or r.ciudad_id = p_ciudad_id)
                        and r.score_vigente_id is null)),
    'triage', coalesce((
      select jsonb_agg(jsonb_build_object('score', t.score, 'banda', t.banda, 'resultado', t.resultado,
                                          'motivo', t.motivo, 'n', t.n)
                       order by t.score, t.banda,
                                array_position(array['aprobado', 'rechazado', 'devuelto', 'duplicado_humano',
                                                     'duplicado_ia', 'descartado_ia', 'en_espera', 'en_proceso'],
                                               t.resultado),
                                t.motivo nulls first)
        from triage t), '[]'::jsonb),
    'umbrales', coalesce((
      select jsonb_agg(jsonb_build_object('perfil_clave', x.perfil_clave, 'umbral_bajo', x.umbral_bajo,
                                          'umbral_alto', x.umbral_alto, 'reportes', x.reportes,
                                          'ultimo_calculo', x.ultimo_calculo)
                       order by x.ultimo_calculo desc, x.perfil_clave)
        from (select * from umbrales um order by um.ultimo_calculo desc, um.perfil_clave limit 50) x),
      '[]'::jsonb),
    'clasificacion', jsonb_build_object(
      'aprobaciones', (select count(*) from aprobaciones),
      'pares', coalesce((
        select jsonb_agg(jsonb_build_object('propuesto', x.propuesto, 'fuente', x.fuente,
                                            'confirmado', x.confirmado, 'en_candidatas', x.en_candidatas,
                                            'n', x.n)
                         order by x.n desc, x.confirmado, x.propuesto nulls last, x.fuente nulls last,
                                  x.en_candidatas)
          from (select * from pares pa
                 order by pa.n desc, pa.confirmado, pa.propuesto nulls last, pa.fuente nulls last,
                          pa.en_candidatas
                 limit 4096) x), '[]'::jsonb)),
    'guardrails', coalesce((
      select jsonb_agg(jsonb_build_object('fuente', g.fuente, 'clasificaciones', g.clasificaciones,
                                          'esquema_valido', g.esquema_valido,
                                          'texto_en_imagen', g.texto_en_imagen,
                                          'inyeccion_sospechosa', g.inyeccion_sospechosa,
                                          'salida_truncada', g.salida_truncada,
                                          'fuera_de_catalogo', g.fuera_de_catalogo)
                       order by array_position(array['vlm', 'motor_reglas', 'neurocnt'], g.fuente))
        from guardrails g), '[]'::jsonb),
    'costo', jsonb_build_object(
      'corridas', (select count(*) from corridas),
      'componentes', coalesce((
        select jsonb_agg(jsonb_build_object('componente', c.componente, 'llamadas', c.llamadas,
                                            'con_costo', c.con_costo, 'tokens_entrada', c.tokens_entrada,
                                            'tokens_salida', c.tokens_salida, 'costo_usd', c.costo_usd)
                         order by c.orden)
          from costo c
         where c.llamadas > 0), '[]'::jsonb)),
    'etapas', coalesce((
      select jsonb_agg(jsonb_build_object(
               'etapa', e.etapa, 'orden', e.orden, 'corridas', e.corridas, 'ok', e.ok,
               'omitidas', e.omitidas, 'fallidas', e.fallidas, 'p50_ms', e.p50_ms, 'p95_ms', e.p95_ms,
               'omisiones', coalesce((
                 select jsonb_agg(jsonb_build_object('motivo', o.motivo, 'n', o.n)
                                  order by array_position(array['sin_sospecha_previa',
                                                                'fuente_externa_no_disponible',
                                                                'dato_ausente', 'no_aplica',
                                                                'desactivada_por_configuracion',
                                                                'senal_bloqueante_no_calculable',
                                                                'recurso_no_accesible'], o.motivo))
                   from omisiones o
                  where o.etapa = e.etapa), '[]'::jsonb))
             order by e.orden, e.etapa)
        from etapas e), '[]'::jsonb),
    'total', (
      select jsonb_build_object(
               'corridas', count(*),
               'p50_ms', round((percentile_cont(0.5) within group (order by a.duracion_ms))::numeric, 1),
               'p95_ms', round((percentile_cont(0.95) within group (order by a.duracion_ms))::numeric, 1))
        from public.analisis a
       where a.id in (select u.analisis_id from u)
         and a.estado = 'completado'
         and a.duracion_ms >= 0),
    'senales', coalesce((
      select jsonb_agg(jsonb_build_object(
               'familia', sc.familia, 'clave', x.clave,
               'politica', coalesce(antifraude.politica_senal_perfil(
                             (select pr.perfil_id from perfil_referencia pr), x.clave), sc.politica),
               'mediciones', x.mediciones, 'evaluadas', x.evaluadas, 'omitidas', x.omitidas,
               'fallidas', x.fallidas, 'vetos', x.vetos, 'puntaje_p50', x.puntaje_p50,
               'aprobados', x.aprobados, 'rechazados_fraude', x.rechazados_fraude)
             order by sc.familia, sc.orden_score_card, x.clave)
        from senales x
        join antifraude.senales_catalogo sc on sc.clave = x.clave), '[]'::jsonb),
    'placa', (
      select jsonb_build_object(
               'vehiculos_objetivo', count(*),
               'intentadas',         count(*) filter (where v.intento_estado <> 'no_intentada'),
               'obtenidas',          count(*) filter (where v.intento_estado = 'obtenida'),
               'sin_resultado',      count(*) filter (where v.intento_estado = 'sin_resultado'),
               'en_curso',           count(*) filter (where v.intento_estado = 'en_curso'),
               'con_placa',          count(*) filter (where v.placa is not null),
               'legibles',           count(*) filter (where v.placa is not null and v.placa_legible),
               'consulta_fallida',   count(*) filter (where v.consulta_fallida),
               'confianza_p50',      round((percentile_cont(0.5) within group (order by v.placa_confianza)
                                              filter (where v.placa_confianza is not null))::numeric, 4),
               'con_confianza',      count(*) filter (where v.placa_confianza is not null))
        from public.vehiculos_reporte v
       where v.es_objetivo
         and v.reporte_id in (select u.reporte_id from u)))
    into v_resultado;

  return v_resultado;
end;
$$;

comment on function public.metricas_evaluacion_continua(public.origen_dato, date, date, text) is
  'QTPillo: metricas_evaluacion_continua.v1 de un solo origen (el origen_dato del análisis '
  'del score vigente; sin score vigente solo en universo.sin_origen): triage por bins de '
  'score frente al resultado humano, umbrales, concordancia de la clasificación, '
  'guardrails, costo, etapas, duración total, salud de señales (con la política efectiva '
  'del perfil del score vigente más reciente) y lectura de placa, que es la del reporte y '
  'puede venir de una corrida anterior a la del score vigente. Solo '
  'validador y administrador. Rango de 1 a 366 días de America/Bogota. Errores: 42501 '
  'metricas_no_autorizadas; P0001 origen_invalido | rango_fechas_invalido | ciudad_invalida.';

-- -----------------------------------------------------------------------------
-- 5. metricas_impacto — vista Infracciones y ciudadanía
-- -----------------------------------------------------------------------------
-- Bloques (contrato metricas_impacto.v1), en conteos exactos:
--   flujo         banda × resultado
--   infracciones  propuesta principal = clasificación no humana del análisis vigente con
--                 código (confianza desc, creado_en desc, id); confirmados = reportes cuya
--                 última decisión es aprobar, por codigo_confirmado
--   vehiculos     tipo declarado (no_declarado) × tipo del objetivo (no_detectado); el
--                 objetivo es el del reporte (vehiculos_reporte no tiene analisis_id) y
--                 puede venir de una corrida anterior a la del score vigente
--   ciudadania    por autor, sin exponerlo: recurrente si tiene un reporte recibido antes
--                 del inicio del rango; anónima o registrada por auth.users.is_anonymous;
--                 tramos 1 · 2-3 · 4-9 · 10+ siempre presentes
--   placas        placas del vehículo objetivo como cantidades (la lectura del reporte,
--                 con la misma salvedad); reincidencia 1 · 2 · 3+
--   decisiones    todas las decisiones de los reportes del universo por acción × motivo × vía
create or replace function public.metricas_impacto(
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
    select * from public.metricas_universo(p_origen, p_desde, p_hasta, p_ciudad_id)
  ),
  flujo as (
    select u.banda, u.resultado, count(*) as n
      from u
     group by 1, 2
  ),
  -- La propuesta se busca por reporte_id y analisis_id: usa clasificaciones_reporte_idx.
  propuestas as (
    select u.resultado, pr.codigo
      from u
      left join lateral (
        select c.codigo_infraccion as codigo
          from public.clasificaciones c
         where c.reporte_id = u.reporte_id
           and c.analisis_id = u.analisis_id
           and c.fuente <> 'humano'
           and c.codigo_infraccion is not null
         order by c.confianza desc, c.creado_en desc, c.id
         limit 1) pr on true
  ),
  por_propuesta as (
    select p.codigo,
           count(*) as propuestos,
           count(*) filter (where p.resultado = 'aprobado')  as aprobados,
           count(*) filter (where p.resultado = 'rechazado') as rechazados,
           count(*) filter (where p.resultado = 'en_espera') as en_espera
      from propuestas p
     where p.codigo is not null
     group by 1
  ),
  confirmados as (
    select ud.codigo_confirmado as codigo, count(*) as n
      from u
      cross join lateral (
        select d.accion, d.codigo_confirmado
          from public.decisiones d
         where d.reporte_id = u.reporte_id
         order by d.creado_en desc, d.id desc
         limit 1) ud
     where ud.accion = 'aprobar'
       and ud.codigo_confirmado is not null
     group by 1
  ),
  codigos as (
    select coalesce(pp.codigo, cf.codigo) as codigo,
           coalesce(pp.propuestos, 0) as propuestos,
           coalesce(pp.aprobados, 0)  as aprobados,
           coalesce(pp.rechazados, 0) as rechazados,
           coalesce(pp.en_espera, 0)  as en_espera,
           coalesce(cf.n, 0)          as confirmados
      from por_propuesta pp
      full join confirmados cf on cf.codigo = pp.codigo
  ),
  objetivo as (
    select u.reporte_id, u.autor_id, u.tipo_vehiculo_declarado,
           v.id as vehiculo_id, v.tipo_vehiculo, v.placa
      from u
      left join public.vehiculos_reporte v on v.reporte_id = u.reporte_id and v.es_objetivo
  ),
  vehiculos as (
    select coalesce(o.tipo_vehiculo_declarado::text, 'no_declarado') as declarado,
           coalesce(o.tipo_vehiculo::text, 'no_detectado')           as detectado,
           count(*) as n
      from objetivo o
     group by 1, 2
  ),
  autores as (
    select u.autor_id,
           count(*) as reportes,
           count(*) filter (where u.resultado = 'aprobado')  as aprobados,
           count(*) filter (where u.resultado = 'rechazado') as rechazados
      from u
     group by u.autor_id
  ),
  autores_tramo as (
    select a.*,
           case when a.reportes = 1 then '1'
                when a.reportes <= 3 then '2-3'
                when a.reportes <= 9 then '4-9'
                else '10+' end as tramo,
           exists (select 1 from public.reportes r
                    where r.autor_id = a.autor_id
                      and r.recibido_en < v_inicio) as recurrente,
           (select au.is_anonymous from auth.users au where au.id = a.autor_id) as anonima
      from autores a
  ),
  tramos as (
    select t.tramo, t.orden,
           count(atr.autor_id)               as autores,
           coalesce(sum(atr.reportes), 0)   as reportes,
           coalesce(sum(atr.aprobados), 0)  as aprobados,
           coalesce(sum(atr.rechazados), 0) as rechazados
      from (values ('1', 1), ('2-3', 2), ('4-9', 3), ('10+', 4)) as t(tramo, orden)
      left join autores_tramo atr on atr.tramo = t.tramo
     group by t.tramo, t.orden
  ),
  por_placa as (
    select o.placa, count(*) as n
      from objetivo o
     where o.placa is not null
     group by 1
  ),
  reincidencia as (
    select t.tramo, t.orden, count(pp.placa) as placas
      from (values ('1', 1), ('2', 2), ('3+', 3)) as t(tramo, orden)
      left join por_placa pp
             on (case when pp.n = 1 then '1' when pp.n = 2 then '2' else '3+' end) = t.tramo
     group by t.tramo, t.orden
  ),
  decisiones_universo as (
    select d.accion, d.categoria_motivo, d.via, count(*) as n
      from public.decisiones d
     where d.reporte_id in (select u.reporte_id from u)
     group by 1, 2, 3
  )
  select jsonb_build_object(
    'version', 1,
    'origen', p_origen,
    'desde', to_char(p_desde, 'YYYY-MM-DD'),
    'hasta', to_char(p_hasta, 'YYYY-MM-DD'),
    'ciudad_id', p_ciudad_id,
    'generado_en', now(),
    'universo', jsonb_build_object(
      'reportes', (select count(*) from u),
      'decididos', (select count(*) from u
                     where exists (select 1 from public.decisiones d where d.reporte_id = u.reporte_id)),
      'sin_origen', (select count(*) from public.reportes r
                      where r.recibido_en >= v_inicio
                        and r.recibido_en <  v_fin
                        and (p_ciudad_id is null or r.ciudad_id = p_ciudad_id)
                        and r.score_vigente_id is null)),
    'flujo', coalesce((
      select jsonb_agg(jsonb_build_object('banda', f.banda, 'resultado', f.resultado, 'n', f.n)
                       order by f.banda,
                                array_position(array['aprobado', 'rechazado', 'devuelto', 'duplicado_humano',
                                                     'duplicado_ia', 'descartado_ia', 'en_espera', 'en_proceso'],
                                               f.resultado))
        from flujo f), '[]'::jsonb),
    'infracciones', jsonb_build_object(
      'sin_propuesta', (select count(*) from propuestas p where p.codigo is null),
      'codigos', coalesce((
        select jsonb_agg(jsonb_build_object('codigo', c.codigo, 'propuestos', c.propuestos,
                                            'aprobados', c.aprobados, 'rechazados', c.rechazados,
                                            'en_espera', c.en_espera, 'confirmados', c.confirmados)
                         order by c.propuestos desc, c.confirmados desc, c.codigo)
          from codigos c), '[]'::jsonb)),
    'vehiculos', coalesce((
      select jsonb_agg(jsonb_build_object('declarado', v.declarado, 'detectado', v.detectado, 'n', v.n)
                       order by v.n desc, v.declarado, v.detectado)
        from vehiculos v), '[]'::jsonb),
    'ciudadania', jsonb_build_object(
      'autores',     (select count(*) from autores_tramo),
      'nuevos',      (select count(*) from autores_tramo atr where not atr.recurrente),
      'recurrentes', (select count(*) from autores_tramo atr where atr.recurrente),
      'anonimas',    (select count(*) from autores_tramo atr where atr.anonima is true),
      'registradas', (select count(*) from autores_tramo atr where atr.anonima is false),
      'tramos', (
        select jsonb_agg(jsonb_build_object('tramo', t.tramo, 'autores', t.autores, 'reportes', t.reportes,
                                            'aprobados', t.aprobados, 'rechazados', t.rechazados)
                         order by t.orden)
          from tramos t),
      'con_relato',         (select count(*) from u where u.con_relato),
      'con_tipo_declarado', (select count(*) from u where u.tipo_vehiculo_declarado is not null),
      'avisos', coalesce((
        select jsonb_agg(jsonb_build_object('version', x.version, 'reportes', x.reportes)
                         order by x.version)
          from (select al.version, count(*) as reportes
                  from u
                  join public.avisos_legales al on al.id = u.aviso_legal_id
                 group by al.version) x), '[]'::jsonb)),
    'placas', jsonb_build_object(
      'vehiculos_objetivo', (select count(o.vehiculo_id) from objetivo o),
      'con_placa',          (select count(o.placa) from objetivo o),
      'distintas',          (select count(distinct o.placa) from objetivo o),
      'reincidencia', (
        select jsonb_agg(jsonb_build_object('tramo', r.tramo, 'placas', r.placas) order by r.orden)
          from reincidencia r),
      'pares_autor_placa_repetidos', (
        select count(*)
          from (select 1
                  from objetivo o
                 where o.placa is not null
                 group by o.autor_id, o.placa
                having count(*) >= 2) x)),
    'decisiones', coalesce((
      select jsonb_agg(jsonb_build_object('accion', d.accion, 'categoria_motivo', d.categoria_motivo,
                                          'via', d.via, 'n', d.n)
                       order by d.accion, d.categoria_motivo nulls first, d.via)
        from decisiones_universo d), '[]'::jsonb))
    into v_resultado;

  return v_resultado;
end;
$$;

comment on function public.metricas_impacto(public.origen_dato, date, date, text) is
  'QTPillo: metricas_impacto.v1 de un solo origen (el origen_dato del análisis del score '
  'vigente; sin score vigente solo en universo.sin_origen): flujo banda × resultado, '
  'infracciones por código, vehículo declarado × detectado, ciudadanía, placas y '
  'decisiones, en conteos exactos y sin placas, identificadores ni textos. El tipo '
  'detectado y la placa son los del reporte y pueden venir de una corrida anterior a la '
  'del score vigente. Solo validador '
  'y administrador. Rango de 1 a 366 días de America/Bogota. Errores: 42501 '
  'metricas_no_autorizadas; P0001 origen_invalido | rango_fechas_invalido | ciudad_invalida.';

-- -----------------------------------------------------------------------------
-- 6. EXECUTE: la lista exacta de quién ejecuta qué
-- -----------------------------------------------------------------------------
revoke all on function public.metricas_guardas(public.origen_dato, date, date, text)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.metricas_universo(public.origen_dato, date, date, text)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.metricas_evaluacion_continua(public.origen_dato, date, date, text)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.metricas_impacto(public.origen_dato, date, date, text)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;

grant execute on function public.metricas_evaluacion_continua(public.origen_dato, date, date, text) to authenticated;
grant execute on function public.metricas_impacto(public.origen_dato, date, date, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 7. Comprobación final del estado
-- -----------------------------------------------------------------------------
do $$
declare
  v_rol text;
  f     record;
begin
  if to_regclass('public.reportes_recibido_idx') is null then
    raise exception 'lote_114: falta el indice reportes_recibido_idx';
  end if;

  for f in
    select * from (values
      ('public.metricas_evaluacion_continua(public.origen_dato,date,date,text)', true,  array['authenticated']),
      ('public.metricas_impacto(public.origen_dato,date,date,text)',             true,  array['authenticated']),
      ('public.metricas_guardas(public.origen_dato,date,date,text)',             true,  array[]::text[]),
      ('public.metricas_universo(public.origen_dato,date,date,text)',            false, array[]::text[])
    ) as v(firma, definer, roles)
  loop
    if not exists (select 1 from pg_catalog.pg_proc p
                    where p.oid = f.firma::regprocedure
                      and p.prosecdef = f.definer
                      and p.provolatile = 's'
                      and p.proconfig = array['search_path=""']) then
      raise exception 'lote_114: % no tiene security definer = %, stable y search_path vacio',
        f.firma, f.definer;
    end if;
    foreach v_rol in array array['anon', 'authenticated', 'service_role', 'qtpillo_api',
                                 'qtpillo_worker', 'qtpillo_simulador'] loop
      if has_function_privilege(v_rol, f.firma, 'EXECUTE') <> (v_rol = any (f.roles)) then
        raise exception 'lote_114: EXECUTE de % sobre % no es el esperado', v_rol, f.firma;
      end if;
    end loop;
    if exists (select 1 from pg_catalog.pg_proc p
                cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
                where p.oid = f.firma::regprocedure
                  and a.grantee = 0
                  and a.privilege_type = 'EXECUTE') then
      raise exception 'lote_114: PUBLIC conserva EXECUTE sobre %', f.firma;
    end if;
  end loop;
end
$$;

commit;
