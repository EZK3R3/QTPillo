-- =============================================================================
-- QTPillo · lote 140 · retroalimentación del equipo sobre las sugerencias del sistema
-- Fuente: docs/arquitectura/modelo-datos.md (§5.7 decisión humana y retroalimentación) ·
--         docs/arquitectura/decisiones.md (DA-17 RPC auditada, DA-88 retroalimentación
--         append-only por RPC, lectura sin ids y valor del sistema copiado por el servidor) ·
--         packages/contracts/schemas/retroalimentacion_solicitud.v1.json y
--         retroalimentacion_expediente.v1.json · Ley 1581 de 2012 (retención)
-- Depende de: 02 (estado_reporte, tipo_vehiculo, decision_umbral, actor_tipo, accion_custodia),
--             03 (app_rol, app_es_validador, app_es_anonimo), 04 (infracciones,
--             infraccion_literales, modelos_ia), 06 (reportes, evidencias), 08 (analisis,
--             clasificaciones, vehiculos_reporte, contexto_reporte), 09 (antifraude.scores,
--             antifraude.senales_antifraude), 10 (auditoria_log, emitir_custodia), 14 y 31
--             (revoke por defecto y ACL de funciones), 28 (neurocnt_ejecuciones,
--             extracciones_visuales, hechos_catalogo, hechos_visuales), 96 (metadatos_captura),
--             116 comparador_vehiculo (vehiculos_reporte.color_obs y marca_obs: lo observado por el VLM)
-- Idempotente: sí (create type/table/index if not exists; create or replace con la misma
--              firma; drop trigger if exists + create; revoke y grant repetibles; sin datos)
-- =============================================================================
-- Qué garantiza:
--   1. public.retroalimentaciones guarda la opinión de una persona de validación o
--      administración sobre una sugerencia del sistema (placa, tipo, color, marca, vehículo
--      objetivo, infracción, hecho visual, autenticidad, señal, contexto u otro asunto). Es
--      append-only: una corrección es una fila nueva que nombra a la que reemplaza
--      (reemplaza_id único), y la vigente es la que nadie reemplazó.
--   2. Ningún rol de cliente ni de conexión tiene privilegios sobre la tabla, que no tiene
--      políticas: se escribe solo con registrar_retroalimentacion(p_solicitud) y se lee solo
--      con retroalimentaciones_reporte(p_reporte_id), dos RPC SECURITY DEFINER que solo
--      ejecuta authenticated y que comprueban dentro el rol.
--   3. registrar_retroalimentacion rechaza en este orden: 42501 retroalimentacion_no_autorizada
--      (sin sesión, sesión anónima o rol ciudadano); 22023 retroalimentacion_contrato_invalido
--      (la solicitud no es retroalimentacion_solicitud.v1: copia literal del esquema más su
--      réplica en retroalimentacion_solicitud_valida, que hace la misma comprobación donde
--      pg_jsonschema no existe); P0001 retroalimentacion_objetivo_invalido si el reporte no
--      existe; P0001 retroalimentacion_estado_invalido con el reporte recibido, en análisis o
--      purgado; P0001 retroalimentacion_autoevaluacion si quien opina es el autor; P0001
--      retroalimentacion_objetivo_invalido si el objetivo no existe, es de otro reporte o no
--      tiene la sugerencia que se evalúa; 22023 retroalimentacion_valor_invalido si el valor
--      corregido no está en el catálogo vigente (vigente, no aplica: la corrección registra la
--      verdad aunque hoy no se opere ese código) o no pertenece al reporte; P0001
--      retroalimentacion_desactualizada si reemplaza_id no nombra la vigente propia del mismo
--      campo y objetivo; P0001 retroalimentacion_limite pasadas 120 en 60 minutos.
--   4. El valor del sistema, la fuente, el modelo, la versión del prompt y el análisis los
--      copia el servidor del objetivo; la solicitud no los admite. En color y marca la sugerencia
--      es lo observado por el VLM (color_obs, marca_obs; fuente vlm, prompt
--      atributos_vehiculo.v1), nunca la ficha registral (color, marca, runt_snapshot). En placa no se copia la
--      placa leída: se guardan placa_distancia (distancia_edicion entre la leída y la
--      corregida) y placa_forma_valida (el OCR produjo una placa con forma colombiana).
--   5. Cada registro deja una fila retroalimentacion.registrada en auditoria_log con
--      {campo, veredicto, fuente}, sin placa ni comentario, y ningún evento de custodia: una
--      opinión no es evidencia ni decisión.
--   6. La lectura incluye la de todo el equipo, vigente y reemplazada, sin identificar a la
--      persona (es_propia distingue lo propio).
--   7. Al purgarse el reporte, trg_retroalimentacion_retencion anula la placa corregida, el
--      comentario y el valor del sistema del contexto (vía y barrio), marca anonimizado_en y
--      deja retencion_datos_anonimizados en la cadena; trg_retroalimentaciones_inmutable
--      rechaza cualquier otro UPDATE y todo DELETE.
-- =============================================================================
begin;
-- Un candado ocupado aborta la migración en 10 s en lugar de dejarla esperando detrás del
-- tráfico de producción.
set local lock_timeout = '10s';

-- -----------------------------------------------------------------------------
-- 1. Enums
-- -----------------------------------------------------------------------------
do $$
declare
  e record;
begin
  for e in
    select * from (values
      ('campo_retroalimentacion',     array['placa','tipo_vehiculo','color','marca',
                                            'vehiculo_objetivo','infraccion','hecho_visual',
                                            'evaluacion_autenticidad','senal','contexto','otro']),
      ('objetivo_retroalimentacion',  array['vehiculo','reporte','clasificacion','hecho',
                                            'score','senal']),
      ('veredicto_retroalimentacion', array['correcto','incorrecto','parcial','no_evaluable']),
      ('fuente_sugerencia',           array['ocr','analisis','declarado','dispositivo','vlm',
                                            'motor_reglas','neurocnt','neurocnt_percepcion',
                                            'pixelguard','contexto','sistema'])
    ) as v(nombre, etiquetas)
  loop
    if not exists (select 1 from pg_catalog.pg_type t
                     join pg_catalog.pg_namespace n on n.oid = t.typnamespace
                    where n.nspname = 'public' and t.typname = e.nombre) then
      execute format('create type public.%I as enum (%s)', e.nombre,
        (select string_agg(quote_literal(x), ', ') from unnest(e.etiquetas) as x));
    end if;
  end loop;
end
$$;

comment on type public.campo_retroalimentacion is
  'QTPillo: qué sugerencia del sistema evalúa una retroalimentación del equipo.';
comment on type public.objetivo_retroalimentacion is
  'QTPillo: fila sobre la que se opina (vehiculos_reporte, clasificaciones, hechos_visuales, '
  'antifraude.scores, una señal de una evidencia dentro de un score) o un dato del reporte.';
comment on type public.veredicto_retroalimentacion is
  'QTPillo: veredicto de la persona sobre la sugerencia.';
comment on type public.fuente_sugerencia is
  'QTPillo: quién hizo la sugerencia evaluada; la fija el servidor desde el objetivo.';

-- -----------------------------------------------------------------------------
-- 2. distancia_edicion — Levenshtein por carácter
-- -----------------------------------------------------------------------------
-- Mide cuánto se equivocó el OCR sin guardar la placa que leyó. fuzzystrmatch no forma
-- parte de las extensiones del proyecto; una placa tiene 6 caracteres, así que la versión
-- cuadrática en plpgsql basta.
create or replace function public.distancia_edicion(p_a text, p_b text)
returns integer
language plpgsql
immutable
strict
security invoker
set search_path = ''
as $$
declare
  n     integer := char_length(p_a);
  m     integer := char_length(p_b);
  prev  integer[];
  cur   integer[];
  i     integer;
  j     integer;
begin
  if n = 0 then return m; end if;
  if m = 0 then return n; end if;
  prev := array(select g from generate_series(0, m) as g);
  for i in 1..n loop
    cur := array[i];
    for j in 1..m loop
      cur := cur || least(prev[j + 1] + 1, cur[j] + 1,
                          prev[j] + case when substr(p_a, i, 1) = substr(p_b, j, 1) then 0 else 1 end);
    end loop;
    prev := cur;
  end loop;
  return prev[m + 1];
end;
$$;

comment on function public.distancia_edicion(text, text) is
  'QTPillo: distancia de edición (Levenshtein) entre dos textos, por carácter. La usa '
  'registrar_retroalimentacion para placa_distancia. Sin EXECUTE para clientes.';

