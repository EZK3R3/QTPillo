import { Injectable, inject } from '@angular/core';
import type { Database, Json } from '@contratos/generated/database.types';
import type { EvaluacionCorridaV1 } from '@contratos/generated/ts/evaluacion_corrida.v1';
import type { MetasRetoV1 } from '@contratos/generated/ts/metas_reto.v1';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { validarContraEsquema, type ErrorEsquema } from '../../../compartido/contratos/validador-esquema';
import type { FilaTabla } from '../../../compartido/graficas/tabla-datos.component';
import {
  VISTAS_EN_VIVO,
  filasVista,
  metasDuplicadas,
  normalizarFilas,
  traducirErrorMetricas,
  type DefinicionVista,
  type Familia,
  type FilaEvaluacion,
  type Metrica,
  type OrigenDato,
  type Particion,
} from './metricas.logica';

type Funciones = Database['public']['Functions'];
type ArgumentosSerie = Funciones['evaluaciones_serie']['Args'];

export interface FiltroEvaluacion {
  readonly origen: OrigenDato;
  readonly particion: Particion;
}

export interface FiltroSerie extends FiltroEvaluacion {
  readonly familia?: Familia;
  readonly metrica?: Metrica;
}

export interface MetasCargadas {
  /** Las metas solo cuando la configuración vigente valida `metas_reto.v1` y no repite combinaciones. */
  readonly metas: MetasRetoV1 | null;
  readonly version: number | null;
  readonly valida: boolean;
  /** Vacío si es válida; `ausente` si no hay fila vigente. */
  readonly errores: readonly ErrorEsquema[];
  readonly ausente: boolean;
}

export interface VistaEnVivoCargada extends DefinicionVista {
  readonly filas: readonly FilaTabla[];
  /** Código `MET-*` si la lectura falló (la RLS o la red); null si se leyó. */
  readonly error: string | null;
}

export type CorridaResumen = Pick<
  Database['public']['Tables']['evaluaciones_corridas']['Row'],
  | 'id'
  | 'ejecutada_en'
  | 'origen_dato'
  | 'particion'
  | 'dataset_version'
  | 'herramienta'
  | 'herramienta_version'
  | 'estado'
  | 'mvp'
  | 'registrada_via'
  | 'retirada_en'
  | 'motivo_retiro'
  | 'creado_en'
>;

export interface RegistroCorrida {
  readonly id: string;
  /** true si el id devuelto ya existía antes de la llamada (misma corrida, idempotente por SHA-256). */
  readonly yaExistia: boolean;
}

/** Error ya traducido para la persona (código `MET-*` + mensaje humano). */
export class ErrorMetricas extends Error {
  constructor(
    readonly codigo: string,
    mensaje: string,
  ) {
    super(mensaje);
    this.name = 'ErrorMetricas';
  }
}

const COLUMNAS_CORRIDA =
  'id, ejecutada_en, origen_dato, particion, dataset_version, herramienta, herramienta_version, estado, mvp, registrada_via, retirada_en, motivo_retiro, creado_en';

/** Corridas listadas en la sección de administración (las más recientes, retiradas incluidas). */
export const CORRIDAS_LISTADAS = 25;

/**
 * Métricas de la aplicación con la sesión del validador o del administrador (DA-09..DA-12, DA-28). Lecturas solo
 * por las RPC `evaluaciones_ultima` y `evaluaciones_serie`, que exigen origen y partición y nunca mezclan
 * `real` con `simulado`; metas desde la configuración `metas_reto` vigente validada en el navegador;
 * escritura únicamente por `registrar_evaluacion_corrida` (idempotente) y `retirar_evaluacion_corrida`.
 * Solo la clave anon/publishable: la RLS y las propias RPC deciden quién puede qué.
 */
@Injectable({ providedIn: 'root' })
export class MetricasService {
  private readonly supabase = inject(SupabaseService);

  /** Resultados de la corrida no retirada más reciente del origen y la partición. `[]` = sin corridas. */
  async ultima(filtro: FiltroEvaluacion): Promise<FilaEvaluacion[]> {
    const { data, error } = await this.ejecutar(() =>
      this.supabase.cliente.rpc('evaluaciones_ultima', { p_origen: filtro.origen, p_particion: filtro.particion }),
    );
    if (error) throw this.traducir(error);
    return normalizarFilas(data);
  }

  /** Serie de todas las corridas no retiradas del origen y la partición, filtrable por familia y métrica. */
  async serie(filtro: FiltroSerie): Promise<FilaEvaluacion[]> {
    const argumentos: ArgumentosSerie = { p_origen: filtro.origen, p_particion: filtro.particion };
    if (filtro.familia) argumentos.p_familia = filtro.familia;
    if (filtro.metrica) argumentos.p_metrica = filtro.metrica;
    const { data, error } = await this.ejecutar(() => this.supabase.cliente.rpc('evaluaciones_serie', argumentos));
    if (error) throw this.traducir(error);
    return normalizarFilas(data);
  }

