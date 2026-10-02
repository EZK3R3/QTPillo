/**
 * Lectura tolerante de las propuestas de video (`video_propuestas` + `video_hechos`, lote 130).
 *
 * El backoffice muestra cada fila como una **propuesta para revisión humana**, nunca como una
 * sanción: la etiqueta literal y el sustento (hechos + instante/intervalo + fotogramas) viajan en
 * el view model. El mapeo es defensivo: una fila con forma inesperada se descarta, no rompe la ficha.
 */

import type { PropuestaClasificacion, SustentoVideoHecho } from '../propuestas.logica';

export interface FilaPropuestaVideo {
  readonly id?: unknown;
  readonly codigo?: unknown;
  readonly literal?: unknown;
  readonly confianza?: unknown;
  readonly hechos_ids?: unknown;
  readonly explicacion?: unknown;
  readonly creado_en?: unknown;
  readonly reporte_id?: unknown;
  readonly analisis_id?: unknown;
  readonly traza_id?: unknown;
  readonly backend?: unknown;
  readonly modelo_id?: unknown;
}

export interface FilaHechoVideo {
  readonly id?: unknown;
  readonly clave?: unknown;
  readonly valor?: unknown;
  readonly indeterminado?: unknown;
  readonly instante_ms?: unknown;
  readonly inicio_ms?: unknown;
  readonly fin_ms?: unknown;
  readonly fotogramas?: unknown;
  readonly descripcion?: unknown;
}

const esObjeto = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

const texto = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
const numero = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const entero = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null);

function leerFotogramas(v: unknown): SustentoVideoHecho['fotogramas'] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((f): f is Record<string, unknown> => esObjeto(f))
    .map((f) => ({ evidenciaId: texto(f['evidencia_id']) ?? '', tMs: entero(f['t_ms']) ?? 0 }))
    .filter((f) => f.evidenciaId.length > 0);
}

function leerHecho(fila: FilaHechoVideo): SustentoVideoHecho | null {
  const id = texto(fila.id);
  const clave = texto(fila.clave);
  if (!id || !clave) return null;
  return {
    clave,
    descripcion: texto(fila.descripcion) ?? '',
    indeterminado: fila.indeterminado === true,
    instanteMs: entero(fila.instante_ms),
    inicioMs: entero(fila.inicio_ms),
    finMs: entero(fila.fin_ms),
    fotogramas: leerFotogramas(fila.fotogramas),
  };
}

/** Convierte las filas de `video_propuestas` + `video_hechos` en propuestas de revisión humana. */
export function leerPropuestasVideo(
  propuestas: readonly FilaPropuestaVideo[],
  hechos: readonly FilaHechoVideo[],
): PropuestaClasificacion[] {
  const porId = new Map<string, SustentoVideoHecho>();
  for (const fila of hechos) {
    const hecho = leerHecho(fila);
    if (hecho) porId.set(texto(fila.id) as string, hecho);
  }
  const salida: PropuestaClasificacion[] = [];
  for (const fila of propuestas) {
    const id = texto(fila.id);
    if (!id) continue;
    const ids = Array.isArray(fila.hechos_ids) ? fila.hechos_ids.map((x) => texto(x)).filter((x): x is string => !!x) : [];
    salida.push({
      id,
      fuente: 'motor_video',
      codigo: texto(fila.codigo),
      literal: texto(fila.literal),
      confianza: numero(fila.confianza) ?? 0,
      razonamiento: texto(fila.explicacion) ?? '',
      esquemaValido: true,
      guardrails: [],
      motor: null,
      soportes: [],
      creadoEn: texto(fila.creado_en) ?? '',
      sustentoVideo: {
        hechos: ids.map((x) => porId.get(x)).filter((x): x is SustentoVideoHecho => !!x),
        identidad: {
          reporteId: texto(fila.reporte_id) ?? '',
          analisisId: texto(fila.analisis_id),
          trazaId: texto(fila.traza_id),
          backend: texto(fila.backend),
          modeloId: texto(fila.modelo_id),
        },
      },
    });
  }
  return salida;
}

/** Texto plano del sustento temporal para pruebas/aria: instante o intervalo, sin PII. */
export function describirSustento(hecho: SustentoVideoHecho): string {
  if (hecho.instanteMs !== null) return `instante ${hecho.instanteMs} ms`;
  if (hecho.inicioMs !== null && hecho.finMs !== null) return `intervalo ${hecho.inicioMs}–${hecho.finMs} ms`;
  return 'sin tiempo';
}
