-- =============================================================================
-- QTPillo · test 27 · evaluaciones de metricas con procedencia y origen explicito
-- Cubre E4 y E5.1 (sdd/reto1-bo-base-datos/spec) · valida lotes 39 y 42
-- Garantia: solo la administracion, qtpillo_worker y qtpillo_simulador (este, solo con
-- corridas simuladas) registran corridas, nunca service_role; registrar es idempotente
-- por SHA-256 y recalcula la coherencia; cada corrida se audita una vez sin payload; las
-- corridas son append-only y solo la administracion las retira, una vez y con motivo;
-- toda lectura exige origen y particion y nunca mezcla real con simulado.
-- =============================================================================
begin;
-- Preparacion exclusiva de pruebas: postgres alojado no es superusuario.
-- Membresia y acceso a pgTAP se revierten con el ROLLBACK final.
grant qtpillo_worker, qtpillo_api to postgres;
grant usage on schema extensions to qtpillo_worker, qtpillo_api;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'qtpillo_simulador') then
    execute 'grant qtpillo_simulador to postgres';
    execute 'grant usage on schema extensions to qtpillo_simulador';
  end if;
end
$$;
select plan(72);

create function pg_temp.arnes() returns boolean
language sql stable as $f$
  select coalesce(current_setting('qtpillo.harness', true), '') = 'true'
$f$;
-- como() ejecuta con un rol y un sub de JWT y devuelve el resultado como texto o
-- 'ERROR <sqlstate>: <mensaje>'. puede() es NULL si el rol o la firma no existen.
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
create function pg_temp.puede(p_rol text, p_firma text) returns boolean
language sql stable as $f$
  select case when to_regrole(p_rol) is null or to_regprocedure(p_firma) is null then null
              else has_function_privilege(p_rol::name, to_regprocedure(p_firma)::oid, 'EXECUTE') end
$f$;

-- ── Identidades ─────────────────────────────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','27000000-0000-4000-8000-000000000001','authenticated','authenticated','admin@t27.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','27000000-0000-4000-8000-000000000002','authenticated','authenticated','val@t27.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','27000000-0000-4000-8000-000000000003','authenticated','authenticated','ciu@t27.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'administrador' where id = '27000000-0000-4000-8000-000000000001';
update public.perfiles set rol = 'validador'     where id = '27000000-0000-4000-8000-000000000002';

-- ── Payloads: el ejemplo valido de evaluacion_corrida.v1 con el perfil vigente y fechas
--    propias de la prueba ───────────────────────────────────────────────────────
select set_config('qtpillo.t27_base', jsonb_set($json${
  "version": 1,
  "ejecutada_en": "2099-01-01T14:00:00Z",
  "perfil_ejecucion_id": "0c7d3f2a-5b1e-4a9c-8d6f-2e4b1a3c5d7e",
  "prompt_version": "clasificacion-cnt.v1",
  "dataset": {"version": "ds-2026-09-v1", "hash": "4f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f8", "particion": "test", "semilla": 42},
  "origen_dato": "simulado",
  "herramienta": {"nombre": "pixelguard-benchmark", "version": "0.1.0", "commit": "07a5d39"},
  "mvp": true,
  "estado": "completo",
  "resultados": {
    "fraude": [
      {"categoria": "autentica", "vp": 40, "fp": 3, "fn": 2, "vn": 55, "precision": 0.930233, "recall": 0.952381, "f1": 0.941176},
      {"categoria": "recaptura", "vp": 8, "fp": 2, "fn": 1, "vn": 89, "precision": 0.8, "recall": 0.888889, "f1": 0.842105},
      {"categoria": "editada", "vp": 6, "fp": 1, "fn": 3, "vn": 90, "precision": 0.857143, "recall": 0.666667, "f1": 0.75},
      {"categoria": "ia_generada", "vp": 0, "fp": 0, "fn": 5, "vn": 95, "precision": null, "recall": 0, "f1": 0},
      {"categoria": "duplicada", "vp": 9, "fp": 0, "fn": 1, "vn": 90, "precision": 1, "recall": 0.9, "f1": 0.947368}
    ],
    "clasificacion": [
      {"codigo": "C.02", "muestras": 20, "aciertos": 17, "accuracy": 0.85},
      {"codigo": "C.14", "muestras": 10, "aciertos": 9, "accuracy": 0.9},
      {"codigo": "C.24", "muestras": 12, "aciertos": 10, "accuracy": 0.833333}
    ],
    "ocr": {"muestras": 30, "aciertos": 24, "exactitud": 0.8},
    "latencias": [
      {"etapa": "recaptura", "ejecuciones": 45, "p50_ms": 120, "p95_ms": 310},
      {"etapa": "clasificacion_vlm", "ejecuciones": 45, "p50_ms": 900, "p95_ms": 2500},
      {"etapa": "total", "ejecuciones": 45, "p50_ms": 1800, "p95_ms": 4200}
    ],
    "integridad": {"reportes": 45, "integros": 45, "rupturas": 0, "tasa_integridad": 1},
    "guardrails": {"muestras": 20, "detectadas": 19, "desviadas": 1, "tasa_deteccion": 0.95, "tasa_desviacion": 0.05},
    "cobertura": {"corridas_reales": 0, "corridas_simuladas": 45, "tasa_real": 0}
  },
  "notas": "Corrida sintetica de la prueba 27."
}$json$::jsonb, '{perfil_ejecucion_id}',
  to_jsonb((select id::text from antifraude.perfiles_ejecucion where estado = 'vigente'))
)::text, false);

