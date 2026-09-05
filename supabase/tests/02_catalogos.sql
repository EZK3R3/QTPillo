-- =============================================================================
-- QTPillo · test 02 · catálogos normativos y configuración
-- Cubre C02-E3, C03-E2, C05-E1, C05-E2, C05-E3 · valida el lote 02
-- =============================================================================
begin;
select * from no_plan();

-- ── C03-E1: la aritmética de la cuantía no está cableada ────────────────────
select is(
  (select valor_smldv from public.parametros_anuales where anio = 2026),
  58363.50::numeric,
  'valor_smldv 2026 = round(1750905/30, 2) = 58363.50, calculado por la base');

select throws_ok(
  $$insert into public.parametros_anuales (anio, smmlv, valor_smldv, decreto, vigente_desde)
    values (2027, 1800000, 99999, 'x', '2027-01-01')$$,
  null,
  'valor_smldv es GENERADA: no se puede escribir un diario incoherente con el mensual');

-- El valor teórico sale de la norma, no de una constante: C.02 usa 15 SMLDV y B.03 usa 8.
select is(
  (select valor_teorico from public.valores_comparendo where codigo_infraccion = 'C.02' and anio = 2026),
  875452.50::numeric, 'C.02/2026 = 15 SMLDV x 58363.50');
select is(
  (select valor_teorico from public.valores_comparendo where codigo_infraccion = 'B.03' and anio = 2026),
  466908.00::numeric, 'B.03/2026 = 8 SMLDV x 58363.50 (prueba que el calculo NO esta cableado a 15)');

-- ── C03-E2: la FK compuesta rechaza un literal imposible ────────────────────
select throws_ok(
  $$insert into public.clasificaciones
      (analisis_id, reporte_id, fuente, codigo_infraccion, literal, confianza,
       razonamiento, esquema_valido, creado_por)
    values (null, gen_random_uuid(), 'humano', 'C.02', 'z', 1, 'x', true, gen_random_uuid())$$,
  null,
  'un par (C.02, z) falla por la FK compuesta a infraccion_literales (C03-E2)');

select throws_ok(
  $$insert into public.infraccion_literales (codigo_infraccion, literal, descripcion, fuente_normativa)
    values ('C.02', 'AA', 'x', 'y')$$,
  null,
  'el literal debe ser UN caracter en minuscula: impide que el VLM cuele "A)" o "literal a"');

select throws_ok(
  $$insert into public.infracciones (codigo, descripcion, categoria, cuantia_smldv,
      articulo_cnt, fuente_normativa)
    values ('C2', 'x', 'C', 15, 'y', 'z')$$,
  null,
  'el codigo debe ser letra-punto-dos-digitos: C2, c.02 y C.2 se rechazan');

-- ── C02-E3: un solo aviso legal vigente ─────────────────────────────────────
select throws_ok(
  $$insert into public.avisos_legales (version, titulo, contenido_md)
    values ('2027-01-v1', 'otro', 'contenido')$$,
  null,
  'insertar un segundo aviso abierto falla por avisos_legales_vigente_uq (C02-E3)');

-- El sha256 lo calcula Postgres: el cliente no puede falsearlo.
select matches(
  (select sha256 from public.avisos_legales where vigente_hasta is null),
  '^[0-9a-f]{64}$',
  'el sha256 del aviso es hex de 64 caracteres calculado por la base');

-- ── C05-E2: configuraciones es inmutable salvo vigente_hasta ────────────────
select throws_ok(
  $$update public.configuraciones set valor = '{"umbral_bajo":10,"umbral_alto":20}'::jsonb
     where clave = 'umbrales_score'$$,
  null,
  'un UPDATE de valor sobre configuraciones falla: publicar una version es un INSERT (C05-E2)');

select lives_ok(
  $$update public.configuraciones set vigente_hasta = now()
     where clave = 'umbrales_score' and version = 1$$,
  'vigente_hasta SI es actualizable: es como se cierra una version');

-- ── C05-E3: el veto a AGPL y la exigencia de prompt_version ─────────────────
select throws_ok(
  $$insert into public.modelos_ia (clave, nombre, proveedor, tipo, version, licencia)
    values ('x-agpl', 'X', 'Y', 'detector_ia', 'v1', 'AGPL-3.0')$$,
  null,
  'AGPL-3.0 se rechaza a nivel de BASE: la restriccion contractual del reto es ejecutable');

select throws_ok(
  $$insert into public.modelos_ia (clave, nombre, proveedor, tipo, version, licencia)
    values ('x-vlm', 'X', 'Y', 'vlm', 'v1', 'MIT')$$,
  null,
  'un vlm sin prompt_version falla: sin el, la salida no es reproducible (C05-E3)');

select throws_ok(
  $$insert into public.modelos_ia (clave, nombre, proveedor, tipo, version, licencia)
    values ('x-emb', 'X', 'Y', 'embedding', 'v1', 'MIT')$$,
  null,
  'un embedding sin dimension_embedding falla');

-- ── Timezone validada contra el catálogo del servidor ───────────────────────
select throws_ok(
  $$insert into public.ciudades (codigo_dane, nombre, departamento, timezone, centro)
    values ('99999', 'X', 'Y', 'America/Inventada',
            extensions.st_setsrid(extensions.st_makepoint(0,0), 4326)::extensions.geography)$$,
  null,
  'una timezone inexistente se rechaza contra pg_timezone_names');

-- ── C04-E3: NULLS NOT DISTINCT en los festivos nacionales ───────────────────
select throws_ok(
  $$insert into public.dias_no_habiles (fecha, ciudad_id, descripcion, fuente_normativa)
    values ('2026-01-01', null, 'Ano Nuevo duplicado', 'x')$$,
  null,
  'un festivo nacional duplicado se rechaza gracias a NULLS NOT DISTINCT (C04-E3)');

select * from finish();
rollback;
