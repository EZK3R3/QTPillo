import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';

import { ControlSegmentadoComponent, type OpcionSegmentada } from '../../../compartido/ui/control-segmentado.component';
import { CopiarTextoComponent } from '../../../compartido/ui/copiar-texto.component';
import { DatoIconoComponent } from '../../../compartido/ui/dato-icono.component';
import { formatearFechaHora } from '../../../compartido/ui/formato-es-co';
import {
  qxAviso,
  qxCamara,
  qxCiudad,
  qxGaleria,
  qxReloj,
  qxUsuario,
  qxVehiculo,
  qxVerificar,
  qxVistaDetallada,
  qxVistaSimplificada,
} from '../../../compartido/ui/iconos-expediente';
import { EstadoChipComponent } from '../estado-chip.component';
import type { ReporteExpediente } from '../servicios/expediente.service';
import { desfaseCaptura, detalleRecibido, etiquetaChipDesfase, origenCaptura, tiempoRelativo } from './resumen.logica';
import { ETIQUETA_FAMILIA, familiaVehiculo } from './vehiculo.logica';
import { ETIQUETA_VISTA, type ModoVista } from './vista-expediente.service';

const OPCIONES_VISTA: readonly OpcionSegmentada[] = [
  { valor: 'simplificada', etiqueta: ETIQUETA_VISTA.simplificada, icono: qxVistaSimplificada },
  { valor: 'detallada', etiqueta: ETIQUETA_VISTA.detallada, icono: qxVistaDetallada },
];

/**
 * Cabecera del expediente en una línea desde 1024 px (DA-88): número en mono con copiar, estado del personal, origen
 * de la captura (galería = modo demo, con insignia), ciudad, tipo declarado y cuánto hace que el sistema lo recibió
 * —datos con ícono y sin rótulo visible: el rótulo queda en el nombre accesible y en el globo, y el de «recibido» trae
 * las fechas completas (recibido por el sistema, probatorio, y la indicada por el dispositivo, una señal)—, el chip de
 * desfase solo si es anómalo, la verificación pública como ícono y el control de la vista. En la vista Detallada suma
 * la versión del análisis y el autor, siempre «ciudadano». Un escenario de demostración se nombra «Caso de
 * demostración», nunca por su fixture técnico.
 */
