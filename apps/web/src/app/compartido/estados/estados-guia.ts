import type { Database } from '@contratos/generated/database.types';

import { presentarEstado, type EstadoReporte, type TonoEstado } from '../ui/estados';
import { accionesPermitidas, type AccionDecision } from './acciones-decision';

/**
 * Guía de estados y eventos del expediente para la UI: una adaptación operativa, en lenguaje de revisión, de
 * `docs/arquitectura/guia-estados.md` (§2, §3 y §4). La documentación técnica conserva el detalle de procesos,
 * firmas, triggers, campos y mecanismos internos; esta fuente ofrece una única redacción no técnica para la
 * aplicación, la misma para validadores y administración. Dos campos NO se copian: la etiqueta ciudadana sale de
 * `presentarEstado()` (diseno-marca.md §5.1) y las acciones de decisión de `accionesPermitidas()`; así no pueden
 * divergir de lo que pintan el portal y el formulario de decisión. Los tipos vienen del enum generado: un valor nuevo
 * en `estado_reporte`, `estado_analisis` o `accion_custodia` rompe la compilación de los `Record` y las pruebas de
 * exhaustividad de `estados-guia.spec.ts`.
 *
 * Audiencia: el personal (validación y administración). El ciudadano solo ve la etiqueta ciudadana; nada de esta guía
 * (hitos, qué comprobar, cuándo pedir ayuda) se muestra en el portal.
 */

export type EstadoAnalisis = Database['public']['Enums']['estado_analisis'];
export type AccionCustodia = Database['public']['Enums']['accion_custodia'];

/** Rótulo compartido: las acciones de un estado son posibilidades, no permisos garantizados. */
export const ROTULO_ACCIONES_POSIBLES = 'Decisiones posibles en este estado';

/** Aclaración fija que acompaña al rótulo de acciones en todas las superficies de la aplicación. */
export const ACLARACION_ACCIONES_POSIBLES =
  'Son decisiones que pueden corresponder a este estado; la disponibilidad depende del caso y de tus permisos.';

/** Estado de un hito esperado de la cadena: presente o todavía no registrado (nunca una falla). */
export const ROTULO_HITO_REGISTRADO = 'Registrado';
export const ROTULO_HITO_PENDIENTE = 'Todavía no registrado';

/** Orientación única ante hitos que aún no aparecen; la ausencia no es una falla. */
export const ORIENTACION_EVENTOS_PENDIENTES =
  'Algunos hitos aparecen solo cuando el caso llega a esa etapa. Que todavía no estén registrados no significa automáticamente que haya un problema. Si necesitas más información, contacta con administración para que te ayude o te derive con una persona técnica.';

export interface GuiaEstado {
  readonly estado: EstadoReporte;
  /** Etiqueta del personal (guia-estados.md §2.1). */
  readonly etiqueta_personal: string;
  /** Derivada de `presentarEstado()`: la que ve el ciudadano. */
  readonly etiqueta_ciudadana: string;
  readonly tono: TonoEstado;
  /** Qué está pasando para quien revisa, sin detalle interno. */
  readonly significado: string;
  /** Explicación humana de origen: «el sistema» o «una persona que revisa». */
  readonly actualizado_por: string;
  /** Acción observable o espera. */
  readonly que_hacer: readonly string[];
  /** Límite operativo de la revisión. */
  readonly que_no_hacer: readonly string[];
  /** Derivadas de `accionesPermitidas()`: posibilidades, no permisos garantizados. */
  readonly acciones_permitidas: readonly AccionDecision[];
  /** Resultado esperado, sin prometer disponibilidad de decisión. */
  readonly siguiente_paso: string;
  readonly eventos_custodia: readonly AccionCustodia[];
}

export interface GuiaEstadoAnalisis {
  readonly estado: EstadoAnalisis;
  /** Etiqueta humana del estado de la corrida. */
  readonly etiqueta: string;
  readonly significado: string;
  readonly que_hacer: string;
  readonly que_no_hacer: string;
}

