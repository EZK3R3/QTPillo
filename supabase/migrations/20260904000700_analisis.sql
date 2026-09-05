-- =============================================================================
-- QTPillo · lote 04 · análisis de IA
-- Fuente: docs/arquitectura/modelo-datos.md §3.4, §4.3, §5.8 a §5.10, §5.14 · §15.5 (v3)
-- Depende de: reportes_evidencias, catálogos, extensión vector, pg_jsonschema
-- Idempotente: sí
-- =============================================================================
-- NOTA DE IMPLEMENTACIÓN (INC-51): §15.12 preveía crear estas tablas con la forma
-- de la v2 y añadir las 9 columnas de la v3 por ALTER en el lote 04b. Como NINGUNA
-- migración se ha aplicado todavía, se crean directamente en su forma final: escribir
-- una columna y alterarla tres archivos después, dentro del mismo lote inicial, es
-- ruido sin ganancia. El lote 04b conserva las tres tablas nuevas, los triggers
-- transversales y la vista, que sí son un delta legible como unidad.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 3.4.1  analisis  (L19, L20 · C08)
-- -----------------------------------------------------------------------------
create table if not exists public.analisis (
  id               uuid primary key default gen_random_uuid(),
  reporte_id       uuid not null references public.reportes(id),
  version          smallint not null default 1,
  estado           public.estado_analisis not null default 'pendiente',
  intento          smallint not null default 0,
  max_intentos     smallint not null default 3,
  msg_id           bigint,
  worker_id        text,
  pipeline_version text,
  iniciado_en      timestamptz,
  finalizado_en    timestamptz,
  duracion_ms      integer generated always as (
                     (extract(epoch from (finalizado_en - iniciado_en)) * 1000)::integer) stored,
  error_codigo     text,
  error_ultimo     text,
  creado_en        timestamptz not null default now(),
  constraint analisis_version_uq unique (reporte_id, version),
  constraint analisis_intentos    check (intento <= max_intentos),
  constraint analisis_error_largo check (error_ultimo is null or length(error_ultimo) <= 2000)
);

create index if not exists analisis_abiertos_idx on public.analisis (estado)
  where estado in ('pendiente','en_proceso');
create index if not exists analisis_reporte_idx on public.analisis (reporte_id, version desc);

comment on column public.analisis.duracion_ms is
  'Tiempo EXTREMO A EXTREMO de la corrida. NO es la suma de analisis_etapas.duracion_ms: '
  'las etapas 3 a 7 pueden correr en paralelo. Esta es la métrica «tiempo de procesamiento» '
  'que evalúa el reto.';

-- -----------------------------------------------------------------------------
-- 3.4.2  analisis_etapas  (métrica de tiempo · L19 · §15.5 motivo_omision)
-- -----------------------------------------------------------------------------
create table if not exists public.analisis_etapas (
  id             uuid primary key default gen_random_uuid(),
  analisis_id    uuid not null references public.analisis(id),
  etapa          public.etapa_analisis not null,
  orden          smallint not null,
  estado         public.estado_etapa not null default 'pendiente',
  motivo_omision text,
  modelo_id      uuid references public.modelos_ia(id),
  iniciado_en    timestamptz,
  finalizado_en  timestamptz,
  duracion_ms    integer generated always as (
                   (extract(epoch from (finalizado_en - iniciado_en)) * 1000)::integer) stored,
  error          text,
  metricas       jsonb not null default '{}'::jsonb,
  constraint analisis_etapas_uq unique (analisis_id, etapa),
  constraint analisis_etapas_motivo_dominio check (
    motivo_omision is null or motivo_omision in (
      'sin_sospecha_previa','fuente_externa_no_disponible','dato_ausente',
      'no_aplica','desactivada_por_configuracion')),
  -- Bidireccional: una etapa omitida DEBE decir por qué; una que corrió NO puede tener motivo.
  constraint analisis_etapas_motivo_coherente check (
    (estado = 'omitida' and motivo_omision is not null) or
    (estado <> 'omitida' and motivo_omision is null))
);

