import { signal } from '@angular/core';
import { DeferBlockBehavior, DeferBlockState, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import publicasValidas from '@contratos/examples/estadisticas_publicas.v1.valido.json';
import type { EstadisticasPublicasV1 } from '@contratos/generated/ts/estadisticas_publicas.v1';
import { vi } from 'vitest';

import { EstadisticasPublicasService } from '../../compartido/cifras/estadisticas-publicas.service';
import { SesionService } from '../../compartido/clientes/sesion.service';
import type { EstadoReporte } from '../../compartido/ui/estados';
import { BandejaComponent } from './bandeja.component';
import { BandejaService, type FilaBandeja, type PaginaBandeja } from './servicios/bandeja.service';

const fila = (n: number): FilaBandeja => ({
  id: `0000000${n}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`,
  expediente: `QTP-2026-00000${n}`,
  estado: 'en_revision',
  recibidoEn: '2026-09-14T12:00:00Z',
  ciudad: 'Medellín',
  tipoDeclarado: null,
  evidencias: 1,
  score: null,
  decisionUmbral: null,
  revisionSugerida: null,
});

const FILAS = [fila(1), fila(2), fila(3)];

async function montar(deferBlockBehavior = DeferBlockBehavior.Playthrough) {
  const cifras = { cargar: vi.fn(async () => publicasValidas.value as EstadisticasPublicasV1) };
  const servicio = {
    filtroEstado: signal<EstadoReporte>('en_revision'),
    busqueda: signal(''),
    pagina: signal(0),
    seleccionId: signal<string | null>(null),
    seleccionIndice: signal(0),
    conteos: vi.fn(async () => ({ en_revision: FILAS.length })),
    listar: vi.fn(async (): Promise<PaginaBandeja> => ({ filas: FILAS, total: FILAS.length })),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: BandejaService, useValue: servicio },
      { provide: SesionService, useValue: { rol: signal('validador'), cerrarSesion: vi.fn(async () => undefined) } },
      { provide: EstadisticasPublicasService, useValue: cifras },
    ],
    deferBlockBehavior,
  });
  const navegar = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(BandejaComponent);
  const refrescar = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  await refrescar();
  await refrescar();
  const raiz = fixture.nativeElement as HTMLElement;
  const filas = () => [...raiz.querySelectorAll<HTMLTableRowElement>('tbody tr')];
  const tecla = async (elemento: HTMLElement, key: string, keyCode = 0) => {
    elemento.dispatchEvent(new KeyboardEvent('keydown', { key, keyCode, bubbles: true, cancelable: true }));
    await refrescar();
  };
  return { fixture, raiz, filas, navegar, refrescar, tecla, servicio, cifras };
}

describe('BandejaComponent — navegación por teclado accesible', () => {
  it('tras cargar, la fila activa es la única en el orden de tabulación y se anuncia con aria-current', async () => {
    const { filas } = await montar();
    expect(filas()).toHaveLength(3);
    expect(filas().map((f) => f.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
    expect(filas().map((f) => f.getAttribute('aria-current'))).toEqual(['true', null, null]);
    expect(filas().map((f) => f.dataset['testid'])).toEqual(['fila-bandeja-0', 'fila-bandeja-1', 'fila-bandeja-2']);
  });

  it('j/k y ↑/↓ mueven el foco y el tabindex itinerante entre filas', async () => {
    const { filas, tecla, refrescar } = await montar();
    filas()[0]!.focus();
    await refrescar();

    await tecla(filas()[0]!, 'j');
    expect(document.activeElement).toBe(filas()[1]);
    expect(filas().map((f) => f.getAttribute('tabindex'))).toEqual(['-1', '0', '-1']);

    await tecla(filas()[1]!, 'ArrowDown', 40);
    expect(document.activeElement).toBe(filas()[2]);
    expect(filas()[2]!.getAttribute('aria-current')).toBe('true');

    await tecla(filas()[2]!, 'k');
    expect(document.activeElement).toBe(filas()[1]);

    await tecla(filas()[1]!, 'ArrowUp', 38);
    expect(document.activeElement).toBe(filas()[0]);
    expect(filas().map((f) => f.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
  });

  it('Enter abre el expediente de la fila enfocada', async () => {
    const { filas, tecla, navegar, refrescar } = await montar();
    filas()[1]!.focus();
    await refrescar();
    await tecla(filas()[1]!, 'Enter', 13);
    expect(navegar).toHaveBeenCalledWith(['/backoffice', FILAS[1]!.id]);
  });
});

describe('BandejaComponent — «El piloto en cifras» diferido', () => {
  it('la bandeja carga primero: el resumen espera en su espacio reservado sin pedir las cifras', async () => {
    const { raiz, filas, servicio, cifras } = await montar(DeferBlockBehavior.Manual);
    expect(servicio.listar).toHaveBeenCalledTimes(1);
    expect(filas()).toHaveLength(3);
    expect(raiz.querySelector('[data-testid="reserva-cifras-bandeja"]')).not.toBeNull();
    expect(raiz.querySelector('[data-testid="resumen-cifras"]')).toBeNull();
    expect(cifras.cargar).not.toHaveBeenCalled();
    const reserva = raiz.querySelector('.cifras-bandeja');
    expect(reserva?.nextElementSibling?.classList.contains('filtros'), 'arriba de los filtros y de la lista').toBe(true);
  });

  it('al quedar libre el navegador: una lectura de las cifras y «Ver métricas» hacia /backoffice/metricas', async () => {
    const { fixture, raiz, cifras } = await montar(DeferBlockBehavior.Manual);
    for (const bloque of await fixture.getDeferBlocks()) await bloque.render(DeferBlockState.Complete);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(raiz.querySelector('[data-testid="resumen-cifras"]')?.getAttribute('data-estado')).toBe('lista');
    });
    expect(cifras.cargar).toHaveBeenCalledTimes(1);
    expect(raiz.querySelector('[data-testid="reserva-cifras-bandeja"]')).toBeNull();
    expect(raiz.querySelector('#titulo-resumen-cifras')?.textContent).toBe('El piloto en cifras');
    expect(raiz.querySelector('[data-testid="resumen-cifra-recibidos"]')?.textContent).toContain('148');
    const enlace = raiz.querySelector<HTMLAnchorElement>('[data-testid="lnk-resumen-cifras"]');
    expect(enlace?.getAttribute('href')).toBe('/backoffice/metricas');
    expect(enlace?.textContent?.trim()).toBe('Ver métricas');
  });
});
