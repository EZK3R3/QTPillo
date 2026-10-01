import { resumirFirmas, esAlarmaFirma, type VerificacionFirma } from '../../../compartido/custodia/firma.logica';
import { formatearNumero } from '../../../compartido/ui/formato-es-co';
import { presentarDecisionUmbral } from '../../../compartido/ui/score-card.logica';
import {
  ETIQUETA_FUENTE,
  codigoConLiteral,
  hayGuardrailActivo,
  propuestaPreferida,
  reglaSinCotejar,
} from '../propuestas.logica';
import type { ExpedienteCompleto } from '../servicios/expediente.service';
import { presentarComparacion, type ComparacionVehiculo } from './comparacion-vehiculo.logica';
import type { IdGrupo } from './grupos.logica';
import { fichasInfraccion } from './infraccion.logica';
import type { ExplicacionPicoPlaca } from './picoplaca.logica';
import type { TonoResumen } from './resumen.logica';
import {
  ETIQUETA_FAMILIA,
  compararTipos,
  describirHecho,
  hechoPorClave,
  presentarLecturaPlaca,
  type ComparacionTipos,
} from './vehiculo.logica';

/**
 * Panel de afirmaciones de la mesa de decisión (DA-82): lo que el sistema afirma de este caso, en tarjetas cortas —
 * infracción propuesta, vehículo y placa, hechos clave, evaluación de la evidencia, cadena y, si aplica, pico y placa
 * en una línea—, cada una con el apartado donde vive el detalle. Cada afirmación que el equipo podrá confirmar o
 * corregir lleva su `objetivo` tipado `{ campo, objetivo_tipo, objetivo_id, objetivo_clave }`: la fila del sistema a
 * la que se refiere, listo para la retroalimentación del validador (el valor y la fuente los fija el servidor, nunca
 * el navegador). Sin dato, la tarjeta no desaparece: dice «Sin propuesta» y por qué.
 */

/** Campo de la retroalimentación (enum `campo_retroalimentacion` del diseño del lote 115). */
export type CampoRetroalimentacion =
  | 'placa'
  | 'tipo_vehiculo'
  | 'color'
  | 'marca'
  | 'vehiculo_objetivo'
  | 'infraccion'
  | 'hecho_visual'
  | 'evaluacion_autenticidad'
  | 'senal'
  | 'contexto'
  | 'otro';

/** Tipo de fila a la que apunta (enum `objetivo_retroalimentacion` del diseño del lote 115). */
export type TipoObjetivoRetroalimentacion = 'vehiculo' | 'clasificacion' | 'hecho' | 'senal' | 'score' | 'reporte';

export interface ObjetivoAfirmacion {
  readonly campo: CampoRetroalimentacion;
  readonly objetivo_tipo: TipoObjetivoRetroalimentacion;
  readonly objetivo_id: string;
  /** Clave dentro del objetivo (`^[a-z][a-z0-9_.]{1,59}$`), p. ej. `vehiculo.posicion` o `declarado`; `null` si no aplica. */
  readonly objetivo_clave: string | null;
}

export type TipoTarjeta = 'infraccion' | 'vehiculo' | 'hechos' | 'evaluacion' | 'cadena' | 'picoplaca';

export interface MedidorAfirmacion {
  readonly valor: number;
  readonly umbralBajo: number;
  readonly umbralAlto: number;
  readonly etiqueta: string;
  readonly tono: 'danger' | 'warning' | 'success';
}

export interface Afirmacion {
  /** Estable dentro del expediente: `infraccion`, `tipo`, `placa`, `hecho:<clave>`, `score`, `integridad`… */
  readonly clave: string;
  /** Rótulo para el nombre accesible y el globo (no se pinta como título: el valor lo dice). */
  readonly rotulo: string;
  readonly valor: string;
  readonly descripcion: string | null;
  readonly fuente: string | null;
  readonly confianza: number | null;
  readonly tono: TonoResumen;
  readonly formato: 'texto' | 'placa' | 'medidor';
  readonly medidor: MedidorAfirmacion | null;
  /** Avisos cortos de la afirmación («Regla sin cotejar», «Revisión sugerida»…). */
  readonly marcas: readonly string[];
  readonly objetivo: ObjetivoAfirmacion | null;
}

export interface TarjetaAfirmacion {
  readonly tipo: TipoTarjeta;
  readonly titulo: string;
  /** Apartado con el detalle («Ver detalle»). */
  readonly grupo: IdGrupo;
  readonly vacia: boolean;
  /** Por qué no hay propuesta (solo si `vacia`). */
  readonly mensajeVacio: string;
  readonly afirmaciones: readonly Afirmacion[];
  /** Solo la cadena: `true` íntegra, `false` rota, `null` sin verificar. */
  readonly integra: boolean | null;
}

