# Arquitectura de QTPillo — repositorio, módulos y fronteras

Este documento fija **cómo está organizado el sistema y quién es dueño de qué**. Es la referencia para cualquier persona o agente que vaya a construir un módulo: dice dónde vive cada pieza, qué recibe, qué produce, qué tablas escribe y qué tiene prohibido. El modelo de datos en detalle está en [`modelo-datos.md`](modelo-datos.md); el sistema de detección en [`sistema-antifraude.md`](sistema-antifraude.md).

**Principio rector.** *PixelGuard decide cómo se mide el fraude; QTPillo decide cómo ese resultado se identifica, persiste, protege, audita, retiene y conecta con el expediente.* Una sola base canónica, una sola evidencia original, un solo historial de análisis, un solo score oficial por corrida, una sola cadena de custodia.

Las ubicaciones concretas, las pruebas que aceptan cada módulo y qué sigue reservado están en el [mapa de componentes](estructura-componentes.md). La normativa detallada de la aplicación web vive en [`web.md`](web.md); la de la API, el dominio, los adaptadores compartidos y el simulador, en los README de `services/api`, `packages/dominio`, `packages/adaptadores` y `services/simulador`. Las decisiones que cruzan módulos, con su alternativa descartada y su estado, están en [`decisiones.md`](decisiones.md).

---

## 1. Un repositorio, varios módulos: por qué monorepo y no submodules

| opción | qué implica | veredicto |
|---|---|---|
| **Monorepo con módulos como paquetes del workspace** (elegida) | Un solo `git`, un solo CI, un solo contexto para los agentes de IA. Cada módulo es una carpeta con su `pyproject.toml`/`package.json`, sus tests y su README de contrato. Un cambio de contrato y su implementación viajan en el mismo commit. | **Sí.** Es lo que un equipo de dos personas con 21 días necesita: cero fricción operativa y trazabilidad atómica entre contrato, base y código. |
| Git submodule por módulo | Cada módulo es otro repo referenciado por commit. Dos pasos para cada cambio (commit en el submodule, commit del puntero), *detached HEAD* frecuente, CI por repo, los agentes pierden el contexto cruzado. | No. Añade fricción y no aporta aislamiento que no dé un paquete del workspace. |
| Git subtree | Copia el historial de otro repo dentro de este. Útil para **importar** código que ya vive fuera. | No. El código previo de PixelGuard no se importa: se reescribe contra el modelo canónico (sus 6 tablas dejan de ser fuente). |
| Multi-repo por servicio | Un repo por servicio con contratos publicados como paquete. | No. El entregable del reto es **un** repositorio y el equipo es de dos personas. |

**Cuándo cambiaría la decisión.** Si PixelGuard tuviera que reutilizarse desde otro producto con su propio ciclo de versiones, se extrae `packages/pixelguard` a su repo y se consume como dependencia. Esa extracción es barata precisamente porque el paquete **no conoce la base de datos**: su único contrato es un JSON de entrada y otro de salida (§5).

**Qué es un «módulo» aquí.** Una carpeta del workspace con dueño, contrato de entrada/salida, tests propios y una regla de dependencia: los `packages/*` no dependen de ningún `services/*`; los `services/*` dependen de `packages/*` y de la base; `apps/web` solo depende de `packages/contracts`, de la API pública y de Supabase con la sesión del usuario (RLS). Un módulo puede probarse sin levantar el resto.

---

## 2. Mapa del monorepo

```
QTPillo/
├── apps/
│   └── web/                 Angular 22: PWA de captura + páginas institucionales + backoffice + /verificar/:expediente (web.md)
├── services/
│   ├── api/                 FastAPI: originales con recibo, ingesta write-first, URLs firmadas, decisiones firmadas y selladas, verificación, espejo REST
│   ├── worker/              proceso Python: toma la cola, orquesta etapas, PERSISTE resultados
│   ├── simulador/           CLI: corridas `simulado` sobre PixelGuard puro como `qtpillo_simulador`, reserva de corridas y evaluaciones simuladas
│   └── mcp/                 servidor MCP (FastMCP) para Innti
├── packages/
│   ├── contracts/           JSON Schema + OpenAPI exportado + tipos generados (TS y Pydantic `qtpillo_contratos`). Fuente de verdad de los payloads
│   ├── pixelguard/          motor anti-fraude PURO: señales, normalización, score, agregación. Sin base de datos
│   ├── clasificador/        NeuroCNT: hechos visuales y candidatas CNT sustentadas. Sin base de datos
│   ├── dominio/             casos de uso compartidos por api y mcp: original, ingesta, acceso a evidencia, decisión, verificación, integración
│   └── adaptadores/         implementaciones de los puertos del dominio compartidas por api y mcp: PostgreSQL como qtpillo_api, JWT, firma, sellos
├── supabase/
│   ├── migrations/          el modelo de datos, en 109 archivos de migración versionados (lotes 01–100; forward-only)
│   ├── tests/               84 archivos pgTAP, por tema
│   ├── seed.sql             datos de demostración (solo local)
│   └── config.toml          Supabase local (PG17; esquemas expuestos: public, antifraude)
├── infra/
│   └── pg-harness/          arnés para aplicar migraciones y pruebas sobre un PostgreSQL 17 sin Docker
├── scripts/                 verify.py (gate compartido `pnpm verify`) y verificar_base.py (TOML, enlaces, fronteras)
├── datasets/                manifiestos y verdad de referencia (los binarios no van a git)
├── docs/                    requisitos, arquitectura, modelo de datos, anti-fraude, marca, instalación, HANDOVER
├── package.json             workspace pnpm (apps/*, packages/*)
└── pyproject.toml           workspace uv (services/*, packages/pixelguard, packages/clasificador, packages/dominio, packages/adaptadores, packages/contracts/generated/py)
```

**`packages/contracts` no es el modelo de datos.** El modelo de datos son las migraciones. `contracts` define la **forma de los datos que cruzan una frontera**: lo que la PWA envía a la API y lo que la API responde, lo que el VLM devuelve, lo que PixelGuard entrega al worker, lo que un JSONB debe contener para que Postgres lo acepte, lo que el MCP devuelve a Innti. Un solo archivo por payload, del que se generan los tipos TypeScript (`generated/ts`) y Pydantic (`generated/py/qtpillo_contratos`, cuyos modelos raíz validan el dato contra su propio JSON Schema) y que Postgres valida con `pg_jsonschema`. El OpenAPI de la API (`openapi/qtpillo-api.yaml`) y su subconjunto para integradores (`openapi/qtpillo-integracion.yaml`: `/v1/integracion/*` y `/v1/salud`) los exporta FastAPI y `pnpm verify` los compara con los commiteados. Cambiar un esquema cambia a la vez la base y el código, y por eso va primero (*contract-first*).

### Recaptura v7: frontera shadow

