import { DestroyRef, Injectable, InjectionToken, computed, inject, signal } from '@angular/core';

import { esperaConJitter, type Aleatorio } from '../../../compartido/clientes/red';
import { SesionService } from '../../../compartido/clientes/sesion.service';
import { ALEATORIO_RED } from '../../../compartido/clientes/sondeo';
import { PUERTO_MEDICION } from '../../../compartido/medicion/puerto-medicion';
import {
  PUERTO_INGESTA,
  clasificarErrorIngesta,
  esEvidenciaNoSubida,
  esperaTrasLimite,
  type ErrorIngesta,
  type PersistirEntrada,
  type ResultadoIngesta,
} from '../ingesta/puerto-ingesta';
import { ALMACEN_COLA, nombresObjeto, nombresObjetoDe, type EntradaCola } from './almacen-cola';
import { CODIGO_OTRA_SESION, NOMBRE_CERROJO, purgarVencidasEn, type EjecutorExclusivo } from './retencion-cola';
import { SubidaEvidenciasService } from './subida-evidencias.service';

export { CODIGO_OTRA_SESION, NOMBRE_CERROJO, type EjecutorExclusivo, type OpcionesEjecucion } from './retencion-cola';

/** Tarea que tiene el cerrojo del módulo (navegadores sin Web Locks: solo excluye dentro de la pestaña). */
let enCursoSinLocks: Promise<void> | null = null;

/**
 * Web Locks cuando existen; si no, un cerrojo del módulo (misma pestaña). Sin `esperar` pide el cerrojo con
 * `ifAvailable` y se rinde si está tomado; con `esperar`, hace cola hasta que se libera.
 */
export const ejecutorPorDefecto: EjecutorExclusivo = async (nombre, tarea, opciones = {}) => {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (locks?.request) {
    if (opciones.esperar) {
      return locks.request(nombre, async () => {
        await tarea();
        return true;
      });
    }
    return locks.request(nombre, { ifAvailable: true }, async (lock) => {
      if (!lock) return false;
      await tarea();
      return true;
    });
  }
  while (enCursoSinLocks) {
    if (!opciones.esperar) return false;
    await enCursoSinLocks.catch(() => undefined);
  }
  const enCurso = tarea();
  enCursoSinLocks = enCurso;
  try {
    await enCurso;
    return true;
  } finally {
    enCursoSinLocks = null;
  }
};

export interface CanalCola {
  postMessage(mensaje: unknown): void;
  onmessage: ((evento: MessageEvent) => void) | null;
  close(): void;
}

export const EJECUTOR_EXCLUSIVO = new InjectionToken<EjecutorExclusivo>('EjecutorExclusivo', {
  providedIn: 'root',
  factory: () => ejecutorPorDefecto,
});
/** Crea un canal por instancia para avisar a las demás (pantallas y pestañas) que la cola cambió. */
export const FABRICA_CANAL_COLA = new InjectionToken<(() => CanalCola) | null>('FabricaCanalCola', {
  providedIn: 'root',
  factory: () => (typeof BroadcastChannel === 'undefined' ? null : () => new BroadcastChannel('qtpillo-cola')),
});
export const RELOJ_COLA = new InjectionToken<() => number>('RelojCola', { providedIn: 'root', factory: () => () => Date.now() });

export const MENSAJE_OTRA_SESION = 'Esta captura pertenece a otra sesión';
const ESPERA_BASE_MS = 2_000;
const ESPERA_MAX_MS = 5 * 60_000;
/** Al volver la conexión cada dispositivo espera un azar entre 0 y esto antes de enviar: no llegan todos a la vez. */
export const ESPERA_AL_CONECTAR_MAX_MS = 5_000;

/** Techo del backoff exponencial acotado: 2 s, 4 s, 8 s… hasta 5 min. */
export function calcularEspera(intentos: number): number {
  return Math.min(ESPERA_MAX_MS, ESPERA_BASE_MS * 2 ** Math.max(0, intentos - 1));
}

