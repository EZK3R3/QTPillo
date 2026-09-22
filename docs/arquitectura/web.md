# Aplicación web de QTPillo — `apps/web`

Documento normativo de la aplicación web: qué superficies sirve, con qué stack y por qué, qué lee y escribe cada ruta, qué reglas de seguridad y privacidad aplica el cliente y cómo se prueba. Complementa a [`arquitectura.md`](arquitectura.md) (fronteras entre módulos), [`modelo-datos.md`](modelo-datos.md) §14.1 y §14.4 (permisos por rol), [`decisiones.md`](decisiones.md) (decisiones DA-xx que cita) y [`diseno-marca.md`](diseno-marca.md) (marca, tokens y componentes de dominio). Comandos y variables: [`apps/web/README.md`](../../apps/web/README.md). Estado, evidencia y pendientes: [`HANDOVER.md`](../HANDOVER.md).

Si este documento contradice el código ejecutado, manda el código: se corrige el documento en el mismo cambio.

---

## 1. Qué es y a quién sirve

Una sola aplicación Angular con las tres superficies de [`diseno-marca.md`](diseno-marca.md) §8:

| superficie | rutas | quién | sesión | score |
|---|---|---|---|---|
| PWA ciudadana | `/`, `/reportar`, `/mis-reportes`, `/mis-reportes/:id`, `/mi-cuenta`, `/infracciones`, `/infracciones/pico-y-placa`, `/infracciones/transparencia` | cualquier persona, en la calle, con una mano | ninguna en `/`, `/infracciones` y `/mi-cuenta`; anónima bajo demanda al reportar y consultar lo propio; cuenta opcional por correo que conserva el `uid` (DA-18) | **nunca** |
| Backoffice de validación | `/entrar`, `/backoffice`, `/backoffice/:id`, `/backoffice/metricas`, `/backoffice/mapa`, `/backoffice/admin/<seccion>` | validador y administrador, en escritorio | cuenta con correo y rol en `perfiles` | completo |
| Verificación pública | `/verificar`, `/verificar/:expediente` | cualquiera, incluido un juez o un periodista | ninguna (`anon`) | no; solo integridad de la cadena |

## 2. Stack y por qué

| pieza | elección | por qué |
|---|---|---|
| Framework | Angular 22.1 (core 22.1.6; CLI y `@angular/build` 22.1.8): componentes standalone, signals, detección de cambios zoneless, control flow `@if`/`@for`, rutas lazy | Angular es el framework obligatorio en Quipux. Una sola app comparte sesión, tokens y cliente Supabase entre tres superficies pequeñas |
| Sin Nx ni Module Federation | una sola app, un solo build | dos personas y un solo despliegue: los micro-frontends añaden operación sin aislamiento necesario |
| Componentes | `@angular/cdk` 22.1.6 (MIT) para diálogo, overlay y accesibilidad (`FocusKeyManager`, `LiveAnnouncer`); componentes propios con prefijo `qx-` | licencia permisiva y control directo de contraste, densidad y estados de [`diseno-marca.md`](diseno-marca.md) §9 |
| **PrimeNG excluido** | ni `primeng` ni `@primeuix/themes` | sus versiones 20–22 se distribuyen bajo la PrimeUI License, comercial: la edición Community exige clave y se limita a organizaciones con menos de 1 M USD de ingresos, menos de 5 desarrolladores y menos de 10 empleados. El proyecto solo admite licencias permisivas |
| Estilos | Tailwind CSS 4.3 CSS-first: `@theme inline` en `src/styles.css` sobre los tokens `--qx-*` de [`src/styles/tokens.css`](../../apps/web/src/styles/tokens.css); sin `tailwind.config.ts` | cada utilidad (`bg-qx-bg-subtle`, `text-qx-muted`, `rounded-qx`) emite `var(--qx-*)` y sigue el modo oscuro sin duplicar valores. `scripts/comparar-tokens.mjs` exige que `tokens.css` y `packages/contracts/design/quipux-tokens.json` declaren los mismos colores |
| Íconos | `@ng-icons/core` + `@ng-icons/lucide` 36, trazo 1,5 | una sola familia (diseno-marca §7) registrada por componente |
| Gráficas | `echarts` 6.1.0 modular (`echarts/core` con `BarChart`, `LineChart`, `MapChart`, `Grid`, `Tooltip`, `Legend`, `VisualMap`, `Dataset`, `Aria`, `MarkLine` y `SVGRenderer`) + `ngx-echarts` 22.0.0; `proveedoresGraficas()` solo en las rutas `metricas` y `mapa` | licencias permisivas (Apache-2.0, `zrender` BSD-3-Clause, MIT); SVG con los tokens `--qx-*` leídos en tiempo de ejecución; fuera del bundle inicial y sin `unsafe-eval` porque recibe objetos, nunca texto (DA-15). `scripts/verificar-chunks.mjs` falla si entra en el inicial |
| Contratos en el cliente | `@cfworker/json-schema` 4.1.1 (draft 2020-12) sobre los JSON Schema de `packages/contracts/schemas/` | valida sin `eval` ni `new Function` (DA-29); ajv compila con `new Function` y exigiría `unsafe-eval` en la CSP |
| CAPTCHA | puerto `PUERTO_CAPTCHA` con adaptador nulo por defecto y Cloudflare Turnstile solo cuando hay proveedor y clave pública | variables neutrales y ningún script de terceros sin clave (DA-19) |
| Datos | `@supabase/supabase-js` 2.116 con `createClient<Database>` (`flowType: 'implicit'`, `detectSessionInUrl`); tipos de `packages/contracts/generated/database.types.ts` (alias `@contratos/*`) y `generated/ts/` | tipos generados por herramientas; nunca interfaces manuales para payloads compartidos (DA-26) |
| API de custodia | `ApiCustodiaCliente` hacia `services/api` (`PUBLIC_API_URL`) con el JWT del usuario como Bearer | originales con motivo, ingesta con recibos y decisiones firmadas (DA-20 a DA-22); sin URL la app funciona con los caminos de PostgREST que la base permita |
| Cola offline | `idb` 8 sobre IndexedDB | blobs JPEG, payload, nombres de objeto y recibos en el dispositivo hasta que la base confirma |
| QR | `qrcode` 1.5 con salida SVG | se genera en el cliente, sin terceros |
| PWA | `@angular/service-worker` (ngsw) + `src/manifest.webmanifest` | caché del shell, catálogo público con estrategia de frescura (DA-32) e instalación sin dependencias adicionales |
| Pruebas | Vitest 4.1 vía `@angular/build:unit-test` (jsdom); Playwright 1.63 + `@axe-core/playwright` 4.13 | unitarias rápidas de lógica pura y componentes; e2e con accesibilidad en claro y oscuro |
| Calidad | angular-eslint 22.5 (ESLint 9, plantillas y accesibilidad); TypeScript 6.0 | |
| Node | `^22.22.3 \|\| ^24.15.0 \|\| >=26` (exigido por Angular CLI 22); pnpm 10.29.3 | `scripts/requerir-node.mjs` abre cada script de `web` y el `webServer` de Playwright y corta con un mensaje accionable. No se usa `use-node-version` (afecta a todo el workspace y descarga Node) ni `devEngines.runtime` (reescribe el lockfile y rompe `--frozen-lockfile`) |

**Cuándo cambiaría la decisión.** Una superficie con ciclo de despliegue propio (por ejemplo, el backoffice embebido en Innti) se extrae a otra app del workspace reutilizando `compartido/`. PrimeNG solo se reevalúa si Quipux adquiere la licencia comercial; los tokens no cambiarían. Una sincronización en segundo plano con la app cerrada exigiría Background Sync o un service worker propio, fuera de ngsw. Un mapa con teselas o un proveedor de CAPTCHA distinto exigen su propia revisión de CSP y privacidad.

### Licencias de las herramientas de desarrollo

Las dependencias que viajan en `dist/web/browser` (`dependencies` de `apps/web/package.json`) son MIT, ISC, Apache-2.0 (`rxjs`, `echarts`), BSD-3-Clause (`zrender`) y 0BSD (`tslib`). Tres herramientas de desarrollo tienen copyleft débil y ninguna llega al navegador de quien usa la app:

| herramienta | licencia | uso | por qué no se distribuye |
|---|---|---|---|
| `axe-core` 4.13 (vía `@axe-core/playwright`) | MPL-2.0 | auditoría de accesibilidad en los e2e | Playwright la inyecta en el navegador de prueba; no entra en el build |
| `lightningcss` 1.32 (vía Tailwind 4 y `@angular/build`) | MPL-2.0 | transforma y minifica el CSS al compilar | corre solo en la máquina de build; el CSS resultante es del proyecto |
| libvips, binario `@img/sharp-*` que empaqueta `sharp` 0.34 (`sharp` es Apache-2.0) | LGPL-3.0-or-later | `pnpm --filter web iconos` y las fotos sintéticas de los e2e | biblioteca dinámica sin modificar usada en desarrollo; los PNG generados no contienen su código |

MPL-2.0 obliga a publicar las modificaciones de sus propios archivos y LGPL-3.0 a permitir sustituir la biblioteca cuando se distribuye: el proyecto no modifica ni distribuye ninguna de las tres. Una dependencia de ejecución con copyleft (GPL, AGPL, LGPL o MPL) no entra sin revisión.

## 3. Mapa de rutas

Todas las rutas cargan su pantalla de forma lazy desde `src/app/app.routes.ts`. «Superficie» remite a diseno-marca §8. Las RPC se nombran con `()`; los endpoints de la API de custodia, con su método.

