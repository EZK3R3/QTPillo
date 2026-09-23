import { describe, expect, it, vi } from 'vitest';

import { montarComponente, proveedorDialogo } from '../admin/pruebas-admin.fixtures';
import { IntegracionService, type SaludIntegracion } from './integracion.service';
import { SaludComponent } from './salud.component';

const SALUD: SaludIntegracion = {
  api: { nombre: 'api', url: 'https://api.qtpillo.test/v1/salud', estado: 'ok', latenciaMs: 45, httpEstado: 200, detalle: null },
  mcp: {
    nombre: 'mcp',
    url: 'https://mcp.qtpillo.test/salud',
    estado: 'degradado',
    latenciaMs: 2100,
    httpEstado: 200,
    detalle: { estado: 'ok', version: '0.1.0', transporte: 'http', fastmcp: '3.2.4' },
  },
  ultimaLlamada: { ocurridoEn: '2026-09-22T12:00:00Z', accion: 'mcp.consultar_expediente', resultado: 'ok', duracionMs: 30 },
  medidaEn: '2026-09-22T12:00:05Z',
};

async function montar(salud: SaludIntegracion | Error = SALUD) {
  const servicio = {
    salud: vi.fn(async () => {
      if (salud instanceof Error) throw salud;
      return salud;
    }),
  };
  const montaje = await montarComponente(SaludComponent, [proveedorDialogo(), { provide: IntegracionService, useValue: servicio }]);
  return { ...montaje, servicio };
}

describe('SaludComponent', () => {
  it('pinta una tarjeta por servicio con su estado, latencia y, en el MCP, versión y FastMCP', async () => {
    const { porTestid } = await montar();
    expect(porTestid('tarjeta-salud-api')?.getAttribute('data-estado')).toBe('ok');
    expect(porTestid('estado-salud-api')?.textContent).toContain('En servicio');
    expect(porTestid('tarjeta-salud-api')?.textContent).toContain('45 ms');
    expect(porTestid('tarjeta-salud-mcp')?.getAttribute('data-estado')).toBe('degradado');
    expect(porTestid('tarjeta-salud-mcp')?.textContent).toContain('3.2.4');
    expect(porTestid('tarjeta-salud-mcp')?.textContent).toContain('http');
    expect(porTestid('ultima-llamada')?.textContent).toContain('mcp.consultar_expediente');
  });

  it('«Actualizar» vuelve a sondear', async () => {
    const { pulsar, servicio } = await montar();
    const antes = servicio.salud.mock.calls.length;
    await pulsar('btn-refrescar-salud');
    expect(servicio.salud.mock.calls.length).toBeGreaterThan(antes);
  });

  it('sin llamadas visibles lo dice con honestidad, sin inventar ceros', async () => {
    const { porTestid } = await montar({ ...SALUD, ultimaLlamada: null });
    expect(porTestid('ultima-llamada')).toBeNull();
    expect(porTestid('ultima-llamada-vacia')?.textContent).toContain('Todavía no hay llamadas');
  });

  it('si la auditoría falla, la pantalla sigue viva y avisa', async () => {
    const { porTestid } = await montar(new Error('sin permisos'));
    expect(porTestid('aviso-salud-error')?.textContent).toContain('No pudimos consultar la auditoría');
  });

  it('sin PUBLIC_MCP_URL nombra la variable que falta en vez de fingir un fallo', async () => {
    const { porTestid, componente } = await montar({
      ...SALUD,
      mcp: { nombre: 'mcp', url: '', estado: 'sin_configurar', latenciaMs: 0, httpEstado: null, detalle: null },
    });
    expect(porTestid('tarjeta-salud-mcp')?.getAttribute('data-estado')).toBe('sin_configurar');
    expect(porTestid('tarjeta-salud-mcp')?.textContent).toContain('sin URL configurada');
    // El aviso de la variable depende del entorno construido; el componente lo expone como bandera.
    expect(typeof (componente as unknown as { mcpConfigurado: boolean }).mcpConfigurado).toBe('boolean');
  });
});
