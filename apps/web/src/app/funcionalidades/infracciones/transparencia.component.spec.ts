import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { CatalogoService } from './catalogo.service';
import { TransparenciaComponent } from './transparencia.component';

/** Vocabulario del análisis que el ciudadano nunca ve (e2e/fixtures/portal-ciudadano.ts) y el del e2e de esta ruta. */
const VOCABULARIO_MOTOR = /\b(score|puntaje|umbral(es)?|confianza|señal(es)?|senal(es)?)\b/iu;
const VOCABULARIO_E2E = /\b(umbral(es)?|pesos?|score)\b/iu;

describe('TransparenciaComponent (/infracciones/transparencia)', () => {
  let redibujar: () => void;

  function montar(): HTMLElement {
    TestBed.configureTestingModule({
      imports: [TransparenciaComponent],
      providers: [
        provideRouter([]),
        { provide: CatalogoService, useValue: { estadoAviso: signal('error'), aviso: signal(null), cargarAviso: () => Promise.resolve() } },
      ],
    });
    const fixture = TestBed.createComponent(TransparenciaComponent);
    fixture.detectChanges();
    redibujar = () => fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const q = (el: HTMLElement, testid: string) => el.querySelector<HTMLElement>(`[data-testid="${testid}"]`);

  it('usa su propio data-testid: pantalla-transparencia es de /transparencia', () => {
    const el = montar();
    expect(q(el, 'pantalla-infracciones-transparencia')).not.toBeNull();
    expect(q(el, 'pantalla-transparencia')).toBeNull();
  });

  it('la sección de IA dice que ayuda y que ninguna infracción se aprueba sin revisión, sin cifras internas, y enlaza /transparencia', () => {
    const seccion = q(montar(), 'seccion-ia')!;
    expect(seccion.querySelector('h2')?.textContent?.trim()).toBe(
      'La inteligencia artificial ayuda; ninguna infracción se aprueba sin que una persona la revise',
    );
    expect(seccion.textContent).toContain('No aprueba reportes ni pone multas.');
    expect(seccion.textContent).toContain('Resolución 3027 de 2010');
    expect(seccion.textContent?.replace('3027 de 2010', '')).not.toMatch(/\d/);
    expect(q(seccion, 'lnk-transparencia-cifras')?.getAttribute('href')).toBe('/transparencia');
  });

  it('«Quién decide» no afirma revisión humana universal: nombra los cierres automáticos', () => {
    const quien = q(montar(), 'quien-decide')!;
    const texto = quien.textContent ?? '';
    expect(texto).not.toContain('Una persona decide');
    expect(texto).toContain('Ninguna infracción se aprueba sin esa revisión.');
    const cierres = q(quien, 'cierres-automaticos')!.textContent ?? '';
    expect(cierres).toContain('«No verificable»');
    expect(cierres).toContain('«Ya reportado»');
    expect(cierres).toContain('no pasan a una persona');
  });

  it('el paso de decisión del recorrido (7 de 9) solo aplica a la evidencia comprobada', () => {
    const el = montar();
    expect(el.querySelectorAll('[role="tab"]')).toHaveLength(9);
    (q(el, 'recorrido-paso-7') as HTMLButtonElement).click();
    redibujar();
    const panel = q(el, 'recorrido-panel')!.textContent ?? '';
    expect(panel).toContain('Una persona revisa antes de aprobar');
    expect(panel).toContain('Si la evidencia se pudo comprobar');
    expect(panel).toContain('Ninguna infracción se aprueba sin esa revisión.');
  });

  it('el número de expediente se asigna al recibir el reporte, no al aprobarlo (guia-estados §5)', () => {
    const el = montar();
    (q(el, 'recorrido-paso-8') as HTMLButtonElement).click();
    redibujar();
    const panel = q(el, 'recorrido-panel')!.textContent ?? '';
    expect(panel).toContain('Cualquiera puede verificar el expediente');
    expect(panel).toContain('Tu reporte recibe su número de expediente y su código QR en cuanto llega.');
    expect(panel).toContain('esté o no decidido el reporte');
    const ves = (q(el, 'que-ves')!.textContent ?? '').replace(/\s+/g, ' ');
    expect(ves).toContain('El número de expediente de tu reporte, desde que lo recibimos.');
    const todo = (el.textContent ?? '').replace(/\s+/g, ' ');
    expect(todo).not.toMatch(/reporte aprobado recibe un número|número de expediente cuando tu reporte se aprueba/i);
  });

  it('ningún texto trae vocabulario del análisis', () => {
    const texto = montar().textContent ?? '';
    expect(texto).not.toMatch(VOCABULARIO_MOTOR);
    expect(texto).not.toMatch(VOCABULARIO_E2E);
  });
});
