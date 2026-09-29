# Diseño y marca de QTPillo — sistema de diseño aplicado

**Versión 1** · 2026-09-04 · deriva de `docs/Guia_Marca_Quipux.md` (Manual de Marca Quipux 2026)

| campo | valor |
|---|---|
| qué es | La traducción del **manual de marca de Quipux** a un sistema de diseño **ejecutable** para las tres superficies de QTPillo: la PWA ciudadana, el backoffice de validación y la página pública de verificación. |
| relación con la guía | `docs/Guia_Marca_Quipux.md` es la **fuente normativa** (qué dice la marca). Este documento es la **implementación** (cómo se aplica a un producto de foto-detección) y añade lo que un manual de marca corporativo no cubre: estados de aplicación, accesibilidad medida, modo oscuro y componentes de dominio. |
| regla de resolución | Si este documento y la guía discrepan sobre un color, una tipografía o el logo, **manda la guía**. Si discrepan sobre un estado de interfaz o un componente, manda este documento, porque la guía no los define. |
| a quién le sirve | Quien construya `apps/web` (PWA + backoffice) y la vista pública `/verificar`. |

---

## Tabla de contenido

- [1. Los tres pilares y qué significan en un producto](#1-los-tres-pilares-y-qué-significan-en-un-producto)
- [2. Auditoría de contraste de la paleta](#2-auditoría-de-contraste-de-la-paleta-hallazgo-importante)
- [3. Tokens de diseño](#3-tokens-de-diseño)
- [4. Tipografía](#4-tipografía)
- [5. Semántica de color del dominio](#5-semántica-de-color-del-dominio)
- [6. Logo, símbolo y favicon](#6-logo-símbolo-y-favicon)
- [7. Formas, iconografía y elevación](#7-formas-iconografía-y-elevación)
- [8. Las tres superficies](#8-las-tres-superficies)
- [9. Componentes de dominio](#9-componentes-de-dominio)
- [10. Fotografía y tratamiento de la evidencia](#10-fotografía-y-tratamiento-de-la-evidencia)
- [11. Accesibilidad](#11-accesibilidad)
- [12. Modo oscuro](#12-modo-oscuro)
- [13. Microcopy y voz](#13-microcopy-y-voz)
- [14. Checklist de implementación](#14-checklist-de-implementación)
- [15. Qué NO hacer](#15-qué-no-hacer)

---

## 1. Los tres pilares y qué significan en un producto

La marca declara tres pilares. Aquí está qué implica cada uno para una app que le pide a un ciudadano fotografiar una infracción y a un funcionario decidir sobre ella.

| pilar | lo que dice la marca | lo que significa en QTPillo |
|---|---|---|
| **Simple** | «Cuando todo se enfoca, las ideas se entienden y se vuelven parte de nosotros.» | La PWA ciudadana tiene **una sola acción principal por pantalla**. Capturar una infracción no es un formulario: es apuntar, tocar el vehículo y enviar. Todo lo que no sea eso se difiere o se elimina. |
| **Memorable** | «Lo que verdaderamente impacta permanece.» | El **score card explicable** es la pieza memorable del producto: no es un número, es un boletín de notas que una persona sin formación técnica puede leer y auditar. Es donde se invierte el diseño. |
| **Universal** | «Las ideas con propósito trascienden y se adaptan.» | Funciona en un teléfono de gama baja, con una mano, a pleno sol, con conexión intermitente y para alguien que nunca usó la app. La verificación pública funciona **sin sesión**. |

> *«El diseño no es solo lo que se ve y lo que se siente. El diseño es cómo funciona.»* — la cita que la marca escoge es literalmente el criterio de este documento: en QTPillo el diseño **es** la cadena de custodia legible.

**Tono de marca**: cercano, humano, con propósito de largo plazo. Traducción operativa: **nunca acusar al ciudadano**. Un reporte descartado no dice «tu foto es falsa»; dice «no pudimos verificar esta evidencia». Ver §13.

---

## 2. Auditoría de contraste de la paleta (hallazgo importante)

Antes de usar la paleta hay que medirla. Se calculó la relación de contraste de cada color de marca contra blanco `#FFFFFF`, según WCAG 2.1.

| color | HEX | contraste vs. blanco | AA texto normal (4,5:1) | AA texto grande (3:1) | uso permitido |
|---|---|---|---|---|---|
| Azul oscuro / marca | `#211C33` | **16,4 : 1** | ✅ AAA | ✅ | Texto, títulos, botones sólidos, fondos oscuros |
| Morado | `#5B19D1` | **8,4 : 1** | ✅ AAA | ✅ | Texto de acento, enlaces, íconos |
| Azul eléctrico | `#2E13F5` | **8,3 : 1** | ✅ AAA | ✅ | **Acento principal**: enlaces, foco, botón secundario |
| Texto de cuerpo | `#3A3A3A` | **11,4 : 1** | ✅ AAA | ✅ | Cuerpo de texto |
| Naranja | `#F2A341` | **2,1 : 1** | ❌ | ❌ | **Solo relleno y decoración.** Nunca texto sobre blanco |
| Verde menta | `#5DC99A` | **2,0 : 1** | ❌ | ❌ | **Solo relleno y decoración** |
| Turquesa | `#61C7D0` | **2,0 : 1** | ❌ | ❌ | **Solo relleno y decoración** |
| Gris de subtítulo | `#AEABAB` | **2,3 : 1** | ❌ | ❌ | **Solo bordes y separadores.** No sirve para texto |

### 2.1 Las dos conclusiones que cambian la implementación

**Conclusión 1 — el gris de subtítulo de la guía no es usable como texto.** `#AEABAB` está en la guía bajo «colores para tipografía → subtítulos», pero con 2,3:1 sobre blanco **no cumple AA para ningún tamaño de texto**. Se conserva para lo que sí sirve —bordes, separadores, la línea de cobranding que la propia guía define en ese color— y se introduce un gris de texto secundario accesible:

| token nuevo | HEX | contraste | por qué |
|---|---|---|---|
| `--qx-text-muted` | `#6B6B6B` | **5,3 : 1** | Texto secundario y metadatos, cumpliendo AA. Mantiene el carácter neutro del `#AEABAB` de la marca |
| `--qx-border` | `#AEABAB` | — | El `#AEABAB` original, en su uso correcto: bordes y divisores |

**Conclusión 2 — los tres colores secundarios de acento solo funcionan como relleno.** Verde, naranja y turquesa son colores de fondo, de gráfica y de badge con texto oscuro encima. Para el mismo significado en texto o ícono hace falta una variante oscura. Se derivan tres, manteniendo el matiz de marca. Cada derivado se mide con WCAG 2.1 sobre blanco y sobre su fondo de badge (`-bg`), que es donde se pinta como texto de 12 px, y cumple AA (4,5:1) en los dos:

| significado | relleno (marca) | fondo de badge | texto / ícono (derivado) | contraste sobre blanco | contraste sobre `-bg` |
|---|---|---|---|---|---|
| Éxito / aprobado | `#5DC99A` | `#E4F5EC` | **`#1F7A52`** | **5,3 : 1** ✅ | **4,7 : 1** ✅ |
| Atención / revisión | `#F2A341` | `#FDF0DE` | **`#A05C00`** | **5,2 : 1** ✅ | **4,6 : 1** ✅ |
| Información / proceso | `#61C7D0` | `#E3F4F6` | **`#0F6C77`** | **6,1 : 1** ✅ | **5,4 : 1** ✅ |

**Conclusión 3 — la marca no tiene rojo, y este producto lo necesita.** Un sistema que rechaza evidencia, marca fraude y reporta cadenas rotas necesita un color de error. No existe en el manual. Se define uno que armoniza con el naranja de marca y cumple AA sobre blanco y sobre su fondo de badge, medido igual que los derivados:

| significado | relleno | fondo de badge | texto / ícono | contraste sobre blanco | contraste sobre `-bg` |
|---|---|---|---|---|---|
| Error / rechazado / fraude | `#E86470` | `#FBE3E5` | **`#C72432`** | **5,6 : 1** ✅ | **4,6 : 1** ✅ |

> Esta es una **extensión declarada** del manual, no una desviación silenciosa. Queda registrada aquí para que Comunicaciones pueda validarla o sustituirla por el rojo corporativo si existe uno que el manual no recoge.

---

## 3. Tokens de diseño

Fuente única de verdad. Dónde viven en el código y cómo se comprueban: §3.3.

### 3.1 CSS custom properties

```css
:root {
  /* ── Marca: principales ────────────────────────────────── */
  --qx-dark:        #211C33;   /* azul oscuro de marca   16,4:1 */
  --qx-cyan:        #61C7D0;   /* turquesa                2,0:1 → relleno */
  --qx-white:       #FFFFFF;

  /* ── Marca: secundarios ────────────────────────────────── */
  --qx-blue:        #2E13F5;   /* azul eléctrico          8,3:1 */
  --qx-purple:      #5B19D1;   /* morado                  8,4:1 */
  --qx-green:       #5DC99A;   /* verde menta             2,0:1 → relleno */
  --qx-orange:      #F2A341;   /* naranja                 2,1:1 → relleno */

  /* ── Texto ─────────────────────────────────────────────── */
  --qx-text:        #211C33;   /* títulos              */
  --qx-text-body:   #3A3A3A;   /* cuerpo               11,4:1 */
  --qx-text-muted:  #6B6B6B;   /* secundario  ← derivado 5,3:1 */
  --qx-text-link:   #2E13F5;   /* enlaces y acento     */
  --qx-text-invert: #FFFFFF;

  /* ── Superficies ───────────────────────────────────────── */
  --qx-bg:          #FFFFFF;
  --qx-bg-subtle:   #F7F7FA;   /* fondo de tarjeta y de lista */
  --qx-bg-sunken:   #EFEFF4;   /* fondo de zona embebida      */
  --qx-border:      #AEABAB;   /* ← el gris de la marca, en su uso correcto */
  --qx-border-soft: #E3E3E9;

  /* ── Estados (extensión declarada del manual) ──────────── */
  --qx-success:        #1F7A52;  --qx-success-bg: #E4F5EC;  --qx-success-fill: #5DC99A;
  --qx-warning:        #A05C00;  --qx-warning-bg: #FDF0DE;  --qx-warning-fill: #F2A341;
  --qx-danger:         #C72432;  --qx-danger-bg:  #FBE3E5;  --qx-danger-fill:  #E86470;
  --qx-info:           #0F6C77;  --qx-info-bg:    #E3F4F6;  --qx-info-fill:    #61C7D0;
  --qx-neutral:        #6B6B6B;  --qx-neutral-bg: #F0F0F3;  --qx-neutral-fill: #AEABAB;

  /* ── Tipografía ────────────────────────────────────────── */
  --qx-font: 'Lato', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  --qx-font-mono: 'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace;

  --qx-size-display: 40px;  --qx-lh-display: 1.15;
  --qx-size-h1:      32px;  --qx-lh-h1:      1.20;
  --qx-size-h2:      24px;  --qx-lh-h2:      1.25;
  --qx-size-h3:      20px;  --qx-lh-h3:      1.30;
  --qx-size-body:    16px;  --qx-lh-body:    1.55;
  --qx-size-sm:      14px;  --qx-lh-sm:      1.45;
  --qx-size-xs:      12px;  --qx-lh-xs:      1.40;

  --qx-weight-regular: 400;
  --qx-weight-semibold: 700;
  --qx-weight-bold: 700;

  /* ── Espaciado: escala de 4 px ─────────────────────────── */
  --qx-space-1: 4px;   --qx-space-2: 8px;   --qx-space-3: 12px;
  --qx-space-4: 16px;  --qx-space-5: 24px;  --qx-space-6: 32px;
  --qx-space-7: 48px;  --qx-space-8: 64px;

  /* ── Radios: la guía fija 8 px para botón ──────────────── */
  --qx-radius-sm:   4px;
  --qx-radius:      8px;    /* ← valor normativo de la guía */
  --qx-radius-lg:   12px;
  --qx-radius-pill: 999px;

  /* ── Elevación: sombras suaves, nunca pesadas ──────────── */
  --qx-shadow-1: 0 1px 2px rgba(33, 28, 51, .06), 0 1px 3px rgba(33, 28, 51, .04);
  --qx-shadow-2: 0 2px 8px rgba(33, 28, 51, .08), 0 1px 3px rgba(33, 28, 51, .04);
  --qx-shadow-3: 0 8px 24px rgba(33, 28, 51, .12);

  /* ── Foco: obligatorio, visible y opaco, en el color del enlace (≥ 3:1: 7,2:1 sobre --qx-bg-sunken) ── */
  --qx-focus-ring: 0 0 0 3px var(--qx-text-link);

  /* ── Layout ────────────────────────────────────────────── */
  --qx-container:   1200px;
  --qx-container-narrow: 800px;  /* ← ancho de las plantillas de correo de la guía */
  --qx-tap-min:     44px;        /* objetivo táctil mínimo */
}
```

### 3.2 JSON (para generadores de tema y Tailwind)

```json
{
  "color": {
    "brand":   { "dark": "#211C33", "cyan": "#61C7D0", "blue": "#2E13F5",
                 "purple": "#5B19D1", "green": "#5DC99A", "orange": "#F2A341" },
    "text":    { "default": "#211C33", "body": "#3A3A3A", "muted": "#6B6B6B",
                 "link": "#2E13F5", "invert": "#FFFFFF" },
    "surface": { "base": "#FFFFFF", "subtle": "#F7F7FA", "sunken": "#EFEFF4" },
    "border":  { "default": "#AEABAB", "soft": "#E3E3E9" },
    "state":   {
      "success": { "fg": "#1F7A52", "bg": "#E4F5EC", "fill": "#5DC99A" },
      "warning": { "fg": "#A05C00", "bg": "#FDF0DE", "fill": "#F2A341" },
      "danger":  { "fg": "#C72432", "bg": "#FBE3E5", "fill": "#E86470" },
      "info":    { "fg": "#0F6C77", "bg": "#E3F4F6", "fill": "#61C7D0" },
      "neutral": { "fg": "#6B6B6B", "bg": "#F0F0F3", "fill": "#AEABAB" }
    },
    "mapa":    {
      "sec":       { "1": "#EDA759", "2": "#E68931", "3": "#DA6912", "4": "#C74C09", "5": "#AD3617", "6": "#8B2419" },
      "div":       { "neg_3": "#2953A5", "neg_2": "#4C82C6", "neg_1": "#83B1E1", "cero": "#D0CFD2",
                     "pos_1": "#E29967", "pos_2": "#CF5B28", "pos_3": "#A12D1A" },
      "suprimido": { "fill": "#C5C2CB", "trama": "#65616D" },
      "sin_datos": "#E8E7EB",
      "borde":     { "default": "#FFFFFF", "seleccion": "#211C33" },
      "resalte":   "#FFFFFF"
    },
    "grafica": {
      "1": "#3D2BF0", "2": "#C96A12", "3": "#0E9AA0", "4": "#A044D8", "5": "#2F9C5F",
      "contexto": "{color.text.muted}",
      "oscuro": { "1": "#7B6CFF", "2": "#C97524", "3": "#1F9CA1", "4": "#A462DE", "5": "#379A62" }
    },
    "contraste_alto": {
      "claro": {
        "text":    { "default": "#211C33", "body": "#211C33", "muted": "#211C33", "link": "#2E13F5" },
        "surface": { "base": "#FFFFFF", "subtle": "#F7F7FA", "sunken": "#EFEFF4" },
        "border":  { "default": "#4A4459", "soft": "#7C768D" },
        "state":   {
          "success": { "fg": "#065C3B", "bg": "#EBFBF3", "fill": "#065C3B" },
          "warning": { "fg": "#764305", "bg": "#FFF5E8", "fill": "#764305" },
          "danger":  { "fg": "#A20720", "bg": "#FFF4F4", "fill": "#A20720" },
          "info":    { "fg": "#005963", "bg": "#EAFBFD", "fill": "#005963" },
          "neutral": { "fg": "#4F4F4F", "bg": "#F6F6F9", "fill": "#4F4F4F" }
        },
        "mapa":    {
          "suprimido": { "trama": "#4A4459" },
          "borde":     { "default": "#FFFFFF", "seleccion": "#000000" },
          "resalte":   "#FFFFFF"
        }
      },
      "oscuro": {
        "text":    { "default": "#F5F4F8", "body": "#F5F4F8", "muted": "#F5F4F8", "link": "#AEA5FE" },
        "surface": { "base": "#000000", "subtle": "#211C33", "sunken": "#0F0C17" },
        "border":  { "default": "#A19CB0", "soft": "#7C768D" },
        "state":   {
          "success": { "fg": "#6FD9A6", "bg": "#001C0D", "fill": "#6FD9A6" },
          "warning": { "fg": "#F5B968", "bg": "#221200", "fill": "#F5B968" },
          "danger":  { "fg": "#FE8F97", "bg": "#2D060C", "fill": "#FE8F97" },
          "info":    { "fg": "#7FD6E0", "bg": "#001A1E", "fill": "#7FD6E0" },
          "neutral": { "fg": "#B2ADC1", "bg": "#17141F", "fill": "#B2ADC1" }
        },
        "mapa":    {
          "suprimido": { "trama": "#C9C4D6" },
          "borde":     { "default": "#000000", "seleccion": "#FFFFFF" },
          "resalte":   "#000000"
        }
      }
    }
  },
  "font": { "sans": "Lato", "mono": "JetBrains Mono" },
  "radius": { "sm": 4, "base": 8, "lg": 12, "pill": 999 },
  "space": [4, 8, 12, 16, 24, 32, 48, 64]
}
```

### 3.3 Dónde viven

| archivo | contenido |
|---|---|
| `apps/web/src/styles/tokens.css` | El bloque `:root` de §3.1 y el modo oscuro de §12, declarado con los mismos valores en `@media (prefers-color-scheme: dark)` y en `:root[data-theme="dark"]`; el alto contraste (`:root[data-contraste="alto"]` y su variante oscura, también en los dos bloques oscuros), la escala de texto (`:root[data-texto]`) de §11, los tokens del mapa territorial de §3.4 en los cuatro temas y la paleta de gráficas de §3.5. Única ubicación de colores hexadecimales en `apps/web/src` |
| `apps/web/src/styles.css` | Tailwind CSS 4 en modo CSS-first: `@theme inline` expone cada token como utilidad (`bg-qx-bg-subtle`, `text-qx-muted`, `rounded-qx`) que emite `var(--qx-*)` y sigue el modo oscuro. No existe `tailwind.config.ts` |
| `packages/contracts/design/quipux-tokens.json` | El JSON de §3.2 con los mismos valores que `tokens.css`; lo consume `apps/web/scripts/generar-iconos.mjs` para los íconos de la PWA |

`apps/web/scripts/auditar-contraste.mjs` (`pnpm --filter web contraste`, incluido en `pnpm --filter web check`) mide los pares de texto sobre `--qx-bg`, `--qx-bg-subtle` y el `-bg` de cada estado en claro y oscuro con 4,5:1, el anillo de foco con 3:1 y el alto contraste de §11.1 (texto con 7:1; bordes, rellenos y anillo con 3:1), y comprueba que los bloques oscuros coinciden. `apps/web/scripts/comparar-tokens.mjs` (también en `check`) exige que `quipux-tokens.json` declare los mismos colores del tema claro, del alto contraste, del mapa (§3.4) y de las gráficas en claro y en oscuro (§3.5) que `tokens.css`: un cambio de color actualiza este documento y los dos archivos a la vez. Ningún color se escribe a mano en un componente.

### 3.4 Mapa territorial

El mapa de `/backoffice/mapa` (pestaña «Territorios») colorea municipios, comunas y barrios con sus propias rampas. Son
tokens aparte porque cumplen otra función que la paleta de estados: codifican magnitud y polaridad, nunca un estado.

| token | claro | oscuro | alto contraste claro | alto contraste oscuro | uso |
|---|---|---|---|---|---|
| `--qx-mapa-sec-1` … `-6` | `#EDA759` `#E68931` `#DA6912` `#C74C09` `#AD3617` `#8B2419` | `#892B20` `#AC3A1D` `#CA531A` `#E16F1E` `#F39136` `#FFB96D` | como claro | como oscuro | Rampa de calor de 6 clases (reportes, densidad, tasas) solo para valores > 0. La clase 1 es la más cercana al fondo |
| `--qx-mapa-div-neg-3` … `-neg-1` | `#2953A5` `#4C82C6` `#83B1E1` | `#85B4F0` `#5286D3` `#3057A3` | como claro | como oscuro | Variación: el territorio bajó frente al periodo anterior (neg-3 = la mayor baja) |
| `--qx-mapa-div-cero` | `#D0CFD2` | `#3D3C40` | como claro | como oscuro | Variación en torno a cero: gris neutro, sin matiz |
| `--qx-mapa-div-pos-1` … `-pos-3` | `#E29967` `#CF5B28` `#A12D1A` | `#953922` `#D16022` `#F09C59` | como claro | como oscuro | Variación: el territorio subió (pos-3 = la mayor subida) |
| `--qx-mapa-suprimido` | `#C5C2CB` | `#373341` | `#C5C2CB` | `#373341` | Relleno de lo oculto por privacidad (n < k) |
| `--qx-mapa-suprimido-trama` | `#65616D` | `#A7A1B2` | `#4A4459` | `#C9C4D6` | Trama diagonal a 45° sobre ese relleno |
| `--qx-mapa-sin-datos` | `#E8E7EB` | `#27252C` | `#E8E7EB` | `#27252C` | La métrica no se puede calcular (denominador 0 o cifra de origen oculta) |
| `--qx-mapa-cero` | `#D0CFD2` | `#3D3C40` | `#D0CFD2` | `#3D3C40` | «Sin reportes»: territorio con 0 publicado, fuera de la rampa de calor |
| `--qx-mapa-borde` | `#FFFFFF` | `#16121F` | `#FFFFFF` | `#000000` | Hueco de 1 px entre territorios, en el color de la superficie |
| `--qx-mapa-borde-seleccion` | `#211C33` | `#FFFFFF` | `#000000` | `#FFFFFF` | Núcleo del anillo de selección (3 px) |
| `--qx-mapa-resalte` | `#FFFFFF` | `#0F0C17` | `#FFFFFF` | `#000000` | Halo del anillo de selección, opuesto al núcleo |

Reglas:

- **Secuencial = calor en un solo arco de matiz.** Ámbar → rojo, con el matiz OKLCH dentro de 40° y la luminosidad
  monótona (ΔL ≥ 0,06 entre clases). La clase 1 queda a ≥ 2:1 del fondo para que un territorio con pocos reportes siga
  leyéndose como marca. En oscuro el ancla se invierte: la clase baja se acerca al fondo (rojo profundo) y la alta brilla
  (ámbar), en lugar de copiar los valores del claro. Siempre va con leyenda de escala en HTML.
- **Divergente 3 + 1 + 3.** Dos polos opuestos (azul = baja, naranja-rojo = sube) con el mismo número de pasos y un gris
  neutro en el centro, que se lee como «sin cambio». La escala es simétrica alrededor de cero.
- **Cero no es calor.** Un territorio con 0 reportes publicado se pinta con el neutro `--qx-mapa-cero` («Sin reportes», con su
  cuenta en la leyenda) y las clases de calor se calculan solo sobre los territorios con reportes; así la rampa arranca en el
  primer territorio que sí tiene reportes y no tiñe de ámbar lo vacío.
- **Lo oculto nunca se confunde con un valor.** Relleno gris más trama diagonal (el `decal` de ECharts) y el texto
  «Oculto por privacidad (n < k)» en la leyenda, el tooltip y la tabla: se distingue por trama y etiqueta, no solo por
  color, y nunca se muestra como 0. «Sin dato» es otro gris, sin trama.
- **Anillo doble de selección.** Ningún color único alcanza 3:1 contra todas las clases de una rampa legible, así que
  la selección es un núcleo de 3 px (`--qx-mapa-borde-seleccion`) con un halo (`--qx-mapa-resalte`) en el tono
  opuesto: núcleo y halo ≥ 3:1 entre sí, el núcleo ≥ 3:1 sobre la superficie y cada relleno ≥ 3:1 frente a uno de los
  dos. La selección también se nombra en texto (migas, panel de detalle y fila del ranking).
- **El texto nunca lleva el color de la clase.** Las etiquetas sobre el mapa usan `--qx-text` con un halo de
  `--qx-bg`; las cifras van en la leyenda, el ranking, la tabla y el panel con los tokens de texto.

Validación: las tres rampas pasan `validate_palette.js --ordinal` de la skill dataviz en claro (fondo `#FFFFFF`),
oscuro (`#16121F`) y alto contraste oscuro (`#000000`); `scripts/auditar-contraste.mjs` mide en los cuatro temas el
anillo doble, la trama y la clase de cada rampa más cercana al fondo (`auditarMapa`) y que cada rampa se aleje del
fondo clase a clase (`problemasRampasMapa`); `scripts/comparar-tokens.mjs` exige los 20 tokens en
`color.mapa` y, en `color.contraste_alto.<tema>.mapa`, los cuatro que el alto contraste redefine (trama, borde, núcleo y
halo); las rampas del alto contraste se heredan del tema claro u oscuro.

### 3.5 Gráficas

Las gráficas del backoffice (métricas y mapas, `apps/web/src/app/compartido/graficas`) tienen su propia paleta
categórica. Los colores de estado (§5.1) no son series: una serie pintada de verde o de rojo se leería como «bien» o
«mal» aunque no lo sea.

| token | claro | oscuro | alto contraste | uso |
|---|---|---|---|---|
| `--qx-grafica-1` | `#3D2BF0` azul | `#7B6CFF` | como su tema | Primera serie o entidad |
| `--qx-grafica-2` | `#C96A12` naranja | `#C97524` | como su tema | Segunda |
| `--qx-grafica-3` | `#0E9AA0` turquesa | `#1F9CA1` | como su tema | Tercera |
| `--qx-grafica-4` | `#A044D8` morado | `#A462DE` | como su tema | Cuarta |
| `--qx-grafica-5` | `#2F9C5F` verde | `#379A62` | como su tema | Quinta |
| `--qx-grafica-contexto` | `var(--qx-text-muted)` | `var(--qx-text-muted)` | `var(--qx-text-muted)` | Series de fondo, «otros», referencia |

Rampa secuencial de las gráficas (mapas de calor en tabla, calendario día × hora): la de §3.4, `--qx-mapa-sec-1` … `-6`,
con `--qx-mapa-cero` para el 0. Divergente: la de §3.4.

Reglas:

- **La forma antes que el color.** Un número solo es una tarjeta (stat tile), no una gráfica; comparaciones por barras,
  evolución por líneas, intervalos y matrices en tablas HTML.
- **El color sigue a la entidad.** Cada entidad (una categoría, un estado, un código, un resultado) tiene su color por su
  clave, según un orden canónico fijo de su catálogo, no según las series que se ven: la primera de ese orden es
  `--qx-grafica-1`, y un filtro que oculta series nunca repinta las que quedan. Con más de 5 entidades en el catálogo, las
  5 primeras llevan color y el resto va en el gris de contexto: si varias aparecen en la misma gráfica se agrupan en
  «Otros» cuando son conteos (se suman) y, en líneas de tasas, cada una conserva su nombre en ese gris.
- **Un color, un significado por vista.** Dentro de una misma vista, dos gráficas que comparten un color muestran la misma
  entidad; lo que no la comparte va en el contexto con su rótulo.
- **Estados solo con ícono y texto.** Cumplir o no una meta, lo simulado y los avisos usan los tokens de estado con su
  ícono y su palabra, nunca como color de una serie.
- **Marcas.** Barras de hasta 24 px con esquina de 4 px solo en el extremo del dato; líneas de 2 px; marcadores de al
  menos 8 px con un anillo de 2 px del color de la superficie. Rejilla y ejes de 1 px, sólidos (nunca discontinuos), en
  `--qx-border-soft`; etiquetas de eje en `--qx-text-muted`.
- **El texto nunca lleva el color de la serie.** Etiquetas, cifras y leyendas usan los tokens de texto; el color de la
  serie va en la muestra (punto, línea o barra) al lado del texto.
- **Leyenda solo con dos series o más**, y etiquetas directas en los puntos que importan. El tooltip nunca es la única vía:
  toda gráfica lleva su tabla accesible (`qx-tabla-datos`) con las cifras exactas.
- **Superficies.** Las gráficas se dibujan sobre `--qx-bg` o `--qx-bg-subtle`, donde cada serie alcanza 3:1; la zona
  embebida (`--qx-bg-sunken`) solo sirve de área de fondo, no de lienzo.
- **Recarga sin salto.** Al cambiar un filtro la gráfica anterior queda a opacidad reducida hasta que llega la nueva; con
  movimiento reducido no hay animación.

Validación: la paleta pasa `validate_palette.js` de la skill dataviz en claro (fondo `#FFFFFF` y `#F7F7FA`) y en oscuro
(`#16121F`, `#211C33` y `#000000`): luminosidad y croma dentro de banda, separación entre vecinas ≥ 10,9 de ΔE con
daltonismo y ≥ 22 con visión normal, y 3:1 frente a la superficie. `scripts/auditar-contraste.mjs` mide cada serie ≥ 3:1
sobre `--qx-bg` y `--qx-bg-subtle` en los cuatro temas (`auditarGraficas`) y que no falte ni se repita ninguna
(`problemasGraficas`); `scripts/comparar-tokens.mjs` exige `color.grafica` (claro), `color.grafica.oscuro` y el alias
`color.grafica.contexto` = `{color.text.muted}`. El alto contraste hereda la paleta del tema claro u oscuro.

---

## 4. Tipografía

### 4.1 Qué fuente, dónde

| uso | fuente | de dónde sale |
|---|---|---|
| **Toda la interfaz web** | **Lato** | La guía la designa explícitamente para «uso web (sitio oficial, plantillas de correo)» |
| Materiales gráficos (video-pitch, propuesta impresa) | Bw Modelica | Fuente de marca general |
| Logotipo de Quipux | Brandon Grotesque | **Solo el logo de Quipux.** Nunca en cuerpos de texto. Las letras de QTPillo no son una fuente: se dibujan con los trazos del símbolo (§6) |
| Documentos jurídicos y técnicos | Arial | Aplica a la propuesta de 10 páginas si se entrega como documento formal |
| Datos técnicos monoespaciados | JetBrains Mono | **Extensión declarada**: hashes, placas y números de expediente necesitan ancho fijo, y el manual no cubre el caso |

**Carga de las fuentes** (solo los pesos que se usan, para no penalizar la PWA en 3G): Lato 400 y 700 y JetBrains Mono 400 se sirven desde el propio origen con `@fontsource` (SIL Open Font License 1.1), subconjunto `latin` (tildes, ñ, ü, ¿, ¡ y comillas tipográficas incluidas), en `apps/web/src/styles/fuentes.css`:

```css
@import '@fontsource/lato/latin-400.css';
@import '@fontsource/lato/latin-700.css';
@import '@fontsource/jetbrains-mono/latin-400.css';
```

Cada `@font-face` trae `font-display: swap`. Ninguna visita contacta a un servicio de fuentes de terceros: la CSP solo admite `font-src 'self'` ([`web.md`](web.md) §10) y el service worker precarga los `.woff2` (§12 de `web.md`).

El peso 600 (semibold) **no existe en Lato**; donde el sistema pide semibold se usa 700: por eso `--qx-weight-semibold` vale 700 en §3.1 y en `tokens.css`.

### 4.2 Escala

La guía fija H1 32 px, H2 20-28 px, cuerpo 16 px y botón 16 px bold. Se completa hacia arriba y hacia abajo manteniendo la proporción:

| rol | tamaño | peso | color | uso |
|---|---|---|---|---|
| Display | 40 / 1,15 | 700 | `--qx-text` | Solo la portada de `/verificar` y el título del backoffice |
| H1 | 32 / 1,20 | 700 | `--qx-text` | Título de pantalla |
| H2 | 24 / 1,25 | 700 | `--qx-text` | Sección |
| H3 | 20 / 1,30 | 700 | `--qx-text` | Bloque dentro de una sección |
| Cuerpo | 16 / 1,55 | 400 | `--qx-text-body` | Texto general. **Nunca menos de 16 px en la PWA**: es el tamaño mínimo que evita el zoom automático de iOS en campos de formulario |
| Pequeño | 14 / 1,45 | 400 | `--qx-text-muted` | Metadatos, ayudas, pies de tabla |
| Micro | 12 / 1,40 | 400 | `--qx-text-muted` | Solo etiquetas de badge y leyendas de gráfica |
| Dato técnico | 14 / 1,40 | 400 | `--qx-text-body` | **Mono.** Hashes, placas, `QTP-2026-000342` |

```css
h1 { font: var(--qx-weight-bold) var(--qx-size-h1)/var(--qx-lh-h1) var(--qx-font); color: var(--qx-text); }
h2 { font: var(--qx-weight-bold) var(--qx-size-h2)/var(--qx-lh-h2) var(--qx-font); color: var(--qx-text); }
p  { font: var(--qx-weight-regular) var(--qx-size-body)/var(--qx-lh-body) var(--qx-font); color: var(--qx-text-body); }
code, .qx-mono { font-family: var(--qx-font-mono); font-size: var(--qx-size-sm); letter-spacing: -.01em; }
```

### 4.3 Regla para hashes y expedientes

Un SHA-256 son 64 caracteres que nadie lee de corrido. Se presenta siempre así:

```
Huella SHA-256   a3f9c1e2…7d4b0f  [copiar]
                 ─────────────── mono, 14 px, con los 8 primeros y los 6 últimos
```

El valor completo va en `title` y en el portapapeles; el truncado es visual. **Nunca se parte un hash en dos líneas.**

---

## 5. Semántica de color del dominio

La guía define un uso semántico del color para **comunicación interna** (azul = anuncios, morado = celebraciones, verde = bienestar, naranja = cumpleaños). Ese mapa **no se traslada** a un producto de foto-detección: aquí «naranja» tiene que significar «necesita revisión», no «cumpleaños».

> **Desviación declarada.** Se conserva el principio de la guía —*el color es una categoría, no una decoración*— y se sustituye el diccionario por uno propio del dominio. El azul eléctrico sigue siendo el color por defecto y de acento, tal como manda la guía.

### 5.1 Estados del reporte

Los diez valores de `estado_reporte` mapean así:

| estado | color | relleno de badge | texto del badge | qué le decimos al ciudadano |
|---|---|---|---|---|
| `recibido` | info | `--qx-info-bg` | `--qx-info` | Recibido |
| `en_analisis` | info | `--qx-info-bg` | `--qx-info` | Analizando |
| `en_revision` | warning | `--qx-warning-bg` | `--qx-warning` | En revisión |
| `aprobado` | success | `--qx-success-bg` | `--qx-success` | Aprobado |
| `rechazado` | danger | `--qx-danger-bg` | `--qx-danger` | No procede |
| `descartado` | neutral | `--qx-neutral-bg` | `--qx-neutral` | No verificable |
| `duplicado` | neutral | `--qx-neutral-bg` | `--qx-neutral` | Ya reportado |
| `devuelto` | warning | `--qx-warning-bg` | `--qx-warning` | Reprocesando |
| `error_analisis` | danger | `--qx-danger-bg` | `--qx-danger` | Error técnico |
| `purgado` | neutral | `--qx-neutral-bg` | `--qx-neutral` | Archivado |

> **`descartado` es neutro, no rojo.** El sistema descartó por score bajo, sin intervención humana; pintarlo de rojo comunica al ciudadano una acusación de fraude que nadie ha hecho. Es tono de marca aplicado al color: *cercano, humano*.

### 5.2 Bandas de score (solo backoffice)

Recordatorio de seguridad: **el score no se le muestra nunca al ciudadano autor** (§8.3 de `sistema-antifraude.md`). Esta paleta es exclusiva del backoffice.

| banda | rango | color | tratamiento |
|---|---|---|---|
| Baja | 0-39 | `--qx-danger` | Barra roja; el reporte ya está descartado |
| Media | 40-69 | `--qx-warning` | Barra ámbar; requiere revisión reforzada |
| Alta | 70-100 | `--qx-success` | Barra verde. La etiqueta dice **«IA: evidencia auténtica»**, nunca «aprobado» |

### 5.3 Familias de señal en el score card

Once familias necesitan once matices distinguibles y accesibles. Se usa el eje azul→morado de la marca para las familias de manipulación y el turquesa→verde para las de contexto y captura, con el naranja reservado a lo que suele fallar:

| familia | color de la barra | razón |
|---|---|---|
| `ia_generada` | `#2E13F5` azul eléctrico | Es la familia de mayor peso: le corresponde el color principal |
| `recaptura` | `#5B19D1` morado | Segunda en peso, familia contigua en el eje |
| `splicing` | `#7C3AED` morado claro | Tercera; misma rama visual que recaptura porque son ambas «manipulación» |
| `duplicado` | `#0F6C77` turquesa oscuro | Cambio de rama: ya no es manipulación, es reutilización |
| `gps_hora` | `#0891A8` turquesa medio | Coherencia |
| `contexto` | `#61C7D0` turquesa | Coherencia |
| `hash_cliente` | `#1F7A52` verde oscuro | Piso de captura |
| `captura` | `#5DC99A` verde menta | Piso de captura |
| `metadatos` | `#A66000` naranja oscuro | Procedencia |
| `procedencia` | `#F2A341` naranja | Procedencia |
| `calidad` | `#AEABAB` gris | Informativa, sin peso: se pinta gris a propósito |

**El color nunca es la única señal**: cada barra lleva su etiqueta de familia y su valor numérico. Ver §11.

---

## 6. Logo, símbolo y favicon

QTPillo tiene marca propia, respaldada por Quipux: el **símbolo** (la cara QT) y las **letras** «QTPillo», dibujadas con los mismos trazos redondos. Los originales están en [`docs/marca/`](../marca/) (logo positivo, negativo y a una tinta; letras en negativo y a una tinta) y su construcción y su significado, en [`ConstruccionLogo.md`](../marca/ConstruccionLogo.md). En una línea: la Q es el ojo abierto —y un lente— con la pupila en azul eléctrico; la T es la ceja asimétrica y la nariz; el arco es el guiño; los tres trazos cortos son el instante de la captura; la cola de la Q es la sonrisa. La idea no es «te estoy vigilando», sino «lo vi, puedo registrarlo y aportar a mi ciudad»: la picardía no celebra el castigo.

### 6.1 Reglas

| regla | valor |
|---|---|
| Colores | Estructura `#211C33` (`--qx-dark`); pupila y trazos de captura `#2E13F5` (`--qx-blue`). Ningún otro color: el significado se mantiene a una tinta |
| Versiones | **Positiva** sobre fondos claros; **negativa** (blanco) sobre `#211C33`, `#2E13F5`, `#5B19D1` o el fondo del tema oscuro; **una tinta** (`currentColor`) para íconos del sistema, como el del asistente |
| Tema oscuro | La variante `marca` pinta la estructura en blanco y el acento en el azul eléctrico aclarado (`--qx-text-link`): la pupila sigue siendo el punto de atención y no hace falta contenedor |
| Proporciones | Nunca estirar, rotar, reordenar ni redibujar. El símbolo mide 715 × 452 unidades y el logo horizontal 2086 × 452. Los trazos del símbolo (48) son más gruesos que los de las letras (30): es parte del dibujo |
| Aire | Nada toca la ceja ni el ojo: el espacio entre la ceja y la Q es parte de la expresión. Área de reserva: el diámetro de la pupila en los cuatro lados |
| Tamaños mínimos | Símbolo como marca: 40 px de ancho; como ícono del sistema (el lanzador del asistente, la insignia del recibo), desde 24 px. Logo horizontal: 24 px de alto. Por debajo de 360 px de ancho, la cabecera muestra solo el símbolo |
| Sobre fotografía | **Siempre con contenedor**; nunca suelto sobre una foto |
| Relación con Quipux | Producto respaldado: «Un producto de Quipux» y el operador tecnológico aparecen en el pie y en la verificación. El símbolo retoma el lenguaje de puntos, líneas y arcos de Quipux, pero no reproduce ni sustituye su isologo |
| Movimiento | Solo con los propios trazos: dibujarlos, parpadear el ojo como un obturador, hacer «clic» con los tres trazos, mover la pupila. Sin brillos, halos ni desenfoques sobre el símbolo. Toda animación se apaga con `prefers-reduced-motion` o con «Movimiento reducido» (§11) y el estado de reposo es el símbolo completo |

### 6.2 Aplicación en QTPillo

| dónde | qué se pone |
|---|---|
| Cabecera de la PWA y del backoffice | `qx-logo` horizontal, variante `marca`, 28 px de alto; con `recorte="estrecho"` pasa a ser solo el símbolo por debajo de 360 px. En el backoffice lo acompaña la etiqueta «Backoffice · validación» |
| Héroe de la portada | `qx-simbolo-vivo` (el símbolo animado) sobre las letras (`qx-logo forma="letras"`), centrados |
| Pie ciudadano | Logo horizontal, una frase y las redes oficiales de Quipux |
| Asistente | El lanzador y la cabecera del panel usan el símbolo a una tinta (`qxAsistente`) |
| Favicon e íconos de la PWA | `public/icons/isologo.svg` es la fuente y `pnpm --filter web iconos` genera los PNG: el símbolo en positivo sobre blanco (180, 192, 512 y el maskable) y `favicon.svg`, que pasa a negativo con el navegador en oscuro |
| Splash de la PWA | `background_color` `#211C33` con el ícono sobre blanco. Mientras llega el JavaScript, `index.html` pinta el símbolo y las letras centrados (pantalla de arranque sin scripts, que respeta el tema del sistema y el movimiento reducido) |
| Vista previa al compartir | `public/compartir/qtpillo.png` (1200 × 630, Open Graph): símbolo y letras en negativo sobre `#211C33`, generada por `pnpm --filter web iconos` |
| `/verificar` y comprobante | Estructura de las plantillas de correo de la guía (§9 del manual): franja superior con el símbolo centrado y línea divisoria; franja inferior con el logo y «Un producto de Quipux» |
| Cobranding con el organismo de tránsito | `QTPillo │ [logo del organismo]` al 75 %, separados por una línea vertical `#AEABAB` de 1 pt |

Componentes: `qx-isologo` (el símbolo; `tamano` es el ancho), `qx-logo` (`horizontal` o `letras`, `alto`, `recorte`) y `qx-simbolo-vivo` (portada). La geometría es una sola: `apps/web/scripts/marca.test.mjs` comprueba que el SVG fuente, el favicon, los tres componentes, la pantalla de arranque y el ícono del asistente dibujan los mismos trazos —símbolo y letras— que `docs/marca/qtpillo-logo-positivo.svg`.

### 6.3 Manifiesto de la PWA

```json
{
  "name": "QTPillo — Foto-detección ciudadana",
  "short_name": "QTPillo",
  "description": "Reporta una infracción de tránsito con evidencia verificable.",
  "start_url": "/",
  "display": "standalone",
  "orientation": "portrait",
  "background_color": "#211C33",
  "theme_color": "#211C33",
  "icons": [
    { "src": "/icons/isologo-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/icons/isologo-512.png", "sizes": "512x512", "type": "image/png" },
    { "src": "/icons/isologo-maskable.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
  ]
}
```

El ícono `maskable` reduce el símbolo hasta que toda su diagonal cabe en el círculo seguro de Android (40 % del lado, con un 5 % de margen): es el caso en el que el área de reserva y el requisito técnico coinciden.

---

## 7. Formas, iconografía y elevación

La marca define un lenguaje visual de cuatro elementos: **punto, línea, curva, arco**, y un sistema de íconos («Activamente») de líneas finas, formas circulares concéntricas, minimalistas y **sin relleno sólido**.

| decisión | valor |
|---|---|
| Familia de íconos | Lineal, trazo **1,5 px**, extremos redondeados, sin relleno, sin sombra. **Lucide** o **Phosphor (regular)** cumplen el criterio; se elige una y no se mezclan |
| Tamaño base | 20 px en línea de texto, 24 px en botones, 32 px en estados vacíos |
| Color | Hereda el color del texto (`currentColor`). Nunca un ícono multicolor |
| Ilustración | Formas geométricas derivadas del símbolo y del lenguaje de Quipux: círculos (el ojo, el lente), arcos, puntos y trazos cortos. **No** ilustración figurativa ni mascotas: la cara QT es una marca, no un personaje |
| Elevación | Sombras suaves de los tokens. Máximo `--qx-shadow-3` y solo para modales. **Nunca sombras pesadas**: la guía lo prohíbe explícitamente para los íconos y el criterio se extiende a toda la interfaz |
| Bordes | 1 px `--qx-border-soft` por defecto. Una tarjeta se distingue por su fondo `--qx-bg-subtle`, no por una sombra fuerte |

**El símbolo como ilustración**: `qx-simbolo-vivo` (la cara QT animada) ilustra el héroe de la portada y «Quién decide» en `/infracciones/transparencia`: la mirada atenta que acompaña cada paso. Los estados vacíos usan su lente concéntrica con la pupila y los tres trazos de captura, y los pasos de un proceso se unen con el trazo corto y redondo del símbolo (líneas de tiempo, viñetas y barras de progreso).

---

## 8. Las tres superficies

QTPillo tiene tres superficies con audiencias, densidades y requisitos distintos. Compartir tokens no significa compartir densidad.

| | **PWA ciudadana** | **Backoffice de validación** | **`/verificar` público** |
|---|---|---|---|
| Quién | Cualquier persona, en la calle, con una mano | Funcionario, escritorio, sesión larga | Cualquiera, incluido un juez o un periodista, **sin sesión** |
| Objetivo | Capturar y enviar en < 30 s | Decidir con toda la información | Comprobar que un expediente no fue alterado |
| Densidad | **Baja.** Una acción por pantalla | **Alta.** Tabla, panel, atajos | Media. Documento legible |
| Ancho | Móvil primero, 1 columna | `--qx-container` 1200 px, 2-3 columnas | `--qx-container-narrow` 800 px, 1 columna |
| Tamaño mínimo de toque | **44 px** siempre | 32 px aceptable en tabla | 44 px |
| Color dominante | Blanco con acento `--qx-blue` | Blanco / `--qx-bg-subtle` | Blanco, estructura de documento |
| Muestra el score | **NUNCA** | Sí, completo | **NO** (solo integridad de la cadena) |
| Sin conexión | Obligatorio: cola local | No | No |

### 8.1 PWA ciudadana — el flujo de captura

La pantalla de captura es la pieza donde el pilar «Simple» se juega todo.

```
┌─────────────────────────────────┐
│  ◀  QTPillo              ⓘ      │  ← barra mínima; el logo va en el menú, no aquí
├─────────────────────────────────┤
│ [Detección asistida]            │  ← indicador del detector: cargando, activo o
│                                 │     «Selección manual»
│   ┌ Carro · 87 % ┐              │  ← cajas del detector en vivo: solo esquinas,
│   └              ┘              │     con rótulo de clase y confianza
│        VISOR EN VIVO            │  ← getUserMedia a pantalla completa
│        (getUserMedia)           │
│  ┏ Vehículo marcado · Carro ┓   │  ← al tocar una caja se fija en --qx-blue:
│  ┗                          ┛   │     esquinas que se contraen, halo y lupa 2×
├─────────────────────────────────┤
│  ◉ GPS  ±8 m        ⏱ 14:32     │  ← estado en vivo, 14 px, --qx-text-muted
│                                 │
│         ╭─────────────╮         │
│         │      ◉      │         │  ← disparador 72 px, --qx-dark, centrado
│         ╰─────────────╯         │     alcanzable con el pulgar
│                                 │
│   Toca el vehículo antes de     │  ← una sola instrucción, 16 px
│   disparar                      │
│  ┆ ▣ Subir desde galería       ┆│  ← solo con PUBLIC_CAPTURA_GALERIA=demo:
└─────────────────────────────────┘     secundario, borde punteado
```

**Decisiones de diseño con motivo**:

| decisión | por qué |
|---|---|
| **La captura es en vivo; la galería existe solo en el modo demo declarado** | La evidencia nace en el momento: sin `PUBLIC_CAPTURA_GALERIA=demo` no hay botón ni `<input type="file">`, y quien quiera subir una imagen ajena o generada tiene que fotografiar su pantalla, un canal que el motor anti-fraude detecta. Con el modo demo, «Subir desde galería» aparece debajo del disparador como acción secundaria (borde punteado de 1,5 px `--qx-border`, sin relleno) con la insignia «Modo demo» (`--qx-warning-bg` con texto `--qx-warning`), para que nunca compita con la captura ni se confunda con ella; la revisión y el recibo marcan la foto «Foto de galería (modo demo)» y el reporte se declara `origen_captura = galeria`, que el análisis trata con más cautela sin vetarlo ([decisiones.md](decisiones.md) DA-61) |
| **El vehículo se marca antes de disparar** («lock-on», §9.6) | Sin vehículo marcado no hay disparo. El detector de la PWA dibuja una caja sobre cada vehículo del visor; tocar una la fija y el objetivo la sigue mientras el ciudadano encuadra. Marcar sobre la caja, y no sobre un punto, deja claro qué vehículo se denuncia cuando hay varios en la escena |
| El detector ayuda, pero **no es condición** | El modelo corre en el teléfono (MediaPipe con EfficientDet-Lite0) y ni los fotogramas ni las cajas salen de él. Mientras carga, si el teléfono no puede ejecutarlo o si no se descargó, el indicador dice «Selección manual» y el tap con retículo animado sigue marcando el vehículo: la captura nunca depende del detector |
| El disparador está **abajo y centrado**, 72 px | Alcance del pulgar con una mano. La captura ocurre de pie, en la calle, a veces con prisa |
| El estado de GPS es **visible antes** de disparar | Sin coordenadas no hay reporte; enterarse después de disparar es una frustración evitable |
| El consentimiento (Ley 1581) se pide **una vez, antes** de la primera captura | No se interrumpe el flujo en cada foto. Se guarda el hash del texto exacto aceptado |
| Máximo **3 fotos** | Límite del modelo de datos; se muestra como «2 de 3», no como un error al intentar la cuarta |
| El progreso de subida no bloquea | La cola offline acepta el reporte aunque no haya red; el ciudadano puede irse |

### 8.2 Backoffice — la pantalla de decisión

Dos columnas: evidencia a la izquierda, argumento a la derecha, decisión abajo y siempre visible.

```
┌────────────────────────────────────┬─────────────────────────────────┐
│  QTP-2026-000342     [En revisión] │  Score 52/100    [banda media]  │
├────────────────────────────────────┤  ▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░░           │
│                                    │                                 │
│                                    │  ▸ ia_generada        −23,1  ⚠  │
│         EVIDENCIA REDACTADA        │  ▸ gps_hora            −3,7  ⚠  │
│         + overlays de detección    │  ▸ recaptura           +20,2    │
│         + mapa forense (toggle)    │  ▸ duplicado           +14,6    │
│                                    │  ▸ contexto             +7,9    │
│                                    │  ▸ captura             +12,3    │
│  [original] [redactada] [mapa]     │  ▸ …                            │
│                                    │                                 │
│  ⓘ Ver el original registra un     │  Omitidas: splicing, osm        │
│    acceso en la cadena de custodia │  Vetos: ninguno                 │
├────────────────────────────────────┼─────────────────────────────────┤
│  Propuesta IA:  C.02 lit. a  (0,84)│  Motor de reglas: no aplica     │
│  «Vehículo sobre andén…»           │  ⚠ Regla sin cotejar            │
├────────────────────────────────────┴─────────────────────────────────┤
│  Código ▾  Literal ▾   Motivo ______   [ Rechazar ]  [ Aprobar ]     │
└──────────────────────────────────────────────────────────────────────┘
```

| decisión | por qué |
|---|---|
| La **evidencia redactada es la vista por defecto** | Minimización: el validador no necesita ver rostros de terceros para decidir |
| Ver el original exige un clic **y avisa** que queda registrado | El acceso emite un evento en la cadena de custodia. Que el aviso sea explícito es debido proceso, no fricción |
| El score card ordena por **penalización descendente** | Lo primero que ve el validador es qué está mal, no una lista alfabética |
| Las señales omitidas se muestran, no se ocultan | Un score calculado sobre 12 de 17 señales debe declararlo |
| El botón **Aprobar** exige código y literal confirmados | El VLM propone; la persona imputa. La interfaz no permite «aprobar la propuesta» de un clic |
| La advertencia «regla sin cotejar» es **ámbar y persistente** | Ninguna sanción automática con una regla no verificada |
| **Aprobar** y **Rechazar** tienen el mismo peso visual | Un botón de aprobar más grande sesga la decisión |

### 8.3 `/verificar` — la superficie pública

Es la única pantalla que se parece a un **documento oficial**, y adopta la estructura de las plantillas de correo de la guía: franja superior con el símbolo de QTPillo y línea divisoria, contenido a 800 px, franja inferior con el logo completo y «Un producto de Quipux».

```
              ◉‿  (símbolo de QTPillo centrado)
    ──────────────────────────────────────
    Verificación pública de expediente

    QTP-2026-000342                    ✓ Cadena íntegra
    Estado: Aprobado · 05 sep 2026
    Medellín · C.02 · Ley 769/2002 art. 131 lit. C.2

    Evidencias registradas          3
      #1  original    a3f9c1e2…7d4b0f   1,42 MB   ✓ huella del cliente coincide
      #2  redactada   7b1d0e55…3c9a21   0,88 MB
      #3  miniatura   0e4a91cc…88fd10   0,04 MB

    Cadena de custodia
      9 eventos · génesis 0000…0000 · cabeza 4f7a…c012
      Sellado en Bitcoin (OpenTimestamps) · confirmado 04 sep 2026
      Firmado con Ed25519 · huella de clave 8c1f…9a20

    Este expediente no contiene datos personales.
    ──────────────────────────────────────
              QTPillo · Un producto de Quipux  (logo completo)
```

| decisión | por qué |
|---|---|
| **Sin datos personales, y se dice explícitamente** | La página es pública y anónima; declararlo es parte de la garantía |
| La hora se muestra truncada al **minuto**, la fecha de decisión al **día** | Minimización: la hora exacta permitiría correlacionar a la persona |
| Los hashes se muestran **truncados con copia al portapapeles** | 64 caracteres × 9 eventos es ilegible; el valor completo está a un clic |
| El resultado de la verificación es **binario y arriba** | ✓ íntegra / ✗ rota. Es la única pregunta que trae al visitante |
| No hay navegación ni menú | Es un documento, no una app |

---

## 9. Componentes de dominio

Componentes que no existen en un manual de marca corporativo porque son propios de este producto.

### 9.1 `ScoreCard`

La pieza «memorable» del producto. Reglas:

| regla | valor |
|---|---|
| Total | Número grande (`--qx-size-display`), con la banda como etiqueta al lado, **nunca** solo |
| Barra por familia | Barra horizontal apilada con el color de §5.3, ordenada por penalización descendente |
| Cada línea muestra | familia · señal · valor crudo · puntaje · peso efectivo · **aporta** · **penaliza** |
| Explicación | La frase en español de la señal, ≤ 300 caracteres, en `--qx-size-sm` |
| Omitidas y vetos | Bloques aparte, siempre presentes aunque estén vacíos |
| Verificación aritmética | Se muestra `Σ contribución = score bruto` como pie de tabla. Si no cuadra, la interfaz lo marca en rojo: es un fallo del sistema, no un detalle |

### 9.2 `EvidenceViewer`

| regla | valor |
|---|---|
| Vista por defecto | **Redactada** |
| Pestañas | `redactada` · `original` (con aviso) · `mapa forense` (solo si existe) |
| Overlays | Se dibujan en cliente desde `evidencias.detecciones`; **no se guarda imagen anotada** |
| Interacción | Zoom y desplazamiento; el vehículo objetivo se resalta con `--qx-blue` y los demás con `--qx-border` |
| Mapa forense | Superposición con opacidad regulable, escala de calor de `--qx-info-fill` a `--qx-danger` |

### 9.3 `ChainTimeline`

| regla | valor |
|---|---|
| Forma | Línea vertical con un punto por evento — el «punto» y la «línea» del lenguaje de formas de la marca |
| Cada evento | Secuencia · acción · tipo de actor · hora del servidor · hash truncado |
| Verificación | Un punto verde si el hash recalculado coincide; rojo con `primera_ruptura` destacada si no |
| Origen | Los eventos de custodia (encadenados, verificables) se distinguen visualmente de los de auditoría (operativos, sin hash) |

### 9.4 `StateBadge`, `SignalChip`, `PlateTag`

| componente | forma |
|---|---|
| `StateBadge` | Píldora `--qx-radius-pill`, fondo `-bg`, texto `-fg` del estado, 12 px, con un punto de 6 px del color `-fill` a la izquierda. **Texto siempre presente**, el color no basta |
| `SignalChip` | Rectángulo `--qx-radius-sm` con el color de familia como borde izquierdo de 3 px |
| `PlateTag` | Mono, 14 px, fondo `--qx-bg-sunken`, tracking ligeramente aumentado. Si `placa_legible = false`, se muestra `— ilegible —` en `--qx-text-muted`, nunca una placa a medias |

### 9.5 Estados vacíos, de carga y de error

| estado | tratamiento |
|---|---|
| Vacío | Ilustración geométrica concéntrica derivada del símbolo + una frase + la acción principal. Nunca solo «No hay datos» |
| Cargando | **Esqueleto** con la forma del contenido, no un spinner. El spinner solo para acciones puntuales |
| Error de red en la PWA | «Guardado en tu dispositivo. Se enviará cuando haya conexión.» Con el contador de la cola. **Nunca «Error»** |
| Error del servidor | Mensaje humano + código corto para soporte. Nunca el mensaje técnico crudo |

### 9.6 `SeleccionVehiculo` (`qx-seleccion-vehiculo`)

Selección «lock-on» del vehículo objetivo. Se superpone al medio: el visor en vivo (`ajuste = cover`) o la foto completa de la galería en modo demo (`ajuste = contain`, sin recorte). Recibe las detecciones del detector del dispositivo y devuelve el punto marcado y, si hubo, la caja fijada; la caja viaja en `metadatos_captura.objetivo` como dato informativo, nunca como evidencia.

| pieza | forma y tokens |
|---|---|
| Indicador | Píldora `--qx-radius-pill` arriba a la izquierda, fondo `--qx-dark`, texto `--qx-white` en `--qx-size-xs`: «Detección asistida cargando…», «Detección asistida · toca el vehículo», «Detección asistida» o «Selección manual» |
| Cajas del detector | Solo las cuatro esquinas (14 px, trazo 2 px `--qx-white` con sombra de 1 px `--qx-dark`, opacidad 0,85), que siguen al vehículo con una transición lineal de 110 ms. Rótulo «Carro · 87 %» (Carro, Camión, Bus, Moto, Bicicleta) sobre `--qx-dark`, texto `--qx-white` negrita en `--qx-size-xs`, `--qx-radius-sm`; dentro de la caja si no cabe encima. Hasta seis vehículos a la vez |
| Vehículo fijado | Esquinas de 20 px y 3 px en `--qx-blue` que se contraen desde fuera con un rebote (320 ms), un halo `--qx-blue` que late una vez (700 ms) y el rótulo «Vehículo marcado · Carro 87 %» sobre `--qx-blue` en `--qx-size-sm`. Una lupa 2× de 112 px confirma la zona tocada durante 1,4 s sin tapar nunca el rótulo ni la caja: va debajo de la caja, si no cabe a un lado (bajo la línea del rótulo) y, si tampoco, en la esquina libre del visor más alejada del rótulo. El objetivo sigue al vehículo entre fotogramas; si sale del cuadro, la marca se queda quieta |
| Lupa | Círculo de 112 px con la zona tocada ampliada 2×, borde 3 px `--qx-white` y `--qx-shadow-3`; aparece por encima del dedo (por debajo si no cabe) durante 1,4 s |
| Háptica | Vibración de 30 ms al fijar, si el dispositivo la admite |
| Marca manual | Tocar fuera de las cajas, o un detector cargando o no disponible, deja el retículo `qx-reticulo`: cuatro esquinas de 2 px `--qx-blue` con halo `--qx-white` que convergen sobre el punto, un anillo que se cierra y el punto central, en 220 ms. Es la misma geometría de «punto que converge» del isologo (§7) |
| Teclado y lector de pantalla | La zona es un botón con foco visible (`--qx-focus-ring` sobre un borde interior `--qx-white`). Intro recorre los vehículos detectados de izquierda a derecha (sin detecciones, marca el centro), las flechas mueven una marca manual y Escape la quita. Cada cambio se anuncia en una región `aria-live` («Vehículo marcado: Carro, 87 %», «Punto marcado», «Marca quitada») y la etiqueta accesible dice qué hacer en cada estado |
| Movimiento reducido | Con `prefers-reduced-motion` no hay transiciones ni animaciones: cajas, marca y lupa aparecen en su sitio |

### 9.7 `ParidadMetadatos` (`qx-paridad-metadatos`)

Panel «Lo que trae tu foto», solo en la galería (`PUBLIC_CAPTURA_GALERIA=demo`). Pone la foto elegida a la par de una captura en vivo: por cada dato que la PWA registra (fecha y hora, ubicación, precisión, marca, modelo, orientación) muestra lo que se enviará, de dónde sale y cómo lo obtiene la cámara en vivo, y arriba «N de 6 datos venían en la foto». Debajo, el formulario «Completa lo que falta» pide la fecha y hora (hora de Colombia, nunca posterior a ahora) y el lugar (el GPS del archivo, la ubicación actual del teléfono, un escenario de demostración o el centro de una ciudad del catálogo).

| pieza | forma y tokens |
|---|---|
| Contenedor | `--qx-bg` con borde 1 px `--qx-border-soft` y `--qx-radius-lg`; título H3 y contador en `--qx-size-sm` negrita `--qx-text-muted` |
| Tabla | Tres columnas (dato y valor, de dónde sale, en una captura en vivo), filas separadas por `--qx-border-soft`, desplazable en horizontal con foco visible en pantallas estrechas |
| Insignias de procedencia | Píldora `--qx-radius-pill`, `--qx-size-xs` negrita. «Del archivo» y «Cámara en vivo» en `--qx-success-bg`/`--qx-success`; «Del dispositivo» en `--qx-info-bg`/`--qx-info`; «Generado» en `--qx-warning-bg`/`--qx-warning`; «Escrito por ti» en `--qx-bg-subtle` con texto y borde interior `--qx-text-link`; «No disponible» en `--qx-neutral-bg`/`--qx-neutral`. El texto de la insignia es la señal; el color solo la acompaña (§11) |
| Datos que no se envían | Exposición, ISO, focal, lente y software del archivo, en un desplegable «Datos de la cámara que no se envían», con la nota de que el JPEG que se sube solo lleva fecha, ubicación, marca, modelo, orientación y el software de la aplicación |

---

## 10. Fotografía y tratamiento de la evidencia

La guía pide fotografía **diversa, informal, cotidiana y espontánea**, con personas reales, luz natural y poca postproducción; y prohíbe el stock corporativo posado.

**Distinción crítica de este producto**: hay dos clases de imagen y no se tratan igual.

| clase | qué es | tratamiento |
|---|---|---|
| **Imagen de marca** | Las fotos de la landing, la propuesta y el video-pitch | Sigue la guía al pie: diversidad de etnias, edades, géneros y capacidades; luz natural; gente real de Medellín; nada posado |
| **Evidencia** | Las fotos que sube el ciudadano | **No se estiliza jamás.** Sin filtros, sin recorte automático, sin corrección de color, sin marca de agua. Cualquier retoque destruye el valor probatorio y cambiaría la huella SHA-256 |

Sobre la evidencia solo se permiten dos transformaciones, ambas registradas como **evidencias derivadas** con su propio modelo y su evento de custodia: la **redacción** (difuminado de rostros y placas de terceros) y la **miniatura**. Ninguna toca el original.

El original es el JPEG que la PWA codifica en el teléfono: el fotograma de la cámara (o, en el modo demo, la foto de galería recodificada con sus píxeles orientados, completa y sin recorte) con una lista blanca de etiquetas EXIF (fecha, ubicación, marca, modelo, orientación y software) escrita **antes** de calcular la huella. Desde ese instante nada lo modifica.

> Si en el video-pitch o en la propuesta se muestra una evidencia real, va **redactada** y con el expediente anonimizado. Es la misma minimización que aplica el sistema.

---

## 11. Accesibilidad

No es una capa opcional: la app la usa cualquier persona, en la calle, con una mano, a pleno sol.

| requisito | valor | por qué |
|---|---|---|
| Contraste de texto | **AA (4,5:1)** mínimo; los tokens de §3 y §12 lo cumplen sobre `--qx-bg`, `--qx-bg-subtle` y el `-bg` de cada estado (`apps/web/scripts/auditar-contraste.mjs` lo comprueba en `pnpm --filter web check`). Con el alto contraste, **AAA (7:1)** (§11.1) | §2 documenta las excepciones y sus reemplazos |
| Contraste de componentes | **3:1** para bordes de campo, iconos funcionales y el anillo de foco. El anillo lo cumple medido (como mínimo 7,2:1 en claro y 5,9:1 en oscuro); en alto contraste también los bordes y los rellenos de estado | |
| Foco visible | `--qx-focus-ring` **siempre**: 3 px opacos en el color del enlace. Nunca `outline: none` sin sustituto: con colores forzados (Windows) la sombra desaparece y un contorno `Highlight` de 3 px la reemplaza | Navegación por teclado en el backoffice |
| Objetivo táctil | **44 × 44 px** en la PWA y en `/verificar` | Uso a una mano, en movimiento |
| Tamaño mínimo de texto | **16 px** en la PWA | Evita el zoom automático de iOS en formularios |
| El color nunca es la única señal | Todo estado lleva **texto**; toda señal del score card lleva **número**; los iconos llevan etiqueta accesible | Daltonismo: rojo y verde son indistinguibles para ~8 % de los hombres |
| Movimiento | Respetar `prefers-reduced-motion` y el ajuste «Reducir movimiento»; sin animaciones de más de 200 ms en transiciones de estado | |
| Ajustes de la persona | Tamaño del texto (§11.2), contraste alto (§11.1), espaciado de lectura, enlaces subrayados, movimiento reducido, lectura fácil, escuchar la página y tema (§11.3) | Cada persona lee distinto; el ajuste es suyo y se guarda en su dispositivo |
| Idioma | `lang="es-CO"` | Lectores de pantalla y correctores |
| Formularios | `label` asociado siempre; el error se anuncia con `aria-live="polite"` | |
| Cámara | Alternativa textual y mensaje claro si se deniega el permiso, con cómo concederlo | Sin cámara no hay producto: el error tiene que ser accionable |

```css
:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); border-radius: var(--qx-radius-sm); }
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: .01ms !important; transition-duration: .01ms !important; }
}
@media (forced-colors: active) {
  :focus-visible { outline: 3px solid Highlight !important; outline-offset: 2px; }
}
```

### 11.1 Alto contraste

`data-contraste="alto"` en `<html>` cambia los tokens en claro y en oscuro: texto **≥ 7:1 (AAA)** y bordes, rellenos y anillo de foco **≥ 3:1**, medidos por `auditar-contraste.mjs`. Deriva de la paleta de marca, no inventa otra identidad: fondo puro, texto en la tinta de marca (`#211C33`) o casi blanco (`#F5F4F8`), el secundario al nivel del cuerpo, el enlace en azul eléctrico (aclarado en oscuro) y los estados con su matiz, más oscuros en claro; en oscuro solo se aclaran danger y neutral, que no llegaban a 7:1. Cada `-bg` se recalcula hacia el fondo puro y el relleno de estado es su mismo color de texto. En oscuro, `--qx-bg-subtle` sigue siendo `#211C33`, el fondo autorizado del logo negativo (§12). `styles/accesibilidad.css` añade enlaces subrayados y bordes de 2 px en campos y botones.

Contraste medido: sobre `--qx-bg` / `--qx-bg-subtle` / el `-bg` del estado (en texto y bordes, la tercera cifra es sobre `--qx-bg-sunken`).

| token | claro | contraste | oscuro | contraste |
|---|---|---|---|---|
| texto, cuerpo y secundario | `#211C33` | 16,4 / 15,4 / 14,3 | `#F5F4F8` | 19,2 / 15,0 / 17,7 |
| enlace y anillo de foco | `#2E13F5` | 8,3 / 7,8 / 7,2 | `#AEA5FE` | 9,6 / 7,5 / 8,9 |
| superficies (base, subtle, sunken) | `#FFFFFF`, `#F7F7FA`, `#EFEFF4` | — | `#000000`, `#211C33`, `#0F0C17` | — |
| borde | `#4A4459` | 9,3 / 8,7 / 8,1 | `#A19CB0` | 7,9 / 6,2 / 7,3 |
| borde suave | `#7C768D` | 4,3 / 4,1 / 3,8 | `#7C768D` | 4,8 / 3,8 / 4,5 |
| success (texto y relleno) / `-bg` | `#065C3B` / `#EBFBF3` | 8,1 / 7,5 / 7,5 | `#6FD9A6` / `#001C0D` | 12,2 / 9,5 / 10,4 |
| warning | `#764305` / `#FFF5E8` | 8,2 / 7,6 / 7,6 | `#F5B968` / `#221200` | 12,0 / 9,4 / 10,4 |
| danger | `#A20720` / `#FFF4F4` | 8,1 / 7,6 / 7,5 | `#FE8F97` / `#2D060C` | 9,6 / 7,5 / 8,4 |
| info | `#005963` / `#EAFBFD` | 8,0 / 7,5 / 7,6 | `#7FD6E0` / `#001A1E` | 12,6 / 9,9 / 10,8 |
| neutral | `#4F4F4F` / `#F6F6F9` | 8,2 / 7,7 / 7,6 | `#B2ADC1` / `#17141F` | 9,6 / 7,5 / 8,3 |

Los mínimos son 7,2:1 para texto (el enlace sobre `--qx-bg-sunken`, en claro) y 3,8:1 para componentes (el borde suave). El anillo de foco del alto contraste es `0 0 0 3px var(--qx-text-link)`, como el de §3.1. La variante oscura redefine todo lo que redefine la clara y se declara igual en los dos bloques oscuros.

### 11.2 Tamaño del texto

`data-texto` redefine los siete tamaños (px enteros); las alturas de línea son proporciones y escalan solas. Sin atributo rigen los de §4.2.

| token | normal | grande (112,5 %) | muy grande (125 %) | máximo (150 %) |
|---|---|---|---|---|
| display / h1 / h2 / h3 | 40 / 32 / 24 / 20 | 45 / 36 / 27 / 23 | 50 / 40 / 30 / 25 | 60 / 48 / 36 / 30 |
| cuerpo / pequeño / micro | 16 / 14 / 12 | 18 / 16 / 14 | 20 / 18 / 15 | 24 / 21 / 18 |

Una palabra larga se parte antes que desbordar a 320 px y los títulos se dividen con guion, salvo con lectura fácil.

### 11.3 Otros ajustes

- **Espaciado de lectura** (`data-espaciado="amplio"`): WCAG 1.4.12, con interlineado 1,5, letras 0,12 em, palabras 0,16 em y párrafos 2 em.
- **Subrayar enlaces** (`data-enlaces="subrayados"`): todo enlace subrayado.
- **Reducir movimiento** (`data-movimiento="reducido"`): la regla de movimiento reducido aunque el dispositivo no la pida, también en las gráficas.
- **Lectura fácil** (`data-lectura-facil`): los documentos empiezan por «Lo esencial», destacado, y «Cómo funciona» muestra su versión breve.
- **Escuchar la página**: solo con voces del dispositivo en español; el bloque que se lee se resalta con un contorno de 3 px en el color del enlace sobre `--qx-info-bg`.

---

## 12. Modo oscuro

El manual no lo contempla, pero una app que se usa **de noche en la calle** lo necesita: es el escenario típico de una infracción de estacionamiento. Se define como extensión, respetando el rol de cada color de marca.

**Principio**: no se invierten los colores. El `#211C33` de marca pasa de ser tinta a ser papel, y el acento se aclara lo justo para mantener el contraste sobre fondo oscuro.

```css
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --qx-bg:          #16121F;   /* más oscuro que el de marca, para que #211C33 sirva de superficie */
    --qx-bg-subtle:   #211C33;   /* ← el azul oscuro de marca, ahora como tarjeta */
    --qx-bg-sunken:   #0F0C17;
    --qx-border:      #4A4459;
    --qx-border-soft: #2E2840;

    --qx-text:        #F5F4F8;
    --qx-text-body:   #DAD8E2;
    --qx-text-muted:  #A19CB0;   /* 6,9:1 sobre --qx-bg */
    --qx-text-link:   #9B8CFF;   /* azul eléctrico aclarado: 6,7:1 sobre --qx-bg */
    --qx-text-invert: #211C33;

    --qx-success: #6FD9A6;  --qx-success-bg: #10301F;  --qx-success-fill: #5DC99A;
    --qx-warning: #F5B968;  --qx-warning-bg: #33210A;  --qx-warning-fill: #F2A341;
    --qx-danger:  #FF8A93;  --qx-danger-bg:  #3A1116;  --qx-danger-fill:  #E86470;
    --qx-info:    #7FD6E0;  --qx-info-bg:    #0C2A2E;  --qx-info-fill:    #61C7D0;
    --qx-neutral: #A19CB0;  --qx-neutral-bg: #23202C;  --qx-neutral-fill: #4A4459;

    --qx-shadow-1: 0 1px 2px rgba(0,0,0,.4);
    --qx-shadow-2: 0 2px 8px rgba(0,0,0,.45);
    --qx-shadow-3: 0 8px 24px rgba(0,0,0,.55);
    --qx-focus-ring: 0 0 0 3px var(--qx-text-link);
  }
}
:root[data-theme="dark"] { /* mismas declaraciones, para el conmutador manual */ }
```

Contrastes WCAG 2.1 del modo oscuro, medidos sobre el fondo real de cada uso: el `-bg` del badge, `--qx-bg` (`#16121F`) y `--qx-bg-subtle` (`#211C33`). Todos cumplen AA (4,5:1).

| texto | HEX | sobre `-bg` | sobre `--qx-bg` | sobre `--qx-bg-subtle` |
|---|---|---|---|---|
| `--qx-success` | `#6FD9A6` | 8,3 : 1 (`#10301F`) | 10,7 : 1 | 9,5 : 1 |
| `--qx-warning` | `#F5B968` | 8,8 : 1 (`#33210A`) | 10,5 : 1 | 9,4 : 1 |
| `--qx-danger` | `#FF8A93` | 7,3 : 1 (`#3A1116`) | 8,2 : 1 | 7,3 : 1 |
| `--qx-info` | `#7FD6E0` | 9,1 : 1 (`#0C2A2E`) | 11,1 : 1 | 9,9 : 1 |
| `--qx-neutral` | `#A19CB0` | 6,0 : 1 (`#23202C`) | 6,9 : 1 | 6,2 : 1 |
| `--qx-text-muted` | `#A19CB0` | — | 6,9 : 1 | 6,2 : 1 |
| `--qx-text-link` | `#9B8CFF` | — | 6,7 : 1 | 5,9 : 1 |

El anillo de foco (`0 0 0 3px var(--qx-text-link)`) mide 6,7 : 1 sobre `--qx-bg`, 5,9 : 1 sobre `--qx-bg-subtle` y 7,0 : 1 sobre `--qx-bg-sunken`: por encima del 3 : 1 que pide §11. El alto contraste oscuro está en §11.1.

| regla del modo oscuro | valor |
|---|---|
| Logo | Estructura en blanco y acento en el azul eléctrico aclarado (`--qx-logo-ink` y `--qx-logo-acento`) sobre `--qx-bg`, sin contenedor (§6.1) |
| Evidencia | **Nunca** se altera. La foto se muestra sobre un fondo neutro `#0F0C17`, sin filtro ni ajuste |
| Modo por defecto | El del sistema. Con conmutador manual en ajustes |

---

## 13. Microcopy y voz

El sistema de diseño de la marca lista «Microcopy» y «Voz IA» como componentes. Aquí están sus reglas para este producto.

| principio | mal | bien |
|---|---|---|
| **No acusar** | «Tu foto es falsa» | «No pudimos verificar esta evidencia» |
| **Decir qué pasa, no qué falló** | «Error 500» | «No pudimos guardar tu reporte. Lo intentamos de nuevo en un momento» |
| **La IA sugiere, no dictamina** | «La IA aprobó el reporte» | «La IA propone: C.02 literal a (confianza 0,84). Confirma o corrige» |
| **Explicar el porqué al validador** | «Score 52» | «Score 52: la probabilidad de imagen generada por IA es alta (0,81 sobre un umbral de 0,65)» |
| **Sin jerga con el ciudadano** | «Hash SHA-256 verificado» | «Comprobamos que la foto no se modificó desde tu teléfono» |
| **Con jerga precisa en `/verificar`** | «Todo bien» | «Cadena íntegra: 9 eventos, hash de cabeza 4f7a…c012» |
| **Voz activa y segunda persona** | «El reporte ha sido recibido» | «Recibimos tu reporte» |
| **Sin signos de admiración** | «¡Reporte enviado!» | «Reporte enviado» |

**Voz de la IA**: cuando una explicación la escribe el sistema (las 300 caracteres de `senales_antifraude.explicacion`), se redacta en tercera persona sobre la evidencia, nunca sobre la persona: *«La imagen presenta un patrón de muaré compatible con una foto de pantalla»*, no *«El usuario fotografió una pantalla»*.

---

## 14. Checklist de implementación

Para el momento en que arranque `apps/web`.

- [ ] **Lato** cargada con pesos 400 y 700, con `display=swap` y `preconnect`.
- [ ] Tokens de §3 en `tokens.css`; **ningún color escrito a mano** en un componente.
- [ ] Fondo blanco `#FFFFFF`, texto `#3A3A3A` / `#211C33`, acento principal `#2E13F5`.
- [ ] Verde, naranja y turquesa **solo como relleno, badge o gráfica**; para texto e íconos, las variantes oscuras de §2.1.
- [ ] `#AEABAB` **solo en bordes**; para texto secundario, `--qx-text-muted`.
- [ ] Botones: fondo `#211C33`, texto blanco, radio **8 px**, Lato **700**, 16 px, alto mínimo 44 px.
- [ ] Símbolo de QTPillo como favicon e ícono de la PWA, respetando los mínimos y el área de reserva de §6.1.
- [ ] Logo horizontal en cabecera, pie y documentos, nunca deformado ni recoloreado; animaciones solo con sus trazos y apagables.
- [ ] Íconos de línea, 1,5 px, sin relleno ni sombra, una sola familia.
- [ ] Jerarquía H1 32 / H2 24 / H3 20 / cuerpo 16, con las alturas de línea de §4.2.
- [ ] Mono (JetBrains Mono) para hashes, placas y números de expediente; truncado + copiar.
- [ ] `:focus-visible` con `--qx-focus-ring` en todo elemento interactivo.
- [ ] Modo oscuro con los tokens de §12 y conmutador manual.
- [ ] Contraste verificado con una herramienta automática en CI (`axe` o equivalente).
- [ ] Cobranding, si aplica: 100 % / 75 %, separación 1x, línea `#AEABAB` de 1 pt.
- [ ] `/verificar` con la estructura de franja superior / contenido 800 px / franja inferior.
- [ ] **Ningún score visible en la PWA ciudadana.**
- [ ] Galería solo con `PUBLIC_CAPTURA_GALERIA=demo`, como acción secundaria, y la foto declarada `origen_captura = galeria`.
- [ ] Vehículo marcado con `qx-seleccion-vehiculo` antes de disparar; con el detector no disponible, la marca por tap sigue funcionando.
- [ ] Evidencia mostrada sin filtro ni recorte, siempre la redactada por defecto.

---

## 15. Qué NO hacer

Reglas duras. Las cinco primeras son de la marca (§6 y la guía de Quipux); las cinco siguientes son de este producto.

| # | prohibición | origen |
|---|---|---|
| 1 | Cambiar los colores de la versión positiva del logo o del símbolo | §6.1; Guía §3 |
| 2 | Usar la versión negativa sobre fondos distintos de `#211C33`, `#2E13F5`, `#5B19D1` o el fondo del tema oscuro | §6.1; Guía §3 |
| 3 | Separar, reordenar o redibujar el símbolo y las letras, o quitarle la pupila o los trazos de captura | §6.1 |
| 4 | Estirar, estrechar o rotar el logo | §6.1; Guía §3 |
| 5 | Poner el símbolo sobre una fotografía **sin contenedor**, o añadirle brillos, halos o desenfoques | §6.1; Guía §4 |
| 6 | Usar `#AEABAB`, `#5DC99A`, `#F2A341` o `#61C7D0` como color de texto sobre blanco | §2 de este documento |
| 7 | Mostrar el **score** o el score card en la PWA del ciudadano | Decisión de seguridad: permitiría calibrar falsificaciones por ensayo y error |
| 8 | Aplicar cualquier filtro, recorte o corrección de color a una **evidencia** | Destruye el valor probatorio y cambia la huella SHA-256 |
| 9 | Ofrecer la galería sin `PUBLIC_CAPTURA_GALERIA=demo`, o presentar una foto de galería como captura en vivo | La evidencia nace en vivo: la galería solo existe con esa variable, como acción secundaria, y su reporte se declara `origen_captura = galeria` (DA-61) |
| 10 | Comunicar un descarte automático como una acusación de fraude | Nadie lo ha acusado: lo descartó un umbral. Tono de marca: cercano y humano |

---

*Deriva de `docs/Guia_Marca_Quipux.md` (Manual de Marca Quipux 2026, Canales Digitales y Comunicaciones). Las extensiones declaradas —color de error, grises accesibles, variantes oscuras de los secundarios, fuente monoespaciada, modo oscuro y semántica de estados— están marcadas como tales y deberían validarse con Comunicaciones antes de la entrega.*
