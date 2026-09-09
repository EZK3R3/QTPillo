-- =============================================================================
-- QTPillo · test 02 · catalogos normativos y configuracion
-- Garantia: la aritmetica de la cuantia la hace la base (nunca una constante), la FK
-- compuesta hace imposible un literal inexistente, configuraciones y avisos_legales son
-- inmutables salvo vigente_hasta, el veto a AGPL es ejecutable y la timezone se valida.
-- =============================================================================
begin;
select * from no_plan();

-- ── La aritmetica de la cuantia no esta cableada ────────────────────────────
select is(
  (select valor_smldv from public.parametros_anuales where anio = 2026),
  58363.50::numeric,
  'valor_smldv 2026 = round(1750905/30, 2) = 58363.50, calculado por la base');

select throws_ok(
  $$insert into public.parametros_anuales (anio, smmlv, valor_smldv, decreto, vigente_desde)
    values (2027, 1800000, 99999, 'x', '2027-01-01')$$,
  '428C9', null,
  'valor_smldv es GENERADA: no se puede escribir un diario incoherente con el mensual');

select is(
  (select valor_teorico from public.valores_comparendo where codigo_infraccion = 'C.02' and anio = 2026),
  875452.50::numeric, 'C.02/2026 = 15 SMLDV x 58363.50');
select is(
  (select valor_teorico from public.valores_comparendo where codigo_infraccion = 'B.03' and anio = 2026),
  466908.00::numeric, 'B.03/2026 = 8 SMLDV x 58363.50: el calculo NO esta cableado a 15');

-- Sin parametros del anio, el trigger no inventa un valor.
select throws_like(
  $$insert into public.valores_comparendo (codigo_infraccion, anio, fuente_normativa)
    values ('C.02', 2099, 'x')$$,
  '%valor_teorico_indeterminable%',
  'sin parametros del anio el trigger aborta en vez de calcular sobre null');

-- ── La FK compuesta rechaza un literal imposible ────────────────────────────
select throws_ok(
  $$insert into public.clasificaciones
      (analisis_id, reporte_id, fuente, codigo_infraccion, literal, confianza,
       razonamiento, esquema_valido, creado_por)
    values (null, gen_random_uuid(), 'humano', 'C.02', 'z', 1, 'x', true, gen_random_uuid())$$,
  '23503', null,
  'un par (C.02, z) falla por la FK compuesta a infraccion_literales');

select throws_ok(
  $$insert into public.infraccion_literales (codigo_infraccion, literal, descripcion, fuente_normativa)
    values ('C.02', 'AA', 'x', 'y')$$,
  '23514', null,
  'el literal debe ser UN caracter en minuscula: impide que el VLM cuele "A)" o "literal a"');

select throws_ok(
  $$insert into public.infracciones (codigo, descripcion, categoria, cuantia_smldv,
      articulo_cnt, fuente_normativa)
    values ('C2', 'x', 'C', 15, 'y', 'z')$$,
  '23514', null,
  'el codigo debe ser letra-punto-dos-digitos: C2, c.02 y C.2 se rechazan');

-- ── Un solo aviso legal vigente, con huella calculada por la base ───────────
select throws_ok(
  $$insert into public.avisos_legales (version, titulo, contenido_md)
    values ('2027-01-v1', 'otro', 'contenido')$$,
  '23505', null,
  'insertar un segundo aviso abierto falla por avisos_legales_vigente_uq');

select matches(
  (select sha256 from public.avisos_legales where vigente_hasta is null),
  '^[0-9a-f]{64}$',
  'el sha256 del aviso es hex de 64 caracteres calculado por la base');

select is(
  (select sha256 from public.avisos_legales where vigente_hasta is null),
  (select encode(extensions.digest(contenido_md, 'sha256'), 'hex')
     from public.avisos_legales where vigente_hasta is null),
  'el sha256 es digest(contenido_md) en UTF-8: identico al que calcula la PWA con WebCrypto');

select throws_like(
  $$update public.avisos_legales set contenido_md = 'reescrito' where vigente_hasta is null$$,
  '%avisos_legales_inmutable%',
  'el contenido de un aviso publicado no se reescribe: es la prueba del consentimiento');

