import loteInvalido from '@contratos/examples/eventos_uso.v1.invalido.json';
import loteValido from '@contratos/examples/eventos_uso.v1.valido.json';
import type { ContextoVisita } from '@contratos/generated/ts/eventos_uso.v1';
import esquema from '@contratos/schemas/eventos_uso.v1.json';

import { ErrorConsentimiento } from '../../funcionalidades/captura/servicios/consentimiento.service';
import { clasificarErrorStorage } from '../../funcionalidades/captura/servicios/subida-evidencias.service';
import { clasificarProblema, clasificarProblemaOriginal, desdeErrorApi } from '../../funcionalidades/captura/ingesta/ingesta-api.logica';
import { ErrorIngesta, clasificarErrorIngesta } from '../../funcionalidades/captura/ingesta/puerto-ingesta';
import { clasificarError } from '../../funcionalidades/verificacion/verificacion.logica';
import { MENSAJES_CAPTCHA } from '../captcha/captcha.logica';
import { ErrorApi } from '../clientes/api-custodia.logica';
import {
  CODIGOS_ERROR_FIJOS,
  MAXIMO_EVENTOS_LOTE,
  METRICAS_VITALES,
  PASOS_CAPTURA,
  PREFERENCIAS_MEDIDAS,
  RESULTADOS_VERIFICACION,
  RUTAS_MEDIDAS,
  armarLote,
  cabecerasMedicion,
  claveUnicaPorVisita,
  completarEvento,
  contextoVisita,
  esClaveJwt,
  esCodigoErrorPermitido,
  esContextoValido,
  esEventoValido,
  esLoteValido,
  esVersionClienteValida,
  esVisitaIdValido,
  eventoVital,
  eventosVerificacion,
  pantallaDe,
  plataformaDe,
  rutaMedida,
  segmentosRuta,
  urlRegistro,
  type EntornoVisita,
  type NodoRuta,
} from './medicion.logica';

/** Cadena de `ActivatedRouteSnapshot` mínima: raíz sin configuración y un nodo por `path`. */
function ruta(...caminos: string[]): NodoRuta {
  let hijo: NodoRuta | null = null;
  for (const camino of [...caminos].reverse()) hijo = { routeConfig: { path: camino }, firstChild: hijo };
  return { routeConfig: null, firstChild: hijo };
}

interface RamaEsquema {
  readonly properties: Readonly<Record<string, { readonly enum?: readonly string[]; readonly const?: string }>>;
}

const ramas = esquema.properties.eventos.items.oneOf as unknown as readonly RamaEsquema[];
const rama = (tipo: string): RamaEsquema => ramas.find((r) => r.properties['tipo']?.const === tipo) as RamaEsquema;
const VALIDO = loteValido.value;
const clonar = <T>(valor: T): T => JSON.parse(JSON.stringify(valor)) as T;

describe('listas cerradas de eventos_uso.v1', () => {
  it('coinciden exactamente con los enum del JSON Schema publicado', () => {
    for (const r of ramas) expect(r.properties['ruta']?.enum).toEqual(RUTAS_MEDIDAS);
    expect(rama('captura').properties['paso']?.enum).toEqual(PASOS_CAPTURA);
    expect(rama('vital').properties['metrica']?.enum).toEqual(METRICAS_VITALES);
    expect(rama('accesibilidad').properties['preferencia']?.enum).toEqual(PREFERENCIAS_MEDIDAS);
    expect(rama('verificacion').properties['resultado']?.enum).toEqual(RESULTADOS_VERIFICACION);
    expect(esquema.properties.eventos.maxItems).toBe(MAXIMO_EVENTOS_LOTE);
  });
});