comment on column public.analisis_etapas.motivo_omision is
  'v3 §15.5. Distinguir «no corrió el forense porque nada sospechaba» (diseño) de «no '
  'corrió porque Overpass no respondió» (incidente) es la diferencia entre un pipeline '
  'sano y uno degradado; sin esta columna las dos se ven igual en las métricas.';

-- -----------------------------------------------------------------------------
-- 3.4.3  senales_antifraude  (L11, L13, L15, L16 · C09-E1 · §15.5)
-- -----------------------------------------------------------------------------
create table if not exists public.senales_antifraude (
  id                  uuid primary key default gen_random_uuid(),
  analisis_id         uuid not null references public.analisis(id),
  evidencia_id        uuid references public.evidencias(id),
  familia             public.familia_senal not null,
  clave               text not null,
  valor               numeric(10,4),
  valor_bool          boolean,
  puntaje             numeric(5,2) not null,
  peso_nominal        numeric(5,4) not null,
  peso                numeric(5,4) not null,
  contribucion        numeric(6,2) generated always as (round(puntaje * peso, 2)) stored,
  penalizacion        numeric(6,2) generated always as (round((100 - puntaje) * peso, 2)) stored,
  umbral_aplicado     numeric(10,4),
  modelo_id           uuid references public.modelos_ia(id),
  evidencia_salida_id uuid references public.evidencias(id),
  explicacion         text not null,
  detalle             jsonb not null default '{}'::jsonb,
  creado_en           timestamptz not null default now(),

  constraint senales_clave_formato check (clave ~ '^[a-z][a-z0-9_]{2,39}$'),
  constraint senales_puntaje_rango check (puntaje between 0 and 100),
  constraint senales_peso_rango     check (peso between 0 and 1),
  constraint senales_peso_nom_rango check (peso_nominal between 0 and 1),
  constraint senales_explicacion    check (length(explicacion) between 1 and 300),
  constraint senales_detalle_tam    check (pg_column_size(detalle) <= 4096),
  -- senal_detalle.v1: claves conocidas, sin datos personales, sin objetos libres.
  constraint senales_detalle_esquema check (
    extensions.json_matches_schema(
      '{"type":"object","additionalProperties":false,"properties":{
          "evidencia_similar_id":{"type":"string"},"reporte_similar_id":{"type":"string"},
          "hamming":{"type":"integer"},"umbral":{"type":"number"},
          "similitud":{"type":"number"},"modelo":{"type":"string"},
          "elevacion_solar_deg":{"type":"number"},"azimut_deg":{"type":"number"},
          "esperado":{"type":"string"},"observado":{"type":"string"},
          "lat_exif":{"type":"number"},"lon_exif":{"type":"number"},
          "distancia_m":{"type":"number"},
          "peak_strength":{"type":"number"},"periodicidad":{"type":"number"},
          "banding":{"type":"number"},"glare":{"type":"number"},
          "features_top5":{"type":"array","maxItems":5,
                           "items":{"type":"array","minItems":2,"maxItems":2}},
          "score_global":{"type":"number"},"confiabilidad":{"type":"number"},
          "mapa_evidencia_id":{"type":"string"},"area_sospechosa_pct":{"type":"number"},
          "presente":{"type":"boolean"},"valida":{"type":"boolean"},
          "emisor":{"type":"string"},"claim_generator":{"type":"string"},
          "fuente":{"type":"string"},"nota":{"type":"string","maxLength":200}}}'::json,
      detalle::json)),
  -- Una sola evaluación por señal, corrida y evidencia, incluido el caso «señal de reporte».
  constraint senales_uq unique nulls not distinct (analisis_id, clave, evidencia_id)
);

