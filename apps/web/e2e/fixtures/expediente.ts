import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { Page } from '@playwright/test';
import sharp from 'sharp';

import { scoreCardSintetica } from '../../src/app/compartido/ui/score-card.fixtures';

/**
 * Expediente sintético de `/backoffice/:id` con PostgREST y Storage interceptados: la sesión del validador es un JWT
 * sintético que nunca llega a Supabase, toda lectura se responde con fixtures, cualquier escritura se aborta y se registra
 * (la retroalimentación se responde y se registra sin escribir), y cada descarga de una redactada llega después de su
 * registro de acceso. Lo usan `expediente.spec.ts` (suite de desarrollo) y `produccion.spec.ts` (medición del pliegue en
 * el build de producción). La URL de Supabase sale de `apps/web/.env` o del entorno (`PUBLIC_SUPABASE_URL`).
 */

export function leerEnv(ruta: string): Record<string, string> {
  if (!existsSync(ruta)) return {};
  const valores: Record<string, string> = {};
  for (const linea of readFileSync(ruta, 'utf8').split(/\r?\n/)) {
    const limpia = linea.trim();
    const igual = limpia.indexOf('=');
    if (!limpia || limpia.startsWith('#') || igual < 1) continue;
    valores[limpia.slice(0, igual).trim()] = limpia.slice(igual + 1).trim().replace(/^['"]|['"]$/g, '');
  }
  return valores;
}

export const web = leerEnv(resolve(process.cwd(), '.env'));
export const URL_SUPABASE = web['PUBLIC_SUPABASE_URL'] || process.env['PUBLIC_SUPABASE_URL'] || '';
export const configurado = Boolean(URL_SUPABASE && (web['PUBLIC_SUPABASE_ANON_KEY'] || process.env['PUBLIC_SUPABASE_ANON_KEY']));

// ── Identificadores y datos sintéticos ────────────────────────────────────────────────────
export const VALIDADOR = '0e2e0000-0000-4000-8000-0000000000b1';
export const AUTOR = '0e2e0000-0000-4000-8000-0000000000c1';
export const REPORTE = '0e2e0000-0000-4000-8000-0000000000d1';
export const SCORE = '0e2e0000-0000-4000-8000-0000000000e1';
export const ORIGINAL_1 = '0e2e0000-0000-4000-8000-000000000101';
export const ORIGINAL_2 = '0e2e0000-0000-4000-8000-000000000102';
export const REDACTADA_1 = '0e2e0000-0000-4000-8000-000000000201';
export const REDACTADA_2 = '0e2e0000-0000-4000-8000-000000000202';
export const RUTA_REDACTADA_1 = `${REPORTE}/${REDACTADA_1}.jpg`;
export const RUTA_REDACTADA_2 = `${REPORTE}/${REDACTADA_2}.jpg`;
export const EXPEDIENTE = 'QTP-2026-000342';
export const CARD = scoreCardSintetica([ORIGINAL_1, ORIGINAL_2], [80, 74]);

export const b64url = (valor: unknown) => Buffer.from(JSON.stringify(valor)).toString('base64url');

/** Sesión con la forma que persiste supabase-js; el token es sintético y su firma no es válida. */
export function sesionSintetica() {
  const ahora = Math.floor(Date.now() / 1000);
  const correo = 'validador.sintetico@example.test';
  const token = [
    b64url({ alg: 'HS256', typ: 'JWT' }),
    b64url({ sub: VALIDADOR, role: 'authenticated', aud: 'authenticated', is_anonymous: false, email: correo, iat: ahora, exp: ahora + 3600 }),
    Buffer.from('firma-sintetica').toString('base64url'),
  ].join('.');
  const user = {
    id: VALIDADOR,
    aud: 'authenticated',
    role: 'authenticated',
    email: correo,
    is_anonymous: false,
    app_metadata: { provider: 'email' },
    user_metadata: {},
    created_at: '2026-09-01T00:00:00Z',
  };
  return { access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: ahora + 3600, refresh_token: 'refresco-sintetico', user };
}

export const hash = (c: string) => c.repeat(64);

/** Respuestas de PostgREST por recurso (lo que devolvería la base con la RLS del validador). */
export const RESPUESTAS: Readonly<Record<string, unknown[]>> = {
  perfiles: [{ rol: 'validador' }],
  reportes: [
    {
      id: REPORTE,
      autor_id: AUTOR,
      numero_expediente: EXPEDIENTE,
      estado: 'en_revision',
      estado_cambiado_en: '2026-09-14T15:05:00Z',
      recibido_en: '2026-09-14T15:00:00Z',
      capturado_en: '2026-09-14T14:59:30Z',
      tipo_vehiculo_declarado: 'carro',
      origen_captura: 'live',
      precision_gps_m: 12,
      score_vigente_id: SCORE,
      duplicado_de: null,
      ciudades: { nombre: 'Medellín' },
    },
  ],
  evidencias: [
    { id: ORIGINAL_1, tipo: 'original', orden: 1, derivada_de: null, ruta_storage: `${AUTOR}/${REPORTE}/${ORIGINAL_1}.jpg`, sha256_servidor: hash('a'), hash_coincide: true, integridad_verificada_en: '2026-09-14T15:00:05Z', detecciones: null },
    { id: ORIGINAL_2, tipo: 'original', orden: 2, derivada_de: null, ruta_storage: `${AUTOR}/${REPORTE}/${ORIGINAL_2}.jpg`, sha256_servidor: hash('b'), hash_coincide: true, integridad_verificada_en: '2026-09-14T15:00:06Z', detecciones: null },
    { id: REDACTADA_1, tipo: 'redactada', orden: 1, derivada_de: ORIGINAL_1, ruta_storage: RUTA_REDACTADA_1, sha256_servidor: hash('c'), hash_coincide: null, integridad_verificada_en: null, detecciones: [{ clase: 'persona', bbox: [0.05, 0.1, 0.12, 0.35], confianza: 0.71 }] },
    { id: REDACTADA_2, tipo: 'redactada', orden: 2, derivada_de: ORIGINAL_2, ruta_storage: RUTA_REDACTADA_2, sha256_servidor: hash('d'), hash_coincide: null, integridad_verificada_en: null, detecciones: [] },
  ],
  vehiculos_reporte: [
    { id: '0e2e0000-0000-4000-8000-000000000301', evidencia_id: ORIGINAL_1, es_objetivo: true, bbox: [0.3, 0.35, 0.4, 0.3], tipo_vehiculo: 'carro', placa: 'QXT127', placa_legible: true, placa_confianza: 0.93, intento_estado: 'obtenida', consulta_fallida: false },
    { id: '0e2e0000-0000-4000-8000-000000000302', evidencia_id: ORIGINAL_2, es_objetivo: true, bbox: [0.28, 0.4, 0.42, 0.28], tipo_vehiculo: 'carro', placa: null, placa_legible: true, placa_confianza: null, intento_estado: 'sin_resultado', consulta_fallida: false },
  ],
  clasificaciones: [
    {
      id: '0e2e0000-0000-4000-8000-000000000401',
      fuente: 'vlm',
      codigo_infraccion: 'C.02',
      literal: null,
      confianza: 0.81,
      razonamiento: 'Carro detenido sobre el andén peatonal (sintético).',
      esquema_valido: true,
      guardrails: { texto_en_imagen: true },
      detalle: {},
      creado_en: '2026-09-14T15:04:00Z',
    },
    {
      id: '0e2e0000-0000-4000-8000-000000000402',
      fuente: 'motor_reglas',
      codigo_infraccion: 'C.02',
      literal: null,
      confianza: 1,
      razonamiento: 'Regla de estacionamiento prohibido (sintético).',
      esquema_valido: true,
      guardrails: {},
      detalle: { regla_verificada: false, aplica: true, motivo: 'aplica' },
      creado_en: '2026-09-14T15:04:01Z',
    },
  ],
  custodia_eventos: [
    { secuencia: 1, accion: 'reporte_creado', actor_tipo: 'ciudadano', ocurrido_en: '2026-09-14T15:00:00Z', hash: hash('1'), firma: null, clave_firma_id: null, payload: { origen_captura: 'live', ciudad_id: '05001' } },
    { secuencia: 2, accion: 'evidencia_recibida', actor_tipo: 'sistema', ocurrido_en: '2026-09-14T15:00:05Z', hash: hash('2'), firma: null, clave_firma_id: null, payload: {} },
    { secuencia: 3, accion: 'score_calculado', actor_tipo: 'ia', ocurrido_en: '2026-09-14T15:03:00Z', hash: hash('3'), firma: null, clave_firma_id: null, payload: {} },
    { secuencia: 4, accion: 'estado_cambiado', actor_tipo: 'sistema', ocurrido_en: '2026-09-14T15:05:00Z', hash: hash('4'), firma: null, clave_firma_id: null, payload: {} },
  ],
  auditoria_log: [],
  'rpc/verificar_cadena': [{ integra: true, eventos: 4, primera_ruptura: null, hash_cabeza: hash('4') }],
  decisiones: [],
  scores: [{ id: SCORE, score_card: CARD }],
  sellos_tiempo: [],
  infracciones: [{ codigo: 'C.02', descripcion: 'Estacionar en sitios prohibidos (sintético)', verificado: true }],
  infraccion_literales: [],
  // Secciones del expediente rediseñado (T14): ficha oficial, trazabilidad y contexto.
  valores_comparendo: [{ codigo_infraccion: 'C.02', anio: 2026, valor_teorico: 875452.5, valor_medios_electronicos: null, valor_descuento_50: null, valor_descuento_25: null, fuente_normativa: 'Sintética', verificado: false }],
  parametros_anuales: [{ anio: 2026, smmlv: 1750905, valor_smldv: 58363.5, decreto: 'Decreto sintético', fuente_url: null, vigente_desde: '2026-01-01' }],
  analisis: [{ id: '0e2e0000-0000-4000-8000-000000000601', version: 1, intento: 1, max_intentos: 3, estado: 'completado', duracion_ms: 7303, pipeline_version: 'v10', error_codigo: null, origen_dato: 'real', creado_en: '2026-09-14T15:00:01Z', finalizado_en: '2026-09-14T15:00:09Z' }],
  analisis_etapas: [
    { orden: 1, etapa: 'integridad', estado: 'ok', duracion_ms: 12, motivo_omision: null, error: null },
    { orden: 2, etapa: 'splicing', estado: 'omitida', duracion_ms: 0, motivo_omision: 'sin_sospecha_previa', error: null },
  ],
  contexto_reporte: [{ direccion_aproximada: 'Carrera sintética 1', barrio: 'Barrio sintético', comuna: 'Comuna sintética', hora_local: '09:59:30', instante_objetivo: '2026-09-14T14:59:30Z', es_dia_habil: true, es_festivo: false, posicion_sol: 'dia', elevacion_solar_deg: 40, clima: { weather_code: 2, cloud_cover: 20, precipitation: 0 }, osm_tags: { highway: 'tertiary' }, fuentes: [{ nombre: 'solar', estado: 'real' }], origen_dato: 'real' }],
  neurocnt_ejecuciones: [],
  claves_firma: [],
};

export interface Registro {
  /** Orden real de `rpc:<evidencia_id>` y `storage:<ruta>` (registro de acceso y descarga). */
  readonly accesos: string[];
  readonly escrituras: string[];
  readonly storageNoPermitido: string[];
  readonly authRed: string[];
  readonly sinFixture: string[];
  /** Cuerpos de `rpc/registrar_retroalimentacion` (escrituras interceptadas: nunca llegan a una base). */
  readonly retro: unknown[];
}

/** Overrides opcionales de los fixtures para los escenarios parametrizados. */
export interface OpcionesIntercepcion {
  /** Filas sintéticas de `auditoria_log` (201 en el escenario de paginación); por defecto, ninguna. */
  readonly auditoria?: unknown[];
  /** Filas sintéticas de `reportes` (para los estados de decisión); por defecto, las de `RESPUESTAS`. */
  readonly reportes?: readonly unknown[];
  /** Recursos que responden 500 (p. ej. `vehiculos_reporte` para la consulta fallida). */
  readonly fallar?: readonly string[];
  /**
   * Vista guardada en `qtpillo.backoffice.vista-expediente` antes de cargar: `detallada` (por defecto, todos los
   * apartados abiertos, como las pruebas de contenido necesitan), `simplificada`, o `null` para no sembrar nada y
   * probar el valor por defecto.
   */
  readonly vista?: 'detallada' | 'simplificada' | null;
  /** Items de `rpc/retroalimentaciones_reporte` (retroalimentacion_expediente.v1); por defecto, ninguno. */
  readonly retroalimentacion?: readonly unknown[];
}

/** Clave de la vista del expediente en localStorage (vista-expediente.service.ts). */
export const CLAVE_VISTA_EXPEDIENTE = 'qtpillo.backoffice.vista-expediente';

/** RPC de lectura que el expediente puede llamar con POST: no son escrituras. */
export const RPC_LECTURA = new Set(['rpc/verificar_cadena', 'rpc/retroalimentaciones_reporte', 'rpc/casos_parecidos']);

/** Respuesta suprimida de casos_parecidos.v1: sin casos suficientes no se muestra referencia. */
export const CASOS_PARECIDOS_SUPRIMIDA = {
  version: 1, origen: 'real', k: 5, suprimido: true, motivo_supresion: 'casos_insuficientes', nivel: null, firma: null,
  casos: null, resultados: [], otros: 0, generado_en: '2026-09-14T15:06:00Z',
};

export async function interceptar(page: Page, opciones: OpcionesIntercepcion = {}): Promise<Registro> {
  const registro: Registro = { accesos: [], escrituras: [], storageNoPermitido: [], authRed: [], sinFixture: [], retro: [] };
  const vista = opciones.vista === undefined ? 'detallada' : opciones.vista;
  if (vista) {
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [CLAVE_VISTA_EXPEDIENTE, JSON.stringify({ esquema: 1, modo: vista })] as const);
  }
  const respuestas: Readonly<Record<string, unknown[]>> = {
    ...RESPUESTAS,
    ...(opciones.auditoria ? { auditoria_log: opciones.auditoria } : {}),
    ...(opciones.reportes ? { reportes: [...opciones.reportes] } : {}),
  };
  const imagenes: Record<string, Buffer> = {
    [RUTA_REDACTADA_1]: await sharp({ create: { width: 960, height: 720, channels: 3, background: { r: 92, g: 108, b: 128 } } }).jpeg({ quality: 70 }).toBuffer(),
    [RUTA_REDACTADA_2]: await sharp({ create: { width: 960, height: 720, channels: 3, background: { r: 120, g: 96, b: 84 } } }).jpeg({ quality: 70 }).toBuffer(),
  };

  // Auth: la sesión inyectada no debe tocar la red; si lo hace, se registra y se aborta.
  await page.route('**/auth/v1/**', async (route) => {
    registro.authRed.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    await route.abort('blockedbyclient');
  });

  await page.route('**/rest/v1/**', async (route) => {
    const peticion = route.request();
    const recurso = new URL(peticion.url()).pathname.replace(/^.*\/rest\/v1\//, '');
    const metodo = peticion.method();
    if (metodo === 'POST' && recurso === 'rpc/registrar_acceso_evidencia') {
      const cuerpoRpc = (peticion.postDataJSON() ?? {}) as { p_evidencia_id?: string; p_motivo?: string };
      const fila = (RESPUESTAS['evidencias'] as { id: string; tipo: string; bucket?: string; ruta_storage: string }[]).find(
        (e) => e.id === cuerpoRpc.p_evidencia_id,
      );
      if (!fila || fila.tipo === 'original' || cuerpoRpc.p_motivo !== 'consulta') {
        registro.escrituras.push(`${metodo} ${recurso} ${cuerpoRpc.p_evidencia_id ?? '?'} ${cuerpoRpc.p_motivo ?? '?'}`);
        await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'P0001', message: 'acceso_denegado' }) });
        return;
      }
      registro.accesos.push(`rpc:${fila.id}`);
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify([{ bucket: 'evidencias-derivadas', ruta_storage: fila.ruta_storage, ttl_segundos: 300 }]),
      });
      return;
    }
    if (metodo === 'POST' && recurso === 'rpc/registrar_retroalimentacion') {
      // La retroalimentación se intercepta: el cuerpo se registra y la respuesta es el item que devolvería la RPC.
      const solicitud = (peticion.postDataJSON() ?? {}) as { p_solicitud?: Record<string, unknown> };
      registro.retro.push(solicitud.p_solicitud ?? solicitud);
      const s = solicitud.p_solicitud ?? {};
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({
          id: `0e2e0000-0000-4000-8000-${String(900 + registro.retro.length).padStart(12, '0')}`,
          campo: s['campo'], objetivo_tipo: s['objetivo_tipo'], objetivo_id: s['objetivo_id'] ?? null,
          objetivo_clave: s['objetivo_clave'] ?? null, objetivo_evidencia_id: s['objetivo_evidencia_id'] ?? null,
          fuente: s['campo'] === 'placa' ? 'ocr' : 'vlm', veredicto: s['veredicto'], valor_sistema: null,
          valor_corregido: s['valor_corregido'] ?? null, placa_distancia: null, placa_forma_valida: s['campo'] === 'placa' ? true : null,
          comentario: s['comentario'] ?? null, es_propia: true, vigente: true, reemplaza_id: s['reemplaza_id'] ?? null,
          creado_en: '2026-09-14T15:10:00Z', anonimizada: false,
        }),
      });
      return;
    }
    if (metodo === 'POST' && recurso === 'rpc/retroalimentaciones_reporte') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ version: 1, reporte_id: REPORTE, generado_en: '2026-09-14T15:06:00Z', items: opciones.retroalimentacion ?? [] }),
      });
      return;
    }
    if (metodo === 'POST' && recurso === 'rpc/casos_parecidos') {
      await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(CASOS_PARECIDOS_SUPRIMIDA) });
      return;
    }
    const esLectura = metodo === 'GET' || metodo === 'HEAD' || (metodo === 'POST' && RPC_LECTURA.has(recurso));
    if (!esLectura) {
      registro.escrituras.push(`${metodo} ${recurso}`);
      await route.abort('blockedbyclient');
      return;
    }
    if (opciones.fallar?.includes(recurso)) {
      await route.fulfill({ status: 500, contentType: 'application/json; charset=utf-8', body: JSON.stringify({ code: 'XX000', message: 'fallo sintético' }) });
      return;
    }
    const filas = respuestas[recurso];
    if (!filas) registro.sinFixture.push(recurso);
    const objeto = (peticion.headers()['accept'] ?? '').includes('vnd.pgrst.object');
    const url = new URL(peticion.url());
    const offset = Number(url.searchParams.get('offset') ?? '0');
    const limite = url.searchParams.get('limit');
    const recorte = limite === null ? filas : (filas ?? []).slice(offset, offset + Number(limite));
    const cuerpo = objeto ? (recorte?.[0] ?? null) : (recorte ?? []);
    const encabezados: Record<string, string> = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Range' };
    if (filas && /count=(exact|planned|estimated)/.test(peticion.headers()['prefer'] ?? '')) {
      encabezados['Content-Range'] = recorte?.length ? `${offset}-${offset + recorte.length - 1}/${filas.length}` : `*/${filas.length}`;
    }
    await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', headers: encabezados, body: JSON.stringify(cuerpo) });
  });

  await page.route('**/storage/v1/**', async (route) => {
    const ruta = decodeURIComponent(new URL(route.request().url()).pathname);
    const derivada = ruta.split('/object/evidencias-derivadas/')[1];
    const cuerpo = route.request().method() === 'GET' && derivada ? imagenes[derivada] : undefined;
    if (cuerpo) {
      registro.accesos.push(`storage:${derivada}`);
      await route.fulfill({ status: 200, contentType: 'image/jpeg', body: cuerpo });
      return;
    }
    registro.storageNoPermitido.push(`${route.request().method()} ${ruta}`);
    await route.abort('blockedbyclient');
  });
  return registro;
}