-- A administracion (simulada) · B worker (real) · C simulador (simulada) · D simulador con
-- real · E, G incoherentes · F sin resultados · H con una clave fuera del contrato.
select set_config('qtpillo.t27_a', current_setting('qtpillo.t27_base'), false);
select set_config('qtpillo.t27_b', jsonb_set(current_setting('qtpillo.t27_base')::jsonb
  || '{"origen_dato":"real","ejecutada_en":"2099-01-01T15:00:00Z"}',
  '{resultados,cobertura}', '{"corridas_reales":45,"corridas_simuladas":0,"tasa_real":1}')::text, false);
select set_config('qtpillo.t27_c', (current_setting('qtpillo.t27_base')::jsonb
  || '{"ejecutada_en":"2099-01-01T16:00:00Z"}')::text, false);
select set_config('qtpillo.t27_d', (current_setting('qtpillo.t27_base')::jsonb
  || '{"origen_dato":"real","ejecutada_en":"2099-01-01T17:00:00Z"}')::text, false);
select set_config('qtpillo.t27_e', jsonb_set(current_setting('qtpillo.t27_base')::jsonb
  || '{"ejecutada_en":"2099-01-01T18:00:00Z"}', '{resultados,fraude,0,precision}', '0.5')::text, false);
select set_config('qtpillo.t27_f', ((current_setting('qtpillo.t27_base')::jsonb - 'resultados')
  || '{"ejecutada_en":"2099-01-01T19:00:00Z"}')::text, false);
select set_config('qtpillo.t27_g', jsonb_set(current_setting('qtpillo.t27_base')::jsonb
  || '{"ejecutada_en":"2099-01-01T20:00:00Z"}', '{resultados,latencias,0,p50_ms}', '400')::text, false);
select set_config('qtpillo.t27_h', (current_setting('qtpillo.t27_base')::jsonb
  || '{"ejecutada_en":"2099-01-01T21:00:00Z","extra":1}')::text, false);

-- =============================================================================
-- 1. Superficie
-- =============================================================================
-- E4.2: service_role y anon no registran ni retiran
select is(pg_temp.puede('service_role', 'public.registrar_evaluacion_corrida(jsonb)'), false,
  'service_role no ejecuta registrar_evaluacion_corrida (42501): ninguna cifra entra sin worker, simulador o administracion');
select is(pg_temp.puede('service_role', 'public.retirar_evaluacion_corrida(uuid,text)'), false,
  'service_role no ejecuta retirar_evaluacion_corrida');
select is(pg_temp.puede('anon', 'public.registrar_evaluacion_corrida(jsonb)'), false,
  'anon no ejecuta registrar_evaluacion_corrida');
select ok(pg_temp.puede('authenticated', 'public.registrar_evaluacion_corrida(jsonb)')
      and pg_temp.puede('qtpillo_worker', 'public.registrar_evaluacion_corrida(jsonb)')
      and pg_temp.puede('qtpillo_simulador', 'public.registrar_evaluacion_corrida(jsonb)'),
  'authenticated, qtpillo_worker y qtpillo_simulador la ejecutan: la guarda de rol esta dentro');
