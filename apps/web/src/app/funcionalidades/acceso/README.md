# Acceso del personal (`/entrar` y «sin acceso»)

| pieza | archivo | qué hace |
|---|---|---|
| Entrada | `entrar.component.ts` (`/entrar?volver=<ruta>`) | Correo + contraseña (`SesionService.entrarConContrasena`) o enlace mágico solo para cuentas existentes (`entrarConEnlace`, `shouldCreateUser: false`). Con el CAPTCHA activo (DA-19) pide el token a `qx-captcha` (`pedidorCaptcha`) con la acción `contrasena` u `otp` antes de llamar a Auth; sin clave el puerto es nulo y no hay widget. Tras entrar navega a `volver`, validado por `destinoSeguro` (solo rutas internas). |
| Sin acceso | `sin-acceso.component.ts` | Se pinta en la misma URL cuando la cuenta no tiene el rol exigido; salida a `/` y «Entrar con otra cuenta». |
| Lógica pura | `acceso.logica.ts` (+ spec) | `destinoSeguro`, `correoValido`, `traducirErrorAcceso` (códigos `ACC-*`; un error del CAPTCHA, propio o `captcha_failed` de Auth, conserva su código `CAP-CARGA`, `CAP-FALLO` o `CAP-RECHAZADO` con el mensaje de `compartido/captcha/captcha.logica.ts`). |

Reglas:

- Los mensajes no revelan si un correo existe: credenciales inválidas, correo sin confirmar y usuario
  inexistente producen el mismo texto (`ACC-CREDENCIALES`); el enlace mágico responde siempre «si el
  correo tiene acceso, te enviamos un enlace».
- Una sesión anónima de reporte en el dispositivo se avisa antes de reemplazarla, con el número de
  envíos en la cola offline (`ALMACEN_COLA` de `funcionalidades/captura`) y una casilla obligatoria.
- `rolGuard` (en `compartido/guards`) envía a `/entrar?volver=<url>` sin sesión o con sesión anónima;
  con cuenta y rol no permitido devuelve `false` y el router cae en la ruta hermana «sin acceso».
  La RLS es la barrera real.
- El acceso del personal no cambia de método por la cuenta ciudadana (`/mi-cuenta`, DA-18): contraseña o
  enlace, solo con el CAPTCHA añadido. La cuenta ciudadana con código de 6 dígitos vive en
  `funcionalidades/cuenta/`.

`data-testid`: `pantalla-entrar`, `input-correo`, `input-contrasena`, `btn-entrar`, `btn-enlace`,
`captcha` (`data-activo`), `error-acceso`, `aviso-sesion-anonima`, `chk-reemplazar-anonima`, `aviso-enlace-enviado`,
`aviso-ya-dentro`, `pantalla-sin-acceso`, `btn-salir-inicio`, `btn-otra-cuenta`, `aviso-salida`.

Pruebas: `acceso.logica.spec.ts` (destinos, correo, traducción `ACC-*` y `CAP-*`) y `apps/web/e2e/acceso.spec.ts`
(acceso por rol, escritorio).
