-- Regresiones de permisos, procedencia y perfiles hist?ricos. Todo revierte.
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
-- Membresia y acceso a pgTAP se revierten con el ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
select * from no_plan();
insert into auth.users(instance_id,id,aud,role,email,created_at,updated_at) values
('00000000-0000-0000-0000-000000000000','17000000-0000-4000-8000-000000000001','authenticated','authenticated','autor@t17.test',now(),now()),
('00000000-0000-0000-0000-000000000000','17000000-0000-4000-8000-000000000002','authenticated','authenticated','val@t17.test',now(),now());
update public.perfiles set rol='validador' where id='17000000-0000-4000-8000-000000000002';
-- Test-only projection of actual persisted measurements into score_card.v3.
create or replace function pg_temp.card_evidencias(p_analisis uuid) returns jsonb
language sql as $card$
 select jsonb_agg(jsonb_build_object(
 'evidencia_id', e.evidencia_id, 'orden', f.orden, 'score', e.score,
 'score_bruto', e.score_bruto, 'decision_umbral', e.decision_umbral,
 'probabilidad_plagio', e.probabilidad_plagio, 'senales_evaluadas', e.senales_evaluadas,
 'confianza_media', e.confianza_media, 'vetos', e.vetos_aplicados, 'omitidas', e.senales_omitidas,
 'senales', (select jsonb_agg(jsonb_build_object(
 'clave', s.clave, 'familia', s.familia, 'estado_evaluacion', s.estado_evaluacion,
 'motivo_omision', s.motivo_omision, 'valor', s.valor, 'valor_bool', s.valor_bool,
 'puntaje', s.puntaje, 'confianza', s.confianza, 'peso_nominal', s.peso_nominal,
 'peso', s.peso, 'contribucion', s.contribucion, 'penalizacion', s.penalizacion,
 'umbral_aplicado', s.umbral_aplicado, 'modelo_id', s.modelo_id,
 'explicacion', s.explicacion, 'evidencia_salida_id', s.evidencia_salida_id) order by s.clave)
 from antifraude.senales_antifraude s where s.analisis_id=p_analisis and s.evidencia_id=e.evidencia_id)
 ) order by f.orden)
 from antifraude.scores_evidencia e join public.evidencias f on f.id=e.evidencia_id
 where e.analisis_id=p_analisis
$card$;

create or replace function pg_temp.corrida_completa(
  p_reporte uuid, p_autor uuid, p_evidencia uuid, p_puntaje numeric, p_real boolean default false)
returns uuid
language plpgsql as $$
declare
  v_ana    uuid;
  v_perfil uuid;
  v_bajo   numeric;
  v_alto   numeric;
  v_banda  public.decision_umbral;
  v_plagio numeric;
  v_sha    text := repeat(replace(p_evidencia::text, '-', ''), 2);
