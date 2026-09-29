import type { PreferenciaTema } from '../tema/tema.service';
import type {
  CambioPreferencias,
  MotorVoz,
  PreferenciasAccesibilidad,
  TamanoTexto,
  VelocidadVoz,
} from './accesibilidad.logica';
import { TECLAS_ATAJOS } from './atajos-lector.logica';

/**
 * Textos y opciones del panel «Ajustes de accesibilidad» (los usan el panel y el asistente, que llegan diferidos). Voz de
 * diseno-marca §13: segunda persona, sin jerga y sin signos de admiración; sin porcentajes ni vocabulario del análisis.
 */

export interface Opcion<T> {
  readonly valor: T;
  readonly etiqueta: string;
  /** Sufijo ASCII del `data-testid` cuando el valor no sirve como tal. */
  readonly id?: string;
}

export const OPCIONES_TEXTO: readonly Opcion<TamanoTexto>[] = [
  { valor: 'normal', etiqueta: 'Normal' },
  { valor: 'grande', etiqueta: 'Grande' },
  { valor: 'muy_grande', etiqueta: 'Muy grande' },
  { valor: 'maximo', etiqueta: 'Máximo' },
];

export const OPCIONES_VELOCIDAD: readonly Opcion<VelocidadVoz>[] = [
  { valor: 0.75, etiqueta: 'Lenta', id: 'lenta' },
  { valor: 1, etiqueta: 'Normal', id: 'normal' },
  { valor: 1.25, etiqueta: 'Rápida', id: 'rapida' },
];

/** Voz que lee (DA-75), con su ayuda: dice con honestidad qué sale del equipo y qué no. */
export interface OpcionMotor extends Opcion<MotorVoz> {
  readonly ayuda: string;
  /** Frase del anuncio al elegirla. */
  readonly anuncio: string;
}

export const OPCIONES_MOTOR: readonly OpcionMotor[] = [
  {
    valor: 'automatica',
    etiqueta: 'Automática',
    ayuda: 'Usa la voz de tu dispositivo si tiene una en español que funcione bien y, si no, la de QTPillo. Con la de QTPillo, el texto va a nuestro servidor.',
    anuncio: 'Voz automática.',
  },
  {
    valor: 'dispositivo',
    etiqueta: 'La de tu dispositivo',
    ayuda: 'Usa las voces instaladas en tu equipo. El texto no sale de él.',
    anuncio: 'Voz de tu dispositivo.',
  },
  {
    valor: 'qtpillo',
    etiqueta: 'La de QTPillo',
    ayuda: 'Nuestro servidor convierte el texto en voz en el momento. No guardamos ni el texto ni el audio. Necesita internet.',
    anuncio: 'Voz de QTPillo.',
  },
];

export const OPCIONES_TEMA: readonly Opcion<PreferenciaTema>[] = [
  { valor: 'sistema', etiqueta: 'Como mi dispositivo' },
  { valor: 'claro', etiqueta: 'Claro' },
  { valor: 'oscuro', etiqueta: 'Oscuro' },
];

/** Casilla del panel: lee si su ajuste está activo y dice qué cambio pide al marcarla o desmarcarla. */
export interface Interruptor {
  readonly id: 'contraste' | 'espaciado' | 'enlaces' | 'movimiento' | 'lectura-facil';
  readonly etiqueta: string;
  readonly ayuda: string;
  readonly activo: (p: PreferenciasAccesibilidad) => boolean;
  readonly cambio: (activo: boolean) => CambioPreferencias;
}

