-- =============================================================================
-- QTPillo · lote 21 · datos: ciudades, pico y placa y días no hábiles 2026
-- Fuente: docs/arquitectura/modelo-datos.md (catálogos normativos)
-- Depende de: 20260908000400_04_catalogos.sql + postgis (lote 01)
-- Idempotente: sí
-- =============================================================================

-- -----------------------------------------------------------------------------
-- ciudades — 3 filas; solo Medellín activa y con polígono
-- -----------------------------------------------------------------------------
insert into public.ciudades
  (codigo_dane, nombre, departamento, timezone, centro, limite, limite_aproximado, activa)
values
  ('05001', 'Medellín', 'Antioquia', 'America/Bogota',
   extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326)::extensions.geography,
   -- Caja envolvente aproximada del Valle de Aburrá. limite_aproximado = true documenta
   -- que NO es la frontera catastral: es lo que hace honesto el geofence.
   extensions.st_multi(extensions.st_setsrid(
     extensions.st_makeenvelope(-75.70, 6.13, -75.47, 6.38, 4326), 4326))::extensions.geometry(MultiPolygon, 4326),
   true, true),

  ('11001', 'Bogotá D.C.', 'Bogotá D.C.', 'America/Bogota',
   extensions.st_setsrid(extensions.st_makepoint(-74.0721, 4.7110), 4326)::extensions.geography,
   null, true, false),

  ('76001', 'Cali', 'Valle del Cauca', 'America/Bogota',
   extensions.st_setsrid(extensions.st_makepoint(-76.5320, 3.4516), 4326)::extensions.geography,
   null, true, false)
on conflict (codigo_dane) do update
  set nombre            = excluded.nombre,
      departamento      = excluded.departamento,
      timezone          = excluded.timezone,
      centro            = excluded.centro,
      limite            = excluded.limite,
      limite_aproximado = excluded.limite_aproximado,
      activa            = excluded.activa;

-- -----------------------------------------------------------------------------
-- reglas_pico_placa — Medellín 2026-II, 10 filas, TODAS sin verificar
-- -----------------------------------------------------------------------------
-- La rotación sembrada es la publicada para 2026-I, usada como MARCADOR: usar prensa
-- está expresamente prohibido. Con verificado = false el motor escribe
-- detalle.regla_verificada = false, el backoffice muestra la advertencia y el validador
-- decide: NUNCA se sanciona automáticamente con una regla sin cotejar (L03, L22).
insert into public.reglas_pico_placa
  (ciudad_id, tipo_vehiculo, vigente_desde, vigente_hasta, dia_semana, posicion_digito,
   digitos, hora_inicio, hora_fin, aplica_dias_no_habiles, exenciones,
   fuente_normativa, verificado)
select '05001', v.tipo::public.tipo_vehiculo, date '2026-08-03', date '2026-12-31',
       v.dia, v.pos::public.posicion_digito, v.digitos, time '05:00', time '20:00',
       false, array['electrico','hibrido'],
       'PENDIENTE: decreto AMVA/Secretaría de Movilidad de Medellín 2026-II (no usar prensa)',
       false
  from (values
    -- Carros: por el ÚLTIMO dígito
    ('carro','ultimo', 1, array[1,7]::smallint[]),
    ('carro','ultimo', 2, array[0,3]::smallint[]),
    ('carro','ultimo', 3, array[4,6]::smallint[]),
    ('carro','ultimo', 4, array[5,9]::smallint[]),
    ('carro','ultimo', 5, array[2,8]::smallint[]),
    -- Motos: por el PRIMER dígito. Esa diferencia de criterio es la razón de que
    -- exista la columna posicion_digito.
    ('moto','primero', 1, array[1,7]::smallint[]),
    ('moto','primero', 2, array[0,3]::smallint[]),
    ('moto','primero', 3, array[4,6]::smallint[]),
    ('moto','primero', 4, array[5,9]::smallint[]),
    ('moto','primero', 5, array[2,8]::smallint[])
  ) as v(tipo, pos, dia, digitos)
on conflict (ciudad_id, tipo_vehiculo, dia_semana, vigente_desde) do update
  set vigente_hasta          = excluded.vigente_hasta,
      posicion_digito        = excluded.posicion_digito,
      digitos                = excluded.digitos,
      hora_inicio            = excluded.hora_inicio,
      hora_fin               = excluded.hora_fin,
      aplica_dias_no_habiles = excluded.aplica_dias_no_habiles,
      exenciones             = excluded.exenciones,
      fuente_normativa       = excluded.fuente_normativa,
      verificado             = excluded.verificado;

-- -----------------------------------------------------------------------------
-- dias_no_habiles — 18 festivos nacionales de 2026 (ciudad_id null)
-- -----------------------------------------------------------------------------
-- Los 5 de cálculo litúrgico van con marcador PENDIENTE y verificado = false: ninguna
-- norma fija su fecha exacta para un año dado (se derivan de la Pascua), así que la
-- cita «Ley 51/1983» solo respalda el traslado a lunes, no la fecha.
insert into public.dias_no_habiles (fecha, ciudad_id, descripcion, fuente_normativa, verificado)
values
  (date '2026-01-01', null, 'Año Nuevo',                    'Ley 51/1983', true),
  (date '2026-01-12', null, 'Reyes Magos (trasladado)',     'Ley 51/1983', true),
  (date '2026-03-23', null, 'San José (trasladado)',        'Ley 51/1983', true),
  (date '2026-04-02', null, 'Jueves Santo',
   'PENDIENTE: fecha por cálculo litúrgico, sin norma que la fije (verificar contra calendario oficial)', false),
  (date '2026-04-03', null, 'Viernes Santo',
   'PENDIENTE: fecha por cálculo litúrgico, sin norma que la fije (verificar contra calendario oficial)', false),
  (date '2026-05-01', null, 'Día del Trabajo',              'Ley 51/1983', true),
  (date '2026-05-18', null, 'Ascensión del Señor (trasladado)',
   'PENDIENTE: fecha por cálculo litúrgico, sin norma que la fije (verificar contra calendario oficial)', false),
  (date '2026-06-08', null, 'Corpus Christi (trasladado)',
   'PENDIENTE: fecha por cálculo litúrgico, sin norma que la fije (verificar contra calendario oficial)', false),
  (date '2026-06-15', null, 'Sagrado Corazón (trasladado)',
   'PENDIENTE: fecha por cálculo litúrgico, sin norma que la fije (verificar contra calendario oficial)', false),
  (date '2026-06-29', null, 'San Pedro y San Pablo (trasladado)', 'Ley 51/1983', true),
  (date '2026-07-20', null, 'Independencia',                'Ley 51/1983', true),
  (date '2026-08-07', null, 'Batalla de Boyacá',            'Ley 51/1983', true),
  (date '2026-08-17', null, 'Asunción de la Virgen (trasladado)', 'Ley 51/1983', true),
  (date '2026-10-12', null, 'Día de la Raza (trasladado)',  'Ley 51/1983', true),
  (date '2026-11-02', null, 'Todos los Santos (trasladado)','Ley 51/1983', true),
  (date '2026-11-16', null, 'Independencia de Cartagena (trasladado)', 'Ley 51/1983', true),
  (date '2026-12-08', null, 'Inmaculada Concepción',        'Ley 51/1983', true),
  (date '2026-12-25', null, 'Navidad',                      'Ley 51/1983', true)
on conflict (fecha, ciudad_id) do update
  set descripcion      = excluded.descripcion,
      fuente_normativa = excluded.fuente_normativa,
      verificado       = excluded.verificado;
