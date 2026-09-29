import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { vi } from 'vitest';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { ALMACEN_COLA, type AlmacenCola, type EntradaCola } from '../captura/servicios/almacen-cola';
import { AvisoReemplazoSesionComponent } from './aviso-reemplazo-sesion.component';

/** AC-04 (E4.1) — `qx-aviso-reemplazo-sesion`: conteos, casilla obligatoria y confirmación sola sin nada que perder. */

@Component({
  imports: [AvisoReemplazoSesionComponent],
  template: `<qx-aviso-reemplazo-sesion [reportes]="reportes()" [(confirmado)]="confirmado" />`,
})
class AnfitrionComponent {
  readonly reportes = signal<number | null>(3);
  readonly confirmado = signal(false);
}

type EstadoSesion = 'anonima' | 'cuenta' | 'sin_sesion';

const UID = 'uid-anonimo';

/** Doble de `SesionService` con lo que lee el aviso (sin sesión, `esAnonimo` es true como en el servicio real). */
function sesionFalsa(estado: EstadoSesion) {
  return {
    listo: () => Promise.resolve(),
    tieneSesion: signal(estado !== 'sin_sesion'),
    esAnonimo: signal(estado !== 'cuenta'),
    uid: signal(estado === 'sin_sesion' ? null : estado === 'cuenta' ? 'uid-cuenta' : UID),
  };
}

const entrada = (uid: string, reporteId: string) => ({ uid, reporte_id: reporteId }) as unknown as EntradaCola;

function almacenCon(entradas: readonly EntradaCola[]) {
  return {
    listar: vi.fn<() => Promise<EntradaCola[]>>(async () => [...entradas]),
    obtener: vi.fn(async () => undefined),
    guardar: vi.fn(async () => undefined),
    borrar: vi.fn(async () => undefined),
  } satisfies AlmacenCola;
}

async function refrescar(fixture: ComponentFixture<AnfitrionComponent>): Promise<void> {
  await new Promise((resolver) => setTimeout(resolver, 0));
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

async function montar(opciones: { sesion?: EstadoSesion; reportes?: number | null; almacen?: AlmacenCola | null } = {}) {
  const almacen = opciones.almacen === undefined ? almacenCon([entrada(UID, 'r-1'), entrada('otra-sesion', 'r-2')]) : opciones.almacen;
  TestBed.configureTestingModule({
    imports: [AnfitrionComponent],
    providers: [
      { provide: SesionService, useValue: sesionFalsa(opciones.sesion ?? 'anonima') },
      ...(almacen ? [{ provide: ALMACEN_COLA, useValue: almacen }] : []),
    ],
  });
  const fixture = TestBed.createComponent(AnfitrionComponent);
  fixture.componentInstance.reportes.set(opciones.reportes === undefined ? 3 : opciones.reportes);
  fixture.detectChanges();
  await refrescar(fixture);
  const el = fixture.nativeElement as HTMLElement;
  const aviso = () => el.querySelector<HTMLElement>('[data-testid="aviso-reemplazo-sesion"]');
  const casilla = () => el.querySelector<HTMLInputElement>('[data-testid="chk-reemplazar-sesion"]');
  return { fixture, anfitrion: fixture.componentInstance, aviso, casilla, almacen };
}

describe('qx-aviso-reemplazo-sesion', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sesión anónima con 3 reportes y 1 pendiente (E4.1): aviso con los conteos y casilla obligatoria', async () => {
    const { fixture, anfitrion, aviso, casilla } = await montar();
    expect(aviso()?.getAttribute('role')).toBe('status');
    expect(aviso()?.textContent).toContain('Se cerrará la sesión anónima de este dispositivo');
    // Solo cuenta el envío de esta sesión: el de otra sesión ya no podía enviarse desde aquí.
    expect(aviso()?.textContent).toContain('3 reportes y 1 pendiente de envío');
    expect(casilla()?.checked).toBe(false);
    expect(casilla()?.getAttribute('aria-required')).toBe('true');
    expect(casilla()?.closest('label')?.textContent).toContain('Entiendo que la sesión anónima de este dispositivo se cerrará');
    expect(anfitrion.confirmado()).toBe(false);
    casilla()?.click();
    fixture.detectChanges();
    expect(anfitrion.confirmado()).toBe(true);
    casilla()?.click();
    fixture.detectChanges();
    expect(anfitrion.confirmado()).toBe(false);
  });

  it('refleja confirmado cuando lo cambia la página', async () => {
    const { fixture, anfitrion, casilla } = await montar();
    anfitrion.confirmado.set(true);
    fixture.detectChanges();
    expect(casilla()?.checked).toBe(true);
  });

  it('sin nada que perder no pinta nada y confirma solo; si aparecen reportes vuelve a pedir la casilla', async () => {
    const { fixture, anfitrion, aviso } = await montar({ reportes: 0, almacen: almacenCon([]) });
    expect(aviso()).toBeNull();
    expect(anfitrion.confirmado()).toBe(true);
    anfitrion.reportes.set(2);
    await refrescar(fixture);
    expect(aviso()?.textContent).toContain('con 2 reportes.');
    expect(anfitrion.confirmado()).toBe(false);
  });

  it.each(['cuenta', 'sin_sesion'] as const)('con %s no pinta nada, no lee la cola ni toca confirmado', async (sesion) => {
    const almacen = almacenCon([entrada(UID, 'r-1')]);
    const { anfitrion, aviso } = await montar({ sesion, almacen });
    expect(aviso()).toBeNull();
    expect(anfitrion.confirmado()).toBe(false);
    expect(almacen.listar).not.toHaveBeenCalled();
  });

  it('si la cola no se puede leer avisa sin cifras y pide la casilla', async () => {
    const almacen = almacenCon([]);
    almacen.listar.mockRejectedValueOnce(new Error('IndexedDB bloqueada'));
    const { aviso, casilla } = await montar({ almacen });
    expect(aviso()?.textContent).toContain('puede tener reportes o envíos pendientes');
    expect(casilla()).not.toBeNull();
  });

  it('con los reportes sin leer (null) también avisa sin cifras', async () => {
    const { aviso } = await montar({ reportes: null, almacen: almacenCon([]) });
    expect(aviso()?.textContent).toContain('puede tener reportes o envíos pendientes');
  });

  it('sin ALMACEN_COLA usa crearAlmacenCola (en memoria cuando no hay IndexedDB)', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const { aviso } = await montar({ reportes: 2, almacen: null });
    expect(aviso()?.textContent).toContain('con 2 reportes.');
  });
});
