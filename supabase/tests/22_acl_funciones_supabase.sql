-- =============================================================================
-- QTPillo · test 22 · EXECUTE de funciones en public y antifraude
-- Cubre E1.3 y E11 (sdd/reto1-bo-base-datos/spec), E8 (sdd/reto1-api-custodia-conector/spec) y
-- RB-12, RB-16, RC-01, RD-03, RD-05, RD-07, RE-02 y RE-04 (sdd/reto1-expediente-validador/spec)
-- · valida lotes 31, 36, 42, 48, 73, 99, 111, 114, 124, 140, 141, 142, 143, 144 y 145
-- Garantia: anon y authenticated ejecutan solo su lista blanca de funciones (la medicion
-- de uso, registrar_eventos_uso, es solo de anon); una funcion
-- nueva no hereda EXECUTE para anon, authenticated ni los roles de conexion
-- (qtpillo_worker, qtpillo_api, qtpillo_simulador); neuralmask_derivada_valida es solo
-- del worker; qtpillo_api conserva registrar_acceso_evidencia y ejecuta
-- solicitar_sello_expediente y registrar_decision_api, que ningun otro rol ejecuta;
-- perfil_vigente es solo del worker y perfil_por_id de worker, simulador y backoffice; la
-- escritura de evaluaciones entra solo por registrar_evaluacion_corrida; la retroalimentacion
-- del equipo y sus metricas son de authenticated (guarda de rol dentro) y casos_parecidos de
-- authenticated y del worker, sin EXECUTE para sus funciones auxiliares; la exclusion de las fotos
-- del entrenamiento y su preferencia son de authenticated (solo el autor, guarda dentro), la
-- exportacion del dataset y el interruptor de casos de referencia solo de qtpillo_worker, y la
-- concordancia del evaluador de authenticated; crear_reporte tiene una sola firma, solo de
-- authenticated. Un
-- proyecto alojado agrega ACL que el arnes no reproduce: el resultado tiene que ser el
-- mismo en el orden de aplicacion local y en el remoto.
-- =============================================================================
begin;
select * from no_plan();

-- puede() es NULL si el rol o la firma no existen.
create function pg_temp.puede(p_rol text, p_firma text) returns boolean
language sql stable as $f$
  select case when to_regrole(p_rol) is null or to_regprocedure(p_firma) is null then null
              else has_function_privilege(p_rol::name, to_regprocedure(p_firma)::oid, 'EXECUTE') end
$f$;

-- E1.3: fuera de la lista blanca, ni anon ni authenticated ejecutan
select ok(not has_function_privilege(r.rol, p.oid, 'EXECUTE'),
  r.rol || ' no ejecuta ' || p.oid::regprocedure::text)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
cross join (values ('anon'), ('authenticated')) r(rol)
where n.nspname in ('public','antifraude') and p.prokind = 'f'
  and not exists (select 1 from pg_depend d where d.classid='pg_proc'::regclass
    and d.objid=p.oid and d.deptype='e')
  and p.proname not in ('custodia_hash_canonico','custodia_payload_valido',
    'verificar_cadena','verificar_expediente','limites_captura','estadisticas_publicas')
  and not (r.rol='anon' and p.proname in ('registrar_eventos_uso'))
  and not (r.rol='authenticated' and p.proname in ('app_rol','app_es_validador',
    'app_es_anonimo','perfil_por_id','registrar_acceso_evidencia',
    'neurocnt_url_permitida','crear_reporte','crear_reporte_clip','registrar_acceso_fotograma_clip',
    'solicitar_video_temporal','url_video_temporal','publicar_perfil',
    'app_es_administrador','mis_reportes','registrar_evaluacion_corrida',
    'retirar_evaluacion_corrida','evaluaciones_serie','evaluaciones_ultima',
    'mapa_calor_reportes','serie_reportes','crear_cliente_integracion',
    'rotar_cliente_integracion','cambiar_activo_cliente_integracion',
    'crear_borrador_perfil','publicar_configuracion','registrar_clave_firma',
    'reservar_analisis_simulacion','publicar_corpus_cnt','publicar_fuente_normativa',
    'metricas_operacion','metricas_uso','territorios_geojson','mapa_territorial_reportes',
    'detalle_territorial_reportes','resumen_territorial_reportes','metricas_evaluacion_continua',
    'metricas_impacto',
    'conteos_bandeja','storage_cuota_originales_disponible','storage_cuota_clips_disponible',
    'registrar_retroalimentacion','retroalimentaciones_reporte','metricas_retroalimentacion',
    'casos_parecidos','excluir_reporte_entrenamiento','preferencia_entrenamiento',
    'metricas_concordancia_evaluador'))
order by r.rol, n.nspname, p.proname;

