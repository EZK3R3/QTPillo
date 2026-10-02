import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { TECLAS_ATAJOS } from '../../compartido/accesibilidad/atajos-lector.logica';
import { BotonComponent } from '../../compartido/ui/boton.component';

export interface Atajo {
  readonly teclas: readonly string[];
  readonly accion: string;
}

export interface GrupoAtajos {
  readonly titulo: string;
  readonly atajos: readonly Atajo[];
  /** Aclaración breve bajo el grupo. */
  readonly nota?: string;
}

export const ATAJOS_GENERALES: GrupoAtajos = {
  titulo: 'En todo el backoffice',
  atajos: [{ teclas: ['?'], accion: 'Mostrar esta ayuda' }],
};

/**
 * Lectura en voz alta (`AtajosLectorService`, también en el portal): la ayuda los muestra siempre, al final. Usan
 * Alt+Mayús, que `esTeclaDeAtajo` descarta, así que no chocan con los atajos de una letra de estas pantallas.
 */
export const ATAJOS_LECTURA: GrupoAtajos = {
  titulo: 'En todas las pantallas',
  atajos: [
    { teclas: [TECLAS_ATAJOS.leer], accion: 'Escuchar lo que selecciones o, si no hay nada seleccionado, la página' },
    { teclas: [TECLAS_ATAJOS.pausar], accion: 'Pausar o continuar la lectura en voz alta' },
    { teclas: [TECLAS_ATAJOS.detener], accion: 'Detener la lectura en voz alta' },
  ],
  nota: 'En Mac, usa Opción en lugar de Alt.',
};

export const ATAJOS_BANDEJA: GrupoAtajos = {
  titulo: 'Bandeja',
  atajos: [
    { teclas: ['↓', 'j'], accion: 'Siguiente expediente' },
    { teclas: ['↑', 'k'], accion: 'Expediente anterior' },
    { teclas: ['Inicio', 'Fin'], accion: 'Primer o último expediente de la página' },
    { teclas: ['Enter'], accion: 'Abrir el expediente seleccionado' },
    { teclas: ['/'], accion: 'Buscar por número de expediente' },
    { teclas: ['r'], accion: 'Actualizar la bandeja' },
    { teclas: ['g'], accion: 'Abrir la guía de estados y eventos' },
  ],
};

export const ATAJOS_EXPEDIENTE: GrupoAtajos = {
  titulo: 'Expediente',
  atajos: [
    { teclas: ['a'], accion: 'Preparar «Aprobar»' },
    { teclas: ['r'], accion: 'Preparar «Rechazar»' },
    { teclas: ['d'], accion: 'Preparar «Devolver»' },
    { teclas: ['u'], accion: 'Preparar «Marcar duplicado»' },
    { teclas: ['b'], accion: 'Volver a la bandeja' },
    { teclas: ['g'], accion: 'Abrir la guía de estados y eventos' },
    { teclas: ['v'], accion: 'Alternar la vista simplificada y la detallada' },
    { teclas: ['e'], accion: 'Expandir o contraer todos los apartados' },
    { teclas: ['1–8'], accion: 'Abrir o plegar un apartado y llevar el foco a él (1 Guía · 2 Infracción · 3 Vehículo · 4 Evaluación · 5 Análisis · 6 Decisiones · 7 Retroalimentación · 8 Registros RUNT y SIMIT)' },
  ],
};

export const ATAJOS_VISOR: GrupoAtajos = {
  titulo: 'Visor de evidencia (con el foco en la imagen)',
  atajos: [
    { teclas: ['+', '−'], accion: 'Acercar o alejar' },
    { teclas: ['0'], accion: 'Restablecer el zoom' },
    { teclas: ['←', '→', '↑', '↓'], accion: 'Desplazar la imagen ampliada' },
    { teclas: ['[', ']'], accion: 'Recorrer las detecciones' },
    { teclas: ['o'], accion: 'Mostrar u ocultar las capas (punto, caja, hechos, detecciones)' },
  ],
};

/** true si la tecla debe tratarse como atajo: sin modificadores y fuera de campos editables. */
export function esTeclaDeAtajo(evento: KeyboardEvent): boolean {
  if (evento.ctrlKey || evento.metaKey || evento.altKey || evento.defaultPrevented) return false;
  const objetivo = evento.target as HTMLElement | null;
  if (!objetivo) return true;
  const etiqueta = objetivo.tagName;
  return !(etiqueta === 'INPUT' || etiqueta === 'TEXTAREA' || etiqueta === 'SELECT' || objetivo.isContentEditable);
}

