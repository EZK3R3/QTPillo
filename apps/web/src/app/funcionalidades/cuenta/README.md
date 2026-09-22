# Cuenta ciudadana (`/mi-cuenta` y panel de la portada, DA-18, DA-46)

La cuenta es opcional: la sesión anónima del dispositivo se vincula a un correo y **conserva el `uid`** (y con él los
reportes). Se entra con **enlace mágico o código de 6 dígitos**, en flujo implícito (`flowType: 'implicit'`,
`detectSessionInUrl: true` en `SupabaseService`), y los mensajes nunca revelan si una cuenta existe (E7.3).
Ruta sin guard (`cuenta.routes.ts` → `CUENTA_ROUTES`, título «Mi cuenta — QTPillo»): abrirla **nunca crea una
sesión** (`MiCuentaComponent` solo llama a `SesionService.listo()`; jamás a `asegurarSesion()`). No usa
`proveedoresCaptura()` ni muestra score, señales, pesos, umbrales ni payload de custodia.

| archivo | contrato |
|---|---|
| `cuenta.logica.ts` (+spec ≥ 95 %) | `estadoCuenta(usuario, rol)` → `sin_sesion \| anonima \| pendiente_confirmacion \| con_correo \| personal`; `DESCRIPCION_CUENTA`; `enmascararCorreo` (`p***a@example.com`); `normalizarCodigo` (`^[0-9]{6}$`, tolera espacios y guiones; si no, `ACC-CODIGO-FORMATO` sin llamar a Auth); `MENSAJE_ACCESO_CIUDADANO`, `MENSAJE_ACCESO_PORTADA` (el mismo texto para cuenta nueva, existente o límite de envío), `MENSAJE_VINCULAR`, `MENSAJE_CODIGO_INVALIDO`, `TEXTO_ENLACE_O_CODIGO`, `MENSAJE_CORREO_CONFIRMADO`; `transicionCuenta(anterior, actual)` sobre `InstanteSesion { conCuenta, uid }` → `correo_confirmado` (misma sesión que deja de ser anónima), `entro_con_cuenta` (cuenta con otro `uid` o desde sin sesión) o `null` (seguir con cuenta, perderla, cambiar entre sesiones sin cuenta); `resultadoAcceso(error, neutro?)` (credenciales, cuenta inexistente, correo existente, límite de envío de correos `ACC-LIMITE` o sin error → el mismo mensaje neutro: Auth solo envía, y solo entonces aplica su límite, cuando la cuenta existe al entrar o el correo está libre al vincular; red, configuración, `CAP-*` y desconocido → su mensaje); `resultadoCodigo(error)` (inválido, vencido o cuenta inexistente → `ACC-CODIGO` con un solo mensaje); `errorDeEnlace(hash)` y `traeSesionEnlace(hash)` para la vuelta del enlace |
| `form-codigo.component.ts` (`qx-form-codigo`, +spec) | `correo` (requerido), `tipo: 'email' \| 'email_change'`, `bloqueado`; `verificado` al comprobar el código, solo si el formulario sigue montado. Valida el formato, pide el token `verificar` al `PUERTO_CAPTCHA` si está activo y llama a `SesionService.verificarCodigo(correo, codigo, tipo, token)`. Toma el foco al aparecer |
| `transicion-cuenta.ts` (+spec) | `instanteSesion(sesion)` (con cuenta si hay sesión y no es anónima) y `alTransitarCuenta(sesion, reaccion)`: un `effect` creado en el constructor que llama a `reaccion(transicion)` en cada `transicionCuenta` distinta de `null`, fuera del seguimiento de señales; la primera lectura solo fija el punto de partida |
| `mi-cuenta.component.ts` (`qx-mi-cuenta`, +spec) | Estados de `estadoCuenta(sesion.usuario(), sesion.rol())`. `sin_sesion`: `form-entrar-cuenta` → `entrarConEnlace(correo, ${origin}/mi-cuenta, tokenOtp)` → aviso neutro y `form-codigo-cuenta` (`email`) → al pasar la sesión a la cuenta (`entro_con_cuenta` con el formulario en uso) navega a `/mis-reportes`. `anonima`: `qx-vincular-correo`, enlace «¿Ya guardaste tus reportes con un correo? Entra con él» que abre el mismo formulario; con envíos del `uid` en la cola, `aviso-pendientes-cuenta` y casilla obligatoria. `pendiente_confirmacion` (`usuario.new_email`): correo enmascarado y `form-codigo-cuenta` en modo `email_change`; al confirmar (`correo_confirmado`), `con_correo` con `aviso-correo-confirmado`. `con_correo`: correo enmascarado y `btn-cerrar-sesion-cuenta` por `SalidaSesionService` (avisa si la cola tiene el cerrojo). `personal`: además «Ir al backoffice» (`qx-boton-backoffice`, `btn-ir-backoffice`). Al volver de un enlace (`#access_token=…`) espera `listo()`, limpia el fragmento y sigue a `/mis-reportes`; con `#error=…` explica «El enlace no es válido o venció» |
| `panel-acceso.component.ts` (`qx-panel-acceso`, +spec) | Panel de la portada (S1–S4, DA-46), diferido con `@defer`. Deriva el estado de `estadoCuenta` y nunca crea una sesión ni llama a Auth al abrirse. `sin_sesion`: correo (`input-correo-portada`) → token `otp` del CAPTCHA → `SesionService.entrarOCrearConCorreo(correo, ${origin}/mi-cuenta, token)` (`signInWithOtp` con `shouldCreateUser: true`) → `aviso-acceso-enviado` con `MENSAJE_ACCESO_PORTADA` (también ante `ACC-CREDENCIALES` o `ACC-LIMITE`, vía `resultadoAcceso`) y `qx-form-codigo` (`email`); `btn-otro-correo` vuelve al formulario; al pasar la sesión a una cuenta sigue a `/mis-reportes`. `anonima`: conteo de `v_mis_reportes` (`ReportesService.contar()`, `head`) y `qx-vincular-correo`. `pendiente_confirmacion`: `qx-form-codigo` (`email_change`). `con_correo`: `saludo-portada` con el correo enmascarado y `resumen-portada` (total y en revisión, de `ReportesService.estados()`), `lnk-historial-portada`, `lnk-cuenta-portada`. `personal`: además `qx-boton-backoffice`. Con Supabase sin configurar el envío queda deshabilitado |
| `seguimiento/vincular-correo.component.ts` | `vincularCorreo(correo, ${origin}/mi-cuenta)` → `auth.updateUser({ email }, { emailRedirectTo })`; después muestra `MENSAJE_VINCULAR` y `form-codigo-cuenta` en modo `email_change`. Un correo que ya tiene reportes (422 `email_exists`) recibe el mismo mensaje |