/** Espera real tras un fallo: «full jitter» sobre `calcularEspera` (azar uniforme entre 0 y el techo). */
export function esperaTrasFallo(intentos: number, aleatorio: Aleatorio = Math.random): number {
  return esperaConJitter(calcularEspera(intentos), aleatorio);
}

/** Pendiente por `limite` (DA-08): espera fija hasta `proximo_intento_en`; ningún disparador la adelanta. */
export function esperaPorLimite(entrada: EntradaCola): boolean {
  return entrada.estado === 'pendiente' && entrada.ultimo_tipo === 'limite';
}

/**
 * La entrada con el consentimiento aceptado (`aviso_legal_id` y `consentimiento_hash` del payload), o `null` si no
 * cambia: es de otra sesión (el consentimiento es personal), se está enviando o ya lleva ese par. Una rechazada por
 * consentimiento vuelve a `pendiente` sin espera; cualquier otra conserva su estado, sus intentos y su espera, y solo
 * cambia el payload. Una rechazada que ya lleva el par aceptado no se toca: reintentarla repetiría el rechazo. Una
 * entrada creada sin la elección de excluir las fotos del entrenamiento (con un aviso que no la ofrecía) toma la del
 * aviso que se acepta ahora si es excluir; una que ya la lleva la conserva.
 */
export function reestampar(entrada: EntradaCola, uid: string, avisoLegalId: string, consentimientoHash: string, excluirFotos = false): EntradaCola | null {
  const { payload } = entrada;
  if (entrada.uid !== uid || entrada.estado === 'enviando') return null;
  if (payload.aviso_legal_id === avisoLegalId && payload.consentimiento_hash === consentimientoHash) return null;
  const eleccion = excluirFotos && payload.excluir_fotos_entrenamiento === undefined ? { excluir_fotos_entrenamiento: true } : {};
  const reestampada: EntradaCola = { ...entrada, payload: { ...payload, aviso_legal_id: avisoLegalId, consentimiento_hash: consentimientoHash, ...eleccion } };
  if (entrada.estado !== 'error' || entrada.ultimo_tipo !== 'consentimiento') return reestampada;
  return { ...reestampada, estado: 'pendiente', ultimo_codigo: null, ultimo_tipo: null, ultimo_mensaje: null, proximo_intento_en: 0 };
}

/**
 * La entrada lista para volver a subir todas sus fotos tras `evidencia_no_subida`: cada original `subido = false`, sin
 * recibos (el adaptador `api` los pide de nuevo con los mismos nombres) y marcada para no repetirlo. Los nombres no
 * cambian: Storage responde «ya existe» a lo que sí estaba, que cuenta como subido.
 */
export function marcarParaResubir(entrada: EntradaCola): EntradaCola {
  return {
    ...entrada,
    blobs: entrada.blobs.map((b) => ({ ...b, subido: false })),
    nombres_objeto: [...nombresObjeto(entrada)],
    recibos: [],
    evidencias_resubidas: true,
  };
}

export interface ResumenProceso {
  /** false si otra ejecución (esta u otra pestaña) tenía el cerrojo. */
  readonly ejecutado: boolean;
  readonly enviados: readonly ResultadoIngesta[];
  readonly errores: readonly { readonly reporte_id: string; readonly error: ErrorIngesta }[];
}

export interface OpcionesProceso {
  /** Ignora el backoff (p. ej. el navegador acaba de recuperar la conexión). No adelanta una espera por `limite`. */
  readonly ignorarEspera?: boolean;
}

export type EntradaNueva = Pick<EntradaCola, 'reporte_id' | 'uid' | 'payload' | 'blobs'>;

/** `ocupada`: otra ejecución (envío, purga) tiene el cerrojo; se puede reintentar en un momento. */
export type ResultadoDescarte = 'descartada' | 'inexistente' | 'ocupada';

