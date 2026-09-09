-- =============================================================================
-- QTPillo · lote 09 · antifraude: señales medidas, scores por evidencia y por reporte, embeddings
-- Fuente: docs/arquitectura/modelo-datos.md · docs/arquitectura/sistema-antifraude.md
-- Depende de: 20260908000700_07_antifraude_catalogo.sql (senales_catalogo, perfiles_ejecucion),
--             20260908000800_08_analisis.sql (analisis), 20260908000600_06_reportes_evidencias.sql,
--             extensión vector, pg_jsonschema
-- Idempotente: sí
-- =============================================================================
-- Los RESULTADOS de medir. La unidad de medida es la evidencia: cada foto tiene su
-- conjunto completo de señales, su renormalización y su score (scores_evidencia); el
-- reporte vale lo que su foto menos confiable (scores, regla minimo_con_consenso).
-- La base no acepta un score a ciegas: los triggers recomputan las sumas, las bandas,
-- los vetos, el piso de señales y la agregación a partir de las filas que los sustentan.
-- scores_emitir_custodia invoca public.emitir_custodia() (lote 10): PL/pgSQL la resuelve
-- en ejecución.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- banda_score — la única definición de «qué banda le toca a un score»
-- -----------------------------------------------------------------------------
create or replace function antifraude.banda_score(
  p_score numeric, p_umbral_bajo numeric, p_umbral_alto numeric)
returns public.decision_umbral
language sql
immutable
security invoker
set search_path = ''
as $$
  select case
    when p_score < p_umbral_bajo then 'descartar'::public.decision_umbral
    when p_score < p_umbral_alto then 'revisar'::public.decision_umbral
    else 'aceptar'::public.decision_umbral
  end;
$$;

comment on function antifraude.banda_score(numeric, numeric, numeric) is
  'QTPillo: score < umbral_bajo = descartar; < umbral_alto = revisar; si no, aceptar. '
  'Existe para que los dos triggers de coherencia y el worker apliquen la misma frontera.';

-- -----------------------------------------------------------------------------
-- senales_antifraude — una fila por (análisis, evidencia, señal)
-- -----------------------------------------------------------------------------
create table if not exists antifraude.senales_antifraude (
  id                  uuid primary key default gen_random_uuid(),
  analisis_id         uuid not null references public.analisis(id),
  evidencia_id        uuid not null references public.evidencias(id),
  familia             public.familia_senal not null,
  clave               text not null references antifraude.senales_catalogo(clave),
  estado_evaluacion   public.estado_senal not null default 'evaluada',
  motivo_omision      text,
  valor               numeric(10,4),
  valor_bool          boolean,
  puntaje             numeric(5,2),
  confianza           numeric(4,3),
  peso_nominal        numeric(5,4) not null,
  peso                numeric(5,4) not null,
  contribucion        numeric(6,2) generated always as (round(coalesce(puntaje, 0) * peso, 2)) stored,
  penalizacion        numeric(6,2) generated always as (round((100 - coalesce(puntaje, 0)) * peso, 2)) stored,
  umbral_aplicado     numeric(10,4),
  modelo_id           uuid references public.modelos_ia(id),
  evidencia_salida_id uuid references public.evidencias(id),
  explicacion         text not null,
  detalle             jsonb not null default '{}'::jsonb,
  creado_en           timestamptz not null default now(),

  constraint senales_uq unique (analisis_id, evidencia_id, clave),
  constraint senales_clave_formato check (clave ~ '^[a-z][a-z0-9_]{2,39}$'),
  -- Evaluada = tiene puntaje y no tiene motivo; no evaluada = sin puntaje, peso 0 y con motivo.
  constraint senales_estado_coherente check (
    (estado_evaluacion = 'evaluada' and puntaje is not null and motivo_omision is null) or
    (estado_evaluacion <> 'evaluada' and puntaje is null and peso = 0 and motivo_omision is not null)),
  constraint senales_motivo_dominio check (motivo_omision is null or motivo_omision in (
    'sin_sospecha_previa','fuente_externa_no_disponible','dato_ausente','no_aplica',
    'desactivada_por_configuracion','senal_inactiva','recurso_no_accesible','error_modelo')),
  constraint senales_puntaje_rango  check (puntaje is null or puntaje between 0 and 100),
  constraint senales_confianza      check (confianza is null or confianza between 0 and 1),
  constraint senales_peso_rango     check (peso between 0 and 1),
  constraint senales_peso_nom_rango check (peso_nominal between 0 and 1),
  constraint senales_explicacion    check (length(explicacion) between 1 and 300),
  constraint senales_detalle_tam    check (pg_column_size(detalle) <= 4096),
  -- senal_detalle.v1: claves conocidas, sin datos personales, sin objetos libres.
  constraint senales_detalle_esquema check (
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
      detalle::json))
);

