-- =============================================================================
-- QTPillo · lote 132 · casos parecidos ya decididos por el equipo
-- Fuente: docs/arquitectura/modelo-datos.md (§7.2 casos_parecidos) ·
--         docs/arquitectura/decisiones.md (DA-66 supresión k, DA-67 origen por el score
--         vigente, DA-85 casos parecidos por firma estructurada con k >= 5, no por similitud
--         de fotos) · packages/contracts/schemas/casos_parecidos.v1.json
-- Depende de: 02 (origen_dato, accion_decision, categoria_motivo, tipo_vehiculo,
--             fuente_clasificacion), 03 (app_es_validador, app_es_anonimo), 04
--             (configuraciones: mapa_calor), 08 (clasificaciones, vehiculos_reporte), 09
--             (antifraude.scores), 11 (decisiones), 28 (neurocnt_ejecuciones,
--             extracciones_visuales, hechos_visuales), 37 (mapa_calor.k_minimo)
-- Idempotente: sí (create or replace con la misma firma, revoke y grant repetibles; sin datos)
-- =============================================================================
-- Qué garantiza:
--   1. casos_parecidos(p_reporte_id, p_origen) devuelve casos_parecidos.v1 a validación y
--      administración con cuenta y al rol de conexión qtpillo_worker; a cualquier otro, 42501
--      casos_parecidos_no_autorizado. P0001 origen_invalido con p_origen nulo y P0001
--      casos_parecidos_reporte_inexistente si el reporte no existe.
--   2. La firma de un reporte es la de la propuesta del sistema: la clasificación vigente si
--      no es humana; si no, la que la última decisión tuvo delante (clasificacion_ia_id); si
--      no, la última no humana con código. Lleva código, literal, fuente, tipo de vehículo
--      (el del vehículo objetivo o, sin él, el declarado) y los hechos clave de la última
--      extracción visual válida (clave y valor, sin indeterminados, ordenados por clave).
--   3. El universo son los otros reportes cuyo score vigente sale de un análisis con
--      origen_dato = p_origen (DA-67) y cuya última decisión es aprobar o rechazar. Se compara
--      por niveles, 1 (código, literal, fuente, tipo y hechos), 2 (código, literal y tipo) y
--      3 (código), y se responde con el primer nivel que reúne k casos, k = greatest(5,
--      k_minimo de mapa_calor). Los grupos por última decisión con menos de k casos se suman
--      en otros. Sin propuesta con código o sin k casos en ningún nivel, la respuesta va
--      suprimida (sin_propuesta | casos_insuficientes).
--   4. La salida no lleva ids, placas, fechas (salvo generado_en), textos ni coordenadas: es
--      una referencia del equipo, no evidencia del caso.
--   5. EXECUTE: authenticated y qtpillo_worker; casos_parecidos_firma no la ejecuta nadie.
-- =============================================================================
begin;

