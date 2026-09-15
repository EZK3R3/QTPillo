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

export interface PasoPublicacion {
  readonly id: string;
  readonly estado: 'retirado' | 'vigente';
}

/**
 * Publicar un perfil = retirar el vigente y poner vigente el borrador, en ese orden y en dos
 * llamadas (no atómico desde el cliente). Nunca se edita el contenido de un perfil.
 */
export function pasosPublicacion(borradorId: string, vigenteId: string | null): PasoPublicacion[] {
  const pasos: PasoPublicacion[] = [];
  if (vigenteId && vigenteId !== borradorId) pasos.push({ id: vigenteId, estado: 'retirado' });
  pasos.push({ id: borradorId, estado: 'vigente' });
  return pasos;
}

/** Traducción de los errores de escritura del administrador (códigos `ADM-*`). */
export function traducirErrorAdmin(error: unknown): ErrorHumano {
  const e = (error ?? {}) as { message?: unknown; code?: unknown; details?: unknown };
  const texto = `${typeof e.message === 'string' ? e.message : ''} ${typeof e.details === 'string' ? e.details : ''}`;
  const codigo = typeof e.code === 'string' ? e.code : '';

  if (/sin_fila/.test(texto)) {
    return { codigo: 'ADM-SIN-FILA', mensaje: 'No se aplicó el cambio: tu rol no lo permite o la fila ya no existe.' };
  }
  if (/rol_no_autorizado/.test(texto) || codigo === '42501' || /row-level security/i.test(texto)) {
    return { codigo: 'ADM-ROL', mensaje: 'Tu cuenta no tiene rol de administrador para este cambio.' };
  }
  if (/perfil_transicion_no_permitida/.test(texto)) {
    return { codigo: 'ADM-TRANSICION', mensaje: 'Ese cambio de estado no está permitido (borrador → vigente o retirado; vigente → retirado).' };
  }
  if (/inmutable/.test(texto)) {
    return { codigo: 'ADM-INMUTABLE', mensaje: 'Un perfil publicado no se edita: se retira y se publica otro.' };
  }
  if (codigo === '23P01' || /perfiles_un_vigente/.test(texto)) {
    return { codigo: 'ADM-SOLAPE', mensaje: 'Ya hay un perfil vigente en ese intervalo: retíralo antes de publicar otro.' };
  }
  if (/failed to fetch|networkerror|network request failed/i.test(texto)) {
    return { codigo: 'ADM-RED', mensaje: 'No pudimos conectar con el servidor. El cambio no se aplicó; inténtalo de nuevo.' };
  }
  if (['23514', '23503', 'P0001'].includes(codigo)) {
    return { codigo: 'ADM-DATOS', mensaje: 'La base rechazó el cambio por sus reglas de integridad. Revisa el registro e inténtalo de nuevo.' };
  }
  return { codigo: 'ADM-DESC', mensaje: 'No pudimos aplicar el cambio. Inténtalo de nuevo; si persiste, informa el código.' };
}
