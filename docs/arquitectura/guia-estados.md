# Guía de estados y eventos del expediente

Documento normativo y **referencia técnica** de QTPillo para arquitectura y operación, y referencia de lo que ve el ciudadano. Describe cada estado del reporte y de su corrida de análisis, cada evento de la cadena de custodia, el número de expediente y las firmas y sellos: qué significa, quién lo produce, qué hacer, qué no hacer y qué señal debe alarmar. La aplicación web de BackOffice ofrece una **adaptación operativa** de este contenido, orientada a la revisión del expediente; no es una réplica literal de este documento.

La fuente de verdad es la base: la máquina de estados la hace cumplir `trg_reportes_transicion` y los eventos los emiten los triggers y funciones de [modelo-datos.md](modelo-datos.md) §6 y §7.4. Las etiquetas ciudadanas son las de [diseno-marca.md](diseno-marca.md) §5.1 (`apps/web/src/app/compartido/ui/estados.ts`); las acciones de decisión permitidas son las de `accionesPermitidas()` en `apps/web/src/app/funcionalidades/backoffice/decision.logica.ts`. Este documento conserva el detalle técnico verificable de procesos internos, firmas, triggers, campos y mecanismos de custodia; `apps/web/src/app/compartido/estados/estados-guia.ts` ([web.md](web.md)) mantiene una única adaptación no técnica para la aplicación, la misma para validación y administración. Los cambios de semántica de dominio se actualizan en ambos, cada uno para su audiencia.

Siglas: **S** sistema (triggers y funciones de la base), **W** worker (`qtpillo_worker`), **V** validador, **A** administrador, **I** API y MCP (`qtpillo_api`), **C** ciudadano autor.

---

## 1. Ciclo de vida del reporte

```mermaid
stateDiagram-v2
    [*] --> recibido: crear_reporte() (C, por la API o PostgREST)\nnúmero de expediente asignado
    recibido --> en_analisis: el worker toma la corrida (tomar_analisis)
    recibido --> duplicado: el worker marca duplicado exacto (marcar_reporte_duplicado)
    en_analisis --> en_revision: corrida completada, banda revisar o aceptar
    en_analisis --> descartado: corrida completada, banda descartar
    en_analisis --> error_analisis: intentos agotados (reintentar_analisis)
    en_analisis --> duplicado: el worker marca duplicado exacto
    error_analisis --> en_analisis: el worker toma la corrida de nuevo
    error_analisis --> devuelto: decisión humana «devolver»
    error_analisis --> rechazado: decisión humana «rechazar» tras un reanálisis fallido
    en_revision --> aprobado: decisión humana «aprobar»
    en_revision --> rechazado: decisión humana «rechazar»
    en_revision --> devuelto: decisión humana «devolver»
    en_revision --> duplicado: decisión humana «marcar duplicado»
    devuelto --> en_analisis: el worker toma la corrida N+1
    aprobado --> purgado: retención (ejecutar_retencion)
    rechazado --> purgado: retención
    descartado --> purgado: retención
    duplicado --> purgado: retención
    purgado --> [*]
```

| de | a | quién la dispara | tipo |
|---|---|---|---|
| — | `recibido` | `crear_reporte()` con el JWT del ciudadano | ingesta |
| `recibido` | `en_analisis` | `tomar_analisis()` | worker |
| `recibido` | `duplicado` | `marcar_reporte_duplicado()` | worker |
| `en_analisis` | `en_revision` | `completar_analisis()` con banda `revisar` o `aceptar` | worker |
| `en_analisis` | `descartado` | `completar_analisis()` con banda `descartar` | worker |
| `en_analisis` | `error_analisis` | `reintentar_analisis()` al agotar los intentos | worker |
| `en_analisis` | `duplicado` | `marcar_reporte_duplicado()` | worker |
| `error_analisis` | `en_analisis` | `tomar_analisis()` | worker |
| `error_analisis` | `devuelto` | `decisiones_aplicar` (`devolver`) en el primer error de análisis | decisión humana |
| `error_analisis` | `rechazado` | `decisiones_aplicar` (`rechazar`) cuando el error es recurrente: la corrida posterior a una devolución volvió a terminar `fallido` o `incompleto` (`es_error_analisis_recurrente()`) | decisión humana |
| `en_revision` | `aprobado` | `decisiones_aplicar` (`aprobar`) | decisión humana |
| `en_revision` | `rechazado` | `decisiones_aplicar` (`rechazar`) | decisión humana |
| `en_revision` | `devuelto` | `decisiones_aplicar` (`devolver`) | decisión humana |
| `en_revision` | `duplicado` | `decisiones_aplicar` (`marcar_duplicado`) | decisión humana |
| `devuelto` | `en_analisis` | `tomar_analisis()` sobre la corrida N+1 | worker |
| `aprobado`, `rechazado`, `descartado`, `duplicado` | `purgado` | `ejecutar_retencion()` (pg_cron) | retención |

