# packages/dominio — casos de uso compartidos por la API y el MCP

Paquete `qtpillo_dominio` (gestor `uv`, Python 3.13). Dueño: `QTPILLO-API-EXPERT`. Depende solo de `pydantic` y de
`qtpillo-contratos` (los modelos Pydantic generados en `packages/contracts/generated/py`).

## Por qué existe

La API HTTP y el servidor MCP exponen las **mismas operaciones** por dos transportes. Sin este paquete, «aprobar un
reporte» existiría dos veces y divergiría. Aquí vive la lógica; `services/api` y `services/mcp` son fachadas que
implementan los **puertos** y traducen `ErrorDominio` a `problem+json` o al error de la herramienta.

## Módulos

| módulo | contenido |
|---|---|
| `errores.py` | `ErrorDominio(code, tipo, detalle)`: `code` con el patrón de `problema.v1`; `tipo` ∈ invalido, no_autenticado, prohibido, no_encontrado, conflicto, limite, dependencia; `detalle` sin datos personales (para `limite`: `{eje, ventana_minutos, maximo}`) |
| `identidad.py` | `Usuario(uid, anonimo, jwt, claims)` con `repr` sin JWT ni claims; `ClienteIntegracion(id, nombre, scopes)` |
| `modelos.py` | reexporta los contratos (`ReciboOriginalV1`, `ReporteCreadoV1`, `UrlEvidenciaV1`, `DecisionSolicitudV1`, `DecisionRegistradaV1`, `VerificacionExpedienteV1`, `IngestaReporteV1`, `ProblemaV1`) y define los tipos internos `DatosRecibo`, `AccesoEvidencia`, `EventoCustodia`, `DecisionBase`, `ResultadoCalendario`, `RegistroAuditoria`; `a_iso8601` |
| `puertos.py` | `Protocol`s: `RepositorioUsuario` (PostgREST con el JWT), `RepositorioServicio` (conexión `qtpillo_api`), `Auditor`, `AlmacenOriginales`, `FirmadorUrls`, `FirmadorEventos`, `CalendarioSellos`, `Reloj`, `Huella`, `EmisorRecibos`, `VerificadorRecibos` |
| `casos_uso/ingesta.py` | `recibir_original` (E1) e `ingerir_reporte` (E2) |
| `casos_uso/evidencias.py` | `url_evidencia` (E3) |
| `casos_uso/decisiones.py` | `registrar_decision` (E4) |
| `casos_uso/verificacion.py` | `verificar_expediente` (E5) |
| `casos_uso/integracion.py` | `autenticar_cliente`, `verificar_integridad_integracion` (E6) |

## Casos de uso

| caso de uso | qué hace | identidad |
|---|---|---|
| `recibir_original(u, reporte_id, contenido, mime_declarado, nombre, *, almacen, servicio, huella, emisor, reloj) -> (ReciboOriginalV1, creado)` | tamaño ≤ 1 572 864, MIME por bytes mágicos (jpeg, png, webp, heic) igual a la cabecera y a la extensión; sube a `<uid>/<reporte_id>/<nombre>` con el JWT; constancia `api.original_recibido`; ante objeto existente, mismo sha256 → recibo nuevo (`creado=False`), distinto o sin constancia → `original_ya_subido`; recibo HMAC de 7 días | JWT del usuario (anónimo admitido); constancia como `qtpillo_api` |
| `ingerir_reporte(u, cuerpo, recibos, *, repo, verificador, reloj, auditor) -> ReporteCreadoV1` | un recibo válido por evidencia (mismo uid, ruta bajo `<uid>/<reporte_id>/`, tamaño y MIME, no vencido) o `recibo_original_invalido` sin tocar la base; `crear_reporte()` con los 14 `p_*` y `sha256_servidor` del recibo; `limite_ingesta` se propaga con su detalle | JWT del usuario |
| `url_evidencia(u, evidencia_id, motivo, *, repo, firmador_urls, reloj, auditor) -> UrlEvidenciaV1` | `registrar_acceso_evidencia()` **antes** de firmar; bucket y `ttl_segundos` (60 ∣ 300) los fija la base; `expira_en = ahora + ttl`; la ruta del bucket nunca sale | JWT del usuario; la firma es la única llamada con `service_role` |
| `registrar_decision(u, reporte_id, solicitud, *, servicio, firmador, calendario, reloj) -> DecisionRegistradaV1` | `registrar_decision_api` con los claims verificados (única llamada que falla hacia el cliente); firma Ed25519 del hash cabeza (`firmada` ∣ `pendiente` por `clave_no_configurada`, `clave_no_registrada`, `error_firma`); sello OTS (`pendiente` ∣ `no_solicitado`); auditoría `api.decision_firmada`/`api.firma_pendiente`/`api.sello_solicitado`. Firma y sello nunca deshacen la decisión | claims del validador en la transacción de `qtpillo_api` |
| `verificar_expediente(numero, *, servicio) -> VerificacionExpedienteV1` | patrón `QTP-9999-999999`; `verificar_expediente()`; `None` → `expediente_no_encontrado`; salida fuera de esquema (p. ej. un campo con datos personales) → `respuesta_invalida` | `qtpillo_api` |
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

Los adaptadores lanzan los demás (`ruta_ajena`, `token_invalido`, `reporte_ya_recibido`, `limite_ingesta`,
`acceso_denegado`, `evidencia_no_encontrada`, `decision_no_autorizada`, `decision_autoevaluacion`, `reporte_no_encontrado`,
`decision_estado_invalido`, `score_desactualizado`, `decision_solicitud_invalida`, `custodia_inmutable`,
`base_datos_no_disponible`); el dominio los propaga o decide sobre ellos.

## Reglas que aplican

1. Ninguna operación usa `service_role` salvo firmar la URL de una evidencia tras registrar el acceso (`FirmadorUrls`).
2. Los modelos de entrada/salida son los Pydantic generados desde `packages/contracts`; nunca tipos ad hoc. Los modelos
   raíz validan también contra su JSON Schema (formatos `uuid`, `date-time`, `uri`), por eso las fechas salen en ISO 8601
   con zona y los uuid como texto.
3. `qtpillo_dominio` no importa transporte, SQL ni criptografía: nada de `fastapi`, `starlette`, `httpx`, `psycopg`,
   `jwt`, `cryptography`, `uvicorn`, `hashlib`, `hmac`, `base64` ni otros paquetes del monorepo. `tests/test_fronteras.py`
   lo comprueba con AST sobre cada módulo.
4. Todo contenido externo es dato: patrones y enumeraciones antes de llamar a la base; nada se interpola.
5. Toda operación deja rastro: eventos de custodia los emite la base; la auditoría (`RegistroAuditoria`) la registran los
   casos de uso y, si el puerto falla, va al log del proceso sin romper la respuesta (salvo la constancia del original).

## Pruebas

```bash
python -m uv run --frozen python -m pytest packages/dominio -q
python -m uv run --frozen --with pytest-cov python -m pytest packages/dominio -q --cov=qtpillo_dominio --cov-report=term-missing
```

Sin red ni base: dobles de todos los puertos en `tests/dobles_dominio.py`; reloj fijo. Cobertura mínima exigida: 90 %
de líneas del paquete.
