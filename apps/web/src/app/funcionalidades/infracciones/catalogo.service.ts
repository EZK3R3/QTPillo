import { Injectable, computed, inject, signal, type WritableSignal } from '@angular/core';
import type { Database } from '@contratos/generated/database.types';

import { SupabaseService } from '../../compartido/clientes/supabase.service';
import type { CiudadPicoPlaca, DiaNoHabil, ReglaPicoPlaca } from './picoplaca';
import {
  seleccionarParametroVigente,
  type Infraccion,
  type LiteralInfraccion,
  type ParametroAnual,
  type ValorComparendo,
} from './valores';

/** `sin_configurar`: el entorno no tiene URL/clave de Supabase; se muestra un estado vacío honesto. */
export type EstadoCarga = 'inicial' | 'cargando' | 'listo' | 'error' | 'sin_conexion' | 'sin_configurar';

export type AvisoLegal = Pick<
  Database['public']['Tables']['avisos_legales']['Row'],
  'version' | 'titulo' | 'contenido_md' | 'sha256' | 'vigente_desde'
>;

interface RespuestaConsulta<T> {
  readonly data: T[] | null;
  readonly error: { readonly message: string } | null;
}

function filas<T>(respuesta: RespuestaConsulta<T>): T[] {
  if (respuesta.error) throw new Error(respuesta.error.message);
  return respuesta.data ?? [];
}

/**
 * Catálogos normativos de lectura pública (`anon`): infracciones, literales, parámetros anuales,
 * valores de comparendo, ciudades, reglas de pico y placa, días no hábiles y aviso legal vigente.
 * Sin sesión: nunca llama a `asegurarSesion()`. Cada bloque se carga una vez y queda en memoria.
 * Nada de lo que consulta la persona (búsqueda, placa) pasa por aquí.
 */
@Injectable({ providedIn: 'root' })
export class CatalogoService {
  private readonly supabase = inject(SupabaseService);

  readonly estadoCatalogo = signal<EstadoCarga>('inicial');
  readonly infracciones = signal<readonly Infraccion[]>([]);
  readonly literales = signal<readonly LiteralInfraccion[]>([]);
  readonly parametros = signal<readonly ParametroAnual[]>([]);
  readonly valores = signal<readonly ValorComparendo[]>([]);
  readonly parametroVigente = computed(() => seleccionarParametroVigente(this.parametros(), new Date()));

  readonly estadoPicoPlaca = signal<EstadoCarga>('inicial');
  readonly ciudades = signal<readonly CiudadPicoPlaca[]>([]);
  readonly reglas = signal<readonly ReglaPicoPlaca[]>([]);
  readonly diasNoHabiles = signal<readonly DiaNoHabil[]>([]);

  readonly estadoAviso = signal<EstadoCarga>('inicial');
  readonly aviso = signal<AvisoLegal | null>(null);

  cargarCatalogo(forzar = false): Promise<void> {
    return this.cargar(this.estadoCatalogo, forzar, async () => {
      const c = this.supabase.cliente;
      const [infracciones, literales, parametros, valores] = await Promise.all([
        c
          .from('infracciones')
          .select('codigo, descripcion, categoria, cuantia_smldv, articulo_cnt, inmoviliza, fuente_normativa, verificado, vigente, aplica')
          .eq('vigente', true)
          .order('codigo'),
        c.from('infraccion_literales').select('codigo_infraccion, literal, descripcion, fuente_normativa, verificado, aplica').order('literal'),
        c.from('parametros_anuales').select('anio, smmlv, valor_smldv, decreto, fuente_url, vigente_desde').order('anio'),
        c
          .from('valores_comparendo')
          .select('codigo_infraccion, anio, valor_teorico, valor_medios_electronicos, valor_descuento_50, valor_descuento_25, fuente_normativa, verificado'),
      ]);
      this.infracciones.set(filas(infracciones));
      this.literales.set(filas(literales));
      this.parametros.set(filas(parametros));
      this.valores.set(filas(valores));
    });
  }

  cargarPicoPlaca(forzar = false): Promise<void> {
    return this.cargar(this.estadoPicoPlaca, forzar, async () => {
      const c = this.supabase.cliente;
      const [ciudades, reglas, dias] = await Promise.all([
        c.from('ciudades').select('codigo_dane, nombre, timezone').eq('activa', true).order('nombre'),
        c
          .from('reglas_pico_placa')
          .select(
            'ciudad_id, tipo_vehiculo, vigente_desde, vigente_hasta, dia_semana, posicion_digito, digitos, hora_inicio, hora_fin, aplica_dias_no_habiles, exenciones, fuente_normativa, verificado, aplica',
          )
          .order('dia_semana'),
        c.from('dias_no_habiles').select('fecha, ciudad_id, descripcion, fuente_normativa, verificado').order('fecha'),
      ]);
      this.ciudades.set(filas(ciudades));
      this.reglas.set(filas(reglas));
      this.diasNoHabiles.set(filas(dias));
    });
  }

  cargarAviso(forzar = false): Promise<void> {
    return this.cargar(this.estadoAviso, forzar, async () => {
      const respuesta = await this.supabase.cliente
        .from('avisos_legales')
        .select('version, titulo, contenido_md, sha256, vigente_desde')
        .is('vigente_hasta', null)
        .limit(1);
      this.aviso.set(filas(respuesta)[0] ?? null);
    });
  }

  private async cargar(estado: WritableSignal<EstadoCarga>, forzar: boolean, tarea: () => Promise<void>): Promise<void> {
    if (!this.supabase.configurado) {
      estado.set('sin_configurar');
      return;
    }
    if (!forzar && (estado() === 'listo' || estado() === 'cargando')) return;
    estado.set('cargando');
    try {
      await tarea();
      estado.set('listo');
    } catch {
      estado.set(typeof navigator !== 'undefined' && navigator.onLine === false ? 'sin_conexion' : 'error');
    }
  }
}
