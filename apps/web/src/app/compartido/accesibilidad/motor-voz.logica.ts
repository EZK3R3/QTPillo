/**
 * Lógica pura de los motores de la lectura en voz alta (DA-74, DA-75): qué motor lee según la preferencia y lo que se
 * sabe del equipo y de la red, cómo se responde a una falla (respaldo entre motores) y cómo se interpretan las
 * respuestas de la voz de QTPillo (`GET /v1/voz`, `POST /v1/voz/audio`). Sin DOM ni red: los motores y el servicio lo
 * orquestan.
 */

import type { VozEstadoV1 } from '@contratos/generated/ts/voz_estado.v1';

import type { MotorVoz, VelocidadVoz } from './accesibilidad.logica';

/**
 * Qué hace el lector: `preparando` (eligiendo motor o esperando el primer audio), `leyendo`, `en_pausa`; y por qué no
 * lee: `sin_voz` (no hay voz en español con qué leer), `no_disponible` (el navegador no sabe hablar o la voz de QTPillo
 * no existe en este despliegue) y `error` (una falla que ningún respaldo pudo cubrir). `aviso` dice el detalle.
 */
export type EstadoLector = 'inactivo' | 'preparando' | 'leyendo' | 'en_pausa' | 'sin_voz' | 'no_disponible' | 'error';

/** `pagina` (Escuchar esta página: barra, resaltado y medición), `seleccion` (texto seleccionado: barra) y `texto` (asistente, muestra: nada). */
export type ModoLectura = 'pagina' | 'seleccion' | 'texto';

/** El motor que suena: la síntesis del navegador o la voz de QTPillo (API). */
export type MotorActivo = 'dispositivo' | 'qtpillo';

/**
 * Detalle para la persona: por qué no se puede leer o qué cambió a mitad de la lectura.
 * - `sin_voz_dispositivo`: el equipo no tiene una voz en español; `sin_sintesis`: el navegador no lee en voz alta.
 * - `qtpillo_sin_conexion`: sin red o sin respuesta del servidor; `qtpillo_no_disponible`: la voz de QTPillo no existe en
 *   este despliegue o no está lista; `qtpillo_ocupada`: está atendiendo a muchas personas (503 tras un reintento);
 *   `qtpillo_limite`: se alcanzó el límite de lecturas por un rato (429).
 * - `fallo_voz`: la voz empezó a fallar (error o no arrancó a tiempo).
 * - `cambio_a_qtpillo` / `cambio_a_dispositivo`: seguimos con el otro motor (en automática).
 */
export type AvisoLector =
  | 'sin_voz_dispositivo'
  | 'sin_sintesis'
  | 'qtpillo_sin_conexion'
  | 'qtpillo_no_disponible'
  | 'qtpillo_ocupada'
  | 'qtpillo_limite'
  | 'fallo_voz'
  | 'cambio_a_qtpillo'
  | 'cambio_a_dispositivo';

/** Lo que un motor avisa de la frase que se le pidió; ninguno se llama después de `cortar()` o `detener()`. */
export interface OyentesFrase {
  /** El audio de la frase empezó a sonar. */
  alEmpezar(): void;
  /** La frase terminó (o no tenía nada que decir). */
  alTerminar(): void;
  /** La frase no se pudo decir; el lector decide el respaldo. */
  alFallar(aviso: AvisoLector): void;
  /** Aviso sin cortar la lectura (una parte de la frase no se pudo decir y se siguió con el resto). */
  alAvisar?(aviso: AvisoLector): void;
}

/** Contrato común de los motores. */
export interface MotorLectura {
  readonly id: MotorActivo;
  /** true si `pausar()`/`continuar()` detienen y retoman el audio en el punto exacto. */
  readonly pausaReal: boolean;
  /** Síncrono y dentro del gesto de la persona: desbloquea el audio del navegador. */
  preparar(): void;
  /** Dice una frase; empieza sin esperas previas cuando puede (el gesto de la persona sigue vigente). */
  decir(frase: string, velocidad: VelocidadVoz, oyentes: OyentesFrase): void;
  /** Adelanta el trabajo de las frases que siguen. */
  precargar(frases: readonly string[], velocidad: VelocidadVoz): void;
  pausar(): void;
  continuar(): void;
  /** Corta la frase en curso; sus oyentes ya no se llaman. */
  cortar(): void;
  /** Corta todo, cancela lo pendiente y suelta el audio. */
  detener(): void;
}

