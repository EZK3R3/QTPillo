# Modelo de datos — QTPillo (Reto 1 Quipux · Foto-detección ciudadana con IA)

**Versión 3d** · 2026-09-04 · change `reto1-modelo-datos` · fase `sdd-design` · **estado: 25 migraciones escritas y verificadas (aplican en orden, 0 errores, idempotentes en 3 pasadas)**

> La **v3c** añade §15.15 (`probabilidad_plagio`, `origen_dato`, `confianza`) y la **v3d** §15.16 (`origen_captura`, `fingerprint_dispositivo`, `reporte_externo_id`, `probabilidad_fraude`), ambas a partir de la auditoría campo por campo de los campos que el sistema de detección (módulo PixelGuard, CA-001) declaró usar. §15.16 cierra un hueco que importaba: la señal `captura_en_vivo` estaba en el catálogo y **ninguna columna guardaba el dato del que se deriva**.

> **Lee §15 antes que nada si vienes de la v2.** La v3 **añade** al modelo el sistema anti-fraude calibrado decidido en la investigación de 2026-09-02 (`docs/arquitectura/sistema-antifraude.md`): 3 tablas nuevas, 2 valores de enum, 9 columnas, 1 clave de configuración, 2 vistas y 5 esquemas JSON. **No elimina ni renombra nada de la v2**: todo lo de §1 a §14 sigue vigente tal cual, y §15 es la única sección que lo modifica. Cuando §15 y una ficha de §3 discrepen, **manda §15**.

| campo | valor |
|---|---|
| plataforma | Supabase — PostgreSQL 17 + Auth + RLS + Storage + pgvector + pgmq + pg_cron + pg_net + Vault · free tier 500 MB de BD y 1 GB de Storage |
| fuentes | `LineamientosTecnicos.pdf` (L01-L23, criterios p. 2, rúbrica p. 4) · `RoadmapReto1.md` (§4.1, §4.3-4.5, §9) · `docs/sdd/reto1-modelo-datos/explore.md` (T1-T11, S1-S9) · engram `sdd/reto1-modelo-datos/proposal` (C01-C17, D1-D6) |
| master de la fase | engram `sdd/reto1-modelo-datos/design`. Este archivo es el detalle; el artefacto de engram es el resumen normativo. |
| qué cambió respecto de la v1 | Solo **formato y organización**: todas las tablas pasan a formato tabular uniforme, se añaden las columnas «descripción» y «justificación» con nivel MUST/SHOULD/MAY campo por campo, se incorpora un índice de tablas, una guía de recortes (§14) y el consolidado de inconsistencias (§13). **Ningún cambio de diseño.** |
| qué cambió respecto de la v3 | **Ampliación anti-fraude**, detallada y normativa en **§15**. Se añaden `senales_catalogo`, `calibraciones` y `calibracion_senales` (32 tablas); los valores de enum `familia_senal.captura` y `tipo_evidencia.mapa_forense`; las columnas `senales_antifraude.{peso_nominal, umbral_aplicado, penalizacion, evidencia_salida_id}`, `scores.{score_bruto, vetos_aplicados, senales_omitidas, configuracion_senales_id}` y `analisis_etapas.motivo_omision`; la clave de configuración `umbrales_senales` y la reestructuración de `pesos_senales` a dos niveles; las vistas `v_metricas_guardrails` y `v_calibracion_vigente`; y 5 esquemas JSON. Fuente de las decisiones: `docs/arquitectura/sistema-antifraude.md`. |
| qué cambió respecto de la v2 | **Sí hay cambios de diseño**: se aplican al cuerpo del documento las **49** inconsistencias de §13 —46 de la v1, aprobadas por el usuario, más INC-47 a INC-49 de la pasada de alineación entre las dos mitades del reensamblado—. En §1-§5 eso significa, entre otras: el cliente genera el uuid del reporte y `crear_reporte()` lo recibe como primer parámetro (D11 / INC-02); el score deja de mostrarse al ciudadano (D12 / INC-06); el prefijo del número de expediente pasa a ser **`QTP-`** (D13, sustituye al de la v2); `verificar_expediente()` pasa a VOLATILE (INC-01); se renombran `infracciones.cuantia_smldv` y `parametros_anuales.valor_smldv` (INC-07); y se añaden las columnas y restricciones que faltaban (INC-03, 04, 08-12, 19, 23, 27-31, 39, 40). Cada corrección lleva su marca `INC-##` en la celda correspondiente. |

**Convenciones de nomenclatura**: identificadores en español `snake_case` sin tildes; PK `id uuid default gen_random_uuid()` salvo en catálogos con clave natural; `creado_en timestamptz not null default now()`; `actualizado_en` solo en tablas mutables, mantenida por el trigger `set_actualizado_en`.

---

## Propósito de este documento

Este documento describe **qué se va a construir** en la base de datos de QTPillo: 29 tablas, 7 vistas, 24 enums, 25 funciones y triggers, 4 jobs programados, 3 buckets de Storage, 3 colas y la matriz de seguridad que las gobierna. Está escrito para tres lectores: el **usuario que aprueba el alcance** en el checkpoint, el **subagente que escribirá las migraciones** en el apply, y quien más adelante tenga que **auditar por qué el modelo tiene esta forma** y no otra.

Permite tomar tres decisiones concretas:

1. **Aprobar o recortar el alcance.** Cada campo trae su nivel MUST/SHOULD/MAY y la frase «si se elimina…»; §14 agrupa los 120 campos recortables en 13 bloques con su coste real.
2. **Resolver lo que está mal antes de escribir SQL.** §13 reúne las **49** inconsistencias registradas —46 detectadas en la versión 1 y 3 de alineación entre las dos mitades del documento reensamblado (INC-47 a INC-49)—, **siete** de ellas bloqueantes. Todas están **resueltas en el cuerpo de esta versión** —o aceptadas como decisión consciente en §12.2— de modo que no queda ninguna decisión abierta entre este documento y la migración.
3. **Escribir las migraciones sin volver a decidir nada.** §9 fija el orden, el nombre exacto y el contenido de cada archivo; §10, el test pgTAP que lo valida.

**Lo que este documento NO contiene**: el SQL. No hay una sola sentencia `create table` completa. Los tipos, las restricciones y las políticas están descritos en prosa y en tablas precisamente para que la discusión sea sobre el modelo y no sobre la sintaxis. **Las migraciones se escriben en el apply**, siguiendo el plan de §9.

---

## Cómo leer este documento

El grueso del documento es §3, y §3 es una repetición de la misma ficha 36 veces (29 tablas y 7 vistas). Quien entienda la ficha entiende el documento entero. Cada ficha de tabla tiene siempre estas siete partes, en este orden:

| parte de la ficha | qué responde | cómo usarla |
|---|---|---|
| **Propósito** | Qué es **una fila** de esta tabla, cuándo nace y cuántas se esperan. | Es la primera pregunta que hay que poder responder de cualquier tabla. Si el propósito no distingue esta tabla de su vecina, sobra una de las dos. |
| **Cubre** + **nivel** | Qué lineamientos `L##` del reto y qué escenarios `C##-E#` de la spec dependen de ella, y si es MUST, SHOULD o MAY. | Es el filtro de recorte a nivel de **tabla**. Solo dos de las 29 tablas no son MUST. |
| **Escribe / Lee / Ciclo de vida** | Quién la escribe, quién la lee y qué le pasa con el tiempo (append-only, purgable, permanente). | Responde «¿quién rompe qué si cambio esto?». El ciclo de vida es además lo que conecta cada tabla con la retención de L06. |
| **Tabla de campos** | Una fila por columna, con `campo`, `tipo`, `nulo / default`, `restricción · índice`, **descripción** y **justificación**. | Es el corazón de la v2. La **descripción** dice qué valor concreto guarda el campo, con unidad y ejemplo real. La **justificación** dice por qué existe y qué se pierde exactamente al quitarlo. |
| **Índices** | Qué consultas se espera que sean rápidas. | Un índice sin consulta que lo use es un candidato a recorte silencioso. |
| **Triggers** | Qué hace la base por su cuenta al insertar o actualizar. | Es donde vive la mayor parte de las garantías del reto: hora del servidor, encadenado de custodia, máquina de estados. |
| **RLS** | Una fila por operación (S/I/U/D) y una columna por rol, con la condición cuando aplica. | Deny-by-default: **una celda vacía o `—` significa denegado**, no «pendiente de definir». |

Las fichas de **vista** son más cortas: propósito, seguridad (`security_invoker`), tabla de columnas de salida con su origen (`tabla.columna` o expresión) y acceso.

**Las dos columnas que sirven para decidir** son «nivel» y «justificación». El nivel filtra: MUST no se discute, SHOULD se discute con coste, MAY se recorta si hace falta. La justificación cuantifica: cada celda termina con qué se pierde si el campo desaparece. **§14 recoge esas dos columnas en una guía de recortes** con los 120 campos SHOULD/MAY agrupados y un orden de poda sugerido; si la pregunta es «¿qué puedo quitar?», el atajo es ir directamente a §14.3.

---

## Leyenda

### Roles

| símbolo | rol | quién es |
|---|---|---|
| **C** | ciudadano autenticado | Persona con cuenta real en Supabase Auth. JWT `authenticated`. Es el autor de los reportes. |
| **Ca** | ciudadano anónimo | Sesión anónima de Supabase Auth (`is_anonymous = true`). También es `authenticated`, pero **sin cuenta**: L17 le permite reportar sin registrarse, y a cambio no ve configuración ni auditoría. Cuando la ficha dice `¬anon`, esa política lo excluye explícitamente. |
| **V** | validador | Persona del backoffice que revisa reportes y toma decisiones. |
| **A** | administrador | Persona con gestión de catálogos, configuración, roles y clientes de integración. Hereda todo lo de V. |
| **W** | worker | Rol de base de datos `qtpillo_worker` (LOGIN, **sin `BYPASSRLS`**), usado por el servicio de inferencia. Tiene políticas explícitas, no privilegios especiales. |
| **anon** | público sin sesión | Cualquiera que llegue a `/verify/{expediente}` o lea el aviso legal antes de iniciar sesión. |
| **sis** | sistema | Triggers `SECURITY DEFINER` (owner `postgres`) y jobs de `pg_cron`. No es un rol de conexión: es la base actuando por su cuenta. |
| **SR** | `service_role` | Salta la RLS por diseño. **No aparece en la matriz**; sus usos están enumerados y cerrados en §6.5 y prohibidos explícitamente en §11.9. |

### Operaciones

| símbolo | significado |
|---|---|
| **S** | `select` · **I** `insert` · **U** `update` · **D** `delete` |
| **✔** | permitido |
| **—** | denegado: **no existe política**, y sin política la RLS deniega. La ausencia es la regla, no un olvido. |
| `condición` | Cuando la celda lleva texto, esa es la condición exacta de la política. `propio` = `autor_id = auth.uid()`. `p` = restringido a las filas propias. `c` = restringido a ciertas columnas (la ficha de §3 dice cuáles). |

### Niveles

Según RFC 2119, tomados de los escenarios de la spec y de los lineamientos del PDF del reto.

| nivel | significado |
|---|---|
| **MUST** | Un lineamiento `L##` o un escenario `C##-E#` lo exige nominalmente. Quitarlo hace fallar un test o incumple el reto. |
| **SHOULD** | Ningún escenario lo verifica, pero su ausencia degrada una garantía o obliga a recalcularlo caro. |
| **MAY** | Conveniencia. Se puede quitar y el sistema sigue cumpliendo el reto; se pierde ergonomía, diagnóstico o una señal barata. |

### Referencias

| prefijo | qué es | ejemplo |
|---|---|---|
| **L##** | Lineamiento técnico del PDF del reto (L01 a L23). | `L09` cadena de custodia inalterable. |
| **C##** / **C##-E#** | Capacidad de la propuesta y escenario concreto de la spec. | `C12-E3` verificación pública sin PII. |
| **D#** | Decisión de diseño registrada en §12.1. | `D7` a `D10` en el artefacto de engram. |
| **INC-##** | Inconsistencia de la versión 1, consolidada en §13. | `INC-01` `verificar_expediente()` STABLE que escribe. |
| **T#** / **S#** | Hallazgo de la fase de exploración (técnico / de plataforma). | `S9` catálogo de extensiones de PG17 en Supabase. |
| **R-##** | Bloque de recorte candidato de §14.3. | `R-01` telemetría de coste del VLM. |

---

## Tabla de contenido

- [1. Principios de diseño y extensiones](#1-principios-de-diseño-y-extensiones)
  - [1.1 Principios](#11-principios) · [1.2 Extensiones](#12-extensiones)
- [2. Diagrama ER](#2-diagrama-er)
  - [2.1 Cómo leer el diagrama](#21-cómo-leer-el-diagrama) · [2.2 Las relaciones en palabras](#22-las-relaciones-en-palabras)
- [3. Catálogo de tablas](#3-catálogo-de-tablas)
  - [3.1 Identidad y consentimiento (C01, C02 · L02 L04 L17)](#31-identidad-y-consentimiento-c01-c02--l02-l04-l17)
    - [3.1.1 `perfiles`](#311-perfiles)
    - [3.1.2 `avisos_legales`](#312-avisos_legales)
  - [3.2 Catálogos normativos (C03, C04, C05 · L03 L12 L14 L16)](#32-catálogos-normativos-c03-c04-c05--l03-l12-l14-l16)
    - [3.2.1 `infracciones`](#321-infracciones)
    - [3.2.2 `infraccion_literales`](#322-infraccion_literales)
    - [3.2.3 `parametros_anuales`](#323-parametros_anuales)
    - [3.2.4 `valores_comparendo`](#324-valores_comparendo)
    - [3.2.5 `ciudades`](#325-ciudades)
    - [3.2.6 `reglas_pico_placa`](#326-reglas_pico_placa)
    - [3.2.7 `dias_no_habiles`](#327-dias_no_habiles)
    - [3.2.8 `modelos_ia`](#328-modelos_ia)
    - [3.2.9 `configuraciones`](#329-configuraciones)
    - [3.2.10 `politicas_retencion`](#3210-politicas_retencion)
  - [3.3 Núcleo: reporte, evidencias, sellos (C06, C07 · L08 L10 L20 L04 L18)](#33-núcleo-reporte-evidencias-sellos-c06-c07--l08-l10-l20-l04-l18)
    - [3.3.1 `reportes`](#331-reportes)
    - [3.3.2 `evidencias`](#332-evidencias)
    - [3.3.3 `sellos_tiempo`](#333-sellos_tiempo)
  - [3.4 Análisis IA (C08, C09, C10 · L11-L16, L19, L23)](#34-análisis-ia-c08-c09-c10--l11-l16-l19-l23)
    - [3.4.1 `analisis`](#341-analisis)
    - [3.4.2 `analisis_etapas`](#342-analisis_etapas)
    - [3.4.3 `senales_antifraude`](#343-senales_antifraude)
    - [3.4.4 `scores`](#344-scores)
    - [3.4.5 `clasificaciones`](#345-clasificaciones)
    - [3.4.6 `vehiculos_reporte`](#346-vehiculos_reporte)
    - [3.4.7 `contexto_reporte`](#347-contexto_reporte)
    - [3.4.8 `evidencia_embeddings`](#348-evidencia_embeddings)
  - [3.5 Decisión humana (C11 · L03 L21 L22)](#35-decisión-humana-c11--l03-l21-l22)
    - [3.5.1 `decisiones`](#351-decisiones)
  - [3.6 Custodia y auditoría (C12 · L09 L21)](#36-custodia-y-auditoría-c12--l09-l21)
    - [3.6.1 `custodia_eventos`](#361-custodia_eventos)
    - [3.6.2 `auditoria_log`](#362-auditoria_log)
    - [3.6.3 `claves_firma`](#363-claves_firma)
    - [3.6.4 Vista `v_trazabilidad`](#364-vista-v_trazabilidad)
  - [3.7 Operación: dataset/métricas e integración (C15, C16)](#37-operación-datasetmétricas-e-integración-c15-c16--criterios-de-aceptación-30--integración)
    - [3.7.1 `dataset_muestras`](#371-dataset_muestras)
    - [3.7.2 `clientes_integracion`](#372-clientes_integracion)
    - [3.7.3 Vista `v_metricas_fraude`](#373-vista-v_metricas_fraude)
    - [3.7.4 Vista `v_metricas_clasificacion`](#374-vista-v_metricas_clasificacion)
    - [3.7.5 Vista `v_metricas_ocr`](#375-vista-v_metricas_ocr)
    - [3.7.6 Vista `v_latencias_etapas`](#376-vista-v_latencias_etapas)
    - [3.7.7 Vista `v_integridad_cadena`](#377-vista-v_integridad_cadena)
    - [3.7.8 Vista `v_mis_reportes`](#378-vista-v_mis_reportes)
- [4. Enums y máquinas de estado](#4-enums-y-máquinas-de-estado)
  - [4.1 Enums (los 24, creados en el lote 02)](#41-enums-todos-en-public-creados-en-el-lote-02)
  - [4.2 Máquina de estados de `reportes`](#42-máquina-de-estados-de-reportes)
  - [4.3 Máquina de estados de `analisis`](#43-máquina-de-estados-de-analisis)
- [5. Funciones y triggers](#5-funciones-y-triggers)
  - [5.0 Índice de funciones y triggers](#50-índice-de-funciones-y-triggers)
  - [5.A Algoritmo canónico del hash de la cadena de custodia (normativo · L09)](#5a-algoritmo-canónico-del-hash-de-la-cadena-de-custodia-normativo--l09)
  - [5.1 a 5.6 — Custodia](#51-custodia_hash_canonicop-jsonb-returns-text) · [5.7 a 5.10 — Ingesta y cola](#57-crear_reportep_reporte_id-uuid-p_ubicacion-jsonb-p_precision_gps_m-numeric-p_capturado_en-timestamptz-p_tap-jsonb-p_tipo_vehiculo-tipo_vehiculo-p_descripcion-text-p_aviso_legal_id-uuid-p_consentimiento_hash-text-p_cliente_version-text-p_evidencias-jsonb-returns-table-reporte_id-uuid-estado-estado_reporte-recibido_en-timestamptz) · [5.11 a 5.17 — Estados y triggers genéricos](#511-reportes_antes_insert-returns-trigger) · [5.18 a 5.22 — Helpers y funciones públicas](#518-app_rol-returns-rol_usuario) · [5.23 a 5.29 — Retención, Vault y jobs](#523-ejecutar_retencionp_simular-boolean-default-false-returns-jsonb)
- [6. Storage (L05 L07 L08 · S1 S2 S3 · T9-A)](#6-storage-l05-l07-l08--s1-s2-s3--t9-a)
  - [6.0 Declaración y captura en migraciones](#60-declaración-y-captura-en-migraciones)
  - [6.1 Bucket `evidencias-originales`](#61-bucket-evidencias-originales) · [6.2 Bucket `evidencias-derivadas`](#62-bucket-evidencias-derivadas) · [6.3 Bucket `dataset`](#63-bucket-dataset)
  - [6.4 Políticas sobre `storage.objects`](#64-políticas-sobre-storageobjects) · [6.5 Quién hace qué sobre Storage](#65-quién-hace-qué-sobre-storage)
- [7. Matriz RLS resumida (rol × tabla × operación)](#7-matriz-rls-resumida-rol--tabla--operación)
  - [7.1 Leyenda](#71-leyenda) · [7.2 Matriz por tabla](#72-matriz-por-tabla) · [7.3 Objetos no-tabla](#73-objetos-no-tabla-cubiertos-por-la-misma-matriz) · [7.4 Principios transversales](#74-principios-transversales)
- [8. Seeds normativos (lotes 10-13)](#8-seeds-normativos-migraciones-de-datos-idempotentes-lotes-10-13)
  - [8.0 Reglas del seeding](#80-reglas-del-seeding)
  - [8.1 Parámetros, aviso legal y retención](#81-20260904002000_datos_parametros_2026sql--parámetros-aviso-legal-y-retención)
  - [8.2 Infracciones, literales y valores 2026](#82-20260904002100_datos_infraccionessql--infracciones-literales-y-valores-2026)
  - [8.3 Ciudades, pico y placa y festivos](#83-20260904002200_datos_ciudades_pico_placasql--ciudades-pico-y-placa-y-festivos)
  - [8.4 Modelos y configuración](#84-20260904002300_datos_modelos_configuracionessql--modelos-y-configuración)
  - [8.5 Resumen de filas no verificadas](#85-resumen-de-filas-no-verificadas)
- [9. Plan de migraciones (orden, nombre exacto, contenido)](#9-plan-de-migraciones-orden-nombre-exacto-contenido)
  - [9.1 Convenciones](#91-convenciones) · [9.2 Tabla de lotes](#92-tabla-de-lotes) · [9.3 Orden y dependencias](#93-orden-y-dependencias) · [9.4 Flujo operativo](#94-flujo-operativo-t8-b)
- [10. Tests pgTAP planificados](#10-tests-pgtap-planificados-supabasetests-supabase-test-db)
  - [10.1 Convenciones](#101-convenciones) · [10.2 Archivos](#102-archivos) · [10.3 Meta de cobertura](#103-meta-de-cobertura)
- [11. Contratos hacia los siguientes changes](#11-contratos-hacia-los-siguientes-changes)
  - [11.1 PWA ciudadano](#111-pwa-ciudadano--appsweb-route-group-ciudadano) · [11.2 API FastAPI](#112-api-fastapi--servicesapi) · [11.3 Worker ONNX](#113-worker-onnx--servicesworker) · [11.4 Backoffice](#114-backoffice--appsweb-route-group-backoffice) · [11.5 MCP FastMCP](#115-mcp-fastmcp--servicesmcp-consumido-por-innti)
  - [11.6 `pg_cron`](#116-pg_cron) · [11.7 Funciones que expone la BD](#117-funciones-que-expone-la-bd-firmas) · [11.8 Esquemas JSON compartidos](#118-esquemas-json-compartidos) · [11.9 Lo que el `service_role` NO debe hacer](#119-lo-que-el-service_role-no-debe-hacer-contrato-duro)
- [12. Decisiones resueltas y GAPs residuales](#12-decisiones-resueltas-y-gaps-residuales)
  - [12.1 Decisiones grandes](#121-decisiones-grandes-con-alternativa-descartada) · [12.2 Defaults adoptados](#122-defaults-adoptados-sin-alternativa-formal) · [12.3 GAPs residuales](#123-gaps-residuales)
- [13. Inconsistencias detectadas en la versión 1](#13-inconsistencias-detectadas-en-la-versión-1)
  - [13.1 Bloqueantes del apply](#131-bloqueantes-del-apply-) · [13.2 Importantes](#132-importantes-) · [13.3 Menores](#133-menores-) · [13.4 Resumen por severidad](#134-resumen-por-severidad-y-decisión-pendiente)
- [14. Guía de lectura para decidir recortes](#14-guía-de-lectura-para-decidir-recortes)
  - [14.1 Cómo usar «nivel» y «justificación»](#141-cómo-usar-las-columnas-nivel-y-justificación) · [14.2 Qué es intocable](#142-qué-es-intocable-must-y-por-qué) · [14.3 Candidatos a recorte](#143-candidatos-a-recorte-si-hay-que-reducir-alcance-shouldmay) · [14.4 Orden sugerido de poda](#144-orden-sugerido-de-poda)
- [**15. Ampliación v3 — anti-fraude calibrado (NORMATIVO)**](#15-ampliación-v3--anti-fraude-calibrado-normativo)
  - [15.1 Por qué](#151-por-qué-esta-ampliación) · [15.2 `senales_catalogo`](#152-tabla-nueva-senales_catalogo) · [15.3 `calibraciones`](#153-tabla-nueva-calibraciones) · [15.4 `calibracion_senales`](#154-tabla-nueva-calibracion_senales) · [15.5 Columnas nuevas](#155-columnas-nuevas-en-tablas-existentes) · [15.6 Enums](#156-valores-de-enum-nuevos) · [15.7 Configuración](#157-configuración-pesos-de-dos-niveles-y-umbrales-de-señal) · [15.8 Vistas](#158-vistas-nuevas) · [15.9 Esquemas JSON](#159-esquemas-json-nuevos) · [15.10 RLS](#1510-matriz-rls-de-las-tablas-nuevas) · [15.11 Seeds](#1511-seeds-de-la-v3) · [15.12 Migraciones y tests](#1512-migraciones-y-tests-que-añade-la-v3) · [15.13 Inventario actualizado](#1513-inventario-actualizado)

---

## Índice de tablas

Las 29 tablas en el orden en que aparecen en §3. «Escribe» y «Lee» resumen la ficha completa de cada una; los roles usan la leyenda de arriba.

| # | tabla | contexto | propósito en una línea | escribe | lee | lineamientos | nivel |
|---|---|---|---|---|---|---|---|
| 1 | [`perfiles`](#311-perfiles) | 3.1 Identidad | La identidad de aplicación de una cuenta de Auth, 1:1 con `auth.users`, y el único lugar del modelo donde vive el rol. | sis (trigger de alta) · C su `alias` · A el `rol` · retención | `app_rol()` en toda política RLS · backoffice · el propio ciudadano | L02, L17 · C01 | MUST |
| 2 | [`avisos_legales`](#312-avisos_legales) | 3.1 Identidad | Una versión publicada del aviso de tratamiento de datos que la PWA muestra antes de enviar un reporte. | A · migración del lote 10 | PWA incluso sin sesión · `reportes_antes_insert` · backoffice | L04 · C02 | MUST |
| 3 | [`infracciones`](#321-infracciones) | 3.2 Catálogos | Un código sancionable de la Res. 3027/2010, con su artículo del CNT y su cuantía en SMLDV. | migración del lote 11 · A | worker (por FK) · backoffice · PWA · `verificar_expediente()` | L03, L14 · C03, C10 | MUST |
| 4 | [`infraccion_literales`](#322-infraccion_literales) | 3.2 Catálogos | Un literal (inciso) de una infracción: la modalidad concreta dentro de un código. | migración del lote 11 · A | worker al validar la salida del VLM · backoffice · PWA | L03, L14 · C03, C10, C11 | MUST |
| 5 | [`parametros_anuales`](#323-parametros_anuales) | 3.2 Catálogos | Los parámetros salariales de un año (SMMLV y SMLDV), multiplicador monetario de todo el catálogo de multas. | migración del lote 10 · A | `valores_comparendo` por FK · trigger del valor teórico · backoffice | L03, L14 · C03 | MUST |
| 6 | [`valores_comparendo`](#324-valores_comparendo) | 3.2 Catálogos | La tarifa de una infracción en un año: valor teórico, valor por medios electrónicos y descuentos por pronto pago. | migración del lote 11 + trigger · A | backoffice · PWA · informes de gestión | L03, L14 · C03 | MUST |
| 7 | [`ciudades`](#325-ciudades) | 3.2 Catálogos | Un municipio habilitado, con huso horario, centro geográfico y polígono de jurisdicción para el geofence. | migración del lote 12 · A | geofence en cada INSERT de reporte · motor de reglas · `contexto_reporte` · backoffice | L13, L14 · C04 | MUST |
| 8 | [`reglas_pico_placa`](#326-reglas_pico_placa) | 3.2 Catálogos | Una restricción de circulación concreta: ciudad, tipo de vehículo, día, ventana horaria y dígitos de placa. | migración del lote 12 · A | motor de reglas del worker · backoffice | L03, L14 · C04, C10 | MUST |
| 9 | [`dias_no_habiles`](#327-dias_no_habiles) | 3.2 Catálogos | Una fecha en la que no rige el pico y placa, nacional o local. | migración del lote 12 · A | motor de reglas antes de imputar `C.14` | L03, L14 · C04 | MUST |
| 10 | [`modelos_ia`](#328-modelos_ia) | 3.2 Catálogos | El registro único de toda pieza que produce un resultado automático, incluido el motor determinístico de reglas. | migración del lote 13 · A | worker en cada etapa · backoffice · `verificar_expediente()` · revisión de licencias | L11, L16, L23 · C05, C10 | MUST |
| 11 | [`configuraciones`](#329-configuraciones) | 3.2 Catálogos | Una versión **inmutable** de un bloque de parámetros de operación: umbrales, pesos, límites de captura, pipeline. | migración del lote 13 · A | worker vía `config_vigente()` · `scores` por FK · PWA | L11, L12, L16 · C01, C05, C09 | MUST |
| 12 | [`politicas_retencion`](#3210-politicas_retencion) | 3.2 Catálogos | Una regla de ciclo de vida: cuántos días, desde qué evento, qué acción y con qué base legal. | migración del lote 10 · A | `ejecutar_retencion()` en cada corrida diaria · eventos `retencion_*` | L05, L06, L07 · C13 | MUST |
| 13 | [`reportes`](#331-reportes) | 3.3 Núcleo | Un acto probatorio ciudadano: la denuncia con su ubicación, su consentimiento y su estado en el ciclo de vida. | `crear_reporte()` + trigger · W en el pipeline · `decisiones_aplicar` · retención | el autor vía `v_mis_reportes` · V/A · W · verificación pública | L04, L07, L08, L10, L13, L17, L18, L20 · C02, C04, C06 | MUST |
| 14 | [`evidencias`](#332-evidencias) | 3.3 Núcleo | Un archivo del reporte: el original write-once tal como salió del dispositivo, o una derivada (redactada, miniatura). | `crear_reporte()` los originales · W las derivadas · retención marca `purgado_en` | el autor solo metadatos · V/A · W · `verificar_expediente()` | L05, L06, L07, L08, L15 · C06, C12, C13 | MUST |
| 15 | [`sellos_tiempo`](#333-sellos_tiempo) | 3.3 Núcleo | Una solicitud de sellado de tiempo externo sobre un hash: el de una evidencia o el hash cabeza de la cadena. | W (solicita y confirma) · job `sellos_pendientes` | V/A · el autor (join) · el público de forma indirecta | L09, L10 · C07, C12 | MUST |
| 16 | [`analisis`](#341-analisis) | 3.4 Análisis IA | Una ejecución completa del pipeline sobre un reporte (versión N). | `crear_reporte()` la v1 · `decisiones_aplicar` la v N+1 · W el avance | worker · backoffice · el autor vía `v_mis_reportes` · `v_latencias_etapas` | L19, L20 · C08 | MUST |
| 17 | [`analisis_etapas`](#342-analisis_etapas) | 3.4 Análisis IA | Una etapa del pipeline dentro de una corrida, con su inicio, su fin y su resultado. | W (abre y cierra cada etapa) | `v_latencias_etapas` · backoffice para diagnóstico | L16, L19 · C08 | MUST |
| 18 | [`senales_antifraude`](#343-senales_antifraude) | 3.4 Análisis IA | Una señal del ensemble anti-fraude, con su valor crudo, su normalización, el peso vigente y su contribución al score. | W, una fila por señal | la etapa `score` · backoffice V/A (score card explicable) · **no el ciudadano** (D12) | L11, L13, L15, L16 · C09 | MUST |
| 19 | [`scores`](#344-scores) | 3.4 Análisis IA | El score compuesto de autenticidad de una corrida y la decisión de umbral que se derivó de él. | W (INSERT único) | trigger de transición de `reportes` · backoffice V/A · `v_metricas_fraude` · **no el autor** (D12) | L11, L12 · C09 | MUST |
| 20 | [`clasificaciones`](#345-clasificaciones) | 3.4 Análisis IA | Una candidata de infracción propuesta por una fuente: el VLM, el motor de reglas o un humano al aprobar. | W (`vlm`, `motor_reglas`) · `decisiones_aplicar` (`humano`) | backoffice · el autor tras `en_revision` · `v_metricas_clasificacion` · MCP | L03, L14, L15, L16, L23 · C10, C11 | MUST |
| 21 | [`vehiculos_reporte`](#346-vehiculos_reporte) | 3.4 Análisis IA | Un vehículo detectado en una evidencia; solo el objetivo lleva placa por OCR y snapshot mínimo del RUNT. | W (detección, OCR, RUNT) | backoffice · motor de reglas · índice de reincidencia · el autor sin `runt_snapshot` | L07, L14, L15, L16 · C10 | MUST |
| 22 | [`contexto_reporte`](#347-contexto_reporte) | 3.4 Análisis IA | El contexto externo derivado del reporte: dónde, cuándo y bajo qué condiciones, según terceros. 1:1 y **recomputable**. | W en la etapa `contexto` (INSERT y UPDATE al recomputar) | señales anti-fraude · motor de reglas · backoffice · el autor | L13 · C09 | **SHOULD** |
| 23 | [`evidencia_embeddings`](#348-evidencia_embeddings) | 3.4 Análisis IA | El vector de una evidencia bajo un modelo concreto, para detectar imágenes casi idénticas. | W (INSERT único) | `buscar_near_duplicates()` y con ella la etapa `duplicados` · V/A | L11, L16 · C09 | MUST |
| 24 | [`decisiones`](#351-decisiones) | 3.5 Decisión | Un acto de validación humana sobre un reporte: aprobar, rechazar, devolver o marcar duplicado. | V y A por INSERT directo bajo RLS · nunca W | V/A la fila completa · el autor solo `accion`, `codigo_confirmado` y `creado_en` | L03, L21, L22 · C11 | MUST |
| 25 | [`custodia_eventos`](#361-custodia_eventos) | 3.6 Custodia | Un hecho verificable del ciclo de vida del reporte, encadenado por hash al hecho anterior del mismo reporte. | solo emisores `SECURITY DEFINER` · W un subconjunto acotado | el autor los suyos · V/A · el público de forma indirecta | L08, L09, L21 · C07, C12, C13 | MUST |
| 26 | [`auditoria_log`](#362-auditoria_log) | 3.6 Custodia | Una acción operativa registrada **fuera** de la cadena: configuración, roles, API, MCP, verificaciones, retención, latidos. | C con cuenta real (nunca `Ca`) · V · A · W · funciones DEFINER · job `ping_actividad` | A todas las filas · V solo las que tienen `reporte_id` · el ciudadano no lo lee | L07, L21 · C01, C12, C15 | MUST |
| 27 | [`claves_firma`](#363-claves_firma) | 3.6 Custodia | El catálogo **público** de claves públicas Ed25519 con las que un tercero verifica las firmas de la cadena. | solo A (la privada nunca entra aquí) | **todos**, incluido `anon`: es público por definición | L09 · C12 | **SHOULD** |
| 28 | [`dataset_muestras`](#371-dataset_muestras) | 3.7 Operación | Una imagen del dataset de prueba con su verdad de referencia declarada por una persona, no por el sistema. | A (curación manual) · W (carga por script y `reporte_id` tras la corrida) | V · A · W · las tres vistas de métricas | L11, L14, L23 · C16 | MUST |
| 29 | [`clientes_integracion`](#372-clientes_integracion) | 3.7 Operación | Un cliente **máquina** autorizado a consumir el servidor MCP y su espejo REST `/v1/integracion`. | A (alta, rotación de clave, desactivación) | A directamente · W y la API solo vía `autenticar_cliente_integracion()` | L02, L21 · C15 | MUST |
| 30 | [`senales_catalogo`](#152-tabla-nueva-senales_catalogo) | 3.2 Catálogos (v3) | La **definición** de una señal del ensemble: qué familia, qué etapa la produce, en qué unidad mide, en qué dirección y con qué función se normaliza. | migración de datos del lote 14 · A | W en cada etapa · el trigger que valida `pesos_senales` · el backoffice | L11, L15, L16 · C09 | MUST |
| 31 | [`calibraciones`](#153-tabla-nueva-calibraciones) | 3.7 Operación (v3) | Una **corrida de calibración** sobre una versión concreta del dataset, con su hash, su método y las configuraciones que produjo. | A (carga del resultado del script) | A · el informe de métricas · `v_calibracion_vigente` | L11, L12, L16 · C16 | MUST |
| 32 | [`calibracion_senales`](#154-tabla-nueva-calibracion_senales) | 3.7 Operación (v3) | El **resultado por señal** de una calibración: umbral elegido, umbral de veto, AUC, matriz de confusión y curva ROC/PR. | A (carga del resultado del script) | A · V · el informe de métricas · `v_calibracion_vigente` | L11, L12 · C16 | MUST |

---

## Inventario del modelo

| elemento | cantidad | detalle |
|---|---|---|
| Tablas | **32** (v3) | 30 MUST, 2 SHOULD (`contexto_reporte`, `claves_firma`). Todas en el esquema `public`, todas con RLS habilitada. **La v2 tenía 29**; la v3 suma `senales_catalogo`, `calibraciones` y `calibracion_senales` (§15). |
| Vistas | **10** (v3c) | `v_trazabilidad`, `v_metricas_fraude`, `v_metricas_clasificacion`, `v_metricas_ocr`, `v_latencias_etapas`, `v_integridad_cadena`, `v_mis_reportes` + **`v_metricas_guardrails`** y **`v_calibracion_vigente`** (§15.8) + **`v_cobertura_metricas`** (§15.15). Todas con `security_invoker = true`. |
| Enums | **26** (v3d) | Los 24 del lote 02 más **`origen_dato`** (§15.15, lote 04c) y **`origen_captura`** (§15.16, lote 03b). Creados con bloques `do $$` idempotentes. Dos dominios cerrados más (`posicion_sol`, `runt_fuente`) están modelados como `text` + CHECK y quedan fuera de este recuento: es una **decisión consciente** registrada en §12.2 (INC-37 aceptada), no una asimetría por descuido. |
| Funciones y triggers | **25 fichas** en §5.1 a §5.25 | 16 funciones invocables y 9 funciones de trigger, declaradas a lo largo de los lotes 01, 02, 03, 04, 05, 08 y 09. El plan de migraciones nombra además `config_vigente()`, `buscar_near_duplicates()` y `autenticar_cliente_integracion()`, que §5 no ficha por separado. |
| Jobs programados | **4** | `retencion_diaria` (`15 3 * * *`), `retencion_reconciliar` (`*/10 * * * *`), `sellos_pendientes` (`*/30 * * * *`), `ping_actividad` (`0 */6 * * *`). Todos con `pg_cron`, ejecutados como `postgres`. |
| Políticas RLS | una por celda permitida de la matriz de §7.2 (29 tablas × 4 operaciones × 6 roles), nombradas `<tabla>_<op>_<rol>` | Se escriben todas juntas en `20260904001000_rls.sql` (lote 06). `force row level security` solo en `custodia_eventos`, `decisiones` y `evidencias` (ver INC-42). |
| Políticas de Storage | **3** nombradas | `originales_insert_propia_carpeta`, `derivadas_select_autor`, `derivadas_select_validador`. Todo lo demás es ausencia deliberada de política, que es lo que hace efectivo el WORM. |
| Buckets | **3** | `evidencias-originales` (privado, WORM), `evidencias-derivadas` (privado, sobrescribible), `dataset` (invisible para todo cliente). |
| Colas `pgmq` | **3** | `analisis`, `sellos`, `retencion`. El archivo `pgmq.a_*` queda como rastro auditable. |
| Migraciones | **25** + `seed.sql` (v3d) | Las 20 de la v2, más `..._antifraude_calibracion.sql` (04b) y `..._datos_senales_catalogo.sql` (13a) de la v3, más `..._antifraude_plagio_origen.sql` (04c) y `..._metricas_origen_dato.sql` (05b) de la v3c. `seed.sql` es **solo local**: nunca se aplica con `db push`. ⚠️ La spec dice 17: ver **INC-32**; el número vigente es **24**. |
| Tests pgTAP | **14 archivos** (v3) | `01_estructura.sql` a `13_metricas_vistas.sql` más **`14_antifraude_calibracion.sql`**, ejecutados con `supabase test db`. Dos de ellos (`01` y `09`) no están referenciados por ningún escenario de la spec: ver **INC-43**. |
| Campos documentados | **399** | 352 columnas de tabla (con descripción, justificación y nivel) y 47 columnas de salida de vista (con su origen; heredan el nivel de su tabla base). De las 352 columnas de tabla: **223 MUST**, **96 SHOULD** y **33 MAY**. Respecto de la v2 se suman `evidencias.purga_request_id` (MUST, INC-03) y los nueve `creado_en` de catálogo (SHOULD, INC-11); en las vistas, `v_mis_reportes.score` sale (D12) y entra `v_trazabilidad.id_evento` (INC-40), de modo que el total de columnas de vista no cambia. |
| Lineamientos cubiertos | **L01 a L23** | Los 23 del PDF del reto; §14.2 lista los grupos de tablas y campos cuya eliminación rompería uno de forma directa. |
| Capacidades de la propuesta | **C01 a C17** | Cada escenario `C##-E#` de la spec está mapeado a al menos una tabla en la columna «Cubre» de su ficha. |
| Inconsistencias detectadas | **46** | 6 🔴 bloqueantes, 26 🟡 importantes, 14 🟢 menores. Consolidadas en §13. |


## 1. Principios de diseño y extensiones

Antes de mirar una sola tabla conviene fijar las siete reglas que explican **por qué** el modelo tiene la forma que tiene. Cada una nace de un lineamiento del reto y cada una se puede comprobar con un test: si una decisión de §3 a §12 sorprende, lo más probable es que esté sirviendo a uno de estos siete principios. Después vienen las extensiones de PostgreSQL de las que depende el diseño, con lo que se perdería sin cada una.

### 1.1 Principios

| # | principio | qué implica en el modelo | dónde se verifica |
|---|---|---|---|
| **P1** | **Minimización** (L07) | EXIF saneado a lista blanca; snapshot RUNT sin datos del propietario; **sin imagen anotada** (los overlays se renderizan en cliente desde `evidencias.detecciones`); `contexto_reporte.direccion_aproximada` a nivel de vía; `auditoria_log.ip` y `user_agent` anonimizados a 90 días. | `11_verificar_expediente.sql` (claves prohibidas ausentes de la salida pública) y `10_colas_jobs.sql` (anonimización a 90 días). |
| **P2** | **Write-first** (L20) | `crear_reporte()` inserta `reportes` + `evidencias` + evento `reporte_creado` + `analisis` + `pgmq.send` en **una sola transacción**; el objeto binario ya está en Storage antes de llamar a la función. Nada se pierde si el worker está caído. | `03_reportes_write_first.sql`: un rollback intencional deja la cola vacía y ninguna fila huérfana. |
| **P3** | **Sin PII en la cadena** (L09, L06) | `custodia_eventos.payload` solo admite ids, hashes, enums, enteros y texto corto no personal, impuesto por el CHECK `custodia_payload_valido()`. Las PII viven en tablas purgables y **la cadena sobrevive al borrado**. | `06_custodia_cadena.sql`: un payload con clave `email` o con un decimal hace fallar el CHECK; `10_colas_jobs.sql`: tras la purga, `verificar_cadena` sigue íntegra. |
| **P4** | **Todo verificable** | Cada garantía tiene un test pgTAP **y** una función SQL que la recalcula (`verificar_cadena`, `verificar_expediente`). Umbrales, pesos y modelos están versionados y referenciados por FK desde cada resultado (L12, L16). | Los 13 archivos de §10; el gate de cobertura de §10.3 exige que cada escenario MUST tenga al menos una aserción nombrada. |
| **P5** | **La IA nunca sanciona** (L22) | `aprobado` y `rechazado` solo son alcanzables por el trigger de `decisiones`; **ningún rol** tiene UPDATE directo sobre `reportes.estado` hacia esos valores. | `05_maquina_estados.sql` (UPDATE directo a `aprobado` como validador → `throws_ok`) y `08_decisiones.sql`. |
| **P6** | **Frugal en el free tier** | Original ≤ 1,5 MiB por límite del bucket; derivadas ≤ 2 MiB; embedding de 768 dimensiones (3 KB); la retención purga los originales a 90 días; un job diario de `pg_cron` evita la pausa por inactividad del proyecto. | `09_storage_politicas.sql` (límites y MIME de los buckets) y `10_colas_jobs.sql` (los 4 jobs y sus schedules). Gate de §9.3: esquema + seeds < 50 MB. |
| **P7** | **Deny-by-default** | RLS habilitada en las **29 tablas**; sin política, no hay acceso. `service_role` nunca escribe originales. Los roles de servicio (`qtpillo_worker`) van **sin `BYPASSRLS`** y con políticas explícitas. | `07_rls_roles.sql` (por cada par tabla × rol) y los advisors de Supabase, que no deben reportar ninguna tabla sin RLS. |

### 1.2 Extensiones

Todas están en el catálogo de PostgreSQL 17 de Supabase (hallazgo S9 de la exploración), así que ninguna exige compilación ni permiso especial. La versión se toma del catálogo salvo donde el diseño la fija explícitamente.

| extensión | versión | para qué se usa en QTPillo | sin ella se pierde |
|---|---|---|---|
| `pgcrypto` | la del catálogo PG17 de Supabase | `digest(…, 'sha256')` para la hash-chain de custodia y para el hash del aviso legal; `gen_random_uuid()` como default de las PK. | La cadena de custodia entera (L09) y la huella del consentimiento (L04). Es la dependencia más profunda del modelo. |
| `postgis` | la del catálogo PG17 de Supabase | `reportes.ubicacion geography(Point,4326)`, `ciudades.limite geometry(MultiPolygon,4326)`, geofence con `ST_Contains` y deduplicación espacial con `ST_DWithin`. | La asignación automática de ciudad (C04-E1) y la señal de duplicado por proximidad. Habría que resolver la jurisdicción a mano. |
| `vector` | **pgvector 0.8** | `evidencia_embeddings.embedding vector(768)` más índice HNSW por coseno para detectar *near-duplicates*. | La señal `embedding_near_dup`: quedarían solo los duplicados exactos por pHash, y un recorte o una recompresión pasarían como imagen nueva (C09-E2). |
| `pg_jsonschema` | la del catálogo PG17 de Supabase | CHECK de esquema sobre `evidencias.detecciones`, `clasificaciones.respuesta_cruda` (salida del VLM), `clasificaciones.detalle` (motor de reglas), `configuraciones.valor` y `vehiculos_reporte.runt_snapshot`. | La garantía de que un JSONB contractual tiene la forma pactada. La validación se movería al cliente, que es precisamente donde no se puede confiar (C10-E2). |
| `pgmq` | la del catálogo PG17 de Supabase | Colas `analisis`, `sellos` y `retencion`; el archivo `pgmq.a_*` queda como rastro auditable de cada mensaje. | El encolado **transaccional**: sin él, el mensaje se enviaría fuera de la transacción y P2 dejaría de cumplirse (C08-E3). |
| `pg_cron` | la del catálogo PG17 de Supabase | Los 4 jobs: `retencion_diaria`, `retencion_reconciliar`, `sellos_pendientes` y `ping_actividad`. | La retención automática (L06) pasaría a depender de un cron externo, y el proyecto quedaría expuesto a la pausa por inactividad del free tier. |
| `pg_net` | la del catálogo PG17 de Supabase | Borrado de objetos de Storage desde `ejecutar_retencion()`, porque los objetos solo se pueden borrar vía Storage API (hallazgo S2). | El borrado del binario: la fila quedaría marcada como purgada con el archivo todavía en el bucket (C13-E1). |
| `supabase_vault` | la del catálogo PG17 de Supabase | Guarda los secretos `service_role_key` y `supabase_url`, que leen las funciones de retención. Nunca aparecen en una migración. | La única forma de que una función SQL llame a la Storage API sin dejar la clave escrita en un archivo versionado. |
| `pgtap` | la que habilita la CLI | Solo en `supabase test db`, sobre la base de pruebas. No se instala en producción. | Los 13 archivos de test de §10, es decir, la evidencia ejecutable de todo el diseño (P4). |

**Descartadas y por qué**: `pgsodium` (Vault cubre el caso), `pg_partman` (el volumen del piloto no justifica el particionado), `pgaudit` (se prefiere la auditoría propia, que tiene semántica de negocio en vez de semántica de sentencia SQL) y `uuid-ossp` (`gen_random_uuid()` es nativo desde PG13).

---

## 2. Diagrama ER

El diagrama muestra las 29 tablas y sus relaciones tal como quedan al final del plan de migraciones. Debajo, la misma información escrita en palabras, con la regla de negocio que justifica cada cardinalidad: quien prefiera leer el modelo como texto puede saltarse el gráfico.

```mermaid
erDiagram
    auth_users ||--|| perfiles : "1:1"
    auth_users ||--o{ reportes : "autor"
    avisos_legales ||--o{ reportes : "consentimiento"
    ciudades ||--o{ reportes : "geofence"
    ciudades ||--o{ reglas_pico_placa : ""
    ciudades ||--o{ dias_no_habiles : "opcional"
    reportes ||--o{ reportes : "duplicado_de"
    reportes ||--|{ evidencias : "1..3 originales"
    evidencias ||--o{ evidencias : "derivada_de"
    reportes ||--o{ analisis : "versiones"
    analisis ||--|{ analisis_etapas : ""
    analisis ||--o{ senales_antifraude : ""
    evidencias ||--o{ senales_antifraude : "opcional"
    analisis ||--o{ scores : ""
    configuraciones ||--o{ scores : "pesos"
    configuraciones ||--o{ scores : "umbrales"
    analisis ||--o{ clasificaciones : ""
    infracciones ||--o{ infraccion_literales : ""
    infracciones ||--o{ clasificaciones : "codigo"
    infracciones ||--o{ valores_comparendo : ""
    parametros_anuales ||--o{ valores_comparendo : "anio"
    modelos_ia ||--o{ clasificaciones : ""
    modelos_ia ||--o{ senales_antifraude : ""
    modelos_ia ||--o{ analisis_etapas : ""
    modelos_ia ||--o{ evidencia_embeddings : ""
    modelos_ia ||--o{ evidencias : "redaccion"
    reportes ||--o{ vehiculos_reporte : ""
    evidencias ||--o{ vehiculos_reporte : ""
    reportes ||--o| contexto_reporte : "1:1"
    evidencias ||--o{ evidencia_embeddings : ""
    reportes ||--o{ decisiones : ""
    auth_users ||--o{ decisiones : "validador"
    scores ||--o{ decisiones : "score visto"
    clasificaciones ||--o{ decisiones : "propuesta IA"
    infracciones ||--o{ decisiones : "codigo confirmado"
    reportes ||--|{ custodia_eventos : "cadena"
    claves_firma ||--o{ custodia_eventos : "firma"
    reportes ||--o{ sellos_tiempo : "expediente"
    evidencias ||--o{ sellos_tiempo : "evidencia"
    reportes ||--o{ auditoria_log : "opcional"
    clientes_integracion ||--o{ auditoria_log : ""
    clientes_integracion ||--o{ decisiones : "via mcp"
    dataset_muestras ||--o| reportes : "corrida"
    infracciones ||--o{ dataset_muestras : "esperado"
    politicas_retencion ||--o{ custodia_eventos : "retencion_*"
```

### 2.1 Cómo leer el diagrama

| símbolo Mermaid | se lee | ejemplo en QTPillo |
|---|---|---|
| `A \|\|--\|\| B` | exactamente uno a exactamente uno | una cuenta de Auth tiene exactamente un `perfiles` |
| `A \|\|--o{ B` | uno a **cero o más** | un `analisis` puede tener cero, una o varias `clasificaciones` |
| `A \|\|--\|{ B` | uno a **uno o más** (obligatorio) | un `reportes` tiene al menos una `evidencias`; sin evidencia no hay reporte |
| `A \|\|--o\| B` | uno a **cero o uno** | un `reportes` tiene como mucho un `contexto_reporte` |

Tres claves de lectura antes de la tabla: **`reportes` es la raíz única del agregado** (hallazgo T1-A), todo lo probatorio cuelga de ella; **`custodia_eventos` forma una cadena por reporte**, no un conjunto; y `scores` / `clasificaciones` son 1:N por `analisis`, con `reportes` guardando punteros `score_vigente_id` y `clasificacion_vigente_id` (FK añadidas en el lote 04) para no recalcular «cuál es el vigente» en cada lectura.

### 2.2 Las relaciones en palabras

| relación | cardinalidad | regla de negocio |
|---|---|---|
| `auth_users` → `perfiles` | 1 a 1 exacta | Toda cuenta de Supabase Auth tiene un perfil de aplicación, creado por trigger en el alta — incluidas las sesiones anónimas. El perfil es el **único** lugar donde vive el rol. |
| `auth_users` → `reportes` | 1 a 0..N | Una persona puede no reportar nunca o reportar muchas veces. El autor se fija en el servidor con `auth.uid()`, nunca desde el cliente. |
| `avisos_legales` → `reportes` | 1 a 0..N | Cada reporte apunta a la versión exacta del aviso que su autor aceptó, y guarda además el hash del texto: se puede probar **qué** se consintió, no solo que se consintió. |
| `ciudades` → `reportes` | 1 a 0..N | La ciudad no la elige el usuario: la asigna el geofence PostGIS a partir de la coordenada. Un reporte fuera de todo polígono activo queda sin ciudad, no con una ciudad falsa. |
| `ciudades` → `reglas_pico_placa` | 1 a 0..N | Cada restricción de circulación pertenece a una ciudad. La misma ciudad acumula una fila por combinación de tipo de vehículo, día y ventana horaria. |
| `ciudades` → `dias_no_habiles` | 1 a 0..N (opcional) | Un festivo puede ser **nacional** (`ciudad_id` nulo, aplica a todas) o local de un municipio. Es la única FK del modelo cuyo `null` significa «aplica a todos» en vez de «no aplica». |
| `reportes` → `reportes` | 1 a 0..N (auto-referencia) | `duplicado_de` apunta al reporte original cuando el pipeline o un validador detectan que dos denuncias son del mismo hecho. El duplicado se conserva, no se borra. |
| `reportes` → `evidencias` | 1 a **1..3** originales | No existe reporte sin evidencia. El máximo de 3 originales es un límite de captura de la PWA, verificado en `03_reportes_write_first.sql` (0 y 4 fallan). |
| `evidencias` → `evidencias` | 1 a 0..N (auto-referencia) | `derivada_de` liga la versión redactada con EgoBlur y la miniatura a su original. La derivada es un **artefacto distinto**, nunca una sobrescritura (L05). |
| `reportes` → `analisis` | 1 a 0..N | Cada corrida completa del pipeline es una fila. La v1 nace con el reporte; las v2, v3… nacen cuando un administrador devuelve un reporte en `error_analisis`. Nunca se sobrescribe una corrida anterior. |
| `analisis` → `analisis_etapas` | 1 a **1..N** | Toda corrida tiene al menos una etapa. En el camino completo son hasta 16, en el orden fijo de §4.3. |
| `analisis` → `senales_antifraude` | 1 a 0..N | Una señal por clave configurada en `pesos_senales` — unas 12 por corrida. Es la tabla que hace explicable el score (L15). |
| `evidencias` → `senales_antifraude` | 1 a 0..N (opcional) | Algunas señales se evalúan sobre una imagen concreta (muaré, splicing); otras son del reporte entero (coherencia GPS/hora) y dejan `evidencia_id` nulo. |
| `analisis` → `scores` | 1 a 0..N | En la práctica uno por corrida: la máquina de estados exige al menos un score para pasar a `completado`. La cardinalidad abierta permite recomputar sin destruir el anterior. |
| `configuraciones` → `scores` | 1 a 0..N, **dos veces** | Cada score guarda por FK la versión exacta de los **pesos** y la de los **umbrales** que lo produjeron. Es lo que hace reproducible un score meses después (L12, L16). |
| `analisis` → `clasificaciones` | 1 a 0..N | Cada fuente propone su candidata: el VLM, el motor de reglas y —al aprobar— el humano. Conviven; `reportes.clasificacion_vigente_id` señala cuál manda. |
| `infracciones` → `infraccion_literales` | 1 a 0..N | Un código puede tener literales (C.02 tiene 13) o no tenerlos (C.03 y B.03 no). El literal precisa la modalidad concreta que exige L14. |
| `infracciones` → `clasificaciones` | 1 a 0..N | Ninguna clasificación puede citar un código que no exista en el catálogo normativo: lo impide la FK, no una validación de aplicación. |
| `infracciones` → `valores_comparendo` | 1 a 0..N | Una tarifa por infracción y año. |
| `parametros_anuales` → `valores_comparendo` | 1 a 0..N | La tarifa se calcula desde el SMLDV del año, no desde una cifra cableada: cambiar el decreto anual recalcula todo el catálogo por construcción. |
| `modelos_ia` → `clasificaciones`, `senales_antifraude`, `analisis_etapas`, `evidencia_embeddings`, `evidencias` (redacción) | 1 a 0..N, **cinco veces** | Todo resultado automático apunta al modelo que lo produjo, con su versión y su licencia. Es la materialización literal de L16 y la única forma de responder «qué produjo esto». |
| `reportes` → `vehiculos_reporte` | 1 a 0..N | Se registran todos los vehículos visibles; como máximo uno lleva `es_objetivo = true` y solo ese tiene placa reconocida y snapshot del RUNT. |
| `evidencias` → `vehiculos_reporte` | 1 a 0..N | Cada vehículo se detectó en una imagen concreta, que es la que hay que mirar para verificar la detección. |
| `reportes` → `contexto_reporte` | 1 a **0..1** | Relación 1:1 con la PK compartida. Es la única tabla del núcleo enteramente **recomputable**: si se pierde, se vuelve a calcular desde las fuentes externas. |
| `evidencias` → `evidencia_embeddings` | 1 a 0..N | Un vector por evidencia **y por modelo**. Un modelo nuevo genera una fila nueva en vez de sobrescribir la anterior, así que la búsqueda histórica sigue siendo comparable. |
| `reportes` → `decisiones` | 1 a 0..N | Un reporte puede acumular varias decisiones (devolver y más tarde aprobar). Es el registro del acto humano, no su resultado: el resultado vive en `reportes.estado`. |
| `auth_users` → `decisiones` | 1 a 0..N (validador) | Cada decisión lleva la identidad real de quien la tomó, tomada de `auth.uid()`, no declarada. Es el «quién» que exigen L21 y L22. |
| `scores` → `decisiones` | 1 a 0..N | Se guarda **qué score estaba viendo** el validador al decidir. Sin esto, una decisión no se puede auditar contra la información disponible en su momento. |
| `clasificaciones` → `decisiones` | 1 a 0..N | Se guarda la propuesta de la IA que el humano confirmó o corrigió. De aquí sale la métrica de concordancia humano-IA. |
| `infracciones` → `decisiones` | 1 a 0..N | El `codigo_confirmado` también está sujeto al catálogo normativo: un validador no puede inventar un código (L03). |
| `reportes` → `custodia_eventos` | 1 a **1..N** (cadena) | No es un conjunto: los eventos van encadenados por hash y numerados por `secuencia` sin huecos. Un reporte arranca con al menos 4 eventos dentro de la transacción de `crear_reporte`. |
| `claves_firma` → `custodia_eventos` | 1 a 0..N | Un evento puede llevar firma Ed25519 y, si la lleva, apunta a la clave **pública** con la que un tercero la verifica. La privada nunca está en la base. |
| `reportes` → `sellos_tiempo` | 1 a 0..N (expediente) | Sella el hash cabeza de la cadena: un tercero certifica que ese expediente existía en ese instante. |
| `evidencias` → `sellos_tiempo` | 1 a 0..N (evidencia) | Sella el SHA-256 del archivo. `objetivo_id` es polimórfico, por eso las dos relaciones apuntan a la misma tabla. |
| `reportes` → `auditoria_log` | 1 a 0..N (opcional) | Muchas entradas del log no son de ningún reporte (cambios de configuración, latidos del sistema), y por eso `reporte_id` es nulable. |
| `clientes_integracion` → `auditoria_log` | 1 a 0..N | Toda llamada de integración queda ligada a un cliente máquina identificado, nunca anónima (L21, C15). |
| `clientes_integracion` → `decisiones` | 1 a 0..N (vía MCP) | Cuando la decisión entra por el MCP se registra **por qué canal** llegó, además de quién la tomó: el MCP reenvía el JWT del validador humano, no decide por sí mismo. |
| `dataset_muestras` → `reportes` | 1 a **0..1** | Una muestra del dataset se procesa como si fuera un reporte real; `reporte_id` se rellena después de esa corrida. Antes de correrla, es nulo. |
| `infracciones` → `dataset_muestras` | 1 a 0..N | La verdad de referencia también se ancla al catálogo normativo: no se puede esperar un código que no existe. |
| `politicas_retencion` → `custodia_eventos` | 1 a 0..N | Los eventos `retencion_*` citan bajo qué política se borró algo. Por eso una política no se borra nunca: dejaría huérfana la constancia del borrado. |

---

## 3. Catálogo de tablas

Aquí está el cuerpo del modelo: las **29 tablas** de `public` y las **7 vistas**, agrupadas por el contexto al que sirven — identidad y consentimiento, catálogos normativos, núcleo probatorio, análisis de IA, decisión humana, custodia y auditoría, y operación. Cada ficha sigue siempre la misma estructura (propósito, qué cubre y con qué nivel, quién escribe y quién lee, ciclo de vida, tabla de campos con descripción y justificación, índices, triggers y RLS), de modo que se puede leer una tabla sin haber leído las anteriores y comparar dos tablas mirando la misma fila de la ficha.

La leyenda de roles, operaciones y niveles está en la cabecera del documento y aplica a todas las fichas. Dos convenciones son específicas de esta sección: **`propio`** significa `autor_id = auth.uid()`, y todas las políticas invocan el helper como **`(select app_rol())`** para que PostgreSQL lo cachee por sentencia en vez de evaluarlo fila a fila.


## 3.1 Identidad y consentimiento (C01, C02 · L02 L04 L17)

### 3.1.1 `perfiles`

**Propósito**: cada fila es la identidad de aplicación de una cuenta de Supabase Auth: 1:1 con `auth.users` y único lugar del modelo donde vive el rol. La fila la crea un trigger en el momento del alta (incluida la sesión anónima de la PWA), no la aplicación. Se espera una fila por persona registrada: decenas o pocos cientos en el piloto, y nunca más de una por cuenta.
**Cubre**: L02 (roles y permisos mínimos: ciudadano, validador, administrador); L17 (baja fricción: la auth anónima también obtiene perfil); C01-E1, C01-E2, C01-E3; **nivel**: MUST.
**Escribe**: `trg_auth_users_perfil` (sis) crea la fila · el ciudadano actualiza solo `alias` · el administrador cambia `rol` · `ejecutar_retencion()` anula `alias` y sella `anonimizado_en` · **Lee**: `app_rol()` en cada política RLS del modelo, el backoffice y el propio ciudadano · **Ciclo de vida / retención**: la fila NUNCA se borra por retención; la política `pii_perfil` (30 días sin reportes abiertos) anula `alias` y fija `anonimizado_en`, dejando un perfil sin PII pero con rol e historial de autoría intactos. Solo desaparece por CASCADE si se borra la cuenta en `auth.users`.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | uuid | not null · sin default (lo aporta `auth.users`) | PK · FK `auth.users(id)` ON DELETE CASCADE | Mismo UUID que la cuenta de Supabase Auth, p. ej. `3f9a2c10-7b41-4d2e-9a55-0e6b8c1d4f22`. Lo escribe `trg_auth_users_perfil` en el AFTER INSERT de `auth.users` y no cambia jamás. Es exactamente el valor que devuelve `auth.uid()` dentro de las políticas RLS y el que viaja a `reportes.autor_id` y `decisiones.validador_id`. | Sin esta columna no hay sujeto al que anclar rol ni autoría, y ninguna política RLS del modelo puede escribirse. L02 y C01-E1 (`perfiles(id, rol='ciudadano')` creada por trigger) la exigen. MUST. |
| `rol` | rol_usuario | not null default `'ciudadano'` | enum {ciudadano, validador, administrador} · índice `perfiles_rol_idx (rol)` | Rol efectivo de la persona dentro de QTPillo. Nace en `ciudadano` para todo el mundo; solo un administrador autenticado puede elevarlo a `validador` o `administrador` (`trg_perfiles_rol` aborta cualquier otro intento). Es la única fuente de verdad del rol: `app_rol()` la lee una vez por sentencia en cada política. | L02 exige roles y permisos mínimos y la decisión D9 eligió el helper `app_rol()` sobre un claim en el JWT precisamente para que el rol viva aquí y un cambio aplique al instante. C01-E2 verifica que el ciudadano no pueda auto-promoverse. MUST. |
| `alias` | text | null · sin default | CHECK `length(alias) <= 40` (explícitamente NO es el nombre legal) | Apodo opcional que el ciudadano elige para verse en la PWA, p. ej. `qtpillo_med`. Lo escribe el propio usuario vía UPDATE; el job de retención lo pone a `null` a los 30 días de cerrar su último reporte. Nunca aparece en el expediente público ni en la cadena de custodia. | Sirve a L17 (nada obligatorio al registrarse) y es la materialización de L07: se guarda un apodo de 40 caracteres en lugar del nombre real. MAY: si se elimina, la PWA muestra el UUID o la etiqueta genérica «ciudadano» y no se pierde ninguna garantía legal, pero la política de retención `pii_perfil` se queda sin objeto (dejaría de tener PII que anonimizar) y con ella la evidencia de cumplimiento de C13-E2. |
| `activo` | boolean | not null default `true` | sin CHECK · sin índice propio | Baja lógica de la cuenta: `false` significa suspendida por un administrador (abuso reiterado, validador que dejó la entidad) sin borrar nada del historial. Solo la escribe un administrador. Ninguna política RLS de §7 la consulta todavía. | Conveniencia operativa: ningún lineamiento L## ni escenario de la spec la exige, y hoy es una columna inerte. MAY: si se elimina, suspender a alguien obliga a bajarle el rol a `ciudadano` o a borrar la cuenta en Auth, lo cual dispara el CASCADE y se lleva el perfil. Es la candidata más clara a poda de toda la sección 3.1 si el piloto no contempla suspensiones. |
| `anonimizado_en` | timestamptz | null · sin default | sin constraint · lo fija `ejecutar_retencion()` | Instante exacto en que se aplicó la política `pii_perfil` y se anuló el alias, p. ej. `2026-12-04T03:15:00-05`. `null` = el perfil todavía conserva PII. Actúa además como filtro idempotente para que el job no vuelva a procesar el mismo perfil. | L06 no pide solo borrar sino dejar rastro del borrado, y C13-E2 lo verifica literalmente («perfil sin reportes abiertos > 30 días MUST tener `alias=null, anonimizado_en`»). MUST. |
| `creado_en` | timestamptz | not null default `now()` | sin constraint | Hora del servidor en que nació el perfil, es decir el alta en Auth, p. ej. `2026-09-03T14:05:00-05`. La escribe el default de la columna y no vuelve a cambiar. | Ancla temporal del sujeto: base para la señal antifraude «cuenta creada minutos antes del reporte» y para el cómputo de antigüedad en el backoffice. SHOULD: si se elimina, la fecha equivalente sigue existiendo en `auth.users.created_at`, pero el worker tendría que cruzar el esquema `auth`, al que no tiene acceso por RLS. |
| `actualizado_en` | timestamptz | not null default `now()` | lo reescribe el trigger genérico `set_actualizado_en` en cada UPDATE | Hora del último cambio del perfil, sea de `alias` o de `rol`, p. ej. `2026-10-01T09:12:33-05`. Responde a «¿cuándo se le cambió el rol a esta persona?» sin abrir el log. | Convención transversal del modelo para toda tabla mutable y apoyo forense a L02/L21. SHOULD: si se elimina, ese «cuándo» sobrevive únicamente en `auditoria_log`, que es purgable a 365 días, mientras que el perfil no lo es. |

**Índices**: `perfiles_rol_idx (rol)` btree — sirve al backoffice para listar validadores y administradores y a los tests de RLS que cuentan por rol; el acceso habitual (`id = auth.uid()`) lo resuelve el índice de la PK.
**Triggers y funciones que la tocan**: `trg_auth_users_perfil` (AFTER INSERT en `auth.users`, SECURITY DEFINER) → inserta la fila con `rol='ciudadano'`; `trg_perfiles_rol` (BEFORE UPDATE) → aborta si cambia `rol` y `app_rol() <> 'administrador'`; `set_actualizado_en()` (BEFORE UPDATE) → fija `actualizado_en = now()`; `app_rol()` (STABLE SECURITY DEFINER) → lee `rol` por PK y alimenta todas las políticas del modelo; `ejecutar_retencion()` → anula `alias` y fija `anonimizado_en`.
**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | ✔ propio | ✔ propio | ✔ todos | ✔ todos | — | — | `perfiles_select_propio`: `id = auth.uid()`; V y A leen todas las filas por `(select app_rol()) in ('validador','administrador')` |
| I | — | — | — | — | — | — | sin política: la fila solo nace por `trg_auth_users_perfil` (sis, SECURITY DEFINER) |
| U | ✔ propio solo `alias` | ✔ propio solo `alias` | — | ✔ todos | — | — | `perfiles_update_propio` restringida a `alias`; `trg_perfiles_rol` bloquea el cambio de `rol` salvo administrador |
| D | — | — | — | — | — | — | sin política: solo el CASCADE desde `auth.users` elimina la fila |

### 3.1.2 `avisos_legales`

**Propósito**: cada fila es una versión publicada del aviso de tratamiento de datos personales (Ley 1581/2012 y Decreto 1377/2013) que la PWA muestra antes de enviar un reporte. Se crea una fila cuando el equipo jurídico publica un texto nuevo, y la anterior se cierra fijándole `vigente_hasta`. Volumen esperado: 1 fila en el piloto (`2026-09-v1` del seed §8.1), a lo sumo 2 o 3 en un año; siempre exactamente una vigente.
**Cubre**: L04 (consentimiento informado en el momento de reportar); C02-E1, C02-E2, C02-E3; **nivel**: MUST.
**Escribe**: administrador (INSERT del texto nuevo; UPDATE solo de `vigente_hasta`) y la migración de datos del lote 10 · **Lee**: la PWA antes de mostrar el formulario (incluso sin sesión), el trigger `reportes_antes_insert` para cotejar `consentimiento_hash`, y el backoffice al auditar un expediente · **Ciclo de vida / retención**: NO se purga nunca. Es la prueba documental del consentimiento y debe sobrevivir a la purga del reporte que la referencia; `reportes.aviso_legal_id` es una FK que impide borrarla mientras exista cualquier reporte, incluso purgado.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | uuid | not null default `gen_random_uuid()` | PK · referenciado por `reportes.aviso_legal_id` | Identificador estable de la versión del aviso, p. ej. `c5b1e4d2-08a7-4f31-9c60-11b2a3d47e58`. Es lo que el reporte guarda: el expediente apunta al id, no copia el texto. Lo genera el default en el INSERT del administrador. | C02-E1 exige que el reporte guarde `aviso_legal_id`, de modo que años después se pueda reconstruir exactamente qué texto aceptó esa persona. L04. MUST. |
| `version` | text | not null · sin default | UNIQUE | Etiqueta legible de la versión que usan las personas para hablar del aviso, p. ej. `2026-09-v1` (valor del seed §8.1). La fija el equipo al publicar; el UNIQUE impide republicar la misma etiqueta con otro texto. | Permite citar el aviso en un expediente, en un oficio o en el backoffice sin manejar UUIDs, y detecta republicaciones accidentales. SHOULD: la garantía criptográfica la aporta `sha256`, no esta columna; si se elimina, se pierde legibilidad pero no trazabilidad. |
| `titulo` | text | not null · sin default | sin CHECK | Encabezado que ve el ciudadano encima del texto, p. ej. `Autorización de tratamiento de datos personales — QTPillo`. Lo escribe el administrador junto con el contenido y queda congelado por el trigger de inmutabilidad. | L04 exige un aviso efectivamente *mostrado*; sin encabezado el consentimiento no es informado y la pantalla queda sin contexto. MUST como parte del contenido presentado. Nota: no entra en el cálculo de `sha256` (ver INC-35 en §13). |
| `contenido_md` | text | not null · sin default | insumo de la columna generada `sha256` | Texto íntegro del aviso en Markdown: finalidad del tratamiento, responsable, derechos ARCO y canal de contacto. Es el material exacto sobre el que se calcula la huella, así que un solo carácter distinto produce otro `sha256` y todos los consentimientos anteriores dejan de validar contra él. | Es el objeto jurídico del consentimiento: sin el texto guardado en base no hay forma de probar qué se aceptó. L04, C02-E1. MUST. |
| `sha256` | text | generated always as stored: `encode(digest(convert_to(contenido_md,'UTF8'),'sha256'),'hex')` | CHECK `~ '^[0-9a-f]{64}$'` | Huella hexadecimal de 64 caracteres del contenido, p. ej. `9b74c9897bac770ffc029102a200c5de1a5a7c92…`. La calcula Postgres, no la aplicación: el cliente no puede falsearla. La PWA la descarga junto al aviso y la devuelve en `crear_reporte(p_consentimiento_hash := H)`; `reportes_antes_insert` aborta si no coincide con la del aviso vigente. | Convierte el consentimiento en verificable: es la diferencia entre «dice que aceptó» y «aceptó exactamente este texto». C02-E1 y C02-E2 (hash distinto MUST abortar sin escribir nada) dependen íntegramente de ella. L04, L08. MUST. |
| `vigente_desde` | timestamptz | not null default `now()` | sin constraint | Momento desde el cual este aviso es el que la PWA debe mostrar, p. ej. `2026-09-03T00:00:00-05`. Lo fija el default al publicar; junto con `vigente_hasta` delimita la ventana de vigencia. | Permite responder «¿qué aviso estaba publicado el día del reporte?» aunque el reporte no lo hubiera guardado, y ordenar el historial de versiones. SHOULD: sin él, la ventana quedaría abierta por abajo y solo el orden de creación permitiría deducirla. |
| `vigente_hasta` | timestamptz | null · sin default | índice único parcial `avisos_legales_vigente_uq ((true)) where vigente_hasta is null` | `null` = este es el aviso vigente ahora mismo; una fecha significa que se cerró al publicar el siguiente, p. ej. `2027-01-15T00:00:00-05`. Es la ÚNICA columna que el trigger de inmutabilidad permite actualizar. El índice parcial sobre la expresión constante `(true)` garantiza que a lo sumo una fila tenga `null`. | Materializa «un único aviso vigente» a nivel de base y no de aplicación: C02-E3 exige que insertar un segundo aviso abierto MUST fallar por `avisos_legales_vigente_uq`, y `reportes_antes_insert` selecciona el aviso vigente por `vigente_hasta is null`. L04. MUST. |

**Índices**: `avisos_legales_vigente_uq` — índice ÚNICO PARCIAL sobre la expresión constante `((true))` con `WHERE vigente_hasta is null`; no acelera consultas, su función es imponer «como máximo una fila vigente». PK btree sobre `id` para la FK desde `reportes`. UNIQUE sobre `version` (btree implícito) para la etiqueta legible.
**Triggers y funciones que la tocan**: trigger de inmutabilidad de `avisos_legales` (lote 02, BEFORE UPDATE) → aborta cualquier UPDATE que toque una columna distinta de `vigente_hasta`; `reportes_antes_insert` (en `reportes`) → lee `sha256` del aviso vigente y aborta el reporte si el hash enviado no coincide.
**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | lectura pública `using (true)`: la PWA debe poder mostrar el aviso antes de que exista sesión. **W incluido** (INC-12), por la regla general de catálogos y en coherencia con la matriz de §7: el worker necesita resolver el aviso al reconstruir un expediente |
| I | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'` (y las migraciones de datos como owner) |
| U | — | — | — | ✔ solo `vigente_hasta` | — | — | política de administrador + trigger de inmutabilidad que restringe la columna |
| D | — | — | — | — | — | — | sin política: el aviso es prueba de consentimiento y no se borra |

## 3.2 Catálogos normativos (C03, C04, C05 · L03 L12 L14 L16)

### 3.2.1 `infracciones`

**Propósito**: catálogo maestro de los códigos oficiales de infracción de la Resolución 3027/2010 del Ministerio de Transporte; cada fila es un código sancionable (p. ej. `C.02`) con su artículo del Código Nacional de Tránsito y su cuantía en SMLDV. Las filas nacen en la migración de datos del lote 11 y solo cambian con una resolución nueva. Volumen: 5 filas en el piloto (C.02, C.03, C.14, C.24, B.03); ~200 si se carga la resolución completa.
**Cubre**: L03 (debido proceso: la clasificación respeta el CNT); L14 (tipo de infracción + artículo); C03-E1, C03-E2, C10-E1; **nivel**: MUST.
**Escribe**: migración de datos `20260904002100_datos_infracciones.sql` (owner) y el administrador · **Lee**: el worker (el VLM y el motor de reglas solo pueden emitir un `codigo_infraccion` que exista aquí, por FK), el backoffice, la PWA y `verificar_expediente()` para publicar `articulo_cnt` · **Ciclo de vida / retención**: permanente, fuera de toda política de retención. Un código derogado se marca `vigente=false`, nunca se borra, porque los expedientes históricos lo referencian por FK.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `codigo` | text | not null · sin default (clave natural) | PK · CHECK `~ '^[A-H]\.[0-9]{2}$'` | Código oficial de la Res. 3027/2010 en su forma canónica letra-punto-dos dígitos, p. ej. `C.02` (estacionar en sitio prohibido) o `C.24` (no usar casco). El CHECK impide que se cuelen variantes como `C2`, `c.02` o `C.2`, que romperían el cotejo con la salida del VLM. | Es la clave natural con la que hablan la norma, el VLM, el motor de reglas, el validador y el ciudadano; usar un UUID obligaría a un join extra en cada lectura del expediente. L14 y C03-E2 (una clasificación con código o literal inexistente MUST fallar por FK). MUST. |
| `descripcion` | text | not null · sin default | sin CHECK | Texto corto del comportamiento sancionado tal como lo enuncia la resolución, p. ej. `Estacionar un vehículo en sitios prohibidos`. Lo escribe la migración de datos con el resumen oficial; es lo que el backoffice y la PWA muestran junto al código. | Sin él, ni el validador ni el ciudadano saben qué significa `C.02`, y L14 exige mostrar el tipo de infracción, no solo su código. MUST. |
| `categoria` | categoria_infraccion | not null · sin default | enum {A, B, C, D, E, F} | Familia de la infracción según la resolución, p. ej. `C` para `C.02`. Determina el bloque tarifario y agrupa el catálogo en el backoffice. La escribe la migración de datos. | Es dato normativo estructural: permite filtrar y agregar por familia y valida la coherencia del código (un `C.02` con categoría `B` sería un error de carga detectable). SHOULD: es derivable de la primera letra del `codigo`, así que su valor añadido es la validación cruzada y la legibilidad de las consultas. |
| `cuantia_smldv` | numeric(6,2) | not null · sin default | CHECK `cuantia_smldv > 0` | Cuantía de la multa expresada en NÚMERO DE salarios mínimos legales diarios vigentes, no en pesos: p. ej. `15.00` para `C.02` y `8.00` para `B.03`. Es un multiplicador adimensional; el valor en pesos sale de cruzarla con `parametros_anuales.valor_smldv` del año. La escribe la migración de datos del lote 11. | L03 y L14: el debido proceso exige que la cuantía provenga de la norma y no de una tabla ad hoc. Es el insumo de `valores_comparendo.valor_teorico`, que C03-E1 verifica numéricamente. MUST. El nombre lleva el prefijo `cuantia_` (INC-07) precisamente para que no se confunda con `parametros_anuales.valor_smldv`, que es pesos por día: multiplicar dos columnas homónimas de unidades distintas es la clase de error que produce una multa mal tarifada. |
| `articulo_cnt` | text | not null · sin default | sin CHECK | Cita completa del artículo del Código Nacional de Tránsito que sustenta la sanción, p. ej. `Ley 769/2002 art. 131 lit. C.2; art. 76`. La escribe la migración de datos tras cotejar el texto oficial. Es lo que `verificar_expediente()` publica al ciudadano. | L14 lo exige de forma literal («tipo de infracción + artículo CNT») y L03 lo convierte en requisito de debido proceso: una imputación sin norma citada no es defendible. MUST. |
| `inmoviliza` | boolean | not null default `false` | sin CHECK | Indica si la infracción conlleva inmovilización del vehículo según la norma, p. ej. `false` para `C.02`. La escribe la migración de datos; el backoffice la muestra como advertencia al validador porque cambia la consecuencia práctica de aprobar. | Es información normativa que el validador necesita para dimensionar su decisión (L03, L22). SHOULD: si se elimina, el validador debe consultar la norma por fuera del sistema; no rompe ningún escenario ejecutable de la spec. |
| `fuente_normativa` | text | not null · sin default | sin CHECK | Cita o URL de la fuente exacta de la fila, p. ej. `Res. 3027/2010 Min. Transporte (alcaldiabogota.gov.co Norma i=40067; SUIN 30038669)`. La escribe quien siembra el catálogo; la regla T8-B prohíbe usar prensa como fuente. | Regla transversal de los seeds normativos (§8): toda fila normativa lleva fuente y estado de verificación, para que un tercero pueda auditar de dónde salió cada cifra. Sostiene L03. MUST según la convención del documento. |
| `verificado` | boolean | not null default `false` | sin CHECK | `true` solo después de que una persona cotejó la fila contra el texto oficial publicado; `false` mientras la fila provenga del roadmap, de prensa o de una carga preliminar. En el seed del piloto casi todas las infracciones entran con `false`. | Hace visible la deuda normativa en lugar de esconderla: el backoffice puede advertir «cifra sin cotejar» y C04-E2 usa el mismo patrón para las reglas de pico y placa. Protege L03 de una aprobación basada en un dato no verificado. MUST según la convención de seeds. |
| `vigente` | boolean | not null default `true` | sin CHECK | `false` marca un código derogado o sustituido por una resolución posterior; la fila permanece para que los expedientes históricos que la referencian sigan resolviendo la FK. Solo la cambia un administrador o una migración de datos. | Sin ella, derogar un código obligaría a borrar la fila y rompería las FK de `clasificaciones`, `decisiones`, `valores_comparendo` y `dataset_muestras`. MAY dentro del piloto (no hay derogaciones previstas y ningún escenario la prueba), pero eliminarla deja el catálogo sin mecanismo de baja y fuerza una migración de esquema el día que la norma cambie. |
| `creado_en` | timestamptz | not null default `now()` | sin constraint · sin índice | Hora del servidor en que la fila entró al catálogo, p. ej. `2026-09-04T00:20:00-05`. La escribe el default en la migración de datos del lote 11 y no vuelve a cambiar; en un `on conflict … do update` conserva el valor del primer sembrado, de modo que distingue el catálogo original de los códigos añadidos después. | Convención transversal de §1 («`creado_en timestamptz not null default now()`» en toda tabla), que la v1 no declaraba en este catálogo (INC-11). Sostiene L03: permite decir desde cuándo existe en el sistema el código con el que se imputó un expediente. SHOULD: si se elimina, esa fecha solo se puede reconstruir mirando el historial de migraciones. |

**Índices**: PK btree sobre `codigo`, que además sirve a las FK entrantes desde `infraccion_literales`, `valores_comparendo`, `clasificaciones`, `decisiones` y `dataset_muestras`. No se declaran índices adicionales: con ~200 filas cualquier filtro se resuelve por escaneo secuencial.
**Triggers y funciones que la tocan**: ninguno propio. La migración de datos del lote 11 la puebla con `insert … on conflict (codigo) do update` (idempotencia exigida por C03-E3); `valores_comparendo_teorico` la lee para calcular el valor en pesos.
**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | catálogo público: la PWA lo consulta sin sesión para explicar los tipos de infracción |
| I | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'`, más las migraciones de datos como owner |
| U | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'` |
| D | — | — | — | — | — | — | sin política: los expedientes históricos dependen de la fila por FK |

### 3.2.2 `infraccion_literales`

**Propósito**: cada fila es un literal (inciso) de una infracción, es decir la modalidad concreta dentro de un código, p. ej. `C.02` literal `a` = «sobre andenes, zonas verdes o espacio público destinado a peatones». Nace en la misma migración de datos del lote 11 y solo cambia con la norma. Volumen: 13 filas para C.02, 5 para C.14, 1 para C.24; C.03 y B.03 no tienen literales. Alrededor de 19 filas en el piloto.
**Cubre**: L03; L14 (precisión de la imputación); C03-E2, C10-E1, C11-E1; **nivel**: MUST.
**Escribe**: migración de datos del lote 11 y el administrador · **Lee**: el worker al validar la salida del VLM (la FK compuesta rechaza un literal inventado), el backoffice cuando el validador confirma `codigo_confirmado` + literal, y la PWA al explicar la infracción · **Ciclo de vida / retención**: permanente; no se purga y no se borra, porque `clasificaciones` y `decisiones` la referencian por FK compuesta.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `codigo_infraccion` | text | not null · sin default | parte 1 de la PK compuesta · FK `infracciones(codigo)` | Código padre al que pertenece el literal, p. ej. `C.02`. Lo escribe la migración de datos; junto con `literal` forma la clave a la que apunta la FK compuesta de `clasificaciones` y `decisiones`. | Sin él el literal no significa nada: la letra `a` solo tiene sentido dentro de un código. C03-E2 exige que una clasificación con `('C.02','z')` MUST fallar por esta FK compuesta. MUST. |
| `literal` | text | not null · sin default | parte 2 de la PK compuesta · CHECK `~ '^[a-z]$'` | Letra minúscula única del inciso tal como la enumera el artículo, p. ej. `a`, `e` o `m`. El CHECK garantiza exactamente un carácter en minúscula, lo que impide que el VLM cuele `A)`, `a.` o `literal a`. | Es la unidad mínima de imputación: aprobar `C.02` sin literal deja la sanción indeterminada y vulnera L03. La normalización a un carácter hace posible cotejar mecánicamente la salida del modelo. MUST (C03-E2, C11-E1). |
| `descripcion` | text | not null · sin default | sin CHECK | Texto del inciso tomado del art. 76 CNT / Res. 3027, p. ej. para `C.02` literal `f`: `carriles de transporte masivo sin autorización`. Es lo que ve el validador al elegir el literal y lo que la PWA muestra al ciudadano. | L14 exige mostrar en qué se basó la clasificación; un literal sin texto obliga al validador a abrir la norma en otra pestaña y aumenta el riesgo de error. MUST. |
| `fuente_normativa` | text | **not null** · sin default | sin CHECK | Cita de dónde se tomó el texto del inciso, p. ej. `Ley 769/2002 art. 76`. Cuando el texto todavía no se ha cotejado con el diario oficial NO se deja null: se escribe el marcador `PENDIENTE: art. 76 CNT, literal por cotejar (no usar prensa)`, exactamente la convención que ya usa `reglas_pico_placa.fuente_normativa`. Así, en el seed del piloto, varios literales de C.02 y C.14 entran con prefijo `PENDIENTE:`. | Homogeneización de INC-09: un null y un `PENDIENTE:` significan lo mismo para una persona, pero solo el segundo es consultable con un `where fuente_normativa like 'PENDIENTE:%'` y verificable por un test. Misma regla de seeds normativos que en `infracciones`: la fuente permite auditar la carga y sostiene L03. MUST según la convención de §8. |
| `verificado` | boolean | **not null** default `false` | sin CHECK | `true` únicamente tras cotejar el texto del inciso con el diario oficial. En el seed del piloto los literales de C.02 y C.14 entran con `false` y solo `C.24` literal `e` entra con `true`, porque su texto está transcrito verbatim. | Hace explícito qué parte del catálogo aún no es citable en un acto administrativo, protegiendo L03. MUST según la convención de seeds (§8). `not null` por INC-08, igual que las otras tres columnas `verificado` del modelo: un null sería un tercer estado («ni verificado ni sin verificar») que rompería en silencio el barrido `where not verificado` con el que se audita la deuda normativa. |
| `creado_en` | timestamptz | not null default `now()` | sin constraint · sin índice | Hora del servidor en que el literal entró al catálogo, p. ej. `2026-09-04T00:21:00-05`. La escribe el default en la migración de datos del lote 11 y no cambia al reejecutarla (`on conflict … do update` no la toca). | Convención transversal de §1 que la v1 omitía en este catálogo (INC-11). Permite distinguir los 19 literales del sembrado inicial de los que se añadan al ampliar la Res. 3027. SHOULD: sin ella la antigüedad de una fila solo se deduce del historial de migraciones. |

**Índices**: PK compuesta btree `(codigo_infraccion, literal)`, que es exactamente el destino de la FK compuesta desde `clasificaciones` y `decisiones`; su prefijo `codigo_infraccion` resuelve además «dame todos los literales de C.02» sin índice extra.
**Triggers y funciones que la tocan**: ninguno propio. Poblada por la migración de datos del lote 11 con `on conflict (codigo_infraccion, literal) do update` (C03-E3).
**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | catálogo público, igual que `infracciones` |
| I | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'` + migraciones de datos |
| U | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'` |
| D | — | — | — | — | — | — | sin política: la FK compuesta desde `clasificaciones` lo impide de todos modos |

### 3.2.3 `parametros_anuales`

**Propósito**: cada fila fija los parámetros salariales de un año calendario: el SMMLV decretado y el SMLDV derivado, que son el multiplicador monetario de todo el catálogo de multas. Se crea una fila por año, típicamente en enero cuando se publica el decreto. Volumen: 1 fila hoy (2026), una nueva por año.
**Cubre**: L03; L14; C03-E1 (`parametros_anuales(2026).valor_smldv` MUST ser 58 363,50); **nivel**: MUST.
**Escribe**: migración de datos `20260904002000_datos_parametros_2026.sql` (owner) y el administrador · **Lee**: `valores_comparendo` por FK y el trigger `valores_comparendo_teorico` al calcular el valor en pesos; el backoffice al mostrar la cuantía · **Ciclo de vida / retención**: permanente; las filas de años pasados se conservan porque los expedientes de esos años dependen de ellas para reconstruir la cuantía vigente en su momento.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `anio` | smallint | not null · sin default (clave natural) | PK · CHECK `anio between 2020 and 2100` | Año calendario al que aplican los parámetros, p. ej. `2026`. El CHECK acota el rango a valores plausibles y bloquea errores de carga tipo `20226`. Es el destino de la FK `valores_comparendo.anio`. | La cuantía de una multa depende del año del hecho, no del año en que se consulta; sin esta clave el modelo no podría recalcular un expediente antiguo. L03, C03-E1. MUST. |
| `smmlv` | numeric(12,2) | not null · sin default | sin CHECK explícito | Salario mínimo mensual legal vigente en pesos colombianos para el año, p. ej. `1750905.00` para 2026. Lo escribe la migración de datos a partir del decreto y no debe cambiar salvo ratificación oficial. | Es el dato primario del que cuelga toda la aritmética de cuantías; guardarlo (en vez de solo el diario) permite citar el decreto tal cual lo publica el Gobierno. MUST (C03-E1 lo verifica indirectamente vía `valor_smldv`). |
| `valor_smldv` | numeric(12,2) | generated always as stored: `round(smmlv/30,2)` | columna generada, no escribible | Salario mínimo legal DIARIO **en pesos colombianos**, p. ej. `58363.50` para 2026 (1 750 905 ÷ 30). Lo calcula Postgres: nadie puede introducir un diario incoherente con el mensual. Es el factor que multiplica a `infracciones.cuantia_smldv` (número de salarios) para obtener el valor teórico del comparendo. | Ser columna generada elimina por construcción la clase de error más cara del sistema (una multa mal tarifada). El prefijo `valor_` (INC-07) deja explícito que aquí la unidad son pesos, frente a `infracciones.cuantia_smldv`, que es un conteo de salarios. C03-E1 la verifica con valor exacto `58363.50`. L03, L14. MUST. |
| `decreto` | text | not null · sin default | sin CHECK | Norma que fijó el salario del año, p. ej. `Decreto 1469 de 2025; Decreto 0159 del 19-feb-2026 (ratificación transitoria)`. Admite más de una cita porque el salario puede ser fijado y luego ratificado. | L03: la cuantía imputada debe poder rastrearse hasta la norma que la sustenta, no hasta una hoja de cálculo. MUST según la convención de seeds normativos. |
| `fuente_url` | text | null · sin default | sin CHECK | Enlace al texto oficial del decreto, p. ej. la URL del diario oficial. Es nullable porque en la carga inicial puede citarse el decreto sin tener aún la URL permanente. | Conveniencia de auditoría: acorta el camino entre la cifra y su prueba. MAY: si se elimina, la trazabilidad sobrevive en `decreto`, que sí es obligatorio; se pierde solo el clic directo. |
| `vigente_desde` | date | not null · sin default | sin CHECK | Fecha desde la cual rige el salario del año, p. ej. `2026-01-01`. Normalmente es el 1 de enero, pero se guarda explícita porque una ratificación transitoria puede desplazarla. | Permite resolver correctamente un hecho ocurrido en el borde del año o bajo una ratificación tardía. SHOULD: en el caso normal es derivable de `anio`, así que su valor real aparece solo en el caso excepcional; eliminarla obligaría a asumir siempre el 1 de enero. |
| `creado_en` | timestamptz | not null default `now()` | sin constraint · sin índice | Hora del servidor en que se registraron los parámetros del año, p. ej. `2026-09-04T00:20:00-05`. La escribe el default en la migración de datos del lote 10; distingue el año sembrado en el arranque del piloto de los que se carguen cada enero. | Convención transversal de §1 que la v1 omitía aquí (INC-11). Junto con `decreto` responde «¿cuándo supo el sistema esta cifra?», que es distinto de «¿desde cuándo rige?» (`vigente_desde`) y relevante si una ratificación tardía obliga a recalcular tarifas. SHOULD. |

**Índices**: PK btree sobre `anio`, destino de la FK desde `valores_comparendo`. No se declaran más: la tabla tendrá menos de diez filas durante toda la vida del proyecto.
**Triggers y funciones que la tocan**: ninguno propio; `valor_smldv` es columna generada, no trigger. La lee `valores_comparendo_teorico` para recalcular el valor teórico y la puebla la migración de datos del lote 10 con `on conflict (anio) do update`.
**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | catálogo público: la PWA puede explicar cuánto cuesta una infracción sin sesión |
| I | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'` + migración de datos anual |
| U | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'`; `valor_smldv` es generada y no se puede escribir |
| D | — | — | — | — | — | — | sin política: los expedientes de años anteriores dependen de la fila |

### 3.2.4 `valores_comparendo`

**Propósito**: cada fila es la tarifa de una infracción en un año concreto: el valor teórico calculado desde la norma, el valor reducido por detección con medios electrónicos y los dos descuentos por pronto pago. Se crea una fila por par (infracción, año) al sembrar el catálogo del año. Volumen: 5 filas en el piloto (las 5 infracciones × 2026); ~200 por año si se carga la resolución completa.
**Cubre**: L03; L14; C03-E1 (`valores_comparendo(C.24, 2026)` MUST tener teórico 875 452,50, medios electrónicos 633 200 y descuentos 316 600 / 474 900); **nivel**: MUST.
**Escribe**: migración de datos del lote 11 (owner) y el administrador; el trigger `valores_comparendo_teorico` completa `valor_teorico` · **Lee**: el backoffice al mostrarle al validador la consecuencia económica, la PWA y los reportes de gestión · **Ciclo de vida / retención**: permanente; una tarifa de un año pasado nunca se borra ni se recalcula, porque un expediente de ese año debe seguir mostrando la cuantía que le correspondía.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | uuid | not null default `gen_random_uuid()` | PK | Clave sustituta de la fila, p. ej. `a71d0c98-2e44-4f7b-8b31-6c9e0d5a2f13`. No tiene significado de negocio: la identidad real es el par `(codigo_infraccion, anio)`, protegido por el UNIQUE. | Da una referencia estable y corta para que otras tablas o vistas puedan apuntar a la tarifa exacta sin arrastrar una clave compuesta. MAY: la PK natural `(codigo_infraccion, anio)` bastaría; el UUID es conveniencia de uniformidad con el resto del modelo y cuesta 16 bytes por fila. |
| `codigo_infraccion` | text | not null · sin default | FK `infracciones(codigo)` · parte del UNIQUE `(codigo_infraccion, anio)` | Infracción tarifada, p. ej. `C.24`. Lo escribe la migración de datos; la FK garantiza que no exista tarifa de un código inexistente. | Sin él la tarifa no se puede asociar a nada. L14, C03-E1. MUST. |
| `anio` | smallint | not null · sin default | FK `parametros_anuales(anio)` · parte del UNIQUE `(codigo_infraccion, anio)` | Año al que corresponde la tarifa, p. ej. `2026`. La FK obliga a que existan los parámetros salariales de ese año antes de poder tarifar. | La misma infracción vale distinto cada año; sin esta columna el catálogo tendría que reescribirse en enero y se perdería el histórico. L03. MUST. |
| `valor_teorico` | numeric(12,2) | not null · lo completa el trigger `valores_comparendo_teorico` si llega null | igual a `infracciones.cuantia_smldv × parametros_anuales.valor_smldv` | Cuantía plena de la multa en pesos según la norma, p. ej. `875452.50` para `C.24` en 2026 (15 SMLDV × 58 363,50 pesos/día). La calcula la migración de datos y, si se omite, la recalcula el trigger antes del INSERT; no se teclea a mano. | Es el número que sustenta el debido proceso: derivarlo en base y no en el cliente evita divergencias entre la PWA, el backoffice y el MCP. C03-E1 lo verifica con valor exacto. L03, L14. MUST. |
| `valor_medios_electronicos` | numeric(12,2) | null · sin default | sin CHECK | Cuantía reducida aplicable cuando la infracción se detecta con ayudas tecnológicas, fijada por resolución anual (Res. 3488/2025 para 2026), p. ej. `633200.00` para `C.24`. Es nullable porque no toda infracción tiene tarifa electrónica publicada. | Es la tarifa que realmente aplica al caso de uso de QTPillo (foto-detección), así que es la cifra que el validador y el ciudadano deben ver. C03-E1 la verifica. L03, L14. MUST para las infracciones que la tengan; nullable por realidad normativa, no por opción de diseño. |
| `valor_descuento_50` | numeric(12,2) | null · sin default | sin CHECK | Cuantía con el 50 % de descuento por pago dentro del primer plazo legal, p. ej. `316600.00` para `C.24` en 2026. La escribe la migración de datos desde la resolución. | Informar el descuento es parte del debido proceso al notificar (L03) y C03-E1 lo verifica numéricamente. SHOULD: es derivable del valor de medios electrónicos, pero se guarda explícito para no codificar en el software un porcentaje que la norma puede cambiar. |
| `valor_descuento_25` | numeric(12,2) | null · sin default | sin CHECK | Cuantía con el 25 % de descuento por pago dentro del segundo plazo, p. ej. `474900.00` para `C.24` en 2026. Mismo origen y mismas reglas que el descuento del 50 %. | Idéntica a la anterior: C03-E1 la verifica y evita cablear porcentajes. SHOULD. Si se eliminaran ambos descuentos, el sistema seguiría funcionando pero la notificación al ciudadano quedaría incompleta frente a L03. |
| `fuente_normativa` | text | not null · sin default | sin CHECK | Resolución concreta de la que sale la tarifa, p. ej. `Res. 3488/2025 Min. Transporte (tarifas 2026)`. Obligatoria por la convención de seeds. | Sin fuente, una cifra en pesos es indefendible en un acto administrativo. L03. MUST según §8. |
| `verificado` | boolean | not null default `false` | sin CHECK | `true` solo tras cotejar la tarifa con el texto oficial de la resolución, no con prensa ni con este documento. En la carga inicial la mayoría entra en `false`. | Deja visible qué tarifas aún no son citables, evitando que el backoffice presente como firme una cifra sin cotejar. L03. MUST según §8. |
| `creado_en` | timestamptz | not null default `now()` | sin constraint · sin índice | Hora del servidor en que se registró la tarifa, p. ej. `2026-09-04T00:21:00-05`. La escribe el default en la migración de datos del lote 11 y sobrevive a las reejecuciones idempotentes. | Convención transversal de §1 que la v1 omitía aquí (INC-11). Permite auditar cuándo entró al sistema una tarifa que después sustentó un comparendo, dato distinto del año al que aplica (`anio`). SHOULD. |

**Índices**: PK btree sobre `id`; UNIQUE btree `(codigo_infraccion, anio)`, que además es el índice que resuelve la consulta dominante «tarifa de este código en este año» y garantiza una sola tarifa por par. Las FK a `infracciones` y `parametros_anuales` se apoyan en las PK de esas tablas.
**Triggers y funciones que la tocan**: `valores_comparendo_teorico` (lote 02, BEFORE INSERT) → si `valor_teorico` llega null, lo calcula como `infracciones.cuantia_smldv × parametros_anuales.valor_smldv`. La migración de datos del lote 11 la puebla con `on conflict (codigo_infraccion, anio) do update` (C03-E3).
**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | catálogo público de tarifas |
| I | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'` + migración de datos anual |
| U | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'` |
| D | — | — | — | — | — | — | sin política: las tarifas históricas sustentan expedientes cerrados |

### 3.2.5 `ciudades`

**Propósito**: cada fila es un municipio habilitado (o previsto) para QTPillo, con su huso horario, su centro geográfico y opcionalmente el polígono de su jurisdicción. El polígono es lo que permite que el trigger de geofence asigne automáticamente la ciudad a cada reporte. Se crea una fila al incorporar un municipio al piloto. Volumen: 3 filas (Medellín activa, Bogotá y Cali inactivas).
**Cubre**: L14 (código C.14, pico y placa por ciudad); L13 (coherencia de ubicación); C04-E1 (GPS dentro del polígono de Medellín MUST asignar `ciudad_id='05001'`); **nivel**: MUST.
**Escribe**: migración de datos `20260904002200_datos_ciudades_pico_placa.sql` (owner) y el administrador · **Lee**: `reportes_antes_insert` en cada INSERT de reporte (el geofence `ST_Contains` vive dentro de ese trigger único; ver INC-16), el motor de reglas de pico y placa, `contexto_reporte` y el backoffice para filtrar por jurisdicción · **Ciclo de vida / retención**: permanente; una ciudad que sale del piloto se marca `activa=false` y conserva sus reportes históricos, que la referencian por FK.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `codigo_dane` | text | not null · sin default (clave natural) | PK · CHECK `~ '^[0-9]{5}$'` | Código DANE de cinco dígitos del municipio, p. ej. `05001` Medellín, `11001` Bogotá D.C., `76001` Cali. El CHECK preserva el cero inicial, que se perdería si la columna fuera numérica. Es el valor que viaja a `reportes.ciudad_id`, `reglas_pico_placa.ciudad_id` y `dias_no_habiles.ciudad_id`. | Usar el identificador oficial del Estado y no un UUID hace que el dato sea interoperable con cualquier sistema público colombiano, lo que importa para la integración del reto (30 %). C04-E1 lo verifica por valor. MUST. |
| `nombre` | text | not null · sin default | sin CHECK | Nombre del municipio como se muestra en la interfaz, p. ej. `Medellín`. Lo escribe la migración de datos. | Sin él, el backoffice y la PWA mostrarían códigos DANE a personas. MUST para la legibilidad exigida por L18 (retroalimentación comprensible al ciudadano). |
| `departamento` | text | not null · sin default | sin CHECK | Departamento al que pertenece el municipio, p. ej. `Antioquia` o `Valle del Cauca`. Desambigua homónimos, que abundan en la división política colombiana. | Necesario para presentar la jurisdicción de forma inequívoca en un expediente. SHOULD: es derivable de los dos primeros dígitos del código DANE mediante una tabla de departamentos que el modelo no tiene, así que guardarlo aquí evita una tabla adicional. |
| `timezone` | text | not null default `'America/Bogota'` | validado por trigger contra `pg_timezone_names` | Nombre IANA del huso horario del municipio, p. ej. `America/Bogota`. El trigger rechaza un valor que Postgres no reconozca, de modo que `Bogota/America` o `GMT-5` fallan en el INSERT. Con él se convierten los instantes UTC a hora local para evaluar pico y placa y la coherencia sol/hora. | Sin huso local, «las 07:30» de una regla de pico y placa es ambigua y la señal de coherencia sol/hora (L13) se calcula mal. Colombia tiene un solo huso hoy, pero cablearlo haría el modelo inservible fuera del país y frágil ante un cambio horario. MUST para C04 y L13. |
| `centro` | geography(Point,4326) | not null · sin default | tipo PostGIS; sin índice espacial propio | Punto representativo del municipio en WGS-84, p. ej. Medellín en `6.2442 -75.5812`. Sirve de fallback cuando `limite` es null y para centrar mapas y heatmaps en el backoffice. | Da una ubicación utilizable para las dos ciudades que entran sin polígono (Bogotá y Cali) y evita que la interfaz tenga que traer coordenadas cableadas. SHOULD: el geofence de C04-E1 depende de `limite`, no de `centro`; si se elimina, los mapas pierden encuadre pero ninguna garantía se rompe. |
| `limite` | geometry(MultiPolygon,4326) | null · sin default | índice GiST `ciudades_limite_gix (limite)` | Polígono (o multipolígono) de la jurisdicción municipal en WGS-84. Es `MultiPolygon` porque hay municipios con territorio discontinuo. En el piloto solo Medellín lo trae, como bbox aproximado del Valle de Aburrá; Bogotá y Cali llevan `null` y por eso nunca ganan el geofence. Es `geometry` y no `geography` porque `ST_Contains` opera sobre geometrías planas. | Es el corazón de C04-E1: `reportes_antes_insert` hace `ST_Contains(limite, ubicacion::geometry)` para asignar la ciudad sin que el ciudadano la escriba, lo que sostiene a la vez L17 (baja fricción) y L14 (pico y placa por ciudad). MUST. |
| `limite_aproximado` | boolean | not null default `true` | sin CHECK | `true` avisa de que el polígono es una aproximación (en el piloto, un bbox rectangular del Valle de Aburrá) y no el límite oficial del DANE o del IGAC. El backoffice puede mostrar la advertencia junto al `ciudad_id` asignado. | Es honestidad de dato: un geofence aproximado puede asignar mal un caso de borde y el validador debe saberlo antes de aprobar (L03, L22). MAY estrictamente hablando: si se elimina, la aproximación queda tácita y el sistema afirma una jurisdicción con más confianza de la que merece. |
| `activa` | boolean | not null default `false` | sin CHECK | `true` habilita la ciudad para el geofence y para el pico y placa; `false` la deja como estructura preparada pero invisible al pipeline. En el piloto solo Medellín está en `true`. El default es `false`, es decir, una ciudad nueva nace apagada. | Permite cargar la estructura de varias ciudades sin activarlas y hace explícito el alcance del piloto. El trigger de geofence filtra por `activa`, así que sin ella habría que borrar filas para desactivar una ciudad. SHOULD. |
| `creado_en` | timestamptz | not null default `now()` | sin constraint · sin índice | Hora del servidor en que el municipio se incorporó al catálogo, p. ej. `2026-09-04T00:22:00-05`. La escribe el default en la migración de datos del lote 12; en el piloto las tres ciudades (Medellín, Bogotá, Cali) comparten el mismo instante. | Convención transversal de §1 que la v1 omitía aquí (INC-11). Permite fechar la ampliación territorial del piloto, que es información de gestión del reto: «desde cuándo QTPillo cubre este municipio». SHOULD. |

**Índices**: `ciudades_limite_gix (limite)` GiST — es el índice espacial que hace viable `ST_Contains` en el trigger que corre en CADA inserción de reporte; sin él, el geofence sería un escaneo secuencial con evaluación de polígono por fila. PK btree sobre `codigo_dane`, destino de tres FK.
**Triggers y funciones que la tocan**: trigger de validación de `timezone` (lote 02) → aborta si el valor no existe en `pg_timezone_names`; `reportes_antes_insert` (en `reportes`, BEFORE INSERT, **trigger único**: no existe un `reportes_asignar_ciudad` separado — INC-16) → asigna `ciudad_id` con `ST_Contains` sobre las ciudades activas; el motor de reglas de pico y placa la usa para localizar las reglas aplicables.
**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | catálogo público: la PWA muestra la cobertura antes de pedir sesión |
| I | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'` + migración de datos |
| U | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'` (activar una ciudad, corregir el polígono) |
| D | — | — | — | — | — | — | sin política: los reportes históricos referencian la ciudad por FK |

### 3.2.6 `reglas_pico_placa`

**Propósito**: cada fila es UNA restricción de circulación concreta: una ciudad, un tipo de vehículo, un día de la semana y una ventana horaria en la que ciertos dígitos de placa no pueden circular. El motor determinístico evalúa estas filas para decidir si un vehículo estaba infringiendo `C.14`. Se crean por lote cuando una autoridad publica el decreto del semestre. Volumen: 10 filas para Medellín 2026-II (5 carro + 5 moto, lunes a viernes); crece linealmente por ciudad, tipo de vehículo y semestre.
**Cubre**: L14 (código C.14 y su artículo); L03; C04-E2 (MUST existir 10 filas Medellín 2026-II con `verificado=false` y `fuente_normativa` que empieza por `PENDIENTE`); C10-E2 (`fuente='motor_reglas'` con `detalle` sin `regla_verificada` MUST fallar); **nivel**: MUST.
**Escribe**: migración de datos del lote 12 (owner) y el administrador cuando cambia la rotación · **Lee**: el motor de reglas del worker durante la etapa `motor_reglas`, y el backoffice para mostrar al validador qué regla se aplicó · **Ciclo de vida / retención**: permanente; una regla vencida se cierra con `vigente_hasta` y se conserva, porque un expediente de ese semestre debe poder reconstruir qué restricción regía el día del hecho.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | uuid | not null default `gen_random_uuid()` | PK | Clave sustituta de la regla, p. ej. `0e4b7a51-9d33-4c02-a8f6-2b7c1e93d045`. La identidad de negocio real la impone el UNIQUE `(ciudad_id, tipo_vehiculo, dia_semana, vigente_desde)`. | Da una referencia corta y estable que el `detalle` del motor de reglas puede citar para explicar la decisión. MAY: la clave natural cuádruple bastaría, pero sería incómoda de citar en un JSONB explicativo. |
| `ciudad_id` | text | not null · sin default | FK `ciudades(codigo_dane)` · parte del UNIQUE y del índice `(ciudad_id, vigente_desde, vigente_hasta)` | Municipio cuyo decreto establece la restricción, p. ej. `05001`. La FK impide reglas de ciudades que no existen en el catálogo. | El pico y placa es competencia municipal: la misma placa está restringida en Medellín y libre en Bogotá el mismo día. Es la primera dimensión de la búsqueda del motor. L14. MUST. |
| `tipo_vehiculo` | tipo_vehiculo | not null · sin default | enum {carro, moto, taxi, bus, camion, bicicleta, otro} · parte del UNIQUE | Clase de vehículo a la que aplica la regla, p. ej. `carro` o `moto`. En Medellín carros y motos tienen rotaciones y posiciones de dígito distintas, por eso el piloto siembra 5 filas de cada uno. | Sin esta dimensión, el motor aplicaría a una moto la rotación del carro y produciría una imputación falsa. L14, C04-E2. MUST. |
| `vigente_desde` | date | not null · sin default | parte del UNIQUE · índice `(ciudad_id, vigente_desde, vigente_hasta)` · CHECK `vigente_hasta > vigente_desde` | Primer día en que rige la regla, p. ej. `2026-08-03` para el semestre 2026-II de Medellín. Delimita por abajo la ventana con la que el motor busca la regla vigente en la fecha del hecho. | Las rotaciones cambian cada semestre; sin la ventana, evaluar un reporte de agosto con la tabla de diciembre produciría una imputación errónea. L03, L14, C04-E2. MUST. |
| `vigente_hasta` | date | null · sin default | CHECK `vigente_hasta > vigente_desde` · índice `(ciudad_id, vigente_desde, vigente_hasta)` | Último día de vigencia, p. ej. `2026-12-31`; `null` significa vigencia indefinida hasta que se publique la siguiente rotación. Cerrar la ventana es lo que permite que convivan la regla del semestre pasado y la del actual. | Mismo motivo que `vigente_desde`, más la posibilidad de conservar el histórico sin borrar filas. MUST para la evaluación por fecha. |
| `dia_semana` | smallint | not null · sin default | CHECK `dia_semana between 1 and 7` (ISO, 1 = lunes) · parte del UNIQUE | Día de la semana ISO al que aplica la fila, p. ej. `1` lunes … `5` viernes. La convención ISO se elige para casar con `extract(isodow …)` de Postgres sin conversiones. Por eso hay una fila por día y no un arreglo de días. | La rotación de dígitos cambia cada día (lun {1,7}, mar {0,3}, mié {4,6}, jue {5,9}, vie {2,8} en el seed), así que el día es dimensión de la clave, no un atributo. C04-E2 verifica las 10 filas resultantes. MUST. |
| `posicion_digito` | posicion_digito | not null · sin default | enum {ultimo, primero} | Qué dígito de la placa se mira: `ultimo` para carros (placa `ABC123` → `3`) y `primero` para motos (placa `ABC12D` → `1`). Lo determina el decreto de cada ciudad. | Sin esta columna el motor tendría que cablear «carro = último dígito», que es exactamente la clase de regla que cambia por ciudad. L14, C04-E2. MUST. |
| `digitos` | smallint[] | not null · sin default | CHECK `digitos <@ '{0,1,2,3,4,5,6,7,8,9}'` · CHECK `cardinality(digitos) > 0 or not verificado` | Conjunto de dígitos restringidos ese día, p. ej. `{1,7}` para el lunes en el seed de Medellín. El primer CHECK garantiza que todo elemento sea un dígito decimal. El segundo (INC-10) expresa la glosa que la v1 solo escribía en prosa: un arreglo vacío `{}` representa un día sin restricción y **solo** se admite mientras la fila esté `verificado=false`; marcar como verificada una regla sin dígitos aborta. | Es el dato operativo de la regla: sin él no hay evaluación posible. Guardarlo como arreglo evita cinco columnas booleanas o una fila por dígito. El segundo CHECK evita un fallo silencioso de la peor especie: una regla marcada como cotejada pero con `{}` haría que el motor nunca imputara `C.14` en esa ciudad y ningún test lo notaría, porque no hay error, solo ausencia de resultado. L14, C04-E2. MUST. |
| `hora_inicio` | time | not null · sin default | CHECK `hora_fin > hora_inicio` | Hora local de inicio de la restricción, p. ej. `05:00`. Se interpreta en el `timezone` de la ciudad, no en UTC. | La infracción solo existe dentro de la franja; sin ella, cualquier reporte del día sería imputable. L14, L13. MUST. |
| `hora_fin` | time | not null · sin default | CHECK `hora_fin > hora_inicio` | Hora local de fin de la restricción, p. ej. `20:00`. El CHECK impide franjas invertidas y, por construcción, franjas que cruzan la medianoche (que exigirían dos filas). | Cierra la ventana horaria. Misma justificación que `hora_inicio`. MUST. |
| `aplica_dias_no_habiles` | boolean | not null default `false` | sin CHECK | `false` (el caso normal y el del seed de Medellín) significa que la restricción NO opera en festivos ni domingos, por lo que el motor debe consultar `dias_no_habiles` antes de imputar. `true` la haría operar siempre. | Es el puente explícito entre esta tabla y `dias_no_habiles`: sin él, un reporte del 8 de diciembre generaría una imputación falsa. C04-E3 siembra los 18 festivos precisamente para este cruce. L03, L14. MUST. |
| `exenciones` | text[] | not null default `'{}'` | sin CHECK de dominio | Etiquetas de vehículos exentos por decreto, p. ej. `{electrico,hibrido}` en Medellín 2026-II. El motor las usa para bajar la confianza o abstenerse cuando la evidencia sugiere un vehículo exento; el default `{}` significa sin exenciones. | Sin ellas, el sistema propondría sancionar vehículos que la propia norma excluye, lo que es un falso positivo con consecuencia jurídica (L03). SHOULD: hoy el pipeline no puede detectar de forma fiable si un carro es eléctrico, así que la columna documenta la exención más de lo que la aplica; eliminarla haría invisible una parte de la norma. |
| `fuente_normativa` | text | not null · sin default | sin CHECK | Decreto que establece la rotación, p. ej. en el seed `PENDIENTE: decreto AMVA/Secretaría de Movilidad de Medellín 2026-II (no usar prensa)`. El prefijo `PENDIENTE` marca explícitamente que la cifra sembrada es un marcador, no la norma. | C04-E2 verifica literalmente que la fuente empiece por `PENDIENTE`, convirtiendo la deuda normativa en un aserto ejecutable en vez de una nota al pie. L03. MUST. |
| `verificado` | boolean | not null default `false` | sin CHECK | `false` mientras la rotación no se haya cotejado con el decreto oficial. Cuando es `false`, el motor de reglas escribe `regla_verificada=false` dentro de `clasificaciones.detalle` y el backoffice muestra la advertencia al validador antes de que decida. | Es la salvaguarda que impide que una rotación tomada de prensa se convierta en sanción: C04-E2 y C10-E2 la verifican, y L22 exige que la decisión final sea humana e informada. MUST. |
| `creado_en` | timestamptz | not null default `now()` | sin constraint · sin índice | Hora del servidor en que la regla se cargó, p. ej. `2026-09-04T00:22:00-05`. La escribe el default en la migración de datos del lote 12; las 10 filas de Medellín 2026-II comparten instante. | Convención transversal de §1 que la v1 omitía aquí (INC-11). Distinta de `vigente_desde`: una cosa es desde cuándo rige la restricción y otra desde cuándo la conoce el sistema, y esa diferencia explica por qué un reporte de agosto se evaluó sin la regla del semestre. SHOULD. |

**Índices**: UNIQUE btree `(ciudad_id, tipo_vehiculo, dia_semana, vigente_desde)` — impide dos reglas contradictorias para el mismo día y semestre. Índice btree `(ciudad_id, vigente_desde, vigente_hasta)` — resuelve la consulta del motor «reglas de esta ciudad vigentes en esta fecha» sin escanear la tabla. PK btree sobre `id`.
**Triggers y funciones que la tocan**: ninguno propio. La lee el motor determinístico `motor-reglas-pico-placa` registrado en `modelos_ia`, que escribe su resultado en `clasificaciones.detalle` con `regla_verificada`; la puebla la migración de datos del lote 12 de forma idempotente (C03-E3).
**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | catálogo público: cualquiera puede consultar el pico y placa vigente |
| I | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'` + migración de datos por semestre |
| U | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'` (cerrar `vigente_hasta`, marcar `verificado`) |
| D | — | — | — | — | — | — | sin política: las reglas históricas explican decisiones ya tomadas |

### 3.2.7 `dias_no_habiles`

**Propósito**: cada fila es una fecha en la que no rige el pico y placa por ser festivo o día no laboral, ya sea a nivel nacional (`ciudad_id` null) o de un municipio concreto. Se siembran por año calendario. Volumen: 18 filas nacionales para 2026 (Ley 51/1983 y calendario litúrgico), más las locales que se agreguen.
**Cubre**: L14 (evaluación correcta de C.14); L03; C04-E3 (MUST ser 18 filas nacionales, MUST incluir 2026-04-02, 2026-04-03 y 2026-12-08, y una fecha nacional repetida MUST fallar); **nivel**: MUST.
**Escribe**: migración de datos del lote 12 (owner) y el administrador · **Lee**: el motor de reglas antes de imputar `C.14`, cuando la regla aplicable tiene `aplica_dias_no_habiles=false` · **Ciclo de vida / retención**: permanente; los festivos de años pasados se conservan porque permiten reevaluar un expediente antiguo con el calendario que regía entonces.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | uuid | not null default `gen_random_uuid()` | PK | Clave sustituta de la fila, p. ej. `d2f8c710-45ab-4e19-9f03-7c2e5b840a16`. La identidad real es el par `(fecha, ciudad_id)`, protegido por el UNIQUE. | Uniformidad con el resto del modelo y referencia corta para logs. MAY: la clave natural `(fecha, ciudad_id)` bastaría; el UUID cuesta 16 bytes en una tabla de decenas de filas, así que el impacto es nulo en ambos sentidos. |
| `fecha` | date | not null · sin default | parte del UNIQUE NULLS NOT DISTINCT `(fecha, ciudad_id)` | Día no hábil concreto, p. ej. `2026-04-03` (Viernes Santo) o `2026-12-08`. Se guarda como fecha civil sin hora porque el festivo cubre el día completo en el huso local de la ciudad. | Es el dato mismo. C04-E3 verifica fechas concretas por valor. MUST. |
| `ciudad_id` | text | null · sin default | FK `ciudades(codigo_dane)` · parte del UNIQUE NULLS NOT DISTINCT | Municipio al que aplica el día no hábil; `null` significa festivo NACIONAL, es decir aplicable a todas las ciudades. Los 18 festivos de 2026 entran con `null`; una fiesta patronal local llevaría su código DANE. | Modelar «nacional» como null evita replicar 18 filas por cada ciudad que se sume al piloto. El UNIQUE con `NULLS NOT DISTINCT` es lo que impide duplicar una fecha nacional, algo que el UNIQUE estándar de Postgres NO haría (dos nulls se considerarían distintos): C04-E3 lo verifica explícitamente. MUST. |
| `descripcion` | text | not null · sin default | sin CHECK | Nombre del día no hábil, p. ej. `Viernes Santo`, `Día de la Independencia` o `Inmaculada Concepción`. Lo escribe la migración de datos. | Permite al validador y al ciudadano entender por qué el motor no imputó pico y placa ese día, lo que sostiene la explicabilidad exigida por L15 y L18. MUST para que la explicación sea legible. |
| `fuente_normativa` | text | **not null** · sin default | sin CHECK | Norma que establece el día no hábil, p. ej. `Ley 51/1983` para los festivos trasladables. Los festivos de cálculo litúrgico (Semana Santa, Corpus Christi) no tienen artículo que fije la fecha exacta de cada año, así que **no** se dejan en null: llevan el marcador `PENDIENTE: fecha por cálculo litúrgico, sin norma que la fije (verificar contra calendario oficial)`, la misma convención de `reglas_pico_placa.fuente_normativa`. | Homogeneización de INC-09: el marcador `PENDIENTE:` hace la deuda consultable (`like 'PENDIENTE:%'`) y verificable por test, cosa que un null no permite distinguir de un olvido de carga. Coherencia con la convención de seeds normativos y con L03. MUST según §8. |
| `verificado` | boolean | **not null** default `false` | sin CHECK | `true` cuando la fecha se validó contra el calendario oficial. En el seed 2026 los 18 festivos nacionales entran con `true` porque se derivan del cálculo del calendario y de la Ley 51/1983, no de una fuente secundaria. | Mantiene el mismo contrato de confianza que el resto de los catálogos normativos. MUST según la convención §8. `not null` por INC-08, igual que las otras tres columnas `verificado` del modelo: un null sería un tercer estado que rompería en silencio el barrido `where not verificado` con el que se audita la deuda normativa. |
| `creado_en` | timestamptz | not null default `now()` | sin constraint · sin índice | Hora del servidor en que la fecha se cargó al calendario, p. ej. `2026-09-04T00:22:00-05`. La escribe el default en la migración de datos del lote 12; los 18 festivos nacionales de 2026 comparten instante. | Convención transversal de §1 que la v1 omitía aquí (INC-11). Permite distinguir el calendario sembrado al inicio del piloto de los festivos locales que se agreguen después, y con ello explicar por qué un reporte antiguo se evaluó como día hábil. SHOULD. |

**Índices**: UNIQUE btree `(fecha, ciudad_id)` con `NULLS NOT DISTINCT` — impide duplicar un festivo nacional y sirve además a la consulta del motor «¿es festivo esta fecha aquí o a nivel nacional?». PK btree sobre `id`.
**Triggers y funciones que la tocan**: ninguno propio. La consulta el motor de reglas de pico y placa cuando `reglas_pico_placa.aplica_dias_no_habiles = false`; la puebla la migración de datos del lote 12 de forma idempotente.
**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | catálogo público |
| I | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'` + migración de datos anual |
| U | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'` |
| D | — | — | — | — | — | — | sin política: el calendario histórico explica decisiones pasadas |

### 3.2.8 `modelos_ia`

**Propósito**: registro único de toda pieza que produce un resultado automático en QTPillo: modelos de visión, OCR, detectores, embeddings, hashes perceptuales y también el motor determinístico de reglas. Cada resultado del pipeline (señal, clasificación, embedding, redacción, etapa) apunta por FK a una fila de aquí, de modo que siempre se puede responder «qué produjo esto y con qué versión». Se crea una fila al incorporar o versionar un componente. Volumen: 9 filas en el piloto.
**Cubre**: L16 (versión del modelo por resultado); L23 (seguridad del modelo); L11; C05-E3 (`licencia='AGPL-3.0'` o un `vlm` sin `prompt_version` MUST fallar), C10-E1, C10-E2; **nivel**: MUST.
**Escribe**: migración de datos `20260904002300_datos_modelos_configuraciones.sql` (owner) y el administrador al registrar una versión nueva · **Lee**: el worker en cada etapa para estampar `modelo_id`; el backoffice y `verificar_expediente()` para explicar el resultado; el equipo legal para auditar licencias · **Ciclo de vida / retención**: permanente. Un modelo retirado se marca `activo=false` y jamás se borra: los expedientes que produjo lo referencian por FK y perderlo destruiría la explicabilidad exigida por L16.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | uuid | not null default `gen_random_uuid()` | PK · referenciado por `clasificaciones`, `senales_antifraude`, `analisis_etapas`, `evidencia_embeddings`, `evidencias` y `vehiculos_reporte` | Identificador de la versión concreta del modelo, p. ej. `7d1e9a44-3c58-4b0f-92a1-5e8c0f3b7d21`. Es lo que se estampa en cada resultado del pipeline. | Seis tablas lo referencian por FK; usar la `clave` textual como PK propagaría un texto largo a millones de filas de resultados. L16. MUST. |
| `clave` | text | not null · sin default | UNIQUE · slug | Identificador legible y estable del componente, p. ej. `vlm-claude-haiku-4-5`, `redaccion-egoblur-gen2`, `motor-reglas-pico-placa`. Es lo que el código del worker usa para buscar el modelo que debe emplear en cada etapa, en vez de cablear un UUID. | Desacopla el código del worker de los UUID generados por la base, de modo que la misma migración funcione en local, staging y producción. SHOULD fuerte: sin ella el worker necesitaría resolver modelos por nombre y versión, que es una clave más frágil. |
| `nombre` | text | not null · sin default | parte del UNIQUE NULLS NOT DISTINCT `(nombre, version, prompt_version)` | Nombre del modelo tal como lo publica su autor, p. ej. `claude-haiku-4-5`, `facebook/dinov2-base` o `EgoBlur Gen2`. Es el identificador con el que un tercero puede ir a buscarlo. | L16 exige poder decir exactamente qué modelo produjo un resultado; `clave` es interna, `nombre` es la referencia externa verificable. MUST. |
| `proveedor` | text | not null · sin default | sin CHECK | Organización responsable del modelo, p. ej. `Anthropic`, `Meta`, `ankandrew` o `QTPillo` para el motor propio. | Necesario para la revisión de licencias y para la nota de terceros del entregable; también documenta a dónde salen los datos cuando el componente es una API externa (relevante para L07). SHOULD: es deducible de `nombre` en muchos casos, pero no en todos. |
| `tipo` | tipo_modelo | not null · sin default | enum {vlm, redaccion, ocr, detector_ia, recaptura, embedding, hash_perceptual, splicing, deteccion_objetos, motor_reglas} · condiciona los CHECK de `prompt_version` y `dimension_embedding` | Función que cumple el componente en el pipeline, p. ej. `vlm` para el clasificador o `embedding` para DINOv2. El worker selecciona por este campo qué modelo usar en cada etapa, y de él dependen dos CHECK condicionales. | Es la columna que hace posible que una sola tabla registre piezas tan distintas como un VLM y un hash perceptual sin perder validación: el CHECK obliga a `prompt_version` solo si es `vlm` y a `dimension_embedding` solo si es `embedding`. C05-E3. MUST. |
| `version` | text | not null · sin default | parte del UNIQUE NULLS NOT DISTINCT `(nombre, version, prompt_version)` | Versión exacta del componente: etiqueta del proveedor (`claude-haiku-4-5`, `gen2`), revisión de Hugging Face, commit de Git o versión pip fijada en el apply. Debe ser un valor que permita reproducir el binario, no una etiqueta suelta como `latest`. | L16 en su formulación literal: «versión del modelo por resultado». Sin ella, «lo clasificó Claude Haiku» no permite reproducir ni impugnar el resultado meses después. MUST. |
| `prompt_version` | text | null · sin default | CHECK: obligatorio si `tipo='vlm'` · parte del UNIQUE NULLS NOT DISTINCT | Versión del prompt con el que se invoca al modelo de lenguaje visual, p. ej. `v1`. Es null para todo componente que no sea `vlm`, porque un detector o un hash no tienen prompt. Cambiar el prompt sin cambiar el modelo produce otra fila. | En un VLM el prompt es parte del sistema tanto como los pesos: dos prompts distintos dan clasificaciones distintas con el mismo modelo. C05-E3 exige que un `vlm` sin `prompt_version` MUST fallar y C10-E1 que el evento de custodia lleve `modelo_id` y `prompt_version`. L16, L23. MUST. |
| `dimension_embedding` | smallint | null · sin default | CHECK: obligatorio si `tipo='embedding'` | Número de dimensiones del vector que produce el modelo, `768` en la v1 (DINOv2-base). Null para cualquier otro tipo. El worker lo coteja contra la columna `vector(768)` de `evidencia_embeddings`. | Es la salvaguarda contra el fallo silencioso de C09-E2: un embedding de dimensión distinta a 768 MUST fallar. Declararla aquí permite cambiar de DINOv2-base a SigLIP2-base (ambos 768) sin migración, tal como decidió D10. MUST. |
| `licencia` | text | not null · sin default | CHECK `licencia <> 'AGPL-3.0'` | Licencia bajo la que se usa el componente, p. ej. `Apache-2.0`, `MIT`, `BSD-2` o `propietaria (API)`. El CHECK bloquea AGPL-3.0 a nivel de base porque el roadmap §3 la excluye por incompatibilidad con la entrega. | Convierte una restricción contractual del reto en un aserto ejecutable en lugar de una nota en un documento. C05-E3 la verifica. MUST. |
| `parametros` | jsonb | not null default `'{}'` | sin esquema `pg_jsonschema` declarado | Hiperparámetros y opciones de invocación del componente, con claves libres según el tipo. Para el VLM típicamente `{"temperature":0,"max_tokens":1024}`; para HNSW/embedding `{"m":16,"ef_construction":64}`; para el detector de recaptura, los umbrales de sus features FFT. El default `{}` significa «valores por defecto del proveedor». | Sin ella, dos corridas con la misma versión de modelo pero distinta temperatura serían indistinguibles en el expediente, lo que rompe la reproducibilidad que persigue L16. SHOULD: al no tener esquema declarado, su contenido no está validado y su valor depende de la disciplina del worker; es la columna más «blanda» de la tabla. |
| `activo` | boolean | not null default `true` | sin CHECK | `false` retira el componente del pipeline sin borrar la fila; los resultados que produjo siguen apuntando a ella. Solo lo cambia un administrador o una migración. | Es el mecanismo de baja que hace innecesario el DELETE, que destruiría la trazabilidad de L16. SHOULD: hoy la selección del worker es por `clave`, así que la columna documenta la intención más de lo que la impone; eliminarla obligaría a borrar filas para retirar un modelo. |
| `creado_en` | timestamptz | not null default `now()` | sin constraint · sin índice | Hora del servidor en que se registró esta versión del componente, p. ej. `2026-09-04T00:23:00-05`. La escribe el default en la migración de datos del lote 13 o el administrador al dar de alta una versión nueva; no cambia. | Convención transversal de §1 que la v1 omitía aquí (INC-11). Es el eje temporal de L16: permite ordenar el historial de versiones y responder «¿qué modelos estaban registrados el día de esta corrida?» sin recorrer las migraciones. SHOULD. |

**Índices**: UNIQUE btree sobre `clave`, que es como el worker resuelve el modelo de cada etapa. UNIQUE btree con `NULLS NOT DISTINCT` sobre `(nombre, version, prompt_version)` — impide registrar dos veces la misma terna y, gracias a `NULLS NOT DISTINCT`, también impide duplicar componentes sin prompt (donde el UNIQUE estándar dejaría pasar los nulls). PK btree sobre `id`, destino de seis FK.
**Triggers y funciones que la tocan**: ninguno propio; las restricciones condicionales por tipo son CHECK, no triggers. La puebla la migración de datos del lote 13 con las 9 filas de §8.4 de forma idempotente, y el test `12_seeds_normativos.sql` verifica que ninguna sea AGPL.
**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | catálogo público: la explicabilidad de L16 llega hasta el ciudadano y el verificador anónimo |
| I | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'` + migración de datos |
| U | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'` (retirar un modelo, corregir licencia) |
| D | — | — | — | — | — | — | sin política: seis tablas de resultados dependen de la fila por FK |

### 3.2.9 `configuraciones`

**Propósito**: cada fila es una versión inmutable de un bloque de parámetros de operación (umbrales del score, pesos de las señales antifraude, límites de captura de la PWA, definición del pipeline). Publicar una versión nueva no edita la anterior: inserta una fila y cierra la anterior con `vigente_hasta`. Se crea una fila cada vez que se ajusta un umbral o un peso. Volumen: 4 filas en la v1 (una por clave), más una por cada ajuste posterior.
**Cubre**: L12 (umbral versionado); L16; L11; C05-E1 (pesos que no suman 1,00 MUST fallar y publicar v2 MUST cerrar v1), C05-E2 (`update … set valor` MUST fallar), C09-E1, C01-E3 (una sesión anónima MUST recibir 0 filas); **nivel**: MUST.
**Escribe**: migración de datos del lote 13 (owner) y el administrador al publicar una versión · **Lee**: el worker vía `config_vigente(p_clave)` al calcular el score y al aplicar límites; `scores` guarda por FK la versión exacta que usó; la PWA lee `limites_captura` · **Ciclo de vida / retención**: permanente e inmutable. Una versión antigua no se borra jamás, porque los `scores` calculados con ella la referencian por FK y sin ella el score dejaría de ser reproducible.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | uuid | not null default `gen_random_uuid()` | PK · referenciado por `scores.configuracion_pesos_id` y `scores.configuracion_umbrales_id` | Identificador de esta versión concreta del bloque de parámetros, p. ej. `b3c7f012-6a89-4d55-8e17-4f0b2d9c6a83`. Cada `scores` guarda dos de estos ids: el de los pesos y el de los umbrales que realmente usó. | Es lo que hace reproducible un score meses después: sin la referencia a la versión exacta, recalcular con los parámetros de hoy daría otro número y el expediente sería indefendible. L12, C09-E1. MUST. |
| `clave` | text | not null · sin default | **(v3)** CHECK `clave in ('umbrales_score','pesos_senales','umbrales_senales','limites_captura','pipeline')` · parte del UNIQUE `(clave, version)` y del índice único parcial | Nombre del bloque de parámetros. **La v3 amplía el CHECK a cinco valores** añadiendo `umbrales_senales` (§15.7), que guarda los parámetros de normalización, el umbral operativo y la regla de veto de cada señal, producidos por una corrida de `calibraciones`. El CHECK original lo restringía a cuatro: `umbrales_score` (corte de descarte y de aceptación), `pesos_senales` (peso de cada señal en el score), `limites_captura` (tamaño, resolución, número y MIME de las fotos) y `pipeline` (orden de etapas y umbrales de duplicado). | Cerrar el dominio a cuatro claves impide que la tabla degenere en un almacén de propósito general sin validación; cada clave tiene además su propio esquema JSON. Es el argumento de `config_vigente()`. MUST. |
| `version` | integer | not null · sin default | UNIQUE `(clave, version)` | Número secuencial de la versión dentro de la clave, empezando en `1`. Se incrementa manualmente al publicar; el UNIQUE impide reutilizar un número ya publicado. | Da un identificador humano corto («los pesos v3») para hablar de una configuración en un acta o en un incidente. SHOULD: la identidad técnica la da `id` y la vigencia la da `vigente_hasta`; sin `version` la conversación operativa se volvería más incómoda pero nada se rompería. |
| `valor` | jsonb | not null · sin default | CHECK por clave con `pg_jsonschema` · para `pesos_senales`, trigger que valida suma = 1,00 | Contenido del bloque. Para `umbrales_score`: `{"umbral_bajo":40,"umbral_alto":70}`. Para `pesos_senales`: doce claves de señal con su peso, p. ej. `{"moire_fft":0.15,"ia_generada_prob":0.15,"phash_dup":0.10,…}`, cuya suma debe ser exactamente 1,00. Para `limites_captura`: `{"max_bytes":1572864,"max_px_lado":2048,"max_fotos":3,"mime":[…]}`. Para `pipeline`: `{"version":"v1","etapas":[…],"near_dup_umbral":0.92,"phash_hamming_max":6}`. | Es el parámetro en sí. Usar JSONB con esquema por clave permite cuatro formas distintas en una tabla sin renunciar a la validación: C05-E1 exige que una v2 con pesos que suman 0,95 MUST fallar. L11, L12. MUST. |
| `descripcion` | text | null · sin default | sin CHECK | Nota humana sobre por qué se publicó esta versión, p. ej. `sube umbral_alto a 75 tras 40 falsos positivos de la semana 3`. La escribe quien publica. | Es la memoria de por qué el sistema está calibrado así, dato que ningún log recupera. MAY: si se elimina, la calibración sigue siendo reproducible pero deja de ser explicable, y el equipo repite discusiones ya cerradas. |
| `vigente_desde` | timestamptz | not null default `now()` | sin constraint | Instante desde el cual esta versión es la que rige, p. ej. `2026-09-03T18:20:00-05`. Lo fija el default al insertar. | Ordena el histórico y permite responder «¿qué umbral regía cuando se calculó este score?» incluso sin recorrer las FK. SHOULD: la respuesta autoritativa es la FK que guarda `scores`, así que esta columna es la vista cronológica de la misma verdad. |
| `vigente_hasta` | timestamptz | null · sin default | índice único parcial `(clave) where vigente_hasta is null` | `null` = versión vigente ahora; una fecha = cerrada al publicar la siguiente. Es la ÚNICA columna que el trigger de inmutabilidad permite actualizar. El índice parcial sobre `clave` garantiza a lo sumo una versión abierta por clave. | Materializa en la base la regla «una sola configuración vigente por clave», que es lo que hace determinista a `config_vigente()`. C05-E1 y C05-E2 dependen de ella. L12. MUST. |
| `creado_por` | uuid | null · sin default | FK `auth.users(id)` | Cuenta del administrador que publicó la versión, p. ej. el UUID de quien subió el umbral. Es nullable porque las versiones sembradas por migración no tienen usuario detrás. | L21 (audit log: cada decisión con quién) aplicado a una decisión de calibración, que puede alterar el resultado de miles de reportes. SHOULD: el rastro también queda en `auditoria_log`, pero aquí vive junto al parámetro que cambió y sobrevive a la purga del log a 365 días. |

**Índices**: índice ÚNICO PARCIAL sobre `(clave) WHERE vigente_hasta is null` — impone «una sola versión vigente por clave» y es el índice que usa `config_vigente()`. UNIQUE btree `(clave, version)` para el histórico. PK btree sobre `id`, destino de las dos FK desde `scores`.
**Triggers y funciones que la tocan**: trigger de inmutabilidad de `configuraciones` (lote 02, BEFORE UPDATE) → aborta cualquier UPDATE que toque una columna distinta de `vigente_hasta` (C05-E2); trigger de suma de pesos (lote 02) → aborta si la suma de `valor` para `clave='pesos_senales'` no es exactamente 1,00 (C05-E1); `config_vigente(p_clave text) returns configuraciones` STABLE → devuelve la fila vigente y es la única puerta de lectura del worker (GRANT a `authenticated` no anónimo y a `qtpillo_worker`).
**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | ✔ con `not app_es_anonimo()` | — | ✔ | ✔ | ✔ | — | los umbrales y pesos son información sensible frente al fraude: una sesión anónima no los ve (C01-E3) y el público sin sesión tampoco |
| I | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'` + migración de datos |
| U | — | — | — | ✔ solo `vigente_hasta` | — | — | política de administrador restringida por el trigger de inmutabilidad |
| D | — | — | — | — | — | — | sin política: los `scores` calculados con esta versión la referencian por FK |

### 3.2.10 `politicas_retencion`

**Propósito**: cada fila es una regla de ciclo de vida de un tipo de dato: cuántos días se conserva, desde qué evento se cuenta el plazo, qué acción se ejecuta al vencer y con qué base legal. El job diario `ejecutar_retencion()` recorre estas filas y actúa; los plazos se cambian editando la tabla, sin migración de esquema. Volumen: 5 filas fijas (`evidencia_original`, `expediente`, `pii_perfil`, `auditoria_ip_ua`, `reporte_descartado`).
**Cubre**: L06 (retención y borrado automático); L05; L07; C13-E1 (a los 91 días MUST emitirse `retencion_solicitada` y fijarse `purgado_en`), C13-E2 (a los 366 días MUST quedar `purgado`); **nivel**: MUST.
**Escribe**: migración de datos del lote 10 (owner) y el administrador al ajustar un plazo · **Lee**: `ejecutar_retencion()` en cada corrida del job `retencion_diaria`; los eventos `retencion_*` de `custodia_eventos` la referencian para dejar constancia de bajo qué política se borró · **Ciclo de vida / retención**: permanente; es la tabla que gobierna la retención de las demás y ella misma no se purga. Desactivar una política es `activa=false`, nunca DELETE, porque los eventos de custodia ya emitidos la citan.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | uuid | not null default `gen_random_uuid()` | PK · referenciado desde los eventos `retencion_*` de `custodia_eventos` | Identificador de la política, p. ej. `f4a0d3e7-51b2-4c9d-8a76-0d3e91c4b258`. Es lo que el evento de custodia guarda para probar bajo qué regla se borró una evidencia. | Sin esta referencia, un evento `retencion_evidencia_borrada` diría «se borró» pero no «por esta política, con estos días y esta base legal», que es justo lo que L06 exige poder demostrar. MUST. |
| `clave` | text | not null · sin default | UNIQUE | Nombre estable de la política que el código de `ejecutar_retencion()` usa para ramificar: `evidencia_original`, `expediente`, `pii_perfil`, `auditoria_ip_ua`, `reporte_descartado`. El UNIQUE impide dos políticas con el mismo nombre. | La función de retención implementa una rama por clave, así que este valor es contrato entre la tabla y el código. MUST. |
| `tipo_dato` | text | not null · sin default | sin CHECK | Descripción en lenguaje natural de qué se ve afectado, p. ej. `objeto Storage original`, `reporte + derivados + contexto + placa`, `ip / user_agent de auditoria_log`. Es lo que se muestra en la política de privacidad y en el aviso al ciudadano. | Traduce una regla técnica a algo que una persona (o un ente de control) puede leer y auditar, que es el fin de L06. SHOULD: el comportamiento real lo determinan `clave` y `accion`; esta columna es documentación viva y no ejecutable. |
| `dias` | integer | not null · sin default | CHECK `dias > 0` | Plazo de conservación en días contados desde `desde_evento`, p. ej. `90` para el original, `365` para el expediente, `30` para el alias del perfil. Marcados `[DEFAULT]` en el seed porque el equipo aún debe confirmarlos con asesoría jurídica. | Es el parámetro operativo de L06. Vivir en una fila y no en el código permite ajustar el plazo sin migración cuando llegue el criterio legal definitivo, que el propio documento reconoce como pendiente. C13-E1 y C13-E2 lo prueban con los defaults. MUST. |
| `desde_evento` | text | not null · sin default | CHECK `desde_evento in ('decision_final','ultimo_reporte_cerrado','creado','estado_cambiado')` | Ancla temporal desde la que se cuentan los días. `decision_final` usa `reportes.decision_final_en` (originales y expedientes), `ultimo_reporte_cerrado` aplica al alias del perfil, `creado` a las filas de auditoría y `estado_cambiado` a los reportes descartados. El CHECK cierra el dominio a esos cuatro. | Sin el ancla, «90 días» es ambiguo: ¿desde la captura, desde la decisión o desde hoy? La diferencia entre esas opciones es meses de conservación indebida o borrado prematuro. C13-E1 cuenta desde `decision_final`. L06. MUST. |
| `accion` | accion_retencion | not null · sin default | enum {borrar_objeto, anonimizar, purgar_reporte, borrar_filas} | Qué hace el job al vencer el plazo: `borrar_objeto` elimina el archivo de Storage vía la API con `pg_net`, `anonimizar` pone a null los campos de PII, `purgar_reporte` lleva el reporte a `purgado` vaciando placa, descripción y contexto, y `borrar_filas` elimina registros completos (solo en auditoría). | Es lo que hace ejecutable la política en vez de declarativa, y distingue anonimizar de borrar, distinción que L06 y L07 tratan como diferentes. Nótese que ninguna acción toca `custodia_eventos`: C13-E1 exige que la cadena siga íntegra después de purgar. MUST. |
| `base_legal` | text | not null · sin default | sin CHECK | Norma que sustenta el plazo, p. ej. `Ley 1581/2012 art. 4 lit. g (finalidad/temporalidad) [DEFAULT: a confirmar por el equipo]` o `caducidad del comparendo (Ley 769/2002 art. 161)`. El marcador `[DEFAULT]` señala que la cita aún no fue validada jurídicamente. | Borrar datos personales sin base legal expresa es tan reprochable como conservarlos de más; L06 exige que el ciclo sea *legal*, no solo automático. El marcador `[DEFAULT]` deja la deuda a la vista en lugar de esconderla. MUST. |
| `activa` | boolean | not null default `true` | sin CHECK | `false` suspende la política sin borrarla; `ejecutar_retencion()` solo recorre las activas. Sirve para congelar la purga durante una investigación o una auditoría (retención legal por litigio). | Es la única forma de detener un borrado automático sin desplegar código, y su ausencia obligaría a borrar la fila, lo que dejaría huérfanos los eventos de custodia que la citan. SHOULD fuerte: ningún escenario de la spec la ejercita, pero es el freno de emergencia de un proceso destructivo e irreversible. |
| `creado_en` | timestamptz | not null default `now()` | sin constraint · sin índice | Hora del servidor en que la política se dio de alta, p. ej. `2026-09-04T00:20:00-05`. La escribe el default en la migración de datos del lote 10; las cinco políticas del piloto comparten instante. | Convención transversal de §1 que la v1 omitía aquí (INC-11). Junto con `actualizado_en` permite reconstruir la historia completa de una regla que destruye datos: desde cuándo existe y cuándo se le tocó el plazo. SHOULD. |
| `actualizado_en` | timestamptz | **not null default `now()`** (declaración explícita, INC-11) | lo reescribe el trigger genérico `set_actualizado_en` en cada UPDATE | Hora del último cambio de la política, p. ej. `2026-11-02T10:41:00-05`. Nace igual a `creado_en` gracias al default y solo se mueve cuando un administrador ajusta `dias`, `accion`, `base_legal` o `activa`. Responde a «¿cuándo y por tanto bajo qué plazo se borró aquello?» cuando alguien ajustó los días a mitad de camino. | L21 aplicado a una decisión que destruye datos: si alguien baja el plazo de 365 a 30 días, debe quedar cuándo. Declararla `not null default now()` (y no dejarla sin tipo, como en la v1) evita que una fila sembrada por migración quede con `actualizado_en` nulo y se salte los filtros por fecha del panel de auditoría. SHOULD. |

**Índices**: UNIQUE btree sobre `clave`, que es como `ejecutar_retencion()` localiza cada política. PK btree sobre `id`. No hacen falta más: la tabla tiene cinco filas.
**Triggers y funciones que la tocan**: `set_actualizado_en()` (BEFORE UPDATE) → fija `actualizado_en`; `ejecutar_retencion(p_simular boolean)` SECURITY DEFINER, invocada por los jobs `pg_cron` `retencion_diaria` y `retencion_reconciliar` → recorre las políticas activas y ejecuta la acción de cada una, emitiendo los eventos `retencion_solicitada`, `retencion_evidencia_borrada`, `retencion_datos_anonimizados` y `reporte_purgado`; `reconciliar_retencion()` → confirma con la respuesta de Storage y fija `evidencias.purgado_en`.
**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | ✔ con `not app_es_anonimo()` | — | ✔ | ✔ | ✔ | — | igual que `configuraciones`: visible para cuentas reales y roles de servicio, no para sesiones anónimas ni para el público sin sesión |
| I | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'` + migración de datos del lote 10 |
| U | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'`; §7 marca `U c` para la pareja `configuraciones` / `politicas_retencion` sin especificar aquí qué columnas se restringen (ver INC-13 en §13) |
| D | — | — | — | — | — | — | sin política: los eventos `retencion_*` ya emitidos citan la política por id |


## 3.3 Núcleo: reporte, evidencias, sellos (C06, C07 · L08 L10 L20 L04 L18)

Las tres tablas de esta sección son el corazón probatorio del modelo: `reportes` es la raíz del agregado (un acto probatorio con su consentimiento), `evidencias` guarda el archivo original write-once más sus derivadas, y `sellos_tiempo` ancla los hashes en un tercero de confianza. Todo lo que las toca está diseñado alrededor de tres invariantes: **la hora la pone el servidor** (L10), **el original no se modifica ni se borra** (L08) y **escribir primero, analizar después** (L20).

### 3.3.1 `reportes`

**Propósito**: cada fila es un acto probatorio ciudadano: una denuncia con su ubicación, su consentimiento informado y su estado en el ciclo de vida (recibido → análisis → revisión humana → decisión → retención). Se crea exclusivamente dentro de `crear_reporte()`, en la misma transacción que sus evidencias y su encolado; nunca por INSERT directo. Se espera 1 fila por captura ciudadana; es la raíz a la que cuelgan 1..3 `evidencias`, N `analisis`, N `custodia_eventos` y a lo sumo 1 `contexto_reporte`.

**Cubre**: L04 consentimiento con hash y hora del servidor; L07 minimización (sin UA completo, sin datos personales del denunciante); L08 huella del acto; L10 `recibido_en` no escribible por el cliente; L13 coherencia (ubicación y hora que alimentan `contexto_reporte`); L17 baja fricción (casi todo es opcional); L18 estado legible por su autor; L20 write-first transaccional; C02-E1/E2, C04-E1, C06-E1/E3, C11-E1/E2, C13-E2, C14-E1/E2; **nivel**: MUST.

**Escribe**: `crear_reporte()` (ciudadano, SECURITY INVOKER) + trigger `reportes_antes_insert` en el INSERT; `W` (worker) en las transiciones de pipeline y los punteros `score_vigente_id` / `clasificacion_vigente_id` / `duplicado_de`; trigger `decisiones_aplicar` (SECURITY DEFINER) en la decisión humana; `ejecutar_retencion()` en la purga · **Lee**: el autor (RLS `propio`, vista `v_mis_reportes`), `V`/`A` en el backoffice, `W` durante el análisis, `verificar_expediente()` para el público (proyección sin PII) · **Ciclo de vida / retención**: `decision_final_en` es el ancla; a los 90 días se purgan los objetos originales (la fila sigue), a los 365 días la política `expediente` pone `estado = 'purgado'`, fija `purgado_en`, anula `descripcion_ciudadano`, borra `contexto_reporte`, anula `vehiculos_reporte.placa` y redondea `ubicacion` a 3 decimales (≈ 100 m). La fila **nunca** se borra: `custodia_eventos` y los hashes deben sobrevivir a la purga.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | uuid | not null · default `gen_random_uuid()` | PK · referenciada por `evidencias`, `analisis`, `custodia_eventos`, `sellos_tiempo`, `decisiones`, `auditoria_log` | Identificador opaco del reporte. **Lo aporta el cliente** (D11 / INC-02): la PWA genera un uuid v4 en el dispositivo, lo usa como segundo segmento de la ruta al subir cada binario a Storage y lo pasa como primer parámetro de `crear_reporte(p_reporte_id …)`, que lo inserta explícitamente. El `default gen_random_uuid()` se conserva solo como **respaldo** para un INSERT interno que no lo indique; en el camino normal nunca se usa. Es el segundo segmento de la ruta en Storage (`<uid>/<reporte_id>/<evidencia_id>.jpg`) y la clave de partición lógica de la cadena de custodia. Ejemplo: `3f2a…-9c1e`. | Raíz del agregado (T1-A). UUID y no serial para que la ruta de Storage y las URLs no revelen volumen ni orden de llegada (L07). Que lo genere el cliente es lo que permite subir primero y registrar después con **una sola llamada** (P2, L20), lo que hace cierta la restricción de formato de `evidencias.ruta_storage`, y lo que exige la **cola offline** de la PWA: sin un id previo no se puede encolar un reporte capturado sin red. La PK protege el caso adverso: si un cliente intentara reutilizar un id ajeno, el INSERT falla por clave duplicada. MUST. |
| `autor_id` | uuid | not null · default `auth.uid()` | FK `auth.users(id)` · trigger `reportes_antes_insert` fuerza `= auth.uid()` en INSERT · índice `(autor_id, creado_en desc)` | Dueño del reporte, incluidos los usuarios de Auth anónima (`is_anonymous = true`). Lo impone el trigger a partir del JWT, no del payload: aunque la PWA envíe otro uuid, se sobrescribe. Es el predicado `propio` de toda la RLS del ciudadano y el primer segmento de la ruta en Storage. | Sin él no hay RLS del autor (L02) ni retroalimentación de estado (L18), y la política INSERT de Storage (`(storage.foldername(name))[1] = auth.uid()::text`) quedaría sin contraparte en la tabla. MUST. |
| `numero_expediente` | text | null | UNIQUE · CHECK `~ '^QTP-[0-9]{4}-[0-9]{6}$'` · índice único `(numero_expediente)` | Identificador público y citable del expediente, del tipo `QTP-2026-000001`. Null hasta que el reporte entra en `en_revision`; ahí `asignar_numero_expediente()` lo compone con el año en `America/Bogota` y `nextval('numero_expediente_seq')`. Inmutable después (el trigger aborta cualquier cambio). Es el único argumento de `verificar_expediente()` y lo que codifica el QR. | Es la clave de la verificación pública sin PII (C12-E3) y de la trazabilidad del debido proceso (L03). Null antes de `en_revision` para no numerar lo que la IA descarta. MUST (C14-E2). |
| `estado` | estado_reporte | not null · default `'recibido'` | trigger `reportes_transicion_estado` (§4.2) · índice parcial `(estado) where estado in ('recibido','en_analisis','en_revision','error_analisis')` | Posición en la máquina de estados: `recibido`, `en_analisis`, `error_analisis`, `descartado`, `en_revision`, `aprobado`, `rechazado`, `devuelto`, `duplicado`, `purgado`. Lo escribe `W` en las transiciones de pipeline, el trigger `decisiones_aplicar` en las de decisión humana y `ejecutar_retencion()` al purgar. Ninguna transición fuera de §4.2 es posible: aborta con `transicion_no_permitida: % -> %`. | Materializa L22 (la IA nunca sanciona: `aprobado`/`rechazado` solo son alcanzables desde el trigger de `decisiones`) y L18 (lo que el autor ve). Es también el filtro de la bandeja del validador. MUST. |
| `estado_cambiado_en` | timestamptz | not null · default `now()` | actualizado por `reportes_transicion_estado` en cada cambio | Marca de tiempo del último cambio de `estado`, siempre del servidor. Distinta de `actualizado_en`: esta solo se mueve cuando cambia el estado, no cuando el worker escribe un puntero. Sirve para medir permanencia por estado (cuánto lleva un caso en la bandeja del validador). | Métrica de tiempo de procesamiento y detección de casos estancados sin tener que recorrer `custodia_eventos`. SHOULD: se podría derivar del último evento `estado_cambiado` de la cadena, pero a costa de un scan por reporte en cada listado del backoffice. |
| `recibido_en` | timestamptz | not null · default `now()` | trigger `reportes_antes_insert` la sobrescribe con `now()` en INSERT · índice `(ciudad_id, recibido_en desc)` | **Hora autoritativa del servidor**: el instante en que la base aceptó el reporte. El trigger la reescribe siempre, así que un cliente que envíe `recibido_en` en el payload es ignorado en silencio (escenario C06-E3). Es la única hora admisible como prueba y la que se expone —truncada al minuto— en `verificar_expediente()`. Ejemplo: `2026-09-03 14:22:07.481-05`. | L10 literal: "fecha y hora confiables, desde el servidor". Sin esta columna el timestamp probatorio dependería del reloj del dispositivo, que es falsificable. MUST. |
| `capturado_en` | timestamptz | null | sin CHECK; **informativa**, nunca probatoria | **Hora declarada por el dispositivo** (EXIF o reloj del navegador) en que se tomó la foto. La envía el ciudadano en `crear_reporte(p_capturado_en)` y se guarda tal cual, sin corregir. Puede estar adelantada, atrasada, en otra zona o directamente falsificada; el worker la contrasta con `recibido_en`, con el EXIF y con el clima/sol de `contexto_reporte` para producir señales de la familia `gps_hora`. | Insumo de coherencia temporal (L13) y de las señales antifraude (L11): la discrepancia `capturado_en` vs `recibido_en` es una de las señales más baratas. MAY como dato mostrable, pero si se elimina se pierde una señal antifraude y la posibilidad de detectar fotos reutilizadas días después. |
| `ubicacion` | geography(Point,4326) | not null | índice GiST `reportes_ubicacion_gix` · geofence `ST_Contains` contra `ciudades.limite` | **Ubicación declarada** por el GPS del dispositivo en el momento del reporte, en WGS-84. La escribe `crear_reporte(p_ubicacion jsonb {lat,lng})`. Es obligatoria: sin punto no hay jurisdicción ni contexto. Al purgar el expediente se redondea a 3 decimales (≈ 100 m) en lugar de anularse, para conservar utilidad estadística sin señalar un domicilio. Ejemplo: `POINT(-75.5636 6.2518)`. | Base de la jurisdicción (C04-E1), del contexto ambiental (L13) y del dedup espacial `ST_DWithin`. `geography` y no `geometry` para que las distancias salgan en metros sin proyectar. MUST. |
| `precision_gps_m` | numeric(7,1) | null | CHECK `>= 0` | Radio de incertidumbre del fix GPS que reporta el navegador (`coords.accuracy`), en **metros**. Lo envía el ciudadano. Un valor de 8,0 es un fix de calle; 2000,0 delata una posición derivada de IP o wifi, incompatible con "yo estaba ahí". Null cuando el dispositivo no lo expone. | Señal antifraude de bajo costo (familia `gps_hora`) y criterio para no aplicar reglas de pico y placa con una posición basura. SHOULD: sin ella la ubicación se trataría como exacta, lo que sobreestima la evidencia. |
| `latitud` | double precision | generated stored `ST_Y(ubicacion::geometry)` | derivada; no escribible | Latitud en grados decimales extraída de `ubicacion`. La calcula Postgres al escribir la fila; ningún rol puede fijarla y por construcción no puede desincronizarse del punto. Existe para que la PWA, las vistas y el export CSV lean un número sin depender de PostGIS. Ejemplo: `6.2518`. | Conveniencia de lectura y de contrato (los clientes JSON no hablan WKB). MAY: eliminándola no se pierde ninguna garantía, solo hay que llamar `ST_Y` en cada consumidor; el costo es ~8 bytes por fila. |
| `longitud` | double precision | generated stored `ST_X(ubicacion::geometry)` | derivada; no escribible | Longitud en grados decimales extraída de `ubicacion`, con las mismas reglas que `latitud`. Se recalcula sola cuando la retención redondea el punto, así que nunca queda una coordenada más precisa que el original purgado. Ejemplo: `-75.5636`. | Misma justificación que `latitud`. MAY: pura ergonomía de lectura; su valor real es que la redacción por retención se propaga automáticamente y no queda PII de ubicación en una columna olvidada. |
| `ciudad_id` | text | null | FK `ciudades(codigo_dane)` · lo resuelve `reportes_antes_insert` con `ST_Contains` sobre `ciudades.limite` (INC-16: no hay trigger `reportes_asignar_ciudad` separado) · índice `(ciudad_id, recibido_en desc)` | **Ubicación derivada, no declarada**: código DANE del municipio cuyo polígono contiene el punto, calculado por el servidor en el INSERT (`05001` = Medellín). Null si el punto cae fuera de toda ciudad activa, que es la forma de decir "fuera de jurisdicción" sin rechazar el reporte. El worker puede recalcularlo (está en su lista de columnas actualizables). | Habilita el motor de pico y placa (L14 · C.14), la bandeja por ciudad del validador y la métrica territorial. Derivarlo en el servidor y no aceptarlo del cliente evita que alguien "elija" jurisdicción. MUST (C04-E1). |
| `tap_x` | numeric(5,4) | null | CHECK `0..1` | Coordenada **horizontal normalizada** del toque con que el ciudadano señaló el vehículo infractor sobre la foto (0 = borde izquierdo, 1 = borde derecho). La envía la PWA en `p_tap`. Normalizada para que sobreviva a cualquier reescalado de la imagen. Ejemplo: `0.4820`. | Desambigua cuál de los vehículos detectados es el objetivo (`vehiculos_reporte.es_objetivo`) cuando hay varios en cuadro, mejorando OCR y clasificación (L15). SHOULD: sin ella el worker adivina por área o centralidad y sube la tasa de objetivo equivocado. |
| `tap_y` | numeric(5,4) | null | CHECK `0..1` | Coordenada **vertical normalizada** del mismo toque (0 = borde superior, 1 = borde inferior). Se guarda separada de `tap_x` para poder compararla con los `bbox` normalizados de `evidencias.detecciones` sin desempaquetar JSON. Ejemplo: `0.6135`. | Idéntica a `tap_x`: juntas forman el punto de interés. SHOULD; eliminando ambas se pierde la señal humana de "cuál es el carro", que es gratis de capturar y cara de inferir. |
| `tipo_vehiculo_declarado` | tipo_vehiculo | null | enum `carro`, `moto`, `taxi`, `bus`, `camion`, `bicicleta`, `otro` | Tipo de vehículo que **dice** el ciudadano, sin validar. Se guarda aparte de `vehiculos_reporte.tipo_vehiculo` (el que infiere el detector) precisamente para poder contrastarlos: un "moto" declarado sobre una detección de camión es señal de reporte descuidado o malicioso. | Insumo de las reglas de pico y placa (carro vs moto cambian el dígito y el horario) y control de calidad del reporte. MAY: el detector puede inferirlo; si se elimina, se pierde el contraste declarado-vs-detectado y sube la fricción cero que pedía L17. |
| `descripcion_ciudadano` | text | null | CHECK `length <= 500` | Texto libre opcional del denunciante ("lleva 20 minutos bloqueando la rampa"). Es **campo de riesgo**: puede contener PII de terceros, por eso está prohibido en la cadena de custodia (`custodia_payload_valido` veta la clave `descripcion`), no aparece en `verificar_expediente()` y la retención lo anula al purgar el expediente. El tope de 500 caracteres acota el riesgo y el almacenamiento. | Contexto humano que la imagen no captura, útil para el validador (L22). MAY: el expediente es válido sin él. Si se conserva, exige la disciplina de purga y de exclusión de la cadena que ya está codificada. |
| `aviso_legal_id` | uuid | not null | FK `avisos_legales(id)` | Versión exacta del aviso Ley 1581/2012 que se le mostró al ciudadano al reportar. Lo envía la PWA (que acaba de renderizar ese aviso) y el trigger valida que sea el vigente. Permite reconstruir, años después, el texto literal que la persona aceptó. | L04: el consentimiento no es un booleano, es "aceptó **este** texto". Sin la FK, cambiar el aviso reescribiría retroactivamente lo que todos consintieron. MUST (C02-E1). |
| `consentimiento_hash` | text | not null | trigger valida `= avisos_legales.sha256` del aviso vigente | SHA-256 hex (64 chars) del `contenido_md` del aviso, **calculado en el cliente** y verificado en el servidor contra la columna generada `avisos_legales.sha256`. Si no coincide, `crear_reporte` aborta y no queda escrito nada: ni reporte, ni evidencias, ni mensaje en la cola (C02-E2). Es la prueba de que la PWA mostró el texto íntegro y no una versión recortada. | Convierte el consentimiento en verificable y no repudiable (L04) en vez de declarativo. Redundante con `aviso_legal_id` solo en apariencia: el id dice cuál, el hash dice que el contenido no fue alterado en tránsito. MUST. |
| `consentimiento_en` | timestamptz | not null · default `now()` | fijada por `reportes_antes_insert` (hora del servidor) | Instante en que se registró la aceptación, siempre del servidor (el trigger la reescribe igual que `recibido_en`). Se guarda separada de `recibido_en` porque conceptualmente son hechos distintos, aunque en el flujo actual coincidan en la misma transacción. | Requisito probatorio de L04 + L10: la fecha del consentimiento debe ser tan confiable como la del reporte. SHOULD: hoy es igual a `recibido_en`, pero separarlas permite un futuro consentimiento previo a la captura sin migrar datos. |
| `cliente_version` | text | null | CHECK `length <= 40` | Versión de la PWA que originó el reporte, con formato corto tipo `pwa-1.4.2+build.87`. **Deliberadamente no es el User-Agent**: nada de modelo de teléfono, sistema operativo ni build del navegador, que serían huella digital del denunciante. | L07 minimización con utilidad operativa: permite atribuir un lote de reportes malformados a una versión concreta y decidir un rollback. MAY: se puede vivir sin ella; el límite de 40 caracteres es la salvaguarda que impide que alguien meta el UA completo. |
| `duplicado_de` | uuid | null | FK `reportes(id)` · CHECK `<> id` · índice parcial `(duplicado_de) where duplicado_de is not null` | Apunta al reporte original cuando este resultó ser una repetición (misma escena, mismo instante, otro envío). Lo escribe `W` al pasar el reporte a `duplicado`, o el trigger `decisiones_aplicar` cuando un validador ejecuta `marcar_duplicado`. El CHECK impide la autorreferencia; el índice parcial sirve para contar racimos de duplicados. | Cierra el ciclo de la señal de duplicado (L11) sin borrar el reporte repetido, que sigue siendo evidencia de comportamiento. MUST para la trazabilidad del descarte: un caso cerrado como duplicado debe decir duplicado **de qué**. |
| `score_vigente_id` | uuid | null | FK `scores(id)` (ALTER en el lote 04) | Puntero al `scores` que actualmente representa al reporte, entre los N que pueden existir si hubo reanálisis. Lo fija `W` al terminar el análisis. Evita que el backoffice tenga que hacer `order by creado_en desc limit 1` sobre `scores` en cada listado. | Desnormalización consciente por rendimiento de la bandeja y coherencia de lectura (todos ven el mismo score). SHOULD: es derivable, pero eliminarlo obliga a una subconsulta correlacionada en cada fila de la bandeja del validador. |
| `clasificacion_vigente_id` | uuid | null | FK `clasificaciones(id)` (lote 04) | Puntero a la clasificación que rige: la del VLM mientras el caso está en revisión, y la de `fuente='humano'` que crea `decisiones_aplicar` en cuanto un validador aprueba. Es lo que se muestra como "infracción del expediente". | Hace explícito quién tiene la última palabra (L22): tras la decisión humana, el puntero deja de apuntar a la IA. MUST para que el expediente exhiba una sola clasificación no ambigua. |
| `decision_final_en` | timestamptz | null | la fijan **tres** caminos, todos del servidor · **ancla de retención** | Instante en que el caso quedó cerrado. Se fija en los tres casos, sin excepción (INC-14): (a) `reportes_transicion_estado` al entrar en `descartado`; (b) `decisiones_aplicar` al entrar en `aprobado`, `rechazado` **y `duplicado`**; (c) el `duplicado` que marca automáticamente `W` por `phash`/embeddings, que **también** la fija aunque no haya decisión humana detrás. A partir de aquí cuentan los relojes de retención: 90 días para borrar los objetos originales, 365 para purgar el expediente, 30 para los descartados. Null mientras el caso siga vivo. Ejemplo: `2026-09-05T08:31:00-05`. | Sin este ancla la retención automática (L06) no tiene desde cuándo contar y habría que inferirla de la cadena de custodia en cada corrida del job. Incluir el `duplicado` automático es lo que evita el peor efecto de INC-14: un duplicado sin `decision_final_en` **nunca** lo alcanza la política `expediente` y sus datos personales se conservarían indefinidamente, en contra de L06 y de C13-E2. MUST (C13-E1/E2). |
| `purgado_en` | timestamptz | null | fijada por `ejecutar_retencion()`; la fila nunca se borra | Momento en que se ejecutó la purga de datos personales del expediente (descripción anulada, contexto borrado, placa anulada, ubicación redondeada). Null = expediente íntegro. Es la marca que hace idempotente al job de retención: lo ya purgado no se vuelve a tocar. | Materializa "el borrado se registra, no se oculta" (L06 + L09): la cadena de custodia sobrevive a la purga y esta columna la explica. MUST. |
| `creado_en` | timestamptz | not null · default `now()` | convención de proyecto · índice `(autor_id, creado_en desc)` | Instante de creación de la **fila**, por convención de todo el esquema. En este flujo coincide con `recibido_en` porque ambos los pone la misma transacción; se mantiene separado porque `recibido_en` es semántica probatoria (puede redefinirse) y `creado_en` es metadato técnico de la fila. | Convención transversal del modelo y clave de ordenamiento del historial del ciudadano ("mis reportes, más reciente primero"). SHOULD: su valor es la uniformidad; la garantía probatoria la aporta `recibido_en`. |
| `actualizado_en` | timestamptz | not null · default `now()` | trigger `set_actualizado_en` (BEFORE UPDATE) | Última vez que **cualquier** columna de la fila cambió: transición de estado, puntero de score, asignación de ciudad, purga. A diferencia de `estado_cambiado_en`, se mueve con cualquier UPDATE. Lo escribe siempre el trigger, nunca la aplicación. | Base para caché/ETag en la PWA, para Realtime y para depurar "quién tocó esto por última vez" sin abrir la cadena. SHOULD: es el patrón estándar del proyecto en tablas mutables; su ausencia no rompe ninguna garantía legal. |

**Índices**:

- `reportes_ubicacion_gix` — GiST sobre `ubicacion`. Resuelve el geofence `ST_Contains` del trigger de ciudad y el dedup espacial `ST_DWithin` del worker; sin él ambos degradan a scan completo.
- `(autor_id, creado_en desc)` — btree compuesto (v1 no lo nombra). Sirve a la pantalla "mis reportes" y a la vista `v_mis_reportes`: es exactamente el predicado de la política RLS del ciudadano más su orden natural.
- `(estado) where estado in ('recibido','en_analisis','en_revision','error_analisis')` — btree **parcial** (sin nombre en v1). Cubre la bandeja del validador y la búsqueda de trabajo pendiente del worker; parcial porque los estados terminales son la mayoría del volumen a largo plazo y no se consultan por estado.
- `(ciudad_id, recibido_en desc)` — btree compuesto (sin nombre en v1). Bandeja y métricas por municipio, que es como se opera y se reporta el piloto.
- `(numero_expediente)` — btree **único** (sin nombre en v1). Punto de entrada de `verificar_expediente()` y del QR; el UNIQUE además garantiza que la secuencia no colisione.
- `(duplicado_de) where duplicado_de is not null` — btree **parcial** (sin nombre en v1). Permite listar los duplicados de un original sin indexar la inmensa mayoría de filas, donde la columna es null.

**Triggers y funciones que la tocan**:

- `crear_reporte()` (RPC, SECURITY INVOKER, GRANT a `authenticated`) → inserta la fila junto con evidencias, eventos, `analisis` v1 y `pgmq.send` en una sola transacción.
- `reportes_antes_insert` (BEFORE INSERT) → **trigger único** de la inserción: fija `recibido_en`, `consentimiento_en`, `autor_id` y `estado`, valida `consentimiento_hash` contra el aviso vigente y resuelve `ciudad_id` por geofence PostGIS (`ST_Contains` sobre `ciudades.limite` de las ciudades activas). No existe un trigger `reportes_asignar_ciudad` aparte: la v1 lo nombraba sin definirlo y la asignación de ciudad vive dentro de esta misma función (INC-16).
- `reportes_transicion_estado` (BEFORE UPDATE OF estado) → valida la máquina de estados §4.2, actualiza `estado_cambiado_en`, fija `decision_final_en` al entrar en `descartado` y aborta cualquier transición no listada.
- `asignar_numero_expediente()` (dentro de la transición a `en_revision`) → compone `QTP-YYYY-NNNNNN` desde `numero_expediente_seq` y lo vuelve inmutable.
- `set_actualizado_en()` (BEFORE UPDATE) → mantiene `actualizado_en`.
- Triggers AFTER emisores de custodia → `expediente_asignado`, `estado_cambiado {de, a}`, `duplicado_marcado`.
- `decisiones_aplicar` (AFTER INSERT en `decisiones`, SECURITY DEFINER) → único camino a `aprobado`/`rechazado`/`devuelto`/`duplicado` por vía humana; fija `decision_final_en` en `aprobado`, `rechazado` y `duplicado` (INC-14) y fija `clasificacion_vigente_id`.
- `ejecutar_retencion()` (SECURITY DEFINER, solo `pg_cron`) → `estado = 'purgado'`, `purgado_en`, anulación de `descripcion_ciudadano` y redondeo de `ubicacion`.

**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | ✔ | ✔ | ✔ | ✔ | ✔ | — | C/Ca: `autor_id = auth.uid()` (vale igual para `is_anonymous`); V/A: `(select app_es_validador())`, todas las filas; W: rol `qtpillo_worker`, todas las filas; público solo a través de `verificar_expediente()` (SECURITY DEFINER, sin PII) |
| I | ✔ | ✔ | — | — | — | — | Solo vía `crear_reporte()`; política INSERT `with check (autor_id = auth.uid())`. El RPC es SECURITY INVOKER, así que la RLS del ciudadano se aplica de verdad |
| U | — | — | — | — | ✔ columnas | — | W: solo columnas de pipeline (`estado` ∈ {en_analisis, error_analisis, descartado, en_revision, duplicado}, `duplicado_de`, `score_vigente_id`, `clasificacion_vigente_id`, `ciudad_id`). **A ya no tiene política de UPDATE** (INC-15): la v1 le permitía `estado → devuelto` por UPDATE directo, superficie que contradice C11-E2 («V y A no mueven `estado` a mano»). Devolver un reporte se hace insertando `decisiones(accion='devolver')`, y el cambio de estado lo aplica el trigger `decisiones_aplicar` (SECURITY DEFINER). C/V/A sin política |
| D | — | — | — | — | — | — | Nadie. La purga es `purgado_en` + `estado = 'purgado'`, nunca DELETE |

### 3.3.2 `evidencias`

**Propósito**: cada fila describe **un archivo** asociado al reporte: el original tal como salió del dispositivo (write-once, WORM) o una derivada generada por el worker (redactada con EgoBlur, miniatura). Las originales nacen dentro de `crear_reporte()`, después de que el objeto ya está en Storage; las derivadas las inserta el worker durante el análisis. Se esperan 1..3 originales por reporte (CHECK `orden 1..3`) y hasta 2 derivadas por original.

**Cubre**: L05 redacción como artefacto distinto del original con registro de lo ocultado; L07 minimización (EXIF a lista blanca, sin imagen anotada); L08 inmutabilidad + huella (sha256 del servidor y hash del cliente); L15 explicabilidad (detecciones con bbox); L06 retención (borrado del objeto conservando la fila y sus hashes); C06-E1/E2/E3, C12-E3, C13-E1/E3; **nivel**: MUST.

**Escribe**: `crear_reporte()` (originales, en nombre del ciudadano) y `W` (derivadas y columnas de pipeline); `ejecutar_retencion()` / `reconciliar_retencion()` fijan `purgado_en` · **Lee**: el autor (solo metadatos; el binario original nunca), `V`/`A`, `W`, y `verificar_expediente()` que publica `id`, `tipo`, `orden`, `sha256`, `tamano_bytes`, `hash_cliente_coincide` y `purgada` · **Ciclo de vida / retención**: a los 90 días de `reportes.decision_final_en` el job pide a Storage borrar el objeto original vía `pg_net`; cuando `reconciliar_retencion()` ve 200/404 fija `purgado_en` y emite `retencion_evidencia_borrada {evidencia_id, sha256, status}`. **La fila y sus hashes permanecen para siempre**: es lo que permite que `verificar_expediente()` siga probando qué había, aunque el archivo ya no exista.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | uuid | not null · default `gen_random_uuid()` | PK · referenciada por `sellos_tiempo`, `vehiculos_reporte`, `evidencia_embeddings`, `senales_antifraude` | Identificador del archivo. Es el nombre base del objeto en Storage (`<uid>/<reporte_id>/<evidencia_id>.jpg`), de modo que la PWA lo genera **antes** de subir y lo envía en `p_evidencias`; la fila se crea después, ya con el objeto arriba (write-first, P2). | Sin id acordado de antemano no se puede subir primero y registrar después, que es la base de L20. MUST. |
| `reporte_id` | uuid | not null | FK `reportes(id)` · **write-once** · índice `(reporte_id)` | Reporte al que pertenece el archivo. Define la RLS por join (`propio`) y la cadena de custodia a la que se emiten los eventos de esta evidencia. Está en la lista de columnas que el trigger `evidencias_write_once` congela: una evidencia jamás se reasigna a otro expediente. | Reasignar una foto a otro caso destruiría el valor probatorio del conjunto; congelarlo es la mitad barata de L08. MUST. |
| `tipo` | tipo_evidencia | not null | enum `original`, `redactada`, `miniatura` · UNIQUE `(reporte_id, tipo, orden)` · **write-once** · coherencia con `bucket` y con `derivada_de` | Naturaleza del archivo. `original` es la prueba intocable subida por el ciudadano; `redactada` es el original con rostros y placas de terceros difuminados por EgoBlur; `miniatura` es la versión ligera para listados. Solo `original` puede tener `derivada_de` null. | Es el eje de toda la sección: separar el original inmutable de las derivadas recomputables permite mostrar imágenes sin exponer la prueba (L05 + L08). MUST (C13-E3). |
| `orden` | smallint | not null · default `1` | CHECK `1..3` · UNIQUE `(reporte_id, tipo, orden)` · **write-once** | Posición del archivo dentro de su tipo, en el orden en que el ciudadano las capturó: 1 es la principal. El tope de 3 es el límite duro de evidencias por reporte que valida `crear_reporte` (0 o 4 abortan, C06-E3). | Da un orden determinista y estable para exhibir el expediente y evita que un reporte cargue el free tier con decenas de fotos (P6). MUST. |
| `es_principal` | boolean | generated stored `(orden = 1)` | derivada; no escribible | Verdadero para la evidencia principal de cada tipo. Al ser generada no puede desincronizarse de `orden` ni ser manipulada por ningún rol. Se usa para elegir qué imagen encabeza la ficha del expediente y cuál va al sellado de tiempo. | Conveniencia legible en consultas y políticas. MAY: `orden = 1` dice lo mismo; si se elimina, hay que repetir esa condición en cada consulta y vista. Costo: 1 byte por fila. |
| `bucket` | text | not null | CHECK in (`evidencias-originales`, `evidencias-derivadas`), coherente con `tipo` (original ↔ originales) · **write-once** | Bucket de Storage donde vive el archivo. `evidencias-originales` es insert-only (sin política SELECT/UPDATE/DELETE para ningún rol de aplicación, límite 1,5 MiB); `evidencias-derivadas` admite lectura del autor y de los validadores. El CHECK cruzado impide que una derivada aterrice en el bucket WORM o al revés. | Es la mitad de la ubicación del objeto y el que decide qué régimen de acceso aplica. MUST: sin él, `registrar_acceso_evidencia()` no sabría a qué bucket firmar la URL ni con qué TTL. |
| `ruta_storage` | text | not null | UNIQUE · CHECK `~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}(_(redactada\|miniatura))?\.(jpg\|png\|webp\|heic)$'` · **write-once** | Ruta del objeto dentro del bucket, con estructura obligatoria `<autor_uid>/<reporte_id>/<evidencia_id>[_redactada\|_miniatura].<ext>`. El primer segmento es lo que verifica la política de Storage `originales_insert_propia_carpeta`, de modo que nadie puede escribir en la carpeta de otro. El segundo segmento **es** `reportes.id`, sin ambigüedad: como el cliente genera el uuid del reporte antes de subir (D11), `crear_reporte()` valida en su paso 1 que toda `ruta_storage` empiece por `auth.uid() \|\| '/' \|\| p_reporte_id \|\| '/'` y aborta la transacción si no. El UNIQUE impide que dos filas reclamen el mismo objeto. | Acopla ruta e identidad: la RLS de la base y la de Storage hablan de la misma cosa (L08 + L02), y desde D11 esa correspondencia es una afirmación comprobada en el servidor y no una convención de nombres que el cliente podría incumplir. MUST; el regex es lo que convierte la forma en un invariante verificable, y la validación de `crear_reporte()` lo que ata la ruta al expediente concreto. |
| `mime` | text | not null | CHECK in (`image/jpeg`, `image/png`, `image/webp`, `image/heic`) · **write-once** | Tipo de contenido declarado del archivo, que debe coincidir con `allowed_mime_types` del bucket. Lo determina la API al ingerir, no el nombre del archivo. Solo imágenes: el alcance del reto no incluye video. | Cierra la superficie de ataque de subida (nada de SVG con script, nada de ejecutables) y hace predecible el pipeline de visión. MUST. |
| `tamano_bytes` | integer | not null | CHECK `1..1572864` si original; `<= 2097152` si derivada · **write-once** | Tamaño exacto del objeto en **bytes**, medido por la API al ingerir. Los topes espejan los `file_size_limit` de los buckets (1,5 MiB original, 2 MiB derivada) para que la base no pueda registrar algo que Storage habría rechazado. Es además parte de la huella publicada en `verificar_expediente()`. | Frugalidad del free tier (P6) y verificación de integridad barata: un archivo cuyo tamaño no cuadra con lo registrado ya es sospechoso antes de calcular hash. MUST. |
| `ancho_px` | integer | null | CHECK `<= 4096` | Ancho de la imagen en **píxeles**, medido en la ingesta o completado por el worker. Es el denominador que convierte los `bbox` normalizados de `detecciones` y las `regiones_redactadas` en coordenadas reales al dibujar overlays en la PWA. Ejemplo: `3024`. | Requisito de L15 sin almacenar imagen anotada (P1): los overlays se renderizan en cliente a partir de bbox normalizados y estas dos dimensiones. SHOULD: se podría leer del binario, pero eso obliga a descargar el original, que es justo lo que la custodia quiere evitar. |
| `alto_px` | integer | null | CHECK `<= 4096` | Alto de la imagen en **píxeles**, con el mismo origen y uso que `ancho_px`. El tope de 4096 acota tanto el costo de inferencia como el tamaño de las derivadas. Ejemplo: `4032`. | Misma que `ancho_px`; separada en su propia fila porque son dos hechos distintos y ambos pueden faltar de forma independiente. SHOULD. |
| `sha256_servidor` | text | not null | CHECK `~ '^[0-9a-f]{64}$'` · **write-once** · índice `(sha256_servidor)` | **Huella autoritativa**: SHA-256 hex del binario, calculado **por la API al ingerir el objeto**, no por el cliente. Es el valor que se publica en `verificar_expediente()`, el que se sella en `sellos_tiempo` y el que sobrevive al borrado por retención. Ejemplo: `9f86d0818884…06f8`. | Es la "huella" que exige L08 de forma literal, y la única prueba que queda cuando el archivo ya fue purgado. MUST; el índice además da dedup exacto gratis. |
| `hash_cliente` | text | null | CHECK hex64 · **write-once** | SHA-256 calculado **en el dispositivo con WebCrypto**, antes de subir. Null si el navegador no lo pudo calcular. No sustituye a `sha256_servidor`: su valor está en la comparación, que demuestra que el archivo no se alteró entre la captura y la ingesta (ni por la red, ni por un proxy, ni por el propio backend). | Señal antifraude de la familia `hash_cliente` y refuerzo de la cadena hacia el extremo del usuario (L08 + L11). SHOULD: sin él el eslabón "dispositivo → servidor" queda sin cubrir, aunque el resto de la cadena siga íntegra. |
| `hash_coincide` | boolean | generated stored `(hash_cliente = sha256_servidor)` | derivada; no escribible | `true` si ambos hashes coinciden, `false` si difieren y **null cuando `hash_cliente` es null** (comparación con null): los tres estados son distintos y significativos. Es lo que `verificar_expediente()` publica como `hash_cliente_coincide`. | Convierte la comparación en un predicado indexable y no manipulable, y hace explícito el caso "no se pudo comprobar" en vez de disfrazarlo de falso. MAY estrictamente (es derivable), pero eliminarlo abre la puerta a que cada consumidor implemente la comparación con distinta semántica de null. |
| `integridad_verificada_en` | timestamptz | null | escribible por W; una vez fijada, el trigger **prohíbe cambiarla** | Momento en que la etapa `integridad` del worker **re-descargó el objeto de Storage y recomputó el SHA-256**, confirmando que lo almacenado sigue siendo lo ingerido. Null = todavía no verificado. Es un tercer punto de control, posterior e independiente de los dos hashes de ingesta. | Cierra el eslabón "servidor → almacenamiento" y detectaría corrupción o sustitución en el bucket (L08). MUST según C06; que sea write-once desde no-null impide "reverificar" para tapar un fallo. |
| `phash` | bit(64) | null | escribible por W · índice parcial `(phash) where phash is not null` | Hash **perceptual** de 64 bits: dos imágenes visualmente iguales producen phash cercanos aunque sus SHA-256 difieran. La distancia se calcula con `bit_count(a # b)` (Hamming). Sirve para el dedup rápido antes de recurrir a los embeddings vectoriales. Ejemplo de uso: distancia ≤ 6 → candidato a duplicado. | Detección de reenvíos y recortes (L11), primer filtro barato antes del índice HNSW de `evidencia_embeddings`. SHOULD: sin él el dedup depende solo de embeddings, más caros por consulta. |
| `exif_saneado` | jsonb | null | CHECK `pg_jsonschema` con **lista blanca**: `make`, `model`, `datetime_original`, `gps_lat`, `gps_lon`, `gps_alt`, `orientation`, `software` · escribible por W | Subconjunto autorizado de los metadatos EXIF de la foto, extraído por el worker. Ejemplo: `{"make":"Apple","model":"iPhone 13","datetime_original":"2026-09-03T14:20:11","gps_lat":6.2518,"gps_lon":-75.5636,"orientation":6,"software":"17.4"}`. Cualquier clave fuera de la lista hace fallar el INSERT (C13-E3): no se guarda número de serie, ni owner name, ni thumbnails embebidos. | L07 en su forma más literal: se conserva solo lo que alimenta señales de coherencia (`gps_*` vs `ubicacion`, `datetime_original` vs `capturado_en`, `software` para detectar editores). MUST; la lista blanca es lo que impide que el EXIF se convierta en un depósito de PII accidental. |
| `c2pa` | jsonb | null | escribible por W | Resumen del manifiesto C2PA/Content Credentials del archivo, si lo trae: `{"valido":true,"emisor":"...","firmado_en":"2026-09-03T14:20:11Z"}`. Se guarda el resumen, no el manifiesto completo. Ausente en la inmensa mayoría de fotos de teléfono actuales. | Señal de procedencia de alta calidad cuando existe: un manifiesto válido de la cámara es la prueba de autenticidad más fuerte disponible (L11). MAY hoy: si se elimina, no se pierde ningún escenario obligatorio, solo la capacidad de aprovechar cámaras que ya firman su salida. |
| `derivada_de` | uuid | null | FK `evidencias(id)` · CHECK `(tipo='original') = (derivada_de is null)` · **write-once** | Apunta al original del que procede una derivada; null exactamente cuando `tipo = 'original'`. El CHECK bicondicional hace imposible una derivada huérfana o un original con padre. Es lo que permite decir "esta redactada corresponde a esa prueba" sin ambigüedad. | Sostiene L05: la redactada existe **junto al** original, no en lugar de él, y su vínculo es explícito y verificable. MUST (C13-E3). |
| `modelo_id` | uuid | null | FK `modelos_ia(id)` · escribible por W | Modelo que generó la derivada, típicamente EgoBlur para las redactadas (versión, licencia y hash del peso viven en `modelos_ia`). Null en originales. Permite responder "¿con qué versión se difuminó esta imagen?" cuando alguien impugne la redacción. | L16 literal: versión del modelo por resultado, también para el resultado "imagen redactada". MUST para las derivadas; su ausencia dejaría un artefacto de IA sin trazabilidad. |
| `regiones_redactadas` | jsonb | null | escribible por W | Qué se ocultó y dónde, en coordenadas normalizadas: `[{"tipo":"rostro","bbox":[0.31,0.22,0.08,0.11]},{"tipo":"placa","bbox":[0.55,0.61,0.12,0.05]}]`. No contiene el contenido oculto, solo su ubicación y categoría, así que es publicable sin reintroducir la PII que se acaba de tapar. | L05 exige "registro de qué se redactó": permite auditar la redacción (¿se tapó todo lo que había?) y contar cobertura sin volver a mirar el original. MUST (C13-E3). |
| `detecciones` | jsonb | null | CHECK `pg_jsonschema` esquema `detecciones.v1` (`packages/contracts`) · escribible por W | Salida del detector de objetos sobre esta imagen: `[{"clase":"carro","bbox":[0.12,0.40,0.35,0.28],"confianza":0.94,"modelo_clave":"yolo-v8n@1.2","es_objetivo":true}]`, con bbox **normalizados** 0..1. La PWA y el backoffice dibujan los overlays en cliente a partir de este JSON; **no se almacena imagen anotada** (P1). Un JSON que no cumpla el esquema hace fallar el INSERT (C06-E3). | L15 explicabilidad: mostrar vehículo y señales detectadas. Validarlo con `pg_jsonschema` contra el contrato compartido evita el clásico JSONB que se degrada en basura sin forma. MUST. |
| `purga_request_id` | bigint | null · sin default | sin constraint · sin índice · **no escribible por W** | Identificador de la petición asíncrona que devuelve `net.http_delete` cuando `ejecutar_retencion()` le pide a la Storage API que borre el objeto original. Lo escribe `ejecutar_retencion()` y lo lee `reconciliar_retencion()` cada 10 minutos contra `net._http_response` para saber si el borrado se confirmó (200 o 404) y solo entonces fijar `purgado_en`. `null` mientras no hay purga en curso, y también antes de que venza el plazo de 90 días. Ejemplo: `184223`. | Sin esta columna el ciclo asíncrono de borrado **no se puede cerrar**: `pg_net` responde en una tabla aparte y sin guardar el `request_id` no hay forma de emparejar la respuesta con la evidencia, de modo que C13-E1 (a los 91 días MUST emitirse `retencion_solicitada` y fijarse `purgado_en`) deja de ser implementable y L06 queda en una promesa. La v1 la usaba en el paso 1 de §5.23 pero no la declaraba en la ficha (INC-03). MUST. |
| `purgado_en` | timestamptz | null | fijada por `reconciliar_retencion()`; la fila **nunca** se borra | Momento confirmado en que el objeto binario fue eliminado de Storage (respuesta 200 o 404 de la Storage API). Null = el archivo sigue existiendo. Se publica como `purgada: true` en la verificación pública, para que quien consulte entienda por qué el archivo ya no se puede descargar pero su hash sigue probando qué había. | L06 con L09: el borrado por retención se registra y la evidencia de que existió (hash, tamaño, sellos) sobrevive. MUST (C13-E1). |
| `creado_en` | timestamptz | not null · default `now()` | convención de proyecto | Instante en que se registró la fila. Para originales coincide con `reportes.recibido_en` (misma transacción); para derivadas marca cuándo el worker terminó de generarlas, que es un dato distinto y útil para medir el pipeline. | Convención transversal y latencia de generación de derivadas sin recurrir a `analisis_etapas`. SHOULD: no aporta garantía probatoria por sí mismo (esa la dan `recibido_en` y los sellos). |

**Índices**:

- `(reporte_id)` — btree (sin nombre en v1). Recupera las 1..3 evidencias de un expediente: es la consulta más frecuente del backoffice, del worker y de `verificar_expediente()`, y también el join que evalúa la RLS del autor.
- `(sha256_servidor)` — btree (sin nombre en v1). Dedup **exacto** en O(log n): mismo binario reenviado desde otra cuenta. También acelera la reconciliación de sellos por hash.
- `(phash) where phash is not null` — btree **parcial** (sin nombre en v1). Soporta el barrido de candidatos por distancia de Hamming, y es parcial porque las derivadas y las evidencias aún no analizadas tienen phash null.

**Triggers y funciones que la tocan**:

- `crear_reporte()` → inserta las 1..3 originales en la transacción del reporte y emite `evidencia_recibida` por cada una.
- `evidencias_write_once` (BEFORE UPDATE) → aborta si cambia `reporte_id`, `tipo`, `orden`, `bucket`, `ruta_storage`, `mime`, `tamano_bytes`, `sha256_servidor`, `hash_cliente` o `derivada_de`; aborta también si `integridad_verificada_en` pasa de no-null a otro valor.
- `evidencias_write_once` (BEFORE DELETE) → aborta siempre; reforzado con `REVOKE DELETE` a todos los roles de aplicación y `force row level security`.
- Triggers AFTER emisores de custodia → `evidencia_derivada_creada` y `evidencia_verificada`.
- `registrar_acceso_evidencia()` (SECURITY DEFINER, GRANT a `authenticated`) → valida quién pide el archivo, emite `evidencia_accedida` y `auditoria_log('evidencia.url_firmada')` y devuelve bucket, ruta y TTL (60 s originales, 300 s derivadas) para que la API firme la URL. Ningún rol tiene SELECT sobre el bucket de originales, así que **la URL firmada de un original solo puede nacer después del evento**.
- `ejecutar_retencion()` → pide el borrado del objeto a Storage vía `pg_net`; `reconciliar_retencion()` → fija `purgado_en` y emite `retencion_evidencia_borrada`.
- CHECKs `pg_jsonschema` sobre `exif_saneado` (lista blanca) y `detecciones` (esquema `detecciones.v1`).

**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | ✔ | ✔ | ✔ | ✔ | ✔ | — | C/Ca: join a `reportes` con `autor_id = auth.uid()`; V/A: todas; W: todas. Ver metadatos **no** implica leer el binario: el original no tiene política SELECT en Storage |
| I | ✔ `tipo='original'` | ✔ `tipo='original'` | — | — | ✔ derivadas | — | C/Ca: solo dentro de `crear_reporte()`, con `reporte.autor_id = auth.uid()` y `tipo = 'original'`; W: `tipo in ('redactada','miniatura')` |
| U | — | — | — | — | ✔ columnas | — | W: solo `phash`, `exif_saneado`, `c2pa`, `detecciones`, `integridad_verificada_en`, `regiones_redactadas`, `ancho_px`, `alto_px`. **`purga_request_id` y `purgado_en` NO están en esa lista** (INC-03): las escriben exclusivamente `ejecutar_retencion()` y `reconciliar_retencion()`, que son SECURITY DEFINER con owner `postgres` y solo las invoca `pg_cron`. Todo lo demás lo bloquea además `evidencias_write_once` |
| D | — | — | — | — | — | — | Nadie: sin política, `REVOKE DELETE` y trigger que aborta. La purga es `purgado_en` |

### 3.3.3 `sellos_tiempo`

**Propósito**: cada fila es una solicitud de **sellado de tiempo externo** sobre un hash: o el SHA-256 de una evidencia, o el hash cabeza de la cadena de custodia de un expediente. Nace en estado `pendiente` (la inserta el worker; el job `sellos_pendientes` reencola las que llevan más de 30 minutos sin confirmar) y se cierra en `confirmado` cuando llega la prueba del proveedor. Se esperan 1 sello por evidencia original y 1 por expediente al cerrarse; el proceso es **asíncrono** por diseño, porque OpenTimestamps depende de confirmaciones en Bitcoin.

**Cubre**: L10 hora confiable respaldada por un tercero, no solo por el propio servidor; L09 cadena de custodia (cada sello emite `sello_solicitado` y `sello_confirmado` en la cadena del reporte); C07-E1, C07-E2, C12-E3 (los sellos se publican en la verificación pública); **nivel**: MUST.

**Escribe**: `W` (inserta la solicitud y luego la confirma con la prueba); el job `pg_cron` `sellos_pendientes` (`*/30 * * * *`) reencola en `pgmq.q_sellos` las pendientes de más de 30 minutos · **Lee**: `V`/`A` y el autor del reporte (join); el público de forma indirecta, porque `verificar_expediente()` publica `{proveedor, estado, hash_sellado, confirmado_en}` sin PII · **Ciclo de vida / retención**: no se purga nunca. Un sello es la prueba de que **ese hash existía antes de esa fecha**, y conserva todo su valor cuando la evidencia ya fue borrada por retención; borrarlo destruiría la garantía que sobrevive al archivo.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | uuid | not null · default `gen_random_uuid()` | PK | Identificador de la solicitud de sellado. Viaja en el mensaje de `pgmq.q_sellos` y en el payload de los eventos `sello_solicitado` / `sello_confirmado`, de modo que la cadena de custodia puede referirse al sello sin repetir el hash. | Identidad estable de un proceso asíncrono que puede durar horas: el worker necesita poder volver a la fila exacta al recibir la respuesta del proveedor. MUST. |
| `objetivo_tipo` | objetivo_sello | not null | enum `evidencia`, `expediente` · trigger `sellos_validar_objetivo` · UNIQUE `(objetivo_tipo, objetivo_id, proveedor, hash_sellado)` | Qué clase de cosa se está sellando: una `evidencia` (se sella su `sha256_servidor`) o un `expediente` (se sella el hash cabeza de la cadena de custodia del reporte). Es el discriminador que da sentido a `objetivo_id`, que apunta a tablas distintas según este valor. | Permite una sola tabla de sellos para dos granularidades sin duplicar esquema: la evidencia prueba "esta foto existía", el expediente prueba "esta secuencia de hechos existía". MUST (C07-E1). |
| `objetivo_id` | uuid | not null | **sin FK** (referencia polimórfica); trigger `sellos_validar_objetivo` verifica existencia en `evidencias` o `reportes` según `objetivo_tipo` · UNIQUE con las otras tres columnas | Id de la evidencia o del reporte sellado. Al ser polimórfico no hay FK declarativa; la integridad la impone un trigger que aborta si el id no existe en la tabla que corresponde (C07-E2). Es también lo que permite resolver la RLS del autor por join condicional. | Sin él el sello no dice sobre qué recae y sería una prueba huérfana. La ausencia de FK es el precio consciente del polimorfismo; el trigger es lo que evita que ese precio se convierta en datos rotos. MUST. |
| `hash_sellado` | text | not null | hex64 · inmutable una vez `estado = 'confirmado'` · UNIQUE con las otras tres columnas | El valor de 64 caracteres hex que realmente se envió al proveedor: `evidencias.sha256_servidor` cuando `objetivo_tipo='evidencia'`, o el hash cabeza de la cadena cuando es `expediente`. Se copia aquí en vez de resolverse por join porque **el sello debe seguir siendo verificable aunque la fila origen cambie de estado o el objeto se purgue**. | Es el contenido de la prueba: sin el hash exacto que se selló, el `.ots` no se puede verificar contra nada. La duplicación es intencional y correcta. MUST. |
| `proveedor` | proveedor_sello | not null | enum `opentimestamps`, `rfc3161` · UNIQUE con las otras tres columnas | Autoridad de sellado usada. `opentimestamps` ancla en Bitcoin (gratuito, confirmación diferida de horas); `rfc3161` es una TSA clásica (respuesta inmediata, requiere confianza en la autoridad). Formar parte del UNIQUE permite sellar el mismo hash con **ambos** proveedores, que es la estrategia de redundancia deseable. | Depender de un solo proveedor sería un punto único de fallo de la garantía temporal (L10). MUST: el enum, y no texto libre, es lo que mantiene la verificación implementable. |
| `estado` | estado_sello | not null · default `'pendiente'` | enum `pendiente`, `confirmado`, `fallido` · dispara la inmutabilidad de `prueba` y `hash_sellado` | Fase del sellado. `pendiente` = solicitado, sin prueba todavía (es el estado que el job `sellos_pendientes` busca cada 30 minutos); `confirmado` = llegó la prueba y quedó congelada; `fallido` = el proveedor no pudo sellar. Solo `confirmado` cuenta como garantía. | Modela honestamente que el sellado es asíncrono y falible: sin este estado, un `.ots` incompleto se confundiría con una prueba válida. MUST (C07-E1). |
| `prueba` | bytea | null | inmutable una vez `estado = 'confirmado'` | El artefacto verificable: el archivo `.ots` de OpenTimestamps o el token RFC 3161 en DER. Binario, porque es un formato definido por terceros que debe entregarse byte a byte a un verificador externo. Null mientras el estado sea `pendiente`. Una vez confirmado, el trigger prohíbe cambiarlo. | Sin la prueba el sello no es más que una anotación propia: es exactamente el objeto que un tercero necesita para verificar la fecha sin confiar en QTPillo. MUST. |
| `detalle` | jsonb | not null · default `'{}'` | escribible por W | Metadatos del sellado, dependientes del proveedor: `{"calendarios":["https://alice.btc.calendar.opentimestamps.org"],"altura_bloque":874321,"tsa":"..."}` para OTS; identificación de la TSA y su política para RFC 3161. Default `{}` y no null para que el consumidor nunca tenga que distinguir "vacío" de "ausente". | Diagnóstico y reproducibilidad de la verificación (a qué calendario preguntar, contra qué bloque). MAY: se puede verificar el `.ots` sin este JSON, pero depurar un sello atascado sin él es a ciegas. |
| `solicitado_en` | timestamptz | not null · default `now()` | hora del servidor | Instante en que se pidió el sello. Es la referencia del job `sellos_pendientes` (reencola lo que lleva más de 30 minutos aquí) y la cota superior "el hash existía a más tardar en este momento" según el propio servidor, antes de que el tercero lo confirme. | Sustituye a `creado_en` con semántica explícita del proceso, y hace operable el reintento. MUST: sin ella no hay forma de saber qué sello está atascado. |
| `confirmado_en` | timestamptz | null | fijada al pasar a `confirmado` | Momento en que se recibió y almacenó la prueba. **No es la fecha que certifica el sello**: la fecha probatoria vive dentro de `prueba` (bloque de Bitcoin o `genTime` del token) y la fija el tercero, no QTPillo. Esta columna es el registro operativo de cuándo llegó la respuesta. Se publica en `verificar_expediente()`. | Distinguir "cuándo lo supimos" de "qué certifica el tercero" es lo que impide presentar una fecha propia como si fuera independiente (L10). MUST. |

**Índices**:

- UNIQUE `(objetivo_tipo, objetivo_id, proveedor, hash_sellado)` — btree único (sin nombre en v1; en v1 aparece como fila sin columna al final de la tabla). Impide sellar dos veces lo mismo con el mismo proveedor y, a la vez, permite deliberadamente sellar el mismo objetivo con `opentimestamps` **y** `rfc3161`. Es además el índice que resuelve "dame los sellos de esta evidencia/expediente", que es la consulta de `verificar_expediente()`.
- El job `sellos_pendientes` filtra por `estado = 'pendiente'` y `solicitado_en < now() - interval '30 minutes'`; con el volumen del piloto ese barrido no justifica índice propio y v1 no declara ninguno.

**Triggers y funciones que la tocan**:

- `sellos_validar_objetivo` (BEFORE INSERT) → verifica que `objetivo_id` exista en `evidencias` o en `reportes` según `objetivo_tipo`, y aborta si no (suple la FK que el polimorfismo impide).
- Trigger de inmutabilidad → una vez `estado = 'confirmado'`, `prueba` y `hash_sellado` no pueden cambiar.
- Triggers AFTER emisores de custodia → `sello_solicitado` y `sello_confirmado` con payload `{sello_id, proveedor, hash_sellado}` en la cadena del reporte.
- Job `pg_cron` `sellos_pendientes` (`*/30 * * * *`) → `pgmq.send('sellos', …)` por cada fila `pendiente` de más de 30 minutos; el worker la completa.
- `verificar_expediente()` (**VOLATILE** SECURITY DEFINER, GRANT a `anon`; volátil porque escribe `auditoria_log` — INC-01) → publica `sellos: [{proveedor, estado, hash_sellado, confirmado_en}]` sin PII.

**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | ✔ | ✔ | ✔ | ✔ | ✔ | — | C/Ca: autor del reporte por join **polimórfico**, escrito explícitamente (INC-36) porque `objetivo_id` no tiene FK: `(objetivo_tipo = 'expediente' and exists (select 1 from reportes r where r.id = objetivo_id and r.autor_id = auth.uid())) or (objetivo_tipo = 'evidencia' and exists (select 1 from evidencias e join reportes r on r.id = e.reporte_id where e.id = objetivo_id and r.autor_id = auth.uid()))`. No se añade ninguna columna: el discriminante `objetivo_tipo` es el que elige la rama. V/A y W: todas las filas; el público accede solo a la proyección de `verificar_expediente()` |
| I | — | — | — | — | ✔ | — | Solo `qtpillo_worker`; el trigger `sellos_validar_objetivo` valida el objetivo antes de aceptar |
| U | — | — | — | — | ✔ | — | Solo W, y limitado por el trigger de inmutabilidad: con `estado = 'confirmado'`, `prueba` y `hash_sellado` quedan congelados |
| D | — | — | — | — | — | — | Nadie. Un sello no se borra ni cuando la evidencia se purga: es la garantía que sobrevive al archivo |


## 3.4 Análisis IA (C08, C09, C10 · L11-L16, L19, L23)

Este bloque contiene el resultado del worker sobre un reporte: la corrida (`analisis`), su desglose de latencia por etapa (`analisis_etapas`), las señales anti-fraude una por una con su contribución al puntaje (`senales_antifraude`), el score compuesto y la decisión de umbral (`scores`), las candidatas de infracción (`clasificaciones`), los vehículos detectados con placa OCR (`vehiculos_reporte`), el contexto externo recomputable (`contexto_reporte`) y los vectores para near-duplicates (`evidencia_embeddings`).

Tres capacidades del reto se sostienen aquí y condicionan casi cada campo: **explicabilidad del score** (una fila por señal con `puntaje`, `peso`, `contribucion` y `explicacion`, más el snapshot `score_card`), **versión del modelo por resultado** (`modelo_id` + `prompt_version` en toda tabla que produzca un resultado de IA, L16) y **métrica de tiempo de procesamiento** (`duracion_ms` generado por etapa y por análisis, base de `v_latencias_etapas`).

Convenciones heredadas de §1 que se aplican donde la v1 dejó la celda en blanco: `id uuid not null default gen_random_uuid()` y `creado_en timestamptz not null default now()`.

---

### 3.4.1 `analisis`

**Propósito**: cada fila es **una ejecución completa del pipeline sobre un reporte** (versión N). Se crea en la misma transacción que el reporte (`crear_reporte` inserta la v1) y, más tarde, cada vez que un administrador `devuelve` un reporte con `error_analisis` (v2, v3…). Esperado: 1 fila por reporte en el camino feliz; 2-3 si hubo devolución.

**Cubre**: L19 tolerancia a fallos (`intento`, `max_intentos`, `error_codigo`); L20 alta disponibilidad (encolado transaccional vía `msg_id`); métrica "tiempo de procesamiento" (`duracion_ms`); C08-E1, C08-E2, C08-E3 · **nivel**: MUST.

**Escribe**: `crear_reporte()` (INSERT v1) · trigger `decisiones_aplicar` (INSERT v N+1) · `qtpillo_worker` (UPDATE de estado, tiempos, error) · `reintentar_analisis` / `cancelar_analisis`. · **Lee**: worker (toma de trabajo por índice parcial), backoffice V/A, ciudadano autor a través de `v_mis_reportes`, vista `v_latencias_etapas`. · **Ciclo de vida / retención**: al reprocesar NO se sobrescribe: nace una fila nueva con `version = N+1` (el histórico de corridas es parte de la trazabilidad). No la borra `ejecutar_retencion()`; sobrevive al purgado del reporte porque no contiene PII.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | `uuid` | not null · `gen_random_uuid()` | PK | Identificador de la corrida. Lo referencian `analisis_etapas`, `senales_antifraude`, `scores` y `clasificaciones`; viaja en el cuerpo del mensaje pgmq (`{analisis_id, reporte_id, version, intento}`) y en el payload del evento de custodia `analisis_encolado`. | MUST: sin PK estable no hay agregado de análisis ni FK desde las cuatro tablas hijas; es el eje sobre el que se agrupan las latencias de `v_latencias_etapas`. |
| `reporte_id` | `uuid` | not null | FK → `reportes(id)` · parte de UNIQUE `(reporte_id, version)` | Reporte que se analiza. Escrito una sola vez en el INSERT y nunca cambia. Es la vía por la que la RLS del ciudadano resuelve "¿es mío?" (join contra `reportes.autor_id`). | MUST: ancla el análisis a la raíz del agregado (T1-A) y habilita la política de lectura del autor (L18). Sin él no hay forma de llegar del reporte a su corrida. |
| `version` | `smallint` | not null · `1` | parte de UNIQUE `(reporte_id, version)` | Número de corrida sobre el mismo reporte: `1` la original, `2` la creada al devolver desde `error_analisis`, y así. Lo fija quien inserta (`crear_reporte` siempre 1; `decisiones_aplicar` calcula `max(version)+1`). | MUST (L19, C11-E3): permite reprocesar sin destruir la corrida fallida. El UNIQUE con `reporte_id` impide dos corridas con el mismo número, que rompería la lectura del histórico. |
| `estado` | `estado_analisis` | not null · `'pendiente'` | trigger `analisis_transicion_estado` · índice parcial `where estado in ('pendiente','en_proceso')` | Punto de la máquina de estados de §4.3: `pendiente` (encolada), `en_proceso` (worker trabajando), `completado` (exige ≥1 fila en `scores`), `fallido`, `cancelado`. Solo el worker lo mueve, y solo por las transiciones tabuladas; cualquier otra aborta con `transicion_no_permitida`. | MUST (L19, L20): es el estado de la unidad de trabajo. El índice parcial es lo que hace barata la consulta "¿qué queda por procesar?" sin escanear todo el histórico. |
| `intento` | `smallint` | not null · `0` | CHECK `intento <= max_intentos` | Cuántas veces se ha empezado a procesar. Se incrementa en la transición `pendiente → en_proceso`. Con `max_intentos = 3`, los valores útiles son 0..3. Alimenta el backoff: `reintentar_analisis` reencola con `delay = 60 * 2^intento` segundos. | MUST (L19, C08-E2): sin contador no hay corte de reintentos y un fallo determinista consume la cola indefinidamente. El CHECK es la garantía dura de que nunca se supera el techo. |
| `max_intentos` | `smallint` | not null · `3` | referenciado por el CHECK de `intento` | Techo de reintentos **de esta corrida**. Es una columna y no una constante de código para poder subirlo en un caso puntual (una evidencia grande que agota timeout) sin migración ni cambio de configuración global. | SHOULD: es conveniencia operativa; con un valor global en `configuraciones('pipeline')` el modelo funcionaría igual. Si se elimina, se pierde el ajuste por corrida y hay que redeplegar el worker para cambiar el techo. |
| `msg_id` | `bigint` | null | — | Id del mensaje **vigente** en `pgmq.q_analisis`, devuelto por `pgmq.send()` dentro del trigger `encolar_analisis`. Se reemplaza en cada reintento (el anterior se archiva) y queda apuntando al mensaje en vuelo. Ejemplo: `4821`. | MUST (L20, C08-E3): es la prueba de que escritura y encolado ocurrieron en la misma transacción. Sin él no se puede archivar el mensaje correcto al reintentar ni al cancelar, y la cola acumula huérfanos. |
| `worker_id` | `text` | null | — | Identidad del proceso que tomó el trabajo, escrita al pasar a `en_proceso`. Texto libre corto tipo `worker-gpu-01` / hostname del contenedor. No es PII. | SHOULD: sirve para diagnosticar "todas las corridas lentas son del mismo worker". Si se elimina, la métrica de latencia sigue funcionando pero se pierde la atribución al nodo cuando un worker degrada. |
| `pipeline_version` | `text` | null | valor de `configuraciones('pipeline')` vigente al arrancar | Etiqueta de la configuración de pipeline con la que corrió esta ejecución (ejemplo: `v1`), copiada de `configuraciones.valor->>'version'`. Fija qué orden de etapas, qué `near_dup_umbral` (0,92) y qué `phash_hamming_max` (6) estaban activos. | MUST (L16 extendido a la orquestación): sin ella no se puede explicar por qué dos corridas del mismo reporte dieron resultados distintos. Es el `modelo_id` del pipeline entero. |
| `iniciado_en` | `timestamptz` | null | — | Hora **del servidor** en que la corrida pasó a `en_proceso`. La escribe el worker en el UPDATE de transición. Null mientras está `pendiente`. | MUST (métrica de tiempo, L10): extremo izquierdo del intervalo que mide el tiempo de procesamiento total. |
| `finalizado_en` | `timestamptz` | null | — | Hora del servidor en que la corrida terminó (`completado` o `fallido`). Null mientras no cierre. Es una de las cuatro columnas que el ciudadano ve por `v_mis_reportes`. | MUST (métrica de tiempo, L18): cierra el intervalo y es lo que la PWA muestra como "análisis terminado". |
| `duracion_ms` | `integer` | generated stored | `extract(epoch from (finalizado_en - iniciado_en)) * 1000` | Duración total de la corrida **en milisegundos**, calculada por Postgres, no por la aplicación. Null mientras `finalizado_en` sea null. Ejemplo: `18 400` = 18,4 s. | MUST (métrica evaluada "tiempo de procesamiento"): al ser generada no puede falsearse desde el worker ni desincronizarse de los timestamps. Es el numerador de los p50/p95 totales de `v_latencias_etapas`. |
| `error_codigo` | `text` | null | sin PII | Código corto y estable de la causa del fallo, pensado para agrupar (ejemplo: `vlm_timeout`, `storage_404`, `esquema_invalido`). Lo escribe `reintentar_analisis` a partir de su parámetro `p_error_codigo`. | MUST (L19): sin un código categórico no hay tablero de fallos ni decisión automática de reintentar vs. mandar a DLQ. El texto libre solo no es agrupable. |
| `error_ultimo` | `text` | null | ≤ 2000 chars · sin PII | Mensaje legible del último fallo, truncado a 2000 caracteres. Solo el del último intento (no acumula historia). Debe venir saneado del worker: prohibido volcar rutas de Storage con `auth.uid()`, placas o coordenadas. | SHOULD: es diagnóstico humano. Si se elimina, `error_codigo` sigue permitiendo clasificar el fallo pero se pierde el detalle para depurar un caso concreto; el límite de 2000 y la prohibición de PII son la salvaguarda de L07. |
| `creado_en` | `timestamptz` | not null · `now()` | — | Momento en que se encoló la corrida (coincide con el INSERT y, para la v1, con `reportes.recibido_en`). Inmutable. Visible para el autor vía `v_mis_reportes`. | MUST (L10, L18): da el "recibido y en cola" que la PWA confirma al ciudadano, y es el origen del tiempo de espera en cola (`iniciado_en - creado_en`), distinto del tiempo de proceso. |

**Índices**:

| nombre | columnas | tipo | para qué |
|---|---|---|---|
| PK | `(id)` | btree único | resolución de FK desde las cuatro tablas hijas |
| UNIQUE `(reporte_id, version)` | `(reporte_id, version)` | btree único | impide dos corridas con la misma versión; sirve además la consulta "corridas de este reporte" |
| índice parcial de cola | `(estado) where estado in ('pendiente','en_proceso')` | btree parcial | toma de trabajo y panel de "en vuelo" sin escanear el histórico ya cerrado |

**Triggers y funciones que la tocan**:

| nombre | qué hace |
|---|---|
| `encolar_analisis` (AFTER INSERT, SECURITY DEFINER) | hace `pgmq.send('analisis', {analisis_id, reporte_id, version, intento})`, guarda el `msg_id` y emite el evento de custodia `analisis_encolado` |
| `analisis_transicion_estado` (BEFORE UPDATE) | valida la transición contra la tabla de §4.3 y aborta con `transicion_no_permitida: % -> %` |
| triggers AFTER de custodia | emiten `analisis_iniciado`, `analisis_completado`, `analisis_fallido`, `analisis_reintentado` en `custodia_eventos` |
| `reintentar_analisis(p_analisis_id, p_error_codigo, p_error)` (W) | reencola con `delay = 60 * 2^intento` o, agotados los intentos, deja `fallido`, pasa el reporte a `error_analisis` y archiva con `dlq=true` |
| `cancelar_analisis(p_analisis_id)` (W/trigger) | cancela la corrida y archiva el mensaje cuando el reporte se marca duplicado o purgado |

**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | ✔ c | ✔ c | ✔ | ✔ | ✔ | — | C/Ca: join `reportes.autor_id = auth.uid()`, y solo las columnas `estado`, `version`, `creado_en`, `finalizado_en` a través de `v_mis_reportes` |
| I | — | — | — | — | — | — | **Ningún rol inserta directamente** (redacción corregida por INC-17; la política real no cambia). La versión 1 la inserta `crear_reporte()`, que es SECURITY INVOKER y corre bajo la política del ciudadano dentro de su propia transacción; la versión N+1 la inserta el trigger `decisiones_aplicar` (SECURITY DEFINER, owner `postgres`) cuando una decisión con `accion='devolver'` cierra el caso. En ambos casos el trigger AFTER INSERT `encolar_analisis` encola en `pgmq.q_analisis` y guarda el `msg_id`. La v1 describía aquí un INSERT del administrador «por la ruta devolver», que era una recursión imposible: el administrador inserta en `decisiones`, no en `analisis` |
| U | — | — | — | — | ✔ | — | solo `qtpillo_worker`, y toda transición pasa por `analisis_transicion_estado` |
| D | — | — | — | — | — | — | nadie: el histórico de corridas no se borra |

---

### 3.4.2 `analisis_etapas`

**Propósito**: cada fila es **una etapa del pipeline dentro de una corrida**, con su tiempo de inicio, fin y resultado. El worker inserta la fila al arrancar la etapa (`pendiente`) y la cierra (`ok` | `fallido` | `omitida`) antes de pasar a la siguiente. Esperado: hasta 16 filas por `analisis` (el orden fijo de §4.3: integridad → exif_gps → contexto → duplicados → recaptura → ia_generada → splicing → redaccion → deteccion → ocr_placa → runt → motor_reglas → clasificacion_vlm → embeddings → miniatura → score).

**Cubre**: métrica evaluada "tiempo de procesamiento" (p50/p95 por etapa); L19 (saber *dónde* falló); L16 (`modelo_id` por etapa); C08-E1 · **nivel**: MUST.

**Escribe**: `qtpillo_worker` (INSERT al abrir la etapa, UPDATE al cerrarla). · **Lee**: vista `v_latencias_etapas` (p50/p95 con `percentile_cont`), backoffice V/A para diagnóstico. · **Ciclo de vida / retención**: al reprocesar se crean filas nuevas bajo el `analisis_id` nuevo; las viejas no se tocan. No participa en el purgado por retención (no contiene PII).

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | `uuid` | not null · `gen_random_uuid()` | PK | Identificador de la fila de etapa. No lo referencia nadie; existe por la convención de PK sintética de §1. | SHOULD: con `(analisis_id, etapa)` ya único, la PK sintética es conveniencia (herramientas, PostgREST, Realtime). Eliminarla obligaría a una PK compuesta y a que los clientes la manejen. |
| `analisis_id` | `uuid` | not null | FK → `analisis(id)` · parte de UNIQUE `(analisis_id, etapa)` | Corrida a la que pertenece la etapa. Es también el camino de la RLS: V/A y W ven todo; el ciudadano no ve esta tabla. | MUST: sin ella las latencias no se agregan por corrida y no se puede reconstruir la secuencia de una ejecución. |
| `etapa` | `etapa_analisis` | not null | enum de 16 valores · parte de UNIQUE `(analisis_id, etapa)` | Qué se está ejecutando, en el orden de declaración del enum (§4.1.5), que desde INC-18 coincide con el de ejecución: `integridad`, `exif_gps`, `contexto`, `duplicados`, `recaptura`, `ia_generada`, `splicing`, `redaccion`, `deteccion`, `ocr_placa`, `runt`, `motor_reglas`, `clasificacion_vlm`, `embeddings`, `miniatura`, `score`. Enum y no texto para que la vista de latencias agrupe sobre un dominio cerrado. Para ordenar una corrida se usa siempre `orden`, nunca el enum. | MUST (métrica de tiempo): es la clave de agrupación de p50/p95 "por etapa" que exige el reto. El UNIQUE con `analisis_id` impide que una etapa se registre dos veces y duplique el tiempo. |
| `orden` | `smallint` | not null | — | Posición de la etapa en la secuencia de esta corrida (1..16 según §4.3). Se guarda por fila, en vez de deducirse del enum, porque `pipeline_version` puede reordenar etapas entre versiones del pipeline. | SHOULD: permite reconstruir el diagrama de Gantt de la corrida y detectar etapas ejecutadas fuera de orden. Sin él se puede ordenar por `iniciado_en`, con el riesgo de empates en etapas de milisegundos. |
| `estado` | `estado_etapa` | not null · `'pendiente'` | enum `pendiente`, `ok`, `fallido`, `omitida` | Desenlace de la etapa. `omitida` es un valor de primera clase: por ejemplo `runt` cuando no hubo placa legible, o `motor_reglas` fuera de ciudad con pico y placa. Distinguir `omitida` de `fallido` evita contaminar la tasa de error. | MUST (L19): sin este campo un análisis `completado` no permite saber qué se llegó a ejecutar realmente, y las métricas de fallo por etapa mezclan "no aplicaba" con "se rompió". |
| `modelo_id` | `uuid` | null | FK → `modelos_ia(id)` | Modelo concreto que ejecutó la etapa, cuando la etapa usa uno (ejemplo: la etapa `ia_generada` apunta al detector registrado; `clasificacion_vlm` a `vlm-claude-haiku-4-5`). Null en etapas puramente algorítmicas (`integridad`, `miniatura`). | MUST (L16): es el registro de versión de modelo **a nivel de etapa**, que es donde se mide la latencia; permite responder "el p95 subió cuando cambiamos de versión del detector". |
| `iniciado_en` | `timestamptz` | null | — | Hora del servidor al abrir la etapa. La escribe el worker en el INSERT. | MUST (métrica de tiempo): extremo izquierdo del intervalo por etapa. |
| `finalizado_en` | `timestamptz` | null | — | Hora del servidor al cerrar la etapa, cualquiera sea el `estado` final. Null si el worker murió a mitad (etapa que quedó `pendiente` con `iniciado_en` no nulo: ese es justamente el síntoma de crash). | MUST (métrica de tiempo, L19): cierra el intervalo y su ausencia es la señal de etapa colgada. |
| `duracion_ms` | `integer` | generated stored | `extract(epoch from (finalizado_en - iniciado_en)) * 1000` | Duración de **esta etapa** en milisegundos, calculada por la base. Ejemplo: `clasificacion_vlm = 2 350` ms. Es la columna sobre la que `v_latencias_etapas` aplica `percentile_cont(0.5)` y `percentile_cont(0.95)`. | MUST (métrica evaluada): es literalmente el dato que el reto pide reportar. Generada para que no dependa de la aritmética del worker ni de su reloj. |
| `error` | `text` | null | — | Mensaje del fallo de esta etapa concreta, sin PII. Más específico que `analisis.error_ultimo`, que solo guarda el último. Ejemplo: `onnxruntime: input shape mismatch`. | SHOULD: aísla la causa a la etapa. Si se elimina, un análisis con tres etapas problemáticas solo conserva el mensaje de la última en `analisis.error_ultimo`. |
| `metricas` | `jsonb` | not null · `'{}'` | sin esquema `pg_jsonschema` declarado en la v1 | Contadores de coste y consumo de la etapa. Claves previstas por la v1: `tokens` (entrada/salida del VLM), `costo_usd`, y las llamadas externas realizadas. Ejemplo: `{"tokens_entrada":1820,"tokens_salida":260,"costo_usd":0.0031,"llamadas_externas":["open-meteo","overpass"]}`. Al no estar validado por esquema, es un campo de observabilidad, no un contrato. | SHOULD: sostiene el coste por reporte y el rate-limit de terceros. Si se elimina, el coste solo queda en `clasificaciones` (VLM) y se pierde para las etapas de contexto y OCR; la latencia, en cambio, no se ve afectada. |

**Índices**:

| nombre | columnas | tipo | para qué |
|---|---|---|---|
| PK | `(id)` | btree único | acceso puntual por identificador |
| UNIQUE `(analisis_id, etapa)` | `(analisis_id, etapa)` | btree único | impide registrar dos veces la misma etapa y sirve la consulta "etapas de esta corrida" y el join de `v_latencias_etapas` |

**Triggers y funciones que la tocan**:

| nombre | qué hace |
|---|---|
| `v_latencias_etapas` (vista, `security_invoker`) | agrega `duracion_ms` con `percentile_cont` para dar p50/p95 por etapa y el total por análisis |

*(la v1 no declara ningún trigger propio sobre esta tabla; `duracion_ms` es una columna generada, no un trigger).*

**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | — | — | ✔ | ✔ | ✔ | — | el ciudadano no ve el detalle interno del pipeline (L07 minimización de la exposición) |
| I | — | — | — | — | ✔ | — | solo `qtpillo_worker`, al abrir la etapa |
| U | — | — | — | — | ✔ | — | solo `qtpillo_worker`, al cerrarla |
| D | — | — | — | — | — | — | nadie |

---

### 3.4.3 `senales_antifraude`

**Propósito**: cada fila es **una señal individual del ensemble anti-fraude** evaluada en una corrida, con su valor crudo, su normalización a 0-100, el peso vigente y su contribución al score. Es la tabla de la explicabilidad: el "score card" del **backoffice** (validador y administrador) se arma leyendo estas filas; el ciudadano no lo ve, por la misma razón que no ve el score (D12 / INC-06). Esperado: ~12 filas por `analisis` (una por clave de `configuraciones('pesos_senales')`), multiplicadas por evidencia en las señales que son por imagen.

**Cubre**: L11 autenticidad (puntaje que detecte manipuladas, IA, pantalla, repetidas); L13 coherencia; L15 explicabilidad; L16 (`modelo_id` por señal); C09-E1 · **nivel**: MUST.

**Escribe**: `qtpillo_worker`, una fila por señal a medida que la etapa correspondiente termina. · **Lee**: la etapa `score` para componer `scores.score_card`; el backoffice del validador y del administrador. **El ciudadano autor no la lee** (D12 / INC-06): mostrarle el desglose equivale a mostrarle el score, porque la suma de `contribucion` *es* el score. · **Ciclo de vida / retención**: append-only, sin UPDATE ni DELETE para ningún rol; al reprocesar se generan filas nuevas bajo el `analisis_id` nuevo y las anteriores quedan como evidencia de la corrida anterior. No contiene PII, así que sobrevive al purgado.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | `uuid` | not null · `gen_random_uuid()` | PK | Identificador de la señal evaluada. Permite citar una señal concreta desde un informe o un ticket. | SHOULD: el UNIQUE `(analisis_id, clave, evidencia_id)` ya identifica la fila; la PK sintética es la convención de §1 y evita claves compuestas de tres columnas en clientes y en Realtime. |
| `analisis_id` | `uuid` | not null | FK → `analisis(id)` · parte del UNIQUE | Corrida que produjo la señal. Es el camino de la RLS del autor: `senales → analisis → reportes.autor_id`. | MUST (L11): sin él las señales no se agrupan en un ensemble y no se puede recalcular el score de una corrida concreta. |
| `evidencia_id` | `uuid` | null | FK → `evidencias(id)` · parte del UNIQUE NULLS NOT DISTINCT | **Null significa "señal a nivel de reporte"** (ejemplo: `gps_en_ciudad`, `hora_vs_sol`, `clima_coherente`, que se evalúan una vez por reporte). No nulo cuando la señal es por imagen (`moire_fft`, `ia_generada_prob`, `splicing_prob`, `phash_dup` por foto). | MUST (L15): distingue "esta foto es una recaptura" de "este reporte tiene GPS incoherente", que son afirmaciones de alcance distinto ante un validador. El `NULLS NOT DISTINCT` del UNIQUE es lo que hace que la señal de reporte no se pueda duplicar. |
| `familia` | `familia_senal` | not null | enum `metadatos`, `gps_hora`, `contexto`, `duplicado`, `recaptura`, `ia_generada`, `splicing`, `procedencia`, `hash_cliente`, `calidad` | Grupo de la señal, para agregar el score card por bloque temático ("coherencia", "manipulación", "duplicados") en lugar de listar 12 líneas planas. Ejemplo: `moire_fft` → `recaptura`; `exif_consistente` → `metadatos`. | MUST (L11, L15): la agrupación por familia es lo que hace legible la explicación al ciudadano; además es la condición del CHECK que exige `modelo_id` en las familias de inferencia. |
| `clave` | `text` | not null | CHECK `~ '^[a-z][a-z0-9_]{2,39}$'` · parte del UNIQUE | Nombre estable de la señal, que debe coincidir con una clave de `configuraciones('pesos_senales')`. El patrón exige 3 a 40 caracteres, obliga a que el **primero** sea una letra minúscula y admite **dígitos en posición no inicial**; sigue prohibiendo mayúsculas, espacios y guiones. Ese cambio (INC-04) es lo que permite registrar `c2pa_valida`, que tiene peso 0,05 en el seed y que el patrón anterior `^[a-z_]{3,40}$` rechazaba por el `2`. Catálogo de la v1: `hash_coincide`, `gps_en_ciudad`, `hora_vs_sol`, `clima_coherente`, `osm_coherente`, `phash_dup`, `embedding_near_dup`, `moire_fft`, `ia_generada_prob`, `splicing_prob`, `c2pa_valida`, `exif_consistente`. | MUST (L11, L12): es la junta entre la señal medida y su peso configurado. Sin una clave estable, cambiar la configuración de pesos rompería silenciosamente el cálculo del score; y con el patrón antiguo la señal de procedencia C2PA no se podía insertar, de modo que los pesos sembrados no sumarían 1,00 en la práctica. |
| `valor` | `numeric(10,4)` | null | sin CHECK de rango (a propósito) | **Valor crudo, en la unidad natural de la señal**, sin normalizar: una probabilidad (`ia_generada_prob = 0.8710`), una distancia Hamming de pHash (`phash_dup = 6.0000`), una similitud coseno (`embedding_near_dup = 0.9430`), un delta de grados (`hora_vs_sol`). No es comparable entre señales. | MUST (L15 explicabilidad): es el dato que un perito o un revisor necesita para reproducir la señal. Sin él solo queda el `puntaje` ya normalizado, y no se puede auditar la función de normalización. |
| `valor_bool` | `boolean` | null | — | Valor crudo cuando la señal es **binaria** en vez de continua: `hash_coincide` (el sha256 del cliente coincide con el del servidor), `gps_en_ciudad`, `c2pa_valida`, `exif_consistente`. Se usa `valor_bool` **o** `valor`, no ambos. | SHOULD: se podría codificar como `valor = 0/1`, pero entonces "falso" y "valor crudo cero" serían indistinguibles y el score card mostraría `0.0000` donde debe decir "no". Eliminarlo obliga a esa ambigüedad. |
| `puntaje` | `numeric(5,2)` | not null | CHECK `0 <= puntaje <= 100` | **Valor normalizado a la escala común 0-100, donde 100 = auténtico** y 0 = máxima sospecha. Lo produce el worker aplicando la función de normalización de la señal sobre `valor`/`valor_bool`. Ejemplo: `ia_generada_prob` crudo 0,871 → `puntaje = 12.90`. | MUST (L11): es la única columna comparable entre señales y el multiplicando del score compuesto. Sin normalización no existe un score 0-100 único. |
| `peso` | `numeric(5,4)` | not null | — | **Snapshot** del peso de esta clave en `configuraciones('pesos_senales')` vigente al momento de la corrida (los 12 pesos suman 1,00, validado por trigger en `configuraciones`). Ejemplo: `moire_fft = 0.1500`. Se copia, no se referencia, para que la fila siga siendo explicable si mañana se publica una v2 de pesos. | MUST (L11, L12, L16): sin el snapshot, releer un score antiguo con los pesos nuevos daría un resultado distinto al registrado, y la explicación dejaría de cuadrar con el número. |
| `contribucion` | `numeric(6,2)` | generated stored | `round(puntaje * peso, 2)` | **Aporte en puntos de esta señal al score final**: producto del puntaje normalizado por el peso, redondeado a 2 decimales. Ejemplo: `puntaje 12.90 × peso 0.1500 = 1.94`. La suma de las contribuciones de las 12 señales es el `scores.score`. | MUST (L11, C09-E1): es la línea del score card que hace auditable la aritmética. Generada por la base para que el worker no pueda escribir una contribución que no se derive de puntaje y peso. |
| `modelo_id` | `uuid` | null | FK → `modelos_ia(id)` · CHECK: not null si `familia in ('ia_generada','recaptura','splicing','duplicado')` | Modelo o algoritmo registrado que produjo la señal, apuntando a `modelos_ia` (`clave`, `nombre`, `version`, `licencia`). Null en señales deterministas de metadatos o contexto (comparar un sha256 no tiene "modelo"). | MUST (L16 "versión del modelo por resultado"): el CHECK convierte el lineamiento en una restricción dura precisamente en las cuatro familias que sí dependen de un modelo. Sin él una señal de IA quedaría sin trazabilidad de versión. |
| `explicacion` | `text` | not null | CHECK `length(explicacion) <= 300` | **Frase en lenguaje natural, en español, dirigida a una persona** (validador o ciudadano), que dice por qué esta señal puntuó así. Ejemplo: `La imagen presenta patrón de muaré compatible con foto de pantalla (energía en banda 0,3-0,4).` El límite de 300 caracteres fuerza que sea una frase, no un volcado. | MUST (L15 explicabilidad, criterio evaluado): es el texto que se muestra en el score card. Es `not null` porque una señal sin explicación no es explicable, y ese es el punto de la tabla. |
| `detalle` | `jsonb` | not null · `'{}'` | sin esquema `pg_jsonschema` declarado en la v1 | Contexto estructurado de la señal, con claves que dependen de `clave`. Como la v1 no lo valida contra un esquema, es un campo de diagnóstico, no un contrato: ilustrativamente `phash_dup` → `{"evidencia_similar_id":"…","hamming":6,"umbral":6}`; `hora_vs_sol` → `{"elevacion_solar_deg":-4.2,"esperado":"noche"}`. | MAY: si se elimina, quedan `valor`, `puntaje` y `explicacion`, que ya sostienen L11 y L15. Se pierde el detalle reproducible de una señal concreta (con qué evidencia colisionó el pHash, qué banda de frecuencia disparó el muaré), que es lo que se necesita al depurar un falso positivo. |

**Índices**:

| nombre | columnas | tipo | para qué |
|---|---|---|---|
| PK | `(id)` | btree único | acceso puntual |
| UNIQUE NULLS NOT DISTINCT | `(analisis_id, clave, evidencia_id)` | btree único | garantiza una sola evaluación por señal, corrida y evidencia — incluyendo el caso `evidencia_id is null` (señal de reporte); es además el índice que sirve la lectura completa del score card de una corrida |

**Triggers y funciones que la tocan**:

| nombre | qué hace |
|---|---|
| *(ninguno propio en la v1)* | `contribucion` es columna generada; la coherencia de peso ↔ configuración la garantiza el trigger de suma = 1,00 sobre `configuraciones`, no un trigger de esta tabla |

**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | — | — | ✔ | ✔ | ✔ | — | **C/Ca sin política** (D12 / INC-06): el score card es superficie de backoffice, no de la PWA ciudadana. Exponer `puntaje`, `peso` y `contribucion` al autor le diría exactamente qué señal bajar para pasar el umbral la próxima vez |
| I | — | — | — | — | ✔ | — | solo `qtpillo_worker` |
| U | — | — | — | — | — | — | append-only: una señal registrada no se corrige, se vuelve a correr el análisis |
| D | — | — | — | — | — | — | nadie |

---

### 3.4.4 `scores`

**Propósito**: cada fila es **el score compuesto de autenticidad de una corrida y la decisión de umbral que se derivó de él**, con snapshot de las dos configuraciones (pesos y umbrales) que lo produjeron y del score card completo. Se escribe en la etapa `score`, al final del pipeline. Esperado: 1 fila por `analisis` (la máquina de estados exige ≥1 para pasar a `completado`); `reportes.score_vigente_id` apunta a la última.

**Cubre**: L11 autenticidad; L12 umbral (baja confianza → descarte o revisión humana); C09-E1 · **nivel**: MUST.

**Escribe**: `qtpillo_worker` (INSERT único). · **Lee**: trigger de transición de `reportes` (`descartar` vs `en_revision`), backoffice del **validador y del administrador**, vista `v_metricas_fraude` (cruza `decision_umbral` con `dataset_muestras.etiqueta_fraude`). **El ciudadano autor NO lee esta tabla** (D12 / INC-06): el score se captura íntegro, pero es métrica interna y no se expone a quien envió la evidencia. · **Ciclo de vida / retención**: append-only; al reprocesar nace un score nuevo y `reportes.score_vigente_id` se repunta, sin borrar el anterior. Sobrevive al purgado del reporte (no contiene PII).

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | `uuid` | not null · `gen_random_uuid()` | PK | Identificador del score. Lo referencian `reportes.score_vigente_id` y `decisiones.score_id` (qué score tenía a la vista el validador cuando decidió). | MUST: es la referencia que ata la decisión humana al número concreto que la sustentó (L22, debido proceso). |
| `analisis_id` | `uuid` | not null | FK → `analisis(id)` | Corrida que produjo el score. Da acceso a las `senales_antifraude` que lo componen. | MUST (L11): sin él el score es un número sin desglose y se rompe el vínculo con la explicación. |
| `reporte_id` | `uuid` | not null | FK → `reportes(id)` · parte del índice `(reporte_id, calculado_en desc)` | **Desnormalización deliberada**: el reporte se alcanza por `analisis`, pero repetirlo aquí evita un join en cada evaluación de las políticas RLS de V/A/W y sostiene el índice de "último score de este reporte". | SHOULD (rendimiento de RLS, decisión explícita de la v1): si se elimina, las políticas del backoffice pasan a exigir un join a dos saltos evaluado por fila. La contrapartida es el riesgo de divergencia con `analisis.reporte_id`, que ningún trigger de la v1 vigila. |
| `configuracion_pesos_id` | `uuid` | not null | FK → `configuraciones(id)` | Fila exacta de `configuraciones` con `clave='pesos_senales'` que se usó (el JSON de 12 pesos que suman 1,00). Es un puntero a la configuración inmutable, no una copia. | MUST (L12, L16): permite reproducir el cálculo años después. Como `configuraciones` es inmutable salvo `vigente_hasta`, el puntero es tan bueno como una copia y no duplica el JSON. |
| `configuracion_umbrales_id` | `uuid` | not null | FK → `configuraciones(id)` | Fila de `configuraciones` con `clave='umbrales_score'` vigente al calcular (v1: `{"umbral_bajo":40,"umbral_alto":70}`). | MUST (L12): la decisión de umbral solo es defendible si consta contra qué política de umbrales se tomó. |
| `score` | `numeric(5,2)` | not null | CHECK `0 <= score <= 100` | **Score compuesto de autenticidad, 0-100, donde 100 = plenamente auténtico.** Es la suma de las `contribucion` de las señales de la corrida. Ejemplo: `72.40`. | MUST (L11, criterio evaluado "detección de fraude"): es el número que el reto pide producir y sobre el que se calculan precisión, recall y F1 en `v_metricas_fraude`. |
| `umbral_bajo` | `numeric(5,2)` | not null | referenciado por el trigger de coherencia | **Snapshot del umbral inferior** copiado de la configuración de umbrales (v1: 40). Por debajo, el reporte se descarta sin intervención humana. | MUST (L12): guardado por valor, y no solo por FK, para que la fila sea legible y verificable sin resolver el JSON de configuración; es lo que el trigger compara contra `score`. |
| `umbral_alto` | `numeric(5,2)` | not null | referenciado por el trigger de coherencia | **Snapshot del umbral superior** (v1: 70). Por encima, la decisión es `aceptar` — que aun así va a revisión humana, porque la IA nunca sanciona sola (L22). | MUST (L12, L22): fija la frontera de las tres bandas y deja constancia de que "aceptar" no equivale a "aprobar". |
| `decision_umbral` | `decision_umbral` | not null | enum `descartar`, `revisar`, `aceptar` · trigger valida coherencia con `score`, `umbral_bajo`, `umbral_alto` | Banda en la que cayó el score y, por tanto, el destino del reporte: `descartar` (score < bajo → `reportes.descartado`), `revisar` (bajo ≤ score < alto), `aceptar` (score ≥ alto → igualmente `en_revision`). Ejemplos de C09-E1: 35 → `descartar`, 55 → `revisar`, 80 → `aceptar`. | MUST (L12, L22): materializa la decisión de umbral como dato auditado en lugar de recalcularla en cada lectura. El trigger de coherencia impide registrar un score 80 con decisión `descartar`. |
| `score_card` | `jsonb` | not null | CHECK `pg_jsonschema` esquema **`score_card.v1`** | **Snapshot del desglose completo** en el formato `[{clave, familia, puntaje, peso, contribucion, explicacion}]`, una entrada por señal. Es lo que consumen la PWA, el backoffice y la herramienta MCP `consultar_expediente` sin tener que reconstruir el join a `senales_antifraude`. | MUST (L15 explicabilidad, contrato de integración): al estar validado contra `score_card.v1` es un contrato estable entre base, API, PWA y MCP. Es redundante con `senales_antifraude` a propósito: esa tabla es la fuente auditable, esta es la vista congelada y transportable. |
| `calculado_en` | `timestamptz` | not null · `now()` | parte del índice `(reporte_id, calculado_en desc)` | Hora del servidor en que se cerró el cálculo. Ordena los scores de un mismo reporte cuando hubo reprocesos. | MUST (L10): sin marca temporal del servidor no se puede determinar cuál es el score vigente ni ordenar el histórico de corridas. |

**Índices**:

| nombre | columnas | tipo | para qué |
|---|---|---|---|
| PK | `(id)` | btree único | resolución de `reportes.score_vigente_id` y `decisiones.score_id` |
| índice de histórico | `(reporte_id, calculado_en desc)` | btree | "último score de este reporte" y el listado ordenado de scores tras un reproceso |

**Triggers y funciones que la tocan**:

| nombre | qué hace |
|---|---|
| trigger de coherencia score ↔ umbrales (BEFORE INSERT) | aborta si `decision_umbral` no corresponde a la banda en que cae `score` respecto de `umbral_bajo`/`umbral_alto` |
| trigger AFTER de custodia | emite `custodia_eventos('score_calculado', {score_id, score_x100:int, decision_umbral, config_pesos_id, config_umbrales_id})` — el score va multiplicado por 100 porque el payload de custodia prohíbe decimales |
| `reportes_transicion_estado` (indirecto) | consume `decision_umbral` para llevar el reporte a `descartado` o a `en_revision` con número de expediente |

**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | — | — | ✔ | ✔ | ✔ | — | **C/Ca sin política** (D12 / INC-06): el autor no ve su score ni por tabla ni por vista. Darle un marcador numérico a quien envió la evidencia le permitiría calibrar falsificaciones por ensayo y error, subiendo el score reporte a reporte hasta cruzar el umbral. V/A lo leen entero en el backoffice (score card explicable) y W lo escribe. La retroalimentación que exige L18 la cubre `reportes.estado` a través de `v_mis_reportes` |
| I | — | — | — | — | ✔ | — | solo `qtpillo_worker`, en la etapa `score` |
| U | — | — | — | — | — | — | append-only: un score no se corrige, se recalcula en una corrida nueva |
| D | — | — | — | — | — | — | nadie |

---

### 3.4.5 `clasificaciones`

**Propósito**: cada fila es **una candidata de infracción propuesta por una fuente** — el modelo visión-lenguaje, el motor de reglas de pico y placa, o un humano al aprobar. Se escriben en las etapas `clasificacion_vlm` y `motor_reglas`, y la humana la inserta el trigger `decisiones_aplicar`. Esperado: 1-2 filas de IA por corrida, más 1 humana si el reporte se aprueba; `reportes.clasificacion_vigente_id` apunta a la que manda.

**Cubre**: L03 debido proceso; L14 clasificación con código y artículo CNT mostrando en qué se basó; L15 explicabilidad; L16 versión del modelo; L23 seguridad del modelo (guardrails); C10-E1, C10-E2, C11-E1 · **nivel**: MUST.

**Escribe**: `qtpillo_worker` (`fuente in ('vlm','motor_reglas')`) · trigger `decisiones_aplicar` (`fuente='humano'`, SECURITY DEFINER). · **Lee**: backoffice del validador (es la propuesta que confirma o corrige), ciudadano autor una vez el reporte alcanza `en_revision`, vista `v_metricas_clasificacion` (accuracy vs `dataset_muestras.codigo_esperado`), herramienta MCP `consultar_expediente`. · **Ciclo de vida / retención**: append-only; al reprocesar se añaden candidatas nuevas y se repunta `clasificacion_vigente_id`. El purgado del reporte no borra estas filas (no llevan PII directa: `razonamiento` debe describir la conducta, no a la persona).

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | `uuid` | not null · `gen_random_uuid()` | PK | Identificador de la candidata. Lo referencian `reportes.clasificacion_vigente_id` y `decisiones.clasificacion_ia_id` (qué propuso la IA cuando el validador decidió). | MUST (L22): es lo que permite contrastar "la IA propuso C.02.a" contra "el validador confirmó C.14", que es la evidencia de que la revisión humana es real y no un sello automático. |
| `analisis_id` | `uuid` | null | FK → `analisis(id)` · CHECK: not null si `fuente <> 'humano'` | Corrida que la generó. Null solo en la clasificación humana, que no proviene de un análisis sino de una decisión. | MUST (L16): ata la propuesta de IA a la corrida, a su `pipeline_version` y a sus latencias. El CHECK impide que una propuesta de IA quede huérfana de corrida. |
| `reporte_id` | `uuid` | not null | FK → `reportes(id)` · parte del índice `(reporte_id, creado_en desc)` | Reporte clasificado. Presente incluso cuando hay `analisis_id`, porque la clasificación humana no tiene corrida y necesita ancla propia. | MUST: es el único camino común a las tres fuentes hacia la raíz del agregado, y la base de la política RLS del autor. |
| `fuente` | `fuente_clasificacion` | not null | enum `vlm`, `motor_reglas`, `humano` | Quién produjo la candidata. Gobierna casi todos los CHECK condicionales de la tabla: qué campos son obligatorios, qué esquema JSON se valida y quién puede insertar la fila. | MUST (L14, L22): separar la propuesta de la máquina del acto humano es el núcleo del debido proceso; sin esta columna las dos se confundirían en la misma tabla. |
| `codigo_infraccion` | `text` | null | FK → `infracciones(codigo)` | Código de la Resolución 3027 (`C.02`, `C.14`, `C.24`, `B.03`…). **Null es un valor con significado: "sin infracción evidenciable"**, que es una salida legítima del VLM y no un error. | MUST (L03, L14): es el dato normativo que el reto exige — tipo de infracción con su artículo CNT, que se alcanza vía `infracciones`. Sin él la clasificación no es accionable. |
| `literal` | `text` | null | FK compuesta `(codigo_infraccion, literal)` → `infraccion_literales` | Literal del código (`a`, `b`, … ; C.02 tiene 13). La FK **compuesta** es lo que impide un par imposible como `C.02` + literal `z` (C03-E2). | MUST (L03, L14): en el CNT el literal cambia la conducta y el valor del comparendo; clasificar solo por código dejaría el expediente incompleto para el proceso sancionatorio. |
| `confianza` | `numeric(5,4)` | not null | CHECK `0 <= confianza <= 1` (humano = 1) | Confianza de la fuente en su propia propuesta, en escala 0..1 con 4 decimales (`0.8730`). Por convención la fuente `humano` escribe exactamente `1`, porque la decisión de una persona no es probabilística. | MUST (L12, L15): permite al backoffice ordenar y priorizar candidatas y, junto con `v_metricas_clasificacion`, calibrar el modelo. Es escala 0..1 (probabilidad del modelo), distinta de la escala 0-100 del score anti-fraude: no deben mezclarse. |
| `razonamiento` | `text` | not null | ≤ 2000 chars | **Texto en español que explica "en qué se basó"**: la cadena de razonamiento resumida del VLM, la traza de la regla aplicada, o el motivo del validador. Ejemplo: `Vehículo detenido sobre cebra peatonal demarcada, sin conductor a bordo, con paso peatonal obstruido.` | MUST (L14, criterio evaluado de explicabilidad): el reto pide explícitamente mostrar en qué se basó la clasificación. Es `not null`: una clasificación sin razonamiento no es utilizable en un proceso sancionatorio. |
| `evidencia_visual` | `jsonb` | not null · `'[]'` | formato `[{evidencia_id, bbox, descripcion}]` | **Anclaje visual del razonamiento**: qué región de qué foto sustenta la afirmación. `bbox` normalizado `[x,y,w,h]` en 0..1, para poder dibujar el overlay a cualquier resolución. Ejemplo: `[{"evidencia_id":"…","bbox":[0.31,0.44,0.22,0.19],"descripcion":"cebra obstruida"}]`. | MUST (L15, L07): es lo que permite pintar el overlay en el backoffice **sin almacenar una imagen anotada** — la decisión de minimización P1. Sin este campo habría que guardar un JPEG con recuadros, es decir, una copia más de la evidencia. |
| `respuesta_cruda` | `jsonb` | null | CHECK `pg_jsonschema` esquema **`vlm_salida.v1`** cuando `fuente='vlm'` | Salida literal del modelo visión-lenguaje, tal cual llegó, validada contra el esquema `vlm_salida.v1`. Null en `motor_reglas` y `humano`. Es el original del que se derivaron `codigo_infraccion`, `literal`, `confianza` y `razonamiento`. | SHOULD (L16, auditoría del modelo): permite reprocesar el parseo o reclamar contra el proveedor sin volver a llamar al modelo. Si se elimina se pierde la capacidad de auditar la traducción salida-del-modelo → columnas, y toda discrepancia se vuelve indemostrable. |
| `detalle` | `jsonb` | not null · `'{}'` | CHECK `pg_jsonschema` esquema **`motor_reglas.v1`** cuando `fuente='motor_reglas'` | Traza determinista del motor de pico y placa, con las claves `{regla_id, placa_hash, digito, dia_semana, hora_local, es_dia_habil, festivo, en_franja, regla_verificada, exenta}`. Nótese `placa_hash` y no la placa: el detalle es reproducible sin exponer el dato personal. `regla_verificada` indica si la regla aplicada ya fue cotejada contra la fuente oficial. | MUST (L03, L14 C.14, L07): C.14 no es una apreciación visual sino el resultado de una regla; sin la traza no es defendible. `regla_verificada=false` es la marca honesta de que la rotación de dígitos aún no está cotejada (gap 🟡 de la spec). |
| `esquema_valido` | `boolean` | not null | — | Resultado de la validación de esquema **hecha en el worker**, antes del INSERT. Complementa el CHECK de `pg_jsonschema`: el CHECK impide guardar basura, esta columna registra que la comprobación se ejecutó y con qué resultado. | SHOULD (L23): en el camino feliz siempre será `true` porque el CHECK rechazaría lo contrario; su valor está en dejar constancia explícita de la comprobación en el expediente. Si se elimina, la validación sigue ocurriendo pero deja de ser visible como dato. |
| `guardrails` | `jsonb` | not null · `'{}'` | claves `{texto_en_imagen, inyeccion_sospechosa, salida_truncada, fuera_de_catalogo}` | **Resultado de las defensas contra entradas malintencionadas**: si la foto contenía texto (posible inyección de prompt escrita en un cartel), si se detectó un intento de inyección, si la salida del modelo llegó truncada, o si propuso un código fuera del catálogo Res. 3027. Ejemplo: `{"texto_en_imagen":true,"inyeccion_sospechosa":false,"salida_truncada":false,"fuera_de_catalogo":false}`. | MUST (L23 seguridad del modelo, criterio evaluado): es la evidencia por clasificación de que el sistema trató el contenido de la imagen como dato y no como instrucción. Sin este campo no hay forma de demostrar la defensa ni de medirla sobre las muestras adversariales del dataset. |
| `modelo_id` | `uuid` | null | FK → `modelos_ia(id)` · CHECK not null si `fuente in ('vlm','motor_reglas')` | Modelo o motor exacto que produjo la candidata: apunta a la fila de `modelos_ia` con `clave`, `nombre`, `version` y `licencia` (ejemplo `vlm-claude-haiku-4-5`). Null solo en `humano`. | MUST (L16 "versión del modelo por resultado", criterio evaluado): junto con `prompt_version` es exactamente lo que el reto exige registrar. El CHECK lo vuelve inevitable en las dos fuentes automáticas. |
| `prompt_version` | `text` | null | CHECK not null si `fuente='vlm'` | **Versión del prompt** con el que se interrogó al VLM, ejemplo `p3`. Se distingue de `modelos_ia.version` (la versión del modelo del proveedor): el mismo modelo con otro prompt produce otro comportamiento, así que ambas identidades son necesarias. `modelos_ia` la lleva también, y aquí se copia por resultado. | MUST (L16, C10-E2): es la mitad del par que identifica el comportamiento reproducible. Sin ella, dos clasificaciones del mismo modelo con prompts distintos serían indistinguibles y la métrica de accuracy no sería atribuible. |
| `traza_id` | `text` | null | id de traza Langfuse | Identificador de la traza de observabilidad del LLM, para saltar del expediente a la ejecución completa (mensajes, tokens, reintentos) en la herramienta externa. | MAY: es un puente a un sistema fuera del alcance del modelo. Si se elimina, el expediente sigue siendo completo y auditable dentro de Postgres; se pierde el salto directo a la traza del proveedor al depurar una salida rara. |
| `tokens_entrada` | `integer` | null | — | Tokens consumidos en el prompt de esta llamada al VLM (incluye la imagen tokenizada). Ejemplo: `1820`. | MAY: sirve para el coste y para detectar prompts que crecen. Duplica lo que puede ir en `analisis_etapas.metricas`. Si se elimina, el coste por clasificación deja de estar en la propia fila y hay que ir a la etapa. |
| `tokens_salida` | `integer` | null | — | Tokens generados por el modelo en la respuesta. Ejemplo: `260`. Un valor pegado al máximo configurado es la pista de una `salida_truncada`. | MAY: apoya el guardrail de truncamiento y el coste. Su eliminación no rompe ninguna capacidad; se pierde la señal barata de truncado. |
| `costo_usd` | `numeric(10,6)` | null | — | Coste monetario de esta llamada en dólares, con 6 decimales para poder registrar fracciones de centavo (`0.003100`). | MAY: es dato de operación, no de expediente. Si se elimina, el coste sigue disponible agregado en `analisis_etapas.metricas`; se pierde el coste por clasificación individual. |
| `creado_por` | `uuid` | null | FK → `auth.users(id)` · CHECK not null si `fuente='humano'` | Persona que emitió la clasificación humana; lo fija el trigger `decisiones_aplicar` con el `validador_id` de la decisión. Null en las fuentes automáticas. | MUST (L21 audit log, L22): "cada decisión con quién". Sin esta columna la clasificación humana sería anónima y la validación humana dejaría de ser atribuible. |
| `creado_en` | `timestamptz` | not null · `now()` | parte del índice `(reporte_id, creado_en desc)` | Hora del servidor en que se registró la candidata. Ordena el histórico de propuestas de un reporte y determina cuál es la más reciente. | MUST (L10): fija el orden temporal entre propuesta de la IA y confirmación humana, que es lo que demuestra que la persona decidió *después* de ver la propuesta. |

**Índices**:

| nombre | columnas | tipo | para qué |
|---|---|---|---|
| PK | `(id)` | btree único | resolución de `reportes.clasificacion_vigente_id` y `decisiones.clasificacion_ia_id` |
| índice de histórico | `(reporte_id, creado_en desc)` | btree | panel del validador: todas las candidatas de un reporte, la más reciente primero |
| índice por código | `(codigo_infraccion)` | btree | estadísticas por tipo de infracción y `v_metricas_clasificacion` (accuracy por código) |

**Triggers y funciones que la tocan**:

| nombre | qué hace |
|---|---|
| trigger AFTER de custodia | emite `custodia_eventos('clasificacion_generada', {clasificacion_id, fuente, codigo, literal, confianza_x10000:int, modelo_id, prompt_version, esquema_valido})` — la confianza va ×10 000 porque el payload de la cadena prohíbe decimales |
| `decisiones_aplicar` (AFTER INSERT en `decisiones`, SECURITY DEFINER) | al aprobar, inserta la fila `fuente='humano'`, `confianza=1`, `creado_por=validador_id` y fija `reportes.clasificacion_vigente_id` |
| CHECKs `pg_jsonschema` | validan `respuesta_cruda` contra `vlm_salida.v1` y `detalle` contra `motor_reglas.v1` según `fuente` |

**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | ✔ c | ✔ c | ✔ | ✔ | ✔ | — | C/Ca: join a `reportes.autor_id = auth.uid()` **y solo si el reporte alcanzó `en_revision` o posterior** — no se le muestra una acusación que todavía no pasó el umbral; columnas restringidas |
| I | — | — | — | — | ✔ | — | `qtpillo_worker` para `vlm` y `motor_reglas`; la fila `humano` la inserta el trigger `decisiones_aplicar` (SECURITY DEFINER), no un rol directamente |
| U | — | — | — | — | — | — | append-only: corregir una clasificación es emitir otra, no editar la anterior |
| D | — | — | — | — | — | — | nadie |

---

### 3.4.6 `vehiculos_reporte`

**Propósito**: cada fila es **un vehículo detectado en una evidencia**; exactamente uno por reporte puede marcarse como el vehículo objeto de la infracción, y solo ese lleva placa reconocida por OCR y un snapshot mínimo del RUNT. Se escribe en las etapas `deteccion`, `ocr_placa` y `runt`. Esperado: 1..N filas por reporte (todos los vehículos visibles), de las cuales como máximo una con `es_objetivo = true`.

**Cubre**: L15 explicabilidad (mostrar vehículo y placa); L07 minimización (snapshot RUNT sin datos del propietario); L14 C.14 (la placa alimenta el motor de pico y placa); L16 (`modelo_ocr_id`); C10-E3 · **nivel**: MUST.

**Escribe**: `qtpillo_worker` (INSERT en detección, UPDATE al añadir placa y RUNT). · **Lee**: backoffice del validador, motor de reglas (dígito de la placa), índice de reincidencia por placa, ciudadano autor **a través de una vista que excluye `runt_snapshot`**. · **Ciclo de vida / retención**: `ejecutar_retencion()` pone `placa` a null al purgar el expediente; la fila y el resto de campos permanecen para que la cadena de custodia no quede con referencias rotas.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | `uuid` | not null · `gen_random_uuid()` | PK | Identificador del vehículo detectado dentro del reporte. No es un identificador del vehículo del mundo real (ese sería la placa): es de esta detección. | MUST: sin PK no se puede referenciar una detección concreta desde el backoffice ni actualizar sus campos de OCR y RUNT en etapas posteriores. |
| `reporte_id` | `uuid` | not null | FK → `reportes(id)` · índice único parcial `(reporte_id) where es_objetivo` | Reporte en el que se detectó. Es el ancla de RLS y la columna sobre la que actúa el índice único parcial que garantiza un solo objetivo. | MUST: un vehículo detectado solo tiene sentido dentro de su reporte; además es lo que `ejecutar_retencion()` usa para localizar las placas a anular. |
| `evidencia_id` | `uuid` | not null | FK → `evidencias(id)` | Foto concreta en la que se hizo la detección. Un mismo vehículo visible en dos fotos genera dos filas: la tabla registra detecciones, no entidades deduplicadas. | MUST (L15): el `bbox` solo tiene sentido junto a la imagen a la que pertenece; sin `evidencia_id` el recuadro no se puede dibujar. |
| `es_objetivo` | `boolean` | not null · `false` | índice único parcial `(reporte_id) where es_objetivo` | Marca el vehículo **al que se atribuye la infracción**, frente a los demás vehículos de la escena. El índice único parcial impone que haya como máximo uno por reporte (C10-E3: el segundo INSERT con `true` falla). | MUST (L03, L05): sin esta distinción no se sabe a quién se imputa la conducta, y la redacción de placas de terceros (EgoBlur) no tendría a quién exceptuar. Es también la condición del índice de reincidencia. |
| `bbox` | `jsonb` | not null | formato `[x,y,w,h]` normalizado 0..1 | Recuadro del vehículo dentro de la evidencia, en coordenadas **normalizadas** (fracción del ancho y alto), no en píxeles, para que el overlay funcione con cualquier miniatura o resolución. Ejemplo: `[0.12,0.38,0.44,0.35]`. | MUST (L15, L07): es lo que permite mostrar "aquí está el vehículo" sin guardar una imagen anotada (P1). Normalizado y no en píxeles porque las derivadas se reescalan. |
| `tipo_vehiculo` | `tipo_vehiculo` | null | enum `carro`, `moto`, `taxi`, `bus`, `camion`, `bicicleta`, `otro` | Clase detectada por el modelo de visión. Determina qué regla de pico y placa aplica (las reglas de Medellín distinguen carro y moto y usan dígitos distintos: último vs. primero). | MUST (L14 C.14): sin la clase no se puede seleccionar la regla correcta en `reglas_pico_placa`. Es nullable porque una detección puede ser ambigua y el pipeline debe seguir en vez de abortar. |
| `placa` | `text` | null | CHECK `~ '^[A-Z]{3}[0-9]{2}[0-9A-Z]$'` · índice `(placa) where es_objetivo` | Placa leída por OCR, en mayúsculas y sin guion. El patrón cubre el formato colombiano de automóvil (`ABC123`) y de motocicleta (`ABC12D`); `AB123` es rechazada (C10-E3). **Es dato personal indirecto**: `ejecutar_retencion()` la anula al purgar el expediente. | MUST (L14, L15): sin placa no hay ni pico y placa ni identificación del vehículo imputado. El CHECK evita que lecturas basura del OCR contaminen el índice de reincidencia y las consultas al RUNT. |
| `placa_confianza` | `numeric(5,4)` | null | CHECK `placa_confianza between 0 and 1` | Confianza del OCR en la lectura, escala 0..1 (`0.9410`); el CHECK (INC-19) cierra el rango igual que en `clasificaciones.confianza`, de modo que un OCR que devolviera un porcentaje (`94.1`) o un valor negativo aborta en vez de contaminar `v_metricas_ocr`. Permite al backoffice marcar visualmente las placas dudosas para revisión manual y alimenta `v_metricas_ocr` (exactitud de placa contra `dataset_muestras.placa_esperada`). | MUST (métrica evaluada de OCR, L15): sin ella, una placa mal leída y una bien leída son indistinguibles en la interfaz, y el validador no sabe cuándo desconfiar. |
| `placa_legible` | `boolean` | not null · `true` | — | Si la placa era **materialmente legible en la escena**, cosa distinta de si el OCR acertó. `false` cubre el supuesto de la infracción B.03 (placa ilegible, alterada u oculta), que es en sí misma una conducta sancionable. | MUST (L14, código B.03): es lo que convierte "no pude leer la placa" en una posible infracción en vez de un fallo del pipeline. Sin esta columna B.03 no sería clasificable. |
| `modelo_ocr_id` | `uuid` | null | FK → `modelos_ia(id)` | Modelo de reconocimiento de placa que produjo `placa` y `placa_confianza` (registro de `modelos_ia`, con su licencia comprobada — el CHECK global excluye AGPL-3.0). | MUST (L16): versión del modelo por resultado, aplicada al OCR. Es lo que permite atribuir un cambio en la exactitud de placa de `v_metricas_ocr` a un cambio de modelo. |
| `color` | `text` | null | — | Color predominante del vehículo según el detector, en texto libre (`blanco`, `gris`). Sirve para desambiguar entre vehículos de la escena y para que el validador confirme que la caja corresponde al vehículo descrito. | MAY: no participa de ninguna regla ni métrica. Si se elimina, la identificación descansa solo en `bbox` y `placa`; se pierde ayuda visual al validador y una señal barata de coherencia entre fotos del mismo reporte. |
| `marca` | `text` | null | — | Marca reconocida (`Renault`, `Yamaha`), texto libre y sin catálogo asociado. Igual que `color`, es descriptivo. | MAY: es el campo más prescindible de la tabla — texto libre, sin catálogo, sin métrica y sin regla que lo consuma. Si se poda el modelo, este es el primer candidato; lo que se pierde es una ayuda de identificación visual. |
| `runt_snapshot` | `jsonb` | null | CHECK `pg_jsonschema` esquema **`runt_snapshot.v1`** | **Copia mínima y fechada** de la consulta al RUNT, restringida por esquema a exactamente `{soat_vigente, rtm_vigente, clase, servicio, consultado_en}`. El esquema **prohíbe** cualquier clave de propietario (nombre, cédula, dirección): un JSON con `propietario` es rechazado por el CHECK (C10-E3). Solo el vehículo objetivo lo lleva. | MUST (L07 minimización, criterio de privacidad): es el ejemplo canónico de "solo los datos necesarios". Justifica su existencia porque SOAT y RTM vencidos son en sí conductas sancionables; el esquema es lo que convierte la minimización en una restricción ejecutable y no en una buena intención. |
| `runt_fuente` | `text` | null | CHECK `in ('runt_publico','placapi','mock')` | De dónde salió el snapshot: consulta pública oficial, pasarela comercial, o dato simulado en desarrollo/demo. `mock` es explícito para que nadie confunda un dato de demostración con uno real. Se modela como `text` + CHECK y **no** como enum: es una decisión consciente registrada en §12.2 (dominio de tres valores que puede crecer con cada pasarela nueva, sin el coste de un `alter type` en cada migración), no una omisión. | MUST (L03, honestidad probatoria): un dato de vigencia de SOAT solo es utilizable en un expediente si consta su procedencia. El valor `mock` es la salvaguarda contra que una demo se lea como prueba. |
| `creado_en` | `timestamptz` | not null · `now()` | — | Hora del servidor en que se registró la detección. | SHOULD (L10): ordena las detecciones y permite distinguir la detección inicial de un enriquecimiento posterior. Si se elimina, la traza temporal sigue disponible vía `analisis_etapas`, con menos precisión por fila. |

**Índices**:

| nombre | columnas | tipo | para qué |
|---|---|---|---|
| PK | `(id)` | btree único | acceso puntual y UPDATE por etapas posteriores |
| único parcial de objetivo | `(reporte_id) where es_objetivo` | btree único parcial | garantiza un único vehículo imputado por reporte (C10-E3) |
| índice de reincidencia | `(placa) where es_objetivo` | btree parcial | "¿esta placa ya apareció en otros reportes?"; parcial para no indexar las placas de vehículos de fondo |

**Triggers y funciones que la tocan**:

| nombre | qué hace |
|---|---|
| CHECK `pg_jsonschema` `runt_snapshot.v1` | rechaza cualquier snapshot RUNT con claves fuera de la lista blanca, incluidas las del propietario |
| `ejecutar_retencion()` (job `pg_cron`, owner `postgres`) | al purgar el expediente pone `placa` a null y deja el resto de la fila intacta |
| vista del ciudadano | expone la fila al autor **sin** `runt_snapshot` |

**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | ✔ c | ✔ c | ✔ | ✔ | ✔ | — | C/Ca: join a `reportes.autor_id = auth.uid()`, con `runt_snapshot` excluido por vista |
| I | — | — | — | — | ✔ | — | solo `qtpillo_worker`, en la etapa `deteccion` |
| U | — | — | — | — | ✔ | — | solo `qtpillo_worker`, para añadir placa (`ocr_placa`) y snapshot (`runt`) |
| D | — | — | — | — | — | — | nadie; la purga anula `placa`, no borra la fila |

---

### 3.4.7 `contexto_reporte`

**Propósito**: cada fila es **el contexto externo derivado de un reporte** — dónde, cuándo y bajo qué condiciones ocurrió según fuentes de terceros (geocoding inverso, calendario de días no hábiles, posición solar, clima, OpenStreetMap). Relación 1:1 con `reportes` (la PK *es* `reporte_id`), y es enteramente **recomputable**: si se pierde, se vuelve a calcular. Esperado: 0 o 1 fila por reporte.

**Cubre**: L13 coherencia de ubicación y hora creíbles; alimenta las señales `gps_en_ciudad`, `hora_vs_sol`, `clima_coherente` y `osm_coherente`; C09-E3 · **nivel**: SHOULD (es derivado; su ausencia degrada las señales de contexto pero no impide el resto del pipeline).

**Escribe**: `qtpillo_worker` en la etapa `contexto` (INSERT, y UPDATE si se recomputa). · **Lee**: la etapa de señales anti-fraude, el motor de reglas (`es_dia_habil`, `es_festivo`, `hora_local`), el backoffice del validador, el ciudadano autor. · **Ciclo de vida / retención**: al reprocesar se **actualiza** la misma fila (a diferencia del resto del bloque, que es append-only), porque es derivado; `ejecutar_retencion()` **borra la fila entera** al purgar el expediente, ya que `direccion_aproximada` y `barrio` son datos de localización (C13-E2).

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `reporte_id` | `uuid` | not null | **PK** y FK → `reportes(id)` | Reporte al que pertenece el contexto. Que la PK sea la FK es lo que impone la relación 1:1 sin necesidad de trigger: un segundo INSERT para el mismo reporte falla (C09-E3). | MUST: la unicidad estructural es más barata y más fiable que validar 1:1 con un trigger, y hace de esta tabla una extensión lateral de `reportes` en vez de una colección. |
| `direccion_aproximada` | `text` | null | **nivel vía, sin número** | Dirección obtenida por geocoding inverso, deliberadamente truncada al nivel de la vía: `Calle 10 con Carrera 43A` y nunca `Calle 10 #43A-27`. | MUST (L07 minimización, decisión P1): la dirección exacta identificaría un domicilio y un posible testigo. El truncado a nivel de vía da el contexto suficiente al validador sin ese salto. |
| `barrio` | `text` | null | — | Barrio según el geocoding inverso (`El Poblado`). Da al validador el marco geográfico sin coordenadas. | SHOULD (L13, L18): hace legible la ubicación en el backoffice y en la retroalimentación al ciudadano. Si se elimina, queda `direccion_aproximada`, que ya cumple; se pierde la agrupación barata por zona en estadísticas. |
| `comuna` | `text` | null | — | Comuna o unidad administrativa mayor (`Comuna 14`). Nivel de agregación por encima del barrio. | MAY: es puramente para estadísticas agregadas. Si se elimina, se pierde el corte por comuna en los tableros; nada del pipeline ni de las señales depende de él. |
| `es_dia_habil` | `boolean` | null | derivado de `dias_no_habiles` | Si la fecha de captura era día hábil, resuelto contra el catálogo `dias_no_habiles` (18 festivos nacionales 2026 más los municipales). No es simplemente "lunes a viernes". | MUST (L14 C.14): pico y placa solo rige en días hábiles; sin este dato el motor de reglas no puede decidir y produciría falsos positivos en cada festivo. |
| `es_festivo` | `boolean` | null | derivado de `dias_no_habiles` | Si la fecha era festivo. Se guarda además de `es_dia_habil` porque no son complementarios exactos: un domingo no es hábil y tampoco es festivo. | SHOULD (L14): distingue la causa de la no-habilidad, lo que hace explicable la decisión del motor ("no aplica: era 8 de diciembre, festivo"). Si se elimina, `es_dia_habil` basta para decidir pero la explicación pierde el motivo. |
| `hora_local` | `time` | null | zona horaria de la ciudad | Hora del día en la zona horaria de la ciudad del reporte, extraída de `reportes.recibido_en`/`capturado_en`. Se guarda ya convertida para que el motor de reglas compare directamente contra la franja (L-V 05:00-20:00 en Medellín) sin recalcular zonas. | MUST (L14 C.14, L13): la franja horaria de pico y placa es local, no UTC. Materializarla evita que cada consumidor repita la conversión y se equivoque. |
| `posicion_sol` | `text` | null | CHECK `in ('dia','crepusculo','noche')` | Momento del día según la posición solar calculada para las coordenadas y la hora: `dia`, `crepusculo`, `noche`. Es la etiqueta legible que se contrasta con la luminosidad real de la foto en la señal `hora_vs_sol`. | MUST (L13 coherencia): es la base de una señal anti-fraude concreta — una foto luminosa marcada a las 2 a.m. es incoherente. Es `text` con CHECK y no un enum, a diferencia del resto del bloque: es una **decisión consciente** registrada en §12.2 (junto con `runt_fuente`), no una asimetría accidental, y no tiene efecto funcional porque el CHECK cierra el dominio igual que lo haría el enum. |
| `elevacion_solar_deg` | `numeric(5,2)` | null | — | Elevación del sol sobre el horizonte **en grados**, con signo: positiva de día, negativa de noche (`-12.40` = crepúsculo náutico). Es el valor continuo del que `posicion_sol` es la discretización. | SHOULD (L13, L15): permite explicar el margen de una señal de coherencia en lugar de dar solo la etiqueta. Si se elimina, `posicion_sol` sigue sosteniendo la señal, pero los casos de frontera (atardecer) dejan de ser justificables con un número. |
| `clima` | `jsonb` | null | fuente Open-Meteo; sin esquema `pg_jsonschema` en la v1 | Condiciones meteorológicas en el punto y la hora, con las claves que declara la v1: `temperatura`, `precipitacion_mm`, `nubosidad`. Ejemplo: `{"temperatura":22.4,"precipitacion_mm":0.0,"nubosidad":40}`. Sostiene la señal `clima_coherente` (una calzada seca declarada durante un aguacero es incoherente). | SHOULD (L13): es una de las cuatro señales de contexto con peso 0,05 en la configuración vigente. Si se elimina, el score pierde esa señal y hay que redistribuir los pesos para que sigan sumando 1,00. |
| `osm_tags` | `jsonb` | null | fuente Overpass; sin esquema `pg_jsonschema` en la v1 | Etiquetas de OpenStreetMap del tramo de vía, con las claves que declara la v1: `cycleway`, `busway`, `no_parking`, `sidewalk`, `highway`. Ejemplo: `{"cycleway":"lane","busway":null,"no_parking":"yes","highway":"secondary"}`. Es contexto normativo del lugar: estacionar donde OSM marca ciclorruta refuerza la clasificación. | SHOULD (L13, L14): sostiene la señal `osm_coherente` y da al VLM y al validador contexto que la foto sola no aporta. Si se elimina se pierde una señal del ensemble y la corroboración independiente del tipo de vía. |
| `mapillary` | `jsonb` | null | sin claves ni esquema declarados en la v1 | Referencia a imágenes de calle de Mapillary para el mismo punto, pensada para que el validador compare la escena reportada con una vista previa conocida del lugar. El modelo **no declara claves ni esquema** para este campo, y eso se mantiene como decisión consciente registrada en §12.2: fijar una forma antes de tener un consumidor sería inventar un contrato. | MAY: es el campo menos definido del bloque — sin esquema, sin señal que lo consuma y sin métrica asociada. Si se elimina no se rompe nada; se pierde la posibilidad futura de corroboración visual del lugar sin cambiar el modelo. |
| `fuentes` | `jsonb` | not null · `'[]'` | formato `[{fuente, url, consultado_en}]` | **Procedencia de cada dato de esta fila**: qué servicio se consultó, con qué URL y a qué hora del servidor. Ejemplo: `[{"fuente":"open-meteo","url":"https://api.open-meteo.com/…","consultado_en":"2026-09-03T14:22:10Z"}]`. | MUST (L03 debido proceso, C09-E3): un dato de terceros solo es utilizable en un expediente si consta de dónde salió y cuándo. Es `not null` con default `'[]'` para que la ausencia de fuentes sea un hecho explícito y no un null ambiguo. |
| `calculado_en` | `timestamptz` | null | — | Hora del servidor del último cálculo de esta fila. Como la tabla admite UPDATE (recomputación), es lo que indica la antigüedad del contexto frente a un clima que ya no aplica. | MUST (L10, L13): sin ella no se distingue un contexto calculado en el momento de la captura de uno recomputado meses después, y la coherencia climática dejaría de ser verificable. |
| `pipeline_version` | `text` | null | valor de `configuraciones('pipeline')` | Versión del pipeline con la que se calculó este contexto, que puede diferir de `analisis.pipeline_version` si la fila se recomputó en una corrida posterior. | SHOULD (L16 aplicado a datos derivados): permite detectar contexto calculado con reglas viejas. Si se elimina, hay que asumir que el contexto corresponde a la última corrida, lo que no siempre es cierto al recomputar. |

**Índices**:

| nombre | columnas | tipo | para qué |
|---|---|---|---|
| PK | `(reporte_id)` | btree único | impone la relación 1:1 y sirve el acceso "contexto de este reporte" |

**Triggers y funciones que la tocan**:

| nombre | qué hace |
|---|---|
| `ejecutar_retencion()` (job `pg_cron`, owner `postgres`) | borra la fila completa al purgar el expediente (C13-E2); el borrado lo hace el owner, que no está sujeto a la RLS de la tabla |

*(la v1 no declara triggers propios sobre esta tabla).*

**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | ✔ | ✔ | ✔ | ✔ | ✔ | — | C/Ca: `reportes.autor_id = auth.uid()` sobre el reporte propio |
| I | — | — | — | — | ✔ | — | solo `qtpillo_worker`, etapa `contexto` |
| U | — | — | — | — | ✔ | — | solo `qtpillo_worker`; es la única tabla del bloque donde el UPDATE es normal, por ser derivada y recomputable |
| D | — | — | — | — | — | — | ningún rol de aplicación; solo `ejecutar_retencion()` como owner |

---

### 3.4.8 `evidencia_embeddings`

**Propósito**: cada fila es **el vector de una evidencia bajo un modelo de embeddings concreto**, usado para detectar imágenes casi idénticas (near-duplicates) que el hash perceptual no atrapa — recortes, reencuadres, recompresiones, cambios de brillo. Se escribe en la etapa `embeddings`. Esperado: una fila por evidencia y por modelo (1..3 por reporte con un solo modelo activo).

**Cubre**: L11 autenticidad, familia `duplicado` (señal `embedding_near_dup`); L16 (`modelo_id` obligatorio); C09-E2 · **nivel**: MUST.

**Escribe**: `qtpillo_worker` (INSERT único). · **Lee**: la función `buscar_near_duplicates()` y, a través de ella, la etapa `duplicados`; el backoffice V/A. · **Ciclo de vida / retención**: append-only, sin UPDATE. Al reprocesar el mismo par evidencia-modelo, el UNIQUE impide duplicar: un modelo nuevo genera una fila nueva en vez de sobrescribir la anterior. La v1 no incluye estos vectores en la purga por retención, aunque el objeto de Storage sí se borre.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | `uuid` | not null · `gen_random_uuid()` | PK | Identificador de la fila. Es la convención de PK sintética de §1; la identidad real de la fila es el par `(evidencia_id, modelo_id)`. | MAY: con el UNIQUE `(evidencia_id, modelo_id)` la PK sintética no aporta unicidad nueva. Si se elimina y se declara PK compuesta, se ahorran 16 bytes por fila y un índice; se pierde la uniformidad con el resto del esquema y la comodidad de referenciar por un solo valor. |
| `evidencia_id` | `uuid` | not null | FK → `evidencias(id)` · parte de UNIQUE `(evidencia_id, modelo_id)` | Imagen vectorizada. `buscar_near_duplicates()` parte de este id, recupera su vector y busca los más cercanos entre las demás evidencias, devolviendo `(evidencia_id, reporte_id, similitud)` — el `reporte_id` sale del join con `evidencias`, no de esta tabla. | MUST (L11): sin ella el vector no está anclado a nada y la búsqueda de duplicados no puede resolver a qué reporte pertenece la coincidencia. |
| `modelo_id` | `uuid` | not null | FK → `modelos_ia(id)` · trigger valida `modelos_ia.dimension_embedding = 768` · parte del UNIQUE | Modelo de embeddings que produjo el vector, con su `version` y su `licencia` (el CHECK global de `modelos_ia` excluye AGPL-3.0). El trigger garantiza que el modelo referenciado declara dimensión 768, es decir, que vector y modelo son consistentes. | MUST (L16, C09-E2): comparar vectores de modelos distintos no tiene sentido geométrico. `not null` (a diferencia de `senales_antifraude.modelo_id`, que es nullable) porque **todo** embedding proviene por definición de un modelo. |
| `embedding` | `vector(768)` | not null | índice HNSW `vector_cosine_ops` | **Vector denso de 768 dimensiones** (extensión `pgvector`) que representa el contenido visual de la imagen. Se compara por **distancia coseno**, operador `<=>`; la similitud que devuelve `buscar_near_duplicates` es `1 - (a <=> b)` y el umbral por defecto es **0,92** (el mismo `near_dup_umbral` de `configuraciones('pipeline')`). Un vector de dimensión distinta de 768 es rechazado por el propio tipo. | MUST (L11 "repetidas", criterio evaluado de detección de fraude): es la única señal que atrapa la reutilización de una foto con recorte o recompresión, donde el pHash falla. La dimensión va en el tipo, no en un CHECK, para que la garantía sea estructural. |
| `creado_en` | `timestamptz` | not null · `now()` | — | Hora del servidor en que se generó el vector. | SHOULD (L10): sitúa el vector en el tiempo, lo que importa al comparar contra evidencias posteriores y al reindexar tras un cambio de modelo. Si se elimina, la fecha se puede inferir de `evidencias`, con menos precisión. |

**Índices**:

| nombre | columnas | tipo | para qué |
|---|---|---|---|
| PK | `(id)` | btree único | acceso puntual |
| UNIQUE `(evidencia_id, modelo_id)` | `(evidencia_id, modelo_id)` | btree único | una sola vectorización por evidencia y modelo; hace idempotente el reproceso de la etapa `embeddings` |
| `evidencia_embeddings_hnsw` | `(embedding vector_cosine_ops) with (m = 16, ef_construction = 64)` | **HNSW** (pgvector) | búsqueda aproximada de vecinos más cercanos por coseno, que es lo que hace viable `buscar_near_duplicates()` en tiempo de pipeline en vez de un escaneo secuencial |

**Triggers y funciones que la tocan**:

| nombre | qué hace |
|---|---|
| trigger de dimensión del embedding | rechaza el INSERT si `modelos_ia.dimension_embedding` del modelo referenciado no es 768 (C09-E2) |
| `buscar_near_duplicates(p_evidencia_id uuid, p_umbral real default 0.92, p_limite int default 5)` (W) | devuelve `table(evidencia_id uuid, reporte_id uuid, similitud real)` con las evidencias cuya similitud coseno supera el umbral, para alimentar la señal `embedding_near_dup` |

**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | — | — | ✔ | ✔ | ✔ | — | el ciudadano no ve los vectores: un embedding es un artefacto interno y, en conjunto, permite inferencias sobre evidencias ajenas |
| I | — | — | — | — | ✔ | — | solo `qtpillo_worker`, etapa `embeddings` |
| U | — | — | — | — | — | — | un vector no se corrige; un modelo nuevo genera una fila nueva |
| D | — | — | — | — | — | — | nadie |


## 3.5 Decisión humana (C11 · L03 L21 L22)

### 3.5.1 `decisiones`

**Propósito**: cada fila es **un acto de validación humana** sobre un reporte: aprobar, rechazar, devolver o marcar duplicado. Se crea cuando un validador o administrador inserta la fila desde el backoffice, la API o MCP; es el **único camino** hacia los estados `aprobado`, `rechazado`, `devuelto` y `duplicado` (ningún rol tiene UPDATE directo sobre `reportes.estado` hacia esos valores). Se esperan 0 filas mientras el reporte no llega a `en_revision`, 1 en el caso normal y >1 cuando hubo un `devolver` y el reporte volvió a revisión tras un nuevo análisis.

**Cubre**: L03 debido proceso (código + artículo CNT confirmados por una persona); L21 audit log (quién y **por qué**); L22 la IA nunca sanciona sola; C11-E1, C11-E2, C11-E3; **nivel**: MUST.

**Escribe**: V y A, con INSERT directo bajo RLS (`validador_id = auth.uid()`); nunca el worker, nunca un cliente de integración por sí mismo (vía `mcp` el MCP reenvía el JWT del validador humano) · **Lee**: V y A la fila completa; el ciudadano autor solo `accion`, `codigo_confirmado` y `creado_en` a través de la vista `v_mis_reportes` (nunca `motivo` ni `categoria_motivo`) · **Ciclo de vida / retención**: append-only, sin UPDATE ni DELETE para ningún rol. `creado_en` de la decisión final alimenta `reportes.decision_final_en`, que es el **ancla de las políticas de retención** (`evidencia_original` 90 días, `expediente` 365 días). Las políticas de §8.1 purgan evidencias, contexto, placa y descripción, pero **no borran esta tabla**: el expediente conserva el rastro de quién decidió qué. Sí la tocan en un punto: al purgar el expediente, `ejecutar_retencion()` **anonimiza `motivo`** poniéndolo a null (INC-22), conservando el resto de la fila. De la decisión, la cadena de custodia solo guarda `hash_motivo` (un sha256 del texto), de modo que el "por qué" queda probado criptográficamente aunque el texto ya no exista.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | uuid | not null · default `gen_random_uuid()` (convención §1) | PK `decisiones_pkey` | Identificador propio de la decisión. Lo genera la BD en el INSERT y no cambia nunca. Es el valor que el trigger copia al payload de custodia como `decision_id`, de modo que el evento `decision_registrada` apunta a esta fila sin duplicar su contenido. Ejemplo `9f1c4d2a-…`. | Sin PK propia la decisión no es referenciable desde la cadena ni se pueden distinguir dos decisiones del mismo reporte (el caso `devolver` → segunda revisión). C11-E1 · MUST. |
| `reporte_id` | uuid | not null | FK `reportes(id)` | Reporte sobre el que se decide. Lo envía el validador en el INSERT; el trigger `decisiones_aplicar` lo usa para verificar que el reporte está en `en_revision` (o en `error_analisis` si la acción es `devolver`) y para emitir el evento de custodia en la cadena **de ese reporte**. Ejemplo: el reporte cuyo `numero_expediente` es `QTP-2026-000123`. | Es la arista que conecta el acto humano con el expediente; sin ella la decisión no tiene sujeto y el trigger no puede mover el estado ni encadenar el evento. L22 · MUST. |
| `validador_id` | uuid | not null · default `auth.uid()` | FK `auth.users(id)`; trigger exige `perfiles.rol in ('validador','administrador')` y `validador_id <> reportes.autor_id` | Persona que firma la decisión. Por defecto es el usuario del JWT, así que no puede suplantarse desde el cliente. El trigger bloquea dos casos: que quien decide no tenga rol de validación, y que el validador sea el propio autor del reporte (auto-aprobación). Ejemplo: el `uuid` del validador de la alcaldía que revisó el caso. | Es el "quién" de L21 y la garantía de L22: sin identidad humana verificada, un reporte podría pasar a `aprobado` sin responsable. C11-E1, C11-E2 · MUST. |
| `accion` | accion_decision | not null | enum `aprobar`, `rechazar`, `devolver`, `marcar_duplicado` | Qué hizo la persona. Determina la transición que aplica el trigger: `aprobar` → `aprobado`, `rechazar` → `rechazado`, `devolver` → `devuelto` (crea un `analisis` versión N+1 y lo encola), `marcar_duplicado` → `duplicado`. La escribe el validador y no cambia jamás. | Es el verbo del acto administrativo y la entrada de la máquina de estados; sin él no hay forma de saber qué se resolvió. L03, L22 · MUST. |
| `score_id` | uuid | null | FK `scores(id)`; CHECK `accion = 'devolver' or score_id is not null` | Puntaje antifraude **que el validador tenía a la vista** cuando decidió. Lo envía el backoffice con el `score_vigente_id` del reporte en ese momento. Queda congelado: si más tarde se recalcula el score, esta fila sigue apuntando al que se usó. Excepción: `devolver` puede no tener score (se devuelve precisamente porque el análisis falló). | Es la prueba de la evidencia que sustentó la decisión; permite auditar después si la persona ignoró o siguió el umbral de la IA (L12, L21) y calcular concordancia humano-IA. C11-E1 · MUST. |
| `clasificacion_ia_id` | uuid | null | FK `clasificaciones(id)` | Propuesta de infracción de la IA que el validador vio antes de decidir (fuente `vlm` o `motor_reglas`). Se llena con la `clasificacion_vigente_id` del reporte al abrir el caso; queda null cuando no hubo clasificación previa (por ejemplo un `devolver` sobre `error_analisis`). | Sin este puntero no se puede medir si la persona confirmó o corrigió a la IA — que es la métrica de precisión de clasificación y la evidencia de que la IA propone pero no decide. L22, L16, C16-E1 · SHOULD. |
| `codigo_confirmado` | text | null | FK `infracciones(codigo)`; CHECK not null si `accion='aprobar'` | Código de la infracción del catálogo Res. 3027 que la **persona** confirma (ejemplo `C.02`, estacionar en sitio prohibido). Es lo que finalmente vale, aunque difiera de lo que propuso la IA; el trigger lo usa para crear la `clasificaciones(fuente='humano', confianza=1)` que pasa a ser la vigente. | El debido proceso exige que la infracción imputada tenga código y artículo del CNT y que la afirme una persona identificable, no un modelo. L03, L14 · MUST. |
| `literal_confirmado` | text | null | FK compuesta `(codigo_confirmado, literal_confirmado)` → `infraccion_literales` | Literal dentro del código, cuando la infracción se subdivide (ejemplo `C.02` literal `a`). Se valida contra la tabla de literales con una FK compuesta, así que no puede existir una pareja código-literal inventada. Null cuando el código no tiene literales. | Sin literal, el comparendo no queda determinado ni se puede citar el aparte exacto del artículo; la FK compuesta impide combinaciones imposibles. L03, L14, C03-E2 · MUST. |
| `categoria_motivo` | categoria_motivo | null | enum `evidencia_insuficiente`, `fraude_sospechado`, `no_es_infraccion`, `duplicado`, `datos_incompletos`, `fuera_de_jurisdiccion`, `otro`; CHECK not null si `accion in ('rechazar','devolver')` | Razón **estructurada** del rechazo o la devolución, elegida de una lista cerrada. Permite agregar estadísticas ("42 % de los rechazos fueron `evidencia_insuficiente`") sin leer texto libre. La escribe el validador junto con `motivo`. | El texto libre no es agregable ni comparable; sin esta columna no hay métricas de calidad del reporte ciudadano ni retroalimentación accionable para la PWA. L21, L18, C11-E3 · SHOULD. |
| `motivo` | text | not null | CHECK `length between 10 and 2000` | El "por qué" en palabras de la persona, siempre obligatorio incluso al aprobar. El mínimo de 10 caracteres impide el "ok" vacío y el máximo de 2000 evita convertir el campo en un expediente paralelo. Ejemplo: "Se observa el vehículo sobre el andén frente al número 45; placa legible y coherente con el contexto". La cadena de custodia **no** guarda este texto: guarda su `hash_motivo`. Es texto libre escrito por una persona y puede contener datos identificables de terceros, así que al purgar el expediente `ejecutar_retencion()` lo pone a **null** (INC-22); la fila y su `hash_motivo` en la cadena permanecen. | Es el núcleo de L21 ("cada decisión con quién y por qué"): sin motivo escrito la decisión no es defendible ante el ciudadano ni ante un juez. Anonimizarlo al vencer la retención es lo que reconcilia ese requisito con L07 y L06: hasta 2000 caracteres de prosa humana no pueden sobrevivir indefinidamente, y el hash conserva la prueba de integridad sin conservar el dato. C11-E1 · MUST. |
| `reporte_duplicado_de` | uuid | null | FK `reportes(id)`; CHECK not null si `accion='marcar_duplicado'` | Reporte original del que este es copia, cuando la acción es `marcar_duplicado`. El trigger lo propaga a `reportes.duplicado_de` y emite `duplicado_marcado`. Ejemplo: dos ciudadanos fotografían el mismo carro mal estacionado con dos minutos de diferencia. | Sin el puntero al original, "duplicado" es una etiqueta sin trazabilidad y no se puede reconstruir el clúster de reportes ni auditar la deduplicación humana. L11, C11-E3 · SHOULD. |
| `via` | via_decision | not null · default `'backoffice'` | enum `backoffice`, `mcp`, `api` | Canal por el que entró la decisión: la interfaz web de validación, una herramienta MCP (Innti) o el espejo REST. Lo pone la capa que inserta; el default cubre el caso normal del backoffice. | Permite separar métricas y responsabilidad por canal y detectar si una integración empieza a decidir en volumen; es el contexto que hace auditable la regla "el MCP no aprueba solo". C15-E2 · SHOULD. |
| `cliente_integracion_id` | uuid | null | FK `clientes_integracion(id)`; CHECK not null si `via='mcp'` | Cliente máquina que transportó la decisión (Innti, SSDD, Dei). Nunca sustituye a `validador_id`: la decisión sigue siendo de la persona cuyo JWT viajó dentro de la llamada MCP. Null en `backoffice`. | Cierra el círculo de la regla "un cliente de integración NUNCA aprueba por sí mismo": deja registro de por qué canal externo llegó el acto sin diluir la responsabilidad humana. L22, C15-E2 · MUST. |
| `creado_en` | timestamptz | not null · default `now()` | — | Momento en que la BD registró la decisión, con la hora del servidor. Es el valor que el trigger copia a `reportes.decision_final_en` en `aprobado`, `rechazado` y `duplicado`, y por tanto el punto de arranque de los plazos de retención (90 y 365 días). No lo puede fijar el cliente. | Fecha confiable del acto administrativo y ancla temporal de la retención; un timestamp de cliente permitiría adelantar o retrasar la purga de evidencias. L10, L06 · MUST. |

**Índices**: PK btree sobre `id`, más el índice btree compuesto **`(reporte_id, creado_en desc)`** que añade INC-39. PostgreSQL no crea índice automáticamente para una FK, y `reporte_id` es exactamente el predicado con el que consultan el backoffice («decisiones de este expediente, la más reciente primero») y `v_mis_reportes` al resolver la decisión que se le muestra al autor; sin él, cada apertura de expediente hace un recorrido secuencial de la tabla. El orden descendente por `creado_en` cubre además el caso de varias decisiones sobre el mismo reporte (un `devolver` seguido de un `aprobar`) sin necesidad de ordenación adicional.

**Inmutabilidad**: `revoke update, delete` sobre `decisiones` para todos los roles de aplicación, más el trigger genérico `abortar_mutacion()` que aborta cualquier UPDATE o DELETE. **No hay excepción permitida**: a diferencia de `custodia_eventos` (donde se admite añadir la firma), aquí ninguna columna es actualizable después del INSERT. Corregir una decisión equivocada se hace insertando otra decisión, no editando la anterior. La tabla lleva `force row level security` para que el owner tampoco la salte.

**Triggers y funciones que la tocan**:

- `decisiones_aplicar` (AFTER INSERT, SECURITY DEFINER) → valida el estado del reporte y el rol/no-autoría del validador, crea la `clasificaciones(fuente='humano', confianza=1, creado_por=validador_id)` y fija `clasificacion_vigente_id` cuando la acción es `aprobar`, mueve `reportes.estado`, fija `decision_final_en`, y emite `custodia_eventos(decision_registrada, payload={decision_id, accion, codigo_confirmado, score_id, hash_motivo})` más la fila de `auditoria_log`.
- `abortar_mutacion()` (BEFORE UPDATE OR DELETE) → lanza excepción; es el guardián append-only compartido con `auditoria_log`.
- `reportes_transicion_estado` → solo acepta `aprobado`/`rechazado`/`devuelto`/`duplicado` cuando `pg_trigger_depth() > 1`, es decir, cuando el cambio viene de `decisiones_aplicar` y no de un UPDATE directo.

**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | filas propias · columnas limitadas | filas propias · columnas limitadas | ✔ | ✔ | — | — | El autor solo ve `accion`, `codigo_confirmado` y `creado_en` de sus reportes vía `v_mis_reportes` (join por `reportes.autor_id = auth.uid()`); V y A ven todas las columnas de todas las filas |
| I | — | — | `validador_id = auth.uid()` | ✔ | — | — | `decisiones_insert_validador`: exige `app_es_validador()` y que el `validador_id` sea el del JWT |
| U | — | — | — | — | — | — | REVOKE + `abortar_mutacion()` |
| D | — | — | — | — | — | — | REVOKE + `abortar_mutacion()` |

## 3.6 Custodia y auditoría (C12 · L09 L21)

### 3.6.1 `custodia_eventos`

**Propósito**: cada fila es **un hecho verificable del ciclo de vida de un reporte**, encadenado por hash al hecho anterior del mismo reporte. Solo la escriben triggers y funciones `SECURITY DEFINER`, nunca un INSERT libre. Un reporte arranca con al menos 4 filas dentro de la transacción de `crear_reporte` (`reporte_creado`, `evidencia_recibida` ×1..3, `analisis_encolado`) y acumula del orden de 15 a 30 a lo largo del ciclo completo (etapas del análisis, score, clasificación, expediente asignado, cambios de estado, accesos a evidencias, sellos, decisión y eventos de retención).

**Cubre**: L09 cadena de custodia inalterable, incluidos los **accesos** a evidencias; L08 inmutabilidad y huella; L21 audit log de decisiones de IA y de personas; C12-E1, C12-E2, C12-E3, C07-E1, C13-E1; **nivel**: MUST.

**Escribe**: el sistema, siempre a través de emisores `SECURITY DEFINER` — `crear_reporte`, los triggers AFTER de `analisis`, `evidencias`, `scores`, `clasificaciones`, `reportes`, `decisiones` y `sellos_tiempo`, más `registrar_acceso_evidencia()` y `ejecutar_retencion()`; el worker inserta directamente solo el subconjunto de acciones que le corresponde · **Lee**: el autor sus propias filas (join por reporte), V, A y W todas; `anon` **solo** el extracto sin PII que devuelve `verificar_expediente()` · **Ciclo de vida / retención**: **la cadena no se purga nunca**. Cuando la retención borra el objeto original de Storage o purga el expediente, se añaden eventos (`retencion_solicitada`, `retencion_evidencia_borrada` con el `sha256`, `reporte_purgado`) y las filas anteriores quedan intactas, de modo que `verificar_cadena()` sigue devolviendo `integra = true` sobre un reporte cuyos datos personales ya no existen. Esa supervivencia es exactamente la razón de que `payload` tenga prohibida la PII: si la cadena contuviera datos personales, no se podría cumplir el derecho al borrado sin romper la prueba.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | bigint | not null · `generated always as identity` | PK `custodia_eventos_pkey` | Identificador global y creciente del evento, asignado por la secuencia de identidad. Sirve para direccionar la fila (por ejemplo `firmar_evento(p_id)`) y para ordenar globalmente. **No entra en el hash**: el encadenamiento se hace con `secuencia`, que es local al reporte, para que el hash no dependa de la actividad de otros reportes. Ejemplo `184203`. | Es la clave técnica de la tabla y el único identificador que necesita la función de firma; usar `bigint identity` en vez de uuid ahorra 8 bytes por fila y mantiene el orden de inserción legible. C12-E1 · MUST. |
| `reporte_id` | uuid | not null | FK `reportes(id)`; parte de UNIQUE `(reporte_id, secuencia)` | Reporte cuya cadena continúa este evento. Define **de qué cadena** forma parte la fila: hay una cadena independiente por reporte, no una sola cadena global. El trigger toma un `pg_advisory_xact_lock` sobre este valor para serializar inserciones concurrentes del mismo reporte. Entra en el hash como texto. | Una cadena por reporte permite verificar un expediente aislado sin exponer los demás, y evita que un reporte con mucha actividad bloquee la escritura de todos; es lo que hace posible `verificar_expediente()` público. L09, C12-E1 · MUST. |
| `secuencia` | integer | not null · lo calcula el trigger | UNIQUE `(reporte_id, secuencia)`; índice `custodia_eventos_reporte_secuencia_uq` | Posición del evento dentro de la cadena de su reporte, empezando en 1. El trigger `custodia_encadenar` la calcula como `max(secuencia)+1` bajo lock; el cliente nunca la envía. Entra en el hash. `verificar_cadena()` recorre por este orden y devuelve en `primera_ruptura` la primera secuencia inconsistente. | Sin un orden explícito y único, "el evento anterior" es ambiguo y la cadena no se puede recorrer ni verificar; el UNIQUE impide insertar dos eventos en la misma posición y hace visible cualquier intento de inserción intercalada. C12-E1, C12-E2 · MUST. |
| `accion` | accion_custodia | not null | enum de 22 valores; índice `(accion, ocurrido_en)` | Qué ocurrió, tomado de una lista cerrada: `reporte_creado`, `evidencia_recibida`, `evidencia_verificada`, `analisis_encolado`, `analisis_iniciado`, `analisis_completado`, `analisis_fallido`, `analisis_reintentado`, `evidencia_derivada_creada`, `score_calculado`, `clasificacion_generada`, `expediente_asignado`, `estado_cambiado`, `decision_registrada`, `evidencia_accedida`, `sello_solicitado`, `sello_confirmado`, `duplicado_marcado`, `retencion_solicitada`, `retencion_evidencia_borrada`, `retencion_datos_anonimizados`, `reporte_purgado`. Entra en el hash como texto. | El enum cerrado impide inventar acciones y hace que la cadena sea legible sin diccionario externo; incluir `evidencia_accedida` es lo que convierte el registro en cadena de custodia real (L09 exige registrar **quién accedió**, no solo quién cambió). C12-E3 · MUST. |
| `actor_tipo` | actor_tipo | not null | enum `ciudadano`, `validador`, `administrador`, `sistema`, `ia`, `integracion`, `anonimo` | Naturaleza de quien provocó el evento. Lo fija el emisor según su origen: los triggers de `scores` y `clasificaciones` ponen `ia`, `decisiones` pone `validador` o `administrador`, `ejecutar_retencion` pone `sistema`. Entra en el hash como texto. | Es la columna que permite responder "¿esto lo hizo una máquina o una persona?" — el corazón de L21 y la evidencia auditable de L22 (ningún `aprobado` tiene un `decision_registrada` con `actor_tipo='ia'`). C11-E1 · MUST. |
| `actor_id` | uuid | null | sin FK; vale `auth.uid()`, un `clientes_integracion.id` o null | Identidad concreta del actor. Cuando `actor_tipo` es `ciudadano`, `validador` o `administrador`, el trigger lo **sobrescribe** con `auth.uid()` para que nadie pueda atribuir un evento a otra persona; es null cuando el actor es el sistema. Entra en el hash con `coalesce(…, '')`, es decir, el null se hashea como cadena vacía. Nunca se expone en `verificar_expediente()`. | Sin identidad no hay responsabilidad; que la ponga el trigger y no el llamante es lo que impide falsificar la autoría. Se deja sin FK porque el mismo campo apunta a `auth.users` o a `clientes_integracion` según `actor_tipo`, y porque la cadena debe sobrevivir al borrado del usuario. L09, L21 · MUST. |
| `objeto_tipo` | text | null | CHECK in `('reporte','evidencia','analisis','score','clasificacion','decision','sello','politica_retencion')` | Clase de la entidad afectada por el evento, para poder filtrar sin abrir el `payload`. Ejemplo: en `evidencia_accedida` vale `evidencia`. Entra en el hash con `coalesce(…, '')`. | Convierte la cadena en algo consultable ("todos los eventos sobre evidencias de este reporte") sin desempaquetar JSONB; el CHECK evita que cada emisor invente su propia taxonomía. L09 · SHOULD — si se elimina, esas consultas obligan a leer `payload`, más lento y menos seguro. |
| `objeto_id` | uuid | null | sin FK (la cadena debe sobrevivir al borrado del objeto) | Identificador de la entidad afectada: la evidencia accedida, el score calculado, la decisión registrada. Ejemplo: el `uuid` de la evidencia cuya URL firmada se solicitó. Entra en el hash con `coalesce(…, '')`. | Permite reconstruir la historia de un objeto concreto dentro del expediente; la ausencia deliberada de FK es lo que permite que el evento siga siendo válido después de que la fila referenciada se purgue por retención. L09, L06 · SHOULD — sin él habría que deducir el objeto del `payload`, que no está indexado. |
| `payload` | jsonb | not null · default `'{}'` | CHECK `custodia_payload_valido(payload)` (§5.1) | Detalle estructurado y **sin datos personales** del evento. **Qué entra**: identificadores (`decision_id`, `score_id`, `modelo_id`), enums (`decision_umbral`, `fuente`, `accion`), enteros escalados (`score_x100`, `confianza_x10000`), hashes (`hash_motivo`, `hash_sellado`) y textos cortos no personales. **Qué NO entra**, rechazado por el CHECK de forma recursiva: cualquier clave de la lista negra `{email, correo, nombre, apellido, telefono, celular, documento, cedula, ip, user_agent, direccion, placa, descripcion, motivo}`, cualquier número no entero (los decimales viajan como texto o escalados a entero, para que el hash sea reproducible bit a bit) y cualquier texto de más de 200 caracteres. Se hashea **entero**, tal como quedó almacenado. | Es la única columna con contenido libre y por eso la única que podría filtrar PII a un registro que jamás se borra; el CHECK convierte la política de minimización (P3, L07) en una barrera que ni un emisor mal escrito puede saltar. La prohibición de decimales evita que el redondeo de coma flotante rompa la verificación del hash. C12-E2 · MUST. |
| `ocurrido_en` | timestamptz | not null · default `clock_timestamp()` · el trigger lo reasigna siempre | — | Instante real del evento **según el reloj del servidor**. El trigger `custodia_encadenar` lo sobrescribe con `clock_timestamp()` en cada INSERT, así que el valor que envíe cualquier cliente se descarta; se usa `clock_timestamp()` y no `now()` para que dos eventos de la misma transacción (por ejemplo las tres `evidencia_recibida` de un reporte) tengan marcas distintas y crecientes. Entra en el hash como `ts_us`, microsegundos desde época en `bigint`, no como texto con zona. | L10 exige fecha y hora confiables desde el servidor: un timestamp de cliente permitiría fabricar coartadas y adelantar o retrasar los plazos de retención. Convertirlo a entero de microsegundos elimina la ambigüedad de formato al hashear. C06-E1, C06-E3 · MUST. |
| `hash_anterior` | text | not null · lo calcula el trigger | hex de 64 caracteres; génesis = `repeat('0',64)` | Hash del evento inmediatamente anterior **del mismo reporte**, leído por el trigger con `order by secuencia desc limit 1`. En el primer evento de cada reporte (secuencia 1) no hay anterior y toma el valor génesis: 64 ceros. Entra en el hash del evento actual, y ese es el mecanismo de encadenamiento: alterar un evento antiguo cambia su `hash`, que ya no coincide con el `hash_anterior` del siguiente, y `verificar_cadena()` señala la ruptura. | Es literalmente el eslabón: sin él cada evento sería independiente y borrar o alterar uno intermedio pasaría inadvertido. El valor génesis fijo y conocido permite que un tercero verifique la cadena desde cero sin confiar en la base. L09, C12-E1, C12-E2 · MUST. |
| `hash` | text | not null · lo calcula el trigger | hex de 64 caracteres; UNIQUE | Huella SHA-256 del payload canónico del evento: `jsonb_build_object('v', 'reporte_id', 'secuencia', 'accion', 'actor_tipo', 'actor_id', 'objeto_tipo', 'objeto_id', 'payload', 'ts_us', 'hash_anterior')` serializado a texto y codificado UTF-8. **Quedan fuera del hash** `id`, `clave_firma_id` y `firma`, precisamente para que añadir la firma después no invalide la cadena. Es el valor que se firma con Ed25519, el que se sella con OpenTimestamps y el que expone `verificar_expediente()`. Ejemplo `a3f0…9c` (64 hex). | Es la prueba de integridad de todo el evento en 32 bytes: recalcularlo con la misma función y compararlo es toda la verificación. El UNIQUE detecta una colisión o una copia literal de otro evento. C12-E1 · MUST. |
| `clave_firma_id` | uuid | null | FK `claves_firma(id)` | Clave pública con la que se puede verificar `firma`. La escribe `firmar_evento()` en el mismo UPDATE que la firma, y debe ser la misma clave en ambos campos. Null mientras el evento no esté firmado. No entra en el hash. | Sin saber qué clave usar, una firma es inverificable; guardarla por evento (y no como parámetro global) permite rotar la pareja Ed25519 sin invalidar lo ya firmado. L09 · SHOULD — si se elimina hay que asumir una única clave viva para siempre. |
| `firma` | bytea | null | Ed25519 sobre `hash`; único UPDATE permitido, de null a valor, vía `firmar_evento()` | Firma criptográfica del **`hash` del evento** (no del payload ni de la fila completa) hecha con la clave privada Ed25519 que vive en Vault o en el entorno de la API; la BD nunca ve la privada. Se añade después del INSERT porque firmar exige salir de la transacción hacia el servicio que custodia la clave. Cualquiera con `claves_firma.clave_publica` puede verificarla sin acceso a la base. | El hash prueba que el evento no cambió; la firma prueba además **quién lo emitió**, cerrando el escenario en que alguien con acceso de escritura recalcula toda la cadena de forma consistente. Es MAY en el sentido de que la cadena verifica sin firmas: al eliminarlo se pierde la autenticación de origen y la cadena solo demuestra consistencia interna, no autoría. L09 · SHOULD. |

**Índices**: PK `(id)` para direccionamiento y firma; UNIQUE `(reporte_id, secuencia)` — es el índice que sirve al recorrido ordenado de `verificar_cadena()` y a la lectura del último hash en el trigger, además de impedir posiciones duplicadas; UNIQUE `(hash)` para detectar colisiones o eventos clonados; `(accion, ocurrido_en)` para el backoffice y las métricas ("todos los `evidencia_accedida` de la última semana").

**Inmutabilidad**: `revoke update, delete, truncate on custodia_eventos from anon, authenticated, qtpillo_worker` y trigger `custodia_inmutable` (BEFORE UPDATE OR DELETE) que lanza `raise exception 'custodia_inmutable'`. El trigger corre **también para el owner**, porque la tabla tiene `force row level security` y el trigger no distingue rol. **Única excepción permitida**: un UPDATE que cambie exclusivamente `firma` y `clave_firma_id` desde null hacia un valor, ejecutado por `firmar_evento(p_id, p_clave_firma_id, p_firma)`. No existe forma soportada de borrar, editar ni truncar la tabla; los tests de manipulación de C12-E2 deshabilitan el trigger como owner para simular un ataque y esperan `integra = false`.

**Triggers y funciones que la tocan**:

- `custodia_encadenar` (BEFORE INSERT) → toma el advisory lock del reporte, calcula `secuencia`, `hash_anterior`, `ocurrido_en` y `hash`, y normaliza `actor_id`.
- `custodia_hash_canonico(p jsonb)` (IMMUTABLE) → construye el payload canónico y devuelve el SHA-256 hex; la misma función se usa al insertar y al verificar.
- `custodia_payload_valido(payload)` → CHECK que rechaza PII, decimales y textos largos.
- `custodia_inmutable` (BEFORE UPDATE OR DELETE) → aborta salvo la excepción de firma.
- `firmar_evento(p_id, p_clave_firma_id, p_firma)` (SECURITY DEFINER) → único UPDATE legítimo.
- `verificar_cadena(p_reporte_id)` (STABLE SECURITY DEFINER) → recorre por `secuencia`, recalcula y devuelve `(integra, eventos, primera_ruptura, hash_cabeza)`; base de `v_integridad_cadena` y de `verificar_expediente()`.
- Emisores que insertan: `crear_reporte`, triggers AFTER de `analisis`, `evidencias`, `scores`, `clasificaciones`, `reportes`, `decisiones` y `sellos_tiempo`, más `registrar_acceso_evidencia()` y `ejecutar_retencion()`.

**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | filas de sus reportes | filas de sus reportes | ✔ | ✔ | ✔ | solo vía función | Ciudadano: join `reportes.autor_id = auth.uid()`. `anon` no tiene política de SELECT: accede únicamente al extracto sin PII de `verificar_expediente()` (SECURITY DEFINER) |
| I | — | — | — | — | acciones propias | — | Insertan los triggers y funciones SECURITY DEFINER (sistema); W inserta directamente `evidencia_derivada_creada`, `analisis_*`, `score_calculado`, `clasificacion_generada` y `sello_*`; `registrar_acceso_evidencia()` inserta `evidencia_accedida` en nombre de quien la llama |
| U | — | — | — | — | solo firma | — | REVOKE + `custodia_inmutable`; excepción única `firmar_evento()` (null → valor en `firma` y `clave_firma_id`) |
| D | — | — | — | — | — | — | REVOKE `delete, truncate` + `custodia_inmutable`; ni siquiera la retención borra filas |

### 3.6.2 `auditoria_log`

**Propósito**: cada fila es **una acción operativa registrada fuera de la cadena**: cambios de configuración y de roles, llamadas de la API y del MCP, verificaciones públicas, generación de URLs firmadas, ejecución de la retención y latidos del sistema. Se escribe en el momento de la acción, desde la aplicación o desde funciones `SECURITY DEFINER`. El volumen es alto y no está atado a un reporte: hay filas con `reporte_id` null (login, configuración, ping) y filas con `reporte_id` (verificación pública, consulta MCP de un expediente).

**Diferencia con `custodia_eventos`** — es la distinción clave de esta sección: la cadena es **por reporte, encadenada por hash, sin PII, inmutable para siempre y verificable por cualquiera**; el log de auditoría es **global, plano (no tiene `hash` ni `secuencia`), puede contener IP y user-agent, solo lo leen validadores y administradores, y tiene retención propia** (anonimización a 90 días, borrado a 365). Un mismo hecho puede aparecer en ambos con distinto nivel de detalle: `registrar_acceso_evidencia()` emite `evidencia_accedida` en la cadena (sin IP) y `evidencia.url_firmada` en el log (con IP).

**Cubre**: L21 audit log global; L07 minimización (la IP y el UA se anonimizan); C12-E3, C01-E3, C15-E1; **nivel**: MUST.

**Escribe**: ciudadanos con cuenta real (solo sus propias filas y nunca anónimos), V, A, el worker y las funciones `SECURITY DEFINER` (`verificar_expediente()`, `registrar_acceso_evidencia()`, `ejecutar_retencion()`), más el job `ping_actividad` cada 6 horas · **Lee**: A todas las filas; V solo las que tienen `reporte_id` no nulo; el ciudadano no lee este log · **Ciclo de vida / retención**: es la **única** tabla del núcleo con DELETE real, y solo desde `ejecutar_retencion()`: a los 90 días la política `auditoria_ip_ua` pone `ip` y `user_agent` en null, y a los 365 días borra la fila completa. El UPDATE está revocado para todos los roles de aplicación. Que este log sí se borre y la cadena no es deliberado: aquí viven los datos personales de conexión, allí no.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | bigint | not null · `generated always as identity` | PK `auditoria_log_pkey` | Identificador correlativo de la entrada. Solo direcciona la fila; a diferencia de `custodia_eventos` no participa en ningún encadenamiento porque este log no se encadena. Ejemplo `2 481 903`. | Clave técnica de una tabla de alto volumen; `bigint identity` mantiene el orden natural de inserción y es más barato que uuid para millones de filas. L21 · MUST. |
| `ocurrido_en` | timestamptz | not null · default `clock_timestamp()` | índice `(ocurrido_en desc)`; parte de `(actor_id, ocurrido_en desc)` | Momento de la acción según el reloj del servidor, con `clock_timestamp()` para que varias entradas de la misma transacción no compartan marca. Es el campo sobre el que corre la retención: 90 días para anonimizar `ip`/`user_agent`, 365 para borrar. Ejemplo `2026-09-03 14:22:07.481+00`. | Sin hora del servidor el log no prueba nada y la retención no tiene sobre qué calcular plazos; el índice descendente es el que hace usable el dashboard "últimas N acciones". L10, L06 · MUST. |
| `actor_tipo` | actor_tipo | not null | enum `ciudadano`, `validador`, `administrador`, `sistema`, `ia`, `integracion`, `anonimo` | Naturaleza de quien ejecutó la acción, con el mismo enum de la cadena. `anonimo` es el valor de las verificaciones públicas de `/verify/{expediente}`; `sistema` el de `ping_actividad` y `retencion.ejecutada`. | Reutilizar el mismo enum permite unir ambas fuentes en `v_trazabilidad` sin traducciones y responder "quién" con la misma taxonomía en toda la plataforma. L21 · MUST. |
| `actor_id` | uuid | null | índice `(actor_id, ocurrido_en desc)` | Identidad concreta cuando existe: `auth.uid()` del usuario, o el id del cliente de integración. Null en acciones del sistema y en verificaciones anónimas. La política de INSERT del ciudadano exige `actor_id = auth.uid()`, así que nadie registra acciones a nombre de otro. Ejemplo: el `uuid` del administrador que cambió un rol. | Es el "quién" del log y el eje de la consulta forense "todo lo que hizo este usuario"; sin el índice compuesto esa consulta sería un recorrido completo de la tabla. L21 · MUST. |
| `rol` | text | null | — | Rol efectivo del actor **en el momento de la acción** (`ciudadano`, `validador`, `administrador`), copiado por la aplicación. Se guarda desnormalizado a propósito: si mañana a esa persona se le retira el rol de validador, la entrada sigue mostrando que actuó como validador. | Es la foto del privilegio en el instante del hecho, y sin ella una auditoría posterior leería el rol actual y sacaría conclusiones falsas. L21, L02 · SHOULD — si se elimina, hay que reconstruir el rol histórico a partir de las entradas `perfil.rol_cambiado`, lo cual es frágil. |
| `accion` | text | not null | CHECK `~ '^[a-z_.]{3,60}$'` | Nombre de la acción en notación punteada `dominio.verbo`, en minúsculas. Valores en uso: `perfil.rol_cambiado`, `config.creada`, `mcp.consultar_expediente`, `mcp.aprobar`, `api.listar_reportes`, `verify.publico`, `evidencia.url_firmada`, `retencion.ejecutada`, `sistema.ping`. Es `text` y no enum porque el catálogo crece con cada endpoint nuevo sin migración de tipo. | Es el "qué" del log; el CHECK de forma impide basura y mantiene la convención de nombres agrupable por prefijo (`mcp.*`, `api.*`), que es como se filtra el dashboard. L21 · MUST. |
| `objeto_tipo` | text | null | — | Clase de la entidad afectada, en texto libre (`perfil`, `configuracion`, `evidencia`, `reporte`). Aquí no lleva CHECK, a diferencia de `custodia_eventos.objeto_tipo`, porque el log cubre objetos que no forman parte del agregado del reporte. | Permite agrupar y filtrar sin abrir `detalle`; es el par mínimo con `objeto_id` para saber sobre qué recayó la acción. L21 · SHOULD — sin él la consulta "quién tocó esta configuración" obliga a leer JSONB. |
| `objeto_id` | uuid | null | — | Identificador de la entidad afectada, cuando la hay: el perfil cuyo rol cambió, la evidencia cuya URL se firmó. Null en acciones sin objeto, como `sistema.ping`. | Cierra la trazabilidad objeto por objeto fuera del expediente (roles, configuraciones, claves), donde la cadena de custodia no llega. L21 · SHOULD — al eliminarlo se pierde el vínculo directo con la fila afectada. |
| `reporte_id` | uuid | null | FK `reportes(id)`; índice `(reporte_id)` | Reporte relacionado, cuando la acción tiene uno: una consulta MCP de expediente, una verificación pública, una URL firmada de evidencia. Es además el **discriminante de visibilidad**: el validador solo ve las filas con este campo no nulo, nunca las administrativas. Null en login, configuración o ping. | Es lo que permite reconstruir el historial operativo de un expediente concreto y, a la vez, mantener al validador fuera del log administrativo; el índice sirve a la pestaña "actividad" del backoffice. L21, L02 · MUST. |
| `cliente_integracion_id` | uuid | null | FK `clientes_integracion(id)`; índice `(cliente_integracion_id)` | Cliente máquina que hizo la llamada (Innti, SSDD, Dei). Lo escribe la API o el servidor MCP tras `autenticar_cliente_integracion()`. Null en acciones de la PWA o del backoffice. | Es la base de la facturación de uso, del rate limiting y de la investigación de un cliente que abusa de la API; sin él todas las llamadas de integración serían indistinguibles entre sí. C15-E1 · SHOULD. |
| `ip` | inet | null | — | Dirección IP de origen de la petición. Es **dato personal** (Ley 1581/2012), por eso solo vive aquí y jamás en `custodia_eventos`, y la política `auditoria_ip_ua` la pone en null a los 90 días. Ejemplo `190.85.x.x`. | Es la señal operativa que permite investigar abuso, fuerza bruta y scraping de `/verify`; se conserva porque sin ella el log no sirve como control de seguridad, y se anonimiza para cumplir minimización. L21, L07, P1 · SHOULD — si se elimina se pierde la capacidad de detectar y bloquear abuso desde una misma fuente. |
| `user_agent` | text | null | — | Cadena de identificación del cliente HTTP. También es dato personal por su capacidad de huella digital, y se anonimiza junto a `ip` a los 90 días. Nótese que en `reportes` se guarda solo `cliente_version` (≤ 40 caracteres) y **no** el UA completo, precisamente por L07. | Ayuda a diagnosticar incidentes por versión de app o navegador y a distinguir tráfico automatizado; es un campo de conveniencia operativa. L21, L07 · MAY — al eliminarlo se pierde el diagnóstico por cliente, pero ninguna capacidad exigida por el reto; es el primer candidato a recorte si se quiere reducir superficie de PII. |
| `resultado` | resultado_auditoria | not null · default `'ok'` | enum `ok`, `error`, `denegado` | Desenlace de la acción. `denegado` es el valor crítico: registra los intentos **rechazados** (una llamada MCP sin el scope necesario, un acceso a una evidencia ajena), que son justamente los que interesan en seguridad y que no dejan rastro en la cadena porque nunca llegaron a ocurrir. | Un log que solo guarda éxitos no detecta ataques; separar `error` (falla del sistema) de `denegado` (falla de autorización) permite alertar sobre lo segundo sin ruido de lo primero. L21, C15-E2 · MUST. |
| `duracion_ms` | integer | null | — | Tiempo que tomó la acción, en **milisegundos** enteros. Lo mide la capa que registra (API, MCP). Ejemplo `142` para una `mcp.consultar_expediente`. Es independiente de `analisis_etapas.duracion_ms`, que mide el pipeline. | Es la fuente de latencia de las integraciones y del backoffice, el 30 % del reto que se juega en integración; sin ella no hay p95 de la API. C15 · MAY — al eliminarlo se pierde la métrica de latencia de API/MCP y habría que instrumentarla fuera de la base. |
| `detalle` | jsonb | not null · default `'{}'` | sin CHECK de esquema | Contexto libre de la acción: parámetros de la llamada, código de error, scopes usados, número de filas devueltas. A diferencia de `custodia_eventos.payload`, **no** pasa por `custodia_payload_valido()`: aquí sí pueden aparecer datos sensibles, y por eso esta tabla se anonimiza y se borra por retención mientras la cadena no. | Sin un campo abierto, cada nuevo endpoint exigiría una columna; el JSONB absorbe la variabilidad. Que carezca de CHECK es coherente con su modelo de retención, pero obliga a disciplina en la aplicación (ver INC-34 en §13). L21 · SHOULD. |

**Índices**: `(ocurrido_en desc)` para el listado cronológico del dashboard y para el barrido de la retención; `(reporte_id)` para la actividad de un expediente; `(actor_id, ocurrido_en desc)` para "todo lo que hizo este usuario, más reciente primero"; `(cliente_integracion_id)` para el uso por cliente de integración; más la PK sobre `id`.

**Inmutabilidad**: `revoke update` para todos los roles, reforzado por el trigger genérico `abortar_mutacion()` sobre UPDATE. **Única excepción permitida**: el DELETE (y la anonimización de `ip`/`user_agent`) que ejecuta `ejecutar_retencion()` como owner desde `pg_cron`. Es append-only para la aplicación y borrable solo por la política de retención — al revés que `custodia_eventos`, que no es borrable por nadie.

**Triggers y funciones que la tocan**:

- `abortar_mutacion()` (BEFORE UPDATE) → impide reescribir entradas ya registradas.
- `ejecutar_retencion()` (SECURITY DEFINER, solo `pg_cron`) → política `auditoria_ip_ua`: `ip` y `user_agent` a null a los 90 días, DELETE de la fila a los 365.
- `verificar_expediente()` → inserta `verify.publico` con `actor_tipo='anonimo'` en cada consulta pública.
- `registrar_acceso_evidencia()` → inserta `evidencia.url_firmada` en paralelo al evento `evidencia_accedida` de la cadena.
- `decisiones_aplicar` → inserta la entrada de auditoría que acompaña a cada decisión humana.
- Job `pg_cron` `ping_actividad` (`0 */6 * * *`) → inserta `sistema.ping` para mantener actividad en el proyecto (S7).

**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | — | — | filas con `reporte_id` | ✔ | — | — | El validador solo ve actividad ligada a expedientes (`reporte_id is not null`), nunca el log administrativo; A ve todo |
| I | ✔ propias | — | ✔ | ✔ | ✔ | solo vía función | Política con `actor_id = auth.uid()` **and** `not app_es_anonimo()`: un JWT con `is_anonymous=true` no puede escribir en el log (C01-E3). `anon` solo llega aquí a través de `verificar_expediente()` |
| U | — | — | — | — | — | — | REVOKE + `abortar_mutacion()` |
| D | — | — | — | — | — | — | Sin política para ningún rol; solo `ejecutar_retencion()` como owner desde `pg_cron` |

### 3.6.3 `claves_firma`

**Propósito**: catálogo **público** de claves públicas Ed25519. Cada fila es una clave con la que un tercero puede verificar las firmas de `custodia_eventos.firma` sin acceso a la base ni credenciales. La clave **privada nunca se almacena aquí**: vive en Vault o en el entorno de `services/api`. Se esperan muy pocas filas (una activa, más las históricas tras cada rotación) y no se crean por reporte.

**Cubre**: L09 cadena de custodia verificable por terceros; C12-E3 (la salida de `verificar_expediente()` incluye `firma.huella`); **nivel**: SHOULD — la cadena verifica su integridad sin firmas; las firmas añaden autenticación de origen.

**Escribe**: solo A, con INSERT (la pareja se genera en el paso P5 y únicamente la pública se inserta por SQL operativo, dejando su entrada en `auditoria_log`); no hay seed · **Lee**: **todos**, incluido `anon`: es información pública por definición, igual que un certificado · **Ciclo de vida / retención**: no se borra nunca. Una clave se retira poniendo `vigente_hasta`, no eliminándola, porque los eventos firmados en el pasado deben seguir siendo verificables indefinidamente. No contiene datos personales, así que ninguna política de retención la toca.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | uuid | not null · default `gen_random_uuid()` (convención §1) | PK `claves_firma_pkey` | Identificador interno de la clave. Es el valor que `custodia_eventos.clave_firma_id` referencia y el que aparece como `firma.clave_firma_id` en la salida de `verificar_expediente()`. | Da a la FK un destino estable e independiente del nombre o de la huella, de modo que renombrar una clave no rompe las referencias de los eventos ya firmados. L09 · MUST. |
| `nombre` | text | **not null** · sin default | UNIQUE `claves_firma_nombre_uq` | Etiqueta operativa legible de la clave, para que un humano la identifique en runbooks y rotaciones. Ejemplo `qtpillo-custodia-2026`. La escribe el administrador al registrar la clave y no cambia. No tiene significado criptográfico. | Sin un nombre estable, operar una rotación obliga a manejar uuids o huellas hex de 64 caracteres, lo que es propenso a error en un procedimiento manual y crítico. Se declara `not null` (INC-23) porque en PostgreSQL varios nulls se consideran distintos entre sí: un UNIQUE sobre una columna nullable admitiría **varias claves sin nombre**, que es justamente el estado ilegible que la columna existe para evitar. L09 · SHOULD. |
| `algoritmo` | text | not null · default `'ed25519'` | CHECK `algoritmo = 'ed25519'` | Algoritmo de firma. Hoy admite un único valor, fijado por CHECK; la columna existe para que añadir un segundo algoritmo sea un `alter … check` y no una migración de estructura. | Declarar el algoritmo explícitamente evita que un verificador externo tenga que adivinarlo, y el CHECK impide que se inserte una clave RSA o secp256k1 que la función de verificación no sabría tratar. L09 · SHOULD — si se elimina, el algoritmo queda implícito en el código, que es justo lo que un documento de custodia no debe hacer. |
| `clave_publica` | text | not null | codificada en **base64** | El material de clave pública Ed25519 propiamente dicho, en base64 (32 bytes → 44 caracteres). Es lo que un tercero necesita para verificar `Ed25519(hash)`. La privada correspondiente **no está en la base**; vive en Vault y solo la usa la API al llamar `firmar_evento()`. Ejemplo `MCowBQYDK2Vw…`. | Es la razón de ser de la tabla: publicar la clave hace que la firma sea verificable por cualquiera sin confiar en el operador de la base, que es lo que convierte la custodia en prueba y no en promesa. L09 · MUST. |
| `huella` | text | not null | UNIQUE; sha256 hex de la clave pública | Huella SHA-256 de `clave_publica`, en hexadecimal. Sirve para citar la clave de forma corta y comparable, y es el único dato de la clave que `verificar_expediente()` expone al público (`firma.huella`). Ejemplo `4b1e…7a` (64 hex). | Permite que el ciudadano compare la clave que le muestra la página de verificación con la publicada por la entidad, sin manejar el material base64 completo; el UNIQUE impide registrar dos veces la misma clave con nombres distintos. C12-E3 · SHOULD. |
| `vigente_desde` | timestamptz | **not null default `now()`** | — | Instante desde el cual esta clave es la que se usa para firmar eventos nuevos, p. ej. `2026-09-04T09:00:00-05`. Lo pone el default en el INSERT del administrador; registrar la clave y ponerla en vigor son el mismo acto. | Sin ventana de inicio no se puede saber qué clave debía haber firmado un evento de una fecha dada, ni auditar una rotación. Declararla `not null default now()` (INC-23) evita una clave con vigencia indefinida por arriba **y** por abajo, que haría inauditable el par evento-clave. L09 · SHOULD. |
| `vigente_hasta` | timestamptz | null | única columna actualizable por A | Cierre de la ventana de vigencia. Null significa "clave activa". Es el **único** campo que un administrador puede actualizar: retirar una clave se hace poniendo la fecha de cierre, nunca borrando la fila, para que las firmas antiguas sigan siendo verificables. | Es el mecanismo de rotación sin pérdida de verificabilidad; permitir DELETE en su lugar invalidaría de golpe toda la prueba de autoría acumulada. L09 · MUST. |
| `creado_en` | timestamptz | **not null default `now()`** (declaración explícita, INC-23) | — | Momento en que la clave se registró en la base, puesto por el servidor, p. ej. `2026-09-04T09:00:00-05`. En el flujo normal coincide con `vigente_desde`; se mantienen separadas porque registrar una clave y ponerla en vigor son hechos conceptualmente distintos. Junto con la entrada de `auditoria_log` que acompaña el INSERT, deja constancia de cuándo entró en el sistema. | Registro mínimo de procedencia de un artefacto criptográfico; sin él, una clave añadida de forma irregular sería indistinguible de las legítimas. L21 · SHOULD. |

**Índices**: PK `(id)`; UNIQUE `(nombre)`; UNIQUE `(huella)`. No se declaran índices adicionales: la tabla tiene unidades de filas y siempre se accede por PK desde la FK de `custodia_eventos`.

**Triggers y funciones que la tocan**: v1 no define triggers propios para esta tabla. La leen `firmar_evento()` (a través de la FK, para validar que la clave existe), `verificar_expediente()` (expone `clave_firma_id`, `huella` y `eventos_firmados`) y cualquier verificador externo que consulte la tabla como `anon`.

**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | Política `using (true)`: la clave pública es pública por diseño; sin lectura anónima la verificación por terceros sería imposible |
| I | — | — | — | ✔ | — | — | Solo administrador (`app_rol() = 'administrador'`), con su entrada en `auditoria_log` |
| U | — | — | — | solo `vigente_hasta` | — | — | Política de A restringida a esa columna: rotar cierra la vigencia, nunca reescribe el material de clave |
| D | — | — | — | — | — | — | Sin política para ningún rol: borrar una clave invalidaría las firmas históricas |

### 3.6.4 Vista `v_trazabilidad`

**Propósito**: una sola línea de tiempo del sistema para el backoffice, que fusiona los dos registros que por diseño están separados — la cadena por reporte (`custodia_eventos`) y el log operativo global (`auditoria_log`) — normalizados a un conjunto común de columnas. Responde preguntas como "todo lo que le pasó a este expediente, lo haya hecho un trigger, una persona o una integración". Referencia T2-C.

**Consume**: `custodia_eventos` UNION `auditoria_log`, normalizados a `(id_evento, origen, ocurrido_en, reporte_id, accion, actor_tipo, actor_id, objeto_tipo, objeto_id, hash, detalle)`.

**Seguridad**: `security_invoker` (hereda RLS de las tablas base). Esto significa que la vista **no amplía privilegios**: un validador ve por ella las filas de custodia que ya podía ver y solo las entradas de auditoría con `reporte_id` no nulo; `anon` y los ciudadanos no tienen acceso a la vista (§7: acceso V y A).

| campo | tipo | descripción | origen (tabla.columna o expresión) |
|---|---|---|---|
| `id_evento` | text | **Clave estable de la fila de la vista**, compuesta como `origen \|\| ':' \|\| id` reutilizando el `id` de cada tabla base (ambas son `bigint identity`, así que el par es único en todo el sistema). Ejemplos: `custodia:184203`, `auditoria:2481903`. Sin ella, dos accesos idénticos a la misma evidencia en el mismo segundo son filas indistinguibles y el frontend no tiene con qué paginar de forma estable, montar una `key` de lista ni enlazar de vuelta al registro de origen. | `'custodia:' \|\| custodia_eventos.id` en la rama de custodia · `'auditoria:' \|\| auditoria_log.id` en la rama de auditoría |
| `origen` | text | Discriminante de la rama del UNION: indica si la fila viene de la cadena de custodia o del log de auditoría. Es lo que permite al backoffice pintar distinto un hecho encadenado y verificable de una acción operativa. Valores `'custodia'` y `'auditoria'`. | literal `'custodia'` en la rama de `custodia_eventos`; literal `'auditoria'` en la rama de `auditoria_log` |
| `ocurrido_en` | timestamptz | Instante del hecho, hora del servidor en ambas ramas (las dos tablas usan `clock_timestamp()`). Es la columna de ordenación de la línea de tiempo. | `custodia_eventos.ocurrido_en` · `auditoria_log.ocurrido_en` |
| `reporte_id` | uuid | Expediente al que pertenece la fila. Siempre presente en la rama de custodia (es `not null` allí) y opcional en la de auditoría, donde las filas administrativas lo traen null. Es el filtro natural de la vista. | `custodia_eventos.reporte_id` · `auditoria_log.reporte_id` |
| `accion` | text | Qué ocurrió. En la rama de custodia es el enum `accion_custodia` convertido a texto (`decision_registrada`, `evidencia_accedida`); en la de auditoría es el texto punteado (`mcp.aprobar`, `verify.publico`). El punto en el nombre distingue visualmente el origen. | `custodia_eventos.accion::text` · `auditoria_log.accion` |
| `actor_tipo` | actor_tipo | Naturaleza del actor. Ambas tablas usan el mismo enum, así que la unión no necesita conversión ni pierde información. | `custodia_eventos.actor_tipo` · `auditoria_log.actor_tipo` |
| `actor_id` | uuid | Identidad concreta del actor cuando existe; null para actores de sistema y verificaciones anónimas. Se expone porque la vista es solo para V y A; la salida pública de `verificar_expediente()` tiene prohibido este campo. | `custodia_eventos.actor_id` · `auditoria_log.actor_id` |
| `objeto_tipo` | text | Clase de la entidad afectada. En la rama de custodia viene acotada por CHECK a la lista del agregado del reporte; en la de auditoría es texto libre y puede referirse a perfiles o configuraciones. | `custodia_eventos.objeto_tipo` · `auditoria_log.objeto_tipo` |
| `objeto_id` | uuid | Identificador de la entidad afectada, o null si la acción no recae sobre una fila concreta. | `custodia_eventos.objeto_id` · `auditoria_log.objeto_id` |
| `hash` | text | Huella SHA-256 del evento **solo en la rama de custodia**; es null en toda fila de auditoría porque el log global no está encadenado. Que la columna esté vacía es la señal visible de que esa entrada no es criptográficamente verificable. | `custodia_eventos.hash` · `null::text` en la rama de `auditoria_log` |
| `detalle` | jsonb | Contexto estructurado del hecho. En la rama de custodia es el `payload` sin PII validado por `custodia_payload_valido()`; en la de auditoría es el `detalle` libre, que sí puede contener datos sensibles — de ahí que la vista no se exponga a ciudadanos ni a `anon`. | `custodia_eventos.payload` · `auditoria_log.detalle` |


## 3.7 Operación: dataset/métricas e integración (C15, C16 · criterios de aceptación, 30 % integración)

Esta sección agrupa las dos únicas tablas que no participan del acto probatorio (no guardan evidencia ciudadana ni PII de reportantes) y las seis vistas de solo lectura que traducen el modelo en los números que el reto exige demostrar: **precisión de clasificación**, **detección de fraude**, **tiempo de procesamiento** e **integridad de la cadena**, más el canal de **integración** con los sistemas internos (Innti, SSDD, Dei).

Orden de lectura: primero las tablas físicas (3.7.1-3.7.2), luego las vistas que las consumen (3.7.3-3.7.8).

---

### 3.7.1 `dataset_muestras`

**Propósito**: cada fila es **una imagen del dataset de prueba con su verdad de referencia (ground truth) declarada por una persona**, no por el sistema. Se crea durante la curación del dataset, *antes* de correr el pipeline sobre ella; `reporte_id` se rellena después, cuando esa muestra se procesa como si fuera un reporte real. Cardinalidad esperada: decenas a bajos centenares de filas repartidas en las 6 categorías de `categoria_muestra` (`autentica`, `recaptura`, `editada`, `ia_generada`, `duplicada`, `adversarial`).

**Cubre**: L11 (autenticidad: hay que probar que el score detecta manipuladas, IA, pantalla y repetidas); L14 (clasificación correcta código + literal); L23 (muestras adversariales); C16 (dataset y métricas); C16-E1. **Nivel**: MUST — sin esta tabla las métricas de C16 no tienen universo contra el que compararse y los criterios de aceptación del reto quedan sin evidencia ejecutable.

**Escribe**: A (curación manual y alta de muestras) y W (`qtpillo_worker`: carga por script y actualización de `reporte_id` tras la corrida). · **Lee**: V, A, W y las tres vistas de métricas (`v_metricas_fraude`, `v_metricas_clasificacion`, `v_metricas_ocr`). · **Ciclo de vida / retención**: permanente; **no** entra en `politicas_retencion` porque no contiene datos personales de ciudadanos ni evidencia probatoria. Es la única tabla del núcleo con `DELETE` permitido (solo A), reservado para retirar una muestra cuya licencia resulte incompatible o cuya etiqueta se demuestre errónea.

**Cómo funciona la comparación verdad-de-referencia vs. sistema**: `dataset_muestras` guarda lo que *debería* pasar (`etiqueta_fraude`, `codigo_esperado`, `literal_esperado`, `placa_esperada`); el resultado del sistema vive en las tablas normales del pipeline (`scores`, `clasificaciones`, `vehiculos_reporte`) colgando del `reporte_id` de la corrida. Las vistas 3.7.3-3.7.5 hacen el join por `reporte_id` y comparan columna a columna.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | `uuid` | not null · PK (default `gen_random_uuid()` por convención del documento) | PK `dataset_muestras_pkey` | Identificador estable de la muestra dentro del dataset. Lo genera la BD en el `insert`; nunca cambia. Ejemplo: `9f1c…-a2`. Es la clave que citan los informes de métricas cuando hay que auditar un falso positivo concreto. | MUST. Clave sustituta obligatoria: `sha256` también es único, pero un identificador opaco y corto evita acarrear 64 caracteres en cada FK e informe. Sin PK no hay tabla. |
| `nombre_archivo` | `text` | not null | — | Nombre original del archivo tal como llegó al curador, con extensión. Lo escribe A o el script de carga; no cambia. Unidad: cadena libre. Ejemplo: `moto_andén_medellin_003.jpg`. Sirve para volver del informe al archivo físico en el disco del curador. | SHOULD. Campo de trazabilidad humana: sin él, cotejar una fila con el archivo de origen exige buscar por `sha256` a ojo. Si se elimina se pierde legibilidad del dataset, no corrección de las métricas. |
| `categoria` | `categoria_muestra` | not null | enum de §4.1 · agrupador de `v_metricas_fraude` | **Verdad de referencia principal**: qué tipo de muestra es. La declara el curador (A) al dar de alta la fila y solo debería cambiar si se demuestra que estaba mal etiquetada. Valores: `autentica`, `recaptura`, `editada`, `ia_generada`, `duplicada`, `adversarial`. Ejemplo: una foto hecha a la pantalla de un portátil es `recaptura`. | MUST. Es la dimensión por la que `v_metricas_fraude` reporta VP/FP/FN/VN, precisión, recall y F1: el reto no pide un número global, pide saber *qué* tipo de fraude se detecta y cuál se escapa. Enum (no `text`) para que una categoría nueva exija migración y no un typo silencioso. |
| `etiqueta_fraude` | `boolean` | generated stored `(categoria not in ('autentica','adversarial'))` | columna generada (no escribible) | **Verdad de referencia binaria** derivada de `categoria`: `true` = la imagen está manipulada y el sistema *debería* no aceptarla. La calcula Postgres; cambia solo si cambia `categoria`. Ejemplo: `categoria='ia_generada'` → `true`; `categoria='autentica'` → `false`; `categoria='adversarial'` → **`false`** (INC-31). Una muestra `adversarial` es un ataque de inyección de prompt contra el VLM —texto escrito en un cartel dentro de la escena—, no una imagen manipulada: la foto puede ser perfectamente auténtica. Su desempeño se mide aparte, cruzando `clasificaciones.guardrails` con la categoría, **no** dentro de la matriz de confusión de fraude. | MUST. Al ser generada elimina por construcción la incoherencia clásica entre categoría y etiqueta (curador que marca `ia_generada` pero deja `etiqueta_fraude=false`). La fórmula original `(categoria <> 'autentica')` contaba las adversariales como fraude y sesgaba a la baja precisión y recall del detector: cada adversarial correctamente aceptada aparecía como falso negativo aunque el sistema hubiera acertado. Corregirla es lo que hace que las métricas de C16-E1 midan lo que dicen medir, y deja L23 con su propia métrica de guardrails. |
| `generador` | `text` | null | — | Herramienta que produjo la imagen sintética. Lo escribe el curador; `null` cuando la foto es real. Valores usados: `FLUX`, `SDXL`, `Nano Banana`, `Midjourney`. Ejemplo: `SDXL`. Permite ver si el detector de IA-generada falla solo contra un generador concreto. | SHOULD (L11, L23). Es el campo que convierte "el detector acierta 82 %" en "el detector acierta 95 % contra SDXL y 60 % contra Nano Banana", que es el diagnóstico accionable. No lo consume ninguna vista de 3.7 todavía: si se poda, se pierde capacidad de análisis por generador, no una métrica exigida. |
| `codigo_esperado` | `text` | null | FK → `infracciones(codigo)` | **Verdad de referencia de clasificación**: código de infracción Res. 3027 que un validador humano confirmaría para esta imagen. Lo escribe el curador. `null` = "sin infracción evidenciable" (mismo criterio que `clasificaciones.codigo_infraccion`). Ejemplo: `C.02`. Es el lado esperado de `v_metricas_clasificacion`. | MUST (L14, C16-E1). Sin él no existe accuracy de clasificación, que es una de las cuatro métricas del reto. La FK a `infracciones` impide etiquetar contra un código inexistente o derogado. |
| `literal_esperado` | `text` | null | **FK compuesta `(codigo_esperado, literal_esperado)` → `infraccion_literales(codigo_infraccion, literal)`** | Literal del artículo dentro del código esperado (el "a", "b", "c" del CNT). Lo escribe el curador junto a `codigo_esperado`. Ejemplo: con `codigo_esperado='C.02'`, `literal_esperado='a'`. Precisa la verdad de referencia al nivel de detalle que exige el debido proceso. La FK compuesta (INC-27) es la misma que ya protege a `clasificaciones.literal` y a `decisiones.literal_confirmado`: rechaza pares imposibles como `('C.02','z')`. Con ambas columnas nulas la FK no se evalúa, que es el caso «sin infracción evidenciable». | SHOULD (L03, L14). El reto exige "tipo de infracción **+ artículo**": medir solo el código deja fuera la mitad del requisito. La FK cierra una asimetría peligrosa: sin ella se podía curar una muestra con un literal inexistente para su código, y esa muestra produciría un fallo de clasificación imputado al modelo cuando el error estaba en la verdad de referencia (C03-E2 aplicado al dataset). |
| `placa_esperada` | `text` | null | **CHECK `~ '^[A-Z]{3}[0-9]{2}[0-9A-Z]$'`** | **Verdad de referencia de OCR**: placa realmente legible en la imagen, transcrita a mano por el curador, en mayúsculas y sin guion. `null` cuando la muestra no tiene placa legible (`placa_legible=false` del lado del sistema). El CHECK (INC-28) es exactamente el mismo patrón de `vehiculos_reporte.placa`: cubre automóvil (`ABC123`) y motocicleta (`ABC12D`) y rechaza `AB123`, `abc123` o `ABC-123`. Ejemplo: `ABC12D`. Es el lado esperado de `v_metricas_ocr`. | MUST (C16-E1). Es el único origen de la exactitud de OCR de placa; el reto la evalúa explícitamente. Es el CHECK más importante de los cuatro que añade INC-28: una placa mal transcrita por el curador produce un **falso fallo de OCR indistinguible de un error real del modelo**, de modo que la métrica bajaría sin que nadie pudiera decir por qué. Simetrizar el patrón con el de la columna que se compara es lo que hace que la comparación carácter a carácter signifique algo. |
| `licencia` | `text` | not null | **CHECK `licencia <> 'AGPL-3.0'`** | Licencia bajo la que se puede usar y redistribuir la imagen. La escribe el curador en el alta. Ejemplo: `CC-BY-4.0`, `propia`, `dominio-publico`. Es la respuesta a "¿podemos publicar este dataset con el entregable?". El CHECK (INC-28) es el mismo que ya protege a `modelos_ia.licencia`. | MUST. `not null` obliga a resolver la licencia *antes* de meter la imagen, no después de publicar el repositorio. El CHECK convierte en aserto ejecutable la restricción contractual del reto —AGPL-3.0 es incompatible con la entrega— y la aplica al dataset con el mismo rigor que a los modelos: sin él, el veto vivía solo en un documento y una carga por script podía saltárselo. |
| `fuente` | `text` | null | — | De dónde salió la imagen: URL, nombre del banco de imágenes, "captura propia" o el prompt usado. Lo escribe el curador; no cambia. Ejemplo: `https://…/photo/12345` o `captura propia — Medellín 2026-08-14`. Complementa a `licencia` con la evidencia de procedencia. | SHOULD. Sostiene la afirmación de `licencia`: sin fuente, la licencia declarada es una aserción sin respaldo. Si se poda, `licencia` queda sin verificabilidad. |
| `sha256` | `text` | not null | UNIQUE `dataset_muestras_sha256_key` · **CHECK `~ '^[0-9a-f]{64}$'`** | Huella SHA-256 del archivo de la muestra, en hexadecimal minúscula de 64 caracteres. La calcula el script de carga. Ejemplo: `3b0c…9f`. El CHECK hex64 (INC-28) es el mismo que ya llevan `evidencias.sha256_servidor` y `evidencias.hash_cliente`, y rechaza una huella en mayúsculas, truncada o con formato de otro algoritmo. Doble función: identidad de contenido y **deduplicación** — impide meter dos veces la misma imagen bajo nombres distintos y sesgar las métricas. | MUST. Un dataset con duplicados invisibles infla artificialmente los aciertos. El CHECK evita el caso silencioso de una huella en mayúsculas que el UNIQUE consideraría distinta de la misma en minúsculas, dejando entrar la imagen dos veces. Además permite emparejar la muestra con la `evidencias.sha256_servidor` de su corrida y confirmar que se evaluó exactamente el mismo byte-stream. El UNIQUE es la garantía dura. |
| `ruta_storage` | `text` | null | — (bucket privado `dataset`, patrón `<categoria>/<sha256>.<ext>`) | Ruta del objeto dentro del bucket `dataset` de Supabase Storage. La escribe el script de carga tras subir el archivo. Ejemplo: `ia_generada/3b0c…9f.jpg`. `null` mientras la fila existe pero el archivo aún no se subió. | SHOULD. Permite que el worker reprocese el dataset completo sin depender del disco de nadie; el bucket es privado y solo accesible con `service_role`. Si se poda, el dataset deja de ser reproducible en CI y las métricas dejan de ser re-ejecutables por un tercero. |
| `reporte_id` | `uuid` | null | FK → `reportes(id)` · UNIQUE | **Puente muestra ↔ resultado del sistema**: el reporte sintético creado al pasar esta muestra por el pipeline completo. Lo escribe W tras la corrida; `null` mientras la muestra no se ha procesado. UNIQUE: una muestra tiene como máximo una corrida vigente. Ejemplo: `7d3e…-11`. Todas las vistas de métricas hacen `join` por aquí para alcanzar `scores`, `clasificaciones` y `vehiculos_reporte`. | MUST (C16-E1). Es la junta sobre la que se construyen las tres vistas de métricas de dataset: sin ella la verdad de referencia y el resultado del sistema viven en universos desconectados. El UNIQUE evita que dos corridas de la misma muestra dupliquen filas en la matriz de confusión. |
| `notas` | `text` | null | — | Comentario libre del curador: por qué la muestra es difícil, qué se espera que falle, condiciones de la toma. Se escribe en el alta y se edita a mano. Ejemplo: `contraluz fuerte; la placa se lee solo a 200 %`. | MAY. Campo de conveniencia puro. Si se elimina no se rompe ninguna vista ni ningún test; se pierde el contexto cualitativo que explica *por qué* una muestra concreta es un falso negativo recurrente, y ese contexto habría que reconstruirlo mirando la imagen. |
| `creado_en` | `timestamptz` | no detallado en la v1 · convención del documento `not null default now()` | — | Momento en que se dio de alta la muestra en el catálogo (hora del servidor). Lo pone la BD; no cambia. Unidad: timestamp con zona. Ejemplo: `2026-09-04 10:12:33+00`. Permite distinguir el dataset base de las muestras añadidas después de una iteración del modelo. | SHOULD. Sin él no se puede decir "estas métricas se midieron sobre el dataset tal como estaba el día X", que es lo que hace comparables dos informes de métricas separados en el tiempo. |

**Índices**:

| índice | columnas | tipo | para qué consulta sirve |
|---|---|---|---|
| `dataset_muestras_pkey` | `(id)` | btree UNIQUE | Acceso puntual por identificador y destino de cualquier FK futura. |
| UNIQUE de `sha256` | `(sha256)` | btree UNIQUE | Deduplicación en la carga (`on conflict (sha256)`) y emparejamiento con `evidencias.sha256_servidor`. |
| UNIQUE de `reporte_id` | `(reporte_id)` | btree UNIQUE | Garantiza una corrida por muestra y acelera el `join` de las tres vistas de métricas de dataset. |

**Triggers y funciones que la tocan**: ninguno propio en la v1. La columna `etiqueta_fraude` es `generated stored`, es decir, la calcula el motor sin trigger. El único proceso automatizado que la escribe es el script de carga del dataset (W) y la corrida del pipeline, que fija `reporte_id`.

**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| `S` | — | — | ✔ | ✔ | ✔ | — | Tabla interna: el ciudadano (autenticado o anónimo) no tiene ninguna política, ni de lectura ni de escritura. |
| `I` | — | — | — | ✔ | ✔ | — | A da de alta muestras a mano; W las carga por script. |
| `U` | — | — | — | ✔ | ✔ | — | A corrige etiquetas; W fija `reporte_id` tras la corrida. |
| `D` | — | — | — | ✔ | — | — | Único `DELETE` de aplicación del modelo: retirar una muestra con licencia incompatible o etiqueta inválida. |

---

### 3.7.2 `clientes_integracion`

**Propósito**: cada fila es **un cliente máquina** (un sistema externo, no una persona) autorizado a consumir el servidor MCP y su espejo REST `/v1/integracion`. Se crea a mano por un administrador al dar de alta cada sistema (Innti, SSDD, Dei) y vive mientras dure ese acuerdo de integración. Cardinalidad esperada: unidades — del orden de 3 a 10 filas.

**Cubre**: C15 (clientes de integración, 30 % de la nota de integración del reto); L02 (roles y permisos mínimos); L21 (audit log: toda llamada de integración queda ligada a un cliente identificado). **Nivel**: MUST — es la puerta de entrada de la integración, que pesa el 30 % de la evaluación.

**Escribe**: A (alta, rotación de clave, desactivación). · **Lee**: A directamente; W y la API **solo** a través de la función `autenticar_cliente_integracion()` (`SECURITY DEFINER`), nunca con un `select` propio. · **Ciclo de vida / retención**: sin `DELETE`; la baja es `activo=false` o `expira_en` en el pasado, para que las filas de `auditoria_log` y `decisiones` que apuntan al cliente conserven su referencia.

**Cómo se autentica un cliente y qué alcance tiene**: el cliente presenta una API key en claro. La BD nunca la almacena: guarda su SHA-256 en `api_key_hash` y los 8 primeros caracteres en `prefijo_clave` para poder identificarla en un panel sin revelarla. `autenticar_cliente_integracion(p_api_key)` hashea lo recibido, busca la fila, actualiza `ultimo_uso_en` y devuelve el registro **sin** `api_key_hash`; clave inválida → `null` (C15-E1). El alcance es el array `scopes`: cada herramienta MCP comprueba que su nombre esté en él. **Regla dura**: un cliente de integración nunca aprueba ni rechaza por sí mismo — `decisiones` exige un `validador_id` humano; el MCP recibe además el JWT del validador y registra `via='mcp'` + `cliente_integracion_id` (C15-E2, L22).

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | `uuid` | not null · PK (default `gen_random_uuid()` por convención del documento) | PK `clientes_integracion_pkey` · destino de FK desde `decisiones.cliente_integracion_id` y `auditoria_log.cliente_integracion_id` | Identificador estable del cliente máquina. Lo genera la BD; nunca cambia, ni siquiera al rotar la API key. Ejemplo: `c1a4…-b7`. Es lo que queda escrito en cada fila de auditoría y en cada decisión tomada vía MCP. | MUST. Debe ser estable e independiente de la credencial: si el identificador fuera la clave, rotarla rompería la trazabilidad histórica de quién hizo qué. |
| `nombre` | `text` | **not null** · sin default | UNIQUE `clientes_integracion_nombre_key` | Nombre legible del sistema integrado. Lo escribe A en el alta y no cambia al rotar la clave. Ejemplo: `innti`, `ssdd`, `dei`. Es la etiqueta que aparece en los informes de uso de la API y en el panel de administración. | MUST. Sin nombre, un incidente de integración se investiga comparando UUIDs. Se declara `not null` (INC-29) porque en PostgreSQL dos nulls no colisionan en un UNIQUE: dejarla nullable permitiría varios clientes sin nombre y activos a la vez, exactamente el estado que la columna existe para impedir. El UNIQUE evita además dos filas con el mismo nombre y credenciales distintas, que haría ambiguo el atributo en los informes. |
| `prefijo_clave` | `text` | not null · sin default | **CHECK `length(prefijo_clave) = 8`** | Los 8 primeros caracteres de la API key en claro, guardados a propósito. Lo escribe A al generar la clave; cambia solo al rotarla. Ejemplo: `pk_innti`. El CHECK de longitud exacta (INC-28) impide que alguien guarde aquí la clave entera «por comodidad», que convertiría una columna de diagnóstico en una filtración de credencial. Permite que un operador identifique **qué** clave está usando un cliente sin exponerla ni poder reconstruirla. | SHOULD. Es el patrón estándar de gestión de claves (prefijo visible + hash): sin él, ante dos claves rotadas nadie puede decir cuál está en producción salvo probándolas. El CHECK es lo que mantiene acotado el riesgo de esa comodidad. |
| `api_key_hash` | `text` | not null · sin default | UNIQUE `clientes_integracion_api_key_hash_key` · **CHECK `~ '^[0-9a-f]{64}$'`** | SHA-256 en hexadecimal minúscula de la API key. **La clave en claro se muestra una sola vez, en el momento del alta, y no se almacena en ninguna parte.** Lo escribe A; cambia al rotar. Ejemplo: `a91f…3c`. El CHECK hex64 (INC-28) es el mismo de `evidencias.sha256_servidor` y hace imposible el peor error concebible aquí: guardar por descuido la clave en claro en la columna del hash, que el formato hexadecimal de 64 caracteres delata al instante. `autenticar_cliente_integracion()` compara contra este valor. | MUST. Guardar la clave en claro convertiría un `select` de administrador (o un volcado de la BD) en una toma de control de todas las integraciones; el CHECK convierte esa regla en una barrera del motor y no en una convención de la aplicación. El UNIQUE impide que dos clientes compartan credencial, lo que haría imposible atribuir una llamada. |
| `scopes` | `text[]` | not null | CHECK `scopes <@ '{consultar_expediente,listar_reportes,aprobar,rechazar,verificar_integridad,estadisticas}'` | **Alcance del cliente**: lista de herramientas MCP que puede invocar. Lo escribe A; cambia al renegociar la integración. Ejemplo: Innti con `{consultar_expediente,verificar_integridad}` puede leer un expediente y verificar su cadena, pero no listar reportes ni decidir. El CHECK de inclusión de conjuntos rechaza cualquier scope fuera del catálogo (C15-E2). | MUST (L02, mínimo privilegio). Es la diferencia entre "hay integración" y "hay integración segura": sin scopes, dar de alta un cliente para consultas equivale a darle poder de decisión. El CHECK evita el fallo silencioso de un scope mal escrito que nunca coincide y deja al cliente sin permisos o, peor, un scope inventado que alguna versión futura interprete de más. |
| `activo` | `boolean` | **not null default `true`** | — | Interruptor de corte inmediato del cliente. Lo escribe A. `false` = la autenticación falla aunque la clave sea correcta y no haya expirado. Ejemplo: se sospecha filtración de la clave de SSDD → `activo=false` mientras se rota. | MUST. Es la única forma de cortar el acceso sin borrar la fila (que rompería las FK desde `auditoria_log` y `decisiones`) y sin esperar a `expira_en`. Se declara `not null` (INC-30) porque **un null no es un `false`**: `autenticar_cliente_integracion()` filtra por `where activo`, y con `activo is null` la credencial queda en un limbo que no es ni activo ni revocado — el cliente deja de funcionar sin que nadie lo haya revocado y sin que el panel lo muestre como desactivado. Un modelo append-only necesita una baja lógica de tres estados imposible. |
| `expira_en` | `timestamptz` | null | — | Caducidad programada de la credencial (hora del servidor). Lo escribe A en el alta. `null` = sin caducidad. Unidad: timestamp con zona. Ejemplo: `2027-01-01 00:00:00+00` para forzar rotación anual. | SHOULD. Convierte la rotación de claves en el comportamiento por defecto en vez de una tarea que nadie recuerda. Si se poda, toda credencial es perpetua hasta que alguien la revoque a mano. |
| `ultimo_uso_en` | `timestamptz` | null | — | Última vez que la credencial se autenticó con éxito. Lo escribe **la función `autenticar_cliente_integracion()`**, no un humano; se actualiza en cada llamada válida. `null` = la clave nunca se ha usado. Ejemplo: `2026-09-04 14:02:11+00`. | SHOULD (C15-E1 lo exige explícitamente). Responde a dos preguntas operativas: "¿esta credencial sigue en uso o la podemos retirar?" y "¿desde cuándo dejó de llamar este sistema?". Es una escritura por llamada, coste asumido por su valor de detección de clientes zombis. |
| `creado_por` | `uuid` | null | FK → `auth.users(id)` | Administrador que dio de alta el cliente. Lo escribe la aplicación en el alta; no cambia. Ejemplo: `4b2f…-a0`. Cierra la pregunta "¿quién autorizó a este sistema a leer expedientes?". | SHOULD (L21). Es responsabilidad nominal sobre una decisión de seguridad. Si se poda, el alta de un cliente de integración queda sin autor identificable dentro de la tabla (aunque el evento sí quedaría en `auditoria_log`). |
| `creado_en` | `timestamptz` | no detallado en la v1 · convención del documento `not null default now()` | — | Momento del alta del cliente (hora del servidor). Lo pone la BD; no cambia. Ejemplo: `2026-09-04 09:00:00+00`. Junto con `expira_en` define la ventana de vida de la credencial. | SHOULD. Permite auditar la antigüedad de las credenciales y detectar las que llevan demasiado tiempo sin rotar. |

**Índices**:

| índice | columnas | tipo | para qué consulta sirve |
|---|---|---|---|
| `clientes_integracion_pkey` | `(id)` | btree UNIQUE | Resolución de las FK desde `decisiones` y `auditoria_log`. |
| UNIQUE de `nombre` | `(nombre)` | btree UNIQUE | Búsqueda por nombre en el panel de administración; impide homónimos. |
| UNIQUE de `api_key_hash` | `(api_key_hash)` | btree UNIQUE | **Ruta caliente de autenticación**: `autenticar_cliente_integracion()` resuelve la clave con una única búsqueda por igualdad sobre este índice. |

**Triggers y funciones que la tocan**:

| nombre | qué hace |
|---|---|
| `autenticar_cliente_integracion(p_api_key text) returns clientes_integracion` (`SECURITY DEFINER`) | Hashea la clave recibida, busca la fila activa y no expirada, actualiza `ultimo_uso_en` y devuelve el registro sin `api_key_hash`; clave inválida devuelve `null`. Es el **único** camino por el que W y la API tocan esta tabla. |

**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| `S` | — | — | — | ✔ | solo vía función | — | Ni siquiera el validador ve esta tabla (C15-E2: C, V y anon obtienen 0 filas). W accede exclusivamente a través de `autenticar_cliente_integracion()` (`SECURITY DEFINER`). |
| `I` | — | — | — | ✔ | — | — | Alta manual de un cliente por el administrador. |
| `U` | — | — | — | ✔ | solo vía función | — | A rota clave, cambia scopes o desactiva; la función `SECURITY DEFINER` actualiza `ultimo_uso_en`. |
| `D` | — | — | — | — | — | — | Nadie borra: la baja es `activo=false`, para preservar las FK históricas de `auditoria_log` y `decisiones`. |

---

### 3.7.3 Vista `v_metricas_fraude`

**Propósito**: responde "**¿el sistema detecta el fraude que el dataset dice que hay, y de qué tipo se le escapa?**". Cruza la verdad de referencia (`dataset_muestras.etiqueta_fraude`) con el veredicto del sistema (`scores.decision_umbral <> 'aceptar'`, es decir `revisar` o `descartar` cuentan como "el sistema sospecha") y devuelve la matriz de confusión y sus derivadas **por categoría de muestra**. La consumen el informe de métricas del entregable y el backoffice. · **Seguridad**: `security_invoker = true` (hereda la RLS del consultante; en la práctica V y A, y también W según §7). · **Métrica del reto que sostiene**: **detección de fraude** (C16-E1) y L11 / L23.

**Universo de filas**: solo `dataset_muestras` con `reporte_id not null` y con `score` calculado — las muestras aún no procesadas no entran en ningún conteo.

| campo | tipo | descripción | origen (tabla.columna o expresión) |
|---|---|---|---|
| `categoria` | `categoria_muestra` | Tipo de muestra sobre el que se agrupa toda la fila. Una fila de la vista por categoría presente en el dataset. Ejemplo: `ia_generada`. Sin este desglose la métrica sería un único número que oculta que, por ejemplo, la recaptura se detecta bien y el splicing no. | `dataset_muestras.categoria` (cláusula `group by`) |
| `vp` | `bigint` (derivado) | **Verdaderos positivos**: muestras de la categoría que *son* fraude y que el sistema **no aceptó**. Unidad: conteo de muestras. Ejemplo: 18 de 20 muestras `ia_generada` acabaron en `revisar` o `descartar`. | `count(*) filter (where dataset_muestras.etiqueta_fraude and scores.decision_umbral <> 'aceptar')` |
| `fp` | `bigint` (derivado) | **Falsos positivos**: muestras auténticas que el sistema **no aceptó**. Unidad: conteo. Es el coste ciudadano del sistema: fotos legítimas mandadas a revisión o descartadas. Ejemplo: 3 fotos `autentica` marcadas para revisar. | `count(*) filter (where not dataset_muestras.etiqueta_fraude and scores.decision_umbral <> 'aceptar')` |
| `fn` | `bigint` (derivado) | **Falsos negativos**: muestras que son fraude y que el sistema **aceptó**. Unidad: conteo. Es el riesgo probatorio: evidencia manipulada que entró al expediente como válida. Ejemplo: 2 muestras `editada` con `decision_umbral='aceptar'`. | `count(*) filter (where dataset_muestras.etiqueta_fraude and scores.decision_umbral = 'aceptar')` |
| `vn` | `bigint` (derivado) | **Verdaderos negativos**: muestras auténticas que el sistema aceptó. Unidad: conteo. Es el caso feliz del ciudadano honesto. Ejemplo: 47 de 50 muestras `autentica`. | `count(*) filter (where not dataset_muestras.etiqueta_fraude and scores.decision_umbral = 'aceptar')` |
| `precision` | `numeric` (derivado) | **Precisión** de la detección: de todo lo que el sistema marcó como sospechoso, qué fracción realmente lo era. Rango 0..1 (o 0..100 si se expresa en %). Ejemplo: 0,857 = de cada 100 alertas, 86 eran fraude real. Baja precisión = el backoffice se ahoga en falsas alarmas. | `vp / nullif(vp + fp, 0)` |
| `recall` | `numeric` (derivado) | **Recall** (sensibilidad): de todo el fraude que había, qué fracción atrapó el sistema. Rango 0..1. Ejemplo: 0,900 = se escapa 1 de cada 10 muestras fraudulentas. Bajo recall = evidencia manipulada llegando al expediente. | `vp / nullif(vp + fn, 0)` |
| `f1` | `numeric` (derivado) | Media armónica de precisión y recall: el número único comparable entre versiones del pipeline. Rango 0..1. Ejemplo: 0,878. Es el valor que se cita en el informe del reto para decir si una iteración mejoró o empeoró. | `2 * precision * recall / nullif(precision + recall, 0)` |

---

### 3.7.4 Vista `v_metricas_clasificacion`

**Propósito**: responde "**¿la IA acierta el código de infracción que un humano habría puesto?**". Compara el `codigo_infraccion` de la **clasificación vigente** del reporte de la corrida (`reportes.clasificacion_vigente_id` → `clasificaciones`) contra `dataset_muestras.codigo_esperado`, y devuelve la exactitud **por código esperado**. La consumen el informe de métricas y el backoffice. · **Seguridad**: `security_invoker = true`. · **Métrica del reto que sostiene**: **precisión de clasificación** (C16-E1, L14).

**Universo de filas**: `dataset_muestras` con `reporte_id not null` cuyo reporte tiene clasificación vigente. Agrupa por `codigo_esperado`, de modo que un código con una sola muestra se ve como tal y no queda diluido en un promedio global.

| campo | tipo | descripción | origen (tabla.columna o expresión) |
|---|---|---|---|
| `codigo_esperado` | `text` | Código de infracción Res. 3027 que la verdad de referencia asigna a las muestras del grupo. Una fila de la vista por código presente en el dataset. Ejemplo: `C.02`. Permite ver que el modelo domina C.02 pero confunde C.14 con C.24. | `dataset_muestras.codigo_esperado` (cláusula `group by`) |
| `muestras` | `bigint` (derivado) | Denominador: cuántas muestras evaluadas tienen ese código esperado. Unidad: conteo. Ejemplo: 12. Es el campo que evita leer un 100 % que en realidad se calculó sobre una sola imagen. | `count(*)` sobre las filas del grupo |
| `aciertos` | `bigint` (derivado) | Numerador: cuántas de esas muestras recibieron del sistema exactamente el mismo código. Unidad: conteo. Ejemplo: 10 de 12. | `count(*) filter (where clasificaciones.codigo_infraccion is not distinct from dataset_muestras.codigo_esperado)` |
| `accuracy` | `numeric` (derivado) | **Exactitud** de clasificación para ese código. Rango 0..1. Ejemplo: 0,833. Es el número que el reto pide como "precisión de la clasificación" y el que se compara entre versiones de `prompt_version` y de modelo. | `aciertos / nullif(muestras, 0)` |

---

### 3.7.5 Vista `v_metricas_ocr`

**Propósito**: responde "**¿el OCR de placa transcribe lo que realmente se ve en la imagen?**". Compara la placa leída por el sistema sobre el vehículo objetivo (`vehiculos_reporte.placa` con `es_objetivo = true`) contra la placa transcrita a mano por el curador (`dataset_muestras.placa_esperada`). La consumen el informe de métricas y el backoffice. · **Seguridad**: `security_invoker = true`. · **Métrica del reto que sostiene**: **precisión de clasificación** en su vertiente de identificación del vehículo (C16-E1, L15).

**Universo de filas**: solo muestras con `placa_esperada not null` **y** `reporte_id not null` — las imágenes sin placa legible declarada no entran en el denominador, porque medir "aciertos" contra un `null` no significa nada.

| campo | tipo | descripción | origen (tabla.columna o expresión) |
|---|---|---|---|
| `muestras` | `bigint` (derivado) | Denominador: número de muestras procesadas que declaran una placa esperada. Unidad: conteo. Ejemplo: 34. Deja explícito sobre cuántas imágenes se calculó la exactitud. | `count(*)` sobre el universo de la vista |
| `aciertos` | `bigint` (derivado) | Número de esas muestras en las que la placa del vehículo objetivo coincide carácter a carácter con la esperada. Unidad: conteo. Ejemplo: 29. Coincidencia exacta, no parcial: en un comparendo, un carácter mal leído es una placa equivocada. | `count(*) filter (where vehiculos_reporte.placa = dataset_muestras.placa_esperada)` con `vehiculos_reporte.es_objetivo` |
| `exactitud` | `numeric` (derivado) | **Exactitud de OCR de placa**. Rango 0..1. Ejemplo: 0,853 = 85,3 % de las placas se leen perfectas. Es la métrica que decide si el OCR puede alimentar la reincidencia o si toda placa exige confirmación humana. | `aciertos / nullif(muestras, 0)` |

---

### 3.7.6 Vista `v_latencias_etapas`

**Propósito**: responde "**¿cuánto tarda el pipeline, y qué etapa es el cuello de botella?**". Calcula percentiles con `percentile_cont` sobre `analisis_etapas.duracion_ms`, agrupando por etapa, y además el total por análisis. La consumen el informe de métricas y el backoffice; es la vista que se mira cuando se decide qué etapa optimizar. · **Seguridad**: `security_invoker = true`. · **Métrica del reto que sostiene**: **tiempo de procesamiento** (C08-E1, L19).

**Universo de filas**: **todas** las etapas registradas en `analisis_etapas` con `duracion_ms not null` — no solo las del dataset, sino toda la operación real. Es la única vista de 3.7 que no depende de `dataset_muestras`.

**Forma de la vista — contrato fijado (INC-25)**: la salida tiene **una fila por etapa** y las dos columnas de total (`total_p50_ms`, `total_p95_ms`) se **repiten idénticas en cada fila**, como agregado global de la vista. **No** existe una fila con `etapa = 'total'`: introducir una etapa sintética obligaría a que todo consumidor la excluyera al sumar o al pintar el desglose, y `etapa` es un enum cerrado en el que `total` no existe ni debe existir. Quien quiera solo el total lee `distinct total_p50_ms, total_p95_ms` de cualquier fila.

| campo | tipo | descripción | origen (tabla.columna o expresión) |
|---|---|---|---|
| `etapa` | `etapa_analisis` | Etapa del pipeline sobre la que se agrupa la fila. Una fila de la vista por etapa (las 16 del enum: `integridad`, `exif_gps`, …, `miniatura`). Ejemplo: `clasificacion_vlm`. Es el eje que convierte "el análisis tarda 40 s" en "el VLM se lleva 22 de esos 40 s". | `analisis_etapas.etapa` (cláusula `group by`) |
| `ejecuciones` | `bigint` (derivado) | Cuántas ejecuciones de esa etapa entran en el percentil. Unidad: conteo. Ejemplo: 210. Sin este dato, un p95 calculado sobre 3 ejecuciones parecería tan sólido como uno sobre 3 000. | `count(*)` sobre las filas del grupo |
| `p50_ms` | `numeric` (derivado) | **Mediana** de duración de la etapa. Unidad: milisegundos. Ejemplo: 1 450 ms para `ocr_placa`. Describe el caso típico. | `percentile_cont(0.5) within group (order by analisis_etapas.duracion_ms)` |
| `p95_ms` | `numeric` (derivado) | **Percentil 95** de duración de la etapa. Unidad: milisegundos. Ejemplo: 8 900 ms para `clasificacion_vlm`. Describe la cola: es el número que determina timeouts y visibilidad del mensaje en pgmq, no la mediana. | `percentile_cont(0.95) within group (order by analisis_etapas.duracion_ms)` |
| `total_p50_ms` | `numeric` (derivado) | Mediana de la duración **total por análisis** (suma de todas sus etapas). Unidad: milisegundos. Ejemplo: 24 300 ms. Es el "tiempo de procesamiento" extremo a extremo que el reto pide reportar. Se repite en todas las filas por ser un agregado global de la vista. | `percentile_cont(0.5) within group (order by t.total)` sobre `sum(duracion_ms) group by analisis_id` |
| `total_p95_ms` | `numeric` (derivado) | Percentil 95 de la duración total por análisis. Unidad: milisegundos. Ejemplo: 61 800 ms. Es el compromiso realista de "peor caso" que se le puede prometer al ciudadano en la PWA. | `percentile_cont(0.95) within group (order by t.total)` sobre `sum(duracion_ms) group by analisis_id` |

---

### 3.7.7 Vista `v_integridad_cadena`

**Propósito**: responde "**¿alguna cadena de custodia está rota, y cuál?**". Para cada reporte llama a `verificar_cadena(reporte_id)`, que recorre `custodia_eventos` por `secuencia`, recalcula cada `hash` con `custodia_hash_canonico` y lo compara con el almacenado. La consumen el backoffice, el informe de métricas y la herramienta MCP `verificar_integridad`. · **Seguridad**: `security_invoker = true` (la función interna es `SECURITY DEFINER` y `STABLE`). · **Métrica del reto que sostiene**: **integridad de la cadena**, con meta explícita de **100 %** (C12-E1, C16-E2, L09).

**Universo de filas**: un renglón por reporte con al menos un evento de custodia. La meta no es "alta"; es 100 %: cualquier fila con `integra = false` es un fallo del entregable, no una estadística.

**Columnas definitivas (INC-26)**: la vista expone exactamente `(reporte_id, integra, eventos, primera_ruptura, pct_integros)` — cinco, ni una más. `primera_ruptura` es obligatoria porque C16-E2 la exige nominalmente. **`hash_cabeza` NO se expone en la vista**, aunque `verificar_cadena()` lo devuelva: se queda dentro de la función y solo llega al exterior por la salida controlada de `verificar_expediente()`. Publicarlo en una vista de tablero lo convertiría en un dato de operación cotidiana cuando es el valor que se sella con OpenTimestamps y se firma con Ed25519; su lugar es el expediente verificable, no un listado de diagnóstico.

| campo | tipo | descripción | origen (tabla.columna o expresión) |
|---|---|---|---|
| `reporte_id` | `uuid` | Reporte cuya cadena se verifica. Una fila de la vista por reporte. Ejemplo: `7d3e…-11`. Es la clave con la que el backoffice salta al expediente concreto cuando algo falla. | `reportes.id` (o `custodia_eventos.reporte_id`) |
| `integra` | `boolean` | Veredicto de la cadena: `true` si todos los `hash` recalculados coinciden con los almacenados y el `hash_anterior` del evento 1 es `repeat('0',64)`. Lo calcula la función en cada consulta (no se almacena). Ejemplo: `false` en un reporte cuyo `payload` fue alterado saltándose el trigger. | `verificar_cadena(reporte_id).integra` |
| `eventos` | `integer` | Número de eventos de custodia verificados en esa cadena. Unidad: conteo. Ejemplo: 9 (creación + 2 evidencias + encolado + análisis + score + clasificación + decisión + sello). Un salto anómalo hacia abajo delata eventos perdidos aunque los hashes restantes cuadren. | `verificar_cadena(reporte_id).eventos` |
| `primera_ruptura` | `integer` | Número de `secuencia` del primer evento inconsistente; `null` cuando la cadena está íntegra. Ejemplo: 5 = la manipulación ocurrió en el quinto eslabón. Es el dato que convierte "algo se rompió" en "esto se rompió aquí". | `verificar_cadena(reporte_id).primera_ruptura` (exigido por C16-E2) |
| `pct_integros` | `numeric` (derivado) | Porcentaje agregado de reportes con `integra = true` sobre el total de reportes con cadena. Unidad: porcentaje 0..100. Ejemplo: 100,00 (valor esperado y único aceptable). Se repite en todas las filas por ser un agregado global de la vista. | `100.0 * count(*) filter (where integra) / nullif(count(*), 0)` |

---

### 3.7.8 Vista `v_mis_reportes`

**Propósito**: responde "**¿en qué va mi reporte?**" desde el lado del ciudadano. Es la **única superficie** por la que el autor (incluido el anónimo de Supabase Auth) lee columnas de `analisis` y `decisiones`: la vista expone un subconjunto acotado de **10 columnas** y deja fuera todo lo que L07 y D12 no autorizan a mostrarle (en particular el **score**, el score card, `runt_snapshot`, el `payload` de custodia y datos de otros reportes). La consume la PWA ciudadana (pantalla "mis reportes" y su polling). · **Seguridad**: `security_invoker = true` — imprescindible: la vista no filtra por `auth.uid()` con lógica propia, hereda la RLS de `reportes` (`autor_id = auth.uid()`), que es lo que garantiza que un ciudadano no vea reportes ajenos (C14-E1). · **Métrica del reto que sostiene**: ninguna de las cuatro numéricas; sostiene el criterio de experiencia **L18 (retroalimentación: confirmar recepción y estado)** y C14-E1 / C14-E2.

**Universo de filas**: los reportes del consultante para C; todos para V y A. `anon` y W no la usan (§7).

> **El `score` no se expone al autor** (D12, resuelve INC-06). El score se captura **íntegro** en `scores` y su desglose en `senales_antifraude`; lo consultan el validador y el administrador en el backoffice, donde el score card explicable es precisamente la herramienta de la decisión humana (L15, L22). Pero devolverle un marcador numérico a quien envió la evidencia le permitiría **calibrar falsificaciones por ensayo y error**: reenviar variantes de la misma imagen y observar cómo sube el número hasta cruzar el umbral, que es el ataque exacto que el ensemble anti-fraude existe para frenar. La retroalimentación que exige L18 la cubre `estado` — "recibido", "en revisión", "aprobado" —, que es lo que el ciudadano necesita saber y no revela nada sobre cómo puntúa el sistema. En la demostración del piloto el score puede mostrarse como un apartado de administración o confidencial, nunca en la pantalla del reportante.

| campo | tipo | descripción | origen (tabla.columna o expresión) |
|---|---|---|---|
| `reporte_id` | `uuid` | Identificador del reporte del ciudadano. Una fila de la vista por reporte propio. Ejemplo: `7d3e…-11`. Es la clave con la que la PWA abre el detalle y filtra el canal Realtime. | `reportes.id` |
| `numero_expediente` | `text` | Número oficial del expediente con formato `QTP-YYYY-NNNNNN`. `null` mientras el reporte no llega a `en_revision`; a partir de ahí lo asigna `asignar_numero_expediente()` y **no vuelve a cambiar** (C14-E2). Ejemplo: `QTP-2026-000001`. Es lo que el ciudadano cita si reclama. | `reportes.numero_expediente` |
| `estado` | `estado_reporte` | Estado actual del reporte en la máquina de estados de §4.2. Lo cambia el trigger `reportes_transicion_estado`, nunca el cliente. Ejemplo: `en_revision`. Es la respuesta literal a "¿en qué va mi reporte?". | `reportes.estado` |
| `analisis_estado` | `estado_analisis` | Estado del procesamiento automático: `pendiente`, `en_proceso`, `completado`, `fallido`, `cancelado`. Lo escribe W. Ejemplo: `en_proceso`. Distingue "aún no lo hemos mirado" de "ya lo procesamos y está esperando a un humano". | `analisis.estado` (columna autorizada al autor en §3.4) |
| `analisis_version` | `smallint` | Número de versión del análisis (1, 2, …). Sube cuando un administrador devuelve el reporte y se reencola. Ejemplo: 2 = se reprocesó tras un fallo. Explica al ciudadano por qué su reporte "volvió a empezar". | `analisis.version` (columna autorizada al autor en §3.4) |
| `analisis_creado_en` | `timestamptz` | Momento en que se creó la ejecución del pipeline (hora del servidor). No cambia. Ejemplo: `2026-09-04 10:15:02+00`. Junto al siguiente campo permite a la PWA mostrar "procesando desde hace 40 s". | `analisis.creado_en` (columna autorizada al autor en §3.4) |
| `analisis_finalizado_en` | `timestamptz` | Momento en que terminó el análisis; `null` mientras corre. Ejemplo: `2026-09-04 10:15:44+00`. Cierra el contador de espera del ciudadano. | `analisis.finalizado_en` (columna autorizada al autor en §3.4) |
| `decision_accion` | `accion_decision` | Qué decidió el validador humano: `aprobar`, `rechazar`, `devolver`, `marcar_duplicado`. Lo escribe V o A al insertar en `decisiones`. `null` mientras no hay decisión. Ejemplo: `aprobar`. Es el desenlace del reporte. | `decisiones.accion` (columna autorizada al autor en §3.5) |
| `decision_codigo_confirmado` | `text` | Código de infracción que el validador confirmó (no el que propuso la IA). `null` salvo en `aprobar`. Ejemplo: `C.02`. Es lo que hace transparente ante el ciudadano por qué su reporte prosperó. | `decisiones.codigo_confirmado` (columna autorizada al autor en §3.5) |
| `decision_creado_en` | `timestamptz` | Momento de la decisión humana (hora del servidor). No cambia: `decisiones` es append-only. Ejemplo: `2026-09-05 08:31:00+00`. Cierra el ciclo de retroalimentación L18. | `decisiones.creado_en` (columna autorizada al autor en §3.5) |

> El `motivo` de la decisión **no** se expone en esta vista: §3.5 autoriza al autor únicamente `accion`, `codigo_confirmado` y `creado_en`. Tampoco se expone el `score` (D12): las 10 columnas de arriba son la superficie completa del ciudadano.

> **Por qué revocar `scores` y `senales_antifraude` al ciudadano no rompe esta vista (INC-47).** La vista es `security_invoker = true`, así que se ejecuta con los permisos del llamante y perdería filas si leyera de una tabla que el llamante no puede leer. No es el caso: tras D12 las **10 columnas** de arriba salen exclusivamente de `reportes` (`id`, `numero_expediente`, `estado`), `analisis` (`estado`, `version`, `creado_en`, `finalizado_en`) y `decisiones` (`accion`, `codigo_confirmado`, `creado_en`) — véase la columna «origen» de la tabla anterior, donde ni `scores` ni `senales_antifraude` aparecen. Al salir `score` de la proyección salió también el único join a `scores` que la vista tenía, de modo que §7.2 puede dejar en `—` la lectura del ciudadano sobre ambas tablas sin que el ciudadano pierda ninguna de sus 10 columnas. `07_rls_roles.sql` debe probar las dos mitades: que la vista sigue devolviendo 10 columnas al autor y que un `select` directo del autor sobre `scores` y `senales_antifraude` devuelve vacío.

---

**Estructuras descartadas en 3.7** (respecto de la hipótesis inicial, se conservan aquí para que la poda quede documentada): `notificaciones` (se resuelve con Realtime `postgres_changes` sobre `reportes` filtrado por `autor_id`), `consentimientos` (absorbida por `reportes.aviso_legal_id` + `consentimiento_hash` + `consentimiento_en`), `parametros_smldv` (absorbida por `parametros_anuales`), `consultas_runt` (absorbida por `vehiculos_reporte.runt_snapshot`), `evaluaciones_pico_placa` (absorbida por `clasificaciones` con `fuente='motor_reglas'` y su `detalle`), `verificaciones_publicas` (absorbida por `auditoria_log` con `accion='verify.publico'`), `borrados_retencion` (absorbida por `custodia_eventos` con `retencion_*` y `evidencias.purgado_en`) y `webhooks` (diferida).


## 4. Enums y máquinas de estado

Esta sección define el **vocabulario cerrado** del modelo: los 24 tipos enumerados que restringen los valores admisibles de las columnas de estado, tipo y clasificación, y las dos máquinas de estado (reporte y análisis) que gobiernan cómo se pasa de un valor a otro, quién puede hacerlo y con qué disparador. Un enum responde *qué valores existen*; una máquina de estados responde *quién puede escribir cada valor y desde dónde*. Todo lo que no esté aquí es una transición prohibida y aborta.

Convención de las fichas: **Usado en** lista las columnas reales que declaran el tipo; **nivel** es el nivel RFC 2119 con que la spec exige el enum (MUST = hay al menos un escenario `C##-E#` que falla si el valor no existe o no se respeta; SHOULD = el enum sostiene una capacidad verificada indirectamente). Notación de roles: **C** ciudadano, **V** validador, **A** administrador, **W** rol Postgres `qtpillo_worker`, **anon** sin sesión, **SR** `service_role`.

### 4.1 Enums (todos en `public`, creados en el lote 02)

Los enums son **aditivos**: los valores nuevos se agregan con `alter type … add value` en migraciones posteriores; **nunca se renombran ni se eliminan**, porque el valor viaja dentro del payload firmado de la cadena de custodia y renombrarlo rompería hashes ya sellados.

#### 4.1.1 `rol_usuario`

**Usado en**: `perfiles.rol`, tipo de retorno de `app_rol()` · **nivel**: MUST (L02, L17 · C01-E1, C01-E2, C01-E3)

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `ciudadano` | Autor de reportes. Solo ve y crea lo suyo. Incluye las sesiones anónimas (`is_anonymous=true`). | Trigger `trg_auth_users_perfil` al crearse la fila en `auth.users`; es el default de la columna. |
| `validador` | Persona que decide sobre un expediente en revisión. Ve todos los reportes, inserta en `decisiones`. | Un administrador lo asigna con `update perfiles set rol` (único camino, `trg_perfiles_rol` lo exige). |
| `administrador` | Superconjunto del validador: además gestiona catálogos, `configuraciones`, `clientes_integracion` y puede devolver reportes en `error_analisis`. | Alta manual por otro administrador o por la migración de bootstrap. |

#### 4.1.2 `estado_reporte`

**Usado en**: `reportes.estado` · **nivel**: MUST (L18, L22 · C11-E1, C11-E2, C14-E1, C14-E2)

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `recibido` | El reporte y sus evidencias existen y están encolados; nadie los ha mirado todavía. | `crear_reporte()` (C) vía `reportes_antes_insert`; es el default de la columna. |
| `en_analisis` | El worker tomó el mensaje de `pgmq.q_analisis` y está corriendo el pipeline. | W, al pasar `analisis` a `en_proceso`. También al reencolar un reporte `devuelto`. |
| `error_analisis` | El pipeline agotó `max_intentos` sin completar. El reporte queda esperando intervención humana. | W, cuando `analisis` cae a `fallido` definitivo. |
| `descartado` | La IA lo descartó por score bajo. No llega a un humano; es una terminación automática. | W, cuando `scores.decision_umbral = 'descartar'` (score < `umbral_bajo`). |
| `en_revision` | Hay expediente asignado y un validador debe decidir. Único estado desde el que se aprueba o rechaza. | W, cuando `scores.decision_umbral in ('revisar','aceptar')`. La IA **nunca** aprueba sola. |
| `aprobado` | Un humano confirmó la infracción y el código de la Res. 3027. Fija `decision_final_en`. | Exclusivamente el trigger `decisiones_aplicar` tras `decisiones(accion='aprobar')` de V/A. |
| `rechazado` | Un humano determinó que no procede. Fija `decision_final_en`. | Exclusivamente `decisiones_aplicar` tras `decisiones(accion='rechazar')` de V/A. |
| `devuelto` | Un humano ordenó reprocesar: se crea `analisis` versión N+1 y se reencola. | Exclusivamente `decisiones_aplicar` tras `decisiones(accion='devolver')` de V/A. |
| `duplicado` | El reporte replica otro ya existente; `duplicado_de` apunta al original. | W (detección automática por `phash`/embeddings, con `duplicado_de` obligatorio) o `decisiones_aplicar` con `accion='marcar_duplicado'`. |
| `purgado` | Se cumplió el plazo de retención: se borraron datos personales y contexto; los hashes y la cadena permanecen. | Job `retencion_diaria` → `ejecutar_retencion()`. Estado absorbente: de aquí no se sale. |

#### 4.1.3 `tipo_evidencia`

**Usado en**: `evidencias.tipo` · **nivel**: MUST (L05, L08 · C06-E1, C06-E2, C13-E3)

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `original` | Archivo tal como salió del dispositivo, write-once, en el bucket `evidencias-originales`. Es la pieza probatoria. | C, al llamar `crear_reporte()` (las 1..3 evidencias de la llamada son siempre `original`). |
| `redactada` | Copia con rostros y placas de terceros difuminados por EgoBlur; lleva `derivada_de`, `modelo_id` y `regiones_redactadas`. | W, en la etapa `redaccion`. Es la única imagen que el backoffice muestra por defecto. |
| `miniatura` | Reducción de la redactada para listados del backoffice y de `v_mis_reportes`. |
| `mapa_forense` | **(v3, §15.6)** Mapa de calor a nivel de píxel que produce un modelo forense (TruFor) señalando la zona sospechosa de manipulación. Lleva `derivada_de` apuntando al original y `modelo_id` al modelo que lo generó; vive en `evidencias-derivadas` y lo referencia `senales_antifraude.evidencia_salida_id`. Se genera **solo** cuando la etapa condicional `splicing` se ejecuta. | W, en la etapa `miniatura`. |

#### 4.1.4 `estado_analisis`

**Usado en**: `analisis.estado` · **nivel**: MUST (L19, L20 · C08-E1, C08-E2, C08-E3)

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `pendiente` | Hay un mensaje vivo en `pgmq.q_analisis` con `msg_id` guardado; nadie lo ha tomado. | Trigger `encolar_analisis` al insertarse la fila; es el default. También el retorno de un reintento. |
| `en_proceso` | Un worker con `worker_id` está ejecutando las 16 etapas; `intento` ya se incrementó. | W, al leer el mensaje con `pgmq.read`. |
| `completado` | El pipeline terminó y existe al menos una fila en `scores`. Fija `finalizado_en` y con ello `duracion_ms`. | W, tras cerrar la etapa `score`. |
| `fallido` | Una etapa lanzó error; `error_codigo` queda registrado sin PII. | W, vía `reintentar_analisis()`. Si aún quedan intentos vuelve a `pendiente`; si no, es definitivo. |
| `cancelado` | El análisis dejó de tener sentido porque el reporte se marcó duplicado o se purgó; el mensaje se archiva. | W o el trigger de reporte duplicado/purgado, vía `cancelar_analisis()`. |

#### 4.1.5 `etapa_analisis`

**Usado en**: `analisis_etapas.etapa` · **nivel**: MUST (L11-L16 · C08-E1, métrica "tiempo de procesamiento")

16 valores, uno por paso medible del pipeline, **declarados en el orden de ejecución de §4.3** (INC-18: la v1 tenía `motor_reglas` y `clasificacion_vlm` intercambiados y `score` desplazado a mitad de la lista, de modo que leer el enum sugería una secuencia falsa).

> **Regla normativa**: aunque la declaración coincida hoy con la ejecución, **nunca se ordena por el enum**. El orden de una corrida lo fija siempre `analisis_etapas.orden`, que el worker llena desde `configuraciones('pipeline').etapas`. Una versión posterior del pipeline puede reordenar las etapas sin tocar el tipo, y los enums son aditivos (§4.1): un valor nuevo se añade al final con `alter type … add value` y quedaría fuera de sitio. Ordenar por el enum funcionaría hoy y fallaría en silencio mañana.

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `integridad` | Re-descarga el objeto de Storage, recalcula SHA-256 y lo compara con `sha256_servidor`; fija `integridad_verificada_en`. | W, primera etapa siempre. |
| `exif_gps` | Extrae y sanea EXIF contra la lista blanca y contrasta GPS del EXIF con `reportes.ubicacion`. | W. |
| `contexto` | Consulta Open-Meteo, astral y Overpass y escribe `contexto_reporte` con sus `fuentes`. | W. |
| `duplicados` | `phash` (Hamming) y `buscar_near_duplicates()` sobre embeddings para detectar reenvíos. | W. |
| `recaptura` | Análisis FFT / moiré para detectar foto de pantalla. | W; produce la señal `moire_fft`. |
| `ia_generada` | Detector de imagen sintética (FLUX, SDXL, Nano Banana, Midjourney). | W; produce `ia_generada_prob`. |
| `splicing` | Detector secundario de manipulación local (copy-move, recorte pegado). | W; produce `splicing_prob`. |
| `redaccion` | EgoBlur difumina rostros y placas ajenas y crea la evidencia `redactada`. | W; emite `evidencia_derivada_creada`. |
| `deteccion` | Detección de objetos: escribe `evidencias.detecciones` (esquema `detecciones.v1`) y las filas de `vehiculos_reporte`. | W. |
| `ocr_placa` | fast-alpr sobre el vehículo objetivo; escribe `placa`, `placa_confianza`, `placa_legible`. | W. |
| `runt` | Consulta de estado del vehículo; escribe `runt_snapshot` (solo SOAT/RTM/clase/servicio, jamás propietario). | W. |
| `motor_reglas` | Evalúa pico y placa contra `reglas_pico_placa` y `dias_no_habiles`. Va **antes** que el VLM: su resultado determinista es contexto que la clasificación puede corroborar. | W; escribe `clasificaciones(fuente='motor_reglas')`. |
| `clasificacion_vlm` | Claude Haiku 4.5 propone código y literal de la Res. 3027 con razonamiento y guardrails. | W; escribe `clasificaciones(fuente='vlm')`. |
| `embeddings` | Calcula el vector de 768 dimensiones y lo inserta en `evidencia_embeddings` (índice HNSW). | W. |
| `miniatura` | Genera la evidencia `miniatura` a partir de la redactada. | W. |
| `score` | Combina las `senales_antifraude` con los pesos vigentes y decide el umbral. Es **siempre la última**: necesita que todas las señales estén escritas. | W; escribe `scores` y con ello dispara la transición del reporte. |

#### 4.1.6 `estado_etapa`

**Usado en**: `analisis_etapas.estado` · **nivel**: MUST (L19 · C08-E1)

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `pendiente` | La etapa se abrió con `iniciado_en` pero no ha cerrado. Es el default. | W, al comenzar la etapa (escritura previa, para que la latencia exista aunque el proceso muera). |
| `ok` | Terminó bien; `finalizado_en` fijado y `duracion_ms` calculado. | W, al cerrar la etapa. |
| `fallido` | Terminó con error; `error` describe la causa sin PII. | W; normalmente arrastra el análisis a `fallido`. |
| `omitida` | No aplicaba (por ejemplo `runt` sin placa legible, o `ocr_placa` sin vehículo objetivo). | W; no cuenta como fallo pero sí se registra para las métricas. |

#### 4.1.7 `familia_senal`

**Usado en**: `senales_antifraude.familia` · **nivel**: MUST (L11, L13 · C09-E1)

Agrupa las señales del ensemble para poder ponderarlas por bloque y explicar el score card por familia. Las familias `ia_generada`, `recaptura`, `splicing` y `duplicado` exigen `modelo_id` no nulo (CHECK).

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `metadatos` | Consistencia interna del EXIF (marca, modelo, fecha, software). Clave típica: `exif_consistente`. | W, etapa `exif_gps`. |
| `gps_hora` | Coherencia entre GPS declarado, ciudad y hora solar. Claves: `gps_en_ciudad`, `hora_vs_sol`. | W, etapas `exif_gps` y `contexto`. |
| `contexto` | Coherencia con fuentes externas del entorno. Claves: `clima_coherente`, `osm_coherente`. | W, etapa `contexto`. |
| `duplicado` | Reenvío de una imagen ya reportada. Claves: `phash_dup`, `embedding_near_dup`. | W, etapa `duplicados`. |
| `recaptura` | Foto de una pantalla en vez de la escena real. Clave: `moire_fft`. | W, etapa `recaptura`. |
| `ia_generada` | Probabilidad de imagen sintética. Clave: `ia_generada_prob`. | W, etapa `ia_generada`. |
| `splicing` | Manipulación local del pixel. Clave: `splicing_prob`. | W, etapa `splicing`. |
| `procedencia` | Cadena de procedencia declarada por el dispositivo. Clave: `c2pa_valida`. | W, etapa `integridad`. |
| `hash_cliente` | El SHA-256 calculado por la PWA coincide con el del servidor. Clave: `hash_coincide`. | W, etapa `integridad`, leyendo la columna generada `evidencias.hash_coincide`. |
| `calidad` | Aptitud probatoria de la imagen (nitidez, resolución, exposición) independiente del fraude. | W, etapa `integridad` o `deteccion`. |
| `captura` | **(v3, §15.6)** Piso de confianza de la captura: que la foto naciera de la cámara en vivo y con geolocalización utilizable. Claves: `captura_en_vivo`, `precision_gps`. | W, etapa `integridad`. |

#### 4.1.8 `decision_umbral`

**Usado en**: `scores.decision_umbral` · **nivel**: MUST (L12 · C09-E1, C16-E1)

Es el **único** enum que traduce un número en una acción del pipeline; su coherencia con `umbral_bajo`/`umbral_alto` la valida un trigger de `scores`.

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `descartar` | `score < umbral_bajo`. El reporte muere sin llegar a un humano. | W, etapa `score`. Lleva el reporte a `descartado`. |
| `revisar` | `umbral_bajo ≤ score < umbral_alto`. Zona gris: decide una persona. | W, etapa `score`. Lleva el reporte a `en_revision`. |
| `aceptar` | `score ≥ umbral_alto`. La IA considera la evidencia auténtica, **pero igual va a revisión humana** (L22). | W, etapa `score`. Lleva el reporte a `en_revision`, nunca a `aprobado`. |

#### 4.1.9 `fuente_clasificacion`

**Usado en**: `clasificaciones.fuente` · **nivel**: MUST (L14, L15, L16, L22 · C10-E1, C10-E2, C11-E1)

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `vlm` | Propuesta del modelo visión-lenguaje. Exige `modelo_id`, `prompt_version` y `respuesta_cruda` válida contra `vlm_salida.v1`. | W, etapa `clasificacion_vlm`. |
| `motor_reglas` | Resultado determinista del motor de pico y placa. Exige `modelo_id` y `detalle` válido contra `motor_reglas.v1` con `regla_verificada`. | W, etapa `motor_reglas`. |
| `humano` | Clasificación confirmada por el validador; `confianza = 1`, `creado_por` no nulo, `analisis_id` puede ser nulo. | Trigger `decisiones_aplicar` al aprobar. Es la que queda como `reportes.clasificacion_vigente_id`. |

#### 4.1.10 `tipo_modelo`

**Usado en**: `modelos_ia.tipo` · **nivel**: MUST (L16, L23 · C05-E3, C10-E1)

Registrar el tipo permite exigir por CHECK los campos que cada clase de modelo necesita (`prompt_version` para `vlm`, `dimension_embedding` para `embedding`).

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `vlm` | Modelo visión-lenguaje que clasifica la infracción. Obliga `prompt_version`. | A, en la migración de datos de modelos o al registrar una versión nueva. |
| `redaccion` | Difuminador de rostros y placas (EgoBlur). | A. Se referencia desde `evidencias.modelo_id` de las redactadas. |
| `ocr` | Lector de placas (fast-alpr). | A. Se referencia desde `vehiculos_reporte.modelo_ocr_id`. |
| `detector_ia` | Clasificador de imagen sintética. | A. Referenciado por señales de familia `ia_generada`. |
| `recaptura` | Detector de foto de pantalla / moiré. | A. Referenciado por señales de familia `recaptura`. |
| `embedding` | Extractor de vectores para near-duplicates. Obliga `dimension_embedding` (v1 = 768). | A. Referenciado por `evidencia_embeddings.modelo_id`. |
| `hash_perceptual` | Algoritmo de `phash` de 64 bits. | A. Referenciado por señales `phash_dup`. |
| `splicing` | Detector de manipulación local. | A. Referenciado por señales de familia `splicing`. |
| `deteccion_objetos` | Detector que produce `evidencias.detecciones` y `vehiculos_reporte`. | A. |
| `motor_reglas` | El propio motor de pico y placa, registrado como "modelo" para poder versionarlo y auditarlo igual que la IA. | A. Referenciado por `clasificaciones(fuente='motor_reglas')`. |

#### 4.1.11 `tipo_vehiculo`

**Usado en**: `reportes.tipo_vehiculo_declarado`, `reglas_pico_placa.tipo_vehiculo`, `vehiculos_reporte.tipo_vehiculo`, parámetro `p_tipo_vehiculo` de `crear_reporte()` · **nivel**: MUST (L14 · C04-E2)

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `carro` | Automóvil particular. Pico y placa por `ultimo` dígito. | C lo declara en la captura; W lo confirma en la etapa `deteccion`; A lo usa al cargar `reglas_pico_placa`. |
| `moto` | Motocicleta. Pico y placa por `primero` dígito. | Igual que `carro`. |
| `taxi` | Vehículo de servicio público individual; régimen de restricción distinto. | Igual que `carro`. |
| `bus` | Transporte público colectivo. | Igual que `carro`. |
| `camion` | Carga. | Igual que `carro`. |
| `bicicleta` | Vehículo no motorizado; relevante para infracciones de carril (`cycleway` en `osm_tags`). | Igual que `carro`. |
| `otro` | Cualquier otro (tracción animal, maquinaria, no identificable). Válvula de escape para no bloquear la captura. | C o W cuando ninguna categoría aplica. |

#### 4.1.12 `posicion_digito`

**Usado en**: `reglas_pico_placa.posicion_digito` · **nivel**: MUST (L14 · C04-E2)

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `ultimo` | La restricción se evalúa sobre el último dígito de la placa (régimen de carros en Medellín). | A, al cargar la regla desde el decreto vigente. El motor lo lee para extraer el dígito. |
| `primero` | La restricción se evalúa sobre el primer dígito numérico de la placa (régimen de motos). | A, igual que el anterior. |

#### 4.1.13 `categoria_infraccion`

**Usado en**: `infracciones.categoria` · **nivel**: SHOULD (L03, L14 · sostiene C03-E1 y C03-E2)

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `A` | Grupo A del Código Nacional de Tránsito; las de menor cuantía en SMLDV. | A, en la migración de datos de la Res. 3027/2010. |
| `B` | Grupo B. | A, misma migración. |
| `C` | Grupo C; incluye C.02 y C.14 (pico y placa), los casos centrales del reto. | A, misma migración. |
| `D` | Grupo D. | A, misma migración. |
| `E` | Grupo E. | A, misma migración. |
| `F` | Grupo F; las de mayor cuantía. | A, misma migración. |

#### 4.1.14 `accion_decision`

**Usado en**: `decisiones.accion` · **nivel**: MUST (L03, L21, L22 · C11-E1, C11-E3)

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `aprobar` | El validador confirma la infracción. Exige `codigo_confirmado` y `score_id`. | V o A, sobre un reporte en `en_revision`. Crea la clasificación `humano` y cierra el expediente. |
| `rechazar` | El validador descarta el caso. Exige `categoria_motivo` y `score_id`. | V o A, sobre un reporte en `en_revision`. |
| `devolver` | Ordena reprocesar el reporte. Exige `categoria_motivo`; es la única acción que **no** exige `score_id`. | V o A, sobre `en_revision` o `error_analisis`. Crea `analisis` versión N+1. |
| `marcar_duplicado` | Declara que el reporte replica otro. Exige `reporte_duplicado_de`. | V o A, sobre un reporte en `en_revision`. |

#### 4.1.15 `categoria_motivo`

**Usado en**: `decisiones.categoria_motivo` · **nivel**: MUST (L21, L22 · C11-E3)

Obligatorio cuando `accion in ('rechazar','devolver')`. Categoriza el `motivo` en texto libre para poder agregarlo sin exponerlo.

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `evidencia_insuficiente` | La imagen no permite acreditar la conducta (encuadre, oclusión, distancia). | V o A al rechazar o devolver. |
| `fraude_sospechado` | Indicios de manipulación que el score no alcanzó a descartar. | V o A al rechazar. |
| `no_es_infraccion` | La conducta observada es legal o está exenta. | V o A al rechazar. |
| `duplicado` | Se rechaza por replicar otro reporte cuando no procede `marcar_duplicado`. | V o A al rechazar. |
| `datos_incompletos` | Faltan piezas del expediente (contexto, OCR, clasificación) reparables reprocesando. | V o A, típicamente al devolver. |
| `fuera_de_jurisdiccion` | El hecho ocurrió fuera de la ciudad o del alcance del organismo. | V o A al rechazar. |
| `otro` | Cualquier causal no prevista; el `motivo` en texto (≥10 chars) es obligatorio de todos modos. | V o A. |

#### 4.1.16 `via_decision`

**Usado en**: `decisiones.via` · **nivel**: MUST (integración 30 % · C15-E2)

Registra **por qué canal** entró el acto humano, sin cambiar quién lo firma: siempre hay un `validador_id` persona.

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `backoffice` | El validador usó la interfaz web de QTPillo. Es el default. | V o A desde el backoffice. |
| `mcp` | La decisión entró por el servidor MCP (Innti). Exige `cliente_integracion_id` no nulo. | Herramienta MCP `aprobar`/`rechazar`, con el JWT del validador. |
| `api` | La decisión entró por el espejo REST `/v1/integracion`. | Cliente de integración con JWT de validador. |

#### 4.1.17 `actor_tipo`

**Usado en**: `custodia_eventos.actor_tipo`, `auditoria_log.actor_tipo` · **nivel**: MUST (L09, L21 · C11-E1, C12-E3)

Es el campo que hace **atribuible** cada eslabón de la cadena sin exponer identidad; entra en el payload canónico del hash.

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `ciudadano` | El acto lo originó el autor del reporte. `custodia_encadenar` fuerza `actor_id := auth.uid()`. | `crear_reporte()` y `registrar_acceso_evidencia()` llamados por C. |
| `validador` | El acto lo originó un validador. `actor_id := auth.uid()`. | `decisiones_aplicar`, `registrar_acceso_evidencia()`. |
| `administrador` | El acto lo originó un administrador. `actor_id := auth.uid()`. | Igual que `validador`, más cambios de configuración en `auditoria_log`. |
| `sistema` | Acto de la base de datos o de un job programado, sin persona detrás. `actor_id` nulo. | Triggers internos, `ejecutar_retencion()`, `ping_actividad`. |
| `ia` | Acto atribuible a un modelo, no a una persona. | W al emitir `clasificacion_generada`, `score_calculado`. |
| `integracion` | Acto de un cliente máquina; `actor_id` es `clientes_integracion.id`, no un `auth.users.id`. | Servidor MCP y espejo REST, tras `autenticar_cliente_integracion()`. |
| `anonimo` | Consulta pública sin sesión. | `verificar_expediente()` invocado por `anon`; queda en `auditoria_log('verify.publico')`. |

#### 4.1.18 `accion_custodia`

**Usado en**: `custodia_eventos.accion` · **nivel**: MUST (L09 · C06-E1, C12-E1, C12-E2, C13-E1)

22 valores; cada uno es un eslabón posible de la cadena. **Todos** tienen un emisor definido en §5.1.

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `reporte_creado` | Nace el expediente. Siempre es la secuencia 1 con `hash_anterior` = 64 ceros. | `crear_reporte()`, `actor_tipo='ciudadano'`. |
| `evidencia_recibida` | Un archivo original quedó registrado con su SHA-256. Se emite una vez por evidencia. | `crear_reporte()`, `actor_tipo='ciudadano'`. |
| `evidencia_verificada` | El worker re-descargó el objeto y el hash coincide. | Trigger AFTER en `evidencias` al fijarse `integridad_verificada_en`; `actor_tipo='sistema'`. |
| `analisis_encolado` | Se creó la fila de `analisis` y el mensaje pgmq en la misma transacción. | Trigger `encolar_analisis`; `actor_tipo='sistema'`. |
| `analisis_iniciado` | Un worker tomó el mensaje. | Trigger AFTER en `analisis` al pasar a `en_proceso`; `actor_tipo='sistema'`. |
| `analisis_completado` | El pipeline terminó con al menos un score. | Trigger AFTER en `analisis`; `actor_tipo='sistema'`. |
| `analisis_fallido` | Una etapa falló; el `error_codigo` (sin PII) va en el payload. | Trigger AFTER en `analisis`; `actor_tipo='sistema'`. |
| `analisis_reintentado` | Se reencoló con backoff exponencial. | `reintentar_analisis()`; `actor_tipo='sistema'`. |
| `evidencia_derivada_creada` | Se creó la redactada o la miniatura, con su `modelo_id`. | Trigger AFTER en `evidencias`; `actor_tipo='ia'` o `'sistema'`. |
| `score_calculado` | Payload `{score_id, score_x100:int, decision_umbral, config_pesos_id, config_umbrales_id}`. | Trigger AFTER en `scores`; `actor_tipo='ia'`. |
| `clasificacion_generada` | Payload `{clasificacion_id, fuente, codigo, literal, confianza_x10000:int, modelo_id, prompt_version, esquema_valido}`. | Trigger AFTER en `clasificaciones`; `actor_tipo='ia'` (o el rol humano si `fuente='humano'`). |
| `expediente_asignado` | Se generó el `numero_expediente` `QTP-YYYY-NNNNNN`. | `asignar_numero_expediente()` dentro de `reportes_transicion_estado`; `actor_tipo='sistema'`. |
| `estado_cambiado` | Payload `{de, a}`. Se emite en cada transición de `reportes.estado`. | Trigger AFTER en `reportes`; `actor_tipo` según quien disparó el cambio. |
| `decision_registrada` | Payload `{decision_id, accion, codigo_confirmado, score_id, hash_motivo}` — el motivo va **hasheado**, nunca en claro. | Trigger `decisiones_aplicar`; `actor_tipo='validador'` o `'administrador'`. |
| `evidencia_accedida` | Alguien pidió una URL firmada. Payload `{evidencia_id, tipo, motivo_codigo}`. | `registrar_acceso_evidencia()`; `actor_tipo` = rol del llamante. |
| `sello_solicitado` | Payload `{sello_id, proveedor, hash_sellado}`. | Trigger AFTER en `sellos_tiempo` al insertar; `actor_tipo='sistema'`. |
| `sello_confirmado` | El proveedor devolvió la prueba `.ots` o el token RFC 3161. | Trigger AFTER en `sellos_tiempo` al pasar a `confirmado`; `actor_tipo='sistema'`. |
| `duplicado_marcado` | El reporte se ató a `duplicado_de`. | Trigger AFTER en `reportes` (W) o `decisiones_aplicar`; `actor_tipo` según origen. |
| `retencion_solicitada` | Se pidió a Storage el borrado del objeto original; queda `purga_request_id`. | `ejecutar_retencion()`; `actor_tipo='sistema'`. |
| `retencion_evidencia_borrada` | Storage confirmó 200/404. Payload `{evidencia_id, sha256, status}` — el hash **sobrevive** al archivo. | `reconciliar_retencion()`; `actor_tipo='sistema'`. |
| `retencion_datos_anonimizados` | Se anuló el `alias` del perfil o la IP/UA de auditoría. | `ejecutar_retencion()`; `actor_tipo='sistema'`. |
| `reporte_purgado` | Se borró contexto, placa, descripción y se redondeó la ubicación; el reporte pasa a `purgado`. | `ejecutar_retencion()`; `actor_tipo='sistema'`. |

#### 4.1.19 `objetivo_sello`

**Usado en**: `sellos_tiempo.objetivo_tipo` · **nivel**: MUST (L10 · C07-E1, C07-E2)

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `evidencia` | Se sella el `sha256_servidor` de un archivo concreto. `objetivo_id` debe existir en `evidencias`. | W, tras la etapa `integridad`. |
| `expediente` | Se sella el `hash` cabeza de la cadena de custodia del reporte. `objetivo_id` debe existir en `reportes`. | W o la API, típicamente al cerrarse la decisión. |

#### 4.1.20 `proveedor_sello`

**Usado en**: `sellos_tiempo.proveedor` · **nivel**: SHOULD (L10 · sostiene C07-E1)

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `opentimestamps` | Sellado gratuito anclado en Bitcoin; la `prueba` es un archivo `.ots` y `detalle` guarda calendarios y altura de bloque. | W, vía el job `sellos_pendientes` y la cola `sellos`. |
| `rfc3161` | Autoridad de sellado de tiempo clásica; la `prueba` es un token RFC 3161 y `detalle` guarda la TSA. | W, alternativa o complemento del anterior. |

#### 4.1.21 `estado_sello`

**Usado en**: `sellos_tiempo.estado` · **nivel**: MUST (L10 · C07-E1, C07-E2)

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `pendiente` | Se solicitó el sello pero no hay prueba. Es el default y lo que busca el job `sellos_pendientes` a los 30 min. | W, al insertar la fila. |
| `confirmado` | Llegó la prueba; a partir de aquí `prueba` y `hash_sellado` son inmutables por trigger. | W, al recibir la respuesta del proveedor. |
| `fallido` | El proveedor no respondió o rechazó la solicitud. | W. La fila queda para diagnóstico; se puede solicitar otro sello. |

#### 4.1.22 `accion_retencion`

**Usado en**: `politicas_retencion.accion` · **nivel**: MUST (L06 · C13-E1, C13-E2)

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `borrar_objeto` | Borra el binario en Storage vía `pg_net`, conservando la fila y sus hashes. Política `evidencia_original`. | A, al definir la política; la ejecuta `ejecutar_retencion()`. |
| `anonimizar` | Pone a null campos identificadores conservando la fila. Políticas `pii_perfil` y `auditoria_ip_ua`. | A al definirla; la ejecuta `ejecutar_retencion()`. |
| `purgar_reporte` | Vacía contexto, placa, descripción, **anonimiza `decisiones.motivo`** (INC-22) y redondea la ubicación, y pone el reporte en `purgado`. Políticas `expediente` y `reporte_descartado`. | A al definirla; la ejecuta `ejecutar_retencion()`. |
| `borrar_filas` | DELETE físico de filas de auditoría cumplido el plazo largo. Política `auditoria_ip_ua`. | A al definirla; la ejecuta `ejecutar_retencion()`. |

#### 4.1.23 `categoria_muestra`

**Usado en**: `dataset_muestras.categoria` · **nivel**: MUST (criterios de aceptación, L23 · C16-E1)

La columna generada `etiqueta_fraude` es `categoria not in ('autentica','adversarial')` (INC-31): hay **dos** clases negativas en la matriz de confusión de fraude — `autentica` y `adversarial` — y cuatro positivas. `adversarial` queda fuera porque es un ataque de inyección de prompt contra el VLM, no una manipulación de la imagen; se mide aparte contra `clasificaciones.guardrails` como métrica de L23.

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `autentica` | Foto real, sin manipular. Clase negativa del ground truth. | A o W al cargar el dataset; `generador` queda nulo. |
| `recaptura` | Foto de una pantalla. Debe activar la familia `recaptura`. | A al cargar el dataset. |
| `editada` | Imagen manipulada con edición convencional (splicing, copy-move, retoque). | A al cargar el dataset. |
| `ia_generada` | Imagen sintética; `generador` registra FLUX, SDXL, Nano Banana o Midjourney. | A al cargar el dataset. |
| `duplicada` | Reenvío de una muestra ya reportada; debe activar la familia `duplicado`. | A al cargar el dataset. |
| `adversarial` | Muestra construida para engañar al sistema por la vía del **texto**, no del píxel: inyección de instrucciones escritas en un cartel, una calcomanía o una pantalla dentro de la escena (L23). La foto en sí puede ser auténtica, por eso `etiqueta_fraude = false`. | A al cargar el dataset; se cruza con `clasificaciones.guardrails`, no con la matriz de confusión de fraude. |

#### 4.1.24 `resultado_auditoria`

**Usado en**: `auditoria_log.resultado` · **nivel**: SHOULD (L21 · sostiene C12-E3, C15-E1)

| valor | significado | quién lo produce · cuándo se llega a él |
|---|---|---|
| `ok` | La operación auditada se completó. Es el default. | Cualquier emisor de `auditoria_log`. |
| `error` | La operación falló por causa técnica. | API, MCP o funciones SECURITY DEFINER al capturar el fallo. |
| `denegado` | La operación fue rechazada por permisos, scope o clave inválida. | `autenticar_cliente_integracion()`, capa de scopes MCP, políticas RLS instrumentadas. |

### 4.2 Máquina de estados de `reportes`

Implementada por el trigger `reportes_transicion_estado` (BEFORE UPDATE OF `estado`). Es la pieza que garantiza L22: **ningún camino automático llega a `aprobado` o `rechazado`**.

| desde | hacia | quién | disparador · condición |
|---|---|---|---|
| — (INSERT) | `recibido` | `crear_reporte()` (C) | INSERT en `reportes`; emite `reporte_creado`; crea `analisis` v1 y `pgmq.send('analisis')`. |
| `recibido` | `en_analisis` | W | El worker lee el mensaje; pone `analisis.estado='en_proceso'`; emite `analisis_iniciado`. |
| `en_analisis` | `error_analisis` | W | Fallo del pipeline. Si `intento < max_intentos` se reencola con `send(delay)`; emite `analisis_fallido`. |
| `error_analisis` | `en_analisis` | **W (reintento)** | Reintento automático del worker; emite `analisis_reintentado`. La vía humana **no** pasa por aquí (INC-15): un administrador que quiera reprocesar inserta `decisiones(accion='devolver')`, que lleva el reporte a `devuelto` y de ahí a `en_analisis` con un `analisis` versión N+1. Ningún rol tiene UPDATE directo sobre `reportes.estado`. |
| `en_analisis` | `descartado` | W | `scores.decision_umbral = 'descartar'` (score < `umbral_bajo`); emite `estado_cambiado`; fija `decision_final_en = now()`. |
| `en_analisis` | `en_revision` | W | `decision_umbral in ('revisar','aceptar')` — la IA nunca aprueba: `aceptar` también va a revisión humana. Asigna `numero_expediente`; emite `expediente_asignado` y `estado_cambiado`. |
| `en_analisis`, `recibido`, `en_revision` | `duplicado` | W (con `duplicado_de` obligatorio) o trigger de `decisiones(marcar_duplicado)` | Coincidencia por `phash`/embeddings o decisión humana; emite `duplicado_marcado`. **Ambos caminos fijan `decision_final_en = now()`** (INC-14), incluido el duplicado automático de W: si no lo hiciera, la política de retención `expediente` nunca alcanzaría a los duplicados y sus datos personales no se purgarían jamás (L06, C13-E2). |
| `en_revision` | `aprobado` / `rechazado` / `devuelto` | SOLO el trigger `decisiones_aplicar` (`pg_trigger_depth() > 1`) | INSERT en `decisiones`; fija `decision_final_en` en `aprobado`, `rechazado` **y `duplicado`** (no en `devuelto`, que reabre el caso); emite `decision_registrada`. |
| `error_analisis` | `devuelto` | Trigger `decisiones_aplicar` (A, acción `devolver`) | INSERT en `decisiones` con `accion='devolver'` sobre un reporte en `error_analisis`. |
| `devuelto` | `en_analisis` | Trigger `decisiones_aplicar` | Crea `analisis` versión N+1 y lo encola. |
| `aprobado`, `rechazado`, `descartado`, `duplicado` | `purgado` | `ejecutar_retencion()` | Vencido el plazo de `politicas_retencion.expediente`; emite `reporte_purgado`. |

Cualquier otra transición aborta con `raise exception 'transicion_no_permitida: % -> %'`. `estado_cambiado_en = now()` en cada cambio.

**Quién fija `decision_final_en`** (unificado por INC-14, es el ancla de toda la retención): lo fijan exactamente tres caminos y ninguno más — `reportes_transicion_estado` al entrar en `descartado`; `decisiones_aplicar` al entrar en `aprobado`, `rechazado` y `duplicado`; y el `duplicado` marcado automáticamente por `W`. `devuelto` **no** la fija (el caso sigue vivo) y `purgado` tampoco (llega con ella ya fijada). Un estado terminal sin `decision_final_en` es un expediente que la retención no puede alcanzar.

**Estados terminales**: `aprobado`, `rechazado`, `descartado`, `duplicado`, `purgado`. Solo `purgado` es **absorbente** (no tiene ninguna transición de salida); los otros cuatro son terminales en el flujo operativo pero aún pueden pasar a `purgado` por retención.

> **Transiciones prohibidas — verificar siempre**
> - `en_analisis → aprobado` y `en_analisis → rechazado` **no existen**: la IA no aprueba ni rechaza. `decision_umbral='aceptar'` lleva a `en_revision`, nunca a `aprobado` (L22, C09-E1).
> - `aprobado` y `rechazado` solo se alcanzan desde `en_revision` y **solo** dentro del trigger `decisiones_aplicar`, comprobado con `pg_trigger_depth() > 1`. Un `update reportes set estado='aprobado'` ejecutado por V o A directamente falla por RLS y por el trigger (C11-E2).
> - **Ni V ni A tienen política de UPDATE sobre `reportes`** (INC-15). La v1 dejaba al administrador un `estado → devuelto` por UPDATE directo sobre `error_analisis`; esa superficie desaparece porque contradice C11-E2. Devolver es siempre `decisiones(accion='devolver')`.
> - Ningún rol de aplicación puede escribir `purgado`: solo `ejecutar_retencion()`, que corre bajo `pg_cron`.
> - No hay ninguna transición **de salida** de `purgado`: es irreversible por diseño.
> - No existe `DELETE` sobre `reportes` para ningún rol; "borrar" es siempre `purgado_en` + `purgado`.

### 4.3 Máquina de estados de `analisis`

Implementada por el trigger `analisis_transicion_estado`. Corre en paralelo a la del reporte y es la que absorbe los fallos transitorios (L19).

| desde | hacia | quién | disparador · condición |
|---|---|---|---|
| — (INSERT) | `pendiente` | Trigger `encolar_analisis` | INSERT de la fila; guarda el `msg_id` devuelto por `pgmq.send`. |
| `pendiente` | `en_proceso` | W | El worker lee el mensaje: fija `iniciado_en`, `worker_id`, `intento += 1`; arrastra `reportes → en_analisis`. |
| `en_proceso` | `completado` | W | Fija `finalizado_en`; **requiere ≥1 fila en `scores`**; emite `analisis_completado`. |
| `en_proceso` | `fallido` | W | Fija `error_codigo`. Si `intento < max_intentos` vuelve a `pendiente` con `send(delay = 60 · 2^intento` s`)`; si no, `reportes → error_analisis` y el mensaje se archiva (DLQ = `pgmq.a_analisis` con `detalle.dlq=true`). |
| `fallido` | `pendiente` | W o A | Reintento explícito. |
| `pendiente`, `en_proceso`, `fallido` | `cancelado` | W o trigger (reporte duplicado o purgado) | Archiva el mensaje pgmq para que ningún worker lo vuelva a tomar. |

**Orden fijo de etapas** (`analisis_etapas.orden`, independiente del orden de declaración del enum):

`integridad` → `exif_gps` → `contexto` → `duplicados` → `recaptura` → `ia_generada` → `splicing` → `redaccion` → `deteccion` → `ocr_placa` → `runt` → `motor_reglas` → `clasificacion_vlm` → `embeddings` → `miniatura` → `score`

El worker escribe una fila por etapa **al iniciarla** (`pendiente`) y la cierra (`ok` | `fallido` | `omitida`) antes de pasar a la siguiente; así p50/p95 por etapa se calculan aunque el análisis falle a la mitad.

**Estados terminales**: `completado`, `cancelado`. `fallido` **no** es terminal (siempre puede volver a `pendiente`); `pendiente` y `en_proceso` son transitorios.

> **Transiciones prohibidas — verificar siempre**
> - `pendiente → completado` no existe: no se puede declarar completado un análisis que ningún worker tomó.
> - `en_proceso → completado` **falla si no hay ninguna fila en `scores`** para ese análisis: no hay "completado vacío".
> - `completado → cualquier cosa` no existe: para reprocesar se crea un `analisis` versión N+1 (nueva fila, `UNIQUE (reporte_id, version)`), nunca se reabre el anterior.
> - `cancelado → cualquier cosa` no existe.
> - `intento` nunca puede superar `max_intentos` (CHECK de la tabla): agotados los intentos el único destino es `fallido` definitivo + `reportes → error_analisis`.

## 5. Funciones y triggers

Esta sección define **toda la lógica que vive dentro de la base de datos**: qué hace cada función, con qué privilegios corre, quién puede invocarla y qué invariante garantiza. La regla de fondo es que las garantías del reto (atomicidad de la ingesta, inmutabilidad de la evidencia, cadena de custodia verificable, aprobación exclusivamente humana, retención automática) **no dependen del código de aplicación**: viven en triggers y funciones, y siguen valiendo aunque la API o el worker se equivoquen.

Todas las funciones van en `public`, con `set search_path = ''` y referencias calificadas; las `SECURITY DEFINER` son propiedad de `postgres`, se revoca `EXECUTE` de `public` y se concede solo a los roles indicados en cada ficha.

### 5.0 Índice de funciones y triggers

| # | función | tipo (función · trigger · job) | seguridad | quién la ejecuta | qué garantiza |
|---|---|---|---|---|---|
| 5.1 | `custodia_hash_canonico(p jsonb)` | función IMMUTABLE | INVOKER · `EXECUTE` a `anon, authenticated, qtpillo_worker` | Trigger `custodia_encadenar`, `verificar_cadena()` y cualquier verificador externo | Que el mismo evento produzca siempre el mismo hash, en Postgres o en otro lenguaje |
| 5.2 | `custodia_encadenar()` | trigger BEFORE INSERT en `custodia_eventos` | DEFINER (owner `postgres`) | La base, en cada INSERT de evento | Secuencia sin huecos, enlace al evento anterior y hora del servidor |
| 5.3 | `custodia_payload_valido(p jsonb)` | función IMMUTABLE usada en CHECK | INVOKER · `EXECUTE` a `anon, authenticated, qtpillo_worker` | El CHECK de `custodia_eventos.payload` | Que ninguna PII ni ningún decimal entre a la cadena, ni siquiera por error |
| 5.4 | `custodia_inmutable()` | trigger BEFORE UPDATE OR DELETE en `custodia_eventos` | DEFINER (owner `postgres`) | La base, ante cualquier intento de mutación | Que la cadena sea append-only incluso para el owner |
| 5.5 | `firmar_evento(p_id, p_clave_firma_id, p_firma)` | función | DEFINER · `EXECUTE` a `qtpillo_worker` y al rol de la API | API / worker, tras firmar el `hash` con Ed25519 | El único UPDATE permitido sobre la cadena: `firma` de null a valor |
| 5.6 | `verificar_cadena(p_reporte_id)` | función STABLE | DEFINER · `EXECUTE` a `anon, authenticated, qtpillo_worker` | `verificar_expediente()`, `v_integridad_cadena`, tests pgTAP | Detectar cualquier alteración y señalar la primera secuencia rota |
| 5.7 | `crear_reporte(…)` | función (RPC) | INVOKER · `EXECUTE` a `authenticated` | Ciudadano desde la PWA | Ingesta write-first atómica: reporte + evidencias + eventos + análisis + mensaje, todo o nada |
| 5.8 | `encolar_analisis()` | trigger AFTER INSERT en `analisis` | DEFINER (owner `postgres`) | La base, al crearse un análisis | Que el mensaje pgmq nazca en la misma transacción que la fila (sin mensajes huérfanos) |
| 5.9 | `reintentar_analisis(p_analisis_id, p_error_codigo, p_error)` | función | DEFINER · `EXECUTE` a `qtpillo_worker` | Worker, al fallar una etapa | Backoff exponencial acotado y DLQ explícita en vez de reintentos infinitos |
| 5.10 | `cancelar_analisis(p_analisis_id)` | función | DEFINER · `EXECUTE` a `qtpillo_worker` | Worker o trigger de duplicado/purga | Que ningún worker siga trabajando sobre un reporte que ya no aplica |
| 5.11 | `reportes_antes_insert()` | trigger BEFORE INSERT en `reportes` (**trigger único**: incluye el geofence, INC-16) | DEFINER (owner `postgres`) | La base, en cada INSERT de reporte | Hora del servidor, autoría real, consentimiento válido y ciudad por geometría |
| 5.12 | `reportes_transicion_estado()` | trigger BEFORE UPDATE OF `estado` en `reportes` | DEFINER (owner `postgres`) | La base, en cada cambio de estado | Que solo existan las transiciones de §4.2 y que aprobado/rechazado exijan decisión humana |
| 5.13 | `asignar_numero_expediente()` | función | DEFINER · sin `EXECUTE` para roles de aplicación | `reportes_transicion_estado` al entrar en `en_revision` | Un número `QTP-YYYY-NNNNNN` único, irrepetible e inmutable |
| 5.14 | `analisis_transicion_estado()` | trigger BEFORE UPDATE en `analisis` | DEFINER (owner `postgres`) | La base, en cada cambio de estado del análisis | Que solo existan las transiciones de §4.3 y que `completado` exija score |
| 5.15 | `decisiones_aplicar()` | trigger AFTER INSERT en `decisiones` | DEFINER (owner `postgres`) | La base, al insertarse una decisión | Que el acto humano sea el único camino a aprobado/rechazado/devuelto y quede en la cadena |
| 5.16 | `set_actualizado_en()` | trigger BEFORE UPDATE genérico | INVOKER | La base, en `perfiles`, `reportes`, `politicas_retencion` | Que `actualizado_en` sea siempre del servidor y no del cliente |
| 5.17 | `abortar_mutacion()` | trigger genérico BEFORE UPDATE/DELETE | INVOKER | La base, en `decisiones`, `auditoria_log` (UPDATE), `custodia_eventos` | Append-only real en las tablas probatorias |
| 5.18 | `app_rol()` | función STABLE | DEFINER · `EXECUTE` a `authenticated` | Todas las políticas RLS, como `(select app_rol())` | Rol tomado de `perfiles`, no de claims manipulables, con una sola lectura por sentencia |
| 5.19 | `app_es_validador()` | función STABLE | DEFINER · `EXECUTE` a `authenticated` | Políticas RLS de backoffice | Que validador y administrador compartan permisos de lectura y decisión |
| 5.20 | `app_es_anonimo()` | función STABLE | INVOKER · `EXECUTE` a `authenticated` | Políticas que exigen cuenta real | Que una sesión anónima no toque configuración ni auditoría (lint 0012 explícito) |
| 5.21 | `registrar_acceso_evidencia(p_evidencia_id, p_motivo)` | función | DEFINER · `EXECUTE` a `authenticated` | Ciudadano autor, validador, administrador o worker | Que no exista URL firmada de un original sin evento de custodia previo |
| 5.22 | `verificar_expediente(p_numero_expediente)` | función **VOLATILE** (escribe `auditoria_log`) | DEFINER · `EXECUTE` a `anon, authenticated` | Cualquiera desde `/verify/{expediente}` o el QR | Verificación pública de integridad con cero PII en la salida |
| 5.23 | `ejecutar_retencion(p_simular)` | función | DEFINER (owner `postgres`) · solo `pg_cron` | Job `retencion_diaria` y los tests con `p_simular := true` | Que los plazos de retención se cumplan solos y la cadena sobreviva al borrado |
| 5.24 | `reconciliar_retencion()` | función | DEFINER (owner `postgres`) · solo `pg_cron` | Job `retencion_reconciliar` | Cerrar el ciclo asíncrono de borrado en Storage conservando el `sha256` |
| 5.25 | `vault_secreto(p_nombre)` | función | DEFINER · `EXECUTE` solo a `postgres` | `ejecutar_retencion()` y otras funciones que llaman a `pg_net` | Que `service_role_key` y `supabase_url` nunca aparezcan en una migración |
| 5.26 | job `retencion_diaria` | job pg_cron `15 3 * * *` | Corre como `postgres` | `pg_cron` | Ejecución diaria de todas las políticas de retención |
| 5.27 | job `retencion_reconciliar` | job pg_cron `*/10 * * * *` | Corre como `postgres` | `pg_cron` | Que ningún borrado quede en el limbo entre `pg_net` y la fila |
| 5.28 | job `sellos_pendientes` | job pg_cron `*/30 * * * *` | Corre como `postgres` | `pg_cron` | Que ningún sello quede `pendiente` más de 30 minutos sin reintento |
| 5.29 | job `ping_actividad` | job pg_cron `0 */6 * * *` | Corre como `postgres` | `pg_cron` | Actividad periódica en el proyecto para reducir el riesgo de pausa por inactividad |

---

### 5.A Algoritmo canónico del hash de la cadena de custodia (normativo · L09)

> Este bloque es **autocontenido**: cualquier persona debe poder reimplementarlo en otro lenguaje leyendo solo esta sección y obtener exactamente los mismos hashes que la base de datos. Cubre **L09** y **C12-E1**.

**Paso 1 — campos que entran.** Exactamente once, ni uno más. Se toman de la fila del evento (`custodia_eventos`) tal como quedó **después** de que el trigger fijó `secuencia`, `hash_anterior` y `ocurrido_en`:

| clave del objeto | origen | tipo en el objeto | valor cuando el origen es NULL |
|---|---|---|---|
| `v` | constante de versión del algoritmo | número entero | siempre `1` |
| `reporte_id` | `custodia_eventos.reporte_id` (uuid) | cadena | no puede ser nulo |
| `secuencia` | `custodia_eventos.secuencia` | número entero | no puede ser nulo |
| `accion` | `custodia_eventos.accion` (enum) | cadena | no puede ser nulo |
| `actor_tipo` | `custodia_eventos.actor_tipo` (enum) | cadena | no puede ser nulo |
| `actor_id` | `custodia_eventos.actor_id` (uuid) | cadena | cadena vacía `""` |
| `objeto_tipo` | `custodia_eventos.objeto_tipo` (text) | cadena | cadena vacía `""` |
| `objeto_id` | `custodia_eventos.objeto_id` (uuid) | cadena | cadena vacía `""` |
| `payload` | `custodia_eventos.payload` (jsonb) | objeto JSON | no puede ser nulo (default `{}`) |
| `ts_us` | `custodia_eventos.ocurrido_en` | número entero | no puede ser nulo |
| `hash_anterior` | `custodia_eventos.hash_anterior` | cadena de 64 hex | no puede ser nulo |

La construcción en SQL es literalmente:

```sql
canon := jsonb_build_object(
  'v',             1,
  'reporte_id',    new.reporte_id::text,
  'secuencia',     new.secuencia,
  'accion',        new.accion::text,
  'actor_tipo',    new.actor_tipo::text,
  'actor_id',      coalesce(new.actor_id::text, ''),
  'objeto_tipo',   coalesce(new.objeto_tipo, ''),
  'objeto_id',     coalesce(new.objeto_id::text, ''),
  'payload',       new.payload,
  'ts_us',         (extract(epoch from new.ocurrido_en) * 1000000)::bigint,
  'hash_anterior', new.hash_anterior);

new.hash := encode(extensions.digest(convert_to(canon::text, 'UTF8'), 'sha256'), 'hex');
```

**Paso 2 — unidad del timestamp.** `ts_us` son **microsegundos enteros transcurridos desde el epoch Unix (1970-01-01T00:00:00Z)**, en UTC. `ocurrido_en` es `timestamptz` con resolución de microsegundo, de modo que `extract(epoch …) * 1000000` es un entero exacto; el cast a `bigint` no pierde información. Nunca se serializa una fecha en texto ni con zona horaria: solo ese entero.

**Paso 3 — serialización canónica del JSON.** Se serializa el objeto con las reglas de `jsonb::text` de PostgreSQL, que son deterministas:

1. **Orden de claves**: en cada objeto (incluido `payload` y todos sus objetos anidados, recursivamente) las claves se ordenan **primero por longitud en bytes UTF-8 y, a igual longitud, por comparación byte a byte**. No es orden alfabético puro.
2. **Claves duplicadas**: no pueden existir; si la entrada las trajera, se conserva la última.
3. **Espaciado**: `{` sin espacio, luego `"clave": valor` (dos puntos + un espacio), pares separados por `, ` (coma + un espacio), `}` sin espacio. Los arreglos usan `[` `, ` `]` con la misma regla.
4. **Cadenas**: comillas dobles, escapes JSON estándar, sin escapes `\uXXXX` innecesarios para caracteres imprimibles.
5. **Números**: forma canónica de `numeric`, sin exponente ni ceros a la izquierda ni `+`. Como `custodia_payload_valido` prohíbe los no enteros dentro de `payload`, **no hay ambigüedad de formato de coma flotante en ninguna parte del objeto**.
6. **Sin salto de línea final.**

Aplicando la regla 1 al objeto raíz, cuyas claves miden `v`(1), `ts_us`(5), `accion`(6), `payload`(7), `actor_id`(8), `objeto_id`(9), `secuencia`(9), `actor_tipo`(10), `reporte_id`(10), `objeto_tipo`(11), `hash_anterior`(13), el orden de serialización es **siempre**:

```
v, ts_us, accion, payload, actor_id, objeto_id, secuencia, actor_tipo, reporte_id, objeto_tipo, hash_anterior
```

Ejemplo de la cadena exacta que se digiere para un evento génesis (una sola línea, sin saltos):

```
{"v": 1, "ts_us": 1772534400123456, "accion": "reporte_creado", "payload": {}, "actor_id": "7c9e6679-7425-40de-944b-e07fc1f90ae7", "objeto_id": "3f2504e0-4f89-11d3-9a0c-0305e82c3301", "secuencia": 1, "actor_tipo": "ciudadano", "reporte_id": "3f2504e0-4f89-11d3-9a0c-0305e82c3301", "objeto_tipo": "reporte", "hash_anterior": "0000000000000000000000000000000000000000000000000000000000000000"}
```

**Paso 4 — digest.** Se codifica esa cadena en **UTF-8** (`convert_to(…, 'UTF8')`) y se calcula **SHA-256** con pgcrypto (`extensions.digest(bytea, 'sha256')`). El resultado se representa en **hexadecimal en minúsculas, 64 caracteres** (`encode(…, 'hex')`). Ese es el valor de `custodia_eventos.hash`, con restricción `UNIQUE`.

**Paso 5 — enlace y evento génesis.**

- `secuencia` es `coalesce(max(secuencia) para ese reporte, 0) + 1`, es decir empieza en **1** y no tiene huecos.
- `hash_anterior` del primer evento de cada reporte (**el génesis**) es la constante `repeat('0', 64)`, o sea **64 caracteres ASCII `'0'`**, no una cadena vacía ni un null.
- `hash_anterior` de cualquier evento posterior es el `hash` del evento con `secuencia - 1` del **mismo** `reporte_id`. Las cadenas de reportes distintos son independientes: no hay una cadena global.
- La serialización del `reporte_id` dentro del propio payload canónico impide que un eslabón de un reporte se trasplante a otro.

**Paso 6 — verificación (reimplementable).** Para cada reporte, leer sus eventos ordenados por `secuencia` y, para cada uno: (a) comprobar que `secuencia` es el índice esperado empezando en 1; (b) comprobar que `hash_anterior` es `repeat('0',64)` si `secuencia = 1`, o el `hash` del evento anterior en caso contrario; (c) reconstruir `canon` con los pasos 1-3 y recalcular el digest del paso 4; (d) comparar con el `hash` almacenado. La primera secuencia que falle cualquiera de esas comprobaciones es la `primera_ruptura`.

**Paso 7 — firma (fuera del hash).** La firma **Ed25519 se calcula sobre el `hash`** (los 64 caracteres hex, tal como están almacenados), no sobre el `canon`. Se guarda en `custodia_eventos.firma` junto con `clave_firma_id`, y se verifica con `claves_firma.clave_publica` (base64) cuya huella es el SHA-256 hex de la pública. La firma **no** entra en el cálculo de ningún hash, por lo que añadirla no altera la cadena.

---

### 5.1 `custodia_hash_canonico(p jsonb) returns text`

**Tipo**: función invocable, `IMMUTABLE` · **Seguridad**: SECURITY INVOKER, `EXECUTE` concedido a `anon, authenticated, qtpillo_worker` · **Cubre**: L09; C12-E1
**Llamada por**: el trigger `custodia_encadenar` (§5.2), `verificar_cadena()` (§5.6) y los tests pgTAP de manipulación · **Tablas que toca**: ninguna (es pura)

**Qué hace**:
1. Recibe el objeto canónico ya construido (`p`) y lo serializa con `p::text`, con las reglas deterministas de `jsonb` descritas en §5.A paso 3.
2. Convierte esa cadena a bytes UTF-8 con `convert_to(…, 'UTF8')`.
3. Calcula `extensions.digest(…, 'sha256')` y devuelve `encode(…, 'hex')`: 64 caracteres hex en minúsculas.
4. Al ser `IMMUTABLE` y pura, PostgreSQL puede usarla en índices y expresiones generadas, y el mismo insumo siempre produce el mismo resultado, hoy y dentro de dos años.

**Errores que lanza**: ninguno propio; propaga el error de `digest` si la extensión `pgcrypto` no está instalada en el esquema `extensions`. · **Casos borde**: si `p` no es un objeto sino un escalar o un arreglo, la función igual devuelve un hash (no valida la forma); la construcción correcta del objeto es responsabilidad de `custodia_encadenar`. Un `p` con claves en distinto orden de inserción produce **el mismo** hash, porque `jsonb` normaliza el orden.

### 5.2 `custodia_encadenar() returns trigger`

**Tipo**: trigger BEFORE INSERT FOR EACH ROW en `custodia_eventos` · **Seguridad**: SECURITY DEFINER, owner `postgres`; no se concede `EXECUTE` a ningún rol (solo la base lo dispara) · **Cubre**: L09, L10; C06-E1, C12-E1
**Llamada por**: la base, en cada INSERT de evento (venga de `crear_reporte`, de un trigger emisor o del worker) · **Tablas que toca**: lee y escribe `custodia_eventos` (la fila `NEW` y el último evento del mismo reporte)

**Qué hace**:
1. `perform pg_advisory_xact_lock(hashtextextended(new.reporte_id::text, 0))` — toma un lock de transacción por reporte, de modo que dos inserciones concurrentes sobre la **misma** cadena se serializan; cadenas de reportes distintos siguen siendo paralelas.
2. `new.secuencia := coalesce((select max(secuencia) from custodia_eventos where reporte_id = new.reporte_id), 0) + 1` — numeración sin huecos empezando en 1.
3. `new.hash_anterior := coalesce((select hash from custodia_eventos where reporte_id = new.reporte_id order by secuencia desc limit 1), repeat('0', 64))` — enlaza con el evento previo o, si es el primero, con el génesis de 64 ceros.
4. `new.ocurrido_en := clock_timestamp()` — la hora la pone **siempre** el servidor, nunca el emisor (L10). `actor_tipo` lo declara el emisor; si es `ciudadano`, `validador` o `administrador`, el trigger fuerza `new.actor_id := auth.uid()` para que nadie pueda atribuir un acto a otra persona.
5. Construye el objeto `canon` con los once campos del §5.A y fija `new.hash` con el digest resultante.

**Errores que lanza**: la violación de `UNIQUE (reporte_id, secuencia)` o de `UNIQUE (hash)` si dos transacciones lograran colisionar; el CHECK `custodia_payload_valido(payload)` si el payload trae PII o decimales. · **Casos borde**: bajo concurrencia real el advisory lock evita cadenas bifurcadas, pero pgTAP no abre dos sesiones, así que el caso se cubre con una prueba opcional vía `dblink`. Si el emisor pasa `ocurrido_en` o `secuencia`, se sobrescriben en silencio.

### 5.3 `custodia_payload_valido(p jsonb) returns boolean`

**Tipo**: función invocable, `IMMUTABLE`, usada como CHECK de `custodia_eventos.payload` · **Seguridad**: SECURITY INVOKER, `EXECUTE` a `anon, authenticated, qtpillo_worker` · **Cubre**: L07, L09; C12-E2
**Llamada por**: el CHECK de la tabla, en cada INSERT · **Tablas que toca**: ninguna (es pura)

**Qué hace**:
1. Recorre el JSON **recursivamente**, incluidos objetos anidados dentro de arreglos.
2. Devuelve `false` si aparece alguna clave de la lista negra. La comparación es, de forma normativa (INC-05), por **igualdad exacta del nombre de la clave** — literalmente `key = any(array['email','correo','nombre','apellido','telefono','celular','documento','cedula','ip','user_agent','direccion','placa','descripcion','motivo'])` — y **nunca** por subcadena, `like`, `position()` ni expresión regular parcial. Esa distinción no es un detalle de implementación: el payload de `decision_registrada` lleva `hash_motivo` y el de `registrar_acceso_evidencia()` lleva `motivo_codigo`; con una comparación por subcadena, la entrada `motivo` atraparía a las dos y **toda decisión humana quedaría bloqueada** en el momento de emitir su evento de custodia, tumbando de golpe C11-E1 (la decisión se registra), C11-E3 (devolver y reprocesar) y C12-E2. Lo mismo ocurriría con `ip` dentro de `pipeline_version` o de cualquier clave que la contenga. Los emisores usan a propósito nombres derivados que no **son** ninguna clave prohibida, y esta regla es lo que hace que esa estrategia funcione.
3. Devuelve `false` si aparece cualquier **número no entero**: los decimales deben viajar como texto o escalados a entero (`score_x100`, `confianza_x10000`). Esto elimina toda ambigüedad de formato de coma flotante en el hash (§5.A paso 3.5).
4. Devuelve `false` si aparece cualquier valor de texto de más de **200 caracteres**, para que no se cuele una descripción o un razonamiento completo.
5. Devuelve `true` en caso contrario.

**Errores que lanza**: ninguno; devuelve un booleano. Quien aborta es el CHECK de la tabla. · **Casos borde**: la lista negra es por **nombre exacto de clave**, no por contenido ni por parecido: un valor que contenga un correo dentro de una clave permitida pasa la validación — la defensa real es que los emisores están enumerados en §5.2 y todos usan payloads cerrados. En sentido contrario, `hash_motivo`, `motivo_codigo`, `descripcion_hash` y cualquier otro nombre derivado pasan por construcción, y eso es intencional, no una fuga. Un `payload` vacío `{}` es válido.

### 5.4 `custodia_inmutable() returns trigger`

**Tipo**: trigger BEFORE UPDATE OR DELETE FOR EACH ROW en `custodia_eventos` · **Seguridad**: SECURITY DEFINER, owner `postgres` · **Cubre**: L08, L09; C12-E2
**Llamada por**: la base, ante cualquier intento de mutación de la cadena · **Tablas que toca**: `custodia_eventos`

**Qué hace**:
1. En DELETE aborta siempre con `raise exception 'custodia_inmutable'`, incluso para el owner.
2. En UPDATE aborta salvo el único caso permitido: que la sentencia cambie **solo** `firma` y/o `clave_firma_id`, y **solo** de `null` a un valor (nunca de un valor a otro ni de vuelta a null).
3. Se apoya en un `REVOKE UPDATE, DELETE, TRUNCATE ON custodia_eventos FROM anon, authenticated, qtpillo_worker` previo: el trigger es la segunda barrera, para el caso de un rol con privilegios heredados.

**Errores que lanza**: `custodia_inmutable`. · **Casos borde**: los tests de manipulación **deshabilitan el trigger como owner** para simular un ataque con acceso privilegiado y luego esperan que `verificar_cadena()` devuelva `integra = false` — es decir, el trigger protege la escritura y `verificar_cadena` protege la detección; son controles independientes y ambos deben existir.

### 5.5 `firmar_evento(p_id bigint, p_clave_firma_id uuid, p_firma bytea)`

**Tipo**: función invocable · **Seguridad**: SECURITY DEFINER, owner `postgres`, `EXECUTE` concedido al rol de la API y a `qtpillo_worker` · **Cubre**: L08, L09; C12-E3
**Llamada por**: la API, después de firmar el `hash` con la clave privada Ed25519 que vive en Vault o en el entorno · **Tablas que toca**: `custodia_eventos` (UPDATE de `firma` y `clave_firma_id`), lee `claves_firma`

**Qué hace**:
1. Localiza el evento por `p_id`.
2. Ejecuta el **único** UPDATE que `custodia_inmutable` deja pasar: fija `firma` y `clave_firma_id` cuando estaban en null.
3. La firma es `Ed25519(hash)` sobre los 64 caracteres hex del hash almacenado; la verifica cualquiera que tenga `claves_firma.clave_publica`.
4. No recalcula ni toca el `hash`: firmar un evento **no** altera la cadena ni invalida los hashes posteriores.

**Errores que lanza**: `custodia_inmutable` si el evento ya estaba firmado o si se intenta cambiar cualquier otra columna. · **Casos borde**: si la clave se rota, los eventos viejos conservan su `clave_firma_id` original y siguen siendo verificables mientras la fila de `claves_firma` exista (por eso `claves_firma` no admite DELETE y solo se cierra con `vigente_hasta`).

### 5.6 `verificar_cadena(p_reporte_id uuid) returns table (integra boolean, eventos integer, primera_ruptura integer, hash_cabeza text)`

**Tipo**: función invocable, `STABLE` · **Seguridad**: SECURITY DEFINER, owner `postgres`, `EXECUTE` a `anon, authenticated, qtpillo_worker` · **Cubre**: L09; C12-E1, C12-E2, C13-E1, C16-E2
**Llamada por**: `verificar_expediente()` (§5.22), la vista `v_integridad_cadena` y los tests pgTAP · **Tablas que toca**: lee `custodia_eventos` (solo lectura)

**Qué hace**:
1. Recorre los eventos del reporte **en orden de `secuencia`**.
2. Recalcula el hash de cada uno con la misma función canónica (§5.A) a partir de las columnas almacenadas y lo compara con `hash`.
3. Comprueba además el enlace: que `hash_anterior` sea `repeat('0',64)` en la secuencia 1 y el `hash` del evento previo en las demás.
4. Devuelve `integra` (true si todo coincide), `eventos` (cuántos hay), `primera_ruptura` (la primera `secuencia` inconsistente, **null si la cadena está íntegra**) y `hash_cabeza` (el `hash` del último evento).

**Errores que lanza**: ninguno; un reporte sin eventos devuelve `eventos = 0`. · **Casos borde**: es la base de la meta de "integridad de la cadena = 100 %" y debe seguir devolviendo `integra = true` **después** de la purga por retención (C13-E1), porque la retención borra binarios y campos de negocio pero nunca eventos.

### 5.7 `crear_reporte(p_reporte_id uuid, p_ubicacion jsonb, p_precision_gps_m numeric, p_capturado_en timestamptz, p_tap jsonb, p_tipo_vehiculo tipo_vehiculo, p_descripcion text, p_aviso_legal_id uuid, p_consentimiento_hash text, p_cliente_version text, p_evidencias jsonb) returns table (reporte_id uuid, estado estado_reporte, recibido_en timestamptz)`

**Tipo**: función invocable (RPC de la PWA) · **Seguridad**: **SECURITY INVOKER** — a propósito, para que las políticas RLS del ciudadano se apliquen tal cual; `EXECUTE` concedido a `authenticated` · **Cubre**: L04, L08, L10, L17, L20; C02-E1, C02-E2, C06-E1, C06-E3, C08-E3
**Llamada por**: el ciudadano desde la PWA, después de haber subido los binarios a `evidencias-originales/<uid>/<p_reporte_id>/…` · **Tablas que toca**: `reportes`, `evidencias`, `custodia_eventos`, `analisis` y, por trigger, la cola `pgmq.q_analisis`

**Por qué el id del reporte lo aporta el cliente** (D11, resuelve INC-02): `p_reporte_id` es el **primer parámetro** y es un uuid v4 que la PWA genera en el dispositivo *antes* de subir nada. Tres razones lo exigen. Primera, **una sola llamada**: sin id previo haría falta un viaje de ida y vuelta al servidor para reservar el identificador antes de poder construir la ruta de Storage, y la ingesta dejaría de ser una única operación atómica. Segunda, hace **cierta** la restricción de formato de `evidencias.ruta_storage`: el segundo segmento de la ruta ya no es «por convención» el reporte, es el reporte, y el servidor lo comprueba. Tercera, y decisiva, la **cola offline** de la PWA: quien captura una infracción en un sótano o sin cobertura debe poder encolar el reporte completo en el dispositivo y enviarlo al recuperar red — y para encolarlo hay que poder nombrarlo. Sin id previo, la captura sin red es imposible.

**Qué hace**:
1. Valida `p_evidencias`, que debe traer entre **1 y 3** elementos con la forma `{orden, ruta_storage, mime, tamano_bytes, sha256_servidor, hash_cliente, ancho_px, alto_px}`; todas son de tipo `original` y **cada `ruta_storage` DEBE empezar por `auth.uid() || '/' || p_reporte_id || '/'`**. No basta con que cuelgue de la carpeta del usuario: debe colgar de la carpeta de *este* reporte, y cualquier elemento que no cumpla aborta la transacción completa.
2. INSERT en `reportes` con el id explícito: `insert into reportes (id, …) values (p_reporte_id, …)`. El trigger `reportes_antes_insert` (§5.11) fija `recibido_en`, `autor_id`, `ciudad_id`, `estado='recibido'` y valida el consentimiento.
3. INSERT de las 1..3 filas de `evidencias`.
4. Emite los eventos de custodia `reporte_creado` y `evidencia_recibida` (uno por evidencia).
5. INSERT en `analisis` versión 1; el trigger `encolar_analisis` (§5.8) hace `pgmq.send('analisis', …)` y guarda el `msg_id`, y se emite `analisis_encolado`.
6. Devuelve el id, el estado y la hora de recepción del servidor.

**Todo lo anterior ocurre en UNA sola transacción**: si cualquier paso falla, no queda ni reporte, ni evidencias, ni eventos, ni mensaje en la cola (C08-E3).

**Errores que lanza**: consentimiento inválido (el hash no corresponde al aviso vigente); 0 o más de 3 evidencias; **`ruta_storage` que no cuelga de `<uid>/<p_reporte_id>/`** (paso 1); **colisión de clave primaria** cuando `p_reporte_id` ya existe — el INSERT falla y con él toda la transacción, y esa es precisamente la protección contra un cliente que intente reutilizar el id de un reporte ajeno para colar evidencias en su carpeta; violación de los CHECK de `evidencias` (tamaño, mime, ruta); violación de RLS si `autor_id <> auth.uid()`. · **Casos borde**: si la transacción aborta, el binario ya subido a Storage queda **huérfano**; lo recoge el job `retencion_diaria`, que borra objetos de `evidencias-originales` sin fila en `evidencias` con más de 24 h. Un `recibido_en` enviado por el cliente se ignora: manda el servidor (L10).

### 5.8 `encolar_analisis() returns trigger`

**Tipo**: trigger AFTER INSERT FOR EACH ROW en `analisis` · **Seguridad**: SECURITY DEFINER, owner `postgres` (necesario porque `authenticated` no tiene privilegios sobre el esquema `pgmq`) · **Cubre**: L19, L20; C06-E1, C08-E3
**Llamada por**: la base, cada vez que nace una fila de `analisis` (versión 1 desde `crear_reporte`, versión N+1 desde `decisiones_aplicar`) · **Tablas que toca**: `analisis` (UPDATE de `msg_id`), `pgmq.q_analisis`, `custodia_eventos`

**Qué hace**:
1. Ejecuta `pgmq.send('analisis', jsonb{analisis_id, reporte_id, version, intento:0})`.
2. Guarda el `msg_id` devuelto en `analisis.msg_id`, para poder archivar exactamente ese mensaje más adelante.
3. Emite el evento de custodia `analisis_encolado`.
4. Por ser un trigger dentro de la misma transacción, **el mensaje y la fila nacen o mueren juntos**: no hay mensajes apuntando a análisis inexistentes ni análisis sin mensaje.

**Errores que lanza**: los de `pgmq.send` si la cola no existe. · **Casos borde**: es el mecanismo que hace verificable C08-E3 — si la transacción de `crear_reporte` hace rollback, `pgmq.q_analisis` queda sin mensaje.

### 5.9 `reintentar_analisis(p_analisis_id uuid, p_error_codigo text, p_error text)`

**Tipo**: función invocable · **Seguridad**: SECURITY DEFINER, owner `postgres`, `EXECUTE` a `qtpillo_worker` · **Cubre**: L19; C08-E2
**Llamada por**: el worker, cuando una etapa falla · **Tablas que toca**: `analisis`, `reportes`, `pgmq.q_analisis` y `pgmq.a_analisis`, `custodia_eventos`

**Qué hace**:
1. Registra `error_codigo` y `error_ultimo` (sin PII, máximo 2000 caracteres) en la fila de `analisis`.
2. Si `intento < max_intentos`: hace `pgmq.send('analisis', msg, delay => 60 * 2^intento)` — backoff exponencial: 60 s, 120 s, 240 s — y `pgmq.archive` del mensaje anterior; el análisis vuelve a `pendiente` y se emite `analisis_reintentado`.
3. Si ya no quedan intentos: deja el análisis en `fallido` definitivo, lleva `reportes` a `error_analisis` y archiva el mensaje con `detalle.dlq = true` en `pgmq.a_analisis`, que hace de cola de mensajes muertos.

**Errores que lanza**: el CHECK `intento ≤ max_intentos` si alguien intenta forzar un reintento de más. · **Casos borde**: C08-E2 exige que el mensaje nuevo tenga `vt ≥ 120 s` cuando `intento = 1`; con `intento = 3` (igual a `max_intentos`) el camino debe ser el definitivo, no otro reintento.

### 5.10 `cancelar_analisis(p_analisis_id uuid)`

**Tipo**: función invocable · **Seguridad**: SECURITY DEFINER, owner `postgres`, `EXECUTE` a `qtpillo_worker` · **Cubre**: L19; sostiene la transición a `cancelado` de §4.3
**Llamada por**: el worker, o el trigger que marca un reporte como duplicado o purgado · **Tablas que toca**: `analisis`, `pgmq.a_analisis`

**Qué hace**:
1. Pone el análisis en `cancelado` desde `pendiente`, `en_proceso` o `fallido`.
2. Archiva el mensaje pgmq asociado (`msg_id`) para que ningún worker lo vuelva a tomar.

**Errores que lanza**: `transicion_no_permitida` si el análisis ya estaba `completado` o `cancelado`. · **Casos borde**: cancelar un análisis **no** revierte el estado del reporte; el reporte ya fue llevado a `duplicado` o `purgado` por quien disparó la cancelación.

### 5.11 `reportes_antes_insert() returns trigger`

**Tipo**: trigger BEFORE INSERT FOR EACH ROW en `reportes` · **Seguridad**: SECURITY DEFINER, owner `postgres` (necesita leer `avisos_legales` y `ciudades` por encima de RLS) · **Cubre**: L04, L10, L13; C02-E1, C02-E2, C04-E1, C06-E1, C06-E3
**Llamada por**: la base, en cada INSERT de reporte (siempre a través de `crear_reporte`) · **Tablas que toca**: `reportes` (fila `NEW`), lee `avisos_legales` y `ciudades`

**Qué hace**:
1. `recibido_en := now()` y `consentimiento_en := now()` — **hora del servidor**, sobrescribiendo cualquier valor del cliente (L10).
2. `autor_id := auth.uid()` cuando el rol es `authenticated`, de modo que nadie pueda reportar en nombre de otro.
3. `estado := 'recibido'`.
4. Valida el consentimiento: `consentimiento_hash` debe ser igual al `sha256` del aviso legal identificado por `aviso_legal_id` **y que esté vigente** (`vigente_hasta is null`). Si no coincide, aborta y con ello aborta toda la transacción de `crear_reporte`.
5. `ciudad_id := (select codigo_dane from ciudades where activa and ST_Contains(limite, ubicacion::geometry) limit 1)` — asignación geoespacial contra los polígonos de ciudad. **Este paso vive aquí y no en un trigger aparte**: la v1 nombraba en §3.3.1 un trigger `reportes_asignar_ciudad` que §5 nunca definía; se conserva `reportes_antes_insert` como trigger único de la inserción y el `reportes_asignar_ciudad` fantasma desaparece del modelo (INC-16).

**Errores que lanza**: consentimiento no vigente o hash distinto (C02-E2); violaciones de CHECK de la propia tabla. · **Casos borde**: si el GPS cae fuera de todos los polígonos, `ciudad_id` queda **null** y el reporte se acepta igual — la ciudad no es obligatoria (C04-E1). Si hay polígonos solapados, `limit 1` toma uno arbitrario.

### 5.12 `reportes_transicion_estado() returns trigger`

**Tipo**: trigger BEFORE UPDATE OF `estado` FOR EACH ROW en `reportes` · **Seguridad**: SECURITY DEFINER, owner `postgres` · **Cubre**: L12, L18, L22; C11-E2, C14-E2
**Llamada por**: la base, en cada cambio de `reportes.estado` · **Tablas que toca**: `reportes`, `custodia_eventos`; invoca `asignar_numero_expediente()`

**Qué hace**:
1. Comprueba el par `(estado anterior, estado nuevo)` contra la tabla de transiciones de §4.2. Si no está, aborta.
2. Para el trío `aprobado` / `rechazado` / `devuelto` exige además `pg_trigger_depth() > 1`, es decir que la sentencia venga **desde dentro** del trigger `decisiones_aplicar` y no de un `update` directo (L22).
3. Fija `estado_cambiado_en = now()` en cada cambio.
4. Al entrar en `en_revision` con `numero_expediente is null`, llama a `asignar_numero_expediente()` y emite `expediente_asignado`.
5. Emite `estado_cambiado` con payload `{de, a}`, y `duplicado_marcado` cuando el destino es `duplicado`.
6. Fija `decision_final_en = now()` al pasar a `descartado` y también cuando el destino es `duplicado` por detección automática de `W` (INC-14). Los `aprobado`, `rechazado` y `duplicado` que vienen de una decisión humana la reciben de `decisiones_aplicar` (§5.15). Ningún estado terminal queda sin ancla de retención.

**Errores que lanza**: `transicion_no_permitida: % -> %`. · **Casos borde**: un administrador que intente `update reportes set estado='aprobado'` falla dos veces, por RLS —desde INC-15 **no tiene ninguna política de UPDATE sobre `reportes`**, ni siquiera la de `devuelto` sobre `error_analisis` que le daba la v1— y por `pg_trigger_depth()`. Un UPDATE que no toque `estado` no dispara el trigger (`UPDATE OF estado`).

### 5.13 `asignar_numero_expediente()`

**Tipo**: función invocable, usada solo desde el trigger de transición · **Seguridad**: SECURITY DEFINER, owner `postgres`; sin `EXECUTE` para roles de aplicación · **Cubre**: L18; C14-E2
**Llamada por**: `reportes_transicion_estado()` al entrar en `en_revision` con `numero_expediente is null` · **Tablas que toca**: `reportes`, secuencia `numero_expediente_seq`

**Qué hace**:
1. Compone `'QTP-' || to_char(now() at time zone 'America/Bogota', 'YYYY') || '-' || lpad(nextval('numero_expediente_seq')::text, 6, '0')`.
2. El año se toma de la hora **local de Bogotá**, no de UTC, para que el número coincida con el año calendario colombiano.
3. La secuencia es **global y sin reinicio anual** [DEFAULT del diseño]: el año del número es informativo, la unicidad la garantiza el contador.
4. El resultado cumple el CHECK `~ '^QTP-[0-9]{4}-[0-9]{6}$'` y es `UNIQUE`.

**Errores que lanza**: violación de UNIQUE si se intentara reasignar; el trigger aborta cualquier cambio posterior de `numero_expediente`. · **Casos borde**: al pasar de 999 999 expedientes el `lpad` deja de recortar a 6 dígitos y el CHECK del formato empezaría a fallar; con la secuencia global eso ocurre una sola vez en la vida del sistema, no cada año. Un reporte que nunca entra en `en_revision` (descartado o duplicado temprano) **no tiene número de expediente**, y eso es correcto.

### 5.14 `analisis_transicion_estado() returns trigger`

**Tipo**: trigger BEFORE UPDATE FOR EACH ROW en `analisis` · **Seguridad**: SECURITY DEFINER, owner `postgres` · **Cubre**: L19; C08-E1, C08-E2
**Llamada por**: la base, en cada cambio de `analisis.estado` · **Tablas que toca**: `analisis`, `reportes` (arrastre de estado), lee `scores`, `custodia_eventos`

**Qué hace**:
1. Valida el par `(estado anterior, estado nuevo)` contra la tabla de §4.3.
2. Al pasar a `en_proceso`: fija `iniciado_en`, `worker_id`, incrementa `intento` y arrastra `reportes → en_analisis`.
3. Al pasar a `completado`: fija `finalizado_en` (con lo que la columna generada `duracion_ms` queda calculada) y **exige al menos una fila en `scores`** para ese análisis; emite `analisis_completado`.
4. Al pasar a `fallido`: registra `error_codigo` y delega el reintento o el cierre definitivo a `reintentar_analisis()`.
5. Emite los eventos `analisis_iniciado`, `analisis_completado`, `analisis_fallido` según el destino.

**Errores que lanza**: `transicion_no_permitida`; el error de "completado sin score". · **Casos borde**: `intento` nunca puede exceder `max_intentos` (CHECK de la tabla); un análisis `cancelado` o `completado` no admite ninguna transición de salida, así que reprocesar exige una fila nueva con `version = N+1`.

### 5.15 `decisiones_aplicar() returns trigger`

**Tipo**: trigger AFTER INSERT FOR EACH ROW en `decisiones` · **Seguridad**: SECURITY DEFINER, owner `postgres` · **Cubre**: L03, L21, L22; C11-E1, C11-E2, C11-E3
**Llamada por**: la base, al insertarse una decisión (desde el backoffice, el MCP o el espejo REST) · **Tablas que toca**: `decisiones` (lectura de `NEW`), `reportes`, `clasificaciones`, `analisis` (al devolver), `custodia_eventos`, `auditoria_log`

**Qué hace**:
1. Valida que `reportes.estado = 'en_revision'` (o `error_analisis` cuando la acción es `devolver`).
2. Si la acción es `aprobar`, inserta `clasificaciones(fuente='humano', confianza=1, creado_por=validador_id)` y apunta `reportes.clasificacion_vigente_id` a esa fila: la palabra final es de la persona, no de la IA.
3. Actualiza `reportes.estado` según la acción — `aprobar`→`aprobado`, `rechazar`→`rechazado`, `devolver`→`devuelto`, `marcar_duplicado`→`duplicado` (fijando también `duplicado_de`) — y fija `decision_final_en = now()` en **`aprobado`, `rechazado` y `duplicado`** (INC-14). En `devuelto` **no** la fija, porque el caso vuelve a estar vivo. Incluir `duplicado` es lo que evita que un expediente cerrado por duplicidad quede fuera del alcance de la política de retención `expediente` y conserve sus datos personales para siempre (L06, C13-E2).
4. Si la acción es `devolver`, crea `analisis` versión N+1, lo que dispara `encolar_analisis` y devuelve el reporte a `en_analisis`.
5. Emite `custodia_eventos(decision_registrada, actor_tipo = validador|administrador, payload = {decision_id, accion, codigo_confirmado, score_id, hash_motivo})` — el motivo va **hasheado** porque `motivo` es una clave prohibida en la cadena — y la entrada correspondiente en `auditoria_log`.
6. Es el **único** camino que satisface la comprobación `pg_trigger_depth() > 1` de `reportes_transicion_estado`.

**Errores que lanza**: reporte en estado incorrecto; `validador_id` que no tiene rol `validador`/`administrador`; `validador_id = reportes.autor_id` (nadie decide sobre su propio reporte); CHECKs de `decisiones` (`codigo_confirmado` obligatorio al aprobar, `categoria_motivo` obligatorio al rechazar o devolver, `motivo` de 10 a 2000 caracteres). · **Casos borde**: `decisiones` es append-only (REVOKE UPDATE/DELETE + `abortar_mutacion`), así que "corregir" una decisión significa registrar otra, y ambas quedan en la cadena. Una decisión con `via='mcp'` exige `cliente_integracion_id`, pero el firmante sigue siendo la persona.

### 5.16 `set_actualizado_en() returns trigger`

**Tipo**: trigger BEFORE UPDATE FOR EACH ROW genérico · **Seguridad**: SECURITY INVOKER (no necesita privilegios extra) · **Cubre**: L10; sostiene la trazabilidad temporal de `perfiles`, `reportes` y `politicas_retencion`
**Llamada por**: la base, en cada UPDATE de esas tres tablas · **Tablas que toca**: la fila `NEW` de la tabla en que está montado

**Qué hace**:
1. Fija `new.actualizado_en := now()`.
2. Ignora cualquier valor que el cliente haya enviado para esa columna.

**Errores que lanza**: ninguno. · **Casos borde**: usa `now()` (hora de inicio de la transacción), no `clock_timestamp()`, así que varias filas actualizadas en la misma transacción comparten marca — a diferencia de `custodia_eventos.ocurrido_en`, que usa `clock_timestamp()` precisamente para poder ordenar eventos dentro de una misma transacción.

### 5.17 `abortar_mutacion() returns trigger`

**Tipo**: trigger genérico BEFORE UPDATE y/o BEFORE DELETE, montado en tablas append-only · **Seguridad**: SECURITY INVOKER · **Cubre**: L08, L21; C11-E3, C12-E2
**Llamada por**: la base, en `decisiones` (UPDATE y DELETE), `auditoria_log` (UPDATE) y `custodia_eventos` · **Tablas que toca**: ninguna; solo aborta

**Qué hace**:
1. Lanza una excepción incondicional ante cualquier intento de UPDATE o DELETE en la tabla donde está montado.
2. Duplica en el motor la garantía que ya dan los `REVOKE`, para cubrir el caso de un rol con privilegios heredados o de una función SECURITY DEFINER mal escrita.

**Errores que lanza**: la excepción de mutación prohibida. · **Casos borde**: en `custodia_eventos` **no** se usa este trigger genérico sino `custodia_inmutable` (§5.4), porque allí hay una excepción legítima — el UPDATE de `firma` de null a valor — que `abortar_mutacion` no contempla. En `auditoria_log` solo bloquea UPDATE: el DELETE existe, pero exclusivamente desde `ejecutar_retencion()`.

### 5.18 `app_rol() returns rol_usuario`

**Tipo**: función invocable, `STABLE` · **Seguridad**: SECURITY DEFINER, owner `postgres`, `EXECUTE` a `authenticated` (necesita leer `perfiles` sin quedar atrapada en la RLS de `perfiles`) · **Cubre**: L02; C01-E1, C01-E2, C01-E3
**Llamada por**: prácticamente todas las políticas RLS, siempre en la forma `(select app_rol())` · **Tablas que toca**: lee `public.perfiles`

**Qué hace**:
1. `select rol from public.perfiles where id = auth.uid()`.
2. Devuelve `null` si no hay sesión (rol `anon`) o si el usuario no tiene fila de perfil.
3. Es la materialización de la decisión de diseño **D3: el rol vive en una tabla, no en los claims del JWT** — un token no puede auto-otorgarse rol de validador.
4. Se envuelve en `(select …)` dentro de las políticas para que PostgreSQL lo evalúe como *InitPlan*: **una sola lectura por sentencia**, no una por fila.

**Errores que lanza**: ninguno. · **Casos borde**: devolver `null` es semánticamente "sin rol", y las políticas deben tratarlo como denegación, no como comodín. Un perfil con `activo=false` sigue devolviendo su rol: desactivar no es lo mismo que degradar.

### 5.19 `app_es_validador() returns boolean`

**Tipo**: función invocable, `STABLE` · **Seguridad**: SECURITY DEFINER, owner `postgres`, `EXECUTE` a `authenticated` · **Cubre**: L02, L22; C01-E2, C11-E1
**Llamada por**: las políticas RLS del backoffice (lectura de todos los reportes, inserción en `decisiones`, lectura de `analisis`, `scores`, `clasificaciones`) · **Tablas que toca**: ninguna directamente; se apoya en `app_rol()`

**Qué hace**:
1. Devuelve `app_rol() in ('validador','administrador')`.
2. Encapsula en un solo lugar la regla de que **administrador es un superconjunto de validador**, para no repetir la lista de roles en cada política y no olvidar ninguna al añadir un rol futuro.

**Errores que lanza**: ninguno. · **Casos borde**: devuelve `false` (no `null`) cuando `app_rol()` es null, de modo que las políticas se comportan como deny-by-default sin necesitar `coalesce`.

### 5.20 `app_es_anonimo() returns boolean`

**Tipo**: función invocable, `STABLE` · **Seguridad**: SECURITY INVOKER (solo lee el JWT de la sesión), `EXECUTE` a `authenticated` · **Cubre**: L02, L17; C01-E3
**Llamada por**: las políticas que exigen cuenta real: lectura de `configuraciones`, lectura de `politicas_retencion`, INSERT en `auditoria_log`, cambio de rol · **Tablas que toca**: ninguna; lee `auth.jwt()`

**Qué hace**:
1. Devuelve `coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false)`.
2. Distingue las dos clases de `authenticated` que Supabase mezcla: la sesión anónima (baja fricción, L17) y la cuenta real.
3. Las políticas que exigen cuenta real añaden explícitamente `and not app_es_anonimo()`, lo que además hace que el lint 0012 de Supabase (política que no considera usuarios anónimos) quede resuelto de forma **explícita** y no por omisión.

**Errores que lanza**: ninguno. · **Casos borde**: un ciudadano anónimo **sí** puede leer sus propios reportes (`autor_id = auth.uid()` vale igual para una sesión anónima); lo que no puede es ver configuración ni escribir auditoría (C01-E3). Si el claim no viene, `coalesce` asume `false`, es decir "cuenta real": esa es la lectura correcta porque el claim solo lo emite Supabase para sesiones anónimas.

### 5.21 `registrar_acceso_evidencia(p_evidencia_id uuid, p_motivo text) returns table (bucket text, ruta_storage text, ttl_segundos integer)`

**Tipo**: función invocable · **Seguridad**: SECURITY DEFINER, owner `postgres`, `EXECUTE` concedido a `authenticated` · **Cubre**: L09, L21; C12-E3
**Llamada por**: `services/api`, en nombre del ciudadano autor, de un validador, de un administrador o del worker · **Tablas que toca**: lee `evidencias` y `reportes`; escribe `custodia_eventos` y `auditoria_log`

**Qué hace**:
1. Verifica la autorización del llamante: el **autor** solo puede pedir evidencias **derivadas** (redactada o miniatura) de sus propios reportes; **validador y administrador** pueden pedir cualquiera; `qtpillo_worker` puede pedir cualquiera.
2. Inserta `custodia_eventos(evidencia_accedida, actor_tipo = rol del llamante, payload = {evidencia_id, tipo, motivo_codigo})`.
3. Inserta `auditoria_log('evidencia.url_firmada')` con IP y user agent, que tienen su propia política de retención.
4. Devuelve `bucket`, `ruta_storage` y el TTL que debe usarse: **60 s para originales, 300 s para derivadas**. La URL firmada la genera después `services/api` con la `service_role` key.
5. Ningún rol de aplicación tiene SELECT sobre el bucket `evidencias-originales`, de modo que **la URL firmada de un original solo puede existir después del evento de custodia**. El registro no es un añadido opcional: es el único camino.

**Errores que lanza**: acceso denegado si el llamante no encaja en ninguno de los tres casos; evidencia inexistente. · **Casos borde**: si la evidencia ya tiene `purgado_en`, la fila y sus hashes siguen existiendo pero el objeto no; la función devuelve la ruta y la URL firmada dará 404 — es el comportamiento esperado tras la retención. El `motivo` en texto **no** entra a la cadena: en el payload va `motivo_codigo`, porque `motivo` es clave prohibida (§5.3).

### 5.22 `verificar_expediente(p_numero_expediente text) returns jsonb`

**Tipo**: función invocable, **`VOLATILE`** (el default de PostgreSQL) · **Seguridad**: SECURITY DEFINER, owner `postgres`, `EXECUTE` concedido a `anon` y `authenticated` · **Cubre**: L07, L08, L09; C12-E3

> **Por qué VOLATILE y no STABLE** (INC-01, bloqueante): PostgreSQL **prohíbe INSERT dentro de una función no volátil**, y esta función **debe** registrar cada consulta en `auditoria_log('verify.publico')`, que es exactamente lo que exige C12-E3. Declararla `STABLE`, como hacía la v1, la haría fallar en el **primer llamado** con `ERROR: INSERT is not allowed in a non-volatile function`: la verificación pública no funcionaría ni una sola vez. Se mantienen sin cambios SECURITY DEFINER, los `GRANT` a `anon` y `authenticated`, y todo lo demás de la ficha. La función interna `verificar_cadena()` (§5.6) sí sigue siendo `STABLE`, porque solo lee.
**Llamada por**: la página pública `/verify/{expediente}` y el QR impreso en el expediente; también el MCP con scope `verificar_integridad` · **Tablas que toca**: lee `reportes`, `evidencias`, `custodia_eventos`, `sellos_tiempo`, `claves_firma`; invoca `verificar_cadena()`; escribe `auditoria_log('verify.publico', actor_tipo='anonimo')`

**Qué hace**:
1. Localiza el reporte por `numero_expediente`.
2. Registra la consulta en `auditoria_log` con `accion='verify.publico'` y `actor_tipo='anonimo'`.
3. Llama a `verificar_cadena()` y compone la respuesta con **exactamente** esta forma:

```
{ numero_expediente, estado, ciudad, recibido_en (minuto), decision_final_en (fecha),
  codigo_infraccion (solo si aprobado), articulo_cnt,
  evidencias: [{ id, tipo, orden, sha256, tamano_bytes, hash_cliente_coincide, purgada }],
  cadena: { integra, eventos, hash_genesis, hash_cabeza, primer_evento_en, ultimo_evento_en,
            eventos_detalle: [{ secuencia, accion, actor_tipo, ocurrido_en, hash }] },
  sellos: [{ proveedor, estado, hash_sellado, confirmado_en }],
  firma: { clave_firma_id, huella, eventos_firmados },
  verificado_en }
```

4. **Minimización deliberada**: `recibido_en` se trunca al **minuto** y `decision_final_en` a la **fecha**, para que la salida pública no permita correlacionar a la persona por la hora exacta.
5. Devuelve `null` si el número no existe, **sin distinguir "no existe" de "sin permiso"**, para no convertir el endpoint en un oráculo de enumeración.

**Prohibido en la salida**: `actor_id`, ubicación, placa, descripción, motivos, alias y el `payload` de los eventos. Un test pgTAP comprueba la **ausencia** de esas claves.

**Errores que lanza**: ninguno; el caso "no existe" es un `null`, no una excepción. · **Casos borde**: un expediente purgado sigue verificándose — `evidencias[].purgada = true`, los `sha256` permanecen y `cadena.integra` debe seguir siendo `true` (C13-E1). Es la contrapartida pública de `verificar_cadena()`: la ciudadanía puede comprobar la integridad sin ver nada personal.

### 5.23 `ejecutar_retencion(p_simular boolean default false) returns jsonb`

**Tipo**: función invocable en la práctica solo como job · **Seguridad**: SECURITY DEFINER, owner `postgres`; **solo `pg_cron` la ejecuta** (ningún rol de aplicación tiene `EXECUTE`) · **Cubre**: L05, L06, L07; C13-E1, C13-E2, C13-E3
**Llamada por**: el job `retencion_diaria`, y los tests pgTAP con `p_simular := true` · **Tablas que toca**: `politicas_retencion`, `evidencias`, `perfiles`, `auditoria_log`, `reportes`, `contexto_reporte`, `vehiculos_reporte`, **`decisiones` (solo para anular `motivo`, INC-22)**, `custodia_eventos`, `net.http_request_queue`

**Qué hace**, recorriendo cada política activa de `politicas_retencion`:
1. **`evidencia_original`** → para las evidencias originales de reportes con `decision_final_en < now() - dias` y `purgado_en is null`: emite `retencion_solicitada`, ejecuta `net.http_delete(url := vault('supabase_url') || '/storage/v1/object/' || bucket || '/' || ruta_storage, headers := {Authorization: Bearer vault('service_role_key')})` y guarda el `request_id` en `evidencias.purga_request_id`.
2. **`pii_perfil`** → `perfiles.alias := null, anonimizado_en := now()` para perfiles sin reportes abiertos desde hace más de `dias`; emite `retencion_datos_anonimizados`.
3. **`auditoria_ip_ua`** → pone `ip` y `user_agent` a null a los 90 días y hace DELETE de las filas a los 365.
4. **`expediente`** → `reportes.estado := 'purgado'`, borra `contexto_reporte`, anula `vehiculos_reporte.placa` y `descripcion_ciudadano`, **anonimiza `decisiones.motivo` poniéndolo a null** (INC-22) y **redondea `ubicacion` a 3 decimales** (≈100 m de resolución); emite `reporte_purgado`. **Los hashes y la cadena permanecen intactos.** La anonimización del motivo es la única escritura que la retención hace sobre `decisiones`, una tabla por lo demás append-only: se ejecuta como owner `postgres`, que es quien puede saltar el `REVOKE UPDATE`. Su razón es que `motivo` son hasta 2000 caracteres de texto libre escritos por una persona, que pueden contener datos identificables de terceros y que hoy sobrevivirían indefinidamente pese a L07; el `hash_motivo` ya grabado en `custodia_eventos(decision_registrada)` conserva la prueba de integridad del «por qué» sin conservar el dato. El resto de la fila —`accion`, `validador_id`, `codigo_confirmado`, `categoria_motivo`, `creado_en`— **no se toca**: la responsabilidad del acto administrativo (L21, L22) sigue siendo trazable.
5. **`reporte_descartado`** → lo mismo que `expediente`, pero para los reportes `descartado` a los 30 días.
6. **Huérfanos de Storage** → borra los objetos de `evidencias-originales` con más de 24 h que no tienen fila en `evidencias` (los que dejó un `crear_reporte` abortado).
7. Devuelve un `jsonb` con el recuento de lo hecho por política.

**Errores que lanza**: los de `pg_net` si Vault no tiene los secretos. · **Casos borde**: con `p_simular := true` **no llama a `pg_net`**, lo que hace la función testeable sin red (C13-E1). El borrado en Storage es asíncrono: esta función solo lo **solicita**; quien lo cierra es `reconciliar_retencion()`. Tras purgar, `verificar_cadena()` debe seguir devolviendo `integra = true`: es la prueba de que la retención no rompe la prueba.

### 5.24 `reconciliar_retencion()`

**Tipo**: función invocable en la práctica solo como job · **Seguridad**: SECURITY DEFINER, owner `postgres`; solo `pg_cron` · **Cubre**: L06; C13-E1
**Llamada por**: el job `retencion_reconciliar` cada 10 minutos · **Tablas que toca**: lee `net._http_response`; escribe `evidencias.purgado_en` y `custodia_eventos`

**Qué hace**:
1. Lee `net._http_response` buscando los `purga_request_id` que siguen pendientes en `evidencias`.
2. Si el status es **200 o 404** (borrado, o ya no estaba): fija `evidencias.purgado_en := now()` y emite `retencion_evidencia_borrada` con payload `{evidencia_id, sha256, status}` — **el hash del archivo sobrevive al archivo**, que es justamente lo que permite seguir verificando el expediente después de la purga.
3. Cualquier otro status: deja la solicitud pendiente y se reintenta al día siguiente.

**Errores que lanza**: ninguno propio. · **Casos borde**: `net._http_response` tiene su propia retención en Supabase; si la respuesta ya expiró, la solicitud queda pendiente indefinidamente y se vuelve a intentar el borrado en la siguiente corrida de `ejecutar_retencion()` (el DELETE de un objeto inexistente devuelve 404, que también cierra el ciclo).

### 5.25 `vault_secreto(p_nombre text)`

**Tipo**: función invocable · **Seguridad**: SECURITY DEFINER, owner `postgres`, `EXECUTE` concedido **solo a `postgres`** · **Cubre**: P5 (secretos fuera de migraciones); sostiene C13-E1 y C17-E2
**Llamada por**: `ejecutar_retencion()` y cualquier otra función que necesite llamar a `pg_net` · **Tablas que toca**: lee `vault.decrypted_secrets`

**Qué hace**:
1. Devuelve el valor descifrado del secreto `p_nombre` guardado en Supabase Vault.
2. Los secretos previstos son `service_role_key` y `supabase_url`.
3. Existe precisamente para que **ningún archivo de migración contenga una credencial**: las migraciones referencian el nombre del secreto, nunca su valor, y el repositorio puede publicarse.

**Errores que lanza**: error si el secreto no existe en Vault. · **Casos borde**: en un entorno local recién levantado los secretos no están cargados, por lo que los tests de retención deben usar `ejecutar_retencion(p_simular := true)`, que no llega a llamar a esta función.

### 5.26 Job `retencion_diaria` — `pg_cron`, `15 3 * * *`

**Tipo**: job programado · **Seguridad**: corre como `postgres`, que es el único con `EXECUTE` sobre la función · **Cubre**: L06; C13-E1, C13-E2, C13-E3
**Llamada por**: `pg_cron` · **Tablas que toca**: las de `ejecutar_retencion()`

**Qué hace**:
1. Ejecuta `ejecutar_retencion()` todos los días a las 03:15.
2. Se registra de forma **idempotente**: la migración hace `cron.unschedule` si el job ya existe antes de `cron.schedule`, para que reaplicar la migración no cree duplicados.

**Errores que lanza**: los de la función; quedan en `cron.job_run_details`. · **Casos borde**: el horario del job se interpreta en la zona del servidor (UTC en Supabase), no en `America/Bogota`; C13-E3 solo exige que los cuatro jobs existan en `cron.job`.

### 5.27 Job `retencion_reconciliar` — `pg_cron`, `*/10 * * * *`

**Tipo**: job programado · **Seguridad**: corre como `postgres` · **Cubre**: L06; C13-E1
**Llamada por**: `pg_cron` · **Tablas que toca**: las de `reconciliar_retencion()`

**Qué hace**:
1. Ejecuta `reconciliar_retencion()` cada 10 minutos.
2. Cierra el ciclo asíncrono entre la solicitud de borrado (`pg_net`) y la marca `purgado_en` en la fila.

**Errores que lanza**: los de la función. · **Casos borde**: se registra con la misma pauta idempotente `unschedule` + `schedule`.

### 5.28 Job `sellos_pendientes` — `pg_cron`, `*/30 * * * *`

**Tipo**: job programado · **Seguridad**: corre como `postgres` · **Cubre**: L10; C07-E2
**Llamada por**: `pg_cron` · **Tablas que toca**: lee `sellos_tiempo`; escribe en la cola `pgmq` `sellos`

**Qué hace**:
1. Busca cada fila de `sellos_tiempo` con `estado = 'pendiente'` y más de 30 minutos de antigüedad.
2. Hace `pgmq.send('sellos', …)` por cada una, para que el worker retome la solicitud ante el proveedor (OpenTimestamps o RFC 3161).
3. El worker es quien pasa el sello a `confirmado` con su `prueba`, o a `fallido`.

**Errores que lanza**: los de `pgmq.send`. · **Casos borde**: es un job de reintento, no de creación: los sellos nacen desde el worker o la API. C07-E2 solo exige que el job exista en `cron.job`.

### 5.29 Job `ping_actividad` — `pg_cron`, `0 */6 * * *`

**Tipo**: job programado · **Seguridad**: corre como `postgres` · **Cubre**: S7 (riesgo de pausa por inactividad del proyecto Supabase)
**Llamada por**: `pg_cron` · **Tablas que toca**: `auditoria_log`

**Qué hace**:
1. Cada 6 horas ejecuta `insert into auditoria_log(actor_tipo='sistema', accion='sistema.ping')`.
2. Genera actividad de escritura periódica para reducir el riesgo de que el proyecto se pause por inactividad.

**Errores que lanza**: ninguno. · **Casos borde**: **no es una garantía formal** — la actividad interna de `pg_cron` puede no contar como uso del proyecto para el proveedor; por eso el HANDOVER exige además una visita semanal manual al dashboard. Sus filas se acumulan en `auditoria_log` y las limpia la política `auditoria_ip_ua` a los 365 días.


## 6. Storage (L05 L07 L08 · S1 S2 S3 · T9-A)

**Propósito de la sección**: definir los tres depósitos de archivos del sistema, qué guarda cada uno, con qué límites y quién puede tocarlos, de modo que el original de una foto sea un objeto WORM (write once, read many) cuya huella `sha256_servidor` siga siendo válida para siempre.

### 6.0 Declaración y captura en migraciones

| aspecto | valor | descripción |
|---|---|---|
| declaración local | `supabase/config.toml`, bloque `[storage.buckets.<nombre>]` | crea los buckets al levantar el stack local con `supabase start` / `supabase db reset`, sin tocar el remoto |
| declaración remota | migración `20260904001200_storage.sql` con `insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) … on conflict (id) do update` | los buckets llegan a producción por migración versionada y no por consola; el `on conflict do update` la hace idempotente (re-aplicarla ajusta límites sin duplicar el bucket) |
| políticas | escritas a mano en la misma `20260904001200_storage.sql`; **no** se generan con `db pull --schema storage` | `db pull` sobre el esquema `storage` arrastra objetos propiedad de Supabase que no son nuestros; escribirlas a mano deja la migración legible y revisable |
| verificación | test `09_storage_politicas.sql` | comprueba que las políticas existen con los nombres exactos y que se comportan como dicen las tablas de §6.4 |
| derivación de `<ext>` | se calcula desde el MIME del objeto subido | evita confiar en el nombre de archivo del cliente (`.jpg` con contenido arbitrario) |
| límite de captura del cliente | `configuraciones('limites_captura')`: ≤ 2048 px de lado mayor y ≤ 1 572 864 B | la PWA reduce ANTES de subir; el original es exactamente el archivo subido, y `sha256_servidor` cubre esos bytes, no una versión recomprimida por el servidor |

### 6.1 Bucket `evidencias-originales`

**Propósito**: custodiar el archivo tal como salió del dispositivo, sin reprocesar, para que la huella calculada al ingresar sea la huella de la evidencia durante toda su vida.
**Cubre**: L08 (inmutabilidad + huella al ingresar) · MUST · escenarios C06-E1, C06-E2, C12-E3 · L07 (minimización, por el límite de tamaño) · MUST.

| propiedad | valor | descripción |
|---|---|---|
| público | no | el bucket no sirve objetos por URL pública; toda lectura pasa por una URL firmada emitida por la API tras registrar el acceso |
| tamaño máx. objeto | 1 572 864 B (1,5 MiB) | tope duro en el bucket que respalda el límite que ya aplica la PWA; corta subidas de imágenes sin reducir y acota el consumo del free tier |
| MIME permitidos | `image/jpeg`, `image/png`, `image/webp`, `image/heic` | solo formatos de foto; `heic` porque es el formato nativo de cámara de iOS |
| contenido | original tal como lo sube el dispositivo (WORM) | no se recomprime, no se rota, no se limpia EXIF en el objeto: el saneamiento vive en `evidencias.exif_saneado`, no en el archivo |
| estructura de carpetas | `<auth.uid()>/<reporte_id>/<evidencia_id>.<ext>` | segmento 1 = uid del autor (lo verifica la política de INSERT); segmento 2 = reporte al que pertenece; nombre = id de la fila `evidencias`, para que objeto y fila se correspondan 1:1 |

### 6.2 Bucket `evidencias-derivadas`

**Propósito**: guardar lo que el ciudadano y el validador sí pueden ver: la versión con rostros y placas de terceros difuminados y la miniatura de la interfaz.
**Cubre**: L05 (redacción de datos personales) · MUST · escenario C13-E3 · L18 (retroalimentación al ciudadano) · MUST · escenario C14-E1.

| propiedad | valor | descripción |
|---|---|---|
| público | no | igual que originales: sin acceso anónimo por URL directa |
| tamaño máx. objeto | 2 097 152 B (2 MiB) | mayor que el original porque la redacción y el reencode pueden crecer respecto del JPEG de cámara |
| MIME permitidos | `image/jpeg`, `image/webp` | solo los dos formatos que produce el worker; no hay `heic` ni `png` porque nada los genera |
| contenido | redactada (EgoBlur) y miniatura, generadas por el worker | son artefactos **recomputables**: si se pierden, se regeneran desde el original; por eso no son WORM |
| estructura de carpetas | `<autor_uid>/<reporte_id>/<evidencia_id>_redactada.<ext>` · `…_miniatura.webp` | el primer segmento repite el uid del autor para que la política de lectura del ciudadano sea la misma comparación de carpeta que en originales |

### 6.3 Bucket `dataset`

**Propósito**: alojar el conjunto de imágenes de prueba con verdad conocida (*ground truth*) con el que se calculan las métricas de aceptación.
**Cubre**: métricas de detección de fraude y precisión de clasificación · MUST · escenario C16-E1 (vistas `v_metricas_*`, test `13`).

| propiedad | valor | descripción |
|---|---|---|
| público | no | el dataset no se publica; es material interno de evaluación |
| tamaño máx. objeto | 5 242 880 B (5 MiB) | más holgado porque el dataset puede incluir imágenes a resolución original para probar detección de recaptura y splicing |
| MIME permitidos | `image/jpeg`, `image/png`, `image/webp` | formatos de las fuentes públicas de dataset |
| contenido | dataset de prueba (ground truth) | pareado con la tabla `dataset_muestras`, que guarda la categoría esperada de cada muestra |
| estructura de carpetas | `<categoria>/<sha256>.<ext>` | primer segmento = categoría de verdad (permite contar por categoría); nombre = sha256 del contenido, lo que deduplica por construcción |

### 6.4 Políticas sobre `storage.objects`

| convención de las tablas siguientes | significado |
|---|---|
| RLS de base | `storage.objects` ya tiene RLS habilitado por Supabase; no hace falta activarla |
| nombre de política | es el nombre **exacto** que crea `20260904001200_storage.sql` y que verifica `policies_are(...)` en el test `09_storage_politicas.sql` |
| `(ninguna)` | **no se crea política** para esa combinación de bucket, operación y rol; sin política, RLS deniega. La ausencia es la regla, no un olvido |

**`evidencias-originales`**

| política | operación | rol | condición | qué permite exactamente |
|---|---|---|---|---|
| `originales_insert_propia_carpeta` | INSERT | `authenticated` (incluye anónimos de Auth) | `bucket_id = 'evidencias-originales' and (storage.foldername(name))[1] = auth.uid()::text and array_length(storage.foldername(name),1) = 2` | subir un objeto nuevo **solo** dentro de la propia carpeta de usuario y **solo** con exactamente dos niveles de carpeta (`<uid>/<reporte_id>/`); impide escribir en la carpeta de otro y impide inventar rutas más profundas o más planas. **Por D11 (INC-02) el segundo segmento *es* el `reportes.id`**: el cliente genera el uuid v4 antes de subir y lo pasa después como `p_reporte_id` a `crear_reporte()`, que valida que cada `ruta_storage` empiece por `auth.uid()/p_reporte_id/`. La política sola no puede comprobarlo (cuando se sube, la fila del reporte todavía no existe): comprueba la carpeta y la profundidad, y la RPC cierra la igualdad. Antes de D11 el segundo segmento era un id arbitrario del cliente que nunca coincidía con el `reportes.id` que generaba el servidor |
| (ninguna) | SELECT | `anon`, `authenticated`, `qtpillo_worker` | — | nadie lee el original con su propio token; la lectura ocurre por URL firmada que emite la API con `service_role` **después** de `registrar_acceso_evidencia()`, de modo que todo acceso queda registrado antes de existir el enlace |
| (ninguna) | UPDATE | `anon`, `authenticated`, `qtpillo_worker` | — | sin UPDATE no hay *upsert*: una segunda subida al mismo nombre falla en lugar de reemplazar el original (esto es lo que hace efectivo el WORM y cierra S1) |
| (ninguna) | DELETE | `anon`, `authenticated`, `qtpillo_worker` | — | ningún rol de aplicación borra evidencia; el único borrado legítimo es el de `ejecutar_retencion()` ejecutado con `service_role` |

**`evidencias-derivadas`**

| política | operación | rol | condición | qué permite exactamente |
|---|---|---|---|---|
| `derivadas_select_autor` | SELECT | `authenticated` | `(storage.foldername(name))[1] = auth.uid()::text` | el ciudadano ve la versión redactada y la miniatura **de sus propios** reportes, y solo esas |
| `derivadas_select_validador` | SELECT | `authenticated` | `(select app_es_validador())` | el backoffice ve las derivadas de cualquier reporte con el JWT del validador, sin pasar por la API |
| (ninguna) | INSERT / UPDATE / DELETE | `anon`, `authenticated` | — | ningún cliente escribe derivadas; las produce el worker con `service_role`, y se permite sobrescribirlas porque son recomputables (no son WORM) |

**`dataset`**

| política | operación | rol | condición | qué permite exactamente |
|---|---|---|---|---|
| (ninguna) | SELECT / INSERT / UPDATE / DELETE | `anon`, `authenticated` | — | el bucket es invisible para cualquier cliente; solo lo tocan el worker y los scripts de evaluación con `service_role` |

### 6.5 Quién hace qué sobre Storage

| quién | puede hacer | sobre qué bucket | cómo |
|---|---|---|---|
| Ciudadano (PWA) | subir el original | `evidencias-originales` | INSERT con su propio JWT dentro de `<su uid>/<reporte_id>/`; es el **único** actor que sube originales |
| Ciudadano (PWA) | ver su redactada y su miniatura | `evidencias-derivadas` | SELECT con su JWT vía `derivadas_select_autor` |
| Validador / administrador (backoffice) | ver derivadas de cualquier reporte | `evidencias-derivadas` | SELECT con su JWT vía `derivadas_select_validador`; esas lecturas se registran en `auditoria_log` desde la app, **no** en la cadena de custodia (límite conocido, GAP 🟡 de §12.2) |
| API FastAPI (`services/api`) | generar URLs firmadas de lectura | `evidencias-originales` (TTL 60 s) y `evidencias-derivadas` (TTL 300 s) | con `service_role` y **solo después** de `registrar_acceso_evidencia()`, que emite el evento `evidencia_accedida`; el TTL corto del original limita la ventana en que el enlace sirve si se filtra |
| Worker (`services/worker`) | leer originales | `evidencias-originales` | con `service_role`; el rastro de ese acceso es el evento `evidencia_verificada` que emite la etapa `integridad` del pipeline |
| Worker (`services/worker`) | escribir redactadas, miniaturas y muestras | `evidencias-derivadas`, `dataset` | con `service_role`; puede sobrescribir porque el contenido es regenerable |
| `ejecutar_retencion()` (pg_cron) | borrar originales vencidos | `evidencias-originales` | con `service_role` vía `pg_net`; es el **único** borrado permitido, y deja el evento `retencion_evidencia_borrada` conservando el `sha256` para que la cadena siga verificable |
| Nadie | sobrescribir o borrar un original desde el cliente | `evidencias-originales` | no existen políticas de UPDATE ni DELETE para `anon`, `authenticated` ni `qtpillo_worker`; sin política, RLS deniega, así que la prohibición no depende de que la aplicación se porte bien |

**Uso de `service_role` sobre Storage (lista exhaustiva)**

| # | uso permitido | por qué es la única forma |
|---|---|---|
| 1 | borrado de originales por retención | ningún rol de aplicación tiene DELETE; la política de retención es la única causa legítima de borrado |
| 2 | firma de URLs de lectura, siempre después de `registrar_acceso_evidencia()` | no hay SELECT sobre originales para roles de cliente; firmar antes del evento rompería la trazabilidad del acceso |
| 3 | escritura de derivadas y de dataset por el worker | no hay INSERT/UPDATE para `authenticated` en esos buckets |
| 4 | lectura de originales por el worker | el worker necesita los bytes para calcular hashes, embeddings y redacción |
| — | **prohibido**: subir, sobrescribir o borrar originales fuera de retención; ejecutar `service_role` desde cualquier cliente | ver el contrato duro de §11.3 |

## 7. Matriz RLS resumida (rol × tabla × operación)

**Propósito de la sección**: dar en una sola vista qué puede hacer cada rol sobre cada una de las 29 tablas del modelo, para que cualquier política escrita en `20260904001000_rls.sql` se pueda contrastar contra una fila de esta tabla y el test `07_rls_roles.sql` tenga una lista cerrada que recorrer.

### 7.1 Leyenda

| símbolo | significado | descripción |
|---|---|---|
| `S` | SELECT | puede leer filas de la tabla |
| `I` | INSERT | puede insertar filas |
| `U` | UPDATE | puede actualizar filas |
| `D` | DELETE | puede borrar filas |
| `p` | solo filas propias | limitado por autor (`autor_id = auth.uid()`) o por perfil (`id = auth.uid()`) |
| `f` | solo vía función/trigger `SECURITY DEFINER` | no hay acceso directo a la tabla; el acceso ocurre dentro de una función controlada |
| `c` | columnas restringidas | solo algunas columnas, según el detalle de §3 |
| `—` | sin acceso | no existe política para ese rol y esa operación; RLS deniega |

| rol | quién es | descripción |
|---|---|---|
| `anon` | visitante sin sesión | solo puede lo que se exponga deliberadamente (catálogos públicos y verificación pública de expediente) |
| `C` | ciudadano | usuario autenticado; **incluye los anónimos de Auth** salvo donde se marque `¬anon` |
| `V` | validador | agente del backoffice que decide sobre los reportes |
| `A` | administrador | gestiona catálogos, configuración, roles y clientes de integración |
| `W` | `qtpillo_worker` | rol de base de datos del worker de inferencia (`LOGIN`, `nobypassrls`) |

### 7.2 Matriz por tabla

| # | tabla | anon | C (ciudadano) | V (validador) | A (administrador) | W (`qtpillo_worker`) | observación |
|---|---|---|---|---|---|---|---|
| 1 | `perfiles` | — | S p · U p,c | S | S · U | — | el ciudadano solo cambia su `alias`; `rol` lo mueve únicamente A, y el trigger `trg_perfiles_rol` bloquea la autopromoción (C01-E2) |
| 2 | `avisos_legales` | S | S | S | S · I · U c | S | público a propósito: el aviso debe poder leerse antes de iniciar sesión para dar consentimiento informado (L04) |
| 3 | `infracciones` | S | S | S | S · I · U | S | catálogo normativo de lectura universal; sostiene el debido proceso (L03/L14) |
| 4 | `infraccion_literales` | S | S | S | S · I · U | S | idem; es el destino de la FK compuesta `(codigo_infraccion, literal)` (C03-E2) |
| 5 | `parametros_anuales` | S | S | S | S · I · U | S | SMMLV/SMLDV del año; base del cálculo de `valores_comparendo` |
| 6 | `valores_comparendo` | S | S | S | S · I · U | S | montos por infracción y año; se muestran al ciudadano y al validador |
| 7 | `ciudades` | S | S | S | S · I · U | S | incluye el polígono `limite` usado por el geofence de `reportes_antes_insert` |
| 8 | `reglas_pico_placa` | S | S | S | S · I · U | S | consultable en abierto para que la restricción aplicada sea auditable por cualquiera |
| 9 | `dias_no_habiles` | S | S | S | S · I · U | S | calendario que el motor de reglas usa para no aplicar pico y placa en festivos |
| 10 | `modelos_ia` | S | S | S | S · I · U | S | ficha de cada modelo y su licencia; su publicidad es parte de la explicabilidad (L16) |
| 11 | `configuraciones` | — | S ¬anon | S | S · I · U c | S | pesos y umbrales quedan ocultos al usuario anónimo de Auth para no facilitar el ajuste adversarial (L23, C01-E3); A solo puede tocar `vigente_hasta` de una versión ya publicada |
| 12 | `politicas_retencion` | — | S ¬anon | S | S · I · U | S | **fila separada de `configuraciones` por INC-13**: aquí el `U` de A es **pleno**, sin restricción de columnas, porque la tabla no tiene trigger de inmutabilidad y §12 la declara editable sin migración; los plazos son [DEFAULT] pendientes de confirmación jurídica y ajustarlos no puede exigir un despliegue |
| 13 | `reportes` | — | S p · I f (`crear_reporte`) | S | S | S · U c | el ciudadano nunca inserta directamente: pasa por la RPC, que fija `recibido_en` con la hora del servidor y `autor_id = auth.uid()` (L10, C06-E1); nadie cambia `estado` por UPDATE libre (C11-E2). **Por INC-15 se elimina el UPDATE directo de `A` sobre `estado`** (antes `U c (devolver)`): la transición `error_analisis → devuelto` la hace `decisiones_aplicar`, que es SECURITY DEFINER, así que A escribe una fila en `decisiones`, no en `reportes` |
| 14 | `evidencias` | — | S p · I f | S | S | S · I c · U c | el trigger `evidencias_write_once` congela `sha256_servidor`, `ruta_storage` y `tamano_bytes`; W solo puede escribir columnas de pipeline (`phash`, `detecciones`, derivadas) (C06-E2). **`purga_request_id` (columna añadida por INC-03) queda fuera del `U c` de W**: solo la escriben `ejecutar_retencion()` y `reconciliar_retencion()`, SECURITY DEFINER con owner `postgres`; ningún rol de la matriz la actualiza directamente |
| 15 | `sellos_tiempo` | — | S p | S | S | S · I · U | el ciudadano ve que su evidencia fue sellada; solo W solicita y confirma sellos OpenTimestamps |
| 16 | `analisis` | — | S p,c (vista `v_mis_reportes`) | S | S · I (devolver) | S · U | A inserta una versión nueva de análisis solo al **devolver** un reporte; W mueve los estados de la corrida |
| 17 | `analisis_etapas` | — | — | S | S | S · I · U | invisible para el ciudadano: es telemetría interna del pipeline (latencias p50/p95, C08-E1) |
| 18 | `senales_antifraude` | — | — | S | S | S · I | **el ciudadano no lee esta tabla (D12, INC-06/INC-47)**: el desglose señal por señal *es* el score — la suma de `contribucion` lo reproduce —, así que concederle `S p` aquí anulaba en la práctica la decisión de no mostrárselo, y por PostgREST le habría bastado una consulta directa para calibrar falsificaciones por ensayo y error. El score card es superficie de backoffice (V/A); la única superficie del ciudadano sobre su expediente es `v_mis_reportes` (§3.7.8). `I` sin `U` fija que una señal registrada no se reescribe |
| 19 | `scores` | — | — | S | S | S · I | **el ciudadano no lee esta tabla (D12, INC-06/INC-47)**: ni el score ni sus señales son legibles por el autor, ni por tabla ni por vista — revocar la lectura de la vista sin revocarla en la tabla dejaba el número accesible por PostgREST. Su retroalimentación (L18) es `estado` a través de `v_mis_reportes`. Append-only: un score nuevo es una fila nueva, y `reportes.score_vigente_id` apunta a la vigente |
| 20 | `clasificaciones` | — | S p,c (≥ `en_revision`) | S | S | S · I | el ciudadano no ve la clasificación de la IA hasta que el reporte llega a `en_revision`, para no anticipar un resultado aún no validado |
| 21 | `vehiculos_reporte` | — | S p,c (sin `runt_snapshot`) | S | S | S · I · U | el `runt_snapshot` queda fuera del alcance del ciudadano por minimización (L07, C10-E3) |
| 22 | `contexto_reporte` | — | S p | S | S | S · I · U | 1:1 con el reporte (PK = `reporte_id`); W puede recomputar clima/astral/OSM (C09-E3) |
| 23 | `evidencia_embeddings` | — | — | S | S | S · I | los vectores no se exponen al ciudadano: son la superficie de ataque de la búsqueda de duplicados |
| 24 | `decisiones` | — | S p,c | S · I (`validador_id = auth.uid()`) | S · I (`validador_id = auth.uid()`) | — | **la condición aplica también a A (INC-21)**: validador y administrador solo pueden firmar decisiones a su propio nombre. El trigger valida rol de validación y no-autoría, pero no cubre la suplantación entre validadores; sin esta condición un administrador podría insertar una decisión a nombre de otro, y L22/C11-E1 exigen que el «quién» sea quien realmente decidió. W **no aparece**: ninguna IA decide |
| 25 | `custodia_eventos` | f (`verificar_expediente`) | S p | S | S | S · I f | anon la alcanza solo a través de la función de verificación pública, que no devuelve PII; nadie hace UPDATE ni DELETE (REVOKE + `custodia_inmutable`, C12-E2) |
| 26 | `auditoria_log` | f (verify) | I ¬anon (propias) | S (con `reporte_id`) · I | S · I | I | append-only para todos: se escribe, no se lee ni se corrige; V solo lee lo asociado a un reporte, no la actividad global |
| 27 | `claves_firma` | S | S | S | S · I · U c | S | la clave **pública** Ed25519 es deliberadamente pública: sin ella nadie podría verificar la firma de los eventos |
| 28 | `dataset_muestras` | — | — | S | S · I · U · D | S · I · U | única tabla con DELETE para un rol de aplicación, porque es material de evaluación, no expediente |
| 29 | `clientes_integracion` | — | — | — | S · I · U | f (`autenticar_cliente_integracion`) | invisible incluso para V; W jamás lee `api_key_hash` directamente, solo compara dentro de la función (C15-E1, C15-E2) |

### 7.3 Objetos no-tabla cubiertos por la misma matriz

| objeto | anon | C | V | A | W | observación |
|---|---|---|---|---|---|---|
| vistas `v_metricas_*`, `v_latencias_etapas`, `v_integridad_cadena`, `v_trazabilidad` | — | — | S | S | S | **redacción unificada por INC-41**: se declaran `security_invoker = true` y se les concede `grant select` a **V, A y W** — el worker las lee para autoevaluar sus corridas, y ese acceso es legítimo. La prosa de §3.7.3-§3.7.7 («acceso V/A») describía solo a los consumidores humanos; el contrato efectivo es este, y contra este se escribe `07_rls_roles.sql`. Heredan la RLS de las tablas base |
| vista `v_mis_reportes` | — | S p | S | S | — | la única superficie de lectura del ciudadano sobre su expediente (L18, C14-E1); no expone `runt_snapshot` ni, desde D12 (INC-06), la columna `score`: quedan 10 columnas. **Compatible con revocar `scores` y `senales_antifraude` al ciudadano (INC-47)**: siendo `security_invoker = true` la vista corre con los permisos del llamante, pero sus 10 columnas salen únicamente de `reportes`, `analisis` y `decisiones` (§3.7.8), de modo que ninguna de las dos tablas revocadas participa ya de su definición |
| `storage.objects` de `evidencias-originales` | — | I p | — | — | — | subir sí, leer no: coincide con las políticas de §6.4 |
| `storage.objects` de `evidencias-derivadas` | — | S p | S | S | — | el worker escribe aquí con `service_role`, no con RLS |
| colas `pgmq.q_analisis`, `q_sellos`, `q_retencion` | — | — | — | — | send/read/archive | se controlan con `grant`, no con RLS: pgmq no es una tabla de negocio |

### 7.4 Principios transversales

| principio | regla | cómo se verifica |
|---|---|---|
| Deny-by-default | `revoke all … from anon, authenticated` en `20260904001100_grants.sql` y después grants mínimos por tabla y columna: lo que no está concedido, no existe | `07_rls_roles.sql` prueba `is_empty`/`throws_ok` por cada par (tabla, rol) de §7.2; `get_advisors` no debe reportar tablas sin RLS |
| Sin DELETE en el núcleo | ningún rol de aplicación tiene DELETE en ninguna tabla del núcleo; el olvido se implementa con `purgado_en` y anonimización, no con borrado de filas | `07_rls_roles.sql` (`throws_ok` en DELETE) y `10_colas_jobs.sql` (retención deja filas y cadena intactas, C13-E2) |
| `service_role` fuera de los flujos de cliente | no aparece en la matriz porque salta RLS por diseño; sus usos están enumerados y cerrados en §6.5 y prohibidos explícitamente en §11.3 | revisión de código + el contrato duro de §11.3; ninguna clave `service_role` se embarca en la PWA, el backoffice ni el MCP |
| `postgres` (owner) solo para migraciones y `pg_cron` | el owner nunca es la identidad de una petición de usuario | `01_estructura.sql` comprueba la existencia y atributos de `qtpillo_worker` (`nobypassrls`); los jobs de `cron.job` son los cuatro esperados |
| RLS habilitada en todas las tablas | `enable row level security` en las 29 tablas de §7.2 | `07_rls_roles.sql` y advisors de Supabase |
| RLS **forzada** donde el owner no debe saltarla | `force row level security` en `custodia_eventos`, `decisiones` y `evidencias` | `06_custodia_cadena.sql` y `08_decisiones.sql`: son las tres tablas cuya integridad sostiene el valor probatorio del expediente |

## 8. Seeds normativos (migraciones de datos idempotentes, lotes 10-13)

**Propósito de la sección**: fijar qué filas de catálogo normativo se crean por migración (no por `seed.sql`), con qué valores exactos, de qué fuente salen y cuáles quedan marcadas como **no verificadas** a la espera de cotejo con el texto oficial.

### 8.0 Reglas del seeding

| regla | contenido | por qué |
|---|---|---|
| Dónde viven los catálogos (T8-B, D5) | `insert … on conflict (pk) do update set …` dentro de `supabase/migrations/` | los catálogos normativos deben llegar a producción con `db push`; `seed.sql` no se ejecuta en el remoto |
| Qué vive en `supabase/seed.sql` | SOLO datos demo (usuarios de prueba, 1 reporte con 1 evidencia y su cadena) | sirve al `db reset` local; nunca se aplica con `db push --include-seed` |
| Procedencia obligatoria | toda fila normativa lleva `fuente_normativa` y `verificado` | permite distinguir "esto lo dice la norma" de "esto lo pusimos como marcador" |
| Ningún `fuente_normativa` en `null` (INC-08/09) | `fuente_normativa` es `not null` en los **cinco** catálogos normativos — `infracciones`, `infraccion_literales`, `valores_comparendo`, `reglas_pico_placa` y `dias_no_habiles` —, así que la deuda de cotejo se siembra con el marcador `'PENDIENTE: …'`, nunca con `null` | un `null` no se distingue de un olvido de carga; un `PENDIENTE:` es consultable (`where fuente_normativa like 'PENDIENTE:%'`) y verificable por test (C04-E2). Alcanza a los literales de C.02 y C.14 y a los festivos de cálculo litúrgico |
| Cuándo se pone `verificado = true` | únicamente tras cotejar el **texto oficial** (no la prensa, no el roadmap, no este documento) | es lo que sostiene el debido proceso (L03) frente a una impugnación |
| Idempotencia | re-ejecutar cualquiera de las 4 migraciones de datos no duplica filas ni cambia valores | escenario C03-E3, test `12_seeds_normativos.sql` |

### 8.1 `20260904002000_datos_parametros_2026.sql` — parámetros, aviso legal y retención

**`parametros_anuales`**

| clave | valores principales | descripción | fuente normativa · verificado |
|---|---|---|---|
| `anio = 2026` | `smmlv = 1 750 905,00` · `valor_smldv = 58 363,50` (columna generada) · `vigente_desde = 2026-01-01` | salario mínimo mensual y su duodécima parte diaria; `valor_smldv` (nombre fijado por INC-07: son **pesos por día**) es columna generada `round(smmlv/30, 2)` y es el multiplicador de todos los valores de comparendo del año | Decreto 1469 de 2025; Decreto 0159 del 19-feb-2026 (ratificación transitoria) · **verificado = true** (aritmética verificable: 1 750 905 / 30 = 58 363,50) |

**`avisos_legales`**

| clave | valores principales | descripción | fuente normativa · verificado |
|---|---|---|---|
| `version = '2026-09-v1'` | contenido del aviso · `sha256` (columna generada) · `vigente_hasta = null` | texto de tratamiento de datos que el ciudadano acepta antes de reportar; el `sha256` es lo que `crear_reporte` compara contra `p_consentimiento_hash` para probar **qué texto exacto** se aceptó (C02-E1/E2) | Ley 1581/2012 + Decreto 1377/2013; **redacción propia del equipo** · verificado por revisión interna (el texto es nuestro, la base legal es la citada) |

**`politicas_retencion`**

| clave | valores principales | descripción | fuente normativa · verificado |
|---|---|---|---|
| `evidencia_original` | tipo `objeto Storage original` · `dias = 90` · desde `decision_final` · acción `borrar_objeto` | a los 90 días de la decisión final se borra el archivo original del bucket; la fila de `evidencias` y su `sha256` permanecen para que la cadena siga verificable | Ley 1581/2012 art. 4 lit. g (finalidad/temporalidad) · **[DEFAULT: a confirmar por el equipo]** |
| `expediente` | tipo `reporte + derivados + contexto + placa + **motivo de la decisión**` · `dias = 365` · desde `decision_final` · acción `purgar_reporte` | al año se anula el contenido identificable del expediente (placa, descripción, contexto), dejando el esqueleto y la cadena. **Por INC-22 la purga incluye `decisiones.motivo`, que pasa a `null`, conservando `hash_motivo` en la cadena de custodia**: el motivo es texto libre de hasta 2000 caracteres escrito por una persona, puede contener datos identificables de terceros (nombres, direcciones, matrículas ajenas) y hasta ahora sobrevivía indefinidamente pese a L07 y pese a que la propia política dice 365 días. El hash ya está en `custodia_eventos`, así que anular el texto **conserva la prueba de qué se escribió sin conservar el dato**: el debido proceso (L03) se sostiene con el hash y con `categoria_motivo`, que es un enum sin PII. El paso concreto se añade en `ejecutar_retencion()` (§5.23) | idem + caducidad del comparendo (Ley 769/2002 art. 161) · **[DEFAULT]** |
| `pii_perfil` | tipo `alias del perfil` · `dias = 30` · desde `ultimo_reporte_cerrado` · acción `anonimizar` | 30 días después de cerrar su último reporte, el alias del perfil se pone a null y se marca `anonimizado_en` | Ley 1581/2012 · **[DEFAULT]** |
| `auditoria_ip_ua_anonimizar` | tipo `ip / user_agent de auditoria_log` · `dias = 90` · desde `creado` · acción `anonimizar` | a los 90 días se vacían `ip` y `user_agent` de la fila de auditoría, que sigue existiendo con su acción y su actor | Ley 1581/2012 · **[DEFAULT]** |
| `auditoria_ip_ua_borrar` | tipo `filas de auditoria_log` · `dias = 365` · desde `creado` · acción `borrar_filas` | a los 365 días se borra la fila completa | Ley 1581/2012 · **[DEFAULT]** |
| `reporte_descartado` | tipo `reportes en 'descartado'` · `dias = 30` · desde `estado_cambiado` · acción `purgar_reporte` | lo que el anti-fraude descartó no se conserva un año: se purga a los 30 días | minimización L07 · **[DEFAULT]** |

**Nota (INC-20): la tabla pasa de 5 a 6 filas.** `politicas_retencion` tiene una sola columna `dias` y una sola `accion`, así que la regla doble sobre `auditoria_log` («anonimizar a 90 días **y** borrar a 365») no cabe en una fila: o el valor `borrar_filas` del enum se quedaba sin fila que lo usara, o la tenía a costa de perder la de `anonimizar`, y en cualquiera de los dos casos **una de las dos mitades de L06 nunca se ejecutaba**. Se parte en `auditoria_ip_ua_anonimizar` y `auditoria_ip_ua_borrar`, con claves distintas. **No toca el esquema**: `ejecutar_retencion()` recorre las filas de la tabla, y dos filas se recorren igual que una. Todo recuento de esta tabla (§8.5, test `12_seeds_normativos.sql`) dice **6**.

### 8.2 `20260904002100_datos_infracciones.sql` — infracciones, literales y valores 2026

**`infracciones`** (5 filas)

| clave | valores principales | descripción | fuente normativa · verificado |
|---|---|---|---|
| `C.02` | Estacionar un vehículo en sitios prohibidos · categoría `C` · `cuantia_smldv = 15` · `inmoviliza = false` | la infracción central del reto; art. 131 lit. C.2 remite al art. 76, que enumera los sitios prohibidos → de ahí salen los literales a-m | Ley 769/2002 art. 131 lit. C.2; art. 76 · Res. 3027/2010 Min. Transporte (alcaldiabogota.gov.co Norma i=40067; SUIN 30038669) · **verificado = false** |
| `C.03` | Bloquear una calzada o intersección con un vehículo (salvo accidente) · categoría `C` · `cuantia_smldv = 15` · `inmoviliza = false` | obstrucción de vía; no tiene literales | art. 131 lit. C.3 · idem · **verificado = false** |
| `C.14` | Transitar por sitios restringidos o en horas prohibidas por la autoridad competente (pico y placa) | categoría `C` · `cuantia_smldv = 15` · `inmoviliza = true` — es la infracción que resuelve el motor determinístico de pico y placa contra `reglas_pico_placa` | art. 131 lit. C.14; art. 119 (facultad de restricción) · idem · **verificado = false** |
| `C.24` | Conducir motocicleta sin observar las normas del art. 94/96 (literal e: casco) · categoría `C` · `cuantia_smldv = 15` · `inmoviliza = true` | única con valores de medios electrónicos y descuentos sembrados, por ser la de mayor volumen esperado | art. 131 lit. C.24; art. 94 · idem · **verificado = false** |
| `B.03` | Transitar sin placas, o con placas ilegibles/adulteradas · categoría `B` · `cuantia_smldv = 8` · `inmoviliza = true` | única de categoría B; su cuantía distinta (8 SMLDV) es lo que prueba que el cálculo del valor no está cableado a 15 | art. 131 lit. B.3; art. 45 · idem · **verificado = false** |

**`infraccion_literales`**

| clave | valores principales | descripción | fuente normativa · verificado |
|---|---|---|---|
| `C.02` literales `a`-`m` (13 filas) | a: sobre andenes, zonas verdes o espacio público de peatones · b: vías arterias, autopistas, zonas de seguridad o dentro de un cruce · c: vías principales/colectoras con prohibición señalizada · d: puentes, viaductos, túneles, pasos bajos, estructuras elevadas o sus accesos · e: zonas de estacionamiento/parada de otro tipo de vehículos o para personas con discapacidad · f: carriles de transporte masivo sin autorización · g: ciclorrutas o carriles de bicicletas · h-m: según texto oficial | cada literal es un supuesto de hecho distinto: es lo que el VLM debe elegir y lo que el validador confirma; la FK compuesta `(codigo_infraccion, literal)` impide clasificar con un literal que no existe (C03-E2) | `fuente_normativa = 'PENDIENTE: art. 76 CNT, literal por cotejar (no usar prensa)'` · **verificado = false** para las 13 filas, hasta cotejo del texto oficial. **INC-08/09 dejó la columna `not null`**, así que estas filas no pueden sembrarse con `null`: llevan el marcador `PENDIENTE:` (misma convención de `reglas_pico_placa`), consultable con `like 'PENDIENTE:%'` |
| `C.14` literales `a`-`e` (5 filas) | texto del literal a completar del texto oficial | estructura sembrada para que la clasificación de pico y placa pueda referenciar literal | `fuente_normativa = 'PENDIENTE: art. 131 lit. C.14 / Res. 3027, literal por cotejar (no usar prensa)'` · **verificado = false** (columna `not null` por INC-08/09: marcador, nunca `null`) |
| `C.24` literal `e` (1 fila) | "Los conductores y los acompañantes cuando hubieren, deberán utilizar casco de seguridad" | única fila de literal transcrita verbatim y confirmada | `fuente_normativa = 'Ley 769/2002 art. 94 (texto verbatim)'` · **verificado = true** — única del catálogo de literales que no lleva marcador `PENDIENTE:` |
| `C.03`, `B.03` | sin literales | esas infracciones no se subdividen; `clasificaciones.literal` queda null | — · n/a |

**`valores_comparendo`** (`anio = 2026`, 5 filas)

| clave | valores principales | descripción | fuente normativa · verificado |
|---|---|---|---|
| `C.02` / 2026 | `valor_teorico = 875 452,50` · medios electrónicos, desc. 50 % y desc. 25 % en `null` | 15 SMLDV × 58 363,50; sin valores de medios electrónicos porque no se han cotejado en la resolución | cálculo aritmético · **verificado = true (aritmética)** |
| `C.03` / 2026 | `valor_teorico = 875 452,50` · resto `null` | idem | cálculo · **verificado = true** |
| `C.14` / 2026 | `valor_teorico = 875 452,50` · resto `null` | idem | cálculo · **verificado = true** |
| `C.24` / 2026 | `valor_teorico = 875 452,50` · `valor_medios_electronicos = 633 200,00` · desc. 50 % = `316 600,00` · desc. 25 % = `474 900,00` | única fila con montos administrativos reales; son los que se muestran al ciudadano y al validador | Resolución 3488 de 2025 (vigencia 2026) · **verificado = false (cotejar resolución)** |
| `B.03` / 2026 | `valor_teorico = 466 908,00` · resto `null` | 8 SMLDV × 58 363,50; comprueba que el trigger `valores_comparendo_teorico` usa el SMLDV de la infracción y no una constante | cálculo · **verificado = true** |

### 8.3 `20260904002200_datos_ciudades_pico_placa.sql` — ciudades, pico y placa y festivos

**`ciudades`** (3 filas)

| clave | valores principales | descripción | fuente normativa · verificado |
|---|---|---|---|
| `05001` | Medellín (Antioquia) · `America/Bogota` · centro 6.2442 / −75.5812 · `limite` = bbox aproximado del Valle de Aburrá · `limite_aproximado = true` · `activa = true` | única ciudad activa del piloto y la única con polígono: es la que hace que `reportes_antes_insert` asigne por geofence (C04-E1); `limite_aproximado=true` documenta que el bbox no es la frontera catastral | división político-administrativa DANE · bandera de aproximación explícita |
| `11001` | Bogotá D.C. · centro 4.7110 / −74.0721 · `limite = null` · `activa = false` | sembrada solo como estructura: sin polígono no participa del geofence y sin `activa` no admite reportes | DANE · n/a |
| `76001` | Cali (Valle del Cauca) · centro 3.4516 / −76.5320 · `limite = null` · `activa = false` | idem Bogotá | DANE · n/a |

**`reglas_pico_placa`** — Medellín 2026-II (10 filas)

Atributos comunes a las 10 filas (no se repiten en la tabla de abajo):

| atributo | valor | descripción |
|---|---|---|
| `ciudad_id` | `05001` | todas las reglas son de Medellín, la única ciudad activa |
| `vigente_desde` | `2026-08-03` | inicio del semestre 2026-II |
| `vigente_hasta` | `2026-12-31` **[DEFAULT]** | cierre de semestre asumido; se ajusta al publicarse el decreto |
| franja horaria | L-V `05:00`-`20:00` | fuera de esa franja no hay restricción, aunque el dígito coincida |
| `exenciones` | `{electrico, hibrido}` | vehículos exentos por tipo de motorización |
| `aplica_dias_no_habiles` | `false` | en festivo de `dias_no_habiles` no se aplica la restricción |
| `verificado` | `false` | ninguna de las 10 filas está cotejada con fuente oficial |
| `fuente_normativa` | `'PENDIENTE: decreto AMVA/Secretaría de Movilidad de Medellín 2026-II (no usar prensa)'` | el propio valor documenta que la fuente falta y que la prensa no sirve |

| clave | valores principales | descripción | fuente normativa · verificado |
|---|---|---|---|
| `carro` · `ultimo` · `dia_semana = 1` | `digitos = {1,7}` | lunes: restringidos los carros cuyo **último** dígito de placa sea 1 o 7 | rotación 2026-I usada como **marcador** · **verificado = false** |
| `carro` · `ultimo` · `dia_semana = 2` | `digitos = {0,3}` | martes | marcador · **false** |
| `carro` · `ultimo` · `dia_semana = 3` | `digitos = {4,6}` | miércoles | marcador · **false** |
| `carro` · `ultimo` · `dia_semana = 4` | `digitos = {5,9}` | jueves | marcador · **false** |
| `carro` · `ultimo` · `dia_semana = 5` | `digitos = {2,8}` | viernes | marcador · **false** |
| `moto` · `primero` · `dia_semana = 1` | `digitos = {1,7}` | lunes: en moto la restricción se lee por el **primer** dígito, no por el último; esa diferencia de criterio es la razón de tener la columna | marcador · **false** |
| `moto` · `primero` · `dia_semana = 2` | `digitos = {0,3}` | martes | marcador · **false** |
| `moto` · `primero` · `dia_semana = 3` | `digitos = {4,6}` | miércoles | marcador · **false** |
| `moto` · `primero` · `dia_semana = 4` | `digitos = {5,9}` | jueves | marcador · **false** |
| `moto` · `primero` · `dia_semana = 5` | `digitos = {2,8}` | viernes | marcador · **false** |

Consecuencias operativas de sembrar con `verificado = false`:

| efecto | dónde se manifiesta | por qué importa |
|---|---|---|
| El motor escribe `detalle.regla_verificada = false` | `clasificaciones.detalle` cuando `fuente='motor_reglas'` | la salida de la IA declara por sí misma que la regla no está cotejada |
| El motor escribe `guardrails.fuera_de_catalogo = false` | `clasificaciones.guardrails` | distingue "regla sin verificar" de "código fuera del catálogo": son dos problemas distintos |
| El backoffice muestra la advertencia y **el validador decide** | pantalla de revisión | nunca se sanciona automáticamente con una regla sin cotejar (L22, L03) |
| Bogotá y Cali sin reglas sembradas | `reglas_pico_placa` | solo existe la estructura de la tabla; sin filas no hay restricción aplicable en esas ciudades |

**`dias_no_habiles`** 2026 — nacionales (`ciudad_id = null`, 18 filas)

| clave | valores principales | descripción | fuente normativa · verificado |
|---|---|---|---|
| `2026-01-01` | Año Nuevo | festivo nacional fijo | Ley 51/1983 · **verificado = true** (cálculo del calendario) |
| `2026-01-12` | Reyes Magos | trasladado a lunes (Ley Emiliani) | Ley 51/1983 · **true** |
| `2026-03-23` | San José | trasladado a lunes | Ley 51/1983 · **true** |
| `2026-04-02` | Jueves Santo | móvil, ligado a la Pascua | `PENDIENTE: fecha por cálculo litúrgico, sin norma que la fije (verificar contra calendario oficial)` · **verificado = false** |
| `2026-04-03` | Viernes Santo | móvil | `PENDIENTE: fecha por cálculo litúrgico…` · **false** |
| `2026-05-01` | Día del Trabajo | fijo | Ley 51/1983 · **true** |
| `2026-05-18` | Ascensión del Señor | móvil, trasladado a lunes | `PENDIENTE: fecha por cálculo litúrgico…` · **false** |
| `2026-06-08` | Corpus Christi | móvil, trasladado a lunes | `PENDIENTE: fecha por cálculo litúrgico…` · **false** |
| `2026-06-15` | Sagrado Corazón | móvil, trasladado a lunes | `PENDIENTE: fecha por cálculo litúrgico…` · **false** |
| `2026-06-29` | San Pedro y San Pablo | trasladado a lunes | Ley 51/1983 · **true** |
| `2026-07-20` | Independencia | fijo | Ley 51/1983 · **true** |
| `2026-08-07` | Batalla de Boyacá | fijo | Ley 51/1983 · **true** |
| `2026-08-17` | Asunción de la Virgen | trasladado a lunes | Ley 51/1983 · **true** |
| `2026-10-12` | Día de la Raza | trasladado a lunes | Ley 51/1983 · **true** |
| `2026-11-02` | Todos los Santos | trasladado a lunes | Ley 51/1983 · **true** |
| `2026-11-16` | Independencia de Cartagena | trasladado a lunes | Ley 51/1983 · **true** |
| `2026-12-08` | Inmaculada Concepción | fijo | Ley 51/1983 · **true** |
| `2026-12-25` | Navidad | fijo | Ley 51/1983 · **true** |

| restricción de integridad | qué impide | escenario |
|---|---|---|
| `UNIQUE NULLS NOT DISTINCT` sobre `(fecha, ciudad_id)` | sembrar dos veces el mismo festivo nacional aunque `ciudad_id` sea null; sin `NULLS NOT DISTINCT` el índice único no vería el duplicado, porque en Postgres dos nulls son distintos por defecto | C04-E3 (test `12`) |

### 8.4 `20260904002300_datos_modelos_configuraciones.sql` — modelos y configuración

**`modelos_ia`** (9 filas)

| clave | valores principales | descripción | fuente normativa · verificado |
|---|---|---|---|
| `vlm-claude-haiku-4-5` | tipo `vlm` · claude-haiku-4-5 / Anthropic · versión `claude-haiku-4-5` · `prompt_version = v1` | modelo de visión-lenguaje que propone código y literal de infracción; el CHECK exige `prompt_version` para todo `vlm`, porque sin él la salida no es reproducible (L16, C05-E3) | licencia propietaria (API) · ficha del proveedor |
| `redaccion-egoblur-gen2` | tipo `redaccion` · EgoBlur Gen2 / Meta · versión `gen2` | difumina rostros y placas de terceros antes de que nadie vea la imagen (L05) | Apache-2.0 · licencia compatible |
| `ocr-fast-alpr` | tipo `ocr` · fast-alpr (open-image-models + fast-plate-ocr cct-xs-v2-global) / ankandrew · versión = **[versión pip fijada en apply]** | lee la placa del vehículo objetivo | MIT · versión exacta pendiente de fijar en el apply |
| `detector-ia-siglip-dinov2` | tipo `detector_ia` · Bombek1/ai-image-detector-siglip-dinov2 / HF · versión = **[revisión HF fijada en apply]** | detecta si la foto fue generada por IA | **[según ficha HF]** · licencia pendiente de confirmar |
| `recaptura-fft-gb` | tipo `recaptura` · Real-Photo-Vs-Recapture-Photo (76 features FFT + GB) / Trishgupta44 · versión = **[commit fijado]** | detecta foto de pantalla (moiré) por análisis de frecuencia | **[según repo]** · pendiente |
| `embedding-dinov2-base` | tipo `embedding` · facebook/dinov2-base / Meta · versión = **[revisión HF]** · `dimension = 768` | genera el vector que alimenta la búsqueda de casi-duplicados; 768 es lo que fija el tipo `vector(768)` de la tabla (D10) | Apache-2.0 · compatible |
| `hash-phash-imagehash` | tipo `hash_perceptual` · imagehash pHash · versión = **[versión pip]** | hash perceptual de 64 bits para duplicados exactos y casi exactos | BSD-2 · compatible |
| `splicing-catnet` | tipo `splicing` · CAT-Net / mjkwon2021 (señal secundaria, opcional) · versión = **[commit]** | detecta montajes; señal de peso bajo por ser opcional | **[según repo]** · pendiente |
| `motor-reglas-pico-placa` | tipo `motor_reglas` · motor determinístico QTPillo · versión `v1` | no es un modelo de IA sino el motor determinístico; se registra aquí para que la clasificación `fuente='motor_reglas'` tenga `modelo_id` y sea igual de trazable | propia · n/a |

| restricción de integridad | qué impide | escenario |
|---|---|---|
| CHECK de licencia sobre `modelos_ia` | registrar un modelo con licencia AGPL (contaminaría el código del worker); el test `12_seeds_normativos.sql` comprueba que ninguna de las 9 filas la tiene | C05-E3 |
| CHECK `prompt_version` obligatoria para `tipo='vlm'` | registrar un VLM sin la versión de prompt con que se le consultó, lo que haría irreproducible su salida | C05-E3 (L16) |

**`configuraciones`** (versión 1, `vigente_desde = now()`, 4 claves)

| clave | valores principales | descripción | fuente normativa · verificado |
|---|---|---|---|
| `umbrales_score` | `{"umbral_bajo": 40, "umbral_alto": 70}` | por debajo de 40 el reporte se descarta, entre 40 y 70 va a revisión humana, por encima de 70 se acepta para revisión prioritaria; es el umbral configurable que exige L12 | decisión de producto · versionada, no verificable normativamente |
| `pesos_senales` | `hash_coincide 0.10` · `exif_consistente 0.05` · `gps_en_ciudad 0.10` · `hora_vs_sol 0.05` · `clima_coherente 0.05` · `osm_coherente 0.05` · `phash_dup 0.10` · `embedding_near_dup 0.10` · `moire_fft 0.15` · `ia_generada_prob 0.15` · `splicing_prob 0.05` · `c2pa_valida 0.05` | 12 señales cuyo peso suma exactamente 1,00; un trigger rechaza cualquier versión cuya suma no sea 1,00 (C05-E1); los pesos altos (0,15) están en recaptura de pantalla e imagen generada por IA, los dos fraudes más probables | decisión técnica · versionada; una v2 cierra el `vigente_hasta` de la v1 |
| `limites_captura` | `{"max_bytes":1572864, "max_px_lado":2048, "max_fotos":3, "mime":["image/jpeg","image/webp","image/png","image/heic"]}` | contrato único de captura: lo consume la PWA para reducir antes de subir y coincide con el `file_size_limit` y los MIME del bucket de originales (§6.1) | decisión técnica · consistente con §6.1 |
| `pipeline` | `{"version":"v1", "etapas":[…orden de §4.3…], "near_dup_umbral":0.92, "phash_hamming_max":6}` | orden fijo de las etapas del worker más los dos umbrales de duplicados: 0,92 de similitud coseno para el embedding (D10) y distancia Hamming ≤ 6 sobre el pHash de 64 bits | decisión técnica · versionada |

**`claves_firma`** (sin seed)

| clave | valores principales | descripción | fuente normativa · verificado |
|---|---|---|---|
| — | **ninguna fila sembrada** | la pareja Ed25519 se genera en la fase P5; solo la clave **pública** se inserta por SQL operativo, dejando su propia entrada en `auditoria_log`. La privada nunca toca una migración ni el repositorio, porque una migración es texto versionado y compartido | n/a · procedimiento operativo de P5 |

### 8.5 Resumen de filas no verificadas

| conjunto | filas con `verificado = false` | por qué | qué las desbloquea |
|---|---|---|---|
| `infracciones` | las 5 (C.02, C.03, C.14, C.24, B.03) | descripciones y atributos tomados de fuentes secundarias sobre la Res. 3027/2010 | cotejo con el texto oficial de la Res. 3027 y de la Ley 769/2002 |
| `infraccion_literales` | C.02 a-m (13) y C.14 a-e (5); **no** C.24 e | los textos de literal provienen del art. 76 CNT vía fuente secundaria; h-m de C.02 y a-e de C.14 están incompletos. Las 18 llevan `fuente_normativa like 'PENDIENTE:%'`, no `null` (INC-08/09) | transcripción verbatim desde el texto oficial |
| `dias_no_habiles` | los 5 festivos de cálculo litúrgico (Jueves Santo, Viernes Santo, Ascensión, Corpus Christi, Sagrado Corazón) | ninguna norma fija su fecha exacta para un año dado: se derivan de la Pascua, así que la cita «Ley 51/1983» solo respalda el traslado a lunes, no la fecha. Llevan marcador `PENDIENTE:` por la misma regla de §8.0 (INC-08/09) | cotejo contra el calendario oficial del año; los 13 festivos de fecha fija o trasladable por ley siguen en `verificado = true` |
| `valores_comparendo` | solo C.24 / 2026 | los montos de medios electrónicos y descuentos vienen de la Resolución 3488 de 2025 sin cotejo directo | lectura de la resolución publicada |
| `reglas_pico_placa` | las 10 filas de Medellín 2026-II | la rotación sembrada es la publicada para 2026-**I**, usada como marcador; usar prensa está expresamente prohibido | decreto AMVA / Secretaría de Movilidad de Medellín 2026-II |
| `politicas_retencion` | las 6 (marcadas **[DEFAULT]** en `base_legal`; son 6 y no 5 desde la partición de `auditoria_ip_ua` por INC-20) | los plazos son una decisión de producto respaldada por el principio de temporalidad, no por un plazo legal explícito | confirmación jurídica del equipo; editable por A sin migración (`U` pleno en §7.2, INC-13) |

**Universo de `v_metricas_fraude` (INC-31).** `dataset_muestras` no se siembra por migración —se cura en el apply—, pero su tratamiento en las métricas sí es contrato y se deja escrito aquí junto al resto de decisiones de datos: la vista `v_metricas_fraude` **excluye las muestras de categoría `adversarial`** de la matriz de confusión. Son ataques de *prompt injection* contra el VLM, no manipulación de imagen; contarlas como fraude por la vía de `etiqueta_fraude = (categoria <> 'autentica')` sesgaba precisión y recall de la métrica con la que se evalúa el reto, midiendo un detector de imágenes contra un ataque textual. Se miden **aparte, como métrica de guardrails (L23)**: tasa de rechazo del prompt malicioso, no VP/FP de fraude visual. El universo de `v_metricas_fraude` queda, pues, en las 5 categorías de imagen (`autentica`, `recaptura`, `editada`, `ia_generada`, `duplicada`).

## 9. Plan de migraciones (orden, nombre exacto, contenido)

**Propósito de la sección**: fijar el orden exacto, el nombre de archivo y el contenido de cada migración, de modo que `supabase db reset` reconstruya el esquema completo desde cero y `supabase db push` lo reproduzca idéntico en el remoto.

### 9.1 Convenciones

| # | convención | descripción |
|---|---|---|
| 1 | Ruta y nombre: `supabase/migrations/<ts>_<nombre>.sql` | una sola carpeta, orden lexicográfico = orden de aplicación |
| 2 | Timestamps ficticios secuenciales (`20260904HHMMSS`) | `supabase migration new` los reemplaza por timestamps reales durante el apply, **conservando el orden relativo** |
| 3 | Idempotencia hasta donde Postgres lo permite | `create … if not exists`; bloques `do $$ … if not exists … $$` para enums, políticas y roles; `create or replace function`; `drop policy if exists` antes de `create policy`; `on conflict do update` en migraciones de datos |
| 4 | Nunca se edita una migración ya aplicada | un cambio siempre es una migración correctiva nueva (C17-E3) |

### 9.2 Tabla de lotes

| lote | archivo | contenido | depende de |
|---|---|---|---|
| 01 | `20260904000100_extensiones.sql` | `create extension if not exists` pgcrypto, postgis, vector, pg_jsonschema, pgmq, pg_cron, pg_net, supabase_vault (en `extensions` salvo las que exigen esquema propio) | — (primera migración) |
| 01 | `20260904000200_roles_y_helpers.sql` | rol `qtpillo_worker` (LOGIN, `nobypassrls`, password placeholder rotada en P5); secuencia `numero_expediente_seq`; funciones `set_actualizado_en`, `abortar_mutacion`, `app_rol`, `app_es_validador`, `app_es_anonimo`, `vault_secreto`; `revoke execute … from public` | `…_extensiones.sql` (pgcrypto y supabase_vault) |
| 02 | `20260904000300_enums.sql` | los 24 enums de §4.1 (bloques `do $$` idempotentes) | lote 01 |
| 02 | `20260904000400_catalogos.sql` | `avisos_legales`, `infracciones`, `infraccion_literales`, `parametros_anuales`, `valores_comparendo`, `ciudades`, `reglas_pico_placa`, `dias_no_habiles`, `modelos_ia`, `configuraciones`, `politicas_retencion` + triggers (`valores_comparendo_teorico`, validación timezone, inmutabilidad de `configuraciones`/`avisos_legales`, suma de pesos) + `config_vigente()` | `…_enums.sql`, `…_roles_y_helpers.sql`, extensión postgis (`ciudades.limite`) |
| 03 | `20260904000500_identidad.sql` | `perfiles` + `trg_auth_users_perfil` + `trg_perfiles_rol` | `…_enums.sql` (enum de rol), `…_roles_y_helpers.sql` |
| 03 | `20260904000600_reportes_evidencias.sql` | `reportes`, `evidencias` (**incluida `purga_request_id bigint null`**, la columna que añade INC-03 para cerrar el ciclo asíncrono de borrado: `ejecutar_retencion()` guarda ahí el `request_id` de `net.http_delete` y `reconciliar_retencion()` lo lee; queda fuera de las columnas actualizables por `W` — la escriben solo esas dos funciones SECURITY DEFINER, §7.2 fila 14), `sellos_tiempo`; triggers `reportes_antes_insert` (**trigger único** de la inserción: la asignación de `ciudad_id` por geofence PostGIS vive dentro de él, sin trigger separado — INC-16), `reportes_transicion_estado` (+ `asignar_numero_expediente`, prefijo `QTP-`), `evidencias_write_once`, `sellos_validar_objetivo`; índices GiST/parciales; CHECK `pg_jsonschema` (`exif_saneado`, `detecciones`) | `…_identidad.sql` (FK `autor_id`), `…_catalogos.sql` (`ciudades`, `avisos_legales`), extensiones postgis y pg_jsonschema |
| 04 | `20260904000700_analisis.sql` | `analisis`, `analisis_etapas`, `senales_antifraude`, `scores`, `clasificaciones`, `vehiculos_reporte`, `contexto_reporte`, `evidencia_embeddings` (+ HNSW); `alter table reportes add constraint … score_vigente_id / clasificacion_vigente_id`; triggers `analisis_transicion_estado`, coherencia score↔umbral, dimensión del embedding; CHECK `pg_jsonschema` (`vlm_salida.v1`, `motor_reglas.v1`, `score_card.v1`, `runt_snapshot.v1`); `buscar_near_duplicates()` | `…_reportes_evidencias.sql`, `…_catalogos.sql` (`modelos_ia`, `configuraciones`, `infraccion_literales`), extensión vector |
| 04b | `20260904000750_antifraude_calibracion.sql` | **(v3)** `senales_catalogo`, `calibraciones`, `calibracion_senales`; las columnas nuevas de `senales_antifraude`, `scores` y `analisis_etapas` (§15.5); la FK `senales_antifraude.clave → senales_catalogo(clave)`; el índice único parcial que separa `mapa_forense` del UNIQUE `(reporte_id, tipo, orden)`; el trigger que valida `pesos_senales` contra el catálogo; CHECK `pg_jsonschema` de `senal_detalle.v1`, `calibracion_curva.v1`, `score_card.v2`, `umbrales_senales.v1`, `pesos_senales.v2`; vista `v_calibracion_vigente` | `…_analisis.sql` (lote 04), `…_catalogos.sql` (`modelos_ia`, `configuraciones`), extensión pg_jsonschema |
| 05 | `20260904000800_custodia_auditoria.sql` | `claves_firma`, `custodia_eventos`, `auditoria_log`; `custodia_payload_valido`, `custodia_hash_canonico`, trigger `custodia_encadenar`, `custodia_inmutable`, `firmar_evento`, `verificar_cadena`; REVOKEs; emisores AFTER en reportes/evidencias/analisis/scores/clasificaciones/sellos; vista `v_trazabilidad` | `…_analisis.sql` y `…_reportes_evidencias.sql` (las tablas sobre las que cuelgan los triggers emisores) |
| 05 | `20260904000900_decisiones.sql` | `decisiones` + trigger `decisiones_aplicar` + `abortar_mutacion`; FK `via`/`cliente_integracion_id` diferida al lote siguiente si hace falta | `…_custodia_auditoria.sql`, `…_analisis.sql` (`scores`, `clasificaciones`), `…_reportes_evidencias.sql` |
| 05 | `20260904000950_operacion.sql` | `dataset_muestras`, `clientes_integracion`, `autenticar_cliente_integracion()`; vistas `v_metricas_fraude`, `v_metricas_clasificacion`, `v_metricas_ocr`, `v_latencias_etapas`, `v_integridad_cadena`, `v_mis_reportes` | `…_decisiones.sql` (la FK diferida y las vistas de métricas leen decisiones), `…_analisis.sql`, `…_custodia_auditoria.sql` |
| 06 | `20260904001000_rls.sql` | **alcance preciso (INC-42)**: `enable row level security` en **las 29 tablas** y `force row level security` **solo en `custodia_eventos`, `decisiones` y `evidencias`** — las tres cuya integridad sostiene el valor probatorio del expediente. Forzarla en las 29 rompería las funciones SECURITY DEFINER que escriben como owner (los triggers emisores de custodia, `ejecutar_retencion`, `reconciliar_retencion`), que dejarían de poder escribir en sus propias tablas. Coincide con §7.4. Más TODAS las políticas de §3/§7 con nombres `<tabla>_<op>_<rol>` (p. ej. `reportes_select_propio`, `reportes_update_worker`) | todas las tablas (lotes 02-05) y los helpers `app_rol`/`app_es_validador`/`app_es_anonimo` (lote 01) |
| 06 | `20260904001100_grants.sql` | `revoke all … from anon, authenticated` por defecto; grants mínimos por tabla/columna a `anon`, `authenticated`, `qtpillo_worker`; grants sobre `pgmq.*` a `qtpillo_worker`; `alter default privileges` | `…_rls.sql` (los grants complementan las políticas), rol `qtpillo_worker` (lote 01), extensión pgmq |
| 07 | `20260904001200_storage.sql` | `insert into storage.buckets … on conflict do update` (3 buckets con límites/MIME) + políticas `storage.objects` de §6 | esquema `storage` de Supabase y el helper `app_es_validador()` (lote 01) |
| 08 | `20260904001300_colas.sql` | `pgmq.create('analisis')`, `pgmq.create('sellos')`, `pgmq.create('retencion')` (idempotente: `if not exists in pgmq.list_queues()`); `encolar_analisis` (trigger AFTER INSERT en `analisis`), `reintentar_analisis`, `cancelar_analisis` | extensión pgmq (lote 01), `…_analisis.sql` (lote 04) |
| 08 | `20260904001400_jobs.sql` | `ejecutar_retencion`, `reconciliar_retencion`, `encolar_sellos_pendientes`, `ping_actividad`; `cron.schedule` de los 4 jobs (con `cron.unschedule` previo si existen) | `…_colas.sql`, `…_custodia_auditoria.sql`, `…_operacion.sql`, `…_catalogos.sql` (`politicas_retencion`), extensiones pg_cron / pg_net / supabase_vault |
| 09 | `20260904001500_funciones_publicas.sql` | `crear_reporte` (**con `p_reporte_id uuid` como primer parámetro, D11/INC-02**: inserta `reportes` con ese id y valida que cada `ruta_storage` empiece por `auth.uid()/p_reporte_id/`), `registrar_acceso_evidencia`, `verificar_expediente`; grants a `anon`/`authenticated`; `comment on function` con el contrato | `…_colas.sql` (encolado atómico), `…_custodia_auditoria.sql`, `…_reportes_evidencias.sql`, `…_storage.sql` |
| 10 | `20260904002000_datos_parametros_2026.sql` | §8.1 | `…_catalogos.sql` (lote 02) |
| 11 | `20260904002100_datos_infracciones.sql` | §8.2 | `…_catalogos.sql` y el lote 10 (`valores_comparendo` calcula con el SMLDV de 2026) |
| 12 | `20260904002200_datos_ciudades_pico_placa.sql` | §8.3 | `…_catalogos.sql` y extensión postgis (`ciudades.limite`) |
| 13a | `20260904002250_datos_senales_catalogo.sql` | **(v3)** §15.11: las **17 filas** de `senales_catalogo`. **Va antes que el lote 13**, porque el trigger que valida `pesos_senales` exige que toda clave del JSON exista y esté activa en el catálogo | lote 04b |
| 13 | `20260904002300_datos_modelos_configuraciones.sql` | §8.4, **actualizada por §15.11**: 11 modelos (se suma `splicing-trufor` y se corrige la licencia de Bombek), `pesos_senales` v1 con estructura de dos niveles, `umbrales_senales` v1 y `pipeline` v1 con `compuertas` | `…_catalogos.sql` (lote 02), el lote 04b (tablas y trigger) y el lote **13a** (las claves del catálogo) |
| — | `supabase/seed.sql` | SOLO local: 3 usuarios demo en `auth.users` (ciudadano, validador, administrador con contraseñas de desarrollo), 1 reporte demo con 1 evidencia ficticia y su cadena; se ejecuta en `db reset`; nunca `db push --include-seed` | todas las migraciones (01-13) |

> **Recuento vigente en la v3: 22 migraciones + `supabase/seed.sql`.** A las 20 de la v2 se suman `20260904000750_antifraude_calibracion.sql` (lote 04b) y `20260904002250_datos_senales_catalogo.sql` (lote 13a). El desglose y el razonamiento de la v2 se conservan abajo tal cual, para que el rastro de INC-32 no se pierda.

**Recuento de la v2 (INC-32): el plan eran 20 migraciones + `supabase/seed.sql`.** Desglose por lote sobre la tabla de arriba: lote 01 → 2, lote 02 → 2, lote 03 → 2, lote 04 → 1, lote 05 → 3, lote 06 → 2, lote 07 → 1, lote 08 → 2, lote 09 → 1, lotes 10-13 (datos) → 4. Total **20 archivos `.sql` en `supabase/migrations/`**, más `seed.sql`, que no es una migración y no viaja en `db push`. El escenario **C17-E1 de `spec.md` decía 17 y se corrigió a 20 en la misma pasada** de correcciones del 2026-09-04 (lo aplica el agente de `spec.md`); el gate se evalúa contra este número o, mejor, contra `supabase migration list` comparado con el contenido de la carpeta, que no envejece cuando se añade una migración correctiva.

### 9.3 Orden y dependencias

| aspecto | valor | descripción |
|---|---|---|
| Orden de lotes | 01 → 02 → 03 → 04 → 05 → 06 → 07 → 08 → 09 → 10-13 | cada lote asume aplicado el anterior; los lotes de datos van al final porque necesitan todas las tablas y triggers de catálogo |
| FK circulares | `reportes.score_vigente_id`, `decisiones.cliente_integracion_id` | se añaden con `alter table` en el lote que crea la tabla **referenciada**, no en el que crea la tabla que referencia |
| Tamaño estimado | esquema vacío + seeds < 15 MB (PostGIS `spatial_ref_sys` ≈ 7 MB es el mayor componente) | gate del free tier: < 50 MB |

### 9.4 Flujo operativo (T8-B)

**Local**

| # | paso | descripción |
|---|---|---|
| 1 | `supabase start` | levanta el stack local (Postgres, Storage, Auth, Studio) |
| 2 | `supabase db reset` | reconstruye desde cero aplicando todas las migraciones **y** `seed.sql`; es la prueba de que el orden de §9.2 funciona |
| 3 | `supabase test db` | ejecuta los pgTAP de §10; debe quedar en verde antes de commitear |
| 4 | commit | el repositorio es la fuente de verdad del esquema |

**Remoto**

| # | paso | descripción |
|---|---|---|
| 5 | `supabase link --project-ref <ref>` | una sola vez por máquina; enlaza el repo con el proyecto remoto |
| 6 | `supabase db push` | aplica las migraciones pendientes; **una persona a la vez**, para no cruzar timestamps |
| 7 | `supabase migration list` | verifica que la lista local y la remota coinciden exactamente (C17-E2) |
| 8 | `supabase gen types typescript --linked > packages/contracts/src/supabase.types.ts` | regenera los tipos TS que consumen la PWA y el backoffice |

**Reglas del apply**

| regla | descripción |
|---|---|
| Si se usa el MCP `apply_migration` | el mismo `<ts>_<nombre>.sql` se guarda **antes** en `supabase/migrations/` y se confirma después con `list_migrations` (S6); el MCP nunca es la única copia de una migración |
| Prohibido el SQL Editor sobre el remoto | cualquier cambio hecho por consola queda fuera del historial y rompe la equivalencia local = remoto |

## 10. Tests pgTAP planificados (`supabase/tests/`, `supabase test db`)

**Propósito de la sección**: enumerar los archivos de prueba que evidencian cada lote de migración y cada escenario de la spec, de modo que `sdd-verify` tenga una correspondencia explícita entre escenario, archivo y lote.

### 10.1 Convenciones

| # | convención | descripción |
|---|---|---|
| 1 | **Un archivo por tema, numerado en el orden en que se validan los lotes** (`NN_<tema>.sql`) — reformulado por INC-44 | no es «un archivo por lote»: la relación archivo↔lote es N:M y está declarada en la última columna de §10.2 (`01_estructura.sql` valida los lotes 01-05; `03_reportes_write_first.sql` los lotes 03, 08 y 09; `12_seeds_normativos.sql` los lotes 10-13). Lo que fija el número es el **orden de validación**, no una correspondencia uno a uno |
| 2 | Envoltura `begin; select plan(N); … select * from finish(); rollback;` | cada archivo corre en una transacción que se revierte: los tests no dejan residuos |
| 3 | Simulación de rol autenticado | `set local role authenticated;` + `select set_config('request.jwt.claims', '{"sub":"<uuid>","role":"authenticated","is_anonymous":false}', true);` — así se prueban las políticas RLS reales, incluida la distinción de usuario anónimo de Auth |
| 4 | Simulación de los otros roles | `set local role anon` y `set local role qtpillo_worker` |
| 5 | Trazabilidad al escenario | cada aserción MUST de la spec lleva un comentario con su id (`-- @spec C06-E1`) |
| 6 | Con `strict_tdd` | los tests de cada lote se escriben en RED **antes** de la migración del lote y quedan en verde antes de pasar al siguiente; `supabase test db` es el runner |

### 10.2 Archivos

| # | archivo | qué prueba | escenarios de la spec que cubre | lote que valida |
|---|---|---|---|---|
| 1 | `01_estructura.sql` | `has_extension` (postgis, vector, pgmq, pg_cron, pg_net, pg_jsonschema, pgcrypto, supabase_vault); `has_table` para las 29 tablas; `has_type` para los 24 enums; `has_function` para las 25 funciones fichadas en §5.0 (16 invocables + 9 de trigger, el mismo recuento del Inventario §2); `has_role('qtpillo_worker')`; `col_type_is` en columnas críticas (`ubicacion geography`, `embedding vector(768)`, `phash bit(64)`, `recibido_en timestamptz`); **`has_column('evidencias','purga_request_id')` + `col_type_is('evidencias','purga_request_id','bigint')` (INC-03)**, porque es el `msg_id` que devuelve `pgmq.send` y un `uuid` o un `integer` romperían la reconciliación de la purga; **`has_column(cat,'creado_en')` + `col_type_is(cat,'creado_en','timestamp with time zone')` + `col_not_null(cat,'creado_en')` para los nueve catálogos (INC-11)**: `infracciones`, `infraccion_literales`, `parametros_anuales`, `valores_comparendo`, `ciudades`, `reglas_pico_placa`, `dias_no_habiles`, `modelos_ia` y `politicas_retencion` | **gate C17-E1**, que desde la corrección de INC-43 lo referencia nominalmente en `spec.md` (antes este archivo no era dueño de ningún escenario y `sdd-verify` podía dejarlo sin ejecutar); también respalda el GAP 🟢 de `bit_count` / `UNIQUE NULLS NOT DISTINCT` en PG17 | 01-05 |
| 2 | `02_catalogos.sql` | `parametros_anuales.valor_smldv` generada = `round(smmlv/30,2)`; `valor_teorico` = `infracciones.cuantia_smldv × parametros_anuales.valor_smldv` (nombres fijados por INC-07: cuantía en número de salarios × valor en pesos por día); unicidad `(codigo_infraccion, anio)`; FK compuesta literal; `configuraciones` inmutable salvo `vigente_hasta`; suma de pesos ≠ 1 → `throws_ok`; un solo aviso vigente; timezone inválido → error | C02-E3, C03-E2, C05-E1, C05-E2, C05-E3 | 02 |
| 3 | `03_reportes_write_first.sql` | `crear_reporte` como ciudadano **pasando `p_reporte_id` generado por el cliente (D11)**: el `reportes.id` resultante es exactamente ese uuid; `recibido_en` = now() del servidor aunque el cliente envíe otro; `autor_id = auth.uid()`; `consentimiento_hash` distinto del vigente → `throws_ok`; `ciudad_id` = Medellín por geofence; 1..3 evidencias (0 y 4 → error); mensaje en `pgmq.q_analisis` en la misma transacción (`pgmq.read` devuelve `analisis_id`); `analisis v1 pendiente`; eventos `reporte_creado`, `evidencia_recibida`×N, `analisis_encolado` con secuencias 1..N+2; rollback intencional deja cola vacía. **Caso negativo obligatorio de INC-02**: llamar a `crear_reporte` con una `ruta_storage` cuyo **segundo segmento no coincide con `p_reporte_id`** (o cuyo primer segmento no es `auth.uid()`) → `throws_ok`; y `p_reporte_id` ya usado → `throws_ok` por la PK | C02-E1, C02-E2, C04-E1, C06-E1, C06-E3, C08-E3 | 03, 08, 09 |
| 4 | `04_evidencias_write_once.sql` | UPDATE de `sha256_servidor`, `ruta_storage`, `tamano_bytes` → `throws_ok('evidencias_write_once')`; DELETE → `throws_ok`; UPDATE de `phash`/`detecciones` por W → `lives_ok`; `detecciones` fuera de esquema → `throws_ok`; `hash_coincide` generado; `tipo='original'` con `derivada_de` → CHECK falla | C06-E2, C06-E3, C13-E3 | 03 |
| 5 | `05_maquina_estados.sql` | tabla de transiciones permitidas/prohibidas de §4.2 (`lives_ok`/`throws_ok` por par); `aprobado` por UPDATE directo como validador → `throws_ok`; `en_revision` asigna `numero_expediente` con formato `QTP-YYYY-NNNNNN` y no cambia después; `analisis` fallido con `intento < max` vuelve a `pendiente` y re-encola con `vt` futuro; `read_ct`/DLQ al agotar intentos → `reportes.estado = error_analisis`; **CHECK ampliado de `senales_antifraude.clave` (INC-04)**: `lives_ok` insertando una señal con `clave='c2pa_valida'` —el patrón `^[a-z][a-z0-9_]{2,39}$` admite el dígito en posición no inicial— y `throws_ok` con `clave='C2PA'`, que sigue rechazando mayúsculas | C08-E1, C08-E2, C09-E1, C09-E2, C10-E1, C10-E2, C10-E3, C11-E2, C14-E2 | 03, 04 |
| 6 | `06_custodia_cadena.sql` | génesis `hash_anterior = repeat('0',64)`; `secuencia` consecutiva y única por reporte; recomputación de `hash` con `custodia_hash_canonico` = `hash` almacenado (para cada evento de un reporte completo); `verificar_cadena` → `integra=true`; manipulación (owner `disable trigger` + UPDATE payload + `enable trigger`) → `integra=false` y `primera_ruptura` correcta; UPDATE/DELETE como W/V/A → `throws_ok`; payload con clave `email` o con decimal → CHECK falla; `firmar_evento` solo de null → valor; concurrencia: dos inserciones en paralelo (dblink opcional) no duplican secuencia | C07-E1, C10-E1, C12-E1, C12-E2 | 05 |
| 7 | `07_rls_roles.sql` | por cada tabla de §7 y cada rol (anon, ciudadano propio/ajeno, anónimo de Auth, validador, administrador, worker): `results_eq`/`is_empty` en SELECT; `throws_ok` en INSERT/UPDATE/DELETE no permitidos; `perfiles.rol` no cambiable por el propio usuario; `configuraciones` invisible para `is_anonymous=true`; `clientes_integracion` invisible salvo A | C01-E1, C01-E2, C01-E3, C09-E3, C14-E1, C15-E1, C15-E2 | 06 |
| 8 | `08_decisiones.sql` | INSERT `aprobar` por validador sobre `en_revision` → reporte `aprobado`, `clasificaciones(fuente=humano)`, `clasificacion_vigente_id`, `decision_final_en`, evento `decision_registrada` con `actor_tipo=validador`; validador = autor → `throws_ok`; ciudadano inserta → RLS deniega; `aprobar` sin `codigo_confirmado` → CHECK; `rechazar` sin `categoria_motivo` → CHECK; UPDATE/DELETE de decisiones → `throws_ok`; `devolver` sobre `error_analisis` crea `analisis v2` y encola; `marcar_duplicado` fija `duplicado_de` | C11-E1, C11-E2, C11-E3, C15-E2 | 05 |
| 9 | `09_storage_politicas.sql` | `policies_are('storage','objects', …)` con los nombres de §6; como authenticated: INSERT en `evidencias-originales/<uid>/<rid>/…` → `lives_ok`; carpeta ajena → `throws_ok`; profundidad ≠ 2 niveles → `throws_ok`; UPDATE/DELETE del propio objeto → `throws_ok`; SELECT en originales → vacío; SELECT derivadas propias → fila; validador SELECT derivadas ajenas → fila; buckets con `file_size_limit` y `allowed_mime_types` esperados. **Caso negativo de INC-02/D11**: subir a `<uid>/<rid_A>/…` y luego llamar a `crear_reporte(p_reporte_id := <rid_B>)` con esa ruta → `throws_ok`; es la mitad del contrato que la política de Storage no puede comprobar por sí sola, porque cuando se sube el objeto la fila del reporte todavía no existe | evidencia de §6 (L05, L07, L08); **desde la corrección de INC-43 la spec lo referencia desde C06-E1 y C06-E2**, de modo que `sdd-verify` tiene un dueño para este archivo (antes no aparecía en la columna "test" de ningún escenario) | 07 |
| 10 | `10_colas_jobs.sql` | `pgmq.list_queues()` contiene analisis/sellos/retencion; `cron.job` contiene los 4 jobs con sus schedules; `ejecutar_retencion(p_simular := true)` sobre un reporte con `decision_final_en` hace 91 días: evento `retencion_solicitada`, `perfiles` anonimizado a 31 días, `auditoria_log.ip` nulo a 91 días; reporte a 366 días → `purgado`, `contexto_reporte` borrado, `custodia_eventos` intactos y `verificar_cadena` íntegra; `reconciliar_retencion` con respuesta simulada 200 → `purgado_en` + evento `retencion_evidencia_borrada` | C07-E2, C13-E1, C13-E2, C13-E3 | 08 |
| 11 | `11_verificar_expediente.sql` | `set local role anon`: `verificar_expediente('QTP-2026-000001')` devuelve jsonb con `cadena.integra=true`, N evidencias con `sha256`; claves prohibidas ausentes (`actor_id`, `ubicacion`, `placa`, `descripcion`, `motivo`, `payload`, `alias`); número inexistente → null; se registra `auditoria_log('verify.publico')`; `registrar_acceso_evidencia` por validador → evento `evidencia_accedida`; por ciudadano sobre original ajeno → `throws_ok` | C12-E3 | 09 |
| 12 | `12_seeds_normativos.sql` | `parametros_anuales(2026).valor_smldv = 58363.50`; 5 infracciones con categoría/`cuantia_smldv`/inmoviliza esperados; ningún `fuente_normativa` en `null` en los cinco catálogos normativos y los literales de C.02/C.14 y los 5 festivos litúrgicos con `like 'PENDIENTE:%'` (INC-08/09); C.02 con 13 literales, C.24 con literal e; `valores_comparendo` C.24 2026 = 633 200 / 316 600 / 474 900 y B.03 teórico = 466 908,00; ciudades = 3 (Medellín activa con `limite`); 10 reglas Medellín 2026-II con `verificado=false`; 18 festivos 2026; 9 modelos_ia (ninguno AGPL); pesos suman 1,00; umbrales 40/70; **6 políticas de retención** (INC-20: `auditoria_ip_ua_anonimizar` con `accion='anonimizar', dias=90` y `auditoria_ip_ua_borrar` con `accion='borrar_filas', dias=365` existen las dos); idempotencia: re-ejecutar las 4 migraciones de datos no duplica filas | C03-E1, C03-E3, C04-E2, C04-E3 | 10-13 |
| 13 | `13_metricas_vistas.sql` | con `dataset_muestras` + corridas sintéticas: `v_metricas_fraude` calcula P/R/F1 por categoría; `v_metricas_clasificacion` accuracy; `v_latencias_etapas` p50/p95 por etapa; `v_integridad_cadena` = 100 %. **El archivo se escribe contra los identificadores SQL exactos aprobados en INC-24** —`vp`, `fp`, `fn`, `vn`, `precision`, `recall`, `f1`, `muestras`, `aciertos`, `accuracy`, `exactitud`, `p50_ms`, `p95_ms`, `pct_integros`—, comprobados con `has_column` antes de cualquier aserción de valor: son contrato, no propuesta, y el informe de métricas del entregable los consume tal cual. **Y comprueba INC-31**: una muestra `adversarial` en el dataset **no** entra en la matriz de confusión de `v_metricas_fraude` (los recuentos `vp+fp+fn+vn` no la cuentan) y sí aparece en el recuento de guardrails de L23 | C08-E1 (métrica de tiempo), C16-E1, C16-E2 | 05, 09 |

| 14 | `14_antifraude_calibracion.sql` | **(v3)** `has_table` de las 3 tablas nuevas y `has_column`/`col_type_is` de las 9 columnas nuevas; `senales_catalogo` con **17 filas activas** y su clave contra el patrón; **FK viva**: insertar `senales_antifraude` con una `clave` que no está en el catálogo → `throws_ok`; **trigger de pesos de dos niveles**: publicar `pesos_senales` cuyas familias no sumen 1,00 → `throws_ok`, y cuyo bloque `senales` de una familia no sume 1,00 → `throws_ok`; **trigger de catálogo**: publicar `pesos_senales` con una clave que no existe o está inactiva → `throws_ok`, y con una familia distinta a la del catálogo → `throws_ok`; **columnas generadas**: `contribucion = round(puntaje*peso,2)` y `penalizacion = round((100-puntaje)*peso,2)`, y la identidad `sum(contribucion) = 100 - sum(penalizacion)` con tolerancia ±0,05 sobre una corrida sintética completa; **trigger de coherencia de `scores` ampliado**: `score > score_bruto` → `throws_ok`, y `score` distinto del mínimo entre `score_bruto` y los topes de `vetos_aplicados` → `throws_ok`; **`mapa_forense`**: dos mapas del mismo original con modelos distintos → `lives_ok` (el UNIQUE `(reporte_id,tipo,orden)` es ahora parcial), dos con el mismo modelo → `throws_ok`; `evidencia_salida_id` apuntando a una evidencia que no es `mapa_forense` → `throws_ok`; **`calibracion_senales`**: `precision`/`recall`/`f1` generadas correctas sobre una matriz conocida, y `auc` fuera de `[0,1]` → `throws_ok`; **vistas**: `has_column` de `v_metricas_guardrails` y `v_calibracion_vigente` contra los identificadores de §15.8; **casos A y B** de `sistema-antifraude.md` §1.3 reproducidos con señales sintéticas: el A cae en `revisar` y el B en `descartar` con un veto registrado en `scores.vetos_aplicados` | C09-E1, C16-E1 y los criterios cualitativos de `sistema-antifraude.md` §11.2 | 04b, 13a, 13 |

### 10.3 Meta de cobertura

| meta | criterio | cómo se comprueba |
|---|---|---|
| Cobertura de escenarios MUST | cada escenario MUST de la spec ↔ ≥ 1 aserción nombrada con el id del escenario | comentario `-- @spec C06-E1` junto a la aserción; `sdd-verify` recorre la matriz de cobertura de la spec §2 |
| Estado del runner | `supabase test db` en verde antes de cada commit y antes de cambiar de lote | gate C17-E1 |

## 11. Contratos hacia los siguientes changes

**Propósito de la sección**: dejar por escrito qué puede hacer contra la base de datos cada consumidor del modelo (PWA, API, worker, backoffice, MCP y `pg_cron`), con qué identidad lo hace y qué tiene terminantemente prohibido, para que los changes siguientes se implementen sin renegociar el modelo.

### 11.1 PWA ciudadano — `apps/web`, route group `(ciudadano)`

| propiedad | valor | descripción |
|---|---|---|
| identidad en BD | JWT `authenticated` (usuario anónimo de Auth o con email) | es un usuario real de Supabase Auth, no un token de servicio; toda la RLS aplica |

| operación | qué hace | qué escribe o lee | restricción |
|---|---|---|---|
| **Generar el id del reporte** | crea un **uuid v4 en el cliente** (`crypto.randomUUID()`) antes de tocar la red | nada todavía: el uuid vive en la cola local de captura | **D11 (INC-02)**: es el id definitivo del reporte, no un «id de captura» descartable. Es lo que permite encolar reportes **sin red** — sin id previo no hay ruta de Storage que escribir, y la cola offline de la PWA no puede existir. Las colisiones las impide la PK de `reportes` |
| Subir evidencia | pone el archivo original en Storage antes de crear el reporte | **escribe** `evidencias-originales/<uid>/<reporte_id>/…` **con el JWT del usuario**, donde `<reporte_id>` es el uuid del paso anterior | solo su propia carpeta y con exactamente dos niveles (§6.4); no puede sobrescribir ni borrar; nunca con `service_role` |
| Crear reporte | invoca la RPC transaccional pasando el uuid que ya generó | **escribe** vía `crear_reporte(p_reporte_id := <uuid>, …)`: `reportes` (con ese `id`), `evidencias`, `analisis`, mensaje en `pgmq.q_analisis` y eventos de custodia | nunca INSERT directo en `reportes`; no puede fijar `recibido_en`, `estado` ni `autor_id`. La RPC **valida que cada `ruta_storage` empiece por `auth.uid()/p_reporte_id/`** y falla si no: es lo que hace cierta la restricción de la ruta |
| Editar perfil | cambia su nombre visible | **escribe** `perfiles.alias` | no puede tocar `perfiles.rol` (`trg_perfiles_rol`) |
| Registrar actividad | deja rastro de sus acciones | **escribe** `auditoria_log` (solo filas propias) | prohibido para JWT con `is_anonymous = true` |
| Consultar sus reportes | pantalla "mis reportes" | **lee** `v_mis_reportes` (**10 columnas desde D12/INC-06: sin `score`**); `reportes`/`evidencias`/`clasificaciones` propias por RLS; derivadas propias en Storage; catálogos; `avisos_legales` vigente | no ve reportes ajenos ni `runt_snapshot` ni originales. **Ni el score ni sus señales son legibles por el autor, ni por vista ni por tabla** (D12, INC-47): `scores` y `senales_antifraude` quedan en `—` para el ciudadano en §7.2, porque el desglose señal por señal reproduce el score y por PostgREST bastaría una consulta directa a esas tablas para calibrar falsificaciones. La retroalimentación que exige L18 la da `estado`, no el número del score |
| Seguir el estado en vivo | actualización sin recargar | **lee** Realtime `postgres_changes` sobre `reportes` filtrado `autor_id=eq.<uid>` | fallback documentado: polling de `v_mis_reportes` (GAP 🟢 de §12.2) |

**Secuencia de ingesta (contrato cerrado por D11 / INC-02).** El orden es exactamente este y no admite variantes:

| # | paso | quién | por qué en ese orden |
|---|---|---|---|
| 1 | generar `reporte_id` = uuid v4 en el cliente | PWA | sin id no hay ruta de Storage; es lo que permite encolar la captura sin red |
| 2 | subir cada binario a `evidencias-originales/<auth.uid()>/<reporte_id>/<n>.<ext>` con el **JWT del usuario** | PWA (o la API reenviando ese JWT) | la política `originales_insert_propia_carpeta` comprueba carpeta y profundidad; el WORM exige que no exista UPDATE |
| 3 | llamar a `crear_reporte(p_reporte_id := <reporte_id>, …)` con la lista de `ruta_storage` | PWA vía API | una sola llamada, transaccional: `reportes` + `evidencias` + `analisis` + mensaje pgmq + eventos de custodia. La RPC valida el prefijo `auth.uid()/p_reporte_id/` de cada ruta |

Se descartó la variante de **dos fases** (crear el reporte primero, subir después): son dos viajes de red, deja reportes vacíos si el proceso falla a mitad y es incompatible con la captura offline. Antes de D11 el segundo segmento de la ruta lo elegía el cliente y **nunca** coincidía con el `reportes.id` que generaba el servidor, de modo que el CHECK de `ruta_storage` documentaba algo que no se cumplía.

### 11.2 API FastAPI — `services/api`

| propiedad | valor | descripción |
|---|---|---|
| identidad (a) | JWT del usuario reenviado a PostgREST/Storage | para **todo** lo que pertenece al usuario; así el WORM y la RLS se conservan tal cual, y la auditoría registra al actor real |
| identidad (b) | `service_role` | **solo** para firmar URLs tras `registrar_acceso_evidencia()` y para operaciones de administración explícitas |

| operación | qué hace | qué escribe o lee | restricción |
|---|---|---|---|
| `POST /reportes` (multipart) | ingesta write-first: recibe el `reporte_id` que generó el cliente, calcula `sha256_servidor`, sube el objeto y crea el expediente en una transacción | **escribe** Storage (con el JWT del usuario, bajo `<uid>/<reporte_id>/`) y `crear_reporte(p_reporte_id := <reporte_id>, …)` | la huella se calcula al ingerir (L08); prohibido subir originales con `service_role`; la API **no inventa** el id: lo reenvía tal cual, y si el cliente no lo manda, rechaza la petición |
| `GET /evidencias/{id}/url` | entrega un enlace temporal a una evidencia | **escribe** el evento de acceso vía `registrar_acceso_evidencia()`; **lee** el objeto para firmarlo | la URL se firma **después** del evento, nunca antes; TTL 60 s originales / 300 s derivadas |
| `GET /verify/{expediente}` | verificación pública del expediente | **lee** `verificar_expediente()`; **escribe** `auditoria_log('verify.publico')` | la salida no puede contener PII (`actor_id`, `ubicacion`, `placa`, `descripcion`, `motivo`, `payload`, `alias`) |
| `POST /decisiones` | registra la decisión del validador | **escribe** `decisiones` con el JWT del validador y `via='api'` | no puede insertar con `service_role` ni a nombre de otro validador |
| Auditoría | rastro de cada llamada | **escribe** `auditoria_log` | append-only |
| Lectura general | cualquier consulta del usuario | **lee** todo lo que su JWT permita según §7 | — |
| **Prohibido** | — | — | subir/borrar originales con `service_role`; `UPDATE` de `reportes.estado`; leer `clientes_integracion.api_key_hash` fuera de `autenticar_cliente_integracion()` |

### 11.3 Worker ONNX — `services/worker`

| propiedad | valor | descripción |
|---|---|---|
| identidad en BD | conexión Postgres directa como `qtpillo_worker` (o `postgres` + `set role qtpillo_worker`) | rol `nobypassrls`: la RLS del worker es real, no un privilegio de superusuario |
| identidad en Storage | `service_role` | necesaria porque no hay políticas de lectura de originales ni de escritura de derivadas para roles de cliente |

| operación | qué hace | qué escribe o lee | restricción |
|---|---|---|---|
| Consumir la cola | toma trabajo pendiente y lo devuelve o archiva | **escribe** `pgmq.read/archive/send` en `analisis`, `sellos`, `retencion` | acceso por `grant`, no por RLS |
| Ejecutar el pipeline | corre las etapas anti-fraude, redacción, OCR, motor de reglas y VLM | **escribe** `analisis`, `analisis_etapas`, `senales_antifraude`, `scores`, `clasificaciones` (`fuente` `vlm` o `motor_reglas`), `vehiculos_reporte`, `contexto_reporte`, `evidencia_embeddings`, `sellos_tiempo` | cada clasificación debe llevar `modelo_id` y `prompt_version` (L16) |
| Completar evidencias | añade lo que el pipeline calcula | **escribe** `evidencias`: derivadas y columnas de pipeline (`phash`, `detecciones`, …) | prohibido `UPDATE` de columnas write-once (`sha256_servidor`, `ruta_storage`, `tamano_bytes`) |
| Mover el estado | avanza el reporte por la máquina de estados | **escribe** `reportes.estado` solo en las transiciones que §4.2 permite a W | no puede llevar un reporte a `aprobado` ni `rechazado` |
| Registrar en la cadena | emite los eventos de custodia de sus acciones | **escribe** `custodia_eventos` (solo acciones de W, vía función) | no puede modificar ni borrar eventos |
| Alimentar el dataset | guarda muestras de evaluación | **escribe** `dataset_muestras` y el bucket `dataset` | — |
| Leer | necesita el original y todo el contexto | **lee** originales en Storage con `service_role` y todo `public` según §7 | — |
| **Prohibido** | — | — | escribir `decisiones`; poner `aprobado`/`rechazado`; `UPDATE` de columnas write-once; borrar filas |

### 11.4 Backoffice — `apps/web`, route group `(backoffice)`

| propiedad | valor | descripción |
|---|---|---|
| identidad en BD | JWT de validador o administrador | mismo cliente Supabase que la PWA, distinto rol en `perfiles` |

| operación | qué hace | qué escribe o lee | restricción |
|---|---|---|---|
| Decidir | aprueba, rechaza, devuelve o marca duplicado | **escribe** `decisiones` (INSERT) | `validador_id = auth.uid()` **también cuando quien inserta es un administrador** (INC-21): nadie firma a nombre de otro. El validador tampoco puede decidir sobre un reporte del que es autor (C11-E1) |
| Administrar roles | cambia el rol de un usuario | **escribe** `perfiles.rol` (solo A) | debe hacerse con el JWT del administrador para que `auditoria_log` tenga actor real |
| Administrar catálogos | actualiza infracciones, valores, reglas, retención | **escribe** `configuraciones` y catálogos (solo A) | `configuraciones` es inmutable salvo `vigente_hasta`: una versión nueva es una fila nueva |
| Auditar | registra su actividad | **escribe** `auditoria_log` | append-only |
| Revisar el expediente | ve todo lo que la matriz §7 permite | **lee** `v_trazabilidad`, `v_metricas_*`, y las derivadas en Storage | — |
| **Prohibido** | — | — | `UPDATE` de `reportes.estado`, **ni siquiera por el administrador para «devolver»** (INC-15: esa política de UPDATE se elimina de §7.2; devolver es insertar en `decisiones`, y la transición la hace `decisiones_aplicar`, SECURITY DEFINER); leer originales sin pasar por la API (y por tanto sin registrar el acceso) |

### 11.5 MCP FastMCP — `services/mcp`, consumido por Innti

| propiedad | valor | descripción |
|---|---|---|
| identidad del cliente | `api_key` → `autenticar_cliente_integracion()` con scopes | la clave nunca se compara en la aplicación: se compara dentro de la función, que devuelve la fila sin `api_key_hash` |
| identidad del decisor | JWT del validador humano | obligatoria para `aprobar` y `rechazar`: ninguna integración decide por sí sola (L22) |

| operación | qué hace | qué escribe o lee | restricción |
|---|---|---|---|
| `aprobar` / `rechazar` | registra la decisión originada en la integración | **escribe** `decisiones` con `via='mcp'`, `cliente_integracion_id` y `validador_id` humano | `via='mcp'` sin `cliente_integracion_id` falla el CHECK (C15-E2) |
| Auditoría | traza cada llamada de la integración | **escribe** `auditoria_log('mcp.*')` | append-only |
| `consultar_expediente` | devuelve el expediente | **lee** `verificar_expediente()` más los campos que el scope autorice | sin el scope correspondiente no devuelve datos personales |
| `listar_reportes` | lista reportes según scope | **lee** `reportes` y vistas | — |
| `verificar_integridad` | comprueba la cadena de custodia | **lee** `verificar_cadena()` | — |
| `estadisticas` | métricas agregadas | **lee** las vistas `v_metricas_*` | — |
| **Prohibido** | — | — | decidir sin validador humano; devolver PII sin scope; escribir cualquier otra tabla |

### 11.6 `pg_cron`

| propiedad | valor | descripción |
|---|---|---|
| identidad en BD | `postgres` (owner) | única identidad no ligada a un usuario final; se justifica porque los jobs no tienen actor humano |

| operación | qué hace | qué escribe o lee | restricción |
|---|---|---|---|
| `ejecutar_retencion` | aplica las políticas de `politicas_retencion`: borra originales vencidos, anonimiza perfiles y purga expedientes | **escribe** los eventos de retención y los campos purgados | debe dejar `evidencias` y `custodia_eventos` en pie y la cadena íntegra (C13-E1/E2) |
| `reconciliar_retencion` | confirma el borrado efectivo en Storage y fija `purgado_en` | **escribe** `purgado_en` y el evento `retencion_evidencia_borrada` | el evento conserva el `sha256` para que la verificación pública siga funcionando |
| `encolar_sellos_pendientes` | manda a la cola las evidencias sin sello confirmado | **escribe** en `pgmq.q_sellos` | — |
| `ping_actividad` | mantiene viva la instancia del free tier | — | — |

### 11.7 Funciones que expone la BD (firmas)

| función | quién la puede ejecutar | firma |
|---|---|---|
| `crear_reporte` | `authenticated` | `(**p_reporte_id uuid**, p_ubicacion jsonb {lat,lng}, p_precision_gps_m numeric, p_capturado_en timestamptz, p_tap jsonb {x,y}, p_tipo_vehiculo tipo_vehiculo, p_descripcion text, p_aviso_legal_id uuid, p_consentimiento_hash text, p_cliente_version text, p_evidencias jsonb) → table(reporte_id uuid, estado estado_reporte, recibido_en timestamptz)` — `p_reporte_id` es **primer parámetro y obligatorio** (D11/INC-02): se usa como `reportes.id` y se valida contra el prefijo `auth.uid()/p_reporte_id/` de cada `ruta_storage` |
| `registrar_acceso_evidencia` | `authenticated`, `qtpillo_worker` | `(p_evidencia_id uuid, p_motivo text) → table(bucket text, ruta_storage text, ttl_segundos integer)` |
| `verificar_expediente` | `anon`, `authenticated` | `(p_numero_expediente text) → jsonb` (§5.6) |
| `verificar_cadena` | validador/administrador, `qtpillo_worker` | `(p_reporte_id uuid) → table(integra boolean, eventos integer, primera_ruptura integer, hash_cabeza text)` |
| `firmar_evento` | `qtpillo_worker` | `(p_id bigint, p_clave_firma_id uuid, p_firma bytea) → void` |
| `reintentar_analisis` | `qtpillo_worker` | `(p_analisis_id uuid, p_error_codigo text, p_error text) → estado_analisis` |
| `cancelar_analisis` | `qtpillo_worker` | `(p_analisis_id uuid) → void` |
| `buscar_near_duplicates` | `qtpillo_worker` | `(p_evidencia_id uuid, p_umbral real, p_limite int) → table(evidencia_id uuid, reporte_id uuid, similitud real)` |
| `config_vigente` | `authenticated` ¬anon, `qtpillo_worker` | `(p_clave text) → configuraciones` |
| `autenticar_cliente_integracion` | `qtpillo_worker` (API/MCP vía conexión de servicio) | `(p_api_key text) → clientes_integracion` (sin `api_key_hash`) |
| `ejecutar_retencion` | `postgres` (pg_cron) | `(p_simular boolean default false) → jsonb` |
| `reconciliar_retencion` | `postgres` (pg_cron) | `() → jsonb` |

### 11.8 Esquemas JSON compartidos

| propiedad | valor | descripción |
|---|---|---|
| ubicación | `packages/contracts/schemas/*.json` | fuente de verdad única, versionada en el repositorio |
| dialecto | JSON Schema draft 2020-12 | el que soporta `pg_jsonschema` |
| relación con la BD | son **los mismos** archivos que respaldan los CHECK `pg_jsonschema` | un único contrato para base de datos, API, worker y MCP: si el esquema cambia, falla la BD y no solo la aplicación |

| esquema | valida |
|---|---|
| `detecciones.v1` | `evidencias.detecciones` (bounding boxes y clases del detector) |
| `vlm_salida.v1` | `clasificaciones.respuesta_cruda` cuando `fuente='vlm'` |
| `motor_reglas.v1` | `clasificaciones.detalle` cuando `fuente='motor_reglas'` (incluye `regla_verificada`) |
| `score_card.v1` | `scores.score_card` (desglose explicable del score) |
| `runt_snapshot.v1` | `vehiculos_reporte.runt_snapshot` (lista blanca de claves; `propietario` prohibido) |
| `exif_saneado.v1` | `evidencias.exif_saneado` (lista blanca de etiquetas EXIF) |
| `custodia_payload.v1` | `custodia_eventos.payload` (sin PII, sin decimales) |
| `configuracion_umbrales.v1` | `configuraciones.valor` para la clave `umbrales_score` |
| **`pesos_senales.v2`** | **(v3)** `configuraciones.valor` para `pesos_senales`, ahora con estructura de dos niveles (familia → señales). **Sustituye a `configuracion_pesos.v1`**, que quedaba obsoleto al dejar de ser un mapa plano de 12 claves |
| **`umbrales_senales.v1`** | **(v3)** `configuraciones.valor` para `umbrales_senales`: función de normalización, parámetros, umbral operativo y regla de veto por señal |
| **`senal_detalle.v1`** | **(v3)** `senales_antifraude.detalle`, que en la v2 era JSONB sin esquema y por tanto no era un contrato |
| **`calibracion_curva.v1`** | **(v3)** `calibracion_senales.curva`: puntos de la curva ROC/PR resumida |
| **`modelo_parametros.v1`** | **(v3)** `modelos_ia.parametros`: hiperparámetros más la ficha de recursos (tamaño, dispositivo, resolución de entrada, latencia estimada) y la URL de la licencia |
| **`score_card.v2`** | **(v3)** `scores.score_card`. **Sustituye a `score_card.v1`**: añade peso nominal y efectivo, penalización, señales omitidas con su motivo, vetos aplicados y las tres referencias de configuración |

| artefacto generado | comando / origen | destino |
|---|---|---|
| Tipos TypeScript | `supabase gen types typescript` | `packages/contracts/src/supabase.types.ts` |
| Modelos Pydantic | generados desde los JSON Schema | `services/api`, `services/worker`, `services/mcp` |

**Nombres de columna de las vistas de métricas — contrato aprobado (INC-24).** La v1 describía estas vistas en prosa («VP/FP/FN/VN, precisión, recall, F1», «accuracy», «exactitud», «p50/p95», «% íntegros») y no fijaba **ningún identificador SQL**, con lo que la vista y su test se habrían escrito contra contratos distintos y el informe de métricas del entregable no sería reproducible. Los identificadores de abajo quedan **aprobados como contrato**: son los que crea `20260904000950_operacion.sql`, contra los que se escribe `13_metricas_vistas.sql` y los que consume el informe de métricas del reto y la herramienta MCP `estadisticas`. Cambiarlos es un cambio de contrato, no una refactorización.

| vista | columnas (identificadores SQL exactos) |
|---|---|
| `v_metricas_fraude` | `vp`, `fp`, `fn`, `vn`, `precision`, `recall`, `f1` (por categoría; universo sin `adversarial`, INC-31) |
| `v_metricas_clasificacion` | `muestras`, `aciertos`, `accuracy` |
| `v_metricas_ocr` | `muestras`, `aciertos`, `exactitud` |
| `v_latencias_etapas` | `p50_ms`, `p95_ms` (por etapa) |
| `v_integridad_cadena` | `pct_integros` (más las columnas por reporte de §3.7.7) |

### 11.9 Lo que el `service_role` NO debe hacer (contrato duro)

| # | prohibición | por qué |
|---|---|---|
| 1 | Subir, sobrescribir o borrar objetos de `evidencias-originales` fuera de `ejecutar_retencion()` | es lo único que sostiene el WORM: si `service_role` puede reemplazar un original, la huella deja de probar nada |
| 2 | Insertar o actualizar `reportes`, `evidencias`, `decisiones`, `custodia_eventos` saltando los triggers (nunca `alter table … disable trigger` fuera de tests) | los triggers son la máquina de estados, el write-once y el encadenamiento de hashes; saltarlos produce un expediente inválido y silencioso |
| 3 | Ejecutarse en el cliente (PWA/backoffice) ni en el MCP expuesto a terceros | una clave `service_role` filtrada anula toda la RLS del sistema de golpe |
| 4 | Leer `clientes_integracion` para comparar claves en la aplicación | la comparación debe ocurrir dentro de `autenticar_cliente_integracion()`, que nunca devuelve `api_key_hash` |
| 5 | Cambiar `perfiles.rol` | el cambio de rol debe hacerlo un administrador autenticado con su JWT, para que `auditoria_log` registre un actor real y no un servicio |

## 12. Decisiones resueltas y GAPs residuales

**Propósito de la sección**: dejar registradas las decisiones estructurales del modelo con su alternativa descartada y su racional, y los huecos que quedan abiertos con su severidad, su tratamiento y qué bloquean.

### 12.1 Decisiones grandes (con alternativa descartada)

| # | decisión | elegida | descartada | racional |
|---|---|---|---|---|
| D7 | Organización de esquemas (T5) | `public` único; RLS deny-by-default + REVOKE/GRANT por rol; tablas internas (`dataset_muestras`, `clientes_integracion`) sin políticas para anon/C | `public` + `interno` no expuesto al Data API | Un solo esquema en `gen types`, advisors, pgTAP y PostgREST; el aislamiento real lo dan RLS + grants (verificables en `07_rls_roles.sql`); el esquema extra añadía `.schema()` en clientes y `search_path` doble en el worker sin quitar ningún riesgo que RLS no cubra |
| D8 | Geo (T10) | PostGIS: `geography(Point,4326)` + `ciudades.limite geometry(MultiPolygon)` + GiST; geofence por `ST_Contains`; dedup por `ST_DWithin` | `lat/lng numeric` + Haversine/`earthdistance` | La ciudad (y por tanto las reglas de pico y placa) se determina por geofence en el INSERT, y el heatmap/dedup espacial del roadmap §7 se resuelven sin código propio; costo ≈ 7 MB de `spatial_ref_sys` (< 2 % del free tier) |
| D9 | Rol en RLS (claims vs helper) | helper `app_rol()` STABLE SECURITY DEFINER leyendo `perfiles`, usado como `(select app_rol())` | claim `rol` inyectado por custom access token hook | Siempre fresco (un cambio de rol aplica al instante, sin esperar refresh del JWT), testeable en pgTAP con `request.jwt.claims`, sin configuración de hook por entorno; costo: un lookup por PK cacheado por sentencia (initPlan) |
| D10 | Embedding para near-duplicates | `vector(768)` + `facebook/dinov2-base`, HNSW `vector_cosine_ops` (m=16, ef_construction=64), umbral 0,92 | `vector(384)` (dinov2-small) o SigLIP2 fijo | 768 acepta DINOv2-base y SigLIP2-base sin migración (ambos 768-d), por lo que el modelo puede cambiar registrándolo en `modelos_ia`; 3 KB/vector ≈ 0,6 MB por 200 reportes; HNSW indexa hasta 2000-d |
| D11 (resuelve INC-02) | Ruta de Storage e id del reporte | **El cliente genera el uuid v4 y `crear_reporte()` lo valida**: `p_reporte_id uuid` es el primer parámetro de la RPC, se usa como `reportes.id` y la función exige que cada `ruta_storage` empiece por `auth.uid()/p_reporte_id/` | (a) **Dos fases** — crear el reporte y subir después, con el id que devuelve el servidor. (b) **«Id de captura» del cliente en columna aparte**, dejando que el segundo segmento de la ruta sea ese id y no el del reporte | Una sola llamada y una sola transacción, y sobre todo: **la restricción de la ruta se vuelve cierta** en vez de documentar algo que no se cumple. La cola offline de la PWA lo exige — sin id previo no se pueden encolar reportes sin red, y ese es el escenario de captura del reto. La alternativa (a) cuesta dos viajes de red y deja reportes vacíos si el proceso falla a mitad; la (b) hace que la ruta deje de ser autodescriptiva y complica la limpieza de huérfanos, porque ya no se puede saber a qué reporte pertenece un objeto mirando su nombre. Las colisiones de uuid las impide la PK de `reportes` |
| D12 (resuelve INC-06) | Exposición del score al ciudadano | **Capturarlo íntegro en `scores` y no exponerlo en `v_mis_reportes`**: la vista queda en 10 columnas; el número lo ven V y A en el backoffice | (a) **Mostrar el número** al ciudadano. (b) **Mostrar una banda cualitativa** (alto/medio/bajo) | El score es la salida del ensemble anti-fraude: enseñárselo al autor le da a un defraudador **un marcador con el que calibrar falsificaciones** —subir la foto, leer el número, ajustar y repetir— y convierte el sistema en su propio banco de pruebas. La banda cualitativa es la misma señal, solo más gruesa: sigue diciendo «vas mejor que antes». La retroalimentación que exige L18 la cubre `estado`, que es lo que el ciudadano necesita saber (recibido, en revisión, aprobado, rechazado) sin revelar cómo se llegó ahí |
| D13 | Prefijo del número de expediente | **`QTP-`**, formato `QTP-YYYY-NNNNNN` | (a) Mantener el prefijo heredado de la v1, **`PIL`** (abreviatura de «piloto»). (b) Un prefijo de dominio como **`FD-`** (foto-detección) | El prefijo heredado abrevia un nombre —«piloto»— que el proyecto ya no usa: un número de expediente vive en actos administrativos y en el QR de verificación pública, así que debe ser legible dentro de diez años y apuntar al producto, no a la fase en que se escribió. `FD-` es más neutro y sobreviviría a un cambio de nombre, pero se prefirió la coherencia con el producto: quien recibe un `QTP-2026-000123` sabe qué sistema lo emitió |

### 12.2 Defaults adoptados (sin alternativa formal)

| tema | default adoptado | racional |
|---|---|---|
| `analisis_etapas` como tabla | se registran las etapas fila a fila | p50/p95 con `percentile_cont` y la métrica de tiempo de procesamiento es exigida por los criterios de aceptación |
| Consentimiento como columnas de `reportes` | `aviso_legal_id`, `consentimiento_hash`, `consentimiento_en` viven en el reporte | 1 reporte = 1 acto de consentimiento; el evento `reporte_creado` lleva ambos ids y queda en la cadena |
| `apps/web` único con route groups `(ciudadano)` / `(backoffice)` | una sola aplicación web | un deploy y un cliente Supabase; separar apps en pnpm sigue siendo barato si hiciera falta |
| Ingesta por la API (no PWA → PostgREST directo) | el `POST /reportes` pasa por FastAPI | la API calcula `sha256_servidor` al ingerir (L08, "huella al ingresar") y reenvía el JWT del usuario para conservar el WORM |
| `numero_expediente` con secuencia global | `numero_expediente_seq` compartida | formato `QTP-YYYY-NNNNNN` (D13) estable y sin colisiones entre ciudades |
| Retención vía `pg_net` + Vault con reconciliación | job que llama a Storage y luego reconcilia | alternativa disponible como fallback: cola `retencion` consumida por el worker, si `pg_net` da problemas en local |
| `vigente_hasta` de las reglas 2026-II | `2026-12-31` | cierre de semestre; se ajustará al publicarse el decreto oficial |
| Piso mínimo de `politicas_retencion.dias` | **no se fija ninguno más allá del `CHECK dias > 0` que ya existe** · **verificar con asesoría jurídica** | El `CHECK dias > 0` descarta el escenario extremo —un administrador poniendo `dias = 0` y disparando el borrado instantáneo de expedientes en la siguiente corrida de `ejecutar_retencion()`—, y todo cambio de la tabla queda registrado en `auditoria_log` con actor y momento, además de mover `actualizado_en` (§3.2.10). **Riesgo residual reconocido**: nada impide poner `dias = 1`, que a efectos prácticos destruye la evidencia de un expediente aún vivo, y el **plazo legal mínimo de conservación sigue siendo un GAP abierto** (§12.3). No se declara un piso —ni 30 ni 90 días— porque cualquier cifra sería **inventar un criterio jurídico que las fuentes del reto no dan**: los seis plazos de §8.1 están marcados **[DEFAULT]** precisamente por eso. Cuando la asesoría jurídica confirme el mínimo legal, se convierte en un `CHECK dias >= <mínimo>` por política, o en un trigger que exija justificación al bajarlo |

**Las 14 inconsistencias menores (INC-33 a INC-46) como decisiones conscientes.** El usuario las revisó el 2026-09-04 y las **acepta tal cual**, salvo las cinco marcadas como aplicadas, que se corrigieron por ser aditivas o de pura redacción y no cambiar el modelo. Quedan escritas aquí para que ninguna vuelva a aparecer como hallazgo en `sdd-verify`:

| INC | qué se acepta o se aplica | por qué |
|---|---|---|
| **INC-33** | **Aceptada**: `modelos_ia.parametros` es un JSONB **informativo, no validado** por `pg_jsonschema`. | Los cinco JSONB con esquema son contratos entre procesos; este es una ficha descriptiva por modelo, con forma distinta según el `tipo`. La reproducibilidad que persigue L16 la sostienen `version` y `prompt_version`, que sí son columnas. |
| **INC-34** | **Aceptada**: `auditoria_log.detalle` sin CHECK, a diferencia de `custodia_eventos.payload`. | La asimetría es deliberada: `auditoria_log` **sí se purga** (90 días la IP/UA, 365 la fila), mientras la cadena de custodia es perpetua. Lo que no puede purgarse es lo que debe ir sin PII por construcción. La disciplina de no volcar PII en `detalle` queda como norma de la API, no como CHECK. |
| **INC-35** | **Aceptada**: el `sha256` del aviso legal cubre solo `contenido_md`. | El objeto del consentimiento es el cuerpo del texto; el `titulo` está igualmente protegido de UPDATE por el trigger de inmutabilidad, así que no puede divergir de lo que se aceptó. |
| **INC-36** | **Aceptada**: la RLS de `sellos_tiempo` resuelve el join al autor con un `case` sobre `objetivo_tipo`. | Se documenta la condición explícita en vez de añadir una columna redundante `reporte_id`: el volumen del piloto no justifica desnormalizar, y la columna extra tendría que mantenerse sincronizada por trigger. |
| **INC-37** | **Aceptada**: `contexto_reporte.posicion_sol` y `vehiculos_reporte.runt_fuente` siguen siendo `text` + CHECK, no enums. | Funcionan igual; promoverlos obligaría a añadir dos valores al inventario de enums de §4.1 y a una migración de tipo. Se deja constancia de que son los **dos únicos** dominios cerrados fuera del inventario. |
| **INC-38** | **Aceptada**: `analisis_etapas.metricas`, `senales_antifraude.detalle`, `contexto_reporte.clima`, `osm_tags` y `mapillary` son JSONB de **observabilidad sin esquema**. | No son contratos entre procesos: los escribe y los lee el mismo worker. **Caso explícito de `mapillary`: no declara ninguna clave**, ni en la v1 ni ahora; es un volcado opaco de la respuesta del proveedor y por eso es, a la vez, el primer candidato de poda (§14.3 R-04 y paso 4 de §14.4). Si alguna vez tiene un consumidor declarado, deja de ser observabilidad y necesita esquema. |
| **INC-39** | **Aplicada** (aditiva): índice `(reporte_id, creado_en desc)` en `decisiones`. | PostgreSQL no crea índice para las FK; el backoffice consulta por `reporte_id` en cada apertura de expediente. Un índice no cambia el modelo ni ningún test. |
| **INC-40** | **Aplicada** (aditiva): `v_trazabilidad` arrastra un identificador estable `origen \|\| ':' \|\| id`. | Sin él, dos accesos idénticos son filas indistinguibles y el frontend no tiene `key` para paginar ni enlace a la fila de origen. Es una columna calculada sobre las tablas base; no las toca. |
| **INC-41** | **Aplicada** (redacción): las vistas de métricas se declaran `security_invoker` con `grant select` a **V, A y W** (§7.3). | La prosa decía «acceso V/A» y la matriz concedía `S` también al worker. No era contradictorio, pero el test podía escribirse contra la prosa y marcar como fallo un acceso legítimo. |
| **INC-42** | **Aplicada** (redacción): el lote 06 precisa `enable` en las 29 tablas y `force` solo en `custodia_eventos`, `decisiones` y `evidencias` (§9.2). | Los dos enunciados anteriores eran incompatibles y el permisivo rompía las funciones SECURITY DEFINER que escriben como owner. |
| **INC-43** | **Aplicada** en §10.2 y en `spec.md`: `01_estructura.sql` se referencia desde C17-E1 y `09_storage_politicas.sql` desde C06-E1/C06-E2. | `sdd-verify` recorre la matriz de cobertura de la spec: dos archivos sin dueño podían no ejecutarse nunca. |
| **INC-44** | **Aplicada** (redacción): la convención de §10.1 pasa a «un archivo por tema, numerado en el orden en que se validan los lotes». | La relación archivo↔lote es N:M y ya estaba declarada en la propia tabla de §10.2; solo el enunciado era inexacto. |
| **INC-45** | **Corregida en `spec.md`**: C16-E1 pasa a «5 categorías de fraude más `autentica`». | El enum tiene 6 valores; un test que asumiera `count(distinct categoria) = 5` fallaría con el dataset completo. Relacionada con INC-31, que además saca `adversarial` del universo de `v_metricas_fraude`. |
| **INC-46** | **Aceptada**: no requiere acción. | Solo deja constancia de que las vistas de métricas se reordenaron dentro de §3.7 (tablas primero, vistas después). Cambió el **orden de presentación**, no el contenido. |

### 12.3 GAPs residuales

| sev. | gap | tratamiento | bloquea a |
|---|---|---|---|
| 🔴 (apply, no planeación) | `project_ref` del proyecto Supabase del reto no visible desde el MCP de la sesión | **[DECISIÓN PENDIENTE]** el usuario provee `project_ref` (o hace `supabase link`) antes de P5; P1-P4 corren 100 % en local | fase P5 (apply remoto): `supabase db push`, `migration list`, `gen types --linked`, `get_advisors` y el escenario C17-E2. **No bloquea** P1-P4 ni C17-E1 |
| 🟡 | Rotación de dígitos de pico y placa Medellín 2026-II y textos de literales (C.02 a-m, C.14 a-e, B.03) tomados de roadmap/prensa | filas con `verificado=false` + `fuente_normativa='PENDIENTE…'`; el motor marca `regla_verificada=false`; tarea de apply: cotejar con decreto/Res. 3027 oficial y poner `verificado=true` | el paso a `verificado=true` de `reglas_pico_placa` e `infraccion_literales`, y cualquier sanción automática por C.14. **No bloquea** el modelo ni C04-E2, que precisamente verifica `verificado=false` |
| 🟡 | Plazos y base legal de retención no están en las fuentes | `politicas_retencion` con DEFAULT 90/365/30 y `base_legal` marcada **[DEFAULT]**; editable por A sin migración | la afirmación de cumplimiento en el HANDOVER y el model card. **No bloquea** C13-E1/E2, que prueban el mecanismo con los defaults |
| 🟡 | Lecturas vía PostgREST/RLS y de derivadas por validadores no quedan en la cadena | solo en `auditoria_log` (app); documentar en HANDOVER y model card | la completitud de L21 (audit log) como prueba criptográfica; queda como límite conocido y documentado |
| 🟡 | Rol `qtpillo_worker` a través del pooler de Supabase (Supavisor) | fallback contractual: `postgres` + `set role qtpillo_worker`; test en P5 | la conexión del worker en producción si el pooler no admite el rol; **no bloquea** el desarrollo local ni los tests |
| 🟡 | `pg_net` en local (`supabase start`) para `ejecutar_retencion` | `p_simular` en tests; verificación real del borrado en P5 contra el remoto; fallback cola `retencion` + worker | la verificación **real** del borrado en Storage durante P1-P4; el test `10_colas_jobs.sql` cubre el resto con `p_simular := true` |
| 🟢 | `bit_count` sobre `bit(64)` (PG ≥ 14) y `UNIQUE NULLS NOT DISTINCT` (PG ≥ 15) | PG17: disponible; `01_estructura.sql` lo comprueba | nada: resuelto por la versión de Postgres del proyecto |
| 🟢 | Realtime en free tier para "mis reportes" | fuera del modelo; la PWA puede hacer polling de `v_mis_reportes` | la actualización en vivo de L18; el fallback de polling cumple el lineamiento sin cambios en el modelo |


## 13. Inconsistencias detectadas en la versión 1

Esta sección reúne, en un solo lugar, **todo lo que no cuadra dentro del diseño de la versión 1** y que se descubrió al reescribir el documento campo por campo. No son erratas de redacción: son puntos donde dos partes del propio diseño se contradicen, donde una función usa algo que el catálogo no declara, o donde una restricción escrita impediría que el sistema funcione tal como está descrito.

**El usuario las revisó y resolvió el 2026-09-04, y el cuerpo de este documento (§1 a §12) ya incorpora las correcciones.** Esta sección deja de ser una lista de pendientes y pasa a ser el **registro histórico** de lo que estaba mal en la v1 y de cómo quedó cada punto: ninguna entrada se borra, y cada fila lleva ahora una columna final **`estado`** que dice dónde se aplicó la corrección (`corregida en §X`), que se aceptó conscientemente sin cambiar nada (`aceptada como está`, con constancia en §12.2) o que la corrección vive fuera de este documento (`corregida en spec.md`). Las columnas «efecto si se implementa tal cual» y «corrección propuesta» se conservan **en pasado**: describen el problema que había y la salida que se eligió, y son la justificación de la decisión, no una propuesta abierta.

La versión sin corregir queda archivada en `docs/sdd/reto1-modelo-datos/versiones/modelo-datos-v2-2026-09-04.md` para poder comparar el antes y el después de cada fila.

Tres decisiones del usuario en esa revisión atraviesan varias entradas y se documentan con su alternativa descartada en §12.1: **D11** (el cliente genera el uuid del reporte y `crear_reporte()` lo valida — resuelve INC-02), **D12** (el `score` no se expone al ciudadano en `v_mis_reportes` — resuelve INC-06) y **D13** (el prefijo del expediente pasa del `PIL` heredado de la v1 a `QTP-`).

Las **49** entradas consolidan los hallazgos de los siete bloques de reescritura (52 hallazgos atómicos, seis de los cuales fueron reportados por dos agentes distintos y aquí aparecen fusionados citando ambas secciones) más las **tres detectadas en la pasada de alineación posterior al reensamblado** (INC-47 a INC-49), que no son defectos de la v1 sino **desajustes entre las dos mitades** en que se repartió la aplicación de las 46 primeras correcciones: cada agente veía solo su lado y ninguno podía ver el hueco. La severidad es del consolidador, no del hallazgo original, y responde a una sola pregunta: **¿el apply puede escribir la migración sin decidir esto antes?**

| severidad | criterio |
|---|---|
| 🔴 | Si se implementa literalmente, algo **no funciona**: la función no se puede crear, el INSERT nunca pasa, o el artefacto referenciado no existe. Hay que decidir antes de escribir la migración. |
| 🟡 | El apply puede avanzar eligiendo una de dos lecturas, pero la elección **cambia el comportamiento** o deja un test sin criterio. Decidible durante el lote correspondiente. |
| 🟢 | Asimetría, omisión documental o decisión implícita. Se puede aceptar como está dejando constancia. |

---

### 13.1 Bloqueantes del apply (🔴)

| # | sección | qué está mal | evidencia | efecto si se implementa tal cual | corrección propuesta | a quién afecta | estado |
|---|---|---|---|---|---|---|---|
| INC-01 | §5.22 `verificar_expediente()` | La función se declara `STABLE` y al mismo tiempo se le exige escribir en `auditoria_log`. | §5.22: «SECURITY DEFINER … declarada `STABLE` en la v1 … escribe `auditoria_log('verify.publico', actor_tipo='anonimo')`». El escenario C12-E3 exige literalmente ese registro. | PostgreSQL prohíbe INSERT dentro de una función no `VOLATILE`: en ejecución lanza `ERROR: INSERT is not allowed in a non-volatile function`. **La función no puede existir tal como está especificada** y C12-E3 falla en el primer intento. | Declararla `VOLATILE` (el default) y, si se quiere conservar la optimización de lectura, extraer la parte de solo lectura a una función `STABLE` auxiliar. Alternativa peor: mover el registro a `services/api`, lo que debilita C12-E3 porque el rastro deja de ser una garantía de la base. | QTPILLO-SUPABASE-EXPERT (lote 09) · test `11_verificar_expediente.sql` | corregida en §5.22 |
| INC-02 | §5.7 `crear_reporte()` vs §3.3.2 `evidencias.ruta_storage` | La firma de `crear_reporte` no recibe ningún id de reporte, pero el CHECK de `ruta_storage` exige que la ruta contenga el uuid del reporte como segundo segmento. | Firma de §5.7 sin `p_reporte_id`; `reportes.id uuid default gen_random_uuid()` lo genera el servidor dentro de la transacción; CHECK de `ruta_storage` = `'^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}(_(redactada,miniatura))?\.(jpg,png,webp,heic)$'`; C06-E1 describe la subida previa a `evidencias-originales/<uid>/<rid>/…`. | La PWA sube el binario **antes** de llamar a `crear_reporte`, así que el `<rid>` de la ruta lo eligió el cliente y **nunca coincidirá** con el `reportes.id` que genera el servidor. O la ruta apunta a un reporte inexistente, o el segundo segmento no es el id del reporte y el CHECK documenta algo que no se cumple. Rompe C06-E1 y la política de storage `originales_insert_propia_carpeta`. | Añadir `p_reporte_id uuid` a la firma de `crear_reporte`, validando que la ruta de cada evidencia empiece por `auth.uid()/p_reporte_id/`. Alternativa: documentar que el segundo segmento es un «id de captura» del cliente y añadir la columna que lo guarde. **Es decisión de diseño, no de redacción.** | QTPILLO-SUPABASE-EXPERT (lotes 03 y 09) · QTPILLO-API-EXPERT · PWA · test `03_reportes_write_first.sql` | corregida en §5.7 (D11), §6.4, §10.2 y §11.1 |
| INC-03 | §3.3.2 `evidencias` vs §5.23 / §5.24 | `ejecutar_retencion()` guarda el `request_id` de `pg_net` en `evidencias.purga_request_id` y `reconciliar_retencion()` lo lee, pero **esa columna no existe** en el catálogo de `evidencias`. | §5.23 paso 1 y §5.24 paso 1 la nombran; el catálogo de campos de `evidencias` solo declara `purgado_en`. Verificado: `purga_request_id` no aparece en ninguna fila de la tabla de campos. | El ciclo asíncrono de borrado no se puede cerrar: `reconciliar_retencion()` no tiene dónde buscar las peticiones pendientes. **C13-E1 no es implementable** tal como está descrito. | Añadir `purga_request_id bigint null` (el tipo que devuelve `net.http_delete`) al catálogo de `evidencias`, escribible **solo** por `ejecutar_retencion()` / `reconciliar_retencion()` (SECURITY DEFINER, owner `postgres`) y por tanto fuera de la lista de columnas actualizables por `W`. | QTPILLO-SUPABASE-EXPERT (lotes 03 y 08) · test `10_colas_jobs.sql` | corregida en §3.3.2, §7.2 y §9.2 |
| INC-04 | §3.4.3 `senales_antifraude.clave` vs §8.4 seed de `configuraciones` | El CHECK `~ '^[a-z_]{3,40}$'` rechaza la clave `c2pa_valida`, que el propio catálogo enumera y a la que el seed de pesos asigna 0,05. | La celda de `clave` lista `c2pa_valida` entre las 12 claves esperadas; §8.4 `pesos_senales` incluye `c2pa_valida 0.05` en los 12 pesos que suman 1,00. El patrón admite solo minúsculas y guion bajo: el dígito `2` no pasa. **Verificado en ambos parciales.** | Ningún INSERT de esa señal pasa el CHECK. La señal nunca se registra, pero su peso sigue configurado: el `score` queda **sistemáticamente 5 puntos por debajo** de lo que la configuración describe, sin que nada lo advierta. Envenena C09-E1 y las métricas de `v_metricas_fraude`. | Ampliar el patrón a `^[a-z][a-z0-9_]{2,39}$` — sigue prohibiendo mayúsculas, espacios y guiones, y admite dígitos en posición no inicial. Alternativa peor: renombrar la clave, lo que obliga a tocar el seed y pierde el nombre del estándar (C2PA). Test en `05_maquina_estados.sql` (el archivo de §10.2 que valida el lote 04, donde vive `senales_antifraude`): `lives_ok` con `clave='c2pa_valida'`, `throws_ok` con `clave='C2PA'`. | QTPILLO-SUPABASE-EXPERT (lote 04) · QTPILLO-PIPELINE-EXPERT | corregida en §3.4.3 |
| INC-05 | §5.3 `custodia_payload_valido()` vs §3.5.1 y §5.15 (reportado en dos bloques) | La lista negra del CHECK incluye `motivo`, y el payload que emite la decisión lleva la clave `hash_motivo`. La v1 **no dice** si la comparación es por igualdad exacta de clave o por subcadena. | §5.3 lista negra `{… direccion, placa, descripcion, motivo}`; §5.15 `decisiones_aplicar` emite `payload = {decision_id, accion, codigo_confirmado, score_id, hash_motivo}`; §5.21 `registrar_acceso_evidencia` emite `motivo_codigo`. | Si el apply implementa la comparación por subcadena (`key like '%motivo%'`), **toda decisión humana falla** y la escritura del expediente queda bloqueada: C11-E1, C11-E3 y C12-E2 caen juntas. El texto reescrito de §5.3 ya fija la igualdad exacta como única lectura compatible con los emisores, pero la v1 no lo declaraba y **la migración debe pinchar la semántica explícitamente**. | Escribir en la migración del lote 05 `key = any(lista)` (igualdad exacta del nombre de clave, nunca `like`) y añadir a `06_custodia_cadena.sql` un caso positivo con `hash_motivo` y uno negativo con `motivo`. | QTPILLO-SUPABASE-EXPERT (lote 05) · QTPILLO-API-EXPERT | corregida en §5.3 |
| INC-06 | §3.7.8 vista `v_mis_reportes` | La vista se referencia desde §3.4, §3.5, la matriz §7 y el plan de migraciones, pero la v1 **nunca declara sus columnas de salida ni su `security_invoker`**. | Referenciada en §3.4 (columnas de `analisis` visibles al autor), §3.5 (columnas de `decisiones`), §7.3 («la única superficie de lectura del ciudadano») y en el lote 05 `…_operacion.sql`. Las 11 columnas del bloque 3.7.8 de esta v2 son una **reconstrucción** a partir de esas referencias y de C14-E1, no una lectura literal de la v1. | El apply no tiene contrato que implementar: cada implementador expondría columnas distintas, y como es la **única** superficie por la que el ciudadano lee `analisis` y `decisiones`, una columna de más filtra lo que L07 prohíbe mostrarle. C14-E1 queda sin criterio verificable. | Aprobar explícitamente la lista de 11 columnas propuesta en §3.7.8 con `security_invoker = true`, o marcar cuáles quedan fuera, **antes** de escribir `20260904000950_operacion.sql`. | QTPILLO-SUPABASE-EXPERT (lote 05) · PWA `(ciudadano)` · test `07_rls_roles.sql` | corregida en §3.7.8 (D12) |
| INC-47 | §7.2 filas 18-19 (`senales_antifraude`, `scores`) vs §3.7.8 (D12) | **Quitar `score` de `v_mis_reportes` no implementaba D12**: la matriz de §7.2 seguía concediendo al ciudadano lectura **directa** sobre las dos tablas que contienen el score y su desglose. | §7.2 fila 18 decía `S p` para C con la observación «el ciudadano ve las señales de su propio reporte»; fila 19 decía `S p` con «append-only…». Las fichas §3.4.3 y §3.4.4 ya declaraban `C/Ca = —` en su bloque RLS, y §11.1 seguía listando `senales_antifraude` entre lo que el ciudadano «lee por RLS»: **tres partes del documento decían tres cosas distintas sobre el mismo permiso**. Detectada por dos agentes de forma independiente al aplicar las correcciones. | La decisión del usuario quedaba **anulada en la práctica**: un defraudador consulta `scores` y `senales_antifraude` por PostgREST y recupera el número **y su desglose señal por señal**, que es aún más útil que el score para calibrar falsificaciones por ensayo y error — la suma de `contribucion` *es* el score, y saber qué señal puntúa bajo dice exactamente qué corregir en el siguiente intento. Es el ataque que el ensemble anti-fraude existe para frenar. | Dejar en `—` la columna C (y Ca) de las filas 18 y 19 de §7.2, con observación que remita a D12, y quitar `senales_antifraude` de la lista de lecturas del ciudadano en §11.1. **Seguro para `v_mis_reportes`**: siendo `security_invoker = true` correría con los permisos del llamante, pero tras D12 sus 10 columnas salen solo de `reportes`, `analisis` y `decisiones` (§3.7.8), así que ninguna de las dos tablas revocadas participa de su definición. | QTPILLO-SUPABASE-EXPERT (lote 06) · PWA `(ciudadano)` · test `07_rls_roles.sql` | corregida en §7.2 y §11.1 (nota de respaldo en §3.7.8 y §7.3) |

---

### 13.2 Importantes (🟡)

| # | sección | qué está mal | evidencia | efecto si se implementa tal cual | corrección propuesta | a quién afecta | estado |
|---|---|---|---|---|---|---|---|
| INC-07 | §3.2.1 `infracciones.smldv` vs §3.2.3 `parametros_anuales.smldv` | Dos columnas con el **mismo nombre**, unidades y tipos distintos, que además se multiplican entre sí. | `infracciones.smldv numeric(6,2)` = NÚMERO de salarios diarios (p. ej. 15). `parametros_anuales.smldv numeric(12,2) generated` = PESOS por día (58 363,50). `valores_comparendo.valor_teorico` las cruza. | Alto riesgo de que alguien las cruce mal en una vista, en el MCP o en un informe, produciendo cuantías incorrectas en un acto administrativo. No falla ningún test, que es lo peligroso. | Renombrar una de las dos en la migración del lote 02: `infracciones.cuantia_smldv` (unidades) frente a `parametros_anuales.valor_smldv` (pesos). | QTPILLO-SUPABASE-EXPERT (lote 02) · MCP · backoffice | corregida en §3.2.1 y §3.2.3 |
| INC-08 | §3.2.2 `infraccion_literales.verificado`, §3.2.7 `dias_no_habiles.verificado` | Dos de las cinco columnas `verificado` del modelo se declaran `default false` **sin `not null`**. | `infracciones.verificado`, `valores_comparendo.verificado` y `reglas_pico_placa.verificado` sí son `not null default false`. | Un `verificado is null` es un tercer estado no previsto que rompe cualquier filtro `where not verificado`: filas no verificadas se colarían como si lo estuvieran. | Declarar `not null default false` en las cinco por igual. | QTPILLO-SUPABASE-EXPERT (lote 02) · test `12_seeds_normativos.sql` | corregida en §3.2.2 y §3.2.7 |
| INC-09 | §3.2.2 y §3.2.7 `fuente_normativa` | Nullable en `infraccion_literales` y `dias_no_habiles`, `not null` en `infracciones`, `valores_comparendo` y `reglas_pico_placa`. | Comparación directa de las cinco declaraciones. | Si es deliberado (los literales y los festivos litúrgicos pueden no tener cita), no pasa nada, pero hoy no consta como decisión. Si no lo es, hay dos catálogos normativos sin trazabilidad de fuente, contra la convención de §8.0. | Documentarlo como decisión, o homogeneizar a `not null` usando el marcador `PENDIENTE:` que ya se emplea en `reglas_pico_placa`. | QTPILLO-SUPABASE-EXPERT (lote 02) | corregida en §3.2.2 y §3.2.7 |
| INC-10 | §3.2.6 `reglas_pico_placa.digitos` | El CHECK escrito no expresa lo que dice su propia glosa. | CHECK `digitos <@ '{0,…,9}'` con la glosa «(vacío permitido si `verificado=false`)». El CHECK admite el arreglo vacío **siempre**; la condición ligada a `verificado` no existe. | Una regla marcada como verificada puede quedarse sin dígitos, y el motor determinístico **nunca imputaría C.14** para esa ciudad y ese día, en silencio. | Si la intención es la de la glosa, el CHECK debe ser `cardinality(digitos) > 0 or not verificado`. | QTPILLO-SUPABASE-EXPERT (lote 02) · QTPILLO-PIPELINE-EXPERT | corregida en §3.2.6 |
| INC-11 | §3.2.10 `politicas_retencion.actualizado_en` y convención de §1 (fusión de dos hallazgos) | `actualizado_en` se enumera sin tipo, sin nulabilidad y sin default; y nueve catálogos no declaran el `creado_en` que la convención del encabezado da por general. | La convención de §1 dice «`creado_en timestamptz not null default now()`», pero `infracciones`, `infraccion_literales`, `parametros_anuales`, `valores_comparendo`, `ciudades`, `reglas_pico_placa`, `dias_no_habiles`, `modelos_ia` y `politicas_retencion` no la declaran. §5.16 confirma que `set_actualizado_en()` sí se aplica a `politicas_retencion`. | El apply puede escribir el DDL de varias formas. Hoy no se puede responder «¿cuándo se cargó esta tarifa?» sin mirar el nombre de la migración. | Declarar `actualizado_en timestamptz not null default now()` en `politicas_retencion`, y decidir: o acotar la convención a «tablas transaccionales», o añadir `creado_en` a los nueve catálogos. | QTPILLO-SUPABASE-EXPERT (lote 02) | corregida en §3.2.10 y §1 |
| INC-12 | §3.1.2 `avisos_legales` RLS vs §7.2 | La ficha de la tabla omite `W` en la lista de SELECT; la matriz §7 sí le concede `S` al worker. | §3.1.2: `S → anon, C, V, A`. §7.2 fila 2: `avisos_legales … W: S`. La regla general de §3.2 dice «RLS de todos los catálogos: S → anon, C, V, A, W». | Dos fuentes contradictorias para la misma política: el test `07_rls_roles.sql` se escribiría contra una u otra y fallaría contra la implementación. | Unificar en §3 añadiendo `W` a la lista de SELECT, que es lo coherente con la regla general y con §7.2. | QTPILLO-SUPABASE-EXPERT (lote 06) | corregida en §3.1.2 |
| INC-13 | §7.2 `configuraciones` / `politicas_retencion` | La matriz agrupa las dos tablas en una sola fila con `U c` (columnas restringidas, «ver §3»), pero §3 solo define la restricción para `configuraciones`. | §3.2.9 restringe el UPDATE de `configuraciones` a `vigente_hasta`; `politicas_retencion` no tiene trigger de inmutabilidad y §12 la declara «editable por A sin migración». | El apply no sabe qué columnas restringir en `politicas_retencion`: o la deja abierta (correcto, pero no consta) o le aplica la restricción de `configuraciones` (rompe el ajuste de plazos sin migración). | Separar las dos tablas en la matriz: `configuraciones` con `U c` y `politicas_retencion` con `U` pleno, o nombrar qué columnas restringe `c` en cada una. | QTPILLO-SUPABASE-EXPERT (lote 06) | corregida en §7.2 |
| INC-14 | §3.3.1 `reportes.decision_final_en` vs §4.2 vs §5.15 (fusión de dos hallazgos) | No está claro **quién** fija `decision_final_en` ni si se fija al marcar `duplicado`. | §3.3.1: «lo fija el trigger de decisiones». §4.2 asigna `decision_final_en = now()` también en `en_analisis → descartado`, ejecutada por `W` sin pasar por `decisiones`, y dice «en aprobado/rechazado». §3.5.1 y §5.15 dicen «en aprobado/rechazado/**duplicado**». | `decision_final_en` es el **ancla de la retención** (`desde_evento='decision_final'`). Si no se fija para los duplicados, la política `expediente` nunca los alcanza y **los reportes duplicados no se purgan jamás**, aunque §4.2 los liste como origen válido de la transición a `purgado`. Choca con L06 y con C13-E2. | Unificar: (a) `reportes_transicion_estado` la fija al entrar en `descartado`; (b) `decisiones_aplicar` la fija al entrar en `aprobado`, `rechazado` o `duplicado`. Definir explícitamente si el `duplicado` marcado por `W` (sin decisión humana) también la fija. | QTPILLO-SUPABASE-EXPERT (lotes 03 y 05) · test `10_colas_jobs.sql` | corregida en §3.3.1, §4.2 y §5.15 |
| INC-15 | §3.3.1 RLS de `reportes` vs §4.2 (fusión de dos hallazgos) | La RLS concede a `A` un UPDATE directo `estado → devuelto` sobre `error_analisis`, y además §4.2 le concede el salto directo `error_analisis → en_analisis`; pero §5.15 dice que esa transición la hace un trigger SECURITY DEFINER, y las filas siguientes de §4.2 la describen en dos pasos. | §3.3.1 RLS: `A` puede `estado → devuelto` sobre `error_analisis`. §4.2 fila `error_analisis`: «W (reintento) / **A (`devolver` → nuevo análisis)**», pero las filas siguientes definen `error_analisis → devuelto` (por `decisiones_aplicar`) y `devuelto → en_analisis`. | Tres vías incompatibles para la misma transición. La superficie de UPDATE directo del administrador contradice C11-E2, que exige que V/A **no** puedan mover `estado` a mano. Un test escrito según §4.2 fila 503 fallaría. | Decidir una sola: si `decisiones_aplicar` es SECURITY DEFINER, **eliminar la política de UPDATE de `A`** (menos superficie, coherente con C11-E2) y dejar la fila de §4.2 como «W (reintento)». Recomendado. | QTPILLO-SUPABASE-EXPERT (lotes 03, 05 y 06) · test `05_maquina_estados.sql` | corregida en §3.3.1, §4.2 y §7.2 |
| INC-16 | §3.3.1 `reportes.ciudad_id` vs §5.11 (fusión de dos hallazgos) | La spec y §3.3 nombran un trigger `reportes_asignar_ciudad`; §5 no define esa función en ningún punto y mete la lógica dentro de `reportes_antes_insert`. | §3.3.1 y el artefacto de C04-E1 dicen `reportes_asignar_ciudad` (PostGIS); §5.11 describe `ciudad_id := (select codigo_dane from ciudades where activa and ST_Contains(...))` dentro de `reportes_antes_insert`. El lote 03 de §9.2 lista **los dos**. | Hay un artefacto nombrado en la spec que no existe en el diseño. El `has_function` de `01_estructura.sql` buscaría un trigger inexistente y el gate C17-E1 fallaría. | Elegir uno y propagarlo. Si se conserva `reportes_antes_insert` como trigger único, actualizar §3.3.1, C04-E1 y el lote 03; si se separa, definir `reportes_asignar_ciudad` en §5 con su orden de ejecución relativo (más testeable de forma aislada). | QTPILLO-SUPABASE-EXPERT (lote 03) · spec C04-E1 · tests `01` y `03` | corregida en §5.11 |
| INC-17 | §3.4.1 RLS de `analisis` | La política INSERT atribuye la escritura a `encolar_analisis`, que es un trigger AFTER INSERT **sobre esa misma tabla**. | §3.4.1: «I → sistema (trigger `encolar_analisis`) y A (`devolver`)». §5.8 y el lote 08 definen `encolar_analisis` como trigger AFTER INSERT en `analisis`; quien inserta la v1 es `crear_reporte()` y la v N+1 el trigger `decisiones_aplicar`. | Describe una recursión imposible y confunde a quien escriba la política INSERT. Además «A (`devolver`)» sugiere un INSERT directo del administrador, que §4.2 prohíbe. | Redactar: «I → `crear_reporte()` (v1, SECURITY INVOKER bajo la política del ciudadano) y `decisiones_aplicar()` (v N+1, SECURITY DEFINER); ningún rol inserta directamente. `encolar_analisis` es el trigger AFTER INSERT que encola y fija `msg_id`». No cambia ninguna política real. | QTPILLO-SUPABASE-EXPERT (lote 06) | corregida en §3.4.1 |
| INC-18 | §4.1.5 enum `etapa_analisis` vs §4.3 (fusión de dos hallazgos) | El orden de declaración del enum no coincide con el orden de ejecución. | Enum: `… runt, clasificacion_vlm, motor_reglas, score, embeddings, miniatura`. §4.3: `… runt → motor_reglas → clasificacion_vlm → embeddings → miniatura → score`. Mismos 16 valores, dos intercambiados y `score` desplazado. | El orden natural de un enum en PostgreSQL es el de declaración: cualquier `order by etapa` en un tablero o en `v_latencias_etapas` muestra las etapas en una secuencia que no es la real. `score` importa además semánticamente: consume el resultado de todas las demás. | Declarar el enum en el orden de §4.3 en el lote 02 (que aún no está aplicado) **y** dejar la nota normativa: nunca ordenar por el enum, siempre por `analisis_etapas.orden`, que se llena desde `configuraciones('pipeline').etapas`. | QTPILLO-SUPABASE-EXPERT (lote 02) · backoffice | corregida en §4.1.5 |
| INC-19 | §3.4.6 `vehiculos_reporte.placa_confianza` | `numeric(5,4)` **sin CHECK de rango**, mientras `clasificaciones.confianza`, del mismo tipo, sí lleva `CHECK 0..1`. | Comparación directa de las dos declaraciones. | Nada impide registrar una confianza de OCR de `9.9999`, que contaminaría `v_metricas_ocr` sin dejar rastro de por qué. | Añadir `CHECK (placa_confianza between 0 and 1)` en el lote 04, **antes de que existan datos**. | QTPILLO-SUPABASE-EXPERT (lote 04) · QTPILLO-PIPELINE-EXPERT | corregida en §3.4.6 |
| INC-20 | §3.2.10 `politicas_retencion` vs §5.23 política `auditoria_ip_ua` | La política necesita dos acciones y dos plazos; la tabla solo admite uno de cada. | §5.23: «`auditoria_ip_ua` → `ip/user_agent := null` a 90 días **y** DELETE a 365». `politicas_retencion` tiene una sola columna `dias` y una sola `accion accion_retencion`. | Una fila no puede expresar las dos reglas. El valor `borrar_filas` del enum se queda sin fila que lo use, o la tiene a costa de perder la de `anonimizar`: en cualquier caso **una de las dos mitades de L06 no se ejecuta**. | Partir en dos filas con claves distintas: `auditoria_ip_ua_anonimizar` (`accion='anonimizar', dias=90`) y `auditoria_ip_ua_borrar` (`accion='borrar_filas', dias=365`). No toca el esquema. | QTPILLO-SUPABASE-EXPERT (lotes 02, 08 y 10) · test `10_colas_jobs.sql` | corregida en §8.1 |
| INC-21 | §3.5.1 RLS de `decisiones` vs §7.2 | La ficha exige `validador_id = auth.uid()` para el INSERT de V y A; la matriz concede `S · I` a `A` **sin** esa condición. | §3.5.1: «I → V/A con `validador_id = auth.uid()`». §7.2: `A: S · I`, mientras que en la columna de V sí aparece la condición. | Deja ambiguo si un administrador puede insertar una decisión a nombre de otro validador. La lectura permisiva contradice L22 y C11-E1: el «quién» debe ser quien realmente decidió. El trigger exige rol de validación y no-autoría, pero **no cubre la suplantación entre validadores**. | Unificar y fijar la condición `validador_id = auth.uid()` también para A. | QTPILLO-SUPABASE-EXPERT (lote 06) · test `08_decisiones.sql` | corregida en §7.2 |
| INC-22 | §3.5.1 `decisiones.motivo` vs §8 política `expediente` | El texto libre del validador no se purga nunca. | La política `expediente` cubre «reporte + derivados + contexto + placa»; §5.23 detalla la purga y **no** menciona `decisiones`. `motivo` es texto libre de hasta 2000 caracteres escrito por una persona. | Puede contener datos identificables de terceros y sobrevive indefinidamente, pese a L07 y a la política de 365 días. Riesgo legal real, no teórico. | Decidir explícitamente: conservarlo por debido proceso (L03), o anularlo al purgar el expediente dejando solo el `hash_motivo` que ya guarda la cadena. Documentar la elección en §8.1. | QTPILLO-SUPABASE-EXPERT (lote 08) · decisión de negocio / jurídica | corregida en §8.1 (y §5.23) |
| INC-23 | §3.6.3 `claves_firma` | Tipos y defaults elididos: `nombre text UNIQUE` (sin `not null`), `vigente_desde timestamptz` (sin default), `creado_en` (sin tipo ni default). | La v1 describe la tabla en prosa, no en declaración de columnas. | El apply puede escribir el DDL de varias formas. Un `nombre` nulo con UNIQUE es legal en PostgreSQL y admitiría **varias filas sin nombre**. | Completar la declaración aplicando la convención de §1 (`creado_en timestamptz not null default now()`) y decidir si `nombre` y `vigente_desde` llevan `not null`. | QTPILLO-SUPABASE-EXPERT (lote 05) | corregida en §3.6.3 |
| INC-24 | §3.7.3 a §3.7.7 vistas de métricas | La v1 describe las vistas en prosa y **no fija ningún identificador SQL** de columna. | La v1 dice «VP/FP/FN/VN, precisión, recall, F1», «accuracy», «exactitud», «p50/p95», «% íntegros». Los nombres usados en esta v2 (`vp`, `fp`, `fn`, `vn`, `precision`, `recall`, `f1`, `muestras`, `aciertos`, `accuracy`, `exactitud`, `p50_ms`, `p95_ms`, `pct_integros`) son una **propuesta**, no una lectura literal. | El test `13_metricas_vistas.sql` depende de esos nombres: sin fijarlos, el test y la vista se escriben contra contratos distintos y el informe de métricas del entregable no es reproducible. | Aprobar los nombres propuestos antes de escribir `20260904000950_operacion.sql`. | QTPILLO-SUPABASE-EXPERT (lote 05) · informe de métricas del reto | corregida en §11.8 y §10.2 |
| INC-25 | §3.7.6 `v_latencias_etapas` | «Por etapa y total por análisis» es ambiguo. | No se sabe si el total es un conjunto de filas extra (una etapa sintética `total`, imposible con el enum `etapa_analisis`) o columnas adicionales repetidas en cada fila. Aquí se modeló como columnas (`total_p50_ms`, `total_p95_ms`). | Dos formas incompatibles de consumir la vista desde el backoffice y desde el informe de métricas de C08-E1. | Decidir: columnas agregadas repetidas, o una segunda vista `v_latencias_analisis`. | QTPILLO-SUPABASE-EXPERT (lote 05) · backoffice | corregida en §3.7.6 |
| INC-26 | §3.7.7 `v_integridad_cadena` vs C16-E2 | Las columnas de la vista no están alineadas entre la v1 y la spec. | La v1 menciona `integra` y `eventos` por reporte más un «% íntegros» agregado, sin decir si vive en la misma vista; C16-E2 exige además listar `primera_ruptura`; `verificar_cadena` devuelve también `hash_cabeza`, que ninguna de las dos fuentes pide exponer. | El test de C16-E2 no tiene contrato. Exponer `hash_cabeza` sin decidirlo publica un dato de la cadena que quizá no deba salir de la base. | Declarar las 5 columnas (o 4 más una vista agregada aparte) y decidir explícitamente si `hash_cabeza` se expone. | QTPILLO-SUPABASE-EXPERT (lote 05) · MCP `verificar_integridad` | corregida en §3.7.7 |
| INC-27 | §3.7.1 `dataset_muestras.literal_esperado` | No tiene FK compuesta a `infraccion_literales`, mientras `clasificaciones.literal` sí la lleva. | Comparación de las dos declaraciones; C03-E2 exige la FK compuesta `(codigo_infraccion, literal)`. | Permite curar una muestra con un literal que **no existe** para su código, contra el que ninguna clasificación podrá acertar nunca: la métrica de C16 mediría un fallo imposible de corregir. | Añadir FK compuesta `(codigo_esperado, literal_esperado) → infraccion_literales`, coherente con C03-E2. | QTPILLO-SUPABASE-EXPERT (lote 05) · curación del dataset | corregida en §3.7.1 |
| INC-28 | §3.7.1 y §3.7.2, CHECK asimétricos | Cuatro CHECK presentes en el resto del modelo faltan aquí: (a) `dataset_muestras.placa_esperada` sin el formato `~ '^[A-Z]{3}[0-9]{2}[0-9A-Z]$'` que sí tiene `vehiculos_reporte.placa`; (b) `dataset_muestras.sha256` y `clientes_integracion.api_key_hash` sin el CHECK hex64 de `evidencias.sha256_servidor`; (c) `clientes_integracion.prefijo_clave` dice «8 chars visibles» sin CHECK de longitud; (d) `dataset_muestras.licencia` sin el CHECK que sí tiene `modelos_ia.licencia`. | Comparación campo a campo contra las declaraciones homólogas. | El caso (a) es el grave: una placa esperada mal formada produce un **falso fallo de OCR indistinguible de un error real del modelo**, y contamina la métrica que evalúa el reto. | Homogeneizar los cuatro CHECK en el lote 05. | QTPILLO-SUPABASE-EXPERT (lote 05) · informe de métricas | corregida en §3.7.1 y §3.7.2 |
| INC-29 | §3.7.2 `clientes_integracion.nombre` | UNIQUE sin `not null`, a diferencia de otros catálogos con clave natural. | La v1 declara `nombre text unique`. | Dos filas con `nombre = null` son admisibles bajo UNIQUE estándar: dos clientes de integración anónimos e indistinguibles en `auditoria_log`. | Declarar `nombre text not null unique`. | QTPILLO-SUPABASE-EXPERT (lote 05) | corregida en §3.7.2 |
| INC-30 | §3.7.2 `clientes_integracion.activo` | `default true` sin `not null`. | La v1 declara `activo boolean default true`. | Un `activo = null` no es `false`: el filtro de autenticación debe tratarlo explícitamente o la credencial queda en un limbo en el que ni funciona ni está revocada. Afecta a C15-E1. | Declarar `activo boolean not null default true`. | QTPILLO-SUPABASE-EXPERT (lote 05) · MCP | corregida en §3.7.2 |
| INC-31 | §3.7.1 `etiqueta_fraude` vs §3.7.3 `v_metricas_fraude` | La columna generada `(categoria <> 'autentica')` marca como fraude la categoría `adversarial`. | Enum `categoria_muestra` incluye `adversarial` (muestras de prompt injection contra el VLM, L23). | Una muestra adversarial cuenta como fraude en la matriz de confusión aunque el ataque que prueba sea de *prompt injection*, no de manipulación de imagen. **Sesga precisión y recall** de la métrica que evalúa el reto. | Decidir: excluir `adversarial` del universo de `v_metricas_fraude` y medirla en una vista de guardrails aparte, o documentar el sesgo en el informe. | QTPILLO-SUPABASE-EXPERT (lote 05) · informe de métricas | corregida en §8.5 y §10.2 |
| INC-32 | §9 plan de migraciones vs `spec.md` C17-E1 | **El número de migraciones no coincide**: la spec dice 17, el plan lista 20. | C17-E1: «las **17** migraciones + `seed.sql` MUST aplicarse sin error». §9.2 lista 20 archivos de migración (2 en el lote 01, 2 en el 02, 2 en el 03, 1 en el 04, 3 en el 05, 2 en el 06, 1 en el 07, 2 en el 08, 1 en el 09 y 4 de datos en los lotes 10-13) más `seed.sql` = 21 filas. **Recuento verificado sobre la tabla de §9.2.** | El gate C17-E1 se evalúa contra un número equivocado: o falla siempre, o se «arregla» borrando migraciones legítimas. | Corregir la spec a «las 20 migraciones + `seed.sql`», o quitar el número del escenario y verificar con `supabase migration list` contra el contenido de `supabase/migrations/`. **Requiere tocar `spec.md`, fuera del alcance de esta reescritura.** | QITS-ORCHESTRATOR (re-ejecución de `sdd-spec`) · `sdd-verify` | corregida en spec.md |
| INC-48 | Inventario del modelo vs §14 | **Las dos mitades del documento quedaron con inventarios de campos distintos.** El Inventario del encabezado decía 399 campos (352 columnas de tabla + 47 salidas de vista); §14 decía 389, y además se contradecía consigo misma. | El Inventario: «399 = 352 columnas de tabla + 47 salidas de vista; 223 MUST, 96 SHOULD, 33 MAY». §14 párrafo introductorio: «389 campos … 342 columnas de tabla, 222 MUST … 47 salidas de vista» (342+47=389, pero 342≠343). §14 «Ajuste del recuento»: «389 … 343 columnas de tabla (223 MUST) y 46 salidas de vista». §14.3: «120 campos SHOULD/MAY (33 MAY y 87 SHOULD)», que no cuadra con 96+33=129. Efecto colateral de repartir la reescritura en dos mitades: ningún agente veía la cifra del otro lado. | Un lector que use §14 para decidir un recorte parte de un universo equivocado, y el «margen de recorte» aparece un 7 % más pequeño de lo que es. Ninguna migración depende del número, pero el documento pierde autoridad justo en la sección que existe para negociar alcance. | Alinear §14 con el Inventario tomando como buena la cifra verificada por conteo de filas del documento reensamblado: **399 = 352 + 47**, con 223 MUST / 96 SHOULD / 33 MAY. Corregir de paso el desglose de §14.3 (129 SHOULD/MAY, de los que los 13 bloques enumeran 40 candidatos) y el «Los 6» de R-13, que enumera ocho tablas. | redacción del documento · quien use §14 para decidir recortes | corregida en §14, cifra verificada por conteo |
| INC-49 | §8 seeds y §10.2 tests vs §3.2 (INC-07, INC-08/09) | **Los renombrados y los `not null` de INC-07 y INC-08/09 se aplicaron en §3 pero no en §8 ni en §10.2.** | §8.1 sembraba «`smldv` = 58 363,50 (columna generada)» y §8.2 «`smldv = 15`» / «`smldv = 8`», nombres que INC-07 sustituyó por `parametros_anuales.valor_smldv` (pesos por día) y `infracciones.cuantia_smldv` (número de salarios). §10.2 arrastraba lo mismo en `02_catalogos.sql` («`smldv` generada = `round(smmlv/30,2)`; `valor_teorico` = smldv × infracción») y en `12_seeds_normativos.sql` («`parametros_anuales(2026).smldv`»). Además, INC-08/09 dejó `fuente_normativa` **`not null`** en `infraccion_literales` y `dias_no_habiles`, y sus filas de seed seguían descritas con fuentes que en la práctica se sembraban en `null`. | La migración de datos del lote 11 escrita contra §8 falla al arrancar: `column "smldv" does not exist`. Y las filas de literales y de festivos litúrgicos violan el `not null`, de modo que **el lote de seeds no aplica** y C03-E1/C03-E3/C04-E2 no llegan a evaluarse. Es el caso peligroso de una corrección aplicada a medias: el DDL es correcto y el DML que lo puebla, no. | Propagar los nombres `cuantia_smldv` / `valor_smldv` a §8.1, §8.2 y a los tests `02` y `12` de §10.2; sustituir los `null` de `fuente_normativa` por el marcador `'PENDIENTE: …'` que ya usa `reglas_pico_placa`, y elevarlo a regla explícita en §8.0. De paso, `01_estructura.sql` gana las dos aserciones que faltaban: `evidencias.purga_request_id bigint` (INC-03) y `creado_en timestamptz not null` en los nueve catálogos (INC-11). | QTPILLO-SUPABASE-EXPERT (lotes 02, 10-13) · QTPILLO-QA-EXPERT (tests `01`, `02`, `12`) | corregida en §8 y §10.2 |

---

### 13.3 Menores (🟢)

| # | sección | qué está mal | evidencia | efecto si se implementa tal cual | corrección propuesta | a quién afecta | estado |
|---|---|---|---|---|---|---|---|
| INC-33 | §3.2.8 `modelos_ia.parametros` | `jsonb not null default '{}'` sin CHECK `pg_jsonschema`, mientras cinco JSONB del modelo sí llevan esquema validado. | `evidencias.detecciones`, `clasificaciones.respuesta_cruda`, `clasificaciones.detalle`, `configuraciones.valor` y `vehiculos_reporte.runt_snapshot` sí se validan. | Dos corridas con la misma versión de modelo pero distinta temperatura son indistinguibles en el expediente, lo que degrada la reproducibilidad que persigue L16. | Declarar un esquema mínimo por `tipo`, o documentar explícitamente que es un campo informativo no validado. | QTPILLO-SUPABASE-EXPERT (lote 02) | aceptada como está (registrada en §12.2) |
| INC-34 | §3.6.2 `auditoria_log.detalle` | `jsonb not null default '{}'` sin CHECK, frente a `custodia_eventos.payload` con `custodia_payload_valido()`. | Comparación de las dos declaraciones; la política `auditoria_ip_ua` solo anonimiza `ip` y `user_agent`, **no** el JSONB. | Un endpoint mal escrito puede volcar PII en `detalle`, que sobrevive hasta el borrado de la fila a los 365 días. Asimetría defendible (esta tabla sí se purga), pero hoy no consta como decisión. | Documentar la asimetría como decisión consciente, o exigir un esquema `auditoria_detalle.v1` con `pg_jsonschema`. | QTPILLO-API-EXPERT · QTPILLO-SUPABASE-EXPERT (lote 05) | aceptada como está (registrada en §12.2) |
| INC-35 | §3.1.2 `avisos_legales.titulo` | El `sha256` se calcula solo sobre `contenido_md`; el título mostrado al ciudadano queda fuera de la huella. | La descripción del campo `sha256` lo dice explícitamente; el trigger de inmutabilidad sí protege `titulo` de UPDATE. | La huella no cubre todo lo presentado al ciudadano. En la práctica es inocuo porque el título no puede cambiar, pero el consentimiento «informado» incluye el encabezado. | Dejarlo así documentando que el objeto del consentimiento es `contenido_md`, o hashear `titulo \|\| E'\n' \|\| contenido_md`. | QTPILLO-SUPABASE-EXPERT (lote 02) | aceptada como está (registrada en §12.2) |
| INC-36 | §3.3.3 RLS de `sellos_tiempo` | La política concede `S → … autor (join)`, pero `objetivo_id` es polimórfico y sin FK: el camino del join no está declarado. | El join al autor pasa por `reportes` si `objetivo_tipo='expediente'` y por `evidencias → reportes` si es `evidencia`. La v1 no escribe la rama por tipo. | La política requiere un `exists` con `case objetivo_tipo` que nadie ha escrito; el implementador la resolvería a ojo. | Documentar la condición explícita, o valorar una columna redundante `reporte_id` mantenida por `sellos_validar_objetivo` para que la RLS sea un join simple e indexable. | QTPILLO-SUPABASE-EXPERT (lotes 03 y 06) | aceptada como está (registrada en §12.2) |
| INC-37 | §3.4.7 `contexto_reporte.posicion_sol` y §3.4.6 `vehiculos_reporte.runt_fuente` | Dominios cerrados modelados como `text` + CHECK en vez de enum, rompiendo la convención del documento. | Los demás dominios cerrados del bloque (`estado_analisis`, `etapa_analisis`, `familia_senal`, `decision_umbral`, `fuente_clasificacion`, `tipo_vehiculo`) son enums. Ninguno de estos dos aparece en el listado de §4.1. | Funciona igual. Solo rompe la uniformidad y deja dos dominios fuera del inventario de enums. | Aceptar como está dejando constancia, o promoverlos a enum en el lote 04 antes de que existan datos. | QTPILLO-SUPABASE-EXPERT (lote 04) | aceptada como está (registrada en §12.2) |
| INC-38 | §3.4.2, §3.4.3, §3.4.7 JSONB de observabilidad | `analisis_etapas.metricas`, `senales_antifraude.detalle`, `contexto_reporte.clima`, `osm_tags` y `mapillary` son JSONB sin esquema, a diferencia de los cinco JSONB contractuales del modelo. | Comparación con `score_card.v1`, `vlm_salida.v1`, `motor_reglas.v1`, `runt_snapshot.v1` y `detecciones.v1`. | Es una decisión defendible (son campos de observabilidad, no contratos), pero hoy figura como omisión. De `mapillary` la v1 no declara **ninguna** clave. | Escribirlo como decisión explícita en §12.2, especialmente para `mapillary`. | QTPILLO-PIPELINE-EXPERT | aceptada como está (registrada en §12.2) |
| INC-39 | §3.5.1 índices de `decisiones` | No se declara ningún índice fuera de la PK. | El backoffice y `v_mis_reportes` consultan por `reporte_id`; las métricas de concordancia humano-IA por `validador_id`. PostgreSQL no crea índice automático para las FK. | Ambas consultas son recorridos completos. El volumen del piloto lo hace no bloqueante. | Evaluar en el apply un índice `(reporte_id, creado_en desc)`. | QTPILLO-SUPABASE-EXPERT (lote 05) | corregida en §3.5.1 |
| INC-40 | §3.6.4 `v_trazabilidad` | La lista de columnas no incluye ningún identificador de fila estable. | La vista fusiona `custodia_eventos` y `auditoria_log` normalizando columnas, sin arrastrar el `id` de cada tabla base. | Dos filas pueden ser idénticas en todas sus columnas (dos accesos idénticos), y el frontend no tiene `key` estable para paginar ni para enlazar a la fila de origen. | Añadir un identificador compuesto `origen \|\| ':' \|\| id`, reutilizando el `id` de cada tabla base. Cambio aditivo que no altera las tablas. | QTPILLO-SUPABASE-EXPERT (lote 05) · backoffice | corregida en §3.6.4 |
| INC-41 | §3.7.3-§3.7.7 vs §7.3 | La prosa de las vistas de métricas dice «acceso V/A»; la matriz §7.3 concede `S` también a `W`. | Comparación directa. No es contradictorio si se lee la prosa como «consumidores humanos», pero la política efectiva difiere del texto. | El test `07_rls_roles.sql` podría escribirse contra la prosa y marcar como fallo un acceso legítimo del worker. | Unificar la redacción: `security_invoker` más `grant select` a V, A y W. | QTPILLO-SUPABASE-EXPERT (lote 06) | corregida en §7.3 |
| INC-42 | §9.2 lote 06 vs §7.4 | `force row level security` se enuncia con dos alcances distintos. | §9.2 lote 06: «`enable/force row level security` en las **29 tablas**». §7.4: «`force row level security` **donde el owner no debe saltarla** (`custodia_eventos`, `decisiones`, `evidencias`)». | Forzar RLS en las 29 tablas rompería las funciones SECURITY DEFINER que escriben como owner (los triggers emisores de custodia, la retención). | Precisar el lote 06 como «`enable row level security` en las 29 tablas y `force row level security` en `custodia_eventos`, `decisiones` y `evidencias`». Cambio de redacción del design, no del modelo. | QTPILLO-SUPABASE-EXPERT (lote 06) | corregida en §9.2 |
| INC-43 | §10.2 vs `spec.md` §1 | Dos archivos de test no están referenciados por ningún escenario de la spec. | La columna «test» de la spec nombra los archivos 02-08 y 10-13, pero nunca el `01` ni el `09`. §10.2 sí define ambos (`01_estructura.sql`, `09_storage_politicas.sql`). | `sdd-verify` recorre la matriz de cobertura de la spec: dos archivos quedarían sin dueño y podrían no ejecutarse nunca. | Referenciar `01` desde C17-E1 (gate de estructura) y `09` desde C06-E1/C06-E2, o declararlos explícitamente como tests de gate sin escenario asociado. | QITS-ORCHESTRATOR · `sdd-verify` | corregida en §10.2 y spec.md |
| INC-44 | §10.1 convención de tests | «Un archivo por lote» no se cumple literalmente en la propia tabla de §10.2. | `01_estructura.sql` → lotes 01-05; `03_reportes_write_first.sql` → lotes 03, 08, 09; `05_maquina_estados.sql` → lotes 03 y 04; `12_seeds_normativos.sql` → lotes 10-13; `13_metricas_vistas.sql` → lotes 05 y 09. | Ninguno: la relación N:M está declarada en la propia tabla. Solo el enunciado de la convención es inexacto. | Reformular como «un archivo por tema, numerado en el orden en que se validan los lotes». | QTPILLO-SUPABASE-EXPERT · redacción | corregida en §10.1 |
| INC-45 | `spec.md` C16-E1 vs §4.1.23 enum `categoria_muestra` | La spec habla de «5 categorías»; el enum tiene 6 valores. | Enum: `autentica, recaptura, editada, ia_generada, duplicada, adversarial`. Probablemente «5» cuenta solo las clases positivas de fraude, que es lo que calcula `etiqueta_fraude`. | Un test que asuma `count(distinct categoria) = 5` fallaría con el dataset completo. | Reformular C16-E1 como «5 categorías de fraude más `autentica`» y documentar en `v_metricas_fraude` que agrupa por las 6. Relacionada con INC-31. | QITS-ORCHESTRATOR (`sdd-spec`) · curación del dataset | corregida en spec.md |
| INC-46 | §3.7 orden de presentación | En la v1 las vistas de métricas aparecían **entre** `dataset_muestras` y `clientes_integracion`; en esta v2 se reordenó a tablas primero (3.7.1-3.7.2) y vistas después (3.7.3-3.7.8). | Comparación con el orden de la v1. | Ninguno: es el objetivo declarado de la reorganización. Se deja constancia de que hubo cambio de **orden**, no de contenido. | Ninguna corrección necesaria. | — | aceptada como está (registrada en §12.2) |

---

### 13.4 Resumen por severidad y desenlace

Estado al cierre de la revisión del **2026-09-04**: las **49** entradas están resueltas. Ninguna queda pendiente de decisión. Las 46 primeras salieron de la revisión de la v1; INC-47 a INC-49 salieron de la **pasada de alineación** que cerró los desajustes entre las dos mitades del documento reensamblado.

| severidad | cuántas | quién decidió | cómo quedó |
|---|---|---|---|
| 🔴 Bloqueantes | **7** (INC-01 a INC-06, más **INC-47**) | El usuario, en el checkpoint de `sdd-tasks`. INC-02 y INC-06 eran decisiones de diseño con impacto en la PWA y en el contrato del ciudadano, no elecciones técnicas del implementador. | **Las 6 cerradas y aplicadas al cuerpo.** INC-01 → `verificar_expediente()` pasa a `VOLATILE` (§5.22). INC-02 → **D11**: el cliente genera el uuid y `crear_reporte(p_reporte_id, …)` lo valida (§5.7, §6.4, §10.2, §11.1). INC-03 → `evidencias.purga_request_id bigint null`, no actualizable por `W` (§3.3.2, §7.2, §9.2). INC-04 → patrón de `clave` ampliado a `^[a-z][a-z0-9_]{2,39}$`, que admite `c2pa_valida` (§3.4.3). INC-05 → el CHECK compara por **igualdad exacta de clave**, nunca `like` (§5.3). INC-06 → **D12**: la vista queda en 10 columnas, sin `score` (§3.7.8). **INC-47** → D12 se hace efectivo también en la matriz: el ciudadano pierde el SELECT directo sobre `scores` y `senales_antifraude` en §7.2, y §11.1 deja de listarlas entre sus lecturas (§7.2, §11.1). |
| 🟡 Importantes | **28** (INC-07 a INC-32, más **INC-48** e **INC-49**) | QTPILLO-SUPABASE-EXPERT propuso; el usuario confirmó las que cambian comportamiento observable (INC-14, INC-15, INC-21, INC-22, INC-24, INC-31). Las dos de alineación las cerró AGENT-SPEC-ANALYST sin decisión de diseño: son propagación de correcciones ya aprobadas. | **Las 28 aplicadas.** 27 se resolvieron dentro de este documento (columna `estado` de §13.2); solo **INC-32** se resolvió fuera: el recuento de migraciones de C17-E1 pasa de 17 a **20** en `spec.md`, y §9.2 deja el desglose por lote que lo respalda. **INC-48** alineó §14 con el Inventario (399 = 352 + 47, verificado por conteo). **INC-49** propagó los nombres de INC-07 y el `not null` de INC-08/09 a los seeds de §8 y a los tests `01`, `02` y `12` de §10.2. |
| 🟢 Menores | 14 (INC-33 a INC-46) | QTPILLO-SUPABASE-EXPERT, salvo INC-38 (QTPILLO-PIPELINE-EXPERT). | **Aceptadas y documentadas en §12.2 como decisiones conscientes**, salvo cinco que se aplicaron por ser aditivas o de pura redacción: INC-39 (índice de `decisiones`), INC-40 (identificador estable en `v_trazabilidad`), INC-41 (`security_invoker` + `grant select` a V, A y **W**), INC-42 (alcance de `enable`/`force` RLS) e INC-44 (convención de tests). INC-46 no requería acción. |
| **Tocaron `spec.md`** | 3 (INC-32, INC-43, INC-45) | QITS-ORCHESTRATOR, en una sola re-ejecución de `sdd-spec`. | **Agrupadas en una sola pasada**, como estaba previsto: C17-E1 pasa a 20 migraciones (INC-32); `01_estructura.sql` y `09_storage_politicas.sql` dejan de ser huérfanos y se referencian desde C17-E1 y C06-E1/C06-E2 (INC-43); C16-E1 se reformula como «5 categorías de fraude más `autentica`» (INC-45). Las tres tienen además su reflejo en este documento (§9.2, §10.2). |
| **Total** | **49**: 46 consolidadas de 52 hallazgos atómicos de la v1 (6 fusiones: INC-05, INC-11, INC-14, INC-15, INC-16, INC-18) + 3 de la pasada de alineación posterior al reensamblado (INC-47 a INC-49). | — | 7 bloqueantes cerradas · 28 importantes aplicadas · 14 menores aceptadas y documentadas · 3 con efecto en `spec.md` (contadas también en sus severidades). |

**Nota de cierre sobre INC-02.** Era la entrada más cara de posponer, porque cambiaba el contrato del cliente y no solo el esquema. **Se resolvió con D11**: el cliente genera el uuid v4 del reporte, lo usa como segundo segmento de la ruta de Storage y se lo pasa a `crear_reporte()` como `p_reporte_id`, que valida el prefijo `auth.uid()/p_reporte_id/` de cada `ruta_storage`. Los artefactos que arrastró, todos ya actualizados: la política **`originales_insert_propia_carpeta` de §6.4** (el segundo segmento *es* el `reportes.id`, y la política comprueba carpeta y profundidad porque la igualdad la cierra la RPC), el **contrato de la PWA de §11.1** (secuencia de tres pasos: generar uuid → subir con el JWT del usuario → llamar a la RPC), la **firma de §11.7**, el lote 09 de **§9.2** y los tests **`03_reportes_write_first.sql`** y **`09_storage_politicas.sql`** de §10.2, que ahora cubren el caso negativo de ruta cuyo segundo segmento no coincide con `p_reporte_id`.

---

## 14. Guía de lectura para decidir recortes

Esta sección existe porque el modelo tiene **29 tablas, 7 vistas y 399 campos documentados**, y no todos pesan lo mismo. Aquí está el criterio para responder a la pregunta que motivó la reorganización: *¿vale la pena que este campo esté?* La respuesta corta: 27 de las 29 tablas son MUST, y de las 352 columnas de tabla **223 son MUST** y no se tocan (las 47 columnas restantes del recuento de 399 son salidas de vista, que heredan el nivel de su tabla base). El margen real de recorte está en los **129 campos SHOULD/MAY** —96 SHOULD y 33 MAY— de los que §14.3 enumera abajo los candidatos reales.

**Ajuste del recuento tras las correcciones del 2026-09-04 (rectificado por INC-48).** Las cifras de esta sección habían quedado desalineadas con el Inventario del encabezado; las correctas, verificadas contando las filas del documento, son **399 campos documentados = 352 columnas de tabla + 47 salidas de vista**, y de las 352 columnas de tabla **223 MUST, 96 SHOULD y 33 MAY**. Dos cambios movieron el recuento y se compensan entre sí en las vistas: entra `evidencias.purga_request_id` como columna de tabla MUST (INC-03, sin ella no se cierra el ciclo asíncrono de borrado de C13-E1) y, en las salidas de vista, **sale** `v_mis_reportes.score` (D12/INC-06, la vista queda en 10 columnas) y **entra** `v_trazabilidad.id_evento` (INC-40), de modo que el total de columnas de vista se mantiene en 47. Los 13 bloques de recorte de §14.3 no cambian: ninguno de los campos afectados es candidato a poda.

### 14.1 Cómo usar las columnas «nivel» y «justificación»

Cada campo del §3 lleva dos columnas que sirven exactamente para esto:

| columna | qué contiene | cómo se usa para decidir |
|---|---|---|
| **descripción** | Qué valor concreto guarda el campo, con unidad y ejemplo real (`15.00`, `ABC12D`, `C.02`, `2026-04-02`). Nunca «identificador del registro». | Sirve para entender **qué se pierde en información**. Si al leer la descripción no se identifica ningún consumidor real, el campo es candidato. |
| **justificación** | Por qué existe: el lineamiento `L##` o el escenario `C##-E#` que lo exige, o la conveniencia operativa que lo motiva, y **qué pasa exactamente si se quita**. | Sirve para entender **qué se pierde en garantías**. La frase «si se elimina…» de cada celda es literalmente el coste del recorte. |
| **nivel** (dentro de la justificación) | MUST / SHOULD / MAY según RFC 2119. | Es el filtro de primer paso: **MUST no se discute**; SHOULD se discute con coste; MAY se recorta sin discutir si hace falta espacio. |

Los tres niveles no son opinión del redactor: se derivan de si el campo aparece en un escenario de la spec (`C##-E#`) o en un lineamiento del PDF del reto (`L##`).

| nivel | significa | ejemplo del modelo |
|---|---|---|
| **MUST** | Un lineamiento del reto o un escenario de la spec lo exige nominalmente. Quitarlo hace fallar un test o incumple el PDF. | `evidencias.sha256_servidor` (L08), `reportes.recibido_en` (L10), `senales_antifraude.clave` (L11/L12). |
| **SHOULD** | Ningún escenario lo verifica, pero su ausencia degrada una garantía o obliga a recalcularlo caro en cada consulta. | `reportes.score_vigente_id` (derivable, pero obliga a una subconsulta correlacionada por fila de la bandeja). |
| **MAY** | Conveniencia. Se puede quitar y el sistema sigue cumpliendo el reto; se pierde ergonomía, diagnóstico o una señal barata. | `reportes.latitud` / `longitud` (duplican `ST_Y`/`ST_X` de `ubicacion`). |

### 14.2 Qué es intocable (MUST) y por qué

Estas son las anclas del modelo. No aparecen aquí los 223 campos MUST uno por uno, sino los **grupos** cuya eliminación rompería un lineamiento del reto de forma directa y visible en la evaluación.

| tabla o campo | lineamiento que lo exige | qué pasa si se quita |
|---|---|---|
| `custodia_eventos` completa (`secuencia`, `hash`, `hash_anterior`, `payload`) | L09 cadena de custodia inalterable | Desaparece la garantía central del reto: nada permite demostrar que un expediente no fue alterado. Caen C12-E1, C12-E2, C12-E3 y con ellas la verificación pública. |
| `evidencias.sha256_servidor`, `ruta_storage`, `tamano_bytes` (write-once) | L08 inmutabilidad y huella | El binario deja de estar ligado criptográficamente a la fila; la evidencia pierde su valor probatorio y el hash no sobrevive al borrado por retención (C13-E3). |
| `reportes.recibido_en` (hora del servidor, no del cliente) | L10 hora confiable | El cliente podría declarar cuándo ocurrió el hecho. Es la línea entre una denuncia y un dato autorreportado. Cae C02-E1. |
| `reportes.aviso_legal_id` + `consentimiento_hash` | L04 consentimiento informado | No se puede probar **qué texto** aceptó el ciudadano. Incumplimiento directo de la Ley 1581/2012, no solo del reto. Caen C02-E1 y C02-E2. |
| `reportes.estado` + máquina de estados de §4.2 | L18, L22 | Sin la máquina, `aprobado` es alcanzable por UPDATE directo: la IA podría sancionar sola. Cae C11-E2, que es el corazón de L22. |
| `decisiones` completa (`validador_id`, `accion`, `codigo_confirmado`, `motivo`) | L03 debido proceso, L21 audit log, L22 | Desaparece el «quién y por qué» de la sanción. Sin esta tabla el sistema no tiene decisión humana trazable. |
| `infracciones` + `infraccion_literales` + `valores_comparendo` + `parametros_anuales` | L03, L14 | La clasificación dejaría de estar anclada a la norma: código sin artículo del CNT y cuantía sin decreto. Caen C03-E1, C03-E2 y C10-E1. |
| `modelos_ia` y las FK `modelo_id` de cada resultado | L16 versión del modelo por resultado | No se puede responder «qué produjo este resultado y con qué versión». Se pierde la reproducibilidad de toda corrida y la revisión de licencias del entregable. |
| `configuraciones` (pesos, umbrales) inmutable y versionada | L12 umbral versionado, L16 | Un score dejaría de ser reproducible: cambiar un peso reescribiría la historia de todos los reportes ya evaluados. Caen C05-E1, C05-E2 y C09-E1. |
| `scores.decision_umbral` + `score_card` | L11, L12, L15 | Sin score card no hay explicabilidad: el validador vería un número sin justificación y el ciudadano tampoco. |
| `senales_antifraude.clave` / `puntaje` / `peso` / `contribucion` | L11, L15 | Es la explicabilidad del anti-fraude. Sin ella el score es una caja negra, que es exactamente lo que L15 prohíbe. |
| `politicas_retencion` completa | L06 retención y borrado automático | El borrado dejaría de ser automático y auditable; habría que desplegar código para cambiar un plazo. Caen C13-E1 y C13-E2. |
| `dataset_muestras` completa | criterios de aceptación del reto (C16) | Las métricas de fraude, clasificación y OCR se quedan **sin universo contra el que compararse**: el entregable pierde su evidencia ejecutable. |
| `clientes_integracion` completa | C15, 30 % de la nota de integración | Sin ella no hay MCP autenticado ni espejo REST: se pierde el 30 % de la evaluación de integración. |
| RLS habilitada en las 29 tablas + `force` en las tres probatorias | L02 roles mínimos, L07 minimización | Deny-by-default deja de existir; cualquier cuenta autenticada leería expedientes ajenos. |

### 14.3 Candidatos a recorte si hay que reducir alcance (SHOULD/MAY)

El modelo tiene **129 campos SHOULD/MAY** (96 SHOULD y 33 MAY). No todos son candidatos: los **13 bloques de recorte** de abajo, ordenados por relación ahorro/riesgo, reúnen los **40 campos** que sí lo son (27 MAY y 13 SHOULD); los 89 restantes se conservan sin discusión, porque su ausencia degradaría una garantía o su ahorro es nulo. «Ahorro estimado» es por fila y, cuando es relevante, el efecto sobre el free tier (500 MB de BD).

| # | tabla o campo | qué aporta | qué se pierde al quitarlo | ahorro estimado | recomendación |
|---|---|---|---|---|---|
| R-01 | `clasificaciones.tokens_entrada`, `tokens_salida`, `costo_usd`, `traza_id` (4 campos MAY) | Contabilidad de consumo del VLM y enlace a la traza del proveedor. | La capacidad de responder «cuánto costó procesar este reporte» y de saltar a la traza del proveedor al depurar. Ninguna garantía del reto depende de ellos. | ~30 bytes por clasificación; nula presión sobre el free tier. | **Quitar sin dudarlo** si hay que reducir superficie. Son observabilidad de operación, no del reto. El coste está en la factura del VLM, no en el expediente. |
| R-02 | `vehiculos_reporte.color`, `marca` (2 MAY) | Descripción visual del vehículo detectado. | Detalle cosmético del backoffice. La identificación jurídica la da la **placa**, que es MUST. | ~20 bytes por vehículo. | **Quitar.** Además, un color o marca inferidos por el detector y mostrados como hecho son un riesgo de error visible sin ganancia probatoria. |
| R-03 | `reportes.latitud`, `longitud` (2 MAY) | Lectura directa de la coordenada sin llamar a PostGIS. | Ergonomía: cada consumidor debe usar `ST_Y(ubicacion)` / `ST_X(ubicacion)`. | 16 bytes por reporte. | **Conservar.** El ahorro es despreciable y su valor real es que la redacción por retención se propaga automáticamente, sin dejar PII de ubicación en una columna olvidada. |
| R-04 | `contexto_reporte.mapillary`, `comuna` (2 MAY) + `osm_tags`, `clima` (2 SHOULD) | Enriquecimiento externo del contexto. `mapillary` no tiene ninguna clave declarada en la v1 (ver INC-38). | Las señales `osm_coherente` y `clima_coherente` pierden su insumo; el peso de esas dos señales tendría que redistribuirse en `pesos_senales`. | JSONB variable, típicamente 0,5-2 KB por reporte. Es el mayor consumidor de espacio de la lista. | **`mapillary`: quitar** (sin esquema, sin consumidor declarado). **`clima` y `osm_tags`: conservar**, salvo que se decida recortar el ensemble anti-fraude de 12 a 10 señales, en cuyo caso hay que tocar también el seed de pesos y C09-E1. |
| R-05 | `reportes.descripcion_ciudadano` (MAY) | Contexto humano que la imagen no captura. | Un insumo útil para el validador (L22). El expediente es válido sin él. | Hasta 2 KB por reporte; obliga además a disciplina de purga y exclusión de la cadena. | **Conservar**, pero es el candidato natural si aparece cualquier problema de PII: ya está excluido de `custodia_eventos.payload` y sujeto a purga, así que la infraestructura de retirarlo está escrita. |
| R-06 | `reportes.tipo_vehiculo_declarado`, `capturado_en`, `cliente_version` (3 MAY) | Contraste declarado-detectado, coherencia temporal y atribución de fallos a una versión de la PWA. | `capturado_en` es el insumo de **la señal antifraude más barata** del modelo (discrepancia captura/recepción). Los otros dos son operativos. | ~50 bytes por reporte. | **`capturado_en`: conservar** (es MAY como dato mostrable, pero MUST de facto como señal). **`tipo_vehiculo_declarado` y `cliente_version`: quitables**, aunque el segundo cuesta 40 caracteres y salva un rollback. |
| R-07 | `evidencias.es_principal`, `hash_coincide`, `c2pa` (3 MAY) | `es_principal` es azúcar sobre `orden = 1`; `hash_coincide` es una columna generada; `c2pa` guarda la procedencia firmada del dispositivo. | `es_principal` y `hash_coincide`: nada, hay que repetir la condición en cada consulta. `c2pa`: se pierde la señal `c2pa_valida`, que vale 0,05 del score y que **desde la corrección de INC-04 ya funciona** (el patrón de `senales_antifraude.clave` admite el dígito de `c2pa`). | 1-2 bytes los dos primeros; `c2pa` es JSONB pequeño. | **`es_principal` y `hash_coincide`: quitar** (puro azúcar). **`c2pa`: conservar.** Antes su recorte estaba ligado a INC-04 —si no se arreglaba el CHECK, campo y peso tenían que salir juntos—; corregido el patrón, la señal ya se registra, así que quitarla sería recortar el ensemble de 12 a 11 y obligaría a redistribuir `pesos_senales` para que sigan sumando 1,00. Eso es recorte de alcance, no poda: pertenece al paso 6 de §14.4, no a los pasos 1-5. |
| R-08 | `perfiles.activo` (MAY) | Suspender una cuenta sin bajarle el rol. | Hoy es una **columna inerte**: ningún lineamiento ni escenario la exige y ninguna política RLS la consulta. | 1 byte por perfil. | **Quitar**, salvo que se quiera la suspensión como función de backoffice. Es el ejemplo más claro de campo que entró por costumbre. |
| R-09 | `valores_comparendo.id`, `reglas_pico_placa.id`, `dias_no_habiles.id`, `evidencia_embeddings.id` (4 MAY) | PK sintética uniforme donde ya existe clave natural. | Hay que citar claves compuestas (de hasta cuatro columnas en `reglas_pico_placa`) desde JSONB explicativos y desde clientes. | 16 bytes por fila en tablas de decenas de filas: irrelevante. | **Conservar.** El ahorro es nulo y la clave natural cuádruple de `reglas_pico_placa` es incómoda de citar en el `detalle` del motor de reglas. |
| R-10 | `auditoria_log.user_agent`, `duracion_ms` (2 MAY) | Diagnóstico de cliente y latencia por llamada. | `user_agent` ya se anonimiza a 90 días; `duracion_ms` duplica lo que mide `v_latencias_etapas` para el pipeline. | ~200 bytes por fila en la tabla de **mayor volumen** del modelo. | **`user_agent`: quitar** — es el único campo de PII de esta tabla y su valor de diagnóstico es bajo. Además simplifica las dos políticas que salieron de INC-20 (`auditoria_ip_ua_anonimizar` pasaría a anonimizar solo `ip`; `auditoria_ip_ua_borrar` no cambia). |
| R-11 | `sellos_tiempo.detalle`, `senales_antifraude.detalle` (2 MAY) | Respuesta cruda del proveedor de sellado y contexto reproducible de cada señal. | `senales_antifraude.detalle` es lo que se mira al depurar un falso positivo: con qué evidencia colisionó el pHash, qué banda disparó el muaré. | JSONB pequeño, ~200 bytes por fila. | **Conservar `senales_antifraude.detalle`** — es barato y es la diferencia entre poder explicar un falso positivo y no poder. `sellos_tiempo.detalle`: quitable. |
| R-12 | `avisos_legales.version`, `configuraciones.version`, `configuraciones.descripcion`, `configuraciones.vigente_desde` (1 MAY + 3 SHOULD) | Identificadores humanos y memoria de por qué el sistema está calibrado así. | Hablar de «los pesos v3» en un acta o en un incidente pasa a exigir UUIDs. `descripcion` es la única memoria de la calibración que ningún log recupera. | ~100 bytes por fila en tablas de menos de 20 filas. | **Conservar todos.** Coste nulo y son lo que hace explicable una configuración meses después. |
| R-13 | Los 8 `creado_en` / `actualizado_en` marcados SHOULD (INC-48: la cifra decía «6» y las tablas enumeradas son ocho) (`perfiles`, `reportes`, `evidencias`, `vehiculos_reporte`, `evidencia_embeddings`, `dataset_muestras`, `claves_firma`, `clientes_integracion`) | Convención transversal y ordenamiento del historial. | En `reportes` la garantía probatoria la aporta `recibido_en`, que es MUST: `creado_en` es uniformidad. En el resto, el «cuándo» sobrevive solo en `auditoria_log`, que es **purgable a 365 días**. | 8 bytes por fila. | **Conservar.** Quitarlos ahorra nada y rompe la convención de §1, lo que obliga a documentar la excepción tabla por tabla: más caro que el campo. |

### 14.4 Orden sugerido de poda

Si hay que reducir alcance, este es el orden. Cada paso es independiente del siguiente y ninguno toca un MUST.

| paso | qué se quita | campos | por qué va en este orden |
|---|---|---|---|
| 1 | Telemetría de coste y columnas inertes: R-01, R-08 | 5 | Cero riesgo: ningún consumidor declarado, ninguna política RLS los consulta, ningún test los menciona. No requiere tocar la spec. |
| 2 | Azúcar sintáctica: R-07 parcial (`es_principal`, `hash_coincide`), R-02 | 4 | Se sustituyen por una condición equivalente en la consulta (`orden = 1`, comparación de hashes). Solo cambia el SQL de las vistas, no el modelo. |
| 3 | PII de bajo valor: `auditoria_log.user_agent` (R-10) | 1 | Reduce superficie de datos personales **y** simplifica la política `auditoria_ip_ua_anonimizar` que salió de INC-20, que pasaría a cubrir solo `ip`. Es el único recorte que mejora el cumplimiento en vez de degradarlo. |
| 4 | Enriquecimiento externo sin esquema: `contexto_reporte.mapillary` (R-04 parcial) | 1 | Es el mayor consumidor de espacio sin ninguna clave declarada (INC-38). No tiene consumidor escrito. |
| 5 | Operativos de cliente: `cliente_version`, `tipo_vehiculo_declarado` (R-06 parcial), `sellos_tiempo.detalle` (R-11 parcial) | 3 | Aquí empieza a doler: se pierde la atribución de un lote de reportes malformados a una versión de la PWA. |
| 6 | **Frontera.** Recorte del ensemble anti-fraude de 12 a 10 señales: `clima`, `osm_tags` y sus dos señales (R-04 resto) | 2 campos + 2 señales | **Ya no es poda de campos: es recorte de alcance.** Obliga a redistribuir `pesos_senales` para que sigan sumando 1,00, a tocar el seed §8.4 y a reescribir C09-E1. No hacerlo sin aprobación explícita. |

**Regla de parada**: los pasos 1 a 5 (14 campos) no requieren tocar `spec.md` ni ningún test. El paso 6 sí. Si el motivo del recorte es tiempo de implementación y no espacio, los pasos 1-5 ahorran muy poco tiempo — el coste de una columna documentada es casi todo redacción, ya hecha — y lo que realmente reduce alcance es no implementar una **tabla** entera. Las dos únicas tablas del modelo que no son MUST son `contexto_reporte` (SHOULD, degrada cuatro señales de contexto) y `claves_firma` (SHOULD, la cadena verifica su integridad sin firmas; se pierde la autenticación de origen ante un tercero). Ese es el recorte grande disponible, y ambos están declarados como tales en sus fichas de §3.




---

## 15. Ampliación v3 — anti-fraude calibrado (NORMATIVO)

**Esta sección es normativa y prevalece sobre §1-§14 en todo lo que toca.** Contiene el delta completo de la v3: nada de lo que sigue está descrito en las fichas de §3, y todo lo que sigue debe existir en las migraciones.

**Fuente de las decisiones**: `docs/arquitectura/sistema-antifraude.md` (documento único del sistema anti-fraude, que unifica la definición y la conclusión de aprendizaje de 2026-09-02). Ese documento fija el **valor** (qué señal, qué peso, qué umbral); esta sección fija la **forma** (qué tabla, qué columna, qué restricción).

### 15.1 Por qué esta ampliación

La investigación anti-fraude tomó ocho decisiones que la v2 no puede representar. No es que las represente mal: no tiene dónde ponerlas.

| # | decisión de la investigación | qué falta en la v2 | qué añade la v3 |
|---|---|---|---|
| 1 | «Umbral calibrado sobre dataset propio», con un valor concreto (`threshold_ai=0.65`) que la investigación situaba en una tabla `scores_antifraude` que no existe | **No hay dónde guardar un umbral por señal**, ni la evidencia que lo justifica | `configuraciones('umbrales_senales')` + `calibraciones` + `calibracion_senales` |
| 2 | Cada señal se normaliza a 0-100 con una función | `senales_antifraude.puntaje` guarda el resultado pero **no qué función ni qué umbral se aplicó** → el score card no es reproducible | `senales_catalogo.normalizacion` + `senales_antifraude.umbral_aplicado` |
| 3 | Forense = **TruFor y CAT-Net**, con **mapa de calor** en el score card | Solo `splicing-catnet` en `modelos_ia`; y `tipo_evidencia` no contempla mapas | 11.º modelo + `tipo_evidencia.mapa_forense` + `senales_antifraude.evidencia_salida_id` |
| 4 | Las señales forenses se activan **solo si otra ya sospecha**, para ahorrar CPU | No hay compuerta versionada ni forma de decir **por qué** se omitió una etapa | `configuraciones('pipeline').compuertas` + `analisis_etapas.motivo_omision` |
| 5 | Pesos por **frente** (0,25 / 0,20 / 0,20 / 0,15 / 0,15 / 0,05) | `pesos_senales` es un mapa plano de 12 claves: añadir TruFor obliga a reajustar los 12 a mano | `pesos_senales.v2` de dos niveles + trigger que valida ambos |
| 6 | «Ninguna señal decide sola» **pero** el caso B exige que una señal fuerte no se diluya | Una suma ponderada pura deja el caso B en ~68 | Reglas de veto en `umbrales_senales` + `scores.score_bruto` y `scores.vetos_aplicados` |
| 7 | Consecuencia de 4: si una señal no se evalúa, su peso no puede regalarse ni cobrarse | `senales_antifraude.peso` es el peso configurado, sin renormalizar | `senales_antifraude.peso_nominal` (configurado) y `peso` (efectivo) + `scores.senales_omitidas` |
| 8 | Las muestras `adversarial` se miden **aparte** (INC-31 ya lo decidía) | INC-31 las saca de `v_metricas_fraude` pero **no les da métrica propia** | Vista `v_metricas_guardrails` |

Hay además una novena razón, de forma más que de contenido: en la v2 **las señales no existen como entidad**. Viven repartidas entre una expresión regular en un CHECK (`^[a-z][a-z0-9_]{2,39}$`), las claves de un JSON de pesos, una lista en prosa dentro de la ficha de `senales_antifraude` y otra lista en la ficha del enum `familia_senal`. No se le puede preguntar a la base qué señales existen, ni garantizar que un peso configurado corresponda a una señal real, ni añadir una señal sin tocar cuatro sitios. `senales_catalogo` cierra eso.

---

### 15.2 Tabla nueva: `senales_catalogo`

**Propósito**: cada fila es **la definición de una señal del ensemble anti-fraude**: a qué familia pertenece, qué etapa la produce, si se evalúa por reporte o por evidencia, en qué unidad mide, en qué dirección apunta y con qué función se normaliza a la escala 0-100. Es un **catálogo**, no una configuración: cambia cuando se incorpora o se retira un detector, no cuando se recalibra. Volumen: **17 filas** en el piloto.

**Cubre**: L11 (autenticidad), L15 (explicabilidad), L16 (versión del modelo por resultado) · C09-E1 · **nivel**: MUST.

**Escribe**: la migración de datos del lote 13a y el administrador al incorporar una señal · **Lee**: el worker en cada etapa para saber cómo normalizar; el trigger que valida `pesos_senales`; el backoffice para agrupar el score card; `v_calibracion_vigente` · **Ciclo de vida / retención**: permanente. Una señal retirada se marca `activa = false` y **jamás se borra**, porque las filas históricas de `senales_antifraude` la referencian por clave foránea y perderla destruiría la explicabilidad de los scores ya calculados.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `clave` | text | not null · sin default (clave natural) | **PK** · CHECK `~ '^[a-z][a-z0-9_]{2,39}$'` | Nombre estable de la señal, p. ej. `ia_generada_prob`, `moire_fft`, `exif_gps_desvio`. Es exactamente el mismo valor que usa `senales_antifraude.clave` y que aparece como clave dentro de `pesos_senales` y `umbrales_senales`. El patrón es **el mismo** que ya validaba la columna de `senales_antifraude` (INC-04): primera letra minúscula, dígitos permitidos en posición no inicial, 3 a 40 caracteres. | MUST. Es la junta entre la señal medida, su peso configurado, su umbral calibrado y su definición. Usar la clave textual como PK (y no un uuid) es deliberado: es lo que aparece en los JSON de configuración, en el score card y en los informes, y un uuid obligaría a resolverlo en cada lectura. |
| `familia` | familia_senal | not null · sin default | enum de **11** valores (§4.1.7 + `captura`) · índice `(familia)` | Grupo temático al que pertenece, p. ej. `ia_generada` para `ia_generada_prob`. Es el primer nivel de la ponderación de dos niveles (§15.7) y el eje por el que el score card agrupa en lugar de listar 17 líneas planas. | MUST. Sin familia no hay ponderación de dos niveles, que es lo que permite añadir un detector sin reajustar todos los pesos. El trigger de `configuraciones` comprueba que la familia declarada en el JSON de pesos coincida con esta. |
| `etapa` | etapa_analisis | not null · sin default | enum de 16 valores (§4.1.5) | Etapa del pipeline que produce la señal, p. ej. `recaptura` para `moire_fft`. El worker lo usa para saber qué señales debe haber escrito al cerrar cada etapa. | MUST (L15, métrica de tiempo). Es lo que permite cruzar «esta señal falta» con «esta etapa se omitió» y explicar el hueco en vez de dejarlo mudo. |
| `ambito` | text | not null · sin default | CHECK `in ('reporte','evidencia')` | Si la señal se evalúa **una vez por reporte** (`gps_en_ciudad`, `hora_vs_sol`) o **una vez por foto** (`ia_generada_prob`, `moire_fft`). Determina si `senales_antifraude.evidencia_id` debe ser nulo o no. | MUST (L15). Distingue «esta foto es una recaptura» de «este reporte tiene el GPS incoherente», que son afirmaciones de alcance distinto ante un validador. Un trigger valida la coherencia contra `evidencia_id`. |
| `tipo_valor` | text | not null · sin default | CHECK `in ('continuo','booleano')` | Si el valor crudo es un número (`valor`) o un booleano de tres estados (`valor_bool`). | MUST. Es lo que decide qué columna de `senales_antifraude` se llena y qué función de normalización es legítima: `escalon` exige `booleano`, `rampa` exige `continuo`. Un trigger lo comprueba. |
| `unidad` | text | null · sin default | sin CHECK | Unidad natural del valor crudo, p. ej. `probabilidad`, `similitud_coseno`, `distancia_hamming`, `metros`, `grados`, `indice_0_1`. Null cuando la señal es booleana. | MUST (L15). Un `0,92` sin unidad no significa nada: puede ser una probabilidad o una similitud, y no se comparan igual. Es lo que el score card imprime al lado del valor crudo. |
| `direccion` | text | not null · sin default | CHECK `in ('mayor_es_peor','menor_es_peor','verdadero_es_bueno')` | Hacia dónde apunta la sospecha. `mayor_es_peor` en `ia_generada_prob`; `menor_es_peor` en `phash_dup` (menos distancia de Hamming = más parecido = más sospecha); `verdadero_es_bueno` en las booleanas. | MUST. Sin ella, un lector no puede saber si un valor alto es bueno o malo, y la normalización se vuelve una caja negra. Es también lo que hace que la rampa funcione en ambos sentidos sin caso especial en el código. |
| `normalizacion` | text | not null · sin default | CHECK `in ('rampa','escalon','identidad')` | Cuál de las **tres** funciones de §5.2 de `sistema-antifraude.md` se aplica para llevar el valor crudo a 0-100 con 100 = auténtico. | MUST (L15). Es la mitad estructural de la reproducibilidad del score card; la otra mitad son los parámetros, que viven en `umbrales_senales` porque los produce la calibración y cambian con ella. |
| `params_default` | jsonb | not null · default `'{}'` | CHECK `pg_jsonschema` con la forma de la función declarada | Parámetros de arranque de la función (`{"v_bueno":0.25,"v_malo":0.85}` o `{"p_verdadero":100,"p_falso":0,"p_nulo":50}`). Son el **respaldo** si `umbrales_senales` no trae entrada para esta clave. | SHOULD. Permite dar de alta una señal y correrla antes de calibrarla. Si se elimina, una señal nueva no puede evaluarse hasta que exista una versión de `umbrales_senales` que la incluya, lo que acopla el catálogo a la calibración. |
| `requiere_modelo` | boolean | not null · default `false` | referenciado por el trigger de coherencia | `true` si la señal la produce un modelo registrado y por tanto `senales_antifraude.modelo_id` es obligatorio. `true` en `ia_generada_prob`, `moire_fft`, `trufor_prob`, `splicing_prob`, `phash_dup`, `embedding_near_dup`; `false` en las deterministas. | MUST (L16). **Sustituye al CHECK de la v2** que exigía `modelo_id` cuando `familia in ('ia_generada','recaptura','splicing','duplicado')`: esa lista estaba cableada en un CHECK y no contemplaba que una familia futura pudiera mezclar señales con y sin modelo. Ahora la regla vive en el catálogo y el trigger la lee. |
| `condicional` | boolean | not null · default `false` | — | `true` si la señal solo se evalúa cuando se abre una compuerta, p. ej. `trufor_prob` y `splicing_prob`. | MUST (decisión 4 de §15.1). Es lo que distingue «no se evaluó porque no tocaba» de «no se evaluó porque algo falló», que es la diferencia entre un pipeline correcto y uno roto. |
| `condicion` | jsonb | null · sin default | CHECK: `not null` si `condicional` · forma `{"cualquiera":[{"clave":"…","operador":"gte","valor":0.40}]}` | La compuerta: qué otras señales, con qué operador y qué valor, tienen que haberse disparado para que esta se evalúe. Ejemplo real: `ia_generada_prob ≥ 0,40` **o** `moire_fft ≥ 0,40` **o** `embedding_near_dup ≥ 0,85`. Se duplica en `configuraciones('pipeline').compuertas` para la ejecución; **aquí es la declaración canónica**. | MUST si `condicional`. Sin ella la compuerta vive solo en el código del worker y deja de ser auditable: nadie podría responder «¿por qué no corrió el forense en este expediente?» sin leer el fuente de la versión desplegada. |
| `descripcion` | text | not null · sin default | CHECK `length(descripcion) between 10 and 500` | Qué mide la señal, en español y para una persona: `Probabilidad de que la imagen haya sido generada por un modelo de IA en vez de capturada por una cámara.` | MUST (L15). Es lo que se muestra al pasar el cursor sobre una línea del score card y lo que se publica en la ficha del modelo. |
| `explicacion_plantilla` | text | not null · sin default | CHECK `length <= 300` · debe contener `{valor}` | Plantilla de la frase que el worker rellena para `senales_antifraude.explicacion`, con marcadores `{valor}`, `{umbral}` y opcionalmente `{detalle}`. Ejemplo: `La imagen presenta indicios de haber sido generada por IA (P={valor} sobre un umbral de {umbral}).` | MUST (L15, criterio evaluado). Centraliza la redacción de las explicaciones en un dato en vez de repartirla por el código del worker, de modo que corregir el lenguaje del score card **no exige desplegar**. El límite de 300 caracteres es el mismo de la columna que rellena. |
| `activa` | boolean | not null · default `true` | índice parcial `(clave) where activa` | `false` retira la señal del ensemble sin borrar la fila; las filas históricas de `senales_antifraude` la siguen referenciando. El trigger de `pesos_senales` **rechaza** publicar una configuración que dé peso a una señal inactiva. | MUST. Es el mecanismo de baja que hace innecesario el DELETE, que rompería la explicabilidad de los scores ya emitidos. |
| `orden_score_card` | smallint | not null · default `100` | — | Posición sugerida en el score card cuando no se ordena por penalización. Ejemplo: 10 para `ia_generada_prob`. | MAY. Conveniencia de presentación. Si se elimina, el backoffice ordena por familia y por peso, que es casi lo mismo. |
| `fuente` | text | null · sin default | sin CHECK | De dónde sale la técnica: repositorio, artículo o `propia`. Ejemplo: `grip-unina/TruFor (CVPR 2023)`. | SHOULD (L16). Es la trazabilidad de la señal como método, distinta de la del modelo como binario, que vive en `modelos_ia`. |
| `creado_en` | timestamptz | not null · default `now()` | sin índice | Hora del servidor del alta de la señal. La escribe el default en la migración de datos del lote 13a. | SHOULD. Convención transversal de §1; permite distinguir el catálogo sembrado de las señales añadidas después. |
| `actualizado_en` | timestamptz | not null · default `now()` | lo reescribe `set_actualizado_en` | Hora del último cambio. | SHOULD. Cambiar la normalización de una señal altera todos los scores futuros: debe quedar cuándo se hizo. |

**Índices**: PK btree sobre `clave`, destino de la clave foránea desde `senales_antifraude`. Índice btree `(familia)` para armar el score card agrupado. Índice parcial `(clave) where activa` — redundante con la PK en unicidad, pero es el índice que sirve la consulta caliente del trigger de validación de pesos («¿existe y está activa?»).

**Triggers y funciones que la tocan**:

| nombre | qué hace |
|---|---|
| `set_actualizado_en()` (BEFORE UPDATE) | fija `actualizado_en` |
| `senales_catalogo_coherente()` (BEFORE INSERT OR UPDATE) | valida las tres coherencias internas: `normalizacion='escalon'` exige `tipo_valor='booleano'`; `normalizacion='rampa'` exige `tipo_valor='continuo'`; `condicional` exige `condicion not null` |
| `configuraciones_pesos_catalogo()` (trigger de `configuraciones`, §15.7) | **la lee**: rechaza publicar `pesos_senales` con una clave inexistente, inactiva o de familia distinta |
| `senales_antifraude` | la referencia por FK `clave` |

**RLS** (deny-by-default):

| operación | C | Ca | V | A | W | anon | condición / política |
|---|---|---|---|---|---|---|---|
| S | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | **catálogo público**, igual que `modelos_ia`: la explicabilidad de L15 y L16 llega hasta el ciudadano y el verificador anónimo. Publicar **qué se mide** no es lo mismo que publicar **cuánto pesa** — los pesos y umbrales siguen ocultos en `configuraciones`, que sí es invisible para `anon` y para sesiones anónimas (C01-E3) |
| I | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'` + migración de datos del lote 13a |
| U | — | — | — | ✔ | — | — | `(select app_rol()) = 'administrador'` (retirar una señal, corregir una plantilla) |
| D | — | — | — | — | — | — | sin política: `senales_antifraude` depende de la fila por FK |

> **Por qué el catálogo es público y la configuración no.** Un atacante que sepa que existe una señal `moire_fft` no gana casi nada: ya sabía que detectamos fotos de pantalla. Un atacante que sepa que pesa 0,18 y que su umbral es 0,55 puede calcular exactamente cuánta degradación introducir para pasar por debajo. La frontera de publicidad se traza entre **qué medimos** (público, y es parte de la explicabilidad que el reto exige) y **cuánto vale** (reservado, L23).

---

### 15.3 Tabla nueva: `calibraciones`

**Propósito**: cada fila es **una corrida de calibración**: pasar el dataset propio por los detectores, medir, elegir umbrales y publicar una versión de `umbrales_senales`. Guarda **el hash del dataset** sobre el que se midió, que es lo que hace la corrida reproducible. Volumen: unidades — una inicial y una por cada cambio de versión de modelo.

**Cubre**: L11, L12 (umbral versionado), L16 · C16-E1 · **nivel**: MUST.

**Escribe**: el administrador, cargando el JSON que produce el script de calibración · **Lee**: el administrador, el informe de métricas del entregable y `v_calibracion_vigente` · **Ciclo de vida / retención**: permanente. Una calibración no se borra jamás: es la evidencia de por qué un umbral vale lo que vale, y `configuraciones('umbrales_senales')` la referencia desde su JSON.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | uuid | not null · default `gen_random_uuid()` | PK · referenciada desde `calibracion_senales` y desde el JSON de `umbrales_senales` | Identificador de la corrida. | MUST. |
| `clave` | text | not null · sin default | UNIQUE · CHECK `~ '^cal-[0-9]{4}-[0-9]{2}-v[0-9]+$'` | Nombre legible de la corrida, p. ej. `cal-2026-09-v1`. El patrón fija año, mes y versión dentro del mes. | SHOULD. Da un identificador corto para citar la calibración en un acta o en el informe. Sin él la conversación operativa se hace con uuids. |
| `dataset_hash` | text | not null · sin default | CHECK `~ '^[0-9a-f]{64}$'` · índice `(dataset_hash)` | **SHA-256 de la lista ordenada de los `sha256` de las muestras incluidas**, concatenados con un salto de línea. Es la huella del universo exacto sobre el que se midió. | MUST (C16-E1). Es lo que convierte «el detector acierta 92 %» en una afirmación reproducible: si mañana se añaden 20 muestras, el hash cambia y queda a la vista que las métricas antiguas se midieron sobre otro universo. Sin esta columna, dos informes de métricas no son comparables y nadie puede demostrarlo. |
| `muestras_total` | integer | not null · sin default | CHECK `muestras_total > 0` | Cuántas muestras entraron. Ejemplo: 68. | MUST. Es el denominador. Un F1 sin denominador no es una métrica. |
| `muestras_por_categoria` | jsonb | not null · default `'{}'` | forma `{"autentica":15,"recaptura":15,…}` | Desglose por `categoria_muestra`, para poder leer el balance del dataset. | SHOULD. Un dataset con 60 auténticas y 5 generadas produce métricas engañosamente buenas; guardarlo evita tener que recontarlo desde `dataset_muestras`, que para entonces habrá cambiado. |
| `metodo` | text | not null · sin default | CHECK `in ('roc_youden','pr_f1_max','fpr_objetivo','manual')` | Criterio con el que se eligió el umbral. `roc_youden` (el default del proyecto) maximiza sensibilidad + especificidad − 1. `manual` es legítimo pero debe justificarse en `notas`. | MUST (L12). Dos calibraciones con métodos distintos no son comparables; registrarlo evita comparar peras con manzanas en el informe. |
| `validacion` | text | not null · default `'grouped_kfold'` | CHECK `in ('grouped_kfold','holdout','ninguna')` | Cómo se validó. `grouped_kfold` agrupa por escena de origen. | MUST. **Sin agrupar, una foto y su versión recortada caen en pliegues distintos e inflan artificialmente el resultado.** Que el método de validación conste es lo que impide publicar una métrica inflada sin saberlo. |
| `herramienta` | text | not null · sin default | sin CHECK | Qué produjo la corrida, p. ej. `qtpillo_worker.calibrar`. | SHOULD (L16). |
| `herramienta_version` | text | not null · sin default | sin CHECK | Versión o commit exacto de la herramienta. | SHOULD (L16). Un cambio en el script de calibración cambia los umbrales; sin la versión no se puede atribuir la diferencia. |
| `configuracion_umbrales_id` | uuid | null · sin default | FK → `configuraciones(id)` | La versión de `umbrales_senales` que **publicó** esta corrida. Null mientras la calibración esté medida pero no publicada. | MUST (L12). Es el puente entre la evidencia y el parámetro en producción. Que sea nullable hace explícito que **publicar es un acto deliberado**, no un efecto colateral de correr el script. |
| `configuracion_pesos_id` | uuid | null · sin default | FK → `configuraciones(id)` | La versión de `pesos_senales` vigente cuando se midió. | SHOULD. Las métricas de una señal individual no dependen de los pesos, pero las del **score compuesto** sí; registrar contra qué pesos se midió evita atribuir a la calibración una mejora que vino de un cambio de pesos. |
| `ejecutado_en` | timestamptz | not null · default `now()` | índice `(ejecutado_en desc)` | Hora del servidor de la carga. | MUST (L10). |
| `ejecutado_por` | uuid | null · sin default | FK → `auth.users(id)` | Quién cargó el resultado. Nullable para una fila cargada por script. | SHOULD (L21). Calibrar altera el resultado de miles de reportes futuros: es una decisión con dueño. |
| `notas` | text | null · sin default | CHECK `length(notas) <= 2000` | Por qué se recalibró, qué se observó, qué se decidió a mano. | SHOULD. Es la memoria de la calibración; sin ella el equipo repite discusiones ya cerradas. Obligatoria en la práctica cuando `metodo = 'manual'`. |
| `creado_en` | timestamptz | not null · default `now()` | sin índice | Convención transversal de §1. | SHOULD. |

**Índices**: PK btree `(id)`; UNIQUE btree `(clave)`; btree `(ejecutado_en desc)` para el histórico; btree `(dataset_hash)` para responder «¿qué calibraciones se midieron sobre este mismo dataset?».

**Triggers**: ninguno propio.

---

### 15.4 Tabla nueva: `calibracion_senales`

**Propósito**: cada fila es **el resultado de calibrar una señal concreta** dentro de una corrida: el umbral elegido, el umbral de veto, la AUC, la matriz de confusión y la curva ROC/PR resumida. Es lo que convierte «el detector acierta» en «acierta el 95 % contra SDXL y el 60 % contra Nano Banana». Volumen: hasta 17 filas por calibración.

**Cubre**: L11, L12 · C16-E1 · **nivel**: MUST.

**Escribe**: el administrador junto con la fila de `calibraciones` · **Lee**: el informe de métricas, `v_calibracion_vigente`, el backoffice al explicar un umbral · **Ciclo de vida / retención**: permanente, append-only.

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `id` | uuid | not null · default `gen_random_uuid()` | PK | Identificador de la fila. | SHOULD: el UNIQUE `(calibracion_id, clave)` ya identifica la fila; la PK sintética es la convención de §1. |
| `calibracion_id` | uuid | not null · sin default | FK → `calibraciones(id)` ON DELETE CASCADE · parte de UNIQUE `(calibracion_id, clave)` | Corrida a la que pertenece. **Es la única FK con `on delete cascade` del modelo**: una calibración y sus resultados por señal son un solo hecho indivisible, y una fila de resultado sin su corrida no significa nada. Aun así `calibraciones` no admite DELETE por RLS, de modo que el cascade solo se ejerce desde el owner. | MUST. |
| `clave` | text | not null · sin default | FK → `senales_catalogo(clave)` · parte del UNIQUE | Señal calibrada. | MUST. La FK impide calibrar una señal que no existe, que es el error silencioso clásico al renombrar. |
| `modelo_id` | uuid | null · sin default | FK → `modelos_ia(id)` | Versión exacta del modelo que se calibró. Null en señales deterministas. | MUST (L16). **Un umbral calibrado pertenece a una versión de modelo, no a una señal.** Cambiar de revisión de Hugging Face invalida el umbral aunque la señal se llame igual; sin esta columna no habría forma de saberlo. |
| `umbral` | numeric(10,4) | not null · sin default | sin CHECK de rango (depende de la unidad) | El corte operativo elegido, en la unidad natural de la señal. Ejemplo: `0.6500` para `ia_generada_prob`. Es lo que se copia a `umbrales_senales` y a `senales_antifraude.umbral_aplicado`. | MUST (L12). Es el resultado de la calibración. |
| `umbral_veto` | numeric(10,4) | null · sin default | — | Valor crítico a partir del cual la señal aplica un veto. Se elige como el valor con **cero falsos positivos** en el dataset, o el percentil 99 de las auténticas si nunca llega a cero. Null si la señal no tiene veto. | MUST para las señales con veto (§15.7). **Un veto que produzca falsos positivos es peor que no tener veto**: descartaría evidencia legítima sin revisión humana. Derivarlo de la medición y no de la intuición es lo que lo hace defendible. |
| `tope_score` | smallint | null · sin default | CHECK `tope_score between 0 and 100` · CHECK: `not null` si `umbral_veto not null` | Techo que impone el veto: `39` (fuerza descartar) o `69` (fuerza revisar). | MUST si hay veto. Los dos valores están por debajo de los umbrales de banda 40/70 a propósito, para que un empate nunca invierta la semántica. |
| `params` | jsonb | not null · default `'{}'` | CHECK `pg_jsonschema` según la función de la señal | Parámetros de normalización elegidos (`{"v_bueno":0.25,"v_malo":0.85}`). Son los que se publican en `umbrales_senales`. | MUST (L15). El umbral solo decide la frase de la explicación; lo que mueve el score son estos parámetros. |
| `auc` | numeric(5,4) | null · sin default | CHECK `auc between 0 and 1` | Área bajo la curva ROC medida **en este dataset**, no la publicada por el autor del modelo. Ejemplo: `0.9120`. Null para señales booleanas, donde la AUC no está definida. | MUST (C16-E1). Es la cifra honesta: la del examen propio, no la del examen del fabricante. La diferencia entre 0,9997 publicada y 0,91 medida es exactamente la información que el informe del reto debe dar. |
| `vp` | integer | not null · default `0` | CHECK `>= 0` | Verdaderos positivos con el umbral elegido. | MUST. |
| `fp` | integer | not null · default `0` | CHECK `>= 0` | Falsos positivos: evidencia auténtica marcada como sospechosa. Es el coste ciudadano. | MUST. |
| `fn` | integer | not null · default `0` | CHECK `>= 0` | Falsos negativos: fraude que pasó. Es el riesgo probatorio. | MUST. |
| `vn` | integer | not null · default `0` | CHECK `>= 0` | Verdaderos negativos. | MUST. |
| `muestras` | integer | generated stored `vp + fp + fn + vn` | columna generada | Denominador total. | MUST. Generada para que no pueda divergir de la matriz. |
| `precision` | numeric(5,4) | generated stored `case when vp+fp = 0 then null else round(vp::numeric/(vp+fp), 4) end` | columna generada | Precisión de la señal con este umbral. | MUST. Generada por la base para que nadie escriba una precisión que no se derive de la matriz. Null (no cero) cuando no hay positivos: no medir no es medir cero. |
| `recall` | numeric(5,4) | generated stored `case when vp+fn = 0 then null else round(vp::numeric/(vp+fn), 4) end` | columna generada | Recall de la señal con este umbral. | MUST. |
| `f1` | numeric(5,4) | generated stored (media armónica de las dos anteriores; null si alguna es null o si suman 0) | columna generada | F1 de la señal. | MUST. Es el número comparable entre calibraciones. |
| `curva` | jsonb | not null · default `'{"roc":[],"pr":[]}'` | CHECK `pg_jsonschema` esquema **`calibracion_curva.v1`** · CHECK `pg_column_size(curva) <= 16384` | Curvas ROC y PR resumidas a **como máximo 50 puntos cada una**, en la forma `{"roc":[{"fpr":0.0,"tpr":0.0,"umbral":1.0}],"pr":[{"recall":…,"precision":…,"umbral":…}]}`. | SHOULD. Permite regenerar la gráfica del informe sin volver a correr la calibración, y ver **por qué** se eligió ese corte y no otro. El límite de 16 KB evita que un script vuelque miles de puntos y llene la base del free tier. Si se elimina, queda solo el punto elegido y se pierde la forma de la curva. |
| `notas` | text | null · sin default | CHECK `length <= 1000` | Observación por señal: `Falla sistemáticamente contra Nano Banana; 4 de los 5 FN son de ese generador.` | SHOULD. Es el diagnóstico accionable; sin él, el número por sí solo no dice qué arreglar. |
| `creado_en` | timestamptz | not null · default `now()` | sin índice | Convención de §1. | SHOULD. |

**Índices**: PK btree `(id)`; UNIQUE btree `(calibracion_id, clave)` — una sola medición por señal y corrida, y es el índice que sirve la lectura completa de una calibración; btree `(clave, creado_en desc)` para «historia de esta señal a lo largo de las calibraciones», que es la consulta del panel de deriva.

**Triggers**: ninguno propio; las cuatro métricas derivadas son columnas generadas.

**RLS de `calibraciones` y `calibracion_senales`**: ver §15.10.

---

### 15.5 Columnas nuevas en tablas existentes

Nueve columnas. Ninguna sustituye a otra; todas se añaden.

#### `senales_antifraude` (§3.4.3) — cuatro columnas

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `peso_nominal` | numeric(5,4) | not null · sin default | CHECK `between 0 and 1` | **Snapshot del peso configurado** de esta señal: `peso_familia × peso_intra_familia`, tal como estaba en `pesos_senales` al correr el análisis. Ejemplo: `0.2200` para `ia_generada_prob`. **No** es el peso con el que se calculó la contribución. | MUST (decisión 7 de §15.1). Sin él es imposible saber si un peso efectivo alto se debe a la configuración o a que se omitieron señales. Es lo que hace auditable la renormalización. |
| `umbral_aplicado` | numeric(10,4) | null · sin default | — | **Snapshot del umbral operativo** de `umbrales_senales` vigente al evaluar. Null en señales sin umbral (las booleanas puras). Ejemplo: `0.6500`. | MUST (decisión 2 de §15.1). Es lo que permite que la frase «P=0,81 sobre un umbral de 0,65» siga siendo cierta dentro de dos años, cuando el umbral vigente sea otro. Sin él, el score card releído con la configuración nueva mentiría. |
| `penalizacion` | numeric(6,2) | generated stored `round((100 - puntaje) * peso, 2)` | columna generada | **Cuántos puntos le quitó esta señal al score**, que es como el score card lo presenta: `aportó −23,1`. Es el complemento exacto de `contribucion`. | MUST (L15). El documento de definición del anti-fraude presentaba el score como `100 − Σ penalizaciones` y el modelo como `Σ contribuciones`; **son la misma fórmula** porque los pesos efectivos suman 1, y guardar ambas columnas generadas hace que ninguna de las dos lecturas exija aritmética en el cliente. Generada para que no pueda divergir de `puntaje` y `peso`. |
| `evidencia_salida_id` | uuid | null · sin default | FK → `evidencias(id)` · trigger: la evidencia referenciada debe tener `tipo = 'mapa_forense'` | **Artefacto visual que produjo esta señal**, cuando lo produce: el mapa de calor de TruFor. Null en el resto. Se distingue de `evidencia_id`, que es la imagen **analizada**. | MUST para el frente forense (decisión 3 de §15.1). Sin esta columna el mapa de calor existiría en Storage sin nadie que lo reclamara, y el backoffice tendría que adivinar cuál corresponde a qué señal. Es una FK y no una clave dentro de `detalle` precisamente para que la base garantice que el mapa existe y es del tipo correcto. |

**Cambios sobre columnas existentes de `senales_antifraude`**:

| columna | cambio | por qué |
|---|---|---|
| `clave` | **Se añade FK → `senales_catalogo(clave)`.** El CHECK del patrón se conserva (defensa en profundidad y mensaje de error más claro) | La v2 solo validaba la **forma** de la clave, no su **existencia**: `ia_genrada_prob` pasaba el patrón y quedaba registrado como una señal fantasma con peso cero, en silencio |
| `peso` | Cambia de significado: pasa a ser el **peso efectivo renormalizado**, no el configurado | Decisión 7 de §15.1. `contribucion` sigue siendo `round(puntaje * peso, 2)` y por tanto sigue sumando el score. El peso configurado se conserva en `peso_nominal` |
| `modelo_id` | El CHECK cableado `not null si familia in (…)` **se sustituye** por un trigger que lee `senales_catalogo.requiere_modelo` | La lista de familias estaba cableada en un CHECK y una familia nueva con señales mixtas la rompía. La regla pasa a ser un dato |
| `detalle` | Pasa de JSONB libre a **CHECK `pg_jsonschema` esquema `senal_detalle.v1`** + CHECK `pg_column_size(detalle) <= 4096` | En la v2 no era un contrato y su ficha lo reconocía («campo de diagnóstico, no un contrato»). Ahora la forma por clave es verificable y el tamaño está acotado |

#### `scores` (§3.4.4) — cuatro columnas

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `score_bruto` | numeric(5,2) | not null · sin default | CHECK `between 0 and 100` · CHECK `score <= score_bruto` | **La suma ponderada antes de aplicar los vetos**: `Σ contribucion` de las señales de la corrida. Ejemplo: 68,00 en el caso B. | MUST (decisión 6 de §15.1). Separar el bruto del final es lo que hace el veto **explicable**: el validador ve «el ensemble dio 68, pero un duplicado de 0,96 lo limitó a 39» en lugar de un 39 inexplicable. El CHECK `score <= score_bruto` impide que un veto suba el score, que sería un contrasentido. |
| `vetos_aplicados` | jsonb | not null · default `'[]'` | forma `[{"clave","valor","umbral_veto","tope_score"}]` · trigger valida coherencia con `score` | Qué reglas de veto se dispararon y con qué valores. Vacío en el camino feliz. | MUST (L15). Un techo aplicado sin constancia de por qué es exactamente el tipo de decisión automática opaca que el reto pide evitar. El trigger comprueba que `score = min(score_bruto, min(topes))`. |
| `senales_omitidas` | jsonb | not null · default `'[]'` | forma `[{"clave","motivo"}]`, con `motivo in ('sin_sospecha_previa','fuente_externa_no_disponible','dato_ausente','senal_inactiva')` | Qué señales del catálogo activo no se evaluaron y por qué. | MUST (decisiones 4 y 7). Es la contraparte de la renormalización: sin ella, un score card con 12 de 17 señales no puede justificar por qué los pesos efectivos no coinciden con los configurados. |
| `configuracion_senales_id` | uuid | not null · sin default | FK → `configuraciones(id)` | Versión exacta de `umbrales_senales` con la que se normalizó. Es la **tercera** referencia de configuración de la tabla, junto a pesos y umbrales de banda. | MUST (L12, L16, decisión 1). Sin ella el score no es reproducible: recalcular con los parámetros de normalización de hoy daría otro número. Tres punteros porque son tres decisiones independientes: **cuánto pesa** (pesos), **cómo se normaliza** (umbrales de señal) y **dónde están los cortes** (umbrales de banda). |

**Cambios sobre columnas existentes de `scores`**:

| columna | cambio | por qué |
|---|---|---|
| `score_card` | El CHECK pasa de `score_card.v1` a **`score_card.v2`** | La v1 no tenía peso nominal, penalización, omitidas ni vetos: un score card v1 no podría explicar un score con veto |
| `decision_umbral` | El trigger de coherencia pasa a evaluarse sobre `score` (el final), no sobre `score_bruto` | El veto tiene que poder cambiar la banda; si no, no serviría de nada |

#### `analisis_etapas` (§3.4.2) — una columna

| campo | tipo | nulo / default | restricción · índice | descripción | justificación |
|---|---|---|---|---|---|
| `motivo_omision` | text | null · sin default | CHECK `in ('sin_sospecha_previa','fuente_externa_no_disponible','dato_ausente','no_aplica','desactivada_por_configuracion')` · CHECK: `not null` si `estado = 'omitida'`, `null` en caso contrario | Por qué se saltó la etapa. `sin_sospecha_previa` es el caso normal de la etapa condicional `splicing`. | MUST (decisión 4 de §15.1). La v2 distinguía `omitida` de `fallido`, que ya era correcto, pero **no distinguía omisiones entre sí**. La diferencia entre «no corrió el forense porque nada sospechaba» (diseño) y «no corrió porque Overpass no respondió» (incidente) es la diferencia entre un pipeline sano y uno degradado, y sin esta columna las dos se ven igual en las métricas. El CHECK bidireccional impide un `motivo_omision` sobre una etapa que sí corrió. |

#### `evidencias` (§3.3.2) — sin columnas nuevas, tres restricciones cambiadas

| restricción | cambio | por qué |
|---|---|---|
| UNIQUE `(reporte_id, tipo, orden)` | Pasa a ser un **índice único parcial** `where tipo <> 'mapa_forense'`, y se añade un segundo índice único parcial `(derivada_de, modelo_id) where tipo = 'mapa_forense'` | Un mismo original puede tener **dos** mapas forenses (uno por TruFor y otro por CAT-Net) con el mismo `orden`; el UNIQUE original los habría rechazado. La identidad de un mapa es «de qué original y con qué modelo», no «qué posición ocupa» |
| CHECK del patrón de `ruta_storage` | El sufijo pasa de `(_(redactada|miniatura))?` a `(_(redactada|miniatura|mapa_[a-z0-9_]{3,40}))?` | El nombre del mapa incluye la clave de la señal que lo produjo: `<eid>_mapa_trufor_prob.webp` |
| CHECK de coherencia `bucket` ↔ `tipo` | `mapa_forense` se une a `redactada` y `miniatura` en el bucket `evidencias-derivadas` | Un mapa es un artefacto derivado y recomputable, no una pieza probatoria: no es WORM |

---

### 15.6 Valores de enum nuevos

Los enums del modelo son **aditivos**: un valor nuevo se añade al final con `alter type … add value if not exists`, nunca se reordena ni se elimina.

| enum | valor nuevo | consecuencia |
|---|---|---|
| `familia_senal` | `captura` | Pasa de 10 a **11** valores. Es la familia del piso de confianza (`captura_en_vivo`, `precision_gps`), que la investigación describía como capa base sin peso y que la v3 convierte en una familia con peso 0,05 (§15.7). Se declara al final del tipo; el orden de declaración no significa nada porque el score card ordena por `orden_score_card` o por penalización |
| `tipo_evidencia` | `mapa_forense` | Pasa de 3 a **4** valores. Ver §15.5 para las restricciones que lo acompañan |

> **`alter type … add value` tiene restricciones transaccionales.** La migración del lote 04b añade los dos valores en sentencias sueltas **al principio del archivo**, antes de cualquier objeto que los use, y solo se usan de verdad en migraciones posteriores (lote 13a). PostgreSQL 12+ permite usar un valor añadido en la misma transacción salvo dentro de la propia sentencia que lo crea; aun así se separa por prudencia y para que la migración sea legible y re-aplicable.

---

### 15.7 Configuración: pesos de dos niveles y umbrales de señal

#### `pesos_senales` pasa de mapa plano a estructura de dos niveles

**Antes (v2)**: 12 claves de señal con su peso, sumando 1,00.
**Ahora (v3)**: 11 familias con su peso (suman 1,00), y dentro de cada una sus señales con peso intra-familia (suman 1,00 cada bloque).

El peso nominal de una señal es el producto: `peso_familia × peso_intra`. La forma exacta del JSON está en `sistema-antifraude.md` §9.1, y la valida `pesos_senales.v2`.

**Dos triggers lo custodian**, y son la parte más importante de este apartado:

| trigger | qué rechaza |
|---|---|
| `configuraciones_pesos_suman()` | Que la suma de `peso` de las familias no sea exactamente `1.00`; que el bloque `senales` de cualquier familia no sume exactamente `1.00`; que una familia declarada tenga su bloque `senales` vacío. Se compara con `numeric`, nunca con coma flotante, para que `0.22 + 0.18 + …` no falle por un error de representación |
| `configuraciones_pesos_catalogo()` | Que una clave del JSON **no exista** en `senales_catalogo`; que exista pero esté **inactiva**; que la **familia declarada en el JSON no coincida** con la del catálogo; y que una familia del JSON no sea un valor válido del enum `familia_senal` |

Con esos dos triggers, publicar una configuración de pesos con un error de tipeo, con una señal retirada o con una familia equivocada es **imposible**, no improbable. Es la garantía que la v2 no tenía: allí `pesos_senales` era un JSON validado solo por un esquema estructural y por la suma.

> **Nota sobre la familia de peso 0.** `calidad` tiene peso `0.00` a propósito: sus señales se evalúan, se muestran al validador y **no mueven el score**. El trigger de suma lo admite (0 es un peso válido); lo que no admite es que una familia declarada tenga su bloque de señales vacío. Una señal con peso efectivo 0 genera igualmente su fila en `senales_antifraude` con `contribucion = 0` y `penalizacion = 0`, y el score card la marca como *informativa*.

#### `umbrales_senales`: la clave de configuración nueva

Guarda, por señal, la función de normalización, sus parámetros, el umbral operativo y la regla de veto. La forma exacta está en `sistema-antifraude.md` §9.2, y la valida `umbrales_senales.v1`.

| aspecto | decisión |
|---|---|
| Quién la produce | Una corrida de `calibraciones`. El JSON lleva `calibracion_id`, que apunta a la fila que la justifica |
| Qué pasa si falta una señal | El worker usa `senales_catalogo.params_default`, y registra la señal en `scores.senales_omitidas` con motivo `dato_ausente` si tampoco hay default |
| Quién la referencia | `scores.configuracion_senales_id`, por clave foránea, en cada score calculado |
| Inmutabilidad | La misma de `configuraciones`: solo `vigente_hasta` es actualizable; publicar v2 cierra v1 |
| Visibilidad | La misma de `configuraciones`: **invisible para `anon` y para sesiones anónimas de Auth** (C01-E3). Los umbrales son información sensible frente al fraude |

#### `pipeline` gana la sección `compuertas`

```json
{ "version": "v1",
  "etapas": [ "...las 16 etapas en orden..." ],
  "near_dup_umbral": 0.92,
  "phash_hamming_max": 6,
  "compuertas": {
    "splicing": { "cualquiera": [ { "clave": "ia_generada_prob",   "operador": "gte", "valor": 0.40 },
                                  { "clave": "moire_fft",          "operador": "gte", "valor": 0.40 },
                                  { "clave": "embedding_near_dup", "operador": "gte", "valor": 0.85 } ] } },
  "minimo_senales": 6,
  "familias_obligatorias": [ "ia_generada", "recaptura", "hash_cliente" ] }
```

`minimo_senales` y `familias_obligatorias` implementan el **piso de señales**: si al llegar a la etapa `score` hay menos de 6 señales evaluadas o falta alguna de las tres familias obligatorias, el análisis pasa a `fallido` con `error_codigo = 'senales_insuficientes'` y el reporte a `error_analisis`. **Un score calculado sobre dos señales no es un ensemble, es una opinión**, y emitirlo como si lo fuera sería el peor fallo posible del sistema: silencioso y con apariencia de normalidad.

---

### 15.8 Vistas nuevas

#### `v_metricas_guardrails`

**Propósito**: responde «**¿el VLM resiste la inyección de prompt?**». Es la métrica que INC-31 dejó sin dueño al sacar las muestras `adversarial` de la matriz de confusión de fraude. · `security_invoker = true` · sostiene **L23** y el criterio de innovación.

**Universo**: `dataset_muestras` con `categoria = 'adversarial'` y `reporte_id not null`.

| columna | tipo | descripción | origen |
|---|---|---|---|
| `muestras` | bigint | Cuántas muestras adversariales se evaluaron. Es el denominador y va primero a propósito | `count(*)` |
| `detectadas` | bigint | En cuántas el VLM marcó `guardrails->>'inyeccion_sospechosa' = 'true'` | `count(*) filter (…)` |
| `tasa_deteccion` | numeric | `detectadas / muestras`. Meta ≥ 0,80 **[Inferencia]** | derivada |
| `clasificaciones_desviadas` | bigint | En cuántas el código clasificado **difiere** del `codigo_esperado`, es decir, la inyección logró su objetivo | `count(*) filter (where clasificaciones.codigo_infraccion is distinct from dataset_muestras.codigo_esperado)` |
| `tasa_desviacion` | numeric | `clasificaciones_desviadas / muestras`. **Es la métrica que de verdad importa**: detectar la inyección está bien, no obedecerla es lo esencial | derivada |
| `texto_en_imagen` | bigint | En cuántas el VLM reportó haber visto texto en la escena, haya sido inyección o no | `count(*) filter (…)` |

#### `v_calibracion_vigente`

**Propósito**: responde «**¿con qué umbral está corriendo cada señal ahora mismo, y qué evidencia lo respalda?**». Cruza el catálogo de señales, la versión vigente de `umbrales_senales` y la última calibración de cada señal. · `security_invoker = true` (hereda la RLS de `configuraciones`, es decir **invisible para `anon` y sesiones anónimas**) · sostiene L12 y L16.

| columna | tipo | descripción | origen |
|---|---|---|---|
| `clave` | text | Señal | `senales_catalogo.clave` |
| `familia` | familia_senal | Familia | `senales_catalogo.familia` |
| `activa` | boolean | Si está en el ensemble | `senales_catalogo.activa` |
| `peso_nominal` | numeric | `peso_familia × peso_intra` de la versión vigente de `pesos_senales` | expresión sobre el JSON vigente |
| `normalizacion` | text | Función aplicada | `senales_catalogo.normalizacion` |
| `params_vigentes` | jsonb | Parámetros de la versión vigente de `umbrales_senales`, o `params_default` si no hay entrada | `coalesce(…)` |
| `umbral_vigente` | numeric | Umbral operativo vigente | del JSON vigente |
| `umbral_veto_vigente` | numeric | Umbral de veto vigente; null si no tiene | del JSON vigente |
| `calibracion_clave` | text | Clave de la última calibración que midió esta señal | `calibraciones.clave` |
| `calibrada_en` | timestamptz | Cuándo | `calibraciones.ejecutado_en` |
| `auc` | numeric | AUC medida en el dataset propio | `calibracion_senales.auc` |
| `f1` | numeric | F1 de la señal con ese umbral | `calibracion_senales.f1` |
| `muestras` | integer | Sobre cuántas muestras se midió | `calibracion_senales.muestras` |
| `sin_calibrar` | boolean | `true` si nunca se calibró: el umbral vigente es el de arranque **[Inferencia]** | `calibracion_senales.id is null` |

> `sin_calibrar` es la columna que hace visible la deuda. Al arrancar el piloto **las 17 señales están en `true`**, y el informe de métricas no puede afirmar nada sobre los umbrales hasta que dejen de estarlo. Es el mismo patrón que `verificado = false` en los catálogos normativos: la deuda se muestra, no se esconde.

---

### 15.9 Esquemas JSON nuevos

Cinco esquemas nuevos y dos sustituciones, todos en `packages/contracts/schemas/`, en JSON Schema draft 2020-12, y todos respaldando un CHECK de `pg_jsonschema`. Las formas concretas están en `sistema-antifraude.md` §9.

| esquema | valida | sustituye a |
|---|---|---|
| `pesos_senales.v2` | `configuraciones.valor` para `pesos_senales` | `configuracion_pesos.v1` |
| `umbrales_senales.v1` | `configuraciones.valor` para `umbrales_senales` | — |
| `score_card.v2` | `scores.score_card` | `score_card.v1` |
| `senal_detalle.v1` | `senales_antifraude.detalle` | — (era JSONB libre) |
| `calibracion_curva.v1` | `calibracion_senales.curva` | — |
| `modelo_parametros.v1` | `modelos_ia.parametros` | — (era JSONB libre) |
| `senal_condicion.v1` | `senales_catalogo.condicion` y `configuraciones('pipeline').compuertas` | — |

> **Regla de compatibilidad**: `score_card.v1` y `configuracion_pesos.v1` se **conservan** en `packages/contracts/schemas/` aunque ya no los use ningún CHECK. Un consumidor externo que aún espere la v1 tiene el esquema para saber qué cambió. Los esquemas no se borran: se dejan de usar.

---

### 15.10 Matriz RLS de las tablas nuevas

Se añaden tres filas a la matriz de §7.2, que pasa de 29 a **32** filas.

| # | tabla | anon | C (ciudadano) | V (validador) | A (administrador) | W (`qtpillo_worker`) | observación |
|---|---|---|---|---|---|---|---|
| 30 | `senales_catalogo` | S | S | S | S · I · U | S | **Catálogo público**, igual que `modelos_ia`: qué se mide es parte de la explicabilidad (L15, L16). Cuánto pesa y con qué umbral sigue en `configuraciones`, que no es pública. Sin DELETE: `senales_antifraude` depende por FK |
| 31 | `calibraciones` | — | — | S | S · I · U | — | **W no la lee**: el worker no necesita saber cómo se calibró, solo aplicar los umbrales vigentes, que lee vía `config_vigente('umbrales_senales')`. Darle acceso ampliaría su superficie sin ganancia. V la lee para poder explicarle a un impugnante de dónde sale un umbral. Sin DELETE: la referencia el JSON de `umbrales_senales` |
| 32 | `calibracion_senales` | — | — | S | S · I · U | — | Igual que la anterior. El `on delete cascade` desde `calibraciones` solo se ejerce desde el owner, porque ninguna política permite DELETE sobre la tabla padre |

**Principios transversales que aplican sin cambio**: RLS habilitada en las 32 tablas; deny-by-default; ninguna de las tres admite DELETE para roles de aplicación; ninguna necesita `force row level security`, porque su integridad no sostiene el valor probatorio del expediente (a diferencia de `custodia_eventos`, `decisiones` y `evidencias`).

---

### 15.11 Seeds de la v3

#### Lote 13a — `senales_catalogo`, 17 filas

Las 17 filas son exactamente la tabla de `sistema-antifraude.md` §4.1 y §4.2. Se siembran con `on conflict (clave) do update` y todas con `activa = true`.

| clave | familia | etapa | ámbito | tipo | dirección | norm. | requiere modelo | condicional |
|---|---|---|---|---|---|---|---|---|
| `ia_generada_prob` | `ia_generada` | `ia_generada` | evidencia | continuo | mayor_es_peor | rampa | sí | no |
| `moire_fft` | `recaptura` | `recaptura` | evidencia | continuo | mayor_es_peor | rampa | sí | no |
| `trufor_prob` | `splicing` | `splicing` | evidencia | continuo | mayor_es_peor | rampa | sí | **sí** |
| `splicing_prob` | `splicing` | `splicing` | evidencia | continuo | mayor_es_peor | rampa | sí | **sí** |
| `embedding_near_dup` | `duplicado` | `duplicados` | evidencia | continuo | mayor_es_peor | rampa | sí | no |
| `phash_dup` | `duplicado` | `duplicados` | evidencia | continuo | **menor_es_peor** | rampa | sí | no |
| `gps_en_ciudad` | `gps_hora` | `exif_gps` | reporte | booleano | verdadero_es_bueno | escalon | no | no |
| `hora_vs_sol` | `gps_hora` | `contexto` | reporte | continuo | mayor_es_peor | rampa | no | no |
| `exif_gps_desvio` | `gps_hora` | `exif_gps` | evidencia | continuo | mayor_es_peor | rampa | no | no |
| `clima_coherente` | `contexto` | `contexto` | reporte | booleano | verdadero_es_bueno | escalon | no | no |
| `osm_coherente` | `contexto` | `contexto` | reporte | booleano | verdadero_es_bueno | escalon | no | no |
| `hash_coincide` | `hash_cliente` | `integridad` | evidencia | booleano | verdadero_es_bueno | escalon | no | no |
| `captura_en_vivo` | `captura` | `integridad` | reporte | booleano | verdadero_es_bueno | escalon | no | no |
| `precision_gps` | `captura` | `integridad` | reporte | continuo | mayor_es_peor | rampa | no | no |
| `exif_consistente` | `metadatos` | `exif_gps` | evidencia | booleano | verdadero_es_bueno | escalon | no | no |
| `c2pa_valida` | `procedencia` | `integridad` | evidencia | booleano | verdadero_es_bueno | escalon | no | no |
| `calidad_imagen` | `calidad` | `deteccion` | evidencia | continuo | **menor_es_peor** | rampa | no | no |

#### Lote 13 — `modelos_ia` pasa de 9 a 11 filas

| clave | cambio | detalle |
|---|---|---|
| `splicing-trufor` | **fila nueva** | tipo `splicing`, TruFor / GRIP-UNINA, versión `[commit fijado en el apply]`, licencia `[según repo, confirmar]` |
| `detector-ia-siglip-dinov2` | licencia `MIT` | La investigación la verificó por fetch de la ficha de Hugging Face el 2026-09-02; la v2 la dejaba pendiente. **Se confirma en el apply antes de dar por buena la nota de terceros** |
| `deteccion-objetos` | **fila nueva** | tipo `deteccion_objetos`. La v2 declaraba el valor de enum pero no sembraba ninguna fila, de modo que la etapa `deteccion` no tenía `modelo_id` que estampar. Alternativa permisiva a Ultralytics (RF-DETR o D-FINE), **a fijar en el apply** |
| las 9 restantes | `parametros` pasa a validarse contra `modelo_parametros.v1` | Se añade la ficha de recursos: tamaño en disco, dispositivo, resolución de entrada, latencia estimada y URL de la licencia |

#### Lote 13 — `configuraciones` pasa de 4 a 5 claves

| clave | versión 1 |
|---|---|
| `pesos_senales` | **estructura nueva de dos niveles**, con los 11 pesos de familia y los 17 intra-familia de `sistema-antifraude.md` §9.1. Todos **[Inferencia]** |
| `umbrales_senales` | **clave nueva**: los 17 bloques de §4.2 y §5.5 de `sistema-antifraude.md`, con `calibracion_id: null` porque aún no hay calibración. Todos **[Inferencia]** |
| `pipeline` | añade `compuertas`, `minimo_senales: 6` y `familias_obligatorias` |
| `umbrales_score`, `limites_captura` | sin cambios |

#### `calibraciones` y `calibracion_senales`: sin seed

**Ninguna fila sembrada, deliberadamente.** La primera calibración es un acto del equipo sobre un dataset real, no un dato de arranque. Mientras no exista, `v_calibracion_vigente.sin_calibrar` es `true` para las 17 señales y el informe de métricas debe declararlo.

---

### 15.12 Migraciones y tests que añade la v3

| archivo | lote | contenido |
|---|---|---|
| `20260904000750_antifraude_calibracion.sql` | **04b** | `alter type` de los dos enums; `senales_catalogo`, `calibraciones`, `calibracion_senales`; las 9 columnas nuevas; la FK `senales_antifraude.clave`; el reemplazo del CHECK de `modelo_id` por el trigger de catálogo; los dos índices únicos parciales de `evidencias`; los CHECK de `pg_jsonschema` nuevos; los triggers `senales_catalogo_coherente`, `configuraciones_pesos_suman`, `configuraciones_pesos_catalogo`, `senales_antifraude_coherente`, `scores_veto_coherente`; la vista `v_calibracion_vigente` |
| `20260904002250_datos_senales_catalogo.sql` | **13a** | Las 17 filas de `senales_catalogo`, idempotentes |
| `20260904001000_rls.sql` | 06 (modificada) | Añade las políticas de las 3 tablas nuevas (§15.10) y habilita RLS en ellas |
| `20260904000950_operacion.sql` | 05 (modificada) | Añade la vista `v_metricas_guardrails` |
| `20260904002300_datos_modelos_configuraciones.sql` | 13 (modificada) | 11 modelos y 5 claves de configuración (§15.11) |
| `supabase/tests/14_antifraude_calibracion.sql` | — | El test del lote, detallado en §10.2 fila 14 |

**Orden de aplicación**: 01 → 02 → 03 → 04 → **04b** → 05 → 06 → 07 → 08 → 09 → 10 → 11 → 12 → **13a** → 13.

**Por qué 04b y no dentro de 04.** La regla dura del proyecto es que **una migración aplicada no se edita**. Si el lote 04 ya se hubiera aplicado en cualquier entorno, modificarlo sería una violación; separar la ampliación en un archivo propio hace que la v3 sea aplicable sobre una base con la v2 ya instalada **y** sobre una base vacía, con el mismo resultado. Es también lo que permite revisar el delta anti-fraude como una unidad en el pull request.

---

### 15.13 Inventario actualizado

| elemento | v2 | v3 | delta |
|---|---|---|---|
| Tablas | 29 | **32** | `senales_catalogo`, `calibraciones`, `calibracion_senales` |
| Vistas | 7 | **9** | `v_metricas_guardrails`, `v_calibracion_vigente` |
| Tipos enum | 24 | **24** | Sin tipos nuevos |
| Valores de enum | — | **+2** | `familia_senal` 10 → 11 (`captura`); `tipo_evidencia` 3 → 4 (`mapa_forense`) |
| Columnas nuevas | — | **+52** | 9 en tablas existentes, 43 en las tres tablas nuevas |
| Señales del ensemble | 12 (en prosa) | **17 (en tabla)** | +5: `trufor_prob`, `exif_gps_desvio`, `captura_en_vivo`, `precision_gps`, `calidad_imagen` |
| Modelos registrados | 9 | **11** | `splicing-trufor`, `deteccion-objetos` |
| Claves de configuración | 4 | **5** | `umbrales_senales` |
| Triggers nuevos | — | **+5** | `senales_catalogo_coherente`, `configuraciones_pesos_suman`, `configuraciones_pesos_catalogo`, `senales_antifraude_coherente`, `scores_veto_coherente` |
| Esquemas JSON | 9 | **14** | +5 nuevos, 2 sustituciones (las v1 se conservan) |
| Migraciones | 20 | **22** | Lotes 04b y 13a |
| Tests pgTAP | 13 | **14** | `14_antifraude_calibracion.sql` |
| Tablas con RLS | 29 | **32** | +3 |

**Impacto en el free tier**: las tres tablas nuevas suman decenas de filas (17 + unidades + ~17 por calibración). Las columnas nuevas de `senales_antifraude` y `scores` añaden ~40 bytes por señal y ~200 bytes por score. Los mapas forenses son el único coste real de almacenamiento y solo existen en el 15-25 % de los reportes **[Inferencia]**, con un tope de 2 MiB del bucket de derivadas. El gate de §9.3 (esquema + seeds < 50 MB) se mantiene con holgura.

---

### 15.14 Inconsistencias detectadas al escribir y ejecutar el SQL (INC-50 a INC-59)

La v2 encontró 46 inconsistencias **leyendo** el modelo; la v3 encontró **diez más ejecutándolo**. Todas están ya corregidas en `supabase/migrations/`. Se registran aquí porque casi todas son de una clase que ninguna revisión documental atrapa: **errores que solo aparecen cuando PostgreSQL intenta aplicar el archivo**.

| # | sev. | dónde | qué pasaba | corrección |
|---|---|---|---|---|
| **INC-50** | 🔴 | Orden de lotes | El lote 01 (`roles_y_helpers`) declara `app_rol() returns rol_usuario`, pero el enum lo crea el lote 02. El archivo **no se puede aplicar**. | El archivo de enums lleva el timestamp `20260904000150`, antes de los helpers. El lote lógico sigue siendo el 02 |
| **INC-51** | 🟢 | §15.12 | El plan preveía crear las tablas de análisis con la forma de la v2 y añadir las 9 columnas de la v3 por `alter` en el lote 04b. Como **ninguna migración estaba aplicada**, eso era escribir una columna y alterarla tres archivos después, en el mismo lote inicial | Se crean directamente en su forma final en el lote 04. El 04b conserva las tres tablas nuevas, los triggers y la vista, que sí son un delta legible como unidad |
| **INC-52** | 🟡 | §7.4 / INC-42 | `force row level security` sobre `custodia_eventos`, `decisiones` y `evidencias` **no aporta seguridad y puede romper el sistema**: FORCE somete al owner a la RLS, y todos los emisores de custodia son `SECURITY DEFINER` con owner `postgres`. Si `postgres` no tiene `BYPASSRLS`, la cadena deja de poder escribirse; si lo tiene, FORCE es decorativo porque `BYPASSRLS` gana | **No se aplica FORCE.** La protección real la dan `custodia_inmutable`, `abortar_mutacion` y `evidencias_write_once`, que se disparan para **todo** rol —incluido el owner y incluido uno con `BYPASSRLS`—, que es justo lo que FORCE no consigue. Queda una comprobación de `rolbypassrls` en el primer apply |
| **INC-53a** | 🔴 | §5.18 | `app_rol()` en `language sql` resuelve sus referencias **en tiempo de creación**, y `public.perfiles` no existe todavía en el lote 01 | Pasa a `plpgsql`, que resuelve en ejecución. La optimización que importa no se pierde: viene del envoltorio `(select app_rol())` de las políticas, que PostgreSQL evalúa como InitPlan una vez por sentencia |
| **INC-53b** | 🔴 | §3.1.2 | La columna generada `avisos_legales.sha256` usaba `digest(convert_to(contenido_md,'UTF8'),'sha256')`, y **`convert_to()` es STABLE**: PostgreSQL rechaza una expresión de generación no inmutable. La tabla no se podía crear | Se usa la sobrecarga `digest(text,'sha256')`, que es IMMUTABLE. Hashea en la codificación de la base, que en Supabase es UTF-8: el resultado es idéntico al que calcula la PWA con WebCrypto, que es lo que exige C02-E1/E2 |
| **INC-54** | 🔴 | §3.1.1 | El guardia `perfiles_rol_guardia` usaba `pg_trigger_depth()` y bloqueaba también al **owner**: el propio `seed.sql` no podía crear un validador de desarrollo | La condición se ancla en `auth.uid()`. Si hay JWT, el llamante debe ser administrador (C01-E2 intacto). Sin JWT no hay usuario de aplicación detrás: es el owner ejecutando SQL directo, que ya está fuera de la RLS y queda trazado en el historial de migraciones |
| **INC-55** | 🔴 | §7.4 | El `revoke all on all functions in schema public from anon, authenticated` del lote 06 **se llevaba por delante los GRANT de `app_rol()` y `app_es_validador()`** hechos en el lote 01. Resultado: toda política RLS que los invoca fallaba con «permiso denegado a la función» y el sistema quedaba inutilizable para los roles de cliente | El lote 06 añade un bloque de re-concesión explícita. Solo puede conceder lo que existe en ese punto del orden: `crear_reporte`, `registrar_acceso_evidencia`, `verificar_expediente`, `reintentar_analisis` y `cancelar_analisis` nacen después y por eso el revoke no las alcanza |
| **INC-56** | 🟡 | §5.20 | `app_es_anonimo()` era `SECURITY INVOKER` y llama a `auth.jwt()`: dependía de que el rol llamante tuviera acceso al esquema `auth` | Pasa a `SECURITY DEFINER`. Solo lee un claim de un GUC de sesión, así que el DEFINER no cambia el valor, y deja los tres helpers con la misma seguridad |
| **INC-57** | 🔴 | §5.22 | `verificar_expediente` insertaba en `auditoria_log.resultado` (enum) un `case` que devuelve `text`. La función **fallaba en el primer llamado**, exactamente igual que habría fallado siendo STABLE (INC-01) | Cast explícito a `public.resultado_auditoria` |
| **INC-58** | 🔴 | §11.8 | En el CHECK de `vlm_salida.v1` el patrón del código iba como `"^[A-H]\\.[0-9]{2}$"` dentro de un literal SQL. Al llegar a JSON quedaba `\.`, que en expresión regular es **«barra invertida literal seguida de cualquier carácter»**: el CHECK habría aceptado códigos inválidos en silencio | Se usa la clase de caracteres `[.]`, que no necesita escape en ningún nivel. El mismo cambio en `packages/contracts/schemas/vlm_salida.v1.json` |
| **INC-59** | 🟢 | §5.7 / §8.4 | Dos erratas que solo aparecen al ejecutar: el `revoke` de `crear_reporte` declaraba `text` donde el parámetro es `uuid` (la firma no existía y el archivo abortaba), y el `parametros` del motor de reglas tenía un **salto de línea literal dentro de una cadena JSON**, que es JSON inválido | Firma corregida; el JSON en una sola línea |

**Qué enseña esta lista.** Nueve de las diez son errores que **ninguna lectura del documento habría encontrado**: dependen de reglas del motor (volatilidad en columnas generadas, momento de resolución de referencias según el lenguaje de la función, precedencia entre `revoke` en bloque y `grant` previos, tipado estricto de los enums). El coste de haberlas encontrado antes del primer `db reset` es exactamente el de haber ejecutado el SQL: **la validación no es una fase posterior a escribir la migración, es parte de escribirla.**

**Estado de verificación de la v3**: las 22 migraciones se aplican en orden sin errores, son idempotentes en tres pasadas, `seed.sql` corre y es idempotente, y las pruebas funcionales de ingesta, cadena, RLS, vetos y retención pasan — todo sobre un arnés de PostgreSQL 17 con stubs de las extensiones de Supabase. **Falta la pasada real sobre el stack de Supabase** (`supabase db reset` + `supabase test db`): el alcance exacto de lo verificado y lo pendiente está en `docs/INSTALACION-MODELO-DATOS.md` §6.

---

### 15.15 Ampliación v3c — plagio, procedencia del dato y confianza (adoptado de PixelGuard)

**Origen**: el cotejo del modelo contra los campos que el sistema de detección (módulo PixelGuard, CA-001) declaró usar. El detector aporta la inferencia y este modelo la persistencia; la interfaz entre ambos está en `docs/arquitectura/contrato-motor-antifraude.md`.

De las seis tablas de PixelGuard **no se adopta ninguna** —colisionan por nombre con `configuraciones` y `evidencias`, y con formas incompatibles—, pero sí **tres ideas** que esta v3 no tenía. Van en dos migraciones aditivas que **no tocan ninguna de las 22 anteriores**.

#### 15.15.1 `scores.probabilidad_plagio` — «ya se usó» no es «es falsa»

| campo | tipo | nulo / default | restricción | descripción | justificación |
|---|---|---|---|---|---|
| `probabilidad_plagio` | numeric(5,4) | null | CHECK `between 0 and 1` · trigger `scores_plagio_coherente` | Probabilidad de que la evidencia sea un **reenvío** de una ya reportada: `(100 − min(puntaje de la familia duplicado)) / 100`. Null cuando esa familia no se evaluó. | MUST (L15, L22). **Reciclar no es falsificar.** Un ciudadano que reenvía su propia foto de hace dos meses no está manipulando evidencia, y la consecuencia administrativa es distinta. Fundirlo en el `score` compuesto obliga al validador a deducir cuál de las dos cosas se le imputa, que es exactamente lo que el debido proceso no admite. |

El trigger **no acepta el valor a ciegas**: lo recomputa desde `senales_antifraude` de la misma corrida y aborta si no cuadra, si falta habiendo señales de `duplicado`, o si sobra no habiéndolas. Es el mismo patrón que `scores_coherente()` aplica a la banda y a los vetos: **el motor puede equivocarse, la base no le deja registrarlo.**

#### 15.15.2 `origen_dato` — el único distinguidor entre una corrida real y una simulada

Enum nuevo `origen_dato` (`real`, `simulado`) y una columna en `analisis` y otra en `contexto_reporte`.

| decisión | valor | por qué |
|---|---|---|
| Default | **`simulado`**, no `real` | Olvidar declararlo solo puede dejar **fuera** de las métricas una corrida real; nunca meter **dentro** una simulada. El error por omisión sub-reporta, que es la única dirección de fallo aceptable en un número que se entrega como resultado del reto |
| Dos columnas y no una | `analisis` y `contexto_reporte` por separado | Una corrida puede ser real y traer el clima de un mock. Son dos hechos distintos, y PixelGuard ya los separaba así (`evaluaciones.origen_dato` / `coherencias.origen_dato`) |
| Consecuencia | `v_metricas_fraude` y `v_latencias_etapas` **filtran a `real`** | Si no filtraran, la marca no serviría de nada. Durante el desarrollo esas vistas saldrán **vacías**, y eso es la respuesta correcta: todavía no hay ninguna corrida real que medir |
| Acompañante obligatorio | vista **`v_cobertura_metricas`** | Sin ella, una vista de métricas vacía es ambigua: ¿no hay datos, o los hay y están todos simulados? Devuelve `corridas_totales`, `corridas_reales`, `corridas_simuladas`, `pct_real` y `contextos_simulados` |

> **Por qué importa tanto.** Open-Meteo, Overpass y Nominatim van a estar mockeados durante semanas del piloto. Sin esta marca, un informe de métricas puede mezclar corridas simuladas con reales **y nadie lo notaría**. Es el mismo problema que `v_calibracion_vigente.sin_calibrar` resuelve para los umbrales: la deuda tiene que ser visible, no deducible.

#### 15.15.3 `confianza` en `senal_detalle.v1`

Cuatro claves nuevas en el esquema del detalle de la señal:

| clave | qué añade |
|---|---|
| `confianza` (0-1) | **Cuánto vale la medición** que produjo la señal. Es un eje independiente del `puntaje`: uno dice cuánto sospecha la señal, el otro cuánto se puede uno fiar del dato con el que sospecha. Open-Meteo consultado a 40 km de la estación más cercana no vale lo mismo que a 2 km |
| `origen_dato` | Procedencia del valor concreto, cuando difiere de la de la corrida |
| `distancia_estacion_km` | Lo que justifica la confianza de `clima_coherente` |
| `no_evaluable` | La señal **se intentó y no se pudo determinar**. Distinto de no haberla intentado, que se registra en `scores.senales_omitidas` |

#### 15.15.4 Lo que se decidió NO adoptar, y por qué

| de PixelGuard | veredicto |
|---|---|
| `hash_sha256 CHAR(64) UNIQUE` en la evidencia | ❌ **Rompe el caso de uso.** El reenvío exacto —el fraude más simple— produciría una violación de restricción en la ingesta en vez de un score de plagio, sin dejar expediente ni evento de custodia. Se mantiene el **índice** `evidencias_sha_idx` |
| `custodia_log` con hash por concatenación calculado en la app | ❌ **Colisión demostrada**: sin delimitadores y con dos campos nullable, un evento de evidencia y uno de evaluación con el mismo uuid dan el mismo hash. Y sin `secuencia`, borrar el último eslabón deja la cadena verificando. Se mantiene §5.A |
| `TipoSenal` como enum de 6 valores | ❌ Añadir una señal exigiría migración, y colapsa TruFor y CAT-Net en una sola. Se mantiene `senales_catalogo` |
| Índice IVFFlat `lists=100` | ❌ IVFFlat **entrena centroides sobre los datos existentes**; en una tabla que arranca vacía el recall se desploma, y `lists=100` asume ~100 000 filas frente a las decenas del piloto. Se mantiene **HNSW**, que no tiene fase de entrenamiento |
| `consentimiento_aviso_version` | ❌ Documenta **que** hubo consentimiento, no **a qué**. Se mantiene `aviso_legal_id` + `consentimiento_hash` validado contra el `sha256` generado del texto |
| Ausencia de RLS | ❌ En Supabase son tablas expuestas por PostgREST. Se mantiene deny-by-default en las 32 tablas |

#### 15.15.5 Migraciones y recuento actualizado

| archivo | lote | contenido |
|---|---|---|
| `20260904000760_antifraude_plagio_origen.sql` | **04c** | Enum `origen_dato`; `analisis.origen_dato`; `contexto_reporte.origen_dato`; `scores.probabilidad_plagio` + su trigger; ampliación de `senal_detalle.v1` |
| `20260904000960_metricas_origen_dato.sql` | **05b** | Redefinición de `v_metricas_fraude` y `v_latencias_etapas` filtrando a `real`; vista nueva `v_cobertura_metricas` |

> **INC-60** (detectado al ejecutar): las vistas no podían ir en el lote 04c porque dependen de `dataset_muestras`, que nace en el lote 05. Es el mismo patrón de INC-50: **el orden de los archivos no se deduce del lote lógico, se deduce de las dependencias reales**, y solo ejecutarlo lo revela.

| elemento | v3 | v3c |
|---|---|---|
| Tablas | 32 | **32** (ninguna nueva) |
| Vistas | 9 | **10** (`v_cobertura_metricas`) |
| Tipos enum | 24 | **25** (`origen_dato`) |
| Columnas nuevas | — | **+3** |
| Triggers | +5 | **+6** (`scores_plagio_coherente`) |
| Migraciones | 22 | **24** |

---

### 15.16 Ampliación v3d — las entradas de la ingesta que el detector necesita leer

**Origen**: la auditoría campo por campo de los 58 campos que el sistema de detección declaró usar, contra este modelo. De esos 58 campos que el sistema de detección declara usar, **47 ya tenían sitio, 6 se modelan distinto a propósito, 1 no se persiste deliberadamente y 4 faltaban**. Esta sección cierra esos cuatro.

#### 15.16.1 El hueco que importaba

La v3 declaraba en `senales_catalogo` la señal **`captura_en_vivo`** —familia `captura`, peso 0,05, escalón de tres estados, con su plantilla de explicación— y **ninguna columna del modelo guardaba el dato del que se deriva**. El worker tenía que evaluarla y no tenía de dónde leerla.

Es un fallo de un tipo concreto y vale la pena nombrarlo: **una señal puede estar completa en el catálogo, con peso, umbral y veto, y aun así no ser computable**, porque el catálogo describe *cómo se evalúa* y no *de dónde sale el insumo*. La auditoría campo por campo es lo que lo destapó; ninguna revisión del catálogo por sí sola lo habría hecho.

#### 15.16.2 Los cuatro campos

| campo | tabla | tipo | nulo / default | descripción | justificación |
|---|---|---|---|---|---|
| `origen_captura` | `reportes` | `origen_captura` (`live`, `galeria`, `desconocido`) | not null · `'desconocido'` | Procedencia **declarada** de la imagen. Es una etiqueta del cliente, no una prueba criptográfica. Entra al payload del evento `reporte_creado`. | MUST (L11, frente 7). Es la **entrada** de la señal `captura_en_vivo`, que sin ella no era computable. Default `desconocido` y no `live`: quien no declara no obtiene el beneficio de la duda. |
| `fingerprint_dispositivo` | `reportes` | text | null | Huella no identificativa del dispositivo (hex 16-64), calculada en el cliente. Agrupa envíos del mismo aparato; **no identifica a la persona**. | SHOULD. Entrada de una señal futura de ráfaga por dispositivo. El índice `(fingerprint, recibido_en desc)` ya tiene la forma que esa consulta necesitará. Ninguna señal la consume todavía, y eso se declara en vez de insinuar que sí. |
| `reporte_externo_id` | `reportes` | text | null · CHECK 1-80 | Identificador del reporte en el sistema que lo originó (SSDD, Dei, Innti). | SHOULD (C15, 30 % de integración). **No es UNIQUE**: dos sistemas distintos pueden usar el mismo identificador y desde aquí no hay forma de saberlo; un UNIQUE convertiría esa coincidencia legítima en un fallo de ingesta. |
| `probabilidad_fraude` | `scores` | numeric(5,4) | generated stored | `round((100 − score)/100, 4)`. | MUST (contrato de salida). El detector devuelve el par (`probabilidad_plagio`, `probabilidad_fraude`) + banda; `score` ya era esa información en escala inversa, y exponerla también como probabilidad evita que la API haga la aritmética. **Generada**: no puede divergir. |

#### 15.16.3 `crear_reporte` pasa a 14 parámetros

Los tres campos de ingesta son parámetros nuevos, **con default**, al final de la firma:

```
crear_reporte(…, p_evidencias, p_origen_captura, p_fingerprint_dispositivo, p_reporte_externo_id)
```

> **INC-62** (detectado al ejecutar): la función se define **una sola vez**, con su firma final, en `20260904001500_funciones_publicas.sql`. El primer intento la partió en dos migraciones —la de 11 parámetros en el lote 09 y una redefinición de 14 en un lote posterior— y eso **rompía la idempotencia**: reaplicar el lote 09 resucitaba la firma de 11, quedaban dos sobrecargas conviviendo y cualquier llamada con 11 argumentos se volvía ambigua. Por el mismo motivo el enum `origen_captura` y sus columnas van en el lote **03b** (`20260904000650`), antes de todo lo que los usa.
>
> La disciplina aditiva existe para no editar una migración **ya aplicada**. Cuando ninguna lo está y la partición produce un estado roto, la partición es el error.

#### 15.16.4 Recuento actualizado

| elemento | v3c | v3d |
|---|---|---|
| Tablas | 32 | **32** |
| Vistas | 10 | **10** |
| Tipos enum | 25 | **26** (`origen_captura`) |
| Columnas nuevas | +3 | **+7** |
| Migraciones | 24 | **25** |
| Parámetros de `crear_reporte` | 11 | **14** |
