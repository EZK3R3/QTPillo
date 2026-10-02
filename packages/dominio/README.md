# packages/dominio — casos de uso compartidos por la API y el MCP

Paquete `qtpillo_dominio` (gestor `uv`, Python 3.13). Dueño: `QTPILLO-API-EXPERT`. Depende solo de `pydantic` y de
`qtpillo-contratos` (los modelos Pydantic generados en `packages/contracts/generated/py`).

## Por qué existe

La API HTTP y el servidor MCP exponen las **mismas operaciones** por dos transportes. Sin este paquete, «aprobar un
reporte» existiría dos veces y divergiría. Aquí vive la lógica; `services/api` y `services/mcp` son fachadas que
componen las implementaciones de los **puertos** (las compartidas en `packages/adaptadores`, las de su transporte en cada
servicio) y traducen `ErrorDominio` a `problem+json` o al error de la herramienta.

## Módulos

| módulo | contenido |
|---|---|
| `errores.py` | `ErrorDominio(code, tipo, detalle)`: `code` con el patrón de `problema.v1`; `tipo` ∈ invalido, no_autenticado, prohibido, no_encontrado, conflicto, limite, dependencia; `detalle` sin datos personales (para `limite`: `{eje, ventana_minutos, maximo}`) |
| `identidad.py` | `Usuario(uid, anonimo, jwt, claims)` con `repr` sin JWT ni claims; `ClienteIntegracion(id, nombre, scopes)` |
| `modelos.py` | reexporta los contratos (`ReciboOriginalV1`, `ReporteCreadoV1`, `UrlEvidenciaV1`, `DecisionSolicitudV1`, `DecisionRegistradaV1`, `VerificacionExpedienteV1`, `IngestaReporteV1`, `ProblemaV1`) y define los tipos internos `DatosRecibo`, `AccesoEvidencia`, `EventoCustodia`, `DecisionBase`, `DecisionIntegracionBase` (+ `repetida`), `FiltrosListado`, `Cursor` (`<recibido_en ISO>\|<uuid>`), `ResultadoCalendario`, `RegistroAuditoria`; `a_iso8601`, `a_minuto_utc`, `instante`; reexporta también `ExpedienteIntegracionV1`, `ListadoReportesV1`, `EstadisticasIntegracionV1`, `DecisionIntegracionV1` |
| `puertos.py` | `Protocol`s: `RepositorioUsuario` (PostgREST con el JWT), `RepositorioServicio` (conexión `qtpillo_api`), `Auditor`, `AlmacenOriginales`, `FirmadorUrls`, `FirmadorEventos`, `CalendarioSellos`, `Reloj`, `Huella`, `EmisorRecibos`, `VerificadorRecibos`, `MotorConversacional` (`transmitir(PeticionMotor) -> Iterator[FragmentoMotor]`, con `MensajeMotor`, `HerramientaMotor`, `LlamadaMotor`, `TextoMotor` y `FinMotor` neutros respecto del proveedor) |
| `asistente/` | asistente conversacional (ver «Asistente»): `conocimiento.json` y `conocimiento.py`, `privacidad.py`, `herramientas.py`, `instrucciones.py`, `enlaces.py`, `conversacion.py` |
| `casos_uso/ingesta.py` | `recibir_original` (E1) e `ingerir_reporte` (E2) |
| `casos_uso/evidencias.py` | `url_evidencia` (E3) |
| `casos_uso/decisiones.py` | `registrar_decision` (E4) |
| `casos_uso/verificacion.py` | `verificar_expediente` (E5) |
| `casos_uso/ficha_integrada.py` | `consultar_ficha_integrada` y `armar_ficha` (DA-96): ficha RUNT y SIMIT del vehículo objetivo con los puertos `LectorFicha` y `ProveedorRegistros` |
| `casos_uso/integracion.py` | `autenticar_cliente`, `verificar_integridad_integracion` (E6); `consultar_expediente`, `listar_reportes`, `estadisticas`, `decidir_integracion`, `enmascarar_placa`, `CATALOGO` (tools MCP y espejo REST) |

