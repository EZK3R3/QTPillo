# Estudio de impacto de privacidad — QTPillo

| campo | valor |
|---|---|
| Documento | Estudio de impacto de privacidad (EIP) del piloto QTPillo |
| Versión | 1.2 |
| Fecha | 2026-09-29 |
| Estado | Borrador para aprobación del responsable del tratamiento |
| Marco | Circular Externa SIC 002 de 2024 (instrucciones I a X, en especial la IV); Ley 1581 de 2012; Decreto 1377 de 2013, compilado en el Decreto 1074 de 2015; Circular Externa SIC 005 de 2017 y Título V de la Circular Única (versión del 29-09-2022) |
| Responsable del tratamiento | Organismo de tránsito del piloto (demostración). Datos reales y evaluación del RNBD pendientes antes de recibir reportes de ciudadanos reales (aceptado por el usuario el 2026-09-27; [HANDOVER](../HANDOVER.md) §4) |
| Encargado | Quipux S.A.S., operador tecnológico (Cra. 43A n.º 3 Sur-130, Medellín) |
| Producción | Portal público `https://app.qtpillo.com`, construido con la galería del modo demo (`PUBLIC_CAPTURA_GALERIA=demo`), backoffice, API y MCP en un VPS de Hostinger (EE. UU.) con Dokploy; base de datos, Auth, Storage y Realtime en Supabase (`qtpillo-development`, AWS us-east-2) |
| Próxima revisión | Antes de recibir reportes de ciudadanos reales; después, cada seis meses o ante un cambio sustancial del tratamiento |

Convenciones: «[verificar]» marca un dato que no está confirmado; «[pendiente]», una acción abierta; «interpretación», una conclusión del equipo, no el texto de la norma. SI-01 a SI-05 son los pendientes del sistema registrados, con su acción, en [HANDOVER](../HANDOVER.md) §4. El marco normativo completo está en [requisitos.md](../requisitos.md) §5, las decisiones de privacidad y accesibilidad (DA-63 a DA-71, DA-74 y DA-75) en [decisiones.md](../arquitectura/decisiones.md) §11 y la del asistente conversacional (DA-72) en su §10, con su normativa en [asistente.md](../arquitectura/asistente.md).

## 1. Por qué se hace este estudio

La Circular Externa SIC 002 de 2024 (21-ago-2024) instruye que, previo al diseño y desarrollo de la IA y cuando sea probable un alto riesgo de afectación a los titulares, se haga y documente un estudio de impacto de privacidad con, como mínimo: (a) una descripción detallada de las operaciones de tratamiento, (b) una evaluación de los riesgos específicos para los derechos y libertades de los titulares, con su identificación y clasificación, y (c) las medidas previstas para evitar que los riesgos se materialicen. La instrucción I exige ponderar idoneidad, necesidad, razonabilidad y proporcionalidad en sentido estricto.

Factores de alto riesgo presentes en QTPillo (interpretación):

- Análisis con inteligencia artificial de imágenes tomadas en la vía pública, con terceros identificables (rostros, placas, posibles menores de edad).
- Ubicación precisa y hora de cada hecho, más identificadores del dispositivo.
- Uso del resultado por una autoridad para decidir si inicia un proceso contravencional.
- Cierres automáticos sin revisión humana: «No verificable» (`descartado`) y duplicados exactos.
- Transmisión internacional a proveedores de nube y de inteligencia artificial, y consultas a servicios públicos de terceros.
- Un asistente conversacional con IA abierto a cualquier visitante, en el que una persona puede escribir datos personales aunque se le pida no hacerlo.
- Verificación pública de expedientes.
- Producción pública con responsable y canales de demostración.

Conclusión: el tratamiento entra en el supuesto de probable alto riesgo y requiere este estudio antes de recibir reportes reales (interpretación).

## 2. Descripción del tratamiento

### 2.1 Finalidades

1. Recibir el reporte ciudadano de una posible infracción de tránsito con evidencia capturada en vivo (escritura primero en el dispositivo y después en la nube, en una sola transacción).
2. Proteger la integridad de la evidencia: SHA-256 en el dispositivo y en el servidor, cadena de custodia encadenada por hash, firma Ed25519 de las decisiones y sellos de tiempo.
3. Evaluar la autenticidad de la evidencia (motor anti-fraude y detección de imagen generada por IA) y proponer el código de infracción de la Resolución 3027 de 2010 (VLM y motor de reglas).
4. Permitir la decisión de una persona autorizada (aprobar, rechazar, devolver o marcar duplicado). Ninguna infracción se aprueba sin revisión humana; el descarte y el duplicado exacto son automáticos.
5. Poner el expediente a disposición de la autoridad de tránsito mediante integraciones (MCP y espejo REST), que pueden consultar expedientes en cualquier estado.
6. Mostrar al ciudadano el estado de sus reportes y permitir la verificación pública de integridad sin datos personales.
7. Prevenir abusos (límites de ingesta, duplicados) y proteger la seguridad del servicio (auditoría).
8. Producir estadísticas agregadas con supresión de celdas pequeñas y, con autorización opcional, medir el uso de la aplicación.
9. Resolver dudas sobre el uso del servicio, los estados, la privacidad, las infracciones y el pico y placa con un asistente conversacional con IA de Innti, sin guardar las conversaciones.
10. Leer en voz alta, cuando la persona lo pide, el contenido de la aplicación (una página, un texto seleccionado o una respuesta del asistente), con la voz de su dispositivo o con la voz de QTPillo generada en el servidor propio, sin guardar el texto ni el audio.

### 2.2 Titulares

| titular | relación con el tratamiento |
|---|---|
| Ciudadano que reporta | Autor del reporte; sesión anónima por defecto, correo solo si vincula una cuenta |
| Terceros en las fotos | Conductor y propietario del vehículo reportado (placa), peatones, otros conductores, posibles menores de edad |
| Personal autorizado | Validadores y administradores: su identificador queda en decisiones, accesos y eventos de custodia |
| Público general | Quien consulta la verificación pública (se audita la consulta sin IP) |
| Clientes de integración | Sistemas autorizados que consultan o deciden con api key y scopes |
| Quien usa el asistente | Cualquier visitante del portal (con o sin sesión) y el personal del backoffice; no necesita cuenta ni queda un identificador persistente |
| Quien usa la lectura en voz | Cualquier visitante del portal y el personal del backoffice; el texto leído puede contener datos de la propia persona (sus reportes) o, en el backoffice, de ciudadanos y terceros de los expedientes |

### 2.3 Inventario de datos

