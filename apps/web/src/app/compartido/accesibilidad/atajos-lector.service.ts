import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, Injector, inject } from '@angular/core';

import { interpretarAtajo, seleccionEnCampo } from './atajos-lector.logica';
import { REGISTRO_LECTOR, type LectorDeAtajos } from './registro-lector';

/**
 * Atajos de teclado de la lectura en voz alta en todas las pantallas (portal y backoffice), con un solo oyente
 * `keydown` en el documento:
 * - Alt+Mayús+L: lee la selección legible o, si no hay, la página (reemplaza la lectura en curso). Con texto
 *   seleccionado dentro de un campo editable no hace nada.
 * - Alt+Mayús+P: pausa o continúa la lectura en curso; sin lectura, nada.
 * - Alt+Mayús+D: detiene la lectura (o cierra la barra que explica una falla); sin lectura, nada.
 * `preventDefault()` solo cuando el atajo actúa. Lo crea `qx-boton-accesibilidad` (diferido `on idle` en las dos
 * cabeceras): nada de esto va en el bundle inicial. El lector no viene con él: si ya existe (el panel, el asistente o la
 * selección lo crearon) lo toma de `REGISTRO_LECTOR` y actúa en el mismo `keydown`, con el audio preparado dentro del
 * gesto; si no, el primer Alt+Mayús+L lo carga con `import()`.
 */
@Injectable({ providedIn: 'root' })
export class AtajosLectorService {
  private readonly documento = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly registro = inject(REGISTRO_LECTOR);
  private cargando: Promise<LectorDeAtajos | null> | null = null;

  constructor() {
    const alTeclear = (e: KeyboardEvent): void => this.alTeclear(e);
    this.documento.addEventListener('keydown', alTeclear);
    inject(DestroyRef).onDestroy(() => this.documento.removeEventListener('keydown', alTeclear));
  }

  private alTeclear(e: KeyboardEvent): void {
    if (e.defaultPrevented) return;
    const accion = interpretarAtajo(e);
    if (!accion) return;
    const lector = this.registro.lector;

    if (accion === 'leer') {
      if (seleccionEnCampo(this.documento.activeElement, this.documento.getSelection())) return;
      e.preventDefault();
      if (lector) void lector.leerSeleccionOPagina();
      else void this.cargarLector().then((cargado) => cargado?.leerSeleccionOPagina());
      return;
    }

    if (!lector) return;
    if (accion === 'pausar') {
      const estado = lector.estado();
      if (estado === 'en_pausa') lector.continuar();
      else if (estado === 'leyendo' || estado === 'preparando') lector.pausar();
      else return;
    } else {
      if (lector.modo() === null) return;
      lector.detener();
    }
    e.preventDefault();
  }

  /** Carga el lector la primera vez (se anota solo en `REGISTRO_LECTOR` al crearse). */
  private cargarLector(): Promise<LectorDeAtajos | null> {
    this.cargando ??= import('./lector-pagina.service').then(
      ({ LectorPaginaService }) => this.injector.get(LectorPaginaService),
      () => {
        this.cargando = null;
        return null;
      },
    );
    return this.cargando;
  }
}
