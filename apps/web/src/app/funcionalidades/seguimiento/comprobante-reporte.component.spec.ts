import { computed, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { ComprobanteReporteComponent, ultimaActualizacion } from './comprobante-reporte.component';
import { ErrorLectura, ReportesService, type FilaMisReportes } from './reportes.service';

/** S7 (DA-48) — comprobante propio con QR a /verificar/:expediente; sin expediente sin QR; ajeno → no encontrado. */

const ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const FILA: FilaMisReportes = {
  reporte_id: ID,
  estado: 'aprobado',
  numero_expediente: 'QTP-2026-000123',
  analisis_estado: 'completado',
  analisis_creado_en: '2026-09-15T12:00:00Z',
  analisis_finalizado_en: '2026-09-15T12:00:20Z',
  analisis_version: 1,
  decision_accion: 'aprobar',
  decision_codigo_confirmado: 'C.02',
  decision_creado_en: '2026-09-16T09:30:00Z',
};

function montar(respuesta: FilaMisReportes | null | Error, sinSesion = false) {
  const uid = signal<string | null>(sinSesion ? null : 'u-1');
  const sesion = {
    listo: vi.fn(async () => undefined),
    tieneSesion: computed(() => uid() !== null),
    asegurarSesion: vi.fn(async () => 'u-1'),
  };
  const reportes = {
    fila: vi.fn(async () => {
      if (respuesta instanceof Error) throw respuesta;
      return respuesta;
    }),
  };
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: SesionService, useValue: sesion }, { provide: ReportesService, useValue: reportes }],
  });
  const fixture = TestBed.createComponent(ComprobanteReporteComponent);
  fixture.componentRef.setInput('id', ID);
  const raiz = fixture.nativeElement as HTMLElement;
  return { fixture, raiz, reportes, sesion, porTestid: (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`) };
}

async function esperarCarga(fixture: ComponentFixture<ComprobanteReporteComponent>, estado: string): Promise<void> {
  await vi.waitFor(async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).querySelector('[data-testid="pantalla-comprobante"]')?.getAttribute('data-estado-carga')).toBe(estado);
  });
}

describe('ComprobanteReporteComponent', () => {
  it('con expediente pinta número, estado, fechas, código confirmado y el QR a /verificar/<n> sin datos personales', async () => {
    const { fixture, raiz, porTestid, reportes } = montar(FILA);
    await esperarCarga(fixture, 'listo');
    expect(reportes.fila).toHaveBeenCalledWith(ID);
    expect(porTestid('comprobante-expediente')?.textContent).toBe('QTP-2026-000123');
    expect(porTestid('qr-codigo')?.getAttribute('data-valor')).toBe(`${location.origin}/verificar/QTP-2026-000123`);
    expect(porTestid('lnk-verificar-comprobante')?.getAttribute('href')).toBe('/verificar/QTP-2026-000123');
    expect(porTestid('comprobante-codigo')?.textContent).toBe('C.02');
    // Quien revisa aprueba el reporte; la infracción la establece la autoridad (Ley 769, art. 129).
    expect(porTestid('comprobante-codigo')?.previousElementSibling?.textContent).toBe('Código con que se aprobó');
    expect(raiz.textContent).not.toMatch(/infracción confirmada/i);
    expect(porTestid('badge-estado')?.textContent).toContain('Aprobado');
    expect(porTestid('comprobante-sin-datos')?.textContent).toContain('no contiene datos personales');
    expect(porTestid('franja-superior')).not.toBeNull();
    expect(raiz.textContent).not.toMatch(/score|señal|confianza|validador|motivo/i);
    expect(raiz.textContent).not.toContain(ID);

    const imprimir = vi.spyOn(globalThis, 'print').mockImplementation(() => undefined);
    porTestid('btn-imprimir-comprobante')?.click();
    expect(imprimir).toHaveBeenCalledTimes(1);
    imprimir.mockRestore();
  });

  it('el número y el QR están disponibles desde la recepción (reporte recién recibido)', async () => {
    const { fixture, porTestid } = montar({ ...FILA, estado: 'recibido', decision_codigo_confirmado: null });
    await esperarCarga(fixture, 'listo');
    expect(porTestid('comprobante-expediente')?.textContent).toBe('QTP-2026-000123');
    expect(porTestid('qr-codigo')?.getAttribute('data-valor')).toBe(`${location.origin}/verificar/QTP-2026-000123`);
    expect(porTestid('aviso-sin-expediente')).toBeNull();
  });

  it('respaldo: una fila sin número lo dice (se asigna al recibir) y no pinta QR ni código', async () => {
    const { fixture, porTestid } = montar({ ...FILA, estado: 'en_analisis', numero_expediente: null, decision_codigo_confirmado: null });
    await esperarCarga(fixture, 'listo');
    expect(porTestid('aviso-sin-expediente')?.textContent).toContain('se asigna al recibir');
    expect(porTestid('aviso-sin-expediente')?.textContent).not.toContain('termina su análisis');
    expect(porTestid('qr-codigo')).toBeNull();
    expect(porTestid('comprobante-codigo')).toBeNull();
  });

  it('un código confirmado no se muestra si el reporte no está aprobado', async () => {
    const { fixture, porTestid } = montar({ ...FILA, estado: 'devuelto' });
    await esperarCarga(fixture, 'listo');
    expect(porTestid('comprobante-codigo')).toBeNull();
  });

  it('ajeno o inexistente → «No encontramos este reporte», sin acciones de impresión', async () => {
    const { fixture, porTestid } = montar(null);
    await esperarCarga(fixture, 'no_encontrado');
    expect(porTestid('comprobante-no-encontrado')?.textContent).toContain('No encontramos este reporte');
    expect(porTestid('btn-imprimir-comprobante')).toBeNull();
  });

  it('sin sesión no crea ninguna: va directo a «No encontramos este reporte» sin leer nada', async () => {
    const { fixture, porTestid, reportes, sesion } = montar(FILA, true);
    await esperarCarga(fixture, 'no_encontrado');
    expect(porTestid('comprobante-no-encontrado')?.textContent).toContain('No encontramos este reporte');
    expect(sesion.asegurarSesion).not.toHaveBeenCalled();
    expect(reportes.fila).not.toHaveBeenCalled();
  });

  it('un error de lectura muestra su código', async () => {
    const { fixture, raiz } = montar(new ErrorLectura('LEC-500'));
    await esperarCarga(fixture, 'error');
    expect(raiz.textContent).toContain('LEC-500');
    TestBed.resetTestingModule();
    const otro = montar(new Error('red'));
    await esperarCarga(otro.fixture, 'error');
    expect(otro.raiz.textContent).toContain('LEC-RED');
  });

  it('última actualización: decisión, fin del análisis o envío', () => {
    expect(ultimaActualizacion(FILA)).toBe('2026-09-16T09:30:00Z');
    expect(ultimaActualizacion({ ...FILA, decision_creado_en: null })).toBe('2026-09-15T12:00:20Z');
    expect(ultimaActualizacion({ ...FILA, decision_creado_en: null, analisis_finalizado_en: null })).toBe('2026-09-15T12:00:00Z');
    expect(ultimaActualizacion({ decision_creado_en: null, analisis_finalizado_en: null, analisis_creado_en: null })).toBeNull();
  });
});
