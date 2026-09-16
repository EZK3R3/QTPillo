import { Dialog } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert, lucideClock, lucideCloudOff } from '@ng-icons/lucide';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { BotonComponent } from '../../compartido/ui/boton.component';
import { abrirConfirmacion } from '../../compartido/ui/dialogo-confirmacion.component';
import { formatearFechaHora } from './formato';
import { mensajeErrorIngesta } from './ingesta/puerto-ingesta';
import type { EntradaCola } from './servicios/almacen-cola';
import { CODIGO_OTRA_SESION, ColaOfflineService } from './servicios/cola-offline.service';
import { PurgaColaArranqueService } from './servicios/purga-arranque.service';
import { PLAZO_RETENCION_DISPOSITIVO_DIAS, estaBloqueada } from './servicios/retencion-cola';

/** Por qué hay entradas en la cola: decide icono, color, texto y si se ofrece «Reintentar». */
export type MotivoCola = 'red' | 'limite' | 'sesion' | 'consentimiento' | 'validacion';

/**
 * Indicador de la cola del dispositivo (§9.5): «Guardado en tu dispositivo. Se enviará cuando haya
 * conexión.» con el contador. Nunca dice «Error»; si algo espera a la persona, dice qué hacer. Las
 * capturas que no pueden enviarse desde esta sesión se listan con «Descartar del dispositivo»
 * (confirmación) y la purga automática por plazo (al arrancar la app y al iniciar la cola) se avisa
 * con cuántas borró. Una entrada en espera por `limite` (DA-08) se anuncia sin eje, máximo ni ventana
 * y sin «Reintentar»: la hora la fijó el servidor.
 */
@Component({
  selector: 'qx-cola-pendientes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgIcon, AvisoComponent, BotonComponent],
  viewProviders: [provideIcons({ lucideCloudOff, lucideCircleAlert, lucideClock })],
  template: `
    @if (purgadas() > 0) {
      <qx-aviso tono="info" testid="aviso-purga-cola">{{ textoPurga() }}</qx-aviso>
    }
    @if (cola.pendientes() > 0) {
      <div class="cola" role="status" data-testid="cola-pendientes" [attr.data-cantidad]="cola.pendientes()" [attr.data-motivo]="motivo()">
        <ng-icon [name]="icono()" size="24" strokeWidth="1.5" aria-hidden="true" />
        <div class="texto">
          <p class="titulo">{{ titulo() }}</p>
          <p class="detalle">
            {{ cantidad() }}
            @if (codigo()) {
              <span class="codigo">· Código {{ codigo() }}</span>
            }
          </p>
          @if (motivo() === 'consentimiento') {
            <a routerLink="/reportar" class="enlace">Revisar el aviso</a>
          }
        </div>
        @if (motivo() === 'red') {
          <qx-boton variante="fantasma" testid="btn-reintentar-cola" [ocupado]="cola.procesando()" (pulsado)="reintentar()">Reintentar</qx-boton>
        }
      </div>
      @if (bloqueadas().length) {
        <ul class="bloqueadas" aria-label="Capturas que no se pueden enviar desde esta sesión" data-testid="cola-bloqueadas">
          @for (e of bloqueadas(); track e.reporte_id) {
            <li data-testid="captura-bloqueada" [attr.data-reporte]="e.reporte_id">
              <span class="descripcion">{{ describir(e) }}</span>
              <qx-boton variante="secundaria" testid="btn-descartar-captura" (pulsado)="descartar(e)">Descartar del dispositivo</qx-boton>
            </li>
          }
        </ul>
      }
    }
    @if (mensaje()) {
      <p class="mensaje" role="status" data-testid="cola-mensaje">{{ mensaje() }}</p>
    }
  `,
  styles: `
    :host { display: block; }
    .cola { display: flex; align-items: flex-start; gap: var(--qx-space-3); margin-bottom: var(--qx-space-4); padding: var(--qx-space-3) var(--qx-space-4); border-radius: var(--qx-radius); background: var(--qx-info-bg); color: var(--qx-info); }
    .cola[data-motivo='consentimiento'], .cola[data-motivo='validacion'], .cola[data-motivo='sesion'] { background: var(--qx-warning-bg); color: var(--qx-warning); }
    .texto { flex: 1; min-width: 0; }
    p { margin: 0; color: inherit; }
    .titulo { font-weight: var(--qx-weight-bold); }
    .detalle { font-size: var(--qx-size-sm); }
    .codigo { font-family: var(--qx-font-mono); }
    .enlace { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); color: inherit; font-weight: var(--qx-weight-bold); }
    .bloqueadas { list-style: none; margin: 0 0 var(--qx-space-4); padding: 0; display: grid; gap: var(--qx-space-2); }
    .bloqueadas li { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--qx-space-2); padding: var(--qx-space-2) var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); }
    .descripcion { font-size: var(--qx-size-sm); color: var(--qx-text-body); }
    .mensaje { margin: 0 0 var(--qx-space-4); font-size: var(--qx-size-sm); color: var(--qx-text-body); }
    qx-aviso { margin-bottom: var(--qx-space-4); }
  `,
})
export class ColaPendientesComponent {
  protected readonly cola = inject(ColaOfflineService);
  private readonly arranque = inject(PurgaColaArranqueService);
  private readonly sesion = inject(SesionService);
  private readonly dialog = inject(Dialog);

