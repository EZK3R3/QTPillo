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
import { planLectura, textoDeSeleccion, trocear } from './lector.logica';
import { MotorDispositivo } from './motor-dispositivo';
import { MotorQtpillo, TOKEN_SESION_VOZ, VOZ_API_URL } from './motor-qtpillo';
import {
  elegirMotor,
  type AvisoLector,
  type EstadoLector,
  type ModoLectura,
  type MotorActivo,
  type MotorLectura,
  type SituacionMotores,
} from './motor-voz.logica';
import { PreferenciasAccesibilidadService } from './preferencias-accesibilidad.service';
import { REGISTRO_LECTOR } from './registro-lector';

export type { AvisoLector, EstadoLector, ModoLectura, MotorActivo } from './motor-voz.logica';

/** Espera máxima a que el navegador anuncie sus voces (`voiceschanged`) cuando la lista llega vacía. */
export const ESPERA_VOCES_MS = 1500;

/** Frase de «Probar la voz». */
export const FRASE_MUESTRA = 'Así suena la lectura en voz alta con la velocidad que elegiste.';

/** Posición de la lectura de la página: tramo en curso (desde 1) y total de tramos. */
export interface PosicionLector {
  readonly actual: number;
  readonly total: number;
}

/** Una frase de la cola: el tramo que se resalta (null fuera de la página) y su número de tramo. */
interface Paso {
  readonly frase: string;
  readonly elemento: Element | null;
  readonly bloque: number;
}

/** La barra de control montada, lista para quitarse. */
interface Cerrable {
  dispose(): void;
}

/**
 * Lectura en voz alta (R3.7, R3.8; DA-74, DA-75). Tres modos: `pagina` («Escuchar esta página»: los tramos visibles de
 * `<main>` en orden, con resaltado `data-leyendo`, desplazamiento al centro, posición, anterior/siguiente por tramo,
 * barra flotante y medición `lector_voz` al empezar a sonar), `seleccion` (el texto que la persona selecciona: barra) y
 * `texto` (la respuesta del asistente o la frase de muestra: sin barra, sin resaltado, sin medición).
 *
 * El motor sale de la preferencia `voz.motor` y de lo que se sabe del equipo (`elegirMotor`): la voz del dispositivo
 * (Web Speech, el texto no sale del equipo) o la de QTPillo (la API la genera y no la guarda). En automática, si el
 * motor falla a mitad de la lectura, el otro sigue desde la misma frase y `aviso` lo dice. `prepararAudio()` va dentro
 * del gesto (desbloquea el audio y relee las voces); `leer`, `leerTexto` y `probarVoz` lo llaman antes de cualquier
 * espera y, con la voz del dispositivo lista, empiezan a hablar sin esperar nada. Sus promesas resuelven cuando el
 * audio empieza (`leyendo`, o `en_pausa` si se pausó antes) o con el estado de la falla.
 *
 * Se detiene al navegar y en `pagehide`. La barra (`qx-barra-lector`) llega con `import()` y se muestra en `pagina` y
 * `seleccion` desde `preparando`; una falla antes de sonar en `pagina` la quita (el panel da el mensaje), en los demás
 * casos queda con el estado y el aviso hasta que la persona la cierra (`detener()`).
 */
@Injectable({ providedIn: 'root' })
export class LectorPaginaService {
  private readonly documento = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly entorno = inject(EnvironmentInjector);
  private readonly aplicacion = inject(ApplicationRef);
  private readonly ajustes = inject(PreferenciasAccesibilidadService);
  private readonly medicion = inject(PUERTO_MEDICION);
  private readonly ventana = this.documento.defaultView;
  private readonly dispositivo = new MotorDispositivo(this.ventana);
  private readonly qtpillo = new MotorQtpillo(this.ventana, inject(VOZ_API_URL), { token: inject(TOKEN_SESION_VOZ) });

  /** Sin síntesis de voz ni voz de QTPillo nada puede sonar: el estado de reposo es `no_disponible`. */
  private readonly reposo: EstadoLector =
    this.dispositivo.soportado || (this.qtpillo.configurado && this.qtpillo.audioSoportado) ? 'inactivo' : 'no_disponible';

