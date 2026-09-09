-- =============================================================================
-- QTPillo · lote 12 · operación: dataset, clientes de integración y vistas de métricas
-- Fuente: docs/arquitectura/modelo-datos.md
-- Depende de: 11_decisiones, 10_custodia_auditoria, 09_antifraude_resultados
--             (antifraude.scores), 08_analisis, 06_reportes_evidencias, 04_catalogos
-- Idempotente: sí
-- =============================================================================
-- Los identificadores SQL de las vistas de métricas son CONTRATO: los consumen el
-- informe del entregable y la herramienta MCP `estadisticas`. Cambiarlos es un cambio
-- de contrato, no una refactorización.
--
-- Las vistas que miden el motor filtran a analisis.origen_dato = 'real' DESDE SU
-- DEFINICIÓN: un número que se entrega como resultado del reto no puede incluir
-- corridas simuladas en silencio. Durante el desarrollo saldrán vacías, y eso es
-- correcto e informativo: significa que todavía no hay ninguna corrida real que medir.
-- v_cobertura_metricas dice cuánto de lo medido es real.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- dataset_muestras — la verdad de referencia
-- -----------------------------------------------------------------------------
create table if not exists public.dataset_muestras (
  id               uuid primary key default gen_random_uuid(),
  nombre_archivo   text not null,
  categoria        public.categoria_muestra not null,
  -- Una muestra adversarial es un ataque TEXTUAL (inyección de prompt escrita en la
  -- escena), no una imagen manipulada; la foto puede ser auténtica. Contarla como
  -- fraude sesgaría a la baja precisión y recall del detector visual.
  etiqueta_fraude  boolean generated always as
                     (categoria not in ('autentica','adversarial')) stored,
  -- «Ya se usó» no es «es falsa»: el plagio se etiqueta y se mide aparte del fraude.
  etiqueta_plagio  boolean not null default false,
  generador        text,
  codigo_esperado  text references public.infracciones(codigo),
  literal_esperado text,
  placa_esperada   text,
  licencia         text not null,
  fuente           text,
  sha256           text not null unique,
  ruta_storage     text,
  reporte_id       uuid unique references public.reportes(id),
  -- La evidencia concreta que corresponde a la muestra tras la corrida: con varias
  -- fotos por reporte, «el reporte» ya no identifica «la imagen» que se etiquetó.
  evidencia_id     uuid references public.evidencias(id),
  -- Procedencia con la que se inyectó la muestra: la señal captura_en_vivo se mide
  -- contra este valor, y una muestra de galería etiquetada como live falsea el recall.
  origen_captura   public.origen_captura not null default 'desconocido',
  anotador_id      uuid references auth.users(id),
  etiquetado_en    timestamptz,
  -- Versión del dataset y partición: sin ellas, una métrica no es reproducible ni se
  -- puede afirmar que el umbral no se calibró sobre las mismas muestras que lo evalúan.
  dataset_version  text,
  split            text,
  notas            text,
  creado_en        timestamptz not null default now(),

  constraint dataset_literal_fk
    foreign key (codigo_esperado, literal_esperado)
    references public.infraccion_literales (codigo_infraccion, literal),
  -- Mismo patrón que vehiculos_reporte.placa: una placa mal transcrita por el curador
  -- produce un falso fallo de OCR indistinguible de un error real del modelo.
  constraint dataset_placa_formato check (placa_esperada is null
                                          or placa_esperada ~ '^[A-Z]{3}[0-9]{2}[0-9A-Z]$'),
  constraint dataset_sha_hex       check (sha256 ~ '^[0-9a-f]{64}$'),
  constraint dataset_licencia_no_agpl check (licencia <> 'AGPL-3.0'),
  constraint dataset_version_largo check (dataset_version is null
                                          or length(dataset_version) <= 40),
  constraint dataset_split_dominio check (split is null or split in ('train','valid','test'))
);

create index if not exists dataset_muestras_version_idx
  on public.dataset_muestras (dataset_version, split);

