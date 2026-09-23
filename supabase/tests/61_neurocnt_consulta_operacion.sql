-- =============================================================================
-- QTPillo · test 61 · allowlist normativa: seleccion habilitada y guardia de simulacion (lote 83)
-- Cubre CA-neurocnt-consulta · garantia: fuentes_normativas_habilitadas() filtra por
-- activa+verificada, jurisdiccion y vigencia, excluye simuladas por defecto y ordena por id;
-- una fuente simulada solo origina consultas con qtpillo.entorno=desarrollo (fail-closed).
-- =============================================================================
begin;
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
select * from no_plan();

create function pg_temp.como(p_rol text, p_sub text, p_sql text) returns text
language plpgsql as $f$
declare v text;
begin
  if to_regrole(p_rol) is null then
    return 'ERROR rol_inexistente: ' || p_rol;
  end if;
  begin
    perform set_config('request.jwt.claims',
      case when p_sub is null then '' else json_build_object('sub', p_sub, 'role', 'authenticated')::text end, true);
    execute format('set local role %I', p_rol);
    if p_sql ~* '^\s*(insert|update|delete)\M' and p_sql !~* '\mreturning\M' then
      execute p_sql;
    else
      execute p_sql into v;
    end if;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return v;
  exception when others then
    return 'ERROR ' || sqlstate || ': ' || sqlerrm;
  end;
end $f$;

-- =============================================================================
-- 1. Superficie y ACL de la seleccion
-- =============================================================================
select has_function('public','fuentes_normativas_habilitadas', array['text','date','boolean'],'puerta de seleccion');
select is(pg_temp.como('authenticated', null, $$select public.fuentes_normativas_habilitadas(null,null,false)::text$$),
  'ERROR 42501: permission denied for function fuentes_normativas_habilitadas', 'authenticated no selecciona la allowlist');
select is(pg_temp.como('anon', null, $$select public.fuentes_normativas_habilitadas(null,null,false)::text$$),
  'ERROR 42501: permission denied for function fuentes_normativas_habilitadas', 'anon no selecciona la allowlist');

-- =============================================================================
-- 2. Fixture: fuentes en todos los estados
-- =============================================================================
insert into public.fuentes_normativas(id,tipo,titulo,dominio,url_base,referencia_oficial,jurisdiccion,vigente_desde,vigente_hasta,activa,verificada,simulada) values
 ('61000000-0000-4000-8000-000000000001','ley','Real 61','normativa61real.example.test','https://normativa61real.example.test/ley','Ref 61r','co-61','2026-01-01',null,true,true,false),
 ('61000000-0000-4000-8000-000000000002','ley','Simulada 61','normativa61sim.example.test','https://normativa61sim.example.test/ley','Ref 61s','co-61',null,null,true,true,true),
 ('61000000-0000-4000-8000-000000000003','ley','Inactiva 61','normativa61ina.example.test','https://normativa61ina.example.test/ley','Ref 61i','co-61',null,null,false,true,false),
 ('61000000-0000-4000-8000-000000000004','ley','Sin verificar 61','normativa61nov.example.test','https://normativa61nov.example.test/ley','Ref 61n','co-61',null,null,true,false,false),
 ('61000000-0000-4000-8000-000000000005','ley','Otra jurisdiccion 61','normativa61otr.example.test','https://normativa61otr.example.test/ley','Ref 61o','co-99',null,null,true,true,false),
 ('61000000-0000-4000-8000-000000000006','ley','Vencida 61','normativa61ven.example.test','https://normativa61ven.example.test/ley','Ref 61v','co-61','2020-01-01','2020-12-31',true,true,false);

set local role qtpillo_worker;
select is((select count(*)::int from public.fuentes_normativas_habilitadas('co-61','2026-06-01',false)), 1,
  'solo la fuente activa, verificada, vigente y de la jurisdiccion pedida');
select is((select count(*)::int from public.fuentes_normativas_habilitadas('co-61','2026-06-01',true)), 2,
  'incluir simuladas agrega la fuente de prueba');
select is((select count(*)::int from public.fuentes_normativas_habilitadas(null,'2026-06-01',false)), 2,
  'sin jurisdiccion se admite toda jurisdiccion compatible con la fecha');
select is((select count(*)::int from public.fuentes_normativas_habilitadas(null,null,false)), 3,
  'sin fecha se admiten tambien las vencidas');
select is((select count(*)::int from public.fuentes_normativas_habilitadas('co-61',null,false)), 2,
  'la jurisdiccion sola excluye la fuente de otra jurisdiccion y admite la vencida sin fecha');
