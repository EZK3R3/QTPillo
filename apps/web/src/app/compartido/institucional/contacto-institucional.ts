/**
 * Datos de contacto institucional del piloto: fuente única del pie ciudadano y de `/contacto`. Son datos de
 * demostración (`demostracion: true`): no corresponden a una entidad real y sus canales no reciben mensajes ni
 * llamadas. Por eso ningún correo, teléfono ni red de este archivo se pinta como enlace (`enlaceCanal`); solo son
 * marcables los números públicos reales verificados: la Línea 123 y Signos en Red.
 *
 * Los correos usan el dominio reservado `.example` y los teléfonos, dígitos en cero evidentes. Los correos son
 * idénticos a los del aviso de privacidad vigente. Texto base: `contenido/contacto.md` (auditado).
 */

/** Red social de demostración: solo texto, nunca un enlace. */
export interface RedSocial {
  readonly red: string;
  readonly usuario: string;
}

export interface ContactoInstitucional {
  /** Datos de demostración: los canales no reciben mensajes ni llamadas y ninguno se pinta como enlace. */
  readonly demostracion: boolean;
  readonly entidad: string;
  /** Responsable del tratamiento de los datos personales. */
  readonly responsable: string;
  readonly sede: {
    readonly direccion: string;
    readonly municipio: string;
    readonly departamento: string;
    readonly pais: string;
    readonly codigoPostal: string;
  };
  /** Horario de atención presencial y telefónica. */
  readonly horario: string;
  readonly telefonos: {
    readonly lineaGratuita: string;
    readonly conmutador: string;
  };
  readonly correos: {
    readonly atencion: string;
    readonly datosPersonales: string;
    readonly notificacionesJudiciales: string;
    readonly accesibilidad: string;
  };
  readonly redes: readonly RedSocial[];
  /** El modelo de pie la pide «si cuenta con la misma»: el piloto no tiene una propia. */
  readonly lineaAnticorrupcion: string;
  /** Operador tecnológico: empresa real, con su sitio y sin sus canales de atención. */
  readonly operador: {
    readonly nombre: string;
    readonly papel: string;
    readonly direccion: string;
    readonly sitio: string;
    readonly etiquetaSitio: string;
  };
}

export const CONTACTO_INSTITUCIONAL: ContactoInstitucional = {
  demostracion: true,
  entidad: 'Centro de Atención QTPillo, del Organismo de tránsito del piloto (demostración)',
  responsable: 'Organismo de tránsito del piloto (demostración)',
  sede: {
    direccion: 'Carrera 00 n.º 00-00',
    municipio: 'Medellín',
    departamento: 'Antioquia',
    pais: 'Colombia',
    codigoPostal: '000000',
  },
  horario: 'Lunes a viernes, de 7:30 a. m. a 5:30 p. m., excepto festivos',
  telefonos: {
    lineaGratuita: '01 8000 000 000',
    conmutador: '+57 604 000 0000',
  },
  correos: {
    atencion: 'atencion@qtpillo.example',
    datosPersonales: 'datos.personales@qtpillo.example',
    notificacionesJudiciales: 'notificaciones.judiciales@qtpillo.example',
    accesibilidad: 'accesibilidad@qtpillo.example',
  },
  redes: [
    { red: 'X', usuario: '@QTPilloCO' },
    { red: 'Instagram', usuario: '@QTPilloCO' },
    { red: 'Facebook', usuario: '@QTPilloCO' },
    { red: 'YouTube', usuario: '@QTPilloCO' },
    { red: 'LinkedIn', usuario: '@QTPilloCO' },
  ],
  lineaAnticorrupcion: 'El piloto no tiene una línea propia',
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
