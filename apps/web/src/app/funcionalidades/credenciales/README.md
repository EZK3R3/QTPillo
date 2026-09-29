# Credenciales (DA-76)

Base compartida del acceso con correo y contraseña: la lógica pura, la lista de contraseñas comunes y tres componentes
que usan las páginas de credenciales (recuperar, restablecer y confirmar) y las de la cuenta ciudadana (`/ingresar`,
`/crear-cuenta`, `/mi-cuenta`). La carpeta existe en las **tres superficies** (DA-54), así que no importa `cuenta/`,
`seguimiento/`, `inicio/`, `legal/`, `privacidad/` ni `acceso/` (salvo `acceso/acceso.logica.ts`, excepción nominal
del portal en `scripts/verificar-chunks.mjs`). `qx-aviso-reemplazo-sesion` importa `captura/servicios/almacen-cola.ts`,
que es excepción nominal del backoffice en ese mismo script; en el portal y en `todo`, la captura es código propio.

| archivo | contrato |
|---|---|
| `credenciales.logica.ts` (+ spec, ≥ 95 %) | Lógica pura (sin Angular ni `window`): política de contraseña, enlace de los correos, `RedirectTo`, destinos tras entrar, aviso de reemplazo y mapa de errores `ACC-*`/`CAP-*`. Única carga diferida: `cargarContrasenasComunes()` |
| `contrasenas-comunes.ts` | `CONTRASENAS_COMUNES`: lista propia de 186 entradas ya normalizadas (máximo 200): contraseñas completas de 8 o más caracteres y palabras de 4 o más letras que también se bloquean con dígitos o símbolos alrededor. Solo se carga con `import()` |
| `campo-contrasena.component.ts` (+ spec) | `qx-campo-contrasena` |
| `aviso-reemplazo-sesion.component.ts` (+ spec) | `qx-aviso-reemplazo-sesion` |
| `tarjeta-puente.component.ts` (+ spec) | `qx-tarjeta-puente` |
| `form-contrasena-nueva.component.ts` (+ spec) | `qx-form-contrasena-nueva`: paso «Crea tu contraseña» de las páginas que llegan por un enlace |
| `destino-credenciales.component.ts` (+ spec) | `qx-destino-credenciales`: cierre de una página con sesión de cuenta (`destinoTrasAcceso`) |
| `paginas-credenciales.ts` (+ spec) | Apoyo de las páginas (y de `/crear-cuenta`) que toca el navegador, el router o Angular: `consumirEnlaceCorreo`, `CONTAR_REPORTES_PROPIOS`, `ESTADO_NAVEGACION`, `protegerCuenta`, `crearCierreCuentaAbierta`, `avisoOtraCuentaAbierta`, `enfocarTituloDelPaso` |
| `recuperar-contrasena.component.ts`, `restablecer-contrasena.component.ts`, `confirmar-correo.component.ts` (+ specs) | Las tres páginas (sección «Páginas») |
| `credenciales.routes.ts` (+ spec) | `CREDENCIALES_ROUTES`: las tres páginas, lazy, para `app.routes.ts` |

## `credenciales.logica.ts`

Constantes: `LONGITUD_MINIMA_CONTRASENA = 8` (puntos de código), `BYTES_MAXIMOS_CONTRASENA = 72` (UTF-8, límite de
bcrypt en Auth), `ESPERA_REENVIO_S = 60`, `DESTINO_CUENTA = '/mis-reportes'`, `DESTINO_PERSONAL = '/backoffice'`,
`RUTA_RECUPERAR_CONTRASENA = '/recuperar-contrasena'`, `RUTAS_DE_CREDENCIALES` (`/ingresar`, `/crear-cuenta`,
`/recuperar-contrasena`, `/restablecer-contrasena`, `/confirmar-correo`, `/entrar`) y `PATRON_TOKEN_HASH`
(`^[A-Za-z0-9_-]{16,256}$`).