  private readonly _estado = signal<EstadoLector>(this.reposo);
  private readonly _modo = signal<ModoLectura | null>(null);
  private readonly _motor = signal<MotorActivo | null>(null);
  private readonly _aviso = signal<AvisoLector | null>(null);
  private readonly _posicion = signal<PosicionLector | null>(null);

  /** Qué hace el lector ahora. */
  readonly estado: Signal<EstadoLector> = this._estado.asReadonly();
  /** Modo de la lectura en curso (o de la falla que la barra muestra); `null` en reposo. */
  readonly modo: Signal<ModoLectura | null> = this._modo.asReadonly();
  /** Motor que lee ahora; `null` si ninguno. */
  readonly motor: Signal<MotorActivo | null> = this._motor.asReadonly();
  /**
   * Por qué no se puede leer o qué cambió a mitad de la lectura (también `fallo_voz` sin cortarla, si una parte no se
   * pudo decir ni partida y se siguió con la siguiente); se limpia al empezar otra lectura o al detener.
   */
  readonly aviso: Signal<AvisoLector | null> = this._aviso.asReadonly();
  /** Tramo en curso y total, solo en modo `pagina`. */
  readonly posicion: Signal<PosicionLector | null> = this._posicion.asReadonly();

  private cola: Paso[] = [];
  private indice = 0;
  private total = 0;
  private modoActual: ModoLectura | null = null;
  private motorEnUso: MotorLectura | null = null;
  private readonly fallidos = new Set<MotorActivo>();
  private ultimoAviso: AvisoLector | null = null;
  private vocesEsperadas = false;
  /** Algo ya sonó en esta lectura (una falla posterior es `error`). */
  private empezo = false;
  /** La frase actual hay que decirla (otra vez) al continuar. */
  private pendiente = false;
  /** Cada corte cambia el turno: lo que avisan los motores de frases anteriores se ignora. */
  private turno = 0;
  private resolverInicio: ((estado: EstadoLector) => void) | null = null;
  private resaltado: Element | null = null;
  private barra: Cerrable | null = null;
  /** Texto de la selección que se lee (modo `seleccion`), para no volver a empezarla. */
  private textoSeleccion: string | null = null;

  constructor() {
    const suscripcion = inject(Router).events.subscribe((e) => {
      if (e instanceof NavigationStart) this.detener();
    });
    const alSalir = (): void => this.detener();
    this.ventana?.addEventListener('pagehide', alSalir);
    // Los atajos de teclado llegan sin el lector: lo encuentran aquí.
    const registro = inject(REGISTRO_LECTOR);
    registro.lector = this;
    inject(DestroyRef).onDestroy(() => {
      suscripcion.unsubscribe();
      this.ventana?.removeEventListener('pagehide', alSalir);
      this.detener();
      this.dispositivo.destruir();
      if (registro.lector === this) registro.lector = null;
    });
  }

  /**
   * Síncrono y dentro del gesto de la persona (clic, tecla, fin de un toque): reanuda el `AudioContext` de la voz de
   * QTPillo y desbloquea la síntesis del dispositivo, así el audio que llega después (red, espera de voces, respaldo)
   * puede sonar en iOS y en Chrome. Solo prepara los motores que la preferencia permite; el estado de la voz de QTPillo
   * se consulta si se va a necesitar.
   */
  prepararAudio(): void {
    // Una lectura de QTPillo en pausa real se corta aquí (se repite al continuar): reanudar el audio la haría sonar.
    if (this._estado() === 'en_pausa' && this.motorEnUso?.pausaReal) {
      this.turno++;
      this.motorEnUso.cortar();
      this.pendiente = true;
    }
    const preferencia = this.ajustes.preferencias().voz.motor;
    if (preferencia !== 'qtpillo') this.dispositivo.preparar();
    if (preferencia !== 'dispositivo') this.qtpillo.preparar(preferencia === 'qtpillo' || !this.dispositivo.fiable());
  }

  /** Lee los tramos visibles de `<main>` (o de `<body>`). */
  async leer(): Promise<EstadoLector> {
    this.prepararAudio();
    const raiz = this.documento.querySelector('main') ?? this.documento.body;
    const plan = planLectura(raiz, esVisible);
    const pasos = plan.flatMap((tramo, bloque) => tramo.frases.map((frase) => ({ frase, elemento: tramo.elemento, bloque })));
    return this.iniciar(pasos, 'pagina', plan.length);
  }