comment on column public.senales_antifraude.peso is
  'Peso EFECTIVO renormalizado sobre las señales realmente evaluadas: w_i / suma(w_j). '
  'El configurado está en peso_nominal. Omitir una señal no regala ni quita puntos (§15.5).';
comment on column public.senales_antifraude.penalizacion is
  'Los puntos que esta señal QUITÓ. Identidad exacta: suma(contribucion) = 100 - suma(penalizacion), '
  'porque los pesos efectivos suman 1. Reconcilia las dos formas de contar el score.';
comment on column public.senales_antifraude.evidencia_salida_id is
  'Artefacto visual que PRODUJO la señal (el mapa de calor de TruFor), distinto de '
  'evidencia_id, que es la imagen ANALIZADA.';

-- -----------------------------------------------------------------------------
-- 3.4.4  scores  (L11, L12 · C09-E1 · §15.5)
-- -----------------------------------------------------------------------------
create table if not exists public.scores (
  id                        uuid primary key default gen_random_uuid(),
  analisis_id               uuid not null references public.analisis(id),
  reporte_id                uuid not null references public.reportes(id),
  configuracion_pesos_id    uuid not null references public.configuraciones(id),
  configuracion_umbrales_id uuid not null references public.configuraciones(id),
  configuracion_senales_id  uuid not null references public.configuraciones(id),
  score_bruto               numeric(5,2) not null,
  score                     numeric(5,2) not null,
  umbral_bajo               numeric(5,2) not null,
  umbral_alto               numeric(5,2) not null,
  decision_umbral           public.decision_umbral not null,
  vetos_aplicados           jsonb not null default '[]'::jsonb,
  senales_omitidas          jsonb not null default '[]'::jsonb,
  score_card                jsonb not null,
  calculado_en              timestamptz not null default now(),

  constraint scores_rango       check (score       between 0 and 100),
  constraint scores_bruto_rango check (score_bruto between 0 and 100),
  -- Un veto solo puede BAJAR el score; que lo suba sería un contrasentido.
  constraint scores_veto_baja   check (score <= score_bruto),
  constraint scores_umbrales    check (umbral_alto > umbral_bajo),
  constraint scores_vetos_esquema check (
    extensions.json_matches_schema(
      '{"type":"array","maxItems":17,"items":{"type":"object","additionalProperties":false,
          "required":["clave","valor","umbral_veto","tope_score"],
          "properties":{"clave":{"type":"string"},"valor":{"type":"number"},
                        "umbral_veto":{"type":"number"},"tope_score":{"type":"integer"},
                        "operador":{"type":"string","enum":["gte","lte"]}}}}'::json,
      vetos_aplicados::json)),
  constraint scores_omitidas_esquema check (
    extensions.json_matches_schema(
      '{"type":"array","maxItems":32,"items":{"type":"object","additionalProperties":false,
          "required":["clave","motivo"],
          "properties":{"clave":{"type":"string"},
                        "motivo":{"type":"string","enum":["sin_sospecha_previa",
                                  "fuente_externa_no_disponible","dato_ausente","senal_inactiva"]}}}}'::json,
      senales_omitidas::json)),
  -- score_card.v2
  constraint scores_card_esquema check (
    extensions.json_matches_schema(
      '{"type":"object","required":["version","score","score_bruto","decision_umbral","senales"],
        "properties":{
          "version":{"type":"integer","const":2},
          "score":{"type":"number"},"score_bruto":{"type":"number"},
          "decision_umbral":{"type":"string","enum":["descartar","revisar","aceptar"]},
          "umbral_bajo":{"type":"number"},"umbral_alto":{"type":"number"},
          "senales_evaluadas":{"type":"integer"},"senales_catalogo":{"type":"integer"},
          "senales":{"type":"array","items":{"type":"object",
             "required":["clave","familia","puntaje","peso_nominal","peso","contribucion","penalizacion","explicacion"],
             "properties":{
               "clave":{"type":"string"},"familia":{"type":"string"},
               "evidencia_id":{"type":["string","null"]},
               "valor":{"type":["number","null"]},"valor_bool":{"type":["boolean","null"]},
               "puntaje":{"type":"number"},"peso_nominal":{"type":"number"},
               "peso":{"type":"number"},"contribucion":{"type":"number"},
               "penalizacion":{"type":"number"},
               "umbral_aplicado":{"type":["number","null"]},
               "modelo_id":{"type":["string","null"]},
               "explicacion":{"type":"string","maxLength":300},
               "evidencia_salida_id":{"type":["string","null"]}}}},
          "omitidas":{"type":"array","items":{"type":"object",
             "required":["clave","motivo"],
             "properties":{"clave":{"type":"string"},"motivo":{"type":"string"}}}},
          "vetos":{"type":"array"},
          "configuracion":{"type":"object"}}}'::json,
      score_card::json))
);