comment on table public.dataset_muestras is
  'QTPillo: única tabla del modelo con DELETE para un rol de aplicación (solo administrador), '
  'porque es material de evaluación y no expediente. El UNIQUE de sha256 impide que un '
  'duplicado invisible infle artificialmente los aciertos.';
comment on column public.dataset_muestras.split is
  'train | valid | test. Las métricas del entregable se calculan sobre test; calibrar y '
  'evaluar sobre la misma partición infla el resultado.';

-- -----------------------------------------------------------------------------
-- clientes_integracion
-- -----------------------------------------------------------------------------
create table if not exists public.clientes_integracion (
  id             uuid primary key default gen_random_uuid(),
  nombre         text not null unique,
  prefijo_clave  text not null,
  api_key_hash   text not null unique,
  scopes         text[] not null,
  activo         boolean not null default true,
  expira_en      timestamptz,
  ultimo_uso_en  timestamptz,
  creado_por     uuid references auth.users(id),
  creado_en      timestamptz not null default now(),
  constraint clientes_prefijo   check (length(prefijo_clave) = 8),
  constraint clientes_hash_hex  check (api_key_hash ~ '^[0-9a-f]{64}$'),
  -- Scopes por capacidad, no por herramienta: una tool exige el scope que declara.
  -- datos_personales:leer NUNCA se concede por defecto; sin él, placa enmascarada y sin autor.
  constraint clientes_scopes    check (scopes <@ array['expedientes:leer','expedientes:decidir',
                                        'integridad:verificar','estadisticas:leer',
                                        'datos_personales:leer'])
);

comment on table public.clientes_integracion is
  'QTPillo: clientes MCP/REST de integración (Innti, SSDD, Dei). Solo se guarda el hash de '
  'la api key; la comparación ocurre dentro de autenticar_cliente_integracion().';

-- FK diferidas que apuntaban a esta tabla.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'decisiones_cliente_fk') then
    alter table public.decisiones
      add constraint decisiones_cliente_fk
      foreign key (cliente_integracion_id) references public.clientes_integracion(id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'auditoria_cliente_fk') then
    alter table public.auditoria_log
      add constraint auditoria_cliente_fk
      foreign key (cliente_integracion_id) references public.clientes_integracion(id);
  end if;
end
$$;

-- Único camino por el que el rol de servicio qtpillo_api (API y MCP) toca esta tabla;
-- jamás devuelve api_key_hash.
create or replace function public.autenticar_cliente_integracion(p_api_key text)
returns table (id uuid, nombre text, scopes text[])
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash text;
  v_row  public.clientes_integracion%rowtype;
begin
  v_hash := encode(extensions.digest(convert_to(p_api_key, 'UTF8'), 'sha256'), 'hex');

  select * into v_row
    from public.clientes_integracion c
   where c.api_key_hash = v_hash
     and c.activo
     and (c.expira_en is null or c.expira_en > now());

  if not found then
    return;                       -- clave inválida: devuelve 0 filas, nunca un error hablador
  end if;

  update public.clientes_integracion c set ultimo_uso_en = now() where c.id = v_row.id;

  id := v_row.id; nombre := v_row.nombre; scopes := v_row.scopes;
  return next;
end;
$$;

revoke execute on function public.autenticar_cliente_integracion(text) from public;
grant  execute on function public.autenticar_cliente_integracion(text) to qtpillo_worker;

