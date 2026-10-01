import type { CasosParecidosV1, Resultado } from '@contratos/generated/ts/casos_parecidos.v1';

import { formatearNumero } from '../../../compartido/ui/formato-es-co';
import { ETIQUETA_CATEGORIA } from '../decision.logica';
import { codigoConLiteral } from '../propuestas.logica';
import type { CorridaAnalisis } from './modelo';

/**
 * Casos parecidos ya decididos por el equipo (DA-85, RC-02): una referencia del equipo, nunca evidencia de este caso.
 * La base agrupa por la última decisión los reportes del mismo origen con la misma firma de la propuesta (nivel 1, 2 o
 * 3) y suprime la respuesta si ningún nivel reúne k casos; aquí solo se presenta lo que llegó, con k y el nivel a la
 * vista. Sin ids, placas, fechas ni textos de los otros reportes.
 */

export const TITULO_CASOS_PARECIDOS = 'Antecedentes del equipo · no es evidencia';
export const AVISO_CASOS_PARECIDOS = 'Referencia del equipo, no evidencia de este caso';
export const SUPRIMIDO_CASOS_PARECIDOS = 'Aún no hay suficientes casos parecidos';

export const ETIQUETA_NIVEL: Readonly<Record<1 | 2 | 3, string>> = {
  1: 'Coinciden el código, el literal, la fuente, el tipo de vehículo y los hechos clave',
  2: 'Coinciden el código, el literal y el tipo de vehículo',
  3: 'Coincide el código',
};

export interface VistaCasosParecidos {
  readonly suprimido: boolean;
  readonly nivel: 1 | 2 | 3 | null;
  /** «En 23 casos parecidos el equipo confirmó C.24 literal e en 17» o el texto de supresión. */
  readonly principal: string;
  readonly detalle: string;
  /** Los demás grupos publicados y «otros», en palabras. */
  readonly lineas: readonly string[];
  readonly k: string;
}

const entero = (n: number) => formatearNumero(n, 0);

function grupo(r: Resultado): string {
  return r.accion === 'aprobar'
    ? `Aprobó ${codigoConLiteral(r.codigo, r.literal)}: ${entero(r.n)}`
    : `Rechazó${r.categoria_motivo ? ` (${ETIQUETA_CATEGORIA[r.categoria_motivo].toLowerCase()})` : ''}: ${entero(r.n)}`;
}

/** Presentación de `casos_parecidos.v1` (los resultados ya llegan de mayor a menor n). */
export function presentarCasosParecidos(c: CasosParecidosV1): VistaCasosParecidos {
  const k = `Cada grupo publicado reúne al menos ${entero(c.k)} casos (k = ${entero(c.k)})`;
  if (c.suprimido || c.casos === null || c.nivel === null) {
    return {
      suprimido: true,
      nivel: null,
      principal: SUPRIMIDO_CASOS_PARECIDOS,
      detalle:
        c.motivo_supresion === 'sin_propuesta'
          ? 'Este reporte no tiene una propuesta con código con la cual comparar.'
          : `Ningún nivel de parecido reúne ${entero(c.k)} casos decididos por el equipo.`,
      lineas: [],
      k,
    };
  }
  const resultados = [...c.resultados].sort((a, b) => b.n - a.n);
  const aprobado = resultados.find((r) => r.accion === 'aprobar');
  const primero = aprobado ?? resultados[0];
  const total = entero(c.casos);
  const principal = !primero
    ? `En ${total} casos parecidos el equipo no reunió ${entero(c.k)} decisiones iguales`
    : primero.accion === 'aprobar'
      ? `En ${total} casos parecidos el equipo confirmó ${codigoConLiteral(primero.codigo, primero.literal)} en ${entero(primero.n)}`
      : `En ${total} casos parecidos el equipo rechazó ${entero(primero.n)}${primero.categoria_motivo ? ` (${ETIQUETA_CATEGORIA[primero.categoria_motivo].toLowerCase()})` : ''}`;
  const lineas = resultados.filter((r) => r !== primero).map(grupo);
  if (c.otros > 0) lineas.push(`Otros resultados: ${entero(c.otros)}`);
  return { suprimido: false, nivel: c.nivel, principal, detalle: ETIQUETA_NIVEL[c.nivel], lineas, k };
}

/** Origen con el que se buscan los casos: el de la corrida de análisis más reciente; sin corridas, `real` (DA-67). */
export function origenCasosParecidos(corridas: readonly Pick<CorridaAnalisis, 'version' | 'origenDato'>[]): 'real' | 'simulado' {
  const vigente = [...corridas].sort((a, b) => b.version - a.version)[0];
  return vigente?.origenDato === 'simulado' ? 'simulado' : 'real';
}

export type CodigoCasos = 'CP-CONTRATO' | 'CP-NO-DISPONIBLE' | 'CP-ROL' | 'CP-RED' | 'CP-SERVIDOR';

/** Error de la lectura → código estable `CP-*` (la tarjeta lo muestra; el resto del expediente sigue). */
export function traducirErrorCasos(error: unknown): CodigoCasos {
  const e = (error && typeof error === 'object' ? error : {}) as { code?: unknown; message?: unknown };
  if (e.code === 'CP-CONTRATO') return 'CP-CONTRATO';
  if (e.code === 'RPC-NO-DISPONIBLE') return 'CP-NO-DISPONIBLE';
  const mensaje = typeof e.message === 'string' ? e.message : '';
  if (e.code === '42501' || /casos_parecidos_no_autorizado/.test(mensaje)) return 'CP-ROL';
  if (error instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(mensaje)) return 'CP-RED';
  return 'CP-SERVIDOR';
}
