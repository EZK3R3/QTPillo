import { esAlarmaFirma, resumirFirmas, type VerificacionFirma } from '../../../compartido/custodia/firma.logica';
import { describirEvento } from '../../../compartido/custodia/payload-custodia';
import { ROTULO_ACCIONES_POSIBLES, guiaEstado } from '../../../compartido/estados/estados-guia';
import { formatearNumero } from '../../../compartido/ui/formato-es-co';
import { presentarDecisionUmbral } from '../../../compartido/ui/score-card.logica';
import { ETIQUETA_ACCION, ETIQUETA_CATEGORIA } from '../decision.logica';
import { codigoConLiteral, ETIQUETA_FUENTE, propuestaPreferida } from '../propuestas.logica';
import type { ExpedienteCompleto } from '../servicios/expediente.service';
import type { MetadatosCaptura } from './modelo';
import { fichasInfraccion } from './infraccion.logica';
import { compararTipos, ETIQUETA_FAMILIA, hechoPorClave } from './vehiculo.logica';

/**
 * Resumen «en diez segundos» del expediente (T14): QUÉ se denuncia, SOBRE QUÉ vehículo, CON QUÉ respaldo y QUÉ le
 * toca hacer a quien revisa; más el desfase entre captura y recepción y el origen de la captura para la cabecera.
 * La propuesta de la IA se presenta como propuesta, nunca como decisión.
 */

const MINUTO = 60_000;
/** Por encima de este desfase entre la captura y la recepción se avisa (guía de revisión). */
export const DESFASE_ALERTA_MIN = 5;
/** Tolerancia al reloj del dispositivo antes de llamar «posterior» a una captura. */
const TOLERANCIA_RELOJ_MS = MINUTO;

export type TonoResumen = 'ok' | 'aviso' | 'alarma' | 'neutro';

export interface DesfaseCaptura {
  readonly tono: TonoResumen;
  readonly minutos: number | null;
  readonly texto: string;
}

/** «3 min», «2 h 5 min», «1 día 3 h». */
export function duracionHumana(ms: number): string {
  const minutos = Math.round(Math.abs(ms) / MINUTO);
  if (minutos < 1) return 'menos de 1 min';
  if (minutos < 60) return `${minutos} min`;
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return minutos % 60 ? `${horas} h ${minutos % 60} min` : `${horas} h`;
  const dias = Math.floor(horas / 24);
  return horas % 24 ? `${dias} ${dias === 1 ? 'día' : 'días'} ${horas % 24} h` : `${dias} ${dias === 1 ? 'día' : 'días'}`;
}

/**
 * Captura vs recepción. La hora de captura es del dispositivo (una señal, no un hecho); la de recepción la fija el
 * servidor. Más de 5 min, o una captura posterior a la recepción, se avisa.
 */
export function desfaseCaptura(capturadoEn: string | null, recibidoEn: string): DesfaseCaptura {
  const captura = capturadoEn ? Date.parse(capturadoEn) : NaN;
  const recibido = Date.parse(recibidoEn);
  if (Number.isNaN(captura) || Number.isNaN(recibido)) {
    return { tono: 'neutro', minutos: null, texto: 'Sin hora de captura del dispositivo' };
  }
  const diferencia = recibido - captura;
  const minutos = Math.round(diferencia / MINUTO);
  if (diferencia < -TOLERANCIA_RELOJ_MS) {
    return { tono: 'alarma', minutos, texto: `Capturada ${duracionHumana(diferencia)} DESPUÉS de recibirse: el reloj del dispositivo no cuadra` };
  }
  const texto = `Capturada ${duracionHumana(diferencia)} antes de enviarse`;
  return diferencia > DESFASE_ALERTA_MIN * MINUTO
    ? { tono: 'aviso', minutos, texto: `${texto} (más de ${DESFASE_ALERTA_MIN} min)` }
    : { tono: 'ok', minutos, texto };
}

export interface OrigenCapturaVista {
  readonly etiqueta: string;
  readonly demo: boolean;
  readonly escenario: string | null;
  /** La vía declarada en los metadatos no corresponde al origen del reporte. */
  readonly incoherente: boolean;
}

export function origenCaptura(origen: string, metadatos: MetadatosCaptura | null | undefined): OrigenCapturaVista {
  const via = metadatos?.via ?? null;
  const incoherente = !!via && ((origen === 'live' && via !== 'camara') || (origen === 'galeria' && via !== 'galeria'));
  const escenario = metadatos?.escenario_demo ?? null;
  if (origen === 'live') return { etiqueta: 'Cámara en vivo', demo: false, escenario, incoherente };
  if (origen === 'galeria') return { etiqueta: 'Galería (modo demo)', demo: true, escenario, incoherente };
  return { etiqueta: 'Origen desconocido', demo: false, escenario, incoherente };
}

