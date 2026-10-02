import fichaEjemplo from '@contratos/examples/ficha_integrada.v1.valido.json';
import type { FichaIntegradaV1, Simit, Vehiculo } from '@contratos/generated/ts/ficha_integrada.v1';

import { ErrorApi } from '../../../compartido/clientes/api-custodia.logica';
import { propuesta } from './expediente.fixtures';
import {
  ErrorContratoFicha,
  FICHA_CARGANDO,
  FICHA_NO_CONFIGURADA,
  codigoInfraccionExpediente,
  comparendosPendientes,
  diaEnBogota,
  estadoDeError,
  estadoDeFicha,
  fichaDe,
  filasComparendos,
  filasFuentes,
  filasPropietario,
  formatearDia,
  formatearDocumento,
  formatearPesos,
  lineaLicencia,
  lineaLimitaciones,
  lineaRegistro,
  lineaRtm,
  lineaSimit,
  lineaSoat,
  nombrePropio,
  motivoSinSeccion,
  reincidencia,
  resumenRegistros,
  rutaFichaIntegrada,
  tarjetasRegistro,
  tonoDe,
  traducirErrorFicha,
  type EstadoFicha,
} from './ficha-integrada.logica';

/** DA-96 — derivaciones puras de la ficha integrada (RUNT y SIMIT): estados, formatos, tarjetas y reincidencia. */

const REPORTE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const base = (): FichaIntegradaV1 => structuredClone({ ...(fichaEjemplo.value as FichaIntegradaV1), reporte_id: REPORTE });
const vehiculo = (): Vehiculo => {
  const v = base().vehiculo;
  if (!v) throw new Error('fixture');
  return v;
};
const simit = (parcial: Partial<Simit> = {}): Simit => {
  const s = base().simit;
  if (!s) throw new Error('fixture');
  return { ...s, ...parcial };
};
const comparendo = (codigo: string, fecha: string, estado: Simit['comparendos'][number]['estado'] = 'pendiente', numero = `N-${codigo}-${fecha}`) => ({
  numero,
  fecha,
  codigo,
  descripcion: `Comparendo sintético ${codigo}`,
  ciudad: 'Medellín',
  estado,
  valor: 604100,
});
/** Espacios duros de Intl → espacio normal, para comparar el texto. */
const plano = (texto: string) => texto.replace(/\u00a0|\u202f/g, ' ');

describe('ruta y errores de la ficha integrada', () => {
  it('ruta con el uuid en minúsculas; un id que no es uuid nunca se interpola', () => {
    expect(rutaFichaIntegrada(REPORTE.toUpperCase())).toBe(`/v1/reportes/${REPORTE}/ficha-integrada`);
    expect(() => rutaFichaIntegrada('../otra')).toThrow(ErrorApi);
  });

  it.each([
    [new ErrorApi('api_no_configurada', 0), 'FICHA-SIN-API'],
    [new ErrorApi('red', 0), 'FICHA-RED'],
    [new ErrorApi('sesion_ausente', 401), 'FICHA-SESION'],
    [new ErrorApi('', 401), 'FICHA-SESION'],
    [new ErrorApi('acceso_denegado', 403), 'FICHA-ACCESO'],
    [new ErrorApi('', 403), 'FICHA-ACCESO'],
    [new ErrorApi('reporte_no_encontrado', 404), 'FICHA-SIN-REPORTE'],
    [new ErrorApi('', 429), 'FICHA-LIMITE'],
    [new ErrorApi('', 503), 'FICHA-SERVIDOR'],
    [new ErrorApi('respuesta_invalida', 200), 'FICHA-CONTRATO'],
    [new ErrorContratoFicha(), 'FICHA-CONTRATO'],
    [new ErrorApi('otro', 418), 'FICHA-DESC'],
    [new Error('cualquiera'), 'FICHA-DESC'],
  ] as const)('%s → %s', (error, codigo) => {
    const t = traducirErrorFicha(error);
    expect(t.codigo).toBe(codigo);
    expect(t.mensaje.length).toBeGreaterThan(10);
  });

  it('estados: consultada → lista, sin_placa → sin_placa, sin API → no_configurada, otro error → error con su código', () => {
    const ficha = base();
    expect(estadoDeFicha(ficha)).toEqual({ estado: 'lista', ficha });
    const sinPlaca = { ...ficha, estado: 'sin_placa' as const };
    expect(estadoDeFicha(sinPlaca)).toEqual({ estado: 'sin_placa', ficha: sinPlaca });
    expect(estadoDeError(new ErrorApi('api_no_configurada', 0))).toBe(FICHA_NO_CONFIGURADA);
    expect(estadoDeError(new ErrorApi('', 500))).toEqual({ estado: 'error', codigo: 'FICHA-SERVIDOR', mensaje: expect.any(String) });
    expect(fichaDe(FICHA_CARGANDO)).toBeNull();
    expect(fichaDe({ estado: 'lista', ficha })).toBe(ficha);
  });
});