// ---------------------------------------------------------------------------------------------
// Elección del motor
// ---------------------------------------------------------------------------------------------

/** Lo que se sabe en el momento de elegir. */
export interface SituacionMotores {
  readonly preferencia: MotorVoz;
  readonly dispositivo: {
    /** El navegador tiene `speechSynthesis`. */
    readonly sintesis: boolean;
    /** Hay una voz local en español (`elegirVoz`). */
    readonly voz: boolean;
    /** La lista de voces ya llegó (en Chrome llega vacía hasta `voiceschanged`). */
    readonly vocesCargadas: boolean;
    /** Chrome para Android anuncia idiomas y no voces instaladas: su voz local no es fiable. */
    readonly esAndroid: boolean;
  };
  readonly qtpillo: {
    /** Hay `PUBLIC_API_URL`. */
    readonly configurado: boolean;
    /** El navegador puede reproducir el audio (`AudioContext`). */
    readonly audio: boolean;
    readonly enLinea: boolean;
    /** Último `voz_estado.v1.disponible` conocido; `null` = aún no se sabe. */
    readonly disponible: boolean | null;
  };
  /** Motores que ya fallaron en esta lectura. */
  readonly fallidos: ReadonlySet<MotorActivo>;
  /** Aviso de la última falla de esta lectura. */
  readonly ultimoAviso: AvisoLector | null;
  /** Ya se esperó una vez a que llegaran las voces. */
  readonly vocesEsperadas: boolean;
}

/** Resultado: leer con un motor (y con qué aviso), esperar las voces un momento o no poder leer. */
export type EleccionMotor =
  | { readonly tipo: 'motor'; readonly motor: MotorActivo; readonly aviso: AvisoLector | null }
  | { readonly tipo: 'esperar_voces' }
  | { readonly tipo: 'falla'; readonly estado: EstadoLector; readonly aviso: AvisoLector };

const motor = (m: MotorActivo, aviso: AvisoLector | null = null): EleccionMotor => ({ tipo: 'motor', motor: m, aviso });
const falla = (estado: EstadoLector, aviso: AvisoLector): EleccionMotor => ({ tipo: 'falla', estado, aviso });
const ESPERAR: EleccionMotor = { tipo: 'esperar_voces' };

/**
 * Elige el motor (DA-75):
 * - `dispositivo`: solo la voz local en español; sin ella, `sin_voz`/`no_disponible` y nunca QTPillo.
 * - `qtpillo`: solo la voz de QTPillo; sin API, sin `AudioContext` o `disponible: false`, `no_disponible`.
 * - `automatica`: la voz del dispositivo si es fiable (voz local es-* y no es Android); si no, la de QTPillo si hay API,
 *   red y no se sabe que esté caída; si no, la del dispositivo aunque no sea fiable. Un motor que falló en esta lectura
 *   no se vuelve a elegir, y el cambio se avisa (`cambio_a_*`).
 * Si la lista de voces aún no llegó y la decisión depende de ella, pide esperarla una vez.
 */
