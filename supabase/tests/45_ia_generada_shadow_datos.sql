-- =============================================================================
-- QTPillo · test 45 · datos y gobierno del productor remoto de IA generada
-- Cubre CA8 (CA-pixelguard-ia-generada) · valida lotes 66 y 69
-- La prueba es autocontenida: la versión de dataset ds-2099-01-v45, el proveedor
-- proveedor-t45 y la combinación servicio/modelo/revisión/prompt *-t45 son suyos, de modo
-- que ninguna autorización, aceptación ni transferencia del proyecto (por ejemplo las de
-- innti-dev) cambia su precondición; la fija y la comprueba dentro de su transacción, y
-- la aceptación se vincula a la transferencia que la propia prueba reservó.
-- =============================================================================
begin;
select plan(31);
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

-- Precondición propia: el proveedor y la combinación de la prueba no existen todavía.
select is((select count(*)::int from public.dataset_proveedores_remotos where nombre = 'proveedor-t45'), 0,
  'precondición: proveedor-t45 no existe antes de la prueba');
select is((select count(*)::int from public.dataset_proveedores_aceptacion
            where servicio = 'servicio-t45' and modelo = 'modelo-t45'), 0,
  'precondición: ninguna aceptación de la combinación de la prueba');

select throws_ok(
  $$select public.reservar_transferencia_ia_generada('ds-2099-01-v45','proveedor-t45','benchmark',null,'servicio-t45','modelo-t45','modelo-t45+prompt:t45.v1','t45.v1',0,array['imagen_original'])$$,
  '22023', 'transferencia_ia_invalida: proveedor_no_autorizado',
  'sin autorización no se reserva ni un byte');

select public.autorizar_proveedor_ia_generada(
  'proveedor-t45', 'Indicios IA generada (prueba 45)', 'https://proveedor-t45.test', array['imagen_original'],
  'zdr_contrato', 0, (current_date + 30), 0, 30, null);

select throws_ok(
  $$select public.reservar_transferencia_ia_generada('ds-2099-01-v45','proveedor-t45','benchmark',null,'servicio-t45','modelo-t45','modelo-t45+prompt:t45.v1','t45.v1',0,array['imagen_original'])$$,
  '22023', 'transferencia_ia_invalida: aceptacion_pendiente',
  'sin smoke no hay transferencia de imagen original');

-- El smoke es el bootstrap: reserva sin aceptación previa (exención de contexto).
select ok(not public.consultar_aceptacion_proveedor_ia_generada('servicio-t45','modelo-t45','modelo-t45+prompt:t45.v1','t45.v1'), 'sin aceptación vigente antes del smoke');
select ok(not public.transferencias_ia_generadas_abiertas('ds-2099-01-v45'), 'sin transferencias abiertas al inicio');
do $$ begin
  perform set_config('qtpillo.t45_smoke',
    public.reservar_transferencia_ia_generada('ds-2099-01-v45','proveedor-t45','smoke',null,'servicio-t45','modelo-t45','modelo-t45+prompt:t45.v1','t45.v1',0,array['imagen_original'])::text,
    true);
end $$;
select is((select contexto || '|' || resultado from public.dataset_transferencias
            where id::text = current_setting('qtpillo.t45_smoke')),
  'smoke|iniciada', 'el smoke reserva sin aceptación previa');
select ok(public.transferencias_ia_generadas_abiertas('ds-2099-01-v45'), 'la transferencia del smoke queda abierta hasta cerrarse');

select public.registrar_aceptacion_proveedor(
  (select id from public.dataset_proveedores_remotos where nombre = 'proveedor-t45'),
  'servicio-t45', 'modelo-t45', 'modelo-t45+prompt:t45.v1', 't45.v1',
  repeat('a', 64), current_setting('qtpillo.t45_smoke')::uuid);
select ok(public.consultar_aceptacion_proveedor_ia_generada('servicio-t45','modelo-t45','modelo-t45+prompt:t45.v1','t45.v1'), 'la aceptación queda vigente');
select is((select transferencia_id::text from public.dataset_proveedores_aceptacion
            where servicio = 'servicio-t45' and modelo = 'modelo-t45'),
  current_setting('qtpillo.t45_smoke'), 'y vinculada a la transferencia del smoke de esta prueba');

select lives_ok(
  $$select public.reservar_transferencia_ia_generada('ds-2099-01-v45','proveedor-t45','benchmark',null,'servicio-t45','modelo-t45','modelo-t45+prompt:t45.v1','t45.v1',0,array['imagen_original'])$$,
  'con autorización y smoke la reserva procede');

select * from finish();
rollback;
