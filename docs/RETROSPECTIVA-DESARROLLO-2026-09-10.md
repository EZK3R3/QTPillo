# Retrospectiva técnica del desarrollo de QTPillo

Fecha de elaboración: 10 de septiembre de 2026.

Este documento explica el trabajo que desembocó en la base canónica y la integración de NeuroCNT: cómo estaba el repositorio, qué se conservó, qué se modificó, las razones técnicas de las decisiones y las comprobaciones realizadas. Es un registro histórico solicitado por el responsable del proyecto. Las instrucciones vigentes para implementar siguen en [desarrollo.md](desarrollo.md), [modelo-datos.md](arquitectura/modelo-datos.md) y [neurocnt.md](arquitectura/neurocnt.md).

## 1. Alcance y fuentes de esta reconstrucción

Se contrastaron el historial de Git, los documentos versionados, las migraciones y el registro de verificaciones. Hay tres puntos de referencia que no deben confundirse:

| Referencia | Qué representa | Cómo se conoce |
|---|---|---|
| `7b7d313` | Última base publicada antes de la consolidación | Contenido recuperable con `git show`; README y contratos de los módulos anteriores |
| Sesión del 8 de septiembre | Reorganización del modelo y arquitectura que ya estaba en marcha al retomar | Traspaso de sesión y bitácora conservada en `HANDOVER.md`; sus cambios se incorporaron al commit principal posterior |
| `0b584c5` y `dca2bd6` | Entrega consolidada y documentación de su publicación | Commits publicados en `chore/cierre-base-canonica` |

El commit principal agrupa trabajo de varias sesiones. Su diff no significa que todos los cambios se inventaran durante la última intervención: parte de la arquitectura y de las primeras 24 migraciones se recibió, revisó y conservó. Las correcciones de cierre se añadieron en los lotes 25–26; NeuroCNT se incorporó en los lotes 27–30.

Los problemas descritos fueron defectos reproducidos localmente, inconsistencias documentales o riesgos encontrados al diseñar y revisar. No hay evidencia de incidentes en producción ni de una aplicación desplegada afectada por ellos.

## 2. Qué se pidió y cuál fue el resultado

La solicitud inicial fue recuperar el desarrollo interrumpido a partir de `TRASPASO-SESION-2026-09-08.md`, terminar la alineación del modelo, limpiar el repositorio y dejar una base útil para que agentes de IA implementaran el producto. Después se añadieron cuatro propuestas NeuroCNT, con la instrucción de analizarlas, aplicarlas a la persistencia y consolidarlas en un documento útil. Finalmente se autorizó commit y push documentados.

El resultado es una base de persistencia, contratos, arquitectura y herramientas de verificación. La API, el worker, la PWA, el MCP y los paquetes de negocio continúan como estructura inicial y contratos de implementación; no se desarrolló una aplicación completa de inferencia o atención de reportes.

## 3. Cómo estaba el código antes

### 3.1 Base publicada anterior

El README de `7b7d313` describía 25 migraciones, 15 archivos pgTAP, 16 JSON Schema, 32 tablas, 26 enums y 10 vistas. Estas cifras son el inventario declarado en aquella revisión; no se volvió a ejecutar esa versión para elaborar esta retrospectiva.

Ya existían decisiones valiosas: conservación de evidencia, custodia encadenada, RLS, catálogos normativos, señales antifraude, validación humana, monorepo y contratos entre componentes. El trabajo no empezó desde cero.

Sin embargo, el diseño del worker todavía lo describía como consumidor de `pgmq`, responsable de ejecutar un pipeline extenso: metadatos, coherencia externa, duplicados, recaptura, detección de IA, redacción, OCR, reglas de pico y placa, VLM y score. La clasificación visual proponía directamente un código de infracción.

La documentación repartía el contexto entre el roadmap, el modelo de datos con deltas históricos, un contrato separado del motor antifraude, instrucciones de instalación y artefactos SDD. Los módulos de aplicación eran carpetas reservadas y README, no servicios funcionales.

### 3.2 Estado recibido al retomar

La sesión del 8 de septiembre ya había preparado una reorganización importante: dos esquemas propios, paquetes puros, cola en `analisis`, perfiles de ejecución y agregación por evidencia. Había 24 migraciones canónicas nuevas y pruebas adaptadas, pero el cierre seguía pendiente: revisar permisos e integridad, alinear contratos completos, completar herramientas de verificación, consolidar documentación y publicar.

Por ello se preservó esa dirección arquitectónica y se trabajó sobre sus problemas concretos. No se introdujo otro stack ni se trató QTPillo como un proyecto Java QITS por su ubicación en disco.

### 3.3 Comparación de las etapas