export function elegirMotor(s: SituacionMotores): EleccionMotor {
  const { dispositivo: d, qtpillo: q, fallidos } = s;
  const puedeEsperar = d.sintesis && !d.vocesCargadas && !s.vocesEsperadas;
  const dispositivo = d.sintesis && d.voz && !fallidos.has('dispositivo');
  const qtpilloExiste = q.configurado && q.audio && q.disponible !== false;
  const qtpillo = qtpilloExiste && q.enLinea && !fallidos.has('qtpillo');
  const motivoQtpillo: AvisoLector = !qtpilloExiste
    ? 'qtpillo_no_disponible'
    : fallidos.has('qtpillo')
      ? (s.ultimoAviso ?? 'fallo_voz')
      : 'qtpillo_sin_conexion';

  if (s.preferencia === 'dispositivo') {
    if (dispositivo) return motor('dispositivo');
    if (puedeEsperar) return ESPERAR;
    if (!d.sintesis) return falla('no_disponible', 'sin_sintesis');
    return d.voz ? falla('error', 'fallo_voz') : falla('sin_voz', 'sin_voz_dispositivo');
  }

  if (s.preferencia === 'qtpillo') {
    if (qtpillo) return motor('qtpillo');
    return qtpilloExiste ? falla('error', motivoQtpillo) : falla('no_disponible', 'qtpillo_no_disponible');
  }

  if (dispositivo && !d.esAndroid) return motor('dispositivo', fallidos.has('qtpillo') ? 'cambio_a_dispositivo' : null);
  if (puedeEsperar && !d.esAndroid) return ESPERAR;
  if (qtpillo) return motor('qtpillo', fallidos.has('dispositivo') ? 'cambio_a_qtpillo' : null);
  if (dispositivo) return motor('dispositivo', q.configurado ? 'cambio_a_dispositivo' : null);
  if (puedeEsperar) return ESPERAR;
  if (fallidos.size) return falla('error', s.ultimoAviso ?? 'fallo_voz');
  const estado: EstadoLector = d.sintesis ? 'sin_voz' : 'no_disponible';
  if (q.configurado) return falla(estado, motivoQtpillo);
  return falla(estado, d.sintesis ? 'sin_voz_dispositivo' : 'sin_sintesis');
}

// ---------------------------------------------------------------------------------------------
// Voz de QTPillo (API)
// ---------------------------------------------------------------------------------------------

/** Rutas de la API de voz. `ngsw-bypass`: el service worker no intermedia (abortar corta la conexión de verdad). */
export const RUTA_ESTADO_VOZ = '/v1/voz?ngsw-bypass=1';
export const RUTA_AUDIO_VOZ = '/v1/voz/audio?ngsw-bypass=1';

/** Vigencia en memoria de un `voz_estado.v1` recibido. */
export const VIGENCIA_ESTADO_VOZ_MS = 5 * 60_000;

/** `voz_ocupada` es una espera: se reintenta si el servidor pide esperar como mucho esto (la API manda 2 s)… */
export const ESPERA_MAXIMA_REINTENTO_S = 5;
/** …hasta esta cantidad de veces por frase; después, `qtpillo_ocupada` y el respaldo. */
export const REINTENTOS_OCUPADA = 3;
/** Espera si `voz_ocupada` llega sin `Retry-After`. */
export const ESPERA_OCUPADA_POR_DEFECTO_S = 2;
/** Peticiones de audio a la vez por lector: la frase en curso y una precarga (la API admite 2 por identidad). */
export const MAXIMO_AUDIOS_EN_CURSO = 2;
/** Largo de cada petición a la voz de QTPillo (la del dispositivo sigue en `MAXIMO_FRASE`). */
export const MAXIMO_FRASE_QTPILLO = 160;
/** Motivos de `errores[].mensaje` en un 422 `contrato_invalido` de la voz. */
export const MOTIVO_LECTURA_LARGA = 'lectura_demasiado_larga';
export const MOTIVO_SIN_TEXTO = 'sin_texto_pronunciable';

const VELOCIDADES_CONTRATO: readonly unknown[] = [0.75, 1, 1.25];

/** Fallo cerrado: solo un objeto con exactamente las claves de `voz_estado.v1` y valores dentro del contrato. */
export function esVozEstado(valor: unknown): valor is VozEstadoV1 {
  if (typeof valor !== 'object' || valor === null || Array.isArray(valor)) return false;
  const v = valor as Record<string, unknown>;
  const claves = Object.keys(v).sort().join(',');
  if (claves !== 'disponible,idioma,max_caracteres,velocidades,version,voz') return false;
  return (
    v['version'] === 1 &&
    typeof v['disponible'] === 'boolean' &&
    typeof v['voz'] === 'string' &&
    typeof v['idioma'] === 'string' &&
    Number.isInteger(v['max_caracteres']) &&
    (v['max_caracteres'] as number) >= 1 &&
    (v['max_caracteres'] as number) <= 1000 &&
    Array.isArray(v['velocidades']) &&
    v['velocidades'].length >= 1 &&
    v['velocidades'].every((x) => VELOCIDADES_CONTRATO.includes(x))
  );
}

