import { Injectable, computed, signal } from '@angular/core';

import { enmascararApiKey, esApiKey } from './integracion.logica';

/**
 * La api key de integración mientras dura la visita a la consola. Vive SOLO aquí, en memoria de la pestaña:
 * nunca en `localStorage`, `sessionStorage`, la URL, un log ni el estado del router. El servicio se provee en la
 * ruta `/backoffice/integracion`, así que su inyector —y con él la clave— desaparece al salir de la consola;
 * `limpiar()` lo hace además de forma explícita al cerrar el cascarón o al pulsar «Olvidar clave».
 */
@Injectable()
export class ClaveApiService {
  private readonly clave = signal('');

  /** Clave completa; solo la lee quien va a enviarla en la cabecera `Authorization`. */
  readonly valor = this.clave.asReadonly();
  /** Clave de un cliente sin el scope de alguna herramienta, para los escenarios de error. */
  private readonly restringida = signal('');
  readonly valorRestringida = this.restringida.asReadonly();

  readonly hayClave = computed(() => this.clave() !== '');
  /** Hay clave sin scope en memoria; nunca su valor, solo la booleanidad que la preparación necesita. */
  readonly hayRestringida = computed(() => this.restringida() !== '');
  readonly valida = computed(() => esApiKey(this.clave()));
  /** Lo único que puede verse en pantalla: `qtp_a1b2c3d4…9f0`. */
  readonly enmascarada = computed(() => enmascararApiKey(this.clave()));
  readonly enmascaradaRestringida = computed(() => enmascararApiKey(this.restringida()));

  establecer(clave: string): void {
    this.clave.set(clave.trim());
  }

  establecerRestringida(clave: string): void {
    this.restringida.set(clave.trim());
  }

  limpiar(): void {
    this.clave.set('');
    this.restringida.set('');
  }
}