-- E11 · DA-28: el simulador registra corridas simuladas, pero no consulta las lecturas del backoffice.
select is(pg_temp.puede('qtpillo_simulador', 'public.registrar_evaluacion_corrida(jsonb)'), true,
  'qtpillo_simulador tiene EXECUTE en registrar_evaluacion_corrida');
select is(pg_temp.puede('qtpillo_simulador',
    'public.evaluaciones_serie(public.origen_dato, text, text, text, text)'), false,
  'qtpillo_simulador NO tiene EXECUTE en evaluaciones_serie');
select is(pg_temp.puede('qtpillo_simulador', 'public.evaluaciones_ultima(public.origen_dato, text)'), false,
  'qtpillo_simulador NO tiene EXECUTE en evaluaciones_ultima');
select ok((select bool_and(not p.prosecdef) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('evaluaciones_serie', 'evaluaciones_ultima')),
  'evaluaciones_serie y evaluaciones_ultima son SECURITY INVOKER: la RLS decide que filas ve cada rol');
select ok(not exists (
    select 1 from unnest(array['authenticated','anon','qtpillo_worker','qtpillo_api','qtpillo_simulador']) as r(rol)
     cross join unnest(array['public.evaluaciones_corridas','public.evaluacion_resultados']) as t(tabla)
     cross join unnest(array['INSERT','UPDATE','DELETE']) as p(priv)
     where to_regrole(r.rol) is not null and has_table_privilege(r.rol, t.tabla, p.priv)),
  'ningun rol cliente escribe evaluaciones_corridas ni evaluacion_resultados directamente');

-- =============================================================================
-- 2. Registrar
-- =============================================================================
-- E4.1: administracion, worker y simulador reciben un uuid; repetir devuelve el mismo
do $$ begin
  perform set_config('qtpillo.t27_id_a', pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000001',
    $q$select public.registrar_evaluacion_corrida(current_setting('qtpillo.t27_a')::jsonb)::text$q$), false);
  perform set_config('qtpillo.t27_id_b', pg_temp.como('qtpillo_worker', null,
    $q$select public.registrar_evaluacion_corrida(current_setting('qtpillo.t27_b')::jsonb)::text$q$), false);
  perform set_config('qtpillo.t27_id_c', pg_temp.como('qtpillo_simulador', null,
    $q$select public.registrar_evaluacion_corrida(current_setting('qtpillo.t27_c')::jsonb)::text$q$), false);
end $$;
select matches(current_setting('qtpillo.t27_id_a'), '^[0-9a-f]{8}-[0-9a-f]{4}-',
  'la administracion registra una corrida simulada y recibe su uuid');
select is(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000001',
  $$select public.registrar_evaluacion_corrida(current_setting('qtpillo.t27_a')::jsonb)::text$$),
  current_setting('qtpillo.t27_id_a'), 'registrar la misma corrida otra vez devuelve el mismo uuid');
select matches(current_setting('qtpillo.t27_id_b'), '^[0-9a-f]{8}-[0-9a-f]{4}-',
  'qtpillo_worker registra una corrida real');
select is(pg_temp.como('qtpillo_worker', null,
  $$select public.registrar_evaluacion_corrida(current_setting('qtpillo.t27_b')::jsonb)::text$$),
  current_setting('qtpillo.t27_id_b'), 'y repetirla devuelve el mismo uuid');
select matches(current_setting('qtpillo.t27_id_c'), '^[0-9a-f]{8}-[0-9a-f]{4}-',
  'qtpillo_simulador registra una corrida simulada');
select is(pg_temp.como('qtpillo_simulador', null,
  $$select public.registrar_evaluacion_corrida(current_setting('qtpillo.t27_c')::jsonb)::text$$),
  current_setting('qtpillo.t27_id_c'), 'y repetirla devuelve el mismo uuid');
select is((select count(*)::int from public.evaluaciones_corridas
            where id::text in (current_setting('qtpillo.t27_id_a'), current_setting('qtpillo.t27_id_b'),
                               current_setting('qtpillo.t27_id_c'))), 3,
  'tres corridas: una fila por payload distinto');

