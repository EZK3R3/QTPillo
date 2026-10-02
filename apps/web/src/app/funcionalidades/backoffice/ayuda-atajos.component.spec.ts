import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import type { Provider } from '@angular/core';
import { vi } from 'vitest';

import { montarComponente } from './admin/pruebas-admin.fixtures';
import {
  ATAJOS_BANDEJA,
  ATAJOS_EXPEDIENTE,
  ATAJOS_GENERALES,
  ATAJOS_LECTURA,
  ATAJOS_VISOR,
  AyudaAtajosComponent,
  esTeclaDeAtajo,
  type GrupoAtajos,
} from './ayuda-atajos.component';

/**
 * CA-guia-confianza-visor — «Cómo leer la confianza estimada» en la ayuda: aparece solo cuando el diálogo
 * se abre desde el expediente (su `DIALOG_DATA` incluye `ATAJOS_EXPEDIENTE`) y queda ausente en la ayuda
 * de las demás pantallas. La escala anuncia su significado a lectores de pantalla. `DIALOG_DATA`/`DialogRef`
 * falsos; la sección no toca ningún número ni añade elementos junto a ellos.
 */

const DATOS_EXPEDIENTE: readonly GrupoAtajos[] = [ATAJOS_EXPEDIENTE, ATAJOS_VISOR, ATAJOS_GENERALES];

function proveedores(datos: readonly GrupoAtajos[]): { providers: Provider[]; cerrar: ReturnType<typeof vi.fn> } {
  const cerrar = vi.fn();
  return {
    cerrar,
    providers: [
      { provide: DIALOG_DATA, useValue: datos },
      { provide: DialogRef, useValue: { close: cerrar } },
      { provide: Dialog, useValue: { open: vi.fn(), openDialogs: [] } },
    ],
  };
}

/** Títulos de los grupos de atajos, sin la guía de confianza (que no es un grupo). */
function titulosGrupos(raiz: HTMLElement): (string | null | undefined)[] {
  return [...raiz.querySelectorAll('section')]
    .filter((s) => s.getAttribute('data-testid') !== 'guia-confianza')
    .map((s) => s.querySelector('h3')?.textContent);
}

