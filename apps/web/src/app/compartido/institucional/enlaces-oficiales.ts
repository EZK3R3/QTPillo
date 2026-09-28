/**
 * Enlaces oficiales de interés: sitios que no pertenecen a QTPillo, con la dirección exacta que se comprobó que
 * funcionaba (texto base auditado: `contenido/enlaces-oficiales.md`). Solo `https://`. Signos en Red se enlaza a la
 * noticia del MinTIC: el servicio no tiene un sitio propio verificado.
 */

export type GrupoEnlace = 'emergencias' | 'transito' | 'datos' | 'accesibilidad' | 'estado' | 'operador';

export interface EnlaceOficial {
  readonly id: string;
  /** Nombre de la entidad o del servicio. */
  readonly nombre: string;
  /** Para qué sirve, en una frase. */
  readonly descripcion: string;
  /** Texto del enlace. */
  readonly etiqueta: string;
  readonly url: string;
  readonly grupo: GrupoEnlace;
  /** Texto corto con el que aparece en «Enlaces de interés» del pie; null = no va en el pie. */
  readonly enPie: string | null;
}

/** Fecha en que se comprobaron las direcciones (AAAA-MM-DD). */
export const FECHA_VERIFICACION_ENLACES = '2026-09-26';

export const GRUPOS_ENLACES: Readonly<Record<GrupoEnlace, string>> = {
  emergencias: 'Emergencias',
  transito: 'Tránsito y movilidad',
  datos: 'Protección de datos personales',
  accesibilidad: 'Accesibilidad',
  estado: 'Estado colombiano',
  operador: 'Operador tecnológico',
};

export const ENLACES_OFICIALES: readonly EnlaceOficial[] = [
  {
    id: 'linea-123',
    nombre: 'Línea 123, Policía Nacional',
    descripcion: 'Número único para emergencias y seguridad.',
    etiqueta: 'Oficina del NUSE 123 de la Policía Nacional',
    url: 'https://www.policia.gov.co/index.php/directorio/oficina-del-nuse',
    grupo: 'emergencias',
    enPie: 'Línea 123 de la Policía Nacional',
  },
  {
    id: 'mintransporte',
    nombre: 'Ministerio de Transporte',
    descripcion: 'Normas y políticas nacionales de tránsito y transporte.',
    etiqueta: 'mintransporte.gov.co',
    url: 'https://mintransporte.gov.co/',
    grupo: 'transito',
    enPie: 'Ministerio de Transporte',
  },
  {
    id: 'runt',
    nombre: 'RUNT, Registro Único Nacional de Tránsito',
    descripcion: 'Consulta información de vehículos, licencias de conducción y trámites registrados.',
    etiqueta: 'www.runt.gov.co',
    url: 'https://www.runt.gov.co/',
    grupo: 'transito',
    enPie: 'RUNT',
  },
  {
    id: 'simit',
    nombre: 'SIMIT, Sistema Integrado de Información sobre Multas y Sanciones por Infracciones de Tránsito',
    descripcion: 'Consulta si tienes comparendos o multas de tránsito.',
    etiqueta: 'SIMIT en la Federación Colombiana de Municipios',
    url: 'https://www.fcm.org.co/simit/',
    grupo: 'transito',
    enPie: 'SIMIT',
  },
  {
    id: 'ansv',
    nombre: 'Agencia Nacional de Seguridad Vial (ANSV)',
    descripcion: 'Seguridad vial en Colombia y autorización de los sistemas de detección electrónica de infracciones.',
    etiqueta: 'www.ansv.gov.co',
    url: 'https://www.ansv.gov.co/',
    grupo: 'transito',
    enPie: 'Agencia Nacional de Seguridad Vial',
  },
  {
    id: 'movilidad-medellin',
    nombre: 'Secretaría de Movilidad de Medellín',
    descripcion: 'Trámites, servicios e información de movilidad en Medellín.',
    etiqueta: 'Secretaría de Movilidad de Medellín',
    url: 'https://www.medellin.gov.co/es/secretaria-de-movilidad/',
    grupo: 'transito',
    enPie: 'Secretaría de Movilidad de Medellín',
  },
  {
    id: 'sic',
    nombre: 'Superintendencia de Industria y Comercio (SIC)',
    descripcion: 'Autoridad de protección de datos personales en Colombia.',
    etiqueta: 'www.sic.gov.co',
    url: 'https://www.sic.gov.co/',
    grupo: 'datos',
    enPie: 'Superintendencia de Industria y Comercio',
  },
  {
    id: 'sic-proteccion-datos',
    nombre: 'Protección de datos personales en la SIC',
    descripcion: 'Tus derechos y las obligaciones de quienes tratan datos.',
    etiqueta: 'Protección de datos personales',
    url: 'https://sedeelectronica.sic.gov.co/temas/proteccion-de-datos-personales',
    grupo: 'datos',
    enPie: null,
  },
  {
    id: 'sic-denuncias-habeas-data',
    nombre: 'Denuncias de habeas data en la SIC',
    descripcion:
      'Presenta una queja por el tratamiento de tus datos, después de hacer tu consulta o tu reclamo ante el responsable.',
    etiqueta: 'Denuncias de habeas data y protección de datos personales',
    url: 'https://sedeelectronica.sic.gov.co/atencion-y-servicios-a-la-ciudadania/servicios/denuncias-de-habeas-data-y-proteccion-de-datos-personales',
    grupo: 'datos',
    enPie: null,
  },
  {
    id: 'convertic',
    nombre: 'ConVerTIC (MinTIC)',
    descripcion: 'Descarga gratis el lector de pantalla JAWS y el magnificador de pantalla ZoomText.',
    etiqueta: 'www.convertic.gov.co',
    url: 'https://www.convertic.gov.co/',
    grupo: 'accesibilidad',
    enPie: 'ConVerTIC',
  },
  {
    id: 'signos-en-red',
    nombre: 'Signos en Red (MinTIC)',
    descripcion: 'Servicio gratuito de interpretación en Lengua de Señas Colombiana. Teléfono: 601 665 1304.',
    etiqueta: 'Noticia del MinTIC sobre Signos en Red',
    url: 'https://mintic.gov.co/portal/inicio/Sala-de-prensa/Noticias/405731:Signos-en-Red-ya-presta-sus-servicios-a-la-comunidad-sorda-de-Colombia',
    grupo: 'accesibilidad',
    enPie: 'Signos en Red',
  },
  {
    id: 'gov-co',
    nombre: 'GOV.CO',
    descripcion: 'Portal Único del Estado colombiano, con trámites y servicios de las entidades públicas.',
    etiqueta: 'www.gov.co',
    url: 'https://www.gov.co/',
    grupo: 'estado',
    enPie: 'GOV.CO',
  },
  {
    id: 'quipux',
    nombre: 'Quipux',
    descripcion: 'Empresa que desarrolla y opera la tecnología de QTPillo.',
    etiqueta: 'www.quipux.com',
    url: 'https://www.quipux.com/',
    grupo: 'operador',
    enPie: null,
  },
];

/** Enlace oficial por id; lanza si no existe (error de programación, lo detecta la spec). */
export function enlaceOficial(id: string): EnlaceOficial {
  const enlace = ENLACES_OFICIALES.find((e) => e.id === id);
  if (!enlace) throw new Error(`Enlace oficial desconocido: ${id}`);
  return enlace;
}
