import { DOCUMENT } from '@angular/common';
import type { Injector } from '@angular/core';
import { NavigationEnd, Router, type Event as EventoRouter } from '@angular/router';
import type { ContextoVisita, EventoUso } from '@contratos/generated/ts/eventos_uso.v1';
import type { Subscription } from 'rxjs';

import { version } from '../../../../package.json';
import { environment } from '../../../environments/environment';
import { CLAVE_ACCESIBILIDAD, leerPreferencias, preferenciasActivas } from '../accesibilidad/accesibilidad.logica';
import { PreferenciasPrivacidadService } from '../privacidad/preferencias-privacidad.service';
import { SUPERFICIE } from '../superficie/superficie-activa';
import { crearEnvioMedicion, type EnvioMedicion } from './envio-medicion';
import {
  MAXIMO_EVENTOS_LOTE,
  MAXIMO_MS_DESDE_CARGA,
  TOPE_EVENTOS_VISITA,
  armarLote,
  claveUnicaPorVisita,
  completarEvento,
  contextoVisita,
  esEventoValido,
  esVersionClienteValida,
  esVisitaIdValido,
  rutaMedida,
  type NodoRuta,
  type PreferenciaMedida,
} from './medicion.logica';
import type { PendienteMedicion, Recolector } from './medicion.service';
import type { EventoPantalla } from './puerto-medicion';
import { iniciarVitales, type CargadorVitales } from './vitales';

/** Espera máxima de un evento en la cola antes de enviarse. */
export const INTERVALO_VACIADO_MS = 10_000;

/** Lo que el recolector usa del router (el `Router` real o un doble en las pruebas). */
export interface RouterMedicion {
  readonly events: { subscribe(oyente: (evento: EventoRouter) => void): Pick<Subscription, 'unsubscribe'> };
  readonly navigated: boolean;
  readonly routerState: { readonly snapshot: { readonly root: NodoRuta } };
}

export interface DependenciasRecolector {
  /**
   * Permiso de medición vigente (`PreferenciasPrivacidadService.medicionPermitida`). Se lee en cada evento y en cada
   * vaciado: la retirada detiene el recolector por un `effect`, y entre tanto un temporizador o un `pagehide` no envían.
   */
  readonly permitido: () => boolean;
  readonly router: RouterMedicion;
  readonly documento: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
  readonly ventana: Pick<Window, 'addEventListener' | 'removeEventListener'> | null;
  readonly visitaId: string;
  readonly clienteVersion: string;
  readonly contexto: ContextoVisita;
  readonly enviar: EnvioMedicion;
  /** Preferencias de accesibilidad activas en este momento (instantánea de la visita). */
  readonly preferenciasActivas: () => readonly PreferenciaMedida[];
  /** Engancha Web Vitals una sola vez por carga; cada medición llega a `registrar`. */
  readonly vitales: (registrar: (evento: EventoPantalla) => void) => void;
  readonly ahora: () => number;
  readonly programar: (tarea: () => void, ms: number) => unknown;
  readonly cancelar: (id: unknown) => void;
}

/**
 * Recolector de la medición (chunk diferido, solo con permiso): arma cada evento con el patrón de la ruta y el tiempo
 * desde la carga, lo valida contra `eventos_uso.v1`, lo guarda en una cola en memoria y la vacía en lotes de hasta 50
 * cada 10 s, al llegar a 50 y cuando la página se oculta o se descarta (`visibilitychange` a `hidden`, `pagehide`).
 * Registra una vista en cada `NavigationEnd`, la instantánea de accesibilidad con la primera vista ciudadana de la
 * visita y los Web Vitals. Los pasos de la captura y las preferencias cuentan visitas: se registran una vez por visita.
 * Lo que ocurre en las rutas del personal se descarta. `detener()` descarta la cola y quita oyentes y temporizadores.
 * Cada evento y cada vaciado leen el permiso vigente: retirado, no se encola nada y la cola se descarta sin enviarse,
 * aunque el `effect` que detiene el recolector todavía no haya corrido.
 */
