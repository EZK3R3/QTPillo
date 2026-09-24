/**
 * Orientación práctica por código: qué conviene que se vea en la foto para que una persona pueda
 * valorar la evidencia. NO es texto legal ni amplía la norma; la descripción, el artículo y la fuente
 * de cada infracción salen siempre de la base. Solo se muestra para códigos que la base devuelve.
 */
export interface GuiaFoto {
  /** Literal al que se refiere la guía, cuando la infracción se reporta por un literal concreto. */
  readonly literal?: string;
  readonly debeVerse: readonly string[];
}

export const GUIA_FOTO: Readonly<Record<string, GuiaFoto>> = {
  'C.02': {
    debeVerse: [
      'El vehículo completo y el lugar donde está detenido.',
      'Lo que muestra que ahí no se puede estacionar: la señal, el andén, la zona reservada, la doble fila o la distancia a la acera o a la esquina.',
      'La placa, si se alcanza a ver desde donde estás.',
    ],
  },
  'C.03': {
    debeVerse: [
      'El vehículo detenido sobre la calzada, el cruce o el paso peatonal.',
      'Lo que queda bloqueado: el paso de otros vehículos o de las personas.',
      'Una referencia del lugar, como la esquina, el semáforo o la nomenclatura.',
    ],
  },
  'C.14': {
    debeVerse: [
      'La placa completa y legible: un dígito decide si hay restricción ese día.',
      'El vehículo circulando por la vía, no estacionado.',
      'No necesitas anotar la hora: la registra el sistema al recibir tu reporte.',
    ],
  },
  'C.24': {
    literal: 'e',
    debeVerse: [
      'La motocicleta en la vía.',
      'Quien conduce o acompaña sin casco. Su rostro se difumina antes de que alguien revise la foto.',
      'La placa de la moto, si es visible.',
    ],
  },
  'B.03': {
    debeVerse: [
      'La parte del vehículo donde debería ir la placa.',
      'Que se note si la placa falta, está tapada, doblada o no se puede leer.',
      'El vehículo en la vía pública.',
    ],
  },
};

/** Recomendaciones de seguridad comunes a todos los códigos. */
export const CUIDADOS_AL_CAPTURAR: readonly string[] = [
  'Toma la foto desde un lugar seguro. Ningún reporte vale más que tu integridad.',
  'No confrontes ni sigas a nadie.',
];