create index if not exists scores_reporte_idx on public.scores (reporte_id, calculado_en desc);

comment on column public.scores.score_bruto is
  'Suma ponderada ANTES de los vetos. Separarlo del final es lo que hace el veto explicable: '
  'el validador ve «el ensemble dio 68, pero un duplicado 0,96 lo limitó a 39».';

-- Coherencia score <-> banda <-> vetos (reemplaza al trigger de la v2, que solo miraba la banda).
create or replace function public.scores_coherente()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_esperada public.decision_umbral;
  v_tope     numeric;
begin
  -- 0) Un veto solo puede BAJAR el score. Se comprueba PRIMERO para que el mensaje de
  --    error sea el correcto: un trigger BEFORE se ejecuta antes que los CHECK, así que
  --    sin esta rama el fallo lo reportaría la comprobación de vetos con un texto que
  --    no describe el problema real.
  if new.score > new.score_bruto then
    raise exception 'score_mayor_que_bruto: el score final (%) no puede superar al bruto (%): '
                    'un veto solo baja el score, nunca lo sube', new.score, new.score_bruto;
  end if;

  -- 1) La banda debe corresponder al score FINAL, no al bruto: el veto tiene que poder cambiarla.
  v_esperada := case
    when new.score <  new.umbral_bajo then 'descartar'::public.decision_umbral
    when new.score <  new.umbral_alto then 'revisar'::public.decision_umbral
    else 'aceptar'::public.decision_umbral
  end;
  if new.decision_umbral <> v_esperada then
    raise exception 'score_banda_incoherente: score % con umbrales %/% implica %, no %',
      new.score, new.umbral_bajo, new.umbral_alto, v_esperada, new.decision_umbral;
  end if;

  -- 2) El score final debe ser exactamente el mínimo entre el bruto y los topes de veto.
  select min((v ->> 'tope_score')::numeric) into v_tope
    from jsonb_array_elements(new.vetos_aplicados) as v;

  if v_tope is null then
    if new.score <> new.score_bruto then
      raise exception 'score_sin_veto_distinto: sin vetos aplicados score debe ser igual a score_bruto';
    end if;
  else
    if new.score <> least(new.score_bruto, v_tope) then
      raise exception 'score_veto_incoherente: score % no es min(score_bruto %, tope %)',
        new.score, new.score_bruto, v_tope;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_scores_coherente on public.scores;
create trigger trg_scores_coherente
  before insert on public.scores
  for each row execute function public.scores_coherente();

-- Emisión de custodia del score (el score va x100 porque el payload prohíbe decimales).
create or replace function public.scores_emitir_custodia()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.emitir_custodia(
    new.reporte_id, 'score_calculado', 'ia', null, 'score', new.id,
    jsonb_build_object(
      'score_id',           new.id::text,
      'score_x100',         (new.score * 100)::bigint,
      'score_bruto_x100',   (new.score_bruto * 100)::bigint,
      'decision_umbral',    new.decision_umbral::text,
      'vetos',              jsonb_array_length(new.vetos_aplicados),
      'config_pesos_id',    new.configuracion_pesos_id::text,
      'config_umbrales_id', new.configuracion_umbrales_id::text,
      'config_senales_id',  new.configuracion_senales_id::text));
  return null;
