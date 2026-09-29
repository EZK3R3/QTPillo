# Cuenta ciudadana (`/ingresar`, `/crear-cuenta`, `/mi-cuenta` y panel de la portada, DA-18, DA-76)

La cuenta es **opcional**: `/reportar` sigue creando la sesión anónima sin preguntar. Quien quiera ver sus reportes desde
otro dispositivo crea una cuenta con **correo y contraseña**; con una sesión anónima, la misma sesión pasa a ser la
cuenta y **conserva el `uid`** (y con él los reportes). Se ofrece en la portada, en la cabecera (`qx-boton-cuenta` de
`compartido/ui`), en «Mis reportes», en el detalle de un reporte y en el recibo de `/reportar`.

Ninguna ruta lleva guard ni `proveedoresCaptura()`, y abrirlas **nunca crea una sesión ni llama a Auth** (solo leen
`SesionService.listo()`). No muestran score, señales, pesos, umbrales ni payload de custodia. La contraseña vive solo
en memoria del componente hasta usarla (nada en `localStorage`, IndexedDB, la URL ni `registro-almacenamiento.json`).
Los mensajes no revelan si un correo tiene cuenta y cada error lleva su código `ACC-*` o `CAP-*` del mapa de DA-76
(`credenciales/credenciales.logica.ts`). `cuenta/` solo existe en las superficies `portal` y `todo`
(`scripts/verificar-chunks.mjs`).

## Rutas (`cuenta.routes.ts`)

| export | ruta que monta `app.routes.ts` | título | componente |
|---|---|---|---|
| `CUENTA_ROUTES` | `/mi-cuenta` | «Mi cuenta — QTPillo» | `MiCuentaComponent` |
| `INGRESAR_ROUTES` | `/ingresar?volver=` | «Iniciar sesión — QTPillo» | `IngresarComponent` |
| `CREAR_CUENTA_ROUTES` | `/crear-cuenta?volver=` | «Crear cuenta — QTPillo» | `CrearCuentaComponent` |

Cada lista tiene una sola ruta hija `''` con `loadComponent` (lazy). `volver` llega como input
(`withComponentInputBinding`) y se valida al terminar con `destinoTrasAcceso(rol, superficie, volver)`: nunca un origen
ajeno, una página de credenciales ni una ruta del personal; por defecto `/mis-reportes`.

## Archivos

