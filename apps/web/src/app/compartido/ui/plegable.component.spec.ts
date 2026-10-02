import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { ContenidoPlegableDirective, PlegableComponent } from './plegable.component';

/**
 * `qx-plegable`: encabezado con botón `aria-expanded`/`aria-controls`, resumen visible solo plegado y contenido de
 * `ng-template` creado en la primera apertura y conservado (oculto) después.
 */

let creaciones = 0;

@Component({
  selector: 'qx-prueba-contenido',
  template: `<p data-testid="contenido-real">Contenido</p>`,
})
class ContenidoPruebaComponent {
  constructor() {
    creaciones++;
  }
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PlegableComponent, ContenidoPlegableDirective, ContenidoPruebaComponent],
  template: `
    <qx-plegable clave="evaluacion" titulo="Evaluación de la evidencia" ancla="exp-score" testid="grupo-expediente" prefijo="grupo" atajo="4" [resumen]="resumen()" [(abierto)]="abierto">
      <ng-template qxContenidoPlegable><qx-prueba-contenido /></ng-template>
    </qx-plegable>
  `,
})
class AnfitrionComponent {
  readonly abierto = signal(false);
  readonly resumen = signal('92/100 · Revisión alta');
}

async function pintar() {
  creaciones = 0;
  const fixture = TestBed.createComponent(AnfitrionComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  const raiz = fixture.nativeElement as HTMLElement;
  const refrescar = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  return {
    fixture,
    raiz,
    refrescar,
    porTestid: (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`),
  };
}

describe('PlegableComponent', () => {
  it('plegado: botón dentro del encabezado con el ancla, aria-expanded=false, resumen como descripción y sin contenido creado', async () => {
    const { raiz, porTestid } = await pintar();
    const grupo = porTestid('grupo-expediente');
    expect(grupo?.dataset['grupo']).toBe('evaluacion');
    expect(grupo?.dataset['abierto']).toBe('false');
    const boton = porTestid('btn-grupo-evaluacion') as HTMLButtonElement;
    expect(boton.closest('h2')?.id).toBe('exp-score');
    expect(boton.getAttribute('aria-expanded')).toBe('false');
    expect(boton.getAttribute('aria-keyshortcuts')).toBe('4');
    const cuerpo = raiz.querySelector<HTMLElement>(`#${boton.getAttribute('aria-controls') ?? ''}`);
    expect(cuerpo?.hidden).toBe(true);
    const resumen = porTestid('grupo-resumen');
    expect(resumen?.textContent).toBe('92/100 · Revisión alta');
    expect(boton.getAttribute('aria-describedby')).toBe(resumen?.id);
    expect(porTestid('contenido-real')).toBeNull();
    expect(creaciones).toBe(0);
  });

  it('al abrir crea el contenido, oculta el resumen y avisa al anfitrión; al plegar lo conserva oculto sin recrearlo', async () => {
    const { fixture, porTestid, refrescar } = await pintar();
    const boton = porTestid('btn-grupo-evaluacion') as HTMLButtonElement;
    boton.click();
    await refrescar();
    expect(fixture.componentInstance.abierto()).toBe(true);
    expect(boton.getAttribute('aria-expanded')).toBe('true');
    expect(boton.getAttribute('aria-describedby')).toBeNull();
    expect(porTestid('grupo-resumen')).toBeNull();
    expect(porTestid('contenido-real')).not.toBeNull();
    expect(porTestid('grupo-contenido')?.hidden).toBe(false);

    boton.click();
    await refrescar();
    expect(boton.getAttribute('aria-expanded')).toBe('false');
    expect(porTestid('grupo-contenido')?.hidden).toBe(true);
    expect(porTestid('contenido-real')).not.toBeNull();

    boton.click();
    await refrescar();
    expect(creaciones).toBe(1);
  });

  it('el anfitrión lo abre desde fuera (model) y puede darle el foco al botón', async () => {
    const { fixture, porTestid, refrescar } = await pintar();
    fixture.componentInstance.abierto.set(true);
    await refrescar();
    expect(porTestid('btn-grupo-evaluacion')?.getAttribute('aria-expanded')).toBe('true');
    expect(porTestid('contenido-real')).not.toBeNull();

    const plegable = fixture.debugElement.query((d) => d.componentInstance instanceof PlegableComponent).componentInstance as PlegableComponent;
    plegable.enfocar();
    expect(document.activeElement).toBe(porTestid('btn-grupo-evaluacion'));
  });

  it('sin resumen no pinta la línea ni la descripción', async () => {
    const { fixture, porTestid, refrescar } = await pintar();
    fixture.componentInstance.resumen.set('');
    await refrescar();
    expect(porTestid('grupo-resumen')).toBeNull();
    expect(porTestid('btn-grupo-evaluacion')?.getAttribute('aria-describedby')).toBeNull();
  });
});
