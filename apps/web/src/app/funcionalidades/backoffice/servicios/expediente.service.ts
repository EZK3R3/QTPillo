import { Injectable, inject } from '@angular/core';
import type { Database } from '@contratos/generated/database.types';
import type { ScoreCardV3 } from '@contratos/generated/ts/score_card.v3';

import { descargarDerivadaRegistrada } from '../../../compartido/clientes/acceso-evidencia';
import { SesionService } from '../../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import type {
  EventoAuditoriaVista,
  EventoCustodiaVista,
  IntegridadCadena,
  SelloVista,
} from '../../../compartido/ui/chain-timeline.component';
import type { EstadoReporte } from '../../../compartido/ui/estados';
import { leerDetecciones, type Deteccion } from '../../../compartido/ui/evidence-viewer.logica';
import { esScoreCardV3 } from '../../../compartido/ui/score-card.logica';
import type { AccionDecision, CategoriaMotivo } from '../decision.logica';
import {
  leerDetalleMotor,
  leerGuardrails,
  type PropuestaClasificacion,
  type SoporteNormativo,
} from '../propuestas.logica';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ReporteExpediente {
  readonly id: string;
  readonly numeroExpediente: string | null;
  readonly estado: EstadoReporte;
  readonly estadoCambiadoEn: string;
  readonly recibidoEn: string;
  readonly capturadoEn: string | null;
  readonly ciudad: string | null;
  readonly tipoDeclarado: string | null;
  readonly origenCaptura: string;
  readonly precisionGpsM: number | null;
  readonly scoreVigenteId: string | null;
  readonly duplicadoDe: string | null;
  /** Calculado en el cliente; el `autor_id` nunca sale de este servicio. */
  readonly esPropio: boolean;
}

export interface EvidenciaOriginal {
  readonly id: string;
  readonly orden: number;
  readonly sha256: string;
  readonly hashCoincide: boolean | null;
  readonly integridadVerificadaEn: string | null;
}

export interface EvidenciaDerivada {
  readonly id: string;
  readonly tipo: 'redactada' | 'miniatura' | 'mapa_forense';
  readonly derivadaDe: string | null;
  readonly ruta: string;
}

export interface VehiculoExpediente {
  readonly id: string;
  readonly evidenciaId: string;
  readonly esObjetivo: boolean;
  readonly bbox: unknown;
  readonly tipoVehiculo: string | null;
  readonly placa: string | null;
  readonly placaLegible: boolean;
  readonly placaConfianza: number | null;
}

export interface DecisionPrevia {
  readonly id: string;
  readonly accion: AccionDecision;
  readonly categoria: CategoriaMotivo | null;
  readonly codigo: string | null;
  readonly literal: string | null;
  /** Obligatorio al decidir (trigger 23502); `null` solo cuando la retención de datos lo anonimizó. */
  readonly motivo: Database['public']['Tables']['decisiones']['Row']['motivo'];
  readonly creadoEn: string;
  readonly via: string;
}

export interface ScoreExpediente {
  readonly id: string;
  /** null si el JSONB no cumple la forma de `score_card.v3` (fallo del sistema, se avisa). */
  readonly card: ScoreCardV3 | null;
}

export interface ExpedienteCompleto {
  readonly reporte: ReporteExpediente;
  readonly originales: readonly EvidenciaOriginal[];
  readonly derivadas: readonly EvidenciaDerivada[];
  /** Detecciones por id de evidencia ORIGINAL (las de una derivada se atribuyen a su original). */
  readonly detecciones: Readonly<Record<string, readonly Deteccion[]>>;
  readonly vehiculos: readonly VehiculoExpediente[];
  readonly score: ScoreExpediente | null;
  readonly propuestas: readonly PropuestaClasificacion[];
  /** false si la lectura de soportes normativos no está permitida o falló. */
  readonly soportesDisponibles: boolean;
  readonly custodia: readonly EventoCustodiaVista[];
  readonly auditoria: readonly EventoAuditoriaVista[];
  readonly integridad: IntegridadCadena | null;
  readonly sellos: readonly SelloVista[];
  readonly decisiones: readonly DecisionPrevia[];
}

/**
 * Carga del expediente con el JWT del validador. Nunca pide el original por Storage: las imágenes salen de
 * `evidencias-derivadas` (SELECT para V/A) y se descargan como `blob:` solo después de registrar el
 * acceso con `registrar_acceso_evidencia()` (el original con motivo va por `EvidenciaOriginalService`). La
 * integridad la calcula la base con `verificar_cadena()`; la firma se lee de `custodia_eventos.firma`; el
 * cliente no recomputa hashes. Las lecturas accesorias (auditoría, integridad, sellos, soportes) degradan a
 * vacío si fallan en lugar de tumbar la pantalla.
 */
@Injectable({ providedIn: 'root' })
export class ExpedienteService {
  private readonly supabase = inject(SupabaseService);
  private readonly sesion = inject(SesionService);

