/**
 * Preferencias de accesibilidad de la persona: forma guardada en `localStorage['qtpillo.accesibilidad']`, lectura con
 * fallo cerrado, atributos `data-*` de `<html>` que leen `styles/tokens.css` y `styles/accesibilidad.css`, y nombres de
 * las preferencias activas para la medición (`eventos_uso.v1`). Funciones puras: el servicio y el inicializador solo
 * las orquestan. Sin preferencias guardadas no se pone ningún atributo: el DOM es el de siempre.
 */

import { CLAVE_ACCESIBILIDAD } from './aplicador-accesibilidad';

export type TamanoTexto = 'normal' | 'grande' | 'muy_grande' | 'maximo';
export type NivelContraste = 'normal' | 'alto';
export type Espaciado = 'normal' | 'amplio';
export type Enlaces = 'normal' | 'subrayados';
/** `sistema` sigue a `prefers-reduced-motion`; `reducido` quita el movimiento aunque el sistema no lo pida. */
export type Movimiento = 'sistema' | 'reducido';
export type VelocidadVoz = 0.75 | 1 | 1.25;
/**
 * Qué voz lee (DA-75): `automatica` usa la del dispositivo cuando es fiable y si no la de QTPillo, con respaldo entre
 * ambas; `dispositivo` solo la del equipo (el texto nunca sale de él); `qtpillo` solo la que genera nuestro servidor.
 */
export type MotorVoz = 'automatica' | 'dispositivo' | 'qtpillo';

/** Ajustes de la lectura en voz alta. `leer_seleccion`: leer el texto que la persona selecciona en cualquier página. */
export interface PreferenciasVoz {
  readonly velocidad: VelocidadVoz;
  readonly motor: MotorVoz;
  readonly leer_seleccion: boolean;
}

export interface PreferenciasAccesibilidad {
  readonly esquema: 1;
  readonly texto: TamanoTexto;
  readonly contraste: NivelContraste;
  readonly espaciado: Espaciado;
  readonly enlaces: Enlaces;
  readonly movimiento: Movimiento;
  readonly lectura_facil: boolean;
  readonly voz: PreferenciasVoz;
}

/**
 * Cambio parcial que pide una pantalla: cualquier subconjunto de campos; `voz` también es parcial y se mezcla con la
 * voz vigente (cambiar la velocidad no toca el motor ni la lectura de la selección).
 */
export type CambioPreferencias = Partial<Omit<PreferenciasAccesibilidad, 'esquema' | 'voz'>> & { readonly voz?: Partial<PreferenciasVoz> };

/** Preferencia activa, con los nombres del enum `preferencia` de `eventos_uso.v1` (evento `accesibilidad`). */
export type PreferenciaMedida =
  | 'texto_grande'
  | 'texto_muy_grande'
  | 'texto_maximo'
  | 'contraste_alto'
  | 'espaciado_amplio'
  | 'enlaces_subrayados'
  | 'movimiento_reducido'
  | 'lectura_facil'
  | 'lector_voz';

/** Atributo de `<html>` que escribe cada preferencia. */
export type AtributoAccesibilidad =
  | 'data-texto'
  | 'data-contraste'
  | 'data-espaciado'
  | 'data-enlaces'
  | 'data-movimiento'
  | 'data-lectura-facil';

// La clave vive en el aplicador del arranque (bundle inicial), que no importa esta lógica.
export { CLAVE_ACCESIBILIDAD };

export const TAMANOS_TEXTO: readonly TamanoTexto[] = ['normal', 'grande', 'muy_grande', 'maximo'];
export const VELOCIDADES_VOZ: readonly VelocidadVoz[] = [0.75, 1, 1.25];
export const MOTORES_VOZ: readonly MotorVoz[] = ['automatica', 'dispositivo', 'qtpillo'];

export const PREFERENCIAS_POR_DEFECTO: PreferenciasAccesibilidad = Object.freeze({
  esquema: 1,
  texto: 'normal',
  contraste: 'normal',
  espaciado: 'normal',
  enlaces: 'normal',
  movimiento: 'sistema',
  lectura_facil: false,
  voz: Object.freeze({ velocidad: 1, motor: 'automatica', leer_seleccion: false }),
});

