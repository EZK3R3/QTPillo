import { Component, signal, viewChild, type Provider } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { vi } from 'vitest';

import { qxCumple, qxMostrar, qxNoCumple, qxOcultar, qxSinComprobar } from '../../compartido/ui/iconos-credenciales';
import {
  CARGADOR_CONTRASENAS_COMUNES,
  CampoContrasenaComponent,
  type ErrorCampoContrasena,
  type ModoCampoContrasena,
} from './campo-contrasena.component';
import { TEXTOS_COMPROBACION } from './credenciales.logica';

/** DA-76, AC-11, E11.3 — `qx-campo-contrasena`: autocomplete, mostrar con `aria-pressed`, Bloq Mayús y comprobaciones con texto. */

/** Hijos del `<svg>` que pinta un `ng-icon`, para compararlos con los del trazado local registrado. */
function trazadoPintado(icono: Element | null | undefined): string {
  return icono?.querySelector('svg')?.innerHTML ?? '';
}

function trazadoDe(svg: string): string {
  const plantilla = document.createElement('template');
  plantilla.innerHTML = svg;
  return plantilla.content.firstElementChild?.innerHTML ?? '';
}

@Component({
  imports: [CampoContrasenaComponent],
  template: `
    <form (submit)="$event.preventDefault()">
      <qx-campo-contrasena id="nueva" [etiqueta]="etiqueta()" [modo]="modo()" [correo]="correo()" [error]="error()" [(valor)]="valor" />
    </form>
  `,
})
class AnfitrionComponent {
  readonly etiqueta = signal('Contraseña nueva');
  readonly modo = signal<ModoCampoContrasena>('nueva');
  readonly correo = signal<string | null>('persona@example.com');
  readonly error = signal<ErrorCampoContrasena | null>(null);
  readonly valor = signal('');
  readonly campo = viewChild.required(CampoContrasenaComponent);
}

