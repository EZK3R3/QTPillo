import {
  evaluarDigito,
  evaluarPicoPlaca,
  extraerDigito,
  fechaDelDiaEnSemana,
  momentoEnZona,
  normalizarPlaca,
  placaValidaPara,
  semanaDePicoPlaca,
  type CiudadPicoPlaca,
  type DiaNoHabil,
  type EntradaPicoPlaca,
  type MotivoPicoPlaca,
  type ReglaPicoPlaca,
  type TipoVehiculo,
} from './picoplaca';

// ── Fixture real: las 10 filas de supabase/migrations/…_21_datos_ciudades_pico_placa.sql ────────────
const FUENTE_21 = 'PENDIENTE: decreto AMVA/Secretaría de Movilidad de Medellín 2026-II (no usar prensa)';
const filaReal = (tipo: TipoVehiculo, pos: 'ultimo' | 'primero', dia: number, digitos: number[]): ReglaPicoPlaca => ({
  ciudad_id: '05001',
  tipo_vehiculo: tipo,
  vigente_desde: '2026-08-03',
  vigente_hasta: '2026-12-31',
  dia_semana: dia,
  posicion_digito: pos,
  digitos,
  hora_inicio: '05:00:00',
  hora_fin: '20:00:00',
  aplica_dias_no_habiles: false,
  exenciones: ['electrico', 'hibrido'],
  fuente_normativa: FUENTE_21,
  verificado: false,
  aplica: true,
});
const REGLAS_REALES: ReglaPicoPlaca[] = [
  filaReal('carro', 'ultimo', 1, [1, 7]),
  filaReal('carro', 'ultimo', 2, [0, 3]),
  filaReal('carro', 'ultimo', 3, [4, 6]),
  filaReal('carro', 'ultimo', 4, [5, 9]),
  filaReal('carro', 'ultimo', 5, [2, 8]),
  filaReal('moto', 'primero', 1, [1, 7]),
  filaReal('moto', 'primero', 2, [0, 3]),
  filaReal('moto', 'primero', 3, [4, 6]),
  filaReal('moto', 'primero', 4, [5, 9]),
  filaReal('moto', 'primero', 5, [2, 8]),
];
/** Subconjunto real de los festivos nacionales 2026 del lote 21 (uno verificado y uno PENDIENTE). */
const FESTIVOS_REALES: DiaNoHabil[] = [
  { fecha: '2026-10-12', ciudad_id: null, descripcion: 'Día de la Raza (trasladado)', fuente_normativa: 'Ley 51/1983', verificado: true },
  {
    fecha: '2026-06-08',
    ciudad_id: null,
    descripcion: 'Corpus Christi (trasladado)',
    fuente_normativa: 'PENDIENTE: fecha por cálculo litúrgico, sin norma que la fije (verificar contra calendario oficial)',
    verificado: false,
  },
];
const MEDELLIN: CiudadPicoPlaca = { codigo_dane: '05001', nombre: 'Medellín', timezone: 'America/Bogota' };

const consultar = (parcial: Partial<EntradaPicoPlaca>) =>
  evaluarPicoPlaca({
    placa: 'ABC127',
    tipoVehiculo: 'carro',
    fechaHora: '2026-09-14T08:00', // lunes
    ciudad: MEDELLIN,
    reglas: REGLAS_REALES,
    diasNoHabiles: FESTIVOS_REALES,
    ...parcial,
  });

