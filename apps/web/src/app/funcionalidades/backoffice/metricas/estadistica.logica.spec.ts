import { N_PEQUENO, Z_95, aucMannWhitney, fraccion, hanleyMcNeil, wilson, type BinAuc } from './estadistica.logica';

const cuatro = (v: number) => Number(v.toFixed(4));

describe('wilson (IC 95 % de una proporción)', () => {
  it('reproduce los intervalos de puntuación publicados por Newcombe (1998, método 3, sin corrección de continuidad)', () => {
    expect(Z_95).toBe(1.959964);
    const vectores: [number, number, number, number][] = [
      [81, 263, 0.2553, 0.3662],
      [15, 148, 0.0624, 0.1605],
      [0, 20, 0, 0.1611],
      [1, 29, 0.0061, 0.1718],
      [29, 29, 0.883, 1],
    ];
    for (const [x, n, bajo, alto] of vectores) {
      const ic = wilson(x, n)!;
      expect([cuatro(ic.bajo), cuatro(ic.alto)], `${x}/${n}`).toEqual([bajo, alto]);
      expect(ic.p).toBeCloseTo(x / n, 12);
    }
  });

  it('con x = 0 el extremo bajo es 0 y con x = n el alto es 1; el intervalo contiene a p', () => {
    expect(wilson(0, 5)!.bajo).toBe(0);
    expect(wilson(5, 5)!.alto).toBe(1);
    const ic = wilson(3, 4)!;
    expect(ic.bajo).toBeLessThan(0.75);
    expect(ic.alto).toBeGreaterThan(0.75);
    expect([cuatro(ic.bajo), cuatro(ic.alto)]).toEqual([0.3006, 0.9544]);
  });

  it('no calculable (null) con n = 0 o con una entrada que no es un conteo válido', () => {
    expect(wilson(0, 0)).toBeNull();
    expect(wilson(5, 4)).toBeNull();
    expect(wilson(-1, 4)).toBeNull();
    expect(wilson(1.5, 4)).toBeNull();
    expect(wilson(1, Number.NaN)).toBeNull();
  });

  it('otro z cambia la anchura (IC 99 % más ancho que el 95 %)', () => {
    const al95 = wilson(40, 100)!;
    const al99 = wilson(40, 100, 2.575829)!;
    expect(al99.alto - al99.bajo).toBeGreaterThan(al95.alto - al95.bajo);
  });
});

describe('fraccion (EV-14)', () => {
  it('valor, IC, «x de n» y el chip de n pequeño por debajo de 30', () => {
    expect(N_PEQUENO).toBe(30);
    const pequena = fraccion(3, 4);
    expect(pequena).toMatchObject({ x: 3, n: 4, valor: 0.75, nPequeno: true, texto: '3 de 4' });
    expect(pequena.ic95).toEqual({ bajo: wilson(3, 4)!.bajo, alto: wilson(3, 4)!.alto });
    expect(fraccion(20, 29).nPequeno).toBe(true);
    expect(fraccion(20, 30).nPequeno).toBe(false);
    expect(fraccion(1240, 2000).texto).toBe('1.240 de 2.000');
  });

  it('n = 0 es «No calculable (n = 0)», nunca un cero; una entrada inválida es «No calculable»', () => {
    expect(fraccion(0, 0)).toEqual({ x: 0, n: 0, valor: null, ic95: null, nPequeno: false, texto: 'No calculable (n = 0)' });
    expect(fraccion(5, 4)).toMatchObject({ valor: null, ic95: null, nPequeno: false, texto: 'No calculable' });
    expect(fraccion(-1, 0).texto).toBe('No calculable');
  });
});

/** AUC por fuerza bruta: todos los pares positivo × negativo, empate = ½. */
function aucBruta(positivos: readonly number[], negativos: readonly number[]): number {
  let suma = 0;
  for (const p of positivos) for (const n of negativos) suma += p > n ? 1 : p === n ? 0.5 : 0;
  return suma / (positivos.length * negativos.length);
}

function binsDe(positivos: readonly number[], negativos: readonly number[]): BinAuc[] {
  const valores = [...new Set([...positivos, ...negativos])];
  return valores.map((valor) => ({
    valor,
    positivos: positivos.filter((p) => p === valor).length,
    negativos: negativos.filter((n) => n === valor).length,
  }));
}

