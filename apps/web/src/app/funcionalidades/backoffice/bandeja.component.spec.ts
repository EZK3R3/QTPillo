import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { SesionService } from '../../compartido/clientes/sesion.service';
import type { EstadoReporte } from '../../compartido/ui/estados';
import { BandejaComponent, huellaBandeja } from './bandeja.component';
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

async function montar() {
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
    ],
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
  return { fixture, raiz, filas, navegar, refrescar, tecla, servicio };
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

describe('BandejaComponent — sin «El piloto en cifras»', () => {
  it('la bandeja no muestra el recuadro de cifras ni reserva su espacio: los filtros siguen a la cabecera', async () => {
    const { raiz, filas } = await montar();
    expect(filas()).toHaveLength(3);
    expect(raiz.querySelector('[data-testid="resumen-cifras"]')).toBeNull();
    expect(raiz.querySelector('[data-testid="reserva-cifras-bandeja"]')).toBeNull();
    expect(raiz.querySelector('[data-testid="lnk-resumen-cifras"]')).toBeNull();
    expect(raiz.querySelector('.cifras-bandeja')).toBeNull();
    const filtros = raiz.querySelector('.filtros');
    expect(filtros?.previousElementSibling?.tagName).toBe('HEADER');
  });
});

describe('BandejaComponent — sondeo que respeta la pestaña y el servidor', () => {
  afterEach(() => vi.restoreAllMocks());

  it('huellaBandeja cambia con los conteos, el total o una fila (estado o score), no con el orden de las claves', () => {
    const pagina: PaginaBandeja = { filas: FILAS, total: 3 };
    const base = huellaBandeja({ en_revision: 3, aprobado: 1 }, pagina);
    expect(huellaBandeja({ aprobado: 1, en_revision: 3 }, pagina)).toBe(base);
    expect(huellaBandeja({ en_revision: 4, aprobado: 1 }, pagina)).not.toBe(base);
    expect(huellaBandeja({ en_revision: 3, aprobado: 1 }, { filas: FILAS, total: 4 })).not.toBe(base);
    expect(huellaBandeja({ en_revision: 3, aprobado: 1 }, { filas: [{ ...fila(1), estado: 'aprobado' }, fila(2), fila(3)], total: 3 })).not.toBe(base);
    expect(huellaBandeja({ en_revision: 3, aprobado: 1 }, { filas: [{ ...fila(1), score: 0.4 }, fila(2), fila(3)], total: 3 })).not.toBe(base);
  });

  it('al volver a la pestaña refresca de inmediato; con la pestaña oculta no consulta', async () => {
    const { servicio, refrescar } = await montar();
    const llamadas = servicio.conteos.mock.calls.length;
    const visibilidad = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await refrescar();
    expect(servicio.conteos.mock.calls.length).toBe(llamadas);

    visibilidad.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(servicio.conteos.mock.calls.length).toBe(llamadas + 1));
  });

  it('«Actualizar» lee de inmediato', async () => {
    const { servicio, raiz } = await montar();
    const llamadas = servicio.listar.mock.calls.length;
    raiz.querySelector<HTMLButtonElement>('[data-testid="btn-actualizar"]')?.click();
    await vi.waitFor(() => expect(servicio.listar.mock.calls.length).toBe(llamadas + 1));
  });
});