El perfil `perfil-2026-09-v7` ejecuta `recaptura-qtpillo-fft-v1` como observación
`shadow`. `modelo_id` es siempre el UUID del perfil; `modelo_clave` solo sirve para
resolver el callable y el benchmark; `productor_id` identifica el adaptador. La
señal no participa en score, veto, compuerta, piso ni decisión. La migración 65
reemplaza de forma forward-only los CHECK de `senal_detalle.v1` y `score_card.v3`
como una unidad inseparable; las migraciones 09, 26 y 62–64 permanecen protegidas.

---

## 3. Los módulos, sus fronteras y su dueño

| módulo | responsabilidad | recibe | produce | escribe en la base | prohibido | agente dueño |
|---|---|---|---|---|---|---|
| `apps/web` (ciudadano) | Captura en vivo (galería solo en el modo demo declarado, [`decisiones.md`](decisiones.md) DA-61), consentimiento, selección del vehículo con el detector en el dispositivo o por *tap*, EXIF de lista blanca y hash en cliente, `metadatos_captura.v1`, cola offline, recibo con número de expediente, «mis reportes», catálogo de infracciones y pico y placa; Centro de privacidad y medición de uso opcional (DA-64, DA-65), documentos legales (DA-68), pie institucional, contacto y mapa del sitio (DA-71), ajustes de accesibilidad y guía de uso (DA-69, DA-70) | cámara, GPS, aviso legal vigente, `limites_captura()`, modelo del detector y fuentes servidos desde el propio origen (DA-63), preferencias de la persona en su dispositivo | 1..3 originales en Storage + ingesta write-first; con permiso, lotes `eventos_uso.v1` | Adaptador `rpc`: Storage `evidencias-originales/<uid>/<reporte_id>/<evidencia_id>.jpg` con el JWT del usuario y `crear_reporte()` con ese JWT. Adaptador `api`: `POST /v1/reportes/{reporte_id}/originales` por evidencia (la API sube con el mismo JWT y devuelve un recibo) y `POST /v1/reportes` con los recibos en `Qtpillo-Recibos` ([`decisiones.md`](decisiones.md) DA-20, DA-21). Medición de uso, solo con permiso: `registrar_eventos_uso()` con la clave `anon` y sin sesión (DA-65) | `service_role`; leer el score; insertar en tablas fuera de `crear_reporte()`; sacar del dispositivo fotogramas o detecciones; ofrecer la galería fuera del modo demo; medir sin permiso o con el JWT de la sesión; cookies, analítica, fuentes o scripts de terceros por defecto | `QTPILLO-WEB-EXPERT` |
| `apps/web` (backoffice) | Bandeja, score card explicable, overlays desde `detecciones`, decisión humana; métricas de evaluación, de operación (`metricas_operacion()`, DA-67) y de uso (`metricas_uso()`) | JWT validador/administrador | `decisiones` | `decisiones` solo por `POST /v1/reportes/{id}/decisiones` (adaptador `api`, decisión firmada y sellada; las sesiones no tienen INSERT sobre la tabla, DA-22), `perfiles.rol` y catálogos (administrador); configuración, perfiles de ejecución y claves de firma solo por las RPC auditadas (DA-17) | `UPDATE reportes.estado`; escribir `configuraciones`, `perfiles_ejecucion`, `perfil_modelos` o `claves_firma` directamente; leer originales sin pasar por la API | `QTPILLO-WEB-EXPERT` |
| `apps/web` (público) | `/verificar/:expediente` con QR; `/transparencia` con las cifras públicas | número de expediente | documento sin datos personales desde `verificar_expediente()` con la clave anon; la última instantánea de `estadisticas_publicas()`, con supresión por k (DA-66) | — | — | `QTPILLO-WEB-EXPERT` |
| `services/api` | Recepción del original con recibo HMAC (DA-20), ingesta write-first, URLs firmadas tras registrar el acceso, decisiones humanas firmadas (Ed25519) y selladas (OpenTimestamps), verificación pública, espejo REST de integración; errores `application/problem+json` (`problema.v1`, DA-25) | JWT de Supabase Auth verificado con el JWKS del proyecto y reenviado (DA-25); api key `qtp_<64 hex>` de integración; para decidir por integración, además el JWT del validador en `Qtpillo-Validador` (DA-42, DA-51) | respuestas de `contracts` (`recibo_original.v1`, `reporte_creado.v1`, `url_evidencia.v1`, `decision_registrada.v1`, `verificacion_expediente.v1`, `expediente_integracion.v1`, `listado_reportes.v1`, `decision_integracion.v1`, `estadisticas_integracion.v1`), `auditoria_log`; los eventos de custodia los emite la base | Con el JWT del usuario: el original en Storage, `crear_reporte()` y `registrar_acceso_evidencia()` por PostgREST. Como `qtpillo_api` (por `packages/adaptadores`): `registrar_decision_api()` y `registrar_decision_mcp()` con los claims verificados del validador (DA-36, DA-50), `firmar_evento()`, `solicitar_sello_expediente()`, `verificar_expediente()`, `autenticar_cliente_integracion()` y `auditoria_log` | abrir originales (DA-34); `service_role` fuera de firmar la URL de una evidencia; subir o borrar con `service_role`; `UPDATE reportes.estado`; INSERT directo en `decisiones`; conectar a la base con el token del usuario; comparar api keys fuera de `autenticar_cliente_integracion()` | `QTPILLO-API-EXPERT` |
| `services/worker` | Tomar análisis de la cola, descargar evidencias, invocar `pixelguard` y `clasificador`, **persistir** todo, redactar, generar derivadas, embeddings, sellos | filas de `analisis` pendientes; perfil fijado por `perfil_ejecucion_id` | filas en `antifraude.*`, `analisis_etapas`, `clasificaciones`, `vehiculos_reporte`, `contexto_reporte`, evidencias derivadas, `sellos_tiempo` | todo lo anterior como `qtpillo_worker` (sin `BYPASSRLS`) | insertar en `decisiones`; llevar un reporte a `aprobado`/`rechazado`; calcular hashes de custodia; usar `service_role` fuera de Storage y retención | `QTPILLO-PIPELINE-EXPERT` |
| `packages/pixelguard` | Medir las 17 señales, normalizar, ponderar, renormalizar, vetar, agregar por evidencia y por reporte | imágenes + metadatos del reporte + `perfil_por_id(perfil_ejecucion_id)` + vecinos de duplicados | `resultado_antifraude.v1` | **nada** | conocer la base; tener un umbral, un peso o un orden cableado | `QTPILLO-PIPELINE-EXPERT` |
| `packages/clasificador` | NeuroCNT: extracción visual tipada, consultas controladas y evaluación normativa sustentada | imagen **redactada**, contexto estructurado, reglas de la ciudad, catálogo de infracciones | `neurocnt_*.v1` | **nada** | recibir la imagen original; tratar texto de la imagen como instrucción | `QTPILLO-PIPELINE-EXPERT` |
| `packages/dominio` | Casos de uso compartidos por API y MCP: `recibir_original`, `ingerir_reporte`, `url_evidencia`, `registrar_decision`, `verificar_expediente`, `autenticar_cliente`, `verificar_integridad_integracion` y los de integración `consultar_expediente`, `listar_reportes`, `estadisticas` y `decidir_integracion`, con su catálogo cerrado de códigos de error | puertos (`Protocol`) que implementan `packages/adaptadores` y cada servicio: repositorios con la identidad del llamante, almacén de originales, firmadores de URL y de eventos, calendario de sellos, reloj, huella, recibos, auditor | modelos Pydantic de `qtpillo_contratos`; `ErrorDominio(code, tipo, detalle)` sin datos personales | ninguna escritura directa: las mismas funciones que la API, a través de los puertos | importar transporte, SQL o criptografía (`test_fronteras_dominio.py` y `scripts/verificar_base.py` lo vigilan); duplicar lógica en `api` o `mcp` | `QTPILLO-API-EXPERT` |
| `packages/adaptadores` | Implementaciones de los puertos que comparten API y MCP (DA-49): `RepositorioPostgres` como `qtpillo_api` (con las consultas y la decisión de integración), traducción de errores, `VerificadorJwt`, firma Ed25519, calendario OTS, reloj, huella y guardas de configuración | DSN de `qtpillo_api`, JWKS del proyecto, clave Ed25519, calendarios | implementaciones de `qtpillo_dominio.puertos` | como `qtpillo_api`, solo las funciones que la API ya ejecuta; claims del validador únicamente en la transacción de la función de decisión | importar `qtpillo_api`, `qtpillo_mcp`, `qtpillo_worker` o `qtpillo_simulador` (`scripts/verificar_base.py`); `service_role` | `QTPILLO-API-EXPERT` |
| `services/simulador` | Conector de desarrollo: reserva corridas pendientes para simulación, las toma con `tomar_analisis_simulado()`, genera mediciones sintéticas deterministas, compone el resultado con PixelGuard puro y persiste `simulado` por las funciones `*_simulado`; registra evaluaciones `evaluacion_corrida.v1` simuladas (DA-27, DA-28, DA-35) | sesión JWT de una persona administradora (`reservar`), `perfil_por_id(perfil_ejecucion_id)`, `senales_catalogo`, identificadores de las evidencias | filas con `origen_dato = 'simulado'` en las tablas del pipeline; derivadas sintéticas con `--derivadas` | como `qtpillo_simulador`: `analisis_etapas`, `contexto_reporte`, `evidencias` derivadas, `antifraude.senales_antifraude`, `scores_evidencia`, `scores`, `clasificaciones`, `analisis.pipeline_version`; `registrar_evaluacion_corrida()`; Storage `evidencias-derivadas` con `service_role` solo con `--derivadas` | `tomar_analisis()`; la credencial de `qtpillo_worker`; corridas reales; leer originales; `service_role` en SQL; importar o modificar `services/worker` | `QTPILLO-PIPELINE-EXPERT` |
| `services/mcp` | Seis herramientas para Innti + auditoría por llamada, como fachada de los casos de uso de integración de `packages/dominio` sobre `packages/adaptadores` | api key + scopes; argumento `validador_jwt` con el JWT del validador humano para decidir (DA-51) | respuestas sin PII salvo scope | `auditoria_log` (una fila por llamada), `decisiones` vía `dominio` y `registrar_decision_mcp()` con `via = 'mcp'` | decidir sin validador humano; devolver datos personales sin scope; importar `services/api`; SQL o lógica de negocio propios | `QTPILLO-INTEGRACION-EXPERT` |
| `packages/contracts` | Esquemas, OpenAPI exportado, tipos generados (TS y Pydantic), ejemplos/mocks | — | archivos versionados; `qtpillo_contratos` valida cada modelo raíz contra su JSON Schema | — | tipos ad hoc fuera del paquete; editar a mano un archivo generado | `QTPILLO-API-EXPERT` |
| `supabase/` | Modelo de datos, RLS, triggers, cola, jobs, catálogos, pruebas | — | — | — | editar una migración aplicada | `QTPILLO-SUPABASE-EXPERT` + `QTPILLO-QA-EXPERT` |
| transversal | Auditoría de seguridad, privacidad, licencias, fidelidad al alcance | — | hallazgos | — | implementar | `QTPILLO-AUDITOR` |

