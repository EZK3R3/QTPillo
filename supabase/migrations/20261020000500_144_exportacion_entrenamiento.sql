-- =============================================================================
-- QTPillo · lote 144 · exportación del dataset de entrenamiento
-- Fuente: docs/arquitectura/modelo-datos.md (§5.9 operación, §7.2 exportación) ·
--         docs/arquitectura/decisiones.md (DA-67 origen, DA-92 dataset en dos niveles sin fotos
--         ni placa en el reducido y seudónimo fuera de la base, DA-93 R2 con la red fuera de la
--         base, DA-94 exclusión) · packages/contracts/schemas/caso_entrenamiento.v1.json y
--         manifiesto_entrenamiento.v1.json · Ley 1581 de 2012 (retención y supresión)
-- Depende de: 04 (avisos_legales), 06 (reportes, evidencias), 08 (analisis, clasificaciones,
--             vehiculos_reporte, contexto_reporte), 09 (antifraude.scores,
--             antifraude.senales_antifraude), 10 (auditoria_log), 11 (decisiones), 28
--             (neurocnt_ejecuciones, extracciones_visuales, hechos_visuales), 116
--             comparador_vehiculo (vehiculos_reporte.color_obs y marca_obs), 140
--             (retroalimentaciones), 143 (aviso 2026-10-v4, entrenamiento_fotos_excluidas)
-- Idempotente: sí (create type/table/index if not exists; create or replace con la misma
--              firma; drop trigger if exists + create; revoke y grant repetibles; sin datos)
-- =============================================================================
-- Qué garantiza:
--   1. exportaciones_entrenamiento registra cada corrida del exportador (bucket, prefijo,
--      contrato, versión de la herramienta, totales y sha256 del manifiesto) y
--      casos_entrenamiento_exportados el estado de cada reporte en el dataset (nivel, huellas,
--      fotos, retiros). Las dos con RLS sin políticas ni privilegios: solo las funciones de
--      este lote las tocan, y solo qtpillo_worker (rol de conexión) las ejecuta; a cualquier
--      otro, 42501 exportacion_no_autorizada.
--   2. casos_entrenamiento_pendientes(p_limite) devuelve los reportes de origen real (el del
--      análisis del score vigente, DA-67), no purgados, de una ciudad, con decisión humana o
--      retroalimentación, sin retiro pendiente, cuya huella de materia difiere de la exportada.
--      Nivel completo si el aviso aceptado es 2026-10-v4 o posterior, las fotos no están
--      excluidas y hay al menos una redactada; si no, reducido.
--   3. La materia es caso_entrenamiento.v1 sin schema_version, seudónimo, nivel ni fotos (los
--      pone el worker) y sin ningún uuid: territorio (ciudad, comuna y barrio), contexto,
--      reporte, vehículos por posición (con el color y la marca observados en la imagen, nunca
--      los registrales), salidas del análisis vigente, retroalimentación
--      vigente (el vehículo corregido por su posición) y última decisión (las señales
--      booleanas como 1 o 0; la marca observada solo en el nivel completo), sin original,
--      coordenadas, dirección, relato, comentarios ni motivo. Solo en el nivel completo lleva
--      la placa (OCR y corregida) y las redactadas [{evidencia_id, orden, ruta, sha256}]; en el
--      reducido no hay placa en ninguna parte.
--   4. La purga de un reporte exportado pide su retiro total y la exclusión posterior de las
--      fotos de un caso exportado con fotos pide su retiro de fotos (trg_entrenamiento_retiro);
--      si la purga o la exclusión ocurren mientras el worker sube el caso, las pide
--      registrar_casos_exportados al registrarlo (lee el reporte FOR SHARE);
--      retiros_entrenamiento_pendientes() los lista y confirmar_retiros_entrenamiento() los
--      cierra. Retiradas las fotos, el caso vuelve a estar pendiente en el nivel reducido.
--   5. cerrar_exportacion_entrenamiento() fija estado, totales y manifiesto y deja
--      entrenamiento.exportacion en auditoria_log, sin ids de casos.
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
      ('nivel_entrenamiento',              array['completo', 'reducido']),
      ('estado_exportacion_entrenamiento', array['abierta', 'completada', 'fallida'])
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

comment on type public.nivel_entrenamiento is
  'QTPillo: nivel de un caso en el dataset (DA-92): completo con fotos redactadas y placa; '
  'reducido sin fotos, placa ni texto libre.';
comment on type public.estado_exportacion_entrenamiento is
  'QTPillo: estado de una corrida del exportador del dataset.';

-- -----------------------------------------------------------------------------
-- 2. Tablas
-- -----------------------------------------------------------------------------
create table if not exists public.exportaciones_entrenamiento (
  id                  uuid primary key default gen_random_uuid(),
  estado              public.estado_exportacion_entrenamiento not null default 'abierta',
  destino             text not null default 'r2',
  bucket              text not null,
  prefijo             text not null default '',
  contrato            text not null,
  herramienta_version text not null,
  casos_subidos       integer,
  casos_sin_cambios   integer,
  casos_con_error     integer,
  fotos_subidas       integer,
  fotos_borradas      integer,
  retiros_total       integer,
  retiros_fotos       integer,
  retiros             integer,
  manifiesto_sha256   text,
  iniciada_en         timestamptz not null default clock_timestamp(),
  terminada_en        timestamptz,
  constraint exportaciones_destino check (destino = 'r2'),
  constraint exportaciones_bucket check (bucket ~ '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$'),
  constraint exportaciones_prefijo check (char_length(prefijo) <= 200 and prefijo ~ '^[a-z0-9/_-]*$'
                                          and prefijo !~ '//'),
  constraint exportaciones_contrato check (contrato = 'caso_entrenamiento.v1'),
  constraint exportaciones_herramienta check (herramienta_version ~ '^[a-zA-Z0-9_.:/-]{1,120}$'),
  constraint exportaciones_totales check (
    coalesce(least(casos_subidos, casos_sin_cambios, casos_con_error, fotos_subidas, fotos_borradas,
                   retiros_total, retiros_fotos, retiros), 0) >= 0),
  constraint exportaciones_manifiesto check (manifiesto_sha256 is null or manifiesto_sha256 ~ '^[0-9a-f]{64}$'),
  constraint exportaciones_cierre check ((estado = 'abierta') = (terminada_en is null))
);

