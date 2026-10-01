import { evaluarDigito, type CiudadPicoPlaca, type ReglaPicoPlaca, type ResultadoPicoPlaca } from './picoplaca';
import {
  CLAVES_RECORDATORIO,
  esRecordatorioValido,
  horaCorta,
  leerRecordatorio,
  mensajeRecordatorio,
  mismoRecordatorio,
  normalizarRecordatorio,
  recordatorioDesdeConsulta,
  serializarRecordatorio,
  tipoLegible,
  type RecordatorioDigito,
} from './recordatorio.logica';

/** S8 / S9 (DA-41) — solo un dígito, su posición, el tipo y la ciudad; fallo cerrado al leer; textos sin placa. */

const MEDELLIN: CiudadPicoPlaca = { codigo_dane: '05001', nombre: 'Medellín', timezone: 'America/Bogota' };
const regla = (parcial: Partial<ReglaPicoPlaca>): ReglaPicoPlaca => ({
  ciudad_id: '05001',
  tipo_vehiculo: 'carro',
  vigente_desde: '2026-08-03',
  vigente_hasta: '2026-12-31',
  dia_semana: 1,
  posicion_digito: 'ultimo',
  digitos: [1, 7],
  hora_inicio: '05:00:00',
  hora_fin: '20:00:00',
  aplica_dias_no_habiles: false,
  exenciones: [],
  fuente_normativa: 'Sintética',
  verificado: false,
  aplica: true,
  ...parcial,
});
const REGLAS = [regla({}), regla({ tipo_vehiculo: 'moto', posicion_digito: 'primero' })];
const VALIDO: RecordatorioDigito = { digito: 7, posicion: 'ultimo', tipo_vehiculo: 'carro', ciudad: '05001' };

describe('recordatorio.logica — validación y almacenamiento', () => {
  it('acepta solo las 4 claves con valores del enum', () => {
    expect(esRecordatorioValido(VALIDO)).toBe(true);
    expect(CLAVES_RECORDATORIO).toEqual(['digito', 'posicion', 'tipo_vehiculo', 'ciudad']);
  });

  it.each([
    ['nulo', null],
    ['texto', 'ABC127'],
    ['arreglo', [7]],
    ['con placa', { ...VALIDO, placa: 'ABC127' }],
    ['sin ciudad', { digito: 7, posicion: 'ultimo', tipo_vehiculo: 'carro' }],
    ['clave cambiada', { digito: 7, posicion: 'ultimo', tipo_vehiculo: 'carro', ciudad_id: '05001' }],
    ['dígito 10', { ...VALIDO, digito: 10 }],
    ['dígito -1', { ...VALIDO, digito: -1 }],
    ['dígito decimal', { ...VALIDO, digito: 1.5 }],
    ['dígito texto', { ...VALIDO, digito: '7' }],
    ['posición inventada', { ...VALIDO, posicion: 'segundo' }],
    ['posición número', { ...VALIDO, posicion: 1 }],
    ['tipo inventado', { ...VALIDO, tipo_vehiculo: 'avion' }],
    ['tipo número', { ...VALIDO, tipo_vehiculo: 3 }],
    ['bicicleta', { ...VALIDO, tipo_vehiculo: 'bicicleta' }],
    ['ciudad no DANE', { ...VALIDO, ciudad: 'Medellín' }],
    ['ciudad número', { ...VALIDO, ciudad: 5001 }],
  ])('rechaza %s', (_nombre, valor) => {
    expect(esRecordatorioValido(valor)).toBe(false);
  });

  it('JSON inválido, vacío o fuera de forma → null; válido → copia con 4 claves', () => {
    expect(leerRecordatorio(null)).toBeNull();
    expect(leerRecordatorio('')).toBeNull();
    expect(leerRecordatorio('{no-es-json')).toBeNull();
    expect(leerRecordatorio(JSON.stringify({ ...VALIDO, placa: 'ABC127' }))).toBeNull();
    expect(leerRecordatorio(JSON.stringify(VALIDO))).toEqual(VALIDO);
  });

  it('serializa exactamente las 4 claves en orden fijo', () => {
    const conExtra = { ...VALIDO, placa: 'ABC127' } as unknown as RecordatorioDigito;
    expect(serializarRecordatorio(conExtra)).toBe('{"digito":7,"posicion":"ultimo","tipo_vehiculo":"carro","ciudad":"05001"}');
    expect(Object.keys(normalizarRecordatorio(conExtra))).toEqual([...CLAVES_RECORDATORIO]);
  });

  it('compara recordatorios por sus 4 claves', () => {
    expect(mismoRecordatorio(VALIDO, { ...VALIDO })).toBe(true);
    expect(mismoRecordatorio(VALIDO, { ...VALIDO, digito: 3 })).toBe(false);
    expect(mismoRecordatorio(null, null)).toBe(true);
    expect(mismoRecordatorio(VALIDO, null)).toBe(false);
  });
});

