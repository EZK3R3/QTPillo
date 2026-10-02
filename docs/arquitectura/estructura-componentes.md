# Mapa de los componentes

Mapa de ubicaciones, pruebas y gates de cada módulo sobre la [arquitectura acordada](arquitectura.md). Monorepo con workspaces pnpm y uv, sin subtree ni submódulos. `apps/web` (normativa en [`web.md`](web.md)), `services/api`, `services/mcp`, `packages/dominio`, `packages/adaptadores`, `services/simulador` y `packages/contracts` están implementados y se prueban con los comandos de la sección «Pruebas y gates por componente». `infra/contenedores` contiene las imágenes de producción de la web, la API, el MCP y el worker, e `infra/despliegue` describe su despliegue con Dokploy en el VPS del piloto. El asistente conversacional atraviesa la web, la API, el dominio y los adaptadores; su normativa está en [`asistente.md`](asistente.md) y su evaluación en `evaluacion/asistente`. El estado de `services/worker`, `packages/pixelguard` y `packages/clasificador` lo fija el README de cada uno.

## Ubicación del código

```text
apps/web/                  Angular 22; normativa en web.md
  src/
    index.html             CSP, lang es-CO y manifest
    styles/tokens.css      tokens de diseno-marca, incluido el alto contraste (única ubicación de hex)
    styles/fuentes.css     Lato y JetBrains Mono desde el propio origen (@fontsource)
    styles/accesibilidad.css  ajustes de accesibilidad por atributos data-* en <html>
    environments/          forma versionada + archivos generados desde .env
    app/
      app.routes.ts        rutas lazy y guards por rol
      inicio/              portada, «Tu seguridad primero» y resumen de cifras diferido
      funcionalidades/
        captura/           /reportar: consentimiento, cámara, cola offline e ingesta write-first
        seguimiento/       /mis-reportes: estados, Realtime y sondeo
        cuenta/            /ingresar, /crear-cuenta y /mi-cuenta: cuenta opcional con correo y contraseña
        credenciales/      /recuperar-contrasena, /restablecer-contrasena y /confirmar-correo en las tres superficies, y la
                           base del acceso (lógica de contraseñas y enlaces, campo de contraseña, aviso de reemplazo, puente)
        infracciones/      catálogo, pico y placa y «Así cuidamos tu reporte»
        privacidad/        /privacidad (Centro de privacidad) y /privacidad/politica
        legal/             /terminos y /derechos-de-autor
        accesibilidad/     /accesibilidad: declaración y ajustes incrustados
        como-funciona/     /como-funciona: guía de uso en lectura fácil
        transparencia/     /transparencia: cifras públicas, datos abiertos y resumen de la portada
        institucional/     /contacto y /mapa-del-sitio
        acceso/            /entrar, «sin acceso» y las pantallas del canal OAuth del MCP
        backoffice/        bandeja, expediente, decisión humana, métricas y administración
        verificacion/      /verificar: consulta pública por expediente o QR
      compartido/
        clientes/          Supabase, sesión y Realtime
        guards/            rolGuard
        tema/              claro, oscuro y sistema
        ui/                componentes qx-* reutilizables, encabezado de página, documento legal y botón de cuenta de la cabecera
        privacidad/        decisión sobre la medición, franja, registro del almacenamiento y gate
        accesibilidad/     preferencias, aplicador, panel y lectura en voz
        medicion/          medición de uso anónima y opcional (eventos_uso.v1)
        institucional/     pie ciudadano y del personal, hoja «Más», contacto de demostración y rutas públicas
        asistente/         lanzador y panel del asistente, cliente del stream, lógica pura y herramientas del dispositivo
  e2e/                     Playwright por superficie
  scripts/                 guarda de Node, entorno, contraste, íconos, cabeceras, chunks y registro de almacenamiento

services/api/              FastAPI; README con rutas, variables, identidades y gates
  src/qtpillo_api/
    configuracion.py       Configuracion.desde_entorno() con guardas de proyecto, pooler, CORS, algoritmos y del asistente
                           (gateway de Innti, modelo, límites); repr sin secretos
    composicion.py         crear_app(config, adaptadores) · crear_app_desde_entorno() (uvicorn --factory; carga el conocimiento del
                           asistente al arrancar) · crear_app_para_documentacion()
    dependencias.py        Adaptadores (puertos inyectados, motor del asistente opcional), UsuarioActual (JWT), ClienteActual
                           (api key), validador de integración (Qtpillo-Validador), ServicioPeticion, CacheRoles (rol del personal)
    documentacion.py       OpenAPI 3.1: errores application/problem+json, seguridad por operación, 200 text/event-stream del asistente
    seguridad/             api_key.py (forma qtp_<64 hex>) · cuerpo.py (tope de cuerpo) · jwt.py (reexporta qtpillo_adaptadores.jwt)
                           · limites.py (LimitadorAsistente: por identidad, global y concurrencia)
    adaptadores/           propios del transporte HTTP: postgrest.py (JWT del usuario; rol_de para el asistente) · storage.py (subida con JWT;
                           FirmadorUrlsStorage, único uso de service_role) · recibos.py (HMAC) · auditoria.py
                           reexportan qtpillo_adaptadores: postgres.py · firma.py · sellos.py · traduccion.py · reloj.py · huella.py
    rutas/                 errores.py (problema.v1) · salud · reportes (originales, ingesta, decisiones) · evidencias · verificacion
                           · integracion (/v1/integracion/*: expedientes/{numero}, reportes, expedientes/{numero}/decisiones,
                           expedientes/{numero}/integridad, estadisticas; RutaIntegracion audita toda invocación)
                           · asistente (POST /v1/asistente/respuestas en text/event-stream)
    herramientas/claves.py generar · publica · registrar (clave Ed25519 fuera del repositorio)
  src/evidencias/acceso.py lógica pura de acceso a evidencias que importan las pruebas del worker
  tests/                   TestClient con dobles de los puertos, JWKS estático, httpx.MockTransport y conexión psycopg falsa

services/sim-externo/      simulador de SSDD/Dei (paquete qtpillo_sim_externo); README con escenarios y variables
  simular_externo.py       punto de entrada: listar · escenario <nombre> · todos
  src/qtpillo_sim_externo/ cli · configuracion · escenarios · cliente_mcp (SDK oficial) · cliente_rest ·
                           sesion_validador (password grant) · receptor (127.0.0.1) · informe
  tests/                   servidor MCP real en memoria (ASGI), REST y GoTrue con httpx.MockTransport

services/simulador/        CLI; README con flujo, variables y supuestos marcados
  simular.py               punto de entrada: reservar · corridas · evaluacion generar|registrar
  src/qtpillo_simulador/
    cli.py                 argumentos, códigos de salida (0, 1, 2) y guardas
    configuracion.py       variables de entorno, guarda de host, repr sin secretos
    base.py                conexión psycopg como qtpillo_simulador; termina si current_user es otro
    reservar.py            sesión JWT de administración (GoTrue) + rpc/reservar_analisis_simulacion (PostgREST)
    perfil.py              perfil_por_id + senales_catalogo → perfil que carga PixelGuard
    mediciones.py          mediciones sintéticas deterministas por semilla y escenario
    corridas.py            ciclo tomar → medir → componer → persistir → completar con las funciones *_simulado
    persistencia.py        inserciones por fase con on conflict do nothing
    derivadas.py           redactada y miniatura sintéticas a Storage con service_role (--derivadas)
    evaluacion.py          evaluacion_corrida.v1 simulado y registrar_evaluacion_corrida
    esquemas.py            validación jsonschema de score_card.v3 y vlm_salida.v1
  tests/                   unitarias con conexión falsa y MockTransport; test_integracion_arnes.py (marcador integracion)

services/worker/
  src/qtpillo_worker/
    composicion.py         futura composición del proceso y sus dependencias
    orquestacion/
      analisis.py          cola, perfil fijado, contexto geotemporal y ciclo de corrida
      neurocnt.py          operación durable: cola, posesión, tres fases reanudables, omisiones y cierre
      redaccion.py         coordinación de NeuralMask y evidencia derivada
    exportacion_entrenamiento.py  dataset de entrenamiento: seudónimo, composición, minimización, manifiesto y corrida sobre puertos
    exportar_dataset_cli.py       tarea programada de la exportación a Cloudflare R2 (códigos 0/1/2)
    adaptadores/
      persistencia/        RPC y transacciones con rol limitado (entrenamiento.py: funciones del lote 144)
      storage/             acceso auditado y objetos derivados
      objetos/             firma SigV4 propia (sigv4.py) y cliente S3 de R2 sobre httpx (r2.py)
      inferencia/          clientes de modelos, incluida DINOv2 offline y redacción
      fuentes/             Astral, Open-Meteo y Overpass con caché/allowlist
  tests/
    test_dinov2.py · test_dinov2_provision.py · test_dinov2_runtime_aislado.py
    test_dinov2_smoke.py · test_embeddings_durables.py

services/mcp/             paquete qtpillo_mcp (FastMCP 3.2.4); `python -m qtpillo_mcp`
  src/qtpillo_mcp/
    __main__.py           arranque stdio o HTTP (uvicorn) según QTPILLO_MCP_TRANSPORTE
    configuracion.py      ConfiguracionMcp.desde_entorno() con las guardas de qtpillo_adaptadores
    composicion.py        crear_servidor · crear_app_http (CORS cerrado, 401 api_key_invalida, /salud) · crear_adaptadores
    autenticacion.py      VerificadorApiKey (TokenVerifier) sobre autenticar_cliente_integracion(); cliente fijo en stdio
    errores.py            ToolError con el code del catálogo cerrado del dominio
    herramientas/         seis tools fachada de qtpillo_dominio + recurso qtpillo://integracion/guia
    middleware/           auditoria.py (una fila por llamada, DA-52) · limites.py · scopes.py
  tests/                  pytest sin red: Client en memoria, httpx ASGI, dobles de dobles_dominio

packages/pixelguard/
  src/qtpillo_pixelguard/
    contratos.py          tipos alineados con los schemas canónicos
    perfil.py             interpretación del perfil recibido en memoria
    senales/              medición de señales de contexto y near-duplicates
    embeddings.py         validación y fase pura de huellas, sin I/O
    normalizacion.py      normalización configurada
    score.py              pesos, renormalización y vetos
    agregacion.py         resultado multiimagen
    pipeline.py           composición del cálculo puro
  tests/

packages/clasificador/
  src/qtpillo_clasificador/
    contratos.py          tipos alineados con neurocnt_*.v1
    percepcion.py         hechos visuales desde derivadas redactadas
    consultas.py          preparación de solicitudes normativas
    evaluacion.py         candidatas con soportes explícitos
    validacion.py         coherencia semántica de hechos y soportes
    puertos.py            interfaces de proveedores inyectados
  tests/

packages/dominio/          librería qtpillo_dominio; README con casos de uso, puertos y códigos de error
  src/qtpillo_dominio/
    errores.py            ErrorDominio(code, tipo, detalle) y TipoError
    identidad.py          Usuario (repr sin JWT ni claims) y ClienteIntegracion
    modelos.py            reexporta los contratos de qtpillo_contratos; DatosRecibo, AccesoEvidencia, EventoCustodia, DecisionBase,
                          DecisionIntegracionBase, FiltrosListado, Cursor, ResultadoCalendario, RegistroAuditoria
    puertos.py            Protocol: RepositorioUsuario, RepositorioServicio, Auditor, AlmacenOriginales, FirmadorUrls, FirmadorEventos,
                          CalendarioSellos, Reloj, Huella, EmisorRecibos, VerificadorRecibos, MotorConversacional (con sus
                          mensajes, herramientas y fragmentos neutros)
    asistente/
      conocimiento.json   mapa de rutas y fichas curadas con fuentes del repositorio (asistente_conocimiento.v1)
      conocimiento.py     carga validada y recuperación léxica determinista (BM25 por campos ponderados)
      privacidad.py       ocultación de correos, celulares, documentos y placas
      herramientas.py     catálogo de las cuatro herramientas del dispositivo y validación estricta de argumentos
      instrucciones.py    mensaje de sistema estable y de contexto; PROMPT_VERSION
      enlaces.py          rutas permitidas y limpieza del texto en streaming (enlaces, URLs, emojis, admiración)
      conversacion.py     preparar_turno · responder_asistente · modo guía
    casos_uso/
      comun.py            auditar_sin_fallar
      ingesta.py          recibir_original · ingerir_reporte
      evidencias.py       url_evidencia
      decisiones.py       registrar_decision
      verificacion.py     verificar_expediente
      integracion.py      autenticar_cliente · verificar_integridad_integracion · consultar_expediente · listar_reportes
                          · estadisticas · decidir_integracion · enmascarar_placa · CATALOGO (codes del espejo REST y del MCP)
  tests/                  dobles de todos los puertos (dobles_dominio.py), reloj fijo; test_fronteras_dominio.py por AST

packages/adaptadores/      librería qtpillo_adaptadores compartida por services/api y services/mcp (DA-49); README con fronteras
  src/qtpillo_adaptadores/
    postgres.py           RepositorioPostgres: psycopg 3 como qtpillo_api; claims del validador en la transacción de
                          registrar_decision_api y registrar_decision_mcp; consultas de integración
    traduccion.py         SQLSTATE + prefijo en lista blanca → ErrorDominio
    jwt.py                VerificadorJwt (JWKS del proyecto, ES256, aud, iss, exp) · JwksEstatico · extraer_bearer
    firma.py · sellos.py  FirmadorEd25519 · CalendarioOts
    reloj.py · huella.py  RelojSistema (UTC) · HuellaSha256
    innti.py              MotorInnti: motor del asistente sobre el gateway OpenAI-compatible de Innti (stream, herramientas,
                          reintento antes del primer byte, tiempos y tope de bytes); ConfiguracionInnti con repr sin clave
    configuracion.py      ErrorConfiguracion y guardas (refs permitidos, URL de Supabase, DSN, CORS, calendarios, algoritmos,
                          HOSTS_APROBADOS_INNTI y la URL del gateway)
  tests/                  conexión psycopg falsa; httpx.MockTransport para el gateway; fronteras de import por AST

packages/contracts/
  schemas/                67 JSON Schema (draft 2020-12), incluidos contexto_reporte.v1, los cinco de salida de integración, escenario_integracion.v1,
                          integracion_demo.v1, los seis de métricas y medición (metricas_operacion, metricas_evaluacion_continua,
                          metricas_impacto, metricas_uso, estadisticas_publicas, eventos_uso), los tres del mapa territorial
                          (territorios_geojson, mapa_territorial, detalle_territorial) y los tres del asistente (asistente_consulta,
                          asistente_evento, asistente_conocimiento)
  openapi/                qtpillo-api.yaml exportado por scripts/exportar_openapi.py y qtpillo-integracion.yaml (--integracion:
                          /v1/integracion/* y /v1/salud, contrato de SSDD y Dei y fuente del mock Prism), ambos comparados en
                          pnpm verify; README
  examples/               parejas .valido/.invalido validadas por test_contracts.py
  generated/
    database.types.ts     tipos de la base generados desde Supabase real
    ts/                   tipos TypeScript de los esquemas publicados en PUBLICADOS de generar_ts.mjs (pnpm contracts:ts)
    py/qtpillo_contratos  paquete uv de modelos Pydantic (scripts/generar_py.py): base.py (ContratoValidado), _esquemas.py, un módulo por contrato
  scripts/                generar_py.py (--write | --check) · exportar_openapi.py (--write | --check) · generar_ts.mjs

supabase/
  migrations/             115 archivos de migración actuales (114 numerados, lotes 01–104, y 1 legacy; incluye forwards CA7 y posteriores; historia protegida)
  tests/                  87 archivos pgTAP actuales (incluye CA7 recaptura shadow, corpus CNT, canal de decisiones MCP, modo demo de integración,
                          métricas y medición de uso y aviso legal 2026-09-v2)
  seed.sql                demostración local existente
  config.toml             stack local de la CLI; Auth: confirmación obligatoria, contraseña mínima de 8, límites de correo,
                          asuntos y plantillas (los mismos que aplica infra/supabase-remoto/configurar_auth.py en el proyecto)
  templates/              ocho plantillas de los correos de Auth en español: seis tipos (confirmación, recuperación, cambio de
                          correo, enlace mágico, invitación, reautenticación) y los avisos de cambio de contraseña y de correo

evaluacion/
  asistente/              casos del asistente por categoría, motor guionado, herramientas de prueba y evaluador (guionado en
                          pnpm verify; en vivo con QTPILLO_ASISTENTE_EVAL_LIVE=1); informe en docs/evaluacion/asistente.md
  deteccion-pwa/          anotaciones de ejemplo de la detección en la PWA

scripts/
  entorno.sh              único cargador de los .env.*.local por perfil (deploy, remoto, api, mcp, simulador, worker, e2e, auth,
                          cloudflare);
                          nunca imprime valores
  verify.py               gate compartido (pnpm verify)
  verificar_base.py       TOML, enlaces de la documentación, marcas de tiempo de migraciones y fronteras de paquetes
                          (dominio, contratos generados y adaptadores)

infra/
  pg-harness/             arnés existente
  supabase-remoto/        operaciones sobre el proyecto del reto: provisionar_credencial.py (credenciales de los roles de servicio)
                          y configurar_auth.py (Auth del proyecto: SMTP propio, límites, redirecciones, asuntos, plantillas y
                          avisos, idempotente, con --dry-run, respaldo sin secretos y --verificar-dns)
  contenedores/           Dockerfile de web, API, MCP y worker
  despliegue/             despliegue con Dokploy (dominios, configuración, modelos, tarea programada del dataset, operación)
  cloudflare-r2/          bucket R2 del dataset de entrenamiento: configurar_r2.py (bucket privado, ciclo de vida, sin r2.dev ni
                          CORS; idempotente, --dry-run, respaldo sin secretos, --comprobar-s3) y su README con la vía MCP
```

