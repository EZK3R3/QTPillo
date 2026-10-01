-- =============================================================================
-- QTPillo · test 124 · endurecimiento de seguridad del modelo · valida lote 124
-- Garantia: auditoria_log no la escriben authenticated ni qtpillo_worker y authenticated la
-- lee sin ip, user_agent, actor_id ni detalle; qtpillo_worker no inserta en la cadena ni
-- autentica integraciones; registrar_acceso_evidencia registra una sola vez por actor
-- identificado, evidencia y motivo cada 60 s y cada llamada de un actor sin identidad; verificar_expediente agrega las consultas sin
-- expediente por minuto; la subida de originales tiene cuota por carpeta y la purga de
-- huerfanos va por lotes; una senal publicada no cambia su semantica; las escrituras de los
-- catalogos de administracion dejan rastro con hash y politicas_retencion no baja de 30
-- dias; authenticated solo actualiza alias y rol de perfiles; crear_reporte rechaza antes
-- de tomar numero (evidencias, coordenadas, precision, hora imposible, duplicados, objeto ausente o
-- con otro tamano) y el numero de expediente no se trunca; anon no ejecuta
-- verificar_cadena; registrar_evaluacion_corrida comprueba el rol primero; la purga del
-- broker MCP conserva lo vigente y lo aplicado; autenticar_cliente_integracion escribe
-- ultimo_uso_en como maximo cada 5 minutos; conteos_bandeja da los nueve conteos.
-- =============================================================================
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
select plan(114);

create function pg_temp.puede(p_rol text, p_firma text) returns boolean
language sql stable as $f$
  select case when to_regrole(p_rol) is null or to_regprocedure(p_firma) is null then null
              else has_function_privilege(p_rol::name, to_regprocedure(p_firma)::oid, 'EXECUTE') end
$f$;
grant execute on function pg_temp.puede(text, text) to public;

-- Limite de ingesta de prueba (revertido por el ROLLBACK): 2 reportes por autor en 60
-- minutos, es decir, una cuota de 2 x 3 = 6 originales por hora.
update public.configuraciones set vigente_hasta = now()
 where clave = 'limites_ingesta' and vigente_hasta is null;
insert into public.configuraciones (clave, version, valor, descripcion)
select 'limites_ingesta', max(version) + 1,
       '{"version":1,"ventana_minutos":60,"max_por_autor":2,"max_por_dispositivo":20}',
       'limite de prueba 115'
  from public.configuraciones where clave = 'limites_ingesta';

-- ── Identidades ─────────────────────────────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','11500000-0000-4000-8000-000000000001','authenticated','authenticated','autor@t115.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','11500000-0000-4000-8000-000000000002','authenticated','authenticated','otro@t115.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','11500000-0000-4000-8000-000000000003','authenticated','authenticated','val@t115.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','11500000-0000-4000-8000-000000000004','authenticated','authenticated','admin@t115.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'validador'     where id = '11500000-0000-4000-8000-000000000003';
update public.perfiles set rol = 'administrador' where id = '11500000-0000-4000-8000-000000000004';

-- Si Storage no concede INSERT a authenticated (arnes), se concede dentro de la transaccion:
-- lo que se prueba es la politica.
do $$
begin
  if not has_table_privilege('authenticated', 'storage.objects', 'INSERT') then
    execute 'grant insert on storage.objects to authenticated';
  end if;
end
$$;

-- =============================================================================
-- 1. auditoria_log: escritura y lectura por columna
-- =============================================================================
select is(has_table_privilege('authenticated', 'public.auditoria_log', 'INSERT'), false,
  'authenticated no inserta en auditoria_log');
select is(has_table_privilege('qtpillo_worker', 'public.auditoria_log', 'INSERT'), false,
  'qtpillo_worker no inserta en auditoria_log');
select is((select count(*)::int from pg_policies
            where schemaname = 'public' and tablename = 'auditoria_log' and cmd = 'INSERT'
              and (roles && array['authenticated','qtpillo_worker']::name[])), 0,
  'ni hay politica de INSERT para authenticated ni para qtpillo_worker');
select is(
  array(select c from unnest(array['id','ocurrido_en','actor_tipo','rol','accion','objeto_tipo',
                                   'objeto_id','reporte_id','cliente_integracion_id','resultado',
                                   'duracion_ms']) c
         where not has_column_privilege('authenticated', 'public.auditoria_log', c, 'SELECT')),
  array[]::text[],
  'authenticated lee las once columnas operativas de auditoria_log');
select is(
  array(select c from unnest(array['ip','user_agent','actor_id','detalle']) c
         where has_column_privilege('authenticated', 'public.auditoria_log', c, 'SELECT')),
  array[]::text[],
  'y ninguna de ip, user_agent, actor_id ni detalle');

set local role authenticated;
set local request.jwt.claims to '{"sub":"11500000-0000-4000-8000-000000000004","role":"authenticated"}';
select lives_ok($$select id, ocurrido_en, actor_tipo, accion, resultado, duracion_ms from public.auditoria_log limit 1$$,
  'la administracion lee las columnas operativas');
select throws_ok($$select detalle from public.auditoria_log limit 1$$, '42501', null,
  'pero no detalle');
select throws_ok($$select count(*) from public.auditoria_log where actor_id is not null$$, '42501', null,
  'ni filtra por actor_id');
select throws_ok(
  $$insert into public.auditoria_log (actor_tipo, actor_id, accion)
    values ('administrador', '11500000-0000-4000-8000-000000000004', 'prueba.insercion')$$,
  '42501', null, 'ni una cuenta real inserta en auditoria_log');
reset role; set local request.jwt.claims to '';

