import { Dialog } from '@angular/cdk/dialog';
import { TestBed } from '@angular/core/testing';
import type { DecisionRegistradaV1 } from '@contratos/generated/ts/decision_registrada.v1';
import { of, type Observable } from 'rxjs';
import { vi } from 'vitest';

import { MENSAJE_FALTAN_OBLIGATORIOS } from '../../compartido/ui/boton.component';
import { AVISO_SIN_FIRMA, DecisionComponent, type DecisionRegistradaEvento } from './decision.component';
import { ErrorDecisionRegistrada, type ContextoDecision } from './decision.logica';
import { HojaDecisionComponent, type DatosHojaDecision } from './decision/hoja-decision.component';
import type { ResultadoDecision, ViaDecision } from './decision/puerto-decision';
import { DecisionService } from './servicios/decision.service';

/**
 * E8c / E10.2 — `qx-decision`: cuatro acciones del mismo peso, validación previa a la red, confirmación explícita
 * y resultado según el puerto: con `insert` la decisión se anuncia «sin firma» (`aviso-sin-firma`); con `api`
 * muestra `firma.estado` y `sello.estado`; un `DEC-SOLO-API` (INSERT revocado) se lee tal cual. Servicio y
 * diálogo simulados (el diálogo confirma siempre).
 */

const CONTEXTO: ContextoDecision = {
  reporteId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  estado: 'en_revision',
  scoreVigenteId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  esPropio: false,
};

const SIN_FIRMA: ResultadoDecision = { via: 'insert', firma: 'sin_firma', sello: 'sin_sello', registrada: null };