create index if not exists senales_analisis_evidencia_idx
  on antifraude.senales_antifraude (analisis_id, evidencia_id);
create index if not exists senales_clave_idx
  on antifraude.senales_antifraude (clave, creado_en desc);

comment on table antifraude.senales_antifraude is
  'QTPillo: una fila por (análisis, evidencia, señal), SIEMPRE con evidencia_id. Las señales '
  'de ámbito reporte se miden una vez y se replican por evidencia con el mismo valor: cada '
  'evidencia tiene así su propio conjunto de señales evaluadas y su propia renormalización, '
  'y la base puede verificar que Σ contribucion de la evidencia = su score_bruto.';
comment on column antifraude.senales_antifraude.peso is
  'Peso EFECTIVO renormalizado sobre las señales realmente evaluadas de ESTA evidencia: '
  'w_i / Σ w_j. El configurado está en peso_nominal. Omitir una señal no regala ni quita '
  'puntos. 0 si la señal no se evaluó.';
comment on column antifraude.senales_antifraude.confianza is
  'Confianza de la MEDICIÓN, eje independiente del puntaje: Open-Meteo consultado a 40 km '
  'de la estación no vale lo mismo que a 2 km. `puntaje` dice cuánto sospecha la señal; '
  '`confianza` cuánto vale la medición que la produjo. Un veto solo se aplica si supera '
  'confianza_minima_veto del perfil.';
comment on column antifraude.senales_antifraude.penalizacion is
  'Los puntos que esta señal QUITÓ. Identidad exacta por evidencia: Σ contribucion = '
  '100 − Σ penalizacion, porque los pesos efectivos suman 1.';
comment on column antifraude.senales_antifraude.evidencia_salida_id is
  'Artefacto visual que PRODUJO la señal (el mapa de calor de TruFor), distinto de '
  'evidencia_id, que es la imagen ANALIZADA.';

-- Coherencia de cada señal registrada contra su definición.
create or replace function antifraude.senales_antifraude_coherente()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  c      antifraude.senales_catalogo%rowtype;
  v_tipo public.tipo_evidencia;
begin
  select * into c from antifraude.senales_catalogo sc where sc.clave = new.clave;
  if not found then
    raise exception 'senal_desconocida: % no esta en senales_catalogo', new.clave;
  end if;

  if new.familia <> c.familia then
    raise exception 'senal_familia_incoherente: % es de la familia % en el catalogo, no %',
      new.clave, c.familia, new.familia;
  end if;

  if new.estado_evaluacion = 'evaluada' then
    -- El modelo es obligatorio donde el catálogo lo declara.
    if c.requiere_modelo and new.modelo_id is null then
      raise exception 'senal_sin_modelo: % exige modelo_id', new.clave;
    end if;

    -- Tipo de valor: se usa valor O valor_bool, nunca ambos ni ninguno.
    if c.tipo_valor = 'continuo' and new.valor is null then
      raise exception 'senal_valor_ausente: % es continua y exige valor', new.clave;
    end if;
    if c.tipo_valor = 'booleano' and new.valor_bool is null then
      raise exception 'senal_valor_ausente: % es booleana y exige valor_bool', new.clave;
    end if;
    if new.valor is not null and new.valor_bool is not null then
      raise exception 'senal_valor_ambiguo: % no puede traer valor y valor_bool a la vez', new.clave;
    end if;
  else
    -- Una señal no evaluada no tiene medición que guardar.
    if new.valor is not null or new.valor_bool is not null then
      raise exception 'senal_no_evaluada_con_valor: % esta % y no puede traer valor ni valor_bool',
        new.clave, new.estado_evaluacion;
    end if;
  end if;

  -- El artefacto de salida, si existe, tiene que ser un mapa forense.
  if new.evidencia_salida_id is not null then
    select e.tipo into v_tipo from public.evidencias e where e.id = new.evidencia_salida_id;
    if v_tipo is distinct from 'mapa_forense' then
      raise exception 'senal_salida_invalida: evidencia_salida_id debe apuntar a un mapa_forense';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_senales_antifraude_coherente on antifraude.senales_antifraude;
create trigger trg_senales_antifraude_coherente
  before insert on antifraude.senales_antifraude
  for each row execute function antifraude.senales_antifraude_coherente();

