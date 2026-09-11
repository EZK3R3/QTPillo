# Revisión de development e integración de la base canónica

Fecha: 10 de septiembre de 2026. Objetivo: integrar `chore/cierre-base-canonica` en `development`, conservando el trabajo de ambas personas y dejando una referencia coherente para desarrollar con IA.

## Dictamen

El aporte del compañero es un diagnóstico parcial y ajustes de higiene de Git, sin implementación de NeuralMask ni modificaciones de SQL, contratos o servicios. Aporta una lista de aspectos que verificar en Supabase y explicita que no tuvo acceso remoto. Conviene conservarlo como antecedente, pero su baseline anterior y sus errores de evidencia impiden usarlo como gate vigente o manifiesto de integridad.

La integración conserva la arquitectura canónica y los siete artefactos originales como históricos. El único conflicto textual entre ramas es `.gitignore`; las inconsistencias relevantes son documentales. No hay justificación en este diff para restaurar pgmq, crear otro esquema, duplicar persistencia ni introducir un servicio de anonimización independiente.

## Alcance e historia contrastada

Se leyó primero la [retrospectiva](RETROSPECTIVA-DESARROLLO-2026-09-10.md), después las fuentes vigentes y el diff completo del aporte del compañero. `git fetch origin` confirmó estas referencias durante la revisión:

| Referencia | Contenido |
|---|---|
| `7b7d313` | Ancestro común; modelo anterior v3d |
| `0b584c5`, `dca2bd6` | Base canónica, NeuroCNT y registro de publicación |
| `24d86f1` | Commit de la retrospectiva en `chore/cierre-base-canonica` durante esta integración |
| `d118036` (Juan Saez) | Siete artefactos de diagnóstico y atributo de merge Graphify |
| `561e3f4` (Juan Saez) | Exclusiones de herramientas y temporales en `.gitignore` |
| `b5569f6` | Merge del aporte anterior en `origin/development` |

El diff `7b7d313..b5569f6` tiene nueve archivos y 118 líneas añadidas. No cambia `supabase/`, `packages/`, `services/`, dependencias ni CI. La revisión cubre íntegramente ese aporte y su compatibilidad con la base; no constituye una nueva auditoría completa de las 30 migraciones ni una inspección remota.

## Hallazgos comprobados

La prioridad indica el riesgo de usar el artefacto para orientar desarrollo; no representa vulnerabilidades demostradas de un entorno desplegado. Las rutas de la tabla son relativas al [archivo histórico](historico/diagnostico-supabase-v3d/README.md).

