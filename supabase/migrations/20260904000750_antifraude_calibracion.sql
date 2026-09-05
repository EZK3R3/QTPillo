-- =============================================================================
-- QTPillo · lote 04b · catálogo de señales y calibración del ensemble (v3)
-- Fuente: docs/arquitectura/modelo-datos.md §15 · docs/arquitectura/sistema-antifraude.md
-- Depende de: 20260904000700_analisis.sql, catálogos (modelos_ia, configuraciones)
-- Idempotente: sí
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 15.2  senales_catalogo — la DEFINICIÓN de cada señal del ensemble
-- -----------------------------------------------------------------------------
create table if not exists public.senales_catalogo (
  clave                 text primary key,
  familia               public.familia_senal not null,
  etapa                 public.etapa_analisis not null,
  ambito                text not null,
  tipo_valor            text not null,
  unidad                text,
  direccion             text not null,
  normalizacion         text not null,
  params_default        jsonb not null default '{}'::jsonb,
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

create index if not exists senales_catalogo_familia_idx on public.senales_catalogo (familia);
create index if not exists senales_catalogo_activa_idx   on public.senales_catalogo (clave)
  where activa;

comment on table public.senales_catalogo is
  'QTPillo §15.2: la definición de cada señal del ensemble. En la v2 las señales vivían '
  'repartidas entre una expresión regular en un CHECK, las claves de un JSON de pesos y '
  'prosa de documento; no se le podía preguntar a la base qué señales existen. Una señal '
  'retirada se marca activa=false y JAMÁS se borra: senales_antifraude la referencia por FK.';
comment on column public.senales_catalogo.explicacion_plantilla is
  'Plantilla con {valor} y opcionalmente {umbral}/{detalle}. Centralizar aquí la redacción '
  'de las explicaciones permite corregir el lenguaje del score card SIN desplegar el worker.';

-- Coherencias internas del catálogo.
create or replace function public.senales_catalogo_coherente()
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

drop trigger if exists trg_senales_catalogo_coherente on public.senales_catalogo;
create trigger trg_senales_catalogo_coherente
  before insert or update on public.senales_catalogo
  for each row execute function public.senales_catalogo_coherente();

drop trigger if exists trg_senales_catalogo_actualizado on public.senales_catalogo;
create trigger trg_senales_catalogo_actualizado
  before update on public.senales_catalogo
  for each row execute function public.set_actualizado_en();

-- -----------------------------------------------------------------------------
-- La clave de una señal registrada tiene que EXISTIR, no solo tener buena forma
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'senales_antifraude_clave_fk') then
    alter table public.senales_antifraude
      add constraint senales_antifraude_clave_fk
      foreign key (clave) references public.senales_catalogo(clave);
  end if;
end
$$;

-- Coherencia de cada señal registrada contra su definición.
create or replace function public.senales_antifraude_coherente()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.senales_catalogo%rowtype;
  v_tipo public.tipo_evidencia;