-- -----------------------------------------------------------------------------
-- scores_evidencia — el score de UNA foto
-- -----------------------------------------------------------------------------
create table if not exists antifraude.scores_evidencia (
  id                  uuid primary key default gen_random_uuid(),
  analisis_id         uuid not null references public.analisis(id),
  evidencia_id        uuid not null references public.evidencias(id),
  score_bruto         numeric(5,2) not null,
  score               numeric(5,2) not null,
  decision_umbral     public.decision_umbral not null,
  probabilidad_plagio numeric(5,4),
  vetos_aplicados     jsonb not null default '[]'::jsonb,
  senales_evaluadas   smallint not null,
  senales_omitidas    jsonb not null default '[]'::jsonb,
  confianza_media     numeric(4,3),
  calculado_en        timestamptz not null default now(),

  constraint scores_ev_uq unique (analisis_id, evidencia_id),
  constraint scores_ev_rango        check (score       between 0 and 100),
  constraint scores_ev_bruto_rango  check (score_bruto between 0 and 100),
  -- Un veto solo puede BAJAR el score.
  constraint scores_ev_veto_baja    check (score <= score_bruto),
  constraint scores_ev_plagio_rango check (probabilidad_plagio is null
                                           or probabilidad_plagio between 0 and 1),
  constraint scores_ev_confianza    check (confianza_media is null
                                           or confianza_media between 0 and 1),
  constraint scores_ev_evaluadas    check (senales_evaluadas >= 0),
  constraint scores_ev_vetos_esquema check (
    extensions.json_matches_schema(
      '{"type":"array","maxItems":17,"items":{"type":"object","additionalProperties":false,
          "required":["clave","valor","umbral_veto","tope_score"],
          "properties":{"clave":{"type":"string","pattern":"^[a-z][a-z0-9_]{2,39}$"},
                        "valor":{"type":"number"},"umbral_veto":{"type":"number"},
                        "tope_score":{"type":"integer","minimum":0,"maximum":100},
                        "operador":{"type":"string","enum":["gte","lte"]}}}}'::json,
      vetos_aplicados::json)),
  constraint scores_ev_omitidas_esquema check (
    extensions.json_matches_schema(
      '{"type":"array","maxItems":32,"items":{"type":"object","additionalProperties":false,
          "required":["clave","motivo"],
          "properties":{"clave":{"type":"string","pattern":"^[a-z][a-z0-9_]{2,39}$"},
                        "motivo":{"type":"string","enum":["sin_sospecha_previa",
                                  "fuente_externa_no_disponible","dato_ausente","no_aplica",
                                  "desactivada_por_configuracion","senal_inactiva",
                                  "recurso_no_accesible","error_modelo"]}}}}'::json,
      senales_omitidas::json))
);

create index if not exists scores_evidencia_evidencia_idx
  on antifraude.scores_evidencia (evidencia_id, calculado_en desc);

comment on table antifraude.scores_evidencia is
  'QTPillo: el score de UNA foto dentro de una corrida. score_bruto = Σ contribucion de sus '
  'señales evaluadas (pesos renormalizados a 1,00); score = min(score_bruto, topes de veto). '
  'El trigger scores_evidencia_coherente recomputa ambas identidades: la base no acepta un '
  'número que no salga de sus propias filas.';
comment on column antifraude.scores_evidencia.probabilidad_plagio is
  'Probabilidad de que esta foto sea un REENVÍO de una ya reportada, derivada de la familia '
  'duplicado: 1 − min(puntaje)/100. NULL si esa familia no se evaluó. Se separa de `score` '
  'porque reciclar no es falsificar: son dos acusaciones distintas.';

create or replace function antifraude.scores_evidencia_coherente()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reporte_id   uuid;
  v_perfil       uuid;
  v_ev_reporte   uuid;
  v_bandas       jsonb;
  v_pipeline     jsonb;
  v_bajo         numeric;
  v_alto         numeric;
  v_esperada     public.decision_umbral;
  v_tope         numeric;
  v_suma_contrib numeric;
  v_suma_peso    numeric;
  v_n            integer;
  v_minimo       integer;
  v_familia      text;
  v_min_dup      numeric;
  v_plagio       numeric;
