import type { Database } from '@contratos/generated/database.types';

import type { RolUsuario } from '../../compartido/clientes/sesion.service';
import type { ErrorHumano } from './decision.logica';

export const ETIQUETA_ROL: Readonly<Record<RolUsuario, string>> = {
  ciudadano: 'Ciudadano',
  validador: 'Validador',
  administrador: 'Administrador',
};

export const ROLES: readonly RolUsuario[] = ['ciudadano', 'validador', 'administrador'];

export interface Vigencia {
  readonly desde: string | null;
  readonly hasta: string | null;
}

/** Lee un `tstzrange` serializado por PostgREST: `["2026-09-08 00:00:00+00",)` o `[a,b)`. */
export function leerVigencia(valor: unknown): Vigencia {
  if (typeof valor !== 'string') return { desde: null, hasta: null };
  const interior = valor.trim().replace(/^[[(]/, '').replace(/[\])]$/, '');
  const [desde = '', hasta = ''] = interior.split(',');
  const limpiar = (v: string) => {
    const texto = v.trim().replace(/^"|"$/g, '');
    if (!texto || texto === 'infinity' || texto === '-infinity') return null;
    const iso = texto.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00');
    return Number.isNaN(new Date(iso).getTime()) ? null : new Date(iso).toISOString();
  };
  return { desde: limpiar(desde), hasta: limpiar(hasta) };
}

export interface PermisoCambioRol {
  readonly permitido: boolean;
  readonly motivo: string | null;
}

/** Nadie se degrada ni se cambia a sí mismo: otra persona administradora debe hacerlo. */
export function puedeCambiarRol(perfilId: string, miUid: string | null, rolActual: RolUsuario, rolNuevo: RolUsuario): PermisoCambioRol {
  if (!miUid) return { permitido: false, motivo: 'Tu sesión no está activa.' };
  if (perfilId === miUid) return { permitido: false, motivo: 'No puedes cambiar tu propio rol: otra persona administradora debe hacerlo.' };
  if (rolActual === rolNuevo) return { permitido: false, motivo: 'Elige un rol distinto al actual.' };
  return { permitido: true, motivo: null };
}

/** Error de un campo de formulario de administración; `codigo` cuando conviene mostrarlo (`ADM-*`). */
export interface ErrorCampo {
  readonly campo: string;
  readonly mensaje: string;
  readonly codigo?: string;
}

/** Patrón que exige la base para la clave de un perfil de ejecución (`perfil-AAAA-MM-vN`). */
export const PATRON_CLAVE_PERFIL = /^perfil-[0-9]{4}-[0-9]{2}-v[0-9]+$/;

/** Lo que la persona administradora decide al crear un borrador; `null` = igual que el vigente. */
export interface BorradorPerfil {
  readonly clave: string;
  readonly pipelineId: string | null;
  readonly pesosId: string | null;
  readonly umbralesId: string | null;
  readonly bandasId: string | null;
  readonly notas: string | null;
}

export type ArgumentosBorrador = Database['antifraude']['Functions']['crear_borrador_perfil']['Args'];

/**
 * Argumentos de `antifraude.crear_borrador_perfil`. Lo que va en `null` se omite del JSON para que
 * la base aplique su `default null` y copie el valor del perfil vigente; `p_regla_agregacion` nunca
 * se envía (siempre se copia la del vigente).
 */
export function argumentosBorrador(b: BorradorPerfil): ArgumentosBorrador {
  const args: ArgumentosBorrador = { p_clave: b.clave.trim() };
  if (b.pipelineId) args.p_configuracion_pipeline_id = b.pipelineId;
  if (b.pesosId) args.p_configuracion_pesos_id = b.pesosId;
  if (b.umbralesId) args.p_configuracion_umbrales_id = b.umbralesId;
  if (b.bandasId) args.p_configuracion_bandas_id = b.bandasId;
  const notas = b.notas?.trim();
  if (notas) args.p_notas = notas;
  return args;
}

/** Validación local del borrador antes de la RPC; la base vuelve a comprobarlo todo. */
export function validarBorrador(b: BorradorPerfil, clavesExistentes: readonly string[] = []): string[] {
  const errores: string[] = [];
  const clave = b.clave.trim();
  if (!PATRON_CLAVE_PERFIL.test(clave)) errores.push('La clave debe tener la forma perfil-AAAA-MM-vN (por ejemplo perfil-2026-10-v1).');
  else if (clavesExistentes.includes(clave)) errores.push(`Ya existe un perfil con la clave ${clave}.`);
  if ((b.notas?.length ?? 0) > 2000) errores.push('Las notas admiten hasta 2000 caracteres.');
  return errores;
}