**Un solo dueño por tabla.** La matriz completa rol × tabla × operación está en `modelo-datos.md`. La regla corta: `public` lo escriben la API (a través de funciones), el worker y el simulador (en las tablas del pipeline, cada uno con su rol y el simulador solo en corridas reservadas) y el backoffice (solo `decisiones` y catálogos); `antifraude` lo escriben **únicamente el worker y el simulador** con el resultado de PixelGuard, y lo leen el backoffice y las vistas de métricas. La cadena de custodia no la escribe nadie a mano: la emiten triggers.

---

## 4. Flujo de un reporte, extremo a extremo

| # | paso | quién | qué queda escrito |
|---|---|---|---|
| 1 | El ciudadano captura en vivo y marca el vehículo: el detector (MediaPipe con EfficientDet-Lite0, Apache-2.0) corre en el navegador y propone una caja por vehículo; sin él, la marca es un *tap*. Ni fotogramas ni detecciones salen del dispositivo. La PWA fija el fotograma, escribe en el JPEG un EXIF de lista blanca (fabricante y modelo del dispositivo, fecha con zona, GPS del instante con su precisión, orientación y `Software = QTPillo PWA <versión>`) y arma `metadatos_captura.v1` con la vía, los ajustes de la cámara y la procedencia de cada dato, sin coordenadas. En el build de demostración (`PUBLIC_CAPTURA_GALERIA=demo`, DA-61) la foto puede venir de la galería: la PWA muestra qué datos traía, completa y declara los que faltan, la recodifica con la misma lista blanca EXIF y el reporte sale con `origen_captura = galeria`. La PWA genera el `reporte_id` (uuid v4) y calcula el SHA-256 de cada foto, ya con su EXIF. Con el adaptador `rpc` sube los originales a `evidencias-originales/<uid>/<reporte_id>/…` con su JWT. Con el adaptador `api` envía cada original a `POST /v1/reportes/{reporte_id}/originales`: la API **calcula el SHA-256 al recibir los bytes**, comprueba el MIME por bytes mágicos, sube el objeto a la misma ruta con el JWT del usuario (sin `service_role`, sin *upsert*), deja constancia `api.original_recibido` en `auditoria_log` y devuelve un recibo HMAC válido 7 días (`recibo_original.v1`, DA-20). Reenviar el mismo contenido devuelve un recibo nuevo; otro contenido en la misma ruta, 409 `original_ya_subido` | PWA; API con el JWT del usuario | objetos en Storage (bucket INSERT-only); constancia en `auditoria_log` |
| 2 | La PWA guarda el reporte en su cola offline y ejecuta la ingesta con el JWT del usuario. Adaptador `api`: `POST /v1/reportes` con `ingesta_reporte.v1` y un recibo por evidencia en la cabecera `Qtpillo-Recibos`; la API verifica cada recibo (MAC, mismo uid, ruta bajo `<uid>/<reporte_id>/`, tamaño, MIME, vigencia) **sin tocar la base** y llama a `crear_reporte()` con el `sha256_servidor` del recibo; un recibo inválido responde 422 `recibo_original_invalido` y el límite por autor o dispositivo, 429 `limite_ingesta` con `Retry-After` (DA-08). Adaptador `rpc`: la PWA llama a `crear_reporte()` por PostgREST con `sha256_servidor = hash_cliente` y el worker comprueba la integridad del objeto al procesar | API con el JWT del usuario, o la PWA con su JWT (adaptador `rpc`) | **una transacción**: `reportes` con su número de expediente `QTP-AAAA-NNNNNN` (DA-62), que `crear_reporte()` devuelve (por la API, en `reporte_creado.v1`) y el recibo de la PWA muestra con el enlace a `/verificar/<número>`, y con `metadatos_captura.v1` si la PWA los envía (DA-61; inmutables, y una vía que no corresponda al origen se rechaza con `metadatos_incoherentes`), `evidencias` (1..3) y `analisis` versión 1 en estado `pendiente` con el perfil de ejecución vigente. Los eventos `reporte_creado`, `expediente_asignado`, `evidencia_recibida` y `analisis_encolado` los emiten triggers: quien inserta no escribe la cadena, así que ningún camino de ingesta puede saltársela |
| 3 | El worker toma el análisis (`tomar_analisis()` con `SKIP LOCKED`), lo pone `en_proceso`, late cada pocos segundos | worker | `analisis.estado`, `tomado_en`, `latido_en`, `intento`; `analisis.pipeline_version` con la versión del pipeline de su perfil (la estampa el worker al tomar; NeuroCNT la exige); el reporte pasa a `en_analisis`; evento `analisis_iniciado` |
| 4 | El worker descarga los originales con `service_role` (única lectura de Storage sin política), consulta `perfil_por_id(perfil_ejecucion_id)`, recupera o genera el embedding CA5 y lo fija antes de consultar `antifraude.buscar_near_duplicates_ca5()`; después llama a **PixelGuard** con imágenes, metadatos, contexto externo y vecinos autorizados | worker → pixelguard | checkpoint append-only en `antifraude.evidencia_embeddings`; una falla no se convierte en lista vacía |
| 5 | PixelGuard devuelve `resultado_antifraude.v1`: por evidencia sus señales (con estado, confianza, peso nominal y efectivo), su score y sus vetos; la agregación «mínimo con consenso» del reporte; las etapas con latencias y omisiones; embeddings y artefactos forenses | pixelguard | nada; PixelGuard no abre Storage, red ni base de datos |
| 6 | El worker persiste, etapa por etapa: `analisis_etapas`, `contexto_reporte`, `evidencias` derivadas (`redactada`, `miniatura`, `mapa_forense`), `antifraude.evidencia_embeddings`, `antifraude.senales_antifraude`, `antifraude.scores_evidencia` y por último `antifraude.scores` | worker | CA5 usa DINOv2 Base exacto (revisión fija, 768 dimensiones, L2), solo originales post-activación y candidatos del mismo cliente o propietario lógico; los triggers verifican el resto del contrato y fijan `reportes.score_vigente_id` |
| 7 | El worker ejecuta **NeuroCNT**: VLM sobre imágenes redactadas → hechos → consulta institucional → evaluación normativa | worker → clasificador | Fases en `neurocnt_ejecuciones`, extracciones, hechos, consultas y evaluaciones; `clasificaciones` fuente `neurocnt` con soportes; evento `clasificacion_generada` |
| 8 | El worker cierra la corrida | worker | `analisis.estado = completado` (el trigger exige que exista un score); el reporte pasa a `en_revision` o `descartado` según la banda; evento `analisis_completado` |
| 9 | Un validador revisa en el backoffice: score card, overlays, propuesta de código; aprueba, rechaza, devuelve o marca duplicado. Por la API (`POST /v1/reportes/{id}/decisiones` con `decision_solicitud.v1`): en una transacción como `qtpillo_api` se fijan los claims verificados del JWT (`set_config('request.jwt.claims', …, true)`) y se llama a `registrar_decision_api()`, que exige identidad validadora, compara el score vigente e inserta con `via = 'api'` (DA-36); ninguna sesión inserta en `decisiones` (DA-22). Una integración (herramientas MCP o `POST /v1/integracion/expedientes/{numero}/decisiones`) decide solo en nombre de un validador humano de QTPillo: api key con `expedientes:decidir` más el JWT de esa persona (`validador_jwt` en MCP, `Qtpillo-Validador` en REST; DA-42, DA-51), y `registrar_decision_mcp()` inserta con `via = 'mcp'` y el cliente autenticado, idempotente para la misma decisión de la misma persona (DA-50) | backoffice, API, integración con validador humano | `decisiones`; el trigger `decisiones_aplicar` valida rol, autoría y estado, mueve `reportes.estado`, crea la clasificación `humano` al aprobar, fija `decision_final_en`, emite `decision_registrada` y escribe `auditoria_log` |
| 10 | En transacciones posteriores y sin claims, la API firma el hash del evento `decision_registrada` con Ed25519 y `firmar_evento()` (clave privada en `QTPILLO_FIRMA_PRIVADA_PATH`, fila vigente de `claves_firma` localizada por la huella de la clave pública) y, si hay `OTS_CALENDARS`, envía el hash al calendario y llama a `solicitar_sello_expediente()`; ningún fallo de firma o sello deshace la decisión (DA-23) y la respuesta `decision_registrada.v1` informa `firma.estado` (`firmada` ∣ `pendiente`) y `sello.estado` (`pendiente` ∣ `no_solicitado`). `firmar_evento()` solo acepta un evento `decision_registrada` existente, una firma de 64 bytes y una clave `ed25519` vigente (rechazos `P0001` `evento_inexistente`, `firma_evento_no_firmable`, `firma_longitud_invalida`, `clave_firma_no_vigente`), pero **no verifica** la firma: la verifica quien lee, el backoffice en el navegador con WebCrypto Ed25519 (respaldo en JavaScript) sobre los bytes UTF-8 de los 64 hex del hash y la clave pública de `claves_firma`. El worker confirma los sellos pendientes | API, worker | `custodia_eventos.firma`, `sellos_tiempo`; eventos `sello_solicitado`, `sello_confirmado`; `auditoria_log` (`api.decision_firmada` o `api.firma_pendiente` con `reporte_id` y la decisión como objeto; `api.sello_solicitado` con `reporte_id` y el sello como objeto) |
| 11 | Cualquiera verifica el expediente por QR: la web llama a `verificar_expediente()` con la clave anon; `GET /v1/verificar/{numero}` lo hace como `qtpillo_api` y valida la salida contra `verificacion_expediente.v1` (un campo fuera de esquema es 500, nunca se reenvía); las integraciones usan `GET /v1/integracion/expedientes/{numero}/integridad` con api key y scope `integridad:verificar` | público, integraciones | `verificar_expediente()` devuelve hashes, cadena, sellos y firma; **nunca** datos personales; deja rastro en `auditoria_log` (y `integracion.integridad_consultada` en cada llamada de integración) |
| 12 | La retención borra originales y anonimiza al vencer los plazos | `pg_cron` como `postgres`, Storage API vía `pg_net` + Vault | eventos `retencion_*` con el hash del archivo borrado; **la cadena sigue íntegra** |

