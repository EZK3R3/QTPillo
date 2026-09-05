-- =============================================================================
-- QTPillo · lote 04c · plagio separado del fraude, procedencia del dato y confianza
-- Fuente: docs/arquitectura/analisis-pixelguard.md §3 — las tres ideas adoptadas de
--         PixelGuard (CA-001) tras elegir la opción B de integración
-- Depende de: 20260904000750_antifraude_calibracion.sql
-- Idempotente: sí
-- =============================================================================
-- Migración ADITIVA: no toca ninguna de las 22 migraciones ya verificadas.
-- Las VISTAS que consumen estas columnas van en 20260904000960_metricas_origen_dato.sql,
-- porque dependen de dataset_muestras, que nace en el lote 05 (INC-60).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. origen_dato: el único distinguidor entre una corrida real y una simulada
-- -----------------------------------------------------------------------------
-- Durante semanas del piloto, Open-Meteo, Overpass y Nominatim estarán mockeados.
-- SIN esta marca, un informe de métricas puede mezclar corridas simuladas con reales
-- y NADIE lo notaría. Es el mismo problema que `sin_calibrar` resuelve para los
-- umbrales: la deuda tiene que ser visible, no deducible.
do $$
begin
  if not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                  where t.typname = 'origen_dato' and n.nspname = 'public') then
    create type public.origen_dato as enum ('real', 'simulado');
  end if;
end
$$;

-- DEFAULT 'simulado' a propósito, y no 'real'. Olvidar declararlo solo puede hacer que
-- una corrida real quede FUERA de las métricas; nunca que una simulada entre. El error
-- por omisión sub-reporta, que es la única dirección de fallo aceptable en una métrica
-- que se entrega como resultado del reto.
alter table public.analisis
  add column if not exists origen_dato public.origen_dato not null default 'simulado';

-- La corrida puede ser real y aun así traer el clima de un mock: son dos hechos
-- distintos y por eso se marcan por separado, igual que hace PixelGuard con
-- `evaluaciones.origen_dato` y `coherencias.origen_dato`.
alter table public.contexto_reporte
  add column if not exists origen_dato public.origen_dato not null default 'simulado';

comment on column public.analisis.origen_dato is
  'QTPillo §15.15 (adoptado de PixelGuard CA-001): si la corrida usó las fuentes y los '
  'modelos reales o mocks. Las vistas de métricas filtran a real: un número que se entrega '
  'como resultado del reto no puede incluir corridas simuladas en silencio.';
comment on column public.contexto_reporte.origen_dato is
  'Procedencia de las consultas externas (Open-Meteo, Overpass, astral, Nominatim). Una '
  'corrida real puede traer contexto simulado; son dos hechos distintos.';

-- -----------------------------------------------------------------------------
-- 2. probabilidad_plagio: «ya se usó» NO es lo mismo que «es falsa»
-- -----------------------------------------------------------------------------
-- Reciclar la propia foto de hace dos meses no es falsificar. Son dos acusaciones
-- distintas, con consecuencias administrativas distintas, y el validador necesita
-- verlas separadas para decidir. `score` sigue siendo el compuesto de FRAUDE.
alter table public.scores
  add column if not exists probabilidad_plagio numeric(5,4);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'scores_plagio_rango') then
    alter table public.scores
      add constraint scores_plagio_rango
      check (probabilidad_plagio is null or probabilidad_plagio between 0 and 1);
  end if;
end
$$;

comment on column public.scores.probabilidad_plagio is
  'Probabilidad de que la evidencia sea un REENVÍO de una ya reportada, derivada de la '
  'familia `duplicado`: 1 - min(puntaje de sus señales)/100. NULL cuando esa familia no se '
  'evaluó. Se separa de `score` (compuesto de fraude) porque reciclar no es falsificar '
  '(adoptado de PixelGuard CA-001).';

-- El valor no se acepta a ciegas: se comprueba contra las señales que lo sustentan,
-- igual que `scores_coherente` comprueba la banda y los vetos.
create or replace function public.scores_plagio_coherente()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_min_puntaje numeric;
  v_esperada    numeric;
