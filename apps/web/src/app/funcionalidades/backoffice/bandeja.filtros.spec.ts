import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { SesionService } from '../../compartido/clientes/sesion.service';
import type { EstadoReporte } from '../../compartido/ui/estados';
import { BandejaComponent } from './bandeja.component';
import { BandejaService, ESTADOS_BANDEJA, type FilaBandeja, type PaginaBandeja } from './servicios/bandeja.service';

/** E8 — la bandeja del validador se lista por estado y los filtros recargan la lista con el estado elegido. */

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

async function montar() {
  const servicio = {
    filtroEstado: signal<EstadoReporte>('en_revision'),
    busqueda: signal(''),
    pagina: signal(0),
    seleccionId: signal<string | null>(null),
    seleccionIndice: signal(0),
    conteos: vi.fn(async () => ({ en_revision: 2, devuelto: 1 })),
    listar: vi.fn(async (): Promise<PaginaBandeja> => ({ filas: [fila(1), fila(2)], total: 2 })),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: BandejaService, useValue: servicio },
      { provide: SesionService, useValue: { rol: signal('validador'), cerrarSesion: vi.fn(async () => undefined) } },
    ],
  });
  vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(BandejaComponent);
  const refrescar = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  await refrescar();
  await refrescar();
  const raiz = fixture.nativeElement as HTMLElement;
  return { raiz, servicio, refrescar, porTestid: (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`) };
}

describe('BandejaComponent — filtros por estado', () => {
  it('ofrece un filtro por cada estado de la bandeja, arranca en «en revisión» y lista ese estado', async () => {
    const { porTestid, servicio } = await montar();
    for (const estado of ESTADOS_BANDEJA) expect(porTestid(`filtro-${estado}`)).not.toBeNull();
    expect(porTestid('filtro-en_revision')?.getAttribute('aria-pressed')).toBe('true');
    expect(servicio.listar).toHaveBeenCalledWith(expect.objectContaining({ estado: 'en_revision' }));
  });

  it('elegir otro estado recarga la lista con ese estado y marca el filtro activo', async () => {
    const { porTestid, servicio, refrescar } = await montar();
    porTestid('filtro-devuelto')?.click();
    await refrescar();
    await refrescar();
    expect(servicio.filtroEstado()).toBe('devuelto');
    expect(servicio.listar).toHaveBeenLastCalledWith(expect.objectContaining({ estado: 'devuelto' }));
    expect(porTestid('filtro-devuelto')?.getAttribute('aria-pressed')).toBe('true');
    expect(porTestid('filtro-en_revision')?.getAttribute('aria-pressed')).toBe('false');
  });
});
