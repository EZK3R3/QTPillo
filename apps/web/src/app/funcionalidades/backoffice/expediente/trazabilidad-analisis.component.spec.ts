import { TestBed } from '@angular/core/testing';

import type { LineaRecaptura } from '../../../compartido/ui/recaptura.logica';
import { TrazabilidadAnalisisComponent } from './trazabilidad-analisis.component';
import type { CorridaAnalisis, EtapaCorrida, Lectura, TrazaAnalisis } from './modelo';
import { TEXTO_NEUTRO_SIN_REGISTRO } from './trazabilidad.logica';

function corrida(): CorridaAnalisis {
  return {
    id: 'an-1',
    version: 1,
    intento: 1,
    maxIntentos: 3,
    estado: 'completado',
    duracionMs: 5000,
    pipelineVersion: 'v10',
    errorCodigo: null,
    origenDato: 'real',
    creadoEn: '2026-09-14T15:00:00Z',
    finalizadoEn: '2026-09-14T15:00:05Z',
  };
}

function etapa(orden: number, etapa: EtapaCorrida['etapa'], estado: EtapaCorrida['estado']): EtapaCorrida {
  return { orden, etapa, estado, duracionMs: 120, motivoOmision: null, error: null };
}

function traza(etapas: readonly EtapaCorrida[]): Lectura<TrazaAnalisis> {
  return { disponible: true, datos: { corridas: [corrida()], etapas, neurocnt: null } };
}

function linea(orden: number, texto: string): LineaRecaptura {
  return { orden, linea: `Evidencia ${orden}: ${texto}`, tono: 'no_evaluable' };
}

async function pintar(lectura: Lectura<TrazaAnalisis>, recapturas: readonly LineaRecaptura[] = []): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(TrazabilidadAnalisisComponent);
  fixture.componentRef.setInput('lectura', lectura);
  fixture.componentRef.setInput('recapturas', recapturas);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

const todos = (raiz: HTMLElement, id: string) => [...raiz.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];

describe('TrazabilidadAnalisisComponent — recaptura por foto', () => {
  it('etapa completada con dos fotos mixtas muestra una línea por foto con su orden', async () => {
    const raiz = await pintar(
      traza([etapa(1, 'integridad', 'ok'), etapa(2, 'recaptura', 'ok')]),
      [
        linea(1, 'Se evaluó: indicios compatibles con fotografía de pantalla (muaré, reflejos).'),
        linea(2, 'No se pudo evaluar: no alcanzó el tiempo disponible.'),
      ],
    );
    const spans = todos(raiz, 'traza-recaptura');
    expect(spans).toHaveLength(2);
    expect(spans.map((s) => s.dataset['orden'])).toEqual(['1', '2']);
    expect(spans[0]?.textContent).toContain('indicios compatibles con fotografía de pantalla (muaré, reflejos)');
    expect(spans[1]?.textContent).toContain('no alcanzó el tiempo disponible');

    const liRecaptura = raiz.querySelector('[data-testid="traza-etapa"][data-etapa="recaptura"]');
    expect(liRecaptura?.textContent).toContain('Completada');
    expect(liRecaptura?.querySelectorAll('[data-testid="traza-recaptura"]')).toHaveLength(2);
  });

  it('una etapa completada con una foto sin evaluar no oculta la falta de resultado', async () => {
    const raiz = await pintar(traza([etapa(1, 'recaptura', 'ok')]), [linea(1, 'No se pudo evaluar: no alcanzó el tiempo disponible.')]);
    const liRecaptura = raiz.querySelector('[data-testid="traza-etapa"][data-etapa="recaptura"]');
    expect(liRecaptura?.textContent).toContain('Completada');
    expect(liRecaptura?.textContent).toContain('No se pudo evaluar: no alcanzó el tiempo disponible.');
  });

  it('sin recapturas el render conserva el comportamiento anterior (sin líneas por foto)', async () => {
    const raiz = await pintar(traza([etapa(1, 'recaptura', 'ok')]));
    expect(todos(raiz, 'traza-recaptura')).toHaveLength(0);
    expect(raiz.querySelector('[data-testid="traza-etapa"][data-etapa="recaptura"]')).not.toBeNull();
  });

  it('sin registro en la corrida la línea queda neutra, sin causa inventada', async () => {
    const raiz = await pintar(traza([etapa(1, 'recaptura', 'ok')]), [linea(1, `${TEXTO_NEUTRO_SIN_REGISTRO} Esta observación no modifica el puntaje ni la decisión.`)]);
    const span = todos(raiz, 'traza-recaptura')[0];
    expect(span?.textContent).toContain(TEXTO_NEUTRO_SIN_REGISTRO);
    expect(span?.textContent).not.toContain('no alcanzó el tiempo disponible');
  });

  it('las líneas por foto se pintan solo bajo la etapa de recaptura', async () => {
    const raiz = await pintar(traza([etapa(1, 'integridad', 'ok'), etapa(2, 'recaptura', 'ok')]), [linea(1, 'No se pudo evaluar: sin causa registrada.')]);
    const liIntegridad = raiz.querySelector('[data-testid="traza-etapa"][data-etapa="integridad"]');
    expect(liIntegridad?.querySelectorAll('[data-testid="traza-recaptura"]')).toHaveLength(0);
  });
});
