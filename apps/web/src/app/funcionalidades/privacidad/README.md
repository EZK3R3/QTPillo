# Privacidad (`/privacidad`, `/privacidad/politica`)

Páginas públicas de las superficies `portal` y `todo`, sin guardas ni sesión: abrirlas nunca crea una sesión anónima.
Nunca del backoffice: `scripts/verificar-chunks.mjs` falla si el build `backoffice` incluye cualquier archivo de esta
carpeta (el pie del personal enlaza estas páginas en el portal). Registro en `app.routes.ts` (`cargar.<área>` con
`typeof QX_SUPERFICIE`) y `title` en las hijas de `privacidad.routes.ts`.

| ruta | pantalla | `title` | `data-testid` |
|---|---|---|---|
| `/privacidad` | `centro-privacidad.component.ts` (`qx-centro-privacidad`) | Centro de privacidad — QTPillo | `pantalla-privacidad` |
| `/privacidad/politica` | `politica.component.ts` (`qx-politica-privacidad`) | Política de privacidad — QTPillo | `pantalla-privacidad-politica` |

## Centro de privacidad (R2.6-R2.8, DA-64)

| pieza | qué hace |
|---|---|
| `centro-privacidad.component.ts` | la página: «Tu elección», inventario, «¿Y las cookies?», terceros, «Tus datos en este dispositivo» (acciones) y documentos. Estados `cargando`, `listo` y `no_disponible` (modo privado estricto: sin inventario ni acciones). Los resultados se muestran y se anuncian con `LiveAnnouncer` |
| `centro-privacidad.service.ts` | provisto en la página. `cargar()` lee nombres y tamaños de `localStorage` y `sessionStorage` (nunca muestra valores), `indexedDB.databases()` con respaldo, nombres de Cache Storage, `navigator.storage.estimate()`, la cola de reportes y el conteo de `document.cookie`, y los cruza con el registro de la superficie. `descargarCopia()`, `borrarPreferencias()` (confirmación, recarga) y `borrarTodo()`. El navegador llega por `ENTORNO_PRIVACIDAD` (inyectable: las pruebas usan almacenamiento falso) |
| `eleccion-medicion.component.ts` | «Tu elección»: decisión vigente con fecha (hora de Colombia) y versión de la política, «Permitir medición anónima» y «Solo lo necesario» con el mismo peso, qué se mide y qué nunca; con GPC no ofrece opciones |
| `inventario-dispositivo.component.ts` | cada dato con categoría, finalidad, dónde, nombre técnico, conservación y estado (con tamaño); «No declarado» para lo presente sin registro; reportes sin enviar, por qué la copia de la aplicación no se borra, espacio usado y «¿Y las cookies?» con el conteo real y `EXPLICACION_COOKIES` |
| `terceros-privacidad.component.ts` | «Quién más recibe datos»: Quipux, Supabase (AWS us-east-2, Estados Unidos: base de datos, cuentas y fotos), Hostinger (Estados Unidos), Resend (Estados Unidos, us-east-1: correos de la cuenta desde `no-reply@qtpillo.com`, sin seguimiento de aperturas ni clics), el servicio de inteligencia artificial de Quipux, Open-Meteo y Overpass; Cloudflare Turnstile solo con el CAPTCHA activo (`CAPTCHA_ACTIVO`). Fuentes e íconos salen del propio origen |
| `centro-privacidad.logica.ts` | textos y datos puros: estado y texto de la elección, qué se mide, cola, cookies (`textoCookies` + `EXPLICACION_COOKIES`), espacio, confirmaciones de borrado y la lista de terceros |

**¿Y las cookies?** El conteo de `document.cookie` de este sitio (cero en QTPillo, que no crea ni lee cookies) y
`EXPLICACION_COOKIES`: el navegador muestra juntos las cookies y el almacenamiento de los sitios («cookies y datos de
sitios»), y lo que aparece ahí de QTPillo es lo del inventario; aparte, Cloudflare, delante de Supabase, puede poner en
el dominio del proveedor (`supabase.co`) la cookie técnica `__cf_bm` (gestión de bots, 30 minutos), que QTPillo no crea
ni lee. El mismo texto está en la Política («Cookies y almacenamiento en tu teléfono»).

**Borrar todo lo de QTPillo en este dispositivo** (R2.7): la confirmación muestra cuántos reportes sin enviar se
perderán, qué pasa con la sesión (anónima: se pierde el acceso desde este dispositivo y el aviso sugiere crear la cuenta
antes de borrar; con cuenta: se cierra solo en este dispositivo y se vuelve a entrar con el correo y la contraseña) y que
la copia de la aplicación se conserva; cancelar no borra nada. Confirmado: los reportes sin enviar se borran dentro del cerrojo de la cola
(`qtpillo-cola-envios`; si otra pestaña está enviando no se borra nada: `ocupada`), después de volver a leer la cola
dentro del cerrojo: si apareció un reporte que la confirmación no contó (otra pestaña capturó con el diálogo abierto) no
se borra nada (`cambio`); uno contado que ya se envió no cambia nada. La sesión se cierra con `SalidaSesionService` (con
la cola vacía no vuelve a preguntar; sin red se cierra la copia local); si no se cierra (la persona sigue en ella o un
envío tiene el cerrojo), se detiene ahí con la cola ya vacía (`incompleto`, con su propio mensaje). Después, lo propio de
`localStorage` (incluida la sesión), `sessionStorage`, la base `qtpillo-cola` y un arranque limpio en `/`. Las cachés del
service worker no se borran: no guardan datos personales y permiten abrir QTPillo sin conexión. Sin IndexedDB la cola
vive en la memoria de `/reportar`, que el centro no ve: los reportes sin enviar quedan sin contar («No pudimos
contarlos»), nunca «Ninguno».

