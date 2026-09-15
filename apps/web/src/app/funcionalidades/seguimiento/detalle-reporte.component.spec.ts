import { computed } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { DetalleReporteComponent } from './detalle-reporte.component';
import { construirLineaTiempo } from './linea-tiempo';
import { ReportesService, type DetalleReporte, type FilaMisReportes } from './reportes.service';

/** E7 — detalle del ciudadano: estado, derivada redactada si existe, QR a /verificar/:expediente y nunca score ni señales. */

const ID = '2f3a9c1e-8b47-4d2a-9f31-6c0e5a7b8d90';
const EXPEDIENTE = 'QTP-2026-000342';
const RUTA_REDACTADA = `5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b/${ID}/redactada-1.jpg`;
const REDACTADA_ID = '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';

function detalle(parcial: { numero?: string | null; derivada?: boolean } = {}): DetalleReporte {
  const fila = {
    reporte_id: ID,
    estado: 'aprobado',
    numero_expediente: parcial.numero === undefined ? EXPEDIENTE : parcial.numero,
    decision_codigo_confirmado: 'C.02',
    analisis_creado_en: '2026-09-14T14:00:00Z',
  } as unknown as FilaMisReportes;
  return {
    fila,
    hitos: construirLineaTiempo([{ secuencia: 1, accion: 'reporte_creado', ocurrido_en: '2026-09-14T14:00:00Z', payload: {} }]),
    derivada: parcial.derivada === false ? null : { evidencia_id: REDACTADA_ID, tipo: 'redactada', ruta_storage: RUTA_REDACTADA },
  };
}

async function montar(valor: DetalleReporte | null) {
  const reportes = {
    detalle: vi.fn(async () => valor),
    descargarDerivada: vi.fn(async () => new Blob([new Uint8Array(4)], { type: 'image/jpeg' })),
  };
  const sesion = {
    asegurarSesion: vi.fn(async () => 'uid-sintetico'),
    esAnonimo: computed(() => false),
    tieneSesion: computed(() => true),
    vincularCorreo: vi.fn(),
  };
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: SesionService, useValue: sesion }, { provide: ReportesService, useValue: reportes }],
  });
  const fixture = TestBed.createComponent(DetalleReporteComponent);
  fixture.componentRef.setInput('id', ID);
  const refrescar = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  for (let i = 0; i < 3; i++) await refrescar();
  const raiz = fixture.nativeElement as HTMLElement;
  return { raiz, reportes, refrescar, porTestid: (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`) };
}

describe('DetalleReporteComponent', () => {
  const originales = { crear: URL.createObjectURL, revocar: URL.revokeObjectURL };

  beforeEach(() => {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn(() => 'blob:derivada-sintetica') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() });
  });
  afterEach(() => {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: originales.crear });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: originales.revocar });
  });

  it('con expediente muestra el número, el enlace y el QR a /verificar/:expediente', async () => {
    const { raiz, porTestid } = await montar(detalle());
    expect(porTestid('pantalla-detalle-reporte')?.getAttribute('data-estado-carga')).toBe('listo');
    expect(porTestid('qr-codigo')?.getAttribute('data-valor')).toBe(`${location.origin}/verificar/${EXPEDIENTE}`);
    expect(raiz.querySelector(`a[href="/verificar/${EXPEDIENTE}"]`)).not.toBeNull();
    expect(porTestid('expediente')?.querySelector('[data-testid="hash-valor"]')?.textContent?.trim()).toBe(EXPEDIENTE);
  });

  it('muestra la derivada redactada descargada de su ruta, nunca el original', async () => {
    const { reportes, porTestid, refrescar } = await montar(detalle());
    expect(reportes.descargarDerivada).toHaveBeenCalledWith(expect.objectContaining({ evidencia_id: REDACTADA_ID, ruta_storage: RUTA_REDACTADA }));
    expect(reportes.descargarDerivada).toHaveBeenCalledTimes(1);
    // La descarga del blob es una segunda promesa tras pintar el detalle: se espera a que llegue.
    await vi.waitFor(async () => {
      await refrescar();
      expect(porTestid('imagen-derivada')?.getAttribute('src')).toBe('blob:derivada-sintetica');
    });
  });

  it('no muestra score, señales, bandas ni umbrales', async () => {
    const { porTestid } = await montar(detalle());
    const texto = (porTestid('pantalla-detalle-reporte')?.textContent ?? '').toLowerCase();
    expect(texto).not.toMatch(/score|puntaje|umbral|señal|banda|confianza/);
  });

  it('sin derivada no hay imagen y sin expediente no hay QR', async () => {
    const { reportes, porTestid } = await montar(detalle({ numero: null, derivada: false }));
    expect(reportes.descargarDerivada).not.toHaveBeenCalled();
    expect(porTestid('imagen-derivada')).toBeNull();
    expect(porTestid('qr-codigo')).toBeNull();
    expect(porTestid('explicacion-estado')?.textContent?.trim().length).toBeGreaterThan(0);
  });

  it('un reporte ajeno o inexistente se presenta como no encontrado', async () => {
    const { porTestid } = await montar(null);
    expect(porTestid('detalle-no-encontrado')).not.toBeNull();
    expect(porTestid('qr-codigo')).toBeNull();
  });
});
