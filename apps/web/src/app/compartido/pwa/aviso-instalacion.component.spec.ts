import { vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { AvisoInstalacionComponent } from './aviso-instalacion.component';
import { ENTORNO_PWA, type EntornoPwa } from './entorno-pwa';
import { InstalacionPwaService, type BeforeInstallPromptEvent } from './instalacion-pwa.service';
import { CLAVE_DESCARTE_INSTALACION } from './instalacion.logica';

const UA_IOS =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const UA_ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

function eventoFalso() {
  const e = new Event('beforeinstallprompt', { cancelable: true }) as BeforeInstallPromptEvent;
  const prompt = vi.fn(() => Promise.resolve());
  Object.assign(e, { prompt, userChoice: Promise.resolve({ outcome: 'dismissed' as const }) });
  return { e, prompt };
}

async function montar(userAgent = UA_ANDROID) {
  const guardado = new Map<string, string>();
  const entorno: EntornoPwa = {
    ventana: null,
    userAgent,
    maxTouchPoints: 5,
    standalone: undefined,
    matchMedia: () => ({ matches: false }),
    almacen: { getItem: (k) => guardado.get(k) ?? null, setItem: (k, v) => void guardado.set(k, v) },
    ahora: () => Date.parse('2026-09-22T12:00:00.000Z'),
    recargar: () => undefined,
  };
  await TestBed.configureTestingModule({
    imports: [AvisoInstalacionComponent],
    providers: [provideRouter([]), { provide: ENTORNO_PWA, useValue: entorno }],
  }).compileComponents();
  const servicio = TestBed.inject(InstalacionPwaService);
  const fixture = TestBed.createComponent(AvisoInstalacionComponent);
  const el = fixture.nativeElement as HTMLElement;
  const contenido = document.createElement('main');
  contenido.id = 'contenido';
  contenido.tabIndex = -1;
  document.body.append(contenido, el);
  const pintar = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  await pintar();
  const q = (id: string) => el.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  return { fixture, el, servicio, guardado, pintar, q, contenido };
}

describe('AvisoInstalacionComponent', () => {
  afterEach(() => document.getElementById('contenido')?.remove());

  it('oculto sin interacción aunque el evento esté guardado; visible tras marcarInteraccion', async () => {
    const { servicio, pintar, q } = await montar();
    servicio.capturarEvento(eventoFalso().e);
    await pintar();
    expect(q('aviso-instalacion')).toBeNull();

    servicio.marcarInteraccion();
    await pintar();
    const aviso = q('aviso-instalacion');
    expect(aviso?.getAttribute('data-plataforma')).toBe('chromium');
    expect(aviso?.getAttribute('role')).toBe('status');
    expect(aviso?.textContent).toContain('Instala QTPillo en tu pantalla de inicio');
    expect(aviso?.textContent).toContain('Abre más rápido y funciona sin conexión.');
    expect(q('btn-instalar')?.textContent?.trim()).toBe('Instalar');
    expect(q('btn-instalar-ios')).toBeNull();
  });

  it('no roba el foco al aparecer', async () => {
    const { servicio, pintar, q } = await montar();
    const previo = document.activeElement;
    servicio.capturarEvento(eventoFalso().e);
    servicio.marcarInteraccion();
    await pintar();
    expect(q('aviso-instalacion')).not.toBeNull();
    expect(document.activeElement).toBe(previo);
  });

  it('«Instalar» abre el diálogo nativo una vez, retira el aviso y devuelve el foco al contenido', async () => {
    const { servicio, pintar, q, contenido } = await montar();
    const { e, prompt } = eventoFalso();
    servicio.capturarEvento(e);
    servicio.marcarInteraccion();
    await pintar();
    q('btn-instalar')?.click();
    await pintar();
    await pintar();
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(q('aviso-instalacion')).toBeNull();
    expect(document.activeElement).toBe(contenido);
  });

  it('«Ahora no» guarda solo el descarte y retira el aviso', async () => {
    const { servicio, pintar, q, guardado } = await montar();
    servicio.capturarEvento(eventoFalso().e);
    servicio.marcarInteraccion();
    await pintar();
    q('btn-descartar-instalacion')?.click();
    await pintar();
    expect(q('aviso-instalacion')).toBeNull();
    expect([...guardado.keys()]).toEqual([CLAVE_DESCARTE_INSTALACION]);
  });

  it('en iOS ofrece «Cómo instalar» y la hoja con tres pasos ilustrados, sin prompt()', async () => {
    const { servicio, pintar, q, el } = await montar(UA_IOS);
    servicio.marcarInteraccion();
    await pintar();
    expect(q('aviso-instalacion')?.getAttribute('data-plataforma')).toBe('ios');
    expect(q('btn-instalar')).toBeNull();
    expect(q('hoja-instalacion-ios')).toBeNull();

    q('btn-instalar-ios')?.click();
    await pintar();
    const hoja = q('hoja-instalacion-ios');
    expect(hoja?.getAttribute('role')).toBe('dialog');
    expect(hoja?.getAttribute('aria-modal')).toBe('false');
    expect(hoja?.getAttribute('aria-labelledby')).toBe('hoja-ios-titulo');
    const pasos = el.querySelectorAll('[data-testid="paso-instalacion-ios"]');
    expect(pasos).toHaveLength(3);
    expect(pasos[0]?.textContent).toContain('Compartir');
    expect(pasos[1]?.textContent).toContain('Añadir a pantalla de inicio');
    for (const paso of Array.from(pasos)) expect(paso.querySelector('ng-icon svg')).not.toBeNull();
    expect(document.activeElement).toBe(hoja);
  });

  it('la hoja se cierra con Escape o «Entendido» y el foco vuelve a «Cómo instalar»', async () => {
    const { servicio, pintar, q } = await montar(UA_IOS);
    servicio.marcarInteraccion();
    await pintar();
    q('btn-instalar-ios')?.click();
    await pintar();
    q('hoja-instalacion-ios')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await pintar();
    expect(q('hoja-instalacion-ios')).toBeNull();
    expect(document.activeElement).toBe(q('btn-instalar-ios'));

    q('btn-instalar-ios')?.click();
    await pintar();
    q('btn-cerrar-hoja-ios')?.click();
    await pintar();
    expect(q('hoja-instalacion-ios')).toBeNull();
    expect(q('aviso-instalacion')).not.toBeNull();
  });

  it('«Cómo instalar» pulsado otra vez oculta los pasos', async () => {
    const { servicio, pintar, q } = await montar(UA_IOS);
    servicio.marcarInteraccion();
    await pintar();
    q('btn-instalar-ios')?.click();
    await pintar();
    expect(q('btn-instalar-ios')?.textContent?.trim()).toBe('Ocultar pasos');
    q('btn-instalar-ios')?.click();
    await pintar();
    expect(q('hoja-instalacion-ios')).toBeNull();
  });

  it('todas las acciones son qx-boton (44 px de la marca)', async () => {
    const { servicio, pintar, el } = await montar(UA_IOS);
    servicio.marcarInteraccion();
    await pintar();
    (el.querySelector('[data-testid="btn-instalar-ios"]') as HTMLElement).click();
    await pintar();
    const botones = Array.from(el.querySelectorAll('button'));
    expect(botones.length).toBe(3);
    for (const b of botones) expect(b.closest('qx-boton')).not.toBeNull();
  });
});