describe('formatos es-CO', () => {
  it('pesos sin decimales, días AAAA-MM-DD sin zona, documento con puntos y día de Bogotá de un instante', () => {
    expect(plano(formatearPesos(711750))).toBe('$ 711.750');
    expect(plano(formatearPesos(0))).toBe('$ 0');
    expect(formatearPesos(Number.NaN)).toBe('—');
    expect(formatearDia('2027-03-15')).toBe('15/03/2027');
    expect(formatearDia('2027-3-15')).toBe('—');
    expect(formatearDia(null)).toBe('—');
    expect(formatearDocumento({ tipo: 'CC', numero: '1036654821' })).toBe('CC 1.036.654.821');
    expect(formatearDocumento({ tipo: 'NIT', numero: '900123456-7' })).toBe('NIT 900123456-7');
    expect(formatearDocumento({ tipo: 'PA', numero: 'AB12345' })).toBe('PA AB12345');
    // 03:00 UTC del 15 = 22:00 del 14 en Bogotá.
    expect(diaEnBogota('2026-09-15T03:00:00Z')).toBe('2026-09-14');
    expect(diaEnBogota('no')).toBeNull();
  });
});

describe('líneas de las tarjetas', () => {
  it('registro: estado y vehículo con tono (activo ok, inactivo aviso, cancelado alarma)', () => {
    const v = vehiculo();
    expect(lineaRegistro(v)).toMatchObject({ valor: 'Activo · Renault Duster', tono: 'ok' });
    expect(nombrePropio('MERCEDES-BENZ CLASE A')).toBe('Mercedes-Benz Clase A');
    expect(lineaRegistro({ ...v, registro: { ...v.registro, estado: 'inactivo' } }).tono).toBe('aviso');
    expect(lineaRegistro({ ...v, registro: { ...v.registro, estado: 'cancelado' } })).toMatchObject({ valor: expect.stringMatching(/^Cancelado/), tono: 'alarma' });
  });

  it('SOAT vigente, vencido y sin registro; el texto dice el estado (nunca solo color)', () => {
    const s = vehiculo().soat;
    expect(lineaSoat(s)).toMatchObject({ rotulo: 'SOAT', valor: 'Vigente hasta 15/03/2027', tono: 'ok' });
    expect(lineaSoat({ ...s, estado: 'vencido', vigente_hasta: '2026-03-15' })).toMatchObject({ valor: 'Vencido el 15/03/2026', tono: 'alarma' });
    expect(lineaSoat({ ...s, estado: 'sin_registro', vigente_hasta: null })).toMatchObject({ valor: 'Sin registro', tono: 'alarma' });
  });

  it('RTM: no exigible hasta su primera fecha, vigente, vencida y sin registro, con rótulo accesible completo', () => {
    const r = vehiculo().rtm;
    expect(lineaRtm(r)).toMatchObject({ rotulo: 'RTM', rotuloAccesible: 'Revisión técnico-mecánica', valor: 'No exigible hasta 15/03/2027', tono: 'ok' });
    expect(lineaRtm({ ...r, estado: 'no_exigible', primera_exigible: null }).valor).toBe('No exigible todavía');
    expect(lineaRtm({ ...r, estado: 'vigente', vigente_hasta: '2027-05-12' })).toMatchObject({ valor: 'Vigente hasta 12/05/2027', tono: 'ok' });
    expect(lineaRtm({ ...r, estado: 'vencida', vigente_hasta: '2026-01-02' })).toMatchObject({ valor: 'Vencida el 02/01/2026', tono: 'alarma' });
    expect(lineaRtm({ ...r, estado: 'sin_registro' })).toMatchObject({ valor: 'Sin registro', tono: 'aviso' });
  });

  it('limitaciones en una línea: ninguna, una con su entidad y varias con sus tipos; el embargo es alarma', () => {
    expect(lineaLimitaciones([])).toMatchObject({ valor: 'Sin limitaciones', tono: 'ok' });
    expect(lineaLimitaciones(vehiculo().registro.limitaciones)).toMatchObject({ valor: 'Prenda · Banco de demostración S.A.', tono: 'aviso' });
    const dos = [
      { tipo: 'prenda' as const, entidad: 'Banco A', desde: '2022-01-01' },
      { tipo: 'embargo' as const, entidad: 'Juzgado B', desde: '2025-01-01' },
    ];
    expect(lineaLimitaciones(dos)).toMatchObject({ valor: 'Prenda y embargo · 2 limitaciones', tono: 'alarma' });
  });

  it('licencia: estado y categorías; SIMIT: paz y salvo, pendientes con el total de la fuente y cobro coactivo como alarma', () => {
    const l = base().licencia;
    if (!l) throw new Error('fixture');
    expect(lineaLicencia(l)).toMatchObject({ valor: 'Vigente · B1', tono: 'ok' });
    expect(lineaLicencia({ ...l, estado: 'suspendida' }).tono).toBe('alarma');
    expect(lineaLicencia({ ...l, estado: 'vencida' }).tono).toBe('aviso');
    expect(lineaSimit(simit({ paz_y_salvo: true, total_pendiente: 0, comparendos: [] }))).toMatchObject({ valor: 'Paz y salvo', tono: 'ok' });
    const una = lineaSimit(simit());
    expect(plano(una.valor)).toBe('1 pendiente · $ 711.750');
    expect(una.tono).toBe('aviso');
    const coactivo = lineaSimit(simit({ acuerdos_pago: 1, total_pendiente: 1208200, comparendos: [comparendo('C.02', '2026-01-01', 'cobro_coactivo'), comparendo('B.03', '2026-02-01')] }));
    expect(plano(coactivo.valor)).toBe('2 pendientes · $ 1.208.200 · 1 acuerdo de pago');
    expect(coactivo.tono).toBe('alarma');
    expect(comparendosPendientes(simit()).map((c) => c.codigo)).toEqual(['C.02']);
  });

  it('tono de la tarjeta: el más grave; todo ok → ok; nada → null', () => {
    const v = vehiculo();
    expect(tonoDe([lineaRegistro(v), lineaSoat(v.soat)])).toBe('ok');
    expect(tonoDe([lineaRegistro(v), lineaLimitaciones(v.registro.limitaciones)])).toBe('aviso');
    expect(tonoDe([lineaSoat({ ...v.soat, estado: 'vencido' }), lineaLimitaciones(v.registro.limitaciones)])).toBe('alarma');
    expect(tonoDe([])).toBeNull();
  });
});

