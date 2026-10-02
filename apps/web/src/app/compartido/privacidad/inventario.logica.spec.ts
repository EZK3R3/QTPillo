import {
  ETIQUETAS_ALMACEN,
  ETIQUETAS_CATEGORIA,
  aplicaEnSuperficie,
  bytesDeEntrada,
  clavesDePreferencia,
  clavesParaBorrarTodo,
  coincide,
  contarCookies,
  cruzarInventario,
  expresionClave,
  formatoBytes,
  type ElementoPresente,
} from './inventario.logica';
import { ALMACENES, CATEGORIAS_ALMACENAMIENTO, REGISTRO_ALMACENAMIENTO, type Almacen, type RegistroAlmacenamiento } from './registro-almacenamiento';

const TODOS = new Set<Almacen>(ALMACENES);
const entrada = (clave: string, almacen: Almacen, extra: Partial<RegistroAlmacenamiento['entradas'][number]> = {}) => ({
  clave,
  patron: /[<*]/.test(clave),
  almacen,
  categoria: 'preferencia' as const,
  finalidad: `Finalidad de ${clave}.`,
  conservacion: 'Hasta que la borres.',
  superficie: ['portal' as const],
  valor_visible: true,
  ...extra,
});

const REGISTRO: RegistroAlmacenamiento = {
  version: 1,
  entradas: [
    entrada('qtpillo.tema', 'localStorage'),
    entrada('sb-<ref>-auth-token', 'localStorage', { categoria: 'necesaria', valor_visible: false, superficie: ['portal', 'backoffice'] }),
    entrada('qtpillo-cola', 'indexedDB', { categoria: 'necesaria', valor_visible: false }),
    entrada('ngsw:*', 'cacheStorage', { categoria: 'necesaria', valor_visible: false }),
    entrada('qtpillo-cola', 'broadcastChannel', { categoria: 'coordinacion', valor_visible: false }),
    entrada('qtpillo.guia', 'sessionStorage', { superficie: ['backoffice'] }),
  ],
};

describe('patrones del registro', () => {
  it('<nombre> es uno o más caracteres, * cualquier resto y lo demás es literal', () => {
    expect(expresionClave('sb-<ref>-auth-token').test('sb-abc123-auth-token')).toBe(true);
    expect(expresionClave('sb-<ref>-auth-token').test('sb--auth-token')).toBe(false);
    expect(expresionClave('ngsw:*').test('ngsw:')).toBe(true);
    expect(expresionClave('ngsw:*').test('ngsw:/:db:control')).toBe(true);
    expect(expresionClave('qtpillo.tema').test('qtpilloXtema')).toBe(false);
    expect(coincide({ clave: 'qtpillo.tema', patron: false }, 'qtpillo.tema')).toBe(true);
    expect(coincide({ clave: 'qtpillo.tema', patron: false }, 'qtpillo.tema.x')).toBe(false);
    expect(coincide({ clave: 'ngsw:*', patron: true }, 'ngsw:/:1:assets:app:cache')).toBe(true);
  });

  it('superficie: en todo aplican todas; en portal o backoffice, las suyas', () => {
    expect(aplicaEnSuperficie({ superficie: ['backoffice'] }, 'todo')).toBe(true);
    expect(aplicaEnSuperficie({ superficie: ['backoffice'] }, 'portal')).toBe(false);
    expect(aplicaEnSuperficie({ superficie: ['portal', 'backoffice'] }, 'backoffice')).toBe(true);
  });
});

