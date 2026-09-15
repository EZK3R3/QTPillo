import {
  anioEnZona,
  coincideBusqueda,
  formatearCop,
  seleccionarParametroVigente,
  valorDeInfraccion,
  type ParametroAnual,
  type ValorComparendo,
} from './valores';

const P2025: ParametroAnual = { anio: 2025, smmlv: 1423500, valor_smldv: 47450, decreto: 'Decreto sintético 2025', fuente_url: null, vigente_desde: '2025-01-01' };
// Fila real del lote 19: valor_smldv es la columna generada round(1750905/30, 2).
const P2026: ParametroAnual = {
  anio: 2026,
  smmlv: 1750905,
  valor_smldv: 58363.5,
  decreto: 'Decreto 1469 de 2025; Decreto 0159 del 19-feb-2026 (ratificación transitoria)',
  fuente_url: null,
  vigente_desde: '2026-01-01',
};
const P2027: ParametroAnual = { ...P2026, anio: 2027, decreto: 'Decreto sintético 2027', vigente_desde: '2027-01-01' };

describe('año vigente en America/Bogota', () => {
  it('toma el mayor año que no supera el año actual', () => {
    expect(seleccionarParametroVigente([P2025, P2026, P2027], new Date('2026-09-14T12:00:00Z'))?.anio).toBe(2026);
    expect(seleccionarParametroVigente([P2027, P2025], new Date('2026-09-14T12:00:00Z'))?.anio).toBe(2025);
    expect(seleccionarParametroVigente([P2027], new Date('2026-09-14T12:00:00Z'))).toBeNull();
    expect(seleccionarParametroVigente([], new Date())).toBeNull();
  });

  it('en Año Nuevo decide la hora de Bogotá, no la UTC', () => {
    const instante = new Date('2027-01-01T03:00:00Z'); // 31-dic-2026 22:00 en Bogotá
    expect(anioEnZona(instante)).toBe(2026);
    expect(anioEnZona(instante, 'UTC')).toBe(2027);
    expect(seleccionarParametroVigente([P2026, P2027], instante)?.anio).toBe(2026);
  });
});

describe('valor de una infracción', () => {
  // Filas reales del lote 20 tal como las devuelve la base (valor_teorico lo calcula el trigger).
  const C02: ValorComparendo = {
    codigo_infraccion: 'C.02',
    anio: 2026,
    valor_teorico: 875452.5,
    valor_medios_electronicos: null,
    valor_descuento_50: null,
    valor_descuento_25: null,
    fuente_normativa: 'cálculo aritmético: 15 SMLDV × valor_smldv 2026',
    verificado: true,
  };
  const C24: ValorComparendo = {
    codigo_infraccion: 'C.24',
    anio: 2026,
    valor_teorico: 875452.5,
    valor_medios_electronicos: 633200,
    valor_descuento_50: 316600,
    valor_descuento_25: 474900,
    fuente_normativa: 'Resolución 3488 de 2025 (vigencia 2026)',
    verificado: false,
  };

  it('usa la fila de valores_comparendo del año cuando existe', () => {
    const v = valorDeInfraccion({ codigo: 'C.02', cuantia_smldv: 15 }, [C02, C24], P2026);
    expect(v).toMatchObject({ anio: 2026, smldv: 15, cop: 875452.5, calculado: false, verificado: true, mediosElectronicos: null });
    expect(v.fuente).toBe(C02.fuente_normativa);
  });

  it('expone medios electrónicos y descuentos sin inventarlos', () => {
    const v = valorDeInfraccion({ codigo: 'C.24', cuantia_smldv: 15 }, [C02, C24], P2026);
    expect(v).toMatchObject({ mediosElectronicos: 633200, descuento50: 316600, descuento25: 474900, verificado: false });
  });

  it('sin fila del año calcula cuantía × SMLDV y lo rotula como calculado y no verificado', () => {
    const v = valorDeInfraccion({ codigo: 'B.03', cuantia_smldv: 8 }, [C02], P2026);
    expect(v.cop).toBe(466908);
    expect(v.calculado).toBe(true);
    expect(v.verificado).toBe(false);
    expect(v.fuente).toBe(P2026.decreto);
  });

  it('una fila de otro año no se usa', () => {
    const v = valorDeInfraccion({ codigo: 'C.02', cuantia_smldv: 15 }, [{ ...C02, anio: 2025, valor_teorico: 1 }], P2026);
    expect(v.calculado).toBe(true);
    expect(v.cop).toBe(875452.5);
  });

  it('sin parámetro del año no hay valor en pesos', () => {
    expect(valorDeInfraccion({ codigo: 'C.02', cuantia_smldv: 15 }, [C02], null)).toMatchObject({ cop: null, calculado: false, smldv: 15 });
    expect(valorDeInfraccion({ codigo: 'C.02', cuantia_smldv: 15 }, [], { ...P2026, valor_smldv: null }).cop).toBeNull();
  });

  it('formatea en pesos colombianos sin decimales', () => {
    const texto = formatearCop(875452.5).replace(/\s/g, ' ');
    expect(texto).toMatch(/^\$ ?875\.45[23]$/);
    expect(formatearCop(466908).replace(/\s/g, ' ')).toMatch(/^\$ ?466\.908$/);
  });
});

describe('búsqueda del catálogo', () => {
  const c24 = { codigo: 'C.24', descripcion: 'Conducir motocicleta sin observar las normas de los arts. 94 y 96', articulo_cnt: 'Ley 769/2002 art. 131 lit. C.24; art. 94' };
  it('ignora tildes y mayúsculas y busca en literales', () => {
    expect(coincideBusqueda(c24, [{ descripcion: 'deberán utilizar casco de seguridad' }], 'CASCO')).toBe(true);
    expect(coincideBusqueda(c24, [], 'motocicléta')).toBe(true);
    expect(coincideBusqueda(c24, [], 'c24')).toBe(true);
    expect(coincideBusqueda(c24, [], 'estacionar')).toBe(false);
    expect(coincideBusqueda(c24, [], '  ')).toBe(true);
  });
});
