-- =============================================================================
-- QTPillo · test 53 · gobierno atomicO y auditable del corpus CNT (lote 75)
-- Cubre CA-neurocnt-corpus-mecanismo · garantia: retiro sin borrado, procedencia de
-- la verificacion (actor + instante + huella SHA-256 calculada por la base), auditoria
-- universal de cada cambio efectivo, una unica via humana atOmica
-- (publicar_corpus_cnt), negacion directa por privilegio 42501 y reaplicacion de
-- cargas inocua.
-- =============================================================================
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
select * from no_plan();

-- como() ejecuta con un rol y un sub de JWT (null = sin claims) y devuelve el resultado
-- como texto o 'ERROR <sqlstate>: <mensaje>'. Un fallo no aborta la transaccion.
create function pg_temp.como(p_rol text, p_sub text, p_sql text) returns text
language plpgsql as $f$
declare v text;
begin
  if to_regrole(p_rol) is null then
    return 'ERROR rol_inexistente: ' || p_rol;
  end if;
  begin
    perform set_config('request.jwt.claims',
      case when p_sub is null then '' else json_build_object('sub', p_sub, 'role', 'authenticated')::text end, true);
    execute format('set local role %I', p_rol);
    if p_sql ~* '^\s*(insert|update|delete)\M' and p_sql !~* '\mreturning\M' then
      execute p_sql;
    else
      execute p_sql into v;
    end if;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return v;
  exception when others then
    return 'ERROR ' || sqlstate || ': ' || sqlerrm;
  end;
end $f$;
create function pg_temp.denegado(p_tabla text) returns text
language sql immutable as $f$
  select '^ERROR 42501: (permission denied for table|permiso denegado a la tabla) ' || p_tabla || '\M'
$f$;

-- ── Identidades ─────────────────────────────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','51000000-0000-4000-8000-000000000001','authenticated','authenticated','admin@t51.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','51000000-0000-4000-8000-000000000002','authenticated','authenticated','val@t51.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','51000000-0000-4000-8000-000000000003','authenticated','authenticated','ciu@t51.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'administrador' where id = '51000000-0000-4000-8000-000000000001';
update public.perfiles set rol = 'validador'     where id = '51000000-0000-4000-8000-000000000002';

-- =============================================================================
-- 1. Estructura: columnas de gobierno y default de vigencia
-- =============================================================================
select has_column('public','infracciones','verificado_por','infracciones.verificado_por');
select has_column('public','infracciones','verificado_en','infracciones.verificado_en');
select has_column('public','infracciones','verificacion_huella','infracciones.verificacion_huella');
select has_column('public','infraccion_literales','vigente','infraccion_literales.vigente');
select has_column('public','infraccion_literales','verificado_por','infraccion_literales.verificado_por');
select has_column('public','infraccion_literales','verificado_en','infraccion_literales.verificado_en');
select has_column('public','infraccion_literales','verificacion_huella','infraccion_literales.verificacion_huella');
select col_default_is('public','infraccion_literales','vigente','true','un literal nace vigente');
select has_column('public','infracciones','aplica','infracciones.aplica');
select has_column('public','infraccion_literales','aplica','infraccion_literales.aplica');
select col_default_is('public','infracciones','aplica','true','una infraccion nace aplicable');
select col_default_is('public','infraccion_literales','aplica','true','un literal nace aplicable');
select has_function('public','corpus_cnt_huella', array['text','text'], 'huella exacta calculada por la base');
select has_function('public','publicar_corpus_cnt', array['jsonb'], 'via humana unica de publicacion');

-- =============================================================================
-- 2. Normalizacion de la marca legacy anonima (actor sistema)
-- =============================================================================
-- Verificada = con procedencia completa (actor, instante y huella), el mismo criterio con
-- que el lote 75 anula la marca anonima. El test no presume cuantas filas estan
-- verificadas: la administracion firma el corpus con publicar_corpus_cnt() en cualquier base.
select is((select count(*)::int from public.infracciones
            where verificado
              and (verificado_por is null or verificado_en is null or verificacion_huella is null)), 0,
  'ninguna infraccion hereda una verificacion anonima');
