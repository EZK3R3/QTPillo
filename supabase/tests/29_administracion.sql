-- =============================================================================
-- QTPillo · test 29 · operaciones de administracion auditadas
-- Cubre E9 (sdd/reto1-bo-base-datos/spec) · valida lotes 36, 39, 41, 42, 63, 68 y 72
-- Garantia: toda RPC de administracion se guarda con app_es_administrador() y rechaza a
-- validacion y ciudadania; la api key de un cliente de integracion se muestra una vez, se
-- guarda como SHA-256 compatible con autenticar_cliente_integracion() y deja de autenticar
-- al rotarla o desactivar el cliente; clientes_integracion no admite escritura directa; un
-- perfil nace como borrador copiado del vigente y se publica; publicar una configuracion
-- suma una version; registrar una clave publica guarda su huella y cierra la reemplazada;
-- cada operacion deja auditoria_log sin secretos, que la administracion lee.
-- =============================================================================
begin;
select plan(60);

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

-- ── Identidades ─────────────────────────────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','29000000-0000-4000-8000-000000000001','authenticated','authenticated','admin@t29.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','29000000-0000-4000-8000-000000000002','authenticated','authenticated','val@t29.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','29000000-0000-4000-8000-000000000003','authenticated','authenticated','ciu@t29.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'administrador' where id = '29000000-0000-4000-8000-000000000001';
update public.perfiles set rol = 'validador'     where id = '29000000-0000-4000-8000-000000000002';

-- =============================================================================
-- 1. Una sola guarda de administracion
-- =============================================================================
-- E9: todas las RPC de administracion preguntan a app_es_administrador(). La de evaluaciones
-- es una cadena de validaciones shadow que termina en registrar_evaluacion_corrida_v1, donde
-- vive la guarda de rol.
select ok((select bool_and(p.prosrc ~ 'public\.app_es_administrador\(\)' and p.prosrc !~ 'app_rol\(\)')
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where (n.nspname, p.proname) in (
              ('public', 'crear_cliente_integracion'), ('public', 'rotar_cliente_integracion'),
              ('public', 'cambiar_activo_cliente_integracion'), ('public', 'publicar_configuracion'),
              ('public', 'registrar_clave_firma'), ('public', 'retirar_evaluacion_corrida'),
              ('public', 'reservar_analisis_simulacion'), ('public', 'registrar_evaluacion_corrida_v1'),
              ('antifraude', 'crear_borrador_perfil'), ('antifraude', 'publicar_perfil'))),
  'las diez RPC de administracion usan app_es_administrador() y ninguna compara app_rol() por su cuenta');
select ok((select count(*) = 3 and bool_and(p.prosrc ~ ('public\.' || v.siguiente || '\(p_corrida\)') and p.prosrc !~ 'app_rol\(\)')
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             join (values ('registrar_evaluacion_corrida', 'registrar_evaluacion_corrida_ca8'),
                          ('registrar_evaluacion_corrida_ca8', 'registrar_evaluacion_corrida_ca7'),
                          ('registrar_evaluacion_corrida_ca7', 'registrar_evaluacion_corrida_v1')) as v(paso, siguiente)
               on v.paso = p.proname
            where n.nspname = 'public'),
  'registrar_evaluacion_corrida delega en _ca8, _ca8 en _ca7 y _ca7 en _v1: toda escritura pasa por su guarda');
select is((select count(*)::int
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where p.prosecdef and (n.nspname, p.proname) in (
              ('public', 'crear_cliente_integracion'), ('public', 'rotar_cliente_integracion'),
              ('public', 'cambiar_activo_cliente_integracion'), ('public', 'publicar_configuracion'),
              ('public', 'registrar_clave_firma'), ('antifraude', 'crear_borrador_perfil'),
              ('antifraude', 'publicar_perfil'))), 7,
  'las RPC de administracion son SECURITY DEFINER: la guarda esta dentro');