  protected readonly mensaje = signal('');

  private readonly bloqueada = computed(() => this.cola.conError()[0] ?? null);
  private readonly limitada = computed(() => this.cola.enEsperaPorLimite()[0] ?? null);

  /** Capturas que no pueden enviarse desde esta sesión: son las que se pueden descartar. */
  protected readonly bloqueadas = computed(() => this.cola.entradas().filter((e) => estaBloqueada(e, this.sesion.uid())));

  /** Purgadas al arrancar la app (N-05) más las purgadas por esta cola. */
  protected readonly purgadas = computed(() => this.arranque.purgadas() + this.cola.purgadas());

  protected readonly motivo = computed<MotivoCola>(() => {
    const e = this.bloqueada();
    if (!e) return this.limitada() ? 'limite' : 'red';
    if (e.ultimo_codigo === CODIGO_OTRA_SESION) return 'sesion';
    return e.ultimo_tipo === 'consentimiento' ? 'consentimiento' : 'validacion';
  });

  protected readonly icono = computed(() => {
    switch (this.motivo()) {
      case 'red':
        return 'lucideCloudOff';
      case 'limite':
        return 'lucideClock';
      default:
        return 'lucideCircleAlert';
    }
  });

  protected readonly titulo = computed(() => {
    switch (this.motivo()) {
      case 'sesion':
        return 'Esta captura pertenece a otra sesión. Se enviará cuando vuelvas a esa sesión.';
      case 'consentimiento':
        return 'El aviso de tratamiento de datos cambió. Acéptalo para enviar lo que tienes guardado.';
      case 'validacion':
        return this.bloqueada()?.ultimo_mensaje ?? 'No pudimos aceptar un reporte guardado.';
      case 'limite':
        return mensajeErrorIngesta('limite');
      default:
        return mensajeErrorIngesta('red');
    }
  });

  protected readonly cantidad = computed(() => {
    const n = this.cola.pendientes();
    return n === 1 ? '1 reporte pendiente de envío' : `${n} reportes pendientes de envío`;
  });

  protected readonly codigo = computed(() => {
    const e = this.bloqueada() ?? this.limitada();
    return e && e.ultimo_codigo !== CODIGO_OTRA_SESION ? e.ultimo_codigo : null;
  });

  protected readonly textoPurga = computed(() => {
    const n = this.purgadas();
    const dias = PLAZO_RETENCION_DISPOSITIVO_DIAS;
    return n === 1
      ? `Borramos de este teléfono 1 captura que llevaba más de ${dias} días sin poder enviarse.`
      : `Borramos de este teléfono ${n} capturas que llevaban más de ${dias} días sin poder enviarse.`;
  });

  protected describir(e: EntradaCola): string {
    const fotos = e.blobs.length === 1 ? '1 foto' : `${e.blobs.length} fotos`;
    const uid = this.sesion.uid();
    const motivo =
      e.uid !== uid || e.ultimo_codigo === CODIGO_OTRA_SESION
        ? 'de otra sesión'
        : e.ultimo_tipo === 'consentimiento'
          ? 'espera que aceptes el aviso'
          : 'no fue aceptada';
    return `Captura del ${formatearFechaHora(e.creado_en) ?? 'día sin fecha'} · ${fotos} · ${motivo}`;
  }

  protected reintentar(): void {
    void this.cola.procesar({ ignorarEspera: true });
  }

  protected async descartar(e: EntradaCola): Promise<void> {
    this.mensaje.set('');
    const confirmado = await abrirConfirmacion(this.dialog, {
      titulo: '¿Descartar esta captura del dispositivo?',
      descripcion: 'La foto no se envió y se borrará de este teléfono. No podrás recuperarla ni enviarla después.',
      filas: [
        { etiqueta: 'Captura', valor: formatearFechaHora(e.creado_en) ?? 'Sin fecha' },
        { etiqueta: 'Fotos', valor: String(e.blobs.length) },
      ],
      textoCancelar: 'Conservar',
      textoConfirmar: 'Descartar del dispositivo',
      peligro: true,
    });
    if (!confirmado) return;
    const resultado = await this.cola.descartar(e.reporte_id);
    this.mensaje.set(
      resultado === 'ocupada'
        ? 'Se está enviando una captura. Intenta descartar de nuevo en un momento.'
        : 'Captura descartada: se borró de este teléfono.',
    );
  }
}
