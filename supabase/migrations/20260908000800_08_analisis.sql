-- =============================================================================
-- QTPillo · lote 08 · análisis: la corrida del motor y sus resultados no antifraude
-- Fuente: docs/arquitectura/modelo-datos.md
-- Depende de: 20260908000600_06_reportes_evidencias.sql, 20260908000400_04_catalogos.sql,
--             20260908000700_07_antifraude_catalogo.sql (perfiles_ejecucion), pg_jsonschema
-- Idempotente: sí
-- =============================================================================
-- public.analisis ES la cola de trabajo del worker: no hay tabla de mensajes aparte.
-- Una fila `pendiente` con disponible_en <= now() es un trabajo tomable; tomar_analisis()
-- (lote 16) la reclama con SKIP LOCKED. El mensaje y el trabajo son la misma fila, así
-- que no pueden desincronizarse.
-- Los triggers de este lote invocan public.emitir_custodia() (lote 10) y consultan
-- antifraude.scores (lote 09): PL/pgSQL resuelve ambas referencias en ejecución.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- analisis
-- -----------------------------------------------------------------------------
create table if not exists public.analisis (
  id                  uuid primary key default gen_random_uuid(),
  reporte_id          uuid not null references public.reportes(id),
  version             smallint not null default 1,
  estado              public.estado_analisis not null default 'pendiente',
  perfil_ejecucion_id uuid references antifraude.perfiles_ejecucion(id),
  intento             smallint not null default 0,
  max_intentos        smallint not null default 3,
  prioridad           smallint not null default 100,
  disponible_en       timestamptz not null default now(),
  tomado_en           timestamptz,
  latido_en           timestamptz,
  worker_id           text,
  pipeline_version    text,
  origen_dato         public.origen_dato not null default 'simulado',
  iniciado_en         timestamptz,
  finalizado_en       timestamptz,
  duracion_ms         integer generated always as (
                        (extract(epoch from (finalizado_en - iniciado_en)) * 1000)::integer) stored,
  error_codigo        text,
  error_ultimo        text,
  creado_en           timestamptz not null default now(),
  constraint analisis_version_uq unique (reporte_id, version),
  constraint analisis_intentos    check (intento <= max_intentos),
  constraint analisis_error_largo check (error_ultimo is null or length(error_ultimo) <= 2000)
);

-- Índice de la cola: «el siguiente pendiente, por prioridad y por antigüedad».
create index if not exists analisis_cola_idx
  on public.analisis (prioridad, disponible_en) where estado = 'pendiente';
create index if not exists analisis_abiertos_idx on public.analisis (estado)
  where estado in ('pendiente','en_proceso');
create index if not exists analisis_reporte_idx on public.analisis (reporte_id, version desc);

comment on table public.analisis is
  'QTPillo: una fila por corrida del motor sobre un reporte, y a la vez la cola del worker. '
  '(reporte_id, version) es la clave de idempotencia: reintentar no crea corridas nuevas, '
  'devolver un reporte sí (version N+1).';
comment on column public.analisis.perfil_ejecucion_id is
  'Perfil con el que corre (o corrió) esta corrida. Lo fija encolar_analisis al insertar '
  'con el perfil vigente; puede quedar NULL si no hay perfil vigente, porque la ingesta '
  'write-first NUNCA falla por configuración. Es obligatorio desde que el worker la toma.';
comment on column public.analisis.disponible_en is
  'Desde cuándo puede tomarse. Es el mecanismo de backoff: reintentar_analisis la mueve '
  'al futuro en vez de reencolar un mensaje.';
comment on column public.analisis.latido_en is
  'Heartbeat del worker mientras la corrida está en_proceso. recuperar_analisis_colgados '
  'devuelve a pendiente las corridas cuyo latido se apagó.';
comment on column public.analisis.origen_dato is
  'Si la corrida usó las fuentes y los modelos reales o mocks. DEFAULT simulado a propósito: '
  'olvidar declararlo solo puede dejar una corrida real FUERA de las métricas, nunca meter '
  'una simulada. El error por omisión sub-reporta, que es la única dirección de fallo '
  'aceptable en una métrica que se entrega como resultado del reto.';
comment on column public.analisis.duracion_ms is
  'Tiempo EXTREMO A EXTREMO de la corrida. NO es la suma de analisis_etapas.duracion_ms: '
  'las etapas forenses pueden correr en paralelo. Esta es la métrica «tiempo de '
  'procesamiento» que evalúa el reto.';

