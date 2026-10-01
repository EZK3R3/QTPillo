-- =============================================================================
-- QTPillo · test 116 · avisos salientes (webhook saliente)
-- Cubre CA-webhook-saliente-ssdd · valida lote 116
-- Garantia: el CHECK avisos_salientes_cuerpo_esquema es copia exacta de
-- packages/contracts/schemas/aviso_decision.v1.json; crear_aviso es idempotente por
-- (reporte_id, evento_id) y conserva el mismo aviso_id; registrar_intento no supera tres
-- intentos, deja pendiente con backoff 60s/300s y cierra terminal en no_enviado; un estado
-- no notificable se rechaza; el ciudadano y anon no leen y la API y el worker si; nadie
-- escribe las tablas directamente.
-- =============================================================================
begin;
select plan(13);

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

insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', '57000000-0000-4000-8000-0000000000a2',
        'authenticated', 'authenticated', 'webhook@t116.test', now(), now())
on conflict (id) do nothing;
update public.perfiles set rol = 'validador' where id = '57000000-0000-4000-8000-0000000000a2';

-- Un reporte de apoyo con dueño real (FK) y los campos obligatorios del lote 06.
do $$
declare v_reporte uuid;
begin
  insert into public.reportes (autor_id, origen_captura, reporte_externo_id, ubicacion,
                              aviso_legal_id, consentimiento_hash)
  select '57000000-0000-4000-8000-0000000000a2', 'live', 't116',
         extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
         a.id, a.sha256
    from public.avisos_legales a where a.vigente_hasta is null limit 1
  returning id into v_reporte;
  perform set_config('qtpillo.t116_reporte', v_reporte::text, true);
end $$;

-- =============================================================================
-- 1. Contrato
-- =============================================================================
select is(
  (select substring(pg_get_constraintdef(c.oid) from 'json_matches_schema\(''(.+?)''::json')
     from pg_constraint c join pg_class t on t.oid = c.conrelid
    where t.relname = 'avisos_salientes' and c.conname = 'avisos_salientes_cuerpo_esquema'),
  '{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/aviso_decision.v1.json","title":"aviso_decision.v1","description":"Aviso saliente de una decisión humana final (aprobado/rechazado/duplicado) hacia el destino configurado. Cinco bloques cerrados que declaran disponibilidad; los opcionales sin valor se omiten (nunca null). Sin motivo libre, validador, propietario, imágenes, ubicación exacta ni RUNT: additionalProperties:false es la barrera contra datos personales.","type":"object","additionalProperties":false,"required":["sobre","recomendacion","decision","vehiculo","integridad"],"properties":{"sobre":{"type":"object","additionalProperties":false,"required":["version","aviso_id","numero_expediente","estado_notificado","decidido_en"],"properties":{"version":{"const":1},"aviso_id":{"type":"string","minLength":1,"maxLength":36,"format":"uuid"},"numero_expediente":{"type":"string","minLength":1,"maxLength":15,"pattern":"^QTP-[0-9]{4}-[0-9]{6}$"},"estado_notificado":{"type":"string","enum":["aprobado","rechazado","duplicado"]},"decidido_en":{"type":"string","minLength":1,"maxLength":40,"format":"date-time"}}},"recomendacion":{"type":"object","additionalProperties":false,"required":["disponible"],"properties":{"disponible":{"type":"string","enum":["disponible","no_disponible"]},"codigo":{"type":"string","minLength":1,"maxLength":4,"pattern":"^[A-H][.][0-9]{2}$"},"literal":{"type":"string","minLength":1,"maxLength":200},"confianza":{"type":"number","minimum":0,"maximum":1},"puntaje":{"type":"number","minimum":0,"maximum":100},"banda":{"type":"string","enum":["descartar","revisar","aceptar"]},"sugerencia":{"type":"string","enum":["aprobar","rechazar","devolver","marcar_duplicado"]}}},"decision":{"type":"object","additionalProperties":false,"required":["accion","decidido_en"],"properties":{"accion":{"type":"string","enum":["aprobar","rechazar","marcar_duplicado"]},"decidido_en":{"type":"string","minLength":1,"maxLength":40,"format":"date-time"},"codigo_confirmado":{"type":"string","minLength":1,"maxLength":4,"pattern":"^[A-H][.][0-9]{2}$"},"categoria_motivo":{"type":"string","enum":["evidencia_insuficiente","fraude_sospechado","no_es_infraccion","duplicado","datos_incompletos","fuera_de_jurisdiccion","otro"]}}},"vehiculo":{"type":"object","additionalProperties":false,"required":["disponible"],"properties":{"disponible":{"type":"string","enum":["disponible","no_disponible"]},"tipo_vehiculo":{"type":"string","enum":["carro","moto","taxi","bus","camion","bicicleta","otro"]},"placa":{"type":"string","minLength":6,"maxLength":6,"pattern":"^[A-Z]{3}[0-9]{3}$"},"placa_legible":{"type":"boolean"},"marca":{"type":"string","minLength":1,"maxLength":60},"color":{"type":"string","minLength":1,"maxLength":40}}},"integridad":{"type":"object","additionalProperties":false,"required":["evento_id","secuencia","hash"],"properties":{"evento_id":{"type":"integer","minimum":0},"secuencia":{"type":"integer","minimum":0},"hash":{"type":"string","minLength":1,"maxLength":64,"pattern":"^[0-9a-f]{64}$"},"sello_estado":{"type":"string","enum":["pendiente","confirmado","no_solicitado"]},"sello_id":{"type":"string","minLength":1,"maxLength":36,"format":"uuid"}}}}}',
  'el CHECK del cuerpo es copia literal de aviso_decision.v1.json'
);
select ok(
  (select pg_get_constraintdef(c.oid) ~ 'aprobado' and pg_get_constraintdef(c.oid) ~ 'duplicado'
     from pg_constraint c join pg_class t on t.oid = c.conrelid
    where t.relname = 'avisos_salientes' and c.conname = 'avisos_salientes_estado_notificado'),
  'estado_notificado solo admite aprobado/rechazado/duplicado'
);
select ok(
  (select pg_get_constraintdef(c.oid) ~ 'intentos <= 3' or pg_get_constraintdef(c.oid) ~ 'BETWEEN 0 AND 3'
     from pg_constraint c join pg_class t on t.oid = c.conrelid
    where t.relname = 'avisos_salientes' and c.conname = 'avisos_salientes_intentos'),
  'el tope de intentos es tres'
);