| función | contrato |
|---|---|
| `bytesUtf8(texto)` · `contarCaracteres(texto)` | Bytes UTF-8 (igual que `TextEncoder`) y puntos de código Unicode |
| `normalizarParaComparar(texto)` | NFKD, sin diacríticos, minúsculas, sin espacios ni caracteres de formato |
| `esContrasenaComun(contrasena, comunes)` | En la lista, secuencia de 4 o más (`12345678`, `abcd`), repetición de un bloque de 1 a 4 (`holahola`) o su palabra base con dígitos o símbolos alrededor (`Password1!`, `qtpillo2026`); solo espacios también |
| `esContrasenaDelCorreo(contrasena, correo)` | El correo, su parte local o esa parte con dígitos o símbolos alrededor |
| `comprobacionesContrasena(contrasena, correo, comunes)` | `ComprobacionContrasena[]` en orden `longitud`, `maximo`, `comun`, `correo`, cada una `cumple`, `no_cumple` o `pendiente` (vacía; sin correo; `comun` sin la lista), con `TEXTOS_COMPROBACION` y `ETIQUETAS_ESTADO_COMPROBACION` |
| `validarContrasenaNueva(contrasena, correo, comunes)` | `{ valida: true }` o `{ valida: false, error }`: vacía → `ACC-DATOS`; < 8 caracteres → `ACC-CONTRASENA-CORTA`; > 72 bytes → `-LARGA`; correo → `-COMUN` con `MENSAJE_CONTRASENA_CORREO`; común → `-COMUN`. `comunes` null = solo las reglas |
| `crearCargadorComunes(importar)` · `cargarContrasenasComunes()` | Cargador memorizado de la lista (`Promise<ReadonlySet<string> \| null>`); si la importación falla resuelve `null` y la llamada siguiente reintenta |
| `leerEnlaceCorreo(hash, permitidos)` | Fragmento `#token_hash=…&type=…` → `{ valido: true, tokenHash, tipo }` o `ACC-ENLACE` (sin token, sin tipo, tipo no permitido, token con otra forma o parámetros repetidos), sin llamar a Auth |
| `redireccionCorreo(origen)` | `RedirectTo` de los correos: el origen desnudo `https://…` o `http://localhost`/`127.0.0.1`; ruta, consulta, fragmento, credenciales, otro esquema u origen opaco → `null` (la página muestra `ACC-CONFIG`) |
| `esRutaDeCredenciales(ruta)` | Primer segmento decodificado, sin matriz ni mayúsculas, en `RUTAS_DE_CREDENCIALES` |
| `destinoCuenta(volver)` | `destinoSeguro(volver, '/mis-reportes')` que no sea una página de credenciales ni una ruta del personal (`/backoffice`, `/autorizar-mcp`, `/confirmar-decision`) |
| `destinoTrasAcceso(rol, superficie, volver?)` | `navegar` (`destino`) · `puente` (`destino` de «Seguir en el portal») · `sin_acceso`. Portal y `todo`: personal → `puente`, resto → `navegar` a `destinoCuenta`. Backoffice: personal o rol nulo → `navegar` a `volver` seguro o `/backoffice` (`rolGuard` relee el rol); ciudadano → `sin_acceso` |
| `textoReemplazo(pendientes, reportes)` | Texto del aviso de AC-04 con los conteos; `null` con 0 y 0; sin cifras si un conteo es desconocido |
| `segundosParaReenviar(enviadoEn, ahora, esperaS?)` | Segundos para poder reenviar (0 a 60) |
| `normalizarCodigo(texto)` · `enmascararCorreo(correo)` | Código `^[0-9]{6}$` (tolera espacios y guiones; si no, `ACC-CODIGO-FORMATO`) y `p***a@example.com` |
| `mismoCorreo(a, b)` | El mismo correo sin espacios alrededor ni mayúsculas (como lo guarda Auth); vacíos → false |
| `avisoOtraCuenta(usuario)` | Con una cuenta con correo abierta (`is_anonymous === false`, como `SesionService.esAnonimo`): «Tienes abierta la cuenta p***a@…; al continuar, se cerrará en este dispositivo.»; sin sesión, anónima o sin correo → `null`. Tipo `UsuarioAbierto` |
| `resultadoComprobacionContrasena(error)` | Respuesta de `updateUser({ password: P, current_password: P })` con que se asegura la contraseña tras confirmar un alta: sin error (P quedó fijada) o `same_password` (ya era P) → `propia`; `current_password_invalid` o `current_password_mismatch` → `ajena` (no llega tras `/verify`, que no exige la actual: queda como defensa); cualquier otro error → `null` (`SesionService.comprobarContrasenaPropia` lo propaga) |
| `estadoProtegerCuenta(correo)` · `leerEstadoRecuperar(estado)` | Estado de navegación `EstadoRecuperar` `{ motivo: 'proteger', correo }` con que `/crear-cuenta` y `/confirmar-correo` abren `/recuperar-contrasena`; la lectura solo acepta ese motivo con un correo bien formado (si no, `null`). Aviso `MENSAJE_PROTEGER_CUENTA`: «Tu correo quedó confirmado. Por seguridad, crea tu contraseña de nuevo con el código que te enviaremos.», informativo y neutro |
| `resultadoEnvioNeutro(error, flujo)` | Alta, conversión, reenvío y recuperación (`flujo`: `alta`, `conversion`, `recuperacion`): éxito, usuario ficticio, `email_exists`, 429, 5xx, `email_address_not_authorized` y cualquier otra respuesta de Auth → `{ tipo: 'enviado', mensaje }` con `MENSAJE_ENVIO_NEUTRO_ALTA`, `_CONVERSION` o `_RECUPERACION`; red (sin respuesta), CAPTCHA, datos mal formados, contraseña rechazada por su forma, configuración y sesión perdida → `{ tipo: 'error', codigo, mensaje }` |
| `traducirErrorEntrada(error)` | `signInWithPassword`: credenciales, inexistente, sin contraseña o bloqueada → el mismo `ACC-CREDENCIALES`; `email_not_confirmed` → `ACC-CONFIRMAR`; 429 → `ACC-LIMITE` |
| `traducirErrorVerificacion(error, origen?)` | `verifyOtp`: vencido, usado, inválido o inexistente → el mismo `ACC-CODIGO` (texto del código o, con `origen = 'enlace'`, del enlace) |
| `traducirErrorContrasena(error)` | `updateUser` con contraseña: `weak_password` (`length` → CORTA, `pwned` → COMUN, otra → DEBIL), > 72 bytes → LARGA, `same_password` → IGUAL, `current_password_invalid` (errónea) y `current_password_required` (ausente), ambos 400, → ACTUAL (`current_password_mismatch` también, por compatibilidad; la sesión de recuperación está exenta de la actual), `reauthentication_needed` → `ACC-REAUTENTICAR`, sin sesión → `ACC-SESION` |
| `errorCredenciales(codigo)` | `{ codigo, mensaje }` con el mensaje de `MENSAJES_ERROR` |
| `esErrorDeContrasenaNueva(error)` | true si el error habla de la contraseña nueva escrita (`ACC-DATOS`, `-CORTA`, `-LARGA`, `-COMUN`, `-DEBIL`, `-IGUAL`): la página lo pinta en su `qx-campo-contrasena`; sesión, red, límite, CAPTCHA, reautenticación, contraseña actual y desconocido van al mensaje general |

