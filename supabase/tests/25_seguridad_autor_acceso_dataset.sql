-- =============================================================================
-- QTPillo · test 25 · seguridad del autor, acceso a evidencias y gobierno del dataset
-- Cubre E1.1, E1.2, E1.3, E2 y E3 (sdd/reto1-bo-base-datos/spec) · valida lote 36
-- Garantia: el mapa forense no llega al autor por ninguna de sus tres barreras (fila de
-- evidencias, politica de Storage y registrar_acceso_evidencia), mientras redactada y
-- miniatura siguen legibles en la ruta que escribe el worker; el autor no lee analisis,
-- clasificaciones ni decisiones y su superficie es v_mis_reportes sobre mis_reportes();
-- neuralmask_derivada_valida es solo del worker; qtpillo_api abre derivadas como
-- integracion y ningun original; dataset_versiones cambia solo por funciones y
-- transiciones validas, con una unica version activa; app_es_administrador() es el
-- criterio de administracion.
-- =============================================================================
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
-- Membresia y acceso a pgTAP se revierten con el ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
select plan(78);

-- q() devuelve el resultado como texto o 'ERROR <sqlstate>: <mensaje>': un objeto que no
-- existe produce un fallo legible en lugar de abortar el archivo. puede() es NULL si el
-- rol o la firma no existen.
create function pg_temp.q(p_sql text) returns text
language plpgsql as $f$
declare v text;
begin
  execute p_sql into v;
  return v;
exception when others then
  return 'ERROR ' || sqlstate || ': ' || sqlerrm;
end $f$;
create function pg_temp.puede(p_rol text, p_firma text) returns boolean
language sql stable as $f$
  select case when to_regrole(p_rol) is null or to_regprocedure(p_firma) is null then null
              else has_function_privilege(p_rol::name, to_regprocedure(p_firma)::oid, 'EXECUTE') end
$f$;
grant execute on function pg_temp.q(text), pg_temp.puede(text, text) to public;

-- ── Identidades ─────────────────────────────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','25000000-0000-4000-8000-000000000001','authenticated','authenticated','autor@t25.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','25000000-0000-4000-8000-000000000002','authenticated','authenticated','otro@t25.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','25000000-0000-4000-8000-000000000003','authenticated','authenticated','val@t25.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','25000000-0000-4000-8000-000000000004','authenticated','authenticated','admin@t25.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'validador'     where id = '25000000-0000-4000-8000-000000000003';
update public.perfiles set rol = 'administrador' where id = '25000000-0000-4000-8000-000000000004';

-- ── Expediente A1 del autor: original, derivadas del worker, corrida, clasificacion y
--    decision; reporte B1 de otro ciudadano ─────────────────────────────────────
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
select v.id::uuid, v.autor::uuid,
       extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
       (select id from public.avisos_legales where vigente_hasta is null),
       (select sha256 from public.avisos_legales where vigente_hasta is null)
  from (values ('25000000-0000-4000-8000-0000000000a1', '25000000-0000-4000-8000-000000000001'),
               ('25000000-0000-4000-8000-0000000000b1', '25000000-0000-4000-8000-000000000002')) as v(id, autor);

insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                               tamano_bytes, sha256_servidor, hash_cliente)
values ('25000000-0000-4000-8000-0000000000e1', '25000000-0000-4000-8000-0000000000a1',
        'original', 1, 'evidencias-originales',
        '25000000-0000-4000-8000-000000000001/25000000-0000-4000-8000-0000000000a1/25000000-0000-4000-8000-0000000000e1.jpg',
        'image/jpeg', 500000, repeat('ab', 32), repeat('ab', 32));

-- Ruta del worker: {evidencia_id}/{evidencia_id}/{evidencia_id}_{tipo}.jpg. La quinta es una
-- redactada purgada de otro modelo, con el objeto aun presente.
insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                               tamano_bytes, sha256_servidor, derivada_de, modelo_id,
                               regiones_redactadas, purgado_en)
