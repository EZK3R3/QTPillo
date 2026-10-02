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
| `/backoffice/mapa` | `mapa/mapa-vistas.component.ts` con `mapa/territorial/mapa-territorial.component.ts` (`mapa/mapa.routes.ts`, con `proveedoresGraficas()`) | ídem; [README](mapa/README.md) |
| `/backoffice/integracion` y sus hijas `auditoria`, `clientes`, `playground`, `escenarios` | `integracion/integracion-shell.component.ts` + un componente por sección (`integracion/integracion.routes.ts`) | como la bandeja; `clientes`, `playground` y `escenarios` además `rolGuard(['administrador'])`; [README](integracion/README.md) |
| `/backoffice/verificar`, `/backoffice/verificar/:expediente` | `verificar-shell.component.ts` (`qx-verificar-shell`, `pantalla-backoffice-verificar`: subnavegación + `router-outlet`) con `BuscarComponent` y `ExpedientePublicoComponent` de [verificación](../verificacion/README.md); la ruta provee `CONTEXTO_VERIFICACION_BACKOFFICE` (`base` `/backoffice/verificar`, salida «Ir a la bandeja», documento incrustado) | como la bandeja; `verificar_expediente()` sin datos personales, igual que la pública. Buscar, el lector QR y «Verificar otro» se quedan en el backoffice; el QR y «Copiar enlace» dan el enlace público. Al imprimir, la hoja del cascarón oculta la cabecera, el pie, la barra móvil, los avisos y la subnavegación |
| `/backoffice/admin/{catalogos,roles,perfiles,configuraciones,clientes,claves,simulacion,auditoria}` | `admin/admin-shell.component.ts` + un componente por sección (`admin/admin.routes.ts`); `/backoffice/admin` redirige a `catalogos` | además `rolGuard(['administrador'])`; el validador ve «sin acceso» en `/backoffice/admin/**` y no tiene el enlace; [README](admin/README.md) |
| `/backoffice/:id` | `expediente.component.ts` (+ `decision.component.ts`) | como la bandeja |

## Pantallas

- **Bandeja** (`bandeja.service.ts`): conteos por estado como filtros (`en_revision` por defecto),
  leyenda «Qué significa cada estado» (`leyenda-estados.component.ts`, `<details>` en el orden de `ESTADOS_BANDEJA`, con significado y qué hacer
  de `compartido/estados/estados-guia.ts`), número de expediente en mono con botón copiar (`qx-copiar-texto`
  compacto, que no abre la fila), búsqueda por número completo, sus últimos dígitos («123» → QTP-2026-000123) o
  el año (`aplicarFiltroExpediente` de `compartido/ui/numero-expediente.ts`), orden por antigüedad, paginación de 25 con `range()`, banda de score con
  etiqueta y número, `revision_sugerida` y evidencias. Filas navegables con `FocusKeyManager`
  (↑/↓, j/k, Inicio/Fin, Enter). Se actualiza con `crearSondeo` cada `environment.pollingMs` (±20 % de azar)
  conservando la selección: con la pestaña oculta no consulta, al volver refresca, y sin cambios (`huellaBandeja`) la
  espera se duplica hasta `FACTOR_MAXIMO_SONDEO_BANDEJA` (4) veces la base; «Actualizar» y `r` la devuelven a la base.
  `BandejaService` guarda filtro, búsqueda, página y selección y los reinicia al salir o cambiar de cuenta
  (`reiniciar()`, `CicloSesionService`); `conteos()` llama una vez a `conteos_bandeja()` con el tipo generado (`conteosDesdeFilas`) y, en una base local que aún no tiene la función (`PGRST202`), cae a los nueve `count: 'exact'`;
  el score se une desde `antifraude.scores` en el cliente. El resumen «El piloto en cifras» ya no vive aquí: el
  acceso a Métricas queda en la navegación del backoffice.
