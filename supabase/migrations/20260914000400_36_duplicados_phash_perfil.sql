-- =============================================================================
-- QTPillo · migración 36 · configuración y perfil CA4
-- Depende de: lotes 34 y 35. Solo INSERT de configuraciones/perfil.
-- =============================================================================
begin;

do $$
begin
  if not exists (select 1 from public.configuraciones where clave='pipeline' and version=3)
     or exists (select 1 from public.configuraciones where clave='pipeline' and version=4)
     or exists (select 1 from public.configuraciones where clave='pesos_senales' and version=2)
     or exists (select 1 from public.configuraciones where clave='umbrales_senales' and version=2) then
    raise exception 'precondicion_ca4_perfil: pipeline v3 requerido y versiones 4/2/2 libres';
  end if;
end
$$;

-- pipeline.v1: captura de CA3 más ventana/límite de vecinos de CA4.
alter table public.configuraciones drop constraint if exists config_pipeline_esquema;
alter table public.configuraciones add constraint config_pipeline_esquema check (
  clave <> 'pipeline' or extensions.json_matches_schema(
      '{"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://qtpillo.quipux.com/schemas/pipeline.v1.json","type":"object","additionalProperties":false,"required":["version","etapas"],"properties":{"version":{"type":"string"},"etapas":{"type":"array","minItems":1,"maxItems":16,"items":{"type":"string"}},"near_dup_umbral":{"type":"number","minimum":0,"maximum":1},"phash_hamming_max":{"type":"integer","minimum":0,"maximum":64},"duplicados_ventana_dias":{"type":"integer","minimum":1,"maximum":3650},"duplicados_limite_candidatos":{"type":"integer","minimum":1,"maximum":1000},"compuertas":{"type":"object","additionalProperties":{"type":"object"}},"minimo_senales":{"type":"integer","minimum":1},"familias_obligatorias":{"type":"array","items":{"type":"string"}},"captura":{"type":"object","additionalProperties":false,"required":["clientes_compatibles","bandas_precision_gps"],"properties":{"clientes_compatibles":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1,"maxLength":40}},"bandas_precision_gps":{"type":"array","minItems":1,"items":{"type":"object","additionalProperties":false,"required":["nombre","max_m"],"properties":{"nombre":{"type":"string","minLength":1,"maxLength":40},"max_m":{"type":"number","minimum":0}}}}}}}}'::json,
     valor::json));

-- Las configuraciones son append-only: cerrar la vigencia solo actualiza
-- `vigente_hasta` y no debe volver a validar un payload histórico contra el
-- catálogo actual. La validación de los tres triggers corresponde únicamente
-- a INSERT o a cambios de `valor`.
drop trigger if exists trg_configuraciones_1_pesos_suman on public.configuraciones;
create trigger trg_configuraciones_1_pesos_suman
  before insert or update of valor on public.configuraciones
  for each row execute function public.configuraciones_pesos_suman();

drop trigger if exists trg_configuraciones_2_pesos_catalogo on public.configuraciones;
create trigger trg_configuraciones_2_pesos_catalogo
  before insert or update of valor on public.configuraciones
  for each row execute function public.configuraciones_pesos_catalogo();

drop trigger if exists trg_configuraciones_3_umbrales_catalogo on public.configuraciones;
create trigger trg_configuraciones_3_umbrales_catalogo
  before insert or update of valor on public.configuraciones
  for each row execute function public.configuraciones_umbrales_catalogo();

