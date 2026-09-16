# Métricas del reto (`/backoffice/metricas`)

Validador y administrador (hereda el `canMatch` de `/backoffice`). `metricas.routes.ts` → `METRICAS_ROUTES`
trae `proveedoresGraficas()` en `providers`: ECharts viaja en este chunk, nunca en el inicial (DA-15).

Tablero de las métricas exigidas por el reto (DA-09, DA-11, DA-12): la última corrida de evaluación por
**origen explícito** (`real` por defecto, `simulado` etiquetado y nunca mezclado con `real`) y partición del
dataset, cada porcentaje con su `n`, la comparación con las metas vigentes de `metas_reto`, la evolución por
corrida y las vistas en vivo de la base. Sin filas muestra un estado vacío honesto, nunca ceros. La RLS y las
RPC son la barrera: aquí solo se oculta lo que el rol no puede hacer.

## Piezas

| archivo | qué es |
|---|---|
| `metricas.component.ts` | `qx-metricas` (`pantalla-metricas`). Selectores de origen y partición; con `simulado`, aviso global `aviso-simulado-global`, sufijo «(simulado)» en cada título, `data-origen="simulado"` y un badge `aviso-simulado` **en cada tarjeta y gráfica**; al cambiar el origen se vacía lo mostrado antes de pedir. Pestañas `tab-metricas-resumen`, `-evolucion`, `-en-vivo` y, solo para el administrador, `-corridas`. Resumen: `procedencia-corrida` (corrida, origen, partición, dataset y hash, perfil, prompt, estado, MVP), tarjetas `tarjeta-metrica-<familia>-<metrica>` (integridad, OCR, guardrails, cobertura y latencia total) con su meta, gráficas `grafica-fraude`, `grafica-clasificacion`, `grafica-latencias` (`qx-grafica` + `qx-tabla-datos` `tabla-fraude|clasificacion|latencias`) y listas de metas `metas-fraude|clasificacion|latencia`. Evolución: `select-familia`, `select-metrica`, `select-dimension` (filtro en el cliente), `grafica-serie-<familia>` con `tabla-serie` y línea de referencia de la meta. En vivo: solo con origen `real` (con `simulado` muestra `en-vivo-solo-real`), una tabla por vista `vivo-<vista>`. Corridas: `qx-ingreso-corrida` |
| `metricas.service.ts` (+spec) | `MetricasService`: `ultima({ origen, particion })` → `rpc('evaluaciones_ultima')`; `serie({ origen, particion, familia?, metrica? })` → `rpc('evaluaciones_serie')`; `metas()` → `configuraciones` (`clave = 'metas_reto'`, `vigente_hasta is null`) validada con `validarContraEsquema('metas_reto.v1')` y sin combinaciones repetidas (`MetasCargadas { metas, version, valida, errores, ausente }`); `enVivo()` → las 7 vistas en paralelo, cada una con su propio error; `corridas()` → `evaluaciones_corridas` sin `payload` (25 más recientes); `registrarCorrida(corrida)` → **una** llamada a `rpc('registrar_evaluacion_corrida')` y `yaExistia` = el id devuelto estaba entre las corridas previas con la misma `ejecutada_en`, origen, partición y versión del dataset; `retirarCorrida(id, motivo)` → `rpc('retirar_evaluacion_corrida')`. Errores como `ErrorMetricas { codigo, message }`. Vive en esta carpeta (propiedad del lote de métricas), no en `backoffice/servicios/` |
| `metricas.logica.ts` (+spec) | Tipos desde los contratos generados (`FilaEvaluacion` = fila de las RPC con `valor`, `perfil_clave` y `prompt_version` nulos explícitos; `Familia`, `Metrica`, `DimensionTipo` de `metas_reto.v1`; `Particion` de `evaluacion_corrida.v1`). `normalizarFilas`, `formatearValor` («83,3 % (n = 60)», «1.240 ms (n = 58)», «No calculable (n = 0)»), `valorGrafica`, `procedenciaDe`, `agruparPorFamilia`, `metaDe`, `compararMeta` (`cumple` / `no_cumple` / `sin_dato` según `sentido`), `evaluarMeta`, `evaluarMetasFamilia`, `metasDuplicadas`, `tarjetasEscalares`, `opcionFraude|Clasificacion|Latencias|Serie` (ECharts: barras en % o ms, líneas por dimensión, `markLine` con la meta), `filasTabla*` y `COLUMNAS_*`, `VISTAS_EN_VIVO` (columnas de las 7 vistas), `aFilaTabla`, `traducirErrorMetricas` (`MET-ROL`, `MET-ORIGEN`, `MET-CONTRATO`, `MET-INCOHERENTE`, `MET-RETIRADA`, `MET-MOTIVO`, `MET-FILTRO`, `MET-INEXISTENTE`, `MET-RED`, `MET-DESC`) |
| `ingreso-corrida.component.ts` | `qx-ingreso-corrida` (`seccion-corridas`, solo administrador): `cargar-corrida` (`input[type=file]`, JSON ≤ 256 KiB; el único de la aplicación, fuera de la captura), `errores-corrida` (lista `ruta` + mensaje; sin llamada a la base), `vista-previa-corrida` con el origen destacado (`aviso-simulado` si es simulada), `btn-registrar-corrida` → `qx-dialogo-confirmacion` → una RPC → `aviso-corrida` («Corrida registrada» o «La corrida ya existía»). Lista `tabla-corridas` (`fila-corrida-<id>`) con `retirar-corrida` por fila (deshabilitado si ya está retirada) → `formulario-retiro` con `motivo-retiro` obligatorio (1..200), `btn-confirmar-retiro`, `btn-cancelar-retiro`. Emite `registrada` y `retirada` para que el tablero recargue |
| `ingreso-corrida.logica.ts` (+spec) | `leerArchivoCorrida(texto, bytes)` → `MET-ARCHIVO`; `verificarCoherencia(corrida)` (espejo de `incoherencias_evaluacion` de `packages/contracts/backoffice_contracts.py`: precisión, recall y F1 desde vp/fp/fn con tolerancia 0,0005; accuracy y exactitud desde aciertos/muestras; tasas de integridad, guardrails y cobertura desde sus conteos; p50 ≤ p95; partes ≤ total; categoría, código y etapa sin repetir; null exactamente cuando el denominador es 0); `validarCorrida(valor)` = esquema + coherencia; `resumenCorrida`, `familiasConDatos`, `validarMotivoRetiro` |

