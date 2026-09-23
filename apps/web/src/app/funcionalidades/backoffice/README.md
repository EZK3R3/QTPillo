# Backoffice de validación (`/backoffice`)

Superficie del personal (validador y administrador). La IA propone y una persona decide: los
estados `aprobado`, `rechazado`, `devuelto` y `duplicado` solo se alcanzan con un INSERT en
`decisiones`; el front nunca hace UPDATE de `reportes.estado`. La RLS es la barrera real; los
guards solo ocultan.

## Rutas

Orden de `BACKOFFICE_ROUTES`: `''`, `metricas`, `mapa`, `integracion`, `verificar`, `admin` (con guard), `admin` («sin acceso») y `:id`. Toda palabra fija va antes de `:id`, que si no la tomaría por un expediente.

| ruta | componente | acceso |
|---|---|---|
| `/backoffice` | `bandeja.component.ts` | `rolGuard(['validador','administrador'])` en `app.routes.ts`; sin sesión o anónima → `/entrar?volver=…`; con otro rol → «sin acceso» en la misma URL |
| `/backoffice/metricas` | `metricas/metricas.component.ts` (`metricas/metricas.routes.ts`, con `proveedoresGraficas()`) | ídem; [README](metricas/README.md) |
| `/backoffice/mapa` | `mapa/mapa-calor.component.ts` (`mapa/mapa.routes.ts`, con `proveedoresGraficas()`) | ídem; [README](mapa/README.md) |
| `/backoffice/integracion` y sus hijas `auditoria`, `clientes`, `playground`, `escenarios` | `integracion/integracion-shell.component.ts` + un componente por sección (`integracion/integracion.routes.ts`) | como la bandeja; `clientes`, `playground` y `escenarios` además `rolGuard(['administrador'])`; [README](integracion/README.md) |
| `/backoffice/verificar`, `/backoffice/verificar/:expediente` | `verificar-shell.component.ts` (`qx-verificar-shell`, `pantalla-backoffice-verificar`: subnavegación + `router-outlet`) con `BuscarComponent` y `ExpedientePublicoComponent` de [verificación](../verificacion/README.md); la ruta provee `CONTEXTO_VERIFICACION_BACKOFFICE` (`base` `/backoffice/verificar`, salida «Ir a la bandeja», documento incrustado) | como la bandeja; `verificar_expediente()` sin datos personales, igual que la pública. Buscar, el lector QR y «Verificar otro» se quedan en el backoffice; el QR y «Copiar enlace» dan el enlace público. Al imprimir, la hoja del cascarón oculta la cabecera, el pie, la barra móvil, los avisos y la subnavegación |
| `/backoffice/admin/{catalogos,roles,perfiles,configuraciones,clientes,claves,simulacion,auditoria}` | `admin/admin-shell.component.ts` + un componente por sección (`admin/admin.routes.ts`); `/backoffice/admin` redirige a `catalogos` | además `rolGuard(['administrador'])`; el validador ve «sin acceso» en `/backoffice/admin/**` y no tiene el enlace; [README](admin/README.md) |
| `/backoffice/:id` | `expediente.component.ts` (+ `decision.component.ts`) | como la bandeja |

## Pantallas

- **Bandeja** (`bandeja.service.ts`): conteos por estado como filtros (`en_revision` por defecto),
  búsqueda por expediente, orden por antigüedad, paginación de 25 con `range()`, banda de score con
  etiqueta y número, `revision_sugerida` y evidencias. Filas navegables con `FocusKeyManager`
  (↑/↓, j/k, Inicio/Fin, Enter). Se actualiza cada `environment.pollingMs` conservando la selección;
  el score se une desde `antifraude.scores` en el cliente.