-- -----------------------------------------------------------------------------
-- 1. casos_parecidos_firma — firma estructurada de la propuesta de un reporte
-- -----------------------------------------------------------------------------
create or replace function public.casos_parecidos_firma(p_reporte_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_reporte public.reportes%rowtype;
  v_cla     public.clasificaciones%rowtype;
  v_cla_id  uuid;
  v_tipo    public.tipo_vehiculo;
  v_hechos  jsonb;
begin
  select * into v_reporte from public.reportes r where r.id = p_reporte_id;
  if not found then
    return null;
  end if;

  -- La propuesta del sistema: aprobar fija como vigente una clasificación humana, así que
  -- en un reporte decidido se usa la que la persona tuvo delante.
  select c.id into v_cla_id from public.clasificaciones c
   where c.id = v_reporte.clasificacion_vigente_id and c.fuente <> 'humano';
  if v_cla_id is null then
    select c.id into v_cla_id
      from public.decisiones d
      join public.clasificaciones c on c.id = d.clasificacion_ia_id and c.fuente <> 'humano'
     where d.reporte_id = p_reporte_id
     order by d.creado_en desc, d.id desc
     limit 1;
  end if;
  if v_cla_id is null then
    select c.id into v_cla_id from public.clasificaciones c
     where c.reporte_id = p_reporte_id and c.fuente <> 'humano' and c.codigo_infraccion is not null
     order by c.creado_en desc, c.id desc
     limit 1;
  end if;
  select * into v_cla from public.clasificaciones c where c.id = v_cla_id;
  if v_cla.id is null or v_cla.codigo_infraccion is null then
    return null;
  end if;

  select v.tipo_vehiculo into v_tipo from public.vehiculos_reporte v
   where v.reporte_id = p_reporte_id and v.es_objetivo;
  v_tipo := coalesce(v_tipo, v_reporte.tipo_vehiculo_declarado);

  -- Hechos clave de la última extracción visual válida del reporte.
  select coalesce(jsonb_agg(jsonb_build_object('clave', h.clave, 'valor', h.valor)
                            order by h.clave collate "C"), '[]'::jsonb)
    into v_hechos
    from (
      select distinct on (hv.clave) hv.clave,
             coalesce(to_jsonb(hv.valor_texto), to_jsonb(hv.valor_numero), to_jsonb(hv.valor_booleano)) as valor
        from public.hechos_visuales hv
       where hv.extraccion_id = (
               select x.id
                 from public.extracciones_visuales x
                 join public.neurocnt_ejecuciones e on e.id = x.ejecucion_id
                where e.reporte_id = p_reporte_id and x.estado = 'valida'
                order by x.creado_en desc, x.id desc
                limit 1)
         and not hv.indeterminado
         and hv.clave ~ '^[a-z][a-z_]*[.][a-z][a-z_]*$'
         and char_length(hv.clave) <= 60
         and (hv.valor_texto is null or (hv.valor_texto ~ '^[a-z0-9_]+$' and char_length(hv.valor_texto) <= 60))
         and (hv.valor_numero is null or hv.valor_numero between 0 and 1000)
       order by hv.clave, hv.orden
       limit 5) h;

  return jsonb_build_object(
    'codigo',        v_cla.codigo_infraccion,
    'literal',       v_cla.literal,
    'fuente',        v_cla.fuente,
    'tipo_vehiculo', v_tipo,
    'hechos',        v_hechos);
end;
$$;

comment on function public.casos_parecidos_firma(uuid) is
  'QTPillo: firma estructurada de la propuesta del sistema en un reporte (código, literal, '
  'fuente, tipo de vehículo y hechos clave) o null sin propuesta con código. Uso interno de '
  'casos_parecidos; sin EXECUTE para clientes.';

-- -----------------------------------------------------------------------------
-- 2. casos_parecidos
-- -----------------------------------------------------------------------------
-- Errores:
--   42501 casos_parecidos_no_autorizado         ni validación/administración con cuenta ni
--                                               qtpillo_worker
--   P0001 origen_invalido                       p_origen nulo
--   P0001 casos_parecidos_reporte_inexistente   p_reporte_id nulo o sin reporte
create or replace function public.casos_parecidos(
  p_reporte_id uuid,
  p_origen     public.origen_dato default 'real')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  -- current_user sería siempre el owner dentro de SECURITY DEFINER.
  v_rol_conexion text := coalesce(nullif(current_setting('role', true), 'none'), session_user::text);
  v_k            integer;
  v_firma        jsonb;
  v_nivel        integer;
  v_casos        integer;
  v_resultados   jsonb := '[]'::jsonb;
  v_publicados   integer := 0;
  v_vacia        jsonb;
  v_universo     jsonb;
begin
  if v_rol_conexion is distinct from 'qtpillo_worker'
     and ((select auth.uid()) is null or public.app_es_anonimo() or not public.app_es_validador()) then
    raise exception using errcode = '42501',
      message = 'casos_parecidos_no_autorizado: los casos parecidos son de validacion, administracion y el worker';
  end if;
  if p_origen is null then
    raise exception using errcode = 'P0001',
      message = 'origen_invalido: el origen es real o simulado';
  end if;
  if p_reporte_id is null or not exists (select 1 from public.reportes r where r.id = p_reporte_id) then
    raise exception using errcode = 'P0001',
      message = 'casos_parecidos_reporte_inexistente: el reporte no existe';
  end if;

  select greatest(5, least(100, coalesce((c.valor ->> 'k_minimo')::integer, 5)))
    into v_k
    from public.configuraciones c
   where c.clave = 'mapa_calor' and c.vigente_hasta is null;
  v_k := coalesce(v_k, 5);

  v_vacia := jsonb_build_object(
    'version', 1, 'origen', p_origen, 'k', v_k, 'suprimido', true, 'nivel', null,
    'firma', null, 'casos', null, 'resultados', '[]'::jsonb, 'otros', 0, 'generado_en', now());

  v_firma := public.casos_parecidos_firma(p_reporte_id);
  if v_firma is null then
    return v_vacia || jsonb_build_object('motivo_supresion', 'sin_propuesta');
  end if;

  -- Universo, una sola vez: cada caso con su coincidencia por nivel y su última decisión.
  select coalesce(jsonb_agg(jsonb_build_object(
           'n1', f.firma ->> 'codigo' = v_firma ->> 'codigo'
                 and (f.firma ->> 'literal') is not distinct from (v_firma ->> 'literal')
                 and (f.firma ->> 'fuente') = (v_firma ->> 'fuente')
                 and (f.firma ->> 'tipo_vehiculo') is not distinct from (v_firma ->> 'tipo_vehiculo')
                 and f.firma -> 'hechos' = v_firma -> 'hechos',
           'n2', f.firma ->> 'codigo' = v_firma ->> 'codigo'
                 and (f.firma ->> 'literal') is not distinct from (v_firma ->> 'literal')
                 and (f.firma ->> 'tipo_vehiculo') is not distinct from (v_firma ->> 'tipo_vehiculo'),
           'n3', f.firma ->> 'codigo' = v_firma ->> 'codigo',
           'accion', ud.accion,
           'codigo', case when ud.accion = 'aprobar' then ud.codigo_confirmado end,
           'literal', case when ud.accion = 'aprobar' then ud.literal_confirmado end,
           'categoria_motivo', case when ud.accion = 'rechazar' then ud.categoria_motivo end)), '[]'::jsonb)
    into v_universo
    -- Antes de calcular la firma (lo caro), los candidatos se acotan a los reportes del
    -- origen con alguna propuesta no humana del mismo código: la firma de un reporte sale de
    -- una de ellas, así que el filtro no descarta ningún caso. OFFSET 0 impide que el
    -- planificador calcule la firma antes de filtrar.
    from (select r.id
            from public.reportes r
            join antifraude.scores s on s.id = r.score_vigente_id
            join public.analisis a   on a.id = s.analisis_id
           where r.id <> p_reporte_id
             and a.origen_dato = p_origen
             and exists (select 1 from public.clasificaciones c
                          where c.reporte_id = r.id and c.fuente <> 'humano'
                            and c.codigo_infraccion = v_firma ->> 'codigo')
          offset 0) r
    cross join lateral (
      select d.accion, d.codigo_confirmado, d.literal_confirmado, d.categoria_motivo
        from public.decisiones d
       where d.reporte_id = r.id
       order by d.creado_en desc, d.id desc
       limit 1) ud
    cross join lateral (select public.casos_parecidos_firma(r.id) as firma) f
   where ud.accion in ('aprobar', 'rechazar')
     and f.firma is not null
     and f.firma ->> 'codigo' = v_firma ->> 'codigo';

  foreach v_nivel in array array[1, 2, 3] loop
    select count(*) into v_casos from jsonb_array_elements(v_universo) as u(caso)
     where (u.caso ->> ('n' || v_nivel))::boolean;
    exit when v_casos >= v_k;
  end loop;
  if v_casos < v_k then
    return v_vacia || jsonb_build_object('motivo_supresion', 'casos_insuficientes');
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('accion', g.accion, 'codigo', g.codigo,
                                               'literal', g.literal,
                                               'categoria_motivo', g.categoria_motivo, 'n', g.n)
                            order by g.n desc, g.accion, g.codigo, g.literal, g.categoria_motivo), '[]'::jsonb),
         coalesce(sum(g.n), 0)
    into v_resultados, v_publicados
    from (
      select u.caso ->> 'accion' as accion, u.caso ->> 'codigo' as codigo,
             u.caso ->> 'literal' as literal, u.caso ->> 'categoria_motivo' as categoria_motivo,
             count(*)::integer as n
        from jsonb_array_elements(v_universo) as u(caso)
       where (u.caso ->> ('n' || v_nivel))::boolean
       group by 1, 2, 3, 4
      having count(*) >= v_k
       order by count(*) desc, 1, 2, 3, 4
       limit 50) g;

  return jsonb_build_object(
    'version',          1,
    'origen',           p_origen,
    'k',                v_k,
    'suprimido',        false,
    'motivo_supresion', null,
    'nivel',            v_nivel,
    'firma',            case v_nivel
                          when 1 then v_firma
                          when 2 then v_firma || jsonb_build_object('fuente', null, 'hechos', '[]'::jsonb)
                          else v_firma || jsonb_build_object('literal', null, 'fuente', null,
                                                             'tipo_vehiculo', null, 'hechos', '[]'::jsonb)
                        end,
    'casos',            v_casos,
    'resultados',       v_resultados,
    'otros',            v_casos - v_publicados,
    'generado_en',      now());