-- E11: el comportamiento efectivo del DEFAULT, no su representacion, para todos los roles
create function public.qtpillo_prueba_acl_futura() returns integer
language sql as 'select 1';
create function antifraude.qtpillo_prueba_acl_futura() returns integer
language sql as 'select 1';
select is(pg_temp.puede(r.rol, f.firma), false,
  r.rol || ' no hereda EXECUTE de futuras funciones en ' || f.firma)
from (values ('anon'),('authenticated'),('qtpillo_worker'),('qtpillo_api'),('qtpillo_simulador')) r(rol)
cross join (values ('public.qtpillo_prueba_acl_futura()'),
  ('antifraude.qtpillo_prueba_acl_futura()')) f(firma);

-- E1.3: neuralmask_derivada_valida es del worker
select is(pg_temp.puede('authenticated', 'public.neuralmask_derivada_valida(uuid,uuid)'), false,
  'authenticated no ejecuta neuralmask_derivada_valida');
select is(pg_temp.puede('anon', 'public.neuralmask_derivada_valida(uuid,uuid)'), false,
  'anon no ejecuta neuralmask_derivada_valida');
select is(pg_temp.puede('qtpillo_api', 'public.neuralmask_derivada_valida(uuid,uuid)'), false,
  'qtpillo_api no ejecuta neuralmask_derivada_valida');
select is(pg_temp.puede('qtpillo_simulador', 'public.neuralmask_derivada_valida(uuid,uuid)'), false,
  'qtpillo_simulador no ejecuta neuralmask_derivada_valida');
select is(pg_temp.puede('qtpillo_worker', 'public.neuralmask_derivada_valida(uuid,uuid)'), true,
  'qtpillo_worker ejecuta neuralmask_derivada_valida');

-- Lote 83: la seleccion de la allowlist normativa es solo del worker; la administracion entra
-- por la RPC auditada, que si esta en la lista blanca de authenticated.
select is(pg_temp.puede('qtpillo_worker', 'public.fuentes_normativas_habilitadas(text,date,boolean)'), true,
  'qtpillo_worker ejecuta la seleccion habilitada de fuentes normativas');
select is(pg_temp.puede(r, 'public.fuentes_normativas_habilitadas(text,date,boolean)'), false,
  r || ' no ejecuta la seleccion habilitada de fuentes normativas')
  from (values ('anon'), ('authenticated'), ('service_role'), ('qtpillo_api'), ('qtpillo_simulador')) as v(r);

-- La lista blanca de authenticated incluye las funciones del backoffice, con su guarda dentro
select is(pg_temp.puede('authenticated', f), true, 'authenticated ejecuta ' || f)
from (values ('public.app_es_administrador()'), ('public.mis_reportes()'),
  ('public.registrar_evaluacion_corrida(jsonb)'), ('public.retirar_evaluacion_corrida(uuid,text)'),
  ('public.evaluaciones_serie(public.origen_dato,text,text,text,text)'),
  ('public.evaluaciones_ultima(public.origen_dato,text)'),
  ('public.mapa_calor_reportes(text,date,date,integer,public.estado_reporte[],text[])'),
  ('public.serie_reportes(date,date,text,text,public.estado_reporte[],text[])'),
  ('public.crear_cliente_integracion(text,text[],timestamptz)'),
  ('public.rotar_cliente_integracion(uuid)'),
  ('public.cambiar_activo_cliente_integracion(uuid,boolean)'),
  ('antifraude.crear_borrador_perfil(text,uuid,uuid,uuid,uuid,jsonb,text)'),
  ('public.publicar_configuracion(text,jsonb,text)'),
  ('public.registrar_clave_firma(text,text,uuid)'),
  ('public.reservar_analisis_simulacion(uuid)'),
  ('public.publicar_fuente_normativa(jsonb)'),
  ('public.territorios_geojson(text,smallint,text)'),
  ('public.mapa_territorial_reportes(text,date,date,smallint,text,text[],public.estado_reporte[],text[],public.tipo_vehiculo[])'),
  ('public.detalle_territorial_reportes(text,date,date,text[],public.estado_reporte[],text[],public.tipo_vehiculo[])'),
  ('public.resumen_territorial_reportes(text,date,date,smallint,text,text[],public.estado_reporte[],text[],public.tipo_vehiculo[])')) v(f);

select is(pg_temp.puede('anon', 'public.limites_captura()'), true, 'anon conserva limites de captura');

-- Lote 99: cifras publicas para anon y authenticated, medicion solo de anon (sin sesion) y
-- metricas del backoffice para authenticated, con la guarda de rol dentro.
select is(pg_temp.puede(r, 'public.estadisticas_publicas()'), r in ('anon', 'authenticated'),
  r || (case when r in ('anon', 'authenticated') then ' ejecuta' else ' no ejecuta' end) || ' estadisticas_publicas()')
  from (values ('anon'), ('authenticated'), ('service_role'), ('qtpillo_worker'), ('qtpillo_api'),
               ('qtpillo_simulador')) as v(r);
