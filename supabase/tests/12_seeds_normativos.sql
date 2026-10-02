-- =============================================================================
-- QTPillo · test 12 · seeds normativos y de configuracion (lotes 19-24)
-- Garantia: los catalogos llegan por migraciones de datos IDEMPOTENTES (el arnes las
-- aplica tres veces: los conteos exactos lo prueban), toda fila normativa declara fuente y
-- estado de verificacion, y los perfiles de ejecucion sembrados por migracion forman una sola
-- linea: perfiles-2026-09-v12 (CA VLM innti), v13 (compuerta amplia) y v14 (activacion RUNT/117)
-- aprobados por migracion; v12 sin calibrar, con 13 modelos; v14 es el vigente sobre el pipeline
-- v10, y v12/v13/v1..v10 quedan retirados con su vigencia cerrada. Siempre hay uno solo; si la
-- administracion publica otro perfil aprobado por una persona, el vigente pasa a ese.
-- El corpus CNT llega por la migracion 20260929000100_91_neurocnt_corpus_contenido con el
-- texto cotejado de los 5 codigos y sus 19 literales (0 PENDIENTE, 0 placeholders) y SIN
-- verificar; la firma es un acto humano por publicar_corpus_cnt(), asi que el test no
-- presume ni que falte ni que exista: exige que toda verificacion lleve procedencia.
-- Las configuraciones las publica la administracion con publicar_configuracion(): los
-- conteos se hacen sobre las filas sembradas (creado_por null) y la vigencia se exige como
-- invariante (una por clave), no como el estado del seed, para que el test valga tambien
-- sobre una base con publicaciones.
-- =============================================================================
begin;
select * from no_plan();

-- ── Parametros y tarifas ────────────────────────────────────────────────────
select is((select count(*)::int from public.parametros_anuales), 1, 'un solo anio de parametros (2026)');
select is((select valor_smldv from public.parametros_anuales where anio = 2026),
          58363.50::numeric, 'valor_smldv 2026 = 58363.50');

select is((select count(*)::int from public.infracciones), 5,
          'cinco infracciones sembradas: C.02, C.03, C.14, C.24 y B.03');
select is((select cuantia_smldv from public.infracciones where codigo = 'B.03'),
          8.00::numeric, 'B.03 son 8 SMLDV, no 15');
select ok((select inmoviliza from public.infracciones where codigo = 'C.24'), 'C.24 (casco) conlleva inmovilizacion');
select ok(not (select inmoviliza from public.infracciones where codigo = 'C.02'), 'C.02 (mal estacionado) no');
select is((select count(*)::int from public.infracciones
            where verificado and (verificado_por is null or verificado_en is null
                                  or verificacion_huella is distinct from public.corpus_cnt_huella(descripcion, fuente_normativa))), 0,
          'ninguna infraccion verificada sin procedencia: persona, instante y huella del texto vigente');

select is((select count(*)::int from public.valores_comparendo where anio = 2026), 5,
          'cinco valores de comparendo 2026, uno por infraccion');
select is((select valor_medios_electronicos from public.valores_comparendo
            where codigo_infraccion = 'C.24' and anio = 2026), 633200.00::numeric,
          'C.24/2026 medios electronicos = 633.200');
select is((select valor_descuento_50 from public.valores_comparendo
            where codigo_infraccion = 'C.24' and anio = 2026), 316600.00::numeric,
          'C.24/2026 descuento 50% = 316.600');
select is((select valor_descuento_25 from public.valores_comparendo
            where codigo_infraccion = 'C.24' and anio = 2026), 474900.00::numeric,
          'C.24/2026 descuento 25% = 474.900');
select ok((select bool_and(valor_teorico is not null) from public.valores_comparendo),
          'todo valor_teorico quedo calculado por el trigger desde la norma');

-- ── Literales ───────────────────────────────────────────────────────────────
select is((select count(*)::int from public.infraccion_literales), 19, '19 literales en total');
select is((select count(*)::int from public.infraccion_literales where codigo_infraccion = 'C.02'),
          13, 'C.02 tiene 13 literales (a-m)');
select is((select count(*)::int from public.infraccion_literales where codigo_infraccion = 'C.14'),
          5, 'C.14 tiene 5 literales (a-e)');