begin
  -- 0) La corrida existe, tiene perfil, y la evidencia pertenece a su reporte.
  select a.reporte_id, a.perfil_ejecucion_id into v_reporte_id, v_perfil
    from public.analisis a where a.id = new.analisis_id;
  if not found then
    raise exception 'analisis_inexistente: no hay analisis %', new.analisis_id;
  end if;
  if v_perfil is null then
    raise exception 'analisis_sin_perfil: el analisis % no tiene perfil_ejecucion_id; '
                    'sin perfil no hay bandas contra las que validar', new.analisis_id;
  end if;
  select e.reporte_id into v_ev_reporte from public.evidencias e where e.id = new.evidencia_id;
  if v_ev_reporte is distinct from v_reporte_id then
    raise exception 'scores_ev_evidencia_ajena: la evidencia % no pertenece al reporte del analisis %',
      new.evidencia_id, new.analisis_id;
  end if;

  -- 1) Bandas y piso de señales del perfil de la corrida.
  select cb.valor, cp.valor into v_bandas, v_pipeline
    from antifraude.perfiles_ejecucion p
    join public.configuraciones cb on cb.id = p.configuracion_bandas_id
    join public.configuraciones cp on cp.id = p.configuracion_pipeline_id
   where p.id = v_perfil;
  v_bajo := (v_bandas ->> 'umbral_bajo')::numeric;
  v_alto := (v_bandas ->> 'umbral_alto')::numeric;

  -- Un veto solo BAJA el score. Se comprueba primero para que el mensaje sea el correcto:
  -- un trigger BEFORE corre antes que los CHECK.
  if new.score > new.score_bruto then
    raise exception 'score_mayor_que_bruto: el score final (%) no puede superar al bruto (%)',
      new.score, new.score_bruto;
  end if;

  -- 2) La banda corresponde al score FINAL, no al bruto: el veto tiene que poder cambiarla.
  v_esperada := antifraude.banda_score(new.score, v_bajo, v_alto);
  if new.decision_umbral <> v_esperada then
    raise exception 'score_banda_incoherente: score % con umbrales %/% implica %, no %',
      new.score, v_bajo, v_alto, v_esperada, new.decision_umbral;
  end if;

  -- 3) score = min(score_bruto, topes de veto); sin vetos, score = score_bruto.
  select min((v ->> 'tope_score')::numeric) into v_tope
    from jsonb_array_elements(new.vetos_aplicados) as v;
  if v_tope is null then
    if new.score <> new.score_bruto then
      raise exception 'score_sin_veto_distinto: sin vetos aplicados score debe ser igual a score_bruto';
    end if;
  elsif new.score <> least(new.score_bruto, v_tope) then
    raise exception 'score_veto_incoherente: score % no es min(score_bruto %, tope %)',
      new.score, new.score_bruto, v_tope;
  end if;

  -- 4-6) Las señales evaluadas de ESTA evidencia sostienen el bruto, los pesos y el conteo.
  select coalesce(sum(sa.contribucion), 0), coalesce(sum(sa.peso), 0), count(*)
    into v_suma_contrib, v_suma_peso, v_n
    from antifraude.senales_antifraude sa
   where sa.analisis_id = new.analisis_id
     and sa.evidencia_id = new.evidencia_id
     and sa.estado_evaluacion = 'evaluada';

  if new.senales_evaluadas <> v_n then
    raise exception 'senales_evaluadas_incoherente: declara % senales evaluadas y hay %',
      new.senales_evaluadas, v_n;
  end if;

  -- 7) Piso de señales: última barrera; el motor no debería llegar aquí sin cumplirlo.
  v_minimo := coalesce((v_pipeline ->> 'minimo_senales')::integer, 0);
  if v_n < v_minimo then
    raise exception 'senales_insuficientes: % senales evaluadas, el pipeline exige al menos %',
      v_n, v_minimo;
  end if;
  for v_familia in
    select jsonb_array_elements_text(coalesce(v_pipeline -> 'familias_obligatorias', '[]'::jsonb))
  loop
    if not exists (select 1 from antifraude.senales_antifraude sa
                    where sa.analisis_id = new.analisis_id
                      and sa.evidencia_id = new.evidencia_id
                      and sa.estado_evaluacion = 'evaluada'
                      and sa.familia::text = v_familia) then
      raise exception 'senales_insuficientes: la familia obligatoria % no tiene ninguna senal evaluada',
        v_familia;
    end if;
  end loop;

  if abs(new.score_bruto - v_suma_contrib) > 0.05 then
    raise exception 'score_bruto_incoherente: score_bruto % no es la suma de contribuciones % '
                    '(tolerancia 0.05)', new.score_bruto, v_suma_contrib;
  end if;
  if abs(v_suma_peso - 1) > 0.001 then
    raise exception 'pesos_no_renormalizados: los pesos efectivos de las senales evaluadas suman %, '
                    'deben sumar 1.00', v_suma_peso;
  end if;

  -- 8) Plagio: se deriva de la familia duplicado de ESTA evidencia.
  select min(sa.puntaje) into v_min_dup
    from antifraude.senales_antifraude sa
   where sa.analisis_id = new.analisis_id
     and sa.evidencia_id = new.evidencia_id
     and sa.estado_evaluacion = 'evaluada'
     and sa.familia = 'duplicado';

  if v_min_dup is null then
    if new.probabilidad_plagio is not null then
      raise exception 'plagio_sin_senales: no hay senales evaluadas de la familia duplicado en '
                      'esta evidencia, asi que probabilidad_plagio debe ser NULL';
    end if;
  else
    if new.probabilidad_plagio is null then
      raise exception 'plagio_ausente: la familia duplicado se evaluo, asi que '
                      'probabilidad_plagio no puede quedar NULL';
    end if;
    v_plagio := round((100 - v_min_dup) / 100, 4);
    if abs(new.probabilidad_plagio - v_plagio) > 0.0001 then
      raise exception 'plagio_incoherente: probabilidad_plagio % no se deriva de las senales '
                      'de duplicado (esperada %)', new.probabilidad_plagio, v_plagio;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_scores_evidencia_coherente on antifraude.scores_evidencia;
