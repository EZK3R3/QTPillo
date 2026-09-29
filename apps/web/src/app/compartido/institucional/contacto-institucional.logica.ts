import { version } from '../../../../package.json';
import { LINEA_EMERGENCIAS, TELEFONO_SIGNOS_EN_RED, type ContactoInstitucional, type RedSocial } from './contacto-institucional';

/**
 * Lógica pura de los datos institucionales: qué canal se pinta como enlace, cómo se escriben el domicilio y el nombre
 * accesible de cada red, y la línea de versión del pie. Sin Angular ni `window`.
 */

/** Canal de atención tal como se publica. */
export type Canal = { readonly tipo: 'telefono'; readonly numero: string } | { readonly tipo: 'correo'; readonly direccion: string };

/** Fila de un canal lista para pintar: `enlace` null = se muestra como texto. */
export interface FilaCanal {
  readonly id: string;
  readonly etiqueta: string;
  readonly valor: string;
  readonly enlace: string | null;
}

/** Versión de la aplicación (la de `package.json`, la misma que viaja en los reportes). */
export const VERSION_WEB: string = version;

export const soloDigitos = (texto: string): string => texto.replace(/\D/g, '');

/** Números públicos reales y verificados, por sus dígitos (con o sin el indicativo 57): los únicos marcables. */
const MARCABLES: Readonly<Record<string, string>> = {
  [soloDigitos(LINEA_EMERGENCIAS)]: 'tel:123',
  [soloDigitos(TELEFONO_SIGNOS_EN_RED)]: 'tel:+576016651304',
  [`57${soloDigitos(TELEFONO_SIGNOS_EN_RED)}`]: 'tel:+576016651304',
};

/** Dirección de correo simple (sin espacios, un `@` y un dominio con punto): la única que se enlaza con `mailto:`. */
const CORREO = /^[a-z0-9._-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

/**
 * Enlace de un canal. Teléfonos: solo la Línea 123 (`tel:123`) y Signos en Red (`tel:+576016651304`); cualquier otro
 * número es `null`, porque QTPillo no tiene líneas propias. Correos: `mailto:` si la dirección es válida; si no, `null`.
 */
export function enlaceCanal(canal: Canal): string | null {
  if (canal.tipo === 'telefono') return MARCABLES[soloDigitos(canal.numero)] ?? null;
  const direccion = canal.direccion.trim();
  return CORREO.test(direccion) ? `mailto:${direccion}` : null;
}

/** Canales de atención del pie y de `/contacto`, en orden, con su `mailto:` resuelto. */
export function canalesDeAtencion(contacto: ContactoInstitucional): FilaCanal[] {
  const { correos } = contacto;
  const correo = (id: string, etiqueta: string, direccion: string): FilaCanal => ({
    id,
    etiqueta,
    valor: direccion,
    enlace: enlaceCanal({ tipo: 'correo', direccion }),
  });
  return [
    correo('correo-atencion', 'Atención a la ciudadanía', correos.atencion),
    correo('correo-datos', 'Protección de datos personales', correos.datosPersonales),
    correo('correo-notificaciones', 'Notificaciones judiciales', correos.notificacionesJudiciales),
    correo('correo-accesibilidad', 'Accesibilidad', correos.accesibilidad),
  ];
}

/** «Medellín, Antioquia, Colombia». */
export function textoDomicilio(domicilio: ContactoInstitucional['domicilio']): string {
  return [domicilio.municipio, domicilio.departamento, domicilio.pais].join(', ');
}

/** Nombre accesible del enlace a una red: «Quipux en LinkedIn (abre en otra pestaña)». */
export function nombreAccesibleRed(red: Pick<RedSocial, 'nombre'>): string {
  return `Quipux en ${red.nombre} (abre en otra pestaña)`;
}

const ANIO_BOGOTA = new Intl.DateTimeFormat('es-CO', { year: 'numeric', timeZone: 'America/Bogota' });

/** Línea de versión del pie: «Versión 0.0.0 · 2026» (año de Colombia en `ahora`). */
export function lineaVersion(versionWeb: string, ahora: Date): string {
  return `Versión ${versionWeb} · ${ANIO_BOGOTA.format(ahora)}`;
}
