import {
  construirCopia,
  nombreArchivoCopia,
  resumenFila,
  serializarCopia,
  type DatosCopia,
  type EntradaColaCopia,
} from './exportar-copia.logica';
import { cruzarInventario, type ElementoPresente, type FilaInventario } from './inventario.logica';
import { ALMACENES, REGISTRO_ALMACENAMIENTO, type Almacen } from './registro-almacenamiento';

const SESION = 'sb-abcdefgh-auth-token';
const TOKEN = JSON.stringify({ access_token: 'eyJ.secreto', refresh_token: 'refresco-secreto', user: { id: 'uid-1', email: 'persona@correo.example' } });
const CONSENTIMIENTO = JSON.stringify({ aviso_legal_id: 'aviso-2', sha256: 'a'.repeat(64), version: '2', aceptado_en: '2026-09-27T20:00:00.000Z' });
const DECISION = JSON.stringify({ esquema: 1, version_politica: '1.0', decidido_en: '2026-09-27T20:15:30.000Z', medicion: false });
const RECORDATORIO = JSON.stringify({ digito: 7, posicion: 'ultimo', tipo_vehiculo: 'particular', ciudad: '05001' });

const valores = new Map<string, string>([
  [SESION, TOKEN],
  ['qtpillo.consentimiento', CONSENTIMIENTO],
  ['qtpillo.privacidad', DECISION],
  ['qtpillo.tema', 'oscuro'],
  ['qtpillo.picoplaca.recordatorio', RECORDATORIO],
]);
const presentes: ElementoPresente[] = [
  ...[...valores].map(([clave, texto]) => ({ almacen: 'localStorage' as const, clave, bytes: (clave.length + texto.length) * 2 })),
  { almacen: 'indexedDB', clave: 'qtpillo-cola', bytes: null },
  { almacen: 'cacheStorage', clave: 'ngsw:/:db:control', bytes: null },
];
/** Entradas tal como vienen de la cola: con fotos y coordenadas que la copia no debe tocar. */
const cola = [
  {
    reporte_id: 'r-1',
    creado_en: '2026-09-27T19:00:00.000Z',
    estado: 'pendiente',
    payload: { ubicacion: { lat: 6.2442, lon: -75.5812 }, evidencias: [{ ruta_storage: 'uid-1/r-1/e-1.jpg' }] },
    blobs: [{ blob: 'bytes-de-la-foto' }],
  },
  { reporte_id: 'r-2', creado_en: '2026-09-27T19:30:00.000Z', estado: 'error' },
] as unknown as EntradaColaCopia[];

function datos(cambio: Partial<DatosCopia> = {}): DatosCopia {
  return {
    ahora: new Date('2026-09-28T02:30:00Z'),
    origen: 'https://app.qtpillo.com',
    filas: cruzarInventario(REGISTRO_ALMACENAMIENTO, presentes, new Set<Almacen>(ALMACENES), 'portal'),
    valores,
    cola,
    sesion: 'anonima',
    claves: { consentimiento: 'qtpillo.consentimiento', privacidad: 'qtpillo.privacidad' },
    ...cambio,
  };
}