-- =============================================================================
-- 2. qtpillo_worker: sin INSERT en la cadena ni autenticacion de integraciones
-- =============================================================================
select is(has_table_privilege('qtpillo_worker', 'public.custodia_eventos', 'INSERT'), false,
  'qtpillo_worker no inserta en custodia_eventos');
select is((select count(*)::int from pg_policies
            where tablename = 'custodia_eventos' and cmd = 'INSERT'), 0,
  'custodia_eventos no tiene ninguna politica de INSERT');
select is(pg_temp.puede('qtpillo_worker', 'public.autenticar_cliente_integracion(text)'), false,
  'qtpillo_worker no ejecuta autenticar_cliente_integracion');
select is(pg_temp.puede('qtpillo_api', 'public.autenticar_cliente_integracion(text)'), true,
  'qtpillo_api si');

-- =============================================================================
-- 3. registrar_acceso_evidencia: un registro por actor, evidencia y motivo en el TTL
-- =============================================================================
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('11500000-0000-4000-8000-0000000000a1', '11500000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null));
insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                               tamano_bytes, sha256_servidor)
values ('11500000-0000-4000-8000-0000000000e1', '11500000-0000-4000-8000-0000000000a1',
        'original', 1, 'evidencias-originales',
        '11500000-0000-4000-8000-000000000001/11500000-0000-4000-8000-0000000000a1/11500000-0000-4000-8000-0000000000e1.jpg',
        'image/jpeg', 1000, repeat('ab', 32));

create temp table t115_conteo (etapa text primary key, eventos int, filas int);
grant all on t115_conteo to public;
create function pg_temp.accesos() returns table (eventos int, filas int)
language sql as $f$
  select (select count(*)::int from public.custodia_eventos
           where objeto_id = '11500000-0000-4000-8000-0000000000e1' and accion = 'evidencia_accedida'),
         (select count(*)::int from public.auditoria_log
           where objeto_id = '11500000-0000-4000-8000-0000000000e1' and accion = 'evidencia.url_firmada')
$f$;

set local role qtpillo_worker;
select is((select ttl_segundos from public.registrar_acceso_evidencia('11500000-0000-4000-8000-0000000000e1')), 60,
  'el worker abre el original con TTL 60');
select is((select ruta_storage from public.registrar_acceso_evidencia('11500000-0000-4000-8000-0000000000e1')),
  '11500000-0000-4000-8000-000000000001/11500000-0000-4000-8000-0000000000a1/11500000-0000-4000-8000-0000000000e1.jpg',
  'una repeticion devuelve la misma ruta');
reset role;
select is((select eventos from pg_temp.accesos()), 2,
  'el worker no tiene actor_id: cada llamada deja su evento evidencia_accedida');
select is((select filas from pg_temp.accesos()), 2, 'y su fila evidencia.url_firmada');

set local role authenticated;
set local request.jwt.claims to '{"sub":"11500000-0000-4000-8000-000000000004","role":"authenticated"}';
select lives_ok($$select * from public.registrar_acceso_evidencia('11500000-0000-4000-8000-0000000000e1', 'peritaje_judicial')$$,
  'la administracion abre el original con motivo');
select lives_ok($$select * from public.registrar_acceso_evidencia('11500000-0000-4000-8000-0000000000e1', 'peritaje_judicial')$$,
  'y repite con el mismo motivo');
select lives_ok($$select * from public.registrar_acceso_evidencia('11500000-0000-4000-8000-0000000000e1', 'auditoria_custodia')$$,
  'y con otro motivo');
reset role; set local request.jwt.claims to '';
select is((select eventos from pg_temp.accesos()), 4,
  'la administracion (actor identificado) repitiendo motivo en menos de 60 s no suma; otro motivo si');
select is((select filas from pg_temp.accesos()), 4, 'igual en auditoria_log');
select is((select count(*)::int from public.custodia_eventos
            where objeto_id = '11500000-0000-4000-8000-0000000000e1' and accion = 'evidencia_accedida'
              and payload ->> 'motivo_codigo' = 'peritaje_judicial'), 1,
  'el acceso con motivo lleva motivo_codigo en el payload, una sola vez');

-- =============================================================================
-- 4. verificar_expediente: las consultas sin expediente se agregan
-- =============================================================================
create function pg_temp.agregado_verify() returns int
language sql as $f$
  select coalesce(sum(total), 0)::int from public.auditoria_rechazos_agregados
   where accion = 'verify.publico' and resultado = 'denegado'
     and ventana >= date_trunc('minute', now(), 'UTC') - interval '1 minute'
$f$;
insert into t115_conteo values
  ('antes_verify',
   pg_temp.agregado_verify(),
   (select count(*)::int from public.auditoria_log where accion = 'verify.publico'));

set local role anon;
select is(public.verificar_expediente('QTP-1999-000001'), null::jsonb,
  'un numero inexistente devuelve NULL');
select is(public.verificar_expediente('no-es-un-numero'), null::jsonb, 'y otro tambien');
select throws_ok($$select count(*) from public.auditoria_rechazos_agregados$$, '42501', null,
  'anon no lee el contador de rechazos');
reset role;

select is(pg_temp.agregado_verify() - (select eventos from t115_conteo where etapa = 'antes_verify'), 2,
  'las dos consultas suman 2 en el contador del minuto');
select is((select count(*)::int from public.auditoria_log where accion = 'verify.publico')
          - (select filas from t115_conteo where etapa = 'antes_verify'), 0,
  'y no dejan filas en auditoria_log');

select set_config('qtpillo.t115_numero',
  (select numero_expediente from public.reportes where id = '11500000-0000-4000-8000-0000000000a1'), true);
set local role anon;
select isnt(public.verificar_expediente(current_setting('qtpillo.t115_numero')),
  null::jsonb, 'un expediente existente se verifica');
