-- =============================================================================
-- QTPillo · test 24 · visibilidad del autor, gobierno del dataset y publicación de perfiles
-- Cubre: el autor (con cuenta y en sesión anónima) lee de su cadena solo las siete
-- acciones sin análisis y nunca score_calculado ni clasificacion_generada; otro
-- ciudadano no ve nada; validador, worker y qtpillo_api ven la cadena completa y
-- verificar_cadena() y verificar_expediente() siguen íntegros sobre ella;
-- configuraciones, perfiles_ejecucion, perfil_modelos y perfil_por_id() solo para
-- validador, administrador y worker, perfil_vigente() solo para el worker, con
-- limites_captura() abierta; RLS habilitada,
-- lectura restringida y ninguna política de escritura sin GRANT en las cinco tablas
-- dataset_*, y EXECUTE de sus cuatro funciones fuera de anon y authenticated;
-- publicar_perfil() atómica y solo de administrador; decision_final_en como fecha de
-- Bogotá sin claves nuevas. Cubre también E2 (sdd/reto1-bo-base-datos/spec).
-- Valida lotes 33, 35, 36 y 73.
-- =============================================================================
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
-- Membresia y acceso a pgTAP se revierten con el ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
select plan(93);

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','24000000-0000-4000-8000-000000000001','authenticated','authenticated','ca@t24.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','24000000-0000-4000-8000-000000000002','authenticated','authenticated',null,now(),now()),
 ('00000000-0000-0000-0000-000000000000','24000000-0000-4000-8000-000000000003','authenticated','authenticated','cc@t24.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','24000000-0000-4000-8000-000000000004','authenticated','authenticated','v@t24.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','24000000-0000-4000-8000-000000000005','authenticated','authenticated','a@t24.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'validador'     where id = '24000000-0000-4000-8000-000000000004';
update public.perfiles set rol = 'administrador' where id = '24000000-0000-4000-8000-000000000005';

-- Reporte A (autor con cuenta) y reporte B (autor en sesion anonima).
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
select v.id::uuid, v.autor::uuid,
       extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
       (select id from public.avisos_legales where vigente_hasta is null),
       (select sha256 from public.avisos_legales where vigente_hasta is null)
  from (values ('24000000-0000-4000-8000-0000000000a1', '24000000-0000-4000-8000-000000000001'),
               ('24000000-0000-4000-8000-0000000000b1', '24000000-0000-4000-8000-000000000002'),
               ('24000000-0000-4000-8000-0000000000d1', '24000000-0000-4000-8000-000000000001'))
       as v(id, autor);

-- Cadena de A: siete acciones visibles, el acceso del propio autor a una derivada y
-- hechos del analisis o de operacion (incluidos accesos de validador y administrador).
do $$
declare
  a uuid := '24000000-0000-4000-8000-0000000000a1';
  b uuid := '24000000-0000-4000-8000-0000000000b1';
begin
  perform public.emitir_custodia(a, 'analisis_encolado', 'sistema', null, 'analisis', gen_random_uuid(),
    '{"version":1,"perfil_id":""}'::jsonb);
  perform public.emitir_custodia(a, 'analisis_iniciado', 'sistema', null, 'analisis', gen_random_uuid(),
    '{"version":1,"intento":1,"error_codigo":""}'::jsonb);
  perform public.emitir_custodia(a, 'analisis_fallido', 'sistema', null, 'analisis', gen_random_uuid(),
    '{"version":1,"intento":1,"error_codigo":"motor_sin_senales"}'::jsonb);
  perform public.emitir_custodia(a, 'score_calculado', 'ia', null, 'score', gen_random_uuid(),
    '{"score_id":"s","score_x100":5500,"score_bruto_x100":6100,"decision_umbral":"revisar","vetos":0,"perfil_id":"","evidencias":1,"revision_sugerida":true}'::jsonb);
  perform public.emitir_custodia(a, 'clasificacion_generada', 'ia', null, 'clasificacion', gen_random_uuid(),
    '{"clasificacion_id":"c","fuente":"vlm","codigo":"C.02","literal":"","confianza_x10000":9100,"modelo_id":"","prompt_version":"p1","esquema_valido":true}'::jsonb);
  perform public.emitir_custodia(a, 'analisis_completado', 'sistema', null, 'analisis', gen_random_uuid(),
    '{"version":1,"intento":1,"error_codigo":""}'::jsonb);
  -- custodia_encadenar fija actor_id desde auth.uid() para actores humanos.
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-000000000004"}', true);
  perform public.emitir_custodia(a, 'evidencia_accedida', 'validador', null, 'evidencia', gen_random_uuid(),
    '{"evidencia_id":"e","tipo":"redactada"}'::jsonb);
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-000000000005"}', true);
  perform public.emitir_custodia(a, 'evidencia_accedida', 'administrador', null, 'evidencia', gen_random_uuid(),
    '{"evidencia_id":"o","tipo":"original","motivo_codigo":"investigacion_fraude"}'::jsonb);
  perform set_config('request.jwt.claims', '{"sub":"24000000-0000-4000-8000-000000000001"}', true);
  perform public.emitir_custodia(a, 'evidencia_accedida', 'ciudadano', null, 'evidencia', gen_random_uuid(),
    '{"evidencia_id":"e","tipo":"redactada"}'::jsonb);
  perform set_config('request.jwt.claims', '', true);
  update public.reportes set estado = 'en_analisis' where id = a;
  update public.reportes set estado = 'en_revision' where id = a;
  perform public.emitir_custodia(a, 'decision_registrada', 'validador', null, 'decision', gen_random_uuid(),
    '{"decision_id":"d","accion":"devolver","codigo_confirmado":"","literal_confirmado":"","categoria":"datos_incompletos","score_id":"","via":"backoffice","hash_motivo":"ab"}'::jsonb);

  perform public.emitir_custodia(b, 'analisis_encolado', 'sistema', null, 'analisis', gen_random_uuid(),
    '{"version":1,"perfil_id":""}'::jsonb);
  perform public.emitir_custodia(b, 'score_calculado', 'ia', null, 'score', gen_random_uuid(),
    '{"score_id":"s","score_x100":1200,"score_bruto_x100":1200,"decision_umbral":"rechazar","vetos":1,"perfil_id":"","evidencias":1,"revision_sugerida":false}'::jsonb);

  perform set_config('qtpillo.t24_total_a',
    (select count(*)::text from public.custodia_eventos where reporte_id = a), false);
  perform set_config('qtpillo.t24_visibles_a',
    (select count(*)::text from public.custodia_eventos where reporte_id = a
      and (accion in ('reporte_creado','evidencia_recibida','analisis_encolado','analisis_iniciado',
                      'analisis_completado','estado_cambiado','decision_registrada')
           or (accion = 'evidencia_accedida' and actor_tipo = 'ciudadano'
               and actor_id = '24000000-0000-4000-8000-000000000001'))), false);
  perform set_config('qtpillo.t24_numero_a',
    (select numero_expediente from public.reportes where id = a), false);
end
$$;

-- =============================================================================
-- 1. P-01 · custodia_eventos: el autor no lee el analisis
-- =============================================================================
select ok(current_setting('qtpillo.t24_visibles_a')::int = 8
      and current_setting('qtpillo.t24_total_a')::int > 8,
  'la cadena de A mezcla 8 hechos visibles para el autor con hechos del analisis y accesos ajenos (fixture)');

set local role authenticated;
set local request.jwt.claims to '{"sub":"24000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.custodia_eventos where reporte_id = '24000000-0000-4000-8000-0000000000a1'),
  current_setting('qtpillo.t24_visibles_a')::int,
  'el autor con cuenta ve exactamente los hechos de la lista blanca de su reporte');