## Casos de uso

| caso de uso | qué hace | identidad |
|---|---|---|
| `recibir_original(u, reporte_id, contenido, mime_declarado, nombre, *, almacen, servicio, huella, emisor, reloj) -> (ReciboOriginalV1, creado)` | tamaño ≤ 1 572 864, MIME por bytes mágicos (jpeg, png, webp, heic) igual a la cabecera y a la extensión; sube a `<uid>/<reporte_id>/<nombre>` con el JWT; constancia `api.original_recibido`; ante objeto existente, mismo sha256 → recibo nuevo (`creado=False`), distinto o sin constancia → `original_ya_subido`; recibo HMAC de 7 días | JWT del usuario (anónimo admitido); constancia como `qtpillo_api` |
| `ingerir_reporte(u, cuerpo, recibos, *, repo, verificador, reloj, auditor) -> ReporteCreadoV1` | un recibo válido por evidencia (mismo uid, ruta bajo `<uid>/<reporte_id>/`, tamaño y MIME, no vencido) o `recibo_original_invalido` sin tocar la base; `crear_reporte()` con los 16 `p_*` (los opcionales solo si vienen; `p_excluir_fotos_entrenamiento` solo cuando es true) y `sha256_servidor` del recibo; `limite_ingesta` se propaga con su detalle | JWT del usuario |
| `url_evidencia(u, evidencia_id, motivo, *, repo, firmador_urls, reloj, auditor) -> UrlEvidenciaV1` | `registrar_acceso_evidencia()` **antes** de firmar; bucket y `ttl_segundos` (60 ∣ 300) los fija la base; `expira_en = ahora + ttl`; la ruta del bucket nunca sale | JWT del usuario; la firma es la única llamada con `service_role` |
| `registrar_decision(u, reporte_id, solicitud, *, servicio, firmador, calendario, reloj) -> DecisionRegistradaV1` | `registrar_decision_api` con los claims verificados (única llamada que falla hacia el cliente); firma Ed25519 del hash cabeza (`firmada` ∣ `pendiente` por `clave_no_configurada`, `clave_no_registrada`, `error_firma`); sello OTS (`pendiente` ∣ `no_solicitado`); auditoría `api.decision_firmada`/`api.firma_pendiente` (columnas `reporte_id`, objeto `decision`; `detalle.evento_id`, nunca la firma) y `api.sello_solicitado` (`reporte_id`, objeto `sello` con su id). Firma y sello nunca deshacen la decisión | claims del validador en la transacción de `qtpillo_api` |
| `verificar_expediente(numero, *, servicio) -> VerificacionExpedienteV1` | patrón `QTP-9999-999999`; `verificar_expediente()`; `None` → `expediente_no_encontrado`; salida fuera de esquema (p. ej. un campo con datos personales) → `respuesta_invalida` | `qtpillo_api` |
| `consultar_expediente(cliente, numero, *, servicio, auditor, reloj) -> ExpedienteIntegracionV1` | scope `expedientes:leer`; lista blanca campo a campo; placa `ABC***` y `ubicacion` null salvo `datos_personales:leer`; instantes al minuto UTC; sin autor, descripción, huella, motivo ni validador; `model_validate` como barrera | api key |
| `listar_reportes(cliente, filtros, limite=20, cursor=None, *, servicio, auditor, reloj) -> ListadoReportesV1` | scope `expedientes:leer`; `limite` 1..100; filtros validados (`estados` del enum, `ciudad` ≤ 80 sin controles, `codigo_infraccion` `^[A-H][.][0-9]{2}$`, `desde ≤ hasta` con zona); pide `limite + 1` al puerto para emitir `siguiente_cursor` | api key |
| `estadisticas(cliente, origen, *, servicio, auditor, reloj) -> EstadisticasIntegracionV1` | scope `estadisticas:leer`; `origen` ∈ {real, simulado}; con `simulado`, `metricas` null aunque el puerto devuelva algo | api key |
| `decidir_integracion(cliente, usuario, numero, solicitud, validador_ref, *, servicio, firmador, calendario, reloj, auditor, huella) -> DecisionIntegracionV1` | scope `expedientes:decidir` **y** `usuario` (JWT de validador verificado por la fachada; `None` o anónimo → `validador_invalido`); `accion` ∈ {aprobar, rechazar}; `validador_ref` `^[A-Za-z0-9._:-]{1,80}$` solo en auditoría; `registrar_decision_mcp`; firma y sello solo con `repetida = false`, resumidos en la única fila de auditoría | api key + JWT del validador |
| `consultar_ficha_integrada(u, reporte_id, *, lector, proveedor, reloj, auditor) -> FichaIntegradaV1` | sesión anónima o rol de `perfiles` fuera de validación/administración → `no_autorizado` sin leer el expediente; reporte invisible → `reporte_no_encontrado`; placa solo del vehículo objetivo (sin placa legible → `sin_placa`, sin consultar fuentes); proveedor caído → cuatro fuentes `no_disponible`; cada sección validada por separado (fuera de contrato → null y `no_disponible`); auditoría `consultar_ficha_integrada` con `{proveedor, estado, fuentes}`, nunca la placa | JWT del usuario |
| `autenticar_cliente(api_key, *, servicio) -> ClienteIntegracion` | formato `qtp_<64 hex>` o `api_key_invalida` sin tocar la base; `autenticar_cliente_integracion()` | conexión de servicio |
| `verificar_integridad_integracion(cliente, numero, *, servicio, auditor)` | exige scope `integridad:verificar` (`scope_insuficiente`); audita `integracion.integridad_consultada` en todo desenlace | api key |