| resultado | mensaje (`privacidad-mensaje`) |
|---|---|
| `borrado` | Borramos todo lo de QTPillo en este dispositivo. |
| `ocupada` | Se está enviando un reporte desde otra pestaña. No borramos nada: intenta de nuevo en un momento. |
| `cambio` | Mientras confirmabas se guardó otro reporte sin enviar en este dispositivo. No borramos nada: vuelve a intentarlo para ver cuántos se perderían. |
| `incompleto` | Borramos los reportes sin enviar que había en este dispositivo, pero tu sesión sigue abierta y lo demás sigue guardado. Si quieres borrar todo, inténtalo de nuevo. |
| `error` | No pudimos borrar los reportes guardados, así que no borramos nada más. Inténtalo de nuevo. |

**Descargar una copia** (R2.8): `copia-qtpillo-AAAA-MM-DD.json` con `exportar-copia.logica.ts`, sin tokens, fotos ni
coordenadas.

## Política de privacidad (R2.9, R2.12)

`politica.component.ts` pinta `contenido/politica-privacidad.ts` con `qx-documento-legal` (versión, vigencia, huella
SHA-256 del texto exacto, «Lo esencial», índice e «Imprimir») y, fuera del markdown, «Documentos relacionados». Su
versión es `VERSION_POLITICA_PRIVACIDAD` (1.2, vigente desde el 29 de septiembre de 2026), la que registra cada decisión
sobre la medición: con otra versión, a quien había permitido la medición la franja le vuelve a preguntar. Cambiar el
texto exige una versión nueva: la spec recalcula la huella y la compara con la publicada para esa versión (`PUBLICADAS`).

Además de los campos del artículo 13 del Decreto 1377 de 2013, la política cubre la cuenta opcional con correo y
contraseña (Supabase Auth guarda la contraseña solo protegida con bcrypt; confirmación y recuperación por correo con
código y enlace; avisos de seguridad; aceptación registrada con la versión de los Términos y de la política), Resend
como encargado de los correos de la cuenta, las cookies (ver «¿Y las cookies?»), la conservación de la cuenta y la
lectura en voz alta (la voz del dispositivo no saca el texto del equipo; la de QTPillo lo convierte en audio en el
servidor propio sin guardar ni el texto ni el audio; finalidad 10 y R23 del estudio de impacto).

## `data-testid`

`pantalla-privacidad`, `privacidad-estado` (`data-estado`), `privacidad-no-disponible`, `privacidad-eleccion`
(`data-estado` `pendiente`/`permitida`/`solo_necesario`/`gpc`), `eleccion-estado`, `btn-eleccion-permitir`,
`btn-eleccion-solo-necesario`, `eleccion-medimos`, `eleccion-nunca`, `privacidad-inventario`, `inventario-fila`
(`data-clave`, `data-almacen`, `data-estado`, `data-declarada`), `privacidad-cola` (`data-pendientes`),
`privacidad-copia-aplicacion`, `privacidad-espacio`, `privacidad-cookies` (`data-cantidad`), `privacidad-terceros`,
`tercero-<id>` (`quipux`, `supabase`, `hostinger`, `resend`, `ia-quipux`, `open-meteo`, `overpass` y, con el CAPTCHA
activo, `turnstile`), `privacidad-sin-terceros`, `privacidad-acciones`, `btn-descargar-copia`, `btn-borrar-preferencias`,
`btn-borrar-todo`, `privacidad-mensaje`, `privacidad-documentos`, `enlace-politica`, `enlace-terminos`,
`enlace-derechos-autor`; en la política, `pantalla-privacidad-politica`, `documentos-relacionados`,
`relacionado-centro-privacidad`, `relacionado-terminos`, `relacionado-derechos-autor`, `relacionado-contacto` y los de
`qx-documento-legal`. Los borrados usan `dialogo-confirmacion` (`dialogo-cancelar`, `dialogo-confirmar`).

## Pruebas

`centro-privacidad.logica.spec.ts`, `centro-privacidad.service.spec.ts` (almacenamiento falso: inventario, modo
privado, copia, preferencias y borrado con cancelación, cerrojo ocupado, recuento dentro del cerrojo, sesión que no se
cierra con la cola ya vacía, cola en memoria sin IndexedDB, fallo de la cola, sin red y sin sesión),
specs de cada componente y `contenido/politica-privacidad.spec.ts` (huella por versión y los seis campos del artículo 13
del Decreto 1377 de 2013).
