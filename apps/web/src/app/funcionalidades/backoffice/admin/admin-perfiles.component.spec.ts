import { vi } from 'vitest';

import { MENSAJE_FALTAN_OBLIGATORIOS } from '../../../compartido/ui/boton.component';
import { AdminConfiguracionService, type VersionConfiguracion } from '../servicios/admin-configuracion.service';
import { AdminService, type PerfilEjecucionAdmin } from '../servicios/admin.service';
import { AdminPerfilesComponent } from './admin-perfiles.component';
import { montarComponente, proveedorDialogo } from './pruebas-admin.fixtures';

const perfil = (id: string, clave: string, estado: PerfilEjecucionAdmin['estado']): PerfilEjecucionAdmin => ({
  id,
  clave,
  estado,
  vigencia: '["2026-09-08 00:00:00+00",)',
  calibrado: false,
  aprobadoEn: estado === 'vigente' ? '2026-09-08T00:00:00Z' : null,
  aprobacionOrigen: estado === 'vigente' ? 'migracion' : null,
  notas: null,
  creadoEn: '2026-09-08T00:00:00Z',
  pipelineId: 'pipe-1',
  pesosId: 'pesos-1',
  umbralesId: 'umb-1',
  bandasId: 'band-1',
});

const version = (id: string, clave: string, n: number, vigente: boolean): VersionConfiguracion => ({
  id,
  clave,
  version: n,
  descripcion: null,
  vigenteDesde: '2026-09-01T00:00:00Z',
  vigenteHasta: vigente ? null : '2026-09-02T00:00:00Z',
});

/** Siete perfiles (un vigente y seis borradores), para ejercitar el máximo visible de 5 y la expansión. */
const PERFILES_SIETE: PerfilEjecucionAdmin[] = [
  perfil('v1', 'perfil-2026-09-v1', 'vigente'),
  ...Array.from({ length: 6 }, (_, i) => perfil(`b${i}`, `perfil-2027-${i + 1}-v1`, 'borrador')),
];

const VERSIONES: Record<string, VersionConfiguracion[]> = {
  pipeline: [version('pipe-1', 'pipeline', 1, true)],
  pesos_senales: [version('pesos-2', 'pesos_senales', 2, true), version('pesos-1', 'pesos_senales', 1, false)],
  umbrales_senales: [version('umb-1', 'umbrales_senales', 1, true)],
  umbrales_score: [version('band-1', 'umbrales_score', 1, true)],
};

function servicios(perfiles = [perfil('v1', 'perfil-2026-09-v1', 'vigente'), perfil('b1', 'perfil-2026-10-v1', 'borrador'), perfil('r0', 'perfil-2026-08-v1', 'retirado')]) {
  return {
    admin: {
      perfilesEjecucion: vi.fn(async () => perfiles),
      crearBorradorPerfil: vi.fn(async () => 'b-nuevo'),
      publicarPerfil: vi.fn(async (id: string) => id),
    },
    configuracion: { versiones: vi.fn(async (clave: string) => VERSIONES[clave] ?? []) },
  };
}

async function montar(confirma = true, s = servicios()) {
  const montaje = await montarComponente(AdminPerfilesComponent, [
    proveedorDialogo(confirma),
    { provide: AdminService, useValue: s.admin },
    { provide: AdminConfiguracionService, useValue: s.configuracion },
  ]);
  return { ...montaje, ...s };
}