## El padre reacciona a la sesión

`SesionService.verificarCodigo` fija el usuario nuevo y después relee el rol por red: en esa ventana la plantilla que
depende de la sesión (`@switch (estado())`, `@if (sesion.esAnonimo())`) retira el formulario de código, y un output
emitido después cae en un componente destruido (Angular solo avisa NG0953 y no llama a nadie). Por eso:

- `qx-form-codigo` emite `verificado` solo si sigue montado; sirve a un anfitrión que no depende de la sesión.
- `/mi-cuenta`, `/mis-reportes` y `/mis-reportes/:id` no escuchan ese output: reaccionan con `alTransitarCuenta`.
  `correo_confirmado` muestra `aviso-correo-confirmado` con `MENSAJE_CORREO_CONFIRMADO`; en `/mi-cuenta`,
  `entro_con_cuenta` con el formulario de entrar en uso navega a `/mis-reportes`. `con_correo` → `personal` (llega el
  rol) no es una transición, y abrir la pantalla con la cuenta ya creada tampoco.

## Flujo

1. **Vincular** (sesión anónima, en `/mis-reportes`, `/mis-reportes/:id` o `/mi-cuenta`): `updateUser` deja `new_email`
   en el usuario y Supabase envía el correo. Confirmar con el enlace (vuelve a `/mi-cuenta#access_token=…`; el
   cliente crea la sesión con el **mismo `uid`**) o con el código (`verifyOtp` tipo `email_change`, útil cuando la
   PWA instalada abre el enlace en el navegador).
2. **Entrar** (sin sesión o desde otro dispositivo): en `/mi-cuenta`, `signInWithOtp` con `shouldCreateUser: false` (nunca da de alta)
   → enlace o código (`verifyOtp` tipo `email`) → `/mis-reportes`.
   **Entrar o crear cuenta desde la portada** (DA-46): el mismo flujo con `shouldCreateUser: true`, solo sin sesión; el
   mensaje neutro no dice si la cuenta ya existía. Sin contraseña ciudadana.
