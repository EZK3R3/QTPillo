-- =============================================================================
-- QTPillo · lote 78 · dataset: reutilización de contenidos y retiro condicionado
-- Fuente: docs/arquitectura/modelo-datos.md (DA-38) · 12_operacion.sql (dataset_muestras)
-- Depende de: 04_catalogos (configuraciones), 12_operacion (dataset_muestras),
--             15_storage (bucket dataset), 33_dataset_gobierno (versiones y funciones),
--             36_seguridad_autor_acceso_dataset (revokes y trigger de transición)
-- Idempotente: sí (drop constraint if exists, create … if not exists, create or replace)
-- =============================================================================
-- Qué garantiza:
--   1. El binario vive UNA vez por contenido: la clave de Storage es el sha256 y la
--      unicidad de dataset_muestras es (dataset_version, sha256); una versión no admite
--      duplicados internos, pero el mismo contenido puede estar en N versiones.
--   2. El techo del bucket `dataset` sube a 64 MiB, igual al máximo configurable del
--      límite por muestra: Storage nunca rechaza antes que la aplicación.
--   3. El retiro de una versión desvincula sus muestras y borra SOLO los contenidos
--      huérfanos; los compartidos con una versión no retirada permanecen. La constancia
--      por versión queda en dataset_retiros_version (sin rutas ni binarios).
--   4. Crear y retirar versiones pasa por funciones acotadas a service_role y
--      qtpillo_worker: service_role no escribe dataset_versiones directamente.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Unicidad compuesta: un contenido por versión, reutilizable entre versiones
-- -----------------------------------------------------------------------------
alter table public.dataset_muestras drop constraint if exists dataset_muestras_sha256_key;

create unique index if not exists dataset_muestras_version_sha_uq
  on public.dataset_muestras (dataset_version, sha256);
create index if not exists dataset_muestras_sha_idx
  on public.dataset_muestras (sha256);

comment on table public.dataset_muestras is
  'QTPillo: única tabla del modelo con DELETE para un rol de aplicación (solo administrador), '
  'porque es material de evaluación y no expediente. La unicidad de (dataset_version, sha256) '
  'impide que un duplicado invisible infle artificialmente los aciertos dentro de la misma '
  'versión, y el índice por sha256 permite reutilizar el mismo contenido entre versiones sin '
  'duplicar el binario en Storage.';

