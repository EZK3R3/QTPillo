import {
  ETIQUETA_VERIFICACION,
  EXPLICACION_VERIFICACION,
  esAlarmaFirma,
  resumirFirmas,
  type VerificacionFirma,
} from '../../../compartido/custodia/firma.logica';
import { describirEvento } from '../../../compartido/custodia/payload-custodia';
import { GUIA_EVENTOS_CUSTODIA, ROTULO_ACCIONES_POSIBLES, guiaEstado } from '../../../compartido/estados/estados-guia';
import { formatearNumero } from '../../../compartido/ui/formato-es-co';
import type { VistaEvidencia } from '../../../compartido/ui/evidence-viewer.component';
import { presentarDecisionUmbral } from '../../../compartido/ui/score-card.logica';
import { ETIQUETA_ACCION, ETIQUETA_CATEGORIA } from '../decision.logica';
import { codigoConLiteral, propuestaPreferida } from '../propuestas.logica';
import type { ExpedienteCompleto } from '../servicios/expediente.service';
import type { MetadatosCaptura } from './modelo';
import { atributosDiscrepantes, ETIQUETA_ATRIBUTO } from './comparacion-vehiculo.logica';
import { fichasInfraccion } from './infraccion.logica';
import { compararTipos, ETIQUETA_FAMILIA, hechoPorClave, presentarLecturaPlaca } from './vehiculo.logica';

/**
 * Resumen «en diez segundos» del expediente (T14): QUÉ propone el análisis, SOBRE QUÉ vehículo, CON QUÉ respaldo y QUÉ
 * le toca hacer a quien revisa; más el desfase entre captura y recepción y el origen de la captura para la cabecera.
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
    return { tono: 'alarma', minutos, texto: `Difiere de la recepción en ${duracionHumana(diferencia)}: la fecha indicada es posterior a la recepción` };
  }
  const texto = `Difiere de la recepción en ${duracionHumana(diferencia)}`;
  return diferencia > DESFASE_ALERTA_MIN * MINUTO
    ? { tono: 'aviso', minutos, texto: `${texto} (más de ${DESFASE_ALERTA_MIN} min)` }
    : { tono: 'ok', minutos, texto };
}

/**
 * Texto corto del chip de desfase de la cabecera (solo con tono aviso o alarma): «Desfase de 8 días 11 h» o, si la
 * fecha indicada es posterior a la recepción, «Fecha posterior a la recepción». `null` con tono ok o neutro.
 */
export function etiquetaChipDesfase(desfase: DesfaseCaptura): string | null {
  if (desfase.tono === 'alarma') return 'Fecha posterior a la recepción';
  if (desfase.tono === 'aviso' && desfase.minutos !== null) return `Desfase de ${duracionHumana(desfase.minutos * MINUTO)}`;
  return null;
}

const relativo = new Intl.RelativeTimeFormat('es-CO', { numeric: 'auto' });

/**
 * «hace 5 minutos», «hace 3 horas», «ayer», «hace 4 días»: cuánto hace que el sistema recibió el reporte, respecto de
 * `ahora`. Un instante futuro (reloj adelantado) o inválido no inventa nada: «ahora» o `null`.
 */
export function tiempoRelativo(iso: string | null | undefined, ahora: number = Date.now()): string | null {
  const instante = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(instante)) return null;
  const segundos = Math.round((ahora - instante) / 1000);
  if (segundos < 60) return 'ahora';
  const minutos = Math.floor(segundos / 60);
  if (minutos < 60) return relativo.format(-minutos, 'minute');
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return relativo.format(-horas, 'hour');
  const dias = Math.floor(horas / 24);
  if (dias < 30) return relativo.format(-dias, 'day');
  const meses = Math.floor(dias / 30);
  if (meses < 12) return relativo.format(-meses, 'month');
  return relativo.format(-Math.floor(dias / 365), 'year');
}