describe('AdminPerfilesComponent', () => {
  it('lista los perfiles, marca el vigente y solo el borrador tiene «Publicar»; nunca hay «Retirar»', async () => {
    const { porTestid, todos, raiz } = await montar();
    const filas = porTestid('tabla-perfiles-ejecucion')?.querySelectorAll('tbody tr');
    expect(filas).toHaveLength(3);
    expect(filas?.[0]?.classList.contains('vigente')).toBe(true);
    expect(todos('btn-publicar-perfil')).toHaveLength(1);
    expect(raiz.textContent).not.toMatch(/Retirar borrador/);
    expect(raiz.textContent).toContain('Vigente: no se edita');
    expect(porTestid('form-borrador-perfil')?.textContent).toContain('Copia de perfil-2026-09-v1');
    // «Igual que el vigente» dice qué versión es la del perfil vigente.
    expect(porTestid<HTMLSelectElement>('select-config-pesos')?.options[0]?.textContent).toContain('(v1)');
    expect(porTestid<HTMLSelectElement>('select-config-pesos')?.options).toHaveLength(3);
  });

  it('publicar es UNA llamada a publicarPerfil con el id del borrador, tras confirmar, y recarga', async () => {
    const { pulsar, porTestid, admin } = await montar();
    await pulsar('btn-publicar-perfil');
    expect(admin.publicarPerfil).toHaveBeenCalledTimes(1);
    expect(admin.publicarPerfil).toHaveBeenCalledWith('b1');
    expect(porTestid('admin-aviso')?.getAttribute('data-tono')).toBe('success');
    expect(porTestid('admin-aviso')?.textContent).toContain('perfil-2026-10-v1 es ahora el perfil vigente');
    expect(admin.perfilesEjecucion).toHaveBeenCalledTimes(2);
  });

  it('si la base rechaza la publicación, el aviso trae el motivo y el vigente sigue vigente', async () => {
    const s = servicios();
    s.admin.publicarPerfil.mockRejectedValue({ code: 'P0001', message: 'perfil_sin_modelos: el perfil perfil-2026-10-v1 es vigente sin modelo declarado para ocr_placa' });
    const { pulsar, porTestid } = await montar(true, s);
    await pulsar('btn-publicar-perfil');
    expect(porTestid('admin-aviso')?.getAttribute('data-tono')).toBe('danger');
    expect(porTestid('admin-aviso')?.textContent).toContain('ocr_placa');
    expect(porTestid('admin-aviso')?.textContent).toContain('ADM-DATOS');
    expect(porTestid('tabla-perfiles-ejecucion')?.querySelector('tbody tr')?.classList.contains('vigente')).toBe(true);
  });

  it('el borrador valida la clave localmente y se crea con las sustituciones elegidas', async () => {
    const { escribir, pulsar, porTestid, admin } = await montar();
    expect(porTestid<HTMLButtonElement>('btn-crear-borrador')?.disabled).toBe(true);
    await escribir('input-clave-perfil', 'perfil-2026-10');
    expect(porTestid('errores-borrador')?.textContent).toMatch(/perfil-AAAA-MM-vN/);
    await escribir('input-clave-perfil', 'perfil-2026-10-v1');
    expect(porTestid('errores-borrador')?.textContent).toMatch(/Ya existe/);
    await escribir('input-clave-perfil', 'perfil-2026-11-v1');
    expect(porTestid('errores-borrador')).toBeNull();
    await escribir('select-config-pesos', 'pesos-2', 'change');
    await escribir('input-notas-perfil', 'Pesos recalibrados');
    expect(porTestid<HTMLButtonElement>('btn-crear-borrador')?.disabled).toBe(false);
    await pulsar('btn-crear-borrador');
    expect(admin.crearBorradorPerfil).toHaveBeenCalledWith({ clave: 'perfil-2026-11-v1', pipelineId: null, pesosId: 'pesos-2', umbralesId: null, bandasId: null, notas: 'Pesos recalibrados' });
    expect(porTestid('admin-aviso')?.textContent).toContain('Borrador perfil-2026-11-v1 creado');
    expect(porTestid<HTMLInputElement>('input-clave-perfil')?.value).toBe('');
  });

  it('con el borrador vacío deshabilita «Crear borrador» y muestra «Faltan campos obligatorios»', async () => {
    const { porTestid } = await montar();
    expect(porTestid<HTMLButtonElement>('btn-crear-borrador')?.disabled).toBe(true);
    expect(porTestid('btn-crear-borrador-motivo')?.textContent).toBe(MENSAJE_FALTAN_OBLIGATORIOS);
  });

  it('una clave con forma inválida bloquea el botón pero no es un «faltan campos»', async () => {
    const { escribir, porTestid } = await montar();
    await escribir('input-clave-perfil', 'perfil-malo');
    expect(porTestid('errores-borrador')?.textContent).toMatch(/perfil-AAAA-MM-vN/);
    expect(porTestid<HTMLButtonElement>('btn-crear-borrador')?.disabled).toBe(true);
    expect(porTestid('btn-crear-borrador-motivo')).toBeNull();
  });

  it('con una clave válida el botón queda habilitado y sin mensaje', async () => {
    const { escribir, porTestid } = await montar();
    await escribir('input-clave-perfil', 'perfil-2026-11-v1');
    expect(porTestid<HTMLButtonElement>('btn-crear-borrador')?.disabled).toBe(false);
    expect(porTestid('btn-crear-borrador-motivo')).toBeNull();
  });

  it('cancelar la confirmación no crea nada; sin perfil vigente no se puede crear', async () => {
    const cancelado = await montar(false);
    await cancelado.escribir('input-clave-perfil', 'perfil-2026-11-v1');
    await cancelado.pulsar('btn-crear-borrador');
    expect(cancelado.admin.crearBorradorPerfil).not.toHaveBeenCalled();

    const sinVigente = await montar(true, servicios([perfil('b1', 'perfil-2026-10-v1', 'borrador')]));
    expect(sinVigente.porTestid('aviso-sin-vigente')).not.toBeNull();
    await sinVigente.escribir('input-clave-perfil', 'perfil-2026-11-v1');
    expect(sinVigente.porTestid<HTMLButtonElement>('btn-crear-borrador')?.disabled).toBe(true);
  });

  it('abre con 5 perfiles y un control que declara el total', async () => {
    const { porTestid } = await montar(true, servicios(PERFILES_SIETE));
    expect(porTestid('tabla-perfiles-ejecucion')?.querySelectorAll('tbody tr')).toHaveLength(5);
    expect(porTestid<HTMLButtonElement>('btn-expandir-perfiles')?.textContent).toContain('Mostrar todos (7)');
  });

  it('expandir alcanza el borrador 7 y su Publicar opera; comprimir vuelve a 5', async () => {
    const { porTestid, pulsar, refrescar, admin } = await montar(true, servicios(PERFILES_SIETE));
    await pulsar('btn-expandir-perfiles');
    const filas = porTestid('tabla-perfiles-ejecucion')?.querySelectorAll('tbody tr');
    expect(filas).toHaveLength(7);
    const boton = filas?.[6]?.querySelector<HTMLButtonElement>('[data-testid="btn-publicar-perfil"]');
    expect(boton).not.toBeNull();
    boton?.click();
    await refrescar();
    await refrescar();
    expect(admin.publicarPerfil).toHaveBeenCalledWith('b5');
    await pulsar('btn-expandir-perfiles');
    expect(porTestid('tabla-perfiles-ejecucion')?.querySelectorAll('tbody tr')).toHaveLength(5);
  });

  it('con 5 perfiles o menos no ofrece el control y el formulario sigue intacto', async () => {
    const { porTestid } = await montar();
    expect(porTestid('btn-expandir-perfiles')).toBeNull();
    expect(porTestid('form-borrador-perfil')).not.toBeNull();
    expect(porTestid('input-clave-perfil')).not.toBeNull();
  });

  it('sin perfiles muestra el estado vacío y un fallo de carga deja aviso', async () => {
    const vacio = await montar(true, servicios([]));
    expect(vacio.porTestid('estado-vacio')?.textContent).toContain('Sin datos');
    const s = servicios();
    s.configuracion.versiones.mockRejectedValue({ message: 'Failed to fetch' });
    const roto = await montar(true, s);
    expect(roto.porTestid('admin-aviso')?.textContent).toContain('ADM-RED');
  });
});