reset role;
select is((select count(*)::int from public.auditoria_log where accion = 'verify.publico')
          - (select filas from t115_conteo where etapa = 'antes_verify'), 1,
  'y la verificacion exitosa deja su fila en auditoria_log');
select is(has_table_privilege('authenticated', 'public.auditoria_rechazos_agregados', 'SELECT'), false,
  'authenticated tampoco lee el contador');
select is((select relrowsecurity from pg_class where oid = 'public.auditoria_rechazos_agregados'::regclass), true,
  'auditoria_rechazos_agregados tiene RLS');

insert into public.auditoria_rechazos_agregados (ventana, accion, resultado, total)
values (date_trunc('minute', now(), 'UTC') - interval '91 days', 'verify.publico', 'denegado', 4);
select ok(public.purgar_rechazos_agregados() >= 1, 'purgar_rechazos_agregados borra los contadores de mas de 90 dias');
select is((select count(*)::int from public.auditoria_rechazos_agregados
            where ventana < now() - interval '90 days'), 0, 'y no queda ninguno');

-- =============================================================================
-- 5. Storage: cuota de originales por carpeta y purga de huerfanos por lotes
-- =============================================================================
-- Un objeto viejo (fuera de la ventana) no cuenta.
insert into storage.objects (bucket_id, name, owner, created_at)
values ('evidencias-originales',
        '11500000-0000-4000-8000-000000000002/11500000-0000-4000-8000-0000000000b0/11500000-0000-4000-8000-0000000000f0.jpg',
        '11500000-0000-4000-8000-000000000002', now() - interval '2 hours');

set local role authenticated;
set local request.jwt.claims to '{"sub":"11500000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(public.storage_cuota_originales_disponible(), true, 'una carpeta vacia en la ventana tiene cuota');
select lives_ok($$
  insert into storage.objects (bucket_id, name, owner)
  select 'evidencias-originales',
         '11500000-0000-4000-8000-000000000002/11500000-0000-4000-8000-0000000000b1/' || gen_random_uuid() || '.jpg',
         '11500000-0000-4000-8000-000000000002'
    from generate_series(1, 6)$$,
  'sube los 6 originales de su cuota (2 reportes x 3 fotos)');
select is(public.storage_cuota_originales_disponible(), false, 'con 6 en la ventana la cuota se agota');
select throws_ok($$
  insert into storage.objects (bucket_id, name, owner)
  values ('evidencias-originales',
          '11500000-0000-4000-8000-000000000002/11500000-0000-4000-8000-0000000000b1/11500000-0000-4000-8000-0000000000f7.jpg',
          '11500000-0000-4000-8000-000000000002')$$,
  '42501', null, 'el septimo original de la hora lo rechaza la politica');
reset role; set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"11500000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok($$
  insert into storage.objects (bucket_id, name, owner)
  values ('evidencias-originales',
          '11500000-0000-4000-8000-000000000003/11500000-0000-4000-8000-0000000000b2/foto de prueba.txt',
          '11500000-0000-4000-8000-000000000003')$$,
  '42501', null, 'un nombre que no es <uuid>.<ext> de original lo rechaza la politica');
select lives_ok($$
  insert into storage.objects (bucket_id, name, owner)
  values ('evidencias-originales',
          '11500000-0000-4000-8000-000000000003/11500000-0000-4000-8000-0000000000b2/11500000-0000-4000-8000-0000000000f8.heic',
          '11500000-0000-4000-8000-000000000003')$$,
  'el nombre que generan la PWA y la API se acepta');
reset role; set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"11500000-0000-4000-8000-000000000003","role":"authenticated"}';
select is(public.storage_cuota_originales_disponible(), true, 'la cuota es por carpeta: otra cuenta sigue con cuota');
reset role; set local request.jwt.claims to '';
select is(public.storage_cuota_originales_disponible(), false, 'sin sesion no hay cuota');
select ok((select with_check from pg_policies where schemaname = 'storage'
            and policyname = 'originales_insert_propia_carpeta') like '%storage_cuota_originales_disponible%',
  'la politica originales_insert_propia_carpeta exige la cuota');

select is(public.storage_objeto_vigente('{}'::jsonb), true, 'un objeto sin archived_at ni is_delete_marker es vigente');
select is(public.storage_objeto_vigente('{"archived_at":"2026-01-01T00:00:00Z"}'::jsonb), false,
  'un objeto archivado no es vigente');
select is(public.storage_objeto_vigente('{"is_delete_marker":true}'::jsonb), false,
  'una marca de borrado no es vigente');
select is(public.url_codificar_segmento('a b+ñ.jpg'), 'a%20b%2B%C3%B1.jpg',
  'url_codificar_segmento codifica espacio, + y UTF-8 y deja . sin codificar');

-- Un huerfano de 9 dias se purga; uno de 2 dias (recibo de subida aun vigente) no.
insert into storage.objects (bucket_id, name, owner, created_at)
values ('evidencias-originales',
        '11500000-0000-4000-8000-000000000002/11500000-0000-4000-8000-0000000000b9/11500000-0000-4000-8000-0000000000f9.jpg',
        '11500000-0000-4000-8000-000000000002', now() - interval '9 days'),
       ('evidencias-originales',
        '11500000-0000-4000-8000-000000000002/11500000-0000-4000-8000-0000000000ba/11500000-0000-4000-8000-0000000000fa.jpg',
        '11500000-0000-4000-8000-000000000002', now() - interval '2 days');
