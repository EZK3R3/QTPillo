import { TestBed } from '@angular/core/testing';
import type { DecisionRegistradaV1 } from '@contratos/generated/ts/decision_registrada.v1';

import { ChainTimelineComponent, estadoPunto, type EventoCustodiaVista, type IntegridadCadena } from './chain-timeline.component';

/**
 * E10.2 / A4 — `ChainTimeline`: cada evento dice «firmado» o «sin firma» (la firma se lee de la base), el resumen
 * no llama «pendiente» a una cadena sin firmas, y la respuesta inmediata de la API (`decision_registrada.v1`)
 * se muestra aparte hasta que la recarga trae el mismo evento desde `custodia_eventos`.
 */

const EVENTO_1: EventoCustodiaVista = { secuencia: 1, accion: 'reporte_creado', actorTipo: 'ciudadano', ocurridoEn: '2026-09-14T14:00:00Z', hash: 'b'.repeat(64), firmado: false };
const EVENTO_2: EventoCustodiaVista = { secuencia: 2, accion: 'score_calculado', actorTipo: 'sistema', ocurridoEn: '2026-09-14T14:05:00Z', hash: 'c'.repeat(64), firmado: false };
const EVENTOS: readonly EventoCustodiaVista[] = [EVENTO_1, EVENTO_2];

const INTEGRA: IntegridadCadena = { integra: true, eventos: 2, primeraRuptura: null, hashCabeza: 'c'.repeat(64) };

