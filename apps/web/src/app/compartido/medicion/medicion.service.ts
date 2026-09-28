import { Injectable, InjectionToken, Injector, computed, effect, inject, untracked } from '@angular/core';
import { Router } from '@angular/router';

import { PreferenciasPrivacidadService } from '../privacidad/preferencias-privacidad.service';
import { SUPERFICIE } from '../superficie/superficie-activa';
import type { NodoRuta } from './medicion.logica';
import type { EventoPantalla, PuertoMedicion } from './puerto-medicion';

/** Un evento con el instante (ms desde la carga) y la ruta activa del momento en que se registró. */
export interface PendienteMedicion {
  readonly evento: EventoPantalla;
  readonly ms: number;
  /** Raíz del `ActivatedRouteSnapshot` vigente al registrar: de ahí sale el patrón de la ruta, nunca de la URL. */
  readonly raiz: NodoRuta | null;
}

/** Lo que el recolector diferido (`recolector-medicion.ts`) ofrece al servicio. */
export interface Recolector {
  /** Empieza (o reanuda) la visita con lo registrado mientras se cargaba. */
  iniciar(pendientes: readonly PendienteMedicion[]): void;
  registrar(pendiente: PendienteMedicion): void;
  /** Deja de medir y descarta lo que no se envió. */
  detener(): void;
}

/** Carga el recolector; `null` si en este navegador o entorno no se puede medir (sin Supabase, sin `randomUUID`). */
export type CargadorRecolector = (injector: Injector) => Promise<Recolector | null>;

/** Cargador del recolector: un `import()` para que nada de la medición pese en el bundle inicial. Inyectable en pruebas. */
export const CARGAR_RECOLECTOR = new InjectionToken<CargadorRecolector>('CARGAR_RECOLECTOR', {
  providedIn: 'root',
  factory: () => (injector) => import('./recolector-medicion').then((m) => m.crearRecolector(injector)),
});

/** Eventos que se guardan en memoria mientras llega el recolector (un lote). */
export const MAXIMO_PENDIENTES = 50;

/**
 * Medición de uso anónima y opcional (DA-65, contrato I6): la implementación de `PUERTO_MEDICION` en `portal` y
 * `todo`. Solo mide mientras `PreferenciasPrivacidadService.medicionPermitida()` es verdadero; al retirarse el permiso
 * descarta lo pendiente y detiene el recolector. El recolector (rutas, lotes, envío, Web Vitals) llega con `import()` la
 * primera vez que hay permiso: sin permiso no se descarga ni se ejecuta nada. Nada se guarda en el dispositivo.
 *
 * `registrar()` nunca lanza, nunca espera la red y nunca cambia el flujo de quien lo llama: sin permiso, en la
 * superficie `backoffice` o si algo falla, el evento se descarta en silencio. El recolector descarta además lo que
 * ocurre en las rutas del personal (`/backoffice/**`, `/entrar`) de la superficie `todo`.
 */
@Injectable({ providedIn: 'root' })
export class MedicionService implements PuertoMedicion {
  private readonly privacidad = inject(PreferenciasPrivacidadService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly cargar = inject(CARGAR_RECOLECTOR);
  private readonly superficieMedida = inject(SUPERFICIE) !== 'backoffice';

  /** true mientras la persona permita la medición (nunca en la superficie `backoffice`). */
  readonly activa = computed(() => this.superficieMedida && this.privacidad.medicionPermitida());

  private recolector: Recolector | null = null;
  private cargando = false;
  /** El recolector no puede medir en este navegador o entorno: todo se descarta. */
  private inutilizable = false;
  private pendientes: PendienteMedicion[] = [];

  constructor() {
    effect(() => {
      const activa = this.activa();
      untracked(() => (activa ? this.activar() : this.desactivar()));
    });
  }

  registrar(evento: EventoPantalla): void {
    try {
      if (!this.activa() || this.inutilizable) return;
      const pendiente: PendienteMedicion = { evento, ms: Math.round(performance.now()), raiz: this.router.routerState.snapshot.root };
      if (this.recolector) this.recolector.registrar(pendiente);
      else if (this.pendientes.length < MAXIMO_PENDIENTES) this.pendientes.push(pendiente);
    } catch {
      // La medición nunca altera un flujo: el evento se pierde.
    }
  }

  private activar(): void {
    if (this.inutilizable) return;
    if (this.recolector) {
      this.iniciarRecolector(this.recolector);
      return;
    }
    if (this.cargando) return;
    this.cargando = true;
    this.cargar(this.injector)
      .then((recolector) => {
        if (!recolector) {
          this.inutilizable = true;
          this.pendientes = [];
          return;
        }
        this.recolector = recolector;
        if (this.activa()) this.iniciarRecolector(recolector);
        else this.pendientes = [];
      })
      .catch(() => {
        // Sin conexión o chunk no disponible: se descarta lo pendiente y el próximo permiso vuelve a intentar.
        this.pendientes = [];
      })
      .finally(() => {
        this.cargando = false;
      });
  }

  private iniciarRecolector(recolector: Recolector): void {
    const pendientes = this.pendientes;
    this.pendientes = [];
    try {
      recolector.iniciar(pendientes);
    } catch {
      // Un fallo del recolector no sale de la medición.
    }
  }

  private desactivar(): void {
    this.pendientes = [];
    try {
      this.recolector?.detener();
    } catch {
      // Un fallo del recolector no sale de la medición.
    }
  }
}