select is((select count(*)::int from public.custodia_eventos where accion = 'score_calculado'), 0,
  'el autor NO lee score_calculado: el score por REST seria un oraculo de calibracion');
select is((select count(*)::int from public.custodia_eventos where accion = 'clasificacion_generada'), 0,
  'ni clasificacion_generada (confianza, modelo y prompt)');
select is((select count(*)::int from public.custodia_eventos
            where accion not in ('reporte_creado','evidencia_recibida','analisis_encolado','analisis_iniciado',
                                 'analisis_completado','estado_cambiado','decision_registrada')
              and not (accion = 'evidencia_accedida' and actor_tipo = 'ciudadano'
                       and actor_id = '24000000-0000-4000-8000-000000000001')), 0,
  'ninguna accion fuera de la lista blanca: ni analisis_fallido ni expediente_asignado');
select is((select count(*)::int from public.custodia_eventos
            where payload ?| array['score_x100','score_bruto_x100','decision_umbral','vetos',
                                   'revision_sugerida','confianza_x10000','umbral','banda']), 0,
  'ningun payload visible para el autor lleva score, banda, umbral, vetos o confianza');
select is((select array_agg(distinct accion::text order by accion::text) from public.custodia_eventos),
  array['analisis_completado','analisis_encolado','analisis_iniciado','decision_registrada',
        'estado_cambiado','evidencia_accedida','reporte_creado'],
  'las acciones que ve son las de su linea de tiempo y sus propios accesos');
