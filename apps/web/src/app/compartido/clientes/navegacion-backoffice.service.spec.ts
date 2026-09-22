import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { ASIGNAR_UBICACION, NavegacionBackofficeService, URL_BACKOFFICE } from './navegacion-backoffice.service';
import { SUPERFICIE } from '../superficie/superficie-activa';
import type { Superficie } from '../superficie/superficie';
import { SesionService } from './sesion.service';
import { TRASPASO_SESION, TraspasoSesionNulo, type TraspasoSesion } from './traspaso-sesion';

/** S10 / contrato 2↔3 — mismo origen → router; otro dominio → misma pestaña con `?volver=` y el fragmento de traspaso. */

function montar(url: string, traspaso?: TraspasoSesion, opciones: { superficie?: Superficie; personal?: boolean } = {}) {
  const asignar = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: SesionService, useValue: { esBackoffice: signal(opciones.personal ?? true).asReadonly() } },
      { provide: SUPERFICIE, useValue: opciones.superficie ?? 'todo' },
      { provide: URL_BACKOFFICE, useValue: url },
      { provide: ASIGNAR_UBICACION, useValue: asignar },
      ...(traspaso ? [{ provide: TRASPASO_SESION, useValue: traspaso }] : []),
    ],
  });
  const router = TestBed.inject(Router);
  const navegar = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
  return { servicio: TestBed.inject(NavegacionBackofficeService), asignar, navegar };
}

describe('NavegacionBackofficeService', () => {
  it('sin backofficeUrl navega dentro de la app a volver (por defecto /backoffice) sin pedir traspaso', async () => {
    const preparar = vi.fn(async () => '#no-debe-usarse');
    const { servicio, asignar, navegar } = montar('', { preparar });
    expect(servicio.externo()).toBe(false);
    await servicio.irAlBackoffice();
    expect(navegar).toHaveBeenCalledWith('/backoffice');
    await servicio.irAlBackoffice('/backoffice/expediente/QTP-2026-000001');
    expect(navegar).toHaveBeenLastCalledWith('/backoffice/expediente/QTP-2026-000001');
    expect(preparar).not.toHaveBeenCalled();
    expect(asignar).not.toHaveBeenCalled();
  });

  it('con backofficeUrl abre /entrar en la misma pestaña con ?volver= codificado y el fragmento de traspaso', async () => {
    const { servicio, asignar, navegar } = montar('https://backoffice.qtpillo.test/', { preparar: async () => '#access_token=x&type=traspaso' });
    expect(servicio.externo()).toBe(true);
    await servicio.irAlBackoffice('/backoffice/bandeja?estado=en_revision');
    expect(asignar).toHaveBeenCalledWith(
      'https://backoffice.qtpillo.test/entrar?volver=%2Fbackoffice%2Fbandeja%3Festado%3Den_revision#access_token=x&type=traspaso',
    );
    expect(navegar).not.toHaveBeenCalled();
  });

  it('un traspaso que no devuelve un fragmento (`#…`) se trata como ausente', async () => {
    for (const devuelto of ['?volver=/otra', '/backoffice', 'access_token=x', '']) {
      const { servicio, asignar } = montar('https://backoffice.qtpillo.test', { preparar: async () => devuelto });
      await servicio.irAlBackoffice();
      expect(asignar).toHaveBeenCalledWith('https://backoffice.qtpillo.test/entrar?volver=%2Fbackoffice');
      TestBed.resetTestingModule();
    }
  });

  it('con el traspaso nulo (este change) no añade fragmento: no salen tokens de la pestaña', async () => {
    const { servicio, asignar } = montar('https://backoffice.qtpillo.test');
    await servicio.irAlBackoffice();
    expect(asignar).toHaveBeenCalledWith('https://backoffice.qtpillo.test/entrar?volver=%2Fbackoffice');
    await expect(new TraspasoSesionNulo().preparar()).resolves.toBeNull();
  });

  it.each([
    ['todo', true, true],
    ['portal', true, true],
    ['backoffice', true, false],
    ['portal', false, false],
    ['todo', false, false],
  ] as const)('puedeIr en %s con personal=%s → %s (DA-38)', (superficie, personal, esperado) => {
    const { servicio } = montar('https://backoffice.qtpillo.test', undefined, { superficie, personal });
    expect(servicio.puedeIr()).toBe(esperado);
  });

  it('por defecto toma environment.backofficeUrl (vacía) y location.assign', () => {
    const servicio = TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: SesionService, useValue: { esBackoffice: signal(false).asReadonly() } }],
    }).inject(NavegacionBackofficeService);
    expect(servicio.externo()).toBe(false);
    expect(typeof TestBed.inject(ASIGNAR_UBICACION)).toBe('function');
  });
});