export interface TarjetaResumen {
  readonly clave: 'que' | 'vehiculo' | 'respaldo' | 'accion';
  readonly titulo: string;
  readonly valor: string;
  readonly detalle: string;
  readonly tono: TonoResumen;
  /** Sección del expediente a la que lleva «Ver detalle». */
  readonly seccion: string;
}

/**
 * Las cuatro tarjetas del resumen. `firmas` son las verificaciones del navegador (vacío mientras verifica).
 */
export function resumenCaso(d: ExpedienteCompleto, firmas: Readonly<Record<number, VerificacionFirma>>): TarjetaResumen[] {
  const preferida = propuestaPreferida(d.propuestas);
  const catalogo = d.catalogo?.datos ?? {};
  const infraccion = preferida?.codigo ? catalogo[preferida.codigo] : undefined;
  const final = d.decisiones.find((x) => x.accion !== 'devolver') ?? null;
  // Códigos distintos que la IA propone (con su literal), en el orden de las fichas.
  const codigosPropuestos = fichasInfraccion(d.propuestas, catalogo, [])
    .filter((f) => !f.confirmada && f.codigo)
    .map((f) => codigoConLiteral(f.codigo, f.literales.length === 1 ? (f.literales[0] ?? null) : null))
    .slice(0, 3);
  const confirmada = final?.codigo ? catalogo[final.codigo] : undefined;
  const que: TarjetaResumen = final
    ? {
        clave: 'que',
        titulo: 'Qué se decidió',
        valor:
          final.accion === 'aprobar'
            ? codigoConLiteral(final.codigo, final.literal)
            : final.accion === 'rechazar'
              ? 'No procede'
              : 'Duplicado de otro expediente',
        detalle: `${ETIQUETA_ACCION[final.accion]} por validación humana${final.categoria ? ` (${ETIQUETA_CATEGORIA[final.categoria]})` : ''}${
          confirmada ? ` · ${confirmada.descripcion.slice(0, 80)}${confirmada.descripcion.length > 80 ? '…' : ''}` : ''
        }`,
        tono: 'ok',
        seccion: 'exp-decisiones',
      }
    : preferida
    ? {
        clave: 'que',
        titulo: 'Qué se denuncia',
        valor: codigosPropuestos.length > 1 ? codigosPropuestos.join(' · ') : codigoConLiteral(preferida.codigo, preferida.literal),
        detalle:
          codigosPropuestos.length > 1
            ? `${codigosPropuestos.length} infracciones propuestas; la de mayor confianza: ${codigoConLiteral(preferida.codigo, preferida.literal)} (${ETIQUETA_FUENTE[preferida.fuente]}, ${formatearNumero(preferida.confianza, 2)}). Tú confirmas o corriges`
            : `${infraccion ? `${infraccion.descripcion.slice(0, 90)}${infraccion.descripcion.length > 90 ? '…' : ''} · ` : ''}Propuesta de ${ETIQUETA_FUENTE[preferida.fuente]} (${formatearNumero(preferida.confianza, 2)}): tú confirmas o corriges`,
        tono: 'neutro',
        seccion: 'exp-infraccion',
      }
    : {
        clave: 'que',
        titulo: 'Qué se denuncia',
        valor: 'Sin propuesta de código',
        detalle: d.propuestas.some((p) => p.fuente !== 'humano')
          ? 'Ninguna propuesta cumple su esquema con un código del catálogo: clasifica tú'
          : 'El análisis no propuso un código: clasifica tú',
        tono: 'aviso',
        seccion: 'exp-infraccion',
      };

  const hechos = d.hechos?.datos ?? [];
  const objetivo = d.vehiculos.find((v) => v.esObjetivo) ?? null;
  const comparacion = compararTipos([
    { fuente: 'declarado', valor: d.reporte.tipoDeclarado },
    { fuente: 'dispositivo', valor: d.reporte.metadatos?.objetivo?.clase, confianza: d.reporte.metadatos?.objetivo?.confianza ?? null },
    { fuente: 'analisis', valor: objetivo?.tipoVehiculo },
    { fuente: 'neurocnt', valor: typeof hechoPorClave(hechos, 'vehiculo.tipo')?.valor === 'string' ? (hechoPorClave(hechos, 'vehiculo.tipo')?.valor as string) : null },
  ]);
  const placa = objetivo ? (objetivo.placaLegible && objetivo.placa ? `Placa ${objetivo.placa.toUpperCase()}` : objetivo.placaLegible ? 'Sin lectura de placa' : 'Placa ilegible') : 'Sin lectura de placa';
  const vehiculo: TarjetaResumen = {
    clave: 'vehiculo',
    titulo: 'Sobre qué vehículo',
    valor: comparacion.consenso ? ETIQUETA_FAMILIA[comparacion.consenso] : 'Tipo sin determinar',
    detalle: `${placa} · ${
      comparacion.discrepancia
        ? 'las fuentes no coinciden en el tipo'
        : comparacion.lecturas.length > 1
          ? `${comparacion.lecturas.length} fuentes coinciden`
          : comparacion.lecturas.length
            ? 'una sola fuente'
            : 'sin fuentes'
    }`,
    tono: comparacion.discrepancia ? 'aviso' : 'neutro',
    seccion: 'exp-vehiculo',
  };

  const card = d.score?.card ?? null;
  const banda = card ? presentarDecisionUmbral(card.decision_umbral) : null;
  const resumenFirmasCadena = resumirFirmas(
    d.custodia.filter((e) => e.firmado).map((e) => e.secuencia),
    firmas,
  );
  const alarmasCadena =
    d.custodia.reduce((n, e) => n + describirEvento({ ...e, payload: e.payload ?? {} }, contextoCadena(d)).alarmas.length, 0) +
    Object.values(firmas).filter((f) => esAlarmaFirma(f.estado)).length;
  const huellas = d.originales.length ? d.originales.every((o) => o.hashCoincide === true) : false;
  const partes = [
    d.integridad ? (d.integridad.integra ? 'cadena íntegra' : 'CADENA ROTA') : 'integridad sin verificar',
    huellas ? 'huella coincide' : d.originales.some((o) => o.hashCoincide === false) ? 'huella NO coincide' : 'huella sin cotejar',
    `${d.originales.length} ${d.originales.length === 1 ? 'evidencia' : 'evidencias'}`,
  ];
  if (resumenFirmasCadena.firmados) partes.push(`${resumenFirmasCadena.verificadas}/${resumenFirmasCadena.firmados} firmas verificadas`);
  const roto = d.integridad?.integra === false || d.originales.some((o) => o.hashCoincide === false);
  const respaldo: TarjetaResumen = {
    clave: 'respaldo',
    titulo: 'Con qué respaldo',
    valor: card && banda ? `Score ${formatearNumero(card.score, 0)} · ${banda.etiqueta}` : d.score ? 'Score card ilegible' : 'Sin score vigente',
    detalle: `${partes.join(' · ')}${alarmasCadena ? ` · ${alarmasCadena} ${alarmasCadena === 1 ? 'alarma' : 'alarmas'}` : ''}`,
    tono: roto || alarmasCadena ? 'alarma' : !card || banda?.tono === 'danger' ? 'aviso' : banda?.tono === 'warning' ? 'aviso' : 'ok',
    seccion: 'exp-score',
  };

  const guia = guiaEstado(d.reporte.estado);
  const acciones = guia?.acciones_permitidas ?? [];
  const accion: TarjetaResumen = d.reporte.esPropio
    ? { clave: 'accion', titulo: ROTULO_ACCIONES_POSIBLES, valor: 'No puedes decidir', detalle: 'Tú creaste este reporte: lo decide otra persona', tono: 'aviso', seccion: 'exp-guia' }
    : {
        clave: 'accion',
        titulo: ROTULO_ACCIONES_POSIBLES,
        valor: acciones.length ? (acciones.length === 4 ? 'Decidir con motivo' : `${acciones.map((a) => ETIQUETA_ACCION[a]).join(' o ')} con motivo`) : 'Nada que decidir',
        detalle: guia ? `Siguiente paso: ${guia.siguiente_paso}` : 'Estado desconocido',
        tono: acciones.length ? 'neutro' : 'ok',
        seccion: 'exp-guia',
      };
  return [que, vehiculo, respaldo, accion];
}

/** Contexto para las alarmas del payload de la cadena, desde el expediente. */
export function contextoCadena(d: ExpedienteCompleto) {
  return {
    numeroExpediente: d.reporte.numeroExpediente,
    origenCaptura: d.reporte.origenCaptura,
    scoreVigente: d.score?.card ? { id: d.score.id, score: d.score.card.score, banda: d.score.card.decision_umbral } : null,
    ordenEvidencia: Object.fromEntries(d.originales.map((o) => [o.id, o.orden] as const)),
  };
}