Cualquier otra transición aborta con `transicion_no_permitida`. `aprobado`, `rechazado` y `devuelto` solo se alcanzan desde dentro de `decisiones_aplicar`: la IA nunca sanciona. Cada cambio deja `estado_cambiado` (`{de, a}`) en la cadena. `purgado` es terminal.

---

## 2. Estados del reporte

Una decisión exige siempre: persona con rol de validación distinta del autor, motivo de 10 a 2000 caracteres y la API de custodia (DA-22). Además, `aprobar` y `marcar_duplicado` exigen el score vigente del expediente; `aprobar` exige código, literal cuando el código los tiene y la confirmación explícita de ambos; `rechazar` y `devolver` exigen categoría del motivo; `marcar_duplicado` exige el expediente original.

`rechazar` cita el score vigente, salvo en dos casos en que se registra sin score (`score_id` nulo): el expediente no tiene evaluación vigente (`reportes.score_vigente_id` nulo), o está en `error_analisis` después de que el reanálisis de una devolución volviera a fallar. En los dos casos la categoría solo puede ser «Evidencia insuficiente» (`evidencia_insuficiente`) u «Otro» (`otro`): sin una evaluación oficial la persona no puede fundar una sospecha de manipulación ni que el hecho no sea una infracción, porque la falta de prueba no prueba nada sobre el fondo. Lo hacen cumplir `decisiones_referencias` (lotes 98 y 100), el CHECK `decisiones_score` y, antes de tocar la red, `validarDecision()` en `decision.logica.ts`.

### 2.1 Resumen

| estado | etiqueta del personal | etiqueta ciudadana | quién lo produce | acciones de decisión permitidas | siguiente paso esperado |
|---|---|---|---|---|---|
| `recibido` | Recibido | Recibido | ingesta (`crear_reporte()`) | ninguna | el worker toma la corrida y pasa a `en_analisis` |
| `en_analisis` | En análisis | Analizando | worker | ninguna | `en_revision`, `descartado`, `duplicado` o `error_analisis` |
| `error_analisis` | Error de análisis | Error técnico | worker (intentos agotados) | `devolver` en el primer error; solo `rechazar` (sin score, con «Evidencia insuficiente» u «Otro») si el reanálisis de una devolución volvió a fallar | una persona devuelve y el worker reprocesa con la corrida N+1; tras un reanálisis fallido, una persona rechaza y el caso se cierra |
| `en_revision` | En revisión | En revisión | worker (banda `revisar` o `aceptar`) | `aprobar`, `rechazar`, `devolver`, `marcar_duplicado` | una decisión humana |
| `devuelto` | Devuelto a análisis | Reprocesando | decisión humana `devolver` | ninguna | el worker toma la corrida N+1 |
| `aprobado` | Aprobado | Aprobado | decisión humana `aprobar` | ninguna | retención al vencer el plazo |
| `rechazado` | Rechazado | No procede | decisión humana `rechazar` | ninguna | retención al vencer el plazo |
| `duplicado` | Duplicado | Ya reportado | worker (duplicado exacto) o decisión `marcar_duplicado` | ninguna | retención al vencer el plazo |
| `descartado` | Descartado por el análisis | No verificable | worker (banda `descartar`) | ninguna | retención al vencer el plazo |
| `purgado` | Purgado por retención | Archivado | retención | ninguna | ninguno: es terminal |

### 2.2 Ficha por estado

