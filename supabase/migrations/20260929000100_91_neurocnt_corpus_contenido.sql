-- =============================================================================
-- QTPillo · lote 91 · corpus CNT: contenido cotejado y sin verificar
-- Fuente: docs/cotejo-cnt/README.md (cotejo, evidencia y runbook de firma) ·
--         docs/arquitectura/modelo-datos.md §13 (seeds) · docs/arquitectura/neurocnt.md ·
--         Res. 3027/2010 art. 1 (SISJUR i=40067; D.O. 47784)
-- Depende de: 20 (seed de infracciones y literales), 75 (gobierno del corpus)
-- Idempotente: sí (UPDATE puro; reaplicar deja el mismo estado final)
-- =============================================================================
-- Qué garantiza:
--   1. Las 5 infracciones llevan la descripción oficial de su conducta y conservan su
--      fuente_normativa.
--   2. Los 19 literales llevan el texto oficial y la cita exacta por literal
--      (Res. 3027/2010 art. 1 lit. <código>(<literal>) (SISJUR i=40067)): C.02 en la
--      secuencia oficial a-m (g = distancia de 30 cm), C.14 a-e y C.24/e cotejado contra
--      Res. 3027 C.24(e); el contraste de cada texto está en docs/cotejo-cnt/README.md.
--   3. La migración no verifica ninguna fila: fuera del contexto humano, la guardia
--      corpus_cnt_guardia() (lote 75) fuerza verificado = false y limpia la procedencia.
--      La verificación es un acto humano posterior por publicar_corpus_cnt().
--   4. La guardia preserva las filas ya firmadas (no las reescribe) y no reactiva
--      retiros, así que reaplicar la migración no altera el estado final.
--   5. La aserción final corpus_contenido_incompleto exige las 24 filas y que ningún
--      literal sin verificar conserve el marcador PENDIENTE: ni el texto por transcribir.
-- =============================================================================
begin;

-- -----------------------------------------------------------------------------
-- 1. Infracciones — conducta oficial (solo descripcion; la cita actual se conserva)
-- -----------------------------------------------------------------------------
update public.infracciones as i
   set descripcion = v.descripcion
  from (values
    ('C.02', 'Estacionar un vehículo en los siguientes sitios prohibidos'),
    ('C.03', 'Bloquear una calzada o intersección con un vehículo, salvo cuando el bloqueo obedezca a la ocurrencia de un accidente de tránsito'),
    ('C.14', 'Transitar por los siguientes sitios restringidos o en horas prohibidas por la autoridad competente. Además, el vehículo será inmovilizado'),
    ('C.24', 'Conducir motocicleta sin observar las siguientes normas'),
    ('B.03', 'Conducir un vehículo sin placas, no portarlas en el extremo delantero o trasero, portarlas con obstáculos o en condiciones que dificulten su plena identificación, portar en el lugar destinado a las placas, distintivos similares a estas o que la imiten, o que correspondan a placas de otros países o, sin el permiso vigente expedido por autoridad de tránsito. Realizar cambio en las características que identifican un vehículo automotor. Cambiar, modificar o adulterar los números de identificación del motor, chasis o serie de un vehículo')
  ) as v(codigo, descripcion)
 where i.codigo = v.codigo;