describe('esLoteValido y esEventoValido contra los ejemplos del contrato', () => {
  it('acepta el ejemplo válido y cada uno de sus eventos', () => {
    expect(esLoteValido(VALIDO)).toBe(true);
    expect(VALIDO.eventos.every(esEventoValido)).toBe(true);
    expect(esContextoValido(VALIDO.contexto)).toBe(true);
  });

  it('rechaza el ejemplo inválido y cada uno de sus seis motivos por separado', () => {
    expect(esLoteValido(loteInvalido.value)).toBe(false);
    // Ningún evento del ejemplo inválido pasa: identificador en la ruta, campo de otro tipo, vital sin valor y código libre.
    expect(loteInvalido.value.eventos.filter(esEventoValido)).toEqual([]);

    const conIp = { ...clonar(VALIDO), ip: '181.51.0.10' };
    expect(esLoteValido(conIp)).toBe(false);
    const conAgente = clonar(VALIDO);
    (conAgente.contexto as Record<string, string>)['user_agent'] = 'Mozilla/5.0';
    expect(esLoteValido(conAgente)).toBe(false);
    expect(esLoteValido({ ...clonar(VALIDO), visita_id: '3F2B8C1E-5D4A-1B7E-9C2F-1A6D8E0B4C93' })).toBe(false);
    expect(esEventoValido({ tipo: 'vista', ruta: '/mis-reportes/5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b', ms_desde_carga: 300 })).toBe(false);
    expect(esEventoValido({ tipo: 'vista', ruta: '/', ms_desde_carga: 0, valor: 12 })).toBe(false);
    expect(esEventoValido({ tipo: 'vital', ruta: '/', ms_desde_carga: 1840, metrica: 'LCP' })).toBe(false);
    expect(esEventoValido({ tipo: 'error', ruta: '/reportar', ms_desde_carga: 15020, codigo: 'No se pudo tomar la foto' })).toBe(false);
  });

  it('exige version 1, entre 1 y 50 eventos, versión de cliente y contexto de la lista', () => {
    expect(esLoteValido(null)).toBe(false);
    expect(esLoteValido([])).toBe(false);
    expect(esLoteValido({ ...clonar(VALIDO), version: 2 })).toBe(false);
    expect(esLoteValido({ ...clonar(VALIDO), eventos: [] })).toBe(false);
    const cincuentaYUno = Array.from({ length: 51 }, () => ({ tipo: 'vista', ruta: '/', ms_desde_carga: 1 }));
    expect(esLoteValido({ ...clonar(VALIDO), eventos: cincuentaYUno })).toBe(false);
    expect(esLoteValido({ ...clonar(VALIDO), eventos: cincuentaYUno.slice(0, 50) })).toBe(true);
    expect(esLoteValido({ ...clonar(VALIDO), cliente_version: 'otra-app/1.0' })).toBe(false);
    const sinModo = clonar(VALIDO) as { contexto: Record<string, unknown> };
    delete sinModo.contexto['modo'];
    expect(esLoteValido(sinModo)).toBe(false);
    expect(esContextoValido({ superficie: 'backoffice', plataforma: 'android', modo: 'app', pantalla: 'movil' })).toBe(false);
    expect(esContextoValido({ superficie: 'portal', plataforma: 'windows', modo: 'app', pantalla: 'movil' })).toBe(false);
    expect(esContextoValido({ superficie: 'portal', plataforma: 'android', modo: 'pwa', pantalla: 'movil' })).toBe(false);
    expect(esContextoValido({ superficie: 'portal', plataforma: 'android', modo: 'app', pantalla: 'reloj' })).toBe(false);
    expect(esContextoValido('portal')).toBe(false);
  });

  it('valida cada tipo con sus campos exactos y sus dominios', () => {
    const base = { ruta: '/reportar', ms_desde_carga: 10 } as const;
    expect(esEventoValido({ ...base, tipo: 'captura', paso: 'foto_tomada' })).toBe(true);
    expect(esEventoValido({ ...base, tipo: 'captura', paso: 'foto_borrosa' })).toBe(false);
    expect(esEventoValido({ ...base, tipo: 'error', codigo: 'ING-VAL-RUTA-AJENA' })).toBe(true);
    expect(esEventoValido({ ...base, tipo: 'error', codigo: 'ING' })).toBe(false);
    expect(esEventoValido({ ...base, tipo: 'error', codigo: 12 })).toBe(false);
    expect(esEventoValido({ ...base, tipo: 'vital', metrica: 'CLS', valor: 0.02 })).toBe(true);
    expect(esEventoValido({ ...base, tipo: 'vital', metrica: 'FID', valor: 10 })).toBe(false);
    expect(esEventoValido({ ...base, tipo: 'vital', metrica: 'LCP', valor: 600_001 })).toBe(false);
    expect(esEventoValido({ ...base, tipo: 'vital', metrica: 'LCP', valor: -1 })).toBe(false);
    expect(esEventoValido({ ...base, tipo: 'vital', metrica: 'LCP', valor: Number.NaN })).toBe(false);
    expect(esEventoValido({ ...base, tipo: 'accesibilidad', preferencia: 'lector_voz' })).toBe(true);
    expect(esEventoValido({ ...base, tipo: 'accesibilidad', preferencia: 'zoom' })).toBe(false);
    expect(esEventoValido({ ...base, tipo: 'verificacion', resultado: 'alterada' })).toBe(true);
    expect(esEventoValido({ ...base, tipo: 'verificacion', resultado: 'aprobado' })).toBe(false);
    expect(esEventoValido({ tipo: 'vista', ruta: '/', ms_desde_carga: -1 })).toBe(false);
    expect(esEventoValido({ tipo: 'vista', ruta: '/', ms_desde_carga: 1.5 })).toBe(false);
    expect(esEventoValido({ tipo: 'vista', ruta: '/', ms_desde_carga: 86_400_001 })).toBe(false);
    expect(esEventoValido({ tipo: 'vista', ruta: '/', ms_desde_carga: 86_400_000 })).toBe(true);
    expect(esEventoValido({ tipo: 'clic', ruta: '/', ms_desde_carga: 1 })).toBe(false);
    expect(esEventoValido({ tipo: 'vista', ms_desde_carga: 1 })).toBe(false);
    expect(esEventoValido([{ tipo: 'vista' }])).toBe(false);
    expect(esEventoValido('vista')).toBe(false);
  });

  it('M-01: el código de un error debe estar en la lista cerrada de la app, no solo tener la forma del contrato', () => {
    const base = { tipo: 'error', ruta: '/reportar', ms_desde_carga: 10 } as const;
    // Con la forma del contrato, pero con forma de placa o fuera de lo que la app emite: no se mide.
    for (const codigo of ['CAP-ABC123', 'ING-VAL-ABC123', 'ING-SRV-ABC12D', 'CON-ABC123', 'VER-ABC123', 'XYZ-ABC123', 'ING-OTRO', 'SES-FIN']) {
      expect(esEventoValido({ ...base, codigo }), codigo).toBe(false);
    }
    expect(esEventoValido({ ...base, codigo: 'CAP-FALLO' })).toBe(true);
    expect(esEventoValido({ ...base, codigo: 'ING-LIM-P0001' })).toBe(true);
  });

  it('visita_id es un UUID v4 en minúsculas y cliente_version empieza por qtpillo-pwa/', () => {
    expect(esVisitaIdValido(crypto.randomUUID())).toBe(true);
    expect(esVisitaIdValido('3f2b8c1e-5d4a-1b7e-9c2f-1a6d8e0b4c93')).toBe(false);
    expect(esVisitaIdValido(42)).toBe(false);
    expect(esVersionClienteValida('qtpillo-pwa/0.0.0')).toBe(true);
    expect(esVersionClienteValida('qtpillo-pwa/')).toBe(false);
    expect(esVersionClienteValida(`qtpillo-pwa/${'1'.repeat(29)}`)).toBe(false);
    expect(esVersionClienteValida(undefined)).toBe(false);
  });
});