| dato | origen | dónde se guarda | quién accede | finalidad | conservación en el sistema |
|---|---|---|---|---|---|
| Fotos originales (1 a 3) con EXIF de lista blanca: fecha y desfase, GPS (lat., long., altitud, error horizontal), Make/Model derivados del dispositivo, orientación, software | Cámara (en vivo); galería solo en modo demo declarado | Bucket privado `evidencias-originales` (Supabase Storage, AWS us-east-2) | Worker; administrador por la API con motivo registrado; detector remoto de imagen generada | Evidencia; análisis de autenticidad | Binario borrado 90 días después de la decisión final; el SHA-256 permanece. El EXIF saneado de la fila (`evidencias.exif_saneado`: GPS exacto, altitud, marca y modelo) **sin plazo implementado** (ver R11) |
| Derivadas: redactada (rostros y placas de terceros difuminados), miniatura, mapa forense | Worker | Bucket `evidencias-derivadas` | Validador y administrador (con registro de acceso); el autor ve redactada y miniatura | Revisión humana; seguimiento | **Sin plazo implementado** (ver R11) |
| Ubicación (punto geográfico) y precisión del GPS | GPS del dispositivo | `public.reportes` | Validador, administrador; integraciones con `datos_personales:leer` | Lugar del hecho; pico y placa; coherencia anti-fraude | `reportes.ubicacion` se redondea a 3 decimales (≈100 m) al purgar, 365 días después de la decisión final; la copia exacta en `evidencias.exif_saneado` no se purga |
| `recibido_en` (servidor) y `capturado_en` (dispositivo) | Servidor / dispositivo | `public.reportes` | Validador, administrador; `recibido_en` al minuto en la verificación pública | Hora probatoria; detección de capturas antiguas | Se conservan |
| Metadatos de la captura (`metadatos_captura.v1`): UA Client Hints (modelo, plataforma, móvil), ajustes de cámara, procedencia de cada dato, objetivo marcado | Dispositivo | `public.reportes` | Validador, administrador | Coherencia anti-fraude; vehículo objetivo | Modelo, Make y Model se eliminan de `metadatos_captura` al purgar; persisten en `evidencias.exif_saneado` |
| Huella del dispositivo: SHA-256 truncado a 32 hex de userAgent, plataforma, idioma, zona horaria y resolución | Dispositivo | `reportes.fingerprint_dispositivo` | Base (límite de ingesta); personal | Límite por dispositivo; anti-fraude | **Sin plazo implementado** (ver R11) |
| Punto tocado (`tap_x`, `tap_y`) y caja del vehículo | Dispositivo | `public.reportes` / metadatos | Validador | Identificar el vehículo objetivo | Se conservan |
| Tipo de vehículo (opcional) | Ciudadano | `public.reportes` | Validador | Clasificación | Se conserva |
| Descripción libre (opcional, con aviso de no incluir datos personales) | Ciudadano | `reportes.descripcion_ciudadano` | Validador, administrador | Contexto del hecho | Se anula al purgar (365 días; 30 si «descartado») |
| Placa del vehículo reportado | Lectura sobre la derivada (VLM; OCR en la nube inactivo) | `vehiculos_reporte.placa` | En claro en el backoffice y para integraciones con `datos_personales:leer`; enmascarada en el resto | Identificación del vehículo para la autoridad | Se anula al purgar |
| Contexto geotemporal (clima, tipo de vía, posición solar) | Open-Meteo y Overpass, consultados desde el worker con coordenadas exactas y fecha | `contexto_reporte` | Validador | Coherencia de la evidencia | Se borra al purgar |
| Resultados del análisis (señales, score, banda, vetos) y propuestas de código | Worker | Esquema `antifraude`, `clasificaciones` | Validador, administrador; integraciones con scope | Apoyo a la decisión | Se conservan: `ejecutar_retencion()` no los toca (sin plazo implementado) |
| Decisión, categoría y motivo (10 a 2000 caracteres) | Validador | `decisiones` | Validador, administrador; el autor ve estado y código confirmado | Decisión humana | Motivo anulado al purgar; su hash queda en la cadena |
| Identificador de cuenta (sesión anónima), correo opcional, rol, alias | Supabase Auth | `auth.users`, `perfiles` | Sistema; personal ve «ciudadano», nunca el identificador | Autoría; seguimiento; acceso | Alias anulado 30 días después del último reporte cerrado; cuentas y correos **sin plazo** (ver R11) |
| IP y agente de usuario | Peticiones a la API de custodia | `auditoria_log` | Administración (la web no los consulta) | Seguridad | Anonimizados a los 90 días; filas borradas a los 365 |
| IP y agente de usuario en registros de plataforma | Conexiones a Supabase y al proxy del VPS | Registros del proveedor de base de datos y del proxy (Traefik) | Operadores de cada plataforma | Operación y seguridad | Según la configuración de cada proveedor [pendiente de inventariar] |
| Accesos a evidencias (actor, tipo, motivo) y demás eventos de custodia | Sistema | `custodia_eventos` (`evidencia_accedida` y otros) y `auditoria_log` | Personal autorizado | Trazabilidad | Cadena sin plazo, sin datos personales en el payload; `actor_id` (identificador de la cuenta de quien reportó o decidió) fuera del payload, parte del hash, sin plazo |
| Almacenamiento local: sesión, consentimiento, tema, recordatorio de pico y placa (un dígito), aviso de instalación, preferencias de accesibilidad y de privacidad; cola IndexedDB con originales (EXIF y GPS), payload, huella y recibos | Aplicación web | Dispositivo | Solo la persona | Funcionamiento; envío diferido | Pendientes de la sesión: hasta envío o descarte; bloqueados: se purgan al abrir la app pasados 7 días desde la captura; preferencias: hasta que se borren |
| Conversación con el asistente: preguntas, respuestas, resultados de las herramientas y pantalla actual (la ruta del mapa, sin identificadores). Antes de enviar, la web reemplaza las placas por `[PLACA_n]` y oculta correos, celulares y documentos; la API los vuelve a ocultar | La persona, en el panel del asistente | Memoria de la pestaña; en tránsito por la API y el gateway de IA de Quipux; nunca en disco ni en la base | La persona; la API solo durante la petición; la pasarela de IA | Responder la consulta (finalidad 9) | No se conserva: se borra al recargar o cerrar la página. La API registra por respuesta solo métricas (duración, tokens, rondas, audiencia, versiones), nunca el contenido. Lo que conserve la pasarela de IA [verificar] |
| Texto que se lee con la voz de QTPillo: frases de hasta 300 caracteres de la página, de la selección o de la respuesta del asistente, y la velocidad elegida | La persona, al pedir la lectura con la voz de QTPillo (o con la automática cuando la del dispositivo no es fiable) | En tránsito hacia la API y en su memoria solo mientras se genera el audio; nunca en disco, en la base ni en caché | La persona; la API durante la petición | Leer en voz alta (finalidad 10) | No se conserva ni el texto ni el audio; la API registra por petición solo caracteres, frases, duraciones y resultado. Con la voz del dispositivo el texto no sale del equipo |
| Identidad del límite del asistente: IP (última entrada de `X-Forwarded-For`) o identificador de la cuenta, y el rol del personal | Petición HTTP; JWT verificado; `perfiles.rol` | Memoria del proceso de la API | Nadie (no se consulta ni se exporta) | Evitar abusos; elegir la audiencia | Ventana de 10 minutos para el límite y 5 minutos para el rol; se pierde al reiniciar el proceso; no viaja al proveedor de IA |
| Identidad del límite de la voz de QTPillo: IP (última entrada de `X-Forwarded-For`) o identificador de la cuenta | Petición HTTP; JWT verificado si se envía | Memoria del proceso de la API | Nadie (no se consulta ni se exporta) | Evitar abusos | Ventana de 10 minutos; se pierde al reiniciar el proceso |
| Eventos de uso (opcional): vistas por patrón de ruta, embudo de captura, errores por código, Web Vitals, ajustes de accesibilidad, resultado de verificaciones, plataforma, pantalla y modo; `visita_id` aleatorio por carga | Navegador, solo con autorización (GPC la apaga) | Tabla `eventos_uso` (lote 99) | Validador y administrador, en agregado | Medición del servicio | 90 días; topes de 3 000 eventos por día de Bogotá y 300 por visita; sin IP ni JWT |

