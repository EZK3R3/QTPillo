# Acta de firma humana — catálogo de infracciones de video

> **Estado: PENDIENTE DE FIRMA.** El agente **no** firmó, no habilitó `aplica` y no simuló
> una firma humana. Los 10 ítems quedaron **cargados como pendientes** (`vigente = true`,
> `verificado = false`, `aplica = false`). Este documento se completa cuando una **persona
> con autoridad sobre el catálogo** revisa la evidencia y ejecuta el lote de firma.

- **CA:** `CA-catalogo-infracciones-video`
- **Proyecto remoto:** `qtpillo-development` (ref `tbfavkyhghnxzjtbtedt`)
- **Publicación de la carga técnica (corpus):** `f939d14c-b162-4076-b007-0413b4bb1a27`
- **Carga técnica de fuente (allowlist):** Res. 3027 `c182b122-8eb4-48ad-8774-09620f840f00`;
  Ley 769 `6fda9d9c-b386-4986-9ddc-489a9c487910`; Compilatoria 2022
  `6eba882c-6d4b-48ea-80da-40b9621309d8` (altas y activaciones separadas, auditadas).

## 1. Qué se firma (y qué no)

La firma habilita la dimensión operativa `aplica` de cada ítem. **No** modifica el texto
legal (ya cotejado verbatim contra la fuente) ni la vigencia (`vigente` ya resuelta en el
cotejo). La firma es el único camino por el que `verificado` pasa a `true` y `aplica` a
`true`; una carga automatizada no puede hacerlo.

- Ejecuta: `psql -v admin_uuid=<uuid-de-perfil-administrador> -f docs/cotejo-cnt-video/lote-firma-video.sql`
- Efecto: `verificado = true` con procedencia (`verificado_por`, `verificado_en`,
  `verificacion_huella` = `corpus_cnt_huella(descripcion, fuente_normativa)`) y las 10
  auditorías con un único `publicacion_id`.
- Si la persona decide **no** habilitar un ítem pese a estar vigente, edita su
  `nuevo.aplica` a `false` en `lote-firma-video.json`/`.sql` antes de ejecutar. Se respeta.

## 2. Evidencia revisable por ítem

`version/corte` común: Res. 3027/2010, D.O. 47784 del 28-jul-2010; consulta 2026-10-01.

| # | ítem | extracto | vigencia | decisión humana (`aplica`) |
|---|---|---|---|---|
| 1 | `C.24/k` | `extractos/C24k.md` | vigente | ☐ habilitar · ☐ dejar pendiente |
| 2 | `D.03` | `extractos/D03.md` | vigente | ☐ habilitar · ☐ dejar pendiente |
| 3 | `C.19` | `extractos/C19.md` | vigente | ☐ habilitar · ☐ dejar pendiente |
| 4 | `C.32` | `extractos/C32.md` | vigente | ☐ habilitar · ☐ dejar pendiente |
| 5 | `D.04` | `extractos/D04.md` | vigente | ☐ habilitar · ☐ dejar pendiente |
| 6 | `C.30` | `extractos/C30.md` | vigente | ☐ habilitar · ☐ dejar pendiente |
| 7 | `D.05` | `extractos/D05.md` | vigente | ☐ habilitar · ☐ dejar pendiente |
| 8 | `D.06` | `extractos/D06.md` | vigente | ☐ habilitar · ☐ dejar pendiente |
| 9 | `C.31` | `extractos/C31.md` | vigente | ☐ habilitar · ☐ dejar pendiente |
| 10 | `D.09` | `extractos/D09.md` | vigente | ☐ habilitar · ☐ dejar pendiente |

## 3. Advertencias obligatorias antes de firmar

- **D.04** es «no detenerse ante luz roja o amarilla, señal de PARE o rojo intermitente».
  **No** es `C.03` (bloqueo) ni `C.31` (señales/agentes). Verificar la identidad antes de
  habilitar.
- **D.09** tiene **limitación probatoria**: un video **sin audio no acredita por sí solo**
  sus elementos (la conducta exige percibir luces/sirenas/campanas/señales). Habilitarlo
  **no** afirma que el video baste; el catálogo conserva esa limitación visible.
- **Compuerta separada:** la fuente normativa ya fue dada de alta y activada por una vía
  distinta (`publicar_fuente_normativa`); eso **no** firma el corpus. El corpus se firma
  solo por `publicar_corpus_cnt`.

## 4. Constancia de la firma (a completar por la persona)

- **Firmante (nombre y rol):** ______________________________
- **Perfil administrador (UUID):** ______________________________
- **Fecha y hora (America/Bogota):** ______________________________
- **Ítems habilitados (`aplica = true`):** ______________________________
- **Ítems dejados pendientes y motivo:** ______________________________
- **`publicacion_id` devuelto por la RPC:** ______________________________
- **Huellas revisadas (`shasum -a 256 docs/cotejo-cnt-video/extractos/*.md`):** ☐ coinciden
  con la tabla del `README.md` §5

## 5. Trazabilidad

- Paquete de cotejo y lotes: `docs/cotejo-cnt-video/README.md`.
- Carga técnica auditada: `public.auditoria_log`, `publicacion_id = f939d14c-b162-4076-b007-0413b4bb1a27`.
- Heurística aplicada: toda corrección urgente trae prueba de costura productiva (validación
  en arnés con migraciones al día **y** ejecución remota auditada, no solo unit).