export interface GuiaEventoCustodia {
  readonly accion: AccionCustodia;
  readonly que_ocurrio: string;
  readonly que_comprobar: string;
  /** Orientación a administración cuando algo no cuadra; la ausencia del hito no es una falla. */
  readonly cuando_pedir_ayuda: string;
  /** Solo `decision_registrada` puede llevar firma; se conserva para la semántica y las pruebas. */
  readonly firmado: boolean;
}

type FichaEstado = Omit<GuiaEstado, 'estado' | 'etiqueta_ciudadana' | 'tono' | 'acciones_permitidas'>;

const FICHAS: Readonly<Record<EstadoReporte, FichaEstado>> = {
  recibido: {
    etiqueta_personal: 'Recibido',
    significado: 'El reporte ya está registrado con su número de expediente y la hora en que se recibió. La revisión todavía no empieza.',
    actualizado_por: 'el sistema',
    que_hacer: ['Esperar a que el análisis comience.', 'Si tarda mucho en avanzar, consultar la trazabilidad o pedir ayuda a administración.'],
    que_no_hacer: ['Decidir: en este estado no hay decisión posible.', 'Pedir la imagen original para adelantar la revisión.', 'Volver a enviar el reporte.'],
    siguiente_paso: 'El análisis empieza y el caso pasa a «En análisis».',
    eventos_custodia: ['reporte_creado', 'expediente_asignado', 'evidencia_recibida', 'analisis_encolado'],
  },
  en_analisis: {
    etiqueta_personal: 'En análisis',
    significado: 'El análisis está revisando la evidencia: comprueba la integridad de la imagen y calcula un resultado. Todavía no hay una decisión para tomar.',
    actualizado_por: 'el sistema',
    que_hacer: ['Esperar.', 'Seguir las etapas en la trazabilidad del análisis.'],
    que_no_hacer: ['Decidir.', 'Tomar un resultado parcial como definitivo.', 'Interrumpir el análisis.'],
    siguiente_paso: 'El caso pasa a «En revisión», «Descartado por el análisis», «Duplicado» o «Error de análisis».',
    eventos_custodia: [
      'estado_cambiado',
      'analisis_iniciado',
      'evidencia_verificada',
      'evidencia_derivada_creada',
      'score_calculado',
      'clasificacion_generada',
      'neurocnt_estado',
      'evidencia_accedida',
    ],
  },
  error_analisis: {
    etiqueta_personal: 'Error de análisis',
    significado: 'El análisis no pudo completarse después de varios intentos. La evidencia está a salvo, pero no hay un resultado del análisis sobre el que decidir el fondo del caso.',
    actualizado_por: 'el sistema',
    que_hacer: [
      'Consultar el motivo del error en la trazabilidad.',
      'En el primer error, una vez corregida la causa, devolver el caso con categoría y motivo para que se analice de nuevo.',
      'Si el nuevo análisis también falla, rechazar sin resultado del análisis, con la categoría «Evidencia insuficiente» u «Otro» y un motivo que explique el cierre: es la única salida.',
    ],
    que_no_hacer: [
      'Aprobar o marcar como duplicado.',
      'Rechazar en el primer error: primero se devuelve para un nuevo análisis.',
      'Rechazar con una categoría que acuse manipulación o que diga que no hubo infracción: sin resultado del análisis no hay con qué sostenerla.',
      'Devolver una y otra vez sin corregir la causa.',
      'Pedir que alguien cambie el estado del caso a mano para saltar el análisis.',
    ],
    siguiente_paso: 'Si una persona devuelve el caso, se analiza de nuevo. Si ese nuevo análisis también falla, una persona lo rechaza y el caso se cierra.',
    eventos_custodia: ['analisis_fallido', 'estado_cambiado', 'decision_registrada', 'analisis_encolado'],
  },
  en_revision: {
    etiqueta_personal: 'En revisión',
    significado: 'El análisis terminó y el caso espera una decisión humana. Un resultado favorable de la IA no equivale a una aprobación: la decisión la toma una persona.',
    actualizado_por: 'el sistema',
    que_hacer: [
      'Revisar la imagen redactada, el resultado del análisis, la propuesta de código con sus soportes, el contexto de la captura, los metadatos y la cadena.',
      'Confirmar código y literal uno mismo.',
      'Decidir con un motivo.',
    ],
    que_no_hacer: [
      'Aprobar solo por el resultado de la IA, sin revisar.',
      'Decidir un reporte que tú mismo creaste.',
      'Pedir la imagen original sin motivo.',
      'Compartir la placa fuera del backoffice.',
    ],
    siguiente_paso: 'Una decisión humana.',
    eventos_custodia: ['score_calculado', 'clasificacion_generada', 'estado_cambiado', 'evidencia_accedida'],
  },
  devuelto: {
    etiqueta_personal: 'Devuelto a análisis',
    significado: 'Una persona devolvió el caso para que se analice otra vez. Devolver no es una decisión final: el caso sigue en revisión.',
    actualizado_por: 'una persona que revisa',
    que_hacer: ['Esperar el nuevo análisis.', 'Cuando vuelva a «En revisión», comparar con el análisis anterior.'],
    que_no_hacer: ['Decidir con el análisis anterior.', 'Devolver otra vez antes de que termine el nuevo análisis.'],
    siguiente_paso: 'El análisis vuelve a empezar.',
    eventos_custodia: ['decision_registrada', 'estado_cambiado', 'analisis_encolado'],
  },
  aprobado: {
    etiqueta_personal: 'Aprobado',
    significado: 'Una persona confirmó la infracción con su código y su literal. La decisión quedó registrada y es definitiva.',
    actualizado_por: 'una persona que revisa',
    que_hacer: ['Consultar el registro de la decisión y, si corresponde, su sello de tiempo.'],
    que_no_hacer: ['Registrar otra decisión: el caso ya está cerrado.', 'Reabrir el caso por otro camino.'],
    siguiente_paso: 'El expediente se conserva hasta que venza el plazo de retención.',
    eventos_custodia: ['decision_registrada', 'estado_cambiado', 'sello_solicitado', 'sello_confirmado'],
  },
  rechazado: {
    etiqueta_personal: 'Rechazado',
    significado:
      'Una persona concluyó que la infracción no procede: al revisar el caso o, cuando un nuevo análisis también falló, al cerrarlo sin resultado del análisis. Al ciudadano se le comunica «No procede», sin acusación.',
    actualizado_por: 'una persona que revisa',
    que_hacer: ['Consultar el registro de la decisión y, si corresponde, su sello de tiempo.'],
    que_no_hacer: ['Comunicar al ciudadano el motivo interno o la categoría.'],
    siguiente_paso: 'El expediente se conserva hasta que venza el plazo de retención.',
    eventos_custodia: ['decision_registrada', 'estado_cambiado', 'sello_solicitado', 'sello_confirmado'],
  },
  duplicado: {
    etiqueta_personal: 'Duplicado',
    significado: 'El hecho ya había sido reportado. El caso queda enlazado al expediente original.',
    actualizado_por: 'el sistema o una persona que revisa',
    que_hacer: ['Revisar el expediente original enlazado.'],
    que_no_hacer: ['Tratarlo como fraude: un duplicado es otra foto del mismo hecho.'],
    siguiente_paso: 'El expediente se conserva hasta que venza el plazo de retención.',
    eventos_custodia: ['duplicado_marcado', 'estado_cambiado', 'decision_registrada'],
  },
  descartado: {
    etiqueta_personal: 'Descartado por el análisis',
    significado: 'El análisis concluyó que el caso no requiere revisión y no pasó por una decisión humana.',
    actualizado_por: 'el sistema',
    que_hacer: ['Usarlo como referencia de calidad del análisis.', 'Si un descarte parece equivocado, reportarlo a administración.'],
    que_no_hacer: ['Presentarlo como fraude probado.', 'Intentar reprocesarlo por fuera del flujo.'],
    siguiente_paso: 'El expediente se conserva hasta que venza el plazo de retención.',
    eventos_custodia: ['score_calculado', 'estado_cambiado'],
  },
  purgado: {
    etiqueta_personal: 'Purgado por retención',
    significado: 'Por retención se borraron las imágenes originales y se anonimizaron los datos personales. La cadena de custodia se conserva íntegra.',
    actualizado_por: 'el sistema',
    que_hacer: ['Verificar la integridad del expediente por su número si hace falta.'],
    que_no_hacer: ['Esperar ver imágenes o ubicación.', 'Interpretar la falta de imágenes como una pérdida de integridad.'],
    siguiente_paso: 'Ninguno: es un estado final.',
    eventos_custodia: ['retencion_solicitada', 'retencion_evidencia_borrada', 'retencion_datos_anonimizados', 'reporte_purgado'],
  },
};

