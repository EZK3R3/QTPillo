import { ETIQUETA_VERIFICACION, EXPLICACION_VERIFICACION } from '../../../compartido/custodia/firma.logica';
import { describirEvento } from '../../../compartido/custodia/payload-custodia';
import { GUIA_EVENTOS_CUSTODIA } from '../../../compartido/estados/estados-guia';
import { scoreCardSintetica } from '../../../compartido/ui/score-card.fixtures';
import { filasCaptura, huellaEvidencia, tamanoHumano, umbralDistanciaM } from './captura.logica';
import { describirClima, filasContexto, resumenFuentes, tieneRelato } from './contexto.logica';
import { CATALOGO, CONTEXTO, HECHOS, ORIGINAL, PICO_PLACA, RELATO_500, RELATO_HOSTIL, RELATO_SIMPLE, SCORE, expedienteCompleto, motorPicoPlaca, propuesta } from './expediente.fixtures';
import { descripcionLiteral, fichasInfraccion, multa, referenciaCorta } from './infraccion.logica';
import {
  coordenadasExif,
  distanciaMetros,
  leerC2pa,
  leerCaja,
  leerCapacidades,
  leerContexto,
  leerExif,
  leerHechos,
  leerMetadatosCaptura,
} from './lectura';
import { explicarPicoPlaca } from './picoplaca.logica';
import { alertasPrimerVistazo, contextoCadena, desfaseCaptura, duracionHumana, origenCaptura, resumenCaso } from './resumen.logica';
import type { ExpedienteCompleto } from '../servicios/expediente.service';
import { capacidadLegible, duracion, motivoLegible, resumenEtapas } from './trazabilidad.logica';
import {
  cajaDesdePunto,
  compararTipos,
  describirHecho,
  evidenciaPrincipal,
  familiaVehiculo,
  objetivoDelExpediente,
  presentarLecturaPlaca,
  recorteLupa,
} from './vehiculo.logica';

/** T14 — lógica pura de las secciones del expediente, con datos sintéticos. */

describe('lectura: JSONB tolerantes y sin coordenadas', () => {
  it('metadatos_captura.v1: copia campo a campo y rechaza lo obligatorio mal formado', () => {
    const m = leerMetadatosCaptura({
      version: 1,
      via: 'galeria',
      dispositivo: { plataforma: 'Android', movil: true, extra: 'x' },
      archivo: { mime_origen: 'image/png', exif_presente: false, convertido: true },
      exif_escrito: { gps: true, software: 'QTPillo PWA', orientation: 1 },
      campos: { capturado_en: 'generado', ubicacion: 'generado', make: 'inventado' },
      campos_completados: ['capturado_en', 'ubicacion', 'nope'],
      escenario_demo: 'mde_festivo',
      objetivo: { bbox: [0.1, 0.2, 0.3, 0.4], clase: 'car', confianza: 0.8, detector: 'efficientdet-lite0', seleccion: 'tap' },
    });
    expect(m?.via).toBe('galeria');
    expect(m?.campos).toEqual({ capturado_en: 'generado', ubicacion: 'generado' });
    expect(m?.campos_completados).toEqual(['capturado_en', 'ubicacion']);
    expect(m?.archivo).toEqual({ mime_origen: 'image/png', exif_presente: false, convertido: true });
    expect(m?.objetivo?.seleccion).toBe('tap');
    expect(m?.dispositivo).toEqual({ plataforma: 'Android', movil: true });
    expect(leerMetadatosCaptura({ version: 2, via: 'camara', campos: {} })).toBeNull();
    expect(leerMetadatosCaptura({ version: 1, via: 'camara', campos: { capturado_en: 'camara' } })).toBeNull();
    expect(leerMetadatosCaptura(null)).toBeNull();
  });

  it('EXIF saneado: dice si hay GPS pero nunca devuelve las coordenadas', () => {
    const exif = leerExif({ make: 'Canon', model: 'EOS', gps_lat: 6.25, gps_lon: -75.56, orientation: 1 });
    expect(exif).toEqual({ make: 'Canon', model: 'EOS', datetimeOriginal: null, orientation: 1, software: null, gps: true });
    expect(JSON.stringify(exif)).not.toContain('6.25');
    expect(leerExif({})).toBeNull();
    expect(coordenadasExif({ gps_lat: 6.25, gps_lon: -75.56 })).toEqual({ lat: 6.25, lon: -75.56 });
    expect(coordenadasExif({ gps_lat: 200, gps_lon: 1 })).toBeNull();
  });

  it('distancia haversine en metros', () => {
    expect(distanciaMetros({ lat: 6.25, lon: -75.56 }, { lat: 6.25, lon: -75.56 })).toBe(0);
    const d = distanciaMetros({ lat: 6.2502, lon: -75.5685 }, { lat: 6.2511, lon: -75.5685 });
    expect(d).toBeGreaterThan(95);
    expect(d).toBeLessThan(105);
  });

  it('contexto, capacidades, C2PA y cajas', () => {
    const c = leerContexto({ barrio: 'La Candelaria', clima: { weather_code: 61, cloud_cover: 90 }, osm_tags: { highway: 'primary' }, fuentes: [{ nombre: 'solar', estado: 'real' }], origen_dato: 'real' });
    expect(c?.clima).toEqual({ codigo: 61, nubosidad: 90, precipitacionMm: null });
    expect(c?.via?.tipo).toBe('primary');
    expect(leerContexto(null)).toBeNull();
    expect(leerCapacidades([{ capacidad: 'casco', motivo: 'x' }, { motivo: 'sin capacidad' }, 'basura'])).toEqual([{ capacidad: 'casco', motivo: 'x' }]);
    expect(leerC2pa({ presente: false })).toBe(false);
    expect(leerC2pa(null)).toBeNull();
    expect(leerCaja([0, 0, 0, 0.2])).toBeNull();
    expect(leerCaja([0.1, 0.1, 0.2, 0.2])).toEqual([0.1, 0.1, 0.2, 0.2]);
  });

  it('relato del ciudadano: se copia íntegro (500), conserva HTML/URL/saltos y solo-espacios es null', () => {
    const con500 = leerContexto({ descripcion_ciudadano: RELATO_500 });
    expect(con500?.relatoCiudadano).toBe(RELATO_500);
    expect(con500?.relatoCiudadano?.length).toBe(500);
    const hostil = leerContexto({ descripcion_ciudadano: RELATO_HOSTIL });
    expect(hostil?.relatoCiudadano).toBe(RELATO_HOSTIL);
    expect(hostil?.relatoCiudadano).toContain('<script>');
    expect(hostil?.relatoCiudadano).toContain('https://ejemplo.com/x');
    expect(hostil?.relatoCiudadano).toContain('\n');
    expect(leerContexto({ descripcion_ciudadano: RELATO_SIMPLE })?.relatoCiudadano).toBe(RELATO_SIMPLE);
    expect(leerContexto({ descripcion_ciudadano: null })?.relatoCiudadano).toBeNull();
    expect(leerContexto({ descripcion_ciudadano: '' })?.relatoCiudadano).toBeNull();
    expect(leerContexto({ descripcion_ciudadano: '   ' })?.relatoCiudadano).toBeNull();
    // Fila sin la columna (ausencia de clave): `null` sin lanzar.
    expect(leerContexto({ barrio: 'La Candelaria' })?.relatoCiudadano).toBeNull();
  });

  it('tieneRelato: no-blanco cuenta; null, vacío y solo-espacios no', () => {
    expect(tieneRelato(RELATO_SIMPLE)).toBe(true);
    expect(tieneRelato('x')).toBe(true);
    expect(tieneRelato(null)).toBe(false);
    expect(tieneRelato('')).toBe(false);
    expect(tieneRelato('   ')).toBe(false);
  });

  it('hechos visuales con regiones válidas y las clasificaciones que sustentan', () => {
    const hechos = leerHechos(
      [
        { id: 'h2', clave: 'conductor.casco', valor_texto: 'ausente', valor_numero: null, valor_booleano: null, confianza: 0.7, indeterminado: false, orden: 2 },
        {
          id: 'h1',
          clave: 'vehiculo.posicion',
          valor_texto: 'anden',
          valor_numero: null,
          valor_booleano: null,
          confianza: 0.9,
          indeterminado: false,
          orden: 1,
          hechos_evidencias: [
            { evidencia_id: 'e1', descripcion: 'Ruedas en el andén', bbox_x: 0.1, bbox_y: 0.1, bbox_ancho: 0.2, bbox_alto: 0.2 },
            { evidencia_id: 'e1', descripcion: 'Caja rota', bbox_x: 0.1, bbox_y: 0.1, bbox_ancho: 0, bbox_alto: 0.2 },
          ],
        },
      ],
      [{ clasificacion_id: 'c1', hecho_id: 'h1' }],
    );
    expect(hechos.map((h) => h.id)).toEqual(['h1', 'h2']);
    expect(hechos[0]?.regiones).toHaveLength(1);
    expect(hechos[0]?.clasificaciones).toEqual(['c1']);
    expect(hechos[1]?.clasificaciones).toEqual([]);
  });
});