select is((select array_agg(id)::text from public.fuentes_normativas_habilitadas(null,null,true)),
  (select array_agg(id order by id)::text from public.fuentes_normativas where activa and verificada),
  'el orden es estable por id');
reset role;

-- =============================================================================
-- 3. Fixture de ejecucion para la guardia de simulacion
-- =============================================================================
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000','61000000-0000-4000-8000-00000000000a','authenticated','authenticated','autor@t61.test',now(),now())
on conflict (id) do nothing;
insert into public.reportes(id,autor_id,ubicacion,aviso_legal_id,consentimiento_hash)
 select '61000000-0000-4000-8000-000000000010','61000000-0000-4000-8000-00000000000a',
        extensions.st_setsrid(extensions.st_makepoint(-75.58,6.24),4326)::extensions.geography,id,sha256
   from public.avisos_legales where vigente_hasta is null;
insert into public.analisis(id,reporte_id) values('61000000-0000-4000-8000-000000000030','61000000-0000-4000-8000-000000000010');
update public.analisis a set estado='en_proceso',
  pipeline_version=(select c.valor->>'version' from antifraude.perfiles_ejecucion p
                     join public.configuraciones c on c.id=p.configuracion_pipeline_id where p.id=a.perfil_ejecucion_id)
 where a.id='61000000-0000-4000-8000-000000000030';
create temporary table t61_ej as select public.registrar_neurocnt(
  '61000000-0000-4000-8000-000000000030','61000000-0000-4000-8000-000000000010',
  (select pipeline_version from public.analisis where id='61000000-0000-4000-8000-000000000030'),'t61') as ejecucion;
select count(*) from public.tomar_neurocnt('t61-worker');
select set_config('qtpillo.neurocnt_token',
  (select token::text from public.neurocnt_ejecuciones where id=(select ejecucion from t61_ej)), true);

-- Helper: arma el INSERT de una consulta contra una fuente con un paso propio.
create function pg_temp.consulta61(p_id uuid, p_fuente uuid, p_dominio text, p_paso text) returns text
language plpgsql as $f$
begin
  insert into public.consultas_normativas(id,ejecucion_id,fuente_id,entrada_canonica,terminos_busqueda,url_solicitada,proveedor_version,paso_clave)
  select p_id,ejecucion,p_fuente,
    jsonb_build_object('schema_version','neurocnt_solicitud_consulta_normativa.v1','fuente_id',p_fuente::text,
      'ejecucion_id',ejecucion::text,'hechos','[]'::jsonb,'jurisdiccion',null,'fecha',null,'codigos_habilitados',jsonb_build_array('C.24')),
    'caso 61','https://'||p_dominio||'/ley/caso','consulta-normativa-web.v1',p_paso
  from t61_ej;
  return 'ok';
end $f$;

-- =============================================================================
-- 4. Guardia de simulacion (fail-closed: GUC ausente = produccion)
-- =============================================================================
select set_config('qtpillo.entorno','',true);
select throws_ok($$select pg_temp.consulta61('61000000-0000-4000-8000-000000000081','61000000-0000-4000-8000-000000000002','normativa61sim.example.test','g1')$$,
  'P0001','neurocnt_fuente_simulada_en_produccion','sin qtpillo.entorno=desarrollo, una simulada no origina consultas');
select set_config('qtpillo.entorno','desarrollo',true);
select lives_ok($$select pg_temp.consulta61('61000000-0000-4000-8000-000000000082','61000000-0000-4000-8000-000000000002','normativa61sim.example.test','g2')$$,
  'con qtpillo.entorno=desarrollo la simulada se admite');
select set_config('qtpillo.entorno','produccion',true);
select lives_ok($$select pg_temp.consulta61('61000000-0000-4000-8000-000000000083','61000000-0000-4000-8000-000000000001','normativa61real.example.test','g3')$$,
  'una fuente real no depende del entorno');
select throws_ok($$select pg_temp.consulta61('61000000-0000-4000-8000-000000000084','61000000-0000-4000-8000-000000000002','normativa61sim.example.test','g4')$$,
  'P0001','neurocnt_fuente_simulada_en_produccion','un entorno distinto de desarrollo rechaza la simulada');
select is((select count(*)::int from public.consultas_normativas where fuente_id='61000000-0000-4000-8000-000000000002'), 1,
  'solo la consulta admitida contra la simulada queda registrada');
select is((select count(*)::int from public.consultas_normativas where fuente_id='61000000-0000-4000-8000-000000000001'), 1,
  'la consulta real queda registrada');

select * from finish();
rollback;