select v.id::uuid, '25000000-0000-4000-8000-0000000000a1', v.tipo::public.tipo_evidencia,
       case when v.purgado is null then 1 else 2 end,
       'evidencias-derivadas', v.ruta, v.mime, 40000, v.sha,
       '25000000-0000-4000-8000-0000000000e1',
       (select id from public.modelos_ia where clave = v.modelo),
       case when v.tipo = 'mapa_forense' then null
            else '[{"tipo":"placa","bbox":[0.1,0.1,0.2,0.1]}]'::jsonb end,
       v.purgado
  from (values
    ('25000000-0000-4000-8000-0000000000e2', 'redactada',
     '25000000-0000-4000-8000-0000000000e1/25000000-0000-4000-8000-0000000000e1/25000000-0000-4000-8000-0000000000e1_redactada.jpg',
     'image/jpeg', repeat('c1', 32), 'redaccion-egoblur-gen2', null::timestamptz),
    ('25000000-0000-4000-8000-0000000000e3', 'miniatura',
     '25000000-0000-4000-8000-0000000000e1/25000000-0000-4000-8000-0000000000e1/25000000-0000-4000-8000-0000000000e1_miniatura.jpg',
     'image/jpeg', repeat('c2', 32), 'redaccion-egoblur-gen2', null::timestamptz),
    ('25000000-0000-4000-8000-0000000000e4', 'mapa_forense',
     '25000000-0000-4000-8000-0000000000e1/25000000-0000-4000-8000-0000000000e1/25000000-0000-4000-8000-0000000000e1_mapa_forense.png',
     'image/png', repeat('c3', 32), 'splicing-trufor', null::timestamptz),
    ('25000000-0000-4000-8000-0000000000e5', 'redactada',
     '25000000-0000-4000-8000-0000000000e1/25000000-0000-4000-8000-0000000000e1/25000000-0000-4000-8000-0000000000e1_redactada.webp',
     'image/webp', repeat('c4', 32), 'deteccion-objetos', now())
  ) as v(id, tipo, ruta, mime, sha, modelo, purgado);

insert into storage.objects (bucket_id, name)
select 'evidencias-derivadas', e.ruta_storage
  from public.evidencias e
 where e.reporte_id = '25000000-0000-4000-8000-0000000000a1' and e.tipo <> 'original';

select set_config('qtpillo.t25_redactada',
  '25000000-0000-4000-8000-0000000000e1/25000000-0000-4000-8000-0000000000e1/25000000-0000-4000-8000-0000000000e1_redactada.jpg', false);
select set_config('qtpillo.t25_miniatura',
  '25000000-0000-4000-8000-0000000000e1/25000000-0000-4000-8000-0000000000e1/25000000-0000-4000-8000-0000000000e1_miniatura.jpg', false);
select set_config('qtpillo.t25_mapa',
  '25000000-0000-4000-8000-0000000000e1/25000000-0000-4000-8000-0000000000e1/25000000-0000-4000-8000-0000000000e1_mapa_forense.png', false);
select set_config('qtpillo.t25_purgada',
  '25000000-0000-4000-8000-0000000000e1/25000000-0000-4000-8000-0000000000e1/25000000-0000-4000-8000-0000000000e1_redactada.webp', false);

insert into public.analisis (id, reporte_id, version)
values ('25000000-0000-4000-8000-0000000000c1', '25000000-0000-4000-8000-0000000000a1', 1);
insert into public.clasificaciones (analisis_id, reporte_id, fuente, codigo_infraccion, confianza,
                                    razonamiento, esquema_valido, modelo_id, prompt_version)
values ('25000000-0000-4000-8000-0000000000c1', '25000000-0000-4000-8000-0000000000a1', 'vlm', 'C.02',
        0.9, 'vehiculo estacionado sobre el anden', true,
        (select id from public.modelos_ia where clave = 'vlm-innti-dev'), 'p1');
update public.reportes set estado = 'en_analisis' where id = '25000000-0000-4000-8000-0000000000a1';
update public.reportes set estado = 'en_revision' where id = '25000000-0000-4000-8000-0000000000a1';
-- devolver deja el reporte en devuelto y crea la corrida version 2.
insert into public.decisiones (reporte_id, validador_id, accion, categoria_motivo, motivo)
values ('25000000-0000-4000-8000-0000000000a1', '25000000-0000-4000-8000-000000000003', 'devolver',
        'evidencia_insuficiente', 'Motivo de devolucion de la prueba 25');