-- -----------------------------------------------------------------------------
-- analisis_etapas
-- -----------------------------------------------------------------------------
create table if not exists public.analisis_etapas (
  id               uuid primary key default gen_random_uuid(),
  analisis_id      uuid not null references public.analisis(id),
  etapa            public.etapa_analisis not null,
  orden            smallint not null,
  estado           public.estado_etapa not null default 'pendiente',
  motivo_omision   text,
  senales_omitidas jsonb not null default '[]'::jsonb,
  modelo_id        uuid references public.modelos_ia(id),
  iniciado_en      timestamptz,
  finalizado_en    timestamptz,
  duracion_ms      integer generated always as (
                     (extract(epoch from (finalizado_en - iniciado_en)) * 1000)::integer) stored,
  error            text,
  metricas         jsonb not null default '{}'::jsonb,
  constraint analisis_etapas_uq unique (analisis_id, etapa),
  constraint analisis_etapas_motivo_dominio check (
    motivo_omision is null or motivo_omision in (
      'sin_sospecha_previa','fuente_externa_no_disponible','dato_ausente',
      'no_aplica','desactivada_por_configuracion',
      'senal_bloqueante_no_calculable','recurso_no_accesible')),
  -- Bidireccional: una etapa omitida DEBE decir por qué; una que corrió NO puede tener motivo.
  constraint analisis_etapas_motivo_coherente check (
    (estado = 'omitida' and motivo_omision is not null) or
    (estado <> 'omitida' and motivo_omision is null)),
  -- Lista de claves de señal, nada más.
  constraint analisis_etapas_omitidas_esquema check (
    extensions.json_matches_schema(
      '{"type":"array","maxItems":64,"items":{"type":"string","pattern":"^[a-z][a-z0-9_]{2,39}$"}}'::json,
      senales_omitidas::json))
);

comment on column public.analisis_etapas.motivo_omision is
  'Distinguir «no corrió el forense porque nada sospechaba» (diseño) de «no corrió porque '
  'Overpass no respondió» (incidente) es la diferencia entre un pipeline sano y uno '
  'degradado; sin esta columna las dos se ven igual en las métricas. '
  'senal_bloqueante_no_calculable es el motivo que lleva la corrida a incompleto.';
comment on column public.analisis_etapas.senales_omitidas is
  'Claves de las señales que esta etapa no pudo evaluar. Observabilidad por etapa: el '
  'detalle por señal y evidencia vive en antifraude.senales_antifraude.';

-- -----------------------------------------------------------------------------
-- clasificaciones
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

  -- El literal solo tiene sentido dentro de su código: FK COMPUESTA.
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
-- vehiculos_reporte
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
  -- runt_snapshot.v1: lista blanca. «propietario» está PROHIBIDO (minimización).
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
  'de escribir, no solo desaconsejado (minimización).';

-- -----------------------------------------------------------------------------
-- contexto_reporte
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
  origen_dato          public.origen_dato not null default 'simulado',
  calculado_en         timestamptz,
  pipeline_version     text,
  constraint contexto_posicion_sol check (
    posicion_sol is null or posicion_sol in ('dia','crepusculo','noche'))
);

comment on column public.contexto_reporte.direccion_aproximada is
  'Nivel de VÍA, sin número: «Calle 10 con Carrera 43A», nunca «Calle 10 #43A-27». '
  'La dirección exacta identificaría un domicilio y un posible testigo (minimización).';
comment on column public.contexto_reporte.origen_dato is
  'Procedencia de las consultas externas (Open-Meteo, Overpass, astral, Nominatim). Una '
  'corrida real puede traer contexto simulado; son dos hechos distintos y por eso se marcan '
  'por separado de analisis.origen_dato.';

