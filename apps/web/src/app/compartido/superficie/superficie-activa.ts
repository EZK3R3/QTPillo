import { InjectionToken } from '@angular/core';

import { environment } from '../../../environments/environment';
import type { Superficie } from './superficie';

/** Superficie de este despliegue (`PUBLIC_SUPERFICIE`, DA-39). Inyectable para las pruebas. */
export const SUPERFICIE = new InjectionToken<Superficie>('SUPERFICIE', {
  providedIn: 'root',
  factory: () => environment.superficie,
});

/** Origen del portal ciudadano cuando el backoffice vive en otro dominio (`PUBLIC_PORTAL_URL`); vacío = mismo origen. */
export const URL_PORTAL = new InjectionToken<string>('URL_PORTAL', {
  providedIn: 'root',
  factory: () => environment.portalUrl.trim().replace(/\/+$/, ''),
});