## Códigos de `ErrorDominio` que emite el dominio

| code | tipo | origen |
|---|---|---|
| `contrato_invalido` | invalido | archivo vacío, `nombre` fuera del patrón, número de expediente fuera del patrón |
| `original_demasiado_grande` | invalido | `detalle = {maximo: 1572864}` |
| `mime_no_permitido` | invalido | bytes mágicos, cabecera o extensión no coinciden |
| `original_ya_subido` | conflicto | objeto existente con otro contenido o sin constancia |
| `recibo_original_invalido` | invalido | `detalle = {motivo: cantidad ∣ formato ∣ vencido ∣ ajeno ∣ ruta ∣ contenido}` |
| `motivo_invalido` | invalido | motivo de acceso fuera de {peritaje_judicial, auditoria_custodia, investigacion_fraude} |
| `storage_no_disponible` | dependencia | excepción no traducida del almacén o del firmador de URLs |
| `auditoria_no_disponible` | dependencia | excepción no traducida al registrar o consultar la constancia |
| `respuesta_invalida` | dependencia | la base o un puerto devolvió algo fuera de contrato |
| `expediente_no_encontrado` | no_encontrado | `verificar_expediente()` devolvió null |
| `api_key_invalida` | no_autenticado | formato incorrecto o clave desconocida |
| `scope_insuficiente` | prohibido | cliente sin `integridad:verificar` |

### Catálogo cerrado de integración (`CATALOGO`)

Los cuatro casos de uso de integración (`consultar_expediente`, `listar_reportes`, `estadisticas`, `decidir_integracion`)
emiten **solo** estos codes; las herramientas MCP y el espejo REST los traducen sin renombrarlos ni añadir otros:

| code | tipo | cuándo | REST |
|---|---|---|---|
| `api_key_invalida` | no_autenticado | api key ausente, fuera de formato o que `autenticar_cliente_integracion()` no reconoce | 401 |
| `scope_insuficiente` | prohibido | el cliente no tiene el scope de la operación | 403 |
| `validador_invalido` | prohibido | sin JWT de validador (`Qtpillo-Validador` / `validador_jwt`), JWT inválido o anónimo, o la base no reconoce rol de validación | 403 |
| `decision_autoevaluacion` | prohibido | el validador es el autor del reporte | 403 |
| `expediente_inexistente` | no_encontrado | número bien formado sin expediente | 404 |
| `decision_estado_invalido` | conflicto | el reporte no admite esa decisión en su estado, el score vigente cambió u otra decisión la precede | 409 |
| `limite_llamadas` | limite | límite de llamadas por cliente (lo aplica el transporte MCP) | 429 |
| `contrato_invalido` | invalido | número, filtros, cursor, límite, `accion`, motivo o `validador_ref` fuera de contrato | 422 |
| `error_interno` | dependencia | base no disponible, salida fuera de contrato o fallo no previsto | 502 (500 si la excepción no pasó por el dominio) |

`al_catalogo` traduce lo que llega de los adaptadores (`reporte_no_encontrado`/`expediente_no_encontrado` →
`expediente_inexistente`, `decision_solicitud_invalida` → `contrato_invalido`; en decisiones, además,
`decision_no_autorizada`/`decision_sin_identidad`/`token_invalido`/`acceso_denegado` → `validador_invalido` y
`score_desactualizado`/`decision_duplicada` → `decision_estado_invalido`; el resto → `error_interno`, sin detalle ni texto
de la base). `verificar_integridad_integracion` conserva los codes de `verificar_expediente`; la fachada traduce
`expediente_no_encontrado` → `expediente_inexistente`. Cada invocación deja **una** fila (`integracion.expediente_consultado`,
`integracion.reportes_listados`, `integracion.estadisticas_consultadas`, `integracion.decision_registrada`) con
`cliente_integracion_id`, `duracion_ms`, `resultado` (`ok` o el code) y `detalle` sin datos personales (número, acción,
`hash_motivo`, `validador_ref`, `repetida`, estado de firma y sello); `actor_id` es el uid del validador solo en decisiones.

Los adaptadores lanzan los demás (`ruta_ajena`, `token_invalido`, `reporte_ya_recibido`, `limite_ingesta`,
`acceso_denegado`, `evidencia_no_encontrada`, `decision_no_autorizada`, `decision_autoevaluacion`, `reporte_no_encontrado`,
`decision_estado_invalido`, `score_desactualizado`, `decision_solicitud_invalida`, `custodia_inmutable`,
`base_datos_no_disponible`); el dominio los propaga o decide sobre ellos.

## Asistente

`qtpillo_dominio.asistente` concentra todo lo que decide el asistente conversacional; `services/api` solo lo transporta
y `packages/adaptadores` (`MotorInnti`) solo habla con el gateway. Normativa completa: [asistente.md](../../docs/arquitectura/asistente.md).

| módulo | contenido |
|---|---|
| `conocimiento.json` | mapa de 23 rutas (17 públicas y 6 del personal) y 53 fichas (38 `publico`, 15 `personal`) con fuentes del repositorio; forma `asistente_conocimiento.v1` |
| `conocimiento.py` | `cargar_conocimiento()` (por defecto el archivo del paquete, en caché): valida la forma, ids y rutas únicos y enlaces presentes en el mapa, o lanza `ConocimientoInvalido`; `Conocimiento.fichas_para`, `rutas_para`, `ruta_actual` y `buscar` (BM25 determinista: título ×3, palabras clave ×2, contenido ×1, más una bonificación por palabra clave completa) |
| `privacidad.py` | `ocultar_datos_personales(texto) -> (texto, conteos)` y `ocultar_en_valor`: correos, celulares de Colombia, documentos y placas de carro y de moto; respeta `QTP-AAAA-NNNNNN`, montos con `$`, `[PLACA_n]` y números cortos |
| `herramientas.py` | `CATALOGO` de las cuatro herramientas del dispositivo con su descripción, parámetros JSON y superficies; `herramientas_ofrecidas` (intersección de lo declarado con la audiencia y la superficie); `validar_argumentos` con modelos estrictos (`None` = llamada descartada); `MAX_BYTES_RESULTADO` = 4096 |
| `instrucciones.py` | `prompt_estable(conocimiento, audiencia, superficie)` y `mensaje_contexto(...)` (fecha y hora de Bogotá, UTC−05:00 fijo); `PROMPT_VERSION`, literal de 12 hexadecimales que una prueba recalcula sobre `texto_versionado()` |
| `enlaces.py` | `rutas_permitidas`, `sanear` y `FiltroTexto` (limpieza en streaming: enlaces solo a rutas permitidas, sin autoenlaces, URLs sueltas, emojis ni admiración), `enlaces_de` y `enlaces_de_rutas` (máximo 4) |
| `conversacion.py` | `preparar_turno(consulta, *, audiencia, conocimiento, reloj, limites) -> TurnoPreparado` y `responder_asistente(turno, *, motor, metricas) -> Iterator[AsistenteEventoV1]`; `LimitesConversacion` (3 rondas, 12 preguntas, 4 KiB por resultado, 2 500 caracteres por respuesta, 2 000 por evento) y `MetricasTurno` (solo métricas, nunca contenido) |