- **Expediente** (`expediente.service.ts`; mesa de decisión en [`expediente/`](expediente/README.md), DA-88): vista
  Simplificada (por defecto) o Detallada, guardada en `localStorage` (`qtpillo.backoffice.vista-expediente`); cabecera
  en una línea (número con copiar, estado del personal, verificación pública como ícono, origen de la captura, ciudad,
  tipo declarado y «recibido» como datos con ícono —el rótulo en el nombre accesible y el globo—, chip de desfase solo
  si es anómalo y el control de la vista); en el primer pliegue la evidencia junto al panel de afirmaciones
  (infracción, vehículo y placa, evaluación con su medidor, hechos, custodia y pico y placa) con las alertas como chips;
  debajo, siete apartados plegables con su resumen (guía del estado, infracción y contexto, vehículo y captura —con
  la comparación registral y los metadatos—, evaluación, análisis y custodia, decisiones, retroalimentación; atajos `1`–`7`, `e` para todos, `v` para la vista) y
  la decisión fija abajo en una fila. La Detallada abre todos los apartados y suma «el caso en diez segundos»; al
  imprimir se abren todos. La guía completa sigue en su diálogo (`g`). `ExpedienteService.cargar` lee en paralelo, con el JWT
  del validador, el reporte (`metadatos_captura`, tap), las evidencias (EXIF saneado, dimensiones, C2PA), la cadena
  (`payload`, `firma`, `clave_firma_id`), las corridas y etapas de `analisis`, `contexto_reporte`, NeuroCNT (ejecución,
  hechos visuales con sus regiones y `clasificacion_hechos`), `claves_firma`, el catálogo oficial de los códigos
  propuestos o confirmados (con `valores_comparendo` y `parametros_anuales`) y, si hay C.14 o dígito del motor, las
  reglas de pico y placa; cada lectura accesoria degrada a «no disponible». Las coordenadas solo se usan para la
  distancia entre el GPS del EXIF y la ubicación: no salen del servicio.
  - `qx-evidence-viewer` (una barra con pestañas y herramientas sobre la imagen; capas, hallazgos —en móvil plegados
    bajo «Capas y hallazgos», `btn-capas-hallazgos`— y el aviso del original debajo; altura del visor por `--qx-visor-alto`): pestaña «redactada» por defecto; «original» deshabilitada para el validador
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
    `EXP-ACCESO`. El original nunca se pide por Storage. Capas conmutables sobre la redactada: punto marcado por el
    ciudadano (`tap_x`, `tap_y`), caja del vehículo del dispositivo (`metadatos_captura.objetivo`), regiones de los
    hechos visuales NeuroCNT y detecciones del análisis (`evidencias.detecciones`, `vehiculos_reporte.bbox`; bbox
    `[x, y, ancho, alto]` normalizada, `detecciones.v1`).
  - Vehículo objetivo con lupa (la redactada ampliada alrededor de la caja del análisis, del dispositivo o del tap),
    tipo por fuente con coincidencias y discrepancias, posición y casco de NeuroCNT y placa en claro.
  - Ficha de la infracción por código: descripción oficial, artículo, categoría, inmovilización, multa del año
    («Pendiente de verificación» si no está cotejada), fuente normativa y «¿Por qué se propone?» (propuestas y hechos);
    la clasificación humana va en su ficha «Confirmada». Pico y placa explicado (frase, semana y barra de 24 h).
  - Metadatos de la captura con la procedencia de cada dato, huellas SHA-256 teléfono/servidor, contexto del hecho
    (real o simulado) y trazabilidad del análisis (corrida, etapas, NeuroCNT).
  - `qx-score-card` desde `antifraude.scores.score_card` (`score_card.v3`, validado con
    `esScoreCardV3`); pie `Σ contribución = score bruto` con la tolerancia 0,05 del trigger.
  - Propuestas (VLM, motor de reglas, NeuroCNT con soportes normativos si la RLS los deja leer):
    «La IA propone: … Confirma o corrige», guardrails visibles y «Regla sin cotejar» persistente.
  - `qx-chain-timeline` desde `custodia_eventos` con la integridad de `verificar_cadena()` (la base) y la firma
    Ed25519 de `decision_registrada` verificada EN EL NAVEGADOR con la clave pública de `claves_firma`
    (`compartido/custodia/verificador-firma.ts`, cargado con `import()`; «Firma verificada ✓ · kid · huella»,
    «Firma inválida ✗» como alarma, «N de M firmas verificadas en este navegador»); cada evento con su ícono de actor
    y un detalle con la guía del evento, el payload traducido y las alarmas comprobables; sellos explicados
    (`pendiente` no es alarma) y la actividad de `auditoria_log` aparte, sin hash. Las decisiones registradas muestran
    la firma verificada de su evento. La banda de integridad es la ÚNICA afirmación de integridad: no hay tarjeta
    «Historial sin alteraciones»; firma y sello se muestran solo cuando hay algo que reportar (con decisiones / con
    sello) y en lenguaje simple. Tras una decisión por la API
    muestra `decision_registrada.v1` como `evento-custodia-inmediato` (firma y sello) hasta que la recarga
    trae el evento desde la base, que es la fuente.
  - Vehículos con `qx-plate-tag` en claro (V/A). La lectura de placa dice el estado real: placa + confianza estimada
    si es utilizable; «La placa todavía no se ha leído» sin intento terminado; «No se pudo leer la placa» si el intento
    terminó sin resultado; «No pudimos consultar la lectura de placa en este momento» si falló la consulta. El estado
    «ilegible» no sale del flujo automático. El autor se
    muestra como «ciudadano»; su id no sale del servicio.
