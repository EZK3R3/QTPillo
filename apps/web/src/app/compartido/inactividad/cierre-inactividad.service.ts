import { Dialog, type DialogRef } from '@angular/cdk/dialog';
import { DestroyRef, Injectable, InjectionToken, Injector, effect, inject, signal, untracked } from '@angular/core';

import { ASIGNAR_UBICACION } from '../clientes/navegacion-backoffice.service';
import { SesionService } from '../clientes/sesion.service';
import { SupabaseService } from '../clientes/supabase.service';
import { SUPERFICIE } from '../superficie/superficie-activa';
import { AvisoInactividadComponent, type DatosAvisoInactividad } from './aviso-inactividad.component';
import {
  CANAL_ACTIVIDAD,
  INTERVALO_DIFUSION_MS,
  LIMITE_INACTIVIDAD_MS,
  RUTA_TRAS_INACTIVIDAD,
  aplicaCierrePorInactividad,
  esMensajeActividad,
  esperaHastaSiguienteFase,
  faseInactividad,
  type MensajeActividad,
} from './inactividad.logica';

/** Canal entre pestañas (lo que el servicio usa de `BroadcastChannel`). */
export interface CanalActividad {
  postMessage(mensaje: MensajeActividad): void;
  onmessage: ((evento: MessageEvent) => void) | null;
  close(): void;
}

/** Reloj en milisegundos. Inyectable para las pruebas. */
export const RELOJ_INACTIVIDAD = new InjectionToken<() => number>('RELOJ_INACTIVIDAD', { providedIn: 'root', factory: () => () => Date.now() });

/** Crea el canal entre pestañas; `null` sin `BroadcastChannel`. Inyectable para las pruebas. */
export const FABRICA_CANAL_ACTIVIDAD = new InjectionToken<(() => CanalActividad) | null>('FABRICA_CANAL_ACTIVIDAD', {
  providedIn: 'root',
  factory: () => (typeof BroadcastChannel === 'undefined' ? null : () => new BroadcastChannel(CANAL_ACTIVIDAD) as unknown as CanalActividad),
});

/** Interacciones que cuentan como actividad (en captura: también las que ocurren dentro de diálogos). */
const EVENTOS_ACTIVIDAD = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;

/**
 * Cierre de la sesión del personal tras `LIMITE_INACTIVIDAD_MS` sin interacción en la superficie del backoffice
 * (`aplicaCierrePorInactividad`: en el portal ciudadano nunca). Un minuto antes abre `qx-aviso-inactividad` con
 * «Seguir conectado» y la cuenta atrás; sin respuesta, cierra la sesión de este dispositivo (`cerrarSesion('local')`)
 * y recarga en `/entrar?inactividad=1`, que borra de la memoria todo lo que la sesión había leído.
 *
 * - Actividad: pulsar, teclear, rueda, tocar o desplazar en cualquier pestaña del mismo origen (las pestañas se avisan
 *   por `BroadcastChannel` como mucho cada `INTERVALO_DIFUSION_MS`); con el aviso abierto solo cuentan sus botones o la
 *   actividad de otra pestaña.
 * - Al volver a la pestaña (o al despertar el equipo) se recalcula con el reloj: si ya venció, se cierra sin aviso.
 * - Si Auth no responde al cerrar, la copia local de la sesión se borra igual (sin red no se puede revocar).
 * - Una pestaña que cierra avisa a las demás, que también recargan en `/entrar`.
 * Solo protege la estación compartida; la autorización sigue en la base (RLS).
 */
@Injectable({ providedIn: 'root' })
export class CierreInactividadService {
  private readonly injector = inject(Injector);
  private readonly sesion = inject(SesionService);
  private readonly supabase = inject(SupabaseService);
  private readonly superficie = inject(SUPERFICIE);
  private readonly dialog = inject(Dialog);
  private readonly asignar = inject(ASIGNAR_UBICACION);
  private readonly ahora = inject(RELOJ_INACTIVIDAD);
  private readonly fabricaCanal = inject(FABRICA_CANAL_ACTIVIDAD);

  /** Segundos que faltan para el cierre mientras el aviso está abierto. */
  readonly segundos = signal(0);
  /** true mientras el aviso está abierto. */
  readonly avisando = signal(false);

  private iniciado = false;
  private activo = false;
  private cerrando = false;
  private ultimaActividad = 0;
  private ultimaDifusion = 0;
  private temporizador: ReturnType<typeof setTimeout> | null = null;
  private cuentaAtras: ReturnType<typeof setInterval> | null = null;
  private aviso: DialogRef<unknown, AvisoInactividadComponent> | null = null;
  private canal: CanalActividad | null = null;
  private readonly alActuar = () => this.registrarActividad();
  private readonly alCambiarVisibilidad = () => {
    if (globalThis.document?.visibilityState !== 'hidden') this.programar();
  };

  constructor() {
    inject(DestroyRef).onDestroy(() => this.desactivar());
  }

  /** Empieza a seguir la sesión: se activa y desactiva solo según `aplicaCierrePorInactividad`. Idempotente. */
  iniciar(): void {
    if (this.iniciado) return;
    this.iniciado = true;
    effect(
      () => {
        const aplica = aplicaCierrePorInactividad(this.superficie, {
          tieneSesion: this.sesion.tieneSesion(),
          esAnonimo: this.sesion.esAnonimo(),
          esBackoffice: this.sesion.esBackoffice(),
        });
        untracked(() => (aplica ? this.activar() : this.desactivar()));
      },
      { injector: this.injector },
    );
  }

