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

interface OpcionesMontaje {
  readonly demo?: ModoDemo | null;
  readonly conClave?: boolean;
  readonly confirma?: boolean;
  readonly conRestringida?: boolean;
  readonly jwt?: string | null;
  /** Respuesta por invocación; por defecto, el expediente inexistente que casa con el escenario de error. */
  readonly responde?: (peticion: OpcionesInvocacion) => RespuestaIntegracion;
}

async function montar(opciones: OpcionesMontaje = {}) {
  const { demo = DEMO, conClave = true, confirma = true, conRestringida = false, jwt = 'jwt.de.sesion', responde } = opciones;
  const invocar = vi.fn(async (peticion: OpcionesInvocacion) =>
    responde ? responde(peticion) : respuesta({ codigo: 'expediente_inexistente', datos: null, httpEstado: 404 }),
  );
  const integracion = {
    cliente: { disponible: () => true, invocar, resumen: () => ({ transporte: 'mcp', tool: 'estadisticas', destino: '', argumentos: [], conValidador: false }) },
    modoDemo: vi.fn(async () => demo),
    jwtValidador: vi.fn(async () => jwt),
  };
  const montaje = await montarComponente(EscenariosComponent, [
    proveedorDialogo(confirma),
    ClaveApiService,
    { provide: IntegracionService, useValue: integracion },
  ]);
  const claves = montaje.componente['claves'] as ClaveApiService;
  if (conClave) claves.establecer(CLAVE);
  if (conRestringida) claves.establecerRestringida(CLAVE);
  await montaje.refrescar();
  return { ...montaje, integracion, invocar, claves };
}

const tarjetas = (porTestid: (id: string) => HTMLElement | null): number =>
  porTestid('catalogo-escenarios')?.querySelectorAll('[data-testid^="tarjeta-escenario-"]').length ?? 0;