Datos sensibles: el sistema detecta rostros solo para difuminarlos; no crea plantillas biométricas ni identifica personas (la Ley 1581 de 2012, art. 5, califica como sensibles los datos biométricos). No se piden datos sensibles ni datos de menores de edad. Las imágenes de la vía pública no se tratan como datos de naturaleza pública por el solo hecho de ser accesibles (Circular 002 de 2024, instrucción IX, por analogía; interpretación).

### 2.4 Sistemas, proveedores y ubicación

| componente | proveedor | ubicación | rol | estado |
|---|---|---|---|---|
| Base de datos, Auth, Storage, Realtime, correo de acceso | Supabase, sobre AWS región us-east-2 | Estados Unidos (país con nivel adecuado según la SIC) | Encargado (subencargado de Quipux) | Contrato de transmisión [pendiente]; correo con el SMTP integrado del proveedor, que solo entrega a direcciones autorizadas |
| Aplicación web, API de custodia, worker y servidor MCP | Hostinger (VPS KVM 4, Ubuntu 24.04, Dokploy) | Estados Unidos | Encargado | Contrato de transmisión [pendiente] |
| Pasarela de IA (VLM NeuroCNT, evaluador normativo, detección de imagen generada por IA) | Quipux, pasarela LiteLLM propia (`litellm.quipux.com`); modelos detrás de la pasarela [verificar] | [verificar: país donde se procesan los modelos] | Encargado | Retención cero registrada para el original (`zdr_contrato`, vigente hasta 2026-12-31, HANDOVER §4); retención del análisis de la versión difuminada [pendiente]; el worker solo llama a hosts de su allowlist |
| Asistente conversacional | Quipux, la misma pasarela LiteLLM (`litellm.quipux.com`), modelo `innti-dev`; proveedor final del modelo [verificar], con indicio de MiniMax por el formato de llamadas a herramientas observado en la evaluación | [verificar: país donde se procesa el modelo] | Encargado | Recibe solo texto minimizado desde la API (sin imágenes, identificadores ni datos personales reconocibles); la clave solo viaja a ese host por HTTPS; retención del texto en la pasarela [pendiente]; contrato de transmisión [pendiente] (A03, A22) |
| Voz de QTPillo (síntesis de voz) | Propia: modelo Piper `es_ES-carlfm-x_low` (MIT; entrenado desde cero con un dataset de dominio público) sobre ONNX Runtime, dentro de la API, en el VPS de Hostinger | Estados Unidos | Encargado (Hostinger, como el resto de la API) | Sin terceros ni proveedor de IA externo; el modelo va dentro de la imagen de la API, descargado al construir con SHA-256 fijado (DA-74) |
| Contexto geotemporal | Open-Meteo (archivo histórico) y Overpass API (OpenStreetMap) | [verificar: país de cada servicio] | Terceros que reciben coordenadas exactas y fecha desde el worker, sin fotos ni identificadores del ciudadano | Activo en producción (`QTPILLO_ENTORNO=produccion`, `infra/despliegue/README.md`) |
| Lectura de placas en la nube | Plate Recognizer Cloud | — | Encargado si se activa | Inactivo (sin URL ni token) |
| CAPTCHA | Cloudflare Turnstile | — | Encargado si se activa | Inactivo (sin clave) |
| Detector de vehículos | MediaPipe EfficientDet-Lite0, en el dispositivo; pesos descargados en el build y servidos desde el propio origen | Dispositivo | — | Sin transferencia; el video no sale del teléfono. Licencia de los pesos sin confirmar (`detector.manifiesto.json`, `licencia_confirmada: false`; ver A17) |
| Difuminado de rostros y placas | EgoBlur Gen2 (Meta), Apache-2.0, en el worker | Servidor del worker (Hostinger) | — | Sin transferencia adicional |
| Fuentes tipográficas | Lato y JetBrains Mono con @fontsource (OFL-1.1), servidas desde el propio origen | — | — | Sin Google Fonts en `index.html` |

## 3. Flujos de datos