select is((select count(*)::int from public.infraccion_literales
            where verificado
              and (verificado_por is null or verificado_en is null or verificacion_huella is null)), 0,
  'ninguna literal hereda una verificacion anonima');
select is((select count(*)::int from public.infraccion_literales
            where not verificado
              and (verificacion_huella is not null or verificado_por is not null or verificado_en is not null)), 0,
  'ninguna fila legacy conserva huella');
select is((select count(*)::int from public.infracciones
            where not verificado
              and (verificacion_huella is not null or verificado_por is not null or verificado_en is not null)), 0,
  'ninguna infraccion sin verificar conserva procedencia');
select is((select count(*)::int from (
             select verificacion_huella, descripcion, fuente_normativa from public.infracciones where verificado
             union all
             select verificacion_huella, descripcion, fuente_normativa from public.infraccion_literales where verificado) v
            where v.verificacion_huella is distinct from public.corpus_cnt_huella(v.descripcion, v.fuente_normativa)), 0,
  'toda verificacion firma el texto vigente: su huella es la de descripcion + fuente actuales');
select ok(exists (select 1 from public.auditoria_log
                   where accion = 'corpus_cnt.literal_actualizado'
                     and actor_tipo = 'sistema'
                     and detalle -> 'clave' ->> 'literal' = 'e'),
  'la normalizacion de C.24/e quedo auditada como sistema');

-- =============================================================================
-- 3. Huella: SHA-256 exacta sobre descripcion + cita
-- =============================================================================
select is(public.corpus_cnt_huella('hola', 'fuente'),
  encode(extensions.digest(jsonb_build_object('descripcion','hola','fuente_normativa','fuente')::text,'sha256'),'hex'),
  'la huella es SHA-256 de la representacion canonica de descripcion+fuente');
select ok(public.corpus_cnt_huella('a','b') ~ '^[0-9a-f]{64}$', 'la huella es hex minuscula de 64 caracteres');

-- =============================================================================
-- 4. Invariantes de procedencia (contexto humano, sin RPC)
-- =============================================================================
insert into public.infraccion_literales (codigo_infraccion, literal, descripcion, fuente_normativa)
values ('C.03','a','literal de prueba 51','fuente 51');
select set_config('qtpillo.corpus_publicacion_id', gen_random_uuid()::text, true);
select set_config('qtpillo.corpus_publicacion_en', clock_timestamp()::text, true);
select throws_ok($$update public.infraccion_literales set verificado = true
                    where codigo_infraccion='C.03' and literal='a'$$,
  '23514', null, 'no existe verificacion sin actor, instante y huella');
select throws_ok($$update public.infraccion_literales
                    set verificado=true, verificado_por='51000000-0000-4000-8000-000000000001',
                        verificado_en=clock_timestamp(), verificacion_huella=repeat('0',64)
                  where codigo_infraccion='C.03' and literal='a'$$,
  '23514', null, 'la huella debe coincidir con el texto y la cita vigentes');
select lives_ok($$update public.infraccion_literales
                    set verificado=true, verificado_por='51000000-0000-4000-8000-000000000001',
                        verificado_en=clock_timestamp(),
                        verificacion_huella=public.corpus_cnt_huella(descripcion,fuente_normativa)
                  where codigo_infraccion='C.03' and literal='a'$$,
  'una verificacion coherente con procedencia completa se acepta en contexto humano');
select set_config('qtpillo.corpus_publicacion_id', '', true);
select set_config('qtpillo.corpus_publicacion_en', '', true);

-- =============================================================================
-- 5. Inmutabilidad, no borrado y reaplicacion inocua
-- =============================================================================
select throws_like($$update public.infracciones set codigo='C.99' where codigo='C.03'$$,
  '%corpus_cnt_clave_inmutable%','la clave natural de una infraccion no cambia');
select throws_like($$update public.infraccion_literales set literal='b' where codigo_infraccion='C.03' and literal='a'$$,
  '%corpus_cnt_clave_inmutable%','la clave natural de un literal no cambia');
