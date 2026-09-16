# `compartido/captcha` — puerto del CAPTCHA (DA-19)

Las pantallas que crean una sesión o entran piden un token por `PUERTO_CAPTCHA` y se lo pasan a `SesionService`;
nunca hablan con el proveedor. Las variables son neutrales (`PUBLIC_CAPTCHA_PROVEEDOR`, `PUBLIC_CAPTCHA_SITE_KEY`) y la
clave secreta vive solo en la configuración de Auth de Supabase (Attack Protection → CAPTCHA → Turnstile).

| archivo | contrato |
|---|---|
| `puerto-captcha.ts` | `PUERTO_CAPTCHA: InjectionToken<PuertoCaptcha>` (`providedIn: 'root'`); `interface PuertoCaptcha { readonly activo: boolean; obtenerToken(accion: AccionCaptcha, contenedor: HTMLElement): Promise<string \| null>; reiniciar(): void }`; `type AccionCaptcha = 'anonimo' \| 'otp' \| 'verificar' \| 'contrasena'`; `elegirPuertoCaptcha(configuracion, { turnstile, nulo })` (pura): Turnstile **solo** con proveedor `turnstile` y clave; en cualquier otro caso, el nulo. Reexporta `captchaConfigurado` |
| `captcha-nulo.adapter.ts` | `CaptchaNuloAdapter`: `activo = false`, `obtenerToken` resuelve `null`, `reiniciar` no hace nada. Sin DOM ni red. Es el adaptador por defecto |
| `captcha-turnstile.adapter.ts` | `CaptchaTurnstileAdapter`: `activo = true`; la primera llamada a `obtenerToken` añade por DOM `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit` (una sola vez; nunca al arrancar); `turnstile.render(contenedor, { sitekey, action, appearance: 'interaction-only', callback, 'error-callback', 'expired-callback', 'timeout-callback' })`; token de un uso (el widget se retira al entregarlo; `reiniciar()` lo retira a mano). 15 s sin script (`TIEMPO_CARGA_CAPTCHA_MS`) o error del script → `CAP-CARGA` y la siguiente llamada reintenta; fallo, vencimiento o tiempo agotado del widget, o `render` sin id → `CAP-FALLO`. Clave por `CLAVE_SITIO_CAPTCHA` (= `environment.captchaSiteKey`) |
| `captcha.component.ts` | `qx-captcha`: contenedor `data-testid="captcha"` con `data-activo`; vacío y sin ARIA con el nulo; `role="group"` «Verificación de seguridad» con el proveedor. `obtenerToken(accion)` y `reiniciar()`. `pedidorCaptcha(() => viewChild)` crea, en el constructor de una pantalla, la función `(accion, { tieneSesion }) → token \| null` que aplica `requiereCaptcha` y espera a la primera pintura solo si hay que pedir el token |
| `captcha.logica.ts` (+spec ≥ 95 %) | `ORIGENES_CAPTCHA = { turnstile: ['https://challenges.cloudflare.com'] }` (copia verificada de `scripts/generar-environment.mjs`, comprobada en `scripts.test.mjs`); `URL_SCRIPT_TURNSTILE`; `captchaConfigurado(environment)`; `opcionesCaptcha(token)` → `{ captchaToken }` o `{}`; `requiereCaptcha(accion, { activo, tieneSesion })` (`anonimo` solo sin sesión persistida; el resto siempre con el puerto activo); `ErrorCaptcha`, `MENSAJES_CAPTCHA`, `traducirErrorCaptcha(e)` → `CAP-CARGA`, `CAP-FALLO`, `CAP-RECHAZADO` (`captcha_failed` de Auth) o `null` |

## Puntos de uso (E8.2)

| pantalla | cuándo | acción |
|---|---|---|
| `/reportar`, `/mis-reportes`, `/mis-reportes/:id` | sin sesión persistida y puerto activo, antes de `asegurarSesion(token)` | `anonimo` |
| `/entrar` | antes de `entrarConContrasena` y `entrarConEnlace` | `contrasena`, `otp` |
| `/mi-cuenta` (y el código de `qx-vincular-correo`) | antes de `entrarConEnlace` y de `verificarCodigo` | `otp`, `verificar` |

`updateUser` (vincular correo) no lleva token. `SesionService` añade `options.captchaToken` solo cuando recibe un token
(`opcionesCaptcha`).

## Sin clave (E8.1)

Con `PUBLIC_CAPTCHA_SITE_KEY` vacía la factoría devuelve el adaptador nulo: ningún `<script>` ni `<iframe>` de
terceros, ningún `captchaToken` en Auth y `src/index.html` **sin** `https://challenges.cloudflare.com`. Activar el
CAPTCHA exige, además de proveedor y clave en `apps/web/.env`, añadir ese origen a `script-src` y `frame-src` de la meta
CSP y de las cabeceras del hosting; `scripts/generar-environment.mjs` termina con exit 1 si clave y CSP no van juntas
(E8.3). Activar Attack Protection y el secreto de Turnstile en Supabase es acción del usuario; las claves de prueba de
Turnstile (`1x00000000000000000000AA` siempre pasa) sirven para probarlo sin tráfico real.

Pruebas: `captcha.logica.spec.ts`, `captcha-turnstile.adapter.spec.ts`, `captcha.component.spec.ts`,
`puerto-captcha.spec.ts` (E8.1: sin clave no hay script ni iframe del proveedor y el token es `null`).