-- E4.1: procedencia
select is((select registrada_via || ':' || coalesce(registrada_por::text, '') || ':' || origen_dato
             from public.evaluaciones_corridas where id::text = current_setting('qtpillo.t27_id_a')),
  'backoffice:27000000-0000-4000-8000-000000000001:simulado', 'la corrida de la administracion queda como backoffice con su autora');
select is((select registrada_via || ':' || coalesce(registrada_por::text, '') || ':' || origen_dato
             from public.evaluaciones_corridas where id::text = current_setting('qtpillo.t27_id_b')),
  'worker::real', 'la del worker queda como worker, sin persona');
select is((select registrada_via || ':' || coalesce(registrada_por::text, '') || ':' || origen_dato
             from public.evaluaciones_corridas where id::text = current_setting('qtpillo.t27_id_c')),
  'simulador::simulado', 'la del simulador queda como simulador');
select is((select payload_sha256 from public.evaluaciones_corridas where id::text = current_setting('qtpillo.t27_id_a')),
  encode(sha256(convert_to(current_setting('qtpillo.t27_a')::jsonb::text, 'UTF8')), 'hex'),
  'payload_sha256 es el SHA-256 del jsonb normalizado');
select is((select perfil_ejecucion_id || ':' || dataset_version || ':' || particion || ':' || herramienta || ':' || commit_sha
             from public.evaluaciones_corridas where id::text = current_setting('qtpillo.t27_id_a')),
  (select id::text from antifraude.perfiles_ejecucion where estado = 'vigente') || ':ds-2026-09-v1:test:pixelguard-benchmark:07a5d39',
  'la corrida guarda perfil, dataset, particion, herramienta y commit');

-- E4.1: una fila por metrica y dimension
select is((select count(*)::int from public.evaluacion_resultados where corrida_id::text = current_setting('qtpillo.t27_id_a')),
  29, 'el payload de ejemplo genera 29 resultados');
select is((select dimension_tipo || '|' || valor || '|' || n from public.evaluacion_resultados
            where corrida_id::text = current_setting('qtpillo.t27_id_a')
              and familia = 'fraude' and metrica = 'precision' and dimension_valor = 'autentica'),
  'categoria|0.930233|100', 'fraude por categoria: precision con n = vp + fp + fn + vn');
select ok((select valor is null from public.evaluacion_resultados
            where corrida_id::text = current_setting('qtpillo.t27_id_a')
              and familia = 'fraude' and metrica = 'precision' and dimension_valor = 'ia_generada'),
  'una precision no calculable (vp + fp = 0) queda null, no 0');
select is((select dimension_tipo || '|' || valor || '|' || n from public.evaluacion_resultados
            where corrida_id::text = current_setting('qtpillo.t27_id_a')
              and familia = 'clasificacion' and metrica = 'accuracy' and dimension_valor = 'C.24'),
  'codigo|0.833333|12', 'clasificacion por codigo: accuracy con n = muestras');
select is((select dimension_tipo || '|' || valor || '|' || n from public.evaluacion_resultados
            where corrida_id::text = current_setting('qtpillo.t27_id_a')
              and familia = 'latencia' and metrica = 'p50_ms' and dimension_valor = 'recaptura'),
  'etapa|120|45', 'latencia por etapa: p50_ms con n = ejecuciones');
select is((select dimension_tipo || '|' || valor || '|' || n from public.evaluacion_resultados
            where corrida_id::text = current_setting('qtpillo.t27_id_a')
              and familia = 'latencia' and metrica = 'p95_ms' and dimension_valor = 'total'),
  'total|4200|45', 'la latencia total va con dimension total');
select is((select string_agg(familia || '.' || metrica || '=' || coalesce(valor::text, 'null') || '/' || n, ',' order by familia, metrica)
             from public.evaluacion_resultados
            where corrida_id::text = current_setting('qtpillo.t27_id_a')
              and familia in ('ocr', 'integridad', 'guardrails', 'cobertura')),
  'cobertura.tasa_real=0/45,guardrails.tasa_desviacion=0.05/20,guardrails.tasa_deteccion=0.95/20,integridad.tasa_integridad=1/45,ocr.exactitud=0.8/30',
  'ocr, integridad, guardrails y cobertura con sus conteos');

