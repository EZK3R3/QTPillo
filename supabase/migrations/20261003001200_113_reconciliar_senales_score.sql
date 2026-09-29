-- HF-coherencia-senales-score · reconciliación por par de señales + score.
--
-- Problema: `qtpillo_worker` solo tiene SELECT, INSERT sobre
-- antifraude.senales_antifraude y antifraude.scores_evidencia (lote 14) y RLS
-- sin policies FOR DELETE/UPDATE. Un reintento de la misma corrida conservaba
-- las señales del intento previo (`on conflict do nothing`) y el BEFORE INSERT
-- de `scores_evidencia_coherente` (que se dispara aunque la fila se descarte)
-- comparaba el recálculo contra ese estado congelado → `senales_evaluadas_incoherente`.
--
-- Solución: una RPC SECURITY DEFINER (patrón `fijar_phash` /
-- `fijar_embedding_ca5`) que concentra el privilegio de escritura en el objeto y
-- reconcilia D1 (borrar claves ausentes + upsert de señales) y D2 (upsert del
-- score) en una sola invocación, sin ensanchar los grants de tabla del worker.
--
-- Depende de: 02 (enums), 09 (tablas y triggers de coherencia), 14 (rol y
-- grants), 62 (valor `shadow` de public.estado_senal).

begin;

create or replace function antifraude.reconciliar_senales_score(
  p_analisis_id uuid,
  p_evidencia_id uuid,
  p_senales jsonb,
  p_score jsonb
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_claves text[];
  v_senal  jsonb;
begin
  if p_analisis_id is null or p_evidencia_id is null then
    raise exception 'reconciliar_parametros_invalidos: analisis_id y evidencia_id son obligatorios';
  end if;
  if p_senales is null or jsonb_typeof(p_senales) <> 'array' then
    raise exception 'reconciliar_senales_invalidas: p_senales debe ser un arreglo jsonb';
  end if;
  if p_score is null or jsonb_typeof(p_score) <> 'object' then
    raise exception 'reconciliar_score_invalido: p_score debe ser un objeto jsonb';
  end if;

  select coalesce(array_agg(e ->> 'clave'), '{}'::text[])
    into v_claves
    from jsonb_array_elements(p_senales) e;

  -- D1a: el par queda EXACTAMENTE con las claves del intento actual. Con el
  -- arreglo vacío `clave <> all('{}')` es verdadero para toda fila y el par se
  -- limpia por completo.
  delete from antifraude.senales_antifraude
   where analisis_id = p_analisis_id
     and evidencia_id = p_evidencia_id
     and clave <> all(v_claves);

  -- D1b: upsert (DO UPDATE) de las señales del intento actual. El contrato de la
  -- base (`senales_antifraude_coherente`) prohíbe valor/valor_bool en señales no
  -- evaluadas (incluida shadow): el indicador crudo del shadow viaja en `detalle`
  -- y nunca aporta al score (peso 0).
  for v_senal in select jsonb_array_elements(p_senales) loop
    insert into antifraude.senales_antifraude
      (analisis_id, evidencia_id, familia, clave, estado_evaluacion,
       motivo_omision, valor, valor_bool, puntaje, confianza,
       peso_nominal, peso, umbral_aplicado, modelo_id,
       evidencia_salida_id, explicacion, detalle)
    values (
      p_analisis_id,
      p_evidencia_id,
      (v_senal ->> 'familia')::public.familia_senal,
      (v_senal ->> 'clave'),
      coalesce(v_senal ->> 'estado_evaluacion', 'evaluada')::public.estado_senal,
      (v_senal ->> 'motivo_omision'),
      case when coalesce(v_senal ->> 'estado_evaluacion', 'evaluada') = 'shadow'
             then null else (v_senal ->> 'valor')::numeric end,
      case when coalesce(v_senal ->> 'estado_evaluacion', 'evaluada') = 'shadow'
             then null else (v_senal ->> 'valor_bool')::boolean end,
      (v_senal ->> 'puntaje')::numeric,
      (v_senal ->> 'confianza')::numeric,
      coalesce((v_senal ->> 'peso_nominal')::numeric, (v_senal ->> 'peso')::numeric, 0),
      coalesce((v_senal ->> 'peso')::numeric, 0),
      (v_senal ->> 'umbral_aplicado')::numeric,
      (v_senal ->> 'modelo_id')::uuid,
      (v_senal ->> 'evidencia_salida_id')::uuid,
      coalesce(v_senal ->> 'explicacion', 'PixelGuard'),
      coalesce(v_senal -> 'detalle', '{}'::jsonb)
    )
    on conflict (analisis_id, evidencia_id, clave) do update set
      familia            = excluded.familia,
      estado_evaluacion  = excluded.estado_evaluacion,
      motivo_omision     = excluded.motivo_omision,
      valor              = excluded.valor,
      valor_bool         = excluded.valor_bool,
      puntaje            = excluded.puntaje,
      confianza          = excluded.confianza,
      peso_nominal       = excluded.peso_nominal,
      peso               = excluded.peso,
      umbral_aplicado    = excluded.umbral_aplicado,
      modelo_id          = excluded.modelo_id,
      evidencia_salida_id = excluded.evidencia_salida_id,
      explicacion        = excluded.explicacion,
      detalle            = excluded.detalle;
  end loop;

  -- D2: el score del par con el resultado del intento actual, no first-write-wins.
  -- El BEFORE INSERT de `scores_evidencia_coherente` ve las señales ya
  -- reconciliadas (D1) porque corre dentro de esta misma transacción.
  insert into antifraude.scores_evidencia
    (analisis_id, evidencia_id, score_bruto, score, decision_umbral,
     probabilidad_plagio, vetos_aplicados, senales_evaluadas,
     senales_omitidas, confianza_media)
  values (
    p_analisis_id,
    p_evidencia_id,
    (p_score ->> 'score_bruto')::numeric,
    (p_score ->> 'score')::numeric,
    (p_score ->> 'decision_umbral')::public.decision_umbral,
    (p_score ->> 'probabilidad_plagio')::numeric,
    coalesce(p_score -> 'vetos_aplicados', '[]'::jsonb),
    coalesce((p_score ->> 'senales_evaluadas')::smallint, 0),
    coalesce(p_score -> 'senales_omitidas', '[]'::jsonb),
    (p_score ->> 'confianza_media')::numeric
  )
  on conflict (analisis_id, evidencia_id) do update set
    score_bruto        = excluded.score_bruto,
    score              = excluded.score,
    decision_umbral    = excluded.decision_umbral,
    probabilidad_plagio = excluded.probabilidad_plagio,
    vetos_aplicados    = excluded.vetos_aplicados,
    senales_evaluadas  = excluded.senales_evaluadas,
    senales_omitidas   = excluded.senales_omitidas,
    confianza_media    = excluded.confianza_media;
end;
$$;

revoke all on function antifraude.reconciliar_senales_score(uuid, uuid, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function antifraude.reconciliar_senales_score(uuid, uuid, jsonb, jsonb)
  to qtpillo_worker;

commit;