Todos los traductores dejan pasar un error ya traducido (`{ codigo: 'ACC-…', mensaje }`) y los del CAPTCHA
(`CAP-CARGA`, `CAP-FALLO`, `CAP-RECHAZADO`); red → `ACC-RED`, configuración → `ACC-CONFIG`, lo demás → `ACC-DESC`.
Ningún mensaje repite el texto de Auth. Mensajes exportados: `MENSAJES_ERROR`, `MENSAJES_ENVIO_NEUTRO`,
`MENSAJE_CODIGO_INVALIDO`, `MENSAJE_CODIGO_FORMATO`, `MENSAJE_ENLACE_INVALIDO`, `MENSAJE_ENLACE_INCOMPLETO`,
`MENSAJE_CONTRASENA_VACIA`, `MENSAJE_CONTRASENA_CORREO`, `MENSAJE_PROTEGER_CUENTA`.

### Toma previa de la cuenta

Auth no cambia la contraseña ni los datos de un correo que ya estaba registrado sin confirmar: solo reenvía la
confirmación. Quien registró primero ese correo conserva su contraseña, así que confirmar un alta no prueba que la
contraseña vigente sea la de quien confirma. Toda sesión que abre Auth por un código o un enlace de correo (`/verify`)
cambia la contraseña sin la actual, así que tras confirmar la web asegura la contraseña de la cuenta:
`SesionService.comprobarContrasenaPropia(P)` responde `same_password` si ya era P (no cambia nada) o éxito si no lo era
(P reemplaza la del registro anterior: esa deja de servir y Auth cierra sus sesiones); las dos son `propia`. `ajena`
(`current_password_invalid`) no llega tras `/verify` y queda como defensa: cierra la sesión de este dispositivo y abre
`/recuperar-contrasena` con el correo en el estado de navegación (`protegerCuenta`).

- En `/crear-cuenta` la contraseña del paso 1 sigue en memoria: se asegura justo después del código.
- En `/confirmar-correo` (`email` en `portal` y `todo`) la contraseña va ANTES de confirmar y «Confirmar y guardar» hace
  las dos cosas en una sola acción: abandonar antes de pulsar no confirma nada, y un error de tecleo no cambia la
  contraseña sin que la persona lo vea (la escribe como la contraseña con la que entrará).
- Con el correo confirmado y la contraseña sin asegurar (red, límite), las dos páginas quedan en el paso `comprobar` con
  «Reintentar»; salir de ahí cierra la sesión de este dispositivo, y salir con la acción en curso la deja terminar y
  cierra la sesión si no queda asegurada (nunca navega).

Los avisos son neutros: nunca afirman quién registró el correo. La conversión de una sesión anónima no asegura nada (la
cuenta no tenía contraseña) y en `backoffice` el enlace `email` es el enlace mágico del personal, que no se registra solo.

## Componentes