-- E9: un validador no ejecuta ninguna
select matches(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000002', f.sql_texto),
               '^ERROR 42501: ' || f.codigo, 'un validador no ejecuta ' || f.codigo)
  from (values
    ($$select cliente_id::text from public.crear_cliente_integracion('Cliente validador', array['expedientes:leer'])$$,
     'crear_cliente_integracion_no_autorizado'),
    ($$select api_key from public.rotar_cliente_integracion(gen_random_uuid())$$, 'rotar_cliente_integracion_no_autorizado'),
    ($$select public.cambiar_activo_cliente_integracion(gen_random_uuid(), false)::text$$,
     'cambiar_activo_cliente_integracion_no_autorizado'),
    ($$select antifraude.crear_borrador_perfil('perfil-2099-01-v9')::text$$, 'crear_borrador_perfil_no_autorizado'),
    ($$select antifraude.publicar_perfil(gen_random_uuid())::text$$, 'publicar_perfil_no_autorizado'),
    ($$select public.publicar_configuracion('mapa_calor', '{"version":1,"k_minimo":6}')::text$$,
     'publicar_configuracion_no_autorizado'),
    ($$select public.registrar_clave_firma('clave validador', encode(decode(repeat('0f', 32), 'hex'), 'base64'))::text$$,
     'registrar_clave_firma_no_autorizado'),
    ($$select public.retirar_evaluacion_corrida(gen_random_uuid(), 'motivo')::text$$,
     'retirar_evaluacion_corrida_no_autorizado'),
    ($$select public.reservar_analisis_simulacion(gen_random_uuid())::text$$, 'reservar_analisis_simulacion_no_autorizado')
  ) as f(sql_texto, codigo);
select matches(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000003',
  $$select cliente_id::text from public.crear_cliente_integracion('Cliente ciudadano', array['expedientes:leer'])$$),
  '^ERROR 42501: crear_cliente_integracion_no_autorizado', 'un ciudadano tampoco');

-- =============================================================================
-- 2. Clientes de integracion
-- =============================================================================
-- E9: la api key se muestra una vez y la base guarda su SHA-256
do $$ begin
  perform set_config('qtpillo.t29_c1', pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
    $q$select cliente_id || '|' || prefijo_clave || '|' || api_key
         from public.crear_cliente_integracion('Innti prueba t29', array['expedientes:leer','integridad:verificar'],
                                               now() + interval '30 days')$q$), true);
end $$;
select matches(split_part(current_setting('qtpillo.t29_c1'), '|', 3), '^qtp_[0-9a-f]{64}$',
  'la administracion crea un cliente y recibe la api key qtp_ + 64 hex');
select is(split_part(current_setting('qtpillo.t29_c1'), '|', 2), left(split_part(current_setting('qtpillo.t29_c1'), '|', 3), 8),
  'el prefijo son los 8 primeros caracteres de la clave');
select is((select api_key_hash || ':' || prefijo_clave || ':' || array_to_string(scopes, ',') || ':' || creado_por
             from public.clientes_integracion where id::text = split_part(current_setting('qtpillo.t29_c1'), '|', 1)),
  encode(sha256(convert_to(split_part(current_setting('qtpillo.t29_c1'), '|', 3), 'UTF8')), 'hex') || ':'
    || split_part(current_setting('qtpillo.t29_c1'), '|', 2) || ':expedientes:leer,integridad:verificar:29000000-0000-4000-8000-000000000001',
  'la fila guarda el SHA-256 de la clave, el prefijo, los scopes y la autora');
select ok((select row_to_json(c)::text from public.clientes_integracion c
            where id::text = split_part(current_setting('qtpillo.t29_c1'), '|', 1))
          !~ split_part(current_setting('qtpillo.t29_c1'), '|', 3),
  'la clave en claro no queda en ninguna columna');
select is((select id::text from public.autenticar_cliente_integracion(split_part(current_setting('qtpillo.t29_c1'), '|', 3))),
  split_part(current_setting('qtpillo.t29_c1'), '|', 1), 'autenticar_cliente_integracion reconoce la clave emitida');
select is((select count(*)::int from public.auditoria_log
            where accion = 'cliente_integracion.creado'
              and cliente_integracion_id::text = split_part(current_setting('qtpillo.t29_c1'), '|', 1)
              and actor_tipo = 'administrador' and actor_id = '29000000-0000-4000-8000-000000000001'
              and detalle -> 'scopes' = '["expedientes:leer","integridad:verificar"]'::jsonb), 1,
  'la creacion queda auditada con autora y scopes');

-- E9: validaciones
select matches(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
  $$select cliente_id::text from public.crear_cliente_integracion('ab', array['expedientes:leer'])$$),
  '^ERROR 22023: cliente_integracion_nombre_invalido', 'el nombre tiene de 3 a 80 caracteres');
select matches(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
  $$select cliente_id::text from public.crear_cliente_integracion('Sin scopes', array[]::text[])$$),
  '^ERROR 22023: cliente_integracion_scopes_invalidos', 'un cliente sin scopes no se crea');
