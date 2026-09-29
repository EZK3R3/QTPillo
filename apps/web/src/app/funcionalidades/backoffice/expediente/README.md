# Secciones del expediente (`backoffice/expediente`)

Piezas del expediente del backoffice (`/backoffice/:id`). El orquestador es `../expediente.component.ts`: carga con
`ExpedienteService`, verifica las firmas Ed25519 con `import()` de `compartido/custodia/verificador-firma.ts` y pinta
las secciones; las pesadas van en `@defer (on viewport; on idle)` (visor, vehículo, captura, contexto, score card,
trazabilidad, pico y placa y cadena), cada una en su chunk. Objetivo de diseño: entender en diez segundos QUÉ se
denuncia, SOBRE QUÉ vehículo, CON QUÉ respaldo y QUÉ le toca a quien revisa, y poder profundizar sin perderse.

## Orden en pantalla

1. `qx-cabecera-expediente`: número en mono con copiar, estado con la etiqueta del personal, origen de la captura
   (galería = modo demo, con insignia y escenario), versión del análisis, recibido (servidor) y capturado (dispositivo)
   con su desfase (aviso > 5 min, alarma si es posterior a la recepción) y autor «ciudadano». La verificación pública
   del caso (`lnk-verificar-cabecera`, `/backoffice/verificar/<n>`) es una acción secundaria bajo la identidad; el
   regreso a la bandeja vive en la subnavegación (CA-expediente-jerarquia-visual).
2. `qx-resumen-caso`: cuatro tarjetas —qué se denuncia (o qué se decidió), sobre qué vehículo, con qué respaldo y qué
   te toca— con tono por borde y texto. Sin «Ver detalle»: la navegación es del índice. La tarjeta de respaldo lista
   las alertas por señal (`resumen-alertas`) con causa y acción.
3. Índice «Este expediente» fijo bajo la subnavegación: 6 destinos directos + 4 en «Más secciones» (botones que llevan
   y dan el foco al encabezado).
4. `qx-guia-estado`: lectura progresiva en 3 niveles (`estados-guia.ts`): significado siempre visible, «Antes de
   decidir» con la secuencia y sus límites al abrir, y el resto (actualizado por, siguiente paso, acciones posibles,
   hitos) en `guia-detalle-demanda`. Plegable y recordado por sesión (`sessionStorage` `qtpillo.backoffice.guia-estado`).
   Enlaza a la guía completa.
5. Columna izquierda (evidencia y hechos): visor con capas conmutables (punto marcado por el ciudadano, caja del
   vehículo del dispositivo, hechos visuales NeuroCNT, detecciones del análisis), `qx-vehiculo-objetivo` (lupa sobre la
   redactada y cotejo del tipo por fuente), `qx-metadatos-captura` (procedencia de cada dato y huellas) y
   `qx-contexto-hecho`. Dentro de la zona de contexto, al final y separado del contexto calculado, va el bloque
   rotulado `relato-ciudadano` («Relato del ciudadano — no verificado», con su procedencia y la advertencia de que no
   es evidencia ni resultado del análisis): el texto se pinta como texto plano (`{{ }}` + `white-space: pre-line`, sin
   `innerHTML`) y sin relato se dice `relato-sin-dato` con copy neutro. No se busca, audita ni usa para IA.
6. Columna derecha (argumento): `qx-ficha-infraccion` por código (ficha oficial y «¿Por qué se propone?»; la
   clasificación humana va en su propia ficha «Confirmada»), `qx-pico-placa-explicado` si hay C.14 o dígito del motor,
   score card, `qx-trazabilidad-analisis`, cadena de custodia (firmas verificadas en el navegador) y decisiones con su
   firma.
7. Barra de decisión fija abajo (sin cambios de lógica ni de contrato).

## Archivos

