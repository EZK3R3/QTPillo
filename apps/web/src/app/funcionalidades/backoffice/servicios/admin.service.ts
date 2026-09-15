import { Injectable, inject } from '@angular/core';
import type { Database } from '@contratos/generated/database.types';

import type { RolUsuario } from '../../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { pasosPublicacion, traducirErrorAdmin } from '../admin.logica';

type Publico = Database['public']['Tables'];
type EstadoPerfil = Database['public']['Enums']['estado_perfil'];

export type InfraccionAdmin = Pick<Publico['infracciones']['Row'], 'codigo' | 'descripcion' | 'categoria' | 'vigente' | 'verificado'>;
export type LiteralAdmin = Pick<Publico['infraccion_literales']['Row'], 'codigo_infraccion' | 'literal' | 'descripcion' | 'verificado'>;

export interface ReglaAdmin {
  readonly id: string;
  readonly ciudad: string;
  readonly tipoVehiculo: string;
  readonly diaSemana: number;
  readonly posicionDigito: string;
  readonly digitos: readonly number[];
  readonly horaInicio: string;
  readonly horaFin: string;
  readonly vigenteDesde: string;
  readonly vigenteHasta: string | null;
  readonly verificado: boolean;
}

export type PerfilUsuarioAdmin = Pick<Publico['perfiles']['Row'], 'id' | 'alias' | 'rol' | 'activo'>;

export interface PerfilEjecucionAdmin {
  readonly id: string;
  readonly clave: string;
  readonly estado: EstadoPerfil;
  readonly vigencia: unknown;
  readonly calibrado: boolean;
  readonly aprobadoEn: string | null;
  readonly aprobacionOrigen: string | null;
  readonly notas: string | null;
  readonly creadoEn: string;
}

/** Error de escritura ya traducido; `paso` indica en qué llamada de una publicación falló. */
export class ErrorAdmin extends Error {
  constructor(
    readonly codigo: string,
    mensaje: string,
    readonly paso: 'retirar' | 'publicar' | null = null,
  ) {
    super(mensaje);
    this.name = 'ErrorAdmin';
  }
}

interface RespuestaEscritura {
  readonly data: readonly unknown[] | null;
  readonly error: unknown;
}

/**
 * Administración con el JWT del administrador: catálogos (`vigente`/`verificado`), `perfiles.rol` y
 * ciclo de vida de `antifraude.perfiles_ejecucion` (nunca su contenido). Cada UPDATE pide `select`
 * para comprobar que tocó una fila: con RLS, un UPDATE sin permiso no da error, afecta 0 filas.
 */
@Injectable({ providedIn: 'root' })
export class AdminService {
  private readonly supabase = inject(SupabaseService);

  async infracciones(): Promise<InfraccionAdmin[]> {
    const { data, error } = await this.supabase.cliente
      .from('infracciones')
      .select('codigo, descripcion, categoria, vigente, verificado')
      .order('codigo');
    if (error) throw error;
    return data ?? [];
  }

  async literales(): Promise<LiteralAdmin[]> {
    const { data, error } = await this.supabase.cliente
      .from('infraccion_literales')
      .select('codigo_infraccion, literal, descripcion, verificado')
      .order('codigo_infraccion')
      .order('literal');
    if (error) throw error;
    return data ?? [];
  }

  async reglas(): Promise<ReglaAdmin[]> {
    const { data, error } = await this.supabase.cliente
      .from('reglas_pico_placa')
      .select('id, ciudad_id, tipo_vehiculo, dia_semana, posicion_digito, digitos, hora_inicio, hora_fin, vigente_desde, vigente_hasta, verificado, ciudades(nombre)')
      .order('ciudad_id')
      .order('tipo_vehiculo')
      .order('dia_semana');
    if (error) throw error;
    return (data ?? []).map((r) => ({
      id: r.id,
      ciudad: r.ciudades?.nombre ?? r.ciudad_id,
      tipoVehiculo: r.tipo_vehiculo,
      diaSemana: r.dia_semana,
      posicionDigito: r.posicion_digito,
      digitos: r.digitos,
      horaInicio: r.hora_inicio,
      horaFin: r.hora_fin,
      vigenteDesde: r.vigente_desde,
      vigenteHasta: r.vigente_hasta,
      verificado: r.verificado,
    }));
  }

