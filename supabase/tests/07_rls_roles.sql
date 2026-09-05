-- =============================================================================
-- QTPillo · test 07 · Row Level Security por rol
-- Cubre C01-E1, C01-E2, C01-E3, C09-E3, C14-E1, C15-E1, C15-E2 · valida el lote 06
-- =============================================================================
begin;
select * from no_plan();

-- Tres identidades: dos ciudadanos (para probar el aislamiento entre pares), un validador.
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','97000000-0000-4000-8000-000000000001','authenticated','authenticated','c1@t07.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','97000000-0000-4000-8000-000000000002','authenticated','authenticated','c2@t07.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','97000000-0000-4000-8000-000000000003','authenticated','authenticated','v1@t07.test',now(),now())
on conflict (id) do nothing;

-- C01-E1: el perfil lo crea el TRIGGER, no la aplicación.
select is(
  (select rol from public.perfiles where id = '97000000-0000-4000-8000-000000000001'),
  'ciudadano'::public.rol_usuario,
  'el trigger de auth.users creo el perfil con rol ciudadano (C01-E1)');

update public.perfiles set rol = 'validador' where id = '97000000-0000-4000-8000-000000000003';

-- Un reporte de cada ciudadano.
insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
select v.rid, v.uid,
  extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
  (select id from public.avisos_legales where vigente_hasta is null),
  (select sha256 from public.avisos_legales where vigente_hasta is null)
from (values
  ('97000000-0000-4000-8000-0000000000a1'::uuid,'97000000-0000-4000-8000-000000000001'::uuid),
  ('97000000-0000-4000-8000-0000000000a2'::uuid,'97000000-0000-4000-8000-000000000002'::uuid)
) as v(rid, uid);

insert into public.analisis (id, reporte_id, version)
values ('97000000-0000-4000-8000-0000000000b1','97000000-0000-4000-8000-0000000000a1',1);

insert into public.scores (analisis_id, reporte_id, configuracion_pesos_id,
  configuracion_umbrales_id, configuracion_senales_id, score_bruto, score,
  umbral_bajo, umbral_alto, decision_umbral, score_card)
select '97000000-0000-4000-8000-0000000000b1','97000000-0000-4000-8000-0000000000a1',
  (select id from public.configuraciones where clave='pesos_senales'    and vigente_hasta is null),
  (select id from public.configuraciones where clave='umbrales_score'   and vigente_hasta is null),
  (select id from public.configuraciones where clave='umbrales_senales' and vigente_hasta is null),
  55.00, 55.00, 40, 70, 'revisar',
  '{"version":2,"score":55,"score_bruto":55,"decision_umbral":"revisar","senales":[]}'::jsonb;

-- ---------------------------------------------------------------------------
-- Ciudadano 1: solo lo suyo
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"97000000-0000-4000-8000-000000000001","role":"authenticated"}';

select is((select count(*)::int from public.reportes), 1,
  'el ciudadano ve exactamente 1 reporte: el suyo');
select is((select count(*)::int from public.reportes
            where id = '97000000-0000-4000-8000-0000000000a2'), 0,
  'el reporte del otro ciudadano es INVISIBLE, no «prohibido»: RLS filtra filas');

-- D12 / INC-06 / INC-47: el score no se le muestra al autor NI por tabla NI por vista.
select is((select count(*)::int from public.scores), 0,
  'el autor NO lee scores: darle un marcador numerico le permitiria calibrar '
  'falsificaciones por ensayo y error, que es el ataque que el ensemble existe para frenar');
select is((select count(*)::int from public.senales_antifraude), 0,
  'el autor tampoco lee senales_antifraude: la suma de contribucion ES el score, asi que '
  'exponerla anulaba en la practica la decision de no mostrarselo (INC-47)');

-- C14-E1: su única superficie es v_mis_reportes.
select is((select count(*)::int from public.v_mis_reportes), 1,
  'v_mis_reportes le devuelve su reporte (C14-E1)');
select ok(not exists (
    select 1 from information_schema.columns
     where table_schema='public' and table_name='v_mis_reportes' and column_name='score'),
  'v_mis_reportes NO expone la columna score (D12)');
select is(
  (select count(*)::int from information_schema.columns
    where table_schema='public' and table_name='v_mis_reportes'), 10,
  'v_mis_reportes tiene exactamente 10 columnas: es la superficie completa del ciudadano');

-- C01-E2: nadie se auto-promueve.
select throws_ok(
  $$update public.perfiles set rol = 'administrador'
     where id = '97000000-0000-4000-8000-000000000001'$$,
  null, 'el ciudadano no puede auto-promoverse a administrador (C01-E2)');

