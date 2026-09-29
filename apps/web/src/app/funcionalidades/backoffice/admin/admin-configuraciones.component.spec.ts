import { Dialog } from '@angular/cdk/dialog';
import type { Signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { AdminConfiguracionService, type ConfiguracionVigente, type VersionConfiguracion } from '../servicios/admin-configuracion.service';
import { AdminConfiguracionesComponent } from './admin-configuraciones.component';
import { AyudaConfiguracionComponent } from './ayuda-configuracion.component';
import type { AyudaConfiguracion, ClaveConfiguracion } from './configuraciones.logica';
import { montarComponente, proveedorDialogo } from './pruebas-admin.fixtures';

interface DialogEspiado {
  readonly open: ReturnType<typeof vi.fn>;
  readonly openDialogs: unknown[];
}

interface OpcionesAbiertas {
  readonly data: AyudaConfiguracion;
}

/** El fake de `proveedorDialogo` se consulta por `TestBed` para leer las aperturas reales del componente. */
const espiarDialogo = (): DialogEspiado => TestBed.inject(Dialog) as unknown as DialogEspiado;
const aperturas = (dialogo: DialogEspiado): [unknown, OpcionesAbiertas][] =>
  dialogo.open.mock.calls as unknown as [unknown, OpcionesAbiertas][];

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

/** Historial de N versiones por clave, de la más reciente a la primera, para ejercitar el recorte de `pipeline`. */
function servicioConHistorial(versionesPorClave: Record<string, number>) {
  const construir = (clave: string): VersionConfiguracion[] => {
    const total = versionesPorClave[clave] ?? 2;
    return Array.from({ length: total }, (_, i) => {
      const version = total - i;
      return {
        id: `${clave}-${version}`,
        clave,
        version,
        descripcion: null,
        vigenteDesde: '2026-09-01T00:00:00Z',
        vigenteHasta: version === total ? null : '2026-09-02T00:00:00Z',
      };
    });
  };
  return {
    versiones: vi.fn(async (clave: string) => construir(clave)),
    vigente: vi.fn(async (clave: string): Promise<ConfiguracionVigente | null> => {
      const total = versionesPorClave[clave] ?? 2;
      return { id: `${clave}-${total}`, clave, version: total, descripcion: 'vigente', vigenteDesde: '2026-09-02T00:00:00Z', vigenteHasta: null, valor: (VALORES[clave] ?? { version: 1 }) as never };
    }),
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

  it('abre pipeline con sus 3 versiones más recientes y expande al historial completo', async () => {
    const { porTestid, pulsar } = await montar(true, servicioConHistorial({ pipeline: 5 }));
    expect(porTestid('tabla-versiones-configuracion')?.querySelectorAll('tbody tr')).toHaveLength(3);
    expect(porTestid<HTMLButtonElement>('btn-expandir-versiones')?.textContent).toContain('Mostrar todas (5)');

    await pulsar('btn-expandir-versiones');
    expect(porTestid('tabla-versiones-configuracion')?.querySelectorAll('tbody tr')).toHaveLength(5);
    expect(porTestid<HTMLButtonElement>('btn-expandir-versiones')?.textContent).toContain('Mostrar menos');

    await pulsar('btn-expandir-versiones');
    expect(porTestid('tabla-versiones-configuracion')?.querySelectorAll('tbody tr')).toHaveLength(3);
  });

  it('no limita las otras claves y al cambiar de clave vuelve a comprimido', async () => {
    const { porTestid, escribir, pulsar } = await montar(true, servicioConHistorial({ pipeline: 5, mapa_calor: 4 }));
    await pulsar('btn-expandir-versiones');
    expect(porTestid('tabla-versiones-configuracion')?.querySelectorAll('tbody tr')).toHaveLength(5);

    await escribir('select-clave-configuracion', 'mapa_calor', 'change');
    expect(porTestid('tabla-versiones-configuracion')?.querySelectorAll('tbody tr')).toHaveLength(4);
    expect(porTestid('btn-expandir-versiones')).toBeNull();

    await escribir('select-clave-configuracion', 'pipeline', 'change');
    expect(porTestid('tabla-versiones-configuracion')?.querySelectorAll('tbody tr')).toHaveLength(3);
    expect(porTestid('btn-expandir-versiones')).not.toBeNull();
  });

  it('con 3 versiones o menos no ofrece el control de expansión', async () => {
    const { porTestid } = await montar();
    expect(porTestid('btn-expandir-versiones')).toBeNull();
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

  it('abre la ayuda contextual de la clave activa con su snapshot y sin la región inline previa', async () => {
    const { escribir, pulsar, revisar, porTestid } = await montar();
    await escribir('select-clave-configuracion', 'mapa_calor', 'change');
    await escribir('editor-configuracion', '{"version": 1, "k_minimo": 8}');
    await escribir('input-descripcion-configuracion', 'Subir k en el piloto');
    await revisar();
    const dialogo = espiarDialogo();

    expect(porTestid<HTMLButtonElement>('btn-ayuda-restricciones')?.textContent?.trim()).toBe('¿Cómo funciona?');
    expect(porTestid('btn-ayuda-restricciones')?.getAttribute('aria-haspopup')).toBe('dialog');
    expect(porTestid('ayuda-restricciones')).toBeNull();
    expect(porTestid('tabla-ayuda-restricciones')).toBeNull();

    await pulsar('btn-ayuda-restricciones');
    expect(porTestid<HTMLButtonElement>('btn-ayuda-restricciones')?.disabled).toBe(false);

    const abiertas = aperturas(dialogo);
    expect(abiertas).toHaveLength(1);
    expect(abiertas[0]![0]).toBe(AyudaConfiguracionComponent);
    expect(dialogo.open).toHaveBeenCalledWith(
      AyudaConfiguracionComponent,
      expect.objectContaining({ ariaLabelledBy: 'qx-ayuda-configuracion-titulo', restoreFocus: true, backdropClass: 'cdk-overlay-dark-backdrop' }),
    );
    const ayuda = abiertas[0]![1].data;
    expect(ayuda.clave).toBe('mapa_calor');
    expect(ayuda.etiqueta).toBe('Mapa de calor (k mínimo)');
    expect(ayuda.descripcion).toBeTruthy();
    expect(ayuda.filas.length).toBeGreaterThan(0);
    for (const fila of ayuda.filas) expect(fila.clave).toBe('mapa_calor');

    // La pantalla conserva texto, descripción y revisión al abrir la ayuda.
    expect(porTestid<HTMLTextAreaElement>('editor-configuracion')?.value).toContain('"k_minimo": 8');
    expect(porTestid<HTMLInputElement>('input-descripcion-configuracion')?.value).toBe('Subir k en el piloto');
    expect(porTestid('diff-configuracion')).not.toBeNull();
  });

  it('congela la clave capturada al abrir aunque el selector cambie durante la carga', async () => {
    const { componente, escribir, pulsar, porTestid, esperarA } = await montar();
    let resolver!: (ayuda: AyudaConfiguracion) => void;
    const pendiente = new Promise<AyudaConfiguracion>((resolver_) => { resolver = resolver_; });
    const cargador = vi.fn((clave: ClaveConfiguracion) => (clave === 'mapa_calor' ? pendiente : Promise.reject(new Error('clave inesperada'))));
    (componente as unknown as { cargadorAyuda: (clave: ClaveConfiguracion) => Promise<AyudaConfiguracion> }).cargadorAyuda = cargador;
    await escribir('select-clave-configuracion', 'mapa_calor', 'change');

    await pulsar('btn-ayuda-restricciones');
    expect(porTestid<HTMLButtonElement>('btn-ayuda-restricciones')?.disabled).toBe(true);
    expect(porTestid('btn-ayuda-restricciones')?.getAttribute('aria-busy')).toBe('true');
    // Un segundo intento mientras carga no produce otra apertura.
    await pulsar('btn-ayuda-restricciones');

    await escribir('select-clave-configuracion', 'pipeline', 'change');
    resolver({
      clave: 'mapa_calor',
      etiqueta: 'Mapa de calor (k mínimo)',
      descripcion: null,
      filas: [{ campo: 'k_minimo', clave: 'mapa_calor', regla: 'Obligatorio', significado: 'Debe estar presente.', condicion: null }],
    });
    await esperarA(() => aperturas(espiarDialogo()).length > 0, 'la apertura del diálogo');

    expect(cargador).toHaveBeenCalledWith('mapa_calor');
    const abiertas = aperturas(espiarDialogo());
    expect(abiertas).toHaveLength(1);
    expect(abiertas[0]![1].data.clave).toBe('mapa_calor');
    expect(porTestid<HTMLButtonElement>('btn-ayuda-restricciones')?.disabled).toBe(false);
  });

  it('si falla la carga de la ayuda avisa sin impedir editar ni revisar', async () => {
    const { componente, escribir, pulsar, revisar, porTestid, esperarA } = await montar();
    // Se sustituye el cargador real para forzar el fallo sin tocar los schemas ni la validación.
    (componente as unknown as { cargadorAyuda: () => Promise<AyudaConfiguracion> }).cargadorAyuda = () =>
      Promise.reject(new Error('sin schemas'));
    await escribir('select-clave-configuracion', 'mapa_calor', 'change');
    await pulsar('btn-ayuda-restricciones');
    await esperarA(() => porTestid('admin-aviso') !== null, 'el aviso de fallo');
    expect(porTestid('admin-aviso')?.textContent).toContain('No pudimos cargar la ayuda de esta configuración');
    expect(porTestid<HTMLButtonElement>('btn-ayuda-restricciones')?.disabled).toBe(false);
    expect(porTestid<HTMLTextAreaElement>('editor-configuracion')).not.toBeNull();

    await escribir('editor-configuracion', '{"version": 1, "k_minimo": 6}');
    await revisar();
    expect(porTestid('diff-configuracion')?.textContent).toContain('/k_minimo');
  });

  it('explica con precisión cada bloqueo de Publicar y lo oculta cuando se puede publicar', async () => {
    const { escribir, revisar, porTestid } = await montar();
    await escribir('select-clave-configuracion', 'mapa_calor', 'change');

    // Revisión nula: hay que revisar primero.
    expect(porTestid('btn-publicar-configuracion-motivo')?.textContent).toContain('Primero usa Revisar cambios');

    // Revisión con errores del contrato.
    await escribir('editor-configuracion', '{"version": 1, "k_minimo": 0, "extra": true}');
    await revisar();
    expect(porTestid('btn-publicar-configuracion-motivo')?.textContent).toContain('Corrige los errores de validación');

    // Sin diferencias respecto de la vigente.
    await escribir('editor-configuracion', '{"version": 1, "k_minimo": 5}');
    await revisar();
    expect(porTestid('btn-publicar-configuracion-motivo')?.textContent).toContain('No hay cambios respecto de la versión vigente');

    // Revisión válida con cambios: sin motivo y botón habilitado.
    await escribir('editor-configuracion', '{"version": 1, "k_minimo": 7}');
    await revisar();
    expect(porTestid('btn-publicar-configuracion-motivo')).toBeNull();
    expect(porTestid<HTMLButtonElement>('btn-publicar-configuracion')?.disabled).toBe(false);
  });

  it('motivoPublicacion respeta la precedencia de revisión en curso y publicación en curso', async () => {
    const { componente } = await montar();
    const interno = componente as unknown as {
      ocupado: WritableSignal<boolean>;
      revisando: WritableSignal<boolean>;
      motivoPublicacion: Signal<string | null>;
    };
    expect(interno.motivoPublicacion()).toBe('Primero usa Revisar cambios para validar el contenido y ver el diff antes de publicar.');
    interno.revisando.set(true);
    expect(interno.motivoPublicacion()).toBe('La revisión de cambios está en curso.');
    interno.revisando.set(false);
    interno.ocupado.set(true);
    expect(interno.motivoPublicacion()).toBe('La publicación está en curso.');
    interno.ocupado.set(false);
  });
});