select is((select array_agg(literal order by literal) from public.infraccion_literales
            where codigo_infraccion = 'C.02'),
          array['a','b','c','d','e','f','g','h','i','j','k','l','m'],
          'C.02 tiene la secuencia oficial a-m (13 literales)');
-- Correcciones materiales del cotejo (migracion 91, CA-neurocnt-corpus-contenido):
select is((select descripcion from public.infraccion_literales
            where codigo_infraccion = 'C.02' and literal = 'g'),
          'A una distancia mayor de treinta (30) centímetros de la acera o mayor a cinco (5) metros de la intersección',
          'C.02/g es el texto oficial de distancia de 30 cm, NO el de ciclorrutas');
select is((select descripcion from public.infraccion_literales
            where codigo_infraccion = 'C.02' and literal = 'f'),
          'En carriles dedicados al transporte masivo sin autorización',
          'C.02/f es carriles de transporte masivo en la secuencia oficial');
select ok((select descripcion from public.infraccion_literales
            where codigo_infraccion = 'C.14' and literal = 'c') like '%ciclorrutas%',
          'C.14/c contiene el texto de ciclorrutas que la fuente oficial le asigna');
select ok((select descripcion from public.infraccion_literales
            where codigo_infraccion = 'C.24' and literal = 'e') like '%casco de seguridad%',
          'C.24/e conserva el texto de casco de seguridad de la Res. 3027 C.24(e)');
select is((select count(*)::int from public.infraccion_literales
            where codigo_infraccion in ('C.02','C.14','C.24')
              and fuente_normativa = 'Res. 3027/2010 art. 1 lit. ' || codigo_infraccion || '(' || literal || ') (SISJUR i=40067)'),
          19, 'los 19 literales citan su ubicacion exacta en la Res. 3027');
select is((select count(*)::int from public.infraccion_literales
            where descripcion like '[texto por transcribir%'), 0,
          'ningun literal conserva el placeholder de transcripcion');
select is((select count(*)::int from public.infraccion_literales
            where verificado and (verificado_por is null or verificado_en is null
                                  or verificacion_huella is distinct from public.corpus_cnt_huella(descripcion, fuente_normativa))), 0,
          'ningun literal verificado sin procedencia: una verificacion anonima nunca se hereda');
select is((select count(*)::int from public.infraccion_literales
            where verificacion_huella is not null and verificado_por is null), 0,
          'ninguna huella de verificacion sin persona: la migracion no firma');
select is((select count(*)::int from public.infracciones
            where verificacion_huella is not null and verificado_por is null), 0,
          'tampoco en las infracciones');
select ok((select bool_and(vigente) from public.infraccion_literales),
          'los literales sembrados nacen vigentes: el retiro es un acto explicito');
select is((select count(*)::int from public.infraccion_literales
            where codigo_infraccion in ('C.03','B.03')), 0,
          'C.03 y B.03 no se subdividen en literales');

-- La deuda normativa es CONSULTABLE, nunca un null.
select is((select count(*)::int from public.infracciones where fuente_normativa is null), 0,
          'ninguna infraccion tiene fuente_normativa null');
select is((select count(*)::int from public.infraccion_literales where fuente_normativa like 'PENDIENTE:%'), 0,
          'el corpus CNT quedo cotejado (migracion 91): ningun literal lleva el marcador PENDIENTE:');
select is((select count(*)::int from public.dias_no_habiles where fuente_normativa like 'PENDIENTE:%'), 5,
          'los 5 festivos de calculo liturgico llevan PENDIENTE:');
select is((select count(*)::int from public.reglas_pico_placa where fuente_normativa like 'PENDIENTE:%'), 10,
          'las 10 reglas de pico y placa llevan PENDIENTE:');

-- ── Ciudades, pico y placa, festivos ────────────────────────────────────────
select is((select count(*)::int from public.ciudades), 3, 'tres ciudades sembradas');
select is((select count(*)::int from public.ciudades where activa), 1, 'solo Medellin esta activa');
select ok((select limite is not null from public.ciudades where codigo_dane = '05001'),
          'Medellin tiene poligono: es lo que hace posible el geofence');
