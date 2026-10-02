import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ACEPTA_GALERIA } from './galeria.logica';
import { ACEPTA_GALERIA_UNIFICADA, BotonGaleriaComponent } from './boton-galeria.component';

let fixture: ComponentFixture<BotonGaleriaComponent>;

const q = <T extends Element = HTMLElement>(id: string): T | null => fixture.nativeElement.querySelector(`[data-testid="${id}"]`) as T | null;

async function montar(deshabilitado = false): Promise<void> {
  fixture = TestBed.createComponent(BotonGaleriaComponent);
  fixture.componentRef.setInput('deshabilitado', deshabilitado);
  await fixture.whenStable();
}

describe('qx-boton-galeria', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('etiqueta la acción secundaria como foto o video existente', async () => {
    await montar();
    const boton = q<HTMLButtonElement>('btn-subir-galeria')!;
    expect(boton.textContent).toContain('Aportar desde galería');
    expect(boton.textContent).toContain('Foto o video existente');
  });

  it('el input acepta imágenes del contrato + videos de Testimonio y no abre la cámara', async () => {
    await montar();
    const entrada = q<HTMLInputElement>('input-galeria')!;
    expect(entrada.accept).toBe(ACEPTA_GALERIA_UNIFICADA);
    expect(entrada.accept).toBe(`${ACEPTA_GALERIA},video/mp4,video/webm,video/quicktime`);
    expect(entrada.hasAttribute('capture')).toBe(false);
  });

  it('pulsar abre el selector y el archivo elegido se emite (nunca su nombre)', async () => {
    await montar();
    const entrada = q<HTMLInputElement>('input-galeria')!;
    const clic = vi.spyOn(entrada, 'click').mockImplementation(() => undefined);
    q<HTMLButtonElement>('btn-subir-galeria')!.click();
    expect(clic).toHaveBeenCalledTimes(1);

    const elegidos: File[] = [];
    fixture.componentInstance.elegido.subscribe((f) => elegidos.push(f));
    const archivo = new File([new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d])], 'video-sintetico', { type: 'video/mp4' });
    Object.defineProperty(entrada, 'files', { configurable: true, value: [archivo] });
    entrada.dispatchEvent(new Event('change'));
    expect(elegidos).toEqual([archivo]);
  });

  it('deshabilitado bloquea el botón', async () => {
    await montar(true);
    expect(q<HTMLButtonElement>('btn-subir-galeria')!.disabled).toBe(true);
  });
});