| Aspecto | Base publicada anterior | Base cerrada antes de NeuroCNT | Entrega final |
|---|---|---|---|
| Migraciones | 25 del diseño anterior | 26 del modelo canónico | 30 |
| Tablas | 32 según README anterior | 35 | 49 |
| Enums | 26 según README anterior | 29 | 36 |
| JSON Schema | 16 | 18 | 28 |
| Archivos pgTAP | 15 | 18 | 21 |
| Cola descrita | `pgmq` | Tabla `analisis` | `analisis` y subtrabajos NeuroCNT |
| Clasificación | Reglas y VLM con código directo | Compatibilidad con esas fuentes | Hechos visuales y evaluación normativa sustentada |
| Guía para agentes | Contexto distribuido | `docs/desarrollo.md` compartido | Guía compartida y especificación única NeuroCNT |

## 4. Arquitectura: qué se conservó y por qué

Se mantuvo el monorepo con workspaces pnpm y uv. Separar repositorios o introducir submodules habría añadido coordinación de versiones, instalaciones y cambios de contrato a un equipo pequeño y con plazo limitado. La base permite revisar un cambio de esquema y sus consumidores en una misma entrega.

Se hizo explícita la frontera entre cálculo y persistencia:

| Componente | Responsabilidad fijada | Motivo |
|---|---|---|
| `packages/pixelguard` | Calcular señales, normalización y agregación | Probar el motor con fixtures sin credenciales ni PostgreSQL |
| `packages/clasificador` | Núcleo de clasificación; posteriormente NeuroCNT | Separar percepción y evaluación de los adaptadores de infraestructura |
| `packages/dominio` | Casos de uso compartidos | Evitar que API y MCP dupliquen reglas de negocio |
| `services/worker` | Cola, Storage, proveedores y persistencia | Concentrar las transacciones y los efectos externos en un adaptador identificable |
| `services/api` y `services/mcp` | Autorización, transporte y adaptación al dominio | Mantener coherencia entre los dos canales de integración |
| `apps/web` | Captura, seguimiento y validación humana | Consumir contratos sin trasladar secretos o controles del servidor al cliente |
| `supabase` | Integridad, RLS, custodia, catálogos y retención | Hacer cumplir las reglas también cuando un consumidor se equivoca |

No se prometió desacoplamiento solo en documentos: la verificación estática comprueba que los paquetes puros de percepción y clasificación no importen los adaptadores de persistencia o servicios prohibidos por esa frontera.

## 5. Reorganización de persistencia heredada y consolidada

### Dos esquemas con responsabilidades distintas

`public` conserva expediente, evidencia, identidad, custodia, integración, catálogos y colas. `antifraude` guarda perfiles y resultados propios del motor. Esta separación permite identificar qué pertenece a la medición del fraude y qué pertenece a la gestión del expediente.

### Cola en `analisis`

La dirección recibida sustituyó `pgmq` por la propia fila de análisis, con `SKIP LOCKED`, latido, reintentos y estado `incompleto`. Se conservó porque evita duplicar la identidad y el estado del trabajo entre una cola y otra tabla. La ingesta crea el análisis pendiente dentro de la transacción del expediente; si esa transacción falla, tampoco queda trabajo huérfano en la cola.

Esto no vuelve atómica la subida del binario a Storage junto con PostgreSQL: primero se sube el objeto, después se confirma el reporte y sus referencias. Los objetos que queden huérfanos requieren su mecanismo de limpieza.

### Perfil fijado y score por evidencia

La ejecución fija un `perfil_ejecucion_id`, en lugar de reconstruir su configuración consultando repetidamente lo vigente. El score por imagen y la agregación del reporte permiten conservar qué evidencia produjo cada señal y evitar que un promedio oculte una imagen problemática.

Se mantuvo la distinción entre score y probabilidad. Sin calibración no corresponde presentar un índice heurístico como probabilidad de fraude. Tampoco una banda favorable del score aprueba administrativamente una infracción: la decisión sigue siendo humana.

### Sustitución de los borradores SQL

La consolidación heredada reemplazó las 25 migraciones del diseño anterior por 24 del modelo canónico; después se añadieron seis lotes de cierre. El historial Git conserva la versión anterior.

Esta sustitución corresponde a la preparación de una base local, sin proyecto remoto del reto vinculado. No constituye una ruta de actualización validada para una base remota que hubiera aplicado las migraciones antiguas. Si aparece una instalación así, habrá que reconciliar su historial y datos antes de usar esta entrega. Una vez fijado el modelo canónico, las correcciones funcionales se incorporaron como migraciones nuevas.

## 6. Defectos anteriores registrados en el traspaso

La bitácora del 8 de septiembre documenta estas correcciones previas al cierre retomado:

| Problema | Consecuencia | Solución conservada |
|---|---|---|
| `crear_reporte()` insertaba en `analisis` sin permisos/política suficientes para `authenticated` | La ingesta podía fallar con la identidad real del ciudadano | Política de inserción propia y permisos correspondientes |
| La ingesta invocaba directamente una función de custodia no autorizada al ciudadano | Fallaba la transacción; dar acceso general a esa función permitiría fabricar eventos | Emisión de eventos mediante triggers de las filas persistidas |
| Un trigger append-only impedía anonimizar auditoría | La retención no podía eliminar IP y user agent | Excepción estricta de anonimización; cierre posterior de su borrado autorizado |
| Se comparaba `current_user` dentro de `SECURITY DEFINER` | Se evaluaba al propietario de la función, no al rol original de servicio | Comprobación del rol efectivo de la conexión |
| Triggers de configuración se ejecutaban en un orden inconveniente | Un dato inválido producía un error distinto del esperado | Orden explícito mediante nombres de trigger |

Estos antecedentes explican por qué el cierre insistió en ejecutar con roles reales y comprobar transacciones completas, en vez de dar por correcto un esquema solo porque el SQL compilara.

## 7. Correcciones de cierre: migración 25

La revisión de la base canónica identificó permisos demasiado amplios y relaciones que podían ser válidas individualmente pero incoherentes entre sí. Se corrigieron con el lote `25_integridad_permisos.sql` y regresiones, principalmente en la prueba 17.

| Antes del cierre | Cambio | Razón técnica |
|---|---|---|
| El worker tenía capacidad de modificar más campos del expediente y la cola de los necesarios | Grants por columna y operaciones de cierre controladas | RLS controla filas; no reemplaza restricciones sobre qué columnas puede cambiar un actor |
| El ciudadano podía proporcionar campos de control de la ingesta | INSERT limitado a campos de entrada | Estados, marcas y valores del servidor deben nacer de defaults o lógica autorizada |
| Un perfil retirado o una definición de modelo podía alterar la interpretación del pasado | Inmutabilidad de definiciones publicadas, retiradas y referenciadas | Reproducir exige conservar la configuración usada |
| El worker podía consultar el perfil actualmente vigente en lugar del fijado | `antifraude.perfil_por_id(id)` | Una publicación posterior no debe cambiar la corrida en curso |
| Referencias independientes aceptaban IDs de expedientes distintos | FK compuestas y comprobaciones de pertenencia | Un UUID existente no demuestra que pertenezca al mismo reporte |
| La clasificación vigente podía cambiar después de la decisión humana | Restricción de escritura del worker al estado autorizado | Proteger el resultado de validación frente a una actualización tardía |
| Los motivos de acceso podían contener texto libre en custodia | Códigos de motivo cerrados | Evitar copiar datos personales a una cadena que debe conservarse |
| Existían valores de credenciales de arranque para roles de servicio | Contraseñas anuladas y provisión posterior documentada | Impedir que la plantilla funcione como credencial reutilizable |

Se añadieron `completar_analisis(uuid)` y `marcar_reporte_duplicado(uuid, uuid)` como operaciones explícitas. El worker no necesita UPDATE general para representar esas transiciones.

Ejemplo del cambio de criterio: relacionar una clasificación con un `analisis_id` existente y un `reporte_id` existente no era suficiente. Ambos deben corresponder entre sí. El modelo final comprueba esa asociación, de forma que una mezcla accidental entre dos expedientes se rechace en la base.

## 8. Contratos completos: migración 26 y herramientas

Había JSON Schema compartidos y validaciones SQL que representaban subconjuntos más laxos. Esto podía hacer que un payload pasara por una capa y fallara en otra, o que PostgreSQL aceptara una forma que el contrato no permitía.

Se creó `packages/contracts/check_contracts.py`, con mapeos explícitos de contrato a columna o fragmento. El lote 26 contiene 21 CHECK completos generados desde los 18 contratos base, y la prueba 18 verifica su equivalencia. El comando `--check` detecta divergencias.

Se conservaron versiones contractuales con sentido propio. `score_card.v3` reemplazó el borrador v2 retirado; se añadieron contratos de resultado antifraude y agregación multiimagen. Los formatos `vlm_salida.v1` y `motor_reglas.v1` permanecieron porque las clasificaciones históricas siguen siendo válidas.

El generador no es una autorización para reescribir migraciones aplicadas. La integración posterior de NeuroCNT usa un generador y un lote nuevos; las pruebas verifican que el render histórico de la migración 26 y su prueba no cambie.

## 9. NeuroCNT: del análisis recibido al modelo implementado

### 9.1 Lo que trajeron las cuatro propuestas

Los archivos recibidos fueron:

- `docs/neurocnt-spec-base.md`.
- `docs/neurocnt-modelo-comunicacion.md`.
- `docs/neurocnt-modelo-datos-bd.md`.
- `docs/neurocnt-flujo-interno-persistencia.md`.

Definían una capacidad que obtiene hechos de imágenes, consulta fuentes normativas y produce candidatas. Compartían contenido y dejaban aspectos de ejecución, pertenencia, cierre y retención por resolver. Eran propuestas de desarrollo; su existencia no significaba que el worker ya estuviera implementado.

