# Mesa de decisión del expediente (`backoffice/expediente`)

Piezas del expediente del backoffice (`/backoffice/:id`). El orquestador es `../expediente.component.ts` (estilos en
`../expediente.component.css`): carga con `ExpedienteService`, verifica las firmas Ed25519 con `import()` de
`compartido/custodia/verificador-firma.ts` y compone la mesa de decisión (DA-88). Objetivo: decidir el caso del día
con el mínimo desplazamiento —la evidencia, lo que afirma el sistema y la decisión en el primer pliegue— y profundizar
solo cuando hace falta, abriendo el apartado que corresponde.

## Vistas

`VistaExpedienteService` (`vista-expediente.service.ts`) guarda la preferencia del navegador en `localStorage`
`qtpillo.backoffice.vista-expediente` = `{ esquema: 1, modo }` (lectura con fallo cerrado: otra forma deja la vista
por defecto y se borra; sin almacenamiento la vista cambia igual y no se recuerda).

- **Simplificada** (por defecto): cabecera, chips de alertas, evidencia y panel de afirmaciones, los ocho apartados
  plegados con su línea de resumen y la barra de decisión.
- **Detallada**: los ocho apartados abiertos, «el caso en diez segundos» (`qx-resumen-caso`) y, en la cabecera, la
  versión del análisis y el autor («ciudadano»).

Cambiar de vista (`control-vista` o la tecla `v`) fija el estado de los apartados, lo guarda y lo anuncia
(`LiveAnnouncer`, polite). Ni cambiar de vista, ni abrir o plegar, ni imprimir leen de nuevo ni escriben nada: los
únicos accesos registrados al cargar son los de las redactadas (el mapa forense se pide al abrir su pestaña, N-04).

## Orden en pantalla

1. `qx-cabecera-expediente`: una línea desde 1024 px —número en mono con copiar, estado del personal, verificación
   pública como ícono (`lnk-verificar-cabecera`, nombre accesible y globo), origen de la captura, ciudad, tipo
   declarado y «recibido» en tiempo relativo como `qx-dato-icono` (sin rótulo visible: el rótulo va en el nombre
   accesible «rótulo: valor» y en el globo; el de «recibido» trae «Recibido por el sistema», la fecha indicada por el
   dispositivo y el desfase), el chip de desfase solo si es aviso o alarma y el control de la vista—. El margen de
   precisión vive en los metadatos de la captura (ubicación) y la hora del dispositivo en su tabla: no se repiten.
2. Mesa (`mesa-decision`), dos columnas desde 1024 px: a la izquierda `qx-evidence-viewer` (`#exp-evidencia`; la altura
   del visor sale de `--qx-visor-alto`: `clamp(260px, 100dvh − 470px, 640px)`, en móvil `clamp(200px, 42dvh, 380px)`; una sola barra de pestañas y herramientas sobre la imagen y, debajo, las capas, los hallazgos —en móvil plegados bajo `btn-capas-hallazgos`— y el aviso del original);
   a la derecha, arriba, `qx-alertas-chips` (si hay alertas) y `qx-panel-afirmaciones` (`#exp-propuesta`). En móvil:
   alertas, evidencia y panel, en ese orden.
