import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ClipLocal } from './grabador-clip.service';
import { RevisionClipsComponent } from './revision-clips.component';

let crearOriginal: typeof URL.createObjectURL;
let revocarOriginal: typeof URL.revokeObjectURL;

function clip(n: number): ClipLocal {
  return {
    id: `clip-${n}`,
    blob: new Blob([`clip-${n}`], { type: 'video/webm' }),
    url: `blob:clip-${n}`,
    mime: 'video/webm',
    duracionS: n,
    preRollS: 3,
    creadoEn: new Date(2026, 9, 1, 12, n).toISOString(),
  };
}

let fixture: ComponentFixture<RevisionClipsComponent>;

const q = <T extends Element = HTMLElement>(id: string): T | null => fixture.nativeElement.querySelector(`[data-testid="${id}"]`) as T | null;

async function montar(clips: readonly ClipLocal[], sesionCompleta = false): Promise<void> {
  fixture = TestBed.createComponent(RevisionClipsComponent);
  fixture.componentRef.setInput('clips', clips);
  fixture.componentRef.setInput('sesionCompleta', sesionCompleta);
  await fixture.whenStable();
}

describe('qx-revision-clips', () => {
  beforeEach(() => {
    crearOriginal = URL.createObjectURL;
    revocarOriginal = URL.revokeObjectURL;
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn(() => 'blob:nuevo') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() });
    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: crearOriginal });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revocarOriginal });
  });

  it('pinta un <video controls> por clip con su src blob', async () => {
    await montar([clip(1), clip(2), clip(3)]);
    const videos = fixture.nativeElement.querySelectorAll('[data-testid^="clip-video-"]') as NodeListOf<HTMLVideoElement>;
    expect(videos).toHaveLength(3);
    expect(videos[0]!.controls).toBe(true);
    expect(videos[0]!.getAttribute('src')).toBe('blob:clip-1');
    expect(videos[2]!.getAttribute('src')).toBe('blob:clip-3');
    expect(q('sin-clips')).toBeNull();
  });

  it('descartar emite el id, revoca su URL y permite quedarse con los otros', async () => {
    const clips = [clip(1), clip(2), clip(3)];
    await montar(clips);
    const descartados: string[] = [];
    fixture.componentInstance.descartar.subscribe((id) => descartados.push(id));
    q<HTMLButtonElement>('btn-descartar-clip-2')!.click();
    await fixture.whenStable();
    expect(descartados).toEqual(['clip-2']);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:clip-2');
    // El dueño quita el clip de la lista; la vista queda con los otros dos.
    fixture.componentRef.setInput('clips', clips.filter((c) => c.id !== 'clip-2'));
    await fixture.whenStable();
    const videos = fixture.nativeElement.querySelectorAll('[data-testid^="clip-video-"]') as NodeListOf<HTMLVideoElement>;
    expect(videos).toHaveLength(2);
    expect(videos[0]!.getAttribute('src')).toBe('blob:clip-1');
    expect(videos[1]!.getAttribute('src')).toBe('blob:clip-3');
  });

  it('con la sesión completa muestra el cierre y no ofrece seguir', async () => {
    await montar([clip(1), clip(2), clip(3)], true);
    expect(q('sesion-completa')!.textContent).toContain('Sesión terminada');
    expect(q('btn-seguir-vigilando')).toBeNull();
  });

  it('sin sesión completa ofrece seguir vigilando', async () => {
    await montar([clip(1)]);
    const continuar = vi.fn();
    fixture.componentInstance.continuar.subscribe(continuar);
    q<HTMLButtonElement>('btn-seguir-vigilando')!.click();
    expect(continuar).toHaveBeenCalled();
  });

  it('sin clips muestra el estado vacío', async () => {
    await montar([]);
    expect(q('sin-clips')!.textContent).toContain('Todavía no capturaste clips');
    expect(fixture.nativeElement.querySelectorAll('video')).toHaveLength(0);
  });

  it('sin clips y sin sesión completa ofrece reiniciar la vigilancia', async () => {
    await montar([]);
    const continuar = vi.fn();
    fixture.componentInstance.continuar.subscribe(continuar);
    const seguir = q<HTMLButtonElement>('btn-seguir-vigilando');
    expect(seguir).not.toBeNull();
    seguir!.click();
    expect(continuar).toHaveBeenCalled();
  });
});