| componente | entradas, salidas y métodos | `data-testid` |
|---|---|---|
| `qx-campo-contrasena` | `id` (obligatorio: sufijo de ids y testids; el `<input>` lleva `id="contrasena-<id>"` y el host no conserva `id`), `etiqueta` (obligatoria), `modo: 'actual' \| 'nueva'` (obligatorio), `correo` (`string \| null`), `error` (`{ codigo, mensaje } \| null`), `model valor`; método `enfocar()`. `autocomplete` `current-password`/`new-password`, `spellcheck="false"`, `autocapitalize="off"`, sin `maxlength`, pegar permitido. «Mostrar» con `aria-pressed`, `aria-controls` y nombre «Mostrar <etiqueta>»; se vuelve a ocultar al enviar el formulario. Bloq Mayús en una región `aria-live="polite"` que existe siempre (`id="bloq-mayus-<id>"`). Modo `nueva`: comprobaciones con «Cumple»/«No cumple» e ícono (`data-comprobacion`, `data-estado`) y carga de la lista con la primera escritura. `aria-describedby` = error, Bloq Mayús y comprobaciones; `aria-invalid` con `error`. La carga de la lista es el token `CARGADOR_CONTRASENAS_COMUNES` (por defecto `cargarContrasenasComunes`; una carga a la vez y reintento con la escritura siguiente si falla) | `input-contrasena-<id>`, `btn-mostrar-contrasena-<id>`, `aviso-bloq-mayus-<id>` (solo con Bloq Mayús activo), `comprobaciones-contrasena-<id>`, `error-contrasena-<id>` |
| `qx-aviso-reemplazo-sesion` | `reportes` (`number \| null`: reportes enviados de la sesión anónima, leídos por la página; `null` si no se pudieron leer), `model confirmado`. Solo con sesión anónima: cuenta los envíos de su `uid` en la cola (`ALMACEN_COLA` opcional; sin él, `crearAlmacenCola()`), pinta `textoReemplazo` en un `qx-aviso` `warning` con una casilla `aria-required`. Sin nada que perder no pinta nada y pone `confirmado` en `true`; si luego aparecen reportes, vuelve a `false`. Con otra cuenta o sin sesión no pinta nada ni toca `confirmado` | `aviso-reemplazo-sesion`, `chk-reemplazar-sesion` |
| `qx-tarjeta-puente` | salida `seguir`. «Tu cuenta tiene acceso al backoffice de validación» con `qx-boton-backoffice` (traspaso de DA-40 hacia `/backoffice`, solo si `NavegacionBackofficeService.puedeIr()`) y «Seguir en el portal» (emite `seguir`). Su `<h2 tabindex="-1">` toma el foco al aparecer | `tarjeta-puente`, `btn-seguir-portal`, `btn-ir-backoffice` |
| `qx-form-contrasena-nueva` | `correo` (`string \| null`: correo de la sesión, de solo lectura con `autocomplete="username"` para el gestor de contraseñas; sin él no se pinta), `textoBoton` (por defecto «Guardar contraseña»), salida `guardada`. Contraseña nueva con `qx-campo-contrasena` `id="enlace"`; al enviar, `validarContrasenaNueva` con la lista de `CARGADOR_CONTRASENAS_COMUNES` sin llamar a Auth y después `SesionService.fijarContrasena(nueva)` (sin la actual). Errores de la contraseña escrita (`esErrorDeContrasenaNueva`) en su campo con el foco; el resto en una región `aria-live` y, con `ACC-SESION`, un enlace a `/recuperar-contrasena`. Un solo envío a la vez; `guardada` solo si sigue montado | `form-contrasena-nueva`, `input-correo-cuenta`, `input-contrasena-enlace` (y los de `qx-campo-contrasena` con `enlace`), `error-guardar-contrasena`, `lnk-pedir-correo-nuevo`, `btn-guardar-contrasena` |
| `qx-destino-credenciales` | `destino` (obligatorio: `destinoTrasAcceso(sesion.rol(), superficie)`). `navegar` → enlace («Ir a Mis reportes», «Ir al backoffice» o «Continuar»), nunca una redirección sola; `puente` → `qx-tarjeta-puente` (su `seguir` navega al destino); `sin_acceso` → aviso de que la cuenta no tiene acceso al backoffice y, si `URL_PORTAL` no está vacío, «Iniciar sesión en el portal ciudadano» (`<portal>/ingresar`). Reacciona si el rol llega después (E3.4) | `lnk-continuar-credenciales`, `tarjeta-puente`…, `aviso-sin-acceso-credenciales`, `lnk-portal-credenciales` |

## `paginas-credenciales.ts`

- `consumirEnlaceCorreo(documento, permitidos)`: `leerEnlaceCorreo` sobre `location.hash` y, si había fragmento o consulta,
  `history.replaceState(history.state, '', pathname)`. Se llama en el constructor: el token queda en memoria y la URL limpia
  antes de la primera pintura (E17.3); nunca llama a Auth (E1.3).
- `CONTAR_REPORTES_PROPIOS`: reportes de la sesión (`v_mis_reportes`, `count: 'exact'`, `head: true`; `null` si falla). Las
  páginas lo piden solo con una sesión anónima abierta, para el aviso de reemplazo; `seguimiento/` no viaja en el backoffice.
- `enfocarTituloDelPaso(paso, titulo)`: `afterRenderEffect` que lleva el foco al `<h2 tabindex="-1">` del paso nuevo cada vez
  que cambia `paso` (el inicial no se enfoca).
- `ESTADO_NAVEGACION`: función que lee el `state` de la navegación en curso (`router.currentNavigation()`) y lo retira del
  historial (`Location.replaceState` con la misma URL; las claves del router se conservan). El correo del estado queda solo
  en la memoria de la página: nunca en la URL, y una recarga o «Atrás» no lo devuelven. Se llama en el constructor.
- `protegerCuenta(sesion, router, correo)`: `cerrarSesion('local')` (si falla, sigue: auth-js ya borró la sesión local) y
  `router.navigateByUrl('/recuperar-contrasena', { state: { motivo: 'proteger', correo } })`.
