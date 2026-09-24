import { describe, expect, it, vi } from 'vitest';

import type { OpcionesInvocacion, RespuestaIntegracion } from '../../../compartido/clientes/integracion-cliente';
import { MENSAJE_FALTAN_OBLIGATORIOS } from '../../../compartido/ui/boton.component';
import { montarComponente, proveedorDialogo } from '../admin/pruebas-admin.fixtures';
import { ClaveApiService } from './clave-api.service';
import { IntegracionService } from './integracion.service';
import type { ModoDemo } from './integracion.logica';
import { PlaygroundComponent } from './playground.component';

const CLAVE = `qtp_${'a1b2c3d4'.repeat(8)}`;

const respuesta = (parcial: Partial<RespuestaIntegracion> = {}): RespuestaIntegracion => ({
  transporte: 'mcp',
  codigo: null,
  datos: { numero_expediente: 'QTP-2026-000001' },
  duracionMs: 30,
  httpEstado: 200,
  ...parcial,
});

interface Opciones {
  readonly confirma?: boolean;
  readonly demo?: ModoDemo | null;
  readonly respuestaInvocar?: RespuestaIntegracion;
}

async function montar({ confirma = true, demo = null, respuestaInvocar = respuesta() }: Opciones = {}) {
  const invocar = vi.fn(async (_opciones: OpcionesInvocacion) => respuestaInvocar);
  const integracion = {
    cliente: {
      disponible: () => true,
      resumen: (o: { transporte: string; tool: string; argumentos: Record<string, unknown>; jwtValidador?: string | null }) => ({
        transporte: o.transporte,
        tool: o.tool,
        destino: `POST /mcp · tools/call ${o.tool}`,
        argumentos: Object.keys(o.argumentos).sort(),
        conValidador: Boolean(o.jwtValidador),
      }),
      invocar,
    },
    modoDemo: vi.fn(async () => demo),
    jwtValidador: vi.fn(async () => 'jwt.de.sesion'),
    ultimaLlamada: vi.fn(async () => null),
    reporteDeExpediente: vi.fn(async () => null),
    custodiaDe: vi.fn(async () => []),
  };
  const montaje = await montarComponente(PlaygroundComponent, [
    proveedorDialogo(confirma),
    ClaveApiService,
    { provide: IntegracionService, useValue: integracion },
  ]);
  await montaje.esperarA(() => montaje.porTestid('arg-numero_expediente') !== null, 'formulario desde el JSON Schema');
  return { ...montaje, integracion, invocar, claves: montaje.componente['claves'] as ClaveApiService };
}

