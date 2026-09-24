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
| `recibo-reporte.component.ts` | recibo: enviado (estado y `recibido_en` de la base) o guardado en el dispositivo; `recibo-aviso` trae el mensaje humano de la ingesta (p. ej. límite) con su código, nunca el detalle técnico |
| `cola-pendientes.component.ts` | indicador de la cola (también en `/mis-reportes`) con `data-motivo` `red`, `limite`, `sesion`, `consentimiento` o `validacion`; lista las capturas que no pueden enviarse desde la sesión con «Descartar del dispositivo» (confirmación) y avisa cuántas borró la purga por plazo (al arrancar la app y al iniciar la cola). En `limite` no ofrece «Reintentar»: la hora la fijó el servidor |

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
| `servicios/subida-evidencias.service.ts` | subida directa a `evidencias-originales/<uid>/<reporte_id>/<evidencia_id>.jpg` sin `upsert`; «ya existe» = éxito. Solo la usa el camino `rpc` |
| `servicios/almacen-cola.ts` | puerto `AlmacenCola` con adaptadores IndexedDB (`idb`, base `qtpillo-cola` v1, almacén `entradas`; `AlmacenColaIdb` acepta un `abrirBd` simulado en pruebas) y memoria. `EntradaCola` lleva `nombres_objeto` (nombre estable `<uuid>.<ext>` por foto, DA-20; `nombresObjetoDe(payload)`, `nombresObjeto(entrada)` lo deriva de `ruta_storage` si una entrada anterior no lo trae, `completarEntrada` al leer) y `recibos?` (`ReciboEnCola {orden, nombre, recibo: ReciboOriginalV1}`) |
| `servicios/cola-offline.service.ts` | `encolar` (fija `nombres_objeto`), `procesar`, `reconsentir`, `descartar`, `purgarVencidas` (al iniciar, antes del primer intento), `purgadas`, `enEsperaPorLimite`; backoff 2 s…5 min; serializada por instancia y exclusiva entre pestañas (Web Locks). Al enviar: si el adaptador expone `enviar(entrada, persistir)` (`api`) le delega la entrada entera y cada avance vuelve por `persistir` a IndexedDB como `enviando` antes del siguiente paso de red; si no (`rpc`), sube con `SubidaEvidenciasService` y llama a `ingerir`. El estado de error se escribe sobre el último avance (recibos y nombres incluidos). Con `limite` (DA-08) la entrada queda `pendiente` hasta `proximo_intento_en = ahora + esperaTrasLimite` sin backoff exponencial; `online`, `focus` y `forzar` no la adelantan y la cola sigue con las demás |
| `servicios/retencion-cola.ts` | `PLAZO_RETENCION_DISPOSITIVO_DIAS = 7`, `CODIGO_OTRA_SESION`, `NOMBRE_CERROJO`, `estaBloqueada`, `esPurgable`, `purgarVencidasEn(almacen, uid, ahora, ejecutor)` (lógica pura compartida por la cola y la purga al arrancar) |
| `servicios/purga-diferida.ts` | `purgarColaDiferida(inyector, cargar?)`: el inicializador de `app.config.ts` carga con `import()` el servicio de la purga (y con él la cola, sus tokens e `idb`), fuera del bundle inicial, y ejecuta la instancia raíz |
| `servicios/purga-arranque.service.ts` | `PurgaColaArranqueService` (raíz, N-05/DA-32): `purgarColaDiferida` llama a `ejecutar()` al arrancar, que espera `SesionService.listo()` **sin crear sesión** y purga con `purgarVencidasEn`; sin IndexedDB no hace nada; `purgadas` se suma en `qx-cola-pendientes` |
| `servicios/salida-sesion.service.ts` | `cerrarSesion()` (raíz): con capturas del `uid` sin enviar pregunta seguir en la sesión, salir y enviar después, o descartar y salir; lo usan «Salir» del backoffice y «Entrar con otra cuenta» |
| `ingesta/puerto-ingesta.ts` | `PUERTO_INGESTA`, `PuertoIngesta { ingerir(payload); enviar?(entrada, persistir) }`, `PersistirEntrada`, `ResultadoIngesta`, `ErrorIngesta` (`red`, `sesion`, `consentimiento`, `validacion`, `servidor`, `limite`), `mensajeErrorIngesta(tipo)`, `esperaTrasLimite(error, ahora)` (Retry-After o `ventana_minutos`; respaldo 60 min; 5 min..24 h), `leerRetryAfter`, `leerVentanaMinutos`. `clasificarErrorIngesta`: P0001 `limite_ingesta:` → `limite` (`ING-LIM-P0001`) con `ventana_minutos` del `details` JSON |
| `ingesta/ingesta-rpc.adapter.ts` | `rpc('crear_reporte')` con `p_*`; `sha256_servidor = hash_cliente`; `23505` → confirmación en `v_mis_reportes`. Sin `enviar`: la cola sube los originales |
| `ingesta/ingesta-api.adapter.ts` | `enviar(entrada, persistir)` (DA-20): por cada foto sin recibo vigente, `POST {apiUrl}/v1/reportes/{id}/originales` multipart (`archivo` + `nombre` estable) vía `ApiCustodiaCliente.postFormulario`; comprueba que el recibo devuelva `<uid>/<reporte_id>/<nombre>` (si no, `ING-VAL-RUTA` definitivo) y lo persiste ANTES del siguiente paso; después `ingerir(payload, recibos)` = `POST /v1/reportes` con `Qtpillo-Recibos`. `RELOJ_INGESTA` para la vigencia. Reglas: ver «Ingesta por la API» |
| `ingesta/ingesta-api.logica.ts` | lógica pura: `esReciboOriginalV1`, `esReporteCreadoV1` (forma, DA-26), `nombreNuevo(mime)`, `reciboVigente` (margen 5 min), `conRecibo`, `sinRecibos`, `renombrarEvidencia` (añade la foto a `renombradas`), `yaRenombrada`, `recibosOrdenados`, `clasificarProblema(status, problema, retryAfter)` (429 `limite_ingesta` → `limite` `ING-LIM-429` con `Retry-After`; 422 `recibo_original_invalido` → `ING-VAL-RECIBO`), `clasificarProblemaOriginal`, `desdeErrorApi(ErrorApi)` |
| `modelo.ts` | `construirPayload` → `IngestaReporteV1` + blobs de la cola |