-- -----------------------------------------------------------------------------
-- 2. Bucket `dataset`: techo 64 MiB = máximo configurable del límite por muestra
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('dataset', 'dataset', false, 67108864,
        array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set file_size_limit = excluded.file_size_limit;

-- -----------------------------------------------------------------------------
-- 3. dataset_retiros_version — constancia por versión, no reconstruible
-- -----------------------------------------------------------------------------
create table if not exists public.dataset_retiros_version (
  id                     uuid primary key default gen_random_uuid(),
  version_id             uuid not null references public.dataset_versiones(id),
  clave                  text not null,
  retirado_por           uuid references auth.users(id),
  retirado_en            timestamptz not null default now(),
  muestras_desvinculadas integer not null default 0,
  contenidos_compartidos integer not null default 0,
  contenidos_huerfanos   integer not null default 0,
  borrados               integer not null default 0,
  pendientes             integer not null default 0,
  detalle                jsonb not null default '{}'::jsonb,

  constraint dataset_retiros_version_contadores check (
    muestras_desvinculadas >= 0 and contenidos_compartidos >= 0 and contenidos_huerfanos >= 0
    and borrados >= 0 and pendientes >= 0),
  constraint dataset_retiros_version_balance check (
    borrados + pendientes = contenidos_huerfanos),
  constraint dataset_retiros_version_detalle_largo check (
    pg_column_size(detalle) <= 16384)
);

create index if not exists dataset_retiros_version_version_idx
  on public.dataset_retiros_version (version_id, retirado_en desc);

comment on table public.dataset_retiros_version is
  'QTPillo: constancia por VERSIÓN del retiro de un corpus. Registra cuántas muestras se '
  'desvincularon, cuántos contenidos seguían compartidos con una versión no retirada (no se '
  'borran) y cuántos quedaron huérfanos (borrados o pendientes). detalle lleva SOLO sha256, '
  'nunca rutas ni binarios: permite auditar el retiro sin reconstruir el contenido.';
comment on column public.dataset_retiros_version.detalle is
  'Listas {borrados,pendientes,compartidos} de sha256. Ni rutas de Storage ni binarios. '
  'La suma borrados + pendientes = contenidos_huerfanos es un CHECK de la tabla.';

alter table public.dataset_retiros_version enable row level security;

drop policy if exists dataset_retiros_version_select_backoffice on public.dataset_retiros_version;
create policy dataset_retiros_version_select_backoffice on public.dataset_retiros_version
  for select to authenticated using ((select public.app_es_validador()));

drop policy if exists dataset_retiros_version_select_worker on public.dataset_retiros_version;
create policy dataset_retiros_version_select_worker on public.dataset_retiros_version
  for select to qtpillo_worker using (true);

drop policy if exists dataset_retiros_version_insert_worker on public.dataset_retiros_version;
create policy dataset_retiros_version_insert_worker on public.dataset_retiros_version
  for insert to qtpillo_worker with check (true);

grant select on public.dataset_retiros_version to authenticated, qtpillo_worker;
grant insert on public.dataset_retiros_version to qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 4. dataset_crear_version — único camino de creación de una versión
-- -----------------------------------------------------------------------------
-- Errores: 22023 dataset_clave_invalida | dataset_cantidad_invalida |
-- dataset_retencion_invalida | dataset_distribucion_incompleta; 23505
-- dataset_version_duplicada. Exclusiva de service_role: la versión nace `borrador`.
create or replace function public.dataset_crear_version(
  p_clave                  text,
  p_cantidad_objetivo      integer,
  p_semilla                integer default null,
  p_distribucion_declarada jsonb default '{}'::jsonb,
  p_retention_period_dias  integer default 0)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id        uuid;
  v_categoria text;
  obligatorias constant text[] := array['autentica','recaptura','editada',
                                         'ia_generada','duplicada','adversarial'];
begin
  if p_clave is null or p_clave !~ '^ds-[0-9]{4}-[0-9]{2}-v[0-9]+$' then
    raise exception using errcode = '22023',
      message = 'dataset_clave_invalida: la clave debe seguir ds-YYYY-MM-vN';
  end if;
  if p_cantidad_objetivo is null or p_cantidad_objetivo <= 0 then
    raise exception using errcode = '22023',
      message = 'dataset_cantidad_invalida: la cantidad objetivo debe ser positiva';
  end if;
  if p_retention_period_dias is null or p_retention_period_dias < 0 then
    raise exception using errcode = '22023',
      message = 'dataset_retencion_invalida: el plazo de retención no puede ser negativo';
  end if;
  if p_distribucion_declarada is null
     or jsonb_typeof(p_distribucion_declarada) <> 'object' then
    raise exception using errcode = '22023',
      message = 'dataset_distribucion_incompleta: la distribución debe ser un objeto JSON';
  end if;
  foreach v_categoria in array obligatorias loop
    if not (p_distribucion_declarada ? v_categoria) then
      raise exception using errcode = '22023',
        message = 'dataset_distribucion_incompleta: falta la categoría ' || v_categoria;
    end if;
    if jsonb_typeof(p_distribucion_declarada -> v_categoria) <> 'number'
       or (p_distribucion_declarada ->> v_categoria)::numeric < 0
       or (p_distribucion_declarada ->> v_categoria)::numeric
          <> floor((p_distribucion_declarada ->> v_categoria)::numeric) then
      raise exception using errcode = '22023',
        message = 'dataset_distribucion_incompleta: ' || v_categoria
                  || ' debe declarar un entero >= 0';
    end if;
  end loop;

  insert into public.dataset_versiones
    (clave, estado, cantidad_objetivo, semilla, distribucion_declarada,
     retention_period_dias)
  values (p_clave, 'borrador', p_cantidad_objetivo, p_semilla,
          p_distribucion_declarada, p_retention_period_dias)
  returning id into v_id;
  return v_id;
exception
  when unique_violation then
    raise exception using errcode = '23505',
      message = 'dataset_version_duplicada: ya existe una versión con la clave ' || p_clave;
end;
$$;

comment on function public.dataset_crear_version(text, integer, integer, jsonb, integer) is
  'QTPillo: crea una versión en borrador. Valida clave, cantidad, retención y que la '
  'distribución declare las 6 categorías obligatorias. Exclusiva de service_role: '
  'service_role ya no escribe dataset_versiones directamente.';

revoke all on function public.dataset_crear_version(text, integer, integer, jsonb, integer)
  from public, anon, authenticated, qtpillo_worker, qtpillo_api, qtpillo_simulador, service_role;
grant execute on function public.dataset_crear_version(text, integer, integer, jsonb, integer)
  to service_role;

-- -----------------------------------------------------------------------------
-- 5. dataset_retirar_version — retiro de versión con protección por referencias
-- -----------------------------------------------------------------------------
-- Errores: P0002 dataset_version_inexistente; P0001 dataset_version_no_retirable:<estado>
-- (borrador|validado). `activo` pasa a `retirado`; `retirado` es no-op idempotente y solo
-- se reanaliza. Un contenido está protegido si alguna fila con el mismo sha256 pertenece a
-- una versión con estado distinto de `retirado`; una versión desconocida o null protege.
-- Tras la transición, las filas de la versión retirada dejan de proteger.
create or replace function public.dataset_retirar_version(p_version_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clave           text;
  v_estado          public.estado_version;
  v_muestras        integer := 0;
  v_compartidos     integer := 0;
  v_huerfanos       integer := 0;
  v_huerfanos_lista jsonb := '[]'::jsonb;
  v_compartidos_lista jsonb := '[]'::jsonb;
begin
  select v.clave, v.estado into v_clave, v_estado
    from public.dataset_versiones v where v.id = p_version_id;
  if not found then
    raise exception using errcode = 'P0002',
      message = 'dataset_version_inexistente: ' || p_version_id::text;
  end if;

  if v_estado in ('borrador', 'validado') then
    raise exception using errcode = 'P0001',
      message = 'dataset_version_no_retirable:' || v_estado;
  end if;

  if v_estado = 'activo' then
    update public.dataset_versiones
       set estado = 'retirado', retirado_en = now()
     where id = p_version_id;
  end if;
  -- v_estado = 'retirado': no-op; el análisis se repite de forma idempotente.

  select count(*) into v_muestras
    from public.dataset_muestras dm
   where dm.dataset_version = v_clave;

  with sha_retirada as (
    select distinct dm.sha256 as sha256
      from public.dataset_muestras dm
     where dm.dataset_version = v_clave
       and dm.sha256 is not null
  ),
  proteccion as (
    select s.sha256,
           exists (
             select 1
               from public.dataset_muestras m2
               left join public.dataset_versiones v2 on v2.clave = m2.dataset_version
              where m2.sha256 = s.sha256
                and (v2.id is null or v2.estado <> 'retirado')
           ) as protegido
      from sha_retirada s
  )
  select
    count(*) filter (where p.protegido),
    count(*) filter (where not p.protegido),
    coalesce(jsonb_agg(
      jsonb_build_object(
        'sha256', p.sha256,
        'ruta_storage', (
          select dm.ruta_storage
            from public.dataset_muestras dm
           where dm.dataset_version = v_clave
             and dm.sha256 = p.sha256
             and dm.ruta_storage is not null
           limit 1))
      order by p.sha256) filter (where not p.protegido), '[]'::jsonb),
    coalesce(jsonb_agg(p.sha256 order by p.sha256) filter (where p.protegido), '[]'::jsonb)
    into v_compartidos, v_huerfanos, v_huerfanos_lista, v_compartidos_lista
    from proteccion p;

  return jsonb_build_object(
    'version_id', p_version_id,
    'clave', v_clave,
    'estado_previo', v_estado,
    'muestras_desvinculadas', v_muestras,
    'contenidos_compartidos', v_compartidos,
    'contenidos_huerfanos', v_huerfanos,
    'huerfanos', v_huerfanos_lista,
    'compartidos', v_compartidos_lista
  );
end;
$$;

comment on function public.dataset_retirar_version(uuid) is
  'QTPillo: retira una versión activa (activo->retirado) o reanaliza una ya retirada. '
  'Devuelve las muestras desvinculadas, los contenidos compartidos (no se borran), los '
  'huérfanos y su lista {sha256,ruta_storage}. No borra filas ni contenido compartido; '
  'borrador y validado no son retirables.';

revoke all on function public.dataset_retirar_version(uuid)
  from public, anon, authenticated, qtpillo_api, qtpillo_simulador;
grant execute on function public.dataset_retirar_version(uuid)
  to qtpillo_worker, service_role;

-- -----------------------------------------------------------------------------
-- 6. dataset_estado_corpus — el conteo de excluidas suma la distribución
-- -----------------------------------------------------------------------------
-- Defecto corregido: contaba FILAS de dataset_distribucion (máximo 6) en lugar de sumar
-- cantidad_excluida. El resto de la función es idéntico al de la migración 33.
create or replace function public.dataset_estado_corpus(p_version_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cantidad_objetivo   integer := 0;
  v_cantidad_encontrada integer := 0;
  v_cantidad_valida     integer := 0;
  v_cantidad_excluida   integer := 0;
  v_categorias          text[] := array[]::text[];
  v_categorias_inc      text[] := array[]::text[];
  v_particiones_inc     text[] := array[]::text[];
  v_decls_faltantes     text[] := array[]::text[];
  v_ref_validacion      uuid;
  v_estado              text := 'esperando_corpus';
  obligatorias          constant text[] := array['autentica','recaptura','editada',
                                                  'ia_generada','duplicada','adversarial'];
  cat                   text;
  declaradas            integer;
  v_encontrada_cat      integer;
  v_valida_cat          integer;
  v_particion           text;
begin
  -- Sin versión: estado inicial (proyecto recién creado).
  select v.cantidad_objetivo into v_cantidad_objetivo
    from public.dataset_versiones v where v.id = p_version_id;
  if not found then
    return jsonb_build_object(
      'estado', 'esperando_corpus',
      'cantidad_esperada', 0,
      'cantidad_encontrada', 0,
      'cantidad_valida', 0,
      'cantidad_excluida', 0,
      'categorias_incompletas', to_jsonb(obligatorias),
      'particiones_incompletas', to_jsonb(array['train','valid','test']),
      'declaraciones_faltantes', to_jsonb(obligatorias),
      'referencia_validacion', null
    );
  end if;

  -- Conteos globales desde dataset_muestras para esa versión.
  select count(*) filter (where dm.id is not null)
    into v_cantidad_encontrada
    from public.dataset_muestras dm
   where dm.dataset_version = (select v.clave from public.dataset_versiones v where v.id = p_version_id);

  select count(*) into v_cantidad_valida
    from public.dataset_muestras dm
   where dm.dataset_version = (select v.clave from public.dataset_versiones v where v.id = p_version_id);

  -- Excluidas = SUMA de cantidad_excluida, no el número de filas de distribución.
  select coalesce(sum(d.cantidad_excluida), 0) into v_cantidad_excluida
    from public.dataset_distribucion d
   where d.version_id = p_version_id;

  -- Por categoría: declaradas vs encontradas.
  foreach cat in array obligatorias loop
    select count(*) into declaradas
      from public.dataset_distribucion d
     where d.version_id = p_version_id and d.categoria::text = cat;
    if declaradas = 0 then
      v_decls_faltantes := array_append(v_decls_faltantes, cat);
    end if;

    select coalesce(d.cantidad_encontrada, 0) into v_encontrada_cat
      from public.dataset_distribucion d
     where d.version_id = p_version_id and d.categoria::text = cat;
    select coalesce(d.cantidad_valida, 0) into v_valida_cat
      from public.dataset_distribucion d
     where d.version_id = p_version_id and d.categoria::text = cat;

    if v_encontrada_cat = 0 or v_valida_cat < v_cantidad_objetivo / 6 then
      v_categorias_inc := array_append(v_categorias_inc, cat);
      v_categorias := array_append(v_categorias, cat);
    end if;
  end loop;

  -- Particiones: dentro de la versión, ¿están las 3 representadas?
  foreach v_particion in array array['train','valid','test'] loop
    if not exists (
      select 1 from public.dataset_muestras dm
      where dm.dataset_version = (select v.clave from public.dataset_versiones v where v.id = p_version_id)
        and dm.split = v_particion) then
      v_particiones_inc := array_append(v_particiones_inc, v_particion);
    end if;
  end loop;

  -- Decisión del estado: listo solo si hay 0 incompletas y 0 faltantes
  -- y la cantidad coincide con el objetivo.
  if array_length(v_categorias_inc, 1) is null
     and array_length(v_particiones_inc, 1) is null
     and array_length(v_decls_faltantes, 1) is null
     and v_cantidad_encontrada >= v_cantidad_objetivo then
    v_estado := 'listo';
  elsif v_cantidad_encontrada = 0 then
    v_estado := 'esperando_corpus';
  else
    v_estado := 'incompleto';
  end if;

  -- Referencia de validación: última calibración con dataset_hash que coincida
  select c.id into v_ref_validacion
    from antifraude.calibraciones c
    join public.dataset_versiones v on v.dataset_hash = c.dataset_hash
   where v.id = p_version_id
   order by c.ejecutado_en desc
   limit 1;
  if not found then v_ref_validacion := null; end if;

  return jsonb_build_object(
    'estado', v_estado,
    'cantidad_esperada', v_cantidad_objetivo,
    'cantidad_encontrada', v_cantidad_encontrada,
    'cantidad_valida', v_cantidad_valida,
    'cantidad_excluida', v_cantidad_excluida,
    'categorias_incompletas', to_jsonb(coalesce(v_categorias_inc, array[]::text[])),
    'particiones_incompletas', to_jsonb(coalesce(v_particiones_inc, array[]::text[])),
    'declaraciones_faltantes', to_jsonb(coalesce(v_decls_faltantes, array[]::text[])),
    'referencia_validacion', v_ref_validacion
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. Límite por muestra: clave dataset_limites en configuraciones
-- -----------------------------------------------------------------------------
alter table public.configuraciones drop constraint if exists configuraciones_clave_dominio;
alter table public.configuraciones add constraint configuraciones_clave_dominio check (
  clave in ('umbrales_score', 'pesos_senales', 'umbrales_senales', 'limites_captura',
            'pipeline', 'limites_ingesta', 'mapa_calor', 'metas_reto', 'dataset_limites'));

-- Literal generado con packages/contracts/check_contracts.py (expand + sql_literal) desde
-- schemas/dataset_limites.v1.json; test_dataset_contracts.py comprueba la paridad exacta.
alter table public.configuraciones drop constraint if exists config_dataset_limites_esquema;
alter table public.configuraciones add constraint config_dataset_limites_esquema check (
  clave <> 'dataset_limites' or extensions.json_matches_schema('{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/dataset_limites.v1.json","title":"dataset_limites.v1","description":"Limite de tamaño por muestra del corpus privado (public.dataset_muestras). Lo leen el CLI de subida y el incorporador desde la configuracion vigente de la clave dataset_limites; una muestra que lo supera se excluye con la causa tamano_excede_limite sin recomprimir ni transferir el binario. El maximo 67108864 (64 MiB) coincide con el techo fisico del bucket dataset: Storage nunca rechaza antes que la aplicacion. Se publica con public.publicar_configuracion y rige al instante.","type":"object","additionalProperties":false,"required":["version","limite_bytes"],"properties":{"version":{"const":1},"limite_bytes":{"type":"integer","minimum":1048576,"maximum":67108864}}}'::json, valor::json));

insert into public.configuraciones (clave, version, valor, descripcion, creado_por)
select 'dataset_limites', 1, '{"version":1,"limite_bytes":16777216}'::jsonb,
       'Límite de tamaño por muestra del corpus privado. Una muestra que lo supera se excluye '
       'con la causa tamano_excede_limite, sin recomprimir. El máximo (64 MiB) coincide con el '
       'techo del bucket dataset. Se publica con publicar_configuracion y rige al instante.',
       null
 where not exists (
   select 1 from public.configuraciones c
    where c.clave = 'dataset_limites' and c.version = 1);

-- -----------------------------------------------------------------------------
-- 8. service_role no escribe dataset_versiones directamente
-- -----------------------------------------------------------------------------
-- La escritura de versiones pasa por dataset_crear_version / _validar_ / _activar_ /
-- _retirar_version: la máquina de estados y la inmutabilidad no dependen del GRANT.
revoke insert, update, delete on public.dataset_versiones from service_role;
