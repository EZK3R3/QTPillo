import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import type { Observable } from 'rxjs';
import { of } from 'rxjs';
import { vi } from 'vitest';

import { AyudaConfiguracionComponent, abrirAyudaConfiguracion } from './ayuda-configuracion.component';
import { ETIQUETA_CLAVE, type AyudaConfiguracion } from './configuraciones.logica';
import { montarComponente } from './pruebas-admin.fixtures';

/** Instantánea representativa de una clave: título, descripción raíz y tres filas solo de `mapa_calor`. */
const AYUDA: AyudaConfiguracion = {
  clave: 'mapa_calor',
  etiqueta: ETIQUETA_CLAVE.mapa_calor,
  descripcion: 'Mínimo de reportes que debe tener una celda del mapa de calor para publicarse.',
  filas: [
    { campo: '(raíz)', clave: 'mapa_calor', regla: 'No admite propiedades adicionales', significado: 'Solo se permiten las propiedades declaradas.', condicion: null },
    { campo: 'k_minimo', clave: 'mapa_calor', regla: 'Obligatorio', significado: 'Debe estar presente.', condicion: null },
    { campo: 'k_minimo', clave: 'mapa_calor', regla: 'Mínimo 1', significado: 'No puede ser menor que 1.', condicion: null },
  ],
};

async function montar(ayuda: AyudaConfiguracion = AYUDA) {
  const cerrar = vi.fn();
  const montaje = await montarComponente(AyudaConfiguracionComponent, [
    { provide: DIALOG_DATA, useValue: ayuda },
    { provide: DialogRef, useValue: { close: cerrar } },
  ]);
  return { ...montaje, cerrar };
}

describe('AyudaConfiguracionComponent', () => {
  it('muestra el título de la clave, su descripción raíz y solo sus filas en cuatro columnas', async () => {
    const { porTestid, raiz } = await montar();

    expect(raiz.getAttribute('data-testid')).toBe('dialogo-ayuda-configuracion');
    expect(raiz.querySelector('h2')?.textContent).toBe(`¿Cómo funciona ${ETIQUETA_CLAVE.mapa_calor}?`);
    expect(porTestid('descripcion-ayuda-configuracion')?.textContent).toContain('Mínimo de reportes');

    const tabla = porTestid('tabla-ayuda-configuracion');
    expect([...(tabla?.querySelectorAll('thead th') ?? [])].map((th) => th.textContent)).toEqual(['Campo', 'Regla', 'Condición', 'Qué significa']);
    expect(tabla?.querySelectorAll('tbody tr')).toHaveLength(3);
    const texto = tabla?.textContent ?? '';
    expect(texto).toContain('k_minimo');
    expect(texto).toContain('Mínimo 1');
    expect(texto).toContain('—');
    // El título ya identifica el contexto: no hay filas ni nombres de otras claves.
    expect(texto).not.toContain('pesos_senales');
    expect(texto).not.toContain('metas_reto');
  });

  it('sin descripción raíz omite la introducción pero conserva las reglas', async () => {
    const { porTestid } = await montar({ ...AYUDA, descripcion: null });

    expect(porTestid('descripcion-ayuda-configuracion')).toBeNull();
    expect(porTestid('tabla-ayuda-configuracion')?.querySelectorAll('tbody tr')).toHaveLength(3);
  });

  it('Cerrar devuelve el control invocando DialogRef.close', async () => {
    const { pulsar, cerrar } = await montar();

    await pulsar('btn-cerrar-ayuda-configuracion');
    expect(cerrar).toHaveBeenCalledTimes(1);
  });
});

describe('abrirAyudaConfiguracion', () => {
  function dialogoFalso(openDialogs: readonly { readonly componentInstance: unknown }[] = []) {
    const open = vi.fn((): { closed: Observable<unknown> } => ({ closed: of(undefined) }));
    return { open, openDialogs: [...openDialogs], dialogo: { open, openDialogs } as unknown as Dialog };
  }

  it('abre el diálogo con el payload, el título accesible, foco restaurado y backdrop oscuro', () => {
    const { open, dialogo } = dialogoFalso();

    abrirAyudaConfiguracion(dialogo, AYUDA);

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(AyudaConfiguracionComponent, {
      data: AYUDA,
      ariaLabelledBy: 'qx-ayuda-configuracion-titulo',
      restoreFocus: true,
      backdropClass: 'cdk-overlay-dark-backdrop',
    });
  });

  it('no abre una segunda instancia si ya hay una abierta', () => {
    const abierta = Object.create(AyudaConfiguracionComponent.prototype) as AyudaConfiguracionComponent;
    const { open, dialogo } = dialogoFalso([{ componentInstance: abierta }]);

    abrirAyudaConfiguracion(dialogo, AYUDA);

    expect(open).not.toHaveBeenCalled();
  });
});
