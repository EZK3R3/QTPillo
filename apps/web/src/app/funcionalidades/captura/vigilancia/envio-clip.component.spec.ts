import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';

import { MEDIR_DURACION_CLIP } from './clip-duracion.logica';
import { ColaClipsService, type EntradaClipNueva } from './cola-clips.service';
import { EXTRAER_FOTOGRAMAS } from './fotogramas-clip.logica';
import { EnvioClipComponent, type ContextoEnvioClip } from './envio-clip.component';
import type { ClipLocal } from './grabador-clip.service';
import type { EntradaClipCola } from './almacen-clips';

/**
 * T6 — `qx-envio-clip`: estados por clip, rechazo pre-transmisión con código y envío que solo queda
 * `recibido` tras el proceso de la cola.
 */

const CLIP: ClipLocal = {
  id: 'clip-1',
  blob: new Blob(['clip'], { type: 'video/webm' }),
  url: 'blob:clip-1',
  mime: 'video/webm',
  duracionS: 10,
  preRollS: 3,
  creadoEn: '2026-10-01T12:00:00Z',
};

const CONTEXTO: ContextoEnvioClip = {
  uid: '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b',
  aviso_legal_id: '66666666-6666-4666-8666-666666666666',
  consentimiento_hash: 'f'.repeat(64),
  fingerprint: 'a'.repeat(32),
  ubicacion: { lat: 6.24, lon: -75.58 },
  precision_m: 12,
  capturado_en: '2026-10-01T12:00:00Z',
  origen_captura: 'live',
};

function colaFalsa() {
  const entradas = signal<readonly EntradaClipCola[]>([]);
  return {
    entradas: entradas.asReadonly(),
    encolar: vi.fn(async (n: EntradaClipNueva) => {
      entradas.set([
        {
          ...n,
          nombres_fotos: n.payload.evidencias.map((e) => e.ruta_storage.split('/').pop() ?? ''),
          estado: 'en_cola',
          intentos: 0,
          ultimo_codigo: null,
          ultimo_mensaje: null,
          proximo_intento_en: 0,
          creado_en: '2026-10-01T12:00:00Z',
        },
      ]);
      return { ok: true };
    }),
    procesar: vi.fn(async () => {
      entradas.update((lista) => lista.map((e) => ({ ...e, estado: 'recibido' as const, numero_expediente: 'QTP-2026-000123' })));
      return { enviados: [], errores: [] };
    }),
    reintentar: vi.fn(async () => ({ enviados: [], errores: [] })),
    descartar: vi.fn(async () => undefined),
    refrescar: vi.fn(async () => undefined),
  };
}

function fotogramas() {
  return {
    fotogramas: [
      { blob: new Blob(['f1'], { type: 'image/jpeg' }), ancho: 1280, alto: 720, tamanoBytes: 2, sha256: 'b'.repeat(64), orden: 1, tMs: 1500 },
      { blob: new Blob(['f2'], { type: 'image/jpeg' }), ancho: 1280, alto: 720, tamanoBytes: 2, sha256: 'c'.repeat(64), orden: 2, tMs: 5000 },
    ],
  };
}

async function montar(opciones: { medida?: unknown; extraidos?: unknown; cola?: ReturnType<typeof colaFalsa>; contexto?: ContextoEnvioClip } = {}) {
  const cola = opciones.cola ?? colaFalsa();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ColaClipsService, useValue: cola },
      { provide: MEDIR_DURACION_CLIP, useValue: async () => opciones.medida ?? { duracionS: 10, reproducible: true, ancho: 1280, alto: 720 } },
      { provide: EXTRAER_FOTOGRAMAS, useValue: async () => opciones.extraidos ?? fotogramas() },
    ],
  });
  const fixture = TestBed.createComponent(EnvioClipComponent);
  fixture.componentRef.setInput('clip', CLIP);
  fixture.componentRef.setInput('contexto', opciones.contexto ?? CONTEXTO);
  await fixture.whenStable();
  return { fixture, cola };
}

const q = <T extends Element = HTMLElement>(fixture: ComponentFixture<EnvioClipComponent>, id: string): T | null =>
  fixture.nativeElement.querySelector(`[data-testid="${id}"]`) as T | null;

describe('qx-envio-clip', () => {
  it('arranca listo con el botón de envío', async () => {
    const { fixture } = await montar();
    expect(q(fixture, 'envio-clip-1')?.getAttribute('data-estado')).toBe('listo');
    expect(q(fixture, 'btn-enviar-clip')?.textContent).toContain('Enviar clip 1');
  });

  it('rechaza un clip no verificable con código CLI-VERIFICAR y sin tocar la cola', async () => {
    const { fixture, cola } = await montar({ medida: { duracionS: Number.NaN, reproducible: false, ancho: 0, alto: 0 } });
    q<HTMLButtonElement>(fixture, 'btn-enviar-clip')!.click();
    await fixture.whenStable();
    expect(q(fixture, 'envio-clip-codigo')?.textContent).toContain('CLI-VERIFICAR');
    expect(q(fixture, 'btn-reintentar-clip')).not.toBeNull();
    expect(cola.encolar).not.toHaveBeenCalled();
  });

  it('si no hay fotogramas válidos muestra CLI-FRAMES y no encola', async () => {
    const { fixture, cola } = await montar({ extraidos: { error: 'CLI-FRAMES', codigo: 'CLI-FRAMES', mensaje: 'No pudimos preparar los momentos clave.' } });
    q<HTMLButtonElement>(fixture, 'btn-enviar-clip')!.click();
    await fixture.whenStable();
    expect(q(fixture, 'envio-clip-codigo')?.textContent).toContain('CLI-FRAMES');
    expect(cola.encolar).not.toHaveBeenCalled();
  });

  it('envía y solo queda recibido cuando la cola confirma, con enlace al recibo', async () => {
    const { fixture, cola } = await montar();
    q<HTMLButtonElement>(fixture, 'btn-enviar-clip')!.click();
    await vi.waitFor(async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      expect(q(fixture, 'envio-clip-recibido')).not.toBeNull();
    });
    expect(cola.encolar).toHaveBeenCalledTimes(1);
    expect(cola.procesar).toHaveBeenCalledWith({ ignorarEspera: true });
    expect(q(fixture, 'envio-clip-recibido')?.textContent).toContain('Recibido');
    expect(q(fixture, 'lnk-ver-recibo')).not.toBeNull();
  });

  it('estampa la exclusión de fotos del entrenamiento del contexto en el payload encolado; sin elegirla no va el campo', async () => {
    const payloadEncolado = async (contexto: ContextoEnvioClip) => {
      const { fixture, cola } = await montar({ contexto });
      q<HTMLButtonElement>(fixture, 'btn-enviar-clip')!.click();
      await vi.waitFor(() => expect(cola.encolar).toHaveBeenCalledTimes(1));
      TestBed.resetTestingModule();
      return cola.encolar.mock.calls[0]![0].payload;
    };
    expect((await payloadEncolado({ ...CONTEXTO, excluir_fotos_entrenamiento: true })).excluir_fotos_entrenamiento).toBe(true);
    expect('excluir_fotos_entrenamiento' in (await payloadEncolado(CONTEXTO))).toBe(false);
    expect('excluir_fotos_entrenamiento' in (await payloadEncolado({ ...CONTEXTO, excluir_fotos_entrenamiento: false }))).toBe(false);
  });
});
