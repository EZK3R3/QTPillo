# Mapa de reportes (`/backoffice/mapa`)

Validador y administrador (hereda el `canMatch` de `/backoffice`; la base vuelve a comprobar el rol en cada
RPC y la RLS es la barrera). `mapa.routes.ts` → `MAPA_ROUTES` carga `qx-mapa-vistas` y trae `proveedoresGraficas()`
en `providers`: ECharts (con `MapChart`) viaja en este chunk, nunca en el inicial (DA-15; `scripts/verificar-chunks.mjs`).

Dos pestañas por `?vista=` (un `tablist` con flechas, Inicio y Fin): **Territorios** (predeterminada, sin parámetro)
y **Celdas** (`?vista=celdas`, el mapa de calor hexagonal incrustado sin cambios). Cada vista llega diferida la
primera vez y después se conserva oculta con su estado.

Sin teselas ni puntos individuales (DA-13, DA-15, DA-73): los polígonos (el límite de la ciudad en Celdas; municipios,
comunas y barrios en Territorios) se registran en ECharts con `registerMap` como **objeto** GeoJSON (nunca texto, así la
CSP sigue sin `unsafe-eval`). Ninguna coordenada de un reporte llega al cliente. Ningún `bmap`, Leaflet, MapLibre ni
URL externa.

## Territorios (`territorial/`)

Reportes agregados por división territorial del Valle de Aburrá: nivel 1 municipios, nivel 2 comunas y corregimientos
de Medellín (por defecto), nivel 3 barrios y veredas (de una comuna o de toda la ciudad). Todo el estado vive en la URL
y cada cambio consulta tras un retardo de 300 ms; una respuesta que llega después de otra más nueva se descarta y lo
anterior queda atenuado mientras se recarga.