/**
 * Cola offline de reportes. El reporte se guarda en el dispositivo ANTES de tocar la red; después
 * `procesar()` sube cada original (saltando los ya subidos), ingiere y borra la entrada al confirmar.
 * Se dispara al iniciar, en `online` (tras un azar de hasta `ESPERA_AL_CONECTAR_MAX_MS`, para que los dispositivos que
 * recuperan la red a la vez no lleguen juntos), `focus`, `visibilitychange` y con un temporizador de backoff con
 * «full jitter» (`esperaTrasFallo`). Cada petición tiene límite de tiempo (`fetchConLimite`, `red.ts`): una colgada
 * falla como red y suelta el cerrojo.
 * Nunca hay dos `procesar()` a la vez: se serializan en la instancia y se excluyen entre pestañas
 * con Web Locks. `reconsentir()` usa el mismo cerrojo y espera a que se libere, así que nunca pisa un
 * envío ni un envío la pisa. Una entrada de otra sesión se marca, no se descarta sola: la persona puede
 * descartarla del dispositivo y, bloqueada más de `PLAZO_RETENCION_DISPOSITIVO_DIAS`, se purga al iniciar.
 * Un rechazo por `limite` (DA-08) deja la entrada `pendiente` hasta `esperaTrasLimite` sin backoff
 * exponencial y sin que `online`, `focus` ni «Reintentar» la adelanten; la cola sigue con las demás.
 */
@Injectable()
export class ColaOfflineService {
  private readonly almacen = inject(ALMACEN_COLA);
  private readonly ingesta = inject(PUERTO_INGESTA);
  private readonly subidor = inject(SubidaEvidenciasService);
  private readonly sesion = inject(SesionService);
  private readonly ejecutor = inject(EJECUTOR_EXCLUSIVO);
  private readonly ahora = inject(RELOJ_COLA);
  private readonly canal = inject(FABRICA_CANAL_COLA)?.() ?? null;
  /** Medición anónima del embudo: cada reporte que la base confirma (solo con permiso de medición). */
  private readonly medicion = inject(PUERTO_MEDICION);
  private readonly aleatorio = inject(ALEATORIO_RED);

  private readonly _entradas = signal<readonly EntradaCola[]>([]);
  /** Entradas del dispositivo (sin los Blobs expuestos a la vista más allá del conteo). */
  readonly entradas = this._entradas.asReadonly();
  readonly pendientes = computed(() => this._entradas().length);
  readonly conError = computed(() => this._entradas().filter((e) => e.estado === 'error'));
  /** Entradas que esperan por `limite` (pendientes, con hora fija de reintento). */
  readonly enEsperaPorLimite = computed(() => this._entradas().filter(esperaPorLimite));
  readonly procesando = signal(false);
  /** Último lote confirmado por la base (para refrescar listas). */
  readonly ultimoEnvio = signal<readonly ResultadoIngesta[]>([]);
  /** Capturas borradas por la purga automática de esta instancia (la UI avisa cuántas). */
  readonly purgadas = signal(0);

  private activo: Promise<ResumenProceso> | null = null;
  private siguiente: Promise<ResumenProceso> | null = null;
  private siguienteIgnoraEspera = false;
  private temporizador: ReturnType<typeof setTimeout> | null = null;
  private temporizadorConexion: ReturnType<typeof setTimeout> | null = null;
  private iniciada = false;
  private readonly limpiezas: (() => void)[] = [];

  constructor() {
    if (this.canal) {
      this.canal.onmessage = () => void this.refrescar();
      this.limpiezas.push(() => this.canal?.close());
    }
    inject(DestroyRef).onDestroy(() => {
      if (this.temporizador) clearTimeout(this.temporizador);
      if (this.temporizadorConexion) clearTimeout(this.temporizadorConexion);
      for (const limpiar of this.limpiezas.splice(0)) limpiar();
    });
  }

