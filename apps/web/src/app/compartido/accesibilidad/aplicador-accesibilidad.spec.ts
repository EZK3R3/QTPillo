import { vi } from 'vitest';

import { CLAVE_ACCESIBILIDAD, PREFERENCIAS_POR_DEFECTO, TAMANOS_TEXTO, atributosDom, leerPreferencias } from './accesibilidad.logica';
import { CLAVE_ACCESIBILIDAD as CLAVE_APLICADOR, aplicarPreferenciasGuardadas, iniciarAplicador } from './aplicador-accesibilidad';

const raiz = () => document.documentElement;
const ATRIBUTOS = ['data-texto', 'data-contraste', 'data-espaciado', 'data-enlaces', 'data-movimiento', 'data-lectura-facil'];

describe('aplicador de accesibilidad (bundle inicial)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    for (const a of ATRIBUTOS) raiz().removeAttribute(a);
  });

  it('aplica lo guardado y, sin nada guardado, no pone atributos', () => {
    aplicarPreferenciasGuardadas(document);
    expect(ATRIBUTOS.some((a) => raiz().hasAttribute(a))).toBe(false);
    localStorage.setItem(CLAVE_ACCESIBILIDAD, JSON.stringify({ ...PREFERENCIAS_POR_DEFECTO, espaciado: 'amplio', enlaces: 'subrayados' }));
    aplicarPreferenciasGuardadas(document);
    expect(raiz().getAttribute('data-espaciado')).toBe('amplio');
    expect(raiz().getAttribute('data-enlaces')).toBe('subrayados');
  });

  it('su lector mínimo pone exactamente los mismos atributos que la lógica completa, con cualquier valor guardado', () => {
    expect(CLAVE_ACCESIBILIDAD).toBe(CLAVE_APLICADOR);
    const casos: (string | null)[] = [
      null,
      '',
      '{',
      'null',
      '[]',
      '"texto"',
      '42',
      'true',
      '{"texto":"grande"}',
      '{"esquema":2,"texto":"grande","contraste":"alto"}',
      '{"esquema":"1","contraste":"alto"}',
      JSON.stringify({ esquema: 1, texto: 'maximo', contraste: 'alto', espaciado: 'amplio', enlaces: 'subrayados', movimiento: 'reducido', lectura_facil: true, voz: { velocidad: 1.25 } }),
      JSON.stringify({ esquema: 1, texto: 'gigante', contraste: 'alto', espaciado: true, enlaces: 'subrayados', movimiento: 'nunca', lectura_facil: 'si' }),
      JSON.stringify({ esquema: 1, texto: ['grande'], contraste: 'ALTO', espaciado: 'normal', enlaces: null, lectura_facil: 1 }),
      JSON.stringify({ esquema: 1, texto: 'normal', movimiento: 'sistema', lectura_facil: false }),
      ...TAMANOS_TEXTO.map((texto) => JSON.stringify({ esquema: 1, texto })),
    ];
    for (const texto of casos) {
      if (texto === null) localStorage.removeItem(CLAVE_ACCESIBILIDAD);
      else localStorage.setItem(CLAVE_ACCESIBILIDAD, texto);
      aplicarPreferenciasGuardadas(document);
      for (const [atributo, valor] of Object.entries(atributosDom(leerPreferencias(texto)))) {
        expect(raiz().getAttribute(atributo), `${texto} → ${atributo}`).toBe(valor);
      }
    }
  });

  it('con el almacenamiento bloqueado usa los valores por defecto sin lanzar', () => {
    raiz().setAttribute('data-contraste', 'alto');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('bloqueado', 'SecurityError');
    });
    expect(() => aplicarPreferenciasGuardadas(document)).not.toThrow();
    expect(raiz().hasAttribute('data-contraste')).toBe(false);
    expect(() => aplicarPreferenciasGuardadas({ documentElement: raiz(), defaultView: null })).not.toThrow();
  });

  it('vuelve a aplicar cuando otra pestaña cambia los ajustes y deja de escuchar al detenerse', () => {
    const detener = iniciarAplicador(document);
    localStorage.setItem(CLAVE_ACCESIBILIDAD, JSON.stringify({ ...PREFERENCIAS_POR_DEFECTO, texto: 'grande' }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'qtpillo.tema' }));
    expect(raiz().hasAttribute('data-texto')).toBe(false);
    window.dispatchEvent(new StorageEvent('storage', { key: CLAVE_ACCESIBILIDAD }));
    expect(raiz().getAttribute('data-texto')).toBe('grande');
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    expect(raiz().hasAttribute('data-texto')).toBe(false);

    detener();
    localStorage.setItem(CLAVE_ACCESIBILIDAD, JSON.stringify({ ...PREFERENCIAS_POR_DEFECTO, texto: 'maximo' }));
    window.dispatchEvent(new StorageEvent('storage', { key: CLAVE_ACCESIBILIDAD }));
    expect(raiz().hasAttribute('data-texto')).toBe(false);
  });

  it('entrega lo leído a alLeer al arrancar y en cada cambio de otra pestaña ({} si no vale)', () => {
    const leidas: Readonly<Record<string, unknown>>[] = [];
    const guardadas = { ...PREFERENCIAS_POR_DEFECTO, voz: { velocidad: 1, motor: 'automatica', leer_seleccion: true } };
    localStorage.setItem(CLAVE_ACCESIBILIDAD, JSON.stringify(guardadas));
    const detener = iniciarAplicador(document, (g) => leidas.push(g));
    expect(leidas).toEqual([guardadas]);
    localStorage.setItem(CLAVE_ACCESIBILIDAD, '{roto');
    window.dispatchEvent(new StorageEvent('storage', { key: CLAVE_ACCESIBILIDAD }));
    expect(leidas.at(-1)).toEqual({});
    detener();
    expect(aplicarPreferenciasGuardadas({ documentElement: raiz(), defaultView: null })).toEqual({});
  });
});