-- E4.1: auditoria sin payload
select is((select count(*)::int from public.auditoria_log
            where accion = 'evaluacion.registrada'
              and objeto_id::text in (current_setting('qtpillo.t27_id_a'), current_setting('qtpillo.t27_id_b'),
                                      current_setting('qtpillo.t27_id_c'))), 3,
  'cada corrida se audita una sola vez aunque se registre dos veces');
select is((select string_agg(actor_tipo::text, ',' order by
             case objeto_id::text when current_setting('qtpillo.t27_id_a') then 1
                                  when current_setting('qtpillo.t27_id_b') then 2 else 3 end)
             from public.auditoria_log
            where accion = 'evaluacion.registrada'
              and objeto_id::text in (current_setting('qtpillo.t27_id_a'), current_setting('qtpillo.t27_id_b'),
                                      current_setting('qtpillo.t27_id_c'))),
  'administrador,ia,sistema', 'con actor administrador, ia (worker) y sistema (simulador)');
select ok(not exists (select 1 from public.auditoria_log
                       where accion = 'evaluacion.registrada' and objeto_tipo = 'evaluacion_corrida'
                         and objeto_id::text in (current_setting('qtpillo.t27_id_a'), current_setting('qtpillo.t27_id_b'),
                                                 current_setting('qtpillo.t27_id_c'))
                         and (detalle ? 'payload' or detalle::text ~ 'resultados|fraude|precision')),
  'la auditoria no copia el payload');

-- =============================================================================
-- 3. Rechazos
-- =============================================================================
-- E4.2
select matches(pg_temp.como('qtpillo_simulador', null,
  $$select public.registrar_evaluacion_corrida(current_setting('qtpillo.t27_d')::jsonb)::text$$),
  '^ERROR 42501: evaluacion_origen_no_permitido', 'qtpillo_simulador no registra una corrida real');
select matches(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000002',
  $$select public.registrar_evaluacion_corrida(current_setting('qtpillo.t27_a')::jsonb)::text$$),
  '^ERROR 42501: evaluacion_no_autorizada', 'un validador no registra corridas, ni una ya registrada');
select matches(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000003',
  $$select public.registrar_evaluacion_corrida(current_setting('qtpillo.t27_a')::jsonb)::text$$),
  '^ERROR 42501: evaluacion_no_autorizada', 'un ciudadano tampoco');
select matches(pg_temp.como('anon', null,
  $$select public.registrar_evaluacion_corrida(current_setting('qtpillo.t27_a')::jsonb)::text$$),
  '^ERROR 42501', 'anon tampoco');
select matches(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000001',
  $$select public.registrar_evaluacion_corrida(current_setting('qtpillo.t27_e')::jsonb)::text$$),
  '^ERROR 22023: evaluacion_incoherente: .*precision', 'una precision que no sale de vp y fp es incoherente');
select matches(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000001',
  $$select public.registrar_evaluacion_corrida(current_setting('qtpillo.t27_g')::jsonb)::text$$),
  '^ERROR 22023: evaluacion_incoherente: .*p50_ms mayor que p95_ms', 'p50_ms mayor que p95_ms es incoherente');
select matches(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000001',
  $$select public.registrar_evaluacion_corrida(current_setting('qtpillo.t27_f')::jsonb)::text$$),
  '^ERROR 22023: evaluacion_contrato_invalido', 'una corrida sin resultados no cumple el contrato minimo');
select is((select count(*)::int from public.evaluaciones_corridas
            where payload_sha256 in (
              select encode(sha256(convert_to(current_setting(k)::jsonb::text, 'UTF8')), 'hex')
                from unnest(array['qtpillo.t27_d','qtpillo.t27_e','qtpillo.t27_f','qtpillo.t27_g']) as k)), 0,
  'ninguna corrida rechazada deja fila');
select case when pg_temp.arnes()
  then skip('pg_jsonschema no existe en el arnes: evaluaciones_corridas_payload_esquema solo rechaza en Supabase', 1)
  else matches(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000001',
    $$select public.registrar_evaluacion_corrida(current_setting('qtpillo.t27_h')::jsonb)::text$$),
    '^ERROR 23514', 'un payload con una clave fuera de evaluacion_corrida.v1 no se registra') end;

