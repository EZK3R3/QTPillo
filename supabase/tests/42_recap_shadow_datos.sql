-- =============================================================================
-- QTPillo · test 42 · persistencia forward-only de recaptura shadow
-- Cubre CA7 (CA-pixelguard-recaptura) · valida lotes 62 y 63
-- =============================================================================
begin;
select plan(11);
select ok(exists (select 1 from pg_type where typname = 'estado_senal'), 'enum estado_senal existe');
select ok('shadow' = any(enum_range(null::public.estado_senal)::text[]), 'estado shadow está publicado');
select ok(exists (select 1 from information_schema.columns where table_name = 'dataset_muestras' and column_name = 'etiquetas_recaptura'), 'etiquetas cerradas están en dataset_muestras');
select ok(exists (select 1 from pg_proc where proname = 'preparar_benchmark_recaptura'), 'RPC privada de preparación existe');
select ok(has_function_privilege('qtpillo_worker', 'public.preparar_benchmark_recaptura(text,text)', 'execute'), 'solo Worker puede preparar benchmark');
select ok(not has_function_privilege('anon', 'public.preparar_benchmark_recaptura(text,text)', 'execute'), 'anon no prepara benchmark');
select ok(exists (select 1 from pg_proc where proname = 'validar_recaptura_shadow'), 'validador semántico shadow existe');
select ok(has_function_privilege('qtpillo_worker', 'public.registrar_evaluacion_corrida(jsonb)', 'execute'), 'Worker puede registrar evaluación');
select ok(not has_function_privilege('anon', 'public.registrar_evaluacion_corrida(jsonb)', 'execute'), 'anon no registra evaluación');
select ok(exists (select 1 from pg_proc where proname = 'registrar_evaluacion_corrida_v1'), 'implementación histórica de evaluación preservada');
select ok(not has_function_privilege('public', 'public.validar_recaptura_shadow(jsonb)', 'execute'), 'validador interno no queda público');
select * from finish();
rollback;