create index if not exists exportaciones_entrenamiento_estado_idx
  on public.exportaciones_entrenamiento (estado, iniciada_en);

comment on table public.exportaciones_entrenamiento is
  'QTPillo: corridas del exportador del dataset de entrenamiento a Cloudflare R2 (DA-92, DA-93). '
  'Sin ids de casos: los totales y el sha256 del manifiesto. Solo la escriben las funciones '
  'del lote 144, que ejecuta qtpillo_worker.';

create table if not exists public.casos_entrenamiento_exportados (
  reporte_id                 uuid primary key references public.reportes(id),
  nivel                      public.nivel_entrenamiento not null,
  huella_caso                text not null,
  huella_materia             text not null,
  fotos_exportadas           smallint not null default 0,
  primera_exportacion_id     uuid not null references public.exportaciones_entrenamiento(id),
  ultima_exportacion_id      uuid not null references public.exportaciones_entrenamiento(id),
  exportado_en               timestamptz not null default clock_timestamp(),
  retiro_solicitado_en       timestamptz,
  retiro_fotos_solicitado_en timestamptz,
  fotos_retiradas_en         timestamptz,
  retirado_en                timestamptz,
  constraint casos_entrenamiento_huella_caso check (huella_caso ~ '^[0-9a-f]{64}$'),
  constraint casos_entrenamiento_huella_materia check (huella_materia ~ '^[0-9a-f]{64}$'),
  constraint casos_entrenamiento_fotos check (
    fotos_exportadas between 0 and 3 and (nivel = 'completo' or fotos_exportadas = 0)),
  constraint casos_entrenamiento_retiro check (
    (retirado_en is null or retiro_solicitado_en is not null)
    and (fotos_retiradas_en is null or retiro_fotos_solicitado_en is not null))
);

create index if not exists casos_entrenamiento_primera_idx
  on public.casos_entrenamiento_exportados (primera_exportacion_id);
create index if not exists casos_entrenamiento_ultima_idx
  on public.casos_entrenamiento_exportados (ultima_exportacion_id);
create index if not exists casos_entrenamiento_retiros_idx
  on public.casos_entrenamiento_exportados (reporte_id)
  where (retiro_solicitado_en is not null and retirado_en is null)
     or (retiro_fotos_solicitado_en is not null and fotos_retiradas_en is null);

comment on table public.casos_entrenamiento_exportados is
  'QTPillo: un reporte en el dataset de entrenamiento: nivel y huellas de lo exportado (la de '
  'la materia decide si hay que volver a exportarlo), fotos subidas y retiros pedidos y '
  'confirmados (total por purga, de fotos por exclusión posterior).';

-- -----------------------------------------------------------------------------
-- 3. Guarda común: solo el rol de conexión del worker
-- -----------------------------------------------------------------------------
create or replace function public.exportacion_guarda()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  -- current_user sería siempre el owner dentro de SECURITY DEFINER.
  if coalesce(nullif(current_setting('role', true), 'none'), session_user::text) <> 'qtpillo_worker' then
    raise exception using errcode = '42501',
      message = 'exportacion_no_autorizada: la exportacion del dataset es del worker';
  end if;
end;
$$;

comment on function public.exportacion_guarda() is
  'QTPillo: 42501 exportacion_no_autorizada salvo para el rol de conexión qtpillo_worker. Uso '
  'interno de las funciones de exportación; sin EXECUTE para nadie.';

-- -----------------------------------------------------------------------------
-- 4. Nivel y materia de un caso
-- -----------------------------------------------------------------------------
-- Nivel completo: aviso aceptado 2026-10-v4 o posterior, fotos no excluidas y al menos una
-- redactada. Si no, reducido.
create or replace function public.caso_entrenamiento_nivel(p_reporte_id uuid)
returns public.nivel_entrenamiento
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_reporte public.reportes%rowtype;
  v_v4      timestamptz;
  v_desde   timestamptz;
begin
  select * into v_reporte from public.reportes r where r.id = p_reporte_id;
  select a.vigente_desde into v_v4 from public.avisos_legales a where a.version = '2026-10-v4';
  select a.vigente_desde into v_desde from public.avisos_legales a where a.id = v_reporte.aviso_legal_id;
  if not v_reporte.entrenamiento_fotos_excluidas
     and v_v4 is not null and v_desde is not null and v_desde >= v_v4
     and exists (select 1 from public.evidencias e
                  where e.reporte_id = p_reporte_id and e.tipo = 'redactada') then
    return 'completo';
  end if;
  return 'reducido';
end;
$$;

comment on function public.caso_entrenamiento_nivel(uuid) is
  'QTPillo: nivel de exportación de un reporte (DA-92). Uso interno; sin EXECUTE para nadie.';

