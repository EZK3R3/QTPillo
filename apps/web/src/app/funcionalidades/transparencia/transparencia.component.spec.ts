import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import publicasValidas from '@contratos/examples/estadisticas_publicas.v1.valido.json';
import type { EstadisticasPublicasV1 } from '@contratos/generated/ts/estadisticas_publicas.v1';
import { vi } from 'vitest';

import { VOCABULARIO_MOTOR, volcarTextoYAtributos } from '../../compartido/institucional/vocabulario.fixtures';
import { ErrorCifras, EstadisticasPublicasService } from '../../compartido/cifras/estadisticas-publicas.service';
import { TransparenciaPublicaComponent } from './transparencia.component';

/**
 * `/transparencia`: hub con «QTPillo en cifras» (estados lista, suprimida, sin datos y error `TRA-*`), «Datos abiertos»
 * (CSV y JSON generados en el navegador), «Así cuidamos tu reporte», «Documentos» y «Cómo medimos». Servicio falso;
 * formato real de la base (el ejemplo válido del contrato). Sin vocabulario del motor en texto ni atributos.
 */

const D = publicasValidas.value as EstadisticasPublicasV1;
const SUPRIMIDA = { n: null, suprimido: true } as const;

async function montar(cargar: () => Promise<EstadisticasPublicasV1 | null> = async () => D) {
  TestBed.resetTestingModule();
  const servicio = { cargar: vi.fn(cargar) };
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: EstadisticasPublicasService, useValue: servicio }] });
  const fixture = TestBed.createComponent(TransparenciaPublicaComponent);
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const listo = async () => {
    const limite = Date.now() + 2000;
    fixture.detectChanges();
    while (raiz.querySelector('[data-testid="esqueleto"]')) {
      if (Date.now() > limite) throw new Error('Se agotó la espera');
      await new Promise((r) => setTimeout(r, 5));
      fixture.detectChanges();
    }
    await fixture.whenStable();
    fixture.detectChanges();
  };
  await listo();
  return { fixture, raiz, servicio, porTestid, listo };
}