describe('resumen: desfase, origen y las cuatro tarjetas', () => {
  it('desfase captura → recepción: ok, aviso (> 5 min) y alarma (posterior)', () => {
    expect(desfaseCaptura('2026-09-14T13:57:00Z', '2026-09-14T14:00:00Z')).toMatchObject({ tono: 'ok', minutos: 3, texto: 'Difiere de la recepción en 3 min' });
    expect(desfaseCaptura('2026-09-13T13:00:00Z', '2026-09-14T14:00:00Z')).toMatchObject({ tono: 'aviso' });
    expect(desfaseCaptura('2026-09-14T14:10:00Z', '2026-09-14T14:00:00Z').tono).toBe('alarma');
    expect(desfaseCaptura('2026-09-14T14:00:30Z', '2026-09-14T14:00:00Z').tono).toBe('ok');
    expect(desfaseCaptura(null, '2026-09-14T14:00:00Z').tono).toBe('neutro');
    expect(duracionHumana(26 * 3_600_000)).toBe('1 día 2 h');
    expect(duracionHumana(125 * 60_000)).toBe('2 h 5 min');
  });

  it('origen: galería (con su marca demo para la insignia); vía incoherente con el origen se marca', () => {
    expect(origenCaptura('galeria', null)).toMatchObject({ etiqueta: 'Galería', demo: true, incoherente: false });
    expect(origenCaptura('live', expedienteCompleto().reporte.metadatos).incoherente).toBe(false);
    expect(origenCaptura('galeria', expedienteCompleto().reporte.metadatos).incoherente).toBe(true);
  });

  it('tarjetas: la propuesta es propuesta; el vehículo por consenso; el respaldo con cadena y huella; la acción de la guía', () => {
    const [que, vehiculo, respaldo, accion] = resumenCaso(expedienteCompleto(), {});
    // T4: la síntesis se rotula como propuesta y remite al fundamento; nunca vuelve a «Qué se denuncia».
    expect(que?.titulo).toBe('Qué propone el análisis');
    expect(que?.detalle).not.toContain('Qué se denuncia');
    expect(que?.valor).toBe('C.14 · C.02 literal a');
    expect(que?.detalle).toContain('2 infracciones propuestas · Propuesta automática; verifica el código con la evidencia');
    expect(que?.detalle).toContain('Ver fundamento completo en Infracción propuesta');
    expect(resumenCaso(expedienteCompleto({ propuestas: [propuesta()] }), {})[0]?.detalle).toContain('Estacionar un vehículo en sitios prohibidos');
    expect(resumenCaso(expedienteCompleto({ propuestas: [propuesta()] }), {})[0]?.detalle).toContain('Propuesta automática; verifica el código con la evidencia');
    expect(resumenCaso(expedienteCompleto({ propuestas: [propuesta()] }), {})[0]?.detalle).toContain('Ver fundamento completo en Infracción propuesta');
    expect(vehiculo?.valor).toBe('Automóvil');
    expect(vehiculo?.detalle).toContain('3 fuentes coinciden');
    expect(respaldo?.valor).toBe('Respaldo disponible: 1 evidencia');
    expect(respaldo?.detalle).toContain('integridad de la cadena íntegra');
    expect(respaldo?.detalle).toContain('cotejo de archivos: coincide');
    expect(accion?.valor).toBe('Decidir con motivo');
  });

  it('tarjetas: sin propuestas pide clasificar; reporte propio bloquea; cadena rota es alarma', () => {
    const d = expedienteCompleto({ propuestas: [], integridad: { integra: false, eventos: 2, primeraRuptura: 2, hashCabeza: null } });
    const [que, , respaldo] = resumenCaso(d, {});
    expect(que?.titulo).toBe('Qué propone el análisis');
    expect(que?.valor).toBe('Sin propuesta de código');
    expect(que?.detalle).toContain('Ver fundamento completo en Infracción propuesta');
    expect(respaldo?.tono).toBe('alarma');
    const propio = resumenCaso(expedienteCompleto({ reporte: { ...expedienteCompleto().reporte, esPropio: true } }), {});
    expect(propio[3]?.valor).toBe('No puedes decidir');
  });

  it('tarjetas de un expediente decidido: «qué se decidió» sale de la decisión, no de la propuesta', () => {
    const decision = { id: 'd1', categoria: null, motivo: 'm', creadoEn: '2026-09-14T16:00:00Z', via: 'api' };
    const aprobado = expedienteCompleto({
      reporte: { ...expedienteCompleto().reporte, estado: 'aprobado' },
      decisiones: [{ ...decision, accion: 'aprobar', codigo: 'C.02', literal: 'a' }],
    });
    const [que, , , accion] = resumenCaso(aprobado, {});
    expect(que).toMatchObject({ titulo: 'Qué se decidió', valor: 'C.02 literal a', tono: 'ok', seccion: 'exp-decisiones' });
    expect(que?.detalle).toContain('Aprobar por validación humana');
    expect(que?.detalle).toContain('Estacionar');
    expect(accion?.valor).toBe('Nada que decidir');
    const rechazado = resumenCaso(
      expedienteCompleto({ decisiones: [{ ...decision, accion: 'rechazar', codigo: null, literal: null, categoria: 'no_es_infraccion' }] }),
      {},
    );
    expect(rechazado[0]).toMatchObject({ valor: 'No procede' });
    expect(rechazado[0]?.detalle).toContain('No es una infracción');
    const devuelto = resumenCaso(expedienteCompleto({ decisiones: [{ ...decision, accion: 'devolver', codigo: null, literal: null }] }), {});
    // Una devolución no es decisión final: la tarjeta vuelve a la síntesis de la propuesta.
    expect(devuelto[0]?.titulo).toBe('Qué propone el análisis');
    expect(devuelto[0]?.detalle).toContain('Ver fundamento completo en Infracción propuesta');
  });

  it('origen desconocido, huella que no coincide, placa ilegible y solo «devolver» en error de análisis', () => {
    expect(origenCaptura('desconocido', null).etiqueta).toBe('Origen desconocido');
    const base = expedienteCompleto();
    const d = expedienteCompleto({
      reporte: { ...base.reporte, estado: 'error_analisis' },
      originales: [{ ...(base.originales[0] as NonNullable<(typeof base.originales)[0]>), hashCoincide: false }],
      vehiculos: [{ id: 'v', evidenciaId: 'e', esObjetivo: true, bbox: null, tipoVehiculo: 'carro', placa: null, placaLegible: false, placaConfianza: null, intentoEstado: 'sin_resultado' }],
      propuestas: [propuesta({ esquemaValido: false })],
    });
    const [que, vehiculo, respaldo, accion] = resumenCaso(d, {});
    expect(que?.detalle).toContain('Ninguna propuesta cumple su esquema');
    expect(vehiculo?.detalle).toContain('Lectura de placa no disponible');
    expect(respaldo?.detalle).toContain('cotejo de archivos: no coincide');
    expect(respaldo?.tono).toBe('alarma');
    expect(accion?.valor).toBe('Devolver con motivo');
  });

  it('contextoCadena: número, origen, score y órdenes de evidencia', () => {
    const c = contextoCadena(expedienteCompleto());
    expect(c.numeroExpediente).toBe('QTP-2026-000342');
    expect(contextoCadena(expedienteCompleto({ score: { id: 's', card: null } })).scoreVigente).toBeNull();
    expect(c.ordenEvidencia).toEqual({ '11111111-1111-4111-8111-111111111111': 1 });
  });
});

