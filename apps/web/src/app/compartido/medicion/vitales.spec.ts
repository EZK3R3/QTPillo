import { vi } from 'vitest';

import type { EventoPantalla } from './puerto-medicion';
import { iniciarVitales, type MedicionVital, type ModuloVitales } from './vitales';

/** Módulo `web-vitals` falso: guarda el oyente de cada métrica para informar a mano. */
function moduloFalso() {
  const oyentes = new Map<string, (m: MedicionVital) => void>();
  const suscriptor = (nombre: string) => vi.fn((informar: (m: MedicionVital) => void) => oyentes.set(nombre, informar));
  const modulo: ModuloVitales = {
    onLCP: suscriptor('LCP'),
    onINP: suscriptor('INP'),
    onCLS: suscriptor('CLS'),
    onFCP: suscriptor('FCP'),
    onTTFB: suscriptor('TTFB'),
  };
  return { modulo, informar: (nombre: string, valor: number) => oyentes.get(nombre)?.({ name: nombre, value: valor }) };
}

describe('iniciarVitales', () => {
  it('carga web-vitals con import() y engancha las cinco métricas una vez', async () => {
    const { modulo } = moduloFalso();
    const cargar = vi.fn(async () => modulo);
    expect(await iniciarVitales(() => undefined, cargar)).toBe(true);
    expect(cargar).toHaveBeenCalledTimes(1);
    for (const f of Object.values(modulo)) expect(f).toHaveBeenCalledTimes(1);
  });

  it('cada medición llega como evento vital del contrato; lo que no se mide se ignora', async () => {
    const { modulo, informar } = moduloFalso();
    const eventos: EventoPantalla[] = [];
    await iniciarVitales((e) => eventos.push(e), async () => modulo);
    informar('LCP', 1623.44);
    informar('CLS', 0.02);
    informar('INP', 900_000);
    informar('TTFB', 380.26);
    expect(eventos).toEqual([
      { tipo: 'vital', metrica: 'LCP', valor: 1623.4 },
      { tipo: 'vital', metrica: 'CLS', valor: 0.02 },
      { tipo: 'vital', metrica: 'TTFB', valor: 380.3 },
    ]);
  });

  it('si la biblioteca no carga devuelve false y nunca lanza', async () => {
    const registrar = vi.fn();
    expect(await iniciarVitales(registrar, () => Promise.reject(new Error('chunk no disponible')))).toBe(false);
    expect(registrar).not.toHaveBeenCalled();
  });
});