| estado | significado | qué hacer | qué NO hacer | eventos de custodia asociados |
|---|---|---|---|---|
| `recibido` | El reporte, sus originales (1 a 3) y la corrida versión 1 `pendiente` existen en una sola transacción. La hora probatoria es `recibido_en`, fijada por el servidor. Ya tiene número de expediente | Esperar a que el worker tome la corrida. Si lleva mucho tiempo sin avanzar, revisar que el worker esté en marcha y la cola (`analisis.disponible_en`, `latido_en`) | Decidir (la base lo rechaza); pedir el original para «adelantar» la revisión; reenviar el reporte desde otra cuenta | `reporte_creado`, `expediente_asignado`, `evidencia_recibida` (una por original), `analisis_encolado` |
| `en_analisis` | El worker procesa la corrida vigente: integridad del original, PixelGuard, NeuroCNT y score | Esperar. Seguir las etapas en la trazabilidad del análisis | Decidir; interpretar un resultado parcial como definitivo; tocar la corrida o el estado a mano | `estado_cambiado`, `analisis_iniciado`, `evidencia_verificada`, `evidencia_derivada_creada`, `score_calculado`, `clasificacion_generada`, `neurocnt_estado`, `evidencia_accedida` (actor `ia`) |
| `error_analisis` | La corrida falló en todos sus intentos. No hay decisión posible sobre el fondo; la corrida queda con su `error_codigo` como cola de mensajes muertos. Es recurrente cuando la corrida posterior a una devolución volvió a terminar `fallido` o `incompleto` | Leer el `error_codigo` y el evento `analisis_fallido`. En el primer error, corregida la causa (worker caído, modelo no disponible, configuración), **devolver** con categoría y motivo: crea la corrida N+1. Si el error es recurrente, **rechazar** sin score con «Evidencia insuficiente» u «Otro» y un motivo que explique el cierre: es la única salida | Aprobar o marcar duplicado; rechazar en el primer error; rechazar con una categoría que acuse fraude o inexistencia; devolver en bucle sin corregir la causa; pedir a alguien que cambie `reportes.estado` | `analisis_fallido`, `estado_cambiado`; tras devolver, `decision_registrada` y `analisis_encolado`; tras rechazar, `decision_registrada` (firmada) y `estado_cambiado` |
| `en_revision` | El análisis terminó con banda `revisar` o `aceptar` y espera una decisión humana. `aceptar` significa «la IA considera auténtica la evidencia», nunca «aprobado» | Revisar redactada, score card, señales, vetos, propuesta de código con sus soportes normativos, contexto de la captura, metadatos con su procedencia y la cadena. Confirmar código y literal uno mismo. Decidir con motivo | Aprobar por el score o por la propuesta de la IA sin revisar; decidir un reporte propio; pedir el original sin motivo; copiar la placa fuera del backoffice | `score_calculado`, `clasificacion_generada`, `estado_cambiado`, `evidencia_accedida` (cada consulta de una derivada) |
| `devuelto` | Una persona devolvió el expediente; la base creó la corrida N+1, que se analiza de nuevo. `devuelto` no fija `decision_final_en`: el caso sigue vivo | Esperar el nuevo análisis; al volver a `en_revision`, comparar con la corrida anterior | Decidir sobre la corrida anterior; devolver otra vez antes de que termine la nueva | `decision_registrada`, `estado_cambiado`, `analisis_encolado` (versión N+1) |
| `aprobado` | Una persona confirmó la infracción con su código y literal. La base creó la clasificación `humano` vigente y fijó `decision_final_en` | Consultar la firma de `decision_registrada` y, si hay calendario configurado, el sello | Registrar otra decisión (la base la rechaza); reabrir el caso por otro camino | `decision_registrada` (firmada), `estado_cambiado`, `sello_solicitado`, `sello_confirmado` |
| `rechazado` | Una persona concluyó que no procede, desde `en_revision` o, tras un reanálisis fallido, desde `error_analisis`. Al ciudadano se le dice «No procede», sin acusación | Igual que en `aprobado` | Comunicar al ciudadano el motivo interno ni la categoría | `decision_registrada` (firmada), `estado_cambiado`, `sello_*` |
| `duplicado` | El hecho ya estaba reportado: el worker lo detectó por duplicado exacto o una persona lo marcó con el expediente original. Siempre lleva `duplicado_de` | Revisar el expediente original enlazado | Tratarlo como fraude: un duplicado es otra foto del mismo hecho | `duplicado_marcado`, `estado_cambiado`; por decisión, además `decision_registrada` |
| `descartado` | El análisis quedó en banda `descartar` sin intervención humana. No hay acción de decisión ni transición de vuelta | Usarlo como dato de calidad del modelo. Si un descarte parece erróneo, abrir una incidencia de calibración | Presentarlo como fraude probado; intentar reprocesarlo cambiando el estado | `score_calculado`, `estado_cambiado` |
| `purgado` | La retención borró los originales y anonimizó los datos personales. Quedan los hashes y la cadena, que sigue íntegra | Verificar la integridad por número si se necesita | Esperar ver imágenes o ubicación; interpretar la ausencia de binarios como pérdida de integridad | `retencion_solicitada`, `retencion_evidencia_borrada`, `retencion_datos_anonimizados`, `reporte_purgado` |