-- materia = caso_entrenamiento.v1 sin schema_version, seudonimo, nivel ni fotos. Ningún
-- uuid: los vehículos se nombran por su posición y la retroalimentación sobre el vehículo
-- objetivo, por la posición del vehículo corregido.
create or replace function public.caso_entrenamiento_materia(p_reporte_id uuid, p_nivel public.nivel_entrenamiento)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  c_nombre constant text := '^[A-Za-z0-9À-ÖØ-öø-ÿ][A-Za-z0-9À-ÖØ-öø-ÿ .,''()/-]{0,119}$';
  c_marca  constant text := '^[A-Za-z0-9À-ÖØ-öø-ÿ][A-Za-z0-9À-ÖØ-öø-ÿ .-]{1,29}$';
  c_colores constant text[] := array['blanco', 'negro', 'gris', 'plateado', 'rojo', 'azul', 'verde',
                                     'amarillo', 'naranja', 'marron', 'beige', 'dorado', 'morado'];
  v_reporte  public.reportes%rowtype;
  v_ctx      public.contexto_reporte%rowtype;
  v_score    antifraude.scores%rowtype;
  v_aviso    text;
  v_objetivo public.vehiculos_reporte%rowtype;
  v_materia  jsonb;
  v_vehiculos jsonb;
  v_posiciones jsonb;
  v_extraccion uuid;
