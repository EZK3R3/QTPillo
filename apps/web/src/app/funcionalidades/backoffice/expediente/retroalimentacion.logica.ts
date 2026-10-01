import type { Item, RetroalimentacionExpedienteV1 } from '@contratos/generated/ts/retroalimentacion_expediente.v1';
import type { RetroalimentacionSolicitudV1, ValorAutenticidad, ValorColor, ValorTipo } from '@contratos/generated/ts/retroalimentacion_solicitud.v1';

import { FuncionNoDisponible, type ErrorBase } from '../../../compartido/clientes/rpc-contrato';
import { formatearFechaHora } from '../../../compartido/ui/formato-es-co';
import { codigoConLiteral } from '../propuestas.logica';

/**
 * Retroalimentación del validador sobre lo que propuso el sistema (DA-83): veredictos por campo, editores del valor
 * corregido con la forma de `retroalimentacion_solicitud.v1`, la solicitud lista para `registrar_retroalimentacion` (la
 * fuente, el valor del sistema, el modelo y el análisis los copia el servidor: la solicitud no los lleva), la
 * presentación de lo que opinó el equipo sin identificar a nadie («Tú» u «Otra persona del equipo») y la traducción de
 * los errores de la base a códigos `RET-*`.
 */

export type CampoRetro = RetroalimentacionSolicitudV1['campo'];
export type Veredicto = RetroalimentacionSolicitudV1['veredicto'];
export type ValorCorregido = NonNullable<RetroalimentacionSolicitudV1['valor_corregido']>;
export type ObjetivoRetro = Pick<RetroalimentacionSolicitudV1, 'campo' | 'objetivo_tipo' | 'objetivo_id' | 'objetivo_clave' | 'objetivo_evidencia_id'>;
export type ItemRetro = Item;
export type ListaRetro = RetroalimentacionExpedienteV1;
export type Color = ValorColor['color'];
export type TipoRetro = ValorTipo['tipo'];
export type Autenticidad = ValorAutenticidad['autenticidad'];

export const PATRON_PLACA = /^[A-Z]{3}[0-9]{2}[0-9A-Z]$/;
export const PATRON_MARCA = /^[A-Za-z0-9À-ÖØ-öø-ÿ][A-Za-z0-9À-ÖØ-öø-ÿ .-]{1,29}$/;
export const COMENTARIO_MAXIMO = 500;

export const COLORES: readonly Color[] = ['blanco', 'negro', 'gris', 'plateado', 'rojo', 'azul', 'verde', 'amarillo', 'naranja', 'marron', 'beige', 'dorado', 'morado', 'otro'];
export const ETIQUETA_COLOR: Readonly<Record<Color, string>> = {
  blanco: 'Blanco',
  negro: 'Negro',
  gris: 'Gris',
  plateado: 'Plateado',
  rojo: 'Rojo',
  azul: 'Azul',
  verde: 'Verde',
  amarillo: 'Amarillo',
  naranja: 'Naranja',
  marron: 'Marrón',
  beige: 'Beige',
  dorado: 'Dorado',
  morado: 'Morado',
  otro: 'Otro',
};

export const TIPOS: readonly TipoRetro[] = ['carro', 'moto', 'taxi', 'bus', 'camion', 'bicicleta', 'otro'];
export const ETIQUETA_TIPO: Readonly<Record<TipoRetro, string>> = {
  carro: 'Carro',
  moto: 'Motocicleta',
  taxi: 'Taxi',
  bus: 'Bus',
  camion: 'Camión',
  bicicleta: 'Bicicleta',
  otro: 'Otro',
};

export const AUTENTICIDADES: readonly Autenticidad[] = ['autentica', 'manipulada', 'no_determinable'];
export const ETIQUETA_AUTENTICIDAD: Readonly<Record<Autenticidad, string>> = {
  autentica: 'Auténtica',
  manipulada: 'Manipulada',
  no_determinable: 'No se puede determinar',
};

export const ETIQUETA_VEREDICTO: Readonly<Record<Veredicto, string>> = {
  correcto: 'Correcto',
  incorrecto: 'Incorrecto',
  parcial: 'Parcialmente correcto',
  no_evaluable: 'No se puede evaluar',
};