  async cargar(id: string): Promise<ExpedienteCompleto | null> {
    if (!UUID.test(id)) return null;
    const c = this.supabase.cliente;
    const { data: r, error } = await c
      .from('reportes')
      .select(
        'id, autor_id, numero_expediente, estado, estado_cambiado_en, recibido_en, capturado_en, tipo_vehiculo_declarado, origen_captura, precision_gps_m, score_vigente_id, duplicado_de, ciudades(nombre)',
      )
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    if (!r) return null;

    const [evidencias, vehiculos, clasificaciones, custodia, auditoria, integridad, decisiones, score] = await Promise.all([
      c
        .from('evidencias')
        .select('id, tipo, orden, derivada_de, ruta_storage, sha256_servidor, hash_coincide, integridad_verificada_en, detecciones')
        .eq('reporte_id', id)
        .is('purgado_en', null)
        .order('orden'),
      c
        .from('vehiculos_reporte')
        .select('id, evidencia_id, es_objetivo, bbox, tipo_vehiculo, placa, placa_legible, placa_confianza')
        .eq('reporte_id', id),
      c
        .from('clasificaciones')
        .select('id, fuente, codigo_infraccion, literal, confianza, razonamiento, esquema_valido, guardrails, detalle, creado_en')
        .eq('reporte_id', id)
        .order('creado_en', { ascending: false }),
      c
        .from('custodia_eventos')
        .select('secuencia, accion, actor_tipo, ocurrido_en, hash, firma, clave_firma_id')
        .eq('reporte_id', id)
        .order('secuencia'),
      c
        .from('auditoria_log')
        .select('id, accion, actor_tipo, ocurrido_en, resultado')
        .eq('reporte_id', id)
        .order('ocurrido_en')
        .limit(200),
      c.rpc('verificar_cadena', { p_reporte_id: id }),
      c
        .from('decisiones')
        .select('id, accion, categoria_motivo, codigo_confirmado, literal_confirmado, motivo, creado_en, via')
        .eq('reporte_id', id)
        .order('creado_en', { ascending: false }),
      r.score_vigente_id
        ? c.schema('antifraude').from('scores').select('id, score_card').eq('id', r.score_vigente_id).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);
    if (evidencias.error) throw evidencias.error;
    if (custodia.error) throw custodia.error;

    const filasEvidencia = evidencias.data ?? [];
    const originales = filasEvidencia.filter((e) => e.tipo === 'original');
    const derivadas = filasEvidencia.filter(
      (e): e is typeof e & { tipo: 'redactada' | 'miniatura' | 'mapa_forense' } => e.tipo !== 'original',
    );
    const idsEvidencia = filasEvidencia.map((e) => e.id);

    const detecciones: Record<string, Deteccion[]> = {};
    for (const e of filasEvidencia) {
      const destino = e.tipo === 'original' ? e.id : e.derivada_de;
      const lista = leerDetecciones(e.detecciones);
      if (destino && lista.length) detecciones[destino] = [...(detecciones[destino] ?? []), ...lista];
    }

    const filasClasificacion = clasificaciones.data ?? [];
    const [sellos, soportes] = await Promise.all([
      this.sellos(id, idsEvidencia),
      this.soportes(filasClasificacion.filter((x) => x.fuente === 'neurocnt').map((x) => x.id)),
    ]);

    const filaIntegridad = integridad.error ? null : (integridad.data?.[0] ?? null);
    const filaScore = score.error ? null : score.data;

    return {
      reporte: {
        id: r.id,
        numeroExpediente: r.numero_expediente,
        estado: r.estado,
        estadoCambiadoEn: r.estado_cambiado_en,
        recibidoEn: r.recibido_en,
        capturadoEn: r.capturado_en,
        ciudad: r.ciudades?.nombre ?? null,
        tipoDeclarado: r.tipo_vehiculo_declarado,
        origenCaptura: r.origen_captura,
        precisionGpsM: r.precision_gps_m,
        scoreVigenteId: r.score_vigente_id,
        duplicadoDe: r.duplicado_de,
        esPropio: r.autor_id === this.sesion.uid(),
      },
      originales: originales.map((o) => ({
        id: o.id,
        orden: o.orden,
        sha256: o.sha256_servidor,
        hashCoincide: o.hash_coincide,
        integridadVerificadaEn: o.integridad_verificada_en,
      })),
      derivadas: derivadas.map((d) => ({ id: d.id, tipo: d.tipo, derivadaDe: d.derivada_de, ruta: d.ruta_storage })),
      detecciones,
      vehiculos: (vehiculos.error ? [] : (vehiculos.data ?? [])).map((v) => ({
        id: v.id,
        evidenciaId: v.evidencia_id,
        esObjetivo: v.es_objetivo,
        bbox: v.bbox,
        tipoVehiculo: v.tipo_vehiculo,
        placa: v.placa,
        placaLegible: v.placa_legible,
        placaConfianza: v.placa_confianza,
      })),
      score: filaScore ? { id: filaScore.id, card: esScoreCardV3(filaScore.score_card) ? filaScore.score_card : null } : null,
      propuestas: filasClasificacion.map((x) => ({
        id: x.id,
        fuente: x.fuente,
        codigo: x.codigo_infraccion,
        literal: x.literal,
        confianza: x.confianza,
        razonamiento: x.razonamiento,
        esquemaValido: x.esquema_valido,
        guardrails: leerGuardrails(x.guardrails),
        motor: x.fuente === 'motor_reglas' ? leerDetalleMotor(x.detalle) : null,
        soportes: soportes.porClasificacion.get(x.id) ?? [],
        creadoEn: x.creado_en,
      })),
      soportesDisponibles: soportes.disponible,
      custodia: (custodia.data ?? []).map((e) => ({
        secuencia: e.secuencia,
        accion: e.accion,
        actorTipo: e.actor_tipo,
        ocurridoEn: e.ocurrido_en,
        hash: e.hash,
        // La firma Ed25519 se lee de la base (A4): `firma` no nula = evento firmado; la clave es dato accesorio.
        firmado: e.firma !== null,
      })),
      auditoria: (auditoria.error ? [] : (auditoria.data ?? [])).map((a) => ({
        id: String(a.id),
        accion: a.accion,
        actorTipo: a.actor_tipo,
        ocurridoEn: a.ocurrido_en,
        resultado: a.resultado,
      })),
      integridad: filaIntegridad
        ? {
            integra: filaIntegridad.integra,
            eventos: filaIntegridad.eventos,
            primeraRuptura: filaIntegridad.primera_ruptura,
            hashCabeza: filaIntegridad.hash_cabeza,
          }
        : null,
      sellos,
      decisiones: (decisiones.error ? [] : (decisiones.data ?? [])).map((d) => ({
        id: d.id,
        accion: d.accion,
        categoria: d.categoria_motivo,
        codigo: d.codigo_confirmado,
        literal: d.literal_confirmado,
        motivo: d.motivo,
        creadoEn: d.creado_en,
        via: d.via,
      })),
    };
  }

  /**
   * Registra el acceso (`registrar_acceso_evidencia()`, custodia L09) y, solo si la base responde,
   * descarga la derivada con el JWT (política `derivadas_select_validador`) como `blob:`. Lanza
   * `AccesoNoRegistrado` (EXP-ACCESO) sin descargar si el registro falla, o `DescargaFallida` (EXP-IMG).
   */
  async descargarDerivada(derivada: Pick<EvidenciaDerivada, 'id'>): Promise<string> {
    const blob = await descargarDerivadaRegistrada(this.supabase.cliente, derivada.id);
    return URL.createObjectURL(blob);
  }

  private async sellos(reporteId: string, idsEvidencia: readonly string[]): Promise<SelloVista[]> {
    const c = this.supabase.cliente;
    const [expediente, evidencias] = await Promise.all([
      c.from('sellos_tiempo').select('id, objetivo_tipo, proveedor, estado, solicitado_en, confirmado_en').eq('objetivo_id', reporteId),
      idsEvidencia.length
        ? c
            .from('sellos_tiempo')
            .select('id, objetivo_tipo, proveedor, estado, solicitado_en, confirmado_en')
            .in('objetivo_id', [...idsEvidencia])
        : Promise.resolve({ data: [], error: null }),
    ]);
    return [...(expediente.error ? [] : (expediente.data ?? [])), ...(evidencias.error ? [] : (evidencias.data ?? []))].map((s) => ({
      id: s.id,
      objetivo: s.objetivo_tipo,
      proveedor: s.proveedor,
      estado: s.estado,
      solicitadoEn: s.solicitado_en,
      confirmadoEn: s.confirmado_en,
    }));
  }

  private async soportes(
    idsClasificacion: readonly string[],
  ): Promise<{ disponible: boolean; porClasificacion: Map<string, SoporteNormativo[]> }> {
    const porClasificacion = new Map<string, SoporteNormativo[]>();
    if (!idsClasificacion.length) return { disponible: true, porClasificacion };
    const c = this.supabase.cliente;
    const enlaces = await c
      .from('clasificacion_soportes_normativos')
      .select('clasificacion_id, consulta_id, resultado_orden')
      .in('clasificacion_id', [...idsClasificacion]);
    if (enlaces.error) return { disponible: false, porClasificacion };
    const idsConsulta = [...new Set((enlaces.data ?? []).map((e) => e.consulta_id))];
    if (!idsConsulta.length) return { disponible: true, porClasificacion };
    const resultados = await c
      .from('consulta_resultados')
      .select('consulta_id, orden, titulo, referencia_detectada, url_final, fragmento_snapshot')
      .in('consulta_id', idsConsulta);
    if (resultados.error) return { disponible: false, porClasificacion };
    const indice = new Map((resultados.data ?? []).map((x) => [`${x.consulta_id}:${x.orden}`, x] as const));
    for (const e of enlaces.data ?? []) {
      const x = indice.get(`${e.consulta_id}:${e.resultado_orden}`);
      if (!x) continue;
      const lista = porClasificacion.get(e.clasificacion_id) ?? [];
      lista.push({ titulo: x.titulo, referencia: x.referencia_detectada, url: x.url_final, fragmento: x.fragmento_snapshot.slice(0, 600) });
      porClasificacion.set(e.clasificacion_id, lista);
    }
    return { disponible: true, porClasificacion };
  }
}