begin
  select * into c from public.senales_catalogo sc where sc.clave = new.clave;
  if not found then
    raise exception 'senal_desconocida: % no esta en senales_catalogo', new.clave;
  end if;

  if new.familia <> c.familia then
    raise exception 'senal_familia_incoherente: % es de la familia % en el catalogo, no %',
      new.clave, c.familia, new.familia;
  end if;

  -- L16: el modelo es obligatorio donde el catálogo lo declara.
  if c.requiere_modelo and new.modelo_id is null then
    raise exception 'senal_sin_modelo: % exige modelo_id (L16)', new.clave;
  end if;

  -- Ámbito: reporte -> evidencia_id null; evidencia -> evidencia_id no nulo.
  if c.ambito = 'reporte' and new.evidencia_id is not null then
    raise exception 'senal_ambito_incoherente: % es de ambito reporte y no lleva evidencia_id', new.clave;
  end if;
  if c.ambito = 'evidencia' and new.evidencia_id is null then
    raise exception 'senal_ambito_incoherente: % es de ambito evidencia y exige evidencia_id', new.clave;
  end if;

  -- Tipo de valor: se usa valor O valor_bool, nunca ambos ni ninguno.
  if c.tipo_valor = 'continuo' and new.valor is null then
    raise exception 'senal_valor_ausente: % es continua y exige valor', new.clave;
  end if;
  if c.tipo_valor = 'booleano' and new.valor_bool is null then
    raise exception 'senal_valor_ausente: % es booleana y exige valor_bool', new.clave;
  end if;
  if new.valor is not null and new.valor_bool is not null then
    raise exception 'senal_valor_ambiguo: % no puede traer valor y valor_bool a la vez', new.clave;
  end if;

  -- El artefacto de salida, si existe, tiene que ser un mapa forense.
  if new.evidencia_salida_id is not null then
    select e.tipo into v_tipo from public.evidencias e where e.id = new.evidencia_salida_id;
    if v_tipo is distinct from 'mapa_forense' then
      raise exception 'senal_salida_invalida: evidencia_salida_id debe apuntar a un mapa_forense';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_senales_antifraude_coherente on public.senales_antifraude;
create trigger trg_senales_antifraude_coherente
  before insert on public.senales_antifraude
  for each row execute function public.senales_antifraude_coherente();

-- -----------------------------------------------------------------------------
-- 15.7  Los dos triggers que custodian configuraciones('pesos_senales')
-- -----------------------------------------------------------------------------
-- 1) Estructura y sumas, en numeric (nunca en coma flotante).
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
    raise exception 'pesos_estructura: pesos_senales v2 exige la clave "familias" (§15.7)';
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

-- 2) Toda clave del JSON tiene que existir, estar activa y tener la familia correcta.
create or replace function public.configuraciones_pesos_catalogo()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  fam  record;
  sen  record;
  c    public.senales_catalogo%rowtype;
begin
  if new.clave <> 'pesos_senales' then
    return new;
  end if;

  for fam in select key, value from jsonb_each(new.valor -> 'familias') loop
    for sen in select key from jsonb_each_text(fam.value -> 'senales') loop
      select * into c from public.senales_catalogo sc where sc.clave = sen.key;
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
    end loop;
  end loop;

  return new;
end;
$$;

drop trigger if exists trg_configuraciones_pesos_suman on public.configuraciones;
create trigger trg_configuraciones_pesos_suman
  before insert or update on public.configuraciones
  for each row execute function public.configuraciones_pesos_suman();

drop trigger if exists trg_configuraciones_pesos_catalogo on public.configuraciones;
create trigger trg_configuraciones_pesos_catalogo
  before insert or update on public.configuraciones
  for each row execute function public.configuraciones_pesos_catalogo();

-- -----------------------------------------------------------------------------
-- 15.3  calibraciones — la corrida, con el hash del dataset
-- -----------------------------------------------------------------------------
create table if not exists public.calibraciones (
  id                        uuid primary key default gen_random_uuid(),
  clave                     text not null unique,
  dataset_hash              text not null,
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
  constraint calibraciones_muestras      check (muestras_total > 0),
  constraint calibraciones_metodo        check (metodo in ('roc_youden','pr_f1_max',
                                                           'fpr_objetivo','manual')),
  constraint calibraciones_validacion    check (validacion in ('grouped_kfold','holdout','ninguna')),
  constraint calibraciones_notas         check (notas is null or length(notas) <= 2000)
);

create index if not exists calibraciones_ejecutado_idx on public.calibraciones (ejecutado_en desc);
create index if not exists calibraciones_dataset_idx   on public.calibraciones (dataset_hash);

comment on column public.calibraciones.dataset_hash is
  'SHA-256 de la lista ORDENADA de los sha256 de las muestras incluidas. Es lo que convierte '
  '«el detector acierta 92 %» en una afirmación reproducible: si mañana se añaden 20 muestras '
  'el hash cambia y queda a la vista que las métricas antiguas se midieron sobre otro universo.';