## Qué nunca hace

- Mezclar `real` con `simulado` en un mismo agregado: cada petición lleva un solo origen y las filas de otro origen se descartan (fallo cerrado).
- Pintar ceros de relleno: sin filas hay estado vacío; una métrica `null` es «No calculable (n = …)».
- Escribir en `evaluaciones_corridas` o `evaluacion_resultados` directamente: solo las RPC `registrar_evaluacion_corrida` y `retirar_evaluacion_corrida`.
- Usar una clave distinta de la anon/publishable ni pedir privilegios de servidor cuando la RLS no deja leer.

## Pruebas

`metricas.logica.spec.ts` e `ingreso-corrida.logica.spec.ts` (lógica pura, umbral DA-31 ≥ 95 % por archivo),
`metricas.service.spec.ts` (cliente Supabase falso: RPC exactas, metas vigentes, una sola llamada de registro),
`metricas.component.spec.ts` e `ingreso-corrida.component.spec.ts` (ECharts y diálogo falsos). e2e escrito en
`apps/web/e2e/metricas.spec.ts` con `apps/web/e2e/fixtures/evaluacion_corrida.simulada.json` (sesión sintética y
PostgREST interceptado; ninguna escritura llega al remoto).

## `data-testid`

`pantalla-metricas`, `selector-origen`, `selector-particion`, `aviso-simulado-global`, `aviso-simulado` (uno por
tarjeta, gráfica y fila simulada), `tab-metricas-resumen`, `tab-metricas-evolucion`, `tab-metricas-en-vivo`,
`tab-metricas-corridas`, `error-metricas`, `metas-no-validas`, `estado-vacio-metricas`, `procedencia-corrida`,
`tarjeta-metrica-<familia>-<metrica>`, `meta-cumple`, `meta-no-cumple`, `meta-sin-dato`, `sin-meta`,
`grafica-fraude`, `grafica-clasificacion`, `grafica-latencias`, `tabla-fraude`, `tabla-clasificacion`,
`tabla-latencias` (y `-alternar`), `metas-fraude`, `metas-clasificacion`, `metas-latencia`, `select-familia`,
`select-metrica`, `select-dimension`, `error-serie`, `estado-vacio-serie`, `grafica-serie-<familia>`, `tabla-serie`,
`en-vivo-solo-real`, `vivo-<vista>`, `seccion-corridas`, `cargar-corrida`, `errores-corrida`, `vista-previa-corrida`,
`btn-registrar-corrida`, `aviso-corrida`, `error-corridas`, `tabla-corridas`, `fila-corrida-<id>`, `corridas-vacias`,
`retirar-corrida`, `formulario-retiro`, `motivo-retiro`, `error-motivo`, `btn-confirmar-retiro`, `btn-cancelar-retiro`,
más los de `qx-navegacion-backoffice` (`nav-metricas` activo) y `qx-dialogo-confirmacion`.
