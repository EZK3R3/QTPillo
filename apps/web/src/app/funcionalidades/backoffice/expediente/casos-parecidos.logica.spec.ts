import { TestBed } from '@angular/core/testing';
import CasosValidos from '@contratos/examples/casos_parecidos.v1.valido.json';
import type { CasosParecidosV1 } from '@contratos/generated/ts/casos_parecidos.v1';
import { vi } from 'vitest';

import { FuncionNoDisponible, TRANSPORTE_CONTRATO, type TransporteContrato } from '../../../compartido/clientes/rpc-contrato';
import { CasosParecidosService, ErrorContratoCasos } from '../servicios/casos-parecidos.service';
import { CasosParecidosComponent } from './casos-parecidos.component';
import {
  AVISO_CASOS_PARECIDOS,
  SUPRIMIDO_CASOS_PARECIDOS,
  origenCasosParecidos,
  presentarCasosParecidos,
  traducirErrorCasos,
} from './casos-parecidos.logica';

/** Casos parecidos (DA-91, RC-02): referencia del equipo, nunca evidencia; k, nivel y supresión a la vista. */

const CASOS = CasosValidos.value as CasosParecidosV1;
const SUPRIMIDA: CasosParecidosV1 = { ...CASOS, suprimido: true, motivo_supresion: 'casos_insuficientes', nivel: null, firma: null, casos: null, resultados: [], otros: 0 };

describe('presentarCasosParecidos', () => {
  it('«En N casos parecidos el equipo confirmó X en M», los demás grupos, otros y k', () => {
    const v = presentarCasosParecidos(CASOS);
    expect(v).toMatchObject({ suprimido: false, nivel: 1, principal: 'En 23 casos parecidos el equipo confirmó C.24 literal e en 17' });
    expect(v.detalle).toContain('hechos clave');
    expect(v.lineas).toEqual(['Rechazó (evidencia insuficiente): 5', 'Otros resultados: 1']);
    expect(v.k).toBe('Cada grupo publicado reúne al menos 5 casos (k = 5)');
  });

  it('sin aprobaciones publicadas: lo rechazado; sin grupos: lo dice', () => {
    const rechazo = presentarCasosParecidos({ ...CASOS, nivel: 3, resultados: [{ accion: 'rechazar', codigo: null, literal: null, categoria_motivo: 'no_es_infraccion', n: 9 }], otros: 0, casos: 9 });
    expect(rechazo.principal).toBe('En 9 casos parecidos el equipo rechazó 9 (no es una infracción)');
    expect(rechazo.detalle).toBe('Coincide el código');
    expect(rechazo.lineas).toEqual([]);
    const sinMotivo = presentarCasosParecidos({ ...CASOS, nivel: 2, resultados: [{ accion: 'rechazar', codigo: null, literal: null, categoria_motivo: null, n: 6 }, { accion: 'rechazar', codigo: null, literal: null, categoria_motivo: null, n: 5 }], otros: 0, casos: 11 });
    expect(sinMotivo.principal).toBe('En 11 casos parecidos el equipo rechazó 6');
    expect(sinMotivo.lineas).toEqual(['Rechazó: 5']);
    const sinGrupos = presentarCasosParecidos({ ...CASOS, resultados: [], otros: 7, casos: 7 });
    expect(sinGrupos.principal).toBe('En 7 casos parecidos el equipo no reunió 5 decisiones iguales');
    expect(sinGrupos.lineas).toEqual(['Otros resultados: 7']);
  });

  it('suprimida: «Aún no hay suficientes casos parecidos», con el motivo y k', () => {
    const v = presentarCasosParecidos(SUPRIMIDA);
    expect(v).toMatchObject({ suprimido: true, nivel: null, principal: SUPRIMIDO_CASOS_PARECIDOS, lineas: [] });
    expect(v.detalle).toContain('5 casos');
    expect(presentarCasosParecidos({ ...SUPRIMIDA, motivo_supresion: 'sin_propuesta' }).detalle).toContain('propuesta con código');
  });

  it('origen de la corrida más reciente y errores CP-*', () => {
    expect(origenCasosParecidos([])).toBe('real');
    expect(origenCasosParecidos([{ version: 1, origenDato: 'real' }, { version: 2, origenDato: 'simulado' }])).toBe('simulado');
    expect(traducirErrorCasos(new ErrorContratoCasos())).toBe('CP-CONTRATO');
    expect(traducirErrorCasos(new FuncionNoDisponible('casos_parecidos'))).toBe('CP-NO-DISPONIBLE');
    expect(traducirErrorCasos({ code: 'P0001', message: 'casos_parecidos_no_autorizado: solo personal' })).toBe('CP-ROL');
    expect(traducirErrorCasos({ code: '42501' })).toBe('CP-ROL');
    expect(traducirErrorCasos(new TypeError('Failed to fetch'))).toBe('CP-RED');
    expect(traducirErrorCasos(null)).toBe('CP-SERVIDOR');
  });
});

