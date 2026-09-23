import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { SesionService, type EstadoTraspaso } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import type { Superficie } from '../../compartido/superficie/superficie';
import { SUPERFICIE, URL_PORTAL } from '../../compartido/superficie/superficie-activa';
import { ALMACEN_COLA } from '../captura/servicios/almacen-cola';
import { EntrarComponent } from './entrar.component';

/** S3 / DA-40 — `/entrar` con traspaso: «Abriendo el backoffice…», destino seguro y ACC-TRASPASO. */

async function montar(opciones: { traspaso: EstadoTraspaso; volver?: string; superficie?: Superficie; portalUrl?: string }) {
  const traspaso = signal<EstadoTraspaso>(opciones.traspaso);
  let liberar: () => void = () => undefined;
  const listo = new Promise<void>((r) => (liberar = r));
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: SesionService,
        useValue: {
          traspaso,
          listo: () => listo,
          tieneSesion: signal(opciones.traspaso === 'ok'),
          esAnonimo: signal(false),
          esBackoffice: signal(opciones.traspaso === 'ok'),
        },
      },
      { provide: SupabaseService, useValue: { configurado: true } },
      { provide: SUPERFICIE, useValue: opciones.superficie ?? 'backoffice' },
      { provide: URL_PORTAL, useValue: opciones.portalUrl ?? '' },
      { provide: ALMACEN_COLA, useValue: { listar: async () => [] } },
    ],
  });
  const router = TestBed.inject(Router);
  const navegar = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
  const fixture = TestBed.createComponent(EntrarComponent);
  if (opciones.volver) fixture.componentRef.setInput('volver', opciones.volver);
  fixture.detectChanges();
  const $ = (testid: string) => (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  const terminar = async () => {
    liberar();
    await new Promise((r) => setTimeout(r));
    await fixture.whenStable();
    fixture.detectChanges();
  };
  return { fixture, traspaso, navegar, $, terminar };
}

describe('EntrarComponent — traspaso de sesión', () => {
  it('aplicando: «Abriendo el backoffice…» con role=status y aria-live, sin formulario', async () => {
    const { $ } = await montar({ traspaso: 'aplicando' });
    const estado = $('estado-traspaso');
    expect(estado?.getAttribute('role')).toBe('status');
    expect(estado?.getAttribute('aria-live')).toBe('polite');
    expect(estado?.getAttribute('data-estado')).toBe('aplicando');
    expect(estado?.textContent).toContain('Abriendo el backoffice…');
    expect($('form-entrar')).toBeNull();
    expect($('pantalla-entrar')?.getAttribute('data-traspaso')).toBe('aplicando');
  });

  it('ok: sigue a volver validado y deja de mostrar la pantalla de espera', async () => {
    const { navegar, $, terminar } = await montar({ traspaso: 'ok', volver: '/backoffice/metricas' });
    expect($('estado-traspaso')?.getAttribute('data-estado')).toBe('ok');
    await terminar();
    expect(navegar).toHaveBeenCalledWith('/backoffice/metricas');
    expect($('estado-traspaso')).toBeNull();
  });

  it('ok con volver ajeno: va al destino por defecto (sin redirección abierta)', async () => {
    const { navegar, terminar } = await montar({ traspaso: 'ok', volver: 'https://ajeno.test/robar' });
    await terminar();
    expect(navegar).toHaveBeenCalledWith('/backoffice');
  });

  it('rechazado: ACC-TRASPASO, «Entrar de nuevo» enfoca el correo y «Volver al portal» lleva al origen del portal', async () => {
    const { fixture, navegar, $, terminar } = await montar({ traspaso: 'rechazado', portalUrl: 'https://portal.qtpillo.test' });
    await terminar();
    expect(navegar).not.toHaveBeenCalled();
    const aviso = $('aviso-traspaso-rechazado');
    expect(aviso?.textContent).toContain('ACC-TRASPASO');
    expect($('lnk-volver-portal')?.getAttribute('href')).toBe('https://portal.qtpillo.test');
    expect($('form-entrar')).not.toBeNull();
    $('btn-entrar-de-nuevo')?.click();
    fixture.detectChanges();
    await new Promise<void>((r) => queueMicrotask(r));
    expect($('aviso-traspaso-rechazado')).toBeNull();
    expect(document.activeElement?.getAttribute('data-testid')).toBe('input-correo');
  });

  it('rechazado en todo sin portalUrl: «Volver al portal» es la portada de la misma app', async () => {
    const { $, terminar } = await montar({ traspaso: 'rechazado', superficie: 'todo' });
    await terminar();
    expect($('lnk-volver-portal')?.getAttribute('href')).toBe('/');
  });

  it('rechazado en backoffice sin portalUrl: no hay enlace a una portada inexistente', async () => {
    const { $, terminar } = await montar({ traspaso: 'rechazado', superficie: 'backoffice' });
    await terminar();
    expect($('aviso-traspaso-rechazado')).not.toBeNull();
    expect($('lnk-volver-portal')).toBeNull();
  });

  it('ninguno: el formulario de siempre, sin aviso de traspaso', async () => {
    const { navegar, $, terminar } = await montar({ traspaso: 'ninguno' });
    await terminar();
    expect($('form-entrar')).not.toBeNull();
    expect($('aviso-traspaso-rechazado')).toBeNull();
    expect(navegar).not.toHaveBeenCalled();
  });
});