export const SIN_PROPUESTA = 'Sin propuesta';

/** Claves de NeuroCNT que se muestran como «hechos clave», en orden. */
export const HECHOS_CLAVE: readonly string[] = ['vehiculo.posicion', 'conductor.casco', 'calzada.bloqueada', 'personas.cantidad'];

const base = (a: Partial<Afirmacion> & Pick<Afirmacion, 'clave' | 'rotulo' | 'valor'>): Afirmacion => ({
  descripcion: null,
  fuente: null,
  confianza: null,
  tono: 'neutro',
  formato: 'texto',
  medidor: null,
  marcas: [],
  objetivo: null,
  ...a,
});

const tarjeta = (t: Partial<TarjetaAfirmacion> & Pick<TarjetaAfirmacion, 'tipo' | 'titulo' | 'grupo'>): TarjetaAfirmacion => ({
  vacia: false,
  mensajeVacio: '',
  afirmaciones: [],
  integra: null,
  ...t,
});

/** Tipo de vehículo según cada fuente del expediente (declarado, dispositivo, análisis y NeuroCNT). */
export function comparacionDeTipos(d: Pick<ExpedienteCompleto, 'reporte' | 'vehiculos' | 'hechos'>): ComparacionTipos {
  const hechos = d.hechos?.datos ?? [];
  const neurocnt = hechoPorClave(hechos, 'vehiculo.tipo');
  return compararTipos([
    { fuente: 'declarado', valor: d.reporte.tipoDeclarado },
    { fuente: 'dispositivo', valor: d.reporte.metadatos?.objetivo?.clase, confianza: d.reporte.metadatos?.objetivo?.confianza ?? null },
    { fuente: 'analisis', valor: d.vehiculos.find((v) => v.esObjetivo)?.tipoVehiculo },
    { fuente: 'neurocnt', valor: typeof neurocnt?.valor === 'string' ? neurocnt.valor : null, confianza: neurocnt?.confianza ?? null },
  ]);
}

function tarjetaInfraccion(d: ExpedienteCompleto): TarjetaAfirmacion {
  const catalogo = d.catalogo?.datos ?? {};
  const fichas = fichasInfraccion(d.propuestas, catalogo, []);
  const comun = { tipo: 'infraccion', grupo: 'infraccion' } as const;
  const confirmada = fichas.find((f) => f.confirmada);
  if (confirmada?.codigo) {
    const literal = confirmada.literales.length === 1 ? (confirmada.literales[0] ?? null) : null;
    return tarjeta({
      ...comun,
      titulo: 'Infracción confirmada',
      afirmaciones: [
        base({
          clave: 'infraccion',
          rotulo: 'Infracción confirmada',
          valor: codigoConLiteral(confirmada.codigo, literal),
          descripcion: confirmada.catalogo?.descripcion ?? null,
          fuente: ETIQUETA_FUENTE.humano,
          tono: 'ok',
        }),
      ],
    });
  }
  const preferida = propuestaPreferida(d.propuestas);
  if (!preferida) {
    const automaticas = d.propuestas.some((p) => p.fuente !== 'humano');
    return tarjeta({
      ...comun,
      titulo: 'Infracción propuesta',
      vacia: true,
      mensajeVacio: automaticas
        ? 'Ninguna propuesta cumple su esquema con un código del catálogo: clasifica con la evidencia.'
        : 'El análisis no propuso un código: clasifica con la evidencia y el catálogo.',
    });
  }
  const otros = fichas.filter((f) => !f.confirmada && f.codigo && f.codigo !== preferida.codigo).length;
  const marcas: string[] = [];
  if (reglaSinCotejar(d.propuestas)) marcas.push('Regla sin cotejar');
  if (hayGuardrailActivo(preferida)) marcas.push('Alertas en la propuesta');
  if (otros) marcas.push(`${otros} ${otros === 1 ? 'código propuesto más' : 'códigos propuestos más'}`);
  return tarjeta({
    ...comun,
    titulo: 'Infracción propuesta',
    afirmaciones: [
      base({
        clave: 'infraccion',
        rotulo: 'Infracción propuesta',
        valor: codigoConLiteral(preferida.codigo, preferida.literal),
        descripcion: preferida.codigo ? (catalogo[preferida.codigo]?.descripcion ?? null) : null,
        fuente: ETIQUETA_FUENTE[preferida.fuente],
        confianza: preferida.confianza,
        tono: marcas.length && (reglaSinCotejar(d.propuestas) || hayGuardrailActivo(preferida)) ? 'aviso' : 'neutro',
        marcas,
        objetivo: { campo: 'infraccion', objetivo_tipo: 'clasificacion', objetivo_id: preferida.id, objetivo_clave: null },
      }),
    ],
  });
}