select is((select count(*)::int from public.custodia_eventos where accion = 'evidencia_accedida'), 1,
  'de evidencia_accedida solo ve su propio acceso, no los del validador ni del administrador');
select is((select count(*)::int from public.custodia_eventos where payload ? 'motivo_codigo'), 0,
  'nunca ve el motivo codificado de un acceso a un original');
reset role; set local request.jwt.claims to '';

set local role authenticated;
set local request.jwt.claims to '{"sub":"24000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":true}';
select is((select count(*)::int from public.custodia_eventos where reporte_id = '24000000-0000-4000-8000-0000000000b1'), 2,
  'el autor en sesion anonima ve reporte_creado y analisis_encolado de su reporte');
select is((select count(*)::int from public.custodia_eventos where accion = 'score_calculado'), 0,
  'y tampoco lee score_calculado');
reset role; set local request.jwt.claims to '';

set local role authenticated;
set local request.jwt.claims to '{"sub":"24000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.custodia_eventos
            where reporte_id in ('24000000-0000-4000-8000-0000000000a1','24000000-0000-4000-8000-0000000000b1')), 0,
  'otro ciudadano no ve ningun evento de reportes ajenos');
reset role; set local request.jwt.claims to '';

set local role authenticated;
set local request.jwt.claims to '{"sub":"24000000-0000-4000-8000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.custodia_eventos where reporte_id = '24000000-0000-4000-8000-0000000000a1'),
  current_setting('qtpillo.t24_total_a')::int, 'el validador ve la cadena completa');
select is((select count(*)::int from public.custodia_eventos where accion = 'score_calculado'
            and reporte_id in ('24000000-0000-4000-8000-0000000000a1','24000000-0000-4000-8000-0000000000b1')), 2,
  'incluido score_calculado: es su herramienta de decision');
reset role; set local request.jwt.claims to '';

set local role qtpillo_worker;
select is((select count(*)::int from public.custodia_eventos where reporte_id = '24000000-0000-4000-8000-0000000000a1'),
  current_setting('qtpillo.t24_total_a')::int, 'el worker conserva la lectura completa');
reset role;
set local role qtpillo_api;
select is((select count(*)::int from public.custodia_eventos where reporte_id = '24000000-0000-4000-8000-0000000000a1'),
  current_setting('qtpillo.t24_total_a')::int, 'qtpillo_api conserva la lectura completa');
reset role;

select ok((select integra and eventos = current_setting('qtpillo.t24_total_a')::int
             from public.verificar_cadena('24000000-0000-4000-8000-0000000000a1')),
  'verificar_cadena recorre la cadena entera y sigue integra');

