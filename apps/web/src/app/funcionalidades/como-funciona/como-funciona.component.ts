import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideArrowRight,
  lucideCamera,
  lucideFileText,
  lucideSend,
  lucideUserCheck,
} from '@ng-icons/lucide';

import { PreferenciasAccesibilidadService } from '../../compartido/accesibilidad/preferencias-accesibilidad.service';
import { fechaVigencia } from '../../compartido/ui/documento-legal.logica';
import { EncabezadoPaginaComponent } from '../../compartido/ui/encabezado-pagina.component';
import { qxRevisar, qxSeguridad, qxSinInternet, qxTocar } from '../../compartido/ui/iconos-guia';
import { StateBadgeComponent } from '../../compartido/ui/state-badge.component';
import {
  EN_UNA_FRASE,
  ESENCIAL_GUIA,
  ESTADOS_GUIA,
  GLOSARIO,
  PASOS,
  PREGUNTAS,
  SEGURIDAD,
  VERSION_GUIA,
  VIGENCIA_GUIA,
} from './contenido/guia';

/**
 * `/como-funciona`: guía de uso en lectura fácil (`contenido/guia.ts`): lo esencial, QTPillo en una frase, tu seguridad
 * primero, los siete pasos con su pictograma, qué significa cada estado (nombre y tono de `compartido/ui/estados.ts`),
 * palabras que vas a ver y preguntas frecuentes. Enlaza «Así cuidamos tu reporte» en vez de repetirla.
 *
 * Con la preferencia de lectura fácil muestra la versión breve (lo esencial, la frase, la seguridad y el título de cada
 * paso) y un botón para ver la guía completa.
 */
