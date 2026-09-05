-- =============================================================================
-- QTPillo · test 12 · seeds normativos
-- Cubre C03-E1, C03-E3, C04-E2, C04-E3, C05-E1, C05-E3 · valida los lotes 10-13
-- =============================================================================
begin;
select * from no_plan();

-- ── Parámetros y tarifas ────────────────────────────────────────────────────
select is((select valor_smldv from public.parametros_anuales where anio = 2026),
          58363.50::numeric, 'valor_smldv 2026 = 58363.50 (C03-E1)');

select is((select count(*)::int from public.infracciones), 5,
          'cinco infracciones sembradas: C.02, C.03, C.14, C.24 y B.03');

select is((select cuantia_smldv from public.infracciones where codigo = 'B.03'),
          8.00::numeric, 'B.03 son 8 SMLDV, no 15: es lo que prueba que el calculo no esta cableado');

select ok((select inmoviliza from public.infracciones where codigo = 'C.24'),
          'C.24 (casco) conlleva inmovilizacion');
select ok(not (select inmoviliza from public.infracciones where codigo = 'C.02'),
          'C.02 (mal estacionado) no conlleva inmovilizacion');

select is((select valor_medios_electronicos from public.valores_comparendo
            where codigo_infraccion='C.24' and anio=2026), 633200.00::numeric,
          'C.24/2026 medios electronicos = 633.200');
select is((select valor_descuento_50 from public.valores_comparendo
            where codigo_infraccion='C.24' and anio=2026), 316600.00::numeric,
          'C.24/2026 descuento 50% = 316.600');
select is((select valor_descuento_25 from public.valores_comparendo
            where codigo_infraccion='C.24' and anio=2026), 474900.00::numeric,
          'C.24/2026 descuento 25% = 474.900');

-- ── Literales ───────────────────────────────────────────────────────────────
select is((select count(*)::int from public.infraccion_literales where codigo_infraccion='C.02'),
          13, 'C.02 tiene 13 literales (a-m)');
select is((select count(*)::int from public.infraccion_literales where codigo_infraccion='C.14'),
          5, 'C.14 tiene 5 literales (a-e)');
select ok(exists (select 1 from public.infraccion_literales
                   where codigo_infraccion='C.24' and literal='e' and verificado),
          'C.24 literal e es el UNICO literal transcrito verbatim y verificado');
select is((select count(*)::int from public.infraccion_literales
            where codigo_infraccion in ('C.03','B.03')), 0,
          'C.03 y B.03 no se subdividen en literales');

-- ── INC-08/09: la deuda normativa es CONSULTABLE, nunca un null ─────────────
select is(
  (select count(*)::int from public.infracciones where fuente_normativa is null), 0,
  'ninguna infraccion tiene fuente_normativa null');
select is(
  (select count(*)::int from public.infraccion_literales where fuente_normativa is null), 0,
  'ningun literal tiene fuente_normativa null: la deuda va con el marcador PENDIENTE:');
select is(
  (select count(*)::int from public.infraccion_literales
    where fuente_normativa like 'PENDIENTE:%'), 18,
  'los 18 literales sin cotejar llevan el marcador PENDIENTE:, que es consultable y '
  'verificable por test (INC-08/09)');
select is(
  (select count(*)::int from public.dias_no_habiles where fuente_normativa like 'PENDIENTE:%'), 5,
  'los 5 festivos de calculo liturgico llevan PENDIENTE: ninguna norma fija su fecha exacta');

-- ── Ciudades y pico y placa ─────────────────────────────────────────────────
select is((select count(*)::int from public.ciudades), 3, 'tres ciudades sembradas');
select is((select count(*)::int from public.ciudades where activa), 1,
          'solo Medellin esta activa');
select ok((select limite is not null from public.ciudades where codigo_dane='05001'),
          'Medellin tiene poligono: es lo que hace posible el geofence');
select ok((select limite is null from public.ciudades where codigo_dane='11001'),
          'Bogota se siembra solo como estructura, sin poligono');
select ok((select limite_aproximado from public.ciudades where codigo_dane='05001'),
          'limite_aproximado documenta que el bbox NO es la frontera catastral');

select is((select count(*)::int from public.reglas_pico_placa where ciudad_id='05001'), 10,
          'diez reglas de pico y placa para Medellin 2026-II');
select is((select count(*)::int from public.reglas_pico_placa where verificado), 0,
          'NINGUNA regla esta verificada: la rotacion sembrada es la de 2026-I, usada como '
          'marcador. Con verificado=false el motor declara regla_verificada=false y el '
          'validador decide (C04-E2)');
