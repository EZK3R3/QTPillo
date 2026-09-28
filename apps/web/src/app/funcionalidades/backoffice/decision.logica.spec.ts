import {
  BORRADOR_VACIO,
  ErrorDecisionRegistrada,
  MENSAJE_SOLO_API,
  accionesPermitidas,
  construirInsert,
  esPermisoDeTablaRevocado,
  traducirErrorDecision,
  validarDecision,
  type BorradorDecision,
  type ContextoDecision,
} from './decision.logica';

const REPORTE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SCORE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ORIGINAL = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CLASIFICACION = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const ctx: ContextoDecision = { reporteId: REPORTE, estado: 'en_revision', scoreVigenteId: SCORE, esPropio: false };
const MOTIVO = 'Vehículo sobre el andén, placa legible y hora coherente.';

const borrador = (parcial: Partial<BorradorDecision>): BorradorDecision => ({ ...BORRADOR_VACIO, motivo: MOTIVO, ...parcial });
const campos = (b: BorradorDecision, c: ContextoDecision = ctx) => validarDecision(b, c).map((e) => e.campo);

describe('accionesPermitidas (§6.2)', () => {
  it('en_revision admite las cuatro; error_analisis solo devolver; el resto ninguna', () => {
    expect(accionesPermitidas('en_revision')).toEqual(['aprobar', 'rechazar', 'devolver', 'marcar_duplicado']);
    expect(accionesPermitidas('error_analisis')).toEqual(['devolver']);
    for (const estado of ['recibido', 'en_analisis', 'aprobado', 'rechazado', 'descartado', 'duplicado', 'devuelto', 'purgado'] as const) {
      expect(accionesPermitidas(estado)).toEqual([]);
    }
  });

  it('con el segundo argumento describe el bucle: error_analisis recurrente solo rechaza', () => {
    expect(accionesPermitidas('error_analisis', true)).toEqual(['rechazar']);
    expect(accionesPermitidas('error_analisis', false)).toEqual(['devolver']);
    // El default sigue describiendo el primer error: las guías genéricas no cambian.
    expect(accionesPermitidas('error_analisis')).toEqual(['devolver']);
    expect(accionesPermitidas('en_revision', true)).toEqual(['aprobar', 'rechazar', 'devolver', 'marcar_duplicado']);
  });
});

