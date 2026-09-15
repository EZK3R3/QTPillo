-- =============================================================================
-- QTPillo · lote 41 · operaciones de administración auditadas
-- Fuente: docs/arquitectura/decisiones.md (DA-16, DA-17) ·
--         docs/arquitectura/modelo-datos.md §5.6, §5.9, §7
-- Depende de: 04 (configuraciones), 07 (perfiles_ejecucion, perfil_modelos),
--             10 (claves_firma, auditoria_log), 12 (clientes_integracion,
--             autenticar_cliente_integracion), 13 (políticas), 35 (publicar_perfil),
--             36 (app_es_administrador), 37 (dominio de configuraciones)
-- Idempotente: sí (create or replace, drop policy if exists, revoke/grant explícitos)
-- =============================================================================
-- Qué garantiza:
--   1. Toda escritura administrativa es una RPC SECURITY DEFINER cuya primera sentencia
--      exige app_es_administrador() (42501 <nombre>_no_autorizado) y que deja una fila en
--      auditoria_log sin secretos, validando sus invariantes en la misma transacción.
--   2. La api key de un cliente de integración se muestra una sola vez: la base guarda su
--      SHA-256, compatible con autenticar_cliente_integracion(). Rotar o desactivar
--      impide autenticar con la clave anterior.
--   3. clientes_integracion no admite INSERT ni UPDATE directos de ningún cliente.
--   4. Un perfil nuevo nace como borrador copiado del vigente; publicar retira el vigente
--      en la misma transacción.
--   5. Publicar una configuración cierra la versión vigente e inserta la siguiente.
--      limites_ingesta, mapa_calor, metas_reto y limites_captura rigen al instante;
--      pipeline, pesos_senales, umbrales_senales y umbrales_score, al publicar un perfil.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Clientes de integración
-- -----------------------------------------------------------------------------
revoke insert, update on public.clientes_integracion from authenticated;
drop policy if exists clientes_integracion_insert_admin on public.clientes_integracion;
drop policy if exists clientes_integracion_update_admin on public.clientes_integracion;

-- Errores: 42501 crear_cliente_integracion_no_autorizado; 22023 cliente_integracion_nombre_invalido
-- | cliente_integracion_scopes_invalidos | cliente_integracion_expiracion_invalida; 23505 nombre repetido.
create or replace function public.crear_cliente_integracion(
  p_nombre    text,
  p_scopes    text[],
  p_expira_en timestamptz default null)
