import { describe, expect, it, vi } from 'vitest';

import { SesionService } from '../../../compartido/clientes/sesion.service';
import { montarComponente, proveedorDialogo } from '../admin/pruebas-admin.fixtures';
import { AdminIntegracionService } from '../servicios/admin-integracion.service';
import { AuditoriaIntegracionComponent, filtroInicialIntegracion } from './auditoria-integracion.component';
import { IntegracionService, type FilaAuditoriaIntegracion, type FiltroAuditoriaIntegracion } from './integracion.service';

const UID = '11111111-2222-3333-4444-555555555555';

const FILAS: FilaAuditoriaIntegracion[] = [
  { id: 2, ocurridoEn: '2026-09-22T12:00:00Z', accion: 'mcp.aprobar', clienteIntegracionId: 'c1', objetoTipo: 'reporte', reporteId: 'r1', resultado: 'ok', duracionMs: 30 },
  { id: 1, ocurridoEn: '2026-09-21T12:00:00Z', accion: 'integracion.expediente_consultado', clienteIntegracionId: null, objetoTipo: null, reporteId: null, resultado: 'denegado', duracionMs: null },
];

function sesion(rol: 'validador' | 'administrador') {
  return { rol: () => rol, uid: () => UID };
}

async function montar(rol: 'validador' | 'administrador' = 'administrador', filas = FILAS, hayMas = filas.length > 0) {
  const integracion = {
    auditoriaIntegracion: vi.fn(async (_filtro: FiltroAuditoriaIntegracion, _pagina?: number) => ({ filas, hayMas })),
  };
  const admin = { clientes: vi.fn(async () => [{ id: 'c1', nombre: 'Innti', prefijoClave: 'qtp_ab12', scopes: [], activo: true, expiraEn: null, ultimoUsoEn: null, creadoEn: 'x' }]) };
  const montaje = await montarComponente(AuditoriaIntegracionComponent, [
    proveedorDialogo(),
    { provide: IntegracionService, useValue: integracion },
    { provide: AdminIntegracionService, useValue: admin },
    { provide: SesionService, useValue: sesion(rol) },
  ]);
  return { ...montaje, integracion, admin };
}

describe('AuditoriaIntegracionComponent', () => {
  it('lista las llamadas con acción, cliente, resultado y duración', async () => {
    const { porTestid } = await montar();
    const filas = porTestid('tabla-auditoria-integracion')?.querySelectorAll('tbody tr');
    expect(filas).toHaveLength(2);
    expect(filas?.[0]?.textContent).toContain('mcp.aprobar');
    expect(filas?.[0]?.textContent).toContain('Innti');
    expect(filas?.[0]?.textContent).toContain('30 ms');
    expect(filas?.[1]?.getAttribute('data-resultado')).toBe('denegado');
    expect(porTestid('fila-auditoria-2')).not.toBeNull();
  });

  it('el servicio nunca recibe el uid (decide la RLS); el validador ve el texto de lo ligado a expedientes y no los clientes', async () => {
    const validador = await montar('validador');
    expect(validador.integracion.auditoriaIntegracion.mock.calls[0]?.[1]).toBe(0);
    expect(validador.integracion.auditoriaIntegracion.mock.calls[0]).not.toContain(UID);
    expect(validador.admin.clientes).not.toHaveBeenCalled();
    expect(validador.porTestid('seccion-admin-integracion-auditoria')?.textContent).toContain('ligadas a expedientes');

    const administrador = await montar('administrador');
    expect(administrador.integracion.auditoriaIntegracion.mock.calls[0]).not.toContain(UID);
    expect(administrador.admin.clientes).toHaveBeenCalled();
  });

  it('filtrar por cliente y resultado reinicia la página y vuelve a consultar', async () => {
    const { escribir, pulsar, integracion } = await montar();
    await escribir('select-auditoria-cliente', 'c1', 'change');
    await escribir('select-auditoria-resultado', 'denegado', 'change');
    await pulsar('btn-filtrar-auditoria-integracion');
    const ultima = integracion.auditoriaIntegracion.mock.calls.at(-1);
    expect(ultima?.[0]).toMatchObject({ clienteId: 'c1', resultado: 'denegado' });
    expect(ultima?.[1]).toBe(0);
  });

  it('un rango imposible se rechaza sin llamar a la base', async () => {
    const { escribir, pulsar, porTestid, integracion } = await montar();
    const antes = integracion.auditoriaIntegracion.mock.calls.length;
    await escribir('input-auditoria-desde', '2026-01-01', 'change');
    await pulsar('btn-filtrar-auditoria-integracion');
    expect(porTestid('error-rango-auditoria')?.textContent).toContain('31 días');
    expect(integracion.auditoriaIntegracion.mock.calls.length).toBe(antes);
  });

  it('el filtro inicial son siete días sin cliente ni resultado', () => {
    const filtro = filtroInicialIntegracion(new Date('2026-09-22T17:00:00Z'));
    expect(filtro).toMatchObject({ clienteId: '', resultado: '' });
    expect(filtro.desde < filtro.hasta).toBe(true);
  });

  it('declara 10 por página y deshabilita Siguiente cuando no hay más', async () => {
    const { porTestid } = await montar('administrador', FILAS, false);
    expect(porTestid('seccion-admin-integracion-auditoria')?.textContent).toContain('10 por página');
    expect(porTestid<HTMLButtonElement>('btn-auditoria-siguiente')?.disabled).toBe(true);
    expect(porTestid<HTMLButtonElement>('btn-auditoria-anterior')?.disabled).toBe(true);
  });

  it('Siguiente avanza el desplazamiento de la consulta', async () => {
    const { pulsar, integracion } = await montar('administrador', FILAS, true);
    await pulsar('btn-auditoria-siguiente');
    expect(integracion.auditoriaIntegracion.mock.calls.at(-1)?.[1]).toBe(1);
  });

  it('una página sin filas muestra el estado vacío sin error', async () => {
    const { porTestid } = await montar('administrador', []);
    expect(porTestid('estado-vacio')?.textContent).toContain('Sin datos');
    expect(porTestid('aviso-auditoria-integracion')).toBeNull();
  });
});
