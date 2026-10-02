import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { SupabaseService } from '../../../../compartido/clientes/supabase.service';
import { DETALLE_EJEMPLO, GEOJSON_BARRIOS_C14, MAPA_BARRIOS_C14, RESUMEN_EJEMPLO } from './mapa-territorial.fixtures';
import { ErrorFormaTerritorial, traducirErrorTerritorial, type ArgumentosAgregados, type ArgumentosDetalle, type ArgumentosGeojson } from './mapa-territorial.logica';
import { DESCARGAR_ARCHIVO, PUERTO_MAPA_TERRITORIAL, RETARDO_FILTROS_MS, adaptadorRpc, type LlamadasRpc } from './puerto-mapa-territorial';

const GEOJSON_ARGS: ArgumentosGeojson = { p_ciudad_id: '05001', p_nivel: 3, p_padre_id: 'M05001-C14' };
const AGREGADOS_ARGS: ArgumentosAgregados = {
  p_ciudad_id: '05001',
  p_nivel: 3,
  p_padre_id: 'M05001-C14',
  p_desde: '2026-08-29',
  p_hasta: '2026-09-27',
  p_origenes: ['real', 'sin_origen'],
};
const DETALLE_ARGS: ArgumentosDetalle = { p_territorio_id: 'M05001-C14-B1403', p_desde: '2026-08-29', p_hasta: '2026-09-27', p_origenes: ['real', 'sin_origen'] };

/** Llamadas falsas que devuelven los ejemplos del contrato (o lo que se pida) con la forma de PostgREST. */
function llamadas(respuestas: Partial<Record<keyof LlamadasRpc, { data: unknown; error: unknown }>> = {}) {
  const ok = (data: unknown) => Promise.resolve({ data, error: null });
  return {
    territorios_geojson: vi.fn((_: ArgumentosGeojson) => (respuestas.territorios_geojson ? Promise.resolve(respuestas.territorios_geojson) : ok(GEOJSON_BARRIOS_C14))),
    mapa_territorial_reportes: vi.fn((_: ArgumentosAgregados) => (respuestas.mapa_territorial_reportes ? Promise.resolve(respuestas.mapa_territorial_reportes) : ok(MAPA_BARRIOS_C14))),
    resumen_territorial_reportes: vi.fn((_: ArgumentosAgregados) => (respuestas.resumen_territorial_reportes ? Promise.resolve(respuestas.resumen_territorial_reportes) : ok(RESUMEN_EJEMPLO))),
    detalle_territorial_reportes: vi.fn((_: ArgumentosDetalle) => (respuestas.detalle_territorial_reportes ? Promise.resolve(respuestas.detalle_territorial_reportes) : ok(DETALLE_EJEMPLO))),
  };
}

describe('adaptador PostgREST del mapa territorial', () => {
  it('llama a cada RPC con sus argumentos tipados y devuelve la respuesta verificada', async () => {
    const dobles = llamadas();
    const puerto = adaptadorRpc(dobles, async () => []);
    await expect(puerto.geojson(GEOJSON_ARGS)).resolves.toBe(GEOJSON_BARRIOS_C14);
    await expect(puerto.agregados(AGREGADOS_ARGS)).resolves.toBe(MAPA_BARRIOS_C14);
    await expect(puerto.resumen(AGREGADOS_ARGS)).resolves.toBe(RESUMEN_EJEMPLO);
    await expect(puerto.detalle(DETALLE_ARGS)).resolves.toBe(DETALLE_EJEMPLO);
    expect(dobles.territorios_geojson).toHaveBeenCalledWith(GEOJSON_ARGS);
    expect(dobles.mapa_territorial_reportes).toHaveBeenCalledWith(AGREGADOS_ARGS);
    expect(dobles.resumen_territorial_reportes).toHaveBeenCalledWith(AGREGADOS_ARGS);
    expect(dobles.detalle_territorial_reportes).toHaveBeenCalledWith(DETALLE_ARGS);
    await expect(puerto.codigos()).resolves.toEqual([]);
  });

  it('guarda las geometrías por sesión (ciudad, nivel y padre) y olvida una carga fallida', async () => {
    let fallar = true;
    const dobles = llamadas();
    dobles.territorios_geojson.mockImplementation(() => Promise.resolve(fallar ? { data: null, error: { code: '42501' } } : { data: GEOJSON_BARRIOS_C14, error: null }));
    const puerto = adaptadorRpc(dobles, async () => []);
    await expect(puerto.geojson(GEOJSON_ARGS)).rejects.toEqual({ code: '42501' });
    fallar = false;
    await puerto.geojson(GEOJSON_ARGS);
    await puerto.geojson(GEOJSON_ARGS);
    expect(dobles.territorios_geojson).toHaveBeenCalledTimes(2);
    await puerto.geojson({ p_ciudad_id: '05001', p_nivel: 2 }).catch(() => undefined);
    expect(dobles.territorios_geojson).toHaveBeenCalledTimes(3);
  });

  it('una respuesta con otra forma es MAPT-FORMA (fallo cerrado); un error de la base sale con su código para MAPT-*', async () => {
    const puerto = adaptadorRpc(llamadas({ mapa_territorial_reportes: { data: { version: 1 }, error: null }, detalle_territorial_reportes: { data: null, error: { code: '22023', message: 'origen_invalido' } } }), async () => []);
    const forma = await puerto.agregados(AGREGADOS_ARGS).catch((e: unknown) => e);
    expect(forma).toBeInstanceOf(ErrorFormaTerritorial);
    expect(traducirErrorTerritorial(forma).codigo).toBe('MAPT-FORMA');
    const filtro = await puerto.detalle(DETALLE_ARGS).catch((e: unknown) => e);
    expect(traducirErrorTerritorial(filtro)).toMatchObject({ codigo: 'MAPT-FILTRO' });
  });

  it('un resumen que no cumple el contrato o no cuadra con su total es MAPT-FORMA; su error de la base sale con su código', async () => {
    const descuadrado = { ...RESUMEN_EJEMPLO, n: RESUMEN_EJEMPLO.n + 1 };
    const puerto = adaptadorRpc(llamadas({ resumen_territorial_reportes: { data: descuadrado, error: null } }), async () => []);
    expect(traducirErrorTerritorial(await puerto.resumen(AGREGADOS_ARGS).catch((e: unknown) => e)).codigo).toBe('MAPT-FORMA');
    const sinEsquema = adaptadorRpc(llamadas({ resumen_territorial_reportes: { data: { version: 1 }, error: null } }), async () => []);
    expect(await sinEsquema.resumen(AGREGADOS_ARGS).catch((e: unknown) => e)).toBeInstanceOf(ErrorFormaTerritorial);
    const rol = adaptadorRpc(llamadas({ resumen_territorial_reportes: { data: null, error: { code: '42501', message: 'mapa_territorial_no_autorizado' } } }), async () => []);
    expect(traducirErrorTerritorial(await rol.resumen(AGREGADOS_ARGS).catch((e: unknown) => e)).codigo).toBe('MAPT-AUT');
  });

  it('una llamada que lanza en el acto se convierte en una promesa rechazada (y no queda en la caché)', async () => {
    const dobles = llamadas();
    dobles.territorios_geojson.mockImplementationOnce(() => {
      throw new TypeError('Failed to fetch');
    });
    const puerto = adaptadorRpc(dobles, async () => []);
    const error = await puerto.geojson(GEOJSON_ARGS).catch((e: unknown) => e);
    expect(traducirErrorTerritorial(error).codigo).toBe('MAPT-RED');
    await expect(puerto.geojson(GEOJSON_ARGS)).resolves.toBe(GEOJSON_BARRIOS_C14);
  });
});

