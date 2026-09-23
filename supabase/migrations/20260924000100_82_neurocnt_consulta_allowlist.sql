-- =============================================================================
-- QTPillo · lote 82 · allowlist normativa: administración auditada y marca de prueba
-- Fuente: Engram #6284 (CA-neurocnt-consulta, plan) · docs/arquitectura/neurocnt.md §6
-- Depende de: 10 (auditoria_log), 27 (tipo_fuente_normativa), 28 (fuentes_normativas,
--             neurocnt_catalogo_guardia), 36 (app_es_administrador)
-- Idempotente: sí (add column if not exists, create or replace, drop ... if exists)
-- =============================================================================
-- Qué garantiza:
--   1. La lista de fuentes normativas es cerrada: solo la administración la escribe y
--      siempre por una única RPC auditada (public.publicar_fuente_normativa), atómica.
--   2. Toda fuente lleva una marca inmutable `simulada` (default false). Una fuente
--      ficticia no se puede marcar ni desmarcar una vez creada; nace activa=false y
--      verificada=false y solo se activa/verifica por la RPC.
--   3. La definición de una fuente ya consultada queda congelada (neurocnt_fuente_usada):
--      solo `activa` y `actualizado_en` pueden cambiar; DELETE sigue prohibido.
--   4. Cada alta/actualización efectiva deja exactamente una entrada en auditoria_log con
--      actor administrador, columnas anterior/nuevo y sesión; un rechazo no se audita como ok.
-- =============================================================================
begin;

-- -----------------------------------------------------------------------------
-- 1. Marca inmutable de fuente de prueba
-- -----------------------------------------------------------------------------
alter table public.fuentes_normativas
  add column if not exists simulada boolean not null default false;

comment on column public.fuentes_normativas.simulada is
  'QTPillo: marca inmutable de fuente de prueba. Solo una fuente simulada puede originar '
  'consultas con qtpillo.entorno=desarrollo; en producción la guardia de llamada la rechaza. '
  'La columna no se puede cambiar una vez creada la fila (neurocnt_fuente_simulada_inmutable).';

-- -----------------------------------------------------------------------------
-- 2. Guardia de catálogo extendida: `simulada` inmutable
--    Copia íntegra de la definición vigente (lote 28, única que define la función) con la
--    única adición del predicado de inmutabilidad de `simulada`.
-- -----------------------------------------------------------------------------
create or replace function public.neurocnt_catalogo_guardia() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then raise exception 'neurocnt_catalogo_inmutable'; end if;
 if tg_table_name='hechos_catalogo' then
   if to_jsonb(new)-'activo' is distinct from to_jsonb(old)-'activo' and (exists(select 1 from public.hechos_visuales where clave=old.clave and catalogo_version=old.version) or exists(select 1 from public.extracciones_visuales x where x.entrada_canonica->'catalogo' @> jsonb_build_array(jsonb_build_object('clave',old.clave,'version',old.version)))) then raise exception 'neurocnt_catalogo_version_usada'; end if;
 else
   if new.simulada is distinct from old.simulada then raise exception 'neurocnt_fuente_simulada_inmutable'; end if;
   if to_jsonb(new)-array['activa','actualizado_en'] is distinct from to_jsonb(old)-array['activa','actualizado_en'] and exists(select 1 from public.consultas_normativas where fuente_id=old.id) then raise exception 'neurocnt_fuente_usada'; end if;
   new.actualizado_en:=clock_timestamp();
 end if;
 return new;
end $$;

comment on function public.neurocnt_catalogo_guardia() is
  'QTPillo: protege hechos_catalogo y fuentes_normativas. DELETE siempre falla; una definición '
  'usada queda congelada salvo activa/actualizado_en; la marca simulada de una fuente es '
  'inmutable. La escritura administrativa ocurre por publicar_fuente_normativa().';