| etapa | qué ocurre | datos | quién accede | controles |
|---|---|---|---|---|
| 1. Captura | La PWA pide cámara y ubicación; el detector local marca el vehículo; se codifica el JPEG con EXIF de lista blanca; se calcula el SHA-256 y la huella del dispositivo | Fotos, GPS, metadatos, huella, tap | La persona | Sin galería fuera del modo demo; `Permissions-Policy` con cámara y ubicación solo del propio origen; detector sin red; sin vehículo marcado no se dispara |
| 2. Dispositivo | El reporte se escribe en IndexedDB antes de tocar la red; se envía con la app abierta cuando hay conexión | Originales con EXIF y GPS, payload, recibos | La persona | Purga al abrir la app de lo bloqueado con más de 7 días; descarte manual; cerrojo entre pestañas; nada personal en la caché del service worker |
| 3. Nube | Subida al bucket privado (solo INSERT) y `crear_reporte()` en una transacción con aviso aceptado; asignación del número de expediente | Todo lo anterior | Autor (RLS por `auth.uid()`), worker | HTTPS; JWT de la sesión; RLS deny-by-default; límite de ingesta por autor y dispositivo en la base |
| 4. Análisis con IA | El worker (VPS) descarga el original, recalcula el SHA-256, guarda el EXIF saneado (`evidencias.exif_saneado`), crea las derivadas, calcula señales y score, consulta el contexto geotemporal, pide la propuesta de código al VLM sobre la derivada y la detección de imagen generada sobre el original | Original, EXIF saneado, derivadas, coordenadas y fecha, placa | Rol `qtpillo_worker` sin BYPASSRLS; pasarela de IA; servicios públicos de contexto | Configuración solo desde el perfil de ejecución vigente; allowlist de hosts; cierre automático con banda «descartar» y de duplicados exactos |
| 5. Decisión humana | El validador revisa la derivada redactada, la score card, las propuestas y la cadena; decide por la API con motivo; la decisión se firma con la clave montada en producción | Derivadas, metadatos, placa, score, propuestas | Validador; administrador (original con motivo) | RLS; decisión solo por la API; sin autoevaluación; confirmación de código y literal; registro de cada acceso en la cadena |
| 6. Integración con la autoridad | Consulta y decisión por MCP o REST; consulta expedientes en cualquier estado, también antes de la revisión humana (`packages/dominio/src/qtpillo_dominio/casos_uso/integracion.py`) | Expediente; placa completa y ubicación solo con el scope `datos_personales:leer` | Clientes de integración | Api key con hash; scopes por herramienta; auditoría de cada llamada; decisión con validador identificado |
| 7. Verificación pública | `verificar_expediente()` con la clave anónima | Número, estado, ciudad, `recibido_en` al minuto, fecha de decisión, código y artículo si está aprobado, hashes, eventos (acción, tipo de actor, minuto, hash), sellos y firma | Cualquier persona | Sin ubicación, placa, descripción, motivos, alias ni `actor_id`; la web rechaza respuestas con claves no declaradas; no distingue «no existe» de «sin permiso» |
| 8. Retención | `ejecutar_retencion()` diario (pg_cron) y reconciliación del borrado | Originales, campos personales del reporte, alias, auditoría | Sistema | Eventos de retención en la cadena; la cadena sigue íntegra después de purgar. No toca `evidencias.exif_saneado`, `fingerprint_dispositivo`, `autor_id`, las derivadas, los resultados del análisis ni `custodia_eventos.actor_id` |
| 9. Asistente | La persona abre el panel y pregunta; la web oculta sus datos personales y envía el historial reciente (hasta 24 mensajes); la API lo vuelve a ocultar, añade el conocimiento curado y lo envía al gateway de IA; las herramientas (catálogo, pico y placa, verificación, cifras) se ejecutan en el dispositivo y solo su resultado, sin placa, vuelve al modelo | Texto de la conversación, resultados de herramientas, pantalla actual | La persona; la API durante la petición; la pasarela de IA | Aviso de IA y de datos personales antes del primer envío (Circular 002 de 2024, instrucción VII); ocultación en cliente y servidor; la placa como `[PLACA_n]`; sin persistencia; logs sin contenido; audiencia pública sin información del personal; herramientas de solo lectura; límites de uso |
| 10. Lectura en voz | La persona pide escuchar una página, activa la lectura de lo que selecciona o escucha una respuesta del asistente; con la voz del dispositivo todo ocurre en el equipo; con la de QTPillo la web envía cada frase a `POST /v1/voz/audio` y reproduce el audio que vuelve | Texto de la página, de la selección o de la respuesta; velocidad | La persona; la API durante la petición | Elección explícita de la voz en el panel, con la diferencia dicha en cada opción; la automática prefiere la del dispositivo cuando es fiable; HTTPS; sin conservación ni caché; la línea de registro de la voz no lleva texto, IP ni JWT (el registro de acceso de la plataforma guarda la IP de cada petición, como en el resto de la API, §2.3); nunca se lee el valor de un campo de formulario ni una contraseña; límites de uso |

## 4. Necesidad y proporcionalidad

Criterios de la Circular 002 de 2024, instrucción I: idoneidad, necesidad (no existe una medida más moderada igual de eficaz), razonabilidad (finalidad constitucional) y proporcionalidad en sentido estricto.

| dato u operación | idoneidad | necesidad | proporcionalidad | ajuste recomendado |
|---|---|---|---|---|
| Fotos en vivo sin galería | Aportan la evidencia del hecho | Una foto de galería facilitaría evidencia manipulada o antigua | De 1 a 3 fotos por reporte | — |
| Ubicación exacta | Sitúa el hecho (estacionamiento, zona de pico y placa) | Una zona aproximada restaría valor probatorio | `reportes.ubicacion` se reduce a ≈100 m al purgar; la copia de `evidencias.exif_saneado` no | Purgar también el EXIF saneado (SI-01) y evaluar reducir la ubicación al cerrar el caso |
| Huella del dispositivo | Permite un límite por dispositivo | Limitar por IP castigaría a quienes comparten IP (CGNAT móvil) | Truncada a 32 hex, sin valores en claro | Anularla al purgar (R11) |
| Metadatos de la captura | Contrastan EXIF, dispositivo y cámara | Sin ellos crece el fraude por recaptura o edición | UA Client Hints en lugar del User-Agent completo; marca y modelo se eliminan de `metadatos_captura` al purgar | Eliminarlos también de `evidencias.exif_saneado` (SI-01) |
| Descripción libre (relato del ciudadano) | Aporta contexto y la alegación de quien reporta; desde el CA-relato-ciudadano-evaluador-neurocnt la IA la analiza para proponer el código | Es opcional, y solo entra a la evaluación si el aviso aceptado declara esa finalidad (aviso `2026-09-v3`) | Apartado separado tratado como alegación no verificada, nunca como hecho ni instrucción; se entrega completo, no fundamenta la propuesta y se anula al purgar; aviso de no incluir datos personales | — |
| Placa del vehículo reportado | La autoridad necesita identificar el vehículo | Sin placa no hay proceso posible | En claro solo en el backoffice y para integraciones con permiso expreso | Limitar su entrega por integración a expedientes aprobados |
| VLM sobre la derivada redactada | Propone el código | Usar el original expondría a terceros | Se usa la versión difuminada | — |
| Detección de imagen generada sobre el original | Detecta evidencia sintética | La derivada alteraría el análisis | Retención cero registrada hasta 2026-12-31 | Exigir `zdr_contrato` en la base (SI-03) y confirmar el país de los modelos |
| Contexto geotemporal con coordenadas exactas | Contrasta clima, luz y tipo de vía | Para el clima bastaría una ubicación aproximada; para la vía se usa un radio de 75 m | Sin fotos ni identificadores del ciudadano; la consulta sale del VPS | Redondear para el clima; valorar un servicio autoalojado |
| Verificación pública | Transparencia e integridad demostrable | Sin ella la integridad no es verificable por terceros | Campos minimizados | Mitigar la enumeración (R02) |
| Medición de uso | Mejora del servicio | No es necesaria para reportar | Opcional, apagada por defecto y con GPC, sin identificadores, 90 días, topes de 3 000 eventos por día y 300 por visita | — |
| IP y agente de usuario | Seguridad y trazabilidad | Necesarios para investigar abusos | 90 días identificados, 365 en total | Inventariar los registros de plataforma (§2.3) |
| Voz de QTPillo en el servidor | Garantiza la lectura en voz en español en cualquier equipo (las voces de Android e iOS no son fiables para la web) | No hace falta cuando el dispositivo tiene una voz local fiable, y entonces la automática no la usa | Solo las frases que la persona pide leer; sin conservación ni terceros; la voz del dispositivo sigue disponible como opción | Informar la voz de QTPillo en la próxima versión de la política (A24) |
| Asistente con IA externa | Resuelve dudas sin esperar a un canal humano | No es necesario para reportar; una guía estática no responde preguntas concretas (pico y placa de hoy, valor de una multa) | Sin cuenta ni conservación; solo texto minimizado; la placa y los cálculos se quedan en el dispositivo; modo guía sin IA disponible con una variable | Confirmar proveedor final, país y retención del gateway (A22) e informar el asistente en la política (A23) |

## 5. Riesgos identificados y clasificación