/**
 * M-01 — la lista cerrada sale de los códigos que la app emite de verdad: los fijos de la preparación de la captura
 * y de `/verificar`, y los que arman los clasificadores reales de la ingesta (`rpc`, Storage y `api`) con SQLSTATE,
 * códigos de PostgREST y estados HTTP. Si un clasificador cambia de código, esta prueba lo nota.
 */
describe('esCodigoErrorPermitido (lista cerrada de códigos, M-01)', () => {
  it('acepta cada código fijo: SES-INI, los del CAPTCHA, los del aviso y los de /verificar', () => {
    const consentimiento = (['CON-RED', 'CON-SIN-AVISO', 'CON-HASH'] as const).map((c) => new ErrorConsentimiento(c).codigo);
    const verificacion = [new TypeError('Failed to fetch'), new Error('permiso')].map((e) => {
      const resultado = clasificarError(e, 'QTP-2026-000001', true);
      return 'codigo' in resultado ? resultado.codigo : undefined;
    });
    const fijos = ['SES-INI', ...Object.keys(MENSAJES_CAPTCHA), ...consentimiento, ...verificacion, 'VER-FORMA'];
    expect(new Set(fijos)).toEqual(CODIGOS_ERROR_FIJOS);
    for (const codigo of fijos) expect(esCodigoErrorPermitido(codigo), codigo).toBe(true);
  });

  it('acepta los códigos que arman los clasificadores de la ingesta, del almacenamiento y de la API', () => {
    const codigos = [
      clasificarErrorIngesta({ message: 'limite_ingesta: eje autor', code: 'P0001', details: '{"ventana_minutos": 60}' }),
      clasificarErrorIngesta({ message: 'aviso_legal_no_vigente', code: 'P0001' }),
      clasificarErrorIngesta({ message: 'consentimiento_invalido', code: 'P0001' }),
      clasificarErrorIngesta({ message: 'metadatos_incoherentes: via', code: 'P0001' }),
      clasificarErrorIngesta({ message: 'check', code: '23514', details: 'reportes_metadatos_captura_esquema' }),
      clasificarErrorIngesta({ message: 'sesion_requerida', code: 'P0001' }),
      clasificarErrorIngesta({ message: 'jwt', code: 'PGRST301' }),
      clasificarErrorIngesta({ message: 'permiso', code: '42501' }),
      clasificarErrorIngesta({ message: 'no autorizado', status: 401 }),
      clasificarErrorIngesta({ message: 'duplicado', code: '23505' }),
      clasificarErrorIngesta({ message: 'texto', code: '22P02' }),
      clasificarErrorIngesta({ message: 'evidencias_invalidas', code: 'P0001' }),
      clasificarErrorIngesta({ message: 'entidad', status: 422 }),
      clasificarErrorIngesta({ message: 'interno', code: 'XX000' }),
      clasificarErrorIngesta({ message: 'vacío', code: 'PGRST116' }),
      clasificarErrorIngesta({ message: 'cancelada', code: '57014' }),
      clasificarErrorIngesta({ message: 'no disponible', status: 503 }),
      clasificarErrorIngesta({ message: 'desconocido' }),
      clasificarErrorStorage({ status: 403, message: 'denegado' }),
      clasificarErrorStorage({ statusCode: '413', message: 'grande' }),
      clasificarErrorStorage({ status: 500, message: 'interno' }),
      clasificarErrorStorage({ message: 'desconocido' }),
      clasificarProblema(429, { code: 'limite_ingesta' }, '60', 0),
      clasificarProblema(422, { code: 'recibo_original_invalido' }),
      clasificarProblema(422, { code: 'metadatos_incoherentes' }),
      clasificarProblema(400, { code: 'contrato_invalido' }),
      clasificarProblema(413, null),
      clasificarProblema(409, { code: 'aviso_legal_no_vigente' }),
      clasificarProblemaOriginal(403, { code: 'ruta_ajena' }),
      clasificarProblemaOriginal(409, { code: 'original_ya_subido' }),
      clasificarProblemaOriginal(415, null),
      clasificarProblemaOriginal(502, { code: 'storage_no_disponible' }),
      clasificarProblemaOriginal(502, { code: 'auditoria_no_disponible' }),
      desdeErrorApi(new ErrorApi('sesion_ausente', 0)),
      desdeErrorApi(new ErrorApi('api_no_configurada', 0)),
      desdeErrorApi(new ErrorApi('respuesta_invalida', 200)),
      new ErrorIngesta('servidor', 'RECIBOS'),
      new ErrorIngesta('validacion', 'FOTO'),
      new ErrorIngesta('validacion', 'RUTA'),
      new ErrorIngesta('validacion', 'DUP'),
      new ErrorIngesta('servidor', 'VACIO'),
      new ErrorIngesta('limite', 'RPC'),
      new ErrorIngesta('red'),
    ].map((e) => e.codigo);
    expect(codigos).toContain('ING-VAL-RUTA-AJENA');
    expect(codigos).toContain('ING-SRV-STO500');
    for (const codigo of codigos) expect(esCodigoErrorPermitido(codigo), codigo).toBe(true);
  });

  it('rechaza lo que no es un código de la app: forma de placa, texto libre, detalles inventados y fuera de la forma del contrato', () => {
    for (const codigo of [
      'CAP-ABC123',
      'CAP-ABC12D',
      'ING-VAL-ABC123',
      'ING-SRV-ABC12D',
      'ING-CON-KXZ789',
      'ING-VAL-XX0001',
      'ING-SRV-9999',
      'ING-SRV-600',
      'ING-SRV-STO600',
      'ING-SRV-PGRST1',
      'ING-XYZ',
      'VER-ABC123',
      'SES-INI-ABC123',
      'ing-red',
      'No se pudo',
      '',
      null,
      42,
    ]) {
      expect(esCodigoErrorPermitido(codigo), String(codigo)).toBe(false);
    }
  });

  it('eventosVerificacion solo añade el error con un código de la lista', () => {
    expect(eventosVerificacion({ estado: 'error', codigo: 'VER-SRV' })).toEqual([
      { tipo: 'verificacion', resultado: 'error' },
      { tipo: 'error', codigo: 'VER-SRV' },
    ]);
    expect(eventosVerificacion({ estado: 'error', codigo: 'VER-ABC123' })).toEqual([{ tipo: 'verificacion', resultado: 'error' }]);
  });
});

