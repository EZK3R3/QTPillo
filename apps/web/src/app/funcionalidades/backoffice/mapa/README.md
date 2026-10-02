# Mapa de reportes (`/backoffice/mapa`)

Validador y administrador (hereda el `canMatch` de `/backoffice`; la base vuelve a comprobar el rol en cada
RPC y la RLS es la barrera). `mapa.routes.ts` → `MAPA_ROUTES` carga `qx-mapa-vistas` y trae `proveedoresGraficas()`
en `providers`: ECharts (con `MapChart`) viaja en este chunk, nunca en el inicial (DA-15; `scripts/verificar-chunks.mjs`).

Una sola vista: la navegación del backoffice, el título y el **mapa territorial** con su **lectura estratégica**. Un enlace
guardado con `?vista=` abre esta misma vista y el parámetro desaparece de la URL al cargar.

Sin teselas ni puntos individuales (DA-13, DA-15, DA-73): los polígonos de municipios, comunas y barrios se registran en
ECharts con `registerMap` como **objeto** GeoJSON (nunca texto, así la CSP sigue sin `unsafe-eval`). Ninguna coordenada de
un reporte llega al cliente. Ningún `bmap`, Leaflet, MapLibre ni URL externa.

Cifras exactas (DA-97): la base publica con `meta.k_minimo = 1`, así que ninguna cifra sale suprimida y ningún texto de la
pantalla habla de privacidad ni de umbrales. Los contratos siguen admitiendo `suprimido`: si una cifra llegara sin
publicar, se presenta como «No publicado» (con trama en el mapa y en las barras), nunca como 0.

## Territorios (`territorial/`)

Reportes agregados por división territorial del Valle de Aburrá: nivel 1 municipios, nivel 2 comunas y corregimientos
de Medellín (por defecto), nivel 3 barrios y veredas (de una comuna o de toda la ciudad). Todo el estado vive en la URL
y cada cambio consulta el agregado y el resumen tras un retardo de 300 ms; una respuesta que llega después de otra más
nueva se descarta y lo anterior queda atenuado mientras se recarga.

Rótulos: el nombre de **todos** los territorios del alcance (también los de 0 reportes) va sobre el mapa en un rótulo
discreto (10 px, peso normal, tinta `--qx-text-muted` con halo del fondo, sin caja). `labelLayout.hideOverlap` oculta los
que se tocarían, con prioridad para las regiones más grandes, y ECharts lo recalcula en cada zoom o arrastre (`roam`): al
acercar aparecen los que no cabían. Requiere la extensión `LabelLayout`, que `registro-mapas.ts` registra en el chunk del
mapa. Al pasar el puntero o al seleccionar, el rótulo usa la tinta principal.

