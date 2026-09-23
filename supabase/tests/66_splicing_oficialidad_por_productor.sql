-- =============================================================================
-- QTPillo · test 66 · oficialidad por productor del benchmark de splicing
-- Cubre la migracion forward 88: regla por productor y RPC de preparacion · valida lote 88
-- Garantia: la exclusion de gobernanza queda visible y no bloquea al productor
-- principal, la operativa si lo bloquea, y la RPC preparar_benchmark_splicing devuelve
-- el corpus autorizado con su anotacion solo al worker
-- =============================================================================
begin;
select plan(11);
-- Corpus sintetico propio del test: no toca versiones reales.
update public.dataset_versiones set estado = 'retirado', retirado_en = now() where estado = 'activo';
insert into public.dataset_versiones
  (id, clave, estado, validado_en, activado_en, dataset_hash, cantidad_objetivo)
values ('66000000-0000-4000-8000-000000000001', 'ds-2099-66-v1', 'activo', now(), now(), repeat('a',64), 6);
insert into public.dataset_muestras
  (nombre_archivo, categoria, licencia, sha256, ruta_storage, dataset_version, split, etiquetas_splicing)
values
  ('a.jpg','autentica','CC-BY-4.0', repeat('1',64), repeat('1',64), 'ds-2099-66-v1','train', null),
  ('r.jpg','recaptura','CC-BY-4.0', repeat('2',64), repeat('2',64), 'ds-2099-66-v1','valid', null),
  ('e.jpg','editada','CC-BY-4.0',   repeat('3',64), repeat('3',64), 'ds-2099-66-v1','test', '{"tipo":"splicing","metodo":"splicing-controlado.v1","semilla":0,"zona":{"x":0.1,"y":0.1,"ancho":0.2,"alto":0.2},"variante":"sin_variante","origen_dato":"real"}'::jsonb),
  ('i.jpg','ia_generada','CC-BY-4.0', repeat('4',64), repeat('4',64), 'ds-2099-66-v1','train', null),
  ('d.jpg','duplicada','CC-BY-4.0', repeat('5',64), repeat('5',64), 'ds-2099-66-v1','valid', null),
  ('x.jpg','adversarial','CC-BY-4.0', repeat('6',64), repeat('6',64), 'ds-2099-66-v1','test', null);
insert into public.dataset_distribucion
  (version_id, categoria, cantidad_declarada, cantidad_encontrada, cantidad_valida, cantidad_excluida)
values
  ('66000000-0000-4000-8000-000000000001','autentica',1,1,1,0),
  ('66000000-0000-4000-8000-000000000001','recaptura',1,1,1,0),
  ('66000000-0000-4000-8000-000000000001','editada',1,1,1,0),
  ('66000000-0000-4000-8000-000000000001','ia_generada',1,1,1,0),
  ('66000000-0000-4000-8000-000000000001','duplicada',1,1,1,0),
  ('66000000-0000-4000-8000-000000000001','adversarial',1,1,1,0);

