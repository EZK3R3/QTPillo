-- =============================================================================
-- QTPillo · test 38 · CA5 pipeline/perfil v5 y umbrales exactos
-- Cubre CA5 (CA-pixelguard-embeddings-near-duplicates) · valida lote 52
-- Garantia: el pipeline v5 publica los presupuestos de embeddings y el umbral
-- near-duplicate; v5 y su pipeline quedaron cerrados por el siguiente perfil con
-- vigencia contigua y hay un único pipeline vigente, el último publicado; v4 y su
-- pipeline no se reescriben; perfil_por_id(v5) proyecta DINOv2 como productor de
-- generación (embeddings) y de interpretación (near-duplicates); el schema de
-- pipeline es cerrado y exige embeddings en v5. El rechazo por schema solo se
-- evalúa con pg_jsonschema real: en el arnés se omite con skip(). Todo revierte.
-- =============================================================================
begin;
select plan(23);
-- Las aserciones bajo `set local role qtpillo_worker` resuelven pgTAP en el esquema
-- extensions (Supabase): el worker necesita USAGE dentro de la transacción.
grant qtpillo_worker to postgres;
grant usage on schema extensions to qtpillo_worker;

select ok((select count(*) = 1 from public.configuraciones
             where clave = 'pipeline' and version = 5 and vigente_hasta is not null)
          and (select count(*) = 1
                 and bool_and(c.version = (select max(version) from public.configuraciones
                                            where clave = 'pipeline'))
                 from public.configuraciones c
                where c.clave = 'pipeline' and c.vigente_hasta is null),
  'pipeline v5 quedo cerrado y el unico vigente es el ultimo publicado');
select ok((select valor->'embeddings'->'generacion_timeout_ms'->>'desarrollo' = '30000'
  from public.configuraciones where clave = 'pipeline' and version = 5),
  'presupuesto de generación de desarrollo es 30000 ms');
select ok((select valor->'embeddings'->'generacion_timeout_ms'->>'produccion' = '10000'
  from public.configuraciones where clave = 'pipeline' and version = 5),
  'presupuesto de generación de producción es 10000 ms');
select ok((select valor->'embeddings'->'busqueda_timeout_ms'->>'desarrollo' = '1000'
  from public.configuraciones where clave = 'pipeline' and version = 5),
  'presupuesto de búsqueda de desarrollo es 1000 ms');
select ok((select valor->'embeddings'->'busqueda_timeout_ms'->>'produccion' = '1000'
  from public.configuraciones where clave = 'pipeline' and version = 5),
  'presupuesto de búsqueda de producción es 1000 ms');
select ok((select p.valor->>'near_dup_umbral' =
  u.valor->'senales'->'embedding_near_dup'->>'umbral'
  from public.configuraciones p cross join public.configuraciones u
  where p.clave = 'pipeline' and p.version = 5
    and u.clave = 'umbrales_senales' and u.version = 2),
  'pipeline conserva el umbral near-duplicate');
select ok((select p5.estado = 'retirado'
                  and upper(p5.vigencia) is not null
                  and upper(p5.vigencia) = lower(p6.vigencia)
                  and p5.configuracion_pipeline_id =
                      (select id from public.configuraciones where clave = 'pipeline' and version = 5)
             from antifraude.perfiles_ejecucion p5
             join antifraude.perfiles_ejecucion p6 on p6.clave = 'perfil-2026-09-v6'
            where p5.clave = 'perfil-2026-09-v5'),
  'perfil v5 publicado sobre pipeline v5 y retirado por v6 con vigencia contigua');
select ok((select count(*) = 1 from antifraude.perfiles_ejecucion
  where clave = 'perfil-2026-09-v4' and estado = 'retirado'
    and upper(vigencia) is not null),
  'el perfil histórico v4 queda retirado con su vigencia cerrada');
select ok((select count(*) = 1 from public.configuraciones
  where clave = 'pipeline' and version = 4
    and valor->>'version' = 'v4' and vigente_hasta is not null),
  'pipeline v4 conserva su snapshot histórico y no se reescribe');
select ok((select not (valor ? 'embeddings') from public.configuraciones
  where clave = 'pipeline' and version = 4),
  'pipeline v4 histórico no recibe claves CA5');
select is((select (valor->>'duplicados_ventana_dias')::integer from public.configuraciones
  where clave = 'pipeline' and version = 4), 365,
  'v4 conserva ventana CA4 de 365 días');
