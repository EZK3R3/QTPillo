import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { cruzarInventario, type ElementoPresente } from '../../compartido/privacidad/inventario.logica';
import { ALMACENES, REGISTRO_ALMACENAMIENTO, type Almacen } from '../../compartido/privacidad/registro-almacenamiento';
import type { ResumenCentro } from './centro-privacidad.service';
import { InventarioDispositivoComponent } from './inventario-dispositivo.component';

const PRESENTES: ElementoPresente[] = [
  { almacen: 'localStorage', clave: 'sb-abcdefgh-auth-token', bytes: 4200 },
  { almacen: 'localStorage', clave: 'qtpillo.tema', bytes: 36 },
  { almacen: 'localStorage', clave: 'otra-app.dato', bytes: 20 },
];

const resumen = (cambio: Partial<ResumenCentro> = {}): ResumenCentro => ({
  filas: cruzarInventario(REGISTRO_ALMACENAMIENTO, PRESENTES, new Set<Almacen>(ALMACENES), 'portal'),
  pendientes: 1,
  dondeCola: 'dispositivo',
  cookies: 0,
  espacio: { usado: 2048, cuota: null },
  sesion: 'anonima',
  ...cambio,
});

@Component({
  imports: [InventarioDispositivoComponent],
  template: `<qx-inventario-dispositivo [resumen]="datos()" />`,
})
class AnfitrionComponent {
  readonly datos = signal(resumen());
}

describe('InventarioDispositivoComponent', () => {
  async function montar() {
    TestBed.configureTestingModule({ imports: [AnfitrionComponent] });
    const fixture = TestBed.createComponent(AnfitrionComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('una fila por dato con estado, categoría, dónde, nombre técnico y conservación; nunca el contenido', async () => {
    const { el } = await montar();
    const filas = [...el.querySelectorAll<HTMLElement>('[data-testid="inventario-fila"]')];
    // Una por entrada que aplica al portal (las solo del backoffice no) y una por lo no declarado.
    expect(filas).toHaveLength(REGISTRO_ALMACENAMIENTO.entradas.filter((e) => e.superficie.includes('portal')).length + 1);
    const sesion = filas.find((f) => f.dataset['clave'] === 'sb-<ref>-auth-token' && f.dataset['almacen'] === 'localStorage')!;
    expect(sesion.dataset['estado']).toBe('guardado');
    expect(sesion.textContent).toContain('Necesaria');
    expect(sesion.textContent).toContain('Almacenamiento local del navegador');
    expect(sesion.textContent).toContain('Guardado (4,1 kB)');
    const tema = filas.find((f) => f.dataset['clave'] === 'qtpillo.tema')!;
    expect(tema.textContent).toContain('Preferencia');
    expect(tema.textContent).toContain('Guardado (36 bytes)');
    // El nombre técnico es el del registro (el patrón), no la clave concreta con la referencia del proyecto.
    expect(el.textContent).not.toContain('sb-abcdefgh-auth-token');
  });

  it('lo no declarado sale marcado', async () => {
    const { el } = await montar();
    const ajena = el.querySelector<HTMLElement>('[data-testid="inventario-fila"][data-clave="otra-app.dato"]')!;
    expect(ajena.dataset['declarada']).toBe('false');
    expect(ajena.textContent).toContain('No declarado');
    expect(ajena.textContent).toContain('QTPillo no reconoce este dato');
  });

  it('cola, copia de la aplicación, espacio y «¿Y las cookies?» con el conteo real', async () => {
    const { fixture, el } = await montar();
    expect(el.querySelector('[data-testid="privacidad-cola"]')?.getAttribute('data-pendientes')).toBe('1');
    expect(el.querySelector('[data-testid="privacidad-cola"]')?.textContent).toContain('Hay 1 reporte sin enviar');
    expect(el.querySelector('[data-testid="privacidad-copia-aplicacion"]')?.textContent).toContain('no la quita');
    expect(el.querySelector('[data-testid="privacidad-espacio"]')?.textContent).toContain('2 kB');
    expect(el.querySelector('[data-testid="privacidad-cookies"]')?.textContent).toContain('no hay ninguna cookie');
    fixture.componentInstance.datos.set(resumen({ cookies: 2, espacio: null, pendientes: null }));
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="privacidad-cookies"]')?.getAttribute('data-cantidad')).toBe('2');
    expect(el.querySelector('[data-testid="privacidad-espacio"]')).toBeNull();
    expect(el.querySelector('[data-testid="privacidad-cola"]')?.textContent).toContain('No pudimos revisar');
  });
});