end;
$$;

drop trigger if exists trg_scores_custodia on public.scores;
create trigger trg_scores_custodia
  after insert on public.scores
  for each row execute function public.scores_emitir_custodia();

-- -----------------------------------------------------------------------------
-- 3.4.5  clasificaciones  (L03, L14, L15, L16, L23 · C10)
-- -----------------------------------------------------------------------------
create table if not exists public.clasificaciones (
  id                uuid primary key default gen_random_uuid(),
  analisis_id       uuid references public.analisis(id),
  reporte_id        uuid not null references public.reportes(id),
  fuente            public.fuente_clasificacion not null,
  codigo_infraccion text references public.infracciones(codigo),
  literal           text,
  confianza         numeric(5,4) not null,
  razonamiento      text not null,
  evidencia_visual  jsonb not null default '[]'::jsonb,
  respuesta_cruda   jsonb,
  detalle           jsonb not null default '{}'::jsonb,
  esquema_valido    boolean not null,
  guardrails        jsonb not null default '{}'::jsonb,
  modelo_id         uuid references public.modelos_ia(id),
  prompt_version    text,
  traza_id          text,
  tokens_entrada    integer,
  tokens_salida     integer,
  costo_usd         numeric(10,6),
  creado_por        uuid references auth.users(id),
  creado_en         timestamptz not null default now(),

  -- El literal solo tiene sentido dentro de su código: FK COMPUESTA (C03-E2).
  constraint clasificaciones_literal_fk
    foreign key (codigo_infraccion, literal)
    references public.infraccion_literales (codigo_infraccion, literal),
  constraint clasificaciones_confianza check (confianza between 0 and 1),
  constraint clasificaciones_razonamiento check (length(razonamiento) <= 2000),
  constraint clasificaciones_analisis check (fuente = 'humano' or analisis_id is not null),
  constraint clasificaciones_modelo   check (fuente = 'humano' or modelo_id is not null),
  constraint clasificaciones_prompt   check (fuente <> 'vlm' or prompt_version is not null),
  constraint clasificaciones_humano   check (fuente <> 'humano' or creado_por is not null),
  constraint clasificaciones_humano_confianza check (fuente <> 'humano' or confianza = 1),
  -- vlm_salida.v1
  constraint clasificaciones_vlm_esquema check (
    fuente <> 'vlm' or respuesta_cruda is null or extensions.json_matches_schema(
      '{"type":"object","additionalProperties":false,
        "required":["codigo","confianza","razonamiento"],
        "properties":{
          "codigo":{"type":["string","null"],"pattern":"^[A-H][.][0-9]{2}$"},
          "literal":{"type":["string","null"],"pattern":"^[a-z]$"},
          "confianza":{"type":"number","minimum":0,"maximum":1},
          "razonamiento":{"type":"string","maxLength":2000},
          "evidencia_visual":{"type":"array"},
          "texto_en_imagen":{"type":["string","null"],"maxLength":500},
          "sin_infraccion":{"type":"boolean"}}}'::json,
      respuesta_cruda::json)),
  -- motor_reglas.v1
  constraint clasificaciones_motor_esquema check (
    fuente <> 'motor_reglas' or extensions.json_matches_schema(
      '{"type":"object","required":["regla_verificada","aplica"],
        "properties":{
          "regla_id":{"type":["string","null"]},
          "regla_verificada":{"type":"boolean"},
          "aplica":{"type":"boolean"},
          "digito":{"type":["integer","null"]},
          "posicion_digito":{"type":["string","null"]},
          "dia_semana":{"type":["integer","null"]},
          "hora_local":{"type":["string","null"]},
          "es_dia_habil":{"type":["boolean","null"]},
          "exento":{"type":["boolean","null"]},
          "motivo":{"type":["string","null"],"maxLength":200}}}'::json,
      detalle::json)),
  constraint clasificaciones_guardrails_esquema check (
    extensions.json_matches_schema(
      '{"type":"object","additionalProperties":false,
        "properties":{"texto_en_imagen":{"type":"boolean"},
                      "inyeccion_sospechosa":{"type":"boolean"},
                      "salida_truncada":{"type":"boolean"},
                      "fuera_de_catalogo":{"type":"boolean"}}}'::json,
      guardrails::json))
);