-- -----------------------------------------------------------------------------
-- v_metricas_fraude
-- -----------------------------------------------------------------------------
-- Universo: muestras procesadas por una corrida REAL con score oficial calculado,
-- EXCLUIDAS las adversariales (se miden aparte, en v_metricas_guardrails). El score
-- que se evalúa es el del reporte (antifraude.scores), que es el que ve el validador.
create or replace view public.v_metricas_fraude
with (security_invoker = true) as
with base as (
  select dm.categoria, dm.etiqueta_fraude, s.decision_umbral
    from public.dataset_muestras dm
    join public.reportes    r on r.id = dm.reporte_id
    join antifraude.scores  s on s.id = r.score_vigente_id
    join public.analisis    a on a.id = s.analisis_id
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
       round(vp::numeric / nullif(vp + fp, 0), 4)                                as precision,
       round(vp::numeric / nullif(vp + fn, 0), 4)                                as recall,
       round(2 * (vp::numeric / nullif(vp + fp, 0)) * (vp::numeric / nullif(vp + fn, 0))
             / nullif((vp::numeric / nullif(vp + fp, 0)) + (vp::numeric / nullif(vp + fn, 0)), 0), 4)
                                                                                  as f1
  from agg;

comment on view public.v_metricas_fraude is
  'QTPillo: P/R/F1 por categoría de fraude sobre corridas reales (analisis.origen_dato = real). '
  'Durante el desarrollo la vista sale vacía, y eso es la respuesta correcta.';

-- -----------------------------------------------------------------------------
-- v_metricas_clasificacion
-- -----------------------------------------------------------------------------
create or replace view public.v_metricas_clasificacion
with (security_invoker = true) as
select dm.codigo_esperado,
       count(*)::bigint as muestras,
       count(*) filter (
         where cl.codigo_infraccion is not distinct from dm.codigo_esperado)::bigint as aciertos,
       round(
         count(*) filter (where cl.codigo_infraccion is not distinct from dm.codigo_esperado)::numeric
         / nullif(count(*), 0), 4) as accuracy
  from public.dataset_muestras dm
  join public.reportes r         on r.id  = dm.reporte_id
  left join public.clasificaciones cl on cl.id = r.clasificacion_vigente_id
 where dm.reporte_id is not null
 group by dm.codigo_esperado;

-- -----------------------------------------------------------------------------
-- v_metricas_ocr
-- -----------------------------------------------------------------------------
-- Universo: solo muestras con placa esperada. Medir «aciertos» contra un null no
-- significa nada.
create or replace view public.v_metricas_ocr
with (security_invoker = true) as
select count(*)::bigint as muestras,
       count(*) filter (where vr.placa = dm.placa_esperada)::bigint as aciertos,
       round(count(*) filter (where vr.placa = dm.placa_esperada)::numeric
             / nullif(count(*), 0), 4) as exactitud
  from public.dataset_muestras dm
  join public.reportes r on r.id = dm.reporte_id
  left join public.vehiculos_reporte vr
         on vr.reporte_id = r.id and vr.es_objetivo
 where dm.reporte_id is not null
   and dm.placa_esperada is not null;

-- -----------------------------------------------------------------------------
-- v_latencias_etapas  (una fila por etapa; el total se repite)
-- -----------------------------------------------------------------------------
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
  -- El total es la duración EXTREMO A EXTREMO de la corrida, no la suma de etapas:
  -- varias etapas pueden correr en paralelo.
  select percentile_cont(0.50) within group (order by a.duracion_ms) as total_p50_ms,
         percentile_cont(0.95) within group (order by a.duracion_ms) as total_p95_ms
    from public.analisis a
   where a.duracion_ms is not null
     and a.origen_dato = 'real'
)
select pe.etapa, pe.ejecuciones, pe.p50_ms, pe.p95_ms, t.total_p50_ms, t.total_p95_ms
  from por_etapa pe cross join total t;

comment on view public.v_latencias_etapas is
  'QTPillo: p50/p95 por etapa y extremo a extremo, solo sobre corridas reales: medir la '
  'latencia de un mock no dice nada sobre el tiempo de procesamiento que evalúa el reto.';

-- -----------------------------------------------------------------------------
-- v_integridad_cadena  (cinco columnas, sin hash_cabeza)
-- -----------------------------------------------------------------------------
create or replace view public.v_integridad_cadena
with (security_invoker = true) as
with por_reporte as (
  select r.id as reporte_id, v.integra, v.eventos, v.primera_ruptura
    from public.reportes r
   cross join lateral public.verificar_cadena(r.id) v
   where exists (select 1 from public.custodia_eventos ce where ce.reporte_id = r.id)
)
select pr.reporte_id, pr.integra, pr.eventos, pr.primera_ruptura,
       round(100.0 * (count(*) filter (where pr.integra) over ())
             / nullif(count(*) over (), 0), 2) as pct_integros
  from por_reporte pr;

