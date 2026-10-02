import { Injectable, inject } from '@angular/core';
import type { Json } from '@contratos/generated/database.types';
import type { IntegracionDemoV1 } from '@contratos/generated/ts/integracion_demo.v1';

import { CABECERA_VALIDADOR, ClienteIntegracionBrowser, codigoDeError, leerSaludMcp, type SaludMcp } from '../../../compartido/clientes/integracion-cliente';
import { fetchConLimite } from '../../../compartido/clientes/red';
import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { environment } from '../../../../environments/environment';
import { resolverDato, resolverRespuesta } from '../admin.logica';
import { SELECT_AUDITORIA, TAMANO_PAGINA_AUDITORIA_INTEGRACION, rangoIso, type ResultadoAuditoria } from '../admin/auditoria.logica';
import { clasificarSalud, type EstadoSalud, type ModoDemo, type OpcionOcultable } from './integracion.logica';
import {
  leerConteos,
  leerEstadisticas,
  leerHistorial,
  leerPagina,
  leerResultadoEnvio,
  leerResultadoLote,
  parametrosListado,
  type ConteosEnvios,
  type EstadisticasEnvios,
  type HistorialItem,
  type PaginaEnvios,
  type ResultadoEnvio,
  type ResultadoLote,
} from './envios.logica';

/** Solo las acciones de integración: `integracion.*` (espejo REST) y `mcp.*` (servidor MCP). */
export const FILTRO_ACCIONES_INTEGRACION = 'accion.like.integracion.%,accion.like.mcp.%';

/** Clave de `configuraciones` que guarda el modo demo (DA-53, lote 87). */
export const CLAVE_MODO_DEMO = 'integracion_demo';

export interface FiltroAuditoriaIntegracion {
  /** `AAAA-MM-DD` en fecha de Bogotá, ambos inclusive. */
  readonly desde: string;
  readonly hasta: string;
  readonly clienteId: string | '';
  readonly resultado: ResultadoAuditoria | '';
}

export interface FilaAuditoriaIntegracion {
  readonly id: number;
  readonly ocurridoEn: string;
  readonly accion: string;
  readonly clienteIntegracionId: string | null;
  readonly objetoTipo: string | null;
  readonly reporteId: string | null;
  readonly resultado: ResultadoAuditoria;
  readonly duracionMs: number | null;
}

export interface ServicioSalud {
  readonly nombre: 'api' | 'mcp';
  readonly url: string;
  readonly estado: EstadoSalud;
  readonly latenciaMs: number;
  readonly httpEstado: number | null;
  /** Solo el MCP: el estado que declara `/salud` (el servidor no publica versiones ni transporte). */
  readonly detalle: SaludMcp | null;
}

export interface UltimaLlamada {
  readonly ocurridoEn: string;
  readonly accion: string;
  readonly resultado: ResultadoAuditoria;
  readonly duracionMs: number | null;
}

export interface SaludIntegracion {
  readonly api: ServicioSalud;
  readonly mcp: ServicioSalud;
  readonly ultimaLlamada: UltimaLlamada | null;
  readonly medidaEn: string;
}

export interface EventoCustodia {
  readonly secuencia: number;
  readonly accion: string;
  readonly actorTipo: string;
  readonly ocurridoEn: string;
  readonly hash: string;
}

/** `cliente_integracion_id` se selecciona aparte: identifica al sistema externo, no a una persona (E6). */
const SELECT_AUDITORIA_INTEGRACION = `${SELECT_AUDITORIA}, cliente_integracion_id` as const;

const TIEMPO_SALUD_MS = 4000;

/** `fetch` de la consola de avisos con el límite de tiempo común (`red.ts`); lee `globalThis.fetch` en cada llamada. */
const pedirConLimite = fetchConLimite(() => globalThis.fetch);

/**
 * Datos de la consola de integración con la sesión del backoffice: salud de la API y del servidor MCP,
 * auditoría de las llamadas de integración, modo demo y eventos de custodia.
 *
 * Privacidad (E6): la auditoría nunca pide ni filtra por `ip`, `user_agent`, `actor_id` ni `detalle` (`authenticated`
 * solo puede leer las demás columnas). Qué filas ve cada rol lo decide la RLS: el validador, las llamadas de
 * integración ligadas a expedientes (con `reporte_id`); la administración, todas.
 *
 * Las llamadas a las herramientas NO pasan por aquí: las hace `ClienteIntegracionBrowser` con la api key que
 * vive en un `signal` de la pestaña del playground.
 */
@Injectable({ providedIn: 'root' })
export class IntegracionService {
  private readonly supabase = inject(SupabaseService);

  /** Cliente de las seis herramientas por MCP o por REST, con las URL del entorno. */
  readonly cliente = new ClienteIntegracionBrowser({ apiUrl: environment.apiUrl, mcpUrl: environment.mcpUrl });

