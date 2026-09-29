# Verificación pública (`/verificar`, `/verificar/:expediente`)

Superficie pública y anónima: comprueba que la cadena de custodia de un expediente está íntegra sin
mostrar datos personales. Funciona **sin sesión**: `rpc('verificar_expediente')` con la clave anon y
nunca `asegurarSesion()`. Rutas en `verificacion.routes.ts`, cargadas con `loadChildren` desde
`app.routes.ts`.

| ruta | componente | qué muestra |
|---|---|---|
| `/verificar` | `buscar.component.ts` (`qx-buscar-expediente`) | Qué se comprueba y qué no; formulario con el número (o el enlace pegado) y lector QR opcional. Navega a `/verificar/<número>`. |
| `/verificar/:expediente` | `expediente-publico.component.ts` (`qx-expediente-publico`) | Documento de `diseno-marca.md` §8.3, con `data: { layout: 'documento' }`: el layout raíz no pinta cabecera, navegación ni pie. |

Las mismas pantallas sirven dentro del backoffice en `/backoffice/verificar/**` ([README](../backoffice/README.md)):
la ruta del backoffice provee `CONTEXTO_VERIFICACION` y aquí nada cambia salvo la navegación.

## Piezas

- `verificacion.logica.ts` (puro):
  - Tipos `VerificacionExpediente` y `ResultadoVerificacion`, con los estados `valido | no_encontrado |
    formato_invalido | sin_conexion | sin_configurar | respuesta_invalida | error`.
  - `esVerificacionExpediente(valor)`: validador estricto de la forma que devuelve la migración 18
    (`20260908001800_18_funciones_publicas.sql`). Rechaza claves extra en cualquier nivel y claves
    faltantes o mal tipadas. Exige hashes hexadecimales de 64 caracteres, `recibido_en` y
    `ocurrido_en` al minuto en UTC, `decision_final_en` como fecha y `verificado_en` al segundo. Los
    valores de enum no se restringen.
  - `normalizarExpediente(texto)`: recorta, cambia los guiones tipográficos por `-`, extrae el número
    de una URL `…/verificar/QTP-…` y lo pasa a mayúsculas. `esExpedienteValido` aplica
    `^QTP-\d{4}-\d{6}$`.
  - Mapas de etiquetas tipados con los enums generados (`accion_custodia`, `actor_tipo`,
    `tipo_evidencia`, `proveedor_sello`, `estado_sello`). `etiquetar` devuelve el valor crudo si no
    hay etiqueta.
  - Formatos es-CO:
    - Instante al minuto en `America/Bogota`, rotulado «hora de Colombia».
    - `decision_final_en` al día, sin desplazarla de zona.
    - Día del sello en Bogotá.
    - Tamaño en B, kB o MB con coma decimal.
  - `contarEventos` / `contarMovimientos`, `fraseIntegridad` (§13, en voz ciudadana y sin hash) y
    `clasificarError` (`VER-RED` o `VER-SRV`).
  - `AYUDA_VERIFICACION`: las seis secciones ciudadanas del modal «¿Cómo leer esta verificación?».
- `ayuda-verificacion.component.ts` (`qx-ayuda-verificacion`): modal de ayuda (`@angular/cdk/dialog`)
  que pinta `AYUDA_VERIFICACION`. `abrirAyudaVerificacion(dialog)` deduplica contra `openDialogs` y
  abre con foco restaurado. El overlay no forma parte del documento, así que no se imprime.
- `verificacion.service.ts`: `verificar(entrada)`.
  - Formato inválido: no consulta.
  - Sin entorno: `sin_configurar`.
  - `null`: `no_encontrado`.
  - Respuesta que no pasa el validador, o de otro número: `respuesta_invalida` (`VER-FORMA`).
- `qr.service.ts`: `soportado()` solo con `BarcodeDetector` que incluya `qr_code` y con
  `getUserMedia`. `leerExpediente(video, señal)` abre la cámara trasera, ignora los QR que no
  contienen un número válido y detiene las pistas al terminar o al abortar. Del QR solo se toma el
  número: nunca se sigue el enlace. No hay selector de archivos.