describe('vehículo objetivo', () => {
  it('familias: vocabularios de la base, del detector y de NeuroCNT', () => {
    expect(['carro', 'taxi', 'car', 'automovil'].map(familiaVehiculo)).toEqual(['automovil', 'automovil', 'automovil', 'automovil']);
    expect(['moto', 'motorcycle', 'motocicleta', 'truck', 'bicycle'].map(familiaVehiculo)).toEqual(['moto', 'moto', 'moto', 'camion', 'bicicleta']);
    expect(familiaVehiculo('nave')).toBeNull();
  });

  it('comparación: coincidencias, discrepancia y una sola fuente sin cotejo', () => {
    const c = compararTipos([
      { fuente: 'declarado', valor: 'moto' },
      { fuente: 'dispositivo', valor: 'car', confianza: 0.9 },
      { fuente: 'neurocnt', valor: 'automovil' },
    ]);
    expect(c.consenso).toBe('automovil');
    expect(c.discrepancia).toBe(true);
    expect(c.lecturas.map((l) => l.coincide)).toEqual([false, true, true]);
    expect(compararTipos([{ fuente: 'declarado', valor: 'carro' }]).lecturas[0]?.coincide).toBeNull();
    expect(compararTipos([{ fuente: 'declarado', valor: null }]).lecturas).toEqual([]);
  });

  it('objetivo: análisis > dispositivo > zona del tap; la foto principal', () => {
    const d = expedienteCompleto();
    expect(objetivoDelExpediente(d)).toEqual({ evidenciaId: d.originales[0]?.id, bbox: [0.35, 0.45, 0.3, 0.3], fuente: 'dispositivo' });
    const conAnalisis = { ...d, vehiculos: [{ id: 'v', evidenciaId: d.originales[0]?.id ?? '', esObjetivo: true, bbox: [0.1, 0.1, 0.2, 0.2], tipoVehiculo: 'carro', placa: null, placaLegible: true, placaConfianza: null, intentoEstado: 'no_intentada' as const }] };
    expect(objetivoDelExpediente(conAnalisis)?.fuente).toBe('analisis');
    const soloTap = { ...d, reporte: { ...d.reporte, metadatos: null } };
    const tap = objetivoDelExpediente(soloTap);
    expect(tap?.fuente).toBe('tap');
    [0.35, 0.45, 0.3, 0.3].forEach((v, i) => expect(tap?.bbox[i]).toBeCloseTo(v));
    expect(objetivoDelExpediente({ ...soloTap, reporte: { ...soloTap.reporte, tapX: null } })).toBeNull();
    expect(cajaDesdePunto(0.95, 0.02)).toEqual([0.7, 0, 0.3, 0.3]);
    expect(evidenciaPrincipal([])).toBeNull();
  });

  it('lupa: recorte con margen en % del marco; punto dentro; sin tamaño → null', () => {
    const l = recorteLupa([0.4, 0.4, 0.2, 0.2], 1000, 500, { x: 0.5, y: 0.5 }, 0.5);
    expect(l?.aspecto).toBeCloseTo(2);
    expect(l?.imagen).toEqual({ izquierda: -75, arriba: -75, ancho: 250 });
    expect(l?.marco).toEqual({ izquierda: 25, arriba: 25, ancho: 50, alto: 50 });
    expect(l?.punto).toEqual({ x: 50, y: 50 });
    expect(recorteLupa([0.4, 0.4, 0.2, 0.2], 1000, 500, { x: 0.01, y: 0.01 })?.punto).toBeNull();
    expect(recorteLupa([0.4, 0.4, 0.2, 0.2], 0, 500)).toBeNull();
  });

  it('hechos en palabras', () => {
    expect(describirHecho({ clave: 'vehiculo.posicion', valor: 'anden', indeterminado: false })).toEqual({ nombre: 'Posición del vehículo', valor: 'sobre el andén' });
    expect(describirHecho({ clave: 'calzada.bloqueada', valor: true, indeterminado: false }).valor).toBe('sí');
    expect(describirHecho({ clave: 'conductor.casco', valor: 'ausente', indeterminado: true }).valor).toBe('indeterminado');
  });

  it('lectura de placa: utilizable gana; ausencia, sin resultado, consulta fallida y legacy', () => {
    const v = (placa: string | null, legible: boolean, intentoEstado: 'no_intentada' | 'en_curso' | 'sin_resultado' | 'obtenida') => ({ placa, placaLegible: legible, placaConfianza: 0.9, intentoEstado });
    expect(presentarLecturaPlaca(v('qxt127', true, 'obtenida'), false)).toMatchObject({ estado: 'obtenida', texto: 'QXT127', confianza: 0.9 });
    // Una lectura utilizable nunca se presenta como «sin lectura», aunque el intento diga otra cosa.
    expect(presentarLecturaPlaca(v('qxt127', true, 'no_intentada'), false).estado).toBe('obtenida');
    expect(presentarLecturaPlaca(v(null, true, 'no_intentada'), false)).toMatchObject({ estado: 'no-intentada', mensaje: 'La placa todavía no se ha leído' });
    expect(presentarLecturaPlaca(v(null, true, 'en_curso'), false).mensaje).toBe('La placa todavía no se ha leído');
    expect(presentarLecturaPlaca(v(null, true, 'sin_resultado'), false).mensaje).toBe('No se pudo leer la placa');
    expect(presentarLecturaPlaca(null, true).mensaje).toBe('No pudimos consultar la lectura de placa en este momento');
    expect(presentarLecturaPlaca(v(null, false, 'sin_resultado'), false)).toMatchObject({ estado: 'no-disponible', mensaje: 'Lectura de placa no disponible' });
  });
});

