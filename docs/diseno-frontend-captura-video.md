# Propuesta de diseño — Frontend de captura de video (Vigilancia, revisión y envío de clips)

> **CA:** `CA-diseno-frontend-captura-video` (CA-7 del plan `.temp/diseno-mvp-captura-video.md`).
> **Tipo de entregable:** documento de propuesta de diseño de UI, móvil primero. **No es código de producción ni una interfaz implementada.** No autoriza cambios en la PWA, el backend, el worker ni la base de datos. Sin migraciones.
> **Fuentes:** Engram #7819 (CA), #7731 (modelo sesión+toque), #7725 (límites), #7739 (CA-1 captura local), #7765 (CA-3 worker), #7733 (fila CA-7), #7645 (legal pendiente); `docs/Guia_Marca_Quipux.md` (normativa); `docs/arquitectura/diseno-marca.md` (sistema aplicado); pantallas actuales `apps/web/src/app/funcionalidades/captura/vigilancia/` (referencia, no se modifican); `.temp/diseno-mvp-captura-video.md` §§1, 2, 9, 14.

## 1. Alcance y no-alcance

Esta propuesta describe la experiencia ciudadana completa: entrar a Vigilancia, tocar el objetivo, ver tiempo y clips, terminar la captura, revisar, descartar y enviar. Cubre estados normales, de espera, de error y de recuperación.

Distingue lo ya delimitado por la captura local (CA-1: grabar y revisar en el dispositivo) del envío futuro (frontera de ingesta CA-2: transporte y contrato) y del procesamiento servidor (frontera CA-3: corte/remux, hash, anonimización). Nada de lo descrito como "envío" existe hasta que CA-2 lo implemente; este documento especifica la experiencia objetivo, no el contrato de transporte.

No incluye: Testimonio (subir un video existente), detección automática de infracciones, edición manual o recorte en el teléfono, grabación en segundo plano, backoffice, administración, nuevas métricas, migraciones ni código.

## 2. Entrada a Vigilancia

**Qué es la sesión (texto propuesto):** "Vigilancia: la cámara observa mientras la app está abierta. Una sesión dura hasta 15 minutos. Podés capturar hasta 3 clips por sesión y hasta 3 sesiones por día en este dispositivo (hasta 9 clips). La cámara solo funciona con la app abierta en primer plano."

**Estructura de la pantalla de entrada:** título "Vigilancia", explicación de 2–3 líneas (texto anterior), resumen de límites en lenguaje simple ("15 minutos por sesión · 3 clips por sesión · 3 sesiones por día"), acción principal única "Iniciar vigilancia" (altura táctil ≥ 44 px), acción secundaria "Salir" o "Volver".

**Permiso de cámara:** al iniciar, si el permiso falta, se explica por qué se necesita ("Necesitamos la cámara para observar y capturar clips. Nada se envía sin que lo decidas.") y se ofrece "Permitir cámara". Si se deniega o la cámara no está disponible: estado comprensible "No pudimos activar la cámara", causa en lenguaje simple ("permiso denegado" / "cámara no disponible en este dispositivo"), acciones "Intentar de nuevo" y "Salir". No se simula que la vigilancia empezó: no hay visor activo ni contador corriendo.

**Límite diario al entrar:** si ya se completaron 3 sesiones del día calendario local: "Hoy ya usaste tus 3 sesiones en este dispositivo. Podés volver mañana." No se inicia una cuarta sesión.

## 3. Vigilancia y toque del objetivo

**Estructura:** visor en vivo a pantalla casi completa; franja de estado (tiempo + clips, ver §4); instrucción única y permanente: "Tocá el vehículo que querés registrar"; el toque del vehículo dispara la captura del clip (interacción objetivo recomendada).

**Qué queda asociado:** tras el toque, el documento propone mostrar "Vehículo marcado · Clip N" con un resaltado del objetivo tocado (esquinas + halo en `--qx-blue`, sin depender solo del color: lleva rótulo de texto). No se sugiere detección automática de infracciones en ningún texto ni indicador.