Los directorios Python incluyen `__init__.py`. Puntos de entrada: `services/api` arranca con `uvicorn --app-dir services/api/src qtpillo_api.composicion:crear_app_desde_entorno --factory`; `services/simulador` con `services/simulador/simular.py`, que añade `src` al `sys.path`. `services/mcp` es un paquete instalado del workspace y arranca con `python -m uv run --frozen python -m qtpillo_mcp` (stdio o HTTP según `QTPILLO_MCP_TRANSPORTE`); el arranque de `services/worker` lo documenta su README.

## Fronteras que debe respetar cada implementación

| Componente | Consume | Produce | Límite |
|---|---|---|---|
| Web (`apps/web`) | Tipos generados de `packages/contracts`, tablas y RPC autorizados por RLS con la sesión del usuario, `services/api` con el adaptador `api` (originales con recibo, ingesta, URL de evidencia, decisiones firmadas) | Captura, seguimiento, backoffice y verificación; reportes write-first y decisiones humanas; páginas institucionales y documentos legales, cifras públicas y, solo con permiso, la medición de uso anónima | Solo clave anon; sin `service_role`, conexiones SQL ni `http://`; el ciudadano nunca recibe score; ninguna cookie ni tercero por defecto, y la medición viaja sin el JWT de la sesión ([web.md](web.md), [decisiones.md](decisiones.md) DA-63 a DA-65) |
| API (`services/api`) | JWT verificado con el JWKS del proyecto, api key `qtp_`, JWT del validador en `Qtpillo-Validador` para decidir por integración, contratos generados, puertos del dominio, `qtpillo_adaptadores`; para el asistente, el gateway de Innti por `MotorInnti` | Doce operaciones `/v1` (cinco bajo `/v1/integracion/*` y `POST /v1/asistente/respuestas` en `text/event-stream`), `qtpillo-api.yaml` y `qtpillo-integracion.yaml` exportados, errores `problema.v1` | Sin lógica de negocio propia; `service_role` solo en `FirmadorUrlsStorage`; nunca abre originales; sin INSERT directo en `decisiones`; sin `UPDATE reportes`; nunca conecta a la base con el token del usuario; no guarda conversaciones ni registra su contenido ([decisiones.md](decisiones.md) DA-25, DA-34, DA-36, DA-42, DA-51, DA-72) |
| MCP (`services/mcp`) | api key `qtp_` (Bearer en HTTP, `QTPILLO_MCP_API_KEY` en stdio), `validador_jwt` para decidir, contratos, casos de uso del dominio y `qtpillo_adaptadores` | Seis tools con `outputSchema` literal de `packages/contracts`, errores como code del catálogo, una fila de `auditoria_log` por llamada | No duplicar casos de uso ni SQL; nunca importar `services/api` ni mencionar `service_role` (`verificar_base.py`); nunca registrar la api key ni el JWT (DA-44, DA-49, DA-51, DA-52) |
| Dominio (`packages/dominio`) | `qtpillo_contratos` y puertos (`Protocol`) | Once casos de uso, el catálogo cerrado de integración, el asistente (`preparar_turno`, `responder_asistente` y el conocimiento curado) y `ErrorDominio` | Solo `pydantic`, `qtpillo_contratos` y la biblioteca estándar; sin transporte, SQL ni criptografía (`tests/test_fronteras_dominio.py` y `scripts/verificar_base.py`) |
| Adaptadores (`packages/adaptadores`) | Puertos del dominio, contratos, PostgreSQL como `qtpillo_api`, JWKS del proyecto, clave Ed25519, calendarios OTS, gateway de Innti | Implementaciones de los puertos compartidas por API y MCP; `MotorInnti` para la API y la evaluación del asistente | Sin imports de `qtpillo_api`, `qtpillo_mcp`, `qtpillo_worker` ni `qtpillo_simulador` (`verificar_base.py` y sus pruebas por AST); sin `service_role`; claims del validador solo en la transacción de la función de decisión (DA-49); la clave de Innti solo hacia `HOSTS_APROBADOS_INNTI` (DA-72) |
| Evaluación del asistente (`evaluacion/asistente`) | Casos por categoría, `MotorInnti` en vivo o un motor guionado, herramientas de prueba | Informe con exactitud, enlaces válidos, fugas, inyección, latencias y tokens ([asistente.md](asistente.md) §10) | Datos sintéticos; la clave solo por el entorno, nunca en la salida; en vivo solo con `QTPILLO_ASISTENTE_EVAL_LIVE=1` |
| Contratos generados (`packages/contracts/generated/py`) | JSON Schema de `schemas/` | Modelos Pydantic que validan el dato crudo contra su esquema | Generado, no se edita; sin imports de servicios (`verificar_base.py`) |
| PixelGuard | Imágenes, contexto y perfil fijado | `resultado_antifraude.v1` | Sin red ni persistencia; score no decide el expediente |
| Clasificador | Derivadas, catálogo, hechos, fragmentos y puertos | Contratos NeuroCNT | Sin originales, SQL ni clientes de proveedor concretos |
| Worker | Trabajos, perfiles y salidas de paquetes; para la exportación, casos y retiros del lote 144 y las redactadas | Fases y resultados persistidos; en R2, casos seudonimizados, redactadas del nivel completo y manifiestos | No escribir decisiones humanas ni recalcular el perfil vigente; la exportación sin boto3, sin el token de cuenta, sin originales ni identificadores reales y sin transacciones abiertas durante la red ([decisiones.md](decisiones.md) DA-91, DA-92) |
| Simulador externo (`services/sim-externo`) | api key de un cliente de integración, URL del MCP y de la API, JWT del validador por *password grant* y los escenarios de `packages/contracts/examples/escenarios/` | Una línea JSON por paso (estado, código, latencia, auditoría esperada), informe Markdown y receptor local; códigos 0/1/2 | Cliente externo real: SDK cliente oficial de MCP y `httpx`; solo importa `qtpillo_contratos`; sin base, `service_role` ni webhooks; claves y JWT nunca en salida, informe ni receptor ([decisiones.md](decisiones.md) DA-43) |
| Simulador (`services/simulador`) | Corridas reservadas, `perfil_por_id`, `senales_catalogo`, identificadores de evidencias y PixelGuard puro | Resultados `simulado` por las funciones `*_simulado` y los mismos triggers del pipeline; evaluaciones simuladas | Rol `qtpillo_simulador` (el proceso termina si `current_user` es otro); nunca corridas reales, credenciales del worker, originales, `service_role` en SQL ni imports del worker ([decisiones.md](decisiones.md) DA-27, DA-28, DA-35) |