Se consolidaron en [arquitectura/neurocnt.md](arquitectura/neurocnt.md), conservando el nombre del paquete `qtpillo_clasificador` y los adaptadores en el worker. No se creó otro servicio, broker o repositorio solo por introducir el nombre NeuroCNT.

### 9.2 Separar observación y evaluación normativa

El flujo anterior describía un VLM que recibía la imagen redactada y devolvía un código. El nuevo contrato separa:

```text
Imagen redactada → hechos visuales tipados → consulta institucional
→ fragmentos congelados → evaluación normativa → cero o varias candidatas
→ validación humana posterior
```

La razón es poder auditar por separado qué se observó y qué soporte normativo se utilizó. El VLM no produce una conclusión jurídica. La evaluación normativa debe citar hechos y fragmentos efectivamente entregados. La ausencia de una candidata no se confunde con un fallo técnico.

### 9.3 Tablas añadidas

| Tabla | Información que aporta |
|---|---|
| `neurocnt_ejecuciones` | Identidad del subtrabajo, pipeline, intentos, posesión y desenlace |
| `extracciones_visuales` | Invocación visual, entrada, respuesta, versión y consumo |
| `extraccion_evidencias` | Todas las imágenes entregadas, incluidas las que no generaron hechos |
| `hechos_catalogo` | Claves versionadas, tipos, valores permitidos y cardinalidad |
| `hechos_visuales` | Observaciones tipadas y confianza perceptiva |
| `hechos_evidencias` | Regiones de imagen que sustentan cada observación |
| `fuentes_normativas` | Dominio/ruta, procedencia, ámbito, vigencia y habilitación |
| `consultas_normativas` | Entrada de búsqueda, fuente y estado de cada consulta |
| `consulta_resultados` | Fragmentos exactos, URL, fecha y hash calculado |
| `evaluaciones_normativas` | Invocación normativa y snapshots de entrada/salida |
| `evaluacion_hechos` | Todos los hechos que recibió el evaluador |
| `evaluacion_consultas` | Todas las consultas cuyos resultados recibió |
| `clasificacion_hechos` | Hechos citados por una candidata |
| `clasificacion_soportes_normativos` | Fragmentos exactos citados por una candidata |

Se extendió `clasificaciones` con ejecución, evaluación y método para la fuente `neurocnt`. Esos campos son obligatorios para NeuroCNT y no se imponen a las fuentes humanas o históricas. Una evaluación sin coincidencias genera cero candidatas, no una fila con código legal inventado o null.

### 9.4 Decisiones que resolvieron ambigüedades

| Tema | Decisión aplicada | Qué la motivó |
|---|---|---|
| Orden de persistencia | Confirmar padre y manifiesto antes de red; confirmar respuesta, hijos y cierre juntos | Cerrar primero y añadir soportes después contradice la inmutabilidad |
| Reanudación | Conservar fases cerradas y usar `paso_clave` estable con intento | Repetir todo el trabajo tras una caída puede duplicar candidatas y consumo |
| Posesión | Token rotado, lease de diez minutos y verificación dentro de cada transacción de escritura | Un proceso rezagado no debe escribir resultados de un intento reemplazado |
| Resultado final | `finalizar_neurocnt` construye IDs desde las filas y exige omisiones o errores coherentes | Evitar un estado exitoso con una respuesta desconectada de lo persistido |
| Manifestaciones vacías | Registrar imágenes, hechos y consultas entregados aunque no produzcan salidas | Sin entrada completa no se puede distinguir ausencia observada de omisión del pipeline |
| Catálogo de hechos | Referencia por clave y versión; congelar definiciones utilizadas | Cambiar el significado de una clave reinterpretaría resultados anteriores |
| Valor de un hecho | Un único valor del tipo permitido; indeterminado sin valor | Evitar representaciones ambiguas y datos inventados para completar campos |
| Fragmentos entregados | Todos los resultados ordenados de cada consulta vinculada | La cita debe apuntar a contenido realmente visto por el evaluador |
| Unicidad de candidatas | Evaluación, código y literal, tratando null como un mismo literal ausente | Un índice convencional permitiría duplicados con literal null |
| Fuentes institucionales | Activación y verificación explícitas; sin fuentes ficticias activas | No confundir una configuración de demostración con respaldo normativo |
| Contexto y privacidad | Datos mínimos y referencias; sin placa completa, GPS preciso ni URLs firmadas en snapshots | Evitar multiplicar datos identificables en proveedores, trazas y tablas |

### 9.5 Hallazgos durante la revisión de la implementación nueva

