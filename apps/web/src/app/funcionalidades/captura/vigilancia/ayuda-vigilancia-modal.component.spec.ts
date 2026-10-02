import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { TEXTO_AYUDA_VIGILANCIA } from './ayuda-vigilancia';
import { AyudaVigilanciaModalComponent } from './ayuda-vigilancia-modal.component';

let fixture: ComponentFixture<AyudaVigilanciaModalComponent>;

const q = <T extends Element = HTMLElement>(id: string): T | null =>
  fixture.nativeElement.querySelector(`[data-testid="${id}"]`) as T | null;
const dialogo = (): HTMLElement | null => fixture.nativeElement.querySelector('[role="dialog"]') as HTMLElement | null;

async function montar(): Promise<void> {
  fixture = TestBed.createComponent(AyudaVigilanciaModalComponent);
  await fixture.whenStable();
}

async function abrir(): Promise<void> {
  await montar();
  q<HTMLButtonElement>('ayuda-vigilancia-boton')!.click();
  await fixture.whenStable();
}

describe('qx-ayuda-vigilancia-modal', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('el botón de info abre un diálogo accesible', async () => {
    await montar();
    expect(dialogo()).toBeNull();
    const boton = q<HTMLButtonElement>('ayuda-vigilancia-boton');
    expect(boton).not.toBeNull();
    expect(boton!.getAttribute('aria-haspopup')).toBe('dialog');
    boton!.click();
    await fixture.whenStable();
    const modal = dialogo();
    expect(modal).not.toBeNull();
    expect(modal!.getAttribute('aria-modal')).toBe('true');
    expect(modal!.getAttribute('aria-labelledby')).toBe('qx-ayuda-vigilancia-titulo');
  });

  it('muestra los 6 pasos sin la numeración del texto', async () => {
    await abrir();
    const pasos = fixture.nativeElement.querySelectorAll('[role="dialog"] li') as NodeListOf<HTMLElement>;
    expect(pasos).toHaveLength(6);
    const texto = dialogo()!.textContent ?? '';
    expect(texto).toContain('Toca un vehículo para iniciar un clip');
    expect(texto).toContain('Terminar vigilancia termina la sesión');
    expect(texto).toContain('envío es manual');
    expect(texto).not.toContain('1. La cámara');
    expect(TEXTO_AYUDA_VIGILANCIA).toContain('1. La cámara');
  });

  it('al abrir lleva el foco al título', async () => {
    await abrir();
    expect(document.activeElement).toBe(q('ayuda-vigilancia-titulo'));
  });

  it('cierra con «Entendido»', async () => {
    await abrir();
    q<HTMLButtonElement>('btn-ayuda-entendido')!.click();
    await fixture.whenStable();
    expect(dialogo()).toBeNull();
  });

  it('cierra con Escape', async () => {
    await abrir();
    dialogo()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await fixture.whenStable();
    expect(dialogo()).toBeNull();
  });

  it('cierra al tocar el fondo y no al tocar el contenido', async () => {
    await abrir();
    q('ayuda-vigilancia-titulo')!.click();
    await fixture.whenStable();
    expect(dialogo()).not.toBeNull();
    q('ayuda-vigilancia-fondo')!.click();
    await fixture.whenStable();
    expect(dialogo()).toBeNull();
  });
});
