-- NeuroCNT: valores enum separados porque PostgreSQL exige commit antes de usarlos.
alter type public.fuente_clasificacion add value if not exists 'neurocnt';
alter type public.tipo_modelo add value if not exists 'llm';
alter type public.accion_custodia add value if not exists 'neurocnt_estado';
do $$
begin
  if not exists(select 1 from pg_type t join pg_namespace n on n.oid=t.typnamespace where n.nspname='public' and t.typname='estado_neurocnt_ejecucion') then
    create type public.estado_neurocnt_ejecucion as enum ('pendiente','en_proceso','completada','completada_con_omisiones','fallida_reintentable','fallida_definitiva');
  end if;
  if not exists(select 1 from pg_type t join pg_namespace n on n.oid=t.typnamespace where n.nspname='public' and t.typname='estado_extraccion_visual') then
    create type public.estado_extraccion_visual as enum ('en_proceso','valida','invalida','fallida');
  end if;
  if not exists(select 1 from pg_type t join pg_namespace n on n.oid=t.typnamespace where n.nspname='public' and t.typname='estado_consulta_normativa') then
    create type public.estado_consulta_normativa as enum ('en_proceso','completada','sin_resultados','fallida');
  end if;
  if not exists(select 1 from pg_type t join pg_namespace n on n.oid=t.typnamespace where n.nspname='public' and t.typname='estado_evaluacion_normativa') then
    create type public.estado_evaluacion_normativa as enum ('en_proceso','con_candidatas','sin_coincidencias','datos_insuficientes','fallida');
  end if;
  if not exists(select 1 from pg_type t join pg_namespace n on n.oid=t.typnamespace where n.nspname='public' and t.typname='tipo_valor_hecho') then
    create type public.tipo_valor_hecho as enum ('texto','numero','booleano');
  end if;
  if not exists(select 1 from pg_type t join pg_namespace n on n.oid=t.typnamespace where n.nspname='public' and t.typname='cardinalidad_hecho') then
    create type public.cardinalidad_hecho as enum ('unico','multiple');
  end if;
  if not exists(select 1 from pg_type t join pg_namespace n on n.oid=t.typnamespace where n.nspname='public' and t.typname='tipo_fuente_normativa') then
    create type public.tipo_fuente_normativa as enum ('ley','resolucion','decreto_local','catalogo_institucional');
  end if;
end $$;