La primera implementación en curso no era suficiente por comparar solo algunos identificadores. La revisión independiente detectó que un snapshot podía conservar el ID de un hecho y alterar su valor. Se añadió comparación semántica con los datos canónicos: clave, versión, valor, indeterminado y confianza. La consulta web también comprueba la identidad y el contenido de los hechos que recibe.

Se verificaron además los metadatos de imágenes, el catálogo visual entregado y los fragmentos exactos. El catálogo queda protegido incluso cuando una extracción no produce hechos: una invocación vacía también utilizó esa definición.

Otro ajuste fue impedir repetir un paso ya confirmado bajo un nuevo intento. La base protege las claves de paso; el adaptador debe mantenerlas estables. Cambiar arbitrariamente la clave para la misma operación no constituye un reintento correcto.

No se prometió una única llamada externa por trabajo: una caída después de que el proveedor responda y antes de confirmar la respuesta puede ocasionar una repetición. La idempotencia local no controla por sí sola el cobro o la ejecución del proveedor.

### 9.6 Migraciones y contratos nuevos

El lote 27 añade tipos y valores enum; se separó porque PostgreSQL exige confirmar nuevos valores antes de usarlos en el lote siguiente. El 28 instala el agregado relacional, integridad, funciones, permisos, catálogos y custodia. El 29 instala siete CHECK desde los diez contratos nuevos. El 30 integra la retención del agregado.

Los diez contratos cubren trabajo, solicitud visual, hechos, caso de clasificación, solicitud y resultado de consulta, solicitud y resultado de evaluación, finalización y error. No todos requieren su propia columna JSONB: algunos son fronteras de comunicación; por eso hay diez schemas y siete vinculaciones SQL nuevas.

## 10. Retención sin destruir la auditoría

La incorporación de snapshots creaba copias nuevas del contexto del caso. Borrar el original en Storage o anonimizar el reporte ya no bastaba para cumplir la política de minimización del diseño.

Se añadió un hook a la transición del reporte a `purgado`. Elimina entradas, respuestas y trazas de invocaciones; anonimiza términos de búsqueda, descripciones visuales y justificaciones de candidatas. Conserva IDs, pertenencia, hashes, versiones, estados y soportes institucionales públicos.

La excepción a la inmutabilidad es estrecha: propietario efectivo autorizado, reporte purgado y únicamente las transformaciones previstas. No se usa `current_user` como prueba de identidad dentro de una función `SECURITY DEFINER`, porque allí siempre representaría al dueño de la función. El worker no puede abrir esa excepción para editar datos cerrados.

Las entradas pueden ser SQL NULL tras una anonimización autorizada; un JSON literal `null` no se convierte por ello en un payload válido. Los generadores y la exportación de fixtures se alinearon con esa diferencia.

La conservación del hash permite comprobar integridad, pero no reconstruir el texto borrado. Se documentó expresamente que después de purgar no se garantiza reproducción textual del snapshot. Los hashes se calculan sobre la representación persistida; no se presentan como hashes del request HTTP original.

## 11. Pruebas y entorno reproducible

Docker no estuvo operativo para la verificación local de Supabase. Se completó el arnés PostgreSQL 17 con stubs de los servicios y extensiones ausentes, preservando las validaciones de negocio que sí podía ejecutar.

Se reforzó el arnés para fallar ante errores SQL, fallos TAP, planes incompletos o conexiones interrumpidas. Contar líneas exitosas no basta para demostrar que un archivo de pruebas terminó. Además, se exportan JSON dentro de la transacción antes del rollback y se validan con `jsonschema` en Python.

Se añadieron `scripts/verificar_base.py`, `scripts/verify.py`, pruebas del lector TAP y verificadores de contratos. Se instalaron los miembros del workspace Python y se fijaron dependencias mediante `uv.lock` y `pnpm-lock.yaml`. La automatización compartida permite que un agente reproduzca los checks sin depender de la instalación personal del agente anterior.

| Verificación de la entrega | Resultado registrado |
|---|---|
| Cadena de migraciones | 30 migraciones aplicadas en tres pasadas |
| Seed | Dos pasadas idempotentes |
| pgTAP completo | 21 archivos; 1.209 aserciones aprobadas y 42 omitidas explícitamente; cero fallos |
| Total de entradas TAP | 1.251; las omisiones no se contabilizan como aserciones ejecutadas |
| JSON exportados | 629 valores válidos, incluidos datos repetidos entre fixtures |
| Lotes finales NeuroCNT | 28–30 reaplicados tres veces adicionales |
| Regresiones NeuroCNT repetidas | Prueba 19: 48 aprobadas; prueba 21: 25 aprobadas |
| Contratos Python | 20 pruebas aprobadas, con diez subtests informados por el runner |
| Lector TAP | Tres pruebas aprobadas |
| Retención antes de purgar | Validación adicional de 27 JSON de la fixture |
| Revisión previa a publicar | `pnpm verify`, comprobación del diff y exclusión de credenciales/caches |

