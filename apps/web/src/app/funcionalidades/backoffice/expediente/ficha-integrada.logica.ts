import type { FichaIntegradaV1, Fuente, Licencia, Propietario, Simit, Vehiculo } from '@contratos/generated/ts/ficha_integrada.v1';

import { ErrorApi, esUuid } from '../../../compartido/clientes/api-custodia.logica';
import { formatearFechaHora } from '../../../compartido/ui/formato-es-co';
import { propuestaPreferida, type PropuestaClasificacion } from '../propuestas.logica';
import type { TonoResumen } from './resumen.logica';

/**
 * Ficha integrada del vehículo objetivo (DA-96): lo que la API responde en `GET /v1/reportes/{id}/ficha-integrada`
 * (`ficha_integrada.v1`: registro RUNT del vehículo, propietario, licencia del propietario y estado de cuenta SIMIT),
 * convertido en lo que pinta el expediente: los estados de la consulta con sus códigos `FICHA-*`, las dos tarjetas de
 * la mesa de decisión («Registro RUNT» y «Propietario y SIMIT»), la línea de resumen del apartado «Registros RUNT y
 * SIMIT», sus bloques de detalle y la reincidencia frente a la infracción del expediente. Solo presenta: los estados,
 * las fechas y los valores en pesos son los de la fuente (QTPillo no calcula multas ni vigencias). Sin Angular ni red.
 * Los datos de la persona se muestran completos al personal; la ficha nunca llega a la ciudadanía ni se guarda en el
 * dispositivo.
 */

type Comparendo = Simit['comparendos'][number];

// ── Ruta y errores ───────────────────────────────────────────────────────────────────────

/** `GET /v1/reportes/{reporte_id}/ficha-integrada`. Lanza si el id no es un uuid (nunca se interpola texto libre). */
export function rutaFichaIntegrada(reporteId: string): string {
  if (!esUuid(reporteId)) throw new ErrorApi('reporte_id_invalido', 0);
  return `/v1/reportes/${reporteId.toLowerCase()}/ficha-integrada`;
}

export type CodigoFicha =
  | 'FICHA-SIN-API'
  | 'FICHA-RED'
  | 'FICHA-SESION'
  | 'FICHA-ACCESO'
  | 'FICHA-SIN-REPORTE'
  | 'FICHA-LIMITE'
  | 'FICHA-SERVIDOR'
  | 'FICHA-CONTRATO'
  | 'FICHA-DESC';

export interface ErrorFicha {
  readonly codigo: CodigoFicha;
  readonly mensaje: string;
}

/** La respuesta no cumple `ficha_integrada.v1` o no es la del reporte pedido (fallo cerrado → `FICHA-CONTRATO`). */
export class ErrorContratoFicha extends Error {
  readonly code = 'FICHA-CONTRATO';

  constructor() {
    super('ficha_integrada: la respuesta no cumple su contrato');
    this.name = 'ErrorContratoFicha';
  }
}

export const MENSAJE_FICHA: Readonly<Record<CodigoFicha, string>> = {
  'FICHA-SIN-API': 'Este entorno no tiene configurada la API: no se consultan los registros RUNT y SIMIT.',
  'FICHA-RED': 'No pudimos conectar con la API para consultar los registros. Revisa la conexión e inténtalo de nuevo.',
  'FICHA-SESION': 'Tu sesión no es válida para consultar los registros. Vuelve a entrar e inténtalo de nuevo.',
  'FICHA-ACCESO': 'Solo validación y administración consultan los registros RUNT y SIMIT.',
  'FICHA-SIN-REPORTE': 'El reporte ya no existe o no está disponible para tu rol.',
  'FICHA-LIMITE': 'Demasiadas consultas seguidas. Espera un momento e inténtalo de nuevo.',
  'FICHA-SERVIDOR': 'Los registros no respondieron en este momento. Inténtalo de nuevo en un momento.',
  'FICHA-CONTRATO': 'La API respondió con una forma inesperada y, por seguridad, no se muestra nada. Informa el código.',
  'FICHA-DESC': 'No pudimos consultar los registros. Inténtalo de nuevo; si persiste, informa el código.',
};

const error = (codigo: CodigoFicha): ErrorFicha => ({ codigo, mensaje: MENSAJE_FICHA[codigo] });

/** Códigos `FICHA-*`: primero por el `code` del contrato (`problema.v1`) y, si falta, por el estado HTTP. */
export function traducirErrorFicha(e: unknown): ErrorFicha {
  if (e instanceof ErrorContratoFicha) return error('FICHA-CONTRATO');
  if (!(e instanceof ErrorApi)) return error('FICHA-DESC');
  switch (e.code) {
    case 'api_no_configurada':
      return error('FICHA-SIN-API');
    case 'red':
      return error('FICHA-RED');
    case 'sesion_ausente':
    case 'token_invalido':
      return error('FICHA-SESION');
    case 'respuesta_invalida':
      return error('FICHA-CONTRATO');
    case 'acceso_denegado':
    case 'rol_no_autorizado':
      return error('FICHA-ACCESO');
    case 'reporte_no_encontrado':
    case 'reporte_id_invalido':
      return error('FICHA-SIN-REPORTE');
    default:
      break;
  }
  if (e.status === 401) return error('FICHA-SESION');
  if (e.status === 403) return error('FICHA-ACCESO');
  if (e.status === 404) return error('FICHA-SIN-REPORTE');
  if (e.status === 429) return error('FICHA-LIMITE');
  if (e.status >= 500) return error('FICHA-SERVIDOR');
  return error('FICHA-DESC');
}

