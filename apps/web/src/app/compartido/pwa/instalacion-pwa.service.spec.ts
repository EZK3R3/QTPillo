import { vi } from 'vitest';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';

import { capturarInstalacionTemprana, tomarInstalacionTemprana } from './captura-instalacion';
import { ENTORNO_PWA, type EntornoPwa } from './entorno-pwa';
import { InstalacionPwaService, type BeforeInstallPromptEvent } from './instalacion-pwa.service';
import { CLAVE_DESCARTE_INSTALACION, valorDescarte } from './instalacion.logica';

@Component({ selector: 'qx-vacia', template: '' })
class VaciaComponent {}

const UA_IOS =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const UA_ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const AHORA = Date.parse('2026-09-22T12:00:00.000Z');

class AlmacenFalso {
  readonly datos = new Map<string, string>();
  fallar = false;
  getItem(k: string): string | null {
    if (this.fallar) throw new Error('bloqueado');
    return this.datos.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    if (this.fallar) throw new Error('bloqueado');
    this.datos.set(k, v);
  }
}

function eventoFalso(outcome: 'accepted' | 'dismissed' = 'accepted') {
  const e = new Event('beforeinstallprompt', { cancelable: true }) as BeforeInstallPromptEvent;
  const prompt = vi.fn(() => Promise.resolve());
  Object.assign(e, { prompt, userChoice: Promise.resolve({ outcome, platform: 'web' }) });
  const preventDefault = vi.spyOn(e, 'preventDefault');
  return { e, prompt, preventDefault };
}

function configurar(opciones: Partial<EntornoPwa> & { almacenFalso?: AlmacenFalso } = {}) {
  const almacen = opciones.almacenFalso ?? new AlmacenFalso();
  const ventana = new EventTarget() as unknown as Window;
  const entorno: EntornoPwa = {
    ventana,
    userAgent: UA_ANDROID,
    maxTouchPoints: 5,
    standalone: undefined,
    matchMedia: () => ({ matches: false }),
    almacen,
    ahora: () => AHORA,
    recargar: () => true,
    ...opciones,
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: '', component: VaciaComponent },
        { path: 'otra', component: VaciaComponent },
      ]),
      { provide: ENTORNO_PWA, useValue: entorno },
    ],
  });
  const servicio = TestBed.inject(InstalacionPwaService);
  return { servicio, ventana, almacen };
}