export class RecolectorMedicion implements Recolector {
  private activo = false;
  private cola: EventoUso[] = [];
  private registrados = 0;
  private readonly unicos = new Set<string>();
  private instantaneaHecha = false;
  private vitalesEnganchados = false;
  private temporizador: unknown = null;
  private suscripcion: Pick<Subscription, 'unsubscribe'> | null = null;

  private readonly alOcultar = (): void => {
    if (this.d.documento.visibilityState === 'hidden') this.vaciar();
  };
  private readonly alSalir = (): void => this.vaciar();

  constructor(private readonly d: DependenciasRecolector) {}

  iniciar(pendientes: readonly PendienteMedicion[]): void {
    if (!this.activo) {
      this.activo = true;
      this.suscripcion = this.d.router.events.subscribe((evento) => {
        if (evento instanceof NavigationEnd) this.registrarAhora({ tipo: 'vista' });
      });
      this.d.documento.addEventListener('visibilitychange', this.alOcultar);
      this.d.ventana?.addEventListener('pagehide', this.alSalir);
      if (this.d.router.navigated) this.registrarAhora({ tipo: 'vista' });
      if (!this.vitalesEnganchados) {
        this.vitalesEnganchados = true;
        this.d.vitales((evento) => this.registrarAhora(evento));
      }
    }
    for (const pendiente of pendientes) this.registrar(pendiente);
  }

  /** Encola un evento. Devuelve true si entró en la cola. */
  registrar(pendiente: PendienteMedicion): boolean {
    if (!this.activo || !this.d.permitido()) return false;
    const ruta = rutaMedida(pendiente.raiz);
    if (ruta === null || pendiente.ms > MAXIMO_MS_DESDE_CARGA) return false;
    const unica = claveUnicaPorVisita(pendiente.evento);
    if (unica !== null && this.unicos.has(unica)) return false;
    if (this.registrados >= TOPE_EVENTOS_VISITA) return false;
    const evento = completarEvento(pendiente.evento, ruta, pendiente.ms);
    if (!esEventoValido(evento)) return false;
    if (unica !== null) this.unicos.add(unica);
    this.registrados++;
    this.cola.push(evento);
    if (evento.tipo === 'vista') this.instantaneaAccesibilidad();
    if (this.cola.length >= MAXIMO_EVENTOS_LOTE || this.d.documento.visibilityState === 'hidden') this.vaciar();
    else this.programarVaciado();
    return true;
  }

  /** Envía lo pendiente en lotes de hasta 50; sin permiso vigente lo descarta sin enviar. El envío nunca lanza ni se espera. */
  vaciar(): void {
    this.cancelarVaciado();
    if (!this.d.permitido()) {
      this.cola = [];
      return;
    }
    while (this.cola.length) {
      const eventos = this.cola.splice(0, MAXIMO_EVENTOS_LOTE);
      this.d.enviar(armarLote(this.d.visitaId, this.d.clienteVersion, this.d.contexto, eventos));
    }
  }

  detener(): void {
    this.activo = false;
    this.cola = [];
    this.unicos.clear();
    this.cancelarVaciado();
    this.suscripcion?.unsubscribe();
    this.suscripcion = null;
    this.d.documento.removeEventListener('visibilitychange', this.alOcultar);
    this.d.ventana?.removeEventListener('pagehide', this.alSalir);
  }

  /** Eventos que nacen en el recolector (vista, instantánea, vitales): la ruta y el instante son los de ahora. */
  private registrarAhora(evento: EventoPantalla): void {
    this.registrar({ evento, ms: Math.round(this.d.ahora()), raiz: this.d.router.routerState.snapshot.root });
  }

  /** Una vez por visita, con la primera vista ciudadana: cada preferencia de accesibilidad activa en ese momento. */
  private instantaneaAccesibilidad(): void {
    if (this.instantaneaHecha) return;
    this.instantaneaHecha = true;
    for (const preferencia of this.d.preferenciasActivas()) this.registrarAhora({ tipo: 'accesibilidad', preferencia });
  }

