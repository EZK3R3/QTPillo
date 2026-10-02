-- =============================================================================
-- QTPillo · test 131 · ciclo de vida completo de los clips · valida lote 131
-- Garantía: purgar_huerfanos_storage() extiende su unión a los buckets de clips
-- (`evidencias-clips-originales`, `evidencias-videos-temporales`) con el mismo umbral de fotos
-- (>8 días), sin repetir en 24 h, conservando firma y retorno; ejecutar_retencion() aplica las
-- políticas activas al video: al purgar el expediente borra los objetos/filas de
-- reportes_clips y clips_fotogramas y los videos temporales del reporte, y purga además los
-- videos temporales con `expira_en` pasado; conserva simulado/ejecutado_en/expediente/pii_perfil
-- y agrega conteos de video. Sin Vault (supabase test db sin configurar) las comprobaciones que
-- exigen llamar a la Storage API se omiten, igual que el patrón del test 124.
-- =============================================================================
begin;
select * from no_plan();

create function pg_temp.puede(p_rol text, p_firma text) returns boolean
language sql stable as $f$
  select case when to_regrole(p_rol) is null or to_regprocedure(p_firma) is null then null
              else has_function_privilege(p_rol::name, to_regprocedure(p_firma)::oid, 'EXECUTE') end
$f$;
grant execute on function pg_temp.puede(text, text) to public;

-- =============================================================================
-- 1. Forma de las funciones (firma congelada y buckets nuevos)
-- =============================================================================
select ok(to_regprocedure('public.purgar_huerfanos_storage(integer)') is not null,
  'purgar_huerfanos_storage(integer) conserva su firma');
select is(pg_get_function_result('public.purgar_huerfanos_storage(integer)'::regprocedure), 'integer',
  'purgar_huerfanos_storage sigue devolviendo integer');
select is(pg_get_function_result('public.ejecutar_retencion(boolean)'::regprocedure), 'jsonb',
  'ejecutar_retencion sigue devolviendo jsonb');
select ok(pg_get_functiondef('public.purgar_huerfanos_storage(integer)'::regprocedure)
            ilike '%evidencias-clips-originales%',
  'purgar_huerfanos_storage cubre el bucket de clips originales');
select ok(pg_get_functiondef('public.purgar_huerfanos_storage(integer)'::regprocedure)
            ilike '%evidencias-videos-temporales%',
  'purgar_huerfanos_storage cubre el bucket de videos temporales');
select ok(pg_get_functiondef('public.purgar_huerfanos_storage(integer)'::regprocedure)
            ilike '%reportes_clips%',
  'la purga de clips respeta la referencia en reportes_clips');
select ok(pg_get_functiondef('public.ejecutar_retencion(boolean)'::regprocedure) ilike '%limit v_lote%',
  'ejecutar_retencion acota cada politica por lote');
select ok(pg_get_functiondef('public.ejecutar_retencion(boolean)'::regprocedure)
            ilike '%purgar_huerfanos_storage(1000)%',
  'y delega los huerfanos en purgar_huerfanos_storage');
select ok(pg_get_functiondef('public.ejecutar_retencion(boolean)'::regprocedure) ilike '%clips_fotogramas%',
  'ejecutar_retencion alcanza clips_fotogramas');
select ok(pg_get_functiondef('public.ejecutar_retencion(boolean)'::regprocedure)
            ilike '%clips_videos_temporales%',
  'ejecutar_retencion alcanza los videos temporales');
select throws_ok($$select public.purgar_huerfanos_storage(0)$$, '22023', null,
  'el lote de purga va de 1 a 10000');
select is(pg_temp.puede('authenticated', 'public.purgar_huerfanos_storage(integer)'), false,
  'ningun cliente ejecuta la purga de huerfanos');
select is(pg_temp.puede('authenticated', 'public.ejecutar_retencion(boolean)'), false,
  'ningun cliente ejecuta la retencion');