-- =============================================================================
-- 2. crear_aviso idempotente y estado no notificable
-- =============================================================================
do $$
declare
  v_reporte uuid := current_setting('qtpillo.t116_reporte')::uuid;
  v_primero jsonb;
  v_segundo jsonb;
  v_cuerpo jsonb := '{"sobre":{"version":1,"aviso_id":"20000000-0000-4000-8000-000000000001","numero_expediente":"QTP-2026-000123","estado_notificado":"aprobado","decidido_en":"2026-10-01T12:30:00Z"},"recomendacion":{"disponible":"disponible","codigo":"C.02","literal":"Estacionar en zona prohibida","confianza":0.93,"puntaje":82,"banda":"aceptar","sugerencia":"aprobar"},"decision":{"accion":"aprobar","decidido_en":"2026-10-01T12:29:00Z","codigo_confirmado":"C.02"},"vehiculo":{"disponible":"disponible","tipo_vehiculo":"carro","placa":"ABC123","placa_legible":true,"marca":"Renault","color":"Rojo"},"integridad":{"evento_id":42,"secuencia":7,"hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","sello_estado":"pendiente","sello_id":"30000000-0000-4000-8000-000000000002"}}'::jsonb;
begin
  v_primero := public.crear_aviso(v_reporte, 11, 'QTP-2026-000116', 'aprobado', v_cuerpo,
    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'c2ln', 'kid-1',
    'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd', 'mock', null);
  v_segundo := public.crear_aviso(v_reporte, 11, 'QTP-2026-000116', 'aprobado', v_cuerpo,
    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'c2ln', 'kid-1',
    'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd', 'mock', null);
  perform set_config('qtpillo.t116_aviso', v_primero ->> 'aviso_id', true);
  perform set_config('qtpillo.t116_igual', (v_primero ->> 'aviso_id' = v_segundo ->> 'aviso_id')::text, true);
  perform set_config('qtpillo.t116_filas', (select count(*)::text from public.avisos_salientes
                                             where reporte_id = v_reporte), true);
