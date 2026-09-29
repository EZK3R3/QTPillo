import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import type { ExifLeido } from '../servicios/exif-lectura.service';
import { CompletarMetadatosComponent } from './completar-metadatos.component';
import { ESCENARIOS_DEMO, PRECISION_CIUDAD_M } from './escenarios-demo';
import { aLocalBogota, type Completado } from './galeria.logica';

/**
 * T13 — «Completa lo que falta»: fecha y hora con máximo = ahora (hora de Colombia) y procedencia; ubicación desde el
 * EXIF, el GPS del teléfono (solo al elegirlo), un escenario predefinido o el centro de una ciudad del catálogo.
 */

const EXIF_GPS: ExifLeido = { presente: true, datetime_original: '2026:09:20 08:42:07', gps: { lat: 6.2502, lon: -75.5685, error_m: 6 } };

async function montar(exif: ExifLeido, ultimaModificacion: number | null = null) {
  TestBed.configureTestingModule({});
  const fixture = TestBed.createComponent(CompletarMetadatosComponent);
  const emitidos: Completado[] = [];
  fixture.componentInstance.cambio.subscribe((c) => emitidos.push(c));
  fixture.componentRef.setInput('exif', exif);
  fixture.componentRef.setInput('ultimaModificacion', ultimaModificacion);
  await fixture.whenStable();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = <T extends HTMLElement = HTMLElement>(id: string) => raiz.querySelector<T>(`[data-testid="${id}"]`);
  const ultimo = () => emitidos.at(-1)!;
  const estable = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  return { fixture, raiz, porTestid, ultimo, estable };
}

function escribir(entrada: HTMLInputElement | HTMLSelectElement, valor: string, evento = 'input'): void {
  entrada.value = valor;
  entrada.dispatchEvent(new Event(evento));
}