describe('TransparenciaPublicaComponent', () => {
  it('conserva pantalla-transparencia y el h1, con las cinco secciones y sus enlaces', async () => {
    const { porTestid, raiz } = await montar();
    expect(porTestid('pantalla-transparencia')).not.toBeNull();
    expect(raiz.querySelector('h1')?.textContent?.trim()).toBe('Transparencia');
    expect([...raiz.querySelectorAll('section h2')].map((h) => h.textContent?.trim())).toEqual([
      'QTPillo en cifras',
      'Datos abiertos',
      'Así cuidamos tu reporte',
      'Documentos',
      'Cómo medimos',
    ]);
    const href = (id: string) => porTestid(id)?.getAttribute('href');
    expect(href('lnk-asi-cuidamos')).toBe('/infracciones/transparencia');
    expect(href('lnk-como-funciona')).toBe('/como-funciona');
    expect(href('doc-terminos')).toBe('/terminos');
    expect(href('doc-politica')).toBe('/privacidad/politica');
    expect(href('doc-derechos-autor')).toBe('/derechos-de-autor');
    expect(href('doc-aviso')).toBe('/infracciones/transparencia#titulo-datos');
    expect(href('doc-accesibilidad')).toBe('/accesibilidad');
    expect(href('lnk-centro-privacidad')).toBe('/privacidad');
    expect(href('lnk-derechos-datos')).toBe('/derechos-de-autor');
    expect(porTestid('seccion-como-medimos')?.textContent).toMatch(/Solo si lo permites/);
    expect(porTestid('seccion-cuidado')?.textContent).toContain('ninguna infracción se aprueba sin que una persona la revise');
    expect(volcarTextoYAtributos(raiz)).not.toMatch(VOCABULARIO_MOTOR);
  });

  it('con cifras publicadas: tarjetas, integridad «X de Y», barras con «oculta por privacidad» y su tabla, notas de redondeo y de k y fecha de cálculo', async () => {
    const { porTestid, raiz } = await montar();
    expect(porTestid('cifra-recibidos')?.textContent).toContain('148');
    expect(porTestid('cifra-integridad')?.textContent).toContain('148 de 148');
    expect(porTestid('cifra-mediana-decision')?.textContent).toContain('18,5 horas');
    expect(porTestid('codigo-c14')?.textContent).toContain('oculta por privacidad');
    expect(porTestid('codigo-c14')?.getAttribute('data-suprimida')).toBe('true');
    expect(porTestid('codigo-c02')?.querySelector('.barra')?.getAttribute('style')).toContain('width: 100%');
    expect(porTestid('tabla-codigos')?.querySelectorAll('tbody tr')).toHaveLength(6);
    expect(porTestid('mes-2026-07')?.textContent).toContain('Recibidos: oculta por privacidad');
    expect(porTestid('nota-k')?.textContent).toContain('menos de 5 reportes');
    expect(porTestid('nota-k')?.textContent).toContain('redondeadas al múltiplo de 5');
    expect(porTestid('nota-redondeo')?.textContent).toContain('Cifras aproximadas, redondeadas a múltiplos de 5.');
    expect(porTestid('cifras-generado')?.textContent).toContain('27 de septiembre de 2026');
    expect(raiz.querySelector('.pista')?.getAttribute('aria-hidden')).toBe('true');
    // Una cifra oculta no pinta pista ni barra (nada gráfico que la haga pasar por cero); la publicada sí, aunque sea pequeña.
    for (const id of ['codigo-c14', 'codigo-otros', 'mes-2026-07', 'mes-2026-08']) {
      expect(porTestid(id)?.querySelector('.pista'), id).toBeNull();
      expect(porTestid(id)?.querySelector('.barra'), id).toBeNull();
    }
    expect(porTestid('codigo-b03')?.querySelectorAll('.pista .barra')).toHaveLength(1);
    expect(porTestid('mes-2026-09')?.querySelectorAll('.pista .barra')).toHaveLength(2);
    expect(porTestid('mes-2026-07')?.querySelectorAll('.cifra.oculta')).toHaveLength(2);
    // Sin porcentajes en las cifras públicas: solo conteos.
    expect(porTestid('seccion-cifras')?.textContent).not.toMatch(/\d\s*%/);
  });

  it('con el formato de la base (múltiplos de 5), una cifra oculta por complemento dice «Oculta por privacidad», nunca «menos de k»', async () => {
    const { porTestid } = await montar(async () => ({
      ...D,
      totales: { ...D.totales, recibidos: { n: 150, suprimido: false }, decididos_por_persona: SUPRIMIDA, aprobados: { n: 70, suprimido: false } },
    }));
    const decididos = porTestid('cifra-decididos-por-persona');
    expect(decididos?.getAttribute('data-suprimida')).toBe('true');
    expect(decididos?.querySelector('.valor')?.textContent?.trim()).toBe('Oculta por privacidad');
    expect(decididos?.textContent).not.toContain('menos de');
    expect(porTestid('cifra-recibidos')?.textContent).toContain('150');
    expect(porTestid('nota-redondeo')).not.toBeNull();
  });

  it('cifras suprimidas: dice que aún no hay suficientes datos, sin cifras sueltas', async () => {
    const { porTestid } = await montar(async () => ({ ...D, totales: { ...D.totales, recibidos: SUPRIMIDA } }));
    expect(porTestid('cifras-suprimidas')?.textContent).toContain('sin arriesgar la privacidad');
    expect(porTestid('cifra-recibidos')).toBeNull();
    expect(porTestid('btn-descargar-csv')?.hasAttribute('disabled')).toBe(false);
  });

  it('sin instantánea: lo dice y no ofrece descargas', async () => {
    const { porTestid } = await montar(async () => null);
    expect(porTestid('cifras-sin-datos')).not.toBeNull();
    expect(porTestid('btn-descargar-csv')?.hasAttribute('disabled')).toBe(true);
    expect(porTestid('btn-descargar-json')?.hasAttribute('disabled')).toBe(true);
    expect(porTestid('datos-abiertos-sin-datos')).not.toBeNull();
  });

  it('error: mensaje humano con el código TRA-* e «Intentar de nuevo» vuelve a pedir', async () => {
    let intentos = 0;
    const { porTestid, servicio, listo } = await montar(async () => {
      if (++intentos === 1) throw new ErrorCifras('TRA-NO-DISPONIBLE', 'Las cifras públicas todavía no están disponibles en este entorno.');
      return D;
    });
    expect(porTestid('cifras-error')?.textContent).toContain('Código TRA-NO-DISPONIBLE');
    porTestid('btn-reintentar-cifras')?.click();
    await listo();
    expect(servicio.cargar).toHaveBeenCalledTimes(2);
    expect(porTestid('cifra-recibidos')).not.toBeNull();
    const inesperado = await montar(async () => {
      throw new Error('inesperado');
    });
    expect(inesperado.porTestid('cifras-error')?.textContent).toContain('Código TRA-DESC');
  });

  it('datos abiertos: CSV y JSON generados en el navegador con fuente, fecha y condiciones', async () => {
    const { porTestid, fixture } = await montar();
    expect(porTestid('datos-abiertos-ficha')?.textContent).toContain('Fuente: QTPillo, piloto operado por Quipux');
    expect(porTestid('datos-abiertos-condiciones')?.textContent).toContain('con la fecha en que los consultaste');
    const blobs: Blob[] = [];
    const descargas: string[] = [];
    const crear = vi.fn((b: Blob) => {
      blobs.push(b);
      return `blob:sintetico-${blobs.length}`;
    });
    const revocar = vi.fn();
    const originales = { crear: URL.createObjectURL, revocar: URL.revokeObjectURL };
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: crear });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revocar });
    const clic = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      descargas.push(this.download);
    });
    try {
      porTestid('btn-descargar-csv')?.click();
      porTestid('btn-descargar-json')?.click();
      await new Promise((r) => setTimeout(r, 5));
      await fixture.whenStable();
      expect(descargas).toEqual(['cifras-publicas-qtpillo-2026-09-27.csv', 'cifras-publicas-qtpillo-2026-09-27.json']);
      expect(blobs[0]?.type).toBe('text/csv;charset=utf-8');
      const csv = await blobs[0]?.text();
      expect(csv?.split('\r\n')[0]).toBe('seccion,periodo,categoria,n,suprimido,generado_en,fuente');
      expect(csv).toContain('aprobados_por_codigo,piloto,C.14,,true,');
      const json = JSON.parse((await blobs[1]?.text()) ?? '{}') as { cita: string; cifras: unknown };
      expect(json.cita).toBe('Fuente: QTPillo, piloto operado por Quipux');
      expect(json.cifras).toEqual(D);
      expect(revocar).toHaveBeenCalledTimes(2);
      expect(document.querySelectorAll('a[download]')).toHaveLength(0);
    } finally {
      clic.mockRestore();
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: originales.crear });
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: originales.revocar });
    }
  });
});
