-- =============================================================================
-- QTPillo · lote 75 · gobierno atómico y auditable del corpus CNT
-- Fuente: Engram #6102 (CA-neurocnt-corpus-mecanismo) · plan #6107 ·
--         docs/arquitectura/decisiones.md (DA-17) · neurocnt.md · modelo-datos.md
-- Depende de: 04 (infracciones, infraccion_literales), 10 (auditoria_log),
--             13/14 (RLS y grants de los catálogos), 20 (seed de infracciones),
--             36 (app_es_administrador), 47 (definición vigente de
--             neurocnt_hijo_guardia), 41/49 (patrón de RPC atómica y solo RPC)
-- Idempotente: sí (add column if not exists, create or replace, drop ... if exists)
-- =============================================================================
-- Qué garantiza:
--   1. Retiro sin borrado: infraccion_literales.vigente y DELETE prohibido por
--      trigger ALWAYS, también para el owner.
--   2. Procedencia de la verificación: verificado_por + verificado_en +
--      verificacion_huella (SHA-256 de descripción+cita calculado por la base).
--      No existe verificación sin procedencia ni procedencia sin verificación.
--   3. Auditoría universal de cada INSERT/UPDATE efectivo del corpus, con actor,
--      acción, objeto, valores anterior/nuevo y referencia de publicación.
--   4. Una única vía humana de escritura: public.publicar_corpus_cnt(jsonb),
--      atómica y auditada; se revoca INSERT/UPDATE/DELETE directo y se eliminan
--      las políticas de escritura solo en estas dos tablas. SELECT no cambia.
--   5. Reaplicación inocua: fuera del contexto humano, una carga nunca deja
--      verificado=true, no reactiva un retiro y no reescribe una fila verificada.
--   6. Habilitación NeuroCNT: código vigente+verificado y literal vigente+verificado.
-- =============================================================================
begin;

-- -----------------------------------------------------------------------------
-- 1. Columnas de gobierno, procedencia y vigencia
-- -----------------------------------------------------------------------------
alter table public.infracciones
  add column if not exists verificado_por      uuid references public.perfiles(id),
  add column if not exists verificado_en       timestamptz,
  add column if not exists verificacion_huella text;

alter table public.infraccion_literales
  add column if not exists vigente             boolean not null default true,
  add column if not exists verificado_por      uuid references public.perfiles(id),
  add column if not exists verificado_en       timestamptz,
  add column if not exists verificacion_huella text;

comment on column public.infracciones.verificado_por is
  'QTPillo: identidad de quien verificó la descripción y la cita contra el texto oficial.';
comment on column public.infracciones.verificado_en is
  'QTPillo: instante del acto humano de verificación (reloj de la base).';
comment on column public.infracciones.verificacion_huella is
  'QTPillo: SHA-256 hexadecimal de la descripción y la fuente normativas exactas '
  'en el momento de verificar; la calcula la base, jamás el cliente.';
comment on column public.infraccion_literales.vigente is
  'QTPillo: un literal se retira marcándolo vigente=false; nunca se borra porque '
  'clasificaciones, decisiones y dataset_muestras lo referencian por FK compuesta.';
comment on column public.infraccion_literales.verificado_por is
  'QTPillo: identidad de quien verificó la descripción y la cita del literal.';
comment on column public.infraccion_literales.verificado_en is
  'QTPillo: instante del acto humano de verificación del literal.';
comment on column public.infraccion_literales.verificacion_huella is
  'QTPillo: SHA-256 hexadecimal de la descripción y la fuente normativas exactas '
  'del literal al verificar.';