describe('qx-completar-metadatos', () => {
  const geolocalizacion = Object.getOwnPropertyDescriptor(navigator, 'geolocation');
  afterEach(() => {
    if (geolocalizacion) Object.defineProperty(navigator, 'geolocation', geolocalizacion);
    else delete (navigator as unknown as Record<string, unknown>)['geolocation'];
    vi.useRealTimers();
  });

  it('con EXIF: la fecha del archivo (exif_archivo) y la ubicación de la foto preelegidas; el máximo es ahora en Bogotá', async () => {
    const { porTestid, ultimo } = await montar(EXIF_GPS);
    const fecha = porTestid<HTMLInputElement>('input-fecha-galeria')!;
    expect(fecha.type).toBe('datetime-local');
    expect(fecha.step).toBe('1');
    // El navegador puede normalizar el valor con milisegundos; la hora es la misma.
    expect(fecha.value).toMatch(/^2026-09-20T08:42:07(\.000)?$/);
    expect(fecha.getAttribute('max')).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
    expect(fecha.getAttribute('max')! <= aLocalBogota(new Date())).toBe(true);
    expect(porTestid('ayuda-fecha-galeria')?.getAttribute('data-origen')).toBe('exif');
    expect(porTestid<HTMLInputElement>('opcion-ubicacion-exif')?.checked).toBe(true);
    expect(ultimo()).toMatchObject({
      fecha: { origen: 'exif', procedencia: 'exif_archivo' },
      error_fecha: null,
      ubicacion: { fuente: 'exif', procedencia: 'exif_archivo', procedencia_precision: 'exif_archivo', precision_m: 6 },
    });
    expect(ultimo().instante?.toISOString()).toBe('2026-09-20T13:42:07.000Z');
  });

  it('una fecha escrita queda «manual»; posterior a ahora se rechaza con un mensaje claro', async () => {
    const { porTestid, ultimo, estable } = await montar(EXIF_GPS);
    const fecha = porTestid<HTMLInputElement>('input-fecha-galeria')!;
    // El navegador normaliza el valor (sin segundos cuando son 00): la hora se interpreta igual.
    escribir(fecha, '2026-09-21T16:00:00');
    await estable();
    expect(ultimo()).toMatchObject({ fecha: { origen: 'persona', procedencia: 'manual' }, error_fecha: null });
    expect(ultimo().fecha.valor).toMatch(/^2026-09-21T16:00(:00)?$/);
    expect(ultimo().instante?.toISOString()).toBe('2026-09-21T21:00:00.000Z');

    escribir(fecha, aLocalBogota(new Date(Date.now() + 3_600_000)));
    await estable();
    expect(ultimo()).toMatchObject({ instante: null, error_fecha: 'futura' });
    expect(porTestid('error-fecha-galeria')?.textContent).toContain('no puede ser posterior a este momento');
    expect(fecha.getAttribute('aria-invalid')).toBe('true');
    expect(fecha.getAttribute('aria-describedby')).toContain('fecha-galeria-error');

    escribir(fecha, '');
    await estable();
    expect(ultimo().error_fecha).toBe('vacia');
  });

  it('sin EXIF: sin opción «de la foto», sin ubicación hasta elegir; el escenario fija ubicación y hora (generado)', async () => {
    const modificado = Date.now() - 86_400_000;
    const { porTestid, ultimo, estable } = await montar({ presente: false }, modificado);
    expect(porTestid('opcion-ubicacion-exif')).toBeNull();
    expect(ultimo()).toMatchObject({ fecha: { origen: 'archivo', procedencia: 'generado' }, ubicacion: null });
    expect(porTestid('ayuda-fecha-galeria')?.textContent).toContain('usamos la del archivo');

    porTestid<HTMLInputElement>('opcion-ubicacion-escenario')!.dispatchEvent(new Event('change'));
    await estable();
    const primero = ESCENARIOS_DEMO[0]!;
    expect(ultimo()).toMatchObject({
      fecha: { origen: 'escenario', procedencia: 'generado', escenario: primero.clave },
      ubicacion: { fuente: 'escenario', lat: primero.ubicacion.lat, lon: primero.ubicacion.lon, precision_m: primero.precision_m, procedencia: 'generado', escenario: primero.clave },
    });
    expect(ultimo().instante).not.toBeNull();
    expect(porTestid('opcion-ubicacion-escenario')?.closest('label')?.textContent?.trim()).toBe('Lugar y hora de ejemplo');
    expect(porTestid('ayuda-fecha-galeria')?.textContent?.trim()).toBe('Fecha del ejemplo elegido: no es la de tu foto.');
    expect(porTestid('completar-metadatos')?.textContent).not.toMatch(/demostraci/i);

    const otro = ESCENARIOS_DEMO[3]!;
    escribir(porTestid<HTMLSelectElement>('select-escenario')!, otro.clave, 'change');
    await estable();
    expect(ultimo().ubicacion?.escenario).toBe(otro.clave);
    expect(ultimo().fecha.escenario).toBe(otro.clave);
    expect(porTestid<HTMLInputElement>('input-fecha-galeria')!.value).toMatch(/^2026-08-17T10:00(:00)?$/);
    expect(ultimo().instante?.toISOString()).toBe('2026-08-17T15:00:00.000Z');
  });

  it('centro de una ciudad del catálogo: ubicación «manual» con ±5 km declarados', async () => {
    const { porTestid, ultimo, estable } = await montar({ presente: false });
    porTestid<HTMLInputElement>('opcion-ubicacion-ciudad')!.dispatchEvent(new Event('change'));
    await estable();
    expect(ultimo().ubicacion).toMatchObject({ fuente: 'ciudad', etiqueta: 'Medellín', procedencia: 'manual', procedencia_precision: 'generado', precision_m: PRECISION_CIUDAD_M });
    const ciudad = porTestid<HTMLSelectElement>('select-ciudad')!;
    expect([...ciudad.options].map((o) => o.textContent?.trim())).toEqual(['Medellín', 'Bogotá D.C. (sin cobertura)', 'Cali (sin cobertura)']);
    escribir(ciudad, '11001', 'change');
    await estable();
    expect(ultimo().ubicacion).toMatchObject({ etiqueta: 'Bogotá D.C.', lat: 4.711, lon: -74.0721 });
  });

  it('mi ubicación actual: pide el GPS solo al elegirla; con posición, «Del dispositivo» con su precisión; sin permiso, lo dice', async () => {
    let exito: PositionCallback | null = null;
    let fallo: PositionErrorCallback | null = null;
    const watchPosition = vi.fn((ok: PositionCallback, error?: PositionErrorCallback | null) => {
      exito = ok;
      fallo = error ?? null;
      return 1;
    });
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { watchPosition, clearWatch: vi.fn() } });
    const { porTestid, ultimo, estable } = await montar({ presente: false });
    expect(watchPosition).not.toHaveBeenCalled();

    porTestid<HTMLInputElement>('opcion-ubicacion-dispositivo')!.dispatchEvent(new Event('change'));
    await estable();
    expect(watchPosition).toHaveBeenCalledTimes(1);
    expect(porTestid('estado-gps-galeria')?.textContent).toContain('Buscando');
    expect(ultimo().ubicacion).toBeNull();

    exito!({ coords: { latitude: 6.21, longitude: -75.57, accuracy: 11.6, altitude: null } } as unknown as GeolocationPosition);
    await estable();
    expect(ultimo().ubicacion).toMatchObject({ fuente: 'dispositivo', lat: 6.21, lon: -75.57, precision_m: 11.6, procedencia: 'gps_dispositivo', procedencia_precision: 'gps_dispositivo' });
    expect(porTestid('estado-gps-galeria')?.textContent).toContain('±12 m');

    fallo!({ code: 1, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3, message: '' } as GeolocationPositionError);
    await estable();
    expect(ultimo().ubicacion).toBeNull();
    expect(porTestid('estado-gps-galeria')?.getAttribute('data-estado')).toBe('sin_permiso');
    expect(porTestid('estado-gps-galeria')?.textContent).toContain('Sin permiso de ubicación');
    // Se destruye con la geolocalización simulada aún presente (el servicio deja de observar al destruirse).
    TestBed.resetTestingModule();
  });
});
