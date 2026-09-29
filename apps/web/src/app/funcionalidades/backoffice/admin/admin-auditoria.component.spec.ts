import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { AuditoriaService, type FilaAuditoria } from '../servicios/auditoria.service';
import { AdminAuditoriaComponent } from './admin-auditoria.component';
import { COLUMNAS_EXCLUIDAS_AUDITORIA, TAMANO_PAGINA_AUDITORIA, filtroInicial } from './auditoria.logica';
import { montarComponente, proveedorDialogo } from './pruebas-admin.fixtures';

const fila = (id: number, extra: Partial<FilaAuditoria> = {}): FilaAuditoria => ({
  id,
  ocurridoEn: '2026-09-15T10:00:00Z',
  actorTipo: 'administrador',
  rol: 'administrador',
  accion: 'perfil.publicado',
  objetoTipo: 'perfil_ejecucion',
  objetoId: '00000001-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  reporteId: null,
  resultado: 'ok',
  duracionMs: 12,
  ...extra,
});

function servicioFalso(filas = [fila(1), fila(2, { accion: 'evidencia.acceso', resultado: 'denegado', reporteId: '00000002-bbbb-4bbb-8bbb-bbbbbbbbbbbb', duracionMs: null })], hayMas = true) {
  return { pagina: vi.fn(async (_filtro: unknown, _pagina?: number) => ({ filas, hayMas })) };
}

async function montar(servicio = servicioFalso()) {
  const montaje = await montarComponente(AdminAuditoriaComponent, [provideRouter([]), proveedorDialogo(true), { provide: AuditoriaService, useValue: servicio }]);
  return { ...montaje, servicio };
}