| archivo | contrato |
|---|---|
| `cuenta.logica.ts` (+spec ≥ 95 %) | `estadoCuenta(usuario, rol)` → `sin_sesion \| anonima \| pendiente_confirmacion \| con_correo \| personal`; `DESCRIPCION_CUENTA`; `modoCrearCuenta(estado)` → `alta \| conversion \| ya_tiene`; `aceptacionActual()` = `{ terminos_version: VERSION_TERMINOS, politica_version: VERSION_POLITICA_PRIVACIDAD }`; `validarCorreo` (ACC-DATOS, `MENSAJE_CORREO_INVALIDO`); `textoCuentaLista(modo, reportes)`; `textoEsperaReenvio(segundos)`; `textoInvitacion(reportes)` y `TEXTO_INVITACION_CUENTA`; `TEXTO_ENLACE_O_CODIGO`; `MENSAJE_CORREO_CONFIRMADO`; `transicionCuenta(anterior, actual)` sobre `InstanteSesion { conCuenta, uid }` → `correo_confirmado` (la misma sesión deja de ser anónima), `entro_con_cuenta` (cuenta con otro `uid` o desde sin sesión) o `null`. Tipos `CodigoErrorCuenta` (= `CodigoErrorCredenciales`: `ACC-*` y `CAP-*`) y `ErrorCuentaHumano`. Reexporta de `credenciales/credenciales.logica.ts` `normalizarCodigo`, `enmascararCorreo`, `CodigoNormalizado`, `MENSAJE_CODIGO_INVALIDO`, `MENSAJE_CODIGO_FORMATO` y `MENSAJE_ENLACE_INVALIDO` (una sola fuente) |
| `reloj-reenvio.ts` (+spec) | `crearRelojReenvio(ahora?)` en el constructor: `segundos` (signal, 60 → 0 con `segundosParaReenviar`), `marcarEnvio(enviadoEn?)`, `liberar()`; late cada segundo solo mientras hay espera y para al destruir la pantalla. Reloj inyectable `RELOJ_REENVIO` (por defecto `Date.now`) |
| `transicion-cuenta.ts` (+spec) | `instanteSesion(sesion)` y `alTransitarCuenta(sesion, reaccion)`: un `effect` creado en el constructor que llama a `reaccion(transicion)` en cada `transicionCuenta` distinta de `null`, fuera del seguimiento de señales; la primera lectura solo fija el punto de partida |
| `form-codigo.component.ts` (`qx-form-codigo`, +spec) | `correo` (requerido), `tipo: 'email' \| 'email_change' \| 'recovery'`, `bloqueado`, `enfocarAlAparecer` (por defecto `true`; `false` cuando la página enfoca el encabezado de su paso); `verificado` al comprobar el código, solo si el formulario sigue montado. Valida el formato sin llamar a Auth (`ACC-CODIGO-FORMATO`, con `aria-invalid` y foco al campo), pide el token `verificar` al `PUERTO_CAPTCHA` si está activo, llama a `SesionService.verificarCodigo(correo, codigo, tipo, token)` y traduce el error con `traducirErrorVerificacion(e, 'codigo')` (vencido, usado, inválido o inexistente → el mismo `ACC-CODIGO`; límite `ACC-LIMITE`; red `ACC-RED`) |
| `ingresar.component.ts` (`qx-ingresar`, +spec) | `/ingresar`. Pasos (`data-paso`): `formulario` → (`confirmar`) → `hecho`. Correo (`autocomplete="username"`) y `qx-campo-contrasena` `ingresar` modo `actual` → token `contrasena` → `entrarConContrasena`. Errores con `traducirErrorEntrada`: contraseña errónea, correo inexistente, cuenta sin contraseña o bloqueada → el mismo `ACC-CREDENCIALES` (foco a la contraseña); vacío o mal formado → `ACC-DATOS` en su campo. `ACC-CONFIRMAR` → `reenviarCorreo('signup', correo, redireccionCorreo(origin), token otp)` (respuesta neutra del alta) y `qx-form-codigo` `email` en la misma pantalla con «Reenviar código» a los 60 s y «Volver a iniciar sesión»; al verificar (o si llega la sesión desde otra pestaña, `alTransitarCuenta`) sigue al destino una sola vez. Con sesión: `destinoTrasAcceso` → `navegar` (sale sola), `puente` (`qx-tarjeta-puente`: «Ir al backoffice» y «Seguir en el portal»; nunca sale sola, AC-03) o `sin_acceso`. `sesion.contrasenaDebil()` → paso `hecho` con `aviso-contrasena-debil` (enlace a `/mi-cuenta`) y «Continuar». Sesión anónima con reportes (`ReportesService.contar()`) o envíos en la cola (`ALMACEN_COLA` del `uid`) → `qx-aviso-reemplazo-sesion` con casilla obligatoria («Iniciar sesión» bloqueado hasta marcarla) y la alternativa «Crear cuenta con estos reportes»; con otra cuenta abierta, `aviso-ya-dentro` informativo, sin casilla. Enlaces: `lnk-recuperar` «¿Olvidaste tu contraseña?» (`/recuperar-contrasena`), `lnk-crear-cuenta` (`/crear-cuenta?volver=`) y `lnk-entrar-personal` «¿Eres del equipo de validación? Entra directo al backoffice» (`${PUBLIC_BACKOFFICE_URL}/entrar` con backoffice en otro dominio, si no `/entrar`, vía `URL_BACKOFFICE`) |
| `crear-cuenta.component.ts` (`qx-crear-cuenta`, +spec) | `/crear-cuenta`. Modo (`data-modo`) según la sesión al abrir (`modoCrearCuenta`; mientras se está en los datos sigue a la sesión) y pasos (`data-paso`) `datos` → `codigo` → (`comprobar`) → `contrasena` → `listo`, cada uno con `<h2 tabindex="-1">` que toma el foco al llegar. **Datos**: correo, `qx-campo-contrasena` `crear-cuenta` modo `nueva` y `chk-autorizacion` (Ley 1581, con los Términos y la Política en pestaña nueva, `aria-describedby` al detalle). Se valida todo antes de Auth: `validarCorreo`, `validarContrasenaNueva` con la lista de comunes (`CARGADOR_CONTRASENAS_COMUNES`) y `ACC-AUTORIZACION`; cada error en su campo (`aria-invalid`, `aria-describedby`) y foco al primero. **Alta** (sin sesión): `registrarse(correo, contraseña, redireccionCorreo(origin), aceptacionActual(), token otp)`. Confirmada el alta (código, enlace en otra pestaña o confirmación apagada, cuando Auth devuelve la sesión), asegura la contraseña del paso 1, aún en memoria, con `comprobarContrasenaPropia` (Auth conserva la contraseña de quien registró primero un correo sin confirmar, y la sesión que abre el código la cambia sin la actual: responde 200 si la del paso 1 reemplaza a otra o `same_password` si ya era esa): mientras tanto el código, «Reenviar» y «Cambiar correo» quedan bloqueados y `estado-comprobar-cuenta` lo anuncia («Guardando la contraseña de tu cuenta…»); `propia` → `listo`; `ajena` (defensa: no llega tras `/verify`) → `protegerCuenta` de credenciales (cierra la sesión local, borra la contraseña de la memoria y abre `/recuperar-contrasena` con `{ motivo: 'proteger', correo }` en el estado de navegación, nunca en la URL); un error (red, límite, sesión) → paso `comprobar` («Falta guardar la contraseña de tu cuenta») con `error-comprobar-cuenta`, «Reintentar» (`btn-reintentar-comprobacion`, con la misma contraseña, sin volver a verificar) y «Crear una contraseña nueva» (`btn-crear-contrasena-nueva`, el mismo camino que `ajena`). Salir de la página en `comprobar` cierra la sesión de este dispositivo (`cerrarSesion('local')`, sin esperar ni bloquear la navegación); salir con la comprobación en curso la deja terminar: asegurada, no cierra nada; fallida o `ajena`, cierra la sesión local; nunca navega. **Conversión** (sesión anónima): `convertirAnonima(correo, redirigirA, aceptacion)` sin contraseña; la del paso 1 queda en memoria. Toda respuesta pasa por `resultadoEnvioNeutro(e, 'alta' \| 'conversion')`: éxito, cuenta existente (usuario ficticio o `email_exists`), 429, 5xx o destinatario no autorizado → el mismo paso `codigo` y el mismo `aviso-envio-neutro`; red, CAPTCHA, configuración o contraseña rechazada por su forma se dicen. **Código**: correo visible, `qx-form-codigo` `email` o `email_change`, `btn-reenviar-codigo` (60 s; alta: `reenviarCorreo('signup', …)` con token `otp`; conversión: vuelve a pedir el cambio con `convertirAnonima(correo, origen, versiones)`, porque Auth reenvía el `email_change` buscando la cuenta por su correo actual y la sesión anónima no tiene; el mismo aviso aunque Auth responda 429 o 5xx), `btn-cambiar-correo` (vuelve a los datos sin llamar a Auth) y, en la conversión, `btn-ya-confirme` (`releerSesion`; sin confirmar, `aviso-sin-confirmar`). La confirmación llega por el formulario o por `alTransitarCuenta` (`entro_con_cuenta` en el alta, solo si la cuenta que entra es la del correo enviado; `correo_confirmado` en la conversión) y se atiende una sola vez: alta → contraseña asegurada → `listo`; conversión (la cuenta anónima no tenía contraseña: nada que asegurar antes de fijarla) → `fijarContrasena(contraseña del paso 1)` → `listo`, o `contrasena` si ya no está en memoria (recarga) o si guardarla falló (queda escrita; reintentar no vuelve a verificar). Al abrir con el correo por confirmar (`pendiente_confirmacion`) reanuda en `codigo` con `new_email` y la espera de `email_change_sent_at`. **Contraseña**: correo de solo lectura (`autocomplete="username"`) y `qx-campo-contrasena` `fijar-cuenta` → `fijarContrasena(nueva)`. **Listo**: `aviso-cuenta-lista` (`textoCuentaLista`: «Tus N reportes quedaron guardados con tu cuenta» en la conversión, con `ReportesService.contar()`) y «Continuar» al destino (o `qx-tarjeta-puente`). **Ya tiene**: `aviso-ya-tiene-cuenta` con enlaces a Mis reportes y Mi cuenta |
| `invitacion-cuenta.component.ts` (`qx-invitacion-cuenta`, +spec) | Solo con una sesión anónima (sin sesión o con cuenta no pinta nada). Entradas: `volver` (`string \| null`), `reportes` (cifra que ya conoce la pantalla; `null` = sin cifra) y `nivelTitulo` (`2 \| 3`). Título `textoInvitacion(reportes)` («Crea tu cuenta para conservar tus N reportes»), `TEXTO_INVITACION_CUENTA` y dos enlaces: «Crear cuenta» (`/crear-cuenta?volver=`) y «Ya tengo cuenta» (`/ingresar?volver=`). No llama a Auth ni a la base. Íconos `qxCrearCuenta` y `qxIniciarSesion` de `compartido/ui/iconos-credenciales.ts` |
| `cambiar-contrasena.component.ts` (`qx-cambiar-contrasena`, +spec) | Contraseña actual (`qx-campo-contrasena` `actual`) y nueva (`nueva`, con comprobaciones) y un usuario oculto (`autocomplete="username"`) para el gestor de contraseñas. Sin la actual → `ACC-DATOS` con `MENSAJE_FALTA_ACTUAL`; la nueva se valida con `validarContrasenaNueva` y no puede ser igual a la actual (`ACC-CONTRASENA-IGUAL`); después `fijarContrasena(nueva, actual)` (manda `current_password` y cierra las demás sesiones) → `aviso-contrasena-cambiada` «Cambiamos tu contraseña. Cerramos tu sesión en los demás dispositivos.» y campos vacíos. Errores de Auth con `traducirErrorContrasena`: `ACC-CONTRASENA-ACTUAL` en el campo de la actual, los de la contraseña nueva en el suyo, el resto (`ACC-RED`, `ACC-SESION`, `ACC-REAUTENTICAR`…) en `error-cambiar-contrasena`. Siempre enlaza a «¿Olvidaste tu contraseña?» (`lnk-recuperar-cambiar`), que sirve también a una cuenta que aún no tiene contraseña. Salida `cambio` |
| `mi-cuenta.component.ts` (`qx-mi-cuenta`, +spec) | Estados de `estadoCuenta`, sin formularios de código ni de acceso. `sin_sesion`: `lnk-ingresar-mi-cuenta` y `lnk-crear-cuenta-mi-cuenta` (con `volver=/mi-cuenta`) y «Puedes reportar sin cuenta». `anonima`: `qx-invitacion-cuenta`. `pendiente_confirmacion`: correo enmascarado y `lnk-continuar-alta-mi-cuenta` → `/crear-cuenta` (reanuda en el código). `con_correo` / `personal`: correo enmascarado, `aviso-contrasena-debil-cuenta` si Auth la marcó débil, `qx-cambiar-contrasena`, «Cerrar sesión» (`SalidaSesionService.cerrarSesion('local')`), «Cerrar sesión en todos los dispositivos» (`qx-dialogo-confirmacion` con `abrirConfirmacion`; solo al confirmar, `cerrarSesion('global')`) y cómo eliminar la cuenta (escribir desde su correo por Atención a la ciudadanía; la huella y la cadena de custodia se conservan sin el correo); el personal ve además `qx-boton-backoffice`. Si la cola tiene el cerrojo, `MENSAJE_SALIDA_OCUPADA`. Si el cierre falla, `aviso-salida-cuenta` dice lo que quedó cerrado (`avisoSalidaFallida(alcance, sigueAbierta)`; auth-js borra la sesión de este dispositivo aunque Auth falle): con la sesión aún abierta, `MENSAJE_SALIDA_FALLIDA` («No pudimos cerrar la sesión. Inténtalo de nuevo.»); sin ella, «en todos» dice `MENSAJE_SALIDA_GLOBAL_PARCIAL` («Cerramos tu sesión en este dispositivo, pero no pudimos cerrarla en los demás. Vuelve a entrar e inténtalo de nuevo, o cambia tu contraseña para cerrarlas todas.») y «Cerrar sesión» no avisa nada, porque se cerró lo pedido. Una conversión confirmada en otra pestaña (`correo_confirmado`) muestra `aviso-correo-confirmado` |
| `panel-acceso.component.ts` (`qx-panel-acceso`, +spec) | Panel de la portada, diferido con `@defer (on idle)`, sin formularios ni llamadas a Auth. `sin_sesion`: `lnk-ingresar-portada` «Iniciar sesión» y `lnk-crear-cuenta-portada` «Crear cuenta» y la nota «Puedes reportar sin cuenta; tus reportes quedan en este teléfono.». `anonima`: conteo de `v_mis_reportes` (`ReportesService.contar()`, `head`) y `qx-invitacion-cuenta` con esa cifra (`h3`, `volver=/mis-reportes`). `pendiente_confirmacion`: `lnk-continuar-cuenta-portada` → `/crear-cuenta`. `con_correo`: `saludo-portada` con el correo enmascarado y `resumen-portada` (total y en revisión, de `ReportesService.estados()`), `lnk-historial-portada`, `lnk-cuenta-portada`. `personal`: además `qx-boton-backoffice`. `correo_confirmado` desde otra pestaña → `aviso-correo-confirmado`. Íconos `qxPersona`, `qxIniciarSesion`, `qxCrearCuenta`, `qxTelefono` y `qxCorreo` de `compartido/ui/iconos-credenciales.ts`; `lucideListChecks` y `lucideShieldCheck`, que ya pinta el shell, de `@ng-icons/lucide` (web.md §2) |

