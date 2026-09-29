import { Injectable, inject } from '@angular/core';
import type { CandidatoExcluido } from '@contratos/generated/ts/evaluacion_corrida.v1';
import type { MetricasEvaluacionContinuaV1 } from '@contratos/generated/ts/metricas_evaluacion_continua.v1';

import { SupabaseService } from '../../../../compartido/clientes/supabase.service';
import { validarContraEsquema, validarFragmento } from '../../../../compartido/contratos/validador-esquema';
import { traducirErrorMetricas } from '../metricas.logica';
import { ErrorMetricas, type FiltroEvaluacion } from '../metricas.service';
import { problemaFiltro, type FiltroOperacion } from '../operacion/operacion.logica';
import { MENSAJE_RANGO } from '../periodo.logica';
import {
  CORRIDAS_BENCHMARK,
  FAMILIAS_BENCHMARK,
  SELECCION_BENCHMARK,
  bloqueAusente,
  procedenciaDeFila,
  punteroResultados,
  type BloquesBenchmark,
  type CorridaBenchmark,
} from './benchmark.logica';
import { FUENTE_METRICAS_EVALUACION_CONTINUA } from './fuente-continua';
import { columnaFiltroSombra, seleccionSombra, type DetectorSombra, type ResultadoSombra, type SombraCargada } from './sombra.logica';

const MENSAJE_CONTRATO = 'La respuesta de la base no cumple el contrato evaluacion_corrida.v1: no se muestra.';
const MENSAJE_CONTRATO_CONTINUA = 'La respuesta de la base no cumple el contrato metricas_evaluacion_continua.v1: no se muestra.';

interface RespuestaConsulta {
  readonly data: unknown;
  readonly error: unknown;
}

/**
 * Lecturas de la pestaña Evaluación sobre `evaluaciones_corridas` con la sesión del personal (la RLS exige validación o
 * administración), sin traer nunca el `payload` completo: PostgREST devuelve solo los bloques pedidos por ruta JSON
 * (`alias:payload->resultados->familia`). Cada bloque se valida contra su fragmento de `evaluacion_corrida.v1` antes de
 * usarlo (`MET-CONTRATO`, fallo cerrado) y las filas de otro origen se descartan (DA-12). La evaluación continua de
 * Producción sale de `metricas_evaluacion_continua` por `FUENTE_METRICAS_EVALUACION_CONTINUA`. Errores como
 * `ErrorMetricas`.
 */
@Injectable({ providedIn: 'root' })
export class EvaluacionService {
  private readonly supabase = inject(SupabaseService);
  private readonly fuenteContinua = inject(FUENTE_METRICAS_EVALUACION_CONTINUA);

  /**
   * Evaluación continua del periodo (origen, rango y ciudad): el filtro se valida antes de llamar (`MET-RANGO`,
   * `MET-FILTRO`), la respuesta contra `metricas_evaluacion_continua.v1` y su origen, periodo y ciudad contra los pedidos
   * (`MET-CONTRATO`, fallo cerrado, DA-12). Sin la función en la base, `MET-NO-DISPONIBLE`.
   */
  async continua(filtro: FiltroOperacion): Promise<MetricasEvaluacionContinuaV1> {
    const problema = problemaFiltro(filtro);
    if (problema === 'ciudad') throw new ErrorMetricas('MET-FILTRO', 'Elige una ciudad de la lista.');
    if (problema) throw new ErrorMetricas('MET-RANGO', MENSAJE_RANGO[problema]);
    const { data, error } = await this.consultar(() =>
      this.fuenteContinua({ p_origen: filtro.origen, p_desde: filtro.rango.desde, p_hasta: filtro.rango.hasta, p_ciudad_id: filtro.ciudadId }),
    );
    if (error) throw traducir(error);
    if (!(await validarContraEsquema('metricas_evaluacion_continua.v1', data)).valido) throw new ErrorMetricas('MET-CONTRATO', MENSAJE_CONTRATO_CONTINUA);
    const datos = data as MetricasEvaluacionContinuaV1;
    if (datos.origen !== filtro.origen) throw new ErrorMetricas('MET-CONTRATO', 'La base respondió con un origen distinto del pedido: no se muestra.');
    if (datos.desde !== filtro.rango.desde || datos.hasta !== filtro.rango.hasta || datos.ciudad_id !== filtro.ciudadId) {
      throw new ErrorMetricas('MET-CONTRATO', 'La base respondió con un periodo o una ciudad distintos de los pedidos: no se muestra.');
    }
    return datos;
  }