-- ── configuraciones es inmutable salvo vigente_hasta ────────────────────────
select throws_like(
  $$update public.configuraciones set valor = '{"umbral_bajo":10,"umbral_alto":20}'::jsonb
     where clave = 'umbrales_score'$$,
  '%configuraciones_inmutable%',
  'un UPDATE de valor sobre configuraciones falla: publicar una version es un INSERT');

select throws_like(
  $$update public.configuraciones set version = 99 where clave = 'umbrales_score'$$,
  '%configuraciones_inmutable%',
  'ni siquiera la version se toca');

select lives_ok(
  $$update public.configuraciones set vigente_hasta = now()
     where clave = 'umbrales_score' and version = 1$$,
  'vigente_hasta SI es actualizable: es como se cierra una version');

select throws_ok(
  $$insert into public.configuraciones (clave, version, valor)
    values ('inventada', 1, '{}'::jsonb)$$,
  '23514', null,
  'solo existen cinco claves de configuracion: una clave nueva exige migracion');

-- config_vigente() es la puerta cerrada; limites_captura() la unica abierta.
set local role authenticated;
set local request.jwt.claims to '{"sub":"02000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select public.config_vigente('pesos_senales')$$, '42501', null,
  'un cliente NO puede ejecutar config_vigente(): devolveria pesos y umbrales');
reset role; set local request.jwt.claims to '';

-- ── El veto a AGPL y la exigencia de prompt_version / dimension ─────────────
select throws_ok(
  $$insert into public.modelos_ia (clave, nombre, proveedor, tipo, version, licencia)
    values ('x-agpl', 'X', 'Y', 'detector_ia', 'v1', 'AGPL-3.0')$$,
  '23514', null,
  'AGPL-3.0 se rechaza a nivel de BASE: la restriccion contractual del reto es ejecutable');

select throws_ok(
  $$insert into public.modelos_ia (clave, nombre, proveedor, tipo, version, licencia)
    values ('x-vlm', 'X', 'Y', 'vlm', 'v1', 'MIT')$$,
  '23514', null,
  'un vlm sin prompt_version falla: sin el, la salida no es reproducible');

select throws_ok(
  $$insert into public.modelos_ia (clave, nombre, proveedor, tipo, version, licencia)
    values ('x-emb', 'X', 'Y', 'embedding', 'v1', 'MIT')$$,
  '23514', null,
  'un embedding sin dimension_embedding falla');

-- ── Timezone validada contra el catalogo del servidor ───────────────────────
select throws_like(
  $$insert into public.ciudades (codigo_dane, nombre, departamento, timezone, centro)
    values ('99999', 'X', 'Y', 'America/Inventada',
            extensions.st_setsrid(extensions.st_makepoint(0,0), 4326)::extensions.geography)$$,
  '%timezone_invalida%',
  'una timezone inexistente se rechaza contra pg_timezone_names');

-- ── NULLS NOT DISTINCT en los festivos nacionales ───────────────────────────
select throws_ok(
  $$insert into public.dias_no_habiles (fecha, ciudad_id, descripcion, fuente_normativa)
    values ('2026-01-01', null, 'Ano Nuevo duplicado', 'x')$$,
  '23505', null,
  'un festivo nacional duplicado se rechaza gracias a NULLS NOT DISTINCT');

-- ── Reglas de pico y placa: digitos acotados ────────────────────────────────
select throws_ok(
  $$insert into public.reglas_pico_placa (ciudad_id, tipo_vehiculo, vigente_desde, dia_semana,
      posicion_digito, digitos, hora_inicio, hora_fin, fuente_normativa)
    values ('05001', 'carro', '2027-01-01', 1, 'ultimo', array[1,12]::smallint[],
            '05:00', '20:00', 'x')$$,
  '23514', null,
  'un digito fuera de 0..9 se rechaza');

select throws_ok(
  $$insert into public.reglas_pico_placa (ciudad_id, tipo_vehiculo, vigente_desde, dia_semana,
      posicion_digito, digitos, hora_inicio, hora_fin, fuente_normativa)
    values ('05001', 'carro', '2027-01-01', 8, 'ultimo', array[1]::smallint[],
            '05:00', '20:00', 'x')$$,
  '23514', null,
  'dia_semana fuera de 1..7 se rechaza');

select * from finish();
rollback;
