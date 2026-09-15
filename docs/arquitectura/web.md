# Aplicación web de QTPillo — `apps/web`

Documento normativo de la aplicación web: qué superficies sirve, con qué stack y por qué, qué lee y escribe cada ruta, qué reglas de seguridad y privacidad aplica el cliente y cómo se prueba. Complementa a [`arquitectura.md`](arquitectura.md) (fronteras entre módulos), [`modelo-datos.md`](modelo-datos.md) §14.1 y §14.4 (permisos por rol) y [`diseno-marca.md`](diseno-marca.md) (marca, tokens y componentes de dominio). Comandos y variables: [`apps/web/README.md`](../../apps/web/README.md). Estado, evidencia y pendientes: [`HANDOVER.md`](../HANDOVER.md).

Si este documento contradice el código ejecutado, manda el código: se corrige el documento en el mismo cambio.

---

## 1. Qué es y a quién sirve

Una sola aplicación Angular con las tres superficies de [`diseno-marca.md`](diseno-marca.md) §8:

| superficie | rutas | quién | sesión | score |
|---|---|---|---|---|
| PWA ciudadana | `/`, `/reportar`, `/mis-reportes`, `/mis-reportes/:id`, `/infracciones`, `/infracciones/pico-y-placa`, `/infracciones/transparencia` | cualquier persona, en la calle, con una mano | ninguna en `/` e `/infracciones`; anónima bajo demanda al reportar y consultar lo propio | **nunca** |
| Backoffice de validación | `/entrar`, `/backoffice`, `/backoffice/:id`, `/backoffice/admin` | validador y administrador, en escritorio | cuenta con correo y rol en `perfiles` | completo |
| Verificación pública | `/verificar`, `/verificar/:expediente` | cualquiera, incluido un juez o un periodista | ninguna (`anon`) | no; solo integridad de la cadena |

## 2. Stack y por qué

| pieza | elección | por qué |
|---|---|---|
| Framework | Angular 22.1 (core 22.1.6; CLI y `@angular/build` 22.1.8): componentes standalone, signals, detección de cambios zoneless, control flow `@if`/`@for`, rutas lazy | Angular es el framework obligatorio en Quipux. Una sola app comparte sesión, tokens y cliente Supabase entre tres superficies pequeñas |
| Sin Nx ni Module Federation | una sola app, un solo build | dos personas y un solo despliegue: los micro-frontends añaden operación sin aislamiento necesario |
| Componentes | `@angular/cdk` 22.1.6 (MIT) para diálogo, overlay y accesibilidad (`FocusKeyManager`, `LiveAnnouncer`); componentes propios con prefijo `qx-` | licencia permisiva y control directo de contraste, densidad y estados de [`diseno-marca.md`](diseno-marca.md) §9 |
| **PrimeNG excluido** | ni `primeng` ni `@primeuix/themes` | sus versiones 20–22 se distribuyen bajo la PrimeUI License, comercial: la edición Community exige clave y se limita a organizaciones con menos de 1 M USD de ingresos, menos de 5 desarrolladores y menos de 10 empleados. El proyecto solo admite licencias permisivas |
| Estilos | Tailwind CSS 4.3 CSS-first: `@theme inline` en `src/styles.css` sobre los tokens `--qx-*` de [`src/styles/tokens.css`](../../apps/web/src/styles/tokens.css); sin `tailwind.config.ts` | cada utilidad (`bg-qx-bg-subtle`, `text-qx-muted`, `rounded-qx`) emite `var(--qx-*)` y sigue el modo oscuro sin duplicar valores |
| Íconos | `@ng-icons/core` + `@ng-icons/lucide` 36, trazo 1,5 | una sola familia (diseno-marca §7) registrada por componente |
| Datos | `@supabase/supabase-js` 2.116 con `createClient<Database>`; tipos de `packages/contracts/generated/database.types.ts` (alias `@contratos/*`) y `generated/ts/` | tipos generados por herramientas; nunca interfaces manuales para payloads compartidos |
| Cola offline | `idb` 8 sobre IndexedDB | blobs JPEG y payload en el dispositivo hasta que la base confirma |
| QR | `qrcode` 1.5 con salida SVG | se genera en el cliente, sin terceros |
| PWA | `@angular/service-worker` (ngsw) + `src/manifest.webmanifest` | caché del shell e instalación sin dependencias adicionales |
| Pruebas | Vitest 4.1 vía `@angular/build:unit-test` (jsdom); Playwright 1.63 + `@axe-core/playwright` 4.13 | unitarias rápidas de lógica pura y componentes; e2e con accesibilidad en claro y oscuro |
| Calidad | angular-eslint 22.5 (ESLint 9, plantillas y accesibilidad); TypeScript 6.0 | |
| Node | `^22.22.3 \|\| ^24.15.0 \|\| >=26` (exigido por Angular CLI 22); pnpm 10.29.3 | `scripts/requerir-node.mjs` abre cada script de `web` y el `webServer` de Playwright y corta con un mensaje accionable. No se usa `use-node-version` (afecta a todo el workspace y descarga Node) ni `devEngines.runtime` (reescribe el lockfile y rompe `--frozen-lockfile`) |

**Cuándo cambiaría la decisión.** Una superficie con ciclo de despliegue propio (por ejemplo, el backoffice embebido en Innti) se extrae a otra app del workspace reutilizando `compartido/`. PrimeNG solo se reevalúa si Quipux adquiere la licencia comercial; los tokens no cambiarían. Una sincronización en segundo plano con la app cerrada exigiría Background Sync o un service worker propio, fuera de ngsw.

### Licencias de las herramientas de desarrollo