create trigger trg_scores_evidencia_coherente
  before insert on antifraude.scores_evidencia
  for each row execute function antifraude.scores_evidencia_coherente();

-- -----------------------------------------------------------------------------
-- scores — el score OFICIAL del reporte (una fila por análisis)
-- -----------------------------------------------------------------------------
create table if not exists antifraude.scores (
  id                        uuid primary key default gen_random_uuid(),
  analisis_id               uuid not null references public.analisis(id),
  reporte_id                uuid not null references public.reportes(id),
  perfil_ejecucion_id       uuid not null references antifraude.perfiles_ejecucion(id),
  score_bruto               numeric(5,2) not null,
  score                     numeric(5,2) not null,
  umbral_bajo               numeric(5,2) not null,
  umbral_alto               numeric(5,2) not null,
  decision_umbral           public.decision_umbral not null,
  revision_sugerida         boolean not null default false,
  evidencia_determinante_id uuid references public.evidencias(id),
  probabilidad_plagio       numeric(5,4),
  probabilidad_fraude       numeric(5,4),
  vetos_aplicados           jsonb not null default '[]'::jsonb,
  senales_omitidas          jsonb not null default '[]'::jsonb,
  agregacion                jsonb not null,
  score_card                jsonb not null,
  calculado_en              timestamptz not null default now(),

  constraint scores_analisis_uq unique (analisis_id),
  constraint scores_rango        check (score       between 0 and 100),
  constraint scores_bruto_rango  check (score_bruto between 0 and 100),
  constraint scores_veto_baja    check (score <= score_bruto),
  constraint scores_umbrales     check (umbral_alto > umbral_bajo),
  constraint scores_plagio_rango check (probabilidad_plagio is null
                                        or probabilidad_plagio between 0 and 1),
  constraint scores_fraude_rango check (probabilidad_fraude is null
                                        or probabilidad_fraude between 0 and 1),
  -- Unión de los vetos de todas las evidencias: cada uno dice en cuál se disparó.
  constraint scores_vetos_esquema check (
    extensions.json_matches_schema(
      '{"type":"array","maxItems":51,"items":{"type":"object","additionalProperties":false,
          "required":["clave","evidencia_id","valor","umbral_veto","tope_score"],
          "properties":{"clave":{"type":"string","pattern":"^[a-z][a-z0-9_]{2,39}$"},
                        "evidencia_id":{"type":"string",
                          "pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},
                        "valor":{"type":"number"},"umbral_veto":{"type":"number"},
                        "tope_score":{"type":"integer","minimum":0,"maximum":100},
                        "operador":{"type":"string","enum":["gte","lte"]}}}}'::json,
      vetos_aplicados::json)),
  constraint scores_omitidas_esquema check (
    extensions.json_matches_schema(
      '{"type":"array","maxItems":32,"items":{"type":"object","additionalProperties":false,
          "required":["clave","motivo"],
          "properties":{"clave":{"type":"string","pattern":"^[a-z][a-z0-9_]{2,39}$"},
                        "motivo":{"type":"string","enum":["sin_sospecha_previa",
                                  "fuente_externa_no_disponible","dato_ausente","no_aplica",
                                  "desactivada_por_configuracion","senal_inactiva",
                                  "recurso_no_accesible","error_modelo"]}}}}'::json,
      senales_omitidas::json)),
  -- Resumen de la agregación (subconjunto laxo de score_card.v3 $.agregacion).
  constraint scores_agregacion_esquema check (
    extensions.json_matches_schema(
      '{"type":"object","required":["metodo","promedio","divergencia","revision_sugerida"],
        "properties":{
          "metodo":{"type":"string","enum":["minimo_con_consenso"]},
          "evidencias":{"type":"array","maxItems":3,"items":{"type":"object",
             "required":["evidencia_id","score","score_bruto","decision_umbral"],
             "properties":{"evidencia_id":{"type":"string"},
                           "score":{"type":"number"},"score_bruto":{"type":"number"},
                           "decision_umbral":{"type":"string","enum":["descartar","revisar","aceptar"]}}}},
          "promedio":{"type":"number","minimum":0,"maximum":100},
          "divergencia":{"type":"number","minimum":0,"maximum":100},
          "revision_sugerida":{"type":"boolean"},
          "evidencia_determinante_id":{"type":["string","null"]}}}'::json,
      agregacion::json)),
  -- score_card.v3 (subconjunto laxo del contrato: required y tipos; el detalle lo valida el paquete).
  constraint scores_card_esquema check (
    extensions.json_matches_schema(
      '{"type":"object",
        "required":["version","score","score_bruto","decision_umbral","perfil_id","calibrado",
                    "evidencias","agregacion","vetos","omitidas"],
        "properties":{
          "version":{"type":"integer","const":3},
          "score":{"type":"number","minimum":0,"maximum":100},
          "score_bruto":{"type":"number","minimum":0,"maximum":100},
          "decision_umbral":{"type":"string","enum":["descartar","revisar","aceptar"]},
          "umbral_bajo":{"type":"number"},"umbral_alto":{"type":"number"},
          "perfil_id":{"type":"string"},
          "perfil_clave":{"type":"string"},
          "calibrado":{"type":"boolean"},
          "probabilidad_plagio":{"type":["number","null"]},
          "probabilidad_fraude":{"type":["number","null"]},
          "revision_sugerida":{"type":"boolean"},
          "evidencia_determinante_id":{"type":["string","null"]},
          "evidencias":{"type":"array","minItems":1,"maxItems":3,"items":{"type":"object",
             "required":["evidencia_id","score","score_bruto","decision_umbral"],
             "properties":{"evidencia_id":{"type":"string"},
                           "score":{"type":"number"},"score_bruto":{"type":"number"},
                           "decision_umbral":{"type":"string","enum":["descartar","revisar","aceptar"]},
                           "senales":{"type":"array"},"vetos":{"type":"array"},
                           "omitidas":{"type":"array"}}}},
          "agregacion":{"type":"object",
             "required":["metodo","promedio","divergencia","revision_sugerida"],
             "properties":{"metodo":{"type":"string","enum":["minimo_con_consenso"]},
                           "promedio":{"type":"number"},"divergencia":{"type":"number"},
                           "revision_sugerida":{"type":"boolean"}}},
          "vetos":{"type":"array"},
          "omitidas":{"type":"array"},
          "senales_evaluadas":{"type":"integer"},
          "senales_catalogo":{"type":"integer"}}}'::json,
      score_card::json))
);

