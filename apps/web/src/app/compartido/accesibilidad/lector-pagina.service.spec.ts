import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { PUERTO_MEDICION, type EventoUso } from '../medicion/puerto-medicion';
import type { MotorVoz, VelocidadVoz } from './accesibilidad.logica';
import { FRASE_MUESTRA, LectorPaginaService } from './lector-pagina.service';
import { ESPERA_INICIO_MS } from './motor-dispositivo';
import { TOKEN_SESION_VOZ, VOZ_API_URL } from './motor-qtpillo';
import { PreferenciasAccesibilidadService } from './preferencias-accesibilidad.service';
import { REGISTRO_LECTOR } from './registro-lector';
import {
  AGENTE_ANDROID,
  ContextoFalso,
  EnunciadoFalso,
  VOZ_COLOMBIA,
  apiVozFalsa,
  respuestaVoz,
  sintesisFalsa,
  vaciar,
  type LlamadaVoz,
  type VozFalsa,
} from './voz.fixtures';

@Component({ selector: 'qx-vacia', template: '' })
class VaciaComponent {}

interface Escenario {
  voces?: VozFalsa[];
  api?: boolean;
  android?: boolean;
  sinSintesis?: boolean;
  enLinea?: boolean;
  motor?: MotorVoz;
  velocidad?: VelocidadVoz;
  token?: string | null;
  audio?: (llamada: LlamadaVoz) => unknown;
}

const ANDROID_ES_US: VozFalsa = { name: 'es_US', lang: 'es_US', localService: true };
const microtareas = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

