import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { EvidenceViewerComponent, type VistaEvidencia } from './evidence-viewer.component';
import { construirCajas } from './evidence-viewer.logica';

/** E8 — EvidenceViewer: redactada por defecto, original visible pero deshabilitado («requiere API») y overlays desde detecciones y bbox. */

const EV1 = '11111111-1111-4111-8111-111111111111';
const EV2 = '22222222-2222-4222-8222-222222222222';

function vista(parcial: Partial<VistaEvidencia> = {}): VistaEvidencia {
  return {
    id: EV1,
    orden: 1,
    redactadaUrl: 'blob:redactada-1',
    miniaturaUrl: 'blob:redactada-1',
    mapas: [],
    cajas: construirCajas(
      [{ clase: 'persona', bbox: [0, 0, 0.1, 0.3], confianza: 0.61 }],
      [{ id: 'v1', bbox: [0.1, 0.1, 0.3, 0.3], esObjetivo: true, tipoVehiculo: 'moto' }],
    ),
    cargando: false,
    error: null,
    ...parcial,
  };
}

async function pintar(evidencias: readonly VistaEvidencia[], determinanteId: string | null = null) {
  const fixture = TestBed.createComponent(EvidenceViewerComponent);
  fixture.componentRef.setInput('evidencias', evidencias);
  fixture.componentRef.setInput('determinanteId', determinanteId);
  const refrescar = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  await refrescar();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  return { raiz, porTestid, refrescar };
}

describe('EvidenceViewerComponent', () => {
  beforeEach(() => {
    // jsdom no implementa canvas: el visor ya contempla un contexto nulo.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });
  afterEach(() => vi.restoreAllMocks());

  it('abre en la versión redactada; la original está deshabilitada y explica que requiere la API de custodia', async () => {
    const { raiz, porTestid, refrescar } = await pintar([vista()]);
    expect(porTestid('tab-redactada')?.getAttribute('aria-selected')).toBe('true');
    expect(porTestid('imagen-redactada')?.getAttribute('src')).toBe('blob:redactada-1');

    const original = porTestid('tab-original');
    expect(original?.getAttribute('aria-disabled')).toBe('true');
    expect(original?.getAttribute('aria-selected')).toBe('false');
    expect(original?.getAttribute('tabindex')).toBe('-1');
    expect(porTestid('aviso-original')?.textContent).toContain('requiere la API de custodia');

    original?.click();
    await refrescar();
    expect(porTestid('tab-redactada')?.getAttribute('aria-selected')).toBe('true');
    expect([...raiz.querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual(['blob:redactada-1']);
  });

  it('lista las detecciones (vehículo objetivo primero) y permite ocultar los overlays', async () => {
    const { raiz, porTestid, refrescar } = await pintar([vista()]);
    const detecciones = [...raiz.querySelectorAll<HTMLElement>('[data-testid="deteccion"]')];
    expect(detecciones.map((d) => d.dataset['tipo'])).toEqual(['objetivo', 'deteccion']);
    expect(detecciones[0]?.textContent).toContain('Vehículo objetivo · moto');
    expect(detecciones[1]?.textContent).toContain('0,61');
    expect(raiz.querySelector('canvas.overlay')).not.toBeNull();

    const conmutador = porTestid('toggle-overlays');
    expect(conmutador?.getAttribute('aria-checked')).toBe('true');
    conmutador?.click();
    await refrescar();
    expect(porTestid('toggle-overlays')?.getAttribute('aria-checked')).toBe('false');
  });

  it('sin versión redactada avisa y nunca cae al original', async () => {
    const { raiz, porTestid } = await pintar([vista({ redactadaUrl: null, miniaturaUrl: null })]);
    expect(porTestid('sin-redactada')?.textContent).toContain('El original solo se consulta por la API de custodia');
    expect(porTestid('imagen-redactada')).toBeNull();
    expect(raiz.querySelectorAll('img')).toHaveLength(0);
  });

  it('la pestaña de mapa forense solo existe si hay mapas', async () => {
    expect((await pintar([vista()])).porTestid('tab-mapa')).toBeNull();
    TestBed.resetTestingModule();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const conMapa = await pintar([vista({ mapas: [{ id: 'm1', etiqueta: 'Mapa 1', url: 'blob:mapa-1' }] })]);
    expect(conMapa.porTestid('tab-mapa')).not.toBeNull();
  });

  it('con varias evidencias abre la determinante y la marca', async () => {
    const { porTestid } = await pintar([vista(), vista({ id: EV2, orden: 2, redactadaUrl: 'blob:redactada-2', miniaturaUrl: 'blob:redactada-2' })], EV2);
    expect(porTestid('imagen-redactada')?.getAttribute('src')).toBe('blob:redactada-2');
    expect(porTestid('miniatura-2')?.getAttribute('aria-pressed')).toBe('true');
    expect(porTestid('miniatura-2')?.textContent).toContain('determinante');
    expect(porTestid('miniatura-1')?.textContent).not.toContain('determinante');
  });
});
