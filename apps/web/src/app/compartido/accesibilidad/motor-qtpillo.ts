import { InjectionToken, inject } from '@angular/core';
import type { VozSolicitudV1 } from '@contratos/generated/ts/voz_solicitud.v1';

import { environment } from '../../../environments/environment';
import { LIMITE_PETICION_MS, senalConLimite } from '../clientes/red';
import { SupabaseService } from '../clientes/supabase.service';
import type { VelocidadVoz } from './accesibilidad.logica';
import { partirEnDos, trocear } from './lector.logica';
import {
  MAXIMO_AUDIOS_EN_CURSO,
  MAXIMO_FRASE_QTPILLO,
  REINTENTOS_OCUPADA,
  RUTA_AUDIO_VOZ,
  RUTA_ESTADO_VOZ,
  VIGENCIA_ESTADO_VOZ_MS,
  codigoProblema,
  esVozEstado,
  interpretarFallaVoz,
  mensajesProblema,
  segundosReintento,
  type AvisoLector,
  type MotorLectura,
  type OyentesFrase,
} from './motor-voz.logica';

/** Base de services/api (`PUBLIC_API_URL`, ya en `connect-src`); vacía = la voz de QTPillo no existe. Las pruebas la sobreescriben. */
export const VOZ_API_URL = new InjectionToken<string>('VOZ_API_URL', {
  providedIn: 'root',
  factory: () => environment.apiUrl,
});

/** Da el token de acceso de la sesión o `null`. */
export type ObtenerTokenVoz = () => Promise<string | null>;

/**
 * Token de acceso de la sesión de Supabase si existe y no es anónima (el mismo `auth.getSession()` que usa el
 * asistente): con él la API cuenta el límite de la voz por persona (`sub`) y no por IP, así el personal detrás de una
 * misma red no comparte el cupo. Sin sesión o anónima: `null` y la petición va sin `Authorization` (nunca se crea ni se
 * pide una sesión para leer). Un token inválido la API lo trata como anónimo, nunca con 401.
 */
export const TOKEN_SESION_VOZ = new InjectionToken<ObtenerTokenVoz>('TOKEN_SESION_VOZ', {
  providedIn: 'root',
  factory: () => {
    const supabase = inject(SupabaseService);
    return async () => {
      if (!supabase.configurado) return null;
      try {
        const { data } = await supabase.cliente.auth.getSession();
        const sesion = data.session;
        return sesion && !sesion.user.is_anonymous ? sesion.access_token : null;
      } catch {
        return null;
      }
    };
  },
});

/** Tope de `voz_solicitud.v1.texto` cuando aún no se conoce `max_caracteres`. */
export const MAXIMO_CARACTERES_VOZ = 300;
/** Plazo de una petición de audio: sin respuesta, se da por perdida la conexión. */
export const ESPERA_AUDIO_MS = 15_000;
/** Vigencia de un «no disponible» conocido (la voz tarda 10-15 s en cargar al arrancar la API). */
export const VIGENCIA_NO_DISPONIBLE_MS = 20_000;
/** Respuestas que se guardan en memoria (la frase en curso, sus mitades y la siguiente). */
const MAXIMO_AUDIOS = 8;

/** Lo que devuelve la API para un texto: su audio, `omitir` (nada que pronunciar) o `partir` (demasiado largo). */
type RespuestaAudio = AudioBuffer | 'omitir' | 'partir';

/** Audio de una parte ya resuelto: los trozos que suenan en orden y si alguno no se pudo decir ni partiéndolo. */
interface Sintesis {
  readonly audios: readonly AudioBuffer[];
  readonly incompleta: boolean;
}

/** Lo que se usa de la ventana (las pruebas pasan un doble). */
export type VentanaAudio = Pick<Window, 'setTimeout' | 'clearTimeout' | 'fetch'> & {
  readonly AudioContext?: typeof AudioContext;
  readonly webkitAudioContext?: typeof AudioContext;
  readonly navigator?: Pick<Navigator, 'onLine'>;
};

