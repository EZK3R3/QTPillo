import { vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { SwUpdate, type VersionEvent } from '@angular/service-worker';
import { Subject } from 'rxjs';

import { ActualizacionPwaService, MODO_DESARROLLO_PWA } from './actualizacion-pwa.service';
import { ENTORNO_PWA, type EntornoPwa } from './entorno-pwa';
import { INTERVALO_COMPROBACION_MS } from './instalacion.logica';

class SwUpdateDoble {
  isEnabled = true;
  readonly versionUpdates = new Subject<VersionEvent>();
  readonly checkForUpdate = vi.fn(() => Promise.resolve(false));
  readonly activateUpdate = vi.fn(() => Promise.resolve(true));
}

const listo = (): VersionEvent => ({
  type: 'VERSION_READY',
  currentVersion: { hash: 'a' },
  latestVersion: { hash: 'b' },
});
const fallo = (): VersionEvent => ({ type: 'VERSION_INSTALLATION_FAILED', version: { hash: 'b' }, error: 'sin red' });

function configurar(opciones: { habilitado?: boolean; desarrollo?: boolean } = {}) {
  const sw = new SwUpdateDoble();
  sw.isEnabled = opciones.habilitado ?? true;
  let ahora = 1_000_000;
  const recargar = vi.fn(() => true);
  const doc = document;
  const intervalos: (() => void)[] = [];
  const ventana = {
    document: doc,
    setInterval: (fn: () => void) => (intervalos.push(fn), intervalos.length),
    clearInterval: vi.fn(),
  } as unknown as Window;
  const entorno: EntornoPwa = {
    ventana,
    userAgent: '',
    maxTouchPoints: 0,
    standalone: undefined,
    matchMedia: undefined,
    almacen: null,
    ahora: () => ahora,
    recargar,
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: SwUpdate, useValue: sw },
      { provide: ENTORNO_PWA, useValue: entorno },
      { provide: MODO_DESARROLLO_PWA, useValue: opciones.desarrollo ?? false },
    ],
  });
  const servicio = TestBed.inject(ActualizacionPwaService);
  return {
    servicio,
    sw,
    recargar,
    intervalos,
    avanzar: (ms: number) => (ahora += ms),
    ventana,
  };
}

function cambiarVisibilidad(estado: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => estado });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('ActualizacionPwaService', () => {
  afterEach(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  });

  it('VERSION_READY enciende nuevaVersion', () => {
    const { servicio, sw } = configurar();
    servicio.iniciar();
    expect(servicio.nuevaVersion()).toBe(false);
    sw.versionUpdates.next({ type: 'VERSION_DETECTED', version: { hash: 'b' } });
    expect(servicio.nuevaVersion()).toBe(false);
    sw.versionUpdates.next(listo());
    expect(servicio.nuevaVersion()).toBe(true);
  });

  it('aplicar() llama a activateUpdate y recarga una sola vez', async () => {
    const { servicio, sw, recargar } = configurar();
    servicio.iniciar();
    sw.versionUpdates.next(listo());
    const primera = servicio.aplicar();
    expect(servicio.aplicando()).toBe(true);
    await servicio.aplicar();
    await primera;
    expect(sw.activateUpdate).toHaveBeenCalledTimes(1);
    expect(recargar).toHaveBeenCalledTimes(1);
  });

  it('si la recarga no llega a pedirse, «Actualizar ahora» vuelve a estar disponible', async () => {
    const { servicio, sw, recargar } = configurar();
    recargar.mockReturnValueOnce(false);
    await servicio.aplicar();
    expect(servicio.aplicando()).toBe(false);

    recargar.mockImplementationOnce(() => {
      throw new Error('sin permiso para recargar');
    });
    await expect(servicio.aplicar()).resolves.toBeUndefined();
    expect(servicio.aplicando()).toBe(false);

    // Y el tercer intento, con la recarga en marcha, sí deja el botón ocupado.
    await servicio.aplicar();
    expect(servicio.aplicando()).toBe(true);
    expect(sw.activateUpdate).toHaveBeenCalledTimes(3);
    expect(recargar).toHaveBeenCalledTimes(3);
  });

  it('si activateUpdate falla recarga igualmente', async () => {
    const { servicio, sw, recargar } = configurar();
    sw.activateUpdate.mockRejectedValueOnce(new Error('sin versión'));
    await servicio.aplicar();
    expect(recargar).toHaveBeenCalledTimes(1);
  });

  it('posponer() oculta el aviso hasta la siguiente VERSION_READY', () => {
    const { servicio, sw } = configurar();
    servicio.iniciar();
    sw.versionUpdates.next(listo());
    servicio.posponer();
    expect(servicio.nuevaVersion()).toBe(false);
    sw.versionUpdates.next(listo());
    expect(servicio.nuevaVersion()).toBe(true);
  });

  it('isEnabled = false: no se suscribe ni programa comprobaciones', async () => {
    const { servicio, sw, intervalos } = configurar({ habilitado: false });
    const suscribir = vi.spyOn(sw.versionUpdates, 'subscribe');
    servicio.iniciar();
    expect(servicio.activo).toBe(false);
    expect(suscribir).not.toHaveBeenCalled();
    expect(intervalos).toHaveLength(0);
    await servicio.comprobar();
    expect(sw.checkForUpdate).not.toHaveBeenCalled();
  });

  it('en modo desarrollo nunca comprueba aunque haya service worker', async () => {
    const { servicio, sw, intervalos } = configurar({ desarrollo: true });
    servicio.iniciar();
    expect(intervalos).toHaveLength(0);
    await servicio.comprobar();
    expect(sw.checkForUpdate).not.toHaveBeenCalled();
  });

  it('VERSION_INSTALLATION_FAILED no muestra aviso ni lanza; avisa en consola una sola vez', () => {
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { servicio, sw } = configurar();
    servicio.iniciar();
    expect(() => {
      sw.versionUpdates.next(fallo());
      sw.versionUpdates.next(fallo());
    }).not.toThrow();
    expect(servicio.nuevaVersion()).toBe(false);
    expect(aviso).toHaveBeenCalledTimes(1);
    aviso.mockRestore();
  });

  it('programa una comprobación cada 6 horas', () => {
    const { servicio, sw, intervalos } = configurar();
    servicio.iniciar();
    servicio.iniciar();
    expect(intervalos).toHaveLength(1);
    intervalos[0]?.();
    expect(sw.checkForUpdate).toHaveBeenCalledTimes(1);
  });

  it('al volver a primer plano comprueba solo si pasaron 6 horas', () => {
    const { servicio, sw, avanzar } = configurar();
    servicio.iniciar();
    cambiarVisibilidad('visible');
    expect(sw.checkForUpdate).not.toHaveBeenCalled();
    avanzar(INTERVALO_COMPROBACION_MS);
    cambiarVisibilidad('hidden');
    expect(sw.checkForUpdate).not.toHaveBeenCalled();
    cambiarVisibilidad('visible');
    expect(sw.checkForUpdate).toHaveBeenCalledTimes(1);
  });

  it('un fallo de red al comprobar no se propaga', async () => {
    const { servicio, sw } = configurar();
    sw.checkForUpdate.mockRejectedValueOnce(new Error('offline'));
    await expect(servicio.comprobar()).resolves.toBeUndefined();
  });

  it('al destruirse suelta el intervalo y los escuchas', () => {
    const { servicio, sw, ventana } = configurar();
    servicio.iniciar();
    TestBed.resetTestingModule();
    expect(ventana.clearInterval).toHaveBeenCalledTimes(1);
    expect(sw.versionUpdates.observed).toBe(false);
  });
});