/** Error de escritura de administración ya traducido a código `ADM-*` y mensaje humano. */
export class ErrorAdmin extends Error {
  constructor(
    readonly codigo: string,
    mensaje: string,
  ) {
    super(mensaje);
    this.name = 'ErrorAdmin';
  }

  static desde(error: unknown): ErrorAdmin {
    if (error instanceof ErrorAdmin) return error;
    const t = traducirErrorAdmin(error);
    return new ErrorAdmin(t.codigo, t.mensaje);
  }
}

export interface RespuestaSupabase<T> {
  readonly data: T | null;
  readonly error: unknown;
}

/** Espera una respuesta de supabase-js y convierte cualquier fallo (red o base) en `ErrorAdmin`. */
export async function resolverRespuesta<T>(peticion: PromiseLike<RespuestaSupabase<T>>): Promise<T | null> {
  let respuesta: RespuestaSupabase<T>;
  try {
    respuesta = await peticion;
  } catch (e) {
    throw ErrorAdmin.desde(e);
  }
  if (respuesta.error) throw ErrorAdmin.desde(respuesta.error);
  return respuesta.data;
}

/** Como `resolverRespuesta`, pero exige un dato: una RPC que devuelve un id o una fila. */
export async function resolverDato<T>(peticion: PromiseLike<RespuestaSupabase<T>>): Promise<NonNullable<T>> {
  const dato = await resolverRespuesta(peticion);
  if (dato === null || dato === undefined) throw new ErrorAdmin('ADM-DESC', 'La base no devolvió el resultado esperado. Recarga la sección antes de repetir.');
  return dato as NonNullable<T>;
}

/** Texto que la base añade tras `codigo: ` en sus mensajes (`perfil_sin_modelos: el perfil …`). */
function detalleDe(texto: string, codigo: string): string {
  const coincidencia = new RegExp(`${codigo}:\\s*([^\\n]+)`).exec(texto);
  return coincidencia?.[1]?.trim() ?? '';
}

function conDetalle(base: string, texto: string, codigo: string): string {
  const detalle = detalleDe(texto, codigo);
  return detalle ? `${base} Detalle de la base: ${detalle}.` : base;
}

/**
 * Traducción de los errores de escritura del administrador (códigos `ADM-*`). Cubre los UPDATE de
 * catálogos y roles y las RPC del lote 41 y 42 (`*_no_autorizado`, `*_inexistente`, contratos,
 * nombres repetidos, reservas y claves de firma).
 */