select throws_like($$update public.infracciones set creado_en = now() where codigo='C.03'$$,
  '%corpus_cnt_clave_inmutable%','creado_en no cambia');
select throws_ok($$delete from public.infracciones where codigo='C.02'$$,
  '55000',null,'DELETE siempre falla con 55000, tambien como owner');
select throws_ok($$delete from public.infraccion_literales where codigo_infraccion='C.02' and literal='a'$$,
  '55000',null,'DELETE de un literal siempre falla');

-- Reaplicar el seed del lote 20 sobre filas gobernadas no revierte gobierno.
select set_config('qtpillo.t51_antes', (select count(*)::text from public.auditoria_log where accion like 'corpus_cnt%'), true);
insert into public.infraccion_literales (codigo_infraccion,literal,descripcion,fuente_normativa,verificado)
values ('C.03','a','texto adversario','cita adversaria',true)
on conflict (codigo_infraccion,literal) do update
  set descripcion=excluded.descripcion, fuente_normativa=excluded.fuente_normativa, verificado=excluded.verificado;
select is((select descripcion||'/'||fuente_normativa||'/'||verificado::text from public.infraccion_literales
            where codigo_infraccion='C.03' and literal='a'),
  'literal de prueba 51/fuente 51/true',
  'una carga no reescribe una fila verificada ni baja su verificacion');
select is((select count(*)::int from public.auditoria_log where accion like 'corpus_cnt%'),
  current_setting('qtpillo.t51_antes')::int, 'ni genera auditoria de un cambio que no ocurrio');

-- Retirar un literal humano y reaplicar la carga no lo reactiva.
select set_config('request.jwt.claims','{"sub":"51000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select public.publicar_corpus_cnt(jsonb_build_array(
  jsonb_build_object('op','actualizar','objeto','literal','codigo_infraccion','C.03','literal','a',
    'esperado',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado,'aplica',aplica) from public.infraccion_literales where codigo_infraccion='C.03' and literal='a'),
    'nuevo',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',false,'verificado',true,'aplica',aplica) from public.infraccion_literales where codigo_infraccion='C.03' and literal='a'))));
select set_config('request.jwt.claims','',true);
insert into public.infraccion_literales (codigo_infraccion,literal,descripcion,fuente_normativa,verificado)
values ('C.03','a','texto readverso','cita readversa',true)
on conflict (codigo_infraccion,literal) do update
  set descripcion=excluded.descripcion, fuente_normativa=excluded.fuente_normativa, verificado=excluded.verificado;
select is((select vigente::text from public.infraccion_literales where codigo_infraccion='C.03' and literal='a'), 'false',
  'una carga no reactiva un retiro humano');

-- =============================================================================
-- 6. Superficie cerrada: 42501 directo y solo lectura
-- =============================================================================
select matches(pg_temp.como('authenticated','51000000-0000-4000-8000-000000000001',
  $$insert into public.infracciones (codigo, descripcion, categoria, cuantia_smldv, articulo_cnt, fuente_normativa)
    values ('F.01','directa','F',1,'x','y')$$),
  pg_temp.denegado('infracciones'), 'authenticated: INSERT directo denegado por privilegio');
select matches(pg_temp.como('authenticated','51000000-0000-4000-8000-000000000001',
  $$update public.infracciones set vigente=false where codigo='C.02'$$),
  pg_temp.denegado('infracciones'), 'authenticated: UPDATE directo denegado por privilegio');
select matches(pg_temp.como('authenticated','51000000-0000-4000-8000-000000000001',
  $$delete from public.infracciones where codigo='C.02'$$),
  pg_temp.denegado('infracciones'), 'authenticated: DELETE directo denegado por privilegio');
select matches(pg_temp.como('authenticated','51000000-0000-4000-8000-000000000001',
  $$update public.infraccion_literales set vigente=false where codigo_infraccion='C.02' and literal='a'$$),
  pg_temp.denegado('infraccion_literales'), 'authenticated: UPDATE directo de literales denegado');