describe('reincidencia', () => {
  const RECIBIDO = '2026-09-14T15:00:00Z';

  it('mismo código dentro de los 12 meses anteriores a la recepción, del más reciente al más antiguo', () => {
    const s = simit({ comparendos: [comparendo('C.02', '2025-12-01', 'pagado'), comparendo('C.14', '2026-01-10'), comparendo('C.02', '2026-05-08')] });
    const r = reincidencia(s, 'C.02', RECIBIDO);
    expect(r?.codigo).toBe('C.02');
    expect(r?.comparendos.map((c) => c.fecha)).toEqual(['2026-05-08', '2025-12-01']);
  });

  it('bordes: justo un año antes cuenta; antes de eso o después del hecho no; otro código o sin código → null', () => {
    const s = simit({ comparendos: [comparendo('C.02', '2025-09-14'), comparendo('C.02', '2025-09-13'), comparendo('C.02', '2026-09-20')] });
    expect(reincidencia(s, 'C.02', RECIBIDO)?.comparendos.map((c) => c.fecha)).toEqual(['2025-09-14']);
    expect(reincidencia(s, 'c.02', RECIBIDO)?.codigo).toBe('C.02');
    expect(reincidencia(s, 'C.14', RECIBIDO)).toBeNull();
    expect(reincidencia(s, null, RECIBIDO)).toBeNull();
    expect(reincidencia(null, 'C.02', RECIBIDO)).toBeNull();
    expect(reincidencia(s, 'C.02', null)).toBeNull();
  });

  it('el código del expediente: el confirmado por la persona y, si no, el de la propuesta preferida', () => {
    expect(codigoInfraccionExpediente([propuesta({ codigo: 'C.02' })])).toBe('C.02');
    expect(codigoInfraccionExpediente([propuesta({ codigo: 'C.02' }), propuesta({ id: 'h', fuente: 'humano', codigo: 'C.03', confianza: 1 })])).toBe('C.03');
    expect(codigoInfraccionExpediente([])).toBeNull();
  });
});

