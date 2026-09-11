# 50 — Informe de diagnostico read-only de Supabase remoto

> CA: CA-neuralmask-diagnostico-supabase · Estado: PARCIAL · Generado: 2026-09-09T22:35:14Z · Baseline: docs/arquitectura/modelo-datos.md v3d (2026-09-04, manda §15) + 25 migraciones + 16 schemas · Ambito: solo lectura.

## 1. Alcance y limites

- Inspeccion exclusivamente de lectura contra Supabase remoto, comparada con el baseline congelado en 00-baseline.json.
- Sin escritura en tablas o Storage, sin cambios de configuracion, sin aplicar ni revertir migraciones, sin reparar divergencias, sin pruebas de carga, sin extraccion de datos sensibles, sin worker.
- Escritura local unica en .temp/NeuralMask/diagnostico-supabase/ (6 artefactos). Ningun cambio en services, packages, supabase ni docs.
- Cada script de lectura previsto usaba transaccion de solo lectura y limite de 10s con 1 reintento; cada fallo emite codigo, comprobacion, objeto, timestamp, fuente y resumen, sin secretos ni contenido sensible.

## 2. Acceso remoto: no disponible (ruta parcial)

- SUPABASE_PROJECT_REF vacio (GAP §5.1 de INSTALACION-MODELO-DATOS.md). Sin URL de solo lectura ni enlace de proyecto.
- Intento de lectura: migration list con limite de 10s — no ejecutable (CLI no disponible en el entorno). Sin reintentos infinitos ni escalado de privilegios.
- Asesores de seguridad y rendimiento no consultables sin proyecto enlazado.
- Consecuencia normativa del CA: informe parcial obligatorio; todo lo dependiente del remoto queda no verificable. La documentacion local, las migraciones y el arnes son expectativa, no prueba de paridad remota.

## 3. Baseline congelado

- Modelo v3d, 25 migraciones con hash SHA-256, 16 schemas JSON (pesos_senales.v2, score_card.v2 y 14 v1).
- Expectativas: 32 tablas, 10 vistas, 26 enums, ~40 funciones/triggers, ~90 politicas RLS (85 observadas en migracion local), 3 buckets, 3 colas, 4 jobs, seeds lotes 10-13 en 5 migraciones de datos + seed.sql demo.
- Detalle: 00-baseline.json (unica fuente de comparacion).

## 4. Conteos por estado (remoto)

- presente: 0 — sin acceso no se afirma presencia remota.
- ausente: 0 — sin acceso no se afirma ausencia remota.
- divergente: 0 — sin acceso no se afirma divergencia remota.
- no verificable: 25 comprobaciones (9 esquema + 6 seguridad-storage + 7 operativa-seeds + 3 transversales de matriz) — todas con timestamp y fuente.
- Verificacion: los tres inventarios usan solo la taxonomia cerrada; cada linea lleva timestamp UTC y fuente.

## 5. Hallazgos por dominio

- Esquema y migraciones (10-esquema.jsonl): tablas, columnas criticas v3d, tipos especiales, restricciones, enums, vistas, rutinas, historial de 25 migraciones y 8 extensiones — todo no verificable por REMOTE_UNAVAILABLE.
- RLS y Storage (20-seguridad-storage.jsonl): matriz deny-by-default, asesor de seguridad, grants y bypassrls, 3 buckets (originales WORM por ausencia de politicas, derivadas autor+validador, dataset sin politicas), conteos agregados por bucket — todo no verificable, sin contenido descargado ni enlaces emitidos.
- Operativa y seeds (30-operativa-seeds.jsonl): 3 colas (analisis, sellos, retencion), 4 jobs (retencion_diaria, retencion_reconciliar, sellos_pendientes, ping_actividad), asesor de rendimiento, catalogos normativos por conteo agregado, seed demo y 3 claves de configuracion por presencia — todo no verificable, con observado_count numerico y sin valores sensibles.
- Matriz (40-matriz-brechas.md+json): 5 Bloqueante + 3 Alta + 1 Media + 1 Informativa, todas no verificables, sin inferir causas.

## 6. Fallos seguros

- REMOTE_UNAVAILABLE en cada comprobacion remota: objeto, timestamp 2026-09-09T22:35:14Z, fuente de intento y resumen redactado.
- Cero secretos, cero PII, cero binarios, cero payloads completos en los 6 artefactos.
- Cero escrituras en Supabase; cero DDL/DML; cero cambios de configuracion.

## 7. Recomendacion del siguiente CA

El siguiente CA debe confirmar el acceso de lectura al proyecto remoto y reejecutar este mismo diagnostico con evidencia remota antes de planificar persistencia de NeuralMask.

- Enlazar el proyecto remoto correcto y habilitar lectura con limite corto para repetir los 3 barridos.
- Priorizar historial de migraciones, esquema v3d, RLS, buckets y colas+jobs como criterios de confirmacion.
- Solo con paridad remota verificada, definir el CA de contrato de persistencia de la evidencia redactada.

## 8. Anexos

- 00-baseline.json — baseline congelado (v3d, 25 hashes, 16 schemas).
- 10-esquema.jsonl — inventario estructural read-only.
- 20-seguridad-storage.jsonl — inventario RLS, grants, buckets y politicas.
- 30-operativa-seeds.jsonl — inventario colas, jobs, extensiones y conteos seguros.
- 40-matriz-brechas.md + 40-matriz-brechas.json — matriz factual con severidad e impacto.
