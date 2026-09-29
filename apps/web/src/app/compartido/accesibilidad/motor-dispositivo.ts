import type { VelocidadVoz } from './accesibilidad.logica';
import { elegirVoz, esAndroid as esAgenteAndroid, vozDispositivoFiable } from './lector.logica';
import type { MotorLectura, OyentesFrase } from './motor-voz.logica';

/** Plazo para que una frase empiece a sonar (evento `start`); si no, la voz del dispositivo se da por fallida. */
export const ESPERA_INICIO_MS = 4000;

/** Lo que se usa de la ventana (las pruebas pasan un doble). */
export type VentanaVoz = Pick<Window, 'setTimeout' | 'clearTimeout'> & {
  readonly speechSynthesis?: SpeechSynthesis;
  readonly navigator?: Navigator & { readonly userAgentData?: { readonly platform?: string } };
  readonly SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance;
};

/**
 * Motor de la voz del dispositivo (Web Speech API). El texto nunca sale del equipo. Carga las voces al crearse y las
 * mantiene al día con `voiceschanged`, para poder hablar sin esperas dentro del gesto de la persona (iOS bloquea un
 * `speak()` que llega después de un `await`). Antes de cada frase cancela lo que quedó pendiente y llama a `resume()`
 * (Chrome puede quedar en pausa y no decir nada más). Vigila que cada frase empiece en `ESPERA_INICIO_MS`: si no, o si
 * llega `error`, o termina sin haber empezado, la da por fallida. No tiene pausa real (`pause()`/`resume()` no sirven
 * en Chrome para Android): el lector pausa cortando y repite la frase al continuar.
 */
export class MotorDispositivo implements MotorLectura {
  readonly id = 'dispositivo' as const;
  readonly pausaReal = false;

  private readonly sintesis: SpeechSynthesis | null;
  private voces: SpeechSynthesisVoice[] = [];
  /** Cada frase o corte cambia el turno: los eventos de enunciados anteriores se ignoran. */
  private turno = 0;
  private vigilancia: number | undefined;
  /** Referencia viva al enunciado: Chrome pierde `end` si el objeto se recolecta mientras habla. */
  private enunciado: SpeechSynthesisUtterance | null = null;
  private desbloqueado = false;
  private readonly alCambiarVoces = (): void => this.actualizarVoces();

  constructor(
    private readonly ventana: VentanaVoz | null,
    private readonly esperaInicioMs = ESPERA_INICIO_MS,
  ) {
    this.sintesis = ventana?.speechSynthesis ?? null;
    if (!this.sintesis) return;
    this.actualizarVoces();
    this.sintesis.addEventListener?.('voiceschanged', this.alCambiarVoces);
  }

  /** El navegador tiene síntesis de voz. */
  get soportado(): boolean {
    return this.sintesis !== null;
  }

  /** Ya llegó la lista de voces (puede llegar vacía hasta `voiceschanged`). */
  get vocesCargadas(): boolean {
    return this.voces.length > 0;
  }

  get esAndroid(): boolean {
    const nav = this.ventana?.navigator;
    return esAgenteAndroid(nav?.userAgent ?? '', nav?.userAgentData?.platform);
  }

  /** La voz local en español que se usaría, o `null`. */
  voz(): SpeechSynthesisVoice | null {
    if (!this.voces.length) this.actualizarVoces();
    return elegirVoz(this.voces);
  }

  /** Voz local en español y no es Android. */
  fiable(): boolean {
    return vozDispositivoFiable(this.voces, this.esAndroid);
  }

  /** Espera `voiceschanged` como mucho `ms` (resuelve igual al vencer el plazo). */
  esperarVoces(ms: number): Promise<void> {
    const sintesis = this.sintesis;
    if (!sintesis || this.vocesCargadas) return Promise.resolve();
    return new Promise((resolver) => {
      const listo = (): void => {
        this.ventana?.clearTimeout(plazo);
        sintesis.removeEventListener?.('voiceschanged', listo);
        this.actualizarVoces();
        resolver();
      };
      const plazo = this.ventana?.setTimeout(listo, ms);
      sintesis.addEventListener?.('voiceschanged', listo);
    });
  }

