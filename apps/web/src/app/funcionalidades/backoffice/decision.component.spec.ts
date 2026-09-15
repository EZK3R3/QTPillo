import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { DecisionComponent } from './decision.component';
import type { ContextoDecision } from './decision.logica';
import { DecisionService } from './servicios/decision.service';

const CONTEXTO: ContextoDecision = {
  reporteId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  estado: 'en_revision',
  scoreVigenteId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  esPropio: false,
};

async function montar(contexto: ContextoDecision = CONTEXTO) {
  const servicio = {
    catalogo: vi.fn(async () => [
      { codigo: 'C.02', descripcion: 'Estacionar en sitios prohibidos', verificado: true, literales: [{ literal: 'a', descripcion: 'Sobre andenes', verificado: true }] },
    ]),
    buscarPorExpediente: vi.fn(async () => null),
    registrar: vi.fn(async () => undefined),
  };
  TestBed.configureTestingModule({ providers: [{ provide: DecisionService, useValue: servicio }] });
  const fixture = TestBed.createComponent(DecisionComponent);
  fixture.componentRef.setInput('contexto', contexto);
  fixture.detectChanges();
  await fixture.whenStable();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = <T extends HTMLElement>(id: string) => raiz.querySelector<T>(`[data-testid="${id}"]`);
  const refrescar = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  return { fixture, raiz, porTestid, refrescar, servicio };
}

describe('DecisionComponent', () => {
  it('las cuatro acciones tienen el mismo peso visual y están habilitadas en revisión', async () => {
    const { porTestid } = await montar();
    const botones = ['btn-aprobar', 'btn-rechazar', 'btn-devolver', 'btn-duplicado'].map((id) => porTestid<HTMLButtonElement>(id));
    expect(botones.every((b) => b !== null && !b.disabled)).toBe(true);
    expect(new Set(botones.map((b) => b?.className)).size).toBe(1);
  });

  it('registrar queda deshabilitado sin motivo y se habilita al completar categoría y motivo', async () => {
    const { porTestid, refrescar } = await montar();
    porTestid<HTMLButtonElement>('btn-rechazar')?.click();
    await refrescar();

    const registrar = () => porTestid<HTMLButtonElement>('btn-registrar-decision');
    expect(registrar()?.disabled).toBe(true);

    const categoria = porTestid<HTMLSelectElement>('select-categoria');
    if (!categoria) throw new Error('sin select de categoría');
    categoria.value = 'no_es_infraccion';
    categoria.dispatchEvent(new Event('change'));
    await refrescar();
    expect(registrar()?.disabled).toBe(true);
    expect(porTestid('decision-pendientes')?.textContent).toContain('motivo');

    const motivo = porTestid<HTMLTextAreaElement>('input-motivo');
    if (!motivo) throw new Error('sin motivo');
    motivo.value = 'corto';
    motivo.dispatchEvent(new Event('input'));
    await refrescar();
    expect(registrar()?.disabled).toBe(true);

    motivo.value = 'No hay vehículo en la zona señalada por el ciudadano.';
    motivo.dispatchEvent(new Event('input'));
    await refrescar();
    expect(registrar()?.disabled).toBe(false);
  });

  it('aprobar no se habilita sin la casilla de confirmación explícita', async () => {
    const { porTestid, refrescar } = await montar();
    porTestid<HTMLButtonElement>('btn-aprobar')?.click();
    await refrescar();
    const codigo = porTestid<HTMLSelectElement>('select-codigo');
    const motivo = porTestid<HTMLTextAreaElement>('input-motivo');
    if (!codigo || !motivo) throw new Error('formulario incompleto');
    codigo.value = 'C.02';
    codigo.dispatchEvent(new Event('change'));
    await refrescar();
    const literal = porTestid<HTMLSelectElement>('select-literal');
    if (!literal) throw new Error('sin literal');
    literal.value = 'a';
    literal.dispatchEvent(new Event('change'));
    motivo.value = 'Vehículo sobre el andén con placa legible.';
    motivo.dispatchEvent(new Event('input'));
    await refrescar();
    expect(porTestid<HTMLButtonElement>('btn-registrar-decision')?.disabled).toBe(true);

    const casilla = porTestid<HTMLInputElement>('chk-confirmo-codigo');
    if (!casilla) throw new Error('sin casilla');
    casilla.checked = true;
    casilla.dispatchEvent(new Event('change'));
    await refrescar();
    expect(porTestid<HTMLButtonElement>('btn-registrar-decision')?.disabled).toBe(false);
  });

  it('fuera de revisión solo permite devolver desde error_analisis', async () => {
    const { porTestid } = await montar({ ...CONTEXTO, estado: 'error_analisis', scoreVigenteId: null });
    expect(porTestid<HTMLButtonElement>('btn-devolver')?.disabled).toBe(false);
    expect(porTestid<HTMLButtonElement>('btn-aprobar')?.disabled).toBe(true);
    expect(porTestid<HTMLButtonElement>('btn-rechazar')?.disabled).toBe(true);
    expect(porTestid<HTMLButtonElement>('btn-duplicado')?.disabled).toBe(true);
  });
});