| archivo | qué es |
|---|---|
| `modelo.ts` | Modelos de vista de las secciones (`ContextoHecho`, `TrazaAnalisis`, `HechoVisual`, `InfraccionCatalogo`, `DatosPicoPlaca`, `ClaveFirmaVista`, `Lectura<T>` = datos + `disponible`) |
| `lectura.ts` | Lectores tolerantes de los JSONB (`metadatos_captura.v1`, `exif_saneado` sin coordenadas, `contexto_reporte`, capacidades omitidas, hechos con regiones) y la distancia haversine |
| `resumen.logica.ts` | Desfase captura→recepción, origen de la captura, las cuatro tarjetas y el contexto de alarmas de la cadena |
| `vehiculo.logica.ts` | Familias de vehículo por vocabulario (base, detector, NeuroCNT), cotejo con discrepancias, objetivo (análisis > dispositivo > zona del tap), recorte de la lupa en % y hechos en palabras |
| `infraccion.logica.ts` | Fichas por código (confirmada primero), multa del año (SMLDV y COP; «Pendiente de verificación» si no está cotejada) |
| `picoplaca.logica.ts` | Frase, semana y barra de 24 h con el motor puro de `infracciones/picoplaca.ts` |
| `contexto.logica.ts` | Filas del contexto con «No disponible», clima WMO, vía OSM y fuentes reales frente a simuladas |
| `captura.logica.ts` | Filas de metadatos con procedencia (voz del personal), alertas (completado por la PWA, GPS del EXIF lejos, marca distinta) y huella |
| `trazabilidad.logica.ts` | Etiquetas de etapas, motivos de omisión, capacidades de NeuroCNT y duraciones; reexporta el texto neutro de recaptura (microcopy único en `compartido/ui/recaptura.logica.ts`) |
| `*.component.ts` | Una sección por componente (OnPush, estilos < 4 kB cada uno) |
| `guia-estados-dialogo.component.ts` | «Guía de estados y eventos» (estados, corridas, eventos de la cadena, qué no hacer nunca) con búsqueda; se abre con `import()` desde la bandeja (`btn-guia-completa-bandeja`, tecla `g`) y el expediente (`btn-guia-completa`, tecla `g`) |
| `expediente.fixtures.ts` | Datos sintéticos de todas las secciones para las pruebas |

Íconos: los de estas secciones salen de `compartido/ui/iconos-expediente.ts` (trazados de Lucide sin `xmlns`), no de
`@ng-icons/lucide`: ese paquete es un único módulo que comparte el bundle inicial y cada ícono nuevo lo engordaba.

## `data-testid`

`expediente-cabecera`, `cabecera-numero`, `btn-copiar-expediente-cabecera`, `lnk-verificar-cabecera`, `cabecera-origen`
(`data-demo`), `cabecera-version`, `cabecera-desfase` (`data-tono`), `resumen-caso`, `resumen-que`, `resumen-vehiculo`,
`resumen-respaldo`, `resumen-accion` (`data-tono`), `resumen-alertas` (`data-requiere`), `alerta-referencia`,
`alerta-detalle`, `indice-expediente`, `etiqueta-este-expediente`, `guia-estado` (`data-abierta`), `btn-guia-estado`,
`btn-guia-completa`, `guia-antes-decidir`, `guia-que-hacer`, `guia-que-no-hacer`, `guia-detalle-demanda`,
`guia-siguiente-paso`, `guia-acciones`, `guia-eventos`, `dialogo-guia-estados`, `input-buscar-guia`,
`tab-guia-<estados|analisis|eventos|nunca>`,
`guia-fila-<clave>` (`data-actual`), `btn-cerrar-guia`, `propuestas`, `ficha-infraccion` (`data-codigo`,
`data-confirmada`), `ficha-confirmada`, `ficha-multa`, `ficha-multa-principal`, `ficha-multa-equivalente`,
`ficha-pendiente-verificacion`, `ficha-fuente-corta`, `ficha-fuente-detalle`, `ficha-propuestas-resumen`, `ficha-hechos`,
`propuesta`
(`data-fuente`), `propuesta-confianza`, `propuesta-confianza-etiqueta`, `sin-propuestas`, `pico-placa`, `pp-frase`, `pp-dia-<1..7>` (`data-captura`, `data-restringido`),
`pp-barra`, `vehiculo-objetivo`, `lupa-objetivo` (`data-fuente`), `lupa-vacia`, `tipo-<declarado|dispositivo|analisis|neurocnt>`
(`data-coincide`), `aviso-discrepancia-tipo`, `vehiculo-<vehiculo-posicion|conductor-casco|personas-cantidad>`,
`vehiculo-placa`, `metadatos-captura`, `captura-sin-metadatos`, `fila-captura` (`data-campo`, `data-procedencia`,
`data-alerta`), `insignia-procedencia`, `huella-evidencia` (`data-estado`), `contexto-hecho`, `ctx-<via|barrio|hora|dia|sol|clima>`
(`data-disponible`), `ctx-fuentes`, `ctx-simulado`, `ctx-vacio`, `ctx-no-disponible`, `relato-ciudadano`, `relato-texto`,
`relato-sin-dato`, `trazabilidad-analisis`,
`traza-corrida` (`data-estado`), `traza-barra`, `traza-etapa` (`data-etapa`, `data-estado`), `traza-recaptura`
(`data-orden`: una línea por foto con la observación de recaptura), `traza-neurocnt`,
`traza-anteriores`, `traza-vacia`, `decision-firma-verificada` (`data-estado`), `decision-sin-firma`.