describe('AyudaAtajosComponent (CA-guia-confianza-visor)', () => {
  it('con la ayuda del expediente muestra la sección «Cómo leer la confianza estimada»', async () => {
    const { providers } = proveedores(DATOS_EXPEDIENTE);
    const { porTestid } = await montarComponente(AyudaAtajosComponent, providers);

    const seccion = porTestid('guia-confianza');
    expect(seccion).not.toBeNull();
    expect(seccion?.getAttribute('aria-labelledby')).toBe('qx-guia-confianza-titulo');
    expect(seccion?.querySelector('h3')?.getAttribute('id')).toBe('qx-guia-confianza-titulo');
    expect(seccion?.querySelector('h3')?.textContent).toBe('Cómo leer la confianza estimada');

    const escala = seccion?.querySelector('.escala');
    expect([...(escala?.querySelectorAll('.extremo') ?? [])].map((e) => e.textContent)).toEqual(['0', '1']);
    expect([...(seccion?.querySelectorAll('.leyenda-extremos span') ?? [])].map((e) => e.textContent)).toEqual(['menos seguridad', 'más seguridad']);
    expect([...(seccion?.querySelectorAll('.nota') ?? [])].map((e) => e.textContent)).toEqual([
      'Qué tan seguro estaba el análisis automático al marcar un dato.',
      'No es un porcentaje ni una probabilidad: no reemplaza tu revisión.',
    ]);
  });

  it('la escala anuncia su significado a lectores de pantalla y oculta los duplicados visuales', async () => {
    const { providers } = proveedores(DATOS_EXPEDIENTE);
    const { porTestid } = await montarComponente(AyudaAtajosComponent, providers);

    const seccion = porTestid('guia-confianza');
    const escala = seccion?.querySelector('.escala');
    expect(escala?.getAttribute('role')).toBe('img');
    expect(escala?.getAttribute('aria-label')).toBe('Escala de 0 a 1: junto al 0, menos seguridad; junto al 1, más seguridad');
    for (const elemento of seccion?.querySelectorAll('.extremo, .barra, .leyenda-extremos') ?? []) {
      expect(elemento.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('en la ayuda de las demás pantallas la sección está ausente y los grupos son los de siempre', async () => {
    for (const datos of [[ATAJOS_GENERALES], [ATAJOS_BANDEJA, ATAJOS_GENERALES]] as const) {
      const { providers } = proveedores(datos);
      const { raiz, porTestid } = await montarComponente(AyudaAtajosComponent, providers);

      expect(raiz.getAttribute('data-testid')).toBe('dialogo-atajos');
      expect(porTestid('guia-confianza')).toBeNull();
      expect(titulosGrupos(raiz)).toEqual([...datos.map((g) => g.titulo), 'En todas las pantallas']);
    }
  });

  it('los atajos existentes quedan intactos y «Cerrar» cierra el diálogo', async () => {
    const { providers, cerrar } = proveedores(DATOS_EXPEDIENTE);
    const { raiz, pulsar } = await montarComponente(AyudaAtajosComponent, providers);

    expect(titulosGrupos(raiz)).toEqual([
      'Expediente',
      'Visor de evidencia (con el foco en la imagen)',
      'En todo el backoffice',
      'En todas las pantallas',
    ]);
    const teclas = [...raiz.querySelectorAll('kbd')].map((k) => k.textContent);
    for (const tecla of ['a', 'r', 'd', 'u', 'b', 'g', 'v', 'e', '1–8', '?', '+', '−', '0', '←', '→', '↑', '↓', '[', ']', 'o']) {
      expect(teclas).toContain(tecla);
    }

    await pulsar('btn-cerrar-atajos');
    expect(cerrar).toHaveBeenCalledTimes(1);
  });
});

describe('AyudaAtajosComponent: lectura en voz alta en todas las pantallas', () => {
  it('termina siempre con «En todas las pantallas»: los tres atajos de la lectura y la nota para Mac', async () => {
    for (const datos of [[ATAJOS_GENERALES], DATOS_EXPEDIENTE] as const) {
      const { providers } = proveedores(datos);
      const { raiz } = await montarComponente(AyudaAtajosComponent, providers);
      const secciones = [...raiz.querySelectorAll('section')].filter((s) => s.getAttribute('data-testid') !== 'guia-confianza');
      const lectura = secciones.at(-1)!;
      expect(lectura.querySelector('h3')?.textContent).toBe('En todas las pantallas');
      expect([...lectura.querySelectorAll('kbd')].map((k) => k.textContent)).toEqual(['Alt + Mayús + L', 'Alt + Mayús + P', 'Alt + Mayús + D']);
      expect([...lectura.querySelectorAll('dd')].map((d) => d.textContent)).toEqual(ATAJOS_LECTURA.atajos.map((a) => a.accion));
      expect(lectura.querySelector('.nota')?.textContent).toBe('En Mac, usa Opción en lugar de Alt.');
    }
  });

  it('Alt+Mayús nunca es un atajo de una letra del backoffice: no choca con «d», «r», «?» ni los demás', () => {
    for (const code of ['KeyL', 'KeyP', 'KeyD']) {
      const evento = new KeyboardEvent('keydown', { code, key: code.slice(3).toLowerCase(), altKey: true, shiftKey: true });
      expect(esTeclaDeAtajo(evento)).toBe(false);
    }
    const letras = [ATAJOS_GENERALES, ATAJOS_BANDEJA, ATAJOS_EXPEDIENTE, ATAJOS_VISOR].flatMap((g) => g.atajos.flatMap((a) => a.teclas));
    expect(letras.some((t) => /alt/i.test(t))).toBe(false);
  });
});
