import {
  CLAVE_ACCESIBILIDAD,
  MOTORES_VOZ,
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
  voz: { velocidad: 1.25, motor: 'qtpillo', leer_seleccion: true },
};
const VOZ_POR_DEFECTO = { velocidad: 1, motor: 'automatica', leer_seleccion: false };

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
      voz: VOZ_POR_DEFECTO,
    });
    expect(Object.isFrozen(PREFERENCIAS_POR_DEFECTO)).toBe(true);
    expect(Object.isFrozen(PREFERENCIAS_POR_DEFECTO.voz)).toBe(true);
    expect(MOTORES_VOZ).toEqual(['automatica', 'dispositivo', 'qtpillo']);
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
    expect(normalizarPreferencias({ esquema: 1, voz: null }).voz).toEqual(VOZ_POR_DEFECTO);
    expect(normalizarPreferencias({ esquema: 1, voz: [0.75] }).voz).toEqual(VOZ_POR_DEFECTO);
    expect(normalizarPreferencias({ esquema: 1, voz: { velocidad: 0.75, otra: 1 } }).voz).toEqual({ ...VOZ_POR_DEFECTO, velocidad: 0.75 });
  });

  it('lo guardado antes del motor y la selección ({ velocidad }) se lee con automática y sin leer la selección', () => {
    const viejo = JSON.stringify({ ...PREFERENCIAS_POR_DEFECTO, contraste: 'alto', voz: { velocidad: 1.25 } });
    expect(leerPreferencias(viejo).voz).toEqual({ velocidad: 1.25, motor: 'automatica', leer_seleccion: false });
    expect(leerPreferencias(viejo).contraste).toBe('alto');
  });

  it('un subcampo de la voz inválido toma su valor por defecto sin tirar los demás', () => {
    expect(normalizarPreferencias({ esquema: 1, voz: { velocidad: 2, motor: 'dispositivo', leer_seleccion: true } }).voz).toEqual({
      velocidad: 1,
      motor: 'dispositivo',
      leer_seleccion: true,
    });
    expect(normalizarPreferencias({ esquema: 1, voz: { velocidad: 0.75, motor: 'remota', leer_seleccion: 'si' } }).voz).toEqual({
      ...VOZ_POR_DEFECTO,
      velocidad: 0.75,
    });
  });
});

describe('combinarPreferencias', () => {
  it('aplica solo los campos con valor admitido y conserva los demás', () => {
    const actual = combinarPreferencias(PREFERENCIAS_POR_DEFECTO, { texto: 'grande', lectura_facil: true });
    expect(actual).toEqual({ ...PREFERENCIAS_POR_DEFECTO, texto: 'grande', lectura_facil: true });
    const invalido = combinarPreferencias(actual, { texto: 'enorme' as never, contraste: 'maximo' as never, voz: { velocidad: 3 as never } });
    expect(invalido).toEqual(actual);
    expect(combinarPreferencias(actual, { voz: { velocidad: 0.75 } }).voz).toEqual({ ...VOZ_POR_DEFECTO, velocidad: 0.75 });
    expect(combinarPreferencias(actual, {})).toEqual(actual);
  });

  it('la voz parcial se mezcla con la vigente: cambiar un subcampo conserva los otros', () => {
    const conVoz = combinarPreferencias(PREFERENCIAS_POR_DEFECTO, { voz: { motor: 'qtpillo', leer_seleccion: true } });
    expect(conVoz.voz).toEqual({ velocidad: 1, motor: 'qtpillo', leer_seleccion: true });
    expect(combinarPreferencias(conVoz, { voz: { velocidad: 1.25 } }).voz).toEqual({ velocidad: 1.25, motor: 'qtpillo', leer_seleccion: true });
    expect(combinarPreferencias(conVoz, { voz: { leer_seleccion: false, motor: 'nada' as never } }).voz).toEqual({
      velocidad: 1,
      motor: 'qtpillo',
      leer_seleccion: false,
    });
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
    expect(mismasPreferencias(TODAS, { ...TODAS, voz: { ...TODAS.voz, velocidad: 1 } })).toBe(false);
    expect(mismasPreferencias(TODAS, { ...TODAS, voz: { ...TODAS.voz, motor: 'dispositivo' } })).toBe(false);
    expect(mismasPreferencias(TODAS, { ...TODAS, voz: { ...TODAS.voz, leer_seleccion: false } })).toBe(false);
    expect(mismasPreferencias(TODAS, { ...TODAS, lectura_facil: false })).toBe(false);
    expect(sonPorDefecto(PREFERENCIAS_POR_DEFECTO)).toBe(true);
    expect(sonPorDefecto(normalizarPreferencias({ esquema: 1, voz: { velocidad: 1 } }))).toBe(true);
    expect(sonPorDefecto({ ...PREFERENCIAS_POR_DEFECTO, voz: { ...VOZ_POR_DEFECTO, velocidad: 0.75 } } as PreferenciasAccesibilidad)).toBe(false);
    expect(sonPorDefecto({ ...PREFERENCIAS_POR_DEFECTO, voz: { ...VOZ_POR_DEFECTO, motor: 'dispositivo' } } as PreferenciasAccesibilidad)).toBe(false);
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
    // Los ajustes de la voz no son preferencias medidas en la instantánea.
    expect(preferenciasActivas({ ...PREFERENCIAS_POR_DEFECTO, voz: { velocidad: 1.25, motor: 'qtpillo', leer_seleccion: true } })).toEqual([]);
  });

  it('al cambiar, solo lo que pasa a estar activo; desactivar no se mide', () => {
    const grande = { ...PREFERENCIAS_POR_DEFECTO, texto: 'grande' as const };
    expect(preferenciasActivadas(PREFERENCIAS_POR_DEFECTO, grande)).toEqual(['texto_grande']);
    expect(preferenciasActivadas(grande, { ...grande, texto: 'maximo' })).toEqual(['texto_maximo']);
    expect(preferenciasActivadas(TODAS, PREFERENCIAS_POR_DEFECTO)).toEqual([]);
    expect(preferenciasActivadas(grande, { ...grande, contraste: 'alto', lectura_facil: true })).toEqual(['contraste_alto', 'lectura_facil']);
  });

  it('activar la lectura de la selección se mide como lector_voz; el motor, la velocidad o desactivarla no', () => {
    const conSeleccion = combinarPreferencias(PREFERENCIAS_POR_DEFECTO, { voz: { leer_seleccion: true } });
    expect(preferenciasActivadas(PREFERENCIAS_POR_DEFECTO, conSeleccion)).toEqual(['lector_voz']);
    expect(preferenciasActivadas(conSeleccion, PREFERENCIAS_POR_DEFECTO)).toEqual([]);
    expect(preferenciasActivadas(conSeleccion, combinarPreferencias(conSeleccion, { voz: { motor: 'qtpillo', velocidad: 0.75 } }))).toEqual([]);
    expect(preferenciasActivadas(PREFERENCIAS_POR_DEFECTO, combinarPreferencias(conSeleccion, { texto: 'grande' }))).toEqual(['texto_grande', 'lector_voz']);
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
