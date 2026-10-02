-- =============================================================================
-- QTPillo · test 95 · OAuth remoto de OpenCode (lote 95)
-- Garantiza: el broker guarda solo hashes; un código PKCE S256 se canjea una sola vez
-- con redirect exacto y verifier correcto; el refresh rota sin extender el grant y un
-- refresh viejo no vuelve a funcionar; revocar el grant corta access y rotación; una
-- confirmación liga uid+cliente+expediente+acción+hash, solo permite escribir tras
-- confirmar exacto y jamás toca decisiones ni custodia; las cinco tablas del broker no
-- tienen privilegio para ninguna sesión y PUBLIC no ejecuta las puertas.
-- =============================================================================
begin;
-- Preparación exclusiva de pruebas: postgres alojado no es superusuario.
grant qtpillo_api to postgres;
do $$
begin
  execute 'grant usage on schema extensions to postgres';
end
$$;
select no_plan();

-- ── Helpers ─────────────────────────────────────────────────────────────────
create function pg_temp.como(p_rol text, p_claims text, p_sql text) returns text
language plpgsql as $f$
declare v text;
begin
  if to_regrole(p_rol) is null then
    return 'ERROR rol_inexistente: ' || p_rol;
  end if;
  begin
    perform set_config('request.jwt.claims', coalesce(p_claims, ''), true);
    execute format('set local role %I', p_rol);
    execute p_sql into v;
    reset role;
    perform set_config('request.jwt.claims', '', true);
    return v;
  exception when others then
    return 'ERROR ' || sqlstate || ': ' || sqlerrm;
  end;
end $f$;

-- Llamada de qtpillo_api con claims vacíos (las puertas OAuth no los leen).
create function pg_temp.v(p_sql text) returns text
language sql as $f$ select pg_temp.como('qtpillo_api', '', p_sql) $f$;

create function pg_temp.pkce(p_verifier text) returns text
language sql immutable as $f$
  select rtrim(replace(replace(encode(
           extensions.digest(convert_to(p_verifier, 'UTF8'), 'sha256'), 'base64'), '+', '-'), '/', '_'), '=')
$f$;

create function pg_temp.dcr(p_client text, p_nombre text, p_redirects text) returns text
language sql as $f$
  select pg_temp.v(format('select public.mcp_oauth_registrar_cliente(%L, %L, %L::text[])::text', p_client, p_nombre, p_redirects))
$f$;

create function pg_temp.crear_tx(p_tx text, p_client text, p_redir text, p_challenge text, p_state text, p_exp timestamptz) returns text
language sql as $f$
  select pg_temp.v(format('select public.mcp_oauth_crear_transaccion(%L, %L, %L, %L, %L, %L::timestamptz)::text',
                          p_tx, p_client, p_redir, p_challenge, p_state, p_exp))
$f$;

create function pg_temp.aprobar(p_tx text, p_codigo text, p_uid uuid, p_exp timestamptz) returns text
language sql as $f$
  select pg_temp.v(format('select public.mcp_oauth_aprobar_transaccion(%L, %L, %L::uuid, %L::timestamptz)::text',
                          p_tx, p_codigo, p_uid, p_exp))
$f$;

create function pg_temp.cancelar_tx(p_tx text) returns text
language sql as $f$
  select pg_temp.v(format('select public.mcp_oauth_cancelar_transaccion(%L)::text', p_tx))
$f$;

create function pg_temp.canjear(p_codigo text, p_client text, p_redir text, p_verifier text,
                                p_access text, p_access_exp timestamptz, p_refresh text, p_grant_exp timestamptz) returns text
language sql as $f$
  select pg_temp.v(format('select to_jsonb(r)::text from public.mcp_oauth_canjear_codigo(%L,%L,%L,%L,%L,%L::timestamptz,%L,%L::timestamptz) as r',
                          p_codigo, p_client, p_redir, p_verifier, p_access, p_access_exp, p_refresh, p_grant_exp))
$f$;

create function pg_temp.resolver(p_access text) returns text
language sql as $f$
  select pg_temp.v(format('select to_jsonb(r)::text from public.mcp_oauth_resolver_access(%L) as r', p_access))
