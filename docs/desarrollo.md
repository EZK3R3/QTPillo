# Desarrollo de QTPillo con agentes

Esta guía es compartida y versionada. Un checkout contiene el contexto necesario para trabajar; las configuraciones personales de Claude, Codex u otro asistente son opcionales. El producto usa Python, TypeScript y Supabase PostgreSQL, no QITS Java.

## Lectura y fuentes de verdad

1. `HANDOVER.md`: estado comprobado, limitaciones y siguiente trabajo.
2. `requisitos.md`: aceptación del producto y trazabilidad L01–L23.
3. `arquitectura/arquitectura.md`: módulos, dependencias y flujo.
4. `arquitectura/decisiones.md`: decisiones que cruzan módulos, con su alternativa descartada y su estado. Una implementación que contradiga una decisión aprobada registra antes una decisión nueva.
5. `arquitectura/modelo-datos.md` y `supabase/migrations/`: contrato de persistencia; ante una discrepancia, reproducirla y corregir SQL, pruebas y documento juntos.
6. `packages/contracts/schemas/`: payloads compartidos; leer el README del módulo a modificar y sus pruebas.
7. `arquitectura/integracion.md`: identidades, scopes, herramientas MCP, espejo REST, errores, auditoría, conexión de Innti/SSDD/Dei y escenarios de integración.
8. `arquitectura/guia-estados.md`: estados del reporte y de la corrida, eventos de custodia, número de expediente, firmas y sellos, con qué hacer y qué no hacer en cada uno. La [guía de estados y eventos](arquitectura/guia-estados.md) es la referencia del personal de validación y administración.

El [mapa de componentes](arquitectura/estructura-componentes.md) ubica las carpetas, los módulos, las pruebas y los gates de cada implementación e indica qué sigue reservado. Un archivo reservado con docstring/README no es una funcionalidad ni una prueba aprobada.

El SQL ejecutado es la evidencia del comportamiento, no una garantía de que todo comportamiento sea correcto. Un test fallido o una contradicción con requisitos se investiga; nunca se elimina una protección para que una fixture pase.

## Fronteras y propiedad de cambios

`development` es la rama principal de integración y la base para las nuevas ramas de desarrollo. Antes de iniciar una tarea, actualizar las referencias remotas y registrar el commit de partida; antes de integrar, revisar los cambios de ambas ramas y ejecutar los checks del resultado combinado. `main` conserva su estado hasta una integración expresamente acordada. Un diagnóstico histórico no sustituye las fuentes vigentes anteriores.

