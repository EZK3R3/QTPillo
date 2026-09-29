# Guía de estados (`compartido/estados`)

Fuente única, para la interfaz, de la guía normativa `docs/arquitectura/guia-estados.md`: qué significa cada estado del
reporte y de su corrida de análisis y cada evento de la cadena de custodia. Si ambas difieren, se corrige la que no
coincida con la base. Audiencia: el personal; el ciudadano solo ve la etiqueta ciudadana (`compartido/ui/estados.ts`).

| archivo | qué exporta |
|---|---|
| `acciones-decision.ts` | `AccionDecision`, `ACCIONES` y `accionesPermitidas(estado, errorAnalisisRecurrente?)` (decidir desde `en_revision`; desde `error_analisis`, `devolver` en el primer error y solo `rechazar`, sin resultado del análisis y con «Evidencia insuficiente» u «Otro», cuando el reanálisis de una devolución volvió a fallar). `backoffice/decision.logica.ts` los reexporta |
| `estados-guia.ts` | `GUIA_ESTADOS` (`Record<estado_reporte, GuiaEstado>`: `etiqueta_personal`, `etiqueta_ciudadana` y `tono` **derivados** de `presentarEstado()`, `significado`, `quien_lo_produce`, `que_hacer[]`, `que_no_hacer[]`, `acciones_permitidas` **derivadas** de `accionesPermitidas()`, `siguiente_paso`, `eventos_custodia[]`), `guiaEstado()`, `etiquetaPersonal()`; `GUIA_ESTADOS_ANALISIS` (`Record<estado_analisis, …>`: `significado`, `que_hacer`, `que_no_hacer`); `GUIA_EVENTOS_CUSTODIA` (`Record<accion_custodia, …>`: `significado`, `emisor`, `firmado` —solo `decision_registrada`—, `que_revisar`, `alarmas`); `TRANSICIONES` y `transicionPermitida(de, a)` (ciclo de vida de §1: la cadena marca como alarma un `estado_cambiado` fuera del diagrama); `GUIA_NUNCA` («Qué no hacer nunca», §7) |

`estados-guia.spec.ts` compara las claves con los enums generados (`Constants.public.Enums`): un valor nuevo de
`estado_reporte`, `estado_analisis` o `accion_custodia` rompe la prueba (y la compilación de los `Record`) hasta que se
documente aquí y en la guía normativa.

Consumidores: `backoffice/estado-chip.component.ts` (etiqueta del personal y significado en `title`), la leyenda
«Qué significa cada estado» de la bandeja (`leyenda-estados`, `leyenda-<estado>`), el mensaje de estado no admitido de
`decision.logica.ts`, el panel «Guía de este estado» y el diálogo «Guía de estados y eventos» del expediente
(`backoffice/expediente/`), y `qx-evento-custodia` y `compartido/custodia/payload-custodia.ts` (guía y alarmas de
cada evento de la cadena). Sin `data-testid` propios: son módulos sin plantilla. Nada de este directorio se importa desde el
bundle inicial ni desde el portal ciudadano.
