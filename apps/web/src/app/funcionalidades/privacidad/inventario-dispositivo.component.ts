import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { resumenFila } from '../../compartido/privacidad/exportar-copia.logica';
import { ETIQUETAS_ALMACEN, ETIQUETAS_CATEGORIA } from '../../compartido/privacidad/inventario.logica';
import { TEXTO_COPIA_APLICACION, textoCola, textoCookies, textoEspacio } from './centro-privacidad.logica';
import type { ResumenCentro } from './centro-privacidad.service';

/**
 * Inventario en vivo del Centro de privacidad (R2.6): cada dato que QTPillo guarda en este dispositivo con su categoría,
 * finalidad, conservación, almacén y si está guardado (con su tamaño); nunca su contenido. Lo que el navegador guarda
 * para este sitio sin estar en el registro sale marcado como «No declarado». Además: los reportes sin enviar, por qué
 * la copia de la aplicación no se borra, el espacio usado y «¿Y las cookies?» con el conteo real.
 */
@Component({
  selector: 'qx-inventario-dispositivo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="bloque" aria-labelledby="privacidad-inventario-titulo" data-testid="privacidad-inventario">
      <h2 id="privacidad-inventario-titulo">Lo que QTPillo guarda en este dispositivo</h2>
      <p>Así está ahora en este navegador. Nunca mostramos el contenido de tu sesión.</p>
      <ul class="filas">
        @for (fila of filas(); track fila.id) {
          <li
            class="fila"
            data-testid="inventario-fila"
            [attr.data-clave]="fila.clave"
            [attr.data-almacen]="fila.almacen"
            [attr.data-estado]="fila.estado"
            [attr.data-declarada]="fila.declarada"
          >
            <p class="cabeza">
              <span class="categoria" [class.ajena]="!fila.declarada">{{ fila.categoria }}</span>
              <span>{{ fila.resumen }}</span>
            </p>
            <p>{{ fila.finalidad }}</p>
            <dl>
              <div>
                <dt>Dónde</dt>
                <dd>{{ fila.donde }}</dd>
              </div>
              <div>
                <dt>Nombre técnico</dt>
                <dd><code>{{ fila.clave }}</code></dd>
              </div>
              @if (fila.conservacion) {
                <div>
                  <dt>Cuánto dura</dt>
                  <dd>{{ fila.conservacion }}</dd>
                </div>
              }
            </dl>
          </li>
        }
      </ul>
      <h3>Reportes sin enviar</h3>
      <p data-testid="privacidad-cola" [attr.data-pendientes]="resumen().pendientes">{{ cola() }}</p>
      <h3>Copia de la aplicación</h3>
      <p data-testid="privacidad-copia-aplicacion">{{ copiaAplicacion }}</p>
      @if (espacio(); as texto) {
        <p data-testid="privacidad-espacio">{{ texto }}</p>
      }
    </section>
    <section class="bloque" aria-labelledby="privacidad-cookies-titulo" data-testid="privacidad-cookies" [attr.data-cantidad]="resumen().cookies">
      <h2 id="privacidad-cookies-titulo">¿Y las cookies?</h2>
      <p>{{ cookies() }}</p>
    </section>
  `,
  styles: `
    :host { display: grid; gap: var(--qx-space-6); }
    .bloque { display: grid; gap: var(--qx-space-3); }
    h2, h3, p { margin: 0; }
    h3 { font-size: var(--qx-size-body); }
    .filas { display: grid; gap: var(--qx-space-3); margin: 0; padding: 0; list-style: none; }
    .fila { display: grid; gap: var(--qx-space-2); padding: var(--qx-space-4); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); }
    .cabeza { display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-2); font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .categoria { padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius-sm); }
    .categoria.ajena { border-color: var(--qx-warning); color: var(--qx-warning); background: var(--qx-warning-bg); }
    dl { display: grid; gap: var(--qx-space-1); margin: 0; font-size: var(--qx-size-sm); }
    dl div { display: flex; flex-wrap: wrap; column-gap: var(--qx-space-2); }
    dt { color: var(--qx-text-muted); }
    dd { margin: 0; overflow-wrap: anywhere; }
  `,
})
export class InventarioDispositivoComponent {
  readonly resumen = input.required<ResumenCentro>();

  protected readonly copiaAplicacion = TEXTO_COPIA_APLICACION;
  protected readonly filas = computed(() =>
    this.resumen().filas.map((fila) => ({
      id: `${fila.almacen} ${fila.clave}`,
      clave: fila.clave,
      almacen: fila.almacen,
      estado: fila.estado,
      declarada: fila.declarada,
      categoria: fila.categoria ? ETIQUETAS_CATEGORIA[fila.categoria] : 'No declarado',
      resumen: resumenFila(fila),
      finalidad: fila.finalidad ?? 'QTPillo no reconoce este dato: no está en su registro de almacenamiento.',
      donde: ETIQUETAS_ALMACEN[fila.almacen],
      conservacion: fila.conservacion,
    })),
  );
  protected readonly cola = computed(() => textoCola(this.resumen().pendientes, this.resumen().dondeCola));
  protected readonly cookies = computed(() => textoCookies(this.resumen().cookies));
  protected readonly espacio = computed(() => {
    const espacio = this.resumen().espacio;
    return espacio ? textoEspacio(espacio.usado, espacio.cuota) : null;
  });
}