create index if not exists clasificaciones_reporte_idx
  on public.clasificaciones (reporte_id, creado_en desc);

create or replace function public.clasificaciones_emitir_custodia()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.emitir_custodia(
    new.reporte_id, 'clasificacion_generada',
    case new.fuente when 'humano' then 'validador'::public.actor_tipo
                    else 'ia'::public.actor_tipo end,
    new.creado_por, 'clasificacion', new.id,
    jsonb_build_object(
      'clasificacion_id', new.id::text,
      'fuente',           new.fuente::text,
      'codigo',           coalesce(new.codigo_infraccion, ''),
      'literal',          coalesce(new.literal, ''),
      'confianza_x10000', (new.confianza * 10000)::bigint,
      'modelo_id',        coalesce(new.modelo_id::text, ''),
      'prompt_version',   coalesce(new.prompt_version, ''),
      'esquema_valido',   new.esquema_valido));
  return null;
end;
$$;

drop trigger if exists trg_clasificaciones_custodia on public.clasificaciones;
create trigger trg_clasificaciones_custodia
  after insert on public.clasificaciones
  for each row execute function public.clasificaciones_emitir_custodia();

-- -----------------------------------------------------------------------------
-- 3.4.6  vehiculos_reporte  (L07, L14 · C10-E3)
-- -----------------------------------------------------------------------------
create table if not exists public.vehiculos_reporte (
  id              uuid primary key default gen_random_uuid(),
  reporte_id      uuid not null references public.reportes(id),
  evidencia_id    uuid not null references public.evidencias(id),
  es_objetivo     boolean not null default false,
  bbox            jsonb not null,
  tipo_vehiculo   public.tipo_vehiculo,
  placa           text,
  placa_confianza numeric(5,4),
  placa_legible   boolean not null default true,
  modelo_ocr_id   uuid references public.modelos_ia(id),
  color           text,
  marca           text,
  runt_snapshot   jsonb,
  runt_fuente     text,
  creado_en       timestamptz not null default now(),
  constraint vehiculos_placa_formato check (placa is null or placa ~ '^[A-Z]{3}[0-9]{2}[0-9A-Z]$'),
  constraint vehiculos_placa_conf    check (placa_confianza is null
                                            or placa_confianza between 0 and 1),
  constraint vehiculos_runt_fuente   check (runt_fuente is null
                                            or runt_fuente in ('runt_publico','placapi','mock')),
  constraint vehiculos_bbox_esquema check (
    extensions.json_matches_schema(
      '{"type":"array","minItems":4,"maxItems":4,
        "items":{"type":"number","minimum":0,"maximum":1}}'::json, bbox::json)),
  -- runt_snapshot.v1: lista blanca. «propietario» está PROHIBIDO (L07, C10-E3).
  constraint vehiculos_runt_esquema check (
    runt_snapshot is null or extensions.json_matches_schema(
      '{"type":"object","additionalProperties":false,
        "properties":{"soat_vigente":{"type":["boolean","null"]},
                      "soat_vence":{"type":["string","null"]},
                      "rtm_vigente":{"type":["boolean","null"]},
                      "rtm_vence":{"type":["string","null"]},
                      "clase":{"type":["string","null"]},
                      "servicio":{"type":["string","null"]},
                      "consultado_en":{"type":["string","null"]}}}'::json,
      runt_snapshot::json))
);

