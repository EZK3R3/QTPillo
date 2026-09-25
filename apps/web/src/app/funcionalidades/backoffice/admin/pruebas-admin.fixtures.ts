import { Dialog } from '@angular/cdk/dialog';
import type { EnvironmentProviders, Provider, Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { vi } from 'vitest';

/**
 * Utilidades de los specs de las secciones de administración: un `Dialog` que responde sin abrir
 * nada (la confirmación se «acepta» o «cancela» según `respuesta`) y el montaje de un componente
 * con sus proveedores. `open` es espiable y `openDialogs` arranca vacío para las guardias
 * anti-doble-apertura; el spec lo consulta con `TestBed.inject(Dialog)`.
 * Solo para specs: `*.fixtures.ts` queda fuera de la cobertura.
 */
export function proveedorDialogo(respuesta: boolean | (() => boolean) = true): Provider {
  return dialogoFalso(respuesta).proveedor;
}

export interface DialogoFalso {
  readonly proveedor: Provider;
  /** Cuántas confirmaciones se abrieron: la condición a esperar antes de afirmar que «cancelar no escribe». */
  readonly aperturas: () => number;
}

/** Como `proveedorDialogo`, pero cuenta las aperturas para esperar a la confirmación en vez de al reloj. */
export function dialogoFalso(respuesta: boolean | (() => boolean) = true): DialogoFalso {
  let aperturas = 0;
  const open = vi.fn(() => {
    aperturas++;
    return { closed: of(typeof respuesta === 'function' ? respuesta() : respuesta) };
  });
  return { proveedor: { provide: Dialog, useValue: { open, openDialogs: [] } }, aperturas: () => aperturas };
}

export interface Montaje<T> {
  readonly componente: T;
  readonly raiz: HTMLElement;
  readonly porTestid: <E extends HTMLElement>(id: string) => E | null;
  readonly todos: <E extends HTMLElement>(id: string) => E[];
  readonly refrescar: () => Promise<void>;
  readonly escribir: (id: string, valor: string, evento?: 'input' | 'change') => Promise<void>;
  readonly pulsar: (id: string) => Promise<void>;
  readonly marcar: (id: string, marcado: boolean) => Promise<void>;
  /**
   * Refresca hasta que la condición se cumpla (trabajo asíncrono real: la carga de un JSON Schema, la huella SHA-256 de
   * `crypto.subtle`); falla tras ~2 s. Nunca una espera fija: bajo la cobertura de la CI el reloj no garantiza nada.
   */
  readonly esperarA: (condicion: () => boolean, descripcion?: string) => Promise<void>;
}

/** Monta el componente en un TestBed limpio: un mismo `it` puede montar varias veces (p. ej. confirmar y cancelar). */
export async function montarComponente<T>(tipo: Type<T>, proveedores: (Provider | EnvironmentProviders)[]): Promise<Montaje<T>> {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: proveedores });
  const fixture = TestBed.createComponent(tipo);
  const raiz = fixture.nativeElement as HTMLElement;
  /** Detecta cambios, vacía las microtareas pendientes (servicios falsos, confirmación, recargas) y vuelve a pintar. */
  const refrescar = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolver) => setTimeout(resolver, 0));
    fixture.detectChanges();
  };
  await refrescar();
  await refrescar();
  const porTestid = <E extends HTMLElement>(id: string) => raiz.querySelector<E>(`[data-testid="${id}"]`);
  const todos = <E extends HTMLElement>(id: string) => [...raiz.querySelectorAll<E>(`[data-testid="${id}"]`)];
  const escribir = async (id: string, valor: string, evento: 'input' | 'change' = 'input') => {
    const elemento = porTestid<HTMLInputElement>(id);
    if (!elemento) throw new Error(`sin elemento ${id}`);
    elemento.value = valor;
    elemento.dispatchEvent(new Event(evento, { bubbles: true }));
    await refrescar();
  };
  const pulsar = async (id: string) => {
    const elemento = porTestid<HTMLButtonElement>(id);
    if (!elemento) throw new Error(`sin botón ${id}`);
    elemento.click();
    await refrescar();
    await refrescar();
  };
  const marcar = async (id: string, marcado: boolean) => {
    const casilla = porTestid<HTMLInputElement>(id);
    if (!casilla) throw new Error(`sin casilla ${id}`);
    casilla.checked = marcado;
    casilla.dispatchEvent(new Event('change', { bubbles: true }));
    await refrescar();
  };
  const esperarA = async (condicion: () => boolean, descripcion = 'la condición') => {
    for (let intento = 0; intento < 100; intento++) {
      if (condicion()) return;
      await new Promise((resolver) => setTimeout(resolver, 20));
      fixture.detectChanges();
    }
    throw new Error(`Se agotó la espera de ${descripcion}`);
  };
  return { componente: fixture.componentInstance, raiz, porTestid, todos, refrescar, escribir, pulsar, marcar, esperarA };
}
