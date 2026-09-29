import { vi } from 'vitest';

import { AdminIntegracionService, type ClienteIntegracion } from '../servicios/admin-integracion.service';
import { AdminClientesComponent } from './admin-clientes.component';
import { montarComponente, proveedorDialogo } from './pruebas-admin.fixtures';

const CLIENTES: ClienteIntegracion[] = [
  { id: 'c1', nombre: 'Innti', prefijoClave: 'qtp_ab12', scopes: ['expedientes:leer', 'datos_personales:leer'], activo: true, expiraEn: null, ultimoUsoEn: null, creadoEn: '2026-09-01T00:00:00Z' },
  { id: 'c2', nombre: 'SSDD', prefijoClave: 'qtp_cd34', scopes: ['estadisticas:leer'], activo: false, expiraEn: '2027-01-01T05:00:00Z', ultimoUsoEn: '2026-09-10T12:00:00Z', creadoEn: '2026-08-01T00:00:00Z' },
];
const CLAVE = 'qtp_zz99' + 'f'.repeat(56);

function servicioFalso(clientes = CLIENTES) {
  return {
    clientes: vi.fn(async () => clientes),
    crearCliente: vi.fn(async () => ({ clienteId: 'c9', prefijoClave: 'qtp_zz99', apiKey: CLAVE })),
    rotarCliente: vi.fn(async () => ({ clienteId: 'c1', prefijoClave: 'qtp_yy88', apiKey: 'qtp_yy88' + 'e'.repeat(56) })),
    cambiarActivo: vi.fn(async () => undefined),
  };
}

async function montar(confirma = true, servicio = servicioFalso()) {
  const montaje = await montarComponente(AdminClientesComponent, [proveedorDialogo(confirma), { provide: AdminIntegracionService, useValue: servicio }]);
  return { ...montaje, servicio };
}

const textoLive = (raiz: HTMLElement) => [...raiz.ownerDocument.querySelectorAll('.cdk-live-announcer-element')].map((e) => e.textContent).join(' ');

