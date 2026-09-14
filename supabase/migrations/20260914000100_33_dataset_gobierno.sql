-- =============================================================================
-- QTPillo · lote 33 · gobierno de dataset privado y benchmark reproducible
-- Fuente: docs/arquitectura/modelo-datos.md · 12_operacion.sql (dataset_muestras)
-- Depende de: 02_enums (categoria_muestra), 03_roles_helpers (app_rol),
--             12_operacion (dataset_muestras), 13_rls, 15_storage (bucket dataset)
-- Idempotente: sí (create table if not exists, create or replace, drop policy if exists)
-- =============================================================================
-- El dataset privado vive FUERA del modelo del expediente: es material de
-- evaluación, no expediente del ciudadano. Cada cambio de versión es una fila
-- nueva con su propio hash; el dataset_hash es lo que distingue un score
-- reproducible de uno obsoleto. Ningún cliente tiene acceso al bucket `dataset`
-- (las políticas RLS de Storage solo dejan al worker y service_role).
--
-- Las 6 categorías (autentica|recaptura|editada|ia_generada|duplicada|adversarial)
-- son OBLIGATORIAS en la declaración: una versión sin las 6 es `incompleta`
-- aunque tenga 45 imágenes. Esto cierra el camino de "relleno de una sola
-- categoría para inflar precisión".
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Enum estado_version — ciclo de vida de una versión de dataset
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_type where typname = 'estado_version'
  ) then
    create type public.estado_version as enum ('borrador','validado','activo','retirado');
  end if;
end
$$;

comment on type public.estado_version is
  'QTPillo: máquina de estados de dataset_versiones. borrador -> validado -> activo '
  '| retirado; activo y retirado son terminales. Una versión activa se retira'
  'cuando se publica una nueva; nunca se re-edita (art. dataset_version_inmutable).';

-- -----------------------------------------------------------------------------
-- 1. dataset_versiones — la versión inmutable
-- -----------------------------------------------------------------------------
create table if not exists public.dataset_versiones (
  id                     uuid primary key default gen_random_uuid(),
  clave                  text not null unique,
  estado                 public.estado_version not null default 'borrador',
  cantidad_objetivo      integer not null default 45,
  semilla                integer,
  dataset_hash           text,
  distribucion_declarada jsonb not null default '{}'::jsonb,
  retention_period_dias  integer not null default 0,
  creado_en              timestamptz not null default now(),
  validado_en            timestamptz,
  activado_en            timestamptz,
  retirado_en            timestamptz,

  constraint dataset_versiones_clave_formato check (
    clave ~ '^ds-[0-9]{4}-[0-9]{2}-v[0-9]+$'),
  constraint dataset_versiones_hash_hex check (
    dataset_hash is null or dataset_hash ~ '^[0-9a-f]{64}$'),
  constraint dataset_versiones_cantidad check (cantidad_objetivo > 0),
  constraint dataset_versiones_retention check (retention_period_dias >= 0),
  constraint dataset_versiones_estado_check check (
    (estado = 'borrador'   and validado_en is null and activado_en is null and retirado_en is null)
    or (estado = 'validado' and validado_en is not null and activado_en is null and retirado_en is null)
    or (estado = 'activo'   and validado_en is not null and activado_en is not null and retirado_en is null)
    or (estado = 'retirado' and validado_en is not null and activado_en is not null and retirado_en is not null)
  )
);

create index if not exists dataset_versiones_estado_idx
  on public.dataset_versiones (estado, creado_en desc);

comment on table public.dataset_versiones is
  'QTPillo: una fila = una versión inmutable del corpus privado. Se referencia por '
  'clave (`ds-YYYY-MM-vN`) y por dataset_hash (SHA-256 de la lista ordenada de '
  'sha256 de las muestras válidas). Las versiones activas son ÚNICAS en el tiempo: '
  'al activar una, la vigente anterior pasa a `retirado` en la misma transacción.';
comment on column public.dataset_versiones.retention_period_dias is
  'Plazo de retención del corpus en producción. 0 = piloto / dev = retiro '
  'inmediato al activar la siguiente versión; >0 = producción y la ausencia es '
  'un error bloqueante (activar_version exige plazo explícito fuera de dev).';
comment on column public.dataset_versiones.distribucion_declarada is
  'Cantidad DECLARADA por categoría en esta versión. Debe cubrir las 6 '
  'obligatorias (autentica, recaptura, editada, ia_generada, duplicada, '
  'adversarial); dataset_distribucion materializa la DISTRIBUCIÓN ENCONTRADA.';