-- -----------------------------------------------------------------------------
-- FK circular hacia reportes (la de score_vigente_id se añade en el lote 09)
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'reportes_clasificacion_vigente_fk') then
    alter table public.reportes
      add constraint reportes_clasificacion_vigente_fk
      foreign key (clasificacion_vigente_id) references public.clasificaciones(id);
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- analisis_transicion_estado — la máquina de estados de la corrida
-- -----------------------------------------------------------------------------
--   pendiente  -> en_proceso | cancelado
--   en_proceso -> completado | incompleto | fallido | cancelado
--   incompleto -> pendiente | cancelado
--   fallido    -> pendiente | cancelado
-- Las columnas de hecho (iniciado_en, tomado_en, latido_en, finalizado_en, intento) las
-- fija este trigger: el worker cambia el estado y la base estampa cuándo.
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
    when v_de = 'pendiente'  and v_a in ('en_proceso','cancelado')                          then true
    when v_de = 'en_proceso' and v_a in ('completado','incompleto','fallido','cancelado')   then true
    when v_de = 'incompleto' and v_a in ('pendiente','cancelado')                           then true
    when v_de = 'fallido'    and v_a in ('pendiente','cancelado')                           then true
    else false
  end;

  if not v_permitida then
    raise exception 'transicion_no_permitida: % -> %', v_de, v_a;
  end if;

  if v_a = 'en_proceso' then
    -- Sin perfil no hay corrida: el worker no sabría con qué pesos medir.
    if new.perfil_ejecucion_id is null then
      raise exception 'analisis_sin_perfil: no se puede tomar un analisis sin perfil_ejecucion_id '
                      '(no habia perfil vigente al encolar y sigue sin haberlo)';
    end if;
    new.iniciado_en := coalesce(new.iniciado_en, now());
    new.tomado_en   := now();
    new.latido_en   := now();
    new.intento     := old.intento + 1;
    -- Arrastra el reporte a en_analisis (desde recibido, devuelto o error_analisis).
    update public.reportes r
       set estado = 'en_analisis'
     where r.id = new.reporte_id
       and r.estado in ('recibido','devuelto','error_analisis');
  end if;

  if v_a = 'completado' then
    -- No hay «completado vacío»: sin score no hay análisis terminado.
    if not exists (select 1 from antifraude.scores s where s.analisis_id = new.id) then
      raise exception 'analisis_sin_score: no se puede completar un analisis sin al menos '
                      'una fila en antifraude.scores';
    end if;
    new.finalizado_en := coalesce(new.finalizado_en, now());

    -- La banda del score oficial decide el destino del reporte, y lo decide la BASE, no
    -- el worker: descartar -> descartado (sin intervención humana: la evidencia no es
    -- prueba); revisar y aceptar -> en_revision (una persona decide). «Aceptar» nunca
    -- significa «aprobado». Solo si el reporte sigue en en_analisis: una corrida
    -- reprocesada (devuelto) también pasa por aquí.
    update public.reportes r
       set estado = case s.decision_umbral
                      when 'descartar' then 'descartado'::public.estado_reporte
                      else 'en_revision'::public.estado_reporte
                    end
      from antifraude.scores s
     where s.analisis_id = new.id
       and r.id = new.reporte_id
       and r.estado = 'en_analisis';
  end if;

  if v_a in ('incompleto','fallido') then
    -- Un fin sin diagnóstico no sirve ni para reintentar ni para medir.
    if new.error_codigo is null then
      raise exception 'analisis_sin_error_codigo: pasar a % exige error_codigo', v_a;
    end if;
    new.finalizado_en := now();
  end if;

  if v_a = 'pendiente' then
    -- Reintento: la corrida vuelve a ser tomable y la marca de fin deja de ser válida.
    new.finalizado_en := null;
    new.tomado_en     := null;
    new.latido_en     := null;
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
  v_accion  public.accion_custodia;
  v_payload jsonb;
begin
  if new.estado is distinct from old.estado then
    v_accion := case new.estado
      when 'en_proceso'  then 'analisis_iniciado'::public.accion_custodia
      when 'completado'  then 'analisis_completado'::public.accion_custodia
      when 'fallido'     then 'analisis_fallido'::public.accion_custodia
      when 'incompleto'  then 'analisis_fallido'::public.accion_custodia
      when 'pendiente'   then 'analisis_reintentado'::public.accion_custodia
      else null
    end;
    if v_accion is not null then
      v_payload := jsonb_build_object('version', new.version, 'intento', new.intento,
                                      'error_codigo', coalesce(new.error_codigo, ''));
      -- incompleto y fallido comparten el hecho encadenable; el payload los distingue.
      if new.estado = 'incompleto' then
        v_payload := v_payload || jsonb_build_object('resultado', 'incompleto');
      end if;
      perform public.emitir_custodia(
        new.reporte_id, v_accion, 'sistema', null, 'analisis', new.id, v_payload);
    end if;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_analisis_custodia on public.analisis;
create trigger trg_analisis_custodia
  after update on public.analisis
  for each row execute function public.analisis_emitir_custodia();