- **Expediente** (`expediente.service.ts`), layout de dos columnas con la decisión fija abajo:
  - `qx-evidence-viewer`: pestaña «redactada» por defecto; «original» deshabilitada para el validador
    («Ver el original requiere la API de custodia y es solo administración con motivo») y habilitada solo
    para administración con `PUBLIC_API_URL`: al activarla, `motivo-original.component.ts`
    (`dialogo-motivo-original`, tres motivos del contrato y confirmación) y `EvidenciaOriginalService.abrirOriginal`
    (`GET /v1/evidencias/{id}/url?motivo=` → `url_evidencia.v1`, exige `original === true` y la misma
    `evidencia_id`; `fetch(url)` → `blob:` revocado en `min(ttl_segundos, expira_en − ahora)`, al cambiar de
    pestaña o de evidencia y al salir; nunca se guarda). 403 → `API-ACCESO`, 404 → `API-SIN-EVIDENCIA`,
    422 → `API-MOTIVO`, vencimiento → `API-VENCIDO`. «Mapa forense» con opacidad solo si existe y **se descarga la
    primera vez que se abre su pestaña** (N-04: accesos al cargar = número de redactadas; abrir el mapa +1;
    reabrirlo +0), con estado `mapa-cargando`. Cada derivada se descarga de `evidencias-derivadas` con el JWT como
    `blob:` después de `registrar_acceso_evidencia()`; si el registro falla no se pide y el visor muestra
    `EXP-ACCESO`. El original nunca se pide por Storage. Overlays desde `evidencias.detecciones` y
    `vehiculos_reporte.bbox` (bbox `[x, y, ancho, alto]` normalizada, `detecciones.v1`).
  - `qx-score-card` desde `antifraude.scores.score_card` (`score_card.v3`, validado con
    `esScoreCardV3`); pie `Σ contribución = score bruto` con la tolerancia 0,05 del trigger.
  - Propuestas (VLM, motor de reglas, NeuroCNT con soportes normativos si la RLS los deja leer):
    «La IA propone: … Confirma o corrige», guardrails visibles y «Regla sin cotejar» persistente.
  - `qx-chain-timeline` desde `custodia_eventos` con la integridad de `verificar_cadena()`, sellos y firma leída
    de la base (`custodia_eventos.firma`: cada evento dice «firmado» o «sin firma»; el resumen dice «Sin firma»
    cuando ninguno lo está) y la actividad de `auditoria_log` aparte, sin hash. Tras una decisión por la API
    muestra `decision_registrada.v1` como `evento-custodia-inmediato` (firma y sello) hasta que la recarga
    trae el evento desde la base, que es la fuente.
  - Vehículos con `qx-plate-tag` en claro (V/A) y «— ilegible —» cuando corresponde. El autor se
    muestra como «ciudadano»; su id no sale del servicio.
- **Decisión** (`decision.logica.ts`, `decision.service.ts`, [`decision/`](decision/README.md)): cuatro acciones
  con el mismo peso; aprobar exige código, literal (si el código tiene literales) y la casilla «Confirmo el
  código y el literal»; rechazar/devolver exigen categoría; duplicado exige el expediente original; motivo de
  10 a 2000 caracteres; `score_id = reportes.score_vigente_id`. Resumen en `qx-dialogo-confirmacion` y registro
  por `PUERTO_DECISION` (DA-22): `api` (predeterminado cuando hay `PUBLIC_API_URL`) envía `decision_solicitud.v1`
  a `POST /v1/reportes/{id}/decisiones` y muestra `firma.estado` y `sello.estado` (`decision-firma`,
  `decision-sello`); `insert` (entornos sin API) hace el INSERT con el JWT y la pantalla muestra `aviso-sin-firma`.
  Errores traducidos con código `DEC-*`; con el INSERT directo de `decisiones` revocado a las sesiones (migración 50,
  `decisiones_solo_api`) el 42501 por privilegio es `DEC-SOLO-API` («Este entorno registra decisiones solo por la API
  de custodia. Pide a administración activar el adaptador api.»), distinto de `DEC-ROL` (42501 de RLS).
- **Métricas** (`metricas/`, [README](metricas/README.md)): última corrida de evaluación por origen explícito
  (`real` por defecto, `simulado` etiquetado en cada tarjeta y gráfica y nunca mezclado), cada % con su `n`,
  metas de `metas_reto`, evolución por corrida, vistas en vivo solo con `real` y, para el administrador, registro
  y retiro de corridas por RPC. Sin filas, estado vacío honesto; nunca ceros.
- **Mapa de calor** (`mapa/`, [README](mapa/README.md)): celdas agregadas de `mapa_calor_reportes()` sobre el
  límite de la ciudad como GeoJSON objeto, con `k_minimo` visible, aviso de supresión, tabla accesible y serie
  de `serie_reportes()` por día o semana; sin teselas ni coordenadas individuales.
  Métricas y mapa usan `qx-grafica` y `qx-tabla-datos` de `compartido/graficas` (ECharts modular en SVG, solo en
  sus chunks).
- **Consola de integración** (`integracion/`, [README](integracion/README.md)): llama a las seis herramientas de
  integración por el servidor MCP o por el espejo REST con la api key que la persona escribe (solo en memoria de la
  pestaña) y enseña, por cada llamada, petición → respuesta → fila de `auditoria_log` → evento de custodia. Cinco
  secciones: salud, auditoría de integración (E6), clientes, playground y los escenarios del contrato de un clic
  (modo demo, DA-53). Las dos escrituras posibles, `aprobar` y `rechazar`, pasan por `EscrituraAdminService` y
  viajan con el JWT de la sesión.