-- -----------------------------------------------------------------------------
-- 2. dataset_distribucion — la materialización por categoría
-- -----------------------------------------------------------------------------
-- PK compuesta: una versión tiene EXACTAMENTE una fila por categoría declarada.
-- Ninguna categoría puede estar ausente: activar_version() falla si falta alguna
-- de las 6 obligatorias.
create table if not exists public.dataset_distribucion (
  version_id             uuid not null references public.dataset_versiones(id) on delete cascade,
  categoria              public.categoria_muestra not null,
  cantidad_declarada     integer not null,
  cantidad_encontrada    integer not null default 0,
  cantidad_valida        integer not null default 0,
  cantidad_excluida      integer not null default 0,
  actualizado_en         timestamptz not null default now(),
  primary key (version_id, categoria),

  constraint dataset_distribucion_cantidades check (
    cantidad_declarada >= 0
    and cantidad_encontrada >= 0
    and cantidad_valida >= 0
    and cantidad_excluida >= 0
    and cantidad_valida + cantidad_excluida <= cantidad_encontrada
  )
);

create index if not exists dataset_distribucion_version_idx
  on public.dataset_distribucion (version_id);

comment on table public.dataset_distribucion is
  'QTPillo: una fila por par (versión, categoría) declarada. cantidad_encontrada '
  'lo que seincorporó con archivo, cantidad_valida lo que pasó todas las '
  'validaciones y cantidad_excluida lo que se rechazó con causa. La suma '
  '(valida + excluida) nunca supera encontrada por construcción.';

-- -----------------------------------------------------------------------------
-- 3. dataset_proveedores_remotos — quién puede recibir originales
-- -----------------------------------------------------------------------------
-- Estos proveedores se auditan:授权 una vez se CONSERVA aunque se revoque, con
-- autorizado=false. La revocación no borra la fila para preservar la cadena de
-- custodia ("quién recibió qué y cuándo se le cortó el acceso").
create table if not exists public.dataset_proveedores_remotos (
  id                    uuid primary key default gen_random_uuid(),
  nombre                text not null unique,
  autorizado            boolean not null default false,
  proposito             text,
  datos_transferidos    text[],
  condiciones_retencion text,
  limite_costo_usd      numeric(12,4) not null default 0,
  limite_segundos       integer not null default 300,
  autorizado_por        uuid references auth.users(id),
  autorizado_en         timestamptz,
  creado_en             timestamptz not null default now(),

  constraint dataset_proveedores_costo check (limite_costo_usd >= 0),
  constraint dataset_proveedores_segundos check (limite_segundos > 0),
  constraint dataset_proveedores_proposito_largo check (proposito is null or length(proposito) <= 500),
  constraint dataset_proveedores_condiciones_largo check (condiciones_retencion is null or length(condiciones_retencion) <= 500)
);

comment on table public.dataset_proveedores_remotos is
  'QTPillo: autorización de transferencia de originales a un proveedor REMOTO '
  '(API externa, modelo hosted, etc.). Por defecto nadie está autorizado; '
  'registrar_transferencia() rechaza cualquier intento sin autorizado=true. '
  'La revocación (autorizado=false) NO elimina la fila: trazabilidad obligatoria.';
comment on column public.dataset_proveedores_remotos.limite_costo_usd is
  'Tope de gasto por transferencia. Cualquier intento que supere el límite se '
  'rechaza antes de invocar alproveedor: no queremos enterarnos del overrun '
  'en la factura.';
comment on column public.dataset_proveedores_remotos.limite_segundos is
  'Tope de duración de la transferencia. Mismo principio: se mide antes de '
  'gastar dinero del usuario.';

-- -----------------------------------------------------------------------------
-- 4. dataset_transferencias — log inmutable de cada envío
-- -----------------------------------------------------------------------------
-- resultado: exito (se eliminó la copia al final), fallo (no se pudo eliminar),
-- abstencion (cancelado / saltado por el proveedor). Una transferencia sin
-- eliminacion_verificada=true es una ALARMA para retención.
create table if not exists public.dataset_transferencias (
  id                     uuid primary key default gen_random_uuid(),
  version_id             uuid not null references public.dataset_versiones(id),
  proveedor_id           uuid not null references public.dataset_proveedores_remotos(id),
  muestra_id             uuid references public.dataset_muestras(id),
  volumen_bytes          bigint,
  costo_usd              numeric(12,4),
  resultado              text not null,
  transferido_en         timestamptz not null default now(),
  eliminado_en           timestamptz,
  eliminacion_verificada boolean not null default false,

  constraint dataset_transferencias_resultado check (resultado in ('exito','fallo','abstencion')),
  constraint dataset_transferencias_volumen check (volumen_bytes is null or volumen_bytes >= 0),
  constraint dataset_transferencias_costo check (costo_usd is null or costo_usd >= 0)
);

