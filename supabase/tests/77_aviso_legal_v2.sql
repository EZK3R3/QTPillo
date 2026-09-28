-- =============================================================================
-- QTPillo · test 77 · aviso de tratamiento de datos 2026-09-v2 · valida lote 100
-- Garantia: 2026-09-v2 es el unico aviso vigente y 2026-09-v1 queda cerrado sin borrarse;
-- v2 lleva el titulo del aviso, el texto revisado byte a byte (su huella es la de
-- referencia), cita la Ley 1581 de 2012 y tiene sus siete secciones; anon lo lee; ningun
-- aviso cambia de texto ni se reabre un segundo vigente; y el reconsentimiento se exige:
-- crear_reporte con el aviso de v1 falla con aviso_legal_no_vigente, con el aviso de v2 y
-- el hash de v1 falla con consentimiento_invalido, y con v2 completo crea el reporte.
-- =============================================================================
begin;
select plan(25);

-- El autor crea varios reportes seguidos: limite de ingesta holgado, revertido al final.
update public.configuraciones set vigente_hasta = now()
 where clave = 'limites_ingesta' and vigente_hasta is null;
insert into public.configuraciones (clave, version, valor, descripcion)
select 'limites_ingesta', max(version) + 1,
       '{"version":1,"ventana_minutos":60,"max_por_autor":1000,"max_por_dispositivo":1000}',
       'limite de prueba 77'
  from public.configuraciones where clave = 'limites_ingesta';

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', '77000000-0000-4000-8000-000000000001',
        'authenticated', 'authenticated', 'autor@t77.test', now(), now())
on conflict (id) do nothing;

-- crear(id, aviso, hash) llama a crear_reporte como el autor con el aviso y el hash dados.
create function pg_temp.crear(p_id uuid, p_aviso uuid, p_hash text) returns text
language plpgsql as $f$
declare v text;
begin
  perform set_config('request.jwt.claims',
    '{"sub":"77000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  set local role authenticated;
  select r.numero_expediente into v from public.crear_reporte(
    p_id, '{"lat":6.2442,"lon":-75.5812}', 8.0, now() - interval '1 minute', null, 'carro', null,
    p_aviso, p_hash, 'test/77',
    jsonb_build_array(jsonb_build_object(
      'orden', 1, 'mime', 'image/jpeg', 'tamano_bytes', 1000,
      'ruta_storage', '77000000-0000-4000-8000-000000000001/' || p_id || '/' || p_id || '.jpg',
      'sha256_servidor', repeat('77', 32))),
    'desconocido', null, null, null) r;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  raise;
end $f$;

-- =============================================================================
-- 1. Un solo vigente, v1 cerrado
-- =============================================================================
select is((select count(*)::int from public.avisos_legales where vigente_hasta is null), 1,
  'hay un solo aviso vigente');
select is((select version from public.avisos_legales where vigente_hasta is null), '2026-09-v2',
  'el aviso vigente es 2026-09-v2');
select ok((select vigente_hasta is not null and vigente_hasta <= now()
             from public.avisos_legales where version = '2026-09-v1'),
  '2026-09-v1 queda cerrado con vigente_hasta');
select ok(exists (select 1 from public.avisos_legales where version = '2026-09-v1'),
  'y no se borra: los reportes que lo aceptaron conservan su aviso');
select is(
  (select v2.vigente_desde from public.avisos_legales v2 where v2.version = '2026-09-v2'),
  (select v1.vigente_hasta from public.avisos_legales v1 where v1.version = '2026-09-v1'),
  'la vigencia de v2 empieza cuando termina la de v1: no hay un intervalo sin aviso');

-- =============================================================================
-- 2. Titulo, huella y contenido minimo
-- =============================================================================
select is((select titulo from public.avisos_legales where version = '2026-09-v2'),
  'Autorización de tratamiento de datos personales — QTPillo', 'titulo del aviso v2');
select is((select sha256 from public.avisos_legales where version = '2026-09-v2'),
  'f9dc2d7f81cc85af890aaab00f9886d2a3c39a9c06722d5ffe68c085138369a4',
  'la huella (columna generada) es la del texto revisado: se copio byte a byte');
select ok((select right(contenido_md, 1) <> E'\n' from public.avisos_legales where version = '2026-09-v2'),
  'el texto no termina en salto de linea: la huella de la PWA se calcula sobre los mismos bytes');
select ok((select contenido_md like '%Ley 1581 de 2012%' from public.avisos_legales where vigente_hasta is null),
  'el aviso vigente cita la Ley 1581 de 2012');
select ok((select contenido_md like '%### ' || s || E'\n%' from public.avisos_legales where version = '2026-09-v2'),
  'seccion: ' || s)
  from unnest(array['Quién trata tus datos', 'Qué datos tratamos', 'Para qué los usamos',
                    'Proveedores y envío fuera de Colombia', 'Cuánto tiempo los guardamos',
                    'Tus derechos', 'Más información']) as s;
select is((select count(*)::int from public.avisos_legales a,
                  regexp_matches(a.contenido_md, '^### ', 'gn') m
            where a.version = '2026-09-v2'), 7,
  'y exactamente siete secciones');

-- =============================================================================
-- 3. Lectura publica e inmutabilidad
-- =============================================================================
set local role anon;
select is((select version from public.avisos_legales where vigente_hasta is null), '2026-09-v2',
  'anon lee el aviso vigente antes de aceptarlo');
reset role;

select throws_like(
  $$update public.avisos_legales set contenido_md = contenido_md || ' ' where version = '2026-09-v2'$$,
  '%avisos_legales_inmutable%', 'el texto de v2 no cambia: una version nueva es otro aviso');
select throws_ok(
  $$update public.avisos_legales set vigente_hasta = null where version = '2026-09-v1'$$,
  '23505', null, 'v1 no se reabre: nunca hay dos avisos vigentes');

-- =============================================================================
-- 4. Reconsentimiento
-- =============================================================================
select throws_like(
  $$select pg_temp.crear('77000000-0000-4000-8000-0000000000a1',
      (select id from public.avisos_legales where version = '2026-09-v1'),
      (select sha256 from public.avisos_legales where version = '2026-09-v1'))$$,
  '%aviso_legal_no_vigente%', 'un reporte con el aviso y el hash de v1 falla con aviso_legal_no_vigente');
select throws_like(
  $$select pg_temp.crear('77000000-0000-4000-8000-0000000000a2',
      (select id from public.avisos_legales where version = '2026-09-v2'),
      (select sha256 from public.avisos_legales where version = '2026-09-v1'))$$,
  '%consentimiento_invalido%', 'con el aviso de v2 y el hash de v1 falla con consentimiento_invalido');
select is((select count(*)::int from public.reportes
            where id in ('77000000-0000-4000-8000-0000000000a1', '77000000-0000-4000-8000-0000000000a2')), 0,
  'ningun consentimiento con v1 deja reporte');
select lives_ok(
  $$select pg_temp.crear('77000000-0000-4000-8000-0000000000a3',
      (select id from public.avisos_legales where version = '2026-09-v2'),
      (select sha256 from public.avisos_legales where version = '2026-09-v2'))$$,
  'con el aviso y el hash de v2 el reporte se crea');
select is((select a.version from public.reportes r join public.avisos_legales a on a.id = r.aviso_legal_id
            where r.id = '77000000-0000-4000-8000-0000000000a3'), '2026-09-v2',
  'y queda vinculado a v2');

select * from finish();
rollback;