-- =============================================================================
-- 2. Datos de prueba: dos reportes (vencido y vigente) con clip, fotogramas y temporales
-- =============================================================================
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000',
        '13100000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
        'clip_ciclo_vida@t131.test', now(), now())
on conflict (id) do nothing;

insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values
  ('13100000-0000-4000-8000-0000000000a1', '13100000-0000-4000-8000-000000000001',
   extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
   (select id from public.avisos_legales where vigente_hasta is null),
   (select sha256 from public.avisos_legales where vigente_hasta is null)),
  ('13100000-0000-4000-8000-0000000000a2', '13100000-0000-4000-8000-000000000001',
   extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
   (select id from public.avisos_legales where vigente_hasta is null),
   (select sha256 from public.avisos_legales where vigente_hasta is null));

-- El reporte vencido se transiciona por la máquina de estados hasta descartado y se envejece
-- 400 días: lo alcanzan reporte_descartado (30 d) y expediente (365 d).
update public.reportes set estado = 'en_analisis'
 where id = '13100000-0000-4000-8000-0000000000a1';
update public.reportes set estado = 'descartado'
 where id = '13100000-0000-4000-8000-0000000000a1';
update public.reportes
   set decision_final_en = now() - interval '400 days',
       estado_cambiado_en = now() - interval '400 days'
 where id = '13100000-0000-4000-8000-0000000000a1';

-- Clips originales (uno por reporte; ruta_storage única y WORM en evidencias-clips-originales).
insert into public.reportes_clips
  (reporte_id, ruta_storage, ruta_sha256, sha256_servidor, tamano_bytes, mime, duracion_s, estado)
values
  ('13100000-0000-4000-8000-0000000000a1',
   '13100000-0000-4000-8000-000000000001/13100000-0000-4000-8000-0000000000a1/13100000-0000-4000-8000-0000000000c1.mp4',
   'ruta-c1', repeat('a1', 32), 1000, 'video/mp4', 5, 'recibido'),
  ('13100000-0000-4000-8000-0000000000a2',
   '13100000-0000-4000-8000-000000000001/13100000-0000-4000-8000-0000000000a2/13100000-0000-4000-8000-0000000000c2.mp4',
   'ruta-c2', repeat('a2', 32), 1000, 'video/mp4', 5, 'recibido');

-- Fotogramas anonimizados (ruta con sufijo clave_i/recibida_i).
insert into public.clips_fotogramas
  (reporte_id, tipo, indice, ruta_storage, sha256, mime, tamano_bytes, ancho_px, alto_px)
values
  ('13100000-0000-4000-8000-0000000000a1', 'clave', 0,
   '13100000-0000-4000-8000-000000000001/13100000-0000-4000-8000-0000000000a1/13100000-0000-4000-8000-0000000000f1_clave_0.jpg',
   repeat('b1', 32), 'image/jpeg', 1000, 640, 480),
  ('13100000-0000-4000-8000-0000000000a2', 'clave', 0,
   '13100000-0000-4000-8000-000000000001/13100000-0000-4000-8000-0000000000a2/13100000-0000-4000-8000-0000000000f2_clave_0.jpg',
   repeat('b2', 32), 'image/jpeg', 1000, 640, 480);

-- Videos temporales: uno vigente (expira_en futuro), uno vencido por TTL (expira_en pasado).
insert into public.clips_videos_temporales
  (id, reporte_id, solicitado_por, ruta_storage, estado, expira_en)
values
  ('13100000-0000-4000-8000-0000000000e1', '13100000-0000-4000-8000-0000000000a1',
   '13100000-0000-4000-8000-000000000001',
   '13100000-0000-4000-8000-000000000001/13100000-0000-4000-8000-0000000000a1/13100000-0000-4000-8000-0000000000d1_temporal.mp4',
   'listo', now() - interval '1 hour'),
  ('13100000-0000-4000-8000-0000000000e2', '13100000-0000-4000-8000-0000000000a2',
   '13100000-0000-4000-8000-000000000001',
   '13100000-0000-4000-8000-000000000001/13100000-0000-4000-8000-0000000000a2/13100000-0000-4000-8000-0000000000d2_temporal.mp4',
   'listo', now() + interval '1 hour');