function registrada(parcial: Partial<DecisionRegistradaV1> = {}): DecisionRegistradaV1 {
  return {
    decision_id: '99999999-9999-4999-8999-999999999999',
    reporte_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    accion: 'rechazar',
    estado_reporte: 'rechazado',
    creado_en: '2026-09-14T15:00:00Z',
    custodia: { evento_id: 41, secuencia: 3, hash: 'd'.repeat(64) },
    firma: { estado: 'firmada', motivo: null, clave_firma_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', huella: 'ab'.repeat(16) },
    sello: { estado: 'pendiente', sello_id: null, proveedor: 'opentimestamps', enviado_a_calendario: false },
    ...parcial,
  };
}

async function pintar(entradas: { eventos: readonly EventoCustodiaVista[]; integridad?: IntegridadCadena | null; inmediata?: DecisionRegistradaV1 | null }) {
  const fixture = TestBed.createComponent(ChainTimelineComponent);
  fixture.componentRef.setInput('eventos', entradas.eventos);
  fixture.componentRef.setInput('integridad', entradas.integridad ?? null);
  fixture.componentRef.setInput('inmediata', entradas.inmediata ?? null);
  fixture.detectChanges();
  await fixture.whenStable();
  const raiz = fixture.nativeElement as HTMLElement;
  return {
    fixture,
    raiz,
    porTestid: (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`),
    todos: (id: string) => [...raiz.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)],
  };
}

describe('ChainTimelineComponent', () => {
  it('marca cada evento como firmado o «sin firma» y el resumen dice «Sin firma» cuando ninguno lo está', async () => {
    const { porTestid, todos } = await pintar({ eventos: EVENTOS, integridad: INTEGRA });
    expect(todos('evento-custodia')).toHaveLength(2);
    expect(todos('evento-sin-firma').map((e) => e.textContent?.trim())).toEqual(['sin firma', 'sin firma']);
    expect(todos('evento-firmado')).toHaveLength(0);
    expect(porTestid('cadena-firma')?.textContent).toContain('Sin firma');
    expect(porTestid('cadena-firma')?.textContent).not.toContain('Pendiente');
    expect(porTestid('cadena-integra')).not.toBeNull();
  });

  it('con eventos firmados cuenta «n de m» y solo los no firmados dicen «sin firma»', async () => {
    const { porTestid, todos } = await pintar({ eventos: [{ ...EVENTO_1, firmado: true }, EVENTO_2], integridad: INTEGRA });
    expect(porTestid('cadena-firma')?.textContent?.trim()).toBe('1 de 2 eventos firmados');
    expect(todos('evento-firmado')).toHaveLength(1);
    expect(todos('evento-sin-firma')).toHaveLength(1);
  });

  it('sin eventos el resumen de firma queda «Pendiente» y no hay lista', async () => {
    const { porTestid, raiz } = await pintar({ eventos: [] });
    expect(porTestid('cadena-firma')?.textContent?.trim()).toBe('Pendiente');
    expect(porTestid('cadena-sin-verificar')).not.toBeNull();
    expect(raiz.textContent).toContain('La cadena todavía no tiene eventos visibles.');
  });

  it('muestra la decisión registrada por la API como confirmación inmediata con firma y sello, aparte de la cadena', async () => {
    const { porTestid, todos } = await pintar({ eventos: EVENTOS, integridad: INTEGRA, inmediata: registrada() });
    const inmediato = porTestid('evento-custodia-inmediato');
    expect(inmediato).not.toBeNull();
    expect(inmediato?.textContent).toContain('#3');
    expect(inmediato?.textContent).toContain('Decisión registrada');
    expect(inmediato?.textContent).toContain('confirmación inmediata de la API');
    expect(porTestid('inmediato-firma')?.textContent?.trim()).toBe('Firmada');
    expect(porTestid('inmediato-sello')?.textContent?.trim()).toBe('Sello de tiempo solicitado');
    expect(inmediato?.dataset['estado']).toBe('sin-verificar');
    expect(todos('evento-custodia')).toHaveLength(2);
  });

  it('firma pendiente y sello no solicitado se muestran tal cual', async () => {
    const { porTestid } = await pintar({
      eventos: EVENTOS,
      inmediata: registrada({
        firma: { estado: 'pendiente', motivo: 'clave_no_registrada', clave_firma_id: null, huella: null },
        sello: { estado: 'no_solicitado', sello_id: null, proveedor: null, enviado_a_calendario: false },
      }),
    });
    expect(porTestid('inmediato-firma')?.textContent?.trim()).toBe('Firma pendiente');
    expect(porTestid('inmediato-sello')?.textContent?.trim()).toBe('Sello de tiempo no solicitado');
  });

  it('cuando la recarga trae el mismo evento (misma secuencia o hash) la confirmación inmediata desaparece: la base es la fuente', async () => {
    const decision = registrada();
    const desdeLaBase: EventoCustodiaVista = { secuencia: 3, accion: 'decision_registrada', actorTipo: 'validador', ocurridoEn: '2026-09-14T15:00:00Z', hash: 'd'.repeat(64), firmado: true };
    const { porTestid, todos } = await pintar({ eventos: [...EVENTOS, desdeLaBase], integridad: { ...INTEGRA, eventos: 3 }, inmediata: decision });
    expect(porTestid('evento-custodia-inmediato')).toBeNull();
    expect(todos('evento-custodia')).toHaveLength(3);
    expect(todos('evento-firmado')).toHaveLength(1);

    TestBed.resetTestingModule();
    const porHash = await pintar({ eventos: [...EVENTOS, { ...desdeLaBase, secuencia: 9 }], inmediata: decision });
    expect(porHash.porTestid('evento-custodia-inmediato')).toBeNull();
  });

  it('estadoPunto: verde antes de la ruptura, rojo desde ella, neutro sin verificación', () => {
    expect(estadoPunto(1, null)).toBe('sin-verificar');
    expect(estadoPunto(1, INTEGRA)).toBe('integro');
    const rota: IntegridadCadena = { integra: false, eventos: 3, primeraRuptura: 2, hashCabeza: null };
    expect(estadoPunto(1, rota)).toBe('integro');
    expect(estadoPunto(2, rota)).toBe('roto');
    expect(estadoPunto(3, rota)).toBe('roto');
  });
});