describe('ficha de la infracción', () => {
  it('agrupa por código, ordena por confianza, deja «sin código» al final y une hechos por clasificación', () => {
    const fichas = fichasInfraccion(
      [propuesta(), propuesta({ id: 'p-vlm', fuente: 'vlm', confianza: 0.6 }), motorPicoPlaca(), propuesta({ id: 'p-nada', fuente: 'vlm', codigo: null, literal: null, confianza: 0.99 }), propuesta({ id: 'p-humano', fuente: 'humano' })],
      CATALOGO,
      HECHOS,
    );
    expect(fichas.map((f) => [f.codigo, f.confirmada])).toEqual([
      ['C.02', true],
      ['C.14', false],
      ['C.02', false],
      [null, false],
    ]);
    const c02 = fichas[2];
    expect(c02?.propuestas.map((p) => p.id)).toEqual(['p-neurocnt', 'p-vlm']);
    expect(c02?.fuentes).toEqual(['neurocnt', 'vlm']);
    expect(c02?.hechos.map((h) => h.id)).toEqual(['h-posicion', 'h-tipo']);
    expect(c02?.catalogo?.codigo).toBe('C.02');
    expect(fichas[1]?.catalogo).toBeNull();
    expect(fichas[0]?.propuestas.map((p) => p.id)).toEqual(['p-humano']);
  });

  it('multa: SMLDV y pesos del año; pendiente si el valor no está verificado', () => {
    expect(multa(CATALOGO['C.02'] ?? null)).toMatchObject({ smldv: '15 salarios mínimos diarios (SMLDV)', anio: 2026, pendiente: false });
    expect(multa(CATALOGO['C.02'] ?? null)?.cop).toContain('875');
    const sinVerificar = { ...(CATALOGO['C.02'] as NonNullable<(typeof CATALOGO)['C.02']>), valor: null };
    expect(multa(sinVerificar)?.pendiente).toBe(true);
    expect(multa(null)).toBeNull();
    expect(descripcionLiteral(CATALOGO['C.02'] ?? null, 'A')).toContain('andenes');
  });
});