| archivo | qué es |
|---|---|
| `mapa-territorial.component.ts` | `qx-mapa-territorial` (`pantalla-mapa-territorial`): filtros, avisos, KPIs, mapa con migas, nivel, métrica, restablecer vista y CSV, leyenda, tabla, atribución, lista «Ir a un territorio», ranking y detalle. Clic = seleccionar (otra vez = soltar); doble clic o «Ver comunas / barrios» = profundizar (entra al historial); el puntero sobre una región marca su fila del ranking y viceversa. Región anunciada en `anuncio-mapa` (`aria-live`) |
| `mapa-territorial.logica.ts` (+spec) | Lógica pura (≥ 95 % por archivo): dominio (orígenes, niveles, métricas, catálogos), `validarFiltros`, argumentos exactos de `territorios_geojson`, `mapa_territorial_reportes` y `detalle_territorial_reportes` (filtros vacíos no viajan; `p_origenes` siempre y en orden canónico), `verificarGeojson` / `verificarMapa` / `verificarDetalle` (JSON Schema con `validador-esquema.ts` más coherencia: toda cifra publicada es 0 o ≥ k, orígenes canónicos con su `por_origen`, particiones completas en su orden; si no, `ErrorFormaTerritorial` → `MAPT-FORMA`), `lecturaMetrica` (un 0 publicado es «Sin reportes» salvo en la variación), `cortesCuantiles` (≤ 6 clases; una tasa del 0 % con reportes tiene clase propia), `umbralesDivergentes` (3 + 1 + 3 simétrico, banda ±5 % = «sin cambio»), `clasificar` (clases de calor solo sobre n > 0), `leyendaMapa` (clases de calor y, aparte, «Sin reportes», lo oculto y lo sin dato con su cuenta), `rankingTerritorios` (solo valores > 0) y `textoRankingVacio`, `kpisTerritoriales`, `concentracionTop3`, `cocienteLocalizacion` y `textoLq`, particiones del detalle, `rejillaDiaFranja`, `opcionSerieSemanal`, `leerPaletaMapa`, `geoJsonRegistrable`, `opcionMapaTerritorial` (neutro `--qx-mapa-cero` en los territorios sin reportes, trama en lo oculto, anillo doble al seleccionar, rótulos solo en los cinco mayores valores > 0 descartando los que se tocarían: `rotulosSinSolape`), `migasDePan`, `destinoProfundizar`, `insigniasOrigen`, tabla, `construirCsv` y `traducirErrorTerritorial` |
| `estado-url.ts` (+spec) | `leerEstadoUrl` / `escribirEstadoUrl`: `vista`, `nivel`, `padre`, `metrica`, `desde`, `hasta`, `origenes` (lista con comas, canónica, nunca vacía), `estados`, `codigos`, `vehiculos`, `sel`. Un parámetro inválido vuelve a su valor por defecto y se avisa; los valores por defecto no se escriben, salvo las fechas. `aplicarCambio` quita el padre o la selección que dejan de encajar |
| `puerto-mapa-territorial.ts` (+spec) | `PUERTO_MAPA_TERRITORIAL` con `adaptadorRpc`: las tres RPC por `SupabaseService.cliente.rpc` con argumentos tipados por `Database` (`ArgumentosGeojson`, `ArgumentosAgregados`, `ArgumentosDetalle` de la lógica son sus `Args`), respuestas verificadas (fallo cerrado) y errores de la base con su código para `MAPT-*`; el catálogo de códigos; geometrías guardadas por sesión, `DESCARGAR_ARCHIVO` (Blob + enlace) y `RETARDO_FILTROS_MS` (300; los specs lo ponen en 0) |
| `filtros-territoriales.component.ts` | Periodo (atajos 7/30/90 días y 1 año, fechas), orígenes con casillas y la cifra de cada origen junto a la suya (Reales por defecto; nunca cero marcadas), y «Más filtros»: estados, códigos (con «Sin clasificar») y tipos de vehículo |
| `selector-metrica.component.ts` | Radios con aspecto de control segmentado: Reportes, Densidad por km², Variación vs periodo anterior, Tasa de aprobación, Descarte por IA |
| `leyenda-mapa.component.ts` | Leyenda de escala en HTML con cuántos territorios caen en cada clase de calor y, tras una línea, «Sin reportes», lo oculto (con la misma trama del mapa y «(n < k)») y lo sin dato |
| `kpis-territoriales.component.ts` | Total con tendencia (ícono y palabra), territorios con reportes, concentración en los tres primeros, fuera del área mapeada y reparto por origen |
| `ranking-territorios.component.ts` | Hasta diez territorios con valor publicado mayor que 0 (menos si no hay tantos), sincronizados con el mapa; si no hay ninguno, `ranking-vacio` dice por qué según la métrica |
| `detalle-territorio.component.ts` | Panel del territorio seleccionado: cifra y peso en el alcance, mediana de horas a decisión, área, por origen, por infracción con «×1,8 vs ciudad», estados, vehículo, rejilla día × franja y serie semanal; si está oculto, solo identidad y explicación |
| `barras-particion.component.ts`, `rejilla-dia-franja.component.ts` | Barras horizontales y rejilla en HTML (tablas accesibles); lo oculto con trama y texto, nunca 0 |
| `insignia-origen.component.ts` | «Origen: Reales + Simulados» mientras algún origen marcado no es real y «Mezcla de orígenes: no son métricas oficiales» con más de uno, en mapa, KPIs, tabla y detalle |
| `atribucion-mapa.component.ts` | Fuentes de `meta.fuentes` con su texto de atribución tal como llega y su licencia enlazada (GeoMedellín CC BY-SA 4.0, DANE CC BY 4.0), la nota de modificaciones (simplificación, disolución y recorte) y la licencia del conjunto derivado con enlace a su texto |
| `mapa-territorial.fixtures.ts` | Los tres ejemplos válidos de `packages/contracts/examples` y un alcance SINTÉTICO de comunas y municipios en cuadrículas (sin cobertura) |