/** Falla de una petición con el aviso para la persona, `omitir` (422: nada que pronunciar) o `detenido` (se canceló). */
class FallaVoz extends Error {
  constructor(readonly tipo: AvisoLector | 'detenido') {
    super(`voz: ${tipo}`);
    this.name = 'FallaVoz';
  }
}

/** `decodeAudioData` con promesa y, para Safari antiguo, con devoluciones de llamada. */
function decodificar(contexto: BaseAudioContext, datos: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise((resolver, rechazar) => {
    const resultado = contexto.decodeAudioData(datos, resolver, rechazar) as Promise<AudioBuffer> | undefined;
    resultado?.then(resolver, rechazar);
  });
}

async function leerJson(respuesta: Response): Promise<unknown> {
  try {
    return await respuesta.json();
  } catch {
    return null;
  }
}

/**
 * Motor de la voz de QTPillo (DA-74): `POST {PUBLIC_API_URL}/v1/voz/audio` con `voz_solicitud.v1` devuelve un WAV que se
 * decodifica y suena con Web Audio. Pública, sin cookies (`credentials: 'omit'`); `Authorization` solo con una sesión no
 * anónima. El servidor no guarda ni el texto ni el audio. El `AudioContext` se crea y se reanuda en `preparar()`, dentro
 * del gesto de la persona, así el audio que llega después de la red puede sonar. Con una sesión no anónima envía su token
 * (`TOKEN_SESION_VOZ`, pedido una vez por lectura) para que el límite cuente por persona.
 *
 * El servidor sintetiza de a una y admite 2 peticiones en curso por identidad: nunca hay más de
 * `MAXIMO_AUDIOS_EN_CURSO` (2) a la vez (la frase en curso pasa delante de la precarga de la siguiente) y cada petición
 * lleva hasta `MAXIMO_FRASE_QTPILLO` (160) caracteres. `voz_ocupada` es una espera: reintenta respetando `Retry-After`
 * (≤ 5 s) hasta `REINTENTOS_OCUPADA` veces sin cambiar nada; solo después avisa `qtpillo_ocupada`. Un 422
 * `lectura_demasiado_larga` (las cifras se alargan al normalizarse) parte la frase en dos por el mejor corte,
 * recursivamente hasta `MINIMO_PARTIR`; lo que ni así se puede decir se avisa con `alAvisar('fallo_voz')` y la lectura
 * sigue; un 422 `sin_texto_pronunciable` se salta. Tiene pausa real (`suspend()`/`resume()`), cancela todo lo pendiente
 * con `AbortController` al detener y traduce cada falla a un `AvisoLector`. `GET /v1/voz` (`voz_estado.v1`) se consulta
 * en `preparar()` y se guarda en memoria 5 minutos.
 */
export class MotorQtpillo implements MotorLectura {
  readonly id = 'qtpillo' as const;
  readonly pausaReal = true;
  /** Hay API configurada y `fetch`. */
  readonly configurado: boolean;

  private readonly base: string;
  private contexto: AudioContext | null = null;
  private desbloqueado = false;
  private pausado = false;
  /** Cada frase o corte cambia el turno: lo que llega de una frase anterior se ignora. */
  private turno = 0;
  private fuente: AudioBufferSourceNode | null = null;
  /** Respuesta por `velocidad|texto`. */
  private readonly audios = new Map<string, Promise<RespuestaAudio>>();
  private readonly controladores = new Set<AbortController>();
  /** Peticiones en vuelo y las que esperan turno (la de la frase en curso entra primero). */
  private enCurso = 0;
  private readonly enEspera: { entrar(): void }[] = [];
  private estado: { readonly disponible: boolean; readonly maximo: number; readonly hasta: number } | null = null;
  private consulta: Promise<boolean | null> | null = null;
  /** Token de la lectura en curso (se pide una vez y se olvida al detener). */
  private token: Promise<string | null> | null = null;
  private readonly ahora: () => number;
  private readonly obtenerToken: ObtenerTokenVoz;

