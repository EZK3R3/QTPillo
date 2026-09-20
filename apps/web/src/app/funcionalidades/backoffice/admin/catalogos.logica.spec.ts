import {
  aBloqueCorpusSql,
  construirPublicacionCorpus,
  crearCambioInfraccion,
  crearCambioLiteral,
  diffPublicacion,
  estadoInfraccion,
  resumirPublicacion,
  validarFilaCorpus,
  type BloqueCorpusSql,
  type BorradorCorpus,
  type CambioCorpus,
} from './catalogos.logica';

const base: BorradorCorpus = { descripcion: 'Estacionar', fuenteNormativa: 'Res. 3027', vigente: true, verificado: false };
const baseSql: BloqueCorpusSql = { descripcion: 'Estacionar', fuente_normativa: 'Res. 3027', vigente: true, verificado: false };

describe('aBloqueCorpusSql', () => {
  it('traduce el borrador de pantalla a las claves exactas del contrato de la RPC', () => {
    expect(aBloqueCorpusSql(base)).toEqual(baseSql);
    expect(Object.keys(aBloqueCorpusSql(base)).sort()).toEqual(['descripcion', 'fuente_normativa', 'verificado', 'vigente']);
    expect(aBloqueCorpusSql(base)).not.toHaveProperty('fuenteNormativa');
  });
});

describe('crearCambioInfraccion / crearCambioLiteral', () => {
  it('un no-op devuelve null y un cambio real devuelve esperado/nuevo exactos en snake_case', () => {
    expect(crearCambioInfraccion('C.02', base, { ...base })).toBeNull();
    expect(crearCambioLiteral('C.24', 'e', base, { ...base })).toBeNull();
    const cambio = crearCambioInfraccion('C.02', base, { ...base, verificado: true });
    expect(cambio).toEqual({ op: 'actualizar', objeto: 'infraccion', codigo: 'C.02', esperado: baseSql, nuevo: { ...baseSql, verificado: true } });
    const literal = crearCambioLiteral('C.24', 'e', base, { ...base, vigente: false });
    expect(literal).toEqual({ op: 'actualizar', objeto: 'literal', codigo_infraccion: 'C.24', literal: 'e', esperado: baseSql, nuevo: { ...baseSql, vigente: false } });
  });
});

describe('construirPublicacionCorpus', () => {
  it('excluye no-ops y ordena códigos antes que literales, por código y literal', () => {
    const c14 = crearCambioInfraccion('C.14', base, { ...base, descripcion: 'Pico y placa' })!;
    const c02 = crearCambioInfraccion('C.02', base, { ...base, verificado: true })!;
    const lB = crearCambioLiteral('C.02', 'b', base, { ...base, vigente: false })!;
    const lA = crearCambioLiteral('C.02', 'a', base, { ...base, verificado: true })!;
    const publicacion = construirPublicacionCorpus([lB, c14, null, c02, lA]);
    expect(publicacion.map((c) => (c.objeto === 'infraccion' ? c.codigo : `${c.codigo_infraccion}/${c.literal}`))).toEqual(['C.02', 'C.14', 'C.02/a', 'C.02/b']);
  });

  it('un lote sin cambios queda vacío', () => {
    expect(construirPublicacionCorpus([null, null])).toEqual([]);
  });
});

describe('validarFilaCorpus', () => {
  it('exige descripción y cita no vacías (sin espacios)', () => {
    expect(validarFilaCorpus(base)).toEqual([]);
    expect(validarFilaCorpus({ ...base, descripcion: '   ' })).toHaveLength(1);
    expect(validarFilaCorpus({ ...base, descripcion: '', fuenteNormativa: ' ' })).toHaveLength(2);
  });
});

describe('diffPublicacion y resumirPublicacion', () => {
  const cambios: CambioCorpus[] = [
    { op: 'actualizar', objeto: 'infraccion', codigo: 'C.02', esperado: baseSql, nuevo: { ...baseSql, descripcion: 'Otra', verificado: true } },
    { op: 'actualizar', objeto: 'literal', codigo_infraccion: 'C.24', literal: 'e', esperado: baseSql, nuevo: { ...baseSql, vigente: false } },
  ];

  it('lista solo los campos que cambian con su valor anterior y nuevo', () => {
    expect(diffPublicacion(cambios)).toEqual([
      { objeto: 'infraccion', clave: 'C.02', campo: 'descripcion', antes: 'Estacionar', despues: 'Otra' },
      { objeto: 'infraccion', clave: 'C.02', campo: 'verificado', antes: 'No', despues: 'Sí' },
      { objeto: 'literal', clave: 'C.24 e', campo: 'vigente', antes: 'Sí', despues: 'No' },
    ]);
  });

  it('resume total, tipo, verificaciones y retiros', () => {
    expect(resumirPublicacion(cambios)).toEqual({ total: 2, infracciones: 1, literales: 1, verificaciones: 1, retiros: 1 });
    expect(resumirPublicacion([])).toEqual({ total: 0, infracciones: 0, literales: 0, verificaciones: 0, retiros: 0 });
  });
});

describe('estadoInfraccion', () => {
  it('proyecta la fila del servicio a los cuatro campos gobernados', () => {
    expect(
      estadoInfraccion({
        codigo: 'C.02',
        descripcion: 'Estacionar',
        categoria: 'C',
        vigente: true,
        verificado: false,
        fuente_normativa: 'Res. 3027',
        verificado_por: null,
        verificado_en: null,
        verificacion_huella: null,
      }),
    ).toEqual(base);
  });
});
