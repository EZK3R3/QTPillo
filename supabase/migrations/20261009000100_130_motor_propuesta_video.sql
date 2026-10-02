-- =============================================================================
-- QTPillo · lote 130 · motor de propuesta de video: hechos temporales + candidatas
-- Fuente: Engram #7893 (plan CA-motor-propuesta-video, D2/D4/D6/D7/D8) · #7891 (CA)
-- Depende de: 120_reportes_clips, 127_clips_fotogramas, 129_worker_clips_despacho_automatico
--             (rol qtpillo_worker, patrón RPC SECURITY DEFINER + `auditar_clip`),
--             03_roles_helpers (qtpillo_worker), 124_endurecimiento_seguridad (auditoria_log)
-- Idempotente: sí (create table if not exists, create index if not exists,
--              create or replace function, revoke/grant/policy repetibles)
-- Forward-only: no elimina ni revierte objetos de 119–129.
-- =============================================================================
-- Verificación de intención en el REMOTO por OBJETOS antes de numerar (heurística
-- `colisión de versión de migración`, D4/T1): contra `SUPABASE_POOL` (proyecto
-- tbfavkyhghnxzjtbtedt, `qtpillo-development`) se comprobó (solo SELECT):
--   to_regclass('public.video_hechos')       -> NONE
--   to_regclass('public.video_propuestas')   -> NONE
--   to_regclass('public.reportes_clips')     -> reportes_clips
--   proname LIKE '%hechos_video%'/'%propuestas_video%' -> NONE (0 filas)
--   schema_migrations: max(version)=20261007000200 (lote 128); 20261009000100 ausente
-- => La INTENCIÓN de este lote NO estaba aplicada; el lote 130 se crea sin duplicar ni revertir.
--
-- Gate de catálogo (D1/T1): contra el remoto `qtpillo-development`, los 10 códigos
-- (C.19, C.24, C.30, C.31, C.32, D.03, D.04, D.05, D.06, D.09) devuelven
-- `verificado=true AND aplica=true AND vigente=true` (10/10). Evidencia: Engram #7895.
-- El `docs/cotejo-cnt-video/ACTA-FIRMA.md` local figura pendiente y NO se usa como prueba.
--
-- Qué garantiza:
--   1. Persistencia de hechos temporales de video (`video_hechos`): un row por hecho
--      determinado o indeterminado, con identidad (clip/análisis/traza/backend/modelo/prompt),
--      clave del catálogo de 15, tiempo (instante XOR intervalo) y fotogramas del clip.
--   2. Persistencia de candidatas sustentadas (`video_propuestas`): una row por candidata,
--      ligada a hechos del MISMO reporte, con `episodio_key` único por (reporte, código, episodio).
--   3. Escritura del worker SOLO por RPC `SECURITY DEFINER` (`registrar_*`); ningún GRANT de
--      INSERT/UPDATE sobre las tablas a `qtpillo_worker`. `REVOKE ALL` + `GRANT EXECUTE` solo worker.
--   4. Lectura de backoffice para el validador (`authenticated` + `app_es_validador()`), nunca `anon`.
--   5. `auditar_clip` (lote 129) sigue siendo la única vía de auditoría del worker; este lote no la toca.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Tablas
-- -----------------------------------------------------------------------------
create table if not exists public.video_hechos (
  id             uuid primary key default gen_random_uuid(),
  reporte_id     uuid not null references public.reportes_clips(reporte_id) on delete cascade,
  analisis_id    uuid,
  traza_id       text,
  backend        text,
  modelo_id      text,
  prompt_version text,
  clave          text not null,
  valor          jsonb,
  indeterminado  boolean not null,
  confianza      numeric(4,3) not null,
  instante_ms    integer,
  inicio_ms      integer,
  fin_ms         integer,
  fotogramas     jsonb not null,
  descripcion    text not null,
  huella         text not null,
  creado_en      timestamptz not null default now(),
  constraint video_hechos_clave_catalogo check (clave in (
    'conductor.casco', 'vehiculo.tipo', 'vehiculo.posicion', 'calzada.bloqueada',
    'personas.cantidad', 'adelantamiento.trayectoria', 'sentido.contrario_indicio',
    'detencion.pasajeros_lugar', 'peaton.cruce_relacion', 'senal.detencion_secuencia',
    'ceda_paso.conducta', 'espacio.prohibido_trayectoria', 'adelantamiento.lugar_restringido',
    'senal_agente.respuesta', 'emergencia.respuesta')),
  constraint video_hechos_confianza_rango check (confianza >= 0 and confianza <= 1),
  constraint video_hechos_tiempo_variante check (
    (instante_ms is not null and inicio_ms is null and fin_ms is null)
    or (instante_ms is null and inicio_ms is not null and fin_ms is not null)),
  constraint video_hechos_tiempo_no_negativo check (
    coalesce(instante_ms, 0) >= 0 and coalesce(inicio_ms, 0) >= 0 and coalesce(fin_ms, 0) >= 0),
  constraint video_hechos_intervalo_orden check (inicio_ms is null or fin_ms is null or inicio_ms <= fin_ms),
  constraint video_hechos_valor_indeterminado check (
    (indeterminado and valor is null) or (not indeterminado and valor is not null)),
  constraint video_hechos_fotogramas_arreglo check (
    jsonb_typeof(fotogramas) = 'array' and jsonb_array_length(fotogramas) >= 1),
  constraint video_hechos_descripcion_largo check (char_length(descripcion) between 1 and 240),
  constraint video_hechos_huella_largo check (char_length(huella) = 32),
  constraint video_hechos_reporte_huella_uq unique (reporte_id, huella)
);