select matches(pg_temp.como('anon', null, $$update public.infraccion_literales set vigente=false$$),
  pg_temp.denegado('infraccion_literales'), 'anon: sin escritura sobre el corpus');
select policies_are('public','infracciones', array['infracciones_select_publico','infracciones_select_simulador'], 'infracciones: solo lectura publica y del simulador');
select policies_are('public','infraccion_literales', array['infraccion_literales_select_publico','infraccion_literales_select_simulador'], 'literales: solo lectura publica y del simulador');
select is((select count(*)::int from pg_policies
            where (schemaname,tablename) in (('public','infracciones'),('public','infraccion_literales'))
              and cmd <> 'SELECT'), 0, 'sin politicas de escritura en el corpus');
select is((select string_agg(t.tabla||':'||r.rol||':'||p.priv, ',' order by t.tabla,r.rol,p.priv)
             from unnest(array['public.infracciones','public.infraccion_literales']) t(tabla)
            cross join unnest(array['anon','authenticated','service_role','qtpillo_worker','qtpillo_api','qtpillo_simulador']) r(rol)
            cross join unnest(array['INSERT','UPDATE','DELETE']) p(priv)
            where to_regrole(r.rol) is not null and has_table_privilege(r.rol,t.tabla,p.priv)), null,
  'ningun rol de cliente o conexion escribe el corpus');
select ok(has_table_privilege('anon','public.infracciones','SELECT')
      and has_table_privilege('authenticated','public.infraccion_literales','SELECT'),
  'la lectura publica del corpus se mantiene');

-- =============================================================================
-- 7. Publicacion atomica por la via humana
-- =============================================================================
select matches(pg_temp.como('authenticated','51000000-0000-4000-8000-000000000002',
  $$select public.publicar_corpus_cnt('[]'::jsonb)::text$$),
  '^ERROR 42501: publicar_corpus_cnt_no_autorizado', 'un validador no publica el corpus');
select matches(pg_temp.como('authenticated','51000000-0000-4000-8000-000000000003',
  $$select public.publicar_corpus_cnt('[{"op":"insertar","objeto":"infraccion","codigo":"F.02","descripcion":"x","categoria":"F","cuantia_smldv":1,"articulo_cnt":"x","inmoviliza":false,"fuente_normativa":"y"}]'::jsonb)::text$$),
  '^ERROR 42501: publicar_corpus_cnt_no_autorizado', 'un ciudadano no publica el corpus');

select set_config('request.jwt.claims','{"sub":"51000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"s51"}',true);
create temporary table t51_pub1 as select public.publicar_corpus_cnt($j$[
  {"op":"insertar","objeto":"infraccion","codigo":"C.30","descripcion":"Infraccion 51","categoria":"C","cuantia_smldv":15,"articulo_cnt":"art 51","inmoviliza":false,"fuente_normativa":"fuente 51"},
  {"op":"insertar","objeto":"literal","codigo_infraccion":"C.30","literal":"a","descripcion":"Literal 51","fuente_normativa":"fuente 51","vigente":true,"verificado":true}
]$j$::jsonb) as pub;
select matches((select pub::text from t51_pub1), '^[0-9a-f]{8}-', 'la publicacion devuelve un UUID de referencia');
select is((select count(*)::int from public.infracciones where codigo='C.30'), 1, 'la infraccion insertada existe');
select is((select verificado::text||'/'||(verificado_por is not null)::text||'/'||(verificacion_huella is not null)::text
            from public.infraccion_literales where codigo_infraccion='C.30' and literal='a'),
  'true/true/true', 'el literal insertado nace verificado con procedencia completa');
select is((select verificacion_huella = public.corpus_cnt_huella(descripcion,fuente_normativa)
            from public.infraccion_literales where codigo_infraccion='C.30' and literal='a'), true,
  'su huella corresponde al texto y la cita');
select is((select count(distinct detalle->>'publicacion_id')::int from public.auditoria_log
            where detalle->>'publicacion_id' = (select pub::text from t51_pub1)), 1,
  'las auditorias del acto comparten publicacion_id');