/** Diálogo de ayuda de atajos (`?`), documentado en pantalla; termina siempre con los de la lectura en voz alta. */
@Component({
  selector: 'qx-ayuda-atajos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BotonComponent],
  host: { 'data-testid': 'dialogo-atajos' },
  template: `
    <h2 id="qx-ayuda-titulo" class="titulo">Atajos de teclado</h2>
    @for (grupo of grupos; track grupo.titulo) {
      <section>
        <h3>{{ grupo.titulo }}</h3>
        <dl>
          @for (atajo of grupo.atajos; track atajo.accion) {
            <div class="fila">
              <dt>
                @for (tecla of atajo.teclas; track tecla) {
                  <kbd>{{ tecla }}</kbd>
                }
              </dt>
              <dd>{{ atajo.accion }}</dd>
            </div>
          }
        </dl>
        @if (grupo.nota) {
          <p class="nota nota-grupo">{{ grupo.nota }}</p>
        }
      </section>
    }
    @if (mostrarGuiaConfianza) {
      <section data-testid="guia-confianza" aria-labelledby="qx-guia-confianza-titulo">
        <h3 id="qx-guia-confianza-titulo">Cómo leer la confianza estimada</h3>
        <div class="escala" role="img" aria-label="Escala de 0 a 1: junto al 0, menos seguridad; junto al 1, más seguridad">
          <span class="extremo" aria-hidden="true">0</span>
          <span class="barra" aria-hidden="true"><span class="lleno" aria-hidden="true"></span></span>
          <span class="extremo" aria-hidden="true">1</span>
        </div>
        <p class="leyenda-extremos" aria-hidden="true"><span>menos seguridad</span><span>más seguridad</span></p>
        <p class="nota">Qué tan seguro estaba el análisis automático al marcar un dato.</p>
        <p class="nota">No es un porcentaje ni una probabilidad: no reemplaza tu revisión.</p>
      </section>
    }
    <div class="acciones">
      <qx-boton variante="secundaria" testid="btn-cerrar-atajos" (pulsado)="ref.close()">Cerrar</qx-boton>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-3); width: min(520px, calc(100vw - 2 * var(--qx-space-4))); max-height: calc(100dvh - 2 * var(--qx-space-5)); overflow: auto; padding: var(--qx-space-5); border-radius: var(--qx-radius-lg); background: var(--qx-bg); color: var(--qx-text-body); box-shadow: var(--qx-shadow-3); border: 1px solid var(--qx-border-soft); }
    .titulo { margin: 0; font-size: var(--qx-size-h3); }
    h3 { margin: 0 0 var(--qx-space-1); font-size: var(--qx-size-sm); }
    dl { margin: 0; }
    .fila { display: grid; grid-template-columns: 9rem 1fr; gap: var(--qx-space-2); padding: 2px 0; font-size: var(--qx-size-sm); }
    .nota-grupo { margin-top: var(--qx-space-1); }
    dd { margin: 0; }
    kbd { display: inline-block; min-width: 1.5em; margin-right: 4px; padding: 0 4px; border: 1px solid var(--qx-border); border-radius: var(--qx-radius-sm); background: var(--qx-bg-subtle); font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); text-align: center; }
    .acciones { display: flex; justify-content: flex-end; }
    .escala { display: flex; align-items: center; gap: var(--qx-space-2); margin: var(--qx-space-1) 0 2px; }
    .escala .extremo { font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .escala .barra { flex: 1; height: 6px; border-radius: var(--qx-radius-pill); background: var(--qx-bg-sunken); overflow: hidden; }
    .escala .lleno { display: block; height: 100%; width: 100%; background: var(--qx-blue); opacity: 0.55; }
    .leyenda-extremos { display: flex; justify-content: space-between; margin: 0 0 var(--qx-space-1); font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .nota { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .nota + .nota { margin-top: 2px; }
  `,
})
export class AyudaAtajosComponent {
  protected readonly grupos: readonly GrupoAtajos[] = [...inject<readonly GrupoAtajos[]>(DIALOG_DATA), ATAJOS_LECTURA];
  protected readonly ref = inject(DialogRef);

  protected get mostrarGuiaConfianza(): boolean {
    return this.grupos.includes(ATAJOS_EXPEDIENTE);
  }
}

export function abrirAyudaAtajos(dialog: Dialog, grupos: readonly GrupoAtajos[]): void {
  if (dialog.openDialogs.some((d) => d.componentInstance instanceof AyudaAtajosComponent)) return;
  dialog.open(AyudaAtajosComponent, {
    data: grupos,
    ariaLabelledBy: 'qx-ayuda-titulo',
    restoreFocus: true,
    backdropClass: 'cdk-overlay-dark-backdrop',
  });
}
