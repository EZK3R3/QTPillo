import { Injectable, InjectionToken, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';

import { environment } from '../../../environments/environment';
import { TRASPASO_SESION } from './traspaso-sesion';

/** URL base del backoffice en otro dominio (`environment.backofficeUrl`); vacía = mismo origen (`/backoffice`). */
export const URL_BACKOFFICE = new InjectionToken<string>('URL_BACKOFFICE', {
  providedIn: 'root',
  factory: () => environment.backofficeUrl,
});

/** Navegación de documento completo (misma pestaña). Inyectable para las pruebas. */
export const ASIGNAR_UBICACION = new InjectionToken<(url: string) => void>('ASIGNAR_UBICACION', {
  providedIn: 'root',
  factory: () => (url: string) => globalThis.location.assign(url),
});

/**
 * «Ir al backoffice» (S10, contrato 2↔3). Sin `backofficeUrl` navega dentro de la app a `volver`; con ella pide el
 * fragmento de traspaso (`TRASPASO_SESION.preparar()`) y abre `${backofficeUrl}/entrar?volver=…` en la misma pestaña.
 * No decide quién puede ir: el botón solo se pinta con rol de `perfiles.rol` y la RLS sigue siendo la barrera.
 */
@Injectable({ providedIn: 'root' })
export class NavegacionBackofficeService {
  private readonly router = inject(Router);
  private readonly traspaso = inject(TRASPASO_SESION);
  private readonly asignar = inject(ASIGNAR_UBICACION);
  private readonly base = signal(inject(URL_BACKOFFICE).trim().replace(/\/+$/, ''));

  /** true si el backoffice vive en otro dominio. */
  readonly externo = computed(() => this.base() !== '');

  async irAlBackoffice(volver = '/backoffice'): Promise<void> {
    if (!this.externo()) {
      await this.router.navigateByUrl(volver);
      return;
    }
    const fragmento = await this.traspaso.preparar();
    this.asignar(`${this.base()}/entrar?volver=${encodeURIComponent(volver)}${fragmento ?? ''}`);
  }
}
