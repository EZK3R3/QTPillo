-- =============================================================================
-- QTPillo · seed de DEMO — SOLO LOCAL
-- =============================================================================
-- Este archivo se ejecuta en `supabase db reset` y NUNCA con `db push`.
-- Los catálogos normativos, el catálogo de señales, las configuraciones y el perfil
-- de ejecución NO viven aquí: viven en las migraciones de datos de los lotes 19 a 24,
-- porque tienen que llegar al remoto con `db push` y `--include-seed` no es para
-- producción.
--
-- Contenido: 3 usuarios de desarrollo y 1 reporte demo con su evidencia y su cadena.
-- Las contraseñas son de DESARROLLO y solo existen en la base local.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Tres usuarios de desarrollo
-- -----------------------------------------------------------------------------
do $$
declare
  v_ciudadano  uuid := '11111111-1111-4111-8111-111111111111';
  v_validador  uuid := '22222222-2222-4222-8222-222222222222';
  v_admin      uuid := '33333333-3333-4333-8333-333333333333';
  u            record;
begin
  for u in
    select * from (values
      (v_ciudadano, 'ciudadano@qtpillo.local'),
      (v_validador, 'validador@qtpillo.local'),
      (v_admin,     'admin@qtpillo.local')
    ) as t(id, email)
  loop
    -- Los tokens de texto van como cadena vacía: Auth (GoTrue) los lee como string y,
    -- si son NULL, el inicio de sesión con contraseña responde 500.
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, created_at, updated_at,
      raw_app_meta_data, raw_user_meta_data,
      confirmation_token, recovery_token, email_change_token_new, email_change)
    values (
      '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated',
      u.email, extensions.crypt('qtpillo-dev-2026', extensions.gen_salt('bf')),
      now(), now(), now(),
      '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
      '', '', '', '')
    on conflict (id) do nothing;
  end loop;

  -- El trigger trg_auth_users_perfil ya creó los perfiles con rol ciudadano.
  -- pg_trigger_depth() > 1 no aplica aquí, así que se elevan como owner.
  update public.perfiles set rol = 'validador',     alias = 'val_demo'   where id = v_validador;
  update public.perfiles set rol = 'administrador', alias = 'admin_demo' where id = v_admin;
  update public.perfiles set alias = 'ciudadano_demo'                     where id = v_ciudadano;
end
$$;

-- -----------------------------------------------------------------------------
-- 2. Un reporte demo con una evidencia ficticia y su cadena de custodia
-- -----------------------------------------------------------------------------
do $$
declare
  v_ciudadano uuid := '11111111-1111-4111-8111-111111111111';
  v_reporte   uuid := '44444444-4444-4444-8444-444444444444';
  v_evid      uuid := '55555555-5555-4555-8555-555555555555';
  v_aviso     uuid;
  v_sha       text;
  v_ruta      text;
begin
  if exists (select 1 from public.reportes r where r.id = v_reporte) then
    return;                                   -- idempotencia del seed
  end if;

  select a.id, a.sha256 into v_aviso, v_sha
    from public.avisos_legales a where a.vigente_hasta is null limit 1;

  -- La ruta respeta el patrón <autor_uid>/<reporte_id>/<evidencia_id>.<ext>, que es lo
  -- que valida el CHECK de evidencias.ruta_storage y la política de Storage.
  v_ruta := v_ciudadano::text || '/' || v_reporte::text || '/' || v_evid::text || '.jpg';

  -- reportes_antes_insert exige auth.uid(); en el seed corremos como owner, así que se
  -- pasa el autor explícitamente (el trigger solo lo sobrescribe si hay sesión).
  -- Los eventos reporte_creado y evidencia_recibida los emiten los triggers de
  -- reportes y evidencias; el seed no escribe la cadena a mano.
  insert into public.reportes (
    id, autor_id, ubicacion, precision_gps_m, capturado_en,
    tipo_vehiculo_declarado, descripcion_ciudadano,
    aviso_legal_id, consentimiento_hash, cliente_version, origen_captura)
  values (
    v_reporte, v_ciudadano,
    extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
    8.0, now() - interval '5 minutes',
    'carro', 'Vehículo estacionado sobre el andén frente al parque.',
    v_aviso, v_sha, 'seed-demo/1.0', 'live');

  insert into public.evidencias (
    id, reporte_id, tipo, orden, bucket, ruta_storage, mime, tamano_bytes,
    ancho_px, alto_px, sha256_servidor, hash_cliente)
  values (
    v_evid, v_reporte, 'original', 1, 'evidencias-originales', v_ruta,
    'image/jpeg', 812345, 2048, 1536,
    -- SHA-256 ficticio, pero con el formato exacto que exige el CHECK.
    repeat('a1b2c3d4', 8), repeat('a1b2c3d4', 8));

  -- El análisis v1 nace pendiente en la misma transacción, igual que en producción:
  -- la corrida ES el mensaje de la cola. El trigger encolar_analisis le fija el perfil
  -- de ejecución vigente (sembrado en el lote 24) y emite analisis_encolado.
  insert into public.analisis (reporte_id, version) values (v_reporte, 1);

  raise notice 'QTPillo seed: reporte demo % creado con 1 evidencia y su cadena', v_reporte;
end
$$;
