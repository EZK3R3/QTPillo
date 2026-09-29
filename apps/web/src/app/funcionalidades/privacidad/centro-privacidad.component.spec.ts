import { LiveAnnouncer } from '@angular/cdk/a11y';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { cruzarInventario } from '../../compartido/privacidad/inventario.logica';
import { ALMACENES, REGISTRO_ALMACENAMIENTO, type Almacen } from '../../compartido/privacidad/registro-almacenamiento';
import { CentroPrivacidadComponent, MENSAJE_FALLO, MENSAJES_BORRADO } from './centro-privacidad.component';
import { CentroPrivacidadService, type EstadoCentro, type ResumenCentro } from './centro-privacidad.service';
import { CAPTCHA_ACTIVO } from './terceros-privacidad.component';

const RESUMEN: ResumenCentro = {
  filas: cruzarInventario(REGISTRO_ALMACENAMIENTO, [{ almacen: 'localStorage', clave: 'qtpillo.tema', bytes: 36 }], new Set<Almacen>(ALMACENES), 'portal'),
  pendientes: 2,
  dondeCola: 'dispositivo',
  cookies: 0,
  espacio: { usado: 4096, cuota: null },
  sesion: 'anonima',
};

describe('CentroPrivacidadComponent (/privacidad)', () => {
  const estado = signal<EstadoCentro>('listo');
  const resumen = signal<ResumenCentro | null>(RESUMEN);
  const centro = {
    estado,
    resumen,
    cargar: vi.fn().mockResolvedValue(undefined),
    descargarCopia: vi.fn().mockResolvedValue('copia-qtpillo-2026-09-27.json'),
    borrarPreferencias: vi.fn().mockResolvedValue('cancelada'),
    borrarTodo: vi.fn().mockResolvedValue('ocupada'),
  };
  const announce = vi.fn().mockResolvedValue(undefined);

  async function montar() {
    TestBed.configureTestingModule({
      imports: [CentroPrivacidadComponent],
      providers: [provideRouter([]), { provide: LiveAnnouncer, useValue: { announce } }, { provide: CAPTCHA_ACTIVO, useValue: false }],
    });
    TestBed.overrideComponent(CentroPrivacidadComponent, { set: { providers: [{ provide: CentroPrivacidadService, useValue: centro }] } });
    const fixture = TestBed.createComponent(CentroPrivacidadComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  beforeEach(() => {
    localStorage.clear();
    estado.set('listo');
    resumen.set(RESUMEN);
    vi.clearAllMocks();
  });

  // «Tu elección» usa el PreferenciasPrivacidadService real y guarda `qtpillo.privacidad`. Vitest corre sin aislar
  // (jsdom compartido en el worker): sin esta limpieza la clave llega a la spec siguiente.
  afterEach(() => localStorage.clear());

  it('conserva la pantalla del contrato I8 y lee el dispositivo al abrir', async () => {
    const { el } = await montar();
    expect(el.querySelector('[data-testid="pantalla-privacidad"]')).not.toBeNull();
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Centro de privacidad');
    expect(centro.cargar).toHaveBeenCalledTimes(1);
  });

  it('listo: elección, inventario, cookies, terceros, acciones y documentos, en ese orden', async () => {
    const { el } = await montar();
    const orden = [
      'privacidad-eleccion',
      'privacidad-inventario',
      'privacidad-cookies',
      'privacidad-terceros',
      'privacidad-acciones',
      'privacidad-documentos',
    ].map((id) => el.querySelector(`[data-testid="${id}"]`));
    expect(orden.every(Boolean)).toBe(true);
    for (let i = 1; i < orden.length; i++) {
      expect(orden[i - 1]!.compareDocumentPosition(orden[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(el.querySelector('[data-testid="privacidad-estado"]')?.getAttribute('data-estado')).toBe('listo');
    expect(el.querySelector('[data-testid="privacidad-cookies"]')?.getAttribute('data-cantidad')).toBe('0');
    expect([...el.querySelectorAll('[data-testid="privacidad-documentos"] a')].map((a) => a.getAttribute('href'))).toEqual([
      '/privacidad/politica',
      '/terminos',
      '/derechos-de-autor',
    ]);
  });

  it('«¿Y las cookies?» explica el rótulo del navegador y la cookie de Cloudflare; Resend está entre los terceros (E13.3)', async () => {
    const { el } = await montar();
    const cookies = el.querySelector('[data-testid="privacidad-cookies"]')!;
    expect(cookies.querySelector('h2')?.textContent?.trim()).toBe('¿Y las cookies?');
    expect(cookies.textContent).toContain('En este navegador no hay ninguna cookie de este sitio.');
    expect(cookies.textContent).toContain('«cookies y datos de sitios»');
    expect(cookies.textContent).toContain('__cf_bm');
    expect(cookies.textContent).toContain('QTPillo no la crea ni la lee.');
    expect(el.querySelector('[data-testid="tercero-resend"]')?.textContent).toContain('no-reply@qtpillo.com');
  });

  it('cargando y no disponible: sin inventario ni acciones', async () => {
    estado.set('cargando');
    resumen.set(null);
    const { fixture, el } = await montar();
    expect(el.querySelector('[data-testid="privacidad-estado"] [role="status"]')?.textContent).toContain('Revisando');
    expect(el.querySelector('[data-testid="privacidad-acciones"]')).toBeNull();
    estado.set('no_disponible');
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="privacidad-no-disponible"]')?.textContent).toContain('modo privado');
    expect(el.querySelector('[data-testid="privacidad-inventario"]')).toBeNull();
    expect(el.querySelector('[data-testid="privacidad-terceros"]')).not.toBeNull();
  });

  it('«Descargar una copia» descarga y lo dice', async () => {
    const { fixture, el } = await montar();
    el.querySelector<HTMLButtonElement>('[data-testid="btn-descargar-copia"]')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(centro.descargarCopia).toHaveBeenCalledTimes(1);
    const mensaje = 'Descargamos la copia en este dispositivo: copia-qtpillo-2026-09-27.json.';
    expect(el.querySelector('[data-testid="privacidad-mensaje"]')?.textContent?.trim()).toBe(mensaje);
    expect(announce).toHaveBeenCalledWith(mensaje, 'polite');
  });

  it('«Borrar mis preferencias» cancelado no dice nada', async () => {
    const { fixture, el } = await montar();
    el.querySelector<HTMLButtonElement>('[data-testid="btn-borrar-preferencias"]')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(centro.borrarPreferencias).toHaveBeenCalledTimes(1);
    expect(el.querySelector('[data-testid="privacidad-mensaje"]')?.textContent?.trim()).toBe('');
    expect(announce).not.toHaveBeenCalled();
  });

  it('«Borrar todo» con otra pestaña enviando explica que no borró nada', async () => {
    const { fixture, el } = await montar();
    el.querySelector<HTMLButtonElement>('[data-testid="btn-borrar-todo"]')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="privacidad-mensaje"]')?.textContent?.trim()).toBe(MENSAJES_BORRADO.ocupada);
    expect(announce).toHaveBeenCalledWith(MENSAJES_BORRADO.ocupada, 'polite');
  });

  it('«Borrar todo» interrumpido dice la verdad: sin borrar nada si apareció otro reporte; con la cola ya vacía si la sesión sigue', async () => {
    expect(MENSAJES_BORRADO.cambio).toContain('No borramos nada');
    expect(MENSAJES_BORRADO.incompleto).toContain('Borramos los reportes sin enviar');
    expect(MENSAJES_BORRADO.incompleto).not.toContain('No borramos nada');
    for (const resultado of ['cambio', 'incompleto'] as const) {
      TestBed.resetTestingModule();
      centro.borrarTodo.mockResolvedValueOnce(resultado);
      const { fixture, el } = await montar();
      el.querySelector<HTMLButtonElement>('[data-testid="btn-borrar-todo"]')!.click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(el.querySelector('[data-testid="privacidad-mensaje"]')?.textContent?.trim()).toBe(MENSAJES_BORRADO[resultado]);
      expect(announce).toHaveBeenCalledWith(MENSAJES_BORRADO[resultado], 'polite');
    }
  });

  it('si una acción falla en el navegador lo dice y el botón vuelve a estar disponible', async () => {
    centro.descargarCopia.mockRejectedValueOnce(new Error('sin createObjectURL'));
    const { fixture, el } = await montar();
    const boton = el.querySelector<HTMLButtonElement>('[data-testid="btn-descargar-copia"]')!;
    boton.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="privacidad-mensaje"]')?.textContent?.trim()).toBe(MENSAJE_FALLO);
    expect(boton.disabled).toBe(false);
  });

  it('decidir en «Tu elección» vuelve a leer el inventario', async () => {
    const { fixture, el } = await montar();
    el.querySelector<HTMLButtonElement>('[data-testid="btn-eleccion-solo-necesario"]')!.click();
    fixture.detectChanges();
    expect(centro.cargar).toHaveBeenCalledTimes(2);
    expect(el.querySelector('[data-testid="privacidad-eleccion"]')?.getAttribute('data-estado')).toBe('solo_necesario');
  });
});
