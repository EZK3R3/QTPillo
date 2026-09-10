-- =============================================================================
-- QTPillo · lote 07 · antifraude: catálogo de señales, calibración y perfiles de ejecución
-- Fuente: docs/arquitectura/modelo-datos.md · docs/arquitectura/sistema-antifraude.md
-- Depende de: 20260908000400_04_catalogos.sql (modelos_ia, configuraciones),
--             20260908000200_02_enums.sql (familia_senal, etapa_analisis, politica_senal,
--             estado_perfil), 20260908000100_01_extensiones.sql (esquema antifraude, pg_jsonschema)
-- Idempotente: sí
-- =============================================================================
-- Este lote define CÓMO se mide el fraude: qué señales existen y qué pueden hacer con
-- el score (senales_catalogo.politica), con qué evidencia empírica se fijaron sus
-- umbrales (calibraciones) y qué combinación exacta de pipeline, pesos, umbrales,
-- bandas, calibración, modelos y regla de agregación corre en cada momento
-- (perfiles_ejecucion). Los resultados de medir (señales, scores) van en el lote 09.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- senales_catalogo — la DEFINICIÓN de cada señal del ensemble
-- -----------------------------------------------------------------------------
create table if not exists antifraude.senales_catalogo (
  clave                 text primary key,
  familia               public.familia_senal not null,
  etapa                 public.etapa_analisis not null,
  ambito                text not null,
  tipo_valor            text not null,
  unidad                text,
  direccion             text not null,
  normalizacion         text not null,
  params_default        jsonb not null default '{}'::jsonb,
  politica              public.politica_senal not null default 'degradante',
  requiere_modelo       boolean not null default false,
  condicional           boolean not null default false,
  condicion             jsonb,
  descripcion           text not null,
  explicacion_plantilla text not null,
  activa                boolean not null default true,
  orden_score_card      smallint not null default 100,
  fuente                text,
  creado_en             timestamptz not null default now(),
  actualizado_en        timestamptz not null default now(),

  constraint senales_catalogo_clave_formato check (clave ~ '^[a-z][a-z0-9_]{2,39}$'),
  constraint senales_catalogo_ambito     check (ambito     in ('reporte','evidencia')),
  constraint senales_catalogo_tipo_valor check (tipo_valor in ('continuo','booleano')),
  constraint senales_catalogo_direccion  check (direccion  in ('mayor_es_peor','menor_es_peor',
                                                               'verdadero_es_bueno')),
  constraint senales_catalogo_norm       check (normalizacion in ('rampa','escalon','identidad')),
  constraint senales_catalogo_descripcion check (length(descripcion) between 10 and 500),
  constraint senales_catalogo_plantilla   check (length(explicacion_plantilla) <= 300
                                                 and explicacion_plantilla like '%{valor}%'),
  constraint senales_catalogo_condicion   check (not condicional or condicion is not null),
  -- senal_condicion.v1
  constraint senales_catalogo_condicion_esquema check (
    condicion is null or extensions.json_matches_schema(
      '{"type":"object","additionalProperties":false,
        "properties":{
          "cualquiera":{"type":"array","minItems":1,"maxItems":10,
            "items":{"type":"object","additionalProperties":false,
              "required":["clave","operador","valor"],
              "properties":{"clave":{"type":"string"},
                            "operador":{"type":"string","enum":["gte","lte","gt","lt","eq"]},
                            "valor":{"type":"number"}}}},
          "todas":{"type":"array","minItems":1,"maxItems":10,
            "items":{"type":"object","additionalProperties":false,
              "required":["clave","operador","valor"],
              "properties":{"clave":{"type":"string"},
                            "operador":{"type":"string","enum":["gte","lte","gt","lt","eq"]},
                            "valor":{"type":"number"}}}}}}'::json,
      condicion::json))
);

create index if not exists senales_catalogo_familia_idx on antifraude.senales_catalogo (familia);
create index if not exists senales_catalogo_activa_idx   on antifraude.senales_catalogo (clave)
  where activa;

comment on table antifraude.senales_catalogo is
  'QTPillo: la definición de cada señal del ensemble, para que a la base se le pueda '
  'preguntar qué señales existen y qué puede hacer cada una con el score. Una señal '
  'retirada se marca activa=false y JAMÁS se borra: senales_antifraude la referencia por FK. '
  'Qué se mide es público (lectura para anon); cuánto pesa no lo es (vive en el perfil).';
