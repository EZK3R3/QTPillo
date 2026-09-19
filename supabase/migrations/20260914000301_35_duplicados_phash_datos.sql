-- =============================================================================
-- QTPillo · migración 35 · duplicados exactos y pHash
-- CA: CA-pixelguard-duplicados-phash
-- Depende de: lote 34 (CA3 integrado)
-- Append-only: no modifica payloads históricos ni la función legacy de vecinos.
-- =============================================================================
begin;

do $$
begin
  if not exists (select 1 from public.configuraciones
                 where clave = 'pipeline' and version = 3)
     or exists (select 1 from public.configuraciones
               where clave = 'pipeline' and version >= 4)
     or exists (select 1 from public.configuraciones
               where clave = 'pesos_senales' and version >= 2)
     or exists (select 1 from public.configuraciones
               where clave = 'umbrales_senales' and version >= 2) then
    raise exception 'precondicion_ca4_configuracion: se esperaba pipeline v3 y destinos 4/2/2 libres';
  end if;
end
$$;

-- sha256_dup necesita declarar que True es el estado peor.
alter table antifraude.senales_catalogo
  drop constraint if exists senales_catalogo_direccion;
alter table antifraude.senales_catalogo
  add constraint senales_catalogo_direccion check (
    direccion in ('mayor_es_peor','menor_es_peor','verdadero_es_bueno','verdadero_es_peor')
  );

create or replace function antifraude.senales_catalogo_coherente()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.normalizacion = 'escalon' and new.tipo_valor <> 'booleano' then
    raise exception 'senal_incoherente: escalon exige tipo_valor booleano (%)', new.clave;
  end if;
  if new.normalizacion = 'rampa' and new.tipo_valor <> 'continuo' then
    raise exception 'senal_incoherente: rampa exige tipo_valor continuo (%)', new.clave;
  end if;
  if new.tipo_valor = 'booleano'
     and new.direccion not in ('verdadero_es_bueno','verdadero_es_peor') then
    raise exception 'senal_incoherente: direccion booleana invalida (%)', new.clave;
  end if;
  if new.normalizacion = 'rampa'
     and not (new.params_default ? 'v_bueno' and new.params_default ? 'v_malo') then
    raise exception 'senal_params_incompletos: rampa de %', new.clave;
  end if;
  if new.normalizacion = 'escalon'
     and not (new.params_default ? 'p_verdadero'
              and new.params_default ? 'p_falso'
              and new.params_default ? 'p_nulo') then
    raise exception 'senal_params_incompletos: escalon de %', new.clave;
  end if;
  return new;
end;
$$;

insert into antifraude.senales_catalogo (
  clave, familia, etapa, ambito, tipo_valor, unidad, direccion, normalizacion,
  params_default, politica, requiere_modelo, condicional, condicion,
  descripcion, explicacion_plantilla, orden_score_card, fuente
) values (
  'sha256_dup', 'duplicado', 'duplicados', 'evidencia', 'booleano', null,
  'verdadero_es_peor', 'escalon',
  '{"p_verdadero":0,"p_falso":100,"p_nulo":0}'::jsonb,
  'bloqueante', true, false, null,
  'Indica si los bytes del original coinciden exactamente con una evidencia histórica del mismo autor.',
  'El SHA-256 coincide exactamente con una evidencia histórica ({valor}).',
  39, 'hashlib.sha256 sobre bytes originales'
) on conflict (clave) do nothing;

update antifraude.senales_catalogo
   set politica = 'informativa', normalizacion = 'identidad', params_default = '{}'::jsonb,
       direccion = 'menor_es_peor', requiere_modelo = true,
       descripcion = 'Distancia de Hamming del pHash a la evidencia histórica más cercana del mismo autor.',
       explicacion_plantilla = 'El pHash difiere en {valor} bits de una evidencia histórica (umbral {umbral}).'
 where clave = 'phash_dup';

