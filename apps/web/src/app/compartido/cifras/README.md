# Cifras públicas del piloto (`compartido/cifras/`)

Lectura y presentación común de `public.estadisticas_publicas()` (`estadisticas_publicas.v1`, la instantánea horaria de
cifras del piloto). La usan la página pública `/transparencia` (superficies `portal` y `todo`, [README](../../funcionalidades/transparencia/README.md)),
el resumen «El piloto en cifras» de la bandeja del backoffice (superficies `backoffice` y `todo`,
[README](../../funcionalidades/backoffice/README.md)) y la herramienta de cifras del asistente, que en la superficie
`backoffice` no existe (DA-54). Vive en `compartido/` porque el build `backoffice` no puede contener nada de
`funcionalidades/transparencia/` (`scripts/verificar-chunks.mjs`).

| archivo | qué es |
|---|---|
| `cifras.logica.ts` (+spec) | lógica pura común: `esSuprimida`, `textoCifra` («oculta por privacidad», nunca cero ni «menos de k»), `TEXTO_OCULTA`, `valorSolo`, `NOTA_REDONDEO` («Cifras aproximadas, redondeadas a múltiplos de 5»), `textoDeTotal` y `textoIntegridad` («X de Y», `null` si alguna cifra está suprimida), `estadoCifras` (`sin_datos`, `suprimida`, `lista`), `formatearMomento` (hora de Bogotá), `cifrasResumen` (tres conteos del resumen) y `traducirErrorTransparencia` (`TRA-NO-DISPONIBLE`, `TRA-RED`, `TRA-DESC`). Las tarjetas, barras, meses y datos abiertos de la página pública están en `funcionalidades/transparencia/cifras-publicas.logica.ts` |
| `estadisticas-publicas.service.ts` (+spec) | `EstadisticasPublicasService.cargar()`: `estadisticas_publicas()` por el puerto `FUENTE_ESTADISTICAS_PUBLICAS` (`SupabaseService.cliente.rpc('estadisticas_publicas')`, ejecutable por `anon` y `authenticated`; sin proyecto configurado, `TRA-NO-DISPONIBLE` sin preguntar), validada contra `estadisticas_publicas.v1` (`TRA-CONTRATO`); `null` = aún no hay instantánea; una lectura correcta se reutiliza 10 minutos (el sondeo de la bandeja no la repite), una fallida no se guarda |
| `resumen-cifras.component.ts` (+spec) | `qx-resumen-cifras`: «El piloto en cifras» con tres conteos aproximados (reportes recibidos, decididos por una persona y expedientes íntegros «X de Y»), la nota de redondeo con la fecha de cálculo y un enlace final configurable (`ruta` y `etiqueta`, obligatorias; en la bandeja, «Ver métricas» → `/backoffice/metricas`). Lee las cifras al crearse: quien lo monta decide cuándo (la bandeja lo difiere con `@defer (on idle)`). Sin porcentajes ni vocabulario del motor; una cifra oculta dice «Oculta por privacidad» (`data-oculta`); aún sin suficientes reportes, una frase; sin instantánea o con error, otra frase sin códigos técnicos. En móvil (< 768 px) las cifras van en filas compactas |

## `data-testid`

`resumen-cifras` (con `data-estado` `cargando`, `lista`, `suprimida` o `no_disponible`), `resumen-cifra-recibidos`,
`resumen-cifra-decididos`, `resumen-cifra-integros` (cada una con `data-oculta`), `resumen-cifras-generado` (con la nota
de redondeo), `resumen-cifras-suprimidas`, `resumen-cifras-no-disponible` y `lnk-resumen-cifras`.

## Pruebas

`cifras.logica.spec.ts` (supresión, «X de Y», estados, fecha de Bogotá, resumen con las guardas de vocabulario y el
formato de la base: múltiplos de 5 y `decididos_por_persona` oculta por complemento), `estadisticas-publicas.service.spec.ts`
(contrato, `null`, errores `TRA-*`, memoria de 10 minutos) y `resumen-cifras.component.spec.ts` (estados, enlace
configurable, sin porcentajes, motor ni jerga). La carga diferida en la bandeja la cubren `bandeja.component.spec.ts`
(`DeferBlockBehavior.Manual`: ninguna lectura antes de tiempo) y el e2e `transparencia.spec.ts` (grupo B1, sesión
sintética del validador).