| Área | Responsabilidad | Dependencias permitidas |
|---|---|---|
| `packages/pixelguard` | Señales, normalización, pesos, vetos y agregación | Contratos e interfaces de datos de entrada; sin SQL ni credenciales |
| `packages/clasificador` | NeuroCNT: hechos visuales y candidatas CNT sustentadas | Contratos, proveedores inyectados; sin persistencia |
| `packages/dominio` | Casos de uso de original con recibo, ingesta, acceso a evidencia, decisión, verificación e integración, compartidos por API y MCP | Solo `pydantic` y `qtpillo_contratos` (Pydantic generado); puertos `Protocol` para todo lo externo. Sin transporte, SQL ni criptografía: `packages/dominio/tests/test_fronteras_dominio.py` (AST) y `scripts/verificar_base.py` lo vigilan |
| `packages/adaptadores` | Implementaciones de los puertos del dominio que necesitan la API y el MCP: conexión PostgreSQL como `qtpillo_api` (incluidas las consultas y la decisión de integración), traducción de errores de la base, verificación del JWT con JWKS, firma Ed25519, calendario OpenTimestamps, reloj, huella y guardas de configuración ([decisiones.md](arquitectura/decisiones.md) DA-49) | Dominio, contratos, `psycopg`, `pyjwt`, `cryptography` y `httpx`; nunca `qtpillo_api`, `qtpillo_mcp`, `qtpillo_worker` ni `qtpillo_simulador` (`scripts/verificar_base.py` y `packages/adaptadores/tests` por AST); sin `service_role`. Lo importan `services/api` y `services/mcp` |
| `services/worker` | Cola, fuentes externas, inferencia y persistencia | Paquetes puros, PostgreSQL y Storage |
| `services/api` | Verificación del JWT con el JWKS del proyecto y api keys, transporte HTTP, adaptadores propios del transporte HTTP (PostgREST, Storage, recibos, auditoría con contexto de la petición), OpenAPI exportado (`qtpillo-api.yaml` y su subconjunto `qtpillo-integracion.yaml`), errores `problema.v1` | Dominio, `packages/adaptadores` y contratos; PostgREST y Storage con el JWT del usuario; PostgreSQL como `qtpillo_api`; `service_role` solo para firmar URLs; no duplicar decisiones de negocio ([decisiones.md](arquitectura/decisiones.md) DA-24..DA-26, DA-36, DA-49) |
| `services/mcp` | Servidor FastMCP 3.2.x: seis tools fachada de los casos de uso de integración, verificador de api key sobre `autenticar_cliente_integracion()`, middleware de auditoría por llamada, límite por cliente y defensa de scopes, transportes stdio y HTTP streamable sin estado, `/salud` y CORS cerrado (DA-44, DA-52) | Dominio, `packages/adaptadores`, contratos y `fastmcp`; nunca importa `services/api`, `services/worker` ni `services/simulador`, no menciona `service_role` (`scripts/verificar_base.py`) ni duplica decisiones de negocio o SQL (DA-49); nunca registra la api key, el `validador_jwt` ni el motivo |
| `services/sim-externo` | Simulador de SSDD/Dei: cliente externo real del MCP (SDK cliente oficial, HTTP streamable) y del espejo REST que ejecuta los escenarios de `packages/contracts/examples/escenarios/` con informe y receptor local ([integracion.md](arquitectura/integracion.md) §8, [decisiones.md](arquitectura/decisiones.md) DA-43) | `httpx`, `mcp` (cliente) y `qtpillo_contratos`; nunca la base, el dominio, los adaptadores ni otro servicio, ni `service_role` (`scripts/verificar_base.py`); api key y JWT solo por entorno y en memoria, nunca en salida, informe ni receptor |
| `services/simulador` | Reserva de corridas para simulación, corridas `simulado` con PixelGuard puro por las funciones `*_simulado`, evaluaciones simuladas | PixelGuard, contratos, PostgreSQL como `qtpillo_simulador`, GoTrue/PostgREST con sesión de administración; Storage con `service_role` solo para derivadas con `--derivadas`; sin worker ([decisiones.md](arquitectura/decisiones.md) DA-27, DA-28, DA-35) |
| `apps/web` | Captura write-first con cola offline, seguimiento, infracciones, backoffice de validación y verificación pública ([web.md](arquitectura/web.md)) | Tipos generados de `packages/contracts`, sesión Supabase del usuario (RLS) y `services/api` (adaptador `api`); sin `service_role` ni conexiones SQL |
| `supabase` | Integridad, RLS, custodia, catálogos, colas y retención | Migraciones correctivas y pruebas con roles reales |

Cada tarea declara archivos bajo su responsabilidad, contrato que consume, salida que produce y prueba que la acepta. Cuando haya agentes concurrentes, asignar archivos distintos y compartir explícitamente cambios de contrato. No revertir trabajo ajeno. Inyectar las reglas relevantes de esta guía en cada delegación; no depender de memoria de otra sesión.

## Reglas obligatorias