| archivo | qué es |
|---|---|
| `mapa-territorial.component.ts` | `qx-mapa-territorial` (`pantalla-mapa-territorial`): filtros, avisos, KPIs, mapa con migas, nivel, métrica, restablecer vista y CSV, leyenda, tabla, atribución, lista «Ir a un territorio», ranking, detalle y lectura estratégica. Clic = seleccionar (otra vez = soltar); doble clic o «Ver comunas / barrios» = profundizar (entra al historial); el puntero sobre una región marca su fila del ranking y su fila en las tarjetas, y viceversa. Cambios anunciados en `anuncio-mapa` (`aria-live`: «Mapa actualizado: N de M territorios con reportes.») |
| `mapa-territorial.logica.ts` (+spec) | Lógica pura (≥ 95 % por archivo): dominio (orígenes, niveles, métricas, catálogos), `validarFiltros`, argumentos exactos de `territorios_geojson`, `mapa_territorial_reportes` y `detalle_territorial_reportes` (filtros vacíos no viajan; `p_origenes` siempre y en orden canónico; `ArgumentosResumen` son los mismos del agregado), `verificarGeojson` / `verificarMapa` / `verificarDetalle` (JSON Schema con `validador-esquema.ts` más coherencia: toda cifra publicada es 0 o ≥ `k_minimo`, orígenes canónicos con su `por_origen`, particiones completas en su orden; si no, `ErrorFormaTerritorial` → `MAPT-FORMA`), `lecturaMetrica` (un 0 publicado es «Sin reportes» salvo en la variación), `cortesCuantiles` (≤ 6 clases; una tasa del 0 % con reportes tiene clase propia), `umbralesDivergentes` (3 + 1 + 3 simétrico, banda ±5 % = «sin cambio»), `clasificar` (clases de calor solo sobre n > 0), `leyendaMapa` (clases de calor y, aparte, «Sin reportes», lo no publicado y lo sin dato con su cuenta), `rankingTerritorios` (solo valores > 0) y `textoRankingVacio`, `kpisTerritoriales` (con los territorios sin reportes en el detalle), `concentracionTop3`, `cocienteLocalizacion` y `textoLq`, particiones del detalle, `rejillaDiaFranja`, `opcionSerieSemanal`, `leerPaletaMapa`, `geoJsonRegistrable`, `opcionMapaTerritorial` (neutro `--qx-mapa-cero` en los territorios sin reportes, trama en lo no publicado, anillo doble al seleccionar, rótulos de todos los territorios con `etiquetaCorta` y `hideOverlap`), `migasDePan`, `destinoProfundizar`, `insigniasOrigen`, tabla, `construirCsv` y `traducirErrorTerritorial` |
| `estrategia-territorial.logica.ts` (+spec) | Lógica pura de la lectura estratégica (≥ 95 %): `verificarResumen` (JSON Schema `resumen_territorial.v1` más `resumenCoherente`: códigos sin repetir que suman `n` y `n_anterior`, 9 estados y 8 vehículos en su orden, 168 celdas día × hora en orden, todo sumando `n`, y una decisión coherente; si no, `MAPT-FORMA`), `mismoCorteResumen` y las diez tarjetas: focos emergentes (mayor aumento absoluto, «Nuevo» sin reportes antes), zonas que mejoran, concentración 80/20, infracciones más reportadas (con la descripción del catálogo, % y cambio; «Sube»), cuándo llegan (hora y día pico, franjas, entre semana y fin de semana, 24 barras), gestión (por decidir, aprobación, descarte por IA, mediana y p90 hasta la decisión), infracción predominante por territorio, vehículos, zonas sin reportes (parte del área y las más grandes) y dónde revisar calidad (mayor descarte y menor aprobación entre territorios con al menos 5 reportes, un mínimo estadístico para comparar tasas). `lecturaEstrategica` las ordena y deja pendientes las del resumen mientras no llega el de la misma consulta |
| `estrategia-territorial.component.ts` (+spec) | `qx-estrategia-territorial` (`lectura-estrategica`): rejilla `auto-fit` de tarjetas con título, cifra, «Por qué importa», datos, barras de 24 horas con su tabla accesible y tops; los territorios de un top son botones (`aria-pressed`) que seleccionan y enfatizan la región como el ranking. Las tarjetas del resumen muestran su carga o su error con el código `MAPT-*` en su sitio; sin datos, cada tarjeta dice por qué. Insignia de origen y aviso de mezcla como en los KPIs |
| `estado-url.ts` (+spec) | `leerEstadoUrl` / `escribirEstadoUrl`: `nivel`, `padre`, `metrica`, `desde`, `hasta`, `origenes` (lista con comas, canónica, nunca vacía), `estados`, `codigos`, `vehiculos`, `sel`. Un parámetro inválido vuelve a su valor por defecto y se avisa; los valores por defecto no se escriben, salvo las fechas; `PARAMETROS_RETIRADOS` (`vista`) no se leen y se borran al escribir. `aplicarCambio` quita el padre o la selección que dejan de encajar |
| `puerto-mapa-territorial.ts` (+spec) | `PUERTO_MAPA_TERRITORIAL` con `adaptadorRpc`: las cuatro RPC por `SupabaseService.cliente.rpc` con argumentos tipados por `Database` (`ArgumentosGeojson`, `ArgumentosAgregados`, `ArgumentosResumen`, `ArgumentosDetalle` de la lógica son sus `Args`), respuestas verificadas (fallo cerrado) y errores de la base con su código para `MAPT-*`; el catálogo de códigos; geometrías guardadas por sesión, `DESCARGAR_ARCHIVO` (Blob + enlace) y `RETARDO_FILTROS_MS` (300; los specs lo ponen en 0) |
| `filtros-territoriales.component.ts` | Periodo (atajos 7/30/90 días y 1 año, fechas), orígenes con casillas y la cifra de cada origen junto a la suya (Reales por defecto; nunca cero marcadas), y «Más filtros»: estados, códigos (con «Sin clasificar») y tipos de vehículo |
| `selector-metrica.component.ts` | Radios con aspecto de control segmentado: Reportes, Densidad por km², Variación vs periodo anterior, Tasa de aprobación, Descarte por IA |
| `leyenda-mapa.component.ts` | Leyenda de escala en HTML con cuántos territorios caen en cada clase de calor y, tras una línea, «Sin reportes», lo no publicado (con la misma trama del mapa) y lo sin dato |
| `kpis-territoriales.component.ts` | Total con tendencia (ícono y palabra), territorios con reportes (y cuántos sin reportes), concentración en los tres primeros, fuera del área mapeada y reparto por origen |
| `ranking-territorios.component.ts` | Hasta diez territorios con valor mayor que 0 (menos si no hay tantos), sincronizados con el mapa; si no hay ninguno, `ranking-vacio` dice por qué según la métrica |
| `detalle-territorio.component.ts` | Panel del territorio seleccionado: cifra y peso en el alcance, mediana de horas a decisión, área, por origen, por infracción con «×1,8 vs ciudad», estados, vehículo, rejilla día × franja y serie semanal; si sus cifras no están publicadas, solo identidad y que no hay desglose |
| `barras-particion.component.ts`, `rejilla-dia-franja.component.ts` | Barras horizontales y rejilla en HTML (tablas accesibles); lo no publicado con trama y texto, nunca 0 |
| `insignia-origen.component.ts` | «Origen: Reales + Simulados» mientras algún origen marcado no es real y «Mezcla de orígenes: no son métricas oficiales» con más de uno, en mapa, KPIs, tabla, detalle y tarjetas |
| `atribucion-mapa.component.ts` | Fuentes de `meta.fuentes` con su texto de atribución tal como llega y su licencia enlazada (GeoMedellín CC BY-SA 4.0, DANE CC BY 4.0), la nota de modificaciones (simplificación, disolución y recorte) y la licencia del conjunto derivado con enlace a su texto |
| `mapa-territorial.fixtures.ts` | Los cuatro ejemplos válidos de `packages/contracts/examples` (`RESUMEN_EJEMPLO` incluido), un alcance SINTÉTICO de comunas y municipios en cuadrículas (sin cobertura), `CATALOGO_SINTETICO` y resúmenes coherentes con cada agregado (`resumenSintetico`, `resumenDeMapa`) |

