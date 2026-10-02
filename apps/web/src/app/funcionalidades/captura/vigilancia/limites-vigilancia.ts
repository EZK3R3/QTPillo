/**
 * Límites de la vigilancia local (CA-captura-local-clip): 3 capturas por sesión y 3 sesiones por día
 * calendario LOCAL del dispositivo (máximo 9 clips/día). Los contadores viven en el almacenamiento del
 * navegador con una clave por día; si no está disponible (modo privado), se cae a memoria volátil y
 * nunca se lanza. Es un límite operativo del MVP anónimo, no una protección contra abuso deliberado:
 * borrar los datos o cambiar el reloj lo reinicia.
 *
 * DA-64 (E1): las claves usan puntos (`qtpillo.vigilancia.v2.sesiones.<fecha>` y `qtpillo.vigilancia.v2.clips.<fecha>`),
 * nunca `:` (el verificador solo reconoce `qtpillo[.-]` y el Centro de privacidad declara ambos patrones). El
 * segmento `v2` versiona el contador para desbloquear los dispositivos que quedaron con los contadores previos
 * (`v1` y las claves legacy con `:`): se ignoran sin migración, así que un valor previo se cuenta como 0 y el
 * cupo del día vuelve a estar disponible.
 */

/** Sesiones de vigilancia que se pueden iniciar por día calendario local. */
export const MAX_SESIONES_DIA = 3;
/** Capturas que se pueden tomar en una sesión antes de que termine. */
export const MAX_CLIPS_SESION = 3;
/** Tope diario de clips (3 sesiones × 3 capturas). */
export const MAX_CLIPS_DIA = MAX_SESIONES_DIA * MAX_CLIPS_SESION;

const CLAVE_PRUEBA = '__vigilancia_sonda__';

/**
 * Subconjunto de `Storage` que usan los contadores; permite doblarlo en las pruebas. `removeItem`, `key` y `length`
 * (opcionales) dejan quitar la sonda y los contadores de otros días: el dispositivo guarda solo el conteo de hoy.
 */
export interface AlmacenVigilancia {
  getItem(clave: string): string | null;
  setItem(clave: string, valor: string): void;
  removeItem?(clave: string): void;
  key?(indice: number): string | null;
  readonly length?: number;
}

/** Contadores por día que se podan: los `v2` de otros días y los `v1`, que ya no se leen. */
const PREFIJOS_DIA = [
  'qtpillo.vigilancia.v2.sesiones.',
  'qtpillo.vigilancia.v2.clips.',
  'qtpillo.vigilancia.sesiones.',
  'qtpillo.vigilancia.clips.',
] as const;

export interface ContadoresVigilancia {
  readonly sesiones: number;
  readonly clips: number;
}

/** Día calendario LOCAL (`YYYY-MM-DD`) de `fecha`, sin pasar por UTC. */
export function claveDia(fecha: Date = new Date()): string {
  const anio = fecha.getFullYear();
  const mes = String(fecha.getMonth() + 1).padStart(2, '0');
  const dia = String(fecha.getDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
}

export function claveSesiones(dia: string = claveDia()): string {
  return `qtpillo.vigilancia.v2.sesiones.${dia}`;
}

export function claveClips(dia: string = claveDia()): string {
  return `qtpillo.vigilancia.v2.clips.${dia}`;
}

/** true si el almacén admite escritura (sonda de una clave ajena a las de vigilancia). */
export function almacenDisponible(almacen: AlmacenVigilancia): boolean {
  try {
    almacen.setItem(CLAVE_PRUEBA, '1');
    almacen.getItem(CLAVE_PRUEBA);
    almacen.removeItem?.(CLAVE_PRUEBA);
    return true;
  } catch {
    return false;
  }
}

const memoria = new Map<string, string>();
const almacenMemoria: AlmacenVigilancia = {
  getItem: (clave) => memoria.get(clave) ?? null,
  setItem: (clave, valor) => {
    memoria.set(clave, valor);
  },
};

/** `localStorage` del navegador o, si no está disponible, un almacén en memoria (degradación silenciosa). */
export function almacenVigilancia(): AlmacenVigilancia {
  try {
    const local = (globalThis as { localStorage?: AlmacenVigilancia }).localStorage;
    if (local && almacenDisponible(local)) return local;
  } catch {
    /* sin acceso al almacenamiento: se usa la memoria */
  }
  return almacenMemoria;
}

function leerNumero(clave: string, almacen: AlmacenVigilancia): number {
  try {
    const valor = Number.parseInt(almacen.getItem(clave) ?? '0', 10);
    return Number.isFinite(valor) && valor > 0 ? valor : 0;
  } catch {
    return 0;
  }
}

function escribir(almacen: AlmacenVigilancia, clave: string, valor: number): void {
  try {
    almacen.setItem(clave, String(valor));
  } catch {
    /* degradación silenciosa: la sesión sigue, el contador queda en memoria */
  }
  quitarOtrosDias(almacen, clave);
}

/** Quita los contadores de vigilancia de días distintos al de `vigente` (cambió la fecha: el de ayer ya no cuenta). */
export function quitarOtrosDias(almacen: AlmacenVigilancia, vigente: string): void {
  const dia = vigente.slice(vigente.lastIndexOf('.') + 1);
  try {
    if (!almacen.removeItem || !almacen.key || typeof almacen.length !== 'number') return;
    const viejas: string[] = [];
    for (let i = 0; i < almacen.length; i++) {
      const clave = almacen.key(i);
      if (clave && PREFIJOS_DIA.some((p) => clave.startsWith(p)) && !clave.endsWith(`.${dia}`)) viejas.push(clave);
    }
    for (const clave of viejas) almacen.removeItem(clave);
  } catch {
    /* sin acceso al almacenamiento: no hay nada que quitar */
  }
}

/** Contadores del día `dia` (por defecto, hoy local). */
export function leerContadores(almacen: AlmacenVigilancia = almacenVigilancia(), dia: string = claveDia()): ContadoresVigilancia {
  return { sesiones: leerNumero(claveSesiones(dia), almacen), clips: leerNumero(claveClips(dia), almacen) };
}

/** true mientras queden sesiones disponibles en el día. */
export function puedeIniciarSesion(almacen: AlmacenVigilancia = almacenVigilancia(), dia: string = claveDia()): boolean {
  return leerContadores(almacen, dia).sesiones < MAX_SESIONES_DIA;
}

/** Suma una sesión al día y devuelve el total. */
export function registrarSesion(almacen: AlmacenVigilancia = almacenVigilancia(), dia: string = claveDia()): number {
  const sesiones = leerContadores(almacen, dia).sesiones + 1;
  escribir(almacen, claveSesiones(dia), sesiones);
  return sesiones;
}

/** Suma `cantidad` clips al día y devuelve el total. */
export function registrarClips(cantidad: number, almacen: AlmacenVigilancia = almacenVigilancia(), dia: string = claveDia()): number {
  const clips = leerContadores(almacen, dia).clips + Math.max(0, cantidad);
  escribir(almacen, claveClips(dia), clips);
  return clips;
}

/** Mensaje humano del tope diario (texto de voz ciudadana). */
export function mensajeLimiteDiario(): string {
  return 'Ya hiciste 3 sesiones hoy. Volvé mañana.';
}