export const ETIQUETA_CAMPO: Readonly<Record<CampoRetro, string>> = {
  placa: 'Placa',
  tipo_vehiculo: 'Tipo de vehículo',
  color: 'Color',
  marca: 'Marca',
  vehiculo_objetivo: 'Vehículo objetivo',
  infraccion: 'Infracción',
  hecho_visual: 'Hecho visual',
  evaluacion_autenticidad: 'Evaluación de autenticidad',
  senal: 'Señal',
  contexto: 'Contexto',
  otro: 'Otro asunto',
};

/** Valores de los hechos visuales que la mesa presenta (la base comprueba `hechos_catalogo`). */
export const VALORES_HECHO: Readonly<Record<string, readonly (string | boolean)[]>> = {
  'vehiculo.posicion': ['calzada', 'anden', 'cicloruta', 'zona_prohibida'],
  'conductor.casco': ['presente', 'ausente'],
  'vehiculo.tipo': ['motocicleta', 'automovil', 'camion', 'bus', 'bicicleta', 'otro'],
  'calzada.bloqueada': [true, false],
};

/** Veredictos que admite cada campo. */
export function veredictosDe(campo: CampoRetro): readonly Veredicto[] {
  if (campo === 'placa' || campo === 'infraccion') return ['correcto', 'incorrecto', 'parcial', 'no_evaluable'];
  if (campo === 'vehiculo_objetivo') return ['correcto', 'incorrecto'];
  if (campo === 'otro') return ['no_evaluable'];
  return ['correcto', 'incorrecto', 'no_evaluable'];
}

/** Con incorrecto o parcial hace falta el valor corregido, salvo en señal y contexto (que no lo admiten). */
export function requiereValor(campo: CampoRetro, veredicto: Veredicto): boolean {
  return (veredicto === 'incorrecto' || veredicto === 'parcial') && campo !== 'senal' && campo !== 'contexto';
}

/** Mayúsculas y sin espacios, puntos ni guiones: «abc-12d» → «ABC12D». */
export function normalizarPlaca(texto: string): string {
  return texto.replace(/[\s.\-_]/g, '').toUpperCase();
}

export function esPlacaValida(placa: string): boolean {
  return PATRON_PLACA.test(placa);
}

/** Lo que la persona escribe en el editor (todos los campos; cada campo usa los suyos). */
export interface BorradorRetro {
  readonly veredicto: Veredicto;
  readonly placa: string;
  readonly placaIlegible: boolean;
  readonly tipo: TipoRetro | null;
  readonly color: Color | null;
  readonly marca: string;
  readonly codigo: string | null;
  readonly literal: string | null;
  readonly hecho: string | number | boolean | null;
  readonly hechoIndeterminado: boolean;
  readonly autenticidad: Autenticidad | null;
  readonly comentario: string;
}

/** Valores del sistema que precargan el editor (la base vuelve a copiar los suyos al registrar). */
export interface ValorSistemaRetro {
  readonly placa?: string | null;
  readonly tipo?: string | null;
  readonly color?: string | null;
  readonly marca?: string | null;
  readonly codigo?: string | null;
  readonly literal?: string | null;
  readonly hechoClave?: string | null;
  readonly hechoValor?: string | number | boolean | null;
}

const esTipo = (v: unknown): v is TipoRetro => typeof v === 'string' && (TIPOS as readonly string[]).includes(v);
const esColor = (v: unknown): v is Color => typeof v === 'string' && (COLORES as readonly string[]).includes(v);

export function borradorInicial(veredicto: Veredicto, sistema: ValorSistemaRetro | null = null): BorradorRetro {
  return {
    veredicto,
    placa: sistema?.placa ? normalizarPlaca(sistema.placa) : '',
    placaIlegible: false,
    tipo: esTipo(sistema?.tipo) ? sistema.tipo : null,
    color: esColor(sistema?.color) ? sistema.color : null,
    marca: sistema?.marca ?? '',
    codigo: sistema?.codigo ?? null,
    literal: sistema?.literal ?? null,
    hecho: sistema?.hechoValor ?? null,
    hechoIndeterminado: false,
    autenticidad: null,
    comentario: '',
  };
}

