import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import publicasValidas from '@contratos/examples/estadisticas_publicas.v1.valido.json';
import type { EstadisticasPublicasV1 } from '@contratos/generated/ts/estadisticas_publicas.v1';
import { vi } from 'vitest';

import { problemasDeVocabulario, volcarTextoYAtributos } from '../institucional/vocabulario.fixtures';
import { EstadisticasPublicasService } from './estadisticas-publicas.service';
import { ResumenCifrasComponent } from './resumen-cifras.component';

/**
 * «El piloto en cifras»: tres conteos sin porcentajes, sin vocabulario del motor ni jerga, y el enlace final que fija
 * quien lo monta (en la bandeja, «Ver métricas» → `/backoffice/metricas`). Servicio falso con el ejemplo válido del
 * contrato.
 */

const D = publicasValidas.value as EstadisticasPublicasV1;
const SUPRIMIDA = { n: null, suprimido: true } as const;

async function montar(cargar: () => Promise<EstadisticasPublicasV1 | null> = async () => D, ruta = '/backoffice/metricas', etiqueta = 'Ver métricas') {
  TestBed.resetTestingModule();
  const servicio = { cargar: vi.fn(cargar) };
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: EstadisticasPublicasService, useValue: servicio }] });
  const fixture = TestBed.createComponent(ResumenCifrasComponent);
  fixture.componentRef.setInput('ruta', ruta);
  fixture.componentRef.setInput('etiqueta', etiqueta);
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  fixture.detectChanges();
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(porTestid('resumen-cifras')?.getAttribute('data-estado')).not.toBe('cargando');
  });
  return { fixture, raiz, servicio, porTestid };
}

describe('ResumenCifrasComponent', () => {
  it('tres conteos, integridad «X de Y», nota de redondeo y el enlace configurado; sin porcentajes, motor ni jerga', async () => {
    const { servicio, porTestid, raiz } = await montar();
    expect(servicio.cargar).toHaveBeenCalledTimes(1);
    expect(porTestid('resumen-cifras')?.querySelector('h2')?.textContent).toBe('El piloto en cifras');
    expect(porTestid('resumen-cifra-recibidos')?.textContent).toContain('148');
    expect(porTestid('resumen-cifra-decididos')?.textContent).toContain('96');
    expect(porTestid('resumen-cifra-integros')?.textContent).toContain('148 de 148');
    expect(porTestid('resumen-cifras-generado')?.textContent).toContain('Cifras aproximadas, redondeadas a múltiplos de 5.');
    expect(porTestid('resumen-cifras-generado')?.textContent?.trim(), 'la hora «a. m.» no suma otro punto').toMatch(/[^.]\.$/);
    expect(porTestid('lnk-resumen-cifras')?.getAttribute('href')).toBe('/backoffice/metricas');
    expect(porTestid('lnk-resumen-cifras')?.textContent?.trim()).toBe('Ver métricas');
    expect(problemasDeVocabulario(volcarTextoYAtributos(raiz))).toEqual([]);
  });

  it('el enlace final sigue las entradas de quien lo monta', async () => {
    const { porTestid } = await montar(async () => D, '/transparencia', 'Ver cifras');
    expect(porTestid('lnk-resumen-cifras')?.getAttribute('href')).toBe('/transparencia');
    expect(porTestid('lnk-resumen-cifras')?.textContent?.trim()).toBe('Ver cifras');
  });

  it('una cifra que la base oculta (decididos por una persona) dice «Oculta por privacidad», sin inventar un número', async () => {
    const { porTestid, raiz } = await montar(async () => ({ ...D, totales: { ...D.totales, recibidos: { n: 150, suprimido: false }, decididos_por_persona: SUPRIMIDA } }));
    expect(porTestid('resumen-cifra-recibidos')?.textContent).toContain('150');
    expect(porTestid('resumen-cifra-decididos')?.getAttribute('data-oculta')).toBe('true');
    expect(porTestid('resumen-cifra-decididos')?.textContent).toContain('Oculta por privacidad');
    expect(raiz.textContent).not.toContain('menos de');
    expect(problemasDeVocabulario(volcarTextoYAtributos(raiz))).toEqual([]);
  });

  it('cifras suprimidas: una frase honesta; sin instantánea o con error: una frase sin códigos, y el enlace sigue', async () => {
    const suprimidas = await montar(async () => ({ ...D, totales: { ...D.totales, recibidos: SUPRIMIDA } }));
    expect(suprimidas.porTestid('resumen-cifras')?.getAttribute('data-estado')).toBe('suprimida');
    expect(suprimidas.porTestid('resumen-cifras-suprimidas')?.textContent).toContain('sin arriesgar la privacidad');
    expect(suprimidas.porTestid('resumen-cifra-recibidos')).toBeNull();

    for (const cargar of [async () => null, async () => Promise.reject(new Error('sin conexión'))]) {
      const sinDatos = await montar(cargar);
      expect(sinDatos.porTestid('resumen-cifras')?.getAttribute('data-estado')).toBe('no_disponible');
      expect(sinDatos.porTestid('resumen-cifras-no-disponible')?.textContent).toContain('no están disponibles');
      expect(sinDatos.porTestid('lnk-resumen-cifras')).not.toBeNull();
      expect(sinDatos.raiz.textContent).not.toMatch(/error|código|TRA-/i);
      expect(problemasDeVocabulario(volcarTextoYAtributos(sinDatos.raiz))).toEqual([]);
    }
  });
});