3. `qx-resumen-caso`, solo en la Detallada.
4. Apartados (`grupos-expediente`), dos columnas desde 1024 px (la primera con lo que sustenta la propuesta, la segunda
   con el proceso); cada uno es un `qx-plegable` con su ancla en el `h2` y su atajo:

   | atajo | apartado (`data-grupo`) | ancla | contenido |
   |---|---|---|---|
   | 1 | `guia` | `#exp-guia` | `qx-guia-estado` (significado, «Antes de decidir», «Qué NO hacer», detalle a demanda y la guía completa) |
   | 2 | `infraccion` | `#exp-infraccion` | aviso «Regla sin cotejar», `qx-ficha-infraccion` por código, soportes y catálogo no disponibles, `qx-pico-placa-explicado` (`#exp-picoplaca`) y `qx-contexto-hecho` con el relato del ciudadano (`#exp-contexto`) |
   | 3 | `vehiculo` | `#exp-vehiculo` | «Vehículo y captura»: `qx-vehiculo-objetivo` (lupa, tipo por fuente, hechos de NeuroCNT, placa y la comparación registral observado ↔ registro), `qx-metadatos-captura` (`#exp-captura`) y, si el reporte trae un clip (`tieneClip`), `qx-visor-secuencia` (`visor-secuencia/`: fotogramas anonimizados en orden, reproducir, video completo anonimizado bajo demanda como `blob:` revocable, nunca el original; flechas y espacio solo con el foco dentro del visor); el resumen suma «con clip de video» |
   | 4 | `evaluacion` | `#exp-score` | score card (o su aviso: corrida anterior, SC-FORMA, sin evaluación) |
   | 5 | `analisis` | `#exp-analisis` | `qx-trazabilidad-analisis` y `qx-chain-timeline` (`#exp-cadena`) |
   | 6 | `decisiones` | `#exp-decisiones` | decisiones registradas con su firma verificada |
   | 7 | `retroalimentacion` | `#exp-retro` | retroalimentación del equipo (sin registros todavía) |
   | 8 | `registros` | `#exp-registros` | `qx-registros-integrados`: la ficha integrada completa del vehículo objetivo (RUNT y SIMIT, DA-96) |

   El contenido de un apartado se crea la primera vez que se abre y se conserva oculto al plegarlo (sin `@defer`: abre
   al instante y la impresión lo pinta en el acto; la ruta entera sigue siendo diferida). `btn-alternar-grupos` o `e`
   expanden o contraen todos. Antes de imprimir se abren todos y al terminar vuelve el estado anterior; la barra de
   decisión no se imprime.
5. Barra de decisión fija abajo (`barra-decision`): `qx-decision` en una fila; en móvil, «Decidir» abre la hoja
   inferior (`../decision/hoja-decision.component.ts`). Sin cambios de lógica ni de contrato.

Cada lectura accesoria sigue degradando a «no disponible» en su apartado y en su tarjeta.

## Panel de afirmaciones y alertas

`tarjetasAfirmacion(d, firmas, picoPlaca)` (`afirmaciones.logica.ts`) arma, en orden, las tarjetas `infraccion`
(propuesta preferida con código, literal, fuente, confianza y avisos; o la confirmada por la persona), `vehiculo` (tipo
con el cotejo de fuentes, placa en `qx-plate-tag` con su confianza, el color y la marca OBSERVADOS por el modelo de
visión —cada uno con su cotejo frente a la ficha registral en la descripción— y, para lo que no tiene línea propia, la
comparación registral en una línea —lo que difiere, «Coincide con el registro» o «Sin cotejo registral», con la ficha
simulada dicha como tal—), `evaluacion` (`qx-medidor-score` con los
umbrales del score card), `hechos` (hechos clave de NeuroCNT), `cadena` (integridad, cotejo de los archivos y firmas
comprobadas; `afirmacion-cadena` con `data-integra`), después las dos tarjetas de registros (`qx-tarjeta-registro`, ver
abajo) y, si aplica, `picoplaca` en una línea. Sin dato la tarjeta no
desaparece: «Sin propuesta» y por qué. «Detalle» abre su apartado. Cada afirmación que el equipo puede confirmar o
corregir lleva su `objetivo` con la forma de `retroalimentacion_solicitud.v1` (infracción → `clasificacion`; tipo,
placa, color y marca → `vehiculo`, o el tipo declarado → `reporte` con `objetivo_id` null y clave `declarado`; hecho →
`hecho`; evaluación → `score`) y su `sistema`, que solo precarga el editor; la cadena, la confirmación humana, la línea
de registro y el pico y placa no llevan objetivo.

## Registros RUNT y SIMIT (DA-96)

`FichaIntegradaService` (`../servicios/ficha-integrada.service.ts`, lo provee `qx-expediente`) pide
`GET /v1/reportes/{reporte_id}/ficha-integrada` a la API con el JWT del personal (`ApiCustodiaCliente`) al abrir el
expediente, sin esperar por ella: una consulta por reporte mientras la pantalla vive (memoria por `reporte_id`; nada
en el dispositivo; una recarga no repite la consulta, solo «Reintentar»). La respuesta se valida contra
`ficha_integrada.v1` y su `reporte_id` contra el pedido (fallo cerrado `FICHA-CONTRATO`). Estados: `cargando`, `lista`,
`sin_placa`, `no_configurada` (sin `PUBLIC_API_URL`; no sale ninguna petición) y `error` con `FICHA-RED`,
`FICHA-SESION`, `FICHA-ACCESO`, `FICHA-SIN-REPORTE`, `FICHA-LIMITE`, `FICHA-SERVIDOR` o `FICHA-DESC`.

