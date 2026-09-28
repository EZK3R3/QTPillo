-- =============================================================================
-- QTPillo · prueba 104 · registro de CAT-Net v2 en el catálogo de modelos
-- Cubre CA-registro-catnet · valida lote 104
-- Garantia: la ficha `splicing-catnet` declara licencias aprobadas (código Apache-2.0,
-- pesos CC-BY-4.0), la huella SHA-256 de CAT_full_v2, la evidencia de licencia en la
-- revisión fijada y la autorización para operar en shadow; la identidad del modelo y su
-- referencia desde los perfiles no cambian; la ficha sigue inmutable y TruFor sigue
-- inactivo por licencia.
-- =============================================================================
begin;
select plan(13);

select is(
  (select licencia from public.modelos_ia where clave = 'splicing-catnet'),
  'Apache-2.0 (código) / CC-BY-4.0 (pesos)',
  'licencias aprobadas: código Apache-2.0 y pesos CC-BY-4.0');
select is(
  (select parametros ->> 'pesos_sha256' from public.modelos_ia where clave = 'splicing-catnet'),
  'f82aaafdd1142775231feedcea0bb7027f7370561d9e8d107465454001865989',
  'la ficha identifica los pesos CAT_full_v2 por su SHA-256');
select ok(
  (select (parametros ->> 'licencia_aprobada')::boolean from public.modelos_ia where clave = 'splicing-catnet'),
  'licencia aprobada');
select ok(
  (select (parametros ->> 'autorizacion_operativa')::boolean from public.modelos_ia where clave = 'splicing-catnet'),
  'autorizado a operar en shadow');
select is(
  (select parametros ->> 'evidencia_licencia' from public.modelos_ia where clave = 'splicing-catnet'),
  'https://github.com/mjkwon2021/CAT-Net/blob/331b8059c3f55efec1d9075de79dd153413f2061/README.md',
  'la evidencia de licencia es el README de la revisión fijada');
select ok(
  (select version = '331b8059c3f55efec1d9075de79dd153413f2061'
          and tipo = 'splicing' and proveedor = 'mjkwon2021'
          and nombre = 'CAT-Net v2 local (RGB + DCT)' and activo
     from public.modelos_ia where clave = 'splicing-catnet'),
  'la identidad del modelo no cambia');
select ok(
  (select parametros ->> 'pesos_clave' = 'CAT_full_v2' and parametros ->> 'modo' = 'shadow'
     from public.modelos_ia where clave = 'splicing-catnet'),
  'sigue en shadow con los pesos lógicos CAT_full_v2');
select ok(
  exists (select 1
            from antifraude.perfil_modelos pm
            join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id
            join public.modelos_ia m on m.id = pm.modelo_id
           where m.clave = 'splicing-catnet' and p.estado = 'vigente'),
  'el perfil vigente referencia la misma ficha');
select ok(
  exists (select 1 from pg_trigger
           where tgrelid = 'public.modelos_ia'::regclass
             and tgname = 'trg_modelo_publicado_inmutable' and tgenabled = 'O'),
  'modelo_publicado_inmutable queda activo');
select throws_ok(
  $$update public.modelos_ia set licencia = 'otra' where clave = 'splicing-catnet'$$,
  'P0001', 'modelo_publicado_inmutable: crear una nueva version del modelo',
  'la ficha publicada sigue inmutable');
select ok(
  (select not activo and version = 'licencia_no_aprobada'
          and parametros ->> 'causa' = 'licencia_no_aprobada'
     from public.modelos_ia where clave = 'splicing-trufor'),
  'TruFor sigue inactivo por licencia');
select ok(
  (select parametros ->> 'pesos_sha256' ~ '^[0-9a-f]{64}$' from public.modelos_ia where clave = 'splicing-catnet'),
  'la huella de los pesos es un SHA-256 hexadecimal');
select ok(
  (select count(*) = 1 from public.modelos_ia where clave = 'splicing-catnet'),
  'una sola ficha de CAT-Net');

select * from finish();
rollback;
