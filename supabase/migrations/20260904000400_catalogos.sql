-- =============================================================================
-- QTPillo · lote 02 · catálogos normativos y de operación
-- Fuente: docs/arquitectura/modelo-datos.md §3.1.2, §3.2.1 a §3.2.10 · §15.7 (v3)
-- Depende de: 20260904000150_enums.sql, 20260904000200_roles_y_helpers.sql, postgis
-- Idempotente: sí
-- =============================================================================
-- Nota v3: los triggers que validan configuraciones('pesos_senales') NO se crean
-- aquí sino en el lote 04b, porque necesitan la tabla senales_catalogo. Aquí solo
-- vive la inmutabilidad de configuraciones, que no depende de nada externo.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 3.1.2  avisos_legales  (L04 · C02-E1/E2/E3)
-- -----------------------------------------------------------------------------
create table if not exists public.avisos_legales (
  id            uuid primary key default gen_random_uuid(),
  version       text not null unique,
  titulo        text not null,
  contenido_md  text not null,
  -- INC-53: se usa la sobrecarga digest(text, text) y NO digest(convert_to(...), ...),
  -- porque convert_to() es STABLE y PostgreSQL RECHAZA una expresión de generación no
  -- inmutable. digest(text,'sha256') hashea los bytes en la codificación de la base, que
  -- en Supabase es UTF-8: el resultado es idéntico al que calcula la PWA con WebCrypto
  -- sobre el mismo texto en UTF-8, que es lo que exige C02-E1/E2.
  sha256        text generated always as (
                  encode(extensions.digest(contenido_md, 'sha256'), 'hex')
                ) stored,
  vigente_desde timestamptz not null default now(),
  vigente_hasta timestamptz,
  constraint avisos_legales_sha256_hex check (sha256 ~ '^[0-9a-f]{64}$')
);

-- «Un único aviso vigente»: índice único parcial sobre una expresión constante.
create unique index if not exists avisos_legales_vigente_uq
  on public.avisos_legales ((true)) where vigente_hasta is null;

comment on table public.avisos_legales is
  'QTPillo §3.1.2: versiones publicadas del aviso de tratamiento de datos (Ley 1581/2012). '
  'NO se purga nunca: es la prueba documental del consentimiento.';
comment on column public.avisos_legales.sha256 is
  'Huella del contenido calculada por Postgres. La PWA la devuelve en crear_reporte() y '
  'reportes_antes_insert aborta si no coincide con la del aviso vigente (C02-E2).';

-- -----------------------------------------------------------------------------
-- 3.2.1  infracciones  (L03, L14 · C03-E1/E2)
-- -----------------------------------------------------------------------------
create table if not exists public.infracciones (
  codigo           text primary key,
  descripcion      text not null,
  categoria        public.categoria_infraccion not null,
  cuantia_smldv    numeric(6,2) not null,
  articulo_cnt     text not null,
  inmoviliza       boolean not null default false,
  fuente_normativa text not null,
  verificado       boolean not null default false,
  vigente          boolean not null default true,
  creado_en        timestamptz not null default now(),
  constraint infracciones_codigo_formato check (codigo ~ '^[A-H]\.[0-9]{2}$'),
  constraint infracciones_cuantia_pos    check (cuantia_smldv > 0)
);

comment on column public.infracciones.cuantia_smldv is
  'NÚMERO de salarios mínimos diarios (adimensional), NO pesos. El prefijo cuantia_ '
  'lo distingue de parametros_anuales.valor_smldv, que sí son pesos por día (INC-07).';

-- -----------------------------------------------------------------------------
-- 3.2.2  infraccion_literales  (L03, L14 · C03-E2)
-- -----------------------------------------------------------------------------
create table if not exists public.infraccion_literales (
  codigo_infraccion text not null references public.infracciones(codigo),
  literal           text not null,
  descripcion       text not null,
  fuente_normativa  text not null,
  verificado        boolean not null default false,
  creado_en         timestamptz not null default now(),
  primary key (codigo_infraccion, literal),
  constraint infraccion_literales_letra check (literal ~ '^[a-z]$')
);

