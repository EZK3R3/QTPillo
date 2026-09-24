import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, computed, effect, inject, signal } from '@angular/core';

/** Preferencia del tema. `sistema` delega en prefers-color-scheme (§12: modo por defecto mientras no se elija). */
export type PreferenciaTema = 'sistema' | 'claro' | 'oscuro';
export type TemaEfectivo = 'claro' | 'oscuro';

export const CLAVE_TEMA = 'qtpillo.tema';

const PREFERENCIAS: readonly PreferenciaTema[] = ['sistema', 'claro', 'oscuro'];
const CONSULTA_OSCURO = '(prefers-color-scheme: dark)';

type OyenteTema = (e: { matches: boolean }) => void;

/**
 * Lo que el servicio usa de `MediaQueryList`: `addEventListener` donde es un EventTarget y, en Safari < 14, donde no
 * lo es, `addListener`/`removeListener`.
 */
interface ConsultaMedia {
  readonly matches: boolean;
  addEventListener?(tipo: 'change', oyente: OyenteTema): void;
  removeEventListener?(tipo: 'change', oyente: OyenteTema): void;
  addListener?(oyente: OyenteTema): void;
  removeListener?(oyente: OyenteTema): void;
}

/**
 * Aplica `data-theme` en <html> según la preferencia guardada en localStorage.
 * tokens.css reacciona: sin atributo sigue al sistema, `light` fuerza claro y `dark` fuerza oscuro.
 *
 * `efectivo` es lo que se ve: la preferencia o, en `sistema`, prefers-color-scheme, que se escucha mientras vive el
 * servicio. `alternar` invierte lo que se ve (claro ↔ oscuro) y deja la elección guardada: el conmutador nunca vuelve
 * a `sistema`. Durante el cambio `data-cambiando-tema` suspende las transiciones (styles.css) para que no haya parpadeo.
 */
@Injectable({ providedIn: 'root' })
export class TemaService {
  private readonly documento = inject(DOCUMENT);

  readonly preferencia = signal<PreferenciaTema>(this.leer());

  private readonly consulta = this.documento.defaultView?.matchMedia?.(CONSULTA_OSCURO) as ConsultaMedia | undefined;
  private readonly sistemaOscuro = signal(Boolean(this.consulta?.matches));

  /** Tema efectivamente aplicado, resolviendo `sistema` con prefers-color-scheme (reactivo a cambios del sistema). */
  readonly efectivo = computed<TemaEfectivo>(() => {
    const pref = this.preferencia();
    if (pref !== 'sistema') return pref;
    return this.sistemaOscuro() ? 'oscuro' : 'claro';
  });

  constructor() {
    const consulta = this.consulta;
    const alCambiar: OyenteTema = (e) => this.sistemaOscuro.set(e.matches);
    if (typeof consulta?.addEventListener === 'function') {
      consulta.addEventListener('change', alCambiar);
      inject(DestroyRef).onDestroy(() => consulta.removeEventListener?.('change', alCambiar));
    } else if (typeof consulta?.addListener === 'function') {
      consulta.addListener(alCambiar);
      inject(DestroyRef).onDestroy(() => consulta.removeListener?.(alCambiar));
    }

    effect(() => {
      const pref = this.preferencia();
      this.sinTransiciones(() => {
        const raiz = this.documento.documentElement;
        if (pref === 'sistema') raiz.removeAttribute('data-theme');
        else raiz.setAttribute('data-theme', pref === 'oscuro' ? 'dark' : 'light');
      });
      this.guardar(pref);
    });
  }

  fijar(preferencia: PreferenciaTema): void {
    this.preferencia.set(preferencia);
  }

  /** Invierte el tema que se ve (claro ↔ oscuro) con un solo clic y guarda la elección. */
  alternar(): void {
    this.preferencia.set(this.efectivo() === 'oscuro' ? 'claro' : 'oscuro');
  }

  /** Aplica el cambio con las transiciones suspendidas y las devuelve tras el recálculo de estilos. */
  private sinTransiciones(aplicar: () => void): void {
    const raiz = this.documento.documentElement;
    const ventana = this.documento.defaultView;
    raiz.setAttribute('data-cambiando-tema', '');
    aplicar();
    void ventana?.getComputedStyle(raiz).color;
    setTimeout(() => raiz.removeAttribute('data-cambiando-tema'), 1);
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
