import {
  fraseProppuesta,
  leerDetalleMotor,
  leerGuardrails,
  propuestaPreferida,
  reglaSinCotejar,
  type PropuestaClasificacion,
} from './propuestas.logica';

const base = (parcial: Partial<PropuestaClasificacion>): PropuestaClasificacion => ({
  id: 'p',
  fuente: 'vlm',
  codigo: 'C.02',
  literal: 'a',
  confianza: 0.84,
  razonamiento: 'Vehículo sobre el andén.',
  esquemaValido: true,
  guardrails: leerGuardrails({}),
  motor: null,
  soportes: [],
  creadoEn: '2026-09-14T15:00:00Z',
  ...parcial,
});

describe('guardrails y motor de reglas', () => {
  it('siempre las cuatro alertas, activas solo con true explícito', () => {
    const g = leerGuardrails({ texto_en_imagen: true, salida_truncada: 'true', extra: true });
    expect(g.map((x) => [x.clave, x.activo])).toEqual([
      ['texto_en_imagen', true],
      ['inyeccion_sospechosa', false],
      ['salida_truncada', false],
      ['fuera_de_catalogo', false],
    ]);
    expect(leerGuardrails(null)).toHaveLength(4);
  });

  it('lee motor_reglas.v1 de forma tolerante', () => {
    const vacio = { reglaId: null, digito: null, posicionDigito: null, diaSemana: null, horaLocal: null, esDiaHabil: null, exento: null };
    expect(leerDetalleMotor({ regla_verificada: false, aplica: true, motivo: 'x' })).toEqual({ reglaVerificada: false, aplica: true, motivo: 'x', ...vacio });
    expect(leerDetalleMotor('nada')).toEqual({ reglaVerificada: null, aplica: null, motivo: null, ...vacio });
  });

  it('lee los campos de pico y placa de motor_reglas.v1 y descarta los fuera de rango', () => {
    expect(
      leerDetalleMotor({
        regla_verificada: true,
        aplica: true,
        regla_id: 'r1',
        digito: 7,
        posicion_digito: 'ultimo',
        dia_semana: 2,
        hora_local: '08:42:07',
        es_dia_habil: true,
        exento: false,
      }),
    ).toMatchObject({ reglaId: 'r1', digito: 7, posicionDigito: 'ultimo', diaSemana: 2, horaLocal: '08:42:07', esDiaHabil: true, exento: false });
    expect(leerDetalleMotor({ digito: 12, dia_semana: 0, posicion_digito: 'medio' })).toMatchObject({ digito: null, diaSemana: null, posicionDigito: null });
  });
});

describe('microcopy de la propuesta (§13)', () => {
  it('la propuesta automática sugiere y la persona confirma o corrige', () => {
    expect(fraseProppuesta(base({}))).toBe('Propone esta infracción. Confirma o corrige.');
    expect(fraseProppuesta(base({ fuente: 'motor_reglas', codigo: 'C.14', literal: null, confianza: 1 }))).toBe(
      'Propone esta infracción. Confirma o corrige.',
    );
    expect(fraseProppuesta(base({ fuente: 'humano' }))).toContain('confirmada por validación humana');
    expect(fraseProppuesta(base({ fuente: 'vlm', codigo: null, literal: null }))).toBe('Propone no clasificar. Clasifica manualmente si corresponde');
  });
});

describe('regla sin cotejar', () => {
  it('se activa con regla no verificada o con C.14 sin motor verificado', () => {
    expect(reglaSinCotejar([base({ fuente: 'motor_reglas', motor: leerDetalleMotor({ regla_verificada: false, aplica: true }) })])).toBe(true);
    expect(reglaSinCotejar([base({ codigo: 'C.14', literal: null })])).toBe(true);
    expect(
      reglaSinCotejar([
        base({ codigo: 'C.14', literal: null }),
        base({ id: 'm', fuente: 'motor_reglas', codigo: 'C.14', motor: leerDetalleMotor({ regla_verificada: true, aplica: true }) }),
      ]),
    ).toBe(false);
    expect(reglaSinCotejar([base({})])).toBe(false);
  });
});

describe('propuestaPreferida', () => {
  it('elige la automática válida de mayor confianza y descarta fuera de catálogo', () => {
    const fuera = base({ id: 'fuera', confianza: 0.99, guardrails: leerGuardrails({ fuera_de_catalogo: true }) });
    const vlm = base({ id: 'vlm', confianza: 0.84 });
    const neuro = base({ id: 'neuro', fuente: 'neurocnt', confianza: 0.84 });
    const invalida = base({ id: 'inv', confianza: 0.95, esquemaValido: false });
    expect(propuestaPreferida([fuera, vlm, neuro, invalida])?.id).toBe('neuro');
    expect(propuestaPreferida([base({ fuente: 'humano' }), base({ codigo: null })])).toBeNull();
  });
});
