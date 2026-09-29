import { signal } from '@angular/core';
import { vi } from 'vitest';

import { SesionService } from '../../../compartido/clientes/sesion.service';
import { AdminService, type PerfilUsuarioAdmin } from '../servicios/admin.service';
import { AdminRolesComponent } from './admin-roles.component';
import { TAMANO_PAGINA_ROLES } from './roles.logica';
import { montarComponente, proveedorDialogo } from './pruebas-admin.fixtures';

const YO = '00000000-0000-4000-8000-000000000001';
const OTRO = '00000000-0000-4000-8000-000000000002';

/** `cantidad` cuentas: la primera (YO) es la administradora en sesión; el resto completan la lista. */
function perfiles(cantidad: number): PerfilUsuarioAdmin[] {
  const base: PerfilUsuarioAdmin[] = [
    { id: YO, alias: 'admin', rol: 'administrador', activo: true },
    { id: OTRO, alias: 'vale', rol: 'ciudadano', activo: true },
  ];
  const resto = Array.from({ length: Math.max(0, cantidad - base.length) }, (_, i) => ({
    id: `00000000-0000-4000-8000-00000000${String(i + 10).padStart(4, '0')}`,
    alias: `cuenta-${i + 3}`,
    rol: 'validador' as const,
    activo: i % 2 === 0,
  }));
  return [...base, ...resto];
}

function servicioFalso(todos = perfiles(2)) {
  return {
    paginaPerfiles: vi.fn(async (pagina = 0) => {
      const desde = pagina * TAMANO_PAGINA_ROLES;
      const filas = todos.slice(desde, desde + TAMANO_PAGINA_ROLES);
      return { filas, hayMas: desde + filas.length < todos.length };
    }),
    cambiarRol: vi.fn(async () => undefined),
  };
}

async function montar(confirma = true, servicio = servicioFalso()) {
  const montaje = await montarComponente(AdminRolesComponent, [
    proveedorDialogo(confirma),
    { provide: AdminService, useValue: servicio },
    { provide: SesionService, useValue: { uid: signal(YO) } },
  ]);
  return { ...montaje, servicio };
}

function elegir(raiz: HTMLElement, id: string, rol: string): void {
  const selector = raiz.querySelector<HTMLSelectElement>(`#rol-${id}`);
  if (!selector) throw new Error(`sin selector de ${id}`);
  selector.value = rol;
  selector.dispatchEvent(new Event('change'));
}