begin
  select * into v_reporte from public.reportes r where r.id = p_reporte_id;
  select * into v_ctx from public.contexto_reporte c where c.reporte_id = p_reporte_id;
  select * into v_score from antifraude.scores s where s.id = v_reporte.score_vigente_id;
  select a.version into v_aviso from public.avisos_legales a where a.id = v_reporte.aviso_legal_id;

  -- Vehículos por posición (orden de la evidencia, creación e id), hasta 20.
  with v as (
    select vr.*, e.orden as evidencia_orden,
           row_number() over (order by e.orden, vr.creado_en, vr.id) as posicion
      from public.vehiculos_reporte vr
      join public.evidencias e on e.id = vr.evidencia_id
     where vr.reporte_id = p_reporte_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'posicion',        v.posicion,
           'evidencia_orden', v.evidencia_orden,
           'es_objetivo',     v.es_objetivo,
           'tipo_vehiculo',   v.tipo_vehiculo,
           'bbox',            v.bbox,
           -- Lo observado en la imagen (color_obs, marca_obs), no la ficha registral.
           'color',           case when lower(btrim(v.color_obs)) = any (c_colores) then lower(btrim(v.color_obs))
                                   when v.color_obs is not null then 'otro' end,
           -- La marca es texto semilibre del VLM: solo en el nivel completo.
           'marca',           case when p_nivel = 'completo' and btrim(v.marca_obs) ~ c_marca
                                   then btrim(v.marca_obs) end)
           order by v.posicion) filter (where v.posicion <= 20), '[]'::jsonb),
         coalesce(jsonb_object_agg(v.id::text, v.posicion) filter (where v.posicion <= 20), '{}'::jsonb)
    into v_vehiculos, v_posiciones
    from v;

  select x.id into v_extraccion
    from public.extracciones_visuales x
    join public.neurocnt_ejecuciones ne on ne.id = x.ejecucion_id
   where ne.reporte_id = p_reporte_id and x.estado = 'valida'
   order by x.creado_en desc, x.id desc
   limit 1;

  v_materia := jsonb_build_object(
    'aviso_version', v_aviso,
    'territorio', jsonb_build_object(
      'ciudad_id', v_reporte.ciudad_id,
      'comuna',    case when btrim(v_ctx.comuna) ~ c_nombre then btrim(v_ctx.comuna) end,
      'barrio',    case when btrim(v_ctx.barrio) ~ c_nombre then btrim(v_ctx.barrio) end),
    'contexto', jsonb_build_object(
      'posicion_sol', v_ctx.posicion_sol,
      'es_dia_habil', v_ctx.es_dia_habil,
      'es_festivo',   v_ctx.es_festivo,
      'weather_code', case when jsonb_typeof(v_ctx.clima -> 'weather_code') = 'number'
                            and (v_ctx.clima ->> 'weather_code')::numeric between 0 and 99
                            and (v_ctx.clima ->> 'weather_code')::numeric = trunc((v_ctx.clima ->> 'weather_code')::numeric)
                           then (v_ctx.clima ->> 'weather_code')::integer end,
      'tipo_via',     case when v_ctx.osm_tags ->> 'highway' ~ '^[a-z_]{1,40}$'
                           then v_ctx.osm_tags ->> 'highway' end),
    'reporte', jsonb_build_object(
      'tipo_vehiculo_declarado', v_reporte.tipo_vehiculo_declarado,
      'origen_captura',          v_reporte.origen_captura),
    'vehiculos', v_vehiculos,
    'salidas', jsonb_build_object(
      'clasificaciones', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'fuente', c.fuente, 'codigo', c.codigo_infraccion, 'literal', c.literal,
                 'confianza', c.confianza,
                 'prompt_version', case when c.prompt_version ~ '^[a-zA-Z0-9_.:-]{1,120}$' then c.prompt_version end)
                 order by c.creado_en, c.id)
          from (select * from public.clasificaciones c0
                 where c0.reporte_id = p_reporte_id and c0.analisis_id = v_score.analisis_id
                   and c0.fuente <> 'humano'
                 order by c0.creado_en, c0.id limit 20) c), '[]'::jsonb),
      'score', case when v_score.id is null then null
                    else jsonb_build_object('score', v_score.score, 'banda', v_score.decision_umbral,
                                            'calibrado', coalesce((v_score.score_card ->> 'calibrado')::boolean, false)) end,
      'senales', coalesce((
        select jsonb_agg(jsonb_build_object('evidencia_orden', s.orden, 'clave', s.clave, 'valor', s.valor)
                         order by s.orden, s.clave)
          -- Una señal booleana viaja como 1 o 0: el contrato admite número o null.
          from (select e.orden, sa.clave,
                       coalesce(sa.valor, case sa.valor_bool when true then 1 when false then 0 end) as valor
                  from antifraude.senales_antifraude sa
                  join public.evidencias e on e.id = sa.evidencia_id
                 where sa.analisis_id = v_score.analisis_id
                 order by e.orden, sa.clave limit 200) s), '[]'::jsonb),
      'hechos', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'clave', h.clave,
                 'valor', case when h.indeterminado then null
                               when h.valor_texto is not null then
                                 case when h.valor_texto ~ '^[a-z0-9_]{1,60}$' then to_jsonb(h.valor_texto) end
                               else coalesce(to_jsonb(h.valor_numero), to_jsonb(h.valor_booleano)) end,
                 'indeterminado', h.indeterminado,
                 'confianza', h.confianza)
                 order by h.orden)
          from (select * from public.hechos_visuales h0
                 where h0.extraccion_id = v_extraccion
                   and h0.clave ~ '^[a-z][a-z_]*[.][a-z][a-z_]*$'
                 order by h0.orden limit 30) h), '[]'::jsonb)),
    'retroalimentacion', coalesce((
      select jsonb_agg(jsonb_build_object(
               'campo', r.campo, 'fuente', r.fuente,
               'clave', case when r.objetivo_clave ~ '^[a-z][a-z0-9_.]{1,63}$' then r.objetivo_clave end,
               'veredicto', r.veredicto,
               'valor_corregido',
                 case
                   when r.valor_corregido is null then null
                   when r.valor_corregido ? 'vehiculo_id' then
                     case when v_posiciones ? (r.valor_corregido ->> 'vehiculo_id')
                          then jsonb_build_object('vehiculo_posicion', v_posiciones -> (r.valor_corregido ->> 'vehiculo_id')) end
                   when r.valor_corregido ? 'placa' then
                     case when p_nivel = 'completo' then r.valor_corregido end
                   -- La marca corregida es texto semilibre: como la observada, solo en completo.
                   when r.valor_corregido ? 'marca' then
                     case when p_nivel = 'completo' then r.valor_corregido end
                   when r.valor_corregido ? 'valor' then
                     case when jsonb_typeof(r.valor_corregido -> 'valor') <> 'string'
                            or r.valor_corregido ->> 'valor' ~ '^[a-z0-9_]{1,60}$' then r.valor_corregido end
                   else r.valor_corregido
                 end)
               order by r.creado_en, r.id)
        from (select * from public.retroalimentaciones r0
               where r0.reporte_id = p_reporte_id
                 and not exists (select 1 from public.retroalimentaciones x where x.reemplaza_id = r0.id)
               order by r0.creado_en, r0.id limit 200) r), '[]'::jsonb),
    'decision', (
      select jsonb_build_object('accion', d.accion, 'codigo_confirmado', d.codigo_confirmado,
                                'literal_confirmado', d.literal_confirmado,
                                'categoria_motivo', d.categoria_motivo)
        from public.decisiones d
       where d.reporte_id = p_reporte_id
       order by d.creado_en desc, d.id desc
       limit 1));

  if p_nivel = 'completo' then
    select * into v_objetivo from public.vehiculos_reporte v
     where v.reporte_id = p_reporte_id and v.es_objetivo;
    v_materia := v_materia || jsonb_build_object('placa', jsonb_build_object(
      'ocr',           v_objetivo.placa,
      'ocr_confianza', v_objetivo.placa_confianza,
      'ocr_legible',   v_objetivo.placa_legible,
      'corregida', (
        select r.valor_corregido
          from public.retroalimentaciones r
         where r.reporte_id = p_reporte_id
           and r.campo = 'placa'
           and r.objetivo_id = v_objetivo.id
           and r.valor_corregido is not null
           and not exists (select 1 from public.retroalimentaciones x where x.reemplaza_id = r.id)
         order by r.creado_en desc, r.id desc
         limit 1)));
  end if;
  return v_materia;
end;
$$;

comment on function public.caso_entrenamiento_materia(uuid, public.nivel_entrenamiento) is
  'QTPillo: materia de caso_entrenamiento.v1 de un reporte para un nivel, sin schema_version, '
  'seudónimo, nivel, fotos ni ningún uuid; la placa solo en el nivel completo. Uso interno; '
  'sin EXECUTE para nadie.';

