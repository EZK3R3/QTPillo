import { GUIA_ESTADOS_ANALISIS, guiaEstado } from '../../../compartido/estados/estados-guia';
import { formatearNumero } from '../../../compartido/ui/formato-es-co';
import { presentarDecisionUmbral } from '../../../compartido/ui/score-card.logica';
import { ETIQUETA_ACCION } from '../decision.logica';
import { codigoConLiteral, reglaSinCotejar } from '../propuestas.logica';
import type { ExpedienteCompleto } from '../servicios/expediente.service';
import { fichasInfraccion } from './infraccion.logica';
import type { AlertaPrioritaria } from './resumen.logica';
import { atributosDiscrepantes } from './comparacion-vehiculo.logica';
import { ETIQUETA_FAMILIA, presentarLecturaPlaca } from './vehiculo.logica';
import { comparacionDeTipos } from './afirmaciones.logica';
import type { ModoVista } from './vista-expediente.service';

/**
 * Apartados plegables del expediente (DA-88): ocho grupos con su ancla `#exp-*`, su atajo (1–8) y una línea de
 * resumen que dice lo esencial mientras están plegados. En la vista Simplificada abren plegados; en la Detallada,
 * todos abiertos. Dos columnas desde 1024 px: la primera con lo que sustenta la propuesta (guía, infracción y
 * contexto, vehículo y captura, evaluación) y la segunda con el proceso y las integraciones (análisis y custodia,
 * decisiones, retroalimentación y los registros RUNT y SIMIT del vehículo, DA-96).
 */

export type IdGrupo = 'guia' | 'infraccion' | 'vehiculo' | 'evaluacion' | 'analisis' | 'decisiones' | 'retroalimentacion' | 'registros';

export interface DefinicionGrupo {
  readonly id: IdGrupo;
  readonly titulo: string;
  /** `id` del encabezado: destino de navegación y del foco. */
  readonly ancla: string;
  readonly atajo: string;
  readonly columna: 1 | 2;
}

export const GRUPOS: readonly DefinicionGrupo[] = [
  { id: 'guia', titulo: 'Guía de este estado', ancla: 'exp-guia', atajo: '1', columna: 1 },
  { id: 'infraccion', titulo: 'Infracción y contexto', ancla: 'exp-infraccion', atajo: '2', columna: 1 },
  { id: 'vehiculo', titulo: 'Vehículo y captura', ancla: 'exp-vehiculo', atajo: '3', columna: 1 },
  { id: 'evaluacion', titulo: 'Evaluación de la evidencia', ancla: 'exp-score', atajo: '4', columna: 1 },
  { id: 'analisis', titulo: 'Análisis y custodia', ancla: 'exp-analisis', atajo: '5', columna: 2 },
  { id: 'decisiones', titulo: 'Decisiones registradas', ancla: 'exp-decisiones', atajo: '6', columna: 2 },
  { id: 'retroalimentacion', titulo: 'Retroalimentación del equipo', ancla: 'exp-retro', atajo: '7', columna: 2 },
  { id: 'registros', titulo: 'Registros RUNT y SIMIT', ancla: 'exp-registros', atajo: '8', columna: 2 },
];

export const IDS_GRUPOS: readonly IdGrupo[] = GRUPOS.map((g) => g.id);

export type EstadoGrupos = Readonly<Record<IdGrupo, boolean>>;

/** Todos abiertos o todos plegados. */
export function estadoUniforme(abierto: boolean): EstadoGrupos {
  return Object.fromEntries(IDS_GRUPOS.map((id) => [id, abierto])) as Record<IdGrupo, boolean>;
}

/** Estado de los apartados al entrar en una vista: Detallada = todos abiertos; Simplificada = todos plegados. */
export function estadoDeVista(modo: ModoVista): EstadoGrupos {
  return estadoUniforme(modo === 'detallada');
}

export function todosAbiertos(estado: EstadoGrupos): boolean {
  return IDS_GRUPOS.every((id) => estado[id]);
}

/** «Expandir todo» si alguno está plegado; «Contraer todo» si todos están abiertos. */
export function alternarTodos(estado: EstadoGrupos): EstadoGrupos {
  return estadoUniforme(!todosAbiertos(estado));
}

export function alternarGrupo(estado: EstadoGrupos, id: IdGrupo): EstadoGrupos {
  return { ...estado, [id]: !estado[id] };
}

export function conGrupo(estado: EstadoGrupos, id: IdGrupo, abierto: boolean): EstadoGrupos {
  return estado[id] === abierto ? estado : { ...estado, [id]: abierto };
}

/** Grupo de un atajo numérico (1–8) o `null`. */
export function grupoDeAtajo(tecla: string): IdGrupo | null {
  return GRUPOS.find((g) => g.atajo === tecla)?.id ?? null;
}

export function definicionGrupo(id: IdGrupo): DefinicionGrupo {
  return GRUPOS.find((g) => g.id === id) as DefinicionGrupo;
}

/** Apartado donde vive el detalle de una alerta (la evidencia y la cabecera están siempre a la vista). */
export function grupoDeDestino(destino: AlertaPrioritaria['destino']): IdGrupo | null {
  switch (destino) {
    case 'exp-cadena':
      return 'analisis';
    case 'exp-vehiculo':
    case 'exp-captura':
      return 'vehiculo';
    case 'exp-score':
      return 'evaluacion';
    default:
      return null;
  }
}

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

function resumenGuia(d: ExpedienteCompleto): string {
  const g = guiaEstado(d.reporte.estado);
  return g ? `${g.etiqueta_personal} · ${g.siguiente_paso}` : 'Estado desconocido';
}

