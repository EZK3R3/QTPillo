import type { MetricasEvaluacionContinuaV1 } from '@contratos/generated/ts/metricas_evaluacion_continua.v1';

/**
 * Simulador de umbrales de la subpestaña Producción (EV-07, design §5): recalcula en el navegador, sobre los bins enteros
 * `floor(score)` de `metricas_evaluacion_continua.v1`, qué habría pasado con otros umbrales. Solo simula: nunca escribe
 * perfiles ni configuraciones (los umbrales son configuración del perfil publicado). Con umbrales enteros la simulación
 * es exacta, porque `score < t ⇔ floor(score) < t`. Solo el umbral bajo decide qué se descarta sin revisión; el alto
 * cambia la etiqueta entre «revisar» y «aceptar», y los dos llegan a una persona. Funciones puras.
 */

export type BinTriage = MetricasEvaluacionContinuaV1['triage'][number];
export type FilaUmbral = MetricasEvaluacionContinuaV1['umbrales'][number];
export type EtiquetaBanda = BinTriage['banda'];

export interface UmbralesSimulados {
  /** Entero 0..99: por debajo, descarte automático sin revisión. */
  readonly bajo: number;
  /** Entero 1..100, mayor que el bajo: desde aquí la etiqueta es «aceptar» (sigue llegando a una persona). */
  readonly alto: number;
}

export interface UmbralesVigentes extends UmbralesSimulados {
  /** Clave del perfil con el cálculo más reciente del universo. */
  readonly perfil: string;
  /** Umbrales del perfil tal cual (pueden no ser enteros). */
  readonly bajoPerfil: number;
  readonly altoPerfil: number;
  /** Los dos umbrales del perfil son enteros: el simulador reproduce exactamente sus bandas. */
  readonly exactos: boolean;
  readonly ultimoCalculo: string;
  /** Perfiles distintos que puntuaron el universo del periodo. */
  readonly perfiles: number;
}

export const UMBRAL_MINIMO = 0;
export const UMBRAL_MAXIMO = 100;

const acotar = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

/**
 * Umbrales de inicio: los del perfil con `ultimo_calculo` más reciente (en un empate, el primero de la lista),
 * redondeados a enteros con bajo < alto. `null` sin filas de umbrales (universo sin scores).
 */
export function umbralesVigentes(umbrales: readonly FilaUmbral[]): UmbralesVigentes | null {
  let elegido: FilaUmbral | null = null;
  for (const u of umbrales) {
    if (!elegido || Date.parse(u.ultimo_calculo) > Date.parse(elegido.ultimo_calculo)) elegido = u;
  }
  if (!elegido) return null;
  const bajo = acotar(Math.round(elegido.umbral_bajo), UMBRAL_MINIMO, UMBRAL_MAXIMO - 1);
  const alto = acotar(Math.round(elegido.umbral_alto), bajo + 1, UMBRAL_MAXIMO);
  return {
    bajo,
    alto,
    perfil: elegido.perfil_clave,
    bajoPerfil: elegido.umbral_bajo,
    altoPerfil: elegido.umbral_alto,
    exactos: Number.isInteger(elegido.umbral_bajo) && Number.isInteger(elegido.umbral_alto),
    ultimoCalculo: elegido.ultimo_calculo,
    perfiles: new Set(umbrales.map((u) => u.perfil_clave)).size,
  };
}

/**
 * Aplica el cambio de un deslizador: enteros, bajo en 0..alto−1 y alto en bajo+1..100 (el otro umbral no se mueve).
 * Un valor no numérico deja el umbral como estaba.
 */
export function ajustarUmbrales(actual: UmbralesSimulados, cambio: Partial<UmbralesSimulados>): UmbralesSimulados {
  let { bajo, alto } = actual;
  if (cambio.bajo !== undefined && Number.isFinite(cambio.bajo)) bajo = acotar(Math.round(cambio.bajo), UMBRAL_MINIMO, alto - 1);
  if (cambio.alto !== undefined && Number.isFinite(cambio.alto)) alto = acotar(Math.round(cambio.alto), bajo + 1, UMBRAL_MAXIMO);
  return { bajo, alto };
}

