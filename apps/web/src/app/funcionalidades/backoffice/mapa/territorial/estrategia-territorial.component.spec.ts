import { TestBed } from '@angular/core/testing';

import { EstrategiaTerritorialComponent } from './estrategia-territorial.component';
import { lecturaEstrategica, type LecturaEstrategica } from './estrategia-territorial.logica';
import { CATALOGO_SINTETICO, GEOJSON_COMUNAS, mapaComunas, resumenDeMapa } from './mapa-territorial.fixtures';
import type { OrigenTerritorial } from './mapa-territorial.logica';

/** `qx-estrategia-territorial` con lecturas armadas por la lógica pura sobre los fixtures sintéticos. Sin red. */

const NOMBRES = new Map(GEOJSON_COMUNAS.features.map((f) => [f.id, f.properties.nombre] as const));
const AREAS = new Map(GEOJSON_COMUNAS.features.map((f) => [f.id, f.properties.area_km2] as const));

function lectura(conResumen = true, mapa = mapaComunas()): LecturaEstrategica {
  return lecturaEstrategica({ mapa, nombres: NOMBRES, areas: AREAS, catalogo: CATALOGO_SINTETICO, resumen: conResumen ? resumenDeMapa(mapa) : null });
}

async function montar(entradas: { lectura: LecturaEstrategica; origenes?: readonly OrigenTerritorial[]; error?: { codigo: string; mensaje: string } | null; seleccionado?: string | null; sobre?: string | null }) {
  const fixture = TestBed.createComponent(EstrategiaTerritorialComponent);
  fixture.componentRef.setInput('lectura', entradas.lectura);
  fixture.componentRef.setInput('origenes', entradas.origenes ?? ['real']);
  fixture.componentRef.setInput('alcance', 'las comunas y corregimientos de Medellín');
  fixture.componentRef.setInput('errorResumen', entradas.error ?? null);
  fixture.componentRef.setInput('seleccionado', entradas.seleccionado ?? null);
  fixture.componentRef.setInput('sobre', entradas.sobre ?? null);
  const elegidos: string[] = [];
  const enfasis: (string | null)[] = [];
  fixture.componentInstance.elegir.subscribe((id) => elegidos.push(id));
  fixture.componentInstance.enfasis.subscribe((id) => enfasis.push(id));
  fixture.detectChanges();
  await fixture.whenStable();
  const raiz = fixture.nativeElement as HTMLElement;
  const por = <T extends HTMLElement = HTMLElement>(testid: string) => raiz.querySelector<T>(`[data-testid="${testid}"]`);
  return { fixture, raiz, por, elegidos, enfasis };
}

describe('EstrategiaTerritorialComponent', () => {
  it('pinta las diez tarjetas con título, cifra, por qué importa, datos, horas con su tabla y tops', async () => {
    const { raiz, por } = await montar({ lectura: lectura() });
    expect(raiz.querySelector('h2')?.textContent?.trim()).toBe('Lectura estratégica');
    expect(raiz.querySelector('.intro')?.textContent).toContain('las comunas y corregimientos de Medellín');
    expect(raiz.querySelectorAll('.tarjetas > li')).toHaveLength(10);
    expect(raiz.querySelectorAll('h3')).toHaveLength(10);
    expect(por('cifra-gestion')?.textContent?.trim()).toBe('50');
    expect(por('tarjeta-gestion')?.querySelectorAll('dt')).toHaveLength(4);
    expect(por('tarjeta-cuando')?.querySelectorAll('.barra-hora')).toHaveLength(24);
    expect(por('tarjeta-cuando')?.querySelectorAll('.barra-hora.pico')).toHaveLength(1);
    expect(por('tabla-horas-cuando')?.querySelector('caption')?.textContent).toContain('Reportes por hora');
    expect(por('tarjeta-calidad')?.querySelectorAll('h4')).toHaveLength(2);
    expect(por('tarjeta-calidad')?.querySelector('.nota')?.textContent).toContain('5 o más reportes');
    expect(por('tarjeta-infracciones-C.24')?.querySelector('.insignia')?.textContent?.trim()).toBe('Sube');
    expect(raiz.querySelectorAll('.por-que')).toHaveLength(10);
    expect(raiz.querySelector('[data-testid^="insignia-origen-"]')).toBeNull();
  });

  it('los territorios del top son botones: pulsar elige, el puntero y el foco enfatizan; la selección y el énfasis se marcan', async () => {
    const { por, elegidos, enfasis } = await montar({ lectura: lectura(), seleccionado: 'M05001-C01', sobre: 'M05001-C08' });
    const boton = por<HTMLButtonElement>('tarjeta-focos-M05001-C01')!;
    expect(boton.tagName).toBe('BUTTON');
    expect(boton.getAttribute('aria-pressed')).toBe('true');
    expect(por('tarjeta-focos-M05001-C08')?.classList.contains('sobre')).toBe(true);
    boton.click();
    boton.dispatchEvent(new Event('mouseenter'));
    boton.dispatchEvent(new Event('mouseleave'));
    boton.dispatchEvent(new Event('focus'));
    boton.dispatchEvent(new Event('blur'));
    expect(elegidos).toEqual(['M05001-C01']);
    expect(enfasis).toEqual(['M05001-C01', null, 'M05001-C01', null]);
    expect(por('tarjeta-vehiculos-moto')?.tagName).toBe('DIV');
  });

  it('sin resumen: sus tarjetas cargan o muestran el error con su código; con mezcla de orígenes, la insignia', async () => {
    const cargando = await montar({ lectura: lectura(false) });
    expect(cargando.por('cargando-tarjeta-infracciones')).not.toBeNull();
    expect(cargando.por('cifra-focos')).not.toBeNull();
    TestBed.resetTestingModule();
    const conError = await montar({ lectura: lectura(false), error: { codigo: 'MAPT-RED', mensaje: 'No pudimos consultar.' }, origenes: ['real', 'simulado'] });
    expect(conError.por('error-tarjeta-gestion')?.textContent).toContain('(MAPT-RED)');
    expect(conError.por('error-tarjeta-focos')).toBeNull();
    expect(conError.por('aviso-mezcla-estrategia')).not.toBeNull();
  });

  it('sin datos cada tarjeta dice por qué en lugar de mostrar ceros', async () => {
    const vacio = mapaComunas();
    const sinReportes = { ...vacio, territorios: vacio.territorios.map((t) => ({ ...t, n: 0, n_anterior: 0, suprimido: false, suprimido_anterior: false, variacion: null })) };
    const { por, raiz } = await montar({ lectura: lectura(false, sinReportes) });
    expect(por('vacio-focos')?.textContent).toContain('Ningún territorio tiene más reportes');
    expect(por('vacio-concentracion')?.textContent).toContain('no hay concentración que medir');
    expect(por('cifra-sin-reportes')?.textContent?.trim()).toBe('8 de 8');
    expect(raiz.querySelectorAll('.vacio').length).toBeGreaterThanOrEqual(4);
  });
});
