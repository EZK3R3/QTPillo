import { Injectable, inject } from '@angular/core';
import type { Database } from '@contratos/generated/database.types';

import { descargarDerivadaRegistrada } from '../../compartido/clientes/acceso-evidencia';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { aplicarFiltroExpediente, filtroBusquedaExpediente } from '../../compartido/ui/numero-expediente';
import { ACCIONES_VISIBLES, construirLineaTiempo, type HitoLineaTiempo } from './linea-tiempo';

export type FilaMisReportes = Database['public']['Views']['v_mis_reportes']['Row'];
type TipoEvidencia = Database['public']['Enums']['tipo_evidencia'];

export interface DerivadaVisible {
  readonly evidencia_id: string;
  readonly tipo: Extract<TipoEvidencia, 'redactada' | 'miniatura'>;
  readonly ruta_storage: string;
}

export interface DetalleReporte {
  readonly fila: FilaMisReportes;
  readonly hitos: readonly HitoLineaTiempo[];
  readonly derivada: DerivadaVisible | null;
}

export class ErrorLectura extends Error {
  readonly mensajeHumano = 'No pudimos cargar tus reportes. Lo intentamos de nuevo en un momento.';
  constructor(readonly codigo: string) {
    super(codigo);
    this.name = 'ErrorLectura';
  }
}

/** Reportes por lote en «Mis reportes»: los más recientes; «Ver más» pide el lote siguiente. */
export const TAMANO_LOTE_MIS_REPORTES = 50;

/** Un lote de `v_mis_reportes` y si hay más filas después de él. */
export interface LoteMisReportes {
  readonly filas: FilaMisReportes[];
  readonly hayMas: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Prefiere la redactada (rostros y placas de terceros difuminados) y, si no, la miniatura. */
export function elegirDerivada(
  filas: readonly { id: string; tipo: TipoEvidencia; orden: number; ruta_storage: string }[],
): DerivadaVisible | null {
  const orden = (t: TipoEvidencia) => (t === 'redactada' ? 0 : t === 'miniatura' ? 1 : 9);
  const candidata = [...filas]
    .filter((f) => f.tipo === 'redactada' || f.tipo === 'miniatura')
    .sort((a, b) => orden(a.tipo) - orden(b.tipo) || a.orden - b.orden)[0];
  return candidata
    ? { evidencia_id: candidata.id, tipo: candidata.tipo as DerivadaVisible['tipo'], ruta_storage: candidata.ruta_storage }
    : null;
}

/**
 * Lecturas del ciudadano sobre lo suyo (la RLS filtra en el servidor): `v_mis_reportes` (estado,
 * nunca el score), los eventos de custodia de la lista blanca y la derivada de su carpeta.
 */
@Injectable({ providedIn: 'root' })
export class ReportesService {
  private readonly supabase = inject(SupabaseService);

  /**
   * Los `limite` reportes propios más recientes (del más reciente al más antiguo) y si hay más. `busqueda` filtra en el
   * servidor por número de expediente (completo, últimos dígitos o año; saneado en `numero-expediente.ts`) sobre las
   * filas que la RLS ya limita a las mías. Pide una fila de más para saber si hay otro lote sin contar en el servidor.
   */
  async listar(busqueda = '', limite = TAMANO_LOTE_MIS_REPORTES): Promise<LoteMisReportes> {
    const consulta = aplicarFiltroExpediente(this.supabase.cliente.from('v_mis_reportes').select('*'), filtroBusquedaExpediente(busqueda));
    const { data, error } = await consulta.order('analisis_creado_en', { ascending: false, nullsFirst: false }).limit(limite + 1);
    if (error) throw new ErrorLectura(`LEC-${error.code || 'RED'}`);
    const filas = data ?? [];
    return { filas: filas.slice(0, limite), hayMas: filas.length > limite };
  }

  /**
   * Cuántos reportes propios hay, sin traer filas (`head: true, count: exact`). Solo se llama con una sesión que ya
   * existe: nunca crea una. `null` si la lectura falla.
   */
  async contar(): Promise<number | null> {
    const { count, error } = await this.supabase.cliente.from('v_mis_reportes').select('reporte_id', { count: 'exact', head: true });
    return error ? null : (count ?? 0);
  }

  /** Solo la columna `estado` de los reportes propios (para el resumen de la portada). `null` si la lectura falla. */
  async estados(): Promise<Pick<FilaMisReportes, 'estado'>[] | null> {
    const { data, error } = await this.supabase.cliente.from('v_mis_reportes').select('estado');
    return error ? null : (data ?? []);
  }

  /** Solo la fila de `v_mis_reportes` (comprobante). `null` si el id no es un uuid o el reporte es ajeno o no existe. */
  async fila(reporteId: string): Promise<FilaMisReportes | null> {
    if (!UUID.test(reporteId)) return null;
    const { data, error } = await this.supabase.cliente.from('v_mis_reportes').select('*').eq('reporte_id', reporteId).maybeSingle();
    if (error) throw new ErrorLectura(`LEC-${error.code || 'RED'}`);
    return data?.reporte_id ? data : null;
  }

  /** `null` si el id no es un uuid o la RLS no deja ver el reporte (ajeno o inexistente). */
  async detalle(reporteId: string): Promise<DetalleReporte | null> {
    if (!UUID.test(reporteId)) return null;
    const cliente = this.supabase.cliente;
    const [vista, eventos, evidencias] = await Promise.all([
      cliente.from('v_mis_reportes').select('*').eq('reporte_id', reporteId).maybeSingle(),
      cliente
        .from('custodia_eventos')
        .select('secuencia, accion, ocurrido_en, payload')
        .eq('reporte_id', reporteId)
        .in('accion', [...ACCIONES_VISIBLES])
        .order('secuencia', { ascending: true }),
      cliente
        .from('evidencias')
        .select('id, tipo, orden, ruta_storage')
        .eq('reporte_id', reporteId)
        .in('tipo', ['redactada', 'miniatura']),
    ]);
    if (vista.error) throw new ErrorLectura(`LEC-${vista.error.code || 'RED'}`);
    if (!vista.data?.reporte_id) return null;
    return {
      fila: vista.data,
      hitos: eventos.error ? [] : construirLineaTiempo(eventos.data ?? []),
      derivada: evidencias.error ? null : elegirDerivada(evidencias.data ?? []),
    };
  }

  /**
   * Registra el acceso del autor a su derivada con `registrar_acceso_evidencia()` (custodia L09) y,
   * solo si la base responde, la descarga con el JWT (política `derivadas_select_autor`). `null` si el
   * registro falla, no hay permiso o no hay red: la pantalla sigue sin imagen.
   */
  async descargarDerivada(derivada: Pick<DerivadaVisible, 'evidencia_id'>): Promise<Blob | null> {
    try {
      return await descargarDerivadaRegistrada(this.supabase.cliente, derivada.evidencia_id);
    } catch {
      return null;
    }
  }
}