| ruta | guard | sesión requerida | lee | escribe | superficie |
|---|---|---|---|---|---|
| `/` | — | ninguna | — | — | PWA |
| `/reportar` | — | anónima o cuenta, creada al abrir la pantalla si no hay una persistida (`SesionService.asegurarSesion`, con el token `anonimo` del CAPTCHA si está activo); el envío reutiliza su `uid` | `avisos_legales` vigente; `limites_captura()`; `v_mis_reportes` (confirmación de un reintento) | adaptador `rpc`: Storage `evidencias-originales/<uid>/<reporte_id>/<evidencia_id>.jpg` (INSERT) y `crear_reporte()`; adaptador `api`: `POST /v1/reportes/{id}/originales` por foto y `POST /v1/reportes` con `Qtpillo-Recibos` | PWA |
| `/mis-reportes` | — | la propia, creada al abrir la pantalla si no hay una persistida | `v_mis_reportes`; Realtime `postgres_changes` sobre `public.reportes` con `autor_id=eq.<uid>` | `auth.updateUser({ email })` al vincular correo; `auth.verifyOtp` (`email_change`) con el código de confirmación | PWA |
| `/mis-reportes/:id` | — | la propia, creada al abrir la pantalla si no hay una persistida | `v_mis_reportes`; `custodia_eventos` (lista blanca de acciones); `evidencias` derivadas; `registrar_acceso_evidencia()`; Storage `evidencias-derivadas` | — | PWA |
| `/mi-cuenta` | — | ninguna se crea: describe la sesión existente (sin sesión, anónima, pendiente de confirmación, con correo, personal) | `perfiles.rol` | Auth: `signInWithOtp` (`shouldCreateUser: false`), `verifyOtp` (`email` o `email_change`), `updateUser({ email })`, `signOut` | PWA |
| `/infracciones` | — | ninguna (`anon`) | `infracciones`, `infraccion_literales`, `parametros_anuales`, `valores_comparendo` | — | PWA |
| `/infracciones/pico-y-placa` | — | ninguna | `ciudades`, `reglas_pico_placa`, `dias_no_habiles` | — (la placa vive solo en memoria) | PWA |
| `/infracciones/transparencia` | — | ninguna | `avisos_legales` vigente | — | PWA |
| `/entrar?volver=` | — | — | `perfiles.rol` | `signInWithPassword` o `signInWithOtp` con `shouldCreateUser: false`, con `captchaToken` si el CAPTCHA está activo | Backoffice |
| `/backoffice` | `canMatch: rolGuard(['validador','administrador'])` | cuenta con rol V o A | `reportes` (conteos por estado, página de 25); `antifraude.scores` | — | Backoffice |
| `/backoffice/:id` | el anterior | V o A | `reportes`, `evidencias`, `vehiculos_reporte`, `clasificaciones`, `clasificacion_soportes_normativos`, `consulta_resultados`, `custodia_eventos` (con `firma`), `auditoria_log`, `sellos_tiempo`, `decisiones`, `infracciones`, `infraccion_literales`, `antifraude.scores`; `verificar_cadena()`; `registrar_acceso_evidencia()` y Storage `evidencias-derivadas`; solo administrador con API: `GET /v1/evidencias/{id}/url?motivo=` (original) | `PUERTO_DECISION`: `api` → `POST /v1/reportes/{id}/decisiones`, que la API registra con `registrar_decision_api()` (predeterminado con `PUBLIC_API_URL`); `insert` → INSERT directo en `decisiones`, que la base niega a las sesiones (`DEC-SOLO-API`) | Backoffice |
| `/backoffice/metricas` | el de `/backoffice` | V o A | `evaluaciones_ultima()`, `evaluaciones_serie()`, `configuraciones` (`metas_reto` vigente), `evaluaciones_corridas` (sin `payload`), vistas `v_metricas_fraude`, `v_metricas_clasificacion`, `v_metricas_ocr`, `v_metricas_guardrails`, `v_latencias_etapas`, `v_integridad_cadena`, `v_cobertura_metricas` | solo administrador: `registrar_evaluacion_corrida()`, `retirar_evaluacion_corrida()` | Backoffice |
| `/backoffice/mapa` | el de `/backoffice` | V o A | `ciudades` (`codigo_dane`, `nombre`, `limite`), `infracciones` vigentes, `mapa_calor_reportes()`, `serie_reportes()` | — | Backoffice |
| `/backoffice/admin/<seccion>` (`catalogos`, `roles`, `perfiles`, `configuraciones`, `clientes`, `claves`, `simulacion`, `auditoria`; `/backoffice/admin` redirige a `catalogos`) | además `canMatch: rolGuard(['administrador'])` | A | `infracciones`, `infraccion_literales`, `reglas_pico_placa`, `perfiles`, `antifraude.perfiles_ejecucion`, `configuraciones`, `clientes_integracion` (sin `api_key_hash` ni `creado_por`), `claves_firma` (sin `clave_publica`), `analisis` pendientes del worker, `auditoria_log` (columnas acotadas) | RPC auditadas (DA-17): `antifraude.crear_borrador_perfil()`, `antifraude.publicar_perfil()`, `publicar_configuracion()`, `crear_cliente_integracion()`, `rotar_cliente_integracion()`, `cambiar_activo_cliente_integracion()`, `registrar_clave_firma()`, `reservar_analisis_simulacion()` y `publicar_corpus_cnt()` (única vía humana del corpus CNT: `infracciones` e `infraccion_literales` son solo lectura directa); UPDATE directo solo de `reglas_pico_placa` (`verificado`) y `perfiles.rol` | Backoffice |
| `/verificar`, `/verificar/:expediente` | — | ninguna (`anon`) | `verificar_expediente()` | — | Verificación |

Sin sesión o con sesión anónima, `rolGuard` envía a `/entrar?volver=<url>`. Con cuenta y rol no permitido, el router cae en la ruta hermana «sin acceso» en la misma URL (también bajo `/backoffice/admin/**` para el validador, antes de que `:id` pueda capturar la palabra `admin`). Una ruta desconocida redirige a `/`.

## 4. Estructura y convenciones

```text
apps/web/
  src/
    index.html            lang es-CO, CSP (sin http:// ni unsafe-eval), fuentes, manifest, theme-color
    index.desarrollo.html generado e ignorado: index.html más la API loopback en connect-src; solo configuración development (DA-30)
    manifest.webmanifest  diseno-marca §6.3
    styles.css            tokens + Tailwind 4 (@theme inline) + reglas base y utilidades qx-*
    styles/tokens.css     diseno-marca §3.1 y §12; única ubicación de colores hex
    environments/         environment.tipo.ts (versionado) + environment*.ts (generados, ignorados)
    app/
      app.config.ts       router lazy con input binding, zoneless, service worker en producción, purga de la cola al arrancar
      app.routes.ts       mapa de §3
      inicio/             portada con CTA único «Reportar», enlace a «Mi cuenta» y patrón de convergencia
      compartido/
        clientes/         SupabaseService, SesionService, RealtimeService, ApiCustodiaCliente, acceso a derivadas
        guards/           rolGuard
        tema/             TemaService (claro, oscuro, sistema)
        ui/               componentes qx-* y lógica pura con spec (visor, cadena, score card, QR, placa, markdown, diálogo)
        graficas/         ECharts modular, proveedores, tema desde tokens, qx-grafica y qx-tabla-datos
        contratos/        validador de JSON Schema en el navegador (once esquemas)
        captcha/          puerto PUERTO_CAPTCHA, adaptadores nulo y Turnstile, qx-captcha
      funcionalidades/
        acceso/           /entrar y «sin acceso»
        captura/          /reportar, ingesta (rpc | api) y cola offline
        seguimiento/      /mis-reportes y detalle
        cuenta/           /mi-cuenta y qx-form-codigo
        infracciones/     catálogo, pico y placa, transparencia
        backoffice/       bandeja, expediente, decision/ (puerto y adaptadores), metricas/, mapa/, admin/
        verificacion/     /verificar
  e2e/                    Playwright por superficie (+ fixtures sintéticos)
  scripts/                requerir-node, generar-environment, construir, auditar-contraste, comparar-tokens, generar-iconos,
                          servir-dist, cabeceras-hosting, verificar-chunks, verificar-ngsw, verificar-manifest, umbral-cobertura (+ umbrales-cobertura.json)
                          y sus *.test.mjs (node --test)
  public/icons/           isologo provisional y PNG generados
```

| convención | regla |
|---|---|
| Componentes | standalone, `ChangeDetectionStrategy.OnPush`, `input()`/`output()` y signals; selector con prefijo `qx-` |
| Lógica | lo que decide (validaciones, cálculos, traducción de errores, presentación) va en funciones puras `*.logica.ts` o módulos `.ts` con su `*.spec.ts`; los componentes solo orquestan |
| Servicios | por funcionalidad, en `servicios/` o junto a la pantalla; usan `SupabaseService.cliente` tipado con `Database` o `ApiCustodiaCliente` |
| Rutas | un `<área>.routes.ts` por funcionalidad, `title` en es-CO; las que usan ECharts declaran `providers: proveedoresGraficas()` |
| Estilo | utilidades Tailwind `*-qx-*` o `var(--qx-*)`; ningún hex fuera de `tokens.css` (excepción: `theme-color` de `index.html` y del manifest); las gráficas leen los tokens en tiempo de ejecución |
| Íconos | `viewProviders: [provideIcons({ lucideX })]` y `<ng-icon … strokeWidth="1.5" aria-hidden="true">`; 20 px en línea, 24 en botones, 32 en estados vacíos |
| Textos | español de Colombia; nunca acusar al ciudadano (diseno-marca §13); mensajes de acceso neutros que no revelan cuentas |
| Pruebas | `data-testid` estables, listados en el README de cada carpeta de `funcionalidades/` y `compartido/` |
| Tipos | `import type { Database } from '@contratos/generated/database.types'`; payloads de frontera desde `@contratos/generated/ts/*`; esquemas desde `@contratos/schemas/*.json` |
| Errores | códigos estables por área (`ACC-*`, `CAP-*`, `ING-*`, `API-*`, `DEC-*`, `EXP-*`, `MET-*`, `MAP-*`, `ADM-*`, `VER-*`); la pantalla nunca muestra el texto crudo de la base ni de la API |

## 5. Identidad y sesión