  /**
   * Benchmark (DD-2): las `CORRIDAS_BENCHMARK` corridas no retiradas más recientes del origen y la partición, cada una
   * con las familias que trae con datos. Un bloque presente (no nulo ni vacío) que no cumple su fragmento, también uno de
   * tipo inesperado, invalida la lectura entera (`MET-CONTRATO`): nunca se omite en silencio.
   */
  async benchmark(filtro: FiltroEvaluacion): Promise<CorridaBenchmark[]> {
    const { data, error } = await this.consultar(() =>
      this.supabase.cliente
        .from('evaluaciones_corridas')
        .select(SELECCION_BENCHMARK)
        .eq('origen_dato', filtro.origen)
        .eq('particion', filtro.particion)
        .is('retirada_en', null)
        .order('ejecutada_en', { ascending: false })
        .order('creado_en', { ascending: false })
        .limit(CORRIDAS_BENCHMARK),
    );
    if (error) throw traducir(error);
    const corridas: CorridaBenchmark[] = [];
    for (const fila of Array.isArray(data) ? (data as Record<string, unknown>[]) : []) {
      const procedencia = procedenciaDeFila(fila);
      if (!procedencia || procedencia.origen !== filtro.origen) continue;
      const bloques: Partial<Record<keyof BloquesBenchmark, unknown>> = {};
      for (const familia of FAMILIAS_BENCHMARK) {
        const valor = fila[familia];
        if (bloqueAusente(valor)) continue;
        if (!(await validarFragmento('evaluacion_corrida.v1', punteroResultados(familia), valor)).valido) throw new ErrorMetricas('MET-CONTRATO', MENSAJE_CONTRATO);
        bloques[familia] = valor;
      }
      corridas.push({ procedencia, bloques: bloques as Partial<BloquesBenchmark> });
    }
    return corridas;
  }

  /**
   * Detectores en sombra (DD-3): por detector, la corrida no retirada más reciente del origen y la partición cuyo bloque
   * `<detector>_shadow` no es nulo (`limit(1)`), en paralelo. Cada detector tiene su propio resultado: uno que falle no
   * oculta a los demás.
   */
  async sombra(filtro: FiltroEvaluacion): Promise<SombraCargada> {
    const [recaptura, iaGenerada, splicing] = await Promise.all([
      this.detector('recaptura', filtro),
      this.detector('ia_generada', filtro),
      this.detector('splicing', filtro),
    ]);
    return {
      recaptura: recaptura.resultado as SombraCargada['recaptura'],
      ia_generada: iaGenerada.resultado as SombraCargada['ia_generada'],
      splicing: splicing.resultado as SombraCargada['splicing'],
      excluidos: splicing.excluidos,
    };
  }

  private async detector(detector: DetectorSombra, filtro: FiltroEvaluacion): Promise<{ resultado: ResultadoSombra<unknown>; excluidos: CandidatoExcluido[] }> {
    const { data, error } = await this.consultar(() =>
      this.supabase.cliente
        .from('evaluaciones_corridas')
        .select(seleccionSombra(detector))
        .eq('origen_dato', filtro.origen)
        .eq('particion', filtro.particion)
        .is('retirada_en', null)
        .not(columnaFiltroSombra(detector), 'is', null)
        .order('ejecutada_en', { ascending: false })
        .order('creado_en', { ascending: false })
        .limit(1),
    );
    if (error) {
      const t = traducirErrorMetricas(error);
      return { resultado: { estado: 'error', codigo: t.codigo, mensaje: t.mensaje }, excluidos: [] };
    }
    const fila = (Array.isArray(data) ? data[0] : null) as Record<string, unknown> | null | undefined;
    const procedencia = procedenciaDeFila(fila);
    const bloque = fila?.['bloque'];
    if (!procedencia || procedencia.origen !== filtro.origen || bloqueAusente(bloque)) return { resultado: { estado: 'vacio' }, excluidos: [] };
    const contrato = await validarFragmento('evaluacion_corrida.v1', punteroResultados(`${detector}_shadow`), bloque);
    // El origen del bloque también debe ser el pedido: nunca se muestra un bloque simulado como real.
    if (!contrato.valido || (bloque as { origen_dato?: unknown }).origen_dato !== filtro.origen) {
      return { resultado: { estado: 'error', codigo: 'MET-CONTRATO', mensaje: MENSAJE_CONTRATO }, excluidos: [] };
    }
    // Los candidatos excluidos de la corrida: ausentes o nulos, ninguno; presentes pero fuera del contrato, fallo cerrado.
    const excluidos = fila?.['excluidos'];
    if (excluidos === null || excluidos === undefined) return { resultado: { estado: 'ok', bloque, procedencia }, excluidos: [] };
    if (!(await validarFragmento('evaluacion_corrida.v1', punteroResultados('candidatos_excluidos'), excluidos)).valido) {
      return { resultado: { estado: 'error', codigo: 'MET-CONTRATO', mensaje: MENSAJE_CONTRATO }, excluidos: [] };
    }
    return { resultado: { estado: 'ok', bloque, procedencia }, excluidos: excluidos as CandidatoExcluido[] };
  }

  /** Una consulta de supabase-js puede resolver `{ error }` o lanzar (red caída): ambos casos se unifican. */
  private async consultar(peticion: () => PromiseLike<RespuestaConsulta>): Promise<RespuestaConsulta> {
    try {
      return await peticion();
    } catch (e) {
      return { data: null, error: e };
    }
  }
}

function traducir(error: unknown): ErrorMetricas {
  const t = traducirErrorMetricas(error);
  return new ErrorMetricas(t.codigo, t.mensaje);
}