comment on column antifraude.senales_catalogo.politica is
  'Qué puede hacer la señal con el score. bloqueante = puede vetar y llevar el score por '
  'debajo de umbral_bajo (descartar); degradante = baja el score y como mucho fuerza revisión '
  '(su veto tiene tope_score >= umbral_bajo); informativa = se mide y se muestra, pesa 0 y '
  'nunca veta. Los triggers de configuraciones (pesos y umbrales) hacen cumplir la política.';
comment on column antifraude.senales_catalogo.ambito is
  'Cómo se MIDE la señal (una vez por reporte o una vez por evidencia), no cómo se guarda: '
  'el motor replica las de ámbito reporte en cada evidencia para que cada foto tenga su '
  'propio conjunto completo de señales y su propia renormalización.';
comment on column antifraude.senales_catalogo.explicacion_plantilla is
  'Plantilla con {valor} y opcionalmente {umbral}/{detalle}. Centralizar aquí la redacción '
  'de las explicaciones permite corregir el lenguaje del score card SIN desplegar el worker.';

-- Coherencias internas del catálogo.
create or replace function antifraude.senales_catalogo_coherente()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.normalizacion = 'escalon' and new.tipo_valor <> 'booleano' then
    raise exception 'senal_incoherente: la normalizacion escalon exige tipo_valor booleano (%)', new.clave;
  end if;
  if new.normalizacion = 'rampa' and new.tipo_valor <> 'continuo' then
    raise exception 'senal_incoherente: la normalizacion rampa exige tipo_valor continuo (%)', new.clave;
  end if;
  if new.tipo_valor = 'booleano' and new.direccion <> 'verdadero_es_bueno' then
    raise exception 'senal_incoherente: una senal booleana solo admite direccion verdadero_es_bueno (%)', new.clave;
  end if;

  -- Los params por defecto tienen que tener la forma de la función declarada; si no,
  -- el worker aplicaría una normalización a ciegas sobre un JSON incompleto.
  if new.normalizacion = 'rampa'
     and not (new.params_default ? 'v_bueno' and new.params_default ? 'v_malo') then
    raise exception 'senal_params_incompletos: la rampa de % exige v_bueno y v_malo', new.clave;
  end if;
  if new.normalizacion = 'escalon'
     and not (new.params_default ? 'p_verdadero' and new.params_default ? 'p_falso'
              and new.params_default ? 'p_nulo') then
    raise exception 'senal_params_incompletos: el escalon de % exige p_verdadero, p_falso y p_nulo '
                    '(el tercer estado es lo que hace que «ausente» no se castigue como «falso»)',
                    new.clave;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_senales_catalogo_coherente on antifraude.senales_catalogo;
create trigger trg_senales_catalogo_coherente
  before insert or update on antifraude.senales_catalogo
  for each row execute function antifraude.senales_catalogo_coherente();

drop trigger if exists trg_senales_catalogo_actualizado on antifraude.senales_catalogo;
create trigger trg_senales_catalogo_actualizado
  before update on antifraude.senales_catalogo
  for each row execute function public.set_actualizado_en();

-- -----------------------------------------------------------------------------
-- Los tres triggers que custodian public.configuraciones frente al catálogo
-- -----------------------------------------------------------------------------
-- Viven en este lote, y no en el de catálogos, porque necesitan senales_catalogo.

-- 1) pesos_senales: estructura y sumas, en numeric (nunca en coma flotante).
create or replace function public.configuraciones_pesos_suman()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_suma_fam numeric := 0;
  fam        record;
  v_suma_sen numeric;
  v_n        integer;
begin
  if new.clave <> 'pesos_senales' then
    return new;
  end if;

  if not (new.valor ? 'familias') then
    raise exception 'pesos_estructura: pesos_senales exige la clave "familias"';
  end if;

  for fam in select key, value from jsonb_each(new.valor -> 'familias') loop
    -- La familia declarada tiene que ser un valor real del enum.
    begin
      perform fam.key::public.familia_senal;
    exception when others then
      raise exception 'pesos_familia_invalida: % no es un valor de familia_senal', fam.key;
    end;

    v_suma_fam := v_suma_fam + (fam.value ->> 'peso')::numeric;

    select coalesce(sum(v::numeric), 0), count(*)
      into v_suma_sen, v_n
      from jsonb_each_text(fam.value -> 'senales') as t(k, v);

    if v_n = 0 then
      raise exception 'pesos_familia_vacia: la familia % no declara ninguna senal', fam.key;
    end if;
    if v_suma_sen <> 1.00 then
      raise exception 'pesos_intra_familia: las senales de % suman %, deben sumar 1.00',
        fam.key, v_suma_sen;
    end if;
  end loop;

  if v_suma_fam <> 1.00 then
    raise exception 'pesos_familias: las familias suman %, deben sumar exactamente 1.00', v_suma_fam;
  end if;

  return new;