- `crearCierreCuentaAbierta(sesion)`: «¿No es tu cuenta? Cerrar sesión» con `cerrando`, `cerrada`, `error` y `cerrar()`
  (`cerrarSesion('local')`; un error con la sesión ya cerrada cuenta como cerrada; si sigue abierta, el error traducido
  deja reintentar).
- `avisoOtraCuentaAbierta(usuario, congelar)`: `avisoOtraCuenta` que sigue a la sesión salvo mientras `congelar()` (al
  verificar, la sesión nueva llega antes del cambio de paso y el aviso no debe nombrarla).

## Uso en una página

1. Contraseña nueva: `<qx-campo-contrasena id="nueva" etiqueta="Contraseña nueva" modo="nueva" [correo]="correo()"
   [error]="errorContrasena()" [(valor)]="contrasena" />`; al enviar, `const comunes = await cargarContrasenasComunes();`,
   `validarContrasenaNueva(contrasena(), correo(), comunes)` y, si falla, `error` y `enfocar()` antes de llamar a Auth.
2. Enlace: `leerEnlaceCorreo(location.hash, ['recovery'])` (o `['email', 'email_change', 'invite']`), copiar el resultado
   a memoria, `history.replaceState` sin el fragmento antes de pintar y `SesionService.verificarEnlace` solo al pulsar
   «Continuar»; el error de Auth con `traducirErrorVerificacion(e, 'enlace')`.
3. Envíos: `redirigirA = redireccionCorreo(location.origin)` (`null` → `ACC-CONFIG` sin llamar a Auth) y el resultado
   con `resultadoEnvioNeutro(error, flujo)`; «Reenviar» con `segundosParaReenviar`.
4. Al terminar con sesión: `destinoTrasAcceso(sesion.rol(), superficie, volver)` → navegar, pintar `qx-tarjeta-puente`
   (su `seguir` navega al `destino`) o explicar `sin_acceso`.

## Reglas

- La contraseña y el `token_hash` viven solo en memoria: nunca en `localStorage`, `sessionStorage`, IndexedDB, la URL,
  los registros, la medición ni el asistente; nada de esta carpeta entra en `registro-almacenamiento.json`. El correo que
  pasa de una página a otra va en el estado de navegación y se retira del historial al leerlo (`ESTADO_NAVEGACION`).
- Íconos: trazados locales de Lucide sin `xmlns` (p. ej. `qxCodigoVerificado` en recuperar), nunca `@ng-icons/lucide`
  en una página diferida (web.md §2).
- Los mensajes no revelan si una cuenta existe (AC-12) ni repiten el texto de Auth; cada error lleva su código.
- La lista de comunes nunca viaja en la carga inicial y ninguna entrada tiene forma de clave de almacenamiento
  (`qtpillo.`/`qtpillo-`).
- Colores solo con `var(--qx-*)`; objetivos táctiles de 44 px (`--qx-tap-min`); estilos de cada componente < 4 kB.

## Páginas

Las tres existen en `portal`, `backoffice` y `todo` sin guardas ni sesión previa (`CREDENCIALES_ROUTES`, cada una en su chunk
lazy; `app.routes.ts` las registra sin condición de `QX_SUPERFICIE` y, en `backoffice`, antes de su `**`). Abrirlas no crea
sesión ni llama a Auth. Su raíz es `pantalla-<ruta>` con `data-paso`; cada paso tiene un `<h2 tabindex="-1">` que toma el foco
al cambiar de paso (el inicial no). No dependen de la cabecera: en `portal` y `todo` las pinta la interfaz ciudadana y en
`backoffice` la del personal. No emiten eventos propios de medición (su vista se mide como `otra`) ni guardan nada propio
en el dispositivo: la única escritura es la sesión que supabase-js persiste al verificar, una clave ya declarada.