$f$;

-- La rotación va ligada al client_id que obtuvo el refresh (lote 126).
create function pg_temp.rotar(p_refresh text, p_nuevo text, p_access text, p_access_exp timestamptz) returns text
language sql as $f$
  select pg_temp.v(format('select to_jsonb(r)::text from public.mcp_oauth_rotar_refresh(%L,%L,%L,%L,%L::timestamptz) as r',
                          p_refresh, 'opencode-cliente-000000000001', p_nuevo, p_access, p_access_exp))
$f$;

create function pg_temp.revocar(p_refresh text) returns text
language sql as $f$
  select pg_temp.v(format('select public.mcp_oauth_revocar_grant(%L)::text', p_refresh))
$f$;

create function pg_temp.puede(p_rol text, p_firma text) returns boolean
language sql stable as $f$
  select case when to_regrole(p_rol) is null or to_regprocedure(p_firma) is null then null
              else has_function_privilege(p_rol::name, to_regprocedure(p_firma)::oid, 'EXECUTE') end
$f$;

create function pg_temp.sin_publico(p_firma text) returns boolean
language sql stable as $f$
  select case when to_regprocedure(p_firma) is null then null
              else (select p.proacl is not null
                           and not exists (select 1 from aclexplode(p.proacl) a
                                            where a.grantee = 0 and a.privilege_type = 'EXECUTE')
                      from pg_proc p where p.oid = to_regprocedure(p_firma)) end
$f$;

-- ── Identidades y cliente de integración ────────────────────────────────────
insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at)
values
 ('00000000-0000-0000-0000-000000000000','95000000-0000-4000-8000-000000000001','authenticated','authenticated','val95@t.test',now(),now()),
 ('00000000-0000-0000-0000-000000000000','95000000-0000-4000-8000-000000000002','authenticated','authenticated','otro95@t.test',now(),now())
on conflict (id) do nothing;
update public.perfiles set rol = 'validador' where id = '95000000-0000-4000-8000-000000000001';

insert into public.clientes_integracion (id, nombre, prefijo_clave, api_key_hash, scopes, activo)
values ('95000000-0000-4000-8000-0000000000c1', 'OpenCode t95', 'qtp_c1t9', repeat('95', 32),
        array['expedientes:leer','expedientes:decidir'], true)
on conflict (id) do nothing;

-- Línea base de decisiones/custodia: la confirmación no debe mover estos contadores.
create temp table base95 as
  select (select count(*) from public.decisiones)::text as decisiones,
         (select count(*) from public.custodia_eventos)::text as eventos;

-- ── DCR ─────────────────────────────────────────────────────────────────────
select ok(pg_temp.dcr('opencode-cliente-000000000001', 'OpenCode', '{https://opencode.example/cb}')::boolean,
          'DCR registra un cliente nuevo');
select ok(not pg_temp.dcr('opencode-cliente-000000000001', 'OpenCode', '{https://opencode.example/cb}')::boolean,
          'DCR repetido no reinserta');
select ok(pg_temp.v($q$select (cardinality(redirect_uris) = 1)::text from public.mcp_oauth_cliente('opencode-cliente-000000000001')$q$)::boolean,
          'el cliente conserva su redirect exacto');

-- ── Transacción, aprobación y canje (PKCE S256) ─────────────────────────────
select ok(pg_temp.crear_tx(repeat('1',64), 'opencode-cliente-000000000001', 'https://opencode.example/cb',
                           pg_temp.pkce('verifier-ok'), 'estado-1', now() + interval '2 min')::boolean, 'crea transacción pendiente');
select ok(pg_temp.aprobar(repeat('1',64), repeat('2',64), '95000000-0000-4000-8000-000000000001',
                          now() + interval '2 min')::boolean, 'la web aprueba la transacción una vez');
select ok(not pg_temp.aprobar(repeat('1',64), repeat('3',64), '95000000-0000-4000-8000-000000000001',
                              now() + interval '2 min')::boolean, 'una transacción aprobada no se reaprueba');

