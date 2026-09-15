import type { ClienteSupabase } from './supabase.service';

export const BUCKET_DERIVADAS = 'evidencias-derivadas';

/**
 * Motivo enviado a `registrar_acceso_evidencia()` al ver una derivada. Válido en las dos versiones de
 * la función: en la del lote 18 es el valor por defecto (`motivo_codigo` de la cadena) y en la de
 * NeuralMask (0099) las derivadas ignoran el motivo, que solo se exige para originales.
 */
export const MOTIVO_CONSULTA = 'consulta';

/** La base no registró el acceso: por custodia (L09) la imagen no se descarga. */
export class AccesoNoRegistrado extends Error {
  constructor(readonly causa: unknown = null) {
    super('acceso_no_registrado');
    this.name = 'AccesoNoRegistrado';
  }
}

/** Storage no entregó el objeto aunque el acceso quedó registrado. */
export class DescargaFallida extends Error {
  constructor(readonly causa: unknown = null) {
    super('descarga_fallida');
    this.name = 'DescargaFallida';
  }
}

/**
 * Descarga una evidencia DERIVADA dejando rastro primero: `registrar_acceso_evidencia()` emite
 * `evidencia_accedida` en la cadena y una fila en `auditoria_log`, y solo si responde con la fila del
 * bucket de derivadas se pide el binario, con la ruta que devuelve la base. Nunca descarga del bucket
 * de originales. La lectura del objeto sigue pasando por la RLS de Storage con el JWT.
 */
export async function descargarDerivadaRegistrada(cliente: ClienteSupabase, evidenciaId: string): Promise<Blob> {
  let fila: { bucket: string; ruta_storage: string } | undefined;
  try {
    const { data, error } = await cliente.rpc('registrar_acceso_evidencia', {
      p_evidencia_id: evidenciaId,
      p_motivo: MOTIVO_CONSULTA,
    });
    if (error) throw new AccesoNoRegistrado(error);
    fila = data?.[0];
  } catch (e) {
    throw e instanceof AccesoNoRegistrado ? e : new AccesoNoRegistrado(e);
  }
  if (!fila || fila.bucket !== BUCKET_DERIVADAS || !fila.ruta_storage) throw new AccesoNoRegistrado();

  try {
    const { data, error } = await cliente.storage.from(BUCKET_DERIVADAS).download(fila.ruta_storage);
    if (error || !data) throw new DescargaFallida(error);
    return data;
  } catch (e) {
    throw e instanceof DescargaFallida ? e : new DescargaFallida(e);
  }
}