set local role anon;
select ok((public.verificar_expediente(current_setting('qtpillo.t24_numero_a')) -> 'cadena' ->> 'integra')::boolean,
  'verificar_expediente sigue confirmando la integridad para anon');
select is((public.verificar_expediente(current_setting('qtpillo.t24_numero_a')) -> 'cadena' ->> 'eventos')::int,
  current_setting('qtpillo.t24_total_a')::int,
  'y cuenta todos los eventos, tambien los que el autor no ve');
reset role;

select policies_are('public', 'custodia_eventos',
  array['custodia_eventos_select_propio','custodia_eventos_select_backoffice',
        'custodia_eventos_select_worker','custodia_eventos_select_api','custodia_eventos_insert_worker'],
  'custodia_eventos conserva sus cinco politicas');

-- =============================================================================
-- 2. A-07 · configuracion anti-fraude: validacion, administracion y worker
-- =============================================================================
set local role authenticated;
set local request.jwt.claims to '{"sub":"24000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.configuraciones), 0,
  'un ciudadano con cuenta NO ve configuraciones: pesos y umbrales facilitan calibrar falsificaciones');
select is((select count(*)::int from antifraude.perfiles_ejecucion), 0, 'ni los perfiles de ejecucion');
select is((select count(*)::int from antifraude.perfil_modelos), 0, 'ni sus modelos');
select throws_ok($$select * from antifraude.perfil_vigente()$$, '42501', null,
  'ni ejecuta perfil_vigente(): es solo del worker');
select is((select count(*)::int from antifraude.perfil_por_id(
            (select id from antifraude.perfiles_ejecucion where estado = 'vigente'))), 0,
  'y perfil_por_id() le devuelve 0 filas');
select ok(public.limites_captura() is not null, 'pero SI lee limites_captura()');
reset role; set local request.jwt.claims to '';

set local role authenticated;
set local request.jwt.claims to '{"sub":"24000000-0000-4000-8000-000000000002","role":"authenticated","is_anonymous":true}';
select is((select count(*)::int from public.configuraciones), 0, 'una sesion anonima tampoco ve configuraciones');
select throws_ok($$select * from antifraude.perfil_vigente()$$, '42501', null, 'ni el perfil vigente');
select ok(public.limites_captura() is not null, 'y SI lee limites_captura()');
reset role; set local request.jwt.claims to '';

set local role authenticated;
set local request.jwt.claims to '{"sub":"24000000-0000-4000-8000-000000000004","role":"authenticated"}';
select ok((select count(*) from public.configuraciones) > 0, 'el validador lee configuraciones');
select ok((select count(*) from antifraude.perfiles_ejecucion) >= 2, 'y los perfiles de ejecucion');
select ok((select count(*) from antifraude.perfil_modelos) >= 12, 'y sus modelos');
select throws_ok($$select * from antifraude.perfil_vigente()$$, '42501', null,
  'perfil_vigente() no: es la lectura del worker');
select is((select count(*)::int from antifraude.perfil_por_id(
            (select id from antifraude.perfiles_ejecucion where estado = 'vigente'))), 1,
  'el perfil de una corrida lo lee con perfil_por_id()');
reset role; set local request.jwt.claims to '';

set local role authenticated;
set local request.jwt.claims to '{"sub":"24000000-0000-4000-8000-000000000005","role":"authenticated"}';
select ok((select count(*) from public.configuraciones) > 0, 'el administrador lee configuraciones');
select is((select count(*)::int from antifraude.perfil_por_id(
            (select id from antifraude.perfiles_ejecucion where estado = 'vigente'))), 1,
  'y el perfil vigente por perfil_por_id()');
reset role; set local request.jwt.claims to '';