-- Sin los secretos de Vault (supabase test db sin configurar) no se llama a la Storage API:
-- cada comprobacion se omite. Cada corrida va en su propia sentencia para que la siguiente
-- vea lo que escribio.
select set_config('qtpillo.t115_purga',
  case when public.vault_secreto('supabase_url') is null then 'sin_vault'
       else public.purgar_huerfanos_storage(5000)::text end, true);
select case when current_setting('qtpillo.t115_purga') = 'sin_vault'
         then skip('sin los secretos de Vault no se llama a la Storage API', 1)
         else ok(current_setting('qtpillo.t115_purga')::int >= 1,
                 'purgar_huerfanos_storage pide el borrado de los huerfanos de mas de 8 dias') end;
select case when current_setting('qtpillo.t115_purga') = 'sin_vault'
         then skip('sin los secretos de Vault no se llama a la Storage API', 1)
         else is((select intentos from public.storage_purgas_huerfanos where nombre = '11500000-0000-4000-8000-000000000002/11500000-0000-4000-8000-0000000000b9/11500000-0000-4000-8000-0000000000f9.jpg'),
                 1, 'y registra la solicitud') end;
select case when current_setting('qtpillo.t115_purga') = 'sin_vault'
         then skip('sin los secretos de Vault no se llama a la Storage API', 1)
         else is((select count(*)::int from public.storage_purgas_huerfanos
                   where nombre like '11500000-0000-4000-8000-000000000002/11500000-0000-4000-8000-0000000000ba/%'),
                 0, 'un original de 2 dias, con el recibo de subida vigente, no se purga') end;
select set_config('qtpillo.t115_purga2',
  case when current_setting('qtpillo.t115_purga') = 'sin_vault' then 'sin_vault'
       else public.purgar_huerfanos_storage(5000)::text end, true);
select case when current_setting('qtpillo.t115_purga') = 'sin_vault'
         then skip('sin los secretos de Vault no se llama a la Storage API', 1)
         else is((select intentos from public.storage_purgas_huerfanos where nombre = '11500000-0000-4000-8000-000000000002/11500000-0000-4000-8000-0000000000b9/11500000-0000-4000-8000-0000000000f9.jpg'),
                 1, 'una segunda corrida no vuelve a pedir en 24 h el mismo objeto') end;
select throws_ok($$select public.purgar_huerfanos_storage(0)$$, '22023', null, 'el lote va de 1 a 10000');
select is(pg_temp.puede('authenticated', 'public.purgar_huerfanos_storage(integer)'), false,
  'ningun cliente ejecuta la purga de huerfanos');

-- =============================================================================
-- 6. senales_catalogo: una senal publicada no cambia su semantica
-- =============================================================================
set local role authenticated;
set local request.jwt.claims to '{"sub":"11500000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_like($$update antifraude.senales_catalogo set politica = case when politica = 'informativa' then 'degradante'::public.politica_senal else 'informativa'::public.politica_senal end where clave = 'moire_fft'$$,
  '%senal_publicada_inmutable%', 'la politica de una senal que usa el perfil vigente no cambia');
select throws_like($$update antifraude.senales_catalogo set params_default = '{"v_bueno":0,"v_malo":1}' where clave = 'moire_fft'$$,
  '%senal_publicada_inmutable%', 'ni sus parametros por defecto');
select lives_ok($$update antifraude.senales_catalogo set descripcion = descripcion || ' ' where clave = 'moire_fft'$$,
  'la descripcion si cambia');
select lives_ok($$
  insert into antifraude.senales_catalogo
    (clave, familia, etapa, ambito, tipo_valor, unidad, direccion, normalizacion, params_default,
     politica, requiere_modelo, condicional, condicion, descripcion, explicacion_plantilla, activa,
     orden_score_card, fuente)
  select 'senal_prueba_115', familia, etapa, ambito, tipo_valor, unidad, direccion, normalizacion,
         params_default, 'informativa', requiere_modelo, condicional, condicion, descripcion,
         explicacion_plantilla, false, orden_score_card, fuente
    from antifraude.senales_catalogo where clave = 'moire_fft'$$,
  'la administracion crea una senal nueva');
select lives_ok($$update antifraude.senales_catalogo set politica = 'degradante' where clave = 'senal_prueba_115'$$,
  'y cambia su politica mientras ningun perfil publicado la usa');
reset role; set local request.jwt.claims to '';

-- =============================================================================
-- 7. Catalogos de administracion auditados y piso de retencion
-- =============================================================================
select is((select count(*)::int from public.auditoria_log
            where accion = 'senales_catalogo.creada' and detalle -> 'clave' ->> 'clave' = 'senal_prueba_115'), 1,
  'crear una senal deja senales_catalogo.creada con su clave natural');
select is((select count(*)::int from public.auditoria_log
            where accion = 'senales_catalogo.cambiada' and detalle -> 'clave' ->> 'clave' = 'senal_prueba_115'
              and actor_tipo = 'administrador' and actor_id = '11500000-0000-4000-8000-000000000004'), 1,
  'y cambiarla deja senales_catalogo.cambiada con el actor administrador');

set local role authenticated;
set local request.jwt.claims to '{"sub":"11500000-0000-4000-8000-000000000004","role":"authenticated"}';
select lives_ok($$update public.politicas_retencion set dias = 45 where clave = 'pii_perfil'$$,
  'la administracion cambia una politica de retencion');
select lives_ok($$update public.politicas_retencion set dias = 45 where clave = 'pii_perfil'$$,
  'y repite el mismo valor');
select throws_ok($$update public.politicas_retencion set dias = 20 where clave = 'pii_perfil'$$,
  '23514', null, 'pero no la baja de 30 dias');
reset role; set local request.jwt.claims to '';