comment on table public.video_hechos is
  'QTPillo: hechos temporales de video (determinados o indeterminados) con tiempo y fotogramas; '
  'sin PII, sin código jurídico. Escritura solo por RPC registrar_hechos_video.';
comment on column public.video_hechos.huella is
  'QTPillo: huella md5 estable del hecho (clave/valor/tiempo/descripcion) para idempotencia.';

create index if not exists video_hechos_reporte_idx on public.video_hechos (reporte_id);
create index if not exists video_hechos_clave_idx   on public.video_hechos (clave);

create table if not exists public.video_propuestas (
  id             uuid primary key default gen_random_uuid(),
  reporte_id     uuid not null references public.reportes_clips(reporte_id) on delete cascade,
  analisis_id    uuid,
  traza_id       text,
  backend        text,
  modelo_id      text,
  prompt_version text,
  codigo         text not null,
  literal        text,
  confianza      numeric(4,3) not null,
  hechos_ids     uuid[] not null,
  consulta_ids   uuid[] not null,
  explicacion    text not null,
  incertidumbres text[] not null default '{}',
  estado         text not null default 'propuesta_revision',
  episodio_key   text not null,
  creado_en      timestamptz not null default now(),
  constraint video_propuestas_codigo_catalogo check (codigo in (
    'C.19', 'C.24', 'C.30', 'C.31', 'C.32', 'D.03', 'D.04', 'D.05', 'D.06', 'D.09')),
  constraint video_propuestas_literal_formato check (literal is null or literal ~ '^[a-z]$'),
  constraint video_propuestas_confianza_rango check (confianza >= 0 and confianza <= 1),
  constraint video_propuestas_hechos_no_vacio check (array_length(hechos_ids, 1) >= 1),
  constraint video_propuestas_consultas_no_vacio check (array_length(consulta_ids, 1) >= 1),
  constraint video_propuestas_explicacion_largo check (char_length(explicacion) between 1 and 1200),
  constraint video_propuestas_incertidumbres_largo check (coalesce(array_length(incertidumbres, 1), 0) <= 20),
  constraint video_propuestas_estado check (estado in ('propuesta_revision')),
  constraint video_propuestas_episodio_largo check (char_length(episodio_key) between 1 and 240),
  constraint video_propuestas_reporte_codigo_episodio_uq unique (reporte_id, codigo, episodio_key)
);

comment on table public.video_propuestas is
  'QTPillo: candidatas de video sustentadas en hechos del mismo reporte, para REVISIÓN HUMANA; '
  'nunca una sanción. Escritura solo por RPC registrar_propuestas_video.';