comment on table public.infraccion_literales is
  'QTPillo §3.2.2: destino de la FK COMPUESTA desde clasificaciones, decisiones y '
  'dataset_muestras. Un par imposible como (C.02, z) falla por FK (C03-E2).';

-- -----------------------------------------------------------------------------
-- 3.2.3  parametros_anuales  (L03, L14 · C03-E1)
-- -----------------------------------------------------------------------------
create table if not exists public.parametros_anuales (
  anio          smallint primary key,
  smmlv         numeric(12,2) not null,
  valor_smldv   numeric(12,2) generated always as (round(smmlv / 30, 2)) stored,
  decreto       text not null,
  fuente_url    text,
  vigente_desde date not null,
  creado_en     timestamptz not null default now(),
  constraint parametros_anuales_anio_rango check (anio between 2020 and 2100)
);

comment on column public.parametros_anuales.valor_smldv is
  'Salario mínimo DIARIO en PESOS. Columna generada: nadie puede introducir un diario '
  'incoherente con el mensual. C03-E1 verifica 58363.50 para 2026.';

-- -----------------------------------------------------------------------------
-- 3.2.4  valores_comparendo  (L03, L14 · C03-E1)
-- -----------------------------------------------------------------------------
create table if not exists public.valores_comparendo (
  id                        uuid primary key default gen_random_uuid(),
  codigo_infraccion         text not null references public.infracciones(codigo),
  anio                      smallint not null references public.parametros_anuales(anio),
  valor_teorico             numeric(12,2) not null,
  valor_medios_electronicos numeric(12,2),
  valor_descuento_50        numeric(12,2),
  valor_descuento_25        numeric(12,2),
  fuente_normativa          text not null,
  verificado                boolean not null default false,
  creado_en                 timestamptz not null default now(),
  constraint valores_comparendo_uq unique (codigo_infraccion, anio)
);

-- Trigger: si valor_teorico llega null, se calcula desde la norma.
create or replace function public.valores_comparendo_teorico()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cuantia numeric(6,2);
  v_smldv   numeric(12,2);
begin
  if new.valor_teorico is null then
    select i.cuantia_smldv into v_cuantia
      from public.infracciones i where i.codigo = new.codigo_infraccion;
    select p.valor_smldv into v_smldv
      from public.parametros_anuales p where p.anio = new.anio;
    if v_cuantia is null or v_smldv is null then
      raise exception 'valor_teorico_indeterminable: falta infraccion % o parametros del anio %',
        new.codigo_infraccion, new.anio;
    end if;
    new.valor_teorico := round(v_cuantia * v_smldv, 2);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_valores_comparendo_teorico on public.valores_comparendo;
create trigger trg_valores_comparendo_teorico
  before insert on public.valores_comparendo
  for each row execute function public.valores_comparendo_teorico();

-- -----------------------------------------------------------------------------
-- 3.2.5  ciudades  (L13, L14 · C04-E1)
-- -----------------------------------------------------------------------------
create table if not exists public.ciudades (
  codigo_dane       text primary key,
  nombre            text not null,
  departamento      text not null,
  timezone          text not null default 'America/Bogota',
  centro            extensions.geography(Point, 4326) not null,
  limite            extensions.geometry(MultiPolygon, 4326),
  limite_aproximado boolean not null default true,
  activa            boolean not null default false,
  creado_en         timestamptz not null default now(),
  constraint ciudades_dane_formato check (codigo_dane ~ '^[0-9]{5}$')
);

-- Índice espacial: el geofence corre en CADA inserción de reporte.
create index if not exists ciudades_limite_gix on public.ciudades using gist (limite);

create or replace function public.ciudades_timezone_valida()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = new.timezone) then
    raise exception 'timezone_invalida: % no existe en pg_timezone_names', new.timezone;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_ciudades_timezone on public.ciudades;
create trigger trg_ciudades_timezone
  before insert or update of timezone on public.ciudades
  for each row execute function public.ciudades_timezone_valida();