  /** Engancha los disparadores (una vez por instancia), purga lo vencido y hace un primer intento. */
  iniciar(): void {
    if (this.iniciada) return;
    this.iniciada = true;
    if (typeof window !== 'undefined') {
      const alConectar = () => {
        if (this.temporizadorConexion) clearTimeout(this.temporizadorConexion);
        this.temporizadorConexion = setTimeout(() => {
          this.temporizadorConexion = null;
          void this.procesar({ ignorarEspera: true });
        }, esperaConJitter(ESPERA_AL_CONECTAR_MAX_MS, this.aleatorio));
      };
      const alVolver = () => void this.procesar();
      const alCambiarVisibilidad = () => {
        if (document.visibilityState === 'visible') void this.procesar();
      };
      window.addEventListener('online', alConectar);
      window.addEventListener('focus', alVolver);
      document.addEventListener('visibilitychange', alCambiarVisibilidad);
      this.limpiezas.push(() => {
        window.removeEventListener('online', alConectar);
        window.removeEventListener('focus', alVolver);
        document.removeEventListener('visibilitychange', alCambiarVisibilidad);
      });
    }
    void this.sesion.listo().then(async () => {
      await this.purgarVencidas();
      await this.procesar();
    });
  }

  /**
   * Borra del dispositivo una captura por decisión de la persona (con confirmación en la UI). Corre
   * con el cerrojo de envíos: nunca borra una entrada que otra ejecución está subiendo.
   */
  async descartar(reporteId: string): Promise<ResultadoDescarte> {
    const estado = { borrada: false, existia: false };
    const ejecutado = await this.ejecutor(NOMBRE_CERROJO, async () => {
      if (!(await this.almacen.obtener(reporteId))) return;
      estado.existia = true;
      await this.almacen.borrar(reporteId);
      estado.borrada = true;
    });
    if (!ejecutado) return 'ocupada';
    if (!estado.borrada) return 'inexistente';
    await this.refrescar();
    this.avisar();
    return 'descartada';
  }

  /**
   * Purga las capturas bloqueadas (de otra sesión o en error definitivo) con más de
   * `PLAZO_RETENCION_DISPOSITIVO_DIAS` y suma cuántas borró a `purgadas`. Nunca toca las pendientes
   * vigentes de la sesión actual. Si otra ejecución tiene el cerrojo, se intenta en el próximo inicio.
   */
  async purgarVencidas(): Promise<number> {
    const n = await purgarVencidasEn(this.almacen, this.sesion.uid(), this.ahora(), this.ejecutor);
    if (n) {
      this.purgadas.update((total) => total + n);
      await this.refrescar();
      this.avisar();
    }
    return n;
  }

  /** Guarda el reporte en el dispositivo con el nombre estable de cada foto (DA-20). No toca la red. */
  async encolar(nueva: EntradaNueva): Promise<void> {
    await this.almacen.guardar({
      ...nueva,
      nombres_objeto: nombresObjetoDe(nueva.payload),
      estado: 'pendiente',
      intentos: 0,
      ultimo_codigo: null,
      ultimo_tipo: null,
      ultimo_mensaje: null,
      proximo_intento_en: 0,
      creado_en: new Date(this.ahora()).toISOString(),
    });
    await this.refrescar();
    this.avisar();
  }

  /**
   * Reestampa con el aviso aceptado cada entrada de la sesión actual que lleve otro (`reestampar`) y devuelve cuántas
   * cambió. Corre con el cerrojo de envíos y espera a que se libere: nunca a la vez que un envío de esta u otra
   * pestaña, así que la entrada que se estaba enviando se reestampa con el estado en que la dejó ese envío (si terminó
   * rechazada por consentimiento, vuelve a `pendiente`).
   */
  async reconsentir(avisoLegalId: string, consentimientoHash: string, excluirFotos = false): Promise<number> {
    let n = 0;
    await this.ejecutor(
      NOMBRE_CERROJO,
      async () => {
        const uid = this.sesion.uid();
        if (!uid) return;
        for (const entrada of await this.almacen.listar()) {
          const reestampada = reestampar(entrada, uid, avisoLegalId, consentimientoHash, excluirFotos);
          if (!reestampada) continue;
          await this.almacen.guardar(reestampada);
          n++;
        }
      },
      { esperar: true },
    );
    if (n) {
      await this.refrescar();
      this.avisar();
    }
    return n;
  }

