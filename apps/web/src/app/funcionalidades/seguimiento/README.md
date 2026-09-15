# Seguimiento de reportes (`/mis-reportes`, `/mis-reportes/:id`)

El ciudadano ve solo lo suyo (la RLS filtra en el servidor) y nunca el score, las señales ni el payload de custodia.

| archivo | qué hace |
|---|---|
| `seguimiento.routes.ts` | `SEGUIMIENTO_ROUTES`; comparte los proveedores de la cola con `/reportar` |
| `mis-reportes.component.ts` | lista de `v_mis_reportes` ordenada por `analisis_creado_en desc`, `qx-state-badge`, esqueleto, estado vacío con «Reportar»; «En vivo» / «Actualización periódica» según `RealtimeService`; refresca también al volver a la pestaña y tras un envío de la cola |
| `detalle-reporte.component.ts` | estado y su explicación, línea de tiempo, derivada (redactada o miniatura) descargada con el JWT como Object URL tras registrar el acceso, número de expediente en mono con `qx-qr-codigo` hacia `/verificar/<numero>`; un reporte ajeno o inexistente muestra «No encontramos este reporte» |
| `vincular-correo.component.ts` | invitación a conservar la sesión anónima con un correo (`SesionService.vincularCorreo`) |
| `reportes.service.ts` | `listar`, `detalle` (vista + `custodia_eventos` + `evidencias` derivadas), `descargarDerivada` (`registrar_acceso_evidencia()` y después `evidencias-derivadas`; `null` si cualquiera falla) |
| `linea-tiempo.ts` | `construirLineaTiempo` (lista blanca `reporte_creado`, `evidencia_recibida`, `analisis_encolado`, `analisis_iniciado`, `analisis_completado`, `estado_cambiado`, `decision_registrada`; descarta el payload salvo `de`/`a` traducidos por el enum) y `explicarEstado` |

## `data-testid`

`pantalla-mis-reportes`, `modo-actualizacion` (`data-modo`), `lista-reportes`, `item-reporte` (`data-reporte-id`),
`badge-estado`, `btn-reportar-vacio`, `pantalla-detalle-reporte` (`data-estado-carga`), `explicacion-estado`,
`imagen-derivada`, `expediente`, `qr-codigo`, `linea-tiempo`, `detalle-no-encontrado`, `vincular-correo`,
`input-correo`, `btn-vincular-correo`.
