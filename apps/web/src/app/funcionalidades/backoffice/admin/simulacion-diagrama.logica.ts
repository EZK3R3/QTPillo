import { ETIQUETA_ETAPA } from '../expediente/trazabilidad.logica';
import { PASOS_PIPELINE, type PasoPipeline } from './simulacion-pipeline.logica';

/**
 * Modelo puro del diagrama del pipeline general (E6.2): nodos, aristas, fronteras y leyenda en el lenguaje
 * diagramático (cajas + flechas + áreas), sin Angular ni red. Es la fuente única de la geometría lógica de la
 * vista `Simulación`; el componente solo le pone coordenadas.
 *
 * Los textos ciudadanos no se inventan aquí: los títulos y el detalle de las cinco etapas del análisis salen de
 * `PASOS_PIPELINE`, y sus comprobaciones técnicas se nombran con `ETIQUETA_ETAPA` (la misma fuente que la
 * trazabilidad por expediente), de modo que un cambio de nombre en el proceso no derive en dos vocabularios.
 */

export type IdFrontera = 'origen' | 'ingesta' | 'analisis' | 'decision-cierre';

export interface NodoDiagrama {
  readonly id: string;
  readonly titulo: string;
  readonly detalle: string;
  readonly frontera: IdFrontera;
  /** Un actor del proceso (persona), no una etapa del motor. */
  readonly actor?: boolean;
  /** Aporte de señal adosado a una frontera, sin flecha propia del flujo (PixelGuard/NeuroCNT). */
  readonly anotacion?: boolean;
  /** Etapas técnicas del motor que agrupa el nodo, con las etiquetas de `ETIQUETA_ETAPA`. */
  readonly etapas?: readonly string[];
}

export interface AristaDiagrama {
  readonly desde: string;
  readonly hasta: string;
  readonly etiqueta?: string;
  /** Aporte de señal (punteado), distinto del flujo general (sólido). */
  readonly punteada?: boolean;
}

export interface FronteraDiagrama {
  readonly id: IdFrontera;
  readonly titulo: string;
  readonly descripcion: string;
}

export interface LeyendaDiagrama {
  readonly simbolo: string;
  readonly significado: string;
}

export interface ResultadoValidacionDiagrama {
  readonly valido: boolean;
  readonly errores: readonly string[];
}

export const FRONTERAS_DIAGRAMA: readonly FronteraDiagrama[] = [
  { id: 'origen', titulo: 'Origen ciudadano', descripcion: 'La persona y su teléfono.' },
  { id: 'ingesta', titulo: 'Ingesta y cola', descripcion: 'La puerta de entrada y la cola de trabajo.' },
  { id: 'analisis', titulo: 'Análisis automático', descripcion: 'El motor y sus etapas de comprobación.' },
  { id: 'decision-cierre', titulo: 'Decisión y cierre', descripcion: 'La revisión humana y el cierre del caso.' },
];

/** Las cinco etapas técnicas que el diagrama debe representar, en el orden del motor. */
export const ETAPAS_DIAGRAMA = ['integridad', 'contexto', 'forense', 'escena', 'puntaje'] as const;

export const ID_ANOTACION = 'pixelguard-neurocnt';

const FASE_POR_ID = new Map<string, PasoPipeline>(PASOS_PIPELINE.map((p) => [p.id, p]));

/** Título ciudadano de una fase reutilizando `PASOS_PIPELINE`; el id como reserva si la fase no existe. */
const tituloDeFase = (id: string): string => FASE_POR_ID.get(id)?.titulo ?? id;

/** Detalle de una fase reutilizando `PASOS_PIPELINE`; cadena vacía como reserva si la fase no existe. */
const detalleDeFase = (id: string): string => FASE_POR_ID.get(id)?.queHace ?? '';

