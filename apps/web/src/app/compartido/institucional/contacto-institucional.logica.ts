import { version } from '../../../../package.json';
import { LINEA_EMERGENCIAS, TELEFONO_SIGNOS_EN_RED, type ContactoInstitucional, type RedSocial } from './contacto-institucional';

/**
 * Lógica pura de los datos institucionales: qué canal se pinta como enlace, cómo se escriben la sede y las redes, y la
 * línea de versión del pie. Sin Angular ni `window`.
 */

/** Canal de atención tal como se publica. */
export type Canal =
  | { readonly tipo: 'telefono'; readonly numero: string }
  | { readonly tipo: 'correo'; readonly direccion: string }
  | { readonly tipo: 'red'; readonly red: string; readonly usuario: string };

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

/** Números públicos reales y verificados, por sus dígitos (con o sin el indicativo 57): siempre marcables. */
const MARCABLES: Readonly<Record<string, string>> = {
  [soloDigitos(LINEA_EMERGENCIAS)]: 'tel:123',
  [soloDigitos(TELEFONO_SIGNOS_EN_RED)]: 'tel:+576016651304',
  [`57${soloDigitos(TELEFONO_SIGNOS_EN_RED)}`]: 'tel:+576016651304',
};

/**
 * Enlace de un canal. Con datos de demostración, ningún canal ficticio es enlace (`null`): ni `tel:`, ni `mailto:`, ni
 * redes. La Línea 123 y Signos en Red, que son reales, siempre se pueden marcar. Sin demostración, los teléfonos van
 * como `tel:` (con `+` si el número lo trae) y los correos como `mailto:`; las redes nunca, porque no hay una
 * dirección verificada que enlazar.
 */
export function enlaceCanal(canal: Canal, demostracion: boolean): string | null {
  if (canal.tipo === 'telefono') {
    const digitos = soloDigitos(canal.numero);
    const real = MARCABLES[digitos];
    if (real) return real;
    if (demostracion || !digitos) return null;
    return canal.numero.trim().startsWith('+') ? `tel:+${digitos}` : `tel:${digitos}`;
  }
  if (demostracion || canal.tipo === 'red') return null;
  return `mailto:${canal.direccion}`;
}

/** Correo de demostración: dominio reservado `.example` (RFC 2606), que nunca entrega mensajes. */
export function esCorreoDemostracion(correo: string): boolean {
  return /^[a-z0-9._-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.example$/i.test(correo.trim());
}

/** Teléfono de demostración: los siete últimos dígitos en cero, para que se note que no es un número real. */
export function esTelefonoDemostracion(numero: string): boolean {
  return /0{7}$/.test(soloDigitos(numero));
}

/** Canales de atención del pie y de `/contacto`, en orden, con su enlace resuelto. */
export function canalesDeAtencion(contacto: ContactoInstitucional): FilaCanal[] {
  const { telefonos, correos, demostracion } = contacto;
  const telefono = (id: string, etiqueta: string, numero: string): FilaCanal => ({
    id,
    etiqueta,
    valor: numero,
    enlace: enlaceCanal({ tipo: 'telefono', numero }, demostracion),
  });
  const correo = (id: string, etiqueta: string, direccion: string): FilaCanal => ({
    id,
    etiqueta,
    valor: direccion,
    enlace: enlaceCanal({ tipo: 'correo', direccion }, demostracion),
  });
  return [
    telefono('linea-gratuita', 'Línea gratuita nacional', telefonos.lineaGratuita),
    telefono('conmutador', 'Conmutador', telefonos.conmutador),
    correo('correo-atencion', 'Atención a la ciudadanía', correos.atencion),
    correo('correo-datos', 'Protección de datos personales', correos.datosPersonales),
    correo('correo-notificaciones', 'Notificaciones judiciales', correos.notificacionesJudiciales),
    correo('correo-accesibilidad', 'Accesibilidad', correos.accesibilidad),
  ];
}

/** «Carrera 00 n.º 00-00, Medellín, Antioquia, Colombia». */
export function direccionCompleta(sede: ContactoInstitucional['sede']): string {
  return [sede.direccion, sede.municipio, sede.departamento, sede.pais].join(', ');
}

const LISTA = new Intl.ListFormat('es-CO', { style: 'long', type: 'conjunction' });

/** Marca de las redes de demostración, junto al dato: esas cuentas pueden existir y ser de otra persona. */
export const MARCA_REDES_DEMOSTRACION = '(cuentas de demostración)';

/**
 * Redes como texto: «@QTPilloCO en X, Instagram, Facebook, YouTube y LinkedIn». Si cambian los usuarios, un tramo por
 * usuario separado por punto y coma. Con datos de demostración termina en «(cuentas de demostración)», pegado al dato
 * para que nadie escriba a esas cuentas. Sin redes, cadena vacía.
 */
export function textoRedes(redes: readonly RedSocial[], demostracion: boolean): string {
  const porUsuario = new Map<string, string[]>();
  for (const { red, usuario } of redes) porUsuario.set(usuario, [...(porUsuario.get(usuario) ?? []), red]);
  const texto = [...porUsuario].map(([usuario, nombres]) => `${usuario} en ${LISTA.format(nombres)}`).join('; ');
  return texto && demostracion ? `${texto} ${MARCA_REDES_DEMOSTRACION}` : texto;
}

const ANIO_BOGOTA = new Intl.DateTimeFormat('es-CO', { year: 'numeric', timeZone: 'America/Bogota' });

/** Línea de versión del pie: «Versión 0.0.0 · 2026» (año de Colombia en `ahora`). */
export function lineaVersion(versionWeb: string, ahora: Date): string {
  return `Versión ${versionWeb} · ${ANIO_BOGOTA.format(ahora)}`;
}