end;
$$;

-- 2) pesos_senales: toda clave del JSON existe, está activa, tiene la familia correcta
--    y respeta su política (una informativa no puede mover el score).
create or replace function public.configuraciones_pesos_catalogo()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  fam    record;
  sen    record;
  c      antifraude.senales_catalogo%rowtype;
  v_peso numeric;
begin
  if new.clave <> 'pesos_senales' then
    return new;
  end if;

  for fam in select key, value from jsonb_each(new.valor -> 'familias') loop
    for sen in select key, value from jsonb_each_text(fam.value -> 'senales') loop
      select * into c from antifraude.senales_catalogo sc where sc.clave = sen.key;
      if not found then
        raise exception 'pesos_senal_inexistente: % no esta en senales_catalogo', sen.key;
      end if;
      if not c.activa then
        raise exception 'pesos_senal_inactiva: % esta retirada del ensemble', sen.key;
      end if;
      if c.familia::text <> fam.key then
        raise exception 'pesos_senal_familia: % pertenece a % en el catalogo, no a %',
          sen.key, c.familia, fam.key;
      end if;
      -- El peso efectivo nominal es familia × señal: una informativa puede figurar con
      -- 1.00 dentro de una familia que pesa 0.00 (así suma 1 dentro de su familia), pero
      -- el producto tiene que ser 0.
      v_peso := (fam.value ->> 'peso')::numeric * sen.value::numeric;
      if c.politica = 'informativa' and v_peso > 0 then
        raise exception 'pesos_senal_informativa: % es informativa y debe pesar 0 (pesa %)',
          sen.key, v_peso;
      end if;
    end loop;
  end loop;

  return new;
end;
$$;

-- 3) umbrales_senales: cada señal existe y su veto respeta la política. El tope de un
--    veto degradante nunca baja de umbral_bajo (fuerza revisión, no descarta); el de un
--    veto bloqueante siempre queda por debajo (descarta). Como el orden de carga de las
--    claves no está garantizado, umbral_bajo se lee de umbrales_score vigente y, si aún
--    no existe (primera carga), ese punto no se valida.
create or replace function public.configuraciones_umbrales_catalogo()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  sen           record;
  c             antifraude.senales_catalogo%rowtype;
  v_umbral_bajo numeric;
  v_tope        numeric;
begin
  if new.clave <> 'umbrales_senales' then
    return new;
  end if;

  if not (new.valor ? 'senales') then
    raise exception 'umbrales_estructura: umbrales_senales exige la clave "senales"';
  end if;

  select (b.valor ->> 'umbral_bajo')::numeric into v_umbral_bajo
    from public.configuraciones b
   where b.clave = 'umbrales_score' and b.vigente_hasta is null
   limit 1;

  for sen in select key, value from jsonb_each(new.valor -> 'senales') loop
    select * into c from antifraude.senales_catalogo sc where sc.clave = sen.key;
    if not found then
      raise exception 'umbrales_senal_inexistente: % no esta en senales_catalogo', sen.key;
    end if;

    if sen.value ? 'veto' and jsonb_typeof(sen.value -> 'veto') <> 'null' then
      if c.politica = 'informativa' then
        raise exception 'veto_senal_informativa: % es informativa y no puede vetar', sen.key;
      end if;
      v_tope := (sen.value -> 'veto' ->> 'tope_score')::numeric;
      if v_tope is null then
        raise exception 'veto_sin_tope: el veto de % exige tope_score', sen.key;
      end if;
      if v_umbral_bajo is not null then
        if c.politica = 'degradante' and v_tope < v_umbral_bajo then
          raise exception 'veto_degradante_tope_bajo: % es degradante y su tope_score % no puede '
                          'quedar por debajo de umbral_bajo % (solo puede forzar revision)',
            sen.key, v_tope, v_umbral_bajo;
        end if;
        if c.politica = 'bloqueante' and v_tope >= v_umbral_bajo then
          raise exception 'veto_bloqueante_tope_alto: % es bloqueante y su tope_score % debe '
                          'quedar por debajo de umbral_bajo % (descartar)',
            sen.key, v_tope, v_umbral_bajo;
        end if;
      end if;
    end if;
  end loop;

  return new;
end;
$$;

drop trigger if exists trg_configuraciones_pesos_suman on public.configuraciones;
drop trigger if exists trg_configuraciones_1_pesos_suman on public.configuraciones;
create trigger trg_configuraciones_1_pesos_suman
  before insert or update on public.configuraciones
  for each row execute function public.configuraciones_pesos_suman();

