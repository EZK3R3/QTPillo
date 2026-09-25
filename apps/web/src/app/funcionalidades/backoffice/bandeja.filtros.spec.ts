import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { GUIA_ESTADOS } from '../../compartido/estados/estados-guia';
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

describe('BandejaComponent — número de expediente y leyenda de estados (T08, T09)', () => {
  it('los chips usan la etiqueta del personal con su significado como título', async () => {
    const { porTestid } = await montar();
    const chip = porTestid('filtro-devuelto')?.querySelector('[data-testid="estado-chip"]');
    expect(chip?.textContent?.trim()).toBe('Devuelto a análisis');
    expect(chip?.getAttribute('title')).toBe(GUIA_ESTADOS.devuelto.significado);
    expect(porTestid('filtro-descartado')?.textContent).toContain('Descartado por el análisis');
  });

  it('la leyenda sigue el orden de la bandeja con significado y qué hacer de estados-guia', async () => {
    const { raiz, porTestid } = await montar();
    const leyenda = porTestid('leyenda-estados');
    expect(leyenda?.tagName).toBe('DETAILS');
    const orden = [...(leyenda?.querySelectorAll('[data-testid^="leyenda-"]') ?? [])].map((e) => e.getAttribute('data-testid'));
    expect(orden).toEqual(ESTADOS_BANDEJA.map((e) => `leyenda-${e}`));
    const revision = raiz.querySelector('[data-testid="leyenda-en_revision"]')?.textContent ?? '';
    expect(revision).toContain(GUIA_ESTADOS.en_revision.significado);
    expect(revision).toContain('Qué hacer:');
    expect(revision).toContain(GUIA_ESTADOS.en_revision.que_hacer[0]);
  });

  it('cada fila muestra el número en mono con copiar; copiar no abre el expediente', async () => {
    const escribir = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: escribir } });
    const { raiz, refrescar } = await montar();
    const numeros = [...raiz.querySelectorAll('[data-testid="bandeja-numero-expediente"]')].map((e) => e.textContent?.trim());
    expect(numeros).toEqual(['QTP-2026-000001', 'QTP-2026-000002']);
    const copiar = raiz.querySelector<HTMLButtonElement>('[data-testid="btn-copiar-expediente"]');
    expect(copiar?.getAttribute('aria-label')).toBe('Copiar número de expediente QTP-2026-000001');
    copiar?.click();
    await refrescar();
    expect(escribir).toHaveBeenCalledWith('QTP-2026-000001');
    expect(TestBed.inject(Router).navigate).not.toHaveBeenCalled();
  });

  it('la búsqueda explica que acepta el número, sus últimos dígitos o el año', async () => {
    const { porTestid, raiz } = await montar();
    expect(porTestid('input-buscar-expediente')?.getAttribute('aria-describedby')).toBe('ayuda-buscar-expediente');
    expect(raiz.querySelector('#ayuda-buscar-expediente')?.textContent).toContain('últimos dígitos');
  });
});
