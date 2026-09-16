import { DestroyRef, Injectable, InjectionToken, computed, inject, signal } from '@angular/core';

import { SesionService } from '../../../compartido/clientes/sesion.service';
import {
  PUERTO_INGESTA,
  clasificarErrorIngesta,
  esperaTrasLimite,
  type ErrorIngesta,
  type PersistirEntrada,
  type ResultadoIngesta,
} from '../ingesta/puerto-ingesta';
import { ALMACEN_COLA, nombresObjetoDe, type EntradaCola } from './almacen-cola';
import { CODIGO_OTRA_SESION, NOMBRE_CERROJO, purgarVencidasEn, type EjecutorExclusivo } from './retencion-cola';
import { SubidaEvidenciasService } from './subida-evidencias.service';

export { CODIGO_OTRA_SESION, NOMBRE_CERROJO, type EjecutorExclusivo } from './retencion-cola';

let ocupadoSinLocks = false;

/** Web Locks (`ifAvailable`) cuando existen; si no, un cerrojo del módulo (misma pestaña). */
export const ejecutorPorDefecto: EjecutorExclusivo = async (nombre, tarea) => {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (locks?.request) {
    return locks.request(nombre, { ifAvailable: true }, async (lock) => {
      if (!lock) return false;
      await tarea();
      return true;
    });
  }
  if (ocupadoSinLocks) return false;
  ocupadoSinLocks = true;
  try {
    await tarea();
    return true;
  } finally {
    ocupadoSinLocks = false;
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

/** Backoff exponencial acotado: 2 s, 4 s, 8 s… hasta 5 min. */
export function calcularEspera(intentos: number): number {
  return Math.min(ESPERA_MAX_MS, ESPERA_BASE_MS * 2 ** Math.max(0, intentos - 1));
}

/** Pendiente por `limite` (DA-08): espera fija hasta `proximo_intento_en`; ningún disparador la adelanta. */
export function esperaPorLimite(entrada: EntradaCola): boolean {
  return entrada.estado === 'pendiente' && entrada.ultimo_tipo === 'limite';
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
 * Se dispara al iniciar, en `online`, `focus`, `visibilitychange` y con un temporizador de backoff.
 * Nunca hay dos `procesar()` a la vez: se serializan en la instancia y se excluyen entre pestañas
 * con Web Locks. Una entrada de otra sesión se marca, no se descarta sola: la persona puede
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
  private iniciada = false;
  private readonly limpiezas: (() => void)[] = [];

  constructor() {
    if (this.canal) {
      this.canal.onmessage = () => void this.refrescar();
      this.limpiezas.push(() => this.canal?.close());
    }
    inject(DestroyRef).onDestroy(() => {
      if (this.temporizador) clearTimeout(this.temporizador);
      for (const limpiar of this.limpiezas.splice(0)) limpiar();
    });
  }

  /** Engancha los disparadores (una vez por instancia), purga lo vencido y hace un primer intento. */
  iniciar(): void {
    if (this.iniciada) return;
    this.iniciada = true;
    if (typeof window !== 'undefined') {
      const alConectar = () => void this.procesar({ ignorarEspera: true });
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

  /** Tras aceptar un aviso nuevo, las entradas rechazadas por consentimiento vuelven a la cola con él. */
  async reconsentir(avisoLegalId: string, consentimientoHash: string): Promise<number> {
    let n = 0;
    for (const e of await this.almacen.listar()) {
      if (e.ultimo_tipo !== 'consentimiento') continue;
      n++;
      await this.almacen.guardar({
        ...e,
        payload: { ...e.payload, aviso_legal_id: avisoLegalId, consentimiento_hash: consentimientoHash },
        estado: 'pendiente',
        ultimo_codigo: null,
        ultimo_tipo: null,
        ultimo_mensaje: null,
        proximo_intento_en: 0,
      });
    }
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
    if (enviados.length) this.ultimoEnvio.set(enviados);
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
      const resultado = this.ingesta.enviar ? await this.ingesta.enviar(actual, persistir) : await this.subirEIngerir(actual, persistir);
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
        proximo_intento_en: ahora + (limite ? esperaTrasLimite(error, ahora) : calcularEspera(intentos)),
      });
      return error;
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