drop trigger if exists trg_configuraciones_pesos_catalogo on public.configuraciones;
drop trigger if exists trg_configuraciones_2_pesos_catalogo on public.configuraciones;
create trigger trg_configuraciones_2_pesos_catalogo
  before insert or update on public.configuraciones
  for each row execute function public.configuraciones_pesos_catalogo();

drop trigger if exists trg_configuraciones_umbrales_catalogo on public.configuraciones;
drop trigger if exists trg_configuraciones_3_umbrales_catalogo on public.configuraciones;
create trigger trg_configuraciones_3_umbrales_catalogo
  before insert or update on public.configuraciones
  for each row execute function public.configuraciones_umbrales_catalogo();

-- -----------------------------------------------------------------------------
-- calibraciones — la corrida, con el hash del dataset
-- -----------------------------------------------------------------------------
create table if not exists antifraude.calibraciones (
  id                        uuid primary key default gen_random_uuid(),
  clave                     text not null unique,
  dataset_hash              text not null,
  dataset_version           text,
  semilla                   integer,
  muestras_total            integer not null,
  muestras_por_categoria    jsonb not null default '{}'::jsonb,
  metodo                    text not null,
  validacion                text not null default 'grouped_kfold',
  herramienta               text not null,
  herramienta_version       text not null,
  configuracion_umbrales_id uuid references public.configuraciones(id),
  configuracion_pesos_id    uuid references public.configuraciones(id),
  ejecutado_en              timestamptz not null default now(),
  ejecutado_por             uuid references auth.users(id),
  notas                     text,
  creado_en                 timestamptz not null default now(),
  constraint calibraciones_clave_formato check (clave ~ '^cal-[0-9]{4}-[0-9]{2}-v[0-9]+$'),
  constraint calibraciones_hash_hex      check (dataset_hash ~ '^[0-9a-f]{64}$'),
  constraint calibraciones_dataset_version check (dataset_version is null
                                                  or length(dataset_version) <= 40),
  constraint calibraciones_muestras      check (muestras_total > 0),
  constraint calibraciones_metodo        check (metodo in ('roc_youden','pr_f1_max',
                                                           'fpr_objetivo','manual')),
  constraint calibraciones_validacion    check (validacion in ('grouped_kfold','holdout','ninguna')),
  constraint calibraciones_notas         check (notas is null or length(notas) <= 2000)
);

create index if not exists calibraciones_ejecutado_idx on antifraude.calibraciones (ejecutado_en desc);
create index if not exists calibraciones_dataset_idx   on antifraude.calibraciones (dataset_hash);

comment on table antifraude.calibraciones is
  'QTPillo: una corrida de calibración = un dataset (hash + versión), una semilla, un '
  'método y las configuraciones de pesos/umbrales que produjo. Es la evidencia empírica '
  'que separa un score de una probabilidad: sin una calibración referenciada por el '
  'perfil, ningún score puede declarar probabilidad_fraude.';
comment on column antifraude.calibraciones.dataset_hash is
  'SHA-256 de la lista ORDENADA de los sha256 de las muestras incluidas. Es lo que convierte '
  '«el detector acierta 92 %» en una afirmación reproducible: si mañana se añaden 20 muestras '
  'el hash cambia y queda a la vista que las métricas antiguas se midieron sobre otro universo.';
comment on column antifraude.calibraciones.semilla is
  'Semilla del split y de la validación. Sin ella dos corridas sobre el mismo dataset pueden '
  'dar pliegues distintos y métricas distintas sin que nada lo explique.';
comment on column antifraude.calibraciones.validacion is
  'grouped_kfold agrupa por escena de origen. SIN agrupar, una foto y su versión recortada '
  'caen en pliegues distintos e inflan artificialmente el resultado.';

