# Decisiones de arquitectura de QTPillo

Registro de las decisiones que cruzan módulos: qué se eligió, qué se descartó y por qué. Complementa las tablas de decisiones de cada documento normativo: [modelo de datos](modelo-datos.md) §16, [aplicación web](web.md) y [arquitectura de módulos](arquitectura.md). El orden de construcción y los agentes dueños están en [arquitectura.md](arquitectura.md) §10; el estado del trabajo, en [HANDOVER.md](../HANDOVER.md).

**Estados.**

- **vigente**: implementada y verificada. El documento del módulo describe el detalle.
- **aprobada**: decidida. Toda implementación del módulo la sigue. Contradecirla exige registrar aquí una decisión nueva antes de escribir código.

Cuando una decisión aprobada se implementa y se verifica, su detalle pasa al documento del módulo y su estado cambia a vigente.

**Criterio.** Entre opciones que caben en el plazo, se elige la que ofrece más garantías verificables en la base, menos superficie de datos personales, una sola vía de escritura por cada hecho y crecimiento sin migraciones de esquema, aunque exija refactorizar código o añadir migraciones.

---

## 1. Operación de la base

| id | tema | elegida | descartada | por qué | módulo | estado |
|---|---|---|---|---|---|---|
| DA-01 | Aplicación de migraciones al remoto | `supabase db push --include-all` con el CLI vinculado, por una sola persona: `--dry-run`, respaldo previo, arnés en el orden en que el remoto aplicará los lotes, y pgTAP remoto y advisors al terminar | Pipeline de despliegue desde CI; SQL Editor o `execute_sql`; servidor MCP de Supabase | Hay un solo proyecto de desarrollo y lotes cuya marca de tiempo es anterior a otros ya aplicados, de modo que el orden efectivo difiere del local y exige revisión humana. El job `supabase-real` de CI prueba en local y no despliega. Un pipeline con aprobación manual se justifica cuando exista un proyecto de staging ([arquitectura.md](arquitectura.md) §11) | `supabase` | aprobada |
| DA-02 | Exposición entre lotes | Toda corrección de seguridad viaja en el mismo push que el lote que abre la exposición | Empujar el lote y corregir en un push posterior | Entre ambos push el remoto quedaría con funciones `SECURITY DEFINER` ejecutables por `authenticated` | `supabase` | aprobada |

## 2. Seguridad del autor y de las evidencias

| id | tema | elegida | descartada | por qué | módulo | estado |
|---|---|---|---|---|---|---|
| DA-03 | Lo que ve el autor de un reporte | Función `mis_reportes()` `SECURITY DEFINER` con `search_path = ''` y lista blanca de columnas; `v_mis_reportes` se apoya en ella; el autor no lee directamente `analisis`, `clasificaciones` ni `decisiones` | Políticas por fila sobre esas tablas; vista `SECURITY DEFINER` | La RLS filtra filas, no columnas por rol de aplicación, y un grant de columna afecta a todo `authenticated`, validadores incluidos. El linter de Supabase marca las vistas definer. Una función con salida explícita se audita y se prueba con pgTAP | `supabase`, `apps/web` | aprobada |
| DA-04 | Mapa forense | Excluido para el autor en las tres barreras: fila de `evidencias`, política de Storage y `registrar_acceso_evidencia()` | Confiar en que la web no lo pide | Localiza la manipulación con más detalle que el score: es un oráculo de calibración y la barrera tiene que estar en la base | `supabase` | aprobada |
| DA-05 | Lectura de derivadas en Storage | Política del autor por pertenencia, que une el objeto con `evidencias` y su reporte | Política por prefijo de carpeta `auth.uid()`; cambiar la ruta donde escribe el worker | La regla expresa la relación real y no depende de convenciones de ruta; el worker no cambia | `supabase` | aprobada |
| DA-06 | Accesos de integración | `registrar_acceso_evidencia()` admite a `qtpillo_api` con actor `integracion` solo para derivadas. Un original solo lo abre una persona administradora identificada, con motivo | Integraciones con acceso a originales; ninguna rama de integración | Los clientes externos necesitan redactadas y miniaturas; un original con datos personales exige un responsable humano y un motivo en la cadena | `supabase`, `services/api` | aprobada |
| DA-07 | Gobierno del dataset | Escritura solo por funciones, con trigger de transición de estados, índice único de la versión activa y sin políticas que carezcan de grant | Escritura directa de `dataset_versiones` por PostgREST | Activar una versión sin validar, o dos a la vez, rompería la reproducibilidad de las métricas | `supabase` | aprobada |
| DA-08 | Abuso de la ingesta | Dos capas: CAPTCHA en Auth y límite en la base por autor y por huella de dispositivo dentro de una ventana. Límite y ventana viven en `configuraciones`, con esquema en `packages/contracts`, y el rechazo usa el código `limite_ingesta` | Solo CAPTCHA; solo la cuota de Supabase | La cuota por IP castiga a ciudadanos detrás de CGNAT móvil. El CAPTCHA protege la creación de la sesión, no el volumen de reportes por sesión | `supabase`, `apps/web` | aprobada |

