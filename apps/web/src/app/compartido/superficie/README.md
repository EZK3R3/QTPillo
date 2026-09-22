# Superficies y traspaso de sesión (`compartido/superficie`)

Una sola app Angular con tres superficies por despliegue (DA-38) y el traspaso de la sesión del personal al backoffice
en otro dominio por fragmento efímero (DA-39). Lógica pura aparte de los tokens de Angular.

| pieza | archivo | qué hace |
|---|---|---|
| Lógica pura | `superficie.ts` (+ spec, ≥ 95 %) | `SUPERFICIES`, `esSuperficie`, `urlBackoffice(base, ruta, volver?)`, `fragmentoTraspaso(sesion, ahora)` → `#access_token=…&refresh_token=…&expires_in=…&expires_at=…&token_type=bearer&type=traspaso` o `null` (sin tokens o con el access token vencido), `leerTraspaso(hash, pathname, superficie, ahora)` → `null` (no es traspaso) \| `{ tokens }` \| `{ error: 'superficie' \| 'ruta' \| 'faltan_parametros' \| 'antiguo' }`, `esFragmentoTraspaso`. `expires_in` se recalcula al construir el fragmento, así `expires_at − expires_in` es el instante de construcción y el backoffice rechaza lo emitido hace más de 120 s (`VIGENCIA_TRASPASO_S`), la misma cuenta con la que auth-js juzga un enlace. |
| Tokens | `superficie-activa.ts` | `SUPERFICIE` (= `environment.superficie`) y `URL_PORTAL` (= `environment.portalUrl` sin barra final). |

Quién usa qué:

- `app.routes.ts` — `rutasPorSuperficie(superficie)`; `routes = rutasPorSuperficie(environment.superficie)`. La
  configuración `portal` o `backoffice` de angular.json (`define` de `QX_SUPERFICIE`, la añade `scripts/construir.mjs`)
  hace que esbuild descarte los `import()` de la otra superficie: sus chunks no existen en `dist` (`verificar-chunks.mjs`).
- `compartido/guards/salida-backoffice.guard.ts` — `salidaAlBackoffice` (portal): `/backoffice/**` y `/entrar` salen al
  origen del backoffice con `volver`, por `NavegacionBackofficeService.irAlBackoffice`.
- `compartido/clientes/traspaso-sesion.service.ts` — `preparar` (portal) y `capturar`/`aplicar` (backoffice).
- `app.component.ts` — cabecera del personal en `backoffice` (`etiqueta-entorno`, `lnk-ir-portal`, `pie-ir-portal`).

`data-testid`: `etiqueta-entorno`, `lnk-ir-portal`, `pie-ir-portal`, `nav-bandeja`, `nav-verificar` (cabecera en
`backoffice`); los de `/entrar` en `funcionalidades/acceso/README.md`.

Pruebas: `superficie.spec.ts`, `../../app.routes.spec.ts` (rutas por superficie y `salidaAlBackoffice`),
`../clientes/traspaso-sesion.service.spec.ts`, `../../app.component.spec.ts` (superficie backoffice) y, sobre el build,
`e2e/produccion.spec.ts` por superficie.
