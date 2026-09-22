import { describe, expect, it, vi } from 'vitest';

import type { OpcionesInvocacion, RespuestaIntegracion } from '../../../compartido/clientes/integracion-cliente';
import { montarComponente, proveedorDialogo } from '../admin/pruebas-admin.fixtures';
import { ClaveApiService } from './clave-api.service';
import { EscenariosComponent } from './escenarios.component';
import type { ModoDemo } from './integracion.logica';
import { IntegracionService } from './integracion.service';

const CLAVE = `qtp_${'a1b2c3d4'.repeat(8)}`;
const DEMO: ModoDemo = { activo: true, clienteDemo: 'Innti', expedienteDemo: 'QTP-2026-000123', ocultar: [] };

const respuesta = (parcial: Partial<RespuestaIntegracion> = {}): RespuestaIntegracion => ({
  transporte: 'mcp',
  codigo: null,
  datos: {},
  duracionMs: 20,
  httpEstado: 200,
  ...parcial,
});

async function montar(demo: ModoDemo | null = DEMO, conClave = true, confirma = true) {
  const invocar = vi.fn(async (_opciones: OpcionesInvocacion) => respuesta({ codigo: 'expediente_inexistente', datos: null, httpEstado: 404 }));
  const integracion = {
    cliente: { disponible: () => true, invocar, resumen: () => ({ transporte: 'mcp', tool: 'estadisticas', destino: '', argumentos: [], conValidador: false }) },
    modoDemo: vi.fn(async () => demo),
    jwtValidador: vi.fn(async () => 'jwt.de.sesion'),
  };
  const montaje = await montarComponente(EscenariosComponent, [
    proveedorDialogo(confirma),
    ClaveApiService,
    { provide: IntegracionService, useValue: integracion },
  ]);
  const claves = montaje.componente['claves'] as ClaveApiService;
  if (conClave) claves.establecer(CLAVE);
  await montaje.refrescar();
  return { ...montaje, integracion, invocar, claves };
}

describe('EscenariosComponent', () => {
  it('sin modo demo activo no ofrece ningún escenario de un clic', async () => {
    const { porTestid } = await montar(null);
    expect(porTestid('aviso-demo-apagado')).not.toBeNull();
    expect(porTestid('tabla-escenarios')).toBeNull();

    const apagado = await montar({ ...DEMO, activo: false });
    expect(apagado.porTestid('tabla-escenarios')).toBeNull();
  });

  it('con modo demo lista los diez escenarios del contrato y muestra el expediente designado', async () => {
    const { porTestid, esperarA } = await montar();
    await esperarA(() => porTestid('tabla-escenarios') !== null, 'tabla de escenarios');
    expect(porTestid('tabla-escenarios')?.querySelectorAll('tbody tr')).toHaveLength(10);
    expect(porTestid('fila-escenario-rate_limit')).not.toBeNull();
    expect(porTestid('expediente-demo')?.textContent).toContain('QTP-2026-000123');
  });

  it('«ocultar: rechazar» aplica el filtro del contrato: hoy ningún escenario rechaza, así que siguen los diez', async () => {
    const { porTestid, esperarA } = await montar({ ...DEMO, ocultar: ['rechazar'] });
    await esperarA(() => porTestid('tabla-escenarios') !== null, 'tabla de escenarios');
    expect(porTestid('tabla-escenarios')?.querySelectorAll('tbody tr')).toHaveLength(10);
    expect(porTestid('fila-escenario-consultar_expediente')).not.toBeNull();
  });

  it('sin api key en memoria no se puede ejecutar y se dice por qué', async () => {
    const { porTestid, esperarA } = await montar(DEMO, false);
    await esperarA(() => porTestid('tabla-escenarios') !== null, 'tabla de escenarios');
    expect(porTestid('escenarios-sin-clave')).not.toBeNull();
    expect(porTestid<HTMLButtonElement>('btn-ejecutar-estadisticas')?.disabled).toBe(true);
  });

  it('ejecuta un escenario de error y muestra paso a paso lo esperado frente a lo obtenido', async () => {
    const { porTestid, pulsar, esperarA, invocar } = await montar();
    await esperarA(() => porTestid('btn-ejecutar-error_expediente_inexistente') !== null, 'botón del escenario');
    await pulsar('btn-ejecutar-error_expediente_inexistente');
    await esperarA(() => porTestid('tabla-pasos') !== null, 'tabla de pasos');
    expect(invocar).toHaveBeenCalled();
    expect(porTestid('resumen-corrida')?.textContent).toContain('pasos correctos');
    const filas = porTestid('tabla-pasos')?.querySelectorAll('tbody tr') ?? [];
    expect(filas.length).toBeGreaterThan(0);
    expect(filas[0]?.textContent).toContain('INT-EXPEDIENTE');
  });
});