- Migraciones aplicadas son inmutables. Añadir un lote correctivo; no reescribir ni borrar historial SQL ya usado. Los catálogos se instalan con migraciones; `seed.sql` contiene únicamente demostración.
- Una migración nueva lleva un timestamp mayor que la última versión de `supabase/migrations/` y el número de lote siguiente al mayor existente. El historial tiene versiones con fecha futura (hasta `20260930…`), así que `supabase migration new` genera hoy un timestamp que quedaría ordenado antes que ellas: mientras existan, el archivo se crea a mano con la última versión más uno ([instalacion.md](instalacion.md) §3). `scripts/verificar_base.py` rechaza un lote ordenado después de otro mayor, salvo las excepciones históricas congeladas en el propio script.
- SQL con nombres españoles `snake_case`, UUID, `timestamptz`, enums y `search_path = ''` en funciones. RLS y grants explícitos son capas independientes. Probar ciudadano propio/ajeno, sesión anónima, validador, administrador, API y worker.
- Una corrida usa `perfil_ejecucion_id` devuelto por la cola. Cargar ese perfil por ID, aunque esté retirado. Los perfiles publicados, sus configuraciones y modelos deben conservar la reproducibilidad.
- La cola se opera por funciones autorizadas; nunca escribir estados directamente desde el worker. Cada fase NeuroCNT guarda hijos y cierre en la misma transacción; conserva checkpoints cerrados al reintentar. Las llamadas de red ocurren fuera de transacciones. La posesión del subtrabajo se verifica mediante token y latido.
- Evidencias, análisis, clasificaciones, scores y decisiones deben pertenecer al mismo reporte. Un UUID válido de otro expediente no es una referencia válida.
- Ningún score aprueba una infracción. Las decisiones humanas son append-only; el ciudadano no recibe pesos, umbrales ni score interno.
- No usar `service_role` en consultas de aplicación. Su uso excepcional es Storage: worker para objetos; simulador para las derivadas sintéticas de corridas simuladas ([decisiones.md](arquitectura/decisiones.md) DA-35); API para firmar URLs después de registrar acceso; jobs para retención. Nunca enviarlo al cliente o a herramientas MCP.
- Ningún dato real, secreto, peso de modelo o archivo personal del asistente entra en Git. Pruebas con datos sintéticos. No instalar modelos sin verificar versión, licencia y recursos.
- Las cifras de score son configuración del perfil. Límites técnicos de seguridad, tamaños de protocolos y constantes matemáticas sí pueden pertenecer al código si se documentan.
- Contrato antes que implementación: actualizar esquemas, validación SQL, fixtures y consumidores juntos. Los tipos generados proceden de herramientas, nunca de una reconstrucción manual del esquema.
- La API verifica el JWT con el JWKS del proyecto (algoritmos asimétricos, `aud`, `iss`, `exp`) y lo reenvía a PostgREST y Storage; a la conexión `qtpillo_api` solo llegan claims verificados, fijados con `set_config('request.jwt.claims', …, true)` en la misma transacción que `registrar_decision_api()`. Nunca conectar a la base con el token del usuario, nunca abrir originales desde la API y nunca insertar en `decisiones` fuera de esa función (DA-25, DA-34, DA-36). Firma Ed25519 y sello OpenTimestamps van en transacciones posteriores y jamás deshacen una decisión (DA-23).
- La huella del original la calcula la API al recibir los bytes y viaja en un recibo HMAC que la ingesta exige; la subida usa el JWT del usuario, sin `service_role` ni *upsert* (DA-20). El adaptador `rpc` de la web envía `sha256_servidor = hash_cliente` y el worker comprueba la integridad del objeto al procesar.

## Web (`apps/web`)

Normativa completa en [web.md](arquitectura/web.md); comandos y variables en `apps/web/README.md`. Reglas que todo agente aplica al tocar la web:

| tema | regla |
|---|---|
| Node | `^22.22.3` (Angular CLI 22) y pnpm 10.29.3. Si el Node por defecto es 20, anteponer la carpeta de Node 22 al PATH de la sesión o `nvm use 22.23.2`. `scripts/requerir-node.mjs` corta con un mensaje accionable; el aviso «Unsupported engine» del shim de pnpm es inofensivo |
| Comandos | `pnpm install` en la raíz; `pnpm --filter web start`, `lint`, `check`, `test`, `build`, `e2e`, `contraste`, `iconos`, `entorno`. Nunca `pnpm env`, que es un comando propio de pnpm |
| Gates | `lint`, `check` (contraste, build de producción y `tsc`), `test` y `build` en verde; `grep -RIn "service_role" apps/web/src` y `grep -RIn "http://" apps/web/src \| grep -v "localhost\|127.0.0.1"` vacíos; `pnpm verify` |
| Tokens y contraste | colores solo en `apps/web/src/styles/tokens.css`, alineados con [diseno-marca.md](arquitectura/diseno-marca.md) §3 y `packages/contracts/design/quipux-tokens.json`; utilidades Tailwind `*-qx-*`; ningún par de texto por debajo de 4,5:1 |
| Seguridad del cliente | solo clave anon/publishable; la RLS es la barrera y los guards solo ocultan; rol desde `perfiles.rol`; el original nunca se pide por Storage desde el front: solo administración, con motivo, por la API de custodia (DA-06); orígenes nuevos solo si están en la CSP de `src/index.html`; variables `PUBLIC_*` sin secretos |
| Ciudadano | nunca recibe score, señales, pesos, umbrales ni payload de custodia; placas enmascaradas fuera del backoffice; captura en vivo con la cámara; la galería existe solo en el modo demo declarado por `PUBLIC_CAPTURA_GALERIA=demo` y el reporte queda con `origen_captura = 'galeria'`, que PixelGuard penaliza sin vetar (DA-61) |
| Captura y base | la web envía `metadatos_captura.v1` a `crear_reporte()` y muestra el `numero_expediente` que devuelve: exige la base con el lote 96 aplicado (comprobarlo con `pnpm db:list` antes de apuntar la web a un proyecto) |
| Detector de vehículos | MediaPipe Tasks Vision 1.0.1 con EfficientDet-Lite0 (pesos: Apache-2.0 por confirmar, sin fuente oficial que la asigne; evidencia en el manifiesto) en el navegador. Los pesos nunca entran en Git: los baja `scripts/descargar-detector.mjs` con el SHA-256 de `apps/web/detector.manifiesto.json`; sin ellos la captura sigue con la marca por *tap*. `'wasm-unsafe-eval'` solo en las superficies `portal` y `todo`, nunca `'unsafe-eval'`; ni fotogramas ni detecciones salen del dispositivo ([instalacion.md](instalacion.md) §6.3) |
| Decisiones | por la API (`POST /v1/reportes/{id}/decisiones`) con motivo; ninguna sesión inserta en `decisiones` (DA-22); nunca UPDATE de `reportes.estado`; nunca editar un perfil de ejecución |
| Contratos | tipos desde `packages/contracts/generated`; un payload nuevo empieza por su JSON Schema y `pnpm contracts:ts` |
| Datos de prueba | solo sintéticos; credenciales e2e únicamente en `.env.web-e2e.local` (raíz, ignorado), nunca impresas ni versionadas |
| Cuota de inicios de sesión | 30 por hora por IP en Supabase: máximo 3 corridas de e2e por hora; los e2e no corren en CI |
| Agentes concurrentes | los gates que compilan (`ng build`, `ng test`, `ng serve`, Playwright) se ejecutan de uno en uno porque comparten la caché de Angular, los forks de Vitest y el puerto 4200. Un solo agente compila; los demás trabajan en documentación, lectura o greps hasta que termine |

## Secuencia ejecutable de desarrollo

