import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { ImagenService, LIMITES_RESPALDO } from './imagen.service';

/** E5 — la redimensión y el tamaño máximo salen de `limites_captura()`, con respaldo del contrato. */

function montar(rpc: (nombre: string) => Promise<{ data: unknown; error: unknown }>, configurado = true) {
  const espia = vi.fn(rpc);
  TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { configurado, cliente: { rpc: espia } } }] });
  return { imagen: TestBed.inject(ImagenService), rpc: espia };
}

describe('ImagenService.cargarLimites', () => {
  it('lee max_px_lado, max_bytes, max_fotos y mime de limites_captura() y los expone', async () => {
    const valor = { max_bytes: 900_000, max_px_lado: 1600, max_fotos: 2, mime: ['image/jpeg'] };
    const { imagen, rpc } = montar(async () => ({ data: valor, error: null }));
    expect(imagen.limites()).toEqual(LIMITES_RESPALDO);
    expect(await imagen.cargarLimites()).toEqual(valor);
    expect(rpc).toHaveBeenCalledWith('limites_captura');
    expect(imagen.limites()).toEqual(valor);
  });

  it('consulta una sola vez aunque varias pantallas lo pidan', async () => {
    const { imagen, rpc } = montar(async () => ({ data: LIMITES_RESPALDO, error: null }));
    await Promise.all([imagen.cargarLimites(), imagen.cargarLimites()]);
    await imagen.cargarLimites();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('max_fotos nunca supera 3 aunque la base diga más', async () => {
    const { imagen } = montar(async () => ({ data: { ...LIMITES_RESPALDO, max_fotos: 5 }, error: null }));
    expect((await imagen.cargarLimites()).max_fotos).toBe(3);
  });

  it('si la RPC devuelve error o lanza, usa los valores del contrato', async () => {
    expect(await montar(async () => ({ data: null, error: { code: 'PGRST202' } })).imagen.cargarLimites()).toEqual(LIMITES_RESPALDO);
    TestBed.resetTestingModule();
    expect(
      await montar(async () => {
        throw new TypeError('Failed to fetch');
      }).imagen.cargarLimites(),
    ).toEqual(LIMITES_RESPALDO);
  });

  it('sin entorno configurado no consulta la base', async () => {
    const { imagen, rpc } = montar(async () => ({ data: null, error: null }), false);
    expect(await imagen.cargarLimites()).toEqual(LIMITES_RESPALDO);
    expect(rpc).not.toHaveBeenCalled();
  });
});
