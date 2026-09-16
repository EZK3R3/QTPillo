import { vi } from 'vitest';

import {
  AccesoNoRegistrado,
  BUCKET_DERIVADAS,
  DescargaFallida,
  MOTIVO_CONSULTA,
  descargarDerivadaRegistrada,
} from './acceso-evidencia';
import type { ClienteSupabase } from './supabase.service';

/** A-02 / L09 — toda descarga de una derivada deja rastro ANTES de pedir el binario. */

const EVIDENCIA = '22222222-2222-4222-8222-222222222222';
const RUTA = `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/${EVIDENCIA}.jpg`;

interface Falso {
  rpc?: () => Promise<{ data: unknown; error: unknown }>;
  download?: () => Promise<{ data: Blob | null; error: unknown }>;
}

function clienteFalso(op: Falso = {}) {
  const orden: string[] = [];
  const rpc = vi.fn(async (nombre: string, args: Record<string, unknown>) => {
    orden.push(`rpc:${nombre}`);
    return op.rpc ? op.rpc() : { data: [{ bucket: BUCKET_DERIVADAS, ruta_storage: RUTA, ttl_segundos: 300 }], error: null };
    void args;
  });
  const download = vi.fn(async (ruta: string) => {
    orden.push(`download:${ruta}`);
    return op.download ? op.download() : { data: new Blob([new Uint8Array(4)], { type: 'image/jpeg' }), error: null };
  });
  const from = vi.fn((bucket: string) => {
    orden.push(`from:${bucket}`);
    return { download };
  });
  const cliente = { rpc, storage: { from } } as unknown as ClienteSupabase;
  return { cliente, rpc, from, download, orden };
}

describe('descargarDerivadaRegistrada', () => {
  it('registra el acceso con el motivo «consulta» y después descarga la ruta que devuelve la base', async () => {
    const f = clienteFalso();
    const blob = await descargarDerivadaRegistrada(f.cliente, EVIDENCIA);
    expect(blob.size).toBe(4);
    expect(f.orden).toEqual(['rpc:registrar_acceso_evidencia', `from:${BUCKET_DERIVADAS}`, `download:${RUTA}`]);
    expect(f.rpc).toHaveBeenCalledWith('registrar_acceso_evidencia', { p_evidencia_id: EVIDENCIA, p_motivo: MOTIVO_CONSULTA });
    expect(MOTIVO_CONSULTA).toBe('consulta');
  });

  it('si la RPC responde con error no descarga y lanza AccesoNoRegistrado', async () => {
    const f = clienteFalso({ rpc: async () => ({ data: null, error: { code: 'P0001', message: 'acceso_denegado' } }) });
    await expect(descargarDerivadaRegistrada(f.cliente, EVIDENCIA)).rejects.toBeInstanceOf(AccesoNoRegistrado);
    expect(f.download).not.toHaveBeenCalled();
    expect(f.from).not.toHaveBeenCalled();
  });

  it('si la RPC rechaza (sin red) no descarga', async () => {
    const f = clienteFalso({
      rpc: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    await expect(descargarDerivadaRegistrada(f.cliente, EVIDENCIA)).rejects.toBeInstanceOf(AccesoNoRegistrado);
    expect(f.download).not.toHaveBeenCalled();
  });

  it('sin fila o con una fila del bucket de originales no descarga', async () => {
    for (const data of [[], null, [{ bucket: 'evidencias-originales', ruta_storage: RUTA, ttl_segundos: 60 }]]) {
      const f = clienteFalso({ rpc: async () => ({ data, error: null }) });
      await expect(descargarDerivadaRegistrada(f.cliente, EVIDENCIA)).rejects.toBeInstanceOf(AccesoNoRegistrado);
      expect(f.download).not.toHaveBeenCalled();
    }
  });

  it('acceso registrado pero Storage falla: DescargaFallida (distinto del registro)', async () => {
    const f = clienteFalso({ download: async () => ({ data: null, error: { message: 'Object not found' } }) });
    await expect(descargarDerivadaRegistrada(f.cliente, EVIDENCIA)).rejects.toBeInstanceOf(DescargaFallida);
    expect(f.rpc).toHaveBeenCalledTimes(1);
  });
});