| Paso | Entrega acotada | Evidencia para cerrarla |
|---|---|---|
| 1 | PixelGuard: interfaces de entrada, normalización y agregación con proveedores simulados | pytest de casos normales, vetos, señales ausentes y divergencia; salida válida frente a `resultado_antifraude.v1` |
| 2 | Worker: tomar corrida, cargar perfil fijado, ejecutar y persistir cada fase de forma atómica | Reintento sin fases cerradas parciales, dos consumidores concurrentes, latido, caída y recuperación; score y cadena coherentes |
| 3 | API + dominio + simulador: original con recibo, ingesta, acceso a evidencia, decisiones firmadas y selladas, verificación pública, espejo REST de integración; corridas y evaluaciones `simulado` | Pytest de dominio, API y simulador sin red ni base; `exportar_openapi.py --check` y `generar_py.py --check` sin deriva; acceso auditado antes de la URL firmada; firma y sello que no deshacen la decisión; `test_integracion_remota.py` (`QTPILLO_API_TEST_INTEGRACION=1`) y `test_integracion_arnes.py` (marcador `integracion`). Storage (subida, conflicto, `/object/sign`), GoTrue (*password grant*), JWKS `ES256` y calendario OpenTimestamps: verificar en Supabase |
| 4 | NeuroCNT: hechos visuales y evaluación normativa con fuentes verificadas | Fixtures con cero/múltiples candidatas, soporte exacto, abstención e inyección; seguir [neurocnt.md](arquitectura/neurocnt.md) |
| 5 | Web Angular: captura, seguimiento, infracciones, backoffice y verificación ([web.md](arquitectura/web.md)) | `pnpm --filter web lint`, `check`, `test` y `build` en verde; e2e Playwright contra `qtpillo-development` con consentimiento, envío sin red y reintento único, seguimiento sin score, acceso por rol y decisión con motivo |
| 6 | MCP y espejo REST | Mismos casos de uso, scopes por capacidad, mocks y prueba con cliente de integración |
| 7 | Piloto y entrega | Dataset con procedencia, métricas reales, revisión de seguridad, diagrama, API, video y propuesta |

Los pasos 1 y el diseño de pantallas pueden avanzar sin Supabase remoto. La integración de persistencia exige el gate de Supabase real descrito en `instalacion.md`. No declarar una aplicación disponible mientras solo exista scaffolding.

## API, dominio, adaptadores y simulador (`services/api`, `packages/dominio`, `packages/adaptadores`, `services/simulador`)

Normativa y variables en los README de cada módulo y en `.env.example`. Reglas y comandos que todo agente aplica al tocarlos:

| tema | regla |
|---|---|
| Pruebas | `python -m uv run --frozen python -m pytest --import-mode=importlib -m "not integracion" packages/dominio/tests packages/adaptadores/tests services/api/tests services/mcp/tests services/sim-externo/tests services/simulador/tests infra/supabase-remoto/tests -q` (sin red ni base: dobles de los puertos, JWKS estático, `httpx.MockTransport`, conexión psycopg falsa; `services/mcp/tests` usa `fastmcp.Client` en memoria y `httpx.ASGITransport` sobre la app HTTP; `packages/adaptadores/tests` prueba el SQL que emite `RepositorioPostgres` y sus fronteras de import sobre una conexión falsa; la suite de `infra/supabase-remoto` cubre la herramienta de credenciales con vectores SCRAM publicados y conexión simulada). Un cambio en `qtpillo_adaptadores` corre su suite y las de `services/api` y `services/mcp`, que ejercen los mismos adaptadores. Las de integración llevan el marcador `integracion`: `test_integracion_remota.py` con `QTPILLO_API_TEST_INTEGRACION=1` y la API en `QTPILLO_API_URL`; `test_integracion_arnes.py` con `QTPILLO_TEST_PG_URL` sobre el arnés |
| Contratos | un payload nuevo empieza por su JSON Schema en `packages/contracts/schemas/` y su pareja de ejemplos; después `python -m uv run --frozen python packages/contracts/scripts/generar_py.py --write` (Pydantic) y `pnpm contracts:ts`. Los modelos vienen de `qtpillo_contratos`; nunca tipos ad hoc. `generar_py.py --check` y `exportar_openapi.py --check` deben quedar sin deriva |
| OpenAPI | tras cambiar una ruta: `python -m uv run --frozen python packages/contracts/scripts/exportar_openapi.py --write` y, si es de `/v1/integracion/*`, también `--integracion --write`; `npx @redocly/cli lint packages/contracts/openapi/qtpillo-api.yaml packages/contracts/openapi/qtpillo-integracion.yaml`; ningún YAML se edita a mano |
| Integración | el espejo REST `/v1/integracion/*` y las herramientas MCP llaman a los mismos casos de uso de `casos_uso/integracion.py` y emiten solo su catálogo cerrado de `code`. Una decisión por integración exige la api key con `expedientes:decidir` y la identidad verificada de un validador humano de QTPillo: cabecera `Qtpillo-Validador: Bearer <jwt>` (y `Qtpillo-Validador-Ref` opcional, solo para la auditoría) en REST; argumento `validador_jwt` en MCP (DA-42, DA-51). Ninguna referencia externa sustituye a ese JWT. Normativa completa en [integracion.md](arquitectura/integracion.md); un escenario nuevo es un archivo de `packages/contracts/examples/escenarios/` que cumple `escenario_integracion.v1` (simulador y consola lo ejecutan igual) |
| Arranque del MCP | `python -m uv run --frozen python -m qtpillo_mcp`. `QTPILLO_MCP_TRANSPORTE=stdio` (defecto) exige `QTPILLO_MCP_API_KEY` y termina con código 3 si no autentica; `http` sirve `POST QTPILLO_MCP_PATH` (defecto `/mcp`) y `GET /salud` en `QTPILLO_MCP_HOST:QTPILLO_MCP_PORT` (defecto `127.0.0.1:8100`), solo publicado detrás de un proxy TLS 1.2+. Configuración inválida → código 2 nombrando la variable. Humo headless: `npx @modelcontextprotocol/inspector --cli <python> -m qtpillo_mcp --method tools/list` ([`services/mcp/README.md`](../services/mcp/README.md)) |
| Arranque de la API | `python -m uv run --frozen uvicorn --app-dir services/api/src qtpillo_api.composicion:crear_app_desde_entorno --factory --host 127.0.0.1 --port 8000`; `GET /v1/salud` responde `{estado, version}`. La configuración falla al arrancar si falta una variable obligatoria o si `SUPABASE_URL`/`SUPABASE_API_DB_URL` apuntan fuera de `QTPILLO_SUPABASE_REFS_PERMITIDOS` o loopback |
| Clave de firma | `services/api/src/qtpillo_api/herramientas/claves.py generar --salida <fuera del repo>`, `publica`, `registrar --nombre <kid>` con `QTPILLO_ADMIN_EMAIL`/`QTPILLO_ADMIN_PASSWORD`; luego `QTPILLO_FIRMA_PRIVADA_PATH`. Sin clave la API arranca y las decisiones quedan `firma.estado = pendiente` |
| Arranque del simulador | `python -m uv run --frozen python services/simulador/simular.py reservar (--analisis-id UUID … \| --autor-id UUID) [--max-corridas N] [--dry-run]`; `… corridas [--max-corridas N] [--escenario revisar\|aceptar\|descartar] [--derivadas] [--semilla N] [--dry-run]`; `… evaluacion generar --particion test --fecha <ISO 8601> --semilla N > corrida.json` y `… evaluacion registrar --archivo corrida.json`. Variables solo por entorno (`QTPILLO_SIMULADOR_DB_URL` como `qtpillo_simulador`; `SUPABASE_SERVICE_ROLE_KEY` solo con `--derivadas`); códigos de salida 0, 1 y 2. `reservar` retira corridas del worker de otra persona: filtros explícitos, `--max-corridas` y aviso previo |
| Fronteras del dominio | `packages/dominio` importa solo `pydantic` y `qtpillo_contratos`; nada de `fastapi`, `starlette`, `httpx`, `psycopg`, `jwt`, `cryptography`, `hashlib`, `hmac`, `base64` ni otros servicios del monorepo (`test_fronteras_dominio.py` por AST; `scripts/verificar_base.py` sobre `packages/dominio/src` y `packages/contracts/generated/py`). La lógica vive una vez en el dominio; `services/api` y `services/mcp` solo adaptan. La infraestructura que ambos necesitan vive una vez en `packages/adaptadores`, que no importa ningún servicio (`scripts/verificar_base.py`) |
| Identidades | JWT verificado con JWKS y reenviado; `qtpillo_api` con claims verificados solo en la transacción de `registrar_decision_api()`; `service_role` únicamente en `FirmadorUrlsStorage` (API) y en la subida de derivadas con `--derivadas` (simulador); `grep -RIn "service_role" services/api/src packages/dominio/src packages/adaptadores/src` no devuelve nada fuera de `adaptadores/storage.py`, `configuracion.py`, `composicion.py` y los docstrings que lo prohíben; `grep -RIn service_role services/mcp/src` no devuelve nada |
| Nombres de los archivos de prueba | Cada `test_*.py` tiene un nombre único en todo el monorepo (sufijo del paquete cuando el tema se repite: `test_fronteras_dominio.py`, `test_fronteras_mcp.py`, `test_evidencias_api.py`…). Con el modo de importación por defecto el nombre de módulo es el basename, así que dos homónimos en paquetes distintos rompen la recolección con `import file mismatch`. La raíz fija además `python_files = ["test_*.py"]`, porque el patrón por defecto incluye `*_test.py` y recogería `infra/pg-harness/prepare_test.py`, que es una utilidad de línea de órdenes. Así `pytest` desde la raíz recolecta las 2822 pruebas sin errores |
| Errores y logs | siempre `application/problem+json` (`problema.v1`) con `code` estable, sin trazas, SQL ni el valor rechazado; `429 limite_ingesta` con `Retry-After`; logs sin datos personales; `repr` de la configuración sin secretos |
| Verificar en Supabase | lo que las pruebas sin red no acreditan: conflicto de subida y `POST /storage/v1/object/sign` de Storage, *password grant* de GoTrue, JWKS del proyecto con `ES256`, `DETAIL` de PostgREST (sin él, 429 sin `Retry-After`), calendario OpenTimestamps (`OTS_CALENDARS` vacío por defecto), pooler con usuario `<rol>.<ref>`. Se confirman con el humo contra el proyecto del reto y se registran en `HANDOVER.md` |

