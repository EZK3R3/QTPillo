import { Injectable, inject } from '@angular/core';
import type { Database } from '@contratos/generated/database.types';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { sha256Hex } from './hash.service';

type FilaAviso = Database['public']['Tables']['avisos_legales']['Row'];

export type AvisoLegal = Pick<FilaAviso, 'id' | 'version' | 'titulo' | 'contenido_md'> & { readonly sha256: string };

export interface ConsentimientoGuardado {
  readonly aviso_legal_id: string;
  readonly sha256: string;
  readonly version: string;
  readonly aceptado_en: string;
  /**
   * Elección de la casilla «Excluir mis fotos del entrenamiento» al aceptar: es la que la revisión propone para cada
   * envío. Un registro anterior que no la trae vale `false` (no excluye).
   */
  readonly excluir_fotos_entrenamiento: boolean;
}

export const CLAVE_CONSENTIMIENTO = 'qtpillo.consentimiento';

export type CodigoConsentimiento = 'CON-RED' | 'CON-SIN-AVISO' | 'CON-HASH';

const MENSAJES: Readonly<Record<CodigoConsentimiento, string>> = {
  'CON-RED': 'No pudimos cargar el aviso de tratamiento de datos. Revisa tu conexión e inténtalo de nuevo.',
  'CON-SIN-AVISO': 'El aviso de tratamiento de datos no está disponible en este momento. Inténtalo más tarde.',
  'CON-HASH': 'No pudimos comprobar que el aviso que ves es el vigente. Recarga la página antes de continuar.',
};

export class ErrorConsentimiento extends Error {
  readonly mensajeHumano: string;
  constructor(readonly codigo: CodigoConsentimiento) {
    super(codigo);
    this.name = 'ErrorConsentimiento';
    this.mensajeHumano = MENSAJES[codigo];
  }
}

/** Compara el SHA-256 del texto recibido (UTF-8, WebCrypto) con el que calculó la base. */
export async function avisoIntegro(aviso: Pick<FilaAviso, 'contenido_md' | 'sha256'>): Promise<boolean> {
  return !!aviso.sha256 && (await sha256Hex(aviso.contenido_md)) === aviso.sha256;
}

function leerGuardado(): ConsentimientoGuardado | null {
  try {
    const crudo = localStorage.getItem(CLAVE_CONSENTIMIENTO);
    if (!crudo) return null;
    const v = JSON.parse(crudo) as Partial<ConsentimientoGuardado>;
    if (!v.aviso_legal_id || !v.sha256 || !v.version || !v.aceptado_en) return null;
    return { aviso_legal_id: v.aviso_legal_id, sha256: v.sha256, version: v.version, aceptado_en: v.aceptado_en, excluir_fotos_entrenamiento: v.excluir_fotos_entrenamiento === true };
  } catch {
    return null;
  }
}

/**
 * Consentimiento (Ley 1581/2012): aviso vigente (legible también sin sesión), verificación de su
 * huella en el cliente y registro local de la aceptación. Se pide una vez por versión: si cambia
 * el aviso vigente, `estaAceptado` deja de ser cierto y la PWA vuelve a pedirlo. Junto con la aceptación guarda la
 * elección opcional de excluir las fotos del entrenamiento (desmarcada por defecto).
 */
@Injectable({ providedIn: 'root' })
export class ConsentimientoService {
  private readonly supabase = inject(SupabaseService);

  async cargarVigente(): Promise<AvisoLegal> {
    let respuesta;
    try {
      respuesta = await this.supabase.cliente
        .from('avisos_legales')
        .select('id, version, titulo, contenido_md, sha256')
        .is('vigente_hasta', null)
        .order('vigente_desde', { ascending: false })
        .limit(1)
        .maybeSingle();
    } catch {
      throw new ErrorConsentimiento('CON-RED');
    }
    const { data, error } = respuesta;
    if (error) throw new ErrorConsentimiento(error.code ? 'CON-SIN-AVISO' : 'CON-RED');
    if (!data) throw new ErrorConsentimiento('CON-SIN-AVISO');
    if (!(await avisoIntegro(data)) || !data.sha256) throw new ErrorConsentimiento('CON-HASH');
    return { id: data.id, version: data.version, titulo: data.titulo, contenido_md: data.contenido_md, sha256: data.sha256 };
  }

  guardado(): ConsentimientoGuardado | null {
    return leerGuardado();
  }

  estaAceptado(aviso: Pick<AvisoLegal, 'id' | 'sha256'>): boolean {
    const g = leerGuardado();
    return !!g && g.aviso_legal_id === aviso.id && g.sha256 === aviso.sha256;
  }

  aceptar(aviso: AvisoLegal, excluirFotosEntrenamiento = false): ConsentimientoGuardado {
    const registro: ConsentimientoGuardado = {
      aviso_legal_id: aviso.id,
      sha256: aviso.sha256,
      version: aviso.version,
      aceptado_en: new Date().toISOString(),
      excluir_fotos_entrenamiento: excluirFotosEntrenamiento,
    };
    try {
      localStorage.setItem(CLAVE_CONSENTIMIENTO, JSON.stringify(registro));
    } catch {
      /* almacenamiento bloqueado: el consentimiento vale para esta visita */
    }
    return registro;
  }
}