begin
  select min(sa.puntaje) into v_min_puntaje
    from public.senales_antifraude sa
   where sa.analisis_id = new.analisis_id
     and sa.familia = 'duplicado';

  if v_min_puntaje is null then
    -- La familia no se evaluó (etapa omitida o fuente caída): plagio indeterminado.
    if new.probabilidad_plagio is not null then
      raise exception 'plagio_sin_senales: no hay senales de la familia duplicado en esta '
                      'corrida, asi que probabilidad_plagio debe ser NULL';
    end if;
    return new;
  end if;

  if new.probabilidad_plagio is null then
    raise exception 'plagio_ausente: la familia duplicado se evaluo, asi que '
                    'probabilidad_plagio no puede quedar NULL';
  end if;

  v_esperada := round((100 - v_min_puntaje) / 100, 4);
  if abs(new.probabilidad_plagio - v_esperada) > 0.0001 then
    raise exception 'plagio_incoherente: probabilidad_plagio % no se deriva de las senales '
                    'de duplicado (esperada %)', new.probabilidad_plagio, v_esperada;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_scores_plagio on public.scores;
create trigger trg_scores_plagio
  before insert on public.scores
  for each row execute function public.scores_plagio_coherente();

-- -----------------------------------------------------------------------------
-- 3. `confianza` en el detalle de la señal
-- -----------------------------------------------------------------------------
-- Open-Meteo consultado para un punto a 40 km de la estación más cercana no vale lo
-- mismo que uno a 2 km. `puntaje` dice cuánto sospecha la señal; `confianza` dice
-- cuánto vale la medición que la produjo. Son dos ejes independientes.
alter table public.senales_antifraude
  drop constraint if exists senales_detalle_esquema;

alter table public.senales_antifraude
  add constraint senales_detalle_esquema check (
    extensions.json_matches_schema(
      '{"type":"object","additionalProperties":false,"properties":{
          "evidencia_similar_id":{"type":"string"},"reporte_similar_id":{"type":"string"},
          "hamming":{"type":"integer"},"umbral":{"type":"number"},
          "similitud":{"type":"number"},"modelo":{"type":"string"},
          "elevacion_solar_deg":{"type":"number"},"azimut_deg":{"type":"number"},
          "esperado":{"type":"string"},"observado":{"type":"string"},
          "lat_exif":{"type":"number"},"lon_exif":{"type":"number"},
          "distancia_m":{"type":"number"},
          "peak_strength":{"type":"number"},"periodicidad":{"type":"number"},
          "banding":{"type":"number"},"glare":{"type":"number"},
          "features_top5":{"type":"array","maxItems":5,
                           "items":{"type":"array","minItems":2,"maxItems":2}},
          "score_global":{"type":"number"},"confiabilidad":{"type":"number"},
          "mapa_evidencia_id":{"type":"string"},"area_sospechosa_pct":{"type":"number"},
          "presente":{"type":"boolean"},"valida":{"type":"boolean"},
          "emisor":{"type":"string"},"claim_generator":{"type":"string"},
          "fuente":{"type":"string"},"nota":{"type":"string","maxLength":200},
          "confianza":{"type":"number","minimum":0,"maximum":1},
          "origen_dato":{"type":"string","enum":["real","simulado"]},
          "distancia_estacion_km":{"type":"number"},
          "no_evaluable":{"type":"boolean"}}}'::json,
      detalle::json));

-- -----------------------------------------------------------------------------
-- 4. probabilidad_fraude: la otra mitad de la respuesta del detector
-- -----------------------------------------------------------------------------
-- El detector devuelve el par (probabilidad_plagio, probabilidad_fraude) + banda.
-- `score` ya es esa información, en la escala inversa: se expone también como
-- probabilidad para que la API no tenga que hacer la aritmética y para que el par
-- salga simétrico, que es como lo lee una persona.
alter table public.scores
  add column if not exists probabilidad_fraude numeric(5,4)
  generated always as (round((100 - score) / 100, 4)) stored;

comment on column public.scores.probabilidad_fraude is
  'Complemento exacto de `score` en escala 0-1: (100 − score)/100. Columna GENERADA, así '
  'que no puede divergir. Junto con `probabilidad_plagio` forma el par que devuelve el '
  'detector: «es falsa» y «ya se usó» son dos preguntas distintas.';
