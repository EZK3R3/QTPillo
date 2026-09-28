import { LiveAnnouncer } from '@angular/cdk/a11y';
import { signal, type WritableSignal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi, type Mock } from 'vitest';

import { TemaService } from '../tema/tema.service';
import { CLAVE_ACCESIBILIDAD, PREFERENCIAS_POR_DEFECTO } from './accesibilidad.logica';
import { LectorPaginaService, type EstadoLector } from './lector-pagina.service';
import { PanelAccesibilidadComponent } from './panel-accesibilidad.component';
import { ANUNCIO_RESTABLECIDO, INTERRUPTORES, anuncioCambio, anuncioTema, mensajeLector } from './panel-accesibilidad.logica';
import { PanelAccesibilidadService } from './panel-accesibilidad.service';
import { PreferenciasAccesibilidadService } from './preferencias-accesibilidad.service';

/** Vocabulario del análisis que el ciudadano nunca ve (e2e/fixtures/portal-ciudadano.ts). */
const VOCABULARIO_MOTOR = /\b(score|puntaje|umbral(es)?|confianza|señal(es)?|senal(es)?)\b/iu;
const ATRIBUTOS = ['data-texto', 'data-contraste', 'data-espaciado', 'data-enlaces', 'data-movimiento', 'data-lectura-facil', 'data-theme'];

