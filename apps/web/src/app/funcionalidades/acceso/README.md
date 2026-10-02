# Acceso del personal (`/entrar` y «sin acceso»)

| pieza | archivo | qué hace |
|---|---|---|
| Entrada | `entrar.component.ts` (`/entrar?volver=<ruta>`) | La misma cuenta de correo y contraseña de la ciudadanía (DA-76). Contraseña con `qx-campo-contrasena` de `funcionalidades/credenciales/` (id `entrar`, modo `actual`: `autocomplete="current-password"`, «Mostrar» con `aria-pressed`, aviso de Bloq Mayús en `aria-live`) y `SesionService.entrarConContrasena`; o enlace mágico solo para cuentas existentes (`entrarConEnlace`, `shouldCreateUser: false`) con el origen desnudo como `RedirectTo` (`redireccionCorreo(location.origin)`; la plantilla del correo lo lleva a `/confirmar-correo`, que decide el destino por rol; un origen no admitido da `ACC-CONFIG` sin llamar a Auth). Correo mal formado o contraseña vacía → `ACC-DATOS` en su campo (`aria-invalid` y `aria-describedby`), sin llamar a Auth. «¿Olvidaste tu contraseña?» lleva a `/recuperar-contrasena` de la misma superficie y «¿Eres ciudadano? Ir al portal», al `/ingresar` del portal (`enlacePortalEntrar`: `PUBLIC_PORTAL_URL` + `/ingresar` en la superficie `backoffice`, sin enlace si falta esa variable; `/ingresar` de la misma app en `todo`). Con el CAPTCHA activo (DA-19) pide el token a `qx-captcha` (`pedidorCaptcha`) con la acción `contrasena` u `otp` antes de llamar a Auth; sin clave el puerto es nulo y no hay widget. Tras entrar navega a `volver`, validado por `destinoSeguro` (solo rutas internas). Traspaso desde el portal (DA-40): mientras `SesionService.traspaso()` es `aplicando` muestra «Abriendo el backoffice…» con la marca en una región `role="status"` `aria-live="polite"` y, con `ok`, sigue a `destinoSeguro(volver)`; con `rechazado`, aviso ACC-TRASPASO con «Entrar de nuevo» (cierra el aviso y enfoca el correo) y «Volver al portal» (`PUBLIC_PORTAL_URL`; en `todo`, la portada); con `confirmar` (el navegador ya tenía la sesión de otra cuenta), «Vas a cambiar de cuenta» (`aviso-traspaso-confirmar`) con las dos cuentas (`traspaso-cuenta-entrante`, `traspaso-cuenta-actual`): «Entrar como …» (`btn-confirmar-traspaso`, `SesionService.confirmarTraspaso()` y después `volver`) o «Seguir como …» (`btn-rechazar-traspaso`, `rechazarTraspaso()`). Con `?inactividad=1` y sin sesión dice que la sesión se cerró por inactividad (`aviso-cierre-inactividad`, `compartido/inactividad`). |
| Canal OAuth del MCP | `mcp-oauth.component.ts` (`/autorizar-mcp?transaccion=`, `/confirmar-decision`) + `mcp-oauth.service.ts` + `mcp-oauth.logica.ts` (+ specs) | Cuenta real (no anónima); sin ella, `/entrar?volver=`. `/autorizar-mcp` lee `GET /oauth/transaccion/{tx}` (`oauth_transaccion.v1`) y muestra «Nombre declarado (no verificado):» (`mcp-cliente-nombre`, como texto) y «El código volverá a» (`mcp-redirect-host`), con `aviso-mcp-destino-remoto` si `redirect_loopback` es false o el host no es de este equipo (`destinoMostrado`). Sin `redirect_host` no se puede conectar (`aviso-mcp-destino_no_admitido`). Al aprobar solo navega a un `redirect_uri` del host mostrado, y por `http:` solo si es de este equipo (`destinoPermitido`); si no, `aviso-mcp-destino_distinto` y no navega. Cada petición lleva el JWT como Bearer, sin credenciales del navegador, y vence a los 30 s (`sin_conexion`). |
| Sin acceso | `sin-acceso.component.ts` | Se pinta en la misma URL cuando la cuenta no tiene el rol exigido; salida a `/` y «Entrar con otra cuenta». |
| Lógica pura | `acceso.logica.ts` (+ spec) | `destinoSeguro` (también lo usan el guard de salida del portal y `credenciales/`), `correoValido` (también `cuenta/` y `credenciales/`), `MENSAJE_ENLACE_ENVIADO` y `ERROR_TRASPASO` (ACC-TRASPASO, sin decir si venció, faltaba o se reutilizó). Los errores de Auth se traducen con `credenciales.logica.ts`; un error del CAPTCHA, propio o `captcha_failed` de Auth, conserva su código `CAP-CARGA`, `CAP-FALLO` o `CAP-RECHAZADO` con el mensaje de `compartido/captcha/captcha.logica.ts`. En `entrar.component.ts`: `errorEntradaPersonal` (el mapa de `traducirErrorEntrada` de `credenciales.logica.ts`, con `ACC-CONFIRMAR` convertido en `ACC-CREDENCIALES`: `/entrar` no confirma correos con código), `errorEnlaceEntrar` (la política neutra de `resultadoEnvioNeutro` de `credenciales.logica.ts`, la misma de la recuperación: `null` = aviso de «enviado») y `enlacePortalEntrar`. |