create index if not exists video_propuestas_reporte_idx on public.video_propuestas (reporte_id);
create index if not exists video_propuestas_codigo_idx   on public.video_propuestas (codigo);
create index if not exists video_propuestas_estado_idx   on public.video_propuestas (estado);

-- -----------------------------------------------------------------------------
-- 2. RPCs de escritura del worker (SECURITY DEFINER, search_path fijo)
-- -----------------------------------------------------------------------------
-- Registra hechos temporales del reporte (idempotente por huella). Valida clave del
-- catálogo de 15, tiempo dentro de la duración del clip, fotogramas no vacíos con t_ms
-- dentro de la duración, y forma valor/indeterminado. Devuelve las filas vigentes.
create or replace function public.registrar_hechos_video(
  p_reporte_id uuid,
  p_hechos     jsonb,
  p_identidad  jsonb default '{}'::jsonb)
returns setof public.video_hechos
language plpgsql
security definer
set search_path = ''
as $$
declare
  c          public.reportes_clips%rowtype;
  v_duracion integer;
  e          jsonb;
  v_clave    text;
  v_indet    boolean;
  v_valor    jsonb;
  v_inst     integer;
  v_ini      integer;
  v_fin      integer;
  v_foto     jsonb;
  v_desc     text;
  v_conf     numeric;
  v_huella   text;
  v_fila     public.video_hechos%rowtype;
begin
  if p_reporte_id is null then
    raise exception using errcode = '22023', message = 'reporte_id_requerido';
  end if;
  select * into c from public.reportes_clips x where x.reporte_id = p_reporte_id;
  if c.reporte_id is null then
    raise exception using errcode = '22023', message = 'reporte_clip_inexistente';
  end if;
  v_duracion := round(c.duracion_s * 1000)::integer;

  if p_hechos is null or jsonb_typeof(p_hechos) <> 'array' then
    raise exception using errcode = '22023', message = 'hechos_invalidos';
  end if;

  for e in select * from jsonb_array_elements(p_hechos) loop
    v_clave := e ->> 'clave';
    if v_clave is null or v_clave not in (
        'conductor.casco', 'vehiculo.tipo', 'vehiculo.posicion', 'calzada.bloqueada',
        'personas.cantidad', 'adelantamiento.trayectoria', 'sentido.contrario_indicio',
        'detencion.pasajeros_lugar', 'peaton.cruce_relacion', 'senal.detencion_secuencia',
        'ceda_paso.conducta', 'espacio.prohibido_trayectoria', 'adelantamiento.lugar_restringido',
        'senal_agente.respuesta', 'emergencia.respuesta') then
      raise exception using errcode = '22023', message = 'clave_fuera_catalogo';
    end if;
    v_indet := coalesce((e ->> 'indeterminado')::boolean, false);
    v_valor := case when v_indet then null else e -> 'valor' end;
    if not v_indet and (v_valor is null or v_valor = 'null'::jsonb) then
      raise exception using errcode = '22023', message = 'valor_requerido';
    end if;
    v_inst := nullif(e ->> 'instante_ms', '')::integer;
    v_ini  := nullif(e ->> 'inicio_ms', '')::integer;
    v_fin  := nullif(e ->> 'fin_ms', '')::integer;
    if (v_inst is not null and (v_ini is not null or v_fin is not null))
       or (v_inst is null and (v_ini is null or v_fin is null)) then
      raise exception using errcode = '22023', message = 'tiempo_variante_invalida';
    end if;
    if coalesce(v_inst, 0) < 0 or coalesce(v_ini, 0) < 0 or coalesce(v_fin, 0) < 0
       or (v_inst is not null and v_inst > v_duracion)
       or (v_ini is not null and v_fin > v_duracion)
       or (v_ini is not null and v_ini > v_fin) then
      raise exception using errcode = '22023', message = 'tiempo_fuera_duracion';
    end if;
    v_foto := e -> 'fotogramas';
    if v_foto is null or jsonb_typeof(v_foto) <> 'array' or jsonb_array_length(v_foto) < 1 then
      raise exception using errcode = '22023', message = 'fotogramas_invalidos';
    end if;
    if exists (
      select 1 from jsonb_array_elements(v_foto) f
       where not (f ? 'evidencia_id')
          or coalesce((f ->> 't_ms')::integer, -1) < 0
          or coalesce((f ->> 't_ms')::integer, -1) > v_duracion
    ) then
      raise exception using errcode = '22023', message = 'fotograma_fuera_duracion';
    end if;
    v_desc := e ->> 'descripcion';
    if v_desc is null or char_length(v_desc) not between 1 and 240 then
      raise exception using errcode = '22023', message = 'descripcion_invalida';
    end if;
    v_conf := coalesce((e ->> 'confianza')::numeric, 0);
    if v_conf < 0 or v_conf > 1 then
      raise exception using errcode = '22023', message = 'confianza_fuera_rango';
    end if;
    v_huella := md5(concat_ws('|', v_clave, v_indet::text, coalesce(v_valor::text, ''),
                              coalesce(v_inst::text, ''), coalesce(v_ini::text, ''),
                              coalesce(v_fin::text, ''), v_desc));

    insert into public.video_hechos
      (reporte_id, analisis_id, traza_id, backend, modelo_id, prompt_version,
       clave, valor, indeterminado, confianza, instante_ms, inicio_ms, fin_ms,
       fotogramas, descripcion, huella)
    values (p_reporte_id,
            nullif(p_identidad ->> 'analisis_id', '')::uuid,
            p_identidad ->> 'traza_id',
            p_identidad ->> 'backend',
            p_identidad ->> 'modelo_id',
            p_identidad ->> 'prompt_version',
            v_clave, v_valor, v_indet, v_conf, v_inst, v_ini, v_fin,
            v_foto, v_desc, v_huella)
    on conflict on constraint video_hechos_reporte_huella_uq do nothing
    returning * into v_fila;

    if v_fila.id is null then
      select * into v_fila from public.video_hechos x
       where x.reporte_id = p_reporte_id and x.huella = v_huella;
    end if;
    return next v_fila;
  end loop;