Colores: los 20 tokens `--qx-mapa-*` de `styles/tokens.css` (diseno-marca §3.4) leídos en tiempo de ejecución. Viven en
`tokens.css` porque es el único lugar con colores hexadecimales de `apps/web/src` (y lo comparan `comparar-tokens.mjs` y
`auditar-contraste.mjs`), aunque eso sume unos 2 kB de CSS al bundle inicial, que queda sobre el aviso de 600 kB sin
llegar al error de 1 MB. La rampa de calor se invierte en oscuro y el alto contraste cambia la trama, el borde y el anillo.

## Celdas

| archivo | qué es |
|---|---|
| `mapa-calor.component.ts` | `qx-mapa-calor` (`pantalla-mapa`); con `incrustado` omite la navegación y el título (los pone `qx-mapa-vistas`). Filtros validados antes de llamar, consulta con «Consultar», `k_minimo` de `meta`, aviso de celdas suprimidas, mapa con tabla accesible, serie por día/semana agrupada por estado o código, estados vacíos honestos y errores `MAP-*` |
| `mapa-calor.logica.ts` (+spec) | Fechas de Bogotá, `validarFiltroMapa`, `esMapaCalorRespuesta` (fallo cerrado), GeoJSON del límite y las celdas, `opcionMapa`, textos y `traducirErrorMapa` |
| `serie-reportes.logica.ts` (+spec) | Argumentos, verificación, agrupación, opciones y tabla de `serie_reportes` |
| `servicios/mapa.service.ts` (+spec) | Ciudades con límite, códigos vigentes y las RPC `mapa_calor_reportes` y `serie_reportes` |
| `mapa-calor.fixtures.ts` | Ciudad, celdas, serie y códigos SINTÉTICOS |

Comunes: `mapa-vistas.component.ts` (+spec; `qx-mapa-vistas`; la pestaña Celdas lleva la insignia fija «Todos los orígenes: no son métricas oficiales», `insignia-origen-celdas`, porque las celdas agregan todos los orígenes), `registro-mapas.ts` (`REGISTRAR_MAPA`, `echarts.registerMap`
detrás de una función; los specs lo sustituyen) y `mapa.routes.ts`.

## Errores

Territorios (`traducirErrorTerritorial`): `MAPT-AUT` (42501 `mapa_territorial_no_autorizado`), `MAPT-FILTRO` (22023:
`rango_fechas_invalido`, `origen_invalido`, `codigo_invalido`, `estado_invalido`, `tipo_vehiculo_invalido`, `nivel_invalido`, `padre_no_corresponde`), `MAPT-NOEX` (P0002
`territorio_inexistente`, `ciudad_inexistente`), `MAPT-FORMA` (forma o privacidad inesperadas) y `MAPT-RED` (lo demás).
Celdas (`traducirErrorMapa`): `MAP-ROL`, `MAP-RANGO`, `MAP-CELDA`, `MAP-SIN-LIMITE`, `MAP-CIUDAD`, `MAP-GRANULARIDAD`,
`MAP-FORMA`, `MAP-RED`, `MAP-DESC`. La pantalla nunca muestra el texto crudo de la base.

## Pruebas

Specs de lógica pura (≥ 95 % por archivo: `node scripts/umbral-cobertura.mjs --capa logica_pura_nueva`):
`mapa-calor.logica.spec.ts`, `serie-reportes.logica.spec.ts`, `territorial/mapa-territorial.logica.spec.ts`,
`territorial/estado-url.spec.ts`. Componentes y servicios con dobles y ECharts falso: `mapa-vistas.component.spec.ts`,
`territorial/mapa-territorial.component.spec.ts` (router real; una instancia de ECharts falso por gráfica),
`territorial/puerto-mapa-territorial.spec.ts`, `mapa-calor.component.spec.ts`, `servicios/mapa.service.spec.ts`. e2e:
`apps/web/e2e/mapa.spec.ts` (pestaña Celdas) con `apps/web/e2e/fixtures/mapa-calor.ts`.