function montar(modo: ModoCampoContrasena = 'nueva', providers: Provider[] = []) {
  TestBed.configureTestingModule({ imports: [AnfitrionComponent], providers });
  const fixture: ComponentFixture<AnfitrionComponent> = TestBed.createComponent(AnfitrionComponent);
  fixture.componentInstance.modo.set(modo);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const $ = <T extends HTMLElement = HTMLElement>(testid: string) => el.querySelector<T>(`[data-testid="${testid}"]`);
  const input = () => $<HTMLInputElement>('input-contrasena-nueva') as HTMLInputElement;
  const boton = () => $<HTMLButtonElement>('btn-mostrar-contrasena-nueva') as HTMLButtonElement;
  const comprobacion = (id: string) => el.querySelector<HTMLElement>(`[data-comprobacion="${id}"]`);
  const escribir = (texto: string) => {
    input().value = texto;
    input().dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  /** Evento de teclado con el estado de Bloq Mayús fijado (jsdom no simula el modificador). */
  const tecla = (tipo: 'keydown' | 'keyup', bloqMayus: boolean) => {
    const evento = new KeyboardEvent(tipo, { key: 'A' });
    Object.defineProperty(evento, 'getModifierState', { value: (modificador: string) => modificador === 'CapsLock' && bloqMayus });
    input().dispatchEvent(evento);
    fixture.detectChanges();
  };
  return { fixture, anfitrion: fixture.componentInstance, el, $, input, boton, comprobacion, escribir, tecla };
}

describe('qx-campo-contrasena', () => {
  it('modo nueva: etiqueta asociada, new-password, sin corrector ni mayúscula automática, sin maxlength y sin id en el host', () => {
    const { el, input } = montar('nueva');
    const etiqueta = el.querySelector('label');
    expect(etiqueta?.textContent?.trim()).toBe('Contraseña nueva');
    expect(etiqueta?.getAttribute('for')).toBe('contrasena-nueva');
    expect(input().id).toBe('contrasena-nueva');
    expect(input().getAttribute('name')).toBe('contrasena-nueva');
    expect(input().type).toBe('password');
    expect(input().getAttribute('autocomplete')).toBe('new-password');
    expect(input().getAttribute('spellcheck')).toBe('false');
    expect(input().getAttribute('autocapitalize')).toBe('off');
    expect(input().hasAttribute('maxlength')).toBe(false);
    const host = el.querySelector('qx-campo-contrasena');
    expect(host?.hasAttribute('id')).toBe(false);
    expect(host?.getAttribute('data-modo')).toBe('nueva');
  });

  it('modo actual: current-password y sin comprobaciones', () => {
    const { $, input } = montar('actual');
    expect(input().getAttribute('autocomplete')).toBe('current-password');
    expect($('comprobaciones-contrasena-nueva')).toBeNull();
    expect(input().getAttribute('aria-describedby')).toBe('bloq-mayus-nueva');
  });

  it('el valor es bidireccional: escribir actualiza la página y la página actualiza el campo', () => {
    const { anfitrion, fixture, input, escribir } = montar();
    escribir('abc');
    expect(anfitrion.valor()).toBe('abc');
    anfitrion.valor.set('xyz');
    fixture.detectChanges();
    expect(input().value).toBe('xyz');
  });

  it('pegar está permitido (WCAG 3.3.8)', () => {
    const { input } = montar();
    const pegar = new Event('paste', { bubbles: true, cancelable: true });
    input().dispatchEvent(pegar);
    expect(pegar.defaultPrevented).toBe(false);
  });

  it('«Mostrar» es un conmutador con aria-pressed y nombre accesible con la etiqueta', () => {
    const { boton, input, fixture } = montar();
    expect(boton().type).toBe('button');
    expect(boton().getAttribute('aria-pressed')).toBe('false');
    expect(boton().getAttribute('aria-label')).toBe('Mostrar contraseña nueva');
    expect(boton().getAttribute('aria-controls')).toBe('contrasena-nueva');
    expect(boton().textContent).toContain('Mostrar');
    expect(boton().querySelector('ng-icon')?.getAttribute('aria-hidden')).toBe('true');
    boton().click();
    fixture.detectChanges();
    expect(boton().getAttribute('aria-pressed')).toBe('true');
    expect(input().type).toBe('text');
    boton().click();
    fixture.detectChanges();
    expect(boton().getAttribute('aria-pressed')).toBe('false');
    expect(input().type).toBe('password');
  });

  it('sin etiqueta, el botón se llama «Mostrar contraseña»', () => {
    const { anfitrion, fixture, boton } = montar();
    anfitrion.etiqueta.set('  ');
    fixture.detectChanges();
    expect(boton().getAttribute('aria-label')).toBe('Mostrar contraseña');
  });

  it('la contraseña vuelve a ocultarse al enviar el formulario que la contiene', () => {
    const { el, boton, input, fixture } = montar();
    boton().click();
    fixture.detectChanges();
    expect(input().type).toBe('text');
    el.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    fixture.detectChanges();
    expect(input().type).toBe('password');
    expect(boton().getAttribute('aria-pressed')).toBe('false');
  });

  it('Bloq Mayús: aviso en una región aria-live que existe siempre; se apaga al soltarlo y al salir del campo', () => {
    const { el, $, input, tecla, fixture } = montar();
    const region = el.querySelector('#bloq-mayus-nueva');
    expect(region?.getAttribute('aria-live')).toBe('polite');
    expect(input().getAttribute('aria-describedby')).toContain('bloq-mayus-nueva');
    expect($('aviso-bloq-mayus-nueva')).toBeNull();
    tecla('keydown', true);
    expect($('aviso-bloq-mayus-nueva')?.textContent?.trim()).toBe('Bloq Mayús está activado.');
    expect(region?.contains($('aviso-bloq-mayus-nueva'))).toBe(true);
    tecla('keyup', false);
    expect($('aviso-bloq-mayus-nueva')).toBeNull();
    tecla('keydown', true);
    input().dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect($('aviso-bloq-mayus-nueva')).toBeNull();
  });

  it('un evento sin getModifierState no cambia el aviso', () => {
    const { $, input, fixture } = montar();
    const evento = new Event('keydown');
    input().dispatchEvent(evento);
    fixture.detectChanges();
    expect($('aviso-bloq-mayus-nueva')).toBeNull();
  });

  it('comprobaciones con texto: pendientes sin palabra al empezar y «Cumple»/«No cumple» al escribir', () => {
    const { $, input, comprobacion, escribir } = montar();
    const lista = $('comprobaciones-contrasena-nueva');
    expect(lista?.id).toBe('comprobaciones-contrasena-nueva');
    expect(input().getAttribute('aria-describedby')).toBe('bloq-mayus-nueva comprobaciones-contrasena-nueva');
    expect(lista?.querySelectorAll('li')).toHaveLength(4);
    for (const li of Array.from(lista?.querySelectorAll('li') ?? [])) {
      expect(li.getAttribute('data-estado')).toBe('pendiente');
      expect(li.querySelector('.estado')).toBeNull();
      expect(li.querySelector('ng-icon')?.getAttribute('aria-hidden')).toBe('true');
    }
    escribir('1234');
    expect(comprobacion('longitud')?.getAttribute('data-estado')).toBe('no_cumple');
    expect(comprobacion('longitud')?.textContent).toContain(`No cumple: ${TEXTOS_COMPROBACION.longitud}`);
    expect(comprobacion('maximo')?.getAttribute('data-estado')).toBe('cumple');
    expect(comprobacion('maximo')?.textContent).toContain(`Cumple: ${TEXTOS_COMPROBACION.maximo}`);
    expect(comprobacion('comun')?.getAttribute('data-estado')).toBe('no_cumple');
    expect(comprobacion('correo')?.getAttribute('data-estado')).toBe('cumple');
  });

  it('carga la lista de comunes con la primera escritura y marca una contraseña común', async () => {
    const { comprobacion, escribir, fixture } = montar();
    escribir('contraseña');
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(comprobacion('comun')?.getAttribute('data-estado')).toBe('no_cumple');
    });
    escribir('caballo correcto batería grapa');
    expect(comprobacion('comun')?.getAttribute('data-estado')).toBe('cumple');
    expect(comprobacion('longitud')?.getAttribute('data-estado')).toBe('cumple');
  });

  it('si la lista no carga, «común» queda pendiente y la escritura siguiente reintenta, con una sola carga a la vez', async () => {
    let resolver: (lista: ReadonlySet<string> | null) => void = () => undefined;
    const cargar = vi.fn(() => new Promise<ReadonlySet<string> | null>((r) => (resolver = r)));
    const { comprobacion, escribir, fixture } = montar('nueva', [{ provide: CARGADOR_CONTRASENAS_COMUNES, useValue: cargar }]);
    escribir('c');
    escribir('co');
    expect(cargar).toHaveBeenCalledTimes(1);
    resolver(null);
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();
    escribir('contraseña');
    expect(comprobacion('comun')?.getAttribute('data-estado')).toBe('pendiente');
    expect(cargar).toHaveBeenCalledTimes(2);
    resolver(new Set(['contrasena']));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(comprobacion('comun')?.getAttribute('data-estado')).toBe('no_cumple');
    });
    escribir('contraseña1');
    expect(cargar).toHaveBeenCalledTimes(2);
  });

  it('fuera de un formulario funciona igual (no hay envío que escuchar)', () => {
    const fixture = TestBed.createComponent(CampoContrasenaComponent);
    fixture.componentRef.setInput('id', 'suelto');
    fixture.componentRef.setInput('etiqueta', 'Contraseña');
    fixture.componentRef.setInput('modo', 'actual');
    fixture.componentRef.setInput('valor', 'secreta-de-prueba');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const campo = el.querySelector<HTMLInputElement>('[data-testid="input-contrasena-suelto"]');
    const boton = el.querySelector<HTMLButtonElement>('[data-testid="btn-mostrar-contrasena-suelto"]');
    expect(campo?.value).toBe('secreta-de-prueba');
    expect(boton?.getAttribute('aria-label')).toBe('Mostrar contraseña');
    boton?.click();
    fixture.detectChanges();
    expect(campo?.type).toBe('text');
  });

  it('la comprobación del correo sigue al correo de la página', () => {
    const { anfitrion, fixture, comprobacion, escribir } = montar();
    escribir('persona2026');
    expect(comprobacion('correo')?.getAttribute('data-estado')).toBe('no_cumple');
    anfitrion.correo.set(null);
    fixture.detectChanges();
    expect(comprobacion('correo')?.getAttribute('data-estado')).toBe('pendiente');
  });

  it('con error: mensaje y código bajo el control, aria-invalid y aria-describedby hacia el error primero', () => {
    const { anfitrion, fixture, $, input } = montar();
    expect(input().hasAttribute('aria-invalid')).toBe(false);
    anfitrion.error.set({ codigo: 'ACC-CONTRASENA-CORTA', mensaje: 'La contraseña debe tener al menos 8 caracteres.' });
    fixture.detectChanges();
    const error = $('error-contrasena-nueva');
    expect(error?.id).toBe('error-contrasena-nueva');
    expect(error?.textContent).toContain('La contraseña debe tener al menos 8 caracteres.');
    expect(error?.textContent).toContain('(ACC-CONTRASENA-CORTA)');
    expect(input().getAttribute('aria-invalid')).toBe('true');
    expect(input().getAttribute('aria-describedby')).toBe('error-contrasena-nueva bloq-mayus-nueva comprobaciones-contrasena-nueva');
    anfitrion.error.set(null);
    fixture.detectChanges();
    expect($('error-contrasena-nueva')).toBeNull();
    expect(input().hasAttribute('aria-invalid')).toBe(false);
  });

  it('enfocar() lleva el foco al campo (la página anuncia así un error)', () => {
    const { anfitrion, input } = montar();
    anfitrion.campo().enfocar();
    expect(document.activeElement).toBe(input());
  });

  it('A-11: pinta los trazados locales (web.md §2): ojo según «Mostrar» y un ícono por estado de la comprobación', async () => {
    const avisos = vi.spyOn(console, 'warn');
    const { boton, fixture, comprobacion, escribir } = montar();
    await fixture.whenStable();
    expect(trazadoPintado(boton().querySelector('ng-icon'))).toBe(trazadoDe(qxMostrar));
    expect(trazadoPintado(comprobacion('longitud')?.querySelector('ng-icon'))).toBe(trazadoDe(qxSinComprobar));
    boton().click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(trazadoPintado(boton().querySelector('ng-icon'))).toBe(trazadoDe(qxOcultar));
    escribir('1234');
    await fixture.whenStable();
    expect(trazadoPintado(comprobacion('longitud')?.querySelector('ng-icon'))).toBe(trazadoDe(qxNoCumple));
    expect(trazadoPintado(comprobacion('maximo')?.querySelector('ng-icon'))).toBe(trazadoDe(qxCumple));
    // Un nombre sin registrar solo avisa por consola («No icon named …») y deja el ícono vacío.
    expect(avisos.mock.calls.flat().join(' ')).not.toMatch(/No icon named/);
    avisos.mockRestore();
  });

  it('los trazados locales del campo son SVG de Lucide sin xmlns ni tamaño fijo y con el trazo configurable', () => {
    for (const svg of [qxMostrar, qxOcultar, qxCumple, qxNoCumple, qxSinComprobar]) {
      const apertura = svg.slice(0, svg.indexOf('>') + 1);
      expect(apertura).toBe(
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)">',
      );
      expect(svg).not.toMatch(/xmlns|http:/);
    }
  });
});
