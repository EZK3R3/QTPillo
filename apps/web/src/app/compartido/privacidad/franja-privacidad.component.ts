import { LiveAnnouncer } from '@angular/cdk/a11y';
import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, inject } from '@angular/core';
import { RouterLink } from '@angular/router';

import { BotonComponent } from '../ui/boton.component';
import { PreferenciasPrivacidadService } from './preferencias-privacidad.service';

/** Lo que se anuncia al decidir (sin mover el foco a otro control). */
export const ANUNCIO_PERMITIDA = 'Listo: permitiste la medición anónima. Puedes cambiarlo en el Centro de privacidad.';
export const ANUNCIO_SOLO_NECESARIO = 'Listo: solo guardamos lo necesario. Puedes cambiarlo en el Centro de privacidad.';

/**
 * Franja de privacidad en el flujo de la página (contrato I2, R2.5, D5). `AppComponent` la monta diferida entre la
 * cabecera ciudadana y `<main>` mientras `PreferenciasPrivacidadService.pendiente()` sea verdadero, salvo en
 * `/reportar` y en modo documento; no tapa nada, así que no intercepta toques.
 *
 * Informa lo necesario sin pedir permiso para ello y pregunta solo por la medición anónima: «Permitir medición
 * anónima» y «Solo lo necesario» con el mismo peso visual, sin casillas ni cierre sin decidir; «Configurar» lleva al
 * Centro de privacidad. Al decidir, la franja desaparece: el anuncio confirma la decisión y, si el foco estaba en la
 * franja, pasa a `<main>` para que no se pierda. No se imprime.
 */
@Component({
  selector: 'qx-franja-privacidad',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, BotonComponent],
  template: `
    <section class="franja" role="region" aria-label="Tu privacidad" data-testid="franja-privacidad">
      <div class="qx-container interior">
        <p class="texto" data-testid="franja-texto">
          QTPillo no usa cookies. Guardamos en este dispositivo solo lo necesario para funcionar. ¿Nos ayudas a mejorar
          con una medición anónima? Puedes cambiarlo cuando quieras en el Centro de privacidad.
          <a routerLink="/privacidad" data-testid="franja-configurar">Configurar</a>
        </p>
        <div class="acciones">
          <qx-boton bloque variante="secundaria" testid="btn-permitir-medicion" (pulsado)="decidir(true)">
            Permitir medición anónima
          </qx-boton>
          <qx-boton bloque variante="secundaria" testid="btn-solo-necesario" (pulsado)="decidir(false)">
            Solo lo necesario
          </qx-boton>
        </div>
      </div>
    </section>
  `,
  styles: `
    :host { display: block; }
    .franja { border-block-end: 1px solid var(--qx-border-soft); background: var(--qx-bg-subtle); color: var(--qx-text-body); }
    .interior { display: grid; gap: var(--qx-space-3); padding-block: var(--qx-space-4); }
    .texto { margin: 0; max-width: 75ch; }
    .texto a { font-weight: var(--qx-weight-bold); }
    .acciones { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
    .acciones qx-boton { flex: 1 1 14rem; }
    @media (min-width: 1024px) {
      .interior { grid-template-columns: minmax(0, 1fr) auto; align-items: center; column-gap: var(--qx-space-5); }
      .acciones { flex-wrap: nowrap; }
      .acciones qx-boton { flex: none; }
    }
    @media print { :host { display: none; } }
  `,
})
export class FranjaPrivacidadComponent {
  private readonly privacidad = inject(PreferenciasPrivacidadService);
  private readonly anunciador = inject(LiveAnnouncer);
  private readonly elemento: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly documento = inject(DOCUMENT);

  protected decidir(medicion: boolean): void {
    const teniaFoco = this.elemento.nativeElement.contains(this.documento.activeElement);
    this.privacidad.decidir(medicion);
    void this.anunciador.announce(medicion ? ANUNCIO_PERMITIDA : ANUNCIO_SOLO_NECESARIO, 'polite');
    if (teniaFoco) this.documento.getElementById('contenido')?.focus({ preventScroll: true });
  }
}
