-- =============================================================================
-- QTPillo · huella del catálogo (solo lectura)
-- =============================================================================
-- Uso:
--   psql -X -w -v ON_ERROR_STOP=1 -d <base> -f infra/pg-harness/huella_catalogo.sql > huella.txt
-- Una línea por objeto, ordenada con collation "C": dos bases con el mismo catálogo
-- producen archivos idénticos y `diff` señala solo lo que cambia. Sirve para el arnés
-- (orden estándar frente a orden remoto) y para el proyecto Supabase del reto.
-- Cubre public, antifraude y storage.objects: tablas y vistas con RLS y opciones,
-- políticas, funciones (firma, SECURITY DEFINER, configuración, EXECUTE), privilegios de
-- tabla, columna y esquema, triggers, enums, tablas publicadas y los roles de conexión
-- del proyecto. Excluye los objetos que pertenecen a extensiones.
-- Los privilegios se listan solo para PUBLIC, anon, authenticated, service_role,
-- qtpillo_worker, qtpillo_api y qtpillo_simulador; los del owner no aparecen.
-- Sin cuerpos de función ni datos de tablas: no expone secretos.
-- =============================================================================
\set QUIET 1
\pset format unaligned
\pset tuples_only on
\pset footer off

begin transaction read only;
-- search_path vacío: pg_get_expr, pg_get_triggerdef y regprocedure califican con esquema
-- todo lo que no sea pg_catalog, igual en cualquier base.
set local search_path = '';

with
roles_privilegio(rolname) as (
  values ('anon'), ('authenticated'), ('service_role'),
         ('qtpillo_worker'), ('qtpillo_api'), ('qtpillo_simulador')),
roles_conexion(rolname) as (
  values ('qtpillo_worker'), ('qtpillo_api'), ('qtpillo_simulador')),
extension_objetos as (
  select d.classid, d.objid
    from pg_catalog.pg_depend d
   where d.deptype = 'e'),
relaciones as (
  select c.oid, n.nspname, c.relname, c.relkind, c.relowner, c.relacl,
         c.relrowsecurity, c.relforcerowsecurity, c.reloptions
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where ((n.nspname in ('public', 'antifraude') and c.relkind in ('r', 'p', 'v', 'm'))
          or (n.nspname = 'storage' and c.relname = 'objects'))
     and not exists (select 1 from extension_objetos e
                      where e.classid = 'pg_catalog.pg_class'::pg_catalog.regclass
                        and e.objid = c.oid)),
funciones as (
  select p.oid, p.proowner, p.proacl, p.prokind, p.prosecdef, p.proconfig
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'antifraude')
     and not exists (select 1 from extension_objetos e
                      where e.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass
                        and e.objid = p.oid)),