| Prioridad | Evidencia | Consecuencia y resolución |
|---|---|---|
| Alta | `00-baseline.json:1`, `50-informe-diagnostico.md:21–25`: 25 migraciones, 32 tablas, 26 enums, 16 schemas y documentos v3d | Un agente podría implementar contra un modelo retirado. Archivar explícitamente; la base vigente tiene 30 migraciones, 49 tablas, 36 enums y 28 schemas. Las cifras actuales proceden de la base y su verificación registrada, no de lectura remota. |
| Alta | `30-operativa-seeds.jsonl:1`, matriz: tres colas pgmq; baseline incluye la extensión y job `sellos_pendientes` | Incompatible con `public.analisis` y los RPC de cola actuales. La migración 01 instala siete extensiones sin pgmq; la 17 programa cuatro jobs, incluyendo `analisis_recuperar_colgados` cada cinco minutos. Los sellos se consultan por estado. No aplicar la recomendación antigua de paridad de colas. |
| Alta | `00-baseline.json:1`: dos hashes distintos de los blobs del ancestro común | El supuesto manifiesto congelado no es íntegro. Comparados los 25 mediante SHA-256 de bytes devueltos por `git show`; 23 coinciden y dos no. Conservar original con advertencia y registrar los valores correctos abajo. No se infiere intención ni una causa no demostrada. |
| Media | `30-operativa-seeds.jsonl:5–7`: `observado_count: 0` junto a `REMOTE_UNAVAILABLE` | Cero afirma una medición que no ocurrió. En el nuevo formato debe ser `null` con estado `no verificable`; no inferir ausencia ni crear seeds para corregirla. |
| Media | `50-informe-diagnostico.md:33`: 25 comprobaciones; JSONL: 9 + 6 + 7 = 22 | Las tres transversales anunciadas no tienen registros/IDs propios que permitan reconciliar ese total. La matriz tiene diez filas agregadas, no tres comprobantes adicionales identificados. Derivar totales de registros únicos en futuras ejecuciones. |
| Baja | `50-informe-diagnostico.md:9,46`: seis artefactos; Git contiene siete | Corregir inventario en la nueva revisión; ambos formatos de la matriz cuentan como archivos separados. |
| Media | Informe §1 declara scripts con timeout/reintento, pero el aporte no contiene scripts ni transcripciones ejecutables | No se puede reproducir ni demostrar esa política desde el commit. Sí se puede comprobar que todos los registros se declaran `no verificable`; no presentar un intento no ejecutable como consulta remota realizada. |
| Media | Informe §7 y matriz: acceso remoto como prerrequisito de planificar persistencia NeuralMask | La integración real requiere pruebas de plataforma, pero diseñar contratos y probar cálculo puro con fixtures puede avanzar sin remoto. Usar el modelo canónico y separar gates; no bloquear todo el desarrollo por falta de `project_ref`. |
| Baja | `.gitignore` ignora `.temp/`, aunque siete archivos de esa ruta están versionados | Ignorar no retira archivos del índice. Trasladados íntegramente a documentación histórica y mantenida la exclusión de temporales futuros. |
| Baja | `.gitattributes`: `graphify-out/graph.json merge=graphify`; no archivo versionado ni configuración compartida del driver | Añade una dependencia de configuración personal sin utilidad para el árbol versionado. Retirado el atributo y conservado `graphify-out/` ignorado. No se afirma un fallo de merge causado por ese driver. |

También se detectó una contradicción en la base canónica: la fila del worker en arquitectura §3 decía «perfil vigente», mientras el flujo y el README ya exigían el perfil fijado. Se corrigió esa celda a `perfil_ejecucion_id`; no cambió el comportamiento SQL.

### Contraste exacto de hashes

Fuente: bytes de `git show 7b7d313:supabase/migrations/<archivo>`, sin normalización de líneas por PowerShell ni por el checkout.

| Archivo histórico | SHA-256 declarado | SHA-256 comprobado |
|---|---|---|
| `20260904000650_captura_declarada.sql` | `01de7cc364457f0a0248e006790f37190e0026f8f61eb35ec7f454c64694648` | `01de7cc364457f0a0248e006790f37190e0026f8f61eb35ec7f454c64694648f` |
| `20260904002000_datos_parametros_2026.sql` | `3e317c41d4d0d0e87e67016e0c7a78c21cd232d644a387603cd4ac0d725` | `3e317c41d4d0d0f8744e87e67016e0c7a78c21cd232d644a387603cd4ac0d725` |

## Aporte al producto y encaje de NeuralMask

El valor de QTPillo combina evidencia ciudadana trazable, señales antifraude explicables, minimización de datos, candidatas normativas sustentadas y decisión humana. El diagnóstico ayuda a recordar las condiciones de persistencia y acceso que necesita la redacción; no demuestra capacidad de inferencia, anonimización, rendimiento ni calidad de detección.

NeuralMask puede ser el nombre de la capacidad de redacción de rostros/placas, pero la aportación revisada no define entradas, salidas, modelos, licencias, evaluación ni código. Antes de elegir un paquete nuevo, delimitar esa capacidad dentro de la arquitectura existente: transformación de imagen con proveedores inyectados; el worker coordina Storage, derivadas, etapas y custodia; NeuroCNT recibe imágenes redactadas. No asociar detección de fraude, redacción y decisión normativa en una única función opaca.

