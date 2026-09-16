import { SCOPES, SCOPE_SENSIBLE, alternarScope, etiquetaScope, expiracionAIso, scopesPorDefecto, testidScope, validarCliente } from './clientes.logica';

describe('scopes de integración', () => {
  it('son los cinco del CHECK de la base y solo datos_personales:leer es sensible', () => {
    expect(SCOPES.map((s) => s.id)).toEqual(['expedientes:leer', 'expedientes:decidir', 'integridad:verificar', 'estadisticas:leer', 'datos_personales:leer']);
    expect(SCOPES.filter((s) => s.sensible).map((s) => s.id)).toEqual([SCOPE_SENSIBLE]);
    expect(scopesPorDefecto()).not.toContain(SCOPE_SENSIBLE);
    expect(testidScope('datos_personales:leer')).toBe('chk-scope-datos_personales-leer');
    expect(etiquetaScope('estadisticas:leer')).toBe('Leer estadísticas');
    expect(etiquetaScope('otro')).toBe('otro');
  });

  it('alternar conserva el orden del catálogo', () => {
    expect(alternarScope(['estadisticas:leer'], 'expedientes:leer', true)).toEqual(['expedientes:leer', 'estadisticas:leer']);
    expect(alternarScope(['expedientes:leer', 'estadisticas:leer'], 'expedientes:leer', false)).toEqual(['estadisticas:leer']);
  });
});

describe('validarCliente y expiracionAIso', () => {
  const ahora = new Date('2026-09-15T12:00:00Z');

  it('exige nombre de 3 a 80, al menos un scope del catálogo y expiración futura opcional', () => {
    expect(validarCliente({ nombre: 'Innti', scopes: ['expedientes:leer'], expiraEn: '' }, ahora)).toEqual([]);
    expect(validarCliente({ nombre: 'ab', scopes: ['expedientes:leer'], expiraEn: '' }, ahora).map((e) => e.campo)).toEqual(['nombre']);
    expect(validarCliente({ nombre: 'x'.repeat(81), scopes: ['expedientes:leer'], expiraEn: '' }, ahora).map((e) => e.campo)).toEqual(['nombre']);
    expect(validarCliente({ nombre: 'Innti', scopes: [], expiraEn: '' }, ahora).map((e) => e.campo)).toEqual(['scopes']);
    expect(validarCliente({ nombre: 'Innti', scopes: ['todo'], expiraEn: '' }, ahora).map((e) => e.campo)).toEqual(['scopes']);
    expect(validarCliente({ nombre: 'Innti', scopes: ['expedientes:leer'], expiraEn: '2026-01-01T00:00' }, ahora).map((e) => e.mensaje)).toEqual(['La expiración debe ser una fecha futura.']);
    expect(validarCliente({ nombre: 'Innti', scopes: ['expedientes:leer'], expiraEn: 'ayer' }, ahora).map((e) => e.mensaje)).toEqual(['La fecha de expiración no es válida.']);
    expect(validarCliente({ nombre: 'Innti', scopes: ['expedientes:leer'], expiraEn: '2027-01-01T00:00' }, ahora)).toEqual([]);
  });

  it('convierte datetime-local a ISO y devuelve null si está vacío o roto', () => {
    expect(expiracionAIso('')).toBeNull();
    expect(expiracionAIso('no')).toBeNull();
    expect(expiracionAIso('2027-01-01T00:00')).toMatch(/^2027-01-01T\d{2}:\d{2}:00\.000Z$|^2026-12-31T\d{2}:\d{2}:00\.000Z$/);
  });
});