describe('construirCopia', () => {
  it('lleva fecha, origen, tipo de sesión, consentimiento, decisión, preferencias y la cola resumida', () => {
    const copia = construirCopia(datos());
    expect(copia.version).toBe(1);
    expect(copia.generado_en).toBe('2026-09-28T02:30:00.000Z');
    expect(copia.origen).toBe('https://app.qtpillo.com');
    expect(copia.sesion).toEqual({ tipo: 'anonima' });
    expect(copia.consentimiento).toEqual({ version: '2', aceptado_en: '2026-09-27T20:00:00.000Z', excluir_fotos_entrenamiento: false });
    expect(copia.privacidad).toEqual({ medicion: false, decidido_en: '2026-09-27T20:15:30.000Z', version_politica: '1.0' });
    expect(copia.preferencias).toEqual({
      'qtpillo.tema': 'oscuro',
      'qtpillo.picoplaca.recordatorio': { digito: 7, posicion: 'ultimo', tipo_vehiculo: 'particular', ciudad: '05001' },
    });
    expect(copia.cola).toEqual({
      pendientes: 2,
      entradas: [
        { id: 'r-1', creado_en: '2026-09-27T19:00:00.000Z', estado: 'pendiente' },
        { id: 'r-2', creado_en: '2026-09-27T19:30:00.000Z', estado: 'error' },
      ],
    });
  });

  it('nunca lleva tokens, correo, fotos, rutas ni coordenadas', () => {
    const json = serializarCopia(construirCopia(datos()));
    for (const prohibido of ['access_token', 'refresh_token', 'eyJ', 'secreto', 'persona@correo', 'uid-1', 'bytes-de-la-foto', 'e-1.jpg', 'lat', 'lon', '6.2442', '75.5812', 'sha256', 'aviso_legal_id']) {
      expect(json, prohibido).not.toContain(prohibido);
    }
  });

  it('almacenamiento: cada fila del inventario con su presencia y un resumen legible', () => {
    const copia = construirCopia(datos());
    const porClave = new Map(copia.almacenamiento.map((f) => [`${f.almacen} ${f.clave}`, f]));
    expect(porClave.get('localStorage sb-<ref>-auth-token')).toMatchObject({ categoria: 'necesaria', presente: true });
    expect(porClave.get('localStorage qtpillo.accesibilidad')).toMatchObject({ presente: false, resumen: 'No guardado' });
    expect(porClave.get('webLocks qtpillo-cola-envios')).toMatchObject({ presente: null, resumen: 'No guarda datos: coordina las pestañas abiertas' });
    expect(porClave.get('indexedDB qtpillo-cola')).toMatchObject({ presente: true, resumen: 'Guardado' });
  });

  it('sin cola legible, sin sesión y sin valores: la copia lo dice sin inventar', () => {
    const copia = construirCopia(datos({ cola: null, sesion: 'ninguna', valores: new Map() }));
    expect(copia.cola).toEqual({ pendientes: null, entradas: [] });
    expect(copia.sesion).toEqual({ tipo: 'ninguna' });
    expect(copia.consentimiento).toBeNull();
    expect(copia.privacidad).toBeNull();
    expect(copia.preferencias).toEqual({});
  });

  it('consentimiento o decisión con otra forma no se copian', () => {
    const raros = new Map([
      ['qtpillo.consentimiento', '"texto suelto"'],
      ['qtpillo.privacidad', '{"medicion":true}'],
    ]);
    const copia = construirCopia(datos({ valores: raros }));
    expect(copia.consentimiento).toBeNull();
    expect(copia.privacidad).toBeNull();
    const sinFecha = construirCopia(datos({ valores: new Map([['qtpillo.consentimiento', JSON.stringify({ version: '2' })]]) }));
    expect(sinFecha.consentimiento).toBeNull();
  });

  it('un valor presente de una fila no visible nunca sale, aunque llegue en el mapa', () => {
    const filas: FilaInventario[] = [
      {
        clave: 'qtpillo.oculta',
        almacen: 'localStorage',
        categoria: 'preferencia',
        finalidad: 'x',
        conservacion: 'y',
        declarada: true,
        patron: false,
        estado: 'guardado',
        bytes: 10,
        presentes: ['qtpillo.oculta'],
        valorVisible: false,
      },
    ];
    const copia = construirCopia(datos({ filas, valores: new Map([['qtpillo.oculta', 'secreto']]) }));
    expect(copia.preferencias).toEqual({});
    expect(serializarCopia(copia)).not.toContain('secreto');
  });
});

describe('resumenFila', () => {
  const base: FilaInventario = {
    clave: 'ngsw:*',
    almacen: 'cacheStorage',
    categoria: 'necesaria',
    finalidad: 'x',
    conservacion: 'y',
    declarada: true,
    patron: true,
    estado: 'guardado',
    bytes: null,
    presentes: ['ngsw:/:db:control', 'ngsw:/:1:assets:app:cache'],
    valorVisible: false,
  };

  it('describe cada estado en palabras', () => {
    expect(resumenFila(base)).toBe('Guardado: 2 elementos');
    expect(resumenFila({ ...base, presentes: ['a'], bytes: 2048 })).toBe('Guardado (2 kB)');
    expect(resumenFila({ ...base, estado: 'desconocido', presentes: [] })).toBe('No se pudo comprobar en este navegador');
    expect(resumenFila({ ...base, declarada: false, categoria: null, bytes: 20, presentes: ['x'] })).toBe('No declarado: guardado (20 bytes)');
  });
});

describe('archivo y serialización', () => {
  it('el nombre usa la fecha de Colombia', () => {
    expect(nombreArchivoCopia(new Date('2026-09-28T02:30:00Z'))).toBe('copia-qtpillo-2026-09-27.json');
    expect(nombreArchivoCopia(new Date('2026-09-28T12:00:00Z'))).toBe('copia-qtpillo-2026-09-28.json');
  });

  it('JSON con sangría y salto de línea final, que se vuelve a leer igual', () => {
    const copia = construirCopia(datos());
    const texto = serializarCopia(copia);
    expect(texto.endsWith('}\n')).toBe(true);
    expect(texto).toContain('\n  "generado_en"');
    expect(JSON.parse(texto)).toEqual(copia);
  });
});
