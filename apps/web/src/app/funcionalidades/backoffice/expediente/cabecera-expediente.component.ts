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
 * Cabecera del expediente (T14): número en mono con copiar, estado con la etiqueta del personal, origen de la captura
 * (galería = modo demo, con insignia), versión del análisis y los tiempos: recibido por el sistema (probatorio) y la
 * fecha indicada por el dispositivo (señal) con su desfase, que resalta como hecho propio cuando es anómalo. La
 * verificación pública de este caso vive en la propia fila de identidad/estado, pegada a la derecha, con etiqueta
 * corta y el texto completo a demanda (hover y foco) más nombre accesible (CA-expediente-detalle-compacto): el
 * regreso a la bandeja vive en la subnavegación. El autor es siempre «ciudadano». Un escenario de demostración se
 * nombra «Caso de demostración», nunca por su fixture técnico.
 */
@Component({
  selector: 'qx-cabecera-expediente',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgIcon, CopiarTextoComponent, EstadoChipComponent],
  viewProviders: [provideIcons({ qxCamara, qxGaleria, qxVerificar })],
  host: { 'data-testid': 'expediente-cabecera' },
  template: `
    <div class="fila">
      <h1 class="titulo">
        <span class="mono" data-testid="cabecera-numero">{{ reporte().numeroExpediente ?? 'Sin expediente' }}</span>
      </h1>
      @if (reporte().numeroExpediente; as numero) {
        <qx-copiar-texto [valor]="numero" [compacto]="true" testid="btn-copiar-expediente-cabecera" />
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
      @if (reporte().numeroExpediente; as numero) {
        <!-- CA-expediente-detalle-compacto T1: la verificación vive en la fila de identidad/estado, a la derecha;
             etiqueta corta visible y el texto completo como nombre accesible + tooltip en hover y en foco. -->
        <span class="verificacion">
          <a
            class="verificar"
            [routerLink]="['/backoffice/verificar', numero]"
            data-testid="lnk-verificar-cabecera"
            aria-label="Ver verificación pública de este expediente"
            aria-describedby="tooltip-verificacion-fila"
            title="Ver verificación pública de este expediente"
          >
            <ng-icon name="qxVerificar" size="16" strokeWidth="1.5" aria-hidden="true" /> Verificación pública
          </a>
          <span id="tooltip-verificacion-fila" role="tooltip" class="tooltip">Ver verificación pública de este expediente</span>
        </span>
      }
    </div>
    @if (origen().incoherente) {
      <p class="alerta" role="alert">La vía declarada en los metadatos no corresponde al origen registrado. Revisa la captura antes de decidir.</p>
    }
    <dl class="datos">
      <div class="hito">
        <dt>Recibido por el sistema</dt>
        <dd><time [attr.datetime]="reporte().recibidoEn">{{ fecha(reporte().recibidoEn) }}</time></dd>
      </div>
      <div class="hito">
        <dt>Fecha indicada por el dispositivo</dt>
        <dd>
          {{ reporte().capturadoEn ? fecha(reporte().capturadoEn) : '—' }}
          <span class="desfase" [attr.data-tono]="desfase().tono" data-testid="cabecera-desfase">{{ desfase().texto }}</span>
        </dd>
      </div>
      <div class="dato">
        <dt>Ciudad</dt>
        <dd>{{ reporte().ciudad ?? 'Fuera de las ciudades activas' }}</dd>
      </div>
      <div class="dato">
        <dt>Tipo declarado</dt>
        <dd>{{ tipo() }}</dd>
      </div>
      <div class="menor">
        <dt>Margen de precisión de la ubicación</dt>
        <dd>{{ reporte().precisionGpsM !== null ? '± ' + fmt(reporte().precisionGpsM, 0) + ' m' : '—' }}</dd>
      </div>
      <div class="menor">
        <dt>Autor</dt>
        <dd>ciudadano</dd>
      </div>
    </dl>
  `,
  styles: `
    /* CA-expediente-jerarquia-visual: tamaño real de jerarquía (no ahorro de scroll). */
    :host { display: flex; flex-direction: column; gap: var(--qx-space-1); margin-bottom: var(--qx-space-3); }
    .fila { display: flex; align-items: center; flex-wrap: wrap; gap: var(--qx-space-1) var(--qx-space-3); }
    .titulo { margin: 0; font-size: 21px; /* CA-expediente-jerarquia-visual */ line-height: 1.25; }
    .mono { font-family: var(--qx-font-mono); }
    qx-copiar-texto, qx-estado-chip { font-size: 15px; /* CA-expediente-jerarquia-visual */ }
    /* T1: la verificación cierra la fila y se pega a la derecha sin mezclarse con «Verificar» de la navegación. */
    .verificacion { position: relative; display: inline-flex; margin-left: auto; }
    .verificar { display: inline-flex; align-items: center; gap: 4px; min-height: 24px; font-size: var(--qx-size-sm); color: var(--qx-text-link); }
    .tooltip {
      position: absolute; top: calc(100% + 4px); right: 0; z-index: 5; margin: 0; padding: 2px var(--qx-space-2);
      border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-sm); background: var(--qx-bg-subtle);
      color: var(--qx-text-body); font-size: var(--qx-size-xs); white-space: nowrap; opacity: 0; visibility: hidden;
    }
    /* El texto completo aparece al pasar el mouse y al enfocar con teclado, nunca solo con el title nativo. */
    .verificar:hover + .tooltip, .verificar:focus-visible + .tooltip { opacity: 1; visibility: visible; }
    .insignia {
      display: inline-flex; align-items: center; gap: 4px; padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill);
      background: var(--qx-bg-subtle); border: 1px solid var(--qx-border-soft); color: var(--qx-text-body); font-size: var(--qx-size-xs);
      font-weight: var(--qx-weight-bold);
    }
    .insignia[data-demo] { background: var(--qx-warning-bg); border-color: var(--qx-warning-fill); color: var(--qx-warning); }
    .alerta { margin: 0; color: var(--qx-danger); font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold); }
    .datos { display: flex; flex-wrap: wrap; gap: var(--qx-space-1) var(--qx-space-5); margin: 0; font-size: 14px; /* CA-expediente-jerarquia-visual */ }
    .datos div { display: flex; flex-direction: column; }
    dt { color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    dd { margin: 0; color: var(--qx-text); display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--qx-space-2); }
    .hito dd { font-size: 16px; /* CA-expediente-jerarquia-visual */ }
    .menor dt, .menor dd { font-size: 12px; /* CA-expediente-jerarquia-visual */ }
    .desfase { font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    /* El desfase anómalo se lee como hecho propio, en línea legible. */
    .desfase[data-tono='aviso'], .desfase[data-tono='alarma'] { flex-basis: 100%; font-size: 14px; /* CA-expediente-jerarquia-visual */ }
    .desfase[data-tono='aviso'] { color: var(--qx-warning); font-weight: var(--qx-weight-bold); }
    .desfase[data-tono='alarma'] { color: var(--qx-danger); font-weight: var(--qx-weight-bold); }
    @media (max-width: 767.98px) { .volver, .verificar { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); } }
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
