/**
 * Decisión de la persona sobre la medición anónima de uso (R2.3, R2.4, DA-64). Lógica pura: sin Angular ni `window`.
 *
 * Se guarda en `localStorage['qtpillo.privacidad'] = { esquema: 1, version_politica, decidido_en, medicion }` y se lee
 * con fallo cerrado: solo vale exactamente la forma que escribe `serializar` (esos cuatro campos, en ese orden y con
 * esos tipos); cualquier otra no es una decisión, la medición queda apagada y la franja vuelve a preguntar. La medición
 * nace apagada y solo se enciende por una acción expresa: el silencio no es autorización. Con Global Privacy Control
 * (GPC) queda apagada y no se pregunta.
 *
 * Este módulo entra en el bundle inicial con `PreferenciasPrivacidadService`: solo lleva lo que el servicio necesita.
 */

/** Clave única en `localStorage` (declarada en `registro-almacenamiento.json`). */
export const CLAVE_PRIVACIDAD = 'qtpillo.privacidad';

/**
 * Versión vigente de la Política de tratamiento de datos personales: se registra con cada decisión y es la `version`
 * del documento publicado en `/privacidad/politica` (su spec lo comprueba).
 */
export const VERSION_POLITICA_PRIVACIDAD = '1.2';

export interface DecisionPrivacidad {
  readonly esquema: 1;
  /** Versión de la política vigente cuando la persona decidió. */
  readonly version_politica: string;
  /** Instante de la decisión, ISO 8601 en UTC (`toISOString`). */
  readonly decidido_en: string;
  /** `true` solo si la persona permitió la medición anónima con una acción expresa. */
  readonly medicion: boolean;
}

/** La única forma válida: la que escribe `serializar` (JSON sin espacios, campos en orden). */
const FORMA =
  /^\{"esquema":1,"version_politica":"(\d{1,3}(?:\.\d{1,3}){0,2})","decidido_en":"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)","medicion":(true|false)\}$/;

/** Decisión guardada o `null` si el texto no es exactamente la forma del esquema 1 (fallo cerrado). */
export function leerDecision(texto: string | null | undefined): DecisionPrivacidad | null {
  const partes = texto ? FORMA.exec(texto) : null;
  if (!partes || Number.isNaN(Date.parse(partes[2]!))) return null;
  return { esquema: 1, version_politica: partes[1]!, decidido_en: partes[2]!, medicion: partes[3] === 'true' };
}

/**
 * La decisión que vale con la política `version`: permitir la medición bajo otra versión no es un permiso informado
 * (vuelve a preguntarse); elegir solo lo necesario sigue valiendo, porque no se trata ningún dato.
 */
export function decisionVigente(decision: DecisionPrivacidad | null, version: string): DecisionPrivacidad | null {
  return decision?.medicion && decision.version_politica !== version ? null : decision;
}

/** La franja pregunta mientras no haya una decisión vigente, salvo con GPC. */
export function pendiente(decision: DecisionPrivacidad | null, gpc: boolean): boolean {
  return !gpc && !decision;
}

/** Medición encendida solo con permiso expreso vigente y sin GPC. */
export function medicionPermitida(decision: DecisionPrivacidad | null, gpc: boolean): boolean {
  return !gpc && decision?.medicion === true;
}

/** Texto que se guarda al decidir: la forma que `leerDecision` acepta. */
export function serializar(medicion: boolean, version: string, ahora: Date): string {
  return JSON.stringify({ esquema: 1, version_politica: version, decidido_en: ahora.toISOString(), medicion });
}

/** Global Privacy Control del navegador (`navigator.globalPrivacyControl`): solo el valor `true` estricto cuenta. */
export function gpcActivo(navegador: object | null | undefined): boolean {
  return (navegador as { readonly globalPrivacyControl?: unknown } | null | undefined)?.globalPrivacyControl === true;
}
