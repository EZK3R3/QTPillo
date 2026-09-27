import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import type { Provider } from '@angular/core';
import { Subject } from 'rxjs';
import { vi } from 'vitest';

import type { EventoCustodiaVista } from '../../../compartido/ui/evento-custodia.component';
import { montarComponente } from '../admin/pruebas-admin.fixtures';
import { ExpedienteService } from '../servicios/expediente.service';
import { HistorialesDialogoComponent, abrirHistorialActividad, abrirHistorialCadena, type DatosHistorialCustodia } from './historiales-dialogo.component';

/**
 * CA-cadena-custodia-colapsable — ventanas de los historiales: la de custodia pinta los eventos ya
 * cargados (sin otra lectura) y la de actividad pagina `auditoria_log` de 200 en 200 con conteo exacto,
 * conserva la página previa ante un fallo y ofrece reintento. `ExpedienteService` falso; sin red.
 */

const EVENTO_1: EventoCustodiaVista = {
  secuencia: 1,
  accion: 'reporte_creado',
  actorTipo: 'ciudadano',
  ocurridoEn: '2026-09-14T14:00:00Z',
  hash: 'a'.repeat(64),
  firmado: false,
  payload: {},
};
const EVENTO_2: EventoCustodiaVista = {
  secuencia: 2,
  accion: 'score_calculado',
  actorTipo: 'ia',
  ocurridoEn: '2026-09-14T14:05:00Z',
  hash: 'b'.repeat(64),
  firmado: false,
  payload: {},
};

const DATOS_CUSTODIA: DatosHistorialCustodia = {
  tipo: 'custodia',
  eventos: [EVENTO_1, EVENTO_2],
  integridad: { integra: true, eventos: 2, primeraRuptura: null, hashCabeza: 'b'.repeat(64) },
  firmas: {},
  contexto: {},
};

const fila = (id: number) => ({ id: String(id), accion: 'verify.publico', actorTipo: 'ciudadano', ocurridoEn: '2026-09-14T14:00:00Z', resultado: 'ok' });
const pagina = (cantidad: number, desde: number) => Array.from({ length: cantidad }, (_, i) => fila(desde + i));

function proveedores(datos: unknown, actividadOperativa: unknown): Provider[] {
  return [
    { provide: DIALOG_DATA, useValue: datos },
    { provide: DialogRef, useValue: { close: vi.fn() } },
    { provide: ExpedienteService, useValue: { actividadOperativa } },
  ];
}

