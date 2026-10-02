import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';

import type { FilaMisReportes } from './reportes.service';
import { ReportesService, type DetalleReporte } from './reportes.service';
import { DetalleReporteComponent } from './detalle-reporte.component';
import { SesionService } from '../../compartido/clientes/sesion.service';
import { VideoTemporalService } from '../../compartido/clientes/video-temporal.service';

/**
 * T8 — derivada a demanda del clip: sin derivada se muestra el mensaje de procesamiento (nunca una imagen
 * vacía ni una promesa de análisis); con derivada lista se descarga y se revoca el `blob:` al cerrar.
 */

const REPO = '11111111-2222-4333-8444-555555555555';

function fila(): FilaMisReportes {
  return { reporte_id: REPO, estado: 'recibido', numero_expediente: null, decision_codigo_confirmado: null } as unknown as FilaMisReportes;
}

function sesionFalsa() {
  const uid = signal<string | null>('5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b');
  return { uid, tieneSesion: signal(true), esAnonimo: signal(false), listo: vi.fn(async () => undefined) };
}

async function montar(video: Partial<VideoTemporalService>): Promise<ComponentFixture<DetalleReporteComponent>> {
  const detalle: DetalleReporte = { fila: fila(), hitos: [], derivada: null };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: SesionService, useValue: sesionFalsa() },
      { provide: ReportesService, useValue: { detalle: vi.fn(async () => detalle), descargarDerivada: vi.fn(async () => null) } },
      { provide: VideoTemporalService, useValue: { disponible: true, ...video } },
    ],
  });
  const fixture = TestBed.createComponent(DetalleReporteComponent);
  fixture.componentRef.setInput('id', REPO);
  await fixture.whenStable();
  fixture.detectChanges();
  return fixture;
}

const q = <T extends Element = HTMLElement>(fixture: ComponentFixture<DetalleReporteComponent>, id: string): T | null =>
  fixture.nativeElement.querySelector(`[data-testid="${id}"]`) as T | null;

describe('qx-detalle-reporte — derivada del clip', () => {
  it('sin derivada lista muestra el mensaje de procesamiento y el botón, sin video', async () => {
    const fixture = await montar({ secuencia: vi.fn(async () => ({ reporte_id: REPO, estado_clip: 'procesando', mensaje: null, fotogramas: [] })) });
    expect(q(fixture, 'clip-derivada')).not.toBeNull();
    expect(q(fixture, 'mensaje-clip')?.textContent).toContain('Recibido — video en procesamiento');
    expect(q(fixture, 'btn-ver-protegido')).not.toBeNull();
    expect(q(fixture, 'video-protegido')).toBeNull();
    expect((fixture.nativeElement.textContent as string)).not.toMatch(/anonimizad|infracción detectada|derivada lista/i);
  });

  it('con derivada lista descarga el video y lo revoca al cerrar', async () => {
    const cerrar = vi.fn();
    const video: Partial<VideoTemporalService> = {
      secuencia: vi.fn(async () => ({ reporte_id: REPO, estado_clip: 'listo', mensaje: null, fotogramas: [] })),
      solicitar: vi.fn(async () => ({ solicitud_id: REPO, estado: 'en_proceso' })),
      esperarListo: vi.fn(async () => ({ solicitud_id: REPO, estado: 'listo', expira_en: null })),
      abrirVideo: vi.fn(async () => ({ solicitudId: REPO, objectUrl: 'blob:video-protegido', revocarEn: 1000, cerrar })),
    };
    const fixture = await montar(video);
    q<HTMLButtonElement>(fixture, 'btn-ver-protegido')!.click();
    await vi.waitFor(async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      expect(q(fixture, 'video-protegido')).not.toBeNull();
    });
    expect(q<HTMLVideoElement>(fixture, 'video-protegido')?.getAttribute('src')).toBe('blob:video-protegido');
    q<HTMLButtonElement>(fixture, 'btn-cerrar-video')!.click();
    await fixture.whenStable();
    expect(cerrar).toHaveBeenCalled();
    expect(q(fixture, 'video-protegido')).toBeNull();
  });
});
