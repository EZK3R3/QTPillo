import type { Database } from '@contratos/generated/database.types';

/**
 * Lógica pura de la verificación pública: forma de la respuesta de `verificar_expediente(text)`,
 * validador estricto, normalización del número, etiquetas de los enums y formatos es-CO.
 *
 * La forma sale de la migración 18 (`supabase/migrations/20260908001800_18_funciones_publicas.sql`):
 * `verificar_expediente` es SECURITY DEFINER, se ejecuta con la clave anon y devuelve `jsonb`
 * (tipado como `Json` en los contratos generados). Nunca incluye actor_id, ubicación, placa,
 * descripción, motivos, alias ni el payload de custodia. Si el expediente no existe devuelve `null`.
 */

export type AccionCustodia = Database['public']['Enums']['accion_custodia'];
export type ActorTipo = Database['public']['Enums']['actor_tipo'];
export type TipoEvidencia = Database['public']['Enums']['tipo_evidencia'];
export type ProveedorSello = Database['public']['Enums']['proveedor_sello'];
export type EstadoSello = Database['public']['Enums']['estado_sello'];

/** Formato público del número de expediente. */
export const PATRON_EXPEDIENTE = /^QTP-\d{4}-\d{6}$/;
export const EJEMPLO_EXPEDIENTE = 'QTP-2026-000342';
export const ZONA_HORARIA = 'America/Bogota';
export const ETIQUETA_ZONA = 'hora de Colombia';

export interface EvidenciaVerificada {
  readonly id: string;
  readonly tipo: string;
  readonly orden: number;
  readonly sha256: string;
  readonly tamano_bytes: number;
  readonly hash_cliente_coincide: boolean | null;
  readonly purgada: boolean;
}

export interface EventoCadenaPublico {
  readonly secuencia: number;
  readonly accion: string;
  readonly actor_tipo: string;
  /** UTC al minuto: `YYYY-MM-DDTHH:MIZ`. */
  readonly ocurrido_en: string;
  readonly hash: string;
}

export interface CadenaPublica {
  readonly integra: boolean;
  readonly eventos: number;
  readonly hash_genesis: string;
  readonly hash_cabeza: string | null;
  readonly primer_evento_en: string | null;
  readonly ultimo_evento_en: string | null;
  readonly eventos_detalle: readonly EventoCadenaPublico[];
}

export interface SelloPublico {
  readonly proveedor: string;
  readonly estado: string;
  readonly hash_sellado: string;
  readonly confirmado_en: string | null;
}

export interface FirmaPublica {
  readonly clave_firma_id: string | null;
  readonly huella: string | null;
  readonly eventos_firmados: number;
}

export interface VerificacionExpediente {
  readonly numero_expediente: string;
  readonly estado: string;
  readonly ciudad: string | null;
  /** UTC al minuto: `YYYY-MM-DDTHH:MIZ`. */
  readonly recibido_en: string;
  /** Fecha UTC: `YYYY-MM-DD`. */
  readonly decision_final_en: string | null;
  /** Solo si el estado es `aprobado`. */
  readonly codigo_infraccion: string | null;
  readonly articulo_cnt: string | null;
  readonly evidencias: readonly EvidenciaVerificada[];
  readonly cadena: CadenaPublica;
  readonly sellos: readonly SelloPublico[];
  readonly firma: FirmaPublica;
  /** UTC al segundo: `YYYY-MM-DDTHH:MI:SSZ`. */
  readonly verificado_en: string;
}

export type EstadoVerificacion =
  | 'valido'
  | 'no_encontrado'
  | 'formato_invalido'
  | 'sin_conexion'
  | 'sin_configurar'
  | 'respuesta_invalida'
  | 'error';

export type ResultadoVerificacion =
  | { readonly estado: 'valido'; readonly numero: string; readonly datos: VerificacionExpediente }
  | { readonly estado: Exclude<EstadoVerificacion, 'valido'>; readonly numero: string; readonly codigo?: string };

// ---------------------------------------------------------------------------------------------
// Número de expediente
// ---------------------------------------------------------------------------------------------