## 3. Métricas del reto

| id | tema | elegida | descartada | por qué | módulo | estado |
|---|---|---|---|---|---|---|
| DA-09 | Modelo de métricas | `evaluaciones_corridas` con procedencia completa: perfil, versión de prompt, versión y hash del dataset, partición, semilla, herramienta, commit, `origen_dato` y payload con SHA-256 único. `evaluacion_resultados` genérica con familia, métrica, dimensión, valor y n. Contrato `evaluacion_corrida.v1` validado por CHECK. Append-only con retiro motivado | Una tabla o columna por métrica | Una métrica o dimensión nueva no exige migración. Cada cifra cita con qué se calculó. La base recalcula la coherencia: precisión, recall y F1 desde verdaderos y falsos positivos y negativos, y p50 ≤ p95 | `supabase`, `packages/contracts` | aprobada |
| DA-10 | Ingreso de métricas | Una sola RPC idempotente, `registrar_evaluacion_corrida(jsonb)`. La llaman `qtpillo_worker`, `qtpillo_simulador` (solo corridas simuladas) y el administrador desde el backoffice, con el archivo validado en el navegador y en la base. Sin `service_role` | INSERT directo; scripts con `service_role` | `service_role` queda reservado a Storage y retención. Una sola vía de escritura deja una auditoría uniforme | `supabase`, `apps/web`, `services/simulador` | aprobada |
| DA-11 | Metas del reto | Configuración versionada `metas_reto` con métrica, objetivo y sentido de mejora; el tablero la compara con la última corrida | Metas escritas en el código de la web | Las metas siguen la rúbrica sin desplegar y conservan su versión | `supabase`, `apps/web` | aprobada |
| DA-12 | Datos reales y simulados | Las métricas oficiales solo cuentan `real`. Las lecturas reciben el origen de forma explícita y la web muestra `simulado` con etiqueta visible, nunca mezclado con `real` en un mismo agregado | Ocultar lo simulado; mezclar ambos | Sin datos reales el tablero tiene que poder probarse. Mezclarlos inflaría un resultado que se entrega | `supabase`, `apps/web` | aprobada |

## 4. Mapa de calor y series

| id | tema | elegida | descartada | por qué | módulo | estado |
|---|---|---|---|---|---|---|
| DA-13 | Agregación geográfica | Celdas hexagonales calculadas en la base con `ST_HexagonGrid` sobre el límite de la ciudad en metros. Tamaños de 250, 500, 1.000 y 2.000 m y rango máximo de 366 días. Salida GeoJSON sin puntos ni identificadores. El mínimo de reportes por celda viene de `configuraciones` y la base impone un piso de 5 | Enviar puntos y agruparlos en el cliente; índice H3 | Ninguna coordenada individual sale de la base. PostGIS está verificado en el proyecto y la extensión H3 no | `supabase` | aprobada |
| DA-14 | Audiencia del mapa | Solo validador y administrador | Mapa público | Publicarlo abiertamente exige su propio análisis de privacidad ([arquitectura.md](arquitectura.md) §11) | `supabase`, `apps/web` | aprobada |
| DA-15 | Visualización | ECharts modular con `ngx-echarts` en un chunk lazy; el polígono de la ciudad se entrega como objeto GeoJSON; sin teselas externas | Leaflet o MapLibre con teselas; Chart.js; ECharts completo | Las teselas abren la CSP a terceros y revelan al proveedor qué zonas se consultan. ECharts no evalúa código cuando recibe objetos, así que la CSP no necesita `unsafe-eval` | `apps/web` | aprobada |

