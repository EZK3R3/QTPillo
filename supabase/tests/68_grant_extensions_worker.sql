-- =============================================================================
-- QTPillo · test 68 · grant del esquema extensions para el worker
-- Cubre HF-worker-grant-extensions · valida lote 90
-- Garantia: qtpillo_worker tiene USAGE del esquema extensions por migracion (no
-- solo dentro de la transaccion de prueba), el cast cliente ::extensions.vector
-- del flujo CA5 se resuelve bajo su rol y la RPC conserva el EXECUTE. Todo
-- revierte.
-- =============================================================================
begin;
select plan(3);

-- Asercion 1, antes de cualquier grant transitorio: mide el ACL que deja la
-- migracion 90. Los tests previos otorgaban USAGE dentro de la transaccion y por
-- eso el remoto quedaba sin el permiso (investigacion del HF).
select ok(has_schema_privilege('qtpillo_worker', 'extensions', 'usage'),
  'qtpillo_worker tiene USAGE del esquema extensions por migracion');

-- Bajo el rol real del worker: el cast del cliente se resuelve. El cambio de rol
-- sigue el patron de 38_embeddings_near_duplicates_perfil.sql; el USAGE que hace
-- resolubles a las funciones pgTAP ya lo trae la migracion.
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