begin
  insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash)
  values (p_reporte, p_autor,
    extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
    (select id from public.avisos_legales where vigente_hasta is null),
    (select sha256 from public.avisos_legales where vigente_hasta is null));
  insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                                 tamano_bytes, sha256_servidor, hash_cliente)
  values (p_evidencia, p_reporte, 'original', 1, 'evidencias-originales',
          p_autor::text || '/' || p_reporte::text || '/' || p_evidencia::text || '.jpg',
          'image/jpeg', 500000, v_sha, v_sha);
  insert into public.analisis (reporte_id, version, origen_dato)
  values (p_reporte, 1, case when p_real then 'real' else 'simulado' end::public.origen_dato)
  returning id into v_ana;
  update public.analisis set estado = 'en_proceso', worker_id = 'w-test' where id = v_ana;
  select a.perfil_ejecucion_id into v_perfil from public.analisis a where a.id = v_ana;
  select (cb.valor ->> 'umbral_bajo')::numeric, (cb.valor ->> 'umbral_alto')::numeric
    into v_bajo, v_alto
    from antifraude.perfiles_ejecucion p
    join public.configuraciones cb on cb.id = p.configuracion_bandas_id
   where p.id = v_perfil;
  insert into antifraude.senales_antifraude
    (analisis_id, evidencia_id, familia, clave, valor, valor_bool, puntaje, confianza,
     peso_nominal, peso, modelo_id, explicacion)
  values
    (v_ana, p_evidencia, 'ia_generada',  'ia_generada_prob',   0.30, null, p_puntaje, 0.90, 0.2200, 0.25,
       (select id from public.modelos_ia where clave = 'detector-ia-siglip-dinov2'), 'ia'),
    (v_ana, p_evidencia, 'recaptura',    'moire_fft',          0.20, null, p_puntaje, 0.90, 0.1800, 0.20,
       (select id from public.modelos_ia where clave = 'recaptura-fft-gb'), 'moire'),
    (v_ana, p_evidencia, 'hash_cliente', 'hash_coincide',      null, true, p_puntaje, 1.00, 0.0600, 0.10, null, 'hash'),
    (v_ana, p_evidencia, 'duplicado',    'embedding_near_dup', 0.50, null, p_puntaje, 0.90, 0.0780, 0.15,
       (select id from public.modelos_ia where clave = 'embedding-dinov2-base'), 'dup'),
    (v_ana, p_evidencia, 'duplicado',    'phash_dup',          20,   null, p_puntaje, 0.90, 0.0520, 0.10,
       (select id from public.modelos_ia where clave = 'hash-phash-imagehash'), 'phash'),
    (v_ana, p_evidencia, 'gps_hora',     'gps_en_ciudad',      null, true, p_puntaje, 1.00, 0.0385, 0.20, null, 'gps');
  v_banda  := antifraude.banda_score(p_puntaje, v_bajo, v_alto);
  v_plagio := round((100 - p_puntaje) / 100, 4);
  insert into antifraude.scores_evidencia
    (analisis_id, evidencia_id, score_bruto, score, decision_umbral, probabilidad_plagio,
     senales_evaluadas, confianza_media)
  values (v_ana, p_evidencia, p_puntaje, p_puntaje, v_banda, v_plagio, 6, 0.930);
  insert into antifraude.scores
    (analisis_id, reporte_id, perfil_ejecucion_id, score_bruto, score, umbral_bajo, umbral_alto,
     decision_umbral, revision_sugerida, evidencia_determinante_id, probabilidad_plagio,
     agregacion, score_card)
  values (v_ana, p_reporte, v_perfil, p_puntaje, p_puntaje, v_bajo, v_alto, v_banda, false,
          p_evidencia, v_plagio,
          jsonb_build_object('metodo', 'minimo_con_consenso', 'promedio', p_puntaje,
                             'divergencia', 0, 'revision_sugerida', false,
                             'evidencia_determinante_id', p_evidencia::text),
          jsonb_build_object('version', 3, 'score', p_puntaje, 'score_bruto', p_puntaje,
                             'decision_umbral', v_banda, 'perfil_id', v_perfil::text,
                             'calibrado', false, 'umbral_bajo', v_bajo, 'umbral_alto', v_alto,
                             'perfil_clave', (select clave from antifraude.perfiles_ejecucion where id=v_perfil),
                             'probabilidad_plagio', v_plagio, 'probabilidad_fraude', null,
                             'revision_sugerida', false, 'evidencia_determinante_id', p_evidencia,
                             'senales_evaluadas', 6, 'senales_catalogo', 17,
                             'evidencias', pg_temp.card_evidencias(v_ana),
                             'agregacion', jsonb_build_object('metodo', 'minimo_con_consenso',
                               'promedio', p_puntaje, 'divergencia', 0, 'revision_sugerida', false,
                               'evidencia_determinante_id', p_evidencia),
                             'vetos', '[]'::jsonb, 'omitidas', '[]'::jsonb));
  update public.analisis set estado = 'completado' where id = v_ana;
  return v_ana;