  async refrescar(): Promise<void> {
    this._entradas.set(await this.almacen.listar());
  }

  /** Serializa las llamadas: si hay una en curso, se agenda UNA sola más para cuando termine. */
  procesar(opciones: OpcionesProceso = {}): Promise<ResumenProceso> {
    if (!this.activo) {
      this.activo = this.ejecutar(opciones).finally(() => {
        this.activo = null;
      });
      return this.activo;
    }
    this.siguienteIgnoraEspera ||= !!opciones.ignorarEspera;
    this.siguiente ??= this.activo.then(() => {
      const ignorarEspera = this.siguienteIgnoraEspera;
      this.siguiente = null;
      this.siguienteIgnoraEspera = false;
      return this.procesar({ ignorarEspera });
    });
    return this.siguiente;
  }

  private async ejecutar(opciones: OpcionesProceso): Promise<ResumenProceso> {
    const enviados: ResultadoIngesta[] = [];
    const errores: { reporte_id: string; error: ErrorIngesta }[] = [];
    this.procesando.set(true);
    let ejecutado = false;
    try {
      ejecutado = await this.ejecutor(NOMBRE_CERROJO, async () => {
        await this.recorrer(opciones, enviados, errores);
      });
    } finally {
      this.procesando.set(false);
      await this.refrescar();
      this.programarReintento();
    }
    if (enviados.length) {
      this.ultimoEnvio.set(enviados);
      // El embudo cuenta visitas: un paso por visita basta aunque se confirmen varios reportes.
      this.medicion.registrar({ tipo: 'captura', paso: 'envio_confirmado' });
    }
    if (ejecutado) this.avisar();
    return { ejecutado, enviados, errores };
  }

  private async recorrer(
    opciones: OpcionesProceso,
    enviados: ResultadoIngesta[],
    errores: { reporte_id: string; error: ErrorIngesta }[],
  ): Promise<void> {
    const uid = this.sesion.uid();
    if (!uid) return;
    for (let entrada of await this.almacen.listar()) {
      if (entrada.uid !== uid) {
        if (entrada.ultimo_codigo !== CODIGO_OTRA_SESION) {
          await this.almacen.guardar({
            ...entrada,
            estado: 'error',
            ultimo_codigo: CODIGO_OTRA_SESION,
            ultimo_tipo: null,
            ultimo_mensaje: MENSAJE_OTRA_SESION,
          });
        }
        continue;
      }
      if (entrada.ultimo_codigo === CODIGO_OTRA_SESION) {
        entrada = { ...entrada, estado: 'pendiente', ultimo_codigo: null, ultimo_mensaje: null, proximo_intento_en: 0 };
      }
      if (entrada.estado === 'error') continue;
      // La espera por `limite` la fijó el servidor: ni `online` ni «Reintentar» la adelantan.
      const enEspera = entrada.proximo_intento_en > this.ahora();
      if (enEspera && (esperaPorLimite(entrada) || !opciones.ignorarEspera)) continue;

      const error = await this.enviar(entrada, enviados);
      if (error) {
        errores.push({ reporte_id: entrada.reporte_id, error });
        if (error.tipo === 'red') return;
      }
    }
  }

