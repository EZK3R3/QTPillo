import { Dialog } from '@angular/cdk/dialog';
import { TestBed } from '@angular/core/testing';
import PreferenciaValida from '@contratos/examples/preferencia_entrenamiento.v1.valido.json';
import type { PreferenciaEntrenamientoV1 } from '@contratos/generated/ts/preferencia_entrenamiento.v1';
import { of } from 'rxjs';
import { vi } from 'vitest';

import { FuncionNoDisponible, TRANSPORTE_CONTRATO, type FuncionContrato, type TransporteContrato } from '../../compartido/clientes/rpc-contrato';
import { DATOS_EXCLUIR_FOTOS, presentarPreferencia, traducirErrorEntrenamiento } from './entrenamiento.logica';
import { ErrorContratoEntrenamiento } from './entrenamiento.service';
import { PreferenciaEntrenamientoComponent } from './preferencia-entrenamiento.component';

/** RD-05: excluir las fotos de un reporte del entrenamiento desde /mis-reportes/:id, con confirmación irreversible. */

const REPORTE = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';
const EXCLUIDA = PreferenciaValida.value as PreferenciaEntrenamientoV1;
const INCLUIDA: PreferenciaEntrenamientoV1 = { ...EXCLUIDA, fotos_excluidas: false, excluidas_en: null, via: null, fotos_en_entrenamiento: true, retiro_fotos: 'no_aplica' };

describe('presentarPreferencia y errores ENT-*', () => {
  it('incluida: ofrece excluir; excluida: cuándo, por dónde y el retiro', () => {
    expect(presentarPreferencia(INCLUIDA)).toMatchObject({ excluidas: false, titulo: expect.stringContaining('ayudan a entrenar') });
    const pendiente = presentarPreferencia(EXCLUIDA);
    expect(pendiente.excluidas).toBe(true);
    expect(pendiente.detalle).toMatch(/^Lo elegiste desde Mis reportes, el .+\. No se usan para entrenar ni mejorar el sistema\. Ya estaban/);
    expect(presentarPreferencia({ ...EXCLUIDA, via: 'captura', retiro_fotos: 'completado' }).detalle).toContain('al reportar');
    expect(presentarPreferencia({ ...EXCLUIDA, via: 'captura', retiro_fotos: 'completado' }).detalle).toContain('Ya las retiramos');
    expect(presentarPreferencia({ ...EXCLUIDA, via: null, excluidas_en: null, retiro_fotos: 'no_aplica' }).detalle).toBe('No se usan para entrenar ni mejorar el sistema.');
    expect(DATOS_EXCLUIR_FOTOS.aviso).toBe('No se puede deshacer.');
  });

  it('códigos estables', () => {
    expect(traducirErrorEntrenamiento({ code: '42501', message: 'exclusion_no_autorizada: solo el autor' }).codigo).toBe('ENT-AUTOR');
    expect(traducirErrorEntrenamiento(new ErrorContratoEntrenamiento()).codigo).toBe('ENT-CONTRATO');
    expect(traducirErrorEntrenamiento(new FuncionNoDisponible('preferencia_entrenamiento')).codigo).toBe('ENT-NO-DISPONIBLE');
    expect(traducirErrorEntrenamiento(new TypeError('Failed to fetch')).codigo).toBe('ENT-RED');
    expect(traducirErrorEntrenamiento(null)).toMatchObject({ codigo: 'ENT-SERVIDOR', mensaje: expect.stringContaining('más tarde') });
  });
});

describe('PreferenciaEntrenamientoComponent', () => {
  function montar(opciones: { disponible?: boolean; confirma?: boolean; respuestas?: Partial<Record<FuncionContrato, () => unknown>> } = {}) {
    const llamadas: FuncionContrato[] = [];
    const transporte: TransporteContrato = {
      disponible: opciones.disponible ?? true,
      llamar: async (funcion, args) => {
        llamadas.push(funcion);
        expect(args).toEqual({ p_reporte_id: REPORTE });
        const r = (opciones.respuestas?.[funcion] ?? (() => INCLUIDA))();
        if (r instanceof Error || (r && typeof r === 'object' && 'code' in r)) throw r;
        return r;
      },
    };
    const dialog = { open: vi.fn(() => ({ closed: of(opciones.confirma ?? true) })), openDialogs: [] as unknown[] };
    TestBed.configureTestingModule({ providers: [{ provide: TRANSPORTE_CONTRATO, useValue: transporte }, { provide: Dialog, useValue: dialog }] });
    const fixture = TestBed.createComponent(PreferenciaEntrenamientoComponent);
    fixture.componentRef.setInput('reporteId', REPORTE);
    const el = fixture.nativeElement as HTMLElement;
    const q = (id: string) => el.querySelector<HTMLElement>(`[data-testid="${id}"]`);
    const hasta = (afirmar: () => void) =>
      vi.waitFor(async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        afirmar();
      });
    return { fixture, el, q, hasta, llamadas, dialog };
  }

  it('lee la preferencia sin escribir y, tras confirmar, excluye y muestra el estado sin botón', async () => {
    const m = montar({ respuestas: { excluir_reporte_entrenamiento: () => EXCLUIDA } });
    await m.hasta(() => expect(m.q('estado-exclusion-entrenamiento')?.dataset['excluidas']).toBe('false'));
    expect(m.llamadas).toEqual(['preferencia_entrenamiento']);
    m.q('btn-excluir-fotos-entrenamiento')?.click();
    await m.hasta(() => expect(m.q('estado-exclusion-entrenamiento')?.dataset['excluidas']).toBe('true'));
    expect(m.dialog.open).toHaveBeenCalledTimes(1);
    expect(m.llamadas).toEqual(['preferencia_entrenamiento', 'excluir_reporte_entrenamiento']);
    expect(m.q('btn-excluir-fotos-entrenamiento')).toBeNull();
  });

  it('sin confirmar no llama a la exclusión', async () => {
    const m = montar({ confirma: false });
    await m.hasta(() => expect(m.q('btn-excluir-fotos-entrenamiento')).not.toBeNull());
    m.q('btn-excluir-fotos-entrenamiento')?.click();
    await m.hasta(() => expect(m.dialog.open).toHaveBeenCalledTimes(1));
    expect(m.llamadas).toEqual(['preferencia_entrenamiento']);
  });

  it('error de la base con su ENT-*, respuesta fuera de contrato y sin la función', async () => {
    let m = montar({ respuestas: { excluir_reporte_entrenamiento: () => ({ code: '42501', message: 'exclusion_no_autorizada: x' }) } });
    await m.hasta(() => expect(m.q('btn-excluir-fotos-entrenamiento')).not.toBeNull());
    m.q('btn-excluir-fotos-entrenamiento')?.click();
    await m.hasta(() => expect(m.q('entrenamiento-error')?.textContent).toContain('ENT-AUTOR'));
    TestBed.resetTestingModule();
    m = montar({ respuestas: { preferencia_entrenamiento: () => ({ ...INCLUIDA, reporte_id: '00000000-0000-4000-8000-000000000000' }) } });
    await m.hasta(() => expect(m.q('entrenamiento-error')?.textContent).toContain('ENT-CONTRATO'));
    TestBed.resetTestingModule();
    m = montar({ disponible: false });
    m.fixture.detectChanges();
    await m.fixture.whenStable();
    expect(m.q('preferencia-entrenamiento')).toBeNull();
    expect(m.llamadas).toEqual([]);
  });
});
