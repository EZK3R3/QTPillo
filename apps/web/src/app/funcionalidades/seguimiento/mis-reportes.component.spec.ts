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
import { ReportesService, type FilaMisReportes } from './reportes.service';

/**
 * E2 / E7 — `/mis-reportes` crea la sesión anónima al abrirse (una vez), lista `v_mis_reportes` sin score, ofrece
 * vincular correo y el acceso a «Mi cuenta»; con el CAPTCHA activo pide el token `anonimo` solo sin sesión (E8.2).
 * E7.2 — al confirmar el correo la tarjeta de vincular desaparece con la sesión anónima y la pantalla muestra el aviso.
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
    vincularCorreo: vi.fn(async () => undefined),
    verificarCodigo: vi.fn(async (): Promise<void> => undefined),
  };
}

interface Opciones {
  sesion: ReturnType<typeof sesionSimulada>;
  filas?: FilaMisReportes[];
  puerto?: PuertoCaptcha;
}

function montar(op: Opciones) {
  const reportes = { listar: vi.fn(async (_busqueda?: string): Promise<FilaMisReportes[]> => op.filas ?? []) };
  const suscripcion: Suscripcion = { modo: signal('polling' as const).asReadonly(), detener: vi.fn() };
  const realtime = { observarMisReportes: vi.fn(() => suscripcion) };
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
  return { fixture, raiz, reportes, realtime, cola, porTestid: (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`) };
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
  it('sin sesión crea la anónima una vez, lista los reportes propios, se suscribe con ese uid y ofrece vincular correo y «Mi cuenta»', async () => {
    const sesion = sesionSimulada(null);
    const { fixture, porTestid, reportes, realtime, cola } = montar({ sesion, filas: [FILA] });
    await esperarEstado(fixture, (r) => r.querySelector('[data-testid="lista-reportes"]') !== null);
    expect(cola.iniciar).toHaveBeenCalledTimes(1);
    expect(sesion.asegurarSesion).toHaveBeenCalledTimes(1);
    expect(sesion.tokens).toEqual([null]);
    expect(reportes.listar).toHaveBeenCalledTimes(1);
    expect(realtime.observarMisReportes).toHaveBeenCalledWith(UID_NUEVO, expect.any(Function));
    expect(porTestid('item-reporte')?.getAttribute('data-reporte-id')).toBe(FILA.reporte_id);
    expect(porTestid('modo-actualizacion')?.getAttribute('data-modo')).toBe('polling');
    expect(porTestid('nav-mi-cuenta')?.getAttribute('href')).toBe('/mi-cuenta');
    expect(porTestid('vincular-correo')).not.toBeNull();
    expect(porTestid('captcha')?.getAttribute('data-activo')).toBe('false');
    expect((fixture.nativeElement as HTMLElement).textContent).not.toMatch(/score|señal|payload/i);
  });

  it('sin reportes muestra el estado vacío con el acceso a «Reportar»', async () => {
    const sesion = sesionSimulada(UID_PREVIO);
    const { fixture, porTestid } = montar({ sesion, filas: [] });
    await esperarEstado(fixture, (r) => r.querySelector('[data-testid="btn-reportar-vacio"]') !== null);
    expect(porTestid('btn-reportar-vacio')?.getAttribute('href')).toBe('/reportar');
    expect(porTestid('lista-reportes')).toBeNull();
  });

  it('si no se puede crear la sesión muestra el error SES-INI', async () => {
    const sesion = sesionSimulada(null, true);
    const { fixture, raiz, reportes } = montar({ sesion });
    await esperarEstado(fixture, (r) => (r.textContent ?? '').includes('Código SES-INI'));
    expect(reportes.listar).not.toHaveBeenCalled();
    expect(raiz.textContent).toContain('No pudimos cargar tus reportes');
  });

  describe('correo confirmado (E7.2)', () => {
    const escribir = (campo: HTMLElement | null, valor: string) => {
      (campo as HTMLInputElement).value = valor;
      campo?.dispatchEvent(new Event('input'));
    };

    it('al verificar el código en «vincular», la tarjeta se retira con la sesión anónima y la pantalla muestra «Correo confirmado» sin NG0953', async () => {
      const sesion = sesionSimulada(UID_PREVIO);
      let terminarAuth!: () => void;
      // Como SesionService.verificarCodigo real: la sesión deja de ser anónima (mismo uid) y la promesa sigue viva.
      sesion.verificarCodigo.mockImplementationOnce(async () => {
        sesion.anonimo.set(false);
        await new Promise<void>((resolver) => (terminarAuth = resolver));
      });
      const avisos = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const { fixture, porTestid } = montar({ sesion, filas: [FILA] });
        await esperarEstado(fixture, (r) => r.querySelector('[data-testid="input-correo"]') !== null);
        expect(porTestid('aviso-correo-confirmado')).toBeNull();

        escribir(porTestid('input-correo'), 'persona@example.com');
        porTestid('vincular-correo')?.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
        await esperarEstado(fixture, (r) => r.querySelector('[data-testid="form-codigo-cuenta"]') !== null);
        escribir(porTestid('input-codigo-cuenta'), '123456');
        porTestid('form-codigo-cuenta')?.dispatchEvent(new Event('submit', { cancelable: true }));

        await esperarEstado(fixture, (r) => r.querySelector('[data-testid="aviso-correo-confirmado"]') !== null);
        expect(sesion.verificarCodigo).toHaveBeenCalledWith('persona@example.com', '123456', 'email_change', null);
        expect(porTestid('vincular-correo')).toBeNull();
        expect(porTestid('aviso-correo-confirmado')?.textContent).toContain(MENSAJE_CORREO_CONFIRMADO);
        expect(porTestid('lista-reportes')).not.toBeNull();

        terminarAuth();
        await new Promise<void>((resolver) => setTimeout(resolver, 0));
        fixture.detectChanges();
        await fixture.whenStable();
        expect(avisos.mock.calls.flat().map(String).filter((a) => /NG0953|destroyed/i.test(a))).toEqual([]);
        expect(sesion.asegurarSesion).toHaveBeenCalledTimes(1);
      } finally {
        avisos.mockRestore();
      }
    });

    it('abrir con una cuenta ya confirmada no ofrece vincular ni muestra el aviso', async () => {
      const sesion = sesionSimulada(UID_PREVIO, false, false);
      const { fixture, porTestid } = montar({ sesion, filas: [FILA] });
      await esperarEstado(fixture, (r) => r.querySelector('[data-testid="lista-reportes"]') !== null);
      expect(porTestid('vincular-correo')).toBeNull();
      expect(porTestid('aviso-correo-confirmado')).toBeNull();
    });

    it('pasar a otra cuenta (otro uid) no es confirmar el correo de esta sesión', async () => {
      const sesion = sesionSimulada(UID_PREVIO);
      const { fixture, porTestid } = montar({ sesion, filas: [FILA] });
      await esperarEstado(fixture, (r) => r.querySelector('[data-testid="vincular-correo"]') !== null);
      sesion.uid.set(UID_OTRA_CUENTA);
      sesion.anonimo.set(false);
      await esperarEstado(fixture, (r) => r.querySelector('[data-testid="vincular-correo"]') === null);
      expect(porTestid('aviso-correo-confirmado')).toBeNull();
    });
  });

  describe('CAPTCHA (E8.2)', () => {
    const puertoActivo = (): PuertoCaptcha => ({ activo: true, obtenerToken: vi.fn(async (accion: string) => `token-${accion}`), reiniciar: vi.fn() });

    it('sin sesión persistida pide el token «anonimo» y lo pasa a asegurarSesion', async () => {
      const puerto = puertoActivo();
      const sesion = sesionSimulada(null);
      const { fixture, porTestid } = montar({ sesion, puerto });
      await esperarEstado(fixture, (r) => r.querySelector('[data-testid="btn-reportar-vacio"]') !== null);
      expect(puerto.obtenerToken).toHaveBeenCalledWith('anonimo', porTestid('captcha'));
      expect(sesion.tokens).toEqual(['token-anonimo']);
    });

    it('con sesión persistida no pide token', async () => {
      const puerto = puertoActivo();
      const sesion = sesionSimulada(UID_PREVIO);
      const { fixture } = montar({ sesion, puerto });
      await esperarEstado(fixture, (r) => r.querySelector('[data-testid="btn-reportar-vacio"]') !== null);
      expect(puerto.obtenerToken).not.toHaveBeenCalled();
      expect(sesion.tokens).toEqual([null]);
    });

    it('si el CAPTCHA falla, el error muestra su código CAP-*', async () => {
      const puerto: PuertoCaptcha = { activo: true, obtenerToken: vi.fn(async () => Promise.reject({ codigo: 'CAP-FALLO', mensaje: 'x' })), reiniciar: vi.fn() };
      const sesion = sesionSimulada(null);
      const { fixture } = montar({ sesion, puerto });
      await esperarEstado(fixture, (r) => (r.textContent ?? '').includes('Código CAP-FALLO'));
      expect(sesion.asegurarSesion).not.toHaveBeenCalled();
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
        if (!busqueda) return FILAS_HISTORIAL;
        return FILAS_HISTORIAL.filter((f) => f.numero_expediente?.endsWith(busqueda));
      });
      await esperarEstado(fixture, (r) => r.querySelector('[data-testid="lista-reportes"]') !== null);
      const entrada = porTestid('input-buscar-mis-reportes') as HTMLInputElement;
      entrada.value = ' 102 ';
      entrada.dispatchEvent(new Event('input'));
      await esperarEstado(fixture, (r) => ids(r).length === 1);
      expect(reportes.listar).toHaveBeenLastCalledWith('102');
      expect(ids(raiz)).toEqual([FILAS_HISTORIAL[1]!.reporte_id]);

      entrada.value = 'qtp-2026-999999';
      entrada.dispatchEvent(new Event('input'));
      await esperarEstado(fixture, (r) => r.querySelector('[data-testid="busqueda-sin-resultados"]') !== null);
      expect(reportes.listar).toHaveBeenLastCalledWith('QTP-2026-999999');
      porTestid('btn-limpiar-busqueda')?.click();
      await esperarEstado(fixture, (r) => ids(r).length === 3);
      expect(reportes.listar).toHaveBeenLastCalledWith('');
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
