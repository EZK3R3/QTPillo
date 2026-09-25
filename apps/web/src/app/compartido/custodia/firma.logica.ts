/**
 * Estado de la verificación Ed25519 de un evento de custodia EN EL NAVEGADOR (lógica ligera, sin criptografía).
 * La verificación en sí vive en `verificador-firma.ts`, que se carga con `import()` solo cuando hay eventos firmados.
 *
 * Dos garantías distintas que la interfaz no debe mezclar:
 * - Integridad: `verificar_cadena()` recalcula en la BASE cada hash y su enlace con el anterior.
 * - Firma: este navegador comprueba con la clave pública de `claves_firma` que la firma del evento corresponde a su
 *   hash (mensaje = bytes UTF-8 de los 64 hex). La base no verifica firmas; solo exige su forma al guardarlas.
 */

export type EstadoVerificacionFirma =
  /** Aún no se verificó (carga del verificador en curso). */
  | 'verificando'
  /** La firma corresponde al hash del evento con la clave indicada y la huella de la clave coincide. */
  | 'valida'
  /** La firma NO corresponde al hash con esa clave: alarma. */
  | 'invalida'
  /** El SHA-256 de la clave pública no es la huella registrada: alarma. */
  | 'huella_no_coincide'
  /**
   * La firma corresponde al hash, pero la clave no estaba vigente en el instante del evento (`ocurrido_en` fuera de
   * `vigente_desde`..`vigente_hasta` de `claves_firma`): alarma (R-F4-01). La base ya lo exige al firmar; esto lo
   * comprueba de nuevo quien lee.
   */
  | 'clave_fuera_de_vigencia'
  /** La firma o la clave no tienen la forma de Ed25519 (64 y 32 bytes): alarma. */
  | 'formato_invalido'
  /** El evento dice estar firmado con una clave que no se pudo leer. */
  | 'clave_desconocida'
  /** Este navegador no pudo verificar Ed25519 (ni WebCrypto ni el respaldo). */
  | 'no_soportado';

export interface VerificacionFirma {
  readonly estado: EstadoVerificacionFirma;
  /** `claves_firma.nombre` (kid) de la clave usada, si se conoce. */
  readonly kid: string | null;
  /** Huella registrada de la clave (SHA-256 hex de los 32 bytes crudos). */
  readonly huella: string | null;
  /** Implementación que verificó: la nativa del navegador o el respaldo en JS puro. */
  readonly motor: 'webcrypto' | 'noble' | null;
}

export const ETIQUETA_VERIFICACION: Readonly<Record<EstadoVerificacionFirma, string>> = {
  verificando: 'Verificando la firma…',
  valida: 'Firma verificada',
  invalida: 'Firma inválida',
  huella_no_coincide: 'Clave con huella distinta',
  clave_fuera_de_vigencia: 'Firma válida con clave fuera de vigencia',
  formato_invalido: 'Firma con formato inválido',
  clave_desconocida: 'Clave de firma no disponible',
  no_soportado: 'Este navegador no puede verificar Ed25519',
};

/** Explicación larga para el detalle y los lectores de pantalla. */
export const EXPLICACION_VERIFICACION: Readonly<Record<EstadoVerificacionFirma, string>> = {
  verificando: 'El navegador está comprobando la firma con la clave pública registrada.',
  valida: 'Este navegador comprobó con la clave pública registrada que la firma corresponde exactamente al hash del evento.',
  invalida: 'La firma no corresponde al hash del evento con la clave registrada. Es una alarma: no decidas sin escalarlo.',
  huella_no_coincide: 'La clave pública leída no produce la huella registrada. Es una alarma: no decidas sin escalarlo.',
  clave_fuera_de_vigencia:
    'La firma corresponde al hash del evento, pero la clave no estaba vigente cuando ocurrió el evento (fuera de su vigente_desde / vigente_hasta). Es una alarma: no decidas sin escalarlo.',
  formato_invalido: 'La firma o la clave no tienen el tamaño de Ed25519 (64 y 32 bytes). Es una alarma: no decidas sin escalarlo.',
  clave_desconocida: 'El evento dice estar firmado, pero su clave pública no está disponible para tu rol o ya no existe. Pide a administración revisarla.',
  no_soportado: 'Este navegador no ofrece Ed25519 y no se pudo cargar el verificador de respaldo. Prueba con un navegador actualizado.',
};

/** Estados que son una alarma de seguridad (la firma existe y no cuadra). */
export function esAlarmaFirma(estado: EstadoVerificacionFirma): boolean {
  return estado === 'invalida' || estado === 'huella_no_coincide' || estado === 'formato_invalido' || estado === 'clave_fuera_de_vigencia';
}

export interface ResumenFirmas {
  /** Eventos con firma en la base. */
  readonly firmados: number;
  readonly verificadas: number;
  readonly alarmas: number;
  /** Aún verificando. */
  readonly pendientes: number;
  /** No verificables en este navegador (clave desconocida o sin soporte). */
  readonly sinVerificar: number;
}

/** Cuenta los resultados de los eventos firmados; un firmado sin resultado cuenta como pendiente. */
export function resumirFirmas(
  secuenciasFirmadas: readonly number[],
  verificaciones: Readonly<Record<number, VerificacionFirma>>,
): ResumenFirmas {
  let verificadas = 0;
  let alarmas = 0;
  let pendientes = 0;
  let sinVerificar = 0;
  for (const secuencia of secuenciasFirmadas) {
    const estado = verificaciones[secuencia]?.estado ?? 'verificando';
    if (estado === 'valida') verificadas++;
    else if (esAlarmaFirma(estado)) alarmas++;
    else if (estado === 'verificando') pendientes++;
    else sinVerificar++;
  }
  return { firmados: secuenciasFirmadas.length, verificadas, alarmas, pendientes, sinVerificar };
}

/** Huella abreviada para mostrar junto al kid: primeros 8 y últimos 4 hex. */
/**
 * ¿Estaba la clave vigente en el instante del evento? Intervalo semiabierto [vigente_desde, vigente_hasta), el mismo
 * que usa `firmar_evento()`. Sin fechas (datos incompletos) no se puede afirmar lo contrario: `true`.
 */
export function claveVigenteEn(
  instante: string | null | undefined,
  vigenteDesde: string | null | undefined,
  vigenteHasta: string | null | undefined,
): boolean {
  const t = instante ? Date.parse(instante) : NaN;
  const desde = vigenteDesde ? Date.parse(vigenteDesde) : NaN;
  if (Number.isNaN(t) || Number.isNaN(desde)) return true;
  const hasta = vigenteHasta ? Date.parse(vigenteHasta) : NaN;
  return t >= desde && (Number.isNaN(hasta) || t < hasta);
}

export function huellaCorta(huella: string | null | undefined): string {
  if (!huella) return '—';
  const limpia = huella.trim().toLowerCase();
  return limpia.length <= 14 ? limpia : `${limpia.slice(0, 8)}…${limpia.slice(-4)}`;
}