  readonly apiUrl = environment.apiUrl;
  readonly mcpUrl = environment.mcpUrl;

  /** JWT de la sesión actual: viaja como validador humano en `aprobar`/`rechazar` y nunca se guarda. */
  async jwtValidador(): Promise<string | null> {
    const { data } = await this.supabase.cliente.auth.getSession();
    return data.session?.access_token ?? null;
  }

  async salud(): Promise<SaludIntegracion> {
    const [api, mcp, ultimaLlamada] = await Promise.all([this.saludApi(), this.saludMcp(), this.ultimaLlamada()]);
    return { api, mcp, ultimaLlamada, medidaEn: new Date().toISOString() };
  }

  private async saludApi(): Promise<ServicioSalud> {
    return sondearServicio({ nombre: 'api', base: this.apiUrl, ruta: '/v1/salud' });
  }

  private async saludMcp(): Promise<ServicioSalud> {
    return sondearServicio({ nombre: 'mcp', base: this.mcpUrl, ruta: '/salud' });
  }

  /** Última fila de auditoría de integración que la sesión puede ver; `null` si no hay ninguna. */
  async ultimaLlamada(): Promise<UltimaLlamada | null> {
    const data = await resolverRespuesta(
      this.supabase.cliente
        .from('auditoria_log')
        .select('ocurrido_en, accion, resultado, duracion_ms')
        .or(FILTRO_ACCIONES_INTEGRACION)
        .order('ocurrido_en', { ascending: false })
        .order('id', { ascending: false })
        .limit(1),
    ).catch(() => null);
    const fila = data?.[0];
    return fila ? { ocurridoEn: fila.ocurrido_en, accion: fila.accion, resultado: fila.resultado, duracionMs: fila.duracion_ms } : null;
  }

  /**
   * Página de auditoría de integración. Solo columnas que `authenticated` puede leer de `auditoria_log` (nunca `ip`,
   * `user_agent`, `actor_id` ni `detalle`, tampoco como filtro): qué filas ve cada rol lo decide la RLS (el validador,
   * las llamadas ligadas a expedientes, las mismas de la actividad del expediente; la administración, todas).
   */
  async auditoriaIntegracion(filtro: FiltroAuditoriaIntegracion, pagina = 0): Promise<{ filas: FilaAuditoriaIntegracion[]; hayMas: boolean }> {
    const desde = pagina * TAMANO_PAGINA_AUDITORIA_INTEGRACION;
    const rango = rangoIso(filtro.desde, filtro.hasta);
    let consulta = this.supabase.cliente
      .from('auditoria_log')
      .select(SELECT_AUDITORIA_INTEGRACION)
      .or(FILTRO_ACCIONES_INTEGRACION)
      .gte('ocurrido_en', rango.desdeIso)
      .lt('ocurrido_en', rango.hastaIso);
    if (filtro.clienteId) consulta = consulta.eq('cliente_integracion_id', filtro.clienteId);
    if (filtro.resultado) consulta = consulta.eq('resultado', filtro.resultado);
    const data = await resolverRespuesta(
      consulta
        .order('ocurrido_en', { ascending: false })
        .order('id', { ascending: false })
        .range(desde, desde + TAMANO_PAGINA_AUDITORIA_INTEGRACION),
    );
    const filas = (data ?? []).map((f) => ({
      id: f.id,
      ocurridoEn: f.ocurrido_en,
      accion: f.accion,
      clienteIntegracionId: f.cliente_integracion_id,
      objetoTipo: f.objeto_tipo,
      reporteId: f.reporte_id,
      resultado: f.resultado,
      duracionMs: f.duracion_ms,
    }));
    return { filas: filas.slice(0, TAMANO_PAGINA_AUDITORIA_INTEGRACION), hayMas: filas.length > TAMANO_PAGINA_AUDITORIA_INTEGRACION };
  }

  /** Modo demo vigente (DA-53); `null` cuando la clave no tiene versión vigente o la sesión no puede leerla. */
  async modoDemo(): Promise<ModoDemo | null> {
    const data = await resolverRespuesta(
      this.supabase.cliente
        .from('configuraciones')
        .select('valor, version, vigente_desde')
        .eq('clave', CLAVE_MODO_DEMO)
        .is('vigente_hasta', null)
        .order('version', { ascending: false })
        .limit(1),
    ).catch(() => null);
    const valor = data?.[0]?.valor;
    return leerModoDemo(valor);
  }

  /** Publica el modo demo con la RPC auditada; solo administrador (DA-17). */
  publicarModoDemo(valor: IntegracionDemoV1, descripcion?: string): Promise<string> {
    const limpia = descripcion?.trim();
    return resolverDato(
      this.supabase.cliente.rpc('publicar_configuracion', {
        p_clave: CLAVE_MODO_DEMO,
        p_valor: valor as unknown as Json,
        ...(limpia ? { p_descripcion: limpia } : {}),
      }),
    );
  }

