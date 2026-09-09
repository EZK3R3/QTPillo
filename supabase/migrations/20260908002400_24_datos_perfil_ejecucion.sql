-- =============================================================================
-- QTPillo · lote 24 · datos: perfil de ejecución de arranque del motor anti-fraude
-- Fuente: docs/arquitectura/modelo-datos.md · docs/arquitectura/sistema-antifraude.md
-- Depende de: 20260908000700_07_antifraude_catalogo.sql (perfiles_ejecucion,
--             perfil_modelos) y lote 23 (configuraciones versión 1 y modelos_ia)
-- Idempotente: sí (si el perfil ya existe no se toca)
-- =============================================================================
-- Un perfil de ejecución es la combinación aprobada y atómica de todo lo que necesita
-- una corrida del motor: pipeline, pesos, umbrales por señal, bandas de decisión, regla
-- de agregación entre evidencias y la versión exacta de cada modelo. El worker solo lee
-- antifraude.perfil_vigente(); nunca compone la configuración pieza a pieza, porque
-- entonces dos corridas podrían mezclar versiones y el score dejaría de ser reproducible.
--
-- Este perfil se aprueba por migración (aprobacion_origen = 'migracion') porque aún no
-- existe backoffice que lo apruebe. calibracion_id es null: pesos y umbrales son
-- heurísticos, así que ningún score emitido con él puede declarar probabilidad_fraude.
--
-- Secuencia dentro de la misma transacción: se crea en borrador, se le asignan los
-- modelos y solo entonces pasa a vigente. Así el perfil queda completo antes de que
-- cualquier regla de coherencia lo examine como vigente, y la exclusión «un solo perfil
-- vigente» se respeta sin condiciones de carrera.
-- =============================================================================

do $$
declare
  v_perfil_id uuid;
begin
  -- Si el perfil ya existe (en cualquier estado) no se toca: un perfil que ya corrió es
  -- inmutable y su historia pertenece a los scores que lo referencian.
  if exists (select 1 from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v1') then
    return;
  end if;

  insert into antifraude.perfiles_ejecucion (
    clave, estado,
    configuracion_pipeline_id, configuracion_pesos_id,
    configuracion_umbrales_id, configuracion_bandas_id,
    calibracion_id, regla_agregacion, vigencia,
    aprobado_en, aprobacion_origen, notas)
  values (
    'perfil-2026-09-v1', 'borrador',
    (select id from public.configuraciones where clave = 'pipeline'         and version = 1),
    (select id from public.configuraciones where clave = 'pesos_senales'    and version = 1),
    (select id from public.configuraciones where clave = 'umbrales_senales' and version = 1),
    (select id from public.configuraciones where clave = 'umbrales_score'   and version = 1),
    null,
    '{"version":1,"metodo":"minimo_con_consenso","divergencia_max_puntos":25,"confianza_minima_veto":0.80}'::jsonb,
    tstzrange(now(), null, '[)'),
    now(), 'migracion',
    'Perfil heurístico de arranque: pesos y umbrales sin calibrar (calibracion_id null). '
    'Ningún score emitido con él declara probabilidad_fraude.')
  on conflict (clave) do nothing
  returning id into v_perfil_id;

  if v_perfil_id is null then
    return;
  end if;

  -- Modelos por etapa: la versión exacta de modelos_ia que usa cada etapa con modelo.
  -- duplicados declara dos modelos porque la familia combina pHash y embedding;
  -- embeddings reutiliza el mismo DINOv2 para no calcular dos vectores distintos.
  insert into antifraude.perfil_modelos (perfil_id, etapa, modelo_id)
  select v_perfil_id, m.etapa::public.etapa_analisis, mi.id
    from (values
      ('ia_generada',       'detector-ia-siglip-dinov2'),
      ('recaptura',         'recaptura-fft-gb'),
      ('splicing',          'splicing-trufor'),
      ('splicing',          'splicing-catnet'),
      ('duplicados',        'hash-phash-imagehash'),
      ('duplicados',        'embedding-dinov2-base'),
      ('embeddings',        'embedding-dinov2-base'),
      ('redaccion',         'redaccion-egoblur-gen2'),
      ('ocr_placa',         'ocr-fast-alpr'),
      ('deteccion',         'deteccion-objetos'),
      ('clasificacion_vlm', 'vlm-claude-haiku-4-5'),
      ('motor_reglas',      'motor-reglas-pico-placa')
    ) as m(etapa, clave_modelo)
    join public.modelos_ia mi on mi.clave = m.clave_modelo
  on conflict (perfil_id, etapa, modelo_id) do nothing;

  -- Un perfil sin sus 12 asignaciones no debe quedar vigente: mejor fallar la migración
  -- que arrancar el motor con una etapa sin modelo trazable.
  if (select count(*) from antifraude.perfil_modelos where perfil_id = v_perfil_id) <> 12 then
    raise exception 'perfil_sin_modelos: perfil-2026-09-v1 tiene % asignaciones de modelo y se esperaban 12',
      (select count(*) from antifraude.perfil_modelos where perfil_id = v_perfil_id);
  end if;

  update antifraude.perfiles_ejecucion
     set estado = 'vigente'
   where id = v_perfil_id
     and estado = 'borrador';
end
$$;
