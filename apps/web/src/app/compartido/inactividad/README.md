# Cierre por inactividad del personal (`compartido/inactividad`)

En las estaciones compartidas del backoffice (datos personales de los expedientes y decisiones), la sesión del personal
se cierra tras 30 minutos sin interacción, con un aviso un minuto antes. El portal ciudadano nunca se cierra por
inactividad. Normativa: [`docs/arquitectura/web.md`](../../../../../../docs/arquitectura/web.md) §5.

| archivo | qué hace |
|---|---|
| `inactividad.logica.ts` (pura) | `LIMITE_INACTIVIDAD_MS` (30 min), `AVISO_INACTIVIDAD_MS` (1 min), `INTERVALO_DIFUSION_MS` (15 s), `CANAL_ACTIVIDAD` (`qtpillo-actividad-personal`), `RUTA_TRAS_INACTIVIDAD` (`/entrar?inactividad=1`); `faseInactividad` (`activa`, `aviso`, `vencida`), `esperaHastaSiguienteFase`, `aplicaCierrePorInactividad(superficie, sesion)` (backoffice: toda sesión con cuenta; `todo`: solo validador o administrador; portal: nunca) y `esMensajeActividad` |
| `cierre-inactividad.service.ts` | `CierreInactividadService.iniciar()`: un `effect` lo activa y desactiva según la sesión. Activo, escucha `pointerdown`, `keydown`, `wheel`, `touchstart` y `scroll` (captura, pasivos), avisa la actividad a las demás pestañas por `BroadcastChannel` como mucho cada 15 s y agenda el siguiente cambio de fase con el reloj (`RELOJ_INACTIVIDAD`), también al volver a la pestaña. En `aviso` abre `qx-aviso-inactividad` con la CDK (`role="alertdialog"`, `disableClose`) y la cuenta atrás; solo sus botones o la actividad de otra pestaña lo retiran. Al vencer: avisa `cierre` a las demás pestañas, `SesionService.cerrarSesion('local')` (si Auth no responde, detiene el refresco y borra la copia local de la sesión) y `location.assign('/entrar?inactividad=1')`, que recarga y borra de la memoria lo leído. Tokens `FABRICA_CANAL_ACTIVIDAD` y `RELOJ_INACTIVIDAD` para las pruebas |
| `aviso-inactividad.component.ts` | «¿Sigues ahí?» con los segundos que faltan, «Seguir conectado» (`btn-seguir-conectado`) y «Cerrar sesión» (`btn-salir-ahora`) |

`app.config.ts` lo carga con `import()` en un `provideAppInitializer`; con el `define` de la superficie, el build del
portal descarta ese `import()` y el chunk no existe allí.

Pruebas: `inactividad.spec.ts` (fases y matriz de superficies; con reloj falso: aviso a los 29 min con 60 s, cierre a
los 30, actividad que reinicia, «Seguir conectado», «Cerrar sesión», Auth caído, equipo suspendido, otra pestaña activa
o que cierra, portal y cuenta ciudadana en `todo` sin efecto, sesión cerrada por otra vía).

`data-testid`: `aviso-inactividad`, `segundos-inactividad`, `btn-seguir-conectado`, `btn-salir-ahora`;
`aviso-cierre-inactividad` en `/entrar`.