La recaptura v7 es una señal `shadow`: el detector conserva `modelo_clave` solo
en su salida interna y la frontera del pipeline inyecta el UUID `modelo_id` de la
declaración del perfil antes del score. Un original válido pero no evaluable no
fabrica valor ni confianza; conserva la causa en `detalle` y puede cerrar porque
la señal no es participante. El caso de rollback de un payload prohibido debe
dejar cero señales/scores para esa fase y no llamar al cierre.

Los puertos del dominio los implementan dos capas. `packages/adaptadores` (`qtpillo_adaptadores`) contiene la infraestructura que la API y el MCP necesitan por igual: PostgreSQL como `qtpillo_api`, traducción de errores, verificación del JWT, firma, sellos, reloj, huella y guardas de configuración. Cada servicio conserva solo los adaptadores de su transporte: en `services/api`, PostgREST, Storage, recibos HMAC y la auditoría con contexto HTTP; en `services/mcp`, el verificador de api key, el middleware y las tools de FastMCP. Ningún servicio importa a otro ([decisiones.md](decisiones.md) DA-49).

NeuralMask queda ubicado como capacidad de redacción coordinada por el worker, con proveedor en `adaptadores/inferencia`. Si se implementa una transformación propia, deberá ser testeable sin Storage ni PostgreSQL. Extraer un paquete reutilizable requiere una necesidad concreta; el nombre de la capacidad no crea por sí solo otro microservicio.

