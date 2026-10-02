import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { NgIcon } from '@ng-icons/core';

import { EsqueletoComponent } from '../../../compartido/ui/esqueleto.component';
import { qxChevron, qxPropietario, qxRegistro } from '../../../compartido/ui/iconos-expediente';
import type { TarjetaRegistro, TipoTarjetaRegistro } from './ficha-integrada.logica';

const ICONO: Readonly<Record<TipoTarjetaRegistro, string>> = { runt: qxRegistro, propietario: qxPropietario };

/**
 * Tarjeta de un registro integrado en la mesa de decisión (DA-96): «Registro RUNT» o «Propietario y SIMIT», con el
 * mismo lenguaje de las afirmaciones (ícono, rótulo en versalitas, «Detalle» que abre el apartado «Registros RUNT y
 * SIMIT» y tono de borde, más el texto que lo dice) y el distintivo «Simulado» cuando la responde el proveedor
 * simulado (una etiqueta sobre el borde superior: no suma alto). No es una sugerencia del sistema: no lleva «Opinar».
 * En escritorio cada línea ocupa una sola línea (el resto, en el globo y en el apartado) para que la fila quepa en el
 * hueco junto a la evidencia; en móvil las líneas se parten. Mientras consulta, un esqueleto del alto de la tarjeta;
 * sin placa, sin API o con error, el motivo y su código, con «Reintentar» si sirve.
 */
@Component({
  selector: 'qx-tarjeta-registro',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, EsqueletoComponent],
  host: {
    'data-testid': 'tarjeta-registro',
    '[attr.data-tipo]': 'tarjeta().tipo',
    '[attr.data-estado]': 'tarjeta().estado',
    '[attr.data-tono]': 'tarjeta().tono',
    '[attr.aria-busy]': 'tarjeta().estado === "cargando" ? "true" : null',
  },
  template: `
    <header class="cabeza">
      <h3 class="titulo"><ng-icon [svg]="icono()" size="16" strokeWidth="1.5" aria-hidden="true" />{{ tarjeta().titulo }}</h3>
      @if (tarjeta().simulado) {
        <span class="distintivo" data-testid="distintivo-simulado" title="Datos inventados para la demostración">Simulado<span class="qx-visually-hidden">: datos inventados para la demostración</span></span>
      }
      <button type="button" class="detalle" (click)="verDetalle.emit()" [attr.aria-label]="'Ver detalle: ' + tarjeta().titulo" [attr.data-testid]="'btn-ver-detalle-' + tarjeta().tipo">
        Detalle<ng-icon [svg]="chevron" size="14" strokeWidth="1.5" aria-hidden="true" />
      </button>
    </header>
    @switch (tarjeta().estado) {
      @case ('cargando') {
        <qx-esqueleto class="esqueleto" [lineas]="4" alto="14px" data-testid="registro-cargando" />
        <p class="qx-visually-hidden">Consultando los registros…</p>
      }
      @default {
        @if (tarjeta().lineas.length) {
          <ul class="lista">
            @for (l of tarjeta().lineas; track l.clave) {
              <li [attr.data-clave]="l.clave" [attr.data-tono]="l.tono" data-testid="registro-linea">
                <div class="texto">
                  <p class="valor" [title]="l.rotuloAccesible + ': ' + l.valor">@if (l.rotuloVisible) {<span class="rotulo" aria-hidden="true">{{ l.rotulo }}: </span>}<span class="qx-visually-hidden">{{ l.rotuloAccesible }}: </span>{{ l.valor }}</p>
                  @if (l.descripcion) {
                    <p class="descripcion">{{ l.descripcion }}</p>
                  }
                </div>
              </li>
            }
          </ul>
        }
        @if (tarjeta().mensaje) {
          <p class="vacia" data-testid="registro-mensaje">
            {{ tarjeta().mensaje }}
            @if (tarjeta().codigo) {
              <span class="codigo">({{ tarjeta().codigo }})</span>
            }
          </p>
        }
        @if (tarjeta().reintentable) {
          <button type="button" class="reintentar" data-testid="btn-reintentar-registros" aria-label="Reintentar la consulta de los registros RUNT y SIMIT" (click)="reintentar.emit()">Reintentar</button>
        }
      }
    }
  `,
  styleUrl: './tarjeta-registro.component.css',
})
export class TarjetaRegistroComponent {
  readonly tarjeta = input.required<TarjetaRegistro>();
  readonly verDetalle = output();
  readonly reintentar = output();

  protected readonly chevron = qxChevron;
  protected readonly icono = computed(() => ICONO[this.tarjeta().tipo]);
}