create index if not exists scores_reporte_idx on antifraude.scores (reporte_id, calculado_en desc);

comment on table antifraude.scores is
  'QTPillo: el score OFICIAL del reporte, una fila por corrida. Regla minimo_con_consenso: '
  'el reporte vale lo que su foto menos confiable (score = min de scores_evidencia); si las '
  'fotos no se ponen de acuerdo (promedio − mínimo > divergencia_max_puntos del perfil) sale '
  'con revision_sugerida. La base recomputa la agregación a partir de scores_evidencia.';
comment on column antifraude.scores.score_bruto is
  'Mínimo de los score_bruto por evidencia (suma ponderada ANTES de los vetos). Separarlo '
  'del final es lo que hace el veto explicable: el validador ve «el ensemble dio 68, pero '
  'un duplicado 0,96 lo limitó a 39».';
comment on column antifraude.scores.probabilidad_fraude is
  'SOLO puede tener valor si el perfil de la corrida tiene calibracion_id: sin calibración '
  'el score es una heurística ordenada, no una probabilidad, y presentarlo como tal sería '
  'una afirmación sin evidencia. Cuando existe, la calcula el motor con la calibración.';
comment on column antifraude.scores.evidencia_determinante_id is
  'La evidencia cuyo score fijó el mínimo: la foto que el validador tiene que mirar primero.';
comment on column antifraude.scores.score_card is
  'Snapshot congelado y transportable del desglose (score_card.v3). Redundante A PROPÓSITO '
  'con senales_antifraude y scores_evidencia: esas tablas son la fuente auditable; esto es lo '
  'que consumen API, backoffice y MCP sin rehacer el join.';

create or replace function antifraude.scores_coherente()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reporte_id uuid;
  v_perfil     uuid;
  v_bandas     jsonb;
  v_regla      jsonb;
  v_calibrado  boolean;
  v_min_score  numeric;
  v_min_bruto  numeric;
  v_promedio   numeric;
  v_max_plagio numeric;
  v_n          integer;
  v_det_score  numeric;
  v_esperada   public.decision_umbral;
  v_div        numeric;
  v_div_max    numeric;
