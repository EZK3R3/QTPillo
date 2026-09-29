-- =============================================================================
-- QTPillo · lote 110 · aviso de tratamiento de datos personales 2026-09-v3
-- Fuente: CA-relato-ciudadano-evaluador-neurocnt · docs/evaluacion/estudio-impacto-privacidad.md ·
--         decisión DA-68 (aviso versionado con huella y reconsentimiento) · Ley 1581 de 2012
--         (art. 12) y Decreto 1377 de 2013 (art. 15): contenido mínimo del aviso.
-- Depende de: 04 (avisos_legales, trg_avisos_legales_inmutable), 06 (reportes_antes_insert),
--             100 (aviso 2026-09-v2 vigente).
-- Idempotente: sí (el cierre solo toca avisos vigentes distintos de 2026-09-v3; el insert con
--              on conflict (version) do update reescribe los mismos valores; la comprobación final
--              describe el estado).
-- -----------------------------------------------------------------------------
-- Qué garantiza:
--   1. 2026-09-v3 es el único aviso vigente; 2026-09-v2 se cierra con vigente_hasta, la única
--      columna que trg_avisos_legales_inmutable deja cambiar. Ningún aviso se borra.
--   2. El texto declara que la descripción que escribe la persona puede ser analizada por la IA
--      para proponer el código y que el proveedor de IA la recibe; ninguna sección acota la IA
--      solo a las fotos. Su huella (columna generada sha256) es la del texto revisado; la
--      comprobación final aborta la migración si no coincide.
--   3. Con 2026-09-v3 vigente, un consentimiento con el aviso 2026-09-v2 falla en
--      reportes_antes_insert con aviso_legal_no_vigente: todo reporte exige haber aceptado v3.
-- =============================================================================
begin;

-- -----------------------------------------------------------------------------
-- 1. Cierre del aviso vigente (solo vigente_hasta)
-- -----------------------------------------------------------------------------
update public.avisos_legales a
   set vigente_hasta = now()
 where a.vigente_hasta is null
   and a.version <> '2026-09-v3';

-- -----------------------------------------------------------------------------
-- 2. Aviso 2026-09-v3
-- -----------------------------------------------------------------------------
insert into public.avisos_legales (version, titulo, contenido_md)
values (
  '2026-09-v3',
  'Autorización de tratamiento de datos personales — QTPillo',
$aviso$Al tocar «Acepto y continúo» autorizas, de forma previa, expresa e informada, el tratamiento de tus datos según la **Ley 1581 de 2012** y aceptas los Términos y condiciones de uso.

### Quién trata tus datos

**Responsable:** Organismo de tránsito del piloto (demostración), Carrera 00 n.º 00-00, Medellín, Antioquia; teléfono +57 604 000 0000; correo datos.personales@qtpillo.example (datos de demostración). **Encargado:** Quipux S.A.S., operador tecnológico.

### Qué datos tratamos

- Fotos tomadas en vivo, con fecha, hora, ubicación y su precisión, y marca y modelo del teléfono.
- Sistema operativo, ajustes de la cámara y el vehículo que marcaste.
- Huella del dispositivo, calculada con datos de tu navegador y tu pantalla.
- Tipo de vehículo y la descripción que escribes, si la das.
- Una sesión anónima o, si vinculas una cuenta, tu correo.
- Dirección IP y datos del navegador, en registros de seguridad.

No pedimos datos sensibles ni de niñas, niños o adolescentes; responder sobre ellos sería opcional.

### Para qué los usamos

Para registrar tu reporte, prevenir abusos, comprobar que la evidencia es auténtica, proponer el código de la infracción y que la autoridad de tránsito decida si inicia un proceso. Para proponer ese código, la inteligencia artificial analiza también la descripción que escribes, tratada siempre como una alegación tuya no verificada. La inteligencia artificial no sanciona y ninguna infracción se aprueba sin revisión de una persona. Si el sistema no logra comprobar las fotos o ya las había recibido, cierra el reporte sin revisión humana; eso no es una acusación. Quien revisa ve ocultos los rostros y las placas de terceros.

### Proveedores y envío fuera de Colombia

Supabase, sobre Amazon Web Services, guarda los datos y las fotos, y Hostinger aloja la aplicación y el análisis, en Estados Unidos, país con nivel adecuado de protección según la Superintendencia de Industria y Comercio (SIC). La inteligencia artificial de Quipux analiza la foto difuminada, la descripción que escribes y, para detectar imágenes generadas artificialmente, la original, sin conservarla. Servicios públicos de clima y mapas reciben la ubicación y la fecha. Si alguno trata datos en otro país, al aceptar autorizas ese envío de forma expresa.

### Cuánto tiempo los guardamos

Borramos las fotos originales 90 días después de la decisión final y, a los 365 días (30 si quedó «No verificable»), la descripción, la placa leída y el motivo de la decisión. Los demás plazos están en la Política.

### Tus derechos

Puedes conocer, actualizar, rectificar y suprimir tus datos, pedir prueba de esta autorización, saber cómo los usamos, revocarla y acceder gratis a ellos. Escribe al correo del responsable. Después de acudir a nosotros, puedes quejarte ante la SIC.

### Más información

La Política de tratamiento de datos personales y los Términos están en el pie de página. En el Centro de privacidad ves y borras lo que guarda tu teléfono, incluidos los reportes pendientes con sus fotos. Si cambia algo importante, te pediremos tu autorización otra vez.$aviso$)
on conflict (version) do update
  set titulo       = excluded.titulo,
      contenido_md = excluded.contenido_md;

-- -----------------------------------------------------------------------------
-- 3. Comprobación final del estado
-- -----------------------------------------------------------------------------
do $$
declare
  v_vigentes integer;
  v_version  text;
  v_sha      text;
begin
  select count(*) into v_vigentes from public.avisos_legales a where a.vigente_hasta is null;
  select a.version, a.sha256 into v_version, v_sha
    from public.avisos_legales a
   where a.vigente_hasta is null;
  if v_vigentes <> 1 or v_version is distinct from '2026-09-v3' then
    raise exception 'lote_110: el unico aviso vigente debe ser 2026-09-v3 (vigentes: %, version: %)',
      v_vigentes, v_version;
  end if;
  if v_sha is distinct from '3d6557f1b280be8c1bf93124edf7e28662a49705c215e43093af90ed7cf1d24b' then
    raise exception 'lote_110: la huella del aviso 2026-09-v3 no es la del texto revisado (%)', v_sha;
  end if;
  if exists (select 1 from public.avisos_legales a
              where a.version = '2026-09-v2' and a.vigente_hasta is null) then
    raise exception 'lote_110: el aviso 2026-09-v2 sigue vigente';
  end if;
end
$$;

commit;
