-- =============================================================================
-- QTPillo · lote 49 · administración solo por RPC
-- Fuente: docs/arquitectura/decisiones.md (DA-17) ·
--         docs/arquitectura/modelo-datos.md §5.3, §5.6, §5.8, §11
-- Depende de: 04 (configuraciones), 07 (perfiles_ejecucion, perfil_modelos),
--             10 (claves_firma), 13 (políticas), 14 (grants), 35 (políticas de lectura
--             de configuración y perfiles), 41 (publicar_configuracion,
--             crear_borrador_perfil, publicar_perfil, registrar_clave_firma),
--             42 (claves_firma_select_simulador)
-- Idempotente: sí (revoke y drop policy if exists son repetibles; la comprobación
--              final describe el estado y no depende de la pasada)
-- =============================================================================
-- Qué garantiza:
--   1. public.configuraciones, antifraude.perfiles_ejecucion, antifraude.perfil_modelos
--      y public.claves_firma no admiten INSERT, UPDATE ni DELETE de una sesión de
--      Supabase Auth (anon, authenticated): sin privilegio y sin política de escritura.
--      La negación es de privilegio (42501 permission denied for table), anterior a la
--      RLS, y alcanza por igual a administrador, validador, ciudadano y anónimo.
--   2. La única vía de escritura de la administración son las RPC SECURITY DEFINER con
--      owner postgres que exigen app_es_administrador() y auditan:
--      publicar_configuracion(), antifraude.crear_borrador_perfil(),
--      antifraude.publicar_perfil() y registrar_clave_firma(). Escriben con los
--      privilegios del owner y no dependen de ningún grant ni política de authenticated.
--   3. La lectura no cambia: configuraciones, perfiles_ejecucion y perfil_modelos para
--      validador y administrador (<tabla>_select_backoffice) y para qtpillo_worker
--      (<tabla>_select_worker); claves_firma para todos, anon incluido
--      (claves_firma_select_publico), y para qtpillo_simulador
--      (claves_firma_select_simulador). limites_captura() sigue siendo la única puerta
--      pública a configuraciones; antifraude.perfil_vigente() y perfil_por_id(), la
--      lectura del worker.
--   4. Los roles de conexión (qtpillo_worker, qtpillo_api, qtpillo_simulador) y
--      service_role conservan exactamente los privilegios que ya tenían.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Privilegios: ninguna sesión de Auth escribe estas cuatro tablas
-- -----------------------------------------------------------------------------
revoke insert, update, delete on public.configuraciones        from anon, authenticated;
revoke insert, update, delete on antifraude.perfiles_ejecucion from anon, authenticated;
revoke insert, update, delete on antifraude.perfil_modelos     from anon, authenticated;
revoke insert, update, delete on public.claves_firma           from anon, authenticated;

-- -----------------------------------------------------------------------------
-- 2. Políticas: sin escritura de administrador; la RPC es la única puerta
-- -----------------------------------------------------------------------------
drop policy if exists configuraciones_insert_admin    on public.configuraciones;
drop policy if exists configuraciones_update_admin    on public.configuraciones;
drop policy if exists perfiles_ejecucion_insert_admin on antifraude.perfiles_ejecucion;
drop policy if exists perfiles_ejecucion_update_admin on antifraude.perfiles_ejecucion;
drop policy if exists perfil_modelos_insert_admin     on antifraude.perfil_modelos;
drop policy if exists perfil_modelos_update_admin     on antifraude.perfil_modelos;
drop policy if exists claves_firma_insert_admin       on public.claves_firma;
drop policy if exists claves_firma_update_admin       on public.claves_firma;

-- -----------------------------------------------------------------------------
-- 3. Comprobación del estado: la migración falla si alguna sesión conserva escritura
-- -----------------------------------------------------------------------------
-- Las cuatro RPC de administración son SECURITY DEFINER y escriben como owner: si una
-- migración posterior volviera a conceder escritura a las sesiones, este bloque lo
-- señala en el momento de aplicarla y no en una auditoría tardía.
do $$
declare
  v text;
begin
  select string_agg(t.tabla || ':' || r.rol || ':' || p.priv, ', ' order by t.tabla, r.rol, p.priv)
    into v
    from unnest(array['public.configuraciones', 'antifraude.perfiles_ejecucion',
                      'antifraude.perfil_modelos', 'public.claves_firma']) as t(tabla)
   cross join unnest(array['anon', 'authenticated']) as r(rol)
   cross join unnest(array['INSERT', 'UPDATE', 'DELETE']) as p(priv)
   where pg_catalog.has_table_privilege(r.rol, t.tabla, p.priv);
  if v is not null then
    raise exception 'administracion_solo_rpc: privilegio de escritura inesperado (%)', v;
  end if;

  select string_agg(pol.schemaname || '.' || pol.tablename || ':' || pol.policyname, ', '
                    order by pol.schemaname, pol.tablename, pol.policyname)
    into v
    from pg_catalog.pg_policies pol
   where (pol.schemaname, pol.tablename) in (('public', 'configuraciones'),
                                             ('antifraude', 'perfiles_ejecucion'),
                                             ('antifraude', 'perfil_modelos'),
                                             ('public', 'claves_firma'))
     and pol.cmd <> 'SELECT';
  if v is not null then
    raise exception 'administracion_solo_rpc: politica de escritura inesperada (%)', v;
  end if;
end
$$;
