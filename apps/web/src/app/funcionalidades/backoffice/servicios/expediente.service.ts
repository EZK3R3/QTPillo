import { Injectable, inject } from '@angular/core';
import type { Database } from '@contratos/generated/database.types';
import type { ScoreCardV3 } from '@contratos/generated/ts/score_card.v3';

import { descargarDerivadaRegistrada } from '../../../compartido/clientes/acceso-evidencia';
import { SesionService } from '../../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import type { EventoAuditoriaVista, IntegridadCadena, SelloVista } from '../../../compartido/ui/chain-timeline.component';
import type { EstadoReporte } from '../../../compartido/ui/estados';
import type { EventoCustodiaVista } from '../../../compartido/ui/evento-custodia.component';
import { leerDetecciones, type Deteccion } from '../../../compartido/ui/evidence-viewer.logica';
import { esScoreCardV3 } from '../../../compartido/ui/score-card.logica';
import type { DiaNoHabil, ReglaPicoPlaca } from '../../infracciones/picoplaca';
import { seleccionarParametroVigente, valorDeInfraccion, type ParametroAnual, type ValorComparendo } from '../../infracciones/valores';
import type { AccionDecision, CategoriaMotivo } from '../decision.logica';
import { leerComparacionVehiculo, type ComparacionVehiculo } from '../expediente/comparacion-vehiculo.logica';
import {
  coordenadasExif,
  distanciaMetros,
  leerC2pa,
  leerCapacidades,
  leerContexto,
  leerExif,
  leerHechos,
  leerMetadatosCaptura,
  type FilaHecho,
} from '../expediente/lectura';
import { leerPropuestasVideo } from '../expediente/propuestas-video.logica';
import type {
  ClaveFirmaVista,
  ContextoHecho,
  CorridaAnalisis,
  DatosPicoPlaca,
  EjecucionNeuroCnt,
  EtapaCorrida,
  ExifSaneado,
  HechoVisual,
  InfraccionCatalogo,
  Lectura,
  MetadatosCaptura,
  TipoVehiculo,
  TrazaAnalisis,
} from '../expediente/modelo';
import {
  leerDetalleMotor,
  leerGuardrails,
  type PropuestaClasificacion,
  type SoporteNormativo,
} from '../propuestas.logica';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZONA_BOGOTA = 'America/Bogota';

/** Columnas de `auditoria_log` que ve el expediente: nunca `ip`, `user_agent`, `actor_id` ni `detalle`. */
const COLUMNAS_ACTIVIDAD = 'id, accion, actor_tipo, ocurrido_en, resultado' as const;
/** Tamaño de página de la actividad operativa en su ventana (compatible con el volumen actual). */
export const TAMANO_PAGINA_ACTIVIDAD = 200;

/** Estado del intento de lectura de placa registrado en `vehiculos_reporte` (migración 102). */
export type EstadoIntentoPlaca = 'no_intentada' | 'en_curso' | 'sin_resultado' | 'obtenida';

/** Columnas de `vehiculos_reporte` que ve el expediente; `intento_estado` distingue 2.2 de 2.3. */
const COLUMNAS_VEHICULOS = 'id, evidencia_id, es_objetivo, bbox, tipo_vehiculo, placa, placa_legible, placa_confianza, intento_estado, color_obs, marca_obs, clase_obs, color_obs_conf, marca_obs_conf, clase_obs_conf, comparacion_vehiculo' as const;

export interface ReporteExpediente {
  readonly id: string;
  readonly numeroExpediente: string | null;
  readonly estado: EstadoReporte;
  readonly estadoCambiadoEn: string;
  readonly recibidoEn: string;
  readonly capturadoEn: string | null;
  readonly ciudad: string | null;
  readonly ciudadId?: string | null;
  readonly tipoDeclarado: TipoVehiculo | null;
  readonly origenCaptura: string;
  readonly precisionGpsM: number | null;
  readonly scoreVigenteId: string | null;
  readonly duplicadoDe: string | null;
  /** Calculado en el cliente; el `autor_id` nunca sale de este servicio. */
  readonly esPropio: boolean;
  /**
   * Derivado del historial ya cargado: el reporte volvió a `error_analisis` después de una
   * devolución cuyo reanálisis terminó fallido o incompleto. Si las lecturas accesorias de
   * historial fallan queda `false` (la pantalla conserva la salida segura). Nunca expone el
   * diagnóstico bruto del fallo.
   */
  readonly errorAnalisisRecurrente?: boolean;
  /** Punto que tocó el ciudadano sobre la foto (normalizado 0..1). */
  readonly tapX?: number | null;
  readonly tapY?: number | null;
  /** `metadatos_captura.v1` leído campo a campo; `null` si la ingesta no lo declaró. */
  readonly metadatos?: MetadatosCaptura | null;
}

