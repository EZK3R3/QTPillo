-- =============================================================================
-- QTPillo · test 68 · grant del esquema extensions para el worker
-- Valida la migracion 20260928000100_90_grant_extensions_worker
-- Garantia: qtpillo_worker tiene USAGE del esquema extensions por migracion, el cast
-- cliente ::extensions.vector del flujo de embeddings se resuelve bajo su rol y la RPC
-- antifraude.fijar_embedding_ca5 conserva su EXECUTE. Todo revierte.
-- =============================================================================
begin;
select plan(3);

-- La asercion 1 va antes de cualquier cambio de rol o grant de la prueba: mide el ACL
-- que deja la migracion, no uno concedido dentro de esta transaccion.
select ok(has_schema_privilege('qtpillo_worker', 'extensions', 'usage'),
  'qtpillo_worker tiene USAGE del esquema extensions por migracion');

-- Bajo el rol real del worker el cast del cliente se resuelve. La membresia que permite
-- el set role es la del patron de las demas pruebas; el USAGE que hace resolubles las
-- funciones pgTAP lo trae la migracion.
grant qtpillo_worker to postgres;
set local role qtpillo_worker;
select lives_ok($$select null::extensions.vector;$$,
  'el cast ::extensions.vector se resuelve bajo el rol qtpillo_worker');
reset role;

select ok(has_function_privilege('qtpillo_worker',
    'antifraude.fijar_embedding_ca5(uuid,uuid,uuid,text,extensions.vector)', 'execute'),
  'qtpillo_worker conserva EXECUTE sobre antifraude.fijar_embedding_ca5');

select * from finish();
rollback;