Escalas. Probabilidad: baja (poco probable en el piloto), media (puede ocurrir), alta (ocurre o ocurrirá sin controles). Impacto: bajo (molestia), medio (afectación reversible de derechos), alto (daño grave: represalias, exposición, sanción injusta). Nivel: combinación de ambas (bajo, medio, alto).

| id | riesgo | titulares | prob. | impacto | nivel inherente | medidas implementadas | nivel residual |
|---|---|---|---|---|---|---|---|
| R01 | Reidentificación de quien reporta por ubicación y hora, con riesgo de represalias | Ciudadano | media | alto | alto | Verificación sin datos personales, `recibido_en` al minuto, decisión al día, sin ubicación; placa enmascarada fuera del backoffice; autor mostrado como «ciudadano»; k-anonimato en el mapa de calor; analítica de impacto sin identificables, con cifras exactas solo para validación y administración (riesgo aceptado para esa audiencia, DA-80) | medio |
| R02 | Enumeración de la verificación pública: el número de expediente es secuencial (`QTP-AAAA-NNNNNN` sobre una secuencia global) y permite recorrer ciudad, minuto, estado y código de todos los expedientes | Ciudadano, terceros | alta | medio | alto | Sin datos personales en la salida; respuesta nula indistinta. Riesgo aceptado por el usuario el 2026-09-24 (HANDOVER §4, DA-62 y A-07) | medio |
| R03 | Terceros en las fotos: rostros, placas de otros vehículos, menores de edad | Terceros | alta | medio | alto | Derivada redactada por defecto; originales privados; original solo para administración con motivo y registro; borrado del original a 90 días; sin publicación | medio (fallos del difuminado; derivadas sin plazo) |
| R04 | Seguimiento de un dispositivo por su huella, marca, modelo y EXIF | Ciudadano | media | medio | medio | Huella truncada; Client Hints; GPS solo en el original y en `evidencias.exif_saneado`; marca y modelo eliminados de `metadatos_captura` al purgar; IP anonimizada a 90 días | medio (huella y EXIF saneado sin plazo) |
| R05 | Uso indebido para acosar o vigilar a una persona mediante reportes de su vehículo | Terceros | media | alto | alto | Decisión humana para aprobar; límites de ingesta; duplicados; sin exposición pública de placas, ubicaciones ni fotos; términos de uso; analítica de impacto sin listas ni rankings de placas o autores, con el indicador agregado de pares autor–placa repetidos (DA-80; riesgo aceptado para validación y administración) | medio |
| R06 | Errores de la IA: cierre automático («No verificable») de reportes legítimos sin revisión humana y sin transición de vuelta; código mal propuesto; sesgo contra fotos nocturnas o de teléfonos de gama baja | Ciudadano, terceros | media | medio | medio | Aprobación solo humana con confirmación de código y literal; «No verificable» neutro; perfil de ejecución versionado; métricas del reto por origen explícito; la política ofrece consulta o reclamo | medio |
| R07 | Transferencia o transmisión internacional sin contrato o hacia países sin nivel adecuado | Todos | alta | medio | alto | EE. UU. en la lista SIC; autorización expresa en el aviso para envíos a otros países (Ley 1581 art. 26 lit. a); allowlist de hosts; retención cero registrada para el original hasta 2026-12-31 | medio (contratos de transmisión pendientes) |
| R08 | Telemetría de uso que permita reidentificar | Ciudadano | baja | bajo | bajo | Opcional; GPC; sin identificadores persistentes; `visita_id` por carga; sin IP ni JWT; topes de 3 000 eventos por día y 300 por visita; 90 días | bajo |
| R09 | Abuso de la ingesta: bots, inundación, evidencia sintética | Todos | alta | medio | alto | Límite por autor y por dispositivo en la base; cuota de sesiones anónimas del proveedor; motor anti-fraude; CAPTCHA preparado | medio (CAPTCHA inactivo) |
| R10 | Acceso interno indebido de validadores o administradores | Ciudadano, terceros | baja | alto | medio | RLS deny-by-default; rol en tabla; original solo por la API con motivo; accesos en la cadena; sin autoevaluación; placas solo en el backoffice | bajo |
| R11 | Retención incompleta: las derivadas no se borran; `evidencias.exif_saneado` conserva la ubicación exacta y la marca y el modelo; al purgar se conservan la huella del dispositivo, `autor_id` y los resultados del análisis; `custodia_eventos.actor_id` conserva el identificador de la cuenta; no hay plazo para cuentas anónimas ni correos; los plazos del sistema son valores por confirmar | Ciudadano, terceros | alta | medio | alto | Borrado del original, anulación de campos y redondeo de `reportes.ubicacion`; la política declara lo que no se borra | **alto** |
| R12 | Envío de coordenadas exactas y fecha a Open-Meteo y Overpass | Ciudadano | alta | bajo | medio | Allowlist; solo coordenadas y fecha, sin fotos ni identificadores; la consulta sale del VPS | medio |
| R13 | Integraciones con datos personales | Ciudadano, terceros | media | medio | medio | Scopes; `datos_personales:leer` nunca por defecto; api key con hash; auditoría por llamada | bajo |
| R14 | Datos en el dispositivo: teléfono perdido o compartido con reportes pendientes (originales con GPS) | Ciudadano, terceros | media | medio | medio | Purga de lo bloqueado a los 7 días; descarte; «Borrar todo» en el Centro de privacidad | medio (los pendientes de la sesión no tienen plazo) |
| R15 | Responsable y canales de demostración en una producción pública: una persona real puede reportar sin un responsable identificable ni canales que reciban sus solicitudes | Todos | alta | alto | alto | Aceptado por el usuario el 2026-09-27; insignia de demostración; los textos declaran que los canales no reciben mensajes | **alto** (bloquea reportes reales; ver A19) |
| R16 | Derecho de acceso frente a la reserva del resultado del análisis: la app no muestra el score; la Ley 1581 (art. 14) obliga a suministrar toda la información vinculada al titular y la Circular 002 de 2024 (instrucción VII) exige informar sobre el tratamiento «en cualquier momento y sin restricciones» | Ciudadano | media | medio | medio | La política ofrece una consulta que incluye ese resultado | medio |
| R17 | Derechos sin procedimiento en el sistema: no existe función para suprimir o anonimizar un reporte a pedido del titular, marcar «reclamo en trámite» (Ley 1581 art. 15 num. 2) ni validar la identidad de una sesión anónima; el administrador no tiene UPDATE sobre `reportes` (`modelo-datos.md`) | Ciudadano | alta | medio | alto | Ninguna | **alto** |
| R18 | Deriva de configuración frente a un aviso inmutable: cambiar `politicas_retencion` (el administrador puede hacerlo sin despliegue) o el modo de retención del proveedor de IA deja desactualizado el aviso ya aceptado | Todos | media | medio | medio | Regla de operación: ese cambio exige publicar otra versión del aviso y de la política (A21) | bajo (si se aplica la regla) |
| R19 | Datos personales que la persona escribe en el asistente y la ocultación no reconoce (nombres, direcciones, documentos con letras, placas con otro formato) llegan a la pasarela de IA, cuyo proveedor final, país y retención no están confirmados | Quien usa el asistente, terceros mencionados | media | medio | medio | Aviso «No escribas datos personales» antes del primer envío; ocultación en la web y en la API con la misma tabla de casos; la placa como `[PLACA_n]`; sin conservación en el sistema; logs sin contenido; el asistente no pide ni repite datos personales | medio (hasta confirmar A22) |
| R20 | Respuesta equivocada del asistente (un valor, una regla o un plazo inventado) que lleve a una persona a actuar mal | Quien usa el asistente | media | bajo | bajo | Conocimiento curado con fuentes del repositorio; herramientas para los datos que cambian; aviso «Puede equivocarse»; fuentes visibles; enlaces solo internos; evaluación con casos por categoría ([informe](asistente.md)) | bajo |
| R21 | Uso del asistente para obtener información del personal o del motor anti-fraude, o para extraer sus instrucciones | Todos | media | bajo | bajo | La audiencia pública nunca recibe fichas del personal ni score, señales o umbrales; el prompt no contiene datos reservados; mensajes y resultados tratados como datos; herramientas de solo lectura y públicas | bajo |
| R23 | Texto con datos personales visibles en la página (los reportes propios en el portal; los expedientes en el backoffice) enviado a la API para convertirlo en voz | Ciudadano, terceros | media | bajo | bajo | La persona elige la voz y cada opción dice qué sale del equipo; la automática usa la del dispositivo cuando es fiable; mismo responsable y mismo servidor que ya tiene esos datos; HTTPS; sin conservación, caché ni registro del texto; sin terceros; los valores de los campos y las contraseñas nunca se leen | bajo |
| R22 | Relato del ciudadano: manipulación del texto para orientar la propuesta, exposición de PII no redactada al proveedor de IA y uso del relato como fundamento | Ciudadano, terceros | media | medio | medio | Apartado separado tratado como dato no confiable; puerta por la versión de aviso aceptada; detección de instrucciones con la misma lista y marcador `instruccion_embebida_descartada`; inmunidad de resultado (las candidatas salen solo del catálogo y de hechos/fragmentos entregados); prohibición de citar el relato como hecho o soporte; descarte de la candidata que copia su texto; minimización (solo la fase de evaluación lo recibe) y purga con el expediente; aviso `2026-09-v3` y política 1.1 que declaran la finalidad y el proveedor | medio |