select is((select count(*)::int from public.auditoria_log where accion = 'politicas_retencion.cambiada'
            and detalle -> 'clave' ->> 'clave' = 'pii_perfil'), 1,
  'el cambio deja una fila politicas_retencion.cambiada; la repeticion sin cambios no');
select ok((select detalle ->> 'hash_antes' ~ '^[0-9a-f]{64}$' and detalle ->> 'hash_despues' ~ '^[0-9a-f]{64}$'
                  and detalle ->> 'hash_antes' <> detalle ->> 'hash_despues'
                  and detalle ->> 'tabla' = 'public.politicas_retencion'
             from public.auditoria_log where accion = 'politicas_retencion.cambiada'
              and detalle -> 'clave' ->> 'clave' = 'pii_perfil'),
  'con la tabla y el sha256 de la fila antes y despues');
select is((select objeto_id from public.auditoria_log where accion = 'politicas_retencion.cambiada'
            and detalle -> 'clave' ->> 'clave' = 'pii_perfil'),
          (select id from public.politicas_retencion where clave = 'pii_perfil'),
  'y el id de la fila como objeto');

insert into public.dias_no_habiles (fecha, ciudad_id, descripcion, fuente_normativa)
values ('2031-01-02', null, 'dia de prueba 115', 'prueba 115');
delete from public.dias_no_habiles where fecha = '2031-01-02' and ciudad_id is null;
select is((select count(*)::int from public.auditoria_log
            where accion in ('dias_no_habiles.creada', 'dias_no_habiles.borrada')
              and detalle -> 'clave' ->> 'fecha' = '2031-01-02' and actor_tipo = 'sistema'), 2,
  'una escritura sin sesion (migracion) queda como sistema, incluido el borrado');
select is(
  (select count(*)::int from pg_trigger t
     join pg_class c on c.oid = t.tgrelid
    where t.tgname = 'trg_zz_auditoria_administracion' and not t.tgisinternal), 12,
  'los doce catalogos de administracion tienen el trigger de auditoria');
select ok((select min(dias) >= 30 from public.politicas_retencion), 'ninguna politica vigente baja de 30 dias');

-- =============================================================================
-- 8. perfiles: authenticated actualiza alias y rol
-- =============================================================================
select is(
  array(select c from unnest(array['alias','rol']) c
         where not has_column_privilege('authenticated', 'public.perfiles', c, 'UPDATE')),
  array[]::text[], 'authenticated actualiza alias y rol');
select is(
  array(select c from unnest(array['id','activo','anonimizado_en','creado_en','actualizado_en']) c
         where has_column_privilege('authenticated', 'public.perfiles', c, 'UPDATE')),
  array[]::text[], 'y ninguna otra columna de perfiles');
set local role authenticated;
set local request.jwt.claims to '{"sub":"11500000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$update public.perfiles set activo = false where id = '11500000-0000-4000-8000-000000000001'$$,
  '42501', null, 'el usuario no se desactiva a si mismo');
select throws_ok($$update public.perfiles set anonimizado_en = now() where id = '11500000-0000-4000-8000-000000000001'$$,
  '42501', null, 'ni fija anonimizado_en');
select lives_ok($$update public.perfiles set alias = 'alias115' where id = '11500000-0000-4000-8000-000000000001'$$,
  'pero si cambia su alias');
reset role; set local request.jwt.claims to '';

-- =============================================================================
-- 9. crear_reporte: rechazos sin gastar numero, Storage y numero sin truncar
-- =============================================================================
create function pg_temp.ultimo_numero() returns bigint
language sql as $f$ select last_value from public.numero_expediente_seq $f$;
create function pg_temp.crear(p_reporte text, p_ubicacion text, p_evidencias text,
                              p_precision numeric default 8, p_capturado timestamptz default now())
returns void language plpgsql as $f$
begin
  perform * from public.crear_reporte(
    p_reporte::uuid, p_ubicacion::jsonb, p_precision, p_capturado, null, 'carro', null,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null),
    'test/115', p_evidencias::jsonb, 'live');
end $f$;
grant execute on function pg_temp.crear(text, text, text, numeric, timestamptz) to public;

-- Original del autor 1 en Storage, con tamano 2048; otro con dueno ajeno.
insert into storage.objects (bucket_id, name, owner, metadata)
values ('evidencias-originales',
        '11500000-0000-4000-8000-000000000001/11500000-0000-4000-8000-0000000000c1/11500000-0000-4000-8000-0000000000d1.jpg',
        '11500000-0000-4000-8000-000000000001', '{"size": 2048, "mimetype": "image/jpeg"}'),
       ('evidencias-originales',
        '11500000-0000-4000-8000-000000000001/11500000-0000-4000-8000-0000000000c2/11500000-0000-4000-8000-0000000000d2.jpg',
        '11500000-0000-4000-8000-000000000002', '{"size": 2048, "mimetype": "image/jpeg"}');
insert into t115_conteo values ('numero', pg_temp.ultimo_numero(), 0);

set local role authenticated;
set local request.jwt.claims to '{"sub":"11500000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_like($$select pg_temp.crear('11500000-0000-4000-8000-0000000000c1', '{"lat":6.2442,"lon":-75.5812}',
  '[{"orden":1,"ruta_storage":"11500000-0000-4000-8000-000000000001/11500000-0000-4000-8000-0000000000c1/11500000-0000-4000-8000-0000000000d1.jpg","mime":"image/gif","tamano_bytes":2048,"sha256_servidor":"' || repeat('cd', 32) || '"}]')$$,
  '%evidencias_invalidas%', 'un mime no admitido se rechaza');