---

## 3. Estados de la corrida de análisis

Un reporte tiene una o varias corridas (`analisis.version`); la vigente es la de mayor versión. La máquina la hace cumplir `trg_analisis_transicion` ([modelo-datos.md](modelo-datos.md) §6.3); el worker nunca escribe `estado` a mano.

| estado | significado | qué hacer | qué NO hacer |
|---|---|---|---|
| `pendiente` | En cola, con el perfil de ejecución estampado. `disponible_en` indica cuándo puede tomarse (reintentos con espera creciente) | Esperar; si `disponible_en` pasó hace mucho, revisar que el worker esté en marcha | Cambiar el perfil de la corrida; crear otra corrida a mano |
| `en_proceso` | Un worker la tomó y late (`latido_en`); la corrida es de ese `worker_id` en ese `intento`, y un worker que ya no la posee no la late ni la cierra (`analisis_posesion_perdida`). Si deja de latir, `recuperar_analisis_colgados()` la da por fallida y la reintenta. Si el worker se apaga ordenadamente, la libera (`liberar_analisis()`): vuelve a `pendiente` disponible ya y sin gastar el intento | Esperar; revisar el latido si no avanza | Tomarla desde otro proceso; darla por perdida mientras late |
| `completado` | Terminó con score. El reporte pasó a `en_revision` o `descartado`. Terminal | Revisar el resultado en el expediente | Reabrirla: un nuevo análisis es una corrida N+1 por `devolver` |
| `incompleto` | El pipeline corrió entero pero una señal **bloqueante** no pudo calcularse, así que no hay decisión posible. Lleva `error_codigo`. Se reintenta mientras queden intentos | Leer el `error_codigo`; si se agotan los intentos, corregir la causa y devolver | Confundirlo con una evidencia fraudulenta; forzar un score |
| `fallido` | El intento reventó o dejó de latir. Lleva `error_codigo`. Se reintenta mientras queden intentos; agotados, el reporte pasa a `error_analisis` | Igual que en `incompleto` | Devolver en bucle sin corregir la causa |
| `cancelado` | Se canceló antes de terminar; ningún worker la volverá a tomar. Terminal | Comprobar por qué se canceló (la auditoría del proceso que la canceló) | Contarla en las métricas: no se ejecutó |

---

## 4. Eventos de la cadena de custodia

Cada evento está encadenado por reporte (`secuencia`, `hash_anterior`, `hash`) y su payload no contiene datos personales. Los emiten triggers y funciones de la base, nunca el cliente ([modelo-datos.md](modelo-datos.md) §7.4). La columna «firmado» indica si el evento lleva firma Ed25519: solo `decision_registrada`, cuando la decisión se registró por la API o por una integración (MCP o espejo REST) con clave de firma configurada.