| caso | cómo | garantía |
|---|---|---|
| Visitante | sin sesión: portada, infracciones, `/mi-cuenta` y verificación usan la clave anon | ninguna cuenta se crea por navegar |
| Ciudadano | `asegurarSesion(captchaToken?)` al abrir `/reportar`, `/mis-reportes` o `/mis-reportes/:id`: si no hay sesión persistida llama una vez a `signInAnonymously()`; si la hay, reutiliza su `uid` | la RLS filtra lo propio por `auth.uid()` |
| Cuenta ciudadana opcional (DA-18) | `/mi-cuenta` describe cinco estados (`sin_sesion`, `anonima`, `pendiente_confirmacion`, `con_correo`, `personal`). Con sesión anónima, `vincularCorreo(correo, ${origin}/mi-cuenta)` llama a `auth.updateUser({ email }, { emailRedirectTo })` y se confirma con el enlace del correo o con el código de 6 dígitos (`verificarCodigo(correo, codigo, 'email_change')`), también desde `qx-vincular-correo` en `/mis-reportes`. Sin sesión, `entrarConEnlace(correo, ${origin}/mi-cuenta)` (`signInWithOtp`, `shouldCreateUser: false`) y `verificarCodigo(correo, codigo, 'email')`. Con envíos pendientes en la cola, casilla obligatoria antes de reemplazar la sesión | el `uid` se conserva y con él los reportes. Flujo implícito (`flowType: 'implicit'`, `detectSessionInUrl`): el enlace crea la sesión en cualquier navegador que lo abra, y el código resuelve la PWA instalada que abre el enlace fuera de su almacenamiento |
| Mensajes neutros (E7.3) | al entrar con correo y al vincular, credenciales inválidas, cuenta inexistente, correo ya usado, límite de envío de correos (`ACC-LIMITE`) o envío correcto producen el mismo texto: Auth solo envía (y solo entonces aplica su límite) cuando la cuenta existe al entrar o el correo está libre al vincular, así que decir «límite» revelaría la cuenta; el texto neutro ya advierte que puede tardar. Código inválido o vencido → `ACC-CODIGO` con un solo mensaje; formato no numérico → `ACC-CODIGO-FORMATO` sin llamar a Auth; `ACC-LIMITE` conserva su mensaje al verificar el código y en `/entrar` del personal | la pantalla no sirve de oráculo de cuentas |
| Confirmación y entrada por código | `SesionService.verificarCodigo` cambia la sesión antes de resolver y ese cambio retira el formulario que lo pidió, así que ninguna pantalla depende del output de `qx-form-codigo` (que solo emite si sigue montado): cada una reacciona a la transición de la sesión (`alTransitarCuenta`, `cuenta/transicion-cuenta.ts`). La misma sesión que deja de ser anónima (mismo `uid`) muestra «Correo confirmado» (`aviso-correo-confirmado`) en `/mi-cuenta`, `/mis-reportes` y `/mis-reportes/:id`; una cuenta nueva con el formulario de entrar en uso lleva a `/mis-reportes` | abrir una pantalla con la cuenta ya creada no es una transición; ni el aviso ni la navegación se pierden con el formulario |
| Personal | `/entrar`: contraseña o enlace mágico solo para cuentas existentes | los mensajes no revelan si un correo existe (`ACC-CREDENCIALES`) |
| CAPTCHA | `asegurarSesion`, `entrarConContrasena`, `entrarConEnlace` y `verificarCodigo` aceptan `captchaToken?` y añaden `options.captchaToken` solo cuando reciben un token; `updateUser` no lo lleva (la sesión ya existe) | §10 «Sesiones anónimas y CAPTCHA» |
| Rol | `perfiles.rol`, nunca los claims del JWT | `rolGuard` espera `listo()`; si una cuenta real tiene rol nulo justo después de entrar (carrera con `SIGNED_IN`), lo relee, y `entrarConContrasena` reintenta la lectura antes de darlo por ausente |
| Reemplazo de sesión anónima | aviso con el número de envíos pendientes en la cola y casilla obligatoria (`/entrar` y `/mi-cuenta`) | no se pierden reportes del dispositivo sin consentimiento explícito |
| Cerrar sesión | `SalidaSesionService.cerrarSesion()` desde el backoffice y `/mi-cuenta` | pregunta por las capturas del `uid` sin enviar (§6) |
| Correo del proyecto remoto | qué llega en el correo (enlace, código, plantillas) depende de la configuración de Auth del proyecto: [`instalacion.md`](../instalacion.md) §6 | la web no puede compensarlo |

El front solo oculta: la RLS y los grants de la base son la barrera real ([`modelo-datos.md`](modelo-datos.md) §11 y §14).

## 6. Ingesta write-first y cola offline

El reporte se guarda en el dispositivo **antes** de tocar la red y se borra de la cola solo cuando la base lo confirma.

```mermaid
flowchart TD
  A[Aviso legal vigente aceptado<br/>SHA-256 del texto = sha256 de la base] --> B[Visor getUserMedia sin galería<br/>tap obligatorio y GPS visible]
  B --> C[Revisión: 1 a 3 fotos<br/>recodificadas a limites_captura]
  C --> D[SHA-256 por foto, huella de 32 hex<br/>payload ingesta_reporte.v1 y nombre estable por foto]
  D --> E[IndexedDB qtpillo-cola<br/>entrada escrita antes de la red]
  E --> F{Red y sesión}
  F -- no --> G[Guardado en el dispositivo<br/>backoff 2 s a 5 min y evento online]
  G --> F
  F -- sí --> I{PUERTO_INGESTA}
  I -- rpc --> H[Subida a evidencias-originales<br/>uid/reporte_id/evidencia_id.jpg sin upsert]
  H --> J[crear_reporte con p_*<br/>sha256_servidor = hash_cliente]
  I -- api --> K[POST /v1/reportes/id/originales por foto<br/>recibo persistido antes del siguiente paso]
  K --> K2[POST /v1/reportes<br/>Bearer y Qtpillo-Recibos]
  J --> L{Resultado}
  K2 --> L
  L -- creado o ya existente --> M[Confirmación en v_mis_reportes<br/>entrada borrada y recibo con estado y recibido_en]
  L -- red o servidor --> G
  L -- límite de ingesta --> P[Pendiente hasta Retry-After o la ventana<br/>sin adelantos]
  P --> F
  L -- consentimiento --> N[Reconsentir el aviso vigente]
  N --> E
```

| regla | detalle |
|---|---|
| Consentimiento | aviso vigente de `avisos_legales`; el cliente compara el SHA-256 de `contenido_md` con `sha256` de la base y guarda `{aviso_legal_id, sha256, version, aceptado_en}` en `localStorage['qtpillo.consentimiento']`. Un aviso nuevo exige reconsentir |
| Captura | `getUserMedia` con cámara trasera; **no existe galería ni `<input type="file">`** (el único `input[type=file]` de la aplicación es la carga de una corrida de evaluación en el backoffice). El tap se normaliza al fotograma real (corrige `object-fit: cover`); sin tap no se dispara |
| Límites | `limites_captura()` (tamaño, lado máximo, número de fotos, MIME) con respaldo del contrato `limites_captura.v1`; recodificación JPEG por calidad descendente y reducción hasta `max_bytes` |
| Huellas | `hash_cliente` = SHA-256 (WebCrypto) de los bytes exactos que se suben; huella del dispositivo = SHA-256 de userAgent, plataforma, idioma, zona horaria y resolución, truncado a 32 hex |
| Identificadores | `reporte_id` y `evidencia_id` con `crypto.randomUUID()` en el cliente; la carpeta raíz del objeto es el `uid` de la sesión; `EntradaCola.nombres_objeto[i]` es el nombre estable `<uuid>.<ext>` de cada foto, fijado al encolar (DA-20) |
| Puerto | `PUERTO_INGESTA` resuelve `PuertoIngesta { ingerir(payload, recibos?): Promise<ResultadoIngesta>; enviar?(entrada, persistir) }` según `PUBLIC_INGESTA_ADAPTADOR` (`rpc` por defecto; `api`, DA-21). Si el adaptador expone `enviar`, la cola le entrega la entrada entera y cada avance vuelve por `persistir` a IndexedDB como `enviando` antes del siguiente paso de red; si no, la cola sube los originales con `SubidaEvidenciasService` y llama a `ingerir` |
| Adaptador `rpc` | subida directa a `evidencias-originales` sin `upsert` («ya existe» cuenta como éxito porque la ruta es única por evidencia; el bucket es INSERT-only) y `crear_reporte()` con el JWT del usuario y `sha256_servidor = hash_cliente`, porque no hay un servidor que recalcule el hash: el worker comprueba la integridad del objeto al procesar |
| Adaptador `api` (DA-20) | por cada foto sin recibo vigente, `POST /v1/reportes/{reporte_id}/originales` multipart (`archivo` + `nombre` estable) con el Bearer del ciudadano; el recibo (`recibo_original.v1`) debe traer `ruta_storage = <uid>/<reporte_id>/<nombre>` y se guarda en `EntradaCola.recibos` **antes** de la siguiente petición. Después `POST /v1/reportes` con el payload y `Qtpillo-Recibos: r1,r2,r3` → `reporte_creado.v1`. Un recibo vale si le quedan más de 5 minutos. 409 `original_ya_subido` → nombre nuevo una sola vez por foto en la vida de la entrada (la foto queda en `EntradaCola.renombradas`, guardado junto con el nombre): el siguiente 409 de esa foto, en cualquier ejecución, es `ING-VAL-ORIGINAL` definitivo, de modo que un 502 repetido deja como máximo dos originales sin constancia por foto (el del nombre estable y el del único renombre); 422 `recibo_original_invalido` → recibos borrados y re-subida con los mismos nombres una vez (`ING-VAL-RECIBO` si repite); ruta distinta → `ING-VAL-RUTA`; 403 `ruta_ajena` → `ING-VAL-RUTA-AJENA`; 502 `storage_no_disponible` / `auditoria_no_disponible` → `ING-SRV-STORAGE` / `ING-SRV-AUDITORIA` con backoff. Toda respuesta 2xx se valida contra el tipo generado: si no cumple, fallo cerrado `ING-SRV-FORMA` |
| Duplicados | `23505` (rpc) o `409` (api) en el reporte se confirman consultando `v_mis_reportes`: reintentar nunca crea dos reportes |
| Límite de ingesta (DA-08) | la base rechaza con P0001 `limite_ingesta:` (`details` JSON con `eje`, `ventana_minutos`, `maximo`) y la API con 429 `limite_ingesta` + `Retry-After`. La web lo tipa como `limite`: la entrada queda `pendiente` hasta `proximo_intento_en = ahora + esperaTrasLimite` (`Retry-After` en `api`, `ventana_minutos` en `rpc`; respaldo 60 min; acotado a 5 min..24 h), sin backoff exponencial; `online`, `focus` y «Reintentar» no la adelantan y la cola sigue con las demás. El recibo y `qx-cola-pendientes` muestran un mensaje humano sin eje, máximo ni ventana |
| Errores | `ErrorIngesta` con tipo `red`, `sesion`, `consentimiento`, `validacion`, `servidor` o `limite` y código `ING-{RED\|SES\|CON\|VAL\|SRV\|LIM}[-detalle]` (`ING-LIM-429`, `ING-LIM-P0001`, `ING-VAL-RECIBO`, `ING-VAL-ORIGINAL`, `ING-VAL-RUTA`, `ING-VAL-RUTA-AJENA`, `ING-SRV-STORAGE`, `ING-SRV-AUDITORIA`, `ING-SRV-FORMA`); reintentables `red`, `sesion` y `servidor`; la entrada conserva estado, intentos y último código |
| Concurrencia | procesamiento serializado por instancia y exclusivo entre pestañas con Web Locks; `BroadcastChannel('qtpillo-cola')` avisa a las demás pestañas |
| Qué ve el ciudadano | recibo «enviado» con estado y `recibido_en` de la base, o «guardado en el dispositivo» con la cola visible también en `/mis-reportes`. Los tiempos del dispositivo son señales, nunca hechos del servidor |
| Descartar del dispositivo | las capturas que no pueden enviarse desde la sesión actual (de otra sesión, `COL-UID`, o en error definitivo) se listan en `qx-cola-pendientes` con «Descartar del dispositivo» y confirmación: la foto no se envió y se borra del teléfono. El borrado usa el cerrojo de envíos y responde `ocupada` si otra ejecución lo tiene. Una entrada en espera por `limite` sigue pendiente: no se lista para descartar |
| Retención en el dispositivo | `PLAZO_RETENCION_DISPOSITIVO_DIAS = 7` (`servicios/retencion-cola.ts`, `purgarVencidasEn`): las capturas bloqueadas con más de 7 días desde la captura se purgan y la UI avisa cuántas borró. Las pendientes vigentes de la sesión actual nunca se purgan. Minimización y retención de la Ley 1581/2012: cada entrada guarda originales JPEG, ubicación, huella del dispositivo y recibos |
| Purga al arrancar (DA-32) | `PurgaColaArranqueService` corre por `provideAppInitializer` en `app.config.ts`: espera `SesionService.listo()` **sin crear sesión** y purga con la misma lógica; sin IndexedDB no hace nada; `qx-cola-pendientes` suma las purgadas al aviso |
| Cerrar sesión | `SalidaSesionService.cerrarSesion()` pregunta si el dispositivo guarda capturas de ese `uid` sin enviar: seguir en la sesión, salir y enviarlas después, o descartarlas y salir |

