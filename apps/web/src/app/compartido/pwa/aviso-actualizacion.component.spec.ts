import { vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { SwUpdate, type VersionEvent } from '@angular/service-worker';
import { Subject } from 'rxjs';

import { ActualizacionPwaService, MODO_DESARROLLO_PWA } from './actualizacion-pwa.service';
import { AvisoActualizacionComponent } from './aviso-actualizacion.component';
import { ENTORNO_PWA, type EntornoPwa } from './entorno-pwa';

async function montar() {
  const versionUpdates = new Subject<VersionEvent>();
  const sw = {
    isEnabled: true,
    versionUpdates,
    checkForUpdate: vi.fn(() => Promise.resolve(false)),
    activateUpdate: vi.fn(() => Promise.resolve(true)),
  };
  const recargar = vi.fn(() => true);
  const entorno: EntornoPwa = {
    ventana: null,
    userAgent: '',
    maxTouchPoints: 0,
    standalone: undefined,
    matchMedia: undefined,
    almacen: null,
    ahora: () => 0,
    recargar,
  };
  await TestBed.configureTestingModule({
    imports: [AvisoActualizacionComponent],
    providers: [
      { provide: SwUpdate, useValue: sw },
      { provide: ENTORNO_PWA, useValue: entorno },
      { provide: MODO_DESARROLLO_PWA, useValue: false },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(AvisoActualizacionComponent);
  const el = fixture.nativeElement as HTMLElement;
  const pintar = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  await pintar();
  const q = (id: string) => el.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  return { sw, recargar, pintar, q, versionUpdates };
}

const listo = (): VersionEvent => ({ type: 'VERSION_READY', currentVersion: { hash: 'a' }, latestVersion: { hash: 'b' } });

describe('AvisoActualizacionComponent', () => {
  it('sin versión nueva no pinta nada', async () => {
    const { q } = await montar();
    expect(q('aviso-actualizacion')).toBeNull();
  });

  it('con VERSION_READY se anuncia como status con sus dos acciones', async () => {
    const { q, pintar, versionUpdates } = await montar();
    TestBed.inject(ActualizacionPwaService).iniciar();
    versionUpdates.next(listo());
    await pintar();
    const aviso = q('aviso-actualizacion');
    expect(aviso?.getAttribute('role')).toBe('status');
    expect(aviso?.textContent).toContain('Hay una versión nueva de QTPillo');
    expect(q('btn-actualizar')?.textContent?.trim()).toBe('Actualizar ahora');
    expect(q('btn-posponer-actualizacion')?.textContent?.trim()).toBe('Después');
  });

  it('«Actualizar ahora» activa la versión y recarga', async () => {
    const { q, pintar, versionUpdates, sw, recargar } = await montar();
    TestBed.inject(ActualizacionPwaService).iniciar();
    versionUpdates.next(listo());
    await pintar();
    q('btn-actualizar')?.click();
    await pintar();
    expect(sw.activateUpdate).toHaveBeenCalledTimes(1);
    expect(recargar).toHaveBeenCalledTimes(1);
  });

  it('«Después» oculta el aviso sin recargar', async () => {
    const { q, pintar, versionUpdates, recargar } = await montar();
    TestBed.inject(ActualizacionPwaService).iniciar();
    versionUpdates.next(listo());
    await pintar();
    q('btn-posponer-actualizacion')?.click();
    await pintar();
    expect(q('aviso-actualizacion')).toBeNull();
    expect(recargar).not.toHaveBeenCalled();
  });
});