  /**
   * Lee un texto suelto en frases de `trocear`: `texto` (el asistente: sin barra, sin resaltado, sin medición; quien
   * llama ofrece su propio «Detener») o `seleccion` (con la barra). Texto vacío: `inactivo`.
   */
  async leerTexto(texto: string, modo: 'texto' | 'seleccion' = 'texto'): Promise<EstadoLector> {
    this.prepararAudio();
    const pasos = trocear(texto).map((frase, bloque) => ({ frase, elemento: null, bloque }));
    const inicio = this.iniciar(pasos, modo, pasos.length);
    if (modo === 'seleccion' && pasos.length) this.textoSeleccion = texto;
    return inicio;
  }

  /**
   * Atajo Alt+Mayús+L: si hay una selección legible (de al menos 2 caracteres, fuera de campos editables y de lo
   * `data-no-leer`) la lee en modo `seleccion`; si no, lee la página. Reemplaza la lectura en curso. Como `leer` y
   * `leerTexto`, prepara el audio antes de cualquier espera (va dentro del `keydown`).
   */
  async leerSeleccionOPagina(): Promise<EstadoLector> {
    const texto = textoDeSeleccion(this.documento.getSelection(), this.documento.activeElement);
    return texto.length > 1 ? this.leerTexto(texto, 'seleccion') : this.leer();
  }

  /** true si ahora lee, prepara o tiene en pausa exactamente esta selección (la selección no la vuelve a empezar). */
  leeLaSeleccion(texto: string): boolean {
    const estado = this._estado();
    return this.textoSeleccion === texto && (estado === 'preparando' || estado === 'leyendo' || estado === 'en_pausa');
  }

  /** Dice `FRASE_MUESTRA` con el motor y la velocidad vigentes (modo `texto`). */
  async probarVoz(): Promise<EstadoLector> {
    this.prepararAudio();
    return this.iniciar([{ frase: FRASE_MUESTRA, elemento: null, bloque: 0 }], 'texto', 1);
  }

  /** Pausa: con la voz de QTPillo el audio se congela; con la del dispositivo se corta y la frase se repite al continuar. */
  pausar(): void {
    const estado = this._estado();
    if (estado !== 'leyendo' && estado !== 'preparando') return;
    const motor = this.motorEnUso;
    if (motor?.pausaReal) motor.pausar();
    else {
      this.turno++;
      motor?.cortar();
      this.pendiente = true;
    }
    this.fijar('en_pausa');
    if (!this.empezo && !motor?.pausaReal) this.resolver('en_pausa');
  }

  continuar(): void {
    if (this._estado() !== 'en_pausa') return;
    const motor = this.motorEnUso;
    this.fijar(this.empezo ? 'leyendo' : 'preparando');
    if (motor?.pausaReal) motor.continuar();
    if (!this.pendiente && motor) return;
    const turno = ++this.turno;
    if (motor) this.hablar(turno);
    else this.elegirYHablar(turno);
  }

  /** Detiene la lectura: sin resaltado, sin barra, sin aviso y el audio del equipo liberado. */
  detener(): void {
    this.cortarLectura();
    this.qtpillo.liberar();
    this.cerrarBarra();
    this.modoActual = null;
    this._modo.set(null);
    this._aviso.set(null);
    this.fijar(this.reposo);
  }

  /** Vuelve al tramo anterior (en el primero, lo repite). En `seleccion` y `texto`, a la frase anterior. */
  anterior(): void {
    this.saltar(-1);
  }

  /** Pasa al tramo siguiente (en el último no hace nada). En `seleccion` y `texto`, a la frase siguiente. */
  siguiente(): void {
    this.saltar(1);
  }

  // -------------------------------------------------------------------------------------------

  private iniciar(pasos: Paso[], modo: ModoLectura, total: number): Promise<EstadoLector> {
    this.cortarLectura();
    this.qtpillo.detener();
    if (modo === 'texto') this.cerrarBarra();
    this._aviso.set(null);
    if (!pasos.length) {
      this.cerrarBarra();
      this.modoActual = null;
      this._modo.set(null);
      return Promise.resolve(this.fijar('inactivo'));
    }
    this.cola = pasos;
    this.total = total;
    this.modoActual = modo;
    this._modo.set(modo);
    this.fallidos.clear();
    this.ultimoAviso = null;
    this.vocesEsperadas = false;
    this.empezo = false;
    const promesa = new Promise<EstadoLector>((resolver) => (this.resolverInicio = resolver));
    this.fijar('preparando');
    this.actualizarPosicion();
    if (modo !== 'texto') this.mostrarBarra().catch(() => undefined);
    this.elegirYHablar(++this.turno);
    return promesa;
  }