@Component({
  selector: 'qx-como-funciona',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgIcon, EncabezadoPaginaComponent, StateBadgeComponent],
  viewProviders: [
    provideIcons({
      lucideArrowRight,
      lucideCamera,
      lucideFileText,
      lucideSend,
      lucideUserCheck,
      qxRevisar,
      qxSeguridad,
      qxSinInternet,
      qxTocar,
    }),
  ],
  template: `
    <div class="qx-container-narrow guia" data-testid="pantalla-como-funciona" [attr.data-version]="breve() ? 'breve' : 'completa'">
      <qx-encabezado-pagina titulo="Cómo funciona QTPillo" bajada="Guía paso a paso para reportar una infracción y seguir tu reporte." />
      <p class="vigencia">Versión {{ version }}, vigente desde el {{ vigencia }}.</p>

      <section class="esencial" aria-labelledby="guia-titulo-esencial" data-testid="guia-esencial">
        <h2 id="guia-titulo-esencial">Lo esencial</h2>
        <ul>
          @for (frase of esencial; track $index) {
            <li>{{ frase }}</li>
          }
        </ul>
      </section>

      <section aria-labelledby="guia-titulo-frase" data-testid="guia-una-frase">
        <h2 id="guia-titulo-frase">QTPillo en una frase</h2>
        <p>{{ enUnaFrase }}</p>
      </section>

      <section class="seguridad" aria-labelledby="guia-titulo-seguridad" data-testid="guia-seguridad">
        <h2 id="guia-titulo-seguridad">
          <ng-icon name="qxSeguridad" size="32" strokeWidth="1.5" aria-hidden="true" />
          Antes de empezar: tu seguridad primero
        </h2>
        <ul>
          @for (frase of seguridad; track $index) {
            <li>{{ frase }}</li>
          }
        </ul>
      </section>

      <section aria-labelledby="guia-titulo-pasos" data-testid="guia-pasos">
        <h2 id="guia-titulo-pasos">Paso a paso</h2>
        <ol class="pasos">
          @for (paso of pasos; track paso.numero) {
            <li class="paso" [attr.data-testid]="'guia-paso-' + paso.numero">
              <ng-icon class="pictograma" [name]="paso.icono" size="32" strokeWidth="1.5" aria-hidden="true" />
              <div>
                <h3>Paso {{ paso.numero }}. {{ paso.titulo }}</h3>
                @if (!breve()) {
                  <ul>
                    @for (frase of paso.frases; track $index) {
                      <li>{{ frase }}</li>
                    }
                  </ul>
                  @if (paso.enlace; as enlace) {
                    <p class="enlace"><a [routerLink]="enlace.ruta">{{ enlace.texto }}<ng-icon name="lucideArrowRight" size="20" strokeWidth="1.5" aria-hidden="true" /></a></p>
                  }
                }
              </div>
            </li>
          }
        </ol>
      </section>

      @if (lecturaFacil()) {
        <button type="button" class="alternar" data-testid="btn-guia-completa" [attr.aria-expanded]="!breve()" (click)="completa.set(breve())">
          {{ breve() ? 'Ver la guía completa' : 'Ver solo la versión breve' }}
        </button>
      }

      @if (!breve()) {
        <section aria-labelledby="guia-titulo-estados" data-testid="guia-estados">
          <h2 id="guia-titulo-estados">Qué significa cada estado de tu reporte</h2>
          @for (item of estados; track item.estado) {
            <div class="estado" [attr.data-testid]="'guia-estado-' + item.estado">
              <h3><qx-state-badge [estado]="item.estado" /></h3>
              <ul>
                <li><strong>Qué significa:</strong> {{ item.significa }}</li>
                <li><strong>Qué puedes hacer:</strong> {{ item.puedes }}</li>
              </ul>
            </div>
          }
        </section>

        <section aria-labelledby="guia-titulo-palabras" data-testid="guia-glosario">
          <h2 id="guia-titulo-palabras">Palabras que vas a ver</h2>
          @for (termino of glosario; track termino.termino) {
            <h3>{{ termino.termino }}</h3>
            <ul>
              @for (frase of termino.frases; track $index) {
                <li>{{ frase }}</li>
              }
            </ul>
          }
        </section>

        <section aria-labelledby="guia-titulo-preguntas" data-testid="guia-preguntas">
          <h2 id="guia-titulo-preguntas">Preguntas frecuentes</h2>
          @for (item of preguntas; track item.pregunta) {
            <h3>{{ item.pregunta }}</h3>
            <p>{{ item.respuesta }}</p>
            @if (item.enlace; as enlace) {
              <p class="enlace"><a [routerLink]="enlace.ruta">{{ enlace.texto }}<ng-icon name="lucideArrowRight" size="20" strokeWidth="1.5" aria-hidden="true" /></a></p>
            }
          }
        </section>
      }
    </div>
  `,
  styles: `
    .guia { display: grid; gap: var(--qx-space-6); }
    .guia > qx-encabezado-pagina { margin-bottom: 0; }
    h2, h3, p, ul, ol { margin: 0; }
    h2 { display: flex; align-items: center; gap: var(--qx-space-2); margin-bottom: var(--qx-space-3); }
    h3 { margin-block: var(--qx-space-4) var(--qx-space-2); font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    ul { padding-left: var(--qx-space-5); display: grid; gap: var(--qx-space-2); }
    .vigencia { margin-top: calc(-1 * var(--qx-space-4)); font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .esencial, .seguridad { padding: var(--qx-space-4) var(--qx-space-5); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); background: var(--qx-bg-subtle); }
    .seguridad h2 ng-icon { color: var(--qx-text-link); }
    .pasos { list-style: none; padding: 0; display: grid; gap: var(--qx-space-5); }
    .paso { display: grid; grid-template-columns: 48px 1fr; gap: var(--qx-space-3); align-items: start; }
    .paso h3 { margin-top: var(--qx-space-2); }
    .pictograma {
      display: grid; place-items: center; width: 48px; height: 48px; border-radius: 50%;
      background: var(--qx-info-bg); color: var(--qx-info);
    }
    .enlace { margin-top: var(--qx-space-2); }
    .enlace a { display: inline-flex; align-items: center; gap: var(--qx-space-1); min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); }
    .alternar {
      justify-self: start; min-height: var(--qx-tap-min); padding: 0 var(--qx-space-5); border: 1px solid var(--qx-text-link);
      border-radius: var(--qx-radius); background: transparent; color: var(--qx-text-link); font-weight: var(--qx-weight-bold); cursor: pointer;
    }
    .estado h3 { margin-top: var(--qx-space-5); }
  `,
})
export class ComoFuncionaComponent {
  private readonly ajustes = inject(PreferenciasAccesibilidadService);

  protected readonly version = VERSION_GUIA;
  protected readonly vigencia = fechaVigencia(VIGENCIA_GUIA);
  protected readonly esencial = ESENCIAL_GUIA;
  protected readonly enUnaFrase = EN_UNA_FRASE;
  protected readonly seguridad = SEGURIDAD;
  protected readonly pasos = PASOS;
  protected readonly estados = ESTADOS_GUIA;
  protected readonly glosario = GLOSARIO;
  protected readonly preguntas = PREGUNTAS;

  /** La persona pidió lectura fácil en sus ajustes. */
  protected readonly lecturaFacil = computed(() => this.ajustes.preferencias().lectura_facil);
  /** Con lectura fácil, pidió ver la guía completa. */
  protected readonly completa = signal(false);
  protected readonly breve = computed(() => this.lecturaFacil() && !this.completa());
}