Las dependencias que viajan en `dist/web/browser` (`dependencies` de `apps/web/package.json`) son MIT, ISC, Apache-2.0 (`rxjs`) y 0BSD (`tslib`). Tres herramientas de desarrollo tienen copyleft débil y ninguna llega al navegador de quien usa la app:

| herramienta | licencia | uso | por qué no se distribuye |
|---|---|---|---|
| `axe-core` 4.13 (vía `@axe-core/playwright`) | MPL-2.0 | auditoría de accesibilidad en los e2e | Playwright la inyecta en el navegador de prueba; no entra en el build |
| `lightningcss` 1.32 (vía Tailwind 4 y `@angular/build`) | MPL-2.0 | transforma y minifica el CSS al compilar | corre solo en la máquina de build; el CSS resultante es del proyecto |
| libvips, binario `@img/sharp-*` que empaqueta `sharp` 0.34 (`sharp` es Apache-2.0) | LGPL-3.0-or-later | `pnpm --filter web iconos` y las fotos sintéticas de los e2e | biblioteca dinámica sin modificar usada en desarrollo; los PNG generados no contienen su código |

MPL-2.0 obliga a publicar las modificaciones de sus propios archivos y LGPL-3.0 a permitir sustituir la biblioteca cuando se distribuye: el proyecto no modifica ni distribuye ninguna de las tres. Una dependencia de ejecución con copyleft (GPL, AGPL, LGPL o MPL) no entra sin revisión.

## 3. Mapa de rutas

Todas las rutas cargan su pantalla de forma lazy desde `src/app/app.routes.ts`. «Superficie» remite a diseno-marca §8.

| ruta | guard | sesión requerida | lee | escribe | superficie |
|---|---|---|---|---|---|
| `/` | — | ninguna | — | — | PWA |
| `/reportar` | — | anónima o cuenta, creada al abrir la pantalla si no hay una persistida (`SesionService.asegurarSesion`); el envío reutiliza su `uid` | `avisos_legales` vigente; `limites_captura()`; `v_mis_reportes` (confirmación de un reintento) | Storage `evidencias-originales/<uid>/<reporte_id>/<evidencia_id>.jpg` (INSERT); `crear_reporte()` (adaptador `rpc`) o `POST /v1/reportes` (adaptador `api`) | PWA |
| `/mis-reportes` | — | la propia, creada al abrir la pantalla si no hay una persistida | `v_mis_reportes`; Realtime `postgres_changes` sobre `public.reportes` con `autor_id=eq.<uid>` | `auth.updateUser({ email })` al vincular correo | PWA |
| `/mis-reportes/:id` | — | la propia, creada al abrir la pantalla si no hay una persistida | `v_mis_reportes`; `custodia_eventos` (lista blanca de acciones); `evidencias` derivadas; Storage `evidencias-derivadas` | — | PWA |
| `/infracciones` | — | ninguna (`anon`) | `infracciones`, `infraccion_literales`, `parametros_anuales`, `valores_comparendo` | — | PWA |
| `/infracciones/pico-y-placa` | — | ninguna | `ciudades`, `reglas_pico_placa`, `dias_no_habiles` | — (la placa vive solo en memoria) | PWA |
| `/infracciones/transparencia` | — | ninguna | `avisos_legales` vigente | — | PWA |
| `/entrar?volver=` | — | — | `perfiles.rol` | `signInWithPassword` o `signInWithOtp` con `shouldCreateUser: false` | Backoffice |
| `/backoffice` | `canMatch: rolGuard(['validador','administrador'])` | cuenta con rol V o A | `reportes` (conteos por estado, página de 25); `antifraude.scores` | — | Backoffice |
| `/backoffice/:id` | el anterior | V o A | `reportes`, `evidencias`, `vehiculos_reporte`, `clasificaciones`, `clasificacion_soportes_normativos`, `consulta_resultados`, `custodia_eventos`, `auditoria_log`, `sellos_tiempo`, `decisiones`, `infracciones`, `infraccion_literales`, `antifraude.scores`; `verificar_cadena()`; Storage `evidencias-derivadas` | `decisiones` (INSERT) | Backoffice |
| `/backoffice/admin` | además `canMatch: rolGuard(['administrador'])` | A | `infracciones`, `infraccion_literales`, `reglas_pico_placa`, `perfiles`, `antifraude.perfiles_ejecucion` | UPDATE de `infracciones` (`vigente`, `verificado`), `infraccion_literales` y `reglas_pico_placa` (`verificado`), `perfiles.rol`, `antifraude.perfiles_ejecucion.estado` | Backoffice |
| `/verificar`, `/verificar/:expediente` | — | ninguna (`anon`) | `verificar_expediente()` | — | Verificación |

Sin sesión o con sesión anónima, `rolGuard` envía a `/entrar?volver=<url>`. Con cuenta y rol no permitido, el router cae en la ruta hermana «sin acceso» en la misma URL. Una ruta desconocida redirige a `/`.

## 4. Estructura y convenciones

```text
apps/web/
  src/
    index.html            lang es-CO, CSP, fuentes, manifest, theme-color
    manifest.webmanifest  diseno-marca §6.3
    styles.css            tokens + Tailwind 4 (@theme inline) + reglas base y utilidades qx-*
    styles/tokens.css     diseno-marca §3.1 y §12; única ubicación de colores hex
    environments/         environment.tipo.ts (versionado) + environment*.ts (generados, ignorados)
    app/
      app.config.ts       router lazy con input binding, zoneless, service worker en producción
      app.routes.ts       mapa de §3
      inicio/             portada con CTA único «Reportar» y patrón de convergencia
      compartido/
        clientes/         SupabaseService, SesionService, RealtimeService
        guards/           rolGuard
        tema/             TemaService (claro, oscuro, sistema)
        ui/               componentes qx-* y lógica pura con spec
      funcionalidades/
        acceso/           /entrar y «sin acceso»
        captura/          /reportar, ingesta y cola offline
        seguimiento/      /mis-reportes y detalle
        infracciones/     catálogo, pico y placa, transparencia
        backoffice/       bandeja, expediente, decisión, administración
        verificacion/     /verificar
  e2e/                    Playwright por superficie
  scripts/                requerir-node, generar-environment, auditar-contraste, generar-iconos (+ node --test)
  public/icons/           isologo provisional y PNG generados
```

