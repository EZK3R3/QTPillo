import {
  MARCAS,
  NOMBRE_OTROS,
  TOKENS_BASE,
  TOKENS_CATEGORICOS,
  TOKENS_SECUENCIALES,
  TOKEN_CONTEXTO,
  colorEntidad,
  combinarOpciones,
  describirAria,
  esObjetoPlano,
  estiloEjes,
  estiloSerieBarra,
  estiloSerieLinea,
  fusionarProfundo,
  indiceColorEntidad,
  leerPaletaGraficas,
  opcionesBase,
  type EstiloTokens,
} from './tema-graficas';

/** Estilo falso: cada token devuelve su propio nombre con espacios alrededor, para comprobar el recorte. */
function estiloFalso(vacios: readonly string[] = []): EstiloTokens {
  return { getPropertyValue: (token: string) => (vacios.includes(token) ? '' : `  valor(${token})  `) };
}

const paleta = leerPaletaGraficas(estiloFalso());
const base = () => opcionesBase(paleta, false) as Record<string, unknown>;
const ejes = () => estiloEjes(paleta) as Record<string, unknown>;

describe('leerPaletaGraficas', () => {
  it('lee cinco series de --qx-grafica-*, el contexto, seis clases de calor y los de texto, borde, fondo y fuente', () => {
    expect(TOKENS_CATEGORICOS).toEqual(['--qx-grafica-1', '--qx-grafica-2', '--qx-grafica-3', '--qx-grafica-4', '--qx-grafica-5']);
    expect(TOKEN_CONTEXTO).toBe('--qx-grafica-contexto');
    expect(TOKENS_SECUENCIALES).toEqual(['--qx-mapa-sec-1', '--qx-mapa-sec-2', '--qx-mapa-sec-3', '--qx-mapa-sec-4', '--qx-mapa-sec-5', '--qx-mapa-sec-6']);
    expect(paleta.categorica).toEqual(TOKENS_CATEGORICOS.map((t) => `valor(${t})`));
    expect(paleta.contexto).toBe(`valor(${TOKEN_CONTEXTO})`);
    expect(paleta.secuencial).toEqual(TOKENS_SECUENCIALES.map((t) => `valor(${t})`));
    expect(paleta.texto).toBe(`valor(${TOKENS_BASE.texto})`);
    expect(paleta.textoSecundario).toBe(`valor(${TOKENS_BASE.textoSecundario})`);
    expect(paleta.borde).toBe(`valor(${TOKENS_BASE.borde})`);
    expect(paleta.fondo).toBe(`valor(${TOKENS_BASE.fondo})`);
    expect(paleta.fuente).toBe(`valor(${TOKENS_BASE.fuente})`);
  });

  it('las series nunca son colores de estado (se reservan para estados con ícono y texto)', () => {
    for (const token of [...TOKENS_CATEGORICOS, TOKEN_CONTEXTO, ...TOKENS_SECUENCIALES, ...Object.values(TOKENS_BASE)]) {
      expect(token).toMatch(/^--qx-[a-z0-9-]+$/);
    }
    for (const token of TOKENS_CATEGORICOS) expect(token).not.toMatch(/success|warning|danger|info|neutral|link/);
    expect(new Set(TOKENS_CATEGORICOS).size).toBe(5);
  });

  it('un token ausente queda vacío y no inventa un color', () => {
    const incompleta = leerPaletaGraficas(estiloFalso(['--qx-grafica-2']));
    expect(incompleta.categorica[1]).toBe('');
  });
});