-- -----------------------------------------------------------------------------
-- 3.2.6  reglas_pico_placa  (L03, L14 · C04-E2)
-- -----------------------------------------------------------------------------
create table if not exists public.reglas_pico_placa (
  id                      uuid primary key default gen_random_uuid(),
  ciudad_id               text not null references public.ciudades(codigo_dane),
  tipo_vehiculo           public.tipo_vehiculo not null,
  vigente_desde           date not null,
  vigente_hasta           date,
  dia_semana              smallint not null,
  posicion_digito         public.posicion_digito not null,
  digitos                 smallint[] not null,
  hora_inicio             time not null,
  hora_fin                time not null,
  aplica_dias_no_habiles  boolean not null default false,
  exenciones              text[] not null default '{}',
  fuente_normativa        text not null,
  verificado              boolean not null default false,
  creado_en               timestamptz not null default now(),
  constraint reglas_pp_dia      check (dia_semana between 1 and 7),
  constraint reglas_pp_horas    check (hora_fin > hora_inicio),
  constraint reglas_pp_vigencia check (vigente_hasta is null or vigente_hasta > vigente_desde),
  constraint reglas_pp_digitos  check (digitos <@ '{0,1,2,3,4,5,6,7,8,9}'::smallint[]),
  constraint reglas_pp_digitos_no_vacio check (cardinality(digitos) > 0 or not verificado),
  constraint reglas_pp_uq unique (ciudad_id, tipo_vehiculo, dia_semana, vigente_desde)
);

create index if not exists reglas_pp_vigencia_idx
  on public.reglas_pico_placa (ciudad_id, vigente_desde, vigente_hasta);

comment on column public.reglas_pico_placa.posicion_digito is
  'En Medellín los carros se restringen por el ÚLTIMO dígito y las motos por el PRIMERO. '
  'Esa diferencia de criterio es la razón de que la columna exista.';

-- -----------------------------------------------------------------------------
-- 3.2.7  dias_no_habiles  (L03, L14 · C04-E3)
-- -----------------------------------------------------------------------------
create table if not exists public.dias_no_habiles (
  id               uuid primary key default gen_random_uuid(),
  fecha            date not null,
  ciudad_id        text references public.ciudades(codigo_dane),
  descripcion      text not null,
  fuente_normativa text not null,
  verificado       boolean not null default false,
  creado_en        timestamptz not null default now(),
  constraint dias_no_habiles_uq unique nulls not distinct (fecha, ciudad_id)
);

comment on constraint dias_no_habiles_uq on public.dias_no_habiles is
  'NULLS NOT DISTINCT: sin él, dos festivos nacionales (ciudad_id null) con la misma fecha '
  'pasarían el UNIQUE, porque en Postgres dos nulls son distintos por defecto (C04-E3).';

-- -----------------------------------------------------------------------------
-- 3.2.8  modelos_ia  (L16, L23 · C05-E3)
-- -----------------------------------------------------------------------------
create table if not exists public.modelos_ia (
  id                  uuid primary key default gen_random_uuid(),
  clave               text not null unique,
  nombre              text not null,
  proveedor           text not null,
  tipo                public.tipo_modelo not null,
  version             text not null,
  prompt_version      text,
  dimension_embedding smallint,
  licencia            text not null,
  parametros          jsonb not null default '{}'::jsonb,
  activo              boolean not null default true,
  creado_en           timestamptz not null default now(),
  -- El veto a AGPL-3.0 del reto, convertido en aserto ejecutable (C05-E3).
  constraint modelos_ia_licencia_no_agpl check (licencia <> 'AGPL-3.0'),
  -- Un VLM sin prompt_version produce salidas irreproducibles.
  constraint modelos_ia_prompt_vlm check (tipo <> 'vlm' or prompt_version is not null),
  -- Un embedding sin dimensión no se puede cotejar contra vector(768).
  constraint modelos_ia_dim_embedding check (tipo <> 'embedding' or dimension_embedding is not null),
  constraint modelos_ia_terna_uq unique nulls not distinct (nombre, version, prompt_version)
);

comment on table public.modelos_ia is
  'QTPillo §3.2.8: registro único de toda pieza que produce un resultado automático, '
  'incluido el motor determinístico de reglas. Un modelo retirado se marca activo=false, '
  'JAMÁS se borra: siete tablas de resultados lo referencian por FK (L16).';

