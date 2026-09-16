import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { CLAVE_SITIO_CAPTCHA, CaptchaTurnstileAdapter, TIEMPO_CARGA_CAPTCHA_MS, type ApiTurnstile, type OpcionesRenderTurnstile } from './captcha-turnstile.adapter';
import { URL_SCRIPT_TURNSTILE } from './captcha.logica';

/** DA-19 — Turnstile: script por DOM solo al pedir el token, una vez; token de un uso; errores CAP-CARGA / CAP-FALLO. */

const CLAVE_PRUEBA = '1x00000000000000000000AA';
type VentanaTurnstile = Window & { turnstile?: ApiTurnstile };
const ventana = window as VentanaTurnstile;

/** `idWidget = null` simula un `render` que no devuelve id (pasar `undefined` activaría el valor por defecto). */
function apiFalsa(idWidget: string | null = 'widget-1') {
  const renders: { contenedor: HTMLElement; opciones: OpcionesRenderTurnstile }[] = [];
  const api: ApiTurnstile = {
    render: vi.fn((contenedor: HTMLElement | string, opciones: OpcionesRenderTurnstile) => {
      renders.push({ contenedor: contenedor as HTMLElement, opciones });
      return idWidget;
    }),
    remove: vi.fn(),
    reset: vi.fn(),
  };
  return { api, renders };
}

function crear(tiempoCarga = 15_000): CaptchaTurnstileAdapter {
  TestBed.configureTestingModule({
    providers: [
      { provide: CLAVE_SITIO_CAPTCHA, useValue: CLAVE_PRUEBA },
      { provide: TIEMPO_CARGA_CAPTCHA_MS, useValue: tiempoCarga },
    ],
  });
  return TestBed.inject(CaptchaTurnstileAdapter);
}

const scripts = () => [...document.querySelectorAll<HTMLScriptElement>('script[src*="challenges.cloudflare.com"]')];

/** Simula que el script del proveedor cargó: publica `window.turnstile` y dispara `load` en el último script. */
function cargarScript(api: ApiTurnstile | null): void {
  if (api) ventana.turnstile = api;
  scripts().at(-1)?.dispatchEvent(new Event('load'));
}

async function esperarScript(): Promise<HTMLScriptElement> {
  return vi.waitFor(() => {
    const [script] = scripts();
    if (!script) throw new Error('sin script');
    return script;
  });
}