select matches(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
  $$select cliente_id::text from public.crear_cliente_integracion('Scope inventado', array['administrar:todo'])$$),
  '^ERROR 22023: cliente_integracion_scopes_invalidos', 'ni con un scope fuera del catalogo');
select matches(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
  $$select cliente_id::text from public.crear_cliente_integracion('Ya vencido', array['expedientes:leer'], now() - interval '1 day')$$),
  '^ERROR 22023: cliente_integracion_expiracion_invalida', 'ni con expiracion pasada');

-- E9: rotar invalida la clave anterior
do $$ begin
  perform set_config('qtpillo.t29_c1_rotada', pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
    format($q$select prefijo_clave || '|' || api_key from public.rotar_cliente_integracion(%L)$q$,
           split_part(current_setting('qtpillo.t29_c1'), '|', 1))), true);
end $$;
select ok(split_part(current_setting('qtpillo.t29_c1_rotada'), '|', 2) ~ '^qtp_[0-9a-f]{64}$'
          and split_part(current_setting('qtpillo.t29_c1_rotada'), '|', 2) <> split_part(current_setting('qtpillo.t29_c1'), '|', 3),
  'rotar devuelve una clave nueva, una sola vez');
select is((select count(*)::int from public.autenticar_cliente_integracion(split_part(current_setting('qtpillo.t29_c1'), '|', 3))), 0,
  'la clave anterior deja de autenticar');
select is((select id::text from public.autenticar_cliente_integracion(split_part(current_setting('qtpillo.t29_c1_rotada'), '|', 2))),
  split_part(current_setting('qtpillo.t29_c1'), '|', 1), 'la nueva autentica al mismo cliente');
select is((select count(*)::int from public.auditoria_log
            where accion = 'cliente_integracion.rotado'
              and cliente_integracion_id::text = split_part(current_setting('qtpillo.t29_c1'), '|', 1)), 1,
  'la rotacion queda auditada');
select matches(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
  $$select api_key from public.rotar_cliente_integracion(gen_random_uuid())$$),
  '^ERROR P0002: cliente_integracion_inexistente', 'rotar un cliente inexistente falla con P0002');

-- E9: desactivar impide autenticar
select is(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
  format($$select public.cambiar_activo_cliente_integracion(%L, false)::text$$, split_part(current_setting('qtpillo.t29_c1'), '|', 1))),
  '', 'la administracion desactiva el cliente');
select is((select count(*)::int from public.autenticar_cliente_integracion(split_part(current_setting('qtpillo.t29_c1_rotada'), '|', 2))), 0,
  'un cliente desactivado no autentica ni con la clave vigente');
select is((select detalle from public.auditoria_log
            where accion = 'cliente_integracion.activo_cambiado'
              and cliente_integracion_id::text = split_part(current_setting('qtpillo.t29_c1'), '|', 1)),
  '{"activo":false}'::jsonb, 'el cambio queda auditado con el nuevo estado');
select matches(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
  format($$select public.cambiar_activo_cliente_integracion(%L, null)::text$$, split_part(current_setting('qtpillo.t29_c1'), '|', 1))),
  '^ERROR 22023: activo_requerido', 'activo es obligatorio');
select matches(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
  $$select public.cambiar_activo_cliente_integracion(gen_random_uuid(), true)::text$$),
  '^ERROR P0002: cliente_integracion_inexistente', 'un cliente inexistente falla con P0002');

-- E9: sin escritura directa
select policies_are('public', 'clientes_integracion', array['clientes_integracion_select_admin'],
  'clientes_integracion solo tiene la politica de lectura de administracion');
select matches(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
  $$insert into public.clientes_integracion (nombre, prefijo_clave, api_key_hash, scopes)
    values ('Directo', 'qtp_abcd', repeat('ab', 32), array['expedientes:leer'])$$),
  '^ERROR 42501', 'la administracion no inserta clientes directamente');
select matches(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
  $$update public.clientes_integracion set activo = true$$),
  '^ERROR 42501', 'ni los actualiza directamente');
select is(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
  format($$select count(*)::text from public.clientes_integracion where id = %L$$, split_part(current_setting('qtpillo.t29_c1'), '|', 1))),
  '1', 'la administracion lee el cliente');
select is(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000002',
  format($$select count(*)::text from public.clientes_integracion where id = %L$$, split_part(current_setting('qtpillo.t29_c1'), '|', 1))),
  '0', 'un validador no');