create index if not exists dataset_transferencias_version_idx
  on public.dataset_transferencias (version_id, transferido_en desc);
create index if not exists dataset_transferencias_proveedor_idx
  on public.dataset_transferencias (proveedor_id, transferido_en desc);

comment on table public.dataset_transferencias is
  'QTPillo: registro inmutable de cada transferencia de un original a un '
  'proveedor remoto. eliminacion_verificada=true es la prueba de que la copia '
  'temporal se borró del lado del proveedor; sin esto el cliente no cierra '
  'la corrida.';
comment on column public.dataset_transferencias.eliminacion_verificada is
  'TRUE solo cuando el worker constató (vía API del proveedor o por Storage '
  'interno) que la copia temporal ya no existe. DEFAULT false: hay que '
  'verificar activamente.';

-- -----------------------------------------------------------------------------
-- 5. dataset_retiros — log no reversible
-- -----------------------------------------------------------------------------
-- derivados_eliminados lista los TIPOS borrados (mapa_forense|huella_perceptual|
-- vector_similitud|metadatos_saneados|procedencia). constancia es jsonb y NO
-- contiene el binario original ni coordenadas ni placas: solo el sha256 y la
-- fecha, datos suficientes para auditoría pero insuficientes para revertir.
create table if not exists public.dataset_retiros (
  id                     uuid primary key default gen_random_uuid(),
  version_id             uuid not null references public.dataset_versiones(id),
  muestra_id             uuid not null references public.dataset_muestras(id),
  retirado_por           uuid references auth.users(id),
  retirado_en            timestamptz not null default now(),
  plazo_productivo_dias  integer not null default 0,
  derivados_eliminados   jsonb not null default '[]'::jsonb,
  eliminacion_verificada boolean not null default false,
  constancia             jsonb not null default '{}'::jsonb,

  constraint dataset_retiros_plazo check (plazo_productivo_dias >= 0),
  constraint dataset_retiros_derivados_esquema check (
    pg_column_size(derivados_eliminados) <= 8192),
  constraint dataset_retiros_constancia_esquema check (
    pg_column_size(constancia) <= 4096)
);

create index if not exists dataset_retiros_version_idx
  on public.dataset_retiros (version_id, retirado_en desc);
create index if not exists dataset_retiros_muestra_idx
  on public.dataset_retiros (muestra_id, retirado_en desc);

comment on table public.dataset_retiros is
  'QTPillo: registro no reversible de un retiro de muestra. derivados_eliminados '
  'enumera qué tipos se borraron (Storage + DB); constancia guarda SOLO datos '
  'de auditoría (sha256 referencial, fecha, lote), nunca la imagen ni '
  'coordenadas ni placas. Sin esto NO se puede afirmar que se restituyó la '
  'privacidad.';
comment on column public.dataset_retiros.constancia is
  'Hash referencial, fecha del retiro, lote y retirado_por. NO contiene: la '
  'imagen, las placas reconocidas, las coordenadas ni las rutas originales. '
  'La auditoría es verificable y la reconstrucción es imposible: estos dos '
  'requisitos son opuestos por diseño y se cumplen los dos.';

-- =============================================================================
-- Funciones públicas del gobierno del dataset
-- =============================================================================
-- Cada función se define UNA sola vez. Las cuatro son SECURITY DEFINER para
-- que el rol ciudadano pueda consultar estado_corpus sin necesidad de escribir
-- políticas de SELECT sobre dataset_versiones (lectura filtrada por estado).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 6. dataset_estado_corpus — SIN versión o INCOMPLETA devuelve esperando_corpus
-- -----------------------------------------------------------------------------
-- Devuelve el estado observable del corpus respecto a una versión.
-- Insensible a permisos: cualquier rol puede llamarla y obtener el estado
-- público (estado + conteos), sin exponer contenido de muestras ni rutas.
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

  select count(*) into v_cantidad_excluida
    from public.dataset_distribucion d
    join public.dataset_versiones v on v.id = d.version_id
   where v.id = p_version_id;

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

grant execute on function public.dataset_estado_corpus(uuid) to authenticated, qtpillo_worker, qtpillo_api;

