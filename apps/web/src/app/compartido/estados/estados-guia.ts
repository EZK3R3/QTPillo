import type { Database } from '@contratos/generated/database.types';

import { presentarEstado, type EstadoReporte, type TonoEstado } from '../ui/estados';
import { accionesPermitidas, type AccionDecision } from './acciones-decision';

/**
 * Guía de estados y eventos del expediente para la UI: réplica de `docs/arquitectura/guia-estados.md` (§2, §3 y §4).
 * Si ambas difieren, se corrige la que no coincida con la base. Dos campos NO se copian: la etiqueta ciudadana sale de
 * `presentarEstado()` (diseno-marca.md §5.1) y las acciones de decisión de `accionesPermitidas()`; así no pueden
 * divergir de lo que pintan el portal y el formulario de decisión. Los tipos vienen del enum generado: un valor nuevo
 * en `estado_reporte`, `estado_analisis` o `accion_custodia` rompe la compilación de los `Record` y las pruebas de
 * exhaustividad de `estados-guia.spec.ts`.
 *
 * Audiencia: el personal (validación y administración). El ciudadano solo ve la etiqueta ciudadana; nada de esta guía
 * (eventos, alarmas, qué revisar) se muestra en el portal.
 */

export type EstadoAnalisis = Database['public']['Enums']['estado_analisis'];
export type AccionCustodia = Database['public']['Enums']['accion_custodia'];

export interface GuiaEstado {
  readonly estado: EstadoReporte;
  /** Etiqueta del personal (guia-estados.md §2.1). */
  readonly etiqueta_personal: string;
  /** Derivada de `presentarEstado()`: la que ve el ciudadano. */
  readonly etiqueta_ciudadana: string;
  readonly tono: TonoEstado;
  readonly significado: string;
  readonly quien_lo_produce: string;
  readonly que_hacer: readonly string[];
  readonly que_no_hacer: readonly string[];
  /** Derivadas de `accionesPermitidas()`. */
  readonly acciones_permitidas: readonly AccionDecision[];
  readonly siguiente_paso: string;
  readonly eventos_custodia: readonly AccionCustodia[];
}

export interface GuiaEstadoAnalisis {
  readonly estado: EstadoAnalisis;
  readonly significado: string;
  readonly que_hacer: string;
  readonly que_no_hacer: string;
}

export interface GuiaEventoCustodia {
  readonly accion: AccionCustodia;
  readonly significado: string;
  readonly emisor: string;
  /** Solo `decision_registrada` puede llevar firma Ed25519 (por la API o una integración con clave configurada). */
  readonly firmado: boolean;
  readonly que_revisar: string;
  readonly alarmas: string;
}

type FichaEstado = Omit<GuiaEstado, 'estado' | 'etiqueta_ciudadana' | 'tono' | 'acciones_permitidas'>;

