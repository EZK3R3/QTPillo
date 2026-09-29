import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { ARISTAS_DIAGRAMA } from './simulacion-diagrama.logica';
import {
  type AristaDeclarada,
  type CandidateRuta,
  aristasDesdeCandidate,
  calcularRutaDirigidaMinima,
  claveArista,
} from './simulacion-ruta.logica';

/**
 * Lógica pura de la ruta del diagrama de Simulación: BFS dirigido sobre las conexiones declaradas del
 * candidate real. Aquí se prueba el algoritmo con grafos de laboratorio y, además, la costura productiva
 * (heurística `corrección urgente`): el `simulacion-candidate.json` REAL, con sus 13 componentes, 14
 * conexiones y 4 fronteras, tal como lo usa el componente —no solo el arreglo sintético.
 */
const RUTA = 'src/app/funcionalidades/backoffice/admin/simulacion-candidate.json';

const leerCandidate = (): CandidateRuta => JSON.parse(readFileSync(resolve(process.cwd(), RUTA), 'utf8')) as CandidateRuta;

const arista = (desde: string, hacia: string, extra: Partial<AristaDeclarada> = {}): AristaDeclarada => ({
  desde,
  hacia,
  clave: claveArista(desde, hacia),
  aporte: false,
  ...extra,
});

describe('aristasDesdeCandidate', () => {
  it('proyecta cada conexión con su id como clave y marca los aportes punteados', () => {
    const aristas = aristasDesdeCandidate({
      connections: [
        { id: 'reporta', from: 'a', to: 'b' },
        { id: 'aporte', from: 'c', to: 'b', variant: 'dashed' },
      ],
    });
    expect(aristas).toEqual([
      { desde: 'a', hacia: 'b', clave: 'reporta', aporte: false },
      { desde: 'c', hacia: 'b', clave: 'aporte', aporte: true },
    ]);
  });

  it('sin id declarado usa el índice como clave', () => {
    const aristas = aristasDesdeCandidate({ connections: [{ from: 'a', to: 'b' }] });
    expect(aristas[0]?.clave).toBe('0');
  });
});

describe('calcularRutaDirigidaMinima', () => {
  it('encuentra el camino mínimo siguiendo la dirección de las flechas', () => {
    const aristas = [arista('a', 'b'), arista('b', 'c'), arista('c', 'd')];
    const ruta = calcularRutaDirigidaMinima('a', 'd', aristas);
    expect(ruta).toEqual({ nodos: ['a', 'b', 'c', 'd'], aristas: [claveArista('a', 'b'), claveArista('b', 'c'), claveArista('c', 'd')] });
  });

  it('respeta la dirección: la inversa de un camino existente no existe', () => {
    const aristas = [arista('a', 'b'), arista('b', 'c')];
    expect(calcularRutaDirigidaMinima('c', 'a', aristas)).toBeNull();
  });

  it('devuelve null cuando el destino no es alcanzable', () => {
    const aristas = [arista('a', 'b'), arista('x', 'y')];
    expect(calcularRutaDirigidaMinima('a', 'y', aristas)).toBeNull();
  });

  it('origen y destino iguales devuelve null por contrato', () => {
    expect(calcularRutaDirigidaMinima('a', 'a', [arista('a', 'b')])).toBeNull();
  });

  it('elige el camino más corto aunque haya uno más largo declarado antes', () => {
    // a→b→c→d es largo; a→c→d llega antes. El BFS debe preferir el segundo por menos conexiones.
    const aristas = [arista('a', 'b'), arista('b', 'c'), arista('c', 'd'), arista('a', 'c')];
    const ruta = calcularRutaDirigidaMinima('a', 'd', aristas);
    expect(ruta?.nodos).toEqual(['a', 'c', 'd']);
    expect(ruta?.aristas).toHaveLength(2);
  });

  it('desempata por orden de declaración entre caminos de igual largo', () => {
    const aristas = [arista('a', 'b'), arista('a', 'c'), arista('b', 'd'), arista('c', 'd')];
    const ruta = calcularRutaDirigidaMinima('a', 'd', aristas);
    expect(ruta?.nodos).toEqual(['a', 'b', 'd']);
  });

  it('incluye aristas de aporte punteado sin alterar su marca', () => {
    const aporte: AristaDeclarada = { desde: 'x', hacia: 'y', clave: 'aporte-y', aporte: true };
    const ruta = calcularRutaDirigidaMinima('a', 'y', [arista('a', 'x'), aporte]);
    expect(ruta?.aristas).toEqual([claveArista('a', 'x'), 'aporte-y']);
    expect(aporte.aporte).toBe(true);
  });

  it('deduplica por clave: a igual clave vale la primera declarada', () => {
    const primera: AristaDeclarada = { desde: 'a', hacia: 'b', clave: 'dup', aporte: false };
    const repetida: AristaDeclarada = { desde: 'a', hacia: 'c', clave: 'dup', aporte: false };
    expect(calcularRutaDirigidaMinima('a', 'b', [primera, repetida])?.nodos).toEqual(['a', 'b']);
    expect(calcularRutaDirigidaMinima('a', 'c', [primera, repetida])).toBeNull();
    // A igual clave, también se ignora la repetición si se declara después de un nodo ya visitado.
    expect(calcularRutaDirigidaMinima('a', 'z', [primera, arista('b', 'z'), repetida])?.nodos).toEqual(['a', 'b', 'z']);
  });

  it('no se cuelga con nodos sin salida ni con aristas que vuelven a un nodo visitado', () => {
    const aristas = [arista('a', 'c'), arista('a', 'b'), arista('b', 'a'), arista('b', 'd')];
    expect(calcularRutaDirigidaMinima('a', 'd', aristas)?.nodos).toEqual(['a', 'b', 'd']);
  });

  it('sin aristas devuelve null', () => {
    expect(calcularRutaDirigidaMinima('a', 'b', [])).toBeNull();
  });
});

