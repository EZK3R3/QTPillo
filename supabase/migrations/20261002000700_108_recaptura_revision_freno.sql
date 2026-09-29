-- =============================================================================
-- QTPillo · lote 108 · freno de recaptura confirmada en la coherencia de scores
-- Fuente: CA-recaptura-revision-humana (plan #7286, D6/D8/D12/D13).
-- Depende de: 09 (scores_coherente, scores_evidencia_coherente), 35 ca4
--             (definición vigente de scores_evidencia_coherente), 63 (shadow
--             de recaptura), 97 (politica_senal_perfil).
-- Forward-only · Idempotente: create or replace con la misma firma.
-- =============================================================================
-- Qué garantiza:
--   1. Un helper `antifraude.recaptura_confirmada(analisis[, evidencia])` relee
--      `senales_antifraude` con la MISMA conjunción que
--      `recaptura_freno.foto_confirmada` (D1–D4): familia `recaptura` +
--      `moire_fft`, estado `shadow|evaluada`, `detalle.estado_detector =
--      'evaluada'`, confianza de la medición >= 0.90, al menos una categoría
--      compatible y origen real (corrida y detalle).
--   2. `scores_evidencia_coherente` tolera el freno: una evidencia confirmada
--      puede quedar en `least(score_bruto, topes de veto, umbral_alto - 1)`.
--      Sin confirmación, la regla original no cambia (mismos códigos de error).
--   3. `scores_coherente` paso 8: `revision_sugerida` es divergencia OR
--      recaptura confirmada en la corrida. Los pasos 3 (score = min por
--      evidencia), 4 (banda), 5 (determinante), 6 y 7 quedan INTACTOS porque
--      el freno capa por evidencia (D6).
--   4. NO reescribe históricos: el freno solo describe corridas nuevas; ningún
--      UPDATE ni backfill.
-- TR: el freno se aplica por evidencia (D6) y no como veto, por lo que ambos
--     triggers de score lo reconocen explícitamente; la alternativa (capar solo
--     el reporte) habría exigido relajar el paso 3 y cambiar la aritmética web.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- Helper de confirmación (misma tabla de verdad que PixelGuard).
-- -----------------------------------------------------------------------------
create or replace function antifraude.recaptura_confirmada(
  p_analisis uuid,
  p_evidencia uuid default null
) returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    exists (
      select 1
        from public.analisis a
       where a.id = p_analisis
         and a.origen_dato = 'real'
    )
    and exists (
      select 1
        from antifraude.senales_antifraude sa
       where sa.analisis_id = p_analisis
         and (p_evidencia is null or sa.evidencia_id = p_evidencia)
         and sa.familia = 'recaptura'
         and sa.clave = 'moire_fft'
         and sa.estado_evaluacion in ('shadow', 'evaluada')
         and (sa.detalle ->> 'estado_detector') = 'evaluada'
         and coalesce(sa.detalle ->> 'origen_dato', 'real') <> 'simulado'
         and sa.confianza is not null
         and sa.confianza >= 0.90
         and exists (
           select 1
             from jsonb_array_elements_text(sa.detalle -> 'categorias') cat
            where cat in (
              'moire', 'cuadricula_pixeles', 'bandas_refresco', 'reflejos'
            )
         )
    );
$$;

comment on function antifraude.recaptura_confirmada(uuid, uuid) is
  'Recaptura confirmada por foto (o por corrida si p_evidencia es NULL): señal '
  'moire_fft en shadow|evaluada con detalle.estado_detector evaluada, confianza '
  'de la medición >= 0.90, al menos una categoría compatible y origen real. '
  'Espeja recaptura_freno.foto_confirmada (D1–D4); no usa el indicador numérico.';

revoke all on function antifraude.recaptura_confirmada(uuid, uuid)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_simulador;

-- -----------------------------------------------------------------------------
-- scores_evidencia_coherente: el freno capa el score de la evidencia.
-- -----------------------------------------------------------------------------
create or replace function antifraude.scores_evidencia_coherente()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_reporte uuid; v_perfil uuid; v_bandas jsonb; v_pipeline jsonb;
  v_bajo numeric; v_alto numeric; v_esperada public.decision_umbral;
  v_tope numeric; v_contrib numeric; v_peso numeric; v_n integer;
  v_minimo integer; v_familia text; v_min_dup numeric; v_plagio numeric;
  v_freno boolean;
begin
  select a.reporte_id, a.perfil_ejecucion_id into v_reporte, v_perfil
    from public.analisis a where a.id = new.analisis_id;
  if not found then raise exception 'analisis_inexistente: no hay analisis'; end if;
  if v_perfil is null then
    raise exception 'analisis_sin_perfil: no hay perfil de ejecución';
  end if;
  if (select e.reporte_id from public.evidencias e where e.id = new.evidencia_id) is distinct from v_reporte
    then raise exception 'scores_ev_evidencia_ajena: evidencia fuera del reporte'; end if;
  select cb.valor, cp.valor into v_bandas, v_pipeline
    from antifraude.perfiles_ejecucion p
    join public.configuraciones cb on cb.id = p.configuracion_bandas_id
    join public.configuraciones cp on cp.id = p.configuracion_pipeline_id where p.id = v_perfil;
  v_bajo := (v_bandas ->> 'umbral_bajo')::numeric; v_alto := (v_bandas ->> 'umbral_alto')::numeric;
  if new.score > new.score_bruto then raise exception 'score_mayor_que_bruto'; end if;
  v_esperada := antifraude.banda_score(new.score, v_bajo, v_alto);
  if new.decision_umbral <> v_esperada then raise exception 'score_banda_incoherente'; end if;
  select min((v ->> 'tope_score')::numeric) into v_tope from jsonb_array_elements(new.vetos_aplicados) v;
  v_freno := antifraude.recaptura_confirmada(new.analisis_id, new.evidencia_id);
  if v_freno then
    -- Freno de recaptura confirmada: tope de revisión derivado (umbral_alto - 1).
    if new.score <> least(new.score_bruto, coalesce(v_tope, new.score_bruto), v_alto - 1) then
      raise exception 'score_freno_incoherente: score % no es min(score_bruto %, topes %, freno %)',
        new.score, new.score_bruto, v_tope, v_alto - 1;
    end if;
  else
    if v_tope is null and new.score <> new.score_bruto then raise exception 'score_sin_veto_distinto'; end if;
    if v_tope is not null and new.score <> least(new.score_bruto, v_tope) then raise exception 'score_veto_incoherente'; end if;
  end if;
  select coalesce(sum(sa.contribucion),0), coalesce(sum(sa.peso),0), count(*)
    into v_contrib, v_peso, v_n from antifraude.senales_antifraude sa
   where sa.analisis_id = new.analisis_id and sa.evidencia_id = new.evidencia_id
     and sa.estado_evaluacion = 'evaluada';
  if new.senales_evaluadas <> v_n then raise exception 'senales_evaluadas_incoherente'; end if;
  v_minimo := coalesce((v_pipeline ->> 'minimo_senales')::integer,0);
  if v_n < v_minimo then raise exception 'senales_insuficientes'; end if;
  for v_familia in select jsonb_array_elements_text(coalesce(v_pipeline -> 'familias_obligatorias','[]'::jsonb)) loop
    if not exists (select 1 from antifraude.senales_antifraude sa where sa.analisis_id=new.analisis_id
      and sa.evidencia_id=new.evidencia_id and sa.estado_evaluacion='evaluada' and sa.familia::text=v_familia)
      then raise exception 'senales_insuficientes: familia obligatoria'; end if;
  end loop;
  if abs(new.score_bruto-v_contrib)>0.05 then raise exception 'score_bruto_incoherente'; end if;
  if abs(v_peso-1)>0.001 then raise exception 'pesos_no_renormalizados'; end if;
  select min(sa.puntaje) into v_min_dup from antifraude.senales_antifraude sa
   where sa.analisis_id=new.analisis_id and sa.evidencia_id=new.evidencia_id
     and sa.estado_evaluacion='evaluada' and sa.familia='duplicado'
     and antifraude.politica_senal_perfil(v_perfil, sa.clave) <> 'informativa';
  if v_min_dup is null and new.probabilidad_plagio is not null then raise exception 'plagio_sin_senales'; end if;
  if v_min_dup is not null then
    v_plagio := round((100-v_min_dup)/100,4);
    if new.probabilidad_plagio is null or abs(new.probabilidad_plagio-v_plagio)>0.0001 then
      raise exception 'plagio_incoherente';
    end if;
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- scores_coherente: revisión = divergencia OR recaptura confirmada.
-- -----------------------------------------------------------------------------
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
  v_revision   boolean;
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

  -- 8) Consenso: divergencia de fotos O recaptura confirmada piden revisión.
  v_div_max := (v_regla ->> 'divergencia_max_puntos')::numeric;
  v_div     := v_promedio - v_min_score;
  v_revision := (v_n > 1 and v_div > v_div_max)
                or antifraude.recaptura_confirmada(new.analisis_id);
  if new.revision_sugerida <> v_revision then
    raise exception 'revision_sugerida_incoherente: divergencia % con tope % y % evidencias '
                    'implica revision_sugerida = %', round(v_div, 2), v_div_max, v_n,
                    v_revision;
  end if;

  return new;
end;
$$;

commit;