/** Valor corregido según el campo; `null` si el veredicto no lo lleva. */
export function valorCorregido(campo: CampoRetro, b: BorradorRetro): ValorCorregido | null {
  if (!requiereValor(campo, b.veredicto)) return null;
  switch (campo) {
    case 'placa':
      return b.placaIlegible ? { ilegible: true } : { placa: normalizarPlaca(b.placa) };
    case 'tipo_vehiculo':
      return b.tipo ? { tipo: b.tipo } : null;
    case 'color':
      return b.color ? { color: b.color } : null;
    case 'marca':
      return { marca: b.marca.trim() };
    case 'infraccion':
      return b.codigo ? { codigo: b.codigo, literal: b.literal } : null;
    case 'hecho_visual':
      return b.hechoIndeterminado ? { indeterminado: true } : b.hecho === null ? null : { valor: b.hecho };
    case 'evaluacion_autenticidad':
      return b.autenticidad ? { autenticidad: b.autenticidad } : null;
    default:
      return null;
  }
}

export interface ErrorBorrador {
  readonly campo: 'veredicto' | 'valor' | 'comentario';
  readonly mensaje: string;
}

/**
 * Lo que falta para guardar, en palabras. `literalesDe` dice si el código elegido tiene literales en el catálogo
 * vigente (entonces el literal es obligatorio).
 */
export function erroresBorrador(campo: CampoRetro, b: BorradorRetro, literalesDe: (codigo: string) => readonly string[] = () => []): ErrorBorrador[] {
  const errores: ErrorBorrador[] = [];
  if (!veredictosDe(campo).includes(b.veredicto)) errores.push({ campo: 'veredicto', mensaje: 'Elige un veredicto válido para este dato.' });
  if (requiereValor(campo, b.veredicto)) {
    if (campo === 'placa' && !b.placaIlegible && !esPlacaValida(normalizarPlaca(b.placa))) {
      errores.push({ campo: 'valor', mensaje: 'Escribe la placa con tres letras y tres caracteres (por ejemplo, ABC12D) o marca «Ilegible».' });
    }
    if (campo === 'tipo_vehiculo' && !b.tipo) errores.push({ campo: 'valor', mensaje: 'Elige el tipo de vehículo correcto.' });
    if (campo === 'color' && !b.color) errores.push({ campo: 'valor', mensaje: 'Elige el color correcto.' });
    if (campo === 'marca' && !PATRON_MARCA.test(b.marca.trim())) errores.push({ campo: 'valor', mensaje: 'Escribe la marca (2 a 30 letras, números, espacios, puntos o guiones).' });
    if (campo === 'infraccion') {
      if (!b.codigo) errores.push({ campo: 'valor', mensaje: 'Elige el código del catálogo vigente.' });
      else if (literalesDe(b.codigo).length && !b.literal) errores.push({ campo: 'valor', mensaje: 'Elige el literal de ese código.' });
    }
    if (campo === 'hecho_visual' && !b.hechoIndeterminado && b.hecho === null) errores.push({ campo: 'valor', mensaje: 'Elige el valor correcto del hecho o «Indeterminado».' });
    if (campo === 'evaluacion_autenticidad' && !b.autenticidad) errores.push({ campo: 'valor', mensaje: 'Elige si la evidencia es auténtica, manipulada o no se puede determinar.' });
  }
  const comentario = b.comentario.trim();
  if (comentario.length > COMENTARIO_MAXIMO) errores.push({ campo: 'comentario', mensaje: `El comentario admite hasta ${COMENTARIO_MAXIMO} caracteres.` });
  if (campo === 'otro' && !comentario) errores.push({ campo: 'comentario', mensaje: 'Escribe el comentario: es obligatorio en «Otro asunto».' });
  return errores;
}

/** La solicitud de `registrar_retroalimentacion(p_solicitud)` (todas las propiedades, las que no aplican en null). */
export function construirSolicitud(reporteId: string, objetivo: ObjetivoRetro, b: BorradorRetro, reemplazaId: string | null): RetroalimentacionSolicitudV1 {
  const comentario = b.comentario.trim();
  return {
    version: 1,
    reporte_id: reporteId,
    campo: objetivo.campo,
    objetivo_tipo: objetivo.objetivo_tipo,
    objetivo_id: objetivo.objetivo_id,
    objetivo_clave: objetivo.objetivo_clave,
    objetivo_evidencia_id: objetivo.objetivo_evidencia_id,
    veredicto: b.veredicto,
    valor_corregido: valorCorregido(objetivo.campo, b),
    comentario: comentario || null,
    reemplaza_id: reemplazaId,
  };
}