-- -----------------------------------------------------------------------------
-- 3. retroalimentaciones
-- -----------------------------------------------------------------------------
create table if not exists public.retroalimentaciones (
  id                    uuid primary key default gen_random_uuid(),
  reporte_id            uuid not null references public.reportes(id),
  validador_id          uuid not null references auth.users(id),
  campo                 public.campo_retroalimentacion not null,
  objetivo_tipo         public.objetivo_retroalimentacion not null,
  objetivo_id           uuid,
  objetivo_clave        text,
  objetivo_evidencia_id uuid references public.evidencias(id),
  fuente                public.fuente_sugerencia not null,
  veredicto             public.veredicto_retroalimentacion not null,
  valor_sistema         jsonb,
  valor_corregido       jsonb,
  placa_distancia       smallint,
  placa_forma_valida    boolean,
  comentario            text,
  modelo_id             uuid references public.modelos_ia(id),
  prompt_version        text,
  analisis_id           uuid references public.analisis(id),
  reemplaza_id          uuid references public.retroalimentaciones(id),
  creado_en             timestamptz not null default clock_timestamp(),
  anonimizado_en        timestamptz,
  constraint retroalimentaciones_reemplaza_uq unique (reemplaza_id),
  constraint retroalimentaciones_reemplaza_distinta check (reemplaza_id is distinct from id),
  constraint retroalimentaciones_objetivo_forma check (
    (objetivo_tipo = 'reporte' and objetivo_id is null and objetivo_evidencia_id is null)
    or (objetivo_tipo = 'senal' and objetivo_id is not null and objetivo_clave is not null
        and objetivo_evidencia_id is not null)
    or (objetivo_tipo not in ('reporte', 'senal') and objetivo_id is not null
        and objetivo_clave is null and objetivo_evidencia_id is null)),
  constraint retroalimentaciones_objetivo_clave check (
    objetivo_clave is null or objetivo_clave ~ '^[a-z][a-z0-9_]{1,63}$'),
  constraint retroalimentaciones_comentario check (
    comentario is null or char_length(comentario) between 1 and 500),
  constraint retroalimentaciones_prompt check (
    prompt_version is null or char_length(prompt_version) between 1 and 120),
  -- La placa del sistema nunca se copia; las métricas de placa solo existen en placa.
  constraint retroalimentaciones_placa check (
    (campo = 'placa' and valor_sistema is null and fuente = 'ocr' and placa_forma_valida is not null
     and (placa_distancia is null or placa_distancia between 0 and 6))
    or (campo <> 'placa' and placa_distancia is null and placa_forma_valida is null)),
  constraint retroalimentaciones_valor_veredicto check (
    veredicto not in ('correcto', 'no_evaluable') or valor_corregido is null),
  constraint retroalimentaciones_valor_requerido check (
    veredicto not in ('incorrecto', 'parcial') or campo in ('senal', 'contexto')
    or valor_corregido is not null or anonimizado_en is not null),
  constraint retroalimentaciones_valor_objeto check (
    (valor_sistema is null or jsonb_typeof(valor_sistema) = 'object')
    and (valor_corregido is null or jsonb_typeof(valor_corregido) = 'object')),
  constraint retroalimentaciones_otro check (
    campo <> 'otro' or comentario is not null or anonimizado_en is not null),
  -- Una retroalimentación anonimizada ya no tiene placa corregida ni comentario.
  constraint retroalimentaciones_anonimizada check (
    anonimizado_en is null
    or (comentario is null and (valor_corregido is null or not valor_corregido ? 'placa')))
);

create index if not exists retroalimentaciones_reporte_idx
  on public.retroalimentaciones (reporte_id, creado_en, id);
create index if not exists retroalimentaciones_validador_idx
  on public.retroalimentaciones (validador_id, creado_en);
create index if not exists retroalimentaciones_objetivo_idx
  on public.retroalimentaciones (reporte_id, validador_id, campo, objetivo_tipo, objetivo_id);
-- Índices de las claves foráneas sin índice propio (borrados y joins del lado referenciado).
create index if not exists retroalimentaciones_analisis_idx
  on public.retroalimentaciones (analisis_id);
create index if not exists retroalimentaciones_modelo_idx
  on public.retroalimentaciones (modelo_id);
create index if not exists retroalimentaciones_evidencia_idx
  on public.retroalimentaciones (objetivo_evidencia_id);

comment on table public.retroalimentaciones is
  'QTPillo: opinión del equipo (validación o administración) sobre una sugerencia del sistema '
  'en un expediente. Append-only: corregir es registrar otra fila con reemplaza_id; la '
  'vigente es la que nadie reemplazó. Sin privilegios ni políticas para nadie: escribe '
  'registrar_retroalimentacion() y lee retroalimentaciones_reporte(). No emite custodia: '
  'una opinión no es evidencia ni decisión. La retención anula la placa corregida, el '
  'comentario y el contexto copiado al purgar el reporte.';
comment on column public.retroalimentaciones.validador_id is
  'Quien opina (auth.uid() de la sesión). Nunca sale de la base: la lectura devuelve '
  'es_propia.';
comment on column public.retroalimentaciones.objetivo_id is
  'Id de la fila objetivo según objetivo_tipo (sin FK porque el destino depende del tipo; lo '
  'comprueba registrar_retroalimentacion). En senal, el id del score que contiene la señal; '
  'null cuando el objetivo es el reporte.';
comment on column public.retroalimentaciones.valor_sistema is
  'Sugerencia del sistema copiada por el servidor al registrar. null en placa (la placa leída '
  'no se copia) y cuando el sistema no tenía valor.';
comment on column public.retroalimentaciones.placa_distancia is
  'Distancia de edición entre la placa leída por el OCR y la corregida (0 con veredicto '
  'correcto); null sin placa en alguno de los dos lados. Solo en placa.';
comment on column public.retroalimentaciones.placa_forma_valida is
  'Si el OCR produjo una placa con forma colombiana (^[A-Z]{3}[0-9]{2}[0-9A-Z]$). Solo en placa.';
comment on column public.retroalimentaciones.anonimizado_en is
  'Momento en que la retención anuló la placa corregida, el comentario y el contexto copiado.';

-- -----------------------------------------------------------------------------
-- 4. Inmutabilidad: solo la anonimización de la retención
-- -----------------------------------------------------------------------------
-- INSERT: la fecha la fija la base y nadie inserta una fila ya anonimizada.
-- UPDATE: solo el owner (la retención corre como él), con el reporte purgado, y
--         cambiando exactamente comentario -> null, la placa corregida -> null, el contexto
--         copiado -> null y anonimizado_en null -> ahora.
-- DELETE: nunca.
create or replace function public.retroalimentaciones_inmutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- current_user sería siempre el owner dentro de SECURITY DEFINER.
  v_rol      text := coalesce(nullif(current_setting('role', true), 'none'), session_user::text);
  v_campos   text[] := array['comentario', 'valor_corregido', 'valor_sistema', 'anonimizado_en'];
  v_corregido jsonb;
  v_sistema   jsonb;
begin
  if tg_op = 'INSERT' then
    if new.anonimizado_en is not null then
      raise exception 'retroalimentacion_inmutable: una retroalimentacion nace sin anonimizar';
    end if;
    new.creado_en := clock_timestamp();
    return new;
  end if;

  if tg_op = 'UPDATE' then
    -- Lo único que la retención cambia: la placa corregida y el contexto copiado.
    v_corregido := case when old.campo = 'placa' and old.valor_corregido ? 'placa' then null
                        else old.valor_corregido end;
    v_sistema   := case when old.campo = 'contexto' then null else old.valor_sistema end;
  end if;

  if tg_op = 'UPDATE'
     and v_rol = pg_catalog.pg_get_userbyid((select c.relowner from pg_catalog.pg_class c
                                              where c.oid = 'public.retroalimentaciones'::regclass))
     and old.anonimizado_en is null
     and new.anonimizado_en is not null
     and new.comentario is null
     and new.valor_corregido is not distinct from v_corregido
     and new.valor_sistema is not distinct from v_sistema
     and (to_jsonb(old) - v_campos) = (to_jsonb(new) - v_campos)
     and exists (select 1 from public.reportes r
                  where r.id = old.reporte_id and r.estado = 'purgado' and r.purgado_en is not null)
  then
    return new;
  end if;

  raise exception 'retroalimentacion_inmutable: la retroalimentacion es append-only; solo la retencion la anonimiza';
end;
$$;

comment on function public.retroalimentaciones_inmutable() is
  'QTPillo: append-only de retroalimentaciones. Fija creado_en al insertar y admite un único '
  'UPDATE: la anonimización de la retención (owner, reporte purgado, solo comentario, placa '
  'corregida, contexto copiado y anonimizado_en). Todo lo demás aborta con '
  'retroalimentacion_inmutable.';

drop trigger if exists trg_retroalimentaciones_inmutable on public.retroalimentaciones;
create trigger trg_retroalimentaciones_inmutable
  before insert or update or delete on public.retroalimentaciones
  for each row execute function public.retroalimentaciones_inmutable();

-- -----------------------------------------------------------------------------
-- 5. Retención: al purgarse el reporte
-- -----------------------------------------------------------------------------
-- Mismo patrón que trg_neurocnt_retencion: AFTER UPDATE OF estado sobre reportes, con la
-- constancia en la cadena de qué se anonimizó. La placa corregida es la placa de un
-- tercero; el comentario es texto libre; la vía y el barrio copiados del contexto se borran
-- igual que contexto_reporte en la purga.
create or replace function public.retroalimentacion_purgar_reporte()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  if new.estado <> 'purgado' or old.estado = 'purgado' then
    return new;
  end if;

  update public.retroalimentaciones r
     set comentario      = null,
         valor_corregido = case when r.campo = 'placa' and r.valor_corregido ? 'placa' then null
                                else r.valor_corregido end,
         valor_sistema   = case when r.campo = 'contexto' then null else r.valor_sistema end,
         anonimizado_en  = clock_timestamp()
   where r.reporte_id = new.id
     and r.anonimizado_en is null;
  get diagnostics v_n = row_count;

  if v_n > 0 then
    perform public.emitir_custodia(
      new.id, 'retencion_datos_anonimizados', 'sistema', null, 'reporte', new.id,
      jsonb_build_object('campos', jsonb_build_array('retroalimentacion_placa_corregida',
                                                     'retroalimentacion_comentario',
                                                     'retroalimentacion_contexto'),
                         'retroalimentaciones', v_n));
  end if;
  return new;