select ok(
  (select count(*) from public.analisis where reporte_id = '25000000-0000-4000-8000-0000000000a1') = 2
  and (select count(*) from public.clasificaciones where reporte_id = '25000000-0000-4000-8000-0000000000a1') = 1
  and (select count(*) from public.decisiones where reporte_id = '25000000-0000-4000-8000-0000000000a1') = 1
  and (select count(*) from storage.objects where bucket_id = 'evidencias-derivadas'
         and name in (current_setting('qtpillo.t25_redactada'), current_setting('qtpillo.t25_miniatura'),
                      current_setting('qtpillo.t25_mapa'), current_setting('qtpillo.t25_purgada'))) = 4,
  'fixture: dos corridas, una clasificacion, una decision y cuatro objetos derivados');

-- =============================================================================
-- 1. Mapa forense: tres barreras; redactada y miniatura en la ruta del worker
-- =============================================================================
-- E1.1: barrera 1, la fila de evidencias
set local role authenticated;
set local request.jwt.claims to '{"sub":"25000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.evidencias where tipo = 'mapa_forense'), 0,
  'el autor no lee la fila de su mapa forense: localiza la manipulacion con mas detalle que el score');
select is((select count(*)::int from public.evidencias
            where id in ('25000000-0000-4000-8000-0000000000e2','25000000-0000-4000-8000-0000000000e3')), 2,
  'y si lee las filas de su redactada y su miniatura');
select is((select count(*)::int from public.evidencias where tipo = 'original'), 1,
  'y la fila de su original');

-- E1.1: barrera 2, la politica de Storage
select is((select count(*)::int from storage.objects
            where bucket_id = 'evidencias-derivadas' and name = current_setting('qtpillo.t25_mapa')), 0,
  'el autor no ve el objeto de su mapa forense en Storage');
select is((select count(*)::int from storage.objects
            where bucket_id = 'evidencias-derivadas'
              and name in (current_setting('qtpillo.t25_redactada'), current_setting('qtpillo.t25_miniatura'))), 2,
  've los objetos de su redactada y su miniatura en la ruta del worker, por pertenencia al reporte');
select is((select count(*)::int from storage.objects
            where bucket_id = 'evidencias-derivadas' and name = current_setting('qtpillo.t25_purgada')), 0,
  'no ve el objeto de una derivada purgada');

-- E1.1: barrera 3, registrar_acceso_evidencia
select throws_like(
  $$select * from public.registrar_acceso_evidencia('25000000-0000-4000-8000-0000000000e4')$$,
  '%acceso_denegado%', 'registrar_acceso_evidencia niega al autor su mapa forense');
select is((select ttl_segundos from public.registrar_acceso_evidencia('25000000-0000-4000-8000-0000000000e2')), 300,
  'el autor abre su redactada con TTL 300');
select is((select ttl_segundos from public.registrar_acceso_evidencia('25000000-0000-4000-8000-0000000000e3')), 300,
  'y su miniatura');
reset role; set local request.jwt.claims to '';

set local role authenticated;
set local request.jwt.claims to '{"sub":"25000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::int from storage.objects
            where bucket_id = 'evidencias-derivadas'
              and name in (current_setting('qtpillo.t25_redactada'), current_setting('qtpillo.t25_miniatura'),
                           current_setting('qtpillo.t25_mapa'))), 0,
  'otro ciudadano no ve ningun objeto derivado ajeno');
select is((select count(*)::int from public.evidencias where reporte_id = '25000000-0000-4000-8000-0000000000a1'), 0,
  'ni las filas de evidencias ajenas');
select throws_like(
  $$select * from public.registrar_acceso_evidencia('25000000-0000-4000-8000-0000000000e2')$$,
  '%acceso_denegado%', 'ni abre la redactada ajena');
reset role; set local request.jwt.claims to '';

set local role authenticated;
set local request.jwt.claims to '{"sub":"25000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::int from storage.objects
            where bucket_id = 'evidencias-derivadas'
              and name in (current_setting('qtpillo.t25_redactada'), current_setting('qtpillo.t25_miniatura'),
                           current_setting('qtpillo.t25_mapa'), current_setting('qtpillo.t25_purgada'))), 4,
  'el validador ve todos los objetos derivados, mapa forense incluido');
select is((select count(*)::int from public.evidencias
            where tipo = 'mapa_forense' and reporte_id = '25000000-0000-4000-8000-0000000000a1'), 1,
  'y la fila del mapa forense');
select is((select ttl_segundos from public.registrar_acceso_evidencia('25000000-0000-4000-8000-0000000000e4')), 300,
  'y lo abre con TTL 300');
reset role; set local request.jwt.claims to '';