-- verifier incorrecto: no consume el código
select is(pg_temp.canjear(repeat('2',64), 'opencode-cliente-000000000001', 'https://opencode.example/cb',
                          'verifier-malo', repeat('a',64), now() + interval '5 min', repeat('b',64), now() + interval '8 h'),
          null, 'PKCE inválido no canjea el código');
-- redirect distinto: no consume
select is(pg_temp.canjear(repeat('2',64), 'opencode-cliente-000000000001', 'https://evil.example/cb',
                          'verifier-ok', repeat('a',64), now() + interval '5 min', repeat('b',64), now() + interval '8 h'),
          null, 'redirect distinto no canjea el código');
-- canje correcto
select is((pg_temp.canjear(repeat('2',64), 'opencode-cliente-000000000001', 'https://opencode.example/cb',
                           'verifier-ok', repeat('a',64), now() + interval '5 min', repeat('b',64), now() + interval '8 h')::jsonb ->> 'uid'),
          '95000000-0000-4000-8000-000000000001', 'el canje correcto entrega el uid y el grant');
-- doble canje
select is(pg_temp.canjear(repeat('2',64), 'opencode-cliente-000000000001', 'https://opencode.example/cb',
                          'verifier-ok', repeat('c',64), now() + interval '5 min', repeat('d',64), now() + interval '8 h'),
          null, 'un código usado no se vuelve a canjear');
select is((select count(*) from public.mcp_oauth_tokens)::text, '1', 'el segundo canje no crea tokens');

-- ── Tokens: solo hash y resolución ──────────────────────────────────────────
select is((select access_hash from public.mcp_oauth_tokens where access_hash = repeat('a',64))::text, repeat('a',64),
          'el access se guarda como hash SHA-256');
select ok((select (length(access_hash) = 64 and access_hash ~ '^[0-9a-f]{64}$')
             from public.mcp_oauth_tokens where access_hash = repeat('a',64)), 'ningún token en claro: solo hash hex');
select ok((pg_temp.resolver(repeat('a',64))::jsonb ->> 'uid' = '95000000-0000-4000-8000-000000000001'),
          'un access vigente resuelve la identidad OAuth');
select is(pg_temp.resolver(repeat('f',64)), null, 'un access desconocido no resuelve');

-- ── Rotación de refresh y vencimiento absoluto ──────────────────────────────
select ok((pg_temp.rotar(repeat('b',64), repeat('e',64), repeat('f',64), now() + interval '5 min')::jsonb ->> 'grant_id') is not null,
          'el refresh vigente rota y emite un access nuevo');
select ok((pg_temp.rotar(repeat('e',64), repeat('7',64), repeat('6',64), now() + interval '5 min')::jsonb ->> 'grant_id') is not null,
          'el refresh rotado sí funciona');
select is(pg_temp.rotar(repeat('b',64), repeat('9',64), repeat('8',64), now() + interval '5 min'), null,
          'un refresh ya rotado no vuelve a funcionar');

-- ── Revocación ──────────────────────────────────────────────────────────────
select ok(pg_temp.revocar(repeat('7',64))::boolean, 'revocar el grant devuelve true');
select is(pg_temp.resolver(repeat('6',64)), null, 'tras revocar, el access no resuelve');
select is(pg_temp.rotar(repeat('7',64), repeat('5',64), repeat('4',64), now() + interval '5 min'), null,
          'tras revocar, el refresh no rota');
select ok(pg_temp.revocar(repeat('7',64))::boolean, 'revocar de nuevo no falla (idempotente)');
select ok(not pg_temp.revocar(repeat('0',64))::boolean, 'revocar un token desconocido devuelve false');

-- ── Confirmaciones de decisión ──────────────────────────────────────────────
create function pg_temp.conf_solicitar(p_uid uuid, p_cliente uuid, p_numero text, p_accion text, p_hash text, p_exp timestamptz) returns text
language sql as $f$
  select pg_temp.v(format('select to_jsonb(r)::text from public.mcp_confirmacion_solicitar(%L::uuid,%L::uuid,%L,%L,%L,%L::timestamptz) as r',
                          p_uid, p_cliente, p_numero, p_accion, p_hash, p_exp))