begin
  select a.reporte_id, a.perfil_ejecucion_id into v_reporte_id, v_perfil
    from public.analisis a where a.id = new.analisis_id;
  if not found then
    raise exception 'analisis_inexistente: no hay analisis %', new.analisis_id;
  end if;
  if new.reporte_id <> v_reporte_id then
    raise exception 'score_reporte_incoherente: el analisis % pertenece al reporte %, no a %',
      new.analisis_id, v_reporte_id, new.reporte_id;
  end if;

  -- 1) El score se calcula con el perfil de la corrida, no con otro.
  if new.perfil_ejecucion_id is distinct from v_perfil then
    raise exception 'score_perfil_incoherente: el analisis corrio con el perfil %, no con %',
      coalesce(v_perfil::text, 'ninguno'), new.perfil_ejecucion_id;
  end if;

  select cb.valor, p.regla_agregacion, (p.calibracion_id is not null)
    into v_bandas, v_regla, v_calibrado
    from antifraude.perfiles_ejecucion p
    join public.configuraciones cb on cb.id = p.configuracion_bandas_id
   where p.id = new.perfil_ejecucion_id;

  -- 2) Las bandas registradas son las del perfil.
  if new.umbral_bajo <> (v_bandas ->> 'umbral_bajo')::numeric
  or new.umbral_alto <> (v_bandas ->> 'umbral_alto')::numeric then
    raise exception 'score_bandas_incoherente: umbrales %/% no son los del perfil (%/%)',
      new.umbral_bajo, new.umbral_alto, v_bandas ->> 'umbral_bajo', v_bandas ->> 'umbral_alto';
  end if;

  -- 3) Agregación: el reporte vale lo que su foto menos confiable.
  select min(se.score), min(se.score_bruto), avg(se.score), max(se.probabilidad_plagio), count(*)
    into v_min_score, v_min_bruto, v_promedio, v_max_plagio, v_n
    from antifraude.scores_evidencia se
   where se.analisis_id = new.analisis_id;

  if v_n = 0 then
    raise exception 'score_sin_evidencias: no hay scores_evidencia para el analisis %', new.analisis_id;
  end if;
  if new.score <> v_min_score or new.score_bruto <> v_min_bruto then
    raise exception 'score_agregacion_incoherente: score/score_bruto %/% no son el minimo por '
                    'evidencia %/%', new.score, new.score_bruto, v_min_score, v_min_bruto;
  end if;

  -- 4) Banda del score final.
  v_esperada := antifraude.banda_score(new.score, new.umbral_bajo, new.umbral_alto);
  if new.decision_umbral <> v_esperada then
    raise exception 'score_banda_incoherente: score % con umbrales %/% implica %, no %',
      new.score, new.umbral_bajo, new.umbral_alto, v_esperada, new.decision_umbral;
  end if;

  -- 5) La evidencia determinante es una de las que fijaron el mínimo.
  if new.evidencia_determinante_id is null then
    raise exception 'evidencia_determinante_incoherente: con al menos una evidencia hay un '
                    'minimo y evidencia_determinante_id no puede ser NULL';
  end if;
  select se.score into v_det_score
    from antifraude.scores_evidencia se
   where se.analisis_id = new.analisis_id and se.evidencia_id = new.evidencia_determinante_id;
  if v_det_score is null or v_det_score <> v_min_score then
    raise exception 'evidencia_determinante_incoherente: la evidencia % no es la del score minimo %',
      new.evidencia_determinante_id, v_min_score;
  end if;

  -- 6) Plagio del reporte = máximo entre evidencias (null si todas null).
  if new.probabilidad_plagio is distinct from v_max_plagio then
    raise exception 'plagio_agregacion_incoherente: probabilidad_plagio % no es el maximo por '
                    'evidencia %', new.probabilidad_plagio, v_max_plagio;
  end if;

  -- 7) score ≠ probabilidad sin calibración.
  if new.probabilidad_fraude is not null and not v_calibrado then
    raise exception 'probabilidad_sin_calibracion: el perfil % no tiene calibracion_id; '
                    'probabilidad_fraude debe ser NULL', new.perfil_ejecucion_id;
  end if;

  -- 8) Consenso: si las fotos divergen más de lo tolerado, hay que sugerir revisión.
  v_div_max := (v_regla ->> 'divergencia_max_puntos')::numeric;
  v_div     := v_promedio - v_min_score;
  if new.revision_sugerida <> (v_n > 1 and v_div > v_div_max) then
    raise exception 'revision_sugerida_incoherente: divergencia % con tope % y % evidencias '
                    'implica revision_sugerida = %', round(v_div, 2), v_div_max, v_n,
                    (v_n > 1 and v_div > v_div_max);
  end if;

  return new;
end;
$$;

drop trigger if exists trg_scores_coherente on antifraude.scores;
create trigger trg_scores_coherente
  before insert on antifraude.scores
  for each row execute function antifraude.scores_coherente();

-- Emisión de custodia del score (los decimales viajan x100 porque el payload los prohíbe).
create or replace function antifraude.scores_emitir_custodia()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_evidencias integer;
begin
  select count(*) into v_evidencias
    from antifraude.scores_evidencia se where se.analisis_id = new.analisis_id;

  perform public.emitir_custodia(
    new.reporte_id, 'score_calculado', 'ia', null, 'score', new.id,
    jsonb_build_object(
      'score_id',          new.id::text,
      'score_x100',        (new.score * 100)::bigint,
      'score_bruto_x100',  (new.score_bruto * 100)::bigint,
      'decision_umbral',   new.decision_umbral::text,
      'vetos',             jsonb_array_length(new.vetos_aplicados),
      'perfil_id',         new.perfil_ejecucion_id::text,
      'evidencias',        v_evidencias,
      'revision_sugerida', new.revision_sugerida));
  return null;