describe('tarjetas «Registro RUNT» y «Propietario y SIMIT»', () => {
  const contexto = { codigoInfraccion: 'C.02', recibidoEn: '2026-09-14T15:00:00Z' };

  it('lista: las cuatro líneas del RUNT y las del propietario con la reincidencia; distintivo «Simulado»', () => {
    const [runt, propietario] = tarjetasRegistro({ estado: 'lista', ficha: base() }, contexto);
    expect(runt.titulo).toBe('Registro RUNT');
    expect(runt.lineas.map((l) => l.clave)).toEqual(['registro', 'soat', 'rtm', 'limitaciones']);
    expect(runt.tono).toBe('aviso');
    expect(runt.simulado).toBe(true);
    expect(propietario.titulo).toBe('Propietario y SIMIT');
    expect(propietario.lineas.map((l) => l.clave)).toEqual(['propietario', 'licencia', 'simit', 'reincidencia']);
    expect(propietario.lineas[0]).toMatchObject({ valor: 'Laura Marcela Gómez Restrepo', descripcion: 'CC 1.036.654.821' });
    expect(propietario.lineas[3]?.valor).toBe('C.02 el 08/05/2026');
    expect(propietario.reintentable).toBe(false);
    // Sin reincidencia con otro código.
    expect(tarjetasRegistro({ estado: 'lista', ficha: base() }, { ...contexto, codigoInfraccion: 'C.24' })[1].lineas.map((l) => l.clave)).not.toContain('reincidencia');
  });

  it('secciones vacías: el RUNT sin registro de la placa avisa sin reintento; si no respondió, se puede reintentar; persona jurídica sin licencia', () => {
    const sinRegistro = { ...base(), vehiculo: null, fuentes: base().fuentes.map((f) => (f.sistema === 'runt_vehiculos' ? { ...f, estado: 'sin_resultado' as const } : f)) };
    const [runt] = tarjetasRegistro({ estado: 'lista', ficha: sinRegistro }, contexto);
    expect(runt).toMatchObject({ lineas: [], tono: 'aviso', reintentable: false });
    expect(runt.mensaje).toContain('revisa la lectura de la placa');
    const caida = { ...base(), vehiculo: null, fuentes: base().fuentes.map((f) => (f.sistema === 'runt_vehiculos' ? { ...f, estado: 'no_disponible' as const } : f)) };
    expect(tarjetasRegistro({ estado: 'lista', ficha: caida }, contexto)[0]).toMatchObject({ reintentable: true, mensaje: 'El RUNT de vehículos no respondió.' });
    const p = base().propietario;
    if (!p) throw new Error('fixture');
    const juridica = { ...base(), propietario: { ...p, tipo_persona: 'juridica' as const, documento: { tipo: 'NIT' as const, numero: '900123456-7' } }, licencia: null };
    expect(tarjetasRegistro({ estado: 'lista', ficha: juridica }, contexto)[1].lineas.find((l) => l.clave === 'licencia')?.valor).toBe('No aplica (persona jurídica)');
    const sinSimit = { ...base(), simit: null, fuentes: base().fuentes.map((f) => (f.sistema === 'simit' ? { ...f, estado: 'no_disponible' as const } : f)) };
    expect(tarjetasRegistro({ estado: 'lista', ficha: sinSimit }, contexto)[1].lineas.find((l) => l.clave === 'simit')?.valor).toBe('No disponible');
    expect(motivoSinSeccion('sin_resultado', 'runt_personas')).toBe('RUNT · personas: sin registro para esta placa');
  });

  it.each<[EstadoFicha, string, boolean, string | null]>([
    [FICHA_CARGANDO, '', false, null],
    [FICHA_NO_CONFIGURADA, 'Este entorno no tiene configurada la API', false, 'FICHA-SIN-API'],
    [{ estado: 'error', codigo: 'FICHA-RED', mensaje: 'Sin conexión' }, 'Sin conexión', true, 'FICHA-RED'],
    [{ estado: 'sin_placa', ficha: { ...base(), estado: 'sin_placa', placa: null, fuentes: [], vehiculo: null, propietario: null, licencia: null, simit: null } }, 'Sin placa legible: no se consultan los registros', false, null],
  ])('estado %#: las dos tarjetas dicen lo mismo', (estado, mensaje, reintentable, codigo) => {
    const tarjetas = tarjetasRegistro(estado, contexto);
    expect(tarjetas.map((t) => t.tipo)).toEqual(['runt', 'propietario']);
    for (const t of tarjetas) {
      expect(t.estado).toBe(estado.estado);
      expect(t.lineas).toEqual([]);
      expect(t.mensaje).toContain(mensaje);
      expect(t.reintentable).toBe(reintentable);
      expect(t.codigo).toBe(codigo);
    }
  });
});