describe('referencia normativa en dos niveles', () => {
  it('nulo, vacío y solo-espacios no tienen referencia', () => {
    expect(referenciaCorta(null)).toBeNull();
    expect(referenciaCorta('')).toBeNull();
    expect(referenciaCorta('   ')).toBeNull();
  });

  it('una referencia corta sin marcadores se muestra completa y sin detalle', () => {
    expect(referenciaCorta('Res. 3027/2010')).toEqual({ corta: 'Res. 3027/2010', completa: 'Res. 3027/2010', tieneDetalle: false });
  });

  it('una referencia larga con identificadores deriva la corta sin ellos y conserva la completa', () => {
    const larga = 'Resolución 3027 de 2010, Ministerio de Transporte | SUIN: x · SISJUR: y https://ejemplo.test/norma';
    const r = referenciaCorta(larga);
    expect(r?.tieneDetalle).toBe(true);
    expect(r?.corta).toBe('Resolución 3027 de 2010, Ministerio de Transporte');
    expect(r?.corta).not.toContain('SUIN');
    expect(r?.corta).not.toContain('SISJUR');
    expect(r?.corta).not.toContain('https');
    expect(r?.completa).toBe(larga);
  });

  it('una derivación degenerada (corta < 15) cae a la referencia completa', () => {
    const fuente = 'Res. 3027 | SUIN: x';
    expect(referenciaCorta(fuente)).toEqual({ corta: fuente, completa: fuente, tieneDetalle: false });
  });

  it('una referencia de un solo carácter se muestra completa sin mutilar', () => {
    expect(referenciaCorta('X')).toEqual({ corta: 'X', completa: 'X', tieneDetalle: false });
  });
});

describe('pico y placa explicado', () => {
  it('frase, semana y barra con la regla del día de la captura', () => {
    const e = explicarPicoPlaca(motorPicoPlaca().motor, PICO_PLACA, '2026-09-15T13:42:07Z');
    expect(e?.frase).toContain('Placa terminada en 7');
    expect(e?.frase).toContain('martes 15 a las 08:42, día hábil');
    expect(e?.frase).toContain('ese día la restricción es para 7, 8 de 06:00 a 20:00');
    expect(e?.frase).toContain('APLICA');
    expect(e?.frase).toContain('Regla sin cotejar');
    expect(e?.semana).toHaveLength(7);
    expect(e?.semana.find((d) => d.esCaptura)?.diaSemana).toBe(2);
    expect(e?.semana.filter((d) => d.incluyeDigito).map((d) => d.diaSemana)).toEqual([2]);
    expect(e?.semana[5]?.digitos).toBeNull();
    expect(e?.barra?.dentro).toBe(true);
    expect(e?.barra?.inicio).toBeCloseTo(25);
    expect(e?.fuente).toBe('Decreto sintético de pico y placa');
  });

  it('sin motor: pide cotejar el dígito; sin datos ni motor: null', () => {
    const e = explicarPicoPlaca(null, PICO_PLACA, '2026-09-15T13:42:07Z');
    expect(e?.frase).toContain('no informó el dígito');
    expect(e?.frase).toContain('sin veredicto');
    expect(explicarPicoPlaca(null, null, null)).toBeNull();
  });
});

describe('contexto del hecho', () => {
  it('filas con «No disponible» y fuentes reales frente a simuladas', () => {
    const filas = filasContexto(CONTEXTO);
    expect(filas.find((f) => f.clave === 'via')?.valor).toBe('Carrera 43A · vía colectora · asfalto');
    expect(filas.find((f) => f.clave === 'dia')?.valor).toBe('Día hábil');
    expect(filas.find((f) => f.clave === 'clima')?.valor).toContain('Parcialmente nublado');
    expect(filasContexto(null).every((f) => !f.disponible && f.valor === 'No disponible')).toBe(true);
    expect(resumenFuentes(CONTEXTO)).toEqual({ reales: 2, total: 4, simuladas: ['clima (Open-Meteo)', 'vía (OpenStreetMap)'] });
    expect(describirClima(95)).toBe('Tormenta');
    expect(describirClima(null)).toBeNull();
  });
});

