# Acceso del personal (`/entrar` y «sin acceso»)

| pieza | archivo | qué hace |
|---|---|---|
| Entrada | `entrar.component.ts` (`/entrar?volver=<ruta>`) | Correo + contraseña (`SesionService.entrarConContrasena`) o enlace mágico solo para cuentas existentes (`entrarConEnlace`, `shouldCreateUser: false`). Tras entrar navega a `volver`, validado por `destinoSeguro` (solo rutas internas). |
| Sin acceso | `sin-acceso.component.ts` | Se pinta en la misma URL cuando la cuenta no tiene el rol exigido; salida a `/` y «Entrar con otra cuenta». |
| Lógica pura | `acceso.logica.ts` (+ spec) | `destinoSeguro`, `correoValido`, `traducirErrorAcceso` (códigos `ACC-*`). |

Reglas:

- Los mensajes no revelan si un correo existe: credenciales inválidas, correo sin confirmar y usuario
  inexistente producen el mismo texto (`ACC-CREDENCIALES`); el enlace mágico responde siempre «si el
  correo tiene acceso, te enviamos un enlace».
- Una sesión anónima de reporte en el dispositivo se avisa antes de reemplazarla, con el número de
  envíos en la cola offline (`ALMACEN_COLA` de `funcionalidades/captura`) y una casilla obligatoria.
- `rolGuard` (en `compartido/guards`) envía a `/entrar?volver=<url>` sin sesión o con sesión anónima;
  con cuenta y rol no permitido devuelve `false` y el router cae en la ruta hermana «sin acceso».
  La RLS es la barrera real.

`data-testid`: `pantalla-entrar`, `input-correo`, `input-contrasena`, `btn-entrar`, `btn-enlace`,
`error-acceso`, `aviso-sesion-anonima`, `chk-reemplazar-anonima`, `aviso-enlace-enviado`,
`aviso-ya-dentro`, `pantalla-sin-acceso`, `btn-salir-inicio`, `btn-otra-cuenta`, `aviso-salida`.
