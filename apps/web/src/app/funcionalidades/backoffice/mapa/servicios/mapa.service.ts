import { Injectable, inject } from '@angular/core';

import { SupabaseService } from '../../../../compartido/clientes/supabase.service';
import {
  ErrorFormaMapa,
  esMapaCalorRespuesta,
  esMultiPoligono,
  sinCrs,
  type ArgumentosMapaCalor,
  type MultiPoligonoGeoJson,
  type RespuestaMapaCalor,
} from '../mapa-calor.logica';
import { esSerieRespuesta, type ArgumentosSerie, type FilaSerie } from '../serie-reportes.logica';

export interface CiudadConLimite {
  readonly codigoDane: string;
  readonly nombre: string;
  /** Límite como objeto GeoJSON sin `crs`, listo para `registerMap`. */
  readonly limite: MultiPoligonoGeoJson;
}

export interface CodigoInfraccion {
  readonly codigo: string;
  readonly descripcion: string;
}

/**
 * Lecturas del mapa de calor y las series con el JWT del validador o administrador (DA-14): las dos RPC
 * comprueban el rol en la base y la RLS es la barrera. Las ciudades con límite y el catálogo de códigos
 * salen por PostgREST. Toda respuesta pasa por su verificación de forma antes de devolverse: si no es la
 * del contrato se lanza `ErrorFormaMapa` y la pantalla no dibuja nada (fallo cerrado).
 */
@Injectable({ providedIn: 'root' })
export class MapaService {
  private readonly supabase = inject(SupabaseService);

  /** Ciudades con polígono publicado, por nombre; una con `limite` que no sea MultiPolygon se omite. */
  async ciudadesConLimite(): Promise<CiudadConLimite[]> {
    const { data, error } = await this.supabase.cliente.from('ciudades').select('codigo_dane, nombre, limite').not('limite', 'is', null).order('nombre');
    if (error) throw error;
    const ciudades: CiudadConLimite[] = [];
    for (const c of data ?? []) {
      if (esMultiPoligono(c.limite)) ciudades.push({ codigoDane: c.codigo_dane, nombre: c.nombre, limite: sinCrs(c.limite) });
    }
    return ciudades;
  }

  /** Códigos vigentes del catálogo normativo, para el filtro. */
  async codigos(): Promise<CodigoInfraccion[]> {
    const { data, error } = await this.supabase.cliente.from('infracciones').select('codigo, descripcion').eq('vigente', true).order('codigo');
    if (error) throw error;
    return (data ?? []).map((i) => ({ codigo: i.codigo, descripcion: i.descripcion }));
  }

  async mapaCalor(argumentos: ArgumentosMapaCalor): Promise<RespuestaMapaCalor> {
    const { data, error } = await this.supabase.cliente.rpc('mapa_calor_reportes', argumentos);
    if (error) throw error;
    if (!esMapaCalorRespuesta(data)) throw new ErrorFormaMapa('mapa_calor_reportes');
    return data;
  }

  async serie(argumentos: ArgumentosSerie): Promise<FilaSerie[]> {
    const { data, error } = await this.supabase.cliente.rpc('serie_reportes', argumentos);
    if (error) throw error;
    if (!esSerieRespuesta(data)) throw new ErrorFormaMapa('serie_reportes');
    return data;
  }
}