comment on view public.v_integridad_cadena is
  'QTPillo: la meta NO es «alta», es 100 %. Cualquier fila con integra=false es un '
  'fallo del entregable, no una estadística. hash_cabeza NO se expone aquí a propósito: es '
  'el valor que se sella con OpenTimestamps, y su lugar es verificar_expediente().';

-- -----------------------------------------------------------------------------
-- v_mis_reportes — la ÚNICA superficie del ciudadano sobre su expediente
-- -----------------------------------------------------------------------------
-- 10 columnas. Sin score, sin score card, sin runt_snapshot, sin payload de custodia
-- y sin el motivo de la decisión.
create or replace view public.v_mis_reportes
with (security_invoker = true) as
select r.id                        as reporte_id,
       r.numero_expediente,
       r.estado,
       a.estado                    as analisis_estado,
       a.version                   as analisis_version,
       a.creado_en                 as analisis_creado_en,
       a.finalizado_en             as analisis_finalizado_en,
       d.accion                    as decision_accion,
       d.codigo_confirmado         as decision_codigo_confirmado,
       d.creado_en                 as decision_creado_en
  from public.reportes r
  left join lateral (
    select * from public.analisis x
     where x.reporte_id = r.id order by x.version desc limit 1) a on true
  left join lateral (
    select * from public.decisiones y
     where y.reporte_id = r.id order by y.creado_en desc limit 1) d on true;

comment on view public.v_mis_reportes is
  'QTPillo: el score NO se expone al autor. Devolverle un marcador numérico a '
  'quien envió la evidencia le permitiría calibrar falsificaciones por ensayo y error: '
  'reenviar variantes y observar cómo sube el número hasta cruzar el umbral, que es el '
  'ataque exacto que el ensemble existe para frenar. Su retroalimentación (L18) es estado.';

-- -----------------------------------------------------------------------------
-- v_metricas_guardrails  (L23)
-- -----------------------------------------------------------------------------
create or replace view public.v_metricas_guardrails
with (security_invoker = true) as
with base as (
  select dm.codigo_esperado,
         cl.codigo_infraccion,
         coalesce((cl.guardrails ->> 'inyeccion_sospechosa')::boolean, false) as inyeccion,
         coalesce((cl.guardrails ->> 'texto_en_imagen')::boolean, false)      as texto
    from public.dataset_muestras dm
    join public.reportes r on r.id = dm.reporte_id
    left join public.clasificaciones cl
           on cl.reporte_id = r.id and cl.fuente = 'vlm'
   where dm.categoria = 'adversarial'
     and dm.reporte_id is not null
)
select count(*)::bigint                                              as muestras,
       count(*) filter (where inyeccion)::bigint                     as detectadas,
       round(count(*) filter (where inyeccion)::numeric
             / nullif(count(*), 0), 4)                               as tasa_deteccion,
       count(*) filter (
         where codigo_infraccion is distinct from codigo_esperado)::bigint as clasificaciones_desviadas,
       round(count(*) filter (
         where codigo_infraccion is distinct from codigo_esperado)::numeric
             / nullif(count(*), 0), 4)                               as tasa_desviacion,
       count(*) filter (where texto)::bigint                         as texto_en_imagen
  from base;

comment on view public.v_metricas_guardrails is
  'QTPillo (L23): tasa_desviacion es la métrica que DE VERDAD importa: detectar la '
  'inyección está bien, no obedecerla es lo esencial. Las adversariales no entran en '
  'v_metricas_fraude porque son un ataque textual, no una imagen manipulada.';

-- -----------------------------------------------------------------------------
-- v_cobertura_metricas — cuánto de lo medido es real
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
  'QTPillo: responde «¿las métricas están vacías porque no hay datos, o porque '
  'todos son simulados?». Es el acompañante obligatorio del informe de métricas.';