Reglas:

- Los mensajes no revelan si un correo existe: contraseña errónea, correo sin confirmar, usuario inexistente o bloqueado
  producen el mismo texto (`ACC-CREDENCIALES`, que invita a recuperar la contraseña) y el foco vuelve a la contraseña;
  el enlace mágico responde siempre «si el correo tiene acceso, te enviamos un enlace» (`aviso-enlace-enviado`), también
  ante el límite de Auth (429, incluido el de un envío por minuto a cada correo) o un fallo del envío (5xx): solo con
  una cuenta Auth llega a enviar, así que decirlos revelaría que existe. Solo se dicen, en `error-acceso`, los errores
  que no dependen de la cuenta: sin conexión (`ACC-RED`), CAPTCHA (`CAP-*`), datos y configuración.
- La contraseña vive solo en memoria de la pantalla; `qx-campo-contrasena` la vuelve a ocultar al enviar el formulario.
- Una sesión anónima de reporte en el dispositivo se avisa antes de reemplazarla, con el número de
  envíos en la cola offline (`ALMACEN_COLA` de `funcionalidades/captura`) y una casilla obligatoria.
- `rolGuard` (en `compartido/guards`) envía a `/entrar?volver=<url>` sin sesión o con sesión anónima;
  con cuenta y rol no permitido devuelve `false` y el router cae en la ruta hermana «sin acceso».
  La RLS es la barrera real.
- `/entrar` importa de `funcionalidades/credenciales/` (campo de contraseña y lógica), nunca de `funcionalidades/cuenta/`,
  que no existe en la superficie `backoffice` (`verificar-chunks.mjs`). La cuenta ciudadana (`/ingresar`,
  `/crear-cuenta`, `/mi-cuenta`) vive en `funcionalidades/cuenta/`.

`data-testid`: `pantalla-entrar`, `form-entrar`, `input-correo`, `error-correo-entrar`, `input-contrasena-entrar`,
`btn-mostrar-contrasena-entrar`, `aviso-bloq-mayus-entrar`, `error-contrasena-entrar`, `btn-entrar`, `btn-enlace`,
`captcha` (`data-activo`), `error-acceso`, `aviso-sesion-anonima`, `chk-reemplazar-anonima`, `aviso-enlace-enviado`,
`aviso-ya-dentro`, `lnk-recuperar-entrar`, `lnk-portal-entrar`, `pantalla-sin-acceso`, `btn-salir-inicio`,
`btn-otra-cuenta`, `aviso-salida`; traspaso: `pantalla-entrar[data-traspaso]`, `estado-traspaso[data-estado]`,
`aviso-traspaso-rechazado`, `btn-entrar-de-nuevo`, `lnk-volver-portal`, `aviso-traspaso-confirmar`, `traspaso-cuenta-entrante`,
`traspaso-cuenta-actual`, `btn-confirmar-traspaso`, `btn-rechazar-traspaso`, `aviso-cierre-inactividad`; OAuth del MCP:
`pantalla-autorizar-mcp`, `mcp-resumen`, `mcp-cliente-nombre`, `mcp-redirect-host`, `aviso-mcp-destino-remoto`,
`aviso-mcp-destino_no_admitido`, `aviso-mcp-destino_distinto`, `btn-conectar-opencode`, `btn-cancelar-conexion`,
`pantalla-confirmar-decision`, `confirmacion-<id>`, `btn-confirmar-<id>`, `btn-cancelar-<id>`.

En la superficie `portal` (DA-54) `/entrar` no existe: `salidaAlBackoffice` lo envía al origen del backoffice conservando `volver`.

Pruebas: `acceso.logica.spec.ts` (destinos sin redirección abierta y forma del correo), `entrar.component.spec.ts` (estados del
traspaso; campo de contraseña, enlaces, `ACC-DATOS` por campo, `ACC-CREDENCIALES` neutro también con el correo sin
confirmar, `RedirectTo` del enlace mágico y su aviso neutro ante 422, 429 y 5xx, con `ACC-RED` y `CAP-*` a la vista) y
`apps/web/e2e/acceso.spec.ts` (acceso por rol, escritorio).
