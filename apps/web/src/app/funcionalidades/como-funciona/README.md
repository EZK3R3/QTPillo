# Cómo funciona (`/como-funciona`)

Página institucional pública de las superficies `portal` y `todo`, sin guardas ni sesión. Nunca del backoffice:
`scripts/verificar-chunks.mjs` falla si el build `backoffice` incluye cualquier archivo de esta carpeta. Registro en
`app.routes.ts` (`cargar.<área>` con `typeof QX_SUPERFICIE`) y `title` en la hija de `como-funciona.routes.ts`.

| ruta | pantalla | `title` | `data-testid` |
|---|---|---|---|
| `/como-funciona` | `como-funciona.component.ts` (`qx-como-funciona`) | Cómo funciona — QTPillo | `pantalla-como-funciona` (`data-version` = `completa` o `breve`) |

## Contenido

Guía de uso en lectura fácil (pautas de referencia UNE 153101:2018 EX), con frases cortas y una idea por frase.
Los datos viven en `contenido/guia.ts` (versión `1.1`, vigente desde el 29 de septiembre de 2026; la página muestra
ambas, así que cambiar el texto exige una versión nueva):

- «Lo esencial», «QTPillo en una frase» y «Antes de empezar: tu seguridad primero» (emergencias: 123).
- «Paso a paso»: siete pasos con su pictograma Lucide (decorativo, `aria-hidden`); los que nombran otra pantalla la
  enlazan en su propia línea: la Declaración de accesibilidad, «Así cuidamos tu reporte» (`/infracciones/transparencia`,
  que se enlaza en vez de repetirla) y «Mis reportes».
- «Qué significa cada estado de tu reporte»: los diez valores de `estado_reporte`, con el nombre y el tono de
  `compartido/ui/estados.ts` (`qx-state-badge`), qué significa y qué puedes hacer.
- «Palabras que vas a ver» (entre ellas, «Sesión anónima» y «Cuenta») y «Preguntas frecuentes», con enlaces a «Crear
  cuenta» (`/crear-cuenta`), «¿Olvidaste tu contraseña?» (`/recuperar-contrasena`), «Verificar» y el Centro de
  privacidad. El acceso que describen: la cuenta es opcional, con correo y contraseña, se crea en «Crear cuenta» o en
  «Mi cuenta», los reportes del teléfono pasan a ella y la contraseña se recupera con «¿Olvidaste tu contraseña?».

Con la preferencia de lectura fácil se muestra la versión breve (lo esencial, la frase, la seguridad y el título de cada
paso) y un botón con `aria-expanded` para ver la guía completa o volver a la breve.

## `data-testid`

`pantalla-como-funciona`, `guia-esencial`, `guia-una-frase`, `guia-seguridad`, `guia-pasos`, `guia-paso-<1..7>`,
`btn-guia-completa`, `guia-estados`, `guia-estado-<estado_reporte>`, `guia-glosario`, `guia-preguntas`.