function tarjetaVehiculo(d: ExpedienteCompleto): TarjetaAfirmacion {
  const comparacion = comparacionDeTipos(d);
  const vehiculo = d.vehiculos.find((v) => v.esObjetivo) ?? null;
  const comun = { tipo: 'vehiculo', titulo: 'Vehículo', grupo: 'vehiculo' } as const;
  if (!comparacion.lecturas.length && !vehiculo && !d.vehiculosConsultaFallida) {
    return tarjeta({ ...comun, vacia: true, mensajeVacio: 'Ninguna fuente identificó el vehículo: revísalo en la imagen.' });
  }
  const objetivoTipo: ObjetivoAfirmacion | null = vehiculo
    ? { campo: 'tipo_vehiculo', objetivo_tipo: 'vehiculo', objetivo_id: vehiculo.id, objetivo_clave: null }
    : d.reporte.tipoDeclarado
      ? { campo: 'tipo_vehiculo', objetivo_tipo: 'reporte', objetivo_id: d.reporte.id, objetivo_clave: 'declarado' }
      : null;
  const tipo = base({
    clave: 'tipo',
    rotulo: 'Tipo de vehículo',
    valor: comparacion.consenso ? ETIQUETA_FAMILIA[comparacion.consenso] : 'Tipo sin determinar',
    descripcion: comparacion.discrepancia
      ? 'Las fuentes no coinciden en el tipo'
      : comparacion.lecturas.length > 1
        ? `${comparacion.lecturas.length} fuentes coinciden`
        : comparacion.lecturas.length
          ? 'Una sola fuente'
          : 'Sin fuentes',
    tono: comparacion.discrepancia ? 'aviso' : comparacion.lecturas.length > 1 ? 'ok' : 'neutro',
    objetivo: objetivoTipo,
  });
  const lectura = presentarLecturaPlaca(vehiculo, d.vehiculosConsultaFallida);
  const placa = base({
    clave: 'placa',
    rotulo: 'Placa',
    valor: lectura.estado === 'obtenida' ? lectura.texto : lectura.mensaje,
    formato: lectura.estado === 'obtenida' ? 'placa' : 'texto',
    fuente: lectura.estado === 'obtenida' ? 'Lectura automática de la placa' : null,
    confianza: lectura.estado === 'obtenida' ? lectura.confianza : null,
    objetivo: vehiculo ? { campo: 'placa', objetivo_tipo: 'vehiculo', objetivo_id: vehiculo.id, objetivo_clave: null } : null,
  });
  const registro = afirmacionRegistro(vehiculo?.comparacionVehiculo ?? null);
  return tarjeta({ ...comun, afirmaciones: registro ? [tipo, placa, registro] : [tipo, placa] });
}

/**
 * Comparación registral del vehículo objetivo en una línea (la decidió el servidor; aquí solo se presenta): lo que
 * difiere, «Coincide con el registro» o «Sin cotejo registral». La ficha simulada se dice como tal y una diferencia
 * nunca se presenta como prueba de falsedad. Sin objetivo de retroalimentación en este corte: el color y la marca
 * observados serán afirmaciones propias (`color`, `marca`, objetivo el vehículo).
 */
export function afirmacionRegistro(comparacion: ComparacionVehiculo | null): Afirmacion | null {
  const filas = presentarComparacion(comparacion);
  if (!comparacion || !filas.length) return null;
  const ficha = comparacion.fuente_ficha === 'mock' ? 'registro simulado' : 'registro';
  const difieren = filas.filter((f) => f.resultado === 'discrepa');
  if (difieren.length) {
    return base({
      clave: 'registro',
      rotulo: 'Registro del vehículo',
      valor: difieren.map((f) => `${f.etiqueta}: ${f.observado ?? 'sin dato'} ≠ ${f.registral ?? 'sin dato'}`).join(' · '),
      descripcion: `Observado frente al ${ficha}: revisa la evidencia; no demuestra falsedad`,
      tono: 'aviso',
    });
  }
  const coinciden = filas.filter((f) => f.resultado === 'coincide');
  return coinciden.length
    ? base({ clave: 'registro', rotulo: 'Registro del vehículo', valor: 'Coincide con el registro', descripcion: `${coinciden.map((f) => f.etiqueta).join(', ')} (${ficha})`, tono: 'ok' })
    : base({ clave: 'registro', rotulo: 'Registro del vehículo', valor: 'Sin cotejo registral', descripcion: `Ningún atributo se pudo cotejar con el ${ficha}` });
}