end;
$$;

comment on function public.retroalimentacion_purgar_reporte() is
  'QTPillo: trigger de retención de retroalimentaciones al purgar un reporte: anula placa '
  'corregida, comentario y contexto copiado y deja retencion_datos_anonimizados.';

drop trigger if exists trg_retroalimentacion_retencion on public.reportes;
create trigger trg_retroalimentacion_retencion
  after update of estado on public.reportes
  for each row execute function public.retroalimentacion_purgar_reporte();

-- -----------------------------------------------------------------------------
-- 6. retroalimentacion_solicitud_valida — la forma de retroalimentacion_solicitud.v1
-- -----------------------------------------------------------------------------
-- Réplica en SQL de la copia literal que registrar_retroalimentacion pasa a
-- json_matches_schema. En Supabase se aplican las dos; donde pg_jsonschema no existe (el
-- arnés local) esta es la que decide, de modo que un rechazo de contrato es 22023 en los dos
-- entornos. Cubre: propiedades exactas, version 1, uuids en minúscula, claves, enums,
-- comentario de 1 a 500, la forma de cada valor corregido y las combinaciones por objetivo,
-- veredicto y campo del allOf del esquema.
create or replace function public.retroalimentacion_solicitud_valida(p jsonb)
returns boolean
language plpgsql
immutable
security invoker
set search_path = ''
as $$
declare
  c_uuid  constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  c_clave constant text := '^[a-z][a-z0-9_]{1,63}$';
  v_campo text;
  v_tipo  text;
  v_ver   text;
  v_clave text;
  v_valor jsonb;
  v_forma text;
  v_n     integer;
  v_ok    boolean;
begin
  if p is null or jsonb_typeof(p) <> 'object' then
    return false;
  end if;
  select count(*) into v_n from jsonb_object_keys(p);
  if v_n <> 11 or not p ?& array['version', 'reporte_id', 'campo', 'objetivo_tipo', 'objetivo_id',
                                 'objetivo_clave', 'objetivo_evidencia_id', 'veredicto',
                                 'valor_corregido', 'comentario', 'reemplaza_id'] then
    return false;
  end if;

  -- Tipos de cada propiedad.
  if jsonb_typeof(p -> 'version') <> 'number' or (p -> 'version')::numeric <> 1 then
    return false;
  end if;
  if jsonb_typeof(p -> 'reporte_id') <> 'string' or p ->> 'reporte_id' !~ c_uuid then
    return false;
  end if;
  if not (jsonb_typeof(p -> 'objetivo_id') = 'null'
          or (jsonb_typeof(p -> 'objetivo_id') = 'string' and p ->> 'objetivo_id' ~ c_uuid))
     or not (jsonb_typeof(p -> 'objetivo_evidencia_id') = 'null'
          or (jsonb_typeof(p -> 'objetivo_evidencia_id') = 'string'
              and p ->> 'objetivo_evidencia_id' ~ c_uuid))
     or not (jsonb_typeof(p -> 'reemplaza_id') = 'null'
          or (jsonb_typeof(p -> 'reemplaza_id') = 'string' and p ->> 'reemplaza_id' ~ c_uuid))
     or not (jsonb_typeof(p -> 'objetivo_clave') = 'null'
          or (jsonb_typeof(p -> 'objetivo_clave') = 'string' and p ->> 'objetivo_clave' ~ c_clave))
     or not (jsonb_typeof(p -> 'comentario') = 'null'
          or (jsonb_typeof(p -> 'comentario') = 'string'
              and char_length(p ->> 'comentario') between 1 and 500)) then
    return false;
  end if;
  if jsonb_typeof(p -> 'campo') <> 'string' or jsonb_typeof(p -> 'objetivo_tipo') <> 'string'
     or jsonb_typeof(p -> 'veredicto') <> 'string' then
    return false;
  end if;
  v_campo := p ->> 'campo';
  v_tipo  := p ->> 'objetivo_tipo';
  v_ver   := p ->> 'veredicto';
  v_clave := p ->> 'objetivo_clave';
  if v_campo <> all (array['placa', 'tipo_vehiculo', 'color', 'marca', 'vehiculo_objetivo',
                           'infraccion', 'hecho_visual', 'evaluacion_autenticidad', 'senal',
                           'contexto', 'otro'])
     or v_tipo <> all (array['vehiculo', 'reporte', 'clasificacion', 'hecho', 'score', 'senal'])
     or v_ver <> all (array['correcto', 'incorrecto', 'parcial', 'no_evaluable']) then
    return false;
  end if;

  -- Forma del valor corregido: una de las definiciones del esquema, o null.
  v_valor := p -> 'valor_corregido';
  if jsonb_typeof(v_valor) = 'null' then
    v_forma := 'null';
  elsif jsonb_typeof(v_valor) <> 'object' then
    return false;
  else
    select count(*) into v_n from jsonb_object_keys(v_valor);
    if v_n = 2 and v_valor ?& array['codigo', 'literal'] then
      if jsonb_typeof(v_valor -> 'codigo') <> 'string'
         or v_valor ->> 'codigo' !~ '^[A-H][.][0-9]{2}$'
         or not (jsonb_typeof(v_valor -> 'literal') = 'null'
                 or (jsonb_typeof(v_valor -> 'literal') = 'string'
                     and v_valor ->> 'literal' ~ '^[a-z]$')) then
        return false;
      end if;
      v_forma := 'infraccion';
    elsif v_n <> 1 then
      return false;
    elsif v_valor ? 'placa' then
      if jsonb_typeof(v_valor -> 'placa') <> 'string'
         or v_valor ->> 'placa' !~ '^[A-Z]{3}[0-9]{2}[0-9A-Z]$' then
        return false;
      end if;
      v_forma := 'placa';
    elsif v_valor ? 'ilegible' then
      if v_valor -> 'ilegible' <> 'true'::jsonb then return false; end if;
      v_forma := 'ilegible';
    elsif v_valor ? 'tipo' then
      if jsonb_typeof(v_valor -> 'tipo') <> 'string'
         or v_valor ->> 'tipo' <> all (array['carro', 'moto', 'taxi', 'bus', 'camion',
                                             'bicicleta', 'otro']) then
        return false;
      end if;
      v_forma := 'tipo';
    elsif v_valor ? 'color' then
      if jsonb_typeof(v_valor -> 'color') <> 'string'
         or v_valor ->> 'color' <> all (array['blanco', 'negro', 'gris', 'plateado', 'rojo',
                                              'azul', 'verde', 'amarillo', 'naranja', 'marron',
                                              'beige', 'dorado', 'morado', 'otro']) then
        return false;
      end if;
      v_forma := 'color';
    elsif v_valor ? 'marca' then
      if jsonb_typeof(v_valor -> 'marca') <> 'string'
         or char_length(v_valor ->> 'marca') not between 2 and 30
         or v_valor ->> 'marca' !~ '^[A-Za-z0-9À-ÖØ-öø-ÿ][A-Za-z0-9À-ÖØ-öø-ÿ .-]{1,29}$' then
        return false;
      end if;
      v_forma := 'marca';
    elsif v_valor ? 'vehiculo_id' then
      if jsonb_typeof(v_valor -> 'vehiculo_id') <> 'string'
         or v_valor ->> 'vehiculo_id' !~ c_uuid then
        return false;
      end if;
      v_forma := 'vehiculo';
    elsif v_valor ? 'ninguno' then
      if v_valor -> 'ninguno' <> 'true'::jsonb then return false; end if;
      v_forma := 'ninguno';
    elsif v_valor ? 'valor' then
      if not ((jsonb_typeof(v_valor -> 'valor') = 'string'
               and char_length(v_valor ->> 'valor') between 1 and 200)
              or (jsonb_typeof(v_valor -> 'valor') = 'number'
                  and (v_valor -> 'valor')::numeric between 0 and 1000)
              or jsonb_typeof(v_valor -> 'valor') = 'boolean') then
        return false;
      end if;
      v_forma := 'hecho';
    elsif v_valor ? 'indeterminado' then
      if v_valor -> 'indeterminado' <> 'true'::jsonb then return false; end if;
      v_forma := 'indeterminado';
    elsif v_valor ? 'autenticidad' then
      if jsonb_typeof(v_valor -> 'autenticidad') <> 'string'
         or v_valor ->> 'autenticidad' <> all (array['autentica', 'manipulada',
                                                     'no_determinable']) then
        return false;
      end if;
      v_forma := 'autenticidad';
    else
      return false;
    end if;
  end if;

  -- Objetivo según su tipo.
  if v_tipo in ('vehiculo', 'clasificacion', 'hecho', 'score') then
    if jsonb_typeof(p -> 'objetivo_id') <> 'string' or v_clave is not null
       or jsonb_typeof(p -> 'objetivo_evidencia_id') <> 'null' then
      return false;
    end if;
  elsif v_tipo = 'senal' then
    if jsonb_typeof(p -> 'objetivo_id') <> 'string' or v_clave is null
       or jsonb_typeof(p -> 'objetivo_evidencia_id') <> 'string' then
      return false;
    end if;
  elsif jsonb_typeof(p -> 'objetivo_id') <> 'null'
        or jsonb_typeof(p -> 'objetivo_evidencia_id') <> 'null' then
    return false;
  end if;

  -- Veredicto y valor.
  if v_ver in ('correcto', 'no_evaluable') and v_forma <> 'null' then
    return false;
  end if;
  if v_ver in ('incorrecto', 'parcial') and v_campo not in ('senal', 'contexto')
     and v_forma = 'null' then
    return false;
  end if;

  -- Combinaciones por campo.
  v_ok := case v_campo
    when 'placa' then
      v_tipo = 'vehiculo' and v_forma in ('placa', 'ilegible', 'null')
    when 'tipo_vehiculo' then
      v_tipo in ('vehiculo', 'reporte') and v_ver in ('correcto', 'incorrecto', 'no_evaluable')
      and v_forma in ('tipo', 'null')
      and (v_tipo <> 'reporte' or coalesce(v_clave in ('declarado', 'dispositivo'), false))
    when 'color' then
      v_tipo = 'vehiculo' and v_ver in ('correcto', 'incorrecto', 'no_evaluable')
      and v_forma in ('color', 'null')
    when 'marca' then
      v_tipo = 'vehiculo' and v_ver in ('correcto', 'incorrecto', 'no_evaluable')
      and v_forma in ('marca', 'null')
    when 'vehiculo_objetivo' then
      v_tipo = 'vehiculo' and v_ver in ('correcto', 'incorrecto')
      and v_forma in ('vehiculo', 'ninguno', 'null')
    when 'infraccion' then
      v_tipo = 'clasificacion' and v_forma in ('infraccion', 'null')
    when 'hecho_visual' then
      v_tipo = 'hecho' and v_ver in ('correcto', 'incorrecto', 'no_evaluable')
      and v_forma in ('hecho', 'indeterminado', 'null')
    when 'evaluacion_autenticidad' then
      v_tipo = 'score' and v_ver in ('correcto', 'incorrecto', 'no_evaluable')
      and v_forma in ('autenticidad', 'null')
    when 'senal' then
      v_tipo = 'senal' and v_ver in ('correcto', 'incorrecto', 'no_evaluable') and v_forma = 'null'
    when 'contexto' then
      v_tipo = 'reporte' and coalesce(v_clave in ('via', 'clima', 'luz', 'barrio'), false)
      and v_ver in ('correcto', 'incorrecto', 'no_evaluable') and v_forma = 'null'
    when 'otro' then
      v_tipo = 'reporte' and v_clave is null and v_ver = 'no_evaluable' and v_forma = 'null'
      and jsonb_typeof(p -> 'comentario') = 'string'
    else false
  end;
  return coalesce(v_ok, false);