/** Globo del dato «recibido»: el instante probatorio del servidor y la fecha que indicó el dispositivo (una señal). */
export function detalleRecibido(recibidoEn: string, capturadoEn: string | null, formatear: (iso: string | null) => string): string {
  const desfase = desfaseCaptura(capturadoEn, recibidoEn);
  const partes = [`Recibido por el sistema: ${formatear(recibidoEn)}`];
  partes.push(capturadoEn ? `Fecha indicada por el dispositivo: ${formatear(capturadoEn)}` : 'Sin fecha indicada por el dispositivo');
  if (desfase.minutos !== null) partes.push(desfase.texto);
  return partes.join(' · ');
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
  if (origen === 'galeria') return { etiqueta: 'Galería', demo: true, escenario, incoherente };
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
        titulo: 'Qué propone el análisis',
        valor: codigosPropuestos.length > 1 ? codigosPropuestos.join(' · ') : codigoConLiteral(preferida.codigo, preferida.literal),
        detalle:
          codigosPropuestos.length > 1
            ? `${codigosPropuestos.length} infracciones propuestas · Propuesta automática; verifica el código con la evidencia · Ver fundamento completo en Infracción propuesta`
            : `${infraccion ? `${infraccion.descripcion.slice(0, 90)}${infraccion.descripcion.length > 90 ? '…' : ''} · ` : ''}Propuesta automática; verifica el código con la evidencia · Ver fundamento completo en Infracción propuesta`,
        tono: 'neutro',
        seccion: 'exp-infraccion',
      }
    : {
        clave: 'que',
        titulo: 'Qué propone el análisis',
        valor: 'Sin propuesta de código',
        detalle: d.propuestas.some((p) => p.fuente !== 'humano')
          ? 'Ninguna propuesta cumple su esquema con un código del catálogo: clasifica tú · Ver fundamento completo en Infracción propuesta'
          : 'El análisis no propuso un código: clasifica tú · Ver fundamento completo en Infracción propuesta',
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
  const placaVista = presentarLecturaPlaca(objetivo, d.vehiculosConsultaFallida);
  const placa = placaVista.estado === 'obtenida' ? `Placa ${placaVista.texto}` : placaVista.mensaje;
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
  const estadoCadena = !d.integridad ? 'sin verificar' : d.integridad.integra ? 'íntegra' : 'rota';
  const cotejo = !d.originales.length
    ? 'sin originales'
    : d.originales.every((o) => o.hashCoincide === true)
      ? 'coincide'
      : d.originales.some((o) => o.hashCoincide === false)
        ? 'no coincide'
        : 'sin cotejar';
  const resultadoAnalisis = card && banda ? `${banda.etiqueta} (${formatearNumero(card.score, 0)}/100)` : d.score ? 'no utilizable' : 'sin score vigente';
  // El conteo de alertas se retira del párrafo (CA-expediente-jerarquia-visual): el detalle pedido
  // viaja en `alertasPrimerVistazo()`, con causa y acción por señal.
  const partes = [`resultado del análisis: ${resultadoAnalisis}`, `integridad de la cadena ${estadoCadena}`, `cotejo de archivos: ${cotejo}`];
  if (resumenFirmasCadena.firmados) partes.push(`decisiones con firma comprobada: ${resumenFirmasCadena.verificadas}/${resumenFirmasCadena.firmados}`);
  const roto = d.integridad?.integra === false || d.originales.some((o) => o.hashCoincide === false);
  const respaldo: TarjetaResumen = {
    clave: 'respaldo',
    titulo: 'Con qué respaldo',
    valor: `Respaldo disponible: ${d.originales.length} ${d.originales.length === 1 ? 'evidencia' : 'evidencias'}`,
    detalle: partes.join(' · '),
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

/**
 * Alerta prioritaria del primer vistazo (CA-expediente-jerarquia-visual): una señal concreta con su causa y su
 * acción, en lugar de un contador. `causa`/`accion` son byte-idénticas a su fuente citada: si la fuente compone en
 * runtime (una alarma del payload, el desfase, un template), el literal es la salida íntegra de esa función, sin
 * recortar ni descomponer. Lo único que agrega el plan (p. ej. «Evidencia N» o «#N») vive en `referencia`/`detalle`,
 * en spans aparte, nunca concatenado dentro del copy verificado.
 */
export interface AlertaPrioritaria {
  readonly categoria:
    | 'evidencia-inaccesible'
    | 'integridad-rota'
    | 'firma-alarma'
    | 'alarma-evento'
    | 'cotejo-no-coincide'
    | 'desfase'
    | 'score-no-utilizable'
    | 'origen-incoherente'
    | 'vehiculo-discrepancia'
    | 'firma-no-comprobable';
  readonly causa: string;
  readonly accion: string;
  readonly requiereAtencion: boolean;
  readonly destino: 'exp-evidencia' | 'exp-cadena' | 'exp-captura' | 'cabecera' | 'exp-score' | 'exp-vehiculo';
  readonly referencia?: string;
  readonly detalle?: string;
}

/** Texto corto de cada chip de alerta de la mesa de decisión (la causa y la acción completas van en su detalle). */
export const ETIQUETA_ALERTA: Readonly<Record<AlertaPrioritaria['categoria'], string>> = {
  'evidencia-inaccesible': 'Imagen no disponible',
  'integridad-rota': 'Cadena rota',
  'firma-alarma': 'Firma con alerta',
  'alarma-evento': 'Alerta en la cadena',
  'cotejo-no-coincide': 'Archivo no coincide',
  desfase: 'Desfase de la fecha',
  'score-no-utilizable': 'Sin evaluación utilizable',
  'origen-incoherente': 'Origen incoherente',
  'vehiculo-discrepancia': 'Difiere del registro',
  'firma-no-comprobable': 'Firma no comprobable',
};

/**
 * Alertas para los chips de la mesa: las mismas de `alertasPrimerVistazo` salvo el desfase, que ya está en la cabecera
 * como `chip-desfase` (no se repite).
 */
export function alertasChips(alertas: readonly AlertaPrioritaria[]): readonly AlertaPrioritaria[] {
  return alertas.filter((a) => a.categoria !== 'desfase');
}

/** Instrucción accionable que cierra una explicación de la fuente (última frase). */
function ultimaFrase(texto: string): string {
  const corte = texto.lastIndexOf('. ');
  return corte === -1 ? texto : texto.slice(corte + 2);
}

/**
 * Alertas por señal, en orden fijo. `vistas` son las evidencias del visor (para saber si falta su derivada
 * redactada); `firmas` son las verificaciones Ed25519 del navegador (vacío mientras verifica, y los estados
 * transitorios se omiten). Devuelve `[]` cuando nada requiere atención.
 */
export function alertasPrimerVistazo(
  d: ExpedienteCompleto,
  firmas: Readonly<Record<number, VerificacionFirma>>,
  vistas: readonly Pick<VistaEvidencia, 'orden' | 'redactadaUrl' | 'cargando' | 'error'>[],
): readonly AlertaPrioritaria[] {
  const alertas: AlertaPrioritaria[] = [];
  const contexto = contextoCadena(d);

  // Evidencia inaccesible: alguna vista sin su derivada protegida (y sin descarga en curso).
  for (const vista of vistas) {
    if (vista.redactadaUrl == null && !vista.cargando) {
      alertas.push({
        categoria: 'evidencia-inaccesible',
        causa: 'No está disponible la imagen protegida.',
        accion: 'No decidas sin poder revisar la evidencia; recargá o escalá el caso.',
        requiereAtencion: true,
        destino: 'exp-evidencia',
        referencia: `Evidencia ${vista.orden}`,
        ...(vista.error ? { detalle: vista.error } : {}),
      });
    }
  }

  // Integridad de la cadena rota.
  if (d.integridad?.integra === false) {
    alertas.push({
      categoria: 'integridad-rota',
      causa: 'integridad de la cadena rota',
      accion: 'No decidas; contactá a administración con el número de expediente.',
      requiereAtencion: true,
      destino: 'exp-cadena',
    });
  }

  // Desfase anómalo entre la hora del dispositivo (señal) y la recepción del sistema (hecho).
  const desfase = desfaseCaptura(d.reporte.capturadoEn, d.reporte.recibidoEn);
  if (desfase.tono === 'aviso' || desfase.tono === 'alarma') {
    alertas.push({
      categoria: 'desfase',
      causa: desfase.texto,
      accion: 'Revisa la captura antes de decidir.',
      requiereAtencion: true,
      destino: 'cabecera',
    });
  }

  // Alarmas de firma (la firma existe y no cuadra): por secuencia, en orden.
  for (const secuencia of Object.keys(firmas).map(Number).sort((a, b) => a - b)) {
    const estado = firmas[secuencia]?.estado;
    if (estado && esAlarmaFirma(estado)) {
      alertas.push({
        categoria: 'firma-alarma',
        causa: ETIQUETA_VERIFICACION[estado],
        accion: 'No confíes en esa decisión: escala a administración con el número y la secuencia.',
        requiereAtencion: true,
        destino: 'exp-cadena',
        referencia: `#${secuencia}`,
      });
    }
  }

  // Alarmas comprobables de cada evento de la cadena: el string íntegro que produce `describirEvento`.
  for (const e of d.custodia) {
    const accion = (GUIA_EVENTOS_CUSTODIA as Readonly<Record<string, { readonly cuando_pedir_ayuda: string }>>)[e.accion]?.cuando_pedir_ayuda ?? '';
    for (const alarma of describirEvento({ ...e, payload: e.payload ?? {} }, contexto).alarmas) {
      alertas.push({
        categoria: 'alarma-evento',
        causa: alarma,
        accion,
        requiereAtencion: true,
        destino: 'exp-cadena',
      });
    }
  }

  // Cotejo de archivos originales que no coincide.
  if (d.originales.some((o) => o.hashCoincide === false)) {
    alertas.push({
      categoria: 'cotejo-no-coincide',
      causa: 'cotejo de archivos: no coincide',
      accion: 'Detené la revisión y escalá.',
      requiereAtencion: true,
      destino: 'exp-captura',
    });
  }

  // Resultado del análisis no utilizable (una banda válida no genera entrada, aunque sea danger).
  const card = d.score?.card ?? null;
  const banda = card ? presentarDecisionUmbral(card.decision_umbral) : null;
  const resultadoAnalisis = card && banda ? `${banda.etiqueta} (${formatearNumero(card.score, 0)}/100)` : d.score ? 'no utilizable' : 'sin score vigente';
  if (resultadoAnalisis === 'no utilizable' || resultadoAnalisis === 'sin score vigente') {
    alertas.push({
      categoria: 'score-no-utilizable',
      causa: `resultado del análisis: ${resultadoAnalisis}`,
      accion: 'No registres una decisión basada en ella.',
      requiereAtencion: true,
      destino: 'exp-score',
    });
  }

  // Vía declarada incoherente con el origen registrado.
  if (origenCaptura(d.reporte.origenCaptura, d.reporte.metadatos).incoherente) {
    alertas.push({
      categoria: 'origen-incoherente',
      causa: 'La vía declarada en los metadatos no corresponde al origen registrado.',
      accion: 'Revisa la captura antes de decidir.',
      requiereAtencion: true,
      destino: 'exp-captura',
    });
  }

  // Discrepancia registral↔observado del vehículo objetivo (CA-runt-comparador-alerta):
  // aviso `warning` NO bloqueante. El microcopy ordena revisión humana y prohíbe
  // afirmar falsedad o clonación (la ficha es simulada). Un `indeterminado` no alerta.
  const comparacionVehiculo = d.vehiculos.find((v) => v.esObjetivo)?.comparacionVehiculo ?? null;
  for (const atributo of atributosDiscrepantes(comparacionVehiculo)) {
    alertas.push({
      categoria: 'vehiculo-discrepancia',
      causa: `Vehículo: el ${ETIQUETA_ATRIBUTO[atributo].toLowerCase()} observado no coincide con el registral (simulado).`,
      accion: 'Revisá la evidencia y la información registral antes de decidir. Esta diferencia no demuestra que la foto sea falsa ni que la placa esté clonada.',
      requiereAtencion: true,
      destino: 'exp-vehiculo',
    });
  }

  // Firma no comprobable en este navegador (clave desconocida o sin soporte); no bloquea decidir.
  for (const secuencia of Object.keys(firmas).map(Number).sort((a, b) => a - b)) {
    const estado = firmas[secuencia]?.estado;
    if (estado === 'clave_desconocida' || estado === 'no_soportado') {
      alertas.push({
        categoria: 'firma-no-comprobable',
        causa: ETIQUETA_VERIFICACION[estado],
        accion: ultimaFrase(EXPLICACION_VERIFICACION[estado]),
        requiereAtencion: false,
        destino: 'exp-cadena',
      });
    }
  }

  return alertas;
}