// ── Estados de la consulta ───────────────────────────────────────────────────────────────

export type EstadoFicha =
  | { readonly estado: 'cargando' }
  | { readonly estado: 'lista'; readonly ficha: FichaIntegradaV1 }
  | { readonly estado: 'sin_placa'; readonly ficha: FichaIntegradaV1 }
  | { readonly estado: 'no_configurada'; readonly codigo: 'FICHA-SIN-API'; readonly mensaje: string }
  | { readonly estado: 'error'; readonly codigo: CodigoFicha; readonly mensaje: string };

export const FICHA_CARGANDO: EstadoFicha = { estado: 'cargando' };
export const FICHA_NO_CONFIGURADA: EstadoFicha = { estado: 'no_configurada', codigo: 'FICHA-SIN-API', mensaje: MENSAJE_FICHA['FICHA-SIN-API'] };

/** Ficha ya validada → estado: `consultada` es `lista`; `sin_placa` conserva la respuesta (sin secciones). */
export function estadoDeFicha(ficha: FichaIntegradaV1): EstadoFicha {
  return ficha.estado === 'sin_placa' ? { estado: 'sin_placa', ficha } : { estado: 'lista', ficha };
}

/** Error de la consulta → estado; `FICHA-SIN-API` es el estado `no_configurada`, que no se reintenta. */
export function estadoDeError(e: unknown): EstadoFicha {
  const t = traducirErrorFicha(e);
  return t.codigo === 'FICHA-SIN-API' ? FICHA_NO_CONFIGURADA : { estado: 'error', codigo: t.codigo, mensaje: t.mensaje };
}

/** Ficha del estado (lista o sin placa) o `null`. */
export function fichaDe(estado: EstadoFicha): FichaIntegradaV1 | null {
  return estado.estado === 'lista' || estado.estado === 'sin_placa' ? estado.ficha : null;
}

export const MENSAJE_SIN_PLACA = 'Sin placa legible: no se consultan los registros';

// ── Formatos es-CO ───────────────────────────────────────────────────────────────────────

