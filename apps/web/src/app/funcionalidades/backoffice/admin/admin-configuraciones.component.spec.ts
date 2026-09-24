import { vi } from 'vitest';

import { AdminConfiguracionService, type ConfiguracionVigente, type VersionConfiguracion } from '../servicios/admin-configuracion.service';
import { AdminConfiguracionesComponent } from './admin-configuraciones.component';
import { montarComponente, proveedorDialogo } from './pruebas-admin.fixtures';

const VALORES: Record<string, unknown> = {
  pipeline: { version: 1, etapas: [] },
  mapa_calor: { version: 1, k_minimo: 5 },
  metas_reto: { version: 1, metas: [] },
};

function servicioFalso(sinVigente = false) {
  return {
    versiones: vi.fn(async (clave: string): Promise<VersionConfiguracion[]> =>
      sinVigente ? [] : [{ id: `${clave}-2`, clave, version: 2, descripcion: 'segunda', vigenteDesde: '2026-09-02T00:00:00Z', vigenteHasta: null }, { id: `${clave}-1`, clave, version: 1, descripcion: null, vigenteDesde: '2026-09-01T00:00:00Z', vigenteHasta: '2026-09-02T00:00:00Z' }],
    ),
    vigente: vi.fn(async (clave: string): Promise<ConfiguracionVigente | null> =>
      sinVigente ? null : { id: `${clave}-2`, clave, version: 2, descripcion: 'segunda', vigenteDesde: '2026-09-02T00:00:00Z', vigenteHasta: null, valor: (VALORES[clave] ?? { version: 1 }) as never },
    ),
    publicar: vi.fn(async () => 'cfg-3'),
  };
}

async function montar(confirma = true, servicio = servicioFalso()) {
  const montaje = await montarComponente(AdminConfiguracionesComponent, [proveedorDialogo(confirma), { provide: AdminConfiguracionService, useValue: servicio }]);
  /** «Revisar cambios» carga el JSON Schema con `import()`: se espera al resultado (errores, diff o «sin cambios»), no al reloj. */
  const revisar = async () => {
    await montaje.pulsar('btn-revisar-configuracion');
    await montaje.esperarA(() => ['errores-configuracion', 'diff-configuracion', 'diff-sin-cambios'].some((id) => montaje.porTestid(id) !== null), 'la revisión');
  };
  return { ...montaje, servicio, revisar };
}