- `documento-verificacion.component.ts` (`qx-documento-verificacion`): franja superior con el isologo
  centrado y línea divisoria, cuerpo a `--qx-container-narrow` y franja inferior con el logo completo
  y «Ir a QTPillo». El `<main id="contenido">` lo aporta el layout raíz.
- `evidencias-publicas.component.ts`: tabla con tipo y orden, huella (`qx-hash`, referencia
  identificativa), tamaño y el resultado de la comparación: «Coincide con lo informado por el
  dispositivo», «No coincide con lo informado por el dispositivo» o «Sin comparación disponible»
  (nunca la ausencia como coincidencia). Las purgadas se rotulan «Archivo eliminado por retención,
  huella conservada».
- `cadena-publica.component.ts`: resumen ciudadano «N movimientos · última actualización [fecha]» y un
  `<details>` con la línea de eventos (punto y línea, §9.3). Cada evento muestra secuencia, acción,
  tipo de actor y hora al minuto; sin génesis, cabeza ni hashes. Si la cadena está rota, los puntos
  quedan neutros: la salida pública no trae `primera_ruptura`.
- `etiqueta-enum.component.ts`: etiqueta humana o valor crudo en `<code>` mono.
- `contexto-verificacion.ts`: `CONTEXTO_VERIFICACION` (`InjectionToken` con fábrica en `root`) =
  `{ base, salida: { ruta, etiqueta }, incrustado }`. El predeterminado es el público (`/verificar`, «Ir a
  QTPillo», página completa). `BuscarComponent` navega a `<base>/<número>` (formulario y lector QR),
  «Verificar otro» vuelve a `<base>` y la franja inferior usa `salida`; con `incrustado` la hoja pierde su alto de
  página y lleva borde. El QR y «Copiar enlace» (`urlVerificacion`) no dependen del contexto: siempre el enlace
  público.
- `verificacion.fixtures.ts`: fixtures sintéticos íntegro, roto y purgado. Los usan Vitest y
  Playwright; la app no los importa.

## Documento `/verificar/:expediente`

Orden:

1. Resultado arriba (`role="status"`): «Cadena íntegra» o «Cadena rota», con icono y texto, y la frase
   ciudadana (`Cadena íntegra: N movimientos revisados por el sistema.`), sin hash.
   Debajo, el botón «¿Cómo leer esta verificación?» abre el modal de ayuda (no impreso).
2. Expediente: número, `qx-state-badge`, ciudad, recepción al minuto y decisión final al día. El
   código de infracción y el artículo solo aparecen si llegan.
3. Referencia para consultas: número, código (`qx-hash` del hash de cabeza, o «Sin movimientos
   registrados») y fecha de consulta. Explica que sirve para citar, no para buscar ni verificar.
4. Evidencias.
5. Cadena de custodia: resumen («N movimientos · última actualización») y línea de eventos.
6. Sellos de tiempo (proveedor, estado, día de confirmación y hash sellado), o «No hay sello de tiempo
   registrado».
7. Firma: «Hay firma registrada en N de M movimientos.» con la nota de que la pantalla no muestra una
   comprobación independiente, y la huella como referencia de la clave; o «Aún no hay firma
   registrada.».
8. «Este expediente no contiene datos personales.» y la hora de la verificación.
9. Acciones: «Copiar enlace», «Imprimir o guardar PDF» (`window.print()`, que abre antes el
   desplegable de eventos; también lo hace `beforeprint`) y «Verificar otro».
10. QR del enlace (`qx-qr-codigo`).

`@media print` oculta las acciones, el botón «¿Cómo leer esta verificación?» y el enlace «Ir a
QTPillo»; el contenido del modal no se imprime (vive en el overlay, fuera del documento); el QR se
imprime.

Estados no válidos, cada uno con su mensaje humano:

- **No encontrado**: «No encontramos un expediente con ese número. Revisa que esté completo». No
  distingue «no existe» de «sin permiso».