end;
$$;

drop trigger if exists trg_scores_custodia on antifraude.scores;
create trigger trg_scores_custodia
  after insert on antifraude.scores
  for each row execute function antifraude.scores_emitir_custodia();

-- El score vigente del reporte lo fija la base, no el worker.
create or replace function antifraude.scores_fijar_vigente()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.reportes r
     set score_vigente_id = new.id
   where r.id = new.reporte_id;
  return null;
end;
$$;

drop trigger if exists trg_scores_fijar_vigente on antifraude.scores;
create trigger trg_scores_fijar_vigente
  after insert on antifraude.scores
  for each row execute function antifraude.scores_fijar_vigente();

-- -----------------------------------------------------------------------------
-- evidencia_embeddings
-- -----------------------------------------------------------------------------
create table if not exists antifraude.evidencia_embeddings (
  id           uuid primary key default gen_random_uuid(),
  evidencia_id uuid not null references public.evidencias(id),
  modelo_id    uuid not null references public.modelos_ia(id),
  embedding    extensions.vector(768) not null,
  creado_en    timestamptz not null default now(),
  constraint evidencia_embeddings_uq unique (evidencia_id, modelo_id)
);

create index if not exists evidencia_embeddings_hnsw
  on antifraude.evidencia_embeddings using hnsw (embedding extensions.vector_cosine_ops)
  with (m = 16, ef_construction = 64);

comment on table antifraude.evidencia_embeddings is
  'QTPillo: vector de 768 dimensiones por (evidencia, modelo) para la señal '
  'embedding_near_dup. Índice HNSW con distancia coseno.';

-- Comparar vectores de modelos con dimensiones distintas no tiene sentido geométrico.
create or replace function antifraude.embeddings_dimension_valida()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dim smallint;
begin
  select m.dimension_embedding into v_dim
    from public.modelos_ia m where m.id = new.modelo_id;
  if v_dim is distinct from 768 then
    raise exception 'embedding_dimension_invalida: el modelo % declara dimension %, se espera 768',
      new.modelo_id, coalesce(v_dim::text, 'null');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_embeddings_dimension on antifraude.evidencia_embeddings;
create trigger trg_embeddings_dimension
  before insert on antifraude.evidencia_embeddings
  for each row execute function antifraude.embeddings_dimension_valida();

-- Búsqueda de casi-duplicados: la señal embedding_near_dup.
create or replace function antifraude.buscar_near_duplicates(
  p_evidencia_id uuid,
  p_umbral       real default 0.92,
  p_limite       integer default 5)
returns table (evidencia_id uuid, reporte_id uuid, similitud real)
language sql
stable
security definer
set search_path = ''
as $$
  with origen as (
    select ee.embedding, e.reporte_id
      from antifraude.evidencia_embeddings ee
      join public.evidencias e on e.id = ee.evidencia_id
     where ee.evidencia_id = p_evidencia_id
     limit 1
  )
  select ee.evidencia_id,
         e.reporte_id,
         (1 - (ee.embedding operator(extensions.<=>) o.embedding))::real as similitud
    from antifraude.evidencia_embeddings ee
    join public.evidencias e on e.id = ee.evidencia_id
   cross join origen o
   where ee.evidencia_id <> p_evidencia_id
     and e.reporte_id    <> o.reporte_id      -- no colisionar consigo mismo
     and (1 - (ee.embedding operator(extensions.<=>) o.embedding)) >= p_umbral
   order by ee.embedding operator(extensions.<=>) o.embedding
   limit p_limite;
$$;

comment on function antifraude.buscar_near_duplicates(uuid, real, integer) is
  'QTPillo: evidencias de OTROS reportes con similitud coseno >= p_umbral respecto a la '
  'dada. Excluye el propio reporte: dos fotos del mismo expediente no son un duplicado.';

-- -----------------------------------------------------------------------------
-- FK circular: reportes.score_vigente_id -> antifraude.scores
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'reportes_score_vigente_fk') then
    alter table public.reportes
      add constraint reportes_score_vigente_fk
      foreign key (score_vigente_id) references antifraude.scores(id);
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- Privilegios de las funciones de este lote
-- -----------------------------------------------------------------------------
revoke execute on function antifraude.banda_score(numeric, numeric, numeric)          from public;
revoke execute on function antifraude.buscar_near_duplicates(uuid, real, integer)     from public;
grant  execute on function antifraude.banda_score(numeric, numeric, numeric)          to qtpillo_worker;
grant  execute on function antifraude.buscar_near_duplicates(uuid, real, integer)     to qtpillo_worker;