const conDerivados = (estado: EstadoReporte): GuiaEstado => {
  const presentacion = presentarEstado(estado);
  return {
    estado,
    ...FICHAS[estado],
    etiqueta_ciudadana: presentacion.etiqueta,
    tono: presentacion.tono,
    acciones_permitidas: accionesPermitidas(estado),
  };
};

/** Ficha por estado del reporte (guia-estados.md §2), con etiqueta ciudadana y acciones derivadas. */
export const GUIA_ESTADOS: Readonly<Record<EstadoReporte, GuiaEstado>> = Object.fromEntries(
  (Object.keys(FICHAS) as EstadoReporte[]).map((estado) => [estado, conDerivados(estado)]),
) as Record<EstadoReporte, GuiaEstado>;

/** Ficha del estado o `null` si el valor no pertenece al enum. */
export function guiaEstado(estado: string | null | undefined): GuiaEstado | null {
  if (!estado) return null;
  return (GUIA_ESTADOS as Readonly<Record<string, GuiaEstado>>)[estado] ?? null;
}

/** Etiqueta del personal; un valor fuera del enum se presenta como «Sin estado». */
export function etiquetaPersonal(estado: string | null | undefined): string {
  return guiaEstado(estado)?.etiqueta_personal ?? 'Sin estado';
}