-- Un solo vehículo objetivo por reporte.
create unique index if not exists vehiculos_objetivo_uq
  on public.vehiculos_reporte (reporte_id) where es_objetivo;
create index if not exists vehiculos_placa_idx
  on public.vehiculos_reporte (placa) where es_objetivo;

comment on constraint vehiculos_runt_esquema on public.vehiculos_reporte is
  'Lista blanca de claves: additionalProperties=false hace que «propietario» sea imposible '
  'de escribir, no solo desaconsejado (L07, minimización).';

-- -----------------------------------------------------------------------------
-- 3.4.7  contexto_reporte  (L13 · C09-E3)
-- -----------------------------------------------------------------------------
create table if not exists public.contexto_reporte (
  reporte_id           uuid primary key references public.reportes(id),
  direccion_aproximada text,
  barrio               text,
  comuna               text,
  es_dia_habil         boolean,
  es_festivo           boolean,
  hora_local           time,
  posicion_sol         text,
  elevacion_solar_deg  numeric(5,2),
  clima                jsonb,
  osm_tags             jsonb,
  mapillary            jsonb,
  fuentes              jsonb not null default '[]'::jsonb,
  calculado_en         timestamptz,
  pipeline_version     text,
  constraint contexto_posicion_sol check (
    posicion_sol is null or posicion_sol in ('dia','crepusculo','noche'))
);

comment on column public.contexto_reporte.direccion_aproximada is
  'Nivel de VÍA, sin número: «Calle 10 con Carrera 43A», nunca «Calle 10 #43A-27». '
  'La dirección exacta identificaría un domicilio y un posible testigo (L07, decisión P1).';

-- -----------------------------------------------------------------------------
-- 3.4.8  evidencia_embeddings  (L11, L16 · C09-E2)
-- -----------------------------------------------------------------------------
create table if not exists public.evidencia_embeddings (
  id           uuid primary key default gen_random_uuid(),
  evidencia_id uuid not null references public.evidencias(id),
  modelo_id    uuid not null references public.modelos_ia(id),
  embedding    extensions.vector(768) not null,
  creado_en    timestamptz not null default now(),
  constraint evidencia_embeddings_uq unique (evidencia_id, modelo_id)
);

create index if not exists evidencia_embeddings_hnsw
  on public.evidencia_embeddings using hnsw (embedding extensions.vector_cosine_ops)
  with (m = 16, ef_construction = 64);

-- Comparar vectores de modelos con dimensiones distintas no tiene sentido geométrico.
create or replace function public.embeddings_dimension_valida()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dim smallint;
begin
  select m.dimension_embedding into v_dim
    from public.modelos_ia m where m.id = new.modelo_id;
  if v_dim is distinct from 768 then
    raise exception 'embedding_dimension_invalida: el modelo % declara dimension %, se espera 768',
      new.modelo_id, coalesce(v_dim::text, 'null');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_embeddings_dimension on public.evidencia_embeddings;
create trigger trg_embeddings_dimension
  before insert on public.evidencia_embeddings
  for each row execute function public.embeddings_dimension_valida();

-- Búsqueda de casi-duplicados: la señal embedding_near_dup.
create or replace function public.buscar_near_duplicates(
  p_evidencia_id uuid,
  p_umbral       real default 0.92,
  p_limite       integer default 5)
returns table (evidencia_id uuid, reporte_id uuid, similitud real)
language sql
stable
security definer
set search_path = ''
as $$
  with origen as (
    select ee.embedding, e.reporte_id
      from public.evidencia_embeddings ee
      join public.evidencias e on e.id = ee.evidencia_id
     where ee.evidencia_id = p_evidencia_id
     limit 1
  )
  select ee.evidencia_id,
         e.reporte_id,
         (1 - (ee.embedding operator(extensions.<=>) o.embedding))::real as similitud
    from public.evidencia_embeddings ee
    join public.evidencias e on e.id = ee.evidencia_id
   cross join origen o
   where ee.evidencia_id <> p_evidencia_id
     and e.reporte_id    <> o.reporte_id      -- no colisionar consigo mismo
     and (1 - (ee.embedding operator(extensions.<=>) o.embedding)) >= p_umbral
   order by ee.embedding operator(extensions.<=>) o.embedding
   limit p_limite;