## 7. Estado en vivo

| mecanismo | comportamiento |
|---|---|
| Realtime | `RealtimeService.observarMisReportes(uid, recargar)` abre `postgres_changes` sobre `public.reportes` con `autor_id=eq.<uid>`; la RLS de la tabla se aplica al suscriptor. Requiere `public.reportes` en la publicación `supabase_realtime` |
| Sondeo de respaldo | si el canal no llega a `SUBSCRIBED` en 8 s o cae, recarga cada `PUBLIC_POLLING_MS` (por defecto 30 000 ms) |
| Visible | `data-modo` y el texto «En vivo» o «Actualización periódica» en `/mis-reportes`; también recarga al volver a la pestaña y tras un envío de la cola |
| Backoffice | la bandeja sondea cada `PUBLIC_POLLING_MS` conservando la selección; las vistas «en vivo» de `/backoffice/metricas` se consultan bajo demanda y solo con origen `real` |
| Línea de tiempo | solo siete acciones de custodia en lista blanca (`reporte_creado`, `evidencia_recibida`, `analisis_encolado`, `analisis_iniciado`, `analisis_completado`, `estado_cambiado`, `decision_registrada`); el payload se descarta salvo `de`/`a` traducidos por el enum |
| Evidencia | `e2e/realtime.spec.ts` comprueba que la decisión del validador llega a la sesión del autor antes del intervalo de sondeo, sobre un expediente designado con `QX_E2E_REPORTE_EN_REVISION` |

## 8. Backoffice y reglas de decisión

| pantalla | reglas |
|---|---|
| Bandeja | conteos por estado como filtros (`en_revision` por defecto), búsqueda por expediente, orden por antigüedad, páginas de 25; banda de score con etiqueta y número, `revision_sugerida`; filas navegables con ↑/↓, j/k, Inicio/Fin y Enter |
| Visor de evidencia | pestaña **redactada por defecto**. Cada derivada se descarga de `evidencias-derivadas` con el JWT como `blob:` solo después de `registrar_acceso_evidencia(p_evidencia_id, 'consulta')`, que deja `evidencia_accedida` en la cadena y una fila en `auditoria_log`; si el registro falla, la imagen no se pide y el visor muestra `EXP-ACCESO`. El **mapa forense** (opacidad) se descarga la primera vez que se abre su pestaña (N-04: accesos al cargar = número de redactadas; abrir el mapa suma uno; reabrirlo no suma). La pestaña **original** está deshabilitada para el validador («requiere la API de custodia y es solo administración con motivo») y habilitada solo para el administrador con `PUBLIC_API_URL`: `motivo-original.component.ts` pide uno de los tres motivos del contrato y confirmación; `EvidenciaOriginalService.abrirOriginal` llama a `GET /v1/evidencias/{id}/url?motivo=` (`url_evidencia.v1`, exige `original === true` y la misma `evidencia_id`), descarga la URL firmada a un `blob:` que se revoca en `min(ttl_segundos, expira_en − ahora)`, al cambiar de pestaña o de evidencia y al salir; nunca se guarda. 403 → `API-ACCESO`, 404 → `API-SIN-EVIDENCIA`, 422 → `API-MOTIVO`, vencimiento → `API-VENCIDO`. **El original nunca se pide por Storage desde el front**. Overlays en `<canvas>` desde `evidencias.detecciones` y `vehiculos_reporte.bbox`, `[x, y, ancho, alto]` normalizadas (`detecciones.v1`, DA-33) |
| Score card | `antifraude.scores.score_card` validado como `score_card.v3`; pie `Σ contribución = score bruto` con la tolerancia 0,05 del trigger; señales omitidas y vetos visibles |
| Propuestas | VLM, motor de reglas y NeuroCNT con soportes normativos (política `neurocnt_lectura`: validador y administrador no anónimos; si la lectura falla, aviso) y enlaces solo `https://`; texto «La IA propone… Confirma o corrige», guardrails visibles y «Regla sin cotejar» persistente |
| Cadena | `custodia_eventos` con la integridad de `verificar_cadena()`, sellos y firma leída de la base (`custodia_eventos.firma`, `clave_firma_id`): cada evento dice «firmado» o «sin firma» y el resumen «Sin firma» cuando ninguno lo está; la actividad de `auditoria_log` va aparte y sin hash. Tras una decisión por la API, la respuesta `decision_registrada.v1` se muestra como `evento-custodia-inmediato` (firma y sello) hasta que la recarga trae el evento desde la base, que es la fuente |
| Decisión | cuatro acciones con el mismo peso visual (aprobar, rechazar, devolver, duplicado). Aprobar exige código, literal si el código los tiene y la casilla «Confirmo el código y el literal»; rechazar y devolver exigen categoría; duplicado exige el expediente original; motivo de 10 a 2000 caracteres; `score_id = reportes.score_vigente_id`. Diálogo de confirmación con resumen y registro por `PUERTO_DECISION` (DA-22): `api` (predeterminado con `PUBLIC_API_URL`) envía `decision_solicitud.v1` a `POST /v1/reportes/{id}/decisiones`, la API la registra, firma con Ed25519 y solicita el sello (DA-36), y la pantalla muestra `firma.estado` y `sello.estado`; `insert` intenta el INSERT directo con el JWT, marcaría la decisión con `aviso-sin-firma` y, como la base no concede INSERT sobre `decisiones` a las sesiones, termina en `DEC-SOLO-API`. Errores traducidos a `DEC-*`: `DEC-ROL` (42501 de una política RLS), `DEC-SOLO-API` (42501 por privilegio: el INSERT directo de `decisiones` está revocado a las sesiones, migración 50 `decisiones_solo_api`, PostgREST responde 403 con `code` `42501` «permission denied for table decisiones» y el entorno solo decide por la API), `DEC-AUTOR`, `DEC-SIN-REPORTE`, `DEC-ESTADO`, `DEC-SCORE`, `DEC-CONTRATO`, `DEC-SESION`, `DEC-SERVIDOR`, `DEC-FORMA` (respuesta de la API que no cumple el contrato o no corresponde al reporte y la acción), `DEC-RED` (con `api` no afirma que la decisión no se registró, porque el corte puede llegar después del registro: pide recargar el expediente antes de repetirla), `DEC-SIN-API` |
| Estados | solo una fila nueva en `decisiones`, que la API inserta con `registrar_decision_api()`, mueve el reporte (trigger `decisiones_aplicar`, que valida rol, autoría y estado); el front nunca hace UPDATE de `reportes.estado` |
| Métricas (DA-09 a DA-12) | última corrida de evaluación por **origen explícito** (`real` por defecto; `simulado` con aviso global, sufijo en cada título y badge `aviso-simulado` en cada tarjeta, gráfica y fila; nunca mezclados: al cambiar el origen se vacía lo mostrado y se descartan filas de otro origen) y partición; cada porcentaje con su `n` («83,3 % (n = 60)»; `null` → «No calculable (n = …)»); comparación con `metas_reto` vigente validada con `metas_reto.v1` (`cumple`, `no_cumple`, `sin_dato`, `sin_meta`; metas inválidas o duplicadas → aviso); evolución por corrida con la meta como línea de referencia; vistas en vivo solo con `real`; sin filas, estado vacío y nunca ceros. Corridas solo para el administrador: archivo JSON ≤ 256 KiB validado contra `evaluacion_corrida.v1` y su coherencia (espejo de `incoherencias_evaluacion`, tolerancia 0,0005) en el navegador, **una sola** llamada idempotente a `registrar_evaluacion_corrida()` que distingue «ya existía», y retiro con motivo (1..200) por `retirar_evaluacion_corrida()`. Códigos `MET-*` |
| Mapa de calor y series (DA-13 a DA-15) | solo validador y administrador. Filtros validados en el cliente (ciudad DANE con límite, fechas en America/Bogota, desde ≤ hasta, ≤ 366 días, celda ∈ {250, 500, 1000, 2000}, estados del enum, forma de los códigos) y otra vez en la base; botón bloqueado si hay error. `mapa_calor_reportes()` devuelve celdas hexagonales agregadas y `meta.k_minimo` (≥ 5), visible con cada resultado junto con el aviso de celdas suprimidas; la respuesta se verifica en forma (claves exactas, `n ≥ k_minimo`, Σ n coherente) y falla cerrada con `MAP-FORMA`. El polígono de `ciudades.limite` y las celdas se registran en ECharts como **objeto** GeoJSON, sin teselas, puntos ni coordenadas individuales; tabla accesible junto al mapa. Serie de `serie_reportes()` por día o semana agrupada por estado o código, con tabla. Códigos `MAP-ROL`, `MAP-RANGO`, `MAP-CELDA`, `MAP-SIN-LIMITE`, `MAP-CIUDAD`, `MAP-GRANULARIDAD`, `MAP-FORMA`, `MAP-RED`, `MAP-DESC` |
| Administración (DA-17) | shell con ocho secciones en rutas hijas; toda escritura pasa por `qx-dialogo-confirmacion`. Catálogos (`vigente`/`verificado`) y roles de `perfiles` (nadie cambia su propio rol) por UPDATE del campo editado. Perfiles de ejecución: borrador con `antifraude.crear_borrador_perfil()` (clave `perfil-AAAA-MM-vN`, cuatro configuraciones «igual que el vigente» o una versión concreta, notas) y «Publicar como vigente» con `antifraude.publicar_perfil()`, **una sola llamada atómica**; nunca se edita ni retira un perfil desde la web. Configuraciones: las ocho claves validadas con su JSON Schema en el navegador, metas duplicadas, diff con JSON Pointer y aviso si `mapa_calor.k_minimo < 5`, después `publicar_configuracion()`. Clientes de integración: scopes del CHECK (`datos_personales:leer` nunca por defecto y con advertencia), api key mostrada **una sola vez** en `qx-clave-emitida` (solo en un signal de la vista; nunca se registra, persiste ni anuncia) con casilla «La guardé»; rotar y activar con confirmación. Claves de firma: solo la pública (32 bytes crudos o SPKI de 44), huella calculada en el navegador, una privada se rechaza sin enviarse. Simulación: corridas `pendiente` del worker y `reservar_analisis_simulacion()` con aviso de que se procesarán como simuladas. Auditoría: `SELECT` fijo sin `ip`, `user_agent`, `actor_id` ni `detalle`, filtros de acción, actor, resultado y rango ≤ 31 días, 50 por página. Errores `ADM-*` |
| Placas y autor | placa en claro solo en el backoffice (`qx-plate-tag`), «— ilegible —» cuando corresponde; el autor se muestra como «ciudadano» y su id no sale del servicio |
| Atajos | `?` abre la ayuda; expediente: `a`, `r`, `d`, `u` preparan la acción y `b` vuelve a la bandeja |

