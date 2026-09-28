import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { PreferenciasAccesibilidadService } from '../../compartido/accesibilidad/preferencias-accesibilidad.service';
import { PRESENTACION_ESTADOS } from '../../compartido/ui/estados';
import { ComoFuncionaComponent } from './como-funciona.component';
import { ESTADOS_GUIA, GLOSARIO, PASOS, PREGUNTAS } from './contenido/guia';

const VOCABULARIO_MOTOR = /\b(score|puntaje|umbral(es)?|confianza|señal(es)?|senal(es)?)\b/iu;

describe('ComoFuncionaComponent (/como-funciona)', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ imports: [ComoFuncionaComponent], providers: [provideRouter([])] });
  });

  afterEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-lectura-facil');
  });

  function montar(): { fixture: ComponentFixture<ComoFuncionaComponent>; el: HTMLElement } {
    const fixture = TestBed.createComponent(ComoFuncionaComponent);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  const q = (el: HTMLElement, testid: string) => el.querySelector<HTMLElement>(`[data-testid="${testid}"]`);

  it('guía completa: lo esencial, seguridad, 7 pasos con pictograma, los 10 estados, palabras y preguntas', () => {
    const { el } = montar();
    const pantalla = q(el, 'pantalla-como-funciona')!;
    expect(pantalla.getAttribute('data-version')).toBe('completa');
    expect(pantalla.querySelector('h1')?.textContent?.trim()).toBe('Cómo funciona QTPillo');
    expect(q(el, 'guia-esencial')!.querySelectorAll('li')).toHaveLength(5);
    expect(q(el, 'guia-seguridad')!.textContent).toContain('Si hay una emergencia, llama al 123.');
    expect(q(el, 'btn-guia-completa')).toBeNull();

    for (const paso of PASOS) {
      const li = q(el, `guia-paso-${paso.numero}`)!;
      expect(li.querySelector('h3')?.textContent?.trim()).toBe(`Paso ${paso.numero}. ${paso.titulo}`);
      expect(li.querySelector('ng-icon.pictograma')?.getAttribute('aria-hidden')).toBe('true');
      expect(li.querySelectorAll('ul li')).toHaveLength(paso.frases.length);
    }
    expect(q(el, 'guia-glosario')!.querySelectorAll('h3')).toHaveLength(GLOSARIO.length);
    expect(q(el, 'guia-preguntas')!.querySelectorAll('h3')).toHaveLength(PREGUNTAS.length);
  });

  it('cada estado de estado_reporte aparece una vez, con el nombre y el tono de estados.ts', () => {
    expect(ESTADOS_GUIA.map((e) => e.estado).sort()).toEqual(Object.keys(PRESENTACION_ESTADOS).sort());
    const { el } = montar();
    for (const item of ESTADOS_GUIA) {
      const bloque = q(el, `guia-estado-${item.estado}`)!;
      expect(bloque.querySelector('h3 qx-state-badge')?.textContent?.trim()).toBe(PRESENTACION_ESTADOS[item.estado].etiqueta);
      expect(bloque.textContent).toContain(item.significa);
      expect(bloque.textContent).toContain(item.puedes);
    }
  });

  it('enlaza «Así cuidamos tu reporte» y las pantallas que nombra, sin enlaces externos', () => {
    const { el } = montar();
    const destinos = [...el.querySelectorAll<HTMLAnchorElement>('main a, .guia a')].map((a) => a.getAttribute('href'));
    for (const ruta of ['/infracciones/transparencia', '/accesibilidad', '/mis-reportes', '/mi-cuenta', '/verificar', '/privacidad']) {
      expect(destinos).toContain(ruta);
    }
    expect(destinos.every((d) => d?.startsWith('/'))).toBe(true);
  });

  it('con lectura fácil muestra la versión breve y un botón para ver la guía completa', () => {
    TestBed.inject(PreferenciasAccesibilidadService).actualizar({ lectura_facil: true });
    const { fixture, el } = montar();
    const pantalla = q(el, 'pantalla-como-funciona')!;
    expect(pantalla.getAttribute('data-version')).toBe('breve');
    expect(q(el, 'guia-paso-1')!.querySelector('ul')).toBeNull();
    expect(q(el, 'guia-paso-7')!.querySelector('h3')?.textContent?.trim()).toBe('Paso 7. Una persona decide');
    for (const seccion of ['guia-estados', 'guia-glosario', 'guia-preguntas']) expect(q(el, seccion)).toBeNull();

    const boton = q(el, 'btn-guia-completa')!;
    expect(boton.getAttribute('aria-expanded')).toBe('false');
    expect(boton.textContent?.trim()).toBe('Ver la guía completa');
    boton.click();
    fixture.detectChanges();
    expect(pantalla.getAttribute('data-version')).toBe('completa');
    expect(boton.getAttribute('aria-expanded')).toBe('true');
    expect(boton.textContent?.trim()).toBe('Ver solo la versión breve');
    expect(q(el, 'guia-estados')).not.toBeNull();
    boton.click();
    fixture.detectChanges();
    expect(pantalla.getAttribute('data-version')).toBe('breve');
  });

  it('sin vocabulario del análisis ni porcentajes', () => {
    const texto = montar().el.textContent ?? '';
    expect(texto).not.toMatch(VOCABULARIO_MOTOR);
    expect(texto).not.toContain('%');
  });
});