describe('AdminRolesComponent', () => {
  it('lista cada cuenta como unidad (identidad, insignia y rol) y deshabilita el selector propio', async () => {
    const { porTestid, raiz } = await montar();
    expect(porTestid('tabla-roles')?.querySelectorAll('tbody tr')).toHaveLength(2);
    const filaPropia = raiz.querySelector<HTMLSelectElement>(`#rol-${YO}`)?.closest('tr');
    expect(filaPropia?.querySelector('.alias')?.textContent).toContain('admin');
    expect(filaPropia?.querySelector('.insignia')?.textContent).toContain('Activa');
    expect(raiz.querySelector<HTMLSelectElement>(`#rol-${YO}`)?.disabled).toBe(true);
    expect(raiz.querySelector(`#rol-${YO}`)?.parentElement?.textContent).toContain('(tú)');
    expect(raiz.querySelector<HTMLSelectElement>(`#rol-${OTRO}`)?.disabled).toBe(false);
    expect(porTestid('btn-aplicar-rol')).toBeNull();
  });

  it('muestra el estado como insignia Activa/Inactiva, no como texto crudo «Sí»/«No»', async () => {
    const servicio = servicioFalso([
      { id: YO, alias: 'admin', rol: 'administrador', activo: true },
      { id: OTRO, alias: 'vale', rol: 'ciudadano', activo: false },
    ]);
    const { porTestid } = await montar(true, servicio);
    const insignias = [...porTestid('tabla-roles')!.querySelectorAll('.insignia')].map((n) => n.textContent?.trim());
    expect(insignias).toEqual(['Activa', 'Inactiva']);
    expect(porTestid('tabla-roles')?.textContent).not.toContain('Sí');
  });

  it('abre con la primera página de 10, su indicador y las flechas correctas', async () => {
    const { raiz, porTestid, servicio } = await montar(true, servicioFalso(perfiles(11)));
    expect(servicio.paginaPerfiles).toHaveBeenCalledWith(0);
    expect(porTestid('tabla-roles')?.querySelectorAll('tbody tr')).toHaveLength(10);
    expect(raiz.querySelector('.paginacion .nota')?.textContent).toContain('Página 1 · 10 por página');
    expect(porTestid<HTMLButtonElement>('btn-pagina-anterior')?.disabled).toBe(true);
    expect(porTestid<HTMLButtonElement>('btn-pagina-siguiente')?.disabled).toBe(false);
  });

  it('Siguiente avanza y Anterior retrocede; las cuentas no se duplican ni se pierden', async () => {
    const { raiz, porTestid, pulsar, servicio } = await montar(true, servicioFalso(perfiles(11)));
    const ids = () => [...raiz.querySelectorAll('[data-testid="tabla-roles"] tbody tr')].map((tr) => tr.querySelector('select')?.id);
    const primera = ids();
    expect(primera).toHaveLength(10);
    await pulsar('btn-pagina-siguiente');
    expect(servicio.paginaPerfiles).toHaveBeenLastCalledWith(1);
    const segunda = ids();
    expect(segunda).toHaveLength(1);
    expect(segunda.some((id) => primera.includes(id))).toBe(false);
    expect(raiz.querySelector('.paginacion .nota')?.textContent).toContain('Página 2 · 10 por página');
    expect(porTestid<HTMLButtonElement>('btn-pagina-siguiente')?.disabled).toBe(true);
    await pulsar('btn-pagina-anterior');
    expect(servicio.paginaPerfiles).toHaveBeenLastCalledWith(0);
    expect(ids()).toEqual(primera);
    expect(porTestid<HTMLButtonElement>('btn-pagina-anterior')?.disabled).toBe(true);
  });

  it('con 10 cuentas o menos ambas flechas quedan deshabilitadas', async () => {
    const { porTestid } = await montar(true, servicioFalso(perfiles(10)));
    expect(porTestid<HTMLButtonElement>('btn-pagina-anterior')?.disabled).toBe(true);
    expect(porTestid<HTMLButtonElement>('btn-pagina-siguiente')?.disabled).toBe(true);
  });

  it('una página sin filas avisa que no hay más, sin error, y deshabilita Siguiente', async () => {
    const servicio = {
      paginaPerfiles: vi.fn(async (pagina = 0) => (pagina === 0 ? { filas: perfiles(10), hayMas: true } : { filas: [], hayMas: false })),
      cambiarRol: vi.fn(async () => undefined),
    };
    const { porTestid, pulsar } = await montar(true, servicio);
    await pulsar('btn-pagina-siguiente');
    expect(porTestid('tabla-roles')?.textContent).toContain('No hay más filas en esta página.');
    expect(porTestid('admin-aviso')).toBeNull();
    expect(porTestid<HTMLButtonElement>('btn-pagina-siguiente')?.disabled).toBe(true);
    expect(porTestid<HTMLButtonElement>('btn-pagina-anterior')?.disabled).toBe(false);
  });

  it('un fallo de carga avisa y no deja datos viejos presentados como actuales', async () => {
    const servicio = {
      paginaPerfiles: vi.fn(async (pagina = 0) => {
        if (pagina === 0) return { filas: perfiles(10), hayMas: true };
        throw { message: 'Failed to fetch' };
      }),
      cambiarRol: vi.fn(async () => undefined),
    };
    const { porTestid, pulsar } = await montar(true, servicio);
    await pulsar('btn-pagina-siguiente');
    expect(porTestid('admin-aviso')?.textContent).toContain('No pudimos cargar los roles');
    expect(porTestid('tabla-roles')?.textContent).toContain('No hay más filas en esta página.');
    expect(porTestid<HTMLButtonElement>('btn-pagina-siguiente')?.disabled).toBe(true);
    expect(porTestid<HTMLButtonElement>('btn-pagina-anterior')?.disabled).toBe(false);
  });

  it('el pendiente sobrevive a la paginación y aplicar conserva la página y lo limpia', async () => {
    const { raiz, refrescar, porTestid, pulsar, servicio } = await montar(true, servicioFalso(perfiles(11)));
    elegir(raiz, OTRO, 'validador');
    await refrescar();
    expect(porTestid('btn-aplicar-rol')).not.toBeNull();
    await pulsar('btn-pagina-siguiente');
    await pulsar('btn-pagina-anterior');
    expect(raiz.querySelector<HTMLSelectElement>(`#rol-${OTRO}`)?.value).toBe('validador');
    expect(porTestid('btn-aplicar-rol')).not.toBeNull();
    await pulsar('btn-aplicar-rol');
    expect(servicio.cambiarRol).toHaveBeenCalledWith(OTRO, 'validador');
    expect(servicio.paginaPerfiles).toHaveBeenLastCalledWith(0);
    expect(porTestid('admin-aviso')?.textContent).toContain('Validador');
    expect(porTestid('btn-aplicar-rol')).toBeNull();
  });

  it('aplicar un cambio conserva los pendientes de las demás cuentas', async () => {
    const lista = perfiles(11);
    const { raiz, refrescar, todos, pulsar, servicio } = await montar(true, servicioFalso(lista));
    elegir(raiz, OTRO, 'validador');
    await refrescar();
    elegir(raiz, lista[2]!.id, 'administrador');
    await refrescar();
    expect(todos('btn-aplicar-rol')).toHaveLength(2);
    await pulsar('btn-aplicar-rol');
    expect(servicio.cambiarRol).toHaveBeenCalledWith(OTRO, 'validador');
    expect(servicio.cambiarRol).not.toHaveBeenCalledWith(lista[2]!.id, 'administrador');
    expect(todos('btn-aplicar-rol')).toHaveLength(1);
    expect(raiz.querySelector<HTMLSelectElement>(`#rol-${lista[2]!.id}`)?.value).toBe('administrador');
  });

  it('elegir el mismo rol no habilita «Aplicar»', async () => {
    const { raiz, refrescar, porTestid } = await montar();
    elegir(raiz, OTRO, 'ciudadano');
    await refrescar();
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

    elegir(raiz, OTRO, 'validador');
    await refrescar();
    await pulsar('btn-aplicar-rol');
    expect(servicio.cambiarRol).not.toHaveBeenCalled();
  });

  it('un UPDATE filtrado por la RLS se muestra como ADM-SIN-FILA', async () => {
    const servicio = servicioFalso();
    servicio.cambiarRol.mockRejectedValue({ message: 'sin_fila' });
    const { raiz, refrescar, pulsar, porTestid } = await montar(true, servicio);
    elegir(raiz, OTRO, 'administrador');
    await refrescar();
    await pulsar('btn-aplicar-rol');
    expect(porTestid('admin-aviso')?.textContent).toContain('ADM-SIN-FILA');
  });

  it('sin cuentas muestra el estado vacío en la primera página', async () => {
    const { porTestid } = await montar(true, servicioFalso([]));
    expect(porTestid('estado-vacio')?.textContent).toContain('Sin datos');
  });
});
