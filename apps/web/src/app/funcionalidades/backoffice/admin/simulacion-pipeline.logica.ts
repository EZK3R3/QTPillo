import { ETIQUETA_ETAPA } from '../expediente/trazabilidad.logica';

/**
 * Explicación general del pipeline de análisis (E6.2): módulo puro, sin Angular ni red, que es la única
 * fuente de los textos de la vista `Simulación`. Agrupa las 16 etapas vigentes del motor en 7 fases
 * comprensibles para una persona no técnica (`docs/arquitectura/sistema-antifraude.md` §9.2), sin
 * reordenarlas ni inventar etapas nuevas.
 *
 * Las comprobaciones de cada fase reutilizan `ETIQUETA_ETAPA` (la misma fuente que la trazabilidad por
 * expediente) para que un cambio de nombre en el proceso no derive en dos vocabularios distintos.
 */

export interface PasoPipeline {
  readonly id: 'recepcion' | 'integridad' | 'contexto' | 'forense' | 'escena' | 'puntaje' | 'decision';
  readonly titulo: string;
  readonly queHace: string;
  readonly queNoHace: string;
  readonly comprobaciones: readonly string[];
}

export const PASOS_PIPELINE: readonly PasoPipeline[] = [
  {
    id: 'recepcion',
    titulo: 'Se recibe el reporte y se abre el expediente',
    queHace: 'Se registra el aviso con la hora de Bogotá, se le asigna su número de expediente y se pone en cola el primer análisis.',
    queNoHace: 'Nadie decide nada todavía: el caso solo queda registrado y en espera.',
    comprobaciones: ['Registro del aviso', 'Número de expediente', 'Primer análisis en cola'],
  },
  {
    id: 'integridad',
    titulo: 'Se comprueba que la foto llegó intacta',
    queHace: 'Se verifica que la imagen es la misma que salió del teléfono y que sus datos internos son coherentes.',
    queNoHace: 'Si algo no coincide, no se inventa un resultado: el caso se informa y se reintenta.',
    comprobaciones: [ETIQUETA_ETAPA.integridad, ETIQUETA_ETAPA.exif_gps],
  },
  {
    id: 'contexto',
    titulo: 'Se revisa si el momento y el lugar cuadran',
    queHace: 'Se contrasta lo declarado con la posición del sol, el clima y el mapa del momento.',
    queNoHace: 'Una sola coincidencia no alcanza: todo se evalúa en conjunto.',
    comprobaciones: [ETIQUETA_ETAPA.contexto],
  },
  {
    id: 'forense',
    titulo: 'Se busca manipulación o reutilización',
    queHace: 'Se analiza si la imagen fue generada por IA, re-fotografiada de una pantalla, pegada de otra foto o ya usada en otro reporte; cuando corresponde se genera un mapa forense.',
    queNoHace: 'Ninguna de estas comprobaciones decide sola: solo aportan señales.',
    comprobaciones: [ETIQUETA_ETAPA.duplicados, ETIQUETA_ETAPA.recaptura, ETIQUETA_ETAPA.ia_generada, ETIQUETA_ETAPA.splicing],
  },
  {
    id: 'escena',
    titulo: 'Se protegen los datos y se lee la escena',
    queHace: 'Se difuminan rostros y placas de terceros, se detectan vehículos, se lee la placa y se consulta solo su vigencia técnica, nunca el propietario.',
    queNoHace: 'La imagen sin difuminar no se usa para el análisis visual.',
    comprobaciones: [ETIQUETA_ETAPA.redaccion, ETIQUETA_ETAPA.deteccion, ETIQUETA_ETAPA.ocr_placa, ETIQUETA_ETAPA.runt, ETIQUETA_ETAPA.motor_reglas],
  },
  {
    id: 'puntaje',
    titulo: 'Se calcula un puntaje explicable',
    queHace: 'Cada señal aporta o penaliza según su peso; el reporte vale lo que su foto menos confiable. Menos de 40 se descarta, de 40 a 69 pasa a revisión reforzada y 70 o más significa evidencia auténtica según la IA.',
    queNoHace: 'Ningún puntaje aprueba un caso: solo una persona decide.',
    comprobaciones: [ETIQUETA_ETAPA.clasificacion_vlm, ETIQUETA_ETAPA.embeddings, ETIQUETA_ETAPA.miniatura, ETIQUETA_ETAPA.score],
  },
  {
    id: 'decision',
    titulo: 'Una persona decide y el caso se cierra',
    queHace: 'Una persona revisa todo y aprueba, rechaza, devuelve para un nuevo análisis o marca duplicado, siempre con un motivo escrito. Al final, la retención borra las imágenes y anonimiza los datos, conservando la cadena de custodia.',
    queNoHace: 'Un duplicado no es un fraude y un descarte no acusa a nadie: al ciudadano se le dice No verificable o No procede.',
    comprobaciones: [],
  },
];

export const NOTA_VIGENCIA_PIPELINE = 'Explicación general del proceso vigente a 2026-09. El detalle técnico vive en docs/arquitectura/guia-estados.md.';