`ficha-integrada.logica.ts` deriva, sin red:

- `tarjetasRegistro(estado, contexto)`: «Registro RUNT» (registro con marca, línea y modelo; SOAT; RTM, también «No
  exigible hasta …»; limitaciones en una línea) y «Propietario y SIMIT» (nombre y documento; licencia con estado y
  categorías; comparendos pendientes y total de la fuente en pesos; reincidencia). Tono de borde = la línea más grave y
  el texto lo dice; distintivo «Simulado» cuando la responde el proveedor simulado; sin «Opinar».
- `reincidencia(simit, codigo, recibidoEn)`: comparendos con el mismo código que la infracción del expediente
  (`codigoInfraccionExpediente`: la confirmada o la propuesta preferida) fechados en los 12 meses anteriores al día
  de recepción en Bogotá, ambos extremos incluidos; los posteriores al hecho no cuentan.
- `resumenRegistros(estado)`: la línea del apartado plegado; `filas*`: los bloques del detalle.

`qx-registros-integrados` (apartado 8) pinta la ficha completa: vehículo (identificación, características, registro y
limitaciones), SOAT y RTM, propietario con todos sus datos, licencia con sus categorías, SIMIT con la tabla de
comparendos (la reincidencia marcada con texto) y las fuentes con su modo, su resultado y la hora de la consulta; con
el proveedor simulado, el aviso fijo de datos simulados. Tablas con `caption` y `scope`, dentro de una región
desplazable con nombre y foco.

`data-testid`: `tarjeta-registro` (`data-tipo` `runt` | `propietario`, `data-estado`, `data-tono`), `registro-linea`
(`data-clave`), `distintivo-simulado`, `registro-cargando`, `registro-mensaje`, `btn-ver-detalle-runt`,
`btn-ver-detalle-propietario`, `btn-reintentar-registros`; en el apartado `registros-detalle`, `aviso-registros-simulados`,
`registros-consulta`, `registros-bloque-{vehiculo,soat-rtm,propietario,licencia,simit,fuentes}`, `tabla-categorias`,
`tabla-comparendos`, `fila-comparendo` (`data-reincide`), `tabla-fuentes`, `registros-reincidencia`, `registros-sin-placa`,
`registros-sin-api`, `registros-error` y `btn-reintentar-registros-detalle`.

## Retroalimentación del equipo (DA-89)

`RetroalimentacionEstado` (lo provee `qx-expediente`) lee al abrir `retroalimentaciones_reporte(p_reporte_id)` —una
lectura, ninguna escritura— y habilita opinar si la función está disponible y el reporte no es propio. Con eso, cada
tarjeta con objetivos muestra «Opinar» (`btn-retro-tarjeta-<tipo>`): cada línea con objetivo enseña `qx-controles-retro`
(✓ correcto, ✗ incorrecto, ✎ corregir) y su editor en línea según el campo (placa normalizada a `^[A-Z]{3}[0-9]{2}[0-9A-Z]$`
con vista previa en `qx-plate-tag` o «Ilegible»; tipo; color del vocabulario de 14; marca; código y literal del
catálogo vigente; hecho según su tipo o «Indeterminado»; autenticidad; comentario de hasta 500). Solo «Guardar» llama
a `registrar_retroalimentacion(p_solicitud)`, con la solicitud validada contra su contrato y `reemplaza_id` de la
opinión vigente propia; `retro-estado` dice guardando, guardado o error con su `RET-*` (`RET-DESACTUALIZADA` vuelve a
leer la lista). El apartado 7 (`qx-retroalimentacion-equipo`) lista lo opinado como «Tú» u «Otra persona del equipo»,
sin ids. Una corrección propia vigente de la infracción precarga el código de la decisión (`codigoSugerido`), sin
confirmarlo ni enviarlo. Las funciones llegan por `TRANSPORTE_CONTRATO` (`compartido/clientes/rpc-contrato.ts`).

## Casos parecidos (DA-91)