  /**
   * Envía una entrada. Cada avance (foto subida, recibo, nombre nuevo) vuelve por `persistir` y queda en el
   * dispositivo ANTES del siguiente paso de red; el estado de error se escribe sobre ese último avance.
   */
  private async enviar(entrada: EntradaCola, enviados: ResultadoIngesta[]): Promise<ErrorIngesta | null> {
    let actual: EntradaCola = { ...entrada, estado: 'enviando' };
    await this.almacen.guardar(actual);
    const persistir: PersistirEntrada = async (avance) => {
      actual = { ...avance, estado: 'enviando' };
      await this.almacen.guardar(actual);
    };
    try {
      const resultado = await this.transportar(actual, persistir);
      await this.almacen.borrar(actual.reporte_id);
      enviados.push(resultado);
      return null;
    } catch (e) {
      const error = clasificarErrorIngesta(e);
      const intentos = actual.intentos + 1;
      const ahora = this.ahora();
      const limite = error.tipo === 'limite';
      await this.almacen.guardar({
        ...actual,
        estado: error.reintentable || limite ? 'pendiente' : 'error',
        intentos,
        ultimo_codigo: error.codigo,
        ultimo_tipo: error.tipo,
        ultimo_mensaje: error.mensajeHumano,
        proximo_intento_en: ahora + (limite ? esperaTrasLimite(error, ahora) : esperaTrasFallo(intentos, this.aleatorio)),
      });
      return error;
    }
  }

  /**
   * Sube lo que falte e ingiere con el adaptador. Si la base responde `evidencia_no_subida` (una foto citada no está en
   * Storage) y la entrada no lo vivió antes, marca todas las fotos para volver a subirlas (`marcarParaResubir`, guardado
   * antes de la red) y repite una sola vez; un segundo rechazo igual sale como error visible (`ING-VAL-EVIDENCIA`).
   */
  private async transportar(entrada: EntradaCola, persistir: PersistirEntrada): Promise<ResultadoIngesta> {
    let actual = entrada;
    const guardar: PersistirEntrada = async (avance) => {
      actual = avance;
      await persistir(avance);
    };
    try {
      return this.ingesta.enviar ? await this.ingesta.enviar(actual, guardar) : await this.subirEIngerir(actual, guardar);
    } catch (e) {
      if (!esEvidenciaNoSubida(clasificarErrorIngesta(e)) || actual.evidencias_resubidas) throw e;
      actual = marcarParaResubir(actual);
      await persistir(actual);
      return this.ingesta.enviar ? await this.ingesta.enviar(actual, persistir) : await this.subirEIngerir(actual, persistir);
    }
  }

  /** Camino sin transporte propio (`rpc`): sube directo a Storage cada original que falte y después ingiere el payload. */
  private async subirEIngerir(entrada: EntradaCola, persistir: PersistirEntrada): Promise<ResultadoIngesta> {
    let actual = entrada;
    for (let i = 0; i < actual.blobs.length; i++) {
      const b = actual.blobs[i];
      if (!b || b.subido) continue;
      await this.subidor.subir(b.ruta_storage, b.blob, b.mime);
      actual = { ...actual, blobs: actual.blobs.map((x, j) => (j === i ? { ...x, subido: true } : x)) };
      await persistir(actual);
    }
    return this.ingesta.ingerir(actual.payload);
  }

  private programarReintento(): void {
    if (this.temporizador) clearTimeout(this.temporizador);
    this.temporizador = null;
    const uid = this.sesion.uid();
    const proximos = this._entradas()
      .filter((e) => e.estado !== 'error' && e.uid === uid)
      .map((e) => e.proximo_intento_en);
    if (!proximos.length || !this.iniciada) return;
    const espera = Math.max(250, Math.min(...proximos) - this.ahora());
    this.temporizador = setTimeout(() => void this.procesar(), Math.min(espera, ESPERA_MAX_MS));
  }

  private avisar(): void {
    try {
      this.canal?.postMessage('cambio');
    } catch {
      /* canal cerrado: no hay a quién avisar */
    }
  }
}