## El padre reacciona a la sesión

`SesionService.verificarCodigo` fija el usuario nuevo y después relee el rol por red: en esa ventana una plantilla que
dependa de la sesión retiraría el formulario de código, y un output emitido después cae en un componente destruido
(Angular solo avisa NG0953). Por eso:

- `qx-form-codigo` emite `verificado` solo si sigue montado.
- `/ingresar` y `/crear-cuenta` pintan sus pasos con señales propias (el formulario sigue montado) y además escuchan
  `alTransitarCuenta`, que también cubre la confirmación por enlace en otra pestaña; una bandera hace que la
  continuación ocurra una sola vez, llegue por donde llegue. `/ingresar` relee el rol (`refrescarRol`) si todavía no
  llegó antes de decidir el destino.
- `/mi-cuenta`, la portada, `/mis-reportes` y `/mis-reportes/:id` solo muestran `aviso-correo-confirmado` ante
  `correo_confirmado`; abrir con la cuenta ya creada o pasar de `con_correo` a `personal` (llega el rol) no es una
  transición.

## CAPTCHA (DA-19)

Token `contrasena` antes de `entrarConContrasena`; `otp` antes de `registrarse` y de `reenviarCorreo` (alta); `verificar`
antes de `verificarCodigo` (en `qx-form-codigo`). `convertirAnonima` (también al reenviar en la conversión),
`comprobarContrasenaPropia`, `fijarContrasena` y `releerSesion` no llevan token: la sesión ya existe. Sin clave no hay
script ni widget (`compartido/captcha/README.md`).