select is((select count(distinct ocurrido_en)::int from public.auditoria_log
            where detalle->>'publicacion_id' = (select pub::text from t51_pub1)), 1,
  'y comparten un unico ocurrido_en');
select is((select string_agg(distinct actor_tipo::text, ',') from public.auditoria_log
            where detalle->>'publicacion_id' = (select pub::text from t51_pub1)), 'administrador',
  'y el actor humano');
select is((select string_agg(distinct detalle->>'sesion_id', ',') from public.auditoria_log
            where detalle->>'publicacion_id' = (select pub::text from t51_pub1)), 's51',
  'y conservan la sesion del JWT');

-- Cambiar texto y reverificar; desverificar; retirar y reactivar.
select public.publicar_corpus_cnt(jsonb_build_array(
  jsonb_build_object('op','actualizar','objeto','infraccion','codigo','C.30',
    'esperado',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado,'aplica',aplica) from public.infracciones where codigo='C.30'),
    'nuevo',jsonb_build_object('descripcion','Infraccion 51 corregida','fuente_normativa','fuente 51','vigente',true,'verificado',true,'aplica',true)),
  jsonb_build_object('op','actualizar','objeto','literal','codigo_infraccion','C.30','literal','a',
    'esperado',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado,'aplica',aplica) from public.infraccion_literales where codigo_infraccion='C.30' and literal='a'),
    'nuevo',jsonb_build_object('descripcion','Literal 51','fuente_normativa','fuente 51','vigente',false,'verificado',false,'aplica',true))));
select is((select verificado::text||'/'||(verificacion_huella = public.corpus_cnt_huella(descripcion,fuente_normativa))::text
            from public.infracciones where codigo='C.30'), 'true/true',
  'editar texto en el mismo acto re-verifica con la huella nueva');
select is((select verificado::text||'/'||(verificado_por is null)::text from public.infraccion_literales
            where codigo_infraccion='C.30' and literal='a'), 'false/true',
  'desverificar limpia actor, instante y huella');

-- La aplicabilidad es una dimension independiente: un lote que SOLO la cambia publica
-- por la misma via gobernada y no toca vigencia ni verificacion.
select public.publicar_corpus_cnt(jsonb_build_array(
  jsonb_build_object('op','actualizar','objeto','infraccion','codigo','C.30',
    'esperado',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado,'aplica',aplica) from public.infracciones where codigo='C.30'),
    'nuevo',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado,'aplica',false) from public.infracciones where codigo='C.30'))));
select is((select aplica::text from public.infracciones where codigo='C.30'), 'false',
  'un lote que solo cambia aplica se publica');
select is((select vigente::text||'/'||verificado::text from public.infracciones where codigo='C.30'), 'true/true',
  'cambiar aplica no altera vigencia ni verificacion');
select public.publicar_corpus_cnt(jsonb_build_array(
  jsonb_build_object('op','actualizar','objeto','infraccion','codigo','C.30',
    'esperado',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado,'aplica',aplica) from public.infracciones where codigo='C.30'),
    'nuevo',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado,'aplica',true) from public.infracciones where codigo='C.30'))));

-- No-op y estado obsoleto rechazan el lote completo.
select throws_like($$select public.publicar_corpus_cnt(jsonb_build_array(
  jsonb_build_object('op','actualizar','objeto','infraccion','codigo','C.30',
    'esperado',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado,'aplica',aplica) from public.infracciones where codigo='C.30'),
    'nuevo',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado,'aplica',aplica) from public.infracciones where codigo='C.30'))))$$,
  '%corpus_cnt_sin_cambios%','un no-op rechaza el lote');
select throws_ok($$select public.publicar_corpus_cnt(jsonb_build_array(
  jsonb_build_object('op','actualizar','objeto','infraccion','codigo','C.30',
    'esperado',jsonb_build_object('descripcion','estado viejo','fuente_normativa','fuente 51','vigente',true,'verificado',true,'aplica',true),
    'nuevo',jsonb_build_object('descripcion','otra','fuente_normativa','fuente 51','vigente',true,'verificado',true,'aplica',true))))$$,
  '40001',null,'un esperado obsoleto falla 40001 sin sobrescribir');