@Component({
  selector: 'qx-cabecera-expediente',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgIcon, CopiarTextoComponent, EstadoChipComponent, DatoIconoComponent, ControlSegmentadoComponent],
  viewProviders: [provideIcons({ qxVerificar, qxAviso })],
  host: { 'data-testid': 'expediente-cabecera' },
  template: `
    <div class="fila">
      <div class="identidad">
        <h1 class="titulo">
          <span class="mono" data-testid="cabecera-numero">{{ reporte().numeroExpediente ?? 'Sin expediente' }}</span>
        </h1>
        @if (reporte().numeroExpediente; as numero) {
          <qx-copiar-texto [valor]="numero" [compacto]="true" testid="btn-copiar-expediente-cabecera" />
        }
        <qx-estado-chip [estado]="reporte().estado" />
        @if (reporte().numeroExpediente; as numero) {
          <a
            class="verificar"
            [routerLink]="['/backoffice/verificar', numero]"
            data-testid="lnk-verificar-cabecera"
            aria-label="Ver verificación pública de este expediente"
            aria-describedby="tooltip-verificacion-fila"
          >
            <ng-icon name="qxVerificar" size="18" strokeWidth="1.5" aria-hidden="true" />
            <span id="tooltip-verificacion-fila" role="tooltip" class="tooltip">Ver verificación pública de este expediente</span>
          </a>
        }
      </div>
      <div class="datos">
        <span class="origen" [attr.data-demo]="origen().demo ? 'true' : null" data-testid="cabecera-origen">
          <qx-dato-icono [icono]="origen().demo ? iconoGaleria : iconoCamara" rotulo="Origen de la captura" [valor]="origen().etiqueta" [tono]="origen().demo ? 'aviso' : 'neutro'" [soloIconoEnMovil]="true" />
        </span>
        @if (origen().escenario) {
          <span class="insignia" data-demo="true" data-testid="cabecera-demo">Caso de demostración</span>
        }
        <qx-dato-icono [icono]="iconoCiudad" rotulo="Ciudad" [valor]="reporte().ciudad ?? 'Fuera de las ciudades activas'" testid="dato-ciudad" />
        <qx-dato-icono [icono]="iconoVehiculo" rotulo="Tipo declarado" [valor]="tipo()" testid="dato-tipo-declarado" />
        <qx-dato-icono [icono]="iconoReloj" rotulo="Recibido" [valor]="recibido()" [detalle]="detalleRecibido()" testid="dato-recibido" />
        @if (chipDesfase(); as chip) {
          <span class="chip-desfase" [attr.data-tono]="desfase().tono" data-testid="chip-desfase" [title]="desfase().texto">
            <ng-icon name="qxAviso" size="14" strokeWidth="1.5" aria-hidden="true" />{{ chip }}
            <span class="qx-visually-hidden">: {{ desfase().texto }}</span>
          </span>
        }
        @if (detallada()) {
          @if (version() !== null) {
            <span class="insignia" data-testid="cabecera-version">Análisis actual · versión {{ version() }}</span>
          }
          <qx-dato-icono [icono]="iconoUsuario" rotulo="Autor" valor="ciudadano" testid="dato-autor" />
        }
      </div>
      <qx-control-segmentado class="vista" clave="vista" etiqueta="Vista del expediente" [opciones]="opcionesVista" [valor]="modo()" (valorChange)="cambiarVista($event)" />
      <div class="acciones"><ng-content select="[qxAccionCabecera]" /></div>
    </div>
    @if (origen().incoherente) {
      <p class="alerta" role="alert">La vía declarada en los metadatos no corresponde al origen registrado. Revisa la captura antes de decidir.</p>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-1); margin-bottom: var(--qx-space-1); }
    .fila { display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-1) var(--qx-space-3); }
    .identidad, .datos { display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-1) var(--qx-space-2); min-width: 0; }
    .titulo { margin: 0; font-size: 20px; line-height: 1.25; }
    .mono { font-family: var(--qx-font-mono); }
    .acciones { display: contents; }
    .vista { margin-left: auto; }
    .verificar { position: relative; display: inline-flex; align-items: center; justify-content: center; min-width: 28px; min-height: 28px; border-radius: var(--qx-radius-sm); color: var(--qx-text-link); }
    .verificar:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); }
    .tooltip {
      display: none; position: absolute; top: calc(100% + 4px); right: 0; z-index: 20; padding: 2px var(--qx-space-2); border: 1px solid var(--qx-border-soft);
      border-radius: var(--qx-radius-sm); background: var(--qx-bg); color: var(--qx-text-body); box-shadow: var(--qx-shadow-2);
      font-size: var(--qx-size-xs); white-space: nowrap; pointer-events: none;
    }
    .verificar:hover .tooltip, .verificar:focus-visible .tooltip { display: block; }
    .insignia {
      display: inline-flex; align-items: center; padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill);
      border: 1px solid var(--qx-border-soft); background: var(--qx-bg-subtle); color: var(--qx-text-body); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold);
    }
    .insignia[data-demo] { background: var(--qx-warning-bg); border-color: var(--qx-warning-fill); color: var(--qx-warning); }
    .origen { display: inline-flex; }
    .origen[data-demo] { padding: 0 2px; border-radius: var(--qx-radius-pill); background: var(--qx-warning-bg); }
    .chip-desfase {
      display: inline-flex; align-items: center; gap: 4px; padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill);
      font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold);
    }
    .chip-desfase[data-tono='aviso'] { background: var(--qx-warning-bg); color: var(--qx-warning); }
    .chip-desfase[data-tono='alarma'] { background: var(--qx-danger-bg); color: var(--qx-danger); }
    .alerta { margin: 0; color: var(--qx-danger); font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold); }
    @media (max-width: 767.98px) {
      .titulo { font-size: 17px; }
      .identidad { flex: 1 1 100%; }
      .verificar { min-width: var(--qx-tap-min); min-height: var(--qx-tap-min); }
      .datos { flex: 1 1 0; gap: 0 2px; }
    }
  `,
})
export class CabeceraExpedienteComponent {
  readonly reporte = input.required<ReporteExpediente>();
  /** Versión de la corrida vigente, o `null` sin corridas visibles. */
  readonly version = input<number | null>(null);
  readonly modo = input<ModoVista>('simplificada');
  readonly modoCambio = output<ModoVista>();

  protected readonly opcionesVista = OPCIONES_VISTA;
  protected readonly iconoCamara = qxCamara;
  protected readonly iconoGaleria = qxGaleria;
  protected readonly iconoCiudad = qxCiudad;
  protected readonly iconoVehiculo = qxVehiculo;
  protected readonly iconoReloj = qxReloj;
  protected readonly iconoUsuario = qxUsuario;

  protected readonly detallada = computed(() => this.modo() === 'detallada');
  protected readonly desfase = computed(() => desfaseCaptura(this.reporte().capturadoEn, this.reporte().recibidoEn));
  protected readonly chipDesfase = computed(() => etiquetaChipDesfase(this.desfase()));
  protected readonly origen = computed(() => origenCaptura(this.reporte().origenCaptura, this.reporte().metadatos));
  protected readonly recibido = computed(() => tiempoRelativo(this.reporte().recibidoEn) ?? formatearFechaHora(this.reporte().recibidoEn));
  protected readonly detalleRecibido = computed(() => detalleRecibido(this.reporte().recibidoEn, this.reporte().capturadoEn, formatearFechaHora));
  protected readonly tipo = computed(() => {
    const t = this.reporte().tipoDeclarado;
    const f = familiaVehiculo(t);
    return t ? (f ? `${ETIQUETA_FAMILIA[f]}${t === 'taxi' ? ' (taxi)' : ''}` : t) : 'Sin declarar';
  });

  protected cambiarVista(valor: string): void {
    if (valor === 'simplificada' || valor === 'detallada') this.modoCambio.emit(valor);
  }
}