-- =============================================================================
-- 2. Superficie del autor: v_mis_reportes sobre mis_reportes()
-- =============================================================================
-- E1.2: el autor no lee analisis, clasificaciones ni decisiones
set local role authenticated;
set local request.jwt.claims to '{"sub":"25000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.analisis), 0,
  'el autor no lee analisis: su estado le llega por v_mis_reportes');
select is((select count(*)::int from public.clasificaciones), 0,
  'ni clasificaciones: confianza, modelo y prompt no son informacion del autor');
select is((select count(*)::int from public.decisiones), 0,
  'ni decisiones: el motivo y quien decide no se exponen al autor');
select is((select count(*)::int from public.v_mis_reportes), 1, 'v_mis_reportes le devuelve su unico reporte');
select is((select reporte_id from public.v_mis_reportes), '25000000-0000-4000-8000-0000000000a1'::uuid,
  'que es el suyo');
select is((select estado from public.v_mis_reportes), 'devuelto'::public.estado_reporte, 'con el estado del reporte');
select is((select analisis_version from public.v_mis_reportes), 2::smallint,
  'con la version de la corrida vigente, la creada al devolver');
select is((select decision_accion from public.v_mis_reportes), 'devolver'::public.accion_decision,
  'y la ultima accion humana');
reset role; set local request.jwt.claims to '';

set local role authenticated;
set local request.jwt.claims to '{"sub":"25000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select array_agg(reporte_id) from public.v_mis_reportes),
  array['25000000-0000-4000-8000-0000000000b1'::uuid], 'otro ciudadano recibe solo su reporte');
reset role; set local request.jwt.claims to '';

set local role authenticated;
set local request.jwt.claims to '{"sub":"25000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.v_mis_reportes where reporte_id in
            ('25000000-0000-4000-8000-0000000000a1','25000000-0000-4000-8000-0000000000b1')), 0,
  'mis_reportes filtra por autor: el validador no recibe reportes ajenos por esta superficie');
reset role; set local request.jwt.claims to '';

-- E1.2: estructura de la superficie
select is(
  array(select column_name::text || ':' || udt_name::text from information_schema.columns
         where table_schema = 'public' and table_name = 'v_mis_reportes' order by ordinal_position),
  array['reporte_id:uuid','numero_expediente:text','estado:estado_reporte','analisis_estado:estado_analisis',
        'analisis_version:int2','analisis_creado_en:timestamptz','analisis_finalizado_en:timestamptz',
        'decision_accion:accion_decision','decision_codigo_confirmado:text','decision_creado_en:timestamptz'],
  'v_mis_reportes conserva sus 10 columnas con nombre, orden y tipo');
select ok(coalesce((select reloptions from pg_class where oid = 'public.v_mis_reportes'::regclass)
                   @> array['security_invoker=true'], false),
  'v_mis_reportes es security_invoker: no es una vista definer');
select ok(coalesce((select definition from pg_views where schemaname = 'public' and viewname = 'v_mis_reportes')
                   ~ 'mis_reportes\(\)', false),
  'v_mis_reportes se apoya en mis_reportes()');
select has_function('public', 'mis_reportes', array[]::name[], 'existe public.mis_reportes()');
select is_definer('public', 'mis_reportes', array[]::name[],
  'mis_reportes() es SECURITY DEFINER: su salida es la lista blanca de columnas');
select is((select proconfig from pg_proc where oid = to_regprocedure('public.mis_reportes()')),
  (select proconfig from pg_proc where oid = 'public.app_rol()'::regprocedure),
  'mis_reportes() fija search_path vacio');
select is(pg_temp.puede('authenticated', 'public.mis_reportes()'), true, 'authenticated ejecuta mis_reportes()');
select is(pg_temp.puede('anon', 'public.mis_reportes()'), false, 'anon no ejecuta mis_reportes()');

-- =============================================================================
-- 3. neuralmask_derivada_valida: solo el worker
-- =============================================================================
-- E1.3
select is(pg_temp.puede('authenticated', 'public.neuralmask_derivada_valida(uuid,uuid)'), false,
  'authenticated no ejecuta neuralmask_derivada_valida: revela si existe una derivada reconciliada');
select is(pg_temp.puede('anon', 'public.neuralmask_derivada_valida(uuid,uuid)'), false,
  'anon tampoco');
select is(pg_temp.puede('qtpillo_worker', 'public.neuralmask_derivada_valida(uuid,uuid)'), true,
  'el worker si: reutiliza la derivada antes de generarla');