Las 42 omisiones corresponden a 35 negativos de `pg_jsonschema` y siete comprobaciones de extensión/índices/JSON que el entorno simulado no demostraba. Validar un JSON exportado no demuestra que una extensión real rechace una escritura inválida dentro de PostgreSQL.

Estas son evidencias del cierre del 9 de septiembre, no resultados de una nueva ejecución SQL realizada para redactar este documento. La referencia detallada es [verificacion-base.md](verificacion-base.md).

## 12. Limpieza y documentación para agentes

La limpieza siguió un criterio de contenido: retirar propuestas o instrucciones sustituidas después de trasladar la información útil, conservar fuentes primarias y mantener el historial en Git.

| Material anterior | Tratamiento | Destino de la información útil |
|---|---|---|
| `RoadmapReto1.md` | Retirado | Requisitos, arquitectura y secuencia de desarrollo |
| `INSTALACION-MODELO-DATOS.md` | Sustituido | `docs/instalacion.md` |
| `contrato-motor-antifraude.md` y propuesta de integración PixelGuard | Consolidados | Arquitectura, sistema antifraude y README de módulos |
| Artefactos SDD antiguos | Retirados del árbol activo | Modelo canónico, requisitos y bitácora |
| Traspaso de sesión y plan temporal de cierre | Absorbidos | `docs/HANDOVER.md` |
| Cuatro propuestas NeuroCNT | Consolidadas y retiradas | `docs/arquitectura/neurocnt.md` |
| `score_card.v2.json` | Sustituido durante la reorganización | `score_card.v3.json` |
| Temporales de pruebas | Eliminados cuando dejaron de ser necesarios | Resultados relevantes registrados en documentos de verificación |
| Guías de marca y lineamientos originales | Conservados | Siguen siendo fuentes primarias del proyecto |
| Credenciales, pesos, entornos y configuración personal de asistentes | Excluidos de Git | Permanecen bajo gestión local o externa |

Algunos documentos de trabajo, incluidos los cuatro de NeuroCNT, nunca llegaron a versionarse antes de su consolidación. No se promete recuperarlos desde el commit previo; esta retrospectiva y la especificación final conservan su contenido útil y las decisiones tomadas.

`docs/desarrollo.md` fija fuentes de verdad, dependencias permitidas, propiedad de archivos en tareas concurrentes y criterios de cierre. Cada tarea de agente debe especificar contrato de entrada, salida, archivos y prueba de aceptación. Los estándares compartidos viven en el repositorio; las configuraciones personales de herramientas no son un requisito para entenderlo.

Esta retrospectiva añade contexto histórico por solicitud expresa. No restaura planes alternativos como instrucciones vigentes ni reemplaza las especificaciones del producto.

## 13. Decisiones que deliberadamente quedaron pendientes

No se habilitaron fuentes normativas de ejemplo como si fueran verificadas, ni se declaró que los catálogos, licencias o plazos pendientes tuvieran respaldo confirmado. No se eligió un modelo LLM de producción únicamente para llenar una fila. Esas decisiones requieren artefactos y fuentes reales.

No se fabricaron tipos TypeScript de base a partir de stubs. Deben generarse y comprobarse contra Supabase real. Tampoco se afirmó haber validado DNS, redirecciones, Storage, PostgREST, PostGIS, vectores o inferencia con el arnés.

Los tests verificaron toma única, rotación de token, reintentos finitos y rechazo de escritura sin posesión. Queda comprobar dos consumidores simultáneos y recuperación de lease vencido con procesos reales. La vista histórica `v_metricas_guardrails` sigue midiendo la fuente `vlm`; las métricas NeuroCNT necesitan su implementación específica.

El motivo común fue evitar que una base preparada para desarrollar se presentara como un sistema productivo ya validado. Los pendientes están definidos para que la siguiente tarea sea ejecutable y verificable.

## 14. Publicación y estado al cerrar