**Mientras graba:** señal "Grabando clip N…" con texto y señal visual (punto + palabra "Grabando", no solo color rojo). El clip incluye hasta 3 segundos previos al toque y continúa mientras el objetivo siga visible, con un máximo de 20 segundos después del toque. El corte fino y el remux los hace el servidor; el teléfono no edita.

**Fin de captura de cada clip (corte mostrado):** el clip se detiene cuando el objetivo deja de estar visible o al cumplirse los 20 segundos posteriores al toque. Texto propuesto al cerrar cada clip: "Clip N guardado en este dispositivo (X s). Podés seguir vigilando." Si la captura no produce un clip reproducible: "No pudimos guardar ese clip. Podés intentarlo de nuevo." Nunca se presenta un clip inválido como válido.

## 4. Indicador de tiempo y clips

Siempre visible durante la vigilancia, con texto y señal visual (no solo color):

- **Tiempo de sesión:** cuenta regresiva o transcurrida, ej. "Quedan 11:32 de vigilancia" (texto + número; `aria-live` moderado para no saturar el lector).
- **Clips:** "1 de 3", "2 de 3", "3 de 3" con rótulo ("Clip 1 de 3") y marca visual de progreso (puntos o barra con etiqueta). Al alcanzar 3 clips la sesión termina y se pasa a la revisión (§6). Al alcanzar 15 minutos se cierra la vigilancia y se presentan los clips ya capturados, aunque sean menos de 3: "Se terminó el tiempo de vigilancia. Estos son tus clips."
- **Límite diario visible cuando bloquea:** "Sesión 2 de 3 hoy" durante el flujo; al impedir una nueva sesión, el mensaje de §2.

## 5. Cierre y fin de captura

Casos cerrados: (a) se capturó el 3.º clip → "Sesión terminada: capturaste 3 clips. Revisá tus clips."; (b) se cumplieron 15 minutos → "Se terminó el tiempo. Revisá lo que capturaste."; (c) la persona elige cerrar antes del tope → confirmación "¿Cerrar la vigilancia y revisar lo capturado?" con "Seguir vigilando" / "Cerrar y revisar". En todos los casos lo capturado hasta el momento se conserva para revisión en la misma pantalla de flujo.

## 6. Revisión y decisión

**Estructura de la pantalla de revisión:** título "Revisá tus clips", lista de clips con reproductor local cada uno (`Clip 1 · X s`, `Clip 2 · Y s`…), duración visible, botón "Descartar el clip N" por clip (≥ 44 px, con ícono + texto, color `--qx-danger` + palabra "Descartar"), y estado de selección para envío (ver §8). Texto de privacidad permanente: "Los clips están solo en este dispositivo. Nada se envía sin que lo decidas."

**Revisión intermedia (antes del tope):** si hay 1–2 clips y la sesión sigue vigente, la propuesta contempla "Revisar lo capturado" con dos salidas: "Seguir vigilando" (vuelve al visor, conserva lo capturado) y "Cerrar y revisar" (termina la sesión y pasa a revisión definitiva).

**Revisión definitiva (al cerrar o al tope):** reproduce cada clip localmente sin conexión; identifica cada uno por orden y duración; permite descartar individualmente. Antes de enviar debe quedar claro qué clips están seleccionados: "Vas a enviar 2 de 3 clips. El clip 3 queda descartado en este dispositivo."

## 7. Descarte y abandono

**Descarte individual:** "Descartar el clip N" pide confirmación simple ("¿Descartar el clip 2? Esta acción lo borra de este dispositivo.") con "Descartar" / "Conservar". Tras descartar: "Clip 2 descartado." El descarte no afecta a los demás clips.

