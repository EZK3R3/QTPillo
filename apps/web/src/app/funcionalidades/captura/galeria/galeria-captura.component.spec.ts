import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Validator, type Schema } from '@cfworker/json-schema';
import esquema from '@contratos/schemas/metadatos_captura.v1.json';
import { vi } from 'vitest';

import type { ResultadoCrudo } from '../deteccion/deteccion';
import { CREAR_DETECTOR, DetectorVehiculosService, type DetectorVideo } from '../deteccion/detector-vehiculos.service';
import type { DisparoVisor } from '../modelo';
import type { DatosExifEscritura } from '../servicios/exif-escritura';
import type { ExifLeido } from '../servicios/exif-lectura.service';
import { ErrorGaleria, GaleriaService, type FotoGaleria } from './galeria.service';
import { GaleriaCapturaComponent } from './galeria-captura.component';

/**
 * T13 — `qx-captura-galeria` con el servicio de galería y el detector simulados: la foto se muestra completa con la
 * selección lock-on (detector en modo IMAGE), el panel de paridad y el formulario; «Usar esta foto» exige vehículo,
 * fecha y ubicación y emite un disparo de vía `galeria` válido contra el contrato, sin coordenadas en los metadatos.
 */

const validador = new Validator(esquema as unknown as Schema, '2020-12', false);

const EXIF: ExifLeido = {
  presente: true,
  make: 'Canon',
  model: 'EOS R6',
  datetime_original: '2026:09:20 08:42:07',
  offset: '-05:00',
  gps: { lat: 6.2502, lon: -75.5685, error_m: 6 },
  orientation: 1,
};

const RESULTADO: ResultadoCrudo = {
  detections: [{ categories: [{ categoryName: 'car', score: 0.91 }], boundingBox: { originX: 512, originY: 384, width: 1024, height: 768 } }],
};

function fotoFalsa(exif: ExifLeido, mime: FotoGaleria['mime'] = 'image/jpeg'): FotoGaleria {
  return {
    mime,
    exif,
    ultimaModificacion: Date.UTC(2026, 8, 20, 13, 0),
    base: { blob: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }), ancho: 2048, alto: 1536, calidad: 0.85 },
    decodificada: { fuente: {} as CanvasImageSource, ancho: 4000, alto: 3000, close: vi.fn() },
    tope: 1_568_768,
    lado: 2048,
  };
}

function servicioFalso(resultado: FotoGaleria | ErrorGaleria) {
  return {
    abrir: vi.fn(async () => {
      if (resultado instanceof ErrorGaleria) throw resultado;
      return resultado;
    }),
    codificar: vi.fn(async (_foto: FotoGaleria, _datos: DatosExifEscritura) => ({
      blob: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 1, 2, 3, 0xff, 0xd9])], { type: 'image/jpeg' }),
      ancho: 2048,
      alto: 1536,
      calidad: 0.85,
    })),
    liberar: vi.fn(),
  };
}

async function montar(resultado: FotoGaleria | ErrorGaleria) {
  const servicio = servicioFalso(resultado);
  const detector: DetectorVideo = { detectForVideo: vi.fn(), detect: vi.fn(() => RESULTADO), close: vi.fn() };
  TestBed.configureTestingModule({ providers: [{ provide: CREAR_DETECTOR, useValue: vi.fn(async () => detector) }] });
  TestBed.overrideComponent(GaleriaCapturaComponent, { set: { providers: [{ provide: GaleriaService, useValue: servicio }, DetectorVehiculosService] } });
  const fixture = TestBed.createComponent(GaleriaCapturaComponent);
  const listas: DisparoVisor[] = [];
  let canceladas = 0;
  fixture.componentInstance.lista.subscribe((d) => listas.push(d));
  fixture.componentInstance.cancelar.subscribe(() => canceladas++);
  fixture.componentRef.setInput('archivo', new File([new Uint8Array([0xff, 0xd8, 0xff])], 'IMG_0001.jpg', { type: 'image/jpeg' }));
  const raiz = fixture.nativeElement as HTMLElement;
  await vi.waitFor(async () => {
    await estable(fixture);
    expect(raiz.querySelector('[data-testid="paso-galeria"]')?.getAttribute('data-estado')).not.toBe('leyendo');
  });
  const porTestid = <T extends HTMLElement = HTMLElement>(id: string) => raiz.querySelector<T>(`[data-testid="${id}"]`);
  return { fixture, raiz, porTestid, servicio, detector, listas, canceladas: () => canceladas };
}

