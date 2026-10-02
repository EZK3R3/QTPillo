import { ComponentFixture, TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { VideoTemporalService, type FotogramaSecuencia } from '../../../../compartido/clientes/video-temporal.service';
import { INTERVALO_PLAY_MS, VisorSecuenciaComponent } from './visor-secuencia.component';

/**
 * T5 — `VisorSecuenciaComponent`: timeline ordenado, selección, play/pausa, sin fotogramas informativo (sin original),
 * y video bajo demanda con polling + blob revocado. `VideoTemporalService` simulado.
 */

const REPORTE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SOLICITUD = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function foto(i: number, tipo: 'clave' | 'recibida' = 'clave'): FotogramaSecuencia {
  return {
    id: `cccccccc-cccc-4ccc-8ccc-cccccccccc${String(i).padStart(2, '0')}`,
    tipo,
    indice: i,
    origen: tipo,
    t_ms: tipo === 'clave' ? (i + 1) * 1000 : null,
    ancho_px: 640,
    alto_px: 480,
    url_firmada: `https://x/f${i}.jpg`,
  };
}

function montar(fotogramas: FotogramaSecuencia[]) {
  const servicio = {
    secuencia: vi.fn(async () => ({ reporte_id: REPORTE, estado_clip: 'procesado', mensaje: null, fotogramas })),
    solicitar: vi.fn(async () => ({ solicitud_id: SOLICITUD, estado: 'pendiente' })),
    esperarListo: vi.fn(async () => ({ solicitud_id: SOLICITUD, estado: 'listo', expira_en: null })),
    abrirVideo: vi.fn(async () => ({ solicitudId: SOLICITUD, objectUrl: 'blob:video', revocarEn: 60_000, cerrar: vi.fn() })),
  };
  TestBed.configureTestingModule({
    imports: [VisorSecuenciaComponent],
    providers: [{ provide: VideoTemporalService, useValue: servicio }],
  });
  const fixture = TestBed.createComponent(VisorSecuenciaComponent);
  fixture.componentRef.setInput('reporteId', REPORTE);
  return { fixture, servicio };
}

async function estabilizar(fixture: ComponentFixture<VisorSecuenciaComponent>): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

function testid(fixture: ComponentFixture<VisorSecuenciaComponent>, id: string): HTMLElement | null {
  return fixture.nativeElement.querySelector(`[data-testid="${id}"]`);
}

describe('VisorSecuenciaComponent', () => {
  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  it('carga la secuencia, muestra el timeline y el t_ms del seleccionado', async () => {
    const { fixture } = montar([foto(0), foto(1), foto(2), foto(3, 'recibida')]);
    await estabilizar(fixture);
    expect(testid(fixture, 'linea-tiempo')?.querySelectorAll('button')).toHaveLength(4);
    expect(testid(fixture, 'fotograma-tiempo')?.textContent).toContain('00:01.000');
    expect(testid(fixture, 'fotograma-posicion')?.textContent).toContain('1 de 4');
  });

  it('sin fotogramas informa y no ofrece el original', async () => {
    const { fixture } = montar([]);
    await estabilizar(fixture);
    expect(testid(fixture, 'secuencia-sin-fotogramas')?.textContent).toContain('No se ofrece el clip original');
    expect(testid(fixture, 'linea-tiempo')).toBeNull();
  });

  it('seleccionar cambia el fotograma mostrado', async () => {
    const { fixture } = montar([foto(0), foto(1)]);
    await estabilizar(fixture);
    (testid(fixture, 'fotograma-1') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(testid(fixture, 'fotograma-posicion')?.textContent).toContain('2 de 2');
  });

  it('play avanza solo, pausa detiene y la selección interrumpe', async () => {
    const { fixture } = montar([foto(0), foto(1), foto(2)]);
    await estabilizar(fixture);
    vi.useFakeTimers();
    (testid(fixture, 'play') as HTMLButtonElement).click();
    fixture.detectChanges();
    vi.advanceTimersByTime(INTERVALO_PLAY_MS);
    fixture.detectChanges();
    expect(testid(fixture, 'fotograma-posicion')?.textContent).toContain('2 de 3');
    (testid(fixture, 'play') as HTMLButtonElement).click();
    fixture.detectChanges();
    vi.advanceTimersByTime(INTERVALO_PLAY_MS * 3);
    fixture.detectChanges();
    expect(testid(fixture, 'fotograma-posicion')?.textContent).toContain('2 de 3');
    (testid(fixture, 'play') as HTMLButtonElement).click();
    fixture.detectChanges();
    (testid(fixture, 'fotograma-0') as HTMLButtonElement).click();
    fixture.detectChanges();
    vi.advanceTimersByTime(INTERVALO_PLAY_MS * 2);
    fixture.detectChanges();
    expect(testid(fixture, 'fotograma-posicion')?.textContent).toContain('1 de 3');
  });

  it('las teclas solo actúan con el foco en el visor: un espacio o una flecha fuera de él no se intercepta', async () => {
    const { fixture } = montar([foto(0), foto(1), foto(2)]);
    await estabilizar(fixture);
    const tecla = (destino: EventTarget, key: string) => {
      const evento = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      destino.dispatchEvent(evento);
      fixture.detectChanges();
      return evento;
    };
    const motivo = document.body.appendChild(document.createElement('textarea'));
    try {
      expect(tecla(motivo, ' ').defaultPrevented).toBe(false);
      expect(tecla(document, 'ArrowRight').defaultPrevented).toBe(false);
      expect(testid(fixture, 'fotograma-posicion')?.textContent).toContain('1 de 3');
    } finally {
      motivo.remove();
    }
    const opcion = testid(fixture, 'fotograma-0') as HTMLButtonElement;
    expect(tecla(opcion, 'ArrowRight').defaultPrevented).toBe(true);
    expect(testid(fixture, 'fotograma-posicion')?.textContent).toContain('2 de 3');
    expect(tecla(opcion, 'ArrowLeft').defaultPrevented).toBe(true);
    expect(testid(fixture, 'fotograma-posicion')?.textContent).toContain('1 de 3');
    // Sobre un botón el espacio conserva su acción propia (activar el botón), no reproduce.
    expect(tecla(opcion, ' ').defaultPrevented).toBe(false);
  });

  it('pide el video, espera el polling y lo abre como blob; cerrar lo revoca', async () => {
    const { fixture, servicio } = montar([foto(0)]);
    await estabilizar(fixture);
    (testid(fixture, 'pedir-video') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(servicio.solicitar).toHaveBeenCalledWith(REPORTE);
    expect(servicio.esperarListo).toHaveBeenCalledWith(REPORTE, SOLICITUD);
    expect(servicio.abrirVideo).toHaveBeenCalled();
    expect(testid(fixture, 'video-temporal')).not.toBeNull();
    (testid(fixture, 'cerrar-video') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(testid(fixture, 'video-temporal')).toBeNull();
    expect(testid(fixture, 'pedir-video')).not.toBeNull();
  });

  it('si la copia venció, pide una nueva sin re-firmar', async () => {
    const { fixture, servicio } = montar([foto(0)]);
    servicio.esperarListo.mockResolvedValueOnce({ solicitud_id: SOLICITUD, estado: 'vencido', expira_en: null } as never);
    await estabilizar(fixture);
    (testid(fixture, 'pedir-video') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(testid(fixture, 'video-vencido')).not.toBeNull();
    expect(testid(fixture, 'reintentar-video')).not.toBeNull();
    expect(servicio.abrirVideo).not.toHaveBeenCalled();
  });
});
