# Administración (`/backoffice/admin/**`)

Solo administrador: `rolGuard(['administrador'])` en `backoffice.routes.ts`; con otro rol la ruta hermana pinta
«sin acceso» en la misma URL y el validador no tiene el enlace `nav-admin`. La RLS es la barrera real: los guards
solo ocultan. Toda escritura pasa por una confirmación (`qx-dialogo-confirmacion`) y por una RPC auditada de la
base o, en `roles`, por un UPDATE del campo editado; los errores se traducen a códigos `ADM-*`.

## Archivos

| archivo | qué es |
|---|---|
| `admin.routes.ts` | `ADMIN_ROUTES`: `''` → `AdminShellComponent` con hijas `catalogos`, `roles`, `perfiles`, `configuraciones`, `clientes`, `claves`, `simulacion`, `auditoria`; `''` redirige a `catalogos`. `SECCIONES_ADMIN` alimenta la navegación |
| `admin-shell.component.ts` | `qx-admin-shell`, `pantalla-admin`: navegación del backoffice, título, enlaces `tab-<seccion>` con `aria-current="page"` y `<router-outlet>` anidado |
| `seccion-admin.component.ts` | `qx-seccion-admin` (`ruta`, `titulo`, `frase`, `descripcion`, `cargando`, `vacio`): `seccion-admin-<ruta>` con `<h2>`, hueco `[cabecera]` (avisos y formularios, siempre visibles), esqueleto mientras carga, `qx-estado-vacio` «Sin datos» sin filas y el contenido proyectado con datos. Sin encapsulación: define una vez, bajo `.qx-seccion-admin`, los estilos de tablas densas, conmutadores y formularios de las ocho secciones |
| `escritura-admin.service.ts` | `EscrituraAdminService`: `confirmar(datos)`, `exito(texto)`, `fallo(error)` (traduce a `ADM-*` y anuncia por `aria-live`) y `ejecutar(confirmación, acción, textoÉxito, aviso, ocupado)` → `{ hecho, resultado }`. Nada secreto pasa por aquí |
| `catalogos.logica.ts` | lógica pura del borrador del corpus CNT (lote 75): `BorradorCorpus`, `estadoInfraccion`/`estadoLiteral`, `crearCambioInfraccion`/`crearCambioLiteral` (no-op → `null`), `construirPublicacionCorpus` (orden códigos→literales), `validarFilaCorpus`, `diffPublicacion` y `resumirPublicacion` |
| `admin-catalogos.component.ts` | infracciones y literales del corpus CNT con borrador local (descripción, fuente, vigencia y verificación), procedencia en lectura (`verificado_por`, fecha y `qx-hash`), `btn-revisar-corpus` → `errores-corpus` \| `diff-corpus` \| `diff-sin-cambios`, `btn-publicar-corpus` → UNA RPC `publicar_corpus_cnt` atómica; los literales abren con 5 visibles y `btn-expandir-literales` (mostrar todos/compresión). Las reglas de pico y placa quedan fuera del lote y siguen conmutando `verificado` por fila (`AdminService.actualizarRegla`) |
| `admin-roles.component.ts` | `perfiles.rol` por cuenta; el propio selector está deshabilitado («(tú)»); `puedeCambiarRol` y `AdminService.cambiarRol` |
| `admin-perfiles.component.ts` | perfiles de ejecución: tabla (vigente resaltado, «Publicar como vigente» solo en borradores) y `form-borrador-perfil` (clave `perfil-AAAA-MM-vN`, cuatro selectores «igual que el vigente (vN)» o una versión de `configuraciones`, notas). Crear = `antifraude.crear_borrador_perfil`; publicar = `antifraude.publicar_perfil`, una sola llamada atómica (A-03); la tabla abre con 5 perfiles visibles y `btn-expandir-perfiles` (mostrar todos/compresión). No hay «retirar borrador»: la base no expone esa RPC y DA-17 prohíbe el UPDATE directo |
| `configuraciones.logica.ts` | `CLAVES_CONFIGURACION` (las once del CHECK `configuraciones_clave_dominio`, incluido el interruptor `neurocnt_casos_referencia` con `neurocnt_casos_referencia.v1`, que rige al instante: RE-02), `ESQUEMA_POR_CLAVE`, `ETIQUETA_CLAVE`, `CLAVES_DEL_PERFIL`, `avisoPublicacion(clave)` (al instante o al publicar un perfil), `parsearJson` (`ADM-JSON`), `metasDuplicadas`, `diffJson(anterior, nuevo)` determinista con JSON Pointer, `kBajoPiso` (`mapa_calor` con `k_minimo < 5`), `validarConfiguracion(clave, valor)` (contrato con `compartido/contratos/validador-esquema.ts` + metas duplicadas) |
| `admin-configuraciones.component.ts` | `select-clave-configuracion`, `tabla-versiones-configuracion`, `editor-configuracion` precargado con la vigente, `btn-revisar-configuracion` (parseo, contrato y diff en el navegador; nada viaja), `errores-configuracion` \| `diff-configuracion` \| `diff-sin-cambios`, `aviso-piso-k`, `input-descripcion-configuracion`, `btn-publicar-configuracion` (solo con revisión válida y cambios) → `publicar_configuracion` |
| `clientes.logica.ts` | `SCOPES` (los cinco del CHECK `clientes_scopes`; `datos_personales:leer` es `sensible`), `scopesPorDefecto()`, `validarCliente`, `expiracionAIso`, `alternarScope`, `testidScope` |
| `admin-clientes.component.ts` | `tabla-clientes` (sin `api_key_hash` ni `creado_por`), `form-cliente` (`input-nombre-cliente` 3..80, `chk-scope-<scope con - en vez de :>`, `aviso-scope-sensible`, `input-expira-cliente`), `btn-crear-cliente` → `crear_cliente_integracion`; `btn-rotar-cliente` → `rotar_cliente_integracion`; `btn-activo-cliente` → `cambiar_activo_cliente_integracion` |
| `clave-emitida.component.ts` | `qx-clave-emitida` (`clave-emitida`): la api key en `<output data-testid="output-api-key">`, `btn-copiar-clave`, casilla `chk-clave-guardada` obligatoria y `btn-cerrar-clave`. La clave vive solo en un signal del componente padre y se borra al cerrar o destruir la vista; nunca se registra, persiste ni se anuncia |
| `claves-firma.logica.ts` | `decodificarBase64`, `normalizarClavePublica` (32 bytes crudos o SPKI de 44 con o sin PEM «PUBLIC KEY» → 32 bytes), `pareceClavePrivada` (PEM privado, OpenSSH, PKCS #8 Ed25519, semilla+pública), `huellaSha256` (WebCrypto), `validarClaveFirma` (`ADM-CLAVE-PRIVADA`, `ADM-CLAVE-INVALIDA`) |
| `admin-claves.component.ts` | `tabla-claves` (huella con `qx-hash`, vigencias), `form-clave-firma` (`input-nombre-clave`, `input-clave-publica`, `select-reemplaza-clave` con las vigentes, `huella-clave` calculada en el navegador, `errores-clave`), `btn-registrar-clave` → `registrar_clave_firma`. Una privada se rechaza sin enviarse |
| `simulacion-diagrama.logica.ts` | modelo lógico del pipeline como **validador de contenido** y fuente del texto accesible del render de Archify: `FRONTERAS_DIAGRAMA` (4 áreas), `NODOS_DIAGRAMA` (13 nodos: actores, etapas y la anotación PixelGuard/NeuroCNT), `ARISTAS_DIAGRAMA` (11 flechas sólidas + 3 punteadas de aporte), `LEYENDA_DIAGRAMA`, `TITULO_DIAGRAMA`, `DESCRIPCION_DIAGRAMA`, `RESUMEN_DIAGRAMA`, `NOTA_DIAGRAMA_GENERAL`, `ordenNodos()` y `validarDiagrama()` (sin huérfanos, sin ciclos, aristas sobre nodos existentes, cinco etapas presentes y anotación marcada). El **dibujo ya no se autoría aquí**: lo genera Archify desde `simulacion-candidate.json` (ver `admin-simulacion.component.ts`). Los textos de las cinco etapas salen de `PASOS_PIPELINE` y sus comprobaciones de `ETIQUETA_ETAPA`; sin Angular ni red |
| `simulacion-ruta.logica.ts` | lógica pura de la ruta del diagrama: `AristaDeclarada`/`RutaResultado`, `aristasDesdeCandidate(candidate)` (proyecta las 14 conexiones; `aporte` para la variante punteada), `claveArista()` y `calcularRutaDirigidaMinima(origen, destino, aristas)`: BFS dirigido `desde→hacia`, O(V+E), deduplicado por clave, desempate por orden de declaración y `origen === destino` → `null`. Sin Angular, sin red, sin geometría: «mínima» es menos conexiones declaradas, y los aportes punteados participan sin volverse sólidos. Cobertura por-archivo ≥95% (`logica_pura_nueva`; 100% medido) |
| `simulacion-pipeline.logica.ts` | `PASOS_PIPELINE` (las 7 fases que agrupan las 16 etapas del motor en lenguaje sencillo: `titulo`, `queHace`, `queNoHace`, `comprobaciones` con las etiquetas de `ETIQUETA_ETAPA`) y `NOTA_VIGENCIA_PIPELINE`; módulo puro, sin Angular ni red. Sus títulos ciudadanos alimentan las etiquetas del modelo lógico; la lista textual paso a paso se retiró de la vista de Simulación |
| `simulacion-candidate.json` | **fuente de autoría** del diagrama: el `candidate.json` (tipo `architecture`, `quality_profile: showcase`) que se ejecuta con el generador real de Archify y cuyo export se integra en `admin-simulacion.component.ts`. Se regenera con `node /Users/saez/references/archify/archify/bin/archify.mjs finalize architecture simulacion-candidate.json qtpillo-pipeline.html --quality showcase`; el export depurado se vuelve a pegar inline (variables de tema remapeadas a `--qx-*`) |
| `admin-simulacion.component.ts` | representación principal del pipeline como el **SVG auténtico de Archify** (13 nodos, 4 fronteras, 11 enlaces de cadena + 3 aportes punteados) integrado inline con las variables de tema remapeadas a tokens `--qx-*`; sigue el tema efectivo (claro, oscuro manual y alto contraste) y no fija HEX, fuentes `data:`, scripts ni manejadores. La interacción está **reimplementada en Angular** (no es el visor de Archify): un toque enfoca un objeto y resalta su vecindad; dos toques —o los dos `select` textuales— trazan la ruta dirigida mínima con `simulacion-ruta.logica.ts` o dicen «No hay ruta siguiendo las flechas…»; el mismo objeto conserva el origen; tras un resultado, elegir cualquier objeto inicia una consulta nueva (`regla-reinicio`). Nodos operables (`role="button"`, `tabindex="0"`, `aria-label` del candidate, Enter/Espacio), foco visible, resultado en `role="status"` (`aria-live="polite"`), `btn-limpiar-seleccion` y `Escape` vuelven a reposo. El trazo es explícito (`btn-reproducir-trazo`, Web Animations 700 ms ×1), cancelable y deshabilitado con movimiento reducido efectivo (`prefers-reduced-motion` OR `PreferenciasAccesibilidadService.movimientoReducido()`); el texto del resultado es idéntico con o sin animación. Táctil: `zona-tactil-<id>` ≥44 px y contenedor con scroll horizontal mínimo de 640 px. Sin `<script>`, `on*`, `javascript:`, `innerHTML` ni HEX: la CSP de backoffice no cambia (`script-src 'self'`, `font-src 'self'`). Testids `diagrama-pipeline`/`frontera-<id>`/`nodo-<id>`/`leyenda-diagrama` + `aviso-pipeline-general`/`aviso-pipeline-no-disponible`; nuevos: `zona-tactil-<id>`, `selector-textual-origen`, `selector-textual-destino`, `btn-reproducir-trazo`, `btn-limpiar-seleccion`, `resultado-ruta`, `regla-reinicio`, `nota-significado`. `admin-simulacion.service.ts` se conserva sin uso por DA-31 (Opción A, limpieza diferida con aprobación de política) |
| `auditoria.logica.ts` | `SELECT_AUDITORIA` / `COLUMNAS_AUDITORIA` (nunca `ip`, `user_agent`, `actor_id`, `detalle`: `COLUMNAS_EXCLUIDAS_AUDITORIA`), `filtroInicial` (últimos 7 días de Bogotá), `validarRangoAuditoria` (≤ 31 días), `rangoIso`, `prefijoLike`, `etiquetaAccion` |
| `admin-auditoria.component.ts` | `form-filtros-auditoria` (`input-accion` prefijo, `select-actor-tipo`, `select-resultado`, `input-desde`, `input-hasta`, `error-rango-auditoria`, `btn-filtrar-auditoria`), `tabla-auditoria` de 25 filas y paginación |
| `cliente-supabase.fixtures.ts`, `pruebas-admin.fixtures.ts` | dobles para specs: cliente Supabase «thenable» que registra consultas y RPC; `Dialog` que confirma o cancela sin abrir nada (`dialogoFalso` además cuenta las aperturas); `montarComponente` con `esperarA` (espera por condición) |

Servicios (en `../servicios/`): `admin.service.ts` (lectura del corpus y de reglas/roles, `perfilesEjecucion`,
`crearBorradorPerfil`, `publicarPerfil`, `publicarCorpus`), `admin-configuracion.service.ts` (`versiones`, `vigente`,
`publicar`), `admin-integracion.service.ts`
(`clientes`, `crearCliente`, `rotarCliente`, `cambiarActivo`, `claves`, `registrarClave`), `admin-simulacion.service.ts`
(`pendientes`, `reservar`; sin uso desde CA-asi-funciona-analisis, conservado por DA-31), `auditoria.service.ts` (`pagina`). La lógica común (`ErrorAdmin`, `traducirErrorAdmin`,
`resolverRespuesta`, `resolverDato`, `argumentosBorrador`, `validarBorrador`) vive en `../admin.logica.ts`.

## Reglas

- **DA-17**: ningún servicio hace INSERT/UPDATE/UPSERT/DELETE sobre `configuraciones`, `perfiles_ejecucion`,
  `perfil_modelos`, `claves_firma`, `infracciones` ni `infraccion_literales`; esas tablas solo se leen. Toda escritura
  es una RPC (`publicar_corpus_cnt` es la única vía humana del corpus CNT, lote 75; `grep` de la evidencia en el
  handoff de L3).
- Un perfil publicado nunca se edita; publicar es atómico en la base (si falla, el vigente sigue vigente).
- La api key se ve una sola vez y vive únicamente en memoria de la vista; el aviso y `LiveAnnouncer` nunca la
  reciben. `datos_personales:leer` nunca va marcado por defecto y muestra advertencia.
- La clave privada de firma nunca sale del navegador: se detecta y se rechaza antes de la RPC.
- Auditoría sin `ip`, `user_agent`, `actor_id` ni `detalle` (E6.3), ni en la consulta ni en pantalla.
- Simulación no reserva ni ejecuta: es una explicación general del pipeline; el simulador CLI (`services/simulador`) sigue fuera de esta ruta.
- La interacción de Simulación no exporta ni presenta: no hay imagen/WebM, tarjetas para compartir, búsqueda, deep links, recorrido guiado ni trace del diagrama completo. Un toque muestra la vecindad y dos toques la ruta dirigida mínima del pipeline general; la nota `nota-significado` recuerda que una ruta no indica causalidad, estado de un expediente ni tiempo real. Los aportes punteados siguen punteados también dentro de una ruta.
- El trazo solo corre con `btn-reproducir-trazo` (Web Animations, 700 ms, una pasada, cancelable con `Escape`/`Limpiar`) y se deshabilita con movimiento reducido efectivo (`prefers-reduced-motion` OR `movimientoReducido()` de la app). Nunca hay autoplay ni animación infinita; el resultado textual es el mismo con o sin animación.
- **Punto de retorno (no aplicado)**: ambos modos se mantienen porque resultaron verificables — teclado (Tab/Enter/Espacio/Escape), anuncio en `role="status"`, limpiar por teclado, estático bajo movimiento reducido, `zona-tactil-<id>` ≥44 px sin cubrir flechas y `select` textuales usables en 390 px con scroll horizontal. Si una verificación futura falla, se recorta a **solo un toque** (destino textual deshabilitado y regla «Solo exploración por objeto…») y se documenta el motivo.

## Errores `ADM-*`

`ADM-ROL` (42501, `*_no_autorizado`, RLS), `ADM-SIN-FILA` (`sin_fila`, P0002 `*_inexistente`, sin perfil vigente que
copiar), `ADM-TRANSICION` (`perfil_no_borrador`), `ADM-INMUTABLE`, `ADM-DATOS` (`perfil_sin_modelos`,
`perfil_configuracion_incoherente`, 23503, P0001), `ADM-NO-RESERVABLE`, `ADM-CLAVE-INVALIDA`, `ADM-CLAVE-CERRADA`,
`ADM-CLAVE-PRIVADA` (solo local), `ADM-METAS-DUPLICADAS`, `ADM-CONTRATO` (23514, `configuracion_valor_invalido`),
`ADM-NOMBRE` (23505), `ADM-VALOR` (22023 restantes, con el detalle de la base), `ADM-SOLAPE`, `ADM-CONFLICTO`
(40001 `corpus_cnt_conflicto_concurrencia`: otra publicación cambió el corpus; recargar), `ADM-RED`, `ADM-JSON`
(solo local), `ADM-DESC`.

## `data-testid`

`pantalla-admin`, `tab-<seccion>`, `seccion-admin-<seccion>`, `estado-vacio`, `esqueleto`, `admin-aviso`,
`tabla-infracciones`, `tabla-literales`, `tabla-reglas`, `descripcion-infraccion-<codigo>`, `fuente-infraccion-<codigo>`,
`descripcion-literal-<codigo>-<literal>`, `fuente-literal-<codigo>-<literal>`, `procedencia-infraccion-<codigo>`,
`procedencia-literal-<codigo>-<literal>`,
`btn-revisar-corpus`, `btn-publicar-corpus`, `errores-corpus`, `diff-corpus`, `diff-sin-cambios`, `tabla-roles`, `btn-aplicar-rol`, `tabla-perfiles-ejecucion`,
`btn-publicar-perfil`, `form-borrador-perfil`, `input-clave-perfil`, `select-config-pipeline`, `select-config-pesos`,
`select-config-umbrales`, `select-config-bandas`, `input-notas-perfil`, `errores-borrador`, `btn-crear-borrador`,
`aviso-sin-vigente`, `select-clave-configuracion`, `tabla-versiones-configuracion`, `form-configuracion`,
`editor-configuracion`, `input-descripcion-configuracion`, `btn-revisar-configuracion`, `btn-publicar-configuracion`,
`errores-configuracion`, `diff-configuracion`, `diff-sin-cambios`, `aviso-piso-k`, `tabla-clientes`, `form-cliente`,
`input-nombre-cliente`, `input-expira-cliente`, `chk-scope-<scope>`, `aviso-scope-sensible`, `errores-cliente`,
`btn-crear-cliente`, `btn-rotar-cliente`, `btn-activo-cliente`, `clave-emitida`, `aviso-clave-una-vez`,
`output-api-key`, `btn-copiar-clave`, `chk-clave-guardada`, `btn-cerrar-clave`, `tabla-claves`, `form-clave-firma`,
`aviso-solo-publica`, `input-nombre-clave`, `input-clave-publica`, `select-reemplaza-clave`, `huella-clave`,
`errores-clave`, `btn-registrar-clave`, `aviso-pipeline-general`, `diagrama-pipeline`, `frontera-<id>`, `nodo-<id>`, `zona-tactil-<id>`,
`leyenda-diagrama`, `selector-textual-origen`, `selector-textual-destino`, `btn-reproducir-trazo`, `btn-limpiar-seleccion`,
`resultado-ruta`, `regla-reinicio`, `nota-significado`, `aviso-pipeline-no-disponible`, `form-filtros-auditoria`, `input-accion`, `select-actor-tipo`, `select-resultado`, `input-desde`, `input-hasta`,
`error-rango-auditoria`, `btn-filtrar-auditoria`, `tabla-auditoria`, `btn-pagina-anterior`, `btn-pagina-siguiente`,
`dialogo-confirmacion`, `dialogo-confirmar`, `dialogo-cancelar`.

## Pruebas

- Unitarias (Vitest): un spec por lógica (`configuraciones`, `clientes`, `claves-firma`, `auditoria`, `simulacion-pipeline`, `simulacion-ruta`), por servicio
  (con `cliente-supabase.fixtures.ts`) y por componente (con `pruebas-admin.fixtures.ts`); `admin-shell.component.spec.ts`
  cubre rutas, redirección y el estado vacío honesto de cada sección. Cobertura de la capa `administracion` ≥ 80 %
  (`node scripts/umbral-cobertura.mjs --capa administracion`).
  Tras un clic, cada afirmación espera a su condición (`esperarA`: huella visible, confirmación abierta, RPC llamada,
  aviso, recarga), nunca a un tiempo fijo; «cancelar no escribe» se afirma después de ver abrirse la confirmación. Un
  componente con trabajo asíncrono real (la huella de `crypto.subtle` en claves) no continúa tras destruirse.
- e2e (`apps/web/e2e/admin.spec.ts`, escritorio, cuenta administradora de `.env.web-e2e.local`): lecturas reales; las
  escrituras (RPC de administración y cualquier PATCH/POST/DELETE) se interceptan y se responden con datos sintéticos
  salvo con `QX_E2E_ESCRITURAS_ADMIN=1`. `backoffice.spec.ts` comprueba la redirección a `catalogos` y las tres
  secciones históricas.
- La interacción de Simulación se cubre en `admin-simulacion.component.spec.ts`: un toque (foco, vecindad y atenuado), dos toques (ruta mínima verificada contra el BFS, sin ruta, mismo objeto conservado, reinicio tras resultado), ruta con aporte punteado que conserva el trazo discontinuo, teclado (Enter/Espacio/Escape), `select` sincronizados en ambos sentidos, trazo explícito (una sola pasada, `iterations: 1`, sin autoplay) y movimiento reducido (cero `animate()` y botón deshabilitado). Incluye la costura CSP con `cabecerasHosting` real y el grep de vectores prohibidos en el fuente del componente.
