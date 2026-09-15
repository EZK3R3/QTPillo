# Backoffice de validación (`/backoffice`)

Superficie del personal (validador y administrador). La IA propone y una persona decide: los
estados `aprobado`, `rechazado`, `devuelto` y `duplicado` solo se alcanzan con un INSERT en
`decisiones`; el front nunca hace UPDATE de `reportes.estado`. La RLS es la barrera real; los
guards solo ocultan.

## Rutas

| ruta | componente | acceso |
|---|---|---|
| `/backoffice` | `bandeja.component.ts` | `rolGuard(['validador','administrador'])` en `app.routes.ts`; sin sesión o anónima → `/entrar?volver=…`; con otro rol → «sin acceso» en la misma URL |
| `/backoffice/:id` | `expediente.component.ts` (+ `decision.component.ts`) | ídem |
| `/backoffice/admin` | `admin.component.ts` | además `rolGuard(['administrador'])`; el validador ve «sin acceso» y no tiene el enlace |

## Pantallas

- **Bandeja** (`bandeja.service.ts`): conteos por estado como filtros (`en_revision` por defecto),
  búsqueda por expediente, orden por antigüedad, paginación de 25 con `range()`, banda de score con
  etiqueta y número, `revision_sugerida` y evidencias. Filas navegables con `FocusKeyManager`
  (↑/↓, j/k, Inicio/Fin, Enter). Se actualiza cada `environment.pollingMs` conservando la selección;
  el score se une desde `antifraude.scores` en el cliente.
- **Expediente** (`expediente.service.ts`), layout de dos columnas con la decisión fija abajo:
  - `qx-evidence-viewer`: pestaña «redactada» por defecto, «original» visible y deshabilitada
    («Ver el original requiere la API de custodia: el acceso queda registrado en la cadena»),
    «mapa forense» con opacidad solo si existe. Cada imagen se descarga de `evidencias-derivadas`
    con el JWT como `blob:` después de `registrar_acceso_evidencia()`; si el registro falla no se pide y el visor
    muestra `EXP-ACCESO`. El original nunca se pide. Overlays desde `evidencias.detecciones` y
    `vehiculos_reporte.bbox` (bbox `[x, y, ancho, alto]` normalizada: la convención del worker).
  - `qx-score-card` desde `antifraude.scores.score_card` (`score_card.v3`, validado con
    `esScoreCardV3`); pie `Σ contribución = score bruto` con la tolerancia 0,05 del trigger.
  - Propuestas (VLM, motor de reglas, NeuroCNT con soportes normativos si la RLS los deja leer):
    «La IA propone: … Confirma o corrige», guardrails visibles y «Regla sin cotejar» persistente.
  - `qx-chain-timeline` desde `custodia_eventos` con la integridad de `verificar_cadena()`, sellos
    y firma («pendiente» si no existen) y la actividad de `auditoria_log` aparte, sin hash.
  - Vehículos con `qx-plate-tag` en claro (V/A) y «— ilegible —» cuando corresponde. El autor se
    muestra como «ciudadano»; su id no sale del servicio.
- **Decisión** (`decision.logica.ts`, `decision.service.ts`): cuatro acciones con el mismo peso;
  aprobar exige código, literal (si el código tiene literales) y la casilla «Confirmo el código y
  el literal»; rechazar/devolver exigen categoría; duplicado exige el expediente original; motivo
  de 10 a 2000 caracteres; `score_id = reportes.score_vigente_id`. Resumen en
  `qx-dialogo-confirmacion` antes del INSERT; errores de la base traducidos con código `DEC-*`.
- **Administración** (`admin.service.ts`, `admin.logica.ts`): catálogos (`vigente`/`verificado`
  de infracciones; `verificado` de literales y reglas de pico y placa), roles de `perfiles`
  (nadie cambia su propio rol) y perfiles de ejecución: «Publicar como vigente» retira el vigente y
  publica el borrador en dos llamadas con aviso de no atomicidad; nunca se edita un perfil. Cada
  escritura pasa por confirmación; errores `ADM-*`.

## Estado del reporte

La bandeja y la cabecera del expediente pintan el estado con `qx-estado-chip`
(`estado-chip.component.ts`): punto de 8 px con el color `-fill` del tono y etiqueta en `--qx-text`.
Es una decisión de densidad: el estado se repite en cada fila, el texto siempre lo nombra (el color no es
la única señal) y su contraste no depende de los pares `-fg`/`-bg` del tono.

## Acceso

`rolGuard` relee `perfiles.rol` cuando hay una cuenta real con rol todavía nulo (la lectura justo
después de entrar compite con el `SIGNED_IN` de Supabase Auth), y `entrarConContrasena` reintenta esa
lectura antes de dar el rol por ausente.

## Atajos

`?` abre la ayuda en todas las pantallas (`ayuda-atajos.component.ts`). Bandeja: ↑/↓ o j/k, Enter,
`/`, `r`. Expediente: `a`, `r`, `d`, `u` preparan la acción; `b` vuelve a la bandeja. Visor: `+`/`−`,
`0`, flechas, `[`/`]`, `o`.

## `data-testid`

`bandeja`, `filtro-<estado>`, `input-buscar-expediente`, `fila-bandeja-<n>`, `bandeja-vacia`,
`btn-actualizar`, `btn-pagina-anterior`, `btn-pagina-siguiente`, `navegacion-backoffice`,
`nav-bandeja`, `nav-admin`, `rol-actual`, `btn-atajos`, `btn-salir`, `aviso-salida`, `dialogo-atajos`,
`expediente`, `expediente-cabecera`, `evidence-viewer`, `tab-redactada`, `tab-original`,
`tab-mapa`, `aviso-original`, `visor-evidencia`, `score-card`, `score-total`, `score-banda`,
`score-pie`, `score-vetos`, `score-omitidas`, `aviso-aritmetica`, `propuestas`,
`aviso-regla-sin-cotejar`, `chain-timeline`, `cadena-integra`, `cadena-rota`, `decision-previa`,
`decision-motivo-retirado`, `decision`,
`btn-aprobar`, `btn-rechazar`, `btn-devolver`, `btn-duplicado`, `select-codigo`,
`select-literal`, `chk-confirmo-codigo`, `select-categoria`, `input-duplicado`, `input-motivo`,
`btn-registrar-decision`, `decision-resultado`, `dialogo-confirmacion`, `dialogo-confirmar`,
`dialogo-cancelar`, `dialogo-alternativa`, `pantalla-admin`, `tab-catalogos`, `tab-roles`, `tab-perfiles`,
`tabla-infracciones`, `tabla-literales`, `tabla-reglas`, `tabla-roles`,
`tabla-perfiles-ejecucion`, `btn-publicar-perfil`.
