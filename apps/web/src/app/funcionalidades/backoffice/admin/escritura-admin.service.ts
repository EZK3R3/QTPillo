import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Dialog } from '@angular/cdk/dialog';
import { Injectable, inject, type WritableSignal } from '@angular/core';

import { abrirConfirmacion, type DatosConfirmacion } from '../../../compartido/ui/dialogo-confirmacion.component';
import type { TonoAviso } from '../../../compartido/ui/aviso.component';
import { ErrorAdmin } from '../admin.logica';

export interface AvisoAdmin {
  readonly tono: TonoAviso;
  readonly titulo: string;
  readonly texto: string;
}

type Confirmacion = Omit<DatosConfirmacion, 'textoConfirmar'> & { readonly textoConfirmar?: string };

/**
 * El ritual de toda escritura de administración: confirmación modal con resumen, la acción, y un
 * aviso de éxito o de error traducido (`ADM-*`) anunciado por `aria-live`. Nada se escribe sin
 * confirmar; nada secreto pasa por aquí (la api key nunca se anuncia ni se muestra en un aviso).
 */
@Injectable({ providedIn: 'root' })
export class EscrituraAdminService {
  private readonly dialog = inject(Dialog);
  private readonly anunciador = inject(LiveAnnouncer);

  confirmar(datos: Confirmacion): Promise<boolean> {
    return abrirConfirmacion(this.dialog, { textoConfirmar: 'Aplicar cambio', ...datos });
  }

  exito(texto: string, titulo = 'Cambio aplicado'): AvisoAdmin {
    void this.anunciador.announce(texto, 'polite');
    return { tono: 'success', titulo, texto };
  }

  fallo(error: unknown, titulo = 'No se aplicó el cambio'): AvisoAdmin {
    const e = ErrorAdmin.desde(error);
    void this.anunciador.announce(e.message, 'assertive');
    return { tono: 'danger', titulo, texto: `${e.message} (${e.codigo})` };
  }

  /**
   * Confirmación → acción → aviso, marcando `ocupado` mientras dura. `hecho` solo si la acción
   * terminó bien (con su resultado); si la persona cancela, no toca el aviso.
   */
  async ejecutar<T>(
    confirmacion: Confirmacion,
    accion: () => Promise<T>,
    textoExito: string,
    aviso: WritableSignal<AvisoAdmin | null>,
    ocupado: WritableSignal<boolean>,
    tituloFallo?: string,
  ): Promise<ResultadoEscritura<T>> {
    if (!(await this.confirmar(confirmacion))) return { hecho: false };
    ocupado.set(true);
    try {
      const resultado = await accion();
      aviso.set(this.exito(textoExito));
      return { hecho: true, resultado };
    } catch (e) {
      aviso.set(this.fallo(e, tituloFallo));
      return { hecho: false };
    } finally {
      ocupado.set(false);
    }
  }
}

export type ResultadoEscritura<T> = { readonly hecho: true; readonly resultado: T } | { readonly hecho: false };
