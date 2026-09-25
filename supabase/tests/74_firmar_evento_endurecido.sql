-- =============================================================================
-- QTPillo · test 74 · firmar_evento: que se firma, con que y quien
-- Cubre sdd/reto1-expediente-captura-demo (firma Ed25519 de la decision humana) ·
-- valida lote 96
-- Garantia: firmar_evento solo firma un evento decision_registrada existente, con una
-- firma de exactamente 64 bytes (Ed25519) y una clave de claves_firma ed25519 vigente en
-- el instante de la firma (vigente_desde <= now() < vigente_hasta); cada rechazo es P0001
-- con su codigo estable (evento_inexistente, firma_evento_no_firmable,
-- firma_longitud_invalida, clave_firma_no_vigente) y no deja nada escrito; la firma valida
-- no altera la cadena; un evento firmado no se vuelve a firmar ni cambia de clave
-- (custodia_inmutable); la ejecuta qtpillo_api y no qtpillo_worker, authenticated ni anon.
-- La base no verifica la firma criptograficamente: eso lo hace quien lee con la clave publica.
-- =============================================================================
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
-- Membresia y acceso a pgTAP se revierten con el ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
select plan(30);

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', '73000000-0000-4000-8000-000000000001',
        'authenticated', 'authenticated', 'u1@t73.test', now(), now())
on conflict (id) do nothing;

insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
values ('73000000-0000-4000-8000-0000000000a1', '73000000-0000-4000-8000-000000000001',
        extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
        (select id from public.avisos_legales where vigente_hasta is null),
        (select sha256 from public.avisos_legales where vigente_hasta is null));

-- El evento que el diseño firma: la decision humana. Aqui lo emite el fixture como sistema;
-- en produccion lo emite la decision y la API lo firma en una transaccion posterior.
select set_config('t73.ev_decision', public.emitir_custodia(
  '73000000-0000-4000-8000-0000000000a1', 'decision_registrada', 'sistema', null, 'decision',
  gen_random_uuid(), jsonb_build_object('accion', 'aprobar'))::text, true);
select set_config('t73.ev_creado', (select id::text from public.custodia_eventos
  where reporte_id = '73000000-0000-4000-8000-0000000000a1' and accion = 'reporte_creado'), true);

-- Claves: vigente desde este instante, vencida, futura y cerrada exactamente ahora.
insert into public.claves_firma (id, nombre, clave_publica, huella, vigente_desde, vigente_hasta)
values
  ('73000000-0000-4000-8000-00000000f001', 'clave-t73-vigente', 'MCowBQYDK2VwAyEA', repeat('a1', 32), now(), null),
  ('73000000-0000-4000-8000-00000000f002', 'clave-t73-vencida', 'MCowBQYDK2VwAyEA', repeat('a2', 32),
   now() - interval '2 days', now() - interval '1 day'),
  ('73000000-0000-4000-8000-00000000f003', 'clave-t73-futura', 'MCowBQYDK2VwAyEA', repeat('a3', 32),
   now() + interval '1 day', null),
  ('73000000-0000-4000-8000-00000000f004', 'clave-t73-cerrada-ahora', 'MCowBQYDK2VwAyEA', repeat('a4', 32),
   now() - interval '1 day', now()),
  ('73000000-0000-4000-8000-00000000f005', 'clave-t73-otra-vigente', 'MCowBQYDK2VwAyEA', repeat('a5', 32),
   now() - interval '1 hour', null);

-- firmar(evento, clave, firma): la llamada tal como la hace la API.
create function pg_temp.firmar(p_evento text, p_clave text, p_firma text) returns text
language sql as $f$
  select format('select public.firmar_evento(%s, %s, %s)',
    coalesce(p_evento, 'null') || '::bigint',
    coalesce(quote_literal(p_clave), 'null') || '::uuid',
    coalesce(p_firma, 'null::bytea'));
$f$;
-- El helper se evalua con el rol de cada bloque; los privilegios por defecto del lote 31 no
-- conceden EXECUTE a nadie.
grant execute on function pg_temp.firmar(text, text, text) to public;

-- =============================================================================
-- 1. Objeto y privilegios
-- =============================================================================
select has_function('public', 'firmar_evento', array['bigint', 'uuid', 'bytea'],
  'firmar_evento(bigint, uuid, bytea) existe con su firma');                                            -- 1
