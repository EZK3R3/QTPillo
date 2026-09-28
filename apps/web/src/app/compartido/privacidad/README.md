# Privacidad compartida (`compartido/privacidad`)

Decisión sobre la medición anónima, franja de privacidad y registro de todo lo que QTPillo guarda en el dispositivo
(DA-64). La usan `AppComponent` (franja), el Centro de privacidad (`funcionalidades/privacidad`) y la medición de uso
(`medicionPermitida`).

| pieza | qué hace |
|---|---|
| `privacidad.logica.ts` | lógica pura de la decisión: `CLAVE_PRIVACIDAD` (`qtpillo.privacidad`), `VERSION_POLITICA_PRIVACIDAD` (la `version` de la política publicada), `leerDecision` con fallo cerrado (exactamente `{ esquema: 1, version_politica, decidido_en, medicion }`), `decisionVigente` (un permiso dado con otra versión de la política vuelve a preguntarse; «solo lo necesario» sigue valiendo), `pendiente`, `medicionPermitida`, `serializar` y `gpcActivo` |
| `preferencias-privacidad.service.ts` | contrato I1 en `root`: `decision`, `pendiente`, `medicionPermitida`, `gpc`, `decidir(medicion)` y `borrar()`. Nace apagada; con Global Privacy Control no pregunta y no mide; un valor con otra forma se borra; escucha `storage` para aplicar la decisión de otra pestaña; sin almacenamiento, la decisión vale para la visita |
| `franja-privacidad.component.ts` | contrato I2 (`qx-franja-privacidad`): franja en el flujo, montada por `AppComponent` entre la cabecera ciudadana y `<main>` con `@defer (on immediate)` mientras `pendiente()`, salvo en `/reportar` y en modo documento. «Permitir medición anónima» y «Solo lo necesario» con el mismo estilo, sin casillas ni cierre sin decidir, y «Configurar» en línea hacia `/privacidad`. Al decidir anuncia con `LiveAnnouncer` y, si el foco estaba en la franja, lo pasa a `main#contenido`. No se imprime |
| `registro-almacenamiento.json` + `.ts` | fuente única de lo que se guarda o se usa en el navegador: `{ version: 1, entradas: [{ clave, patron, almacen, categoria, finalidad, conservacion, superficie, valor_visible }] }`. En un patrón, `<nombre>` es uno o más caracteres y `*` cualquier resto |
| `inventario.logica.ts` | cruce del registro con lo presente (`guardado`, `no_guardado`, `sin_datos`, `desconocido`; lo presente sin declarar sale como «No declarado»), etiquetas de almacén y categoría, tamaños en es-CO, conteo de cookies y qué borra cada acción del centro |
| `exportar-copia.logica.ts` | «Descargar una copia»: JSON con fecha, origen, almacenamiento, preferencias, decisión, consentimiento (versión y fecha), cola resumida (id, fecha, estado) y tipo de sesión. Nunca tokens, correo, fotos, rutas ni coordenadas |

## Reglas

- **Bundle inicial**: solo `privacidad.logica.ts` y el servicio (los importa `AppComponent`). La franja llega por
  `@defer`; el registro, el inventario y la copia solo los importan piezas diferidas.
- **Opt-in**: la medición está apagada hasta una acción expresa; el silencio no es autorización. GPC la apaga y quita la
  franja. Revocar es tan fácil como permitir (el Centro de privacidad ofrece las dos opciones con el mismo peso).
- **Registro y gate**: toda clave nueva (`localStorage`, `sessionStorage`, IndexedDB, Cache Storage, cerrojo o canal
  entre pestañas) se declara en `registro-almacenamiento.json` con su almacén, categoría (`necesaria`, `preferencia`,
  `medicion` o `coordinacion`), finalidad, conservación y superficie, y en `docs/arquitectura/web.md` §10.
  `scripts/verificar-almacenamiento.mjs` (en `pnpm --filter web check`) falla si el código de `src/` usa un literal
  `qtpillo.*`/`qtpillo-*`, arma una clave `qtpillo*` que ningún patrón cubre, abre con `openDB`/`indexedDB.open` una base
  sin declarar, guarda en `localStorage`/`sessionStorage` (con `setItem` o por propiedad o índice: `localStorage.x = …`,
  `sessionStorage['x'] ??= …`, `localStorage.x++`) una clave no declarada en ese almacén o escribe una cookie. Leer
  `document.cookie` (para contarlas) está permitido.
- **Veracidad**: los textos de la franja y del registro dicen lo que el código hace; «este dispositivo», no «tu
  teléfono», porque la web también se abre en computador.

## `data-testid`

`franja-privacidad`, `franja-texto`, `franja-configurar`, `btn-permitir-medicion`, `btn-solo-necesario`.

## Pruebas

`privacidad.logica.spec.ts`, `preferencias-privacidad.service.spec.ts` (esquema guardado, fallo cerrado, versión, GPC,
otra pestaña, sin almacenamiento), `franja-privacidad.component.spec.ts` (texto, mismo peso, sin casillas ni cierre,
vocabulario, anuncio y foco), `inventario.logica.spec.ts` y `exportar-copia.logica.spec.ts` (sin tokens, fotos ni
coordenadas). El registro lo prueban `scripts/verificar-almacenamiento.test.mjs` y el propio gate sobre `src/`.