| convención | regla |
|---|---|
| Componentes | standalone, `ChangeDetectionStrategy.OnPush`, `input()`/`output()` y signals; selector con prefijo `qx-` |
| Lógica | lo que decide (validaciones, cálculos, traducción de errores, presentación) va en funciones puras `*.logica.ts` o módulos `.ts` con su `*.spec.ts`; los componentes solo orquestan |
| Servicios | por funcionalidad, en `servicios/` o junto a la pantalla; usan `SupabaseService.cliente` tipado con `Database` |
| Rutas | un `<área>.routes.ts` por funcionalidad, `title` en es-CO |
| Estilo | utilidades Tailwind `*-qx-*` o `var(--qx-*)`; ningún hex fuera de `tokens.css` (excepción: `theme-color` de `index.html` y del manifest) |
| Íconos | `viewProviders: [provideIcons({ lucideX })]` y `<ng-icon … strokeWidth="1.5" aria-hidden="true">`; 20 px en línea, 24 en botones, 32 en estados vacíos |
| Textos | español de Colombia; nunca acusar al ciudadano (diseno-marca §13) |
| Pruebas | `data-testid` estables, listados en el README de cada carpeta de `funcionalidades/` y `compartido/` |
| Tipos | `import type { Database } from '@contratos/generated/database.types'`; payloads de frontera desde `@contratos/generated/ts/*` |

## 5. Identidad y sesión

| caso | cómo | garantía |
|---|---|---|
| Visitante | sin sesión: portada, infracciones y verificación usan la clave anon | ninguna cuenta se crea por navegar |
| Ciudadano | `asegurarSesion()` al abrir `/reportar`, `/mis-reportes` o `/mis-reportes/:id`: si no hay sesión persistida llama una vez a `signInAnonymously()`; si la hay, reutiliza su `uid`. Portada, infracciones y verificación no crean sesión | la RLS filtra lo propio por `auth.uid()` |
| Conservar la sesión | `vincularCorreo(email)` con `auth.updateUser({ email })` | conserva el `uid`, y con él los reportes |
| Personal | `/entrar`: contraseña o enlace mágico solo para cuentas existentes | los mensajes no revelan si un correo existe (`ACC-CREDENCIALES`) |
| Rol | `perfiles.rol`, nunca los claims del JWT | `rolGuard` espera `listo()`; si una cuenta real tiene rol nulo justo después de entrar (carrera con `SIGNED_IN`), lo relee, y `entrarConContrasena` reintenta la lectura antes de darlo por ausente |
| Reemplazo de sesión anónima | aviso con el número de envíos pendientes en la cola y casilla obligatoria | no se pierden reportes del dispositivo sin consentimiento explícito |

El front solo oculta: la RLS y los grants de la base son la barrera real ([`modelo-datos.md`](modelo-datos.md) §11 y §14).

## 6. Ingesta write-first y cola offline

El reporte se guarda en el dispositivo **antes** de tocar la red y se borra de la cola solo cuando la base lo confirma.

```mermaid
flowchart TD
  A[Aviso legal vigente aceptado<br/>SHA-256 del texto = sha256 de la base] --> B[Visor getUserMedia sin galería<br/>tap obligatorio y GPS visible]
  B --> C[Revisión: 1 a 3 fotos<br/>recodificadas a limites_captura]
  C --> D[SHA-256 por foto y huella de 32 hex<br/>payload ingesta_reporte.v1]
  D --> E[IndexedDB qtpillo-cola<br/>entrada escrita antes de la red]
  E --> F{Red y sesión}
  F -- no --> G[Guardado en el dispositivo<br/>backoff 2 s a 5 min y evento online]
  G --> F
  F -- sí --> H[Subida a evidencias-originales<br/>uid/reporte_id/evidencia_id.jpg sin upsert]
  H --> I{PUERTO_INGESTA}
  I -- rpc --> J[crear_reporte con p_*<br/>sha256_servidor = hash_cliente]
  I -- api --> K[POST /v1/reportes<br/>Bearer con el JWT]
  J --> L{Resultado}
  K --> L
  L -- creado o ya existente --> M[Confirmación en v_mis_reportes<br/>entrada borrada y recibo con estado y recibido_en]
  L -- red o servidor --> G
  L -- consentimiento --> N[Reconsentir el aviso vigente]
  N --> E
```