  /**
   * Configuración `metas_reto` vigente (`vigente_hasta is null`, índice `configuraciones_vigente_uq`),
   * validada contra `metas_reto.v1` y sin combinaciones repetidas; si no valida, `metas` es null y la
   * pantalla lo avisa en vez de comparar con algo inválido.
   */
  async metas(): Promise<MetasCargadas> {
    const { data, error } = await this.ejecutar(() =>
      this.supabase.cliente.from('configuraciones').select('valor, version').eq('clave', 'metas_reto').is('vigente_hasta', null).maybeSingle(),
    );
    if (error) throw this.traducir(error);
    if (!data) return { metas: null, version: null, valida: false, errores: [{ ruta: '/', mensaje: 'No hay una configuración metas_reto vigente.' }], ausente: true };
    const esquema = await validarContraEsquema('metas_reto.v1', data.valor);
    if (!esquema.valido) return { metas: null, version: data.version, valida: false, errores: esquema.errores, ausente: false };
    const metas = data.valor as unknown as MetasRetoV1;
    const duplicadas = metasDuplicadas(metas);
    if (duplicadas.length) {
      return {
        metas: null,
        version: data.version,
        valida: false,
        errores: duplicadas.map((d) => ({ ruta: '/metas', mensaje: `meta repetida: ${d}` })),
        ausente: false,
      };
    }
    return { metas, version: data.version, valida: true, errores: [], ausente: false };
  }

  /**
   * Las siete vistas en vivo, cada una con su propio resultado o error: una que falle no oculta a las demás. Cada vista
   * pide sus columnas (`seleccion`), su límite de filas y, si lo declara, el conteo exacto (`v_integridad_cadena`: una
   * fila con `pct_integros` y el número de expedientes con cadena).
   */
  async enVivo(): Promise<VistaEnVivoCargada[]> {
    return Promise.all(
      VISTAS_EN_VIVO.map(async (definicion) => {
        const respuesta = await this.ejecutar(() => {
          const consulta = this.supabase.cliente
            .from(definicion.vista)
            .select(definicion.seleccion ?? '*', definicion.conteo ? { count: 'exact' } : undefined);
          return definicion.limite ? consulta.limit(definicion.limite) : consulta;
        });
        if (respuesta.error) return { ...definicion, filas: [], error: traducirErrorMetricas(respuesta.error).codigo };
        const total = 'count' in respuesta && typeof respuesta.count === 'number' ? respuesta.count : null;
        return { ...definicion, filas: filasVista(definicion, respuesta.data, total), error: null };
      }),
    );
  }

  /** Corridas registradas (sin `payload`), las más recientes primero, retiradas incluidas. */
  async corridas(): Promise<CorridaResumen[]> {
    const { data, error } = await this.ejecutar(() =>
      this.supabase.cliente.from('evaluaciones_corridas').select(COLUMNAS_CORRIDA).order('ejecutada_en', { ascending: false }).limit(CORRIDAS_LISTADAS),
    );
    if (error) throw this.traducir(error);
    return data ?? [];
  }

  /**
   * Una sola llamada a `registrar_evaluacion_corrida` (idempotente por SHA-256 del payload). «Ya existía»
   * se decide comparando el id devuelto con los ids que ya había con la misma `ejecutada_en`, origen,
   * partición y versión del dataset antes de llamar: sin relojes ni segundas llamadas a la RPC.
   */
  async registrarCorrida(corrida: EvaluacionCorridaV1): Promise<RegistroCorrida> {
    const candidatas = await this.ejecutar(() =>
      this.supabase.cliente
        .from('evaluaciones_corridas')
        .select('id')
        .eq('ejecutada_en', corrida.ejecutada_en)
        .eq('origen_dato', corrida.origen_dato)
        .eq('particion', corrida.dataset.particion)
        .eq('dataset_version', corrida.dataset.version),
    );
    if (candidatas.error) throw this.traducir(candidatas.error);
    const previas = new Set((candidatas.data ?? []).map((c) => c.id));

    // El payload es el contrato tal cual (sin PII); `Json` no admite interfaces sin índice, de ahí el cast.
    const { data, error } = await this.ejecutar(() =>
      this.supabase.cliente.rpc('registrar_evaluacion_corrida', { p_corrida: corrida as unknown as Json }),
    );
    if (error) throw this.traducir(error);
    if (typeof data !== 'string' || !data) throw new ErrorMetricas('MET-DESC', 'La base no devolvió el identificador de la corrida.');
    return { id: data, yaExistia: previas.has(data) };
  }

  /** Retiro motivado (solo administración): la corrida y sus resultados permanecen, dejan de contarse. */
  async retirarCorrida(id: string, motivo: string): Promise<void> {
    const { error } = await this.ejecutar(() => this.supabase.cliente.rpc('retirar_evaluacion_corrida', { p_corrida_id: id, p_motivo: motivo }));
    if (error) throw this.traducir(error);
  }

  /** Una petición de supabase-js puede resolver `{ error }` o lanzar (red caída): ambos casos se unifican. */
  private async ejecutar<T extends { data: unknown; error: unknown }>(peticion: () => PromiseLike<T>): Promise<T | { data: null; error: unknown }> {
    try {
      return await peticion();
    } catch (e) {
      return { data: null, error: e };
    }
  }

  private traducir(error: unknown): ErrorMetricas {
    const t = traducirErrorMetricas(error);
    return new ErrorMetricas(t.codigo, t.mensaje);
  }
}