const RUTA_VERIFICAR = /\/verificar\/([^/?#\s]+)/i;
const GUIONES = /[‐-―−]/g;

/**
 * Normaliza lo que la persona escribe, pega o lee del QR: recorta, cambia guiones tipográficos por
 * `-`, extrae el número de una URL `…/verificar/QTP-…` y lo pasa a mayúsculas. No valida: eso lo
 * hace `esExpedienteValido`. De una URL solo se toma el número; nunca se sigue el enlace.
 */
export function normalizarExpediente(texto: string | null | undefined): string {
  let valor = String(texto ?? '').trim().replace(GUIONES, '-');
  const enUrl = RUTA_VERIFICAR.exec(valor);
  if (enUrl) {
    try {
      valor = decodeURIComponent(enUrl[1]);
    } catch {
      valor = enUrl[1];
    }
  }
  return valor.trim().toUpperCase();
}

export function esExpedienteValido(numero: string): boolean {
  return PATRON_EXPEDIENTE.test(numero);
}

// ---------------------------------------------------------------------------------------------
// Validador de forma (falla cerrado: una respuesta inesperada no se pinta)
// ---------------------------------------------------------------------------------------------

type Objeto = Record<string, unknown>;

const HEX64 = /^[0-9a-f]{64}$/;
const MINUTO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/;
const SEGUNDO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const DIA = /^\d{4}-\d{2}-\d{2}$/;

const esObjeto = (v: unknown): v is Objeto => typeof v === 'object' && v !== null && !Array.isArray(v);
const esTexto = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const esTextoONulo = (v: unknown): boolean => v === null || esTexto(v);
const esEnteroNoNegativo = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const esFechaValida = (v: string): boolean => !Number.isNaN(new Date(v).getTime());
const coincide = (patron: RegExp, v: unknown): boolean => typeof v === 'string' && patron.test(v) && esFechaValida(v);
const coincideONulo = (patron: RegExp, v: unknown): boolean => v === null || coincide(patron, v);
const esHex = (v: unknown): boolean => typeof v === 'string' && HEX64.test(v);
const esHexONulo = (v: unknown): boolean => v === null || esHex(v);

/** Exactamente estas claves: ni una de más (podría ser un dato personal) ni una de menos. */
function tieneClaves(o: Objeto, claves: readonly string[]): boolean {
  const presentes = Object.keys(o);
  return presentes.length === claves.length && claves.every((c) => Object.hasOwn(o, c));
}

const CLAVES_RAIZ = [
  'numero_expediente',
  'estado',
  'ciudad',
  'recibido_en',
  'decision_final_en',
  'codigo_infraccion',
  'articulo_cnt',
  'evidencias',
  'cadena',
  'sellos',
  'firma',
  'verificado_en',
] as const;
const CLAVES_EVIDENCIA = ['id', 'tipo', 'orden', 'sha256', 'tamano_bytes', 'hash_cliente_coincide', 'purgada'] as const;
const CLAVES_CADENA = [
  'integra',
  'eventos',
  'hash_genesis',
  'hash_cabeza',
  'primer_evento_en',
  'ultimo_evento_en',
  'eventos_detalle',
] as const;
const CLAVES_EVENTO = ['secuencia', 'accion', 'actor_tipo', 'ocurrido_en', 'hash'] as const;
const CLAVES_SELLO = ['proveedor', 'estado', 'hash_sellado', 'confirmado_en'] as const;
const CLAVES_FIRMA = ['clave_firma_id', 'huella', 'eventos_firmados'] as const;

function esEvidencia(v: unknown): boolean {
  return (
    esObjeto(v) &&
    tieneClaves(v, CLAVES_EVIDENCIA) &&
    esTexto(v['id']) &&
    esTexto(v['tipo']) &&
    esEnteroNoNegativo(v['orden']) &&
    esHex(v['sha256']) &&
    esEnteroNoNegativo(v['tamano_bytes']) &&
    (v['hash_cliente_coincide'] === null || typeof v['hash_cliente_coincide'] === 'boolean') &&
    typeof v['purgada'] === 'boolean'
  );
}

function esEvento(v: unknown): boolean {
  return (
    esObjeto(v) &&
    tieneClaves(v, CLAVES_EVENTO) &&
    esEnteroNoNegativo(v['secuencia']) &&
    esTexto(v['accion']) &&
    esTexto(v['actor_tipo']) &&
    coincide(MINUTO_UTC, v['ocurrido_en']) &&
    esHex(v['hash'])
  );
}

function esCadena(v: unknown): boolean {
  return (
    esObjeto(v) &&
    tieneClaves(v, CLAVES_CADENA) &&
    typeof v['integra'] === 'boolean' &&
    esEnteroNoNegativo(v['eventos']) &&
    esHex(v['hash_genesis']) &&
    esHexONulo(v['hash_cabeza']) &&
    coincideONulo(MINUTO_UTC, v['primer_evento_en']) &&
    coincideONulo(MINUTO_UTC, v['ultimo_evento_en']) &&
    Array.isArray(v['eventos_detalle']) &&
    v['eventos_detalle'].every(esEvento)
  );
}

function esSello(v: unknown): boolean {
  return (
    esObjeto(v) &&
    tieneClaves(v, CLAVES_SELLO) &&
    esTexto(v['proveedor']) &&
    esTexto(v['estado']) &&
    esTexto(v['hash_sellado']) &&
    (v['confirmado_en'] === null || (typeof v['confirmado_en'] === 'string' && esFechaValida(v['confirmado_en'])))
  );
}

function esFirma(v: unknown): boolean {
  return (
    esObjeto(v) &&
    tieneClaves(v, CLAVES_FIRMA) &&
    esTextoONulo(v['clave_firma_id']) &&
    esHexONulo(v['huella']) &&
    esEnteroNoNegativo(v['eventos_firmados'])
  );
}

/**
 * `true` solo si `valor` tiene exactamente la forma del contrato de la migración 18. Rechaza campos
 * extra en cualquier nivel (un campo no declarado podría ser un dato personal) y campos faltantes o
 * mal tipados. Los valores de enum no se restringen: los enums son aditivos y la vista muestra en
 * mono cualquier valor sin etiqueta.
 */
export function esVerificacionExpediente(valor: unknown): valor is VerificacionExpediente {
  return (
    esObjeto(valor) &&
    tieneClaves(valor, CLAVES_RAIZ) &&
    typeof valor['numero_expediente'] === 'string' &&
    esExpedienteValido(valor['numero_expediente']) &&
    esTexto(valor['estado']) &&
    esTextoONulo(valor['ciudad']) &&
    coincide(MINUTO_UTC, valor['recibido_en']) &&
    coincideONulo(DIA, valor['decision_final_en']) &&
    esTextoONulo(valor['codigo_infraccion']) &&
    esTextoONulo(valor['articulo_cnt']) &&
    Array.isArray(valor['evidencias']) &&
    valor['evidencias'].every(esEvidencia) &&
    esCadena(valor['cadena']) &&
    Array.isArray(valor['sellos']) &&
    valor['sellos'].every(esSello) &&
    esFirma(valor['firma']) &&
    coincide(SEGUNDO_UTC, valor['verificado_en'])
  );
}

/** Error de red (sin conexión o petición abortada por la red) frente a error del servidor. */
export function clasificarError(error: unknown, numero: string, enLinea = typeof navigator === 'undefined' || navigator.onLine !== false): ResultadoVerificacion {
  const mensaje = esObjeto(error) && typeof error['message'] === 'string' ? error['message'] : String(error ?? '');
  if (!enLinea || /failed to fetch|networkerror|load failed|network request failed/i.test(mensaje)) {
    return { estado: 'sin_conexion', numero, codigo: 'VER-RED' };
  }
  return { estado: 'error', numero, codigo: 'VER-SRV' };
}

// ---------------------------------------------------------------------------------------------
// Etiquetas de los enums (exhaustivas por tipo; respaldo con el valor crudo)
// ---------------------------------------------------------------------------------------------

export interface Etiqueta {
  readonly texto: string;
  /** El valor no tiene etiqueta humana: la vista lo muestra en mono tal cual. */
  readonly crudo: boolean;
}

export const ETIQUETA_ACCION: Readonly<Record<AccionCustodia, string>> = {
  reporte_creado: 'Reporte creado',
  evidencia_recibida: 'Evidencia recibida',
  evidencia_verificada: 'Integridad de la evidencia verificada',
  analisis_encolado: 'Análisis encolado',
  analisis_iniciado: 'Análisis iniciado',
  analisis_completado: 'Análisis completado',
  analisis_fallido: 'Análisis fallido',
  analisis_reintentado: 'Análisis reintentado',
  evidencia_derivada_creada: 'Evidencia derivada creada',
  score_calculado: 'Evaluación automática registrada',
  clasificacion_generada: 'Clasificación propuesta',
  expediente_asignado: 'Número de expediente asignado',
  estado_cambiado: 'Cambio de estado',
  decision_registrada: 'Decisión humana registrada',
  evidencia_accedida: 'Acceso a una evidencia registrado',
  sello_solicitado: 'Sello de tiempo solicitado',
  sello_confirmado: 'Sello de tiempo confirmado',
  duplicado_marcado: 'Marcado como duplicado',
  retencion_solicitada: 'Retención solicitada',
  retencion_evidencia_borrada: 'Archivo eliminado por retención',
  retencion_datos_anonimizados: 'Datos anonimizados por retención',
  reporte_purgado: 'Expediente archivado por retención',
  neurocnt_estado: 'Estado del análisis normativo',
};

export const ETIQUETA_ACTOR: Readonly<Record<ActorTipo, string>> = {
  ciudadano: 'Ciudadano',
  validador: 'Validador',
  administrador: 'Administrador',
  sistema: 'Sistema',
  ia: 'IA',
  integracion: 'Integración',
  anonimo: 'Anónimo',
};

export const ETIQUETA_TIPO_EVIDENCIA: Readonly<Record<TipoEvidencia, string>> = {
  original: 'Original',
  redactada: 'Imagen protegida',
  miniatura: 'Miniatura',
  mapa_forense: 'Mapa forense',
};

export const ETIQUETA_PROVEEDOR_SELLO: Readonly<Record<ProveedorSello, string>> = {
  opentimestamps: 'Bitcoin (OpenTimestamps)',
  rfc3161: 'Sellado RFC 3161',
};

export const ETIQUETA_ESTADO_SELLO: Readonly<Record<EstadoSello, string>> = {
  pendiente: 'pendiente',
  confirmado: 'confirmado',
  fallido: 'fallido',
};

/** Etiqueta humana del valor o, si el enum creció y no hay etiqueta, el valor crudo. */
export function etiquetar(mapa: Readonly<Record<string, string>>, valor: string): Etiqueta {
  return Object.hasOwn(mapa, valor) ? { texto: mapa[valor], crudo: false } : { texto: valor, crudo: true };
}

// ---------------------------------------------------------------------------------------------
// Formatos es-CO
// ---------------------------------------------------------------------------------------------

const alMinuto = new Intl.DateTimeFormat('es-CO', {
  timeZone: ZONA_HORARIA,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const alDiaBogota = new Intl.DateTimeFormat('es-CO', { timeZone: ZONA_HORARIA, day: '2-digit', month: 'short', year: 'numeric' });
const alDiaCalendario = new Intl.DateTimeFormat('es-CO', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' });

const fecha = (iso: string | null | undefined): Date | null => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};

/** Instante al minuto en hora de Colombia («05 sept 2026, 09:32»). Nulo o inválido → «—». */
export function formatearMinuto(iso: string | null | undefined): string {
  const d = fecha(iso);
  return d ? alMinuto.format(d) : '—';
}

/** Día de un instante en hora de Colombia («06 sept 2026»). */
export function formatearDiaDeInstante(iso: string | null | undefined): string {
  const d = fecha(iso);
  return d ? alDiaBogota.format(d) : '—';
}

/**
 * Fecha de calendario `YYYY-MM-DD` tal como la entrega la base (ya truncada al día): se presenta sin
 * desplazarla de zona, porque no es un instante.
 */
export function formatearDia(dia: string | null | undefined): string {
  if (!dia || !DIA.test(dia)) return '—';
  const d = fecha(`${dia}T00:00:00Z`);
  return d ? alDiaCalendario.format(d) : '—';
}

const unDecimal = new Intl.NumberFormat('es-CO', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const dosDecimales = new Intl.NumberFormat('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Tamaño legible con coma decimal: «512 B», «88,4 kB», «1,42 MB». */
export function formatearTamano(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${unDecimal.format(bytes / 1024)} kB`;
  return `${dosDecimales.format(bytes / (1024 * 1024))} MB`;
}

/** «1 evento» / «9 eventos». */
export function contarEventos(n: number): string {
  return `${n} ${n === 1 ? 'evento' : 'eventos'}`;
}

/** «1 movimiento» / «9 movimientos». Lectura ciudadana de la actividad de la cadena. */
export function contarMovimientos(n: number): string {
  return `${n} ${n === 1 ? 'movimiento' : 'movimientos'}`;
}

/**
 * Frase del resultado (§13) para la lectura ciudadana: sin hash ni nombres de algoritmo (las
 * referencias técnicas viven en «Referencia para consultas»). Si la cadena está rota no se inventa
 * el punto de ruptura: la salida pública no lo incluye.
 */
export function fraseIntegridad(cadena: Pick<CadenaPublica, 'integra' | 'eventos' | 'hash_cabeza'>): string {
  const movimientos = contarMovimientos(cadena.eventos);
  if (cadena.integra) {
    return `Cadena íntegra: ${movimientos} revisados por el sistema.`;
  }
  return `Cadena rota: la revisión del sistema encontró que los ${movimientos} no coinciden con lo registrado.`;
}

/** URL pública de la verificación (la misma que imprime el QR del recibo). */
export function urlVerificacion(origen: string, numero: string): string {
  return `${origen}/verificar/${encodeURIComponent(numero)}`;
}

// ---------------------------------------------------------------------------------------------
// Explicaciones ciudadanas bajo demanda («¿Cómo leer esta verificación?»)
// ---------------------------------------------------------------------------------------------

export interface SeccionAyudaVerificacion {
  readonly titulo: string;
  readonly parrafos: readonly string[];
}

/**
 * Contenido del modal de ayuda, en lenguaje ciudadano (voseo rioplatense) y sin afirmar que la
 * consulta habilite una auditoría independiente. Es la única fuente de estos textos: el componente
 * `AyudaVerificacionComponent` los pinta y no forman parte del documento imprimible.
 */
export const AYUDA_VERIFICACION: readonly SeccionAyudaVerificacion[] = [
  {
    titulo: 'Qué ves en esta pantalla',
    parrafos: [
      'Esta pantalla te informa el estado del expediente y el resultado de las comprobaciones que hizo el sistema.',
      'No es una auditoría que puedas repetir por tu cuenta: los datos mostrados no alcanzan para recalcular las comprobaciones.',
    ],
  },
  {
    titulo: 'Estado y actividad',
    parrafos: [
      '«Recibido» es la fecha en que el expediente llegó al sistema.',
      '«N movimientos · última actualización» resume cuánta actividad tuvo y cuándo fue la más reciente. No es un estado, es un conteo con fecha.',
    ],
  },
  {
    titulo: 'Evidencias y huellas',
    parrafos: [
      '«Original» es la imagen tal como llegó; «Imagen protegida» es una versión adaptada para su tratamiento; «Miniatura» es una vista pequeña de referencia.',
      'La «huella» describe el archivo con un código. Si coincide con lo informado por el dispositivo, lo ves como «Coincide»; si no hay dato para comparar, ves «Sin comparación disponible», que no es una coincidencia.',
    ],
  },
  {
    titulo: 'Firma',
    parrafos: [
      '«Hay firma registrada» significa que el sistema guardó un registro de firma en esos movimientos. No significa que vos puedas comprobarla aquí ni que demuestre quién tomó la imagen.',
    ],
  },
  {
    titulo: 'Sellos de tiempo',
    parrafos: [
      'Un sello de tiempo deja constancia de que algo existía en una fecha. Si ves «No hay sello de tiempo registrado», es que no hay registro disponible, no que esté en trámite.',
    ],
  },
  {
    titulo: 'Referencia para consultas',
    parrafos: [
      'El código de referencia sirve para citar el expediente tal como estaba hoy. No sirve para buscarlo, ni para recuperar cómo estaba en otra fecha, ni para verificarlo por tu cuenta.',
    ],
  },
];
