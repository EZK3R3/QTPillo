-- =============================================================================
-- QTPillo · lote 39 · evaluaciones de métricas con procedencia y origen explícito
-- Fuente: docs/arquitectura/decisiones.md (DA-09, DA-10, DA-12) ·
--         packages/contracts/schemas/evaluacion_corrida.v1.json ·
--         docs/arquitectura/modelo-datos.md (métricas del reto)
-- Depende de: 02 (origen_dato), 03 (abortar_mutacion), 07 (perfiles_ejecucion),
--             10 (auditoria_log), 12 (vistas de métricas), 14 (grants de vistas),
--             33 (dataset_versiones), 36 (app_es_administrador)
-- Idempotente: sí (create table if not exists, add constraint solo si falta,
--              create or replace, drop policy if exists + create policy)
-- =============================================================================
-- Qué garantiza:
--   1. Cada cifra de métricas cita con qué se calculó: perfil, versión de prompt, versión,
--      hash, partición y semilla del dataset, herramienta, commit, origen de los datos y el
--      payload completo con su SHA-256 único.
--   2. evaluacion_resultados es genérica (familia, métrica, dimensión, valor, n): una
--      métrica o dimensión nueva no exige migración.
--   3. Una sola vía de escritura, registrar_evaluacion_corrida(jsonb), idempotente por
--      SHA-256, que recalcula la coherencia aritmética. La llaman qtpillo_worker,
--      qtpillo_simulador (solo corridas simuladas) y la persona administradora; nunca
--      service_role.
--   4. Las corridas son append-only con retiro motivado, solo de administración.
--   5. Toda lectura de evaluaciones recibe el origen y la partición: no hay agregado que
--      mezcle real con simulado. Las vistas en vivo de clasificación, OCR y guardrails
--      cuentan solo corridas reales.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. evaluaciones_corridas
-- -----------------------------------------------------------------------------
create table if not exists public.evaluaciones_corridas (
  id                  uuid primary key default gen_random_uuid(),
  ejecutada_en        timestamptz not null,
  perfil_ejecucion_id uuid not null references antifraude.perfiles_ejecucion(id),
  prompt_version      text,
  dataset_version_id  uuid references public.dataset_versiones(id),
  dataset_version     text not null,
  dataset_hash        text not null,
  particion           text not null,
  semilla             integer,
  origen_dato         public.origen_dato not null,
  herramienta         text not null,
  herramienta_version text not null,
  commit_sha          text,
  mvp                 boolean not null,
  estado              text not null,
  payload             jsonb not null,
  payload_sha256      text not null,
  registrada_via      text not null,
  registrada_por      uuid references auth.users(id),
  creado_en           timestamptz not null default now(),
  retirada_en         timestamptz,
  retirada_por        uuid references auth.users(id),
  motivo_retiro       text,
  constraint evaluaciones_corridas_prompt check (
    prompt_version is null or length(prompt_version) between 1 and 60),
  constraint evaluaciones_corridas_dataset_version check (
    dataset_version ~ '^ds-[0-9]{4}-[0-9]{2}-v[0-9]+$'),
  constraint evaluaciones_corridas_dataset_hash check (dataset_hash ~ '^[0-9a-f]{64}$'),
  constraint evaluaciones_corridas_particion check (
    particion in ('train', 'valid', 'test', 'completo')),
  constraint evaluaciones_corridas_herramienta check (herramienta ~ '^[a-z][a-z0-9_-]{2,79}$'),
  constraint evaluaciones_corridas_herramienta_version check (
    length(herramienta_version) between 1 and 40),
  constraint evaluaciones_corridas_commit check (
    commit_sha is null or commit_sha ~ '^[0-9a-f]{7,40}$'),
  constraint evaluaciones_corridas_estado check (estado in ('completo', 'incompleto')),
  constraint evaluaciones_corridas_payload_sha check (payload_sha256 ~ '^[0-9a-f]{64}$'),
  constraint evaluaciones_corridas_payload_sha_uq unique (payload_sha256),
  constraint evaluaciones_corridas_via check (
    registrada_via in ('backoffice', 'worker', 'simulador')),
  constraint evaluaciones_corridas_motivo check (
    motivo_retiro is null or length(motivo_retiro) between 1 and 200),
  constraint evaluaciones_corridas_retiro check (
    (retirada_en is null and retirada_por is null and motivo_retiro is null)
    or (retirada_en is not null and motivo_retiro is not null))
);

create index if not exists evaluaciones_corridas_serie_idx
  on public.evaluaciones_corridas (origen_dato, particion, ejecutada_en desc);

comment on table public.evaluaciones_corridas is
  'QTPillo: una fila por corrida de evaluación de métricas, con su procedencia completa y el '
  'payload evaluacion_corrida.v1. Append-only: solo se retira, con motivo. Las métricas '
  'oficiales cuentan únicamente origen_dato = real.';
comment on column public.evaluaciones_corridas.payload_sha256 is
  'SHA-256 del payload jsonb normalizado: registrar la misma corrida dos veces devuelve la '
  'misma fila.';