function tarjetaHechos(d: ExpedienteCompleto): TarjetaAfirmacion {
  const comun = { tipo: 'hechos', titulo: 'Hechos clave', grupo: 'vehiculo' } as const;
  if (d.hechos && !d.hechos.disponible) {
    return tarjeta({ ...comun, vacia: true, mensajeVacio: 'No pudimos consultar los hechos visuales en este momento.' });
  }
  const hechos = d.hechos?.datos ?? [];
  const afirmaciones = HECHOS_CLAVE.flatMap((clave) => {
    const h = hechoPorClave(hechos, clave);
    if (!h) return [];
    const descrito = describirHecho(h);
    return [
      base({
        clave: `hecho:${clave}`,
        rotulo: descrito.nombre,
        valor: descrito.valor,
        fuente: ETIQUETA_FUENTE.neurocnt,
        confianza: h.indeterminado ? null : h.confianza,
        objetivo: { campo: 'hecho_visual', objetivo_tipo: 'hecho', objetivo_id: h.id, objetivo_clave: h.clave },
      }),
    ];
  });
  return afirmaciones.length
    ? tarjeta({ ...comun, afirmaciones })
    : tarjeta({ ...comun, vacia: true, mensajeVacio: 'El análisis visual no informó hechos clave.' });
}

const TONO_BANDA: Readonly<Record<'danger' | 'warning' | 'success', TonoResumen>> = { danger: 'alarma', warning: 'aviso', success: 'ok' };

function tarjetaEvaluacion(d: ExpedienteCompleto): TarjetaAfirmacion {
  const comun = { tipo: 'evaluacion', titulo: 'Evaluación', grupo: 'evaluacion' } as const;
  const card = d.score?.card ?? null;
  if (d.reporte.errorAnalisisRecurrente === true && d.score) {
    return tarjeta({
      ...comun,
      afirmaciones: [base({ clave: 'score', rotulo: 'Evaluación de la evidencia', valor: 'Score de una corrida anterior', descripcion: 'La corrida actual falló: no se usa para decidir', tono: 'aviso' })],
    });
  }
  if (d.score && !card) {
    return tarjeta({
      ...comun,
      afirmaciones: [base({ clave: 'score', rotulo: 'Evaluación de la evidencia', valor: 'No se puede usar', descripcion: 'Informa el expediente y el código SC-FORMA', tono: 'alarma' })],
    });
  }
  if (!d.score || !card) {
    return tarjeta({ ...comun, vacia: true, mensajeVacio: 'El análisis no produjo una evaluación vigente.' });
  }
  const banda = presentarDecisionUmbral(card.decision_umbral);
  const marcas = card.revision_sugerida ? ['Revisión sugerida'] : [];
  return tarjeta({
    ...comun,
    afirmaciones: [
      base({
        clave: 'score',
        rotulo: 'Evaluación de la evidencia',
        valor: `${formatearNumero(card.score, 0)}/100`,
        descripcion: `${card.senales_evaluadas} de ${card.senales_catalogo} comprobaciones disponibles`,
        formato: 'medidor',
        medidor: { valor: card.score, umbralBajo: card.umbral_bajo, umbralAlto: card.umbral_alto, etiqueta: banda.etiqueta, tono: banda.tono },
        tono: TONO_BANDA[banda.tono],
        marcas,
        objetivo: { campo: 'evaluacion_autenticidad', objetivo_tipo: 'score', objetivo_id: d.score.id, objetivo_clave: null },
      }),
    ],
  });
}

