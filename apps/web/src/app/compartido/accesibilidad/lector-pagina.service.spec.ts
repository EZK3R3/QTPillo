import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { PUERTO_MEDICION, type EventoUso } from '../medicion/puerto-medicion';
import { LectorPaginaService } from './lector-pagina.service';
import { PreferenciasAccesibilidadService } from './preferencias-accesibilidad.service';

@Component({ selector: 'qx-vacia', template: '' })
class VaciaComponent {}

interface EnunciadoFalso {
  text: string;
  voice: { lang: string } | null;
  lang: string;
  rate: number;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

/** `speechSynthesis` falso: registra lo que se dice y deja terminar cada enunciado a mano. */
function sintesisFalsa(voces: { name: string; lang: string; localService: boolean }[]) {
  const dichos: EnunciadoFalso[] = [];
  const oyentes = new Set<() => void>();
  const sintesis = {
    getVoices: vi.fn(() => voces),
    speak: vi.fn((e: EnunciadoFalso) => dichos.push(e)),
    cancel: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    addEventListener: (_t: string, f: () => void) => oyentes.add(f),
    removeEventListener: (_t: string, f: () => void) => oyentes.delete(f),
  };
  return { sintesis, dichos, anunciarVoces: () => oyentes.forEach((f) => f()), terminar: () => dichos.at(-1)?.onend?.() };
}

describe('LectorPaginaService (R3.7, R3.8)', () => {
  let eventos: EventoUso[];
  let main: HTMLElement;

  beforeEach(() => {
    eventos = [];
    localStorage.clear();
    vi.stubGlobal(
      'SpeechSynthesisUtterance',
      class {
        voice = null;
        lang = '';
        rate = 1;
        onend = null;
        onerror = null;
        constructor(public text: string) {}
      },
    );
    main = document.createElement('main');
    main.innerHTML = '<h1>Mis reportes</h1><p>Primera frase. Segunda frase.</p><p class="qx-visually-hidden">Oculto</p>';
    document.body.appendChild(main);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'otra', component: VaciaComponent }]),
        { provide: PUERTO_MEDICION, useValue: { registrar: (e: EventoUso) => eventos.push(e) } },
      ],
    });
  });

  afterEach(() => {
    TestBed.inject(LectorPaginaService).detener();
    TestBed.resetTestingModule();
    main.remove();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('sin síntesis de voz en el navegador: no_disponible y nada que hablar', async () => {
    vi.stubGlobal('speechSynthesis', undefined);
    const lector = TestBed.inject(LectorPaginaService);
    expect(lector.estado()).toBe('no_disponible');
    expect(await lector.leer()).toBe('no_disponible');
  });

  it('con solo voces remotas no llama a speak y queda en sin_voz (se sugiere TalkBack o VoiceOver)', async () => {
    const { sintesis } = sintesisFalsa([
      { name: 'Google español', lang: 'es-ES', localService: false },
      { name: 'English', lang: 'en-US', localService: true },
    ]);
    vi.stubGlobal('speechSynthesis', sintesis);
    const lector = TestBed.inject(LectorPaginaService);
    expect(await lector.leer()).toBe('sin_voz');
    expect(sintesis.speak).not.toHaveBeenCalled();
    expect(lector.estado()).toBe('sin_voz');
    expect(eventos).toEqual([]);
  });

  it('lee frase a frase con la voz local es-CO, resalta el bloque, usa la velocidad elegida y mide lector_voz', async () => {
    const { sintesis, dichos, terminar } = sintesisFalsa([
      { name: 'Local España', lang: 'es-ES', localService: true },
      { name: 'Local Colombia', lang: 'es-CO', localService: true },
    ]);
    vi.stubGlobal('speechSynthesis', sintesis);
    TestBed.inject(PreferenciasAccesibilidadService).actualizar({ voz: { velocidad: 1.25 } });
    const lector = TestBed.inject(LectorPaginaService);

    expect(await lector.leer()).toBe('leyendo');
    expect(eventos).toEqual([{ tipo: 'accesibilidad', preferencia: 'lector_voz' }]);
    expect(dichos[0]).toMatchObject({ text: 'Mis reportes', lang: 'es-CO', rate: 1.25 });
    expect(main.querySelector('h1')!.hasAttribute('data-leyendo')).toBe(true);

    terminar();
    TestBed.inject(PreferenciasAccesibilidadService).actualizar({ voz: { velocidad: 0.75 } });
    expect(dichos[1]).toMatchObject({ text: 'Primera frase.', rate: 1.25 });
    expect(main.querySelector('h1')!.hasAttribute('data-leyendo')).toBe(false);
    expect(main.querySelector('p')!.hasAttribute('data-leyendo')).toBe(true);
    terminar();
    expect(dichos[2]).toMatchObject({ text: 'Segunda frase.', rate: 0.75 });
    terminar();
    // Lo oculto no se lee: al terminar la última frase se detiene y quita el resaltado.
    expect(dichos).toHaveLength(3);
    expect(lector.estado()).toBe('inactivo');
    expect(main.querySelector('[data-leyendo]')).toBeNull();
  });

  it('si las voces llegan tarde, espera voiceschanged', async () => {
    const voces: { name: string; lang: string; localService: boolean }[] = [];
    const falsa = sintesisFalsa(voces);
    vi.stubGlobal('speechSynthesis', falsa.sintesis);
    const lector = TestBed.inject(LectorPaginaService);
    const lectura = lector.leer();
    voces.push({ name: 'Local', lang: 'es_US', localService: true });
    falsa.anunciarVoces();
    expect(await lectura).toBe('leyendo');
    expect(falsa.dichos[0]?.lang).toBe('es_US');
  });

  it('pausar cancela y recuerda la frase; continuar la repite; un fin atrasado se ignora', async () => {
    const { sintesis, dichos } = sintesisFalsa([{ name: 'Local', lang: 'es-CO', localService: true }]);
    vi.stubGlobal('speechSynthesis', sintesis);
    const lector = TestBed.inject(LectorPaginaService);
    await lector.leer();
    const interrumpido = dichos[0]!;
    lector.pausar();
    expect(lector.estado()).toBe('en_pausa');
    expect(sintesis.cancel).toHaveBeenCalledTimes(1);
    interrumpido.onend?.();
    expect(dichos).toHaveLength(1);
    lector.pausar();
    expect(sintesis.cancel).toHaveBeenCalledTimes(1);

    lector.continuar();
    expect(lector.estado()).toBe('leyendo');
    expect(dichos).toHaveLength(2);
    expect(dichos[1]!.text).toBe('Mis reportes');
    lector.continuar();
    expect(dichos).toHaveLength(2);
  });

  it('al navegar se detiene y quita el resaltado', async () => {
    const { sintesis } = sintesisFalsa([{ name: 'Local', lang: 'es-CO', localService: true }]);
    vi.stubGlobal('speechSynthesis', sintesis);
    const lector = TestBed.inject(LectorPaginaService);
    await lector.leer();
    await TestBed.inject(Router).navigateByUrl('/otra');
    expect(sintesis.cancel).toHaveBeenCalled();
    expect(lector.estado()).toBe('inactivo');
    expect(main.querySelector('[data-leyendo]')).toBeNull();
  });

  it('muestra la barra flotante con Pausar/Continuar y Detener; detener la quita', async () => {
    const { sintesis } = sintesisFalsa([{ name: 'Local', lang: 'es-CO', localService: true }]);
    vi.stubGlobal('speechSynthesis', sintesis);
    const lector = TestBed.inject(LectorPaginaService);
    await lector.leer();
    await vi.waitFor(() => expect(document.querySelector('[data-testid="barra-lector"]')).not.toBeNull(), { timeout: 10_000 });
    const barra = document.querySelector<HTMLElement>('[data-testid="barra-lector"]')!;
    expect(barra.getAttribute('role')).toBe('region');
    const alternar = barra.querySelector<HTMLButtonElement>('[data-testid="btn-lector-pausar"]')!;
    await vi.waitFor(() => expect(document.activeElement).toBe(alternar));
    alternar.click();
    expect(lector.estado()).toBe('en_pausa');
    await vi.waitFor(() => expect(alternar.textContent).toContain('Continuar'));
    barra.querySelector<HTMLButtonElement>('[data-testid="btn-lector-detener"]')!.click();
    expect(lector.estado()).toBe('inactivo');
    await vi.waitFor(() => expect(document.querySelector('[data-testid="barra-lector"]')).toBeNull());
  });

  describe('leerTexto (respuesta del asistente)', () => {
    it('lee el texto en frases con la voz local y la velocidad elegida, sin resaltar, sin barra y sin medir', async () => {
      const { sintesis, dichos, terminar } = sintesisFalsa([{ name: 'Local Colombia', lang: 'es-CO', localService: true }]);
      vi.stubGlobal('speechSynthesis', sintesis);
      TestBed.inject(PreferenciasAccesibilidadService).actualizar({ voz: { velocidad: 0.75 } });
      const lector = TestBed.inject(LectorPaginaService);

      expect(await lector.leerTexto('  Tu reporte está en revisión.   Una persona lo decide.  ')).toBe('leyendo');
      expect(dichos[0]).toMatchObject({ text: 'Tu reporte está en revisión.', lang: 'es-CO', rate: 0.75 });
      expect(main.querySelector('[data-leyendo]')).toBeNull();
      terminar();
      expect(dichos[1]).toMatchObject({ text: 'Una persona lo decide.' });
      terminar();
      expect(lector.estado()).toBe('inactivo');
      expect(eventos).toEqual([]);
      await new Promise((resolver) => setTimeout(resolver, 0));
      expect(document.querySelector('[data-testid="barra-lector"]')).toBeNull();
    });

    it('una frase larga se trocea en partes de hasta 200 caracteres', async () => {
      const { sintesis, dichos } = sintesisFalsa([{ name: 'Local', lang: 'es-CO', localService: true }]);
      vi.stubGlobal('speechSynthesis', sintesis);
      const lector = TestBed.inject(LectorPaginaService);
      await lector.leerTexto(`${'palabra '.repeat(40)}fin.`);
      expect(dichos[0]!.text.length).toBeLessThanOrEqual(200);
    });

    it('detiene la lectura de la página en curso y su barra; detener() la corta', async () => {
      const { sintesis, dichos } = sintesisFalsa([{ name: 'Local', lang: 'es-CO', localService: true }]);
      vi.stubGlobal('speechSynthesis', sintesis);
      const lector = TestBed.inject(LectorPaginaService);
      await lector.leer();
      expect(main.querySelector('h1')!.hasAttribute('data-leyendo')).toBe(true);
      await lector.leerTexto('Respuesta.');
      expect(main.querySelector('[data-leyendo]')).toBeNull();
      expect(dichos.at(-1)!.text).toBe('Respuesta.');
      lector.detener();
      expect(lector.estado()).toBe('inactivo');
      expect(sintesis.cancel).toHaveBeenCalled();
    });

    it('texto vacío: inactivo y nada que decir', async () => {
      const { sintesis } = sintesisFalsa([{ name: 'Local', lang: 'es-CO', localService: true }]);
      vi.stubGlobal('speechSynthesis', sintesis);
      expect(await TestBed.inject(LectorPaginaService).leerTexto('   ')).toBe('inactivo');
      expect(sintesis.speak).not.toHaveBeenCalled();
    });

    it('sin voz local en español: sin_voz', async () => {
      const { sintesis } = sintesisFalsa([{ name: 'Remota', lang: 'es-CO', localService: false }]);
      vi.stubGlobal('speechSynthesis', sintesis);
      expect(await TestBed.inject(LectorPaginaService).leerTexto('Hola.')).toBe('sin_voz');
      expect(sintesis.speak).not.toHaveBeenCalled();
    });

    it('sin síntesis de voz: no_disponible', async () => {
      vi.stubGlobal('speechSynthesis', undefined);
      expect(await TestBed.inject(LectorPaginaService).leerTexto('Hola.')).toBe('no_disponible');
    });
  });
});