  constructor(
    private readonly ventana: VentanaAudio | null,
    baseUrl: string,
    opciones: { readonly ahora?: () => number; readonly token?: ObtenerTokenVoz } = {},
  ) {
    this.base = baseUrl.trim().replace(/\/+$/, '');
    this.configurado = this.base.length > 0 && typeof ventana?.fetch === 'function';
    this.ahora = opciones.ahora ?? (() => Date.now());
    this.obtenerToken = opciones.token ?? (async () => null);
  }

  /** El navegador puede reproducir el audio. */
  get audioSoportado(): boolean {
    return Boolean(this.ventana?.AudioContext ?? this.ventana?.webkitAudioContext);
  }

  /** El navegador cree tener red (`navigator.onLine`). */
  enLinea(): boolean {
    return this.ventana?.navigator?.onLine !== false;
  }

  /** Último `disponible` vigente, o `null` si no se sabe. */
  disponible(): boolean | null {
    return this.estado && this.estado.hasta > this.ahora() ? this.estado.disponible : null;
  }

  /** Caracteres por petición: `MAXIMO_FRASE_QTPILLO`, o menos si la API publica un `max_caracteres` menor. */
  maximoCaracteres(): number {
    return Math.min(MAXIMO_FRASE_QTPILLO, this.estado?.maximo ?? MAXIMO_CARACTERES_VOZ);
  }

  /**
   * Dentro del gesto: crea o reanuda el `AudioContext` y lo desbloquea con un silencio; con `consultar`, pide también el
   * estado de la voz (si no se sabe ya).
   */
  preparar(consultar = true): void {
    if (!this.configurado) return;
    const contexto = this.asegurarContexto();
    if (contexto) {
      if (!this.pausado) this.reanudar(contexto);
      if (!this.desbloqueado) {
        this.desbloqueado = true;
        try {
          const silencio = contexto.createBufferSource();
          silencio.buffer = contexto.createBuffer(1, 1, contexto.sampleRate || 22_050);
          silencio.connect(contexto.destination);
          silencio.start(0);
        } catch {
          /* sin desbloqueo: el reanudar ya cuenta con el gesto */
        }
      }
    }
    if (consultar) void this.consultarEstado();
  }

  /** `GET /v1/voz`: `disponible` (y lo guarda 5 minutos) o `null` si no se pudo saber. */
  consultarEstado(): Promise<boolean | null> {
    if (!this.configurado) return Promise.resolve(null);
    const conocido = this.disponible();
    if (conocido !== null) return Promise.resolve(conocido);
    if (this.consulta) return this.consulta;
    const consulta = this.pedirEstado().finally(() => {
      if (this.consulta === consulta) this.consulta = null;
    });
    this.consulta = consulta;
    return consulta;
  }

  decir(frase: string, velocidad: VelocidadVoz, oyentes: OyentesFrase): void {
    const turno = ++this.turno;
    this.pararFuente();
    const contexto = this.configurado ? this.asegurarContexto() : null;
    if (!contexto) {
      oyentes.alFallar('qtpillo_no_disponible');
      return;
    }
    if (!this.pausado) this.reanudar(contexto);
    const partes = trocear(frase, this.maximoCaracteres());
    void this.sonar(partes, 0, velocidad, oyentes, turno, false);
    this.precargar(partes.slice(1), velocidad);
  }

  /** Pide por adelantado el audio de `frases` (el lector pasa solo la siguiente); espera turno detrás de la frase en curso. */
  precargar(frases: readonly string[], velocidad: VelocidadVoz): void {
    if (!this.configurado || !this.enLinea() || this.disponible() === false) return;
    for (const frase of frases) {
      for (const parte of trocear(frase, this.maximoCaracteres())) this.sintetizar(parte, velocidad, false).catch(() => undefined);
    }
  }

  /** Pausa real: el audio se congela donde va. */
  pausar(): void {
    this.pausado = true;
    this.contexto?.suspend().catch(() => undefined);
  }

  continuar(): void {
    this.pausado = false;
    if (this.contexto) this.reanudar(this.contexto);
  }