## Pruebas y gates por componente

| Componente | Pruebas | Comando | Gate que lo cubre |
|---|---|---|---|
| `packages/dominio` | 478 unitarias con dobles de todos los puertos y reloj fijo, incluidas las del asistente y la del conocimiento curado (`test_conocimiento_rutas_dominio.py`); `test_fronteras_dominio.py` por AST | `python -m uv run --frozen python -m pytest --import-mode=importlib -m "not integracion" packages/dominio/tests -q` | `pnpm verify`; fronteras también en `scripts/verificar_base.py` |
| `packages/adaptadores` | 76 unitarias sobre una conexión psycopg falsa (SQL emitido, claims en la transacción de decisión, `resultado_para_base`), `MotorInnti` con `httpx.MockTransport` y fronteras de import por AST | `python -m uv run --frozen python -m pytest --import-mode=importlib -m "not integracion" packages/adaptadores/tests -q` | `pnpm verify`; fronteras también en `scripts/verificar_base.py` |
| `services/api` | 336 unitarias (`TestClient`, JWKS estático, `MockTransport`, conexión falsa; `test_integracion_api.py` para el espejo REST; `test_asistente_api.py` y `test_limites_asistente_api.py` para el asistente) + 5 de integración en `test_integracion_remota.py` (marcador `integracion`) | unitarias: `python -m uv run --frozen python -m pytest --import-mode=importlib -m "not integracion" services/api/tests -q`; integración: `QTPILLO_API_TEST_INTEGRACION=1` con la API en `QTPILLO_API_URL` y credenciales e2e | `pnpm verify`; `exportar_openapi.py --check` y `--integracion --check`; `npx @redocly/cli lint packages/contracts/openapi/qtpillo-api.yaml packages/contracts/openapi/qtpillo-integracion.yaml` |
| `services/sim-externo` | 107 sin red: diez escenarios × MCP y REST con la fila de auditoría de cada llamada, catálogo de errores, idempotencia, ráfaga, semilla, CLI (0/1/2), informe y receptor sin secretos, configuración, clientes y fronteras por AST | `python -m uv run --frozen python -m pytest --import-mode=importlib -m "not integracion" services/sim-externo/tests -q` | `pnpm verify`; fronteras y `service_role` en `scripts/verificar_base.py` |
| `services/simulador` | 102 unitarias (conexión falsa, `MockTransport`, perfil del seed) + 3 de integración en `test_integracion_arnes.py` (marcador `integracion`) | unitarias: `python -m uv run --frozen python -m pytest --import-mode=importlib -m "not integracion" services/simulador/tests -q`; integración: `QTPILLO_TEST_PG_URL` contra el arnés (`README` del simulador) | `pnpm verify` |
| `packages/contracts/generated/py` | `test_modelos_py.py` (validación por esquema, sin valores en los errores); `test_generar_py.py` (regeneración sin deriva, fuera de `pnpm verify`) | `python -m uv run --frozen python packages/contracts/scripts/generar_py.py --check`; `python -m uv run pytest packages/contracts -q` | `pnpm verify` (`generar_py.py --check`, `test_modelos_py.py`) |
| `packages/contracts/openapi` | `services/api/tests/test_openapi.py` (3.1.0, doce operaciones, seguridad por operación incluida la opcional del asistente, subconjunto de integración, iguales a los dos YAML) | `python -m uv run --frozen python packages/contracts/scripts/exportar_openapi.py --check` y `--integracion --check` | `pnpm verify` |
| `services/mcp` | 436 unitarias: seis tools con `fastmcp.Client` en memoria (argumentos y `outputSchema` del contrato, scopes, validador humano, minimización, límites de entrada), una fila de auditoría por desenlace, límite por cliente, configuración, api key, `/salud`, CORS y 401 con `httpx` ASGI; cobertura 98 % | `python -m uv run --frozen python -m pytest --import-mode=importlib -m "not integracion" services/mcp/tests -q` | `pnpm verify`; fronteras y `service_role` en `scripts/verificar_base.py` |
| `infra/supabase-remoto` | sin red (`httpx.MockTransport` y un DoH simulado): `test_configurar_auth.py` (estado deseado desde `config.toml`, guardas con código 2 sin red, `--dry-run` sin PATCH, orden PATCH 1 → GET → PATCH 2 → GET, unión de `uri_allow_list`, idempotencia, ningún secreto en la salida ni en el respaldo, DNS del remitente con cadenas de CNAME) y `test_plantillas_auth.py` (asunto y archivo por tipo, HTML `lang="es"` sin recursos externos ni `{{ .ConfirmationURL }}`, enlace a página propia con `token_hash` en el fragmento, variables por tipo, contraste de los colores); `scripts/test_entorno.py` prueba el cargador y sus perfiles | `python -m uv run --frozen python -m pytest --import-mode=importlib infra/supabase-remoto/tests scripts/test_entorno.py -q` | `pnpm verify` |
| Exportación del dataset (`services/worker`) | sin red ni base: `test_sigv4_r2.py` (vectores oficiales de AWS), `test_cliente_r2.py` (R2 sobre `MockTransport` que recalcula la firma; reintentos, errores sin secretos), `test_exportacion_entrenamiento.py` (niveles, acceso registrado antes de descargar, retiros total y de fotos, idempotencia, minimización, sal, fallos) y `test_exportar_dataset_cli.py` (apagada por defecto, guardas 0/1/2, `--dry-run`, `--comprobar`) | `python -m uv run --frozen python -m pytest --import-mode=prepend -m "not integracion" services/worker/tests/test_sigv4_r2.py services/worker/tests/test_cliente_r2.py services/worker/tests/test_exportacion_entrenamiento.py services/worker/tests/test_exportar_dataset_cli.py -q` | `pnpm verify` |
| `infra/cloudflare-r2` | sin red (`httpx.MockTransport` que se comporta como R2): `test_configurar_r2.py` (estado deseado igual al del MCP, `--dry-run` sin cambios contra él, creación, corrección del ciclo de vida, r2.dev y CORS, deriva no corregible, guardas con código 2 sin red, respaldo fuera del repositorio, token nunca en la salida, `--comprobar-s3`) | `python -m uv run --frozen python -m pytest --import-mode=importlib infra/cloudflare-r2/tests scripts/test_entorno.py -q` | `pnpm verify` |
| `evaluacion/asistente` | evaluación guionada del asistente con un motor determinista y herramientas de prueba (`test_evaluacion_asistente.py`); la corrida en vivo contra el gateway queda fuera de `pnpm verify` | `python -m uv run --frozen python -m pytest --import-mode=importlib evaluacion/asistente -q`; en vivo, `QTPILLO_ASISTENTE_EVAL_LIVE=1` con `INNTI_DEV_API_KEY` en el entorno (README de la carpeta) | `pnpm verify` (guionada) |
| los cinco juntos | 1 428 unitarias | `python -m uv run --frozen python -m pytest --import-mode=importlib -m "not integracion" packages/dominio/tests packages/adaptadores/tests services/api/tests services/mcp/tests services/simulador/tests -q` | `pnpm verify` (`scripts/verify.py`) |

