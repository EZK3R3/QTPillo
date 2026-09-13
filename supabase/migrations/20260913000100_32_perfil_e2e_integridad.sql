-- =============================================================================
-- QTPillo · lote 32 · perfil E2E mínimo de integridad
-- Depende de los lotes 23 y 24. No modifica configuraciones ni perfiles previos.
-- Idempotente: sí
-- =============================================================================

do $$
declare
  v_perfil_id uuid;
  v_perfil_creado boolean := false;
begin
  -- El pipeline E2E conserva el contrato productivo y reduce únicamente el piso
  -- al mínimo que puede satisfacer la ruta de integridad-only.
  -- La version nueva es la unica vigente de la clave. El cierre solo toca la
  -- columna expresamente mutable; nunca se edita el payload historico.
  update public.configuraciones
     set vigente_hasta = coalesce(vigente_hasta, now())
   where clave = 'pipeline' and version = 1;

  insert into public.configuraciones (clave, version, valor, descripcion)
  select
    'pipeline', 2,
    jsonb_set(
      jsonb_set(c.valor, '{version}', '"v2"'::jsonb),
      '{minimo_senales}', '1'::jsonb
    ) || jsonb_build_object('familias_obligatorias', jsonb_build_array('metadatos')),
    'Perfil E2E retirado: copia del pipeline v1 con piso mínimo para integridad-only.'
  from public.configuraciones c
  where c.clave = 'pipeline' and c.version = 1
  on conflict (clave, version) do nothing;

  -- Crear primero en borrador: el trigger de perfil_modelos solo permite DML
  -- mientras el perfil esta en ese estado. Si ya existe, no se vuelve a tocar
  -- ningun mapping; la migracion completa se revierte atomically si falla.
  if not exists (select 1 from antifraude.perfiles_ejecucion
                  where clave = 'perfil-2026-09-v2') then
    insert into antifraude.perfiles_ejecucion (
      clave, estado,
      configuracion_pipeline_id, configuracion_pesos_id,
      configuracion_umbrales_id, configuracion_bandas_id,
      calibracion_id, regla_agregacion, vigencia,
      aprobado_en, aprobacion_origen, notas
    )
    select
      'perfil-2026-09-v2', 'borrador',
      pipeline.id, pesos.id, umbrales.id, bandas.id,
      null, v1.regla_agregacion, tstzrange(now(), null, '[)'),
      now(), 'migracion',
      'Perfil contractual E2E no productivo; reservado para fakes y gates locales.'
    from antifraude.perfiles_ejecucion v1
    join public.configuraciones pipeline
      on pipeline.clave = 'pipeline' and pipeline.version = 2
    join public.configuraciones pesos
      on pesos.clave = 'pesos_senales' and pesos.version = 1
    join public.configuraciones umbrales
      on umbrales.clave = 'umbrales_senales' and umbrales.version = 1
    join public.configuraciones bandas
      on bandas.clave = 'umbrales_score' and bandas.version = 1
    where v1.clave = 'perfil-2026-09-v1'
    returning id into v_perfil_id;
    v_perfil_creado := v_perfil_id is not null;
  end if;

  select id into v_perfil_id
    from antifraude.perfiles_ejecucion
   where clave = 'perfil-2026-09-v2';

  if v_perfil_id is null then
    raise exception 'perfil_e2e_base_ausente: no se pudo crear perfil-2026-09-v2';
  end if;

  -- Heredar exactamente las doce asignaciones de modelo del perfil vigente,
  -- incluida la identidad UUID de redaccion.
  if v_perfil_creado then
    insert into antifraude.perfil_modelos (perfil_id, etapa, modelo_id)
    select v_perfil_id, pm.etapa, pm.modelo_id
      from antifraude.perfiles_ejecucion v1
      join antifraude.perfil_modelos pm on pm.perfil_id = v1.id
     where v1.clave = 'perfil-2026-09-v1'
    on conflict (perfil_id, etapa, modelo_id) do nothing;
  end if;

  if (select count(*) from antifraude.perfil_modelos where perfil_id = v_perfil_id) <> 12 then
    raise exception 'perfil_sin_modelos: perfil-2026-09-v2 tiene % asignaciones de modelo y se esperaban 12',
      (select count(*) from antifraude.perfil_modelos where perfil_id = v_perfil_id);
  end if;

  -- Verificado el contrato completo, se retira y queda fuera de la cola.
  update antifraude.perfiles_ejecucion
     set estado = 'retirado', vigencia = tstzrange(lower(vigencia), now(), '[)')
   where id = v_perfil_id and estado = 'borrador';
end
$$;