returns table (cliente_id uuid, prefijo_clave text, api_key text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_clave   text;
  v_prefijo text;
  v_id      uuid;
begin
  if not public.app_es_administrador() then
    raise exception using errcode = '42501',
      message = 'crear_cliente_integracion_no_autorizado: solo la administracion crea clientes de integracion';
  end if;
  if p_nombre is null or length(btrim(p_nombre)) not between 3 and 80 then
    raise exception using errcode = '22023',
      message = 'cliente_integracion_nombre_invalido: de 3 a 80 caracteres';
  end if;
  if p_scopes is null or cardinality(p_scopes) = 0
     or not (p_scopes <@ array['expedientes:leer', 'expedientes:decidir', 'integridad:verificar',
                               'estadisticas:leer', 'datos_personales:leer']) then
    raise exception using errcode = '22023',
      message = 'cliente_integracion_scopes_invalidos: al menos un scope del catalogo de capacidades';
  end if;
  if p_expira_en is not null and p_expira_en <= now() then
    raise exception using errcode = '22023',
      message = 'cliente_integracion_expiracion_invalida: la expiracion debe ser futura';
  end if;

  v_clave   := 'qtp_' || encode(extensions.gen_random_bytes(32), 'hex');
  v_prefijo := left(v_clave, 8);

  insert into public.clientes_integracion (nombre, prefijo_clave, api_key_hash, scopes, expira_en, creado_por)
  values (btrim(p_nombre), v_prefijo,
          encode(extensions.digest(convert_to(v_clave, 'UTF8'), 'sha256'), 'hex'),
          p_scopes, p_expira_en, (select auth.uid()))
  returning id into v_id;

  insert into public.auditoria_log (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id,
                                    cliente_integracion_id, resultado, detalle)
  values ('administrador', (select auth.uid()), 'administrador', 'cliente_integracion.creado',
          'cliente_integracion', v_id, v_id, 'ok',
          jsonb_build_object('scopes', to_jsonb(p_scopes), 'prefijo_clave', v_prefijo));

  cliente_id    := v_id;
  prefijo_clave := v_prefijo;
  api_key       := v_clave;
  return next;
end;
$$;

comment on function public.crear_cliente_integracion(text, text[], timestamptz) is
  'QTPillo: crea un cliente de integración y devuelve su api key UNA sola vez; la base guarda '
  'solo el SHA-256 y el prefijo. Solo administración; auditado sin la clave.';

-- Errores: 42501 rotar_cliente_integracion_no_autorizado; P0002 cliente_integracion_inexistente.
create or replace function public.rotar_cliente_integracion(p_cliente_id uuid)
returns table (prefijo_clave text, api_key text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_clave   text;
  v_prefijo text;
begin
  if not public.app_es_administrador() then
    raise exception using errcode = '42501',
      message = 'rotar_cliente_integracion_no_autorizado: solo la administracion rota claves de integracion';
  end if;

  v_clave   := 'qtp_' || encode(extensions.gen_random_bytes(32), 'hex');
  v_prefijo := left(v_clave, 8);

  update public.clientes_integracion c
     set prefijo_clave = v_prefijo,
         api_key_hash  = encode(extensions.digest(convert_to(v_clave, 'UTF8'), 'sha256'), 'hex')
   where c.id = p_cliente_id;
  if not found then
    raise exception using errcode = 'P0002',
      message = format('cliente_integracion_inexistente: %s', p_cliente_id);
  end if;

  insert into public.auditoria_log (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id,
                                    cliente_integracion_id, resultado, detalle)
  values ('administrador', (select auth.uid()), 'administrador', 'cliente_integracion.rotado',
          'cliente_integracion', p_cliente_id, p_cliente_id, 'ok',
          jsonb_build_object('prefijo_clave', v_prefijo));

  prefijo_clave := v_prefijo;
  api_key       := v_clave;
  return next;
end;
$$;

comment on function public.rotar_cliente_integracion(uuid) is
  'QTPillo: sustituye la api key de un cliente y la devuelve UNA sola vez; la anterior deja de '
  'autenticar. Solo administración; auditado sin la clave.';

-- Errores: 42501 cambiar_activo_cliente_integracion_no_autorizado; 22023 activo_requerido;
-- P0002 cliente_integracion_inexistente.
create or replace function public.cambiar_activo_cliente_integracion(p_cliente_id uuid, p_activo boolean)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.app_es_administrador() then
    raise exception using errcode = '42501',
      message = 'cambiar_activo_cliente_integracion_no_autorizado: solo la administracion activa o desactiva clientes';
  end if;
  if p_activo is null then
    raise exception using errcode = '22023', message = 'activo_requerido: true o false';
  end if;

  update public.clientes_integracion c set activo = p_activo where c.id = p_cliente_id;
  if not found then
    raise exception using errcode = 'P0002',
      message = format('cliente_integracion_inexistente: %s', p_cliente_id);
  end if;

  insert into public.auditoria_log (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id,
                                    cliente_integracion_id, resultado, detalle)
  values ('administrador', (select auth.uid()), 'administrador', 'cliente_integracion.activo_cambiado',
          'cliente_integracion', p_cliente_id, p_cliente_id, 'ok',
          jsonb_build_object('activo', p_activo));
end;
$$;

comment on function public.cambiar_activo_cliente_integracion(uuid, boolean) is
  'QTPillo: activa o desactiva un cliente de integración; desactivado no autentica. Solo '
  'administración; auditado.';

revoke all on function public.crear_cliente_integracion(text, text[], timestamptz)
  from public, anon, authenticated, service_role;
revoke all on function public.rotar_cliente_integracion(uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.cambiar_activo_cliente_integracion(uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.crear_cliente_integracion(text, text[], timestamptz) to authenticated;
grant execute on function public.rotar_cliente_integracion(uuid) to authenticated;
grant execute on function public.cambiar_activo_cliente_integracion(uuid, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- 2. Perfiles de ejecución
-- -----------------------------------------------------------------------------
-- Copia el perfil vigente, sustituye lo que llega no nulo y copia sus modelos por etapa.
-- La calibración se conserva solo si los umbrales siguen siendo los calibrados. Los
-- triggers del perfil validan la coherencia de las configuraciones.
-- Errores: 42501 crear_borrador_perfil_no_autorizado; P0002 perfil_vigente_inexistente;
-- 22023 perfil_clave_invalida; 23505 clave repetida; P0001 perfil_configuracion_incoherente.
create or replace function antifraude.crear_borrador_perfil(
  p_clave                     text,
  p_configuracion_pipeline_id uuid default null,
  p_configuracion_pesos_id    uuid default null,
  p_configuracion_umbrales_id uuid default null,
  p_configuracion_bandas_id   uuid default null,
  p_regla_agregacion          jsonb default null,
  p_notas                     text default null)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_vigente antifraude.perfiles_ejecucion%rowtype;
  v_id      uuid;
begin
  if not public.app_es_administrador() then
    raise exception using errcode = '42501',
      message = 'crear_borrador_perfil_no_autorizado: solo la administracion crea perfiles de ejecucion';
  end if;

  select * into v_vigente
    from antifraude.perfiles_ejecucion p
   where p.estado = 'vigente'
   order by lower(p.vigencia) desc
   limit 1;
  if not found then
    raise exception using errcode = 'P0002',
      message = 'perfil_vigente_inexistente: no hay perfil vigente que copiar';
  end if;

  if p_clave is null or p_clave !~ '^perfil-[0-9]{4}-[0-9]{2}-v[0-9]+$' then
    raise exception using errcode = '22023',
      message = 'perfil_clave_invalida: se espera perfil-AAAA-MM-vN';
  end if;

  insert into antifraude.perfiles_ejecucion (
    clave, estado, configuracion_pipeline_id, configuracion_pesos_id,
    configuracion_umbrales_id, configuracion_bandas_id, calibracion_id, regla_agregacion, notas)
  values (
    p_clave, 'borrador',
    coalesce(p_configuracion_pipeline_id, v_vigente.configuracion_pipeline_id),
    coalesce(p_configuracion_pesos_id,    v_vigente.configuracion_pesos_id),
    coalesce(p_configuracion_umbrales_id, v_vigente.configuracion_umbrales_id),
    coalesce(p_configuracion_bandas_id,   v_vigente.configuracion_bandas_id),
    case when p_configuracion_umbrales_id is null
           or p_configuracion_umbrales_id = v_vigente.configuracion_umbrales_id
         then v_vigente.calibracion_id end,
    coalesce(p_regla_agregacion, v_vigente.regla_agregacion),
    p_notas)
  returning id into v_id;

  insert into antifraude.perfil_modelos (perfil_id, etapa, modelo_id)
  select v_id, pm.etapa, pm.modelo_id
    from antifraude.perfil_modelos pm
   where pm.perfil_id = v_vigente.id;

  insert into public.auditoria_log (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, resultado, detalle)
  values ('administrador', (select auth.uid()), 'administrador', 'perfil.borrador_creado',
          'perfil_ejecucion', v_id, 'ok',
          jsonb_build_object('clave', p_clave, 'copia_de', v_vigente.clave));

  return v_id;
end;
$$;

comment on function antifraude.crear_borrador_perfil(text, uuid, uuid, uuid, uuid, jsonb, text) is
  'QTPillo: crea un perfil en borrador copiado del vigente (configuraciones, regla, modelos por '
  'etapa) con las sustituciones indicadas. Solo administración; auditado. Se publica con '
  'antifraude.publicar_perfil().';

revoke all on function antifraude.crear_borrador_perfil(text, uuid, uuid, uuid, uuid, jsonb, text)
  from public, anon, authenticated, service_role;
grant execute on function antifraude.crear_borrador_perfil(text, uuid, uuid, uuid, uuid, jsonb, text)
  to authenticated;

-- Publicar retira el vigente y publica el borrador en la transacción de la llamada. Los
-- triggers del perfil validan transición y coherencia; el de modelos es diferido y se
-- evalúa en el momento con SET CONSTRAINTS. Bloqueo en orden de id sobre borrador y vigente.
create or replace function antifraude.publicar_perfil(p_borrador_id uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_estado public.estado_perfil;
begin
  if not public.app_es_administrador() then
    raise exception using
      errcode = '42501',
      message = 'publicar_perfil_no_autorizado: solo un administrador publica perfiles de ejecucion';
  end if;

  perform 1
     from antifraude.perfiles_ejecucion p
    where p.id = p_borrador_id or p.estado = 'vigente'
    order by p.id
      for update;

  select p.estado into v_estado
    from antifraude.perfiles_ejecucion p
   where p.id = p_borrador_id;

  if not found then
    raise exception using
      errcode = 'P0002',
      message = format('perfil_inexistente: %s', p_borrador_id);
  end if;

  if v_estado <> 'borrador' then
    raise exception 'perfil_no_borrador: el perfil % esta en %; solo se publica un borrador',
      p_borrador_id, v_estado;
  end if;

  update antifraude.perfiles_ejecucion
     set estado = 'retirado'
   where estado = 'vigente';

  update antifraude.perfiles_ejecucion
     set estado = 'vigente'
   where id = p_borrador_id;

  set constraints antifraude.trg_perfiles_ejecucion_modelos immediate;
  set constraints antifraude.trg_perfiles_ejecucion_modelos deferred;

  insert into public.auditoria_log (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, resultado)
  values ('administrador', (select auth.uid()), 'administrador', 'perfil.publicado',
          'perfil_ejecucion', p_borrador_id, 'ok');

  return p_borrador_id;
end;
$$;

comment on function antifraude.publicar_perfil(uuid) is
  'QTPillo: publica un perfil en borrador y retira el vigente en una sola transacción. '
  'Solo administrador (42501 publicar_perfil_no_autorizado). Errores: perfil_inexistente '
  '(P0002), perfil_no_borrador, perfil_sin_modelos, perfil_configuracion_incoherente '
  '(P0001). Si falla, el perfil vigente anterior sigue vigente. Auditado.';

revoke execute on function antifraude.publicar_perfil(uuid) from public, anon, authenticated;
grant  execute on function antifraude.publicar_perfil(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 3. publicar_configuracion
-- -----------------------------------------------------------------------------
-- Errores: 42501 publicar_configuracion_no_autorizado; 23514 clave fuera del dominio;
-- 22023 configuracion_valor_invalido | metas_reto_duplicadas; el contrato de cada clave lo
-- valida su CHECK config_<clave>_esquema.
create or replace function public.publicar_configuracion(
  p_clave       text,
  p_valor       jsonb,
  p_descripcion text default null)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_version integer;
  v_id      uuid;
begin
  if not public.app_es_administrador() then
    raise exception using errcode = '42501',
      message = 'publicar_configuracion_no_autorizado: solo la administracion publica configuraciones';
  end if;
  if p_clave is null then
    raise exception using errcode = '23514',
      message = 'configuraciones_clave_dominio: la clave es obligatoria';
  end if;
  if p_valor is null or jsonb_typeof(p_valor) <> 'object' then
    raise exception using errcode = '22023',
      message = 'configuracion_valor_invalido: el valor debe ser un objeto JSON';
  end if;
  -- JSON Schema no expresa la unicidad de familia, metrica y dimension: la comprueba la base.
  if p_clave = 'metas_reto' and jsonb_typeof(p_valor -> 'metas') = 'array'
     and exists (
       select 1
         from jsonb_array_elements(p_valor -> 'metas') as m
        group by m ->> 'familia', m ->> 'metrica', m ->> 'dimension_tipo', m ->> 'dimension_valor'
       having count(*) > 1) then
    raise exception using errcode = '22023',
      message = 'metas_reto_duplicadas: familia, metrica, dimension_tipo y dimension_valor no se repiten';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('configuracion:' || p_clave, 0));
  perform 1 from public.configuraciones c where c.clave = p_clave for update;

  select coalesce(max(c.version), 0) + 1 into v_version
    from public.configuraciones c
   where c.clave = p_clave;

  update public.configuraciones c
     set vigente_hasta = now()
   where c.clave = p_clave and c.vigente_hasta is null;

  insert into public.configuraciones (clave, version, valor, descripcion, creado_por)
  values (p_clave, v_version, p_valor, p_descripcion, (select auth.uid()))
  returning id into v_id;

  insert into public.auditoria_log (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, resultado, detalle)
  values ('administrador', (select auth.uid()), 'administrador', 'configuracion.publicada',
          'configuracion', v_id, 'ok',
          jsonb_build_object('clave', p_clave, 'version', v_version));

  return v_id;
end;
$$;

comment on function public.publicar_configuracion(text, jsonb, text) is
  'QTPillo: publica la versión siguiente de una configuración y cierra la vigente. Claves: '
  'umbrales_score, pesos_senales, umbrales_senales, limites_captura, pipeline, limites_ingesta, '
  'mapa_calor, metas_reto. Solo administración; auditado.';

revoke all on function public.publicar_configuracion(text, jsonb, text)
  from public, anon, authenticated, service_role;
grant execute on function public.publicar_configuracion(text, jsonb, text) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. registrar_clave_firma
-- -----------------------------------------------------------------------------
-- Registra la clave PÚBLICA Ed25519 (32 bytes en base64); la huella es el SHA-256 de sus
-- bytes. Rotar es cerrar la anterior y registrar otra en la misma llamada.
-- Errores: 42501 registrar_clave_firma_no_autorizado; 22023 clave_firma_nombre_invalido |
-- clave_publica_invalida | clave_ya_cerrada; P0002 clave_firma_inexistente; 23505 repetida.
create or replace function public.registrar_clave_firma(
  p_nombre        text,
  p_clave_publica text,
  p_reemplaza_id  uuid default null)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_bytes  bytea;
  v_hasta  timestamptz;
  v_id     uuid;
  v_huella text;
begin
  if not public.app_es_administrador() then
    raise exception using errcode = '42501',
      message = 'registrar_clave_firma_no_autorizado: solo la administracion registra claves de firma';
  end if;
  if p_nombre is null or length(btrim(p_nombre)) not between 3 and 80 then
    raise exception using errcode = '22023',
      message = 'clave_firma_nombre_invalido: de 3 a 80 caracteres';
  end if;

  begin
    v_bytes := decode(btrim(p_clave_publica), 'base64');
  exception when others then
    v_bytes := null;
  end;
  if v_bytes is null or length(v_bytes) <> 32 then
    raise exception using errcode = '22023',
      message = 'clave_publica_invalida: se espera una clave publica Ed25519 de 32 bytes en base64';
  end if;
  v_huella := encode(extensions.digest(v_bytes, 'sha256'), 'hex');

  if p_reemplaza_id is not null then
    select k.vigente_hasta into v_hasta
      from public.claves_firma k
     where k.id = p_reemplaza_id
       for update;
    if not found then
      raise exception using errcode = 'P0002',
        message = format('clave_firma_inexistente: %s', p_reemplaza_id);
    end if;
    if v_hasta is not null then
      raise exception using errcode = '22023',
        message = 'clave_ya_cerrada: la clave a reemplazar ya no esta vigente';
    end if;
    update public.claves_firma k set vigente_hasta = now() where k.id = p_reemplaza_id;
  end if;

  insert into public.claves_firma (nombre, clave_publica, huella)
  values (btrim(p_nombre), btrim(p_clave_publica), v_huella)
  returning id into v_id;

  insert into public.auditoria_log (actor_tipo, actor_id, rol, accion, objeto_tipo, objeto_id, resultado, detalle)
  values ('administrador', (select auth.uid()), 'administrador', 'clave_firma.registrada',
          'clave_firma', v_id, 'ok',
          jsonb_build_object('huella', v_huella,
                             'reemplaza_id', coalesce(p_reemplaza_id::text, '')));

  return v_id;
end;
$$;

comment on function public.registrar_clave_firma(text, text, uuid) is
  'QTPillo: registra una clave pública Ed25519 con su huella SHA-256 y, si se indica, cierra la '
  'que reemplaza. La clave privada nunca pasa por la base. Solo administración; auditado.';

revoke all on function public.registrar_clave_firma(text, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.registrar_clave_firma(text, text, uuid) to authenticated;