/** Clave estable de un objetivo (estado de guardado por afirmación). */
export function claveObjetivo(o: ObjetivoRetro): string {
  return [o.campo, o.objetivo_tipo, o.objetivo_id ?? '', o.objetivo_clave ?? '', o.objetivo_evidencia_id ?? ''].join('|');
}

const mismoObjetivo = (i: Item, o: ObjetivoRetro) =>
  i.campo === o.campo &&
  i.objetivo_tipo === o.objetivo_tipo &&
  (i.objetivo_id ?? null) === (o.objetivo_id ?? null) &&
  (i.objetivo_clave ?? null) === (o.objetivo_clave ?? null) &&
  (i.objetivo_evidencia_id ?? null) === (o.objetivo_evidencia_id ?? null);

/** La opinión vigente propia sobre ese objetivo (su id va en `reemplaza_id`), o `null`. */
export function vigentePropia(items: readonly Item[], objetivo: ObjetivoRetro): Item | null {
  return items.find((i) => i.es_propia && i.vigente && mismoObjetivo(i, objetivo)) ?? null;
}

/** Opiniones vigentes del equipo sobre ese objetivo. */
export function opinionesVigentes(items: readonly Item[], objetivo: ObjetivoRetro): readonly Item[] {
  return items.filter((i) => i.vigente && mismoObjetivo(i, objetivo));
}

/** Corrección propia vigente de la infracción (precarga el código de la decisión, que nunca se envía sola). */
export function infraccionCorregidaPropia(items: readonly Item[]): { readonly codigo: string; readonly literal: string | null } | null {
  const item = [...items].reverse().find(
    (i) => i.es_propia && i.vigente && i.campo === 'infraccion' && i.valor_corregido !== null && 'codigo' in i.valor_corregido,
  );
  const valor = item?.valor_corregido;
  return valor && 'codigo' in valor ? { codigo: valor.codigo, literal: valor.literal } : null;
}

/** Un valor del contrato en palabras. */
export function valorEnPalabras(valor: Item['valor_corregido'] | Item['valor_sistema']): string {
  if (!valor) return '—';
  if ('placa' in valor) return valor.placa;
  if ('ilegible' in valor) return 'Ilegible';
  if ('tipo' in valor) return ETIQUETA_TIPO[valor.tipo] ?? valor.tipo;
  if ('color' in valor) return ETIQUETA_COLOR[valor.color] ?? valor.color;
  if ('marca' in valor) return valor.marca;
  if ('vehiculo_id' in valor) return 'Otro vehículo del reporte';
  if ('ninguno' in valor) return 'Ningún vehículo detectado';
  if ('codigo' in valor) return codigoConLiteral(valor.codigo, valor.literal);
  if ('indeterminado' in valor) return 'Indeterminado';
  if ('autenticidad' in valor) return ETIQUETA_AUTENTICIDAD[valor.autenticidad] ?? valor.autenticidad;
  if ('valor' in valor) return typeof valor.valor === 'boolean' ? (valor.valor ? 'sí' : 'no') : String(valor.valor);
  return '—';
}

export interface ItemVista {
  readonly id: string;
  readonly autor: 'Tú' | 'Otra persona del equipo';
  readonly campo: string;
  readonly veredicto: string;
  readonly valor: string | null;
  readonly comentario: string | null;
  readonly fecha: string;
  readonly vigente: boolean;
  readonly anonimizada: boolean;
}

export function presentarItem(item: Item): ItemVista {
  return {
    id: item.id,
    autor: item.es_propia ? 'Tú' : 'Otra persona del equipo',
    campo: ETIQUETA_CAMPO[item.campo],
    veredicto: ETIQUETA_VEREDICTO[item.veredicto],
    valor: item.valor_corregido ? valorEnPalabras(item.valor_corregido) : null,
    comentario: item.comentario,
    fecha: formatearFechaHora(item.creado_en),
    vigente: item.vigente,
    anonimizada: item.anonimizada,
  };
}