end;
$$;

comment on function public.retroalimentacion_solicitud_valida(jsonb) is
  'QTPillo: true si el JSON cumple retroalimentacion_solicitud.v1 (réplica en SQL de la copia '
  'literal del esquema, para que el contrato decida igual donde pg_jsonschema no existe). '
  'Sin EXECUTE para clientes.';

-- -----------------------------------------------------------------------------
-- 7. retroalimentacion_item — una fila en la forma de retroalimentacion_expediente.v1
-- -----------------------------------------------------------------------------
create or replace function public.retroalimentacion_item(p public.retroalimentaciones, p_uid uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'id',                    p.id,
    'campo',                 p.campo,
    'objetivo_tipo',         p.objetivo_tipo,
    'objetivo_id',           p.objetivo_id,
    'objetivo_clave',        p.objetivo_clave,
    'objetivo_evidencia_id', p.objetivo_evidencia_id,
    'fuente',                p.fuente,
    'veredicto',             p.veredicto,
    'valor_sistema',         p.valor_sistema,
    'valor_corregido',       p.valor_corregido,
    'placa_distancia',       p.placa_distancia,
    'placa_forma_valida',    p.placa_forma_valida,
    'comentario',            p.comentario,
    'es_propia',             p.validador_id is not distinct from p_uid,
    'vigente',               not exists (select 1 from public.retroalimentaciones x
                                          where x.reemplaza_id = p.id),
    'reemplaza_id',          p.reemplaza_id,
    'creado_en',             p.creado_en,
    'anonimizada',           p.anonimizado_en is not null)
$$;

comment on function public.retroalimentacion_item(public.retroalimentaciones, uuid) is
  'QTPillo: una retroalimentación como item de retroalimentacion_expediente.v1, con '
  'es_propia en lugar del id de la persona. Uso interno de las RPC; sin EXECUTE para clientes.';