- **Número incompleto**.
- **Sin conexión** y **error**, con reintento.
- **Sin configurar**.
- **Respuesta inválida**, con código de soporte.

Mientras consulta se muestra un esqueleto con la forma del documento y `aria-busy`.

## Garantías

- Solo se pintan campos del contrato validados. Una clave no declarada (por ejemplo `placa` o
  `autor_id`) invalida la respuesta completa.
- Sin datos personales en el texto del documento. El e2e comprueba que no aparecen `autor`, `latitud`,
  `longitud`, `placa` ni `@`.
- Sin oráculo de enumeración: la base devuelve `null` y deja la fila en `auditoria_log`.

## Pruebas

- Vitest:
  - `verificacion.logica.spec.ts`: normalización, validador (íntegro, roto, purgado, sin eventos,
    extras, faltantes), mapas exhaustivos contra `Constants` de los tipos generados, formatos, frase
    ciudadana y las seis secciones de `AYUDA_VERIFICACION`.
  - `verificacion.service.spec.ts`, `qr.service.spec.ts`.
  - `ayuda-verificacion.component.spec.ts`: render de las seis secciones, cierre con «Entendido»,
    apertura con dedupe y opciones accesibles.
  - `expediente-publico.component.spec.ts`, `buscar.component.spec.ts`, cada uno también con el contexto del
    backoffice (búsqueda, lector QR, «Verificar otro» y salida en `/backoffice/…`; QR público). El
    primero cubre además «Referencia para consultas», el botón del modal (que no se abre al imprimir)
    y el modal de ayuda.
  - El modo documento se prueba en `app.component.spec.ts`.
- Playwright (`e2e/verificacion.spec.ts`, escritorio y móvil):
  - `/verificar` con axe en claro y oscuro, formato inválido y navegación.
  - Documento íntegro interceptado (`**/rest/v1/rpc/verificar_expediente`): con clave anon, sin
    cabecera de la app, con el resumen de la cadena y las referencias truncadas con copia, y axe en
    claro y oscuro.
  - Copiar enlace, cadena rota, `null`, respuesta con campos extra y ausencia de vocabulario de PII.
  - `QTP-2099-999999` contra el proyecto de desarrollo, sin interceptar.

## `data-testid`

`pantalla-verificar`, `input-expediente`, `btn-verificar`, `error-expediente`, `btn-leer-qr`, `visor-qr`,
`btn-cerrar-qr`, `que-comprueba`, `que-no-comprueba` ·
`franja-superior`, `cuerpo-documento`, `franja-inferior`, `lnk-ir-qtpillo`, `verificacion-cargando`,
`expediente-publico`, `resultado-integridad` (+ `data-integra`), `frase-integridad`, `datos-expediente`,
`dato-numero`, `dato-ciudad`, `dato-recibido`, `dato-decision`, `dato-infraccion`, `referencia-consulta`,
`evidencias-publicas`, `evidencias-conteo`, `evidencia-publica` (+ `data-tipo`), `huella-coincide`,
`huella-no-coincide`, `huella-sin-comparar`, `evidencia-purgada`, `cadena-custodia`, `cadena-resumen`,
`cadena-detalle`, `btn-ver-eventos`, `evento-publico`, `valor-crudo`, `sellos`, `sello`,
`sello-sin-registro`, `firma`, `firma-eventos`, `firma-pendiente`, `cierre-documento`,
`sin-datos-personales`, `verificado-en`, `acciones-documento`, `btn-como-leer`, `dialogo-como-leer`,
`btn-cerrar-como-leer`, `btn-copiar-enlace`, `anuncio-enlace`, `btn-imprimir`, `lnk-verificar-otro` ·
`expediente-no-encontrado`, `expediente-formato-invalido`, `verificacion-sin-conexion`,
`verificacion-sin-configurar`, `verificacion-respuesta-invalida`, `verificacion-error`,
`btn-reintentar-verificacion`. Compartidos: `hash-valor`, `hash-copiar`, `badge-estado`, `qr-codigo`,
`estado-vacio`, `esqueleto`.