export const NODOS_DIAGRAMA: readonly NodoDiagrama[] = [
  {
    id: 'ciudadano-pwa',
    titulo: 'Ciudadano con la PWA',
    detalle: 'Reporta con su teléfono; puede enviar sin conexión y se sincroniza cuando hay señal.',
    frontera: 'origen',
    actor: true,
  },
  {
    id: 'api-ingesta',
    titulo: 'API e ingesta',
    detalle: 'Recibe el aviso y la evidencia, valida el envío y le asigna su número de expediente.',
    frontera: 'ingesta',
  },
  {
    id: 'cola-base',
    titulo: 'Cola y base de datos',
    detalle: 'Guarda el expediente y pone en cola el primer análisis para que no se pierda.',
    frontera: 'ingesta',
  },
  {
    id: 'worker',
    titulo: 'Worker de análisis',
    detalle: 'Toma el expediente en cola y ejecuta las etapas automáticas en orden.',
    frontera: 'analisis',
  },
  {
    id: 'integridad',
    titulo: tituloDeFase('integridad'),
    detalle: detalleDeFase('integridad'),
    frontera: 'analisis',
    etapas: [ETIQUETA_ETAPA.integridad, ETIQUETA_ETAPA.exif_gps],
  },
  {
    id: 'contexto',
    titulo: tituloDeFase('contexto'),
    detalle: detalleDeFase('contexto'),
    frontera: 'analisis',
    etapas: [ETIQUETA_ETAPA.contexto],
  },
  {
    id: 'forense',
    titulo: tituloDeFase('forense'),
    detalle: detalleDeFase('forense'),
    frontera: 'analisis',
    etapas: [ETIQUETA_ETAPA.duplicados, ETIQUETA_ETAPA.recaptura, ETIQUETA_ETAPA.ia_generada, ETIQUETA_ETAPA.splicing],
  },
  {
    id: 'escena',
    titulo: tituloDeFase('escena'),
    detalle: detalleDeFase('escena'),
    frontera: 'analisis',
    etapas: [
      ETIQUETA_ETAPA.redaccion,
      ETIQUETA_ETAPA.deteccion,
      ETIQUETA_ETAPA.ocr_placa,
      ETIQUETA_ETAPA.runt,
      ETIQUETA_ETAPA.motor_reglas,
    ],
  },
  {
    id: 'puntaje',
    titulo: tituloDeFase('puntaje'),
    detalle: detalleDeFase('puntaje'),
    frontera: 'analisis',
    etapas: [ETIQUETA_ETAPA.clasificacion_vlm, ETIQUETA_ETAPA.embeddings, ETIQUETA_ETAPA.miniatura, ETIQUETA_ETAPA.score],
  },
  {
    id: ID_ANOTACION,
    titulo: 'PixelGuard · NeuroCNT',
    detalle:
      'PixelGuard: señales de integridad/forense/redacción · NeuroCNT: clasificación visual adicional — ninguna decide sola',
    frontera: 'analisis',
    anotacion: true,
  },
  {
    id: 'validador',
    titulo: 'Persona validadora',
    detalle: 'Revisa las señales y decide con un motivo escrito.',
    frontera: 'decision-cierre',
    actor: true,
  },
  {
    id: 'decision',
    titulo: 'Decisión',
    detalle: 'Aprueba, rechaza, devuelve para un nuevo análisis o marca duplicado.',
    frontera: 'decision-cierre',
  },
  {
    id: 'retencion',
    titulo: 'Retención',
    detalle: 'Borra las imágenes, anonimiza los datos y conserva la cadena de custodia.',
    frontera: 'decision-cierre',
  },
];

export const ARISTAS_DIAGRAMA: readonly AristaDiagrama[] = [
  { desde: 'ciudadano-pwa', hasta: 'api-ingesta', etiqueta: 'reporta' },
  { desde: 'api-ingesta', hasta: 'cola-base', etiqueta: 'encola' },
  { desde: 'cola-base', hasta: 'worker', etiqueta: 'toma el trabajo' },
  { desde: 'worker', hasta: 'integridad', etiqueta: 'verifica' },
  { desde: 'integridad', hasta: 'contexto', etiqueta: 'continúa' },
  { desde: 'contexto', hasta: 'forense', etiqueta: 'continúa' },
  { desde: 'forense', hasta: 'escena', etiqueta: 'continúa' },
  { desde: 'escena', hasta: 'puntaje', etiqueta: 'continúa' },
  { desde: 'puntaje', hasta: 'validador', etiqueta: 'entrega señales' },
  { desde: 'validador', hasta: 'decision', etiqueta: 'decide' },
  { desde: 'decision', hasta: 'retencion', etiqueta: 'cierra' },
  { desde: ID_ANOTACION, hasta: 'forense', etiqueta: 'aporta señales', punteada: true },
  { desde: ID_ANOTACION, hasta: 'escena', etiqueta: 'aporta señales', punteada: true },
  { desde: ID_ANOTACION, hasta: 'puntaje', etiqueta: 'aporta señales', punteada: true },
];

export const LEYENDA_DIAGRAMA: readonly LeyendaDiagrama[] = [
  { simbolo: 'Caja', significado: 'una etapa del análisis o un actor que participa.' },
  { simbolo: 'Frontera', significado: 'un área de responsabilidad del proceso.' },
  { simbolo: 'Flecha sólida', significado: 'el flujo general, siempre hacia la decisión.' },
  { simbolo: 'Flecha punteada', significado: 'aportes de señal de PixelGuard y NeuroCNT; ninguna decide sola.' },
];

export const NOTA_DIAGRAMA_GENERAL =
  'Explicación general, no un caso real ni tiempo real. Bandas: <40 se descarta, 40–69 revisión reforzada, ≥70 evidencia auténtica según la IA; ningún puntaje aprueba — decide una persona.';

/** Resumen fijo del diagrama: `aria-label` del SVG y texto de su `<title>`/`<desc>`. */
export const RESUMEN_DIAGRAMA =
  'Diagrama general del análisis: ciudadano/PWA, API e ingesta, cola, worker, integridad, contexto, forense, escena, puntaje con PixelGuard y NeuroCNT, validador, decisión y retención. Explicación general, no un caso real ni tiempo real.';