## `data-testid`

Pestañas: `pantalla-mapa-vistas`, `tab-mapa-territorios`, `tab-mapa-celdas`, `panel-mapa-territorios`, `panel-mapa-celdas`, `insignia-origen-celdas`,
más los de `qx-navegacion-backoffice` (`nav-mapa` activo).

Territorios: `pantalla-mapa-territorial` (con `data-origenes` y `data-nivel`), `filtros-territoriales`, `preset-periodo-7|30|90|365`,
`filtro-t-desde`, `filtro-t-hasta`, `error-filtros-territoriales`, `filtro-origenes`, `filtro-origen-real|simulado|sin_origen`,
`cifra-origen-<origen>`, `aviso-ultimo-origen`, `btn-mas-filtros`, `contador-filtros`, `panel-mas-filtros`,
`filtro-t-estado-<estado>`, `filtro-t-codigo-<codigo>` (y `filtro-t-codigo-sin_clasificar`), `filtro-t-vehiculo-<tipo>`,
`btn-limpiar-filtros`, `aviso-url-corregida`, `aviso-solo-reales`, `error-catalogo-territorial`, `error-mapa-territorial`,
`aviso-todo-oculto`, `aviso-sin-reportes`, `cargando-mapa-territorial`, `kpis-territoriales`, `kpi-total`,
`kpi-con-reportes`, `kpi-concentracion`, `kpi-fuera`, `kpi-origenes`, `migas`, `miga-actual`, `miga-1`, `miga-2`,
`btn-restablecer-vista`, `btn-descargar-csv`, `selector-nivel`, `selector-metrica`, `metrica-<metrica>`, `mapa-territorial`
(figura) con `tabla-territorios` y `tabla-territorios-alternar`, `leyenda-mapa`, `leyenda-<clase>` (`leyenda-sin-reportes`,
`leyenda-suprimido`, `leyenda-sin-dato`), `insignia-origen-<lugar>` y `aviso-mezcla-<lugar>` (`mapa`, `kpis`, `tabla`, `detalle`),
`atribucion-mapa`, `fuente-<codigo>`, `licencia-fuente-<codigo>`, `nota-modificaciones`, `licencia-conjunto` (enlaces a las licencias), `selector-territorio`, `ranking-territorios`,
`ranking-<id>`, `ranking-vacio`, `pista-detalle`, `detalle-territorio` (con `data-suprimido`), `detalle-oculto`,
`detalle-n`, `detalle-mediana`, `btn-profundizar-detalle`, `btn-cerrar-detalle`, `error-detalle`, `detalle-origen`,
`detalle-codigo` (`detalle-codigo-<clave>`, `detalle-codigo-lq-<clave>`), `detalle-estado-<estado>`,
`detalle-vehiculo-<tipo>`, `rejilla-dia-franja`, `celda-<dia>-<franja>`, `grafica-serie-territorio` con
`tabla-serie-territorio`, `anuncio-mapa`.

Celdas: `pantalla-mapa`, `filtros-mapa`, `filtro-ciudad`, `filtro-desde`, `filtro-hasta`, `filtro-celda`, `filtro-estados`
(fieldset; casillas `filtro-estado-<estado>`), `filtro-codigos` (fieldset; casillas `filtro-codigo-<codigo>`),
`error-filtros`, `btn-aplicar-filtros`, `error-catalogos`, `error-mapa`, `k-minimo`, `aviso-suprimidas`,
`mapa-calor` (figura) con `tabla-celdas` y `tabla-celdas-alternar`, `estado-vacio-mapa`, `selector-granularidad`,
`select-agrupar`, `error-serie`, `grafica-serie` con `tabla-serie` y `tabla-serie-alternar`, `estado-vacio-serie`,
`serie-pendiente`.