select throws_like($$select pg_temp.crear('11500000-0000-4000-8000-0000000000c1', '{"lat":6.2442,"lon":-75.5812}',
  '[{"orden":1,"ruta_storage":"11500000-0000-4000-8000-000000000001/11500000-0000-4000-8000-0000000000c1/11500000-0000-4000-8000-0000000000d1.jpg","mime":"image/jpeg","tamano_bytes":2048,"sha256_servidor":"no-hex"}]')$$,
  '%evidencias_invalidas%', 'un sha256 que no es hexadecimal se rechaza');
select throws_like($$select pg_temp.crear('11500000-0000-4000-8000-0000000000c1', '{"lat":6.2442,"lon":-75.5812}',
  '[{"orden":1,"ruta_storage":"11500000-0000-4000-8000-000000000001/11500000-0000-4000-8000-0000000000c1/11500000-0000-4000-8000-0000000000d1.jpg","mime":"image/jpeg","tamano_bytes":2000000,"sha256_servidor":"' || repeat('cd', 32) || '"}]')$$,
  '%evidencias_invalidas%', 'un tamano por encima de 1572864 se rechaza');
select throws_like($$select pg_temp.crear('11500000-0000-4000-8000-0000000000c1', '{"lat":6.2442,"lon":-75.5812}',
  '[{"orden":1,"ruta_storage":"11500000-0000-4000-8000-000000000001/11500000-0000-4000-8000-0000000000c1/11500000-0000-4000-8000-0000000000d1.jpg","mime":"image/jpeg","tamano_bytes":2048,"sha256_servidor":"' || repeat('cd', 32) || '"},
    {"orden":1,"ruta_storage":"11500000-0000-4000-8000-000000000001/11500000-0000-4000-8000-0000000000c1/11500000-0000-4000-8000-0000000000d3.jpg","mime":"image/jpeg","tamano_bytes":2048,"sha256_servidor":"' || repeat('cd', 32) || '"}]')$$,
  '%evidencias_invalidas%', 'un orden repetido se rechaza');
select throws_ok($$select pg_temp.crear('11500000-0000-4000-8000-0000000000c1', '{"lat":91,"lon":-75.5812}',
  '[{"orden":1,"ruta_storage":"11500000-0000-4000-8000-000000000001/11500000-0000-4000-8000-0000000000c1/11500000-0000-4000-8000-0000000000d1.jpg","mime":"image/jpeg","tamano_bytes":2048,"sha256_servidor":"' || repeat('cd', 32) || '"}]')$$,
  '22023', null, 'una latitud fuera de [-90, 90] es 22023');
select throws_ok($$select pg_temp.crear('11500000-0000-4000-8000-0000000000c1', '{"lat":"NaN","lon":-75.5812}',
  '[{"orden":1,"ruta_storage":"11500000-0000-4000-8000-000000000001/11500000-0000-4000-8000-0000000000c1/11500000-0000-4000-8000-0000000000d1.jpg","mime":"image/jpeg","tamano_bytes":2048,"sha256_servidor":"' || repeat('cd', 32) || '"}]')$$,
  '22023', null, 'una latitud NaN es 22023');
select throws_ok($$select pg_temp.crear('11500000-0000-4000-8000-0000000000c1', '{"lat":6.2442,"lon":-181}',
  '[{"orden":1,"ruta_storage":"11500000-0000-4000-8000-000000000001/11500000-0000-4000-8000-0000000000c1/11500000-0000-4000-8000-0000000000d1.jpg","mime":"image/jpeg","tamano_bytes":2048,"sha256_servidor":"' || repeat('cd', 32) || '"}]')$$,
  '22023', null, 'una longitud fuera de [-180, 180] es 22023');
select throws_like($$select pg_temp.crear('11500000-0000-4000-8000-0000000000c1', '{"lat":6.2442,"lon":-75.5812}',
  '[{"orden":1,"ruta_storage":"11500000-0000-4000-8000-000000000001/11500000-0000-4000-8000-0000000000c1/11500000-0000-4000-8000-0000000000d1.jpg","mime":"image/jpeg","tamano_bytes":2048,"sha256_servidor":"' || repeat('cd', 32) || '"}]', 1000000)$$,
  '%precision_gps_invalida%', 'una precision por encima de 999 999,9 m (limite del contrato) se rechaza');
select throws_like($$select pg_temp.crear('11500000-0000-4000-8000-0000000000c1', '{"lat":6.2442,"lon":-75.5812}',
  '[{"orden":1,"ruta_storage":"11500000-0000-4000-8000-000000000001/11500000-0000-4000-8000-0000000000c1/11500000-0000-4000-8000-0000000000d1.jpg","mime":"image/jpeg","tamano_bytes":2048,"sha256_servidor":"' || repeat('cd', 32) || '"}]', 8, now() + interval '2 years')$$,
  '%capturado_en_invalido%', 'una hora de captura de mas de un ano en el futuro es imposible y se rechaza');
select throws_like($$select pg_temp.crear('11500000-0000-4000-8000-0000000000c1', '{"lat":6.2442,"lon":-75.5812}',
  '[{"orden":1,"ruta_storage":"11500000-0000-4000-8000-000000000001/11500000-0000-4000-8000-0000000000c1/11500000-0000-4000-8000-0000000000d1.jpg","mime":"image/jpeg","tamano_bytes":2048,"sha256_servidor":"' || repeat('cd', 32) || '"}]', 8, '1999-12-31 23:00:00+00')$$,
  '%capturado_en_invalido%', 'y una anterior a 2000-01-01');
select throws_like($$select pg_temp.crear('11500000-0000-4000-8000-0000000000c1', '{"lat":6.2442,"lon":-75.5812}',
  '[{"orden":1,"ruta_storage":"11500000-0000-4000-8000-000000000001/11500000-0000-4000-8000-0000000000c1/11500000-0000-4000-8000-0000000000d9.jpg","mime":"image/jpeg","tamano_bytes":2048,"sha256_servidor":"' || repeat('cd', 32) || '"}]')$$,
  'evidencia_no_subida%', 'una evidencia que no esta en Storage es evidencia_no_subida');
