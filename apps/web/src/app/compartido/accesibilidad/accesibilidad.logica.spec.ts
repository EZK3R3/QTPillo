import {
  CLAVE_ACCESIBILIDAD,
  PREFERENCIAS_POR_DEFECTO,
  TAMANOS_TEXTO,
  VELOCIDADES_VOZ,
  aplicarAtributos,
  atributosDom,
  combinarPreferencias,
  leerPreferencias,
  mismasPreferencias,
  movimientoReducidoEfectivo,
  normalizarPreferencias,
  preferenciasActivadas,
  preferenciasActivas,
  serializarPreferencias,
  sonPorDefecto,
  type PreferenciasAccesibilidad,
} from './accesibilidad.logica';

const TODAS: PreferenciasAccesibilidad = {
  esquema: 1,
  texto: 'maximo',
  contraste: 'alto',
  espaciado: 'amplio',
  enlaces: 'subrayados',
  movimiento: 'reducido',
  lectura_facil: true,
  voz: { velocidad: 1.25 },
};

describe('accesibilidad.logica: forma y valores por defecto', () => {
  it('guarda en qtpillo.accesibilidad con esquema 1 y todo en su valor normal', () => {
    expect(CLAVE_ACCESIBILIDAD).toBe('qtpillo.accesibilidad');
    expect(PREFERENCIAS_POR_DEFECTO).toEqual({
      esquema: 1,
      texto: 'normal',
      contraste: 'normal',
      espaciado: 'normal',
      enlaces: 'normal',
      movimiento: 'sistema',
      lectura_facil: false,
      voz: { velocidad: 1 },
    });
    expect(Object.isFrozen(PREFERENCIAS_POR_DEFECTO)).toBe(true);
    expect(TAMANOS_TEXTO).toEqual(['normal', 'grande', 'muy_grande', 'maximo']);
    expect(VELOCIDADES_VOZ).toEqual([0.75, 1, 1.25]);
  });
});

describe('leerPreferencias / normalizarPreferencias (fallo cerrado)', () => {
  it('sin nada guardado, con JSON roto o con otra forma da las preferencias por defecto', () => {
    for (const texto of [null, undefined, '', '{', 'null', '[]', '"texto"', '42', '{"texto":"grande"}', '{"esquema":2,"texto":"grande"}']) {
      expect(leerPreferencias(texto)).toBe(PREFERENCIAS_POR_DEFECTO);
    }
  });

  it('toma cada campo admitido y deja por defecto los inválidos o desconocidos', () => {
    expect(leerPreferencias(JSON.stringify(TODAS))).toEqual(TODAS);
    const mezcla = normalizarPreferencias({
      esquema: 1,
      texto: 'gigante',
      contraste: 'alto',
      espaciado: true,
      enlaces: 'subrayados',
      movimiento: 'nunca',
      lectura_facil: 'si',
      voz: { velocidad: 2 },
      extra: 'se ignora',
    });
    expect(mezcla).toEqual({ ...PREFERENCIAS_POR_DEFECTO, contraste: 'alto', enlaces: 'subrayados' });
    expect(normalizarPreferencias({ esquema: 1, voz: null }).voz).toEqual({ velocidad: 1 });
    expect(normalizarPreferencias({ esquema: 1, voz: { velocidad: 0.75, otra: 1 } }).voz).toEqual({ velocidad: 0.75 });
  });
});

describe('combinarPreferencias', () => {
  it('aplica solo los campos con valor admitido y conserva los demás', () => {
    const actual = combinarPreferencias(PREFERENCIAS_POR_DEFECTO, { texto: 'grande', lectura_facil: true });
    expect(actual).toEqual({ ...PREFERENCIAS_POR_DEFECTO, texto: 'grande', lectura_facil: true });
    const invalido = combinarPreferencias(actual, { texto: 'enorme' as never, contraste: 'maximo' as never, voz: { velocidad: 3 as never } });
    expect(invalido).toEqual(actual);
    expect(combinarPreferencias(actual, { voz: { velocidad: 0.75 } }).voz).toEqual({ velocidad: 0.75 });
    expect(combinarPreferencias(actual, {})).toEqual(actual);
  });

  it('no muta la entrada', () => {
    const copia = structuredClone(TODAS);
    combinarPreferencias(TODAS, { texto: 'normal' });
    expect(TODAS).toEqual(copia);
  });
});