Si en el paso 4-7 falla algo: el worker llama a `reintentar_analisis()` ante un fallo transitorio o a `marcar_analisis_incompleto_definitivo()` ante una revisión, dimensión o conflicto de embedding determinístico. La base aplica el backoff (120 s tras el primer fallo, 240 s tras el segundo) solo al camino transitorio; el cierre definitivo no reencola. Agotados los intentos transitorios, deja el reporte en `error_analisis` a la espera de un administrador, que reprocesa insertando `decisiones(accion = 'devolver')`. Si el worker muere sin avisar, el job `analisis_recuperar_colgados` detecta la falta de latido y reencola.

**Corridas simuladas (DA-27, DA-28).** `services/simulador` recorre los pasos 3-8 sobre corridas que una persona administradora reserva con `reservar_analisis_simulacion()` (subcomando `reservar`, sesión JWT por GoTrue y PostgREST): las toma con `tomar_analisis_simulado()`, late con `latir_analisis_simulado()`, no lee bytes de originales (solo identificadores y orden de las evidencias), genera mediciones sintéticas deterministas por semilla, compone el resultado con PixelGuard puro, persiste fase por fase con los mismos triggers que el worker y cierra con `completar_analisis_simulado()`; ante error, `reintentar_analisis_simulado()` o `marcar_analisis_incompleto_simulado()`. El reporte queda `en_revision` con número de expediente y `origen_dato = 'simulado'`, las métricas oficiales no lo cuentan (DA-12) y el worker nunca ve esas corridas. Con `--derivadas` sube una redactada y una miniatura sintéticas a `evidencias-derivadas` con `service_role`, solo contra la API de Storage (DA-35).

