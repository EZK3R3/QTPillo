import {
  TOKENS_BASE,
  TOKENS_CATEGORICOS,
  TOKENS_SECUENCIALES,
  combinarOpciones,
  describirAria,
  leerPaletaGraficas,
  opcionesBase,
  type EstiloTokens,
} from './tema-graficas';

/** Estilo falso: cada token devuelve su propio nombre con espacios alrededor, para comprobar el recorte. */
function estiloFalso(vacios: readonly string[] = []): EstiloTokens {
  return { getPropertyValue: (token: string) => (vacios.includes(token) ? '' : `  valor(${token})  `) };
}

describe('leerPaletaGraficas', () => {
  it('lee seis tokens categóricos, tres secuenciales y los de texto, borde, fondo y fuente', () => {
    const paleta = leerPaletaGraficas(estiloFalso());
    expect(TOKENS_CATEGORICOS).toHaveLength(6);
    expect(TOKENS_SECUENCIALES).toHaveLength(3);
    expect(paleta.categorica).toEqual(TOKENS_CATEGORICOS.map((t) => `valor(${t})`));
    expect(paleta.secuencial).toEqual(TOKENS_SECUENCIALES.map((t) => `valor(${t})`));
    expect(paleta.texto).toBe(`valor(${TOKENS_BASE.texto})`);
    expect(paleta.textoSecundario).toBe(`valor(${TOKENS_BASE.textoSecundario})`);
    expect(paleta.borde).toBe(`valor(${TOKENS_BASE.borde})`);
    expect(paleta.fondo).toBe(`valor(${TOKENS_BASE.fondo})`);
    expect(paleta.fuente).toBe(`valor(${TOKENS_BASE.fuente})`);
  });

  it('solo usa tokens --qx-* existentes en tokens.css (con variante oscura para las series)', () => {
    for (const token of [...TOKENS_CATEGORICOS, ...TOKENS_SECUENCIALES, ...Object.values(TOKENS_BASE)]) {
      expect(token).toMatch(/^--qx-[a-z-]+$/);
    }
    expect(new Set(TOKENS_CATEGORICOS).size).toBe(6);
  });

  it('un token ausente queda vacío y no inventa un color', () => {
    const paleta = leerPaletaGraficas(estiloFalso(['--qx-info']));
    expect(paleta.categorica[1]).toBe('');
  });
});

describe('opcionesBase', () => {
  const paleta = leerPaletaGraficas(estiloFalso());

  it('activa aria con decal, usa la paleta y la fuente de marca y no lleva colores literales', () => {
    const opciones = opcionesBase(paleta, false) as Record<string, unknown>;
    expect(opciones['aria']).toEqual({ enabled: true, decal: { show: true } });
    expect(opciones['color']).toEqual(paleta.categorica);
    expect(opciones['backgroundColor']).toBe('transparent');
    expect(opciones['textStyle']).toEqual({ fontFamily: paleta.fuente, color: paleta.texto });
    expect(JSON.stringify(opciones)).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it('apaga la animación con movimiento reducido (del dispositivo o de los ajustes de accesibilidad)', () => {
    expect((opcionesBase(paleta, true) as Record<string, unknown>)['animation']).toBe(false);
    expect((opcionesBase(paleta, false) as Record<string, unknown>)['animation']).toBe(true);
  });
});

describe('combinarOpciones', () => {
  it('las opciones propias mandan clave a clave y la base aporta lo demás', () => {
    const base = opcionesBase(leerPaletaGraficas(estiloFalso()), false);
    const combinadas = combinarOpciones(base, { series: [{ type: 'bar', data: [1] }], animation: false }) as Record<
      string,
      unknown
    >;
    expect(combinadas['series']).toEqual([{ type: 'bar', data: [1] }]);
    expect(combinadas['animation']).toBe(false);
    expect(combinadas['aria']).toEqual({ enabled: true, decal: { show: true } });
  });

  it('fusiona `grid` y `legend` en profundidad: la base aporta defaults y las propias pisan solo sus claves', () => {
    const base = opcionesBase(leerPaletaGraficas(estiloFalso()), false);
    const textStyleBase = { color: `valor(${TOKENS_BASE.textoSecundario})` };
    const legendBase = { textStyle: textStyleBase };

    // Serie única: `show: false` propio no borra el `textStyle` de marca de la base.
    const apagada = combinarOpciones(base, { legend: { show: false }, series: [] }) as Record<string, unknown>;
    expect(apagada['legend']).toEqual({ ...legendBase, show: false });

    // Multi-serie: un `grid` propio con solo `top` conserva el resto de la rejilla de la base.
    const conBanda = combinarOpciones(base, { legend: { show: true, top: 0 }, grid: { top: 56 } }) as Record<string, unknown>;
    expect(conBanda['legend']).toMatchObject({ ...legendBase, show: true, top: 0 });
    expect(conBanda['grid']).toEqual({ left: 8, right: 8, top: 56, bottom: 8, containLabel: true });

    // No muta las entradas.
    expect((base['legend'] as Record<string, unknown>)['show']).toBeUndefined();
    expect((base['grid'] as Record<string, unknown>)['top']).toBe(40);
  });
});

describe('describirAria (E3.1)', () => {
  const RESUMEN = 'Precisión, recall y F1 por categoría de fraude, en porcentaje';

  it('pone el resumen en español como descripción de aria.label y conserva enabled y decal de la base', () => {
    const base = opcionesBase(leerPaletaGraficas(estiloFalso()), false);
    const opciones = describirAria(combinarOpciones(base, { series: [{ type: 'bar', data: [1] }] }), RESUMEN) as Record<string, unknown>;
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