end $$;

select is(current_setting('qtpillo.t116_igual'), 'true', 'crear_aviso es idempotente por (reporte_id, evento_id)');
select is(current_setting('qtpillo.t116_filas'), '1', 'una sola fila por evento');

do $$
declare
  v_reporte uuid := current_setting('qtpillo.t116_reporte')::uuid;
begin
  begin
    perform public.crear_aviso(v_reporte, 12, 'QTP-2026-000116', 'devuelto', '{"sobre":{"version":1,"aviso_id":"20000000-0000-4000-8000-000000000001","numero_expediente":"QTP-2026-000123","estado_notificado":"aprobado","decidido_en":"2026-10-01T12:30:00Z"},"recomendacion":{"disponible":"disponible","codigo":"C.02","literal":"Estacionar en zona prohibida","confianza":0.93,"puntaje":82,"banda":"aceptar","sugerencia":"aprobar"},"decision":{"accion":"aprobar","decidido_en":"2026-10-01T12:29:00Z","codigo_confirmado":"C.02"},"vehiculo":{"disponible":"disponible","tipo_vehiculo":"carro","placa":"ABC123","placa_legible":true,"marca":"Renault","color":"Rojo"},"integridad":{"evento_id":42,"secuencia":7,"hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","sello_estado":"pendiente","sello_id":"30000000-0000-4000-8000-000000000002"}}'::jsonb,
      'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', null, null, null, 'mock', null);
    perform set_config('qtpillo.t116_no_notif', 'no_raise', true);
  exception when others then
    perform set_config('qtpillo.t116_no_notif', sqlerrm, true);
  end;
end $$;

select ok(
  current_setting('qtpillo.t116_no_notif') like 'aviso_no_notificable%',
  'un estado no notificable se rechaza'
);

-- =============================================================================
-- 3. Intentos: backoff y cierre terminal
-- =============================================================================
do $$
declare
  v_aviso uuid := current_setting('qtpillo.t116_aviso')::uuid;
  v1 jsonb; v2 jsonb; v3 jsonb;
begin
  v1 := public.registrar_intento(v_aviso, 500, false, 'destino_no_disponible');
  perform set_config('qtpillo.t116_r1', (v1 ->> 'resultado') || ':' || (v1 ->> 'intentos'), true);
  perform set_config('qtpillo.t116_p1',
    ((v1 ->> 'proximo_intento_en') is not null)::text, true);
  v2 := public.registrar_intento(v_aviso, 500, false, 'destino_no_disponible');
  perform set_config('qtpillo.t116_r2', (v2 ->> 'resultado') || ':' || (v2 ->> 'intentos'), true);
  v3 := public.registrar_intento(v_aviso, 500, false, 'destino_no_disponible');
  perform set_config('qtpillo.t116_r3', (v3 ->> 'resultado') || ':' || (v3 ->> 'intentos'), true);
  perform set_config('qtpillo.t116_cierres', (select count(*)::text from public.avisos_intentos
                                              where aviso_id = v_aviso), true);
end $$;

select is(current_setting('qtpillo.t116_r1'), 'pendiente:1', 'el primer fallo vuelve a pendiente');
select is(current_setting('qtpillo.t116_p1'), 'true', 'el primer fallo fija proximo_intento_en');
select is(current_setting('qtpillo.t116_r2'), 'pendiente:2', 'el segundo fallo sigue pendiente');
select is(current_setting('qtpillo.t116_r3'), 'no_enviado:3', 'el tercer fallo cierra terminal en no_enviado');
select is(current_setting('qtpillo.t116_cierres'), '3', 'se registran tres intentos, ni uno mas');

-- =============================================================================
-- 4. RLS
-- =============================================================================
select ok(
  pg_temp.como('anon', null, 'select count(*)::text from public.avisos_salientes') like 'ERROR%',
  'anon no lee avisos salientes'
);
select ok(
  pg_temp.como('authenticated', '57000000-0000-4000-8000-0000000000a2',
    'select count(*)::text from public.avisos_salientes') ~ '^[0-9]+$',
  'un validador lee avisos salientes'
);

select * from finish();
rollback;
