-- =============================================================================
-- QTPillo · test 75 · política de las señales shadow por versión de pipeline
-- Cubre la carga de un perfil publicado con otra clave sobre un pipeline existente ·
-- valida lote 97
-- Garantia: politica_senal_perfil decide moire_fft, ia_generada_prob, splicing_prob y
-- trufor_prob por la versión del pipeline del perfil, con la regla de PixelGuard
-- (degradantes desde v7, v8 y v9; antes, la del catálogo), para todos los perfiles
-- existentes; v1 a v10 usan el pipeline de su misma versión, así que su política no
-- cambia; un clon de v10 con otra clave recibe la política de v10 y perfil_por_id() la
-- proyecta en sus umbrales; phash_dup y las señales fuera de shadow no cambian; solo
-- qtpillo_worker ejecuta la función.
-- Invariantes, no estado sembrado: vale igual en el arnés y en el remoto.
-- =============================================================================
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
-- Membresia y acceso a pgTAP se revierten con el ROLLBACK final.
grant qtpillo_worker to postgres;
grant usage on schema extensions to qtpillo_worker;
select plan(7);

-- ── 1. Regla por versión de pipeline para todos los perfiles existentes ───────
select is_empty(
  $$select p.clave, s.clave
      from antifraude.perfiles_ejecucion p
      join public.configuraciones cp on cp.id = p.configuracion_pipeline_id
      cross join (values ('moire_fft', 7), ('ia_generada_prob', 8),
                         ('splicing_prob', 9), ('trufor_prob', 9)) as s(clave, desde)
      left join antifraude.senales_catalogo sc on sc.clave = s.clave
     where antifraude.politica_senal_perfil(p.id, s.clave) is distinct from
           case when coalesce(substring(cp.valor ->> 'version' from '^v([0-9]+)$')::int, 0)
                       between s.desde and 10
                then 'degradante'::public.politica_senal
                else coalesce(sc.politica, 'informativa'::public.politica_senal) end$$,
  'cada perfil recibe degradante desde la versión de pipeline de la señal y la del catálogo antes');  -- 1

select is_empty(
  $$select p.clave
      from antifraude.perfiles_ejecucion p
      join public.configuraciones cp on cp.id = p.configuracion_pipeline_id
     where p.clave ~ '^perfil-2026-09-v([1-9]|10)$'
       and cp.valor ->> 'version' is distinct from substring(p.clave from '(v[0-9]+)$')$$,
  'v1 a v10 usan el pipeline de su misma versión: su política no cambia');                             -- 2

-- ── 2. Clon de v10 con otra clave (publicación desde la administración) ───────
insert into antifraude.perfiles_ejecucion
  (id, clave, estado, configuracion_pipeline_id, configuracion_pesos_id,
   configuracion_umbrales_id, configuracion_bandas_id, calibracion_id, regla_agregacion, vigencia)
select '75000000-0000-4000-8000-000000000001', 'perfil-2099-12-v1', 'retirado',
       configuracion_pipeline_id, configuracion_pesos_id, configuracion_umbrales_id,
       configuracion_bandas_id, calibracion_id, regla_agregacion,
       tstzrange('2000-01-01 00:00+00', '2000-01-02 00:00+00', '[)')
  from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v10';

select results_eq(
  $$select s, antifraude.politica_senal_perfil('75000000-0000-4000-8000-000000000001', s)::text
      from unnest(array['moire_fft', 'ia_generada_prob', 'splicing_prob', 'trufor_prob']) as s
     order by s$$,
  $$values ('ia_generada_prob', 'degradante'), ('moire_fft', 'degradante'),
           ('splicing_prob', 'degradante'), ('trufor_prob', 'degradante')$$,
  'un clon de v10 con otra clave: las cuatro señales shadow son degradantes, como en v10');            -- 3

select is(
  antifraude.politica_senal_perfil('75000000-0000-4000-8000-000000000001', 'phash_dup'),
  antifraude.politica_senal_perfil(
    (select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v10'), 'phash_dup'),
  'phash_dup del clon es la de v10 (veto o peso del perfil)');                                        -- 4

select is(
  antifraude.politica_senal_perfil('75000000-0000-4000-8000-000000000001', 'sha256_dup'),
  (select politica from antifraude.senales_catalogo where clave = 'sha256_dup'),
  'una señal fuera de shadow conserva la del catálogo');                                              -- 5

set local role qtpillo_worker;
select is(
  (select umbrales #>> '{senales,trufor_prob,politica}'
     from antifraude.perfil_por_id('75000000-0000-4000-8000-000000000001')),
  'degradante',
  'perfil_por_id() proyecta la política del pipeline en los umbrales del clon');                      -- 6
reset role;

-- ── 3. ACL ────────────────────────────────────────────────────────────────────
select ok(
  has_function_privilege('qtpillo_worker', 'antifraude.politica_senal_perfil(uuid,text)', 'execute')
  and not has_function_privilege('authenticated', 'antifraude.politica_senal_perfil(uuid,text)', 'execute')
  and not has_function_privilege('anon', 'antifraude.politica_senal_perfil(uuid,text)', 'execute')
  and not has_function_privilege('qtpillo_api', 'antifraude.politica_senal_perfil(uuid,text)', 'execute'),
  'solo qtpillo_worker ejecuta politica_senal_perfil');                                               -- 7

select * from finish();
rollback;