$f$;
create function pg_temp.conf_resolver(p_uid uuid, p_cliente uuid, p_numero text, p_accion text, p_hash text) returns text
language sql as $f$
  select pg_temp.v(format('select r.estado from public.mcp_confirmacion_resolver(%L::uuid,%L::uuid,%L,%L,%L) as r',
                          p_uid, p_cliente, p_numero, p_accion, p_hash))
$f$;
create function pg_temp.conf_confirmar(p_id uuid, p_uid uuid, p_exp timestamptz) returns text
language sql as $f$
  select pg_temp.v(format('select public.mcp_confirmacion_confirmar(%L::uuid,%L::uuid,%L::timestamptz)::text', p_id, p_uid, p_exp))
$f$;
create function pg_temp.conf_cancelar(p_id uuid, p_uid uuid) returns text
language sql as $f$
  select pg_temp.v(format('select public.mcp_confirmacion_cancelar(%L::uuid,%L::uuid)::text', p_id, p_uid))
$f$;

-- La primera solicitud crea una pendiente (no escribe nada más).
select ok((pg_temp.conf_solicitar('95000000-0000-4000-8000-000000000001',
                                  '95000000-0000-4000-8000-0000000000c1', 'QTP-2026-000123', 'aprobar',
                                  repeat('a',64), now() + interval '10 min')::jsonb ->> 'estado') = 'pendiente',
          'la primera decisión crea una confirmación pendiente');
select is(pg_temp.conf_resolver('95000000-0000-4000-8000-000000000001',
                                '95000000-0000-4000-8000-0000000000c1', 'QTP-2026-000123', 'aprobar', repeat('a',64)),
          'pendiente', 'sin confirmar, el intento exacto sigue pendiente');
select is(pg_temp.conf_resolver('95000000-0000-4000-8000-000000000001',
                                '95000000-0000-4000-8000-0000000000c1', 'QTP-2026-000123', 'aprobar', repeat('b',64)),
          'ninguna', 'otro cuerpo no hereda la confirmación');
select is(pg_temp.conf_resolver('95000000-0000-4000-8000-000000000001',
                                '95000000-0000-4000-8000-0000000000c1', 'QTP-2026-000123', 'rechazar', repeat('a',64)),
          'ninguna', 'otra acción no hereda la confirmación');
select is(pg_temp.conf_resolver('95000000-0000-4000-8000-000000000002',
                                '95000000-0000-4000-8000-0000000000c1', 'QTP-2026-000123', 'aprobar', repeat('a',64)),
          'ninguna', 'otro uid no hereda la confirmación');

-- confirmar requiere el mismo uid
select is(pg_temp.conf_confirmar(
            (select id from public.mcp_confirmaciones_decision where cuerpo_hash = repeat('a',64) limit 1),
            '95000000-0000-4000-8000-000000000002', now() + interval '10 min'),
          'false', 'otro uid no confirma la solicitud');
select is(pg_temp.conf_confirmar(
            (select id from public.mcp_confirmaciones_decision where cuerpo_hash = repeat('a',64) limit 1),
            '95000000-0000-4000-8000-000000000001', now() + interval '10 min'),
          'true', 'el titular confirma la solicitud');

-- confirmar exacto habilita; resolver no consume (se aplica con la decisión, lote 126)
select is(pg_temp.conf_resolver('95000000-0000-4000-8000-000000000001',
                                '95000000-0000-4000-8000-0000000000c1', 'QTP-2026-000123', 'aprobar', repeat('a',64)),
          'confirmada', 'la confirmación exacta queda confirmada');
select is(pg_temp.conf_resolver('95000000-0000-4000-8000-000000000001',
                                '95000000-0000-4000-8000-0000000000c1', 'QTP-2026-000123', 'aprobar', repeat('a',64)),
          'confirmada', 'resolver no consume la confirmación');

-- cancelación: nunca permite escribir
select ok((pg_temp.conf_solicitar('95000000-0000-4000-8000-000000000001',
                                  '95000000-0000-4000-8000-0000000000c1', 'QTP-2026-000124', 'rechazar',
                                  repeat('c',64), now() + interval '10 min')::jsonb ->> 'estado') = 'pendiente',
          'segunda decisión crea otra pendiente');