| evento | qué significa | quién lo emite | firmado | qué revisar | señales de alarma |
|---|---|---|---|---|---|
| `reporte_creado` | Nació el expediente: aviso legal aceptado, ciudad y origen de la captura (`live`, `galeria`, `desconocido`) | trigger `trg_reportes_emitir_creado` (actor ciudadano) | no | Que sea la secuencia 1 y que `origen_captura` coincida con lo que muestran los metadatos de la captura | No es la secuencia 1; `galeria` en un entorno sin modo demo declarado |
| `expediente_asignado` | Se asignó el número `QTP-AAAA-NNNNNN` | trigger `trg_reportes_emitir_creado` al crear (secuencia 2); `trg_reportes_emitir_custodia` si el número nace en un cambio de estado | no | Que el número del evento sea el del expediente | Dos eventos de asignación en un mismo reporte; número distinto del mostrado |
| `evidencia_recibida` | Se registró un original con su SHA-256, tamaño y si el cliente declaró su propio hash | trigger de `evidencias` (actor ciudadano) | no | Número de originales (1 a 3) y `hash_cliente_presente` | Más originales que los que ve el expediente |
| `evidencia_verificada` | El worker descargó el original y recalculó el SHA-256; informa si coincide con el hash del cliente | trigger de `evidencias` (actor ia) | no | `hash_cliente_coincide` | `hash_cliente_coincide = false`: el archivo cambió entre el dispositivo y el servidor |
| `analisis_encolado` | Se creó una corrida con su versión y perfil | trigger `trg_encolar_analisis` | no | Versión y perfil | Versión que no aumenta de uno en uno |
| `analisis_iniciado` | Un worker tomó la corrida (versión e intento) | trigger de `analisis` | no | Número de intento | Muchos intentos seguidos sobre la misma corrida |
| `analisis_completado` | La corrida terminó con score | trigger de `analisis` | no | Que exista `score_calculado` antes | Completado sin score calculado |
| `analisis_fallido` | El intento falló (`fallido`) o no pudo decidir (`resultado: incompleto`), con `error_codigo` | trigger de `analisis` | no | `error_codigo` | Repetido en cada intento con el mismo código |
| `analisis_reintentado` | La corrida volvió a la cola para otro intento, o la liberó su worker al apagarse (`resultado: liberado`, sin gastar intento) | trigger de `analisis` | no | Intento y espera | Reintentos sin fin |
| `evidencia_derivada_creada` | El worker creó una derivada (`redactada`, `miniatura`, `mapa_forense`) de un original, con su hash y modelo | trigger de `evidencias` (actor ia) | no | Que cada derivada apunte a un original del mismo reporte | Derivada sin original de origen |
| `score_calculado` | El motor fijó el score, la banda, los vetos y el perfil | trigger de `antifraude.scores` (actor ia) | no | Banda, vetos y perfil de la corrida | Un score que no coincide con el que muestra la score card |
| `clasificacion_generada` | Una propuesta de código (NeuroCNT, VLM, motor de reglas) o la clasificación humana al aprobar | trigger de `clasificaciones` (actor ia o validador) | no | Fuente, código, literal y soportes | Clasificación `humano` sin `decision_registrada` |
| `estado_cambiado` | El reporte cambió de estado (`{de, a}`) | trigger `trg_reportes_emitir_custodia` | no | Que la secuencia de estados siga el diagrama de §1 | Una transición fuera del diagrama |
| `decision_registrada` | Una persona decidió: acción, código confirmado, categoría, score, vía y hash del motivo (el motivo nunca entra en la cadena) | trigger `decisiones_aplicar` (actor validador o administrador) | **sí**, por la API o la integración | La firma (§6), la vía y que el actor no sea el autor | Firma ✗; vía `mcp` sin cliente de integración conocido; decisión de la misma persona que reportó |
| `evidencia_accedida` | Alguien abrió una evidencia: tipo, actor y código de motivo | `registrar_acceso_evidencia()` | no | Quién abrió qué y con qué motivo | Acceso a un original fuera de la administración o del worker; accesos repetidos sin razón; accesos de integración a originales |
| `sello_solicitado` | Se pidió un sello de tiempo OpenTimestamps sobre un hash | trigger de `sellos_tiempo` | no | Proveedor y hash sellado | Hash sellado que no es un hash de la cadena |
| `sello_confirmado` | El calendario confirmó el sello | trigger de `sellos_tiempo` | no | Fecha de confirmación | Confirmación sin solicitud previa |
| `duplicado_marcado` | El reporte quedó como duplicado del expediente indicado | trigger `trg_reportes_emitir_custodia` | no | El original enlazado | Duplicado de sí mismo o de un reporte inexistente |
| `retencion_solicitada` | La retención pidió borrar un objeto, con su hash y la política | `ejecutar_retencion()` | no | Política y plazo | Retención sobre un expediente sin decisión final |
| `retencion_evidencia_borrada` | Storage confirmó el borrado del objeto; el hash sobrevive | `reconciliar_retencion()` | no | Que el sha256 coincida con el del original | Borrado sin solicitud previa |
| `retencion_datos_anonimizados` | Se anonimizaron los campos personales (descripción, ubicación, contexto, placa, motivo) | `ejecutar_retencion()` | no | Campos anonimizados | Anonimización antes de la decisión final |
| `reporte_purgado` | El reporte pasó a `purgado` | trigger `trg_reportes_emitir_custodia` | no | Que la cadena siga íntegra | Cadena rota tras la purga |
| `neurocnt_estado` | Alta o cambio de estado del subtrabajo NeuroCNT de la corrida (`ejecucion_id`, `estado`, `intento`) | trigger `trg_neurocnt_custodia` sobre lo que escribe el worker (actor sistema) | no | Estado y desenlace | `fallida_definitiva` repetida |