| regla | detalle |
|---|---|
| Consentimiento | aviso vigente de `avisos_legales`; el cliente compara el SHA-256 de `contenido_md` con `sha256` de la base y guarda `{aviso_legal_id, sha256, version, aceptado_en}` en `localStorage['qtpillo.consentimiento']`. Un aviso nuevo exige reconsentir |
| Captura | `getUserMedia` con cámara trasera; **no existe galería ni `<input type="file">`**. El tap se normaliza al fotograma real (corrige `object-fit: cover`); sin tap no se dispara |
| Límites | `limites_captura()` (tamaño, lado máximo, número de fotos, MIME) con respaldo del contrato `limites_captura.v1`; recodificación JPEG por calidad descendente y reducción hasta `max_bytes` |
| Huellas | `hash_cliente` = SHA-256 (WebCrypto) de los bytes exactos que se suben; huella del dispositivo = SHA-256 de userAgent, plataforma, idioma, zona horaria y resolución, truncado a 32 hex |
| Identificadores | `reporte_id` y `evidencia_id` con `crypto.randomUUID()` en el cliente; la carpeta raíz del objeto es el `uid` de la sesión |
| Subida | sin `upsert`; «ya existe» cuenta como éxito porque la ruta es única por evidencia. El bucket es INSERT-only |
| Adaptadores | `PUERTO_INGESTA` elige por `PUBLIC_INGESTA_ADAPTADOR`: `rpc` llama a `crear_reporte()` con el JWT del usuario y envía `sha256_servidor = hash_cliente` porque no hay un servidor que recalcule el hash (el worker comprueba la integridad del objeto al procesar); `api` llama a `POST {PUBLIC_API_URL}/v1/reportes` y lee errores `problem+json` |
| Duplicados | `23505` (rpc) o `409` (api) se confirman consultando `v_mis_reportes`: reintentar nunca crea dos reportes |
| Errores | `ErrorIngesta` con código `red`, `sesion`, `consentimiento`, `validacion` o `servidor`; la entrada conserva estado, intentos y último código |
| Concurrencia | procesamiento serializado por instancia y exclusivo entre pestañas con Web Locks; `BroadcastChannel('qtpillo-cola')` avisa a las demás pestañas |
| Qué ve el ciudadano | recibo «enviado» con estado y `recibido_en` de la base, o «guardado en el dispositivo» con la cola visible también en `/mis-reportes`. Los tiempos del dispositivo son señales, nunca hechos del servidor |
| Descartar del dispositivo | las capturas que no pueden enviarse desde la sesión actual (de otra sesión, `COL-UID`, o en error definitivo) se listan en `qx-cola-pendientes` con «Descartar del dispositivo» y confirmación: la foto no se envió y se borra del teléfono. El borrado usa el cerrojo de envíos y responde `ocupada` si otra ejecución lo tiene |
| Retención en el dispositivo | `PLAZO_RETENCION_DISPOSITIVO_DIAS = 7` (`servicios/retencion-cola.ts`): al iniciar, la cola purga las capturas bloqueadas con más de 7 días desde la captura y la UI avisa cuántas borró. Las pendientes vigentes de la sesión actual nunca se purgan. Minimización y retención de la Ley 1581/2012: cada entrada guarda originales JPEG, ubicación y huella del dispositivo |
| Cerrar sesión | `SalidaSesionService.cerrarSesion()` pregunta si el dispositivo guarda capturas de ese `uid` sin enviar: seguir en la sesión, salir y enviarlas después, o descartarlas y salir |

## 7. Estado en vivo

| mecanismo | comportamiento |
|---|---|
| Realtime | `RealtimeService.observarMisReportes(uid, recargar)` abre `postgres_changes` sobre `public.reportes` con `autor_id=eq.<uid>`; la RLS de la tabla se aplica al suscriptor. Requiere `public.reportes` en la publicación `supabase_realtime` (migración 34) |
| Sondeo de respaldo | si el canal no llega a `SUBSCRIBED` en 8 s o cae, recarga cada `PUBLIC_POLLING_MS` (por defecto 30 000 ms) |
| Visible | `data-modo` y el texto «En vivo» o «Actualización periódica» en `/mis-reportes`; también recarga al volver a la pestaña y tras un envío de la cola |
| Backoffice | la bandeja sondea cada `PUBLIC_POLLING_MS` conservando la selección |
| Línea de tiempo | solo siete acciones de custodia en lista blanca (`reporte_creado`, `evidencia_recibida`, `analisis_encolado`, `analisis_iniciado`, `analisis_completado`, `estado_cambiado`, `decision_registrada`); el payload se descarta salvo `de`/`a` traducidos por el enum |

## 8. Backoffice y reglas de decisión

| pantalla | reglas |
|---|---|
| Bandeja | conteos por estado como filtros (`en_revision` por defecto), búsqueda por expediente, orden por antigüedad, páginas de 25; banda de score con etiqueta y número, `revision_sugerida`; filas navegables con ↑/↓, j/k, Inicio/Fin y Enter |
| Visor de evidencia | pestaña **redactada por defecto**; «original» visible y deshabilitada con el aviso «requiere la API de custodia»; mapa forense con opacidad solo si existe. Cada derivada se descarga de `evidencias-derivadas` con el JWT como `blob:` solo después de `registrar_acceso_evidencia(p_evidencia_id, 'consulta')`, que deja `evidencia_accedida` en la cadena y una fila en `auditoria_log`; si el registro falla, la imagen no se pide y el visor muestra `EXP-ACCESO`. **El original nunca se pide desde el front**. Overlays en `<canvas>` desde `evidencias.detecciones` y `vehiculos_reporte.bbox`, interpretadas como `[x, y, ancho, alto]` normalizadas |
| Score card | `antifraude.scores.score_card` validado como `score_card.v3`; pie `Σ contribución = score bruto` con la tolerancia 0,05 del trigger; señales omitidas y vetos visibles |
| Propuestas | VLM, motor de reglas y NeuroCNT con soportes normativos (política `neurocnt_lectura`: validador y administrador no anónimos; si la lectura falla, aviso) y enlaces solo `https://`; texto «La IA propone… Confirma o corrige», guardrails visibles y «Regla sin cotejar» persistente |
| Cadena | `custodia_eventos` con la integridad de `verificar_cadena()`, sellos y firma («pendiente» si no existen); la actividad de `auditoria_log` va aparte y sin hash |
| Decisión | cuatro acciones con el mismo peso visual (aprobar, rechazar, devolver, duplicado). Aprobar exige código, literal si el código los tiene y la casilla «Confirmo el código y el literal»; rechazar y devolver exigen categoría; duplicado exige el expediente original; motivo de 10 a 2000 caracteres; `score_id = reportes.score_vigente_id`. Diálogo de confirmación con resumen antes del INSERT; errores de la base traducidos a códigos `DEC-*` |
| Estados | solo un INSERT en `decisiones` mueve el reporte (trigger `decisiones_aplicar`); el front nunca hace UPDATE de `reportes.estado` |
| Administración | catálogos (`vigente`/`verificado`), roles de `perfiles` sin autodegradación (nadie cambia su propio rol) y perfiles de ejecución: «Publicar como vigente» retira el vigente y publica el borrador en **dos llamadas no atómicas** con aviso; la migración 35 añade la RPC atómica `antifraude.publicar_perfil(p_borrador_id uuid) returns uuid` (id del perfil publicado) y, tras su `db push` y `pnpm db:types`, `admin.service` pasa a llamarla y traduce sus errores: `42501 publicar_perfil_no_autorizado` → `ADM-ROL`, `P0002 perfil_inexistente` → `ADM-SIN-FILA`, `P0001 perfil_no_borrador` → `ADM-TRANSICION`, `P0001 perfil_sin_modelos` y `P0001 perfil_configuracion_incoherente` → `ADM-DATOS` con el motivo en el mensaje. Nunca se edita un perfil. Cada escritura pasa por confirmación; errores `ADM-*` |
| Placas y autor | placa en claro solo en el backoffice (`qx-plate-tag`), «— ilegible —» cuando corresponde; el autor se muestra como «ciudadano» y su id no sale del servicio |
| Atajos | `?` abre la ayuda; expediente: `a`, `r`, `d`, `u` preparan la acción y `b` vuelve a la bandeja |