Para iniciar esa tarea, especificar imagen de entrada, metadatos mínimos, artefacto redactado, regiones procesadas, versión/configuración usada y estados de éxito, omisión y error. Acordar fixtures sintéticas con múltiples rostros/placas, imagen sin regiones, orientación y fallo del detector; demostrar que la ruta de fallo no entrega el original a NeuroCNT. Los adaptadores deben preservar pertenencia al expediente, original inmutable y reintentos coherentes; si el contrato persistente no basta, proponer una migración correctiva con regresiones. Estas son condiciones propuestas para la siguiente implementación, no funcionalidades ya entregadas.

## Trabajo siguiente priorizado

| Orden | Entrega | Criterio de aceptación |
|---|---|---|
| 1 | PixelGuard puro y contrato acotado de redacción | Fixtures de normalización, vetos, omisiones, multiimagen y redacción; salidas validadas con contratos. No requiere remoto. |
| 2 | Reejecutar gate de plataforma sobre la base canónica | Supabase real local: reset, pgTAP y tipos generados de `public` y `antifraude`; informar extensiones/Storage efectivamente probados. Historial remoto se verifica aparte cuando exista destino autorizado. |
| 3 | Worker y adaptadores | Perfil fijado, roles mínimos, pertenencia, derivadas, dos consumidores, latido, recuperación y fases atómicas; fallos de red y Storage con reintento verificable. |
| 4 | NeuroCNT según su especificación vigente | Solo derivadas redactadas, fuentes verificadas, soportes exactos, abstención, protección frente a inyección y validación humana posterior. |

El diagnóstico remoto posterior debe leer el destino autorizado y comparar con el commit exacto a desplegar. Si ese destino hubiera aplicado migraciones v3d, hace falta reconciliar historial y datos antes de desplegar la cadena sustituida: este merge no es una migración de una base remota antigua. La ausencia de acceso remoto no es una vulnerabilidad ni prueba de que falten tablas.

## Convenciones para el trabajo con IA

- `development` es la rama de integración y base del desarrollo acordada por el responsable. Actualizar referencias antes de abrir cada tarea y registrar SHA base y SHA revisado; el nombre de una rama puede moverse.
- Cada tarea identifica archivos propios, contrato consumido, salida y prueba de aceptación. Las reglas compartidas viven en `docs/desarrollo.md`; los asistentes personales y sus grafos quedan ignorados.
- Distinguir requisito, propuesta, implementación y evidencia ejecutada. Todo diagnóstico registra entorno, commit, comando, salida, IDs únicos y límites; desconocido no equivale a cero.
- Revisión humana de cambios de contrato y de integración; preservar ambos historiales mediante merge. No restaurar planes antiguos solo porque aparezcan en contexto de un agente.
- No incorporar datos reales o credenciales al repo. Versionar fixtures sintéticas y decisiones comprobables; la memoria del asistente complementa la documentación.

## Integración y verificación

Se conserva la retrospectiva en su propio commit. El merge reúne la historia de `b5569f6` y `24d86f1`; `.gitignore` combina las exclusiones de ambas ramas sin duplicar `.opencode/`. Los siete artefactos históricos se trasladan con bytes intactos; la nueva advertencia explica sus limitaciones. Se retira el atributo Graphify sin una configuración compartida que lo sustente.

La verificación de esta entrega ejecuta `pnpm verify`: documentación/TOML/fronteras, 28 schemas y 28 CHECK, 20 pruebas de contratos con diez subtests y tres pruebas del lector TAP. La comprobación de integración contrasta los siete archivos movidos con los blobs de `b5569f6` y comprueba igualdad de `supabase/`, `packages/`, `services/` y CI con la rama canónica. `git diff --check` y ausencia de entradas sin fusionar cierran la resolución textual.

No se ejecuta un nuevo gate SQL porque la integración no modifica SQL ni sus consumidores. Los resultados pgTAP del 9 de septiembre siguen siendo evidencia histórica en [verificacion-base.md](verificacion-base.md). No se declara Supabase remoto ni CI remoto aprobado, ni se aplica ningún despliegue. Los hashes finales y estado de publicación se informan al cerrar la operación Git.