  async perfilesUsuario(): Promise<PerfilUsuarioAdmin[]> {
    const { data, error } = await this.supabase.cliente.from('perfiles').select('id, alias, rol, activo').order('rol').order('creado_en');
    if (error) throw error;
    return data ?? [];
  }

  async perfilesEjecucion(): Promise<PerfilEjecucionAdmin[]> {
    const { data, error } = await this.supabase.cliente
      .schema('antifraude')
      .from('perfiles_ejecucion')
      .select('id, clave, estado, vigencia, calibracion_id, aprobado_en, aprobacion_origen, notas, creado_en')
      .order('creado_en', { ascending: false });
    if (error) throw error;
    return (data ?? []).map((p) => ({
      id: p.id,
      clave: p.clave,
      estado: p.estado,
      vigencia: p.vigencia,
      calibrado: p.calibracion_id !== null,
      aprobadoEn: p.aprobado_en,
      aprobacionOrigen: p.aprobacion_origen,
      notas: p.notas,
      creadoEn: p.creado_en,
    }));
  }

  async actualizarInfraccion(codigo: string, cambios: { vigente?: boolean; verificado?: boolean }): Promise<void> {
    await this.unaFila(this.supabase.cliente.from('infracciones').update(cambios).eq('codigo', codigo).select('codigo'));
  }

  async actualizarLiteral(codigo: string, literal: string, verificado: boolean): Promise<void> {
    await this.unaFila(
      this.supabase.cliente
        .from('infraccion_literales')
        .update({ verificado })
        .eq('codigo_infraccion', codigo)
        .eq('literal', literal)
        .select('literal'),
    );
  }

  async actualizarRegla(id: string, verificado: boolean): Promise<void> {
    await this.unaFila(this.supabase.cliente.from('reglas_pico_placa').update({ verificado }).eq('id', id).select('id'));
  }

  async cambiarRol(id: string, rol: RolUsuario): Promise<void> {
    await this.unaFila(this.supabase.cliente.from('perfiles').update({ rol }).eq('id', id).select('id'));
  }

  async retirarPerfil(id: string): Promise<void> {
    await this.cambiarEstadoPerfil(id, 'retirado');
  }

  /**
   * Retira el vigente y pone vigente el borrador: DOS llamadas, no atómicas. Si la segunda falla,
   * no queda ningún perfil vigente; el error lo indica con `paso = 'publicar'`.
   */
  async publicarPerfil(borradorId: string, vigenteId: string | null): Promise<void> {
    for (const paso of pasosPublicacion(borradorId, vigenteId)) {
      try {
        await this.cambiarEstadoPerfil(paso.id, paso.estado);
      } catch (e) {
        const base = e instanceof ErrorAdmin ? e : new ErrorAdmin('ADM-DESC', 'No pudimos aplicar el cambio.');
        throw new ErrorAdmin(base.codigo, base.message, paso.estado === 'retirado' ? 'retirar' : 'publicar');
      }
    }
  }

  private async cambiarEstadoPerfil(id: string, estado: 'vigente' | 'retirado'): Promise<void> {
    await this.unaFila(this.supabase.cliente.schema('antifraude').from('perfiles_ejecucion').update({ estado }).eq('id', id).select('id'));
  }

  private async unaFila(peticion: PromiseLike<RespuestaEscritura>): Promise<void> {
    let respuesta: RespuestaEscritura;
    try {
      respuesta = await peticion;
    } catch (e) {
      const t = traducirErrorAdmin(e);
      throw new ErrorAdmin(t.codigo, t.mensaje);
    }
    if (respuesta.error || !respuesta.data?.length) {
      const t = traducirErrorAdmin(respuesta.error ?? { message: 'sin_fila' });
      throw new ErrorAdmin(t.codigo, t.mensaje);
    }
  }
}