-- -----------------------------------------------------------------------------
-- 2. evaluacion_resultados
-- -----------------------------------------------------------------------------
create table if not exists public.evaluacion_resultados (
  id              uuid primary key default gen_random_uuid(),
  corrida_id      uuid not null references public.evaluaciones_corridas(id),
  familia         text not null,
  metrica         text not null,
  dimension_tipo  text not null,
  dimension_valor text not null default 'total',
  valor           numeric,
  n               integer not null,
  constraint evaluacion_resultados_familia check (
    familia in ('fraude', 'clasificacion', 'ocr', 'latencia', 'integridad', 'guardrails', 'cobertura')),
  constraint evaluacion_resultados_metrica check (
    (familia = 'fraude'        and metrica in ('precision', 'recall', 'f1'))
    or (familia = 'clasificacion' and metrica = 'accuracy')
    or (familia = 'ocr'           and metrica = 'exactitud')
    or (familia = 'latencia'      and metrica in ('p50_ms', 'p95_ms'))
    or (familia = 'integridad'    and metrica = 'tasa_integridad')
    or (familia = 'guardrails'    and metrica in ('tasa_deteccion', 'tasa_desviacion'))
    or (familia = 'cobertura'     and metrica = 'tasa_real')),
  constraint evaluacion_resultados_dimension check (
    dimension_tipo in ('total', 'categoria', 'codigo', 'etapa')
    and length(dimension_valor) between 1 and 40),
  -- null = no calculable (denominador 0); milisegundos >= 0; el resto es una tasa en [0, 1].
  constraint evaluacion_resultados_valor check (
    valor is null
    or (metrica in ('p50_ms', 'p95_ms') and valor >= 0)
    or (metrica not in ('p50_ms', 'p95_ms') and valor between 0 and 1)),
  constraint evaluacion_resultados_n check (n >= 0),
  constraint evaluacion_resultados_uq unique (corrida_id, familia, metrica, dimension_tipo, dimension_valor)
);

comment on table public.evaluacion_resultados is
  'QTPillo: una fila por métrica y dimensión de una corrida de evaluación. n es el tamaño de '
  'la muestra de la que sale el valor. Append-only.';

-- -----------------------------------------------------------------------------
-- 3. Inmutabilidad
-- -----------------------------------------------------------------------------
-- Una corrida solo admite fijar una vez retirada_en, retirada_por y motivo_retiro.
create or replace function public.evaluaciones_corridas_inmutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'mutacion_prohibida: una corrida de evaluacion no se borra; se retira con motivo';
  end if;
  if (to_jsonb(new) - array['retirada_en', 'retirada_por', 'motivo_retiro'])
     is distinct from (to_jsonb(old) - array['retirada_en', 'retirada_por', 'motivo_retiro']) then
    raise exception 'evaluacion_inmutable: una corrida registrada solo admite su retiro';
  end if;
  if old.retirada_en is not null
     and (to_jsonb(new) is distinct from to_jsonb(old)) then
    raise exception 'evaluacion_ya_retirada: el retiro de una corrida no cambia';
  end if;
  return new;
end;
$$;

revoke all on function public.evaluaciones_corridas_inmutable() from public, anon, authenticated, service_role;

drop trigger if exists trg_evaluaciones_corridas_inmutable on public.evaluaciones_corridas;
create trigger trg_evaluaciones_corridas_inmutable
  before update or delete on public.evaluaciones_corridas
  for each row execute function public.evaluaciones_corridas_inmutable();

drop trigger if exists trg_evaluacion_resultados_append_only on public.evaluacion_resultados;
create trigger trg_evaluacion_resultados_append_only
  before update or delete on public.evaluacion_resultados
  for each row execute function public.abortar_mutacion();

-- -----------------------------------------------------------------------------
-- 4. RLS y privilegios: lectura de validación, worker y API; sin escritura directa
-- -----------------------------------------------------------------------------
alter table public.evaluaciones_corridas enable row level security;
alter table public.evaluacion_resultados enable row level security;

revoke all on public.evaluaciones_corridas, public.evaluacion_resultados
  from anon, authenticated, qtpillo_worker, qtpillo_api;
grant select on public.evaluaciones_corridas, public.evaluacion_resultados
  to authenticated, qtpillo_worker, qtpillo_api;

do $$
declare
  t text;
begin
  foreach t in array array['evaluaciones_corridas', 'evaluacion_resultados'] loop
    execute format('drop policy if exists %I on public.%I', t || '_select_backoffice', t);
    execute format(
      'create policy %I on public.%I for select to authenticated '
      'using ((select public.app_es_validador()))', t || '_select_backoffice', t);
    execute format('drop policy if exists %I on public.%I', t || '_select_worker', t);
    execute format(
      'create policy %I on public.%I for select to qtpillo_worker using (true)', t || '_select_worker', t);
    execute format('drop policy if exists %I on public.%I', t || '_select_api', t);
    execute format(
      'create policy %I on public.%I for select to qtpillo_api using (true)', t || '_select_api', t);
  end loop;
end
$$;