## Dependencias y ejecución

- `services/api`, `services/simulador` y `services/worker` mantienen `tool.uv.package = false`: `uv sync` resuelve sus dependencias y el código se importa desde `src` (`--app-dir services/api/src`; `simular.py` añade `src` al `sys.path`). `services/mcp`, `packages/dominio`, `packages/adaptadores`, `packages/pixelguard`, `packages/clasificador` y `packages/contracts/generated/py` son paquetes Hatchling instaladas en el entorno del workspace. Las versiones quedan fijadas en `uv.lock` (`uv lock --check`).
- Dependencias de runtime: la API declara `fastapi`, `uvicorn`, `python-multipart`, `httpx`, `pyjwt[crypto]`, `cryptography`, `psycopg[binary]`, `pyyaml`, `qtpillo-contratos`, `qtpillo-dominio` y `qtpillo-adaptadores`; los adaptadores `httpx`, `pyjwt[crypto]`, `cryptography`, `psycopg[binary]`, `qtpillo-contratos` y `qtpillo-dominio`; el dominio solo `pydantic` y `qtpillo-contratos`; el simulador `qtpillo-pixelguard`, `qtpillo-contratos`, `psycopg[binary]`, `httpx` y `jsonschema`; el MCP `fastmcp` (3.2.x), `uvicorn`, `httpx`, `psycopg[binary]`, `pyjwt[crypto]`, `cryptography`, `qtpillo-contratos`, `qtpillo-dominio` y `qtpillo-adaptadores`.
- `apps/web` es una aplicación Angular 22 con rutas lazy y pipeline propio (`lint`, `check`, `test`, `build`, `e2e`); declara sus dependencias en su `package.json` y en `pnpm-lock.yaml`; su normativa está en [web.md](web.md).
- Artefactos generados, nunca escritos a mano: `packages/contracts/generated/database.types.ts` desde Supabase real; `generated/ts/` con `pnpm contracts:ts`; `generated/py/` con `scripts/generar_py.py --write`; `openapi/qtpillo-api.yaml` con `scripts/exportar_openapi.py --write` y `openapi/qtpillo-integracion.yaml` con `--integracion --write`. Los `--check` corren en `pnpm verify`.

## Cómo tomar una carpeta para desarrollar

1. Leer el README del componente y sus contratos; partir de `development` actualizado.
2. Delimitar el caso de uso y los archivos de la tarea. Abrir una rama corta y usar otro worktree si hay agentes simultáneos.
3. Definir tipos/puertos con datos canónicos antes de implementar consumidores. En los módulos reservados, los nombres de esta guía no fijan firmas Python.
4. Añadir pruebas con escenarios reales de aceptación. Los README de `tests/` de los módulos reservados indican el objetivo; no son tests aprobados ni deben sustituirse por tests vacíos.
5. Ejecutar `pnpm verify` y las pruebas del comportamiento añadido. Actualizar la documentación del módulo con estado y comando de ejecución comprobados.

Los módulos reservados se implementan con sus pruebas y su README juntos; el mapa no obliga a completarlos para demostrar el recorrido extremo a extremo.
