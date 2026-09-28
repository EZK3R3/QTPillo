# Transparencia (`/transparencia`)

Página institucional pública de las superficies `portal` y `todo`, sin guardas ni sesión. Nunca del backoffice:
`scripts/verificar-chunks.mjs` falla si el build `backoffice` incluye cualquier archivo de esta carpeta (el pie del
personal enlaza estas páginas en el portal). Registro en `app.routes.ts` (`cargar.<área>` con `typeof QX_SUPERFICIE`) y
`title` en las hijas de `transparencia.routes.ts`. Móvil primero y sin ECharts: las barras son CSS.

| ruta | pantalla | `title` | `data-testid` |
|---|---|---|---|
| `/transparencia` | `transparencia.component.ts` (`qx-transparencia-publica`) | Transparencia — QTPillo | `pantalla-transparencia` |

## Piezas

| archivo | qué es |
|---|---|
| `transparencia.component.ts` | hub con cinco secciones: «QTPillo en cifras» (`seccion-cifras`), «Datos abiertos» (`seccion-datos-abiertos`), «Así cuidamos tu reporte» (`seccion-cuidado`: `/infracciones/transparencia` y `/como-funciona`), «Documentos» (`seccion-documentos`: Términos, Política, Derechos de autor, aviso vigente en `/infracciones/transparencia#titulo-datos` y Declaración de accesibilidad) y «Cómo medimos» (`seccion-como-medimos`: medición opcional, apagada por defecto, 90 días, retirable en `/privacidad`). Lee las cifras una vez y las pasa a las dos primeras secciones |
| `cifras-publicas.component.ts` | `qx-cifras-publicas`: `nota-redondeo` («Cifras aproximadas, redondeadas a múltiplos de 5»), tarjetas del piloto con el dato de los últimos 30 días, integridad «X de Y» (redondeada: una diferencia pequeña puede no notarse), mediana hasta la primera decisión (90 días), aprobados por código y por mes con barras CSS `aria-hidden` junto a su cifra en texto (una cifra oculta no lleva pista ni barra: nada gráfico la hace pasar por cero), cada grupo también como tabla («Ver los datos en tabla»), nota de k y fecha de cálculo. Una cifra oculta dice «oculta por privacidad» (nunca cero ni «menos de k»: la supresión complementaria oculta también cifras grandes, como `decididos_por_persona`). Estados: cargando, error `TRA-*` con «Intentar de nuevo», sin instantánea (`cifras-sin-datos`) y suprimida (`cifras-suprimidas`: aún no hay suficientes reportes reales para publicar sin arriesgar la privacidad; en el remoto de desarrollo es lo esperado) |
| `datos-abiertos.component.ts` | `qx-datos-abiertos`: CSV (RFC 4180: coma, CRLF, cabecera, formato largo con `n` vacío y `suprimido = true` en las suprimidas, `generado_en` y `fuente` en cada fila) y JSON (cita, condiciones, nota de lectura, política, contrato, `generado_en`, `consultado_en` y la instantánea) generados en el navegador con un enlace `blob:` que se revoca enseguida; nombre `cifras-publicas-qtpillo-<AAAA-MM-DD>.<ext>`. Fuente y condiciones de la Política de derechos de autor («Fuente: QTPillo, piloto operado por Quipux», con la fecha de consulta). Ficha «Cómo leerlas»: cifras redondeadas al múltiplo de 5 más cercano, partes que pueden no sumar su total y ocultas con `n` vacío o `null`. Nada se guarda en el dispositivo |
| `cifras.logica.ts` (+spec) | lógica pura: `textoCifra` («oculta por privacidad»), `TEXTO_OCULTA`, `valorSolo`, `NOTA_REDONDEO`, `NOTA_DATOS_ABIERTOS`, `textoDeTotal`, `estadoCifras` (`sin_datos`, `suprimida`, `lista`), `tarjetasCifras`, `textoMedianaDecision`, `textoIntegridad`, `barrasPorCodigo` (descripciones oficiales del catálogo), `mesesCifras`, `formatearMomento`, `campoCsv`, `csvCifras`, `jsonCifras`, `nombreArchivo`, `cifrasPortada`, `traducirErrorTransparencia` (`TRA-NO-DISPONIBLE`, `TRA-RED`, `TRA-DESC`) |
| `estadisticas-publicas.service.ts` (+spec) | `EstadisticasPublicasService.cargar()`: `estadisticas_publicas()` por el puerto `FUENTE_ESTADISTICAS_PUBLICAS` (`SupabaseService.cliente.rpc('estadisticas_publicas')`; sin proyecto configurado, `TRA-NO-DISPONIBLE` sin preguntar), validada contra `estadisticas_publicas.v1` (`TRA-CONTRATO`); `null` = aún no hay instantánea; una lectura correcta se reutiliza 10 minutos (la portada y `/transparencia` comparten la misma), una fallida no se guarda |
| `cifras-portada.component.ts` | `qx-cifras-portada` (contrato I8, lo monta la portada): `@defer (on viewport)` con un espacio reservado (`reserva-cifras-portada`); al abrir la portada no se descarga ni se pide nada |
| `resumen-cifras.component.ts` | `qx-resumen-cifras`: tres conteos aproximados (reportes recibidos, decididos por una persona y expedientes íntegros «X de Y») con la nota «Cifras aproximadas, redondeadas a múltiplos de 5» y «Ver cifras». Sin porcentajes, sin vocabulario del motor ni jerga; una cifra oculta dice «Oculta por privacidad» (`data-oculta`); aún sin suficientes reportes → una frase; sin datos o con error → solo el enlace |