  private situacion(): SituacionMotores {
    const d = this.dispositivo;
    const q = this.qtpillo;
    return {
      preferencia: this.ajustes.preferencias().voz.motor,
      dispositivo: { sintesis: d.soportado, voz: d.voz() !== null, vocesCargadas: d.vocesCargadas, esAndroid: d.esAndroid },
      qtpillo: { configurado: q.configurado, audio: q.audioSoportado, enLinea: q.enLinea(), disponible: q.disponible() },
      fallidos: this.fallidos,
      ultimoAviso: this.ultimoAviso,
      vocesEsperadas: this.vocesEsperadas,
    };
  }

  /** Elige el motor y dice la frase actual (en pausa solo lo deja listo para continuar). */
  private elegirYHablar(turno: number): void {
    const eleccion = elegirMotor(this.situacion());
    if (eleccion.tipo === 'esperar_voces') {
      this.vocesEsperadas = true;
      void this.dispositivo.esperarVoces(ESPERA_VOCES_MS).then(() => {
        if (turno === this.turno) this.elegirYHablar(turno);
      });
      return;
    }
    if (eleccion.tipo === 'falla') {
      this.fallar(this.empezo ? 'error' : eleccion.estado, eleccion.aviso);
      return;
    }
    if (eleccion.aviso) this._aviso.set(eleccion.aviso);
    this.motorEnUso = eleccion.motor === 'dispositivo' ? this.dispositivo : this.qtpillo;
    this._motor.set(eleccion.motor);
    if (this._estado() === 'en_pausa') this.pendiente = true;
    else this.hablar(turno);
  }

  private hablar(turno: number): void {
    const motor = this.motorEnUso;
    if (turno !== this.turno || !motor) return;
    const paso = this.cola[this.indice];
    if (!paso) {
      this.terminar();
      return;
    }
    this.pendiente = false;
    this.resaltar(paso.elemento);
    this.actualizarPosicion();
    const velocidad = this.ajustes.preferencias().voz.velocidad;
    motor.decir(paso.frase, velocidad, {
      alEmpezar: () => {
        if (turno === this.turno) this.alEmpezar();
      },
      alTerminar: () => {
        if (turno !== this.turno) return;
        this.indice++;
        this.hablar(turno);
      },
      alFallar: (aviso) => {
        if (turno === this.turno) this.alFallarMotor(aviso);
      },
      // Una parte que ni partida se pudo decir: se avisa y la lectura sigue.
      alAvisar: (aviso) => {
        if (turno === this.turno) this._aviso.set(aviso);
      },
    });
    // Solo la frase siguiente: con la en curso son 2 peticiones, lo que la API admite por identidad.
    const siguiente = this.cola[this.indice + 1];
    if (turno === this.turno && siguiente) motor.precargar([siguiente.frase], velocidad);
  }

  private alEmpezar(): void {
    if (this._estado() !== 'en_pausa') this.fijar('leyendo');
    if (!this.empezo) {
      this.empezo = true;
      if (this.modoActual === 'pagina') this.medicion.registrar({ tipo: 'accesibilidad', preferencia: 'lector_voz' });
    }
    this.resolver(this._estado());
  }

  /** El motor no pudo decir la frase: se marca fallido y se elige otro para la MISMA frase (o se falla). */
  private alFallarMotor(aviso: AvisoLector): void {
    const motor = this.motorEnUso;
    motor?.cortar();
    if (motor) this.fallidos.add(motor.id);
    this.ultimoAviso = aviso;
    this.motorEnUso = null;
    this._motor.set(null);
    if (this._estado() === 'leyendo') this.fijar('preparando');
    this.elegirYHablar(++this.turno);
  }