describe('normalización y formato de placa', () => {
  it('pasa a mayúsculas y quita espacios y guiones', () => {
    expect(normalizarPlaca(' abc-12 3 ')).toBe('ABC123');
    expect(normalizarPlaca('')).toBe('');
  });

  it('carro AAA123, moto AAA12A, bicicleta sin placa', () => {
    expect(placaValidaPara('ABC123', 'carro')).toBe(true);
    expect(placaValidaPara('ABC12D', 'carro')).toBe(false);
    expect(placaValidaPara('ABC12D', 'moto')).toBe(true);
    expect(placaValidaPara('ABC123', 'moto')).toBe(false);
    expect(placaValidaPara('ABC123', 'otro')).toBe(true);
    expect(placaValidaPara('ABC12D', 'otro')).toBe(true);
    expect(placaValidaPara('ABC123', 'bicicleta')).toBe(false);
  });

  it('extrae el último dígito de un carro y el primero de una moto', () => {
    expect(extraerDigito('ABC127', 'ultimo')).toBe(7);
    expect(extraerDigito('ABC127', 'primero')).toBe(1);
    expect(extraerDigito('XYZ45K', 'primero')).toBe(4);
    expect(extraerDigito('XYZ45K', 'ultimo')).toBe(5);
    expect(extraerDigito('ABCDEF', 'ultimo')).toBeNull();
  });
});