## 9. Verificación pública

| aspecto | regla |
|---|---|
| Rutas | `/verificar` es `BuscarComponent`: número o enlace pegado y lector QR opcional. `/verificar/:expediente` es `ExpedientePublicoComponent` con `data.layout = 'documento'`: el layout raíz no pinta cabecera, navegación ni pie y conserva un único `router-outlet` |
| Consulta | `rpc('verificar_expediente')` con la clave anon, sin crear sesión; el número se normaliza y se valida con `^QTP-\d{4}-\d{6}$` antes de consultar |
| Estados | `valido`, `no_encontrado`, `formato_invalido`, `sin_conexion`, `sin_configurar`, `respuesta_invalida` y `error`; códigos de soporte `VER-RED` (sin conexión), `VER-SRV` (error) y `VER-FORMA` (respuesta inválida) |
| Fallo cerrado | `esVerificacionExpediente` exige las claves exactas del contrato de `verificar_expediente()` en todos los niveles: una clave no declarada o faltante invalida la respuesta completa y no se pinta nada, así un dato personal añadido por error nunca llega a la pantalla |
| Presentación | documento de diseno-marca §8.3: resultado íntegra/rota arriba; expediente, evidencias, cadena, sellos y firma («pendiente» si no existen); hashes truncados con copia; instantes al minuto en hora de Colombia; `decision_final_en` al día tal como llega de la base (fecha en `America/Bogota`) |
| Privacidad | sin datos personales ni `actor_id`, placas, ubicación o URLs; el documento lo declara |
| No encontrado | `null` de la base → `no_encontrado`, sin distinguir «no existe» de «sin permiso»: la página no sirve de oráculo |
| QR | QR del enlace generado en el cliente. El lector existe solo con `BarcodeDetector` (`qr_code`) y `getUserMedia`: extrae únicamente un número `^QTP-\d{4}-\d{6}$`, nunca sigue el enlace leído y no ofrece selector de archivos |
| Imprimir | «Imprimir o guardar PDF» con `window.print()`; `@media print` oculta las acciones |
| Pruebas | `verificacion.logica.spec.ts`, `verificacion.service.spec.ts`, `qr.service.spec.ts`, specs de componentes y `e2e/verificacion.spec.ts` (documento interceptado, cadena rota, `null`, respuesta con claves extra y ausencia de vocabulario de datos personales) |

## 10. Seguridad del cliente, CSP y guarda de entorno

| regla | cómo se cumple |
|---|---|
| Solo clave anon/publishable | `SupabaseService` recibe URL y clave pública; nunca `service_role`, contraseñas de roles de servicio ni conexiones SQL. La API de custodia recibe el JWT de la sesión como Bearer, nunca la clave anon. Gate: `grep -RIn "service_role" apps/web/src` vacío |
| Sin `http://` | todo origen de `src/index.html` es `https://` o `wss://`. La API local (`http://localhost` o `http://127.0.0.1`) entra solo en `src/index.desarrollo.html`, el índice generado de la configuración `development` (DA-30). Gates: `grep -RIn "http://" apps/web/src \| grep -v "localhost\|127.0.0.1"` y `grep -c "http://" apps/web/src/index.html` vacíos |
| La RLS es la barrera | guards y botones ocultos no son autorización; la base vuelve a comprobar el rol en cada RPC de métricas, mapa y administración |
| Minimización | el ciudadano nunca ve score, señales, pesos, umbrales ni payload de custodia; `descartado` se presenta neutro («No verificable»); placas enmascaradas fuera del backoffice; la placa de pico y placa no toca almacenamiento, URL, logs ni red; el mapa de calor no recibe coordenadas individuales; la auditoría no pide `ip`, `user_agent`, `actor_id` ni `detalle`; la api key de un cliente de integración vive solo en la vista que la emite |
| Originales | nunca se piden por Storage desde el front; ver el original exige la API con `registrar_acceso_evidencia()`, un motivo y el rol administrador; el `blob:` se revoca según `ttl_segundos` |
| Derivadas | `descargarDerivadaRegistrada()` (`compartido/clientes/acceso-evidencia.ts`): primero `registrar_acceso_evidencia()` con el motivo `consulta`; después Storage con la ruta que devuelve la base, nunca del bucket de originales. La usan el expediente (validador y administrador, `EXP-ACCESO` si falla) y `/mis-reportes/:id` (el autor sobre sus derivadas; sin imagen si falla) |
| Contratos | las respuestas de la API se comprueban contra los tipos generados (`recibo_original.v1`, `reporte_creado.v1`, `url_evidencia.v1`, `decision_registrada.v1`) y las entradas del administrador contra los JSON Schema en el navegador (`compartido/contratos`): una forma inesperada es fallo cerrado (`ING-SRV-FORMA`, `API-FORMA`, `DEC-FORMA`, `MET-CONTRATO`, `MAP-FORMA`, `ADM-CONTRATO`) |
| Almacenamiento local | `localStorage`: consentimiento, tema y la sesión de Supabase; IndexedDB: cola sin confirmar (con nombres de objeto y recibos), con descarte manual y purga a los 7 días (§6). Nada más |
| CSP | `<meta http-equiv="Content-Security-Policy">` en `src/index.html`: `default-src 'self'`; `script-src 'self'`; `connect-src 'self' https://*.supabase.co wss://*.supabase.co`; `img-src 'self' blob: data: https://*.supabase.co`; `font-src https://fonts.gstatic.com`; `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`; `object-src 'none'`; `base-uri 'self'`; `form-action 'self'`. Con `PUBLIC_API_URL` `https://`, su origen debe añadirse a `connect-src`. Con CAPTCHA activo, `https://challenges.cloudflare.com` entra en `script-src` y `frame-src`; sin clave no debe estar. Lo que una meta no admite (`frame-ancestors`, HSTS) va en las cabeceras del hosting |
| Sin código inline ni `eval` | `script-src` nunca lleva `'unsafe-inline'`, `'unsafe-eval'` ni hashes de manejadores. El build de producción usa `optimization.styles: { minify: true, inlineCritical: false }` y `fonts: { inline: false }`: el inlining de CSS crítico emite `<link media="print" onload="this.media='all'">`, la CSP bloquea ese manejador y la hoja global no se aplicaría en pantalla. `dist/web/browser/index.html` solo lleva `<link rel="stylesheet">` y `<script type="module" src>`; lo vigila `e2e/produccion.spec.ts`. ECharts recibe GeoJSON como objeto y `@cfworker/json-schema` no compila código |
| Guarda de entorno | `scripts/generar-environment.mjs` escribe `src/environments/environment*.ts` y `src/index.desarrollo.html` (ignorados por git). Precedencia única, compartida con `scripts/servir-dist.mjs`: la variable del proceso manda sobre `apps/web/.env` aunque esté vacía (`PUBLIC_API_URL= pnpm --filter web check` aísla un gate); sin ella, el valor de `.env`; vacío en ambos, el predeterminado. Termina con exit 1 si: una variable `PUBLIC_*` tiene nombre de secreto (`SERVICE_ROLE`, `DB_URL`, `SECRET`, `PRIVATE`); `PUBLIC_SUPABASE_URL` no es `https://`; `PUBLIC_SUPABASE_ANON_KEY` no es pública (debe ser `sb_publishable_…` o un JWT cuyo payload decodificado trae `role = anon`; `sb_secret_…`, otro rol o un formato desconocido fallan); un adaptador no está en su lista (`rpc`/`api`; `insert`/`api`); `PUBLIC_DECISION_ADAPTADOR=api` explícito sin `PUBLIC_API_URL`; el sondeo es menor de 1000 ms; `src/index.html` contiene `http://` o `unsafe-eval`; `PUBLIC_API_URL` es `https://` sin su origen en `connect-src` (el mensaje indica cuál añadir) o es loopback en un build de producción (`--produccion`, DA-30); proveedor y clave de CAPTCHA no van juntos o la CSP no coincide con ellos (origen presente sin clave o clave sin origen). `PUBLIC_DECISION_ADAPTADOR` sin definir toma `api` cuando hay `PUBLIC_API_URL` y, sin ella, cae en `insert` con aviso para que CI siga en verde |
| Sin entorno | la app arranca con `SupabaseService.configurado = false` y muestra estados vacíos honestos, nunca datos de relleno; sin `PUBLIC_API_URL`, `ApiCustodiaCliente.configurado = false` y la pestaña «original» y el camino `api` de decisiones quedan deshabilitados con aviso |
| Markdown | `qx-markdown` renderiza el aviso legal sin `innerHTML` |
| Enlaces externos | solo `https://` con host (`esEnlaceSeguro`, `markdown-seguro.component.ts`) y `rel="noopener noreferrer"`: en el aviso legal y en los soportes normativos del expediente; cualquier otro esquema queda como texto |

### Cabeceras HTTP del hosting

La meta CSP no admite `frame-ancestors` ni puede fijar HSTS. El hosting de producción envía con cada respuesta las cabeceras de [`apps/web/scripts/cabeceras-hosting.mjs`](../../apps/web/scripts/cabeceras-hosting.mjs), la misma fuente que usa el servidor del gate `e2e:produccion`. Para el proyecto `<ref>`:

```http
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' blob: data: https://<ref>.supabase.co; connect-src 'self' https://<ref>.supabase.co wss://<ref>.supabase.co; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
Strict-Transport-Security: max-age=63072000; includeSubDomains
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Permissions-Policy: camera=(self), geolocation=(self), microphone=(), payment=(), usb=()
```

