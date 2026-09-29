import { DOCUMENT } from '@angular/common';
import { InjectionToken, inject } from '@angular/core';
import type { DetalleTerritorialV1 } from '@contratos/generated/ts/detalle_territorial.v1';
import type { MapaTerritorialV1 } from '@contratos/generated/ts/mapa_territorial.v1';
import type { TerritoriosGeojsonV1 } from '@contratos/generated/ts/territorios_geojson.v1';

import { SupabaseService } from '../../../../compartido/clientes/supabase.service';
import {
  verificarDetalle,
  verificarGeojson,
  verificarMapa,
  type ArgumentosAgregados,
  type ArgumentosDetalle,
  type ArgumentosGeojson,
} from './mapa-territorial.logica';

export interface CodigoCatalogo {
  readonly codigo: string;
  readonly descripcion: string;
}

/**
 * Lo que la pantalla del mapa territorial necesita de la base: las tres RPC (validador o administrador; la base
 * comprueba el rol y la RLS es la barrera) y el catálogo de códigos para el filtro. Toda respuesta llega ya verificada
 * contra su JSON Schema y la coherencia de privacidad (fallo cerrado, `ErrorFormaTerritorial`). Los specs lo sustituyen
 * por un doble.
 */
export interface PuertoMapaTerritorial {
  geojson(argumentos: ArgumentosGeojson): Promise<TerritoriosGeojsonV1>;
  agregados(argumentos: ArgumentosAgregados): Promise<MapaTerritorialV1>;
  detalle(argumentos: ArgumentosDetalle): Promise<DetalleTerritorialV1>;
  codigos(): Promise<readonly CodigoCatalogo[]>;
}

/** Respuesta de PostgREST: `data` se trata como desconocida hasta pasar la verificación (fallo cerrado). */
interface RespuestaRpc {
  readonly data: unknown;
  readonly error: unknown;
}

/** Las tres RPC con sus argumentos tipados por `Database`; en producción, `SupabaseService.cliente.rpc`. */
export interface LlamadasRpc {
  territorios_geojson(argumentos: ArgumentosGeojson): PromiseLike<RespuestaRpc>;
  mapa_territorial_reportes(argumentos: ArgumentosAgregados): PromiseLike<RespuestaRpc>;
  detalle_territorial_reportes(argumentos: ArgumentosDetalle): PromiseLike<RespuestaRpc>;
}

/**
 * Adaptador PostgREST del puerto. Las geometrías se guardan por sesión (`ciudad|nivel|padre`): no cambian con los
 * filtros y el nivel 3 completo pesa cientos de kB. Una carga que falla se olvida para reintentar. Un error de la base
 * se lanza tal cual (con su `code`) y la pantalla lo traduce a `MAPT-*`.
 */
export function adaptadorRpc(llamadas: LlamadasRpc, catalogo: () => Promise<readonly CodigoCatalogo[]>): PuertoMapaTerritorial {
  const geometrias = new Map<string, Promise<TerritoriosGeojsonV1>>();
  const rpc = async <T>(llamar: () => PromiseLike<RespuestaRpc>, verificar: (json: unknown) => Promise<T>): Promise<T> => {
    const { data, error } = await llamar();
    if (error) throw error;
    return verificar(data);
  };
  return {
    geojson(argumentos) {
      const clave = `${argumentos.p_ciudad_id}|${argumentos.p_nivel}|${argumentos.p_padre_id ?? ''}`;
      let pendiente = geometrias.get(clave);
      if (!pendiente) {
        pendiente = rpc(() => llamadas.territorios_geojson(argumentos), verificarGeojson).catch((error: unknown) => {
          geometrias.delete(clave);
          throw error;
        });
        geometrias.set(clave, pendiente);
      }
      return pendiente;
    },
    agregados: (argumentos) => rpc(() => llamadas.mapa_territorial_reportes(argumentos), verificarMapa),
    detalle: (argumentos) => rpc(() => llamadas.detalle_territorial_reportes(argumentos), verificarDetalle),
    codigos: catalogo,
  };
}

export const PUERTO_MAPA_TERRITORIAL = new InjectionToken<PuertoMapaTerritorial>('PUERTO_MAPA_TERRITORIAL', {
  providedIn: 'root',
  factory: () => {
    const supabase = inject(SupabaseService);
    return adaptadorRpc(
      {
        territorios_geojson: (argumentos) => supabase.cliente.rpc('territorios_geojson', argumentos),
        mapa_territorial_reportes: (argumentos) => supabase.cliente.rpc('mapa_territorial_reportes', argumentos),
        detalle_territorial_reportes: (argumentos) => supabase.cliente.rpc('detalle_territorial_reportes', argumentos),
      },
      async () => {
        const { data, error } = await supabase.cliente.from('infracciones').select('codigo, descripcion').eq('vigente', true).order('codigo');
        if (error) throw error;
        return (data ?? []).map((i) => ({ codigo: i.codigo, descripcion: i.descripcion }));
      },
    );
  },
});

/** Entrega un archivo de texto al navegador (Blob + enlace con `download`); los specs lo sustituyen. */
export type DescargarArchivo = (nombre: string, contenido: string, tipo: string) => void;

export const DESCARGAR_ARCHIVO = new InjectionToken<DescargarArchivo>('DESCARGAR_ARCHIVO', {
  providedIn: 'root',
  factory: () => {
    const documento = inject(DOCUMENT);
    return (nombre, contenido, tipo) => {
      const url = URL.createObjectURL(new Blob([contenido], { type: tipo }));
      const enlace = documento.createElement('a');
      enlace.href = url;
      enlace.download = nombre;
      documento.body.appendChild(enlace);
      enlace.click();
      enlace.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    };
  },
});

/** Retardo antes de consultar tras un cambio de filtros (los specs lo ponen en 0). */
export const RETARDO_FILTROS_MS = new InjectionToken<number>('RETARDO_FILTROS_MS', { providedIn: 'root', factory: () => 300 });