  /**
   * Ningún motor puede seguir: corta, deja el estado y el aviso y resuelve el inicio pendiente con ese estado. La barra
   * queda (con el aviso) en `seleccion` y en una página que ya sonaba; si la página no llegó a sonar, la quita: el
   * panel que pidió leer da el mensaje.
   */
  private fallar(estado: EstadoLector, aviso: AvisoLector): void {
    const modo = this.modoActual;
    const conBarra = modo === 'seleccion' || (modo === 'pagina' && this.empezo);
    const resolver = this.resolverInicio;
    this.resolverInicio = null;
    this.cortarLectura();
    this.qtpillo.liberar();
    if (!conBarra) {
      this.cerrarBarra();
      this.modoActual = null;
      this._modo.set(null);
    }
    this._aviso.set(aviso);
    this.fijar(estado);
    resolver?.(estado);
  }

  /** Fin natural de la cola: como detener. */
  private terminar(): void {
    this.detener();
  }

  private saltar(sentido: 1 | -1): void {
    const estado = this._estado();
    if (!this.cola.length || (estado !== 'leyendo' && estado !== 'en_pausa' && estado !== 'preparando')) return;
    const bloque = (this.cola[this.indice]?.bloque ?? 0) + sentido;
    if (bloque >= this.total) return;
    const destino = this.cola.findIndex((p) => p.bloque === Math.max(0, bloque));
    if (destino < 0) return;
    const turno = ++this.turno;
    this.motorEnUso?.cortar();
    this.indice = destino;
    if (estado === 'en_pausa') {
      this.pendiente = true;
      this.resaltar(this.cola[destino]!.elemento);
      this.actualizarPosicion();
      return;
    }
    if (this.motorEnUso) this.hablar(turno);
    else this.elegirYHablar(turno);
  }

  /** Corta todo lo que suena o espera, quita el resaltado y resuelve el inicio pendiente con `inactivo`. */
  private cortarLectura(): void {
    this.turno++;
    this.dispositivo.cortar();
    this.qtpillo.cortar();
    this.cola = [];
    this.indice = 0;
    this.total = 0;
    this.pendiente = false;
    this.motorEnUso = null;
    this._motor.set(null);
    this._posicion.set(null);
    this.resaltar(null);
    this.textoSeleccion = null;
    this.resolver('inactivo');
  }

  private resolver(estado: EstadoLector): void {
    const resolver = this.resolverInicio;
    this.resolverInicio = null;
    resolver?.(estado);
  }

  private actualizarPosicion(): void {
    const paso = this.cola[this.indice];
    this._posicion.set(this.modoActual === 'pagina' && paso ? { actual: paso.bloque + 1, total: this.total } : null);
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

  private debeMostrarBarra(): boolean {
    return (this.modoActual === 'pagina' || this.modoActual === 'seleccion') && this._estado() !== 'inactivo';
  }

  /**
   * Barra flotante no modal: el componente se crea y se añade al final de `<body>` con `data-no-leer` (ni la página ni
   * la selección la leen); su posición fija la pone su propia hoja de estilos.
   */
  private async mostrarBarra(): Promise<void> {
    if (this.barra) return;
    const { BarraLectorComponent } = await import('./barra-lector.component');
    if (this.barra || !this.debeMostrarBarra()) return;
    const ref = createComponent(BarraLectorComponent, { environmentInjector: this.entorno, elementInjector: this.injector });
    this.aplicacion.attachView(ref.hostView);
    const anfitrion = ref.location.nativeElement as HTMLElement;
    anfitrion.setAttribute('data-no-leer', '');
    this.documento.body.appendChild(anfitrion);
    this.barra = {
      dispose: () => {
        this.aplicacion.detachView(ref.hostView);
        ref.destroy();
        anfitrion.remove();
      },
    };
  }

  private cerrarBarra(): void {
    this.barra?.dispose();
    this.barra = null;
  }
}

/** Visible en pantalla (sin `display: none` ni `visibility: hidden` propios o heredados). */
function esVisible(elemento: Element): boolean {
  const conVisibilidad = elemento as Element & { checkVisibility?: (opciones?: { checkVisibilityCSS?: boolean; visibilityProperty?: boolean }) => boolean };
  return typeof conVisibilidad.checkVisibility === 'function'
    ? conVisibilidad.checkVisibility({ checkVisibilityCSS: true, visibilityProperty: true })
    : true;
}