select is_definer('public', 'firmar_evento', array['bigint', 'uuid', 'bytea'],
  'firmar_evento es SECURITY DEFINER: quien firma no tiene UPDATE sobre custodia_eventos');             -- 2
select ok(has_function_privilege('qtpillo_api', 'public.firmar_evento(bigint,uuid,bytea)', 'execute'),
  'qtpillo_api ejecuta firmar_evento');                                                                  -- 3
select ok(not has_function_privilege('qtpillo_worker', 'public.firmar_evento(bigint,uuid,bytea)', 'execute'),
  'qtpillo_worker no ejecuta firmar_evento: el worker no firma eventos');                                -- 4
select ok(not has_function_privilege('authenticated', 'public.firmar_evento(bigint,uuid,bytea)', 'execute')
      and not has_function_privilege('anon', 'public.firmar_evento(bigint,uuid,bytea)', 'execute'),
  'ni authenticated ni anon ejecutan firmar_evento');                                                    -- 5

-- =============================================================================
-- 2. Rechazos, como qtpillo_api
-- =============================================================================
set local role qtpillo_api;

select throws_ok(pg_temp.firmar(current_setting('t73.ev_decision'), '73000000-0000-4000-8000-00000000f001',
    $$'\x01'::bytea$$),
  'P0001', 'firma_longitud_invalida: se esperan 64 bytes (Ed25519), llegaron 1',
  'una firma de 1 byte se rechaza con firma_longitud_invalida');                                        -- 6
select throws_like(pg_temp.firmar(current_setting('t73.ev_decision'), '73000000-0000-4000-8000-00000000f001',
    $$decode(repeat('01', 65), 'hex')$$),
  'firma_longitud_invalida:%', 'una de 65 bytes tambien');                                              -- 7
select throws_like(pg_temp.firmar(current_setting('t73.ev_decision'), '73000000-0000-4000-8000-00000000f001', null),
  'firma_longitud_invalida:%', 'y una firma nula: sin firma no hay nada que fijar');                    -- 8
select throws_like(pg_temp.firmar(current_setting('t73.ev_creado'), '73000000-0000-4000-8000-00000000f001',
    $$decode(repeat('01', 64), 'hex')$$),
  'firma_evento_no_firmable:%', 'reporte_creado no se firma: solo decision_registrada');                -- 9
select throws_ok(pg_temp.firmar(current_setting('t73.ev_creado'), '73000000-0000-4000-8000-00000000f001',
    $$decode(repeat('01', 64), 'hex')$$),
  'P0001', null, 'firma_evento_no_firmable es P0001');                                                  -- 10
select throws_like(pg_temp.firmar('-1', '73000000-0000-4000-8000-00000000f001', $$decode(repeat('01', 64), 'hex')$$),
  'evento_inexistente:%', 'un evento inexistente se rechaza con evento_inexistente');                  -- 11
select throws_like(pg_temp.firmar(null, '73000000-0000-4000-8000-00000000f001', $$decode(repeat('01', 64), 'hex')$$),
  'evento_inexistente:%', 'un id nulo tambien');                                                        -- 12
select throws_ok(pg_temp.firmar(current_setting('t73.ev_decision'), '73000000-0000-4000-8000-00000000f002',
    $$decode(repeat('01', 64), 'hex')$$),
  'P0001', 'clave_firma_no_vigente: la clave de firma no existe, no es ed25519 o no esta vigente',
  'una clave vencida se rechaza con clave_firma_no_vigente');                                           -- 13
select throws_like(pg_temp.firmar(current_setting('t73.ev_decision'), '73000000-0000-4000-8000-00000000f003',
    $$decode(repeat('01', 64), 'hex')$$),
  'clave_firma_no_vigente:%', 'una clave que aun no entra en vigencia tambien');                        -- 14
select throws_like(pg_temp.firmar(current_setting('t73.ev_decision'), '73000000-0000-4000-8000-00000000f004',
    $$decode(repeat('01', 64), 'hex')$$),
  'clave_firma_no_vigente:%', 'y una cerrada en este mismo instante: vigente_hasta es exclusivo');       -- 15
select throws_like(pg_temp.firmar(current_setting('t73.ev_decision'), '73000000-0000-4000-8000-0000000fffff',
    $$decode(repeat('01', 64), 'hex')$$),
  'clave_firma_no_vigente:%', 'una clave inexistente tambien');                                         -- 16
