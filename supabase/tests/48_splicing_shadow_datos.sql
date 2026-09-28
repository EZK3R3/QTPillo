-- =============================================================================
-- QTPillo · test 48 · datos y gobierno del productor local de splicing
-- Cubre CA9 (CA-pixelguard-splicing-copy-move) · valida lote 70
-- La versión de dataset ds-2099-01-v48 es propia del test: no toca ds-2026-09-v1 ni
-- ninguna versión real del proyecto.
-- =============================================================================
begin;
select plan(24);
select ok(exists (select 1 from information_schema.columns where table_name = 'dataset_muestras' and column_name = 'etiquetas_splicing'), 'etiquetas splicing en dataset_muestras');
select ok(exists (select 1 from pg_constraint where conname = 'dataset_etiquetas_splicing_esquema'), 'check cerrado de etiquetas splicing');
select ok(exists (select 1 from public.modelos_ia where clave = 'splicing-catnet' and version = '331b8059c3f55efec1d9075de79dd153413f2061'), 'CAT-Net fija la revisión autorizada');
select ok((select (parametros ->> 'autorizacion_operativa')::boolean from public.modelos_ia where clave = 'splicing-catnet'), 'CAT-Net autorizado a operar en shadow (registro del lote 104)');
select ok((select (parametros ->> 'pesos_clave') = 'CAT_full_v2' from public.modelos_ia where clave = 'splicing-catnet'), 'pesos lógicos CAT_full_v2');
select ok((select activo = false from public.modelos_ia where clave = 'splicing-trufor'), 'TruFor queda inactivo por licencia');
select ok(exists (select 1 from pg_proc where proname = 'autorizar_proveedor_splicing'), 'RPC de autorización existe');
select ok(exists (select 1 from pg_proc where proname = 'reservar_transferencia_splicing'), 'RPC de reserva existe');
select ok(exists (select 1 from pg_proc where proname = 'cerrar_transferencia_splicing'), 'RPC de cierre existe');
select ok(exists (select 1 from pg_proc where proname = 'consultar_aceptacion_proveedor_splicing'), 'RPC de consulta de aceptación existe');
select ok(exists (select 1 from pg_proc where proname = 'transferencias_splicing_abiertas'), 'RPC de transferencias abiertas existe');
select ok(has_function_privilege('qtpillo_worker', 'public.reservar_transferencia_splicing(text,text,text,uuid,text,text,text,text,numeric,text[])', 'execute'), 'solo Worker reserva transferencias');
select ok(not has_function_privilege('anon', 'public.reservar_transferencia_splicing(text,text,text,uuid,text,text,text,text,numeric,text[])', 'execute'), 'anon no reserva transferencias');
select ok(not has_function_privilege('authenticated', 'public.reservar_transferencia_splicing(text,text,text,uuid,text,text,text,text,numeric,text[])', 'execute'), 'authenticated no reserva transferencias');
select ok(not has_function_privilege('service_role', 'public.reservar_transferencia_splicing(text,text,text,uuid,text,text,text,text,numeric,text[])', 'execute'), 'service_role no reserva transferencias');
select ok(not exists (select 1 from public.dataset_proveedores_remotos where nombre = 'turbolens' and autorizado), 'TurboLens no se siembra autorizado');

insert into public.dataset_versiones (clave, estado, cantidad_objetivo)
values ('ds-2099-01-v48', 'borrador', 45)
on conflict (clave) do nothing;

select throws_ok(
  $$select public.reservar_transferencia_splicing('ds-2099-01-v48','turbolens','benchmark',null,'turbolens','turbolens','v1','p1',0,array['imagen_original'])$$,
  '22023', 'transferencia_splicing_invalida: proveedor_no_autorizado',
  'sin autorización no se reserva ni un byte');

select public.autorizar_proveedor_splicing(
  'turbolens', 'Detección remota de manipulación local', 'https://api.turbolens.example',
  array['imagen_original'], 'zdr_contrato', 0, '2026-12-31', 0, 30, null);

select throws_ok(
  $$select public.reservar_transferencia_splicing('ds-2099-01-v48','turbolens','benchmark',null,'turbolens','turbolens','v1','p1',0,array['imagen_original'])$$,
  '22023', 'transferencia_splicing_invalida: aceptacion_pendiente',
  'sin smoke no hay transferencia de imagen original');

select throws_ok(
  $$select public.reservar_transferencia_splicing('ds-2099-01-v48','turbolens','corrida',null,'turbolens','turbolens','v1','p1',0,array['imagen_original'])$$,
  '22023', 'transferencia_splicing_invalida: contexto_no_habilitado',
  'el contexto productivo corrida no se habilita');

select ok(not public.consultar_aceptacion_proveedor_splicing('turbolens','turbolens','v1','p1'), 'sin aceptación vigente antes del smoke');

select lives_ok(
  $$select public.reservar_transferencia_splicing('ds-2099-01-v48','turbolens','smoke',null,'turbolens','turbolens','v1','p1',0,array['imagen_original'])$$,
  'el smoke reserva sin aceptación previa');

select ok(public.transferencias_splicing_abiertas('ds-2099-01-v48'), 'la transferencia del smoke queda abierta');

select public.registrar_aceptacion_proveedor_splicing(
  (select id from public.dataset_proveedores_remotos where nombre = 'turbolens'),
  'turbolens', 'turbolens', 'v1', 'p1', repeat('a', 64),
  (select id from public.dataset_transferencias where contexto = 'smoke' and resultado = 'iniciada' limit 1));

select ok(public.consultar_aceptacion_proveedor_splicing('turbolens','turbolens','v1','p1'), 'la aceptación queda vigente');
select lives_ok(
  $$select public.reservar_transferencia_splicing('ds-2099-01-v48','turbolens','benchmark',null,'turbolens','turbolens','v1','p1',0,array['imagen_original'])$$,
  'con autorización y smoke la reserva procede');

select * from finish();
rollback;
