import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { MapaTerritorialV1 } from '@contratos/generated/ts/mapa_territorial.v1';
import { vi } from 'vitest';

import { ErrorFormaTerritorial, type ArgumentosAgregados } from '../../mapa/territorial/mapa-territorial.logica';
import { GEOJSON_COMUNAS, mapaComunas, mapaComunasPocosReales } from '../../mapa/territorial/mapa-territorial.fixtures';
import { PUERTO_MAPA_TERRITORIAL } from '../../mapa/territorial/puerto-mapa-territorial';
import type { OrigenDato } from '../metricas.logica';
import { ImpactoTerritorioComponent } from './territorio.component';

/**
 * IM-09: ranking de comunas y corregimientos con el puerto del mapa territorial falso (datos SINTÉTICOS): nivel 2 y un
 * solo origen, lo oculto por k explicado, atribución de las licencias, enlace al mapa con el mismo periodo y origen, solo
 * para Medellín o todas las ciudades; cambiar el origen vacía antes de pedir y cambiar el periodo conserva el cuadro.
 */

const RANGO = { desde: '2026-08-29', hasta: '2026-09-27' };

// Máquina compartida con otras suites y builds: las esperas terminan en cuanto se cumple su condición.
vi.setConfig({ testTimeout: 30_000 });

async function esperar(condicion: () => boolean, tick: () => void): Promise<void> {
  const limite = Date.now() + 10_000;
  tick();
  while (!condicion()) {
    if (Date.now() > limite) throw new Error('Se agotó la espera');
    await new Promise((r) => setTimeout(r, 5));
    tick();
  }
}

async function montar(agregados: (a: ArgumentosAgregados) => Promise<MapaTerritorialV1> = async () => mapaComunas(), origen: OrigenDato = 'real', ciudad: string | null = null) {
  TestBed.resetTestingModule();
  const puerto = { geojson: vi.fn(async () => GEOJSON_COMUNAS), agregados: vi.fn(agregados), detalle: vi.fn(), codigos: vi.fn(async () => []) };
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: PUERTO_MAPA_TERRITORIAL, useValue: puerto }] });
  const fixture = TestBed.createComponent(ImpactoTerritorioComponent);
  fixture.componentRef.setInput('origen', origen);
  fixture.componentRef.setInput('rango', RANGO);
  fixture.componentRef.setInput('ciudad', ciudad);
  const raiz = fixture.nativeElement as HTMLElement;
  const tick = () => fixture.detectChanges();
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  await esperar(() => !raiz.querySelector('[data-testid="esqueleto"]'), tick);
  return { fixture, raiz, puerto, porTestid, tick };
}

