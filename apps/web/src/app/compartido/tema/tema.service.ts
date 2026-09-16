import { DOCUMENT } from '@angular/common';
import { Injectable, computed, effect, inject, signal } from '@angular/core';

/** Preferencia manual del tema. `sistema` delega en prefers-color-scheme (§12: modo por defecto). */
export type PreferenciaTema = 'sistema' | 'claro' | 'oscuro';

export const CLAVE_TEMA = 'qtpillo.tema';

const PREFERENCIAS: readonly PreferenciaTema[] = ['sistema', 'claro', 'oscuro'];

/**
 * Aplica `data-theme` en <html> según la preferencia guardada en localStorage.
 * tokens.css reacciona: sin atributo sigue al sistema, `light` fuerza claro y `dark` fuerza oscuro.
 */
@Injectable({ providedIn: 'root' })
export class TemaService {
  private readonly documento = inject(DOCUMENT);

  readonly preferencia = signal<PreferenciaTema>(this.leer());

  /** Tema efectivamente aplicado, resolviendo `sistema` con prefers-color-scheme. */
  readonly efectivo = computed<'claro' | 'oscuro'>(() => {
    const pref = this.preferencia();
    if (pref !== 'sistema') return pref;
    const ventana = this.documento.defaultView;
    return ventana?.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'oscuro' : 'claro';
  });

  constructor() {
    effect(() => {
      const pref = this.preferencia();
      const raiz = this.documento.documentElement;
      if (pref === 'sistema') raiz.removeAttribute('data-theme');
      else raiz.setAttribute('data-theme', pref === 'oscuro' ? 'dark' : 'light');
      this.guardar(pref);
    });
  }

  fijar(preferencia: PreferenciaTema): void {
    this.preferencia.set(preferencia);
  }

  /** Rota sistema → claro → oscuro → sistema (un solo control de 44 px en la cabecera). */
  alternar(): void {
    const actual = PREFERENCIAS.indexOf(this.preferencia());
    this.preferencia.set(PREFERENCIAS[(actual + 1) % PREFERENCIAS.length]);
  }

  private leer(): PreferenciaTema {
    try {
      const valor = this.documento.defaultView?.localStorage.getItem(CLAVE_TEMA);
      return PREFERENCIAS.includes(valor as PreferenciaTema) ? (valor as PreferenciaTema) : 'sistema';
    } catch {
      return 'sistema';
    }
  }

  private guardar(preferencia: PreferenciaTema): void {
    try {
      const almacen = this.documento.defaultView?.localStorage;
      if (preferencia === 'sistema') almacen?.removeItem(CLAVE_TEMA);
      else almacen?.setItem(CLAVE_TEMA, preferencia);
    } catch {
      /* almacenamiento no disponible (modo privado): la preferencia vive en memoria */
    }
  }
}