describe('CasosParecidosComponent y su servicio', () => {
  function montar(respuesta: () => unknown, disponible = true) {
    const llamadas: unknown[] = [];
    const transporte: TransporteContrato = {
      disponible,
      llamar: async (funcion, args) => {
        llamadas.push([funcion, args]);
        const r = respuesta();
        if (r instanceof Error) throw r;
        return r;
      },
    };
    TestBed.configureTestingModule({ providers: [{ provide: TRANSPORTE_CONTRATO, useValue: transporte }] });
    const fixture = TestBed.createComponent(CasosParecidosComponent);
    fixture.componentRef.setInput('reporteId', 'r1');
    const raiz = fixture.nativeElement as HTMLElement;
    /** Espera a que la lectura termine (el validador de esquemas llega con import()). */
    const listo = () =>
      vi.waitFor(async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        expect(raiz.querySelector('[data-testid="casos-parecidos-cargando"]')).toBeNull();
      });
    return { fixture, raiz, llamadas, listo };
  }

  it('lee una vez con el reporte y el origen, y pinta la referencia con nivel y aviso', async () => {
    const { raiz, llamadas, listo } = montar(() => CASOS);
    await listo();
    expect(llamadas).toEqual([['casos_parecidos', { p_reporte_id: 'r1', p_origen: 'real' }]]);
    expect(raiz.getAttribute('data-testid')).toBe('afirmacion-casos-parecidos');
    expect(raiz.dataset['nivel']).toBe('1');
    expect(raiz.dataset['suprimido']).toBe('false');
    expect(raiz.textContent).toContain('Antecedentes del equipo · no es evidencia');
    expect(raiz.querySelector('[data-testid="casos-parecidos-principal"]')?.textContent).toContain('confirmó C.24 literal e en 17');
    expect(raiz.querySelector('[data-testid="casos-parecidos-aviso"]')?.textContent).toBe(AVISO_CASOS_PARECIDOS);
    expect(raiz.querySelector('[data-testid="casos-parecidos-k"]')?.textContent).toContain('k = 5');
  });

  it('suprimida, fuera de contrato, de otro origen o sin la función', async () => {
    let caso = montar(() => SUPRIMIDA);
    await caso.listo();
    expect(caso.raiz.dataset['suprimido']).toBe('true');
    expect(caso.raiz.textContent).toContain(SUPRIMIDO_CASOS_PARECIDOS);
    expect(caso.raiz.querySelector('[data-testid="casos-parecidos-aviso"]')).toBeNull();
    TestBed.resetTestingModule();
    caso = montar(() => ({ ...CASOS, placa: 'ABC123' }));
    await caso.listo();
    expect(caso.raiz.querySelector('[data-testid="casos-parecidos-error"]')?.textContent).toContain('CP-CONTRATO');
    TestBed.resetTestingModule();
    caso = montar(() => ({ ...CASOS, origen: 'simulado' }));
    await caso.listo();
    expect(caso.raiz.querySelector('[data-testid="casos-parecidos-error"]')?.textContent).toContain('CP-CONTRATO');
    TestBed.resetTestingModule();
    caso = montar(() => CASOS, false);
    await caso.listo();
    expect(caso.llamadas).toEqual([]);
    expect(caso.raiz.querySelector('[data-testid="casos-parecidos-no-disponible"]')).not.toBeNull();
    expect(TestBed.inject(CasosParecidosService).disponible).toBe(false);
  });
});
