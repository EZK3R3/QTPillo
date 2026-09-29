# Transparencia (`/transparencia`)

Página institucional pública de las superficies `portal` y `todo`, sin guardas ni sesión. Nunca del backoffice:
`scripts/verificar-chunks.mjs` falla si el build `backoffice` incluye cualquier archivo de esta carpeta (el pie del
personal enlaza estas páginas en el portal). Registro en `app.routes.ts` (`cargar.<área>` con `typeof QX_SUPERFICIE`) y
`title` en las hijas de `transparencia.routes.ts`. Móvil primero y sin ECharts: las barras son CSS.

Lo común con el resumen «El piloto en cifras» del backoffice (lectura de `estadisticas_publicas()`, supresión, redondeo
y resumen) vive en [`compartido/cifras/`](../../compartido/cifras/README.md).

| ruta | pantalla | `title` | `data-testid` |
|---|---|---|---|
| `/transparencia` | `transparencia.component.ts` (`qx-transparencia-publica`) | Transparencia — QTPillo | `pantalla-transparencia` |

## Piezas

| archivo | qué es |
|---|---|
| `transparencia.component.ts` | hub con cinco secciones: «QTPillo en cifras» (`seccion-cifras`), «Datos abiertos» (`seccion-datos-abiertos`), «Así cuidamos tu reporte» (`seccion-cuidado`: `/infracciones/transparencia` y `/como-funciona`), «Documentos» (`seccion-documentos`: Términos, Política, Derechos de autor, aviso vigente en `/infracciones/transparencia#titulo-datos` y Declaración de accesibilidad) y «Cómo medimos» (`seccion-como-medimos`: medición opcional, apagada por defecto, 90 días, retirable en `/privacidad`). Lee las cifras una vez y las pasa a las dos primeras secciones |
| `cifras-publicas.component.ts` | `qx-cifras-publicas`: `nota-redondeo` («Cifras aproximadas, redondeadas a múltiplos de 5»), tarjetas del piloto con el dato de los últimos 30 días, integridad «X de Y» (redondeada: una diferencia pequeña puede no notarse), mediana hasta la primera decisión (90 días), aprobados por código y por mes con barras CSS `aria-hidden` junto a su cifra en texto (una cifra oculta no lleva pista ni barra: nada gráfico la hace pasar por cero), cada grupo también como tabla («Ver los datos en tabla»), nota de k y fecha de cálculo. Una cifra oculta dice «oculta por privacidad» (nunca cero ni «menos de k»: la supresión complementaria oculta también cifras grandes, como `decididos_por_persona`). Estados: cargando, error `TRA-*` con «Intentar de nuevo», sin instantánea (`cifras-sin-datos`) y suprimida (`cifras-suprimidas`: aún no hay suficientes reportes reales para publicar sin arriesgar la privacidad; en el remoto de desarrollo es lo esperado) |
| `datos-abiertos.component.ts` | `qx-datos-abiertos`: CSV (RFC 4180: coma, CRLF, cabecera, formato largo con `n` vacío y `suprimido = true` en las suprimidas, `generado_en` y `fuente` en cada fila) y JSON (cita, condiciones, nota de lectura, política, contrato, `generado_en`, `consultado_en` y la instantánea) generados en el navegador con un enlace `blob:` que se revoca enseguida; nombre `cifras-publicas-qtpillo-<AAAA-MM-DD>.<ext>`. Fuente y condiciones de la Política de derechos de autor («Fuente: QTPillo, piloto operado por Quipux», con la fecha de consulta). Ficha «Cómo leerlas»: cifras redondeadas al múltiplo de 5 más cercano, partes que pueden no sumar su total y ocultas con `n` vacío o `null`. Nada se guarda en el dispositivo |
| `cifras-publicas.logica.ts` (+spec) | lógica pura de la página: `tarjetasCifras`, `textoMedianaDecision`, `barrasPorCodigo` (descripciones oficiales del catálogo, `ETIQUETA_CODIGO`), `mesesCifras`, `mesLegible`, `FUENTE_DATOS`, `CITA_DATOS`, `CONDICIONES_REUTILIZACION`, `NOTA_DATOS_ABIERTOS`, `COLUMNAS_CSV`, `campoCsv`, `csvCifras`, `jsonCifras` y `nombreArchivo`. La supresión («oculta por privacidad»), el redondeo, `estadoCifras`, `textoIntegridad`, `formatearMomento` y los errores `TRA-*` vienen de `compartido/cifras/cifras.logica.ts` |

## `data-testid`

`pantalla-transparencia`, `seccion-cifras`, `seccion-datos-abiertos`, `seccion-cuidado`, `seccion-documentos`,
`seccion-como-medimos`, `cifra-recibidos`, `cifra-decididos-por-persona`, `cifra-aprobados`, `cifra-rechazados`,
`cifra-no-verificables`, `cifra-en-proceso`, `cifra-integridad`, `cifra-mediana-decision`, `barras-codigo`,
`codigo-c02`, `codigo-c03`, `codigo-c14`, `codigo-c24`, `codigo-b03`, `codigo-otros` (con `data-suprimida`),
`tabla-codigos`, `barras-mes`, `mes-<AAAA-MM>`, `tabla-meses`, `nota-redondeo`, `nota-k`, `cifras-generado`, `cifras-error`,
`btn-reintentar-cifras`, `cifras-sin-datos`, `cifras-suprimidas`, `btn-descargar-csv`, `btn-descargar-json`,
`datos-abiertos-ficha`, `datos-abiertos-sin-datos`, `datos-abiertos-condiciones`, `lnk-derechos-datos`,
`lnk-asi-cuidamos`, `lnk-como-funciona`, `doc-terminos`, `doc-politica`, `doc-derechos-autor`, `doc-aviso`,
`doc-accesibilidad`, `lnk-centro-privacidad`.

## Pruebas

`cifras-publicas.logica.spec.ts` (≥ 95 %: tarjetas, mediana, barras, meses, CSV RFC 4180 y JSON con el ejemplo válido de
`packages/contracts/examples/estadisticas_publicas.v1.valido.json` y con el formato de la base: múltiplos de 5,
`decididos_por_persona` oculta por complemento) y `transparencia.component.spec.ts` (secciones, enlaces, estados,
descargas con `URL.createObjectURL` falso); lo común se prueba en `compartido/cifras/`. e2e del cierre:
`transparencia.spec.ts` (con cifras suprimidas en el remoto de desarrollo; también el resumen de la bandeja del
backoffice con sesión sintética).