/**
 * Transiciones permitidas del ciclo de vida (guia-estados.md §1): cualquier otra la aborta la base con
 * `transicion_no_permitida`. La interfaz la usa para marcar como alarma un `estado_cambiado` fuera del diagrama.
 */
export const TRANSICIONES: Readonly<Record<EstadoReporte, readonly EstadoReporte[]>> = {
  recibido: ['en_analisis', 'duplicado'],
  en_analisis: ['en_revision', 'descartado', 'error_analisis', 'duplicado'],
  // `rechazado`: decisión humana tras un reanálisis fallido (guia-estados.md §1), sin resultado del análisis.
  error_analisis: ['en_analisis', 'devuelto', 'rechazado'],
  en_revision: ['aprobado', 'rechazado', 'devuelto', 'duplicado'],
  devuelto: ['en_analisis'],
  aprobado: ['purgado'],
  rechazado: ['purgado'],
  descartado: ['purgado'],
  duplicado: ['purgado'],
  purgado: [],
};

/** ¿Está `de → a` en el diagrama? Valores fuera del enum → false. */
export function transicionPermitida(de: string, a: string): boolean {
  const destinos = (TRANSICIONES as Readonly<Record<string, readonly string[]>>)[de];
  return !!destinos && destinos.includes(a);
}

export interface ReglaNunca {
  readonly regla: string;
  readonly porque: string;
}

