import { DOCUMENT } from '@angular/common';
import {
  ApplicationRef,
  DestroyRef,
  EnvironmentInjector,
  Injectable,
  Injector,
  createComponent,
  inject,
  signal,
  type Signal,
} from '@angular/core';
import { NavigationStart, Router } from '@angular/router';

import { PUERTO_MEDICION } from '../medicion/puerto-medicion';
import { elegirVoz, planLectura, trocear } from './lector.logica';
import { PreferenciasAccesibilidadService } from './preferencias-accesibilidad.service';

/**
 * Estado del lector: `sin_voz` (no hay voz local en español: se sugiere TalkBack o VoiceOver y no se habla) y
 * `no_disponible` (el navegador no tiene síntesis de voz).
 */
export type EstadoLector = 'inactivo' | 'leyendo' | 'en_pausa' | 'sin_voz' | 'no_disponible';

/** La barra de control montada, lista para quitarse. */
interface Cerrable {
  dispose(): void;
}

/** Espera máxima a que el navegador anuncie sus voces (`voiceschanged`) cuando la lista llega vacía. */
const ESPERA_VOCES_MS = 1500;

/**
 * «Escuchar esta página» (R3.7, R3.8): lee en voz alta los bloques visibles de `<main>` con una voz del propio
 * dispositivo (nunca una remota), frase a frase (≤ 200 caracteres), resaltando el bloque con `data-leyendo` y
 * llevándolo al centro de la pantalla (sin animación si la persona pide movimiento reducido). La velocidad sale de
 * las preferencias en cada frase. Pausar, continuar y detener también están en una barra flotante no modal. Se detiene
 * al navegar y al salir de la página. Llega diferido con el panel; cada inicio se mide como `lector_voz`.
 *
 * `leerTexto` lee un texto suelto (la respuesta del asistente) con la misma voz local, el mismo troceo y la misma
 * velocidad, sin resaltar bloques ni mostrar la barra: quien lo llama ofrece su propio «Detener».
 */
@Injectable({ providedIn: 'root' })
export class LectorPaginaService {
  private readonly documento = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly entorno = inject(EnvironmentInjector);
  private readonly aplicacion = inject(ApplicationRef);
  private readonly ajustes = inject(PreferenciasAccesibilidadService);
  private readonly medicion = inject(PUERTO_MEDICION);
  private readonly sintesis = this.documento.defaultView?.speechSynthesis ?? null;

  private readonly _estado = signal<EstadoLector>(this.sintesis ? 'inactivo' : 'no_disponible');
  /** Qué hace el lector ahora. */
  readonly estado: Signal<EstadoLector> = this._estado.asReadonly();

  /** Frases pendientes; `elemento` es el bloque que se resalta (null en `leerTexto`). */
  private cola: { elemento: Element | null; frase: string }[] = [];
  private indice = 0;
  private voz: SpeechSynthesisVoice | null = null;
  private resaltado: Element | null = null;
  /** Cada inicio o detención cambia la generación: los `end` de enunciados anteriores se ignoran. */
  private generacion = 0;
  private barra: Cerrable | null = null;

  constructor() {
    const suscripcion = inject(Router).events.subscribe((e) => {
      if (e instanceof NavigationStart) this.detener();
    });
    const alSalir = (): void => this.detener();
    this.documento.defaultView?.addEventListener('pagehide', alSalir);
    inject(DestroyRef).onDestroy(() => {
      suscripcion.unsubscribe();
      this.documento.defaultView?.removeEventListener('pagehide', alSalir);
      this.detener();
    });
  }

  /** Empieza a leer la página. Devuelve el estado resultante: `leyendo`, `sin_voz`, `no_disponible` o `inactivo`. */
  async leer(): Promise<EstadoLector> {
    const sintesis = this.sintesis;
    if (!sintesis) return this.fijar('no_disponible');
    const voz = await this.vozLocal(sintesis);
    if (!voz) return this.fijar('sin_voz');
    this.detener();
    const raiz = this.documento.querySelector('main') ?? this.documento.body;
    this.cola = planLectura(raiz, esVisible).flatMap((b) => b.frases.map((frase) => ({ elemento: b.elemento, frase })));
    if (!this.cola.length) return this.fijar('inactivo');
    this.voz = voz;
    this.indice = 0;
    const generacion = ++this.generacion;
    this.fijar('leyendo');
    this.medicion.registrar({ tipo: 'accesibilidad', preferencia: 'lector_voz' });
    void this.mostrarBarra();
    this.hablar(generacion);
    return 'leyendo';
  }