do $$
begin
  update public.configuraciones set vigente_hasta=coalesce(vigente_hasta,now())
   where clave='pipeline' and vigente_hasta is null;
  insert into public.configuraciones (clave,version,valor,descripcion)
  select 'pipeline',4,
    jsonb_set(c.valor,'{version}','"v4"'::jsonb)
      || jsonb_build_object('duplicados_ventana_dias',365,'duplicados_limite_candidatos',500),
    'Pipeline CA4: captura CA3 y vecinos históricos estructurados.'
    from public.configuraciones c where c.clave='pipeline' and c.version=3;

  update public.configuraciones set vigente_hasta=coalesce(vigente_hasta,now())
   where clave='pesos_senales' and vigente_hasta is null;
  insert into public.configuraciones (clave,version,valor,descripcion)
  select 'pesos_senales',2,
    jsonb_set(c.valor,'{familias,duplicado}',
      '{"peso":0.13,"senales":{"embedding_near_dup":0.60,"sha256_dup":0.40,"phash_dup":0.00}}'::jsonb),
    'Pesos CA4: SHA bloqueante, pHash informativa y embedding independiente.'
    from public.configuraciones c where c.clave='pesos_senales' and c.version=1;

  update public.configuraciones set vigente_hasta=coalesce(vigente_hasta,now())
   where clave='umbrales_senales' and vigente_hasta is null;
  insert into public.configuraciones (clave,version,valor,descripcion)
  select 'umbrales_senales',2,
    jsonb_set(
      jsonb_set(c.valor,'{senales,phash_dup}',
        '{"normalizacion":"identidad","params":{},"umbral":6,"veto":null}'::jsonb),
      '{senales,sha256_dup}',
        '{"normalizacion":"escalon","params":{"p_verdadero":0,"p_falso":100,"p_nulo":0},"umbral":null,"veto":{"valor":1,"operador":"gte","tope_score":39}}'::jsonb),
    'Umbrales CA4: SHA bloqueante y pHash informativa.'
    from public.configuraciones c where c.clave='umbrales_senales' and c.version=1;
end
$$;

-- Perfil nuevo: CA3 ya ocupa perfil-2026-09-v3, por lo que v4 es la siguiente
-- clave libre y preserva íntegros ambos historiales.
do $$
declare
  nuevo uuid;
begin
  if exists (select 1 from antifraude.perfiles_ejecucion where clave='perfil-2026-09-v4') then
    return;
  end if;
  insert into antifraude.perfiles_ejecucion (
    clave, estado, configuracion_pipeline_id, configuracion_pesos_id,
    configuracion_umbrales_id, configuracion_bandas_id, calibracion_id,
    regla_agregacion, vigencia, aprobado_en, aprobacion_origen, notas)
  select 'perfil-2026-09-v4','borrador',
    (select id from public.configuraciones where clave='pipeline' and version=4),
    (select id from public.configuraciones where clave='pesos_senales' and version=2),
    (select id from public.configuraciones where clave='umbrales_senales' and version=2),
    base.configuracion_bandas_id, base.calibracion_id, base.regla_agregacion,
    tstzrange(now(),null,'[)'), now(), 'migracion',
    'Perfil CA4 con SHA exacto bloqueante y pHash informativa.'
  from antifraude.perfiles_ejecucion base
  where base.clave='perfil-2026-09-v3'
  returning id into nuevo;
  if nuevo is null then raise exception 'perfil_base_ca3_ausente'; end if;

  insert into antifraude.perfil_modelos (perfil_id,etapa,modelo_id)
  select nuevo, pm.etapa, pm.modelo_id from antifraude.perfiles_ejecucion base
    join antifraude.perfil_modelos pm on pm.perfil_id=base.id
   where base.clave='perfil-2026-09-v3'
  on conflict (perfil_id,etapa,modelo_id) do nothing;
  if (select count(*) from antifraude.perfil_modelos where perfil_id=nuevo) <> 12 then
    raise exception 'perfil_sin_modelos: perfil-2026-09-v4 incompleto';
  end if;
  update antifraude.perfiles_ejecucion
     set estado='retirado', vigencia=tstzrange(lower(vigencia),now(),'[)')
   where estado='vigente';
  update antifraude.perfiles_ejecucion set estado='vigente'
   where id=nuevo and estado='borrador';
end
$$;
commit;
