/**
 * Datos de contacto institucional de QTPillo: fuente única del pie ciudadano y de `/contacto`. Los mismos textos
 * (entidad, responsable del tratamiento, domicilio, horario y correos) publican los documentos legales vigentes.
 *
 * - Los canales de atención son los cuatro correos `@qtpillo.com`, que se pintan como `mailto:` (`enlaceCanal`).
 * - QTPillo no tiene teléfonos propios: los únicos números marcables son los públicos de la Línea 123 y de Signos en Red.
 * - El domicilio es la ciudad, sin dirección de calle: no hay atención presencial.
 * - Las redes sociales son las oficiales de Quipux, operador tecnológico de QTPillo, con la dirección `https://`
 *   comprobada en www.quipux.com el `FECHA_VERIFICACION_REDES`. Se presentan como redes de Quipux, nunca como cuentas
 *   propias de QTPillo.
 */

/** Red social con ícono propio en `qx-redes-sociales`. */
export type IdRed = 'linkedin' | 'instagram' | 'facebook' | 'x';

/** Cuenta oficial en una red social: `red` es el id estable, `nombre` el de la red y `url` la dirección verificada. */
export interface RedSocial {
  readonly red: IdRed;
  readonly nombre: string;
  readonly url: string;
}

export interface ContactoInstitucional {
  readonly entidad: string;
  /** Responsable del tratamiento de los datos personales. */
  readonly responsable: string;
  /** Domicilio: ciudad, departamento y país. */
  readonly domicilio: {
    readonly municipio: string;
    readonly departamento: string;
    readonly pais: string;
  };
  /** Horario de atención de los canales. */
  readonly horario: string;
  readonly correos: {
    readonly atencion: string;
    readonly datosPersonales: string;
    readonly notificacionesJudiciales: string;
    readonly accesibilidad: string;
  };
  /** Redes oficiales de Quipux, el operador tecnológico. */
  readonly redes: readonly RedSocial[];
  /** Operador tecnológico: empresa real, con su sitio. */
  readonly operador: {
    readonly nombre: string;
    readonly papel: string;
    readonly direccion: string;
    readonly sitio: string;
    readonly etiquetaSitio: string;
  };
}

/** Fecha en que se comprobaron las direcciones de las redes en www.quipux.com (AAAA-MM-DD). */
export const FECHA_VERIFICACION_REDES = '2026-09-29';

export const CONTACTO_INSTITUCIONAL: ContactoInstitucional = {
  entidad: 'Centro de Atención QTPillo',
  responsable: 'Organismo de tránsito del piloto',
  domicilio: {
    municipio: 'Medellín',
    departamento: 'Antioquia',
    pais: 'Colombia',
  },
  horario: 'Lunes a viernes, de 7:30 a. m. a 5:30 p. m., excepto festivos',
  correos: {
    atencion: 'atencion@qtpillo.com',
    datosPersonales: 'datos.personales@qtpillo.com',
    notificacionesJudiciales: 'notificaciones.judiciales@qtpillo.com',
    accesibilidad: 'accesibilidad@qtpillo.com',
  },
  redes: [
    { red: 'linkedin', nombre: 'LinkedIn', url: 'https://www.linkedin.com/company/quipux/' },
    { red: 'instagram', nombre: 'Instagram', url: 'https://www.instagram.com/quipux/' },
    { red: 'facebook', nombre: 'Facebook', url: 'https://www.facebook.com/Quipux.co/' },
    { red: 'x', nombre: 'X', url: 'https://x.com/quipux_co' },
  ],
  operador: {
    nombre: 'Quipux S.A.S.',
    papel: 'desarrolla y opera la tecnología de QTPillo',
    direccion: 'Carrera 43A n.º 3 Sur-130, Medellín',
    sitio: 'https://www.quipux.com/',
    etiquetaSitio: 'www.quipux.com',
  },
};

/** Número único de emergencias y seguridad (Policía Nacional): real y siempre marcable. */
export const LINEA_EMERGENCIAS = '123';

/** Signos en Red (MinTIC), interpretación gratuita en Lengua de Señas Colombiana: real y siempre marcable. */
export const TELEFONO_SIGNOS_EN_RED = '601 665 1304';
