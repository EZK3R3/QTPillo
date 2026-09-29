import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { LectorPaginaService } from '../accesibilidad/lector-pagina.service';
import { problemasDeVocabulario, volcarTextoYAtributos } from '../institucional/vocabulario.fixtures';
import { SUPERFICIE, URL_PORTAL } from '../superficie/superficie-activa';
import { AsistenteCliente, ErrorTransmision } from './asistente.cliente';
import type { ConsultaAsistente, EventoAsistente, Llamada } from './asistente.logica';
import { AsistentePanelComponent, type MotivoCierre } from './asistente-panel.component';
import { AsistenteService } from './asistente.service';

@Component({ selector: 'qx-vacia-panel', template: '<p>pantalla</p>' })
class VaciaComponent {}

type Emisor = (evento: EventoAsistente) => void;
type Guion = (emitir: Emisor, senal: AbortSignal) => Promise<void>;

const MOTOR = { modelo: 'innti-dev', degradado: false, audiencia: 'publico' as const, prompt_version: 'a1b2c3d4e5f6' };
const fin = (extra: Partial<EventoAsistente> = {}): EventoAsistente => ({ tipo: 'fin', motivo: 'completo', enlaces: [], sugerencias: [], fuentes: [], motor: MOTOR, ...extra });
const texto = (t: string): EventoAsistente => ({ tipo: 'texto', texto: t });
const responde =
  (...eventos: EventoAsistente[]): Guion =>
  async (emitir) => {
    for (const e of eventos) emitir(e);
  };
const cuelga =
  (...antes: EventoAsistente[]): Guion =>
  (emitir, senal) => {
    for (const e of antes) emitir(e);
    return new Promise((_r, rechazar) => senal.addEventListener('abort', () => rechazar(new ErrorTransmision('detenido'))));
  };

interface Opciones {
  readonly superficie?: 'portal' | 'backoffice' | 'todo';
  readonly urlPortal?: string;
  readonly movil?: boolean;
  readonly ruta?: string;
}