export const INTERRUPTORES: readonly Interruptor[] = [
  {
    id: 'contraste',
    etiqueta: 'Contraste alto',
    ayuda: 'Más diferencia entre el texto y el fondo, enlaces subrayados y bordes más gruesos.',
    activo: (p) => p.contraste === 'alto',
    cambio: (activo) => ({ contraste: activo ? 'alto' : 'normal' }),
  },
  {
    id: 'espaciado',
    etiqueta: 'Espaciado de lectura',
    ayuda: 'Más espacio entre líneas, palabras y letras.',
    activo: (p) => p.espaciado === 'amplio',
    cambio: (activo) => ({ espaciado: activo ? 'amplio' : 'normal' }),
  },
  {
    id: 'enlaces',
    etiqueta: 'Subrayar enlaces',
    ayuda: 'Todos los enlaces se ven subrayados.',
    activo: (p) => p.enlaces === 'subrayados',
    cambio: (activo) => ({ enlaces: activo ? 'subrayados' : 'normal' }),
  },
  {
    id: 'movimiento',
    etiqueta: 'Reducir movimiento',
    ayuda: 'Quita las animaciones aunque tu dispositivo no lo pida.',
    activo: (p) => p.movimiento === 'reducido',
    cambio: (activo) => ({ movimiento: activo ? 'reducido' : 'sistema' }),
  },
  {
    id: 'lectura-facil',
    etiqueta: 'Lectura fácil',
    ayuda: 'Los documentos empiezan por «Lo esencial» y «Cómo funciona» muestra su versión breve.',
    activo: (p) => p.lectura_facil,
    cambio: (activo) => ({ lectura_facil: activo }),
  },
];

const etiquetaDe = <T>(opciones: readonly Opcion<T>[], valor: T): string =>
  (opciones.find((o) => o.valor === valor)?.etiqueta ?? String(valor)).toLowerCase();

/** Frase que anuncia el lector de pantalla tras un cambio (vacía si nada cambió). */
export function anuncioCambio(anterior: PreferenciasAccesibilidad, nueva: PreferenciasAccesibilidad): string {
  const frases: string[] = [];
  if (anterior.texto !== nueva.texto) frases.push(`Tamaño del texto: ${etiquetaDe(OPCIONES_TEXTO, nueva.texto)}.`);
  if (anterior.contraste !== nueva.contraste) frases.push(nueva.contraste === 'alto' ? 'Contraste alto activado.' : 'Contraste alto desactivado.');
  if (anterior.espaciado !== nueva.espaciado) frases.push(nueva.espaciado === 'amplio' ? 'Espaciado de lectura activado.' : 'Espaciado de lectura desactivado.');
  if (anterior.enlaces !== nueva.enlaces) frases.push(nueva.enlaces === 'subrayados' ? 'Enlaces subrayados.' : 'Enlaces sin subrayar.');
  if (anterior.movimiento !== nueva.movimiento) {
    frases.push(nueva.movimiento === 'reducido' ? 'Movimiento reducido.' : 'El movimiento sigue la configuración de tu dispositivo.');
  }
  if (anterior.lectura_facil !== nueva.lectura_facil) frases.push(nueva.lectura_facil ? 'Lectura fácil activada.' : 'Lectura fácil desactivada.');
  if (anterior.voz.motor !== nueva.voz.motor) frases.push(OPCIONES_MOTOR.find((o) => o.valor === nueva.voz.motor)?.anuncio ?? 'Cambiamos la voz.');
  if (anterior.voz.velocidad !== nueva.voz.velocidad) frases.push(`Velocidad de la voz: ${etiquetaDe(OPCIONES_VELOCIDAD, nueva.voz.velocidad)}.`);
  if (anterior.voz.leer_seleccion !== nueva.voz.leer_seleccion) {
    frases.push(nueva.voz.leer_seleccion ? 'Lectura de lo que selecciones activada.' : 'Lectura de lo que selecciones desactivada.');
  }
  return frases.join(' ');
}

/** Frase del cambio de tema. */
export function anuncioTema(tema: PreferenciaTema): string {
  return tema === 'sistema' ? 'Tema: como tu dispositivo.' : `Tema ${tema}.`;
}

export const ANUNCIO_RESTABLECIDO = 'Restablecimos los ajustes iniciales.';

export const AYUDA_LECTOR = 'QTPillo lee en voz alta todo el texto de la página, en orden, con la voz que elijas.';

/** Atajos de la lectura en voz alta, bajo «Escuchar esta página». */
export const AYUDA_ATAJOS_LECTOR = `Con el teclado, en cualquier pantalla: ${TECLAS_ATAJOS.leer} escucha lo que selecciones o, si no hay nada seleccionado, la página; ${TECLAS_ATAJOS.pausar} pausa o continúa, y ${TECLAS_ATAJOS.detener} detiene. En Mac, usa Opción en lugar de Alt.`;