describe('rutaMedida', () => {
  it('une la configuración de la raíz a la hoja: los parámetros quedan como :id y :expediente, nunca el valor', () => {
    expect(rutaMedida(ruta(''))).toBe('/');
    expect(rutaMedida(ruta('mis-reportes', '', ':id'))).toBe('/mis-reportes/:id');
    expect(rutaMedida(ruta('mis-reportes', '', ':id/comprobante'))).toBe('/mis-reportes/:id/comprobante');
    expect(rutaMedida(ruta('verificar', ':expediente'))).toBe('/verificar/:expediente');
    expect(rutaMedida(ruta('infracciones', 'pico-y-placa'))).toBe('/infracciones/pico-y-placa');
    expect(rutaMedida(ruta('privacidad', 'politica'))).toBe('/privacidad/politica');
    expect(rutaMedida(ruta('transparencia', ''))).toBe('/transparencia');
  });

  it('una ruta fuera de la lista es «otra»; las del personal y la ausencia de ruta no se miden', () => {
    expect(rutaMedida(ruta('ruta-nueva'))).toBe('otra');
    expect(rutaMedida(ruta('mis-reportes', ':id', 'editar'))).toBe('otra');
    expect(rutaMedida(ruta('backoffice', ':id'))).toBeNull();
    expect(rutaMedida(ruta('backoffice', 'metricas'))).toBeNull();
    expect(rutaMedida(ruta('entrar'))).toBeNull();
    expect(rutaMedida(ruta('autorizar-mcp'))).toBeNull();
    expect(rutaMedida(ruta('confirmar-decision'))).toBeNull();
    expect(rutaMedida({ routeConfig: null, firstChild: null })).toBeNull();
    expect(rutaMedida(null)).toBeNull();
    expect(rutaMedida(undefined)).toBeNull();
  });

  it('segmentosRuta omite los caminos vacíos y parte los compuestos', () => {
    expect(segmentosRuta(ruta('', 'a/b', '', 'c'))).toEqual(['a', 'b', 'c']);
    expect(segmentosRuta({ routeConfig: {}, firstChild: null })).toEqual([]);
    expect(segmentosRuta(null)).toEqual([]);
  });
});

