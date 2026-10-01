import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { CatalogoService } from './catalogo.service';
import { CatalogoComponent } from './catalogo.component';
import type { Infraccion, LiteralInfraccion, ValorComparendo } from './valores';

/** CA-catalogo-aplicabilidad: la fila «No aplica» sigue visible con marca explícita. */

const BASE: Infraccion = {
  codigo: 'C.24',
  descripcion: 'Conducir motocicleta sin observar las normas',
  categoria: 'C',
  cuantia_smldv: 15,
  articulo_cnt: 'Ley 769/2002 art. 131 lit. C.24; art. 94',
  inmoviliza: true,
  fuente_normativa: 'Res. 3027/2010 art. 1 lit. C.24(e)',
  verificado: true,
  vigente: true,
  aplica: true,
};
const LITERAL: LiteralInfraccion = {
  codigo_infraccion: 'C.24',
  literal: 'e',
  descripcion: 'Sin casco de seguridad',
  fuente_normativa: 'Res. 3027/2010 art. 1 lit. C.24(e)',
  verificado: true,
  aplica: true,
};

function montar(infraccion: Infraccion, literales: readonly LiteralInfraccion[], valores: readonly ValorComparendo[] = []) {
  const catalogo = {
    estadoCatalogo: signal('listo'),
    infracciones: signal([infraccion]),
    literales: signal(literales),
    valores: signal(valores),
    parametroVigente: signal(null),
    cargarCatalogo: vi.fn(async () => undefined),
  };
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: CatalogoService, useValue: catalogo }] });
  const fixture = TestBed.createComponent(CatalogoComponent);
  fixture.detectChanges();
  const raiz = fixture.nativeElement as HTMLElement;
  const tarjeta = raiz.querySelector<HTMLElement>('[data-codigo="C.24"]');
  return { fixture, raiz, tarjeta };
}

describe('CatalogoComponent · «No aplica»', () => {
  it('una infracción vigente y verificada pero no aplicable se muestra con la marca y sigue contando', () => {
    const { raiz, tarjeta } = montar({ ...BASE, aplica: false }, [LITERAL]);
    expect(tarjeta).not.toBeNull();
    expect(tarjeta?.querySelector('[data-testid="badge-no-aplica"]')?.textContent).toContain('No aplica');
    // Sigue visible y contada; la marca no la borra ni la oculta.
    expect(raiz.querySelector('[data-testid="conteo-infracciones"]')?.textContent).toContain('1 de 1');
    // Sigue verificada: el badge de verificación no aparece.
    expect(tarjeta?.querySelector('[data-testid="badge-pendiente-verificacion"]')).toBeNull();
  });

  it('una infracción aplicable no lleva la marca', () => {
    const { tarjeta } = montar({ ...BASE, aplica: true }, [LITERAL]);
    expect(tarjeta?.querySelector('[data-testid="badge-no-aplica"]')).toBeNull();
  });

  it('un literal no aplicable lleva su propia marca dentro de la ficha', () => {
    const { tarjeta } = montar(BASE, [{ ...LITERAL, aplica: false }]);
    const literal = tarjeta?.querySelector('[data-testid="infraccion-literal"]');
    expect(literal?.querySelector('[data-testid="badge-no-aplica"]')?.textContent).toContain('No aplica');
  });
});
