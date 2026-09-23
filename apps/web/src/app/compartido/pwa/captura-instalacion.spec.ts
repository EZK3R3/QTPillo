import { vi } from 'vitest';

import { capturarInstalacionTemprana, tomarInstalacionTemprana, type BeforeInstallPromptEvent } from './captura-instalacion';

/** DA-45 (S2) — el `beforeinstallprompt` que llega antes del bootstrap no se pierde ni deja pasar la mini-infobar. */

function evento() {
  const e = new Event('beforeinstallprompt', { cancelable: true }) as BeforeInstallPromptEvent;
  return { e, preventDefault: vi.spyOn(e, 'preventDefault') };
}

const nuevaVentana = () => new EventTarget() as unknown as Window;

describe('captura-instalacion', () => {
  // Cada caso arranca sin evento temprano guardado (el buffer es de módulo).
  afterEach(() => tomarInstalacionTemprana());

  it('sin ventana no registra nada y no hay evento que entregar', () => {
    capturarInstalacionTemprana(null);
    capturarInstalacionTemprana(undefined);
    expect(tomarInstalacionTemprana()).toBeNull();
  });

  it('guarda el evento con preventDefault y lo entrega una sola vez', () => {
    const ventana = nuevaVentana();
    capturarInstalacionTemprana(ventana);
    const { e, preventDefault } = evento();
    ventana.dispatchEvent(e);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(tomarInstalacionTemprana()).toBe(e);
    expect(tomarInstalacionTemprana()).toBeNull();
  });

  it('tras entregarlo suelta el escucha: los siguientes eventos son del servicio', () => {
    const ventana = nuevaVentana();
    capturarInstalacionTemprana(ventana);
    expect(tomarInstalacionTemprana()).toBeNull();
    const { e, preventDefault } = evento();
    ventana.dispatchEvent(e);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(tomarInstalacionTemprana()).toBeNull();
  });

  it('llamarla dos veces no duplica el escucha y se queda con el último evento', () => {
    const ventana = nuevaVentana();
    const registrar = vi.spyOn(ventana, 'addEventListener');
    capturarInstalacionTemprana(ventana);
    capturarInstalacionTemprana(ventana);
    expect(registrar).toHaveBeenCalledTimes(1);
    ventana.dispatchEvent(evento().e);
    const ultimo = evento();
    ventana.dispatchEvent(ultimo.e);
    expect(tomarInstalacionTemprana()).toBe(ultimo.e);
  });
});