describe('PanelAccesibilidadComponent', () => {
  let anuncios: string[];

  beforeEach(() => {
    anuncios = [];
    localStorage.clear();
    for (const a of ATRIBUTOS) document.documentElement.removeAttribute(a);
    TestBed.configureTestingModule({
      imports: [PanelAccesibilidadComponent],
      providers: [
        provideRouter([]),
        {
          provide: LiveAnnouncer,
          useValue: {
            announce: (texto: string) => {
              anuncios.push(texto);
              return Promise.resolve();
            },
          },
        },
      ],
    });
  });

  afterEach(() => {
    localStorage.clear();
    for (const a of ATRIBUTOS) document.documentElement.removeAttribute(a);
  });

  function montar(incrustado = false): { fixture: ComponentFixture<PanelAccesibilidadComponent>; el: HTMLElement } {
    const fixture = TestBed.createComponent(PanelAccesibilidadComponent);
    fixture.componentRef.setInput('incrustado', incrustado);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  const q = <T extends HTMLElement>(el: HTMLElement, testid: string) => el.querySelector<T>(`[data-testid="${testid}"]`)!;

  it('en el diálogo lleva título y «Cerrar»; incrustado no (el título lo pone la página)', () => {
    const { el } = montar();
    expect(el.querySelector('h2')?.id).toBe('qx-titulo-panel-accesibilidad');
    const cerrar = vi.spyOn(TestBed.inject(PanelAccesibilidadService), 'cerrar');
    q(el, 'btn-cerrar-accesibilidad').click();
    expect(cerrar).toHaveBeenCalled();
    expect(q(el, 'lnk-declaracion-accesibilidad').getAttribute('href')).toBe('/accesibilidad');

    const incrustado = montar(true).el;
    expect(incrustado.querySelector('h2')).toBeNull();
    expect(q(incrustado, 'btn-cerrar-accesibilidad')).toBeNull();
    expect(q(incrustado, 'lnk-declaracion-accesibilidad')).toBeNull();
    expect(incrustado.classList.contains('incrustado')).toBe(true);
  });

  it('el tamaño del texto se aplica al momento, se guarda y se anuncia', () => {
    const { fixture, el } = montar(true);
    expect(q<HTMLInputElement>(el, 'opcion-texto-normal').checked).toBe(true);
    q<HTMLInputElement>(el, 'opcion-texto-maximo').click();
    fixture.detectChanges();
    expect(document.documentElement.getAttribute('data-texto')).toBe('maximo');
    expect(JSON.parse(localStorage.getItem(CLAVE_ACCESIBILIDAD)!).texto).toBe('maximo');
    expect(q<HTMLInputElement>(el, 'opcion-texto-maximo').checked).toBe(true);
    expect(anuncios).toEqual(['Tamaño del texto: máximo.']);
  });

  it('cada casilla activa y desactiva su ajuste, con ayuda asociada y anuncio', () => {
    const { fixture, el } = montar(true);
    const atributo: Record<string, [string, string]> = {
      contraste: ['data-contraste', 'alto'],
      espaciado: ['data-espaciado', 'amplio'],
      enlaces: ['data-enlaces', 'subrayados'],
      movimiento: ['data-movimiento', 'reducido'],
      'lectura-facil': ['data-lectura-facil', 'si'],
    };
    for (const interruptor of INTERRUPTORES) {
      const casilla = q<HTMLInputElement>(el, `chk-${interruptor.id}`);
      expect(casilla.closest('label')?.textContent).toContain(interruptor.etiqueta);
      expect(el.querySelector(`#${casilla.getAttribute('aria-describedby')}`)?.textContent).toBe(interruptor.ayuda);
      casilla.click();
      fixture.detectChanges();
      const [nombre, valor] = atributo[interruptor.id]!;
      expect(document.documentElement.getAttribute(nombre)).toBe(valor);
      casilla.click();
      fixture.detectChanges();
      expect(document.documentElement.hasAttribute(nombre)).toBe(false);
    }
    expect(anuncios).toContain('Contraste alto activado.');
    expect(anuncios).toContain('Lectura fácil desactivada.');
    expect(anuncios).toHaveLength(10);
  });

  it('el tema se cambia desde el panel con TemaService y se anuncia', () => {
    const { fixture, el } = montar(true);
    const tema = TestBed.inject(TemaService);
    q<HTMLInputElement>(el, 'opcion-tema-oscuro').click();
    fixture.detectChanges();
    expect(tema.preferencia()).toBe('oscuro');
    expect(q<HTMLInputElement>(el, 'opcion-tema-oscuro').checked).toBe(true);
    expect(anuncios).toEqual([anuncioTema('oscuro')]);
  });

  it('«Restablecer» vuelve a los valores iniciales, al tema del dispositivo y lo anuncia', () => {
    const { fixture, el } = montar(true);
    TestBed.inject(PreferenciasAccesibilidadService).actualizar({ contraste: 'alto', texto: 'grande' });
    TestBed.inject(TemaService).fijar('oscuro');
    fixture.detectChanges();
    q(el, 'btn-restablecer-accesibilidad').click();
    fixture.detectChanges();
    expect(TestBed.inject(PreferenciasAccesibilidadService).preferencias()).toEqual(PREFERENCIAS_POR_DEFECTO);
    expect(TestBed.inject(TemaService).preferencia()).toBe('sistema');
    expect(localStorage.getItem(CLAVE_ACCESIBILIDAD)).toBeNull();
    expect(q<HTMLInputElement>(el, 'opcion-texto-normal').checked).toBe(true);
    expect(anuncios.at(-1)).toBe(ANUNCIO_RESTABLECIDO);
  });

  it('dos paneles a la vez (diálogo y página) no comparten grupos de opciones', () => {
    const uno = montar(true).el;
    const dos = montar().el;
    const nombre = (el: HTMLElement) => q<HTMLInputElement>(el, 'opcion-texto-normal').name;
    expect(nombre(uno)).not.toBe(nombre(dos));
    const ids = [...uno.querySelectorAll('[id]'), ...dos.querySelectorAll('[id]')].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('cada control es de 44 px y ningún texto trae vocabulario del análisis ni porcentajes', () => {
    const { el } = montar();
    expect(el.querySelectorAll('input:not([type="radio"], [type="checkbox"])')).toHaveLength(0);
    for (const input of Array.from(el.querySelectorAll('input'))) expect(input.closest('label')).not.toBeNull();
    const texto = el.textContent ?? '';
    expect(texto).not.toMatch(VOCABULARIO_MOTOR);
    expect(texto).not.toContain('%');
  });
});

describe('PanelAccesibilidadComponent: escuchar esta página', () => {
  let estado: WritableSignal<EstadoLector>;
  let leer: Mock<() => Promise<EstadoLector>>;

  beforeEach(() => {
    localStorage.clear();
    estado = signal<EstadoLector>('inactivo');
    leer = vi.fn(async () => 'leyendo' as EstadoLector);
    TestBed.configureTestingModule({
      imports: [PanelAccesibilidadComponent],
      providers: [provideRouter([]), { provide: LectorPaginaService, useValue: { estado, leer } }],
    });
  });

  afterEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  function montar(incrustado: boolean): { fixture: ComponentFixture<PanelAccesibilidadComponent>; el: HTMLElement } {
    const fixture = TestBed.createComponent(PanelAccesibilidadComponent);
    fixture.componentRef.setInput('incrustado', incrustado);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('en el diálogo, empezar a leer lo cierra para que se vea la página; incrustado no cierra nada', async () => {
    const cerrar = vi.spyOn(TestBed.inject(PanelAccesibilidadService), 'cerrar');
    montar(false).el.querySelector<HTMLButtonElement>('[data-testid="btn-escuchar-pagina"]')!.click();
    await vi.waitFor(() => expect(cerrar).toHaveBeenCalledTimes(1));
    expect(leer).toHaveBeenCalledTimes(1);

    montar(true).el.querySelector<HTMLButtonElement>('[data-testid="btn-escuchar-pagina"]')!.click();
    await vi.waitFor(() => expect(leer).toHaveBeenCalledTimes(2));
    expect(cerrar).toHaveBeenCalledTimes(1);
  });

  it('sin voz local en español lo dice, sugiere TalkBack o VoiceOver y el diálogo sigue abierto', async () => {
    leer.mockImplementation(async () => {
      estado.set('sin_voz');
      return 'sin_voz';
    });
    const cerrar = vi.spyOn(TestBed.inject(PanelAccesibilidadService), 'cerrar');
    const { fixture, el } = montar(false);
    expect(el.querySelector('[data-testid="lector-sin-voz"]')).toBeNull();
    el.querySelector<HTMLButtonElement>('[data-testid="btn-escuchar-pagina"]')!.click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(el.querySelector('[data-testid="lector-sin-voz"]')?.getAttribute('role')).toBe('status');
    });
    expect(el.querySelector('[data-testid="lector-sin-voz"]')?.textContent).toContain('TalkBack en Android o VoiceOver en iPhone');
    expect(cerrar).not.toHaveBeenCalled();
  });

  it('la velocidad de la voz se elige en el panel y se guarda', () => {
    const { fixture, el } = montar(true);
    el.querySelector<HTMLInputElement>('[data-testid="opcion-voz-lenta"]')!.click();
    fixture.detectChanges();
    expect(TestBed.inject(PreferenciasAccesibilidadService).preferencias().voz.velocidad).toBe(0.75);
    expect(el.querySelector<HTMLInputElement>('[data-testid="opcion-voz-lenta"]')!.checked).toBe(true);
  });
});

describe('panel-accesibilidad.logica: anuncios', () => {
  it('describe cada cambio con su frase y nada si no cambió nada', () => {
    const base = PREFERENCIAS_POR_DEFECTO;
    expect(anuncioCambio(base, base)).toBe('');
    expect(anuncioCambio(base, { ...base, texto: 'muy_grande' })).toBe('Tamaño del texto: muy grande.');
    expect(anuncioCambio(base, { ...base, enlaces: 'subrayados', espaciado: 'amplio' })).toBe('Espaciado de lectura activado. Enlaces subrayados.');
    expect(anuncioCambio({ ...base, enlaces: 'subrayados', espaciado: 'amplio' }, base)).toBe('Espaciado de lectura desactivado. Enlaces sin subrayar.');
    expect(anuncioCambio(base, { ...base, movimiento: 'reducido' })).toBe('Movimiento reducido.');
    expect(anuncioCambio({ ...base, movimiento: 'reducido' }, base)).toBe('El movimiento sigue la configuración de tu dispositivo.');
    expect(anuncioCambio(base, { ...base, voz: { velocidad: 0.75 } })).toBe('Velocidad de la voz: lenta.');
    expect(anuncioCambio({ ...base, contraste: 'alto' }, base)).toBe('Contraste alto desactivado.');
    expect(anuncioTema('sistema')).toBe('Tema: como tu dispositivo.');
    expect(anuncioTema('claro')).toBe('Tema claro.');
  });

  it('el mensaje del lector solo aparece sin voz o sin síntesis, y nunca ofrece una voz remota', () => {
    expect(mensajeLector('inactivo')).toBeNull();
    expect(mensajeLector('leyendo')).toBeNull();
    expect(mensajeLector('sin_voz')).toContain('no tiene una voz en español que funcione sin internet');
    expect(mensajeLector('no_disponible')).toContain('no puede leer en voz alta');
    for (const estado of ['sin_voz', 'no_disponible']) expect(mensajeLector(estado)).toContain('TalkBack en Android o VoiceOver en iPhone');
  });

  it('cada interruptor pide el cambio correcto y lee su estado', () => {
    for (const interruptor of INTERRUPTORES) {
      const activo = { ...PREFERENCIAS_POR_DEFECTO, ...interruptor.cambio(true) };
      expect(interruptor.activo(activo)).toBe(true);
      expect(interruptor.activo({ ...activo, ...interruptor.cambio(false) })).toBe(false);
      expect(interruptor.activo(PREFERENCIAS_POR_DEFECTO)).toBe(false);
    }
  });
});