describe('aucMannWhitney (conteos por bin, empates = ½)', () => {
  it('separación perfecta = 1, invertida = 0 y todo en el mismo bin = 0,5', () => {
    expect(aucMannWhitney([{ valor: 80, positivos: 3, negativos: 0 }, { valor: 20, positivos: 0, negativos: 2 }])).toEqual({ auc: 1, positivos: 3, negativos: 2 });
    expect(aucMannWhitney([{ valor: 10, positivos: 3, negativos: 0 }, { valor: 90, positivos: 0, negativos: 2 }])!.auc).toBe(0);
    expect(aucMannWhitney([{ valor: 50, positivos: 4, negativos: 6 }])!.auc).toBe(0.5);
  });

  it('coincide con la cuenta por pares en un caso con empates dentro del bin', () => {
    // pos@1 empata con neg@1 (½) y gana a neg@0 (1); pos@2 gana a los dos: 3,5 / 4.
    const bins = [
      { valor: 1, positivos: 1, negativos: 1 },
      { valor: 2, positivos: 1, negativos: 0 },
      { valor: 0, positivos: 0, negativos: 1 },
    ];
    expect(aucMannWhitney(bins)!.auc).toBe(0.875);
    const positivos = [12, 40, 40, 55, 61, 61, 61, 78, 90, 99];
    const negativos = [3, 12, 12, 20, 40, 44, 61, 70, 5, 0, 18];
    expect(aucMannWhitney(binsDe(positivos, negativos))!.auc).toBeCloseTo(aucBruta(positivos, negativos), 12);
  });

  it('suma los bins repetidos y es independiente del orden de entrada', () => {
    const partido = [
      { valor: 10, positivos: 1, negativos: 2 },
      { valor: 30, positivos: 2, negativos: 0 },
      { valor: 10, positivos: 1, negativos: 1 },
    ];
    const junto = [
      { valor: 30, positivos: 2, negativos: 0 },
      { valor: 10, positivos: 2, negativos: 3 },
    ];
    expect(aucMannWhitney(partido)).toEqual(aucMannWhitney(junto));
  });

  it('sin positivos, sin negativos o con conteos inválidos no es calculable (null)', () => {
    expect(aucMannWhitney([])).toBeNull();
    expect(aucMannWhitney([{ valor: 1, positivos: 3, negativos: 0 }])).toBeNull();
    expect(aucMannWhitney([{ valor: 1, positivos: 0, negativos: 3 }])).toBeNull();
    expect(aucMannWhitney([{ valor: 1, positivos: -1, negativos: 3 }])).toBeNull();
    expect(aucMannWhitney([{ valor: Number.NaN, positivos: 1, negativos: 3 }])).toBeNull();
    expect(aucMannWhitney([{ valor: 1, positivos: 1, negativos: 0.5 }])).toBeNull();
  });
});

describe('hanleyMcNeil (IC 95 % del AUC)', () => {
  it('reproduce el error estándar del ejemplo publicado por Hanley y McNeil (1982): A = 0,893, 51 y 58 casos → EE ≈ 0,032', () => {
    const r = hanleyMcNeil(0.893, 51, 58)!;
    expect(r.ee).toBeCloseTo(0.0325, 3);
    expect(r.bajo).toBeCloseTo(0.893 - Z_95 * r.ee, 12);
    expect(r.alto).toBeCloseTo(0.893 + Z_95 * r.ee, 12);
  });

  it('recorta los extremos a [0, 1] y con AUC = 0,5 y muestras grandes el intervalo es estrecho y simétrico', () => {
    const perfecta = hanleyMcNeil(1, 3, 2)!;
    expect(perfecta).toEqual({ auc: 1, ee: 0, bajo: 1, alto: 1 });
    const pequena = hanleyMcNeil(0.95, 4, 3)!;
    expect(pequena.alto).toBe(1);
    const azar = hanleyMcNeil(0.5, 1000, 1000)!;
    expect(azar.alto - 0.5).toBeCloseTo(0.5 - azar.bajo, 12);
    expect(azar.alto - azar.bajo).toBeLessThan(0.06);
  });

  it('no calculable (null) fuera de [0, 1] o sin al menos un caso de cada clase', () => {
    expect(hanleyMcNeil(1.1, 3, 3)).toBeNull();
    expect(hanleyMcNeil(-0.1, 3, 3)).toBeNull();
    expect(hanleyMcNeil(Number.NaN, 3, 3)).toBeNull();
    expect(hanleyMcNeil(0.8, 0, 3)).toBeNull();
    expect(hanleyMcNeil(0.8, 3, 0)).toBeNull();
    expect(hanleyMcNeil(0.8, 2.5, 3)).toBeNull();
  });

  it('encadena con aucMannWhitney', () => {
    const auc = aucMannWhitney([{ valor: 70, positivos: 8, negativos: 2 }, { valor: 30, positivos: 2, negativos: 8 }])!;
    const r = hanleyMcNeil(auc.auc, auc.positivos, auc.negativos)!;
    expect(r.auc).toBe(auc.auc);
    expect(r.bajo).toBeLessThan(r.auc);
    expect(r.alto).toBeGreaterThan(r.auc);
  });
});