select is((select count(*)::int from public.reportes_clips
            where reporte_id = '13100000-0000-4000-8000-0000000000a1'), 1,
  'fixture: el reporte vencido tiene su clip');

-- =============================================================================
-- 3. Retención simulada: el video del expediente vencido se elimina, el vigente se conserva
-- =============================================================================
select lives_ok($$select public.ejecutar_retencion(true)$$,
  'ejecutar_retencion(simular := true) corre sin red');

select is((select count(*)::int from public.reportes_clips
            where reporte_id = '13100000-0000-4000-8000-0000000000a1'), 0,
  'el clip original del reporte vencido se elimina');
select is((select count(*)::int from public.clips_fotogramas
            where reporte_id = '13100000-0000-4000-8000-0000000000a1'), 0,
  'los fotogramas anonimizados del reporte vencido se eliminan');
select is((select count(*)::int from public.clips_videos_temporales
            where reporte_id = '13100000-0000-4000-8000-0000000000a1'), 0,
  'los videos temporales del reporte vencido se eliminan');

select is((select count(*)::int from public.reportes_clips
            where reporte_id = '13100000-0000-4000-8000-0000000000a2'), 1,
  'el clip del reporte vigente se conserva');
select is((select count(*)::int from public.clips_fotogramas
            where reporte_id = '13100000-0000-4000-8000-0000000000a2'), 1,
  'los fotogramas del reporte vigente se conservan');
select is((select count(*)::int from public.clips_videos_temporales
            where id = '13100000-0000-4000-8000-0000000000e2'), 1,
  'el video temporal vigente (expira_en futuro) se conserva');
select is((select count(*)::int from public.clips_videos_temporales
            where id = '13100000-0000-4000-8000-0000000000e1'), 0,
  'el video temporal con expira_en pasado se elimina');

select ok(exists (select 1 from public.custodia_eventos
                   where reporte_id = '13100000-0000-4000-8000-0000000000a1'
                     and accion = 'retencion_solicitada' and objeto_tipo = 'evidencia'
                     and payload ->> 'objeto' = 'clip'),
  'se emite retencion_solicitada del clip antes de borrarlo');
select ok(exists (select 1 from public.custodia_eventos
                   where reporte_id = '13100000-0000-4000-8000-0000000000a1'
                     and accion = 'retencion_solicitada' and objeto_tipo = 'evidencia'
                     and payload ->> 'objeto' = 'fotograma'),
  'se emite retencion_solicitada del fotograma');
select ok(exists (select 1 from public.custodia_eventos
                   where reporte_id = '13100000-0000-4000-8000-0000000000a1'
                     and accion = 'retencion_solicitada' and objeto_tipo = 'evidencia'
                     and payload ->> 'objeto' = 'video_temporal'),
  'se emite retencion_solicitada del video temporal');

select ok((select public.ejecutar_retencion(true) ?& array['simulado','ejecutado_en','expediente','pii_perfil']),
  'ejecutar_retencion(true) conserva simulado/ejecutado_en/expediente/pii_perfil');
select ok((select public.ejecutar_retencion(true) ? 'clips_temporales_vencidos'),
  'y la salida incluye el conteo de video temporales vencidos por TTL');

select is((select estado from public.reportes
            where id = '13100000-0000-4000-8000-0000000000a1'),
  'purgado'::public.estado_reporte, 'el expediente vencido pasa a purgado');
select isnt((select estado from public.reportes
              where id = '13100000-0000-4000-8000-0000000000a2'),
  'purgado'::public.estado_reporte, 'el expediente vigente no se purga');