  /** `id` del reporte de un expediente, para enlazar la línea de tiempo con su cadena de custodia. */
  async reporteDeExpediente(numeroExpediente: string): Promise<string | null> {
    const data = await resolverRespuesta(
      this.supabase.cliente.from('reportes').select('id').eq('numero_expediente', numeroExpediente).limit(1),
    ).catch(() => null);
    return data?.[0]?.id ?? null;
  }

  /** Últimos eventos de la cadena de custodia de un reporte (sin datos personales). */
  async custodiaDe(reporteId: string, limite = 5): Promise<EventoCustodia[]> {
    const data = await resolverRespuesta(
      this.supabase.cliente
        .from('custodia_eventos')
        .select('secuencia, accion, actor_tipo, ocurrido_en, hash')
        .eq('reporte_id', reporteId)
        .order('secuencia', { ascending: false })
        .limit(limite),
    ).catch(() => null);
    return (data ?? []).map((e) => ({ secuencia: e.secuencia, accion: e.accion, actorTipo: e.actor_tipo, ocurridoEn: e.ocurrido_en, hash: e.hash }));
  }

  /**
   * Avisos salientes (CA-webhook-saliente-ssdd) por el espejo REST, con la api key de la pestaña y el JWT del
   * validador de la sesión. La api key nunca se persiste: llega por parámetro desde `ClaveApiService`.
   */
  async listarAvisos(
    apiKey: string,
    jwtValidador: string | null,
    opciones: { readonly resultado?: string | null; readonly destino?: string | null; readonly cursor?: string | null } = {},
  ): Promise<PaginaEnvios> {
    const parametros = parametrosListado(opciones);
    const dato = await this.pedirAvisos(`${this.apiUrl}/v1/integracion/avisos?${parametros.toString()}`, apiKey, jwtValidador);
    return leerPagina(dato);
  }

  /** Conteos globales `{enviados, no_enviados, pendientes}`; la RLS de la base sigue siendo la barrera. */
  async conteosAvisos(apiKey: string, jwtValidador: string | null): Promise<ConteosEnvios> {
    const dato = await this.pedirAvisos(`${this.apiUrl}/v1/integracion/avisos/conteos`, apiKey, jwtValidador);
    return leerConteos(dato);
  }

  /** Envío manual individual de un aviso `pendiente`. */
  async enviarAviso(apiKey: string, jwtValidador: string | null, avisoId: string): Promise<ResultadoEnvio> {
    const dato = await this.pedirAvisos(
      `${this.apiUrl}/v1/integracion/avisos/${encodeURIComponent(avisoId)}/enviar`,
      apiKey,
      jwtValidador,
      { metodo: 'POST', cuerpo: {} },
    );
    const resultado = leerResultadoEnvio(dato);
    if (!resultado) throw new Error('contrato_invalido');
    return resultado;
  }

  /** Reintento manual recuperable de un aviso fallido. */
  async reintentarAviso(apiKey: string, jwtValidador: string | null, avisoId: string): Promise<ResultadoEnvio> {
    const dato = await this.pedirAvisos(
      `${this.apiUrl}/v1/integracion/avisos/${encodeURIComponent(avisoId)}/reintentar`,
      apiKey,
      jwtValidador,
      { metodo: 'POST', cuerpo: {} },
    );
    const resultado = leerResultadoEnvio(dato);
    if (!resultado) throw new Error('contrato_invalido');
    return resultado;
  }

  /** Envío masivo confirmado; el backend exige `confirmado:true` y devuelve el resultado por aviso. */
  async enviarMasivo(apiKey: string, jwtValidador: string | null, avisoIds: readonly string[]): Promise<ResultadoLote> {
    const dato = await this.pedirAvisos(`${this.apiUrl}/v1/integracion/avisos/enviar`, apiKey, jwtValidador, {
      metodo: 'POST',
      cuerpo: { aviso_ids: avisoIds, confirmado: true },
    });
    return leerResultadoLote(dato);
  }

  /** Historial automático + manual de un aviso, distinguido por origen. */
  async historialAviso(apiKey: string, jwtValidador: string | null, avisoId: string): Promise<HistorialItem[]> {
    const dato = await this.pedirAvisos(
      `${this.apiUrl}/v1/integracion/avisos/${encodeURIComponent(avisoId)}/historial`,
      apiKey,
      jwtValidador,
    );
    return leerHistorial(dato);
  }