---

## 5. Contratos entre módulos

| frontera | contrato | archivo |
|---|---|---|
| PWA → API (original) | multipart `archivo` (+ `nombre` `<uuid>.<jpg∣png∣webp∣heic>` opcional) → `recibo_original.v1` (`ruta_storage`, `sha256_servidor`, `tamano_bytes`, `mime`, `recibo`, `expira_en`) | `packages/contracts/schemas/recibo_original.v1.json`; `openapi/qtpillo-api.yaml` (`recibirOriginal`) |
| PWA → ingesta | payload `ingesta_reporte.v1`: reporte, ubicación, consentimiento, huella del dispositivo, evidencias con `hash_cliente` y `metadatos_captura` (`metadatos_captura.v1`: vía, dispositivo, cámara o archivo, EXIF escrito, procedencia de cada dato y vehículo objetivo; sin coordenadas); por la API, además la cabecera `Qtpillo-Recibos` → `reporte_creado.v1` con `numero_expediente` | `packages/contracts/schemas/ingesta_reporte.v1.json`, `metadatos_captura.v1.json`, `reporte_creado.v1.json`; `openapi/qtpillo-api.yaml` (`crearReporte`) |
| API → clientes (todas las rutas) | `url_evidencia.v1` (`obtenerUrlEvidencia`), `decision_solicitud.v1` → `decision_registrada.v1` (`registrarDecision`), `verificacion_expediente.v1` (`verificarExpediente`, `verificarIntegridadIntegracion`), `expediente_integracion.v1` (`consultarExpedienteIntegracion`), `listado_reportes.v1` (`listarReportesIntegracion`), `decision_solicitud.v1` → `decision_integracion.v1` (`registrarDecisionIntegracion`), `estadisticas_integracion.v1` (`estadisticasIntegracion`); todo error es `application/problem+json` con `problema.v1` y un `code` estable (DA-25, DA-26) | `packages/contracts/schemas/*.v1.json`; `openapi/qtpillo-api.yaml` exportado por `scripts/exportar_openapi.py` y comparado en `pnpm verify`; Pydantic en `generated/py/qtpillo_contratos`; TS en `generated/ts` |
| API → base | con el JWT del usuario: `crear_reporte(...)`, `registrar_acceso_evidencia(...)`; como `qtpillo_api`: `registrar_decision_api(uuid, jsonb)` y `registrar_decision_mcp(uuid, jsonb, uuid)` con los claims en la transacción, `firmar_evento(...)`, `solicitar_sello_expediente(...)`, `verificar_expediente(text)`, `autenticar_cliente_integracion(text)` y las lecturas de integración sobre las políticas de `qtpillo_api` y las vistas de métricas | firmas en `modelo-datos.md` |
| simulador → base | `reservar_analisis_simulacion(uuid)` con la sesión de administración; como `qtpillo_simulador`: `tomar_analisis_simulado(text)`, `latir_analisis_simulado`, `completar_analisis_simulado`, `reintentar_analisis_simulado`, `marcar_analisis_incompleto_simulado`, `registrar_evaluacion_corrida(jsonb)` | `modelo-datos.md` §8.1 |
| base → worker | `tomar_analisis(worker_id)` devuelve `{analisis_id, reporte_id, version, intento, perfil_ejecucion_id}`; `perfil_por_id(perfil_ejecucion_id)` devuelve pipeline, pesos, umbrales, bandas, regla de agregación y modelos | `modelo-datos.md` |
| worker → PixelGuard | imágenes en memoria + `perfil` + metadatos del reporte (`origen_captura`, GPS del navegador, precisión, `capturado_en`, `cliente_version`, `fingerprint_dispositivo`, si la base le asignó ciudad por polígono) y de cada evidencia (`exif_saneado`, `c2pa`) + contexto externo + vecinos | tipos Pydantic de `packages/pixelguard` (entrada); no es un contrato compartido |
| **PixelGuard → worker** | `resultado_antifraude.v1` | `packages/contracts/schemas/resultado_antifraude.v1.json` |
| worker → base (`antifraude`) | filas de `senales_antifraude`, `scores_evidencia`, `scores` con `score_card.v3`; los triggers son la validación | `modelo-datos.md`, `score_card.v3.json`, `senal_detalle.v1.json` |
| worker → clasificador | imagen redactada + contexto estructurado mínimo + reglas | tipos Pydantic de `packages/clasificador` |
| clasificador → worker | `neurocnt_*.v1` | `packages/contracts/schemas/` |
| JSONB de la base | `detecciones.v1`, `exif_saneado.v1`, `metadatos_captura.v1`, `runt_snapshot.v1`, `custodia_payload.v1`, `pesos_senales.v2`, `umbrales_senales.v1`, `umbrales_score.v1`, `pipeline.v1`, `limites_captura.v1`, `senal_condicion.v1`, `calibracion_curva.v1`, `modelo_parametros.v1`, `agregacion_multiimagen.v1` | `packages/contracts/schemas/` (los CHECK `pg_jsonschema` son copia literal) |
| MCP ↔ Innti; espejo REST ↔ SSDD y Dei | seis herramientas y cinco operaciones REST sobre los mismos casos de uso y los mismos esquemas: `expediente_integracion.v1`, `listado_reportes.v1`, `decision_solicitud.v1` → `decision_integracion.v1`, `verificacion_expediente.v1`, `estadisticas_integracion.v1`; api key `qtp_` con un scope por capacidad (`expedientes:leer`, `expedientes:decidir`, `integridad:verificar`, `estadisticas:leer`; `datos_personales:leer` desenmascara placa y ubicación); errores del catálogo cerrado del dominio | `openapi/qtpillo-integracion.yaml` (subconjunto generado de `qtpillo-api.yaml`, fuente del mock Prism); `openapi/README.md` |