- **Decisión** (`decision.logica.ts`, `decision.service.ts`, [`decision/`](decision/README.md)): barra compacta de
  una fila con los avisos como chips cortos («Regla sin cotejar» con su explicación en el globo, reporte propio, estado
  sin decisiones) y cuatro acciones con el mismo peso; en móvil (< 768 px) la barra mide menos de 80 px y «Decidir»
  (`btn-decidir-movil`) abre la hoja inferior `qx-hoja-decision` (`hoja-decision`, `btn-hoja-<aprobar|rechazar|devolver|duplicado>`,
  `btn-cerrar-hoja-decision`; diálogo de la CDK anclado abajo, foco atrapado) cuya elección prepara el formulario en la
  barra; el formulario trae «Cancelar» (`btn-cancelar-decision`) y, al aprobar con la regla sin cotejar,
  `nota-regla-sin-cotejar`; aprobar exige código, literal (si el código tiene literales) y la casilla «Confirmo el
  código y el literal»; rechazar/devolver exigen categoría; duplicado exige el expediente original; motivo de
  10 a 2000 caracteres; `score_id = reportes.score_vigente_id`. Las cuatro acciones son `qx-boton bloque` (mismo
  componente con tooltip accesible) y siguen visibles aunque estén bloqueadas: si el estado no admite una acción
  o el reporte es propio, el envoltorio explica en hover, foco y toque el motivo real —nombra el estado del
  personal y, en «Error de análisis» ajeno, indica «Puedes «Devolver».»; en reporte propio, «No puedes decidir
  sobre un reporte que tú mismo creaste.»— concatenando ambos motivos si concurren, sin habilitar el control.
  Mientras el sistema registra la decisión (`enviando`) las acciones se deshabilitan sin motivo de negocio.
  Resumen en `qx-dialogo-confirmacion` y registro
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
- **Mapa de reportes** (`mapa/`, [README](mapa/README.md)): reportes agregados por municipio, comuna o barrio del Valle
  de Aburrá (`territorios_geojson()`, `mapa_territorial_reportes()`, `detalle_territorial_reportes()`) con el nombre de
  cada territorio sobre el mapa, y una «Lectura estratégica» del alcance (`resumen_territorial_reportes()`: focos,
  concentración, infracciones, horas, gestión, vehículos y calidad); GeoJSON como objeto, tabla accesible, sin teselas
  ni coordenadas individuales.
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
(`estado-chip.component.ts`): punto de 8 px con el color `-fill` del tono y la **etiqueta del personal**
(guia-estados.md §2.1: «Devuelto a análisis», «Descartado por el análisis», «Purgado por retención»…) en
`--qx-text`, con el significado del estado en `title` y `aria-description` (`data-estado` en el host). El portal
sigue con la etiqueta ciudadana (`qx-state-badge`).
Es una decisión de densidad: el estado se repite en cada fila, el texto siempre lo nombra (el color no es
la única señal) y su contraste no depende de los pares `-fg`/`-bg` del tono.