$$;

revoke execute on function public.buscar_near_duplicates(uuid, real, integer) from public;
grant  execute on function public.buscar_near_duplicates(uuid, real, integer) to qtpillo_worker;

-- -----------------------------------------------------------------------------
-- FK circulares hacia reportes (se añaden aquí, donde ya existen las tablas destino)
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'reportes_score_vigente_fk') then
    alter table public.reportes
      add constraint reportes_score_vigente_fk
      foreign key (score_vigente_id) references public.scores(id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'reportes_clasificacion_vigente_fk') then
    alter table public.reportes
      add constraint reportes_clasificacion_vigente_fk
      foreign key (clasificacion_vigente_id) references public.clasificaciones(id);
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 5.14  analisis_transicion_estado  (L19 · C08-E1/E2)
-- -----------------------------------------------------------------------------
create or replace function public.analisis_transicion_estado()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_permitida boolean;
  v_de text := old.estado::text;
  v_a  text := new.estado::text;
begin
  if new.estado = old.estado then
    return new;
  end if;

  v_permitida := case
    when v_de = 'pendiente'  and v_a in ('en_proceso','cancelado')             then true
    when v_de = 'en_proceso' and v_a in ('completado','fallido','cancelado')   then true
    when v_de = 'fallido'    and v_a in ('pendiente','cancelado')              then true
    else false
  end;

  if not v_permitida then
    raise exception 'transicion_no_permitida: % -> %', v_de, v_a;
  end if;

  if v_a = 'en_proceso' then
    new.iniciado_en := coalesce(new.iniciado_en, now());
    new.intento     := old.intento + 1;
    -- Arrastra el reporte a en_analisis (desde recibido o desde devuelto).
    update public.reportes r
       set estado = 'en_analisis'
     where r.id = new.reporte_id
       and r.estado in ('recibido','devuelto','error_analisis');
  end if;

  if v_a = 'completado' then
    -- No hay «completado vacío»: sin score no hay análisis terminado.
    if not exists (select 1 from public.scores s where s.analisis_id = new.id) then
      raise exception 'analisis_sin_score: no se puede completar un analisis sin al menos '
                      'una fila en scores';
    end if;
    new.finalizado_en := coalesce(new.finalizado_en, now());
  end if;

  return new;
end;
$$;

drop trigger if exists trg_analisis_transicion on public.analisis;
create trigger trg_analisis_transicion
  before update on public.analisis
  for each row execute function public.analisis_transicion_estado();

create or replace function public.analisis_emitir_custodia()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_accion public.accion_custodia;
begin
  if new.estado is distinct from old.estado then
    v_accion := case new.estado
      when 'en_proceso'  then 'analisis_iniciado'::public.accion_custodia
      when 'completado'  then 'analisis_completado'::public.accion_custodia
      when 'fallido'     then 'analisis_fallido'::public.accion_custodia
      when 'pendiente'   then 'analisis_reintentado'::public.accion_custodia
      else null
    end;
    if v_accion is not null then
      perform public.emitir_custodia(
        new.reporte_id, v_accion, 'sistema', null, 'analisis', new.id,
        jsonb_build_object('version', new.version, 'intento', new.intento,
                           'error_codigo', coalesce(new.error_codigo, '')));
    end if;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_analisis_custodia on public.analisis;
create trigger trg_analisis_custodia
  after update on public.analisis
  for each row execute function public.analisis_emitir_custodia();
