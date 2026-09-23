# Superficies y traspaso de sesión (`compartido/superficie`)

Una sola app Angular con tres superficies por despliegue (DA-54) y el traspaso de la sesión del personal al backoffice
en otro dominio por fragmento efímero (DA-40). Lógica pura aparte de los tokens de Angular.

| pieza | archivo | qué hace |
|---|---|---|
| Lógica pura | `superficie.ts` (+ spec, ≥ 95 %) | `SUPERFICIES`, `esSuperficie`, `urlBackoffice(base, ruta, volver?)`, `esFragmentoTraspaso(hash)`, `vigenciaToken(token)` → `{ emitido, vence }` (el `iat`/`exp` del payload del access token, sin verificar la firma: eso lo hace el servidor en cada uso) y `leerTraspaso(hash, pathname, superficie, ahora)` → `null` (no es traspaso) \| `{ tokens }` \| `{ error: 'superficie' \| 'ruta' \| 'faltan_parametros' \| 'antiguo' }`. La antigüedad se juzga con los dos campos **firmados** —token vencido o emitido más de `VIGENCIA_TRASPASO_S` en el futuro → `antiguo`; ilegible → `faltan_parametros`—; los 120 s de `expires_at − expires_in` se mantienen contra un enlace rancio, pero no son barrera: los dos campos viajan en el fragmento y quien lo obtenga puede reescribirlos. Riesgo residual: la ventana es la vida del access token. |
| Solo el portal | `fragmento-traspaso.ts` (+ cubierto por `superficie.spec.ts`) | `fragmentoTraspaso(sesion, ahora)` → `#access_token=…&refresh_token=…&expires_in=…&expires_at=…&token_type=bearer&type=traspaso` o `null` (sin tokens o con el access token vencido), y `prepararTraspaso(entorno)`, que lo construye y cierra la copia local (`stopAutoRefresh()` + borrar la clave) sin llamar a Auth. Vive aparte porque solo hace falta al pulsar «Ir al backoffice»: `TraspasoSesionService.preparar()` lo carga con `import()`, así que no entra en el bundle inicial ni se descarga en la superficie `backoffice`. |
| Tokens | `superficie-activa.ts` | `SUPERFICIE` (= `environment.superficie`) y `URL_PORTAL` (= `environment.portalUrl` sin barra final). |

Quién usa qué:

- `app.routes.ts` — `rutasPorSuperficie(superficie)`; `routes = rutasPorSuperficie(environment.superficie)`. La
  configuración `portal` o `backoffice` de angular.json (`define` de `QX_SUPERFICIE`, la añade `scripts/construir.mjs`)
  hace que esbuild descarte los `import()` de la otra superficie: sus chunks no existen en `dist` (`verificar-chunks.mjs`).
- `compartido/guards/salida-backoffice.guard.ts` — `salidaAlBackoffice` (portal): `/backoffice/**` y `/entrar` salen al
  origen del backoffice con `volver`, por `NavegacionBackofficeService.irAlBackoffice`.
- `compartido/clientes/traspaso-sesion.service.ts` — `preparar` (portal) y `capturar`/`aplicar` (backoffice).
- `app.component.ts` — interfaz del personal (`enBackoffice`): toda la superficie `backoffice` y, en `todo`, `/backoffice/**`
  y `/entrar` (`esRutaBackoffice`); `/verificar` conserva la ciudadana. Cabecera y pie del personal con «Ir al portal
  ciudadano» (`PUBLIC_PORTAL_URL` en `backoffice`, `/` en `todo`), sin enlaces ciudadanos ni aviso de instalación.

`data-testid`: `etiqueta-entorno`, `lnk-ir-portal`, `pie-ir-portal`, `nav-cabecera-bandeja`, `nav-verificar` (cabecera
en la interfaz del backoffice; `nav-bandeja` es el de la subnavegación `qx-navegacion-backoffice`); los de `/entrar` en
`funcionalidades/acceso/README.md`.

Pruebas: `superficie.spec.ts`, `../../app.routes.spec.ts` (rutas por superficie y `salidaAlBackoffice`),
`../clientes/traspaso-sesion.service.spec.ts`, `../../app.component.spec.ts` (superficie backoffice y maquetación por ruta en `todo`) y, sobre el build,
`e2e/produccion.spec.ts` por superficie.
