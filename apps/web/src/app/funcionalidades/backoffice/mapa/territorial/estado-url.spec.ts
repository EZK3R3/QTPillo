import {
  PARAMETROS_RETIRADOS,
  PARAMETROS_URL,
  aplicarCambio,
  claveAgregados,
  claveDetalle,
  escribirEstadoUrl,
  estadoPorDefecto,
  leerEstadoUrl,
  padreValido,
  seleccionValida,
  textoCorregidos,
  type ParametroUrl,
} from './estado-url';

/** 2026-09-28 a las 03:00 UTC: en Bogotá todavía es el 27. */
const AHORA = new Date('2026-09-28T03:00:00Z');

function lector(parametros: Partial<Record<ParametroUrl, string>>) {
  return (nombre: ParametroUrl) => parametros[nombre] ?? null;
}

describe('estado del mapa territorial en la URL', () => {
  it('sin parámetros: comunas de Medellín, reportes, últimos 30 días de Bogotá, solo reales, sin filtros', () => {
    const { estado, corregidos } = leerEstadoUrl(lector({}), AHORA);
    expect(estado).toEqual({
      nivel: 2,
      padre: null,
      metrica: 'reportes',
      desde: '2026-08-29',
      hasta: '2026-09-27',
      origenes: ['real'],
      estados: [],
      codigos: [],
      vehiculos: [],
      sel: null,
    });
    expect(corregidos).toEqual([]);
    expect(estadoPorDefecto(AHORA)).toEqual(estado);
  });

  it('lee un estado completo y válido, con los orígenes en orden canónico', () => {
    const { estado, corregidos } = leerEstadoUrl(
      lector({
        nivel: '3',
        padre: 'M05001-C14',
        metrica: 'variacion',
        desde: '2026-01-01',
        hasta: '2026-03-31',
        origenes: 'sin_origen,real',
        estados: 'aprobado,rechazado',
        codigos: 'C.02,sin_clasificar',
        vehiculos: 'moto,carro',
        sel: 'M05001-C14-B1403',
      }),
      AHORA,
    );
    expect(corregidos).toEqual([]);
    expect(estado).toEqual({
      nivel: 3,
      padre: 'M05001-C14',
      metrica: 'variacion',
      desde: '2026-01-01',
      hasta: '2026-03-31',
      origenes: ['real', 'sin_origen'],
      estados: ['aprobado', 'rechazado'],
      codigos: ['C.02', 'sin_clasificar'],
      vehiculos: ['moto', 'carro'],
      sel: 'M05001-C14-B1403',
    });
  });

  it('orígenes inválidos (vacío, repetido, ajeno) vuelven a solo reales y se avisa', () => {
    for (const origenes of ['', 'real,real', 'real,mixto', ' ,real', 'real,']) {
      const { estado, corregidos } = leerEstadoUrl(lector({ origenes }), AHORA);
      expect(estado.origenes, origenes).toEqual(['real']);
      expect(corregidos, origenes).toEqual(['origenes']);
    }
    expect(leerEstadoUrl(lector({ origenes: 'simulado' }), AHORA).estado.origenes).toEqual(['simulado']);
  });

  it('cada parámetro inválido vuelve a su valor por defecto y queda en la lista de corregidos, en orden', () => {
    const { estado, corregidos } = leerEstadoUrl(
      lector({ nivel: '4', metrica: 'score', estados: 'purgado', codigos: 'C2', vehiculos: 'avion', sel: 'M05001-C14' }),
      AHORA,
    );
    expect(estado).toMatchObject({ nivel: 2, metrica: 'reportes', estados: [], codigos: [], vehiculos: [] });
    expect(corregidos).toEqual(['nivel', 'metrica', 'estados', 'codigos', 'vehiculos']);
    // La selección M05001-C14 es de nivel 2: con el nivel corregido (2) encaja y se conserva.
    expect(estado.sel).toBe('M05001-C14');
  });

  it('padre y selección deben encajar con el nivel y el alcance', () => {
    expect(padreValido('M05001', 2)).toBe(true);
    expect(padreValido('M05001', 3)).toBe(true);
    expect(padreValido('M05001-C14', 2)).toBe(false);
    expect(padreValido('x', 3)).toBe(false);
    expect(seleccionValida('M05001-C14-B1', 3, 'M05001-C14')).toBe(true);
    expect(seleccionValida('M05001-C13-B1', 3, 'M05001-C14')).toBe(false);
    expect(seleccionValida('M05001-C14', 3, null)).toBe(false);
    expect(seleccionValida('M05001-C14', 2, null)).toBe(true);

    const lectura = leerEstadoUrl(lector({ nivel: '1', padre: 'M05001', sel: 'M05001-C14' }), AHORA);
    expect(lectura.estado).toMatchObject({ nivel: 1, padre: null, sel: null });
    expect(lectura.corregidos).toEqual(['padre', 'sel']);
  });

  it('fechas: inválidas, invertidas o de más de 366 días vuelven a los últimos 30 días; una sola fecha válida se completa', () => {
    for (const [desde, hasta] of [
      ['2026-02-30', '2026-03-01'],
      ['2026-09-20', '2026-09-10'],
      ['2025-01-01', '2026-09-27'],
    ] as const) {
      const { estado, corregidos } = leerEstadoUrl(lector({ desde, hasta }), AHORA);
      expect([estado.desde, estado.hasta], `${desde}..${hasta}`).toEqual(['2026-08-29', '2026-09-27']);
      expect(corregidos).toEqual(['desde']);
    }
    expect(leerEstadoUrl(lector({ hasta: 'x' }), AHORA).corregidos).toEqual(['hasta']);
    expect(leerEstadoUrl(lector({ desde: '2026-09-01' }), AHORA).estado).toMatchObject({ desde: '2026-09-01', hasta: '2026-09-27' });
  });

  it('escribe lo mínimo: los valores por defecto borran su parámetro, salvo las fechas; los retirados siempre se borran', () => {
    const porDefecto = escribirEstadoUrl(estadoPorDefecto(AHORA));
    expect(Object.keys(porDefecto)).toEqual([...PARAMETROS_URL, ...PARAMETROS_RETIRADOS]);
    expect(porDefecto).toEqual({
      nivel: null,
      padre: null,
      metrica: null,
      desde: '2026-08-29',
      hasta: '2026-09-27',
      origenes: null,
      estados: null,
      codigos: null,
      vehiculos: null,
      sel: null,
      vista: null,
    });
    const completo = escribirEstadoUrl({
      ...estadoPorDefecto(AHORA),
      nivel: 3,
      padre: 'M05001-C14',
      metrica: 'densidad',
      origenes: ['sin_origen', 'real'],
      estados: ['aprobado'],
      codigos: ['C.02', 'C.14'],
      vehiculos: ['moto'],
      sel: 'M05001-C14-B1401',
    });
    expect(completo).toMatchObject({ vista: null, nivel: '3', padre: 'M05001-C14', metrica: 'densidad', origenes: 'real,sin_origen', estados: 'aprobado', codigos: 'C.02,C.14', vehiculos: 'moto', sel: 'M05001-C14-B1401' });
    expect(escribirEstadoUrl({ ...estadoPorDefecto(AHORA), origenes: ['simulado'] }).origenes).toBe('simulado');
  });

  it('ida y vuelta: leer lo escrito devuelve el mismo estado', () => {
    const estado = { ...estadoPorDefecto(AHORA), nivel: 3 as const, padre: 'M05001-C14', origenes: ['real', 'simulado'] as const, codigos: ['sin_clasificar'], sel: 'M05001-C14-B1401' };
    const escrito = escribirEstadoUrl(estado);
    const leido = leerEstadoUrl((nombre) => escrito[nombre], AHORA);
    expect(escrito.vista).toBeNull();
    expect(leido.estado).toEqual(estado);
    expect(leido.corregidos).toEqual([]);
  });

  it('un parámetro retirado (?vista=celdas de un enlace guardado) no se lee ni se corrige: el estado es el de siempre', () => {
    const leer = (nombre: string) => (nombre === 'vista' ? 'celdas' : null);
    const { estado, corregidos } = leerEstadoUrl(leer, AHORA);
    expect(estado).toEqual(estadoPorDefecto(AHORA));
    expect(corregidos).toEqual([]);
  });

  it('texto del aviso de corregidos sin repetir nombres y con el recordatorio de solo reales', () => {
    expect(textoCorregidos([])).toBeNull();
    expect(textoCorregidos(['nivel'])).toBe('Algunos parámetros de la dirección no eran válidos: se usan los valores por defecto de nivel.');
    expect(textoCorregidos(['desde', 'hasta', 'origenes', 'sel'])).toBe(
      'Algunos parámetros de la dirección no eran válidos: se usan los valores por defecto de fechas, orígenes y territorio seleccionado. Orígenes: solo los reales.',
    );
  });

  it('claves de consulta: la métrica y la selección no cambian los agregados; el detalle depende de la selección', () => {
    const base = estadoPorDefecto(AHORA);
    expect(claveAgregados({ ...base, metrica: 'densidad', sel: 'M05001-C01' })).toBe(claveAgregados(base));
    expect(claveAgregados({ ...base, origenes: ['real', 'simulado'] })).not.toBe(claveAgregados(base));
    expect(claveAgregados({ ...base, origenes: ['simulado', 'real'] })).toBe(claveAgregados({ ...base, origenes: ['real', 'simulado'] }));
    expect(claveDetalle(base)).toBeNull();
    expect(claveDetalle({ ...base, sel: 'M05001-C01' })).not.toBe(claveDetalle({ ...base, sel: 'M05001-C02' }));
    expect(claveDetalle({ ...base, sel: 'M05001-C01', metrica: 'variacion' })).toBe(claveDetalle({ ...base, sel: 'M05001-C01' }));
  });

  it('aplicarCambio mantiene el estado coherente: padre y selección que dejan de encajar se quitan, orígenes nunca vacíos', () => {
    const base = { ...estadoPorDefecto(AHORA), nivel: 3 as const, padre: 'M05001-C14', sel: 'M05001-C14-B1401' };
    expect(aplicarCambio(base, { nivel: 2 })).toMatchObject({ nivel: 2, padre: null, sel: null });
    expect(aplicarCambio(base, { padre: 'M05001-C13' })).toMatchObject({ padre: 'M05001-C13', sel: null });
    expect(aplicarCambio(base, { metrica: 'densidad' })).toMatchObject({ padre: 'M05001-C14', sel: 'M05001-C14-B1401' });
    expect(aplicarCambio(base, { origenes: ['sin_origen', 'simulado'] }).origenes).toEqual(['simulado', 'sin_origen']);
    expect(aplicarCambio(base, { origenes: [] }).origenes).toEqual(['real']);
  });
});