const PESOS = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0, minimumFractionDigits: 0 });
const ENTERO = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
const DIA = new Intl.DateTimeFormat('es-CO', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' });
const DIA_BOGOTA = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Pesos colombianos como los informa la fuente («$ 711.750»), sin decimales. No finito → «—». */
export function formatearPesos(valor: number | null | undefined): string {
  return valor === null || valor === undefined || !Number.isFinite(valor) ? '—' : PESOS.format(valor);
}

/** Fecha de calendario `AAAA-MM-DD` → «15/03/2027» (sin zona: es un día, no un instante). Inválida o nula → «—». */
export function formatearDia(fecha: string | null | undefined): string {
  if (!fecha || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return '—';
  const instante = new Date(`${fecha}T00:00:00Z`);
  return Number.isNaN(instante.getTime()) ? '—' : DIA.format(instante);
}

/** Día de calendario en Bogotá (`AAAA-MM-DD`) de un instante ISO; inválido → `null`. */
export function diaEnBogota(iso: string | null | undefined): string | null {
  const instante = iso ? new Date(iso) : null;
  return instante && !Number.isNaN(instante.getTime()) ? DIA_BOGOTA.format(instante) : null;
}

/** Documento con su tipo: «CC 1.036.654.821»; los números con letras o guiones (NIT, pasaporte) van tal cual. */
export function formatearDocumento(documento: Propietario['documento']): string {
  const numero = /^\d+$/.test(documento.numero) && documento.tipo !== 'NIT' && documento.tipo !== 'PA' ? ENTERO.format(Number(documento.numero)) : documento.numero;
  return `${documento.tipo} ${numero}`;
}

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
const mayusculaInicial = (texto: string) => (texto ? texto.charAt(0).toUpperCase() + texto.slice(1) : texto);

// ── Etiquetas ────────────────────────────────────────────────────────────────────────────

export const ETIQUETA_CLASE: Readonly<Record<Vehiculo['caracteristicas']['clase'], string>> = {
  automovil: 'Automóvil',
  camioneta: 'Camioneta',
  campero: 'Campero',
  motocicleta: 'Motocicleta',
  bus: 'Bus',
  buseta: 'Buseta',
  microbus: 'Microbús',
  camion: 'Camión',
  tractocamion: 'Tractocamión',
  volqueta: 'Volqueta',
};

export const ETIQUETA_SERVICIO: Readonly<Record<Vehiculo['caracteristicas']['servicio'], string>> = {
  particular: 'Particular',
  publico: 'Público',
  oficial: 'Oficial',
  diplomatico: 'Diplomático',
};

export const ETIQUETA_COMBUSTIBLE: Readonly<Record<Vehiculo['caracteristicas']['combustible'], string>> = {
  gasolina: 'Gasolina',
  diesel: 'Diésel',
  gas_gasolina: 'Gas y gasolina',
  electrico: 'Eléctrico',
  hibrido: 'Híbrido',
};

export const ETIQUETA_REGISTRO: Readonly<Record<Vehiculo['registro']['estado'], string>> = {
  activo: 'Activo',
  inactivo: 'Inactivo',
  cancelado: 'Cancelado',
};

export const ETIQUETA_LIMITACION: Readonly<Record<Vehiculo['registro']['limitaciones'][number]['tipo'], string>> = {
  prenda: 'Prenda',
  embargo: 'Embargo',
  limitacion_propiedad: 'Limitación a la propiedad',
};

export const ETIQUETA_SOAT: Readonly<Record<Vehiculo['soat']['estado'], string>> = {
  vigente: 'Vigente',
  vencido: 'Vencido',
  sin_registro: 'Sin registro',
};

export const ETIQUETA_RTM: Readonly<Record<Vehiculo['rtm']['estado'], string>> = {
  vigente: 'Vigente',
  vencida: 'Vencida',
  no_exigible: 'No exigible',
  sin_registro: 'Sin registro',
};

export const ETIQUETA_LICENCIA: Readonly<Record<Licencia['estado'], string>> = {
  vigente: 'Vigente',
  vencida: 'Vencida',
  suspendida: 'Suspendida',
  cancelada: 'Cancelada',
};

export const ETIQUETA_COMPARENDO: Readonly<Record<Comparendo['estado'], string>> = {
  pendiente: 'Pendiente',
  pagado: 'Pagado',
  acuerdo_pago: 'Acuerdo de pago',
  impugnado: 'Impugnado',
  cobro_coactivo: 'Cobro coactivo',
};

export const ETIQUETA_TIPO_PERSONA: Readonly<Record<Propietario['tipo_persona'], string>> = {
  natural: 'Persona natural',
  juridica: 'Persona jurídica',
};

export const ETIQUETA_DOCUMENTO: Readonly<Record<Propietario['documento']['tipo'], string>> = {
  CC: 'Cédula de ciudadanía',
  CE: 'Cédula de extranjería',
  NIT: 'NIT',
  PA: 'Pasaporte',
  PPT: 'Permiso por protección temporal',
};

export const ETIQUETA_SISTEMA: Readonly<Record<Fuente['sistema'], string>> = {
  runt_vehiculos: 'RUNT · vehículos',
  runt_personas: 'RUNT · personas',
  runt_licencias: 'RUNT · licencias de conducción',
  simit: 'SIMIT · comparendos',
};

export const ETIQUETA_MODO: Readonly<Record<Fuente['modo'], string>> = { simulado: 'Simulado', real: 'Real' };

export const ETIQUETA_RESULTADO: Readonly<Record<Fuente['estado'], string>> = {
  ok: 'Respondió',
  sin_resultado: 'Sin registro',
  no_disponible: 'No respondió',
};

/** Resultado de una fuente en la ficha (`null` si no figura). */
export function resultadoFuente(ficha: FichaIntegradaV1, sistema: Fuente['sistema']): Fuente['estado'] | null {
  return ficha.fuentes.find((f) => f.sistema === sistema)?.estado ?? null;
}

/** Por qué una sección viene vacía, según el resultado de su fuente. */
export function motivoSinSeccion(resultado: Fuente['estado'] | null, sistema: Fuente['sistema']): string {
  const nombre = ETIQUETA_SISTEMA[sistema];
  if (resultado === 'sin_resultado') return `${nombre}: sin registro para esta placa`;
  return `${nombre}: no respondió; la sección no está disponible`;
}

// ── Líneas de las tarjetas ───────────────────────────────────────────────────────────────

export interface LineaRegistro {
  /** Estable: `registro`, `soat`, `rtm`, `limitaciones`, `propietario`, `licencia`, `simit`, `reincidencia`. */
  readonly clave: string;
  /** Rótulo visible y corto («SOAT», «RTM»). */
  readonly rotulo: string;
  /** Rótulo completo para el nombre accesible («Revisión técnico-mecánica»). */
  readonly rotuloAccesible: string;
  /** El rótulo se ve (si el valor solo no se entiende); si no, solo lo oyen los lectores de pantalla. */
  readonly rotuloVisible: boolean;
  readonly valor: string;
  readonly descripcion: string | null;
  readonly tono: TonoResumen;
}

const linea = (l: Partial<LineaRegistro> & Pick<LineaRegistro, 'clave' | 'rotulo' | 'valor'>): LineaRegistro => ({
  rotuloAccesible: l.rotulo,
  rotuloVisible: true,
  descripcion: null,
  tono: 'neutro',
  ...l,
});

/** «RENAULT DUSTER» → «Renault Duster»: la tarjeta es angosta; el detalle conserva el texto de la fuente. */
export function nombrePropio(texto: string): string {
  return texto
    .toLocaleLowerCase('es-CO')
    .split(/(\s+|-)/)
    .map((p) => (p.trim() && p !== '-' ? p.charAt(0).toLocaleUpperCase('es-CO') + p.slice(1) : p))
    .join('');
}

/** Estado del registro y el vehículo según el RUNT («Activo · Renault Duster»; el modelo va en el detalle). */
export function lineaRegistro(v: Vehiculo): LineaRegistro {
  const c = v.caracteristicas;
  return linea({
    clave: 'registro',
    rotulo: 'Registro',
    rotuloAccesible: 'Estado del registro',
    valor: `${ETIQUETA_REGISTRO[v.registro.estado]} · ${nombrePropio(`${c.marca} ${c.linea}`)}`,
    tono: v.registro.estado === 'activo' ? 'ok' : v.registro.estado === 'cancelado' ? 'alarma' : 'aviso',
  });
}

/** SOAT: «Vigente hasta 15/03/2027», «Vencido el …» o «Sin registro». */
export function lineaSoat(s: Vehiculo['soat']): LineaRegistro {
  const base = { clave: 'soat', rotulo: 'SOAT', rotuloAccesible: 'SOAT' } as const;
  if (s.estado === 'vigente') return linea({ ...base, valor: s.vigente_hasta ? `Vigente hasta ${formatearDia(s.vigente_hasta)}` : 'Vigente', tono: 'ok' });
  if (s.estado === 'vencido') return linea({ ...base, valor: s.vigente_hasta ? `Vencido el ${formatearDia(s.vigente_hasta)}` : 'Vencido', tono: 'alarma' });
  return linea({ ...base, valor: 'Sin registro', tono: 'alarma' });
}

/** Revisión técnico-mecánica: vigente, vencida, «No exigible hasta …» o sin registro. */
export function lineaRtm(r: Vehiculo['rtm']): LineaRegistro {
  const base = { clave: 'rtm', rotulo: 'RTM', rotuloAccesible: 'Revisión técnico-mecánica' } as const;
  switch (r.estado) {
    case 'vigente':
      return linea({ ...base, valor: r.vigente_hasta ? `Vigente hasta ${formatearDia(r.vigente_hasta)}` : 'Vigente', tono: 'ok' });
    case 'vencida':
      return linea({ ...base, valor: r.vigente_hasta ? `Vencida el ${formatearDia(r.vigente_hasta)}` : 'Vencida', tono: 'alarma' });
    case 'no_exigible':
      return linea({ ...base, valor: r.primera_exigible ? `No exigible hasta ${formatearDia(r.primera_exigible)}` : 'No exigible todavía', tono: 'ok' });
    default:
      return linea({ ...base, valor: 'Sin registro', tono: 'aviso' });
  }
}

/** Limitaciones (prenda, embargo…) en una línea: «Sin limitaciones», «Prenda · Banco …» o «Prenda y embargo · 2 limitaciones». */
export function lineaLimitaciones(limitaciones: Vehiculo['registro']['limitaciones']): LineaRegistro {
  const base = { clave: 'limitaciones', rotulo: 'Limitaciones', rotuloAccesible: 'Limitaciones a la propiedad' } as const;
  const [primera] = limitaciones;
  if (!primera) return linea({ ...base, valor: 'Sin limitaciones', tono: 'ok' });
  const tono: TonoResumen = limitaciones.some((l) => l.tipo === 'embargo') ? 'alarma' : 'aviso';
  if (limitaciones.length === 1) return linea({ ...base, valor: `${ETIQUETA_LIMITACION[primera.tipo]} · ${primera.entidad}`, tono });
  const tipos = [...new Set(limitaciones.map((l) => ETIQUETA_LIMITACION[l.tipo].toLowerCase()))];
  const texto = tipos.length === 1 ? (tipos[0] ?? '') : `${tipos.slice(0, -1).join(', ')} y ${tipos[tipos.length - 1] ?? ''}`;
  return linea({ ...base, valor: `${mayusculaInicial(texto)} · ${limitaciones.length} limitaciones`, tono });
}

/** Propietario: nombre y documento. */
export function lineaPropietario(p: Propietario): LineaRegistro {
  return linea({ clave: 'propietario', rotulo: 'Propietario', rotuloVisible: false, valor: p.nombre, descripcion: formatearDocumento(p.documento) });
}

/** Licencia del propietario: estado y categorías («Vigente · B1, C1»). */
export function lineaLicencia(l: Licencia): LineaRegistro {
  const categorias = l.categorias.map((c) => c.categoria).join(', ');
  return linea({
    clave: 'licencia',
    rotulo: 'Licencia',
    rotuloAccesible: 'Licencia de conducción',
    valor: `${ETIQUETA_LICENCIA[l.estado]} · ${categorias}`,
    tono: l.estado === 'vigente' ? 'ok' : l.estado === 'vencida' ? 'aviso' : 'alarma',
  });
}

/** Comparendos sin pagar: pendientes y en cobro coactivo (los de acuerdo de pago o impugnados se cuentan aparte). */
export function comparendosPendientes(s: Simit): readonly Comparendo[] {
  return s.comparendos.filter((c) => c.estado === 'pendiente' || c.estado === 'cobro_coactivo');
}

/** SIMIT: «Paz y salvo» o «1 pendiente · $ 711.750» (comparendos sin pagar; el total es el que informa la fuente). */
export function lineaSimit(s: Simit): LineaRegistro {
  const base = { clave: 'simit', rotulo: 'SIMIT', rotuloAccesible: 'Comparendos en SIMIT' } as const;
  if (s.paz_y_salvo) return linea({ ...base, valor: 'Paz y salvo', tono: 'ok' });
  const pendientes = comparendosPendientes(s).length;
  const coactivo = s.comparendos.some((c) => c.estado === 'cobro_coactivo');
  const acuerdos = s.acuerdos_pago ? ` · ${plural(s.acuerdos_pago, 'acuerdo de pago', 'acuerdos de pago')}` : '';
  return linea({
    ...base,
    valor: `${plural(pendientes, 'pendiente', 'pendientes')} · ${formatearPesos(s.total_pendiente)}${acuerdos}`,
    tono: coactivo ? 'alarma' : 'aviso',
  });
}

// ── Reincidencia ─────────────────────────────────────────────────────────────────────────

export interface Reincidencia {
  readonly codigo: string;
  /** Comparendos del mismo código en los 12 meses anteriores al hecho, del más reciente al más antiguo. */
  readonly comparendos: readonly Comparendo[];
}

/**
 * Código de la infracción del expediente: el confirmado por la persona si lo hay y, si no, el de la propuesta
 * preferida (la de la tarjeta «Infracción propuesta»). Sin código → `null`.
 */
export function codigoInfraccionExpediente(propuestas: readonly PropuestaClasificacion[]): string | null {
  const confirmada = propuestas.find((p) => p.fuente === 'humano' && !!p.codigo);
  return confirmada?.codigo ?? propuestaPreferida(propuestas)?.codigo ?? null;
}

/** Un año antes de un día `AAAA-MM-DD` (el 29 de febrero compara bien como texto). */
const unAnoAntes = (dia: string): string => `${String(Number(dia.slice(0, 4)) - 1).padStart(4, '0')}${dia.slice(4)}`;

/**
 * Reincidencia: comparendos del propietario con el MISMO código que la infracción del expediente fechados en los
 * 12 meses anteriores al hecho, contados desde el día (Bogotá) en que el servidor recibió el reporte, ambos extremos
 * incluidos. Los posteriores al hecho no son antecedentes. Cuenta cualquier estado (pagado incluido): es un
 * antecedente, no una sanción nueva. Sin código, sin SIMIT o sin coincidencias → `null`.
 */
export function reincidencia(simit: Simit | null, codigo: string | null, recibidoEn: string | null): Reincidencia | null {
  const hasta = diaEnBogota(recibidoEn);
  const objetivo = codigo?.trim().toUpperCase() ?? '';
  if (!simit || !objetivo || !hasta) return null;
  const desde = unAnoAntes(hasta);
  const comparendos = simit.comparendos
    .filter((c) => c.codigo.toUpperCase() === objetivo && c.fecha >= desde && c.fecha <= hasta)
    .sort((a, b) => b.fecha.localeCompare(a.fecha));
  return comparendos.length ? { codigo: objetivo, comparendos } : null;
}

/** Reincidencia en una línea: «C.02 el 08/05/2026» o «C.02 · 2 comparendos en 12 meses». */
export function lineaReincidencia(r: Reincidencia): LineaRegistro {
  const [ultimo] = r.comparendos;
  return linea({
    clave: 'reincidencia',
    rotulo: 'Reincidencia',
    rotuloAccesible: 'Reincidencia en la misma infracción',
    valor: r.comparendos.length === 1 && ultimo ? `${r.codigo} el ${formatearDia(ultimo.fecha)}` : `${r.codigo} · ${r.comparendos.length} comparendos en 12 meses`,
    tono: 'aviso',
  });
}

// ── Tarjetas de la mesa de decisión ──────────────────────────────────────────────────────

export type TipoTarjetaRegistro = 'runt' | 'propietario';

export interface TarjetaRegistro {
  readonly tipo: TipoTarjetaRegistro;
  readonly titulo: string;
  readonly estado: EstadoFicha['estado'];
  /** La responde el proveedor simulado: distintivo «Simulado». */
  readonly simulado: boolean;
  readonly lineas: readonly LineaRegistro[];
  /** Sin líneas: por qué (sin placa, fuente sin registro, error…). */
  readonly mensaje: string;
  /** Código `FICHA-*` visible del error (solo `error` y `no_configurada`). */
  readonly codigo: CodigoFicha | null;
  readonly reintentable: boolean;
  /** Tono del borde: el más grave de sus líneas (el texto lo dice; nunca solo color). */
  readonly tono: TonoResumen | null;
}

export const TITULO_TARJETA: Readonly<Record<TipoTarjetaRegistro, string>> = { runt: 'Registro RUNT', propietario: 'Propietario y SIMIT' };

/** Lo que la tarjeta necesita del expediente: el código de su infracción y el instante de recepción. */
export interface ContextoRegistros {
  readonly codigoInfraccion: string | null;
  readonly recibidoEn: string | null;
}

/** El tono más grave: alarma > aviso > todo ok > neutro. */
export function tonoDe(lineas: readonly LineaRegistro[]): TonoResumen | null {
  const tonos = lineas.map((l) => l.tono);
  if (tonos.includes('alarma')) return 'alarma';
  if (tonos.includes('aviso')) return 'aviso';
  return tonos.length && tonos.every((t) => t === 'ok') ? 'ok' : null;
}

const vacia = (tipo: TipoTarjetaRegistro, estado: EstadoFicha['estado'], extra: Partial<TarjetaRegistro> = {}): TarjetaRegistro => ({
  tipo,
  titulo: TITULO_TARJETA[tipo],
  estado,
  simulado: false,
  lineas: [],
  mensaje: '',
  codigo: null,
  reintentable: false,
  tono: null,
  ...extra,
});

const conLineas = (tipo: TipoTarjetaRegistro, ficha: FichaIntegradaV1, lineas: readonly LineaRegistro[], mensaje = ''): TarjetaRegistro =>
  vacia(tipo, 'lista', { simulado: ficha.simulado, lineas, mensaje, tono: tonoDe(lineas) });

function tarjetaRunt(ficha: FichaIntegradaV1): TarjetaRegistro {
  const v = ficha.vehiculo;
  if (!v) {
    const resultado = resultadoFuente(ficha, 'runt_vehiculos');
    return vacia('runt', 'lista', {
      simulado: ficha.simulado,
      mensaje: resultado === 'sin_resultado' ? 'El RUNT no tiene registro de esta placa: revisa la lectura de la placa.' : 'El RUNT de vehículos no respondió.',
      tono: resultado === 'sin_resultado' ? 'aviso' : null,
      reintentable: resultado !== 'sin_resultado',
    });
  }
  // Tres líneas en la tarjeta: las limitaciones solo cuando las hay (el apartado muestra siempre su estado).
  const lineas = [lineaRegistro(v), lineaSoat(v.soat), lineaRtm(v.rtm)];
  if (v.registro.limitaciones.length) lineas.push(lineaLimitaciones(v.registro.limitaciones));
  return conLineas('runt', ficha, lineas);
}

function tarjetaPropietario(ficha: FichaIntegradaV1, contexto: ContextoRegistros): TarjetaRegistro {
  const lineas: LineaRegistro[] = [];
  const p = ficha.propietario;
  if (p) lineas.push(lineaPropietario(p));
  else lineas.push(linea({ clave: 'propietario', rotulo: 'Propietario', rotuloVisible: false, valor: 'Sin dato', descripcion: motivoSinSeccion(resultadoFuente(ficha, 'runt_personas'), 'runt_personas') }));
  if (ficha.licencia) lineas.push(lineaLicencia(ficha.licencia));
  else if (p?.tipo_persona === 'juridica') lineas.push(linea({ clave: 'licencia', rotulo: 'Licencia', rotuloAccesible: 'Licencia de conducción', valor: 'No aplica (persona jurídica)' }));
  else {
    const resultado = resultadoFuente(ficha, 'runt_licencias');
    lineas.push(
      linea({
        clave: 'licencia',
        rotulo: 'Licencia',
        rotuloAccesible: 'Licencia de conducción',
        valor: resultado === 'sin_resultado' ? 'Sin licencia registrada' : 'No disponible',
        tono: resultado === 'sin_resultado' ? 'aviso' : 'neutro',
      }),
    );
  }
  if (ficha.simit) lineas.push(lineaSimit(ficha.simit));
  else {
    const resultado = resultadoFuente(ficha, 'simit');
    lineas.push(linea({ clave: 'simit', rotulo: 'SIMIT', rotuloAccesible: 'Comparendos en SIMIT', valor: resultado === 'sin_resultado' ? 'Sin comparendos registrados' : 'No disponible' }));
  }
  const r = reincidencia(ficha.simit, contexto.codigoInfraccion, contexto.recibidoEn);
  if (r) lineas.push(lineaReincidencia(r));
  return conLineas('propietario', ficha, lineas);
}

/** Las dos tarjetas («Registro RUNT» y «Propietario y SIMIT») para cualquier estado de la consulta. */
export function tarjetasRegistro(estado: EstadoFicha, contexto: ContextoRegistros): readonly [TarjetaRegistro, TarjetaRegistro] {
  switch (estado.estado) {
    case 'cargando':
      return [vacia('runt', 'cargando'), vacia('propietario', 'cargando')];
    case 'sin_placa':
      return [
        vacia('runt', 'sin_placa', { simulado: estado.ficha.simulado, mensaje: MENSAJE_SIN_PLACA }),
        vacia('propietario', 'sin_placa', { simulado: estado.ficha.simulado, mensaje: MENSAJE_SIN_PLACA }),
      ];
    case 'no_configurada':
      return [
        vacia('runt', 'no_configurada', { mensaje: estado.mensaje, codigo: estado.codigo }),
        vacia('propietario', 'no_configurada', { mensaje: estado.mensaje, codigo: estado.codigo }),
      ];
    case 'error':
      return [
        vacia('runt', 'error', { mensaje: estado.mensaje, codigo: estado.codigo, reintentable: true }),
        vacia('propietario', 'error', { mensaje: estado.mensaje, codigo: estado.codigo, reintentable: true }),
      ];
    case 'lista':
      return [tarjetaRunt(estado.ficha), tarjetaPropietario(estado.ficha, contexto)];
  }
}

// ── Resumen del apartado ─────────────────────────────────────────────────────────────────

/** Línea de resumen del apartado «Registros RUNT y SIMIT» mientras está plegado. */
export function resumenRegistros(estado: EstadoFicha): string {
  switch (estado.estado) {
    case 'cargando':
      return 'Consultando RUNT y SIMIT…';
    case 'sin_placa':
      return MENSAJE_SIN_PLACA;
    case 'no_configurada':
      return `API de registros no configurada (${estado.codigo})`;
    case 'error':
      return `Registros no disponibles (${estado.codigo})`;
    case 'lista': {
      const f = estado.ficha;
      const partes: string[] = [f.simulado ? 'Datos simulados' : 'Datos de RUNT y SIMIT'];
      if (f.vehiculo) {
        partes.push(`registro ${ETIQUETA_REGISTRO[f.vehiculo.registro.estado].toLowerCase()}`);
        partes.push(`SOAT ${ETIQUETA_SOAT[f.vehiculo.soat.estado].toLowerCase()}`);
        partes.push(`RTM ${ETIQUETA_RTM[f.vehiculo.rtm.estado].toLowerCase()}`);
      } else partes.push('vehículo sin registro');
      if (f.simit) partes.push(f.simit.paz_y_salvo ? 'SIMIT a paz y salvo' : plural(comparendosPendientes(f.simit).length, 'comparendo pendiente', 'comparendos pendientes'));
      return partes.join(' · ');
    }
  }
}

// ── Detalle del apartado ─────────────────────────────────────────────────────────────────

export interface FilaDetalle {
  readonly rotulo: string;
  readonly valor: string;
  readonly tono?: TonoResumen;
}

const si = (valor: boolean) => (valor ? 'Sí' : 'No');
const oGuion = (valor: string | number | null | undefined) => (valor === null || valor === undefined || valor === '' ? '—' : String(valor));

/** Identificación del vehículo (VIN, motor, chasis y serie). */
export function filasIdentificacion(v: Vehiculo): readonly FilaDetalle[] {
  const i = v.identificacion;
  return [
    { rotulo: 'VIN', valor: oGuion(i.vin) },
    { rotulo: 'Número de motor', valor: oGuion(i.numero_motor) },
    { rotulo: 'Número de chasis', valor: oGuion(i.numero_chasis) },
    { rotulo: 'Número de serie', valor: oGuion(i.numero_serie) },
  ];
}

/** Características del vehículo según el registro. */
export function filasCaracteristicas(v: Vehiculo): readonly FilaDetalle[] {
  const c = v.caracteristicas;
  return [
    { rotulo: 'Marca', valor: c.marca },
    { rotulo: 'Línea', valor: c.linea },
    { rotulo: 'Modelo', valor: String(c.modelo) },
    { rotulo: 'Color', valor: c.color },
    { rotulo: 'Clase', valor: ETIQUETA_CLASE[c.clase] },
    { rotulo: 'Servicio', valor: ETIQUETA_SERVICIO[c.servicio] },
    { rotulo: 'Carrocería', valor: c.carroceria },
    { rotulo: 'Combustible', valor: ETIQUETA_COMBUSTIBLE[c.combustible] },
    { rotulo: 'Cilindraje', valor: c.cilindraje_cc === null ? '—' : `${ENTERO.format(c.cilindraje_cc)} cc` },
    { rotulo: 'Capacidad', valor: plural(c.capacidad_pasajeros, 'pasajero', 'pasajeros') },
    { rotulo: 'Puertas', valor: oGuion(c.puertas) },
  ];
}

/** Registro (estado, matrícula, organismo, blindaje e importación). */
export function filasRegistro(v: Vehiculo): readonly FilaDetalle[] {
  const r = v.registro;
  return [
    { rotulo: 'Estado del registro', valor: ETIQUETA_REGISTRO[r.estado], tono: lineaRegistro(v).tono },
    { rotulo: 'Fecha de matrícula', valor: formatearDia(r.fecha_matricula) },
    { rotulo: 'Organismo de tránsito', valor: r.organismo_transito },
    { rotulo: 'Blindado', valor: si(r.blindado) },
    { rotulo: 'Importado', valor: si(r.importado) },
  ];
}

const vigencia = (desde: string | null, hasta: string | null) => (desde || hasta ? `${formatearDia(desde)} a ${formatearDia(hasta)}` : '—');

export function filasSoat(s: Vehiculo['soat']): readonly FilaDetalle[] {
  return [
    { rotulo: 'Estado', valor: ETIQUETA_SOAT[s.estado], tono: lineaSoat(s).tono },
    { rotulo: 'Aseguradora', valor: oGuion(s.aseguradora) },
    { rotulo: 'Número de póliza', valor: oGuion(s.numero_poliza) },
    { rotulo: 'Vigencia', valor: vigencia(s.vigente_desde, s.vigente_hasta) },
  ];
}

export function filasRtm(r: Vehiculo['rtm']): readonly FilaDetalle[] {
  return [
    { rotulo: 'Estado', valor: ETIQUETA_RTM[r.estado], tono: lineaRtm(r).tono },
    { rotulo: 'Centro de diagnóstico', valor: oGuion(r.cda) },
    { rotulo: 'Número de certificado', valor: oGuion(r.numero_certificado) },
    { rotulo: 'Vigencia', valor: vigencia(r.vigente_desde, r.vigente_hasta) },
    { rotulo: 'Exigible desde', valor: formatearDia(r.primera_exigible) },
  ];
}

/** Todos los datos del propietario (el personal los ve completos). */
export function filasPropietario(p: Propietario): readonly FilaDetalle[] {
  return [
    { rotulo: 'Nombre', valor: p.nombre },
    { rotulo: 'Tipo de persona', valor: ETIQUETA_TIPO_PERSONA[p.tipo_persona] },
    { rotulo: 'Documento', valor: `${ETIQUETA_DOCUMENTO[p.documento.tipo]} · ${formatearDocumento(p.documento)}` },
    { rotulo: 'Municipio', valor: p.municipio },
    { rotulo: 'Dirección', valor: oGuion(p.direccion) },
    { rotulo: 'Teléfono', valor: oGuion(p.telefono) },
    { rotulo: 'Correo', valor: oGuion(p.correo) },
    { rotulo: 'Propietario desde', valor: formatearDia(p.propietario_desde) },
  ];
}

export function filasLicencia(l: Licencia): readonly FilaDetalle[] {
  return [
    { rotulo: 'Número', valor: l.numero },
    { rotulo: 'Estado', valor: ETIQUETA_LICENCIA[l.estado], tono: lineaLicencia(l).tono },
    { rotulo: 'Organismo', valor: l.organismo },
    { rotulo: 'Expedida el', valor: formatearDia(l.expedida_en) },
  ];
}

export function filasSimit(s: Simit): readonly FilaDetalle[] {
  return [
    { rotulo: 'Paz y salvo', valor: si(s.paz_y_salvo), tono: s.paz_y_salvo ? 'ok' : 'aviso' },
    { rotulo: 'Total pendiente', valor: formatearPesos(s.total_pendiente) },
    { rotulo: 'Acuerdos de pago', valor: String(s.acuerdos_pago) },
  ];
}

export interface FilaComparendo {
  readonly numero: string;
  readonly fecha: string;
  readonly codigo: string;
  readonly descripcion: string;
  readonly ciudad: string;
  readonly estado: string;
  readonly valor: string;
  /** Mismo código que la infracción del expediente dentro de los 12 meses (reincidencia). */
  readonly reincide: boolean;
}

/** Comparendos para la tabla, del más reciente al más antiguo, marcando los que cuentan como reincidencia. */
export function filasComparendos(s: Simit, r: Reincidencia | null): readonly FilaComparendo[] {
  const reinciden = new Set(r?.comparendos.map((c) => c.numero) ?? []);
  return [...s.comparendos]
    .sort((a, b) => b.fecha.localeCompare(a.fecha))
    .map((c) => ({
      numero: c.numero,
      fecha: formatearDia(c.fecha),
      codigo: c.codigo,
      descripcion: c.descripcion,
      ciudad: c.ciudad,
      estado: ETIQUETA_COMPARENDO[c.estado],
      valor: formatearPesos(c.valor),
      reincide: reinciden.has(c.numero),
    }));
}

export interface FilaFuente {
  readonly sistema: string;
  readonly modo: string;
  readonly resultado: string;
  readonly tono: TonoResumen;
}

export function filasFuentes(ficha: FichaIntegradaV1): readonly FilaFuente[] {
  return ficha.fuentes.map((f) => ({
    sistema: ETIQUETA_SISTEMA[f.sistema],
    modo: ETIQUETA_MODO[f.modo],
    resultado: ETIQUETA_RESULTADO[f.estado],
    tono: f.estado === 'ok' ? 'ok' : f.estado === 'sin_resultado' ? 'aviso' : 'alarma',
  }));
}

/** Instante de la consulta en Bogotá (lo fija el servidor). */
export function horaConsulta(ficha: FichaIntegradaV1): string {
  return formatearFechaHora(ficha.consultado_en);
}

export const AVISO_SIMULADO =
  'Datos simulados para la demostración: personas, vehículos y comparendos inventados. La conexión con RUNT y SIMIT se hace cambiando el proveedor de la API, sin tocar esta pantalla.';
