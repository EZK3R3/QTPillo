-- =============================================================================
-- QTPillo · lote 20 · datos: infracciones, literales y valores de comparendo 2026
-- Fuente: docs/arquitectura/modelo-datos.md (catálogos normativos)
-- Depende de: 20260908000400_04_catalogos.sql + lote 19 (valores_comparendo calcula
--             con el SMLDV de 2026)
-- Idempotente: sí
-- =============================================================================
-- Ninguna fila normativa lleva fuente_normativa NULL: la deuda de cotejo se siembra con
-- el marcador 'PENDIENTE: …', que es consultable
-- (where fuente_normativa like 'PENDIENTE:%') y verificable por test.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- infracciones — 5 filas
-- -----------------------------------------------------------------------------
insert into public.infracciones
  (codigo, descripcion, categoria, cuantia_smldv, articulo_cnt, inmoviliza,
   fuente_normativa, verificado)
values
  ('C.02', 'Estacionar un vehículo en sitios prohibidos', 'C', 15.00,
   'Ley 769/2002 art. 131 lit. C.2; art. 76', false,
   'Res. 3027/2010 Min. Transporte (alcaldiabogota.gov.co Norma i=40067; SUIN 30038669)', false),

  ('C.03', 'Bloquear una calzada o intersección con un vehículo, salvo accidente', 'C', 15.00,
   'Ley 769/2002 art. 131 lit. C.3', false,
   'Res. 3027/2010 Min. Transporte (alcaldiabogota.gov.co Norma i=40067; SUIN 30038669)', false),

  ('C.14', 'Transitar por sitios restringidos o en horas prohibidas por la autoridad competente', 'C', 15.00,
   'Ley 769/2002 art. 131 lit. C.14; art. 119 (facultad de restricción)', true,
   'Res. 3027/2010 Min. Transporte (alcaldiabogota.gov.co Norma i=40067; SUIN 30038669)', false),

  ('C.24', 'Conducir motocicleta sin observar las normas de los arts. 94 y 96', 'C', 15.00,
   'Ley 769/2002 art. 131 lit. C.24; art. 94', true,
   'Res. 3027/2010 Min. Transporte (alcaldiabogota.gov.co Norma i=40067; SUIN 30038669)', false),

  ('B.03', 'Transitar sin placas, o con placas ilegibles o adulteradas', 'B', 8.00,
   'Ley 769/2002 art. 131 lit. B.3; art. 45', true,
   'Res. 3027/2010 Min. Transporte (alcaldiabogota.gov.co Norma i=40067; SUIN 30038669)', false)
on conflict (codigo) do update
  set descripcion      = excluded.descripcion,
      categoria        = excluded.categoria,
      cuantia_smldv    = excluded.cuantia_smldv,
      articulo_cnt     = excluded.articulo_cnt,
      inmoviliza       = excluded.inmoviliza,
      fuente_normativa = excluded.fuente_normativa,
      verificado       = excluded.verificado;

-- -----------------------------------------------------------------------------
-- infraccion_literales — 13 de C.02 + 5 de C.14 + 1 de C.24
-- -----------------------------------------------------------------------------
insert into public.infraccion_literales
  (codigo_infraccion, literal, descripcion, fuente_normativa, verificado)