function resumenInfraccion(d: ExpedienteCompleto): string {
  const fichas = fichasInfraccion(d.propuestas, d.catalogo?.datos ?? {}, []);
  const partes: string[] = [];
  const confirmada = fichas.find((f) => f.confirmada);
  const propuestas = fichas.filter((f) => !f.confirmada && f.codigo);
  if (confirmada) partes.push(`Confirmada: ${codigoConLiteral(confirmada.codigo, confirmada.literales.length === 1 ? (confirmada.literales[0] ?? null) : null)}`);
  if (propuestas.length) {
    partes.push(propuestas.map((f) => codigoConLiteral(f.codigo, f.literales.length === 1 ? (f.literales[0] ?? null) : null)).join(' · '));
  } else if (!confirmada) {
    partes.push('Sin propuesta de código');
  }
  const automaticas = d.propuestas.filter((p) => p.fuente !== 'humano').length;
  if (automaticas) partes.push(plural(automaticas, 'propuesta', 'propuestas'));
  if (reglaSinCotejar(d.propuestas)) partes.push('regla sin cotejar');
  const contexto = d.contexto;
  if (contexto && !contexto.disponible) partes.push('contexto no disponible');
  else if (contexto?.datos?.origenDato === 'simulado') partes.push('contexto con datos de prueba');
  return partes.join(' · ');
}

function resumenVehiculo(d: ExpedienteCompleto): string {
  const comparacion = comparacionDeTipos(d);
  const objetivo = d.vehiculos.find((v) => v.esObjetivo) ?? null;
  const placa = presentarLecturaPlaca(objetivo, d.vehiculosConsultaFallida);
  const tipo = comparacion.consenso ? ETIQUETA_FAMILIA[comparacion.consenso] : 'Tipo sin determinar';
  const cotejo = comparacion.discrepancia
    ? 'las fuentes no coinciden'
    : comparacion.lecturas.length > 1
      ? `${comparacion.lecturas.length} fuentes coinciden`
      : comparacion.lecturas.length
        ? 'una sola fuente'
        : 'sin fuentes';
  const partes = [tipo, placa.estado === 'obtenida' ? `placa ${placa.texto}` : placa.mensaje.toLowerCase(), cotejo];
  const registro = objetivo?.comparacionVehiculo ?? null;
  if (registro) partes.push(atributosDiscrepantes(registro).length ? 'difiere del registro' : 'registro sin diferencias');
  if (d.tieneClip) partes.push('con clip de video');
  return partes.join(' · ');
}

function cotejoArchivos(d: ExpedienteCompleto): string {
  if (!d.originales.length) return 'sin originales';
  if (d.originales.every((o) => o.hashCoincide === true)) return 'archivos: coinciden';
  if (d.originales.some((o) => o.hashCoincide === false)) return 'archivos: no coinciden';
  return 'archivos: sin cotejar';
}

function resumenEvaluacion(d: ExpedienteCompleto): string {
  const card = d.score?.card ?? null;
  let resultado: string;
  if (d.reporte.errorAnalisisRecurrente === true && d.score) resultado = 'Score de una corrida anterior: no se usa para decidir';
  else if (card) resultado = `${formatearNumero(card.score, 0)}/100 · ${presentarDecisionUmbral(card.decision_umbral).etiqueta}`;
  else if (d.score) resultado = 'No se puede usar esta evaluación (SC-FORMA)';
  else resultado = 'Sin evaluación vigente';
  return `${resultado} · ${cotejoArchivos(d)}`;
}

function resumenAnalisis(d: ExpedienteCompleto): string {
  const partes: string[] = [];
  const traza = d.traza;
  const vigente = traza?.datos?.corridas[0] ?? null;
  if (traza && !traza.disponible) partes.push('trazabilidad no disponible');
  else if (vigente) {
    const etiqueta = (GUIA_ESTADOS_ANALISIS as Readonly<Record<string, { etiqueta: string }>>)[vigente.estado]?.etiqueta ?? vigente.estado;
    partes.push(`Versión ${vigente.version} · ${etiqueta}`);
  } else partes.push('sin corridas visibles');
  partes.push(!d.integridad ? 'cadena sin verificar' : d.integridad.integra ? `cadena íntegra (${plural(d.integridad.eventos, 'evento', 'eventos')})` : 'cadena rota');
  return partes.join(' · ');
}

function resumenDecisiones(d: ExpedienteCompleto): string {
  const ultima = d.decisiones[0];
  if (!ultima) return 'Todavía no hay decisiones humanas';
  return `${plural(d.decisiones.length, 'decisión', 'decisiones')} · última: ${ETIQUETA_ACCION[ultima.accion]}`;
}

/**
 * Línea de resumen de cada apartado plegado. La retroalimentación y los registros dependen de lecturas propias
 * (`RetroalimentacionEstado`, `FichaIntegradaService`): el expediente reemplaza estas dos con su estado.
 */
export function resumenesGrupos(d: ExpedienteCompleto): Readonly<Record<IdGrupo, string>> {
  return {
    guia: resumenGuia(d),
    infraccion: resumenInfraccion(d),
    vehiculo: resumenVehiculo(d),
    evaluacion: resumenEvaluacion(d),
    analisis: resumenAnalisis(d),
    decisiones: resumenDecisiones(d),
    retroalimentacion: 'Sin retroalimentación registrada',
    registros: 'Consultando RUNT y SIMIT…',
  };
}