set local role authenticated;
set local request.jwt.claims to '{"sub":"25000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select public.neuralmask_derivada_valida('25000000-0000-4000-8000-0000000000e1', gen_random_uuid())$$,
  '42501', null, 'un autor que la invoca recibe 42501');
reset role; set local request.jwt.claims to '';

-- =============================================================================
-- 4. Accesos de integracion, validacion, administracion y pipeline
-- =============================================================================
-- E3: qtpillo_api abre derivadas como integracion
set local role qtpillo_api;
select is(pg_temp.q($$select ttl_segundos::text from public.registrar_acceso_evidencia('25000000-0000-4000-8000-0000000000e2')$$),
  '300', 'qtpillo_api abre una redactada con TTL 300');
select is(pg_temp.q($$select ttl_segundos::text from public.registrar_acceso_evidencia('25000000-0000-4000-8000-0000000000e3')$$),
  '300', 'y una miniatura');
select throws_like(
  $$select * from public.registrar_acceso_evidencia('25000000-0000-4000-8000-0000000000e1')$$,
  '%acceso_denegado%', 'qtpillo_api no abre un original: exige una persona administradora con motivo');
reset role;

select is((select count(*)::int from public.custodia_eventos
            where reporte_id = '25000000-0000-4000-8000-0000000000a1' and accion = 'evidencia_accedida'
              and actor_tipo = 'integracion' and actor_id is null
              and payload ->> 'evidencia_id' = '25000000-0000-4000-8000-0000000000e2'), 1,
  'el acceso de integracion queda en la cadena como actor integracion, sin actor_id');
select is((select count(*)::int from public.auditoria_log
            where accion = 'evidencia.url_firmada' and actor_tipo = 'integracion' and actor_id is null
              and objeto_id = '25000000-0000-4000-8000-0000000000e2'), 1,
  'y en auditoria_log');
select is((select count(*)::int from public.custodia_eventos
            where reporte_id = '25000000-0000-4000-8000-0000000000a1' and accion = 'evidencia_accedida'
              and actor_tipo = 'integracion' and payload ? 'motivo_codigo'), 0,
  'el acceso de integracion no lleva motivo_codigo');
select is((select count(*)::int from public.custodia_eventos
            where reporte_id = '25000000-0000-4000-8000-0000000000a1' and accion = 'evidencia_accedida'
              and actor_tipo = 'integracion'
              and payload ->> 'evidencia_id' = '25000000-0000-4000-8000-0000000000e1'), 0,
  'y el original no registra ningun acceso de integracion');

-- E3: el validador no abre originales
set local role authenticated;
set local request.jwt.claims to '{"sub":"25000000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_like(
  $$select * from public.registrar_acceso_evidencia('25000000-0000-4000-8000-0000000000e1', 'peritaje_judicial')$$,
  '%acceso_denegado%', 'un validador no abre un original, ni con motivo codificado');
reset role; set local request.jwt.claims to '';

set local role authenticated;
set local request.jwt.claims to '{"sub":"25000000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_like(
  $$select * from public.registrar_acceso_evidencia('25000000-0000-4000-8000-0000000000e1')$$,
  '%motivo_no_codificado%', 'la persona administradora sin motivo codificado no abre el original');
select is((select ttl_segundos from public.registrar_acceso_evidencia('25000000-0000-4000-8000-0000000000e1', 'investigacion_fraude')),
  60, 'con motivo codificado lo abre con TTL 60');
reset role; set local request.jwt.claims to '';

set local role qtpillo_worker;
select is((select ttl_segundos from public.registrar_acceso_evidencia('25000000-0000-4000-8000-0000000000e1')), 60,
  'el pipeline abre el original con TTL 60');
reset role;
select ok(exists (select 1 from public.custodia_eventos
                   where reporte_id = '25000000-0000-4000-8000-0000000000a1' and accion = 'evidencia_accedida'
                     and actor_tipo = 'ia' and not (payload ? 'motivo_codigo')
                     and payload ->> 'evidencia_id' = '25000000-0000-4000-8000-0000000000e1'),
  'como actor ia y sin motivo_codigo');

select is(pg_temp.puede('qtpillo_api', 'public.registrar_acceso_evidencia(uuid,text)'), true,
  'qtpillo_api ejecuta registrar_acceso_evidencia');
select is(pg_temp.puede('anon', 'public.registrar_acceso_evidencia(uuid,text)'), false,
  'anon no');