-- =============================================================================
-- 4. Purga de huérfanos de clips y temporales (requiere Vault; si falta, se omite)
-- =============================================================================
-- Objetos de prueba con el prefijo del test, nunca objetos reales.
insert into storage.objects (bucket_id, name, owner, created_at)
values
  ('evidencias-clips-originales',
   '13100000-0000-4000-8000-000000000001/13100000-0000-4000-8000-0000000000b1/13100000-0000-4000-8000-0000000000c9.mp4',
   '13100000-0000-4000-8000-000000000001', now() - interval '9 days'),
  ('evidencias-clips-originales',
   '13100000-0000-4000-8000-000000000001/13100000-0000-4000-8000-0000000000b2/13100000-0000-4000-8000-0000000000ca.mp4',
   '13100000-0000-4000-8000-000000000001', now() - interval '2 days'),
  -- Referenciado: su nombre es la ruta del clip vigente (reportes_clips la tiene), a 9 días.
  ('evidencias-clips-originales',
   '13100000-0000-4000-8000-000000000001/13100000-0000-4000-8000-0000000000a2/13100000-0000-4000-8000-0000000000c2.mp4',
   '13100000-0000-4000-8000-000000000001', now() - interval '9 days');

select set_config('qtpillo.t131_purga',
  case when public.vault_secreto('supabase_url') is null then 'sin_vault'
       else public.purgar_huerfanos_storage(5000)::text end, true);

select case when current_setting('qtpillo.t131_purga') = 'sin_vault'
         then skip('sin los secretos de Vault no se llama a la Storage API', 1)
         else ok(current_setting('qtpillo.t131_purga')::int >= 1,
                 'purgar_huerfanos_storage pide el borrado del clip huérfano de mas de 8 dias') end;
select case when current_setting('qtpillo.t131_purga') = 'sin_vault'
         then skip('sin los secretos de Vault no se llama a la Storage API', 1)
         else is((select intentos from public.storage_purgas_huerfanos
                   where nombre = '13100000-0000-4000-8000-000000000001/13100000-0000-4000-8000-0000000000b1/13100000-0000-4000-8000-0000000000c9.mp4'),
                 1, 'y registra la solicitud del clip huerfano') end;
select case when current_setting('qtpillo.t131_purga') = 'sin_vault'
         then skip('sin los secretos de Vault no se llama a la Storage API', 1)
         else is((select count(*)::int from public.storage_purgas_huerfanos
                   where nombre like '13100000-0000-4000-8000-000000000001/13100000-0000-4000-8000-0000000000b2/%'),
                 0, 'un clip de 2 dias (recibo vigente) no se purga') end;
select case when current_setting('qtpillo.t131_purga') = 'sin_vault'
         then skip('sin los secretos de Vault no se llama a la Storage API', 1)
         else is((select count(*)::int from public.storage_purgas_huerfanos
                   where nombre = '13100000-0000-4000-8000-000000000001/13100000-0000-4000-8000-0000000000a2/13100000-0000-4000-8000-0000000000c2.mp4'),
                 0, 'un clip referenciado por reportes_clips no se purga') end;

select set_config('qtpillo.t131_purga2',
  case when current_setting('qtpillo.t131_purga') = 'sin_vault' then 'sin_vault'
       else public.purgar_huerfanos_storage(5000)::text end, true);
select case when current_setting('qtpillo.t131_purga') = 'sin_vault'
         then skip('sin los secretos de Vault no se llama a la Storage API', 1)
         else is((select intentos from public.storage_purgas_huerfanos
                   where nombre = '13100000-0000-4000-8000-000000000001/13100000-0000-4000-8000-0000000000b1/13100000-0000-4000-8000-0000000000c9.mp4'),
                 1, 'una segunda corrida no vuelve a pedir en 24 h el mismo clip') end;

select * from finish();
rollback;