## `data-testid`

- `/ingresar`: `pantalla-ingresar` (`data-paso`: `formulario`, `confirmar`, `hecho`), `aviso-sin-configurar`,
  `aviso-ya-dentro`, `lnk-seguir-cuenta`, `aviso-reemplazo-sesion` y `chk-reemplazar-sesion` (de credenciales),
  `lnk-crear-cuenta-conversion`, `form-ingresar`, `input-correo-ingresar`, `error-correo-ingresar`,
  `input-contrasena-ingresar`, `btn-mostrar-contrasena-ingresar`, `aviso-bloq-mayus-ingresar`,
  `error-contrasena-ingresar`, `captcha`, `error-ingresar`, `btn-ingresar`, `lnk-recuperar`, `lnk-crear-cuenta`,
  `lnk-entrar-personal`; paso `confirmar`: `error-ingresar` (ACC-CONFIRMAR), `correo-confirmar-ingresar`,
  `form-codigo-cuenta` (`data-tipo="email"`), `input-codigo-cuenta`, `btn-verificar-codigo`, `error-codigo-cuenta`,
  `btn-reenviar-confirmacion`, `espera-reenvio-ingresar`, `error-reenvio-ingresar`, `btn-volver-ingresar`; paso
  `hecho`: `aviso-contrasena-debil`, `tarjeta-puente`, `btn-ir-backoffice`, `btn-seguir-portal`, `aviso-sin-acceso`,
  `btn-continuar-ingresar`.
