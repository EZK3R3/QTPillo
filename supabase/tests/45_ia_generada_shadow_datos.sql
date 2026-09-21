-- =============================================================================
-- QTPillo · test 45 · datos y gobierno del productor remoto de IA generada
-- Cubre CA8 (CA-pixelguard-ia-generada) · valida lotes 66 y 69
-- La versión de dataset ds-2099-01-v45 es propia del test: no toca ds-2026-09-v1 ni
-- ninguna versión real del proyecto.
-- =============================================================================
begin;
select plan(28);
select ok(exists (select 1 from information_schema.columns where table_name = 'dataset_proveedores_remotos' and column_name = 'destino_base_url'), 'destino HTTPS persiste en la autorización');
select ok(exists (select 1 from information_schema.columns where table_name = 'dataset_proveedores_remotos' and column_name = 'retencion_modo'), 'modo de retención persiste');
select ok(exists (select 1 from information_schema.columns where table_name = 'dataset_muestras' and column_name = 'etiquetas_ia_generada'), 'etiquetas IA generada en dataset_muestras');
select ok(exists (select 1 from information_schema.tables where table_name = 'dataset_proveedores_aceptacion'), 'tabla de aceptación de smoke existe');
select ok(exists (select 1 from information_schema.tables where table_name = 'cache_ia_generada'), 'tabla de caché reproducible existe');
select ok(exists (select 1 from pg_proc where proname = 'autorizar_proveedor_ia_generada'), 'RPC de autorización existe');
select ok(exists (select 1 from pg_proc where proname = 'reservar_transferencia_ia_generada'), 'RPC de reserva existe');
select ok(exists (select 1 from pg_proc where proname = 'cerrar_transferencia_ia_generada'), 'RPC de cierre existe');
select ok(exists (select 1 from pg_proc where proname = 'consultar_cache_ia_generada'), 'RPC de consulta de caché existe');
select ok(exists (select 1 from pg_proc where proname = 'fijar_cache_ia_generada'), 'RPC de fijado de caché existe');
select ok(exists (select 1 from pg_proc where proname = 'consultar_aceptacion_proveedor_ia_generada'), 'RPC de consulta de aceptación existe');
select ok(exists (select 1 from pg_proc where proname = 'transferencias_ia_generadas_abiertas'), 'RPC de transferencias abiertas existe');
select ok(has_function_privilege('qtpillo_worker', 'public.reservar_transferencia_ia_generada(text,text,text,uuid,text,text,text,text,numeric,text[])', 'execute'), 'solo Worker reserva transferencias');
select ok(not has_function_privilege('anon', 'public.reservar_transferencia_ia_generada(text,text,text,uuid,text,text,text,text,numeric,text[])', 'execute'), 'anon no reserva transferencias');
select ok(not has_function_privilege('authenticated', 'public.reservar_transferencia_ia_generada(text,text,text,uuid,text,text,text,text,numeric,text[])', 'execute'), 'authenticated no reserva transferencias');
select ok(not has_function_privilege('service_role', 'public.reservar_transferencia_ia_generada(text,text,text,uuid,text,text,text,text,numeric,text[])', 'execute'), 'service_role no reserva transferencias');
select ok(has_function_privilege('qtpillo_worker', 'public.consultar_aceptacion_proveedor_ia_generada(text,text,text,text)', 'execute'), 'solo Worker consulta la aceptación');
select ok(not has_function_privilege('anon', 'public.consultar_aceptacion_proveedor_ia_generada(text,text,text,text)', 'execute'), 'anon no consulta la aceptación');
select ok(has_function_privilege('qtpillo_worker', 'public.transferencias_ia_generadas_abiertas(text)', 'execute'), 'solo Worker consulta transferencias abiertas');
select ok(not has_function_privilege('anon', 'public.transferencias_ia_generadas_abiertas(text)', 'execute'), 'anon no consulta transferencias abiertas');

insert into public.dataset_versiones (clave, estado, cantidad_objetivo)
values ('ds-2099-01-v45', 'borrador', 45);

select throws_ok(
  $$select public.reservar_transferencia_ia_generada('ds-2099-01-v45','innti-dev','benchmark',null,'innti-dev','innti-dev','innti-dev+prompt:ia-generada.v1','ia-generada.v1',0,array['imagen_original'])$$,
  '22023', 'transferencia_ia_invalida: proveedor_no_autorizado',
  'sin autorización no se reserva ni un byte');

select public.autorizar_proveedor_ia_generada(
  'innti-dev', 'Indicios IA generada', 'https://api.innti.dev', array['imagen_original'],
  'zdr_contrato', 0, '2026-12-31', 0, 30, null);

select throws_ok(
  $$select public.reservar_transferencia_ia_generada('ds-2099-01-v45','innti-dev','benchmark',null,'innti-dev','innti-dev','innti-dev+prompt:ia-generada.v1','ia-generada.v1',0,array['imagen_original'])$$,
  '22023', 'transferencia_ia_invalida: aceptacion_pendiente',
  'sin smoke no hay transferencia de imagen original');

-- El smoke es el bootstrap: reserva sin aceptación previa (exención de contexto).
select ok(not public.consultar_aceptacion_proveedor_ia_generada('innti-dev','innti-dev','innti-dev+prompt:ia-generada.v1','ia-generada.v1'), 'sin aceptación vigente antes del smoke');
select ok(not public.transferencias_ia_generadas_abiertas('ds-2099-01-v45'), 'sin transferencias abiertas al inicio');
select lives_ok(
  $$select public.reservar_transferencia_ia_generada('ds-2099-01-v45','innti-dev','smoke',null,'innti-dev','innti-dev','innti-dev+prompt:ia-generada.v1','ia-generada.v1',0,array['imagen_original'])$$,
  'el smoke reserva sin aceptación previa');
select ok(public.transferencias_ia_generadas_abiertas('ds-2099-01-v45'), 'la transferencia del smoke queda abierta hasta cerrarse');

select public.registrar_aceptacion_proveedor(
  (select id from public.dataset_proveedores_remotos where nombre = 'innti-dev'),
  'innti-dev', 'innti-dev', 'innti-dev+prompt:ia-generada.v1', 'ia-generada.v1',
  repeat('a', 64),
  (select id from public.dataset_transferencias
    where contexto = 'smoke' and resultado = 'iniciada' limit 1));
select ok(public.consultar_aceptacion_proveedor_ia_generada('innti-dev','innti-dev','innti-dev+prompt:ia-generada.v1','ia-generada.v1'), 'la aceptación queda vigente y vinculada a la transferencia del smoke');

select lives_ok(
  $$select public.reservar_transferencia_ia_generada('ds-2099-01-v45','innti-dev','benchmark',null,'innti-dev','innti-dev','innti-dev+prompt:ia-generada.v1','ia-generada.v1',0,array['imagen_original'])$$,
  'con autorización y smoke la reserva procede');

select * from finish();
rollback;