  cortar(): void {
    this.turno++;
    this.pararFuente();
  }

  /** Corta, cancela las peticiones y olvida los audios; el `AudioContext` sigue listo para la próxima lectura. */
  detener(): void {
    this.cortar();
    for (const controlador of this.controladores) controlador.abort();
    this.controladores.clear();
    this.audios.clear();
    this.token = null;
    this.pausado = false;
  }

  /** Al terminar una lectura: suspende el `AudioContext` para no retener el audio del equipo. */
  liberar(): void {
    this.detener();
    if (this.contexto?.state === 'running') this.contexto.suspend().catch(() => undefined);
  }

  /** Suena las partes de una frase una tras otra; avisa el inicio con el primer audio que suena. */
  private async sonar(partes: readonly string[], indice: number, velocidad: VelocidadVoz, oyentes: OyentesFrase, turno: number, empezo: boolean): Promise<void> {
    const vigente = (): boolean => turno === this.turno;
    if (!vigente()) return;
    const parte = partes[indice];
    if (parte === undefined) {
      oyentes.alTerminar();
      return;
    }
    let sintesis: Sintesis;
    try {
      sintesis = await this.sintetizar(parte, velocidad, true);
    } catch (e) {
      const tipo = e instanceof FallaVoz ? e.tipo : 'fallo_voz';
      if (vigente() && tipo !== 'detenido') oyentes.alFallar(tipo);
      return;
    }
    if (!vigente()) return;
    if (sintesis.incompleta) oyentes.alAvisar?.('fallo_voz');
    this.tocar(sintesis.audios, 0, oyentes, turno, empezo, (sono) => void this.sonar(partes, indice + 1, velocidad, oyentes, turno, sono));
  }

  /** Toca `audios` en orden; al terminar llama a `despues` con si algo sonó ya en la frase. */
  private tocar(
    audios: readonly AudioBuffer[],
    indice: number,
    oyentes: OyentesFrase,
    turno: number,
    empezo: boolean,
    despues: (empezo: boolean) => void,
  ): void {
    const contexto = this.contexto;
    if (turno !== this.turno || !contexto) return;
    const audio = audios[indice];
    if (!audio) {
      despues(empezo);
      return;
    }
    const fuente = contexto.createBufferSource();
    fuente.buffer = audio;
    fuente.connect(contexto.destination);
    fuente.onended = () => {
      if (turno !== this.turno || this.fuente !== fuente) return;
      this.fuente = null;
      this.tocar(audios, indice + 1, oyentes, turno, true, despues);
    };
    this.fuente = fuente;
    try {
      fuente.start();
    } catch {
      this.fuente = null;
      oyentes.alFallar('fallo_voz');
      return;
    }
    if (!empezo) oyentes.alEmpezar();
  }

  /**
   * Audio de un texto: si la API lo rechaza por largo, lo parte en dos por el mejor corte y pide cada mitad (y así hasta
   * `MINIMO_PARTIR`); lo que ni así se puede decir queda fuera y la síntesis se marca incompleta.
   */
  private async sintetizar(texto: string, velocidad: VelocidadVoz, prioritaria: boolean): Promise<Sintesis> {
    const respuesta = await this.audio(texto, velocidad, prioritaria);
    if (respuesta === 'omitir') return { audios: [], incompleta: false };
    if (respuesta !== 'partir') return { audios: [respuesta], incompleta: false };
    const mitades = partirEnDos(texto);
    if (!mitades) return { audios: [], incompleta: true };
    const primera = await this.sintetizar(mitades[0], velocidad, prioritaria);
    const segunda = await this.sintetizar(mitades[1], velocidad, prioritaria);
    return { audios: [...primera.audios, ...segunda.audios], incompleta: primera.incompleta || segunda.incompleta };
  }