describe('AdminAuditoriaComponent', () => {
  it('carga los últimos siete días y pinta la tabla sin ip, user_agent, actor_id ni detalle', async () => {
    const { porTestid, servicio } = await montar();
    const inicial = filtroInicial();
    expect(servicio.pagina).toHaveBeenCalledWith(inicial, 0);
    expect(porTestid<HTMLInputElement>('input-desde')?.value).toBe(inicial.desde);
    expect(porTestid<HTMLInputElement>('input-hasta')?.value).toBe(inicial.hasta);
    const tabla = porTestid('tabla-auditoria');
    expect(tabla?.querySelectorAll('tbody tr')).toHaveLength(2);
    const encabezados = [...(tabla?.querySelectorAll('th') ?? [])].map((th) => th.textContent?.trim().toLowerCase());
    for (const prohibida of COLUMNAS_EXCLUIDAS_AUDITORIA) expect(encabezados).not.toContain(prohibida);
    expect(tabla?.textContent).toContain('Perfil publicado');
    expect(tabla?.textContent).toContain('12 ms');
    expect(tabla?.querySelector('.denegado')?.textContent).toBe('denegado');
    expect(tabla?.querySelector('a')?.getAttribute('href')).toBe('/backoffice/00000002-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  });

  it('un rango inválido bloquea el filtro; uno válido reinicia la página y envía los filtros', async () => {
    const { escribir, pulsar, porTestid, servicio } = await montar();
    await escribir('input-desde', '2026-09-20');
    await escribir('input-hasta', '2026-09-01');
    expect(porTestid('error-rango-auditoria')?.textContent).toMatch(/posterior/);
    expect(porTestid<HTMLButtonElement>('btn-filtrar-auditoria')?.disabled).toBe(true);

    await escribir('input-desde', '2026-08-01');
    expect(porTestid('error-rango-auditoria')?.textContent).toMatch(/hasta 31 días/);

    await escribir('input-desde', '2026-08-15');
    expect(porTestid('error-rango-auditoria')).toBeNull();
    await escribir('input-accion', 'cliente_integracion.');
    await escribir('select-actor-tipo', 'integracion', 'change');
    await escribir('select-resultado', 'denegado', 'change');
    await pulsar('btn-pagina-siguiente');
    expect(servicio.pagina).toHaveBeenLastCalledWith(filtroInicial(), 1);
    await pulsar('btn-filtrar-auditoria');
    expect(servicio.pagina).toHaveBeenLastCalledWith({ accion: 'cliente_integracion.', actorTipo: 'integracion', resultado: 'denegado', desde: '2026-08-15', hasta: '2026-09-01' }, 0);
  });

  it('la paginación avanza y retrocede con el filtro aplicado', async () => {
    const { pulsar, porTestid, servicio } = await montar();
    expect(porTestid<HTMLButtonElement>('btn-pagina-anterior')?.disabled).toBe(true);
    await pulsar('btn-pagina-siguiente');
    expect(servicio.pagina).toHaveBeenLastCalledWith(filtroInicial(), 1);
    expect(porTestid<HTMLButtonElement>('btn-pagina-anterior')?.disabled).toBe(false);
    await pulsar('btn-pagina-anterior');
    expect(servicio.pagina).toHaveBeenLastCalledWith(filtroInicial(), 0);
  });

  it('sin filas muestra el estado vacío; un fallo de lectura deja aviso', async () => {
    const vacio = await montar(servicioFalso([], false));
    expect(vacio.porTestid('estado-vacio')?.textContent).toContain('Sin datos');
    // Sin filas no se proyectan ni la tabla ni la paginación: solo el estado vacío y los filtros.
    expect(vacio.porTestid('tabla-auditoria')).toBeNull();
    expect(vacio.porTestid('btn-pagina-siguiente')).toBeNull();
    expect(vacio.porTestid('form-filtros-auditoria')).not.toBeNull();

    const roto = servicioFalso();
    roto.pagina.mockRejectedValue({ code: '42501', message: 'permission denied for table auditoria_log' });
    const conError = await montar(roto);
    expect(conError.porTestid('admin-aviso')?.textContent).toContain('ADM-ROL');
  });

  it('abre con 25 por página: la etiqueta lo declara y la tabla muestra 25 de 26', async () => {
    const todas = Array.from({ length: TAMANO_PAGINA_AUDITORIA + 1 }, (_, i) => fila(i + 1));
    const servicio = servicioFalso();
    servicio.pagina.mockImplementation(async (_filtro, p = 0) =>
      p === 0 ? { filas: todas.slice(0, TAMANO_PAGINA_AUDITORIA), hayMas: true } : { filas: [], hayMas: false },
    );
    const { porTestid } = await montar(servicio);
    expect(porTestid('tabla-auditoria')?.querySelectorAll('tbody tr')).toHaveLength(TAMANO_PAGINA_AUDITORIA);
    expect(porTestid('seccion-admin-auditoria')?.querySelector('.paginacion .nota')?.textContent).toContain('25 por página');
    expect(porTestid<HTMLButtonElement>('btn-pagina-siguiente')?.disabled).toBe(false);
    expect(porTestid<HTMLButtonElement>('btn-pagina-anterior')?.disabled).toBe(true);
  });

  it('una página avanzada sin filas deshabilita Siguiente sin error', async () => {
    const todas = Array.from({ length: TAMANO_PAGINA_AUDITORIA + 1 }, (_, i) => fila(i + 1));
    const servicio = servicioFalso();
    servicio.pagina.mockImplementation(async (_filtro, p = 0) =>
      p === 0 ? { filas: todas.slice(0, TAMANO_PAGINA_AUDITORIA), hayMas: true } : { filas: [], hayMas: false },
    );
    const { porTestid, pulsar } = await montar(servicio);
    await pulsar('btn-pagina-siguiente');
    expect(servicio.pagina).toHaveBeenLastCalledWith(filtroInicial(), 1);
    expect(porTestid<HTMLButtonElement>('btn-pagina-siguiente')?.disabled).toBe(true);
    expect(porTestid<HTMLButtonElement>('btn-pagina-anterior')?.disabled).toBe(false);
    expect(porTestid('tabla-auditoria')?.textContent).toContain('No hay más filas en esta página');
    expect(porTestid('admin-aviso')).toBeNull();
  });
});