select throws_like(pg_temp.firmar(current_setting('t73.ev_decision'), null, $$decode(repeat('01', 64), 'hex')$$),
  'clave_firma_no_vigente:%', 'y una clave nula');                                                      -- 17

reset role;
select ok(
  (select firma is null and clave_firma_id is null from public.custodia_eventos
    where id = current_setting('t73.ev_decision')::bigint),
  'ningun rechazo deja firma ni clave escritas');                                                        -- 18

-- =============================================================================
-- 3. Firma valida, una sola vez
-- =============================================================================
set local role qtpillo_api;
select lives_ok(pg_temp.firmar(current_setting('t73.ev_decision'), '73000000-0000-4000-8000-00000000f001',
    $$decode(repeat('7a', 64), 'hex')$$),
  'firma de 64 bytes sobre decision_registrada con clave vigente desde este instante: se fija');       -- 19
reset role;
select is(
  (select encode(firma, 'hex') || ':' || clave_firma_id::text from public.custodia_eventos
    where id = current_setting('t73.ev_decision')::bigint),
  repeat('7a', 64) || ':73000000-0000-4000-8000-00000000f001',
  'el evento guarda exactamente la firma y la clave recibidas');                                        -- 20
select ok((select integra from public.verificar_cadena('73000000-0000-4000-8000-0000000000a1')),
  'firmar no altera la cadena: la firma va sobre el hash, fuera del canon');                            -- 21

set local role qtpillo_api;
select throws_like(pg_temp.firmar(current_setting('t73.ev_decision'), '73000000-0000-4000-8000-00000000f001',
    $$decode(repeat('7b', 64), 'hex')$$),
  'custodia_inmutable:%', 'una segunda firma distinta se rechaza con custodia_inmutable');              -- 22
select throws_ok(pg_temp.firmar(current_setting('t73.ev_decision'), '73000000-0000-4000-8000-00000000f001',
    $$decode(repeat('7b', 64), 'hex')$$),
  'P0001', null, 'custodia_inmutable es P0001');                                                        -- 23
select throws_like(pg_temp.firmar(current_setting('t73.ev_decision'), '73000000-0000-4000-8000-00000000f005',
    $$decode(repeat('7a', 64), 'hex')$$),
  'custodia_inmutable:%', 'la misma firma con otra clave vigente tampoco: la clave no se sustituye');   -- 24
select lives_ok(pg_temp.firmar(current_setting('t73.ev_decision'), '73000000-0000-4000-8000-00000000f001',
    $$decode(repeat('7a', 64), 'hex')$$),
  'repetir exactamente la misma firma y clave no cambia nada y no falla');                              -- 25
reset role;
select is(
  (select encode(firma, 'hex') || ':' || clave_firma_id::text from public.custodia_eventos
    where id = current_setting('t73.ev_decision')::bigint),
  repeat('7a', 64) || ':73000000-0000-4000-8000-00000000f001',
  'tras los intentos, la firma y la clave siguen siendo las primeras');                                 -- 26

-- =============================================================================
-- 4. Quien no firma
-- =============================================================================
select set_config('t73.ev_decision2', public.emitir_custodia(
  '73000000-0000-4000-8000-0000000000a1', 'decision_registrada', 'sistema', null, 'decision',
  gen_random_uuid(), jsonb_build_object('accion', 'rechazar'))::text, true);

set local role qtpillo_worker;
select throws_ok(pg_temp.firmar(current_setting('t73.ev_decision2'), '73000000-0000-4000-8000-00000000f001',
    $$decode(repeat('01', 64), 'hex')$$),
  '42501', null, 'qtpillo_worker no puede firmar: permiso denegado');                                  -- 27
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"73000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(pg_temp.firmar(current_setting('t73.ev_decision2'), '73000000-0000-4000-8000-00000000f001',
    $$decode(repeat('01', 64), 'hex')$$),
  '42501', null, 'una sesion authenticated tampoco');                                                   -- 28
reset role;
set local request.jwt.claims to '';

select ok(
  (select firma is null from public.custodia_eventos where id = current_setting('t73.ev_decision2')::bigint),
  'el segundo evento sigue sin firmar');                                                                 -- 29
select ok((select integra from public.verificar_cadena('73000000-0000-4000-8000-0000000000a1')),
  'y la cadena sigue integra');                                                                          -- 30

select * from finish();
rollback;