  /** Respuesta de la API para un texto: de la memoria o pedida. Una petición fallida se olvida para poder repetirla. */
  private audio(texto: string, velocidad: VelocidadVoz, prioritaria: boolean): Promise<RespuestaAudio> {
    const clave = `${velocidad}|${texto}`;
    const guardado = this.audios.get(clave);
    if (guardado) return guardado;
    const promesa = this.pedirAudio(texto, velocidad, prioritaria);
    this.audios.set(clave, promesa);
    promesa.catch(() => {
      if (this.audios.get(clave) === promesa) this.audios.delete(clave);
    });
    for (const vieja of this.audios.keys()) {
      if (this.audios.size <= MAXIMO_AUDIOS) break;
      this.audios.delete(vieja);
    }
    return promesa;
  }

  /** Pide el audio; `voz_ocupada` se espera y se reintenta hasta `REINTENTOS_OCUPADA` veces. */
  private async pedirAudio(texto: string, velocidad: VelocidadVoz, prioritaria: boolean): Promise<RespuestaAudio> {
    if (!this.ventana || !this.enLinea()) throw new FallaVoz('qtpillo_sin_conexion');
    const controlador = new AbortController();
    this.controladores.add(controlador);
    try {
      for (let reintentos = 0; ; reintentos++) {
        const resultado = await this.unaPeticion(texto, velocidad, prioritaria, controlador.signal);
        if (typeof resultado !== 'number') return resultado;
        if (reintentos >= REINTENTOS_OCUPADA) throw new FallaVoz('qtpillo_ocupada');
        await this.esperar(resultado * 1000, controlador.signal);
      }
    } finally {
      this.controladores.delete(controlador);
    }
  }