select ok(to_regprocedure('public.preparar_benchmark_splicing(text,text)') is not null, 'RPC preparar_benchmark_splicing presente');
select ok(has_function_privilege('qtpillo_worker', 'public.preparar_benchmark_splicing(text,text)', 'execute'), 'solo el worker prepara el benchmark de splicing');
select ok(not has_function_privilege('anon', 'public.preparar_benchmark_splicing(text,text)', 'execute'), 'anon no prepara el benchmark de splicing');
select ok(not has_function_privilege('authenticated', 'public.preparar_benchmark_splicing(text,text)', 'execute'), 'authenticated no prepara el benchmark de splicing');
select ok(not has_function_privilege('service_role', 'public.preparar_benchmark_splicing(text,text)', 'execute'), 'service_role no prepara el benchmark de splicing');
select ok(to_regprocedure('public.validar_splicing_shadow(jsonb)') is not null, 'el validador CA9 sigue presente tras la correccion');
select is((public.dataset_estado_corpus('66000000-0000-4000-8000-000000000001'))->>'estado', 'listo', 'el corpus sintetico queda listo');
select is((select count(*)::int from public.preparar_benchmark_splicing('ds-2099-66-v1','test') where categoria = 'editada' and etiquetas_splicing ->> 'tipo' = 'splicing'), 1, 'la RPC devuelve la editada anotada de la particion test');
select lives_ok($$select public.validar_splicing_shadow('{"dataset":{"version":"ds-2099-66-v1","hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","particion":"test","semilla":0},"resultados":{"splicing_shadow":{"servicio":"splicing-catnet","revision":"331b8059c3f55efec1d9075de79dd153413f2061","revision_pesos_sha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","modo":"shadow","origen_dato":"real","corte_evaluacion":0.5,"resultados":[{"candidato":"splicing-catnet","tipo":"local","corte_evaluacion":0.5,"tp":1,"tn":1,"fp":0,"fn":0,"abstenciones":0,"no_evaluables":0,"fallos":0,"costo_usd":0,"volumen_bytes":0,"latencias_ms":{"p50":1,"p95":2}}],"variantes":[],"localizacion":{"muestras_con_mapa":1,"muestras_con_zona":1,"cobertura_mapa":1.0,"iou_media":0.8,"iou_p50":0.8},"oficialidad":"oficial","causas_no_oficialidad":[],"candidatos_excluidos":[{"candidato":"turbolens","causa":"autorizacion_ausente"},{"candidato":"splicing-trufor","causa":"licencia_no_aprobada"}]}}}'::json::jsonb)$$, 'oficial con exclusiones de gobernanza es aceptado');
select throws_ok($$select public.validar_splicing_shadow('{"dataset":{"version":"ds-2099-66-v1","hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","particion":"test","semilla":0},"resultados":{"splicing_shadow":{"servicio":"splicing-catnet","revision":"331b8059c3f55efec1d9075de79dd153413f2061","revision_pesos_sha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","modo":"shadow","origen_dato":"real","corte_evaluacion":0.5,"resultados":[{"candidato":"splicing-catnet","tipo":"local","corte_evaluacion":0.5,"tp":1,"tn":1,"fp":0,"fn":0,"abstenciones":0,"no_evaluables":0,"fallos":0,"costo_usd":0,"volumen_bytes":0,"latencias_ms":{"p50":1,"p95":2}}],"variantes":[],"localizacion":{"muestras_con_mapa":1,"muestras_con_zona":1,"cobertura_mapa":1.0,"iou_media":0.8,"iou_p50":0.8},"oficialidad":"oficial","causas_no_oficialidad":[],"candidatos_excluidos":[{"candidato":"turbolens","causa":"adaptador_no_disponible"}]}}}'::json::jsonb)$$, '22023', 'splicing_shadow_invalido: oficialidad no respaldada por metadata', 'oficial con exclusion operativa es rechazado');
select throws_ok($$select public.validar_splicing_shadow('{"dataset":{"version":"ds-2099-66-v1","hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","particion":"test","semilla":0},"resultados":{"splicing_shadow":{"servicio":"splicing-catnet","revision":"331b8059c3f55efec1d9075de79dd153413f2061","revision_pesos_sha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","modo":"shadow","origen_dato":"real","corte_evaluacion":0.5,"resultados":[{"candidato":"splicing-catnet","tipo":"local","corte_evaluacion":0.5,"tp":1,"tn":1,"fp":0,"fn":0,"abstenciones":0,"no_evaluables":0,"fallos":0,"costo_usd":0,"volumen_bytes":0,"latencias_ms":{"p50":1,"p95":2}}],"variantes":[],"localizacion":{"muestras_con_mapa":1,"muestras_con_zona":1,"cobertura_mapa":1.0,"iou_media":0.8,"iou_p50":0.8},"oficialidad":"oficial","causas_no_oficialidad":["origen_no_real"],"candidatos_excluidos":[]}}}'::json::jsonb)$$, '22023', 'splicing_shadow_invalido: oficialidad no respaldada por metadata', 'oficial con causas no vacias es rechazado');
select * from finish();
rollback;