describe('InstalacionPwaService', () => {
  // Cada caso arranca sin evento temprano guardado (el buffer es de módulo).
  afterEach(() => tomarInstalacionTemprana());

  it('recoge el beforeinstallprompt capturado antes del bootstrap (src/main.ts)', () => {
    const ventanaTemprana = new EventTarget() as unknown as Window;
    capturarInstalacionTemprana(ventanaTemprana);
    const { e, preventDefault } = eventoFalso();
    ventanaTemprana.dispatchEvent(e);
    expect(preventDefault).toHaveBeenCalled();

    const { servicio } = configurar();
    expect(servicio.puedeInstalar()).toBe(false);
    servicio.iniciar();
    expect(servicio.puedeInstalar()).toBe(true);
    expect(servicio.plataforma()).toBe('chromium');
    servicio.marcarInteraccion();
    expect(servicio.aviso()).toBe('chromium');
  });

  it('el evento temprano se entrega una sola vez: otro servicio no lo hereda', () => {
    const ventanaTemprana = new EventTarget() as unknown as Window;
    capturarInstalacionTemprana(ventanaTemprana);
    ventanaTemprana.dispatchEvent(eventoFalso().e);
    configurar().servicio.iniciar();
    TestBed.resetTestingModule();
    const { servicio } = configurar();
    servicio.iniciar();
    expect(servicio.puedeInstalar()).toBe(false);
  });

  it('guarda beforeinstallprompt con preventDefault y no avisa hasta la primera interacción', () => {
    const { servicio, ventana } = configurar();
    servicio.iniciar();
    const { e, preventDefault } = eventoFalso();
    ventana.dispatchEvent(e);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(servicio.puedeInstalar()).toBe(true);
    expect(servicio.plataforma()).toBe('chromium');
    expect(servicio.aviso()).toBe('ninguno');

    ventana.dispatchEvent(new Event('pointerdown'));
    expect(servicio.interactuo()).toBe(true);
    expect(servicio.aviso()).toBe('chromium');
  });

  it('la segunda navegación cuenta como interacción; la primera no', async () => {
    const { servicio } = configurar();
    servicio.iniciar();
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/');
    expect(servicio.interactuo()).toBe(false);
    await router.navigateByUrl('/otra');
    expect(servicio.interactuo()).toBe(true);
  });

  it('iniciar() es idempotente: un solo escucha por evento', () => {
    const { servicio, ventana } = configurar();
    servicio.iniciar();
    servicio.iniciar();
    const { e, preventDefault } = eventoFalso();
    ventana.dispatchEvent(e);
    expect(preventDefault).toHaveBeenCalledTimes(1);
  });

  it('sin ventana no registra nada', () => {
    const { servicio } = configurar({ ventana: null });
    expect(() => servicio.iniciar()).not.toThrow();
    expect(servicio.puedeInstalar()).toBe(false);
  });

  it('instalar() abre el diálogo nativo una sola vez y retira el aviso', async () => {
    const { servicio } = configurar();
    const { e, prompt } = eventoFalso('accepted');
    servicio.capturarEvento(e);
    servicio.marcarInteraccion();
    expect(servicio.aviso()).toBe('chromium');

    await expect(servicio.instalar()).resolves.toBe('aceptada');
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(servicio.aviso()).toBe('ninguno');
    expect(servicio.instalada()).toBe(true);
    await expect(servicio.instalar()).resolves.toBe('sin_evento');
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it('rechazado en el diálogo nativo: el aviso también se retira y no se guarda nada', async () => {
    const { servicio, almacen } = configurar();
    servicio.capturarEvento(eventoFalso('dismissed').e);
    servicio.marcarInteraccion();
    await expect(servicio.instalar()).resolves.toBe('rechazada');
    expect(servicio.aviso()).toBe('ninguno');
    expect(servicio.instalada()).toBe(false);
    expect(almacen.datos.size).toBe(0);
  });

  it('si prompt() falla devuelve rechazada', async () => {
    const { servicio } = configurar();
    const { e } = eventoFalso();
    Object.assign(e, { prompt: () => Promise.reject(new Error('NotAllowedError')) });
    servicio.capturarEvento(e);
    await expect(servicio.instalar()).resolves.toBe('rechazada');
  });

  it('instalar() sin evento devuelve sin_evento', async () => {
    const { servicio } = configurar();
    await expect(servicio.instalar()).resolves.toBe('sin_evento');
  });

  it('descartar() escribe solo { descartado_en } en qtpillo.pwa.instalacion y oculta el aviso', () => {
    const { servicio, almacen } = configurar();
    servicio.capturarEvento(eventoFalso().e);
    servicio.marcarInteraccion();
    servicio.descartar();
    expect(servicio.aviso()).toBe('ninguno');
    expect([...almacen.datos.keys()]).toEqual([CLAVE_DESCARTE_INSTALACION]);
    expect(JSON.parse(almacen.datos.get(CLAVE_DESCARTE_INSTALACION) ?? '')).toEqual({
      descartado_en: '2026-09-22T12:00:00.000Z',
    });
  });

  it('un descarte vigente guardado mantiene el aviso oculto al arrancar', () => {
    const almacenFalso = new AlmacenFalso();
    almacenFalso.datos.set(CLAVE_DESCARTE_INSTALACION, valorDescarte(AHORA - 3 * 86_400_000));
    const { servicio } = configurar({ almacenFalso });
    servicio.capturarEvento(eventoFalso().e);
    servicio.marcarInteraccion();
    expect(servicio.descartado()).toBe(true);
    expect(servicio.aviso()).toBe('ninguno');
  });

  it('un descarte vencido (15 días) vuelve a permitir el aviso', () => {
    const almacenFalso = new AlmacenFalso();
    almacenFalso.datos.set(CLAVE_DESCARTE_INSTALACION, valorDescarte(AHORA - 15 * 86_400_000));
    const { servicio } = configurar({ almacenFalso });
    servicio.capturarEvento(eventoFalso().e);
    servicio.marcarInteraccion();
    expect(servicio.aviso()).toBe('chromium');
  });

  it('con el almacenamiento bloqueado no falla: el descarte dura la sesión', () => {
    const almacenFalso = new AlmacenFalso();
    almacenFalso.fallar = true;
    const { servicio } = configurar({ almacenFalso });
    expect(servicio.descartado()).toBe(false);
    expect(() => servicio.descartar()).not.toThrow();
    expect(servicio.descartado()).toBe(true);
  });

  it('en iOS Safari ofrece la hoja tras interactuar, sin evento', () => {
    const { servicio } = configurar({ userAgent: UA_IOS });
    expect(servicio.plataforma()).toBe('ios');
    expect(servicio.aviso()).toBe('ninguno');
    servicio.marcarInteraccion();
    expect(servicio.aviso()).toBe('ios');
  });

  it('abierta desde la pantalla de inicio (standalone) no avisa ni guarda el evento', () => {
    const { servicio } = configurar({ matchMedia: () => ({ matches: true }) });
    servicio.capturarEvento(eventoFalso().e);
    servicio.marcarInteraccion();
    expect(servicio.plataforma()).toBe('instalada');
    expect(servicio.puedeInstalar()).toBe(false);
    expect(servicio.aviso()).toBe('ninguno');
  });

  it('iOS con navigator.standalone no avisa', () => {
    const { servicio } = configurar({ userAgent: UA_IOS, standalone: true });
    servicio.marcarInteraccion();
    expect(servicio.aviso()).toBe('ninguno');
  });

  it('appinstalled retira el aviso aunque el evento siga guardado', () => {
    const { servicio, ventana } = configurar();
    servicio.iniciar();
    ventana.dispatchEvent(eventoFalso().e);
    servicio.marcarInteraccion();
    expect(servicio.aviso()).toBe('chromium');
    ventana.dispatchEvent(new Event('appinstalled'));
    expect(servicio.instalada()).toBe(true);
    expect(servicio.aviso()).toBe('ninguno');
  });

  it('sin evento en un navegador que no es iOS no hay aviso (S5)', () => {
    const { servicio } = configurar();
    servicio.marcarInteraccion();
    expect(servicio.plataforma()).toBe('otra');
    expect(servicio.aviso()).toBe('ninguno');
  });
});
