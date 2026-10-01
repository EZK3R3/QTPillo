import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { ConsentimientoComponent } from './consentimiento.component';
import type { AvisoLegal } from './servicios/consentimiento.service';

const AVISO: AvisoLegal = {
  id: 'aviso-2',
  version: '2',
  titulo: 'Aviso de privacidad',
  contenido_md: 'Al tocar «Acepto y continúo» autorizas el tratamiento de tus datos según la **Ley 1581 de 2012**.',
  sha256: 'a'.repeat(64),
};

@Component({
  imports: [ConsentimientoComponent],
  template: `<qx-consentimiento [aviso]="aviso()" (aceptado)="aceptados = aceptados + 1; ultima = $event" />`,
})
class AnfitrionComponent {
  readonly aviso = signal(AVISO);
  aceptados = 0;
  ultima: { readonly excluirFotosEntrenamiento: boolean } | null = null;
}

describe('ConsentimientoComponent', () => {
  async function montar() {
    TestBed.configureTestingModule({ imports: [AnfitrionComponent], providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(AnfitrionComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('R2.13: enlaza en línea los Términos y la Política de tratamiento de datos personales', async () => {
    const { el } = await montar();
    const linea = el.querySelector<HTMLElement>('[data-testid="consentimiento-documentos"]')!;
    expect(linea.tagName).toBe('P');
    expect(linea.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Lee también los Términos y condiciones de uso y la Política de tratamiento de datos personales.',
    );
    const terminos = el.querySelector<HTMLAnchorElement>('[data-testid="consentimiento-terminos"]')!;
    const politica = el.querySelector<HTMLAnchorElement>('[data-testid="consentimiento-politica"]')!;
    expect(terminos.getAttribute('href')).toBe('/terminos');
    expect(politica.getAttribute('href')).toBe('/privacidad/politica');
    expect(terminos.closest('p')).toBe(linea);
    expect(politica.closest('p')).toBe(linea);
    expect(terminos.getAttribute('target')).toBeNull();
  });

  it('sin cambiar el paso: mismo testid, versión, texto del aviso y un solo botón «Acepto y continúo» antes del cual van los enlaces', async () => {
    const { el } = await montar();
    const paso = el.querySelector<HTMLElement>('[data-testid="paso-consentimiento"]')!;
    expect(paso.dataset['version']).toBe('2');
    expect(paso.querySelector('h2')?.textContent).toBe('Aviso de privacidad');
    expect(paso.textContent).toContain('Ley 1581 de 2012');
    const botones = paso.querySelectorAll('button');
    expect(botones).toHaveLength(1);
    expect(botones[0]?.dataset['testid']).toBe('btn-consentir');
    expect(botones[0]?.textContent?.trim()).toBe('Acepto y continúo');
    const linea = paso.querySelector('[data-testid="consentimiento-documentos"]')!;
    expect(linea.compareDocumentPosition(botones[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('aceptar sigue emitiendo una sola vez; los enlaces no aceptan', async () => {
    const { fixture, el } = await montar();
    el.querySelector<HTMLButtonElement>('[data-testid="btn-consentir"]')!.click();
    expect(fixture.componentInstance.aceptados).toBe(1);
    expect(fixture.componentInstance.ultima).toEqual({ excluirFotosEntrenamiento: false });
  });

  it('RD-02: la casilla opcional «Excluir mis fotos del entrenamiento» va desmarcada y viaja con la aceptación', async () => {
    const { fixture, el } = await montar();
    const casilla = el.querySelector<HTMLInputElement>('[data-testid="chk-excluir-fotos-entrenamiento"]')!;
    expect(casilla.type).toBe('checkbox');
    expect(casilla.checked).toBe(false);
    expect(casilla.closest('label')?.textContent).toContain('Excluir mis fotos del entrenamiento');
    expect(casilla.getAttribute('aria-describedby')).toBe('ayuda-entrenamiento');
    casilla.checked = true;
    casilla.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('[data-testid="btn-consentir"]')!.click();
    expect(fixture.componentInstance.ultima).toEqual({ excluirFotosEntrenamiento: true });
  });
});