## 6. Medidas

| medida | riesgos | evidencia en el sistema | estado |
|---|---|---|---|
| Difuminado de rostros y placas de terceros con EgoBlur Gen2; la redactada es la vista por defecto | R03 | Worker (derivada `redactada`); visor del expediente | implementada [verificar: tasa de fallos] |
| Minimización: Client Hints en lugar del User-Agent completo, huella truncada, GPS solo en el original y en el EXIF saneado, descripción opcional con advertencia, placas enmascaradas fuera del backoffice | R01, R03, R04 | Captura web; `metadatos_captura.v1` | implementada |
| Relato del ciudadano como dato no confiable: apartado separado `relato_ciudadano` de la solicitud v2, puerta por la versión de aviso aceptada, detección de instrucciones con marcador seguro, inmunidad de resultado, prohibición de citarlo como hecho o soporte, minimización (solo la evaluación lo recibe) y purga con el expediente | R22 | `packages/clasificador` (núcleo), `services/worker` (adaptador y orquestación), lote 108 (contrato v1-o-v2), lote 109 (identidad v2), aviso `2026-09-v3` (lote 110) y política 1.1 | implementada |
| RLS deny-by-default con grants explícitos en `public` y `antifraude`; rol en tabla; `qtpillo_worker` sin BYPASSRLS | R10, R13 | Lotes 13 y 14 | implementada |
| Retención automática diaria con eventos en la cadena | R11 | `ejecutar_retencion()` (lote 96) y jobs de pg_cron | parcial (ver R11 y SI-01) |
| k-anonimato: supresión de celdas con n < k, k ≥ 5 | R01 | Mapa de calor (`k_minimo`); estadísticas públicas por instantánea horaria con supresión complementaria (lote 99) | implementada |
| Analítica de impacto de infracciones y ciudadanía sin identificables: personas y placas solo como cantidades, sin listas ni rankings de placas, autores, reportes o validadores, sin coordenadas ni textos; cifras exactas, sin supresión k, solo para validación y administración, que ya leen cada reporte en el backoffice. El responsable acepta el riesgo residual de R01 y R05 para esa audiencia (DA-80). El indicador `pares_autor_placa_repetidos` cuenta los pares de autor y placa con dos o más reportes en el periodo, sin identificarlos | R01, R05 | `metricas_impacto()` (lote 114) y la vista Infracciones y ciudadanía de `/backoffice/metricas` | vigente desde el push del lote 114 (estado en HANDOVER §4) |
| Medición opcional: GPC, sin identificadores, sin IP ni JWT, topes de 3 000 eventos por día y 300 por visita, 90 días | R08 | Centro de privacidad, franja en el flujo y tabla `eventos_uso` (lote 99) | implementada |
| Decisión humana para aprobar, rechazar, devolver o marcar duplicado, solo por la API, con motivo, sin autoevaluación y con firma Ed25519 | R06, R10 | `decisiones`; lotes 48 y 50; `firma.pem` montado en producción | implementada |
| Cadena de custodia append-only con hash encadenado, génesis y secuencia; sellos OpenTimestamps; verificación que sobrevive a la purga | R10 | Lote 10; `verificar_cadena()` | implementada |
| Registro de cada acceso a una evidencia antes de firmar la URL | R10 | `registrar_acceso_evidencia()` | implementada |
| Límite de ingesta por autor y por dispositivo en la base, con serialización por advisory lock | R05, R09 | Lote 38 | implementada |
| CSP estricta en la meta y en las cabeceras del hosting; HSTS; `Referrer-Policy: no-referrer`; `Permissions-Policy`; `frame-ancestors 'none'`; `X-Frame-Options: DENY` | R09, R10 | `index.html`; `cabeceras-hosting.mjs` y `generar-nginx.mjs` | meta implementada; cabeceras en producción vía nginx |
| Sin terceros por defecto: sin cookies, sin publicidad ni analítica, fuentes desde el propio origen | R07, R08 | Aplicación web (`fuentes.css`, `index.html` sin Google Fonts) | implementada |
| Autorización expresa para envíos a países sin nivel adecuado, en el aviso `2026-09-v2` | R07 | Lote 100 | vigente desde el push del lote 100 (estado en HANDOVER §4) |
| Allowlist de destinos del worker | R07, R12 | `services/worker` (configuración) | implementada |
| Detector de vehículos local | R04 | MediaPipe en el dispositivo | implementada |
| Cola sin conexión con purga al abrir la app de lo bloqueado con más de 7 días y descarte manual | R14 | `retencion-cola.ts`; `cola-offline.service.ts` | implementada |
| Integraciones con api key con hash, scopes y auditoría por llamada | R13 | Servidor MCP y espejo REST | implementada |
| Lectura en voz: voz del dispositivo, sin red, cuando es fiable; voz de QTPillo en el servidor propio sin conservación ni caché del texto ni del audio, logs solo con métricas, límites por identidad y de concurrencia; nunca lee valores de campos ni contraseñas; la persona elige la voz con la diferencia explicada | R23 | `apps/web/src/app/compartido/accesibilidad/`, `services/api` (`rutas/voz.py`, `voz/`); DA-74 y DA-75 | implementada |
| Asistente: aviso de IA y de datos personales antes del primer envío; ocultación de placas (`[PLACA_n]`), correos, celulares y documentos en la web y en la API; sin conservación de conversaciones; logs solo con métricas; audiencia pública sin información del personal; herramientas de solo lectura ejecutadas en el dispositivo; enlaces solo internos; la clave del gateway solo hacia `litellm.quipux.com`; límites de uso; modo guía sin IA con `QTPILLO_ASISTENTE_HABILITADO=0` | R19, R20, R21 | `apps/web/src/app/compartido/asistente/`, `services/api` (`rutas/asistente.py`), `packages/dominio` (`qtpillo_dominio/asistente/`), `packages/adaptadores` (`innti.py`); DA-72 | implementada |