## Acceso

`rolGuard` relee `perfiles.rol` cuando hay una cuenta real con rol todavía nulo (la lectura justo
después de entrar compite con el `SIGNED_IN` de Supabase Auth), y `entrarConContrasena` reintenta esa
lectura antes de dar el rol por ausente.

## Atajos

`?` abre la ayuda en todas las pantallas (`ayuda-atajos.component.ts`). Bandeja: ↑/↓ o j/k, Enter,
`/`, `r`. Expediente: `a`, `r`, `d`, `u` preparan la acción; `b` vuelve a la bandeja. `g` abre la guía de estados y eventos
(bandeja y expediente). Visor: `+`/`−`,
`0`, flechas, `[`/`]`, `o`.

## Móvil

Por debajo de 768 px (la misma franja en que aparece la navegación inferior del layout) ninguna pantalla del backoffice
desplaza la página a lo ancho: cada tabla ancha vive en su `.envoltura` con `overflow-x: auto` y `position: relative`
(sin ella, el texto `qx-visually-hidden` de las cabeceras se escapa del contenedor y ensancha la página), y las tablas de
administración conservan su ancho de tableta (`min-width: 46rem`, `seccion-admin.component.ts`; los campos de catálogos,
12rem). Fuera de las tablas, enlaces, botones, campos y resúmenes miden 44 px (dentro de una tabla, 32 px siguen siendo
aceptables). La subnavegación y los filtros por estado de la bandeja son filas que se desplazan solas; en el expediente el
índice deja de ser fijo y la barra de decisión queda fija abajo, más compacta y sin las pistas de teclado (la interfaz
del backoffice no tiene barra de navegación inferior: su navegación es la subnavegación).

## `data-testid`

`bandeja`, `filtro-<estado>`, `estado-chip` (`data-tono`, `data-estado`), `leyenda-estados`, `leyenda-<estado>`,
`input-buscar-expediente`, `bandeja-numero-expediente`, `btn-copiar-expediente`, `fila-bandeja-<n>`, `bandeja-vacia`,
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
`firma-verificada`, `firma-invalida`, `firma-verificando`, `firma-no-verificable`, `evento-alarma`, `evento-detalle`,
`cadena-firma-alarma`, `sello-<estado>`, `capas-visor`, `toggle-capa-<capa>`, `btn-guia-completa-bandeja`, los de las
secciones del expediente en [`expediente/README.md`](expediente/README.md),
`decision-motivo-retirado`, `decision`,
`btn-aprobar`, `btn-rechazar`, `btn-devolver`, `btn-duplicado` (con sus derivados de `qx-boton`
`btn-<accion>-envoltorio` y `btn-<accion>-motivo`), `select-codigo`,
`select-literal`, `chk-confirmo-codigo`, `select-categoria`, `input-duplicado`, `input-motivo`,
`btn-registrar-decision`, `decision-resultado`, `decision-firma`, `decision-sello`, `aviso-sin-firma`,
`dialogo-confirmacion`, `dialogo-confirmar`,
`dialogo-cancelar`, `dialogo-alternativa`, `pantalla-metricas`, `estado-vacio-metricas`, `pantalla-mapa-vistas`,
`pantalla-admin`, `tab-catalogos`, `tab-roles`, `tab-perfiles`, `tab-configuraciones`,
`tab-clientes`, `tab-claves`, `tab-simulacion`, `tab-auditoria`, `seccion-admin-<seccion>`.