Señales de alarma transversales:

- **Cadena rota.** `verificar_cadena()` devuelve `integra = false` con `primera_ruptura`: un evento se alteró, falta o se insertó fuera de orden. No decidir; escalar a administración con el número de expediente y la secuencia de la ruptura.
- **Hash del cliente que no coincide.** `evidencia_verificada` con `hash_cliente_coincide = false` activa la señal bloqueante `hash_coincide` de PixelGuard. La evidencia no es la que salió del dispositivo.
- **Acceso inesperado.** `evidencia_accedida` sobre un original por alguien que no es la administración con motivo ni el worker con actor `ia` (DA-06, DA-34).

---

## 5. Número de expediente

| aspecto | regla |
|---|---|
| Formato | `QTP-AAAA-NNNNNN` (`^QTP-[0-9]{4}-[0-9]{6}$`) |
| Cuándo se asigna | Al **crear** el reporte, en la misma transacción de `crear_reporte()`. `crear_reporte()` lo devuelve y el recibo del ciudadano lo muestra. Un reporte que espera en la cola offline del dispositivo aún no tiene número: se asigna al sincronizar |
| Cómo | `asignar_numero_expediente()`: `AAAA` es el año del instante de creación en hora de Bogotá; `NNNNNN` sale de una secuencia global que no se reinicia cada año. El año es informativo; la unicidad la garantiza la secuencia |
| Inmutabilidad | Se asigna una sola vez y no cambia con ningún estado posterior, tampoco con `devuelto` ni con la purga |
| Custodia | `expediente_asignado` con `numero_expediente`, justo después de `reporte_creado` (secuencia 2). En los reportes numerados por la asignación retroactiva del lote 96 el evento va después de sus eventos existentes |
| Huecos | La secuencia no es transaccional: una ingesta que falla consume un número. Un hueco en la numeración no es una alarma |
| Verificación pública | `/verificar/<número>` y `verificar_expediente()` responden por **cualquier** reporte numerado, esté o no decidido, sin datos personales: estado, ciudad, hashes de las evidencias, cadena, sellos y firma. Un número inexistente responde lo mismo que uno sin permiso (sin oráculo de enumeración). Un expediente purgado sigue verificándose |

---

## 6. Firmas y sellos

### 6.1 Firma Ed25519

