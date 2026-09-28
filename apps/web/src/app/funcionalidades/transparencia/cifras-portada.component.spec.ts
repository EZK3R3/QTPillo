import { DeferBlockBehavior, DeferBlockState, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import publicasValidas from '@contratos/examples/estadisticas_publicas.v1.valido.json';
import type { EstadisticasPublicasV1 } from '@contratos/generated/ts/estadisticas_publicas.v1';
import { vi } from 'vitest';

import { problemasDeVocabulario, volcarTextoYAtributos } from '../../compartido/institucional/vocabulario.fixtures';
import { CifrasPortadaComponent } from './cifras-portada.component';
import { EstadisticasPublicasService } from './estadisticas-publicas.service';

/**
 * Resumen de cifras de la portada: nada se pide al abrirla (el contenido llega con `@defer (on viewport)`); ya en
 * pantalla, tres conteos sin porcentajes, sin vocabulario del motor ni jerga, y «Ver cifras» hacia `/transparencia`.
 */

const D = publicasValidas.value as EstadisticasPublicasV1;
const SUPRIMIDA = { n: null, suprimido: true } as const;

async function montar(cargar: () => Promise<EstadisticasPublicasV1 | null> = async () => D) {
  TestBed.resetTestingModule();
  const servicio = { cargar: vi.fn(cargar) };
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: EstadisticasPublicasService, useValue: servicio }],
    deferBlockBehavior: DeferBlockBehavior.Manual,
  });
  const fixture = TestBed.createComponent(CifrasPortadaComponent);
  fixture.detectChanges();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const enPantalla = async () => {
    for (const bloque of await fixture.getDeferBlocks()) await bloque.render(DeferBlockState.Complete);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(porTestid('cifras-portada')?.getAttribute('data-estado')).not.toBe('cargando');
    });
  };
  return { fixture, raiz, servicio, porTestid, enPantalla };
}

describe('CifrasPortadaComponent', () => {
  it('al abrir la portada no pide nada: solo el espacio reservado', async () => {
    const { servicio, porTestid } = await montar();
    expect(porTestid('reserva-cifras-portada')).not.toBeNull();
    expect(porTestid('cifras-portada')).toBeNull();
    expect(servicio.cargar).not.toHaveBeenCalled();
  });

  it('en pantalla: tres conteos, integridad «X de Y» y «Ver cifras», sin porcentajes, motor ni jerga', async () => {
    const { servicio, porTestid, raiz, enPantalla } = await montar();
    await enPantalla();
    expect(servicio.cargar).toHaveBeenCalledTimes(1);
    expect(porTestid('portada-cifra-recibidos')?.textContent).toContain('148');
    expect(porTestid('portada-cifra-decididos')?.textContent).toContain('96');
    expect(porTestid('portada-cifra-integros')?.textContent).toContain('148 de 148');
    expect(porTestid('lnk-ver-cifras')?.getAttribute('href')).toBe('/transparencia');
    expect(porTestid('lnk-ver-cifras')?.textContent?.trim()).toBe('Ver cifras');
    expect(porTestid('portada-cifras-generado')?.textContent).toContain('Cifras aproximadas, redondeadas a múltiplos de 5.');
    expect(problemasDeVocabulario(volcarTextoYAtributos(raiz))).toEqual([]);
  });

  it('una cifra que la base oculta (decididos por una persona) dice «Oculta por privacidad», sin inventar un número', async () => {
    const { porTestid, raiz, enPantalla } = await montar(async () => ({ ...D, totales: { ...D.totales, recibidos: { n: 150, suprimido: false }, decididos_por_persona: SUPRIMIDA } }));
    await enPantalla();
    expect(porTestid('portada-cifra-recibidos')?.textContent).toContain('150');
    expect(porTestid('portada-cifra-decididos')?.getAttribute('data-oculta')).toBe('true');
    expect(porTestid('portada-cifra-decididos')?.textContent).toContain('Oculta por privacidad');
    expect(raiz.textContent).not.toContain('menos de');
    expect(problemasDeVocabulario(volcarTextoYAtributos(raiz))).toEqual([]);
  });

  it('cifras suprimidas: una frase honesta; sin datos o con error: solo el enlace', async () => {
    const suprimidas = await montar(async () => ({ ...D, totales: { ...D.totales, recibidos: SUPRIMIDA } }));
    await suprimidas.enPantalla();
    expect(suprimidas.porTestid('portada-cifras-suprimidas')?.textContent).toContain('sin arriesgar la privacidad');
    expect(suprimidas.porTestid('portada-cifra-recibidos')).toBeNull();

    for (const cargar of [async () => null, async () => Promise.reject(new Error('sin conexión'))]) {
      const sinDatos = await montar(cargar);
      await sinDatos.enPantalla();
      expect(sinDatos.porTestid('cifras-portada')?.getAttribute('data-estado')).toBe('no_disponible');
      expect(sinDatos.porTestid('lnk-ver-cifras')).not.toBeNull();
      expect(sinDatos.raiz.textContent).not.toMatch(/error|código/i);
      expect(problemasDeVocabulario(volcarTextoYAtributos(sinDatos.raiz))).toEqual([]);
    }
  });
});