describe('metadatos de la captura con procedencia', () => {
  it('cámara en vivo: sensor y dispositivo; el GPS del EXIF cerca no alerta', () => {
    const d = expedienteCompleto();
    const filas = filasCaptura(d.reporte, d.originales[0] ?? null);
    const por = (c: string) => filas.find((f) => f.clave === c);
    expect(por('via')?.valor).toBe('Cámara en vivo');
    expect(por('capturado_en')?.procedencia).toBe('camara');
    expect(por('ubicacion')?.procedencia).toBe('gps_dispositivo');
    expect(por('ubicacion')?.nota).toContain('Difiere 4 m de la ubicación declarada');
    expect(por('ubicacion')?.alerta).toBe(false);
    expect(por('marca')?.valor).toBe('Google · Pixel 8');
    expect(por('camara')?.valor).toContain('cámara trasera');
    expect(por('imagen')?.valor).toBe('JPEG · 132,2 KB');
    // Las aclaraciones fijas viven en `ayuda` (indicador), no en la nota visible.
    expect(por('capturado_en')?.nota).toBeNull();
    expect(por('capturado_en')?.ayuda).toContain('comparala con la hora de recepción del sistema');
    expect(por('dispositivo')?.ayuda).toContain('no verifica por sí sola el dispositivo');
    expect(por('imagen')?.nota).toBeNull();
    expect(por('imagen')?.ayuda).toBe('Sin credenciales de origen de contenido; su ausencia no prueba manipulación');
    expect(por('ubicacion')?.ayuda).toBe('Margen de precisión de la ubicación: ± 12 m');
  });

  it('galería sin EXIF: completados por la PWA como aviso; GPS lejos alerta; sin metadatos «No declarado»', () => {
    const d = expedienteCompleto();
    const reporte = {
      ...d.reporte,
      origenCaptura: 'galeria',
      metadatos: {
        version: 1 as const,
        via: 'galeria' as const,
        dispositivo: {},
        archivo: { mime_origen: 'image/png' as const, exif_presente: false, convertido: true },
        exif_escrito: { gps: true },
        campos: { capturado_en: 'generado' as const, ubicacion: 'generado' as const },
        campos_completados: ['capturado_en' as const, 'ubicacion' as const],
        escenario_demo: 'mde_festivo_asuncion',
      },
    };
    const filas = filasCaptura(reporte, { ...(d.originales[0] as NonNullable<(typeof d.originales)[0]>), distanciaExifM: 900 });
    const por = (c: string) => filas.find((f) => f.clave === c);
    expect(por('via')?.valor).toBe('Archivo de galería');
    expect(por('via')?.nota).toBeNull();
    expect(por('capturado_en')?.alerta).toBe(true);
    expect(por('ubicacion')?.alerta).toBe(true);
    expect(por('ubicacion')?.nota).toBe(
      'Datos completados por la aplicación porque no venían en el origen · Difiere 900 m de la ubicación declarada: más de lo que explica la precisión',
    );
    expect(por('ubicacion')?.ayuda).toBe('Margen de precisión de la ubicación: ± 12 m');
    expect(por('archivo')?.valor).toBe('Foto seleccionada: PNG · sin metadatos de origen · convertida para enviarla');
    expect(por('completados')?.valor).toBe('fecha y hora, ubicación');
    const sin = filasCaptura({ ...d.reporte, metadatos: null }, null);
    expect(sin.find((f) => f.clave === 'capturado_en')?.procedencia).toBe('ausente');
    expect(umbralDistanciaM(40)).toBe(120);
    expect(tamanoHumano(512)).toBe('512 B');
  });

  it('huella: coincide, no coincide y sin huella', () => {
    const o = expedienteCompleto().originales[0] as NonNullable<ReturnType<typeof expedienteCompleto>['originales'][0]>;
    expect(huellaEvidencia(o).estado).toBe('coincide');
    expect(huellaEvidencia({ ...o, hashCoincide: false }).texto).toContain('no coincide');
    expect(huellaEvidencia({ ...o, hashCoincide: null }).estado).toBe('sin_huella');
  });
});