- `/crear-cuenta`: `pantalla-crear-cuenta` (`data-modo`: `alta`, `conversion`, `ya_tiene`; `data-paso`: `datos`,
  `codigo`, `comprobar`, `contrasena`, `listo`), `aviso-ya-tiene-cuenta`, `lnk-mis-reportes-crear-cuenta`,
  `lnk-mi-cuenta-crear-cuenta`, `aviso-sin-configurar`, `form-crear-cuenta`, `input-correo-crear-cuenta`,
  `error-correo-crear-cuenta`, `input-contrasena-crear-cuenta` (y los demás de `qx-campo-contrasena` con el id
  `crear-cuenta`), `chk-autorizacion`, `error-autorizacion`, `captcha`, `error-crear-cuenta`, `btn-crear-cuenta`,
  `lnk-ingresar-crear-cuenta`; `codigo`: `correo-enviado-cuenta`, `aviso-envio-neutro`, `form-codigo-cuenta`
  (`data-tipo`), `input-codigo-cuenta`, `btn-verificar-codigo`, `error-codigo-cuenta`, `btn-reenviar-codigo`,
  `btn-cambiar-correo`, `btn-ya-confirme`, `espera-reenvio-cuenta`, `estado-comprobar-cuenta`, `aviso-sin-confirmar`,
  `error-reenvio-cuenta`, `lnk-ingresar-codigo`; `comprobar`: `error-comprobar-cuenta`, `btn-reintentar-comprobacion`,
  `btn-crear-contrasena-nueva`; `contrasena`: `form-contrasena-cuenta`, `input-correo-contrasena-cuenta`,
  `input-contrasena-fijar-cuenta` (y los de `fijar-cuenta`), `error-contrasena-cuenta`, `btn-guardar-contrasena`;
  `listo`: `aviso-cuenta-lista`, `btn-continuar-cuenta`, `tarjeta-puente`.
