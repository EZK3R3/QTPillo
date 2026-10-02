import type { ToolIntegracion, TransporteIntegracion } from '../../../compartido/clientes/integracion-cliente';
import { TOOLS_QUE_ESCRIBEN, codigoAcotado } from '../../../compartido/clientes/integracion-cliente';

/**
 * Lógica pura de la consola de integración: catálogo de códigos, descripción de las seis herramientas,
 * campos de sus formularios (derivados del JSON Schema de los argumentos), estado de salud y
 * enmascarado de la api key. Sin Angular, sin red y sin secretos: todo aquí se prueba con Vitest.
 */

// --------------------------------------------------------------------------- catálogo de errores

/** Códigos que devuelven el servidor MCP y el espejo REST (catálogo cerrado del contrato de integración). */
export const CODIGOS_CATALOGO = [
  'api_key_invalida',
  'scope_insuficiente',
  'expediente_inexistente',
  'decision_estado_invalido',
  'limite_llamadas',
  'validador_invalido',
  'contrato_invalido',
  'decision_autoevaluacion',
  'error_interno',
] as const;

export type CodigoCatalogo = (typeof CODIGOS_CATALOGO)[number];

/** Código de pantalla, uno a uno con el catálogo; cualquier otro código es `INT-DESCONOCIDO`. */
export const INT_POR_CODIGO: Readonly<Record<CodigoCatalogo, string>> = {
  api_key_invalida: 'INT-API-KEY',
  scope_insuficiente: 'INT-SCOPE',
  expediente_inexistente: 'INT-EXPEDIENTE',
  decision_estado_invalido: 'INT-ESTADO',
  limite_llamadas: 'INT-LIMITE',
  validador_invalido: 'INT-VALIDADOR',
  contrato_invalido: 'INT-CONTRATO',
  decision_autoevaluacion: 'INT-AUTOEVALUACION',
  error_interno: 'INT-INTERNO',
};

export const INT_DESCONOCIDO = 'INT-DESCONOCIDO';

export function esCodigoCatalogo(codigo: string): codigo is CodigoCatalogo {
  return (CODIGOS_CATALOGO as readonly string[]).includes(codigo);
}

/** `INT-*` del código que devolvió el servidor; los códigos locales de transporte caen en `INT-DESCONOCIDO`. */
export function codigoInt(codigo: string | null): string | null {
  if (codigo === null) return null;
  return esCodigoCatalogo(codigo) ? INT_POR_CODIGO[codigo] : INT_DESCONOCIDO;
}

const MENSAJES: Readonly<Record<string, string>> = {
  api_key_invalida: 'La api key no existe, está inactiva o venció. Pide una nueva en Clientes de integración.',
  scope_insuficiente: 'Ese cliente no tiene el scope que la herramienta exige. Revísalo en Clientes de integración.',
  expediente_inexistente: 'No hay un expediente con ese número.',
  decision_estado_invalido: 'El expediente no está en un estado que admita esa decisión.',
  // Mismo código para dos cupos: el de llamadas por segundo de un cliente y el de envíos manuales por validador cada 10 min.
  limite_llamadas: 'Se alcanzó el cupo de llamadas (del cliente o de envíos manuales). Espera unos minutos y vuelve a intentarlo.',
  validador_invalido: 'Falta el JWT de un validador humano o ya no es válido: un agente no decide solo.',
  contrato_invalido: 'Los argumentos no cumplen el contrato de la herramienta.',
  decision_autoevaluacion: 'Quien decide no puede ser quien reportó.',
  error_interno: 'El servidor falló al atender la llamada.',
  reporte_purgado: 'El reporte de ese aviso ya se purgó por retención: el aviso no se puede reenviar.',
  aviso_ocupado: 'Otro proceso está enviando ese aviso en este momento. Inténtalo de nuevo en unos minutos.',
  aviso_no_reenviable: 'Ese aviso no se puede reenviar en su estado actual.',
  transporte_sin_configurar: 'Ese transporte no está configurado en este despliegue.',
  transporte_no_disponible: 'No pudimos conectar con el servidor (¿está en marcha? ¿autoriza este origen por CORS?).',
  transporte_tiempo_agotado: 'El servidor no respondió a tiempo.',
  respuesta_ilegible: 'La respuesta del servidor no es legible.',
  error_sin_codigo: 'El servidor marcó un error sin decir cuál.',
};