describe('EscenariosComponent', () => {
  it('sin modo demo activo no ofrece ningún escenario de un clic', async () => {
    const { porTestid } = await montar({ demo: null });
    expect(porTestid('aviso-demo-apagado')).not.toBeNull();
    expect(porTestid('catalogo-escenarios')).toBeNull();

    const apagado = await montar({ demo: { ...DEMO, activo: false } });
    expect(apagado.porTestid('catalogo-escenarios')).toBeNull();
  });

  it('con modo demo lista los diez escenarios del contrato y muestra el expediente designado', async () => {
    const { porTestid, esperarA } = await montar();
    await esperarA(() => porTestid('catalogo-escenarios') !== null, 'catálogo de escenarios');
    expect(tarjetas(porTestid)).toBe(10);
    expect(porTestid('tarjeta-escenario-rate_limit')).not.toBeNull();
    expect(porTestid('expediente-demo')?.textContent).toContain('QTP-2026-000123');
  });

  it('«ocultar: rechazar» aplica el filtro del contrato: hoy ningún escenario rechaza, así que siguen los diez', async () => {
    const { porTestid, esperarA } = await montar({ demo: { ...DEMO, ocultar: ['rechazar'] } });
    await esperarA(() => porTestid('catalogo-escenarios') !== null, 'catálogo de escenarios');
    expect(tarjetas(porTestid)).toBe(10);
    expect(porTestid('tarjeta-escenario-consultar_expediente')).not.toBeNull();
  });

  it('no expone ningún campo de semilla', async () => {
    const { porTestid, esperarA } = await montar();
    await esperarA(() => porTestid('catalogo-escenarios') !== null, 'catálogo de escenarios');
    expect(porTestid('input-semilla')).toBeNull();
  });

  it('sin api key en memoria no se puede ejecutar y se dice por qué', async () => {
    const { porTestid, esperarA } = await montar({ conClave: false });
    await esperarA(() => porTestid('catalogo-escenarios') !== null, 'catálogo de escenarios');
    expect(porTestid('escenarios-sin-clave')).not.toBeNull();
    expect(porTestid<HTMLButtonElement>('btn-ejecutar-estadisticas')?.disabled).toBe(true);
    expect(porTestid('prep-estadisticas')?.getAttribute('data-prep')).toBe('sin-clave');
    expect(porTestid('motivo-estadisticas')?.textContent).toContain('Playground');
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

describe('EscenariosComponent — preparación declarada (costura productiva)', () => {
  it('sin expediente designado, el escenario que lo necesita se declara no ejecutable y apunta a Configuraciones', async () => {
    const { porTestid, esperarA } = await montar({ demo: { ...DEMO, expedienteDemo: null } });
    await esperarA(() => porTestid('tarjeta-escenario-consultar_expediente') !== null, 'catálogo de escenarios');
    expect(porTestid('prep-consultar_expediente')?.getAttribute('data-prep')).toBe('sin-expediente');
    expect(porTestid('motivo-consultar_expediente')?.textContent).toContain('Administración › Configuraciones');
    expect(porTestid<HTMLButtonElement>('btn-ejecutar-consultar_expediente')?.disabled).toBe(true);
    // El escenario que no usa el expediente sigue ejecutable con el mismo montaje.
    expect(porTestid<HTMLButtonElement>('btn-ejecutar-estadisticas')?.disabled).toBe(false);
  });

  it('sin la clave sin scope, el escenario de scope insuficiente se declara y apunta al Playground', async () => {
    const sinRestringida = await montar({ conRestringida: false });
    await sinRestringida.esperarA(() => sinRestringida.porTestid('tarjeta-escenario-error_scope_faltante') !== null, 'catálogo de escenarios');
    expect(sinRestringida.porTestid('prep-error_scope_faltante')?.getAttribute('data-prep')).toBe('sin-restringida');
    expect(sinRestringida.porTestid('motivo-error_scope_faltante')?.textContent).toContain('Playground');
    expect(sinRestringida.porTestid<HTMLButtonElement>('btn-ejecutar-error_scope_faltante')?.disabled).toBe(true);

    const conRestringida = await montar({ conRestringida: true });
    await conRestringida.esperarA(() => conRestringida.porTestid('tarjeta-escenario-error_scope_faltante') !== null, 'catálogo de escenarios');
    expect(conRestringida.porTestid<HTMLButtonElement>('btn-ejecutar-error_scope_faltante')?.disabled).toBe(false);
  });

  it('el escenario de decisión declara que requiere validador, sigue habilitado y sin sesión el paso queda omitido', async () => {
    const completo = await montar();
    await completo.esperarA(() => completo.porTestid('tarjeta-escenario-decidir_con_validador') !== null, 'catálogo de escenarios');
    expect(completo.porTestid('prep-decidir_con_validador')?.getAttribute('data-prep')).toBe('requiere-validador');
    expect(completo.porTestid<HTMLButtonElement>('btn-ejecutar-decidir_con_validador')?.disabled).toBe(false);

    const sinSesion = await montar({
      jwt: null,
      responde: (peticion) =>
        peticion.tool === 'consultar_expediente'
          ? respuesta({ datos: { clasificacion: { codigo: 'C.02' } } })
          : respuesta({ datos: { accion: 'aprobar' } }),
    });
    await sinSesion.esperarA(() => sinSesion.porTestid('btn-ejecutar-decidir_con_validador') !== null, 'botón del escenario');
    await sinSesion.pulsar('btn-ejecutar-decidir_con_validador');
    await sinSesion.esperarA(() => sinSesion.porTestid('paso-aprobar_con_validador') !== null, 'paso del validador');
    const paso = sinSesion.porTestid('paso-aprobar_con_validador');
    expect(paso?.getAttribute('data-estado')).toBe('omitido');
    expect(paso?.textContent).toContain('sesión de validador');
  });

  it('dos corridas del mismo escenario generan el mismo expediente inexistente sin perilla', async () => {
    const { porTestid, pulsar, esperarA, invocar } = await montar();
    const llamada = (indice: number): OpcionesInvocacion => {
      const entrada = invocar.mock.calls[indice]?.[0];
      if (!entrada) throw new Error(`sin llamada ${indice}`);
      return entrada;
    };
    await esperarA(() => porTestid('btn-ejecutar-error_expediente_inexistente') !== null, 'botón del escenario');
    await pulsar('btn-ejecutar-error_expediente_inexistente');
    await esperarA(() => invocar.mock.calls.length >= 2, 'la primera corrida');
    await pulsar('btn-ejecutar-error_expediente_inexistente');
    await esperarA(() => invocar.mock.calls.length >= 4, 'la segunda corrida');
    expect(llamada(0).argumentos['numero_expediente']).toMatch(/^QTP-0000-\d{6}$/);
    expect(llamada(2).argumentos['numero_expediente']).toBe(llamada(0).argumentos['numero_expediente']);
  });

  it('la clave inválida del escenario deriva siempre de la semilla de su definición', async () => {
    const { porTestid, pulsar, esperarA, invocar } = await montar({
      responde: () => respuesta({ codigo: 'api_key_invalida', datos: null, httpEstado: 401 }),
    });
    const llamada = (indice: number): OpcionesInvocacion => {
      const entrada = invocar.mock.calls[indice]?.[0];
      if (!entrada) throw new Error(`sin llamada ${indice}`);
      return entrada;
    };
    await esperarA(() => porTestid('btn-ejecutar-error_api_key_invalida') !== null, 'botón del escenario');
    await pulsar('btn-ejecutar-error_api_key_invalida');
    await esperarA(() => invocar.mock.calls.length >= 1, 'la primera corrida');
    await pulsar('btn-ejecutar-error_api_key_invalida');
    await esperarA(() => invocar.mock.calls.length >= 2, 'la segunda corrida');
    expect(llamada(0).apiKey).toMatch(/^qtp_[0-9a-f]{64}$/);
    expect(llamada(1).apiKey).toBe(llamada(0).apiKey);
  });
});