-- -----------------------------------------------------------------------------
-- calibracion_senales — el resultado por señal
-- -----------------------------------------------------------------------------
create table if not exists antifraude.calibracion_senales (
  id             uuid primary key default gen_random_uuid(),
  calibracion_id uuid not null references antifraude.calibraciones(id) on delete cascade,
  clave          text not null references antifraude.senales_catalogo(clave),
  modelo_id      uuid references public.modelos_ia(id),
  umbral         numeric(10,4) not null,
  umbral_veto    numeric(10,4),
  tope_score     smallint,
  params         jsonb not null default '{}'::jsonb,
  auc            numeric(5,4),
  vp             integer not null default 0,
  fp             integer not null default 0,
  fn             integer not null default 0,
  vn             integer not null default 0,
  muestras       integer generated always as (vp + fp + fn + vn) stored,
  precision      numeric(5,4) generated always as (
                   case when (vp + fp) = 0 then null
                        else round(vp::numeric / (vp + fp), 4) end) stored,
  recall         numeric(5,4) generated always as (
                   case when (vp + fn) = 0 then null
                        else round(vp::numeric / (vp + fn), 4) end) stored,
  f1             numeric(5,4) generated always as (
                   case when (vp + fp) = 0 or (vp + fn) = 0 or vp = 0 then null
                        else round(
                          2 * (vp::numeric / (vp + fp)) * (vp::numeric / (vp + fn))
                            / ((vp::numeric / (vp + fp)) + (vp::numeric / (vp + fn))), 4)
                   end) stored,
  curva          jsonb not null default '{"roc":[],"pr":[]}'::jsonb,
  notas          text,
  creado_en      timestamptz not null default now(),

  constraint calibracion_senales_uq unique (calibracion_id, clave),
  constraint calibracion_auc   check (auc is null or auc between 0 and 1),
  constraint calibracion_vp    check (vp >= 0),
  constraint calibracion_fp    check (fp >= 0),
  constraint calibracion_fn    check (fn >= 0),
  constraint calibracion_vn    check (vn >= 0),
  constraint calibracion_tope  check (tope_score is null or tope_score between 0 and 100),
  -- Un veto sin techo no significa nada.
  constraint calibracion_veto_tope check (umbral_veto is null or tope_score is not null),
  constraint calibracion_notas check (notas is null or length(notas) <= 1000),
  constraint calibracion_curva_tam check (pg_column_size(curva) <= 16384),
  -- calibracion_curva.v1
  constraint calibracion_curva_esquema check (
    extensions.json_matches_schema(
      '{"type":"object","additionalProperties":false,"required":["roc","pr"],
        "properties":{
          "roc":{"type":"array","maxItems":50,"items":{"type":"object",
                 "additionalProperties":false,"required":["fpr","tpr"],
                 "properties":{"fpr":{"type":"number"},"tpr":{"type":"number"},
                               "umbral":{"type":"number"}}}},
          "pr":{"type":"array","maxItems":50,"items":{"type":"object",
                "additionalProperties":false,"required":["recall","precision"],
                "properties":{"recall":{"type":"number"},"precision":{"type":"number"},
                              "umbral":{"type":"number"}}}}}}'::json,
      curva::json))
);

create index if not exists calibracion_senales_clave_idx
  on antifraude.calibracion_senales (clave, creado_en desc);

comment on column antifraude.calibracion_senales.auc is
  'AUC medida EN ESTE dataset, no la publicada por el autor del modelo. La diferencia entre '
  '0,9997 publicada y 0,91 medida es exactamente la información que el informe debe dar.';
comment on column antifraude.calibracion_senales.umbral_veto is
  'Valor con CERO falsos positivos en el dataset, o el percentil 99 de las auténticas si nunca '
  'llega a cero. Un veto que produzca falsos positivos es peor que no tener veto: descartaría '
  'evidencia legítima sin revisión humana.';
comment on column antifraude.calibracion_senales.modelo_id is
  'Un umbral calibrado pertenece a una VERSIÓN DE MODELO, no a una señal: cambiar de revisión '
  'de Hugging Face invalida el umbral aunque la señal se llame igual.';

-- -----------------------------------------------------------------------------
-- perfiles_ejecucion — la combinación aprobada y atómica con la que corre el motor
-- -----------------------------------------------------------------------------
create table if not exists antifraude.perfiles_ejecucion (
  id                          uuid primary key default gen_random_uuid(),
  clave                       text not null unique,
  estado                      public.estado_perfil not null default 'borrador',
  configuracion_pipeline_id   uuid not null references public.configuraciones(id),
  configuracion_pesos_id      uuid not null references public.configuraciones(id),
  configuracion_umbrales_id   uuid not null references public.configuraciones(id),
  configuracion_bandas_id     uuid not null references public.configuraciones(id),
  calibracion_id              uuid references antifraude.calibraciones(id),
  regla_agregacion            jsonb not null,
  vigencia                    tstzrange not null default tstzrange(now(), null, '[)'),
  aprobado_por                uuid references auth.users(id),
  aprobado_en                 timestamptz,
  aprobacion_origen           text,
  notas                       text,
  creado_en                   timestamptz not null default now(),
  actualizado_en              timestamptz not null default now(),
  constraint perfiles_clave_formato check (clave ~ '^perfil-[0-9]{4}-[0-9]{2}-v[0-9]+$'),
  constraint perfiles_aprobacion_origen check (
    aprobacion_origen is null or aprobacion_origen in ('migracion','backoffice')),
  -- vigente exige aprobación: por una persona (backoffice) o por migración versionada
  constraint perfiles_vigente_aprobado check (
    estado <> 'vigente' or (aprobado_en is not null and
      (aprobado_por is not null or aprobacion_origen = 'migracion'))),
  constraint perfiles_notas check (notas is null or length(notas) <= 2000),
  -- agregacion_multiimagen.v1
  constraint perfiles_regla_esquema check (
    extensions.json_matches_schema(
      '{"type":"object","additionalProperties":false,
        "required":["version","metodo","divergencia_max_puntos","confianza_minima_veto"],
        "properties":{
          "version":{"type":"integer","const":1},
          "metodo":{"type":"string","enum":["minimo_con_consenso"]},
          "divergencia_max_puntos":{"type":"number","minimum":0,"maximum":100},
          "confianza_minima_veto":{"type":"number","minimum":0,"maximum":1}}}'::json,
      regla_agregacion::json)),
  -- solo UN perfil vigente en cada instante (operadores de rango nativos de gist)
  constraint perfiles_un_vigente exclude using gist (vigencia with &&) where (estado = 'vigente')
);

