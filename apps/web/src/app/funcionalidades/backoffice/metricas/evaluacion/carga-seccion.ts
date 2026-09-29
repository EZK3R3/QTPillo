import { computed, signal } from '@angular/core';

import { traducirErrorMetricas } from '../metricas.logica';
import { ErrorMetricas } from '../metricas.service';
import type { Fuente } from './mapa-evidencia.logica';

/** Código `MET-*` de un error de lectura (ya traducido o crudo de PostgREST). */
export function codigoError(e: unknown): string {
  return e instanceof ErrorMetricas ? e.codigo : traducirErrorMetricas(e).codigo;
}

/**
 * Estado de una sección que se lee de la base: `pendiente` la primera vez (la sección pinta su esqueleto), `listo` con
 * los datos o `error` con su código. Releer con `vaciar = false` conserva lo mostrado (a opacidad reducida mientras
 * `recargando`); con `vaciar = true` (cambio de origen o de partición) lo borra antes de pedir, así nunca conviven cifras
 * de dos filtros. Solo cuenta la respuesta de la última petición.
 */
export class CargaSeccion<T> {
  private readonly estado = signal<Fuente<T>>({ estado: 'pendiente' });
  private readonly enCurso = signal(false);
  private peticion = 0;

  readonly fuente = this.estado.asReadonly();
  /** Hay datos a la vista y se están releyendo. */
  readonly recargando = computed(() => this.enCurso() && this.estado().estado === 'listo');
  readonly datos = computed(() => {
    const f = this.estado();
    return f.estado === 'listo' ? f.datos : null;
  });

  async cargar(pedir: () => Promise<T>, vaciar: boolean): Promise<void> {
    const peticion = ++this.peticion;
    if (vaciar || this.estado().estado !== 'listo') this.estado.set({ estado: 'pendiente' });
    this.enCurso.set(true);
    try {
      const datos = await pedir();
      if (peticion === this.peticion) this.estado.set({ estado: 'listo', datos });
    } catch (e) {
      if (peticion === this.peticion) this.estado.set({ estado: 'error', codigo: codigoError(e) });
    } finally {
      if (peticion === this.peticion) this.enCurso.set(false);
    }
  }

  /** Fija los datos sin pedir nada (p. ej. «no aplica» con un origen que la sección no tiene). */
  fijar(datos: T): void {
    ++this.peticion;
    this.enCurso.set(false);
    this.estado.set({ estado: 'listo', datos });
  }
}
