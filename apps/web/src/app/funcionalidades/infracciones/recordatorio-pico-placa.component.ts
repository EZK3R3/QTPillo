import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCar, lucideCircleAlert, lucideCircleCheck, lucideCircleHelp, lucideClock } from '@ng-icons/lucide';

import { CatalogoService } from './catalogo.service';
import { evaluarDigito, type ResultadoPicoPlaca } from './picoplaca';
import { RecordatorioPicoPlacaService } from './recordatorio-pico-placa.service';
import { mensajeRecordatorio, tipoLegible, type MensajeRecordatorio, type TonoRecordatorio } from './recordatorio.logica';

const ICONO: Readonly<Record<TonoRecordatorio, string>> = {
  restringe: 'lucideCircleAlert',
  hoy: 'lucideClock',
  libre: 'lucideCircleCheck',
  neutral: 'lucideCircleHelp',
};

/** Cada minuto se vuelve a evaluar: la franja puede empezar o terminar con la portada abierta. */
const REEVALUAR_MS = 60_000;

/**
 * Recordatorio de pico y placa en la portada (S9, DA-41): semáforo de hoy para el dígito guardado en este teléfono.
 * Sin recordatorio no se pinta nada y NO se pide el catálogo. Con recordatorio carga `CatalogoService.cargarPicoPlaca()`
 * (lectura pública, cacheada por el service worker) y evalúa con `evaluarDigito` en la hora de la ciudad. Nunca hay
 * placa: solo el dígito. `data-testid`: `recordatorio-pico-placa` (`data-tono`, `data-motivo`).
 */
@Component({
  selector: 'qx-recordatorio-pico-placa',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgIcon],
  viewProviders: [provideIcons({ lucideCar, lucideCircleAlert, lucideCircleCheck, lucideCircleHelp, lucideClock })],
  template: `
    @if (recordatorio(); as r) {
      <section
        class="semaforo"
        data-testid="recordatorio-pico-placa"
        [attr.data-tono]="mensaje()?.tono"
        [attr.data-motivo]="resultado()?.motivo ?? null"
        aria-labelledby="titulo-recordatorio"
      >
        <span class="luz" aria-hidden="true"><ng-icon [name]="icono()" size="24" strokeWidth="1.5" /></span>
        <div class="cuerpo" aria-live="polite">
          <p class="antetitulo"><ng-icon name="lucideCar" size="20" strokeWidth="1.5" aria-hidden="true" />Pico y placa hoy · {{ tipo() }}{{ ciudad() ? ' · ' + ciudad() : '' }}</p>
          <h2 id="titulo-recordatorio">{{ mensaje()?.titulo }}</h2>
          <p class="detalle">{{ mensaje()?.detalle }}</p>
          <a routerLink="/infracciones/pico-y-placa" class="enlace" data-testid="lnk-recordatorio-detalle">Ver la semana o cambiar el dígito {{ r.digito }}</a>
        </div>
      </section>
    }
  `,
  styles: `
    :host { display: block; }
    .semaforo {
      --luz: var(--qx-neutral-fill); --fondo: var(--qx-neutral-bg); --tinta: var(--qx-neutral);
      display: flex; gap: var(--qx-space-3); align-items: flex-start; padding: var(--qx-space-4);
      border: 1px solid var(--qx-border-soft); border-left: 4px solid var(--luz); border-radius: var(--qx-radius-lg); background: var(--fondo);
    }
    .semaforo[data-tono='restringe'] { --luz: var(--qx-danger-fill); --fondo: var(--qx-danger-bg); --tinta: var(--qx-danger); }
    .semaforo[data-tono='hoy'] { --luz: var(--qx-warning-fill); --fondo: var(--qx-warning-bg); --tinta: var(--qx-warning); }
    .semaforo[data-tono='libre'] { --luz: var(--qx-success-fill); --fondo: var(--qx-success-bg); --tinta: var(--qx-success); }
    .luz { flex: none; display: grid; place-items: center; width: 44px; height: 44px; border-radius: 50%; background: var(--qx-bg); color: var(--tinta); box-shadow: inset 0 0 0 2px var(--luz); }
    .cuerpo { min-width: 0; display: grid; gap: var(--qx-space-1); }
    p, h2 { margin: 0; }
    .antetitulo { display: flex; align-items: center; gap: var(--qx-space-1); font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold); color: var(--qx-text-body); }
    h2 { font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); color: var(--tinta); }
    .detalle { color: var(--qx-text-body); }
    .enlace { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); }
  `,
})
export class RecordatorioPicoPlacaComponent {
  private readonly servicio = inject(RecordatorioPicoPlacaService);
  private readonly catalogo = inject(CatalogoService);

  protected readonly recordatorio = this.servicio.recordatorio;
  private readonly ahora = signal(new Date());

  private readonly datosCiudad = computed(() => {
    const r = this.recordatorio();
    return r ? (this.catalogo.ciudades().find((c) => c.codigo_dane === r.ciudad) ?? null) : null;
  });
  protected readonly ciudad = computed(() => this.datosCiudad()?.nombre ?? '');
  protected readonly tipo = computed(() => {
    const r = this.recordatorio();
    return r ? tipoLegible(r.tipo_vehiculo).replace(/^./, (l) => l.toUpperCase()) : '';
  });

  protected readonly resultado = computed<ResultadoPicoPlaca | null>(() => {
    const r = this.recordatorio();
    const ciudad = this.datosCiudad();
    if (!r || !ciudad || this.catalogo.estadoPicoPlaca() !== 'listo') return null;
    try {
      return evaluarDigito({
        digito: r.digito,
        posicion: r.posicion,
        tipoVehiculo: r.tipo_vehiculo,
        fechaHora: this.ahora(),
        ciudad,
        reglas: this.catalogo.reglas(),
        diasNoHabiles: this.catalogo.diasNoHabiles(),
      });
    } catch {
      return null;
    }
  });

  protected readonly mensaje = computed<MensajeRecordatorio | null>(() => {
    const r = this.recordatorio();
    return r ? mensajeRecordatorio(this.catalogo.estadoPicoPlaca(), this.resultado(), r, this.ciudad()) : null;
  });
  protected readonly icono = computed(() => ICONO[this.mensaje()?.tono ?? 'neutral']);

  constructor() {
    // Solo con recordatorio se pide el catálogo (S9): sin él la portada no hace ninguna lectura de pico y placa.
    effect(() => {
      if (this.recordatorio()) untracked(() => void this.catalogo.cargarPicoPlaca());
    });
    const temporizador = setInterval(() => this.ahora.set(new Date()), REEVALUAR_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(temporizador));
  }
}
