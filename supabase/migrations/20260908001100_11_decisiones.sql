-- =============================================================================
-- QTPillo · lote 11 · decisión humana
-- Fuente: docs/arquitectura/modelo-datos.md
-- Depende de: 10_custodia_auditoria, 09_antifraude_resultados (antifraude.scores),
--             08_analisis (clasificaciones), 06_reportes_evidencias, 05_identidad
-- Idempotente: sí
-- =============================================================================
-- Esta es la pieza que implementa L22: la IA nunca sanciona. Un reporte solo llega
-- a aprobado o rechazado por un INSERT en esta tabla, firmado por una persona con
-- rol de validación distinta del autor.
-- =============================================================================

create table if not exists public.decisiones (
  id                     uuid primary key default gen_random_uuid(),
  reporte_id             uuid not null references public.reportes(id),
  validador_id           uuid not null default auth.uid() references auth.users(id),
  accion                 public.accion_decision not null,
  -- El score que la persona tuvo delante al decidir: el OFICIAL del reporte, que es
  -- el agregado por análisis, no el de una foto suelta.
  score_id               uuid references antifraude.scores(id),
  clasificacion_ia_id    uuid references public.clasificaciones(id),
  codigo_confirmado      text references public.infracciones(codigo),
  literal_confirmado     text,
  categoria_motivo       public.categoria_motivo,
  motivo                 text not null,
  reporte_duplicado_de   uuid references public.reportes(id),
  via                    public.via_decision not null default 'backoffice',
  cliente_integracion_id uuid,        -- FK diferida al lote 12 (clientes_integracion)
  creado_en              timestamptz not null default now(),

  constraint decisiones_literal_fk
    foreign key (codigo_confirmado, literal_confirmado)
    references public.infraccion_literales (codigo_infraccion, literal),
  constraint decisiones_motivo_largo   check (length(motivo) between 10 and 2000),
  constraint decisiones_score          check (accion = 'devolver' or score_id is not null),
  constraint decisiones_aprobar_codigo check (accion <> 'aprobar' or codigo_confirmado is not null),
  constraint decisiones_motivo_cat     check (accion not in ('rechazar','devolver')
                                              or categoria_motivo is not null),
  constraint decisiones_duplicado      check (accion <> 'marcar_duplicado'
                                              or reporte_duplicado_de is not null),
  constraint decisiones_mcp_cliente    check (via <> 'mcp' or cliente_integracion_id is not null)
);

create index if not exists decisiones_reporte_idx
  on public.decisiones (reporte_id, creado_en desc);

comment on table public.decisiones is
  'QTPillo: append-only. «Corregir» una decisión significa registrar otra, y ambas '
  'quedan en la cadena (L21). El motivo se anula a los 365 días por retención, pero su hash '
  'ya está en custodia_eventos: se conserva la PRUEBA de qué se escribió sin conservar el dato.';

-- -----------------------------------------------------------------------------
-- decisiones_aplicar — el único camino a aprobado/rechazado/devuelto
-- -----------------------------------------------------------------------------
create or replace function public.decisiones_aplicar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reporte  public.reportes%rowtype;
  v_rol      public.rol_usuario;
  v_estado   public.estado_reporte;
  v_clas_id  uuid;
  v_version  smallint;