describe('resumen y detalle del apartado', () => {
  it('resumen de una línea para cada estado', () => {
    expect(resumenRegistros(FICHA_CARGANDO)).toBe('Consultando RUNT y SIMIT…');
    expect(resumenRegistros(FICHA_NO_CONFIGURADA)).toBe('API de registros no configurada (FICHA-SIN-API)');
    expect(resumenRegistros({ estado: 'error', codigo: 'FICHA-RED', mensaje: 'x' })).toBe('Registros no disponibles (FICHA-RED)');
    expect(resumenRegistros({ estado: 'lista', ficha: base() })).toBe('Datos simulados · registro activo · SOAT vigente · RTM no exigible · 1 comparendo pendiente');
    expect(resumenRegistros({ estado: 'lista', ficha: { ...base(), simulado: false, simit: simit({ paz_y_salvo: true }) } })).toBe(
      'Datos de RUNT y SIMIT · registro activo · SOAT vigente · RTM no exigible · SIMIT a paz y salvo',
    );
  });

  it('el propietario completo para el personal, comparendos del más reciente con la reincidencia marcada y fuentes con su resultado', () => {
    const f = base();
    if (!f.propietario || !f.simit) throw new Error('fixture');
    expect(filasPropietario(f.propietario).map((x) => x.rotulo)).toEqual(['Nombre', 'Tipo de persona', 'Documento', 'Municipio', 'Dirección', 'Teléfono', 'Correo', 'Propietario desde']);
    expect(filasPropietario(f.propietario).find((x) => x.rotulo === 'Documento')?.valor).toBe('Cédula de ciudadanía · CC 1.036.654.821');
    const r = reincidencia(f.simit, 'C.14', '2026-09-14T15:00:00Z');
    const filas = filasComparendos(f.simit, r);
    expect(filas.map((x) => [x.codigo, x.estado, x.reincide])).toEqual([
      ['C.02', 'Pendiente', false],
      ['C.14', 'Pagado', true],
    ]);
    expect(plano(filas[0]?.valor ?? '')).toBe('$ 711.750');
    expect(filasFuentes(f).map((x) => `${x.sistema}|${x.modo}|${x.resultado}`)).toEqual([
      'RUNT · vehículos|Simulado|Respondió',
      'RUNT · personas|Simulado|Respondió',
      'RUNT · licencias de conducción|Simulado|Respondió',
      'SIMIT · comparendos|Simulado|Respondió',
    ]);
  });
});