select ok((select limite is null from public.ciudades where codigo_dane = '11001'),
          'Bogota se siembra solo como estructura, sin poligono');
select ok((select limite_aproximado from public.ciudades where codigo_dane = '05001'),
          'limite_aproximado documenta que el bbox NO es la frontera catastral');
select ok((select bool_and(timezone = 'America/Bogota') from public.ciudades),
          'las tres ciudades declaran America/Bogota');

select is((select count(*)::int from public.reglas_pico_placa where ciudad_id = '05001'), 10,
          'diez reglas de pico y placa para Medellin 2026-II');
-- La administracion puede marcar una regla verificada, pero solo cuando su fuente cita la
-- norma oficial: con la fuente PENDIENTE: ninguna lo esta.
select is((select count(*)::int from public.reglas_pico_placa
            where verificado and fuente_normativa like 'PENDIENTE:%'), 0,
          'NINGUNA regla esta verificada con la fuente PENDIENTE: con verificado = false el motor declara regla_verificada = false');
select is((select posicion_digito from public.reglas_pico_placa
            where ciudad_id = '05001' and tipo_vehiculo = 'carro' and dia_semana = 1),
          'ultimo'::public.posicion_digito, 'los carros se restringen por el ULTIMO digito');
select is((select posicion_digito from public.reglas_pico_placa
            where ciudad_id = '05001' and tipo_vehiculo = 'moto' and dia_semana = 1),
          'primero'::public.posicion_digito, 'las motos, por el PRIMERO');
select ok((select bool_and('electrico' = any(exenciones)) from public.reglas_pico_placa),
          'todas las reglas exceptuan a los electricos');

select is((select count(*)::int from public.dias_no_habiles where ciudad_id is null), 18,
          'dieciocho festivos nacionales de 2026');
select is((select count(*)::int from public.dias_no_habiles where ciudad_id is not null), 0,
          'ningun festivo local todavia');

-- ── Modelos ─────────────────────────────────────────────────────────────────
select is((select count(*)::int from public.modelos_ia), 22,
          'veintidos modelos registrados: ocr-plate-recognizer (99), vlm-innti-dev/dsp (20261002000400_105) y runt-mock-v1 (117)');
select is((select count(*)::int from public.modelos_ia where licencia = 'AGPL-3.0'), 0,
          'NINGUN modelo es AGPL-3.0');
select is((select array_agg(clave order by clave) from public.modelos_ia where not activo),
          array['deepseek-v4-flash-vision-exp','detector-ia-siglip-dinov2','embedding-dinov2-base',
                'recaptura-fft-gb','splicing-trufor','vlm-claude-haiku-4-5'],
          'todos activos salvo splicing-trufor, deepseek (lote 86), vlm-claude-haiku-4-5 (lote 105) '
          'y el catalogo vestigial embedding-dinov2-base/recaptura-fft-gb/detector-ia-siglip-dinov2 (lote 107)');
select is((select dimension_embedding from public.modelos_ia where clave = 'embedding-dinov2-base'),
          768::smallint, 'el modelo de embeddings declara 768 dimensiones');
select ok((select bool_and(prompt_version is not null) from public.modelos_ia where tipo = 'vlm'),
           'todos los VLM declaran prompt_version');
select ok(exists (select 1 from public.modelos_ia where clave = 'motor-reglas-pico-placa' and tipo = 'motor_reglas'),
          'el motor de reglas esta registrado como modelo para que su clasificacion sea trazable');
select is((select count(distinct tipo)::int from public.modelos_ia), 11,
           'los 22 modelos cubren los 11 tipos del enum: el evaluador normativo estrena el tipo llm');

-- ── Configuracion ───────────────────────────────────────────────────────────
-- sembrada(clave) = la ultima version que dejaron las migraciones para esa clave.
create function pg_temp.sembrada(p_clave text) returns jsonb
language sql stable as $f$
  select c.valor from public.configuraciones c
   where c.clave = p_clave and c.creado_por is null
   order by c.version desc limit 1
$f$;
select is((select count(distinct clave)::int from public.configuraciones where creado_por is null), 11,
          'once claves sembradas: las cinco del motor y la captura mas limites_ingesta, mapa_calor, metas_reto, dataset_limites, integracion_demo y neurocnt_casos_referencia');