  /** Estadísticas operativas del período elegido; `desde`/`hasta` son obligatorios en la API. */
  async estadisticasAvisos(
    apiKey: string,
    jwtValidador: string | null,
    desde: string,
    hasta: string,
  ): Promise<EstadisticasEnvios> {
    const parametros = new URLSearchParams({ desde, hasta });
    const dato = await this.pedirAvisos(
      `${this.apiUrl}/v1/integracion/avisos/estadisticas?${parametros.toString()}`,
      apiKey,
      jwtValidador,
    );
    return leerEstadisticas(dato);
  }

  private async pedirAvisos(
    url: string,
    apiKey: string,
    jwtValidador: string | null,
    opciones: { readonly metodo?: string; readonly cuerpo?: unknown } = {},
  ): Promise<unknown> {
    if (!this.apiUrl) throw new Error('transporte_sin_configurar');
    const cabeceras: Record<string, string> = { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' };
    if (jwtValidador) cabeceras[CABECERA_VALIDADOR] = `Bearer ${jwtValidador}`;
    const cuerpo = opciones.cuerpo === undefined ? undefined : JSON.stringify(opciones.cuerpo);
    if (cuerpo !== undefined) cabeceras['Content-Type'] = 'application/json';
    let respuesta: Response;
    try {
      // Con límite de tiempo (`fetchConLimite`): una API colgada no deja la consola esperando para siempre.
      respuesta = await pedirConLimite(url, {
        method: opciones.metodo ?? 'GET',
        headers: cabeceras,
        body: cuerpo,
        credentials: 'omit',
        cache: 'no-store',
      });
    } catch (e) {
      throw new Error(e instanceof DOMException && e.name === 'TimeoutError' ? 'transporte_tiempo_agotado' : 'transporte_no_disponible');
    }
    const respuestaCuerpo: unknown = await respuesta.json().catch(() => null);
    if (!respuesta.ok) throw new Error(codigoDeError(respuestaCuerpo, respuesta.status));
    return respuestaCuerpo;
  }
}

export interface OpcionesSondeo {
  readonly nombre: 'api' | 'mcp';
  /** Origen base; vacío = el servicio no está configurado en este despliegue. */
  readonly base: string;
  readonly ruta: string;
  readonly peticion?: typeof fetch;
  readonly ahora?: () => number;
}

/**
 * `GET <base><ruta>` sin autenticación: mide la latencia y lee el `estado` que el servicio declara. Sin base no
 * se llama a nadie. Un fallo de red es `caido`, no una excepción: la consola sigue viva.
 */
export async function sondearServicio({ nombre, base, ruta, peticion = fetch, ahora = () => Date.now() }: OpcionesSondeo): Promise<ServicioSalud> {
  if (!base) return { nombre, url: '', estado: 'sin_configurar', latenciaMs: 0, httpEstado: null, detalle: null };
  const url = `${base.replace(/\/+$/, '')}${ruta}`;
  const inicio = ahora();
  const control = new AbortController();
  const temporizador = setTimeout(() => control.abort(), TIEMPO_SALUD_MS);
  try {
    const respuesta = await peticion(url, { headers: { Accept: 'application/json' }, signal: control.signal, credentials: 'omit', cache: 'no-store' });
    const latenciaMs = Math.max(0, ahora() - inicio);
    const cuerpo: unknown = await respuesta.json().catch(() => null);
    const declarado = (cuerpo as { estado?: unknown } | null)?.estado;
    return {
      nombre,
      url,
      estado: clasificarSalud({ configurado: true, respondio: respuesta.ok, latenciaMs, estadoDeclarado: typeof declarado === 'string' ? declarado : undefined }),
      latenciaMs,
      httpEstado: respuesta.status,
      detalle: nombre === 'mcp' ? leerSaludMcp(cuerpo) : null,
    };
  } catch {
    return { nombre, url, estado: 'caido', latenciaMs: Math.max(0, ahora() - inicio), httpEstado: null, detalle: null };
  } finally {
    clearTimeout(temporizador);
  }
}

/** Lee el valor de `integracion_demo` tratándolo como dato: cualquier cosa rara deja el modo demo apagado. */
export function leerModoDemo(valor: unknown): ModoDemo | null {
  if (typeof valor !== 'object' || valor === null || Array.isArray(valor)) return null;
  const v = valor as Record<string, unknown>;
  const cadena = (clave: string): string | null => (typeof v[clave] === 'string' && v[clave] ? (v[clave] as string) : null);
  const ocultables: readonly OpcionOcultable[] = ['rotar_clave', 'desactivar_cliente', 'rechazar', 'playground_libre'];
  const ocultar = Array.isArray(v['ocultar'])
    ? (v['ocultar'] as unknown[]).filter((o): o is OpcionOcultable => typeof o === 'string' && (ocultables as readonly string[]).includes(o))
    : [];
  return { activo: v['activo'] === true, clienteDemo: cadena('cliente_demo'), expedienteDemo: cadena('expediente_demo'), ocultar };
}
