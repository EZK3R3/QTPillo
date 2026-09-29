import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { SUPERFICIE, URL_PORTAL } from '../superficie/superficie-activa';
import type { Superficie } from '../superficie/superficie';
import { TemaService } from '../tema/tema.service';
import { CLAVE_ACCESIBILIDAD, MOTORES_VOZ, PREFERENCIAS_POR_DEFECTO } from './accesibilidad.logica';
import { LectorPaginaService, type AvisoLector, type EstadoLector } from './lector-pagina.service';
import { LectorSeleccionService } from './lector-seleccion.service';
import { VOZ_API_URL } from './motor-qtpillo';
import { PanelAccesibilidadComponent } from './panel-accesibilidad.component';
import {
  ANUNCIO_RESTABLECIDO,
  AYUDA_ATAJOS_LECTOR,
  AYUDA_SELECCION,
  INTERRUPTORES,
  OPCIONES_MOTOR,
  anuncioCambio,
  anuncioTema,
  mensajeLector,
} from './panel-accesibilidad.logica';
import { PanelAccesibilidadService } from './panel-accesibilidad.service';
import { PreferenciasAccesibilidadService } from './preferencias-accesibilidad.service';

/** Vocabulario del análisis que el ciudadano nunca ve (e2e/fixtures/portal-ciudadano.ts). */
const VOCABULARIO_MOTOR = /\b(score|puntaje|umbral(es)?|confianza|señal(es)?|senal(es)?)\b/iu;
const ATRIBUTOS = ['data-texto', 'data-contraste', 'data-espaciado', 'data-enlaces', 'data-movimiento', 'data-lectura-facil', 'data-theme'];
const ESTADOS: readonly EstadoLector[] = ['inactivo', 'preparando', 'leyendo', 'en_pausa', 'sin_voz', 'no_disponible', 'error'];
const AVISOS: readonly AvisoLector[] = [
  'sin_voz_dispositivo',
  'sin_sintesis',
  'qtpillo_sin_conexion',
  'qtpillo_no_disponible',
  'qtpillo_ocupada',
  'qtpillo_limite',
  'fallo_voz',
  'cambio_a_qtpillo',
  'cambio_a_dispositivo',
];

/** Doble del lector con la interfaz de `LectorPaginaService` que usa el panel; `llamadas` guarda el orden. */
function dobleLector() {
  const llamadas: string[] = [];
  const estado = signal<EstadoLector>('inactivo');
  const aviso = signal<AvisoLector | null>(null);
  return {
    llamadas,
    estado,
    aviso,
    modo: signal(null),
    motor: signal(null),
    posicion: signal(null),
    prepararAudio: vi.fn(() => {
      llamadas.push('prepararAudio');
    }),
    leer: vi.fn(async (): Promise<EstadoLector> => {
      llamadas.push('leer');
      estado.set('leyendo');
      return 'leyendo';
    }),
    probarVoz: vi.fn(async (): Promise<EstadoLector> => {
      llamadas.push('probarVoz');
      return 'leyendo';
    }),
    leerTexto: vi.fn(),
    pausar: vi.fn(),
    continuar: vi.fn(),
    detener: vi.fn(),
    anterior: vi.fn(),
    siguiente: vi.fn(),
  };
}

/** Destino de `/accesibilidad` para que el enlace del router navegue sin error. */
@Component({ selector: 'qx-prueba-declaracion', template: '' })
class DeclaracionPruebaComponent {}

interface Montaje {
  readonly superficie?: Superficie;
  readonly urlPortal?: string;
  readonly vozApi?: string;
}