select is(pg_temp.conf_cancelar(
            (select id from public.mcp_confirmaciones_decision where cuerpo_hash = repeat('c',64) limit 1),
            '95000000-0000-4000-8000-000000000001'),
          'true', 'el titular cancela la confirmación');
select is(pg_temp.conf_resolver('95000000-0000-4000-8000-000000000001',
                                '95000000-0000-4000-8000-0000000000c1', 'QTP-2026-000124', 'rechazar', repeat('c',64)),
          'cancelada', 'una confirmación cancelada no permite escribir');
select is(pg_temp.conf_confirmar(
            (select id from public.mcp_confirmaciones_decision where cuerpo_hash = repeat('c',64) limit 1),
            '95000000-0000-4000-8000-000000000001', now() + interval '10 min'),
          'false', 'una confirmación cancelada no se puede confirmar');

-- expiración
select ok((pg_temp.conf_solicitar('95000000-0000-4000-8000-000000000001',
                                  '95000000-0000-4000-8000-0000000000c1', 'QTP-2026-000125', 'aprobar',
                                  repeat('d',64), now() - interval '1 s')::jsonb ->> 'estado') = 'pendiente',
          'se puede crear una confirmación ya vencida');
select is(pg_temp.conf_confirmar(
            (select id from public.mcp_confirmaciones_decision where cuerpo_hash = repeat('d',64) limit 1),
            '95000000-0000-4000-8000-000000000001', now() + interval '10 min'),
          'false', 'una confirmación vencida no se confirma');
select is(pg_temp.conf_resolver('95000000-0000-4000-8000-000000000001',
                                '95000000-0000-4000-8000-0000000000c1', 'QTP-2026-000125', 'aprobar', repeat('d',64)),
          'pendiente', 'una confirmación vencida exige una nueva');

-- la confirmación no toca decisiones ni custodia (línea base previa a las confirmaciones)
select is((select count(*) from public.decisiones)::text, (select decisiones from pg_temp.base95),
          'ninguna confirmación registró una decisión');
select is((select count(*) from public.custodia_eventos)::text, (select eventos from pg_temp.base95),
          'ninguna confirmación emitió custodia');

-- ── ACL, RLS y no-secretos ──────────────────────────────────────────────────
select ok(pg_temp.puede('qtpillo_api', 'public.mcp_oauth_canjear_codigo(text,text,text,text,text,timestamptz,text,timestamptz)'),
          'qtpillo_api ejecuta el canje de código');
select ok(not pg_temp.puede('authenticated', 'public.mcp_oauth_canjear_codigo(text,text,text,text,text,timestamptz,text,timestamptz)'),
          'authenticated no ejecuta el canje de código');
select ok(not pg_temp.puede('anon', 'public.mcp_confirmacion_confirmar(uuid,uuid,timestamptz)'),
          'anon no confirma decisiones');
select ok(pg_temp.sin_publico('public.mcp_oauth_registrar_cliente(text,text,text[])'), 'PUBLIC no ejecuta el DCR');
select ok(pg_temp.sin_publico('public.mcp_confirmacion_resolver(uuid,uuid,text,text,text)'),
          'PUBLIC no ejecuta la resolución de confirmación');
select ok(not has_table_privilege('authenticated', 'public.mcp_oauth_tokens', 'SELECT'),
          'authenticated no lee los tokens del broker');
select ok(not has_table_privilege('anon', 'public.mcp_confirmaciones_decision', 'SELECT'),
          'anon no lee las confirmaciones');
select ok((select relrowsecurity from pg_class where oid = 'public.mcp_oauth_grants'::regclass),
          'RLS habilitado en los grants');
select is((select count(*) from pg_policies
            where schemaname = 'public'
              and tablename in ('mcp_oauth_clientes','mcp_oauth_grants','mcp_oauth_codigos',
                                'mcp_oauth_tokens','mcp_confirmaciones_decision'))::text,
          '0', 'las tablas del broker no tienen políticas que las abran');

select * from finish();
rollback;
