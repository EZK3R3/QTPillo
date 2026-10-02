import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { PUERTO_CAPTCHA, type PuertoCaptcha } from '../../compartido/captcha/puerto-captcha';
import { SesionService } from '../../compartido/clientes/sesion.service';
import { MENSAJE_CORREO_CONFIRMADO } from '../cuenta/cuenta.logica';
import { DetalleReporteComponent } from './detalle-reporte.component';
import { construirLineaTiempo } from './linea-tiempo';
import { ReportesService, type DetalleReporte, type FilaMisReportes } from './reportes.service';

/**
 * E7 — detalle del ciudadano: estado, derivada redactada si existe, QR a /verificar/:expediente y nunca score ni
 * señales. E8.2 — con el CAPTCHA activo pide el token `anonimo` solo sin sesión persistida. AC-10 E10.4 — con la sesión
 * anónima invita a crear la cuenta (vuelve a este reporte); E7.2 — si la conversión se confirma en otra pestaña, la
 * invitación desaparece con la sesión anónima y la pantalla muestra el aviso.
 */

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

async function montar(valor: DetalleReporte | null, opciones: { conSesion?: boolean; anonima?: boolean; puerto?: PuertoCaptcha } = {}) {
  const reportes = {
    detalle: vi.fn(async () => valor),
    descargarDerivada: vi.fn(async () => new Blob([new Uint8Array(4)], { type: 'image/jpeg' })),
  };
  const conSesion = opciones.conSesion ?? true;
  const anonimo = signal(opciones.anonima ?? false);
  const uid = signal<string | null>(conSesion ? 'uid-sintetico' : null);
  const sesion = {
    anonimo,
    uid,
    listo: vi.fn(async () => undefined),
    asegurarSesion: vi.fn(async () => 'uid-sintetico'),
    esAnonimo: computed(() => anonimo()),
    tieneSesion: computed(() => uid() !== null),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: SesionService, useValue: sesion },
      { provide: ReportesService, useValue: reportes },
      ...(opciones.puerto ? [{ provide: PUERTO_CAPTCHA, useValue: opciones.puerto }] : []),
    ],
  });
  const fixture = TestBed.createComponent(DetalleReporteComponent);
  fixture.componentRef.setInput('id', ID);
  const refrescar = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  for (let i = 0; i < 3; i++) await refrescar();
  const raiz = fixture.nativeElement as HTMLElement;
  return { raiz, reportes, sesion, refrescar, porTestid: (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`) };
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
    expect(porTestid('detalle-numero-expediente')?.textContent).toContain(EXPEDIENTE);
    // Quien revisa aprueba el reporte; la infracción la establece la autoridad (Ley 769, art. 129).
    const aprobado = raiz.querySelector('.confirmado');
    expect(aprobado?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Reporte aprobado con el código C.02');
    expect(aprobado?.querySelector('.qx-mono')?.textContent).toBe('C.02');
    expect(raiz.textContent).not.toMatch(/infracción confirmada/i);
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
    // Respaldo: todo reporte nace con número; una fila sin él lo dice sin inventarlo.
    expect(porTestid('detalle-numero-expediente')?.textContent).toContain('Número de expediente pendiente');
    expect(porTestid('explicacion-estado')?.textContent?.trim().length).toBeGreaterThan(0);
  });

  it('un reporte ajeno o inexistente se presenta como no encontrado', async () => {
    const { porTestid } = await montar(null);
    expect(porTestid('detalle-no-encontrado')).not.toBeNull();
    expect(porTestid('qr-codigo')).toBeNull();
  });

  it('con la sesión anónima invita a crear la cuenta y vuelve a este reporte; al confirmar la conversión (mismo uid) se retira y muestra «Correo confirmado» (E7.2)', async () => {
    const { sesion, porTestid, refrescar } = await montar(detalle({ derivada: false }), { anonima: true });
    expect(porTestid('invitacion-cuenta')?.textContent).toContain('Crea tu cuenta para conservar tus reportes');
    expect(porTestid('lnk-crear-cuenta-invitacion')?.getAttribute('href')).toBe(`/crear-cuenta?volver=%2Fmis-reportes%2F${ID}`);
    expect(porTestid('lnk-ingresar-invitacion')?.getAttribute('href')).toBe(`/ingresar?volver=%2Fmis-reportes%2F${ID}`);
    expect(porTestid('aviso-correo-confirmado')).toBeNull();
    sesion.anonimo.set(false);
    await refrescar();
    expect(porTestid('invitacion-cuenta')).toBeNull();
    expect(porTestid('aviso-correo-confirmado')?.textContent).toContain(MENSAJE_CORREO_CONFIRMADO);
  });

  it('un reporte no encontrado no invita a crear cuenta', async () => {
    const { porTestid } = await montar(null, { anonima: true });
    expect(porTestid('detalle-no-encontrado')).not.toBeNull();
    expect(porTestid('invitacion-cuenta')).toBeNull();
  });

  it('abrir con una cuenta, o pasar a otra cuenta, no invita ni muestra «Correo confirmado»', async () => {
    const conCuenta = await montar(detalle({ derivada: false }));
    expect(conCuenta.porTestid('invitacion-cuenta')).toBeNull();
    expect(conCuenta.porTestid('aviso-correo-confirmado')).toBeNull();
    TestBed.resetTestingModule();
    const otra = await montar(detalle({ derivada: false }), { anonima: true });
    otra.sesion.uid.set('uid-otra-cuenta');
    otra.sesion.anonimo.set(false);
    await otra.refrescar();
    expect(otra.porTestid('invitacion-cuenta')).toBeNull();
    expect(otra.porTestid('aviso-correo-confirmado')).toBeNull();
  });

  it('sin sesión no crea ninguna ni pide CAPTCHA: ofrece ingresar y no lee el reporte', async () => {
    const puerto: PuertoCaptcha = { activo: true, obtenerToken: vi.fn(async () => 'nunca'), reiniciar: vi.fn() };
    const { sesion, porTestid, reportes } = await montar(detalle(), { conSesion: false, puerto });
    expect(porTestid('pantalla-detalle-reporte')?.getAttribute('data-estado-carga')).toBe('sin_sesion');
    expect(porTestid('detalle-sin-sesion')).not.toBeNull();
    expect(porTestid('lnk-ingresar-detalle')?.getAttribute('href')).toBe(`/ingresar?volver=%2Fmis-reportes%2F${ID}`);
    expect(sesion.asegurarSesion).not.toHaveBeenCalled();
    expect(puerto.obtenerToken).not.toHaveBeenCalled();
    expect(reportes.detalle).not.toHaveBeenCalled();
    expect(porTestid('captcha')).toBeNull();
  });

  it('si la sesión aparece después (ingreso u otra pestaña), lee el reporte con ella', async () => {
    const { sesion, porTestid, reportes, refrescar } = await montar(detalle(), { conSesion: false });
    expect(porTestid('pantalla-detalle-reporte')?.getAttribute('data-estado-carga')).toBe('sin_sesion');
    sesion.uid.set('uid-sintetico');
    await vi.waitFor(async () => {
      await refrescar();
      expect(porTestid('pantalla-detalle-reporte')?.getAttribute('data-estado-carga')).toBe('listo');
    });
    expect(reportes.detalle).toHaveBeenCalledTimes(1);
    expect(sesion.asegurarSesion).not.toHaveBeenCalled();
  });

  it('con sesión lee una sola vez aunque la sesión emita el mismo uid otra vez', async () => {
    const { sesion, reportes, refrescar } = await montar(detalle());
    sesion.uid.set('uid-sintetico');
    await refrescar();
    expect(reportes.detalle).toHaveBeenCalledTimes(1);
    expect(sesion.asegurarSesion).not.toHaveBeenCalled();
  });
});
