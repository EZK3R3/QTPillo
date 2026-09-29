import { ETIQUETA_ETAPA } from '../expediente/trazabilidad.logica';
import {
  ARISTAS_DIAGRAMA,
  type AristaDiagrama,
  ETAPAS_DIAGRAMA,
  FRONTERAS_DIAGRAMA,
  type FronteraDiagrama,
  ID_ANOTACION,
  LEYENDA_DIAGRAMA,
  NODOS_DIAGRAMA,
  type NodoDiagrama,
  NOTA_DIAGRAMA_GENERAL,
  ordenNodos,
  RESUMEN_DIAGRAMA,
  validarDiagrama,
} from './simulacion-diagrama.logica';
import { PASOS_PIPELINE } from './simulacion-pipeline.logica';

const IDS_ESPERADOS = [
  'ciudadano-pwa',
  'api-ingesta',
  'cola-base',
  'worker',
  'integridad',
  'contexto',
  'forense',
  'escena',
  'puntaje',
  ID_ANOTACION,
  'validador',
  'decision',
  'retencion',
] as const;
const MAX_TITULO = 120;
const MAX_DETALLE = 280;

describe('NODOS_DIAGRAMA', () => {
  it('lista los trece nodos en el orden del flujo, de ciudadano a retención', () => {
    expect(ordenNodos()).toEqual([...IDS_ESPERADOS]);
    expect(NODOS_DIAGRAMA).toHaveLength(13);
  });

  it('cada nodo trae título y detalle no vacíos y acotados', () => {
    for (const nodo of NODOS_DIAGRAMA) {
      expect(nodo.titulo.trim(), nodo.id).not.toBe('');
      expect(nodo.detalle.trim(), nodo.id).not.toBe('');
      expect(nodo.titulo.length, `${nodo.id}: título`).toBeLessThanOrEqual(MAX_TITULO);
      expect(nodo.detalle.length, `${nodo.id}: detalle`).toBeLessThanOrEqual(MAX_DETALLE);
    }
  });

  it('las cinco etapas del análisis se nombran con ETIQUETA_ETAPA: nunca literales libres', () => {
    const etiquetas = new Set(Object.values(ETIQUETA_ETAPA));
    for (const etapa of ETAPAS_DIAGRAMA) {
      const nodo = NODOS_DIAGRAMA.find((n) => n.id === etapa);
      expect(nodo?.etapas?.length, etapa).toBeGreaterThan(0);
      for (const comprobacion of nodo?.etapas ?? []) {
        expect(etiquetas, `${etapa}: ${comprobacion}`).toContain(comprobacion);
      }
    }
  });

  it('los títulos y el detalle de las etapas provienen de PASOS_PIPELINE, sin duplicar vocabulario', () => {
    for (const etapa of ETAPAS_DIAGRAMA) {
      const fase = PASOS_PIPELINE.find((p) => p.id === etapa);
      const nodo = NODOS_DIAGRAMA.find((n) => n.id === etapa);
      expect(nodo?.titulo, etapa).toBe(fase?.titulo);
      expect(nodo?.detalle, etapa).toBe(fase?.queHace);
      expect(nodo?.etapas, etapa).toEqual(fase?.comprobaciones);
    }
  });

  it('solo PixelGuard/NeuroCNT es anotación y queda fuera del flujo lineal', () => {
    const anotacion = NODOS_DIAGRAMA.find((n) => n.id === ID_ANOTACION);
    expect(anotacion?.anotacion).toBe(true);
    expect(NODOS_DIAGRAMA.filter((n) => n.anotacion).map((n) => n.id)).toEqual([ID_ANOTACION]);
    const paso = (id: string) => ARISTAS_DIAGRAMA.filter((a) => a.desde === id || a.hasta === id);
    expect(paso(ID_ANOTACION).every((a) => a.punteada)).toBe(true);
  });

  it('la nota general explica las bandas y que decide una persona', () => {
    expect(NOTA_DIAGRAMA_GENERAL).toMatch(/40/);
    expect(NOTA_DIAGRAMA_GENERAL).toMatch(/ningún puntaje aprueba/i);
    expect(RESUMEN_DIAGRAMA).toMatch(/no un caso real ni tiempo real/);
  });
});

describe('FRONTERAS_DIAGRAMA', () => {
  it('declara las cuatro áreas de responsabilidad del proceso', () => {
    expect(FRONTERAS_DIAGRAMA.map((f) => f.id)).toEqual(['origen', 'ingesta', 'analisis', 'decision-cierre']);
    expect(FRONTERAS_DIAGRAMA.map((f) => f.titulo)).toEqual([
      'Origen ciudadano',
      'Ingesta y cola',
      'Análisis automático',
      'Decisión y cierre',
    ]);
  });
});