## 9. Verificación pública

| aspecto | regla |
|---|---|
| Rutas | `/verificar` es `BuscarComponent`: número o enlace pegado y lector QR opcional. `/verificar/:expediente` es `ExpedientePublicoComponent` con `data.layout = 'documento'`: el layout raíz no pinta cabecera, navegación ni pie y conserva un único `router-outlet` |
| Consulta | `rpc('verificar_expediente')` con la clave anon, sin crear sesión; el número se normaliza y se valida con `^QTP-\d{4}-\d{6}$` antes de consultar |
| Estados | `valido`, `no_encontrado`, `formato_invalido`, `sin_conexion`, `sin_configurar`, `respuesta_invalida` y `error`; códigos de soporte `VER-RED` (sin conexión), `VER-SRV` (error) y `VER-FORMA` (respuesta inválida) |
| Fallo cerrado | `esVerificacionExpediente` exige las claves exactas del contrato de `verificar_expediente()` en todos los niveles: una clave no declarada o faltante invalida la respuesta completa y no se pinta nada, así un dato personal añadido por error nunca llega a la pantalla |
| Presentación | documento de diseno-marca §8.3: resultado íntegra/rota arriba; expediente, evidencias, cadena, sellos y firma («pendiente» si no existen); hashes truncados con copia; instantes al minuto en hora de Colombia; `decision_final_en` al día tal como llega de la base |
| Privacidad | sin datos personales ni `actor_id`, placas, ubicación o URLs; el documento lo declara |
| No encontrado | `null` de la base → `no_encontrado`, sin distinguir «no existe» de «sin permiso»: la página no sirve de oráculo |
| QR | QR del enlace generado en el cliente. El lector existe solo con `BarcodeDetector` (`qr_code`) y `getUserMedia`: extrae únicamente un número `^QTP-\d{4}-\d{6}$`, nunca sigue el enlace leído y no ofrece selector de archivos |
| Imprimir | «Imprimir o guardar PDF» con `window.print()`; `@media print` oculta las acciones |
| Pruebas | `verificacion.logica.spec.ts`, `verificacion.service.spec.ts`, `qr.service.spec.ts`, specs de componentes y `e2e/verificacion.spec.ts` (documento interceptado, cadena rota, `null`, respuesta con claves extra y ausencia de vocabulario de datos personales) |

## 10. Seguridad del cliente, CSP y guarda de entorno

