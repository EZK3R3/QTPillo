import { ChangeDetectionStrategy, Component, ViewEncapsulation, input } from '@angular/core';

import { EsqueletoComponent } from '../../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../../compartido/ui/estado-vacio.component';

/**
 * Cuerpo común de una sección de administración: título de nivel 2, descripción, un hueco
 * `[cabecera]` que se pinta siempre (avisos y formularios), y el contenido proyectado solo cuando
 * hay datos; mientras carga, esqueleto; sin filas, estado vacío honesto («Sin datos», nunca ceros).
 *
 * Sin encapsulación a propósito: define una sola vez, bajo `.qx-seccion-admin`, los estilos de las
 * tablas densas, los conmutadores, los formularios y los avisos que comparten las ocho secciones.
 * La envoltura de cada tabla es su propio contenedor de desplazamiento (`position: relative`, para que
 * el texto oculto de las cabeceras no ensanche la página) y en móvil la tabla conserva el ancho que tiene
 * en una tableta (46rem) y se desplaza dentro de ella.
 */
@Component({
  selector: 'qx-seccion-admin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  imports: [EstadoVacioComponent, EsqueletoComponent],
  template: `
    <section class="qx-seccion-admin" [attr.data-testid]="'seccion-admin-' + ruta()" [attr.aria-labelledby]="'admin-' + ruta() + '-titulo'">
      <h2 [id]="'admin-' + ruta() + '-titulo'">{{ titulo() }}</h2>
      @if (descripcion()) {
        <p class="descripcion">{{ descripcion() }}</p>
      }
      <ng-content select="[cabecera]" />
      @if (cargando()) {
        <qx-esqueleto [lineas]="6" alto="28px" />
      } @else if (vacio()) {
        <qx-estado-vacio titulo="Sin datos" [frase]="frase()" />
      } @else {
        <ng-content />
      }
    </section>
  `,
  styles: `
    .qx-seccion-admin { display: flex; flex-direction: column; gap: var(--qx-space-3); }
    .qx-seccion-admin h2 { margin: 0; }
    .qx-seccion-admin h3 { margin: var(--qx-space-3) 0 0; font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    .qx-seccion-admin .descripcion { margin: 0; color: var(--qx-text-muted); font-size: var(--qx-size-sm); max-width: 80ch; }
    .qx-seccion-admin .nota { margin: 0; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .qx-seccion-admin .envoltura { position: relative; overflow-x: auto; }
    .qx-seccion-admin .tabla { width: 100%; border-collapse: collapse; font-size: var(--qx-size-sm); }
    .qx-seccion-admin .tabla th, .qx-seccion-admin .tabla td {
      min-height: 32px; height: auto; padding: 2px var(--qx-space-2); border-bottom: 1px solid var(--qx-border-soft); text-align: left; vertical-align: middle;
    }
    .qx-seccion-admin .tabla th { font-size: var(--qx-size-xs); color: var(--qx-text-muted); background: var(--qx-bg-subtle); }
    .qx-seccion-admin .mono { font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); white-space: nowrap; }
    .qx-seccion-admin .tabla button, .qx-seccion-admin .tabla select {
      min-height: 32px; padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-sm);
      background: var(--qx-bg); color: var(--qx-text-body); cursor: pointer; font-size: var(--qx-size-sm);
    }
    .qx-seccion-admin .tabla button:disabled, .qx-seccion-admin .tabla select:disabled { opacity: 0.55; cursor: not-allowed; }
    .qx-seccion-admin [role='switch'][aria-checked='true'] { border-color: var(--qx-success); color: var(--qx-success); font-weight: var(--qx-weight-bold); }
    .qx-seccion-admin .aplicar { border-color: var(--qx-text-link); color: var(--qx-text-link); font-weight: var(--qx-weight-bold); }
    .qx-seccion-admin .peligro { border-color: var(--qx-danger); color: var(--qx-danger); }
    .qx-seccion-admin .tabla td.acciones { white-space: normal; }
    .qx-seccion-admin .acciones { display: flex; gap: var(--qx-space-1); flex-wrap: wrap; align-content: center; align-items: center; }
    .qx-seccion-admin tr.vigente { background: var(--qx-success-bg); }
    .qx-seccion-admin tr.inactivo td { color: var(--qx-text-muted); }
    .qx-seccion-admin .formulario {
      display: grid; gap: var(--qx-space-3); padding: var(--qx-space-4); border: 1px solid var(--qx-border-soft);
      border-radius: var(--qx-radius); background: var(--qx-bg-subtle);
    }
    .qx-seccion-admin .formulario h3 { margin: 0; }
    .qx-seccion-admin .campo { display: grid; gap: var(--qx-space-1); align-content: start; }
    .qx-seccion-admin .campo > label, .qx-seccion-admin .campo > .etiqueta { font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .qx-seccion-admin .campo .ayuda { margin: 0; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .qx-seccion-admin .campos { display: grid; gap: var(--qx-space-3); grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); align-items: start; }
    .qx-seccion-admin .formulario input:not([type='checkbox']), .qx-seccion-admin .formulario select, .qx-seccion-admin .formulario textarea {
      min-height: var(--qx-tap-min); padding: var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius-sm);
      background: var(--qx-bg); color: var(--qx-text-body); font: inherit; width: 100%; box-sizing: border-box;
    }
    .qx-seccion-admin .formulario textarea { min-height: 8rem; resize: vertical; }
    .qx-seccion-admin .formulario textarea.codigo, .qx-seccion-admin .formulario input.codigo { font-family: var(--qx-font-mono); font-size: var(--qx-size-sm); }
    .qx-seccion-admin .casilla { display: flex; align-items: flex-start; gap: var(--qx-space-2); min-height: var(--qx-tap-min); font-size: var(--qx-size-sm); }
    .qx-seccion-admin .casilla input { width: 20px; height: 20px; margin-top: 2px; flex: none; accent-color: var(--qx-text-link); }
    .qx-seccion-admin .botones { display: flex; gap: var(--qx-space-2); flex-wrap: wrap; align-items: center; }
    .qx-seccion-admin .errores { margin: 0; padding-left: var(--qx-space-4); color: var(--qx-danger); font-size: var(--qx-size-sm); }
    .qx-seccion-admin .paginacion { display: flex; gap: var(--qx-space-2); align-items: center; justify-content: flex-end; }
    @media (max-width: 767.98px) { .qx-seccion-admin .tabla { min-width: 46rem; } }
  `,
})
export class SeccionAdminComponent {
  readonly ruta = input.required<string>();
  readonly titulo = input.required<string>();
  /** Qué muestra la sección cuando tiene datos; se usa en el estado vacío. */
  readonly frase = input.required<string>();
  readonly descripcion = input('');
  readonly cargando = input(false);
  readonly vacio = input(false);
}