| página | ruta y título | pasos (`data-paso`) | `data-testid` |
|---|---|---|---|
| `RecuperarContrasenaComponent` (`qx-recuperar-contrasena`) | `/recuperar-contrasena`, «Recuperar la contraseña — QTPillo»; estado de navegación opcional `{ motivo: 'proteger', correo }` | `correo` → `codigo` → `listo` | `pantalla-recuperar-contrasena`, `aviso-proteger-cuenta`, `aviso-otra-cuenta`, `form-recuperar`, `input-correo-recuperar`, `btn-editar-correo-recuperar`, `error-correo-recuperar`, `error-recuperar`, `btn-enviar-recuperacion`, `aviso-recuperacion-neutro`, `form-codigo-recuperar`, `input-correo-cuenta-recuperar`, `btn-cambiar-correo-recuperar`, `input-codigo-recuperar`, `error-codigo-recuperar`, `codigo-verificado-recuperar`, `input-contrasena-recuperar` (y los de `qx-campo-contrasena` con `recuperar`), `btn-cambiar-contrasena-codigo`, `btn-reenviar-recuperacion`, `espera-reenvio-recuperacion`, `aviso-contrasena-cambiada`, más los del aviso de reemplazo, del CAPTCHA y de `qx-destino-credenciales` |
| `RestablecerContrasenaComponent` (`qx-restablecer-contrasena`) | `/restablecer-contrasena#token_hash=…&type=recovery`, «Crear una contraseña nueva — QTPillo» | `enlace` → `contrasena` → `listo` (→ `cerrada`); `error` | `pantalla-restablecer-contrasena`, `aviso-otra-cuenta`, `btn-continuar-enlace`, `error-enlace`, `lnk-pedir-otro-enlace`, los de `qx-form-contrasena-nueva` (`btn-guardar-contrasena`, `input-contrasena-enlace`…), `aviso-contrasena-cambiada`, `correo-cuenta-abierta`, `btn-no-es-mi-cuenta`, `error-no-es-mi-cuenta`, `aviso-sesion-cerrada`, `lnk-entrar-tras-cierre`, más los del aviso de reemplazo y de `qx-destino-credenciales` |
| `ConfirmarCorreoComponent` (`qx-confirmar-correo`) | `/confirmar-correo#token_hash=…&type=email\|email_change\|invite`, «Confirmar el correo — QTPillo»; la raíz lleva además `data-tipo` | `enlace` → `listo` (`email`: en `portal` y `todo` con la contraseña en el mismo paso y, si no se pudo guardar, `comprobar` → `listo`; en `backoffice`, el enlace mágico) o `enlace` → `contrasena` → `listo` (`email_change`, `invite`); desde `comprobar` o `listo`, `cerrada`; `error` | `pantalla-confirmar-correo`, `aviso-otra-cuenta`, `form-comprobar-contrasena`, `input-contrasena-comprobar` (y los de `qx-campo-contrasena` con `comprobar`), `btn-continuar-enlace` («Confirmar y guardar», «Confirmar» o «Aceptar la invitación»), `error-enlace`, `form-reintentar-contrasena`, `error-comprobar-contrasena`, `btn-reintentar-comprobacion`, `aviso-correo-confirmado`, `aviso-volver-app`, los de `qx-form-contrasena-nueva`, `aviso-contrasena-cambiada`, `correo-cuenta-abierta`, `btn-no-es-mi-cuenta`, `error-no-es-mi-cuenta`, `aviso-sesion-cerrada`, `lnk-entrar-tras-cierre`, `lnk-ingresar-credenciales`, `lnk-crear-cuenta-credenciales`, `lnk-entrar-credenciales`, `lnk-recuperar-credenciales`, más los del aviso de reemplazo y de `qx-destino-credenciales` |

### `/recuperar-contrasena` (AC-08)

1. `correo`: correo con `autocomplete="username"`. Mal escrito → `ACC-DATOS` en el campo sin llamar a Auth; origen que no sirve
   de `RedirectTo` (`redireccionCorreo(location.origin)` nulo) o Supabase sin configurar → `ACC-CONFIG` sin Auth. Si no, token
   `otp` del CAPTCHA y `pedirRecuperacion(correo, origen, token)`: el resultado es SIEMPRE el paso `codigo` con
   `MENSAJE_ENVIO_NEUTRO_RECUPERACION` (`resultadoEnvioNeutro(e, 'recuperacion')`: cuenta existente, inexistente, 429, 5xx o
   remitente sin autorización no se distinguen, E8.2 y AC-12). Solo red, CAPTCHA y configuración se dicen en este paso.
2. `codigo`: correo de solo lectura (`autocomplete="username"`) con «Cambiar correo», código de 6 dígitos
   (`inputmode="numeric"`, `autocomplete="one-time-code"`) y `qx-campo-contrasena` (`id="recuperar"`, modo `nueva`). Al enviar
   valida el formato del código (`ACC-CODIGO-FORMATO`) y la contraseña (`validarContrasenaNueva` con la lista cargada) sin Auth;
   después token `verificar` y `verificarCodigo(correo, código, 'recovery', token)` y `fijarContrasena(nueva)`. Código vencido
   o ajeno → `ACC-CODIGO` en su campo. Si guardar falla, el reintento no vuelve a verificar (E8.3: el campo del código se
   cambia por «Código verificado»); `ACC-CONTRASENA-IGUAL` y los demás errores de la contraseña van a su campo (E8.5); sin la
   sesión de recuperación (`ACC-SESION`) el código vuelve a pedirse. «Pedir otro correo» espera `ESPERA_REENVIO_S` (60 s)
   con una cuenta regresiva visible (`role="timer"`, sin anunciar cada segundo); una región `aria-live` dice «Ya puedes pedir
   otro correo» al terminar y el texto neutro tras reenviar. Con una sesión anónima con reportes o envíos pendientes,
   `qx-aviso-reemplazo-sesion` bloquea «Guardar contraseña nueva» hasta marcar la casilla (AC-04).
3. `listo`: `aviso-contrasena-cambiada` («Cerramos tu sesión en los demás dispositivos», E8.4; Auth las revoca al cambiar
   la contraseña y avisa por correo) y `qx-destino-credenciales` con `destinoTrasAcceso(rol, superficie)`.