select is(pg_temp.puede(r, 'public.registrar_eventos_uso(jsonb)'), r = 'anon',
  r || (case when r = 'anon' then ' ejecuta' else ' no ejecuta' end) || ' registrar_eventos_uso(jsonb)')
  from (values ('anon'), ('authenticated'), ('service_role'), ('qtpillo_worker'), ('qtpillo_api'),
               ('qtpillo_simulador')) as v(r);
select is(pg_temp.puede(r, f), r = 'authenticated',
  r || (case when r = 'authenticated' then ' ejecuta ' else ' no ejecuta ' end) || f)
  from (values ('public.metricas_operacion(public.origen_dato,date,date,text)'),
               ('public.metricas_uso(date,date)')) as g(f)
 cross join (values ('anon'), ('authenticated'), ('service_role'), ('qtpillo_worker'), ('qtpillo_api'),
                    ('qtpillo_simulador')) as v(r);
select is(pg_temp.puede(r, f), false, r || ' no ejecuta ' || f || ': solo el propietario y pg_cron')
  from (values ('public.calcular_estadisticas_publicas()'), ('public.retencion_eventos_uso()'),
               ('public.estadisticas_suprimir(bigint[],integer,boolean,boolean[],boolean[],integer[])'),
               ('public.estadisticas_proteger_periodo(bigint[],integer)'),
               ('public.estadisticas_proteger_meses(bigint[],bigint[],integer,boolean,boolean)'),
               ('public.estadisticas_cifra(bigint,boolean)')) as g(f)
 cross join (values ('anon'), ('authenticated'), ('service_role'), ('qtpillo_worker'), ('qtpillo_api'),
                    ('qtpillo_simulador')) as v(r);
-- Lotes 140 a 145: retroalimentacion del equipo, sus metricas, casos parecidos, ingesta con la
-- exclusion de las fotos, exportacion del dataset y casos de referencia de NeuroCNT.
select is(pg_temp.puede(r, g.f), r = any (g.roles),
  r || (case when r = any (g.roles) then ' ejecuta ' else ' no ejecuta ' end) || g.f)
  from (values ('public.registrar_retroalimentacion(jsonb)', array['authenticated']),
               ('public.retroalimentaciones_reporte(uuid)', array['authenticated']),
               ('public.metricas_retroalimentacion(public.origen_dato,date,date,text)', array['authenticated']),
               ('public.casos_parecidos(uuid,public.origen_dato)', array['authenticated', 'qtpillo_worker']),
               ('public.distancia_edicion(text,text)', '{}'::text[]),
               ('public.retroalimentacion_solicitud_valida(jsonb)', '{}'::text[]),
               ('public.retroalimentacion_item(public.retroalimentaciones,uuid)', '{}'::text[]),
               ('public.casos_parecidos_firma(uuid)', '{}'::text[]),
               ('public.crear_reporte(uuid,jsonb,numeric,timestamptz,jsonb,public.tipo_vehiculo,text,uuid,text,text,jsonb,public.origen_captura,text,text,jsonb,boolean)',
                array['authenticated']),
               ('public.excluir_reporte_entrenamiento(uuid)', array['authenticated']),
               ('public.preferencia_entrenamiento(uuid)', array['authenticated']),
               ('public.reportes_exclusion_entrenamiento()', '{}'::text[]),
               ('public.abrir_exportacion_entrenamiento(text,text,text,text)', array['qtpillo_worker']),
               ('public.casos_entrenamiento_pendientes(integer)', array['qtpillo_worker']),
               ('public.registrar_casos_exportados(uuid,jsonb)', array['qtpillo_worker']),
               ('public.retiros_entrenamiento_pendientes()', array['qtpillo_worker']),
               ('public.confirmar_retiros_entrenamiento(uuid,jsonb)', array['qtpillo_worker']),
               ('public.cerrar_exportacion_entrenamiento(uuid,text,jsonb)', array['qtpillo_worker']),
               ('public.exportacion_guarda()', '{}'::text[]),
               ('public.caso_entrenamiento_nivel(uuid)', '{}'::text[]),
               ('public.caso_entrenamiento_materia(uuid,public.nivel_entrenamiento)', '{}'::text[]),
               ('public.entrenamiento_retiro()', '{}'::text[]),
               ('public.neurocnt_casos_referencia_vigente()', array['qtpillo_worker']),
               ('public.metricas_concordancia_evaluador(public.origen_dato,date,date,text)', array['authenticated'])
       ) as g(f, roles)
 cross join (values ('anon'), ('authenticated'), ('service_role'), ('qtpillo_worker'), ('qtpillo_api'),
                    ('qtpillo_simulador')) as v(r);