## 5. Identidad y administración

| id | tema | elegida | descartada | por qué | módulo | estado |
|---|---|---|---|---|---|---|
| DA-16 | Acceso de desarrolladores | Usan el rol `administrador`. Toda RPC de administración valida con un único helper | Valor nuevo en el enum de roles | Hoy las capacidades coinciden. Separar un rol técnico cambiaría una función, no cada política | `supabase` | aprobada |
| DA-17 | Operaciones de administración | RPC auditadas: clientes de integración (api key mostrada una sola vez y guardada con hash, rotación y activación), borrador y publicación atómica de perfiles, publicación de configuraciones y claves de firma | Escrituras directas de tablas desde la web | Cada cambio queda en `auditoria_log` y valida sus invariantes en una transacción | `supabase`, `apps/web` | aprobada |
| DA-18 | Cuenta ciudadana | Opcional. La sesión anónima se vincula a un correo y conserva sus reportes. Se entra con enlace mágico o con código de 6 dígitos, en flujo implícito y con mensajes que no revelan si la cuenta existe. La plantilla de correo lleva el enlace y el código, en `supabase/config.toml` y en el proyecto | Solo enlace mágico; contraseña; flujo PKCE | La PWA instalada abre el enlace en el navegador, fuera de su almacenamiento, y el código resuelve ese caso. PKCE impide abrir el enlace en un dispositivo distinto del que lo pidió | `apps/web`, `supabase` | aprobada |
| DA-19 | CAPTCHA | Cloudflare Turnstile, desactivado mientras no haya clave. Variables neutrales `PUBLIC_CAPTCHA_PROVEEDOR` y `PUBLIC_CAPTCHA_SITE_KEY`; la CSP añade el origen del proveedor solo cuando hay clave | hCaptcha; variables con el nombre del proveedor | Menos fricción para el ciudadano. Cambiar de proveedor no cambia ni la configuración ni el código de sesión | `apps/web`, `supabase` | aprobada |

## 6. API de custodia

| id | tema | elegida | descartada | por qué | módulo | estado |
|---|---|---|---|---|---|---|
| DA-20 | Huella del original | La API recibe el original, calcula el SHA-256, lo sube con el JWT del usuario y emite un recibo HMAC válido 7 días que la ingesta exige. La subida es idempotente: el mismo hash devuelve un recibo nuevo y un hash distinto devuelve conflicto | Copiar la huella que declara el cliente | La custodia queda verificada desde la recepción y no depende del dispositivo. La idempotencia permite que la cola offline reintente con recibos vencidos | `services/api`, `packages/dominio` | aprobada |
| DA-21 | Adaptadores de ingesta | `api` sube por la API y guarda los recibos en la cola offline; `rpc` queda para entornos sin API | Un solo adaptador | El desarrollo local y las pruebas siguen funcionando sin la API | `apps/web` | aprobada |
| DA-22 | Decisiones humanas | La API es el único camino de escritura: registra, firma con Ed25519 y solicita el sello en una sola operación. Verificada la integración, se revoca el INSERT directo de `decisiones` a las sesiones. Mientras tanto el adaptador `insert` es el predeterminado y la web marca la decisión como «sin firma» | Dos caminos permanentes | Una decisión sin firma no sirve como prueba. Un solo camino garantiza que toda decisión quede firmada | `services/api`, `apps/web`, `supabase` | aprobada |
| DA-23 | Sellos de tiempo | Función `solicitar_sello_expediente` ejecutable solo por `qtpillo_api`, empujada junto con las correcciones de la base. Cliente HTTP mínimo hacia calendarios OpenTimestamps, apagado por defecto | Biblioteca OpenTimestamps con licencia LGPL; que la API no solicite sellos | Sin la función solo el worker puede insertar sellos. El cliente mínimo evita la dependencia y el apagado por defecto evita llamadas externas en pruebas | `supabase`, `services/api` | aprobada |
| DA-24 | Driver PostgreSQL | psycopg 3 en API y dominio, igual que el worker; su LGPL se acepta porque se usa sin modificar | asyncpg | Un solo driver en el monorepo: mismo pool, mismos tipos y mismos errores | `services/api`, `packages/dominio` | aprobada |
| DA-25 | Identidad y errores de la API | JWT de Supabase verificado con JWKS y reenviado a la base. Integraciones con api key `qtp_` guardada con hash y scopes. Errores `application/problem+json` con `code` estable. CORS solo para orígenes configurados | Validar el JWT con un secreto compartido; errores en texto libre | Rotar las claves de firma de Auth no exige desplegar la API. Los consumidores ramifican por código, no por mensaje | `services/api` | aprobada |
| DA-26 | Contratos de la API | Siete esquemas en `packages/contracts`: problema, recibo del original, reporte creado, URL de evidencia, solicitud de decisión, decisión registrada y verificación de expediente. OpenAPI exportado y comprobado contra el commiteado. La web importa los tipos generados y no define interfaces propias | Tipos escritos a mano en cada consumidor | Contrato antes que código: un cambio rompe a la vez la compilación de todos los consumidores | `packages/contracts`, `services/api`, `apps/web` | aprobada |