describe('costura productiva: candidate real y modelo lógico en paridad', () => {
  it('el candidate declara 13 componentes, 14 conexiones y 4 fronteras', () => {
    const candidate = JSON.parse(readFileSync(resolve(process.cwd(), RUTA), 'utf8')) as {
      components: readonly unknown[];
      connections: readonly unknown[];
      boundaries: readonly unknown[];
    };
    expect(candidate.components).toHaveLength(13);
    expect(candidate.connections).toHaveLength(14);
    expect(candidate.boundaries).toHaveLength(4);
  });

  it('proyecta exactamente las 14 claves y coincide con el modelo lógico del diagrama', () => {
    const aristas = aristasDesdeCandidate(leerCandidate());
    expect(aristas).toHaveLength(14);
    const pares = aristas.map((a) => [a.desde, a.hacia]);
    expect(new Set(aristas.map((a) => a.clave)).size).toBe(14);
    expect(pares).toEqual(ARISTAS_DIAGRAMA.map((a) => [a.desde, a.hasta]));
    expect(aristas.map((a) => a.aporte)).toEqual(ARISTAS_DIAGRAMA.map((a) => a.punteada === true));
    expect(aristas.filter((a) => a.aporte).map((a) => a.hacia)).toEqual(['forense', 'escena', 'puntaje']);
  });

  it('calcula la ruta mínima real ciudadano → decisión y su inversa no existe', () => {
    const aristas = aristasDesdeCandidate(leerCandidate());
    const ruta = calcularRutaDirigidaMinima('ciudadano-pwa', 'decision', aristas);
    expect(ruta?.nodos[0]).toBe('ciudadano-pwa');
    expect(ruta?.nodos.at(-1)).toBe('decision');
    expect(ruta?.aristas).toHaveLength((ruta?.nodos.length ?? 0) - 1);
    // Cada paso es una conexión declarada en el sentido desde→hacia.
    for (let i = 0; i < (ruta?.aristas.length ?? 0); i++) {
      const desde = ruta?.nodos[i];
      const hacia = ruta?.nodos[i + 1];
      expect(aristas.some((a) => a.desde === desde && a.hacia === hacia)).toBe(true);
    }
    expect(calcularRutaDirigidaMinima('decision', 'ciudadano-pwa', aristas)).toBeNull();
  });

  it('una ruta desde el aporte punteado conserva su clave de trazo discontinuo', () => {
    const aristas = aristasDesdeCandidate(leerCandidate());
    const ruta = calcularRutaDirigidaMinima('pixelguard-neurocnt', 'escena', aristas);
    expect(ruta?.aristas).toEqual(['aporte-escena']);
    expect(aristas.find((a) => a.clave === 'aporte-escena')?.aporte).toBe(true);
  });
});