describe('AsistentePanelComponent', () => {
  let guiones: Guion[];
  let consultas: ConsultaAsistente[];
  let lector: { estado: ReturnType<typeof signal<string>>; leerTexto: ReturnType<typeof vi.fn>; detener: ReturnType<typeof vi.fn> };

  async function montar(opciones: Opciones = {}) {
    guiones = [];
    consultas = [];
    lector = { estado: signal('inactivo'), leerTexto: vi.fn(async () => 'leyendo'), detener: vi.fn() };
    const oyentes: ((e: { matches: boolean }) => void)[] = [];
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: opciones.movil ?? false, addEventListener: (_t: string, f: (e: { matches: boolean }) => void) => oyentes.push(f), removeEventListener: vi.fn() })),
    );
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: VaciaComponent }]),
        {
          provide: AsistenteCliente,
          useValue: {
            configurado: true,
            transmitir: async (consulta: ConsultaAsistente, alEvento: Emisor, senal: AbortSignal) => {
              consultas.push(structuredClone(consulta));
              const guion = guiones.shift();
              if (!guion) throw new Error('sin guion');
              await guion(alEvento, senal);
            },
          },
        },
        { provide: LectorPaginaService, useValue: lector },
        { provide: SUPERFICIE, useValue: opciones.superficie ?? 'todo' },
        { provide: URL_PORTAL, useValue: opciones.urlPortal ?? '' },
      ],
    });
    await TestBed.inject(Router).navigateByUrl(opciones.ruta ?? '/');
    const fixture = TestBed.createComponent(AsistentePanelComponent);
    const cierres: MotivoCierre[] = [];
    fixture.componentInstance.cerrar.subscribe((m) => cierres.push(m));
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, cierres, servicio: TestBed.inject(AsistenteService), cambiarAMovil: (m: boolean) => oyentes.forEach((f) => f({ matches: m })) };
  }

  afterEach(() => vi.unstubAllGlobals());

  const $ = (el: HTMLElement, testid: string) => el.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  const $$ = (el: HTMLElement, testid: string) => [...el.querySelectorAll<HTMLElement>(`[data-testid="${testid}"]`)];
  const texto$ = (el: HTMLElement | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

  async function escribir(fixture: ComponentFixture<AsistentePanelComponent>, valor: string, tecla: Partial<KeyboardEventInit> | null = { key: 'Enter' }) {
    const campo = (fixture.nativeElement as HTMLElement).querySelector('textarea')!;
    campo.value = valor;
    campo.dispatchEvent(new Event('input'));
    if (tecla) campo.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...tecla }));
    await fixture.whenStable();
  }

  it('escritorio: diálogo no modal con título, aviso de IA, bienvenida con privacidad, sugerencias y foco en el campo (AS-R03, AS-R16)', async () => {
    const { el } = await montar({ ruta: '/infracciones' });
    const panel = $(el, 'asistente-panel')!;
    expect(panel.getAttribute('role')).toBe('dialog');
    expect(panel.getAttribute('aria-modal')).toBe('false');
    expect(panel.id).toBe('qx-panel-asistente');
    expect(el.querySelector(`#${panel.getAttribute('aria-labelledby')}`)?.textContent).toBe('Asistente QTPillo');
    expect(texto$($(el, 'asistente-aviso-ia'))).toBe('Con inteligencia artificial de Innti. Puede equivocarse.');
    const bienvenida = texto$($(el, 'asistente-bienvenida'));
    // A-06: se dice que la pregunta pasa por el servicio de IA de Quipux y que QTPillo no guarda la conversación.
    expect(bienvenida).toContain('Tu pregunta pasa por el servicio de inteligencia artificial de Quipux (Innti) para responderte.');
    expect(bienvenida).toContain('Puedo equivocarme: confirma lo importante en las páginas de QTPillo.');
    expect(bienvenida).toContain('QTPillo no guarda la conversación.');
    expect(bienvenida).toContain('Antes de enviar tu pregunta, ocultamos placas, correos, teléfonos y documentos.');
    expect($$(el, 'asistente-sugerencia-0').concat($$(el, 'asistente-sugerencia-2')).map(texto$)).toEqual([
      '¿Cuánto cuesta la multa por estacionar en un sitio prohibido?',
      '¿Tengo pico y placa hoy en Medellín?',
    ]);
    expect(texto$($(el, 'asistente-privacidad'))).toBe(
      'Tu pregunta pasa por la inteligencia artificial de Quipux (Innti). No escribas datos personales. Ocultamos placas, correos, teléfonos y documentos antes de enviar. Política de privacidad',
    );
    expect($(el, 'asistente-politica')?.getAttribute('href')).toBe('/privacidad/politica');
    const campo = el.querySelector('textarea')!;
    expect(el.querySelector(`label[for="${campo.id}"]`)?.textContent).toBe('Escribe tu pregunta');
    expect(campo.getAttribute('maxlength')).toBe('1000');
    expect(campo.getAttribute('aria-describedby')).toBe($(el, 'asistente-privacidad')?.id);
    expect(document.activeElement).toBe(campo);
    expect(($(el, 'btn-asistente-enviar') as HTMLButtonElement).disabled).toBe(true);
    // Sin vocabulario del motor ni porcentajes en lo que ve el público.
    expect(problemasDeVocabulario(volcarTextoYAtributos(el))).toEqual([]);
  });

  it('móvil: modal a pantalla completa con el foco atrapado y en el título; Esc y «Cerrar» cierran', async () => {
    const { el, cierres, cambiarAMovil, fixture } = await montar({ movil: true });
    const panel = $(el, 'asistente-panel')!;
    const anclas = () => [...el.querySelectorAll('.cdk-focus-trap-anchor')].map((a) => a.getAttribute('tabindex'));
    expect(panel.getAttribute('aria-modal')).toBe('true');
    expect(anclas()).toEqual(['0', '0']);
    expect(document.activeElement).toBe($(el, 'asistente-titulo'));
    el.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    $(el, 'btn-asistente-cerrar')!.click();
    expect(cierres).toEqual(['usuario', 'usuario']);
    cambiarAMovil(false);
    await fixture.whenStable();
    expect(panel.getAttribute('aria-modal')).toBe('false');
    expect(anclas()).toEqual([null, null]);
  });

  it('Enter envía, Mayús+Enter no; el campo se vacía; contador desde 800 caracteres (AC-03.3)', async () => {
    const { fixture, el } = await montar();
    guiones.push(responde(texto('Hola.'), fin()));
    await escribir(fixture, 'Primera línea', { key: 'Enter', shiftKey: true });
    expect(consultas).toHaveLength(0);
    await escribir(fixture, 'x'.repeat(850), null);
    expect(texto$($(el, 'asistente-contador'))).toBe('850 de 1000 caracteres');
    await escribir(fixture, '¿Cómo reporto?');
    expect(consultas).toHaveLength(1);
    expect(el.querySelector('textarea')!.value).toBe('');
    expect($(el, 'asistente-contador')).toBeNull();
    expect($(el, 'asistente-bienvenida')).toBeNull();
    expect(texto$($(el, 'asistente-mensaje-persona'))).toBe('Tú: ¿Cómo reporto?');
  });

  it('el formulario también envía con el botón; una sugerencia se envía al pulsarla (AC-06.1)', async () => {
    const { fixture, el } = await montar();
    guiones.push(responde(texto('Uno.'), fin({ sugerencias: ['¿Y después qué pasa?'] })));
    $(el, 'asistente-sugerencia-0')!.click();
    await fixture.whenStable();
    expect(consultas[0]?.mensajes).toEqual([{ rol: 'usuario', texto: '¿Cómo reporto una infracción?' }]);
    guiones.push(responde(texto('Dos.'), fin()));
    $(el, 'asistente-seguimiento-0')!.click();
    await fixture.whenStable();
    expect(consultas[1]?.mensajes.at(-1)).toEqual({ rol: 'usuario', texto: '¿Y después qué pasa?' });
    guiones.push(responde(texto('Tres.'), fin()));
    await escribir(fixture, 'Por botón', null);
    el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await fixture.whenStable();
    expect(consultas).toHaveLength(3);
    // Solo la última respuesta ofrece preguntas de seguimiento.
    expect($$(el, 'asistente-seguimiento-0')).toHaveLength(0);
  });

  it('mientras responde: escribiendo, aria-busy y Detener; detenida conserva lo recibido y ofrece reintentar (AC-03.4, AC-04.2)', async () => {
    const { fixture, el, servicio } = await montar();
    guiones.push(cuelga());
    await escribir(fixture, 'Pregunta');
    expect($(el, 'asistente-escribiendo')).not.toBeNull();
    expect(texto$($(el, 'asistente-escribiendo'))).toBe('El asistente está escribiendo');
    expect($(el, 'asistente-conversacion')?.getAttribute('aria-busy')).toBe('true');
    expect($(el, 'btn-asistente-enviar')).toBeNull();
    const detener = vi.spyOn(servicio, 'detener');
    $(el, 'btn-asistente-detener')!.click();
    await fixture.whenStable();
    expect(detener).toHaveBeenCalled();
    expect(texto$($(el, 'asistente-detenida'))).toBe('Detuviste esta respuesta.');
    expect($(el, 'asistente-conversacion')?.getAttribute('aria-busy')).toBe('false');
    guiones.push(responde(texto('Ahora sí.'), fin()));
    $(el, 'btn-asistente-reintentar')!.click();
    await fixture.whenStable();
    expect(texto$($(el, 'asistente-respuesta-texto'))).toBe('Ahora sí.');
  });

  it('respuesta completa: Markdown con enlaces solo permitidos, fichas «Ir a …», «Según: …», Escuchar y Copiar (AC-03.5, AC-05.1)', async () => {
    const { fixture, el } = await montar();
    guiones.push(
      responde(
        texto('Mira [esto](https://evil.test) y [el panel](/backoffice), o ve a [Verificar](/verificar).\n\n1. Uno\n2. Dos'),
        fin({ enlaces: [{ ruta: '/verificar', etiqueta: 'Verificar un expediente' }], fuentes: [{ id: 'guia.pasos', titulo: 'Guía de uso' }, { id: 'guia.estados', titulo: 'Estados' }] }),
      ),
    );
    await escribir(fixture, '¿Cómo verifico?');
    const respuesta = $(el, 'asistente-respuesta-texto')!;
    expect([...respuesta.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/verificar']);
    expect(texto$(respuesta)).toContain('Mira esto y el panel, o ve a Verificar');
    expect(respuesta.querySelectorAll('ol li')).toHaveLength(2);
    const [ficha] = $$(el, 'asistente-enlace');
    expect(texto$(ficha!)).toBe('Ir a Verificar un expediente');
    expect(ficha?.getAttribute('href')).toBe('/verificar');
    expect(texto$($(el, 'asistente-fuentes'))).toBe('Según: Guía de uso · Estados');
    expect(texto$($(el, 'btn-asistente-escuchar'))).toBe('Escuchar');
    expect(texto$($(el, 'btn-asistente-copiar'))).toBe('Copiar');
    expect($(el, 'asistente-mensaje-asistente')?.getAttribute('data-estado')).toBe('completa');
  });

  it('mientras llega el texto ningún enlace está activo', async () => {
    const { fixture, el } = await montar();
    guiones.push(cuelga(texto('Ve a [Verificar](/verificar)')));
    await escribir(fixture, 'Hola');
    expect($(el, 'asistente-respuesta-texto')?.querySelector('a')).toBeNull();
    expect($(el, 'btn-asistente-escuchar')).toBeNull();
  });

  it('herramienta en curso con texto humano; guía sin IA; nota de la placa oculta (AC-07.4, AS-R13)', async () => {
    const { fixture, el, servicio } = await montar();
    let liberar!: () => void;
    servicio.usarEjecutor(() => new Promise((r) => (liberar = () => r({ disponible: true }))));
    const llamada: Llamada = { id: 'c1', nombre: 'consultar_pico_y_placa', argumentos: { ciudad: 'Medellín', placa: '[PLACA_1]' } };
    guiones.push(responde({ tipo: 'herramientas', llamadas: [llamada] }, fin({ motivo: 'herramientas' })));
    guiones.push(responde(texto('Hoy no tienes pico y placa.'), fin({ motivo: 'degradado', motor: { ...MOTOR, modelo: null, degradado: true } })));
    await escribir(fixture, '¿Mi placa ABC123 tiene pico y placa?');
    await vi.waitFor(() => expect($(el, 'asistente-herramienta')).not.toBeNull());
    expect(texto$($(el, 'asistente-herramienta'))).toBe('Calculando pico y placa en tu teléfono. Tu placa no sale de él.');
    expect(texto$($(el, 'asistente-mensaje-persona'))).toContain('ABC123');
    expect(texto$($(el, 'asistente-nota-privacidad'))).toBe('Enviamos tu mensaje sin tu placa.');
    liberar();
    await vi.waitFor(() => expect($(el, 'asistente-guia-sin-ia')).not.toBeNull());
    await fixture.whenStable();
    expect(texto$($(el, 'asistente-guia-sin-ia'))).toBe('Respuesta de la guía, sin IA');
    expect(JSON.stringify(consultas)).not.toContain('ABC123');
  });

  it('errores: 429 con los segundos y código corto sin reintento; corte con «Intentar de nuevo»', async () => {
    const { fixture, el, servicio } = await montar();
    guiones.push(async () => Promise.reject(new ErrorTransmision('limite_asistente', 429, 30)));
    await escribir(fixture, 'Uno');
    expect(texto$($(el, 'asistente-error'))).toBe('Hiciste muchas preguntas seguidas. Intenta de nuevo en 30 segundos. Código ASI-LIMITE');
    expect($(el, 'btn-asistente-reintentar')).toBeNull();
    guiones.push(responde(texto('Parcial'), { tipo: 'error', code: 'motor_interrumpido' }));
    await escribir(fixture, 'Dos');
    expect(texto$($$(el, 'asistente-error').at(-1)!)).toContain('Código ASI-CORTE');
    expect(texto$($$(el, 'asistente-respuesta-texto').at(-1)!)).toBe('Parcial');
    const reintentar = vi.spyOn(servicio, 'reintentar');
    guiones.push(responde(texto('Completa.'), fin()));
    $(el, 'btn-asistente-reintentar')!.click();
    expect(reintentar).toHaveBeenCalled();
    await vi.waitFor(() => expect(servicio.estado()).toBe('inactivo'));
    await fixture.whenStable();
    expect(texto$($$(el, 'asistente-respuesta-texto').at(-1)!)).toBe('Completa.');
  });

  it('Escuchar lee la respuesta con la voz local y alterna a «Detener lectura»; sin voz explica la alternativa', async () => {
    const { fixture, el } = await montar();
    guiones.push(responde(texto('**Sí**, hoy aplica.'), fin()));
    await escribir(fixture, 'Pregunta');
    $(el, 'btn-asistente-escuchar')!.click();
    await fixture.whenStable();
    expect(lector.leerTexto).toHaveBeenCalledWith('Sí, hoy aplica.');
    lector.estado.set('leyendo');
    await fixture.whenStable();
    const boton = $(el, 'btn-asistente-escuchar')!;
    expect(texto$(boton)).toBe('Detener lectura');
    expect(boton.getAttribute('aria-pressed')).toBe('true');
    boton.click();
    expect(lector.detener).toHaveBeenCalledTimes(1);
    lector.estado.set('inactivo');
    await fixture.whenStable();
    expect(texto$($(el, 'btn-asistente-escuchar'))).toBe('Escuchar');
    lector.leerTexto.mockResolvedValueOnce('sin_voz');
    $(el, 'btn-asistente-escuchar')!.click();
    await fixture.whenStable();
    expect(texto$($(el, 'asistente-aviso-accion'))).toContain('TalkBack');
  });

  it('mientras la voz se prepara (preparando) el botón ya ofrece «Detener lectura» y un cambio de motor no lo apaga', async () => {
    const { fixture, el } = await montar();
    guiones.push(responde(texto('Hoy aplica.'), fin()));
    await escribir(fixture, 'Pregunta');
    let empezar!: (estado: string) => void;
    lector.leerTexto.mockImplementationOnce(() => new Promise((r) => (empezar = r)));
    $(el, 'btn-asistente-escuchar')!.click();
    lector.estado.set('preparando');
    await fixture.whenStable();
    expect(texto$($(el, 'btn-asistente-escuchar'))).toBe('Detener lectura');
    empezar('leyendo');
    lector.estado.set('leyendo');
    await fixture.whenStable();
    lector.estado.set('preparando');
    await fixture.whenStable();
    expect(texto$($(el, 'btn-asistente-escuchar'))).toBe('Detener lectura');
    $(el, 'btn-asistente-escuchar')!.click();
    expect(lector.detener).toHaveBeenCalledTimes(1);
  });

  it('Copiar copia el texto plano y confirma; si el navegador no deja, lo dice', async () => {
    const writeText = vi.fn(async (_texto: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      const { fixture, el } = await montar();
      guiones.push(responde(texto('Ve a [Verificar](/verificar).'), fin()));
      await escribir(fixture, 'Pregunta');
      $(el, 'btn-asistente-copiar')!.click();
      await fixture.whenStable();
      expect(writeText).toHaveBeenCalledWith('Ve a Verificar.');
      expect(texto$($(el, 'btn-asistente-copiar'))).toBe('Copiado');
      writeText.mockRejectedValueOnce(new Error('denegado'));
      $(el, 'btn-asistente-copiar')!.click();
      await fixture.whenStable();
      expect(texto$($(el, 'asistente-aviso-accion'))).toBe('No pudimos copiar la respuesta en este navegador.');
    } finally {
      delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });

  it('en móvil, seguir un enlace interno cierra el panel; en escritorio no (AC-05.2)', async () => {
    const movil = await montar({ movil: true });
    guiones.push(responde(texto('Ve a [Verificar](/verificar).'), fin({ enlaces: [{ ruta: '/verificar', etiqueta: 'Verificar un expediente' }] })));
    await escribir(movil.fixture, 'Pregunta');
    $(movil.el, 'asistente-enlace')!.click();
    $(movil.el, 'asistente-respuesta-texto')!.querySelector('a')!.click();
    $(movil.el, 'asistente-politica')!.click();
    expect(movil.cierres).toEqual(['navegacion', 'navegacion', 'navegacion']);
    await movil.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/privacidad/politica');
    TestBed.resetTestingModule();

    const escritorio = await montar();
    guiones.push(responde(texto('Hola.'), fin({ enlaces: [{ ruta: '/verificar', etiqueta: 'Verificar un expediente' }] })));
    await escribir(escritorio.fixture, 'Pregunta');
    $(escritorio.el, 'asistente-enlace')!.click();
    expect(escritorio.cierres).toEqual([]);
  });

  it('superficie backoffice: saludo y sugerencias del personal; rutas ciudadanas y la política abren el portal', async () => {
    const { fixture, el } = await montar({ superficie: 'backoffice', urlPortal: 'https://app.qtpillo.com', ruta: '/backoffice' });
    expect(texto$($(el, 'asistente-bienvenida'))).toContain('La IA sugiere, no dictamina');
    expect(texto$($(el, 'asistente-sugerencia-0'))).toBe('¿Qué reviso antes de aprobar un reporte?');
    const politica = $(el, 'asistente-politica')!;
    expect(politica.getAttribute('href')).toBe('https://app.qtpillo.com/privacidad/politica');
    expect(politica.getAttribute('target')).toBe('_blank');
    guiones.push(responde(texto('Mira.'), fin({ enlaces: [{ ruta: '/como-funciona', etiqueta: 'Cómo funciona' }, { ruta: '/backoffice/metricas', etiqueta: 'Métricas' }] })));
    await escribir(fixture, 'Pregunta');
    const [portal, metricas] = $$(el, 'asistente-enlace');
    expect(portal?.getAttribute('href')).toBe('https://app.qtpillo.com/como-funciona');
    expect(portal?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(metricas?.getAttribute('href')).toBe('/backoffice/metricas');
  });

  it('backoffice sin PUBLIC_PORTAL_URL: la política queda como texto', async () => {
    const { el } = await montar({ superficie: 'backoffice', ruta: '/backoffice' });
    expect($(el, 'asistente-politica')).toBeNull();
  });

  it('«Nueva conversación» vacía la conversación; cerrar el panel detiene la respuesta en curso', async () => {
    const { fixture, el, servicio } = await montar();
    guiones.push(responde(texto('Hola.'), fin()));
    await escribir(fixture, 'Pregunta');
    $(el, 'btn-asistente-nueva')!.click();
    await fixture.whenStable();
    expect($(el, 'asistente-bienvenida')).not.toBeNull();
    expect($$(el, 'asistente-mensaje-persona')).toHaveLength(0);
    const detener = vi.spyOn(servicio, 'detener');
    fixture.destroy();
    expect(detener).toHaveBeenCalled();
  });
});
