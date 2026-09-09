-- =============================================================================
-- QTPillo · lote 19 · datos: parámetros salariales, aviso legal y retención
-- Fuente: docs/arquitectura/modelo-datos.md (catálogos normativos)
-- Depende de: 20260908000400_04_catalogos.sql
-- Idempotente: sí (on conflict do update)
-- =============================================================================
-- Regla de los seeds normativos: toda fila lleva fuente y estado de verificación.
-- verificado = true SOLO tras cotejar el texto OFICIAL (no prensa, no roadmap).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- parametros_anuales — 2026
-- -----------------------------------------------------------------------------
insert into public.parametros_anuales (anio, smmlv, decreto, fuente_url, vigente_desde)
values (2026, 1750905.00,
        'Decreto 1469 de 2025; Decreto 0159 del 19-feb-2026 (ratificación transitoria)',
        null, date '2026-01-01')
on conflict (anio) do update
  set smmlv         = excluded.smmlv,
      decreto       = excluded.decreto,
      vigente_desde = excluded.vigente_desde;
-- valor_smldv es GENERADA: round(1750905/30, 2) = 58363.50, verificable aritméticamente.

-- -----------------------------------------------------------------------------
-- avisos_legales — 2026-09-v1
-- -----------------------------------------------------------------------------
insert into public.avisos_legales (version, titulo, contenido_md)
values (
  '2026-09-v1',
  'Autorización de tratamiento de datos personales — QTPillo',
$aviso$## Autorización de tratamiento de datos personales

En cumplimiento de la **Ley 1581 de 2012** y del **Decreto 1377 de 2013**, al enviar un
reporte usted autoriza de forma **previa, expresa e informada** el tratamiento de los
datos que se describen a continuación.

### Qué datos se recogen

- La o las **fotografías** que usted captura en vivo con la cámara del dispositivo.
- La **ubicación** (latitud y longitud) y la **precisión** que reporta el dispositivo.
- La **fecha y hora** de recepción, fijadas por el servidor.
- Un **identificador de su cuenta**. Si usa una sesión anónima, no se recoge ningún dato
  de identificación personal suyo.
- Un **apodo opcional**, si decide ponerlo. No se le pide su nombre.

### Para qué se usan

Únicamente para **verificar la autenticidad de la evidencia** y para que una persona
funcionaria decida si procede o no un procedimiento de tránsito. **Ninguna decisión
sancionatoria se toma de forma automática**: siempre la revisa un ser humano.

### Quién los trata y por cuánto tiempo

El responsable es el organismo de tránsito competente, con el apoyo técnico de Quipux.
Las imágenes originales se conservan **90 días** después de la decisión final y el
expediente **365 días**; después se eliminan o se anonimizan de forma automática.
Los datos de integridad (huellas criptográficas) se conservan de forma indefinida
**sin contener ningún dato personal**, para que cualquiera pueda verificar que el
expediente no fue alterado.

### Rostros y placas de terceros

Antes de que cualquier persona vea la imagen, un proceso automático **difumina rostros
y placas de terceros**. La versión difuminada es la que ve quien valida.

### Sus derechos

Puede **conocer, actualizar, rectificar y suprimir** sus datos, y **revocar** esta
autorización, escribiendo al canal de atención del organismo de tránsito. La supresión
no afecta a la validez de los procedimientos ya iniciados.

### Verificación pública

Cada expediente aprobado obtiene un número y un enlace público de verificación que
**no contiene ningún dato personal**: solo permite comprobar que la evidencia no fue
alterada.
$aviso$)
on conflict (version) do update
  set titulo       = excluded.titulo,
      contenido_md = excluded.contenido_md;

-- -----------------------------------------------------------------------------
-- politicas_retencion — 6 filas
-- -----------------------------------------------------------------------------
-- La tabla tiene UNA columna dias y UNA accion por fila, así que una regla del tipo
-- «anonimizar a los 90 días y borrar a los 365» no cabe en una sola fila: la de
-- auditoría se parte en dos para que el job de retención ejecute las dos mitades.
insert into public.politicas_retencion (clave, tipo_dato, dias, desde_evento, accion, base_legal)
values
  ('evidencia_original',
   'objeto Storage original', 90, 'decision_final', 'borrar_objeto',
   'Ley 1581/2012 art. 4 lit. g (finalidad/temporalidad) [DEFAULT: a confirmar por el equipo]'),

  ('expediente',
   'reporte + derivados + contexto + placa + motivo de la decisión', 365, 'decision_final',
   'purgar_reporte',
   'Ley 1581/2012 art. 4 lit. g + caducidad del comparendo (Ley 769/2002 art. 161) [DEFAULT]'),

  ('pii_perfil',
   'alias del perfil', 30, 'ultimo_reporte_cerrado', 'anonimizar',
   'Ley 1581/2012 [DEFAULT]'),

  ('auditoria_ip_ua_anonimizar',
   'ip / user_agent de auditoria_log', 90, 'creado', 'anonimizar',
   'Ley 1581/2012 [DEFAULT]'),

  ('auditoria_ip_ua_borrar',
   'filas de auditoria_log', 365, 'creado', 'borrar_filas',
   'Ley 1581/2012 [DEFAULT]'),

  ('reporte_descartado',
   'reportes en estado descartado', 30, 'estado_cambiado', 'purgar_reporte',
   'principio de minimización, L07 [DEFAULT]')
on conflict (clave) do update
  set tipo_dato    = excluded.tipo_dato,
      dias         = excluded.dias,
      desde_evento = excluded.desde_evento,
      accion       = excluded.accion,
      base_legal   = excluded.base_legal;