describe('ARISTAS_DIAGRAMA', () => {
  it('encadena once flechas sólidas y tres punteadas de la anotación', () => {
    expect(ARISTAS_DIAGRAMA).toHaveLength(14);
    expect(ARISTAS_DIAGRAMA.filter((a) => !a.punteada)).toHaveLength(11);
    const punteadas = ARISTAS_DIAGRAMA.filter((a) => a.punteada);
    expect(punteadas).toHaveLength(3);
    expect(punteadas.every((a) => a.desde === ID_ANOTACION)).toBe(true);
    expect(punteadas.map((a) => a.hasta)).toEqual(['forense', 'escena', 'puntaje']);
  });
});

describe('LEYENDA_DIAGRAMA', () => {
  it('explica los cuatro símbolos del lenguaje diagramático', () => {
    expect(LEYENDA_DIAGRAMA).toHaveLength(4);
    for (const entrada of LEYENDA_DIAGRAMA) {
      expect(entrada.simbolo.trim()).not.toBe('');
      expect(entrada.significado.trim()).not.toBe('');
    }
  });
});

describe('validarDiagrama', () => {
  it('el diagrama vigente es coherente', () => {
    const resultado = validarDiagrama();
    expect(resultado.errores).toEqual([]);
    expect(resultado.valido).toBe(true);
  });

  it('detecta una arista que apunta a un nodo inexistente', () => {
    const rota: AristaDiagrama = { desde: 'worker', hasta: 'nodo-fantasma' };
    const resultado = validarDiagrama(NODOS_DIAGRAMA, [...ARISTAS_DIAGRAMA, rota]);
    expect(resultado.valido).toBe(false);
    expect(resultado.errores.join(' ')).toMatch(/nodo-fantasma/);
  });

  it('detecta una arista que sale de un nodo inexistente y un autoenlace', () => {
    const salida: AristaDiagrama = { desde: 'nodo-fantasma', hasta: 'worker' };
    const lazo: AristaDiagrama = { desde: 'worker', hasta: 'worker' };
    const resultado = validarDiagrama(NODOS_DIAGRAMA, [...ARISTAS_DIAGRAMA, salida, lazo]);
    expect(resultado.valido).toBe(false);
    expect(resultado.errores.join(' ')).toMatch(/consigo misma/);
  });

  it('detecta un ciclo en el flujo', () => {
    const cierre: AristaDiagrama = { desde: 'retencion', hasta: 'worker' };
    const resultado = validarDiagrama(NODOS_DIAGRAMA, [...ARISTAS_DIAGRAMA, cierre]);
    expect(resultado.valido).toBe(false);
    expect(resultado.errores.join(' ')).toMatch(/ciclo/);
  });

  it('detecta ids repetidos, fronteras inexistentes y fronteras sin nodos', () => {
    const repetido = [...NODOS_DIAGRAMA, { ...NODOS_DIAGRAMA[0] }];
    const conFronteraRota: readonly NodoDiagrama[] = NODOS_DIAGRAMA.map((n) =>
      n.id === 'worker' ? { ...n, frontera: 'inexistente' as NodoDiagrama['frontera'] } : n,
    );
    const fronteraVacia: FronteraDiagrama = { id: 'extra' as FronteraDiagrama['id'], titulo: 'Vacía', descripcion: '' };
    expect(validarDiagrama(repetido).valido).toBe(false);
    expect(validarDiagrama(conFronteraRota).valido).toBe(false);
    const sinNodos = validarDiagrama(NODOS_DIAGRAMA, ARISTAS_DIAGRAMA, [...FRONTERAS_DIAGRAMA, fronteraVacia]);
    expect(sinNodos.valido).toBe(false);
    expect(sinNodos.errores.join(' ')).toMatch(/frontera extra no tiene nodos/i);
  });

  it('detecta una etapa ausente, una etapa sin comprobaciones y una anotación mal marcada', () => {
    const sinForense = NODOS_DIAGRAMA.filter((n) => n.id !== 'forense');
    const sinComprobaciones: readonly NodoDiagrama[] = NODOS_DIAGRAMA.map((n) =>
      n.id === 'escena' ? { ...n, etapas: [] } : n,
    );
    const sinMarcar: readonly NodoDiagrama[] = NODOS_DIAGRAMA.map((n) =>
      n.id === ID_ANOTACION ? { ...n, anotacion: false } : n,
    );
    const sinAnotacion = NODOS_DIAGRAMA.filter((n) => n.id !== ID_ANOTACION);
    expect(validarDiagrama(sinForense, ARISTAS_DIAGRAMA).valido).toBe(false);
    expect(validarDiagrama(sinComprobaciones).valido).toBe(false);
    expect(validarDiagrama(sinMarcar).valido).toBe(false);
    expect(validarDiagrama(sinAnotacion).valido).toBe(false);
  });

  it('detecta un nodo huérfano que no participa de ninguna arista', () => {
    const sinCierre = ARISTAS_DIAGRAMA.filter((a) => a.desde !== 'retencion' && a.hasta !== 'retencion');
    const resultado = validarDiagrama(NODOS_DIAGRAMA, sinCierre);
    expect(resultado.valido).toBe(false);
    expect(resultado.errores.join(' ')).toMatch(/retencion/);
  });
});