function registradaApi(): DecisionRegistradaV1 {
  return {
    decision_id: '99999999-9999-4999-8999-999999999999',
    reporte_id: CONTEXTO.reporteId,
    accion: 'rechazar',
    estado_reporte: 'rechazado',
    creado_en: '2026-09-15T10:00:01Z',
    custodia: { evento_id: 41, secuencia: 7, hash: 'f'.repeat(64) },
    firma: { estado: 'firmada', motivo: null, clave_firma_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', huella: 'ab'.repeat(16) },
    sello: { estado: 'pendiente', sello_id: null, proveedor: 'opentimestamps', enviado_a_calendario: false },
  };
}

const FIRMADA: ResultadoDecision = { via: 'api', firma: 'firmada', sello: 'pendiente', registrada: registradaApi() };

async function montar(contexto: ContextoDecision = CONTEXTO, opciones: { via?: ViaDecision; registrar?: () => Promise<ResultadoDecision> } = {}) {
  const servicio = {
    via: opciones.via ?? 'insert',
    catalogo: vi.fn(async () => [
      { codigo: 'C.02', descripcion: 'Estacionar en sitios prohibidos', verificado: true, literales: [{ literal: 'a', descripcion: 'Sobre andenes', verificado: true }] },
    ]),
    buscarPorExpediente: vi.fn(async () => null),
    registrar: vi.fn(opciones.registrar ?? (async () => SIN_FIRMA)),
  };
  const dialog = { open: vi.fn<(componente?: unknown, opciones?: unknown) => { closed: Observable<unknown> }>(() => ({ closed: of(true) })), openDialogs: [] as unknown[] };
  TestBed.configureTestingModule({
    providers: [
      { provide: DecisionService, useValue: servicio },
      { provide: Dialog, useValue: dialog },
    ],
  });
  const fixture = TestBed.createComponent(DecisionComponent);
  fixture.componentRef.setInput('contexto', contexto);
  const registradas: DecisionRegistradaEvento[] = [];
  fixture.componentInstance.registrada.subscribe((e) => registradas.push(e));
  fixture.detectChanges();
  await fixture.whenStable();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = <T extends HTMLElement>(id: string) => raiz.querySelector<T>(`[data-testid="${id}"]`);
  const refrescar = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  /** Rechazar con categoría y motivo válidos, y pulsar «Registrar decisión» (el diálogo simulado confirma). */
  const rechazar = async () => {
    porTestid<HTMLButtonElement>('btn-rechazar')?.click();
    await refrescar();
    const categoria = porTestid<HTMLSelectElement>('select-categoria');
    const motivo = porTestid<HTMLTextAreaElement>('input-motivo');
    if (!categoria || !motivo) throw new Error('formulario incompleto');
    categoria.value = 'no_es_infraccion';
    categoria.dispatchEvent(new Event('change'));
    motivo.value = 'No hay vehículo en la zona señalada por el ciudadano.';
    motivo.dispatchEvent(new Event('input'));
    await refrescar();
    porTestid<HTMLButtonElement>('btn-registrar-decision')?.click();
    await refrescar();
    await vi.waitFor(() => expect(servicio.registrar).toHaveBeenCalledTimes(1));
    await refrescar();
  };
  return { fixture, raiz, porTestid, refrescar, servicio, dialog, registradas, rechazar };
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

  it('sin score vigente en revisión: rechazar ofrece las dos categorías y habilita el registro', async () => {
    const { porTestid, refrescar } = await montar({ ...CONTEXTO, scoreVigenteId: null });

    // Aprobar sigue bloqueado por la ausencia de score.
    porTestid<HTMLButtonElement>('btn-aprobar')?.click();
    await refrescar();
    expect(porTestid('decision-pendientes')?.textContent).toContain('score');

    porTestid<HTMLButtonElement>('btn-rechazar')?.click();
    await refrescar();
    const categoria = porTestid<HTMLSelectElement>('select-categoria');
    if (!categoria) throw new Error('sin select de categoría');
    expect([...categoria.options].map((o) => o.value)).toEqual(['', 'evidencia_insuficiente', 'otro']);

    const registrar = () => porTestid<HTMLButtonElement>('btn-registrar-decision');
    expect(registrar()?.disabled).toBe(true);

    categoria.value = 'evidencia_insuficiente';
    categoria.dispatchEvent(new Event('change'));
    const motivo = porTestid<HTMLTextAreaElement>('input-motivo');
    if (!motivo) throw new Error('sin motivo');
    motivo.value = 'El análisis no produjo una evaluación; no se puede verificar el hecho.';
    motivo.dispatchEvent(new Event('input'));
    await refrescar();
    expect(registrar()?.disabled).toBe(false);
  });

  it('muestra «Faltan campos obligatorios» cuando falta un dato de la decisión', async () => {
    const { porTestid, refrescar } = await montar();
    porTestid<HTMLButtonElement>('btn-rechazar')?.click();
    await refrescar();
    const categoria = porTestid<HTMLSelectElement>('select-categoria');
    if (!categoria) throw new Error('sin categoría');
    categoria.value = 'no_es_infraccion';
    categoria.dispatchEvent(new Event('change'));
    await refrescar();

    expect(porTestid<HTMLButtonElement>('btn-registrar-decision')?.disabled).toBe(true);
    expect(porTestid('btn-registrar-decision-motivo')?.textContent).toBe(MENSAJE_FALTAN_OBLIGATORIOS);
  });

  it('no muestra el mensaje cuando el bloqueo no es por datos obligatorios (sin score vigente)', async () => {
    const { porTestid, refrescar } = await montar({ ...CONTEXTO, scoreVigenteId: null });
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
    const casilla = porTestid<HTMLInputElement>('chk-confirmo-codigo');
    if (!casilla) throw new Error('sin casilla');
    casilla.checked = true;
    casilla.dispatchEvent(new Event('change'));
    motivo.value = 'Vehículo sobre el andén con placa legible.';
    motivo.dispatchEvent(new Event('input'));
    await refrescar();

    expect(porTestid<HTMLButtonElement>('btn-registrar-decision')?.disabled).toBe(true);
    expect(porTestid('decision-pendientes')?.textContent).toContain('score');
    expect(porTestid('btn-registrar-decision-motivo')).toBeNull();
  });

  it('el mensaje desaparece al completar los datos', async () => {
    const { porTestid, refrescar } = await montar();
    porTestid<HTMLButtonElement>('btn-rechazar')?.click();
    await refrescar();
    expect(porTestid('btn-registrar-decision-motivo')).not.toBeNull();

    const categoria = porTestid<HTMLSelectElement>('select-categoria');
    const motivo = porTestid<HTMLTextAreaElement>('input-motivo');
    if (!categoria || !motivo) throw new Error('formulario incompleto');
    categoria.value = 'no_es_infraccion';
    categoria.dispatchEvent(new Event('change'));
    motivo.value = 'No hay vehículo en la zona señalada por el ciudadano.';
    motivo.dispatchEvent(new Event('input'));
    await refrescar();

    expect(porTestid<HTMLButtonElement>('btn-registrar-decision')?.disabled).toBe(false);
    expect(porTestid('btn-registrar-decision-motivo')).toBeNull();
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

  it('en error_analisis no propio las tres acciones bloqueadas explican el estado y ofrecen «Devolver»', async () => {
    const { porTestid } = await montar({ ...CONTEXTO, estado: 'error_analisis', scoreVigenteId: null });

    expect(porTestid<HTMLButtonElement>('btn-devolver')?.disabled).toBe(false);
    for (const id of ['btn-aprobar', 'btn-rechazar', 'btn-duplicado']) {
      expect(porTestid<HTMLButtonElement>(id)?.disabled).toBe(true);
      const motivo = porTestid<HTMLElement>(`${id}-motivo`);
      expect(motivo?.textContent).toContain('Error de análisis');
      expect(motivo?.textContent).toContain('Puedes «Devolver».');
      expect(porTestid<HTMLButtonElement>(id)?.getAttribute('aria-describedby')).toBe(motivo?.id);
    }
    expect(porTestid('btn-devolver-motivo')).toBeNull();
  });

  it('en un estado sin acciones cada acción nombra el estado real y ninguna inventa una alternativa', async () => {
    const { porTestid } = await montar({ ...CONTEXTO, estado: 'aprobado', scoreVigenteId: null });

    for (const id of ['btn-aprobar', 'btn-rechazar', 'btn-devolver', 'btn-duplicado']) {
      expect(porTestid<HTMLButtonElement>(id)?.disabled).toBe(true);
      const texto = porTestid(`${id}-motivo`)?.textContent ?? '';
      expect(texto).toContain('Aprobado');
      expect(texto).not.toContain('Puedes «Devolver».');
    }
    expect(porTestid('decision-no-disponible')).not.toBeNull();
  });

  it('reporte propio en revisión: las cuatro acciones explican autoría y conserva el aviso general', async () => {
    const { porTestid } = await montar({ ...CONTEXTO, esPropio: true });

    expect(porTestid('aviso-reporte-propio')).not.toBeNull();
    expect(porTestid('decision-no-disponible')).toBeNull();
    for (const id of ['btn-aprobar', 'btn-rechazar', 'btn-devolver', 'btn-duplicado']) {
      expect(porTestid<HTMLButtonElement>(id)?.disabled).toBe(true);
      expect(porTestid(`${id}-motivo`)?.textContent).toContain('No puedes decidir sobre un reporte que tú mismo creaste.');
    }
  });

  it('reporte propio en error_analisis: Aprobar reúne estado y autoría en orden y Devolver solo autoría', async () => {
    const { porTestid } = await montar({ ...CONTEXTO, estado: 'error_analisis', scoreVigenteId: null, esPropio: true });

    const autoria = 'No puedes decidir sobre un reporte que tú mismo creaste.';
    const aprobar = porTestid('btn-aprobar-motivo')?.textContent ?? '';
    expect(aprobar).toContain('Error de análisis');
    expect(aprobar).toContain(autoria);
    expect(aprobar.indexOf('Error de análisis')).toBeLessThan(aprobar.indexOf(autoria));

    const devolver = porTestid('btn-devolver-motivo')?.textContent ?? '';
    expect(devolver).toContain(autoria);
    expect(devolver).not.toContain('Error de análisis');
    expect(devolver).not.toContain('Puedes «Devolver».');

    for (const id of ['btn-aprobar', 'btn-rechazar', 'btn-devolver', 'btn-duplicado']) {
      expect(porTestid<HTMLButtonElement>(id)?.disabled).toBe(true);
    }
  });

  it('acciones habilitadas y envío en curso no muestran motivo de negocio', async () => {
    const { porTestid, rechazar } = await montar(CONTEXTO, { registrar: () => new Promise<ResultadoDecision>(() => undefined) });

    for (const id of ['btn-aprobar', 'btn-rechazar', 'btn-devolver', 'btn-duplicado']) {
      expect(porTestid<HTMLButtonElement>(id)?.disabled).toBe(false);
      expect(porTestid(`${id}-motivo`)).toBeNull();
    }

    await rechazar();
    for (const id of ['btn-aprobar', 'btn-rechazar', 'btn-devolver', 'btn-duplicado']) {
      expect(porTestid(`${id}-motivo`)).toBeNull();
      expect(porTestid<HTMLButtonElement>(id)?.getAttribute('aria-describedby')).toBeNull();
    }
  });

  it('camino insert: confirma avisando «sin firma», registra la fila de construirInsert y muestra aviso-sin-firma; emite el resultado', async () => {
    const { porTestid, servicio, dialog, registradas, rechazar } = await montar();
    await rechazar();

    expect(dialog.open).toHaveBeenCalledTimes(1);
    const datosDialogo = (dialog.open.mock.calls[0] as unknown[])[1] as { data: { aviso: string } };
    expect(datosDialogo.data.aviso).toContain('sin firma');
    expect(servicio.registrar).toHaveBeenCalledWith({
      reporte_id: CONTEXTO.reporteId,
      accion: 'rechazar',
      motivo: 'No hay vehículo en la zona señalada por el ciudadano.',
      score_id: CONTEXTO.scoreVigenteId,
      categoria_motivo: 'no_es_infraccion',
    });
    expect(porTestid('decision-resultado')?.textContent).toContain('quedó en la cadena de custodia');
    expect(porTestid('aviso-sin-firma')?.textContent).toContain(AVISO_SIN_FIRMA);
    expect(porTestid('decision-firma')).toBeNull();
    expect(porTestid('decision-sello')).toBeNull();
    expect(registradas).toEqual([{ accion: 'rechazar', resultado: SIN_FIRMA }]);
    expect(porTestid('formulario-decision')).toBeNull();
  });

  it('camino api: muestra firma.estado y sello.estado de decision_registrada.v1 y no avisa «sin firma»', async () => {
    const { porTestid, dialog, registradas, rechazar } = await montar(CONTEXTO, { via: 'api', registrar: async () => FIRMADA });
    await rechazar();

    const datosDialogo = (dialog.open.mock.calls[0] as unknown[])[1] as { data: { aviso: string } };
    expect(datosDialogo.data.aviso).toContain('firmada');
    expect(porTestid('decision-firma')?.textContent?.trim()).toBe('Firmada');
    expect(porTestid('decision-sello')?.textContent?.trim()).toBe('Sello de tiempo solicitado');
    expect(porTestid('aviso-sin-firma')).toBeNull();
    expect(registradas[0]?.resultado.registrada?.custodia.secuencia).toBe(7);
  });

  it('camino api con firma pendiente y sello no solicitado lo dice tal cual', async () => {
    const pendiente: ResultadoDecision = { via: 'api', firma: 'pendiente', sello: 'no_solicitado', registrada: registradaApi() };
    const { porTestid, rechazar } = await montar(CONTEXTO, { via: 'api', registrar: async () => pendiente });
    await rechazar();
    expect(porTestid('decision-firma')?.textContent?.trim()).toBe('Firma pendiente');
    expect(porTestid('decision-sello')?.textContent?.trim()).toBe('Sello de tiempo no solicitado');
  });

  it('DEC-SOLO-API (INSERT revocado) se muestra con su mensaje y no emite registrada', async () => {
    const { porTestid, registradas, rechazar } = await montar(CONTEXTO, {
      registrar: async () => {
        throw new ErrorDecisionRegistrada('DEC-SOLO-API', 'Este entorno registra decisiones solo por la API de custodia. Pide a administración activar el adaptador api.');
      },
    });
    await rechazar();
    const resultado = porTestid('decision-resultado');
    expect(resultado?.getAttribute('data-tono')).toBe('danger');
    expect(resultado?.textContent).toContain('No se pudo registrar de forma segura');
    expect(resultado?.textContent).toContain('DEC-SOLO-API');
    expect(porTestid('aviso-sin-firma')).toBeNull();
    expect(registradas).toEqual([]);
    expect(porTestid('formulario-decision')).not.toBeNull();
  });

  describe('barra compacta y hoja móvil (DA-87)', () => {
    it('avisos como chips cortos en la fila: «Regla sin cotejar» con su explicación completa en el globo', async () => {
      const { fixture, porTestid, refrescar, raiz } = await montar();
      fixture.componentRef.setInput('reglaSinCotejar', true);
      await refrescar();
      const chip = porTestid('aviso-regla-sin-cotejar');
      expect(chip?.closest('.cabecera')).not.toBeNull();
      expect(chip?.textContent).toContain('Regla sin cotejar');
      const globo = raiz.querySelector<HTMLElement>(`#${chip?.getAttribute('aria-describedby') ?? ''}`);
      expect(globo?.getAttribute('role')).toBe('tooltip');
      expect(globo?.textContent).toContain('coteja la norma antes de aprobar');
      // Al preparar «Aprobar» la nota completa vuelve dentro del formulario.
      porTestid<HTMLButtonElement>('btn-aprobar')?.click();
      await refrescar();
      expect(porTestid('nota-regla-sin-cotejar')?.textContent).toContain('Ninguna sanción automática');
      expect(porTestid('aviso-regla-sin-cotejar')).not.toBeNull();
    });

    it('«Decidir» abre la hoja con las cuatro acciones y elegir una prepara el formulario en la barra', async () => {
      const { porTestid, refrescar, dialog } = await montar();
      dialog.open.mockReturnValueOnce({ closed: of('rechazar') });
      porTestid<HTMLButtonElement>('btn-decidir-movil')?.click();
      await refrescar();
      await vi.waitFor(() => expect(dialog.open).toHaveBeenCalledTimes(1));
      const [componente, opciones] = dialog.open.mock.calls[0] as unknown as [unknown, { data: DatosHojaDecision; positionStrategy?: unknown; ariaLabelledBy?: string }];
      expect(componente).toBe(HojaDecisionComponent);
      expect(opciones.data.acciones.map((a) => [a.accion, a.bloqueada])).toEqual([
        ['aprobar', false],
        ['rechazar', false],
        ['devolver', false],
        ['marcar_duplicado', false],
      ]);
      expect(opciones.positionStrategy).toBeTruthy();
      expect(opciones.ariaLabelledBy).toBe('qx-hoja-decision-titulo');
      await vi.waitFor(async () => {
        await refrescar();
        expect(porTestid('select-categoria')).not.toBeNull();
      });
      expect(porTestid('btn-decidir-movil')?.textContent).toContain('Cambiar acción');
    });

    it('cerrar la hoja sin elegir no prepara nada', async () => {
      const { porTestid, refrescar, dialog } = await montar();
      dialog.open.mockReturnValueOnce({ closed: of(undefined) });
      porTestid<HTMLButtonElement>('btn-decidir-movil')?.click();
      await refrescar();
      await new Promise((r) => setTimeout(r, 10));
      await refrescar();
      expect(porTestid('formulario-decision')).toBeNull();
    });

    it('sin acciones posibles «Decidir» queda bloqueado con su motivo y la hoja nunca se abre', async () => {
      const { porTestid, dialog } = await montar({ ...CONTEXTO, esPropio: true });
      expect(porTestid<HTMLButtonElement>('btn-decidir-movil')?.disabled).toBe(true);
      expect(porTestid('btn-decidir-movil-motivo')?.textContent).toContain('No puedes decidir sobre un reporte que tú mismo creaste.');
      expect(porTestid('aviso-reporte-propio')?.textContent).toContain('Reporte propio');
      expect(dialog.open).not.toHaveBeenCalled();
    });

    it('«Cancelar» cierra el formulario sin registrar nada', async () => {
      const { porTestid, refrescar, servicio } = await montar();
      porTestid<HTMLButtonElement>('btn-devolver')?.click();
      await refrescar();
      expect(porTestid('formulario-decision')).not.toBeNull();
      porTestid<HTMLButtonElement>('btn-cancelar-decision')?.click();
      await refrescar();
      expect(porTestid('formulario-decision')).toBeNull();
      expect(servicio.registrar).not.toHaveBeenCalled();
    });
  });

  it('la corrección propia de la infracción precarga el código al aprobar, sin confirmarlo ni enviarlo', async () => {
    const { fixture, porTestid, refrescar, servicio } = await montar();
    fixture.componentRef.setInput('codigoSugerido', { codigo: 'C.02', literal: 'a' });
    await refrescar();
    porTestid<HTMLButtonElement>('btn-aprobar')?.click();
    await refrescar();
    await vi.waitFor(() => expect(porTestid<HTMLSelectElement>('select-codigo')?.value).toBe('C.02'));
    await refrescar();
    expect(porTestid<HTMLSelectElement>('select-literal')?.value).toBe('a');
    expect(porTestid<HTMLInputElement>('chk-confirmo-codigo')?.checked).toBe(false);
    expect(servicio.registrar).not.toHaveBeenCalled();
  });
});
