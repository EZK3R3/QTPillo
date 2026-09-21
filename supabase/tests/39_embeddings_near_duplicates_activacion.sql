-- =============================================================================
-- QTPillo · test 39 · guardia de activación CA5 y rollback de precondición
-- Cubre CA5 (CA-pixelguard-embeddings-near-duplicates) · valida lotes 56, 57 y 58
-- Garantia: validar_activacion_ca5() es la guardia de despliegue de la activación
-- CA5: solo acepta el estado en que v5 y su pipeline son los vigentes, y es
-- fail-closed en cualquier otro (incluido el posterior a la publicación de un
-- sucesor, que es el estado final de la cadena); invocarla no muta ni duplica la
-- identidad del modelo; la identidad DINOv2 publicada es exacta e inmutable; un
-- rollback deja el pipeline v5 exactamente como estaba. Todo revierte.
-- =============================================================================
begin;
select plan(10);

create temporary table ca5_pipeline_antes on commit drop as
  select id, vigente_hasta from public.configuraciones where clave = 'pipeline' and version = 5;

-- La activación CA5 quedó superada por un sucesor: la guardia la rechaza.
select ok(
  (select p5.estado = 'retirado' and upper(p5.vigencia) = lower(p6.vigencia)
     from antifraude.perfiles_ejecucion p5
     join antifraude.perfiles_ejecucion p6 on p6.clave = 'perfil-2026-09-v6'
    where p5.clave = 'perfil-2026-09-v5')
  and (select vigente_hasta is not null from public.configuraciones
        where clave = 'pipeline' and version = 5),
  'v5 y su pipeline quedaron cerrados por el sucesor con vigencia contigua');
select throws_like(
  $$select antifraude.validar_activacion_ca5()$$,
  '%guardia_ca5_activacion_inconsistente%',
  'la guardia es fail-closed cuando v5 ya no es el perfil vigente');

select ok((select count(*) = 1 from public.modelos_ia
  where clave='embedding-dinov2-base-f9e44c8'
    and nombre='facebook/dinov2-base' and proveedor='Meta'
    and tipo='embedding'::public.tipo_modelo
    and version='f9e44c814b77203eaa57a6bdbbd535f21ede1415'
    and dimension_embedding=768 and licencia='Apache-2.0'
    and parametros = '{"dispositivo":"cpu","indice":"hnsw","m":16,"ef_construction":64,"resolucion_entrada":224,"preprocesamiento":{"rgb":true,"resize_lado_corto":256,"crop":224,"interpolacion":"bicubica","escala":0.00392156862745098,"mean":[0.485,0.456,0.406],"std":[0.229,0.224,0.225]},"pooling":"cls","dtype":"float32","normalizacion":"l2"}'::jsonb),
  'la identidad completa del modelo no deriva de la clave');

-- Reaplicación: la guardia no crea otra identidad ni toca el pipeline v5.
savepoint ca5_reaplicar;
select throws_like($$select antifraude.validar_activacion_ca5()$$,
  '%guardia_ca5_activacion_inconsistente%',
  'reaplicar la guardia sobre el estado final sigue rechazando la reactivacion');
rollback to savepoint ca5_reaplicar;
select ok((select count(*) = 1 from public.modelos_ia
  where clave='embedding-dinov2-base-f9e44c8'),
  'reaplicar conserva una sola fila del modelo CA5');
select ok((select count(*) = 1 from public.configuraciones
  where clave = 'pipeline' and version = 5),
  'reaplicar conserva una sola fila del pipeline v5');

savepoint ca5_drift_hostil;
select throws_like(
  $$update public.modelos_ia set parametros = parametros || '{"drift":true}'::jsonb
      where clave='embedding-dinov2-base-f9e44c8'$$,
  '%modelo_publicado_inmutable%',
  'el drift de parámetros de una identidad publicada se rechaza');
rollback to savepoint ca5_drift_hostil;
select ok((select count(*) = 1 from public.modelos_ia
  where clave='embedding-dinov2-base-f9e44c8' and not (parametros ? 'drift')),
  'rollback del intento de drift conserva la identidad publicada');

-- Precondición hostil: cerrar el pipeline v5 (no-op si ya estaba cerrado) nunca
-- habilita la guardia, y el rollback deja la fila exactamente como estaba.
savepoint ca5_guardia_hostil;
update public.configuraciones set vigente_hasta=now()
 where clave='pipeline' and version=5 and vigente_hasta is null;
select throws_like(
  $$select antifraude.validar_activacion_ca5()$$,
  '%guardia_ca5_activacion_inconsistente%',
  'una v5 cerrada se rechaza antes de cualquier reactivación');
rollback to savepoint ca5_guardia_hostil;
select ok((select c.vigente_hasta is not distinct from a.vigente_hasta
             from public.configuraciones c
             join pg_temp.ca5_pipeline_antes a on a.id = c.id),
  'rollback de precondición restaura v5 sin mutación persistente');

select * from finish();
rollback;