**Salir o abandonar sin enviar (decisión recomendada como propuesta, pendiente de validación con CA-1):** al salir de la pantalla de revisión sin enviar, el documento recomienda informar: "Si salís ahora, los clips de esta sesión se borran de este dispositivo y no se envían." con opciones "Quedarme a revisar" / "Salir y borrar". No se promete conservación tras cerrar la app ni persistencia entre sesiones; ese punto queda marcado como pendiente (ver §13). El documento no afirma que el comportamiento actual ya garantice otra cosa.

## 8. Envío

**Acción explícita tras la revisión:** botón principal "Enviar N clips" (solo activo si hay al menos 1 clip seleccionado y reproducible). Texto previo obligatorio: "Cada clip se reporta por separado. Enviar uno no envía los demás."

**Progreso por clip (experiencia objetivo; transporte = frontera CA-2):** por cada clip en envío: "Enviando clip 1…", luego "Clip 1 recibido ✓" solo después de confirmación de recepción, o "Clip 2 no se pudo enviar" ante fallo. Nunca se afirma éxito antes de la confirmación.

**Resultado:** pantalla de resultado que separa recibidos de fallidos: "Recibidos: clip 1 y 3. No enviados: clip 2." Para cada fallido: "Reintentar" y "Descartar". Un fallo no contamina los demás. El documento identifica que reintento, idempotencia (no duplicar reportes), cola sin conexión y reintento tras cerrar la app pertenecen a CA-2 y no se prometen aquí.

## 9. Fallos y recuperación (matriz)

| Fallo | Mensaje propuesto | Estado resultante | Acción disponible |
|---|---|---|---|
| Permiso de cámara denegado | "No tenemos permiso para usar la cámara." | Sin vigilancia iniciada | "Permitir cámara" / "Intentar de nuevo" / "Salir" |
| Cámara no disponible | "No pudimos activar la cámara en este dispositivo." | Sin vigilancia iniciada | "Intentar de nuevo" / "Salir" |
| Captura no reproducible | "No pudimos guardar ese clip. No cuenta como captura." | Sigue la sesión; el contador no avanza | "Intentar de nuevo" (tocar otro objetivo) |
| Pérdida de seguimiento / objetivo fuera de pantalla | "Se detuvo el clip porque el vehículo salió de pantalla." | Clip parcial conservado solo si es reproducible; si no, se informa como no guardado | "Seguir vigilando" |
| Interrupción de envío / fallo de red | "Clip N no se pudo enviar. No se perdió: sigue en este dispositivo." | Clip marcado como fallido, separado de los recibidos | "Reintentar" / "Descartar" |
| Sesión interrumpida (error inesperado) | "Algo salió mal y la vigilancia se pausó." | Pausa informada; lo capturado hasta el momento se presenta para revisión | "Retomar" si la sesión sigue vigente / "Revisar lo capturado" |

Ningún clip inválido o fallido se muestra como enviado correctamente. Todos los errores usan texto + ícono + palabra de estado (no solo color) y foco visible en la acción de recuperación.

## 10. Segundo plano y privacidad

La vigilancia es solo de primer plano. Si la app pasa a segundo plano: la captura se pausa y al volver se informa "La vigilancia se pausó cuando saliste de la app. No se graba en segundo plano." con "Retomar" (si la sesión sigue vigente) o "Revisar lo capturado". Nunca se sugiere grabación en segundo plano.

**Cuándo está en el dispositivo y cuándo se envía:** durante vigilancia y revisión todo está "solo en este dispositivo"; el envío empieza únicamente al pulsar "Enviar N clips". El documento lo declara en §§6/8 y en el pie de revisión.

**Aviso y consentimiento de video (punto reservado, sin texto jurídico):** el documento reserva el lugar del aviso ("Antes de empezar se presenta el aviso de video y consentimiento vigente") y exige contenido legal aprobado. No redacta ni aprueba texto jurídico.

## 11. Accesibilidad