create index if not exists perfiles_vigente_idx
  on antifraude.perfiles_ejecucion (estado) where estado = 'vigente';

comment on table antifraude.perfiles_ejecucion is
  'QTPillo: una fila = la combinación aprobada y atómica de todo lo que necesita una corrida '
  'del motor (pipeline, pesos, umbrales, bandas, calibración, modelos por etapa y regla de '
  'agregación). Cambiar un peso, un umbral, un modelo o la regla = fila nueva de '
  'configuraciones (o perfil_modelos) + perfil nuevo + flip de vigencia. NUNCA se edita un '
  'perfil que ya corrió: cada score referencia el perfil con el que se calculó, y esa '
  'referencia solo vale si el perfil es inmutable.';
comment on column antifraude.perfiles_ejecucion.calibracion_id is
  'NULL = pesos y umbrales heurísticos, sin evidencia empírica. Un score emitido con un '
  'perfil sin calibración NO puede declarar probabilidad_fraude: score y probabilidad no '
  'son lo mismo hasta que una calibración los relaciona.';
comment on column antifraude.perfiles_ejecucion.vigencia is
  'Intervalo [desde, hasta) en el que el perfil es el vigente. La exclusión gist garantiza '
  'que dos perfiles vigentes nunca se solapen; al retirar un perfil el trigger cierra el '
  'límite superior.';
comment on column antifraude.perfiles_ejecucion.aprobacion_origen is
  'migracion = aprobado por una migración de datos versionada (sin persona detrás, pero '
  'con revisión de código); backoffice = aprobado por una persona (aprobado_por).';

-- Coherencia del perfil: claves de configuración, calibración, transiciones e inmutabilidad.
create or replace function antifraude.perfiles_ejecucion_coherente()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clave        text;
  v_cal_umbrales uuid;
  v_esperada     text;
  v_columna      text;
  v_id           uuid;
