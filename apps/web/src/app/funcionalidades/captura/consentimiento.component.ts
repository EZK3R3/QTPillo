import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideShieldCheck } from '@ng-icons/lucide';

import { BotonComponent } from '../../compartido/ui/boton.component';
import { MarkdownSeguroComponent } from '../../compartido/ui/markdown-seguro.component';
import type { AvisoLegal } from './servicios/consentimiento.service';

/**
 * Consentimiento (Ley 1581/2012), una vez por versión y antes de la primera captura (§8.1).
 * El texto se pinta con `qx-markdown` (sin HTML inyectado); una sola acción: aceptar. Una línea enlaza en línea los
 * Términos y la Política de tratamiento de datos personales (R2.13), que el aviso menciona. La casilla opcional
 * «Excluir mis fotos del entrenamiento» (`chk-excluir-fotos-entrenamiento`, desmarcada por defecto) viaja con la
 * aceptación: la revisión de cada reporte la muestra y deja cambiarla.
 */
@Component({
  selector: 'qx-consentimiento',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgIcon, BotonComponent, MarkdownSeguroComponent],
  viewProviders: [provideIcons({ lucideShieldCheck })],
  template: `
    <article class="tarjeta" data-testid="paso-consentimiento" [attr.data-version]="aviso().version" aria-labelledby="titulo-aviso">
      <p class="antes">Antes de tu primer reporte</p>
      <h2 id="titulo-aviso">{{ aviso().titulo }}</h2>
      <div class="texto" tabindex="0" role="region" aria-label="Texto completo del aviso de tratamiento de datos">
        <qx-markdown [contenido]="aviso().contenido_md" />
      </div>
      <p class="nota">
        <ng-icon name="lucideShieldCheck" size="20" strokeWidth="1.5" aria-hidden="true" />
        <span>Guardamos la versión exacta que aceptas ({{ aviso().version }}). Solo te la volvemos a mostrar si cambia.</span>
      </p>
      <label class="casilla" data-testid="consentimiento-entrenamiento">
        <input type="checkbox" data-testid="chk-excluir-fotos-entrenamiento" [checked]="excluir()" (change)="excluir.set(marcado($event))" aria-describedby="ayuda-entrenamiento" />
        <span>
          <strong>Excluir mis fotos del entrenamiento</strong> <span class="opcional">(opcional)</span>
          <span id="ayuda-entrenamiento" class="ayuda">Tus fotos difuminadas ayudan a entrenar y mejorar el sistema. Si las excluyes, tu reporte se tramita igual. Puedes cambiarlo en cada reporte antes de enviarlo.</span>
        </span>
      </label>
      <p class="documentos" data-testid="consentimiento-documentos">
        Lee también los <a routerLink="/terminos" data-testid="consentimiento-terminos">Términos y condiciones de uso</a> y la
        <a routerLink="/privacidad/politica" data-testid="consentimiento-politica">Política de tratamiento de datos personales</a>.
      </p>
      <qx-boton bloque [grande]="true" testid="btn-consentir" (pulsado)="aceptado.emit({ excluirFotosEntrenamiento: excluir() })">Acepto y continúo</qx-boton>
    </article>
  `,
  styles: `
    :host { display: block; }
    .tarjeta { display: flex; flex-direction: column; gap: var(--qx-space-3); padding: var(--qx-space-5); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); background: var(--qx-bg); box-shadow: var(--qx-shadow-1); }
    .antes { margin: 0; font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold); color: var(--qx-text-link); letter-spacing: 0.02em; }
    h2 { margin: 0; }
    .texto { max-height: min(48dvh, 440px); overflow-y: auto; padding: var(--qx-space-4); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    .nota { display: flex; gap: var(--qx-space-2); align-items: flex-start; margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .nota ng-icon { flex: none; color: var(--qx-success); }
    .casilla { display: flex; gap: var(--qx-space-3); align-items: flex-start; min-height: var(--qx-tap-min); padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); cursor: pointer; }
    .casilla input { flex: none; width: 24px; height: 24px; margin: 2px 0 0; accent-color: var(--qx-text-link); }
    .casilla .opcional, .casilla .ayuda { color: var(--qx-text-muted); font-weight: var(--qx-weight-regular); }
    .casilla .ayuda { display: block; margin-top: 2px; font-size: var(--qx-size-sm); }
    .casilla:has(input:focus-visible) { box-shadow: var(--qx-focus-ring); }
    .documentos { margin: 0; }
    .documentos a { font-weight: var(--qx-weight-bold); }
  `,
})
export class ConsentimientoComponent {
  readonly aviso = input.required<AvisoLegal>();
  readonly aceptado = output<{ readonly excluirFotosEntrenamiento: boolean }>();
  protected readonly excluir = signal(false);

  protected marcado(evento: Event): boolean {
    return (evento.target as HTMLInputElement).checked;
  }
}