values
  ('C.02','a','Sobre andenes, zonas verdes o espacio público destinado a peatones',
        'PENDIENTE: art. 76 CNT, literal por cotejar (no usar prensa)', false),
  ('C.02','b','En vías arterias, autopistas, zonas de seguridad o dentro de un cruce',
        'PENDIENTE: art. 76 CNT, literal por cotejar (no usar prensa)', false),
  ('C.02','c','En vías principales o colectoras con prohibición señalizada',
        'PENDIENTE: art. 76 CNT, literal por cotejar (no usar prensa)', false),
  ('C.02','d','En puentes, viaductos, túneles, pasos bajos, estructuras elevadas o sus accesos',
        'PENDIENTE: art. 76 CNT, literal por cotejar (no usar prensa)', false),
  ('C.02','e','En zonas de estacionamiento o parada de otro tipo de vehículos, o reservadas para personas con discapacidad',
        'PENDIENTE: art. 76 CNT, literal por cotejar (no usar prensa)', false),
  ('C.02','f','En carriles de transporte masivo sin autorización',
        'PENDIENTE: art. 76 CNT, literal por cotejar (no usar prensa)', false),
  ('C.02','g','En ciclorrutas o carriles destinados a bicicletas',
        'PENDIENTE: art. 76 CNT, literal por cotejar (no usar prensa)', false),
  ('C.02','h','[texto por transcribir del art. 76 CNT]',
        'PENDIENTE: art. 76 CNT, literal por cotejar (no usar prensa)', false),
  ('C.02','i','[texto por transcribir del art. 76 CNT]',
        'PENDIENTE: art. 76 CNT, literal por cotejar (no usar prensa)', false),
  ('C.02','j','[texto por transcribir del art. 76 CNT]',
        'PENDIENTE: art. 76 CNT, literal por cotejar (no usar prensa)', false),
  ('C.02','k','[texto por transcribir del art. 76 CNT]',
        'PENDIENTE: art. 76 CNT, literal por cotejar (no usar prensa)', false),
  ('C.02','l','[texto por transcribir del art. 76 CNT]',
        'PENDIENTE: art. 76 CNT, literal por cotejar (no usar prensa)', false),
  ('C.02','m','[texto por transcribir del art. 76 CNT]',
        'PENDIENTE: art. 76 CNT, literal por cotejar (no usar prensa)', false),

  ('C.14','a','[texto por transcribir de la Res. 3027 / art. 131 lit. C.14]',
        'PENDIENTE: art. 131 lit. C.14 / Res. 3027, literal por cotejar (no usar prensa)', false),
  ('C.14','b','[texto por transcribir de la Res. 3027 / art. 131 lit. C.14]',
        'PENDIENTE: art. 131 lit. C.14 / Res. 3027, literal por cotejar (no usar prensa)', false),
  ('C.14','c','[texto por transcribir de la Res. 3027 / art. 131 lit. C.14]',
        'PENDIENTE: art. 131 lit. C.14 / Res. 3027, literal por cotejar (no usar prensa)', false),
  ('C.14','d','[texto por transcribir de la Res. 3027 / art. 131 lit. C.14]',
        'PENDIENTE: art. 131 lit. C.14 / Res. 3027, literal por cotejar (no usar prensa)', false),
  ('C.14','e','[texto por transcribir de la Res. 3027 / art. 131 lit. C.14]',
        'PENDIENTE: art. 131 lit. C.14 / Res. 3027, literal por cotejar (no usar prensa)', false),

  -- ÚNICA fila de literal transcrita verbatim y confirmada.
  ('C.24','e','Los conductores y los acompañantes cuando hubieren, deberán utilizar casco de seguridad',
        'Ley 769/2002 art. 94 (texto verbatim)', true)
on conflict (codigo_infraccion, literal) do update
  set descripcion      = excluded.descripcion,
      fuente_normativa = excluded.fuente_normativa,
      verificado       = excluded.verificado;

-- -----------------------------------------------------------------------------
-- valores_comparendo — año 2026
-- -----------------------------------------------------------------------------
-- valor_teorico se deja NULL a propósito para que lo calcule el trigger
-- valores_comparendo_teorico desde la norma (cuantia_smldv × valor_smldv), y así el
-- test compruebe que el cálculo NO está cableado a una constante.
insert into public.valores_comparendo
  (codigo_infraccion, anio, valor_teorico, valor_medios_electronicos,
   valor_descuento_50, valor_descuento_25, fuente_normativa, verificado)
values
  ('C.02', 2026, null, null, null, null,
   'cálculo aritmético: 15 SMLDV × valor_smldv 2026', true),
  ('C.03', 2026, null, null, null, null,
   'cálculo aritmético: 15 SMLDV × valor_smldv 2026', true),
  ('C.14', 2026, null, null, null, null,
   'cálculo aritmético: 15 SMLDV × valor_smldv 2026', true),
  ('C.24', 2026, null, 633200.00, 316600.00, 474900.00,
   'Resolución 3488 de 2025 (vigencia 2026)', false),
  ('B.03', 2026, null, null, null, null,
   'cálculo aritmético: 8 SMLDV × valor_smldv 2026', true)
on conflict (codigo_infraccion, anio) do update
  set valor_medios_electronicos = excluded.valor_medios_electronicos,
      valor_descuento_50        = excluded.valor_descuento_50,
      valor_descuento_25        = excluded.valor_descuento_25,
      fuente_normativa          = excluded.fuente_normativa,
      verificado                = excluded.verificado;