end $$;
select pg_temp.corrida_completa(('17000000-0000-4000-8000-0000000000a'||n)::uuid,
'17000000-0000-4000-8000-000000000001',('17000000-0000-4000-8000-0000000000e'||n)::uuid,55)
from generate_series(1,2) n;
select ok(not has_column_privilege('qtpillo_worker','public.reportes','autor_id','UPDATE'),'worker no cambia autor');
select ok(not has_column_privilege('qtpillo_worker','public.reportes','estado','UPDATE'),'worker no cambia estado directamente');
select ok(not has_column_privilege('qtpillo_worker','public.analisis','perfil_ejecucion_id','UPDATE'),'worker no reemplaza perfil fijado');
select ok(not has_column_privilege('qtpillo_worker','public.analisis','intento','UPDATE'),'worker no reinicia intentos');
select ok(not has_column_privilege('qtpillo_worker','public.analisis','estado','UPDATE'),'worker opera por funciones');
set local role qtpillo_worker;
select throws_ok($$update public.reportes set recibido_en=now() where id='17000000-0000-4000-8000-0000000000a1'$$,'42501',null,'hechos del reporte protegidos');
select throws_ok($$update public.analisis set intento=0 where reporte_id='17000000-0000-4000-8000-0000000000a1'$$,'42501',null,'hechos de corrida protegidos');
select lives_ok($$select * from antifraude.perfil_por_id((select perfil_ejecucion_id from public.analisis where reporte_id='17000000-0000-4000-8000-0000000000a1'))$$,'worker lee perfil fijado por id');
reset role;
select throws_ok($$update public.reportes set score_vigente_id=(select score_vigente_id from public.reportes where id='17000000-0000-4000-8000-0000000000a2') where id='17000000-0000-4000-8000-0000000000a1'$$,'23503',null,'score vigente pertenece al reporte');
select throws_like($$insert into public.decisiones(reporte_id,validador_id,accion,score_id,codigo_confirmado,motivo)
select '17000000-0000-4000-8000-0000000000a1','17000000-0000-4000-8000-000000000002','aprobar',score_vigente_id,(select codigo from public.infracciones limit 1),'Motivo suficientemente largo' from public.reportes where id='17000000-0000-4000-8000-0000000000a2'$$,'%decision_score_no_vigente%','decision no usa score de otro reporte');
select throws_like($$update antifraude.perfil_modelos set etapa='score' where perfil_id=(select id from antifraude.perfiles_ejecucion where estado='vigente') and etapa='ia_generada'$$,'%perfil_modelos_inmutable%','modelos de perfil publicado no cambian');
update antifraude.perfiles_ejecucion set estado='retirado' where estado='vigente';
select throws_like($$update antifraude.perfiles_ejecucion set aprobado_en=aprobado_en+interval '1 second' where estado='retirado'$$,'%perfil_retirado_inmutable%','retiro no habilita reescritura historica');
set local role qtpillo_worker;
select lives_ok($$select * from antifraude.perfil_por_id((select perfil_ejecucion_id from public.analisis where reporte_id='17000000-0000-4000-8000-0000000000a1'))$$,'perfil retirado sigue resolviendo por id');
reset role;
select ok(not has_column_privilege('authenticated','public.reportes','score_vigente_id','INSERT'),'ciudadano no inyecta score en ingesta');
select ok(not has_column_privilege('authenticated','public.reportes','recibido_en','INSERT'),'ciudadano no fecha hechos de servidor');
select ok(not has_column_privilege('authenticated','public.evidencias','integridad_verificada_en','INSERT'),'ciudadano no se auto-verifica evidencia');
select ok(not has_column_privilege('authenticated','public.analisis','max_intentos','INSERT'),'ciudadano no configura cola');
set local role qtpillo_worker;
select lives_ok(
  $$select * from public.registrar_acceso_evidencia('17000000-0000-4000-8000-0000000000e1','persona@example.test')$$,
  'worker accede al original (lectura interna, sin motivo codificado)');
select ok(
  (select not (payload ? 'motivo_codigo') from public.custodia_eventos
    where reporte_id = '17000000-0000-4000-8000-0000000000a1' and accion = 'evidencia_accedida'
    order by secuencia desc limit 1),
  'texto libre del worker no entra en cadena como motivo_codigo');
select is((select count(*)::int from antifraude.perfil_por_id((select perfil_ejecucion_id from public.analisis where reporte_id='17000000-0000-4000-8000-0000000000a1'))),1,'lookup devuelve una fila del perfil retirado fijado');
reset role;
select throws_ok($$insert into public.vehiculos_reporte(reporte_id,evidencia_id,bbox)
 values('17000000-0000-4000-8000-0000000000a1','17000000-0000-4000-8000-0000000000e2','[0,0,1,1]')$$,
 '23503',null,'vehiculo no referencia imagen de otro reporte');
