# Captura ciudadana (`/reportar`)

Flujo de cuatro pasos con indicador accesible (`qx-indicador-pasos`): **aviso → captura → revisión → recibo**.
Una acción principal por pantalla. No existe galería ni `<input type="file">`.

## Pantallas y componentes

| archivo | qué hace |
|---|---|
| `captura.routes.ts` | `CAPTURA_ROUTES`; sus `providers` salen de `proveedores.ts` |
| `reportar.component.ts` | máquina de pasos; arma el payload y lo guarda en la cola ANTES de la red |
| `consentimiento.component.ts` | aviso vigente pintado con `qx-markdown`; `btn-consentir` |
| `visor-camara.component.ts` | `getUserMedia` (cámara trasera), tap obligatorio, GPS visible, disparador 72 px, contador «n de 3» |
| `reticulo.component.ts` | retículo 2 px que converge sobre el punto tocado |
| `revision-reporte.component.ts` | miniaturas sin recorte, quitar foto, tipo de vehículo y descripción (≤ 500) opcionales |
| `recibo-reporte.component.ts` | recibo: enviado (estado y `recibido_en` de la base) o guardado en el dispositivo |
| `cola-pendientes.component.ts` | indicador de la cola (también en `/mis-reportes`); lista las capturas que no pueden enviarse desde la sesión con «Descartar del dispositivo» (confirmación) y avisa cuántas borró la purga por plazo |

## Servicios

| archivo | contrato |
|---|---|
| `servicios/consentimiento.service.ts` | aviso vigente de `avisos_legales`; compara SHA-256 del `contenido_md` con `sha256` de la base; guarda `{aviso_legal_id, sha256, version, aceptado_en}` en `localStorage['qtpillo.consentimiento']` |
| `servicios/camara.service.ts` | estados `activa`, `denegada`, `no_disponible`, `ocupada`; instrucciones de permiso por navegador; apaga las pistas al destruirse |
| `servicios/gps.service.ts` | `watchPosition` de alta precisión; estados `buscando`, `listo`, `sin_permiso`, `no_disponible` |
| `servicios/imagen.service.ts` | `limites_captura()` con respaldo del contrato; `calcularDimensiones`; `recodificarJpeg` (calidad descendente y reducción hasta `max_bytes`) |
| `servicios/tap.ts` | `tapAFotograma`: fracción del visor → coordenadas normalizadas del fotograma (corrige `object-fit: cover`) |
| `servicios/hash.service.ts` | `sha256Hex` con WebCrypto sobre los bytes exactos que se suben |
| `servicios/huella.service.ts` | SHA-256 de userAgent, plataforma, idioma, zona horaria y resolución, truncado a 32 hex |
| `servicios/subida-evidencias.service.ts` | subida a `evidencias-originales/<uid>/<reporte_id>/<evidencia_id>.jpg` sin `upsert`; «ya existe» = éxito |
| `servicios/almacen-cola.ts` | puerto `AlmacenCola` con adaptadores IndexedDB (`idb`, base `qtpillo-cola`) y memoria |
| `servicios/cola-offline.service.ts` | `encolar`, `procesar`, `reconsentir`, `descartar`, `purgarVencidas` (al iniciar, antes del primer intento), `purgadas`; backoff 2 s…5 min; serializada por instancia y exclusiva entre pestañas (Web Locks) |
| `servicios/retencion-cola.ts` | `PLAZO_RETENCION_DISPOSITIVO_DIAS = 7`, `CODIGO_OTRA_SESION`, `estaBloqueada`, `esPurgable` (lógica pura) |
| `servicios/salida-sesion.service.ts` | `cerrarSesion()` (raíz): con capturas del `uid` sin enviar pregunta seguir en la sesión, salir y enviar después, o descartar y salir; lo usan «Salir» del backoffice y «Entrar con otra cuenta» |
| `ingesta/puerto-ingesta.ts` | `PUERTO_INGESTA`, `ResultadoIngesta`, `ErrorIngesta` (`red`, `sesion`, `consentimiento`, `validacion`, `servidor`) |
| `ingesta/ingesta-rpc.adapter.ts` | `rpc('crear_reporte')` con `p_*`; `sha256_servidor = hash_cliente`; `23505` → confirmación en `v_mis_reportes` |
| `ingesta/ingesta-api.adapter.ts` | `POST {apiUrl}/v1/reportes` con Bearer; `problem+json`; `409` → confirmación |
| `modelo.ts` | `construirPayload` → `IngestaReporteV1` + blobs de la cola |

## Qué guarda el dispositivo

- `localStorage['qtpillo.consentimiento']`: id, versión y huella del aviso aceptado, y la hora.
- IndexedDB `qtpillo-cola/entradas`: reportes sin confirmar (payload, fotos JPEG, estado, intentos, último código). La entrada se borra cuando la base confirma, cuando la persona la descarta o, si ya no puede enviarse desde la sesión actual, a los 7 días de la captura.

## `data-testid`

`indicador-pasos`, `cola-pendientes`, `cola-bloqueadas`, `captura-bloqueada` (`data-reporte`), `btn-descartar-captura`, `aviso-purga-cola`, `cola-mensaje`, `btn-consentir`, `visor-camara`, `zona-tap`, `reticulo`, `estado-gps`,
`btn-disparar`, `contador-fotos`, `instruccion-captura`, `btn-revisar`, `miniaturas`, `btn-quitar-foto`, `btn-otra-foto`,
`input-descripcion`, `btn-enviar`, `recibo-reporte` (`data-reporte-id`, `data-envio`), `btn-ver-mis-reportes`, `btn-reportar-otra`.