/**
 * Texto en es-CO del desenlace. Un código que no conocemos se muestra tal cual **acotado** (`codigoAcotado`):
 * sin inventar causas, pero sin dejar que un servidor escriba una frase suya dentro de un panel del backoffice.
 */
export function mensajeCodigo(codigo: string | null): string {
  if (codigo === null) return 'La llamada terminó bien.';
  const conocido = MENSAJES[codigo];
  if (conocido) return conocido;
  const breve = codigoAcotado(codigo, '');
  return breve ? `El servidor devolvió el código ${breve}.` : 'El servidor devolvió un código que no reconocemos.';
}

// --------------------------------------------------------------------------- herramientas

export interface DescripcionTool {
  readonly nombre: ToolIntegracion;
  readonly titulo: string;
  readonly descripcion: string;
  readonly scope: string;
  readonly escribe: boolean;
  /** Contrato de la respuesta correcta; la consola lo valida antes de pintar. */
  readonly contrato: string;
  /** Argumentos obligatorios. */
  readonly requeridos: readonly string[];
  readonly opcionales: readonly string[];
  /**
   * Orden explícito del formulario cuando no basta con «obligatorios primero y opcionales después»:
   * una lista única de nombres que intercala ambos grupos. Si falta, el orden es `requeridos` + `opcionales`.
   */
  readonly orden?: readonly string[];
}

/** Las seis herramientas del contrato 5↔6, con su scope y su contrato de salida. */
export const TOOLS_INTEGRACION: readonly DescripcionTool[] = [
  {
    nombre: 'consultar_expediente',
    titulo: 'Consultar expediente',
    descripcion: 'Devuelve el expediente por su número, con clasificación, cadena de custodia y evidencias.',
    scope: 'expedientes:leer',
    escribe: false,
    contrato: 'expediente_integracion.v1',
    requeridos: ['numero_expediente'],
    opcionales: [],
  },
  {
    nombre: 'listar_reportes',
    titulo: 'Listar reportes',
    descripcion: 'Lista reportes con expediente por estado, ciudad, fecha o código, con cursor.',
    scope: 'expedientes:leer',
    escribe: false,
    contrato: 'listado_reportes.v1',
    requeridos: [],
    opcionales: ['estado', 'ciudad', 'desde', 'hasta', 'codigo_infraccion', 'limite', 'cursor'],
  },
  {
    nombre: 'aprobar',
    titulo: 'Aprobar',
    descripcion: 'Registra una aprobación con el JWT de un validador humano; encadena un evento de custodia.',
    scope: 'expedientes:decidir',
    escribe: true,
    contrato: 'decision_integracion.v1',
    requeridos: ['numero_expediente', 'motivo', 'codigo_confirmado'],
    opcionales: ['literal_confirmado', 'validador_ref'],
    // `motivo` (área alta) va al final para no arrastrar la primera fila de la rejilla y dejar hueco.
    orden: ['numero_expediente', 'codigo_confirmado', 'literal_confirmado', 'validador_ref', 'motivo'],
  },
  {
    nombre: 'rechazar',
    titulo: 'Rechazar',
    descripcion: 'Registra un rechazo con motivo y categoría, también con el JWT de un validador humano.',
    scope: 'expedientes:decidir',
    escribe: true,
    contrato: 'decision_integracion.v1',
    requeridos: ['numero_expediente', 'motivo', 'categoria_motivo'],
    opcionales: ['validador_ref'],
    // `motivo` (área alta) va al final, igual que en `aprobar`, para no arrastrar la rejilla y dejar hueco.
    orden: ['numero_expediente', 'categoria_motivo', 'validador_ref', 'motivo'],
  },
  {
    nombre: 'verificar_integridad',
    titulo: 'Verificar integridad',
    descripcion: 'Recorre la cadena de custodia del expediente y dice si está íntegra.',
    scope: 'integridad:verificar',
    escribe: false,
    contrato: 'verificacion_expediente.v1',
    requeridos: ['numero_expediente'],
    opcionales: [],
  },
  {
    nombre: 'estadisticas',
    titulo: 'Estadísticas',
    descripcion: 'Métricas agregadas del piloto y conteos por estado y por código; nunca datos personales.',
    scope: 'estadisticas:leer',
    escribe: false,
    contrato: 'estadisticas_integracion.v1',
    requeridos: [],
    opcionales: ['origen'],
  },
];

