import { vi } from 'vitest';

import { AdminService, type InfraccionAdmin, type LiteralAdmin, type ReglaAdmin } from '../servicios/admin.service';
import { AdminCatalogosComponent } from './admin-catalogos.component';
import { montarComponente, proveedorDialogo } from './pruebas-admin.fixtures';

const INFRACCIONES: InfraccionAdmin[] = [
  { codigo: 'C.02', descripcion: 'Estacionar en sitios prohibidos', categoria: 'C', vigente: true, verificado: true },
  { codigo: 'C.14', descripcion: 'Pico y placa', categoria: 'C', vigente: true, verificado: false },
];
const LITERALES: LiteralAdmin[] = [{ codigo_infraccion: 'C.24', literal: 'e', descripcion: 'Sin casco', verificado: false }];
const REGLAS: ReglaAdmin[] = [
  { id: 'r1', ciudad: 'Medellín', tipoVehiculo: 'particular', diaSemana: 1, posicionDigito: 'ultimo', digitos: [6, 9], horaInicio: '05:00:00', horaFin: '20:00:00', vigenteDesde: '2026-01-01', vigenteHasta: null, verificado: true },
];

function servicioFalso(datos = { infracciones: INFRACCIONES, literales: LITERALES, reglas: REGLAS }) {
  return {
    infracciones: vi.fn(async () => datos.infracciones),
    literales: vi.fn(async () => datos.literales),
    reglas: vi.fn(async () => datos.reglas),
    actualizarInfraccion: vi.fn(async () => undefined),
    actualizarLiteral: vi.fn(async () => undefined),
    actualizarRegla: vi.fn(async () => undefined),
  };
}

async function montar(confirma = true, servicio = servicioFalso()) {
  const montaje = await montarComponente(AdminCatalogosComponent, [proveedorDialogo(confirma), { provide: AdminService, useValue: servicio }]);
  return { ...montaje, servicio };
}

describe('AdminCatalogosComponent', () => {
  it('pinta las tres tablas con los data-testid históricos y los conmutadores con su estado', async () => {
    const { porTestid, raiz } = await montar();
    expect(porTestid('seccion-admin-catalogos')?.querySelector('h2')?.textContent?.trim()).toBe('Catálogos');
    expect(porTestid('tabla-infracciones')?.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(porTestid('tabla-literales')?.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(porTestid('tabla-reglas')?.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(raiz.querySelector('[aria-label="Verificado C.14"]')?.getAttribute('aria-checked')).toBe('false');
    expect(porTestid('tabla-reglas')?.textContent).toContain('lunes');
    expect(porTestid('tabla-reglas')?.textContent).toContain('6, 9 (ultimo)');
    expect(porTestid('estado-vacio')).toBeNull();
  });

  it('alternar «vigente» confirma, escribe solo ese campo, avisa el éxito y recarga', async () => {
    const { raiz, refrescar, porTestid, servicio } = await montar();
    raiz.querySelector<HTMLButtonElement>('[aria-label="Vigente C.02"]')?.click();
    await refrescar();
    await refrescar();
    expect(servicio.actualizarInfraccion).toHaveBeenCalledWith('C.02', { vigente: false });
    expect(porTestid('admin-aviso')?.getAttribute('data-tono')).toBe('success');
    expect(porTestid('admin-aviso')?.textContent).toContain('C.02');
    expect(servicio.infracciones).toHaveBeenCalledTimes(2);
  });

  it('literal y regla escriben con su clave; si la persona cancela no se escribe nada', async () => {
    const { raiz, refrescar, servicio } = await montar();
    raiz.querySelector<HTMLButtonElement>('[aria-label="Verificado C.24 literal e"]')?.click();
    await refrescar();
    await refrescar();
    expect(servicio.actualizarLiteral).toHaveBeenCalledWith('C.24', 'e', true);
    raiz.querySelector<HTMLButtonElement>('[aria-label="Verificada la regla de Medellín lunes"]')?.click();
    await refrescar();
    await refrescar();
    expect(servicio.actualizarRegla).toHaveBeenCalledWith('r1', false);

    const cancelado = await montar(false);
    cancelado.raiz.querySelector<HTMLButtonElement>('[aria-label="Vigente C.02"]')?.click();
    await cancelado.refrescar();
    expect(cancelado.servicio.actualizarInfraccion).not.toHaveBeenCalled();
    expect(cancelado.porTestid('admin-aviso')).toBeNull();
  });

  it('un rechazo de la base se muestra traducido (ADM-ROL) y se anuncia', async () => {
    const servicio = servicioFalso();
    servicio.actualizarRegla.mockRejectedValue({ code: '42501', message: 'new row violates row-level security policy' });
    const { raiz, refrescar, porTestid } = await montar(true, servicio);
    raiz.querySelector<HTMLButtonElement>('[aria-label="Verificada la regla de Medellín lunes"]')?.click();
    await refrescar();
    await refrescar();
    expect(porTestid('admin-aviso')?.getAttribute('data-tono')).toBe('danger');
    expect(porTestid('admin-aviso')?.textContent).toContain('ADM-ROL');
  });

  it('sin filas muestra el estado vacío honesto y con un fallo de carga, el aviso', async () => {
    const { porTestid } = await montar(true, servicioFalso({ infracciones: [], literales: [], reglas: [] }));
    expect(porTestid('estado-vacio')?.textContent).toContain('Sin datos');
    expect(porTestid('tabla-infracciones')).toBeNull();

    const roto = servicioFalso();
    roto.literales.mockRejectedValue({ message: 'Failed to fetch' });
    const conError = await montar(true, roto);
    expect(conError.porTestid('admin-aviso')?.textContent).toContain('ADM-RED');
  });
});