## Cierre de cada tarea

Ejecutar `pnpm verify` (`python -m uv run --frozen python scripts/verify.py`: `verificar_base.py`, `check_contracts.py --check`, `generar_py.py --check`, `exportar_openapi.py --check` y `--integracion --check`, pytest de `packages/contracts`, pytest de `packages/dominio/tests`, `packages/adaptadores/tests`, `packages/clasificador/tests`, `services/api/tests`, `services/mcp/tests`, `services/sim-externo/tests`, `services/simulador/tests` e `infra/supabase-remoto/tests` con `--import-mode=importlib -m "not integracion"`, y las pruebas unitarias de `infra/pg-harness`) y las pruebas específicas del módulo; en `apps/web`, los gates de la sección Web. Si cambia SQL, ejecutar también `pnpm db:harness:test` y el gate de Supabase real cuando esté disponible. Registrar comandos, resultados y limitaciones en `HANDOVER.md`; actualizar documentos normativos en sitio y guardar contexto persistente si está disponible. La memoria complementa los archivos versionados.

El traspaso indica lo terminado, lo pendiente y el próximo paso concreto; evita copiar conversaciones o conservar planes alternativos obsoletos. Los commits y despliegues siguen la autorización del responsable del repositorio.

## Regla de contribución para correcciones urgentes

Toda corrección urgente futura trae una prueba que reproduce la **costura productiva**
que rompió —datos con el formato real que entrega la base, conexiones como quedan en
producción—, no solo la unidad aislada del arreglo. La costura es donde el formato nativo
(UUID de psycopg, jsonb, políticas RLS, orden de fases) cambia el comportamiento; un unit
test con un doble «limpio» no la ve.

Referencias ejecutables:

- `pnpm worker:contratos`: verificación barata del perfil vigente (capacidad real,
  coherencia de familias/políticas/pesos y formato de identificadores) sin DB ni red.
- `pnpm worker:pipeline:e2e`: recorrido local completo con la MISMA composición que
  producción y la IA congelada ([pipeline-e2e.md](pipeline-e2e.md)).

Si una corrección no puede traer esa prueba, la evidencia debe decir por qué y qué costura
queda sin cubrir. Heurística persistente: `project/heuristics/correccion-urgente`.