/** Ayuda de la casilla «Leer lo que selecciones». */
export const AYUDA_SELECCION =
  'Selecciona un texto con el dedo, el ratón o el teclado y QTPillo lo lee en voz alta. No lee lo que escribes en los campos de un formulario.';

const LECTOR_DE_PANTALLA = 'usa el lector de pantalla de tu teléfono: TalkBack en Android o VoiceOver en iPhone';

/** Lo que dice el panel por cada aviso del lector (DA-75): el porqué y qué puedes hacer. */
const MENSAJES_AVISO: Readonly<Record<string, string>> = {
  sin_voz_dispositivo: `Tu dispositivo no tiene una voz en español que funcione sin internet. Elige la voz de QTPillo o ${LECTOR_DE_PANTALLA}.`,
  sin_sintesis: `Tu navegador no puede leer en voz alta con la voz de tu dispositivo. Elige la voz de QTPillo o ${LECTOR_DE_PANTALLA}.`,
  qtpillo_sin_conexion: 'La voz de QTPillo necesita internet y no hay conexión. Revisa tu conexión o elige la voz de tu dispositivo.',
  qtpillo_no_disponible: 'La voz de QTPillo no está disponible en este momento. Elige la voz de tu dispositivo o intenta más tarde.',
  qtpillo_ocupada: 'La voz de QTPillo está atendiendo a muchas personas. Intenta de nuevo en un momento o elige la voz de tu dispositivo.',
  qtpillo_limite: 'Usaste la voz de QTPillo muchas veces seguidas. Intenta de nuevo en un momento o elige la voz de tu dispositivo.',
  fallo_voz: 'La voz dejó de responder. Intenta de nuevo o elige otra voz.',
  cambio_a_qtpillo: 'La voz de tu dispositivo no respondió. Seguimos con la voz de QTPillo.',
  cambio_a_dispositivo: 'La voz de QTPillo no respondió. Seguimos con la voz de tu dispositivo.',
};

/** Lo que dice el panel por cada estado cuando no hay un aviso que lo explique. */
const MENSAJES_ESTADO: Readonly<Record<string, string>> = {
  preparando: 'Preparando la voz…',
  sin_voz: `No encontramos una voz en español con qué leer. Para escuchar la página, ${LECTOR_DE_PANTALLA}.`,
  no_disponible: `Tu navegador no puede leer en voz alta. Para escuchar la página, ${LECTOR_DE_PANTALLA}.`,
  error: 'No pudimos leer en voz alta. Intenta de nuevo o elige otra voz.',
};

/** Estados en los que la lectura sigue en marcha: ahí solo se dicen los cambios de voz. */
const EN_MARCHA = new Set(['preparando', 'leyendo', 'en_pausa']);

/** Avisos que sugieren elegir la voz de QTPillo: sin ella en este despliegue se dice solo la alternativa del sistema. */
const SUGIEREN_QTPILLO = new Set(['sin_voz_dispositivo', 'sin_sintesis']);

/**
 * Mensaje honesto y accionable del lector (R3.8, DA-75), o `null` si no hay nada que decir. Con `aviso`, el detalle:
 * durante la lectura solo los cambios automáticos de voz (`cambio_a_*`); sin lectura en marcha, el porqué de la falla
 * y la alternativa (la otra voz, TalkBack o VoiceOver, esperar un momento). Sin `aviso` (lo que pasa el asistente), el
 * mensaje del estado. `vozQtpillo: false` (despliegue sin la voz de QTPillo) nunca la sugiere. Nunca menciona
 * porcentajes ni vocabulario del análisis.
 */
export function mensajeLector(estado: string, aviso: string | null = null, opciones: { readonly vozQtpillo?: boolean } = {}): string | null {
  const conQtpillo = opciones.vozQtpillo ?? true;
  if (aviso && MENSAJES_AVISO[aviso] && (conQtpillo || !SUGIEREN_QTPILLO.has(aviso))) {
    const esCambio = aviso.startsWith('cambio_');
    if (esCambio === EN_MARCHA.has(estado)) return MENSAJES_AVISO[aviso];
  }
  if (!conQtpillo && aviso === 'sin_sintesis') return MENSAJES_ESTADO['no_disponible']!;
  return MENSAJES_ESTADO[estado] ?? null;
}
