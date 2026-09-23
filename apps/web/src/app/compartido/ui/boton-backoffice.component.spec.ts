import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { NavegacionBackofficeService } from '../clientes/navegacion-backoffice.service';
import { ROLES_BACKOFFICE, SesionService, type RolUsuario } from '../clientes/sesion.service';
import { BotonBackofficeComponent } from './boton-backoffice.component';

/** S10 — visible solo con rol validador/administrador (de `perfiles.rol`); pulsarlo delega en la navegación. */

function montar(rol: RolUsuario | null, opciones: { compacto?: boolean; volver?: string; enBackoffice?: boolean } = {}) {
  const rolSignal = signal<RolUsuario | null>(rol);
  let resolver: () => void = () => undefined;
  const esBackoffice = computed(() => rolSignal() !== null && ROLES_BACKOFFICE.includes(rolSignal()!));
  const navegacion = {
    externo: signal(false).asReadonly(),
    // Como el servicio real en portal o todo: rol del personal y superficie distinta de backoffice.
    puedeIr: computed(() => esBackoffice() && !opciones.enBackoffice),
    irAlBackoffice: vi.fn(() => new Promise<void>((r) => (resolver = r))),
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: SesionService, useValue: { esBackoffice } },
      { provide: NavegacionBackofficeService, useValue: navegacion },
    ],
  });
  const fixture = TestBed.createComponent(BotonBackofficeComponent);
  if (opciones.compacto) fixture.componentRef.setInput('compacto', true);
  if (opciones.volver) fixture.componentRef.setInput('volver', opciones.volver);
  fixture.detectChanges();
  const boton = () => (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-testid="btn-ir-backoffice"]');
  return { fixture, boton, navegacion, rolSignal, terminar: () => resolver() };
}

describe('qx-boton-backoffice', () => {
  it.each(['validador', 'administrador'] as const)('con rol %s es visible y navega con volver', async (rol) => {
    const { fixture, boton, navegacion, terminar } = montar(rol, { volver: '/backoffice/metricas' });
    expect(boton()?.textContent).toContain('Ir al backoffice');
    expect(boton()?.getAttribute('data-externo')).toBe('false');
    boton()?.click();
    boton()?.click(); // doble toque: una sola navegación
    fixture.detectChanges();
    expect(navegacion.irAlBackoffice).toHaveBeenCalledTimes(1);
    expect(navegacion.irAlBackoffice).toHaveBeenCalledWith('/backoffice/metricas');
    expect(boton()?.getAttribute('aria-busy')).toBe('true');
    terminar();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(boton()?.getAttribute('aria-busy')).toBeNull();
  });

  it.each([['ciudadano'], [null]] as const)('con rol %s no existe en el DOM', (rol) => {
    const { boton } = montar(rol);
    expect(boton()).toBeNull();
  });

  it('la variante compacta conserva el texto accesible y reacciona al cambio de rol', () => {
    const { fixture, boton, rolSignal } = montar('validador', { compacto: true });
    expect(boton()?.classList.contains('compacto')).toBe(true);
    expect(boton()?.querySelector('.texto')?.textContent).toBe('Ir al backoffice');
    rolSignal.set('ciudadano');
    fixture.detectChanges();
    expect(boton()).toBeNull();
  });

  it('en la superficie backoffice no existe aunque el rol sea del personal (DA-54)', () => {
    const { boton } = montar('validador', { enBackoffice: true });
    expect(boton()).toBeNull();
  });
});