  /** «Seguir conectado»: cuenta como actividad, cierra el aviso y avisa a las demás pestañas. */
  seguir(): void {
    if (!this.activo) return;
    this.ultimaActividad = this.ahora();
    this.difundir(true);
    this.programar();
  }

  /** «Cerrar sesión» en el aviso, o el vencimiento del plazo. */
  async cerrar(): Promise<void> {
    if (this.cerrando) return;
    this.cerrando = true;
    this.enviar({ tipo: 'cierre' });
    this.desactivar();
    try {
      await this.sesion.cerrarSesion('local');
    } catch {
      // Sin respuesta de Auth la sesión no se revoca, pero en esta estación no debe quedar abierta.
      try {
        await this.supabase.cliente.auth.stopAutoRefresh();
      } catch {
        /* sin refresco que detener */
      }
      try {
        globalThis.localStorage?.removeItem(this.supabase.claveSesion);
      } catch {
        /* almacenamiento bloqueado: la recarga sigue */
      }
    }
    this.asignar(RUTA_TRAS_INACTIVIDAD);
  }

  private activar(): void {
    if (this.activo || this.cerrando) return;
    this.activo = true;
    this.ultimaActividad = this.ahora();
    for (const tipo of EVENTOS_ACTIVIDAD) globalThis.addEventListener?.(tipo, this.alActuar, { capture: true, passive: true });
    globalThis.document?.addEventListener('visibilitychange', this.alCambiarVisibilidad);
    this.canal = this.fabricaCanal?.() ?? null;
    if (this.canal) this.canal.onmessage = (evento) => this.alMensaje(evento.data);
    this.programar();
  }

  private desactivar(): void {
    if (!this.activo) return;
    this.activo = false;
    for (const tipo of EVENTOS_ACTIVIDAD) globalThis.removeEventListener?.(tipo, this.alActuar, { capture: true });
    globalThis.document?.removeEventListener('visibilitychange', this.alCambiarVisibilidad);
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = null;
    this.cerrarAviso();
    try {
      this.canal?.close();
    } catch {
      /* canal ya cerrado */
    }
    this.canal = null;
  }

  private registrarActividad(): void {
    if (!this.activo || this.avisando()) return;
    this.ultimaActividad = this.ahora();
    this.difundir(false);
  }

  private alMensaje(datos: unknown): void {
    if (!this.activo || !esMensajeActividad(datos)) return;
    if (datos.tipo === 'cierre') {
      this.desactivar();
      this.asignar(RUTA_TRAS_INACTIVIDAD);
      return;
    }
    if (datos.en > this.ultimaActividad) {
      this.ultimaActividad = Math.min(datos.en, this.ahora());
      this.programar();
    }
  }

  /** Recalcula la fase con el reloj y agenda el siguiente cambio: aviso, cierre o nada. */
  private programar(): void {
    if (!this.activo) return;
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = null;
    const ahora = this.ahora();
    const fase = faseInactividad(ahora, this.ultimaActividad);
    if (fase === 'vencida') {
      void this.cerrar();
      return;
    }
    if (fase === 'aviso') this.abrirAviso();
    else this.cerrarAviso();
    this.temporizador = setTimeout(() => this.programar(), Math.max(250, esperaHastaSiguienteFase(ahora, this.ultimaActividad)));
  }

  private abrirAviso(): void {
    this.actualizarSegundos();
    if (this.aviso) return;
    this.avisando.set(true);
    this.cuentaAtras = setInterval(() => this.actualizarSegundos(), 1_000);
    const datos: DatosAvisoInactividad = { segundos: this.segundos.asReadonly(), seguir: () => this.seguir(), salir: () => void this.cerrar() };
    this.aviso = this.dialog.open(AvisoInactividadComponent, {
      data: datos,
      role: 'alertdialog',
      ariaModal: true,
      ariaLabelledBy: 'qx-inactividad-titulo',
      ariaDescribedBy: 'qx-inactividad-texto',
      disableClose: true,
      restoreFocus: true,
      backdropClass: 'cdk-overlay-dark-backdrop',
    });
  }

  private cerrarAviso(): void {
    if (this.cuentaAtras) clearInterval(this.cuentaAtras);
    this.cuentaAtras = null;
    this.aviso?.close();
    this.aviso = null;
    this.avisando.set(false);
  }

  private actualizarSegundos(): void {
    this.segundos.set(Math.max(0, Math.ceil((this.ultimaActividad + LIMITE_INACTIVIDAD_MS - this.ahora()) / 1_000)));
  }

  private difundir(forzar: boolean): void {
    const ahora = this.ahora();
    if (!forzar && ahora - this.ultimaDifusion < INTERVALO_DIFUSION_MS) return;
    this.ultimaDifusion = ahora;
    this.enviar({ tipo: 'actividad', en: this.ultimaActividad });
  }

  private enviar(mensaje: MensajeActividad): void {
    try {
      this.canal?.postMessage(mensaje);
    } catch {
      /* canal cerrado: no hay a quién avisar */
    }
  }
}