comment on column public.calibraciones.validacion is
  'grouped_kfold agrupa por escena de origen. SIN agrupar, una foto y su versión recortada '
  'caen en pliegues distintos e inflan artificialmente el resultado.';

-- -----------------------------------------------------------------------------
-- 15.4  calibracion_senales — el resultado por señal
-- -----------------------------------------------------------------------------
create table if not exists public.calibracion_senales (
  id             uuid primary key default gen_random_uuid(),
  calibracion_id uuid not null references public.calibraciones(id) on delete cascade,
  clave          text not null references public.senales_catalogo(clave),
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
  on public.calibracion_senales (clave, creado_en desc);

comment on column public.calibracion_senales.auc is
  'AUC medida EN ESTE dataset, no la publicada por el autor del modelo. La diferencia entre '
  '0,9997 publicada y 0,91 medida es exactamente la información que el informe debe dar.';
comment on column public.calibracion_senales.umbral_veto is
  'Valor con CERO falsos positivos en el dataset, o el percentil 99 de las auténticas si nunca '
  'llega a cero. Un veto que produzca falsos positivos es peor que no tener veto: descartaría '
  'evidencia legítima sin revisión humana.';
comment on column public.calibracion_senales.modelo_id is
  'Un umbral calibrado pertenece a una VERSIÓN DE MODELO, no a una señal: cambiar de revisión '
  'de Hugging Face invalida el umbral aunque la señal se llame igual.';

-- -----------------------------------------------------------------------------
-- 15.8  v_calibracion_vigente — «¿con qué umbral corre cada señal, y con qué evidencia?»
-- -----------------------------------------------------------------------------
create or replace view public.v_calibracion_vigente
with (security_invoker = true) as
with pesos as (
  select c.valor -> 'familias' as familias
    from public.configuraciones c
   where c.clave = 'pesos_senales' and c.vigente_hasta is null
   limit 1
),
umbrales as (
  select c.valor -> 'senales' as senales
    from public.configuraciones c
   where c.clave = 'umbrales_senales' and c.vigente_hasta is null
   limit 1
),
ultima as (
  select distinct on (cs.clave)
         cs.clave, cs.auc, cs.f1, cs.muestras, cs.id as calibracion_senal_id,
         cal.clave as calibracion_clave, cal.ejecutado_en
    from public.calibracion_senales cs
    join public.calibraciones cal on cal.id = cs.calibracion_id
   order by cs.clave, cal.ejecutado_en desc
)
select
  sc.clave,
  sc.familia,
  sc.activa,
  round(
    coalesce((p.familias -> sc.familia::text ->> 'peso')::numeric, 0)
    * coalesce((p.familias -> sc.familia::text -> 'senales' ->> sc.clave)::numeric, 0), 6
  )                                                            as peso_nominal,
  sc.normalizacion,
  coalesce(u.senales -> sc.clave -> 'params', sc.params_default) as params_vigentes,
  (u.senales -> sc.clave ->> 'umbral')::numeric                  as umbral_vigente,
  (u.senales -> sc.clave -> 'veto' ->> 'valor')::numeric         as umbral_veto_vigente,
  ul.calibracion_clave,
  ul.ejecutado_en                                                as calibrada_en,
  ul.auc,
  ul.f1,
  ul.muestras,
  (ul.calibracion_senal_id is null)                              as sin_calibrar
from public.senales_catalogo sc
left join pesos    p on true
left join umbrales u on true
left join ultima  ul on ul.clave = sc.clave;

comment on view public.v_calibracion_vigente is
  'QTPillo §15.8. sin_calibrar hace VISIBLE la deuda: al arrancar el piloto las 17 señales '
  'están en true y el informe de métricas no puede afirmar nada sobre los umbrales hasta que '
  'dejen de estarlo. Mismo patrón que verificado=false en los catálogos normativos.';
