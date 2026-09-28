import type { PreferenciaTema } from '../tema/tema.service';
import type {
  CambioPreferencias,
  PreferenciasAccesibilidad,
  TamanoTexto,
  VelocidadVoz,
} from './accesibilidad.logica';

/**
 * Textos y opciones del panel «Ajustes de accesibilidad» (solo lo usa el panel, que llega diferido). Voz de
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
  if (anterior.voz.velocidad !== nueva.voz.velocidad) frases.push(`Velocidad de la voz: ${etiquetaDe(OPCIONES_VELOCIDAD, nueva.voz.velocidad)}.`);
  return frases.join(' ');
}

/** Frase del cambio de tema. */
export function anuncioTema(tema: PreferenciaTema): string {
  return tema === 'sistema' ? 'Tema: como tu dispositivo.' : `Tema ${tema}.`;
}

export const ANUNCIO_RESTABLECIDO = 'Restablecimos los ajustes iniciales.';

export const AYUDA_LECTOR = 'QTPillo lee en voz alta el contenido con las voces de tu dispositivo, sin enviar el texto a internet.';

/**
 * Mensaje honesto cuando no se puede escuchar la página (R3.8): sin voz local en español o sin síntesis de voz en el
 * navegador. Nunca se usa una voz remota. `null` si el lector puede funcionar.
 */
export function mensajeLector(estado: string): string | null {
  if (estado === 'sin_voz') {
    return 'Tu dispositivo no tiene una voz en español que funcione sin internet. Para escuchar la página, usa el lector de pantalla de tu teléfono: TalkBack en Android o VoiceOver en iPhone.';
  }
  if (estado === 'no_disponible') {
    return 'Tu navegador no puede leer en voz alta. Para escuchar la página, usa el lector de pantalla de tu teléfono: TalkBack en Android o VoiceOver en iPhone.';
  }
  return null;
}