| regla | cómo se cumple |
|---|---|
| Solo clave anon/publishable | `SupabaseService` recibe URL y clave pública; nunca `service_role`, contraseñas de roles de servicio ni conexiones SQL. Gate: `grep -RIn "service_role" apps/web/src` vacío |
| Sin `http://` | todo origen es `https://` o `wss://`. Gate: `grep -RIn "http://" apps/web/src \| grep -v "localhost\|127.0.0.1"` vacío |
| La RLS es la barrera | guards y botones ocultos no son autorización |
| Minimización | el ciudadano nunca ve score, señales, pesos, umbrales ni payload de custodia; `descartado` se presenta neutro («No verificable»); placas enmascaradas fuera del backoffice; la placa de pico y placa no toca almacenamiento, URL, logs ni red |
| Originales | nunca se piden desde el front; ver el original exige la API con `registrar_acceso_evidencia()` |
| Derivadas | `descargarDerivadaRegistrada()` (`compartido/clientes/acceso-evidencia.ts`): primero `registrar_acceso_evidencia()` con el motivo `consulta`, válido en las dos versiones de la función (lote 18 y 0099); después Storage con la ruta que devuelve la base, nunca del bucket de originales. La usan el expediente (validador y administrador, `EXP-ACCESO` si falla) y `/mis-reportes/:id` (el autor sobre sus derivadas; sin imagen si falla) |
| Almacenamiento local | `localStorage`: consentimiento y tema; IndexedDB: cola sin confirmar, con descarte manual y purga a los 7 días (§6). Nada más |
| CSP | `<meta http-equiv="Content-Security-Policy">` en `src/index.html`: `default-src 'self'`; `script-src 'self'`; `connect-src 'self' https://*.supabase.co wss://*.supabase.co`; `img-src 'self' blob: data: https://*.supabase.co`; `font-src https://fonts.gstatic.com`; `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`; `object-src 'none'`; `base-uri 'self'`; `form-action 'self'`. Con el adaptador `api`, el origen de `PUBLIC_API_URL` debe añadirse a `connect-src`. Lo que una meta no admite (`frame-ancestors`, HSTS) va en las cabeceras del hosting |
| Sin código inline | `script-src` nunca lleva `'unsafe-inline'` ni hashes de manejadores. El build de producción usa `optimization.styles: { minify: true, inlineCritical: false }` y `fonts: { inline: false }`: el inlining de CSS crítico emite `<link media="print" onload="this.media='all'">`, la CSP bloquea ese manejador y la hoja global no se aplicaría en pantalla. `dist/web/browser/index.html` solo lleva `<link rel="stylesheet">` y `<script type="module" src>`; lo vigila `e2e/produccion.spec.ts` |
| Guarda de entorno | `scripts/generar-environment.mjs` escribe `src/environments/environment*.ts` (ignorados por git) desde `apps/web/.env` o el entorno y termina con exit 1 si: una variable `PUBLIC_*` tiene nombre de secreto (`SERVICE_ROLE`, `DB_URL`, `SECRET`, `PRIVATE`); `PUBLIC_SUPABASE_URL` no es `https://`; la clave anon parece `service_role`; el adaptador no es `rpc`/`api`; el sondeo es menor de 1000 ms. Con `PUBLIC_INGESTA_ADAPTADOR=rpc`, `PUBLIC_API_URL` es opcional y, si se define, debe ser `https://`. Con `api`, `PUBLIC_API_URL` es obligatoria, `https://` (o `http://localhost` / `http://127.0.0.1` en desarrollo) y su origen debe figurar en `connect-src` de `src/index.html`; si falta, el mensaje indica el origen que hay que añadir |
| Sin entorno | la app arranca con `SupabaseService.configurado = false` y muestra estados vacíos honestos, nunca datos de relleno |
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
| CSP por cabecera | añade `frame-ancestors 'none'` (nadie enmarca el backoffice para inducir una decisión) y limita `connect-src` e `img-src` al host exacto del proyecto en lugar de `*.supabase.co`. El navegador aplica las dos CSP a la vez, así que manda la más estricta. Con el adaptador `api`, su origen se añade a `connect-src` |
| `Strict-Transport-Security` | dos años con subdominios: solo HTTPS después de la primera visita |
| `X-Content-Type-Options` | sin interpretación de tipos MIME |
| `Referrer-Policy: no-referrer` | los identificadores de reporte y expediente de la URL no salen hacia terceros |
| `Permissions-Policy` | cámara y ubicación solo para el propio origen; micrófono, pagos y USB desactivados |

Comprobación tras desplegar: `curl -sI https://<host>/ | grep -Ei "content-security|strict-transport|x-content|referrer|permissions"`.

### Sesiones anónimas y CAPTCHA

Las sesiones anónimas se crean solo cuando `/reportar` o `/mis-reportes` las necesitan y hoy su único freno es la cuota de Supabase (30 inicios por hora por IP). CAPTCHA no está activo porque exige claves de un proveedor (Cloudflare Turnstile o hCaptcha) que decide el equipo. Si se activa en Auth (`[auth.captcha]` de `supabase/config.toml` y la configuración del proyecto):

1. El widget del proveedor se muestra en `/reportar` antes de pedir la sesión. Su script y su iframe exigen añadir el origen del proveedor a `script-src`, `frame-src` y `connect-src`, en la meta y en las cabeceras del hosting.
2. `SesionService.asegurarSesion()` recibe el token del widget y llama a `auth.signInAnonymously({ options: { captchaToken } })`. `signInWithPassword` y `signInWithOtp` de `/entrar` aceptan el mismo `options.captchaToken`.
3. La clave pública del sitio entra como `PUBLIC_CAPTCHA_SITE_KEY` y el proveedor como `PUBLIC_CAPTCHA_PROVEEDOR` en `apps/web/.env` ([`decisiones.md`](decisiones.md) DA-19); la clave secreta vive solo en la configuración de Auth de Supabase, nunca en la web.

## 11. Accesibilidad y contraste

| requisito | cómo se cumple |
|---|---|
| Idioma | `lang="es-CO"`; fechas y moneda con formato es-CO |
| Objetivo táctil | 44 × 44 px en PWA y verificación; disparador de 72 px |
| Foco | `--qx-focus-ring` siempre visible |
| Movimiento | `prefers-reduced-motion` desactiva animaciones (el patrón de convergencia no anima) |
| Teclado | bandeja, pestañas del recorrido y diálogos operables con teclado; anuncios con `LiveAnnouncer` |
| Contraste de tokens | `scripts/auditar-contraste.mjs` mide 38 pares WCAG 2.1 (estado sobre su `-bg`, `--qx-bg` y `--qx-bg-subtle`; texto secundario y enlaces) en claro y oscuro, exige ≥ 4,5:1 y que el bloque `@media (prefers-color-scheme: dark)` coincida con `[data-theme="dark"]`. Corre en `pnpm --filter web check` |
| Axe | los e2e ejecutan `@axe-core/playwright` por pantalla y fallan con violaciones serias o críticas, en claro y oscuro |
| Tema | claro, oscuro o sistema; `TemaService` guarda la elección en `localStorage['qtpillo.tema']` y aplica `data-theme` |

## 12. PWA