Proteger una cuenta recién confirmada: `/crear-cuenta` y `/confirmar-correo` la abren con el estado de navegación
`{ motivo: 'proteger', correo }` (`ESTADO_NAVEGACION` + `leerEstadoRecuperar`; nunca en la URL, y se retira del historial
al leerlo). Entonces el correo llega prellenado y de solo lectura con «Cambiar correo» (`btn-editar-correo-recuperar`, que
lo deja editable y le lleva el foco), `aviso-proteger-cuenta` (informativo) dice «Tu correo quedó confirmado. Por
seguridad, crea tu contraseña de nuevo con el código que te enviaremos.», «Enviar código» queda listo y el foco va al
título. Un estado sin ese motivo o con un correo mal formado se ignora. Con otra cuenta con correo abierta,
`aviso-otra-cuenta` (informativo, sin casilla) se ve en `correo` y `codigo` hasta verificar el código.

### `/restablecer-contrasena` y `/confirmar-correo` (AC-07, AC-08, D2, D6)

- Al construirse, `consumirEnlaceCorreo` lee el fragmento (`['recovery']` o `['email', 'email_change', 'invite']`), guarda el
  `token_hash` en un campo privado y deja la URL sin fragmento ni consulta antes de pintar (E17.3). Abrir el enlace no llama
  a Auth (E1.3): un escáner de correo no lo gasta. El token se descarta al verificarlo o cuando el enlace resulta inservible.
- `enlace`: explicación y botón (`btn-continuar-enlace`: «Continuar»; en confirmar «Confirmar y guardar» para el alta del
  portal y de `todo`, «Confirmar» o «Aceptar la invitación»), deshabilitado mientras la sesión carga. Pulsar → token `verificar` del CAPTCHA → `verificarEnlace(token, tipo, captcha)`,
  una sola vez aunque se pulse dos veces. Red, límite o CAPTCHA → `error-enlace` en el mismo paso y se puede reintentar.
  Con otra cuenta con correo abierta, `aviso-otra-cuenta` (informativo, sin casilla, como en `/ingresar`): «Tienes abierta
  la cuenta p***a@…; al continuar, se cerrará en este dispositivo.»; mientras se verifica no nombra la cuenta nueva.
- Confirmar `email` en `portal` y `todo` (el alta): en el mismo paso `enlace`, el formulario `form-comprobar-contrasena`
  con «Escribe la contraseña con la que entrarás. Si es la que elegiste al crear la cuenta, no cambia nada.» y
  `qx-campo-contrasena` (`id="comprobar"`, modo `nueva`, «Contraseña de tu cuenta», con sus comprobaciones). Abrir la
  página o escribir no llama a Auth. «Confirmar y guardar» (`btn-continuar-enlace`, tipo `submit`) valida sin Auth
  (`validarContrasenaNueva` con la lista de comunes: vacía, corta, larga o común → el error en su campo) y después, en una
  sola acción, `verificarEnlace(token, 'email')` (un solo verify aunque se pulse dos veces) y
  `comprobarContrasenaPropia(P)`: `propia` (Auth responde 200 o `same_password`) → `listo`; `ajena` → `protegerCuenta`
  (defensa). Antes de guardar se repite la validación con el correo de la cuenta, que solo se conoce al verificar. Un error
  del verify deja el enlace sin usar (`error-enlace`, se reintenta con la misma contraseña).
- `comprobar` (correo confirmado y contraseña sin guardar: red, límite o parecida al correo): «Falta guardar tu
  contraseña», el mismo campo con la contraseña en memoria (se puede cambiar), `error-comprobar-contrasena` y
  «Reintentar» (`btn-reintentar-comprobacion`, sin volver a verificar). Salir de la página en `comprobar` (otra ruta o
  «Atrás», que destruyen el componente) cierra la de este dispositivo con `cerrarSesion('local')`, sin esperar ni
  bloquear la navegación. Salir con la acción en curso la deja terminar: si la contraseña queda asegurada no cierra nada;
  si no, cierra la sesión; nunca navega. Salir antes de pulsar no verifica nada. Solo cierra si la sesión sigue siendo la
  de la cuenta del enlace (no la que `protegerCuenta` o «¿No es tu cuenta?» ya cerraron). Recargar o cerrar la pestaña no
  destruyen el componente: en `comprobar` la sesión queda en el dispositivo y el enlace ya se usó (`ACC-ENLACE`).
- `listo` y `comprobar` dicen qué cuenta quedó abierta (`correo-cuenta-abierta`, con el correo enmascarado) y
  ofrecen «¿No es tu cuenta? Cerrar sesión» (`btn-no-es-mi-cuenta`, `crearCierreCuentaAbierta`): cierra la sesión de este
  dispositivo → `cerrada` («Cerramos la sesión en este dispositivo», `aviso-sesion-cerrada` y `lnk-entrar-tras-cierre`:
  `/ingresar` en `portal` y `todo`, `/entrar` en `backoffice`); si la sesión sigue abierta, `error-no-es-mi-cuenta` con su
  código y se reintenta.