select is((select (valor->>'duplicados_limite_candidatos')::integer from public.configuraciones
  where clave = 'pipeline' and version = 4), 500,
  'v4 conserva límite CA4 de 500 candidatos');
select ok((select count(*) = 1 from antifraude.perfil_modelos pm
  join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id
  join public.modelos_ia m on m.id = pm.modelo_id
  where p.clave = 'perfil-2026-09-v4' and m.clave = 'embedding-dinov2-base'
    and pm.etapa = 'duplicados'),
  'v4 conserva el placeholder histórico de embeddings');
select ok((select count(*) = 1 from antifraude.perfiles_ejecucion
  where clave = 'perfil-2026-09-v4')
  and (select count(*) = 1 from public.configuraciones
       where clave = 'pesos_senales' and version = 2)
  and (select count(*) = 1 from public.configuraciones
       where clave = 'umbrales_senales' and version = 2)
  and (select count(*) = 1 from public.modelos_ia
       where clave = 'embedding-dinov2-base-f9e44c8'),
  'las precondiciones nominales de publicación CA5 siguen presentes');
select ok((select count(*) = 12 from antifraude.perfil_modelos pm
  join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id
  where p.clave = 'perfil-2026-09-v5'),
  'perfil v5 conserva exactamente doce asociaciones');
select ok((select count(*) = 2 from antifraude.perfil_modelos pm
  join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id
  join public.modelos_ia m on m.id = pm.modelo_id
  where p.clave = 'perfil-2026-09-v5'
    and m.clave = 'embedding-dinov2-base-f9e44c8'
    and pm.etapa in ('embeddings', 'duplicados')),
  'DINOv2 CA5 está asociado a ambas etapas');
-- perfil_por_id() es la frontera del worker (adaptadores/postgres.py): se consulta
-- con su rol.
set local role qtpillo_worker;
select ok(exists (select 1 from antifraude.perfil_por_id(
                    (select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v5')) p,
                  lateral jsonb_array_elements(p.modelos) m
                 where m->>'productor_id' = 'dinov2_embeddings'
                   and m->>'etapa' = 'embeddings'
                   and m->>'clave' = 'embedding-dinov2-base-f9e44c8'
                   and m->'insumos' = '["original"]'::jsonb
                   and m->'senales_esperadas' = '[]'::jsonb),
  'perfil_por_id expone productor de generación');
select ok(exists (select 1 from antifraude.perfil_por_id(
                    (select id from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v5')) p,
                  lateral jsonb_array_elements(p.modelos) m
                 where m->>'productor_id' = 'dinov2_near_duplicates'
                   and m->>'etapa' = 'duplicados'
                   and m->>'clave' = 'embedding-dinov2-base-f9e44c8'
                   and m->'insumos' = '["near_duplicates"]'::jsonb
                   and m->'senales_esperadas' = '["embedding_near_dup"]'::jsonb),
  'perfil_por_id expone productor de interpretación');
reset role;
select ok((select position('additionalProperties' in pg_get_constraintdef(oid)) > 0
  from pg_constraint where conname = 'config_pipeline_esquema'),
  'CHECK de pipeline conserva schema cerrado');
select ok((select position('senal_condicion.v1.json' in pg_get_constraintdef(oid)) > 0
  from pg_constraint where conname = 'config_pipeline_esquema'),
  'CHECK de pipeline conserva la referencia contractual de compuertas');
select ok((select position('embeddings' in pg_get_constraintdef(oid)) > 0
  from pg_constraint where conname = 'config_pipeline_esquema'),
  'CHECK de pipeline conserva la sección de embeddings CA5');

-- La barrera de schema se prueba con una mutación incompleta: el intento falla
-- como una unidad y no deja una configuración parcialmente publicada.
select case
  when not exists (select 1 from pg_extension where extname = 'pg_jsonschema')
    then skip('pg_jsonschema no disponible en el arnes: el schema de pipeline solo se evalua en Supabase', 1)
  else throws_ok($$insert into public.configuraciones (clave, version, valor, descripcion)
    select 'pipeline', 5999, jsonb_build_object('version','v5','etapas',valor->'etapas'), 'fixture inválida'
      from public.configuraciones where clave = 'pipeline' and version = 4$$,
    '23514', null, 'una publicación sin embeddings revierte por precondición contractual')
end;
select ok(not exists (select 1 from public.configuraciones
  where clave = 'pipeline' and version = 5999),
  'el rollback del intento inválido no deja filas de pipeline');

select * from finish();
rollback;
