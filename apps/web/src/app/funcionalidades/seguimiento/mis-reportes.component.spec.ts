import { computed, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { PUERTO_CAPTCHA, type PuertoCaptcha } from '../../compartido/captcha/puerto-captcha';
import { RealtimeService, type Suscripcion } from '../../compartido/clientes/realtime.service';
import { SesionService } from '../../compartido/clientes/sesion.service';
import { ColaOfflineService } from '../captura/servicios/cola-offline.service';
import { MENSAJE_CORREO_CONFIRMADO } from '../cuenta/cuenta.logica';
import { MisReportesComponent } from './mis-reportes.component';
import { ReportesService, TAMANO_LOTE_MIS_REPORTES, type FilaMisReportes, type LoteMisReportes } from './reportes.service';

/**
 * E2 / E7 — `/mis-reportes` es de solo lectura: nunca crea una sesión (sin sesión, estado vacío sin lectura ni
 * CAPTCHA), lista `v_mis_reportes` sin score en lotes con «Ver más reportes», sigue al uid vigente si la sesión aparece
 * o cambia, invita a crear una cuenta (AC-10 E10.4, DA-76) y enlaza a «Mi cuenta». E7.2 — si la conversión se confirma
 * en otra pestaña, la invitación desaparece con la sesión anónima y la pantalla muestra el aviso.
 */

const UID_PREVIO = '0e2e0000-0000-4000-8000-000000000011';
const UID_NUEVO = '0e2e0000-0000-4000-8000-000000000012';
const UID_OTRA_CUENTA = '0e2e0000-0000-4000-8000-000000000013';

const FILA = {
  reporte_id: '2f3a9c1e-8b47-4d2a-9f31-6c0e5a7b8d90',
  estado: 'en_revision',
  numero_expediente: 'QTP-2026-000100',
  decision_codigo_confirmado: null,
  analisis_creado_en: '2026-09-14T14:00:00Z',
} as unknown as FilaMisReportes;

function sesionSimulada(uidPrevio: string | null, falla = false, anonima = true) {
  const uid = signal<string | null>(uidPrevio);
  const anonimo = signal(anonima);
  const tokens: (string | null | undefined)[] = [];
  return {
    uid,
    anonimo,
    tokens,
    listo: vi.fn(async () => undefined),
    tieneSesion: computed(() => uid() !== null),
    esAnonimo: computed(() => anonimo()),
    asegurarSesion: vi.fn(async (token?: string | null) => {
      tokens.push(token);
      if (uid()) return uid() as string;
      if (falla) throw new Error('sin red (sintético)');
      uid.set(UID_NUEVO);
      return UID_NUEVO;
    }),
  };
}

interface Opciones {
  sesion: ReturnType<typeof sesionSimulada>;
  filas?: FilaMisReportes[];
  puerto?: PuertoCaptcha;
}

const lote = (filas: FilaMisReportes[], hayMas = false): LoteMisReportes => ({ filas, hayMas });

function montar(op: Opciones) {
  const reportes = { listar: vi.fn(async (_busqueda?: string, _limite?: number): Promise<LoteMisReportes> => lote(op.filas ?? [])) };
  const suscripcion: Suscripcion = { modo: signal('polling' as const).asReadonly(), detener: vi.fn() };
  const realtime = { observarMisReportes: vi.fn((_uid: string, _recargar: () => void) => suscripcion) };
  const cola = {
    iniciar: vi.fn(),
    ultimoEnvio: signal<string[]>([]),
    pendientes: signal(0),
    conError: signal([]),
    procesando: signal(false),
    purgadas: signal(0),
    entradas: signal([]),
    procesar: vi.fn(async () => undefined),
    descartar: vi.fn(async () => undefined),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: SesionService, useValue: op.sesion },
      { provide: ReportesService, useValue: reportes },
      { provide: RealtimeService, useValue: realtime },
      { provide: ColaOfflineService, useValue: cola },
      ...(op.puerto ? [{ provide: PUERTO_CAPTCHA, useValue: op.puerto }] : []),
    ],
  });
  const fixture = TestBed.createComponent(MisReportesComponent);
  const raiz = fixture.nativeElement as HTMLElement;
  return { fixture, raiz, reportes, realtime, suscripcion, cola, porTestid: (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`) };
}

async function esperarEstado(fixture: ComponentFixture<MisReportesComponent>, listo: (raiz: HTMLElement) => boolean): Promise<void> {
  await vi.waitFor(async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    expect(listo(fixture.nativeElement as HTMLElement)).toBe(true);
  });
}

const FILAS_HISTORIAL = [
  { ...FILA, reporte_id: '1f3a9c1e-8b47-4d2a-9f31-6c0e5a7b8d01', estado: 'en_revision', numero_expediente: 'QTP-2026-000101', analisis_creado_en: new Date().toISOString() },
  { ...FILA, reporte_id: '1f3a9c1e-8b47-4d2a-9f31-6c0e5a7b8d02', estado: 'aprobado', numero_expediente: 'QTP-2026-000102', analisis_creado_en: '2025-01-10T15:00:00Z' },
  { ...FILA, reporte_id: '1f3a9c1e-8b47-4d2a-9f31-6c0e5a7b8d03', estado: 'recibido', numero_expediente: 'QTP-2026-000103', analisis_creado_en: new Date().toISOString() },
] as unknown as FilaMisReportes[];

describe('MisReportesComponent', () => {
  it('sin sesión no crea ninguna: muestra el estado vacío con «Reportar», sin leer, sin suscribirse ni pedir CAPTCHA', async () => {
    const puerto: PuertoCaptcha = { activo: true, obtenerToken: vi.fn(async () => 'token'), reiniciar: vi.fn() };
    const sesion = sesionSimulada(null);
    const { fixture, porTestid, reportes, realtime, cola } = montar({ sesion, filas: [FILA], puerto });
    await esperarEstado(fixture, (r) => r.querySelector('[data-testid="btn-reportar-vacio"]') !== null);
    expect(cola.iniciar).toHaveBeenCalledTimes(1);
    expect(sesion.asegurarSesion).not.toHaveBeenCalled();
    expect(puerto.obtenerToken).not.toHaveBeenCalled();
    expect(reportes.listar).not.toHaveBeenCalled();
    expect(realtime.observarMisReportes).not.toHaveBeenCalled();
    expect(porTestid('mis-reportes-vacio')?.getAttribute('data-sin-sesion')).toBe('true');
    expect(porTestid('mis-reportes-vacio')?.textContent).toContain('Si tienes cuenta, ingresa');
    expect(porTestid('modo-actualizacion')).toBeNull();
    expect(porTestid('captcha')).toBeNull();
    expect(porTestid('invitacion-cuenta')).toBeNull();
  });

  it('con sesión lista los reportes propios, se suscribe con ese uid e invita a crear la cuenta', async () => {
    const sesion = sesionSimulada(UID_PREVIO);
    const { fixture, porTestid, reportes, realtime } = montar({ sesion, filas: [FILA] });
    await esperarEstado(fixture, (r) => r.querySelector('[data-testid="lista-reportes"]') !== null);
    expect(sesion.asegurarSesion).not.toHaveBeenCalled();
    expect(reportes.listar).toHaveBeenCalledTimes(1);
    expect(reportes.listar).toHaveBeenCalledWith('', TAMANO_LOTE_MIS_REPORTES);
    expect(realtime.observarMisReportes).toHaveBeenCalledWith(UID_PREVIO, expect.any(Function));
    expect(porTestid('item-reporte')?.getAttribute('data-reporte-id')).toBe(FILA.reporte_id);
    expect(porTestid('modo-actualizacion')?.getAttribute('data-modo')).toBe('polling');
    expect(porTestid('nav-mi-cuenta')?.getAttribute('href')).toBe('/mi-cuenta');
    expect(porTestid('invitacion-cuenta')?.textContent).toContain('Crea tu cuenta para conservar tu reporte');
    expect(porTestid('lnk-crear-cuenta-invitacion')?.getAttribute('href')).toBe('/crear-cuenta?volver=%2Fmis-reportes');
    expect(porTestid('lnk-ingresar-invitacion')?.getAttribute('href')).toBe('/ingresar?volver=%2Fmis-reportes');
    expect((fixture.nativeElement as HTMLElement).textContent).not.toMatch(/score|señal|payload/i);
  });

  it('si la sesión aparece después (otra pestaña o el ingreso), lista y se suscribe; al salir vuelve al vacío y deja de escuchar', async () => {
    const sesion = sesionSimulada(null);
    const { fixture, reportes, realtime, suscripcion } = montar({ sesion, filas: [FILA] });
    await esperarEstado(fixture, (r) => r.querySelector('[data-testid="btn-reportar-vacio"]') !== null);
    sesion.uid.set(UID_NUEVO);
    await esperarEstado(fixture, (r) => r.querySelector('[data-testid="lista-reportes"]') !== null);
    expect(realtime.observarMisReportes).toHaveBeenCalledWith(UID_NUEVO, expect.any(Function));
    expect(reportes.listar).toHaveBeenCalledTimes(1);

    sesion.uid.set(null);
    await esperarEstado(fixture, (r) => r.querySelector('[data-testid="btn-reportar-vacio"]') !== null);
    expect(suscripcion.detener).toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('[data-testid="lista-reportes"]')).toBeNull();
    expect(sesion.asegurarSesion).not.toHaveBeenCalled();
  });

  it('con más reportes que el lote ofrece «Ver más reportes», que pide el lote siguiente', async () => {
    const sesion = sesionSimulada(UID_PREVIO);
    const { fixture, porTestid, reportes } = montar({ sesion });
    reportes.listar.mockImplementation(async (_busqueda?: string, limite?: number) =>
      limite === TAMANO_LOTE_MIS_REPORTES ? lote([FILAS_HISTORIAL[0]!], true) : lote(FILAS_HISTORIAL, false),
    );
    await esperarEstado(fixture, (r) => r.querySelector('[data-testid="btn-ver-mas-reportes"]') !== null);
    expect(porTestid('conteo-historial')?.textContent).toContain('Mostrando tus 1 reportes más recientes');
    porTestid('btn-ver-mas-reportes')?.click();
    await esperarEstado(fixture, (r) => r.querySelectorAll('[data-testid="item-reporte"]').length === 3);
    expect(reportes.listar).toHaveBeenLastCalledWith('', TAMANO_LOTE_MIS_REPORTES * 2);
    expect(porTestid('btn-ver-mas-reportes')).toBeNull();
  });

  it('sin reportes muestra el estado vacío con el acceso a «Reportar»', async () => {
    const sesion = sesionSimulada(UID_PREVIO);
    const { fixture, porTestid } = montar({ sesion, filas: [] });
    await esperarEstado(fixture, (r) => r.querySelector('[data-testid="btn-reportar-vacio"]') !== null);
    expect(porTestid('btn-reportar-vacio')?.getAttribute('href')).toBe('/reportar');
    expect(porTestid('lista-reportes')).toBeNull();
  });

  it('si la lectura falla muestra el error con su código', async () => {
    const sesion = sesionSimulada(UID_PREVIO);
    const { fixture, raiz, reportes } = montar({ sesion });
    reportes.listar.mockRejectedValue(new Error('sin red (sintético)'));
    await esperarEstado(fixture, (r) => (r.textContent ?? '').includes('Código LEC-RED'));
    expect(raiz.textContent).toContain('No pudimos cargar tus reportes');
  });

  describe('invitación y correo confirmado (AC-10 E10.4, E7.2)', () => {
    it('la invitación lleva la cifra de la lista completa; con una búsqueda, sin cifra', async () => {
      const sesion = sesionSimulada(UID_PREVIO);
      const { fixture, porTestid, raiz } = montar({ sesion, filas: FILAS_HISTORIAL });
      // Mientras la lista carga, la invitación no da cifra; con la lista completa, sí.
      await esperarEstado(fixture, (r) => (r.querySelector('[data-testid="invitacion-cuenta"]')?.textContent ?? '').includes('tus 3 reportes'));
      expect(porTestid('invitacion-cuenta')?.textContent).toContain('Crea tu cuenta para conservar tus 3 reportes');
      const buscar = porTestid('input-buscar-mis-reportes') as HTMLInputElement;
      buscar.value = '000101';
      buscar.dispatchEvent(new Event('input'));
      await esperarEstado(fixture, () => (raiz.querySelector('[data-testid="invitacion-cuenta"]')?.textContent ?? '').includes('conservar tus reportes'));
    });

    it('si la conversión se confirma en otra pestaña, la invitación se retira con la sesión anónima y la pantalla muestra «Correo confirmado»', async () => {
      const sesion = sesionSimulada(UID_PREVIO);
      const { fixture, porTestid } = montar({ sesion, filas: [FILA] });
      await esperarEstado(fixture, (r) => r.querySelector('[data-testid="invitacion-cuenta"]') !== null);
      expect(porTestid('aviso-correo-confirmado')).toBeNull();
      sesion.anonimo.set(false);
      await esperarEstado(fixture, (r) => r.querySelector('[data-testid="aviso-correo-confirmado"]') !== null);
      expect(porTestid('invitacion-cuenta')).toBeNull();
      expect(porTestid('aviso-correo-confirmado')?.textContent).toContain(MENSAJE_CORREO_CONFIRMADO);
      expect(porTestid('lista-reportes')).not.toBeNull();
      expect(sesion.asegurarSesion).not.toHaveBeenCalled();
    });

    it('abrir con una cuenta no invita ni muestra el aviso', async () => {
      const sesion = sesionSimulada(UID_PREVIO, false, false);
      const { fixture, porTestid } = montar({ sesion, filas: [FILA] });
      await esperarEstado(fixture, (r) => r.querySelector('[data-testid="lista-reportes"]') !== null);
      expect(porTestid('invitacion-cuenta')).toBeNull();
      expect(porTestid('aviso-correo-confirmado')).toBeNull();
    });

    it('pasar a otra cuenta (otro uid) no es confirmar el correo de esta sesión', async () => {
      const sesion = sesionSimulada(UID_PREVIO);
      const { fixture, porTestid } = montar({ sesion, filas: [FILA] });
      await esperarEstado(fixture, (r) => r.querySelector('[data-testid="invitacion-cuenta"]') !== null);
      sesion.uid.set(UID_OTRA_CUENTA);
      sesion.anonimo.set(false);
      await esperarEstado(fixture, (r) => r.querySelector('[data-testid="invitacion-cuenta"]') === null);
      expect(porTestid('aviso-correo-confirmado')).toBeNull();
    });
  });

  describe('historial: resumen, filtros y comprobante (S5, S6, S7)', () => {
    const ids = (raiz: HTMLElement) => [...raiz.querySelectorAll('[data-testid="item-reporte"]')].map((e) => e.getAttribute('data-reporte-id'));

    it('resume por grupo, sin score ni señales, y enlaza el comprobante solo con expediente', async () => {
      const sesion = sesionSimulada(UID_PREVIO);
      const { fixture, raiz, porTestid } = montar({ sesion, filas: FILAS_HISTORIAL });
      await esperarEstado(fixture, (r) => r.querySelector('[data-testid="lista-reportes"]') !== null);
      const resumen = porTestid('resumen-reportes');
      expect(resumen?.getAttribute('data-total')).toBe('3');
      expect(resumen?.getAttribute('data-grupo-en_revision')).toBe('1');
      expect(resumen?.getAttribute('data-grupo-decididos')).toBe('1');
      expect(resumen?.getAttribute('data-grupo-enviados')).toBe('1');
      expect(resumen?.getAttribute('data-grupo-archivados')).toBe('0');
      expect(porTestid('filtro-grupo-todos')?.getAttribute('aria-pressed')).toBe('true');
      expect(porTestid('conteo-historial')?.textContent).toContain('Mostrando tus 3 reportes');
      const comprobantes = [...raiz.querySelectorAll<HTMLAnchorElement>('[data-testid="lnk-comprobante"]')];
      expect(comprobantes.map((a) => a.getAttribute('href'))).toEqual([
        `/mis-reportes/${FILAS_HISTORIAL[0]!.reporte_id}/comprobante`,
        `/mis-reportes/${FILAS_HISTORIAL[1]!.reporte_id}/comprobante`,
        `/mis-reportes/${FILAS_HISTORIAL[2]!.reporte_id}/comprobante`,
      ]);
      // Todo reporte nace con número: cada fila lo muestra, también la recién recibida.
      expect([...raiz.querySelectorAll('[data-testid="item-numero-expediente"]')].map((e) => e.textContent?.trim())).toEqual([
        'QTP-2026-000101',
        'QTP-2026-000102',
        'QTP-2026-000103',
      ]);
      expect(raiz.textContent).not.toMatch(/score|señal|confianza|puntaje/i);
    });

    it('respaldo: una fila vieja sin número dice «Número pendiente» y no ofrece comprobante', async () => {
      const sesion = sesionSimulada(UID_PREVIO);
      const { fixture, raiz } = montar({ sesion, filas: [{ ...FILA, numero_expediente: null }] });
      await esperarEstado(fixture, (r) => r.querySelector('[data-testid="lista-reportes"]') !== null);
      expect(raiz.querySelector('[data-testid="item-numero-expediente"]')?.textContent?.trim()).toBe('Número pendiente');
      expect(raiz.querySelector('[data-testid="lnk-comprobante"]')).toBeNull();
    });

    it('la búsqueda por número filtra en el servidor (saneada) y, sin coincidencias, ofrece ver todos', async () => {
      const sesion = sesionSimulada(UID_PREVIO);
      const { fixture, raiz, reportes, porTestid } = montar({ sesion, filas: FILAS_HISTORIAL });
      reportes.listar.mockImplementation(async (busqueda?: string) => {
        if (!busqueda) return lote(FILAS_HISTORIAL);
        return lote(FILAS_HISTORIAL.filter((f) => f.numero_expediente?.endsWith(busqueda)));
      });
      await esperarEstado(fixture, (r) => r.querySelector('[data-testid="lista-reportes"]') !== null);
      const entrada = porTestid('input-buscar-mis-reportes') as HTMLInputElement;
      entrada.value = ' 102 ';
      entrada.dispatchEvent(new Event('input'));
      await esperarEstado(fixture, (r) => ids(r).length === 1);
      expect(reportes.listar).toHaveBeenLastCalledWith('102', TAMANO_LOTE_MIS_REPORTES);
      expect(ids(raiz)).toEqual([FILAS_HISTORIAL[1]!.reporte_id]);

      entrada.value = 'qtp-2026-999999';
      entrada.dispatchEvent(new Event('input'));
      await esperarEstado(fixture, (r) => r.querySelector('[data-testid="busqueda-sin-resultados"]') !== null);
      expect(reportes.listar).toHaveBeenLastCalledWith('QTP-2026-999999', TAMANO_LOTE_MIS_REPORTES);
      porTestid('btn-limpiar-busqueda')?.click();
      await esperarEstado(fixture, (r) => ids(r).length === 3);
      expect(reportes.listar).toHaveBeenLastCalledWith('', TAMANO_LOTE_MIS_REPORTES);
    });

    it('un chip cambia la lista y la URL (?estado=), y «Siempre» con «Quitar filtros» la limpian', async () => {
      const sesion = sesionSimulada(UID_PREVIO);
      const { fixture, raiz, porTestid } = montar({ sesion, filas: FILAS_HISTORIAL });
      const router = TestBed.inject(Router);
      await esperarEstado(fixture, (r) => r.querySelector('[data-testid="lista-reportes"]') !== null);
      porTestid('filtro-grupo-en_revision')?.click();
      await esperarEstado(fixture, (r) => ids(r).length === 1);
      expect(router.url).toBe('/?estado=en_revision');
      expect(ids(raiz)).toEqual([FILAS_HISTORIAL[0]!.reporte_id]);
      expect(porTestid('filtro-grupo-en_revision')?.getAttribute('aria-pressed')).toBe('true');
      expect(porTestid('conteo-historial')?.textContent).toContain('Mostrando 1 de 3 reportes');

      porTestid('filtro-grupo-todos')?.click();
      await esperarEstado(fixture, (r) => ids(r).length === 3);
      porTestid('filtro-dias-30')?.click();
      await esperarEstado(fixture, (r) => ids(r).length === 2);
      expect(router.url).toMatch(/^\/\?desde=\d{4}-\d{2}-\d{2}&hasta=\d{4}-\d{2}-\d{2}$/);
      expect(porTestid('filtro-dias-30')?.getAttribute('aria-pressed')).toBe('true');
      porTestid('btn-limpiar-filtros')?.click();
      await esperarEstado(fixture, (r) => ids(r).length === 3);
      expect(router.url).toBe('/');
    });

    it('las fechas propias filtran y un rango sin resultados muestra el estado vacío honesto', async () => {
      const sesion = sesionSimulada(UID_PREVIO);
      const { fixture, porTestid } = montar({ sesion, filas: FILAS_HISTORIAL });
      const router = TestBed.inject(Router);
      await esperarEstado(fixture, (r) => r.querySelector('[data-testid="lista-reportes"]') !== null);
      const desde = porTestid('filtro-desde') as HTMLInputElement;
      desde.value = '2025-01-01';
      desde.dispatchEvent(new Event('change'));
      const hasta = porTestid('filtro-hasta') as HTMLInputElement;
      await esperarEstado(fixture, () => router.url.includes('desde=2025-01-01'));
      hasta.value = '2025-01-31';
      hasta.dispatchEvent(new Event('change'));
      await esperarEstado(fixture, (r) => ids(r).length === 1);
      expect(ids(fixture.nativeElement as HTMLElement)).toEqual([FILAS_HISTORIAL[1]!.reporte_id]);

      await router.navigateByUrl('/?estado=archivados');
      await esperarEstado(fixture, (r) => r.querySelector('[data-testid="historial-vacio-filtrado"]') !== null);
      expect(porTestid('historial-vacio-filtrado')?.textContent).toContain('Archivados');
      expect(porTestid('lista-reportes')).toBeNull();
      porTestid('btn-limpiar-filtros-vacio')?.click();
      await esperarEstado(fixture, (r) => ids(r).length === 3);
      expect(router.url).toBe('/');
    });

    it('params inválidos en la URL se ignoran (sin filtro)', async () => {
      const sesion = sesionSimulada(UID_PREVIO);
      const { fixture } = montar({ sesion, filas: FILAS_HISTORIAL });
      await TestBed.inject(Router).navigateByUrl('/?estado=score&desde=ayer');
      await esperarEstado(fixture, (r) => ids(r).length === 3);
    });
  });
});