-- -----------------------------------------------------------------------------
-- 8. registrar_retroalimentacion
-- -----------------------------------------------------------------------------
-- Errores, en este orden (design §3):
--   42501 retroalimentacion_no_autorizada     sin sesión, anónima o ciudadano
--   22023 retroalimentacion_contrato_invalido  no es retroalimentacion_solicitud.v1
--   P0001 retroalimentacion_objetivo_invalido  el reporte no existe
--   P0001 retroalimentacion_estado_invalido    reporte recibido, en_analisis o purgado
--   P0001 retroalimentacion_autoevaluacion     quien opina es el autor del reporte
--   P0001 retroalimentacion_objetivo_invalido  objetivo inexistente, de otro reporte o sin la
--                                              sugerencia que se evalúa
--   22023 retroalimentacion_valor_invalido     valor fuera del catálogo vigente o de otro reporte
--   P0001 retroalimentacion_desactualizada     reemplaza_id no nombra la vigente propia
--   P0001 retroalimentacion_limite             más de 120 en 60 minutos
-- Devuelve la fila creada como item de retroalimentacion_expediente.v1.
create or replace function public.registrar_retroalimentacion(p_solicitud jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid         uuid := (select auth.uid());
  v_rol         public.rol_usuario;
  v_reporte     public.reportes%rowtype;
  v_reporte_id  uuid;
  v_campo       public.campo_retroalimentacion;
  v_tipo        public.objetivo_retroalimentacion;
  v_veredicto   public.veredicto_retroalimentacion;
  v_objetivo    uuid;
  v_clave       text;
  v_evidencia   uuid;
  v_valor       jsonb;
  v_reemplaza   uuid;
  v_fuente      public.fuente_sugerencia;
  v_sistema     jsonb;
  v_modelo      uuid;
  v_prompt      text;
  v_analisis    uuid;
  v_placa       text;
  v_distancia   smallint;
  v_forma       boolean;
  v_texto       text;
  v_vigente     uuid;
  v_n           integer;
  v_veh         public.vehiculos_reporte%rowtype;
  v_cla         public.clasificaciones%rowtype;
  v_hecho       public.hechos_visuales%rowtype;
  v_catalogo    public.hechos_catalogo%rowtype;
  v_score       antifraude.scores%rowtype;
  v_senal       antifraude.senales_antifraude%rowtype;
  v_ctx         public.contexto_reporte%rowtype;
  v_fila        public.retroalimentaciones%rowtype;
begin
  -- 1) Rol: validación o administración con cuenta.
  v_rol := public.app_rol();
  if v_uid is null or public.app_es_anonimo() or v_rol is null
     or v_rol not in ('validador', 'administrador') then
    raise exception using errcode = '42501',
      message = 'retroalimentacion_no_autorizada: la retroalimentacion es de validacion y administracion con cuenta';
  end if;

  -- 2) Contrato: copia literal de retroalimentacion_solicitud.v1 y su réplica en SQL.
  if p_solicitud is null
     or not extensions.json_matches_schema('{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/retroalimentacion_solicitud.v1.json","title":"retroalimentacion_solicitud.v1","description":"Opinión de una persona de validación o administración sobre una sugerencia del sistema en un expediente: argumento p_solicitud de public.registrar_retroalimentacion(jsonb), que la valida con la copia literal de este esquema. Identifica el reporte, el campo, el objetivo (objetivo_tipo con objetivo_id, objetivo_clave y objetivo_evidencia_id según el tipo) y el veredicto; con incorrecto o parcial lleva el valor corregido (salvo senal y contexto, que no lo admiten), con correcto o no_evaluable el valor corregido es null. El valor del sistema, la fuente, el modelo, la versión del prompt y el análisis los copia el servidor del objetivo: la solicitud no los admite. La identidad de quien opina procede del JWT y nunca del cuerpo. Todas las propiedades son obligatorias; las que no aplican van en null.","type":"object","additionalProperties":false,"required":["version","reporte_id","campo","objetivo_tipo","objetivo_id","objetivo_clave","objetivo_evidencia_id","veredicto","valor_corregido","comentario","reemplaza_id"],"properties":{"version":{"type":"integer","const":1},"reporte_id":{"type":"string","minLength":36,"maxLength":36,"pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},"campo":{"description":"Qué se evalúa: la placa leída por el OCR, el tipo de vehículo (del análisis, el declarado o el del dispositivo), el color o la marca (solo cuando el sistema los propone), cuál es el vehículo objetivo, la infracción propuesta, un hecho visual de NeuroCNT, la evaluación de autenticidad de PixelGuard, una señal, el contexto del hecho u otro asunto (solo con comentario).","type":"string","enum":["placa","tipo_vehiculo","color","marca","vehiculo_objetivo","infraccion","hecho_visual","evaluacion_autenticidad","senal","contexto","otro"]},"objetivo_tipo":{"description":"Fila sobre la que se opina: vehiculo (public.vehiculos_reporte), clasificacion (public.clasificaciones), hecho (public.hechos_visuales), score (antifraude.scores), senal (una señal de una evidencia dentro de un score) o reporte (un dato del propio reporte, nombrado por objetivo_clave).","type":"string","enum":["vehiculo","reporte","clasificacion","hecho","score","senal"]},"objetivo_id":{"description":"Id de la fila objetivo; en senal, el id del score que contiene la señal; null cuando el objetivo es el reporte.","anyOf":[{"type":"string","minLength":36,"maxLength":36,"pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},{"type":"null"}]},"objetivo_clave":{"description":"En reporte: el dato del reporte (declarado o dispositivo para tipo_vehiculo; via, clima, luz o barrio para contexto; null para otro). En senal: la clave de la señal. null en el resto.","anyOf":[{"type":"string","minLength":2,"maxLength":64,"pattern":"^[a-z][a-z0-9_]{1,63}$"},{"type":"null"}]},"objetivo_evidencia_id":{"description":"Solo en senal: la evidencia cuya señal se evalúa. null en el resto.","anyOf":[{"type":"string","minLength":36,"maxLength":36,"pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},{"type":"null"}]},"veredicto":{"type":"string","enum":["correcto","incorrecto","parcial","no_evaluable"]},"valor_corregido":{"description":"Lo que la persona afirma que debía ser; su forma depende del campo.","anyOf":[{"description":"Placa corregida, normalizada en mayúsculas sin espacios ni guion.","type":"object","additionalProperties":false,"required":["placa"],"properties":{"placa":{"type":"string","minLength":6,"maxLength":6,"pattern":"^[A-Z]{3}[0-9]{2}[0-9A-Z]$"}}},{"description":"La placa no se puede leer en la evidencia.","type":"object","additionalProperties":false,"required":["ilegible"],"properties":{"ilegible":{"type":"boolean","const":true}}},{"type":"object","additionalProperties":false,"required":["tipo"],"properties":{"tipo":{"type":"string","enum":["carro","moto","taxi","bus","camion","bicicleta","otro"]}}},{"type":"object","additionalProperties":false,"required":["color"],"properties":{"color":{"type":"string","enum":["blanco","negro","gris","plateado","rojo","azul","verde","amarillo","naranja","marron","beige","dorado","morado","otro"]}}},{"type":"object","additionalProperties":false,"required":["marca"],"properties":{"marca":{"type":"string","minLength":2,"maxLength":30,"pattern":"^[A-Za-z0-9À-ÖØ-öø-ÿ][A-Za-z0-9À-ÖØ-öø-ÿ .-]{1,29}$"}}},{"description":"El vehículo objetivo correcto: otro vehículo detectado en el mismo reporte.","type":"object","additionalProperties":false,"required":["vehiculo_id"],"properties":{"vehiculo_id":{"type":"string","minLength":36,"maxLength":36,"pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"}}},{"description":"Ninguno de los vehículos detectados es el objetivo.","type":"object","additionalProperties":false,"required":["ninguno"],"properties":{"ninguno":{"type":"boolean","const":true}}},{"description":"Código y literal del catálogo vigente (Res. 3027/2010); literal null si el código no tiene literales.","type":"object","additionalProperties":false,"required":["codigo","literal"],"properties":{"codigo":{"type":"string","minLength":4,"maxLength":4,"pattern":"^[A-H][.][0-9]{2}$"},"literal":{"anyOf":[{"type":"string","minLength":1,"maxLength":1,"pattern":"^[a-z]$"},{"type":"null"}]}}},{"description":"Valor del hecho según public.hechos_catalogo (texto de valores_permitidos, número o booleano); la base comprueba el tipo y los valores permitidos de la clave.","type":"object","additionalProperties":false,"required":["valor"],"properties":{"valor":{"anyOf":[{"type":"string","minLength":1,"maxLength":200},{"type":"number","minimum":0,"maximum":1000},{"type":"boolean"}]}}},{"description":"El hecho no se puede determinar con la evidencia.","type":"object","additionalProperties":false,"required":["indeterminado"],"properties":{"indeterminado":{"type":"boolean","const":true}}},{"type":"object","additionalProperties":false,"required":["autenticidad"],"properties":{"autenticidad":{"type":"string","enum":["autentica","manipulada","no_determinable"]}}},{"type":"null"}]},"comentario":{"description":"Nota opcional del equipo (obligatoria en otro). No se copia a la auditoría ni a la custodia y se anula al purgarse el reporte.","anyOf":[{"type":"string","minLength":1,"maxLength":500},{"type":"null"}]},"reemplaza_id":{"description":"Id de la retroalimentación vigente propia del mismo campo y objetivo que esta reemplaza; null si es la primera.","anyOf":[{"type":"string","minLength":36,"maxLength":36,"pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},{"type":"null"}]}},"allOf":[{"$comment":"Objetivos que son una fila: id obligatorio, sin clave ni evidencia.","if":{"required":["objetivo_tipo"],"properties":{"objetivo_tipo":{"enum":["vehiculo","clasificacion","hecho","score"]}}},"then":{"properties":{"objetivo_id":{"type":"string","minLength":36,"maxLength":36,"pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},"objetivo_clave":{"type":"null"},"objetivo_evidencia_id":{"type":"null"}}}},{"$comment":"Una señal: el score, la evidencia y la clave de la señal.","if":{"required":["objetivo_tipo"],"properties":{"objetivo_tipo":{"const":"senal"}}},"then":{"properties":{"objetivo_id":{"type":"string","minLength":36,"maxLength":36,"pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},"objetivo_clave":{"type":"string","minLength":2,"maxLength":64,"pattern":"^[a-z][a-z0-9_]{1,63}$"},"objetivo_evidencia_id":{"type":"string","minLength":36,"maxLength":36,"pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"}}}},{"$comment":"Un dato del reporte: sin id ni evidencia.","if":{"required":["objetivo_tipo"],"properties":{"objetivo_tipo":{"const":"reporte"}}},"then":{"properties":{"objetivo_id":{"type":"null"},"objetivo_evidencia_id":{"type":"null"}}}},{"$comment":"Con correcto o no_evaluable no hay valor corregido.","if":{"required":["veredicto"],"properties":{"veredicto":{"enum":["correcto","no_evaluable"]}}},"then":{"properties":{"valor_corregido":{"type":"null"}}}},{"$comment":"Con incorrecto o parcial el valor corregido es obligatorio, salvo en senal y contexto.","if":{"required":["veredicto","campo"],"properties":{"veredicto":{"enum":["incorrecto","parcial"]},"campo":{"not":{"enum":["senal","contexto"]}}}},"then":{"properties":{"valor_corregido":{"type":"object"}}}},{"if":{"required":["campo"],"properties":{"campo":{"const":"placa"}}},"then":{"properties":{"objetivo_tipo":{"const":"vehiculo"},"veredicto":{"enum":["correcto","incorrecto","parcial","no_evaluable"]},"valor_corregido":{"anyOf":[{"type":"object","required":["placa"]},{"type":"object","required":["ilegible"]},{"type":"null"}]}}}},{"if":{"required":["campo"],"properties":{"campo":{"const":"tipo_vehiculo"}}},"then":{"properties":{"objetivo_tipo":{"enum":["vehiculo","reporte"]},"veredicto":{"enum":["correcto","incorrecto","no_evaluable"]},"valor_corregido":{"anyOf":[{"type":"object","required":["tipo"]},{"type":"null"}]}},"allOf":[{"if":{"required":["objetivo_tipo"],"properties":{"objetivo_tipo":{"const":"reporte"}}},"then":{"properties":{"objetivo_clave":{"enum":["declarado","dispositivo"]}}}}]}},{"if":{"required":["campo"],"properties":{"campo":{"const":"color"}}},"then":{"properties":{"objetivo_tipo":{"const":"vehiculo"},"veredicto":{"enum":["correcto","incorrecto","no_evaluable"]},"valor_corregido":{"anyOf":[{"type":"object","required":["color"]},{"type":"null"}]}}}},{"if":{"required":["campo"],"properties":{"campo":{"const":"marca"}}},"then":{"properties":{"objetivo_tipo":{"const":"vehiculo"},"veredicto":{"enum":["correcto","incorrecto","no_evaluable"]},"valor_corregido":{"anyOf":[{"type":"object","required":["marca"]},{"type":"null"}]}}}},{"if":{"required":["campo"],"properties":{"campo":{"const":"vehiculo_objetivo"}}},"then":{"properties":{"objetivo_tipo":{"const":"vehiculo"},"veredicto":{"enum":["correcto","incorrecto"]},"valor_corregido":{"anyOf":[{"type":"object","required":["vehiculo_id"]},{"type":"object","required":["ninguno"]},{"type":"null"}]}}}},{"if":{"required":["campo"],"properties":{"campo":{"const":"infraccion"}}},"then":{"properties":{"objetivo_tipo":{"const":"clasificacion"},"veredicto":{"enum":["correcto","incorrecto","parcial","no_evaluable"]},"valor_corregido":{"anyOf":[{"type":"object","required":["codigo"]},{"type":"null"}]}}}},{"if":{"required":["campo"],"properties":{"campo":{"const":"hecho_visual"}}},"then":{"properties":{"objetivo_tipo":{"const":"hecho"},"veredicto":{"enum":["correcto","incorrecto","no_evaluable"]},"valor_corregido":{"anyOf":[{"type":"object","required":["valor"]},{"type":"object","required":["indeterminado"]},{"type":"null"}]}}}},{"if":{"required":["campo"],"properties":{"campo":{"const":"evaluacion_autenticidad"}}},"then":{"properties":{"objetivo_tipo":{"const":"score"},"veredicto":{"enum":["correcto","incorrecto","no_evaluable"]},"valor_corregido":{"anyOf":[{"type":"object","required":["autenticidad"]},{"type":"null"}]}}}},{"if":{"required":["campo"],"properties":{"campo":{"const":"senal"}}},"then":{"properties":{"objetivo_tipo":{"const":"senal"},"veredicto":{"enum":["correcto","incorrecto","no_evaluable"]},"valor_corregido":{"type":"null"}}}},{"if":{"required":["campo"],"properties":{"campo":{"const":"contexto"}}},"then":{"properties":{"objetivo_tipo":{"const":"reporte"},"objetivo_clave":{"enum":["via","clima","luz","barrio"]},"veredicto":{"enum":["correcto","incorrecto","no_evaluable"]},"valor_corregido":{"type":"null"}}}},{"if":{"required":["campo"],"properties":{"campo":{"const":"otro"}}},"then":{"properties":{"objetivo_tipo":{"const":"reporte"},"objetivo_clave":{"type":"null"},"veredicto":{"const":"no_evaluable"},"valor_corregido":{"type":"null"},"comentario":{"type":"string","minLength":1,"maxLength":500}}}}],"$defs":{"uuid":{"type":"string","minLength":36,"maxLength":36,"pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},"clave":{"type":"string","minLength":2,"maxLength":64,"pattern":"^[a-z][a-z0-9_]{1,63}$"},"valor_placa":{"description":"Placa corregida, normalizada en mayúsculas sin espacios ni guion.","type":"object","additionalProperties":false,"required":["placa"],"properties":{"placa":{"type":"string","minLength":6,"maxLength":6,"pattern":"^[A-Z]{3}[0-9]{2}[0-9A-Z]$"}}},"valor_ilegible":{"description":"La placa no se puede leer en la evidencia.","type":"object","additionalProperties":false,"required":["ilegible"],"properties":{"ilegible":{"type":"boolean","const":true}}},"valor_tipo":{"type":"object","additionalProperties":false,"required":["tipo"],"properties":{"tipo":{"type":"string","enum":["carro","moto","taxi","bus","camion","bicicleta","otro"]}}},"valor_color":{"type":"object","additionalProperties":false,"required":["color"],"properties":{"color":{"type":"string","enum":["blanco","negro","gris","plateado","rojo","azul","verde","amarillo","naranja","marron","beige","dorado","morado","otro"]}}},"valor_marca":{"type":"object","additionalProperties":false,"required":["marca"],"properties":{"marca":{"type":"string","minLength":2,"maxLength":30,"pattern":"^[A-Za-z0-9À-ÖØ-öø-ÿ][A-Za-z0-9À-ÖØ-öø-ÿ .-]{1,29}$"}}},"valor_vehiculo":{"description":"El vehículo objetivo correcto: otro vehículo detectado en el mismo reporte.","type":"object","additionalProperties":false,"required":["vehiculo_id"],"properties":{"vehiculo_id":{"type":"string","minLength":36,"maxLength":36,"pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"}}},"valor_ninguno":{"description":"Ninguno de los vehículos detectados es el objetivo.","type":"object","additionalProperties":false,"required":["ninguno"],"properties":{"ninguno":{"type":"boolean","const":true}}},"valor_infraccion":{"description":"Código y literal del catálogo vigente (Res. 3027/2010); literal null si el código no tiene literales.","type":"object","additionalProperties":false,"required":["codigo","literal"],"properties":{"codigo":{"type":"string","minLength":4,"maxLength":4,"pattern":"^[A-H][.][0-9]{2}$"},"literal":{"anyOf":[{"type":"string","minLength":1,"maxLength":1,"pattern":"^[a-z]$"},{"type":"null"}]}}},"valor_hecho":{"description":"Valor del hecho según public.hechos_catalogo (texto de valores_permitidos, número o booleano); la base comprueba el tipo y los valores permitidos de la clave.","type":"object","additionalProperties":false,"required":["valor"],"properties":{"valor":{"anyOf":[{"type":"string","minLength":1,"maxLength":200},{"type":"number","minimum":0,"maximum":1000},{"type":"boolean"}]}}},"valor_indeterminado":{"description":"El hecho no se puede determinar con la evidencia.","type":"object","additionalProperties":false,"required":["indeterminado"],"properties":{"indeterminado":{"type":"boolean","const":true}}},"valor_autenticidad":{"type":"object","additionalProperties":false,"required":["autenticidad"],"properties":{"autenticidad":{"type":"string","enum":["autentica","manipulada","no_determinable"]}}}}}'::json, p_solicitud::json)
     or not public.retroalimentacion_solicitud_valida(p_solicitud) then
    raise exception using errcode = '22023',
      message = 'retroalimentacion_contrato_invalido: la solicitud no cumple retroalimentacion_solicitud.v1';
  end if;

  v_reporte_id := (p_solicitud ->> 'reporte_id')::uuid;
  v_campo      := (p_solicitud ->> 'campo')::public.campo_retroalimentacion;
  v_tipo       := (p_solicitud ->> 'objetivo_tipo')::public.objetivo_retroalimentacion;
  v_veredicto  := (p_solicitud ->> 'veredicto')::public.veredicto_retroalimentacion;
  v_objetivo   := (p_solicitud ->> 'objetivo_id')::uuid;
  v_clave      := p_solicitud ->> 'objetivo_clave';
  v_evidencia  := (p_solicitud ->> 'objetivo_evidencia_id')::uuid;
  v_valor      := nullif(p_solicitud -> 'valor_corregido', 'null'::jsonb);
  v_reemplaza  := (p_solicitud ->> 'reemplaza_id')::uuid;

  -- 3) Reporte y estado. FOR SHARE: una purga concurrente espera a que esta fila exista
  --    (y la anonimiza) o esta llamada ve el reporte ya purgado.
  select * into v_reporte from public.reportes r where r.id = v_reporte_id for share;
  if not found then
    raise exception using errcode = 'P0001',
      message = 'retroalimentacion_objetivo_invalido: el reporte no existe';
  end if;
  if v_reporte.estado in ('recibido', 'en_analisis', 'purgado') then
    raise exception using errcode = 'P0001',
      message = 'retroalimentacion_estado_invalido: el reporte aun no tiene analisis o ya fue purgado';
  end if;

  -- 4) Autoría: nadie opina sobre su propio reporte.
  if v_reporte.autor_id = v_uid then
    raise exception using errcode = 'P0001',
      message = 'retroalimentacion_autoevaluacion: nadie opina sobre su propio reporte';
  end if;

  -- 5) Objetivo del mismo reporte, con la sugerencia que se evalúa. Aquí se resuelve
  --    también lo que copia el servidor: fuente, valor del sistema, modelo, prompt y análisis.
  if v_tipo = 'vehiculo' then
    select * into v_veh from public.vehiculos_reporte v
     where v.id = v_objetivo and v.reporte_id = v_reporte_id;
    if not found
       -- Color y marca: la sugerencia es lo OBSERVADO por el VLM (color_obs, marca_obs); color y
       -- marca son la ficha registral y nunca valen como valor del sistema.
       or (v_campo = 'color' and nullif(btrim(v_veh.color_obs), '') is null)
       or (v_campo = 'marca' and nullif(btrim(v_veh.marca_obs), '') is null)
       or (v_campo = 'vehiculo_objetivo' and not v_veh.es_objetivo) then
      raise exception using errcode = 'P0001',
        message = 'retroalimentacion_objetivo_invalido: el vehiculo no es de este reporte o no tiene la sugerencia';
    end if;
    case v_campo
      when 'placa' then
        v_fuente := 'ocr';
        v_modelo := v_veh.modelo_ocr_id;
        v_placa  := v_veh.placa;
      when 'tipo_vehiculo' then
        v_fuente  := 'analisis';
        v_sistema := case when v_veh.tipo_vehiculo is null then null
                          else jsonb_build_object('tipo', v_veh.tipo_vehiculo) end;
      when 'color' then
        v_fuente  := 'vlm';
        v_prompt  := 'atributos_vehiculo.v1';
        v_texto   := lower(btrim(v_veh.color_obs));
        v_sistema := jsonb_build_object('color',
                       case when v_texto = any (array['blanco', 'negro', 'gris', 'plateado', 'rojo',
                                                      'azul', 'verde', 'amarillo', 'naranja',
                                                      'marron', 'beige', 'dorado', 'morado'])
                            then v_texto else 'otro' end);
      when 'marca' then
        v_fuente  := 'vlm';
        v_prompt  := 'atributos_vehiculo.v1';
        v_texto   := btrim(v_veh.marca_obs);
        v_sistema := case when v_texto ~ '^[A-Za-z0-9À-ÖØ-öø-ÿ][A-Za-z0-9À-ÖØ-öø-ÿ .-]{1,29}$'
                          then jsonb_build_object('marca', v_texto) end;
      else -- vehiculo_objetivo
        v_fuente  := 'analisis';
        v_sistema := jsonb_build_object('vehiculo_id', v_veh.id);
    end case;

  elsif v_tipo = 'reporte' then
    if v_campo = 'tipo_vehiculo' and v_clave = 'declarado' then
      v_fuente  := 'declarado';
      v_sistema := case when v_reporte.tipo_vehiculo_declarado is null then null
                        else jsonb_build_object('tipo', v_reporte.tipo_vehiculo_declarado) end;
    elsif v_campo = 'tipo_vehiculo' then
      v_fuente  := 'dispositivo';
      v_texto   := v_reporte.metadatos_captura #>> '{objetivo,clase}';
      v_sistema := case v_texto
                     when 'car'        then jsonb_build_object('tipo', 'carro')
                     when 'truck'      then jsonb_build_object('tipo', 'camion')
                     when 'bus'        then jsonb_build_object('tipo', 'bus')
                     when 'motorcycle' then jsonb_build_object('tipo', 'moto')
                     when 'bicycle'    then jsonb_build_object('tipo', 'bicicleta')
                   end;
    elsif v_campo = 'contexto' then
      select * into v_ctx from public.contexto_reporte c where c.reporte_id = v_reporte_id;
      if not found then
        raise exception using errcode = 'P0001',
          message = 'retroalimentacion_objetivo_invalido: el reporte no tiene contexto calculado';
      end if;
      v_fuente := 'contexto';
      v_sistema := case v_clave
                     when 'via'    then case when nullif(btrim(v_ctx.direccion_aproximada), '') is not null
                                             then jsonb_build_object('valor', left(btrim(v_ctx.direccion_aproximada), 200)) end
                     when 'barrio' then case when nullif(btrim(v_ctx.barrio), '') is not null
                                             then jsonb_build_object('valor', left(btrim(v_ctx.barrio), 200)) end
                     when 'luz'    then case when v_ctx.posicion_sol is not null
                                             then jsonb_build_object('valor', v_ctx.posicion_sol) end
                     when 'clima'  then case when jsonb_typeof(v_ctx.clima -> 'weather_code') = 'number'
                                             then jsonb_build_object('valor', v_ctx.clima -> 'weather_code') end
                   end;
    else -- otro
      v_fuente := 'sistema';
    end if;

  elsif v_tipo = 'clasificacion' then
    select * into v_cla from public.clasificaciones c
     where c.id = v_objetivo and c.reporte_id = v_reporte_id and c.fuente <> 'humano';
    if not found then
      raise exception using errcode = 'P0001',
        message = 'retroalimentacion_objetivo_invalido: la clasificacion no es una propuesta del sistema en este reporte';
    end if;
    v_fuente   := v_cla.fuente::text::public.fuente_sugerencia;
    v_modelo   := v_cla.modelo_id;
    v_prompt   := v_cla.prompt_version;
    v_analisis := v_cla.analisis_id;
    v_sistema  := case when v_cla.codigo_infraccion is null then null
                       else jsonb_build_object('codigo', v_cla.codigo_infraccion,
                                               'literal', v_cla.literal) end;

  elsif v_tipo = 'hecho' then
    select h.* into v_hecho
      from public.hechos_visuales h
      join public.extracciones_visuales x on x.id = h.extraccion_id
      join public.neurocnt_ejecuciones e  on e.id = x.ejecucion_id
     where h.id = v_objetivo and e.reporte_id = v_reporte_id;
    if not found then
      raise exception using errcode = 'P0001',
        message = 'retroalimentacion_objetivo_invalido: el hecho visual no es de este reporte';
    end if;
    select x.modelo_id, x.prompt_version, e.analisis_id
      into v_modelo, v_prompt, v_analisis
      from public.extracciones_visuales x
      join public.neurocnt_ejecuciones e on e.id = x.ejecucion_id
     where x.id = v_hecho.extraccion_id;
    v_fuente  := 'neurocnt_percepcion';
    v_sistema := case when v_hecho.indeterminado then jsonb_build_object('indeterminado', true)
                      else jsonb_build_object('valor', coalesce(to_jsonb(v_hecho.valor_texto),
                                                                to_jsonb(v_hecho.valor_numero),
                                                                to_jsonb(v_hecho.valor_booleano))) end;

  elsif v_tipo = 'score' then
    select * into v_score from antifraude.scores s
     where s.id = v_objetivo and s.reporte_id = v_reporte_id;
    if not found then
      raise exception using errcode = 'P0001',
        message = 'retroalimentacion_objetivo_invalido: el score no es de este reporte';
    end if;
    v_fuente   := 'pixelguard';
    v_analisis := v_score.analisis_id;
    v_sistema  := jsonb_build_object('autenticidad', case v_score.decision_umbral
                                                       when 'aceptar'   then 'autentica'
                                                       when 'descartar' then 'manipulada'
                                                       else 'no_determinable' end);

  else -- senal
    select * into v_score from antifraude.scores s
     where s.id = v_objetivo and s.reporte_id = v_reporte_id;
    if found then
      select sa.* into v_senal
        from antifraude.senales_antifraude sa
        join public.evidencias ev on ev.id = sa.evidencia_id
       where sa.analisis_id = v_score.analisis_id
         and sa.evidencia_id = v_evidencia
         and sa.clave = v_clave
         and ev.reporte_id = v_reporte_id;
    end if;
    if v_score.id is null or v_senal.id is null then
      raise exception using errcode = 'P0001',
        message = 'retroalimentacion_objetivo_invalido: la senal no es de un score de este reporte';
    end if;
    v_fuente   := 'pixelguard';
    v_modelo   := v_senal.modelo_id;
    v_analisis := v_score.analisis_id;
    v_sistema  := case when v_senal.estado_evaluacion <> 'evaluada' then null
                       else jsonb_build_object('valor', coalesce(to_jsonb(v_senal.valor_bool),
                                                                 to_jsonb(v_senal.valor),
                                                                 to_jsonb(v_senal.puntaje))) end;
  end if;

  -- 6) Valor corregido contra los catálogos vigentes y el propio reporte.
  if v_valor is not null then
    if v_campo = 'infraccion' then
      if not exists (select 1 from public.infracciones i
                      where i.codigo = v_valor ->> 'codigo' and i.vigente)
         or (v_valor ->> 'literal' is not null
             and not exists (select 1 from public.infraccion_literales l
                              where l.codigo_infraccion = v_valor ->> 'codigo'
                                and l.literal = v_valor ->> 'literal'))
         or (v_valor ->> 'literal' is null
             and exists (select 1 from public.infraccion_literales l
                          where l.codigo_infraccion = v_valor ->> 'codigo')) then
        raise exception using errcode = '22023',
          message = 'retroalimentacion_valor_invalido: el codigo y el literal no estan en el catalogo vigente';
      end if;
    elsif v_campo = 'vehiculo_objetivo' and v_valor ? 'vehiculo_id' then
      if (v_valor ->> 'vehiculo_id')::uuid = v_veh.id
         or not exists (select 1 from public.vehiculos_reporte v
                         where v.id = (v_valor ->> 'vehiculo_id')::uuid
                           and v.reporte_id = v_reporte_id) then
        raise exception using errcode = '22023',
          message = 'retroalimentacion_valor_invalido: el vehiculo corregido no es otro vehiculo de este reporte';
      end if;
    elsif v_campo = 'hecho_visual' and v_valor ? 'valor' then
      select * into v_catalogo from public.hechos_catalogo hc
       where hc.clave = v_hecho.clave and hc.version = v_hecho.catalogo_version;
      v_texto := case v_catalogo.tipo_valor when 'texto' then 'string' when 'numero' then 'number'
                                            when 'booleano' then 'boolean' end;
      if jsonb_typeof(v_valor -> 'valor') is distinct from v_texto
         or (v_catalogo.valores_permitidos is not null
             and not v_catalogo.valores_permitidos @> jsonb_build_array(v_valor -> 'valor')) then
        raise exception using errcode = '22023',
          message = 'retroalimentacion_valor_invalido: el valor no esta en el catalogo del hecho';
      end if;
    end if;
  end if;

  -- 7) Candado por persona: serializa el límite y el reemplazo de la vigente propia.
  perform pg_advisory_xact_lock(hashtextextended('retroalimentacion:' || v_uid::text, 0));

  -- 8) Vigente propia del mismo campo y objetivo.
  select r.id into v_vigente
    from public.retroalimentaciones r
   where r.reporte_id = v_reporte_id
     and r.validador_id = v_uid
     and r.campo = v_campo
     and r.objetivo_tipo = v_tipo
     and r.objetivo_id is not distinct from v_objetivo
     and r.objetivo_clave is not distinct from v_clave
     and r.objetivo_evidencia_id is not distinct from v_evidencia
     and not exists (select 1 from public.retroalimentaciones x where x.reemplaza_id = r.id)
   order by r.creado_en desc, r.id desc
   limit 1;
  if v_reemplaza is distinct from v_vigente then
    raise exception using errcode = 'P0001',
      message = 'retroalimentacion_desactualizada: reemplaza_id debe nombrar la retroalimentacion vigente propia del mismo campo y objetivo';
  end if;

  -- 9) Límite: 120 por persona en 60 minutos.
  select count(*) into v_n
    from public.retroalimentaciones r
   where r.validador_id = v_uid
     and r.creado_en > clock_timestamp() - interval '60 minutes';
  if v_n >= 120 then
    raise exception using errcode = 'P0001',
      message = 'retroalimentacion_limite: maximo 120 retroalimentaciones por hora';
  end if;

  -- 10) Lo que calcula el servidor en placa: la diferencia, nunca la placa leída.
  if v_campo = 'placa' then
    v_forma := v_placa is not null and v_placa ~ '^[A-Z]{3}[0-9]{2}[0-9A-Z]$';
    v_distancia := case
                     when v_placa is null then null
                     when v_veredicto = 'correcto' then 0
                     when v_valor ? 'placa' then public.distancia_edicion(v_placa, v_valor ->> 'placa')
                   end;
  end if;

  -- 11) Inserción.
  insert into public.retroalimentaciones (
    reporte_id, validador_id, campo, objetivo_tipo, objetivo_id, objetivo_clave,
    objetivo_evidencia_id, fuente, veredicto, valor_sistema, valor_corregido, placa_distancia,
    placa_forma_valida, comentario, modelo_id, prompt_version, analisis_id, reemplaza_id)
  values (
    v_reporte_id, v_uid, v_campo, v_tipo, v_objetivo, v_clave,
    v_evidencia, v_fuente, v_veredicto, v_sistema, v_valor, v_distancia,
    v_forma, p_solicitud ->> 'comentario', v_modelo, v_prompt, v_analisis, v_reemplaza)
  returning * into v_fila;

  -- 12) Auditoría sin placa ni comentario; ninguna custodia.
  insert into public.auditoria_log (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id,
                                    reporte_id, resultado, detalle)
  values (case when v_rol = 'administrador' then 'administrador' else 'validador' end::public.actor_tipo,
          v_uid, v_rol::text, 'retroalimentacion.registrada', 'retroalimentacion', v_fila.id,
          v_reporte_id, 'ok',
          jsonb_build_object('campo', v_campo, 'veredicto', v_veredicto, 'fuente', v_fuente));

  return public.retroalimentacion_item(v_fila, v_uid);