describe('contexto de la visita', () => {
  it('plataforma por userAgentData.platform, sin mirar el User-Agent', () => {
    expect(plataformaDe('Android', 'Windows', 0)).toBe('android');
    expect(plataformaDe('iOS', '', 5)).toBe('ios');
    for (const p of ['Windows', 'macOS', 'Linux', 'Chrome OS', 'Chromium OS']) expect(plataformaDe(p, 'Android', 5)).toBe('escritorio');
    expect(plataformaDe('Unknown', 'Android', 5)).toBe('otra');
  });

  it('sin userAgentData, el User-Agent solo decide la categoría gruesa', () => {
    expect(plataformaDe(null, 'Mozilla/5.0 (Linux; Android 14; Pixel 8)', 5)).toBe('android');
    expect(plataformaDe(null, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5)).toBe('ios');
    expect(plataformaDe('', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe('ios');
    expect(plataformaDe(null, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0)).toBe('escritorio');
    expect(plataformaDe(null, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 0)).toBe('escritorio');
    expect(plataformaDe(null, 'Mozilla/5.0 (X11; Linux x86_64)', 0)).toBe('escritorio');
    expect(plataformaDe(null, 'Nintendo', 0)).toBe('otra');
  });

  it('pantalla por el ancho de la ventana', () => {
    expect(pantallaDe(320)).toBe('movil');
    expect(pantallaDe(767)).toBe('movil');
    expect(pantallaDe(768)).toBe('tableta');
    expect(pantallaDe(1023)).toBe('tableta');
    expect(pantallaDe(1024)).toBe('escritorio');
    expect(pantallaDe(Number.NaN)).toBe('movil');
  });

  it('contextoVisita arma los cuatro campos y marca app una ventana instalada', () => {
    const entorno: EntornoVisita = { superficie: 'portal', plataformaCliente: null, userAgent: 'Android', puntosTactiles: 5, instalada: true, ancho: 390 };
    expect(contextoVisita(entorno)).toEqual({ superficie: 'portal', plataforma: 'android', modo: 'app', pantalla: 'movil' });
    expect(contextoVisita({ ...entorno, superficie: 'todo', instalada: false, ancho: 1280, userAgent: 'Windows' })).toEqual({
      superficie: 'todo',
      plataforma: 'escritorio',
      modo: 'navegador',
      pantalla: 'escritorio',
    });
  });
});

describe('eventos y lote', () => {
  it('completarEvento añade la ruta y redondea el tiempo desde la carga, nunca negativo', () => {
    expect(completarEvento({ tipo: 'captura', paso: 'abrir' }, '/reportar', 5230.6)).toEqual({ tipo: 'captura', paso: 'abrir', ruta: '/reportar', ms_desde_carga: 5231 });
    expect(completarEvento({ tipo: 'vista' }, '/', -3)).toEqual({ tipo: 'vista', ruta: '/', ms_desde_carga: 0 });
  });

  it('los pasos de la captura y las preferencias se deduplican por visita; lo demás siempre cuenta', () => {
    expect(claveUnicaPorVisita({ tipo: 'captura', paso: 'foto_tomada' })).toBe('captura:foto_tomada');
    expect(claveUnicaPorVisita({ tipo: 'accesibilidad', preferencia: 'texto_grande' })).toBe('accesibilidad:texto_grande');
    expect(claveUnicaPorVisita({ tipo: 'vista' })).toBeNull();
    expect(claveUnicaPorVisita({ tipo: 'error', codigo: 'CAP-FALLO' })).toBeNull();
  });

  it('armarLote corta en 50 eventos y copia el contexto; el resultado cumple el contrato', () => {
    const eventos = Array.from({ length: 60 }, (_, i) => completarEvento({ tipo: 'vista' }, '/', i));
    const lote = armarLote(VALIDO.visita_id, 'qtpillo-pwa/0.0.0', VALIDO.contexto as ContextoVisita, eventos);
    expect(lote.eventos).toHaveLength(50);
    expect(lote.version).toBe(1);
    expect(lote.contexto).not.toBe(VALIDO.contexto);
    expect(esLoteValido(lote)).toBe(true);
  });

  it('eventoVital: milisegundos con un decimal, CLS con cuatro; fuera del contrato no hay evento', () => {
    expect(eventoVital('LCP', 1623.44)).toEqual({ tipo: 'vital', metrica: 'LCP', valor: 1623.4 });
    expect(eventoVital('CLS', 0.123456)).toEqual({ tipo: 'vital', metrica: 'CLS', valor: 0.1235 });
    expect(eventoVital('TTFB', 0)).toEqual({ tipo: 'vital', metrica: 'TTFB', valor: 0 });
    expect(eventoVital('FID', 10)).toBeNull();
    expect(eventoVital('INP', -1)).toBeNull();
    expect(eventoVital('INP', 600_001)).toBeNull();
    expect(eventoVital('FCP', Number.POSITIVE_INFINITY)).toBeNull();
  });

  it('eventosVerificacion: resultado según la cadena y código de la interfaz; sin consulta no hay evento', () => {
    expect(eventosVerificacion({ estado: 'valido', integra: true })).toEqual([{ tipo: 'verificacion', resultado: 'integra' }]);
    expect(eventosVerificacion({ estado: 'valido', integra: false })).toEqual([{ tipo: 'verificacion', resultado: 'alterada' }]);
    expect(eventosVerificacion({ estado: 'no_encontrado' })).toEqual([{ tipo: 'verificacion', resultado: 'no_encontrado' }]);
    expect(eventosVerificacion({ estado: 'sin_conexion', codigo: 'VER-RED' })).toEqual([
      { tipo: 'verificacion', resultado: 'error' },
      { tipo: 'error', codigo: 'VER-RED' },
    ]);
    expect(eventosVerificacion({ estado: 'respuesta_invalida', codigo: 'VER-FORMA' })[1]).toEqual({ tipo: 'error', codigo: 'VER-FORMA' });
    expect(eventosVerificacion({ estado: 'error' })).toEqual([{ tipo: 'verificacion', resultado: 'error' }]);
    expect(eventosVerificacion({ estado: 'error', codigo: 'texto libre' })).toEqual([{ tipo: 'verificacion', resultado: 'error' }]);
    expect(eventosVerificacion({ estado: 'formato_invalido' })).toEqual([]);
    expect(eventosVerificacion({ estado: 'sin_configurar' })).toEqual([]);
  });
});

describe('envío', () => {
  const JWT_ANON = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.firma_sintetica-1';

  it('una clave publishable va solo en apikey; la anon heredada (JWT) también como Bearer', () => {
    expect(esClaveJwt('sb_publishable_sintetica123')).toBe(false);
    expect(esClaveJwt(JWT_ANON)).toBe(true);
    expect(cabecerasMedicion('sb_publishable_sintetica123')).toEqual({ apikey: 'sb_publishable_sintetica123', 'Content-Type': 'application/json' });
    expect(cabecerasMedicion(JWT_ANON)).toEqual({ apikey: JWT_ANON, Authorization: `Bearer ${JWT_ANON}`, 'Content-Type': 'application/json' });
  });

  it('urlRegistro apunta a la RPC y recorta barras; sin URL no hay envío', () => {
    expect(urlRegistro(' https://sintetico.supabase.co/ ')).toBe('https://sintetico.supabase.co/rest/v1/rpc/registrar_eventos_uso');
    expect(urlRegistro('')).toBeNull();
  });
});
