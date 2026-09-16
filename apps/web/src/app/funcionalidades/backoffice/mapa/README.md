# Mapa de calor y series (`/backoffice/mapa`)

Validador y administrador (hereda el `canMatch` de `/backoffice`; la base vuelve a comprobar el rol en cada
RPC y la RLS es la barrera). `mapa.routes.ts` → `MAPA_ROUTES` trae `proveedoresGraficas()` en `providers`:
ECharts (con `MapChart`) viaja en este chunk, nunca en el inicial (DA-15; `scripts/verificar-chunks.mjs`).

Sin teselas ni puntos individuales (DA-13, DA-15): el mapa es el polígono de `ciudades.limite` registrado en
ECharts con `registerMap` como **objeto** GeoJSON (nunca texto, así la CSP sigue sin `unsafe-eval`) y las
celdas hexagonales agregadas de `mapa_calor_reportes` encima, coloreadas por `n` con la paleta secuencial
de tokens. Ninguna coordenada de un reporte llega al cliente ni se muestra. Ningún `bmap`, Leaflet,
MapLibre ni URL externa.

| archivo | qué es |
|---|---|
| `mapa-calor.component.ts` | `qx-mapa-calor` (`pantalla-mapa`). Filtros validados antes de llamar (botón bloqueado si hay error), consulta explícita con «Consultar», `k_minimo` efectivo de `meta` siempre visible con un resultado, aviso de celdas suprimidas, mapa con tabla accesible, serie por día/semana agrupada por estado o código con su tabla, estados vacíos honestos y errores con código `MAP-*` |
| `mapa-calor.logica.ts` (+spec) | Fechas de calendario en America/Bogota (`hoyEnBogota`, `rangoPorDefecto` = últimos 30 días); `validarFiltroMapa(filtro, ciudadesPermitidas?)` (ciudad DANE con límite, fechas válidas, desde ≤ hasta, ≤ 366 días, celda ∈ {250, 500, 1000, 2000}, estados del enum, códigos con forma) → argumentos exactos de la RPC sin claves vacías; `esMapaCalorRespuesta` con claves exactas, geometrías de área, `k_minimo ≥ 5`, `n ≥ k_minimo`, celdas únicas y Σ n = `reportes_en_celdas_publicadas` (fallo cerrado → `ErrorFormaMapa`/`MAP-FORMA`); `esMultiPoligono`, `sinCrs`; `construirGeoJsonMapa` (región `__limite__` + una por celda, solo `name`), `nombreMapa`, `latitudCentro`; `opcionMapa` (`visualMap` continuo desde `k_minimo`, `aspectScale = cos(latitud)`, límite silencioso, tooltip «Celda i:j · n reportes»); `textoKMinimo`, `avisoSupresion`, `filasTablaCeldas`, `resumenMapa`; `traducirErrorMapa` |
| `serie-reportes.logica.ts` (+spec) | `argumentosSerie(mapa, granularidad)`; `esSerieRespuesta` (fallo cerrado); `agruparSerie(filas, 'estado' \| 'codigo')` (estados en el orden del enum con etiqueta §5.1; códigos alfabéticos y «Sin clasificar» al final); `etiquetaPeriodo`; `opcionSerieReportes` (barras apiladas); `columnasTablaSerie`, `filasTablaSerie`, `resumenSerie` |
| `servicios/mapa.service.ts` (+spec) | `ciudadesConLimite()` (`ciudades` por PostgREST: `codigo_dane, nombre, limite` no nulo; quita el `crs`), `codigos()` (`infracciones` vigentes), `mapaCalor(args)` → `rpc('mapa_calor_reportes')`, `serie(args)` → `rpc('serie_reportes')`; toda respuesta pasa por su verificación de forma |
| `registro-mapas.ts` | Token `REGISTRAR_MAPA` (`echarts.registerMap` detrás de una función; los specs lo sustituyen) |
| `mapa-calor.fixtures.ts` | Ciudad, celdas, serie y códigos SINTÉTICOS para specs y e2e (sin cobertura) |
| `mapa.routes.ts` | `MAPA_ROUTES` con `proveedoresGraficas()` |

## Errores (`traducirErrorMapa`)

`MAP-ROL` (42501 `mapa_calor_no_autorizado` \| `serie_no_autorizada`), `MAP-RANGO` (`rango_fechas_invalido`),
`MAP-CELDA` (`tamano_celda_no_permitido`), `MAP-SIN-LIMITE` (`ciudad_sin_limite`), `MAP-CIUDAD` (P0002
`ciudad_inexistente`), `MAP-GRANULARIDAD` (`granularidad_no_permitida`), `MAP-FORMA` (forma inesperada),
`MAP-RED`, `MAP-DESC`. La pantalla nunca muestra el texto crudo de la base.

## Pruebas

Specs: `mapa-calor.logica.spec.ts`, `serie-reportes.logica.spec.ts` (lógica pura, ≥ 95 % por archivo:
`node scripts/umbral-cobertura.mjs --capa logica_pura_nueva`), `servicios/mapa.service.spec.ts` (cliente
falso), `mapa-calor.component.spec.ts` (servicio y `REGISTRAR_MAPA` dobles, ECharts falso). e2e:
`apps/web/e2e/mapa.spec.ts` con `apps/web/e2e/fixtures/mapa-calor.ts` (sesión sintética + PostgREST
interceptado; variante real contra Medellín solo con credenciales e2e).

## `data-testid`

`pantalla-mapa`, `filtros-mapa`, `filtro-ciudad`, `filtro-desde`, `filtro-hasta`, `filtro-celda`, `filtro-estados`
(fieldset; casillas `filtro-estado-<estado>`), `filtro-codigos` (fieldset; casillas `filtro-codigo-<codigo>`),
`error-filtros`, `btn-aplicar-filtros`, `error-catalogos`, `error-mapa`, `k-minimo`, `aviso-suprimidas`,
`mapa-calor` (figura) con `tabla-celdas` y `tabla-celdas-alternar`, `estado-vacio-mapa`, `selector-granularidad`,
`select-agrupar`, `error-serie`, `grafica-serie` con `tabla-serie` y `tabla-serie-alternar`, `estado-vacio-serie`,
`serie-pendiente`; más los de `qx-navegacion-backoffice` (`nav-mapa` activo).