select is((select descripcion from public.infracciones where codigo='C.30'), 'Infraccion 51 corregida',
  'el conflicto no altera el estado');
select set_config('request.jwt.claims','',true);

-- Lote invalido sin parciales ni auditoria de un acto rechazado.
select set_config('qtpillo.t51_cuenta', (select count(*)::text from public.infracciones), true);
select set_config('qtpillo.t51_aud', (select count(*)::text from public.auditoria_log where accion like 'corpus_cnt%'), true);
select set_config('request.jwt.claims','{"sub":"51000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select throws_ok($$select public.publicar_corpus_cnt($j$[
  {"op":"insertar","objeto":"infraccion","codigo":"C.31","descripcion":"parcial","categoria":"C","cuantia_smldv":15,"articulo_cnt":"x","inmoviliza":false,"fuente_normativa":"y"},
  {"op":"actualizar","objeto":"infraccion","codigo":"Z.99","esperado":{"descripcion":"x","fuente_normativa":"y","vigente":true,"verificado":false,"aplica":true},"nuevo":{"descripcion":"x","fuente_normativa":"y","vigente":false,"verificado":false,"aplica":true}}
]$j$::jsonb)$$,
  'P0002',null,'un objetivo inexistente rechaza el lote');
select set_config('request.jwt.claims','',true);
select is((select count(*)::int from public.infracciones), current_setting('qtpillo.t51_cuenta')::int,
  'el lote invalido no deja filas parciales');
select is((select count(*)::int from public.auditoria_log where accion like 'corpus_cnt%'),
  current_setting('qtpillo.t51_aud')::int, 'ni auditorias de un acto rechazado');

-- Claves desconocidas y objetivo duplicado rechazan antes de tocar la base.
select set_config('request.jwt.claims','{"sub":"51000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select throws_ok($$select public.publicar_corpus_cnt('[{"op":"insertar","objeto":"infraccion","codigo":"C.32","descripcion":"x","categoria":"C","cuantia_smldv":15,"articulo_cnt":"x","inmoviliza":false,"fuente_normativa":"y","extra":1}]'::jsonb)$$,
  '22023',null,'una clave JSON extra rechaza el lote');
-- El bloque esperado/nuevo es un contrato exacto de cinco claves.
select throws_like($$select public.publicar_corpus_cnt(jsonb_build_array(
  jsonb_build_object('op','actualizar','objeto','infraccion','codigo','C.30',
    'esperado',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado,'aplica',aplica) from public.infracciones where codigo='C.30'),
    'nuevo',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado,'aplica',aplica,'extra',1) from public.infracciones where codigo='C.30'))))$$,
  '%corpus_cnt_clave_desconocida%','una clave extra en el bloque nuevo se rechaza');
select throws_like($$select public.publicar_corpus_cnt(jsonb_build_array(
  jsonb_build_object('op','actualizar','objeto','infraccion','codigo','C.30',
    'esperado',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado) from public.infracciones where codigo='C.30'),
    'nuevo',(select jsonb_build_object('descripcion',descripcion,'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado) from public.infracciones where codigo='C.30'))))$$,
  '%corpus_cnt_cambios_invalidos%','un bloque sin aplica se rechaza');
select throws_ok($$select public.publicar_corpus_cnt('[{"op":"actualizar","objeto":"infraccion","codigo":"C.30","esperado":{"descripcion":"a","fuente_normativa":"b","vigente":true,"verificado":false,"aplica":true},"nuevo":{"descripcion":"a","fuente_normativa":"b","vigente":true,"verificado":false,"aplica":true}},{"op":"actualizar","objeto":"infraccion","codigo":"C.30","esperado":{"descripcion":"a","fuente_normativa":"b","vigente":true,"verificado":false,"aplica":true},"nuevo":{"descripcion":"a","fuente_normativa":"b","vigente":true,"verificado":false,"aplica":true}}]'::jsonb)$$,
  '22023',null,'un objetivo duplicado rechaza el lote');
select set_config('request.jwt.claims','',true);

select * from finish();
rollback;