async function estable(fixture: ComponentFixture<unknown>): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
}

/** jsdom no carga imágenes: se simula el `load` con el tamaño natural del JPEG base. */
async function cargarImagen(fixture: ComponentFixture<unknown>, raiz: HTMLElement): Promise<void> {
  const img = raiz.querySelector<HTMLImageElement>('[data-testid="galeria-imagen"] img')!;
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 2048 });
  Object.defineProperty(img, 'naturalHeight', { configurable: true, value: 1536 });
  img.dispatchEvent(new Event('load'));
  await vi.waitFor(async () => {
    await estable(fixture);
    expect(raiz.querySelectorAll('[data-testid="caja-vehiculo"]').length).toBeGreaterThan(0);
  });
}

describe('qx-captura-galeria', () => {
  const originales = { crear: URL.createObjectURL, revocar: URL.revokeObjectURL };
  beforeEach(() => {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn(() => 'blob:galeria-sintetica') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() });
  });
  afterEach(() => {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: originales.crear });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: originales.revocar });
  });

  it('abre la foto: título y aviso de cautela sin insignias de demostración, imagen completa, panel de paridad y formulario; sin vehículo no deja usarla', async () => {
    const { porTestid, raiz, servicio } = await montar(fotoFalsa(EXIF));
    expect(servicio.abrir).toHaveBeenCalledTimes(1);
    expect(porTestid('paso-galeria')?.getAttribute('data-estado')).toBe('lista');
    expect(raiz.querySelector('#titulo-galeria')?.textContent?.trim()).toBe('Foto de galería');
    expect(porTestid('insignia-galeria-demo')).toBeNull();
    expect(porTestid('paso-galeria')?.textContent).not.toMatch(/demo|demostraci/i);
    expect(porTestid('aviso-galeria')?.textContent).toContain('con más cautela');
    expect(raiz.querySelector('[data-testid="galeria-imagen"] img')?.getAttribute('src')).toBe('blob:galeria-sintetica');
    expect(porTestid('seleccion-vehiculo')).not.toBeNull();
    expect(porTestid('contador-paridad')?.textContent?.trim()).toBe('6 de 6 datos venían en la foto');
    expect(porTestid('completar-metadatos')).not.toBeNull();
    expect(porTestid('instruccion-galeria')?.textContent).toContain('Toca el vehículo en la foto');
    expect(porTestid<HTMLButtonElement>('btn-usar-foto-galeria')?.disabled).toBe(true);
    expect(raiz.textContent).not.toContain('IMG_0001');
  });

  it('detector en modo IMAGE + lock-on por teclado → «Usar esta foto» emite un disparo de galería válido, sin coordenadas en los metadatos', async () => {
    const { fixture, raiz, porTestid, servicio, detector, listas } = await montar(fotoFalsa(EXIF));
    await cargarImagen(fixture, raiz);
    expect(detector.detect).toHaveBeenCalledTimes(1);

    // Intro sobre la zona (clic sin coordenadas) fija el vehículo detectado.
    porTestid('zona-tap')?.dispatchEvent(new MouseEvent('click', { detail: 0 }));
    await estable(fixture);
    expect(porTestid('seleccion-vehiculo')?.getAttribute('data-modo')).toBe('objetivo');
    await vi.waitFor(async () => {
      await estable(fixture);
      expect(porTestid<HTMLButtonElement>('btn-usar-foto-galeria')?.disabled).toBe(false);
    });
    expect(porTestid('instruccion-galeria')?.textContent).toContain('Listo');

    porTestid<HTMLButtonElement>('btn-usar-foto-galeria')?.click();
    await vi.waitFor(() => expect(listas).toHaveLength(1));
    const [disparo] = listas;
    const datos = servicio.codificar.mock.calls[0]?.[1];
    expect(datos).toMatchObject({ make: 'Canon', model: 'EOS R6', desfase_min: -300, gps: { lat: 6.2502, lon: -75.5685, precision_m: 6 } });
    expect(disparo?.capturada_en).toBe('2026-09-20T13:42:07.000Z');
    expect(disparo?.posicion).toEqual({ lat: 6.2502, lon: -75.5685, precision_m: 6 });
    expect(disparo?.tap).toEqual({ x: 0.5, y: 0.5 });
    expect(disparo?.objetivo).toMatchObject({ clase: 'car', seleccion: 'detector', detector: 'efficientdet-lite0', bbox: [0.25, 0.25, 0.5, 0.5] });
    const m = disparo?.metadatos;
    expect(validador.validate(m).errors).toEqual([]);
    expect(m).toMatchObject({
      via: 'galeria',
      archivo: { mime_origen: 'image/jpeg', exif_presente: true, convertido: false },
      exif_escrito: { make: 'Canon', model: 'EOS R6', datetime_original: '2026:09:20 08:42:07', orientation: 1, gps: true },
      campos: { capturado_en: 'exif_archivo', ubicacion: 'exif_archivo', make: 'exif_archivo', model: 'exif_archivo', orientacion: 'exif_archivo' },
      campos_completados: [],
    });
    expect(m).not.toHaveProperty('camara');
    expect(m).not.toHaveProperty('escenario_demo');
    expect(JSON.stringify(m)).not.toMatch(/6\.2502|75\.5685|IMG_0001/);
  });

  it('PNG sin EXIF: exige elegir dónde ocurrió; con un escenario viaja convertido, generado y con escenario_demo', async () => {
    const { fixture, raiz, porTestid, listas } = await montar(fotoFalsa({ presente: false }, 'image/png'));
    expect(porTestid('contador-paridad')?.textContent?.trim()).toBe('0 de 6 datos venían en la foto');
    await cargarImagen(fixture, raiz);
    porTestid('zona-tap')?.dispatchEvent(new MouseEvent('click', { detail: 0 }));
    await estable(fixture);
    expect(porTestid('instruccion-galeria')?.textContent).toContain('Elige dónde ocurrió');
    expect(porTestid<HTMLButtonElement>('btn-usar-foto-galeria')?.disabled).toBe(true);

    porTestid('opcion-ubicacion-escenario')?.dispatchEvent(new Event('change'));
    await vi.waitFor(async () => {
      await estable(fixture);
      expect(porTestid<HTMLButtonElement>('btn-usar-foto-galeria')?.disabled).toBe(false);
    });
    expect(raiz.querySelector('[data-campo="ubicacion"] [data-testid="insignia-procedencia"]')?.textContent?.trim()).toBe('Generado');
    porTestid<HTMLButtonElement>('btn-usar-foto-galeria')?.click();
    await vi.waitFor(() => expect(listas).toHaveLength(1));
    const m = listas[0]?.metadatos;
    expect(validador.validate(m).errors).toEqual([]);
    expect(m).toMatchObject({
      archivo: { mime_origen: 'image/png', exif_presente: false, convertido: true },
      campos: { capturado_en: 'generado', ubicacion: 'generado', orientacion: 'generado' },
      campos_completados: ['capturado_en', 'ubicacion', 'orientacion'],
      escenario_demo: 'mde_centro_habil_pico',
    });
    expect(m?.exif_escrito).not.toHaveProperty('make');
  });

  it('un HEIC que el navegador no abre muestra el aviso claro con su código y «Volver a la cámara» cancela', async () => {
    const { fixture, porTestid, canceladas } = await montar(new ErrorGaleria('GAL-HEIC'));
    await vi.waitFor(async () => {
      await estable(fixture);
      expect(porTestid('error-galeria')).not.toBeNull();
    });
    expect(porTestid('error-galeria')?.textContent).toContain('Este formato no se puede abrir en este navegador; exporta la foto como JPEG');
    expect(porTestid('error-galeria')?.textContent).toContain('Código GAL-HEIC');
    porTestid<HTMLButtonElement>('btn-volver-camara')?.click();
    expect(canceladas()).toBe(1);
  });

  it('al destruirse revoca la vista previa y libera los píxeles', async () => {
    const { fixture, servicio } = await montar(fotoFalsa(EXIF));
    fixture.destroy();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:galeria-sintetica');
    expect(servicio.liberar).toHaveBeenCalled();
  });
});
