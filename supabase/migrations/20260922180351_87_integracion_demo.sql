-- =============================================================================
-- QTPillo · lote 87 · modo demo de la consola de integración
-- Fuente: docs/arquitectura/decisiones.md (DA-17, DA-53) ·
--         docs/arquitectura/modelo-datos.md §6.2 ·
--         packages/contracts/schemas/integracion_demo.v1.json
-- Depende de: 04 (public.configuraciones, configuraciones_clave_dominio,
--             configuraciones_vigente_uq, trg_configuraciones_inmutable),
--             35 (configuraciones_select_backoffice, configuraciones_select_worker),
--             37 (las tres claves del backoffice en el dominio),
--             41 (publicar_configuracion), 44 (CHECK de esquema por clave),
--             49 (configuraciones solo se escriben por RPC),
--             78 (dataset_limites en el dominio)
-- Idempotente: sí (drop constraint if exists + add constraint; insert … where not exists;
--              comment y la comprobación final no dependen de la pasada)
-- =============================================================================
-- Qué garantiza:
--   1. El dominio de claves admite integracion_demo además de las cinco del motor y de la
--      captura, de las tres del backoffice y de dataset_limites.
--   2. El valor de esa clave es integracion_demo.v1: config_integracion_demo_esquema es
--      copia literal de packages/contracts/schemas/integracion_demo.v1.json, de modo que
--      un modo demo con una opción fuera del catálogo, una clave ajena (nunca una api key)
--      o un expediente sin la forma QTP-AAAA-NNNNNN no entra en la base. El CHECK solo
--      juzga las filas de esta clave; añadirlo valida las existentes.
--   3. La clave nace con su versión 1 vigente y el modo demo apagado
--      ({"version":1,"activo":false,"ocultar":[]}): la consola siempre tiene un valor que
--      leer y, hasta que la administración publique otro, no ofrece los escenarios de un
--      clic ni oculta ninguna opción.
--   4. La publicación sigue siendo la de DA-17: publicar_configuracion() cierra la versión
--      vigente, inserta la siguiente y deja la auditoría configuracion.publicada con la
--      clave y la versión; ninguna sesión de Auth escribe la tabla (lote 49). La lectura es
--      la vigente: validación y administración (configuraciones_select_backoffice) y el
--      worker (configuraciones_select_worker); el ciudadano y anon no la ven. Ni los
--      grants ni las políticas cambian: esta migración solo añade clave, contrato y valor.
--
-- Por qué una configuración y no una bandera del cliente ni una variable de entorno:
--   - Encender la demo es una decisión de operación que debe quedar auditada y poder
--     revertirse en segundos; una bandera compilada en la web exige desplegar y no deja
--     rastro de quién la encendió.
--   - El expediente designado y las opciones ocultas son datos del piloto, no del código:
--     viven versionados junto a las demás configuraciones y los lee la misma RLS.
--   - El valor no lleva secretos: nombra al cliente de integración, nunca su api key, que
--     se introduce en la consola y vive solo en memoria de la pestaña.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Dominio de claves
-- -----------------------------------------------------------------------------
alter table public.configuraciones drop constraint if exists configuraciones_clave_dominio;
alter table public.configuraciones add constraint configuraciones_clave_dominio check (
  clave in ('umbrales_score', 'pesos_senales', 'umbrales_senales', 'limites_captura', 'pipeline',
            'limites_ingesta', 'mapa_calor', 'metas_reto', 'dataset_limites', 'integracion_demo'));

-- -----------------------------------------------------------------------------
-- 2. Contrato del valor: integracion_demo.v1 (copia literal del esquema)
-- -----------------------------------------------------------------------------
-- packages/contracts/integracion_demo_contracts.py --check vigila que estas dos líneas
-- sigan siendo copia exacta del esquema; cambiarlo exige una migración correctiva.
alter table public.configuraciones drop constraint if exists config_integracion_demo_esquema;
alter table public.configuraciones add constraint config_integracion_demo_esquema check (clave <> 'integracion_demo' or extensions.json_matches_schema('{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/integracion_demo.v1.json","title":"integracion_demo.v1","description":"Modo demo de la consola de integración del backoffice (DA-53): valor de la configuración integracion_demo, publicado por publicar_configuracion. Con activo = true la consola muestra los escenarios de un clic sobre expediente_demo con el cliente cliente_demo y oculta las opciones de ocultar; con activo = false los escenarios de un clic no se muestran. Sin claves ni JWT: la api key se introduce en la consola y vive solo en memoria de la pestaña.","type":"object","additionalProperties":false,"required":["version","activo","ocultar"],"properties":{"version":{"type":"integer","const":1},"activo":{"type":"boolean"},"cliente_demo":{"type":"string","minLength":1,"maxLength":80,"description":"Nombre del cliente de integración de la demo (clientes_integracion.nombre); nunca su clave."},"expediente_demo":{"type":"string","minLength":15,"maxLength":15,"pattern":"^QTP-[0-9]{4}-[0-9]{6}$","description":"Expediente designado para la demo: el único sobre el que los escenarios de un clic deciden."},"ocultar":{"type":"array","maxItems":4,"uniqueItems":true,"items":{"type":"string","enum":["rotar_clave","desactivar_cliente","rechazar","playground_libre"]}}}}'::json, valor::json));