describe('HistorialesDialogoComponent (CA-cadena-custodia-colapsable)', () => {
  it('la ventana de cadena pinta todos los eventos y no consulta actividad', async () => {
    const actividadOperativa = vi.fn(async () => {
      throw new Error('la cadena no debe consultar actividad');
    });
    const { raiz, todos } = await montarComponente(HistorialesDialogoComponent, proveedores(DATOS_CUSTODIA, actividadOperativa));
    expect(raiz.getAttribute('data-testid')).toBe('dialogo-historial-cadena');
    expect(raiz.textContent).toContain('Eventos encadenados');
    expect(todos('evento-custodia')).toHaveLength(2);
    expect(actividadOperativa).not.toHaveBeenCalled();
  });

  it('la ventana de cadena ordena del evento más reciente al más antiguo', async () => {
    const { todos } = await montarComponente(HistorialesDialogoComponent, proveedores(DATOS_CUSTODIA, vi.fn()));
    const eventos = todos('evento-custodia');
    expect(eventos).toHaveLength(2);
    expect(eventos[0].getAttribute('data-accion')).toBe('score_calculado');
    expect(eventos[1].getAttribute('data-accion')).toBe('reporte_creado');
  });

  it('la ventana de cadena vacía conserva el vacío explícito', async () => {
    const { raiz, todos } = await montarComponente(
      HistorialesDialogoComponent,
      proveedores({ ...DATOS_CUSTODIA, eventos: [] }, vi.fn()),
    );
    expect(todos('evento-custodia')).toHaveLength(0);
    expect(raiz.textContent).toContain('La cadena todavía no tiene eventos visibles.');
  });

  it('la ventana de actividad pagina de 200 e informa rango y total', async () => {
    const actividadOperativa = vi.fn(async (_reporteId: string, indice: number) =>
      indice === 0 ? { filas: pagina(200, 2), total: 201, pagina: 0 } : { filas: pagina(1, 1), total: 201, pagina: 1 },
    );
    const { raiz, porTestid, todos, pulsar, esperarA } = await montarComponente(
      HistorialesDialogoComponent,
      proveedores({ tipo: 'actividad', reporteId: 'r1' }, actividadOperativa),
    );
    expect(raiz.getAttribute('data-testid')).toBe('dialogo-historial-actividad');
    await esperarA(() => porTestid('pagina-actividad')?.textContent?.includes('1–200 de 201') ?? false);
    expect(porTestid<HTMLButtonElement>('actividad-anterior')?.disabled).toBe(true);
    expect(porTestid<HTMLButtonElement>('actividad-siguiente')?.disabled).toBe(false);
    expect(todos('actividad-operativa')).toHaveLength(1);
    expect(raiz.querySelectorAll('.punto-operativo')).toHaveLength(200);

    await pulsar('actividad-siguiente');
    await esperarA(() => porTestid('pagina-actividad')?.textContent?.includes('201–201 de 201') ?? false);
    expect(porTestid<HTMLButtonElement>('actividad-anterior')?.disabled).toBe(false);
    expect(porTestid<HTMLButtonElement>('actividad-siguiente')?.disabled).toBe(true);

    await pulsar('actividad-anterior');
    await esperarA(() => porTestid('pagina-actividad')?.textContent?.includes('1–200 de 201') ?? false);
  });

  it('una página que falla conserva la anterior, avisa y el reintento la recupera', async () => {
    const actividadOperativa = vi.fn();
    actividadOperativa.mockResolvedValueOnce({ filas: pagina(200, 2), total: 201, pagina: 0 });
    actividadOperativa.mockRejectedValueOnce(new Error('red'));
    actividadOperativa.mockResolvedValueOnce({ filas: pagina(1, 1), total: 201, pagina: 1 });
    const { raiz, porTestid, pulsar, esperarA } = await montarComponente(
      HistorialesDialogoComponent,
      proveedores({ tipo: 'actividad', reporteId: 'r1' }, actividadOperativa),
    );
    await esperarA(() => porTestid('pagina-actividad')?.textContent?.includes('1–200 de 201') ?? false);

    await pulsar('actividad-siguiente');
    await esperarA(() => porTestid('actividad-error') !== null);
    expect(porTestid('pagina-actividad')?.textContent?.trim()).toBe('1–200 de 201');
    expect(raiz.querySelectorAll('.punto-operativo')).toHaveLength(200);
    expect(porTestid('actividad-reintentar')).not.toBeNull();

    await pulsar('actividad-reintentar');
    await esperarA(() => porTestid('pagina-actividad')?.textContent?.includes('201–201 de 201') ?? false);
    expect(porTestid('actividad-error')).toBeNull();
  });
});

describe('abrirHistorial (CA-cadena-custodia-colapsable)', () => {
  it('deduplica solo la ventana del mismo tipo; la de otro tipo puede coexistir', () => {
    const instancia = Object.assign(Object.create(HistorialesDialogoComponent.prototype), { datos: { tipo: 'custodia' } });
    const open = vi.fn(() => ({ closed: new Subject() }));
    const dialog = { open, openDialogs: [{ componentInstance: instancia }] } as unknown as Dialog;

    expect(abrirHistorialCadena(dialog, DATOS_CUSTODIA)).toBeNull();
    expect(open).not.toHaveBeenCalled();
    expect(abrirHistorialActividad(dialog, { tipo: 'actividad', reporteId: 'r1' })).not.toBeNull();
    expect(open).toHaveBeenCalledTimes(1);
  });
});