export function descripcionTool(nombre: ToolIntegracion): DescripcionTool {
  const tool = TOOLS_INTEGRACION.find((t) => t.nombre === nombre);
  if (!tool) throw new Error(`tool fuera del contrato: ${nombre}`);
  return tool;
}

// --------------------------------------------------------------------------- campos del formulario

export type ControlCampo = 'texto' | 'area' | 'numero' | 'select' | 'multi' | 'fecha-hora';

export interface CampoTool {
  readonly nombre: string;
  readonly etiqueta: string;
  readonly control: ControlCampo;
  readonly requerido: boolean;
  readonly opciones: readonly string[];
  readonly patron: string | null;
  readonly minimo: number | null;
  readonly maximo: number | null;
  readonly maxLargo: number | null;
  readonly ayuda: string;
}

/** Fragmento de JSON Schema de un argumento, tal como lo declara `escenario_integracion.v1`. */
export interface EsquemaArgumento {
  readonly type?: string | readonly string[];
  readonly enum?: readonly string[];
  readonly pattern?: string;
  readonly format?: string;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly items?: EsquemaArgumento;
  readonly description?: string;
}

const ETIQUETAS_CAMPO: Readonly<Record<string, string>> = {
  numero_expediente: 'Número de expediente',
  estado: 'Estados',
  ciudad: 'Ciudad',
  desde: 'Desde',
  hasta: 'Hasta',
  codigo_infraccion: 'Código de infracción',
  limite: 'Límite',
  cursor: 'Cursor',
  motivo: 'Motivo',
  codigo_confirmado: 'Código confirmado',
  literal_confirmado: 'Literal confirmado',
  categoria_motivo: 'Categoría del motivo',
  validador_ref: 'Referencia: sistema externo',
  origen: 'Origen',
};

/**
 * Ayuda humana de cada argumento, en palabras de persona: para qué sirve el campo y con qué ejemplo.
 * Es la frase que se antepone a las reglas del esquema; no explica el formato técnico (regex incluido).
 */
const AYUDAS_CAMPO: Readonly<Record<string, string>> = {
  numero_expediente: 'Número del expediente, como QTP-2026-000123',
  estado: 'Elige uno o más estados de la lista',
  ciudad: 'Ciudad del reporte, como Medellín',
  desde: 'Reportes recibidos desde esta fecha',
  hasta: 'Reportes recibidos hasta esta fecha',
  codigo_infraccion: 'Código de la infracción del catálogo, como C.02',
  limite: 'Cuántos reportes traer en la respuesta',
  cursor: 'Página siguiente: reenvía el cursor de la última respuesta',
  motivo: 'Por qué se toma la decisión (queda en la auditoría)',
  codigo_confirmado: 'Código de la infracción que confirmas, como C.02',
  literal_confirmado: 'Literal de la infracción: una letra, como a',
  categoria_motivo: 'Categoría del motivo del rechazo',
  validador_ref: 'Opcional; solo queda en la auditoría.',
  origen: 'Origen de los datos que se cuentan',
};

/**
 * Convierte un día (`AAAA-MM-DD`, el valor de un `input[type=date]`) en un instante RFC 3339 **con zona**,
 * la medianoche local del día elegido. El contrato exige `format: date-time` con zona y el usuario no debería
 * pensar en zonas horarias: solo elige el día. Una fecha inexistente (`2026-02-31`) o ilegible devuelve `null`
 * y el argumento no se envía.
 */
export function fechaIsoConZona(valor: string): string | null {
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(valor.trim());
  if (!partes) return null;
  const anio = Number(partes[1]);
  const mes = Number(partes[2]);
  const dia = Number(partes[3]);
  const fecha = new Date(anio, mes - 1, dia);
  // Round-trip: `new Date` normaliza `2026-02-31` a marzo, así que un desajuste delata el día inexistente.
  if (fecha.getFullYear() !== anio || fecha.getMonth() !== mes - 1 || fecha.getDate() !== dia) return null;
  return fecha.toISOString();
}