-- La política efectiva es una propiedad del perfil fijado, no del catálogo mutable.
create or replace function antifraude.politica_senal_perfil(
  p_perfil_id uuid, p_clave text
) returns public.politica_senal
language sql stable security definer set search_path = '' as $$
  select case
    when p_clave = 'phash_dup'
     and (cu.valor #>> '{senales,phash_dup,veto}') is not null
       then 'bloqueante'::public.politica_senal
    when p_clave = 'phash_dup'
     and coalesce((cw.valor -> 'familias' -> 'duplicado' -> 'senales' ->> 'phash_dup')::numeric, 0) > 0
       then 'bloqueante'::public.politica_senal
    else coalesce(sc.politica, 'informativa'::public.politica_senal)
  end
  from antifraude.perfiles_ejecucion p
  join public.configuraciones cw on cw.id = p.configuracion_pesos_id
  join public.configuraciones cu on cu.id = p.configuracion_umbrales_id
  left join antifraude.senales_catalogo sc on sc.clave = p_clave
 where p.id = p_perfil_id;
$$;

-- Proyección común de perfiles: la configuración almacenada sigue cerrada y
-- válida contra umbrales_senales.v1; familia/política solo aparecen en el RPC.
create or replace function antifraude.perfil_vigente()
returns table (perfil_id uuid, clave text, calibrado boolean, pipeline jsonb,
  pesos jsonb, umbrales jsonb, bandas jsonb, regla_agregacion jsonb, modelos jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id, p.clave, p.calibracion_id is not null, cp.valor, cw.valor,
    cu.valor || jsonb_build_object('senales', coalesce((
      select jsonb_object_agg(x.key, x.value || jsonb_build_object(
        'familia', sc.familia::text,
        'politica', antifraude.politica_senal_perfil(p.id, x.key)))
      from jsonb_each(cu.valor -> 'senales') x
      join antifraude.senales_catalogo sc on sc.clave=x.key
    ), '{}'::jsonb)), cb.valor, p.regla_agregacion,
    coalesce((select jsonb_agg(jsonb_build_object(
      'etapa',pm.etapa::text,'modelo_id',pm.modelo_id::text,'clave',m.clave,
      'version',m.version,
      'productor_id',case when m.clave='hash-phash-imagehash' then 'duplicados_hashes' else m.clave end,
      'senales_esperadas',case
        when m.clave='hash-phash-imagehash' then '["sha256_dup","phash_dup"]'::jsonb
        when m.clave='embedding-dinov2-base' and pm.etapa::text='duplicados' then '["embedding_near_dup"]'::jsonb
        when m.clave='motor-reglas-pico-placa' then '["gps_en_ciudad","hora_vs_sol","exif_gps_desvio","clima_coherente","osm_coherente"]'::jsonb
        when m.clave='deteccion-objetos' then '["calidad_imagen"]'::jsonb else '[]'::jsonb end,
       'insumos',case when m.clave in ('embedding-dinov2-base','hash-phash-imagehash') and pm.etapa::text='duplicados'
         then '["original","vecinos"]'::jsonb when m.clave='motor-reglas-pico-placa'
         then '["metadatos","resultados_previos"]'::jsonb else '["original"]'::jsonb end
       ) || case when m.clave='hash-phash-imagehash' then jsonb_build_object('timeout_ms',1000) else '{}'::jsonb end
     order by pm.etapa::text,m.clave) from antifraude.perfil_modelos pm
      join public.modelos_ia m on m.id=pm.modelo_id where pm.perfil_id=p.id),'[]'::jsonb)
  from antifraude.perfiles_ejecucion p
  join public.configuraciones cp on cp.id=p.configuracion_pipeline_id
  join public.configuraciones cw on cw.id=p.configuracion_pesos_id
  join public.configuraciones cu on cu.id=p.configuracion_umbrales_id
  join public.configuraciones cb on cb.id=p.configuracion_bandas_id
  where p.estado='vigente' and p.vigencia @> now() and not public.app_es_anonimo() limit 1;
$$;

create or replace function antifraude.perfil_por_id(p_perfil_id uuid)
returns table (perfil_id uuid, clave text, calibrado boolean, pipeline jsonb,
  pesos jsonb, umbrales jsonb, bandas jsonb, regla_agregacion jsonb, modelos jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id, p.clave, p.calibracion_id is not null, cp.valor, cw.valor,
    cu.valor || jsonb_build_object('senales', coalesce((
      select jsonb_object_agg(x.key, x.value || jsonb_build_object(
        'familia', sc.familia::text,
        'politica', antifraude.politica_senal_perfil(p.id, x.key)))
      from jsonb_each(cu.valor -> 'senales') x
      join antifraude.senales_catalogo sc on sc.clave=x.key
    ), '{}'::jsonb)), cb.valor, p.regla_agregacion,
    coalesce((select jsonb_agg(jsonb_build_object(
      'etapa',pm.etapa::text,'modelo_id',pm.modelo_id::text,'clave',m.clave,'version',m.version,
      'productor_id',case when m.clave='hash-phash-imagehash' then 'duplicados_hashes' else m.clave end,
      'senales_esperadas',case when m.clave='hash-phash-imagehash' then '["sha256_dup","phash_dup"]'::jsonb
        when m.clave='embedding-dinov2-base' and pm.etapa::text='duplicados' then '["embedding_near_dup"]'::jsonb else '[]'::jsonb end,
       'insumos',case when m.clave in ('embedding-dinov2-base','hash-phash-imagehash') and pm.etapa::text='duplicados'
         then '["original","vecinos"]'::jsonb else '["original"]'::jsonb end
       ) || case when m.clave='hash-phash-imagehash' then jsonb_build_object('timeout_ms',1000) else '{}'::jsonb end
     order by pm.etapa::text,m.clave) from antifraude.perfil_modelos pm
      join public.modelos_ia m on m.id=pm.modelo_id where pm.perfil_id=p.id),'[]'::jsonb)
  from antifraude.perfiles_ejecucion p
  join public.configuraciones cp on cp.id=p.configuracion_pipeline_id
  join public.configuraciones cw on cw.id=p.configuracion_pesos_id
  join public.configuraciones cu on cu.id=p.configuracion_umbrales_id
  join public.configuraciones cb on cb.id=p.configuracion_bandas_id
  where p.id=p_perfil_id and p.estado in ('vigente','retirado')
    and (coalesce(nullif(current_setting('role',true),'none'),session_user)='qtpillo_worker'
         or public.app_es_validador());
$$;

-- Persistencia write-once del pHash. Repetir el mismo valor es idempotente.
create or replace function public.fijar_phash(p_evidencia_id uuid, p_phash text)
returns bit(64)
language plpgsql security definer set search_path = '' as $$
declare
  esperado bit(64);
  actual bit(64);
begin
  if p_phash is null or p_phash !~ '^[0-9a-f]{16}$' then
    raise exception 'phash_invalido: se requiere hex lowercase de 16 caracteres';
  end if;
  esperado := ('x' || p_phash)::bit(64);
  select e.phash into actual
    from public.evidencias e
   where e.id = p_evidencia_id and e.tipo = 'original';
  if not found then
    raise exception 'evidencia_original_inexistente: no se puede fijar pHash';
  end if;
  if actual is not null and actual <> esperado then
    raise exception 'phash_inmutable: no se puede reemplazar un pHash fijado';
  end if;
  update public.evidencias
     set phash = coalesce(phash, esperado)
   where id = p_evidencia_id and tipo = 'original';
  return esperado;
end;
$$;

-- Vecinos históricos estructurados. La función legacy buscar_near_duplicates queda intacta.
create or replace function antifraude.buscar_vecinos_estructurado(
  p_evidencia_id uuid, p_ventana_dias integer, p_limite integer
) returns table (
  origen_evidencia_id uuid, evidencia_id uuid, reporte_id uuid,
  sha256_servidor text, phash bit(64), distancia_hamming integer, creado_en timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  autor uuid;
  creado timestamptz;
  phash_actual bit(64);
begin
  if p_ventana_dias not between 1 and 3650 or p_limite not between 1 and 1000 then
    raise exception 'vecinos_parametros_invalidos: ventana 1..3650 y limite 1..1000';
  end if;
  select r.autor_id, e.creado_en, e.phash
    into autor, creado, phash_actual
    from public.evidencias e join public.reportes r on r.id = e.reporte_id
   where e.id = p_evidencia_id and e.tipo = 'original' and e.derivada_de is null;
  if not found then
    raise exception 'evidencia_original_inexistente: no hay evidencia consultable';
  end if;
  return query
  select p_evidencia_id, e.id, e.reporte_id, e.sha256_servidor, e.phash,
         case when phash_actual is null or e.phash is null then null
               else (select sum((get_bit(phash_actual, n) <> get_bit(e.phash, n))::integer)
                       from generate_series(0,63) n)::integer end,
         e.creado_en
    from public.evidencias e
    join public.reportes r on r.id = e.reporte_id
   where r.autor_id = autor
     and e.tipo = 'original' and e.derivada_de is null
     and e.reporte_id <> (select origen.reporte_id from public.evidencias origen
                            where origen.id = p_evidencia_id)
     and (e.creado_en, e.id) < (creado, p_evidencia_id)
     and e.creado_en >= creado - make_interval(days => p_ventana_dias)
   order by (e.sha256_servidor = (select origen.sha256_servidor from public.evidencias origen
                                   where origen.id = p_evidencia_id)) desc,
            (case when phash_actual is null or e.phash is null then null
                  else (select sum((get_bit(phash_actual, n) <> get_bit(e.phash, n))::integer)
                          from generate_series(0,63) n) end) nulls last,
            e.creado_en desc, e.id
   limit p_limite;
end;
$$;

revoke all on function public.fijar_phash(uuid,text) from public, anon, authenticated;
grant execute on function public.fijar_phash(uuid,text) to qtpillo_worker;
revoke all on function antifraude.politica_senal_perfil(uuid,text) from public, anon, authenticated;
grant execute on function antifraude.politica_senal_perfil(uuid,text) to qtpillo_worker, authenticated;
revoke all on function antifraude.buscar_vecinos_estructurado(uuid,integer,integer) from public, anon, authenticated;
grant execute on function antifraude.buscar_vecinos_estructurado(uuid,integer,integer) to qtpillo_worker;

-- La coherencia PostgreSQL replica el filtro de score.py para pHash informativo.
create or replace function antifraude.scores_evidencia_coherente()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_reporte uuid; v_perfil uuid; v_bandas jsonb; v_pipeline jsonb;
  v_bajo numeric; v_alto numeric; v_esperada public.decision_umbral;
  v_tope numeric; v_contrib numeric; v_peso numeric; v_n integer;
  v_minimo integer; v_familia text; v_min_dup numeric; v_plagio numeric;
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
  if v_tope is null and new.score <> new.score_bruto then raise exception 'score_sin_veto_distinto'; end if;
  if v_tope is not null and new.score <> least(new.score_bruto, v_tope) then raise exception 'score_veto_incoherente'; end if;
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

drop trigger if exists trg_scores_evidencia_coherente on antifraude.scores_evidencia;
create trigger trg_scores_evidencia_coherente before insert on antifraude.scores_evidencia
for each row execute function antifraude.scores_evidencia_coherente();
commit;