-- =============================================================================
-- 3. Perfiles de ejecucion
-- =============================================================================
-- E9: borrador copiado del vigente y publicacion
select set_config('qtpillo.t29_vigente', (select id::text from antifraude.perfiles_ejecucion where estado = 'vigente'), true);
do $$ begin
  perform set_config('qtpillo.t29_borrador', pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
    $q$select antifraude.crear_borrador_perfil('perfil-2099-01-v1', p_notas => 'borrador de la prueba 29')::text$q$), true);
end $$;
select matches(current_setting('qtpillo.t29_borrador'), '^[0-9a-f]{8}-', 'la administracion crea un borrador de perfil');
select is((select b.estado::text || ':' || (b.configuracion_pipeline_id = v.configuracion_pipeline_id
                  and b.configuracion_pesos_id = v.configuracion_pesos_id
                  and b.configuracion_umbrales_id = v.configuracion_umbrales_id
                  and b.configuracion_bandas_id = v.configuracion_bandas_id
                  and b.regla_agregacion = v.regla_agregacion)::text
             from antifraude.perfiles_ejecucion b, antifraude.perfiles_ejecucion v
            where b.id::text = current_setting('qtpillo.t29_borrador') and v.id::text = current_setting('qtpillo.t29_vigente')),
  'borrador:true', 'el borrador copia configuraciones y regla del vigente');
select is((select count(*)::int from antifraude.perfil_modelos where perfil_id::text = current_setting('qtpillo.t29_borrador')),
  (select count(*)::int from antifraude.perfil_modelos where perfil_id::text = current_setting('qtpillo.t29_vigente')),
  'y sus modelos por etapa');
select is((select detalle ->> 'clave' from public.auditoria_log
            where accion = 'perfil.borrador_creado' and objeto_id::text = current_setting('qtpillo.t29_borrador')),
  'perfil-2099-01-v1', 'la creacion del borrador queda auditada');
select matches(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
  $$select antifraude.crear_borrador_perfil('perfil sin formato')::text$$),
  '^ERROR 22023: perfil_clave_invalida', 'la clave del perfil sigue el formato perfil-AAAA-MM-vN');
select is(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
  $$select antifraude.publicar_perfil(current_setting('qtpillo.t29_borrador')::uuid)::text$$),
  current_setting('qtpillo.t29_borrador'), 'la administracion publica el borrador');
select is((select string_agg(id::text || ':' || estado, ',' order by estado)
             from antifraude.perfiles_ejecucion
            where id::text in (current_setting('qtpillo.t29_borrador'), current_setting('qtpillo.t29_vigente'))),
  current_setting('qtpillo.t29_borrador') || ':vigente,' || current_setting('qtpillo.t29_vigente') || ':retirado',
  'el borrador queda vigente y el anterior retirado en la misma transaccion');
select is((select count(*)::int from public.auditoria_log
            where accion = 'perfil.publicado' and objeto_id::text = current_setting('qtpillo.t29_borrador')), 1,
  'la publicacion queda auditada');

-- =============================================================================
-- 4. Configuracion
-- =============================================================================
-- E9: publicar suma una version
select set_config('qtpillo.t29_version', (select max(version)::text from public.configuraciones where clave = 'mapa_calor'), true);
do $$ begin
  perform set_config('qtpillo.t29_config', pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
    $q$select public.publicar_configuracion('mapa_calor', '{"version":1,"k_minimo":6}', 'prueba 29')::text$q$), true);
end $$;
select is((select version from public.configuraciones where id::text = current_setting('qtpillo.t29_config')),
  current_setting('qtpillo.t29_version')::int + 1, 'publicar_configuracion inserta la version siguiente');
select is((select detalle from public.auditoria_log
            where accion = 'configuracion.publicada' and objeto_id::text = current_setting('qtpillo.t29_config')),
  jsonb_build_object('clave', 'mapa_calor', 'version', current_setting('qtpillo.t29_version')::int + 1),
  'y queda auditada con clave y version');

-- =============================================================================
-- 5. Claves de firma
-- =============================================================================
-- E9: clave publica con huella; reemplazar cierra la anterior
do $$ begin
  perform set_config('qtpillo.t29_k1', pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
    $q$select public.registrar_clave_firma('firma t29 uno', encode(decode(repeat('a1', 32), 'hex'), 'base64'))::text$q$), true);
