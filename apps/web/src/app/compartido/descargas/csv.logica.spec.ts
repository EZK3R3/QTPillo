import { BOM, celdaCsv, construirCsv, lineaMetadatos, nombreSeguroCsv } from './csv.logica';

describe('celdaCsv (RFC 4180, GR-07)', () => {
  it('escribe números tal cual, deja vacío lo nulo o no finito y cita comas, comillas y saltos', () => {
    expect(celdaCsv(null)).toBe('');
    expect(celdaCsv(undefined)).toBe('');
    expect(celdaCsv(Number.NaN)).toBe('');
    expect(celdaCsv(Number.POSITIVE_INFINITY)).toBe('');
    expect(celdaCsv(0.5)).toBe('0.5');
    expect(celdaCsv(-1)).toBe('-1');
    expect(celdaCsv('El Poblado')).toBe('El Poblado');
    expect(celdaCsv('Belén, "La Mota"')).toBe('"Belén, ""La Mota"""');
    expect(celdaCsv('dos\nlíneas')).toBe('"dos\nlíneas"');
    expect(celdaCsv('')).toBe('');
  });

  it('neutraliza un texto que empieza por = + - @ tabulador o retorno de carro', () => {
    expect(celdaCsv('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(celdaCsv('+57')).toBe("'+57");
    expect(celdaCsv('-1')).toBe("'-1");
    expect(celdaCsv('@SUMA(A1)')).toBe("'@SUMA(A1)");
    expect(celdaCsv('\tcmd')).toBe("'\tcmd");
    expect(celdaCsv('\rcmd')).toBe(`"'\rcmd"`);
    expect(celdaCsv('a=b')).toBe('a=b');
  });
});

describe('construirCsv', () => {
  it('BOM, metadatos comentados, cabecera y filas con CRLF y CRLF final; toda celda pasa por celdaCsv', () => {
    const csv = construirCsv(['código', 'n'], [['=C.02', 3], ['C.14', null]], ['Origen: real', 'dos\r\nlíneas']);
    expect(BOM).toBe(String.fromCharCode(0xfeff));
    expect(csv.startsWith(BOM)).toBe(true);
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(csv.slice(1).split('\r\n')).toEqual(['# Origen: real', '# dos líneas', 'código,n', "'=C.02,3", 'C.14,', '']);
  });

  it('sin metadatos ni filas queda solo la cabecera', () => {
    expect(construirCsv(['a'], [])).toBe(`${BOM}a\r\n`);
  });

  it('lineaMetadatos convierte los saltos en espacios', () => {
    expect(lineaMetadatos('uno\n\ndos')).toBe('# uno dos');
  });

  it('lineaMetadatos es una sola celda: con comas o comillas va entre comillas dobles (A-08)', () => {
    expect(lineaMetadatos('Periodo: 2026-09-01 a 2026-09-29 (días de Bogotá, ambos incluidos)')).toBe(
      '"# Periodo: 2026-09-01 a 2026-09-29 (días de Bogotá, ambos incluidos)"',
    );
    expect(lineaMetadatos('Filtro "C.02" activo')).toBe('"# Filtro ""C.02"" activo"');
    const csv = construirCsv(['a'], [], ['Ciudad: Medellín, Antioquia']);
    expect(csv.slice(1).split('\r\n')[0]).toBe('"# Ciudad: Medellín, Antioquia"');
  });
});

describe('nombreSeguroCsv', () => {
  it('minúsculas sin tildes, solo [a-z0-9._-] y extensión .csv; vacío → datos.csv', () => {
    expect(nombreSeguroCsv('Matriz de códigos — Producción 2026-09-29')).toBe('matriz-de-codigos-produccion-2026-09-29.csv');
    expect(nombreSeguroCsv('tabla.CSV')).toBe('tabla.csv');
    expect(nombreSeguroCsv('../../etc/passwd')).toBe('etc-passwd.csv');
    expect(nombreSeguroCsv('  ')).toBe('datos.csv');
    expect(nombreSeguroCsv('')).toBe('datos.csv');
  });
});