- **Administración** (`admin/`, [README](admin/README.md)): shell con nueve secciones en rutas hijas (catálogos,
  roles, perfiles de ejecución, configuraciones —incluido `integracion_demo`—, clientes de integración, claves de
  firma, simulación y auditoría).
  Toda escritura de `configuraciones`, perfiles, clientes y claves es una RPC auditada (DA-17); catálogos y roles
  siguen siendo un UPDATE del campo editado. La lógica común (`ErrorAdmin`, `traducirErrorAdmin`, borradores de
  perfil) vive en `admin.logica.ts` y los servicios en `servicios/`.

## Estado del reporte

La bandeja y la cabecera del expediente pintan el estado con `qx-estado-chip`
(`estado-chip.component.ts`): punto de 8 px con el color `-fill` del tono y etiqueta en `--qx-text`.
Es una decisión de densidad: el estado se repite en cada fila, el texto siempre lo nombra (el color no es
la única señal) y su contraste no depende de los pares `-fg`/`-bg` del tono.

## Acceso

`rolGuard` relee `perfiles.rol` cuando hay una cuenta real con rol todavía nulo (la lectura justo
después de entrar compite con el `SIGNED_IN` de Supabase Auth), y `entrarConContrasena` reintenta esa
lectura antes de dar el rol por ausente.

## Atajos

`?` abre la ayuda en todas las pantallas (`ayuda-atajos.component.ts`). Bandeja: ↑/↓ o j/k, Enter,
`/`, `r`. Expediente: `a`, `r`, `d`, `u` preparan la acción; `b` vuelve a la bandeja. Visor: `+`/`−`,
`0`, flechas, `[`/`]`, `o`.

## `data-testid`

`bandeja`, `filtro-<estado>`, `input-buscar-expediente`, `fila-bandeja-<n>`, `bandeja-vacia`,
`btn-actualizar`, `btn-pagina-anterior`, `btn-pagina-siguiente`, `navegacion-backoffice`,
`nav-bandeja`, `nav-metricas`, `nav-mapa`, `nav-integracion`, `nav-verificar`, `nav-admin`, `pantalla-backoffice-verificar`, `rol-actual`, `btn-atajos`, `btn-salir`, `aviso-salida`, `dialogo-atajos`,
`expediente`, `expediente-cabecera`, `evidence-viewer`, `tab-redactada`, `tab-original`,
`tab-mapa`, `aviso-original`, `visor-evidencia`, `imagen-redactada`, `imagen-mapa`, `mapa-cargando`, `mapa-error`,
`btn-reintentar-mapa`, `imagen-original`, `original-cargando`, `original-sin-abrir`, `btn-pedir-original`,
`original-error`, `btn-reintentar-original`, `aviso-original-abierto`, `dialogo-motivo-original`,
`select-motivo-original`, `chk-confirmo-original`, `btn-confirmar-motivo-original`, `btn-cancelar-motivo-original`,
`score-card`, `score-total`, `score-banda`,
`score-pie`, `score-vetos`, `score-omitidas`, `aviso-aritmetica`, `propuestas`,
`aviso-regla-sin-cotejar`, `chain-timeline`, `cadena-integra`, `cadena-rota`, `cadena-firma`, `evento-custodia`,
`evento-firmado`, `evento-sin-firma`, `evento-custodia-inmediato`, `inmediato-firma`, `inmediato-sello`, `decision-previa`,
`decision-motivo-retirado`, `decision`,
`btn-aprobar`, `btn-rechazar`, `btn-devolver`, `btn-duplicado`, `select-codigo`,
`select-literal`, `chk-confirmo-codigo`, `select-categoria`, `input-duplicado`, `input-motivo`,
`btn-registrar-decision`, `decision-resultado`, `decision-firma`, `decision-sello`, `aviso-sin-firma`,
`dialogo-confirmacion`, `dialogo-confirmar`,
`dialogo-cancelar`, `dialogo-alternativa`, `pantalla-metricas`, `estado-vacio-metricas`, `pantalla-mapa`,
`estado-vacio-mapa`, `pantalla-admin`, `tab-catalogos`, `tab-roles`, `tab-perfiles`, `tab-configuraciones`,
`tab-clientes`, `tab-claves`, `tab-simulacion`, `tab-auditoria`, `seccion-admin-<seccion>`.