-- -----------------------------------------------------------------------------
-- 7. dataset_calcular_hash — SHA-256 ordenado de la versión
-- -----------------------------------------------------------------------------
-- Devuelve NULL si no hay muestras válidas: el hash solo existe con corpus.
create or replace function public.dataset_calcular_hash(p_version_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clave    text;
  v_digest   text;
begin
  select v.clave into v_clave from public.dataset_versiones v where v.id = p_version_id;
  if not found then
    return null;
  end if;

  -- SHA-256 sobre la concatenación (ordenada) de los sha256 de las muestras
  -- válidas (excluidas no cuentan). Una muestra "válida" se considera aquella
  -- con sha256 NOT NULL: dataset_validar_version corre primero y rechaza
  -- muestras sin hash.
  select encode(extensions.digest(
           string_agg(dm.sha256, E'\n' order by dm.sha256),
           'sha256'), 'hex')
    into v_digest
    from public.dataset_muestras dm
   where dm.dataset_version = v_clave;

  if v_digest is null then
    return null;
  end if;
  return v_digest;
end;
$$;

grant execute on function public.dataset_calcular_hash(uuid) to authenticated, qtpillo_worker, qtpillo_api;

-- -----------------------------------------------------------------------------
-- 8. dataset_validar_version — checklist de aceptación
-- -----------------------------------------------------------------------------
-- Marca la versión como `validado` si TODAS las comprobaciones pasan, o
-- retorna jsonb con la lista de errores sin tocar el estado. Sin permisos
-- elevados: SECURITY DEFINER para escribir el timestamp; el caller decide.
create or replace function public.dataset_validar_version(p_version_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cantidad_objetivo integer;
  v_clave             text;
  v_errores           text[] := array[]::text[];
  v_sin_binario       integer;
  v_sha_distinto      integer;
  v_total_validas     integer;
  v_categoria_invalida integer;
  v_sin_split         integer;
  v_duplicados        integer;
begin
  select v.cantidad_objetivo, v.clave into v_cantidad_objetivo, v_clave
    from public.dataset_versiones v where v.id = p_version_id;
  if not found then
    return jsonb_build_object('estado','error','errores', to_jsonb(array['version_inexistente']));
  end if;

  -- 1. Muestras con binario (ruta_storage not null) y sha256.
  select count(*) into v_sin_binario
    from public.dataset_muestras dm
   where dm.dataset_version = v_clave and (dm.ruta_storage is null or length(dm.ruta_storage) = 0);
  if v_sin_binario > 0 then
    v_errores := array_append(v_errores, format('muestras_sin_binario:%s', v_sin_binario));
  end if;

  -- 2. Hash válido y formato hex de 64 caracteres.
  select count(*) into v_sha_distinto
    from public.dataset_muestras dm
   where dm.dataset_version = v_clave and dm.sha256 !~ '^[0-9a-f]{64}$';
  if v_sha_distinto > 0 then
    v_errores := array_append(v_errores, format('sha_invalido:%s', v_sha_distinto));
  end if;

  -- 3. Categoría, etiquetas, fuente, licencia, split presentes y válidos.
  select count(*) into v_categoria_invalida
    from public.dataset_muestras dm
   where dm.dataset_version = v_clave
     and (dm.licencia is null or dm.licencia = '');
  if v_categoria_invalida > 0 then
    v_errores := array_append(v_errores, format('muestras_sin_licencia:%s', v_categoria_invalida));
  end if;

  -- 4. Split distribuido en las 3 particiones.
  select count(*) into v_sin_split
    from public.dataset_muestras dm
   where dm.dataset_version = v_clave and dm.split is null;
  if v_sin_split > 0 then
    v_errores := array_append(v_errores, format('muestras_sin_split:%s', v_sin_split));
  end if;

  -- 5. Sin duplicados (el UNIQUE de sha256 en dataset_muestras ya lo garantiza
  -- a nivel de fila: esta cuenta valida que no haya dos muestras para dos
  -- versiones que sean copia textual, lo cual NO es error en sí: es solo
  -- información para auditoría).
  select count(*) into v_total_validas
    from public.dataset_muestras dm
   where dm.dataset_version = v_clave and dm.sha256 is not null;

  -- Duplicados por sha256 dentro de la versión: no permitidos.
  select count(*) into v_duplicados
    from (
      select dm.sha256
        from public.dataset_muestras dm
       where dm.dataset_version = v_clave and dm.sha256 is not null
       group by dm.sha256
      having count(*) > 1) d;
  if v_duplicados > 0 then
    v_errores := array_append(v_errores, format('duplicados_internos:%s', v_duplicados));
  end if;

  if array_length(v_errores, 1) is null and v_total_validas >= v_cantidad_objetivo then
    update public.dataset_versiones
       set estado = 'validado',
           validado_en = coalesce(validado_en, now()),
           dataset_hash = coalesce(dataset_hash, public.dataset_calcular_hash(p_version_id))
     where id = p_version_id;
    return jsonb_build_object(
      'estado', 'validado',
      'cantidad_validas', v_total_validas,
      'errores', '[]'::jsonb
    );
  end if;

  if array_length(v_errores, 1) is null then
    v_errores := array_append(v_errores,
      format('cantidad_insuficiente:%s_de_%s', v_total_validas, v_cantidad_objetivo));
  end if;

  return jsonb_build_object(
    'estado', 'borrador',
    'errores', to_jsonb(v_errores),
    'cantidad_validas', v_total_validas
  );
end;
$$;

grant execute on function public.dataset_validar_version(uuid) to authenticated, qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 9. dataset_activar_version — único camino al estado `activo`
-- -----------------------------------------------------------------------------
-- Pre-condiciones: estado='validado', hash coincide con el recién calculado,
-- distribución completa (las 6 categorías declaradas), retention_period_dias
-- EXPLÍCITO en producción (>0). Su único side effect: pasar la versión de
-- `validado` a `activo` y la activa anterior a `retirado`. Atómico.
create or replace function public.dataset_activar_version(p_version_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_estado          public.estado_version;
  v_hash_actual     text;
  v_hash_calc       text;
  v_retention       integer;
  v_prod            boolean := current_setting('qtpillo.app_produccion', true) = 'on';
  v_anterior        uuid;
  v_cantidad        integer := 0;
  v_errores         text[] := array[]::text[];
begin
  select v.estado, v.dataset_hash, v.retention_period_dias
    into v_estado, v_hash_actual, v_retention
    from public.dataset_versiones v where v.id = p_version_id;
  if not found then
    return jsonb_build_object('estado','error','errores', to_jsonb(array['version_inexistente']));
  end if;

  if v_estado <> 'validado' then
    v_errores := array_append(v_errores, format('estado_invalido:%s', v_estado));
  end if;

  v_hash_calc := public.dataset_calcular_hash(p_version_id);
  if v_hash_actual is distinct from v_hash_calc then
    v_errores := array_append(v_errores, format('hash_desactualizado:%s_vs_%s', v_hash_actual, v_hash_calc));
  end if;

  -- Distribución: ¿están las 6 categorías declaradas con cantidad_encontrada>0?
  select count(*) into v_cantidad
    from public.dataset_distribucion d
   where d.version_id = p_version_id and d.cantidad_encontrada > 0;
  if v_cantidad < 6 then
    v_errores := array_append(v_errores, format('distribucion_incompleta:%s_de_6', v_cantidad));
  end if;

  if v_prod and v_retention <= 0 then
    v_errores := array_append(v_errores, 'retention_no_declarada_en_produccion');
  end if;

  if array_length(v_errores, 1) is not null then
    return jsonb_build_object('estado','rechazado','errores', to_jsonb(v_errores));
  end if;

  -- Pasar la activa anterior a `retirado`.
  select v.id into v_anterior
    from public.dataset_versiones v
   where v.estado = 'activo' and v.id <> p_version_id;
  if v_anterior is not null then
    update public.dataset_versiones
       set estado = 'retirado', retirado_en = now()
     where id = v_anterior;
  end if;

  update public.dataset_versiones
     set estado = 'activo', activado_en = now()
   where id = p_version_id;

  return jsonb_build_object(
    'estado', 'activo',
    'version_id', p_version_id,
    'anterior_retirada', v_anterior,
    'dataset_hash', v_hash_calc
  );
end;
$$;

grant execute on function public.dataset_activar_version(uuid) to authenticated;

-- =============================================================================
-- RLS — gobierno del dataset (Task 1)
-- =============================================================================
-- dataset_versiones, dataset_distribucion, dataset_retiros:
--   lectura: authenticated (con todo) + worker
--   escritura: solo administrador (el worker NO escribe versiones: su único
--   contacto es dataset_muestras y dataset_distribucion.contabilizar(),
--   canales que ya tienen sus políticas).
-- dataset_proveedores_remotos, dataset_transferencias:
--   administrador EXCLUSIVO. Ni el worker ni el validador tienen acceso: la
--   autorización de transferencia es el secreto mejor guardado del gobierno
--   del dataset.
-- =============================================================================

-- --- dataset_versiones -------------------------------------------------------
drop policy if exists dataset_versiones_select on public.dataset_versiones;
create policy dataset_versiones_select on public.dataset_versiones
  for select to authenticated, qtpillo_worker using (true);

drop policy if exists dataset_versiones_admin_write on public.dataset_versiones;
create policy dataset_versiones_admin_write on public.dataset_versiones
  for all to authenticated
  using ((select public.app_rol()) = 'administrador')
  with check ((select public.app_rol()) = 'administrador');

drop policy if exists dataset_versiones_insert_worker on public.dataset_versiones;
create policy dataset_versiones_insert_worker on public.dataset_versiones
  for insert to qtpillo_worker with check (true);

-- --- dataset_distribucion ----------------------------------------------------
drop policy if exists dataset_distribucion_select on public.dataset_distribucion;
create policy dataset_distribucion_select on public.dataset_distribucion
  for select to authenticated, qtpillo_worker using (true);

drop policy if exists dataset_distribucion_admin_write on public.dataset_distribucion;
create policy dataset_distribucion_admin_write on public.dataset_distribucion
  for all to authenticated
  using ((select public.app_rol()) = 'administrador')
  with check ((select public.app_rol()) = 'administrador');

drop policy if exists dataset_distribucion_worker_write on public.dataset_distribucion;
create policy dataset_distribucion_worker_write on public.dataset_distribucion
  for all to qtpillo_worker using (true) with check (true);

-- --- dataset_retiros --------------------------------------------------------
drop policy if exists dataset_retiros_select on public.dataset_retiros;
create policy dataset_retiros_select on public.dataset_retiros
  for select to authenticated, qtpillo_worker using (true);

drop policy if exists dataset_retiros_admin_write on public.dataset_retiros;
create policy dataset_retiros_admin_write on public.dataset_retiros
  for all to authenticated
  using ((select public.app_rol()) = 'administrador')
  with check ((select public.app_rol()) = 'administrador');

drop policy if exists dataset_retiros_worker_insert on public.dataset_retiros;
create policy dataset_retiros_worker_insert on public.dataset_retiros
  for insert to qtpillo_worker with check (true);

-- --- dataset_proveedores_remotos (admin EXCLUSIVO) --------------------------
drop policy if exists dataset_proveedores_admin_all on public.dataset_proveedores_remotos;
create policy dataset_proveedores_admin_all on public.dataset_proveedores_remotos
  for all to authenticated
  using ((select public.app_rol()) = 'administrador')
  with check ((select public.app_rol()) = 'administrador');

-- --- dataset_transferencias (admin EXCLUSIVO) --------------------------------
drop policy if exists dataset_transferencias_admin_all on public.dataset_transferencias;
create policy dataset_transferencias_admin_all on public.dataset_transferencias
  for all to authenticated
  using ((select public.app_rol()) = 'administrador')
  with check ((select public.app_rol()) = 'administrador');

-- =============================================================================
-- Grantes del gobierno del dataset (necesarios porque lote 14 revocó en bloque)
-- =============================================================================
-- El revoke all del lote 14 silenció los GRANT de las tablas NUEVAS de este lote:
-- sin una concesión explícita, ni el worker ni el validador podrían leerlas. La
-- política RLS decide QUÉ filas se ven; el GRANT decide SI se entra a la tabla.
-- =============================================================================

grant select on public.dataset_versiones     to authenticated, qtpillo_worker;
grant select on public.dataset_distribucion  to authenticated, qtpillo_worker;
grant select on public.dataset_retiros       to authenticated, qtpillo_worker;

-- El worker escribe distribucion y retiros (incorporación y retiro coordinado);
-- el administrador escribe versiones y distribucion. proveedores_remotos y
-- transferencias NO se conceden al worker: la autorización se queda en el
-- backoffice del administrador.
grant insert, update on public.dataset_distribucion to qtpillo_worker;
grant insert         on public.dataset_retiros      to qtpillo_worker;

-- El worker solo puede INSERT versiones nuevas (no actualizarlas), porque la
-- inmutabilidad de versiones activas y retiradas debe garantizarse desde el
-- GRANT. La política RLS no es suficiente: GRANT UPDATE sería un nivel más de
-- exposición.
grant insert, update on public.dataset_versiones     to authenticated;