describe('AdminConfiguracionesComponent', () => {
  it('ofrece las 10 claves del dominio, carga versiones y vigente de la elegida y precarga el editor', async () => {
    const { porTestid, escribir, servicio } = await montar();
    expect(porTestid<HTMLSelectElement>('select-clave-configuracion')?.options).toHaveLength(10);
    expect([...(porTestid<HTMLSelectElement>('select-clave-configuracion')?.options ?? [])].map((o) => o.value)).toContain('dataset_limites');
    expect(servicio.versiones).toHaveBeenCalledWith('pipeline');
    expect(porTestid('tabla-versiones-configuracion')?.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(porTestid('tabla-versiones-configuracion')?.querySelector('tbody tr')?.classList.contains('vigente')).toBe(true);
    expect(porTestid<HTMLTextAreaElement>('editor-configuracion')?.value).toBe('{\n  "version": 1,\n  "etapas": []\n}');
    expect(porTestid('form-configuracion')?.textContent).toContain('v3');

    await escribir('select-clave-configuracion', 'mapa_calor', 'change');
    expect(servicio.vigente).toHaveBeenLastCalledWith('mapa_calor');
    expect(porTestid<HTMLTextAreaElement>('editor-configuracion')?.value).toContain('"k_minimo": 5');
    expect(porTestid<HTMLButtonElement>('btn-publicar-configuracion')?.disabled).toBe(true);
  });

  it('JSON roto o fuera del contrato deja errores y no permite publicar', async () => {
    const { escribir, revisar, porTestid, servicio } = await montar();
    await escribir('select-clave-configuracion', 'mapa_calor', 'change');
    await escribir('editor-configuracion', '{"version": 1, k_minimo: 3}');
    await revisar();
    expect(porTestid('errores-configuracion')?.textContent).toMatch(/no es JSON válido/);
    expect(porTestid<HTMLButtonElement>('btn-publicar-configuracion')?.disabled).toBe(true);

    await escribir('editor-configuracion', '{"version": 1, "k_minimo": 0, "extra": true}');
    expect(porTestid('errores-configuracion')).toBeNull();
    await revisar();
    const errores = porTestid('errores-configuracion')?.textContent ?? '';
    expect(errores).toContain('/k_minimo');
    expect(errores).toContain('/extra');
    expect(porTestid<HTMLButtonElement>('btn-publicar-configuracion')?.disabled).toBe(true);
    expect(servicio.publicar).not.toHaveBeenCalled();
  });

  it('un valor válido muestra el diff (y el aviso del piso de k) y publica la versión siguiente por RPC', async () => {
    const { escribir, pulsar, revisar, porTestid, servicio } = await montar();
    await escribir('select-clave-configuracion', 'mapa_calor', 'change');
    await escribir('editor-configuracion', '{"version": 1, "k_minimo": 3}');
    await escribir('input-descripcion-configuracion', 'Bajar k en el piloto');
    await revisar();
    expect(porTestid('errores-configuracion')).toBeNull();
    expect(porTestid('aviso-piso-k')?.textContent).toContain('k_minimo = 3');
    const diff = porTestid('diff-configuracion');
    expect(diff?.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(diff?.textContent).toContain('/k_minimo');
    expect(diff?.textContent).toContain('cambiado');
    expect(porTestid<HTMLButtonElement>('btn-publicar-configuracion')?.disabled).toBe(false);

    await pulsar('btn-publicar-configuracion');
    expect(servicio.publicar).toHaveBeenCalledWith('mapa_calor', { version: 1, k_minimo: 3 }, 'Bajar k en el piloto');
    expect(porTestid('admin-aviso')?.textContent).toContain('v3 publicada');
    expect(servicio.versiones).toHaveBeenCalledTimes(3);
    expect(porTestid<HTMLInputElement>('input-descripcion-configuracion')?.value).toBe('');
  });

  it('un valor idéntico al vigente no tiene nada que publicar; editar el texto invalida la revisión', async () => {
    const { escribir, revisar, porTestid } = await montar();
    await escribir('select-clave-configuracion', 'mapa_calor', 'change');
    await revisar();
    expect(porTestid('diff-sin-cambios')).not.toBeNull();
    expect(porTestid<HTMLButtonElement>('btn-publicar-configuracion')?.disabled).toBe(true);
    await escribir('editor-configuracion', '{"version": 1, "k_minimo": 8}');
    expect(porTestid('diff-sin-cambios')).toBeNull();
    expect(porTestid('diff-configuracion')).toBeNull();
  });

  it('cancelar la confirmación no publica; el rechazo de la base se traduce', async () => {
    const cancelado = await montar(false);
    await cancelado.escribir('select-clave-configuracion', 'mapa_calor', 'change');
    await cancelado.escribir('editor-configuracion', '{"version": 1, "k_minimo": 9}');
    await cancelado.revisar();
    await cancelado.pulsar('btn-publicar-configuracion');
    expect(cancelado.servicio.publicar).not.toHaveBeenCalled();

    const servicio = servicioFalso();
    servicio.publicar.mockRejectedValue({ code: '23514', message: 'new row violates check constraint "config_mapa_calor_esquema"' });
    const roto = await montar(true, servicio);
    await roto.escribir('select-clave-configuracion', 'mapa_calor', 'change');
    await roto.escribir('editor-configuracion', '{"version": 1, "k_minimo": 9}');
    await roto.revisar();
    await roto.pulsar('btn-publicar-configuracion');
    expect(roto.porTestid('admin-aviso')?.textContent).toContain('ADM-CONTRATO');
  });

  it('sin versiones la tabla lo dice, el editor parte de un objeto mínimo y el diff nace desde la raíz', async () => {
    const { porTestid, escribir, revisar } = await montar(true, servicioFalso(true));
    expect(porTestid('tabla-versiones-configuracion')?.textContent).toContain('todavía no tiene versiones');
    expect(porTestid('form-configuracion')?.textContent).toContain('v1');
    await escribir('select-clave-configuracion', 'mapa_calor', 'change');
    await escribir('editor-configuracion', '{"version": 1, "k_minimo": 6}');
    await revisar();
    expect(porTestid('diff-configuracion')?.textContent).toContain('/');
    expect(porTestid<HTMLButtonElement>('btn-publicar-configuracion')?.disabled).toBe(false);
  });
});