describe('evaluarPicoPlaca con las 10 filas reales de Medellín 2026-II', () => {
  const casos: { nombre: string; entrada: Partial<EntradaPicoPlaca>; motivo: MotivoPicoPlaca; aplica: boolean }[] = [
    { nombre: 'carro con último dígito 7 el lunes a las 8:00', entrada: {}, motivo: 'aplica', aplica: true },
    { nombre: 'carro con último dígito 2 el lunes', entrada: { placa: 'ABC122' }, motivo: 'digito_no_restringido', aplica: false },
    { nombre: 'carro con dígito 7 a las 21:00', entrada: { fechaHora: '2026-09-14T21:00' }, motivo: 'fuera_de_horario', aplica: false },
    { nombre: 'sábado', entrada: { fechaHora: '2026-09-19T08:00' }, motivo: 'dia_sin_restriccion', aplica: false },
    { nombre: 'domingo', entrada: { fechaHora: '2026-09-20T08:00' }, motivo: 'dia_sin_restriccion', aplica: false },
    { nombre: 'festivo nacional lunes 12 de octubre', entrada: { fechaHora: '2026-10-12T08:00' }, motivo: 'dia_no_habil', aplica: false },
    { nombre: 'antes de la vigencia (2026-08-02)', entrada: { fechaHora: '2026-08-02T08:00' }, motivo: 'sin_regla_vigente', aplica: false },
    { nombre: 'después de la vigencia (2027-01-04)', entrada: { fechaHora: '2027-01-04T08:00' }, motivo: 'sin_regla_vigente', aplica: false },
    { nombre: 'placa de moto declarada como carro', entrada: { placa: 'ABC12D' }, motivo: 'placa_invalida', aplica: false },
    { nombre: 'placa incompleta', entrada: { placa: 'ABC1' }, motivo: 'placa_invalida', aplica: false },
    { nombre: 'taxi sin reglas en la base', entrada: { tipoVehiculo: 'taxi' }, motivo: 'tipo_no_regulado', aplica: false },
    { nombre: 'bicicleta (sin placa)', entrada: { tipoVehiculo: 'bicicleta', placa: '' }, motivo: 'tipo_no_regulado', aplica: false },
    { nombre: 'moto con PRIMER dígito 1 el lunes', entrada: { placa: 'XYZ17K', tipoVehiculo: 'moto' }, motivo: 'aplica', aplica: true },
    { nombre: 'moto con primer dígito 2 y último 7 el lunes', entrada: { placa: 'XYZ27K', tipoVehiculo: 'moto' }, motivo: 'digito_no_restringido', aplica: false },
    { nombre: 'carro con último dígito 0 el martes', entrada: { placa: 'QWE340', fechaHora: '2026-09-15T12:00' }, motivo: 'aplica', aplica: true },
  ];

  it.each(casos)('$nombre → $motivo', ({ entrada, motivo, aplica }) => {
    const r = consultar(entrada);
    expect(r.motivo).toBe(motivo);
    expect(r.aplica).toBe(aplica);
  });

  it('cita la regla, la franja, la fuente, las exenciones y la marca de verificación', () => {
    const r = consultar({});
    expect(r.regla?.dia_semana).toBe(1);
    expect(r.franja).toEqual({ inicio: '05:00:00', fin: '20:00:00' });
    expect(r.fuente).toBe(FUENTE_21);
    expect(r.verificado).toBe(false);
    expect(r.exenciones).toEqual(['electrico', 'hibrido']);
    expect(r.digito).toBe(7);
    expect(r.momento).toEqual({ fecha: '2026-09-14', diaSemana: 1, segundos: 8 * 3600, hora: '08:00' });
  });

  it('bordes de la franja: 05:00 inclusive, 04:59 fuera, 19:59 dentro, 20:00 fuera', () => {
    expect(consultar({ fechaHora: '2026-09-14T05:00' }).motivo).toBe('aplica');
    expect(consultar({ fechaHora: '2026-09-14T04:59:59' }).motivo).toBe('fuera_de_horario');
    expect(consultar({ fechaHora: '2026-09-14T19:59:59' }).motivo).toBe('aplica');
    expect(consultar({ fechaHora: '2026-09-14T20:00' }).motivo).toBe('fuera_de_horario');
  });

  it('bordes de la vigencia: el primer y el último día son vigentes', () => {
    expect(consultar({ fechaHora: '2026-08-03T08:00' }).motivo).toBe('aplica'); // lunes 3 de agosto
    expect(consultar({ placa: 'ABC122', fechaHora: '2026-12-31T08:00' }).motivo).toBe('digito_no_restringido'); // jueves
  });

  it('un festivo PENDIENTE hereda la falta de verificación y cita su descripción', () => {
    const r = consultar({ fechaHora: '2026-06-08T08:00' });
    // 2026-06-08 está fuera de la vigencia 2026-II: responde sin regla antes de mirar el festivo.
    expect(r.motivo).toBe('sin_regla_vigente');
    const conVigencia = evaluarPicoPlaca({
      placa: 'ABC127',
      tipoVehiculo: 'carro',
      fechaHora: '2026-06-08T08:00',
      ciudad: MEDELLIN,
      reglas: REGLAS_REALES.map((f) => ({ ...f, vigente_desde: '2026-01-01', verificado: true })),
      diasNoHabiles: FESTIVOS_REALES,
    });
    expect(conVigencia.motivo).toBe('dia_no_habil');
    expect(conVigencia.diaNoHabil?.descripcion).toBe('Corpus Christi (trasladado)');
    expect(conVigencia.verificado).toBe(false);
  });

  it('una fecha imposible lanza RangeError', () => {
    expect(() => consultar({ fechaHora: '2026-02-30T08:00' })).toThrow(RangeError);
    expect(() => consultar({ fechaHora: 'ayer' })).toThrow(RangeError);
    expect(() => consultar({ fechaHora: new Date(Number.NaN) })).toThrow(RangeError);
  });
});