begin
  -- 1) Cada configuracion_*_id apunta a una fila de configuraciones con la clave esperada.
  for v_columna, v_esperada, v_id in
    select * from (values
      ('configuracion_pipeline_id', 'pipeline',         new.configuracion_pipeline_id),
      ('configuracion_pesos_id',    'pesos_senales',    new.configuracion_pesos_id),
      ('configuracion_umbrales_id', 'umbrales_senales', new.configuracion_umbrales_id),
      ('configuracion_bandas_id',   'umbrales_score',   new.configuracion_bandas_id)
    ) as t(columna, esperada, id)
  loop
    select c.clave into v_clave from public.configuraciones c where c.id = v_id;
    if v_clave is distinct from v_esperada then
      raise exception 'perfil_configuracion_incoherente: % debe apuntar a una configuracion '
                      'con clave % (apunta a %)', v_columna, v_esperada, coalesce(v_clave, 'ninguna');
    end if;
  end loop;

  -- 2) La calibración, si la hay, tiene que haber producido estos mismos umbrales.
  if new.calibracion_id is not null then
    select cal.configuracion_umbrales_id into v_cal_umbrales
      from antifraude.calibraciones cal where cal.id = new.calibracion_id;
    if v_cal_umbrales is not null and v_cal_umbrales <> new.configuracion_umbrales_id then
      raise exception 'perfil_calibracion_incoherente: la calibracion % produjo la configuracion '
                      'de umbrales %, no %', new.calibracion_id, v_cal_umbrales,
                      new.configuracion_umbrales_id;
    end if;
  end if;

  if tg_op = 'UPDATE' then
    -- 3) Transiciones: borrador -> vigente | retirado; vigente -> retirado; retirado es terminal.
    if new.estado <> old.estado then
      if not ((old.estado = 'borrador' and new.estado in ('vigente','retirado'))
           or (old.estado = 'vigente'  and new.estado = 'retirado')) then
        raise exception 'perfil_transicion_no_permitida: % -> %', old.estado, new.estado;
      end if;

      -- Al entrar en vigencia, la vigencia arranca AHORA (no cuando se creó el borrador):
      -- si no, se solaparía con el perfil que se retira en la misma transacción. La
      -- aprobación la estampa la base con la sesión que aprueba.
      if new.estado = 'vigente' then
        if new.vigencia is not distinct from old.vigencia then
          new.vigencia := tstzrange(now(), null, '[)');
        end if;
        new.aprobado_en       := coalesce(new.aprobado_en, now());
        new.aprobado_por      := coalesce(new.aprobado_por, (select auth.uid()));
        new.aprobacion_origen := coalesce(new.aprobacion_origen,
          case when new.aprobado_por is null then 'migracion' else 'backoffice' end);
      end if;
    end if;

    -- 4) Un perfil vigente es inmutable salvo estado, vigencia, notas y actualizado_en.
    if old.estado = 'vigente' then
      if new.id                        is distinct from old.id
      or new.clave                     is distinct from old.clave
      or new.configuracion_pipeline_id is distinct from old.configuracion_pipeline_id
      or new.configuracion_pesos_id    is distinct from old.configuracion_pesos_id
      or new.configuracion_umbrales_id is distinct from old.configuracion_umbrales_id
      or new.configuracion_bandas_id   is distinct from old.configuracion_bandas_id
      or new.calibracion_id            is distinct from old.calibracion_id
      or new.regla_agregacion          is distinct from old.regla_agregacion
      or new.aprobado_por              is distinct from old.aprobado_por
      or new.aprobado_en               is distinct from old.aprobado_en
      or new.aprobacion_origen         is distinct from old.aprobacion_origen
      or new.creado_en                 is distinct from old.creado_en then
        raise exception 'perfil_vigente_inmutable: un perfil vigente solo admite cambios en '
                        'estado, vigencia y notas; publicar cambios es crear otro perfil';
      end if;
    end if;
  end if;

  -- Al retirar, se cierra la vigencia si seguía abierta.
  if new.estado = 'retirado' and upper_inf(new.vigencia) then
    new.vigencia := tstzrange(lower(new.vigencia), greatest(lower(new.vigencia), now()), '[)');
  end if;

  -- 5) La hora de modificación la pone la base.
  new.actualizado_en := now();
  return new;
end;
$$;

drop trigger if exists trg_perfiles_ejecucion_coherente on antifraude.perfiles_ejecucion;
create trigger trg_perfiles_ejecucion_coherente
  before insert or update on antifraude.perfiles_ejecucion
  for each row execute function antifraude.perfiles_ejecucion_coherente();

-- -----------------------------------------------------------------------------
-- perfil_modelos — qué versión exacta de modelo usa cada etapa del perfil
-- -----------------------------------------------------------------------------
create table if not exists antifraude.perfil_modelos (
  perfil_id  uuid not null references antifraude.perfiles_ejecucion(id) on delete cascade,
  etapa      public.etapa_analisis not null,
  modelo_id  uuid not null references public.modelos_ia(id),
  primary key (perfil_id, etapa, modelo_id)
);

comment on table antifraude.perfil_modelos is
  'QTPillo: el perfil declara qué modelo (versión exacta de modelos_ia) usa cada etapa que '
  'requiere modelo. Una etapa puede usar más de uno (duplicados: pHash + embedding). '
  'Cambiar de revisión de un modelo = perfil nuevo, porque los umbrales calibrados '
  'pertenecen a una versión de modelo.';

-- Un perfil vigente tiene que declarar modelo para las etapas del piso de señales.
-- Es un CONSTRAINT TRIGGER diferido: se evalúa al confirmar la transacción, para que la
-- migración de datos pueda insertar el perfil ya vigente y sus modelos en el mismo lote
-- (las filas de perfil_modelos necesitan que el perfil exista antes).
create or replace function antifraude.perfiles_ejecucion_modelos()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_estado public.estado_perfil;
  v_faltan text[];