select is((select posicion_digito from public.reglas_pico_placa
            where ciudad_id='05001' and tipo_vehiculo='carro' and dia_semana=1),
          'ultimo'::public.posicion_digito, 'los carros se restringen por el ULTIMO digito');
select is((select posicion_digito from public.reglas_pico_placa
            where ciudad_id='05001' and tipo_vehiculo='moto' and dia_semana=1),
          'primero'::public.posicion_digito, 'las motos, por el PRIMERO');

select is((select count(*)::int from public.dias_no_habiles where ciudad_id is null), 18,
          'dieciocho festivos nacionales de 2026 (C04-E3)');

-- ── Modelos: licencias y completitud ────────────────────────────────────────
select is((select count(*)::int from public.modelos_ia), 11,
          'once modelos registrados (9 de la v2 + TruFor + deteccion de objetos)');
select is((select count(*)::int from public.modelos_ia where licencia = 'AGPL-3.0'), 0,
          'NINGUN modelo es AGPL-3.0: el CHECK lo hace imposible, no solo desaconsejado');
select ok(exists (select 1 from public.modelos_ia where clave='splicing-trufor'),
          'TruFor esta registrado: la v2 solo tenia CAT-Net y el frente forense usa los dos');
select ok(exists (select 1 from public.modelos_ia where clave='deteccion-objetos'),
          'hay una fila de deteccion de objetos: la v2 declaraba el tipo pero no sembraba '
          'ninguna, y la etapa deteccion se quedaba sin modelo_id que estampar');
select is((select dimension_embedding from public.modelos_ia where clave='embedding-dinov2-base'),
          768::smallint, 'el modelo de embeddings declara 768 dimensiones');
select ok((select prompt_version is not null from public.modelos_ia where tipo='vlm'),
          'el VLM declara prompt_version: sin ella su salida no es reproducible');

-- ── Configuración ───────────────────────────────────────────────────────────
select is((select count(distinct clave)::int from public.configuraciones), 5,
          'cinco claves de configuracion (v3: se suma umbrales_senales)');
select is((select count(*)::int from public.configuraciones where vigente_hasta is null), 5,
          'exactamente una version vigente por clave');
select is((select valor->>'umbral_bajo' from public.configuraciones
            where clave='umbrales_score' and vigente_hasta is null), '40',
          'umbral bajo = 40');
select is((select valor->>'umbral_alto' from public.configuraciones
            where clave='umbrales_score' and vigente_hasta is null), '70',
          'umbral alto = 70');
select is((select (valor->>'minimo_senales')::int from public.configuraciones
            where clave='pipeline' and vigente_hasta is null), 6,
          'el piso de senales son 6: un score sobre dos senales no es un ensemble');
select is((select jsonb_array_length(valor->'etapas') from public.configuraciones
            where clave='pipeline' and vigente_hasta is null), 16,
          'el pipeline declara las 16 etapas en orden');
select ok((select valor->'compuertas'->'splicing' is not null from public.configuraciones
            where clave='pipeline' and vigente_hasta is null),
          'el pipeline declara la compuerta de la etapa forense condicional (v3)');

-- ── Retención ───────────────────────────────────────────────────────────────
select is((select count(*)::int from public.politicas_retencion), 6,
          'SEIS politicas de retencion (INC-20: la regla de auditoria se parte en dos, '
          'porque «anonimizar a 90 y borrar a 365» no cabe en una fila)');
select ok(exists (select 1 from public.politicas_retencion
                   where clave='auditoria_ip_ua_anonimizar' and accion='anonimizar' and dias=90),
          'existe la politica de anonimizar ip/user_agent a los 90 dias');
select ok(exists (select 1 from public.politicas_retencion
                   where clave='auditoria_ip_ua_borrar' and accion='borrar_filas' and dias=365),
          'y la de borrar las filas a los 365: sin partirla, una de las dos mitades de L06 '
          'nunca se ejecutaria');
select is((select count(*)::int from public.politicas_retencion where base_legal like '%[DEFAULT]%'), 6,
          'las seis llevan el marcador [DEFAULT]: los plazos aun no tienen base legal confirmada');

-- ── C03-E3: idempotencia de las migraciones de datos ────────────────────────
select is((select count(*)::int from public.avisos_legales), 1, 'un solo aviso legal sembrado');
select is((select count(*)::int from public.senales_catalogo), 17, 'diecisiete senales sembradas');

select * from finish();
rollback;