## `data-testid`

`pantalla-transparencia`, `seccion-cifras`, `seccion-datos-abiertos`, `seccion-cuidado`, `seccion-documentos`,
`seccion-como-medimos`, `cifra-recibidos`, `cifra-decididos-por-persona`, `cifra-aprobados`, `cifra-rechazados`,
`cifra-no-verificables`, `cifra-en-proceso`, `cifra-integridad`, `cifra-mediana-decision`, `barras-codigo`,
`codigo-c02`, `codigo-c03`, `codigo-c14`, `codigo-c24`, `codigo-b03`, `codigo-otros` (con `data-suprimida`),
`tabla-codigos`, `barras-mes`, `mes-<AAAA-MM>`, `tabla-meses`, `nota-redondeo`, `nota-k`, `cifras-generado`, `cifras-error`,
`btn-reintentar-cifras`, `cifras-sin-datos`, `cifras-suprimidas`, `btn-descargar-csv`, `btn-descargar-json`,
`datos-abiertos-ficha`, `datos-abiertos-sin-datos`, `datos-abiertos-condiciones`, `lnk-derechos-datos`,
`lnk-asi-cuidamos`, `lnk-como-funciona`, `doc-terminos`, `doc-politica`, `doc-derechos-autor`, `doc-aviso`,
`doc-accesibilidad`, `lnk-centro-privacidad`; portada: `reserva-cifras-portada`, `cifras-portada` (con `data-estado`
`cargando`, `lista`, `suprimida` o `no_disponible`), `portada-cifra-recibidos`, `portada-cifra-decididos`,
`portada-cifra-integros` (cada una con `data-oculta`), `portada-cifras-generado` (con la nota de redondeo), `portada-cifras-suprimidas`, `lnk-ver-cifras`.

## Pruebas

`cifras.logica.spec.ts` (≥ 95 %: supresión «oculta por privacidad», «X de Y», estados, barras, meses, CSV RFC 4180 y JSON con
el ejemplo válido de `packages/contracts/examples/estadisticas_publicas.v1.valido.json` y con el formato de la base
(múltiplos de 5, `decididos_por_persona` oculta por complemento), resumen de la portada con las guardas
de vocabulario), `estadisticas-publicas.service.spec.ts` (contrato, `null`, errores `TRA-*`, memoria de 10 minutos),
`transparencia.component.spec.ts` (secciones, enlaces, estados, descargas con `URL.createObjectURL` falso) y
`cifras-portada.component.spec.ts` (`DeferBlockBehavior.Manual`: sin petición antes de entrar en pantalla). e2e del
cierre: `transparencia.spec.ts` (con cifras suprimidas en el remoto de desarrollo) y las aserciones de red de
`inicio.spec.ts` (la portada no pide cifras hasta desplazarse).