export interface EvidenciaOriginal {
  readonly id: string;
  readonly orden: number;
  readonly sha256: string;
  readonly hashCoincide: boolean | null;
  readonly integridadVerificadaEn: string | null;
  readonly hashCliente?: string | null;
  /** La foto sobre la que el ciudadano marcó el vehículo (tap y caja del dispositivo). */
  readonly esPrincipal?: boolean | null;
  readonly mime?: string | null;
  readonly anchoPx?: number | null;
  readonly altoPx?: number | null;
  readonly tamanoBytes?: number | null;
  /** EXIF saneado SIN coordenadas. */
  readonly exif?: ExifSaneado | null;
  /** Metros entre el GPS del EXIF y la ubicación del reporte; `null` si falta alguno. Nunca las coordenadas. */
  readonly distanciaExifM?: number | null;
  readonly c2paPresente?: boolean | null;
}

export interface EvidenciaDerivada {
  readonly id: string;
  readonly tipo: 'redactada' | 'miniatura' | 'mapa_forense';
  readonly derivadaDe: string | null;
  readonly ruta: string;
  readonly anchoPx?: number | null;
  readonly altoPx?: number | null;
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
  /** Resultado del intento de lectura (`no_intentada` por defecto en la base). */
  readonly intentoEstado: EstadoIntentoPlaca;
  /** Color/marca/clase OBSERVADOS por el VLM sobre la redactada (a ciegas de la ficha). */
  readonly colorObs?: string | null;
  readonly marcaObs?: string | null;
  readonly claseObs?: string | null;
  readonly colorObsConf?: number | null;
  readonly marcaObsConf?: number | null;
  readonly claseObsConf?: number | null;
  /** `comparacion_vehiculo.v1` ya decidido por el servidor; `null` si falta o no cumple la forma. */
  readonly comparacionVehiculo?: ComparacionVehiculo | null;
  /** Origen de la ficha comparada (`mock` = simulada); `null` sin comparación. */
  readonly fuenteFicha?: string | null;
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

/** Evento de custodia con lo que necesita el verificador de firmas del navegador. */
export interface EventoCustodiaExpediente extends EventoCustodiaVista {
  /** `bytea` de la firma tal como lo entrega PostgREST (`\x…`), o `null`. */
  readonly firma?: string | null;
}

/** Página del historial de actividad operativa (200 registros por página, orden estable). */
export interface PaginaActividadOperativa {
  readonly filas: readonly EventoAuditoriaVista[];
  /** Total exacto del historial del reporte; nunca el tamaño de la página. */
  readonly total: number;
  readonly pagina: number;
}

export interface ExpedienteCompleto {
  readonly reporte: ReporteExpediente;
  readonly originales: readonly EvidenciaOriginal[];
  readonly derivadas: readonly EvidenciaDerivada[];
  /** Detecciones por id de evidencia ORIGINAL (las de una derivada se atribuyen a su original). */
  readonly detecciones: Readonly<Record<string, readonly Deteccion[]>>;
  readonly vehiculos: readonly VehiculoExpediente[];
  /** true si la consulta de `vehiculos_reporte` falló: la pantalla distingue el fallo de la ausencia real. */
  readonly vehiculosConsultaFallida: boolean;
  readonly score: ScoreExpediente | null;
  readonly propuestas: readonly PropuestaClasificacion[];
  /** false si la lectura de soportes normativos no está permitida o falló. */
  readonly soportesDisponibles: boolean;
  readonly custodia: readonly EventoCustodiaExpediente[];
  /** Solo el registro más reciente (el resumen); el historial completo va por `actividadOperativa()`. */
  readonly auditoria: readonly EventoAuditoriaVista[];
  /** Conteo exacto de `auditoria_log` del reporte; `0` si la lectura accesoria falló. */
  readonly totalAuditoria: number;
  readonly integridad: IntegridadCadena | null;
  readonly sellos: readonly SelloVista[];
  readonly decisiones: readonly DecisionPrevia[];
  /** Secciones de T14 (opcionales: una lectura que falla deja su sección en «no disponible»). */
  readonly contexto?: Lectura<ContextoHecho | null>;
  readonly traza?: Lectura<TrazaAnalisis | null>;
  readonly hechos?: Lectura<readonly HechoVisual[]>;
  readonly catalogo?: Lectura<Readonly<Record<string, InfraccionCatalogo>>>;
  readonly claves?: readonly ClaveFirmaVista[];
  readonly picoPlaca?: DatosPicoPlaca | null;
  /** true si el reporte tiene un clip de video (habilita el visor de secuencia anonimizada). */
  readonly tieneClip?: boolean;
}

const vacio = <T>(datos: T): Lectura<T> => ({ datos, disponible: false });

/** Normaliza el texto de `intento_estado` al dominio de la vista; un valor raro es «aún no intentada». */
function aEstadoIntento(valor: string): EstadoIntentoPlaca {
  return valor === 'en_curso' || valor === 'sin_resultado' || valor === 'obtenida' ? valor : 'no_intentada';
}

/** Fecha civil (AAAA-MM-DD) de un instante en Bogotá. */
function fechaBogota(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONA_BOGOTA, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

/**
 * Carga del expediente con el JWT del validador. Nunca pide el original por Storage: las imágenes salen de
 * `evidencias-derivadas` (SELECT para V/A) y se descargan como `blob:` solo después de registrar el
 * acceso con `registrar_acceso_evidencia()` (el original con motivo va por `EvidenciaOriginalService`). La
 * integridad la calcula la base con `verificar_cadena()`; la firma y su clave se leen de `custodia_eventos` y
 * `claves_firma` para que el navegador la verifique; el cliente no recomputa hashes. Las lecturas accesorias
 * (auditoría, integridad, sellos, soportes, contexto, trazabilidad, hechos, catálogo, claves, pico y placa) van en
 * paralelo y degradan a «no disponible» si fallan en lugar de tumbar la pantalla. Las coordenadas del reporte y del
 * EXIF solo se usan aquí para calcular una distancia: no salen del servicio.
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
        'id, autor_id, numero_expediente, estado, estado_cambiado_en, recibido_en, capturado_en, tipo_vehiculo_declarado, origen_captura, precision_gps_m, score_vigente_id, duplicado_de, ciudad_id, tap_x, tap_y, latitud, longitud, metadatos_captura, descripcion_ciudadano, ciudades(nombre)',
      )
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    if (!r) return null;

    const [evidencias, clasificaciones, custodia, auditoria, integridad, decisiones, score, corridas, contexto, neurocnt, vehiculosRes, clipRes, propuestasVideoRes, hechosVideoRes] =
      await Promise.all([
        c
          .from('evidencias')
          .select(
            'id, tipo, orden, es_principal, derivada_de, ruta_storage, sha256_servidor, hash_cliente, hash_coincide, integridad_verificada_en, detecciones, mime, ancho_px, alto_px, tamano_bytes, exif_saneado, c2pa',
          )
          .eq('reporte_id', id)
          .is('purgado_en', null)
          .order('orden'),
        c
          .from('clasificaciones')
          .select('id, fuente, codigo_infraccion, literal, confianza, razonamiento, esquema_valido, guardrails, detalle, creado_en, neurocnt_ejecucion_id')
          .eq('reporte_id', id)
          .order('creado_en', { ascending: false }),
        c
          .from('custodia_eventos')
          .select('secuencia, accion, actor_tipo, ocurrido_en, hash, firma, clave_firma_id, payload')
          .eq('reporte_id', id)
          .order('secuencia'),
        c
          .from('auditoria_log')
          .select(COLUMNAS_ACTIVIDAD, { count: 'exact' })
          .eq('reporte_id', id)
          .order('ocurrido_en', { ascending: false })
          .order('id', { ascending: false })
          .limit(1),
        c.rpc('verificar_cadena', { p_reporte_id: id }),
        c
          .from('decisiones')
          .select('id, accion, categoria_motivo, codigo_confirmado, literal_confirmado, motivo, creado_en, via')
          .eq('reporte_id', id)
          .order('creado_en', { ascending: false }),
        r.score_vigente_id
          ? c.schema('antifraude').from('scores').select('id, score_card').eq('id', r.score_vigente_id).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
        c
          .from('analisis')
          .select('id, version, intento, max_intentos, estado, duracion_ms, pipeline_version, error_codigo, origen_dato, creado_en, finalizado_en')
          .eq('reporte_id', id)
          .order('version', { ascending: false })
          .limit(20),
        c
          .from('contexto_reporte')
          .select(
            'direccion_aproximada, barrio, comuna, hora_local, instante_objetivo, es_dia_habil, es_festivo, posicion_sol, elevacion_solar_deg, clima, osm_tags, fuentes, origen_dato',
          )
          .eq('reporte_id', id)
          .maybeSingle(),
        c
          .from('neurocnt_ejecuciones')
          .select('id, estado, intento, error_codigo, capacidades_omitidas, version')
          .eq('reporte_id', id)
          .order('version', { ascending: false })
          .order('creado_en', { ascending: false })
          .limit(5),
        this.vehiculos(id),
        c.from('reportes_clips').select('reporte_id').eq('reporte_id', id).maybeSingle(),
        // Propuestas de video del motor (lote 130): revisión humana, nunca sanción.
        c
          .from('video_propuestas')
          .select('id, reporte_id, analisis_id, traza_id, backend, modelo_id, codigo, literal, confianza, hechos_ids, explicacion, creado_en')
          .eq('reporte_id', id)
          .order('creado_en', { ascending: false }),
        c
          .from('video_hechos')
          .select('id, clave, valor, indeterminado, instante_ms, inicio_ms, fin_ms, fotogramas, descripcion')
          .eq('reporte_id', id),
      ]);
    if (evidencias.error) throw evidencias.error;
    if (custodia.error) throw custodia.error;

    const filasEvidencia = evidencias.data ?? [];
    const originalesFilas = filasEvidencia.filter((e) => e.tipo === 'original');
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
    const propuestas: PropuestaClasificacion[] = filasClasificacion.map((x) => ({
      id: x.id,
      fuente: x.fuente,
      codigo: x.codigo_infraccion,
      literal: x.literal,
      confianza: x.confianza,
      razonamiento: x.razonamiento,
      esquemaValido: x.esquema_valido,
      guardrails: leerGuardrails(x.guardrails),
      motor: x.fuente === 'motor_reglas' ? leerDetalleMotor(x.detalle) : null,
      soportes: [],
      creadoEn: x.creado_en,
      neurocntEjecucionId: x.neurocnt_ejecucion_id ?? null,
    }));
    // Propuestas de video: se anexan a las clasificaciones como «propuesta para revisión humana».
    // Si la lectura no está disponible (RLS/reporte sin clips) queda vacío, nunca rompe la ficha.
    propuestas.push(
      ...leerPropuestasVideo(
        propuestasVideoRes.error ? [] : (propuestasVideoRes.data ?? []),
        hechosVideoRes.error ? [] : (hechosVideoRes.data ?? []),
      ),
    );
    const filasCustodia = custodia.data ?? [];
    const filasAuditoria = auditoria.error ? [] : (auditoria.data ?? []);
    const totalAuditoria = auditoria.error ? 0 : (auditoria.count ?? filasAuditoria.length);
    const filasCorridas = corridas.error ? null : (corridas.data ?? []);
    const filasNeurocnt = neurocnt.error ? [] : (neurocnt.data ?? []);
    const vigente = filasCorridas?.[0] ?? null;
    // Recurrencia del error de análisis: misma secuencia temporal que la base acredita —
    // una devolución persistida y una corrida del mismo reporte fallida/incompleta
    // finalizada después. No usa `version > 1` ni pide una lectura extra.
    const corridasCargadas = filasCorridas ?? [];
    const decisionesCargadas = decisiones.error ? [] : (decisiones.data ?? []);
    const errorAnalisisRecurrente =
      r.estado === 'error_analisis' &&
      !decisiones.error &&
      filasCorridas !== null &&
      decisionesCargadas.some(
        (d) =>
          d.accion === 'devolver' &&
          corridasCargadas.some(
            (a) =>
              (a.estado === 'fallido' || a.estado === 'incompleto') &&
              a.finalizado_en !== null &&
              new Date(a.finalizado_en).getTime() >= new Date(d.creado_en).getTime(),
          ),
      );
    const codigos = [
      ...new Set([
        ...propuestas.map((p) => p.codigo),
        ...(decisiones.error ? [] : (decisiones.data ?? []).map((d) => d.codigo_confirmado)),
      ]),
    ].filter((x): x is string => !!x);
    const idsClaves = [...new Set(filasCustodia.map((e) => e.clave_firma_id).filter((x): x is string => !!x))];
    const picoPlaca = this.requierePicoPlaca(propuestas) && r.ciudad_id ? { ciudadId: r.ciudad_id, tipo: r.tipo_vehiculo_declarado } : null;
    // El relato vive en `reportes`; se fusiona con la fila de `contexto_reporte` para que `leerContexto()` (el
    // único mapper tolerante) lo lea junto al contexto calculado. No crea una lectura accesoria nueva.
    const filaContexto = contexto.error || !contexto.data ? null : { ...contexto.data, descripcion_ciudadano: r.descripcion_ciudadano };
    const fechaCaptura = (leerContexto(filaContexto)?.instante ?? r.capturado_en ?? r.recibido_en) || r.recibido_en;

    const [sellos, soportes, etapas, hechos, claves, catalogo, datosPicoPlaca] = await Promise.all([
      this.sellos(id, idsEvidencia),
      this.soportes(filasClasificacion.filter((x) => x.fuente === 'neurocnt').map((x) => x.id)),
      vigente ? this.etapas(vigente.id) : Promise.resolve({ datos: [] as EtapaCorrida[], disponible: true }),
      this.hechos(
        filasNeurocnt.map((n) => n.id),
        filasClasificacion.filter((x) => x.fuente === 'neurocnt').map((x) => x.id),
      ),
      this.claves(idsClaves),
      this.catalogo(codigos),
      picoPlaca ? this.picoPlaca(picoPlaca.ciudadId, picoPlaca.tipo, fechaCaptura) : Promise.resolve(null),
    ]);

    const filaIntegridad = integridad.error ? null : (integridad.data?.[0] ?? null);
    const filaScore = score.error ? null : score.data;
    const ubicacion = r.latitud !== null && r.longitud !== null ? { lat: r.latitud, lon: r.longitud } : null;
    const neurocntVigente = filasNeurocnt[0] ?? null;

    return {
      reporte: {
        id: r.id,
        numeroExpediente: r.numero_expediente,
        estado: r.estado,
        estadoCambiadoEn: r.estado_cambiado_en,
        recibidoEn: r.recibido_en,
        capturadoEn: r.capturado_en,
        ciudad: r.ciudades?.nombre ?? null,
        ciudadId: r.ciudad_id,
        tipoDeclarado: r.tipo_vehiculo_declarado,
        origenCaptura: r.origen_captura,
        precisionGpsM: r.precision_gps_m,
        scoreVigenteId: r.score_vigente_id,
        duplicadoDe: r.duplicado_de,
        esPropio: r.autor_id === this.sesion.uid(),
        errorAnalisisRecurrente,
        tapX: r.tap_x,
        tapY: r.tap_y,
        metadatos: leerMetadatosCaptura(r.metadatos_captura),
      },
      originales: originalesFilas.map((o) => {
        const gps = coordenadasExif(o.exif_saneado);
        return {
          id: o.id,
          orden: o.orden,
          sha256: o.sha256_servidor,
          hashCoincide: o.hash_coincide,
          integridadVerificadaEn: o.integridad_verificada_en,
          hashCliente: o.hash_cliente,
          esPrincipal: o.es_principal,
          mime: o.mime,
          anchoPx: o.ancho_px,
          altoPx: o.alto_px,
          tamanoBytes: o.tamano_bytes,
          exif: leerExif(o.exif_saneado),
          distanciaExifM: gps && ubicacion ? Math.round(distanciaMetros(gps, ubicacion)) : null,
          c2paPresente: leerC2pa(o.c2pa),
        };
      }),
      derivadas: derivadas.map((d) => ({
        id: d.id,
        tipo: d.tipo,
        derivadaDe: d.derivada_de,
        ruta: d.ruta_storage,
        anchoPx: d.ancho_px,
        altoPx: d.alto_px,
      })),
      detecciones,
      vehiculos: vehiculosRes.filas.map((v) => {
        const comparacionVehiculo = leerComparacionVehiculo(v.comparacion_vehiculo);
        return {
          id: v.id,
          evidenciaId: v.evidencia_id,
          esObjetivo: v.es_objetivo,
          bbox: v.bbox,
          tipoVehiculo: v.tipo_vehiculo,
          placa: v.placa,
          placaLegible: v.placa_legible,
          placaConfianza: v.placa_confianza,
          intentoEstado: aEstadoIntento(v.intento_estado),
          colorObs: v.color_obs,
          marcaObs: v.marca_obs,
          claseObs: v.clase_obs,
          colorObsConf: v.color_obs_conf,
          marcaObsConf: v.marca_obs_conf,
          claseObsConf: v.clase_obs_conf,
          comparacionVehiculo,
          fuenteFicha: comparacionVehiculo?.fuente_ficha ?? null,
        };
      }),
      vehiculosConsultaFallida: vehiculosRes.consultaFallida,
      score: filaScore ? { id: filaScore.id, card: esScoreCardV3(filaScore.score_card) ? filaScore.score_card : null } : null,
      propuestas: propuestas.map((p) => ({ ...p, soportes: soportes.porClasificacion.get(p.id) ?? [] })),
      soportesDisponibles: soportes.disponible,
      custodia: filasCustodia.map((e) => ({
        secuencia: e.secuencia,
        accion: e.accion,
        actorTipo: e.actor_tipo,
        ocurridoEn: e.ocurrido_en,
        hash: e.hash,
        // La firma Ed25519 se lee de la base y la verifica el navegador con la clave de `claves_firma`.
        firmado: e.firma !== null && e.firma !== undefined,
        firma: e.firma ?? null,
        claveFirmaId: e.clave_firma_id,
        payload: e.payload && typeof e.payload === 'object' && !Array.isArray(e.payload) ? (e.payload as Record<string, unknown>) : {},
      })),
      auditoria: filasAuditoria.map((a) => this.aActividad(a)),
      totalAuditoria,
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
      contexto: contexto.error ? vacio(null) : { datos: leerContexto(filaContexto), disponible: true },
      traza:
        filasCorridas === null
          ? vacio(null)
          : {
              disponible: true,
              datos: {
                corridas: filasCorridas.map(
                  (a): CorridaAnalisis => ({
                    id: a.id,
                    version: a.version,
                    intento: a.intento,
                    maxIntentos: a.max_intentos,
                    estado: a.estado,
                    duracionMs: a.duracion_ms,
                    pipelineVersion: a.pipeline_version,
                    errorCodigo: a.error_codigo,
                    origenDato: a.origen_dato,
                    creadoEn: a.creado_en,
                    finalizadoEn: a.finalizado_en,
                  }),
                ),
                etapas: etapas.datos,
                neurocnt: neurocntVigente
                  ? ({
                      id: neurocntVigente.id,
                      estado: neurocntVigente.estado,
                      intento: neurocntVigente.intento,
                      errorCodigo: neurocntVigente.error_codigo,
                      capacidadesOmitidas: leerCapacidades(neurocntVigente.capacidades_omitidas),
                    } satisfies EjecucionNeuroCnt)
                  : null,
              },
            },
      hechos,
      catalogo,
      claves,
      picoPlaca: datosPicoPlaca,
      tieneClip: !clipRes.error && !!clipRes.data,
    };
  }

  /**
   * Historial completo de actividad operativa del reporte, página a página (200 registros), siempre en
   * `ocurrido_en DESC, id DESC` y solo con las cinco columnas permitidas. Propaga el error: la ventana
   * distingue «falló» de «sin actividad» y ofrece reintento en lugar de mostrar una lista vacía.
   */
  async actividadOperativa(reporteId: string, pagina = 0): Promise<PaginaActividadOperativa> {
    const desde = pagina * TAMANO_PAGINA_ACTIVIDAD;
    const { data, error, count } = await this.supabase.cliente
      .from('auditoria_log')
      .select(COLUMNAS_ACTIVIDAD, { count: 'exact' })
      .eq('reporte_id', reporteId)
      .order('ocurrido_en', { ascending: false })
      .order('id', { ascending: false })
      .range(desde, desde + TAMANO_PAGINA_ACTIVIDAD - 1);
    if (error) throw error;
    const filas = (data ?? []).map((a) => this.aActividad(a));
    return { filas, total: count ?? filas.length, pagina };
  }

  /** Fila de `auditoria_log` → vista de actividad del expediente (sin campos administrativos). */
  private aActividad(a: {
    readonly id: number;
    readonly accion: string;
    readonly actor_tipo: string;
    readonly ocurrido_en: string;
    readonly resultado: string;
  }): EventoAuditoriaVista {
    return { id: String(a.id), accion: a.accion, actorTipo: a.actor_tipo, ocurridoEn: a.ocurrido_en, resultado: a.resultado };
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

  /** ¿Hay que explicar pico y placa? Si alguien propone C.14 o el motor informó el dígito. */
  private requierePicoPlaca(propuestas: readonly PropuestaClasificacion[]): boolean {
    return propuestas.some((p) => (p.codigo === 'C.14' && p.fuente !== 'humano') || (p.motor?.digito ?? null) !== null);
  }

  /**
   * Filas de `vehiculos_reporte` del reporte con un reintento de consulta. Un fallo se distingue
   * de la ausencia real con `consultaFallida`: la pantalla no convierte el error en lista vacía
   * (CA §2.4; Inspector 7057). El reintento es solo de consulta, nunca de OCR.
   */
  private async vehiculos(id: string) {
    const consulta = () =>
      this.supabase.cliente.from('vehiculos_reporte').select(COLUMNAS_VEHICULOS).eq('reporte_id', id);
    let respuesta = await consulta();
    if (respuesta.error) respuesta = await consulta();
    return respuesta.error ? { filas: [], consultaFallida: true } : { filas: respuesta.data ?? [], consultaFallida: false };
  }

  private async sellos(reporteId: string, idsEvidencia: readonly string[]): Promise<SelloVista[]> {
    const c = this.supabase.cliente;
    const columnas = 'id, objetivo_tipo, proveedor, estado, solicitado_en, confirmado_en, hash_sellado';
    const [expediente, evidencias] = await Promise.all([
      c.from('sellos_tiempo').select(columnas).eq('objetivo_id', reporteId),
      idsEvidencia.length ? c.from('sellos_tiempo').select(columnas).in('objetivo_id', [...idsEvidencia]) : Promise.resolve({ data: [], error: null }),
    ]);
    return [...(expediente.error ? [] : (expediente.data ?? [])), ...(evidencias.error ? [] : (evidencias.data ?? []))].map((s) => ({
      id: s.id,
      objetivo: s.objetivo_tipo,
      proveedor: s.proveedor,
      estado: s.estado,
      solicitadoEn: s.solicitado_en,
      confirmadoEn: s.confirmado_en,
      hashSellado: s.hash_sellado,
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

  private async etapas(analisisId: string): Promise<Lectura<EtapaCorrida[]>> {
    const { data, error } = await this.supabase.cliente
      .from('analisis_etapas')
      .select('orden, etapa, estado, duracion_ms, motivo_omision, error')
      .eq('analisis_id', analisisId)
      .order('orden');
    if (error) return vacio([]);
    return {
      disponible: true,
      datos: (data ?? []).map((e) => ({
        orden: e.orden,
        etapa: e.etapa,
        estado: e.estado,
        duracionMs: e.duracion_ms,
        motivoOmision: e.motivo_omision,
        error: e.error ? e.error.slice(0, 200) : null,
      })),
    };
  }

  /** Hechos visuales de las ejecuciones NeuroCNT del reporte, con sus regiones y las clasificaciones que sustentan. */
  private async hechos(idsEjecucion: readonly string[], idsClasificacion: readonly string[]): Promise<Lectura<readonly HechoVisual[]>> {
    if (!idsEjecucion.length) return { datos: [], disponible: true };
    const c = this.supabase.cliente;
    const extracciones = await c.from('extracciones_visuales').select('id').in('ejecucion_id', [...idsEjecucion]);
    if (extracciones.error) return vacio([]);
    const idsExtraccion = (extracciones.data ?? []).map((e) => e.id);
    if (!idsExtraccion.length) return { datos: [], disponible: true };
    const [filas, enlaces] = await Promise.all([
      c
        .from('hechos_visuales')
        .select(
          'id, clave, valor_texto, valor_numero, valor_booleano, confianza, indeterminado, orden, hechos_evidencias(evidencia_id, descripcion, bbox_x, bbox_y, bbox_ancho, bbox_alto)',
        )
        .in('extraccion_id', idsExtraccion),
      idsClasificacion.length
        ? c.from('clasificacion_hechos').select('clasificacion_id, hecho_id').in('clasificacion_id', [...idsClasificacion])
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (filas.error) return vacio([]);
    return { datos: leerHechos((filas.data ?? []) as FilaHecho[], enlaces.error ? [] : (enlaces.data ?? [])), disponible: true };
  }

  private async claves(ids: readonly string[]): Promise<ClaveFirmaVista[]> {
    if (!ids.length) return [];
    const { data, error } = await this.supabase.cliente
      .from('claves_firma')
      .select('id, nombre, algoritmo, clave_publica, huella, vigente_desde, vigente_hasta')
      .in('id', [...ids]);
    if (error) return [];
    return (data ?? []).map((k) => ({
      id: k.id,
      nombre: k.nombre,
      algoritmo: k.algoritmo,
      clavePublica: k.clave_publica,
      huella: k.huella,
      vigenteDesde: k.vigente_desde,
      vigenteHasta: k.vigente_hasta,
    }));
  }

  /** Ficha oficial (catálogo público) de los códigos propuestos o confirmados, con el valor del año vigente. */
  private async catalogo(codigos: readonly string[]): Promise<Lectura<Readonly<Record<string, InfraccionCatalogo>>>> {
    if (!codigos.length) return { datos: {}, disponible: true };
    const c = this.supabase.cliente;
    const [infracciones, literales, valores, parametros] = await Promise.all([
      c
        .from('infracciones')
        .select('codigo, descripcion, articulo_cnt, categoria, cuantia_smldv, inmoviliza, fuente_normativa, verificado')
        .in('codigo', [...codigos]),
      c.from('infraccion_literales').select('codigo_infraccion, literal, descripcion, verificado').in('codigo_infraccion', [...codigos]),
      c
        .from('valores_comparendo')
        .select('codigo_infraccion, anio, valor_teorico, valor_medios_electronicos, valor_descuento_50, valor_descuento_25, fuente_normativa, verificado')
        .in('codigo_infraccion', [...codigos]),
      c.from('parametros_anuales').select('anio, smmlv, valor_smldv, decreto, fuente_url, vigente_desde'),
    ]);
    if (infracciones.error) return vacio({});
    const parametro = parametros.error ? null : seleccionarParametroVigente((parametros.data ?? []) as ParametroAnual[], new Date());
    const filasValores = (valores.error ? [] : (valores.data ?? [])) as ValorComparendo[];
    const datos: Record<string, InfraccionCatalogo> = {};
    for (const i of infracciones.data ?? []) {
      const cuantia = typeof i.cuantia_smldv === 'number' ? i.cuantia_smldv : Number(i.cuantia_smldv ?? NaN);
      datos[i.codigo] = {
        codigo: i.codigo,
        descripcion: i.descripcion,
        articuloCnt: i.articulo_cnt ?? null,
        categoria: i.categoria ?? null,
        cuantiaSmldv: Number.isFinite(cuantia) ? cuantia : null,
        inmoviliza: typeof i.inmoviliza === 'boolean' ? i.inmoviliza : null,
        fuenteNormativa: i.fuente_normativa ?? null,
        verificado: i.verificado === true,
        literales: (literales.error ? [] : (literales.data ?? []))
          .filter((l) => l.codigo_infraccion === i.codigo)
          .map((l) => ({ literal: l.literal, descripcion: l.descripcion, verificado: l.verificado === true }))
          .sort((a, b) => a.literal.localeCompare(b.literal)),
        valor: Number.isFinite(cuantia) ? valorDeInfraccion({ codigo: i.codigo, cuantia_smldv: cuantia }, filasValores, parametro) : null,
      };
    }
    return { datos, disponible: true };
  }

  /** Reglas de la ciudad y el tipo, y los días no hábiles de la semana de la captura (para la vista semanal). */
  private async picoPlaca(ciudadId: string, tipoDeclarado: TipoVehiculo | null, instante: string): Promise<DatosPicoPlaca | null> {
    const c = this.supabase.cliente;
    const tipo = tipoDeclarado ?? 'carro';
    const fecha = fechaBogota(instante);
    const desde = new Date(`${fecha}T00:00:00Z`);
    desde.setUTCDate(desde.getUTCDate() - 7);
    const hasta = new Date(`${fecha}T00:00:00Z`);
    hasta.setUTCDate(hasta.getUTCDate() + 7);
    const [reglas, dias] = await Promise.all([
      c
        .from('reglas_pico_placa')
        .select(
          'ciudad_id, tipo_vehiculo, vigente_desde, vigente_hasta, dia_semana, posicion_digito, digitos, hora_inicio, hora_fin, aplica_dias_no_habiles, exenciones, fuente_normativa, verificado, aplica',
        )
        .eq('ciudad_id', ciudadId)
        .eq('tipo_vehiculo', tipo),
      c
        .from('dias_no_habiles')
        .select('fecha, ciudad_id, descripcion, fuente_normativa, verificado')
        .gte('fecha', desde.toISOString().slice(0, 10))
        .lte('fecha', hasta.toISOString().slice(0, 10)),
    ]);
    if (reglas.error) return null;
    return {
      ciudadId,
      tipo,
      tipoDeclarado: tipoDeclarado !== null,
      reglas: (reglas.data ?? []) as ReglaPicoPlaca[],
      diasNoHabiles: (dias.error ? [] : (dias.data ?? [])) as DiaNoHabil[],
    };
  }
}
