-- =============================================================================
-- QTPillo · test 39 · guardia de activación y rollback de precondición
-- =============================================================================
begin;
select * from no_plan();

select lives_ok(
  $$select antifraude.validar_activacion_ca5()$$,
  'la activación publicada satisface la guardia completa');
select ok((select count(*) = 1 from public.configuraciones
  where clave='pipeline' and version=5 and vigente_hasta is null),
  'v5 permanece vigente después de la guardia');
select ok((select count(*) = 1 from public.modelos_ia
  where clave='embedding-dinov2-base-f9e44c8'
    and nombre='facebook/dinov2-base' and proveedor='Meta'
    and tipo='embedding'::public.tipo_modelo
    and version='f9e44c814b77203eaa57a6bdbbd535f21ede1415'
    and dimension_embedding=768 and licencia='Apache-2.0'
    and parametros = '{"dispositivo":"cpu","indice":"hnsw","m":16,"ef_construction":64,"resolucion_entrada":224,"preprocesamiento":{"rgb":true,"resize_lado_corto":256,"crop":224,"interpolacion":"bicubica","escala":0.00392156862745098,"mean":[0.485,0.456,0.406],"std":[0.229,0.224,0.225]},"pooling":"cls","dtype":"float32","normalizacion":"l2"}'::jsonb),
  'la identidad completa del modelo no deriva de la clave');

-- Reaplicación nominal: el guard es un no-op y no crea otra identidad/modelo.
select lives_ok($$select antifraude.validar_activacion_ca5()$$,
  'reaplicar el guard nominal no muta ni duplica v5');
select ok((select count(*) = 1 from public.modelos_ia
  where clave='embedding-dinov2-base-f9e44c8'),
  'reaplicar conserva una sola fila del modelo CA5');

savepoint ca5_drift_hostil;
select throws_like(
  $$update public.modelos_ia set parametros = parametros || '{"drift":true}'::jsonb
      where clave='embedding-dinov2-base-f9e44c8'$$,
  '%modelo_publicado_inmutable%',
  'el drift de parámetros de una identidad publicada se rechaza');
rollback to savepoint ca5_drift_hostil;
select lives_ok($$select antifraude.validar_activacion_ca5()$$,
  'rollback del intento de drift conserva el guard operativo');

savepoint ca5_guardia_hostil;
update public.configuraciones set vigente_hasta=now()
 where clave='pipeline' and version=5 and vigente_hasta is null;
select throws_like(
  $$select antifraude.validar_activacion_ca5()$$,
  '%guardia_ca5_activacion_inconsistente%',
  'una v5 cerrada se rechaza antes de cualquier reactivación');
rollback to savepoint ca5_guardia_hostil;
select ok((select count(*) = 1 from public.configuraciones
  where clave='pipeline' and version=5 and vigente_hasta is null),
  'rollback de precondición restaura v5 sin mutación persistente');

select * from finish();
rollback;