| cabecera | por qué |
|---|---|
| CSP por cabecera | añade `frame-ancestors 'none'` (nadie enmarca el backoffice para inducir una decisión) y limita `connect-src` e `img-src` al host exacto del proyecto en lugar de `*.supabase.co`. El navegador aplica las dos CSP a la vez, así que manda la más estricta. Con `PUBLIC_API_URL`, su origen se añade a `connect-src`; con CAPTCHA, el del proveedor a `script-src` y `frame-src` |
| `Strict-Transport-Security` | dos años con subdominios: solo HTTPS después de la primera visita |
| `X-Content-Type-Options` | sin interpretación de tipos MIME |
| `Referrer-Policy: no-referrer` | los identificadores de reporte y expediente de la URL no salen hacia terceros |
| `Permissions-Policy` | cámara y ubicación solo para el propio origen; micrófono, pagos y USB desactivados |

Comprobación tras desplegar: `curl -sI https://<host>/ | grep -Ei "content-security|strict-transport|x-content|referrer|permissions"`.

### Sesiones anónimas y CAPTCHA (DA-19)

Las sesiones anónimas se crean solo cuando `/reportar`, `/mis-reportes` o `/mis-reportes/:id` las necesitan. Dos frenos: la cuota de Supabase (30 inicios por hora por IP) y el CAPTCHA de Auth, que la web integra por un puerto:

| pieza | regla |
|---|---|
| Puerto | `PUERTO_CAPTCHA` (`compartido/captcha`): `PuertoCaptcha { activo; obtenerToken(accion, contenedor); reiniciar() }` con acciones `anonimo`, `otp`, `verificar` y `contrasena`. La factoría pura `elegirPuertoCaptcha` devuelve el adaptador Turnstile **solo** con `PUBLIC_CAPTCHA_PROVEEDOR=turnstile` y `PUBLIC_CAPTCHA_SITE_KEY`; en cualquier otro caso, el nulo (`activo = false`, token `null`, sin DOM ni red) |
| Turnstile | la primera llamada a `obtenerToken` añade por DOM `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit` (nunca al arrancar) y renderiza el widget `interaction-only` con la acción; token de un uso; 15 s sin script → `CAP-CARGA` (el siguiente intento recarga); fallo, vencimiento o tiempo agotado → `CAP-FALLO`; `captcha_failed` de Auth → `CAP-RECHAZADO` |
| Puntos de uso | `/reportar`, `/mis-reportes`, `/mis-reportes/:id`: acción `anonimo` solo sin sesión persistida, antes de `asegurarSesion(token)`; `/entrar`: `contrasena` y `otp`; `/mi-cuenta` y el código de `qx-vincular-correo`: `otp` y `verificar`. `updateUser` no lleva token. `SesionService` añade `options.captchaToken` solo cuando recibe uno |
| Sin clave | ningún `<script>` ni `<iframe>` de terceros, ningún `captchaToken` y `src/index.html` **sin** el origen del proveedor. `qx-captcha` queda vacío y sin ARIA |
| CSP | con clave, `https://challenges.cloudflare.com` debe estar en `script-src` y `frame-src` de la meta y de las cabeceras del hosting; `ORIGENES_CAPTCHA` de `captcha.logica.ts` es copia verificada de la lista de `generar-environment.mjs`, que termina con exit 1 si clave y CSP no van juntas |
| Activación | acción de la persona responsable del proyecto: Attack Protection → CAPTCHA → Turnstile con la clave secreta en Auth de Supabase; proveedor y clave pública en `apps/web/.env`; el origen en la CSP ([`instalacion.md`](../instalacion.md) §6). La clave secreta nunca entra en la web |

## 11. Accesibilidad y contraste

| requisito | cómo se cumple |
|---|---|
| Idioma | `lang="es-CO"`; fechas y moneda con formato es-CO |
| Objetivo táctil | 44 × 44 px en PWA y verificación; disparador de 72 px |
| Foco | `--qx-focus-ring` siempre visible |
| Movimiento | `prefers-reduced-motion` desactiva animaciones (el patrón de convergencia no anima; ECharts recibe `animation` según la preferencia) |
| Teclado | bandeja, pestañas del recorrido, secciones de administración y diálogos operables con teclado; anuncios con `LiveAnnouncer` |
| Gráficas | `qx-grafica` es `role="img"` con `aria-label` en español (el resumen de la gráfica, impuesto sobre el texto automático de ECharts), `aria.decal` para no depender del color, y cada gráfica proyecta una `qx-tabla-datos` accesible («Ver como tabla») con los mismos datos en es-CO; el mapa de calor tiene su tabla de celdas |
| Contraste de tokens | `scripts/auditar-contraste.mjs` mide 38 pares WCAG 2.1 (estado sobre su `-bg`, `--qx-bg` y `--qx-bg-subtle`; texto secundario y enlaces) en claro y oscuro, exige ≥ 4,5:1 y que el bloque `@media (prefers-color-scheme: dark)` coincida con `[data-theme="dark"]`. Corre en `pnpm --filter web check` |
| Axe | los e2e ejecutan `@axe-core/playwright` por pantalla y fallan con violaciones serias o críticas, en claro y oscuro |
| Tema | claro, oscuro o sistema; `TemaService` guarda la elección en `localStorage['qtpillo.tema']` y aplica `data-theme`; las gráficas releen la paleta cuando el tema efectivo cambia |

## 12. PWA

| pieza | estado |
|---|---|
| Manifest | `src/manifest.webmanifest` de diseno-marca §6.3: `id` `/`, `start_url` y `scope` `/` (un solo origen; en la superficie del backoffice `/` lleva a `/entrar`), `display` `standalone` con `display_override` `["standalone", "minimal-ui"]`, `lang` `es-CO`, `theme_color` y `background_color` `#211C33` (`color.brand.dark` de `quipux-tokens.json`), `categories` `government` y `utilities`, `screenshots` `narrow` (`/capturas/portada-movil.png`, 1080×1920) y `wide` (`/capturas/escritorio.png`, 1920×1080) y `shortcuts` Reportar (`/reportar`), Mis reportes (`/mis-reportes`) y Verificar (`/verificar`) con íconos de 96 px. Los atajos abren rutas sin guard: la sesión anónima se crea bajo demanda como en la navegación normal y `/verificar` no la pide. Sin `share_target` ni push |
| Gate del manifest | `scripts/verificar-manifest.mjs`, en `check` tras `comparar-tokens`, sin dependencias: exige `id`, `start_url` y `scope` `/`, `display` `standalone`, `display_override` `["standalone", "minimal-ui"]`, `lang` `es-CO`, `name` y `short_name`, `theme_color` igual a `color.brand.dark`; íconos 192 y 512 de propósito `any` y uno `maskable`; al menos un screenshot `narrow` vertical y uno `wide` horizontal entre 320 y 3840 px con relación ≤ 2,3; exactamente los atajos `/reportar`, `/mis-reportes` y `/verificar`, cada uno con nombre e ícono de 96×96, y ausencia de `share_target`. Cada imagen tiene que existir en `public/` y medir lo que declara: el script lee el ancho y el alto del bloque IHDR del PNG. Cualquier incumplimiento termina con exit 1 y una línea por causa |
| Íconos | `public/icons/`: isologo SVG **provisional** y PNG 180, 192, 512 y maskable, y `atajo-reportar-96.png`, `atajo-reportes-96.png` y `atajo-verificar-96.png` (glifos Lucide de la navegación en blanco sobre `brand.dark`, dentro de la zona segura del 60 %), generados con `pnpm --filter web iconos`, que toma los colores de `packages/contracts/design/quipux-tokens.json` |
| Capturas | `public/capturas/*.png` commiteadas, reales: `pnpm --filter web capturas` sirve `dist/web/browser` con `servir-dist.mjs` y fotografía la portada con Playwright headless (tema claro, movimiento reducido, sin service worker, solo 127.0.0.1 y Google Fonts) y las recomprime con paleta hasta ≤ 300 kB. Se regeneran, y se vuelve a construir, cuando cambian la portada, la cabecera, la navegación o los colores |
| Aviso de instalación (DA-44) | `compartido/pwa`: `beforeinstallprompt` se guarda desde un `provideAppInitializer` con `preventDefault()`; `qx-aviso-instalacion` aparece solo tras la primera interacción (segunda navegación o primer `pointerdown`), nunca instalada (`display-mode: standalone`, `navigator.standalone`) ni con un descarte de menos de 14 días, y en Chromium solo con el evento. «Instalar» abre el diálogo nativo una vez; en iOS Safari «Cómo instalar» despliega una hoja de tres pasos (Compartir → Añadir a pantalla de inicio → Añadir). Sin red ni telemetría: la única escritura es `localStorage['qtpillo.pwa.instalacion'] = { descartado_en }` |
| Versión nueva (DA-45) | `ActualizacionPwaService` sobre `SwUpdate`: `VERSION_READY` muestra `qx-aviso-actualizacion`; «Actualizar ahora» llama a `activateUpdate()` y recarga, «Después» lo oculta hasta la siguiente versión; `VERSION_INSTALLATION_FAILED` no pinta nada. `checkForUpdate()` cada 6 h y al volver a primer plano si pasaron 6 h; nada sin service worker ni en desarrollo |
| Momento de los avisos | Bajo `<main>` y antes del pie, dentro de un `@defer` (fuera del bundle inicial); fijos sobre la navegación inferior en móvil sin taparla. No se pintan en modo documento ni en `/reportar`: una recarga cerraría la cámara o perdería fotos aún no guardadas, así que esperan a que la persona salga del flujo. Se anuncian como `role="status"` sin robar el foco |
| Service worker | ngsw solo en producción (`!isDevMode()`), registro `registerWhenStable:30000`; grupo `app` en prefetch (index, manifest, CSS, JS, íconos) y `assets` en lazy |
| Catálogo sin conexión (DA-32) | `dataGroups` `catalogos-publicos` en `ngsw-config.json`: solo las ocho tablas públicas del catálogo por PostgREST (`infracciones`, `infraccion_literales`, `parametros_anuales`, `valores_comparendo`, `ciudades`, `reglas_pico_placa`, `dias_no_habiles`, `avisos_legales`) con estrategia `freshness`, `timeout` 4 s, `maxAge` 7 d y `maxSize` 40. Nunca RPC, vistas `v_*`, Auth, Storage, Realtime, `configuraciones`, tablas del expediente ni la API de custodia. `scripts/verificar-ngsw.mjs` aplica una lista blanca a `dist/web/browser/ngsw.json`, con las RegExp tal como las compila el Generator de `@angular/service-worker` y las usa el worker (sin anclar): falla si hay cualquier `dataGroup` distinto de `catalogos-publicos`, si el grupo no tiene exactamente un patrón por tabla, si algún patrón casa con una URL fuera de las ocho tablas (otra tabla, RPC, vistas, raíz de PostgREST, GraphQL, Storage incluido `render`, Functions, Auth, Realtime, otro host, `http://`, la API) o con cualquier tabla o vista declarada en `supabase/migrations` que no sea del catálogo, y si un `assetGroup` declara URLs externas; corre en `check` tras el build |
| Datos personales sin conexión | la cola de reportes vive en IndexedDB, no en el service worker; nada personal se cachea |
| No verificado | instalación real con el diálogo nativo en Android y con «Añadir a pantalla de inicio» en iOS (headless no emite `beforeinstallprompt`; prueba manual) y Lighthouse, opcional y manual; blobs en IndexedDB en Safari iOS anterior a 14 |