end $$;
select is((select huella || ':' || (vigente_hasta is null)::text from public.claves_firma
            where id::text = current_setting('qtpillo.t29_k1')),
  encode(sha256(decode(repeat('a1', 32), 'hex')), 'hex') || ':true',
  'la clave publica se registra vigente con la huella SHA-256 de sus 32 bytes');
select is((select detalle ->> 'huella' from public.auditoria_log
            where accion = 'clave_firma.registrada' and objeto_id::text = current_setting('qtpillo.t29_k1')),
  encode(sha256(decode(repeat('a1', 32), 'hex')), 'hex'), 'el registro queda auditado con la huella');
select matches(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
  $$select public.registrar_clave_firma('firma invalida', 'esto no es base64!')::text$$),
  '^ERROR 22023: clave_publica_invalida', 'una clave que no es base64 se rechaza');
select matches(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
  $$select public.registrar_clave_firma('firma corta', encode(decode(repeat('a2', 31), 'hex'), 'base64'))::text$$),
  '^ERROR 22023: clave_publica_invalida', 'una clave de 31 bytes no es Ed25519');
select matches(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
  $$select public.registrar_clave_firma('ab', encode(decode(repeat('a3', 32), 'hex'), 'base64'))::text$$),
  '^ERROR 22023: clave_firma_nombre_invalido', 'el nombre tiene de 3 a 80 caracteres');
do $$ begin
  perform set_config('qtpillo.t29_k2', pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
    $q$select public.registrar_clave_firma('firma t29 dos', encode(decode(repeat('a4', 32), 'hex'), 'base64'),
                                           current_setting('qtpillo.t29_k1')::uuid)::text$q$), true);
end $$;
select is((select string_agg(id::text || ':' || (vigente_hasta is null)::text, ',' order by vigente_hasta nulls last)
             from public.claves_firma where id::text in (current_setting('qtpillo.t29_k1'), current_setting('qtpillo.t29_k2'))),
  current_setting('qtpillo.t29_k1') || ':false,' || current_setting('qtpillo.t29_k2') || ':true',
  'registrar una clave que reemplaza a otra cierra la anterior');
select matches(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
  $$select public.registrar_clave_firma('firma t29 tres', encode(decode(repeat('a5', 32), 'hex'), 'base64'),
                                        current_setting('qtpillo.t29_k1')::uuid)::text$$),
  '^ERROR 22023: clave_ya_cerrada', 'una clave ya cerrada no se reemplaza otra vez');
select matches(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
  $$select public.registrar_clave_firma('firma t29 cuatro', encode(decode(repeat('a6', 32), 'hex'), 'base64'),
                                        gen_random_uuid())::text$$),
  '^ERROR P0002: clave_firma_inexistente', 'reemplazar una clave inexistente falla con P0002');

-- =============================================================================
-- 6. Auditoria sin secretos, legible por la administracion
-- =============================================================================
-- E9
select is((select count(*)::int from public.auditoria_log
            where detalle::text ~ split_part(current_setting('qtpillo.t29_c1'), '|', 3)
               or detalle::text ~ split_part(current_setting('qtpillo.t29_c1_rotada'), '|', 2)), 0,
  'ninguna entrada de auditoria contiene una api key');
select ok((select bool_and(actor_tipo = 'administrador' and actor_id = '29000000-0000-4000-8000-000000000001'
                           and rol = 'administrador' and resultado = 'ok')
             from public.auditoria_log
            where accion in ('cliente_integracion.creado', 'cliente_integracion.rotado', 'cliente_integracion.activo_cambiado',
                             'perfil.borrador_creado', 'perfil.publicado', 'configuracion.publicada', 'clave_firma.registrada')
              and actor_id = '29000000-0000-4000-8000-000000000001'),
  'cada operacion se audita con actor administrador identificado y resultado ok');
select is(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000001',
  format($$select count(*)::text from public.auditoria_log
            where accion like 'cliente_integracion.%%' and cliente_integracion_id = %L$$,
         split_part(current_setting('qtpillo.t29_c1'), '|', 1))),
  '3', 'la administracion lee en auditoria_log la historia del cliente');
select is(pg_temp.como('authenticated', '29000000-0000-4000-8000-000000000003',
  format($$select count(*)::text from public.auditoria_log
            where accion like 'cliente_integracion.%%' and cliente_integracion_id = %L$$,
         split_part(current_setting('qtpillo.t29_c1'), '|', 1))),
  '0', 'un ciudadano no la lee');

select * from finish();
rollback;
