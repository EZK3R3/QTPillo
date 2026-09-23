-- =============================================================================
-- QTPillo · lote 86 · retiro del candidato DeepSeek de IA generada
-- Fuente: hotfix/HF-retirar-deepseek-ia-generada/artifact/investigacion ·
--         docs/arquitectura/sistema-antifraude.md §17 (productor remoto de IA generada)
-- Depende de: 04 (modelos_ia), 25 (modelo_publicado_inmutable), 33/66 (dataset_proveedores_remotos)
-- Forward-only: no toca los snapshots 09/26/62–78.
-- Idempotente: sí (update acotado por clave/nombre).
-- =============================================================================
-- Qué garantiza:
--   1. `deepseek-v4-flash-vision-exp` queda RETIRADO por el mecanismo normativo:
--      `modelos_ia.activo=false` (migración 04: "un modelo retirado se marca
--      activo=false, JAMÁS se borra"). `modelo_publicado_inmutable` EXCLUYE
--      `activo` de su comparación, así que el retiro no exige escape hatch.
--   2. La autorización del proveedor remoto se revoca con `autorizado=false`
--      (migración 33: la revocación NO borra la fila; preserva la cadena de
--      custodia). `consultar_autorizacion_proveedor_ia_generada` solo devuelve
--      filas con `autorizado=true`, de modo que el candidato queda fuera por
--      ESTADO, no por hardcode.
--   3. NO se toca `CANDIDATOS_AUTORIZADOS` ni el validador SQL: los payloads
--      históricos con ambos candidatos siguen validando y no hay reanálisis.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Retiro del modelo (no se borra: señales, corridas y perfiles lo referencian)
-- -----------------------------------------------------------------------------
update public.modelos_ia
   set activo = false
 where clave = 'deepseek-v4-flash-vision-exp';

-- -----------------------------------------------------------------------------
-- 2. Revocación de la autorización del proveedor remoto (cadena de custodia intacta)
-- -----------------------------------------------------------------------------
update public.dataset_proveedores_remotos
   set autorizado = false
 where nombre = 'deepseek-v4-flash-vision-exp';

commit;