- `/mi-cuenta`: `pantalla-mi-cuenta`, `estado-cuenta` (`data-estado`), `aviso-sin-configurar`,
  `aviso-correo-confirmado`, `lnk-ingresar-mi-cuenta`, `lnk-crear-cuenta-mi-cuenta`, `correo-pendiente-cuenta`,
  `lnk-continuar-alta-mi-cuenta`, `correo-cuenta`, `btn-ir-backoffice`, `aviso-contrasena-debil-cuenta`,
  `btn-cerrar-sesion-cuenta`, `btn-cerrar-sesion-todos`, `dialogo-confirmacion`, `dialogo-cancelar`,
  `dialogo-confirmar` (del diálogo), `eliminar-cuenta`, `aviso-salida-cuenta`, `lnk-mis-reportes-cuenta`,
  `lnk-inicio-cuenta`.
- `qx-cambiar-contrasena`: `cambiar-contrasena`, `form-cambiar-contrasena`, `input-contrasena-actual`,
  `input-contrasena-nueva` (y los demás de `qx-campo-contrasena` con los ids `actual` y `nueva`),
  `error-cambiar-contrasena`, `btn-cambiar-contrasena`, `aviso-contrasena-cambiada`, `lnk-recuperar-cambiar`.
- `qx-invitacion-cuenta`: `invitacion-cuenta`, `lnk-crear-cuenta-invitacion`, `lnk-ingresar-invitacion`.
- `qx-panel-acceso`: `panel-acceso` (`data-estado`: `cargando`, `sin_sesion`, `anonima`, `pendiente_confirmacion`,
  `con_correo`, `personal`), `lnk-ingresar-portada`, `lnk-crear-cuenta-portada`, `resumen-portada` (`data-total`,
  `data-en-revision`), `invitacion-cuenta`, `lnk-continuar-cuenta-portada`, `saludo-portada`, `aviso-correo-confirmado`,
  `lnk-historial-portada`, `lnk-cuenta-portada`, `btn-ir-backoffice`.