set local role qtpillo_worker;
select ok((select count(*) from public.configuraciones) > 0, 'el worker conserva la lectura de configuraciones');
select is((select count(*)::int from antifraude.perfil_vigente()), 1, 'y el perfil vigente');
select is((select count(*)::int from antifraude.perfil_por_id(
            (select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v1'))), 1,
  'y perfil_por_id(), su lectura por corrida');
reset role;

set local role anon;
select ok(public.limites_captura() is not null, 'anon conserva limites_captura()');
select throws_ok($$select * from antifraude.perfil_vigente()$$, '42501', null, 'anon no ejecuta perfil_vigente()');
reset role;

select policies_are('public', 'configuraciones',
  array['configuraciones_select_backoffice','configuraciones_select_worker'],
  'configuraciones: lectura de validacion y worker; la escritura solo por publicar_configuracion()');
select policies_are('antifraude', 'perfiles_ejecucion',
  array['perfiles_ejecucion_select_backoffice','perfiles_ejecucion_select_worker'],
  'perfiles_ejecucion: lectura de validacion y worker; la escritura solo por las RPC de perfiles');
select policies_are('antifraude', 'perfil_modelos',
  array['perfil_modelos_select_backoffice','perfil_modelos_select_worker'],
  'perfil_modelos: lectura de validacion y worker; la escritura solo por crear_borrador_perfil()');

-- =============================================================================
-- 3. P-02 · gobierno del dataset
-- =============================================================================
insert into public.dataset_versiones (id, clave) values
  ('24000000-0000-4000-8000-0000000000f1', 'ds-2099-01-v1');
insert into public.dataset_distribucion (version_id, categoria, cantidad_declarada) values
  ('24000000-0000-4000-8000-0000000000f1', 'autentica', 10);

select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relrowsecurity
      and c.relname in ('dataset_versiones','dataset_distribucion','dataset_proveedores_remotos',
                        'dataset_transferencias','dataset_retiros')), 5,
  'las cinco tablas del gobierno del dataset tienen la RLS habilitada');

set local role authenticated;
set local request.jwt.claims to '{"sub":"24000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.dataset_versiones), 0, 'el ciudadano no ve versiones del dataset');
select is((select count(*)::int from public.dataset_distribucion), 0, 'ni su distribucion');
select is((select count(*)::int from public.dataset_retiros), 0, 'ni los retiros');
select throws_ok($$select count(*) from public.dataset_proveedores_remotos$$, '42501', null,
  'ni los proveedores remotos (sin GRANT)');
select throws_ok($$select count(*) from public.dataset_transferencias$$, '42501', null,
  'ni las transferencias (sin GRANT)');
select throws_ok($$select public.dataset_activar_version('24000000-0000-4000-8000-0000000000f1')$$, '42501', null,
  'el ciudadano no activa versiones del dataset');
select throws_ok($$select public.dataset_estado_corpus('24000000-0000-4000-8000-0000000000f1')$$, '42501', null,
  'ni consulta el estado del corpus privado');
reset role; set local request.jwt.claims to '';

set local role authenticated;
set local request.jwt.claims to '{"sub":"24000000-0000-4000-8000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.dataset_versiones where clave = 'ds-2099-01-v1'), 1,
  'el validador lee las versiones, como lee dataset_muestras');
select is((select count(*)::int from public.dataset_distribucion
            where version_id = '24000000-0000-4000-8000-0000000000f1'), 1, 'y su distribucion');
reset role; set local request.jwt.claims to '';

set local role qtpillo_worker;
select is((select count(*)::int from public.dataset_versiones where clave = 'ds-2099-01-v1'), 1,
  'el worker lee las versiones');
select lives_ok($$select public.dataset_estado_corpus('24000000-0000-4000-8000-0000000000f1')$$,
  'y ejecuta dataset_estado_corpus()');
reset role;

set local role anon;
select throws_ok($$select count(*) from public.dataset_versiones$$, '42501', null, 'anon no llega a dataset_versiones');
reset role;

select is(
  (select count(*)::int
     from (values ('anon'), ('authenticated')) r(rol)
     cross join (values ('public.dataset_estado_corpus(uuid)'), ('public.dataset_calcular_hash(uuid)'),
                        ('public.dataset_validar_version(uuid)'), ('public.dataset_activar_version(uuid)')) f(firma)
    where has_function_privilege(r.rol, f.firma, 'EXECUTE')), 0,
  'ni anon ni authenticated ejecutan las cuatro funciones dataset_*(uuid)');
