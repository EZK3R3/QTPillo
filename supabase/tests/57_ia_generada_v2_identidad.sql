-- =============================================================================
-- QTPillo · test 57 · identidad v2 y baja explícita de la revisión v1 de IA generada
-- Cubre la migracion forward 79 (CA10) · valida lote 79
-- Garantia: el principal declara la revisión v2, el secundario no se toca, la
-- aceptación y la caché v1 quedan dadas de baja, y una aceptación/caché v1 no
-- satisface una consulta v2 (aislamiento por clave). El test no usa versiones
-- reales de dataset: crea su propio fixture y revierte al final. El aislamiento por
-- clave es autocontenido: antes de medirlo, la prueba revoca dentro de su transaccion
-- cualquier aceptacion v2 vigente del principal (la que deja un smoke real) y la
-- comprueba ausente, de modo que el resultado no depende de lo que el worker haya
-- aceptado en la base donde corre.
-- =============================================================================
begin;
select plan(13);

-- ── 1. Identidad del principal en v2 ────────────────────────────────────────
select is((select version from public.modelos_ia where clave = 'innti-dev'),
  'innti-dev+prompt:ia-generada.v2', 'modelos_ia.innti-dev declara la revision v2');
select is((select prompt_version from public.modelos_ia where clave = 'innti-dev'),
  'ia-generada.v2', 'modelos_ia.innti-dev declara el prompt v2');
select is((select parametros ->> 'prompt_version' from public.modelos_ia where clave = 'innti-dev'),
  'ia-generada.v2', 'los parametros del principal llevan prompt_version v2');
select is((select count(*)::int from public.modelos_ia where clave = 'innti-dev'), 1,
  'la identidad del principal es una fila unica');
select is((select version from public.modelos_ia where clave = 'deepseek-v4-flash-vision-exp'),
  'deepseek-v4-flash-vision-exp+prompt:ia-generada.v1',
  'el candidato secundario conserva su revision v1 (20260925000100_86_retirar_deepseek_ia_generada solo cambia activo)');

-- ── 2. Baja explícita de la revisión v1 ─────────────────────────────────────
select is((select count(*)::int from public.dataset_proveedores_aceptacion
            where servicio = 'innti-dev' and revision = 'innti-dev+prompt:ia-generada.v1'
              and revocado_en is null), 0,
  'sin aceptaciones v1 vigentes del principal');
select is((select count(*)::int from public.cache_ia_generada
            where servicio = 'innti-dev' and revision = 'innti-dev+prompt:ia-generada.v1'), 0,
  'sin filas de cache v1 del principal');

-- ── 3. Aislamiento por clave: aceptación v1 no satisface una consulta v2 ─────
update public.dataset_proveedores_aceptacion
   set revocado_en = now()
 where servicio = 'innti-dev' and modelo = 'innti-dev'
   and revision = 'innti-dev+prompt:ia-generada.v2' and prompt = 'ia-generada.v2'
   and revocado_en is null;
select ok(not public.consultar_aceptacion_proveedor_ia_generada(
    'innti-dev', 'innti-dev', 'innti-dev+prompt:ia-generada.v2', 'ia-generada.v2'),
  'precondicion: ninguna aceptacion v2 vigente dentro de la transaccion de la prueba');
select public.autorizar_proveedor_ia_generada(
  'innti-dev', 'Indicios IA generada', 'https://api.innti.dev', array['imagen_original'],
  'zdr_contrato', 0, '2026-12-31', 0, 30, null);
select public.registrar_aceptacion_proveedor(
  (select id from public.dataset_proveedores_remotos where nombre = 'innti-dev'),
  'innti-dev', 'innti-dev', 'innti-dev+prompt:ia-generada.v1', 'ia-generada.v1',
  repeat('b', 64), null);
select ok(public.consultar_aceptacion_proveedor_ia_generada(
    'innti-dev', 'innti-dev', 'innti-dev+prompt:ia-generada.v1', 'ia-generada.v1'),
  'la aceptacion v1 queda vigente para su propia clave');
select ok(not public.consultar_aceptacion_proveedor_ia_generada(
    'innti-dev', 'innti-dev', 'innti-dev+prompt:ia-generada.v2', 'ia-generada.v2'),
  'la aceptacion v1 NO satisface la consulta v2');

-- ── 4. Aislamiento por clave: caché v1 no se lee con la clave v2 ────────────
-- Se siembra directo la fila v1 (la escritura por RPC es responsabilidad del
-- worker y no es el objeto de este test); lo que se prueba es la clave de lectura.
insert into public.cache_ia_generada
  (sha256_original, proveedor_id, servicio, modelo, revision, prompt,
   estado, clasificacion, indicador, confianza)
values (repeat('c', 64),
        (select id from public.dataset_proveedores_remotos where nombre = 'innti-dev'),
        'innti-dev', 'innti-dev', 'innti-dev+prompt:ia-generada.v1', 'ia-generada.v1',
        'evaluada', 'ia_generada', 0.9, 0.8);
select is((select count(*)::int from public.consultar_cache_ia_generada(
    repeat('c', 64), 'innti-dev', 'innti-dev', 'innti-dev+prompt:ia-generada.v1', 'ia-generada.v1')), 1,
  'la cache v1 se lee con su propia clave');
select is((select count(*)::int from public.consultar_cache_ia_generada(
    repeat('c', 64), 'innti-dev', 'innti-dev', 'innti-dev+prompt:ia-generada.v2', 'ia-generada.v2')), 0,
  'la cache v1 NO se lee con la clave v2');

-- ── 5. El contrato de la revisión v2 sigue publicado tras la baja ───────────
select ok(to_regprocedure('public.validar_ia_generada_shadow(jsonb)') is not null,
  'el validador de IA generada sigue presente tras la baja');

select * from finish();
rollback;