-- -----------------------------------------------------------------------------
-- 5. Funciones del worker
-- -----------------------------------------------------------------------------
create or replace function public.abrir_exportacion_entrenamiento(
  p_bucket              text,
  p_prefijo             text,
  p_contrato            text,
  p_herramienta_version text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform public.exportacion_guarda();
  if p_contrato is distinct from 'caso_entrenamiento.v1' then
    raise exception using errcode = 'P0001',
      message = 'exportacion_contrato_invalido: el contrato de los casos es caso_entrenamiento.v1';
  end if;
  if p_bucket is null or p_bucket !~ '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$'
     or coalesce(p_prefijo, '') !~ '^[a-z0-9/_-]{0,200}$' or coalesce(p_prefijo, '') ~ '//'
     or p_herramienta_version is null or p_herramienta_version !~ '^[a-zA-Z0-9_.:/-]{1,120}$' then
    raise exception using errcode = '22023',
      message = 'exportacion_parametros_invalidos: bucket, prefijo o version de la herramienta sin forma valida';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('exportacion_entrenamiento', 0));
  -- Una corrida abierta hace más de 6 horas se dio por perdida.
  update public.exportaciones_entrenamiento x
     set estado = 'fallida', terminada_en = clock_timestamp()
   where x.estado = 'abierta' and x.iniciada_en < clock_timestamp() - interval '6 hours';
  if exists (select 1 from public.exportaciones_entrenamiento x where x.estado = 'abierta') then
    raise exception using errcode = 'P0001',
      message = 'exportacion_en_curso: ya hay una exportacion abierta';
  end if;

  insert into public.exportaciones_entrenamiento (bucket, prefijo, contrato, herramienta_version)
  values (p_bucket, coalesce(p_prefijo, ''), p_contrato, p_herramienta_version)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.casos_entrenamiento_pendientes(p_limite integer default 100)