Colores: los 20 tokens `--qx-mapa-*` de `styles/tokens.css` (diseno-marca §3.4) leídos en tiempo de ejecución, más
`--qx-text`, `--qx-text-muted` y `--qx-bg` para rótulos y halos. Viven en `tokens.css` porque es el único lugar con colores
hexadecimales de `apps/web/src` (y lo comparan `comparar-tokens.mjs` y `auditar-contraste.mjs`), aunque eso sume unos 2 kB
de CSS al bundle inicial, que queda sobre el aviso de 600 kB sin llegar al error de 1 MB. La rampa de calor se invierte en
oscuro y el alto contraste cambia la trama, el borde y el anillo. Las barras de las tarjetas usan los pasos de la rampa
(`--qx-mapa-sec-3`, `-4`, `-6` para la hora pico).

Comunes: `mapa-vistas.component.ts` (+spec; `qx-mapa-vistas`, `pantalla-mapa-vistas`), `fechas-mapa.logica.ts` (+spec;
días de Bogotá, rango por defecto de 30 días y máximo de 366), `registro-mapas.ts` (`REGISTRAR_MAPA`, `echarts.registerMap`
detrás de una función y la extensión `LabelLayout`; los specs lo sustituyen) y `mapa.routes.ts`.

## Errores

`traducirErrorTerritorial`: `MAPT-AUT` (42501 `mapa_territorial_no_autorizado`), `MAPT-FILTRO` (22023:
`rango_fechas_invalido`, `origen_invalido`, `codigo_invalido`, `estado_invalido`, `tipo_vehiculo_invalido`, `nivel_invalido`,
`padre_no_corresponde`), `MAPT-NOEX` (P0002 `territorio_inexistente`, `ciudad_inexistente`), `MAPT-FORMA` (forma o coherencia
inesperadas) y `MAPT-RED` (lo demás). Un error del agregado o de las geometrías detiene el mapa; uno del resumen solo deja sin
datos a sus cuatro tarjetas (`error-tarjeta-<id>`). La pantalla nunca muestra el texto crudo de la base.

## Pruebas