describe('cruzarInventario', () => {
  const presentes: ElementoPresente[] = [
    { almacen: 'localStorage', clave: 'qtpillo.tema', bytes: 36 },
    { almacen: 'localStorage', clave: 'sb-abcdefgh-auth-token', bytes: 4200 },
    { almacen: 'cacheStorage', clave: 'ngsw:/:db:control', bytes: null },
    { almacen: 'cacheStorage', clave: 'ngsw:/:1:assets:app:cache', bytes: null },
    { almacen: 'localStorage', clave: 'otra-app.dato', bytes: 20 },
  ];

  it('una fila por entrada de la superficie, necesarias primero, con estado, tamaño y nombres presentes', () => {
    const filas = cruzarInventario(REGISTRO, presentes, TODOS, 'portal');
    expect(filas.map((f) => `${f.categoria ?? '—'} ${f.almacen} ${f.clave} ${f.estado}`)).toEqual([
      'necesaria localStorage sb-<ref>-auth-token guardado',
      'necesaria indexedDB qtpillo-cola no_guardado',
      'necesaria cacheStorage ngsw:* guardado',
      'preferencia localStorage qtpillo.tema guardado',
      'coordinacion broadcastChannel qtpillo-cola sin_datos',
      '— localStorage otra-app.dato guardado',
    ]);
    const sesion = filas[0]!;
    expect(sesion.bytes).toBe(4200);
    expect(sesion.presentes).toEqual(['sb-abcdefgh-auth-token']);
    expect(sesion.valorVisible).toBe(false);
    expect(sesion.patron).toBe(true);
    const caches = filas[2]!;
    expect(caches.presentes).toHaveLength(2);
    expect(caches.bytes).toBeNull();
    expect(filas[3]!.bytes).toBe(36);
    expect(filas[4]!.bytes).toBeNull();
  });

  it('lo presente sin declarar queda marcado como no declarado, sin finalidad ni valor visible', () => {
    const ajena = cruzarInventario(REGISTRO, presentes, TODOS, 'portal').at(-1)!;
    expect(ajena).toMatchObject({ declarada: false, categoria: null, finalidad: null, conservacion: null, valorVisible: false, bytes: 20 });
  });

  it('de un almacén que el navegador no deja listar no afirma que falte', () => {
    const filas = cruzarInventario(REGISTRO, [], new Set<Almacen>(['localStorage']), 'portal');
    expect(filas.find((f) => f.almacen === 'indexedDB')?.estado).toBe('desconocido');
    expect(filas.find((f) => f.almacen === 'cacheStorage')?.estado).toBe('desconocido');
    expect(filas.find((f) => f.clave === 'qtpillo.tema')?.estado).toBe('no_guardado');
  });

  it('en todo aparecen también las del backoffice; lo de otra superficie presente no cuenta como no declarado', () => {
    const presenteGuia: ElementoPresente[] = [{ almacen: 'sessionStorage', clave: 'qtpillo.guia', bytes: 30 }];
    expect(cruzarInventario(REGISTRO, presenteGuia, TODOS, 'todo').some((f) => f.clave === 'qtpillo.guia' && f.declarada)).toBe(true);
    const enPortal = cruzarInventario(REGISTRO, presenteGuia, TODOS, 'portal');
    expect(enPortal.some((f) => f.clave === 'qtpillo.guia')).toBe(false);
  });

  it('con el registro vigente, en portal no aparece la vista del expediente del backoffice y en todo sí', () => {
    const portal = cruzarInventario(REGISTRO_ALMACENAMIENTO, [], TODOS, 'portal');
    const todo = cruzarInventario(REGISTRO_ALMACENAMIENTO, [], TODOS, 'todo');
    expect(portal.some((f) => f.clave === 'qtpillo.backoffice.vista-expediente')).toBe(false);
    expect(todo.some((f) => f.clave === 'qtpillo.backoffice.vista-expediente')).toBe(true);
    expect(todo).toHaveLength(REGISTRO_ALMACENAMIENTO.entradas.length);
  });
});

describe('tamaños, cookies y etiquetas', () => {
  it('bytes de una entrada: nombre y valor en UTF-16', () => {
    expect(bytesDeEntrada('qtpillo.tema', 'oscuro')).toBe((12 + 6) * 2);
  });

  it('formato es-CO con coma decimal', () => {
    expect(formatoBytes(0)).toBe('0 bytes');
    expect(formatoBytes(1)).toBe('1 byte');
    expect(formatoBytes(512)).toBe('512 bytes');
    expect(formatoBytes(1536)).toBe('1,5 kB');
    expect(formatoBytes(5 * 1024 * 1024 + 300 * 1024)).toBe('5,3 MB');
    expect(formatoBytes(4.7 * 1024 ** 3)).toBe('4,7 GB');
  });

  it('cuenta las cookies de document.cookie; vacío es cero', () => {
    expect(contarCookies('')).toBe(0);
    expect(contarCookies('  ')).toBe(0);
    expect(contarCookies('a=1')).toBe(1);
    expect(contarCookies('a=1; b=2;')).toBe(2);
  });

  it('cada almacén y cada categoría tienen su etiqueta en español', () => {
    for (const almacen of ALMACENES) expect(ETIQUETAS_ALMACEN[almacen].length).toBeGreaterThan(5);
    for (const categoria of CATEGORIAS_ALMACENAMIENTO) expect(ETIQUETAS_CATEGORIA[categoria].length).toBeGreaterThan(5);
  });
});

describe('qué se borra', () => {
  it('«Borrar todo» quita lo propio y la sesión, nunca lo ajeno', () => {
    const nombres = ['qtpillo.tema', 'qtpillo-algo', 'sb-abcdefgh-auth-token', 'otra-app.dato', 'qtpillos', 'sb-x'];
    expect(clavesParaBorrarTodo(REGISTRO, nombres)).toEqual(['qtpillo.tema', 'qtpillo-algo', 'sb-abcdefgh-auth-token']);
  });

  it('«Borrar mis preferencias» quita solo las preferencias exactas, por almacén', () => {
    expect(clavesDePreferencia(REGISTRO)).toEqual({ local: ['qtpillo.tema'], sesion: ['qtpillo.guia'] });
    const vigentes = clavesDePreferencia(REGISTRO_ALMACENAMIENTO);
    expect(vigentes.local).toEqual([
      'qtpillo.tema',
      'qtpillo.accesibilidad',
      'qtpillo.pwa.instalacion',
      'qtpillo.picoplaca.recordatorio',
      'qtpillo.backoffice.vista-expediente',
    ]);
    expect(vigentes.sesion).toEqual([]);
    expect(vigentes.local).not.toContain('qtpillo.privacidad');
    expect(vigentes.local).not.toContain('qtpillo.consentimiento');
  });
});
