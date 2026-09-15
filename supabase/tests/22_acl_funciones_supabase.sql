-- Regresión: un proyecto alojado agrega ACL que el arnés local no reproduce.
begin;
select * from no_plan();

select ok(not has_function_privilege(r.rol, p.oid, 'EXECUTE'),
  r.rol || ' no ejecuta ' || p.oid::regprocedure::text)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
cross join (values ('anon'), ('authenticated')) r(rol)
where n.nspname in ('public','antifraude') and p.prokind = 'f'
  and not exists (select 1 from pg_depend d where d.classid='pg_proc'::regclass
    and d.objid=p.oid and d.deptype='e')
  and p.proname not in ('custodia_hash_canonico','custodia_payload_valido',
    'verificar_cadena','verificar_expediente','limites_captura')
  and not (r.rol='authenticated' and p.proname in ('app_rol','app_es_validador',
    'app_es_anonimo','perfil_vigente','perfil_por_id','registrar_acceso_evidencia',
    'neurocnt_url_permitida','crear_reporte','publicar_perfil'))
order by r.rol, n.nspname, p.proname;

-- Verificar el comportamiento efectivo del DEFAULT, no su representación.
create function public.qtpillo_prueba_acl_futura() returns integer
language sql as 'select 1';
create function antifraude.qtpillo_prueba_acl_futura() returns integer
language sql as 'select 1';
select ok(not has_function_privilege(r.rol, f.firma, 'EXECUTE'),
  r.rol || ' no hereda EXECUTE de futuras funciones en ' || f.firma)
from (values ('anon'),('authenticated'),('qtpillo_worker'),('qtpillo_api')) r(rol)
cross join (values ('public.qtpillo_prueba_acl_futura()'),
  ('antifraude.qtpillo_prueba_acl_futura()')) f(firma);

select ok(has_function_privilege('anon','public.limites_captura()','EXECUTE'),
  'anon conserva limites de captura');
select ok(has_function_privilege('authenticated','public.registrar_acceso_evidencia(uuid,text)','EXECUTE'),
  'authenticated conserva acceso auditado');
select ok(has_function_privilege('qtpillo_worker','public.tomar_analisis(text)','EXECUTE'),
  'worker conserva su cola');
select ok(has_function_privilege('qtpillo_api','public.autenticar_cliente_integracion(text)','EXECUTE'),
  'API conserva autenticacion de integraciones');

select * from finish();
rollback;