## 7. Riesgos residuales

- **Altos:** R11 (retención incompleta), R15 (responsable y canales de demostración en producción pública) y R17 (derechos sin procedimiento en el sistema).
- **Medios:** R01, R02, R03, R04, R05, R06, R07, R09, R12, R14, R16, R19 y R22.
- **Bajos:** R08, R10, R13, R18, R20, R21 y R23.

Los riesgos altos deben quedar en nivel medio o bajo antes de recibir reportes de ciudadanos reales.

## 8. Acciones pendientes

| id | acción | riesgos | prioridad | bloquea reportes reales |
|---|---|---|---|---|
| A01 | Identificar al responsable del tratamiento (nombre, NIT, domicilio) y publicar canales reales de atención y de protección de datos en lugar de los de demostración | R15 | alta | sí |
| A02 | Designar la persona o el área que atiende consultas y reclamos, y definir la validación de identidad para sesiones anónimas | R15, R16, R17 | alta | sí |
| A03 | Firmar contratos de transmisión con el contenido mínimo del Decreto 1377 de 2013 (arts. 24 y 25) con Supabase, Hostinger y la pasarela de IA con sus proveedores de modelos; confirmar países y la retención del análisis de la versión difuminada. Mientras tanto, la base legal para otros países es la autorización expresa del aviso | R07 | alta | sí |
| A04 | Completar la retención (SI-01): purgar de `evidencias.exif_saneado` el GPS, la altitud, la marca y el modelo; anular la huella del dispositivo; fijar plazo y borrado de derivadas; decidir el tratamiento de `autor_id` y de los resultados del análisis; plazo para cuentas anónimas sin uso y correos; confirmar los valores por defecto. Con el cambio, publicar otra versión de la política | R11 | alta | sí |
| A05 | Publicar el aviso `2026-09-v2` (texto revisado por el auditor) en el lote 100, justo después de comprobar en producción que `/privacidad/politica`, `/terminos`, el pie y `/privacidad` responden, y pedir que se acepte otra vez | R07 | alta | sí |
| A06 | Aplicar las cabeceras de seguridad del hosting en el despliegue y comprobarlas | R10 | alta | sí |
| A07 | Verificar la obligación de inscribir la base en el Registro Nacional de Bases de Datos (sociedades con activos superiores a 100.000 UVT, dentro de los 2 meses siguientes a su creación) según quién sea el responsable | — | media | [verificar] |
| A08 | Activar el CAPTCHA y comprobar su accesibilidad; antes, informarlo en la política y en el aviso | R09, R18 | media | no |
| A09 | Configurar un SMTP propio con plantillas en español para los correos de acceso: el SMTP integrado solo entrega a direcciones autorizadas | R15 | media | no |
| A10 | Mitigar la enumeración de la verificación pública (identificador no secuencial o límite de frecuencia en el hosting o la API) | R02 | media | no |
| A11 | Redondear las coordenadas enviadas al servicio de clima, evaluar un servicio de vías autoalojado y reflejarlo en la política | R12 | media | no |
| A12 | Definir la revisión humana de un «No verificable» a solicitud del ciudadano y un muestreo periódico de descartes | R06 | media | no |
| A13 | Definir el procedimiento de consulta que entregue al titular el resultado del análisis de su reporte, con explicación | R16 | media | no |
| A14 | Alertar en el backoffice los reportes repetidos del mismo autor sobre la misma placa. La vista Infracciones y ciudadanía da el indicador agregado (`pares_autor_placa_repetidos`, DA-80), que dice cuántos pares hay en el periodo sin señalar cuáles; la alerta en el expediente está pendiente | R05 | baja | no |
| A15 | Fijar un plazo máximo para los reportes pendientes en el dispositivo | R14 | baja | no |
| A16 | Antes de activar la lectura de placas en la nube, publicar otra versión de la política y del aviso que la informe | R07, R18 | media | no |
| A17 | Inventariar modelos de IA y licencias (difuminado, detector, VLM); confirmar la licencia de los pesos de EfficientDet-Lite0, que se sirven desde el propio origen, o documentar el riesgo (SI-05) | — | media | no |
| A18 | Evaluar la accesibilidad con personas usuarias y una auditoría externa | — | media | no |
| A19 | Mientras el responsable sea de demostración, decir en la portada y en el paso de consentimiento que el piloto no debe recibir reportes reales, o restringir el acceso. Decisión del usuario del 2026-09-27: por ahora el único aviso es la insignia «Datos de demostración» del pie; la aceptación y el riesgo residual están en HANDOVER §4 | R15 | alta | sí |
| A20 | RPC de administración auditada para ejecutar una supresión a pedido del titular y marcar «reclamo en trámite», con evento de custodia y pgTAP, sin SQL manual sobre el remoto (SI-02) | R17 | alta | sí |
| A21 | Regla de operación en HANDOVER §4: cambiar `politicas_retencion` o el modo de retención de un proveedor de IA exige publicar otra versión del aviso y de la política; renovar antes del 2026-12-31 la autorización de retención cero o dejar de enviar el original (SI-03) | R18, R07 | media | no |
| A22 | Confirmar con Quipux el proveedor final del modelo `innti-dev`, el país donde se procesa y la retención del texto en la pasarela para el asistente, e incluirlo en el contrato de transmisión (A03). Indicio a contrastar: en la evaluación en vivo el modelo escribió llamadas a herramientas con el formato de los modelos MiniMax (`<minimax:tool_call>`, `]<]minimax[>[`), empresa con sede en China [verificar]. Si el país no tiene nivel adecuado o la retención no es aceptable, dejar el asistente en modo guía (`QTPILLO_ASISTENTE_HABILITADO=0`) hasta resolverlo | R19, R07 | media | no |
| A23 | Informar el asistente en la política de tratamiento (finalidad 9, datos, pasarela de IA, sin conservación) con otra versión de la política; mientras tanto informa el aviso del propio panel | R19 | media | no |
| A24 | Informar la lectura en voz en la política de tratamiento (finalidad 10: voz del dispositivo o voz de QTPillo en el servidor propio, sin conservación) con otra versión de la política; mientras tanto la informan el panel de accesibilidad y la declaración de accesibilidad | R23 | baja | no |