type Validador = (valor: unknown) => boolean;
const entre =
  (permitidos: readonly unknown[]): Validador =>
  (valor) =>
    permitidos.includes(valor);
const esBooleano: Validador = (valor) => typeof valor === 'boolean';
const esObjeto = (valor: unknown): valor is Readonly<Record<string, unknown>> => typeof valor === 'object' && valor !== null && !Array.isArray(valor);

type CampoSimple = Exclude<keyof PreferenciasAccesibilidad, 'esquema' | 'voz'>;

/** Qué valores admite cada campo; lo demás no se aplica nunca. */
const VALIDOS: Readonly<Record<CampoSimple, Validador>> = {
  texto: entre(TAMANOS_TEXTO),
  contraste: entre(['normal', 'alto']),
  espaciado: entre(['normal', 'amplio']),
  enlaces: entre(['normal', 'subrayados']),
  movimiento: entre(['sistema', 'reducido']),
  lectura_facil: esBooleano,
};

/** Lo mismo para cada subcampo de la voz: uno inválido toma su valor de la base sin tirar los demás. */
const VALIDOS_VOZ: Readonly<Record<keyof PreferenciasVoz, Validador>> = {
  velocidad: entre(VELOCIDADES_VOZ),
  motor: entre(MOTORES_VOZ),
  leer_seleccion: esBooleano,
};

const CAMPOS = Object.keys(VALIDOS) as CampoSimple[];
const CAMPOS_VOZ = Object.keys(VALIDOS_VOZ) as (keyof PreferenciasVoz)[];

/** Voz de `base` con los subcampos válidos de `origen` (si no es un objeto, la de `base`). */
function superponerVoz(base: PreferenciasVoz, origen: unknown): PreferenciasVoz {
  if (!esObjeto(origen)) return base;
  const voz: Record<string, unknown> = { ...base };
  for (const campo of CAMPOS_VOZ) {
    const valor = origen[campo];
    if (valor !== undefined && VALIDOS_VOZ[campo](valor)) voz[campo] = valor;
  }
  return voz as unknown as PreferenciasVoz;
}

/** Aplica sobre `base` los campos válidos de `origen`; los inválidos o desconocidos se ignoran. */
function superponer(base: PreferenciasAccesibilidad, origen: Readonly<Record<string, unknown>>): PreferenciasAccesibilidad {
  const resultado: Record<string, unknown> = { ...base, voz: superponerVoz(base.voz, origen['voz']) };
  for (const campo of CAMPOS) {
    const valor = origen[campo];
    if (valor !== undefined && VALIDOS[campo](valor)) resultado[campo] = valor;
  }
  return resultado as unknown as PreferenciasAccesibilidad;
}

/**
 * Fallo cerrado: un valor que no es un objeto con `esquema: 1` da las preferencias por defecto; de uno válido se toma
 * cada campo (y cada subcampo de `voz`) que tenga un valor admitido y el resto queda por defecto. Lo guardado antes de
 * que existieran `voz.motor` y `voz.leer_seleccion` (`{ velocidad }`) se lee con `automatica` y `false`.
 */
export function normalizarPreferencias(valor: unknown): PreferenciasAccesibilidad {
  if (typeof valor !== 'object' || valor === null || Array.isArray(valor) || (valor as { esquema?: unknown }).esquema !== 1) {
    return PREFERENCIAS_POR_DEFECTO;
  }
  return superponer(PREFERENCIAS_POR_DEFECTO, valor as Record<string, unknown>);
}

/** Lee el texto guardado; JSON roto, vacío o ausente da las preferencias por defecto. */
export function leerPreferencias(texto: string | null | undefined): PreferenciasAccesibilidad {
  if (!texto) return PREFERENCIAS_POR_DEFECTO;
  try {
    return normalizarPreferencias(JSON.parse(texto));
  } catch {
    return PREFERENCIAS_POR_DEFECTO;
  }
}