describe('alertas del primer vistazo (CA-expediente-jerarquia-visual)', () => {
  type EventoCustodia = ReturnType<typeof expedienteCompleto>['custodia'][number];
  /** Expediente sin alertas: score vigente válido, cadena íntegra, origen coherente y sin firmas. */
  const limpio = (parcial: Partial<ExpedienteCompleto> = {}) =>
    expedienteCompleto({ score: { id: SCORE, card: scoreCardSintetica([ORIGINAL], [80]) }, ...parcial });
  const evento = (parcial: Partial<EventoCustodia>): EventoCustodia => ({
    secuencia: 1,
    accion: 'reporte_creado',
    actorTipo: 'ciudadano',
    ocurridoEn: '2026-09-14T14:00:00Z',
    hash: 'b'.repeat(64),
    firmado: false,
    ...parcial,
  });

  it('limpio: sin alertas', () => {
    expect(alertasPrimerVistazo(limpio(), {}, [])).toEqual([]);
  });

  it('evidencia inaccesible: primera frase como causa, acción propia, referencia y detalle verbatim', () => {
    const error = 'No pudimos registrar el acceso a la imagen protegida en la cadena de custodia y por eso no se muestra. Recarga el expediente (EXP-ACCESO).';
    const [a] = alertasPrimerVistazo(limpio(), {}, [{ orden: 2, redactadaUrl: null, cargando: false, error }]);
    expect(a).toMatchObject({
      categoria: 'evidencia-inaccesible',
      causa: 'No está disponible la imagen protegida.',
      accion: 'No decidas sin poder revisar la evidencia; recargá o escalá el caso.',
      requiereAtencion: true,
      destino: 'exp-evidencia',
      referencia: 'Evidencia 2',
      detalle: error,
    });
  });

  it('evidencia sin derivada: alerta sin detalle; con descarga en curso no alerta', () => {
    const [sinDerivada] = alertasPrimerVistazo(limpio(), {}, [{ orden: 1, redactadaUrl: null, cargando: false, error: null }]);
    expect(sinDerivada?.categoria).toBe('evidencia-inaccesible');
    expect(sinDerivada?.detalle).toBeUndefined();
    expect(alertasPrimerVistazo(limpio(), {}, [{ orden: 1, redactadaUrl: null, cargando: true, error: null }])).toEqual([]);
  });

  it('integridad rota: causa runtime del template sin dos puntos y sin referencia', () => {
    const d = limpio({ integridad: { integra: false, eventos: 2, primeraRuptura: 2, hashCabeza: null } });
    const [a] = alertasPrimerVistazo(d, {}, []);
    expect(a).toMatchObject({
      categoria: 'integridad-rota',
      causa: 'integridad de la cadena rota',
      accion: 'No decidas; contactá a administración con el número de expediente.',
      destino: 'exp-cadena',
    });
    expect(a?.referencia).toBeUndefined();
  });

  it('firma con alarma: ETIQUETA_VERIFICACION de la fuente y referencia #secuencia', () => {
    const firmas = { 7: { estado: 'invalida' as const, kid: null, huella: null, motor: null } };
    const [a] = alertasPrimerVistazo(limpio(), firmas, []);
    expect(a?.categoria).toBe('firma-alarma');
    expect(a?.causa).toBe(ETIQUETA_VERIFICACION['invalida']);
    expect(a?.accion).toBe('No confíes en esa decisión: escala a administración con el número y la secuencia.');
    expect(a?.referencia).toBe('#7');
    expect(a?.requiereAtencion).toBe(true);
  });

  it('firma no comprobable: no bloquea y usa la instrucción final de EXPLICACION_VERIFICACION', () => {
    const firmas = { 3: { estado: 'clave_desconocida' as const, kid: null, huella: null, motor: null } };
    const [a] = alertasPrimerVistazo(limpio(), firmas, []);
    expect(a?.categoria).toBe('firma-no-comprobable');
    expect(a?.causa).toBe(ETIQUETA_VERIFICACION['clave_desconocida']);
    expect(a?.accion).toBe('Pide a administración revisarla.');
    expect(a?.requiereAtencion).toBe(false);
    const soportado = alertasPrimerVistazo(limpio(), { 4: { estado: 'no_soportado', kid: null, huella: null, motor: null } }, []);
    expect(soportado[0]?.accion).toBe('Prueba con un navegador actualizado.');
  });

  it('alarma de evento (huella): string íntegro de describirEvento y acción de GUIA_EVENTOS_CUSTODIA', () => {
    const d = limpio({
      custodia: [evento({ secuencia: 4, accion: 'evidencia_verificada', actorTipo: 'sistema', payload: { hash_cliente_coincide: false } })],
    });
    const esperada = describirEvento({ ...d.custodia[0], payload: d.custodia[0]?.payload ?? {} }, contextoCadena(d)).alarmas[0];
    const [a] = alertasPrimerVistazo(d, {}, []);
    expect(a?.categoria).toBe('alarma-evento');
    expect(a?.causa).toBe(esperada);
    expect(a?.accion).toBe(GUIA_EVENTOS_CUSTODIA['evidencia_verificada'].cuando_pedir_ayuda);
    expect(a?.referencia).toBeUndefined();
    expect(a?.detalle).toBeUndefined();
  });

  it('alarma L169 interpolada: se toma íntegra como salida de describirEvento, con «(es la #5)»', () => {
    const d = limpio({ custodia: [evento({ secuencia: 5 }) ] });
    const esperada = describirEvento({ ...d.custodia[0], payload: d.custodia[0]?.payload ?? {} }, contextoCadena(d)).alarmas[0];
    const [a] = alertasPrimerVistazo(d, {}, []);
    expect(a?.causa).toBe(esperada);
    expect(a?.causa).toContain('(es la #5)');
  });

  it('alarma de transición fuera del ciclo de vida', () => {
    const d = limpio({ custodia: [evento({ secuencia: 6, accion: 'estado_cambiado', payload: { de: 'en_analisis', a: 'aprobado' } })] });
    const [a] = alertasPrimerVistazo(d, {}, []);
    expect(a?.causa).toBe('«En análisis → Aprobado» no está en el ciclo de vida.');
  });

  it('cotejo que no coincide y resultado del análisis no utilizable', () => {
    const primero = expedienteCompleto().originales[0] as NonNullable<ReturnType<typeof expedienteCompleto>['originales'][number]>;
    const cotejo = alertasPrimerVistazo(limpio({ originales: [{ ...primero, hashCoincide: false }] }), {}, []);
    expect(cotejo.map((a) => a.categoria)).toContain('cotejo-no-coincide');
    expect(cotejo.find((a) => a.categoria === 'cotejo-no-coincide')?.causa).toBe('cotejo de archivos: no coincide');
    const sinScore = alertasPrimerVistazo(expedienteCompleto({ score: null }), {}, []);
    expect(sinScore.find((a) => a.categoria === 'score-no-utilizable')?.causa).toBe('resultado del análisis: sin score vigente');
    const noUtil = alertasPrimerVistazo(expedienteCompleto({ score: { id: SCORE, card: null } }), {}, []);
    expect(noUtil.find((a) => a.categoria === 'score-no-utilizable')?.causa).toBe('resultado del análisis: no utilizable');
  });

  it('desfase aviso de 8 días 11 h y alarma posterior, con la causa de desfaseCaptura', () => {
    const aviso = alertasPrimerVistazo(limpio({ reporte: { ...expedienteCompleto().reporte, capturadoEn: '2026-09-06T03:00:00Z' } }), {}, []);
    const dAviso = aviso.find((a) => a.categoria === 'desfase');
    expect(dAviso?.causa).toBe(desfaseCaptura('2026-09-06T03:00:00Z', '2026-09-14T14:00:00Z').texto);
    expect(dAviso?.causa).toContain('8 días 11 h');
    const posterior = alertasPrimerVistazo(limpio({ reporte: { ...expedienteCompleto().reporte, capturadoEn: '2026-09-14T14:30:00Z' } }), {}, []);
    expect(posterior.find((a) => a.categoria === 'desfase')?.causa).toContain('posterior a la recepción');
  });

  it('origen incoherente: dos frases del aviso de cabecera', () => {
    const d = limpio({ reporte: { ...expedienteCompleto().reporte, origenCaptura: 'galeria' } });
    const a = alertasPrimerVistazo(d, {}, []).find((x) => x.categoria === 'origen-incoherente');
    expect(a?.causa).toBe('La vía declarada en los metadatos no corresponde al origen registrado.');
    expect(a?.accion).toBe('Revisa la captura antes de decidir.');
  });

  it('desagregadas: firma + dos alarmas de evento + score → cuatro entradas con sus acciones', () => {
    const d = expedienteCompleto({
      custodia: [
        evento({ secuencia: 5 }),
        evento({ secuencia: 6, accion: 'evidencia_verificada', payload: { hash_cliente_coincide: false } }),
      ],
    });
    const alertas = alertasPrimerVistazo(d, { 7: { estado: 'invalida', kid: null, huella: null, motor: null } }, []);
    expect(alertas.map((a) => a.categoria)).toEqual(['firma-alarma', 'alarma-evento', 'alarma-evento', 'score-no-utilizable']);
    for (const a of alertas) expect(a.accion.length).toBeGreaterThan(0);
  });

  it('combinado #7348: desfase aviso + alarma de evento → orden exacto sin contador', () => {
    const d = expedienteCompleto({
      reporte: { ...expedienteCompleto().reporte, capturadoEn: '2026-09-06T03:00:00Z' },
      score: { id: SCORE, card: scoreCardSintetica([ORIGINAL], [80]) },
      custodia: [evento({ secuencia: 5 })],
    });
    const alertas = alertasPrimerVistazo(d, {}, []);
    expect(alertas.map((a) => a.categoria)).toEqual(['desfase', 'alarma-evento']);
    expect(alertas.some((a) => a.causa.includes('alertas:'))).toBe(false);
  });

  it('literalidad por niveles: el render no agrega copy del plan dentro de causa/acción', () => {
    const error = 'No pudimos descargar la imagen protegida. Recarga el expediente (EXP-IMG).';
    const firmas = { 7: { estado: 'invalida' as const, kid: null, huella: null, motor: null } };
    const alertas = alertasPrimerVistazo(limpio(), firmas, [{ orden: 1, redactadaUrl: null, cargando: false, error }]);
    // (a) valores importables.
    expect(alertas.find((a) => a.categoria === 'firma-alarma')?.causa).toBe(ETIQUETA_VERIFICACION['invalida']);
    // (b) compuestos en runtime contra su productora.
    const desfaseTexto = desfaseCaptura(expedienteCompleto().reporte.capturadoEn, expedienteCompleto().reporte.recibidoEn).texto;
    const conDesfase = alertasPrimerVistazo(limpio({ reporte: { ...expedienteCompleto().reporte, capturadoEn: '2026-09-06T03:00:00Z' } }), {}, []);
    expect(conDesfase.find((a) => a.categoria === 'desfase')?.causa).toBe(desfaseCaptura('2026-09-06T03:00:00Z', '2026-09-14T14:00:00Z').texto);
    expect(desfaseTexto).toBe('Difiere de la recepción en 3 min');
    // (c) split a límite de frase contra el literal citado.
    expect(alertas.find((a) => a.categoria === 'evidencia-inaccesible')?.causa).toBe('No está disponible la imagen protegida.');
    expect(EXPLICACION_VERIFICACION['invalida']).toContain('no decidas sin escalarlo');
  });
});

describe('trazabilidad del análisis', () => {
  it('resumen de etapas, motivos y duraciones en palabras', () => {
    const r = resumenEtapas(expedienteCompleto().traza?.datos?.etapas ?? []);
    expect(r).toMatchObject({ total: 3, ok: 1, omitidas: 1, fallidas: 1, pendientes: 0 });
    expect(motivoLegible('desactivada_por_configuracion')).toBe('no se realizó en este análisis');
    expect(motivoLegible('desactivada_por_configuracion')).not.toContain('perfil');
    expect(motivoLegible('otro_motivo')).toBe('otro motivo');
    expect(motivoLegible(null)).toBeNull();
    expect(capacidadLegible('restriccion_por_placa')).toBe('restricción por placa');
    expect(duracion(850)).toBe('850 ms');
    expect(duracion(7303)).toBe('7,3 s');
    expect(duracion(125_000)).toBe('2 min 5 s');
    expect(duracion(null)).toBe('—');
  });
});