## Pruebas

`cuenta.logica.spec.ts` (estados, modos, aceptación, textos con singular y plural, reexportes, transiciones),
`reloj-reenvio.spec.ts` (60 s, reinicio, envío anterior, parada al destruir), `transicion-cuenta.spec.ts`,
`form-codigo.component.spec.ts` (formato sin Auth con `aria-invalid`, tipo, bloqueo, foco opcional, CAPTCHA
`verificar`, `ACC-CODIGO`/`ACC-LIMITE`/`ACC-RED`, sin emitir si el padre lo retira), `invitacion-cuenta.component.spec.ts`
(también el trazado local de cada ícono), `cambiar-contrasena.component.spec.ts` (E9.1, E9.2, validación antes de Auth),
`ingresar.component.spec.ts` (E2.1–E2.5, E3.1–E3.4, E4.1–E4.2, CAPTCHA `contrasena`), `crear-cuenta.component.spec.ts`
(E5.1–E5.3, E6.1–E6.4, AC-11, AC-12 con el mismo paso y texto, reenvío a los 60 s, foco al encabezado de cada paso;
contraseña del alta asegurada tras el código: propia, ajena (defensa) con sesión local cerrada y navegación con el correo
en el estado, bloqueo mientras se guarda, error con «Reintentar» y «Crear una contraseña nueva», otra cuenta que entra en
otra pestaña y conversión sin asegurar; salir en `comprobar` cierra la sesión local y salir con la comprobación en curso
cierra solo si no queda asegurada, sin navegar; reenvío de la conversión con `convertirAnonima`),
`mi-cuenta.component.spec.ts` (AC-09, AC-10 y el aviso de un cierre fallido según lo que quedó abierto) y
`panel-acceso.component.spec.ts` (AC-10 E10.1–E10.2, S1–S4, íconos locales y del shell); e2e
`apps/web/e2e/credenciales.spec.ts` (Auth simulado) y `apps/web/e2e/cuenta.spec.ts`.