describe('validarDecision', () => {
  it('aprobar exige código, literal (si el código tiene literales) y la casilla de confirmación', () => {
    expect(campos(borrador({ accion: 'aprobar', literalRequerido: true }))).toEqual(['codigo', 'confirmacion']);
    expect(campos(borrador({ accion: 'aprobar', codigo: 'C.02', literalRequerido: true }))).toEqual(['literal', 'confirmacion']);
    expect(campos(borrador({ accion: 'aprobar', codigo: 'C.02', literal: 'a', literalRequerido: true }))).toEqual(['confirmacion']);
    expect(campos(borrador({ accion: 'aprobar', codigo: 'C.02', literal: 'a', literalRequerido: true, confirmaCodigo: true }))).toEqual([]);
    expect(campos(borrador({ accion: 'aprobar', codigo: 'C.14', literalRequerido: false, confirmaCodigo: true }))).toEqual([]);
  });

  it('rechazar y devolver exigen categoría', () => {
    expect(campos(borrador({ accion: 'rechazar' }))).toEqual(['categoria']);
    expect(campos(borrador({ accion: 'devolver' }))).toEqual(['categoria']);
    expect(campos(borrador({ accion: 'rechazar', categoria: 'no_es_infraccion' }))).toEqual([]);
  });

  it('duplicado exige el reporte original y distinto del propio', () => {
    expect(campos(borrador({ accion: 'marcar_duplicado' }))).toEqual(['duplicado']);
    expect(campos(borrador({ accion: 'marcar_duplicado', duplicadoDe: REPORTE }))).toEqual(['duplicado']);
    expect(campos(borrador({ accion: 'marcar_duplicado', duplicadoDe: ORIGINAL }))).toEqual([]);
  });

  it('motivo entre 10 y 2000 caracteres tras recortar espacios', () => {
    expect(campos(borrador({ accion: 'rechazar', categoria: 'otro', motivo: '' }))).toEqual(['motivo']);
    expect(campos(borrador({ accion: 'rechazar', categoria: 'otro', motivo: '   corto   ' }))).toEqual(['motivo']);
    expect(campos(borrador({ accion: 'rechazar', categoria: 'otro', motivo: '1234567890' }))).toEqual([]);
    expect(campos(borrador({ accion: 'rechazar', categoria: 'otro', motivo: 'x'.repeat(2001) }))).toEqual(['motivo']);
  });

  it('sin score vigente: en_revision admite rechazar como evidencia insuficiente u otro; aprobar y duplicar siguen bloqueados', () => {
    const sinScore = { ...ctx, scoreVigenteId: null };
    // El rechazo sin evaluación es la salida nueva: solo con las dos categorías que no juzgan el fondo.
    expect(campos(borrador({ accion: 'rechazar', categoria: 'evidencia_insuficiente' }), sinScore)).toEqual([]);
    expect(campos(borrador({ accion: 'rechazar', categoria: 'otro' }), sinScore)).toEqual([]);
    expect(campos(borrador({ accion: 'rechazar', categoria: 'no_es_infraccion' }), sinScore)).toEqual(['categoria']);
    expect(campos(borrador({ accion: 'rechazar', categoria: 'fraude_sospechado' }), sinScore)).toEqual(['categoria']);
    // Aprobar y marcar duplicado no pueden prescindir del score.
    expect(campos(borrador({ accion: 'aprobar', codigo: 'C.02', confirmaCodigo: true }), sinScore)).toEqual(['score']);
    expect(campos(borrador({ accion: 'marcar_duplicado', duplicadoDe: ORIGINAL }), sinScore)).toEqual(['score']);
    // El estado y la autoría siguen bloqueando.
    expect(campos(borrador({ accion: 'devolver', categoria: 'datos_incompletos' }), { ...sinScore, estado: 'error_analisis' })).toEqual([]);
    expect(campos(borrador({ accion: 'aprobar', codigo: 'C.02', confirmaCodigo: true }), { ...ctx, estado: 'error_analisis' })).toEqual(['estado']);
    expect(campos(borrador({ accion: 'rechazar', categoria: 'otro' }), { ...ctx, esPropio: true })).toEqual(['autor']);
    expect(campos(borrador({}))).toEqual(['accion']);
  });

  it('rechazo excepcional: sin score vale, pero solo con evidencia_insuficiente u otro', () => {
    const recurrente = { ...ctx, estado: 'error_analisis', errorAnalisisRecurrente: true } as ContextoDecision;
    // Con score histórico vigente y categoría permitida, no hay ningún error.
    expect(campos(borrador({ accion: 'rechazar', categoria: 'evidencia_insuficiente' }), recurrente)).toEqual([]);
    // Sin score en absoluto: el rechazo excepcional sigue siendo válido.
    expect(campos(borrador({ accion: 'rechazar', categoria: 'otro' }), { ...recurrente, scoreVigenteId: null })).toEqual([]);
    // Una categoría que describe fraude o inexistencia no se admite.
    expect(campos(borrador({ accion: 'rechazar', categoria: 'fraude_sospechado' }), recurrente)).toEqual(['categoria']);
    expect(campos(borrador({ accion: 'rechazar', categoria: 'no_es_infraccion' }), recurrente)).toEqual(['categoria']);
  });

  it('rechazo excepcional: aprobar, duplicar y devolver quedan bloqueados por estado', () => {
    const recurrente = { ...ctx, estado: 'error_analisis', errorAnalisisRecurrente: true } as ContextoDecision;
    expect(campos(borrador({ accion: 'aprobar', codigo: 'C.02', confirmaCodigo: true }), recurrente)).toContain('estado');
    expect(campos(borrador({ accion: 'marcar_duplicado', duplicadoDe: ORIGINAL }), recurrente)).toContain('estado');
    expect(campos(borrador({ accion: 'devolver', categoria: 'datos_incompletos' }), recurrente)).toEqual(['estado']);
    // El primer error sigue siendo recuperable: solo devolver.
    const primerError = { ...ctx, estado: 'error_analisis', scoreVigenteId: null } as ContextoDecision;
    expect(campos(borrador({ accion: 'devolver', categoria: 'datos_incompletos' }), primerError)).toEqual([]);
    expect(campos(borrador({ accion: 'rechazar', categoria: 'otro' }), primerError)).toContain('estado');
  });
});