describe('PlaygroundComponent', () => {
  it('genera el formulario desde el esquema de argumentos de la herramienta elegida', async () => {
    const { porTestid, escribir } = await montar();
    expect(porTestid('arg-numero_expediente')).not.toBeNull();
    expect(porTestid('arg-motivo')).toBeNull();
    await escribir('select-tool', 'aprobar', 'change');
    expect(porTestid('arg-motivo')?.tagName).toBe('TEXTAREA');
    expect(porTestid('arg-categoria_motivo')).toBeNull();
    await escribir('select-tool', 'listar_reportes', 'change');
    expect(porTestid<HTMLElement>('arg-estado')?.getAttribute('role')).toBe('group');
    expect(porTestid<HTMLInputElement>('arg-desde')?.type).toBe('date');
    expect(porTestid<HTMLInputElement>('arg-hasta')?.type).toBe('date');
    expect(porTestid<HTMLInputElement>('arg-limite')?.type).toBe('number');
  });

  it('la api key vive en memoria, se ve enmascarada y nunca toca el almacenamiento del navegador', async () => {
    const { escribir, pulsar, porTestid, raiz, claves } = await montar();
    await escribir('input-api-key', CLAVE);
    await pulsar('btn-guardar-api-key');
    expect(claves.valor()).toBe(CLAVE);
    expect(porTestid('api-key-estado')?.textContent).toContain('…');
    expect(raiz.textContent).not.toContain(CLAVE);
    expect(porTestid<HTMLInputElement>('input-api-key')?.value).toBe('');
    expect(JSON.stringify(localStorage)).not.toContain('qtp_');
    expect(JSON.stringify(sessionStorage)).not.toContain('qtp_');
    await pulsar('btn-olvidar-api-key');
    expect(claves.valor()).toBe('');
  });

  it('sin clave no se invoca nada', async () => {
    const { pulsar, invocar } = await montar();
    await pulsar('btn-invocar');
    expect(invocar).not.toHaveBeenCalled();
  });

  it('valida los argumentos contra el contrato antes de llamar', async () => {
    const { escribir, pulsar, porTestid, invocar } = await montar();
    await escribir('input-api-key', CLAVE);
    await pulsar('btn-guardar-api-key');
    await escribir('arg-numero_expediente', 'QTP-1');
    await pulsar('btn-invocar');
    expect(porTestid('errores-invocacion')?.textContent).toContain('formato esperado');
    expect(porTestid('errores-invocacion')?.textContent).not.toContain('patrón');
    expect(invocar).not.toHaveBeenCalled();
  });

  it('una lectura correcta pinta la línea de tiempo, el código y la respuesta', async () => {
    const { escribir, pulsar, porTestid, invocar } = await montar();
    await escribir('input-api-key', CLAVE);
    await pulsar('btn-guardar-api-key');
    await escribir('arg-numero_expediente', 'QTP-2026-000001');
    await pulsar('btn-invocar');
    expect(invocar).toHaveBeenCalledTimes(1);
    expect(invocar.mock.calls[0]?.[0].apiKey).toBe(CLAVE);
    expect(invocar.mock.calls[0]?.[0].jwtValidador).toBeNull();
    expect(porTestid('linea-tiempo-llamada')).not.toBeNull();
    expect(porTestid('hito-peticion')?.getAttribute('data-estado')).toBe('ok');
    expect(porTestid('resultado-codigo')?.getAttribute('data-ok')).toBe('true');
    expect(porTestid('resultado-json')?.textContent).toContain('QTP-2026-000001');
  });

  it('un error del catálogo se muestra con su código INT-* y su explicación', async () => {
    const { escribir, pulsar, porTestid } = await montar({ respuestaInvocar: respuesta({ codigo: 'scope_insuficiente', datos: null, httpEstado: 403 }) });
    await escribir('input-api-key', CLAVE);
    await pulsar('btn-guardar-api-key');
    await escribir('arg-numero_expediente', 'QTP-2026-000001');
    await pulsar('btn-invocar');
    expect(porTestid('resultado-codigo')?.textContent).toContain('INT-SCOPE');
    expect(porTestid('resultado-codigo')?.getAttribute('data-ok')).toBe('false');
    expect(porTestid('hito-respuesta')?.getAttribute('data-estado')).toBe('error');
  });

  it('aprobar exige confirmación: si se cancela no sale ninguna llamada', async () => {
    const { escribir, pulsar, invocar, integracion } = await montar({ confirma: false });
    await escribir('input-api-key', CLAVE);
    await pulsar('btn-guardar-api-key');
    await escribir('select-tool', 'aprobar', 'change');
    await escribir('arg-numero_expediente', 'QTP-2026-000001');
    await escribir('arg-motivo', 'Evidencia revisada por el validador humano');
    await escribir('arg-codigo_confirmado', 'C.02');
    await pulsar('btn-invocar');
    expect(invocar).not.toHaveBeenCalled();
    expect(integracion.jwtValidador).not.toHaveBeenCalled();
  });

  it('aprobar confirmado viaja con el JWT de la sesión y espera el evento de custodia', async () => {
    const { escribir, pulsar, porTestid, invocar, integracion } = await montar({ respuestaInvocar: respuesta({ datos: { accion: 'aprobar' } }) });
    await escribir('input-api-key', CLAVE);
    await pulsar('btn-guardar-api-key');
    await escribir('select-tool', 'aprobar', 'change');
    await escribir('arg-numero_expediente', 'QTP-2026-000001');
    await escribir('arg-motivo', 'Evidencia revisada por el validador humano');
    await escribir('arg-codigo_confirmado', 'C.02');
    await pulsar('btn-invocar');
    expect(integracion.jwtValidador).toHaveBeenCalled();
    expect(invocar.mock.calls[0]?.[0].jwtValidador).toBe('jwt.de.sesion');
    expect(porTestid('hito-custodia')).not.toBeNull();
  });

  it('el modo demo puede esconder «rechazar» y avisar de que el playground libre está apagado', async () => {
    const { porTestid, raiz } = await montar({
      demo: { activo: true, clienteDemo: 'Innti', expedienteDemo: 'QTP-2026-000123', ocultar: ['rechazar', 'playground_libre'] },
    });
    expect(porTestid('aviso-playground-oculto')).not.toBeNull();
    const opciones = [...(porTestid<HTMLSelectElement>('select-tool')?.options ?? [])].map((o) => o.value);
    expect(opciones).not.toContain('rechazar');
    expect(opciones).toContain('aprobar');
    expect(raiz.textContent).toContain('Sin clave en memoria');
  });

  it('la fecha se elige con selector y viaja como RFC 3339 con zona', async () => {
    const { escribir, pulsar, invocar } = await montar();
    await escribir('input-api-key', CLAVE);
    await pulsar('btn-guardar-api-key');
    await escribir('select-tool', 'listar_reportes', 'change');
    await escribir('arg-desde', '2026-09-01');
    await escribir('arg-hasta', '2026-09-30');
    await pulsar('btn-invocar');
    const argumentos = invocar.mock.calls[0]?.[0].argumentos as Record<string, unknown>;
    expect(argumentos['desde']).toBe(new Date(2026, 8, 1).toISOString());
    expect(argumentos['hasta']).toBe(new Date(2026, 8, 30).toISOString());
  });

  it('estado se elige con casillas y viaja en el orden del esquema', async () => {
    const { escribir, pulsar, marcar, porTestid, invocar } = await montar();
    await escribir('input-api-key', CLAVE);
    await pulsar('btn-guardar-api-key');
    await escribir('select-tool', 'listar_reportes', 'change');
    expect(porTestid<HTMLElement>('arg-estado')?.getAttribute('role')).toBe('group');
    expect(porTestid('arg-estado-aprobado')).not.toBeNull();
    await marcar('arg-estado-aprobado', true);
    await marcar('arg-estado-recibido', true);
    await pulsar('btn-invocar');
    const argumentos = invocar.mock.calls[0]?.[0].argumentos as Record<string, unknown>;
    expect(argumentos['estado']).toEqual(['recibido', 'aprobado']);
  });

  it('desmarcar todas las casillas omite el argumento de lista', async () => {
    const { escribir, pulsar, marcar, invocar } = await montar();
    await escribir('input-api-key', CLAVE);
    await pulsar('btn-guardar-api-key');
    await escribir('select-tool', 'listar_reportes', 'change');
    await marcar('arg-estado-recibido', true);
    await marcar('arg-estado-recibido', false);
    await pulsar('btn-invocar');
    const argumentos = invocar.mock.calls[0]?.[0].argumentos as Record<string, unknown>;
    expect('estado' in argumentos).toBe(false);
  });

  it('marca de obligatorio: solo en los campos requeridos, con color de marca', async () => {
    const { porTestid, escribir } = await montar();
    const marca = porTestid<HTMLElement>('marca-requerido-numero_expediente');
    expect(marca).not.toBeNull();
    expect(marca?.classList.contains('marca-requerido')).toBe(true);
    expect(marca?.getAttribute('aria-hidden')).toBe('true');
    expect(porTestid('arg-numero_expediente')?.getAttribute('aria-required')).toBe('true');
    await escribir('select-tool', 'listar_reportes', 'change');
    expect(porTestid('marca-requerido-cursor')).toBeNull();
    expect(porTestid('marca-requerido-estado')).toBeNull();
  });

  it('«Usar esta clave» está bloqueado con el campo vacío y no miente al despachar el submit', async () => {
    const { porTestid, raiz, refrescar, claves } = await montar();
    expect(porTestid<HTMLButtonElement>('btn-guardar-api-key')?.disabled).toBe(true);
    const formulario = porTestid<HTMLFormElement>('form-api-key');
    formulario?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await refrescar();
    expect(raiz.textContent).not.toContain('Clave en memoria');
    expect(claves.valor()).toBe('');
  });

  it('escribir la clave habilita el botón y usarla la deja en memoria y bloquea de nuevo', async () => {
    const { escribir, pulsar, porTestid, claves } = await montar();
    expect(porTestid<HTMLButtonElement>('btn-guardar-api-key')?.disabled).toBe(true);
    await escribir('input-api-key', CLAVE);
    expect(porTestid<HTMLButtonElement>('btn-guardar-api-key')?.disabled).toBe(false);
    await pulsar('btn-guardar-api-key');
    expect(claves.valor()).toBe(CLAVE);
    expect(porTestid<HTMLInputElement>('input-api-key')?.value).toBe('');
    expect(porTestid<HTMLButtonElement>('btn-guardar-api-key')?.disabled).toBe(true);
  });

  it('con la clave vacía «Usar esta clave» explica que faltan campos obligatorios', async () => {
    const { porTestid } = await montar();
    const boton = porTestid<HTMLButtonElement>('btn-guardar-api-key');
    expect(boton?.disabled).toBe(true);
    const mensaje = porTestid<HTMLElement>('btn-guardar-api-key-motivo');
    expect(mensaje).not.toBeNull();
    expect(mensaje?.textContent).toBe(MENSAJE_FALTAN_OBLIGATORIOS);
    expect(mensaje?.getAttribute('role')).toBe('tooltip');
    expect(boton?.getAttribute('aria-describedby')).toBe(mensaje?.id);
  });

  it('escribir la clave habilita el botón y quita el mensaje', async () => {
    const { escribir, porTestid } = await montar();
    expect(porTestid('btn-guardar-api-key-motivo')).not.toBeNull();
    await escribir('input-api-key', CLAVE);
    expect(porTestid<HTMLButtonElement>('btn-guardar-api-key')?.disabled).toBe(false);
    expect(porTestid('btn-guardar-api-key-motivo')).toBeNull();
  });

  it('una herramienta sin campos obligatorios se invoca sin llenar nada', async () => {
    const { escribir, pulsar, invocar } = await montar();
    await escribir('input-api-key', CLAVE);
    await pulsar('btn-guardar-api-key');
    await escribir('select-tool', 'estadisticas', 'change');
    await pulsar('btn-invocar');
    expect(invocar).toHaveBeenCalledTimes(1);
    expect(invocar.mock.calls[0]?.[0].argumentos).toEqual({});
  });
});
