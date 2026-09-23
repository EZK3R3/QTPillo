import type { Injector } from '@angular/core';
import type { Router } from '@angular/router';

import { destinoSeguro } from '../../funcionalidades/acceso/acceso.logica';
import { NavegacionBackofficeService } from '../clientes/navegacion-backoffice.service';
import { RUTA_ENTRAR } from './rol.guard';

/**
 * Cuerpo de `salidaAlBackoffice`, cargado bajo demanda para no sumar la navegación ni `destinoSeguro` al bundle
 * inicial: `/entrar?volver=x` sale con `x` y cualquier otra ruta sale con ella misma, ambas validadas por `destinoSeguro`.
 */
export async function salirAlBackoffice(injector: Injector, router: Router, url: string): Promise<void> {
  const arbol = router.parseUrl(url);
  const camino = `/${arbol.root.children['primary']?.segments.map((s) => s.path).join('/') ?? ''}`;
  const volver = camino === RUTA_ENTRAR ? destinoSeguro(arbol.queryParamMap.get('volver')) : destinoSeguro(url);
  await injector.get(NavegacionBackofficeService).irAlBackoffice(volver);
}