/** Segundos de `Retry-After` (solo la forma entera); `null` si falta o no se entiende. */
export function segundosReintento(cabecera: string | null): number | null {
  if (cabecera === null || !/^\s*\d{1,6}\s*$/.test(cabecera)) return null;
  return Number(cabecera.trim());
}

/** Qué hacer con una respuesta no exitosa de la voz. */
export type AccionFallaVoz =
  | { readonly accion: 'reintentar'; readonly esperaS: number }
  | { readonly accion: 'omitir' }
  | { readonly accion: 'partir' }
  | { readonly accion: 'fallar'; readonly aviso: AvisoLector };

/**
 * Qué hacer con una respuesta no exitosa de `POST /v1/voz/audio` (`problem+json` con `code` y `errores[].mensaje`):
 * - `reintentar`: 503 `voz_ocupada` (servidor o identidad al máximo) con `Retry-After` de hasta 5 s, o sin él (2 s): es
 *   una espera, no una falla; el motor reintenta hasta `REINTENTOS_OCUPADA` veces;
 * - `partir`: 422 `lectura_demasiado_larga` (la frase normalizada se alarga, p. ej. con cifras) o 413: se pide en dos mitades;
 * - `omitir`: 422 `sin_texto_pronunciable`: la frase se salta y la lectura sigue;
 * - un aviso: 429 → `qtpillo_limite`; `voz_ocupada` con una espera mayor → `qtpillo_ocupada`; otro 503, 404 o 5xx →
 *   `qtpillo_no_disponible`; otro 422 y lo demás → `fallo_voz`.
 */
export function interpretarFallaVoz(status: number, code: string | null, reintentoEnS: number | null, mensajes: readonly string[] = []): AccionFallaVoz {
  if (status === 429) return { accion: 'fallar', aviso: 'qtpillo_limite' };
  if (status === 413 || (status === 422 && mensajes.includes(MOTIVO_LECTURA_LARGA))) return { accion: 'partir' };
  if (status === 422 && mensajes.includes(MOTIVO_SIN_TEXTO)) return { accion: 'omitir' };
  if (status === 503 && code === 'voz_ocupada') {
    const esperaS = reintentoEnS ?? ESPERA_OCUPADA_POR_DEFECTO_S;
    return esperaS <= ESPERA_MAXIMA_REINTENTO_S ? { accion: 'reintentar', esperaS } : { accion: 'fallar', aviso: 'qtpillo_ocupada' };
  }
  if (status === 404 || status >= 500) return { accion: 'fallar', aviso: 'qtpillo_no_disponible' };
  return { accion: 'fallar', aviso: 'fallo_voz' };
}

/** `errores[].mensaje` de un cuerpo `problem+json` ya leído (vacío si no hay). */
export function mensajesProblema(cuerpo: unknown): string[] {
  const errores = typeof cuerpo === 'object' && cuerpo !== null ? (cuerpo as { errores?: unknown }).errores : undefined;
  if (!Array.isArray(errores)) return [];
  return errores.flatMap((e: unknown) => {
    const mensaje = typeof e === 'object' && e !== null ? (e as { mensaje?: unknown }).mensaje : undefined;
    return typeof mensaje === 'string' ? [mensaje] : [];
  });
}

/** `code` de un cuerpo `problem+json` ya leído, o `null`. */
export function codigoProblema(cuerpo: unknown): string | null {
  const code = typeof cuerpo === 'object' && cuerpo !== null ? (cuerpo as { code?: unknown }).code : undefined;
  return typeof code === 'string' ? code : null;
}