describe('LectorPaginaService (R3.7, R3.8; DA-74, DA-75)', () => {
  let eventos: EventoUso[];
  let main: HTMLElement;
  let envoltura: HTMLElement;

  function montar(e: Escenario = {}) {
    const falsa = sintesisFalsa(e.voces ?? [VOZ_COLOMBIA]);
    vi.stubGlobal('speechSynthesis', e.sinSintesis ? undefined : falsa.sintesis);
    vi.stubGlobal('SpeechSynthesisUtterance', EnunciadoFalso);
    vi.stubGlobal('AudioContext', ContextoFalso);
    const api = apiVozFalsa(e.audio);
    vi.stubGlobal('fetch', api.fetch);
    if (e.android) Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => AGENTE_ANDROID });
    if (e.enLinea === false) Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'otra', component: VaciaComponent }]),
        { provide: PUERTO_MEDICION, useValue: { registrar: (ev: EventoUso) => eventos.push(ev) } },
        { provide: VOZ_API_URL, useValue: e.api === false ? '' : 'https://api.ejemplo.test' },
        { provide: TOKEN_SESION_VOZ, useValue: async () => e.token ?? null },
      ],
    });
    const ajustes = TestBed.inject(PreferenciasAccesibilidadService);
    ajustes.actualizar({ voz: { motor: e.motor ?? 'automatica', velocidad: e.velocidad ?? 1 } });
    eventos.length = 0;
    const lector = TestBed.inject(LectorPaginaService);
    return { lector, falsa, api, ajustes, ctx: () => ContextoFalso.creados.at(-1)! };
  }

  beforeEach(() => {
    eventos = [];
    localStorage.clear();
    ContextoFalso.creados = [];
    envoltura = document.createElement('div');
    main = document.createElement('main');
    main.innerHTML = '<h1>Mis reportes</h1><p>Primera frase. Segunda frase.</p><p class="qx-visually-hidden">Oculto</p>';
    envoltura.appendChild(main);
    document.body.appendChild(envoltura);
  });

  afterEach(() => {
    TestBed.inject(LectorPaginaService).detener();
    TestBed.resetTestingModule();
    envoltura.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    delete (navigator as { userAgent?: string }).userAgent;
    delete (navigator as { onLine?: boolean }).onLine;
    localStorage.clear();
  });

  describe('sin con qué leer', () => {
    it('sin síntesis ni API: no_disponible desde el reposo; leer lo dice con sin_sintesis', async () => {
      const { lector } = montar({ sinSintesis: true, api: false });
      expect(lector.estado()).toBe('no_disponible');
      expect(await lector.leer()).toBe('no_disponible');
      expect(lector.aviso()).toBe('sin_sintesis');
      expect(lector.modo()).toBeNull();
      lector.detener();
      expect(lector.estado()).toBe('no_disponible');
    });

    it('solo voces remotas y sin API: sin_voz, sin hablar ni medir', async () => {
      const { lector, falsa } = montar({ voces: [{ name: 'Google español', lang: 'es-ES', localService: false }], api: false });
      expect(lector.estado()).toBe('inactivo');
      expect(await lector.leer()).toBe('sin_voz');
      expect(lector.aviso()).toBe('sin_voz_dispositivo');
      expect(falsa.dichos()).toEqual([]);
      expect(eventos).toEqual([]);
    });

    it('preferencia qtpillo sin API: no_disponible con qtpillo_no_disponible', async () => {
      const { lector, falsa } = montar({ motor: 'qtpillo', api: false });
      expect(await lector.leer()).toBe('no_disponible');
      expect(lector.aviso()).toBe('qtpillo_no_disponible');
      expect(falsa.dichos()).toEqual([]);
    });

    it('una página sin texto: inactivo', async () => {
      const { lector } = montar();
      main.innerHTML = '<p aria-hidden="true">Decorativo</p>';
      expect(await lector.leer()).toBe('inactivo');
      expect(await lector.leerTexto('   ')).toBe('inactivo');
    });
  });

  describe('voz del dispositivo', () => {
    it('regresión del diálogo: con qx-root aria-hidden la página se lee, y la frase sale dentro del gesto (sin esperas)', async () => {
      envoltura.setAttribute('aria-hidden', 'true');
      const { lector, falsa } = montar({ velocidad: 1.25 });
      const lectura = lector.leer();
      expect(falsa.dichos().map((e) => e.text)).toEqual(['Mis reportes']);
      expect(lector.estado()).toBe('preparando');
      expect(lector.motor()).toBe('dispositivo');
      falsa.empezar();
      expect(await lectura).toBe('leyendo');
      expect(falsa.dichos()[0]).toMatchObject({ lang: 'es-CO', rate: 1.25 });
      expect(eventos).toEqual([{ tipo: 'accesibilidad', preferencia: 'lector_voz' }]);
    });

    it('lee frase a frase, resalta el tramo, lleva la posición y usa la velocidad vigente en cada frase', async () => {
      const { lector, falsa, ajustes } = montar();
      const lectura = lector.leer();
      falsa.empezar();
      await lectura;
      expect(lector.modo()).toBe('pagina');
      expect(lector.posicion()).toEqual({ actual: 1, total: 2 });
      expect(main.querySelector('h1')!.hasAttribute('data-leyendo')).toBe(true);

      falsa.terminar();
      ajustes.actualizar({ voz: { velocidad: 0.75 } });
      expect(falsa.dichos()[1]).toMatchObject({ text: 'Primera frase.', rate: 1 });
      expect(lector.posicion()).toEqual({ actual: 2, total: 2 });
      expect(main.querySelector('h1')!.hasAttribute('data-leyendo')).toBe(false);
      expect(main.querySelector('p')!.hasAttribute('data-leyendo')).toBe(true);
      falsa.terminar();
      expect(falsa.dichos()[2]).toMatchObject({ text: 'Segunda frase.', rate: 0.75 });
      falsa.terminar();
      expect(falsa.dichos()).toHaveLength(3);
      expect(lector.estado()).toBe('inactivo');
      expect(lector.modo()).toBeNull();
      expect(lector.posicion()).toBeNull();
      expect(main.querySelector('[data-leyendo]')).toBeNull();
      expect(eventos).toHaveLength(1);
    });

    it('si las voces llegan tarde, espera voiceschanged y entonces habla', async () => {
      const voces: VozFalsa[] = [];
      const { lector, falsa } = montar({ voces, api: false });
      const lectura = lector.leer();
      expect(falsa.dichos()).toEqual([]);
      voces.push({ name: 'Local', lang: 'es_US', localService: true });
      falsa.anunciarVoces();
      await vaciar();
      expect(falsa.dichos()[0]?.lang).toBe('es_US');
      falsa.empezar();
      expect(await lectura).toBe('leyendo');
    });

    it('pausar corta y recuerda la frase; continuar la repite; un fin atrasado se ignora', async () => {
      const { lector, falsa } = montar({ api: false });
      const lectura = lector.leer();
      falsa.empezar();
      await lectura;
      const interrumpido = falsa.dichos()[0]!;
      lector.pausar();
      expect(lector.estado()).toBe('en_pausa');
      expect(falsa.sintesis.cancel).toHaveBeenCalled();
      interrumpido.onend?.();
      expect(falsa.dichos()).toHaveLength(1);
      lector.pausar();

      lector.continuar();
      expect(lector.estado()).toBe('leyendo');
      expect(falsa.dichos().map((e) => e.text)).toEqual(['Mis reportes', 'Mis reportes']);
      lector.continuar();
      expect(falsa.dichos()).toHaveLength(2);
    });

    it('pausar antes de que suene resuelve en_pausa; continuar empieza', async () => {
      const { lector, falsa } = montar({ api: false });
      const lectura = lector.leer();
      lector.pausar();
      expect(await lectura).toBe('en_pausa');
      lector.continuar();
      expect(lector.estado()).toBe('preparando');
      falsa.empezar();
      expect(lector.estado()).toBe('leyendo');
    });

    it('anterior y siguiente saltan por tramo, también en pausa', async () => {
      const { lector, falsa } = montar({ api: false });
      const lectura = lector.leer();
      falsa.empezar();
      await lectura;
      lector.siguiente();
      expect(falsa.dichos().at(-1)!.text).toBe('Primera frase.');
      expect(lector.posicion()).toEqual({ actual: 2, total: 2 });
      lector.siguiente();
      expect(falsa.dichos().at(-1)!.text).toBe('Primera frase.');
      lector.anterior();
      expect(falsa.dichos().at(-1)!.text).toBe('Mis reportes');
      lector.anterior();
      expect(falsa.dichos().map((e) => e.text)).toEqual(['Mis reportes', 'Primera frase.', 'Mis reportes', 'Mis reportes']);

      lector.pausar();
      lector.siguiente();
      expect(falsa.dichos()).toHaveLength(4);
      expect(main.querySelector('p')!.hasAttribute('data-leyendo')).toBe(true);
      lector.continuar();
      expect(falsa.dichos().at(-1)!.text).toBe('Primera frase.');
      lector.detener();
      lector.siguiente();
      expect(falsa.dichos()).toHaveLength(5);
    });

    it('al navegar y en pagehide se detiene y quita el resaltado', async () => {
      const { lector, falsa } = montar({ api: false });
      void lector.leer();
      falsa.empezar();
      await TestBed.inject(Router).navigateByUrl('/otra');
      expect(lector.estado()).toBe('inactivo');
      expect(main.querySelector('[data-leyendo]')).toBeNull();
      void lector.leer();
      falsa.empezar();
      window.dispatchEvent(new Event('pagehide'));
      expect(lector.estado()).toBe('inactivo');
    });

    it('muestra la barra (data-no-leer) en la página; detener la quita', async () => {
      const { lector, falsa } = montar({ api: false });
      void lector.leer();
      falsa.empezar();
      await vi.waitFor(() => expect(document.querySelector('[data-testid="barra-lector"]')).not.toBeNull(), { timeout: 10_000 });
      expect(document.querySelector('[data-testid="barra-lector"]')!.hasAttribute('data-no-leer')).toBe(true);
      lector.detener();
      expect(document.querySelector('[data-testid="barra-lector"]')).toBeNull();
    });
  });

  describe('voz de QTPillo', () => {
    it('Android con lista engañosa y API: automática lee con QTPillo, audio desbloqueado en el gesto y precarga de 2 frases', async () => {
      const { lector, falsa, api, ctx } = montar({ android: true, voces: [ANDROID_ES_US], velocidad: 0.75 });
      const lectura = lector.leer();
      expect(ctx().resume).toHaveBeenCalled();
      expect(lector.motor()).toBe('qtpillo');
      await vaciar();
      // La frase en curso y solo la siguiente: 2 peticiones, lo que la API admite por identidad.
      expect(api.audios().map((l) => l.texto)).toEqual(['Mis reportes', 'Primera frase.']);
      expect(JSON.parse(String(api.audios()[0]!.init.body))).toEqual({ version: 1, texto: 'Mis reportes', velocidad: 0.75 });
      expect(api.audios()[0]!.init.credentials).toBe('omit');
      expect(JSON.stringify(api.audios()[0]!.init.headers)).not.toContain('Authorization');
      expect(falsa.dichos()).toEqual([]);
      expect(await lectura).toBe('leyendo');
      expect(eventos).toEqual([{ tipo: 'accesibilidad', preferencia: 'lector_voz' }]);

      ctx().audios()[0]!.terminar();
      await vaciar();
      expect(ctx().audios()).toHaveLength(2);
      expect(api.audios().map((l) => l.texto)).toEqual(['Mis reportes', 'Primera frase.', 'Segunda frase.']);
    });

    it('con la sesión del personal, el audio lleva su token (límite por persona)', async () => {
      const { lector, api } = montar({ android: true, voces: [ANDROID_ES_US], token: 'jwt-validador' });
      void lector.leer();
      await vaciar();
      expect((api.audios()[0]!.init.headers as Record<string, string>)['Authorization']).toBe('Bearer jwt-validador');
    });

    it('pausa real: suspend y resume sin volver a pedir ni recrear el audio', async () => {
      const { lector, api, ctx } = montar({ android: true, voces: [ANDROID_ES_US] });
      const lectura = lector.leer();
      await vaciar();
      await lectura;
      lector.pausar();
      expect(ctx().suspend).toHaveBeenCalled();
      expect(lector.estado()).toBe('en_pausa');
      lector.continuar();
      expect(ctx().resume).toHaveBeenCalledTimes(2);
      expect(lector.estado()).toBe('leyendo');
      await vaciar();
      expect(ctx().audios()).toHaveLength(1);
      expect(api.audios()).toHaveLength(2);

      // Un gesto nuevo con la lectura en pausa corta la frase; al continuar se repite desde la memoria.
      lector.pausar();
      lector.prepararAudio();
      lector.continuar();
      await vaciar();
      expect(ctx().audios()).toHaveLength(2);
      expect(api.audios()).toHaveLength(2);
    });

    it('pausar antes de que llegue el audio: suena congelado y resuelve en_pausa', async () => {
      const { lector, ctx } = montar({ android: true, voces: [ANDROID_ES_US] });
      const lectura = lector.leer();
      lector.pausar();
      await vaciar();
      expect(await lectura).toBe('en_pausa');
      expect(ctx().suspend).toHaveBeenCalled();
      lector.continuar();
      expect(lector.estado()).toBe('leyendo');
    });

    it('detener aborta las peticiones en vuelo, resuelve inactivo y suspende el audio', async () => {
      const { lector, api, ctx } = montar({ android: true, voces: [ANDROID_ES_US], audio: () => 'pendiente' });
      const lectura = lector.leer();
      await vaciar();
      lector.detener();
      expect(await lectura).toBe('inactivo');
      expect(api.audios().every((l) => l.init.signal?.aborted)).toBe(true);
      expect(ctx().suspend).toHaveBeenCalled();
      expect(lector.estado()).toBe('inactivo');
    });

    it('preferencia dispositivo en Android con API: usa el dispositivo y nunca pide audio', async () => {
      const { lector, falsa, api } = montar({ android: true, voces: [ANDROID_ES_US], motor: 'dispositivo' });
      void lector.leer();
      expect(lector.motor()).toBe('dispositivo');
      expect(falsa.dichos()).toHaveLength(1);
      await vaciar();
      expect(api.fetch).not.toHaveBeenCalled();
    });

    it('sin conexión en Android: la voz del dispositivo con aviso cambio_a_dispositivo', async () => {
      const { lector, falsa } = montar({ android: true, voces: [ANDROID_ES_US], enLinea: false });
      void lector.leer();
      expect(lector.motor()).toBe('dispositivo');
      expect(lector.aviso()).toBe('cambio_a_dispositivo');
      expect(falsa.dichos()).toHaveLength(1);
    });
  });

  describe('respaldo entre motores (automática)', () => {
    it('dispositivo → QTPillo desde la MISMA frase cuando la voz no arranca en 4 s', async () => {
      vi.useFakeTimers();
      const { lector, falsa, api } = montar();
      const lectura = lector.leer();
      expect(falsa.dichos().map((e) => e.text)).toEqual(['Mis reportes']);
      await vi.advanceTimersByTimeAsync(ESPERA_INICIO_MS);
      await microtareas();
      expect(lector.motor()).toBe('qtpillo');
      expect(lector.aviso()).toBe('cambio_a_qtpillo');
      expect(api.audios()[0]!.texto).toBe('Mis reportes');
      expect(await lectura).toBe('leyendo');
    });

    it('QTPillo → dispositivo desde la misma frase con un 503', async () => {
      const { lector, falsa } = montar({ android: true, voces: [ANDROID_ES_US], audio: () => respuestaVoz(503, { code: 'voz_no_disponible' }) });
      const lectura = lector.leer();
      expect(lector.motor()).toBe('qtpillo');
      await vaciar();
      expect(lector.motor()).toBe('dispositivo');
      expect(lector.aviso()).toBe('cambio_a_dispositivo');
      expect(falsa.dichos().map((e) => e.text)).toEqual(['Mis reportes']);
      falsa.empezar();
      expect(await lectura).toBe('leyendo');
    });

    it('los dos fallan a mitad de la lectura: error con el último aviso y la barra queda hasta detener', async () => {
      const { lector, falsa } = montar({ audio: () => respuestaVoz(429, { code: 'limite_voz' }, { 'retry-after': '60' }) });
      const lectura = lector.leer();
      falsa.empezar();
      expect(await lectura).toBe('leyendo');
      falsa.terminar();
      falsa.dichos().at(-1)!.onerror?.({ error: 'synthesis-failed' });
      expect(lector.aviso()).toBe('cambio_a_qtpillo');
      expect(lector.estado()).toBe('preparando');
      await vaciar();
      expect(lector.estado()).toBe('error');
      expect(lector.aviso()).toBe('qtpillo_limite');
      expect(lector.modo()).toBe('pagina');
      await vi.waitFor(() => expect(document.querySelector('[data-testid="barra-lector"]')).not.toBeNull(), { timeout: 10_000 });
      lector.detener();
      expect(lector.aviso()).toBeNull();
      expect(lector.modo()).toBeNull();
      expect(document.querySelector('[data-testid="barra-lector"]')).toBeNull();
    });

    it('voz_ocupada (Retry-After 2): con la preferencia qtpillo se espera, se reintenta y la lectura sigue', async () => {
      vi.useFakeTimers();
      let intentos = 0;
      const { lector } = montar({
        motor: 'qtpillo',
        audio: (l) =>
          l.texto === 'Mis reportes' && ++intentos === 1
            ? respuestaVoz(503, { code: 'voz_ocupada' }, { 'retry-after': '2' })
            : respuestaVoz(200, null, {}, l.texto ?? ''),
      });
      const lectura = lector.leer();
      await microtareas();
      expect(lector.estado()).toBe('preparando');
      await vi.advanceTimersByTimeAsync(2000);
      await microtareas();
      expect(await lectura).toBe('leyendo');
      expect(intentos).toBe(2);
      expect(lector.motor()).toBe('qtpillo');
      expect(lector.aviso()).toBeNull();
    });

    it('voz_ocupada: espera sin cambiar de motor; tras agotar los reintentos, en automática sigue con el dispositivo', async () => {
      vi.useFakeTimers();
      const { lector, falsa, api } = montar({
        android: true,
        voces: [ANDROID_ES_US],
        audio: () => respuestaVoz(503, { code: 'voz_ocupada' }, { 'retry-after': '2' }),
      });
      const lectura = lector.leer();
      for (let i = 0; i < 3; i++) {
        await microtareas();
        expect(lector.motor()).toBe('qtpillo');
        expect(lector.estado()).toBe('preparando');
        expect(lector.aviso()).toBeNull();
        await vi.advanceTimersByTimeAsync(2000);
      }
      await microtareas();
      expect(api.audios().filter((l) => l.texto === 'Mis reportes')).toHaveLength(4);
      expect(lector.motor()).toBe('dispositivo');
      expect(lector.aviso()).toBe('cambio_a_dispositivo');
      expect(falsa.dichos().map((e) => e.text)).toEqual(['Mis reportes']);
      falsa.empezar();
      expect(await lectura).toBe('leyendo');
    });

    it('422 lectura_demasiado_larga que ni partida se puede decir: avisa fallo_voz y sigue con la frase siguiente', async () => {
      const larga = { code: 'contrato_invalido', errores: [{ ruta: '$/texto', mensaje: 'lectura_demasiado_larga' }] };
      const { lector, ctx } = montar({
        android: true,
        voces: [ANDROID_ES_US],
        audio: (l) => (l.texto === 'Mis reportes' ? respuestaVoz(422, larga) : respuestaVoz(200, null, {}, l.texto ?? '')),
      });
      const lectura = lector.leer();
      await vaciar();
      expect(await lectura).toBe('leyendo');
      expect(lector.aviso()).toBe('fallo_voz');
      expect(lector.motor()).toBe('qtpillo');
      expect(lector.posicion()).toEqual({ actual: 2, total: 2 });
      expect((ctx().audios()[0]!.buffer as { texto: string }).texto).toBe('Primera frase.');
    });

    it('una falla antes de sonar en la página resuelve con su estado y no deja barra', async () => {
      const { lector } = montar({ motor: 'qtpillo', audio: () => respuestaVoz(503, { code: 'voz_no_disponible' }) });
      expect(await lector.leer()).toBe('no_disponible');
      expect(lector.aviso()).toBe('qtpillo_no_disponible');
      expect(lector.modo()).toBeNull();
      await vaciar();
      expect(document.querySelector('[data-testid="barra-lector"]')).toBeNull();
    });
  });

  describe('atajo Alt+Mayús+L: leerSeleccionOPagina y registro', () => {
    function seleccionar(nodo: Node): void {
      const rango = document.createRange();
      rango.selectNodeContents(nodo);
      document.getSelection()!.removeAllRanges();
      document.getSelection()!.addRange(rango);
    }
    afterEach(() => document.getSelection()?.removeAllRanges());

    it('se anota en REGISTRO_LECTOR al crearse (los atajos lo encuentran sin importarlo)', () => {
      const { lector } = montar({ api: false });
      expect(TestBed.inject(REGISTRO_LECTOR).lector).toBe(lector);
    });

    it('con una selección legible la lee en modo selección; sin selección, lee la página', async () => {
      const { lector, falsa } = montar({ api: false });
      seleccionar(main.querySelector('p')!);
      const lectura = lector.leerSeleccionOPagina();
      expect(lector.modo()).toBe('seleccion');
      expect(falsa.dichos()[0]!.text).toBe('Primera frase.');
      falsa.empezar();
      expect(await lectura).toBe('leyendo');
      expect(lector.leeLaSeleccion('Primera frase. Segunda frase.')).toBe(true);
      expect(lector.leeLaSeleccion('Otro texto.')).toBe(false);

      document.getSelection()!.removeAllRanges();
      void lector.leerSeleccionOPagina();
      expect(lector.modo()).toBe('pagina');
      expect(falsa.dichos().at(-1)!.text).toBe('Mis reportes');
      expect(lector.leeLaSeleccion('Primera frase. Segunda frase.')).toBe(false);
    });

    it('una selección en lo marcado data-no-leer o de un solo carácter no cuenta: lee la página', () => {
      const { lector, falsa } = montar({ api: false });
      const panel = document.createElement('div');
      panel.setAttribute('data-no-leer', '');
      panel.textContent = 'Ajustes de accesibilidad';
      document.body.appendChild(panel);
      seleccionar(panel);
      void lector.leerSeleccionOPagina();
      expect(lector.modo()).toBe('pagina');
      const letra = document.createElement('span');
      letra.textContent = 'a';
      main.appendChild(letra);
      seleccionar(letra);
      void lector.leerSeleccionOPagina();
      expect(lector.modo()).toBe('pagina');
      expect(falsa.dichos().every((e) => e.text !== 'Ajustes de accesibilidad')).toBe(true);
      panel.remove();
    });
  });

  describe('leerTexto y probarVoz', () => {
    it('texto (asistente): frases con la velocidad elegida, sin resaltar, sin barra y sin medir', async () => {
      const { lector, falsa } = montar({ velocidad: 0.75, api: false });
      const lectura = lector.leerTexto('  Tu reporte está en revisión.   Una persona lo decide.  ');
      falsa.empezar();
      expect(await lectura).toBe('leyendo');
      expect(lector.modo()).toBe('texto');
      expect(lector.posicion()).toBeNull();
      expect(falsa.dichos()[0]).toMatchObject({ text: 'Tu reporte está en revisión.', lang: 'es-CO', rate: 0.75 });
      expect(main.querySelector('[data-leyendo]')).toBeNull();
      falsa.terminar();
      expect(falsa.dichos()[1]).toMatchObject({ text: 'Una persona lo decide.' });
      falsa.terminar();
      expect(lector.estado()).toBe('inactivo');
      expect(eventos).toEqual([]);
      await vaciar();
      expect(document.querySelector('[data-testid="barra-lector"]')).toBeNull();
    });

    it('detiene la lectura de la página en curso; detener() la corta', async () => {
      const { lector, falsa } = montar({ api: false });
      void lector.leer();
      falsa.empezar();
      expect(main.querySelector('h1')!.hasAttribute('data-leyendo')).toBe(true);
      void lector.leerTexto('Respuesta.');
      expect(main.querySelector('[data-leyendo]')).toBeNull();
      expect(falsa.dichos().at(-1)!.text).toBe('Respuesta.');
      lector.detener();
      expect(lector.estado()).toBe('inactivo');
    });

    it('selección: con barra; una falla antes de sonar la deja con el aviso', async () => {
      const { lector } = montar({ voces: [{ name: 'Remota', lang: 'es-CO', localService: false }], api: false });
      const lectura = lector.leerTexto('Texto seleccionado.', 'seleccion');
      expect(await lectura).toBe('sin_voz');
      expect(lector.modo()).toBe('seleccion');
      expect(lector.aviso()).toBe('sin_voz_dispositivo');
      await vi.waitFor(() => expect(document.querySelector('[data-testid="barra-lector"]')).not.toBeNull(), { timeout: 10_000 });
    });

    it('probarVoz dice la frase de muestra con el motor y la velocidad vigentes', async () => {
      const { lector, falsa } = montar({ velocidad: 1.25, api: false });
      const prueba = lector.probarVoz();
      expect(lector.modo()).toBe('texto');
      expect(falsa.dichos()[0]).toMatchObject({ text: FRASE_MUESTRA, rate: 1.25 });
      falsa.empezar();
      expect(await prueba).toBe('leyendo');
      expect(eventos).toEqual([]);
    });
  });
});
