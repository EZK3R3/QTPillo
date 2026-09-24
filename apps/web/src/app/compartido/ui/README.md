# Interfaz compartida (`compartido/ui`)

Componentes standalone, `OnPush`, con `input()`/`output()` de signals y prefijo `qx-`. Todos toman
sus colores de `src/styles/tokens.css` a través de `var(--qx-*)`; ningún hex se escribe aquí.

| componente | selector | entradas | `data-testid` |
|---|---|---|---|
| Botón (§14: 44 px, radio 8 px, Lato 700) | `qx-boton` | `variante` (`primaria`/`secundaria`/`peligro`/`fantasma`), `tipo`, `deshabilitado`, `ocupado` (`aria-busy`), `grande`, `etiqueta`, `motivo` (mensaje corto cuando el botón está bloqueado por campos obligatorios: se muestra en hover, focus y tap, atado al `<button>` con `aria-describedby`; sin motivo, o con el botón habilitado u ocupado, no muestra nada), `testid` (se aplica al `<button>` interno); salida `pulsado` | el que se pase en `testid`; con `motivo` se derivan `<testid>-envoltorio` (el envoltorio) y `<testid>-motivo` (el mensaje) |
| Aviso en línea (§5.1) | `qx-aviso` | `tono` (`info`/`warning`/`danger`/`success`; `danger` → `role="alert"`, el resto `status`), `titulo`, `descartable`, `testid` (en el host), `iconoSvg` (SVG de un ícono Lucide en lugar del ícono del tono); salida `descartado` | el que se pase en `testid` (por defecto `aviso`) |
| Badge de estado (§5.1, §9.4) | `qx-state-badge` | `estado` (valor de `estado_reporte`; desconocido/nulo → neutro) | `badge-estado` |
| Hash / expediente (§4.3) | `qx-hash` | `valor` (obligatorio), `etiqueta`, `copiable` | `hash-valor`, `hash-copiar` |
| Isologo (provisional) | `qx-isologo` | `variante` (`marca`/`positivo`/`negativo`/`heredado`), `tamano` (47 px mínimo si va solo), `etiqueta` (vacía = decorativo) | — |
| Estado vacío (§9.5) | `qx-estado-vacio` | `titulo`, `frase` (obligatoria); proyección `[accion]` | `estado-vacio` |
| Esqueleto (§9.5) | `qx-esqueleto` | `lineas`, `alto`, `ancho` | `esqueleto` |
| «Ir al backoffice» (S10) | `qx-boton-backoffice` | `volver` (por defecto `/backoffice`), `compacto` (cabecera: en móvil solo el ícono con texto accesible). Tono institucional (azul oscuro de marca con borde). Existe solo si `NavegacionBackofficeService.puedeIr()` (rol de `perfiles.rol` y superficie distinta de `backoffice`, DA-54); navega con `NavegacionBackofficeService.irAlBackoffice(volver)`; `aria-busy` mientras navega | `btn-ir-backoffice` (`data-externo`) |
| «Ir al portal ciudadano» (DA-54) | `qx-boton-portal` | `compacto` (cabecera: botón con borde e ícono; en móvil solo el ícono con texto accesible; sin él, enlace del pie), `testid` (por defecto `TESTID_PORTAL` = `lnk-ir-portal`; el pie usa `TESTID_PORTAL_PIE`). En la superficie `backoffice` abre `PUBLIC_PORTAL_URL` (sin ella no existe); en `todo` y `portal` navega a `RUTA_PORTAL_LOCAL` (`/`) con el router (un clic con modificador no se intercepta). `AppComponent` lo carga con `@defer` en la interfaz del backoffice | `lnk-ir-portal`, `pie-ir-portal` |
| Conmutador de tema (§12) | `qx-tema-toggle` | — (usa `TemaService`). Cada clic invierte el tema efectivo (claro ↔ oscuro); sol o luna según lo que se ve y la acción como etiqueta («Cambiar a tema oscuro») | `tema-toggle` (`data-tema`, `data-icono`) |

Funciones puras exportadas (con spec): `presentarEstado()` y `PRESENTACION_ESTADOS` en `estados.ts`;
`truncarHash()` en `truncar-hash.ts`. El texto único del botón bloqueado es la constante
`MENSAJE_FALTAN_OBLIGATORIOS` en `boton.component.ts` (los call sites la importan; no se repite el string).

Íconos: `@ng-icons/core` + `@ng-icons/lucide`, registrados por componente con
`viewProviders: [provideIcons({ lucideX })]` y usados como `<ng-icon name="lucideX" size="20|24|32" strokeWidth="1.5" aria-hidden="true" />`.
Una sola familia (Lucide); tamaño 20 en línea, 24 en botones, 32 en estados vacíos.

Tailwind 4 expone los tokens como utilidades (`bg-qx-bg-subtle`, `text-qx-muted`, `rounded-qx`,
`shadow-qx-2`, `p-qx-4`, `font-mono`) vía `@theme inline` en `src/styles.css`; las utilidades de dominio
`qx-container`, `qx-container-narrow`, `qx-tap` y `qx-visually-hidden` también viven ahí.

Diálogo de confirmación (`dialogo-confirmacion.component.ts`, `@angular/cdk/dialog`): `abrirConfirmacion(dialog, datos)` resuelve `true` solo al confirmar; `abrirEleccion(dialog, { ...datos, textoAlternativa })` añade una tercera acción y resuelve `confirmar`, `alternativa` o `cancelar` (botón, Escape o fondo). `data-testid`: `dialogo-confirmacion`, `dialogo-cancelar`, `dialogo-alternativa`, `dialogo-confirmar`, `dialogo-aviso`.