3. `/entrar` (personal) no cambia de método: contraseña o enlace; solo añade el CAPTCHA.

## Correo contra el remoto (no es un defecto de la web)

`qtpillo-development` tiene aplicados `site_url=http://localhost:4200`, `uri_allow_list` con `/**` y
`mailer_otp_length=6`, pero **no las plantillas ni los asuntos** (plan gratuito sin SMTP propio → HTTP 400 al
publicarlas). Contra el remoto, el correo trae **solo el enlace mágico** con la plantilla por defecto en inglés y
**sin el código**: el formulario de código existe igualmente (DA-18) pero el código solo se puede probar en local
(`supabase/config.toml` + `supabase/templates/` con `{{ .ConfirmationURL }}` y `{{ .Token }}`) o interceptando
`/auth/v1/verify` en e2e. El SMTP integrado limita a 2 correos por hora y a destinatarios del equipo.

## CAPTCHA (DA-19)

`/mi-cuenta` pide token `otp` antes de `entrarConEnlace` y `verificar` antes de `verificarCodigo`, solo si
`PUERTO_CAPTCHA.activo` (proveedor y clave en el entorno). `updateUser` (vincular) no lleva token: la sesión ya
existe. Sin clave no hay script ni widget (`compartido/captcha/README.md`).

## `data-testid`

`pantalla-mi-cuenta`, `estado-cuenta` (`data-estado`), `aviso-sin-configurar`, `aviso-enlace-cuenta`,
`form-entrar-cuenta`, `input-correo-cuenta`, `btn-enviar-acceso-cuenta`, `error-acceso-cuenta`, `aviso-acceso-enviado`,
`form-codigo-cuenta` (`data-tipo`), `input-codigo-cuenta`, `btn-verificar-codigo`, `error-codigo-cuenta`, `captcha`,
`lnk-entrar-con-correo`, `aviso-pendientes-cuenta`, `chk-pendientes-cuenta`, `correo-pendiente-cuenta`, `correo-cuenta`,
`aviso-correo-confirmado`, `btn-cerrar-sesion-cuenta`, `aviso-salida-cuenta`, `btn-ir-backoffice`,
`lnk-mis-reportes-cuenta`, `lnk-inicio-cuenta`. En `qx-panel-acceso`: `panel-acceso` (`data-estado`: `cargando`, `sin_sesion`,
`anonima`, `pendiente_confirmacion`, `con_correo`, `personal`), `input-correo-portada`, `btn-enviar-acceso`, `error-acceso-portada`,
`aviso-acceso-enviado`, `btn-otro-correo`, `resumen-portada` (`data-total`, `data-en-revision`), `saludo-portada`,
`lnk-historial-portada`, `lnk-cuenta-portada`, `btn-ir-backoffice`. En `qx-vincular-correo`: `vincular-correo`, `input-correo`,
`btn-vincular-correo`, `error-vincular`, `aviso-vincular-enviado`, `aviso-correo-confirmado`.

## Pruebas

`cuenta.logica.spec.ts` (estados, enmascarado, código, mensajes literales, resultados neutros también en la portada,
vuelta del enlace, transiciones de sesión), `panel-acceso.component.spec.ts` (cinco estados, sin Auth hasta enviar,
`shouldCreateUser` vía `entrarOCrearConCorreo`, token `otp`, mensaje único ante límite, error de red, paso a `/mis-reportes`,
conteos y resumen, «Ir al backoffice» del personal),
`form-codigo.component.spec.ts` (formato sin Auth, tipo, bloqueo, CAPTCHA `verificar`, sin emitir si el padre lo
retira), `transicion-cuenta.spec.ts` (una reacción por transición, nunca al abrir), `mi-cuenta.component.spec.ts`
(nunca `asegurarSesion`, los cinco estados, mensajes neutros, pendientes con casilla, cerrar sesión, CAPTCHA `otp`,
vuelta del enlace, código válido con la sesión cambiando antes de que Auth resuelva: navega o confirma sin NG0953) y `apps/web/e2e/cuenta.spec.ts` (móvil; `/auth/v1/otp` y `/auth/v1/verify` interceptados; sin
correo real).