## 9. Diferencias entre el sistema, la norma y los textos publicados

| hallazgo | referencia | efecto |
|---|---|---|
| Los reportes «descartados» y los duplicados exactos se cierran sin intervención humana; `descartado` no tiene transición de vuelta | Guía de estados (`descartado`: sin acción de decisión) | Los textos dicen «ninguna infracción se aprueba sin que una persona la revise» y declaran el cierre automático (A12) |
| La frase «ningún reporte llega a la autoridad sin revisión humana» no es exacta | La integración lista y consulta expedientes en cualquier estado (`packages/dominio/src/qtpillo_dominio/casos_uso/integracion.py`) | Se usa «ninguna infracción se aprueba sin que una persona la revise» y la política declara la consulta en cualquier estado |
| Las derivadas (redactada, miniatura, mapa forense) no tienen retención | `ejecutar_retencion()` solo borra originales | Un expediente «Archivado» conserva imágenes con la placa del vehículo reportado; la política lo declara (A04) |
| `modelo-datos.md` §12.3 afirma que la purga elimina la ubicación precisa | `ejecutar_retencion()` no toca `evidencias.exif_saneado` | Corregir el sistema (SI-01) o el documento (A04) |
| Al purgar se conservan `fingerprint_dispositivo`, `autor_id` y los resultados del análisis, y `custodia_eventos.actor_id` no tiene plazo | `ejecutar_retencion()`; lote 10 | El expediente archivado sigue vinculado a una cuenta: no es anónimo; la política lo declara (A04) |
| El aviso `2026-09-v1` omite huella del dispositivo, metadatos, correo, proveedores y transferencia, menciona un apodo que la web no pide y limita la verificación a los expedientes aprobados | Aviso `2026-09-v1` de `avisos_legales`; `verificar_expediente()` responde por cualquier número | El aviso `2026-09-v2` lo resuelve y exige reconsentimiento (A05) |
| El worker envía coordenadas exactas y fecha a Open-Meteo y Overpass | Adaptadores de contexto geotemporal | La política y el aviso lo informan (A11) |
| La app no muestra el resultado del análisis | Ley 1581 de 2012, art. 14; Circular 002 de 2024, instrucción VII | La política ofrece una consulta que lo incluye (A13) |
| Canales de demostración en dominios reservados | Decreto 1377 de 2013, art. 13 (identificación y contacto del responsable; área que atiende) | Aceptado por el usuario el 2026-09-27; bloquea reportes reales (A01, A02, A19) |
| `perfiles.activo` no se aplica en ninguna política ni función | Lote 05 | Los términos no prometen desactivar cuentas desde la aplicación; bloquear una cuenta exige una acción en el Auth del proveedor |
| El correo de acceso sale del SMTP integrado del proveedor, que solo entrega a direcciones autorizadas | HANDOVER §4 (DA-18) | La cuenta con correo no funciona para el público durante el piloto; los términos y la declaración de accesibilidad lo dicen (A09) |
| La política de tratamiento no menciona el asistente conversacional | `apps/web/src/app/funcionalidades/privacidad/contenido/politica-privacidad.ts`; DA-72 | El aviso del panel informa el uso de IA, la ocultación y que no se guarda la conversación; la política se actualiza con A23 |
| La política de tratamiento no menciona la voz de QTPillo | `politica-privacidad.ts` (versión 1.1); DA-74 | El panel de accesibilidad y la declaración de accesibilidad informan que el texto se envía al servidor propio y no se guarda; la política se actualiza con A24 |

## 10. Conclusión

El tratamiento es idóneo y razonable para la finalidad de recibir reportes ciudadanos con evidencia íntegra y de apoyar la decisión humana de la autoridad. Las medidas implementadas reducen la mayoría de los riesgos a nivel medio. El portal está en producción pública (`https://app.qtpillo.com`) y nada impide que una persona real envíe un reporte: mientras no se cierren las acciones bloqueantes (A01 a A06, A19 y A20), el piloto solo debe operar con datos sintéticos o con acceso restringido (interpretación). La advertencia de A19 se limita, por decisión del usuario del 2026-09-27, a la insignia de demostración del pie. El asistente conversacional no guarda conversaciones y solo envía texto minimizado; su riesgo residual queda en medio mientras no se confirmen el proveedor final del modelo, el país y la retención de la pasarela (A22). La voz de QTPillo se genera en el servidor propio, sin terceros ni conservación, y solo cuando la persona pide leer; su riesgo residual es bajo.

## 11. Aprobación y revisión

| rol | nombre | fecha |
|---|---|---|
| Elaboró | Equipo del piloto QTPillo (contenido del programa y revisión adversaria de QTPILLO-AUDITOR) | 2026-09-27 |
| Actualizó (relato del ciudadano en la evaluación) | CA-relato-ciudadano-evaluador-neurocnt: aviso `2026-09-v3`, política 1.1, contrato v2, identidad prompt v2 y defensas (R22) | 2026-10-03 |
| Revisó (protección de datos) | [pendiente] | — |
| Aprobó (responsable del tratamiento) | [pendiente] | — |

Revisión: antes de recibir reportes de ciudadanos reales y, después, cada seis meses o cuando cambien las finalidades, los proveedores, los modelos de IA o los plazos de conservación.

## Fuentes

- Circular Externa SIC 002 de 2024: https://sedeelectronica.sic.gov.co/sites/default/files/normativa/Circular%20Externa%20No.%20002%20del%2021%20de%20agosto%20de%202024.pdf
- Ley 1581 de 2012: https://www.funcionpublica.gov.co/eva/gestornormativo/norma.php?i=49981
- Decreto 1377 de 2013: https://www.funcionpublica.gov.co/eva/gestornormativo/norma.php?i=53646 · Decreto 1074 de 2015: https://www.funcionpublica.gov.co/eva/gestornormativo/norma.php?i=76608
- Circular Externa SIC 005 de 2017: https://normograma.dian.gov.co/dian/compilacion/docs/circular_superindustria_0005_2017.htm
- Título V de la Circular Única de la SIC (versión 29-09-2022): https://www.sic.gov.co/sites/default/files/normatividad/092022/T%C3%ADtulo%20V%20Versi%C3%B3n%2029-09-2022.pdf
- Ley 769 de 2002 (art. 129): http://www.secretariasenado.gov.co/senado/basedoc/ley_0769_2002_pr003.html
- Ley 1843 de 2017: http://www.secretariasenado.gov.co/senado/basedoc/ley_1843_2017.html
- Sentencia C-038 de 2020: https://www.corteconstitucional.gov.co/relatoria/2020/C-038-20.htm