`qx-casos-parecidos`, en «Infracción y contexto», lee `casos_parecidos(p_reporte_id, p_origen)` la primera vez que se
abre el apartado (origen de la corrida vigente) y lo presenta como «Antecedentes del equipo · no es evidencia»: «En N
casos parecidos el equipo confirmó X en M», los demás grupos, «Otros resultados», el nivel de parecido y k; suprimida,
«Aún no hay suficientes casos parecidos». Errores `CP-*`.

Las alertas son las de `alertasPrimerVistazo` sin el desfase (`alertasChips`): un chip por señal con su texto corto
(`ETIQUETA_ALERTA`) y su referencia; el detalle desplegable trae la causa y la acción íntegras y, si el detalle vive en
un apartado (`grupoDeDestino`), «Ver en …» lo abre y le da el foco.

## Archivos

| archivo | qué es |
|---|---|
| `modelo.ts` | Modelos de vista de las secciones (`ContextoHecho`, `TrazaAnalisis`, `HechoVisual`, `InfraccionCatalogo`, `DatosPicoPlaca`, `ClaveFirmaVista`, `Lectura<T>` = datos + `disponible`) |
| `lectura.ts` | Lectores tolerantes de los JSONB (`metadatos_captura.v1`, `exif_saneado` sin coordenadas, `contexto_reporte`, capacidades omitidas, hechos con regiones) y la distancia haversine |
| `vista-expediente.service.ts` | Vista Simplificada o Detallada con su preferencia en `localStorage` (`leerPreferenciaVista`, fallo cerrado) |
| `grupos.logica.ts` | Los ocho apartados (`GRUPOS`: id, título, ancla, atajo y columna), su estado por vista, «expandir/contraer todo», atajos 1–8, el apartado de cada alerta y la línea de resumen de cada uno |
| `ficha-integrada.logica.ts` | Ficha integrada (DA-96): ruta, estados y errores `FICHA-*`, formatos es-CO (pesos, días, documento), las dos tarjetas de registros, la reincidencia, el resumen y los bloques del apartado 8 |
| `tarjeta-registro.component.ts`, `registros-integrados.component.ts` | Tarjeta «Registro RUNT» / «Propietario y SIMIT» (el lenguaje de la tarjeta de afirmaciones, en `tarjeta-registro.component.css`) y el apartado «Registros RUNT y SIMIT» |
| `afirmaciones.logica.ts` | Tarjetas del panel con sus objetivos y valores del sistema, el color y la marca observados, el cotejo de tipos del expediente (`comparacionDeTipos`) y el pico y placa en una línea |
| `retroalimentacion.logica.ts` | Veredictos por campo, borrador y valor corregido, solicitud `retroalimentacion_solicitud.v1`, opinión vigente propia, presentación sin ids y errores `RET-*` |
| `retroalimentacion.estado.ts` | Estado de la retroalimentación del expediente (lista, habilitada, guardado por objetivo, código sugerido) |
| `controles-retro.component.ts`, `retroalimentacion-equipo.component.ts` | ✓/✗/✎ con el editor en línea, y el apartado 7 |
| `casos-parecidos.logica.ts`, `casos-parecidos.component.ts` | Casos parecidos: presentación, origen y errores `CP-*`; la tarjeta del apartado 2 |
| `resumen.logica.ts` | Desfase captura→recepción y su chip, tiempo relativo y globo de «recibido», origen de la captura, las cuatro tarjetas del caso, las alertas por señal, su texto corto y el filtro de los chips |
| `vehiculo.logica.ts` | Familias de vehículo por vocabulario (base, detector, NeuroCNT), cotejo con discrepancias, objetivo (análisis > dispositivo > zona del tap), recorte de la lupa en % y hechos en palabras |
| `infraccion.logica.ts` | Fichas por código (confirmada primero), multa del año (SMLDV y COP; «Pendiente de verificación» si no está cotejada) |
| `picoplaca.logica.ts` | Frase, semana y barra de 24 h con el motor puro de `infracciones/picoplaca.ts` |
| `contexto.logica.ts` | Filas del contexto con «No disponible», clima WMO, vía OSM y fuentes reales frente a simuladas |
| `captura.logica.ts` | Filas de metadatos con procedencia (voz del personal), alertas (completado por la PWA, GPS del EXIF lejos, marca distinta) y huella; el origen de la captura no se repite (lo dice la cabecera) |
| `trazabilidad.logica.ts` | Etiquetas de etapas, motivos de omisión, capacidades de NeuroCNT y duraciones; reexporta el texto neutro de recaptura (microcopy único en `compartido/ui/recaptura.logica.ts`) |
| `cabecera-expediente.component.ts` | Cabecera en una línea con los datos con ícono y el control de la vista |
| `alertas-chips.component.ts`, `panel-afirmaciones.component.ts`, `tarjeta-afirmacion.component.ts` | Chips de alertas, panel y tarjeta de afirmaciones |
| `*.component.ts` (resto) | Una sección por componente (OnPush, estilos < 4 kB cada uno); `qx-contexto-hecho` pinta el contexto como datos con ícono |
| `guia-estados-dialogo.component.ts` | «Guía de estados y eventos» (estados, corridas, eventos de la cadena, qué no hacer nunca) con búsqueda; se abre con `import()` desde la bandeja (`btn-guia-completa-bandeja`, tecla `g`) y el expediente (`btn-guia-completa`, tecla `g`) |
| `expediente.fixtures.ts` | Datos sintéticos de todas las secciones para las pruebas |