select is((select count(*)::int from public.configuraciones where creado_por is null), 25,
          'veinticinco filas sembradas: pipeline v1..v11, pesos_senales v1..v2, umbrales_senales v1..v4 y las demas su v1; reaplicar no duplica versiones');
select is((select count(*)::int from public.configuraciones where vigente_hasta is null), 11,
          'exactamente una version vigente por clave, publique o no la administracion');
select is((select count(*)::int from (
             select clave from public.configuraciones where vigente_hasta is null
              group by clave having count(*) > 1) d), 0,
          'ninguna clave tiene dos versiones vigentes');
select is((select count(*)::int from public.configuraciones c
            where c.creado_por is null and c.vigente_hasta is null
              and c.version < (select max(x.version) from public.configuraciones x
                                where x.clave = c.clave and x.creado_por is null)), 0,
          'de las filas sembradas, solo la ultima version de cada clave puede seguir vigente');
select is((select array_agg(version order by version)::int[] from public.configuraciones
            where clave = 'pipeline' and creado_por is null), array[1,2,3,4,5,6,7,8,9,10,11]::int[],
          'pipeline siembra v1 a v11: la compuerta amplia publica su propio snapshot v10');
select is((select array_agg(version order by version)::int[] from public.configuraciones
            where clave = 'pesos_senales' and creado_por is null), array[1,2]::int[], 'pesos_senales siembra v1 y v2');
select is((select array_agg(version order by version)::int[] from public.configuraciones
            where clave = 'umbrales_senales' and creado_por is null), array[1,2,3,4]::int[], 'umbrales_senales siembra v1 a v4');
select is(pg_temp.sembrada('umbrales_score') ->> 'umbral_bajo', '40', 'umbral bajo sembrado = 40');
select is(pg_temp.sembrada('umbrales_score') ->> 'umbral_alto', '70', 'umbral alto sembrado = 70');
select is((pg_temp.sembrada('pipeline') ->> 'minimo_senales')::int, 6,
           'el piso de senales del pipeline sembrado (v10) es 6');
select is(jsonb_array_length(pg_temp.sembrada('pipeline') -> 'etapas'), 16,
          'el pipeline sembrado declara las 16 etapas en orden');
select is(pg_temp.sembrada('pipeline') -> 'familias_obligatorias', '["hash_cliente"]'::jsonb,
           'la familia obligatoria del pipeline sembrado es hash_cliente');
select is((pg_temp.sembrada('limites_captura') ->> 'max_bytes')::int, 1572864,
          'limites_captura sembrado: max_bytes = 1,5 MiB');
select ok(pg_temp.sembrada('umbrales_senales') -> 'calibracion_id' = 'null'::jsonb,
          'umbrales_senales sembrado declara calibracion_id null: umbrales sin calibrar');

-- ── Catalogo de senales ─────────────────────────────────────────────────────
select is((select count(*)::int from antifraude.senales_catalogo), 18, 'dieciocho senales sembradas');
select is((select count(*)::int from antifraude.senales_catalogo where activa), 18, 'todas activas');

-- ── Perfiles de ejecucion sembrados por migracion ───────────────────────────
-- La administracion crea y publica perfiles (crear_borrador_perfil, publicar_perfil): los
-- conteos se hacen sobre los sembrados (aprobacion_origen = 'migracion') y la vigencia se
-- exige como invariante: un solo perfil vigente, y si v10 ya no lo es, lo retiro la
-- publicacion de un perfil aprobado por una persona.
select is((select array_agg(clave order by clave collate "C") from antifraude.perfiles_ejecucion
            where aprobacion_origen = 'migracion'),
          array['perfil-2026-09-v1','perfil-2026-09-v10','perfil-2026-09-v12','perfil-2026-09-v13',
                'perfil-2026-09-v14','perfil-2026-09-v2','perfil-2026-09-v3','perfil-2026-09-v4',
                'perfil-2026-09-v5','perfil-2026-09-v6','perfil-2026-09-v7','perfil-2026-09-v8',
                'perfil-2026-09-v9'],
          'trece perfiles sembrados: perfil-2026-09-v1 a perfil-2026-09-v10 mas el v12 del CA VLM innti, el v13 de la compuerta amplia y el v14 de la activacion RUNT');