## 13. Pruebas

| nivel | qué cubre | comando |
|---|---|---|
| Scripts | guardas de entorno (API, índice de desarrollo, CAPTCHA, decisión, clave anon, precedencia del entorno, producción con loopback), construir, contraste WCAG, marca de fallo, guarda de Node, cabeceras de hosting, chunks lazy, umbrales de cobertura (también patrones y capas sin archivos), lista blanca del manifiesto ngsw con el Generator real, comparación de tokens y manifest de la PWA (el vigente pasa; cada campo fijo, `theme_color`, `share_target`, ícono o captura inexistente o con dimensión falsa y atajo desconocido, repetido o sin ícono de 96 salen con exit 1 y su causa) (`node --test` de los siete `scripts/*.test.mjs`) | incluido en `pnpm --filter web check` |
| Unitarias | lógica pura y componentes: PWA instalable (plataforma, descarte, decisión del aviso, evento de instalación, versión nueva del service worker, avisos y su montaje), estados, hashes, tap e imagen, cola offline (descarte, purga por plazo y al arrancar, límite de ingesta, salida de sesión, almacén con nombres y recibos), ingesta `rpc` y `api`, registro de acceso a derivadas, cliente y lógica de la API de custodia, pico y placa, valores, línea de tiempo, score card, visor (original con motivo, mapa a demanda), cadena con firma, propuestas, decisión (puerto y adaptadores `insert` y `api`), métricas (lógica, servicio, componentes, ingreso de corridas), mapa de calor y series, administración (ocho secciones, lógicas, servicios), cuenta ciudadana, código y transición de sesión, CAPTCHA (puerto, adaptadores, componente), gráficas (tema, `qx-grafica`, tabla), validador de JSON Schema, guardas de respuesta de la API atadas a los esquemas y ejemplos de `packages/contracts`, acceso, sesión, guard, markdown, QR, placa, verificación pública | `pnpm --filter web test` (Vitest vía `ng test`, jsdom) |
| Tipos de los specs | `check` compila con `tsconfig.app.json`; los specs se comprueban aparte | desde `apps/web`: `node node_modules/typescript/bin/tsc -p tsconfig.spec.json --noEmit` |
| Cobertura (DA-31) | `ng test --coverage` mide sobre todos los `.ts` de `src/app` sin specs ni fixtures y `scripts/umbral-cobertura.mjs` aplica `scripts/umbrales-cobertura.json` por capas: `global` (líneas de `src/app`), `cola`, `captura` y `administracion` (agregadas) y `logica_pura_nueva` (por archivo), cada una con su umbral del JSON y nunca por debajo de los pisos de DA-31 (75 %, 80 %, 80 %, 80 % y 95 %). Una capa sin archivos, o un patrón que no casa con ninguno, falla salvo `permitir_sin_archivos`. Frente a `origin/development` (o `HEAD`) los umbrales solo suben, y ninguna capa pierde patrones, cambia de modo ni pasa a admitir quedarse sin archivos | desde `apps/web`: `node node_modules/@angular/cli/bin/ng.js test --coverage && node scripts/umbral-cobertura.mjs [--capa <nombre>]` |
| Gate de producción | `e2e/produccion.spec.ts` y `e2e/pwa.spec.ts` contra `dist/web/browser` servido por `scripts/servir-dist.mjs` (127.0.0.1:4321, cabeceras de hosting, fallback SPA), 40 pruebas en escritorio y móvil: `/`, `/infracciones`, `/verificar` y `/mi-cuenta` sin sesión (hoja global aplicada bajo la CSP, `font-family` con Lato y fondo `--qx-bg`, index sin manejadores `on*` ni `<script>` inline, cero violaciones CSP en consola, axe sin violaciones serias en claro y oscuro); `/mi-cuenta` sin `POST /auth/v1/signup` ni script del CAPTCHA; `/backoffice/metricas` (estado vacío `real` y gráficas SVG `simulado` sin `canvas`) y `/backoffice/mapa` (GeoJSON objeto, SVG sin `img`, `k_minimo`, solo hosts de Supabase y Google Fonts) con sesión inyectada, solo en escritorio; `/infracciones` sin conexión servida desde el service worker con el `dataGroup` `catalogos-publicos`, solo en móvil; `/manifest.webmanifest` 200 `application/manifest+json` idéntico a `src/` con los campos de instalabilidad y sin `share_target`, `link[rel=manifest]`, íconos, capturas e íconos de atajos 200 `image/png` y `ngsw.json` 200; en móvil, el service worker `ngsw-worker.js` activo tras una visita a `/` y controlando la recarga. `pwa.spec.ts` (grupo A, sin sesión, service worker bloqueado) emite un `beforeinstallprompt` sintético con `prompt()` y `userChoice` contados: la app llama `preventDefault()`, el banner espera al primer `pointerdown` o a la segunda navegación por teclado, «Instalar» llama `prompt()` una vez y lo retira devolviendo el foco a `<main>`; «Ahora no» deja solo `{ descartado_en }` en `qtpillo.pwa.instalacion` y el aviso no vuelve tras recargar, con un descarte de 13 días tampoco y con uno de 15 sí; con el UA de Safari 17.5 en iPhone «Cómo instalar» abre la hoja de tres pasos sin `prompt()`; con `display-mode: standalone` o `navigator.standalone`, sin el evento y en `/reportar` no aparece nada; axe claro y oscuro con el banner y con la hoja abiertos, y ningún host fuera de Supabase y Google Fonts | `pnpm --filter web e2e:produccion`, tras `build` |
| e2e | `e2e/inicio.spec.ts` (portada, tema, sin jerga técnica), `fundamentos.spec.ts` (manifest, tipografía Lato 400/700, 44 px, foco, movimiento reducido, colores solo de tokens), `infracciones.spec.ts` (catálogo, pico y placa sin persistencia, transparencia), `sesion-anonima.spec.ts` (sesión anónima al abrir, aviso una vez, cámara denegada), `captura.spec.ts` (cámara falsa, envío, envío sin red, axe por paso sin enviar), `seguimiento.spec.ts` (sin score, aislamiento entre sesiones), `cuenta.spec.ts` (Auth interceptado: enlace y código, mensajes neutros, pendientes), `acceso.spec.ts` (acceso por rol), `backoffice.spec.ts` (bandeja y redirección de administración), `expediente.spec.ts` (expediente en revisión con fixtures interceptados y sesión inyectada, sin escrituras), `metricas.spec.ts` (sesión sintética y PostgREST interceptado: origen explícito, `simulado` etiquetado, metas, corridas con una sola RPC), `mapa.spec.ts` (filtros, `k_minimo`, supresión, sin teselas; variante real contra Medellín con el validador), `admin.spec.ts` (lecturas reales con la cuenta administradora; escrituras interceptadas salvo `QX_E2E_ESCRITURAS_ADMIN=1`), `api-local.spec.ts` (ingesta con recibos y original con motivo contra `services/api` en `:8000`), `decision-real.spec.ts` y `realtime.spec.ts` (decisión sobre un expediente `en_revision` designado con `QX_E2E_REPORTE_EN_REVISION=id1,id2` y su llegada en vivo al autor), `verificacion.spec.ts` (verificación pública); axe en claro y oscuro | desde `apps/web`, con workers limitados (fila «Memoria y workers») |