end;
$$;

comment on function public.registrar_retroalimentacion(jsonb) is
  'QTPillo: registra la opinión de validación o administración (con cuenta) sobre una '
  'sugerencia del sistema (retroalimentacion_solicitud.v1) y devuelve la fila como item de '
  'retroalimentacion_expediente.v1. El servidor copia fuente, valor del sistema, modelo, '
  'prompt y análisis del objetivo; en placa guarda la distancia y la forma, no la placa leída. '
  'Errores: 42501 retroalimentacion_no_autorizada; 22023 retroalimentacion_contrato_invalido | '
  'retroalimentacion_valor_invalido; P0001 retroalimentacion_objetivo_invalido | '
  'retroalimentacion_estado_invalido | retroalimentacion_autoevaluacion | '
  'retroalimentacion_desactualizada | retroalimentacion_limite. Auditada '
  '(retroalimentacion.registrada) y sin custodia.';

-- -----------------------------------------------------------------------------
-- 9. retroalimentaciones_reporte
-- -----------------------------------------------------------------------------
create or replace function public.retroalimentaciones_reporte(p_reporte_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null or public.app_es_anonimo() or not public.app_es_validador() then
    raise exception using errcode = '42501',
      message = 'retroalimentacion_no_autorizada: la retroalimentacion es de validacion y administracion con cuenta';
  end if;
  if p_reporte_id is null then
    raise exception using errcode = 'P0001',
      message = 'retroalimentacion_objetivo_invalido: el reporte es obligatorio';
  end if;

  return jsonb_build_object(
    'version',     1,
    'reporte_id',  p_reporte_id,
    'generado_en', now(),
    'items',       coalesce((
      select jsonb_agg(public.retroalimentacion_item(r, v_uid) order by r.creado_en, r.id)
        from public.retroalimentaciones r
       where r.reporte_id = p_reporte_id
         and r.id in (select x.id from public.retroalimentaciones x
                       where x.reporte_id = p_reporte_id
                       order by x.creado_en, x.id
                       limit 2000)), '[]'::jsonb));
end;
$$;

comment on function public.retroalimentaciones_reporte(uuid) is
  'QTPillo: retroalimentacion_expediente.v1 de un reporte: la de todo el equipo, vigente y '
  'reemplazada, en orden de creación, sin identificar a la persona (es_propia). Solo '
  'validación y administración con cuenta (42501 retroalimentacion_no_autorizada).';

-- -----------------------------------------------------------------------------
-- 10. Privilegios: la tabla no se toca desde fuera; dos RPC para authenticated
-- -----------------------------------------------------------------------------
alter table public.retroalimentaciones enable row level security;
revoke all on table public.retroalimentaciones
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;

revoke all on function public.distancia_edicion(text, text)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.retroalimentacion_solicitud_valida(jsonb)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.retroalimentacion_item(public.retroalimentaciones, uuid)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.retroalimentaciones_inmutable()
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.retroalimentacion_purgar_reporte()
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.registrar_retroalimentacion(jsonb)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.retroalimentaciones_reporte(uuid)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;

grant execute on function public.registrar_retroalimentacion(jsonb) to authenticated;
grant execute on function public.retroalimentaciones_reporte(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 11. Comprobación final del estado
-- -----------------------------------------------------------------------------
do $$
declare
  v_rol  text;
  v_priv text;
  f      record;
begin
  if not exists (select 1 from pg_catalog.pg_class c
                  where c.oid = 'public.retroalimentaciones'::regclass and c.relrowsecurity) then
    raise exception 'lote_140: retroalimentaciones sin RLS';
  end if;
  if exists (select 1 from pg_catalog.pg_policies p
              where p.schemaname = 'public' and p.tablename = 'retroalimentaciones') then
    raise exception 'lote_140: retroalimentaciones no debe tener politicas';
  end if;
  foreach v_rol in array array['anon', 'authenticated', 'service_role', 'qtpillo_api',
                               'qtpillo_worker', 'qtpillo_simulador'] loop
    foreach v_priv in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
      if has_table_privilege(v_rol, 'public.retroalimentaciones', v_priv) then
        raise exception 'lote_140: % tiene % sobre retroalimentaciones', v_rol, v_priv;
      end if;
    end loop;
  end loop;

  for f in
    select * from (values
      ('public.registrar_retroalimentacion(jsonb)',                               true,  'v', array['authenticated']),
      ('public.retroalimentaciones_reporte(uuid)',                                true,  's', array['authenticated']),
      ('public.retroalimentacion_solicitud_valida(jsonb)',                        false, 'i', array[]::text[]),
      ('public.distancia_edicion(text,text)',                                     false, 'i', array[]::text[]),
      ('public.retroalimentacion_item(public.retroalimentaciones,uuid)',          false, 's', array[]::text[]),
      ('public.retroalimentaciones_inmutable()',                                  true,  'v', array[]::text[]),
      ('public.retroalimentacion_purgar_reporte()',                               true,  'v', array[]::text[])
    ) as v(firma, definer, volatilidad, roles)
  loop
    if not exists (select 1 from pg_catalog.pg_proc p
                    where p.oid = f.firma::regprocedure
                      and p.prosecdef = f.definer
                      and p.provolatile = f.volatilidad
                      and p.proconfig = array['search_path=""']) then
      raise exception 'lote_140: % no tiene security definer = %, volatilidad % y search_path vacio',
        f.firma, f.definer, f.volatilidad;
    end if;
    foreach v_rol in array array['anon', 'authenticated', 'service_role', 'qtpillo_api',
                                 'qtpillo_worker', 'qtpillo_simulador'] loop
      if has_function_privilege(v_rol, f.firma, 'EXECUTE') <> (v_rol = any (f.roles)) then
        raise exception 'lote_140: EXECUTE de % sobre % no es el esperado', v_rol, f.firma;
      end if;
    end loop;
  end loop;

  if (select count(*) from pg_catalog.pg_proc p
        join pg_catalog.pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'registrar_retroalimentacion') <> 1 then
    raise exception 'lote_140: registrar_retroalimentacion debe tener una sola firma';
  end if;
  if public.distancia_edicion('ABC12D', 'ABC120') <> 1
     or public.distancia_edicion('ABC12D', 'ABC12D') <> 0
     or public.distancia_edicion('', 'ABC') <> 3 then
    raise exception 'lote_140: distancia_edicion no es la de Levenshtein';
  end if;
  foreach v_rol in array array['trg_retroalimentaciones_inmutable'] loop
    if not exists (select 1 from pg_catalog.pg_trigger t
                    where t.tgrelid = 'public.retroalimentaciones'::regclass and t.tgname = v_rol) then
      raise exception 'lote_140: falta %', v_rol;
    end if;
  end loop;
  if not exists (select 1 from pg_catalog.pg_trigger t
                  where t.tgrelid = 'public.reportes'::regclass
                    and t.tgname = 'trg_retroalimentacion_retencion') then
    raise exception 'lote_140: falta trg_retroalimentacion_retencion';
  end if;
end
$$;

commit;
