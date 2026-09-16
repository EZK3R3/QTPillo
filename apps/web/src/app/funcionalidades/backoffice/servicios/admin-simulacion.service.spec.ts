import { TestBed } from '@angular/core/testing';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { clienteSupabaseFalso, fallo, filas, type ResponderFalso } from '../admin/cliente-supabase.fixtures';
import { AdminSimulacionService, TAMANO_PAGINA_SIMULACION } from './admin-simulacion.service';

/** E6.2 — candidatas pendientes del worker y reserva por RPC, nunca UPDATE de `analisis`; el autor no sale del servicio (web.md §8). */
function montar(responder: ResponderFalso) {
  const { supabase, consultas } = clienteSupabaseFalso(responder);
  TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: supabase }] });
  return { servicio: TestBed.inject(AdminSimulacionService), consultas };
}

const analisis = (n: number) => ({ id: `a${n}`, reporte_id: `r${n}`, version: 1, creado_en: `2026-09-15T10:${String(n).padStart(2, '0')}:00Z` });

describe('AdminSimulacionService', () => {
  it('pendientes filtra estado pendiente y consumidor worker, pide una fila extra y corta la página', async () => {
    const { servicio, consultas } = montar(() => filas(Array.from({ length: TAMANO_PAGINA_SIMULACION + 1 }, (_, i) => analisis(i))));
    const pagina = await servicio.pendientes(1);
    expect(pagina.filas).toHaveLength(TAMANO_PAGINA_SIMULACION);
    expect(pagina.hayMas).toBe(true);
    expect(pagina.filas[0]).toEqual({ id: 'a0', reporteId: 'r0', version: 1, creadoEn: '2026-09-15T10:00:00Z' });
    expect(consultas[0]).toMatchObject({
      tabla: 'analisis',
      operacion: 'select',
      columnas: 'id, reporte_id, version, creado_en',
      filtros: [
        { operador: 'eq', columna: 'estado', valor: 'pendiente' },
        { operador: 'eq', columna: 'consumidor', valor: 'worker' },
      ],
      ordenes: [
        { columna: 'creado_en', ascendente: true },
        { columna: 'id', ascendente: true },
      ],
      rango: [TAMANO_PAGINA_SIMULACION, 2 * TAMANO_PAGINA_SIMULACION],
    });
    expect(String(consultas[0]?.columnas)).not.toMatch(/autor|reportes/);
  });

  it('sin filas devuelve una página vacía sin más', async () => {
    const { servicio } = montar(() => filas([]));
    expect(await servicio.pendientes()).toEqual({ filas: [], hayMas: false });
  });

  it('reservar es la RPC reservar_analisis_simulacion y traduce no reservable e inexistente', async () => {
    const { servicio, consultas } = montar(() => filas(null));
    await expect(servicio.reservar('a1')).resolves.toBeUndefined();
    expect(consultas[0]).toMatchObject({ rpc: 'reservar_analisis_simulacion', argumentos: { p_analisis_id: 'a1' }, operacion: 'rpc' });
    for (const [error, codigo] of [
      [{ code: '22023', message: 'analisis_no_reservable: solo se reserva una corrida pendiente del worker (en_proceso, worker)' }, 'ADM-NO-RESERVABLE'],
      [{ code: 'P0002', message: 'analisis_inexistente: a1' }, 'ADM-SIN-FILA'],
      [{ code: '42501', message: 'reservar_analisis_simulacion_no_autorizado: solo la administracion reserva corridas' }, 'ADM-ROL'],
    ] as const) {
      TestBed.resetTestingModule();
      const roto = montar(() => fallo(error));
      await expect(roto.servicio.reservar('a1')).rejects.toMatchObject({ codigo });
    }
  });
});