describe('mismasPreferencias, sonPorDefecto y serializarPreferencias', () => {
  it('compara campo a campo, incluida la velocidad de la voz', () => {
    expect(mismasPreferencias(TODAS, structuredClone(TODAS))).toBe(true);
    expect(mismasPreferencias(TODAS, { ...TODAS, voz: { velocidad: 1 } })).toBe(false);
    expect(mismasPreferencias(TODAS, { ...TODAS, lectura_facil: false })).toBe(false);
    expect(sonPorDefecto(PREFERENCIAS_POR_DEFECTO)).toBe(true);
    expect(sonPorDefecto({ ...PREFERENCIAS_POR_DEFECTO, voz: { velocidad: 0.75 } })).toBe(false);
  });

  it('todo por defecto no se guarda (se borra la clave); lo demás se guarda completo y se relee igual', () => {
    expect(serializarPreferencias(PREFERENCIAS_POR_DEFECTO)).toBeNull();
    const texto = serializarPreferencias(TODAS);
    expect(texto).not.toBeNull();
    expect(JSON.parse(texto!)).toEqual(TODAS);
    expect(leerPreferencias(texto)).toEqual(TODAS);
  });
});

describe('atributosDom y aplicarAtributos', () => {
  it('por defecto ningún atributo; cada preferencia activa escribe el suyo', () => {
    expect(Object.values(atributosDom(PREFERENCIAS_POR_DEFECTO)).every((v) => v === null)).toBe(true);
    expect(atributosDom(TODAS)).toEqual({
      'data-texto': 'maximo',
      'data-contraste': 'alto',
      'data-espaciado': 'amplio',
      'data-enlaces': 'subrayados',
      'data-movimiento': 'reducido',
      'data-lectura-facil': 'si',
    });
    expect(atributosDom({ ...PREFERENCIAS_POR_DEFECTO, texto: 'muy_grande' })['data-texto']).toBe('muy_grande');
  });

  it('escribe y quita los atributos del elemento sin tocar los demás (data-theme)', () => {
    const raiz = document.createElement('html');
    raiz.setAttribute('data-theme', 'dark');
    aplicarAtributos(raiz, TODAS);
    expect(raiz.getAttribute('data-contraste')).toBe('alto');
    expect(raiz.getAttribute('data-lectura-facil')).toBe('si');
    aplicarAtributos(raiz, { ...TODAS, contraste: 'normal', lectura_facil: false });
    expect(raiz.hasAttribute('data-contraste')).toBe(false);
    expect(raiz.hasAttribute('data-lectura-facil')).toBe(false);
    expect(raiz.getAttribute('data-texto')).toBe('maximo');
    aplicarAtributos(raiz, PREFERENCIAS_POR_DEFECTO);
    expect(raiz.getAttributeNames()).toEqual(['data-theme']);
  });
});

describe('preferencias medidas (eventos_uso.v1)', () => {
  it('nombra las activas en orden estable con el enum del contrato; lo por defecto no cuenta', () => {
    expect(preferenciasActivas(PREFERENCIAS_POR_DEFECTO)).toEqual([]);
    expect(preferenciasActivas(TODAS)).toEqual([
      'texto_maximo',
      'contraste_alto',
      'espaciado_amplio',
      'enlaces_subrayados',
      'movimiento_reducido',
      'lectura_facil',
    ]);
    expect(preferenciasActivas({ ...PREFERENCIAS_POR_DEFECTO, texto: 'grande' })).toEqual(['texto_grande']);
    expect(preferenciasActivas({ ...PREFERENCIAS_POR_DEFECTO, texto: 'muy_grande' })).toEqual(['texto_muy_grande']);
    // La velocidad de la voz no es una preferencia medida.
    expect(preferenciasActivas({ ...PREFERENCIAS_POR_DEFECTO, voz: { velocidad: 1.25 } })).toEqual([]);
  });

  it('al cambiar, solo lo que pasa a estar activo; desactivar no se mide', () => {
    const grande = { ...PREFERENCIAS_POR_DEFECTO, texto: 'grande' as const };
    expect(preferenciasActivadas(PREFERENCIAS_POR_DEFECTO, grande)).toEqual(['texto_grande']);
    expect(preferenciasActivadas(grande, { ...grande, texto: 'maximo' })).toEqual(['texto_maximo']);
    expect(preferenciasActivadas(TODAS, PREFERENCIAS_POR_DEFECTO)).toEqual([]);
    expect(preferenciasActivadas(grande, { ...grande, contraste: 'alto', lectura_facil: true })).toEqual(['contraste_alto', 'lectura_facil']);
  });
});

describe('movimientoReducidoEfectivo', () => {
  it('la preferencia manda; si sigue al sistema, manda prefers-reduced-motion', () => {
    const reducido = { ...PREFERENCIAS_POR_DEFECTO, movimiento: 'reducido' as const };
    expect(movimientoReducidoEfectivo(reducido, false)).toBe(true);
    expect(movimientoReducidoEfectivo(PREFERENCIAS_POR_DEFECTO, true)).toBe(true);
    expect(movimientoReducidoEfectivo(PREFERENCIAS_POR_DEFECTO, false)).toBe(false);
  });
});