- `preparar_turno` es ansiosa: corre antes de abrir el stream y lanza `ErrorDominio("contrato_invalido", "invalido",
  {"campo": "mensajes/<i>/…"})` por las reglas que el JSON Schema no expresa (último mensaje, resultados que responden a
  una llamada previa, llamadas válidas, rondas, tamaño de resultados). Oculta datos personales y recorta el historial.
- `responder_asistente` termina siempre con exactamente un `fin` o un `error`. Con `motor=None`, o si el motor lanza
  `ErrorDominio` de tipo `dependencia` (`motor_no_disponible`, `motor_rechazo`, `motor_interrumpido`) antes del primer
  texto, o termina sin texto, responde la guía sin IA (`fin.motivo = degradado`); un fallo después del primer texto es
  `error` con `code = motor_interrumpido`. Las llamadas inválidas del modelo se descartan; si no queda ninguna y no hubo
  texto, pide al motor una respuesta sin herramientas.

## Reglas que aplican

1. Ninguna operación usa `service_role` salvo firmar la URL de una evidencia tras registrar el acceso (`FirmadorUrls`).
2. Los modelos de entrada/salida son los Pydantic generados desde `packages/contracts`; nunca tipos ad hoc. Los modelos
   raíz validan también contra su JSON Schema (formatos `uuid`, `date-time`, `uri`), por eso las fechas salen en ISO 8601
   con zona y los uuid como texto.
3. `qtpillo_dominio` no importa transporte, SQL ni criptografía: nada de `fastapi`, `starlette`, `httpx`, `psycopg`,
   `jwt`, `cryptography`, `uvicorn`, `hashlib`, `hmac`, `base64` ni otros paquetes del monorepo. `tests/test_fronteras_dominio.py`
   lo comprueba con AST sobre cada módulo.
4. Todo contenido externo es dato: patrones y enumeraciones antes de llamar a la base; nada se interpola.
5. Toda operación deja rastro: eventos de custodia los emite la base; la auditoría (`RegistroAuditoria`) la registran los
   casos de uso y, si el puerto falla, va al log del proceso sin romper la respuesta (salvo la constancia del original).

## Pruebas

```bash
python -m uv run --frozen python -m pytest packages/dominio -q
python -m uv run --frozen --with pytest-cov python -m pytest packages/dominio -q --cov=qtpillo_dominio --cov-report=term-missing
```

Sin red ni base: dobles de todos los puertos en `tests/dobles_dominio.py`; reloj fijo. El asistente se prueba con motores
dobles, el conocimiento mínimo de `tests/fixtures/conocimiento_minimo.json` y la tabla de ocultación
`tests/fixtures/privacidad_casos.json`, que comparte con la web; `test_conocimiento_rutas_dominio.py` valida el conocimiento
real contra el esquema, las rutas de la web, las fuentes del repositorio y las reglas de redacción. Las implementaciones reales
de los puertos compartidas por API y MCP viven en `packages/adaptadores` (`qtpillo_adaptadores`). Cobertura mínima exigida: 90 %
de líneas del paquete.