/** Control que corresponde a un fragmento de esquema; el formulario no inventa nada que el contrato no diga. */
export function controlDeEsquema(esquema: EsquemaArgumento): ControlCampo {
  if (esquema.type === 'array') return 'multi';
  if (esquema.type === 'integer' || esquema.type === 'number') return 'numero';
  if (esquema.enum) return 'select';
  if (esquema.format === 'date-time') return 'fecha-hora';
  return (esquema.maxLength ?? 0) > 200 ? 'area' : 'texto';
}

/** Campo de formulario derivado del JSON Schema del argumento. */
export function campoDesdeEsquema(nombre: string, esquema: EsquemaArgumento, requerido: boolean): CampoTool {
  const control = controlDeEsquema(esquema);
  const fuente = control === 'multi' ? (esquema.items ?? {}) : esquema;
  const reglas: string[] = [];
  if (esquema.minimum !== undefined || esquema.maximum !== undefined) reglas.push(`entre ${esquema.minimum ?? '—'} y ${esquema.maximum ?? '—'}`);
  if (esquema.minLength !== undefined && esquema.minLength > 1) reglas.push(`mínimo ${esquema.minLength} caracteres`);
  return {
    nombre,
    etiqueta: ETIQUETAS_CAMPO[nombre] ?? nombre,
    control,
    requerido,
    opciones: fuente.enum ?? [],
    patron: control === 'multi' ? null : (esquema.pattern ?? null),
    minimo: esquema.minimum ?? null,
    maximo: esquema.maximum ?? null,
    maxLargo: esquema.maxLength ?? null,
    ayuda: [AYUDAS_CAMPO[nombre], ...reglas].filter(Boolean).join(' · '),
  };
}

/**
 * Campos del formulario de una herramienta: respeta el orden explícito si lo declara; si no, obligatorios primero.
 * En ambos casos omite lo que el esquema no declara y marca `requerido` por pertenencia a `requeridos`.
 */
export function camposDeTool(tool: ToolIntegracion, propiedades: Readonly<Record<string, EsquemaArgumento>>): CampoTool[] {
  const { requeridos, opcionales, orden } = descripcionTool(tool);
  const campo = (nombre: string): CampoTool | null => {
    const esquema = propiedades[nombre];
    return esquema ? campoDesdeEsquema(nombre, esquema, requeridos.includes(nombre)) : null;
  };
  return (orden ?? [...requeridos, ...opcionales]).map(campo).filter((c): c is CampoTool => c !== null);
}

/** Argumentos con el tipo que el contrato espera: números como número, listas como lista, vacíos fuera. */
export function argumentosDesdeFormulario(campos: readonly CampoTool[], valores: Readonly<Record<string, string>>): Record<string, unknown> {
  const argumentos: Record<string, unknown> = {};
  for (const campo of campos) {
    const bruto = (valores[campo.nombre] ?? '').trim();
    if (!bruto) continue;
    if (campo.control === 'numero') {
      const numero = Number(bruto);
      if (Number.isFinite(numero)) argumentos[campo.nombre] = numero;
      continue;
    }
    if (campo.control === 'fecha-hora') {
      const instante = fechaIsoConZona(bruto);
      if (instante) argumentos[campo.nombre] = instante;
      continue;
    }
    if (campo.control === 'multi') {
      const lista = bruto
        .split(/[\n,]/)
        .map((v) => v.trim())
        .filter(Boolean);
      if (lista.length) argumentos[campo.nombre] = lista;
      continue;
    }
    argumentos[campo.nombre] = bruto;
  }
  return argumentos;
}

/** Faltantes y valores fuera del contrato, para no enviar una llamada que el servidor rechazará. */
export function validarArgumentos(campos: readonly CampoTool[], argumentos: Readonly<Record<string, unknown>>): string[] {
  const errores: string[] = [];
  for (const campo of campos) {
    const valor = argumentos[campo.nombre];
    if (valor === undefined) {
      if (campo.requerido) errores.push(`Falta ${campo.etiqueta.toLowerCase()}.`);
      continue;
    }
    if (campo.control === 'numero' && typeof valor === 'number') {
      if (!Number.isInteger(valor)) errores.push(`${campo.etiqueta} admite números enteros.`);
      if (campo.minimo !== null && valor < campo.minimo) errores.push(`${campo.etiqueta} debe ser ${campo.minimo} o más.`);
      if (campo.maximo !== null && valor > campo.maximo) errores.push(`${campo.etiqueta} admite hasta ${campo.maximo}.`);
      continue;
    }
    if (typeof valor === 'string') {
      if (campo.patron && !new RegExp(campo.patron).test(valor)) errores.push(`${campo.etiqueta} no tiene el formato esperado.`);
      if (campo.maxLargo !== null && valor.length > campo.maxLargo) errores.push(`${campo.etiqueta} admite hasta ${campo.maxLargo} caracteres.`);
      if (campo.opciones.length && !campo.opciones.includes(valor)) errores.push(`${campo.etiqueta} no admite el valor ${valor}.`);
    }
    if (Array.isArray(valor) && campo.opciones.length) {
      for (const v of valor) if (typeof v === 'string' && !campo.opciones.includes(v)) errores.push(`${campo.etiqueta} no admite el valor ${v}.`);
    }
  }
  return errores;
}

