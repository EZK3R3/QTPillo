import { leerVigencia, pasosPublicacion, puedeCambiarRol, traducirErrorAdmin } from './admin.logica';

describe('leerVigencia (tstzrange)', () => {
  it('abierto por arriba y cerrado', () => {
    expect(leerVigencia('["2026-09-08 00:00:00+00",)')).toEqual({ desde: '2026-09-08T00:00:00.000Z', hasta: null });
    expect(leerVigencia('["2026-09-08 00:00:00+00","2026-09-13 12:30:00-05")')).toEqual({
      desde: '2026-09-08T00:00:00.000Z',
      hasta: '2026-09-13T17:30:00.000Z',
    });
    expect(leerVigencia(null)).toEqual({ desde: null, hasta: null });
  });
});

describe('puedeCambiarRol', () => {
  it('nadie se cambia su propio rol ni elige el mismo', () => {
    expect(puedeCambiarRol('yo', 'yo', 'administrador', 'validador').permitido).toBe(false);
    expect(puedeCambiarRol('otro', 'yo', 'validador', 'validador').permitido).toBe(false);
    expect(puedeCambiarRol('otro', null, 'validador', 'ciudadano').permitido).toBe(false);
    expect(puedeCambiarRol('otro', 'yo', 'ciudadano', 'validador')).toEqual({ permitido: true, motivo: null });
  });
});

describe('pasosPublicacion', () => {
  it('retira el vigente antes de publicar el borrador; sin vigente, un solo paso', () => {
    expect(pasosPublicacion('nuevo', 'viejo')).toEqual([
      { id: 'viejo', estado: 'retirado' },
      { id: 'nuevo', estado: 'vigente' },
    ]);
    expect(pasosPublicacion('nuevo', null)).toEqual([{ id: 'nuevo', estado: 'vigente' }]);
  });
});

describe('traducirErrorAdmin', () => {
  it.each([
    [{ message: 'sin_fila' }, 'ADM-SIN-FILA'],
    [{ code: 'P0001', message: 'rol_no_autorizado: solo un administrador puede cambiar perfiles.rol' }, 'ADM-ROL'],
    [{ code: 'P0001', message: 'perfil_transicion_no_permitida: retirado -> vigente' }, 'ADM-TRANSICION'],
    [{ code: 'P0001', message: 'perfil_vigente_inmutable: un perfil vigente solo admite cambios' }, 'ADM-INMUTABLE'],
    [{ code: '23P01', message: 'conflicting key value violates exclusion constraint "perfiles_un_vigente"' }, 'ADM-SOLAPE'],
    [{ message: 'Failed to fetch' }, 'ADM-RED'],
    [{ code: '23514', message: 'check' }, 'ADM-DATOS'],
    [{ code: 'XX000', message: 'raro' }, 'ADM-DESC'],
  ])('%o → %s', (error, codigo) => {
    expect(traducirErrorAdmin(error).codigo).toBe(codigo);
  });
});