select ok(has_function_privilege('service_role', 'public.dataset_estado_corpus(uuid)', 'EXECUTE')
      and has_function_privilege('service_role', 'public.dataset_calcular_hash(uuid)', 'EXECUTE')
      and has_function_privilege('service_role', 'public.dataset_validar_version(uuid)', 'EXECUTE')
      and has_function_privilege('service_role', 'public.dataset_activar_version(uuid)', 'EXECUTE'),
  'service_role (scripts de evaluacion) ejecuta las cuatro');
select ok(has_function_privilege('qtpillo_worker', 'public.dataset_estado_corpus(uuid)', 'EXECUTE')
      and has_function_privilege('qtpillo_worker', 'public.dataset_calcular_hash(uuid)', 'EXECUTE')
      and has_function_privilege('qtpillo_worker', 'public.dataset_validar_version(uuid)', 'EXECUTE')
      and not has_function_privilege('qtpillo_worker', 'public.dataset_activar_version(uuid)', 'EXECUTE'),
  'el worker consulta, calcula y valida, pero no activa');
select ok(has_function_privilege('qtpillo_api', 'public.dataset_estado_corpus(uuid)', 'EXECUTE')
      and has_function_privilege('qtpillo_api', 'public.dataset_calcular_hash(uuid)', 'EXECUTE')
      and not has_function_privilege('qtpillo_api', 'public.dataset_validar_version(uuid)', 'EXECUTE')
      and not has_function_privilege('qtpillo_api', 'public.dataset_activar_version(uuid)', 'EXECUTE'),
  'qtpillo_api solo consulta estado y hash');

-- E2: lectura de validacion y worker; la escritura de versiones es de funciones, y
-- ninguna politica queda sin el GRANT que la haria efectiva.
select policies_are('public', 'dataset_versiones',
  array['dataset_versiones_select_backoffice','dataset_versiones_select_worker'],
  'dataset_versiones: lectura de validacion y worker; se escribe solo por funciones');
select policies_are('public', 'dataset_distribucion',
  array['dataset_distribucion_select_backoffice','dataset_distribucion_select_worker',
        'dataset_distribucion_worker_write'],
  'dataset_distribucion: lectura de validacion y worker; escribe el worker');
select policies_are('public', 'dataset_retiros',
  array['dataset_retiros_select_backoffice','dataset_retiros_select_worker',
        'dataset_retiros_worker_insert'],
  'dataset_retiros: lectura de validacion y worker; inserta el worker');
select policies_are('public', 'dataset_proveedores_remotos', array[]::name[],
  'dataset_proveedores_remotos: sin politicas; ningun cliente la lee ni la escribe');
select policies_are('public', 'dataset_transferencias', array[]::name[],
  'dataset_transferencias: sin politicas; ningun cliente la lee ni la escribe');

-- =============================================================================
-- 4. A-03 · publicar_perfil(): atomica y solo de administrador
-- =============================================================================
-- Borrador completo (los modelos del perfil vigente) y borrador sin modelos.
select set_config('qtpillo.t24_vigente',
  (select clave from antifraude.perfiles_ejecucion where estado = 'vigente'), true);
insert into antifraude.perfiles_ejecucion (id, clave, estado, configuracion_pipeline_id,
  configuracion_pesos_id, configuracion_umbrales_id, configuracion_bandas_id, regla_agregacion)
select v.id::uuid, v.clave, 'borrador', p.configuracion_pipeline_id, p.configuracion_pesos_id,
       p.configuracion_umbrales_id, p.configuracion_bandas_id, p.regla_agregacion
  from antifraude.perfiles_ejecucion p
 cross join (values ('24000000-0000-4000-8000-0000000000c1', 'perfil-2099-02-v1'),
                    ('24000000-0000-4000-8000-0000000000c2', 'perfil-2099-02-v2')) as v(id, clave)
 where p.clave = current_setting('qtpillo.t24_vigente');
