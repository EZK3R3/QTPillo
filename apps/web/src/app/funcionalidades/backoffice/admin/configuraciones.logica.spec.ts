import {
  CLAVES_CONFIGURACION,
  CLAVES_DEL_PERFIL,
  ESQUEMA_POR_CLAVE,
  avisoPublicacion,
  diffJson,
  esClaveConfiguracion,
  formatearJson,
  formatearValorDiff,
  kBajoPiso,
  metasDuplicadas,
  parsearJson,
  validarConfiguracion,
} from './configuraciones.logica';

describe('claves y esquemas', () => {
  it('cubre las nueve claves del dominio con un esquema cada una', () => {
    expect(CLAVES_CONFIGURACION).toHaveLength(9);
    expect(new Set(Object.values(ESQUEMA_POR_CLAVE)).size).toBe(9);
    expect(esClaveConfiguracion('metas_reto')).toBe(true);
    expect(esClaveConfiguracion('otra')).toBe(false);
    expect(esClaveConfiguracion(null)).toBe(false);
  });

  it('avisa si rige al instante o al publicar un perfil', () => {
    for (const clave of CLAVES_DEL_PERFIL) expect(avisoPublicacion(clave)).toMatch(/perfil de ejecución/);
    expect(avisoPublicacion('mapa_calor')).toMatch(/al instante/);
    expect(avisoPublicacion('metas_reto')).toMatch(/al instante/);
  });
});

describe('parsearJson', () => {
  it('acepta objetos y rechaza JSON roto, listas y valores sueltos', () => {
    expect(parsearJson('{"version":1,"k_minimo":5}')).toEqual({ ok: true, valor: { version: 1, k_minimo: 5 } });
    expect(parsearJson('{version:1}')).toMatchObject({ ok: false, codigo: 'ADM-JSON' });
    expect(parsearJson('[1,2]')).toMatchObject({ ok: false, codigo: 'ADM-JSON' });
    expect(parsearJson('null')).toMatchObject({ ok: false, codigo: 'ADM-JSON' });
    expect(parsearJson('7')).toMatchObject({ ok: false, codigo: 'ADM-JSON' });
  });
});

describe('metasDuplicadas', () => {
  const meta = (familia: string, metrica: string, tipo = 'total', valor = 'total') => ({ familia, metrica, dimension_tipo: tipo, dimension_valor: valor });

  it('detecta la combinación repetida y tolera valores que no son metas', () => {
    expect(metasDuplicadas({ metas: [meta('fraude', 'f1'), meta('fraude', 'f1')] })).toEqual(['fraude / f1 / total / total']);
    expect(metasDuplicadas({ metas: [meta('fraude', 'f1'), meta('fraude', 'f1', 'categoria', 'ia_generada')] })).toEqual([]);
    expect(metasDuplicadas({ metas: 'no' })).toEqual([]);
    expect(metasDuplicadas(null)).toEqual([]);
    expect(metasDuplicadas({ metas: [null, null] })).toEqual([' /  /  / ']);
  });
});

describe('diffJson', () => {
  it('es determinista, recorre objetos y listas y señala agregados, eliminados y cambios', () => {
    const anterior = { b: 1, a: { x: [1, 2, 3], y: 'igual' }, z: true };
    const nuevo = { a: { x: [1, 9], y: 'igual', w: null }, b: 2 };
    expect(diffJson(anterior, nuevo)).toEqual([
      { ruta: '/a/w', tipo: 'agregado', antes: undefined, despues: null },
      { ruta: '/a/x/1', tipo: 'cambiado', antes: 2, despues: 9 },
      { ruta: '/a/x/2', tipo: 'eliminado', antes: 3, despues: undefined },
      { ruta: '/b', tipo: 'cambiado', antes: 1, despues: 2 },
      { ruta: '/z', tipo: 'eliminado', antes: true, despues: undefined },
    ]);
    expect(diffJson(anterior, JSON.parse(JSON.stringify(anterior)))).toEqual([]);
  });

  it('un cambio de tipo en la raíz es un solo cambio y escapa los punteros', () => {
    expect(diffJson({ a: 1 }, [1])).toEqual([{ ruta: '/', tipo: 'cambiado', antes: { a: 1 }, despues: [1] }]);
    expect(diffJson({ 'a/b': 1 }, { 'a/b': 2 })[0]?.ruta).toBe('/a~1b');
    expect(diffJson([], [1])).toEqual([{ ruta: '/0', tipo: 'agregado', antes: undefined, despues: 1 }]);
  });
});

describe('formato y piso de k', () => {
  it('formatea el JSON con dos espacios y compacta los valores del diff', () => {
    expect(formatearJson({ a: 1 })).toBe('{\n  "a": 1\n}');
    expect(formatearValorDiff(undefined)).toBe('—');
    expect(formatearValorDiff({ a: 1 })).toBe('{"a":1}');
    expect(formatearValorDiff('x'.repeat(100))).toHaveLength(78);
  });

  it('detecta k_minimo por debajo del piso solo en mapa_calor', () => {
    expect(kBajoPiso('mapa_calor', { version: 1, k_minimo: 3 })).toBe(3);
    expect(kBajoPiso('mapa_calor', { version: 1, k_minimo: 5 })).toBeNull();
    expect(kBajoPiso('mapa_calor', { version: 1, k_minimo: 2.5 })).toBeNull();
    expect(kBajoPiso('metas_reto', { k_minimo: 1 })).toBeNull();
    expect(kBajoPiso('mapa_calor', null)).toBeNull();
  });
});

describe('validarConfiguracion', () => {
  it('valida contra el esquema de la clave y añade las metas duplicadas', async () => {
    expect(await validarConfiguracion('mapa_calor', { version: 1, k_minimo: 5 })).toEqual([]);
    const errores = await validarConfiguracion('mapa_calor', { version: 1, k_minimo: 0, extra: true });
    expect(errores.map((e) => e.ruta).sort()).toEqual(['/extra', '/k_minimo']);

    const meta = { familia: 'integridad', metrica: 'tasa_integridad', dimension_tipo: 'total', dimension_valor: 'total', objetivo: 1, sentido: 'mayor_mejor', fuente: null };
    expect(await validarConfiguracion('metas_reto', { version: 1, metas: [meta] })).toEqual([]);
    const repetidas = await validarConfiguracion('metas_reto', { version: 1, metas: [meta, meta] });
    expect(repetidas).toEqual([{ ruta: '/metas', mensaje: 'Meta repetida: integridad / tasa_integridad / total / total' }]);
  });
});