-- -----------------------------------------------------------------------------
-- 3.2.9  configuraciones  (L11, L12, L16 · C05-E1/E2, C01-E3)
-- -----------------------------------------------------------------------------
create table if not exists public.configuraciones (
  id            uuid primary key default gen_random_uuid(),
  clave         text not null,
  version       integer not null,
  valor         jsonb not null,
  descripcion   text,
  vigente_desde timestamptz not null default now(),
  vigente_hasta timestamptz,
  creado_por    uuid references auth.users(id),
  -- v3 (§15.7): se añade 'umbrales_senales' a las cuatro claves de la v2.
  constraint configuraciones_clave_dominio check (
    clave in ('umbrales_score','pesos_senales','umbrales_senales','limites_captura','pipeline')
  ),
  constraint configuraciones_clave_version_uq unique (clave, version)
);

-- «Una sola versión vigente por clave», que es lo que hace determinista a config_vigente().
create unique index if not exists configuraciones_vigente_uq
  on public.configuraciones (clave) where vigente_hasta is null;

-- Inmutabilidad: vigente_hasta es la ÚNICA columna actualizable (C05-E2).
create or replace function public.configuraciones_inmutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.id            is distinct from old.id
  or new.clave         is distinct from old.clave
  or new.version       is distinct from old.version
  or new.valor         is distinct from old.valor
  or new.descripcion   is distinct from old.descripcion
  or new.vigente_desde is distinct from old.vigente_desde
  or new.creado_por    is distinct from old.creado_por then
    raise exception 'configuraciones_inmutable: solo vigente_hasta es actualizable; '
                    'publicar una version nueva es un INSERT';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_configuraciones_inmutable on public.configuraciones;
create trigger trg_configuraciones_inmutable
  before update on public.configuraciones
  for each row execute function public.configuraciones_inmutable();

-- Inmutabilidad del aviso legal, con la misma regla.
create or replace function public.avisos_legales_inmutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.id           is distinct from old.id
  or new.version      is distinct from old.version
  or new.titulo       is distinct from old.titulo
  or new.contenido_md is distinct from old.contenido_md
  or new.vigente_desde is distinct from old.vigente_desde then
    raise exception 'avisos_legales_inmutable: solo vigente_hasta es actualizable';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_avisos_legales_inmutable on public.avisos_legales;
create trigger trg_avisos_legales_inmutable
  before update on public.avisos_legales
  for each row execute function public.avisos_legales_inmutable();

-- Única puerta de lectura de configuración para el worker.
create or replace function public.config_vigente(p_clave text)
returns public.configuraciones
language sql
stable
security definer
set search_path = ''
as $$
  select c.* from public.configuraciones c
   where c.clave = p_clave and c.vigente_hasta is null
   limit 1;
$$;

revoke execute on function public.config_vigente(text) from public;
grant  execute on function public.config_vigente(text) to qtpillo_worker;

comment on function public.config_vigente(text) is
  'QTPillo: fila vigente de configuraciones para una clave. NO se concede a authenticated: '
  'los pesos y umbrales son información sensible frente al fraude (L23, C01-E3).';

-- -----------------------------------------------------------------------------
-- 3.2.10  politicas_retencion  (L05, L06, L07 · C13-E1/E2)
-- -----------------------------------------------------------------------------
create table if not exists public.politicas_retencion (
  id             uuid primary key default gen_random_uuid(),
  clave          text not null unique,
  tipo_dato      text not null,
  dias           integer not null,
  desde_evento   text not null,
  accion         public.accion_retencion not null,
  base_legal     text not null,
  activa         boolean not null default true,
  creado_en      timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  constraint politicas_retencion_dias check (dias > 0),
  constraint politicas_retencion_ancla check (
    desde_evento in ('decision_final','ultimo_reporte_cerrado','creado','estado_cambiado')
  )
);

drop trigger if exists trg_politicas_retencion_actualizado on public.politicas_retencion;
create trigger trg_politicas_retencion_actualizado
  before update on public.politicas_retencion
  for each row execute function public.set_actualizado_en();

comment on column public.politicas_retencion.desde_evento is
  'Ancla temporal. Sin ella, «90 días» es ambiguo: ¿desde la captura, desde la decisión o '
  'desde hoy? La diferencia son meses de conservación indebida o borrado prematuro.';