/** «Qué no hacer nunca» (guia-estados.md §7), para la guía completa del backoffice. */
export const GUIA_NUNCA: readonly ReglaNunca[] = [
  { regla: 'Nunca cambiar el estado del reporte a mano', porque: 'El caso solo avanza por sus pasos previstos; si hay que analizarlo de nuevo, se devuelve.' },
  { regla: 'Nunca decidir sin motivo', porque: 'Toda decisión exige un motivo escrito; queda registrado junto con la decisión y forma parte de la cadena de custodia.' },
  { regla: 'Ningún score aprueba', porque: 'El resultado del análisis es una señal anti-fraude: «aceptar» no es «aprobado». Solo una persona aprueba, confirmando el código y su literal.' },
  { regla: 'Nunca decidir un reporte propio', porque: 'Nadie puede decidir sobre un reporte que creó: lo decide otra persona.' },
  { regla: 'Registrar la decisión desde la aplicación', porque: 'Es la única vía que la deja registrada correctamente en la cadena de custodia; no la registres por fuera.' },
  { regla: 'No pedir el original salvo administración con motivo', porque: 'La imagen redactada es la vista por defecto; el original tiene datos personales y cada acceso queda registrado.' },
  { regla: 'No compartir placas fuera del backoffice', porque: 'La placa en claro solo existe aquí; fuera va enmascarada.' },
  { regla: 'No mostrar al ciudadano el resultado del análisis, las señales ni los datos internos de custodia', porque: 'Permitiría calibrar falsificaciones por ensayo y error.' },
  { regla: 'No ajustar los criterios del análisis por tu cuenta', porque: 'Los criterios son comunes a todos los casos y no se cambian desde la revisión; si algo no cuadra, se reporta a administración.' },
  { regla: 'No acusar en «Descartado» ni en «Rechazado»', porque: 'Al ciudadano se le dice «No verificable» y «No procede»: nadie probó un fraude.' },
  { regla: 'No tratar una captura de galería como fraude probado', porque: 'La galería solo existe cuando el despliegue la habilita; se penaliza, pero eso no prueba un fraude.' },
];

/** Estados de la corrida de análisis (guia-estados.md §3), con su etiqueta humana. */
export const GUIA_ESTADOS_ANALISIS: Readonly<Record<EstadoAnalisis, GuiaEstadoAnalisis>> = {
  pendiente: {
    estado: 'pendiente',
    etiqueta: 'En espera',
    significado: 'El análisis todavía no ha empezado: el caso está en espera de turno.',
    que_hacer: 'Esperar; si tarda demasiado, consultar la trazabilidad o pedir ayuda a administración.',
    que_no_hacer: 'Forzar el inicio del análisis por fuera del flujo.',
  },
  en_proceso: {
    estado: 'en_proceso',
    etiqueta: 'En curso',
    significado: 'El análisis está en curso.',
    que_hacer: 'Esperar y seguir las etapas en la trazabilidad.',
    que_no_hacer: 'Interrumpirlo ni darlo por perdido mientras avanza.',
  },
  completado: {
    estado: 'completado',
    etiqueta: 'Terminado',
    significado: 'El análisis terminó con un resultado. El caso pasó a revisión o se descartó. Es un estado final.',
    que_hacer: 'Revisar el resultado en el expediente.',
    que_no_hacer: 'Reabrirlo: un análisis nuevo se inicia devolviendo el caso.',
  },
  incompleto: {
    estado: 'incompleto',
    etiqueta: 'Necesita revisión',
    significado: 'El análisis llegó al final, pero una comprobación necesaria no se pudo completar, así que todavía no hay un resultado para decidir.',
    que_hacer: 'Consultar el motivo en la trazabilidad; si el caso se devuelve, se analiza de nuevo.',
    que_no_hacer: 'Confundirlo con una evidencia fraudulenta ni forzar un resultado.',
  },
  fallido: {
    estado: 'fallido',
    etiqueta: 'No se completó',
    significado: 'El análisis no pudo completarse.',
    que_hacer: 'Consultar el motivo en la trazabilidad; si el caso se devuelve, se analiza de nuevo.',
    que_no_hacer: 'Devolver una y otra vez sin que cambie nada.',
  },
  cancelado: {
    estado: 'cancelado',
    etiqueta: 'Cancelado',
    significado: 'El análisis se canceló antes de terminar y no se retomará. Es un estado final.',
    que_hacer: 'Consultar por qué se canceló.',
    que_no_hacer: 'Contarlo como un análisis realizado: no llegó a completarse.',
  },
};

