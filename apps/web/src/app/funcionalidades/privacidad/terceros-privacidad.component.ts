import { ChangeDetectionStrategy, Component, InjectionToken, inject } from '@angular/core';

import { environment } from '../../../environments/environment';
import { captchaConfigurado } from '../../compartido/captcha/captcha.logica';
import { TEXTO_SIN_TERCEROS_AL_MOSTRAR, terceros } from './centro-privacidad.logica';

/** El CAPTCHA de Auth está activo en este despliegue (proveedor y clave pública, DA-19). Inyectable en las pruebas. */
export const CAPTCHA_ACTIVO = new InjectionToken<boolean>('CAPTCHA_ACTIVO', {
  providedIn: 'root',
  factory: () => captchaConfigurado(environment),
});

/**
 * «Quién más recibe datos» del Centro de privacidad (R2.6): los encargados y servicios de la Política de tratamiento de
 * datos personales (Quipux, Supabase sobre AWS en Estados Unidos, Hostinger en Estados Unidos, Resend en Estados Unidos
 * para los correos de la cuenta, el servicio de inteligencia artificial de Quipux, Open-Meteo y Overpass), y Cloudflare
 * Turnstile solo si el CAPTCHA está activo.
 */
@Component({
  selector: 'qx-terceros-privacidad',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="bloque" aria-labelledby="privacidad-terceros-titulo" data-testid="privacidad-terceros">
      <h2 id="privacidad-terceros-titulo">Quién más recibe datos</h2>
      <p>Estos proveedores tratan datos por cuenta del responsable o le prestan un servicio al piloto. El detalle está en la Política de privacidad.</p>
      <ul class="lista">
        @for (tercero of lista; track tercero.id) {
          <li [attr.data-testid]="'tercero-' + tercero.id">
            <h3>{{ tercero.nombre }}</h3>
            <dl>
              <div>
                <dt>Para qué</dt>
                <dd>{{ tercero.paraQue }}</dd>
              </div>
              <div>
                <dt>Qué recibe</dt>
                <dd>{{ tercero.datos }}</dd>
              </div>
              <div>
                <dt>Dónde</dt>
                <dd>{{ tercero.donde }}</dd>
              </div>
            </dl>
          </li>
        }
      </ul>
      <p class="nota" data-testid="privacidad-sin-terceros">{{ sinTerceros }}</p>
    </section>
  `,
  styles: `
    :host { display: block; }
    .bloque { display: grid; gap: var(--qx-space-3); }
    h2, h3, p { margin: 0; }
    h3 { font-size: var(--qx-size-body); }
    .lista { display: grid; gap: var(--qx-space-4); margin: 0; padding: 0; list-style: none; }
    dl { display: grid; gap: var(--qx-space-1); margin: var(--qx-space-1) 0 0; }
    dl div { display: grid; grid-template-columns: minmax(6rem, 25%) 1fr; gap: var(--qx-space-2); }
    dt { color: var(--qx-text-muted); }
    dd { margin: 0; }
    .nota { color: var(--qx-text-muted); }
    @media (max-width: 479px) { dl div { grid-template-columns: 1fr; gap: 0; } }
  `,
})
export class TercerosPrivacidadComponent {
  protected readonly lista = terceros(inject(CAPTCHA_ACTIVO));
  protected readonly sinTerceros = TEXTO_SIN_TERCEROS_AL_MOSTRAR;
}