  private programarVaciado(): void {
    if (this.temporizador === null) this.temporizador = this.d.programar(() => {
      this.temporizador = null;
      this.vaciar();
    }, INTERVALO_VACIADO_MS);
  }

  private cancelarVaciado(): void {
    if (this.temporizador !== null) this.d.cancelar(this.temporizador);
    this.temporizador = null;
  }
}

/** `display-mode` de una ventana instalada (o `navigator.standalone` de Safari en iOS). */
const CONSULTA_INSTALADA = '(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui)';

interface NavegadorMedicion {
  readonly userAgent: string;
  readonly maxTouchPoints?: number;
  readonly standalone?: boolean;
  readonly userAgentData?: { readonly platform?: string };
}

/**
 * Instantánea de accesibilidad de la visita: las preferencias guardadas (`leerPreferencias`, con fallo cerrado) con el
 * nombre de medición de cada una (`preferenciasActivas`). Los cambios durante la visita los mide el servicio de
 * preferencias al activarlos; aquí no se vuelven a medir. Sin almacenamiento disponible, ninguna.
 */
export function preferenciasGuardadas(ventana: Pick<Window, 'localStorage'> | null): readonly PreferenciaMedida[] {
  try {
    return preferenciasActivas(leerPreferencias(ventana?.localStorage.getItem(CLAVE_ACCESIBILIDAD)));
  } catch {
    return [];
  }
}

/** Proyecto al que se envía: la URL y la clave pública del entorno (`PUBLIC_SUPABASE_*`). */
export interface ProyectoMedicion {
  readonly supabaseUrl: string;
  readonly supabaseAnonKey: string;
}

/**
 * Crea el recolector con el entorno real: `null` si no hay proyecto Supabase configurado, si la superficie no se mide o
 * si el navegador no genera identificadores aleatorios (`crypto.randomUUID`): sin ellos no se mide. El permiso vigente
 * sale de `PreferenciasPrivacidadService`, el mismo que lee `MedicionService`.
 */
export function crearRecolector(
  injector: Injector,
  proyecto: ProyectoMedicion = environment,
  cargarVitales?: CargadorVitales,
): RecolectorMedicion | null {
  const superficie = injector.get(SUPERFICIE);
  const documento = injector.get(DOCUMENT);
  const ventana = documento.defaultView;
  const enviar = crearEnvioMedicion({ supabaseUrl: proyecto.supabaseUrl, clave: proyecto.supabaseAnonKey });
  const visitaId = typeof globalThis.crypto?.randomUUID === 'function' ? globalThis.crypto.randomUUID() : '';
  const clienteVersion = `qtpillo-pwa/${version}`.slice(0, 40);
  if (superficie === 'backoffice' || !ventana || !enviar || !esVisitaIdValido(visitaId) || !esVersionClienteValida(clienteVersion)) return null;

  const navegador = ventana.navigator as unknown as NavegadorMedicion;
  const contexto = contextoVisita({
    superficie,
    plataformaCliente: navegador.userAgentData?.platform ?? null,
    userAgent: navegador.userAgent ?? '',
    puntosTactiles: navegador.maxTouchPoints ?? 0,
    instalada: Boolean(ventana.matchMedia?.(CONSULTA_INSTALADA).matches) || navegador.standalone === true,
    ancho: ventana.innerWidth,
  });
  const privacidad = injector.get(PreferenciasPrivacidadService);
  return new RecolectorMedicion({
    permitido: () => privacidad.medicionPermitida(),
    router: injector.get(Router),
    documento,
    ventana,
    visitaId,
    clienteVersion,
    contexto,
    enviar,
    preferenciasActivas: () => preferenciasGuardadas(ventana),
    vitales: (registrar) => void iniciarVitales(registrar, cargarVitales),
    ahora: () => ventana.performance.now(),
    programar: (tarea, ms) => ventana.setTimeout(tarea, ms),
    cancelar: (id) => ventana.clearTimeout(id as number),
  });
}