-- -----------------------------------------------------------------------------
-- 3. Valor inicial: modo demo apagado
-- -----------------------------------------------------------------------------
insert into public.configuraciones (clave, version, valor, descripcion, creado_por)
select 'integracion_demo', 1, '{"version":1,"activo":false,"ocultar":[]}'::jsonb,
       'Modo demo de la consola de integración del backoffice. Con activo = true la consola '
       'ofrece los escenarios de un clic sobre expediente_demo con el cliente cliente_demo y '
       'oculta las opciones listadas en ocultar. Nace apagado; la administración lo enciende '
       'con publicar_configuracion(). Nunca lleva claves: la api key se introduce en la '
       'consola y vive solo en memoria de la pestaña.', null
 where not exists (
   select 1 from public.configuraciones c where c.clave = 'integracion_demo' and c.version = 1);

-- -----------------------------------------------------------------------------
-- 4. La puerta de publicación declara su clave nueva
-- -----------------------------------------------------------------------------
comment on function public.publicar_configuracion(text, jsonb, text) is
  'QTPillo: publica la versión siguiente de una configuración y cierra la vigente. Claves: '
  'umbrales_score, pesos_senales, umbrales_senales, limites_captura, pipeline, limites_ingesta, '
  'mapa_calor, metas_reto, dataset_limites, integracion_demo. Solo administración; auditado.';

-- -----------------------------------------------------------------------------
-- 5. Comprobación final
-- -----------------------------------------------------------------------------
do $$
declare
  v text;
  v_faltan text;
begin
  select string_agg(k, ', ' order by k)
    into v_faltan
    from unnest(array['umbrales_score', 'pesos_senales', 'umbrales_senales', 'limites_captura',
                      'pipeline', 'limites_ingesta', 'mapa_calor', 'metas_reto',
                      'dataset_limites', 'integracion_demo']) as k
   where not exists (
     select 1 from pg_catalog.pg_constraint c
      where c.conrelid = 'public.configuraciones'::regclass
        and c.conname = 'configuraciones_clave_dominio'
        and pg_catalog.pg_get_constraintdef(c.oid) like '%''' || k || '''%');
  if v_faltan is not null then
    raise exception 'integracion_demo: el dominio de claves no admite (%)', v_faltan;
  end if;

  if not exists (select 1 from pg_catalog.pg_constraint c
                  where c.conrelid = 'public.configuraciones'::regclass
                    and c.conname = 'config_integracion_demo_esquema') then
    raise exception 'integracion_demo: falta config_integracion_demo_esquema';
  end if;

  select count(*)::text into v from public.configuraciones where clave = 'integracion_demo';
  if v <> '1' then
    raise exception 'integracion_demo: se esperaba una sola version sembrada, hay %', v;
  end if;
  if not exists (select 1 from public.configuraciones
                  where clave = 'integracion_demo' and version = 1 and vigente_hasta is null
                    and creado_por is null
                    and valor = '{"version":1,"activo":false,"ocultar":[]}'::jsonb) then
    raise exception 'integracion_demo: la version 1 vigente no es el modo demo apagado';
  end if;

  -- La lectura es la del backoffice y la del worker; nadie escribe por SQL.
  if not exists (select 1 from pg_catalog.pg_policies p
                  where p.schemaname = 'public' and p.tablename = 'configuraciones'
                    and p.policyname = 'configuraciones_select_backoffice' and p.cmd = 'SELECT') then
    raise exception 'integracion_demo: falta configuraciones_select_backoffice';
  end if;
  select string_agg(priv, ', ' order by priv)
    into v
    from unnest(array['INSERT', 'UPDATE', 'DELETE']) as priv
   where pg_catalog.has_table_privilege('authenticated', 'public.configuraciones', priv)
      or pg_catalog.has_table_privilege('anon', 'public.configuraciones', priv);
  if v is not null then
    raise exception 'integracion_demo: una sesion de Auth escribe configuraciones (%)', v;
  end if;
  if not pg_catalog.has_function_privilege('authenticated',
        'public.publicar_configuracion(text, jsonb, text)', 'EXECUTE') then
    raise exception 'integracion_demo: authenticated no ejecuta publicar_configuracion';
  end if;
end
$$;
