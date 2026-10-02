import { Injectable } from '@angular/core';

/**
 * Aviso de que la sesión del navegador dejó de ser de la misma persona: se cerró (`SIGNED_OUT`, en esta pestaña o en
 * otra) o pasó a otro uid (ingreso con otra cuenta, traspaso). Lo emite `SesionService`; lo escuchan los servicios raíz
 * que guardan en memoria datos de la sesión (conversación del asistente, filtros de la bandeja, consentimiento local)
 * para borrarlos, porque la navegación tras salir no recarga la página.
 *
 * No avisa al crear la primera sesión (de ninguna a una) ni al convertir la sesión anónima en cuenta (mismo uid).
 * No depende de nada: los servicios que lo escuchan no arrastran el cliente Supabase.
 */
@Injectable({ providedIn: 'root' })
export class CicloSesionService {
  private readonly oyentes = new Set<() => void>();

  /** Registra `limpiar` y devuelve la función que lo retira. */
  alCambiarDeUsuario(limpiar: () => void): () => void {
    this.oyentes.add(limpiar);
    return () => this.oyentes.delete(limpiar);
  }

  /** Lo llama `SesionService` cuando el uid anterior no era nulo y cambió. Un oyente que falla no impide los demás. */
  notificarCambioDeUsuario(): void {
    for (const limpiar of [...this.oyentes]) {
      try {
        limpiar();
      } catch {
        /* cada oyente limpia lo suyo; un fallo no deja los datos de los demás a la vista */
      }
    }
  }
}
