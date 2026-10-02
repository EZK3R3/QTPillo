import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { ControlSegmentadoComponent, type OpcionSegmentada } from './control-segmentado.component';
import { qxVistaDetallada, qxVistaSimplificada } from './iconos-expediente';

/** `qx-control-segmentado`: radiogroup con tabindex itinerante; flechas, Inicio y Fin mueven el foco y eligen. */

const OPCIONES: readonly OpcionSegmentada[] = [
  { valor: 'simplificada', etiqueta: 'Simplificada', icono: qxVistaSimplificada },
  { valor: 'detallada', etiqueta: 'Detallada', icono: qxVistaDetallada },
];

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ControlSegmentadoComponent],
  template: `<qx-control-segmentado clave="vista" etiqueta="Vista del expediente" [opciones]="opciones" [(valor)]="valor" />`,
})
class AnfitrionComponent {
  readonly opciones = OPCIONES;
  readonly valor = signal('simplificada');
}

async function pintar() {
  const fixture = TestBed.createComponent(AnfitrionComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  const raiz = fixture.nativeElement as HTMLElement;
  const refrescar = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  const opcion = (valor: string) => raiz.querySelector<HTMLButtonElement>(`[data-testid="opcion-vista-${valor}"]`) as HTMLButtonElement;
  return { fixture, raiz, refrescar, opcion };
}

/** El gestor de foco del CDK lee `keyCode`, como los navegadores. */
const CODIGOS: Readonly<Record<string, number>> = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35, Enter: 13, v: 86 };
const tecla = (elemento: HTMLElement, key: string) => {
  const evento = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  Object.defineProperty(evento, 'keyCode', { value: CODIGOS[key] ?? 0 });
  elemento.dispatchEvent(evento);
};

describe('ControlSegmentadoComponent', () => {
  it('radiogroup con nombre; solo la opción elegida entra en el orden de tabulación', async () => {
    const { raiz, opcion } = await pintar();
    const grupo = raiz.querySelector<HTMLElement>('[data-testid="control-vista"]');
    expect(grupo?.getAttribute('role')).toBe('radiogroup');
    expect(grupo?.getAttribute('aria-label')).toBe('Vista del expediente');
    expect(opcion('simplificada').getAttribute('role')).toBe('radio');
    expect(opcion('simplificada').getAttribute('aria-checked')).toBe('true');
    expect(opcion('simplificada').tabIndex).toBe(0);
    expect(opcion('detallada').getAttribute('aria-checked')).toBe('false');
    expect(opcion('detallada').tabIndex).toBe(-1);
    expect(opcion('detallada').textContent?.trim()).toBe('Detallada');
    expect(opcion('detallada').querySelector('ng-icon')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('clic elige y actualiza el model del anfitrión', async () => {
    const { fixture, refrescar, opcion } = await pintar();
    opcion('detallada').click();
    await refrescar();
    expect(fixture.componentInstance.valor()).toBe('detallada');
    expect(opcion('detallada').getAttribute('aria-checked')).toBe('true');
    expect(opcion('detallada').tabIndex).toBe(0);
    expect(opcion('simplificada').tabIndex).toBe(-1);
  });

  it('las flechas mueven el foco y eligen, con vuelta al inicio; Inicio y Fin van a los extremos', async () => {
    const { fixture, refrescar, opcion } = await pintar();
    opcion('simplificada').focus();
    tecla(opcion('simplificada'), 'ArrowRight');
    await refrescar();
    expect(fixture.componentInstance.valor()).toBe('detallada');
    expect(document.activeElement).toBe(opcion('detallada'));

    tecla(opcion('detallada'), 'ArrowRight');
    await refrescar();
    expect(fixture.componentInstance.valor()).toBe('simplificada');

    tecla(opcion('simplificada'), 'End');
    await refrescar();
    expect(fixture.componentInstance.valor()).toBe('detallada');
    tecla(opcion('detallada'), 'Home');
    await refrescar();
    expect(fixture.componentInstance.valor()).toBe('simplificada');

    tecla(opcion('simplificada'), 'ArrowDown');
    await refrescar();
    expect(fixture.componentInstance.valor()).toBe('detallada');
  });

  it('otras teclas no cambian la elección', async () => {
    const { fixture, refrescar, opcion } = await pintar();
    tecla(opcion('simplificada'), 'v');
    tecla(opcion('simplificada'), 'Enter');
    await refrescar();
    expect(fixture.componentInstance.valor()).toBe('simplificada');
  });
});