Specs de lógica pura (≥ 95 % por archivo: `node scripts/umbral-cobertura.mjs --capa logica_pura_nueva`):
`fechas-mapa.logica.spec.ts`, `territorial/mapa-territorial.logica.spec.ts`, `territorial/estrategia-territorial.logica.spec.ts`,
`territorial/estado-url.spec.ts`. Componentes y servicios con dobles y ECharts falso: `mapa-vistas.component.spec.ts`,
`territorial/mapa-territorial.component.spec.ts` (router real; una instancia de ECharts falso por gráfica),
`territorial/estrategia-territorial.component.spec.ts` y `territorial/puerto-mapa-territorial.spec.ts`. e2e:
`apps/web/e2e/mapa-territorial.spec.ts` con `apps/web/e2e/fixtures/mapa-territorial.ts` (incluido `escenarioBarriosDensos`
para los rótulos: sin solapes al encuadre inicial, tras acercar con la rueda y tras arrastrar; con `CAPTURAS_ROTULOS=<carpeta>`
guarda las capturas) y la garantía de producción en `apps/web/e2e/produccion.spec.ts` (GeoJSON como objeto, SVG y CSV bajo la
CSP, también desde un enlace con `?vista=celdas`).

## `data-testid`

Página: `pantalla-mapa-vistas`, más los de `qx-navegacion-backoffice` (`nav-mapa` activo).

Mapa: `pantalla-mapa-territorial` (con `data-origenes` y `data-nivel`), `filtros-territoriales`, `preset-periodo-7|30|90|365`,
`filtro-t-desde`, `filtro-t-hasta`, `error-filtros-territoriales`, `filtro-origenes`, `filtro-origen-real|simulado|sin_origen`,
`cifra-origen-<origen>`, `aviso-ultimo-origen`, `btn-mas-filtros`, `contador-filtros`, `panel-mas-filtros`,
`filtro-t-estado-<estado>`, `filtro-t-codigo-<codigo>` (y `filtro-t-codigo-sin_clasificar`), `filtro-t-vehiculo-<tipo>`,
`btn-limpiar-filtros`, `aviso-url-corregida`, `aviso-solo-reales`, `error-catalogo-territorial`, `error-mapa-territorial`,
`aviso-sin-reportes`, `cargando-mapa-territorial`, `kpis-territoriales`, `kpi-total`, `kpi-con-reportes`, `kpi-concentracion`,
`kpi-fuera`, `kpi-origenes`, `migas`, `miga-actual`, `miga-1`, `miga-2`, `btn-restablecer-vista`, `btn-descargar-csv`,
`selector-nivel`, `selector-metrica`, `metrica-<metrica>`, `mapa-territorial` (figura) con `tabla-territorios` y
`tabla-territorios-alternar`, `leyenda-mapa`, `leyenda-<clase>` (`leyenda-sin-reportes`, `leyenda-suprimido`, `leyenda-sin-dato`),
`insignia-origen-<lugar>` y `aviso-mezcla-<lugar>` (`mapa`, `kpis`, `tabla`, `detalle`, `estrategia`), `atribucion-mapa`,
`fuente-<codigo>`, `licencia-fuente-<codigo>`, `nota-modificaciones`, `licencia-conjunto` (enlaces a las licencias),
`selector-territorio`, `ranking-territorios`, `ranking-<id>`, `ranking-vacio`, `pista-detalle`, `detalle-territorio` (con
`data-suprimido`), `detalle-oculto`, `detalle-n`, `detalle-mediana`, `btn-profundizar-detalle`, `btn-cerrar-detalle`,
`error-detalle`, `detalle-origen`, `detalle-codigo` (`detalle-codigo-<clave>`, `detalle-codigo-lq-<clave>`),
`detalle-estado-<estado>`, `detalle-vehiculo-<tipo>`, `rejilla-dia-franja`, `celda-<dia>-<franja>`,
`grafica-serie-territorio` con `tabla-serie-territorio`, `anuncio-mapa`.

Lectura estratégica: `lectura-estrategica`, `tarjeta-<id>` (con `data-fuente` `agregado` o `resumen`; `<id>` ∈ `focos`,
`mejoran`, `concentracion`, `infracciones`, `cuando`, `gestion`, `predominante`, `vehiculos`, `sin-reportes`, `calidad`),
`cifra-<id>`, `vacio-<id>`, `cargando-tarjeta-<id>`, `error-tarjeta-<id>`, `tarjeta-<id>-<clave>` (fila de un top: botón con
`aria-pressed` si `<clave>` es un territorio; código o tipo de vehículo si no) y `tabla-horas-cuando`.