select is(pg_temp.puede('authenticated', 'public.registrar_acceso_evidencia(uuid,text)'), true,
  'authenticated conserva acceso auditado');
select is(pg_temp.puede('qtpillo_worker', 'public.tomar_analisis(text)'), true, 'worker conserva su cola');
select is(pg_temp.puede('qtpillo_api', 'public.autenticar_cliente_integracion(text)'), true,
  'API conserva autenticacion de integraciones');
select is(pg_temp.puede('qtpillo_api', 'public.registrar_acceso_evidencia(uuid,text)'), true,
  'API conserva el acceso auditado a derivadas');
select is(pg_temp.puede('qtpillo_api', 'public.solicitar_sello_expediente(uuid,text,bytea,jsonb)'), true,
  'API solicita sellos de expediente');

-- E8: el canal de decisiones de la API es solo de qtpillo_api
select is(pg_temp.puede('qtpillo_api', 'public.registrar_decision_api(uuid,jsonb)'), true,
  'API registra decisiones con los claims del validador');
select is(pg_temp.puede(r, 'public.registrar_decision_api(uuid,jsonb)'), false,
  r || ' no ejecuta registrar_decision_api')
  from (values ('qtpillo_worker'), ('qtpillo_simulador'), ('service_role')) as v(r);

-- Lote 73: perfil_vigente() es del worker; perfil_por_id() de worker, simulador y backoffice;
-- la proyeccion de modelos y la politica efectiva de una senal son internas.
select is(pg_temp.puede(r, 'antifraude.perfil_vigente()'), r = 'qtpillo_worker',
  r || (case when r = 'qtpillo_worker' then ' ejecuta' else ' no ejecuta' end) || ' perfil_vigente()')
  from (values ('anon'), ('authenticated'), ('service_role'), ('qtpillo_worker'), ('qtpillo_api'),
               ('qtpillo_simulador')) as v(r);
select is(pg_temp.puede(r, 'antifraude.perfil_por_id(uuid)'),
  r in ('authenticated', 'qtpillo_worker', 'qtpillo_simulador'),
  r || (case when r in ('authenticated', 'qtpillo_worker', 'qtpillo_simulador') then ' ejecuta' else ' no ejecuta' end)
    || ' perfil_por_id(uuid)')
  from (values ('anon'), ('authenticated'), ('service_role'), ('qtpillo_worker'), ('qtpillo_api'),
               ('qtpillo_simulador')) as v(r);
select is(pg_temp.puede(r, 'antifraude.politica_senal_perfil(uuid,text)'), r = 'qtpillo_worker',
  r || (case when r = 'qtpillo_worker' then ' ejecuta' else ' no ejecuta' end) || ' politica_senal_perfil(uuid,text)')
  from (values ('anon'), ('authenticated'), ('service_role'), ('qtpillo_worker'), ('qtpillo_api'),
               ('qtpillo_simulador')) as v(r);
select is(pg_temp.puede(r, 'antifraude.proyeccion_modelos_perfil(uuid)'), false,
  r || ' no ejecuta proyeccion_modelos_perfil(uuid): solo la usan las dos lecturas del perfil')
  from (values ('anon'), ('authenticated'), ('service_role'), ('qtpillo_worker'), ('qtpillo_api'),
               ('qtpillo_simulador')) as v(r);

-- Lote 73: registrar_evaluacion_corrida() es la unica entrada; sus pasos internos solo los
-- ejecuta su owner, asi nadie salta las validaciones shadow de la cadena.
select is(pg_temp.puede(r, 'public.registrar_evaluacion_corrida(jsonb)'),
  r in ('authenticated', 'qtpillo_worker', 'qtpillo_simulador'),
  r || (case when r in ('authenticated', 'qtpillo_worker', 'qtpillo_simulador') then ' ejecuta' else ' no ejecuta' end)
    || ' registrar_evaluacion_corrida(jsonb)')
  from (values ('anon'), ('authenticated'), ('service_role'), ('qtpillo_worker'), ('qtpillo_api'),
               ('qtpillo_simulador')) as v(r);
select is(pg_temp.puede(r, f), false, r || ' no ejecuta ' || f)
  from (values ('public.registrar_evaluacion_corrida_v1(jsonb)'), ('public.registrar_evaluacion_corrida_ca7(jsonb)'),
               ('public.registrar_evaluacion_corrida_ca8(jsonb)')) as f(f)
 cross join (values ('anon'), ('authenticated'), ('service_role'), ('qtpillo_worker'), ('qtpillo_api'),
                    ('qtpillo_simulador')) as v(r);

select * from finish();
rollback;
