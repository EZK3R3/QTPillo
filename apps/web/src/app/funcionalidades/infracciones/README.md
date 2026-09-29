# Infracciones, pico y placa y transparencia (`/infracciones`)

Superficie pública de información para la ciudadanía. Funciona **sin sesión**: solo lee catálogos
normativos con la clave anon (RLS `*_select_publico`). Rutas en `infracciones.routes.ts`, cargadas con
`loadChildren` desde `app.routes.ts`.

| ruta | componente | qué muestra |
|---|---|---|
| `/infracciones` | `catalogo.component.ts` (`qx-catalogo-infracciones`) | Tarjetas desplegables de las infracciones vigentes: descripción, categoría, artículo CNT, inmovilización, fuente, literales, valor en SMLDV y en COP del año vigente, medios electrónicos y descuentos si existen, guía «Qué debe verse en tu foto» y búsqueda sin tildes. |
| `/infracciones/pico-y-placa` | `pico-placa.component.ts` (`qx-pico-placa`) | Consulta en vivo por placa, tipo y fecha/hora de la ciudad, con motivo, regla, fuente, exenciones y vista semanal interactiva; con una consulta válida, la casilla opcional «Recordar mi dígito en este teléfono» (`qx-recordatorio-toggle`, DA-41). |
| `/infracciones/transparencia` | `transparencia.component.ts` (`qx-transparencia`) | «Así cuidamos tu reporte»: recorrido «Qué pasa con tu foto» (`recorrido-foto.component.ts`, `qx-recorrido-foto`: barra de progreso, fichas numeradas que se desplazan de lado en el móvil y se reparten en filas desde 768 px, pestañas WAI-ARIA con teclado y deslizamiento, un ícono por paso y «Qué queda registrado» con la viñeta de la marca), quién decide (con el símbolo animado `qx-simbolo-vivo`; la IA propone; con la evidencia comprobada una persona aprueba o rechaza; el sistema cierra solo «No verificable» y las copias exactas «Ya reportado»), «La inteligencia artificial ayuda; ninguna infracción se aprueba sin que una persona la revise» (qué hace y qué no, sin cifras internas, con enlace a `/transparencia`), qué ves y qué no, aviso legal vigente (`qx-markdown` + `qx-hash`), derechos Ley 1581/2012 y cómo verificar un expediente. |

## Piezas

- `catalogo.service.ts`: signals por bloque (`estadoCatalogo`, `estadoPicoPlaca`, `estadoAviso`) con los
  estados `inicial | cargando | listo | error | sin_conexion | sin_configurar`. Carga en paralelo y una sola
  vez por sesión de navegación. Tablas: `infracciones` (vigentes), `infraccion_literales`,
  `parametros_anuales`, `valores_comparendo`, `ciudades` (activas), `reglas_pico_placa`, `dias_no_habiles`,
  `avisos_legales` (`vigente_hasta is null`).
- `valores.ts` (puro): año vigente = mayor `parametros_anuales.anio` ≤ año actual en `America/Bogota`;
  valor = fila de `valores_comparendo` del año o, si falta, `cuantia_smldv × valor_smldv` rotulado
  «calculado» y no verificado; formato COP es-CO sin decimales; búsqueda normalizada.
- `picoplaca.ts` (puro): `evaluarPicoPlaca({placa, tipoVehiculo, fechaHora, ciudad, reglas, diasNoHabiles})`
  → `{aplica, motivo, regla?, franja?, fuente?, verificado, exenciones, digito?, diaNoHabil?, momento}`.
  Motivos cerrados y en este orden: `tipo_no_regulado` (tipo sin placa) → `placa_invalida` →
  `tipo_no_regulado` (sin reglas en la ciudad) → `sin_regla_vigente` → `dia_sin_restriccion` →
  `dia_no_habil` → `digito_no_restringido` → `fuera_de_horario` → `aplica`. Día ISO (lunes = 1) y hora
  en la zona de la ciudad; un texto `YYYY-MM-DDTHH:mm` es hora de pared de la ciudad. Franja
  `[hora_inicio, hora_fin)`. Vigencia con extremos inclusive. Festivo nacional (`ciudad_id null`) o de la
  ciudad. Dígito: primer o último dígito numérico según `posicion_digito` (carro `AAA123`, moto `AAA12A`).
  `evaluarDigito({digito, posicion, tipoVehiculo, fechaHora, ciudad, reglas, diasNoHabiles})` evalúa lo mismo con un
  solo dígito y su posición, sin placa (mismo núcleo que `evaluarPicoPlaca`); si la regla del día decide por la otra
  posición o el dígito no es un entero 0-9, responde `digito_desconocido` en lugar de adivinar.
- `recordatorio.logica.ts` (puro, DA-41): `RecordatorioDigito { digito, posicion, tipo_vehiculo, ciudad }`, clave
  `qtpillo.picoplaca.recordatorio`, `esRecordatorioValido` (fallo cerrado: exactamente esas 4 claves, dígito 0-9, enums,
  sin bicicleta, ciudad DANE), `leerRecordatorio`, `serializarRecordatorio`, `recordatorioDesdeConsulta` (el dígito
  de la posición que usa la regla de la ciudad) y `mensajeRecordatorio` (textos de la portada sin placa).
