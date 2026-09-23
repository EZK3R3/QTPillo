import { Injectable, InjectionToken, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';

import { environment } from '../../../environments/environment';
import { urlBackoffice } from '../superficie/superficie';
import { SUPERFICIE } from '../superficie/superficie-activa';
import { SesionService } from './sesion.service';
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
 * `puedeIr` (rol de `perfiles.rol` y superficie distinta de `backoffice`) decide si se pinta el botón; la RLS sigue
 * siendo la barrera. En el portal (DA-54) el traspaso real es `TraspasoSesionService` (DA-40).
 */
@Injectable({ providedIn: 'root' })
export class NavegacionBackofficeService {
  private readonly router = inject(Router);
  private readonly traspaso = inject(TRASPASO_SESION);
  private readonly asignar = inject(ASIGNAR_UBICACION);
  private readonly sesion = inject(SesionService);
  private readonly superficie = inject(SUPERFICIE);
  private readonly base = signal(inject(URL_BACKOFFICE).trim().replace(/\/+$/, ''));

  /** true si el backoffice vive en otro dominio. */
  readonly externo = computed(() => this.base() !== '');
  /** «Ir al backoffice» existe con rol del personal y fuera del propio backoffice. */
  readonly puedeIr = computed(() => this.sesion.esBackoffice() && this.superficie !== 'backoffice');

  async irAlBackoffice(volver = '/backoffice'): Promise<void> {
    if (!this.externo()) {
      await this.router.navigateByUrl(volver);
      return;
    }
    // Solo se concatena algo con forma de fragmento: cualquier otra cosa (una ruta, una consulta, texto suelto)
    // se trata como ausente antes de tocar la URL, no después.
    const fragmento = await this.traspaso.preparar();
    this.asignar(`${urlBackoffice(this.base(), '/entrar', volver)}${fragmento?.startsWith('#') ? fragmento : ''}`);
  }
}
