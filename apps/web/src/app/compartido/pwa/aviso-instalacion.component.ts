import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  Injector,
  signal,
} from '@angular/core';
import { NgIcon } from '@ng-icons/core';
import { lucideDownload, lucideShare, lucideSmartphone, lucideSquarePlus } from '@ng-icons/lucide';

import { AvisoComponent } from '../ui/aviso.component';
import { BotonComponent } from '../ui/boton.component';
import { InstalacionPwaService } from './instalacion-pwa.service';

/**
 * Aviso de instalación de la PWA (DA-44). Aparece tras la primera interacción, nunca roba el foco
 * (se anuncia como `status`) y se retira al instalar o al pulsar «Ahora no» (14 días). En Chromium
 * abre el diálogo nativo guardado; en iOS Safari despliega una hoja con los tres pasos de
 * «Compartir → Añadir a pantalla de inicio». Al cerrarse devuelve el foco al contenido.
 */
@Component({
  selector: 'qx-aviso-instalacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, BotonComponent, NgIcon],
  template: `
    @if (aviso() !== 'ninguno') {
      <div class="tarjeta">
        <qx-aviso
          tono="info"
          testid="aviso-instalacion"
          [attr.data-plataforma]="aviso()"
          titulo="Instala QTPillo en tu pantalla de inicio"
          [iconoSvg]="iconos.descarga"
        >
          <p class="frase">Abre más rápido y funciona sin conexión.</p>
          <div class="acciones">
            @if (aviso() === 'chromium') {
              <qx-boton testid="btn-instalar" [ocupado]="instalando()" (pulsado)="instalar()">Instalar</qx-boton>
            } @else {
              <qx-boton testid="btn-instalar-ios" variante="secundaria" (pulsado)="alternarHoja()">
                {{ hojaAbierta() ? 'Ocultar pasos' : 'Cómo instalar' }}
              </qx-boton>
            }
            <qx-boton testid="btn-descartar-instalacion" variante="fantasma" (pulsado)="descartar()">Ahora no</qx-boton>
          </div>

          @if (hojaAbierta()) {
            <section
              class="hoja"
              role="dialog"
              aria-modal="false"
              aria-labelledby="hoja-ios-titulo"
              data-testid="hoja-instalacion-ios"
              tabindex="-1"
              (keydown.escape)="cerrarHoja()"
            >
              <h2 id="hoja-ios-titulo" class="hoja-titulo">Añádela desde Safari en tres pasos</h2>
              <ol class="pasos">
                <li data-testid="paso-instalacion-ios">
                  <span class="numero" aria-hidden="true">1</span>
                  <ng-icon class="glifo" [svg]="iconos.compartir" size="24" strokeWidth="1.5" aria-hidden="true" />
                  <span>Toca <strong>Compartir</strong> en la barra de Safari.</span>
                </li>
                <li data-testid="paso-instalacion-ios">
                  <span class="numero" aria-hidden="true">2</span>
                  <ng-icon class="glifo" [svg]="iconos.anadir" size="24" strokeWidth="1.5" aria-hidden="true" />
                  <span>Elige <strong>Añadir a pantalla de inicio</strong>. Si no lo ves, desliza la lista hacia arriba.</span>
                </li>
                <li data-testid="paso-instalacion-ios">
                  <span class="numero" aria-hidden="true">3</span>
                  <ng-icon class="glifo" [svg]="iconos.telefono" size="24" strokeWidth="1.5" aria-hidden="true" />
                  <span>Toca <strong>Añadir</strong>. QTPillo queda junto a tus apps.</span>
                </li>
              </ol>
              <qx-boton testid="btn-cerrar-hoja-ios" variante="secundaria" (pulsado)="cerrarHoja()">Entendido</qx-boton>
            </section>
          }
        </qx-aviso>
      </div>
    }
  `,
  styles: `
    :host { display: block; }
    .tarjeta {
      border-radius: var(--qx-radius-lg); background: var(--qx-bg); box-shadow: var(--qx-shadow-3);
      animation: entrada 240ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
    }
    .tarjeta qx-aviso { border-radius: var(--qx-radius-lg); padding: var(--qx-space-3) var(--qx-space-4); }
    .frase { margin: var(--qx-space-1) 0 0; }
    .acciones { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); margin-top: var(--qx-space-3); }
    .hoja {
      margin-top: var(--qx-space-3); padding: var(--qx-space-3); border-radius: var(--qx-radius);
      background: var(--qx-bg); border: 1px solid var(--qx-border-soft);
    }
    .hoja:focus-visible { outline: 2px solid var(--qx-focus-ring); outline-offset: 2px; }
    .hoja-titulo { margin: 0 0 var(--qx-space-2); font: var(--qx-weight-bold) var(--qx-size-body) / var(--qx-lh-body) var(--qx-font); color: var(--qx-text); }
    .pasos { list-style: none; margin: 0 0 var(--qx-space-3); padding: 0; display: grid; gap: var(--qx-space-2); }
    .pasos li { display: grid; grid-template-columns: auto auto 1fr; align-items: center; gap: var(--qx-space-2); color: var(--qx-text-body); }
    .numero {
      display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px;
      border-radius: var(--qx-radius-pill); background: var(--qx-info-bg); color: var(--qx-info);
      font: var(--qx-weight-bold) var(--qx-size-xs) / 1 var(--qx-font);
    }
    .glifo { color: var(--qx-text-link); }
    @keyframes entrada { from { opacity: 0; transform: translateY(12px); } }
    @media (prefers-reduced-motion: reduce) { .tarjeta { animation: none; } }
  `,
})
export class AvisoInstalacionComponent {
  private readonly instalacion = inject(InstalacionPwaService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly documento = inject(DOCUMENT);
  private readonly injector = inject(Injector);

  protected readonly iconos = {
    descarga: lucideDownload,
    compartir: lucideShare,
    anadir: lucideSquarePlus,
    telefono: lucideSmartphone,
  };

  protected readonly aviso = computed(() => this.instalacion.aviso());
  protected readonly hojaAbierta = signal(false);
  protected readonly instalando = signal(false);

  protected async instalar(): Promise<void> {
    this.instalando.set(true);
    try {
      await this.instalacion.instalar();
    } finally {
      this.instalando.set(false);
      this.devolverFocoAlContenido();
    }
  }

  protected descartar(): void {
    this.hojaAbierta.set(false);
    this.instalacion.descartar();
    this.devolverFocoAlContenido();
  }

  protected alternarHoja(): void {
    if (this.hojaAbierta()) this.cerrarHoja();
    else {
      this.hojaAbierta.set(true);
      afterNextRender(() => this.enfocar('[data-testid="hoja-instalacion-ios"]'), { injector: this.injector });
    }
  }

  protected cerrarHoja(): void {
    this.hojaAbierta.set(false);
    afterNextRender(() => this.enfocar('[data-testid="btn-instalar-ios"]'), { injector: this.injector });
  }

  private enfocar(selector: string): void {
    this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  }

  /** El botón pulsado desaparece con el aviso: el foco vuelve a `<main>` sin mover la página. */
  private devolverFocoAlContenido(): void {
    this.documento.getElementById('contenido')?.focus({ preventScroll: true });
  }
}