/** Línea de resumen del apartado de retroalimentación. */
export function resumenRetro(items: readonly Item[] | null, disponible: boolean): string {
  if (!disponible) return 'No disponible en este entorno';
  if (!items) return 'Sin consultar';
  const vigentes = items.filter((i) => i.vigente);
  if (!vigentes.length) return 'Sin retroalimentación registrada';
  const propias = vigentes.filter((i) => i.es_propia).length;
  const total = `${vigentes.length} ${vigentes.length === 1 ? 'opinión' : 'opiniones'} del equipo`;
  return propias ? `${total} · ${propias} ${propias === 1 ? 'tuya' : 'tuyas'}` : total;
}

/** Respuesta o solicitud fuera de contrato (`RET-CONTRATO`). */
export class ErrorContratoRetro extends Error {
  constructor(readonly detalle: readonly string[] = []) {
    super('retroalimentacion_contrato_invalido: la respuesta o la solicitud no cumplen su contrato');
    this.name = 'ErrorContratoRetro';
  }
}

export type CodigoRetro =
  | 'RET-ROL'
  | 'RET-CONTRATO'
  | 'RET-OBJETIVO'
  | 'RET-ESTADO'
  | 'RET-AUTOR'
  | 'RET-VALOR'
  | 'RET-DESACTUALIZADA'
  | 'RET-LIMITE'
  | 'RET-RED'
  | 'RET-NO-DISPONIBLE'
  | 'RET-SERVIDOR';

const POR_CLAVE: Readonly<Record<string, CodigoRetro>> = {
  retroalimentacion_no_autorizada: 'RET-ROL',
  retroalimentacion_contrato_invalido: 'RET-CONTRATO',
  retroalimentacion_objetivo_invalido: 'RET-OBJETIVO',
  retroalimentacion_estado_invalido: 'RET-ESTADO',
  retroalimentacion_autoevaluacion: 'RET-AUTOR',
  retroalimentacion_valor_invalido: 'RET-VALOR',
  retroalimentacion_desactualizada: 'RET-DESACTUALIZADA',
  retroalimentacion_limite: 'RET-LIMITE',
};

export const MENSAJE_RETRO: Readonly<Record<CodigoRetro, string>> = {
  'RET-ROL': 'Tu cuenta no puede registrar retroalimentación.',
  'RET-CONTRATO': 'La retroalimentación no tiene la forma esperada; no se guardó.',
  'RET-OBJETIVO': 'Ese dato ya no corresponde a este expediente; recarga y vuelve a intentarlo.',
  'RET-ESTADO': 'En el estado actual del expediente no se puede registrar retroalimentación.',
  'RET-AUTOR': 'No puedes opinar sobre un reporte que tú mismo creaste.',
  'RET-VALOR': 'El valor corregido no es válido para este dato.',
  'RET-DESACTUALIZADA': 'Tu opinión cambió en otra pestaña; recargamos la lista: revisa y vuelve a guardar.',
  'RET-LIMITE': 'Alcanzaste el límite de opiniones por hora; inténtalo más tarde.',
  'RET-RED': 'No hay conexión con el servidor; no se guardó.',
  'RET-NO-DISPONIBLE': 'La retroalimentación no está disponible en este entorno.',
  'RET-SERVIDOR': 'No pudimos guardar la retroalimentación; informa el expediente.',
};

/** Error de la base o de la red → código `RET-*` estable con su mensaje (por clave del mensaje primero, luego por código). */
export function traducirErrorRetro(error: unknown): { readonly codigo: CodigoRetro; readonly mensaje: string } {
  const codigo = codigoRetro(error);
  return { codigo, mensaje: MENSAJE_RETRO[codigo] };
}

function codigoRetro(error: unknown): CodigoRetro {
  if (error instanceof FuncionNoDisponible) return 'RET-NO-DISPONIBLE';
  if (error instanceof ErrorContratoRetro) return 'RET-CONTRATO';
  const e = (error && typeof error === 'object' ? error : {}) as ErrorBase;
  const mensaje = typeof e.message === 'string' ? e.message : '';
  const clave = /^([a-z_]+):/.exec(mensaje)?.[1];
  if (clave && POR_CLAVE[clave]) return POR_CLAVE[clave];
  if (error instanceof TypeError || /failed to fetch|networkerror|network request failed|load failed/i.test(mensaje)) return 'RET-RED';
  if (e.code === '42501') return 'RET-ROL';
  return 'RET-SERVIDOR';
}
