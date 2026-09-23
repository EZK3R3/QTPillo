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
  - `fraseIntegridad` (§13) y `clasificarError` (`VER-RED` o `VER-SRV`).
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
- `evidencias-publicas.component.ts`: tabla con tipo y orden, huella (`qx-hash`), tamaño y «Huella del
  dispositivo coincide» o «no coincide» (nada si viene `null`). Las purgadas se rotulan «Archivo
  eliminado por retención, huella conservada».
- `cadena-publica.component.ts`: génesis, cabeza, primer y último evento, y un `<details>` con la
  línea de eventos (punto y línea, §9.3). Cada evento muestra secuencia, acción, tipo de actor, hora
  al minuto y hash truncado. Si la cadena está rota, los puntos quedan neutros: la salida pública no
  trae `primera_ruptura`.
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
   técnica con el número de eventos y el hash de cabeza.
2. Expediente: número, `qx-state-badge`, ciudad, recepción al minuto y decisión final al día. El
   código de infracción y el artículo solo aparecen si llegan.
3. Evidencias.
4. Cadena de custodia.
5. Sellos de tiempo (proveedor, estado, día de confirmación y hash sellado), o «Sello de tiempo
   pendiente».
6. Firma: eventos firmados y huella de la clave, o «Firma pendiente».
7. «Este expediente no contiene datos personales.» y la hora de la verificación.
8. Acciones: «Copiar enlace», «Imprimir o guardar PDF» (`window.print()`, que abre antes el
   desplegable de eventos; también lo hace `beforeprint`) y «Verificar otro».
9. QR del enlace (`qx-qr-codigo`).

`@media print` oculta las acciones y el enlace «Ir a QTPillo»; el QR se imprime.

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
    extras, faltantes), mapas exhaustivos contra `Constants` de los tipos generados, formatos y frase.
  - `verificacion.service.spec.ts`, `qr.service.spec.ts`.
  - `expediente-publico.component.spec.ts`, `buscar.component.spec.ts`, cada uno también con el contexto del
    backoffice (búsqueda, lector QR, «Verificar otro» y salida en `/backoffice/…`; QR público).
  - El modo documento se prueba en `app.component.spec.ts`.
- Playwright (`e2e/verificacion.spec.ts`, escritorio y móvil):
  - `/verificar` con axe en claro y oscuro, formato inválido y navegación.
  - Documento íntegro interceptado (`**/rest/v1/rpc/verificar_expediente`): con clave anon, sin
    cabecera de la app, con los hashes truncados y copia, y axe en claro y oscuro.
  - Copiar enlace, cadena rota, `null`, respuesta con campos extra y ausencia de vocabulario de PII.
  - `QTP-2099-999999` contra el proyecto de desarrollo, sin interceptar.

## `data-testid`

`pantalla-verificar`, `input-expediente`, `btn-verificar`, `error-expediente`, `btn-leer-qr`, `visor-qr`,
`btn-cerrar-qr`, `que-comprueba`, `que-no-comprueba` ·
`franja-superior`, `cuerpo-documento`, `franja-inferior`, `lnk-ir-qtpillo`, `verificacion-cargando`,
`expediente-publico`, `resultado-integridad` (+ `data-integra`), `frase-integridad`, `datos-expediente`,
`dato-numero`, `dato-ciudad`, `dato-recibido`, `dato-decision`, `dato-infraccion`, `evidencias-publicas`,
`evidencias-conteo`, `evidencia-publica` (+ `data-tipo`), `huella-coincide`, `huella-no-coincide`,
`evidencia-purgada`, `cadena-custodia`, `cadena-eventos`, `cadena-detalle`, `btn-ver-eventos`,
`evento-publico`, `valor-crudo`, `sellos`, `sello`, `sello-pendiente`, `firma`, `firma-eventos`,
`firma-pendiente`, `cierre-documento`, `sin-datos-personales`, `verificado-en`, `acciones-documento`,
`btn-copiar-enlace`, `anuncio-enlace`, `btn-imprimir`, `lnk-verificar-otro` ·
`expediente-no-encontrado`, `expediente-formato-invalido`, `verificacion-sin-conexion`,
`verificacion-sin-configurar`, `verificacion-respuesta-invalida`, `verificacion-error`,
`btn-reintentar-verificacion`. Compartidos: `hash-valor`, `hash-copiar`, `badge-estado`, `qr-codigo`,
`estado-vacio`, `esqueleto`.
