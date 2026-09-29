import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError } from '@supabase/supabase-js';
import { vi } from 'vitest';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { CARGADOR_CONTRASENAS_COMUNES } from './campo-contrasena.component';
import { CONTRASENAS_COMUNES } from './contrasenas-comunes';
import { MENSAJES_ERROR, MENSAJE_CONTRASENA_CORREO } from './credenciales.logica';
import { FormContrasenaNuevaComponent } from './form-contrasena-nueva.component';

/** AC-08 (E8.3, E8.5), AC-11, AC-14 — «Crea tu contraseña» tras el enlace: validación sin Auth, errores y un solo envío. */

const CORREO = 'persona.enlace@example.com';
const NUEVA = 'Cumbre-Nevada-2027';

async function montar(opciones: { correo?: string | null; fijar?: () => Promise<void> } = {}) {
  const fijarContrasena = vi.fn(opciones.fijar ?? (async () => undefined));
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: SesionService, useValue: { fijarContrasena } },
      { provide: CARGADOR_CONTRASENAS_COMUNES, useValue: async () => new Set(CONTRASENAS_COMUNES) },
    ],
  });
  const fixture = TestBed.createComponent(FormContrasenaNuevaComponent);
  if (opciones.correo !== undefined) fixture.componentRef.setInput('correo', opciones.correo);
  else fixture.componentRef.setInput('correo', CORREO);
  const guardada = vi.fn();
  fixture.componentInstance.guardada.subscribe(guardada);
  fixture.detectChanges();
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const $ = <T extends HTMLElement = HTMLElement>(testid: string) => el.querySelector<T>(`[data-testid="${testid}"]`);
  const escribir = (texto: string) => {
    const campo = $<HTMLInputElement>('input-contrasena-enlace')!;
    campo.value = texto;
    campo.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const enviar = async () => {
    $<HTMLFormElement>('form-contrasena-nueva')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await asentar(fixture);
  };
  return { fixture, el, $, escribir, enviar, fijarContrasena, guardada };
}

async function asentar(fixture: ComponentFixture<unknown>): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await new Promise((resolver) => setTimeout(resolver, 0));
    fixture.detectChanges();
    await fixture.whenStable();
  }
}