-- =============================================================================
-- 5. app_es_administrador(): unico criterio de administracion
-- =============================================================================
select has_function('public', 'app_es_administrador', array[]::name[], 'existe public.app_es_administrador()');
select function_returns('public', 'app_es_administrador', array[]::name[], 'boolean', 'devuelve boolean');
select is_definer('public', 'app_es_administrador', array[]::name[], 'es SECURITY DEFINER');
select volatility_is('public', 'app_es_administrador', array[]::name[], 'stable', 'y STABLE');
select is((select proconfig from pg_proc where oid = to_regprocedure('public.app_es_administrador()')),
  (select proconfig from pg_proc where oid = 'public.app_rol()'::regprocedure),
  'con search_path vacio');
select is(pg_temp.puede('authenticated', 'public.app_es_administrador()'), true, 'authenticated la ejecuta');
select is(pg_temp.puede('anon', 'public.app_es_administrador()'), false, 'anon no');

set local role authenticated;
set local request.jwt.claims to '{"sub":"25000000-0000-4000-8000-000000000004","role":"authenticated"}';
select is(pg_temp.q('select public.app_es_administrador()::text'), 'true', 'true para la persona administradora');
reset role; set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"25000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is(pg_temp.q('select public.app_es_administrador()::text'), 'false', 'false para un validador');
reset role; set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"25000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(pg_temp.q('select public.app_es_administrador()::text'), 'false', 'false para un ciudadano');
reset role; set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"25000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":true}';
select is(pg_temp.q('select public.app_es_administrador()::text'), 'false', 'false para una sesion anonima');
reset role; set local request.jwt.claims to '';

-- =============================================================================
-- 6. Gobierno del dataset: escritura por funciones, transiciones y una version activa
-- =============================================================================
-- Aislamiento: ninguna version activa previa interfiere con el indice unico.
update public.dataset_versiones set estado = 'retirado', retirado_en = now() where estado = 'activo';
insert into public.dataset_versiones (id, clave, estado, validado_en, activado_en, retirado_en) values
  ('25000000-0000-4000-8000-0000000000d1', 'ds-2098-01-v1', 'borrador', null,  null,  null),
  ('25000000-0000-4000-8000-0000000000d2', 'ds-2098-01-v2', 'validado', now(), null,  null),
  ('25000000-0000-4000-8000-0000000000d3', 'ds-2098-01-v3', 'retirado', now(), now(), now()),
  ('25000000-0000-4000-8000-0000000000d4', 'ds-2098-01-v4', 'validado', now(), null,  null);

-- E2: escritura directa denegada
set local role authenticated;
set local request.jwt.claims to '{"sub":"25000000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_ok($$insert into public.dataset_versiones (clave) values ('ds-2098-01-v9')$$,
  '42501', null, 'ni la persona administradora inserta versiones directamente: nacen por funciones');
select throws_ok($$update public.dataset_versiones set semilla = 7 where id = '25000000-0000-4000-8000-0000000000d1'$$,
  '42501', null, 'ni las actualiza directamente');
reset role; set local request.jwt.claims to '';

set local role qtpillo_worker;
select throws_ok($$insert into public.dataset_versiones (clave) values ('ds-2098-01-v8')$$,
  '42501', null, 'el worker tampoco inserta versiones');
reset role;

-- E2: transiciones
select throws_like(
  $$update public.dataset_versiones set estado = 'activo', validado_en = now(), activado_en = now()
     where id = '25000000-0000-4000-8000-0000000000d1'$$,
  '%dataset_version_transicion_invalida%', 'borrador -> activo no es valida: una version se valida antes de activarse');
select throws_like(
  $$update public.dataset_versiones set estado = 'activo', retirado_en = null
     where id = '25000000-0000-4000-8000-0000000000d3'$$,
  '%dataset_version_transicion_invalida%', 'retirado es terminal: no vuelve a activo');
select throws_ok(
  $$update public.dataset_versiones set clave = 'ds-2098-01-v7' where id = '25000000-0000-4000-8000-0000000000d2'$$,
  'P0001', null, 'la clave de una version es inmutable');
select throws_ok(
  $$update public.dataset_versiones set dataset_hash = repeat('a', 64) where id = '25000000-0000-4000-8000-0000000000d2'$$,
  'P0001', null, 'dataset_hash solo se fija al pasar de borrador a validado');