end;
$$;

comment on function public.registrar_hechos_video(uuid, jsonb, jsonb) is
  'QTPillo: registra hechos temporales del clip (idempotente por huella); valida clave/tiempo/'
  'fotogramas dentro de la duración. Devuelve las filas vigentes (insertadas o reutilizadas).';

-- Registra candidatas sustentadas (idempotente por reporte/código/episodio). Valida que cada
-- hecho citado exista y pertenezca al MISMO reporte y que las consultas citadas no estén vacías.
create or replace function public.registrar_propuestas_video(
  p_reporte_id  uuid,
  p_propuestas  jsonb,
  p_identidad   jsonb default '{}'::jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  e           jsonb;
  v_codigo    text;
  v_hechos    uuid[];
  v_consultas uuid[];
  v_insert    integer := 0;
  v_n         integer;
begin
  if p_reporte_id is null then
    raise exception using errcode = '22023', message = 'reporte_id_requerido';
  end if;
  if not exists (select 1 from public.reportes_clips x where x.reporte_id = p_reporte_id) then
    raise exception using errcode = '22023', message = 'reporte_clip_inexistente';
  end if;
  if p_propuestas is null or jsonb_typeof(p_propuestas) <> 'array' then
    raise exception using errcode = '22023', message = 'propuestas_invalidas';
  end if;

  for e in select * from jsonb_array_elements(p_propuestas) loop
    v_codigo := e ->> 'codigo';
    if v_codigo is null or v_codigo not in (
        'C.19', 'C.24', 'C.30', 'C.31', 'C.32', 'D.03', 'D.04', 'D.05', 'D.06', 'D.09') then
      raise exception using errcode = '22023', message = 'codigo_fuera_catalogo';
    end if;
    select coalesce(array_agg(x::uuid), array[]::uuid[]) into v_hechos
      from jsonb_array_elements_text(e -> 'hechos_ids') x;
    if coalesce(array_length(v_hechos, 1), 0) < 1 then
      raise exception using errcode = '22023', message = 'hechos_ids_vacios';
    end if;
    if exists (
      select 1 from unnest(v_hechos) h
       where not exists (
         select 1 from public.video_hechos vh
          where vh.id = h and vh.reporte_id = p_reporte_id)
    ) then
      raise exception using errcode = '22023', message = 'hecho_ajeno_o_inexistente';
    end if;
    select coalesce(array_agg(x::uuid), array[]::uuid[]) into v_consultas
      from jsonb_array_elements_text(e -> 'consulta_ids') x;
    if coalesce(array_length(v_consultas, 1), 0) < 1 then
      raise exception using errcode = '22023', message = 'consulta_ids_vacios';
    end if;

    insert into public.video_propuestas
      (reporte_id, analisis_id, traza_id, backend, modelo_id, prompt_version,
       codigo, literal, confianza, hechos_ids, consulta_ids, explicacion,
       incertidumbres, episodio_key)
    values (p_reporte_id,
            nullif(p_identidad ->> 'analisis_id', '')::uuid,
            p_identidad ->> 'traza_id',
            p_identidad ->> 'backend',
            p_identidad ->> 'modelo_id',
            p_identidad ->> 'prompt_version',
            v_codigo, nullif(e ->> 'literal', ''), coalesce((e ->> 'confianza')::numeric, 0),
            v_hechos, v_consultas, e ->> 'explicacion',
            coalesce(
              (select array_agg(y) from jsonb_array_elements_text(e -> 'incertidumbres') y),
              array[]::text[]),
            e ->> 'episodio_key')
    on conflict on constraint video_propuestas_reporte_codigo_episodio_uq do nothing;
    get diagnostics v_n = row_count;
    v_insert := v_insert + v_n;
  end loop;
  return v_insert;
end;
$$;

comment on function public.registrar_propuestas_video(uuid, jsonb, jsonb) is
  'QTPillo: registra candidatas de video (idempotente por reporte/código/episodio); valida que '
  'cada hecho citado pertenezca al mismo reporte. Devuelve cuántas filas nuevas insertó.';

-- -----------------------------------------------------------------------------
-- 3. RPCs de lectura del worker (mismo privilegio mínimo; el backoffice lee por RLS)
-- -----------------------------------------------------------------------------
create or replace function public.leer_hechos_video(p_reporte_id uuid)
returns setof public.video_hechos
language sql
security definer
set search_path = ''
as $$
  select * from public.video_hechos where reporte_id = p_reporte_id order by creado_en, clave;
$$;

create or replace function public.leer_propuestas_video(p_reporte_id uuid)
returns setof public.video_propuestas
language sql
security definer
set search_path = ''
as $$
  select * from public.video_propuestas where reporte_id = p_reporte_id order by creado_en, codigo;
$$;

-- -----------------------------------------------------------------------------
-- 4. Seguridad: RLS + permisos mínimos
-- -----------------------------------------------------------------------------
alter table public.video_hechos     enable row level security;
alter table public.video_propuestas enable row level security;

-- Escritura del worker SOLO por RPC SECURITY DEFINER; ningún GRANT de tabla a escritura.
revoke all on table public.video_hechos     from public, anon, authenticated, qtpillo_api, qtpillo_simulador;
revoke all on table public.video_propuestas from public, anon, authenticated, qtpillo_api, qtpillo_simulador;

-- Lectura del backoffice: solo el validador autenticado (nunca anon).
grant select on table public.video_hechos     to authenticated, qtpillo_api;
grant select on table public.video_propuestas to authenticated, qtpillo_api;

drop policy if exists video_hechos_select_backoffice on public.video_hechos;
create policy video_hechos_select_backoffice on public.video_hechos
  for select to authenticated using (app_es_validador());

drop policy if exists video_propuestas_select_backoffice on public.video_propuestas;
create policy video_propuestas_select_backoffice on public.video_propuestas
  for select to authenticated using (app_es_validador());

revoke all on function public.registrar_hechos_video(uuid, jsonb, jsonb)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.registrar_propuestas_video(uuid, jsonb, jsonb)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.leer_hechos_video(uuid)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;
revoke all on function public.leer_propuestas_video(uuid)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;

grant execute on function public.registrar_hechos_video(uuid, jsonb, jsonb)    to qtpillo_worker;
grant execute on function public.registrar_propuestas_video(uuid, jsonb, jsonb) to qtpillo_worker;
grant execute on function public.leer_hechos_video(uuid)                        to qtpillo_worker;
grant execute on function public.leer_propuestas_video(uuid)                    to qtpillo_worker;