- `recordatorio-pico-placa.service.ts`: signals `recordatorio`, `guardar(r)` (escribe solo las 4 claves) y
  `olvidar()`; `ALMACEN_RECORDATORIO` = `localStorage` (o memoria si el navegador lo bloquea). Lo guardado inválido
  se borra al leerlo.
- `recordatorio-toggle.component.ts` (`qx-recordatorio-toggle`): casilla opcional, «Olvidar» y «Recordar el dígito n en su
  lugar» cuando lo guardado es otro.
- `recordatorio-pico-placa.component.ts` (`qx-recordatorio-pico-placa`): semáforo de hoy en la portada; sin
  recordatorio no se pinta y no pide el catálogo; con él carga `cargarPicoPlaca()` y reevalúa cada minuto con
  `evaluarDigito` en la hora de la ciudad (`data-tono`: `restringe`, `hoy`, `libre`, `neutral`).
- `guia-foto.ts`: orientación visual por código (C.02, C.03, C.14, C.24 lit. e, B.03). No es texto legal.
- `badge-verificacion.component.ts` (`qx-badge-verificacion`): «Pendiente de verificación» cuando
  `verificado = false`.

## Garantías

- **La placa nunca se persiste**: vive en un signal del componente; no toca `localStorage`,
  `sessionStorage`, la URL, logs ni la red; se limpia al destruir la pantalla.
- **Datos honestos**: ningún valor, artículo, literal ni fuente está escrito en el código; todo dato con
  `verificado = false` lleva la marca visible. Sin conexión o sin entorno configurado se muestra un estado
  vacío, nunca valores de relleno.
- **Transparencia sin dar ventaja al fraude**: se explica qué se hace y por qué, sin publicar cómo decide
  el análisis de autenticidad por dentro.

## Pruebas

- Vitest: `picoplaca.spec.ts` (tabla de motivos, bordes de franja y vigencia, medianoche de Bogotá con
  instantes UTC, festivo nacional y local, carro y moto, filas reales del lote 21, y `evaluarDigito` ≡ `evaluarPicoPlaca`
  en 6 casos), `valores.spec.ts`, `recordatorio.logica.spec.ts`,
  `recordatorio-pico-placa.service.spec.ts` (exactamente 4 claves, «Olvidar», fallo cerrado),
  `recordatorio-pico-placa.component.spec.ts` (semáforo y casilla), `pico-placa.component.spec.ts` (sin placa en el almacenamiento)
  y `transparencia.component.spec.ts` (sección de IA con enlace a `/transparencia`, sin revisión humana universal, los
  cierres automáticos, 9 pasos y sin vocabulario del análisis).
- Playwright: `e2e/infracciones.spec.ts` (catálogo, pico y placa sin persistencia, transparencia sin
  vocabulario del motor, axe por ruta).

## `data-testid`

`pantalla-infracciones`, `tarjeta-infraccion` (+ `data-codigo`), `infraccion-codigo`, `infraccion-articulo`,
`infraccion-valor-cop`, `infraccion-valor-smldv`, `infraccion-panel`, `infraccion-literal`,
`btn-desplegar-<C02>`, `btn-reportar-<C02>`, `guia-foto`, `buscar-infraccion`, `conteo-infracciones`,
`catalogo-anio`, `nota-verificacion`, `badge-pendiente-verificacion`, `lnk-pico-y-placa`, `lnk-transparencia`,
`catalogo-cargando`, `btn-reintentar-catalogo`, `btn-limpiar-busqueda` ·
`pantalla-pico-placa`, `input-placa`, `tipo-<tipo_vehiculo>`, `input-fecha`, `input-hora`, `btn-ahora`,
`picoplaca-resultado` (+ `data-motivo`, `data-tono`), `picoplaca-detalle`, `picoplaca-semana`,
`semana-dia-<1..7>`, `aviso-privacidad-placa`, `btn-reintentar-pp` ·
`pantalla-infracciones-transparencia` (`pantalla-transparencia` es de `/transparencia`), `recorrido-foto`,
`recorrido-paso-<1..9>`, `recorrido-panel`, `btn-paso-anterior`, `btn-paso-siguiente`, `quien-decide`,
`cierres-automaticos`, `seccion-ia`, `lnk-transparencia-cifras`, `que-ves`, `tus-datos`, `aviso-legal`, `aviso-titulo`, `aviso-version`,
`aviso-detalle`, `aviso-no-disponible`, `como-verificar`, `lnk-verificar-expediente`.
Recordatorio (DA-41): `recordatorio-toggle`, `chk-recordar-digito`, `recordatorio-guardado`, `btn-olvidar-digito`,
`btn-actualizar-digito`; en la portada `recordatorio-pico-placa` (`data-tono`, `data-motivo`), `lnk-recordatorio-detalle`.