-- -----------------------------------------------------------------------------
-- 3. Vía humana única: publicar_fuente_normativa(jsonb)
-- -----------------------------------------------------------------------------
-- Contrato cerrado:
--   insertar : { "op":"insertar", "fuente": {tipo,titulo,dominio,url_base,referencia_oficial
--                                            [,jurisdiccion,vigente_desde,vigente_hasta,simulada]} }
--   actualizar: { "op":"actualizar", "fuente_id": uuid,
--                 "esperado": {activa,verificada,titulo,dominio,url_base,referencia_oficial,jurisdiccion,vigente_desde,vigente_hasta},
--                 "nuevo":    {…mismo conjunto…} }
--   `simulada` no se acepta en `actualizar`. El alta nace activa=false, verificada=false.
-- Errores: 42501 fuente_no_autorizada; 22023 fuente_cambio_invalido | fuente_cambio_vacio;
--          P0002 fuente_inexistente; 40001 neurocnt_fuente_conflicto;
--          P0001 neurocnt_fuente_simulada_inmutable | neurocnt_fuente_usada.
create or replace function public.publicar_fuente_normativa(p_cambio jsonb)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_operacion  text;
  v_fuente     jsonb;
  v_fuente_id  uuid;
  v_actual     public.fuentes_normativas;
  v_esperado   jsonb;
  v_nuevo      jsonb;
  v_columnas   jsonb;
  v_sesion     text;
  v_tipo       text;
  v_simulada   boolean;
  v_juris      text;
  v_desde      date;
  v_hasta      date;
  v_claves     text[] := array['tipo','titulo','dominio','url_base','referencia_oficial',
                               'jurisdiccion','vigente_desde','vigente_hasta','simulada'];
  v_esperadas  text[] := array['activa','verificada','titulo','dominio','url_base',
                               'referencia_oficial','jurisdiccion','vigente_desde','vigente_hasta'];
