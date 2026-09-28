/**
 * Texto de `/contacto` y plazos de respuesta (texto base auditado: `contenido/contacto.md`). Los canales y la sede
 * vienen de `compartido/institucional/contacto-institucional.ts`; aquí solo lo que se explica y los plazos que fija la
 * ley, en días hábiles.
 */

/** «Lo esencial», en lectura fácil: lo primero es que los canales son de demostración. */
export const ESENCIAL_CONTACTO: readonly string[] = [
  'Los canales de esta página son de demostración del piloto: todavía no reciben mensajes ni llamadas.',
  'Cuando los canales estén activos, podrás escribirnos, llamarnos o visitarnos para presentar peticiones, quejas, reclamos, sugerencias y denuncias.',
  'La ley fija el plazo para responder: 15 días hábiles para una petición general.',
  'Para temas de tus datos personales, usa el canal de protección de datos.',
  'QTPillo no atiende emergencias: llama al 123.',
];

export interface TipoPqrsd {
  readonly tipo: string;
  readonly significado: string;
}

export const TIPOS_PQRSD: readonly TipoPqrsd[] = [
  { tipo: 'Petición', significado: 'pides información, documentos o que hagamos algo.' },
  { tipo: 'Queja', significado: 'nos cuentas que no estás conforme con la atención o con la conducta de alguien del equipo.' },
  { tipo: 'Reclamo', significado: 'nos cuentas que no estás conforme con el servicio o con una decisión.' },
  { tipo: 'Sugerencia', significado: 'nos das una idea para mejorar.' },
  { tipo: 'Denuncia', significado: 'nos informas sobre una posible irregularidad.' },
];

export interface PlazoRespuesta {
  readonly caso: string;
  readonly diasHabiles: number;
}

/** Ley 1755 de 2015, artículo 14: días hábiles desde que se recibe la petición. */
export const PLAZOS_PQRSD: readonly PlazoRespuesta[] = [
  { caso: 'Petición general, queja, reclamo, sugerencia o denuncia', diasHabiles: 15 },
  { caso: 'Petición de documentos o de información', diasHabiles: 10 },
  { caso: 'Consulta sobre temas a nuestro cargo', diasHabiles: 30 },
];

/** Ley 1755 de 2015, artículo 14: la ampliación nunca supera el doble del plazo inicial. */
export const AMPLIACION_PQRSD =
  'Si no podemos responder a tiempo, te avisamos antes de que venza el plazo, te explicamos por qué y te decimos cuándo responderemos. Ese plazo no puede ser mayor al doble del plazo inicial.';

export interface PlazoDatos {
  readonly diasHabiles: number;
  /** Días hábiles que se pueden sumar, avisando antes de que venza el plazo. */
  readonly ampliacion: number;
}

/** Ley 1581 de 2012, artículos 14 (consultas) y 15 (reclamos). */
export const PLAZOS_DATOS: { readonly consultas: PlazoDatos; readonly reclamos: PlazoDatos } = {
  consultas: { diasHabiles: 10, ampliacion: 5 },
  reclamos: { diasHabiles: 15, ampliacion: 8 },
};

/** Plazo de respuesta a un reporte de barreras de accesibilidad (el de una petición general). */
export const PLAZO_ACCESIBILIDAD = 15;

export const QUE_INCLUIR: readonly string[] = [
  'Tu nombre y un correo o una dirección para responderte.',
  'Qué pides o qué pasó, con la fecha y el lugar.',
  'El número de expediente, si tu petición es sobre un reporte. Por ejemplo: QTP-2026-000123.',
  'Los documentos o pantallazos que quieras aportar.',
  'Nunca incluyas el enlace ni el código de acceso que recibas por correo.',
];

/** «Petición de documentos o de información: 10 días hábiles.» */
export function textoPlazo(plazo: PlazoRespuesta): string {
  return `${plazo.caso}: ${plazo.diasHabiles} días hábiles.`;
}

/** «te respondemos en 10 días hábiles, ampliables hasta 5 días hábiles más.» */
export function textoPlazoDatos(plazo: PlazoDatos): string {
  return `te respondemos en ${plazo.diasHabiles} días hábiles, ampliables hasta ${plazo.ampliacion} días hábiles más.`;
}