insert into antifraude.perfil_modelos (perfil_id, etapa, modelo_id)
select '24000000-0000-4000-8000-0000000000c1', pm.etapa, pm.modelo_id
  from antifraude.perfil_modelos pm
  join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id
 where p.clave = current_setting('qtpillo.t24_vigente');

select function_returns('antifraude', 'publicar_perfil', array['uuid'], 'uuid',
  'publicar_perfil(uuid) devuelve el uuid publicado');
select is_definer('antifraude', 'publicar_perfil', array['uuid'],
  'publicar_perfil es SECURITY DEFINER: la guarda de rol esta dentro');
select ok(has_function_privilege('authenticated', 'antifraude.publicar_perfil(uuid)', 'EXECUTE')
      and not has_function_privilege('anon', 'antifraude.publicar_perfil(uuid)', 'EXECUTE')
      and not has_function_privilege('qtpillo_worker', 'antifraude.publicar_perfil(uuid)', 'EXECUTE'),
  'EXECUTE solo para authenticated; ni anon ni el worker');

set local role authenticated;
set local request.jwt.claims to '{"sub":"24000000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_ok($$select antifraude.publicar_perfil('24000000-0000-4000-8000-0000000000c1')$$,
  '42501', 'publicar_perfil_no_autorizado: solo un administrador publica perfiles de ejecucion',
  'el validador no publica perfiles');
reset role; set local request.jwt.claims to '';

set local role authenticated;
set local request.jwt.claims to '{"sub":"24000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select antifraude.publicar_perfil('24000000-0000-4000-8000-0000000000c1')$$,
  '42501', 'publicar_perfil_no_autorizado: solo un administrador publica perfiles de ejecucion',
  'el ciudadano tampoco');
reset role; set local request.jwt.claims to '';

set local role authenticated;
set local request.jwt.claims to '{"sub":"24000000-0000-4000-8000-000000000005","role":"authenticated"}';
select throws_like($$select antifraude.publicar_perfil('24000000-0000-4000-8000-0000000000c2')$$,
  '%perfil_sin_modelos%', 'un borrador sin modelos para las etapas del piso no se publica');
select is((select clave from antifraude.perfiles_ejecucion where estado = 'vigente'),
  current_setting('qtpillo.t24_vigente'),
  'atomicidad: tras el fallo el perfil vigente anterior SIGUE vigente');
select is((select estado from antifraude.perfiles_ejecucion where id = '24000000-0000-4000-8000-0000000000c2'),
  'borrador'::public.estado_perfil, 'y el borrador invalido sigue en borrador');
