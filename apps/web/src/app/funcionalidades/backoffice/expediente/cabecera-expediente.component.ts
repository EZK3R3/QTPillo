import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';

import { CopiarTextoComponent } from '../../../compartido/ui/copiar-texto.component';
import { formatearFechaHora, formatearNumero } from '../../../compartido/ui/formato-es-co';
import { EstadoChipComponent } from '../estado-chip.component';
import type { ReporteExpediente } from '../servicios/expediente.service';
import { desfaseCaptura, origenCaptura } from './resumen.logica';
import { ETIQUETA_FAMILIA, familiaVehiculo } from './vehiculo.logica';
import { qxCamara, qxGaleria, qxVerificar } from '../../../compartido/ui/iconos-expediente';

/**
 * Cabecera del expediente (T14): número en mono con copiar y enlace a su verificación, estado con la etiqueta del
 * personal, origen de la captura (galería = modo demo, con insignia), versión del análisis y los tiempos: recibido
 * por el sistema (probatorio) y la fecha indicada por el dispositivo (señal) con su desfase. El autor es siempre
 * «ciudadano». Un escenario de demostración se nombra «Caso de demostración», nunca por su fixture técnico.
 */
@Component({
  selector: 'qx-cabecera-expediente',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgIcon, CopiarTextoComponent, EstadoChipComponent],
  viewProviders: [provideIcons({ qxCamara, qxGaleria, qxVerificar })],
  host: { 'data-testid': 'expediente-cabecera' },
  template: `
    <div class="fila">
      <a routerLink="/backoffice" class="volver" aria-keyshortcuts="b">← Bandeja</a>
      <h1 class="titulo">
        <span class="mono" data-testid="cabecera-numero">{{ reporte().numeroExpediente ?? 'Sin expediente' }}</span>
      </h1>
      @if (reporte().numeroExpediente; as numero) {
        <qx-copiar-texto [valor]="numero" [compacto]="true" testid="btn-copiar-expediente-cabecera" />
        <a class="verificar" [routerLink]="['/backoffice/verificar', numero]" data-testid="lnk-verificar-cabecera">
          <ng-icon name="qxVerificar" size="16" strokeWidth="1.5" aria-hidden="true" /> Consultar verificación del expediente
        </a>
      }
      <qx-estado-chip [estado]="reporte().estado" />
      <span class="insignia" [attr.data-demo]="origen().demo ? 'true' : null" data-testid="cabecera-origen">
        <ng-icon [name]="origen().demo ? 'qxGaleria' : 'qxCamara'" size="16" strokeWidth="1.5" aria-hidden="true" />
        {{ origen().etiqueta }}
      </span>
      @if (version() !== null) {
        <span class="insignia" data-testid="cabecera-version">Análisis actual · versión {{ version() }}</span>
      }
      @if (origen().escenario) {
        <span class="insignia" data-demo="true" data-testid="cabecera-demo">Caso de demostración</span>
      }
    </div>
    @if (origen().incoherente) {
      <p class="alerta" role="alert">La vía declarada en los metadatos no corresponde al origen registrado. Revisa la captura antes de decidir.</p>
    }
    <dl class="datos">
      <div>
        <dt>Recibido por el sistema</dt>
        <dd><time [attr.datetime]="reporte().recibidoEn">{{ fecha(reporte().recibidoEn) }}</time></dd>
      </div>
      <div>
        <dt>Fecha indicada por el dispositivo</dt>
        <dd>
          {{ reporte().capturadoEn ? fecha(reporte().capturadoEn) : '—' }}
          <span class="desfase" [attr.data-tono]="desfase().tono" data-testid="cabecera-desfase">{{ desfase().texto }}</span>
        </dd>
      </div>
      <div>
        <dt>Ciudad</dt>
        <dd>{{ reporte().ciudad ?? 'Fuera de las ciudades activas' }}</dd>
      </div>
      <div>
        <dt>Tipo declarado</dt>
        <dd>{{ tipo() }}</dd>
      </div>
      <div>
        <dt>Margen de precisión de la ubicación</dt>
        <dd>{{ reporte().precisionGpsM !== null ? '± ' + fmt(reporte().precisionGpsM, 0) + ' m' : '—' }}</dd>
      </div>
      <div>
        <dt>Autor</dt>
        <dd>ciudadano</dd>
      </div>
    </dl>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-2); margin-bottom: var(--qx-space-3); }
    .fila { display: flex; align-items: center; flex-wrap: wrap; gap: var(--qx-space-2) var(--qx-space-3); }
    .volver { font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold); }
    .titulo { margin: 0; font-size: var(--qx-size-h2); line-height: var(--qx-lh-h2); }
    .mono { font-family: var(--qx-font-mono); }
    .verificar { display: inline-flex; align-items: center; gap: 4px; min-height: 32px; font-size: var(--qx-size-sm); }
    .insignia {
      display: inline-flex; align-items: center; gap: 4px; padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill);
      background: var(--qx-bg-subtle); border: 1px solid var(--qx-border-soft); color: var(--qx-text-body); font-size: var(--qx-size-xs);
      font-weight: var(--qx-weight-bold);
    }
    .insignia[data-demo] { background: var(--qx-warning-bg); border-color: var(--qx-warning-fill); color: var(--qx-warning); }
    .alerta { margin: 0; color: var(--qx-danger); font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold); }
    .datos { display: flex; flex-wrap: wrap; gap: var(--qx-space-1) var(--qx-space-5); margin: 0; font-size: var(--qx-size-sm); }
    .datos div { display: flex; flex-direction: column; }
    dt { color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    dd { margin: 0; color: var(--qx-text); display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--qx-space-2); }
    .desfase { font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .desfase[data-tono='aviso'] { color: var(--qx-warning); font-weight: var(--qx-weight-bold); }
    .desfase[data-tono='alarma'] { color: var(--qx-danger); font-weight: var(--qx-weight-bold); }
  `,
})
export class CabeceraExpedienteComponent {
  readonly reporte = input.required<ReporteExpediente>();
  /** Versión de la corrida vigente, o `null` sin corridas visibles. */
  readonly version = input<number | null>(null);

  protected readonly fecha = formatearFechaHora;
  protected readonly fmt = formatearNumero;
  protected readonly desfase = computed(() => desfaseCaptura(this.reporte().capturadoEn, this.reporte().recibidoEn));
  protected readonly origen = computed(() => origenCaptura(this.reporte().origenCaptura, this.reporte().metadatos));
  protected readonly tipo = computed(() => {
    const t = this.reporte().tipoDeclarado;
    const f = familiaVehiculo(t);
    return t ? (f ? `${ETIQUETA_FAMILIA[f]}${t === 'taxi' ? ' (taxi)' : ''}` : t) : '—';
  });
}