begin
  if not public.app_es_administrador() then
    raise exception using errcode = '42501',
      message = 'fuente_no_autorizada: solo la administracion administra la allowlist normativa';
  end if;

  if p_cambio is null or jsonb_typeof(p_cambio) <> 'object' then
    raise exception using errcode = '22023',
      message = 'fuente_cambio_invalido: se espera un objeto JSON';
  end if;

  v_operacion := p_cambio ->> 'op';
  if v_operacion is null or v_operacion not in ('insertar', 'actualizar') then
    raise exception using errcode = '22023',
      message = 'fuente_cambio_invalido: op debe ser insertar o actualizar';
  end if;

  if v_operacion = 'insertar' then
    if exists (select 1 from jsonb_object_keys(p_cambio) k where k <> all (array['op','fuente']))
       or not (p_cambio ? 'fuente') then
      raise exception using errcode = '22023',
        message = 'fuente_cambio_invalido: insertar exige exactamente op y fuente';
    end if;
    v_fuente := p_cambio -> 'fuente';
    if jsonb_typeof(v_fuente) <> 'object' then
      raise exception using errcode = '22023',
        message = 'fuente_cambio_invalido: fuente debe ser un objeto JSON';
    end if;
    if exists (select 1 from jsonb_object_keys(v_fuente) k where k <> all (v_claves))
       or not (v_fuente ?& array['tipo','titulo','dominio','url_base','referencia_oficial']) then
      raise exception using errcode = '22023',
        message = 'fuente_cambio_invalido: fuente trae claves no admitidas o le faltan obligatorias';
    end if;
    v_tipo := v_fuente ->> 'tipo';
    if v_tipo is null or v_tipo not in ('ley','resolucion','decreto_local','catalogo_institucional') then
      raise exception using errcode = '22023',
        message = 'fuente_cambio_invalido: tipo fuera del catalogo de fuentes normativas';
    end if;
    if v_fuente ? 'simulada' and jsonb_typeof(v_fuente -> 'simulada') <> 'boolean' then
      raise exception using errcode = '22023',
        message = 'fuente_cambio_invalido: simulada debe ser booleano';
    end if;
    v_simulada := coalesce((v_fuente ->> 'simulada')::boolean, false);
    v_juris := v_fuente ->> 'jurisdiccion';
    if v_fuente ? 'vigente_desde' and jsonb_typeof(v_fuente -> 'vigente_desde') <> 'null' then
      if (v_fuente ->> 'vigente_desde') !~ '^\d{4}-\d{2}-\d{2}$' then
        raise exception using errcode = '22023',
          message = 'fuente_cambio_invalido: vigente_desde no es una fecha';
      end if;
      v_desde := (v_fuente ->> 'vigente_desde')::date;
    end if;
    if v_fuente ? 'vigente_hasta' and jsonb_typeof(v_fuente -> 'vigente_hasta') <> 'null' then
      if (v_fuente ->> 'vigente_hasta') !~ '^\d{4}-\d{2}-\d{2}$' then
        raise exception using errcode = '22023',
          message = 'fuente_cambio_invalido: vigente_hasta no es una fecha';
      end if;
      v_hasta := (v_fuente ->> 'vigente_hasta')::date;
    end if;

    insert into public.fuentes_normativas
      (tipo, titulo, dominio, url_base, referencia_oficial, jurisdiccion,
       vigente_desde, vigente_hasta, activa, verificada, simulada)
    values
      (v_tipo::public.tipo_fuente_normativa, v_fuente ->> 'titulo', v_fuente ->> 'dominio',
       v_fuente ->> 'url_base', v_fuente ->> 'referencia_oficial', v_juris,
       v_desde, v_hasta, false, false, v_simulada)
    returning * into v_actual;
    v_fuente_id := v_actual.id;

    select jsonb_object_agg(n.key, jsonb_build_object('anterior', null, 'nuevo', n.value))
      into v_columnas
      from jsonb_each(to_jsonb(v_actual)) n;

    v_sesion := nullif(auth.jwt() ->> 'session_id', '');
    insert into public.auditoria_log
      (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, resultado, detalle)
    values
      ('administrador', auth.uid(), 'administrador', 'neurocnt.fuente_insertada',
       'fuente_normativa', v_fuente_id, 'ok',
       jsonb_build_object('clave', jsonb_build_object('fuente_id', v_fuente_id),
                          'columnas', v_columnas, 'sesion_id', v_sesion));
    return v_fuente_id;
  end if;

  -- operacion = actualizar
  if exists (select 1 from jsonb_object_keys(p_cambio) k
              where k <> all (array['op','fuente_id','esperado','nuevo']))
     or not (p_cambio ?& array['fuente_id','esperado','nuevo']) then
    raise exception using errcode = '22023',
      message = 'fuente_cambio_invalido: actualizar exige exactamente op, fuente_id, esperado y nuevo';
  end if;
  begin
    v_fuente_id := (p_cambio ->> 'fuente_id')::uuid;
  exception when others then
    raise exception using errcode = '22023',
      message = 'fuente_cambio_invalido: fuente_id no es un uuid';
  end;
  v_esperado := p_cambio -> 'esperado';
  v_nuevo    := p_cambio -> 'nuevo';
  if jsonb_typeof(v_esperado) <> 'object' or jsonb_typeof(v_nuevo) <> 'object' then
    raise exception using errcode = '22023',
      message = 'fuente_cambio_invalido: esperado y nuevo deben ser objetos JSON';
  end if;
  if exists (select 1 from jsonb_object_keys(v_esperado) k where k <> all (v_esperadas))
     or exists (select 1 from jsonb_object_keys(v_nuevo) k where k <> all (v_esperadas))
     or not (v_esperado ?& v_esperadas) or not (v_nuevo ?& v_esperadas) then
    raise exception using errcode = '22023',
      message = 'fuente_cambio_invalido: esperado y nuevo exigen exactamente las columnas administrables';
  end if;
  if jsonb_typeof(v_esperado -> 'activa') <> 'boolean'
     or jsonb_typeof(v_nuevo -> 'activa') <> 'boolean'
     or jsonb_typeof(v_esperado -> 'verificada') <> 'boolean'
     or jsonb_typeof(v_nuevo -> 'verificada') <> 'boolean' then
    raise exception using errcode = '22023',
      message = 'fuente_cambio_invalido: activa y verificada deben ser booleanos';
  end if;
  if (v_nuevo ->> 'vigente_desde') is not null and (v_nuevo ->> 'vigente_desde') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception using errcode = '22023', message = 'fuente_cambio_invalido: vigente_desde no es una fecha';
  end if;
  if (v_nuevo ->> 'vigente_hasta') is not null and (v_nuevo ->> 'vigente_hasta') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception using errcode = '22023', message = 'fuente_cambio_invalido: vigente_hasta no es una fecha';
  end if;

  select * into v_actual from public.fuentes_normativas where id = v_fuente_id for update;
  if not found then
    raise exception using errcode = 'P0002',
      message = format('fuente_inexistente: %s', v_fuente_id);
  end if;

  if (v_actual.activa, v_actual.verificada, v_actual.titulo, v_actual.dominio, v_actual.url_base,
      v_actual.referencia_oficial, v_actual.jurisdiccion, v_actual.vigente_desde, v_actual.vigente_hasta)
     is distinct from
     ((v_esperado ->> 'activa')::boolean, (v_esperado ->> 'verificada')::boolean,
      v_esperado ->> 'titulo', v_esperado ->> 'dominio', v_esperado ->> 'url_base',
      v_esperado ->> 'referencia_oficial', v_esperado ->> 'jurisdiccion',
      (v_esperado ->> 'vigente_desde')::date, (v_esperado ->> 'vigente_hasta')::date) then
    raise exception using errcode = '40001',
      message = 'neurocnt_fuente_conflicto: la fuente cambio desde que se preparo la actualizacion';
  end if;

  if (v_actual.activa, v_actual.verificada, v_actual.titulo, v_actual.dominio, v_actual.url_base,
      v_actual.referencia_oficial, v_actual.jurisdiccion, v_actual.vigente_desde, v_actual.vigente_hasta)
     is not distinct from
     ((v_nuevo ->> 'activa')::boolean, (v_nuevo ->> 'verificada')::boolean,
      v_nuevo ->> 'titulo', v_nuevo ->> 'dominio', v_nuevo ->> 'url_base',
      v_nuevo ->> 'referencia_oficial', v_nuevo ->> 'jurisdiccion',
      (v_nuevo ->> 'vigente_desde')::date, (v_nuevo ->> 'vigente_hasta')::date) then
    raise exception using errcode = '22023',
      message = 'fuente_cambio_vacio: la actualizacion no modifica la fuente';
  end if;

  update public.fuentes_normativas
     set activa             = (v_nuevo ->> 'activa')::boolean,
         verificada         = (v_nuevo ->> 'verificada')::boolean,
         titulo             = v_nuevo ->> 'titulo',
         dominio            = v_nuevo ->> 'dominio',
         url_base           = v_nuevo ->> 'url_base',
         referencia_oficial = v_nuevo ->> 'referencia_oficial',
         jurisdiccion       = v_nuevo ->> 'jurisdiccion',
         vigente_desde      = (v_nuevo ->> 'vigente_desde')::date,
         vigente_hasta      = (v_nuevo ->> 'vigente_hasta')::date
   where id = v_fuente_id;

  select jsonb_object_agg(n.key, jsonb_build_object('anterior', o.value, 'nuevo', n.value))
    into v_columnas
    from jsonb_each(to_jsonb((select f from public.fuentes_normativas f where f.id = v_fuente_id))) n
    join jsonb_each(to_jsonb(v_actual)) o on o.key = n.key
   where n.value is distinct from o.value
     and n.key = any (v_esperadas);

  v_sesion := nullif(auth.jwt() ->> 'session_id', '');
  insert into public.auditoria_log
    (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, resultado, detalle)
  values
    ('administrador', auth.uid(), 'administrador', 'neurocnt.fuente_actualizada',
     'fuente_normativa', v_fuente_id, 'ok',
     jsonb_build_object('clave', jsonb_build_object('fuente_id', v_fuente_id),
                        'columnas', coalesce(v_columnas, '{}'::jsonb), 'sesion_id', v_sesion));
  return v_fuente_id;