const FICHAS: Readonly<Record<EstadoReporte, FichaEstado>> = {
  recibido: {
    etiqueta_personal: 'Recibido',
    significado:
      'El reporte, sus originales (1 a 3) y la corrida versión 1 pendiente existen en una sola transacción. La hora probatoria es la de recepción, fijada por el servidor. Ya tiene número de expediente.',
    quien_lo_produce: 'Ingesta (crear_reporte())',
    que_hacer: [
      'Esperar a que el worker tome la corrida.',
      'Si lleva mucho tiempo sin avanzar, revisar que el worker esté en marcha y la cola (disponible_en, latido_en).',
    ],
    que_no_hacer: ['Decidir (la base lo rechaza).', 'Pedir el original para «adelantar» la revisión.', 'Reenviar el reporte desde otra cuenta.'],
    siguiente_paso: 'El worker toma la corrida y pasa a «En análisis».',
    eventos_custodia: ['reporte_creado', 'expediente_asignado', 'evidencia_recibida', 'analisis_encolado'],
  },
  en_analisis: {
    etiqueta_personal: 'En análisis',
    significado: 'El worker procesa la corrida vigente: integridad del original, PixelGuard, NeuroCNT y score.',
    quien_lo_produce: 'Worker',
    que_hacer: ['Esperar.', 'Seguir las etapas en la trazabilidad del análisis.'],
    que_no_hacer: ['Decidir.', 'Interpretar un resultado parcial como definitivo.', 'Tocar la corrida o el estado a mano.'],
    siguiente_paso: '«En revisión», «Descartado por el análisis», «Duplicado» o «Error de análisis».',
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
    significado:
      'La corrida falló en todos sus intentos. No hay decisión posible sobre el fondo; la corrida queda con su código de error como cola de mensajes muertos.',
    quien_lo_produce: 'Worker (intentos agotados)',
    que_hacer: [
      'Leer el código de error y el evento analisis_fallido.',
      'Corregida la causa (worker caído, modelo no disponible, configuración), devolver con categoría y motivo: crea la corrida N+1.',
    ],
    que_no_hacer: ['Aprobar o rechazar sin score.', 'Devolver en bucle sin corregir la causa.', 'Pedir a alguien que cambie el estado del reporte a mano.'],
    siguiente_paso: 'Una persona devuelve y el worker reprocesa con la corrida N+1.',
    eventos_custodia: ['analisis_fallido', 'estado_cambiado', 'decision_registrada', 'analisis_encolado'],
  },
  en_revision: {
    etiqueta_personal: 'En revisión',
    significado:
      'El análisis terminó con banda «revisar» o «aceptar» y espera una decisión humana. «Aceptar» significa «la IA considera auténtica la evidencia», nunca «aprobado».',
    quien_lo_produce: 'Worker (banda revisar o aceptar)',
    que_hacer: [
      'Revisar la redactada, la score card, las señales, los vetos, la propuesta de código con sus soportes normativos, el contexto de la captura, los metadatos con su procedencia y la cadena.',
      'Confirmar código y literal uno mismo.',
      'Decidir con motivo.',
    ],
    que_no_hacer: [
      'Aprobar por el score o por la propuesta de la IA sin revisar.',
      'Decidir un reporte propio.',
      'Pedir el original sin motivo.',
      'Copiar la placa fuera del backoffice.',
    ],
    siguiente_paso: 'Una decisión humana.',
    eventos_custodia: ['score_calculado', 'clasificacion_generada', 'estado_cambiado', 'evidencia_accedida'],
  },
  devuelto: {
    etiqueta_personal: 'Devuelto a análisis',
    significado:
      'Una persona devolvió el expediente; la base creó la corrida N+1, que se analiza de nuevo. Devolver no fija la decisión final: el caso sigue vivo.',
    quien_lo_produce: 'Decisión humana «devolver»',
    que_hacer: ['Esperar el nuevo análisis.', 'Al volver a «En revisión», comparar con la corrida anterior.'],
    que_no_hacer: ['Decidir sobre la corrida anterior.', 'Devolver otra vez antes de que termine la nueva.'],
    siguiente_paso: 'El worker toma la corrida N+1.',
    eventos_custodia: ['decision_registrada', 'estado_cambiado', 'analisis_encolado'],
  },
  aprobado: {
    etiqueta_personal: 'Aprobado',
    significado:
      'Una persona confirmó la infracción con su código y literal. La base creó la clasificación humana vigente y fijó la decisión final.',
    quien_lo_produce: 'Decisión humana «aprobar»',
    que_hacer: ['Consultar la firma de decision_registrada y, si hay calendario configurado, el sello.'],
    que_no_hacer: ['Registrar otra decisión (la base la rechaza).', 'Reabrir el caso por otro camino.'],
    siguiente_paso: 'Retención al vencer el plazo.',
    eventos_custodia: ['decision_registrada', 'estado_cambiado', 'sello_solicitado', 'sello_confirmado'],
  },
  rechazado: {
    etiqueta_personal: 'Rechazado',
    significado: 'Una persona concluyó que no procede. Al ciudadano se le dice «No procede», sin acusación.',
    quien_lo_produce: 'Decisión humana «rechazar»',
    que_hacer: ['Consultar la firma de decision_registrada y, si hay calendario configurado, el sello.'],
    que_no_hacer: ['Comunicar al ciudadano el motivo interno ni la categoría.'],
    siguiente_paso: 'Retención al vencer el plazo.',
    eventos_custodia: ['decision_registrada', 'estado_cambiado', 'sello_solicitado', 'sello_confirmado'],
  },
  duplicado: {
    etiqueta_personal: 'Duplicado',
    significado:
      'El hecho ya estaba reportado: el worker lo detectó por duplicado exacto o una persona lo marcó con el expediente original. Siempre lleva el expediente original enlazado.',
    quien_lo_produce: 'Worker (duplicado exacto) o decisión «marcar duplicado»',
    que_hacer: ['Revisar el expediente original enlazado.'],
    que_no_hacer: ['Tratarlo como fraude: un duplicado es otra foto del mismo hecho.'],
    siguiente_paso: 'Retención al vencer el plazo.',
    eventos_custodia: ['duplicado_marcado', 'estado_cambiado', 'decision_registrada'],
  },
  descartado: {
    etiqueta_personal: 'Descartado por el análisis',
    significado: 'El análisis quedó en banda «descartar» sin intervención humana. No hay acción de decisión ni transición de vuelta.',
    quien_lo_produce: 'Worker (banda descartar)',
    que_hacer: ['Usarlo como dato de calidad del modelo.', 'Si un descarte parece erróneo, abrir una incidencia de calibración.'],
    que_no_hacer: ['Presentarlo como fraude probado.', 'Intentar reprocesarlo cambiando el estado.'],
    siguiente_paso: 'Retención al vencer el plazo.',
    eventos_custodia: ['score_calculado', 'estado_cambiado'],
  },
  purgado: {
    etiqueta_personal: 'Purgado por retención',
    significado: 'La retención borró los originales y anonimizó los datos personales. Quedan los hashes y la cadena, que sigue íntegra.',
    quien_lo_produce: 'Retención',
    que_hacer: ['Verificar la integridad por número si se necesita.'],
    que_no_hacer: ['Esperar ver imágenes o ubicación.', 'Interpretar la ausencia de binarios como pérdida de integridad.'],
    siguiente_paso: 'Ninguno: es terminal.',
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
  error_analisis: ['en_analisis', 'devuelto'],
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
  { regla: 'Nunca cambiar el estado del reporte a mano', porque: 'La base solo admite las transiciones del ciclo de vida; reprocesar es devolver.' },
  { regla: 'Nunca decidir sin motivo', porque: 'La base exige de 10 a 2000 caracteres; el motivo queda en la decisión y su hash en la cadena.' },
  { regla: 'Ningún score aprueba', porque: 'El score es un índice anti-fraude: «aceptar» no es «aprobado». Solo una persona aprueba, confirmando código y literal.' },
  { regla: 'Nunca decidir un reporte propio', porque: 'La base lo rechaza (decision_autoevaluacion).' },
  { regla: 'Decidir solo por la API de custodia', porque: 'Solo por la API la decisión queda firmada con Ed25519.' },
  { regla: 'No pedir el original salvo administración con motivo', porque: 'La redactada es la vista por defecto; el original tiene datos personales y cada acceso queda en la cadena.' },
  { regla: 'No compartir placas fuera del backoffice', porque: 'La placa en claro solo existe aquí; fuera va enmascarada.' },
  { regla: 'No mostrar al ciudadano score, señales ni payload de custodia', porque: 'Permitiría calibrar falsificaciones por ensayo y error.' },
  { regla: 'No editar un perfil de ejecución', porque: 'Un cambio de pesos o umbrales es un perfil nuevo publicado; el vigente es inmutable.' },
  { regla: 'No acusar en «Descartado» ni en «Rechazado»', porque: 'Al ciudadano se le dice «No verificable» y «No procede»: nadie probó un fraude.' },
  { regla: 'No tratar una captura de galería como fraude probado', porque: 'La galería solo existe en el modo demo declarado; PixelGuard la penaliza sin vetarla.' },
];

/** Estados de la corrida de análisis (guia-estados.md §3). */
export const GUIA_ESTADOS_ANALISIS: Readonly<Record<EstadoAnalisis, GuiaEstadoAnalisis>> = {
  pendiente: {
    estado: 'pendiente',
    significado: 'En cola, con el perfil de ejecución estampado. disponible_en indica cuándo puede tomarse (reintentos con espera creciente).',
    que_hacer: 'Esperar; si disponible_en pasó hace mucho, revisar que el worker esté en marcha.',
    que_no_hacer: 'Cambiar el perfil de la corrida; crear otra corrida a mano.',
  },
  en_proceso: {
    estado: 'en_proceso',
    significado: 'Un worker la tomó y late (latido_en). Si deja de latir, recuperar_analisis_colgados() la da por fallida y la reintenta.',
    que_hacer: 'Esperar; revisar el latido si no avanza.',
    que_no_hacer: 'Tomarla desde otro proceso; darla por perdida mientras late.',
  },
  completado: {
    estado: 'completado',
    significado: 'Terminó con score. El reporte pasó a «En revisión» o «Descartado por el análisis». Terminal.',
    que_hacer: 'Revisar el resultado en el expediente.',
    que_no_hacer: 'Reabrirla: un nuevo análisis es una corrida N+1 por «devolver».',
  },
  incompleto: {
    estado: 'incompleto',
    significado:
      'El pipeline corrió entero pero una señal bloqueante no pudo calcularse, así que no hay decisión posible. Lleva código de error. Se reintenta mientras queden intentos.',
    que_hacer: 'Leer el código de error; si se agotan los intentos, corregir la causa y devolver.',
    que_no_hacer: 'Confundirlo con una evidencia fraudulenta; forzar un score.',
  },
  fallido: {
    estado: 'fallido',
    significado:
      'El intento reventó o dejó de latir. Lleva código de error. Se reintenta mientras queden intentos; agotados, el reporte pasa a «Error de análisis».',
    que_hacer: 'Leer el código de error; si se agotan los intentos, corregir la causa y devolver.',
    que_no_hacer: 'Devolver en bucle sin corregir la causa.',
  },
  cancelado: {
    estado: 'cancelado',
    significado: 'Se canceló antes de terminar; ningún worker la volverá a tomar. Terminal.',
    que_hacer: 'Comprobar por qué se canceló (la auditoría del proceso que la canceló).',
    que_no_hacer: 'Contarla en las métricas: no se ejecutó.',
  },
};

const evento = (
  accion: AccionCustodia,
  significado: string,
  emisor: string,
  que_revisar: string,
  alarmas: string,
): GuiaEventoCustodia => ({ accion, significado, emisor, firmado: accion === 'decision_registrada', que_revisar, alarmas });

/** Eventos de la cadena de custodia (guia-estados.md §4). */
export const GUIA_EVENTOS_CUSTODIA: Readonly<Record<AccionCustodia, GuiaEventoCustodia>> = {
  reporte_creado: evento(
    'reporte_creado',
    'Nació el expediente: aviso legal aceptado, ciudad y origen de la captura (live, galeria, desconocido).',
    'Trigger trg_reportes_emitir_creado (actor ciudadano)',
    'Que sea la secuencia 1 y que origen_captura coincida con lo que muestran los metadatos de la captura.',
    'No es la secuencia 1; «galeria» en un entorno sin modo demo declarado.',
  ),
  expediente_asignado: evento(
    'expediente_asignado',
    'Se asignó el número QTP-AAAA-NNNNNN.',
    'Trigger trg_reportes_emitir_creado al crear (secuencia 2); trg_reportes_emitir_custodia si el número nace en un cambio de estado',
    'Que el número del evento sea el del expediente.',
    'Dos eventos de asignación en un mismo reporte; número distinto del mostrado.',
  ),
  evidencia_recibida: evento(
    'evidencia_recibida',
    'Se registró un original con su SHA-256, tamaño y si el cliente declaró su propio hash.',
    'Trigger de evidencias (actor ciudadano)',
    'Número de originales (1 a 3) y hash_cliente_presente.',
    'Más originales que los que ve el expediente.',
  ),
  evidencia_verificada: evento(
    'evidencia_verificada',
    'El worker descargó el original y recalculó el SHA-256; informa si coincide con el hash del cliente.',
    'Trigger de evidencias (actor ia)',
    'hash_cliente_coincide.',
    'hash_cliente_coincide = false: el archivo cambió entre el dispositivo y el servidor.',
  ),
  analisis_encolado: evento(
    'analisis_encolado',
    'Se creó una corrida con su versión y perfil.',
    'Trigger trg_encolar_analisis',
    'Versión y perfil.',
    'Versión que no aumenta de uno en uno.',
  ),
  analisis_iniciado: evento(
    'analisis_iniciado',
    'Un worker tomó la corrida (versión e intento).',
    'Trigger de analisis',
    'Número de intento.',
    'Muchos intentos seguidos sobre la misma corrida.',
  ),
  analisis_completado: evento(
    'analisis_completado',
    'La corrida terminó con score.',
    'Trigger de analisis',
    'Que exista score_calculado antes.',
    'Completado sin score calculado.',
  ),
  analisis_fallido: evento(
    'analisis_fallido',
    'El intento falló (fallido) o no pudo decidir (resultado: incompleto), con código de error.',
    'Trigger de analisis',
    'error_codigo.',
    'Repetido en cada intento con el mismo código.',
  ),
  analisis_reintentado: evento(
    'analisis_reintentado',
    'La corrida volvió a la cola para otro intento.',
    'Trigger de analisis',
    'Intento y espera.',
    'Reintentos sin fin.',
  ),
  evidencia_derivada_creada: evento(
    'evidencia_derivada_creada',
    'El worker creó una derivada (redactada, miniatura, mapa_forense) de un original, con su hash y modelo.',
    'Trigger de evidencias (actor ia)',
    'Que cada derivada apunte a un original del mismo reporte.',
    'Derivada sin original de origen.',
  ),
  score_calculado: evento(
    'score_calculado',
    'El motor fijó el score, la banda, los vetos y el perfil.',
    'Trigger de antifraude.scores (actor ia)',
    'Banda, vetos y perfil de la corrida.',
    'Un score que no coincide con el que muestra la score card.',
  ),
  clasificacion_generada: evento(
    'clasificacion_generada',
    'Una propuesta de código (NeuroCNT, VLM, motor de reglas) o la clasificación humana al aprobar.',
    'Trigger de clasificaciones (actor ia o validador)',
    'Fuente, código, literal y soportes.',
    'Clasificación humana sin decision_registrada.',
  ),
  estado_cambiado: evento(
    'estado_cambiado',
    'El reporte cambió de estado ({de, a}).',
    'Trigger trg_reportes_emitir_custodia',
    'Que la secuencia de estados siga el diagrama del ciclo de vida.',
    'Una transición fuera del diagrama.',
  ),
  decision_registrada: evento(
    'decision_registrada',
    'Una persona decidió: acción, código confirmado, categoría, score, vía y hash del motivo (el motivo nunca entra en la cadena).',
    'Trigger decisiones_aplicar (actor validador o administrador)',
    'La firma, la vía y que el actor no sea el autor.',
    'Firma ✗; vía mcp sin cliente de integración conocido; decisión de la misma persona que reportó.',
  ),
  evidencia_accedida: evento(
    'evidencia_accedida',
    'Alguien abrió una evidencia: tipo, actor y código de motivo.',
    'registrar_acceso_evidencia()',
    'Quién abrió qué y con qué motivo.',
    'Acceso a un original fuera de la administración o del worker; accesos repetidos sin razón; accesos de integración a originales.',
  ),
  sello_solicitado: evento(
    'sello_solicitado',
    'Se pidió un sello de tiempo OpenTimestamps sobre un hash.',
    'Trigger de sellos_tiempo',
    'Proveedor y hash sellado.',
    'Hash sellado que no es un hash de la cadena.',
  ),
  sello_confirmado: evento(
    'sello_confirmado',
    'El calendario confirmó el sello.',
    'Trigger de sellos_tiempo',
    'Fecha de confirmación.',
    'Confirmación sin solicitud previa.',
  ),
  duplicado_marcado: evento(
    'duplicado_marcado',
    'El reporte quedó como duplicado del expediente indicado.',
    'Trigger trg_reportes_emitir_custodia',
    'El original enlazado.',
    'Duplicado de sí mismo o de un reporte inexistente.',
  ),
  retencion_solicitada: evento(
    'retencion_solicitada',
    'La retención pidió borrar un objeto, con su hash y la política.',
    'ejecutar_retencion()',
    'Política y plazo.',
    'Retención sobre un expediente sin decisión final.',
  ),
  retencion_evidencia_borrada: evento(
    'retencion_evidencia_borrada',
    'Storage confirmó el borrado del objeto; el hash sobrevive.',
    'reconciliar_retencion()',
    'Que el sha256 coincida con el del original.',
    'Borrado sin solicitud previa.',
  ),
  retencion_datos_anonimizados: evento(
    'retencion_datos_anonimizados',
    'Se anonimizaron los campos personales (descripción, ubicación, contexto, placa, motivo).',
    'ejecutar_retencion()',
    'Campos anonimizados.',
    'Anonimización antes de la decisión final.',
  ),
  reporte_purgado: evento(
    'reporte_purgado',
    'El reporte pasó a «Purgado por retención».',
    'Trigger trg_reportes_emitir_custodia',
    'Que la cadena siga íntegra.',
    'Cadena rota tras la purga.',
  ),
  neurocnt_estado: evento(
    'neurocnt_estado',
    'Alta o cambio de estado del subtrabajo NeuroCNT de la corrida (ejecución, estado, intento).',
    'Trigger trg_neurocnt_custodia sobre lo que escribe el worker (actor sistema)',
    'Estado y desenlace.',
    'fallida_definitiva repetida.',
  ),
};