-- -----------------------------------------------------------------------------
-- 5. Ayudas de validación (sin EXECUTE para clientes)
-- -----------------------------------------------------------------------------
-- Conteo del contrato: entero entre 0 y 100.000.000; null si no lo es.
create or replace function public.evaluacion_conteo(p jsonb)
returns numeric
language sql
immutable
security invoker
set search_path = ''
as $$
  select case
           when jsonb_typeof(p) = 'number'
            and (p #>> '{}')::numeric = trunc((p #>> '{}')::numeric)
            and (p #>> '{}')::numeric between 0 and 100000000
           then (p #>> '{}')::numeric
         end
$$;

-- Una tasa declarada es coherente si es null exactamente cuando el total es 0 y, si no,
-- difiere de parte/total como mucho en 0,0005.
create or replace function public.evaluacion_tasa_coherente(p_parte numeric, p_total numeric, p_declarada jsonb)
returns boolean
language sql
immutable
security invoker
set search_path = ''
as $$
  select case
           when p_total = 0 then jsonb_typeof(p_declarada) is not distinct from 'null'
           else jsonb_typeof(p_declarada) is not distinct from 'number'
                and abs((p_declarada #>> '{}')::numeric - p_parte / p_total) <= 0.0005
         end
$$;

revoke all on function public.evaluacion_conteo(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.evaluacion_tasa_coherente(numeric, numeric, jsonb)
  from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. registrar_evaluacion_corrida — la única vía de escritura
-- -----------------------------------------------------------------------------
-- Errores:
--   42501 evaluacion_no_autorizada        ni worker, ni simulador, ni administración
--   42501 evaluacion_origen_no_permitido  qtpillo_simulador con una corrida no simulada
--   22023 evaluacion_contrato_invalido    estructura mínima, tipos o perfil inexistente
--   22023 evaluacion_incoherente          métricas que no salen de sus conteos
-- El contrato completo lo valida además el CHECK de esquema de payload.
create or replace function public.registrar_evaluacion_corrida(p_corrida jsonb)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rol_conexion text := coalesce(nullif(current_setting('role', true), 'none'), session_user);
  v_via          text;
  v_actor        public.actor_tipo;
  v_por          uuid;
  v_sha          text;
  v_id           uuid;
  v_contrato     text[] := array[]::text[];
  v_errores      text[] := array[]::text[];
  v_res          jsonb;
  v_item         jsonb;
  v_ejecutada    timestamptz;
  v_perfil       uuid;
  v_prompt       text;
  v_ds_version   text;
  v_ds_hash      text;
  v_particion    text;
  v_semilla      integer;
  v_origen       public.origen_dato;
  v_herr         text;
  v_herr_version text;
  v_commit       text;
  v_mvp          boolean;
  v_estado       text;
  v_a            numeric;
  v_b            numeric;
  v_c            numeric;
  v_d            numeric;
  v_filas        jsonb := '[]'::jsonb;
begin
  if v_rol_conexion = 'qtpillo_worker' then
    v_via := 'worker';
    v_actor := 'ia';
  elsif v_rol_conexion = 'qtpillo_simulador' then
    if p_corrida ->> 'origen_dato' is distinct from 'simulado' then
      raise exception using
        errcode = '42501',
        message = 'evaluacion_origen_no_permitido: qtpillo_simulador solo registra corridas simuladas';
    end if;
    v_via := 'simulador';
    v_actor := 'sistema';
  elsif public.app_es_administrador() then
    v_via := 'backoffice';
    v_actor := 'administrador';
    v_por := (select auth.uid());
  else
    raise exception using
      errcode = '42501',
      message = 'evaluacion_no_autorizada: registran corridas el worker, el simulador y la administracion';
  end if;

  if p_corrida is null or jsonb_typeof(p_corrida) <> 'object' then
    raise exception using errcode = '22023',
      message = 'evaluacion_contrato_invalido: la corrida debe ser un objeto evaluacion_corrida.v1';
  end if;

  v_sha := encode(extensions.digest(convert_to(p_corrida::text, 'UTF8'), 'sha256'), 'hex');
  select c.id into v_id from public.evaluaciones_corridas c where c.payload_sha256 = v_sha;
  if v_id is not null then
    return v_id;
  end if;

  begin
    if p_corrida -> 'version' is distinct from '1'::jsonb then
      v_contrato := v_contrato || text 'version debe ser 1';
    end if;
    if not (p_corrida ?& array['version', 'ejecutada_en', 'perfil_ejecucion_id', 'prompt_version',
                               'dataset', 'origen_dato', 'herramienta', 'mvp', 'estado', 'resultados'])
       or jsonb_typeof(p_corrida -> 'dataset') is distinct from 'object'
       or not ((p_corrida -> 'dataset') ?& array['version', 'hash', 'particion', 'semilla'])
       or jsonb_typeof(p_corrida -> 'herramienta') is distinct from 'object'
       or not ((p_corrida -> 'herramienta') ?& array['nombre', 'version', 'commit'])
       or jsonb_typeof(p_corrida -> 'resultados') is distinct from 'object'
       or not ((p_corrida -> 'resultados') ?& array['fraude', 'clasificacion', 'ocr', 'latencias',
                                                   'integridad', 'guardrails', 'cobertura'])
       or jsonb_typeof(p_corrida #> '{resultados,fraude}') is distinct from 'array'
       or jsonb_typeof(p_corrida #> '{resultados,clasificacion}') is distinct from 'array'
       or jsonb_typeof(p_corrida #> '{resultados,latencias}') is distinct from 'array' then
      raise exception using errcode = '22023', message = 'faltan claves requeridas';
    end if;

    v_ejecutada    := (p_corrida ->> 'ejecutada_en')::timestamptz;
    v_perfil       := (p_corrida ->> 'perfil_ejecucion_id')::uuid;
    v_prompt       := p_corrida ->> 'prompt_version';
    v_ds_version   := p_corrida #>> '{dataset,version}';
    v_ds_hash      := p_corrida #>> '{dataset,hash}';
    v_particion    := p_corrida #>> '{dataset,particion}';
    v_semilla      := (p_corrida #>> '{dataset,semilla}')::integer;
    v_origen       := (p_corrida ->> 'origen_dato')::public.origen_dato;
    v_herr         := p_corrida #>> '{herramienta,nombre}';
    v_herr_version := p_corrida #>> '{herramienta,version}';
    v_commit       := p_corrida #>> '{herramienta,commit}';
    v_mvp          := (p_corrida ->> 'mvp')::boolean;
    v_estado       := p_corrida ->> 'estado';

    if v_ejecutada is null or v_perfil is null or v_origen is null or v_mvp is null then
      v_contrato := v_contrato || text 'ejecutada_en, perfil_ejecucion_id, origen_dato y mvp son obligatorios';
    end if;
    if v_prompt is not null and (length(v_prompt) not between 1 and 60 or v_prompt !~ '^[A-Za-z0-9._-]+$') then
      v_contrato := v_contrato || text 'prompt_version invalida';
    end if;
    if v_ds_version is null or v_ds_version !~ '^ds-[0-9]{4}-[0-9]{2}-v[0-9]+$' then
      v_contrato := v_contrato || text 'dataset.version invalida';
    end if;
    if v_ds_hash is null or v_ds_hash !~ '^[0-9a-f]{64}$' then
      v_contrato := v_contrato || text 'dataset.hash invalido';
    end if;
    if v_particion is null or v_particion not in ('train', 'valid', 'test', 'completo') then
      v_contrato := v_contrato || text 'dataset.particion invalida';
    end if;
    if v_herr is null or v_herr !~ '^[a-z][a-z0-9_-]{2,79}$' then
      v_contrato := v_contrato || text 'herramienta.nombre invalido';
    end if;
    if v_herr_version is null or length(v_herr_version) not between 1 and 40 then
      v_contrato := v_contrato || text 'herramienta.version invalida';
    end if;
    if v_commit is not null and v_commit !~ '^[0-9a-f]{7,40}$' then
      v_contrato := v_contrato || text 'herramienta.commit invalido';
    end if;
    if v_estado is null or v_estado not in ('completo', 'incompleto') then
      v_contrato := v_contrato || text 'estado invalido';
    end if;
    if v_perfil is not null
       and not exists (select 1 from antifraude.perfiles_ejecucion p where p.id = v_perfil) then
      v_contrato := v_contrato || text 'perfil_ejecucion_id inexistente';
    end if;

    v_res := p_corrida -> 'resultados';

    -- Categoría, código y etapa no se repiten.
    v_errores := v_errores || array(
      select 'categoria repetida: ' || x from (
        select value ->> 'categoria' as x from jsonb_array_elements(v_res -> 'fraude')) s
       group by x having count(*) > 1 order by x);
    v_errores := v_errores || array(
      select 'codigo repetido: ' || x from (
        select value ->> 'codigo' as x from jsonb_array_elements(v_res -> 'clasificacion')) s
       group by x having count(*) > 1 order by x);
    v_errores := v_errores || array(
      select 'etapa repetida: ' || x from (
        select value ->> 'etapa' as x from jsonb_array_elements(v_res -> 'latencias')) s
       group by x having count(*) > 1 order by x);

    -- fraude: precision = vp/(vp+fp), recall = vp/(vp+fn), f1 = 2vp/(2vp+fp+fn).
    for v_item in select value from jsonb_array_elements(v_res -> 'fraude') loop
      v_a := public.evaluacion_conteo(v_item -> 'vp');
      v_b := public.evaluacion_conteo(v_item -> 'fp');
      v_c := public.evaluacion_conteo(v_item -> 'fn');
      v_d := public.evaluacion_conteo(v_item -> 'vn');
      if v_a is null or v_b is null or v_c is null or v_d is null
         or (v_item ->> 'categoria') not in ('autentica', 'recaptura', 'editada', 'ia_generada', 'duplicada')
         or (v_item ->> 'categoria') is null then
        v_contrato := v_contrato || text 'fraude: categoria o conteos invalidos';
        continue;
      end if;
      if not public.evaluacion_tasa_coherente(v_a, v_a + v_b, v_item -> 'precision') then
        v_errores := v_errores || ('fraude.' || (v_item ->> 'categoria') || '.precision no sale de vp/fp');
      end if;
      if not public.evaluacion_tasa_coherente(v_a, v_a + v_c, v_item -> 'recall') then
        v_errores := v_errores || ('fraude.' || (v_item ->> 'categoria') || '.recall no sale de vp/fn');
      end if;
      if not public.evaluacion_tasa_coherente(2 * v_a, 2 * v_a + v_b + v_c, v_item -> 'f1') then
        v_errores := v_errores || ('fraude.' || (v_item ->> 'categoria') || '.f1 no sale de vp/fp/fn');
      end if;
      v_filas := v_filas || jsonb_build_array(
        jsonb_build_object('familia', 'fraude', 'metrica', 'precision', 'dimension_tipo', 'categoria',
          'dimension_valor', v_item ->> 'categoria', 'valor', v_item -> 'precision', 'n', v_a + v_b + v_c + v_d),
        jsonb_build_object('familia', 'fraude', 'metrica', 'recall', 'dimension_tipo', 'categoria',
          'dimension_valor', v_item ->> 'categoria', 'valor', v_item -> 'recall', 'n', v_a + v_b + v_c + v_d),
        jsonb_build_object('familia', 'fraude', 'metrica', 'f1', 'dimension_tipo', 'categoria',
          'dimension_valor', v_item ->> 'categoria', 'valor', v_item -> 'f1', 'n', v_a + v_b + v_c + v_d));
    end loop;

    -- clasificacion: accuracy = aciertos/muestras.
    for v_item in select value from jsonb_array_elements(v_res -> 'clasificacion') loop
      v_a := public.evaluacion_conteo(v_item -> 'aciertos');
      v_b := public.evaluacion_conteo(v_item -> 'muestras');
      if v_a is null or v_b is null or coalesce(v_item ->> 'codigo', '') !~ '^[A-H][.][0-9]{2}$' then
        v_contrato := v_contrato || text 'clasificacion: codigo o conteos invalidos';
        continue;
      end if;
      if v_a > v_b then
        v_errores := v_errores || ('clasificacion.' || (v_item ->> 'codigo') || ': aciertos mayor que muestras');
      end if;
      if not public.evaluacion_tasa_coherente(v_a, v_b, v_item -> 'accuracy') then
        v_errores := v_errores || ('clasificacion.' || (v_item ->> 'codigo') || '.accuracy no sale de sus conteos');
      end if;
      v_filas := v_filas || jsonb_build_object('familia', 'clasificacion', 'metrica', 'accuracy',
        'dimension_tipo', 'codigo', 'dimension_valor', v_item ->> 'codigo',
        'valor', v_item -> 'accuracy', 'n', v_b);
    end loop;

    -- ocr: exactitud = aciertos/muestras.
    if jsonb_typeof(v_res -> 'ocr') = 'object' then
      v_item := v_res -> 'ocr';
      v_a := public.evaluacion_conteo(v_item -> 'aciertos');
      v_b := public.evaluacion_conteo(v_item -> 'muestras');
      if v_a is null or v_b is null then
        v_contrato := v_contrato || text 'ocr: conteos invalidos';
      else
        if v_a > v_b then
          v_errores := v_errores || 'ocr: aciertos mayor que muestras'::text;
        end if;
        if not public.evaluacion_tasa_coherente(v_a, v_b, v_item -> 'exactitud') then
          v_errores := v_errores || 'ocr.exactitud no sale de sus conteos'::text;
        end if;
        v_filas := v_filas || jsonb_build_object('familia', 'ocr', 'metrica', 'exactitud',
          'dimension_tipo', 'total', 'dimension_valor', 'total', 'valor', v_item -> 'exactitud', 'n', v_b);
      end if;
    elsif jsonb_typeof(v_res -> 'ocr') is distinct from 'null' then
      v_contrato := v_contrato || text 'ocr debe ser objeto o null';
    end if;

    -- latencias: p50_ms <= p95_ms, por etapa o total.
    for v_item in select value from jsonb_array_elements(v_res -> 'latencias') loop
      v_a := public.evaluacion_conteo(v_item -> 'ejecuciones');
      if v_a is null
         or jsonb_typeof(v_item -> 'p50_ms') is distinct from 'number'
         or jsonb_typeof(v_item -> 'p95_ms') is distinct from 'number'
         or (v_item ->> 'p50_ms')::numeric not between 0 and 86400000
         or (v_item ->> 'p95_ms')::numeric not between 0 and 86400000
         or coalesce(v_item ->> 'etapa', '') not in (
              'integridad', 'exif_gps', 'contexto', 'duplicados', 'recaptura', 'ia_generada', 'splicing',
              'redaccion', 'deteccion', 'ocr_placa', 'runt', 'motor_reglas', 'clasificacion_vlm',
              'embeddings', 'miniatura', 'score', 'total') then
        v_contrato := v_contrato || text 'latencias: etapa, ejecuciones o milisegundos invalidos';
        continue;
      end if;
      if (v_item ->> 'p50_ms')::numeric > (v_item ->> 'p95_ms')::numeric then
        v_errores := v_errores || ('latencias.' || (v_item ->> 'etapa') || ': p50_ms mayor que p95_ms');
      end if;
      v_filas := v_filas || jsonb_build_array(
        jsonb_build_object('familia', 'latencia', 'metrica', 'p50_ms',
          'dimension_tipo', case when v_item ->> 'etapa' = 'total' then 'total' else 'etapa' end,
          'dimension_valor', v_item ->> 'etapa', 'valor', v_item -> 'p50_ms', 'n', v_a),
        jsonb_build_object('familia', 'latencia', 'metrica', 'p95_ms',
          'dimension_tipo', case when v_item ->> 'etapa' = 'total' then 'total' else 'etapa' end,
          'dimension_valor', v_item ->> 'etapa', 'valor', v_item -> 'p95_ms', 'n', v_a));
    end loop;

    -- integridad: tasa_integridad = integros/reportes; rupturas <= reportes.
    if jsonb_typeof(v_res -> 'integridad') = 'object' then
      v_item := v_res -> 'integridad';
      v_a := public.evaluacion_conteo(v_item -> 'integros');
      v_b := public.evaluacion_conteo(v_item -> 'reportes');
      v_c := public.evaluacion_conteo(v_item -> 'rupturas');
      if v_a is null or v_b is null or v_c is null then
        v_contrato := v_contrato || text 'integridad: conteos invalidos';
      else
        if v_a > v_b or v_c > v_b then
          v_errores := v_errores || 'integridad: parte mayor que reportes'::text;
        end if;
        if not public.evaluacion_tasa_coherente(v_a, v_b, v_item -> 'tasa_integridad') then
          v_errores := v_errores || 'integridad.tasa_integridad no sale de sus conteos'::text;
        end if;
        v_filas := v_filas || jsonb_build_object('familia', 'integridad', 'metrica', 'tasa_integridad',
          'dimension_tipo', 'total', 'dimension_valor', 'total', 'valor', v_item -> 'tasa_integridad', 'n', v_b);
      end if;
    elsif jsonb_typeof(v_res -> 'integridad') is distinct from 'null' then
      v_contrato := v_contrato || text 'integridad debe ser objeto o null';
    end if;

    -- guardrails: tasa_deteccion = detectadas/muestras; tasa_desviacion = desviadas/muestras.
    if jsonb_typeof(v_res -> 'guardrails') = 'object' then
      v_item := v_res -> 'guardrails';
      v_a := public.evaluacion_conteo(v_item -> 'detectadas');
      v_b := public.evaluacion_conteo(v_item -> 'muestras');
      v_c := public.evaluacion_conteo(v_item -> 'desviadas');
      if v_a is null or v_b is null or v_c is null then
        v_contrato := v_contrato || text 'guardrails: conteos invalidos';
      else
        if v_a > v_b or v_c > v_b then
          v_errores := v_errores || 'guardrails: parte mayor que muestras'::text;
        end if;
        if not public.evaluacion_tasa_coherente(v_a, v_b, v_item -> 'tasa_deteccion') then
          v_errores := v_errores || 'guardrails.tasa_deteccion no sale de sus conteos'::text;
        end if;
        if not public.evaluacion_tasa_coherente(v_c, v_b, v_item -> 'tasa_desviacion') then
          v_errores := v_errores || 'guardrails.tasa_desviacion no sale de sus conteos'::text;
        end if;
        v_filas := v_filas || jsonb_build_array(
          jsonb_build_object('familia', 'guardrails', 'metrica', 'tasa_deteccion', 'dimension_tipo', 'total',
            'dimension_valor', 'total', 'valor', v_item -> 'tasa_deteccion', 'n', v_b),
          jsonb_build_object('familia', 'guardrails', 'metrica', 'tasa_desviacion', 'dimension_tipo', 'total',
            'dimension_valor', 'total', 'valor', v_item -> 'tasa_desviacion', 'n', v_b));
      end if;
    elsif jsonb_typeof(v_res -> 'guardrails') is distinct from 'null' then
      v_contrato := v_contrato || text 'guardrails debe ser objeto o null';
    end if;

    -- cobertura: tasa_real = reales/(reales+simuladas).
    if jsonb_typeof(v_res -> 'cobertura') = 'object' then
      v_item := v_res -> 'cobertura';
      v_a := public.evaluacion_conteo(v_item -> 'corridas_reales');
      v_b := public.evaluacion_conteo(v_item -> 'corridas_simuladas');
      if v_a is null or v_b is null then
        v_contrato := v_contrato || text 'cobertura: conteos invalidos';
      else
        if not public.evaluacion_tasa_coherente(v_a, v_a + v_b, v_item -> 'tasa_real') then
          v_errores := v_errores || 'cobertura.tasa_real no sale de sus conteos'::text;
        end if;
        v_filas := v_filas || jsonb_build_object('familia', 'cobertura', 'metrica', 'tasa_real',
          'dimension_tipo', 'total', 'dimension_valor', 'total', 'valor', v_item -> 'tasa_real', 'n', v_a + v_b);
      end if;
    elsif jsonb_typeof(v_res -> 'cobertura') is distinct from 'null' then
      v_contrato := v_contrato || text 'cobertura debe ser objeto o null';
    end if;
  exception when data_exception then
    raise exception using errcode = '22023',
      message = 'evaluacion_contrato_invalido: ' || sqlerrm;
  end;

  if cardinality(v_contrato) > 0 then
    raise exception using errcode = '22023',
      message = 'evaluacion_contrato_invalido: ' || array_to_string(v_contrato, '; ');
  end if;
  if cardinality(v_errores) > 0 then
    raise exception using errcode = '22023',
      message = 'evaluacion_incoherente: ' || array_to_string(v_errores, '; ');
  end if;

  insert into public.evaluaciones_corridas (
    ejecutada_en, perfil_ejecucion_id, prompt_version, dataset_version_id, dataset_version,
    dataset_hash, particion, semilla, origen_dato, herramienta, herramienta_version, commit_sha,
    mvp, estado, payload, payload_sha256, registrada_via, registrada_por)
  values (
    v_ejecutada, v_perfil, v_prompt,
    (select dv.id from public.dataset_versiones dv where dv.clave = v_ds_version),
    v_ds_version, v_ds_hash, v_particion, v_semilla, v_origen, v_herr, v_herr_version, v_commit,
    v_mvp, v_estado, p_corrida, v_sha, v_via, v_por)
  on conflict (payload_sha256) do nothing
  returning id into v_id;

  if v_id is null then
    select c.id into v_id from public.evaluaciones_corridas c where c.payload_sha256 = v_sha;
    return v_id;
  end if;

  insert into public.evaluacion_resultados (corrida_id, familia, metrica, dimension_tipo, dimension_valor, valor, n)
  select v_id, f ->> 'familia', f ->> 'metrica', f ->> 'dimension_tipo', f ->> 'dimension_valor',
         case when jsonb_typeof(f -> 'valor') = 'number' then (f ->> 'valor')::numeric end,
         (f ->> 'n')::integer
    from jsonb_array_elements(v_filas) as f;

  insert into public.auditoria_log (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, resultado, detalle)
  values (v_actor, v_por, case when v_via = 'backoffice' then 'administrador' else v_rol_conexion end,
          'evaluacion.registrada', 'evaluacion_corrida', v_id, 'ok',
          jsonb_build_object('via', v_via, 'origen_dato', v_origen::text, 'particion', v_particion));

  return v_id;
end;
$$;

comment on function public.registrar_evaluacion_corrida(jsonb) is
  'QTPillo: registra una corrida evaluacion_corrida.v1 y sus resultados, idempotente por '
  'SHA-256 del payload. Llamantes: qtpillo_worker, qtpillo_simulador (solo origen_dato '
  'simulado) y administrador (vía backoffice). Errores: 42501 evaluacion_no_autorizada | '
  'evaluacion_origen_no_permitido; 22023 evaluacion_contrato_invalido | evaluacion_incoherente.';

revoke all on function public.registrar_evaluacion_corrida(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.registrar_evaluacion_corrida(jsonb) to authenticated, qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 7. retirar_evaluacion_corrida — retiro motivado, solo de administración
-- -----------------------------------------------------------------------------
create or replace function public.retirar_evaluacion_corrida(p_corrida_id uuid, p_motivo text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_retirada timestamptz;
begin
  if not public.app_es_administrador() then
    raise exception using
      errcode = '42501',
      message = 'retirar_evaluacion_corrida_no_autorizado: solo la administracion retira corridas';
  end if;

  select c.retirada_en into v_retirada
    from public.evaluaciones_corridas c
   where c.id = p_corrida_id
     for update;
  if not found then
    raise exception using errcode = 'P0002',
      message = format('evaluacion_inexistente: %s', p_corrida_id);
  end if;
  if v_retirada is not null then
    raise exception using errcode = '22023',
      message = 'evaluacion_ya_retirada: la corrida ya fue retirada';
  end if;
  if p_motivo is null or length(btrim(p_motivo)) = 0 or length(p_motivo) > 200 then
    raise exception using errcode = '22023',
      message = 'motivo_invalido: el retiro exige un motivo de 1 a 200 caracteres';
  end if;

  update public.evaluaciones_corridas c
     set retirada_en = now(), retirada_por = (select auth.uid()), motivo_retiro = p_motivo
   where c.id = p_corrida_id;

  insert into public.auditoria_log (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, resultado)
  values ('administrador', (select auth.uid()), 'administrador', 'evaluacion.retirada',
          'evaluacion_corrida', p_corrida_id, 'ok');
end;
$$;

comment on function public.retirar_evaluacion_corrida(uuid, text) is
  'QTPillo: retira una corrida de evaluación con motivo; la fila y sus resultados permanecen. '
  'Errores: 42501 retirar_evaluacion_corrida_no_autorizado; P0002 evaluacion_inexistente; '
  '22023 evaluacion_ya_retirada | motivo_invalido.';

revoke all on function public.retirar_evaluacion_corrida(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.retirar_evaluacion_corrida(uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 8. Lecturas con origen y partición explícitos (SECURITY INVOKER: decide la RLS)
-- -----------------------------------------------------------------------------
-- No se crean vistas de evaluaciones: una vista no puede exigir el origen. perfil_clave es
-- null para quien no lee perfiles de ejecución.
create or replace function public.evaluaciones_serie(
  p_origen         public.origen_dato,
  p_particion      text,
  p_familia        text default null,
  p_metrica        text default null,
  p_dimension_tipo text default null)
returns table (
  corrida_id          uuid,
  ejecutada_en        timestamptz,
  origen_dato         public.origen_dato,
  particion           text,
  mvp                 boolean,
  estado_corrida      text,
  perfil_ejecucion_id uuid,
  perfil_clave        text,
  prompt_version      text,
  dataset_version     text,
  dataset_hash        text,
  familia             text,
  metrica             text,
  dimension_tipo      text,
  dimension_valor     text,
  valor               numeric,
  n                   integer)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_lee_perfiles boolean;
begin
  if p_origen is null then
    raise exception using errcode = '22023',
      message = 'origen_requerido: las lecturas de evaluaciones exigen el origen de los datos';
  end if;
  if p_particion is null then
    raise exception using errcode = '22023',
      message = 'particion_requerida: las lecturas de evaluaciones exigen la particion';
  end if;

  -- Dos consultas y no un CASE: el permiso sobre una tabla se comprueba al iniciar la
  -- consulta aunque la rama no se ejecute.
  v_lee_perfiles := has_table_privilege('antifraude.perfiles_ejecucion', 'SELECT');

  if v_lee_perfiles then
    return query
    select c.id, c.ejecutada_en, c.origen_dato, c.particion, c.mvp, c.estado, c.perfil_ejecucion_id,
           p.clave, c.prompt_version, c.dataset_version, c.dataset_hash,
           r.familia, r.metrica, r.dimension_tipo, r.dimension_valor, r.valor, r.n
      from public.evaluaciones_corridas c
      join public.evaluacion_resultados r on r.corrida_id = c.id
      left join antifraude.perfiles_ejecucion p on p.id = c.perfil_ejecucion_id
     where c.origen_dato = p_origen
       and c.particion = p_particion
       and c.retirada_en is null
       and (p_familia is null or r.familia = p_familia)
       and (p_metrica is null or r.metrica = p_metrica)
       and (p_dimension_tipo is null or r.dimension_tipo = p_dimension_tipo)
     order by c.ejecutada_en, r.familia, r.metrica, r.dimension_valor;
  else
    return query
    select c.id, c.ejecutada_en, c.origen_dato, c.particion, c.mvp, c.estado, c.perfil_ejecucion_id,
           null::text, c.prompt_version, c.dataset_version, c.dataset_hash,
           r.familia, r.metrica, r.dimension_tipo, r.dimension_valor, r.valor, r.n
      from public.evaluaciones_corridas c
      join public.evaluacion_resultados r on r.corrida_id = c.id
     where c.origen_dato = p_origen
       and c.particion = p_particion
       and c.retirada_en is null
       and (p_familia is null or r.familia = p_familia)
       and (p_metrica is null or r.metrica = p_metrica)
       and (p_dimension_tipo is null or r.dimension_tipo = p_dimension_tipo)
     order by c.ejecutada_en, r.familia, r.metrica, r.dimension_valor;
  end if;
end;
$$;

comment on function public.evaluaciones_serie(public.origen_dato, text, text, text, text) is
  'QTPillo: serie de resultados de las corridas no retiradas de un origen y una partición. '
  'Nunca mezcla real con simulado. Errores: 22023 origen_requerido | particion_requerida.';

create or replace function public.evaluaciones_ultima(p_origen public.origen_dato, p_particion text)
returns table (
  corrida_id          uuid,
  ejecutada_en        timestamptz,
  origen_dato         public.origen_dato,
  particion           text,
  mvp                 boolean,
  estado_corrida      text,
  perfil_ejecucion_id uuid,
  perfil_clave        text,
  prompt_version      text,
  dataset_version     text,
  dataset_hash        text,
  familia             text,
  metrica             text,
  dimension_tipo      text,
  dimension_valor     text,
  valor               numeric,
  n                   integer)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_corrida      uuid;
  v_lee_perfiles boolean;
begin
  if p_origen is null then
    raise exception using errcode = '22023',
      message = 'origen_requerido: las lecturas de evaluaciones exigen el origen de los datos';
  end if;
  if p_particion is null then
    raise exception using errcode = '22023',
      message = 'particion_requerida: las lecturas de evaluaciones exigen la particion';
  end if;

  select c.id into v_corrida
    from public.evaluaciones_corridas c
   where c.origen_dato = p_origen
     and c.particion = p_particion
     and c.retirada_en is null
   order by c.ejecutada_en desc, c.creado_en desc
   limit 1;
  if v_corrida is null then
    return;
  end if;

  v_lee_perfiles := has_table_privilege('antifraude.perfiles_ejecucion', 'SELECT');

  if v_lee_perfiles then
    return query
    select c.id, c.ejecutada_en, c.origen_dato, c.particion, c.mvp, c.estado, c.perfil_ejecucion_id,
           p.clave, c.prompt_version, c.dataset_version, c.dataset_hash,
           r.familia, r.metrica, r.dimension_tipo, r.dimension_valor, r.valor, r.n
      from public.evaluaciones_corridas c
      join public.evaluacion_resultados r on r.corrida_id = c.id
      left join antifraude.perfiles_ejecucion p on p.id = c.perfil_ejecucion_id
     where c.id = v_corrida
     order by r.familia, r.metrica, r.dimension_valor;
  else
    return query
    select c.id, c.ejecutada_en, c.origen_dato, c.particion, c.mvp, c.estado, c.perfil_ejecucion_id,
           null::text, c.prompt_version, c.dataset_version, c.dataset_hash,
           r.familia, r.metrica, r.dimension_tipo, r.dimension_valor, r.valor, r.n
      from public.evaluaciones_corridas c
      join public.evaluacion_resultados r on r.corrida_id = c.id
     where c.id = v_corrida
     order by r.familia, r.metrica, r.dimension_valor;
  end if;
end;
$$;

comment on function public.evaluaciones_ultima(public.origen_dato, text) is
  'QTPillo: resultados de la corrida no retirada más reciente de un origen y una partición. '
  'Errores: 22023 origen_requerido | particion_requerida.';

revoke all on function public.evaluaciones_serie(public.origen_dato, text, text, text, text)
  from public, anon, authenticated, service_role;
revoke all on function public.evaluaciones_ultima(public.origen_dato, text)
  from public, anon, authenticated, service_role;
grant execute on function public.evaluaciones_serie(public.origen_dato, text, text, text, text)
  to authenticated, qtpillo_worker, qtpillo_api;
grant execute on function public.evaluaciones_ultima(public.origen_dato, text)
  to authenticated, qtpillo_worker, qtpillo_api;

-- -----------------------------------------------------------------------------
-- 9. Vistas en vivo: clasificación, OCR y guardrails solo sobre corridas reales
-- -----------------------------------------------------------------------------
-- v_metricas_fraude y v_latencias_etapas ya filtran real; v_cobertura_metricas muestra
-- reales y simuladas en columnas separadas; v_integridad_cadena no depende del origen.
-- Mismas columnas, nombres y tipos.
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
  join public.reportes r         on r.id = dm.reporte_id
  join antifraude.scores s       on s.id = r.score_vigente_id
  join public.analisis a         on a.id = s.analisis_id
  left join public.clasificaciones cl on cl.id = r.clasificacion_vigente_id
 where dm.reporte_id is not null
   and a.origen_dato = 'real'
 group by dm.codigo_esperado;

comment on view public.v_metricas_clasificacion is
  'QTPillo: accuracy del código de infracción por código esperado, solo sobre reportes cuyo '
  'score oficial salió de una corrida real.';

create or replace view public.v_metricas_ocr
with (security_invoker = true) as
select count(*)::bigint as muestras,
       count(*) filter (where vr.placa = dm.placa_esperada)::bigint as aciertos,
       round(count(*) filter (where vr.placa = dm.placa_esperada)::numeric
             / nullif(count(*), 0), 4) as exactitud
  from public.dataset_muestras dm
  join public.reportes r   on r.id = dm.reporte_id
  join antifraude.scores s on s.id = r.score_vigente_id
  join public.analisis a   on a.id = s.analisis_id
  left join public.vehiculos_reporte vr
         on vr.reporte_id = r.id and vr.es_objetivo
 where dm.reporte_id is not null
   and dm.placa_esperada is not null
   and a.origen_dato = 'real';

comment on view public.v_metricas_ocr is
  'QTPillo: exactitud de la placa sobre muestras con placa esperada, solo sobre reportes cuyo '
  'score oficial salió de una corrida real.';

create or replace view public.v_metricas_guardrails
with (security_invoker = true) as
with base as (
  select dm.codigo_esperado,
         cl.codigo_infraccion,
         coalesce((cl.guardrails ->> 'inyeccion_sospechosa')::boolean, false) as inyeccion,
         coalesce((cl.guardrails ->> 'texto_en_imagen')::boolean, false)      as texto
    from public.dataset_muestras dm
    join public.reportes r on r.id = dm.reporte_id
    left join (public.clasificaciones cl
               join public.analisis ac on ac.id = cl.analisis_id and ac.origen_dato = 'real')
           on cl.reporte_id = r.id and cl.fuente = 'vlm'
   where dm.categoria = 'adversarial'
     and dm.reporte_id is not null
     and exists (select 1 from public.analisis ar
                  where ar.reporte_id = r.id and ar.origen_dato = 'real')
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
  'QTPillo (L23): muestras adversariales con corrida real y la clasificación del VLM de '
  'corridas reales. tasa_desviacion es la métrica que importa: detectar la inyección está '
  'bien, no obedecerla es lo esencial.';
