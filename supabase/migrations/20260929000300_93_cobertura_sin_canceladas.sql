-- =============================================================================
-- QTPillo · lote 93 · cobertura de métricas sin corridas canceladas
-- Fuente: docs/arquitectura/modelo-datos.md §5.10 y §14.8 (v_cobertura_metricas), §5.5
--         (analisis.origen_dato) · supabase/tests/70_cobertura_sin_canceladas.sql
-- Depende de: 08 (analisis, contexto_reporte, origen_dato con DEFAULT simulado),
--             12 (v_cobertura_metricas), 14 y 20260922132238_86_decisiones_mcp (grants)
-- Idempotente: sí (create or replace view con las mismas columnas en el mismo orden;
--              comment)
-- =============================================================================
-- Qué garantiza:
--   1. v_cobertura_metricas cuenta solo las corridas que no están canceladas. Una
--      corrida cancelada no se ejecutó ni se ejecutará: conserva el DEFAULT 'simulado' de
--      analisis.origen_dato porque nadie declaró su procedencia; contarla como simulada
--      inflaría corridas_simuladas y bajaría pct_real sin que haya medición alguna.
--   2. corridas_totales = corridas_reales + corridas_simuladas se cumple: las
--      tres cifras se calculan sobre el mismo conjunto de corridas no canceladas, y
--      contextos_simulados, sobre los contextos de esas corridas.
--   3. La vista conserva su forma y su seguridad: las cinco columnas con sus nombres,
--      tipos y orden, security_invoker = true (hereda la RLS de analisis y
--      contexto_reporte) y los grants SELECT a authenticated, qtpillo_worker y
--      qtpillo_api, que create or replace view no toca. La herramienta MCP estadisticas
--      y la API leen la vista, así que heredan la misma cifra sin cambiar código.
--
-- Por qué en la vista y no en el DEFAULT de origen_dato:
--   - El DEFAULT 'simulado' es deliberado (lote 08): olvidar declarar la procedencia solo
--     puede dejar una corrida real fuera de las métricas, nunca meter una simulada. Ese
--     DEFAULT no es un hecho en una corrida que nunca corrió, y la vista no lo lee como tal.
--   - Las vistas que miden el motor ya filtran origen_dato = 'real'; la cancelación solo
--     afecta al acompañante de cobertura, que es el que cuenta también las simuladas.
-- =============================================================================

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
left join public.contexto_reporte c on c.reporte_id = a.reporte_id
where a.estado <> 'cancelado';

comment on view public.v_cobertura_metricas is
  'QTPillo: responde «¿las métricas están vacías porque no hay datos, o porque '
  'todos son simulados?» sobre las corridas no canceladas: una cancelada no se ejecutó y '
  'no es real ni simulada. Es el acompañante obligatorio del informe de métricas.';

-- Comprobación final: forma, seguridad y grants intactos.
do $$
declare
  v text;
begin
  select string_agg(column_name || ':' || data_type, ',' order by ordinal_position)
    into v
    from information_schema.columns
   where table_schema = 'public' and table_name = 'v_cobertura_metricas';
  if v is distinct from 'corridas_totales:bigint,corridas_reales:bigint,corridas_simuladas:bigint,'
                        'pct_real:numeric,contextos_simulados:bigint' then
    raise exception 'cobertura_sin_canceladas: la vista cambió de forma (%)', v;
  end if;
  if not exists (select 1 from pg_catalog.pg_class
                  where oid = 'public.v_cobertura_metricas'::regclass
                    and 'security_invoker=true' = any(reloptions)) then
    raise exception 'cobertura_sin_canceladas: la vista perdió security_invoker';
  end if;
  select string_agg(r, ', ' order by r)
    into v
    from unnest(array['authenticated', 'qtpillo_worker', 'qtpillo_api']) as r
   where not pg_catalog.has_table_privilege(r, 'public.v_cobertura_metricas', 'SELECT');
  if v is not null then
    raise exception 'cobertura_sin_canceladas: sin SELECT sobre la vista (%)', v;
  end if;
  if pg_catalog.has_table_privilege('anon', 'public.v_cobertura_metricas', 'SELECT') then
    raise exception 'cobertura_sin_canceladas: anon lee la vista';
  end if;
end
$$;
