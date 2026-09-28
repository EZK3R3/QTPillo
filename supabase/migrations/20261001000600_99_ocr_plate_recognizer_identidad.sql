-- =============================================================================
-- QTPillo · lote 99 · identidad del OCR de placas con Plate Recognizer Cloud
-- Fuente: CA-neuralmask-plate-recognizer-produccion · docs/arquitectura/modelo-datos.md
-- Depende de: 04 (public.modelos_ia, public.tipo_modelo), 08 (public.vehiculos_reporte,
--             vehiculos_placa_formato, vehiculos_objetivo_uq), 14 (grants del worker)
-- Idempotente: sí (insert ... on conflict do nothing + verificación de identidad)
-- =============================================================================
-- Qué garantiza:
--   1. Existe una única fila de catálogo `ocr-plate-recognizer` (tipo `ocr`,
--      versión `cloud-1`, licencia `comercial`) que la lectura de la placa
--      objetivo referencia como `modelo_ocr_id`.
--   2. Aplicarla dos veces no cambia ni duplica nada; una fila con la misma
--      clave pero identidad distinta aborta con `ocr_plate_recognizer_identidad_incompatible`.
-- Nota: la fila vigente `ocr-fast-alpr` es otro proveedor (tipo `ocr`): no se
-- reutiliza ni se renombra.
-- =============================================================================
do $$
declare
  v_parametros jsonb := '{"proposito":"lectura de la placa objetivo desde la derivada protegida","transporte":"crop_efimero","timeout_ms":10000,"confianza_min":0.80,"margen_rel":0.50,"margen_version":"v1"}'::jsonb;
begin
  insert into public.modelos_ia
    (clave, nombre, proveedor, tipo, version, prompt_version, licencia, parametros, activo)
  values
    ('ocr-plate-recognizer', 'Plate Recognizer Cloud', 'Plate Recognizer', 'ocr',
     'cloud-1', null, 'comercial', v_parametros, true)
  on conflict (clave) do nothing;

  if not exists (
    select 1
      from public.modelos_ia
     where clave = 'ocr-plate-recognizer'
       and nombre = 'Plate Recognizer Cloud'
       and proveedor = 'Plate Recognizer'
       and tipo = 'ocr'
       and version = 'cloud-1'
       and licencia = 'comercial'
       and parametros = v_parametros
       and activo = true
  ) then
    raise exception using errcode = 'P0001',
      message = 'ocr_plate_recognizer_identidad_incompatible';
  end if;
end $$;