begin
  select * into v_reporte from public.reportes r where r.id = new.reporte_id for update;
  if not found then
    raise exception 'reporte_inexistente: %', new.reporte_id;
  end if;

  -- 1) Quien decide tiene que poder decidir…
  select p.rol into v_rol from public.perfiles p where p.id = new.validador_id;
  if v_rol is null or v_rol not in ('validador','administrador') then
    raise exception 'decision_no_autorizada: % no tiene rol de validacion', new.validador_id;
  end if;

  -- 2) …y no puede ser el autor del reporte.
  if new.validador_id = v_reporte.autor_id then
    raise exception 'decision_autoevaluacion: nadie decide sobre su propio reporte';
  end if;

  -- 3) El reporte tiene que estar en el estado correcto.
  if new.accion = 'devolver' then
    if v_reporte.estado not in ('en_revision','error_analisis') then
      raise exception 'decision_estado_invalido: devolver exige en_revision o error_analisis, no %',
        v_reporte.estado;
    end if;
  else
    if v_reporte.estado <> 'en_revision' then
      raise exception 'decision_estado_invalido: % exige el reporte en_revision, no %',
        new.accion, v_reporte.estado;
    end if;
  end if;

  -- 4) Al aprobar, la palabra final la escribe la PERSONA, no la IA.
  if new.accion = 'aprobar' then
    insert into public.clasificaciones
      (analisis_id, reporte_id, fuente, codigo_infraccion, literal, confianza,
       razonamiento, esquema_valido, creado_por)
    values
      (null, new.reporte_id, 'humano', new.codigo_confirmado, new.literal_confirmado, 1,
       'Clasificación confirmada por validación humana.', true, new.validador_id)
    returning id into v_clas_id;
  end if;

  v_estado := case new.accion
    when 'aprobar'          then 'aprobado'::public.estado_reporte
    when 'rechazar'         then 'rechazado'::public.estado_reporte
    when 'devolver'         then 'devuelto'::public.estado_reporte
    when 'marcar_duplicado' then 'duplicado'::public.estado_reporte
  end;

  update public.reportes r
     set estado = v_estado,
         duplicado_de = case when new.accion = 'marcar_duplicado'
                             then new.reporte_duplicado_de else r.duplicado_de end,
         clasificacion_vigente_id = coalesce(v_clas_id, r.clasificacion_vigente_id),
         -- aprobado, rechazado y duplicado fijan el ancla de retención.
         -- devuelto NO la fija: el caso vuelve a estar vivo.
         decision_final_en = case when new.accion in ('aprobar','rechazar','marcar_duplicado')
                                  then coalesce(r.decision_final_en, now())
                                  else r.decision_final_en end
   where r.id = new.reporte_id;

  -- 5) Devolver crea una corrida nueva; NUNCA se reabre la anterior. El trigger
  --    encolar_analisis le fija el perfil vigente y la deja lista para el worker.
  if new.accion = 'devolver' then
    select coalesce(max(a.version), 0) + 1 into v_version
      from public.analisis a where a.reporte_id = new.reporte_id;
    insert into public.analisis (reporte_id, version) values (new.reporte_id, v_version);
  end if;

  -- 6) Constancia en la cadena. El motivo va HASHEADO: «motivo» es clave prohibida.
  perform public.emitir_custodia(
    new.reporte_id, 'decision_registrada',
    case v_rol when 'administrador' then 'administrador'::public.actor_tipo
               else 'validador'::public.actor_tipo end,
    new.validador_id, 'decision', new.id,
    jsonb_build_object(
      'decision_id',       new.id::text,
      'accion',            new.accion::text,
      'codigo_confirmado', coalesce(new.codigo_confirmado, ''),
      'literal_confirmado', coalesce(new.literal_confirmado, ''),
      'categoria',         coalesce(new.categoria_motivo::text, ''),
      'score_id',          coalesce(new.score_id::text, ''),
      'via',               new.via::text,
      'hash_motivo',       encode(extensions.digest(convert_to(new.motivo, 'UTF8'), 'sha256'), 'hex')));

  insert into public.auditoria_log
    (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, reporte_id,
     cliente_integracion_id, resultado)
  values
    (case v_rol when 'administrador' then 'administrador'::public.actor_tipo
                else 'validador'::public.actor_tipo end,
     new.validador_id, v_rol::text, 'decision.' || new.accion::text, 'decision', new.id,
     new.reporte_id, new.cliente_integracion_id, 'ok');

  return null;
end;
$$;

drop trigger if exists trg_decisiones_aplicar on public.decisiones;
create trigger trg_decisiones_aplicar
  after insert on public.decisiones
  for each row execute function public.decisiones_aplicar();

drop trigger if exists trg_decisiones_append_only on public.decisiones;
create trigger trg_decisiones_append_only
  before update or delete on public.decisiones
  for each row execute function public.abortar_mutacion();

revoke update, delete, truncate on public.decisiones from anon, authenticated, qtpillo_worker;