describe('CaptchaTurnstileAdapter', () => {
  beforeEach(() => {
    delete ventana.turnstile;
    for (const s of scripts()) s.remove();
  });

  afterEach(() => {
    delete ventana.turnstile;
    for (const s of scripts()) s.remove();
  });

  it('crear el adaptador no añade ningún script; el script llega solo al pedir el primer token y una sola vez', async () => {
    const adaptador = crear();
    expect(adaptador.activo).toBe(true);
    expect(scripts()).toHaveLength(0);

    const contenedor = document.createElement('div');
    const { api, renders } = apiFalsa();
    const pendiente = adaptador.obtenerToken('anonimo', contenedor);
    const script = await esperarScript();
    expect(script.src).toBe(URL_SCRIPT_TURNSTILE);
    expect(script.async).toBe(true);
    cargarScript(api);
    await vi.waitFor(() => expect(renders).toHaveLength(1));

    expect(renders[0]?.contenedor).toBe(contenedor);
    expect(renders[0]?.opciones).toMatchObject({ sitekey: CLAVE_PRUEBA, action: 'anonimo', appearance: 'interaction-only' });
    renders[0]?.opciones.callback?.('token-uno');
    await expect(pendiente).resolves.toBe('token-uno');
    await vi.waitFor(() => expect(api.remove).toHaveBeenCalledWith('widget-1'));

    // Segundo token: mismo script (no se vuelve a añadir), nuevo render con otra acción.
    const segundo = adaptador.obtenerToken('otp', contenedor);
    await vi.waitFor(() => expect(renders).toHaveLength(2));
    expect(scripts()).toHaveLength(1);
    expect(renders[1]?.opciones.action).toBe('otp');
    renders[1]?.opciones.callback?.('token-dos');
    await expect(segundo).resolves.toBe('token-dos');
  });

  it('con window.turnstile ya presente no añade script', async () => {
    const { api, renders } = apiFalsa();
    ventana.turnstile = api;
    const adaptador = crear();
    const pendiente = adaptador.obtenerToken('contrasena', document.createElement('div'));
    await vi.waitFor(() => expect(renders).toHaveLength(1));
    expect(scripts()).toHaveLength(0);
    renders[0]?.opciones.callback?.('t');
    await expect(pendiente).resolves.toBe('t');
  });

  it('un fallo del widget, su vencimiento o que render no devuelva id es CAP-FALLO', async () => {
    const { api, renders } = apiFalsa();
    ventana.turnstile = api;
    const adaptador = crear();
    const contenedor = document.createElement('div');

    const conError = adaptador.obtenerToken('verificar', contenedor);
    await vi.waitFor(() => expect(renders).toHaveLength(1));
    expect(renders[0]?.opciones['error-callback']?.('300030')).toBe(true);
    await expect(conError).rejects.toMatchObject({ codigo: 'CAP-FALLO' });

    const vencido = adaptador.obtenerToken('verificar', contenedor);
    await vi.waitFor(() => expect(renders).toHaveLength(2));
    renders[1]?.opciones['expired-callback']?.();
    await expect(vencido).rejects.toMatchObject({ codigo: 'CAP-FALLO' });
    // Tras rechazar, un callback tardío no cambia nada.
    renders[1]?.opciones.callback?.('tarde');

    const sinId = apiFalsa(null);
    ventana.turnstile = sinId.api;
    TestBed.resetTestingModule();
    const otro = crear();
    await expect(otro.obtenerToken('otp', contenedor)).rejects.toMatchObject({ codigo: 'CAP-FALLO' });
  });

  it('sin script en el plazo es CAP-CARGA y la siguiente llamada lo reintenta', async () => {
    const adaptador = crear(20);
    const contenedor = document.createElement('div');
    await expect(adaptador.obtenerToken('anonimo', contenedor)).rejects.toMatchObject({ codigo: 'CAP-CARGA' });
    expect(scripts()).toHaveLength(0);

    const { api, renders } = apiFalsa();
    const reintento = adaptador.obtenerToken('anonimo', contenedor);
    await esperarScript();
    cargarScript(api);
    await vi.waitFor(() => expect(renders).toHaveLength(1));
    renders[0]?.opciones.callback?.('ok');
    await expect(reintento).resolves.toBe('ok');
  });

  it('el evento error del script y un load sin window.turnstile son CAP-CARGA', async () => {
    const adaptador = crear();
    const contenedor = document.createElement('div');

    const conError = adaptador.obtenerToken('anonimo', contenedor);
    (await esperarScript()).dispatchEvent(new Event('error'));
    await expect(conError).rejects.toMatchObject({ codigo: 'CAP-CARGA' });
    expect(scripts()).toHaveLength(0);

    const sinApi = adaptador.obtenerToken('anonimo', contenedor);
    await esperarScript();
    cargarScript(null);
    await expect(sinApi).rejects.toMatchObject({ codigo: 'CAP-CARGA' });
  });

  it('reiniciar sin widget no falla y con widget lo retira aunque el proveedor lance', async () => {
    const { api, renders } = apiFalsa();
    (api.remove as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error('widget desconocido');
    });
    ventana.turnstile = api;
    const adaptador = crear();
    expect(() => adaptador.reiniciar()).not.toThrow();
    const pendiente = adaptador.obtenerToken('otp', document.createElement('div'));
    await vi.waitFor(() => expect(renders).toHaveLength(1));
    expect(() => adaptador.reiniciar()).not.toThrow();
    expect(api.remove).toHaveBeenCalledWith('widget-1');
    renders[0]?.opciones.callback?.('t');
    await expect(pendiente).resolves.toBe('t');
  });
});