lineas(linea) as (
  -- Roles de conexión
  select pg_catalog.format('rol|%s|%s', rc.rolname,
           case when r.oid is null then 'ausente'
                else pg_catalog.format('login=%s|bypassrls=%s|superuser=%s|miembro_de=%s',
                       r.rolcanlogin, r.rolbypassrls, r.rolsuper,
                       coalesce((select pg_catalog.string_agg(g.rolname::text, ',' order by g.rolname::text collate "C")
                                   from pg_catalog.pg_auth_members m
                                   join pg_catalog.pg_roles g on g.oid = m.roleid
                                  where m.member = r.oid), ''))
           end)
    from roles_conexion rc
    left join pg_catalog.pg_roles r on r.rolname = rc.rolname

  union all
  -- Privilegios sobre esquemas
  select pg_catalog.format('esquema|%s|%s|%s', n.nspname,
           case a.grantee when 0 then 'PUBLIC' else pg_catalog.pg_get_userbyid(a.grantee)::text end,
           pg_catalog.string_agg(a.privilege_type || case when a.is_grantable then '*' else '' end,
                                 ',' order by a.privilege_type collate "C"))
    from pg_catalog.pg_namespace n
    cross join lateral pg_catalog.aclexplode(coalesce(n.nspacl, pg_catalog.acldefault('n', n.nspowner))) a
   where n.nspname in ('public', 'antifraude', 'storage')
     and (a.grantee = 0 or pg_catalog.pg_get_userbyid(a.grantee) in (select rolname from roles_privilegio))
   group by n.nspname, a.grantee

  union all
  -- Tablas y vistas: RLS y opciones (security_invoker, security_barrier)
  select pg_catalog.format('tabla|%s.%s|tipo=%s|rls=%s|force_rls=%s|opciones=%s',
           r.nspname, r.relname, r.relkind, r.relrowsecurity, r.relforcerowsecurity,
           coalesce((select pg_catalog.string_agg(o, ',' order by o collate "C")
                       from pg_catalog.unnest(r.reloptions) o), ''))
    from relaciones r

  union all
  -- Privilegios de tabla
  select pg_catalog.format('grant_tabla|%s.%s|%s|%s', r.nspname, r.relname,
           case a.grantee when 0 then 'PUBLIC' else pg_catalog.pg_get_userbyid(a.grantee)::text end,
           pg_catalog.string_agg(a.privilege_type || case when a.is_grantable then '*' else '' end,
                                 ',' order by a.privilege_type collate "C"))
    from relaciones r
    cross join lateral pg_catalog.aclexplode(coalesce(r.relacl, pg_catalog.acldefault('r', r.relowner))) a
   where a.grantee = 0 or pg_catalog.pg_get_userbyid(a.grantee) in (select rolname from roles_privilegio)
   group by r.nspname, r.relname, a.grantee

  union all
  -- Privilegios de columna
  select pg_catalog.format('grant_columna|%s.%s.%s|%s|%s', r.nspname, r.relname, att.attname,
           case a.grantee when 0 then 'PUBLIC' else pg_catalog.pg_get_userbyid(a.grantee)::text end,
           pg_catalog.string_agg(a.privilege_type || case when a.is_grantable then '*' else '' end,
                                 ',' order by a.privilege_type collate "C"))
    from relaciones r
    join pg_catalog.pg_attribute att
      on att.attrelid = r.oid and att.attnum > 0 and not att.attisdropped and att.attacl is not null
    cross join lateral pg_catalog.aclexplode(att.attacl) a
   where a.grantee = 0 or pg_catalog.pg_get_userbyid(a.grantee) in (select rolname from roles_privilegio)
   group by r.nspname, r.relname, att.attname, a.grantee

  union all
  -- Políticas RLS
  select pg_catalog.format('politica|%s.%s|%s|%s|%s|roles=%s|using=%s|check=%s',
           p.schemaname, p.tablename, p.policyname, p.permissive, p.cmd,
           (select pg_catalog.string_agg(x::text, ',' order by x::text collate "C")
              from pg_catalog.unnest(p.roles) x),
           coalesce(pg_catalog.regexp_replace(p.qual, '\s+', ' ', 'g'), ''),
           coalesce(pg_catalog.regexp_replace(p.with_check, '\s+', ' ', 'g'), ''))
    from pg_catalog.pg_policies p
   where p.schemaname in ('public', 'antifraude')
      or (p.schemaname = 'storage' and p.tablename = 'objects')

  union all
  -- Funciones: firma, tipo, SECURITY DEFINER, configuración y EXECUTE
  select pg_catalog.format('funcion|%s|tipo=%s|definer=%s|config=%s|acl=%s',
           f.oid::pg_catalog.regprocedure, f.prokind, f.prosecdef,
           coalesce((select pg_catalog.string_agg(c, ',' order by c collate "C")
                       from pg_catalog.unnest(f.proconfig) c), ''),
           coalesce((select pg_catalog.string_agg(
                              (case a.grantee when 0 then 'PUBLIC' else pg_catalog.pg_get_userbyid(a.grantee)::text end)
                              || ':' || a.privilege_type || case when a.is_grantable then '*' else '' end,
                              ',' order by (case a.grantee when 0 then 'PUBLIC' else pg_catalog.pg_get_userbyid(a.grantee)::text end) collate "C")
                       from pg_catalog.aclexplode(coalesce(f.proacl, pg_catalog.acldefault('f', f.proowner))) a
                      where a.grantee = 0
                         or pg_catalog.pg_get_userbyid(a.grantee) in (select rolname from roles_privilegio)), ''))
    from funciones f

  union all
  -- Triggers de usuario (en storage.objects, solo los que llaman a funciones del proyecto)
  select pg_catalog.format('trigger|%s.%s|%s|habilitado=%s|%s',
           r.nspname, r.relname, t.tgname, t.tgenabled,
           pg_catalog.regexp_replace(pg_catalog.pg_get_triggerdef(t.oid), '\s+', ' ', 'g'))
    from pg_catalog.pg_trigger t
    join relaciones r on r.oid = t.tgrelid
    join pg_catalog.pg_proc tp on tp.oid = t.tgfoid
    join pg_catalog.pg_namespace tn on tn.oid = tp.pronamespace
   where not t.tgisinternal
     and (r.nspname in ('public', 'antifraude') or tn.nspname in ('public', 'antifraude'))

  union all
  -- Enums con sus etiquetas en orden
  select pg_catalog.format('enum|%s.%s|%s', n.nspname, ty.typname,
           pg_catalog.string_agg(e.enumlabel::text, ',' order by e.enumsortorder))
    from pg_catalog.pg_type ty
    join pg_catalog.pg_namespace n on n.oid = ty.typnamespace
    join pg_catalog.pg_enum e on e.enumtypid = ty.oid
   where ty.typtype = 'e' and n.nspname in ('public', 'antifraude')
   group by n.nspname, ty.typname

  union all
  -- Tablas publicadas (Realtime)
  select pg_catalog.format('publicacion|%s|%s.%s', pt.pubname, pt.schemaname, pt.tablename)
    from pg_catalog.pg_publication_tables pt
   where pt.schemaname in ('public', 'antifraude')
)
select linea from lineas order by linea collate "C";

commit;