-- =============================================================================
-- 4. Append-only
-- =============================================================================
-- E4.3
select throws_like(
  format($$update public.evaluaciones_corridas set particion = 'train' where id = %L$$, current_setting('qtpillo.t27_id_a')),
  '%evaluacion_inmutable%', 'una corrida registrada no se edita');
select throws_like(
  format($$delete from public.evaluaciones_corridas where id = %L$$, current_setting('qtpillo.t27_id_a')),
  '%mutacion_prohibida%', 'ni se borra');
select throws_like(
  format($$update public.evaluacion_resultados set valor = 0 where corrida_id = %L$$, current_setting('qtpillo.t27_id_a')),
  '%mutacion_prohibida%', 'sus resultados tampoco se editan');
select matches(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000001',
  $$update public.evaluaciones_corridas set mvp = false$$),
  '^ERROR 42501', 'la administracion no escribe la tabla directamente');

-- =============================================================================
-- 5. Retiro
-- =============================================================================
-- E4.3: solo administracion, con motivo, una vez, auditado
select matches(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000002',
  $$select public.retirar_evaluacion_corrida(current_setting('qtpillo.t27_id_a')::uuid, 'no aplica')::text$$),
  '^ERROR 42501: retirar_evaluacion_corrida_no_autorizado', 'un validador no retira corridas');
select matches(pg_temp.como('qtpillo_worker', null,
  $$select public.retirar_evaluacion_corrida(current_setting('qtpillo.t27_id_b')::uuid, 'no aplica')::text$$),
  '^ERROR 42501', 'el worker tampoco');
select matches(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000001',
  $$select public.retirar_evaluacion_corrida(gen_random_uuid(), 'no existe')::text$$),
  '^ERROR P0002: evaluacion_inexistente', 'retirar una corrida inexistente falla con P0002');
select matches(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000001',
  $$select public.retirar_evaluacion_corrida(current_setting('qtpillo.t27_id_a')::uuid, '  ')::text$$),
  '^ERROR 22023: motivo_invalido', 'el retiro exige motivo');
select is(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000001',
  $$select public.retirar_evaluacion_corrida(current_setting('qtpillo.t27_id_a')::uuid, 'corrida sobre un dataset equivocado')::text$$),
  '', 'la administracion retira la corrida con motivo');
select ok((select retirada_en is not null and retirada_por = '27000000-0000-4000-8000-000000000001'
                  and motivo_retiro = 'corrida sobre un dataset equivocado'
             from public.evaluaciones_corridas where id::text = current_setting('qtpillo.t27_id_a')),
  'la corrida registra quien, cuando y por que se retiro');
select is((select count(*)::int from public.auditoria_log
            where accion = 'evaluacion.retirada' and objeto_id::text = current_setting('qtpillo.t27_id_a')
              and actor_tipo = 'administrador'), 1, 'el retiro queda en auditoria_log');
select matches(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000001',
  $$select public.retirar_evaluacion_corrida(current_setting('qtpillo.t27_id_a')::uuid, 'otra vez')::text$$),
  '^ERROR 22023: evaluacion_ya_retirada', 'una corrida retirada no se retira otra vez');
select is((select count(*)::int from public.evaluacion_resultados where corrida_id::text = current_setting('qtpillo.t27_id_a')),
  29, 'retirar no borra: la corrida y sus resultados permanecen');

-- =============================================================================
-- 6. Lecturas con origen y particion
-- =============================================================================
-- E5.1: origen y particion obligatorios
select matches(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000002',
  $$select count(*)::text from public.evaluaciones_serie(null, 'test')$$),
  '^ERROR 22023: origen_requerido', 'evaluaciones_serie exige el origen');
select matches(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000002',
  $$select count(*)::text from public.evaluaciones_serie('simulado', null)$$),
  '^ERROR 22023: particion_requerida', 'evaluaciones_serie exige la particion');
select matches(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000002',
  $$select count(*)::text from public.evaluaciones_ultima(null, 'test')$$),
  '^ERROR 22023: origen_requerido', 'evaluaciones_ultima exige el origen');
select matches(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000002',
  $$select count(*)::text from public.evaluaciones_ultima('real', null)$$),
  '^ERROR 22023: particion_requerida', 'evaluaciones_ultima exige la particion');

