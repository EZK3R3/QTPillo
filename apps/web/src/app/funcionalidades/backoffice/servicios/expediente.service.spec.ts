import { TestBed } from '@angular/core/testing';

import { SesionService } from '../../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { ExpedienteService } from './expediente.service';

/**
 * T14/T15 — `ExpedienteService.cargar`: lecturas en paralelo con el JWT del validador, mapeo a los modelos de las
 * secciones, coordenadas que no salen del servicio (solo la distancia), firma y clave para el verificador del navegador,
 * y lecturas accesorias que degradan a «no disponible». Cliente PostgREST falso; sin red.
 */

const REPORTE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORIGINAL = '11111111-1111-4111-8111-111111111111';

type Filas = Record<string, unknown>;
interface Respuesta {
  readonly data: unknown;
  readonly error: unknown;
}

/** Constructor encadenable y «thenable» como el de supabase-js; cada tabla responde sus filas sin filtrar. */
function clienteFalso(tablas: Record<string, Filas[] | Error>, rpc: Record<string, unknown[]> = {}) {
  const consultas: string[] = [];
  const construir = (tabla: string) => {
    let unica = false;
    const respuesta = (): Respuesta => {
      const filas = tablas[tabla];
      if (filas instanceof Error) return { data: null, error: filas };
      const lista = filas ?? [];
      return { data: unica ? (lista[0] ?? null) : lista, error: null };
    };
    const builder: Record<string, unknown> = {};
    for (const metodo of ['select', 'eq', 'is', 'order', 'limit', 'in', 'gte', 'lte']) builder[metodo] = () => builder;
    builder['maybeSingle'] = () => {
      unica = true;
      return builder;
    };
    builder['then'] = (ok: (r: Respuesta) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(respuesta()).then(ok, ko);
    consultas.push(tabla);
    return builder;
  };
  const cliente = {
    from: construir,
    schema: () => ({ from: construir }),
    rpc: (nombre: string) => Promise.resolve({ data: rpc[nombre] ?? [], error: null }),
  };
  return { cliente, consultas };
}

const REPORTE_FILA = {
  id: REPORTE,
  autor_id: 'autor',
  numero_expediente: 'QTP-2026-000342',
  estado: 'en_revision',
  estado_cambiado_en: '2026-09-14T15:00:00Z',
  recibido_en: '2026-09-14T14:00:00Z',
  capturado_en: '2026-09-14T13:57:00Z',
  tipo_vehiculo_declarado: 'carro',
  origen_captura: 'live',
  precision_gps_m: 8,
  score_vigente_id: null,
  duplicado_de: null,
  ciudad_id: '05001',
  tap_x: 0.5,
  tap_y: 0.66,
  latitud: 6.2372972,
  longitud: -75.5844068,
  metadatos_captura: { version: 1, via: 'camara', dispositivo: {}, camara: { ancho_px: 1280, alto_px: 960 }, exif_escrito: { gps: true }, campos: { capturado_en: 'camara', ubicacion: 'gps_dispositivo' }, campos_completados: [] },
  ciudades: { nombre: 'Medellín' },
};

function tablasCompletas(): Record<string, Filas[] | Error> {
  return {
    reportes: [REPORTE_FILA],
    evidencias: [
      {
        id: ORIGINAL,
        tipo: 'original',
        orden: 1,
        es_principal: true,
        derivada_de: null,
        ruta_storage: 'x',
        sha256_servidor: 'a'.repeat(64),
        hash_cliente: 'a'.repeat(64),
        hash_coincide: true,
        integridad_verificada_en: null,
        detecciones: null,
        mime: 'image/jpeg',
        ancho_px: 1280,
        alto_px: 960,
        tamano_bytes: 135361,
        exif_saneado: { make: 'Google', model: 'Pixel 8', gps_lat: 6.2373, gps_lon: -75.5844 },
        c2pa: { presente: false },
      },
    ],
    vehiculos_reporte: [],
    clasificaciones: [
      { id: 'c1', fuente: 'motor_reglas', codigo_infraccion: 'C.14', literal: null, confianza: 1, razonamiento: 'r', esquema_valido: true, guardrails: {}, detalle: { regla_verificada: false, aplica: true, digito: 7 }, creado_en: '2026-09-14T14:05:00Z', neurocnt_ejecucion_id: null },
    ],
    custodia_eventos: [
      { secuencia: 1, accion: 'reporte_creado', actor_tipo: 'ciudadano', ocurrido_en: '2026-09-14T14:00:00Z', hash: 'b'.repeat(64), firma: null, clave_firma_id: null, payload: { origen_captura: 'live' } },
      { secuencia: 2, accion: 'decision_registrada', actor_tipo: 'validador', ocurrido_en: '2026-09-14T16:00:00Z', hash: 'c'.repeat(64), firma: `\\x${'ab'.repeat(64)}`, clave_firma_id: 'k1', payload: { decision_id: 'd1' } },
    ],
    auditoria_log: [],
    decisiones: [],
    analisis: [{ id: 'an-2', version: 2, intento: 1, max_intentos: 3, estado: 'completado', duracion_ms: 7303, pipeline_version: 'v10', error_codigo: null, origen_dato: 'real', creado_en: 'x', finalizado_en: null }],
    analisis_etapas: [{ orden: 1, etapa: 'integridad', estado: 'ok', duracion_ms: 3, motivo_omision: null, error: null }],
    contexto_reporte: [{ barrio: 'La Candelaria', origen_dato: 'real', fuentes: [] }],
    neurocnt_ejecuciones: [{ id: 'n1', estado: 'completada_con_omisiones', intento: 1, error_codigo: null, capacidades_omitidas: [{ capacidad: 'casco', motivo: 'frontera_deshabilitada' }], version: 1 }],
    extracciones_visuales: [{ id: 'x1' }],
    hechos_visuales: [
      { id: 'h1', clave: 'vehiculo.tipo', valor_texto: 'automovil', valor_numero: null, valor_booleano: null, confianza: 0.9, indeterminado: false, orden: 1, hechos_evidencias: [] },
    ],
    clasificacion_hechos: [],
    sellos_tiempo: [],
    claves_firma: [{ id: 'k1', nombre: 'api-local', algoritmo: 'ed25519', clave_publica: 'AAAA', huella: 'f'.repeat(64), vigente_desde: 'x', vigente_hasta: null }],
    infracciones: [{ codigo: 'C.14', descripcion: 'Pico y placa (sintético)', articulo_cnt: 'art. 131', categoria: 'C', cuantia_smldv: 15, inmoviliza: true, fuente_normativa: 'Res', verificado: true }],
    infraccion_literales: [],
    valores_comparendo: [{ codigo_infraccion: 'C.14', anio: 2026, valor_teorico: 875452.5, valor_medios_electronicos: null, valor_descuento_50: null, valor_descuento_25: null, fuente_normativa: 'F', verificado: true }],
    parametros_anuales: [{ anio: 2026, smmlv: 1750905, valor_smldv: 58363.5, decreto: 'D', fuente_url: null, vigente_desde: '2026-01-01' }],
    reglas_pico_placa: [],
    dias_no_habiles: [],
  };
}

function montar(tablas: Record<string, Filas[] | Error>) {
  const falso = clienteFalso(tablas, { verificar_cadena: [{ integra: true, eventos: 2, primera_ruptura: null, hash_cabeza: 'c'.repeat(64) }] });
  TestBed.configureTestingModule({
    providers: [
      { provide: SupabaseService, useValue: { cliente: falso.cliente } },
      { provide: SesionService, useValue: { uid: () => 'validador' } },
    ],
  });
  return { servicio: TestBed.inject(ExpedienteService), consultas: falso.consultas };
}

describe('ExpedienteService.cargar (T14/T15)', () => {
  it('mapea todas las secciones; la distancia EXIF sale del servicio pero nunca las coordenadas', async () => {
    const { servicio, consultas } = montar(tablasCompletas());
    const d = await servicio.cargar(REPORTE);
    expect(d?.reporte.tapY).toBe(0.66);
    expect(d?.reporte.metadatos?.via).toBe('camara');
    const original = d?.originales[0];
    expect(original?.distanciaExifM).toBeGreaterThanOrEqual(0);
    expect(original?.distanciaExifM).toBeLessThan(5);
    expect(original?.exif?.gps).toBe(true);
    expect(original?.c2paPresente).toBe(false);
    const serializado = JSON.stringify(d);
    expect(serializado).not.toContain('6.237');
    expect(serializado).not.toContain('-75.58');
    expect(serializado).not.toContain('autor');

    // Firma y clave para el verificador del navegador.
    expect(d?.custodia[1]).toMatchObject({ firmado: true, firma: `\\x${'ab'.repeat(64)}`, claveFirmaId: 'k1', payload: { decision_id: 'd1' } });
    expect(d?.claves?.[0]).toMatchObject({ id: 'k1', nombre: 'api-local', huella: 'f'.repeat(64) });

    // Secciones de T14.
    expect(d?.traza?.datos?.corridas[0]?.version).toBe(2);
    expect(d?.traza?.datos?.etapas).toHaveLength(1);
    expect(d?.traza?.datos?.neurocnt?.capacidadesOmitidas).toEqual([{ capacidad: 'casco', motivo: 'frontera_deshabilitada' }]);
    expect(d?.contexto).toMatchObject({ disponible: true, datos: { barrio: 'La Candelaria' } });
    expect(d?.hechos?.datos.map((h) => h.clave)).toEqual(['vehiculo.tipo']);
    expect(d?.catalogo?.datos['C.14']?.valor?.cop).toBe(875452.5);
    expect(d?.propuestas[0]?.motor?.digito).toBe(7);
    expect(d?.picoPlaca).toMatchObject({ ciudadId: '05001', tipo: 'carro', tipoDeclarado: true });
    expect(consultas).toContain('reglas_pico_placa');
  });

  it('las lecturas accesorias que fallan dejan su sección «no disponible» sin tumbar el expediente', async () => {
    const tablas = tablasCompletas();
    const denegado = new Error('permission denied');
    Object.assign(tablas, { contexto_reporte: denegado, analisis: denegado, extracciones_visuales: denegado, infracciones: denegado, claves_firma: denegado });
    const { servicio } = montar(tablas);
    const d = await servicio.cargar(REPORTE);
    expect(d?.reporte.numeroExpediente).toBe('QTP-2026-000342');
    expect(d?.contexto?.disponible).toBe(false);
    expect(d?.traza?.disponible).toBe(false);
    expect(d?.hechos?.disponible).toBe(false);
    expect(d?.catalogo?.disponible).toBe(false);
    expect(d?.claves).toEqual([]);
  });

  it('sin C.14 ni dígito del motor no pide reglas de pico y placa; id inválido o reporte ausente → null', async () => {
    const tablas = tablasCompletas();
    tablas['clasificaciones'] = [];
    const { servicio, consultas } = montar(tablas);
    const d = await servicio.cargar(REPORTE);
    expect(d?.picoPlaca).toBeNull();
    expect(consultas).not.toContain('reglas_pico_placa');
    expect(await servicio.cargar('no-es-uuid')).toBeNull();
    TestBed.resetTestingModule();
    const sinReporte = montar({ ...tablasCompletas(), reportes: [] });
    expect(await sinReporte.servicio.cargar(REPORTE)).toBeNull();
  });
});