| regla | detalle |
|---|---|
| Proyectos Playwright | `escritorio` (Desktop Chrome) y `movil` (Pixel 7), `es-CO`, zona `America/Bogota`; `webServer` exige Node 22, genera el entorno y levanta `ng serve` en 4200 (reutiliza uno existente fuera de CI) |
| Grupos y cuota | Supabase limita los inicios de sesión a 30 por hora por IP, incluidos los anónimos: no más de 3 corridas completas por hora. Los specs se agrupan por lo que consumen y se corren por archivos: **A**, sin inicio de sesión (`inicio`, `infracciones`, `fundamentos`, `verificacion`); **B1**, sesión sintética inyectada con PostgREST o Auth interceptados (`expediente`, `metricas`, `cuenta`, `mapa`, cuya variante real usa al validador) y sesiones anónimas reales (`sesion-anonima`); **B2**, cuentas reales del backoffice (`acceso`, `backoffice`, `admin`) y del ciudadano (`seguimiento`); **C**, `captura` en `movil` con `--workers=1` (crea reportes sintéticos). A, B1 y B2 corren con 2 workers. Aparte, cada uno con su requisito: `api-local` con la API en `:8000`, `produccion` y `pwa` con `e2e:produccion` tras `build`, y `decision-real` y `realtime` con `QX_E2E_REPORTE_EN_REVISION` (`--workers=1`, como máximo dos corridas por tarea) |
| Omisiones declaradas | acceso, backoffice, admin, expediente, metricas, mapa, api-local y decision-real solo en `escritorio`; captura, sesion-anonima y cuenta solo en `movil` con Chromium (cámara falsa; cada corrida de captura crea reportes sintéticos); realtime abre sus propios contextos y corre una vez; el expediente real de `backoffice.spec.ts` se omite si el remoto no tiene expedientes en revisión y lo cubre `expediente.spec.ts`; `decision-real`, `realtime` y la decisión firmada de `api-local` se omiten con motivo sin `QX_E2E_REPORTE_EN_REVISION`; `api-local` se omite sin `PUBLIC_INGESTA_ADAPTADOR=api`, sin la API en marcha o sin credenciales. La verificación pública, la portada y los fundamentos corren en los dos proyectos |
| Cifras vigentes | Fuente única de cifras de la última corrida verde (la bitácora de [`HANDOVER.md`](../HANDOVER.md) remite aquí). Vitest 110 archivos y 1133 pruebas, 0 fallos; cobertura de líneas 88,74 % sobre `src/app` con la configuración del proyecto; capas DA-31: `global` 88,74 %, `cola` 100 %, `captura` 92,48 %, `administracion` 98,05 %, `logica_pura_nueva` ≥ 96,43 % por archivo (16 archivos); `node --test` de los scripts 57 pruebas; e2e en desarrollo por grupos 133 aprobadas, 0 fallos y 2 omitidas con motivo; `e2e:produccion` 40 pruebas: 34 aprobadas y 6 omitidas por proyecto (estable en tres repeticiones de `pwa.spec.ts`); `api-local.spec.ts` 6 pruebas contra la API real; bundle inicial de producción 559,85 kB de JavaScript según `verificar-chunks.mjs` (589,28 kB de «Initial total» en `ng build`) sin `echarts`, `zrender`, `ngx-echarts` ni `@cfworker` |
| Entorno e2e | `apps/web/.env` apuntando a `qtpillo-development` y `.env.web-e2e.local` en la raíz del monorepo con los usuarios `admin@qtpillo.dev`, `validador@qtpillo.dev` y `ciudadano@qtpillo.dev`; los specs leen el archivo dentro del proceso y nunca imprimen credenciales. Sin esos archivos, los specs que los necesitan se omiten. Variables de proceso: `QX_E2E_ESCRITURAS_ADMIN=1` (escrituras reales en `admin.spec.ts`), `QX_E2E_REPORTE_EN_REVISION=<id>[,<id2>]` (expedientes designados; cada id sirve para una sola corrida porque la decisión es irreversible), `QX_E2E_PRODUCCION=1` (equivale a `e2e:produccion`) |
| Memoria y workers | Playwright usa por defecto la mitad de los núcleos lógicos como workers y, con la suite completa, Chromium puede agotar la memoria (`Target crashed`). Correr desde `apps/web` con Node 22 en el PATH: `node scripts/requerir-node.mjs` y después `node node_modules/@playwright/test/cli.js test --workers=2 --reporter=list`, o por grupos pasando los archivos. `pnpm --filter web e2e -- --workers=N` no pasa la opción a Playwright. No correr a la vez `ng serve`, Vitest con cobertura, Playwright y el arnés de PostgreSQL |
| API local en e2e | `api-local.spec.ts` concede el permiso `local-network-access`: Chromium deniega en headless todo `fetch` a una dirección loopback y la web vería la API local como caída (`red`); en un Chrome con interfaz el navegador pregunta una vez y en producción (`https://`) no aplica. `ng serve` lee `src/index.desarrollo.html` al arrancar: tras cambiar `PUBLIC_API_URL` hay que regenerar el entorno y reiniciarlo (el spec parchea la meta CSP del documento si detecta el índice viejo y lo anota) |
| Datos | solo sintéticos: fotos generadas con `sharp`, reportes marcados «e2e sintético», sesiones sintéticas en localStorage y fixtures de PostgREST y de la API; las escrituras reales (captura, `api-local`, `decision-real`, `realtime`, `admin` con `QX_E2E_ESCRITURAS_ADMIN=1`) se declaran en cada spec y se limpian al cerrar el piloto (HANDOVER §4) |
| CI | el job `web` de `.github/workflows/base.yml` (checkout con historial completo) ejecuta `lint`, `check`, `tsc -p tsconfig.spec.json`, la suite con cobertura (`ng test --coverage`) seguida de `umbral-cobertura.mjs` por capas contra la referencia de `origin/development` (DA-31), `build` y el gate `e2e:produccion` (instala Chromium de Playwright), con las acciones fijadas por SHA. La suite e2e no corre en CI porque depende del proyecto remoto, de credenciales y de la cuota de inicios de sesión |
| Unitarias en paralelo | `vitest-base.config.ts` fija `maxWorkers: '25%'`: con un fork por núcleo, jsdom y los polyfills tardan más de 60 s en arrancar bajo carga y Vitest mata el fork. Vitest no escribe `coverage-summary.json` si alguna prueba falla: un caso que monta varias rutas lazy se divide en uno por ruta (`it.each`) para quedar lejos del límite de 5 s también con la instrumentación de cobertura, sin subir tiempos globales |
| Un solo agente compila | `ng build`, `ng test`, `ng serve` y Playwright comparten la caché de Angular, los forks y el puerto 4200: se ejecutan de uno en uno con el candado `apps/web/.gate-lock` (agente, lote, hora); quien lo encuentra ocupado trabaja en lectura o documentación |

## 14. Rendimiento

| medida | valor |
|---|---|
| Presupuestos (`angular.json`, producción) | inicial: aviso 600 kB, error 1 MB; estilo por componente: aviso 4 kB, error 8 kB |
| Bundle inicial medido | 575,84 kB (`index.html` y sus importaciones estáticas: `main`, seis chunks compartidos y `styles`), bajo el aviso; los avisos de la PWA van en un `@defer` y en el inicial quedan solo sus dos servicios y su lógica; sin `echarts`, `zrender`, `ngx-echarts` ni `@cfworker/json-schema`, que `scripts/verificar-chunks.mjs` prohíbe en el inicial |
| Chunks lazy medidos (kB) | expediente 71,67 (+ visor 22,04 y score card 18,90 compartidos con la bandeja); métricas 62,12; captura 45,33; mapa 29,08; verificación pública 26,88 y buscador 7,82; pico y placa 22,26; seguimiento 19,94; catálogo 19,58; transparencia 19,12; bandeja 16,09; mi cuenta 13,24 (+ 10,10 de lógica de cuenta y código compartidos con «vincular correo»); inicio 12,22; entrar 7,71; administración: shell 2,18 y una pieza por sección entre 4,98 (roles) y 14,73 (clientes) |
| Chunks compartidos bajo demanda (kB) | ECharts modular 661,68, cargado una vez por métricas y mapa; diálogo de confirmación (`@angular/cdk/dialog`) 58,97; QR 25,24; validador de JSON Schema 22,73 más cada esquema en su propio chunk (0,70 a 5,60); cliente y lógica de la API de custodia 9,84 |
| Imágenes | recodificadas en el cliente a los límites de `limites_captura()` antes de subir; derivadas y originales como Object URL liberadas al destruir o al vencer |

Una dependencia nueva que empuje el bundle inicial por encima del aviso se carga en la ruta que la usa o no entra; `verificar-chunks.mjs` deriva el inicial de los scripts que carga `dist/web/browser/index.html` y sus importaciones estáticas.

## 15. Cómo añadir una pantalla nueva

1. **Contrato y permisos.** Si el dato cruza una frontera, el JSON Schema va primero en `packages/contracts/schemas/` con su pareja de ejemplos, y su tipo con `pnpm contracts:ts <esquema>`; si la web debe validarlo en el navegador, se añade a `CARGADORES` de `compartido/contratos/validador-esquema.ts`. Si la pantalla lee o escribe una tabla, confirmar la política en [`modelo-datos.md`](modelo-datos.md) §14 y en pgTAP; si la RLS no lo permite, es un bloqueo para Supabase, nunca un motivo para usar otra clave. Una operación que exige atomicidad es una RPC de la base, no una secuencia de escrituras desde el front.
2. **Ruta.** En `src/app/funcionalidades/<área>/<área>.routes.ts`, registrada con `loadChildren` o `loadComponent` en `app.routes.ts` y `title` en es-CO. Si es del personal: `canMatch: rolGuard([...])` más la ruta hermana «sin acceso». Si usa gráficas: `providers: proveedoresGraficas()` en su ruta.
3. **Lógica pura** en `<pieza>.logica.ts` con su spec (≥ 95 % de líneas si entra en la capa `logica_pura_nueva`); **servicio** con `SupabaseService.cliente` tipado o `ApiCustodiaCliente`, verificación de forma de cada respuesta y estados de carga, vacío, error, sin conexión y sin configurar explícitos.
4. **Componente** standalone `OnPush` con signals, tokens por utilidades `*-qx-*`, íconos Lucide, 44 px, textos es-CO y `data-testid` estables. Reutilizar `compartido/ui` y `compartido/graficas` antes de crear un componente.
5. **Documentar** en el README de la carpeta (piezas, reglas y `data-testid`) y actualizar §3 de este documento.
6. **e2e** en `e2e/<área>.spec.ts` con axe en claro y oscuro, datos sintéticos (sesión inyectada y PostgREST interceptado cuando baste) y respeto a la cuota de inicios de sesión.
7. **Gates**: `pnpm --filter web lint`, `check`, `tsc -p tsconfig.spec.json`, `test`, `ng test --coverage` + `umbral-cobertura` y `build`; greps de `service_role` y `http://`; `pnpm verify` en la raíz. Registrar evidencia y límites en HANDOVER.

## 16. Límites conocidos

La lista vigente, con consecuencia y acción, está en [`HANDOVER.md`](../HANDOVER.md) §4. Las decisiones aprobadas que rigen la web están en [`decisiones.md`](decisiones.md): DA-03, DA-08, DA-10 a DA-12, DA-14, DA-15, DA-17 a DA-22, DA-26 y DA-29 a DA-33. Los límites que condicionan el diseño de la web:

| límite | efecto en la web |
|---|---|
| Entorno sin API (`PUBLIC_API_URL` vacía) | la pestaña «original» queda deshabilitada, la ingesta usa el adaptador `rpc` y las decisiones caen en `insert`, que la base rechaza (`DEC-SOLO-API`): para decidir hace falta la API en marcha y su URL en `apps/web/.env` |
| Correo del proyecto remoto | el proyecto de desarrollo envía el correo de Auth con la plantilla por defecto: llega el enlace mágico pero no el código de 6 dígitos; el formulario de código se prueba en local o con Auth interceptado en e2e ([`instalacion.md`](../instalacion.md) §6) |
| CAPTCHA por activar | sin clave, el único freno de las sesiones anónimas es la cuota de Supabase; la integración está completa por el puerto de §10 y su comportamiento con `verifyOtp` contra Turnstile real está **sin verificar** |
| Decisión firmada de extremo a extremo | `decision-real.spec.ts`, `realtime.spec.ts` y la decisión de `api-local.spec.ts` exigen expedientes `en_revision` del simulador designados con `QX_E2E_REPORTE_EN_REVISION`; sin ellos se omiten con motivo |
| Decisiones por MCP | una decisión con `via = 'mcp'` todavía no tiene canal en la base: sin INSERT de las sesiones necesita su propia función, que llega con el change de integración ([`modelo-datos.md`](modelo-datos.md) §17). Las decisiones de la web entran con `via = 'api'` y la web no ofrece ese camino |
| Cabeceras HTTP del hosting | la meta CSP no lleva `frame-ancestors` ni HSTS: hasta desplegar con las cabeceras de §10, clickjacking y degradación a HTTP dependen del hosting |
| API local en Chromium | Local Network Access deniega en headless el `fetch` a loopback: el e2e concede el permiso y un Chrome con interfaz pregunta una vez; `ng serve` no recarga `src/index.desarrollo.html` al regenerar el entorno |
| Datos normativos y marca | valores, literales y rotaciones con `verificado = false` llevan «Pendiente de verificación»; isologo y wordmark provisionales |