El cierre principal se publicó como [`0b584c5`](https://github.com/EZK3R3/QTPillo/commit/0b584c5f8907c8c788e41b0d3935990bd200e783): 134 archivos cambiados, 16.347 líneas añadidas y 10.357 eliminadas según Git. Este volumen incluye sustituciones, movimientos y reformulación de documentación; no equivale a esa cantidad de lógica nueva de aplicación.

El commit [`dca2bd6`](https://github.com/EZK3R3/QTPillo/commit/dca2bd6f9d0a74650e6c7a3caf95bc9431327837) documentó el push y los comandos para retomar. La rama publicada fue `origin/chore/cierre-base-canonica`, sin merge a `main` ni despliegue de Supabase. Se comprobó igualdad entre el hash local y remoto, ausencia de divergencia y árbol de trabajo limpio al terminar aquella publicación.

El workflow de GitHub Actions quedó versionado. La consulta de ejecuciones mediante la identidad CLI disponible devolvió HTTP 404, por lo que no se declaró CI remoto aprobado.

## 15. Cómo inspeccionar el antes y el después

Estos comandos leen el historial sin restaurar archivos antiguos sobre el workspace:

```bash
git show 7b7d313:README.md
git show 7b7d313:services/worker/README.md
git diff --stat 7b7d313 0b584c5
git diff --find-renames 7b7d313 0b584c5 -- supabase/
git diff 7b7d313 0b584c5 -- packages/contracts/
git show dca2bd6 -- docs/HANDOVER.md
```

Para implementar desde la base resultante, leer primero [desarrollo.md](desarrollo.md), después el README del módulo y los contratos/migraciones que consumirá. La secuencia comienza por PixelGuard con fixtures, continúa con la orquestación del worker y desarrolla NeuroCNT conforme a sus fases y criterios de aceptación.

## 16. Inventario exacto de archivos del commit principal

La lista siguiente se obtiene de `git diff --name-status --find-renames 7b7d313 0b584c5`. `A` significa añadido, `M` modificado, `D` eliminado y `R` renombrado con el porcentaje de similitud calculado por Git. Complementa las explicaciones anteriores y permite localizar cada cambio sin inferirlo del tamaño del diff.

```text
M	.env.example
A	.github/workflows/base.yml
M	.gitignore
M	README.md
D	RoadmapReto1.md
M	apps/web/README.md
M	datasets/README.md
M	docs/HANDOVER.md
D	docs/INSTALACION-MODELO-DATOS.md
A	docs/arquitectura/arquitectura.md
D	docs/arquitectura/contrato-motor-antifraude.md
M	docs/arquitectura/modelo-datos.md
A	docs/arquitectura/neurocnt.md
M	docs/arquitectura/sistema-antifraude.md
A	docs/desarrollo.md
A	docs/instalacion.md
A	docs/requisitos.md
D	docs/sdd/reto1-modelo-datos/explore.md
D	docs/sdd/reto1-modelo-datos/spec.md
D	docs/sdd/reto1-modelo-datos/tasks.md
A	docs/verificacion-base.md
M	infra/README.md
A	infra/pg-harness/README.md
A	infra/pg-harness/adapt.sed
A	infra/pg-harness/prepare_test.py
A	infra/pg-harness/run.sh
A	infra/pg-harness/stubs.sql
A	infra/pg-harness/tap_check.py
A	infra/pg-harness/test_tap.py
M	package.json
A	packages/clasificador/README.md
A	packages/clasificador/pyproject.toml
A	packages/clasificador/src/qtpillo_clasificador/__init__.py
M	packages/contracts/README.md
A	packages/contracts/check_contracts.py
A	packages/contracts/neurocnt_contracts.py
A	packages/contracts/schemas/agregacion_multiimagen.v1.json
A	packages/contracts/schemas/neurocnt_caso_clasificacion.v1.json
A	packages/contracts/schemas/neurocnt_completado.v1.json
A	packages/contracts/schemas/neurocnt_error.v1.json
A	packages/contracts/schemas/neurocnt_hechos_visuales.v1.json
A	packages/contracts/schemas/neurocnt_resultado_consulta_normativa.v1.json
A	packages/contracts/schemas/neurocnt_resultado_normativo.v1.json
A	packages/contracts/schemas/neurocnt_solicitud_consulta_normativa.v1.json
A	packages/contracts/schemas/neurocnt_solicitud_evaluacion_normativa.v1.json
A	packages/contracts/schemas/neurocnt_solicitud_visual.v1.json
A	packages/contracts/schemas/neurocnt_trabajo.v1.json
A	packages/contracts/schemas/resultado_antifraude.v1.json
D	packages/contracts/schemas/score_card.v2.json
A	packages/contracts/schemas/score_card.v3.json
M	packages/contracts/schemas/senal_detalle.v1.json
A	packages/contracts/test_contracts.py
A	packages/contracts/test_neurocnt_contracts.py
A	packages/dominio/README.md
A	packages/dominio/pyproject.toml
A	packages/dominio/src/qtpillo_dominio/__init__.py
A	packages/pixelguard/README.md
A	packages/pixelguard/pyproject.toml
A	packages/pixelguard/src/qtpillo_pixelguard/__init__.py
A	pnpm-lock.yaml
M	pyproject.toml
A	scripts/verificar_base.py
A	scripts/verify.py
M	services/api/README.md
A	services/api/pyproject.toml
M	services/mcp/README.md
A	services/mcp/pyproject.toml
M	services/worker/README.md
A	services/worker/pyproject.toml
M	supabase/config.toml
D	supabase/migrations/20260904000100_extensiones.sql
D	supabase/migrations/20260904000650_captura_declarada.sql
D	supabase/migrations/20260904000700_analisis.sql
D	supabase/migrations/20260904000750_antifraude_calibracion.sql
D	supabase/migrations/20260904000760_antifraude_plagio_origen.sql
D	supabase/migrations/20260904000960_metricas_origen_dato.sql
D	supabase/migrations/20260904001100_grants.sql
D	supabase/migrations/20260904001300_colas.sql
A	supabase/migrations/20260908000100_01_extensiones.sql
R058	supabase/migrations/20260904000150_enums.sql	supabase/migrations/20260908000200_02_enums.sql
R065	supabase/migrations/20260904000200_roles_y_helpers.sql	supabase/migrations/20260908000300_03_roles_helpers.sql
R089	supabase/migrations/20260904000400_catalogos.sql	supabase/migrations/20260908000400_04_catalogos.sql
R075	supabase/migrations/20260904000500_identidad.sql	supabase/migrations/20260908000500_05_identidad.sql
R074	supabase/migrations/20260904000600_reportes_evidencias.sql	supabase/migrations/20260908000600_06_reportes_evidencias.sql
A	supabase/migrations/20260908000700_07_antifraude_catalogo.sql
A	supabase/migrations/20260908000800_08_analisis.sql
A	supabase/migrations/20260908000900_09_antifraude_resultados.sql
R078	supabase/migrations/20260904000800_custodia_auditoria.sql	supabase/migrations/20260908001000_10_custodia_auditoria.sql
R089	supabase/migrations/20260904000900_decisiones.sql	supabase/migrations/20260908001100_11_decisiones.sql
R066	supabase/migrations/20260904000950_operacion.sql	supabase/migrations/20260908001200_12_operacion.sql
R064	supabase/migrations/20260904001000_rls.sql	supabase/migrations/20260908001300_13_rls.sql
A	supabase/migrations/20260908001400_14_grants.sql
R089	supabase/migrations/20260904001200_storage.sql	supabase/migrations/20260908001500_15_storage.sql
A	supabase/migrations/20260908001600_16_cola_analisis.sql
R081	supabase/migrations/20260904001400_jobs.sql	supabase/migrations/20260908001700_17_jobs.sql
R075	supabase/migrations/20260904001500_funciones_publicas.sql	supabase/migrations/20260908001800_18_funciones_publicas.sql
R090	supabase/migrations/20260904002000_datos_parametros_2026.sql	supabase/migrations/20260908001900_19_datos_parametros_2026.sql
R094	supabase/migrations/20260904002100_datos_infracciones.sql	supabase/migrations/20260908002000_20_datos_infracciones.sql
R097	supabase/migrations/20260904002200_datos_ciudades_pico_placa.sql	supabase/migrations/20260908002100_21_datos_ciudades_pico_placa.sql
R083	supabase/migrations/20260904002250_datos_senales_catalogo.sql	supabase/migrations/20260908002200_22_datos_senales_catalogo.sql
R090	supabase/migrations/20260904002300_datos_modelos_configuraciones.sql	supabase/migrations/20260908002300_23_datos_modelos_configuraciones.sql
A	supabase/migrations/20260908002400_24_datos_perfil_ejecucion.sql
A	supabase/migrations/20260909000100_25_integridad_permisos.sql
A	supabase/migrations/20260909000200_26_contratos.sql
A	supabase/migrations/20260909000300_27_neurocnt_tipos.sql
A	supabase/migrations/20260909000400_28_neurocnt.sql
A	supabase/migrations/20260909000500_29_neurocnt_contratos.sql
A	supabase/migrations/20260909000600_30_neurocnt_retencion.sql
M	supabase/seed.sql
M	supabase/tests/01_estructura.sql
M	supabase/tests/02_catalogos.sql
M	supabase/tests/03_reportes_write_first.sql
M	supabase/tests/04_evidencias_write_once.sql
M	supabase/tests/05_maquina_estados.sql
M	supabase/tests/06_custodia_cadena.sql
M	supabase/tests/07_rls_roles.sql
M	supabase/tests/08_decisiones.sql
M	supabase/tests/09_storage_politicas.sql
A	supabase/tests/10_cola_jobs.sql
D	supabase/tests/10_colas_jobs.sql
M	supabase/tests/11_verificar_expediente.sql
M	supabase/tests/12_seeds_normativos.sql
M	supabase/tests/13_metricas_vistas.sql
D	supabase/tests/14_antifraude_calibracion.sql
A	supabase/tests/14_antifraude_catalogo_perfiles.sql
A	supabase/tests/15_antifraude_scores.sql
D	supabase/tests/15_plagio_origen_dato.sql
A	supabase/tests/16_origen_dato_cobertura.sql
A	supabase/tests/17_integridad_permisos.sql
A	supabase/tests/18_contratos_canonicos.sql
A	supabase/tests/19_neurocnt.sql
A	supabase/tests/20_neurocnt_contratos.sql
A	supabase/tests/21_neurocnt_retencion.sql
A	uv.lock
```