Íconos: los de estas secciones salen de `compartido/ui/iconos-expediente.ts` (trazados de Lucide sin `xmlns`), no de
`@ng-icons/lucide`: ese paquete es un único módulo que comparte el bundle inicial y cada ícono nuevo lo engordaba.

## Atajos del expediente

`a`, `r`, `d`, `u` preparan la acción; `b` vuelve a la bandeja; `g` abre la guía de estados y eventos; `v` alterna la
vista; `e` expande o contrae todos los apartados; `1`–`8` abren o pliegan su apartado y le dan el foco; `?` abre la
ayuda. Se ignoran con modificadores, en campos editables y con un diálogo abierto (`esTeclaDeAtajo`).

## `data-testid`

Expediente y mesa: `expediente` (`data-vista`), `expediente-cargando`, `expediente-no-encontrado`, `expediente-error`,
`mesa-decision`, `panel-afirmaciones`, `afirmacion` (`data-tipo`: `infraccion`, `vehiculo`, `evaluacion`, `hechos`,
`cadena`, `picoplaca`; `data-vacia`, `data-tono`), `afirmacion-linea` (`data-clave`, `data-tono`), `afirmacion-vacia`,
`afirmacion-confianza`, `afirmacion-marca`, `afirmacion-cadena` (`data-integra`: `true`, `false`, `sin-verificar`),
`btn-ver-detalle-<tipo>`, `medidor-score`, `alertas-chips`, `alerta-chip` (`data-senal`, `data-requiere`),
`btn-alerta-<n>`, `alerta-chip-detalle`, `alerta-prefijo`, `alerta-referencia`, `alerta-detalle`,
`btn-alerta-ir-<apartado>`, `grupos-expediente`, `grupo-expediente` (`data-grupo`, `data-abierto`),
`btn-grupo-<guia|infraccion|vehiculo|evaluacion|analisis|decisiones|retroalimentacion>`, `grupo-resumen`,
`grupo-contenido`, `btn-alternar-grupos`, `barra-decision`, `btn-capas-hallazgos` (visor, solo bajo 768 px).

Retroalimentación: `btn-retro-tarjeta-<tipo>` (`aria-pressed`), `afirmacion-mi-opinion`, `controles-retro`
(`data-campo`), `btn-retro-correcto`, `btn-retro-incorrecto`, `btn-retro-corregir`, `retro-mi-opinion`, `editor-retro`,
`control-retro-veredicto`, `opcion-retro-veredicto-<veredicto>`, `input-retro-placa`, `chk-retro-ilegible`,
`retro-placa-vista-previa`, `select-retro-tipo`, `select-retro-color`, `input-retro-marca`, `select-retro-codigo`,
`select-retro-literal`, `select-retro-hecho`, `input-retro-hecho`, `chk-retro-indeterminado`,
`select-retro-autenticidad`, `input-retro-comentario`, `retro-pendientes`, `btn-retro-guardar`, `btn-retro-cancelar`,
`retro-estado` (`data-estado`: `guardando`, `guardado`, `error`), `retro-error`, `retroalimentacion-equipo`,
`retro-item` (`data-vigente`, `data-campo`), `retro-autor`, `retro-valor`, `retro-vacia`, `retro-cargando`,
`retro-no-disponible`, `retro-error-carga`, `retro-reporte-propio`.