| pieza | estado |
|---|---|
| Manifest | `src/manifest.webmanifest` de diseno-marca §6.3; `theme-color` `#211C33` |
| Íconos | `public/icons/`: isologo SVG **provisional** y PNG 180, 192, 512 y maskable generados con `pnpm --filter web iconos`, que toma los colores de `packages/contracts/design/quipux-tokens.json` |
| Service worker | ngsw solo en producción (`!isDevMode()`), registro `registerWhenStable:30000`; grupo `app` en prefetch (index, manifest, CSS, JS, íconos) y `assets` en lazy |
| Datos sin conexión | la cola de reportes vive en IndexedDB, no en el service worker. ngsw no tiene `dataGroups`: el catálogo y las vistas de Supabase no se sirven sin red |
| No verificado | instalabilidad con Lighthouse; blobs en IndexedDB en Safari iOS anterior a 14 |

## 13. Pruebas

| nivel | qué cubre | comando |
|---|---|---|
| Scripts | guarda de CSP del adaptador `api`, contraste WCAG, marca de fallo, `tokens.css` vigente guarda de Node y cabeceras de hosting (`node --test`, 12 pruebas) | incluido en `pnpm --filter web check` |
| Unitarias | lógica pura y componentes: estados, hashes, tap e imagen, cola offline (descarte, purga por plazo y salida de sesión), registro de acceso a derivadas, ingesta, pico y placa, valores, línea de tiempo, score card, visor, propuestas, decisión, administración, acceso, sesión, guard, markdown, QR, placa, verificación pública (validador, servicio, lector QR, componentes) | `pnpm --filter web test` (Vitest vía `ng test`, jsdom) |
| Gate de producción | `e2e/produccion.spec.ts`: `dist/web/browser` servido por `scripts/servir-dist.mjs` (127.0.0.1:4321, cabeceras de hosting, fallback SPA) y, en `/`, `/infracciones` y `/verificar` sin sesión, hoja global `styles-*.css` aplicada en pantalla, `font-family` con Lato y fondo `--qx-bg`, index sin manejadores `on*` ni `<script>` inline, cero violaciones CSP en consola y axe sin violaciones serias en claro y oscuro; escritorio y móvil | `pnpm --filter web e2e:produccion`, tras `build` |
| e2e | `e2e/inicio.spec.ts` (portada, tema, sin jerga técnica), `fundamentos.spec.ts` (manifest, tipografía Lato 400/700, 44 px, foco, movimiento reducido, colores solo de tokens), `infracciones.spec.ts` (catálogo, pico y placa sin persistencia, transparencia), `sesion-anonima.spec.ts` (sesión anónima al abrir, aviso una vez, cámara denegada), `captura.spec.ts` (cámara falsa, envío, envío sin red, axe por paso sin enviar), `seguimiento.spec.ts` (sin score, aislamiento entre sesiones), `acceso.spec.ts` (acceso por rol), `backoffice.spec.ts` (bandeja y administración), `expediente.spec.ts` (expediente en revisión con fixtures interceptados y sesión inyectada, sin escrituras), `verificacion.spec.ts` (verificación pública); axe en claro y oscuro | desde `apps/web`, con workers limitados (fila «Memoria y workers») |

| regla | detalle |
|---|---|
| Proyectos Playwright | `escritorio` (Desktop Chrome) y `movil` (Pixel 7), `es-CO`, zona `America/Bogota`; `webServer` exige Node 22, genera el entorno y levanta `ng serve` en 4200 (reutiliza uno existente fuera de CI) |
| Omisiones declaradas | acceso y backoffice solo en `escritorio`; captura solo en `movil` con Chromium (cámara falsa) porque cada corrida crea reportes reales; el expediente real de `backoffice.spec.ts` se omite si el remoto no tiene expedientes en revisión: lo cubren `expediente.spec.ts` (fixtures interceptados, sesión de validador inyectada sin iniciar sesión, solo `escritorio`), `decision.service.spec.ts`, `decision.component.spec.ts` y `decision.logica.spec.ts`; `sesion-anonima.spec.ts` solo en `movil`; la verificación pública, la portada y los fundamentos corren en los dos proyectos |
| Cifras vigentes | Vitest 49 archivos y 367 pruebas (cobertura con `coverageInclude src/app/**/*.ts` sobre los 102 `.ts` de `src/app`: líneas 69,97 %, sentencias 69,78 %, ramas 66,61 %; módulos puros 99,60 % de líneas; `acceso-evidencia.ts`, `retencion-cola.ts`, `cola-offline.service.ts` y `salida-sesion.service.ts` 100 % de líneas); `node --test` 12 pruebas; gate de producción 6 pruebas aprobadas (3 rutas × 2 proyectos); Playwright 128 pruebas en 10 archivos: 114 aprobadas, 14 omitidas declaradas y 0 fallidas. Omisiones por proyecto: acceso 3, backoffice 4, fundamentos 1 (foco con Tab) y expediente 1 en `movil`; captura 3 y sesión anónima 1 en `escritorio`; y el expediente real de `backoffice.spec.ts` en `escritorio` mientras el remoto no tenga expedientes en revisión. Veredicto de `sdd-verify`: PASS WITH WARNINGS |
| Entorno e2e | `apps/web/.env` apuntando a `qtpillo-development` y `.env.web-e2e.local` en la raíz del monorepo con los usuarios `admin@qtpillo.dev`, `validador@qtpillo.dev` y `ciudadano@qtpillo.dev`; los specs leen el archivo dentro del proceso y nunca imprimen credenciales. Sin esos archivos, los specs que los necesitan se omiten |
| Cuota | Supabase limita los inicios de sesión (30 por hora por IP, incluidos los anónimos): no más de 3 corridas completas de e2e por hora |
| Memoria y workers | Playwright usa por defecto la mitad de los núcleos lógicos como workers y, con la suite completa, Chromium puede agotar la memoria (`Target crashed`). Correr desde `apps/web` con Node 22 en el PATH: `node scripts/requerir-node.mjs` y después `node node_modules/@playwright/test/cli.js test --workers=2 --reporter=list`. Si hace falta, por grupos pasando los archivos: `inicio`, `infracciones`, `fundamentos` y `verificacion` con 2 workers; `acceso`, `backoffice`, `expediente`, `seguimiento` y `sesion-anonima` con 2; `captura` con 1. `pnpm --filter web e2e -- --workers=N` no pasa la opción a Playwright |
| Datos | solo sintéticos: fotos generadas con `sharp` y reportes marcados «e2e sintético»; se limpian al cerrar el piloto (HANDOVER §4) |
| CI | el job `web` de `.github/workflows/base.yml` ejecuta `lint`, `check`, `test`, `build` y el gate `e2e:produccion` (instala Chromium de Playwright), con las acciones fijadas por SHA. La suite e2e no corre en CI porque depende del proyecto remoto, de credenciales y de la cuota de inicios de sesión |
| Cobertura | `pnpm --filter web test --coverage` mide sobre todos los `.ts` de `src/app` sin specs ni fixtures (`coverageInclude`/`coverageExclude` del target `test` en `angular.json`; en `vitest-base.config.ts` el builder descartaría los bundles y daría 0 %) |
| Unitarias en paralelo | `vitest-base.config.ts` fija `maxWorkers: '25%'`: con un fork por núcleo, jsdom y los polyfills tardan más de 60 s en arrancar bajo carga y Vitest mata el fork |

