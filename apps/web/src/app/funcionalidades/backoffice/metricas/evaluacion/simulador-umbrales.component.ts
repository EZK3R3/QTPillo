import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, model, signal } from '@angular/core';

import { formatearNumero } from '../../../../compartido/ui/formato-es-co';
import { sufijoOrigen, type OrigenDato } from '../metricas.logica';
import { textoUmbral } from './produccion-continua.logica';
import { UMBRAL_MAXIMO, UMBRAL_MINIMO, ajustarUmbrales, simular, textoDiferencia, type BinTriage, type UmbralesSimulados, type UmbralesVigentes } from './simulador.logica';

let contador = 0;

/** Espera desde el último paso del deslizador hasta anunciar el resultado al lector de pantalla. */
export const ESPERA_ANUNCIO_MS = 500;

/**
 * Simulador de umbrales (EV-07): dos deslizadores accesibles (`sim-bajo`, `sim-alto`, con etiqueta y el valor en texto)
 * que recalculan en el navegador, sobre los bins del periodo, las aprobaciones que se habrían descartado
 * (`sim-aprobaciones-perdidas`), los rechazos que no llegarían a una persona (`sim-trabajo-ahorrado`), la carga humana
 * (`sim-carga`) y los descartes que pasarían a revisión sin haber sido verificados (`sim-sin-verificar`), todo en
 * `sim-resultado`. `sim-nota-alto` explica que el umbral alto solo cambia la etiqueta. `sim-restablecer` vuelve a los
 * umbrales del perfil. El resultado visible no es una región viva: `sim-anuncio` (`role="status"`, solo para el lector
 * de pantalla) resume el resultado `ESPERA_ANUNCIO_MS` después del último cambio, no en cada paso del deslizador. Cifras
 * en es-CO. Solo simula: nunca escribe perfiles ni configuraciones.
 */