end $$;

comment on function public.publicar_fuente_normativa(jsonb) is
  'QTPillo: única vía humana de escritura de la allowlist normativa. Alta (activa=false, '
  'verificada=false) y actualización optimista con esperado/nuevo, atómicas y auditadas en la '
  'misma transacción. `simulada` solo se fija al crear y es inmutable. Errores: 42501 '
  'fuente_no_autorizada; 22023 fuente_cambio_invalido | fuente_cambio_vacio; P0002 '
  'fuente_inexistente; 40001 neurocnt_fuente_conflicto; P0001 neurocnt_fuente_simulada_inmutable '
  '| neurocnt_fuente_usada.';

revoke all on function public.publicar_fuente_normativa(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.publicar_fuente_normativa(jsonb) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. ACL y RLS: la allowlist solo se escribe por la RPC
-- -----------------------------------------------------------------------------
revoke insert, update, delete on public.fuentes_normativas
  from public, anon, authenticated, service_role, qtpillo_worker, qtpillo_api, qtpillo_simulador;

drop policy if exists neurocnt_admin_insert on public.fuentes_normativas;
drop policy if exists neurocnt_admin_update on public.fuentes_normativas;

-- -----------------------------------------------------------------------------
-- 5. Aserción final: la superficie de escritura quedó cerrada
-- -----------------------------------------------------------------------------
do $$
declare
  v text;
begin
  select string_agg(r.rol || ':' || p.priv, ', ' order by r.rol, p.priv)
    into v
    from unnest(array['anon', 'authenticated', 'service_role', 'qtpillo_worker',
                      'qtpillo_api', 'qtpillo_simulador']) as r(rol)
   cross join unnest(array['INSERT', 'UPDATE', 'DELETE']) as p(priv)
   where to_regrole(r.rol) is not null
     and pg_catalog.has_table_privilege(r.rol, 'public.fuentes_normativas', p.priv);
  if v is not null then
    raise exception 'fuente_solo_rpc: privilegio de escritura inesperado (%)', v;
  end if;

  select string_agg(pol.schemaname || '.' || pol.tablename || ':' || pol.policyname, ', '
                    order by pol.schemaname, pol.tablename, pol.policyname)
    into v
    from pg_catalog.pg_policies pol
   where (pol.schemaname, pol.tablename) = ('public', 'fuentes_normativas')
     and pol.cmd <> 'SELECT';
  if v is not null then
    raise exception 'fuente_solo_rpc: politica de escritura inesperada (%)', v;
  end if;

  if not exists (
    select 1 from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'publicar_fuente_normativa'
       and p.prosecdef and pg_catalog.pg_get_userbyid(p.proowner) = 'postgres') then
    raise exception 'fuente_solo_rpc: publicar_fuente_normativa debe ser SECURITY DEFINER con owner postgres';
  end if;
end
$$;

commit;