Casos parecidos: `afirmacion-casos-parecidos` (`data-nivel`, `data-suprimido`), `casos-parecidos-principal`,
`casos-parecidos-k`, `casos-parecidos-aviso`, `casos-parecidos-cargando`, `casos-parecidos-error`,
`casos-parecidos-no-disponible`.

Cabecera: `expediente-cabecera`, `cabecera-numero`, `btn-copiar-expediente-cabecera`, `lnk-verificar-cabecera`,
`cabecera-origen` (`data-demo`), `cabecera-demo`, `dato-ciudad`, `dato-tipo-declarado`, `dato-recibido`,
`chip-desfase` (`data-tono`: `aviso`, `alarma`), `cabecera-version` y `dato-autor` (solo Detallada), `control-vista`,
`opcion-vista-simplificada`, `opcion-vista-detallada`.

Secciones: `resumen-caso`, `resumen-que`, `resumen-vehiculo`, `resumen-respaldo`, `resumen-accion` (`data-tono`),
`guia-estado`, `btn-guia-completa`, `guia-antes-decidir`, `guia-que-hacer`, `guia-que-no-hacer`,
`guia-detalle-demanda`, `guia-siguiente-paso`, `guia-acciones`, `guia-eventos`, `dialogo-guia-estados`,
`input-buscar-guia`, `tab-guia-<estados|analisis|eventos|nunca>`, `guia-fila-<clave>` (`data-actual`),
`btn-cerrar-guia`, `propuestas`, `aviso-regla-sin-cotejar-propuestas`, `ficha-infraccion` (`data-codigo`,
`data-confirmada`), `ficha-confirmada`, `ficha-multa`, `ficha-multa-principal`, `ficha-multa-equivalente`,
`ficha-pendiente-verificacion`, `ficha-fuente-corta`, `ficha-fuente-detalle`, `ficha-propuestas-resumen`,
`ficha-hechos`, `propuesta` (`data-fuente`), `propuesta-confianza`, `propuesta-confianza-etiqueta`, `sin-propuestas`,
`pico-placa`, `pp-frase`, `pp-dia-<1..7>` (`data-captura`, `data-restringido`), `pp-barra`, `vehiculo-objetivo`,
`lupa-objetivo` (`data-fuente`), `lupa-vacia`, `tipo-<declarado|dispositivo|analisis|neurocnt>` (`data-coincide`),
`aviso-discrepancia-tipo`, `vehiculo-<vehiculo-posicion|conductor-casco|personas-cantidad>`, `vehiculo-placa`,
`aviso-score-historico`, `aviso-score-card-invalido`, `aviso-sin-score`, `metadatos-captura`,
`captura-sin-metadatos`, `fila-captura` (`data-campo`, `data-procedencia`, `data-alerta`), `insignia-procedencia`,
`huella-evidencia` (`data-estado`), `contexto-hecho`, `ctx-<via|barrio|hora|dia|sol|clima>` (`data-disponible`),
`ctx-fuentes`, `ctx-simulado`, `ctx-vacio`, `ctx-no-disponible`, `relato-ciudadano`, `relato-rotulo`, `relato-texto`,
`relato-sin-dato`, `trazabilidad-analisis`, `traza-bajada`, `traza-corrida` (`data-estado`), `traza-estado`,
`traza-finalizado`, `traza-barra`, `traza-etapa` (`data-etapa`, `data-estado`), `traza-recaptura` (`data-orden`: una
línea por foto con la observación de recaptura), `traza-neurocnt`, `traza-anteriores`, `traza-vacia`,
`decision-previa`, `decision-firma-verificada` (`data-estado`), `decision-sin-firma`, `decision-motivo-retirado`.
Secuencia del clip (`visor-secuencia/`): `visor-secuencia`, `secuencia-cargando`, `secuencia-sin-fotogramas`,
`secuencia-error`, `fotograma-seleccionado`, `fotograma-posicion`, `fotograma-tiempo`, `fotograma-sin-tiempo`, `play`,
`linea-tiempo`, `fotograma-<i>`, `pedir-video`, `video-solicitando`, `video-generando`, `video-temporal`, `cerrar-video`,
`video-vencido`, `video-error`, `reintentar-video`; propuesta del motor de video: `propuesta` (`data-fuente="motor_video"`),
`propuesta-revision-humana`.