describe('PanelAccesibilidadComponent', () => {
  let anuncios: string[];
  let lector: ReturnType<typeof dobleLector>;
  let selecciones: number;

  function configurar(m: Montaje = {}): void {
    TestBed.configureTestingModule({
      imports: [PanelAccesibilidadComponent],
      providers: [
        provideRouter([{ path: 'accesibilidad', component: DeclaracionPruebaComponent }]),
        {
          provide: LiveAnnouncer,
          useValue: {
            announce: (texto: string) => {
              anuncios.push(texto);
              return Promise.resolve();
            },
          },
        },
        { provide: LectorPaginaService, useValue: lector },
        {
          provide: LectorSeleccionService,
          useFactory: () => {
            selecciones++;
            return {};
          },
        },
        { provide: VOZ_API_URL, useValue: m.vozApi ?? 'https://api.qtpillo.test' },
        { provide: SUPERFICIE, useValue: m.superficie ?? 'todo' },
        { provide: URL_PORTAL, useValue: m.urlPortal ?? '' },
      ],
    });
  }

  beforeEach(() => {
    anuncios = [];
    selecciones = 0;
    lector = dobleLector();
    localStorage.clear();
    for (const a of ATRIBUTOS) document.documentElement.removeAttribute(a);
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

  describe('estructura y ajustes', () => {
    beforeEach(() => configurar());

    it('en el diálogo lleva título y «Cerrar»; incrustado no (el título lo pone la página); el anfitrión nunca se lee', () => {
      const { el } = montar();
      expect(el.querySelector('h2')?.id).toBe('qx-titulo-panel-accesibilidad');
      expect(el.hasAttribute('data-no-leer')).toBe(true);
      const cerrar = vi.spyOn(TestBed.inject(PanelAccesibilidadService), 'cerrar');
      q(el, 'btn-cerrar-accesibilidad').click();
      expect(cerrar).toHaveBeenCalled();
      const declaracion = q<HTMLAnchorElement>(el, 'lnk-declaracion-accesibilidad');
      expect(declaracion.getAttribute('href')).toBe('/accesibilidad');
      expect(declaracion.hasAttribute('target')).toBe(false);

      const incrustado = montar(true).el;
      expect(incrustado.querySelector('h2')).toBeNull();
      expect(q(incrustado, 'btn-cerrar-accesibilidad')).toBeNull();
      expect(q(incrustado, 'lnk-declaracion-accesibilidad')).toBeNull();
      expect(incrustado.classList.contains('incrustado')).toBe(true);
      expect(incrustado.hasAttribute('data-no-leer')).toBe(true);
    });

    it('inyecta el lector de la selección: la casilla tiene efecto al momento', () => {
      montar();
      expect(selecciones).toBe(1);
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

    it('«Restablecer» vuelve a los valores iniciales (también la voz), al tema del dispositivo y lo anuncia', () => {
      const { fixture, el } = montar(true);
      TestBed.inject(PreferenciasAccesibilidadService).actualizar({ contraste: 'alto', texto: 'grande', voz: { motor: 'qtpillo', leer_seleccion: true, velocidad: 1.25 } });
      TestBed.inject(TemaService).fijar('oscuro');
      fixture.detectChanges();
      expect(q<HTMLInputElement>(el, 'opcion-motor-qtpillo').checked).toBe(true);
      expect(q<HTMLInputElement>(el, 'chk-leer-seleccion').checked).toBe(true);
      q(el, 'btn-restablecer-accesibilidad').click();
      fixture.detectChanges();
      expect(TestBed.inject(PreferenciasAccesibilidadService).preferencias()).toEqual(PREFERENCIAS_POR_DEFECTO);
      expect(TestBed.inject(TemaService).preferencia()).toBe('sistema');
      expect(localStorage.getItem(CLAVE_ACCESIBILIDAD)).toBeNull();
      expect(q<HTMLInputElement>(el, 'opcion-texto-normal').checked).toBe(true);
      expect(q<HTMLInputElement>(el, 'opcion-motor-automatica').checked).toBe(true);
      expect(q<HTMLInputElement>(el, 'chk-leer-seleccion').checked).toBe(false);
      expect(anuncios.at(-1)).toBe(ANUNCIO_RESTABLECIDO);
    });

    it('dos paneles a la vez (diálogo y página) no comparten grupos de opciones ni ids', () => {
      const uno = montar(true).el;
      const dos = montar().el;
      for (const testid of ['opcion-texto-normal', 'opcion-motor-automatica', 'opcion-voz-normal']) {
        const nombre = (el: HTMLElement) => q<HTMLInputElement>(el, testid).name;
        expect(nombre(uno), testid).not.toBe(nombre(dos));
      }
      const ids = [...uno.querySelectorAll('[id]'), ...dos.querySelectorAll('[id]')].map((e) => e.id);
      expect(new Set(ids).size).toBe(ids.length);
    });

    it('cada control tiene su label y ningún texto trae vocabulario del análisis, porcentajes ni signos de admiración', () => {
      const { el } = montar();
      expect(el.querySelectorAll('input:not([type="radio"], [type="checkbox"])')).toHaveLength(0);
      for (const input of Array.from(el.querySelectorAll('input'))) expect(input.closest('label')).not.toBeNull();
      const texto = el.textContent ?? '';
      expect(texto).not.toMatch(VOCABULARIO_MOTOR);
      expect(texto).not.toContain('%');
      expect(texto).not.toMatch(/[!¡]/);
      // Nunca nombra el modelo de la voz de QTPillo ni su acento.
      expect(texto).not.toMatch(/es_[A-Z]{2}-|piper|carlfm|ald-medium|acento|Méxic/i);
      expect(texto).not.toContain('España');
    });
  });

  describe('lectura en voz alta', () => {
    beforeEach(() => configurar());

    it('«Voz»: tres opciones con su ayuda (qué sale del equipo), la elegida se guarda y se anuncia', () => {
      const { fixture, el } = montar(true);
      const grupo = q(el, 'ajuste-motor');
      expect(grupo.tagName).toBe('FIELDSET');
      expect(grupo.querySelector('legend')?.textContent?.trim()).toBe('Voz');
      for (const opcion of OPCIONES_MOTOR) {
        const radio = q<HTMLInputElement>(el, `opcion-motor-${opcion.valor}`);
        expect(radio.type).toBe('radio');
        expect(radio.closest('label')?.textContent?.trim()).toBe(opcion.etiqueta);
        expect(el.querySelector(`#${radio.getAttribute('aria-describedby')}`)?.textContent).toBe(opcion.ayuda);
      }
      expect(q<HTMLInputElement>(el, 'opcion-motor-automatica').checked).toBe(true);

      q<HTMLInputElement>(el, 'opcion-motor-qtpillo').click();
      fixture.detectChanges();
      expect(TestBed.inject(PreferenciasAccesibilidadService).preferencias().voz).toEqual({ velocidad: 1, motor: 'qtpillo', leer_seleccion: false });
      expect(JSON.parse(localStorage.getItem(CLAVE_ACCESIBILIDAD)!).voz.motor).toBe('qtpillo');
      expect(anuncios).toEqual(['Voz de QTPillo.']);
      q<HTMLInputElement>(el, 'opcion-motor-dispositivo').click();
      expect(anuncios.at(-1)).toBe('Voz de tu dispositivo.');
    });

    it('la velocidad de la voz se elige en el panel, se guarda sin tocar la voz elegida y se anuncia', () => {
      const { fixture, el } = montar(true);
      q<HTMLInputElement>(el, 'opcion-motor-dispositivo').click();
      q<HTMLInputElement>(el, 'opcion-voz-lenta').click();
      fixture.detectChanges();
      expect(TestBed.inject(PreferenciasAccesibilidadService).preferencias().voz).toEqual({ velocidad: 0.75, motor: 'dispositivo', leer_seleccion: false });
      expect(q<HTMLInputElement>(el, 'opcion-voz-lenta').checked).toBe(true);
      expect(anuncios.at(-1)).toBe('Velocidad de la voz: lenta.');
    });

    it('«Leer lo que selecciones»: al activarla prepara el audio dentro del gesto, se guarda y se anuncia; al quitarla no prepara nada', () => {
      const { fixture, el } = montar(true);
      const casilla = q<HTMLInputElement>(el, 'chk-leer-seleccion');
      expect(casilla.closest('label')?.textContent?.trim()).toBe('Leer lo que selecciones');
      expect(el.querySelector(`#${casilla.getAttribute('aria-describedby')}`)?.textContent).toBe(AYUDA_SELECCION);
      expect(AYUDA_SELECCION).toContain('con el dedo, el ratón o el teclado');

      casilla.click();
      fixture.detectChanges();
      expect(lector.prepararAudio).toHaveBeenCalledTimes(1);
      expect(TestBed.inject(PreferenciasAccesibilidadService).preferencias().voz.leer_seleccion).toBe(true);
      expect(anuncios).toEqual(['Lectura de lo que selecciones activada.']);

      casilla.click();
      fixture.detectChanges();
      expect(lector.prepararAudio).toHaveBeenCalledTimes(1);
      expect(TestBed.inject(PreferenciasAccesibilidadService).preferencias().voz.leer_seleccion).toBe(false);
      expect(anuncios.at(-1)).toBe('Lectura de lo que selecciones desactivada.');
    });

    it('en el diálogo, «Escuchar esta página» prepara el audio en el clic (antes de leer) y cierra el diálogo al sonar; incrustado no cierra nada', async () => {
      const cerrar = vi.spyOn(TestBed.inject(PanelAccesibilidadService), 'cerrar');
      const boton = q<HTMLButtonElement>(montar(false).el, 'btn-escuchar-pagina');
      boton.click();
      // Síncrono, dentro del gesto.
      expect(lector.llamadas).toEqual(['prepararAudio', 'leer']);
      await vi.waitFor(() => expect(cerrar).toHaveBeenCalledTimes(1));

      q<HTMLButtonElement>(montar(true).el, 'btn-escuchar-pagina').click();
      await vi.waitFor(() => expect(lector.leer).toHaveBeenCalledTimes(2));
      expect(lector.prepararAudio).toHaveBeenCalledTimes(2);
      expect(cerrar).toHaveBeenCalledTimes(1);
    });

    it('«Escuchar esta página» anuncia su atajo (aria-keyshortcuts) y el panel explica los tres atajos', () => {
      const { el } = montar();
      expect(q(el, 'btn-escuchar-pagina').getAttribute('aria-keyshortcuts')).toBe('Alt+Shift+L');
      const ayuda = q(el, 'lector-atajos').textContent ?? '';
      expect(ayuda).toBe(AYUDA_ATAJOS_LECTOR);
      for (const teclas of ['Alt + Mayús + L', 'Alt + Mayús + P', 'Alt + Mayús + D', 'Opción']) expect(ayuda).toContain(teclas);
      expect(ayuda).not.toMatch(/[!¡]/);
    });

    it('«Probar la voz» prepara el audio, pide la muestra y deja el panel abierto', async () => {
      const cerrar = vi.spyOn(TestBed.inject(PanelAccesibilidadService), 'cerrar');
      q<HTMLButtonElement>(montar(false).el, 'btn-probar-voz').click();
      expect(lector.llamadas).toEqual(['prepararAudio', 'probarVoz']);
      await Promise.resolve();
      expect(cerrar).not.toHaveBeenCalled();
      expect(lector.leer).not.toHaveBeenCalled();
    });

    it('si no puede leer, el diálogo sigue abierto y la zona de estado dice el porqué y qué hacer', async () => {
      lector.leer.mockImplementation(async () => {
        lector.estado.set('sin_voz');
        lector.aviso.set('sin_voz_dispositivo');
        return 'sin_voz';
      });
      const cerrar = vi.spyOn(TestBed.inject(PanelAccesibilidadService), 'cerrar');
      const { fixture, el } = montar(false);
      const zona = q(el, 'lector-aviso');
      expect(zona.getAttribute('role')).toBe('status');
      expect(zona.textContent?.trim()).toBe('');
      expect(zona.classList.contains('con-mensaje')).toBe(false);

      q<HTMLButtonElement>(el, 'btn-escuchar-pagina').click();
      await vi.waitFor(() => {
        fixture.detectChanges();
        expect(zona.textContent).toContain('TalkBack en Android o VoiceOver en iPhone');
      });
      expect(zona.textContent).toContain('Elige la voz de QTPillo');
      expect(zona.classList.contains('con-mensaje')).toBe(true);
      // Es la misma región viva: existía antes del mensaje, así se anuncia.
      expect(q(el, 'lector-aviso')).toBe(zona);
      expect(cerrar).not.toHaveBeenCalled();
    });

    it('la zona de estado sigue al lector: preparando, cambio automático de voz, sin conexión y ocupada', () => {
      const { fixture, el } = montar(true);
      const zona = q(el, 'lector-aviso');
      const ver = (estado: EstadoLector, aviso: AvisoLector | null): string => {
        lector.estado.set(estado);
        lector.aviso.set(aviso);
        fixture.detectChanges();
        return zona.textContent?.trim() ?? '';
      };
      expect(ver('preparando', null)).toBe('Preparando la voz…');
      expect(ver('leyendo', 'cambio_a_qtpillo')).toBe('La voz de tu dispositivo no respondió. Seguimos con la voz de QTPillo.');
      expect(ver('leyendo', 'cambio_a_dispositivo')).toBe('La voz de QTPillo no respondió. Seguimos con la voz de tu dispositivo.');
      expect(ver('error', 'qtpillo_sin_conexion')).toContain('elige la voz de tu dispositivo');
      expect(ver('error', 'qtpillo_ocupada')).toContain('Intenta de nuevo en un momento');
      expect(ver('leyendo', null)).toBe('');
    });
  });

  describe('sin la voz de QTPillo en este despliegue', () => {
    beforeEach(() => configurar({ vozApi: '' }));

    it('no ofrece elegir voz y nunca sugiere la de QTPillo', () => {
      const { fixture, el } = montar(true);
      expect(q(el, 'ajuste-motor')).toBeNull();
      expect(q(el, 'btn-escuchar-pagina')).not.toBeNull();
      expect(q(el, 'chk-leer-seleccion')).not.toBeNull();
      lector.estado.set('sin_voz');
      lector.aviso.set('sin_voz_dispositivo');
      fixture.detectChanges();
      const texto = q(el, 'lector-aviso').textContent ?? '';
      expect(texto).toContain('TalkBack en Android o VoiceOver en iPhone');
      expect(texto).not.toContain('QTPillo');
    });
  });

  describe('enlace a la declaración según la superficie', () => {
    it('backoffice con PUBLIC_PORTAL_URL: la declaración del portal en otra pestaña, y lo dice', () => {
      configurar({ superficie: 'backoffice', urlPortal: 'https://portal.qtpillo.test' });
      const { el } = montar();
      const enlace = q<HTMLAnchorElement>(el, 'lnk-declaracion-accesibilidad');
      expect(enlace.getAttribute('href')).toBe('https://portal.qtpillo.test/accesibilidad');
      expect(enlace.getAttribute('target')).toBe('_blank');
      expect(enlace.getAttribute('rel')).toContain('noopener');
      expect(enlace.textContent?.replace(/\s+/g, ' ').trim()).toBe('Declaración de accesibilidad (abre en otra pestaña)');
      expect(enlace.querySelector('ng-icon')?.getAttribute('aria-hidden')).toBe('true');
      // Abrir otra pestaña no cierra el panel.
      const cerrar = vi.spyOn(TestBed.inject(PanelAccesibilidadService), 'cerrar');
      enlace.addEventListener('click', (e) => e.preventDefault());
      enlace.click();
      expect(cerrar).not.toHaveBeenCalled();
    });

    it('backoffice sin PUBLIC_PORTAL_URL: sin enlace (la ruta no existe en ese despliegue)', () => {
      configurar({ superficie: 'backoffice', urlPortal: '' });
      expect(q(montar().el, 'lnk-declaracion-accesibilidad')).toBeNull();
    });

    it('portal: la ruta del propio despliegue, en la misma pestaña, y cierra el panel', () => {
      configurar({ superficie: 'portal', urlPortal: '' });
      const { el } = montar();
      const enlace = q<HTMLAnchorElement>(el, 'lnk-declaracion-accesibilidad');
      expect(enlace.getAttribute('href')).toBe('/accesibilidad');
      expect(enlace.hasAttribute('target')).toBe(false);
      const cerrar = vi.spyOn(TestBed.inject(PanelAccesibilidadService), 'cerrar');
      enlace.click();
      expect(cerrar).toHaveBeenCalledTimes(1);
    });
  });
});

describe('panel-accesibilidad.logica: anuncios y mensajes', () => {
  it('describe cada cambio con su frase y nada si no cambió nada', () => {
    const base = PREFERENCIAS_POR_DEFECTO;
    expect(anuncioCambio(base, base)).toBe('');
    expect(anuncioCambio(base, { ...base, texto: 'muy_grande' })).toBe('Tamaño del texto: muy grande.');
    expect(anuncioCambio(base, { ...base, enlaces: 'subrayados', espaciado: 'amplio' })).toBe('Espaciado de lectura activado. Enlaces subrayados.');
    expect(anuncioCambio({ ...base, enlaces: 'subrayados', espaciado: 'amplio' }, base)).toBe('Espaciado de lectura desactivado. Enlaces sin subrayar.');
    expect(anuncioCambio(base, { ...base, movimiento: 'reducido' })).toBe('Movimiento reducido.');
    expect(anuncioCambio({ ...base, movimiento: 'reducido' }, base)).toBe('El movimiento sigue la configuración de tu dispositivo.');
    expect(anuncioCambio(base, { ...base, voz: { ...base.voz, velocidad: 0.75 } })).toBe('Velocidad de la voz: lenta.');
    expect(anuncioCambio(base, { ...base, voz: { ...base.voz, motor: 'dispositivo' } })).toBe('Voz de tu dispositivo.');
    expect(anuncioCambio({ ...base, voz: { ...base.voz, motor: 'qtpillo' } }, base)).toBe('Voz automática.');
    expect(anuncioCambio(base, { ...base, voz: { ...base.voz, leer_seleccion: true } })).toBe('Lectura de lo que selecciones activada.');
    expect(anuncioCambio({ ...base, contraste: 'alto' }, base)).toBe('Contraste alto desactivado.');
    expect(anuncioTema('sistema')).toBe('Tema: como tu dispositivo.');
    expect(anuncioTema('claro')).toBe('Tema claro.');
  });

  it('las tres voces son las de la preferencia y su ayuda dice con honestidad qué sale del equipo', () => {
    expect(OPCIONES_MOTOR.map((o) => o.valor)).toEqual([...MOTORES_VOZ]);
    const ayuda = Object.fromEntries(OPCIONES_MOTOR.map((o) => [o.valor, o.ayuda]));
    expect(ayuda['dispositivo']).toContain('El texto no sale de él');
    expect(ayuda['qtpillo']).toContain('No guardamos ni el texto ni el audio');
    expect(ayuda['qtpillo']).toContain('internet');
    expect(ayuda['automatica']).toContain('el texto va a nuestro servidor');
  });

  it('compatible con el asistente: solo con el estado, mensaje en las fallas y nada mientras lee', () => {
    expect(mensajeLector('inactivo')).toBeNull();
    expect(mensajeLector('leyendo')).toBeNull();
    expect(mensajeLector('en_pausa')).toBeNull();
    expect(mensajeLector('preparando')).toBe('Preparando la voz…');
    expect(mensajeLector('no_disponible')).toContain('no puede leer en voz alta');
    for (const estado of ['sin_voz', 'no_disponible']) expect(mensajeLector(estado)).toContain('TalkBack en Android o VoiceOver en iPhone');
    expect(mensajeLector('error')).toContain('Intenta de nuevo');
  });

  it('cada aviso tiene su mensaje accionable; los cambios de voz solo durante la lectura y las fallas solo sin ella', () => {
    for (const aviso of AVISOS) {
      const cambio = aviso.startsWith('cambio_');
      const texto = mensajeLector(cambio ? 'leyendo' : 'error', aviso)!;
      expect(texto, aviso).toBeTruthy();
      expect(texto, aviso).not.toMatch(/[!¡%]/);
      expect(texto, aviso).not.toMatch(VOCABULARIO_MOTOR);
      // Un cambio de voz fuera de la lectura o una falla vieja durante ella no se dicen.
      expect(mensajeLector(cambio ? 'inactivo' : 'leyendo', aviso), aviso).toBeNull();
    }
    expect(mensajeLector('sin_voz', 'sin_voz_dispositivo')).toContain('TalkBack');
    expect(mensajeLector('error', 'qtpillo_sin_conexion')).toContain('necesita internet');
    expect(mensajeLector('error', 'qtpillo_limite')).toContain('en un momento');
    expect(mensajeLector('error', 'qtpillo_no_disponible')).toContain('Elige la voz de tu dispositivo');
    expect(mensajeLector('en_pausa', 'cambio_a_dispositivo')).toContain('Seguimos con la voz de tu dispositivo');
  });

  it('sin la voz de QTPillo en el despliegue nunca la sugiere', () => {
    for (const aviso of AVISOS) {
      for (const estado of ESTADOS) expect(mensajeLector(estado, aviso, { vozQtpillo: false }) ?? '', `${estado}/${aviso}`).not.toContain('Elige la voz de QTPillo');
    }
    expect(mensajeLector('sin_voz', 'sin_voz_dispositivo', { vozQtpillo: false })).toContain('TalkBack');
    expect(mensajeLector('no_disponible', 'sin_sintesis', { vozQtpillo: false })).toContain('no puede leer en voz alta');
  });

  it('cada interruptor pide el cambio correcto y lee su estado', () => {
    for (const interruptor of INTERRUPTORES) {
      const activo = { ...PREFERENCIAS_POR_DEFECTO, ...interruptor.cambio(true) } as typeof PREFERENCIAS_POR_DEFECTO;
      expect(interruptor.activo(activo)).toBe(true);
      expect(interruptor.activo({ ...activo, ...interruptor.cambio(false) } as typeof PREFERENCIAS_POR_DEFECTO)).toBe(false);
      expect(interruptor.activo(PREFERENCIAS_POR_DEFECTO)).toBe(false);
    }
  });
});