## 14. Rendimiento

| medida | valor |
|---|---|
| Presupuestos (`angular.json`, producción) | inicial: aviso 600 kB, error 1 MB; estilo por componente: aviso 4 kB, error 8 kB |
| Bundle inicial medido | 558,81 kB (139,32 kB transferidos) |
| Chunks lazy medidos | inicio 12,2 kB; catálogo 20,0; transparencia 19,5; pico y placa 26,0; expediente 59,5; administración 22,3; bandeja 16,4; entrar 8,9; verificación pública (`expediente-publico-component`) 27,46 |
| Imágenes | recodificadas en el cliente a los límites de `limites_captura()` antes de subir; derivadas como Object URL liberadas al destruir |

Una dependencia nueva que empuje el bundle inicial por encima del aviso se carga en la ruta que la usa o no entra.

## 15. Cómo añadir una pantalla nueva

1. **Contrato y permisos.** Si el dato cruza una frontera, el JSON Schema va primero en `packages/contracts/schemas/` y su tipo con `pnpm contracts:ts <esquema>`. Si la pantalla lee o escribe una tabla, confirmar la política en [`modelo-datos.md`](modelo-datos.md) §14 y en pgTAP; si la RLS no lo permite, es un bloqueo para Supabase, nunca un motivo para usar otra clave.
2. **Ruta.** En `src/app/funcionalidades/<área>/<área>.routes.ts`, registrada con `loadChildren` o `loadComponent` en `app.routes.ts` y `title` en es-CO. Si es del personal: `canMatch: rolGuard([...])` más la ruta hermana «sin acceso».
3. **Lógica pura** en `<pieza>.logica.ts` con su spec; **servicio** con `SupabaseService.cliente` tipado y estados de carga, vacío, error, sin conexión y sin configurar explícitos.
4. **Componente** standalone `OnPush` con signals, tokens por utilidades `*-qx-*`, íconos Lucide, 44 px, textos es-CO y `data-testid` estables. Reutilizar `compartido/ui` antes de crear un componente.
5. **Documentar** en el README de la carpeta (piezas y `data-testid`) y actualizar §3 de este documento.
6. **e2e** en `e2e/<área>.spec.ts` con axe en claro y oscuro, datos sintéticos y respeto a la cuota de inicios de sesión.
7. **Gates**: `pnpm --filter web lint`, `check`, `test` y `build`; greps de `service_role` y `http://`; `pnpm verify` en la raíz. Registrar evidencia y límites en HANDOVER.

## 16. Límites conocidos

La lista vigente, con consecuencia y acción, está en [`HANDOVER.md`](../HANDOVER.md) §4. Las decisiones aprobadas que cambian la web están en [`decisiones.md`](decisiones.md): DA-03, DA-08, DA-12, DA-15, DA-18 a DA-22, DA-26 y DA-29 a DA-32. Los límites que condicionan el diseño de la web:

| límite | efecto en la web |
|---|---|
| `services/api` no existe | ver el original, la firma Ed25519 y los sellos muestran «requiere API»; la ingesta usa el adaptador `rpc` |
| Remoto sin la migración 34 | Realtime no emite; `/mis-reportes` funciona por sondeo |
| Publicar un perfil de ejecución son dos llamadas | la RPC `antifraude.publicar_perfil` llega con la migración 35; tras su `db push` y `pnpm db:types`, `admin.service` pasa a usarla |
| Cabeceras HTTP del hosting | la meta CSP no lleva `frame-ancestors` ni HSTS: hasta desplegar con las cabeceras de §10, clickjacking y degradación a HTTP dependen del hosting |
| Sesiones anónimas sin CAPTCHA | el único freno es la cuota de Supabase; la integración está descrita en §10 |
| `detecciones.v1` no fija el orden de `bbox` | la web usa la convención del worker `[x, y, ancho, alto]` |
| Datos normativos y marca | valores, literales y rotaciones con `verificado = false` llevan «Pendiente de verificación»; isologo y wordmark provisionales |
| `decision_final_en` en `verificar_expediente()` | el lote 35 la publica como fecha en `America/Bogota`; hasta su `db push`, el remoto la trunca en UTC y una decisión desde las 19:00 de Colombia se muestra con el día siguiente |
