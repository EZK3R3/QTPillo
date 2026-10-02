import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Injectable, computed, inject, signal } from '@angular/core';
import type { Item } from '@contratos/generated/ts/retroalimentacion_expediente.v1';

import { RetroalimentacionService } from '../servicios/retroalimentacion.service';
import {
  claveObjetivo,
  construirSolicitud,
  infraccionCorregidaPropia,
  traducirErrorRetro,
  vigentePropia,
  type BorradorRetro,
  type CodigoRetro,
  type ObjetivoRetro,
} from './retroalimentacion.logica';

export interface EstadoGuardado {
  readonly estado: 'guardando' | 'guardado' | 'error';
  readonly codigo: CodigoRetro | null;
  readonly mensaje: string;
}

/**
 * Estado de la retroalimentación de UN expediente (lo provee `qx-expediente`): la lista del equipo, si este reporte
 * admite opinar (no propio, con la función disponible) y el estado de guardado por afirmación. Leer la lista no
 * escribe nada; `registrar` solo corre por la acción explícita de guardar. Ante `RET-DESACTUALIZADA` vuelve a leer la
 * lista para que la persona vea la opinión vigente antes de reintentar.
 */
@Injectable()
export class RetroalimentacionEstado {
  private readonly servicio = inject(RetroalimentacionService);
  private readonly anunciador = inject(LiveAnnouncer);

  readonly disponible = this.servicio.disponible;
  private readonly reporteId = signal<string | null>(null);
  private readonly esPropio = signal(false);
  /** El reporte es de quien mira: puede leer, nunca opinar. */
  readonly propio = this.esPropio.asReadonly();
  readonly items = signal<readonly Item[] | null>(null);
  readonly errorCarga = signal<{ readonly codigo: CodigoRetro; readonly mensaje: string } | null>(null);
  readonly guardados = signal<Readonly<Record<string, EstadoGuardado>>>({});
  /** Se puede opinar: hay función, el reporte no es propio y la lista se pudo leer. */
  readonly habilitada = computed(() => this.disponible && !this.esPropio() && this.items() !== null);
  readonly codigoSugerido = computed(() => infraccionCorregidaPropia(this.items() ?? []));
  private turno = 0;

  /** Lee la retroalimentación del equipo del reporte (una lectura; ninguna escritura). */
  async cargar(reporteId: string, esPropio: boolean): Promise<void> {
    const turno = ++this.turno;
    this.reporteId.set(reporteId);
    this.esPropio.set(esPropio);
    this.items.set(null);
    this.errorCarga.set(null);
    this.guardados.set({});
    if (!this.disponible) return;
    try {
      const lista = await this.servicio.listar(reporteId);
      if (turno === this.turno) this.items.set(lista.items);
    } catch (e) {
      if (turno === this.turno) this.errorCarga.set(traducirErrorRetro(e));
    }
  }

  estadoDe(objetivo: ObjetivoRetro): EstadoGuardado | null {
    return this.guardados()[claveObjetivo(objetivo)] ?? null;
  }

  propiaDe(objetivo: ObjetivoRetro): Item | null {
    return vigentePropia(this.items() ?? [], objetivo);
  }

  /** Guarda la opinión (acción explícita); devuelve `true` si quedó registrada. */
  async registrar(objetivo: ObjetivoRetro, borrador: BorradorRetro): Promise<boolean> {
    const reporteId = this.reporteId();
    if (!reporteId || !this.habilitada()) return false;
    const clave = claveObjetivo(objetivo);
    const poner = (e: EstadoGuardado) => this.guardados.update((g) => ({ ...g, [clave]: e }));
    poner({ estado: 'guardando', codigo: null, mensaje: 'Guardando…' });
    try {
      const reemplaza = this.propiaDe(objetivo)?.id ?? null;
      const item = await this.servicio.registrar(construirSolicitud(reporteId, objetivo, borrador, reemplaza));
      this.items.update((lista) => [...(lista ?? []).map((i) => (i.id === reemplaza ? { ...i, vigente: false } : i)), item]);
      poner({ estado: 'guardado', codigo: null, mensaje: 'Guardado' });
      this.anunciador.announce('Retroalimentación guardada', 'polite');
      return true;
    } catch (e) {
      const t = traducirErrorRetro(e);
      poner({ estado: 'error', codigo: t.codigo, mensaje: t.mensaje });
      this.anunciador.announce(`No se guardó: ${t.mensaje}`, 'polite');
      if (t.codigo === 'RET-DESACTUALIZADA') await this.recargar(reporteId);
      return false;
    }
  }

  private async recargar(reporteId: string): Promise<void> {
    try {
      const lista = await this.servicio.listar(reporteId);
      if (this.reporteId() === reporteId) this.items.set(lista.items);
    } catch {
      // El error de guardado ya está a la vista; la lista anterior se conserva.
    }
  }
}
