import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { qxCrearCuenta, qxIniciarSesion } from '../../compartido/ui/iconos-credenciales';
import { TEXTO_INVITACION_CUENTA, textoInvitacion } from './cuenta.logica';

let contador = 0;

/**
 * Invitación a crear una cuenta con correo y contraseña para conservar los reportes de la sesión anónima (DA-76,
 * AC-10 E10.2 y E10.4). Solo existe mientras la sesión es anónima: sin sesión o con una cuenta no pinta nada. No crea
 * sesión ni llama a Auth ni a la base: enlaza a `/crear-cuenta` (convierte la misma sesión y conserva su `uid`) y a
 * `/ingresar`, ambas con `?volver=`. `reportes` es el número que ya conoce la pantalla (`null` = no lo dice).
 * `nivelTitulo` ajusta el encabezado a la jerarquía de la pantalla que la contiene. Íconos: trazados locales de
 * `compartido/ui/iconos-credenciales.ts` (web.md §2), no `@ng-icons/lucide`.
 */
@Component({
  selector: 'qx-invitacion-cuenta',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgIcon],
  viewProviders: [provideIcons({ qxCrearCuenta, qxIniciarSesion })],
  template: `
    @if (anonima()) {
      <aside class="tarjeta" data-testid="invitacion-cuenta" [attr.aria-labelledby]="idTitulo">
        @if (nivelTitulo() === 3) {
          <h3 class="titulo" [id]="idTitulo">{{ titulo() }}</h3>
        } @else {
          <h2 class="titulo" [id]="idTitulo">{{ titulo() }}</h2>
        }
        <p class="texto">{{ texto }}</p>
        <div class="acciones">
          <a class="accion principal" routerLink="/crear-cuenta" [queryParams]="parametros()" data-testid="lnk-crear-cuenta-invitacion">
            <ng-icon name="qxCrearCuenta" size="20" strokeWidth="1.5" aria-hidden="true" />Crear cuenta
          </a>
          <a class="accion secundaria" routerLink="/ingresar" [queryParams]="parametros()" data-testid="lnk-ingresar-invitacion">
            <ng-icon name="qxIniciarSesion" size="20" strokeWidth="1.5" aria-hidden="true" />Ya tengo cuenta
          </a>
        </div>
      </aside>
    }
  `,
  styles: `
    :host { display: block; }
    .tarjeta {
      display: flex; flex-direction: column; gap: var(--qx-space-2); padding: var(--qx-space-4);
      border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); background: var(--qx-bg-subtle);
    }
    .titulo { margin: 0; font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); color: var(--qx-text); overflow-wrap: anywhere; }
    .texto { margin: 0; color: var(--qx-text-body); }
    .acciones { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); margin-top: var(--qx-space-1); }
    .accion {
      display: inline-flex; align-items: center; justify-content: center; gap: var(--qx-space-2);
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-4); border-radius: var(--qx-radius);
      font-weight: var(--qx-weight-bold); text-decoration: none;
    }
    .principal { background: var(--qx-btn-bg); color: var(--qx-btn-fg); }
    .secundaria { border: 1px solid var(--qx-border); background: var(--qx-bg); color: var(--qx-text-link); }
  `,
})
export class InvitacionCuentaComponent {
  /** Ruta a la que vuelve la persona tras crear la cuenta o entrar (la validan `/crear-cuenta` e `/ingresar`). */
  readonly volver = input<string | null>(null);
  /** Reportes de la sesión anónima, si la pantalla ya los conoce; `null` = el título no da la cifra. */
  readonly reportes = input<number | null>(null);
  /** Nivel del encabezado dentro de la pantalla que la contiene. */
  readonly nivelTitulo = input<2 | 3>(2);

  private readonly sesion = inject(SesionService);

  protected readonly idTitulo = `titulo-invitacion-cuenta-${++contador}`;
  protected readonly texto = TEXTO_INVITACION_CUENTA;
  protected readonly anonima = computed(() => this.sesion.tieneSesion() && this.sesion.esAnonimo());
  protected readonly titulo = computed(() => textoInvitacion(this.reportes()));
  protected readonly parametros = computed(() => {
    const volver = this.volver();
    return volver ? { volver } : {};
  });
}