/**
 * Aplica un cambio parcial: solo los campos con un valor admitido; los demás conservan el valor actual. La voz se mezcla
 * subcampo a subcampo con la vigente.
 */
export function combinarPreferencias(actual: PreferenciasAccesibilidad, cambio: CambioPreferencias): PreferenciasAccesibilidad {
  return superponer(actual, cambio as Readonly<Record<string, unknown>>);
}

export function mismasPreferencias(a: PreferenciasAccesibilidad, b: PreferenciasAccesibilidad): boolean {
  return CAMPOS.every((campo) => a[campo] === b[campo]) && CAMPOS_VOZ.every((campo) => a.voz[campo] === b.voz[campo]);
}

export function sonPorDefecto(preferencias: PreferenciasAccesibilidad): boolean {
  return mismasPreferencias(preferencias, PREFERENCIAS_POR_DEFECTO);
}

/** Texto a guardar; `null` si todo está por defecto (entonces se borra la clave). */
export function serializarPreferencias(preferencias: PreferenciasAccesibilidad): string | null {
  return sonPorDefecto(preferencias) ? null : JSON.stringify(preferencias);
}

/** Valor de cada atributo `data-*` de `<html>`; `null` = sin atributo (el valor por defecto). */
export function atributosDom(p: PreferenciasAccesibilidad): Readonly<Record<AtributoAccesibilidad, string | null>> {
  return {
    'data-texto': p.texto === 'normal' ? null : p.texto,
    'data-contraste': p.contraste === 'alto' ? 'alto' : null,
    'data-espaciado': p.espaciado === 'amplio' ? 'amplio' : null,
    'data-enlaces': p.enlaces === 'subrayados' ? 'subrayados' : null,
    'data-movimiento': p.movimiento === 'reducido' ? 'reducido' : null,
    'data-lectura-facil': p.lectura_facil ? 'si' : null,
  };
}

/** Escribe o quita los atributos en `raiz` (normalmente `document.documentElement`). */
export function aplicarAtributos(raiz: Pick<Element, 'setAttribute' | 'removeAttribute'>, preferencias: PreferenciasAccesibilidad): void {
  for (const [atributo, valor] of Object.entries(atributosDom(preferencias))) {
    if (valor === null) raiz.removeAttribute(atributo);
    else raiz.setAttribute(atributo, valor);
  }
}

/**
 * Preferencias activas con su nombre de medición, en orden estable (la instantánea de cada visita). `lector_voz` es una
 * acción, no un ajuste: no aparece aquí.
 */
export function preferenciasActivas(p: PreferenciasAccesibilidad): PreferenciaMedida[] {
  const activas: PreferenciaMedida[] = [];
  if (p.texto !== 'normal') activas.push(`texto_${p.texto}`);
  if (p.contraste === 'alto') activas.push('contraste_alto');
  if (p.espaciado === 'amplio') activas.push('espaciado_amplio');
  if (p.enlaces === 'subrayados') activas.push('enlaces_subrayados');
  if (p.movimiento === 'reducido') activas.push('movimiento_reducido');
  if (p.lectura_facil) activas.push('lectura_facil');
  return activas;
}

/**
 * Las que están activas en `nueva` y no lo estaban en `anterior` (lo que se mide al cambiar un ajuste). Activar la
 * lectura de la selección se mide como `lector_voz`: el enum del contrato no tiene otro nombre para la voz.
 */
export function preferenciasActivadas(anterior: PreferenciasAccesibilidad, nueva: PreferenciasAccesibilidad): PreferenciaMedida[] {
  const antes = new Set(preferenciasActivas(anterior));
  const activadas = preferenciasActivas(nueva).filter((p) => !antes.has(p));
  if (nueva.voz.leer_seleccion && !anterior.voz.leer_seleccion) activadas.push('lector_voz');
  return activadas;
}

/** Movimiento reducido efectivo: la preferencia o, si sigue al sistema, `prefers-reduced-motion`. */
export function movimientoReducidoEfectivo(p: PreferenciasAccesibilidad, sistemaReducido: boolean): boolean {
  return p.movimiento === 'reducido' || sistemaReducido;
}