## 7. Conector de workers

| id | tema | elegida | descartada | por qué | módulo | estado |
|---|---|---|---|---|---|---|
| DA-27 | Conector de pruebas | Simulador en `services/simulador` sobre PixelGuard puro, que no importa ni modifica el worker y escribe resultados `simulado` por las mismas funciones y triggers | Modo de una corrida dentro del worker; filas sembradas a mano | El worker lo desarrolla otra persona. Los resultados simulados ejercen los mismos triggers que los reales | `services/simulador` | aprobada |
| DA-28 | Aislamiento del simulador | Rol `qtpillo_simulador` sin `BYPASSRLS`, con los privilegios mínimos del pipeline y una función de toma limitada a trabajos simulados. Nunca toma corridas reales ni usa la credencial del worker | Conectar como `qtpillo_worker`; rotar su contraseña | Ambos procesos comparten proyecto. El simulador no debe consumir trabajo real ni romper el entorno del worker, y la auditoría distingue quién escribió | `supabase`, `services/simulador` | aprobada |

## 8. Aplicación web

| id | tema | elegida | descartada | por qué | módulo | estado |
|---|---|---|---|---|---|---|
| DA-29 | Validación de JSON Schema en el navegador | `@cfworker/json-schema` (MIT, sin `eval`) | ajv | ajv compila los validadores con `new Function` y obligaría a permitir `unsafe-eval` | `apps/web` | aprobada |
| DA-30 | CSP con la API local | `src/index.html` de producción nunca contiene `http://`; un índice de desarrollo generado habilita la API en loopback | Añadir el origen local a la meta de producción | La guarda de entorno y el gate de producción siguen siendo ciertos en cualquier rama | `apps/web` | aprobada |
| DA-31 | Cobertura | Umbrales por capa verificados por script, que solo pueden subir: líneas globales ≥ 75 %; cola, captura y administración ≥ 80 %; lógica pura nueva ≥ 95 % | Un umbral global único | La lógica de decisión y de cola es la que más cuesta cuando falla | `apps/web` | aprobada |
| DA-32 | Catálogo sin conexión | `dataGroups` de ngsw con estrategia de frescura solo para catálogos públicos, nunca para RPC, Auth, Storage ni vistas. La purga de la cola al arrancar no crea sesión | Cachear toda la REST; no cachear | El ciudadano consulta infracciones sin red y no se cachea nada personal | `apps/web` | aprobada |

## 9. Contratos

| id | tema | elegida | descartada | por qué | módulo | estado |
|---|---|---|---|---|---|---|
| DA-33 | Cajas de detección | `detecciones.v1` fija `bbox = [x, y, ancho, alto]` normalizado en [0, 1], la convención del worker. El CHECK se regenera con el generador en una migración correctiva. Los ejemplos usan los sufijos `.valido` e `.invalido` | Dejar la convención solo en la documentación | No hay detecciones reales persistidas, así que fijarla no exige migrar datos | `packages/contracts`, `supabase` | aprobada |