Regla: si dos módulos comparten una forma de dato, existe un archivo en `contracts` y **ninguno** define tipos propios para ella.

---

## 6. La cola de análisis: tabla + `SKIP LOCKED`, sin broker

La cola es la propia tabla `public.analisis`: una fila en estado `pendiente` con `disponible_en <= now()` es un trabajo. No hay pgmq ni broker externo.

| propiedad | cómo se cumple |
|---|---|
| Atomicidad con el write-first | La fila de `analisis` nace en la misma transacción que `reportes` y `evidencias`; si la ingesta hace rollback, no hay trabajo fantasma |
| Un trabajo, un worker | `tomar_analisis()` hace `select … for update skip locked limit 1`; dos workers nunca toman la misma fila |
| Idempotencia | `unique (reporte_id, version)`; reintentar es reabrir la misma fila con `intento + 1`, no crear otra |
| Reintento con backoff | `reintentar_analisis()` deja la fila `pendiente` con `disponible_en = now() + 60·2^intento` s; a los 3 intentos el reporte pasa a `error_analisis` |
| Corrida incompleta | `marcar_analisis_incompleto_definitivo()` para fallos determinísticos de CA5, sin backoff; `reintentar_analisis()` para fallos transitorios |
| Worker muerto | `latir_analisis()` cada pocos segundos; el job `analisis_recuperar_colgados` (cada 5 min) reencola lo que lleva 10 min sin latido |
| Perfil fijado | Al encolar se estampa `perfil_ejecucion_id` con el perfil vigente; la corrida usa **ese** perfil aunque después se publique otro |
| Trazabilidad | `analisis_encolado`, `analisis_iniciado`, `analisis_completado`, `analisis_fallido`, `analisis_reintentado` en la cadena de custodia; `analisis_etapas` con latencias y motivos de omisión |

pgmq queda como evolución posible sin cambiar el contrato `reporte_id + perfil → analisis + scores`: bastaría con que `tomar_analisis()` leyera de una cola en vez de la tabla.

---

## 7. PixelGuard: el motor anti-fraude como paquete puro

| aspecto | regla |
|---|---|
| Entrada | Imágenes, metadatos del reporte, contexto externo ya consultado (clima, sol, OSM) y vecinos de duplicados; **y el perfil de ejecución**: pipeline (orden, compuertas, piso de señales), pesos de dos niveles, umbrales y normalización por señal, bandas, regla de agregación, modelos por etapa |
| Salida | `resultado_antifraude.v1`: por evidencia, cada señal con `estado_evaluacion` (evaluada, omitida, fallida), `valor`, `puntaje`, `confianza`, `peso_nominal`, `peso` efectivo, `umbral_aplicado`, `modelo_id`, explicación y detalle; el score por evidencia con sus vetos; la agregación del reporte; las etapas con latencias; embeddings y artefactos |
| Señales de ámbito reporte | Se miden una vez y se **replican por evidencia**: cada foto tiene su propio conjunto de señales evaluadas y por tanto su propia renormalización de pesos; así la base puede comprobar que `Σ contribución = score bruto` de cada foto |
| Agregación multiimagen («mínimo con consenso») | `score_reporte = min(score_evidencia)`: el reporte vale lo que su foto menos confiable. Si el promedio supera al mínimo en más de `divergencia_max_puntos`, `revision_sugerida = true`. Un veto en cualquier evidencia veta el reporte. La evidencia que fijó el mínimo queda registrada (`evidencia_determinante_id`) |
| Política de señales | `bloqueante` (puede vetar hasta `descartar`), `degradante` (baja el score; como mucho fuerza `revisar`), `informativa` (se muestra, peso 0). Vive en `senales_catalogo.politica`; la base rechaza un veto sobre una señal informativa y un tope de descarte sobre una degradante |
| Si falla una señal | `bloqueante` que no se puede calcular → la corrida termina `incompleta` y se reintenta; `degradante`/`informativa` → se omite con motivo, se renormaliza y se traza |
| Piso de señales | Menos de `minimo_senales` evaluadas o una familia obligatoria sin señal → no hay score (`senales_insuficientes`); un score sobre dos señales no es un ensemble |
| Score ≠ probabilidad | `probabilidad_fraude` solo puede escribirse si el perfil tiene `calibracion_id`; con el perfil heurístico de arranque queda `NULL` y el score 0-100 es un índice, no una probabilidad |
| Lo que no hace | Leer o escribir la base; calcular hashes de custodia; decidir sobre el expediente; tener constantes numéricas de scoring en el código |

El detalle de cada frente, señal, función de normalización y fórmula está en `sistema-antifraude.md`.

---

## 8. Clasificador CNT

**NeuroCNT** es la capacidad de clasificación implementada por `packages/clasificador` y orquestada por `services/worker`. Su especificación completa está en [neurocnt.md](neurocnt.md).

El VLM recibe únicamente imágenes redactadas y un catálogo de hechos; devuelve observaciones tipadas, sin códigos legales. El worker consulta fuentes institucionales activas y verificadas y congela sus fragmentos. La evaluación normativa recibe el conjunto exacto de hechos y fragmentos y propone cero o más candidatas CNT con soportes explícitos. Un resultado vacío válido se distingue de un error técnico.

Cada llamada registra entrada, salida, modelo, prompt, esquema y costos. Los hijos y el cierre de fase se confirman juntos; los checkpoints cerrados sobreviven a reintentos. No se mantiene una transacción abierta durante llamadas de red. Las versiones históricas `vlm_salida.v1` y `motor_reglas.v1` siguen disponibles por compatibilidad; la ruta nueva usa `fuente = neurocnt`.

Ninguna candidata decide: una persona escribe la resolución en `decisiones`.

---

## 9. Identidades y seguridad por módulo