/** Etiqueta que tendría un score entero con los umbrales dados. */
export function etiquetaCon(score: number, u: UmbralesSimulados): EtiquetaBanda {
  if (score < u.bajo) return 'descartar';
  return score < u.alto ? 'revisar' : 'aceptar';
}

export interface ResultadoSimulacion {
  /** Aprobados por una persona cuyo score queda por debajo del bajo: se habrían descartado sin revisión. */
  readonly aprobacionesPerdidas: number;
  readonly aprobados: number;
  /** Rechazados por una persona cuyo score queda por debajo del bajo: trabajo que el descarte automático ahorraría. */
  readonly trabajoAhorrado: number;
  /** De ellos, rechazados por sospecha de manipulación. */
  readonly trabajoAhorradoFraude: number;
  readonly rechazados: number;
  /** Reportes con score ≥ bajo que llegarían a una persona (sin los duplicados automáticos ni los que siguen en proceso). */
  readonly carga: number;
  /** De la carga, con etiqueta «revisar» y «aceptar». */
  readonly aRevisar: number;
  readonly aAceptar: number;
  /** Descartados por la IA sin revisión cuyo score ≥ bajo: pasarían a revisión y hoy nadie los ha verificado. */
  readonly sinVerificar: number;
  readonly descartadosIa: number;
  /** Reportes que llegan a una persona y cambiarían de etiqueta entre «revisar» y «aceptar» (solo la etiqueta). */
  readonly cambioEtiqueta: number;
}

/** Recalcula el triage con los umbrales simulados (enteros, bajo < alto). */
export function simular(bins: readonly BinTriage[], u: UmbralesSimulados): ResultadoSimulacion {
  let aprobacionesPerdidas = 0;
  let aprobados = 0;
  let trabajoAhorrado = 0;
  let trabajoAhorradoFraude = 0;
  let rechazados = 0;
  let aRevisar = 0;
  let aAceptar = 0;
  let sinVerificar = 0;
  let descartadosIa = 0;
  let cambioEtiqueta = 0;
  for (const b of bins) {
    const etiqueta = etiquetaCon(b.score, u);
    const descartado = etiqueta === 'descartar';
    if (b.resultado === 'aprobado') {
      aprobados += b.n;
      if (descartado) aprobacionesPerdidas += b.n;
    } else if (b.resultado === 'rechazado') {
      rechazados += b.n;
      if (descartado) {
        trabajoAhorrado += b.n;
        if (b.motivo === 'fraude_sospechado') trabajoAhorradoFraude += b.n;
      }
    } else if (b.resultado === 'descartado_ia') {
      descartadosIa += b.n;
      if (!descartado) sinVerificar += b.n;
    }
    if (descartado || b.resultado === 'duplicado_ia' || b.resultado === 'en_proceso') continue;
    if (etiqueta === 'revisar') aRevisar += b.n;
    else aAceptar += b.n;
    if (b.banda !== 'descartar' && b.banda !== etiqueta) cambioEtiqueta += b.n;
  }
  return {
    aprobacionesPerdidas,
    aprobados,
    trabajoAhorrado,
    trabajoAhorradoFraude,
    rechazados,
    carga: aRevisar + aAceptar,
    aRevisar,
    aAceptar,
    sinVerificar,
    descartadosIa,
    cambioEtiqueta,
  };
}

/** Diferencia firmada en texto es-CO: «+2», «−3» o «sin cambio». */
export function textoDiferencia(simulado: number, vigente: number): string {
  const d = simulado - vigente;
  if (d === 0) return 'sin cambio';
  return d > 0 ? `+${d}` : `−${Math.abs(d)}`;
}