select throws_like(
  $$select antifraude.publicar_perfil((select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v2'))$$,
  '%perfil_no_borrador%', 'un perfil retirado no se vuelve a publicar');
select throws_ok($$select antifraude.publicar_perfil(gen_random_uuid())$$, 'P0002', null,
  'un id inexistente falla con P0002');
select is(antifraude.publicar_perfil('24000000-0000-4000-8000-0000000000c1'),
  '24000000-0000-4000-8000-0000000000c1'::uuid, 'el administrador publica el borrador completo en una llamada');
select is((select count(*)::int from antifraude.perfiles_ejecucion where estado = 'vigente'), 1,
  'queda exactamente un perfil vigente');
select is((select clave from antifraude.perfiles_ejecucion where estado = 'vigente'), 'perfil-2099-02-v1',
  'y es el publicado');
select is((select estado from antifraude.perfiles_ejecucion where clave = current_setting('qtpillo.t24_vigente')),
  'retirado'::public.estado_perfil, 'el anterior quedo retirado en la misma transaccion');
select ok((select aprobacion_origen = 'backoffice' and aprobado_por = '24000000-0000-4000-8000-000000000005'
             from antifraude.perfiles_ejecucion where id = '24000000-0000-4000-8000-0000000000c1'),
  'la aprobacion la estampa el trigger con la persona que publica');
select ok((select upper(v1.vigencia) = lower(v2.vigencia)
             from antifraude.perfiles_ejecucion v1, antifraude.perfiles_ejecucion v2
            where v1.clave = current_setting('qtpillo.t24_vigente') and v2.clave = 'perfil-2099-02-v1'),
  'las dos vigencias son contiguas: sin hueco y sin solape');
select is((select clave from antifraude.perfil_por_id('24000000-0000-4000-8000-0000000000c1')),
  'perfil-2099-02-v1', 'la administracion lee el perfil publicado con perfil_por_id()');
reset role; set local request.jwt.claims to '';
set local role qtpillo_worker;
select is((select clave from antifraude.perfil_vigente()), 'perfil-2099-02-v1',
  'perfil_vigente() ya entrega al worker el perfil publicado');
reset role;

select skip('dos publicaciones concurrentes requieren dos sesiones; el arnes corre cada prueba en una conexion', 1);

-- =============================================================================
-- 5. P-04 · verificar_expediente(): fecha de la decision en Bogota
-- =============================================================================
do $$
begin
  update public.reportes set estado = 'en_analisis' where id = '24000000-0000-4000-8000-0000000000d1';
  update public.reportes set estado = 'en_revision' where id = '24000000-0000-4000-8000-0000000000d1';
  update public.reportes set decision_final_en = '2026-09-04 20:00:00-05'
   where id = '24000000-0000-4000-8000-0000000000d1';
  perform set_config('qtpillo.t24_numero_d',
    (select numero_expediente from public.reportes where id = '24000000-0000-4000-8000-0000000000d1'), false);
end
$$;

set local role anon;
select is(public.verificar_expediente(current_setting('qtpillo.t24_numero_d')) ->> 'decision_final_en', '2026-09-04',
  'una decision a las 20:00 del 4 de septiembre en Bogota se publica como 2026-09-04 (en UTC ya es el 5)');
reset role;

update public.reportes set decision_final_en = '2026-09-04 23:59:00-05'
 where id = '24000000-0000-4000-8000-0000000000d1';
select is(public.verificar_expediente(current_setting('qtpillo.t24_numero_d')) ->> 'decision_final_en', '2026-09-04',
  'a las 23:59 de Bogota sigue siendo el mismo dia');
update public.reportes set decision_final_en = '2026-09-05 00:30:00-05'
 where id = '24000000-0000-4000-8000-0000000000d1';
select is(public.verificar_expediente(current_setting('qtpillo.t24_numero_d')) ->> 'decision_final_en', '2026-09-05',
  'y a las 00:30 de Bogota ya es el dia siguiente');

set local role anon;
select is(
  (select array_agg(k order by k) from jsonb_object_keys(
     public.verificar_expediente(current_setting('qtpillo.t24_numero_d'))) as k),
  array['articulo_cnt','cadena','ciudad','codigo_infraccion','decision_final_en','estado','evidencias',
        'firma','numero_expediente','recibido_en','sellos','verificado_en'],
  'la salida conserva exactamente las 12 claves: la web valida claves exactas');
select matches(public.verificar_expediente(current_setting('qtpillo.t24_numero_d')) ->> 'recibido_en',
  '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}Z$', 'recibido_en sigue en UTC al minuto con Z');
reset role;

select volatility_is('public', 'verificar_expediente', array['text'], 'volatile',
  'verificar_expediente sigue siendo VOLATILE: registra cada consulta');
select is_definer('public', 'verificar_expediente', array['text'], 'y SECURITY DEFINER');
select ok(has_function_privilege('anon', 'public.verificar_expediente(text)', 'EXECUTE')
      and has_function_privilege('authenticated', 'public.verificar_expediente(text)', 'EXECUTE')
      and has_function_privilege('qtpillo_api', 'public.verificar_expediente(text)', 'EXECUTE'),
  'y conserva EXECUTE para anon, authenticated y qtpillo_api');

select * from finish();
rollback;
