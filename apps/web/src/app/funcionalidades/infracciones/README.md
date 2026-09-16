# Infracciones, pico y placa y transparencia (`/infracciones`)

Superficie pública de información para la ciudadanía. Funciona **sin sesión**: solo lee catálogos
normativos con la clave anon (RLS `*_select_publico`). Rutas en `infracciones.routes.ts`, cargadas con
`loadChildren` desde `app.routes.ts`.

| ruta | componente | qué muestra |
|---|---|---|
| `/infracciones` | `catalogo.component.ts` (`qx-catalogo-infracciones`) | Tarjetas desplegables de las infracciones vigentes: descripción, categoría, artículo CNT, inmovilización, fuente, literales, valor en SMLDV y en COP del año vigente, medios electrónicos y descuentos si existen, guía «Qué debe verse en tu foto» y búsqueda sin tildes. |
| `/infracciones/pico-y-placa` | `pico-placa.component.ts` (`qx-pico-placa`) | Consulta en vivo por placa, tipo y fecha/hora de la ciudad, con motivo, regla, fuente, exenciones y vista semanal interactiva. |
| `/infracciones/transparencia` | `transparencia.component.ts` (`qx-transparencia`) | Recorrido «Qué pasa con tu foto» (pestañas WAI-ARIA, teclado y deslizamiento), quién decide, qué ves y qué no, aviso legal vigente (`qx-markdown` + `qx-hash`), derechos Ley 1581/2012 y cómo verificar un expediente. |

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
  instantes UTC, festivo nacional y local, carro y moto, filas reales del lote 21), `valores.spec.ts`.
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
`pantalla-transparencia`, `recorrido-foto`, `recorrido-paso-<1..9>`, `recorrido-panel`, `btn-paso-anterior`,
`btn-paso-siguiente`, `quien-decide`, `que-ves`, `tus-datos`, `aviso-legal`, `aviso-titulo`, `aviso-version`,
`aviso-detalle`, `aviso-no-disponible`, `como-verificar`, `lnk-verificar-expediente`.