describe('zona horaria: el día y la hora son los de Bogotá, no los del navegador', () => {
  it('un instante que en UTC ya es martes sigue siendo lunes 22:30 en Bogotá', () => {
    const instante = new Date('2026-09-15T03:30:00Z');
    expect(momentoEnZona(instante, 'America/Bogota')).toEqual({ fecha: '2026-09-14', diaSemana: 1, segundos: 22 * 3600 + 30 * 60, hora: '22:30' });
    expect(momentoEnZona(instante, 'Asia/Tokyo')?.diaSemana).toBe(2);
    expect(consultar({ fechaHora: instante }).motivo).toBe('fuera_de_horario');
  });

  it('medianoche de Bogotá: 23:59:59 del domingo no tiene regla; 00:00 del lunes ya usa la del lunes', () => {
    expect(consultar({ fechaHora: new Date('2026-09-14T04:59:59Z') }).motivo).toBe('dia_sin_restriccion');
    const lunes = consultar({ fechaHora: new Date('2026-09-14T05:00:00Z') });
    expect(lunes.momento.fecha).toBe('2026-09-14');
    expect(lunes.motivo).toBe('fuera_de_horario');
    expect(consultar({ fechaHora: new Date('2026-09-14T10:00:00Z') }).motivo).toBe('aplica'); // 05:00 Bogotá
  });

  it('la zona de la ciudad manda sobre la de Bogotá cuando es otra', () => {
    const ciudadOtraZona: CiudadPicoPlaca = { ...MEDELLIN, timezone: 'Asia/Tokyo' };
    const r = evaluarPicoPlaca({
      placa: 'ABC127',
      tipoVehiculo: 'carro',
      fechaHora: new Date('2026-09-14T00:00:00Z'), // lunes 09:00 en Tokio, domingo 19:00 en Bogotá
      ciudad: ciudadOtraZona,
      reglas: REGLAS_REALES,
      diasNoHabiles: [],
    });
    expect(r.motivo).toBe('aplica');
  });
});

describe('reglas sintéticas', () => {
  const base = filaReal('carro', 'ultimo', 3, [4, 6]);

  it('festivo de la ciudad cuenta; festivo de otra ciudad no', () => {
    const local: DiaNoHabil = { fecha: '2026-09-16', ciudad_id: '05001', descripcion: 'Festivo local', fuente_normativa: 'Acuerdo sintético', verificado: true };
    const ajeno: DiaNoHabil = { ...local, ciudad_id: '11001', descripcion: 'Festivo de otra ciudad' };
    const entrada = { placa: 'ABC124', tipoVehiculo: 'carro' as const, fechaHora: '2026-09-16T10:00', ciudad: MEDELLIN, reglas: [base] };
    expect(evaluarPicoPlaca({ ...entrada, diasNoHabiles: [local] }).motivo).toBe('dia_no_habil');
    expect(evaluarPicoPlaca({ ...entrada, diasNoHabiles: [ajeno] }).motivo).toBe('aplica');
  });

  it('una regla que aplica en festivos ignora el día no hábil', () => {
    const festivo: DiaNoHabil = { fecha: '2026-09-16', ciudad_id: null, descripcion: 'Festivo', fuente_normativa: 'X', verificado: true };
    const r = evaluarPicoPlaca({
      placa: 'ABC124',
      tipoVehiculo: 'carro',
      fechaHora: '2026-09-16T10:00',
      ciudad: MEDELLIN,
      reglas: [{ ...base, aplica_dias_no_habiles: true, verificado: true }],
      diasNoHabiles: [festivo],
    });
    expect(r.motivo).toBe('aplica');
    expect(r.verificado).toBe(true);
  });

  it('con dos rotaciones vigentes el mismo día gana la más reciente; una vencida no cuenta', () => {
    const vieja: ReglaPicoPlaca = { ...base, vigente_desde: '2026-01-01', vigente_hasta: null, digitos: [1, 2] };
    const nueva: ReglaPicoPlaca = { ...base, vigente_desde: '2026-09-01', vigente_hasta: null, digitos: [4, 6] };
    const vencida: ReglaPicoPlaca = { ...base, vigente_desde: '2025-01-01', vigente_hasta: '2025-12-31', digitos: [9] };
    const entrada = { tipoVehiculo: 'carro' as const, fechaHora: '2026-09-16T10:00', ciudad: MEDELLIN, reglas: [vencida, vieja, nueva], diasNoHabiles: [] };
    expect(evaluarPicoPlaca({ ...entrada, placa: 'ABC124' }).motivo).toBe('aplica');
    expect(evaluarPicoPlaca({ ...entrada, placa: 'ABC121' }).motivo).toBe('digito_no_restringido');
    expect(evaluarPicoPlaca({ ...entrada, placa: 'ABC129' }).motivo).toBe('digito_no_restringido');
  });

  it('reglas de otra ciudad no se usan', () => {
    const r = evaluarPicoPlaca({
      placa: 'ABC124',
      tipoVehiculo: 'carro',
      fechaHora: '2026-09-16T10:00',
      ciudad: MEDELLIN,
      reglas: [{ ...base, ciudad_id: '11001' }],
      diasNoHabiles: [],
    });
    expect(r.motivo).toBe('tipo_no_regulado');
  });
});