describe('ImpactoTerritorioComponent', () => {
  it('pide el nivel 2 de Medellín con el origen y el periodo; ranking, k, tabla, atribución y enlace al mapa', async () => {
    const { puerto, porTestid, raiz } = await montar();
    expect(puerto.geojson).toHaveBeenCalledWith({ p_ciudad_id: '05001', p_nivel: 2 });
    expect(puerto.agregados).toHaveBeenCalledWith({ p_ciudad_id: '05001', p_nivel: 2, p_desde: '2026-08-29', p_hasta: '2026-09-27', p_origenes: ['real'] });
    const filas = [...raiz.querySelectorAll('[data-testid="ranking-comunas"] li')].map((li) => li.querySelector('.nombre')?.textContent?.trim());
    expect(filas).toEqual(['Comuna sintética 8', 'Comuna sintética 1', 'Comuna sintética 6', 'Comuna sintética 2', 'Comuna sintética 5']);
    expect(porTestid('ranking-comunas')?.getAttribute('aria-label')).toContain('Comuna sintética 8 60');
    expect(porTestid('im-territorio-k')?.getAttribute('data-k')).toBe('5');
    expect(porTestid('im-territorio-k')?.textContent).toContain('2 comunas o corregimientos sin cifra publicada');
    expect(porTestid('im-territorio-cuentas')?.textContent).toContain('163 reportes');
    expect(porTestid('tabla-comunas-csv')).not.toBeNull();
    expect(porTestid('atribucion-mapa')).not.toBeNull();
    expect(porTestid('licencia-fuente-geomedellin_comunas_corregimientos')?.textContent).toBe('CC BY-SA 4.0');
    expect(porTestid('licencia-fuente-dane_mgn2024_municipios')?.textContent).toBe('CC BY 4.0');
    const enlace = porTestid('enlace-mapa-territorial') as HTMLAnchorElement;
    expect(enlace.getAttribute('href')).toBe('/backoffice/mapa?nivel=2&padre=M05001&desde=2026-08-29&hasta=2026-09-27&origenes=real');
    expect(porTestid('im-territorio')?.getAttribute('data-origen')).toBe('real');
    expect(porTestid('aviso-simulado')).toBeNull();
    // Ninguna coordenada del GeoJSON llega al DOM.
    expect(raiz.innerHTML).not.toMatch(/-75\.\d|6\.2\d{2}/);
  });

  it('con otra ciudad no pide nada y explica por qué; con Medellín sí', async () => {
    const otra = await montar(undefined, 'real', '11001');
    expect(otra.porTestid('im-territorio-no-aplica')).not.toBeNull();
    expect(otra.puerto.agregados).not.toHaveBeenCalled();
    expect(otra.porTestid('enlace-mapa-territorial')).toBeNull();
    otra.fixture.componentRef.setInput('ciudad', '05001');
    await esperar(() => !!otra.porTestid('ranking-comunas'), otra.tick);
    expect(otra.puerto.agregados).toHaveBeenCalledTimes(1);
  });

  it('cambiar el origen vacía antes de pedir; cambiar el periodo conserva el cuadro atenuado', async () => {
    let soltar: (() => void) | null = null;
    const { fixture, porTestid, raiz, puerto, tick } = await montar(async (a) => {
      if (a.p_origenes?.[0] === 'simulado' || a.p_desde === '2026-09-01') await new Promise<void>((r) => (soltar = r));
      return mapaComunas(a.p_origenes as ('real' | 'simulado')[]);
    });
    fixture.componentRef.setInput('rango', { desde: '2026-09-01', hasta: '2026-09-27' });
    tick();
    await esperar(() => !!raiz.querySelector('.contenido.recargando'), tick);
    expect(porTestid('ranking-comunas')).not.toBeNull();
    (soltar as (() => void) | null)?.();
    await esperar(() => !raiz.querySelector('.recargando'), tick);

    fixture.componentRef.setInput('origen', 'simulado');
    tick();
    await esperar(() => !porTestid('ranking-comunas'), tick);
    (soltar as (() => void) | null)?.();
    await esperar(() => !!porTestid('ranking-comunas'), tick);
    expect(puerto.agregados).toHaveBeenLastCalledWith(expect.objectContaining({ p_origenes: ['simulado'] }));
    expect(porTestid('aviso-simulado')).not.toBeNull();
    expect(porTestid('im-territorio')?.getAttribute('data-origen')).toBe('simulado');
    expect(raiz.querySelector('h3')?.textContent).toContain('(simulado)');
    expect((porTestid('enlace-mapa-territorial') as HTMLAnchorElement).getAttribute('href')).toContain('origenes=simulado');
  });

  it('sin comunas publicadas lo dice; una respuesta fuera de contrato es MET-CONTRATO', async () => {
    const vacio = await montar(async () => ({ ...mapaComunasPocosReales(), territorios: mapaComunasPocosReales().territorios.map((t) => (t.n === 5 ? { ...t, n: 0 } : t)) }));
    expect(vacio.porTestid('ranking-comunas-vacio')?.textContent).toContain('Ninguna comuna');
    expect(vacio.porTestid('im-territorio-cuentas')?.textContent).toContain('No publicado');
    const forma = await montar(async () => {
      throw new ErrorFormaTerritorial('mapa_territorial.v1');
    });
    expect(forma.porTestid('error-territorio')?.textContent).toContain('(MET-CONTRATO)');
    expect(forma.porTestid('ranking-comunas')).toBeNull();
    expect(forma.porTestid('enlace-mapa-territorial')).not.toBeNull();
  });
});