/**
 * Título accesible del render auténtico de Archify (`simulacion-candidate.json` → `admin-simulacion.component.ts`).
 * El dibujo de cajas y flechas NO se autoría aquí: se genera con Archify y se integra inline; este módulo conserva
 * el modelo lógico como validador de contenido (13 nodos, 4 fronteras, 5 etapas, anotación) y las etiquetas.
 */
export const TITULO_DIAGRAMA = 'Diagrama general del pipeline de análisis de QTPillo';

/**
 * Descripción accesible del render (texto de `<desc>`): orden de la cadena y semántica de los trazos. No depende
 * del color: nombra la secuencia y distingue flecha sólida (flujo) de punteada (aporte de señal).
 */
export const DESCRIPCION_DIAGRAMA =
  'Orden: ciudadano y PWA, API e ingesta, cola y base, worker, integridad, contexto, forense, escena y puntaje con aportes de señal de PixelGuard y NeuroCNT, validador, decisión y retención. Flecha sólida indica flujo general; flecha punteada indica aporte de señal, no decisión. Explicación general, no un caso real ni tiempo real.';


/** Los ids de los nodos en el orden del flujo. */
export function ordenNodos(nodos: readonly NodoDiagrama[] = NODOS_DIAGRAMA): readonly string[] {
  return nodos.map((nodo) => nodo.id);
}

/** true si el grafo dirigido de aristas tiene un ciclo alcanzable desde algún nodo. */
function hayCiclo(nodos: readonly NodoDiagrama[], aristas: readonly AristaDiagrama[]): boolean {
  const salidas = new Map<string, string[]>();
  for (const nodo of nodos) salidas.set(nodo.id, []);
  for (const arista of aristas) salidas.get(arista.desde)?.push(arista.hasta);
  const estado = new Map<string, 'visitando' | 'hecho'>();
  const visitar = (id: string): boolean => {
    if (estado.get(id) === 'visitando') return true;
    if (estado.get(id) === 'hecho') return false;
    estado.set(id, 'visitando');
    for (const siguiente of salidas.get(id) ?? []) if (visitar(siguiente)) return true;
    estado.set(id, 'hecho');
    return false;
  };
  return nodos.some((nodo) => visitar(nodo.id));
}

/**
 * Valida la coherencia del diagrama: ids únicos, aristas sobre nodos existentes, sin ciclos ni autoenlaces,
 * fronteras existentes y usadas, las cinco etapas presentes con sus comprobaciones y la anotación marcada.
 * Devuelve los errores (vacío = válido); admite el diagrama vigente o uno inyectado para probar la regresión.
 */
export function validarDiagrama(
  nodos: readonly NodoDiagrama[] = NODOS_DIAGRAMA,
  aristas: readonly AristaDiagrama[] = ARISTAS_DIAGRAMA,
  fronteras: readonly FronteraDiagrama[] = FRONTERAS_DIAGRAMA,
): ResultadoValidacionDiagrama {
  const errores: string[] = [];
  const ids = new Set(nodos.map((nodo) => nodo.id));
  if (ids.size !== nodos.length) errores.push('Hay ids de nodo repetidos.');
  for (const arista of aristas) {
    if (!ids.has(arista.desde)) errores.push(`La arista ${arista.desde}→${arista.hasta} sale de un nodo inexistente.`);
    if (!ids.has(arista.hasta)) errores.push(`La arista ${arista.desde}→${arista.hasta} llega a un nodo inexistente.`);
    if (arista.desde === arista.hasta) errores.push(`La arista ${arista.desde} se conecta consigo misma.`);
  }
  const idsFrontera = new Set(fronteras.map((frontera) => frontera.id));
  for (const nodo of nodos) {
    if (!idsFrontera.has(nodo.frontera)) errores.push(`El nodo ${nodo.id} usa una frontera inexistente.`);
  }
  for (const frontera of fronteras) {
    if (!nodos.some((nodo) => nodo.frontera === frontera.id)) errores.push(`La frontera ${frontera.id} no tiene nodos.`);
  }
  for (const etapa of ETAPAS_DIAGRAMA) {
    const nodo = nodos.find((nodo) => nodo.id === etapa);
    if (!nodo) errores.push(`Falta la etapa ${etapa}.`);
    else if (!nodo.etapas?.length) errores.push(`La etapa ${etapa} no declara sus comprobaciones.`);
  }
  const anotacion = nodos.find((nodo) => nodo.id === ID_ANOTACION);
  if (!anotacion) errores.push('Falta el nodo de anotación PixelGuard/NeuroCNT.');
  else if (!anotacion.anotacion) errores.push('El nodo PixelGuard/NeuroCNT debe marcarse como anotación.');
  const conArista = new Set<string>();
  for (const arista of aristas) {
    conArista.add(arista.desde);
    conArista.add(arista.hasta);
  }
  for (const nodo of nodos) {
    if (!conArista.has(nodo.id)) errores.push(`El nodo ${nodo.id} no participa de ninguna arista.`);
  }
  if (hayCiclo(nodos, aristas)) errores.push('El diagrama tiene un ciclo: el flujo no puede volver atrás.');
  return { valido: errores.length === 0, errores };
}