describe('aplicabilidad operativa (aplica)', () => {
  const base = filaReal('carro', 'ultimo', 3, [4, 6]); // miércoles, vigente 2026-08-03 … 2026-12-31
  const elMiercoles = { tipoVehiculo: 'carro' as const, fechaHora: '2026-09-16T10:00', ciudad: MEDELLIN, diasNoHabiles: [] as readonly DiaNoHabil[] };

  it('una regla verificada y vigente con aplica=false se excluye de la lectura', () => {
    expect(evaluarPicoPlaca({ ...elMiercoles, placa: 'ABC124', reglas: [{ ...base, verificado: true, aplica: true }] }).motivo).toBe('aplica');
    const noAplicable = evaluarPicoPlaca({ ...elMiercoles, placa: 'ABC124', reglas: [{ ...base, verificado: true, aplica: false }] });
    expect(noAplicable.motivo).toBe('sin_regla_vigente');
    expect(noAplicable.aplica).toBe(false);
  });

  it('sin el campo aplica (fixtures viejos) la regla se trata como aplicable', () => {
    const sinCampo = { ...base, aplica: undefined as unknown as boolean };
    expect(evaluarPicoPlaca({ ...elMiercoles, placa: 'ABC124', reglas: [sinCampo] }).motivo).toBe('aplica');
  });

  it('con dos reglas del mismo día, la no aplicable no decide: gana la aplicable', () => {
    const noAplicable = { ...base, vigente_desde: '2026-09-01', vigente_hasta: null, digitos: [9], aplica: false };
    const aplicable = { ...base, vigente_desde: '2026-08-03', vigente_hasta: null, digitos: [4, 6], aplica: true };
    const r = evaluarPicoPlaca({ ...elMiercoles, placa: 'ABC124', reglas: [noAplicable, aplicable] });
    expect(r.motivo).toBe('aplica');
    expect(r.regla?.aplica).toBe(true);
    // El dígito 9 solo vive en la regla excluida: no restringe.
    expect(evaluarPicoPlaca({ ...elMiercoles, placa: 'ABC129', reglas: [noAplicable, aplicable] }).motivo).toBe('digito_no_restringido');
  });

  it('la aplicabilidad no altera aplica_dias_no_habiles ni la verificación', () => {
    const festivo: DiaNoHabil = { fecha: '2026-09-16', ciudad_id: null, descripcion: 'Festivo', fuente_normativa: 'X', verificado: true };
    const r = evaluarPicoPlaca({
      ...elMiercoles,
      placa: 'ABC124',
      reglas: [{ ...base, aplica: false, aplica_dias_no_habiles: true, verificado: true }],
      diasNoHabiles: [festivo],
    });
    expect(r.motivo).toBe('sin_regla_vigente');
  });

  it('la vista semanal hereda la exclusión: un día con única regla no aplicable queda sin regla', () => {
    const semana = semanaDePicoPlaca('2026-09-16', '05001', 'carro', [{ ...base, aplica: false }], []);
    expect(semana.find((d) => d.diaSemana === 3)?.regla).toBeUndefined();
  });
});