describe('opcionesBase', () => {
  it('activa aria con decal, usa la paleta y la fuente de marca, tooltip del tema y ningún color literal', () => {
    const opciones = base();
    expect(opciones['aria']).toEqual({ enabled: true, decal: { show: true } });
    expect(opciones['color']).toEqual(paleta.categorica);
    expect(opciones['backgroundColor']).toBe('transparent');
    expect(opciones['textStyle']).toEqual({ fontFamily: paleta.fuente, color: paleta.texto });
    expect(opciones['tooltip']).toEqual({
      backgroundColor: paleta.fondo,
      borderColor: paleta.borde,
      borderWidth: 1,
      textStyle: { color: paleta.texto, fontFamily: paleta.fuente },
    });
    expect(JSON.stringify(opciones)).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it('apaga la animación con movimiento reducido (del dispositivo o de los ajustes de accesibilidad)', () => {
    expect((opcionesBase(paleta, true) as Record<string, unknown>)['animation']).toBe(false);
    expect(base()['animation']).toBe(true);
  });
});

describe('estiloEjes y marcas', () => {
  it('línea, marcas y rejilla de 1 px sólidas en el borde suave; etiquetas y nombre en el texto secundario', () => {
    const linea = { lineStyle: { color: paleta.borde, width: 1, type: 'solid' } };
    expect(ejes()).toEqual({
      axisLine: linea,
      axisTick: linea,
      splitLine: linea,
      axisLabel: { color: paleta.textoSecundario },
      nameTextStyle: { color: paleta.textoSecundario },
    });
    expect(JSON.stringify(ejes())).not.toMatch(/dashed|dotted/);
  });

  it('barras de hasta 24 px con esquina de 4 px en el extremo del dato; líneas de 2 px con marcador de 8 px y anillo de superficie', () => {
    expect(MARCAS).toEqual({ anchoBarraMax: 24, radioBarra: 4, grosorLinea: 2, marcador: 8, anilloMarcador: 2 });
    expect(estiloSerieBarra()).toEqual({ barMaxWidth: 24, itemStyle: { borderRadius: [4, 4, 0, 0] } });
    expect(estiloSerieBarra(true)).toEqual({ barMaxWidth: 24, itemStyle: { borderRadius: [0, 4, 4, 0] } });
    expect(estiloSerieLinea(paleta)).toEqual({ lineStyle: { width: 2 }, symbolSize: 8, itemStyle: { borderColor: paleta.fondo, borderWidth: 2 } });
  });
});

describe('color por entidad (DA-81)', () => {
  const paleta = { categorica: ['g1', 'g2', 'g3', 'g4', 'g5'], contexto: 'ctx' };
  const orden = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

  it('el color sale de la clave en el orden canónico, no de la posición entre las visibles', () => {
    expect(['a', 'c', 'e'].map((k) => colorEntidad(k, orden, paleta))).toEqual(['g1', 'g3', 'g5']);
    // Un filtro que deja solo «c» no la repinta.
    expect(colorEntidad('c', orden, paleta)).toBe('g3');
    expect(indiceColorEntidad('d', orden)).toBe(3);
  });

  it('más allá de la quinta, o fuera del orden, va en el gris de contexto', () => {
    expect(indiceColorEntidad('f', orden)).toBeNull();
    expect(colorEntidad('g', orden, paleta)).toBe('ctx');
    expect(colorEntidad('z', orden, paleta)).toBe('ctx');
    expect(colorEntidad('a', orden, { categorica: [], contexto: 'ctx' })).toBe('ctx');
    expect(NOMBRE_OTROS).toBe('Otros');
  });
});

describe('fusionarProfundo', () => {
  it('combina objetos clave a clave; arreglos, funciones y escalares propios mandan; undefined no borra; no muta', () => {
    const formateador = () => 'x';
    const a = { t: { a: 1, b: { c: 2 } }, l: [1, 2], f: 'uno', n: 1 };
    const b = { t: { b: { d: 3 } }, l: [9], f: formateador, n: undefined };
    expect(fusionarProfundo(a, b)).toEqual({ t: { a: 1, b: { c: 2, d: 3 } }, l: [9], f: formateador, n: 1 });
    expect(a).toEqual({ t: { a: 1, b: { c: 2 } }, l: [1, 2], f: 'uno', n: 1 });
  });

  it('esObjetoPlano distingue literales de arreglos, null, fechas y clases', () => {
    expect(esObjetoPlano({})).toBe(true);
    expect(esObjetoPlano(Object.create(null))).toBe(true);
    expect(esObjetoPlano([])).toBe(false);
    expect(esObjetoPlano(null)).toBe(false);
    expect(esObjetoPlano(new Date())).toBe(false);
    expect(esObjetoPlano('texto')).toBe(false);
  });
});

describe('combinarOpciones (GR-01, GR-02)', () => {
  it('las opciones propias mandan clave a clave y la base aporta lo demás', () => {
    const combinadas = combinarOpciones(base(), { series: [{ type: 'bar', data: [1] }], animation: false }) as Record<string, unknown>;
    expect(combinadas['series']).toEqual([{ type: 'bar', data: [1] }]);
    expect(combinadas['animation']).toBe(false);
    expect(combinadas['aria']).toEqual({ enabled: true, decal: { show: true } });
  });

  it('un tooltip propio conserva el fondo, el borde y el texto del tema (Operación, Uso y mapas)', () => {
    const formatter = (p: unknown) => String(p);
    const combinadas = combinarOpciones(base(), { tooltip: { trigger: 'axis', formatter, textStyle: { fontSize: 12 } } }) as Record<string, unknown>;
    expect(combinadas['tooltip']).toEqual({
      backgroundColor: paleta.fondo,
      borderColor: paleta.borde,
      borderWidth: 1,
      trigger: 'axis',
      formatter,
      textStyle: { color: paleta.texto, fontFamily: paleta.fuente, fontSize: 12 },
    });
  });

  it('grid, aria, textStyle y legend propios se combinan en profundidad con la base', () => {
    const combinadas = combinarOpciones(base(), {
      grid: { top: 16, bottom: 56 },
      aria: { decal: { show: false } },
      textStyle: { fontSize: 11 },
      legend: { show: true, top: 0 },
      series: [{ type: 'bar' }],
    }) as Record<string, unknown>;
    expect(combinadas['grid']).toEqual({ left: 8, right: 8, top: 16, bottom: 56, containLabel: true });
    expect(combinadas['aria']).toEqual({ enabled: true, decal: { show: false } });
    expect(combinadas['textStyle']).toEqual({ fontFamily: paleta.fuente, color: paleta.texto, fontSize: 11 });
    expect(combinadas['legend']).toEqual({ textStyle: { color: paleta.textoSecundario }, show: true, top: 0 });
  });

  it('el estilo de ejes solo llega a los ejes que declara la gráfica, sea objeto o arreglo, y lo propio manda', () => {
    const sinEjes = combinarOpciones(base(), { series: [{ type: 'map' }] }, ejes()) as Record<string, unknown>;
    expect(sinEjes).not.toHaveProperty('xAxis');
    expect(sinEjes).not.toHaveProperty('yAxis');

    const conEjes = combinarOpciones(
      base(),
      {
        xAxis: { type: 'category', data: ['a'], axisLabel: { rotate: 30 } },
        yAxis: [{ type: 'value', splitLine: { show: false } }, 'raro'],
        series: [{ type: 'bar' }],
      },
      ejes(),
    ) as Record<string, unknown>;
    const x = conEjes['xAxis'] as Record<string, Record<string, unknown>>;
    expect(x['type']).toBe('category');
    expect(x['axisLabel']).toEqual({ color: paleta.textoSecundario, rotate: 30 });
    expect(x['axisLine']).toEqual({ lineStyle: { color: paleta.borde, width: 1, type: 'solid' } });
    const [y, raro] = conEjes['yAxis'] as [Record<string, Record<string, unknown>>, unknown];
    expect(y['splitLine']).toEqual({ show: false, lineStyle: { color: paleta.borde, width: 1, type: 'solid' } });
    expect(raro).toBe('raro');

    // Sin estilo de ejes, los de la gráfica quedan tal cual.
    const crudo = combinarOpciones(base(), { xAxis: { type: 'value' } }) as Record<string, unknown>;
    expect(crudo['xAxis']).toEqual({ type: 'value' });
  });

  it('leyenda automática: oculta con una serie (y el lienzo sube a 16 px), visible con dos o más', () => {
    const una = combinarOpciones(base(), { series: [{ type: 'line' }] }) as Record<string, Record<string, unknown>>;
    expect(una['legend']!['show']).toBe(false);
    expect(una['grid']!['top']).toBe(16);

    const objeto = combinarOpciones(base(), { series: { type: 'line' } }) as Record<string, Record<string, unknown>>;
    expect(objeto['legend']!['show']).toBe(false);

    const ninguna = combinarOpciones(base(), {}) as Record<string, Record<string, unknown>>;
    expect(ninguna['legend']!['show']).toBe(false);

    const dos = combinarOpciones(base(), { series: [{ type: 'bar' }, { type: 'bar' }] }) as Record<string, Record<string, unknown>>;
    expect(dos['legend']).toEqual({ textStyle: { color: paleta.textoSecundario }, show: true });
    expect(dos['grid']!['top']).toBe(40);

    // Una gráfica que fija su margen superior lo conserva aunque no haya leyenda.
    const conMargen = combinarOpciones(base(), { grid: { top: 24 }, series: [{ type: 'bar' }] }) as Record<string, Record<string, unknown>>;
    expect(conMargen['grid']!['top']).toBe(24);
  });

  it('una leyenda declarada manda: show explícito o un arreglo de leyendas; sin leyenda en la base no se inventa', () => {
    const oculta = combinarOpciones(base(), { legend: { show: false }, series: [{}, {}] }) as Record<string, Record<string, unknown>>;
    expect(oculta['legend']!['show']).toBe(false);
    expect(oculta['grid']!['top']).toBe(40);

    const visible = combinarOpciones(base(), { legend: { show: true }, series: [{}] }) as Record<string, Record<string, unknown>>;
    expect(visible['legend']!['show']).toBe(true);

    const arreglo = combinarOpciones(base(), { legend: [{ top: 0 }, { bottom: 0 }], series: [{}] }) as Record<string, unknown>;
    expect(arreglo['legend']).toEqual([
      { textStyle: { color: paleta.textoSecundario }, top: 0 },
      { textStyle: { color: paleta.textoSecundario }, bottom: 0 },
    ]);

    const sinBase = combinarOpciones({ grid: { top: 40 } }, { series: [{}] }) as Record<string, unknown>;
    expect(sinBase).not.toHaveProperty('legend');
    expect(sinBase['grid']).toEqual({ top: 40 });

    const baseSinGrid = combinarOpciones({ legend: {} }, { series: [{}] }) as Record<string, unknown>;
    expect(baseSinGrid).not.toHaveProperty('grid');
  });

  it('no muta la base ni las opciones propias', () => {
    const b = base();
    const copiaBase = structuredClone(b);
    const propias = { tooltip: { trigger: 'axis' }, xAxis: { type: 'category' }, series: [{ type: 'bar' }] };
    const copiaPropias = structuredClone(propias);
    combinarOpciones(b, propias, ejes());
    expect(b).toEqual(copiaBase);
    expect(propias).toEqual(copiaPropias);
  });

  it('una clave profunda que la base no tiene se toma tal cual de la gráfica', () => {
    const combinadas = combinarOpciones({ color: [] }, { tooltip: { trigger: 'item' } }) as Record<string, unknown>;
    expect(combinadas['tooltip']).toEqual({ trigger: 'item' });
    const escalar = combinarOpciones(base(), { tooltip: 'desactivado' as unknown as Record<string, unknown> }) as Record<string, unknown>;
    expect(escalar['tooltip']).toBe('desactivado');
  });

  it('fusiona `grid` y `legend` en profundidad: la base aporta defaults y las propias pisan solo sus claves', () => {
    const b = opcionesBase(leerPaletaGraficas(estiloFalso()), false);
    const textStyleBase = { color: `valor(${TOKENS_BASE.textoSecundario})` };
    const legendBase = { textStyle: textStyleBase };

    // Serie única: `show: false` propio no borra el `textStyle` de marca de la base.
    const apagada = combinarOpciones(b, { legend: { show: false }, series: [] }) as Record<string, unknown>;
    expect(apagada['legend']).toEqual({ ...legendBase, show: false });

    // Multi-serie: un `grid` propio con solo `top` conserva el resto de la rejilla de la base.
    const conBanda = combinarOpciones(b, { legend: { show: true, top: 0 }, grid: { top: 56 } }) as Record<string, unknown>;
    expect(conBanda['legend']).toMatchObject({ ...legendBase, show: true, top: 0 });
    expect(conBanda['grid']).toEqual({ left: 8, right: 8, top: 56, bottom: 8, containLabel: true });

    // No muta las entradas.
    expect((b['legend'] as Record<string, unknown>)['show']).toBeUndefined();
    expect((b['grid'] as Record<string, unknown>)['top']).toBe(40);
  });
});

describe('describirAria (E3.1)', () => {
  const RESUMEN = 'Precisión, recall y F1 por categoría de fraude, en porcentaje';

  it('pone el resumen en español como descripción de aria.label y conserva enabled y decal de la base', () => {
    const opciones = describirAria(combinarOpciones(base(), { series: [{ type: 'bar', data: [1] }] }), RESUMEN) as Record<string, unknown>;
    expect(opciones['aria']).toEqual({ enabled: true, decal: { show: true }, label: { enabled: true, description: RESUMEN } });
    expect(opciones['series']).toEqual([{ type: 'bar', data: [1] }]);
  });

  it('respeta el aria propio de una gráfica (el mapa apaga el decal) y aun así le entrega el resumen', () => {
    const propias = { series: [{ type: 'map', data: [] }], aria: { enabled: true, decal: { show: false } } };
    const opciones = describirAria(propias, 'Mapa de calor con 4 celdas') as Record<string, unknown>;
    expect(opciones['aria']).toEqual({ enabled: true, decal: { show: false }, label: { enabled: true, description: 'Mapa de calor con 4 celdas' } });
    // La entrada no se muta: la gráfica puede reutilizar su objeto.
    expect(propias.aria).toEqual({ enabled: true, decal: { show: false } });
  });

  it('sin aria previo lo crea solo con la etiqueta', () => {
    const opciones = describirAria({ series: [] }, RESUMEN) as Record<string, unknown>;
    expect(opciones['aria']).toEqual({ label: { enabled: true, description: RESUMEN } });
  });

  it('con un resumen vacío apaga la etiqueta automática: nunca la descripción en inglés de ECharts', () => {
    const opciones = describirAria({ aria: { enabled: true, decal: { show: true } } }, '') as Record<string, unknown>;
    expect(opciones['aria']).toEqual({ enabled: true, decal: { show: true }, label: { enabled: false } });
  });
});