select throws_ok($$insert into public.clasificaciones(analisis_id,reporte_id,fuente,modelo_id,confianza,razonamiento,esquema_valido,detalle)
 select id,'17000000-0000-4000-8000-0000000000a2','motor_reglas',
 (select id from public.modelos_ia where clave='motor-reglas-pico-placa'),0.5,'Resultado de prueba',true,
 '{"regla_verificada": false, "aplica": false}'::jsonb
 from public.analisis where reporte_id='17000000-0000-4000-8000-0000000000a1'$$,
 '23503',null,'clasificacion no referencia corrida de otro reporte');
select throws_like($$insert into antifraude.senales_antifraude(analisis_id,evidencia_id,familia,clave,valor_bool,puntaje,confianza,peso_nominal,peso,explicacion)
 select id,'17000000-0000-4000-8000-0000000000e2','hash_cliente','hash_coincide',true,55,1,0.1,0.1,'Prueba de referencia'
 from public.analisis where reporte_id='17000000-0000-4000-8000-0000000000a1'$$,
 '%senal_reporte_incoherente%','senal no usa evidencia de otro reporte');
-- Contrasenas de los roles de servicio. Las migraciones no fijan ninguna: la anulan
-- (alter role ... password null), de modo que en una base recien migrada rolpassword es
-- nulo. Un despliegue si provisiona credenciales por fuera de las migraciones, y la
-- garantia que se verifica aqui no depende de eso: exista o no contrasena, el verificador
-- almacenado solo puede ser SCRAM-SHA-256 (nunca texto plano ni md5) y pg_authid no es
-- legible por ningun rol de aplicacion.
select ok((select bool_and(rolpassword is null or starts_with(rolpassword, 'SCRAM-SHA-256$'))
             from pg_authid
            where rolname in ('qtpillo_worker','qtpillo_api','qtpillo_simulador')),
 'roles de servicio: sin contrasena o con verificador SCRAM-SHA-256, nunca texto plano ni md5');
select is((select count(*)::int from pg_authid
            where rolname in ('qtpillo_worker','qtpillo_api','qtpillo_simulador')
              and rolpassword in ('cambiar_en_p5','cambiar_en_despliegue')), 0,
 'ningun rol de servicio conserva en claro el marcador de contrasena de las migraciones');
set local role qtpillo_worker;
select throws_ok($pw$select rolpassword from pg_authid where rolname = 'qtpillo_api'$pw$,
 '42501', null, 'qtpillo_worker no lee pg_authid: el verificador nunca es publico');
reset role;
set local role authenticated;
select throws_ok($pw$select rolpassword from pg_authid where rolname = 'qtpillo_worker'$pw$,
 '42501', null, 'authenticated no lee pg_authid: el verificador nunca es publico');
reset role;
select throws_like($$update public.modelos_ia set version=version||'-alterada' where clave='embedding-dinov2-base'$$,
 '%modelo_publicado_inmutable%','version de modelo publicado permanece reproducible tras retiro');
select throws_like($$update public.modelos_ia set parametros=parametros||'{"cambio":true}' where clave='embedding-dinov2-base'$$,
 '%modelo_publicado_inmutable%','parametros de modelo publicado permanecen inmutables');
select lives_ok($$update public.modelos_ia set activo=false where clave='embedding-dinov2-base'$$,
 'retirar modelo no altera su definicion');
-- La decisión del humano conserva el puntero frente a escrituras posteriores del worker.
insert into public.decisiones(reporte_id,validador_id,accion,score_id,codigo_confirmado,motivo)
select id,'17000000-0000-4000-8000-000000000002','aprobar',score_vigente_id,
 (select codigo from public.infracciones limit 1),'Confirmacion humana de la infraccion'
from public.reportes where id='17000000-0000-4000-8000-0000000000a1';
set local role qtpillo_worker;
select throws_like($$update public.reportes set clasificacion_vigente_id=null
 where id='17000000-0000-4000-8000-0000000000a1'$$,
 '%clasificacion_fuera_de_analisis%','worker no elimina clasificacion humana aprobada');
reset role;
select ok((select r.estado='aprobado' and c.fuente='humano' from public.reportes r
 join public.clasificaciones c on c.id=r.clasificacion_vigente_id
 where r.id='17000000-0000-4000-8000-0000000000a1'),'trigger propietario conserva decision y clasificacion humana');
select * from finish();
rollback;