end;
$$;

comment on function public.casos_parecidos(uuid, public.origen_dato) is
  'QTPillo: casos_parecidos.v1 — los otros reportes del mismo origen (DA-67) con la misma '
  'firma de propuesta y última decisión aprobar o rechazar, por niveles (1: código, literal, '
  'fuente, tipo y hechos; 2: código, literal y tipo; 3: código), con el primer nivel que reúne '
  'k = greatest(5, k_minimo de mapa_calor) casos y los grupos de menos de k en otros. '
  'Suprimida sin propuesta o sin k casos. Sin ids, placas, fechas, textos ni coordenadas: '
  'referencia del equipo, no evidencia. Validación y administración con cuenta y '
  'qtpillo_worker. Errores: 42501 casos_parecidos_no_autorizado; P0001 origen_invalido | '
  'casos_parecidos_reporte_inexistente.';

-- -----------------------------------------------------------------------------
-- 3. EXECUTE
-- -----------------------------------------------------------------------------
revoke all on function public.casos_parecidos_firma(uuid)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
revoke all on function public.casos_parecidos(uuid, public.origen_dato)
  from public, anon, authenticated, service_role, qtpillo_api, qtpillo_worker, qtpillo_simulador;
grant execute on function public.casos_parecidos(uuid, public.origen_dato) to authenticated, qtpillo_worker;