select lives_ok(
  $$update public.dataset_versiones set estado = 'activo', activado_en = now()
     where id = '25000000-0000-4000-8000-0000000000d2'$$,
  'validado -> activo es valida');

-- E2: una sola version activa
select ok(coalesce((select i.indisunique and pg_get_expr(i.indpred, i.indrelid) like '%activo%'
                      from pg_index i where i.indexrelid = to_regclass('public.dataset_versiones_un_activo')), false),
  'existe el indice unico parcial dataset_versiones_un_activo sobre las versiones activas');
select throws_ok(
  $$update public.dataset_versiones set estado = 'activo', activado_en = now()
     where id = '25000000-0000-4000-8000-0000000000d4'$$,
  '23505', null, 'una segunda version activa viola el indice unico');

-- E2: sin politicas inertes
select is(
  array(select policyname::text from pg_policies
         where schemaname = 'public'
           and policyname in ('dataset_versiones_admin_write','dataset_versiones_insert_worker',
                              'dataset_distribucion_admin_write','dataset_retiros_admin_write',
                              'dataset_proveedores_admin_all','dataset_transferencias_admin_all')
         order by 1),
  array[]::text[],
  'no existen las politicas de escritura del gobierno del dataset que carecen de GRANT');
select is(
  array(select p.tablename::text || '.' || p.policyname::text || '@' || r.rol::text
          from pg_policies p cross join lateral unnest(p.roles) as r(rol)
         where p.schemaname = 'public'
           and p.tablename in ('dataset_versiones','dataset_distribucion','dataset_proveedores_remotos',
                               'dataset_transferencias','dataset_retiros')
           and not case p.cmd
                 when 'SELECT' then has_table_privilege(r.rol, 'public.' || p.tablename, 'SELECT')
                 when 'INSERT' then has_table_privilege(r.rol, 'public.' || p.tablename, 'INSERT')
                 when 'UPDATE' then has_table_privilege(r.rol, 'public.' || p.tablename, 'UPDATE')
                 when 'DELETE' then has_table_privilege(r.rol, 'public.' || p.tablename, 'DELETE')
                 else has_table_privilege(r.rol, 'public.' || p.tablename, 'INSERT')
                   or has_table_privilege(r.rol, 'public.' || p.tablename, 'UPDATE')
                   or has_table_privilege(r.rol, 'public.' || p.tablename, 'DELETE')
               end
         order by 1),
  array[]::text[],
  'toda politica del gobierno del dataset tiene el GRANT que la hace efectiva');

-- =============================================================================
-- 7. La ingesta del autor sigue funcionando
-- =============================================================================
-- E1.2: crear_reporte, con el original ya subido por el autor y su tamano
insert into storage.objects (bucket_id, name, owner, metadata)
values ('evidencias-originales',
        '25000000-0000-4000-8000-000000000001/25000000-0000-4000-8000-0000000000a2/25000000-0000-4000-8000-0000000000e6.jpg',
        '25000000-0000-4000-8000-000000000001', '{"size": 500000}');
set local role authenticated;
set local request.jwt.claims to '{"sub":"25000000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$
  select * from public.crear_reporte(
    '25000000-0000-4000-8000-0000000000a2',
    '{"lat":6.2442,"lon":-75.5812}', 8.0, now() - interval '1 minute', '{"x":0.5,"y":0.5}',
    'carro', 'Prueba 25',
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null),
    'test/1.0',
    '[{"orden":1,
       "ruta_storage":"25000000-0000-4000-8000-000000000001/25000000-0000-4000-8000-0000000000a2/25000000-0000-4000-8000-0000000000e6.jpg",
       "mime":"image/jpeg","tamano_bytes":500000,"ancho_px":2048,"alto_px":1536,
       "sha256_servidor":"dededededededededededededededededededededededededededededededede",
       "hash_cliente":"dededededededededededededededededededededededededededededededede"}]',
    'live', 'abcdef0123456789', null)
$$, 'crear_reporte sigue creando reporte, evidencia y corrida con la sesion del autor');
select is((select count(*)::int from public.v_mis_reportes), 2, 'el reporte nuevo aparece en v_mis_reportes');
select is((select analisis_estado from public.v_mis_reportes where reporte_id = '25000000-0000-4000-8000-0000000000a2'),
  'pendiente'::public.estado_analisis, 'con su corrida pendiente');
reset role; set local request.jwt.claims to '';

select * from finish();
rollback;