| módulo | identidad en la base | identidad en Storage | nunca |
|---|---|---|---|
| PWA / backoffice | JWT de Supabase Auth (rol en `perfiles`, incluidas sesiones anónimas); la medición de uso, solo la clave `anon` sin sesión (`registrar_eventos_uso()`, DA-65) | JWT del usuario | `service_role`; medir con el JWT de la persona |
| API | JWT del usuario verificado con el JWKS del proyecto (`ES256`, `aud`, `iss`, `exp`; sin secreto compartido, DA-25) y reenviado a PostgREST para lo que pertenece al usuario (`crear_reporte()`, `registrar_acceso_evidencia()`); rol `qtpillo_api` (LOGIN, sin `BYPASSRLS`) para `registrar_decision_api()` con los claims verificados fijados en la misma transacción (DA-36), `firmar_evento()`, `solicitar_sello_expediente()`, `verificar_expediente()`, `autenticar_cliente_integracion()` y `auditoria_log` | JWT del usuario para subir el original; `service_role` **solo** en `POST /storage/v1/object/sign` tras `registrar_acceso_evidencia()` (`FirmadorUrlsStorage`, única clase que conoce la clave) | abrir originales (DA-34); subir o borrar con `service_role`; UPDATE de estados; INSERT directo en `decisiones`; conectar a la base con el token del usuario |
| worker | rol `qtpillo_worker` (LOGIN, sin `BYPASSRLS`, políticas explícitas) | `service_role` para leer originales y escribir derivadas | `decisiones`; `aprobado`/`rechazado` |
| simulador | rol `qtpillo_simulador` (LOGIN, sin `BYPASSRLS`, sin membresía en `qtpillo_worker`); solo funciones `*_simulado`; el proceso termina si `current_user` no es ese rol; `reservar` usa la sesión JWT de una persona administradora por GoTrue y PostgREST (DA-28) | `service_role` **solo** para subir derivadas sintéticas a `evidencias-derivadas` con `--derivadas` (DA-35) | `tomar_analisis()`; credencial del worker; originales; `service_role` en SQL; `decisiones`, `sellos_tiempo`, `clientes_integracion`, `configuraciones` |
| MCP y espejo REST de integración | rol `qtpillo_api` (por `RepositorioPostgres` de `packages/adaptadores`) para autenticar la api key (`autenticar_cliente_integracion()`) y leer el expediente según scopes; para decidir, el JWT del validador humano (`validador_jwt` en MCP, `Qtpillo-Validador` en REST) verificado con JWKS y fijado como claims en la transacción de `registrar_decision_mcp()`; nunca se persiste ni se registra | — | decidir sin persona validadora; aceptar una referencia externa como autor; PII sin scope; `service_role` |
| pg_cron | `postgres` | Storage API vía `pg_net` + secretos en Vault | — |

Garantías que no dependen de que la aplicación se porte bien: WORM del original por **ausencia** de políticas de UPDATE/DELETE en Storage; cadena de custodia calculada por trigger; `aprobado`/`rechazado` alcanzables solo desde el trigger de `decisiones`; `registrar_decision_api()` y `registrar_decision_mcp()` ejecutables únicamente por `qtpillo_api`, con un solo cuerpo común (`registrar_decision_canal()`, DA-50) y sujetas a los mismos triggers y CHECK que un INSERT de sesión; RLS deny-by-default en los dos esquemas; `service_role` sin rastro en PWA, API pública ni MCP. La ruta `verificar` y las de integración rechazan cualquier salida que no cumpla su esquema (`verificacion_expediente.v1` y los cuatro de integración, todos con `additionalProperties: false`), de modo que un dato personal nunca sale por ahí aunque la base lo devolviera.

---

## 10. Cómo se construye con agentes de IA

| orden | change | módulos | agente dueño | gate | estado en el repositorio |
|---|---|---|---|---|---|
| 0 | modelo de datos (este repositorio) | `supabase/`, `packages/contracts` | SUPABASE-EXPERT, QA-EXPERT | `supabase db reset` + `supabase test db`; arnés local (`pnpm db:harness:test`) mientras no haya Docker | 109 archivos de migración (108 numerados, lotes 01–100, y 1 legacy) y 84 archivos pgTAP actuales; el baseline histórico de 51/37 se conserva en `HANDOVER.md` |
| 1 | PixelGuard | `packages/pixelguard` | PIPELINE-EXPERT | pytest contra `resultado_antifraude.v1` con fixtures; sin base | implementado (estado en su README) |
| 2 | Worker | `services/worker` | PIPELINE-EXPERT | corrida completa sobre el seed local: `analisis` completado, triggers sin excepciones, `v_latencias_etapas` con datos | lo fija su README y su responsable |
| 3 | API de custodia, dominio, adaptadores y espejo REST de integración | `services/api`, `packages/dominio`, `packages/adaptadores`, `packages/contracts/generated/py`, `openapi/qtpillo-api.yaml`, `openapi/qtpillo-integracion.yaml` | API-EXPERT | `exportar_openapi.py --check`, `--integracion --check` y `generar_py.py --check` sin deriva; pytest de dominio (253), adaptadores (45) y API (273) sin red, dentro de `pnpm verify`; `test_integracion_remota.py` con `QTPILLO_API_TEST_INTEGRACION=1` contra el proyecto del reto | implementado: once operaciones `/v1` (cinco de integración), once casos de uso, once esquemas de payload más `problema.v1` |
| 3b | Simulador de corridas | `services/simulador` | PIPELINE-EXPERT | pytest unitario (102) en `pnpm verify`; `test_integracion_arnes.py` contra el arnés: corrida `simulado` completada, reporte `en_revision` con número, `verificar_cadena()` íntegra, rol sin EXECUTE sobre `tomar_analisis` (DA-27, DA-28) | implementado: `reservar`, `corridas`, `evaluacion generar∣registrar` |
| 4 | Clasificador | `packages/clasificador` | PIPELINE-EXPERT | evals de código CNT y prueba de inyección de prompt | contratos definidos; implementación pendiente (su README) |
| 5 | PWA + backoffice + consola de integración | `apps/web` | WEB-EXPERT | `pnpm --filter web lint`, `check` (contraste, build de producción y `tsc`), `test`, `build` en las tres superficies y `e2e:produccion`, también en CI; e2e Playwright completa contra `qtpillo-development`, fuera de CI ([`web.md`](web.md) §13) | implementada, incluida la consola `/backoffice/integracion` que llama al MCP y al espejo REST con la api key en memoria y enseña la trazabilidad de cada llamada ([`web.md`](web.md), [`integracion.md`](integracion.md) §9), y la experiencia ciudadana: Centro de privacidad, documentos legales, pie institucional, accesibilidad configurable, cifras públicas y métricas de operación y de uso (DA-63 a DA-71) |
| 6 | MCP | `services/mcp` | INTEGRACION-EXPERT | pytest sin red (dobles de los puertos, `fastmcp.Client` en memoria, `httpx` ASGI para HTTP) dentro de `pnpm verify`; humo stdio con el Inspector (`--cli`) y HTTP contra el arnés | implementado: FastMCP 3.2.4, seis herramientas con `outputSchema` literal de `packages/contracts`, auditoría por llamada, límite por cliente, stdio y HTTP streamable sin estado, `/salud` y CORS cerrado ([`services/mcp/README.md`](../../services/mcp/README.md)) |
| 6b | Simulador externo de SSDD/Dei | `services/sim-externo`, `packages/contracts/examples/escenarios` | INTEGRACION-EXPERT | pytest sin red (servidor MCP real en memoria con `httpx.ASGITransport`, REST y GoTrue con `httpx.MockTransport`): diez escenarios por MCP y REST con su fila de auditoría, dentro de `pnpm verify`; `todos` contra API y MCP en marcha con una api key de prueba | implementado: CLI `simular_externo.py` (`listar`, `escenario`, `todos`), cliente MCP con el SDK oficial, informe y receptor local ([`integracion.md`](integracion.md) §8, [`services/sim-externo/README.md`](../../services/sim-externo/README.md)) |
| 7 | Auditoría | transversal | AUDITOR | 0 hallazgos rojos; advisors de Supabase limpios | por change |

