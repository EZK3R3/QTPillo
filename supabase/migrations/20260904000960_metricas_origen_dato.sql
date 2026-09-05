-- =============================================================================
-- QTPillo · lote 05b · las vistas de métricas pasan a filtrar por origen_dato
-- Fuente: docs/arquitectura/analisis-pixelguard.md §3.2 · modelo-datos.md §15.15
-- Depende de: 20260904000760 (la columna) y 20260904000950_operacion.sql (las vistas
--             y dataset_muestras). INC-60: por eso va aquí y no en el lote 04c.
-- Idempotente: sí (create or replace view)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 4. Las vistas de métricas filtran a `real`
-- -----------------------------------------------------------------------------
-- Es la consecuencia práctica de `origen_dato`: si no filtran, la marca no sirve de nada.
-- Durante el desarrollo estas vistas saldrán VACÍAS, y eso es correcto e informativo:
-- significa que todavía no hay ninguna corrida real que medir.
create or replace view public.v_metricas_fraude
with (security_invoker = true) as
with base as (
  select dm.categoria, dm.etiqueta_fraude, s.decision_umbral
    from public.dataset_muestras dm
    join public.reportes r on r.id = dm.reporte_id
    join public.scores   s on s.id = r.score_vigente_id
    join public.analisis a on a.id = s.analisis_id
   where dm.reporte_id is not null
     and dm.categoria <> 'adversarial'
     and a.origen_dato = 'real'
),
agg as (
  select categoria,
         count(*) filter (where etiqueta_fraude     and decision_umbral <> 'aceptar')::bigint as vp,
         count(*) filter (where not etiqueta_fraude and decision_umbral <> 'aceptar')::bigint as fp,
         count(*) filter (where etiqueta_fraude     and decision_umbral =  'aceptar')::bigint as fn,
         count(*) filter (where not etiqueta_fraude and decision_umbral =  'aceptar')::bigint as vn
    from base group by categoria
)
select categoria, vp, fp, fn, vn,
       round(vp::numeric / nullif(vp + fp, 0), 4) as precision,
       round(vp::numeric / nullif(vp + fn, 0), 4) as recall,
       round(2 * (vp::numeric / nullif(vp + fp, 0)) * (vp::numeric / nullif(vp + fn, 0))
             / nullif((vp::numeric / nullif(vp + fp, 0)) + (vp::numeric / nullif(vp + fn, 0)), 0), 4)
                                                   as f1
  from agg;

create or replace view public.v_latencias_etapas
with (security_invoker = true) as
with por_etapa as (
  select ae.etapa,
         count(*)::bigint as ejecuciones,
         percentile_cont(0.50) within group (order by ae.duracion_ms) as p50_ms,
         percentile_cont(0.95) within group (order by ae.duracion_ms) as p95_ms
    from public.analisis_etapas ae
    join public.analisis a on a.id = ae.analisis_id
   where ae.duracion_ms is not null
     and a.origen_dato = 'real'
   group by ae.etapa
),
total as (
  select percentile_cont(0.50) within group (order by a.duracion_ms) as total_p50_ms,
         percentile_cont(0.95) within group (order by a.duracion_ms) as total_p95_ms
    from public.analisis a
   where a.duracion_ms is not null
     and a.origen_dato = 'real'
)
select pe.etapa, pe.ejecuciones, pe.p50_ms, pe.p95_ms, t.total_p50_ms, t.total_p95_ms
  from por_etapa pe cross join total t;

comment on view public.v_metricas_fraude is
  'QTPillo §3.7.3 + §15.15. Filtra a analisis.origen_dato = ''real'': un numero que se '
  'entrega como resultado del reto NO puede incluir corridas simuladas. Durante el '
  'desarrollo la vista sale vacia, y eso es la respuesta correcta.';
comment on view public.v_latencias_etapas is
  'QTPillo §3.7.6 + §15.15. Filtra a corridas reales: medir la latencia de un mock no '
  'dice nada sobre el tiempo de procesamiento que evalua el reto.';

-- -----------------------------------------------------------------------------
-- 5. Vista de cobertura: cuánto de lo medido es real
-- -----------------------------------------------------------------------------
-- Sin esto, una vista de métricas vacía es ambigua: ¿no hay datos, o los hay y están
-- todos simulados? Esta vista responde esa pregunta de un vistazo.
create or replace view public.v_cobertura_metricas
with (security_invoker = true) as
select
  count(*)::bigint                                              as corridas_totales,
  count(*) filter (where a.origen_dato = 'real')::bigint        as corridas_reales,
  count(*) filter (where a.origen_dato = 'simulado')::bigint    as corridas_simuladas,
  round(100.0 * count(*) filter (where a.origen_dato = 'real')
        / nullif(count(*), 0), 2)                               as pct_real,
  count(*) filter (where c.origen_dato = 'simulado')::bigint    as contextos_simulados
from public.analisis a
left join public.contexto_reporte c on c.reporte_id = a.reporte_id;

comment on view public.v_cobertura_metricas is
  'QTPillo §15.15. Responde «¿las metricas estan vacias porque no hay datos, o porque '
  'todos son simulados?». Es el acompanante obligatorio del informe de metricas.';

grant select on public.v_cobertura_metricas to authenticated, qtpillo_worker;