- `error`: enlace roto (`ACC-ENLACE`, sin Auth) o vencido/usado (`ACC-CODIGO` con `MENSAJE_ENLACE_INVALIDO`). Restablecer
  enlaza `/recuperar-contrasena`; confirmar, según la superficie: `/ingresar` y `/crear-cuenta` en `portal` y `todo`,
  `/entrar` en `backoffice`, y en todas `/recuperar-contrasena` (crear una contraseña si la cuenta no tiene o se olvidó).
- `contrasena`: `qx-form-contrasena-nueva` con el correo de la sesión nueva. En restablecer, la sesión de recuperación está
  exenta de la contraseña actual; en confirmar (`email_change`, `invite`) la cuenta aún no tiene contraseña.
  `aviso-correo-confirmado` confirma el correo (conversión) o la invitación antes del formulario.
- `listo`: restablecer → `aviso-contrasena-cambiada`; confirmar `email` → `aviso-correo-confirmado`; confirmar
  `email_change`/`invite` → `aviso-contrasena-cambiada` («Tu cuenta quedó lista»). Fuera de la app instalada
  (`estaInstalada`), `email` y `email_change` añaden «¿Creaste la cuenta desde la app instalada? Vuelve a la app e inicia
  sesión con tu contraseña.» (`aviso-volver-app`, E7.4). Después, `qx-destino-credenciales`.
- Reemplazo de sesión (AC-04): `recovery`, `email` e `invite` abren otra sesión en este navegador; con una anónima que
  tiene reportes (`CONTAR_REPORTES_PROPIOS`) o envíos pendientes, `qx-aviso-reemplazo-sesion` exige la casilla antes del
  botón (con `MENSAJE_FALTAN_OBLIGATORIOS` como motivo). `email_change` confirma la misma sesión: nunca avisa (E4.3).

### Por superficie

| superficie | cuenta ciudadana al terminar | validador o administrador al terminar |
|---|---|---|
| `portal`, `todo` | enlace «Ir a Mis reportes» (`/mis-reportes`) | `qx-tarjeta-puente` (AC-03); «Seguir en el portal» → `/mis-reportes` |
| `backoffice` | `aviso-sin-acceso-credenciales` y, con `PUBLIC_PORTAL_URL`, `<portal>/ingresar` | enlace «Ir al backoffice» (`/backoffice`; `rolGuard` relee el rol) |

Rol nulo tras los reintentos: en `portal` y `todo` como ciudadano (E3.4; si el rol llega después, el cierre pasa a la
tarjeta); en `backoffice`, a `/backoffice`, donde `rolGuard` decide.

## Pruebas

`credenciales.logica.spec.ts` (bytes con ñ, tildes y emojis; 72 y 73 bytes; comunes con mayúsculas y espacios; correo
y parte local; fragmentos válidos y rotos; redirección; destinos rol × superficie × `volver` malicioso; cada fila del
mapa de errores con las clases reales de auth-js; errores del campo o generales), `campo-contrasena.component.spec.ts`,
`aviso-reemplazo-sesion.component.spec.ts`, `tarjeta-puente.component.spec.ts`, `form-contrasena-nueva.component.spec.ts`,
`destino-credenciales.component.spec.ts`, `paginas-credenciales.spec.ts` (URL limpia, conteo, foco por paso, estado de
navegación leído y retirado del historial con una navegación real, `protegerCuenta` con el orden cerrar → navegar y sin
el correo en la URL, cierre de la cuenta abierta con y sin error, aviso congelado al verificar),
`credenciales.routes.spec.ts` y una por página: neutro idéntico ante cuenta inexistente, 429, 5xx y remitente sin
autorización; `RedirectTo` = origen; CAPTCHA por acción; código y contraseña validados sin Auth; reintento sin volver a
verificar; cuenta regresiva con relojes falsos; fragmento borrado antes de pintar y sin Auth al abrir; doble pulsación;
enlaces rotos, vencidos y en la consulta; aviso de reemplazo con casilla y sin él en `email_change`; «Vuelve a la app»
según `display-mode`; destinos por superficie y rol; foco al título de cada paso; el alta con la contraseña antes de
confirmar (sin Auth al abrir ni al escribir, validación antes de Auth, un solo verify y después asegurar, 200 o 422 →
`listo`, red al verificar o al guardar con reintento, parecida al correo, `ajena` como defensa y en `backoffice` sin
contraseña); salir antes de pulsar (sin verify ni cierre), en `comprobar` (con el router real y destruyendo el componente,
sin esperar a Auth, con el cierre fallido) y con la acción en curso (asegurada: sin cierre; fallida o `ajena`: cierre
local, sin navegar); el estado `proteger` en recuperar; aviso de otra cuenta abierta; correo enmascarado y «¿No es tu
cuenta?».

Con el árbol completo: `pnpm --filter web exec ng test --include='src/app/funcionalidades/credenciales/**/*.spec.ts'`
(el patrón `…/credenciales/**` también toma este README y el builder no tiene cargador para `.md`).