## Qué guarda el dispositivo

- `localStorage['qtpillo.consentimiento']`: id, versión y huella del aviso aceptado, y la hora.
- IndexedDB `qtpillo-cola/entradas`: reportes sin confirmar (payload, fotos JPEG, `nombres_objeto`, `recibos`, estado, intentos, último código, `proximo_intento_en`). La entrada se borra cuando la base confirma, cuando la persona la descarta o, si ya no puede enviarse desde la sesión actual, a los 7 días de la captura (purga al arrancar la app y al iniciar la cola). Una entrada en espera por `limite` sigue pendiente: nunca se purga ni se lista para descartar.

## Ingesta por la API (DA-20, DA-21)

Con `PUBLIC_INGESTA_ADAPTADOR=api`, `IngestaApiAdapter.enviar` transporta también los originales; `rpc` queda para entornos sin API.

| paso | qué pasa | si falla |
|---|---|---|
| Nombre estable | `encolar` fija `nombres_objeto[i]` = último segmento de `payload.evidencias[i].ruta_storage` (`<uuid>.<ext>`); todos los reintentos suben con el MISMO nombre | — |
| Original | `POST /v1/reportes/{reporte_id}/originales` multipart `archivo` (Blob con su MIME) + `nombre`, Bearer del ciudadano; 201 (nuevo) o 200 (mismo contenido, recibo nuevo). El recibo debe traer `ruta_storage = <uid>/<reporte_id>/<nombre>` igual a la del payload; se guarda en IndexedDB **antes** de la siguiente petición | ruta distinta → `ING-VAL-RUTA` (definitivo); 403 `ruta_ajena` → `ING-VAL-RUTA-AJENA`; 400/413/415/422 → `validacion`; 502 `storage_no_disponible` → `ING-SRV-STORAGE` (backoff); 502 `auditoria_no_disponible` → `ING-SRV-AUDITORIA` (backoff; el siguiente intento recibe 409); 429 → `limite` |
| 409 `original_ya_subido` | otro contenido ocupa ese nombre: `nombreNuevo` (`crypto.randomUUID()` + extensión del MIME) escrito en `nombres_objeto`, en la ruta del blob y en `payload.evidencias[i].ruta_storage`, con la foto en `EntradaCola.renombradas`, **antes** de volver a subir; una sola vez por foto en toda la vida de la entrada | si repite, en la misma ejecución o en otra (p. ej. tras un 502 `auditoria_no_disponible`) → `ING-VAL-ORIGINAL` (definitivo): como máximo dos originales sin constancia por foto (el del nombre estable y el del único renombre) |
| Recibo vigente | un recibo vale si le quedan más de 5 min (`expira_en − 5 min > ahora`); si no, se repone con el mismo nombre (200) | — |
| Reporte | `POST /v1/reportes` con el payload intacto y `Qtpillo-Recibos: r1,r2,r3` (uno por foto, en su orden); 201 `reporte_creado.v1` → recibo con estado y `recibido_en` del servidor | 409 → confirmación en `v_mis_reportes` (`ya_recibido`); 422 `recibo_original_invalido` → recibos borrados, re-subida con los mismos nombres y un reintento en la misma ejecución; si repite → `ING-VAL-RECIBO` (definitivo); 413 → `validacion` (no se reintenta el mismo cuerpo); 429 `limite_ingesta` + `Retry-After` → `limite` |

Toda respuesta 2xx se valida contra el tipo generado (`recibo_original.v1`, `reporte_creado.v1`): si no cumple, fallo cerrado `ING-SRV-FORMA`. El e2e `e2e/api-local.spec.ts` recorre estos caminos contra la API local (`services/api` en `:8000`).

## Límite de ingesta (DA-08)

La base rechaza con P0001 `limite_ingesta: …` (`details` JSON con `eje`, `ventana_minutos`, `maximo`) y la API con 429 `problema.v1 {code: 'limite_ingesta'}` + `Retry-After` en segundos. La web lo tipa como `limite`: la entrada queda en el dispositivo hasta `Retry-After` (api) o la ventana (rpc), con respaldo de 60 min y acotada a 5 min..24 h; el recibo y `qx-cola-pendientes` muestran «Enviaste muchos reportes en poco tiempo. Tu reporte está guardado en este teléfono y lo enviaremos automáticamente más tarde.» sin eje, máximo ni ventana.

## `data-testid`

`indicador-pasos`, `cola-pendientes` (`data-cantidad`, `data-motivo`), `btn-reintentar-cola`, `cola-bloqueadas`, `captura-bloqueada` (`data-reporte`), `btn-descartar-captura`, `aviso-purga-cola`, `cola-mensaje`, `btn-consentir`, `visor-camara`, `zona-tap`, `reticulo`, `estado-gps`,
`btn-disparar`, `contador-fotos`, `instruccion-captura`, `btn-revisar`, `miniaturas`, `btn-quitar-foto`, `btn-otra-foto`,
`input-descripcion`, `btn-enviar`, `recibo-reporte` (`data-reporte-id`, `data-envio`), `recibo-aviso`, `btn-ver-mis-reportes`, `btn-reportar-otra`.