describe('construirInsert', () => {
  it('aprobar: código, literal, score y propuesta; nunca validador_id ni creado_en', () => {
    const fila = construirInsert(
      borrador({ accion: 'aprobar', codigo: 'C.02', literal: 'a', literalRequerido: true, confirmaCodigo: true, clasificacionIaId: CLASIFICACION, motivo: `  ${MOTIVO}  ` }),
      ctx,
    );
    expect(fila).toEqual({
      reporte_id: REPORTE,
      accion: 'aprobar',
      motivo: MOTIVO,
      score_id: SCORE,
      clasificacion_ia_id: CLASIFICACION,
      codigo_confirmado: 'C.02',
      literal_confirmado: 'a',
    });
    expect(fila).not.toHaveProperty('validador_id');
    expect(fila).not.toHaveProperty('creado_en');
  });

  it('rechazar lleva categoría y no código', () => {
    const fila = construirInsert(borrador({ accion: 'rechazar', categoria: 'fraude_sospechado' }), ctx);
    expect(fila).toEqual({ reporte_id: REPORTE, accion: 'rechazar', motivo: MOTIVO, score_id: SCORE, categoria_motivo: 'fraude_sospechado' });
  });

  it('devolver desde error_analisis sin score lleva score_id null', () => {
    const fila = construirInsert(borrador({ accion: 'devolver', categoria: 'datos_incompletos' }), { ...ctx, estado: 'error_analisis', scoreVigenteId: null });
    expect(fila.score_id).toBeNull();
    expect(fila.categoria_motivo).toBe('datos_incompletos');
  });

  it('rechazo excepcional: descarta el score histórico y lo deja nulo', () => {
    const recurrente = { ...ctx, estado: 'error_analisis', errorAnalisisRecurrente: true } as ContextoDecision;
    // Aunque el reporte todavía apunte a un score de una corrida anterior, la fila no lo cita.
    const fila = construirInsert(borrador({ accion: 'rechazar', categoria: 'evidencia_insuficiente' }), recurrente);
    expect(fila).toEqual({ reporte_id: REPORTE, accion: 'rechazar', motivo: MOTIVO, score_id: null, categoria_motivo: 'evidencia_insuficiente' });
    // El rechazo ordinario de en_revision sigue citando el score vigente.
    expect(construirInsert(borrador({ accion: 'rechazar', categoria: 'otro' }), ctx).score_id).toBe(SCORE);
  });

  it('rechazo sin evaluación vigente: la fila queda con score_id nulo', () => {
    const fila = construirInsert(borrador({ accion: 'rechazar', categoria: 'evidencia_insuficiente' }), { ...ctx, scoreVigenteId: null });
    expect(fila).toEqual({ reporte_id: REPORTE, accion: 'rechazar', motivo: MOTIVO, score_id: null, categoria_motivo: 'evidencia_insuficiente' });
  });

  it('marcar duplicado lleva el original y la categoría duplicado', () => {
    const fila = construirInsert(borrador({ accion: 'marcar_duplicado', duplicadoDe: ORIGINAL }), ctx);
    expect(fila).toMatchObject({ accion: 'marcar_duplicado', reporte_duplicado_de: ORIGINAL, categoria_motivo: 'duplicado', score_id: SCORE });
  });

  it('lanza con un borrador inválido', () => {
    expect(() => construirInsert(borrador({ accion: 'aprobar' }), ctx)).toThrow(/decision_invalida/);
  });
});

describe('traducirErrorDecision', () => {
  it.each([
    [{ code: 'P0001', message: 'decision_autoevaluacion: nadie decide sobre su propio reporte' }, 'DEC-AUTOR'],
    [{ code: 'P0001', message: 'decision_estado_invalido: el reporte no admite la decision' }, 'DEC-ESTADO'],
    [{ code: 'P0001', message: 'transicion_no_permitida: aprobado -> aprobado' }, 'DEC-ESTADO'],
    [{ code: 'P0001', message: 'decision_score_no_vigente: el score debe ser el oficial del reporte' }, 'DEC-SCORE'],
    [{ code: '42501', message: 'new row violates row-level security policy for table "decisiones"' }, 'DEC-ROL'],
    [{ code: '42501', message: 'permission denied for table decisiones' }, 'DEC-SOLO-API'],
    [{ code: 'P0001', message: 'decision_no_autorizada: x no tiene rol de validacion' }, 'DEC-ROL'],
    [{ code: '23503', message: 'insert or update on table "decisiones" violates foreign key constraint "decisiones_literal_fk"' }, 'DEC-LITERAL'],
    [{ code: '23503', message: 'violates foreign key constraint "decisiones_reporte_duplicado_de_fkey"' }, 'DEC-REF'],
    [{ code: '23514', message: 'new row violates check constraint "decisiones_motivo_largo"' }, 'DEC-DATOS'],
    [{ message: 'TypeError: Failed to fetch' }, 'DEC-RED'],
    [{ code: 'XX000', message: 'algo interno' }, 'DEC-DESC'],
  ])('%o → %s sin filtrar el texto técnico', (error, esperado) => {
    const t = traducirErrorDecision(error);
    expect(t.codigo).toBe(esperado);
    expect(t.mensaje).not.toMatch(/violates|constraint|P0001|row-level|permission denied/);
  });

  it('DEC-SOLO-API (42501 por privilegio, migración 50) se distingue de DEC-ROL (42501 de una política RLS)', () => {
    expect(esPermisoDeTablaRevocado('42501', 'permission denied for table decisiones')).toBe(true);
    expect(esPermisoDeTablaRevocado('42501', 'new row violates row-level security policy for table "decisiones"')).toBe(false);
    expect(esPermisoDeTablaRevocado('P0001', 'permission denied')).toBe(false);
    expect(traducirErrorDecision({ code: '42501', message: 'permission denied for table decisiones' })).toEqual({ codigo: 'DEC-SOLO-API', mensaje: MENSAJE_SOLO_API });
    expect(MENSAJE_SOLO_API).toContain('solo por la API de custodia');
  });

  it('ErrorDecisionRegistrada conserva código y mensaje humano', () => {
    const e = new ErrorDecisionRegistrada('DEC-ESTADO', 'El expediente cambió de estado.');
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe('ErrorDecisionRegistrada');
    expect(e.codigo).toBe('DEC-ESTADO');
    expect(e.message).toBe('El expediente cambió de estado.');
  });
});