-- -----------------------------------------------------------------------------
-- 4. Comprobación final del estado
-- -----------------------------------------------------------------------------
do $$
declare
  v_rol text;
  f     record;
begin
  for f in
    select * from (values
      ('public.casos_parecidos(uuid,public.origen_dato)', true,  array['authenticated', 'qtpillo_worker']),
      ('public.casos_parecidos_firma(uuid)',              false, array[]::text[])
    ) as v(firma, definer, roles)
  loop
    if not exists (select 1 from pg_catalog.pg_proc p
                    where p.oid = f.firma::regprocedure
                      and p.prosecdef = f.definer
                      and p.provolatile = 's'
                      and p.proconfig = array['search_path=""']) then
      raise exception 'lote_132: % no tiene security definer = %, stable y search_path vacio',
        f.firma, f.definer;
    end if;
    foreach v_rol in array array['anon', 'authenticated', 'service_role', 'qtpillo_api',
                                 'qtpillo_worker', 'qtpillo_simulador'] loop
      if has_function_privilege(v_rol, f.firma, 'EXECUTE') <> (v_rol = any (f.roles)) then
        raise exception 'lote_132: EXECUTE de % sobre % no es el esperado', v_rol, f.firma;
      end if;
    end loop;
  end loop;
end
$$;

commit;
