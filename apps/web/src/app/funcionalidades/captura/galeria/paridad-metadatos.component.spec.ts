import { TestBed } from '@angular/core/testing';

import type { ExifLeido } from '../servicios/exif-lectura.service';
import { datosDelArchivo, fechaElegida, filasInformativas, filasParidad, ubicacionDeDispositivo, ubicacionDeExif, type Completado } from './galeria.logica';
import { ParidadMetadatosComponent } from './paridad-metadatos.component';

/** T13 — panel «Lo que trae tu foto»: insignias de procedencia por dato con EXIF completo, parcial y ausente. */

const EXIF_COMPLETO: ExifLeido = {
  presente: true,
  make: 'Canon',
  model: 'EOS R6',
  datetime_original: '2026:09:20 08:42:07',
  gps: { lat: 6.2502, lon: -75.5685, error_m: 6 },
  orientation: 1,
  exposicion: { iso: 200 },
};

async function montar(exif: ExifLeido, completado: Completado | null) {
  TestBed.configureTestingModule({});
  const fixture = TestBed.createComponent(ParidadMetadatosComponent);
  const archivo = datosDelArchivo(exif);
  fixture.componentRef.setInput('filas', filasParidad(exif, completado));
  fixture.componentRef.setInput('informativas', filasInformativas(exif));
  fixture.componentRef.setInput('presentes', archivo.presentes);
  fixture.componentRef.setInput('total', archivo.total);
  await fixture.whenStable();
  const raiz = fixture.nativeElement as HTMLElement;
  const insignia = (campo: string) => raiz.querySelector(`[data-campo="${campo}"] [data-testid="insignia-procedencia"]`)?.textContent?.trim();
  return { raiz, insignia };
}

describe('qx-paridad-metadatos', () => {
  it('EXIF completo: «6 de 6 datos venían en la foto» y todo «Del archivo»; los informativos aparte', async () => {
    const completado: Completado = { fecha: fechaElegida('2026-09-20T08:42:07', 'exif'), instante: new Date('2026-09-20T13:42:07Z'), error_fecha: null, ubicacion: ubicacionDeExif(EXIF_COMPLETO.gps!) };
    const { raiz, insignia } = await montar(EXIF_COMPLETO, completado);
    expect(raiz.querySelector('[data-testid="contador-paridad"]')?.textContent?.trim()).toBe('6 de 6 datos venían en la foto');
    for (const campo of ['capturado_en', 'ubicacion', 'precision', 'make', 'model', 'orientacion']) expect(insignia(campo), campo).toBe('Del archivo');
    expect(raiz.querySelectorAll('[data-testid="fila-paridad"]')).toHaveLength(6);
    expect(raiz.querySelector('[data-campo="ubicacion"] .valor')?.textContent).toContain('6,2502° N · 75,5685° O');
    expect(raiz.querySelector('thead')?.textContent).toContain('En una captura en vivo');
    expect(raiz.querySelector('[data-campo="capturado_en"] td:last-child')?.textContent?.trim()).toBe('Cámara en vivo');
    const informativos = raiz.querySelector('[data-testid="datos-informativos"]');
    expect(informativos?.textContent).toContain('ISO');
    expect(informativos?.textContent).toContain('no se envían');
  });

  it('EXIF parcial con GPS del dispositivo y fecha escrita: «Escrito por ti», «Del dispositivo», «No disponible»', async () => {
    const exif: ExifLeido = { presente: true, make: 'samsung', orientation: 1 };
    const completado: Completado = {
      fecha: fechaElegida('2026-09-21T16:00:00', 'persona'),
      instante: new Date('2026-09-21T21:00:00Z'),
      error_fecha: null,
      ubicacion: ubicacionDeDispositivo({ lat: 6.2, lon: -75.57, precision_m: 14 }),
    };
    const { raiz, insignia } = await montar(exif, completado);
    expect(raiz.querySelector('[data-testid="contador-paridad"]')?.textContent?.trim()).toBe('2 de 6 datos venían en la foto');
    expect(insignia('capturado_en')).toBe('Escrito por ti');
    expect(insignia('ubicacion')).toBe('Del dispositivo');
    expect(insignia('precision')).toBe('Del dispositivo');
    expect(insignia('make')).toBe('Del archivo');
    expect(insignia('model')).toBe('No disponible');
    expect(raiz.querySelector('[data-testid="datos-informativos"]')).toBeNull();
  });

  it('sin EXIF y sin completar: «0 de 6», «No disponible» con guion y orientación «Generado»', async () => {
    const { raiz, insignia } = await montar({ presente: false }, null);
    expect(raiz.querySelector('[data-testid="contador-paridad"]')?.getAttribute('data-presentes')).toBe('0');
    expect(insignia('capturado_en')).toBe('No disponible');
    expect(insignia('ubicacion')).toBe('No disponible');
    expect(raiz.querySelector('[data-campo="ubicacion"] .valor')?.textContent?.trim()).toBe('—');
    expect(insignia('orientacion')).toBe('Generado');
    expect(raiz.querySelector('[data-campo="orientacion"]')?.getAttribute('data-procedencia')).toBe('generado');
  });
});
