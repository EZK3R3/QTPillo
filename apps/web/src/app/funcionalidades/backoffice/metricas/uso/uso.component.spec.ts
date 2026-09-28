import { TestBed } from '@angular/core/testing';
import usoValido from '@contratos/examples/metricas_uso.v1.valido.json';
import type { MetricasUsoV1 } from '@contratos/generated/ts/metricas_uso.v1';
import { provideEchartsCore } from 'ngx-echarts';
import { vi } from 'vitest';

import { ErrorMetricas } from '../metricas.service';
import type { RangoFechas } from '../periodo.logica';
import { MetricasUsoComponent } from './uso.component';
import { UsoService } from './uso.service';

/**
 * Pestaña «Uso de la app»: aviso de que solo cuentan las visitas que permitieron la medición, rango de fechas, gráficas
 * con su tabla, Web Vitals clasificados con texto (el color no es la única señal), estados vacío y de error. Servicio y
 * ECharts falsos; formato real de la base (el ejemplo válido del contrato).
 */

const D = usoValido.value as MetricasUsoV1;

async function montar(cargar: (r: RangoFechas) => Promise<MetricasUsoV1> = async () => D) {
  (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe(): void {
      /* nada */
    }
    unobserve(): void {
      /* nada */
    }
    disconnect(): void {
      /* nada */
    }
  };
  TestBed.resetTestingModule();
  const servicio = { cargar: vi.fn(cargar) };
  const instancia = { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), isDisposed: () => false, on: vi.fn(), off: vi.fn(), showLoading: vi.fn(), hideLoading: vi.fn() };
  TestBed.configureTestingModule({ providers: [provideEchartsCore({ echarts: { init: vi.fn(() => instancia) } }), { provide: UsoService, useValue: servicio }] });
  const fixture = TestBed.createComponent(MetricasUsoComponent);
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
  };
  await listo();
  return { fixture, raiz, servicio, porTestid, listo };
}

describe('MetricasUsoComponent', () => {
  it('avisa que solo cuentan las visitas con permiso y pinta visitas, vistas, embudo, vitales y tablas', async () => {
    const { porTestid, raiz, servicio } = await montar();
    expect(porTestid('uso-aviso-medicion')?.textContent).toMatch(/solo cuenta las visitas que permitieron la medición/i);
    const rango = servicio.cargar.mock.calls[0]?.[0] as RangoFechas;
    expect(Date.parse(rango.hasta) - Date.parse(rango.desde)).toBe(29 * 86_400_000);
    expect(porTestid('uso-periodo')?.textContent).toContain('57 visitas');
    for (const id of ['grafica-uso-visitas', 'grafica-uso-vistas', 'grafica-uso-embudo', 'tabla-uso-reparto', 'tabla-uso-errores', 'tabla-uso-accesibilidad', 'tabla-uso-verificacion']) {
      expect(porTestid(id), id).not.toBeNull();
    }
    const clases = [...raiz.querySelectorAll('[data-testid="uso-clase-vital"]')];
    expect(clases).toHaveLength(5);
    expect(clases.every((c) => c.textContent?.trim() === 'Bueno' && c.getAttribute('data-clase') === 'bueno')).toBe(true);
    expect(porTestid('tabla-uso-vitales')?.textContent).toContain('2.141 ms');
    expect(porTestid('tabla-uso-errores')?.textContent).toContain('CAP-FALLO');
  });

  it('un vital deficiente se dice con texto, no solo con color', async () => {
    const { raiz } = await montar(async () => ({ ...D, vitales: [{ metrica: 'LCP', ruta: '/reportar', p75: 5200, n: 12 }] }));
    const clase = raiz.querySelector('[data-testid="uso-clase-vital"]');
    expect(clase?.textContent?.trim()).toBe('Deficiente');
    expect(clase?.getAttribute('data-clase')).toBe('deficiente');
  });

  it('sin visitas: estado vacío honesto; rango inválido: se explica y no se pide', async () => {
    const vacio = await montar(async () => ({ ...D, visitas: { ...D.visitas, total: 0 } }));
    expect(vacio.porTestid('estado-vacio-uso')).not.toBeNull();
    const { porTestid, servicio, listo } = await montar();
    (porTestid('uso-desde') as HTMLInputElement).value = '2026-09-27';
    porTestid('uso-desde')?.dispatchEvent(new Event('change'));
    (porTestid('uso-hasta') as HTMLInputElement).value = '2026-09-25';
    porTestid('uso-hasta')?.dispatchEvent(new Event('change'));
    (porTestid('filtros-uso') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await listo();
    expect(porTestid('uso-error-filtro')?.textContent).toContain('anterior a la final');
    expect(servicio.cargar).toHaveBeenCalledTimes(1);
    (porTestid('uso-hasta') as HTMLInputElement).value = '2026-09-28';
    porTestid('uso-hasta')?.dispatchEvent(new Event('change'));
    (porTestid('filtros-uso') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await listo();
    expect(servicio.cargar).toHaveBeenLastCalledWith({ desde: '2026-09-27', hasta: '2026-09-28' });
  });

  it('un error se muestra con su código y sin cifras; uno inesperado como MET-DESC', async () => {
    const sinConectar = await montar(async () => {
      throw new ErrorMetricas('MET-NO-DISPONIBLE', 'Esta vista necesita una función de la base que aún no está disponible en este entorno.');
    });
    expect(sinConectar.porTestid('error-uso')?.textContent).toContain('(MET-NO-DISPONIBLE)');
    expect(sinConectar.porTestid('uso-periodo')).toBeNull();
    const inesperado = await montar(async () => {
      throw new Error('otra cosa');
    });
    expect(inesperado.porTestid('error-uso')?.textContent).toContain('(MET-DESC)');
  });
});