returns table (reporte_id uuid, nivel text, materia jsonb, redactadas jsonb, huella_materia text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limite integer := least(greatest(coalesce(p_limite, 100), 1), 500);
  r        record;
  v_nivel  public.nivel_entrenamiento;
  v_materia jsonb;
  v_redactadas jsonb;
  v_huella text;
  v_n      integer := 0;
begin
  perform public.exportacion_guarda();

  for r in
    select rp.id, ce.huella_materia as exportada
      from public.reportes rp
      join antifraude.scores s on s.id = rp.score_vigente_id
      join public.analisis a   on a.id = s.analisis_id
      left join public.casos_entrenamiento_exportados ce on ce.reporte_id = rp.id
     where a.origen_dato = 'real'
       and rp.estado <> 'purgado'
       and rp.ciudad_id is not null
       and (exists (select 1 from public.decisiones d where d.reporte_id = rp.id)
            or exists (select 1 from public.retroalimentaciones x where x.reporte_id = rp.id))
       and (ce.reporte_id is null
            or (ce.retiro_solicitado_en is null
                and (ce.retiro_fotos_solicitado_en is null or ce.fotos_retiradas_en is not null)))
     order by rp.recibido_en, rp.id
  loop
    exit when v_n >= v_limite;
    v_nivel := public.caso_entrenamiento_nivel(r.id);
    v_materia := public.caso_entrenamiento_materia(r.id, v_nivel);
    v_redactadas := case when v_nivel = 'completo' then coalesce((
      select jsonb_agg(jsonb_build_object('evidencia_id', e.id, 'orden', e.orden,
                                          'ruta', e.ruta_storage, 'sha256', e.sha256_servidor)
                       order by e.orden)
        from (select * from public.evidencias e0
               where e0.reporte_id = r.id and e0.tipo = 'redactada'
               order by e0.orden, e0.creado_en limit 3) e), '[]'::jsonb) else '[]'::jsonb end;
    v_huella := encode(extensions.digest(v_nivel::text || '|' || v_materia::text || '|' ||
                  coalesce((select string_agg(x ->> 'sha256', ',' order by (x ->> 'orden')::integer)
                              from jsonb_array_elements(v_redactadas) as x), ''), 'sha256'), 'hex');
    continue when v_huella is not distinct from r.exportada;
    reporte_id := r.id;
    nivel := v_nivel::text;
    materia := v_materia;
    redactadas := v_redactadas;
    huella_materia := v_huella;
    v_n := v_n + 1;
    return next;
  end loop;
end;
$$;

create or replace function public.registrar_casos_exportados(p_exportacion_id uuid, p_casos jsonb)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c         jsonb;
  v_n       integer := 0;
  v_estado  public.estado_reporte;
  v_excluido boolean;
begin
  perform public.exportacion_guarda();
  if not exists (select 1 from public.exportaciones_entrenamiento x
                  where x.id = p_exportacion_id and x.estado = 'abierta') then
    raise exception using errcode = 'P0001',
      message = 'exportacion_no_abierta: la exportacion no existe o ya se cerro';
  end if;
  if p_casos is null or jsonb_typeof(p_casos) <> 'array' then
    raise exception using errcode = '22023',
      message = 'exportacion_caso_invalido: p_casos es una lista';
  end if;

  for c in select value from jsonb_array_elements(p_casos) loop
    if jsonb_typeof(c) <> 'object'
       or coalesce(c ->> 'reporte_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
       or coalesce(c ->> 'nivel', '') not in ('completo', 'reducido')
       or coalesce(c ->> 'huella_caso', '') !~ '^[0-9a-f]{64}$'
       or coalesce(c ->> 'huella_materia', '') !~ '^[0-9a-f]{64}$'
       or jsonb_typeof(c -> 'fotos_exportadas') is distinct from 'number'
       or (c ->> 'fotos_exportadas')::numeric not between 0 and 3
       or (c ->> 'nivel' = 'reducido' and (c ->> 'fotos_exportadas')::numeric <> 0)
       or not exists (select 1 from public.reportes r where r.id = (c ->> 'reporte_id')::uuid) then
      raise exception using errcode = '22023',
        message = 'exportacion_caso_invalido: cada caso lleva reporte_id, nivel, huella_caso, huella_materia y fotos_exportadas validos';
    end if;

    -- Carrera con la purga o la exclusión: trg_entrenamiento_retiro solo marca casos ya
    -- registrados. El reporte se lee FOR SHARE ANTES de escribir el caso (el mismo orden de
    -- candados que la purga y la exclusión, que bloquean reportes y luego el caso): si se
    -- purgó o se excluyeron sus fotos mientras el worker lo subía, el retiro queda pedido abajo.
    select rp.estado, rp.entrenamiento_fotos_excluidas into v_estado, v_excluido
      from public.reportes rp
     where rp.id = (c ->> 'reporte_id')::uuid
       for share;

    insert into public.casos_entrenamiento_exportados as ce (
      reporte_id, nivel, huella_caso, huella_materia, fotos_exportadas,
      primera_exportacion_id, ultima_exportacion_id, exportado_en)
    values ((c ->> 'reporte_id')::uuid, (c ->> 'nivel')::public.nivel_entrenamiento,
            c ->> 'huella_caso', c ->> 'huella_materia', (c ->> 'fotos_exportadas')::smallint,
            p_exportacion_id, p_exportacion_id, clock_timestamp())
    on conflict (reporte_id) do update
      set nivel = excluded.nivel,
          huella_caso = excluded.huella_caso,
          huella_materia = excluded.huella_materia,
          fotos_exportadas = excluded.fotos_exportadas,
          ultima_exportacion_id = excluded.ultima_exportacion_id,
          exportado_en = excluded.exportado_en;

    update public.casos_entrenamiento_exportados ce
       set retiro_solicitado_en = case when v_estado = 'purgado'
                                       then coalesce(ce.retiro_solicitado_en, clock_timestamp())
                                       else ce.retiro_solicitado_en end,
           retiro_fotos_solicitado_en = case when v_excluido and ce.fotos_exportadas > 0
                                             then coalesce(ce.retiro_fotos_solicitado_en, clock_timestamp())
                                             else ce.retiro_fotos_solicitado_en end
     where ce.reporte_id = (c ->> 'reporte_id')::uuid
       and ((v_estado = 'purgado' and ce.retiro_solicitado_en is null)
            or (v_excluido and ce.fotos_exportadas > 0 and ce.retiro_fotos_solicitado_en is null));
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

create or replace function public.retiros_entrenamiento_pendientes()
returns table (reporte_id uuid, tipo text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.exportacion_guarda();
  return query
    select ce.reporte_id,
           case when ce.retiro_solicitado_en is not null then 'total' else 'fotos' end
      from public.casos_entrenamiento_exportados ce
     where (ce.retiro_solicitado_en is not null and ce.retirado_en is null)
        or (ce.retiro_solicitado_en is null
            and ce.retiro_fotos_solicitado_en is not null and ce.fotos_retiradas_en is null)
     order by ce.reporte_id;
end;
$$;

create or replace function public.confirmar_retiros_entrenamiento(p_exportacion_id uuid, p_retiros jsonb)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c   jsonb;
  v_n integer := 0;
  v_k integer;
begin
  perform public.exportacion_guarda();
  if not exists (select 1 from public.exportaciones_entrenamiento x
                  where x.id = p_exportacion_id and x.estado = 'abierta') then
    raise exception using errcode = 'P0001',
      message = 'exportacion_no_abierta: la exportacion no existe o ya se cerro';
  end if;
  if p_retiros is null or jsonb_typeof(p_retiros) <> 'array' then
    raise exception using errcode = '22023',
      message = 'exportacion_retiro_invalido: p_retiros es una lista';
  end if;

  for c in select value from jsonb_array_elements(p_retiros) loop
    if jsonb_typeof(c) <> 'object'
       or coalesce(c ->> 'reporte_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
       or coalesce(c ->> 'tipo', '') not in ('total', 'fotos') then
      raise exception using errcode = '22023',
        message = 'exportacion_retiro_invalido: cada retiro lleva reporte_id y tipo total o fotos';
    end if;
    if c ->> 'tipo' = 'total' then
      update public.casos_entrenamiento_exportados ce
         set retirado_en = clock_timestamp(),
             fotos_retiradas_en = case when ce.retiro_fotos_solicitado_en is not null
                                       then coalesce(ce.fotos_retiradas_en, clock_timestamp()) end
       where ce.reporte_id = (c ->> 'reporte_id')::uuid
         and ce.retiro_solicitado_en is not null and ce.retirado_en is null;
    else
      -- Retiradas las fotos, el caso queda sin ellas y vuelve a estar pendiente: la huella de
      -- su materia en el nivel reducido ya no es la exportada.
      update public.casos_entrenamiento_exportados ce
         set fotos_retiradas_en = clock_timestamp(),
             fotos_exportadas = 0,
             nivel = 'reducido',
             huella_materia = repeat('0', 64)
       where ce.reporte_id = (c ->> 'reporte_id')::uuid
         and ce.retiro_fotos_solicitado_en is not null and ce.fotos_retiradas_en is null;
    end if;
    get diagnostics v_k = row_count;
    v_n := v_n + v_k;
  end loop;
  return v_n;
end;
$$;

create or replace function public.cerrar_exportacion_entrenamiento(
  p_exportacion_id uuid,
  p_estado         text,
  p_resumen        jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_entero jsonb;
  k        text;
begin
  perform public.exportacion_guarda();
  if p_estado is null or p_estado not in ('completada', 'fallida') then
    raise exception using errcode = 'P0001',
      message = 'exportacion_estado_invalido: la exportacion se cierra completada o fallida';
  end if;
  if not exists (select 1 from public.exportaciones_entrenamiento x
                  where x.id = p_exportacion_id and x.estado = 'abierta') then
    raise exception using errcode = 'P0001',
      message = 'exportacion_no_abierta: la exportacion no existe o ya se cerro';
  end if;
  if p_resumen is null or jsonb_typeof(p_resumen) <> 'object' then
    raise exception using errcode = '22023',
      message = 'exportacion_resumen_invalido: el resumen es un objeto';
  end if;
  foreach k in array array['casos_subidos', 'casos_sin_cambios', 'casos_con_error', 'fotos_subidas',
                           'fotos_borradas', 'retiros_total', 'retiros_fotos', 'retiros'] loop
    v_entero := p_resumen -> k;
    if v_entero is not null and jsonb_typeof(v_entero) <> 'null'
       and (jsonb_typeof(v_entero) <> 'number' or v_entero::numeric < 0
            or v_entero::numeric <> trunc(v_entero::numeric)) then
      raise exception using errcode = '22023',
        message = 'exportacion_resumen_invalido: los totales son enteros no negativos';
    end if;
  end loop;
  if jsonb_typeof(p_resumen -> 'manifiesto_sha256') = 'string'
     and p_resumen ->> 'manifiesto_sha256' !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023',
      message = 'exportacion_resumen_invalido: manifiesto_sha256 es un sha256 hexadecimal';
  end if;

  update public.exportaciones_entrenamiento x
     set estado            = p_estado::public.estado_exportacion_entrenamiento,
         terminada_en      = clock_timestamp(),
         casos_subidos     = (p_resumen ->> 'casos_subidos')::integer,
         casos_sin_cambios = (p_resumen ->> 'casos_sin_cambios')::integer,
         casos_con_error   = (p_resumen ->> 'casos_con_error')::integer,
         fotos_subidas     = (p_resumen ->> 'fotos_subidas')::integer,
         fotos_borradas    = (p_resumen ->> 'fotos_borradas')::integer,
         retiros_total     = (p_resumen ->> 'retiros_total')::integer,
         retiros_fotos     = (p_resumen ->> 'retiros_fotos')::integer,
         retiros           = (p_resumen ->> 'retiros')::integer,
         manifiesto_sha256 = p_resumen ->> 'manifiesto_sha256'
   where x.id = p_exportacion_id;

  insert into public.auditoria_log (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id,
                                    resultado, detalle)
  values ('ia', null, 'qtpillo_worker', 'entrenamiento.exportacion', 'exportacion_entrenamiento',
          p_exportacion_id, case when p_estado = 'completada' then 'ok' else 'error' end::public.resultado_auditoria,
          jsonb_build_object('estado', p_estado,
                             'casos_subidos', p_resumen -> 'casos_subidos',
                             'casos_sin_cambios', p_resumen -> 'casos_sin_cambios',
                             'casos_con_error', p_resumen -> 'casos_con_error',
                             'retiros_total', p_resumen -> 'retiros_total',
                             'retiros_fotos', p_resumen -> 'retiros_fotos'));
end;
$$;

comment on function public.abrir_exportacion_entrenamiento(text, text, text, text) is
  'QTPillo: abre una corrida del exportador (una sola abierta a la vez; la abierta hace más de 6 '
  'h se da por fallida). Solo qtpillo_worker. Errores: 42501 exportacion_no_autorizada; P0001 '
  'exportacion_contrato_invalido | exportacion_en_curso; 22023 exportacion_parametros_invalidos.';
comment on function public.casos_entrenamiento_pendientes(integer) is
  'QTPillo: hasta p_limite (1 a 500) casos por exportar o reexportar: origen real, no purgados, '
  'de una ciudad, con decisión o retroalimentación, sin retiro pendiente y con huella de materia '
  'distinta de la exportada. Devuelve nivel, materia sin uuid, redactadas solo en el nivel '
  'completo y huella_materia. Solo qtpillo_worker.';
comment on function public.registrar_casos_exportados(uuid, jsonb) is
  'QTPillo: registra los casos escritos en una corrida abierta '
  '([{reporte_id, nivel, huella_caso, fotos_exportadas, huella_materia}]). Solo qtpillo_worker. '
  'Errores: P0001 exportacion_no_abierta; 22023 exportacion_caso_invalido.';
comment on function public.retiros_entrenamiento_pendientes() is
  'QTPillo: retiros pedidos y no confirmados: total (purga) o fotos (exclusión posterior). Solo '
  'qtpillo_worker.';
comment on function public.confirmar_retiros_entrenamiento(uuid, jsonb) is
  'QTPillo: confirma retiros ([{reporte_id, tipo}]) en una corrida abierta; tras el de fotos el '
  'caso vuelve a estar pendiente en el nivel reducido. Solo qtpillo_worker. Errores: P0001 '
  'exportacion_no_abierta; 22023 exportacion_retiro_invalido.';
comment on function public.cerrar_exportacion_entrenamiento(uuid, text, jsonb) is
  'QTPillo: cierra una corrida (completada | fallida) con sus totales y el sha256 del manifiesto '
  'y la audita (entrenamiento.exportacion, sin ids de casos). Solo qtpillo_worker. Errores: P0001 '
  'exportacion_estado_invalido | exportacion_no_abierta; 22023 exportacion_resumen_invalido.';

-- -----------------------------------------------------------------------------
-- 6. Retiros: purga y exclusión posterior
-- -----------------------------------------------------------------------------
create or replace function public.entrenamiento_retiro()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.estado = 'purgado' and old.estado is distinct from 'purgado' then
    update public.casos_entrenamiento_exportados ce
       set retiro_solicitado_en = clock_timestamp()
     where ce.reporte_id = new.id and ce.retiro_solicitado_en is null;
  end if;
  if new.entrenamiento_fotos_excluidas and not old.entrenamiento_fotos_excluidas then
    update public.casos_entrenamiento_exportados ce
       set retiro_fotos_solicitado_en = clock_timestamp()
     where ce.reporte_id = new.id and ce.fotos_exportadas > 0 and ce.retiro_fotos_solicitado_en is null;
  end if;
  return new;
end;
$$;

comment on function public.entrenamiento_retiro() is
  'QTPillo: la purga de un reporte exportado pide su retiro total del dataset y la exclusión '
  'posterior de las fotos de un caso exportado con fotos pide su retiro de fotos.';

drop trigger if exists trg_entrenamiento_retiro on public.reportes;
create trigger trg_entrenamiento_retiro
  after update of estado, entrenamiento_fotos_excluidas on public.reportes
  for each row execute function public.entrenamiento_retiro();

-- -----------------------------------------------------------------------------
-- 7. Privilegios
-- -----------------------------------------------------------------------------
alter table public.exportaciones_entrenamiento enable row level security;
alter table public.casos_entrenamiento_exportados enable row level security;
revoke all on table public.exportaciones_entrenamiento, public.casos_entrenamiento_exportados
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.exportacion_guarda()',
    'public.caso_entrenamiento_nivel(uuid)',
    'public.caso_entrenamiento_materia(uuid,public.nivel_entrenamiento)',
    'public.entrenamiento_retiro()',
    'public.abrir_exportacion_entrenamiento(text,text,text,text)',
    'public.casos_entrenamiento_pendientes(integer)',
    'public.registrar_casos_exportados(uuid,jsonb)',
    'public.retiros_entrenamiento_pendientes()',
    'public.confirmar_retiros_entrenamiento(uuid,jsonb)',
    'public.cerrar_exportacion_entrenamiento(uuid,text,jsonb)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role, '
                   'qtpillo_api, qtpillo_worker, qtpillo_simulador', f);
  end loop;
end
$$;

grant execute on function public.abrir_exportacion_entrenamiento(text, text, text, text) to qtpillo_worker;
grant execute on function public.casos_entrenamiento_pendientes(integer) to qtpillo_worker;
grant execute on function public.registrar_casos_exportados(uuid, jsonb) to qtpillo_worker;
grant execute on function public.retiros_entrenamiento_pendientes() to qtpillo_worker;
grant execute on function public.confirmar_retiros_entrenamiento(uuid, jsonb) to qtpillo_worker;
grant execute on function public.cerrar_exportacion_entrenamiento(uuid, text, jsonb) to qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 8. Comprobación final del estado
-- -----------------------------------------------------------------------------
do $$
declare
  v_rol  text;
  v_priv text;
  v_tab  text;
  f      record;
begin
  foreach v_tab in array array['public.exportaciones_entrenamiento', 'public.casos_entrenamiento_exportados'] loop
    if not exists (select 1 from pg_catalog.pg_class c where c.oid = v_tab::regclass and c.relrowsecurity) then
      raise exception 'lote_144: % sin RLS', v_tab;
    end if;
    foreach v_rol in array array['anon', 'authenticated', 'service_role', 'qtpillo_api',
                                 'qtpillo_worker', 'qtpillo_simulador'] loop
      foreach v_priv in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE'] loop
        if has_table_privilege(v_rol, v_tab, v_priv) then
          raise exception 'lote_144: % tiene % sobre %', v_rol, v_priv, v_tab;
        end if;
      end loop;
    end loop;
  end loop;

  for f in
    select * from (values
      ('public.abrir_exportacion_entrenamiento(text,text,text,text)', true,  'v', true),
      ('public.casos_entrenamiento_pendientes(integer)',              true,  's', true),
      ('public.registrar_casos_exportados(uuid,jsonb)',               true,  'v', true),
      ('public.retiros_entrenamiento_pendientes()',                   true,  's', true),
      ('public.confirmar_retiros_entrenamiento(uuid,jsonb)',          true,  'v', true),
      ('public.cerrar_exportacion_entrenamiento(uuid,text,jsonb)',    true,  'v', true),
      ('public.exportacion_guarda()',                                 true,  's', false),
      ('public.caso_entrenamiento_nivel(uuid)',                       false, 's', false),
      ('public.caso_entrenamiento_materia(uuid,public.nivel_entrenamiento)', false, 's', false),
      ('public.entrenamiento_retiro()',                               true,  'v', false)
    ) as v(firma, definer, volatilidad, worker)
  loop
    if not exists (select 1 from pg_catalog.pg_proc p
                    where p.oid = f.firma::regprocedure
                      and p.prosecdef = f.definer
                      and p.provolatile = f.volatilidad
                      and p.proconfig = array['search_path=""']) then
      raise exception 'lote_144: % no tiene security definer = %, volatilidad % y search_path vacio',
        f.firma, f.definer, f.volatilidad;
    end if;
    foreach v_rol in array array['anon', 'authenticated', 'service_role', 'qtpillo_api',
                                 'qtpillo_worker', 'qtpillo_simulador'] loop
      if has_function_privilege(v_rol, f.firma, 'EXECUTE') <> (f.worker and v_rol = 'qtpillo_worker') then
        raise exception 'lote_144: EXECUTE de % sobre % no es el esperado', v_rol, f.firma;
      end if;
    end loop;
  end loop;

  if not exists (select 1 from pg_catalog.pg_trigger t
                  where t.tgrelid = 'public.reportes'::regclass and t.tgname = 'trg_entrenamiento_retiro') then
    raise exception 'lote_144: falta trg_entrenamiento_retiro';
  end if;
end
$$;

commit;
