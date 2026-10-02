import { Injectable, inject } from '@angular/core';
import type { Database, Json } from '@contratos/generated/database.types';

import type { RolUsuario } from '../../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { ErrorAdmin, argumentosBorrador, resolverDato, resolverRespuesta, type BorradorPerfil } from '../admin.logica';
import type { CambioCorpus } from '../admin/catalogos.logica';
import type { NuevaReglaInput } from '../admin/reglas-alta.logica';
import { TAMANO_PAGINA_ROLES } from '../admin/roles.logica';

export { ErrorAdmin } from '../admin.logica';

type Publico = Database['public']['Tables'];
type EstadoPerfil = Database['public']['Enums']['estado_perfil'];

export type InfraccionAdmin = Pick<
  Publico['infracciones']['Row'],
  'codigo' | 'descripcion' | 'categoria' | 'vigente' | 'verificado' | 'aplica' | 'fuente_normativa' | 'verificado_por' | 'verificado_en' | 'verificacion_huella'
>;
export type LiteralAdmin = Pick<
  Publico['infraccion_literales']['Row'],
  | 'codigo_infraccion'
  | 'literal'
  | 'descripcion'
  | 'vigente'
  | 'verificado'
  | 'aplica'
  | 'fuente_normativa'
  | 'verificado_por'
  | 'verificado_en'
  | 'verificacion_huella'
>;

export interface ReglaAdmin {
  readonly id: string;
  readonly ciudadId: string;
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
  readonly aplica: boolean;
}

/** Opción del selector de ciudad del alta: el `codigo_dane` viaja a la fila, el nombre se muestra. */
export interface CiudadOpcion {
  readonly codigoDane: string;
  readonly nombre: string;
}

export type PerfilUsuarioAdmin = Pick<Publico['perfiles']['Row'], 'id' | 'alias' | 'rol' | 'activo'>;

/** Página de cuentas de Roles: 10 filas y si queda una siguiente (fila extra pedida al servidor). */
export interface PaginaPerfiles {
  readonly filas: PerfilUsuarioAdmin[];
  readonly hayMas: boolean;
}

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
  readonly pipelineId: string;
  readonly pesosId: string;
  readonly umbralesId: string;
  readonly bandasId: string;
}

interface RespuestaEscritura<T = unknown> {
  readonly data: readonly T[] | null;
  readonly error: unknown;
}

/**
 * Administración con el JWT del administrador. El corpus CNT (`infracciones` e `infraccion_literales`)
 * es SOLO lectura directa: `publicarCorpus` es su única vía humana (RPC atómica `publicar_corpus_cnt`,
 * lote 75). `perfiles.rol` y `verificado`/`aplica` de `reglas_pico_placa` siguen siendo UPDATE con
 * `select` para comprobar que tocaron una fila (con RLS, un UPDATE sin permiso no da error: afecta 0
 * filas). Los perfiles de ejecución nunca se escriben directamente (DA-17): un borrador nace con
 * `antifraude.crear_borrador_perfil` y se publica con `antifraude.publicar_perfil`, que retira el
 * vigente en la misma transacción (A-03).
 */
@Injectable({ providedIn: 'root' })
export class AdminService {
  private readonly supabase = inject(SupabaseService);

  async infracciones(): Promise<InfraccionAdmin[]> {
    const data = await resolverRespuesta(
      this.supabase.cliente
        .from('infracciones')
        .select('codigo, descripcion, categoria, vigente, verificado, aplica, fuente_normativa, verificado_por, verificado_en, verificacion_huella')
        .order('codigo'),
    );
    return data ?? [];
  }

  async literales(): Promise<LiteralAdmin[]> {
    const data = await resolverRespuesta(
      this.supabase.cliente
        .from('infraccion_literales')
        .select('codigo_infraccion, literal, descripcion, vigente, verificado, aplica, fuente_normativa, verificado_por, verificado_en, verificacion_huella')
        .order('codigo_infraccion')
        .order('literal'),
    );
    return data ?? [];
  }

  async reglas(): Promise<ReglaAdmin[]> {
    const data = await resolverRespuesta(
      this.supabase.cliente
        .from('reglas_pico_placa')
        .select('id, ciudad_id, tipo_vehiculo, dia_semana, posicion_digito, digitos, hora_inicio, hora_fin, vigente_desde, vigente_hasta, verificado, aplica, ciudades(nombre)')
        .order('ciudad_id')
        .order('tipo_vehiculo')
        .order('dia_semana'),
    );
    return (data ?? []).map((r) => ({
      id: r.id,
      ciudadId: r.ciudad_id,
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
      aplica: r.aplica,
    }));
  }

  /** Ciudades para el selector del alta, por nombre. A diferencia del filtro de métricas, incluye las inactivas. */
  async ciudades(): Promise<CiudadOpcion[]> {
    const data = await resolverRespuesta(this.supabase.cliente.from('ciudades').select('codigo_dane, nombre').order('nombre'));
    return (data ?? []).map((c) => ({ codigoDane: c.codigo_dane, nombre: c.nombre }));
  }

