-- =============================================================================
-- QTPillo · corpus CNT · lote de publicación preparado (acto humano de firma)
-- CA-neurocnt-corpus-contenido · migración 91 (texto cotejado, sin verificar)
-- Evidencia: docs/cotejo-cnt/README.md · fuente Res. 3027/2010 art. 1 (SISJUR i=40067)
-- =============================================================================
-- Uso (ejecución manual del desarrollador, en base real):
--   psql -v admin_uuid=<uuid-de-perfil-administrador> -f docs/cotejo-cnt/lote-publicacion.sql
--
-- Qué hace: reclama la identidad de un perfil administrador y llama a la única vía
-- humana de escritura del corpus, public.publicar_corpus_cnt(jsonb), con las 24 filas
-- del corpus CNT (5 infracciones + 19 literales) para firmarlas (verificado = true).
-- El payload embebido es idéntico a docs/cotejo-cnt/lote-publicacion.json.
--
-- Resultado esperado: la RPC devuelve el UUID de publicación; las 24 filas quedan
-- verificadas con procedencia (actor, instante y huella de corpus_cnt_huella) y las 24
-- auditorías comparten un único publicacion_id.
--
-- Fallo visible: si el estado del corpus cambió desde la carga del lote, la RPC aborta
-- con 40001 corpus_cnt_conflicto_concurrencia y NO aplica nada (lote atómico).
-- Contingencia por código: si un código se excluyera por fuente no cotejable, sus filas
-- no estarían en el lote (regla de todo o nada por código; ver README).
-- =============================================================================
\set ON_ERROR_STOP on

begin;
select set_config('request.jwt.claims',
  json_build_object('sub', :'admin_uuid', 'role', 'authenticated')::text, true);