select throws_like($$select pg_temp.crear('11500000-0000-4000-8000-0000000000c2', '{"lat":6.2442,"lon":-75.5812}',
  '[{"orden":1,"ruta_storage":"11500000-0000-4000-8000-000000000001/11500000-0000-4000-8000-0000000000c2/11500000-0000-4000-8000-0000000000d2.jpg","mime":"image/jpeg","tamano_bytes":2048,"sha256_servidor":"' || repeat('cd', 32) || '"}]')$$,
  'evidencia_no_subida%', 'un objeto de otra cuenta tambien');
select throws_like($$select pg_temp.crear('11500000-0000-4000-8000-0000000000c1', '{"lat":6.2442,"lon":-75.5812}',
  '[{"orden":1,"ruta_storage":"11500000-0000-4000-8000-000000000001/11500000-0000-4000-8000-0000000000c1/11500000-0000-4000-8000-0000000000d1.jpg","mime":"image/jpeg","tamano_bytes":2047,"sha256_servidor":"' || repeat('cd', 32) || '"}]')$$,
  'evidencias_invalidas%', 'un tamano declarado distinto del objeto subido se rechaza');
reset role; set local request.jwt.claims to '';
select is(pg_temp.ultimo_numero(), (select eventos::bigint from t115_conteo where etapa = 'numero'),
  'ningun rechazo gasto numero de expediente');

set local role authenticated;
set local request.jwt.claims to '{"sub":"11500000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$select pg_temp.crear('11500000-0000-4000-8000-0000000000c1', '{"lat":6.2442,"lon":-75.5812}',
  '[{"orden":1,"ruta_storage":"11500000-0000-4000-8000-000000000001/11500000-0000-4000-8000-0000000000c1/11500000-0000-4000-8000-0000000000d1.jpg","mime":"image/jpeg","tamano_bytes":2048,"sha256_servidor":"' || repeat('cd', 32) || '"}]')$$,
  'con el original subido y su tamano, crear_reporte crea el reporte');
select throws_ok($$select pg_temp.crear('11500000-0000-4000-8000-0000000000c1', '{"lat":6.2442,"lon":-75.5812}',
  '[{"orden":1,"ruta_storage":"11500000-0000-4000-8000-000000000001/11500000-0000-4000-8000-0000000000c1/11500000-0000-4000-8000-0000000000d1.jpg","mime":"image/jpeg","tamano_bytes":2048,"sha256_servidor":"' || repeat('cd', 32) || '"}]')$$,
  '23505', null, 'repetirlo es un duplicado 23505');
reset role; set local request.jwt.claims to '';
select is(pg_temp.ultimo_numero(), (select eventos::bigint from t115_conteo where etapa = 'numero') + 1,
  'solo el reporte creado tomo numero');

-- El numero no se trunca al pasar de 999999 (la secuencia se restaura al final).
insert into t115_conteo values ('secuencia', pg_temp.ultimo_numero(), 0);
select setval('public.numero_expediente_seq', 999999, true);
select matches(public.asignar_numero_expediente(), '^QTP-[0-9]{4}-1000000$',
  'el expediente 1 000 000 conserva sus siete digitos');
select setval('public.numero_expediente_seq', (select eventos::bigint from t115_conteo where etapa = 'secuencia'), true);
select ok((select pg_get_constraintdef(oid) like '%{6,}%' from pg_constraint
            where conname = 'reportes_expediente_formato'),
  'reportes_expediente_formato admite seis digitos o mas');

-- =============================================================================
-- 10-12. verificar_cadena, registrar_evaluacion_corrida
-- =============================================================================
select is(pg_temp.puede('anon', 'public.verificar_cadena(uuid)'), false, 'anon no ejecuta verificar_cadena');
select is(pg_temp.puede('authenticated', 'public.verificar_cadena(uuid)'), true, 'authenticated si');
select is(pg_temp.puede('anon', 'public.verificar_expediente(text)'), true, 'la verificacion publica sigue siendo verificar_expediente');

set local role authenticated;
set local request.jwt.claims to '{"sub":"11500000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok($$select public.registrar_evaluacion_corrida('{"resultados":{"splicing_shadow":{}}}')$$,
  '42501', null, 'un validador no registra corridas: el rol se comprueba antes de validar el bloque');
reset role; set local request.jwt.claims to '';

-- =============================================================================
-- 13. Purga del broker MCP
-- =============================================================================
insert into public.clientes_integracion (id, nombre, prefijo_clave, api_key_hash, scopes, activo, ultimo_uso_en)
values ('11500000-0000-4000-8000-0000000000f1', 'cliente prueba 115', 'qtp_t115',
        encode(extensions.digest('qtp_' || repeat('5', 64), 'sha256'), 'hex'),
        array['expedientes:leer'], true, now() - interval '1 minute');
insert into public.mcp_oauth_clientes (client_id, nombre, redirect_uris, creado_en)
values ('cliente-oauth-t115-vencido', 'viejo', array['http://127.0.0.1/cb'], now() - interval '40 days'),
       ('cliente-oauth-t115-vigente', 'nuevo', array['http://127.0.0.1/cb'], now());
insert into public.mcp_oauth_grants (id, client_id, uid, refresh_hash, expira_en)
values ('11500000-0000-4000-8000-0000000000f2', 'cliente-oauth-t115-vigente', '11500000-0000-4000-8000-000000000003',
        repeat('1', 64), now() - interval '2 days'),
       ('11500000-0000-4000-8000-0000000000f3', 'cliente-oauth-t115-vigente', '11500000-0000-4000-8000-000000000003',
        repeat('2', 64), now() + interval '8 hours');