  /**
   * Una petición con su turno (nunca más de `MAXIMO_AUDIOS_EN_CURSO` en vuelo) y su plazo de 15 s. Devuelve la
   * respuesta o, con `voz_ocupada`, los segundos a esperar antes de reintentar.
   */
  private async unaPeticion(texto: string, velocidad: VelocidadVoz, prioritaria: boolean, senal: AbortSignal): Promise<RespuestaAudio | number> {
    const ventana = this.ventana!;
    await this.tomarTurno(prioritaria, senal);
    const controlador = new AbortController();
    const abortar = (): void => controlador.abort();
    senal.addEventListener('abort', abortar, { once: true });
    const plazo = ventana.setTimeout(() => controlador.abort(), ESPERA_AUDIO_MS);
    const cortada = (): FallaVoz => new FallaVoz(senal.aborted ? 'detenido' : 'qtpillo_sin_conexion');
    try {
      const solicitud: VozSolicitudV1 = { version: 1, texto, velocidad };
      const cabeceras: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'audio/wav, application/problem+json' };
      const token = await this.tokenDeLectura();
      if (token) cabeceras['Authorization'] = `Bearer ${token}`;
      let respuesta: Response;
      try {
        respuesta = await ventana.fetch(`${this.base}${RUTA_AUDIO_VOZ}`, {
          method: 'POST',
          headers: cabeceras,
          body: JSON.stringify(solicitud),
          credentials: 'omit',
          cache: 'no-store',
          signal: controlador.signal,
        });
      } catch {
        throw cortada();
      }
      if (!respuesta.ok) {
        const cuerpo = await leerJson(respuesta);
        const code = codigoProblema(cuerpo);
        const reintento = segundosReintento(respuesta.headers.get('Retry-After'));
        const decision = interpretarFallaVoz(respuesta.status, code, reintento, mensajesProblema(cuerpo));
        if (decision.accion === 'reintentar') return decision.esperaS;
        if (decision.accion === 'omitir' || decision.accion === 'partir') return decision.accion;
        if (code === 'voz_no_disponible') this.recordar(false);
        throw new FallaVoz(decision.aviso);
      }
      let datos: ArrayBuffer;
      try {
        datos = await respuesta.arrayBuffer();
      } catch {
        throw cortada();
      }
      const contexto = this.asegurarContexto();
      if (!contexto) throw new FallaVoz('qtpillo_no_disponible');
      try {
        return await decodificar(contexto, datos);
      } catch {
        throw new FallaVoz('fallo_voz');
      }
    } finally {
      ventana.clearTimeout(plazo);
      senal.removeEventListener('abort', abortar);
      this.soltarTurno();
    }
  }

  /** Entra si hay lugar; si no, espera (la frase en curso, delante de las precargas). Abortar la saca de la fila. */
  private tomarTurno(prioritaria: boolean, senal: AbortSignal): Promise<void> {
    if (senal.aborted) return Promise.reject(new FallaVoz('detenido'));
    if (this.enCurso < MAXIMO_AUDIOS_EN_CURSO) {
      this.enCurso++;
      return Promise.resolve();
    }
    return new Promise((resolver, rechazar) => {
      const entrada = {
        entrar: (): void => {
          senal.removeEventListener('abort', alAbortar);
          this.enCurso++;
          resolver();
        },
      };
      const alAbortar = (): void => {
        const posicion = this.enEspera.indexOf(entrada);
        if (posicion >= 0) this.enEspera.splice(posicion, 1);
        rechazar(new FallaVoz('detenido'));
      };
      if (prioritaria) this.enEspera.unshift(entrada);
      else this.enEspera.push(entrada);
      senal.addEventListener('abort', alAbortar, { once: true });
    });
  }

  private soltarTurno(): void {
    this.enCurso = Math.max(0, this.enCurso - 1);
    this.enEspera.shift()?.entrar();
  }

  /** Token de la sesión para esta lectura (una sola consulta; si falla, sin token). */
  private tokenDeLectura(): Promise<string | null> {
    this.token ??= this.obtenerToken().catch(() => null);
    return this.token;
  }

  private async pedirEstado(): Promise<boolean | null> {
    try {
      const respuesta = await this.ventana!.fetch(`${this.base}${RUTA_ESTADO_VOZ}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        credentials: 'omit',
        cache: 'no-store',
        signal: senalConLimite(LIMITE_PETICION_MS),
      });
      if (!respuesta.ok) return null;
      const valor = await leerJson(respuesta);
      if (!esVozEstado(valor)) return null;
      // Un «no disponible» que llegó mientras tanto (503 de un audio) es más reciente: no se pisa.
      if (this.disponible() === null) this.recordar(valor.disponible, valor.max_caracteres);
      return this.disponible();
    } catch {
      return null;
    }
  }

  private recordar(disponible: boolean, maximo = this.estado?.maximo ?? MAXIMO_CARACTERES_VOZ): void {
    this.estado = { disponible, maximo, hasta: this.ahora() + (disponible ? VIGENCIA_ESTADO_VOZ_MS : VIGENCIA_NO_DISPONIBLE_MS) };
  }

  /** Espera `ms` o hasta que `senal` se aborte (entonces rechaza como `detenido`). */
  private esperar(ms: number, senal: AbortSignal): Promise<void> {
    return new Promise((resolver, rechazar) => {
      const alAbortar = (): void => {
        this.ventana?.clearTimeout(plazo);
        rechazar(new FallaVoz('detenido'));
      };
      const plazo = this.ventana?.setTimeout(() => {
        senal.removeEventListener('abort', alAbortar);
        resolver();
      }, ms);
      senal.addEventListener('abort', alAbortar, { once: true });
    });
  }

  private asegurarContexto(): AudioContext | null {
    if (this.contexto && this.contexto.state !== 'closed') return this.contexto;
    const Contexto = this.ventana?.AudioContext ?? this.ventana?.webkitAudioContext;
    if (!Contexto) return null;
    try {
      this.contexto = new Contexto();
    } catch {
      this.contexto = null;
    }
    return this.contexto;
  }

  private reanudar(contexto: AudioContext): void {
    if (contexto.state !== 'running') contexto.resume().catch(() => undefined);
  }

  private pararFuente(): void {
    const fuente = this.fuente;
    this.fuente = null;
    if (!fuente) return;
    fuente.onended = null;
    try {
      fuente.stop();
      fuente.disconnect();
    } catch {
      /* ya había terminado */
    }
  }
}