Móvil primero, una mano, baja densidad, una acción principal por pantalla; controles táctiles ≥ 44 px; disparador principal grande y centrado al alcance del pulgar; legibilidad en exteriores (contraste AA: texto `--qx-text` 16,4:1, cuerpo `#3A3A3A` 11,4:1, muted `#6B6B6B` 5,3:1; estados success `#1F7A52`/warning `#A05C00`/danger `#C72432`/info `#0F6C77` sobre blanco y sobre sus `-bg` ≥ 4,5:1); foco visible (`0 0 0 3px var(--qx-text-link)`); estados distinguibles por texto + ícono + forma, nunca solo por color; `role="alert"`/`aria-live` en avisos, tiempos y contadores; `aria-label` en cada video ("Clip N de la vigilancia") y en cada descarte ("Descartar el clip N"); soporte de tema (claro/oscuro según tokens) y de movimiento reducido (sin animación cuando `prefers-reduced-motion`); cuerpo nunca menor a 16 px en la PWA.

## 12. Marca y componentes propuestos

Sistema `docs/arquitectura/diseno-marca.md` aplicado a QTPillo; fuente normativa `docs/Guia_Marca_Quipux.md`. Tipografía Lato (400 cuerpo, 700 títulos/botones); superficies `--qx-bg`/`--qx-bg-subtle`; bordes 1 px `--qx-border-soft`, radio 8 px; iconografía lineal 1,5 px sin relleno (una sola familia); botones primario (`--qx-text-link` sobre blanco) y peligro (`--qx-danger` + texto); badges de estado con fondo `-bg` y texto del derivado; cabecera mínima (el logo va en el menú, no en el visor); tono cercano y humano en todos los textos.

Estructura ilustrativa de pantallas (orientativa, no es implementación):

```
[Entrada] Título + qué es + límites + [Iniciar vigilancia] + [Salir]
[Vigilancia] [Visor en vivo + "Tocá el vehículo que querés registrar"] + [Quedan MM:SS · N de 3] + [Grabando clip N…] + [Disparador grande]
[Revisión] [Revisá tus clips] + [Clip 1 · reproductor · duración · Descartar] × N + [Selección de envío] + [Seguir vigilando / Cerrar y revisar] + [Enviar N clips]
[Resultado] [Recibidos ✓] + [No enviados + Reintentar/Descartar] + [Volver]
```

## 13. Discrepancia conocida, decisiones pendientes y lo que NO incluye

**Discrepancia con CA-1 (declarada, no ocultada):** el modelo de negocio (#7731, CA #7819) define el toque del vehículo como disparador directo del clip. La UI CA-1 consultada (`vigilancia.component.ts`: `qx-seleccion-vehiculo` + botón `btn-disparar-clip` "Capturar clip del vehículo marcado" separados; `revision-clips.component.ts`: revisión local sin envío) separa tocar/seleccionar y pulsar un disparador distinto. Esta propuesta recomienda el toque directo como interacción objetivo por simplicidad (una acción) y pide resolver la alineación de implementación con CA-1 fuera de este CA. Este documento no cambia código ni da por resuelta la alineación.

**Decisiones pendientes señaladas (no resueltas aquí):** (1) contrato de envío/reintento e idempotencia de CA-2 (estados, señales, no-duplicación); (2) tratamiento del material al abandonar la revisión y persistencia local tras cerrar la app (propuesta en §7, a validar); (3) aviso y consentimiento legal específico de video (contenido jurídico aprobado pendiente); (4) política de envío sin conexión, cola reanudable y reintento tras cerrar la PWA; (5) matriz exacta de teléfonos/navegadores y legibilidad al sol como garantía (este documento mantiene diseño móvil accesible sin prometer compatibilidad universal).

**Lo que este documento NO incluye ni autoriza:** Testimonio, detección automática, edición/recorte en el teléfono, grabación en segundo plano, backoffice, administración, métricas nuevas, migraciones, cambios en CA-1/CA-3, envío real, sincronización ni código de producción.