describe('AdminClientesComponent', () => {
  it('lista los clientes con prefijo, alcances (el sensible resaltado) y estado; el formulario nace sin datos personales', async () => {
    const { porTestid, raiz } = await montar();
    const filas = porTestid('tabla-clientes')?.querySelectorAll('tbody tr');
    expect(filas).toHaveLength(2);
    expect(filas?.[0]?.textContent).toContain('qtp_ab12…');
    expect(filas?.[0]?.querySelector('.alcance.sensible')?.textContent).toBe('Leer datos personales');
    expect(filas?.[1]?.classList.contains('inactivo')).toBe(true);
    expect(filas?.[1]?.textContent).toContain('Activar');
    expect(raiz.textContent).not.toContain('api_key_hash');
    expect(porTestid<HTMLInputElement>('chk-scope-expedientes-leer')?.checked).toBe(true);
    expect(porTestid<HTMLInputElement>('chk-scope-datos_personales-leer')?.checked).toBe(false);
    expect(porTestid('aviso-scope-sensible')).toBeNull();
  });

  it('cada fila ofrece «Rotar clave» y «Desactivar/Activar» legibles, sin altura de celda recortada (costura productiva)', async () => {
    const { porTestid, todos } = await montar();
    const filas = [...(porTestid('tabla-clientes')?.querySelectorAll('tbody tr') ?? [])];
    expect(filas).toHaveLength(2);
    for (const fila of filas) {
      expect(fila.querySelector('[data-testid="btn-rotar-cliente"]')?.textContent).toContain('Rotar clave');
      expect(['Desactivar', 'Activar']).toContain(fila.querySelector('[data-testid="btn-activo-cliente"]')?.textContent?.trim());
    }
    expect(todos('btn-rotar-cliente')).toHaveLength(2);
    expect(todos('btn-activo-cliente')).toHaveLength(2);
    // Causa del solape: una altura fija en las celdas. La celda de acciones ya no la fija y la fila puede crecer.
    const celda = filas[0]?.querySelector<HTMLElement>('td.acciones');
    expect(celda?.classList.contains('acciones')).toBe(true);
    expect(getComputedStyle(celda!).height).not.toBe('32px');
    const hojas = [...document.head.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n');
    expect(hojas).toMatch(/height:\s*auto/);
    expect(hojas).not.toMatch(/[^-]height:\s*32px/);
  });

  it('marcar datos personales advierte; un nombre corto se rechaza sin llamar a la RPC', async () => {
    const { marcar, escribir, pulsar, porTestid, servicio } = await montar();
    await marcar('chk-scope-datos_personales-leer', true);
    expect(porTestid('aviso-scope-sensible')).not.toBeNull();
    await marcar('chk-scope-datos_personales-leer', false);
    expect(porTestid('aviso-scope-sensible')).toBeNull();
    await escribir('input-nombre-cliente', 'ab');
    await pulsar('btn-crear-cliente');
    expect(porTestid('errores-cliente')?.textContent).toMatch(/entre 3 y 80/);
    expect(servicio.crearCliente).not.toHaveBeenCalled();
  });

  it('crear muestra la api key UNA vez, se puede copiar, exige confirmar que se guardó y al cerrar desaparece sin anunciarla', async () => {
    const { escribir, marcar, pulsar, porTestid, raiz, servicio } = await montar();
    const escribirPortapapeles = vi.fn(async () => undefined);
    // defineProperty y no Object.assign: otras specs del mismo worker lo definen sin `writable` y la asignación fallaría.
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: escribirPortapapeles } });

    await escribir('input-nombre-cliente', 'Innti nuevo');
    await marcar('chk-scope-estadisticas-leer', true);
    await pulsar('btn-crear-cliente');
    expect(servicio.crearCliente).toHaveBeenCalledWith('Innti nuevo', ['expedientes:leer', 'estadisticas:leer'], null);
    const panel = porTestid('clave-emitida');
    expect(panel).not.toBeNull();
    expect(porTestid('output-api-key')?.textContent?.trim()).toBe(CLAVE);
    expect(panel?.textContent).toContain('Innti nuevo');
    expect(porTestid('admin-aviso')?.textContent).not.toContain(CLAVE);
    expect(textoLive(raiz)).not.toContain(CLAVE);
    expect(porTestid<HTMLInputElement>('input-nombre-cliente')?.value).toBe('');

    await pulsar('btn-copiar-clave');
    expect(escribirPortapapeles).toHaveBeenCalledWith(CLAVE);
    expect(porTestid('btn-copiar-clave')?.textContent).toContain('Copiada');

    expect(porTestid<HTMLButtonElement>('btn-cerrar-clave')?.disabled).toBe(true);
    await marcar('chk-clave-guardada', true);
    expect(porTestid<HTMLButtonElement>('btn-cerrar-clave')?.disabled).toBe(false);
    await pulsar('btn-cerrar-clave');
    expect(porTestid('clave-emitida')).toBeNull();
    expect(raiz.textContent).not.toContain(CLAVE);
  });

  it('rotar confirma y muestra la clave nueva del cliente; activar/desactivar confirma y recarga', async () => {
    const { todos, refrescar, porTestid, servicio } = await montar();
    todos<HTMLButtonElement>('btn-rotar-cliente')[0]?.click();
    await refrescar();
    await refrescar();
    expect(servicio.rotarCliente).toHaveBeenCalledWith('c1');
    expect(porTestid('clave-emitida')?.textContent).toContain('Innti');
    expect(porTestid('output-api-key')?.textContent).toContain('qtp_yy88');

    todos<HTMLButtonElement>('btn-activo-cliente')[1]?.click();
    await refrescar();
    await refrescar();
    expect(servicio.cambiarActivo).toHaveBeenCalledWith('c2', true);
    todos<HTMLButtonElement>('btn-activo-cliente')[0]?.click();
    await refrescar();
    await refrescar();
    expect(servicio.cambiarActivo).toHaveBeenLastCalledWith('c1', false);
    expect(servicio.clientes).toHaveBeenCalledTimes(4);
  });

  it('cancelar no rota; un rechazo de la base se traduce y no muestra ninguna clave', async () => {
    const cancelado = await montar(false);
    cancelado.todos<HTMLButtonElement>('btn-rotar-cliente')[0]?.click();
    await cancelado.refrescar();
    expect(cancelado.servicio.rotarCliente).not.toHaveBeenCalled();
    expect(cancelado.porTestid('clave-emitida')).toBeNull();

    const servicio = servicioFalso();
    servicio.crearCliente.mockRejectedValue({ code: '23505', message: 'duplicate key value violates unique constraint "clientes_integracion_nombre_key"' });
    const roto = await montar(true, servicio);
    await roto.escribir('input-nombre-cliente', 'Innti');
    await roto.pulsar('btn-crear-cliente');
    expect(roto.porTestid('admin-aviso')?.textContent).toContain('ADM-NOMBRE');
    expect(roto.porTestid('clave-emitida')).toBeNull();
  });

  it('sin clientes muestra el estado vacío pero conserva el formulario', async () => {
    const { porTestid } = await montar(true, servicioFalso([]));
    expect(porTestid('estado-vacio')?.textContent).toContain('Sin datos');
    expect(porTestid('form-cliente')).not.toBeNull();
  });
});