describe('tokens del mapa territorial', () => {
  it('el puerto por defecto usa el cliente de Supabase: rpc tipada para las cuatro RPC y PostgREST para el catálogo vigente', async () => {
    const orden = vi.fn(async () => ({ data: [{ codigo: 'C.02', descripcion: 'x' }], error: null }));
    const eq = vi.fn(() => ({ order: orden }));
    const cliente = {
      rpc: vi.fn(async (funcion: string) => ({
        data:
          funcion === 'territorios_geojson'
            ? GEOJSON_BARRIOS_C14
            : funcion === 'mapa_territorial_reportes'
              ? MAPA_BARRIOS_C14
              : funcion === 'resumen_territorial_reportes'
                ? RESUMEN_EJEMPLO
                : DETALLE_EJEMPLO,
        error: null,
      })),
      from: vi.fn(() => ({ select: vi.fn(() => ({ eq })) })),
    };
    TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { cliente } }] });
    const puerto = TestBed.inject(PUERTO_MAPA_TERRITORIAL);
    await puerto.geojson(GEOJSON_ARGS);
    await puerto.agregados(AGREGADOS_ARGS);
    await puerto.resumen(AGREGADOS_ARGS);
    await puerto.detalle(DETALLE_ARGS);
    expect(cliente.rpc.mock.calls).toEqual([
      ['territorios_geojson', GEOJSON_ARGS],
      ['mapa_territorial_reportes', AGREGADOS_ARGS],
      ['resumen_territorial_reportes', AGREGADOS_ARGS],
      ['detalle_territorial_reportes', DETALLE_ARGS],
    ]);
    await expect(puerto.codigos()).resolves.toEqual([{ codigo: 'C.02', descripcion: 'x' }]);
    expect(cliente.from).toHaveBeenCalledWith('infracciones');
    expect(eq).toHaveBeenCalledWith('vigente', true);
    orden.mockResolvedValueOnce({ data: null, error: { message: 'x' } } as never);
    await expect(puerto.codigos()).rejects.toEqual({ message: 'x' });
    expect(TestBed.inject(RETARDO_FILTROS_MS)).toBe(300);
  });

  it('DESCARGAR_ARCHIVO entrega el texto como Blob con un enlace de descarga y libera la URL', async () => {
    const crear = vi.fn(() => 'blob:prueba');
    const liberar = vi.fn();
    const original = { crear: URL.createObjectURL, liberar: URL.revokeObjectURL };
    URL.createObjectURL = crear;
    URL.revokeObjectURL = liberar;
    const clics: string[] = [];
    const espia = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clics.push(`${this.download}|${this.getAttribute('href')}`);
    });
    try {
      TestBed.inject(DESCARGAR_ARCHIVO)('mapa.csv', 'a,b', 'text/csv');
      expect(clics).toEqual(['mapa.csv|blob:prueba']);
      expect(document.querySelector('a[download="mapa.csv"]')).toBeNull();
      await new Promise((resolver) => setTimeout(resolver, 0));
      expect(liberar).toHaveBeenCalledWith('blob:prueba');
    } finally {
      espia.mockRestore();
      URL.createObjectURL = original.crear;
      URL.revokeObjectURL = original.liberar;
    }
  });
});