| aspecto | regla |
|---|---|
| Qué se firma | El `hash` del evento `decision_registrada` (los 64 caracteres hexadecimales tal como están almacenados, en UTF-8), no el canon: firmar no altera la cadena |
| Quién firma | La API, después de registrar la decisión y en una transacción posterior, con `firmar_evento()` como `qtpillo_api`. La clave privada vive fuera del repositorio y de la base (`QTPILLO_FIRMA_PRIVADA_PATH`). Ninguna sesión de Supabase Auth ni el worker ejecutan `firmar_evento()` |
| Con qué clave | Una fila de `claves_firma` vigente en el instante de la firma (`vigente_desde` ≤ ahora < `vigente_hasta`, o sin `vigente_hasta`): `nombre`, `huella` (SHA-256 hexadecimal de la clave pública cruda) y `clave_publica` (base64 de la clave pública Ed25519 cruda de 32 bytes). El evento guarda `clave_firma_id`; rotar es registrar otra clave, y las antiguas se conservan para verificar las firmas históricas |
| Qué exige la base | `firmar_evento()` rechaza, sin escribir nada, un evento inexistente (`evento_inexistente`), un evento que no sea `decision_registrada` (`firma_evento_no_firmable`), una firma que no mida 64 bytes (`firma_longitud_invalida`) y una clave inexistente, no Ed25519 o fuera de vigencia (`clave_firma_no_vigente`). Un evento ya firmado no admite otra firma ni otra clave (`custodia_inmutable`). La base no verifica la firma criptográficamente: la verifica quien lee (el backoffice, un verificador externo) con la clave pública |
| Cómo verifica el backoffice | Decodifica `clave_publica` a sus 32 bytes, la importa como clave Ed25519 cruda en el navegador (WebCrypto; biblioteca de respaldo cuando el navegador no implementa Ed25519, verificar en docs de cada navegador) y verifica la firma sobre los bytes UTF-8 del `hash` hexadecimal del evento |
| Una firma no deshace nada | Si la firma falla, la decisión queda registrada con `firma.estado = pendiente` (DA-23) |

| indicador | significado | qué hacer |
|---|---|---|
| ✓ firmada | La firma verifica con la clave pública registrada en `claves_firma` | Nada |
| ✗ firma inválida | Hay firma pero no verifica con la clave indicada | **Alarma**: no confiar en la decisión; escalar a administración con el número y la secuencia |
| «sin firma» | El evento no lleva firma. Es lo normal en todo evento que no sea `decision_registrada`; en `decision_registrada` significa que la API no tenía clave configurada o registrada | En `decision_registrada`, avisar a administración para configurar la clave; la decisión sigue siendo válida y su integridad la garantiza la cadena |

### 6.2 Sellos OpenTimestamps

| aspecto | regla |
|---|---|
| Cuándo existen | Solo si la API tiene `OTS_CALENDARS` configurado. Sin calendarios la decisión responde `sello.estado = no_solicitado` y no hay fila en `sellos_tiempo` |
| Qué se sella | El hash de la cabeza del expediente, con `solicitar_sello_expediente()` después de la decisión |
| Estados | `pendiente` → `confirmado` o `fallido`. Es asíncrono: la confirmación en la cadena de bloques tarda horas; `pendiente` no es una alarma. La confirmación la escribe el worker, único rol con UPDATE sobre `sellos_tiempo` |
| Inmutabilidad | Un sello confirmado congela su `prueba` y su `hash_sellado` |

---

## 7. Qué no hacer nunca

| regla | por qué |
|---|---|
| Nunca UPDATE de `reportes.estado` | La máquina de estados solo admite las transiciones de §1 y las de decisión solo desde `decisiones_aplicar`; reprocesar es devolver |
| Nunca decidir sin motivo | La base exige 10 a 2000 caracteres; el motivo va a `decisiones` y su hash a la cadena |
| Ningún score aprueba | El score es un índice anti-fraude; `aceptar` no es `aprobado`. Solo una persona aprueba, confirmando código y literal |
| Nunca decidir un reporte propio | La base lo rechaza (`decision_autoevaluacion`) |
| Decidir solo por la API de custodia | Ninguna sesión inserta en `decisiones` (DA-22); solo por la API la decisión queda firmada |
| No pedir el original salvo administración con motivo | La redactada es la vista por defecto; el original tiene datos personales y cada acceso queda en la cadena (DA-06) |
| No compartir placas fuera del backoffice | La placa en claro solo existe en el backoffice; fuera va enmascarada |
| No mostrar al ciudadano score, señales, pesos, umbrales ni payload de custodia | Permitiría calibrar falsificaciones por ensayo y error (DA-03) |
| No editar un perfil de ejecución | Un cambio de pesos o umbrales es un perfil nuevo publicado; el vigente es inmutable |
| No acusar en `descartado` ni en `rechazado` | Al ciudadano se le dice «No verificable» y «No procede»; nadie probó un fraude |
| No tratar una captura de galería como fraude probado | La galería solo existe en el modo demo declarado; PixelGuard la penaliza en `captura_en_vivo` sin vetarla (DA-61) |