describe('recordatorio.logica — qué se ofrece recordar', () => {
  const consulta = { placa: 'abc-127', tipoVehiculo: 'carro' as const, ciudad: MEDELLIN, reglas: REGLAS, fecha: '2026-09-14' };

  it('toma el dígito de la posición que usa la regla de la ciudad y nunca la placa', () => {
    const r = recordatorioDesdeConsulta(consulta);
    expect(r).toEqual(VALIDO);
    expect(JSON.stringify(r)).not.toContain('ABC');
    expect(recordatorioDesdeConsulta({ ...consulta, placa: 'QXT37D', tipoVehiculo: 'moto' })).toEqual({
      digito: 3,
      posicion: 'primero',
      tipo_vehiculo: 'moto',
      ciudad: '05001',
    });
  });

  it('fuera de vigencia usa la regla más reciente del tipo', () => {
    const reglas = [regla({ vigente_desde: '2025-01-01', vigente_hasta: '2025-06-30', posicion_digito: 'primero' }), regla({ vigente_desde: '2025-07-01', vigente_hasta: '2025-12-31' })];
    expect(recordatorioDesdeConsulta({ ...consulta, reglas, fecha: '2027-01-10' })?.posicion).toBe('ultimo');
  });

  it('placa inválida o tipo sin reglas → null', () => {
    expect(recordatorioDesdeConsulta({ ...consulta, placa: 'AB12' })).toBeNull();
    expect(recordatorioDesdeConsulta({ ...consulta, tipoVehiculo: 'taxi' })).toBeNull();
    expect(recordatorioDesdeConsulta({ ...consulta, tipoVehiculo: 'bicicleta' })).toBeNull();
  });
});

describe('recordatorio.logica — mensajes de la portada (S9)', () => {
  const evaluar = (fechaHora: string, digito = 7, diasNoHabiles: Parameters<typeof evaluarDigito>[0]['diasNoHabiles'] = []) =>
    evaluarDigito({ digito, posicion: 'ultimo', tipoVehiculo: 'carro', fechaHora, ciudad: MEDELLIN, reglas: REGLAS, diasNoHabiles });

  it('aplica y fuera de horario dicen el dígito y la franja, sin placa', () => {
    const aplica = mensajeRecordatorio('listo', evaluar('2026-09-14T08:00'), VALIDO, 'Medellín');
    expect(aplica).toEqual({ tono: 'restringe', titulo: 'Hoy tu dígito 7 tiene pico y placa de 5:00 a 20:00', detalle: 'La restricción está vigente ahora en Medellín.' });
    const fuera = mensajeRecordatorio('listo', evaluar('2026-09-14T21:00'), VALIDO, 'Medellín');
    expect(fuera.tono).toBe('hoy');
    expect(fuera.titulo).toBe('Hoy tu dígito 7 tiene pico y placa de 5:00 a 20:00');
  });

  it('libre por dígito, por día y por festivo', () => {
    expect(mensajeRecordatorio('listo', evaluar('2026-09-14T08:00', 3), { ...VALIDO, digito: 3 }, 'Medellín')).toMatchObject({ tono: 'libre', titulo: 'Hoy no tienes pico y placa' });
    expect(mensajeRecordatorio('listo', evaluar('2026-09-15T08:00'), VALIDO, 'Medellín').tono).toBe('libre');
    const festivo = evaluar('2026-09-14T08:00', 7, [{ fecha: '2026-09-14', ciudad_id: null, descripcion: 'Festivo sintético', fuente_normativa: 'x', verificado: true }]);
    expect(mensajeRecordatorio('listo', festivo, VALIDO, 'Medellín')).toEqual({
      tono: 'libre',
      titulo: 'Hoy no tienes pico y placa: es festivo',
      detalle: 'Festivo sintético. La restricción no aplica.',
    });
    const sinDescripcion = { ...festivo, diaNoHabil: undefined } as ResultadoPicoPlaca;
    expect(mensajeRecordatorio('listo', sinDescripcion, VALIDO, 'Medellín').detalle).toBe('La restricción no aplica.');
  });

  it('sin catálogo → sin conexión; cargando → neutro; sin regla → neutro', () => {
    for (const estado of ['sin_conexion', 'error', 'sin_configurar'] as const) {
      expect(mensajeRecordatorio(estado, null, VALIDO, '')).toMatchObject({ tono: 'neutral', titulo: 'Sin conexión para consultar' });
    }
    expect(mensajeRecordatorio('cargando', null, VALIDO, '').titulo).toMatch(/Consultando/);
    expect(mensajeRecordatorio('inicial', null, VALIDO, '').tono).toBe('neutral');
    expect(mensajeRecordatorio('listo', null, VALIDO, 'Medellín').titulo).toBe('No encontramos una regla vigente para hoy');
    expect(mensajeRecordatorio('listo', evaluar('2027-02-01T08:00'), VALIDO, 'Medellín').tono).toBe('neutral');
  });

  it('formatos auxiliares', () => {
    expect(horaCorta('07:30:00')).toBe('7:30');
    expect(horaCorta('20')).toBe('20:00');
    expect(tipoLegible('camion')).toBe('camión');
  });
});