function tarjetaCadena(d: ExpedienteCompleto, firmas: Readonly<Record<number, VerificacionFirma>>): TarjetaAfirmacion {
  const integridad = d.integridad;
  const afirmaciones: Afirmacion[] = [
    base({
      clave: 'integridad',
      rotulo: 'Cadena de custodia',
      valor: !integridad ? 'Sin verificar' : integridad.integra ? 'Íntegra' : 'Rota',
      descripcion: !integridad
        ? 'No pudimos comprobar la integridad en este momento'
        : integridad.integra
          ? `${integridad.eventos} ${integridad.eventos === 1 ? 'evento encadenado' : 'eventos encadenados'}`
          : 'No decidas: contacta a administración',
      tono: !integridad ? 'aviso' : integridad.integra ? 'ok' : 'alarma',
    }),
  ];
  const cotejo = !d.originales.length
    ? null
    : d.originales.every((o) => o.hashCoincide === true)
      ? { valor: 'Coinciden', tono: 'ok' as const }
      : d.originales.some((o) => o.hashCoincide === false)
        ? { valor: 'No coinciden', tono: 'alarma' as const }
        : { valor: 'Sin cotejar', tono: 'neutro' as const };
  if (cotejo) afirmaciones.push(base({ clave: 'cotejo', rotulo: 'Archivos originales', valor: cotejo.valor, descripcion: 'Huella del teléfono y del servidor', tono: cotejo.tono }));
  const firmados = d.custodia.filter((e) => e.firmado).map((e) => e.secuencia);
  if (firmados.length) {
    const r = resumirFirmas(firmados, firmas);
    const alarma = Object.values(firmas).some((f) => esAlarmaFirma(f.estado));
    afirmaciones.push(
      base({
        clave: 'firmas',
        rotulo: 'Decisiones con firma comprobada',
        valor: `${r.verificadas} de ${r.firmados}`,
        descripcion: r.pendientes ? 'Verificando en este navegador' : alarma ? 'Una firma presenta una alerta' : 'Comprobadas en este navegador',
        tono: alarma ? 'alarma' : r.verificadas === r.firmados ? 'ok' : 'neutro',
      }),
    );
  }
  return tarjeta({ tipo: 'cadena', titulo: 'Custodia', grupo: 'analisis', afirmaciones, integra: integridad ? integridad.integra : null });
}

/** Pico y placa en una línea: dígito, restricción del día, franja y veredicto de la regla. */
export function lineaPicoPlaca(e: ExplicacionPicoPlaca): string {
  const partes: string[] = [e.digito !== null ? `Dígito ${e.digito}` : 'Dígito sin informar'];
  const hoy = e.semana.find((d) => d.esCaptura);
  if (hoy) partes.push(hoy.digitos ? `${hoy.etiqueta} ${Number(hoy.fecha.slice(8))}: restringe ${hoy.digitos.join(', ')} de ${hoy.horario ?? ''}`.trim() : `${hoy.etiqueta} ${Number(hoy.fecha.slice(8))}: sin restricción`);
  if (e.barra) partes.push(e.barra.dentro ? 'captura dentro de la franja' : 'captura fuera de la franja');
  partes.push(e.exento === true ? 'vehículo exento' : e.aplica === true ? 'aplica según la regla' : e.aplica === false ? 'no aplica según la regla' : 'sin veredicto de la regla');
  return partes.join(' · ');
}

function tarjetaPicoPlaca(e: ExplicacionPicoPlaca): TarjetaAfirmacion {
  return tarjeta({
    tipo: 'picoplaca',
    titulo: 'Pico y placa',
    grupo: 'infraccion',
    afirmaciones: [
      base({
        clave: 'picoplaca',
        rotulo: 'Pico y placa',
        valor: lineaPicoPlaca(e),
        tono: e.verificada === false || e.aplica === true ? 'aviso' : 'neutro',
        marcas: e.verificada === false ? ['Regla sin cotejar'] : [],
      }),
    ],
  });
}

/**
 * Tarjetas del panel, en orden: infracción, vehículo, evaluación, hechos, cadena y, solo si aplica, pico y placa.
 * `firmas` son las verificaciones del navegador; `picoPlaca`, la explicación ya calculada por el expediente.
 */
export function tarjetasAfirmacion(
  d: ExpedienteCompleto,
  firmas: Readonly<Record<number, VerificacionFirma>>,
  picoPlaca: ExplicacionPicoPlaca | null,
): readonly TarjetaAfirmacion[] {
  const tarjetas = [tarjetaInfraccion(d), tarjetaVehiculo(d), tarjetaEvaluacion(d), tarjetaHechos(d), tarjetaCadena(d, firmas)];
  return picoPlaca ? [...tarjetas, tarjetaPicoPlaca(picoPlaca)] : tarjetas;
}

/** Objetivos de retroalimentación del panel (para el corte de retroalimentación y sus pruebas). */
export function objetivosAfirmaciones(tarjetas: readonly TarjetaAfirmacion[]): readonly ObjetivoAfirmacion[] {
  return tarjetas.flatMap((t) => t.afirmaciones.flatMap((a) => (a.objetivo ? [a.objetivo] : [])));
}