// --------------------------------------------------------------------------- api key

export const PATRON_API_KEY = /^qtp_[0-9a-f]{64}$/;

export function esApiKey(clave: string): boolean {
  return PATRON_API_KEY.test(clave.trim());
}

/** `qtp_a1b2c3d4…9f0` — lo único de la clave que puede verse en pantalla. */
export function enmascararApiKey(clave: string): string {
  const limpia = clave.trim();
  if (!limpia) return '';
  if (limpia.length <= 16) return `${limpia.slice(0, 4)}…`;
  return `${limpia.slice(0, 12)}…${limpia.slice(-4)}`;
}

// --------------------------------------------------------------------------- salud

export type EstadoSalud = 'ok' | 'degradado' | 'caido' | 'sin_configurar';

/** Umbral de latencia a partir del cual un servicio que responde se considera degradado. */
export const LATENCIA_DEGRADADO_MS = 1500;

export interface MedicionSalud {
  readonly configurado: boolean;
  readonly respondio: boolean;
  readonly latenciaMs: number;
  /** `estado` que el propio servicio declara (`ok` en `/salud`); vacío si no lo dice. */
  readonly estadoDeclarado?: string;
}

/** Estado de un servicio: sin URL, sin respuesta, respuesta lenta o respuesta buena. */
export function clasificarSalud(medicion: MedicionSalud): EstadoSalud {
  if (!medicion.configurado) return 'sin_configurar';
  if (!medicion.respondio) return 'caido';
  if (medicion.estadoDeclarado && medicion.estadoDeclarado !== 'ok') return 'degradado';
  return medicion.latenciaMs > LATENCIA_DEGRADADO_MS ? 'degradado' : 'ok';
}

export const ETIQUETA_SALUD: Readonly<Record<EstadoSalud, string>> = {
  ok: 'En servicio',
  degradado: 'Degradado',
  caido: 'Sin respuesta',
  sin_configurar: 'Sin configurar',
};

// --------------------------------------------------------------------------- transportes y modo demo

export const TRANSPORTES: readonly TransporteIntegracion[] = ['mcp', 'rest'];

export const ETIQUETA_TRANSPORTE: Readonly<Record<TransporteIntegracion, string>> = {
  mcp: 'MCP (Innti)',
  rest: 'REST (SSDD/Dei)',
};

/** Opciones que el modo demo puede esconder (`integracion_demo.ocultar`). */
export type OpcionOcultable = 'rotar_clave' | 'desactivar_cliente' | 'rechazar' | 'playground_libre';

export interface ModoDemo {
  readonly activo: boolean;
  readonly clienteDemo: string | null;
  readonly expedienteDemo: string | null;
  readonly ocultar: readonly OpcionOcultable[];
}

/** Sin configuración vigente no hay modo demo: los escenarios de un clic no se ofrecen. */
export const SIN_MODO_DEMO: ModoDemo = { activo: false, clienteDemo: null, expedienteDemo: null, ocultar: [] };

export function estaOculta(demo: ModoDemo | null, opcion: OpcionOcultable): boolean {
  return Boolean(demo?.activo) && (demo?.ocultar.includes(opcion) ?? false);
}

/** Una herramienta que escribe puede estar escondida por el modo demo (`rechazar`). */
export function toolPermitida(demo: ModoDemo | null, tool: ToolIntegracion): boolean {
  if (tool === 'rechazar' && estaOculta(demo, 'rechazar')) return false;
  return true;
}

export function escribe(tool: ToolIntegracion): boolean {
  return TOOLS_QUE_ESCRIBEN.includes(tool);
}
