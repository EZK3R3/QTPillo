import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { vi } from 'vitest';

import type { Deteccion, EstadoDetector } from './deteccion/deteccion';
import { DetectorVehiculosService } from './deteccion/detector-vehiculos.service';
import type { DisparoVisor } from './modelo';
import { CamaraService, type EstadoCamara } from './servicios/camara.service';
import { GpsService, type EstadoGps, type PosicionGps } from './servicios/gps.service';
import { ImagenService } from './servicios/imagen.service';
import { VisorCamaraComponent } from './visor-camara.component';

/**
 * T12 — visor con detector simulado: el disparo exige vehículo marcado + GPS + cámara, entrega el objetivo fijado junto
 * al tap, limpia la marca y pausa el detector mientras captura; con el cupo lleno el detector queda en pausa.
 */

const CARRO: Deteccion = { bbox: [0.1, 0.4, 0.3, 0.3], clase: 'car', confianza: 0.87 };
const POSICION: PosicionGps = { lat: 4.65, lon: -74.05, precision_m: 6 };

function dobles() {
  const camara = {
    estado: signal<EstadoCamara>('activa'),
    iniciar: vi.fn(async () => undefined),
    detener: vi.fn(),
    ajustes: vi.fn(() => ({ width: 1920, height: 1080, frameRate: 30, facingMode: 'environment' })),
  };
  const gps = { estado: signal<EstadoGps>('listo'), posicion: signal<PosicionGps | null>(POSICION), iniciar: vi.fn(), detener: vi.fn() };
  const detector = {
    estado: signal<EstadoDetector>('listo'),
    detecciones: signal<readonly Deteccion[]>([CARRO]),
    iniciar: vi.fn(async () => undefined),
    pausar: vi.fn(),
    reanudar: vi.fn(),
  };
  const imagen = {
    capturarFotograma: vi.fn(async () => ({ blob: new Blob([new Uint8Array(8)], { type: 'image/jpeg' }), ancho: 1920, alto: 1080, calidad: 0.9 })),
  };
  return { camara, gps, detector, imagen };
}

let fixture: ComponentFixture<VisorCamaraComponent>;

async function montar(fotosTomadas = 0) {
  const d = dobles();
  TestBed.configureTestingModule({ providers: [{ provide: ImagenService, useValue: d.imagen }] });
  TestBed.overrideComponent(VisorCamaraComponent, {
    set: {
      providers: [
        { provide: CamaraService, useValue: d.camara },
        { provide: GpsService, useValue: d.gps },
        { provide: DetectorVehiculosService, useValue: d.detector },
      ],
    },
  });
  fixture = TestBed.createComponent(VisorCamaraComponent);
  fixture.componentRef.setInput('fotosTomadas', fotosTomadas);
  const disparos: DisparoVisor[] = [];
  fixture.componentInstance.disparo.subscribe((x) => disparos.push(x));
  await fixture.whenStable();
  const zona = q<HTMLButtonElement>('zona-tap')!;
  vi.spyOn(zona, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 300));
  return { ...d, disparos };
}

const q = <T extends Element = HTMLElement>(id: string) => fixture.nativeElement.querySelector(`[data-testid="${id}"]`) as T | null;

async function tocar(x: number, y: number) {
  q('zona-tap')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: x * 400, clientY: y * 300 }));
  await fixture.whenStable();
}

describe('qx-visor-camara con detector', () => {
  it('arranca el detector sobre el vídeo con la cámara activa y muestra sus cajas', async () => {
    const { detector } = await montar();
    expect(detector.iniciar).toHaveBeenCalledWith(fixture.nativeElement.querySelector('video'));
    expect(q('caja-vehiculo')?.textContent?.trim()).toBe('Carro · 87 %');
    expect(q<HTMLButtonElement>('btn-disparar')!.disabled).toBe(true);
    expect(q('instruccion-captura')!.textContent).toBe('Toca el vehículo antes de disparar');
  });

  it('al fijar un vehículo habilita el disparo; el disparo lleva tap y objetivo, pausa el detector y limpia la marca', async () => {
    const { detector, disparos, imagen } = await montar();
    await tocar(0.25, 0.55);
    expect(q('instruccion-captura')!.textContent).toBe('Listo. Toma la foto');
    const boton = q<HTMLButtonElement>('btn-disparar')!;
    expect(boton.disabled).toBe(false);
    boton.click();
    await fixture.whenStable();
    expect(imagen.capturarFotograma).toHaveBeenCalledTimes(1);
    expect(detector.pausar).toHaveBeenCalled();
    expect(detector.reanudar).toHaveBeenCalled();
    expect(disparos).toHaveLength(1);
    expect(disparos[0]).toMatchObject({
      tap: { x: 0.25, y: 0.55 },
      posicion: POSICION,
      objetivo: { bbox: [0.1, 0.4, 0.3, 0.3], clase: 'car', confianza: 0.87, detector: 'efficientdet-lite0', seleccion: 'tap' },
    });
    expect(q('objetivo-fijado')).toBeNull();
    expect(boton.disabled).toBe(true);
  });

  it('T10 — escribe el EXIF con el GPS del instante y entrega metadatos de cámara sin coordenadas ni objetivo', async () => {
    const { disparos, imagen, camara } = await montar();
    await tocar(0.25, 0.55);
    q<HTMLButtonElement>('btn-disparar')!.click();
    await vi.waitFor(() => expect(disparos).toHaveLength(1));
    expect(camara.ajustes).toHaveBeenCalled();
    const exif = (imagen.capturarFotograma.mock.calls[0] as unknown[])[1] as { gps: unknown; fecha: Date };
    expect(exif.gps).toEqual({ lat: 4.65, lon: -74.05, precision_m: 6 });
    expect(exif.fecha.toISOString()).toBe(disparos[0]!.capturada_en);
    const metadatos = disparos[0]!.metadatos!;
    expect(metadatos).toMatchObject({
      version: 1,
      via: 'camara',
      camara: { ancho_px: 1920, alto_px: 1080, fps: 30, facing_mode: 'environment' },
      exif_escrito: { orientation: 1, gps: true },
      campos: { capturado_en: 'camara', ubicacion: 'gps_dispositivo' },
    });
    expect(metadatos.exif_escrito.datetime_original).toMatch(/^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/);
    expect('objetivo' in metadatos).toBe(false);
    expect(JSON.stringify(metadatos)).not.toMatch(/4\.65|74\.05|"lat"|"lon"/);
  });

  it('con marca manual el disparo no lleva objetivo (el payload de ingesta sigue igual)', async () => {
    const { disparos } = await montar();
    await tocar(0.9, 0.1);
    q<HTMLButtonElement>('btn-disparar')!.click();
    await fixture.whenStable();
    expect(disparos[0]!.tap).toEqual({ x: 0.9, y: 0.1 });
    expect('objetivo' in disparos[0]!).toBe(false);
  });

  it('sin GPS no dispara aunque haya vehículo fijado', async () => {
    const { gps, disparos } = await montar();
    gps.estado.set('buscando');
    await tocar(0.25, 0.55);
    expect(q<HTMLButtonElement>('btn-disparar')!.disabled).toBe(true);
    expect(q('instruccion-captura')!.textContent).toBe('Esperando la ubicación del GPS');
    expect(disparos).toHaveLength(0);
  });

  it('con el cupo lleno el detector queda en pausa', async () => {
    const { detector } = await montar(3);
    expect(detector.iniciar).not.toHaveBeenCalled();
    expect(detector.pausar).toHaveBeenCalled();
  });
});