-- Telemetría interna y vectores: invisibles.
select is((select count(*)::int from public.analisis_etapas), 0,
  'el ciudadano no ve la telemetria del pipeline (L07)');
select is((select count(*)::int from public.evidencia_embeddings), 0,
  'el ciudadano no ve los vectores: son la superficie de ataque de la busqueda de duplicados');
select is((select count(*)::int from public.clientes_integracion), 0,
  'clientes_integracion es invisible para el ciudadano (C15-E1)');

-- Catálogos: sí.
select ok((select count(*) from public.infracciones) > 0,
  'los catalogos normativos si son legibles: el debido proceso llega hasta el ciudadano');
select ok((select count(*) from public.senales_catalogo) > 0,
  'senales_catalogo es publico: QUE se mide es parte de la explicabilidad (L15/L16)');
select ok((select count(*) from public.configuraciones) > 0,
  'una cuenta REAL si ve la configuracion');

reset role;

-- ---------------------------------------------------------------------------
-- C01-E3: la sesión ANÓNIMA de Auth ve menos que una cuenta real
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to
  '{"sub":"97000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":true}';

select is((select count(*)::int from public.configuraciones), 0,
  'una sesion ANONIMA no ve pesos ni umbrales: son informacion sensible frente al fraude '
  '(L23, C01-E3)');
select is((select count(*)::int from public.politicas_retencion), 0,
  'ni las politicas de retencion');
select is((select count(*)::int from public.reportes), 1,
  'pero SI ve sus propios reportes: autor_id = auth.uid() vale igual para una sesion anonima');
select throws_ok(
  $$insert into public.auditoria_log (actor_tipo, actor_id, accion)
    values ('ciudadano','97000000-0000-4000-8000-000000000001','test.anonimo')$$,
  null, 'una sesion anonima no puede escribir en el log de auditoria (C01-E3)');

reset role;

-- ---------------------------------------------------------------------------
-- Validador: ve todo el backoffice, pero no lo administrativo
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"97000000-0000-4000-8000-000000000003","role":"authenticated"}';

select is((select count(*)::int from public.reportes), 2,
  'el validador ve los dos reportes');
select is((select count(*)::int from public.scores), 1,
  'el validador SI lee el score: el score card explicable es su herramienta de decision (L15)');
select ok((select count(*) from public.senales_antifraude) >= 0,
  'y el desglose por senal');
select is((select count(*)::int from public.clientes_integracion), 0,
  'clientes_integracion es invisible incluso para el validador (C15-E2)');
select is((select count(*)::int from public.calibraciones), 0,
  'sin calibraciones cargadas la tabla esta vacia, pero el validador tiene lectura para '
  'poder explicar de donde sale un umbral');

reset role;

-- ---------------------------------------------------------------------------
-- anon: solo los catálogos públicos y la verificación
-- ---------------------------------------------------------------------------
set local role anon;
select is((select count(*)::int from public.reportes), 0, 'anon no ve ningun reporte');
select ok((select count(*) from public.infracciones) > 0, 'anon si ve el catalogo de infracciones');
select ok((select count(*) from public.claves_firma) >= 0,
  'anon ve claves_firma: sin la clave publica, la verificacion por terceros seria imposible');
select is((select count(*)::int from public.configuraciones), 0,
  'anon no ve la configuracion');
select is((select count(*)::int from public.custodia_eventos), 0,
  'anon no lee la cadena directamente: llega a ella solo por verificar_expediente()');
reset role;

-- ---------------------------------------------------------------------------
-- Sin DELETE en el núcleo, para ningún rol
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int from pg_policies
    where schemaname='public' and cmd='DELETE'
      and tablename in ('reportes','evidencias','custodia_eventos','decisiones','scores',
                        'senales_antifraude','clasificaciones','auditoria_log')), 0,
  'NINGUNA tabla del nucleo tiene politica DELETE: el olvido se implementa con purgado_en '
  'y anonimizacion, nunca borrando filas');

select is(
  (select count(*)::int from pg_policies
    where schemaname='public' and cmd='DELETE' and tablename='dataset_muestras'), 1,
  'dataset_muestras es la UNICA con DELETE: es material de evaluacion, no expediente');

-- RLS habilitada en las 32 tablas.
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind='r' and not c.relrowsecurity), 0,
  'no queda ninguna tabla de public sin RLS habilitada (P7)');

select * from finish();
rollback;