begin
  select p.estado into v_estado from antifraude.perfiles_ejecucion p where p.id = new.id;
  if v_estado is distinct from 'vigente' then
    return null;
  end if;

  select array_agg(e::text order by e::text) into v_faltan
    from unnest(array['ia_generada','recaptura','duplicados','embeddings']::public.etapa_analisis[]) as e
   where not exists (select 1 from antifraude.perfil_modelos pm
                      where pm.perfil_id = new.id and pm.etapa = e);

  if v_faltan is not null then
    raise exception 'perfil_sin_modelos: el perfil % es vigente sin modelo declarado para %',
      new.clave, array_to_string(v_faltan, ', ');
  end if;
  return null;
end;
$$;

drop trigger if exists trg_perfiles_ejecucion_modelos on antifraude.perfiles_ejecucion;
create constraint trigger trg_perfiles_ejecucion_modelos
  after insert or update of estado on antifraude.perfiles_ejecucion
  deferrable initially deferred
  for each row
  when (new.estado = 'vigente')
  execute function antifraude.perfiles_ejecucion_modelos();

-- -----------------------------------------------------------------------------
-- perfil_vigente() — la ÚNICA lectura de configuración que hace el worker
-- -----------------------------------------------------------------------------
-- SECURITY DEFINER para no depender de la RLS de cuatro tablas; el filtro
-- `not app_es_anonimo()` es la guarda: una sesión anónima recibe cero filas, porque
-- cuánto pesa cada señal no es información pública.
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
     and not public.app_es_anonimo()
   limit 1;
$$;

comment on function antifraude.perfil_vigente() is
  'QTPillo: el perfil vigente con sus cuatro JSON de configuración, la regla de agregación '
  'y los modelos por etapa. Es la ÚNICA lectura de configuración del worker: una corrida '
  'nunca mezcla versiones de pesos y umbrales porque las recibe juntas y por id. '
  'config_vigente(text) queda para limites_captura (PWA).';

-- -----------------------------------------------------------------------------
-- v_calibracion_vigente — «¿con qué umbral corre cada señal, y con qué evidencia?»
-- -----------------------------------------------------------------------------
create or replace view antifraude.v_calibracion_vigente
with (security_invoker = true) as
with perfil as (
  select p.clave            as perfil_clave,
         cw.valor -> 'familias' as familias,
         cu.valor -> 'senales'  as senales
    from antifraude.perfiles_ejecucion p
    join public.configuraciones cw on cw.id = p.configuracion_pesos_id
    join public.configuraciones cu on cu.id = p.configuracion_umbrales_id
   where p.estado = 'vigente' and p.vigencia @> now()
   limit 1
),
ultima as (
  select distinct on (cs.clave)
         cs.clave, cs.auc, cs.f1, cs.muestras, cs.id as calibracion_senal_id,
         cal.clave as calibracion_clave, cal.ejecutado_en
    from antifraude.calibracion_senales cs
    join antifraude.calibraciones cal on cal.id = cs.calibracion_id
   order by cs.clave, cal.ejecutado_en desc
)
select
  sc.clave,
  sc.familia,
  sc.politica,
  sc.activa,
  pf.perfil_clave,
  round(
    coalesce((pf.familias -> sc.familia::text ->> 'peso')::numeric, 0)
    * coalesce((pf.familias -> sc.familia::text -> 'senales' ->> sc.clave)::numeric, 0), 6
  )                                                             as peso_nominal,
  sc.normalizacion,
  coalesce(pf.senales -> sc.clave -> 'params', sc.params_default) as params_vigentes,
  (pf.senales -> sc.clave ->> 'umbral')::numeric                  as umbral_vigente,
  (pf.senales -> sc.clave -> 'veto' ->> 'valor')::numeric         as umbral_veto_vigente,
  (pf.senales -> sc.clave -> 'veto' ->> 'tope_score')::numeric    as tope_veto_vigente,
  ul.calibracion_clave,
  ul.ejecutado_en                                                 as calibrada_en,
  ul.auc,
  ul.f1,
  ul.muestras,
  (ul.calibracion_senal_id is null)                               as sin_calibrar
from antifraude.senales_catalogo sc
left join perfil pf on true
left join ultima ul on ul.clave = sc.clave;

comment on view antifraude.v_calibracion_vigente is
  'QTPillo: pesos y umbrales tomados del PERFIL vigente (no de la última versión de cada '
  'clave), para que la vista describa exactamente lo que corre. sin_calibrar hace VISIBLE '
  'la deuda: mientras sea true el informe de métricas no puede afirmar nada sobre los '
  'umbrales. Mismo patrón que verificado=false en los catálogos normativos.';

-- -----------------------------------------------------------------------------
-- Privilegios de las funciones de este lote
-- -----------------------------------------------------------------------------
revoke execute on function antifraude.perfil_vigente() from public;
grant  execute on function antifraude.perfil_vigente() to qtpillo_worker, authenticated;