@Component({
  selector: 'qx-simulador-umbrales',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="bloque" data-testid="simulador-umbrales" [attr.data-origen]="origen()" [attr.aria-labelledby]="id + '-titulo'">
      <h3 [id]="id + '-titulo'">Simulador de umbrales{{ sufijo() }}</h3>
      @if (origen() === 'simulado') {
        <span class="insignia" data-testid="aviso-simulado">Simulado</span>
      }
      <p class="nota">
        Calcula en tu navegador qué habría pasado con otros umbrales sobre los reportes del periodo. No cambia nada: los umbrales son la
        configuración del perfil publicado ({{ vigente().perfil }}) y se cambian publicando un perfil nuevo en Administración.
      </p>
      @if (!vigente().exactos) {
        <p class="nota" data-testid="sim-no-exactos">
          Los umbrales del perfil ({{ umbral(vigente().bajoPerfil) }} y {{ umbral(vigente().altoPerfil) }}) no son enteros: el simulador trabaja
          con enteros y parte de {{ vigente().bajo }} y {{ vigente().alto }}.
        </p>
      }
      @if (vigente().perfiles > 1) {
        <p class="nota">{{ entero(vigente().perfiles) }} perfiles puntuaron el periodo; el simulador parte del más reciente.</p>
      }
      <div class="controles">
        <div class="control">
          <label [for]="id + '-bajo'">Umbral bajo: por debajo se descarta sin revisión</label>
          <div class="fila">
            <input
              type="range"
              [id]="id + '-bajo'"
              [min]="minimo"
              [max]="maximo"
              step="1"
              [value]="umbrales().bajo"
              [attr.aria-valuetext]="umbrales().bajo + ' puntos'"
              (input)="mover('bajo', $event)"
              data-testid="sim-bajo"
            />
            <output [attr.for]="id + '-bajo'">{{ umbrales().bajo }}</output>
          </div>
          <span class="nota">Vigente: {{ umbral(vigente().bajoPerfil) }}</span>
        </div>
        <div class="control">
          <label [for]="id + '-alto'">Umbral alto: desde aquí la etiqueta es «aceptar»</label>
          <div class="fila">
            <input
              type="range"
              [id]="id + '-alto'"
              [min]="minimo"
              [max]="maximo"
              step="1"
              [value]="umbrales().alto"
              [attr.aria-valuetext]="umbrales().alto + ' puntos'"
              (input)="mover('alto', $event)"
              data-testid="sim-alto"
            />
            <output [attr.for]="id + '-alto'">{{ umbrales().alto }}</output>
          </div>
          <span class="nota">Vigente: {{ umbral(vigente().altoPerfil) }}</span>
        </div>
        <button type="button" class="restablecer" [disabled]="sinCambios()" (click)="restablecer()" data-testid="sim-restablecer">Volver a los umbrales vigentes</button>
      </div>
      <div class="resultado" data-testid="sim-resultado">
        <dl>
          <div>
            <dt>Aprobaciones que se habrían descartado</dt>
            <dd><strong data-testid="sim-aprobaciones-perdidas">{{ entero(r().aprobacionesPerdidas) }}</strong> de {{ entero(r().aprobados) }} aprobadas</dd>
          </div>
          <div>
            <dt>Rechazos que ya no llegarían a una persona</dt>
            <dd>
              <strong data-testid="sim-trabajo-ahorrado">{{ entero(r().trabajoAhorrado) }}</strong> de {{ entero(r().rechazados) }} rechazados ·
              {{ entero(r().trabajoAhorradoFraude) }} por manipulación
            </dd>
          </div>
          <div>
            <dt>Carga humana</dt>
            <dd><strong data-testid="sim-carga">{{ entero(r().carga) }}</strong> reportes · vigente {{ entero(cargaVigente()) }} ({{ diferenciaCarga() }})</dd>
          </div>
          <div>
            <dt>Descartes que pasarían a revisión</dt>
            <dd><strong data-testid="sim-sin-verificar">{{ entero(r().sinVerificar) }}</strong> de {{ entero(r().descartadosIa) }} descartados por la IA; nadie los ha verificado</dd>
          </div>
        </dl>
        <p class="nota" data-testid="sim-nota-alto">{{ notaAlto() }}</p>
      </div>
      <p class="sr" role="status" aria-live="polite" data-testid="sim-anuncio">{{ anuncio() }}</p>
    </section>
  `,
  styles: `
    :host { display: block; }
    .bloque { display: flex; flex-direction: column; gap: var(--qx-space-2); padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); }
    h3 { margin: 0; font-size: var(--qx-size-body); }
    .nota { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .insignia { align-self: flex-start; padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-warning-bg); color: var(--qx-warning); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
    .controles { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--qx-space-3) var(--qx-space-5); }
    .control { display: flex; flex-direction: column; gap: 2px; min-width: 14rem; flex: 1; }
    label { font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .fila { display: flex; align-items: center; gap: var(--qx-space-2); }
    input { flex: 1; min-height: var(--qx-tap-min); margin: 0; accent-color: var(--qx-text-link); }
    output { min-width: 3ch; font-size: var(--qx-size-h3); font-weight: var(--qx-weight-bold); color: var(--qx-text); font-variant-numeric: tabular-nums; text-align: right; }
    .restablecer { min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text); font: inherit; font-size: var(--qx-size-sm); cursor: pointer; }
    .restablecer:disabled { color: var(--qx-text-muted); cursor: default; }
    dl { display: grid; grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); gap: var(--qx-space-2); margin: 0; }
    dl > div { padding: var(--qx-space-2); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    dt { font-size: var(--qx-size-xs); color: var(--qx-text-muted); font-weight: var(--qx-weight-bold); }
    dd { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text); }
    strong { font-size: var(--qx-size-h3); font-variant-numeric: tabular-nums; }
    .sr { position: absolute; width: 1px; height: 1px; margin: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  `,
})
export class SimuladorUmbralesComponent {
  readonly bins = input.required<readonly BinTriage[]>();
  readonly vigente = input.required<UmbralesVigentes>();
  /** Umbrales simulados (enteros, bajo < alto); quien lo usa los comparte con el histograma. */
  readonly umbrales = model.required<UmbralesSimulados>();
  readonly origen = input<OrigenDato>('real');

  protected readonly id = `qx-simulador-${++contador}`;
  protected readonly minimo = UMBRAL_MINIMO;
  protected readonly maximo = UMBRAL_MAXIMO;
  protected readonly umbral = textoUmbral;
  /** Cifra entera en es-CO, con punto de miles. */
  protected readonly entero = (n: number): string => formatearNumero(n, 0);
  /** Lo que lee el lector de pantalla: vacío hasta que la persona mueve un umbral y deja de moverlo. */
  protected readonly anuncio = signal('');
  private temporizador: ReturnType<typeof setTimeout> | null = null;

  protected readonly sufijo = computed(() => sufijoOrigen(this.origen()));
  protected readonly r = computed(() => simular(this.bins(), this.umbrales()));
  protected readonly cargaVigente = computed(() => simular(this.bins(), this.vigente()).carga);
  protected readonly diferenciaCarga = computed(() => textoDiferencia(this.r().carga, this.cargaVigente()));
  protected readonly sinCambios = computed(() => this.umbrales().bajo === this.vigente().bajo && this.umbrales().alto === this.vigente().alto);
  protected readonly notaAlto = computed(() => {
    const r = this.r();
    const cambio = r.cambioEtiqueta === 1 ? '1 reporte cambiaría' : `${formatearNumero(r.cambioEtiqueta, 0)} reportes cambiarían`;
    return (
      `El umbral alto solo cambia la etiqueta entre «revisar» y «aceptar»: las dos llegan a una persona, así que no cambia qué se ` +
      `descarta ni la carga. Con alto ${this.umbrales().alto}, ${cambio} de etiqueta (${this.entero(r.aRevisar)} en «revisar» y ${this.entero(r.aAceptar)} en «aceptar»).`
    );
  });
  /** Resumen que se anuncia tras mover un umbral. */
  protected readonly textoAnuncio = computed(() => {
    const r = this.r();
    const u = this.umbrales();
    return (
      `Con bajo ${u.bajo} y alto ${u.alto}: ${this.entero(r.aprobacionesPerdidas)} de ${this.entero(r.aprobados)} aprobaciones se habrían descartado, ` +
      `${this.entero(r.trabajoAhorrado)} de ${this.entero(r.rechazados)} rechazos no llegarían a una persona y la carga humana sería de ` +
      `${this.entero(r.carga)} reportes (vigente ${this.entero(this.cargaVigente())}).`
    );
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.cancelarAnuncio());
  }

  protected mover(cual: 'bajo' | 'alto', evento: Event): void {
    const campo = evento.target as HTMLInputElement;
    const nuevos = ajustarUmbrales(this.umbrales(), { [cual]: Number(campo.value) });
    this.umbrales.set(nuevos);
    // Un valor fuera de su rango (bajo ≥ alto) se corrige también en el deslizador.
    if (Number(campo.value) !== nuevos[cual]) campo.value = String(nuevos[cual]);
    this.programarAnuncio();
  }

  protected restablecer(): void {
    this.umbrales.set({ bajo: this.vigente().bajo, alto: this.vigente().alto });
    this.programarAnuncio();
  }

  /** Anuncia el resultado cuando el deslizador lleva `ESPERA_ANUNCIO_MS` quieto (cada paso reinicia la espera). */
  private programarAnuncio(): void {
    this.cancelarAnuncio();
    this.temporizador = setTimeout(() => {
      this.temporizador = null;
      this.anuncio.set(this.textoAnuncio());
    }, ESPERA_ANUNCIO_MS);
  }

  private cancelarAnuncio(): void {
    if (this.temporizador !== null) clearTimeout(this.temporizador);
    this.temporizador = null;
  }
}