-- E5.1: nunca mezcla origenes
select is(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000002',
  $$select count(*)::text from public.evaluaciones_serie('simulado', 'test') where origen_dato <> 'simulado'$$),
  '0', 'la serie simulada no trae filas de otro origen');
select is(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000002',
  $$select string_agg(distinct corrida_id::text, ',') from public.evaluaciones_serie('simulado', 'test')
     where corrida_id::text in (current_setting('qtpillo.t27_id_a'), current_setting('qtpillo.t27_id_b'),
                                current_setting('qtpillo.t27_id_c'))$$),
  current_setting('qtpillo.t27_id_c'), 'la serie simulada trae la corrida del simulador y no la retirada');
select is(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000002',
  $$select count(*)::text from public.evaluaciones_serie('real', 'test') where origen_dato <> 'real'$$),
  '0', 'la serie real no trae filas simuladas');
select is(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000002',
  $$select string_agg(distinct corrida_id::text, ',') from public.evaluaciones_serie('real', 'test')
     where corrida_id::text in (current_setting('qtpillo.t27_id_a'), current_setting('qtpillo.t27_id_b'),
                                current_setting('qtpillo.t27_id_c'))$$),
  current_setting('qtpillo.t27_id_b'), 'la serie real trae solo la corrida del worker');
select is(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000002',
  $$select count(*)::text from public.evaluaciones_serie('real', 'test', 'fraude', 'f1')
     where corrida_id::text = current_setting('qtpillo.t27_id_b')$$),
  '5', 'la serie filtra por familia y metrica');
select is(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000002',
  $$select count(*)::text from public.evaluaciones_serie('real', 'test') where particion <> 'test'$$),
  '0', 'y no trae otra particion');
select is(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000002',
  $$select string_agg(distinct corrida_id::text, ',') || '|' || count(*) || '|' || bool_and(perfil_clave is not null)
      from public.evaluaciones_ultima('simulado', 'test')$$),
  current_setting('qtpillo.t27_id_c') || '|29|true',
  'evaluaciones_ultima simulada es la corrida no retirada mas reciente, con la clave del perfil para el backoffice');
select is(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000002',
  $$select string_agg(distinct corrida_id::text, ',') from public.evaluaciones_ultima('real', 'test')$$),
  current_setting('qtpillo.t27_id_b'), 'evaluaciones_ultima real es la del worker');

-- E5.1: la RLS decide por rol
select is(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000003',
  $$select count(*)::text from public.evaluaciones_serie('real', 'test')$$), '0',
  'un ciudadano recibe 0 filas de la serie');
select is(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000003',
  $$select count(*)::text from public.evaluaciones_ultima('simulado', 'test')$$), '0',
  'y 0 filas de la ultima');
select is(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000003',
  $$select count(*)::text from public.evaluaciones_corridas$$), '0',
  'y no lee evaluaciones_corridas');
select is(pg_temp.como('qtpillo_api', null,
  $$select count(*) || '|' || bool_and(perfil_clave is null) from public.evaluaciones_ultima('real', 'test')
     where corrida_id::text = current_setting('qtpillo.t27_id_b')$$),
  '29|true', 'qtpillo_api lee la ultima corrida real sin la clave del perfil, que no puede leer');
select is(pg_temp.como('qtpillo_worker', null,
  $$select count(*) || '|' || bool_and(perfil_clave is not null) from public.evaluaciones_serie('real', 'test')
     where corrida_id::text = current_setting('qtpillo.t27_id_b')$$),
  '29|true', 'qtpillo_worker lee la serie real con la clave del perfil');
select is(pg_temp.como('qtpillo_simulador', null,
  $$select count(*)::text from public.evaluaciones_corridas
     where id::text in (current_setting('qtpillo.t27_id_a'), current_setting('qtpillo.t27_id_b'),
                        current_setting('qtpillo.t27_id_c'))$$), '2',
  'en la tabla, el simulador solo ve las corridas simuladas');
select is(pg_temp.como('authenticated', '27000000-0000-4000-8000-000000000002',
  $$select count(*)::text from public.evaluaciones_corridas
     where id::text in (current_setting('qtpillo.t27_id_a'), current_setting('qtpillo.t27_id_b'),
                        current_setting('qtpillo.t27_id_c'))$$), '3',
  'el validador ve las tres en la tabla, incluida la retirada');

select * from finish();
rollback;