const evento = (
  accion: AccionCustodia,
  que_ocurrio: string,
  que_comprobar: string,
  cuando_pedir_ayuda: string,
): GuiaEventoCustodia => ({ accion, que_ocurrio, que_comprobar, cuando_pedir_ayuda, firmado: accion === 'decision_registrada' });

/** Eventos de la cadena de custodia (guia-estados.md §4), en lenguaje de revisión. */
export const GUIA_EVENTOS_CUSTODIA: Readonly<Record<AccionCustodia, GuiaEventoCustodia>> = {
  reporte_creado: evento(
    'reporte_creado',
    'Se creó el expediente con el aviso legal aceptado, la ciudad y el origen de la captura (en vivo, galería o desconocido).',
    'Que sea el primer evento del expediente y que el origen de la captura coincida con los metadatos.',
    'Si el origen declarado no coincide con los metadatos, pedir ayuda a administración para revisarlo.',
  ),
  expediente_asignado: evento(
    'expediente_asignado',
    'Se asignó el número de expediente.',
    'Que el número coincida con el del expediente.',
    'Si ves dos asignaciones del número o un número distinto del que muestra el expediente, pedir ayuda a administración.',
  ),
  evidencia_recibida: evento(
    'evidencia_recibida',
    'Se registró la imagen original y quedó identificada por su contenido.',
    'Que el número de imágenes originales (1 a 3) coincida con el del expediente y si quien la envió declaró su propia identificación del archivo.',
    'Si aparece un número de imágenes distinto del que muestra el expediente, pedir ayuda a administración.',
  ),
  evidencia_verificada: evento(
    'evidencia_verificada',
    'Se comprobó que la imagen original recibida es la misma que salió del dispositivo.',
    'El resultado de esa comprobación.',
    'Si el resultado indica que la imagen cambió entre el dispositivo y el servidor, pedir ayuda a administración.',
  ),
  analisis_encolado: evento(
    'analisis_encolado',
    'Se puso en cola un análisis del caso.',
    'La versión del análisis.',
    'Si ves versiones que no avanzan de una en una, pedir ayuda a administración.',
  ),
  analisis_iniciado: evento(
    'analisis_iniciado',
    'Empezó un análisis del caso.',
    'El número de intento del análisis.',
    'Si ves muchos intentos seguidos sobre el mismo análisis, pedir ayuda a administración.',
  ),
  analisis_completado: evento(
    'analisis_completado',
    'El análisis terminó con un resultado.',
    'Que exista un resultado calculado antes del cierre.',
    'Si el análisis figura como terminado sin un resultado, pedir ayuda a administración.',
  ),
  analisis_fallido: evento(
    'analisis_fallido',
    'Un intento de análisis falló o no pudo llegar a un resultado.',
    'El motivo del error en la trazabilidad.',
    'Si el mismo error se repite en cada intento, pedir ayuda a administración.',
  ),
  analisis_reintentado: evento(
    'analisis_reintentado',
    'El análisis se puso de nuevo en cola para un nuevo intento.',
    'El número de intento y la espera entre intentos.',
    'Si el análisis se reintenta sin avanzar, pedir ayuda a administración.',
  ),
  evidencia_derivada_creada: evento(
    'evidencia_derivada_creada',
    'Se creó una imagen derivada del original (redactada, miniatura o mapa forense).',
    'Que cada imagen derivada corresponda a un original del mismo expediente.',
    'Si ves una imagen derivada sin original de origen, pedir ayuda a administración.',
  ),
  score_calculado: evento(
    'score_calculado',
    'Se calculó el resultado del análisis.',
    'Que el resultado coincida con el que muestra la tarjeta del expediente.',
    'Si el resultado no coincide con el que muestra el expediente, pedir ayuda a administración.',
  ),
  clasificacion_generada: evento(
    'clasificacion_generada',
    'Se propuso un código de infracción o se registró la clasificación confirmada al aprobar.',
    'El código, su literal y de dónde salió la propuesta.',
    'Si aparece una clasificación humana sin la decisión que la respalde, pedir ayuda a administración.',
  ),
  estado_cambiado: evento(
    'estado_cambiado',
    'El estado del expediente cambió.',
    'Que el cambio siga el orden previsto del caso.',
    'Si el cambio de estado no sigue el orden previsto, pedir ayuda a administración.',
  ),
  decision_registrada: evento(
    'decision_registrada',
    'Una persona registró una decisión: qué decidió, el código confirmado y la categoría del motivo.',
    'Que quien decidió no sea la misma persona que reportó.',
    'Si la registró la misma persona que reportó, pedir ayuda a administración.',
  ),
  evidencia_accedida: evento(
    'evidencia_accedida',
    'Alguien abrió una evidencia y quedó anotado quién y con qué motivo.',
    'Que el acceso corresponda a una revisión con motivo.',
    'Si ves un acceso repetido o sin motivo, pedir ayuda a administración.',
  ),
  sello_solicitado: evento(
    'sello_solicitado',
    'Se pidió un sello de tiempo sobre el expediente.',
    'El proveedor del sello y qué se selló.',
    'Si el sello no corresponde al expediente, pedir ayuda a administración.',
  ),
  sello_confirmado: evento(
    'sello_confirmado',
    'Se confirmó el sello de tiempo.',
    'La fecha de confirmación.',
    'Si aparece una confirmación sin solicitud previa, pedir ayuda a administración.',
  ),
  duplicado_marcado: evento(
    'duplicado_marcado',
    'El expediente quedó marcado como duplicado de otro.',
    'El expediente original enlazado.',
    'Si el duplicado apunta a un expediente inexistente o a sí mismo, pedir ayuda a administración.',
  ),
  retencion_solicitada: evento(
    'retencion_solicitada',
    'Empezó el proceso de retención del expediente.',
    'El plazo de retención aplicado.',
    'Si la retención empieza antes de que el caso tenga una decisión final, pedir ayuda a administración.',
  ),
  retencion_evidencia_borrada: evento(
    'retencion_evidencia_borrada',
    'Se eliminaron las imágenes originales por retención; su identificación se conserva.',
    'Que la identificación conservada corresponda a la de la imagen original.',
    'Si aparece una eliminación sin solicitud previa, pedir ayuda a administración.',
  ),
  retencion_datos_anonimizados: evento(
    'retencion_datos_anonimizados',
    'Se anonimizaron los datos personales del expediente (descripción, ubicación, contexto, placa y motivo).',
    'Qué datos quedaron anonimizados.',
    'Si la anonimización ocurre antes de la decisión final, pedir ayuda a administración.',
  ),
  reporte_purgado: evento(
    'reporte_purgado',
    'El expediente pasó a «Purgado por retención».',
    'Que la cadena de custodia siga íntegra.',
    'Si la cadena de custodia aparece rota después de la purga, pedir ayuda a administración.',
  ),
  neurocnt_estado: evento(
    'neurocnt_estado',
    'Cambió el estado de una tarea complementaria del análisis.',
    'El estado final de esa tarea.',
    'Si esa tarea vuelve a fallar de forma definitiva, pedir ayuda a administración.',
  ),
};