  /**
   * Dentro del gesto: relee las voces y, la primera vez, dice un enunciado vacío y mudo. Safari en iOS solo deja hablar
   * después de un `speak()` hecho en un gesto; así una lectura que empieza tras una espera (la selección, un respaldo)
   * también suena.
   */
  preparar(): void {
    const sintesis = this.sintesis;
    if (!sintesis) return;
    this.actualizarVoces();
    const Enunciado = this.ventana?.SpeechSynthesisUtterance;
    if (this.desbloqueado || !Enunciado) return;
    this.desbloqueado = true;
    try {
      const mudo = new Enunciado('');
      mudo.volume = 0;
      sintesis.speak(mudo);
    } catch {
      /* sin desbloqueo: la lectura desde el gesto sigue funcionando */
    }
  }

  decir(frase: string, velocidad: VelocidadVoz, oyentes: OyentesFrase): void {
    const sintesis = this.sintesis;
    const voz = this.voz();
    const Enunciado = this.ventana?.SpeechSynthesisUtterance;
    const turno = ++this.turno;
    this.limpiarVigilancia();
    if (!sintesis || !voz || !Enunciado) {
      oyentes.alFallar(sintesis ? 'sin_voz_dispositivo' : 'sin_sintesis');
      return;
    }
    let empezo = false;
    const vigente = (): boolean => turno === this.turno;
    const fallar = (): void => {
      this.turno++;
      this.limpiarVigilancia();
      this.soltarEnunciado();
      sintesis.cancel();
      oyentes.alFallar('fallo_voz');
    };
    if (sintesis.speaking || sintesis.pending) sintesis.cancel();
    sintesis.resume();
    const enunciado = new Enunciado(frase);
    enunciado.voice = voz;
    enunciado.lang = voz.lang;
    enunciado.rate = velocidad;
    enunciado.onstart = () => {
      if (!vigente() || empezo) return;
      empezo = true;
      this.limpiarVigilancia();
      oyentes.alEmpezar();
    };
    enunciado.onend = () => {
      if (!vigente()) return;
      if (!empezo) {
        fallar();
        return;
      }
      this.limpiarVigilancia();
      this.soltarEnunciado();
      oyentes.alTerminar();
    };
    enunciado.onerror = () => {
      if (vigente()) fallar();
    };
    this.enunciado = enunciado;
    this.vigilancia = this.ventana?.setTimeout(() => {
      if (vigente() && !empezo) fallar();
    }, this.esperaInicioMs);
    sintesis.speak(enunciado);
  }

  precargar(): void {
    /* nada que adelantar: la síntesis es local */
  }

  pausar(): void {
    /* sin pausa real: el lector corta y repite la frase */
  }

  continuar(): void {
    /* sin pausa real */
  }

  cortar(): void {
    this.turno++;
    this.limpiarVigilancia();
    this.soltarEnunciado();
    this.sintesis?.cancel();
  }

  detener(): void {
    this.cortar();
  }

  /** Deja de escuchar `voiceschanged`. */
  destruir(): void {
    this.cortar();
    this.sintesis?.removeEventListener?.('voiceschanged', this.alCambiarVoces);
  }

  private actualizarVoces(): void {
    try {
      this.voces = this.sintesis?.getVoices() ?? [];
    } catch {
      this.voces = [];
    }
  }

  /** Suelta el enunciado vigente y sus manejadores (ya no hay nada que avisar de él). */
  private soltarEnunciado(): void {
    const enunciado = this.enunciado;
    this.enunciado = null;
    if (enunciado) enunciado.onstart = enunciado.onend = enunciado.onerror = null;
  }

  private limpiarVigilancia(): void {
    if (this.vigilancia !== undefined) this.ventana?.clearTimeout(this.vigilancia);
    this.vigilancia = undefined;
  }
}
