import { inject, type Provider } from '@angular/core';

import { environment } from '../../../environments/environment';
import { IngestaApiAdapter } from './ingesta/ingesta-api.adapter';
import { IngestaClipApiAdapter } from './ingesta/ingesta-clip-api.adapter';
import { IngestaRpcAdapter } from './ingesta/ingesta-rpc.adapter';
import { PUERTO_INGESTA, type PuertoIngesta } from './ingesta/puerto-ingesta';
import { ALMACEN_COLA, crearAlmacenCola } from './servicios/almacen-cola';
import { ColaOfflineService } from './servicios/cola-offline.service';
import { GpsService } from './servicios/gps.service';
import { ALMACEN_CLIPS, crearAlmacenClips } from './vigilancia/almacen-clips';
import { ColaClipsService } from './vigilancia/cola-clips.service';

/** `environment.ingestaAdaptador` decide la vía: PostgREST (`rpc`) o services/api (`api`). */
export function elegirAdaptadorIngesta(): PuertoIngesta {
  return environment.ingestaAdaptador === 'api' ? inject(IngestaApiAdapter) : inject(IngestaRpcAdapter);
}

/**
 * Proveedores de las rutas que envían o muestran la cola (`/reportar` y `/mis-reportes`):
 * adaptador de ingesta, almacén de la cola (IndexedDB) y el servicio de cola.
 */
export function proveedoresCaptura(): Provider[] {
  return [
    IngestaRpcAdapter,
    IngestaApiAdapter,
    IngestaClipApiAdapter,
    { provide: PUERTO_INGESTA, useFactory: elegirAdaptadorIngesta },
    { provide: ALMACEN_COLA, useFactory: crearAlmacenCola },
    { provide: ALMACEN_CLIPS, useFactory: crearAlmacenClips },
    ColaOfflineService,
    ColaClipsService,
    GpsService,
  ];
}