describe('qx-form-contrasena-nueva', () => {
  it('correo de solo lectura con autocomplete=username y contraseña nueva con new-password (D6, WCAG 3.3.7)', async () => {
    const { $ } = await montar();
    const correo = $<HTMLInputElement>('input-correo-cuenta');
    expect(correo?.value).toBe(CORREO);
    expect(correo?.readOnly).toBe(true);
    expect(correo?.getAttribute('autocomplete')).toBe('username');
    expect($('input-contrasena-enlace')?.getAttribute('autocomplete')).toBe('new-password');
    expect($('btn-guardar-contrasena')?.textContent?.trim()).toBe('Guardar contraseña');
  });

  it('sin correo conocido no pinta el campo de solo lectura', async () => {
    const { $ } = await montar({ correo: null });
    expect($('input-correo-cuenta')).toBeNull();
  });

  it.each([
    ['vacía', '', 'ACC-DATOS'],
    ['corta', 'Brisa-1', 'ACC-CONTRASENA-CORTA'],
    ['común', 'contraseña123', 'ACC-CONTRASENA-COMUN'],
  ])('contraseña %s → %s en el campo, con foco y sin llamar a Auth', async (_caso, texto, codigo) => {
    const { $, escribir, enviar, fijarContrasena, guardada } = await montar();
    escribir(texto);
    await enviar();
    const campo = $('input-contrasena-enlace');
    expect(campo?.getAttribute('aria-invalid')).toBe('true');
    expect($('error-contrasena-enlace')?.textContent).toContain(codigo);
    expect(document.activeElement).toBe(campo);
    expect(fijarContrasena).not.toHaveBeenCalled();
    expect(guardada).not.toHaveBeenCalled();
  });

  it('el propio correo se rechaza con su mensaje', async () => {
    const { $, escribir, enviar, fijarContrasena } = await montar();
    escribir(CORREO);
    await enviar();
    expect($('error-contrasena-enlace')?.textContent).toContain(MENSAJE_CONTRASENA_CORREO);
    expect(fijarContrasena).not.toHaveBeenCalled();
  });

  it('válida → fijarContrasena(nueva) sin la actual, borra la contraseña de memoria y emite guardada', async () => {
    const { $, escribir, enviar, fijarContrasena, guardada } = await montar();
    escribir(NUEVA);
    await enviar();
    expect(fijarContrasena).toHaveBeenCalledTimes(1);
    expect(fijarContrasena.mock.calls[0]).toEqual([NUEVA]);
    expect(guardada).toHaveBeenCalledTimes(1);
    expect($<HTMLInputElement>('input-contrasena-enlace')?.value).toBe('');
  });

  it('E8.5: igual a la anterior → ACC-CONTRASENA-IGUAL en el campo, sin texto de Auth', async () => {
    const { $, escribir, enviar, guardada } = await montar({
      fijar: async () => {
        throw new AuthApiError('New password should be different from the old password.', 422, 'same_password');
      },
    });
    escribir(NUEVA);
    await enviar();
    expect($('error-contrasena-enlace')?.textContent).toContain('ACC-CONTRASENA-IGUAL');
    expect($('error-contrasena-enlace')?.textContent).not.toContain('different');
    expect(guardada).not.toHaveBeenCalled();
  });

  it('E8.3: si guardar falla, el mensaje general lo dice y el reintento vuelve a fijar', async () => {
    let fallar = true;
    const { $, escribir, enviar, fijarContrasena, guardada } = await montar({
      fijar: async () => {
        if (fallar) throw new AuthRetryableFetchError('Failed to fetch', 0);
      },
    });
    escribir(NUEVA);
    await enviar();
    expect($('error-guardar-contrasena')?.textContent).toContain('ACC-RED');
    expect($('error-guardar-contrasena')?.getAttribute('aria-live')).toBe('polite');
    expect($('lnk-pedir-correo-nuevo')).toBeNull();
    fallar = false;
    await enviar();
    expect(fijarContrasena).toHaveBeenCalledTimes(2);
    expect(guardada).toHaveBeenCalledTimes(1);
    expect($('error-guardar-contrasena')?.textContent?.trim()).toBe('');
  });

  it('sin la sesión del enlace → ACC-SESION con un enlace para pedir otro correo', async () => {
    const { $, escribir, enviar } = await montar({
      fijar: async () => {
        throw new AuthSessionMissingError();
      },
    });
    escribir(NUEVA);
    await enviar();
    expect($('error-guardar-contrasena')?.textContent).toContain(MENSAJES_ERROR['ACC-SESION']);
    expect($('lnk-pedir-correo-nuevo')?.getAttribute('href')).toBe('/recuperar-contrasena');
  });

  it('dos envíos seguidos hacen una sola llamada', async () => {
    let terminar: () => void = () => undefined;
    const { $, escribir, fixture, fijarContrasena, guardada } = await montar({ fijar: () => new Promise<void>((r) => (terminar = r)) });
    escribir(NUEVA);
    const formulario = $<HTMLFormElement>('form-contrasena-nueva')!;
    formulario.dispatchEvent(new Event('submit', { cancelable: true }));
    formulario.dispatchEvent(new Event('submit', { cancelable: true }));
    await asentar(fixture);
    expect($('btn-guardar-contrasena')?.getAttribute('aria-busy')).toBe('true');
    terminar();
    await asentar(fixture);
    expect(fijarContrasena).toHaveBeenCalledTimes(1);
    expect(guardada).toHaveBeenCalledTimes(1);
  });

  it('si el formulario ya no está montado al terminar, no emite (sin NG0953)', async () => {
    let terminar: () => void = () => undefined;
    const { $, escribir, fixture, fijarContrasena, guardada } = await montar({ fijar: () => new Promise<void>((r) => (terminar = r)) });
    escribir(NUEVA);
    $<HTMLFormElement>('form-contrasena-nueva')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(fijarContrasena).toHaveBeenCalled());
    fixture.destroy();
    terminar();
    await new Promise((resolver) => setTimeout(resolver, 0));
    expect(guardada).not.toHaveBeenCalled();
  });
});