-- -----------------------------------------------------------------------------
-- 2. Huella exacta, calculada por la base
-- -----------------------------------------------------------------------------
-- SHA-256 hexadecimal sobre la representación JSONB canónica de las claves
-- descripcion y fuente_normativa. La huella NO incluye código, literal, categoría,
-- cuantía ni ningún otro metadato: el CA fija su alcance a texto + cita.
create or replace function public.corpus_cnt_huella(p_descripcion text, p_fuente_normativa text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(
    extensions.digest(
      jsonb_build_object('descripcion', p_descripcion, 'fuente_normativa', p_fuente_normativa)::text,
      'sha256'),
    'hex');
$$;

comment on function public.corpus_cnt_huella(text, text) is
  'QTPillo: huella SHA-256 de la descripción y la cita exactas de una fila del corpus CNT. '
  'Determinística e inmutable: la calcula la base en el acto de verificación.';

revoke all on function public.corpus_cnt_huella(text, text) from public, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Auditoría de cada cambio efectivo (se instala antes de normalizar)
-- -----------------------------------------------------------------------------
create or replace function public.corpus_cnt_auditar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ref         uuid := nullif(current_setting('qtpillo.corpus_publicacion_id', true), '')::uuid;
  v_en          timestamptz := nullif(current_setting('qtpillo.corpus_publicacion_en', true), '')::timestamptz;
  v_actor_tipo  public.actor_tipo;
  v_actor_id    uuid;
  v_rol         text;
  v_accion      text;
  v_objeto_tipo text;
  v_clave       jsonb;
  v_columnas    jsonb;
  v_sesion      text;
begin
  -- Un UPDATE sin cambio efectivo no genera entrada.
  if tg_op = 'UPDATE' and to_jsonb(new) = to_jsonb(old) then
    return null;
  end if;

  if v_ref is not null then
    v_actor_tipo := 'administrador';
    v_actor_id   := auth.uid();
    v_rol        := 'administrador';
  else
    v_actor_tipo := 'sistema';
    v_actor_id   := null;
    v_rol        := current_user;
  end if;

  if tg_table_name = 'infracciones' then
    v_objeto_tipo := 'infraccion';
    v_accion := 'corpus_cnt.infraccion_' || (case when tg_op = 'INSERT' then 'insertada' else 'actualizada' end);
    v_clave  := jsonb_build_object('codigo', new.codigo);
  else
    v_objeto_tipo := 'infraccion_literal';
    v_accion := 'corpus_cnt.literal_' || (case when tg_op = 'INSERT' then 'insertado' else 'actualizado' end);
    v_clave  := jsonb_build_object('codigo_infraccion', new.codigo_infraccion, 'literal', new.literal);
  end if;

  if tg_op = 'INSERT' then
    select jsonb_object_agg(n.key, jsonb_build_object('anterior', null, 'nuevo', n.value))
      into v_columnas
      from jsonb_each(to_jsonb(new)) n;
  else
    select jsonb_object_agg(n.key, jsonb_build_object('anterior', o.value, 'nuevo', n.value))
      into v_columnas
      from jsonb_each(to_jsonb(new)) n
      join jsonb_each(to_jsonb(old)) o on o.key = n.key
     where n.value is distinct from o.value;
  end if;

  v_sesion := nullif(auth.jwt() ->> 'session_id', '');

  insert into public.auditoria_log
    (ocurrido_en, actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, resultado, detalle)
  values
    (coalesce(v_en, clock_timestamp()), v_actor_tipo, v_actor_id, v_rol, v_accion, v_objeto_tipo,
     null, 'ok',
     jsonb_build_object('publicacion_id', v_ref, 'clave', v_clave,
                        'columnas', v_columnas, 'sesion_id', v_sesion));
  return null;
end $$;

comment on function public.corpus_cnt_auditar() is
  'QTPillo: registra en auditoria_log cada INSERT/UPDATE efectivo del corpus CNT. '
  'En una publicación humana las filas comparten publicacion_id y ocurrido_en; fuera de '
  'ella el actor es sistema. Un UPDATE sin cambio no genera entrada.';

drop trigger if exists trg_corpus_cnt_auditar on public.infracciones;
create trigger trg_corpus_cnt_auditar
  after insert or update on public.infracciones
  for each row execute function public.corpus_cnt_auditar();

drop trigger if exists trg_corpus_cnt_auditar on public.infraccion_literales;
create trigger trg_corpus_cnt_auditar
  after insert or update on public.infraccion_literales
  for each row execute function public.corpus_cnt_auditar();

-- -----------------------------------------------------------------------------
-- 4. Normalización de la marca legacy anónima (queda auditada como sistema)
-- -----------------------------------------------------------------------------
-- La única marca verificada preexistente (C.24 literal e) no tiene procedencia y no
-- se hereda: queda pendiente de reverificación. Se ejecuta DESPUÉS de instalar la
-- auditoría y ANTES de la guardia, para que la guardia no revierta esta transición.
update public.infracciones
   set verificado = false,
       verificado_por = null,
       verificado_en = null,
       verificacion_huella = null
 where verificado
   and (verificado_por is null or verificado_en is null or verificacion_huella is null);

update public.infraccion_literales
   set verificado = false,
       verificado_por = null,
       verificado_en = null,
       verificacion_huella = null
 where verificado
   and (verificado_por is null or verificado_en is null or verificacion_huella is null);

-- -----------------------------------------------------------------------------
-- 5. Guardia universal: inmutabilidad, no borrado y reaplicación inocua
-- -----------------------------------------------------------------------------
create or replace function public.corpus_cnt_guardia()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_humano boolean := nullif(current_setting('qtpillo.corpus_publicacion_id', true), '') is not null;
begin
  if tg_op = 'DELETE' then
    raise exception using
      errcode = '55000',
      message = 'corpus_cnt_borrado_prohibido: una fila del corpus CNT se retira, nunca se borra';
  end if;

  if tg_op = 'UPDATE' then
    -- La clave natural y creado_en son inmutables en cualquier contexto.
    if tg_table_name = 'infracciones' then
      if new.codigo is distinct from old.codigo then
        raise exception using errcode = 'P0001',
          message = 'corpus_cnt_clave_inmutable: el codigo de una infraccion no cambia';
      end if;
    else
      if new.codigo_infraccion is distinct from old.codigo_infraccion
         or new.literal is distinct from old.literal then
        raise exception using errcode = 'P0001',
          message = 'corpus_cnt_clave_inmutable: la clave de un literal no cambia';
      end if;
    end if;
    if new.creado_en is distinct from old.creado_en then
      raise exception using errcode = 'P0001',
        message = 'corpus_cnt_clave_inmutable: creado_en no cambia';
    end if;

    if not v_humano then
      -- Una carga no reescribe una fila ya verificada: el intento se omite.
      if old.verificado then
        return old;
      end if;
      -- Una carga no reactiva un retiro.
      if old.vigente is false then
        new.vigente := false;
      end if;
      -- Una carga nunca deja verificado=true.
      new.verificado := false;
      new.verificado_por := null;
      new.verificado_en := null;
      new.verificacion_huella := null;
    end if;
  else
    if not v_humano then
      new.verificado := false;
      new.verificado_por := null;
      new.verificado_en := null;
      new.verificacion_huella := null;
    end if;
  end if;

  return new;
end $$;

comment on function public.corpus_cnt_guardia() is
  'QTPillo: protege infracciones e infraccion_literales. DELETE siempre falla (55000); '
  'clave natural y creado_en son inmutables; fuera de publicar_corpus_cnt una carga no '
  'verifica, no reactiva un retiro y no reescribe una fila verificada.';

drop trigger if exists trg_corpus_cnt_guardia on public.infracciones;
create trigger trg_corpus_cnt_guardia
  before insert or update or delete on public.infracciones
  for each row execute function public.corpus_cnt_guardia();
alter table public.infracciones enable always trigger trg_corpus_cnt_guardia;

drop trigger if exists trg_corpus_cnt_guardia on public.infraccion_literales;
create trigger trg_corpus_cnt_guardia
  before insert or update or delete on public.infraccion_literales
  for each row execute function public.corpus_cnt_guardia();
alter table public.infraccion_literales enable always trigger trg_corpus_cnt_guardia;

-- -----------------------------------------------------------------------------
-- 6. Invariantes declarativas: procedencia completa y huella vigente
-- -----------------------------------------------------------------------------
alter table public.infracciones drop constraint if exists infracciones_verificacion_coherente;
alter table public.infracciones add constraint infracciones_verificacion_coherente check (
  verificado = (verificado_por is not null and verificado_en is not null and verificacion_huella is not null));

alter table public.infracciones drop constraint if exists infracciones_huella_hex;
alter table public.infracciones add constraint infracciones_huella_hex check (
  verificacion_huella is null or verificacion_huella ~ '^[0-9a-f]{64}$');

alter table public.infracciones drop constraint if exists infracciones_huella_coherente;
alter table public.infracciones add constraint infracciones_huella_coherente check (
  not verificado or verificacion_huella = public.corpus_cnt_huella(descripcion, fuente_normativa));

alter table public.infraccion_literales drop constraint if exists infraccion_literales_verificacion_coherente;
alter table public.infraccion_literales add constraint infraccion_literales_verificacion_coherente check (
  verificado = (verificado_por is not null and verificado_en is not null and verificacion_huella is not null));

alter table public.infraccion_literales drop constraint if exists infraccion_literales_huella_hex;
alter table public.infraccion_literales add constraint infraccion_literales_huella_hex check (
  verificacion_huella is null or verificacion_huella ~ '^[0-9a-f]{64}$');

alter table public.infraccion_literales drop constraint if exists infraccion_literales_huella_coherente;
alter table public.infraccion_literales add constraint infraccion_literales_huella_coherente check (
  not verificado or verificacion_huella = public.corpus_cnt_huella(descripcion, fuente_normativa));

-- -----------------------------------------------------------------------------
-- 7. Vía humana única: publicar_corpus_cnt(jsonb)
-- -----------------------------------------------------------------------------
create or replace function public.publicar_corpus_cnt(p_cambios jsonb)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_publicacion uuid := gen_random_uuid();
  v_en          timestamptz := clock_timestamp();
  v_elemento    jsonb;
  v_op          text;
  v_objeto      text;
  v_codigo      text;
  v_literal     text;
  v_objetivo    text;
  v_vistos      text[] := '{}';
  v_permitidas  text[];
  v_requeridas  text[];
  v_esperado    jsonb;
  v_nuevo       jsonb;
  v_actual      public.infracciones;
  v_actual_lit  public.infraccion_literales;
  v_descripcion text;
  v_fuente      text;
  v_vigente     boolean;
  v_verificado  boolean;
  v_por         uuid;
  v_cuando      timestamptz;
  v_huella      text;
  v_existe      boolean;
begin
  if not public.app_es_administrador() then
    raise exception using errcode = '42501',
      message = 'publicar_corpus_cnt_no_autorizado: solo una persona administradora publica el corpus CNT';
  end if;

  if p_cambios is null or jsonb_typeof(p_cambios) <> 'array' or jsonb_array_length(p_cambios) = 0 then
    raise exception using errcode = '22023',
      message = 'corpus_cnt_cambios_invalidos: se espera un arreglo JSON no vacio';
  end if;

  -- Serializa las publicaciones humanas del corpus: el corpus es pequeño y la
  -- consistencia jurídica prima sobre el throughput administrativo.
  perform pg_advisory_xact_lock(hashtext('qtpillo.corpus_cnt'));

  -- ── Fase 1: validar la forma completa del lote antes de tocar nada ──────────
  for v_elemento in select value from jsonb_array_elements(p_cambios) loop
    if jsonb_typeof(v_elemento) <> 'object' then
      raise exception using errcode = '22023',
        message = 'corpus_cnt_cambios_invalidos: cada elemento debe ser un objeto JSON';
    end if;

    v_op     := v_elemento ->> 'op';
    v_objeto := v_elemento ->> 'objeto';
    if v_op is null or v_op not in ('insertar', 'actualizar') then
      raise exception using errcode = '22023',
        message = 'corpus_cnt_operacion_invalida: op debe ser insertar o actualizar';
    end if;
    if v_objeto is null or v_objeto not in ('infraccion', 'literal') then
      raise exception using errcode = '22023',
        message = 'corpus_cnt_objeto_invalido: objeto debe ser infraccion o literal';
    end if;

    if v_objeto = 'infraccion' then
      v_codigo  := v_elemento ->> 'codigo';
      v_literal := null;
      if v_codigo is null then
        raise exception using errcode = '22023',
          message = 'corpus_cnt_cambios_invalidos: una infraccion exige codigo';
      end if;
    else
      v_codigo  := v_elemento ->> 'codigo_infraccion';
      v_literal := v_elemento ->> 'literal';
      if v_codigo is null or v_literal is null then
        raise exception using errcode = '22023',
          message = 'corpus_cnt_cambios_invalidos: un literal exige codigo_infraccion y literal';
      end if;
    end if;

    v_objetivo := v_objeto || ':' || v_codigo || ':' || coalesce(v_literal, '');
    if v_objetivo = any (v_vistos) then
      raise exception using errcode = '22023',
        message = format('corpus_cnt_objetivo_duplicado: %s aparece dos veces en el lote', v_objetivo);
    end if;
    v_vistos := v_vistos || v_objetivo;

    if v_op = 'insertar' and v_objeto = 'infraccion' then
      v_permitidas := array['op','objeto','codigo','descripcion','categoria','cuantia_smldv',
                            'articulo_cnt','inmoviliza','fuente_normativa','vigente','verificado'];
      v_requeridas := array['op','objeto','codigo','descripcion','categoria','cuantia_smldv',
                            'articulo_cnt','inmoviliza','fuente_normativa'];
    elsif v_op = 'insertar' and v_objeto = 'literal' then
      v_permitidas := array['op','objeto','codigo_infraccion','literal','descripcion',
                            'fuente_normativa','vigente','verificado'];
      v_requeridas := array['op','objeto','codigo_infraccion','literal','descripcion','fuente_normativa'];
    elsif v_op = 'actualizar' and v_objeto = 'infraccion' then
      v_permitidas := array['op','objeto','codigo','esperado','nuevo'];
      v_requeridas := array['op','objeto','codigo','esperado','nuevo'];
    else
      v_permitidas := array['op','objeto','codigo_infraccion','literal','esperado','nuevo'];
      v_requeridas := array['op','objeto','codigo_infraccion','literal','esperado','nuevo'];
    end if;

    if exists (select 1 from jsonb_object_keys(v_elemento) k where k <> all (v_permitidas)) then
      raise exception using errcode = '22023',
        message = format('corpus_cnt_clave_desconocida: %s tiene claves no admitidas', v_objetivo);
    end if;
    if exists (select 1 from unnest(v_requeridas) r where not (v_elemento ? r)) then
      raise exception using errcode = '22023',
        message = format('corpus_cnt_campo_faltante: %s no trae todos los campos obligatorios', v_objetivo);
    end if;

    if v_op = 'actualizar' then
      v_esperado := v_elemento -> 'esperado';
      v_nuevo    := v_elemento -> 'nuevo';
      if jsonb_typeof(v_esperado) <> 'object' or jsonb_typeof(v_nuevo) <> 'object' then
        raise exception using errcode = '22023',
          message = format('corpus_cnt_cambios_invalidos: %s exige bloques esperado y nuevo', v_objetivo);
      end if;
      if exists (select 1 from jsonb_object_keys(v_esperado) k
                  where k <> all (array['descripcion','fuente_normativa','vigente','verificado']))
         or exists (select 1 from jsonb_object_keys(v_nuevo) k
                     where k <> all (array['descripcion','fuente_normativa','vigente','verificado']))
         or not (v_esperado ?& array['descripcion','fuente_normativa','vigente','verificado'])
         or not (v_nuevo ?& array['descripcion','fuente_normativa','vigente','verificado']) then
        raise exception using errcode = '22023',
          message = format('corpus_cnt_cambios_invalidos: %s exige exactamente descripcion, fuente_normativa, vigente y verificado', v_objetivo);
      end if;
      if jsonb_typeof(v_esperado -> 'vigente') <> 'boolean'
         or jsonb_typeof(v_nuevo -> 'vigente') <> 'boolean'
         or jsonb_typeof(v_esperado -> 'verificado') <> 'boolean'
         or jsonb_typeof(v_nuevo -> 'verificado') <> 'boolean' then
        raise exception using errcode = '22023',
          message = format('corpus_cnt_cambios_invalidos: %s exige vigente y verificado booleanos', v_objetivo);
      end if;
    else
      if v_elemento ? 'vigente' and jsonb_typeof(v_elemento -> 'vigente') <> 'boolean' then
        raise exception using errcode = '22023',
          message = format('corpus_cnt_cambios_invalidos: vigente de %s debe ser booleano', v_objetivo);
      end if;
      if v_elemento ? 'verificado' and jsonb_typeof(v_elemento -> 'verificado') <> 'boolean' then
        raise exception using errcode = '22023',
          message = format('corpus_cnt_cambios_invalidos: verificado de %s debe ser booleano', v_objetivo);
      end if;
    end if;

    if v_op = 'insertar' and v_objeto = 'literal' and not exists (
         select 1 from public.infracciones where codigo = v_codigo
         union all
         select 1 from jsonb_array_elements(p_cambios) e
          where e ->> 'op' = 'insertar' and e ->> 'objeto' = 'infraccion' and e ->> 'codigo' = v_codigo) then
      raise exception using errcode = '23503',
        message = format('corpus_cnt_codigo_inexistente: el literal %s no tiene infraccion %s', v_objetivo, v_codigo);
    end if;
  end loop;

  -- Contexto de publicación: los triggers de auditoría lo leen y lo comparten.
  perform set_config('qtpillo.corpus_publicacion_id', v_publicacion::text, true);
  perform set_config('qtpillo.corpus_publicacion_en', v_en::text, true);

  -- ── Fase 2: aplicar códigos antes que literales ────────────────────────────
  -- 2a. Insertar infracciones
  for v_elemento in
    select value from jsonb_array_elements(p_cambios)
     where value ->> 'op' = 'insertar' and value ->> 'objeto' = 'infraccion'
  loop
    v_codigo      := v_elemento ->> 'codigo';
    v_descripcion := v_elemento ->> 'descripcion';
    v_fuente      := v_elemento ->> 'fuente_normativa';
    v_vigente     := coalesce((v_elemento ->> 'vigente')::boolean, true);
    v_verificado  := coalesce((v_elemento ->> 'verificado')::boolean, false);
    v_por    := case when v_verificado then auth.uid() else null end;
    v_cuando := case when v_verificado then v_en else null end;
    v_huella := case when v_verificado then public.corpus_cnt_huella(v_descripcion, v_fuente) else null end;

    insert into public.infracciones
      (codigo, descripcion, categoria, cuantia_smldv, articulo_cnt, inmoviliza,
       fuente_normativa, vigente, verificado, verificado_por, verificado_en, verificacion_huella)
    values
      (v_codigo, v_descripcion, (v_elemento ->> 'categoria')::public.categoria_infraccion,
       (v_elemento ->> 'cuantia_smldv')::numeric, v_elemento ->> 'articulo_cnt',
       (v_elemento ->> 'inmoviliza')::boolean, v_fuente, v_vigente, v_verificado,
       v_por, v_cuando, v_huella);
  end loop;

  -- 2b. Insertar literales
  for v_elemento in
    select value from jsonb_array_elements(p_cambios)
     where value ->> 'op' = 'insertar' and value ->> 'objeto' = 'literal'
  loop
    v_codigo      := v_elemento ->> 'codigo_infraccion';
    v_literal     := v_elemento ->> 'literal';
    v_descripcion := v_elemento ->> 'descripcion';
    v_fuente      := v_elemento ->> 'fuente_normativa';
    v_vigente     := coalesce((v_elemento ->> 'vigente')::boolean, true);
    v_verificado  := coalesce((v_elemento ->> 'verificado')::boolean, false);
    v_por    := case when v_verificado then auth.uid() else null end;
    v_cuando := case when v_verificado then v_en else null end;
    v_huella := case when v_verificado then public.corpus_cnt_huella(v_descripcion, v_fuente) else null end;

    insert into public.infraccion_literales
      (codigo_infraccion, literal, descripcion, fuente_normativa, vigente, verificado,
       verificado_por, verificado_en, verificacion_huella)
    values
      (v_codigo, v_literal, v_descripcion, v_fuente, v_vigente, v_verificado,
       v_por, v_cuando, v_huella);
  end loop;

  -- 2c. Actualizar infracciones (bloqueo determinista por clave)
  for v_elemento in
    select value from jsonb_array_elements(p_cambios)
     where value ->> 'op' = 'actualizar' and value ->> 'objeto' = 'infraccion'
     order by value ->> 'codigo'
  loop
    v_codigo  := v_elemento ->> 'codigo';
    v_esperado := v_elemento -> 'esperado';
    v_nuevo    := v_elemento -> 'nuevo';

    select * into v_actual from public.infracciones where codigo = v_codigo for update;
    if not found then
      raise exception using errcode = 'P0002',
        message = format('corpus_cnt_objetivo_inexistente: no existe la infraccion %s', v_codigo);
    end if;

    if (v_actual.descripcion, v_actual.fuente_normativa, v_actual.vigente, v_actual.verificado)
       is distinct from
       (v_esperado ->> 'descripcion', v_esperado ->> 'fuente_normativa',
        (v_esperado ->> 'vigente')::boolean, (v_esperado ->> 'verificado')::boolean) then
      raise exception using errcode = '40001',
        message = format('corpus_cnt_conflicto_concurrencia: la infraccion %s cambio desde que se preparo la publicacion', v_codigo);
    end if;

    v_descripcion := v_nuevo ->> 'descripcion';
    v_fuente      := v_nuevo ->> 'fuente_normativa';
    v_vigente     := (v_nuevo ->> 'vigente')::boolean;
    v_verificado  := (v_nuevo ->> 'verificado')::boolean;

    if (v_descripcion, v_fuente, v_vigente, v_verificado)
       is not distinct from
       (v_actual.descripcion, v_actual.fuente_normativa, v_actual.vigente, v_actual.verificado) then
      raise exception using errcode = '22023',
        message = format('corpus_cnt_sin_cambios: la publicacion no modifica la infraccion %s', v_codigo);
    end if;

    if v_verificado then
      if v_actual.verificado
         and v_actual.descripcion = v_descripcion
         and v_actual.fuente_normativa = v_fuente then
        v_por := v_actual.verificado_por; v_cuando := v_actual.verificado_en; v_huella := v_actual.verificacion_huella;
      else
        v_por := auth.uid(); v_cuando := v_en; v_huella := public.corpus_cnt_huella(v_descripcion, v_fuente);
      end if;
    else
      v_por := null; v_cuando := null; v_huella := null;
    end if;

    update public.infracciones
       set descripcion = v_descripcion,
           fuente_normativa = v_fuente,
           vigente = v_vigente,
           verificado = v_verificado,
           verificado_por = v_por,
           verificado_en = v_cuando,
           verificacion_huella = v_huella
     where codigo = v_codigo;
  end loop;

  -- 2d. Actualizar literales
  for v_elemento in
    select value from jsonb_array_elements(p_cambios)
     where value ->> 'op' = 'actualizar' and value ->> 'objeto' = 'literal'
     order by value ->> 'codigo_infraccion', value ->> 'literal'
  loop
    v_codigo   := v_elemento ->> 'codigo_infraccion';
    v_literal  := v_elemento ->> 'literal';
    v_esperado := v_elemento -> 'esperado';
    v_nuevo    := v_elemento -> 'nuevo';

    select * into v_actual_lit
      from public.infraccion_literales
     where codigo_infraccion = v_codigo and literal = v_literal
       for update;
    if not found then
      raise exception using errcode = 'P0002',
        message = format('corpus_cnt_objetivo_inexistente: no existe el literal %s/%s', v_codigo, v_literal);
    end if;

    if (v_actual_lit.descripcion, v_actual_lit.fuente_normativa, v_actual_lit.vigente, v_actual_lit.verificado)
       is distinct from
       (v_esperado ->> 'descripcion', v_esperado ->> 'fuente_normativa',
        (v_esperado ->> 'vigente')::boolean, (v_esperado ->> 'verificado')::boolean) then
      raise exception using errcode = '40001',
        message = format('corpus_cnt_conflicto_concurrencia: el literal %s/%s cambio desde que se preparo la publicacion', v_codigo, v_literal);
    end if;

    v_descripcion := v_nuevo ->> 'descripcion';
    v_fuente      := v_nuevo ->> 'fuente_normativa';
    v_vigente     := (v_nuevo ->> 'vigente')::boolean;
    v_verificado  := (v_nuevo ->> 'verificado')::boolean;

    if (v_descripcion, v_fuente, v_vigente, v_verificado)
       is not distinct from
       (v_actual_lit.descripcion, v_actual_lit.fuente_normativa, v_actual_lit.vigente, v_actual_lit.verificado) then
      raise exception using errcode = '22023',
        message = format('corpus_cnt_sin_cambios: la publicacion no modifica el literal %s/%s', v_codigo, v_literal);
    end if;

    if v_verificado then
      if v_actual_lit.verificado
         and v_actual_lit.descripcion = v_descripcion
         and v_actual_lit.fuente_normativa = v_fuente then
        v_por := v_actual_lit.verificado_por; v_cuando := v_actual_lit.verificado_en; v_huella := v_actual_lit.verificacion_huella;
      else
        v_por := auth.uid(); v_cuando := v_en; v_huella := public.corpus_cnt_huella(v_descripcion, v_fuente);
      end if;
    else
      v_por := null; v_cuando := null; v_huella := null;
    end if;

    update public.infraccion_literales
       set descripcion = v_descripcion,
           fuente_normativa = v_fuente,
           vigente = v_vigente,
           verificado = v_verificado,
           verificado_por = v_por,
           verificado_en = v_cuando,
           verificacion_huella = v_huella
     where codigo_infraccion = v_codigo and literal = v_literal;
  end loop;

  -- El contexto no sobrevive a la llamada: dentro de la misma transacción, una
  -- escritura posterior no es un acto humano.
  perform set_config('qtpillo.corpus_publicacion_id', '', true);
  perform set_config('qtpillo.corpus_publicacion_en', '', true);

  return v_publicacion;
end $$;

comment on function public.publicar_corpus_cnt(jsonb) is
  'QTPillo: única vía humana de escritura del corpus CNT. Aplica el lote completo o nada, '
  'bajo advisory lock global, con validación en dos fases y comparación optimista de esperado. '
  'Errores: 42501 publicar_corpus_cnt_no_autorizado; 40001 corpus_cnt_conflicto_concurrencia; '
  '22023 corpus_cnt_cambios_invalidos | corpus_cnt_sin_cambios | corpus_cnt_clave_desconocida | '
  'corpus_cnt_campo_faltante | corpus_cnt_objetivo_duplicado | corpus_cnt_operacion_invalida | '
  'corpus_cnt_objeto_invalido; P0002 corpus_cnt_objetivo_inexistente; 23503 corpus_cnt_codigo_inexistente.';

revoke all on function public.publicar_corpus_cnt(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.publicar_corpus_cnt(jsonb) to authenticated;

-- -----------------------------------------------------------------------------
-- 8. ACL y RLS: solo lectura directa; la RPC es la única puerta de escritura
-- -----------------------------------------------------------------------------
revoke insert, update, delete on public.infracciones          from anon, authenticated, service_role, qtpillo_worker, qtpillo_api, qtpillo_simulador;
revoke insert, update, delete on public.infraccion_literales  from anon, authenticated, service_role, qtpillo_worker, qtpillo_api, qtpillo_simulador;

drop policy if exists infracciones_insert_admin        on public.infracciones;
drop policy if exists infracciones_update_admin        on public.infracciones;
drop policy if exists infraccion_literales_insert_admin on public.infraccion_literales;
drop policy if exists infraccion_literales_update_admin on public.infraccion_literales;

-- -----------------------------------------------------------------------------
-- 9. Habilitación NeuroCNT: literal vigente+verificado y código vigente+verificado.
--    Copia íntegra de la definición vigente (lote 47) con la única adición del
--    predicado de vigencia del literal. NO se parte de la versión del lote 28.
-- -----------------------------------------------------------------------------
create or replace function public.neurocnt_hijo_guardia() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_ejecucion uuid; v_padre uuid; v_estado text; v_extraccion uuid; v_eval uuid; v_otro uuid; cat public.hechos_catalogo; f public.fuentes_normativas; c public.clasificaciones;
begin
 if tg_op='UPDATE' and public.neurocnt_es_anonimizacion(tg_table_name,to_jsonb(old),to_jsonb(new)) then return new; end if;
 if tg_table_name='clasificaciones' and tg_op='UPDATE' then
  if old.fuente<>'neurocnt' then return new; end if;
 end if;
 if tg_op<>'INSERT' then raise exception 'neurocnt_resultado_inmutable'; end if;
 case tg_table_name
 when 'extraccion_evidencias','hechos_visuales' then v_extraccion:=new.extraccion_id;
 when 'hechos_evidencias' then select extraccion_id into v_extraccion from public.hechos_visuales where id=new.hecho_id;
 when 'consulta_resultados' then
   select q.ejecucion_id,q.estado::text into v_ejecucion,v_estado from public.consultas_normativas q where q.id=new.consulta_id for update;
 when 'evaluacion_hechos','evaluacion_consultas' then v_eval:=new.evaluacion_id;
 when 'clasificaciones' then
   if new.fuente<>'neurocnt' then return new; end if;
   v_eval:=new.evaluacion_normativa_id;
 when 'clasificacion_hechos','clasificacion_soportes_normativos' then
   select * into c from public.clasificaciones where id=new.clasificacion_id;
   if c.fuente is distinct from 'neurocnt'::public.fuente_clasificacion then raise exception 'neurocnt_candidata_requerida'; end if;
   v_eval:=c.evaluacion_normativa_id;
 end case;
 if v_extraccion is not null then select ejecucion_id,estado::text into v_ejecucion,v_estado from public.extracciones_visuales where id=v_extraccion for update; end if;
 if v_eval is not null then select ejecucion_id,estado::text into v_ejecucion,v_estado from public.evaluaciones_normativas where id=v_eval for update; end if;
 perform public.neurocnt_exigir_posesion(v_ejecucion);
 if v_estado is distinct from 'en_proceso' then raise exception 'neurocnt_padre_cerrado'; end if;
 case tg_table_name
 when 'extraccion_evidencias' then
   if not exists(select 1 from public.evidencias ev join public.neurocnt_ejecuciones e on e.reporte_id=ev.reporte_id where e.id=v_ejecucion and ev.id=new.evidencia_id and ev.tipo='redactada' and ev.purgado_en is null and ev.integridad_verificada_en is not null and ev.ancho_px>0 and ev.alto_px>0) then raise exception 'neurocnt_evidencia_no_procesable'; end if;
 when 'hechos_visuales' then
   select * into cat from public.hechos_catalogo where clave=new.clave and version=new.catalogo_version for share;
   if not found or not cat.activo then raise exception 'neurocnt_hecho_no_habilitado'; end if;
   if not new.indeterminado and ((cat.tipo_valor='texto' and new.valor_texto is null) or (cat.tipo_valor='numero' and new.valor_numero is null) or (cat.tipo_valor='booleano' and new.valor_booleano is null)) then raise exception 'neurocnt_tipo_hecho_invalido'; end if;
   if not new.indeterminado and cat.valores_permitidos is not null and not cat.valores_permitidos @> jsonb_build_array(coalesce(to_jsonb(new.valor_texto),to_jsonb(new.valor_numero),to_jsonb(new.valor_booleano))) then raise exception 'neurocnt_valor_hecho_invalido'; end if;
   if cat.cardinalidad='unico' and exists(select 1 from public.hechos_visuales where extraccion_id=new.extraccion_id and clave=new.clave) then raise exception 'neurocnt_hecho_duplicado'; end if;
   new.creado_en:=clock_timestamp();
 when 'hechos_evidencias' then
   if not exists(select 1 from public.extraccion_evidencias where extraccion_id=v_extraccion and evidencia_id=new.evidencia_id) then raise exception 'neurocnt_soporte_no_entregado'; end if;
 when 'consulta_resultados' then
   select s.* into f from public.fuentes_normativas s join public.consultas_normativas q on q.fuente_id=s.id where q.id=new.consulta_id;
   if not public.neurocnt_url_permitida(new.url_final,f.dominio,f.url_base) then raise exception 'neurocnt_url_final_no_permitida'; end if;
   if new.recuperado_en>clock_timestamp()+interval '1 second' or new.recuperado_en<(select creado_en from public.consultas_normativas where id=new.consulta_id)-interval '1 second' then raise exception 'neurocnt_fecha_recuperacion_invalida'; end if;
 when 'evaluacion_hechos' then
   if not exists(select 1 from public.hechos_visuales h join public.extracciones_visuales x on x.id=h.extraccion_id where h.id=new.hecho_id and x.ejecucion_id=v_ejecucion and x.estado='valida') then raise exception 'neurocnt_hecho_ajeno_o_invalido'; end if;
 when 'evaluacion_consultas' then
   if not exists(select 1 from public.consultas_normativas where id=new.consulta_id and ejecucion_id=v_ejecucion and estado in ('completada','sin_resultados')) then raise exception 'neurocnt_consulta_ajena_o_abierta'; end if;
 when 'clasificaciones' then
   if new.neurocnt_ejecucion_id is distinct from v_ejecucion or not exists(select 1 from public.evaluaciones_normativas where id=v_eval and modelo_id=new.modelo_id and prompt_version=new.prompt_version) then raise exception 'neurocnt_candidata_origen_invalido'; end if;
   if not exists(select 1 from public.infracciones where codigo=new.codigo_infraccion and vigente and verificado) or (new.literal is not null and not exists(select 1 from public.infraccion_literales where codigo_infraccion=new.codigo_infraccion and literal=new.literal and vigente and verificado)) then raise exception 'neurocnt_codigo_no_habilitado'; end if;
 when 'clasificacion_hechos' then
   if not exists(select 1 from public.evaluacion_hechos where evaluacion_id=v_eval and hecho_id=new.hecho_id) then raise exception 'neurocnt_hecho_no_entregado'; end if;
 when 'clasificacion_soportes_normativos' then
   if not exists(select 1 from public.evaluacion_consultas where evaluacion_id=v_eval and consulta_id=new.consulta_id) then raise exception 'neurocnt_fragmento_no_entregado'; end if;
 end case;
 return new;
end $$;

comment on function public.neurocnt_hijo_guardia() is
  'QTPillo: guardia de las salidas NeuroCNT. Habilitación (lote 75): un código solo admite '
  'clasificaciones nuevas si está vigente y verificado; un literal, además, si está vigente y '
  'verificado. Retirar no reinterpreta las clasificaciones históricas.';

-- -----------------------------------------------------------------------------
-- 10. Aserción final: la superficie de escritura quedó cerrada
-- -----------------------------------------------------------------------------
do $$
declare
  v text;
begin
  select string_agg(t.tabla || ':' || r.rol || ':' || p.priv, ', ' order by t.tabla, r.rol, p.priv)
    into v
    from unnest(array['public.infracciones', 'public.infraccion_literales']) as t(tabla)
   cross join unnest(array['anon', 'authenticated', 'service_role',
                           'qtpillo_worker', 'qtpillo_api', 'qtpillo_simulador']) as r(rol)
   cross join unnest(array['INSERT', 'UPDATE', 'DELETE']) as p(priv)
   where to_regrole(r.rol) is not null and pg_catalog.has_table_privilege(r.rol, t.tabla, p.priv);
  if v is not null then
    raise exception 'corpus_cnt_solo_rpc: privilegio de escritura inesperado (%)', v;
  end if;

  select string_agg(pol.schemaname || '.' || pol.tablename || ':' || pol.policyname, ', '
                    order by pol.schemaname, pol.tablename, pol.policyname)
    into v
    from pg_catalog.pg_policies pol
   where (pol.schemaname, pol.tablename) in (('public', 'infracciones'),
                                             ('public', 'infraccion_literales'))
     and pol.cmd <> 'SELECT';
  if v is not null then
    raise exception 'corpus_cnt_solo_rpc: politica de escritura inesperada (%)', v;
  end if;

  if not exists (
    select 1 from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'publicar_corpus_cnt'
       and p.prosecdef and pg_catalog.pg_get_userbyid(p.proowner) = 'postgres') then
    raise exception 'corpus_cnt_solo_rpc: publicar_corpus_cnt debe ser SECURITY DEFINER con owner postgres';
  end if;
end
$$;

commit;