export function traducirErrorAdmin(error: unknown): ErrorHumano {
  const e = (error ?? {}) as { message?: unknown; code?: unknown; details?: unknown; hint?: unknown };
  const texto = [e.message, e.details, e.hint].map((v) => (typeof v === 'string' ? v : '')).join(' ');
  const codigo = typeof e.code === 'string' ? e.code : '';

  if (/sin_fila/.test(texto)) {
    return { codigo: 'ADM-SIN-FILA', mensaje: 'No se aplicó el cambio: tu rol no lo permite o la fila ya no existe.' };
  }
  if (/_no_autorizado|rol_no_autorizado/.test(texto) || codigo === '42501' || /row-level security/i.test(texto)) {
    return { codigo: 'ADM-ROL', mensaje: 'Tu cuenta no tiene rol de administrador para este cambio.' };
  }
  // Lote 75: publicación del corpus CNT.
  if (/corpus_cnt_objetivo_inexistente|corpus_cnt_codigo_inexistente/.test(texto)) {
    return { codigo: 'ADM-DATOS', mensaje: 'Una fila del lote ya no existe o cambió mientras la veías. Recarga la sección y vuelve a preparar el diff.' };
  }
  if (codigo === '40001' || /corpus_cnt_conflicto_concurrencia/.test(texto)) {
    return { codigo: 'ADM-CONFLICTO', mensaje: 'Otra publicación cambió el corpus antes que la tuya. Recarga la sección: no se aplicó nada.' };
  }
  if (/corpus_cnt_borrado_prohibido|corpus_cnt_clave_inmutable/.test(texto)) {
    return { codigo: 'ADM-INMUTABLE', mensaje: 'El corpus no se borra ni cambia de clave: se retira con vigente=false.' };
  }
  if (/corpus_cnt_/.test(texto)) {
    return { codigo: 'ADM-VALOR', mensaje: conDetalle('La base rechazó el lote del corpus; no se aplicó nada.', texto, 'corpus_cnt_cambios_invalidos') };
  }
  if (/perfil_vigente_inexistente/.test(texto)) {
    return { codigo: 'ADM-SIN-FILA', mensaje: 'No hay un perfil vigente que copiar: publica uno antes de crear borradores.' };
  }
  if (codigo === 'P0002' || /perfil_inexistente|cliente_integracion_inexistente|analisis_inexistente|clave_firma_inexistente/.test(texto)) {
    return { codigo: 'ADM-SIN-FILA', mensaje: 'El registro ya no existe o cambió mientras lo veías. Recarga la sección.' };
  }
  if (/perfil_transicion_no_permitida|perfil_no_borrador/.test(texto)) {
    return { codigo: 'ADM-TRANSICION', mensaje: conDetalle('Solo un borrador se publica; un perfil vigente o retirado no cambia de estado.', texto, 'perfil_no_borrador') };
  }
  if (/inmutable/.test(texto)) {
    return { codigo: 'ADM-INMUTABLE', mensaje: 'Un perfil publicado no se edita: se crea un borrador y se publica.' };
  }
  for (const clave of ['perfil_sin_modelos', 'perfil_configuracion_incoherente', 'perfil_calibracion_incoherente']) {
    if (texto.includes(clave)) {
      return { codigo: 'ADM-DATOS', mensaje: conDetalle('La base rechazó el perfil por sus reglas de coherencia; el vigente sigue vigente.', texto, clave) };
    }
  }
  if (/analisis_no_reservable/.test(texto)) {
    return { codigo: 'ADM-NO-RESERVABLE', mensaje: 'Esa corrida ya no está pendiente del worker: alguien la tomó o ya estaba reservada.' };
  }
  if (/clave_publica_invalida/.test(texto)) {
    return { codigo: 'ADM-CLAVE-INVALIDA', mensaje: 'La base espera una clave pública Ed25519 de 32 bytes en base64.' };
  }
  if (/clave_ya_cerrada/.test(texto)) {
    return { codigo: 'ADM-CLAVE-CERRADA', mensaje: 'La clave que quieres reemplazar ya no está vigente: elige otra o registra sin reemplazo.' };
  }
  if (/metas_reto_duplicadas/.test(texto)) {
    return { codigo: 'ADM-METAS-DUPLICADAS', mensaje: 'Dos metas repiten familia, métrica, tipo y valor de dimensión: deja una sola.' };
  }
  if (codigo === '23514' || /configuracion_valor_invalido|configuraciones_clave_dominio|_esquema/.test(texto)) {
    return { codigo: 'ADM-CONTRATO', mensaje: conDetalle('El valor no cumple el contrato de esa clave; la base lo rechazó.', texto, 'configuracion_valor_invalido') };
  }
  if (codigo === '23505') {
    return { codigo: 'ADM-NOMBRE', mensaje: 'Ya existe un registro con ese nombre o clave: elige otro.' };
  }
  if (codigo === '22023') {
    const detalle = /([a-z_]+):\s*([^\n]+)/.exec(texto);
    return { codigo: 'ADM-VALOR', mensaje: detalle ? `La base rechazó el valor: ${detalle[2].trim()}.` : 'La base rechazó uno de los valores enviados.' };
  }
  if (codigo === '23P01' || /perfiles_un_vigente/.test(texto)) {
    return { codigo: 'ADM-SOLAPE', mensaje: 'Ya hay un perfil vigente en ese intervalo: retíralo antes de publicar otro.' };
  }
  if (/failed to fetch|networkerror|network request failed/i.test(texto)) {
    return { codigo: 'ADM-RED', mensaje: 'No pudimos conectar con el servidor. El cambio no se aplicó; inténtalo de nuevo.' };
  }
  if (['23503', 'P0001'].includes(codigo)) {
    return { codigo: 'ADM-DATOS', mensaje: 'La base rechazó el cambio por sus reglas de integridad. Revisa el registro e inténtalo de nuevo.' };
  }
  return { codigo: 'ADM-DESC', mensaje: 'No pudimos aplicar el cambio. Inténtalo de nuevo; si persiste, informa el código.' };
}
