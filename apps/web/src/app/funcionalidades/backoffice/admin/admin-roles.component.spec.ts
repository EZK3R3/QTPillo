import { signal } from '@angular/core';
import { vi } from 'vitest';

import { SesionService } from '../../../compartido/clientes/sesion.service';
import { AdminService, type PerfilUsuarioAdmin } from '../servicios/admin.service';
import { AdminRolesComponent } from './admin-roles.component';
import { montarComponente, proveedorDialogo } from './pruebas-admin.fixtures';

const YO = '00000000-0000-4000-8000-000000000001';
const OTRO = '00000000-0000-4000-8000-000000000002';
const PERFILES: PerfilUsuarioAdmin[] = [
  { id: YO, alias: 'admin', rol: 'administrador', activo: true },
  { id: OTRO, alias: 'vale', rol: 'ciudadano', activo: true },
];

function servicioFalso(perfiles = PERFILES) {
  return { perfilesUsuario: vi.fn(async () => perfiles), cambiarRol: vi.fn(async () => undefined) };
}

async function montar(confirma = true, servicio = servicioFalso()) {
  const montaje = await montarComponente(AdminRolesComponent, [
    proveedorDialogo(confirma),
    { provide: AdminService, useValue: servicio },
    { provide: SesionService, useValue: { uid: signal(YO) } },
  ]);
  return { ...montaje, servicio };
}

describe('AdminRolesComponent', () => {
  it('lista los perfiles y deshabilita el selector del propio rol', async () => {
    const { porTestid, raiz } = await montar();
    expect(porTestid('tabla-roles')?.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(raiz.querySelector<HTMLSelectElement>(`#rol-${YO}`)?.disabled).toBe(true);
    expect(raiz.querySelector(`#rol-${YO}`)?.parentElement?.textContent).toContain('(tú)');
    expect(raiz.querySelector<HTMLSelectElement>(`#rol-${OTRO}`)?.disabled).toBe(false);
    expect(porTestid('btn-aplicar-rol')).toBeNull();
  });

  it('elegir otro rol muestra «Aplicar»; aplicar confirma, escribe y recarga', async () => {
    const { raiz, refrescar, porTestid, pulsar, servicio } = await montar();
    const selector = raiz.querySelector<HTMLSelectElement>(`#rol-${OTRO}`);
    if (!selector) throw new Error('sin selector');
    selector.value = 'validador';
    selector.dispatchEvent(new Event('change'));
    await refrescar();
    expect(porTestid('btn-aplicar-rol')).not.toBeNull();
    await pulsar('btn-aplicar-rol');
    expect(servicio.cambiarRol).toHaveBeenCalledWith(OTRO, 'validador');
    expect(porTestid('admin-aviso')?.textContent).toContain('Validador');
    expect(servicio.perfilesUsuario).toHaveBeenCalledTimes(2);
    expect(porTestid('btn-aplicar-rol')).toBeNull();
  });

  it('un valor fuera de la lista se ignora y cancelar no escribe', async () => {
    const { raiz, refrescar, porTestid, pulsar, servicio } = await montar(false);
    const selector = raiz.querySelector<HTMLSelectElement>(`#rol-${OTRO}`);
    if (!selector) throw new Error('sin selector');
    const opcion = document.createElement('option');
    opcion.value = 'superusuario';
    selector.append(opcion);
    selector.value = 'superusuario';
    selector.dispatchEvent(new Event('change'));
    await refrescar();
    expect(porTestid('btn-aplicar-rol')).toBeNull();

    selector.value = 'validador';
    selector.dispatchEvent(new Event('change'));
    await refrescar();
    await pulsar('btn-aplicar-rol');
    expect(servicio.cambiarRol).not.toHaveBeenCalled();
  });

  it('un UPDATE filtrado por la RLS se muestra como ADM-SIN-FILA', async () => {
    const servicio = servicioFalso();
    servicio.cambiarRol.mockRejectedValue({ message: 'sin_fila' });
    const { raiz, refrescar, pulsar, porTestid } = await montar(true, servicio);
    const selector = raiz.querySelector<HTMLSelectElement>(`#rol-${OTRO}`);
    if (!selector) throw new Error('sin selector');
    selector.value = 'administrador';
    selector.dispatchEvent(new Event('change'));
    await refrescar();
    await pulsar('btn-aplicar-rol');
    expect(porTestid('admin-aviso')?.textContent).toContain('ADM-SIN-FILA');
  });

  it('sin perfiles muestra el estado vacío', async () => {
    const { porTestid } = await montar(true, servicioFalso([]));
    expect(porTestid('estado-vacio')?.textContent).toContain('Sin datos');
  });
});
