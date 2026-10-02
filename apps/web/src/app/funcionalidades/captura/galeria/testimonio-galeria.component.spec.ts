import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MEDIR_TESTIMONIO, TestimonioGaleriaComponent, type MedidaTestimonio } from './testimonio-galeria.component';

let fixture: ComponentFixture<TestimonioGaleriaComponent>;
let crearOriginal: typeof URL.createObjectURL;
let revocarOriginal: typeof URL.revokeObjectURL;

const q = <T extends Element = HTMLElement>(id: string): T | null => fixture.nativeElement.querySelector(`[data-testid="${id}"]`) as T | null;

/** Archivo con cabecera real: MP4 (`ftyp isom`) o WebM (EBML). */
function archivoVideo(mime: string, tipo: 'mp4' | 'webm' | 'qt' | 'desconocido' = 'mp4', bytes = 1024): File {
  const cabecera =
    tipo === 'webm'
      ? new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
      : tipo === 'mp4'
        ? new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0])
        : tipo === 'qt'
          ? new Uint8Array([0, 0, 0, 0x14, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0x20, 0x20, 0, 0, 0, 0])
          : new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const resto = new Uint8Array(Math.max(0, bytes - 16));
  return new File([cabecera, resto], 'video-sintetico', { type: mime });
}

async function montar(archivo: File, medida: MedidaTestimonio): Promise<void> {
  TestBed.configureTestingModule({ providers: [{ provide: MEDIR_TESTIMONIO, useValue: async () => medida }] });
  fixture = TestBed.createComponent(TestimonioGaleriaComponent);
  fixture.componentRef.setInput('archivo', archivo);
  await fixture.whenStable();
  fixture.detectChanges();
}

describe('qx-testimonio-galeria', () => {
  beforeEach(() => {
    crearOriginal = URL.createObjectURL;
    revocarOriginal = URL.revokeObjectURL;
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn(() => 'blob:testimonio') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: crearOriginal });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revocarOriginal });
  });

  it('video ≤ 23 s: preview con controls, placa de procedencia, duración y aviso de no-envío; ningún botón de reporte', async () => {
    await montar(archivoVideo('video/mp4', 'mp4'), { duracionS: 12, reproducible: true });
    expect(document.activeElement?.id).toBe('titulo-testimonio');
    const video = q<HTMLVideoElement>('testimonio-video');
    expect(video).not.toBeNull();
    expect(video!.controls).toBe(true);
    expect(video!.getAttribute('src')).toBe('blob:testimonio');
    expect(video!.getAttribute('aria-label')).toContain('12 segundos');
    expect(q('placa-testimonio')!.textContent).toContain('Testimonio · video existente de galería');
    expect(q('duracion-testimonio')!.textContent).toContain('Duración 12 s (máximo 23 s)');
    expect(q('aviso-no-envio')!.textContent).toContain('Este video queda en tu dispositivo');
    expect(q('aviso-no-envio')!.textContent).toContain('Todavía no se envía como reporte');
    // Cero promesa de reporte: no hay botón de envío ni recibo.
    const texto = fixture.nativeElement.textContent as string;
    expect(texto).not.toContain('Enviar');
    expect(texto).not.toContain('Reportar');
    expect(q('btn-elegir-otro')).not.toBeNull();
    expect(q('btn-volver-camara')).not.toBeNull();
    expect(q<HTMLInputElement>('input-testimonio')!.accept).toBe('video/mp4,video/webm,video/quicktime');
  });

  it('video > 23 s: rechazo con la duración real, sin recorte, con Elegir otro / Volver a la cámara', async () => {
    await montar(archivoVideo('video/mp4', 'mp4'), { duracionS: 45, reproducible: true });
    expect(q('testimonio-video')).toBeNull();
    expect(q('error-testimonio')!.textContent).toContain('dura 45 s y el máximo es 23 s. Elegí otro video.');
    expect(q('error-testimonio')!.textContent).toContain('Código TES-DURACION');
    expect(q('btn-elegir-otro')).not.toBeNull();
    expect(q('btn-volver-camara')).not.toBeNull();
  });

  it('con contexto de envío ofrece «Enviar como reporte» y el aviso de momentos clave', async () => {
    await montar(archivoVideo('video/mp4', 'mp4'), { duracionS: 12, reproducible: true });
    fixture.componentRef.setInput('contexto', {
      uid: '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b',
      aviso_legal_id: '0e2e0000-0000-4000-8000-0000000000a1',
      consentimiento_hash: 'e'.repeat(64),
      fingerprint: 'f'.repeat(32),
      ubicacion: { lat: 6.24, lon: -75.58 },
      precision_m: 12,
      capturado_en: '2026-10-01T12:00:00Z',
      origen_captura: 'galeria',
    });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(q('aviso-envio-testimonio')!.textContent).toContain('Se enviará 1 reporte con sus momentos clave');
    expect(q('btn-enviar-testimonio')).not.toBeNull();
    expect(q('btn-elegir-otro')).not.toBeNull();
    expect(q('btn-volver-camara')).not.toBeNull();
    expect(q('aviso-no-envio')).toBeNull();
  });

  it('video corrupto / no verificable: estado comprensible con reintentar o salir', async () => {
    await montar(archivoVideo('video/webm', 'webm'), { duracionS: Number.NaN, reproducible: false });
    expect(q('testimonio-video')).toBeNull();
    expect(q('error-testimonio')!.textContent).toContain('Código TES-VERIFICAR');
    expect(q('btn-elegir-otro')).not.toBeNull();
    expect(q('btn-volver-camara')).not.toBeNull();
  });

  it('quicktime: formato no soportado aunque se reproduzca (no se promete conversión)', async () => {
    await montar(archivoVideo('video/quicktime', 'qt'), { duracionS: 10, reproducible: true });
    expect(q('error-testimonio')!.textContent).toContain('Código TES-FORMATO');
  });

  it('Volver a la cámara emite cancelar y revoca la vista previa al destruir', async () => {
    await montar(archivoVideo('video/mp4', 'mp4'), { duracionS: 8, reproducible: true });
    const cancelar = vi.fn();
    fixture.componentInstance.cancelar.subscribe(cancelar);
    q<HTMLButtonElement>('btn-volver-camara')!.click();
    expect(cancelar).toHaveBeenCalled();
    fixture.destroy();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:testimonio');
  });

  it('Elegir otro video reabre el selector y emite el nuevo archivo', async () => {
    await montar(archivoVideo('video/mp4', 'mp4'), { duracionS: 8, reproducible: true });
    const entrada = q<HTMLInputElement>('input-testimonio')!;
    const clic = vi.spyOn(entrada, 'click').mockImplementation(() => undefined);
    q<HTMLButtonElement>('btn-elegir-otro')!.click();
    expect(clic).toHaveBeenCalledTimes(1);
    const elegidos: File[] = [];
    fixture.componentInstance.elegirOtro.subscribe((f) => elegidos.push(f));
    const nuevo = archivoVideo('video/webm', 'webm');
    Object.defineProperty(entrada, 'files', { configurable: true, value: [nuevo] });
    entrada.dispatchEvent(new Event('change'));
    expect(elegidos).toEqual([nuevo]);
  });
});
