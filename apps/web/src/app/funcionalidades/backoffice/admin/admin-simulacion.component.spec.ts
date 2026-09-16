import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { AdminSimulacionService, type AnalisisPendiente } from '../servicios/admin-simulacion.service';
import { AdminSimulacionComponent } from './admin-simulacion.component';
import { montarComponente, proveedorDialogo } from './pruebas-admin.fixtures';

const analisis = (n: number): AnalisisPendiente => ({
  id: `0000000${n}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`,
  reporteId: `0000000${n}-bbbb-4bbb-8bbb-bbbbbbbbbbbb`,
  version: 1,
  creadoEn: '2026-09-15T10:00:00Z',
});

/** Uid de un autor que viajara en la fila: la tabla nunca lo muestra. */
const UID_AUTOR = '0000000c-cccc-4ccc-8ccc-cccccccccccc';

function servicioFalso(filas = [analisis(1), analisis(2)], hayMas = true) {
  return { pendientes: vi.fn(async () => ({ filas, hayMas })), reservar: vi.fn(async () => undefined) };
}

async function montar(confirma = true, servicio = servicioFalso()) {
  const montaje = await montarComponente(AdminSimulacionComponent, [provideRouter([]), proveedorDialogo(confirma), { provide: AdminSimulacionService, useValue: servicio }]);
  return { ...montaje, servicio };
}

describe('AdminSimulacionComponent', () => {
  it('muestra el aviso fijo de simulación, las corridas pendientes con enlace al expediente y la paginación', async () => {
    const { porTestid, todos, servicio } = await montar();
    expect(porTestid('aviso-simulacion')?.textContent).toMatch(/quedan como simulados/);
    expect(servicio.pendientes).toHaveBeenCalledWith(0);
    expect(porTestid('tabla-analisis-pendientes')?.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(porTestid('tabla-analisis-pendientes')?.querySelector('a')?.getAttribute('href')).toBe('/backoffice/00000001-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    expect(todos('btn-reservar-simulacion')).toHaveLength(2);
    expect(porTestid<HTMLButtonElement>('btn-pagina-anterior')?.disabled).toBe(true);
    expect(porTestid<HTMLButtonElement>('btn-pagina-siguiente')?.disabled).toBe(false);
  });

  it('no muestra la columna «Autor» ni el uid del autor, ni en el texto ni en atributos como title (web.md §8)', async () => {
    const conAutor = [{ ...analisis(1), autorId: UID_AUTOR } as AnalisisPendiente];
    const { porTestid } = await montar(true, servicioFalso(conAutor, false));
    const tabla = porTestid('tabla-analisis-pendientes');
    expect([...(tabla?.querySelectorAll('th') ?? [])].map((th) => th.textContent?.trim())).not.toContain('Autor');
    expect(tabla?.outerHTML).not.toContain(UID_AUTOR);
    expect(tabla?.outerHTML).not.toContain(UID_AUTOR.slice(0, 8));
  });

  it('reservar confirma con el aviso de simulado, llama a la RPC y recarga la página', async () => {
    const { todos, refrescar, porTestid, servicio } = await montar();
    todos<HTMLButtonElement>('btn-reservar-simulacion')[0]?.click();
    await refrescar();
    await refrescar();
    expect(servicio.reservar).toHaveBeenCalledWith('00000001-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    expect(porTestid('admin-aviso')?.textContent).toContain('reservada para el simulador');
    expect(servicio.pendientes).toHaveBeenCalledTimes(2);
  });

  it('cancelar no reserva; la paginación pide la página siguiente y vuelve', async () => {
    const { todos, refrescar, pulsar, servicio } = await montar(false);
    todos<HTMLButtonElement>('btn-reservar-simulacion')[0]?.click();
    await refrescar();
    expect(servicio.reservar).not.toHaveBeenCalled();
    await pulsar('btn-pagina-siguiente');
    expect(servicio.pendientes).toHaveBeenLastCalledWith(1);
    await pulsar('btn-pagina-anterior');
    expect(servicio.pendientes).toHaveBeenLastCalledWith(0);
  });

  it('una corrida que ya no es reservable se explica (ADM-NO-RESERVABLE)', async () => {
    const servicio = servicioFalso();
    servicio.reservar.mockRejectedValue({ code: '22023', message: 'analisis_no_reservable: solo se reserva una corrida pendiente del worker (en_proceso, worker)' });
    const { todos, refrescar, porTestid } = await montar(true, servicio);
    todos<HTMLButtonElement>('btn-reservar-simulacion')[0]?.click();
    await refrescar();
    await refrescar();
    expect(porTestid('admin-aviso')?.textContent).toContain('ADM-NO-RESERVABLE');
  });

  it('sin corridas pendientes muestra el estado vacío y el aviso sigue visible', async () => {
    const { porTestid } = await montar(true, servicioFalso([], false));
    expect(porTestid('estado-vacio')?.textContent).toContain('Sin datos');
    expect(porTestid('aviso-simulacion')).not.toBeNull();
  });
});