set local role authenticated;
select public.publicar_corpus_cnt($lote$
[
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "Estacionar un vehículo en los siguientes sitios prohibidos",
            "fuente_normativa": "Res. 3027/2010 Min. Transporte (alcaldiabogota.gov.co Norma i=40067; SUIN 30038669)"
        },
        "codigo": "C.02",
        "objeto": "infraccion",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "Estacionar un vehículo en los siguientes sitios prohibidos",
            "fuente_normativa": "Res. 3027/2010 Min. Transporte (alcaldiabogota.gov.co Norma i=40067; SUIN 30038669)"
        }
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "Bloquear una calzada o intersección con un vehículo, salvo cuando el bloqueo obedezca a la ocurrencia de un accidente de tránsito",
            "fuente_normativa": "Res. 3027/2010 Min. Transporte (alcaldiabogota.gov.co Norma i=40067; SUIN 30038669)"
        },
        "codigo": "C.03",
        "objeto": "infraccion",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "Bloquear una calzada o intersección con un vehículo, salvo cuando el bloqueo obedezca a la ocurrencia de un accidente de tránsito",
            "fuente_normativa": "Res. 3027/2010 Min. Transporte (alcaldiabogota.gov.co Norma i=40067; SUIN 30038669)"
        }
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "Transitar por los siguientes sitios restringidos o en horas prohibidas por la autoridad competente. Además, el vehículo será inmovilizado",
            "fuente_normativa": "Res. 3027/2010 Min. Transporte (alcaldiabogota.gov.co Norma i=40067; SUIN 30038669)"
        },
        "codigo": "C.14",
        "objeto": "infraccion",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "Transitar por los siguientes sitios restringidos o en horas prohibidas por la autoridad competente. Además, el vehículo será inmovilizado",
            "fuente_normativa": "Res. 3027/2010 Min. Transporte (alcaldiabogota.gov.co Norma i=40067; SUIN 30038669)"
        }
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "Conducir motocicleta sin observar las siguientes normas",
            "fuente_normativa": "Res. 3027/2010 Min. Transporte (alcaldiabogota.gov.co Norma i=40067; SUIN 30038669)"
        },
        "codigo": "C.24",
        "objeto": "infraccion",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "Conducir motocicleta sin observar las siguientes normas",
            "fuente_normativa": "Res. 3027/2010 Min. Transporte (alcaldiabogota.gov.co Norma i=40067; SUIN 30038669)"
        }
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "Conducir un vehículo sin placas, no portarlas en el extremo delantero o trasero, portarlas con obstáculos o en condiciones que dificulten su plena identificación, portar en el lugar destinado a las placas, distintivos similares a estas o que la imiten, o que correspondan a placas de otros países o, sin el permiso vigente expedido por autoridad de tránsito. Realizar cambio en las características que identifican un vehículo automotor. Cambiar, modificar o adulterar los números de identificación del motor, chasis o serie de un vehículo",
            "fuente_normativa": "Res. 3027/2010 Min. Transporte (alcaldiabogota.gov.co Norma i=40067; SUIN 30038669)"
        },
        "codigo": "B.03",
        "objeto": "infraccion",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "Conducir un vehículo sin placas, no portarlas en el extremo delantero o trasero, portarlas con obstáculos o en condiciones que dificulten su plena identificación, portar en el lugar destinado a las placas, distintivos similares a estas o que la imiten, o que correspondan a placas de otros países o, sin el permiso vigente expedido por autoridad de tránsito. Realizar cambio en las características que identifican un vehículo automotor. Cambiar, modificar o adulterar los números de identificación del motor, chasis o serie de un vehículo",
            "fuente_normativa": "Res. 3027/2010 Min. Transporte (alcaldiabogota.gov.co Norma i=40067; SUIN 30038669)"
        }
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "Sobre andenes, zonas verdes o sobre espacio público destinado para peatones, recreación o conservación",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(a) (SISJUR i=40067)"
        },
        "objeto": "literal",
        "literal": "a",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "Sobre andenes, zonas verdes o sobre espacio público destinado para peatones, recreación o conservación",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(a) (SISJUR i=40067)"
        },
        "codigo_infraccion": "C.02"
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "En vías arterias, autopistas, zonas de seguridad, o dentro de un cruce",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(b) (SISJUR i=40067)"
        },
        "objeto": "literal",
        "literal": "b",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "En vías arterias, autopistas, zonas de seguridad, o dentro de un cruce",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(b) (SISJUR i=40067)"
        },
        "codigo_infraccion": "C.02"
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "En vías principales y colectoras en las cuales expresamente se indique la prohibición o la restricción en relación con horarios o tipos de vehículos",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(c) (SISJUR i=40067)"
        },
        "objeto": "literal",
        "literal": "c",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "En vías principales y colectoras en las cuales expresamente se indique la prohibición o la restricción en relación con horarios o tipos de vehículos",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(c) (SISJUR i=40067)"
        },
        "codigo_infraccion": "C.02"
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "En puentes, viaductos, túneles, pasos bajos, estructuras elevadas o en cualquiera de los accesos a estos",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(d) (SISJUR i=40067)"
        },
        "objeto": "literal",
        "literal": "d",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "En puentes, viaductos, túneles, pasos bajos, estructuras elevadas o en cualquiera de los accesos a estos",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(d) (SISJUR i=40067)"
        },
        "codigo_infraccion": "C.02"
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "En zonas expresamente destinadas para estacionamiento o parada de cierto tipo de vehículos, incluyendo las paradas de vehículos de servicio público, o para limitados físicos",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(e) (SISJUR i=40067)"
        },
        "objeto": "literal",
        "literal": "e",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "En zonas expresamente destinadas para estacionamiento o parada de cierto tipo de vehículos, incluyendo las paradas de vehículos de servicio público, o para limitados físicos",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(e) (SISJUR i=40067)"
        },
        "codigo_infraccion": "C.02"
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "En carriles dedicados al transporte masivo sin autorización",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(f) (SISJUR i=40067)"
        },
        "objeto": "literal",
        "literal": "f",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "En carriles dedicados al transporte masivo sin autorización",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(f) (SISJUR i=40067)"
        },
        "codigo_infraccion": "C.02"
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "A una distancia mayor de treinta (30) centímetros de la acera o mayor a cinco (5) metros de la intersección",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(g) (SISJUR i=40067)"
        },
        "objeto": "literal",
        "literal": "g",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "A una distancia mayor de treinta (30) centímetros de la acera o mayor a cinco (5) metros de la intersección",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(g) (SISJUR i=40067)"
        },
        "codigo_infraccion": "C.02"
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "En doble fila de vehículos estacionados, o frente a hidrantes y entradas de garajes",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(h) (SISJUR i=40067)"
        },
        "objeto": "literal",
        "literal": "h",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "En doble fila de vehículos estacionados, o frente a hidrantes y entradas de garajes",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(h) (SISJUR i=40067)"
        },
        "codigo_infraccion": "C.02"
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "En curvas",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(i) (SISJUR i=40067)"
        },
        "objeto": "literal",
        "literal": "i",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "En curvas",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(i) (SISJUR i=40067)"
        },
        "codigo_infraccion": "C.02"
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "Donde interfiera con la salida de vehículos estacionados",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(j) (SISJUR i=40067)"
        },
        "objeto": "literal",
        "literal": "j",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "Donde interfiera con la salida de vehículos estacionados",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(j) (SISJUR i=40067)"
        },
        "codigo_infraccion": "C.02"
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "Donde las autoridades de tránsito lo prohíban",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(k) (SISJUR i=40067)"
        },
        "objeto": "literal",
        "literal": "k",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "Donde las autoridades de tránsito lo prohíban",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(k) (SISJUR i=40067)"
        },
        "codigo_infraccion": "C.02"
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "En zona de seguridad y de protección de la vía férrea, en la vía principal, vías secundarias, apartaderos, estaciones y anexidades férreas",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(l) (SISJUR i=40067)"
        },
        "objeto": "literal",
        "literal": "l",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "En zona de seguridad y de protección de la vía férrea, en la vía principal, vías secundarias, apartaderos, estaciones y anexidades férreas",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(l) (SISJUR i=40067)"
        },
        "codigo_infraccion": "C.02"
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "En los lugares de comercio u obras de construcción de los perímetros urbanos con el objeto de cargar o descargar, fuera de las zonas y horarios determinados para tal fin",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(m) (SISJUR i=40067)"
        },
        "objeto": "literal",
        "literal": "m",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "En los lugares de comercio u obras de construcción de los perímetros urbanos con el objeto de cargar o descargar, fuera de las zonas y horarios determinados para tal fin",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.02(m) (SISJUR i=40067)"
        },
        "codigo_infraccion": "C.02"
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "Por la zona de seguridad y protección de la vía férrea",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.14(a) (SISJUR i=40067)"
        },
        "objeto": "literal",
        "literal": "a",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "Por la zona de seguridad y protección de la vía férrea",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.14(a) (SISJUR i=40067)"
        },
        "codigo_infraccion": "C.14"
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "Por los andenes o aceras o puentes de uso exclusivo para los peatones",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.14(b) (SISJUR i=40067)"
        },
        "objeto": "literal",
        "literal": "b",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "Por los andenes o aceras o puentes de uso exclusivo para los peatones",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.14(b) (SISJUR i=40067)"
        },
        "codigo_infraccion": "C.14"
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "Las motocicletas y los motociclos, por las ciclorrutas o ciclovías",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.14(c) (SISJUR i=40067)"
        },
        "objeto": "literal",
        "literal": "c",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "Las motocicletas y los motociclos, por las ciclorrutas o ciclovías",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.14(c) (SISJUR i=40067)"
        },
        "codigo_infraccion": "C.14"
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "Sobre las aceras y zonas de seguridad, salvo en el caso de entrada a garajes o sitios de estacionamiento",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.14(d) (SISJUR i=40067)"
        },
        "objeto": "literal",
        "literal": "d",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "Sobre las aceras y zonas de seguridad, salvo en el caso de entrada a garajes o sitios de estacionamiento",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.14(d) (SISJUR i=40067)"
        },
        "codigo_infraccion": "C.14"
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "Durante los días y horas prohibidas por la autoridad competente",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.14(e) (SISJUR i=40067)"
        },
        "objeto": "literal",
        "literal": "e",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "Durante los días y horas prohibidas por la autoridad competente",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.14(e) (SISJUR i=40067)"
        },
        "codigo_infraccion": "C.14"
    },
    {
        "op": "actualizar",
        "nuevo": {
            "vigente": true,
            "verificado": true,
            "aplica": true,
            "descripcion": "Los conductores y los acompañantes cuando hubieren, deberán utilizar casco de seguridad y en él, conforme a la reglamentación que expida el Ministerio de Transporte, el número de la placa del vehículo en que se transite, con excepción de los pertenecientes a la fuerza pública, que se identificarán con el número interno asignado por la respectiva institución. La no utilización del casco de seguridad cuando corresponda dará lugar a la inmovilización del vehículo",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.24(e) (SISJUR i=40067)"
        },
        "objeto": "literal",
        "literal": "e",
        "esperado": {
            "vigente": true,
            "verificado": false,
            "aplica": true,
            "descripcion": "Los conductores y los acompañantes cuando hubieren, deberán utilizar casco de seguridad y en él, conforme a la reglamentación que expida el Ministerio de Transporte, el número de la placa del vehículo en que se transite, con excepción de los pertenecientes a la fuerza pública, que se identificarán con el número interno asignado por la respectiva institución. La no utilización del casco de seguridad cuando corresponda dará lugar a la inmovilización del vehículo",
            "fuente_normativa": "Res. 3027/2010 art. 1 lit. C.24(e) (SISJUR i=40067)"
        },
        "codigo_infraccion": "C.24"
    }
]
$lote$::jsonb) as publicacion;
commit;