  /**
   * Alta de una regla de pico y placa con el JWT del administrador: INSERT directo (RLS `_insert_admin`
   * y grant `insert` ya lo permiten; no hay migración nueva). `reglas-alta.logica.ts` tradujo el
   * borrador a snake_case y forzó `verificado: false`; la base valida las restricciones `reglas_pp_*`.
   * Una regla nace aplicable (`aplica: true`): la aplicabilidad es una decisión operativa posterior.
   * Un INSERT filtrado por la RLS afecta 0 filas sin error: eso es `ADM-SIN-FILA`.
   */
  async crearRegla(input: NuevaReglaInput): Promise<string> {
    const fila = await this.unaFila<{ id: string }>(
      this.supabase.cliente.from('reglas_pico_placa').insert({ ...input, verificado: false, aplica: true }).select('id'),
    );
    return fila.id;
  }

  async perfilesUsuario(): Promise<PerfilUsuarioAdmin[]> {
    const data = await resolverRespuesta(this.supabase.cliente.from('perfiles').select('id, alias, rol, activo').order('rol').order('creado_en'));
    return data ?? [];
  }

  /**
   * Una página de 10 cuentas, en el mismo orden agrupado por rol que hoy, con `id` como desempate
   * (para que la paginación no duplique ni pierda cuentas). Pide una fila extra (`range` inclusivo)
   * solo para saber si hay siguiente: el servidor nunca manda la lista completa.
   */
  async paginaPerfiles(pagina = 0): Promise<PaginaPerfiles> {
    const desde = Math.max(0, pagina) * TAMANO_PAGINA_ROLES;
    const data = await resolverRespuesta(
      this.supabase.cliente
        .from('perfiles')
        .select('id, alias, rol, activo')
        .order('rol')
        .order('creado_en')
        .order('id')
        .range(desde, desde + TAMANO_PAGINA_ROLES),
    );
    const filas = data ?? [];
    return { filas: filas.slice(0, TAMANO_PAGINA_ROLES), hayMas: filas.length > TAMANO_PAGINA_ROLES };
  }

  async perfilesEjecucion(): Promise<PerfilEjecucionAdmin[]> {
    const data = await resolverRespuesta(
      this.supabase.cliente
        .schema('antifraude')
        .from('perfiles_ejecucion')
        .select(
          'id, clave, estado, vigencia, calibracion_id, aprobado_en, aprobacion_origen, notas, creado_en, configuracion_pipeline_id, configuracion_pesos_id, configuracion_umbrales_id, configuracion_bandas_id',
        )
        .order('creado_en', { ascending: false }),
    );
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
      pipelineId: p.configuracion_pipeline_id,
      pesosId: p.configuracion_pesos_id,
      umbralesId: p.configuracion_umbrales_id,
      bandasId: p.configuracion_bandas_id,
    }));
  }

  /**
   * Única vía humana de escritura del corpus CNT (DA-17, lote 75): exactamente una llamada RPC con el
   * lote completo. `catalogos.logica.ts` ya tradujo `esperado`/`nuevo` a las claves exactas del
   * contrato (`descripcion`, `fuente_normativa`, `vigente`, `verificado`, `aplica`). La base valida,
   * audita y aplica todo o nada; devuelve la referencia del acto.
   */
  publicarCorpus(cambios: readonly CambioCorpus[]): Promise<string> {
    return resolverDato(this.supabase.cliente.rpc('publicar_corpus_cnt', { p_cambios: cambios as unknown as Json }));
  }

  /**
   * Actualiza `verificado` y/o `aplica` de una regla: un único UPDATE parcial por campo. Ambos ejes
   * son independientes entre sí y de las fechas de vigencia; un UPDATE filtrado por la RLS afecta 0
   * filas sin error y se traduce en `ADM-SIN-FILA` vía `unaFila`.
   */
  async actualizarRegla(id: string, parche: { readonly verificado?: boolean; readonly aplica?: boolean }): Promise<void> {
    await this.unaFila(this.supabase.cliente.from('reglas_pico_placa').update(parche).eq('id', id).select('id'));
  }

  async cambiarRol(id: string, rol: RolUsuario): Promise<void> {
    await this.unaFila(this.supabase.cliente.from('perfiles').update({ rol }).eq('id', id).select('id'));
  }

  /** Borrador copiado del vigente con las sustituciones indicadas; devuelve su id. */
  crearBorradorPerfil(borrador: BorradorPerfil): Promise<string> {
    return resolverDato(this.supabase.cliente.schema('antifraude').rpc('crear_borrador_perfil', argumentosBorrador(borrador)));
  }

  /** Una sola llamada atómica: retira el vigente y publica el borrador; devuelve el id publicado. */
  publicarPerfil(borradorId: string): Promise<string> {
    return resolverDato(this.supabase.cliente.schema('antifraude').rpc('publicar_perfil', { p_borrador_id: borradorId }));
  }

  /** Una escritura con `select`: si la RLS filtra (0 filas, sin error) no se da por aplicada. */
  private async unaFila<T>(peticion: PromiseLike<RespuestaEscritura<T>>): Promise<T> {
    const data = await resolverRespuesta(peticion);
    const fila = data?.[0];
    if (!fila) throw ErrorAdmin.desde({ message: 'sin_fila' });
    return fila;
  }
}