-- -----------------------------------------------------------------------------
-- 2. Literales — texto verbatim + cita por literal
--    13 de C.02 (a-m) + 5 de C.14 (a-e) + 1 de C.24 (e) = 19
-- -----------------------------------------------------------------------------
update public.infraccion_literales as l
   set descripcion      = v.descripcion,
       fuente_normativa = v.fuente_normativa
  from (values
    ('C.02','a','Sobre andenes, zonas verdes o sobre espacio público destinado para peatones, recreación o conservación',
        'Res. 3027/2010 art. 1 lit. C.02(a) (SISJUR i=40067)'),
    ('C.02','b','En vías arterias, autopistas, zonas de seguridad, o dentro de un cruce',
        'Res. 3027/2010 art. 1 lit. C.02(b) (SISJUR i=40067)'),
    ('C.02','c','En vías principales y colectoras en las cuales expresamente se indique la prohibición o la restricción en relación con horarios o tipos de vehículos',
        'Res. 3027/2010 art. 1 lit. C.02(c) (SISJUR i=40067)'),
    ('C.02','d','En puentes, viaductos, túneles, pasos bajos, estructuras elevadas o en cualquiera de los accesos a estos',
        'Res. 3027/2010 art. 1 lit. C.02(d) (SISJUR i=40067)'),
    ('C.02','e','En zonas expresamente destinadas para estacionamiento o parada de cierto tipo de vehículos, incluyendo las paradas de vehículos de servicio público, o para limitados físicos',
        'Res. 3027/2010 art. 1 lit. C.02(e) (SISJUR i=40067)'),
    ('C.02','f','En carriles dedicados al transporte masivo sin autorización',
        'Res. 3027/2010 art. 1 lit. C.02(f) (SISJUR i=40067)'),
    ('C.02','g','A una distancia mayor de treinta (30) centímetros de la acera o mayor a cinco (5) metros de la intersección',
        'Res. 3027/2010 art. 1 lit. C.02(g) (SISJUR i=40067)'),
    ('C.02','h','En doble fila de vehículos estacionados, o frente a hidrantes y entradas de garajes',
        'Res. 3027/2010 art. 1 lit. C.02(h) (SISJUR i=40067)'),
    ('C.02','i','En curvas',
        'Res. 3027/2010 art. 1 lit. C.02(i) (SISJUR i=40067)'),
    ('C.02','j','Donde interfiera con la salida de vehículos estacionados',
        'Res. 3027/2010 art. 1 lit. C.02(j) (SISJUR i=40067)'),
    ('C.02','k','Donde las autoridades de tránsito lo prohíban',
        'Res. 3027/2010 art. 1 lit. C.02(k) (SISJUR i=40067)'),
    ('C.02','l','En zona de seguridad y de protección de la vía férrea, en la vía principal, vías secundarias, apartaderos, estaciones y anexidades férreas',
        'Res. 3027/2010 art. 1 lit. C.02(l) (SISJUR i=40067)'),
    ('C.02','m','En los lugares de comercio u obras de construcción de los perímetros urbanos con el objeto de cargar o descargar, fuera de las zonas y horarios determinados para tal fin',
        'Res. 3027/2010 art. 1 lit. C.02(m) (SISJUR i=40067)'),

    ('C.14','a','Por la zona de seguridad y protección de la vía férrea',
        'Res. 3027/2010 art. 1 lit. C.14(a) (SISJUR i=40067)'),
    ('C.14','b','Por los andenes o aceras o puentes de uso exclusivo para los peatones',
        'Res. 3027/2010 art. 1 lit. C.14(b) (SISJUR i=40067)'),
    ('C.14','c','Las motocicletas y los motociclos, por las ciclorrutas o ciclovías',
        'Res. 3027/2010 art. 1 lit. C.14(c) (SISJUR i=40067)'),
    ('C.14','d','Sobre las aceras y zonas de seguridad, salvo en el caso de entrada a garajes o sitios de estacionamiento',
        'Res. 3027/2010 art. 1 lit. C.14(d) (SISJUR i=40067)'),
    ('C.14','e','Durante los días y horas prohibidas por la autoridad competente',
        'Res. 3027/2010 art. 1 lit. C.14(e) (SISJUR i=40067)'),

    ('C.24','e','Los conductores y los acompañantes cuando hubieren, deberán utilizar casco de seguridad y en él, conforme a la reglamentación que expida el Ministerio de Transporte, el número de la placa del vehículo en que se transite, con excepción de los pertenecientes a la fuerza pública, que se identificarán con el número interno asignado por la respectiva institución. La no utilización del casco de seguridad cuando corresponda dará lugar a la inmovilización del vehículo',
        'Res. 3027/2010 art. 1 lit. C.24(e) (SISJUR i=40067)')
  ) as v(codigo_infraccion, literal, descripcion, fuente_normativa)
 where l.codigo_infraccion = v.codigo_infraccion
   and l.literal = v.literal;

-- -----------------------------------------------------------------------------
-- 3. Aserción final: el corpus objetivo quedó completo y sin deuda de cotejo
--    (las 24 filas existen; ninguna no verificada conserva el marcador de deuda)
-- -----------------------------------------------------------------------------
do $$
declare
  v_faltan int;
  v_deuda  int;
begin
  select 24 - count(*) into v_faltan
    from (
      select 'I:' || codigo as k
        from public.infracciones
       where codigo in ('C.02','C.03','C.14','C.24','B.03')
      union all
      select 'L:' || codigo_infraccion || ':' || literal as k
        from public.infraccion_literales
       where codigo_infraccion in ('C.02','C.03','C.14','C.24','B.03')
    ) s;
  if v_faltan <> 0 then
    raise exception 'corpus_contenido_incompleto: faltan % filas del corpus (esperadas 24)', v_faltan;
  end if;

  select count(*) into v_deuda
    from public.infraccion_literales
   where codigo_infraccion in ('C.02','C.03','C.14','C.24','B.03')
     and not verificado
     and (fuente_normativa like 'PENDIENTE:%'
          or descripcion like '[texto por transcribir%');
  if v_deuda <> 0 then
    raise exception 'corpus_contenido_incompleto: % literales conservan deuda de cotejo', v_deuda;
  end if;
end $$;

commit;
