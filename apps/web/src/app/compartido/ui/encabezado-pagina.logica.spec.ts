import { MIGA_INICIO, destinoVolver, esClicSimple, trazarMigas, type ClicEnlace } from './encabezado-pagina.logica';

const CENTRO = { etiqueta: 'Centro de privacidad', ruta: '/privacidad' };
const OTRA = { etiqueta: 'Otra', ruta: '/privacidad/otra' };

describe('trazarMigas', () => {
  it('empieza en «Inicio» y conserva el orden de las intermedias', () => {
    expect(trazarMigas([CENTRO, OTRA])).toEqual([MIGA_INICIO, CENTRO, OTRA]);
  });

  it('sin intermedias es solo «Inicio»; una intermedia que repite la raíz no la duplica', () => {
    expect(trazarMigas([])).toEqual([{ etiqueta: 'Inicio', ruta: '/' }]);
    expect(trazarMigas([{ etiqueta: 'Portada', ruta: '/' }, CENTRO])).toEqual([MIGA_INICIO, CENTRO]);
  });
});

describe('destinoVolver', () => {
  it('null quita «Volver»; una ruta explícita manda sobre las migas', () => {
    expect(destinoVolver(null, [MIGA_INICIO, CENTRO])).toBeNull();
    expect(destinoVolver('/reportar', [MIGA_INICIO, CENTRO])).toBe('/reportar');
  });

  it('sin ruta explícita vuelve al padre: la última miga, o «Inicio» si no hay ninguna', () => {
    expect(destinoVolver(undefined, [MIGA_INICIO, CENTRO])).toBe('/privacidad');
    expect(destinoVolver(undefined, [MIGA_INICIO])).toBe('/');
    expect(destinoVolver(undefined, [])).toBe('/');
  });
});

describe('esClicSimple', () => {
  const clic = (cambios: Partial<ClicEnlace> = {}): ClicEnlace => ({
    button: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...cambios,
  });

  it('solo el botón principal sin modificadores lo resuelve la app', () => {
    expect(esClicSimple(clic())).toBe(true);
  });

  it.each([
    ['botón central', { button: 1 }],
    ['botón secundario', { button: 2 }],
    ['Ctrl', { ctrlKey: true }],
    ['Cmd', { metaKey: true }],
    ['Mayús', { shiftKey: true }],
    ['Alt', { altKey: true }],
  ] as const)('%s queda para el navegador (otra pestaña o ventana)', (_nombre, cambios) => {
    expect(esClicSimple(clic(cambios))).toBe(false);
  });
});