Reglas de trabajo para cualquier agente:

1. **Contrato antes que código.** Si el módulo necesita una forma de dato que no existe en `packages/contracts`, se añade el esquema primero.
2. **La base valida; el código no la sustituye.** Un trigger que rechaza un score incoherente es la especificación ejecutable; el código del worker debe producir filas que pasen los triggers, no saltárselos.
3. **Nada cableado.** Umbrales, pesos, orden de etapas, modelos y bandas vienen de `perfil_por_id(perfil_ejecucion_id)`. Una constante numérica de scoring en el código es un error.
4. **Un módulo se prueba solo.** `pixelguard` y `clasificador` tienen fixtures y no necesitan base; `dominio`, `api`, `mcp` y `simulador` se prueban con dobles de sus puertos, sin red ni base, y sus pruebas de integración llevan el marcador `integracion` (`test_integracion_remota.py` contra el proyecto del reto; `test_integracion_arnes.py` contra el arnés); `worker` corre contra Supabase local (o el arnés) y el humo del MCP, contra el arnés. Lo que solo Supabase real acredita (conflicto de subida y `/object/sign` de Storage, *password grant* de GoTrue, JWKS `ES256`, `DETAIL` de PostgREST para `Retry-After`, calendario OpenTimestamps) se marca «verificar en Supabase» hasta que el humo lo confirme.
5. **Se ejecuta antes de declararlo hecho.** SQL no aplicado y tests no corridos no cuentan como terminados.
6. **Lo que no está verificado se marca.** Versiones de modelos, licencias, rotaciones de pico y placa y plazos legales llevan marcador hasta que alguien los confirme.

---

## 11. Fuera del piloto (evolución consciente)

| tema | estado | qué lo desbloquea |
|---|---|---|
| pgmq u otro broker | no | volumen que haga insuficiente el `SKIP LOCKED`; el contrato no cambia |
| Webhooks hacia SSDD/Dei | no: SSDD/Dei consultan por el espejo REST o el MCP ([integracion.md](integracion.md)); el simulador externo solo guarda en un receptor local lo que recibió (DA-43) | un change propio con firma, reintentos y registro de destinos |
| Ejecutar el simulador externo desde el navegador | no: la consola de integración ejecuta las mismas definiciones de escenario con sus propias llamadas; el CLI vive fuera y nadie lo lanza desde la web | un servidor de tareas propio, que hoy no existe ni hace falta |
| Confirmación de sellos OpenTimestamps | la API solicita el sello solo con `OTS_CALENDARS` configurado (vacío por defecto: sin red, `sello.estado = no_solicitado`); la fila `pendiente` la confirma el worker | calendario configurado en el entorno de la API y humo del ciclo solicitar → confirmar: verificar en Supabase |
| Sesiones MCP con estado (flujo `GET` SSE, notificaciones del servidor, reanudación) | no: el transporte HTTP es sin estado (`stateless_http`); cada `POST` autentica su api key y deja su fila de auditoría | notificaciones hacia Innti; iría con los webhooks, en un change propio |
| Decisión por integración sin persona | no: toda decisión por MCP o REST lleva la api key con `expedientes:decidir` y el JWT verificado de un validador humano de QTPillo; la referencia externa del operador solo va a la auditoría (DA-42, DA-51) | ninguna: la IA ni un agente sancionan |
| Decisiones `devolver` o `duplicado` por integración | no: el canal de integración solo aprueba o rechaza | una necesidad de SSDD o Dei que lo justifique y su contrato |
| `expedientes` 1:N `reportes` | no | consolidar varios reportes en un expediente; el modelo lo admite de forma aditiva (`duplicado_de` ya enlaza) |
| Calibración estadística completa (volumen, splits, curvas) | dataset de 45 imágenes como MVP operativo | un dataset mayor; el modelo ya guarda todo lo que la calibración necesitará |
| Aprobación dual (técnico + negocio) de un perfil | un solo aprobador técnico | política del equipo; la tabla ya guarda quién y cuándo |
| Extraer PixelGuard a su propio repositorio | no | reutilización desde otro producto; el paquete ya está desacoplado |
| Pipeline de despliegue de migraciones | `supabase db push` por una sola persona ([`decisiones.md`](decisiones.md) DA-01) | un proyecto de staging que permita aprobar y aplicar desde CI |
| Mapa de calor materializado | celdas calculadas en cada consulta (DA-13) | p95 de la consulta por encima del objetivo; agregación diaria con pg_cron |
| Mapa de calor público | solo validador y administrador (DA-14); lo público son las cifras agregadas de `/transparencia`, sin geografía (DA-66) | un análisis de privacidad propio de la publicación abierta |
| Símbolos del Estado en el pie (barra GOV.CO, marca país, escudo) | no: el piloto no es una entidad pública y el pie sigue el modelo de la Res. MinTIC 1519 de 2020 sin ellos (DA-71) | que lo opere un organismo de tránsito sujeto a la Ley 1712 de 2014 |
| Mapa del sitio en XML | no: `/mapa-del-sitio` publica la lista en HTML | un dominio definitivo del servicio |
| Responsable del tratamiento y canales reales | de demostración, declarados en el pie y en los documentos (DA-71) | los datos reales del responsable y la evaluación del Registro Nacional de Bases de Datos, antes de recibir reportes de ciudadanos reales ([`HANDOVER.md`](../HANDOVER.md) §4) |
| Rol técnico separado de la administración | desarrolladores con `administrador` (DA-16) | capacidades distintas entre operación y configuración técnica |

## Contexto geotemporal del reporte

El Worker adquiere una única instantánea `contexto_reporte.v1` por reporte y la
comparte con sus 1..3 evidencias. Solar y calendario son locales; Open-Meteo y
Overpass son proveedores best-effort con allowlist, caché y degradación
independiente. La persistencia pasa por `obtener_contexto_geotemporal_reporte` y
`persistir_contexto_geotemporal_reporte`; nunca se reabre una corrida cerrada. No participan
Nominatim, Mapillary, OSM histórico ni observadores visuales.
