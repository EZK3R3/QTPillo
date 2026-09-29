import { signal, type ComponentRef } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { vi } from 'vitest';

import { BarraLectorComponent, VARIABLE_ALTO_BARRA } from './barra-lector.component';
import { LectorPaginaService, type AvisoLector, type EstadoLector, type ModoLectura, type MotorActivo, type PosicionLector } from './lector-pagina.service';

/** Doble del lector con lo que usa la barra. */
function dobleLector() {
  return {
    estado: signal<EstadoLector>('leyendo'),
    modo: signal<ModoLectura | null>('pagina'),
    motor: signal<MotorActivo | null>('dispositivo'),
    posicion: signal<PosicionLector | null>({ actual: 2, total: 9 }),
    aviso: signal<AvisoLector | null>(null),
    pausar: vi.fn(),
    continuar: vi.fn(),
    detener: vi.fn(),
    anterior: vi.fn(),
    siguiente: vi.fn(),
  };
}

describe('BarraLectorComponent (qx-barra-lector)', () => {
  let lector: ReturnType<typeof dobleLector>;
  let ref: ComponentRef<BarraLectorComponent> | null;
  let fixture: ComponentFixture<BarraLectorComponent>;

  beforeEach(() => {
    lector = dobleLector();
    ref = null;
    TestBed.configureTestingModule({ imports: [BarraLectorComponent], providers: [{ provide: LectorPaginaService, useValue: lector }] });
  });

  afterEach(() => {
    ref?.destroy();
    document.body.querySelectorAll('qx-barra-lector, [data-e2e-previo]').forEach((n) => n.remove());
    document.documentElement.style.removeProperty(VARIABLE_ALTO_BARRA);
  });

  /** Monta la barra como lo hace el servicio: hija directa de `<body>`. */
  function montar(): HTMLElement {
    fixture = TestBed.createComponent(BarraLectorComponent);
    ref = fixture.componentRef;
    const anfitrion = fixture.nativeElement as HTMLElement;
    document.body.appendChild(anfitrion);
    fixture.detectChanges();
    return anfitrion;
  }

  const q = <T extends HTMLElement = HTMLElement>(el: HTMLElement, testid: string) => el.querySelector<T>(`[data-testid="${testid}"]`);
  const refrescar = () => fixture.detectChanges();
  /** Como `detener()` del servicio: destruye la barra. */
  function quitar(): void {
    ref?.destroy();
    ref = null;
  }

  it('Pausar/Continuar y Detener anuncian sus atajos de teclado (aria-keyshortcuts)', () => {
    const el = montar();
    expect(q(el, 'btn-lector-pausar')?.getAttribute('aria-keyshortcuts')).toBe('Alt+Shift+P');
    expect(q(el, 'btn-lector-detener')?.getAttribute('aria-keyshortcuts')).toBe('Alt+Shift+D');
    lector.estado.set('en_pausa');
    refrescar();
    expect(q(el, 'btn-lector-pausar')?.getAttribute('aria-keyshortcuts')).toBe('Alt+Shift+P');
    expect(q(el, 'btn-lector-anterior')?.hasAttribute('aria-keyshortcuts')).toBe(false);
  });

  it('región no modal con nombre, que el lector nunca lee', () => {
    const el = montar();
    expect(el.getAttribute('role')).toBe('region');
    expect(el.getAttribute('aria-label')).toBe('Lectura en voz alta');
    expect(el.getAttribute('data-testid')).toBe('barra-lector');
    expect(el.hasAttribute('data-no-leer')).toBe(true);
    expect(el.getAttribute('data-modo')).toBe('pagina');
  });

  it('modo página: dice qué hace (en vivo), la parte y la voz; Anterior, Pausar, Siguiente y Detener llaman al lector', () => {
    const el = montar();
    const estado = q(el, 'lector-estado')!;
    expect(estado.getAttribute('aria-live')).toBe('polite');
    expect(estado.textContent?.trim()).toBe('Leyendo la página');
    expect(q(el, 'lector-posicion')?.textContent).toBe('Parte 2 de 9');
    expect(q(el, 'lector-voz')?.textContent).toBe('Voz de tu dispositivo');
    // La parte y la voz no están en la región viva: no se anuncian en cada tramo.
    expect(estado.contains(q(el, 'lector-posicion'))).toBe(false);

    const nombres = [...el.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(nombres).toEqual(['Anterior', 'Pausar', 'Siguiente', 'Detener']);
    for (const boton of Array.from(el.querySelectorAll('button'))) {
      expect(boton.getAttribute('type')).toBe('button');
      expect(boton.getAttribute('title')).toBeTruthy();
      expect(boton.querySelector('ng-icon')?.getAttribute('aria-hidden')).toBe('true');
    }
    q(el, 'btn-lector-anterior')!.click();
    q(el, 'btn-lector-siguiente')!.click();
    q(el, 'btn-lector-pausar')!.click();
    q(el, 'btn-lector-detener')!.click();
    expect(lector.anterior).toHaveBeenCalledTimes(1);
    expect(lector.siguiente).toHaveBeenCalledTimes(1);
    expect(lector.pausar).toHaveBeenCalledTimes(1);
    expect(lector.detener).toHaveBeenCalledTimes(1);

    lector.posicion.set({ actual: 3, total: 9 });
    lector.motor.set('qtpillo');
    refrescar();
    expect(q(el, 'lector-posicion')?.textContent).toBe('Parte 3 de 9');
    expect(q(el, 'lector-voz')?.textContent).toBe('Voz de QTPillo');
  });

  it('en pausa, el mismo botón dice «Continuar» y continúa; el foco no se pierde al alternar', async () => {
    const el = montar();
    await vi.waitFor(() => expect(document.activeElement).toBe(q(el, 'btn-lector-pausar')));
    lector.estado.set('en_pausa');
    refrescar();
    const boton = q<HTMLButtonElement>(el, 'btn-lector-pausar')!;
    expect(q(el, 'lector-estado')?.textContent?.trim()).toBe('Lectura en pausa');
    expect(boton.textContent?.trim()).toBe('Continuar');
    expect(boton.getAttribute('title')).toBe('Continuar');
    expect(document.activeElement).toBe(boton);
    boton.click();
    expect(lector.continuar).toHaveBeenCalledTimes(1);
    expect(lector.pausar).not.toHaveBeenCalled();
  });

  it('preparando la voz: lo dice y Pausar queda aria-disabled (sigue en el orden del foco) sin hacer nada', () => {
    lector.estado.set('preparando');
    lector.motor.set(null);
    const el = montar();
    expect(q(el, 'lector-estado')?.textContent?.trim()).toBe('Preparando la voz…');
    const boton = q<HTMLButtonElement>(el, 'btn-lector-pausar')!;
    expect(boton.getAttribute('aria-disabled')).toBe('true');
    expect(boton.disabled).toBe(false);
    expect(q(el, 'lector-voz')).toBeNull();
    boton.click();
    expect(lector.pausar).not.toHaveBeenCalled();
    expect(lector.continuar).not.toHaveBeenCalled();
    lector.estado.set('leyendo');
    refrescar();
    expect(boton.hasAttribute('aria-disabled')).toBe(false);
  });

  it('modo selección: «Leyendo la selección», sin parte ni Anterior/Siguiente, y el foco se queda donde está', async () => {
    const previo = document.createElement('button');
    previo.setAttribute('data-e2e-previo', '');
    document.body.appendChild(previo);
    previo.focus();
    lector.modo.set('seleccion');
    lector.posicion.set(null);
    const el = montar();
    expect(q(el, 'lector-estado')?.textContent?.trim()).toBe('Leyendo la selección');
    expect(q(el, 'lector-posicion')).toBeNull();
    expect(q(el, 'btn-lector-anterior')).toBeNull();
    expect(q(el, 'btn-lector-siguiente')).toBeNull();
    expect([...el.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(['Pausar', 'Detener']);
    await new Promise((r) => setTimeout(r, 0));
    refrescar();
    expect(document.activeElement).toBe(previo);
  });

  it('publica su alto en <html> mientras existe y lo quita al irse', async () => {
    montar();
    await vi.waitFor(() => expect(document.documentElement.style.getPropertyValue(VARIABLE_ALTO_BARRA)).toMatch(/^\d+px$/));
    quitar();
    expect(document.documentElement.style.getPropertyValue(VARIABLE_ALTO_BARRA)).toBe('');
  });

  it('al quitarla con el foco dentro, el foco vuelve a quien lo tenía antes; si ya no existe, a <main>', async () => {
    const previo = document.createElement('button');
    previo.setAttribute('data-e2e-previo', '');
    document.body.appendChild(previo);
    previo.focus();
    const el = montar();
    await vi.waitFor(() => expect(document.activeElement).toBe(q(el, 'btn-lector-pausar')));
    quitar();
    expect(document.activeElement).toBe(previo);

    const main = document.createElement('main');
    main.id = 'contenido';
    main.tabIndex = -1;
    main.setAttribute('data-e2e-previo', '');
    document.body.appendChild(main);
    previo.focus();
    const otra = montar();
    await vi.waitFor(() => expect(document.activeElement).toBe(q(otra, 'btn-lector-pausar')));
    previo.remove();
    quitar();
    expect(document.activeElement).toBe(main);
  });

  it('si el foco ya estaba fuera de la barra al quitarla, no lo mueve', async () => {
    const fuera = document.createElement('button');
    fuera.setAttribute('data-e2e-previo', '');
    document.body.appendChild(fuera);
    const el = montar();
    await vi.waitFor(() => expect(document.activeElement).toBe(q(el, 'btn-lector-pausar')));
    fuera.focus();
    quitar();
    expect(document.activeElement).toBe(fuera);
  });
  it('un cambio automático de voz se anuncia aparte, sin cortar los controles', () => {
    const el = montar();
    const cambio = q(el, 'lector-cambio')!;
    expect(cambio.getAttribute('aria-live')).toBe('polite');
    expect(cambio.textContent?.trim()).toBe('');
    lector.aviso.set('cambio_a_qtpillo');
    lector.motor.set('qtpillo');
    refrescar();
    expect(cambio.textContent?.trim()).toBe('La voz de tu dispositivo no respondió. Seguimos con la voz de QTPillo.');
    expect(q(el, 'lector-estado')?.textContent?.trim()).toBe('Leyendo la página');
    expect(q(el, 'lector-voz')?.textContent).toBe('Voz de QTPillo');
    expect(q(el, 'btn-lector-pausar')).not.toBeNull();
  });

  it('si la lectura falla y la barra sigue: dice el porqué y la alternativa, solo ofrece «Cerrar» y el foco no se pierde', async () => {
    const el = montar();
    await vi.waitFor(() => expect(document.activeElement).toBe(q(el, 'btn-lector-pausar')));
    lector.estado.set('error');
    lector.aviso.set('qtpillo_sin_conexion');
    refrescar();
    expect(el.getAttribute('data-estado')).toBe('error');
    expect(q(el, 'lector-estado')?.textContent).toContain('La voz de QTPillo necesita internet');
    expect(q(el, 'lector-posicion')).toBeNull();
    expect(q(el, 'lector-voz')).toBeNull();
    expect(q(el, 'btn-lector-pausar')).toBeNull();
    expect(q(el, 'btn-lector-anterior')).toBeNull();
    const cerrar = q<HTMLButtonElement>(el, 'btn-lector-detener')!;
    expect(cerrar.textContent?.trim()).toBe('Cerrar');
    expect(cerrar.getAttribute('aria-keyshortcuts')).toBe('Alt+Shift+D');
    await vi.waitFor(() => expect(document.activeElement).toBe(cerrar));
    cerrar.click();
    expect(lector.detener).toHaveBeenCalledTimes(1);
  });
});