describe('vista semanal', () => {
  it('ubica la semana de lunes a domingo que contiene la fecha', () => {
    expect(fechaDelDiaEnSemana('2026-09-16', 1)).toBe('2026-09-14');
    expect(fechaDelDiaEnSemana('2026-09-16', 7)).toBe('2026-09-20');
    expect(fechaDelDiaEnSemana('2026-09-20', 1)).toBe('2026-09-14');
    expect(fechaDelDiaEnSemana('2026-12-31', 5)).toBe('2027-01-01');
  });

  it('entrega los 7 días con la regla de lunes a viernes y el festivo de la semana', () => {
    const semana = semanaDePicoPlaca('2026-10-14', '05001', 'carro', REGLAS_REALES, FESTIVOS_REALES);
    expect(semana.map((d) => d.fecha)).toEqual(['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16', '2026-10-17', '2026-10-18']);
    expect(semana.map((d) => d.regla?.digitos ?? null)).toEqual([[1, 7], [0, 3], [4, 6], [5, 9], [2, 8], null, null]);
    expect(semana[0]?.diaNoHabil?.descripcion).toBe('Día de la Raza (trasladado)');
    expect(semana[1]?.diaNoHabil).toBeUndefined();
  });
});

describe('evaluarDigito (DA-41): el recordatorio evalúa con un solo dígito', () => {
  const porDigito = (placa: string, tipoVehiculo: TipoVehiculo, fechaHora: string, posicion: 'ultimo' | 'primero') =>
    evaluarDigito({
      digito: extraerDigito(normalizarPlaca(placa), posicion) ?? -1,
      posicion,
      tipoVehiculo,
      fechaHora,
      ciudad: MEDELLIN,
      reglas: REGLAS_REALES,
      diasNoHabiles: FESTIVOS_REALES,
    });

  it.each([
    ['aplica', 'ABC127', 'carro', '2026-09-14T08:00', 'ultimo'],
    ['digito_no_restringido', 'ABC125', 'carro', '2026-09-14T08:00', 'ultimo'],
    ['fuera_de_horario', 'ABC127', 'carro', '2026-09-14T21:00', 'ultimo'],
    ['dia_sin_restriccion', 'ABC127', 'carro', '2026-09-19T08:00', 'ultimo'],
    ['dia_no_habil', 'ABC127', 'carro', '2026-10-12T08:00', 'ultimo'],
    ['aplica', 'QXT17D', 'moto', '2026-09-14T08:00', 'primero'],
  ] as const)('≡ evaluarPicoPlaca: %s (%s, %s)', (motivo, placa, tipo, fechaHora, posicion) => {
    const conPlaca = consultar({ placa, tipoVehiculo: tipo, fechaHora });
    const conDigito = porDigito(placa, tipo, fechaHora, posicion);
    expect(conPlaca.motivo).toBe(motivo);
    expect(conDigito).toEqual(conPlaca);
  });

  it('otra posición o un dígito fuera de 0-9 → digito_desconocido; bicicleta → tipo_no_regulado', () => {
    const base = { tipoVehiculo: 'carro' as const, fechaHora: '2026-09-14T08:00', ciudad: MEDELLIN, reglas: REGLAS_REALES, diasNoHabiles: FESTIVOS_REALES };
    expect(evaluarDigito({ ...base, digito: 7, posicion: 'primero' }).motivo).toBe('digito_desconocido');
    expect(evaluarDigito({ ...base, digito: 12, posicion: 'ultimo' }).motivo).toBe('digito_desconocido');
    expect(evaluarDigito({ ...base, digito: 1.5, posicion: 'ultimo' }).motivo).toBe('digito_desconocido');
    expect(evaluarDigito({ ...base, digito: 7, posicion: 'ultimo', tipoVehiculo: 'bicicleta' }).motivo).toBe('tipo_no_regulado');
    expect(evaluarDigito({ ...base, digito: 7, posicion: 'ultimo', reglas: [] }).motivo).toBe('tipo_no_regulado');
    expect(() => evaluarDigito({ ...base, digito: 7, posicion: 'ultimo', fechaHora: 'ayer' })).toThrow(RangeError);
  });
});