select ok(
  (select calibracion_id is null and aprobacion_origen = 'migracion' and aprobado_en is not null
      and aprobado_por is null
     from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v12'),
  'perfil-2026-09-v12 esta aprobado por migracion y sin calibracion');
select is((select count(*)::int from antifraude.perfiles_ejecucion
            where estado = 'vigente' and vigencia @> now() and upper_inf(vigencia)), 1,
          'hay exactamente un perfil vigente');
select ok(
  (select p.estado = 'vigente' and upper_inf(p.vigencia)
      and (select c.valor ->> 'version' from public.configuraciones c
            where c.id = p.configuracion_pipeline_id) = 'v10'
     from antifraude.perfiles_ejecucion p where p.clave = 'perfil-2026-09-v14'),
  'perfil-2026-09-v14 es el vigente y corre sobre un pipeline que declara v10 (B2)');
select is((select array_agg(clave order by clave) from antifraude.perfiles_ejecucion
            where aprobacion_origen = 'migracion' and clave <> 'perfil-2026-09-v14'
              and estado = 'retirado' and not upper_inf(vigencia)),
          array['perfil-2026-09-v1','perfil-2026-09-v10','perfil-2026-09-v12','perfil-2026-09-v13',
                'perfil-2026-09-v2','perfil-2026-09-v3','perfil-2026-09-v4','perfil-2026-09-v5',
                'perfil-2026-09-v6','perfil-2026-09-v7','perfil-2026-09-v8','perfil-2026-09-v9'],
          'v1 a v10, v12 y v13 estan retirados con la vigencia cerrada: fuera de la cola, legibles por perfil_por_id()');
select is(
  (select count(*)::int from antifraude.perfil_modelos pm
    join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id where p.clave = 'perfil-2026-09-v12'), 13,
  'perfil-2026-09-v12 declara 13 asignaciones de modelo');
select is(
  (select count(distinct pm.etapa)::int from antifraude.perfil_modelos pm
    join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id where p.clave = 'perfil-2026-09-v12'), 11,
  'perfil-2026-09-v12 declara 11 etapas');
select ok(
  (select p.configuracion_pipeline_id = (select id from public.configuraciones where clave = 'pipeline' and version = 10)
      and p.configuracion_pesos_id    = (select id from public.configuraciones where clave = 'pesos_senales' and version = 2)
      and p.configuracion_umbrales_id = (select id from public.configuraciones where clave = 'umbrales_senales' and version = 4)
      and p.configuracion_bandas_id   = (select id from public.configuraciones where clave = 'umbrales_score' and version = 1)
     from antifraude.perfiles_ejecucion p where p.clave = 'perfil-2026-09-v10'),
  'perfil-2026-09-v10 apunta a pipeline v10, pesos v2, umbrales v4 y bandas v1: la version vigente de cada clave');
select is(
  (select count(*)::int from antifraude.perfil_modelos pm
    join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id where p.clave = 'perfil-2026-09-v10'), 13,
  'perfil-2026-09-v10 declara 13 asignaciones de modelo');
select is(
  (select count(distinct pm.etapa)::int from antifraude.perfil_modelos pm
    join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id where p.clave = 'perfil-2026-09-v10'), 11,
  'en 11 etapas: las 10 del perfil de arranque mas contexto');
select is(
  (select regla_agregacion from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v10'),
  '{"version":1,"metodo":"minimo_con_consenso","divergencia_max_puntos":25,"confianza_minima_veto":0.80}'::jsonb,
  'perfil-2026-09-v10 conserva la regla minimo_con_consenso');
select ok((select estado = 'retirado' and not (vigencia @> now())
             from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v2'),
          'perfil-2026-09-v2 esta retirado y fuera de la cola');
select is(
  (select count(*)::int from antifraude.perfil_modelos pm
    join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id where p.clave = 'perfil-2026-09-v1'), 12,
  'el perfil declara 12 asignaciones de modelo');
select is(
  (select count(*)::int from antifraude.perfil_modelos pm
    join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id where p.clave = 'perfil-2026-09-v2'), 12,
  'el perfil E2E hereda 12 asignaciones de modelo');
select ok(exists (select 1 from antifraude.perfil_modelos pm
                   join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id
                  where p.clave = 'perfil-2026-09-v2' and pm.etapa = 'redaccion'),
          'el perfil E2E conserva el modelo UUID de redaccion');
select is(
  (select count(distinct pm.etapa)::int from antifraude.perfil_modelos pm
    join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id where p.clave = 'perfil-2026-09-v1'), 10,
  'en 10 etapas (duplicados y splicing usan dos modelos)');
select ok(
  (select bool_and(exists (select 1 from antifraude.perfil_modelos pm
                            join antifraude.perfiles_ejecucion p on p.id = pm.perfil_id
                           where p.clave = 'perfil-2026-09-v1' and pm.etapa = e))
     from unnest(array['ia_generada','recaptura','duplicados','embeddings']::public.etapa_analisis[]) as e),
  'las cuatro etapas del piso de senales tienen modelo');
select ok(
  (select p.configuracion_pipeline_id = (select id from public.configuraciones where clave = 'pipeline' and version = 1)
      and p.configuracion_pesos_id    = (select id from public.configuraciones where clave = 'pesos_senales' and version = 1)
      and p.configuracion_umbrales_id = (select id from public.configuraciones where clave = 'umbrales_senales' and version = 1)
      and p.configuracion_bandas_id   = (select id from public.configuraciones where clave = 'umbrales_score' and version = 1)
     from antifraude.perfiles_ejecucion p where p.clave = 'perfil-2026-09-v1'),
  'el perfil apunta a la version 1 de las cuatro configuraciones');
select is(
  (select regla_agregacion from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v1'),
  '{"version":1,"metodo":"minimo_con_consenso","divergencia_max_puntos":25,"confianza_minima_veto":0.80}'::jsonb,
  'la regla de agregacion es minimo_con_consenso con 25 puntos de divergencia y 0,80 de confianza minima');

-- ── Retencion y aviso legal ─────────────────────────────────────────────────
select is((select count(*)::int from public.politicas_retencion), 7, 'SIETE politicas de retencion: las seis del expediente y la auditoria y avisos_salientes (lote 132)');
select ok(exists (select 1 from public.politicas_retencion
                   where clave = 'auditoria_ip_ua_anonimizar' and accion = 'anonimizar' and dias = 90),
          'existe la politica de anonimizar ip/user_agent a los 90 dias');
select ok(exists (select 1 from public.politicas_retencion
                   where clave = 'auditoria_ip_ua_borrar' and accion = 'borrar_filas' and dias = 365),
          'y la de borrar las filas a los 365');
select is((select count(*)::int from public.politicas_retencion where base_legal like '%[DEFAULT%'), 7,
          'las siete llevan el marcador [DEFAULT]: los plazos aun no tienen base legal confirmada');
select ok((select bool_and(activa) from public.politicas_retencion), 'las siete estan activas');

select is((select count(*)::int from public.avisos_legales), 4,
          'cuatro avisos legales sembrados: 2026-09-v1, v2 y v3 cerrados, 2026-10-v4 vigente');
select is((select version from public.avisos_legales where vigente_hasta is null), '2026-10-v4',
          'el aviso vigente es 2026-10-v4');
select ok((select vigente_hasta is not null from public.avisos_legales where version = '2026-09-v2'),
          '2026-09-v2 esta cerrado');
select ok((select contenido_md like '%Ley 1581 de 2012%' from public.avisos_legales where vigente_hasta is null),
          'el aviso vigente cita la Ley 1581 de 2012');

-- ── Jobs y claves ───────────────────────────────────────────────────────────
select is((select count(*)::int from cron.job), 9, 'nueve jobs, sin duplicados tras reaplicar');
select is((select count(*)::int
             from public.claves_firma k
            where not exists (select 1
                                from public.auditoria_log a
                               where a.accion = 'clave_firma.registrada'
                                 and a.objeto_tipo = 'clave_firma'
                                 and a.objeto_id = k.id)), 0,
          'claves_firma NO se siembra: toda clave existente la registro la administracion con '
          'registrar_clave_firma (auditoria clave_firma.registrada); la pareja Ed25519 se genera fuera de las migraciones');

select * from finish();
rollback;
