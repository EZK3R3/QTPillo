import type { EventoCadenaPublico, VerificacionExpediente } from './verificacion.logica';

/**
 * Fixtures SINTÉTICOS de `verificar_expediente` para Vitest y Playwright (no los importa la app).
 * Sin datos personales: hashes inventados, ciudad pública y un número de expediente de ejemplo.
 */

/** Hash hexadecimal de 64 caracteres con prefijo y sufijo reconocibles (8…6). */
export function hexSintetico(prefijo: string, sufijo: string, relleno = '5'): string {
  return `${prefijo}${relleno.repeat(64 - prefijo.length - sufijo.length)}${sufijo}`;
}

const ACCIONES: readonly (readonly [string, string, string])[] = [
  ['reporte_creado', 'ciudadano', '2026-09-05T14:32Z'],
  ['evidencia_recibida', 'sistema', '2026-09-05T14:32Z'],
  ['expediente_asignado', 'sistema', '2026-09-05T14:32Z'],
  ['analisis_encolado', 'sistema', '2026-09-05T14:33Z'],
  ['analisis_iniciado', 'sistema', '2026-09-05T14:33Z'],
  ['analisis_completado', 'ia', '2026-09-05T14:35Z'],
  ['estado_cambiado', 'sistema', '2026-09-05T14:35Z'],
  ['decision_registrada', 'validador', '2026-09-05T20:10Z'],
  ['sello_solicitado', 'sistema', '2026-09-05T20:10Z'],
];

const EVENTOS: readonly EventoCadenaPublico[] = ACCIONES.map(([accion, actor_tipo, ocurrido_en], i) => ({
  secuencia: i + 1,
  accion,
  actor_tipo,
  ocurrido_en,
  hash: hexSintetico(`e${i + 1}0a0b0c`.slice(0, 8), `${i + 1}0d0e0f`.slice(0, 6), 'a'),
}));

export const HASH_CABEZA = hexSintetico('4f7a1b2c', 'a9c012');
export const HASH_ORIGINAL = hexSintetico('a3f9c1e2', '7d4b0f');
export const HUELLA_CLAVE = hexSintetico('8c1f0a2b', '3e9a20');

export const VERIFICACION_INTEGRA: VerificacionExpediente = {
  numero_expediente: 'QTP-2026-000342',
  estado: 'aprobado',
  ciudad: 'Medellín',
  recibido_en: '2026-09-05T14:32Z',
  decision_final_en: '2026-09-05',
  codigo_infraccion: 'C.02',
  articulo_cnt: 'Ley 769/2002 art. 131 lit. C.2',
  evidencias: [
    { id: '0b0e0000-0000-4000-8000-000000000001', tipo: 'original', orden: 1, sha256: HASH_ORIGINAL, tamano_bytes: 1_488_977, hash_cliente_coincide: true, purgada: false },
    { id: '0b0e0000-0000-4000-8000-000000000002', tipo: 'redactada', orden: 1, sha256: hexSintetico('7b1d0e55', '3c9a21'), tamano_bytes: 922_746, hash_cliente_coincide: null, purgada: false },
    { id: '0b0e0000-0000-4000-8000-000000000003', tipo: 'miniatura', orden: 1, sha256: hexSintetico('0e4a91cc', '88fd10'), tamano_bytes: 41_943, hash_cliente_coincide: null, purgada: false },
  ],
  cadena: {
    integra: true,
    eventos: 9,
    hash_genesis: '0'.repeat(64),
    hash_cabeza: HASH_CABEZA,
    primer_evento_en: '2026-09-05T14:32Z',
    ultimo_evento_en: '2026-09-05T20:10Z',
    eventos_detalle: EVENTOS,
  },
  sellos: [
    { proveedor: 'opentimestamps', estado: 'confirmado', hash_sellado: HASH_CABEZA, confirmado_en: '2026-09-06T03:15:22.120394+00:00' },
  ],
  firma: { clave_firma_id: 'c1a0e000-0000-4000-8000-000000000001', huella: HUELLA_CLAVE, eventos_firmados: 9 },
  verificado_en: '2026-09-14T15:02:41Z',
};

export const VERIFICACION_ROTA: VerificacionExpediente = {
  ...VERIFICACION_INTEGRA,
  numero_expediente: 'QTP-2026-000343',
  estado: 'en_revision',
  decision_final_en: null,
  codigo_infraccion: null,
  articulo_cnt: null,
  evidencias: [
    { ...VERIFICACION_INTEGRA.evidencias[0], hash_cliente_coincide: false },
  ],
  cadena: { ...VERIFICACION_INTEGRA.cadena, integra: false, eventos: 7, eventos_detalle: EVENTOS.slice(0, 7) },
  sellos: [],
  firma: { clave_firma_id: null, huella: null, eventos_firmados: 0 },
};

export const VERIFICACION_PURGADA: VerificacionExpediente = {
  ...VERIFICACION_INTEGRA,
  numero_expediente: 'QTP-2025-000017',
  estado: 'purgado',
  codigo_infraccion: null,
  articulo_cnt: null,
  evidencias: VERIFICACION_INTEGRA.evidencias.map((e) => ({ ...e, purgada: true })),
};