  /**
   * Lee en voz alta `texto` (ya sin marcas) con una voz local en español, en frases de `trocear`. Detiene cualquier
   * lectura en curso. Devuelve `leyendo`, `sin_voz`, `no_disponible` o `inactivo` (texto vacío). No mide ni muestra la
   * barra: `detener()` lo corta.
   */
  async leerTexto(texto: string): Promise<EstadoLector> {
    const sintesis = this.sintesis;
    if (!sintesis) return this.fijar('no_disponible');
    const voz = await this.vozLocal(sintesis);
    if (!voz) return this.fijar('sin_voz');
    this.detener();
    this.cola = trocear(texto).map((frase) => ({ elemento: null, frase }));
    if (!this.cola.length) return this.fijar('inactivo');
    this.voz = voz;
    this.indice = 0;
    const generacion = ++this.generacion;
    this.fijar('leyendo');
    this.hablar(generacion);
    return 'leyendo';
  }

  /**
   * Pausa cancelando el enunciado en curso y recordando la frase: `pause()`/`resume()` no funcionan en Chrome para
   * Android, así que continuar vuelve a decir la frase interrumpida.
   */
  pausar(): void {
    if (this._estado() !== 'leyendo') return;
    this.generacion++;
    this.sintesis?.cancel();
    this.fijar('en_pausa');
  }

  continuar(): void {
    if (this._estado() !== 'en_pausa') return;
    const generacion = ++this.generacion;
    this.fijar('leyendo');
    this.hablar(generacion);
  }

  /** Detiene la lectura, quita el resaltado y la barra. */
  detener(): void {
    this.generacion++;
    if (this._estado() === 'leyendo' || this._estado() === 'en_pausa') {
      this.sintesis?.cancel();
      this.fijar('inactivo');
    }
    this.cola = [];
    this.resaltar(null);
    this.barra?.dispose();
    this.barra = null;
  }

  private hablar(generacion: number): void {
    if (generacion !== this.generacion || !this.sintesis || !this.voz) return;
    const paso = this.cola[this.indice];
    if (!paso) {
      this.detener();
      return;
    }
    this.resaltar(paso.elemento);
    const enunciado = new SpeechSynthesisUtterance(paso.frase);
    enunciado.voice = this.voz;
    enunciado.lang = this.voz.lang;
    enunciado.rate = this.ajustes.preferencias().voz.velocidad;
    enunciado.onend = () => {
      if (generacion !== this.generacion) return;
      this.indice++;
      this.hablar(generacion);
    };
    enunciado.onerror = () => {
      if (generacion === this.generacion) this.detener();
    };
    this.sintesis.speak(enunciado);
  }

  private resaltar(elemento: Element | null): void {
    if (this.resaltado === elemento) return;
    this.resaltado?.removeAttribute('data-leyendo');
    this.resaltado = elemento;
    if (!elemento) return;
    elemento.setAttribute('data-leyendo', '');
    elemento.scrollIntoView?.({ block: 'center', behavior: this.ajustes.movimientoReducido() ? 'auto' : 'smooth' });
  }

  private fijar(estado: EstadoLector): EstadoLector {
    this._estado.set(estado);
    return estado;
  }

  /** Voz local en español; si el navegador aún no carga sus voces, espera `voiceschanged` un momento. */
  private vozLocal(sintesis: SpeechSynthesis): Promise<SpeechSynthesisVoice | null> {
    const inmediata = sintesis.getVoices();
    if (inmediata.length) return Promise.resolve(elegirVoz(inmediata));
    return new Promise((resolver) => {
      // `listo` solo corre después de que `plazo` existe (por el plazo o por el evento, ambos posteriores).
      const listo = (): void => {
        clearTimeout(plazo);
        sintesis.removeEventListener('voiceschanged', listo);
        resolver(elegirVoz(sintesis.getVoices()));
      };
      const plazo = setTimeout(listo, ESPERA_VOCES_MS);
      sintesis.addEventListener('voiceschanged', listo);
    });
  }

  /**
   * Barra flotante no modal con pausar, continuar y detener: el componente se crea y se añade al final de `<body>`; su
   * posición fija (abajo, sobre la navegación del móvil) la pone su propia hoja de estilos.
   */
  private async mostrarBarra(): Promise<void> {
    if (this.barra) return;
    const { BarraLectorComponent } = await import('./barra-lector.component');
    if (this.barra || (this._estado() !== 'leyendo' && this._estado() !== 'en_pausa')) return;
    const ref = createComponent(BarraLectorComponent, { environmentInjector: this.entorno, elementInjector: this.injector });
    this.aplicacion.attachView(ref.hostView);
    const anfitrion = ref.location.nativeElement as HTMLElement;
    this.documento.body.appendChild(anfitrion);
    this.barra = {
      dispose: () => {
        this.aplicacion.detachView(ref.hostView);
        ref.destroy();
        anfitrion.remove();
      },
    };
  }
}

/** Visible en pantalla (sin `display: none` ni `visibility: hidden` propios o heredados). */
function esVisible(elemento: Element): boolean {
  const conVisibilidad = elemento as Element & { checkVisibility?: (opciones?: { checkVisibilityCSS?: boolean }) => boolean };
  return typeof conVisibilidad.checkVisibility === 'function' ? conVisibilidad.checkVisibility({ checkVisibilityCSS: true }) : true;
}