insert into public.mcp_oauth_tokens (grant_id, access_hash, expira_en)
values ('11500000-0000-4000-8000-0000000000f3', repeat('3', 64), now() - interval '2 days'),
       ('11500000-0000-4000-8000-0000000000f3', repeat('4', 64), now() + interval '5 minutes');
insert into public.mcp_confirmaciones_decision
  (id, uid, cliente_integracion_id, numero_expediente, accion, cuerpo_hash, estado, aplicada_en, expira_en)
values ('11500000-0000-4000-8000-0000000000f4', '11500000-0000-4000-8000-000000000003', '11500000-0000-4000-8000-0000000000f1',
        'QTP-2026-000115', 'aprobar', repeat('5', 64), 'pendiente', null, now() - interval '2 days'),
       ('11500000-0000-4000-8000-0000000000f5', '11500000-0000-4000-8000-000000000003', '11500000-0000-4000-8000-0000000000f1',
        'QTP-2026-000115', 'aprobar', repeat('6', 64), 'aplicada', now() - interval '3 days', now() - interval '2 days'),
       ('11500000-0000-4000-8000-0000000000f6', '11500000-0000-4000-8000-000000000003', '11500000-0000-4000-8000-0000000000f1',
        'QTP-2026-000115', 'rechazar', repeat('7', 64), 'pendiente', null, now() + interval '5 minutes');
select lives_ok($$select public.purgar_mcp_vencidos()$$, 'purgar_mcp_vencidos corre');
select is((select count(*)::int from public.mcp_oauth_grants where id = '11500000-0000-4000-8000-0000000000f2'), 0,
  'borra la conexion vencida hace mas de un dia');
select is((select count(*)::int from public.mcp_oauth_grants where id = '11500000-0000-4000-8000-0000000000f3'), 1,
  'y conserva la vigente');
select is((select array_agg(access_hash order by access_hash) from public.mcp_oauth_tokens
            where grant_id = '11500000-0000-4000-8000-0000000000f3'), array[repeat('4', 64)],
  'de sus tokens solo queda el vigente');
select is((select array_agg(client_id order by client_id) from public.mcp_oauth_clientes
            where client_id like 'cliente-oauth-t115-%'), array['cliente-oauth-t115-vigente'],
  'el cliente OAuth sin conexiones e inactivo 30 dias se borra; el que tiene conexion no');
select is((select array_agg(id order by id) from public.mcp_confirmaciones_decision
            where cliente_integracion_id = '11500000-0000-4000-8000-0000000000f1'),
  array['11500000-0000-4000-8000-0000000000f5', '11500000-0000-4000-8000-0000000000f6']::uuid[],
  'la confirmacion pendiente vencida se borra; la aplicada y la vigente se conservan');

-- =============================================================================
-- 14. autenticar_cliente_integracion: ultimo_uso_en cada 5 minutos
-- =============================================================================
set local role qtpillo_api;
select is((select id from public.autenticar_cliente_integracion('qtp_' || repeat('5', 64))),
  '11500000-0000-4000-8000-0000000000f1'::uuid, 'la clave autentica a su cliente');
reset role;
select is((select ultimo_uso_en from public.clientes_integracion where id = '11500000-0000-4000-8000-0000000000f1'),
  now() - interval '1 minute', 'un uso de hace 1 minuto no se reescribe');
update public.clientes_integracion set ultimo_uso_en = now() - interval '10 minutes'
 where id = '11500000-0000-4000-8000-0000000000f1';
set local role qtpillo_api;
select is((select count(*)::int from public.autenticar_cliente_integracion('qtp_' || repeat('5', 64))), 1,
  'la clave vuelve a autenticar');
reset role;
select is((select ultimo_uso_en from public.clientes_integracion where id = '11500000-0000-4000-8000-0000000000f1'),
  now(), 'y un uso de hace 10 minutos si se actualiza');

-- =============================================================================
-- 15. conteos_bandeja
-- =============================================================================
set local role authenticated;
set local request.jwt.claims to '{"sub":"11500000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select array_agg(estado::text) from public.conteos_bandeja()),
  array['en_revision','error_analisis','devuelto','en_analisis','recibido','aprobado','rechazado','duplicado','descartado'],
  'conteos_bandeja devuelve los nueve estados de la bandeja en su orden');
create temp table t115_bandeja as select * from public.conteos_bandeja();
reset role; set local request.jwt.claims to '';
select is(
  (select count(*)::int from t115_bandeja b
    where b.total <> (select count(*) from public.reportes r where r.estado = b.estado)), 0,
  'cada total es el conteo exacto de reportes en ese estado');
set local role authenticated;
set local request.jwt.claims to '{"sub":"11500000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select * from public.conteos_bandeja()$$, '42501', null,
  'un ciudadano no ejecuta conteos_bandeja');
reset role; set local request.jwt.claims to '';
select is(pg_temp.puede('anon', 'public.conteos_bandeja()'), false, 'ni anon');

-- =============================================================================
-- 16. Jobs
-- =============================================================================
select is((select schedule from cron.job where jobname = 'storage_huerfanos_purgar'), '35 * * * *',
  'storage_huerfanos_purgar cada hora');
select is((select schedule from cron.job where jobname = 'mcp_oauth_purgar'), '23 * * * *',
  'mcp_oauth_purgar cada hora');
select is((select schedule from cron.job where jobname = 'auditoria_rechazos_purgar'), '55 3 * * *',
  'auditoria_rechazos_purgar a las 03:55');

select * from finish();
rollback;
