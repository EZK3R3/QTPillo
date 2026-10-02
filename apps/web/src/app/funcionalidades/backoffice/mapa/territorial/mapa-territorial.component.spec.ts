import { ViewportScroller } from '@angular/common';
import { APP_BOOTSTRAP_LISTENER, ApplicationRef, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withInMemoryScrolling } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { DetalleTerritorialV1 } from '@contratos/generated/ts/detalle_territorial.v1';
import type { MapaTerritorialV1 } from '@contratos/generated/ts/mapa_territorial.v1';
import type { ResumenTerritorialV1 } from '@contratos/generated/ts/resumen_territorial.v1';
import type { TerritoriosGeojsonV1 } from '@contratos/generated/ts/territorios_geojson.v1';
import { provideEchartsCore } from 'ngx-echarts';
import { vi } from 'vitest';

import { hoyEnBogota, sumarDias } from '../fechas-mapa.logica';
import { REGISTRAR_MAPA } from '../registro-mapas';
import { MapaTerritorialComponent } from './mapa-territorial.component';
import {
  DETALLE_EJEMPLO,
  DETALLE_SUPRIMIDO,
  GEOJSON_BARRIOS_C14,
  GEOJSON_COMUNAS,
  GEOJSON_MUNICIPIOS,
  MAPA_BARRIOS_C14,
  detalleComuna1,
  mapaComunas,
  mapaComunasPocosReales,
  mapaBarriosPadreOculto,
  mapaMunicipios,
  mapaMunicipiosRaizOculta,
  resumenDeMapa,
} from './mapa-territorial.fixtures';
import {
  AVISO_MEZCLA,
  ErrorFormaTerritorial,
  type ArgumentosAgregados,
  type ArgumentosDetalle,
  type ArgumentosGeojson,
  type OrigenTerritorial,
} from './mapa-territorial.logica';
import { DESCARGAR_ARCHIVO, PUERTO_MAPA_TERRITORIAL, RETARDO_FILTROS_MS } from './puerto-mapa-territorial';

/**
 * `qx-mapa-territorial` con el puerto, el registro de mapas, la descarga y ECharts dobles; el router real lleva el estado
 * en la URL. Sin red.
 */

/** Los orígenes que la pantalla envía (la RPC los tipa como texto; la lógica los arma siempre de la lista blanca). */
const origenesDe = (argumentos: { readonly p_origenes?: string[] }): OrigenTerritorial[] => (argumentos.p_origenes ?? ['real']) as OrigenTerritorial[];

async function esperarA(condicion: () => boolean, ms = 3000): Promise<void> {
  const limite = Date.now() + ms;
  while (!condicion()) {
    if (Date.now() > limite) throw new Error('Se agotó la espera');
    await new Promise((resolver) => setTimeout(resolver, 5));
  }
}

/**
 * ECharts falso: una instancia por gráfica (el mapa es la primera; la serie del detalle, otra) que guarda sus
 * manejadores de eventos para simular clics sobre regiones.
 */
function echartsFalso() {
  const crear = () => {
    const manejadores = new Map<string, (parametros: unknown) => void>();
    return {
      manejadores,
      setOption: vi.fn(),
      resize: vi.fn(),
      dispose: vi.fn(),
      isDisposed: () => false,
      on: vi.fn((evento: string, manejador: (parametros: unknown) => void) => manejadores.set(evento, manejador)),
      off: vi.fn(),
      showLoading: vi.fn(),
      hideLoading: vi.fn(),
      dispatchAction: vi.fn(),
    };
  };
  const instancias: ReturnType<typeof crear>[] = [];
  const init = vi.fn(() => {
    const instancia = crear();
    instancias.push(instancia);
    return instancia;
  });
  const mapa = () => instancias[0]!;
  return {
    modulo: { init },
    get instancia() {
      return mapa();
    },
    get manejadores() {
      return instancias[0]?.manejadores ?? new Map<string, (parametros: unknown) => void>();
    },
  };
}

/** Pantalla ajena al mapa para comprobar que la navegación real sigue llevando al tope. */
@Component({ selector: 'qx-pantalla-ajena', template: '<p data-testid="pantalla-ajena">Otra pantalla</p>' })
class PantallaAjenaComponent {}

/**
 * `ViewportScroller` falso que imita al navegador: guarda la posición y la mueve con `scrollToPosition`. Permite
 * reproducir la costura productiva (`withInMemoryScrolling` con `scrollPositionRestoration: 'top'`) sin depender del
 * scroll real, que jsdom no implementa.
 */
function viewportFalso() {
  let posicion: [number, number] = [0, 0];
  const scrollToPosition = vi.fn((destino: [number, number]) => {
    posicion = [destino[0], destino[1]];
  });
  return {
    scrollToPosition,
    getScrollPosition: () => posicion,
    setScrollPosition: (destino: [number, number]) => {
      posicion = [destino[0], destino[1]];
    },
    scrollToAnchor: vi.fn(),
    scrollToElement: vi.fn(),
    setOffset: vi.fn(),
    setHistoryScrollRestoration: vi.fn(),
  };
}

interface Dobles {
  geojson?: (a: ArgumentosGeojson) => Promise<TerritoriosGeojsonV1>;
  agregados?: (a: ArgumentosAgregados) => Promise<MapaTerritorialV1>;
  resumen?: (a: ArgumentosAgregados) => Promise<ResumenTerritorialV1>;
  detalle?: (a: ArgumentosDetalle) => Promise<DetalleTerritorialV1>;
  codigos?: () => Promise<readonly { codigo: string; descripcion: string }[]>;
}

/** Opciones de montaje: `scroll` reproduce la configuración de scroll de `app.config.ts`. */
interface OpcionesMontaje {
  scroll?: boolean;
}

async function montar(url = '/mapa', dobles: Dobles = {}, opciones: OpcionesMontaje = {}) {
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
  const agregadosPorDefecto = (a: ArgumentosAgregados): MapaTerritorialV1 => (a.p_nivel === 1 ? mapaMunicipios() : a.p_nivel === 3 ? MAPA_BARRIOS_C14 : mapaComunas(origenesDe(a)));
  const puerto = {
    geojson: vi.fn(dobles.geojson ?? (async (a: ArgumentosGeojson) => (a.p_nivel === 1 ? GEOJSON_MUNICIPIOS : a.p_nivel === 3 ? GEOJSON_BARRIOS_C14 : GEOJSON_COMUNAS))),
    agregados: vi.fn(dobles.agregados ?? (async (a: ArgumentosAgregados) => agregadosPorDefecto(a))),
    // Por defecto, el resumen coherente con el agregado por defecto; con un agregado propio, uno que no llega (sus
    // tarjetas esperan) salvo que la prueba pase el suyo.
    resumen: vi.fn(dobles.resumen ?? (dobles.agregados ? () => new Promise<ResumenTerritorialV1>(() => undefined) : async (a: ArgumentosAgregados) => resumenDeMapa(agregadosPorDefecto(a)))),
    detalle: vi.fn(dobles.detalle ?? (async (a: ArgumentosDetalle) => (a.p_territorio_id === 'M05001-C04' ? DETALLE_SUPRIMIDO : detalleComuna1(origenesDe(a))))),
    codigos: vi.fn(dobles.codigos ?? (async () => [{ codigo: 'C.02', descripcion: 'Estacionar en sitio prohibido (sintético)' }])),
  };
  const registrar = vi.fn();
  const descargar = vi.fn();
  const falso = echartsFalso();
  const viewport = opciones.scroll ? viewportFalso() : null;
  TestBed.configureTestingModule({
    providers: [
      provideRouter(
        [
          { path: 'mapa', component: MapaTerritorialComponent },
          { path: 'otra', component: PantallaAjenaComponent },
        ],
        ...(opciones.scroll ? [withInMemoryScrolling({ scrollPositionRestoration: 'top', anchorScrolling: 'enabled' })] : []),
      ),
      provideEchartsCore({ echarts: falso.modulo }),
      { provide: PUERTO_MAPA_TERRITORIAL, useValue: puerto },
      { provide: REGISTRAR_MAPA, useValue: registrar },
      { provide: DESCARGAR_ARCHIVO, useValue: descargar },
      { provide: RETARDO_FILTROS_MS, useValue: 0 },
      ...(viewport ? [{ provide: ViewportScroller, useValue: viewport as unknown as ViewportScroller }] : []),
    ],
  });
  const harness = await RouterTestingHarness.create();
  if (viewport) {
    // `RouterTestingHarness` no pasa por `ApplicationRef.bootstrap`, así que el `RouterScroller` de
    // `withInMemoryScrolling` nunca se inicializa solo. Ejecutamos el listener de bootstrap como lo haría el arranque
    // real: es la costura productiva de la restauración de scroll que declara `app.config.ts`.
    const appRef = TestBed.inject(ApplicationRef);
    for (const escucha of TestBed.inject(APP_BOOTSTRAP_LISTENER)) escucha(appRef.components[0]);
  }
  await harness.navigateByUrl(url);
  const router = TestBed.inject(Router);
  const raiz = () => harness.routeNativeElement!;
  const por = <T extends HTMLElement = HTMLElement>(testid: string) => raiz().querySelector<T>(`[data-testid="${testid}"]`);
  const refrescar = async () => {
    await new Promise((resolver) => setTimeout(resolver, 0));
    harness.detectChanges();
    await harness.fixture.whenStable();
    harness.detectChanges();
  };
  const hasta = async (condicion: () => boolean) => {
    await esperarA(() => {
      harness.detectChanges();
      return condicion();
    });
    await refrescar();
  };
  const marcar = async (testid: string, marcado: boolean) => {
    const casilla = por<HTMLInputElement>(testid)!;
    casilla.checked = marcado;
    casilla.dispatchEvent(new Event('change', { bubbles: true }));
    await refrescar();
  };
  const pulsar = async (testid: string) => {
    por(testid)!.click();
    await refrescar();
  };
  await hasta(() => por('mapa-territorial') !== null);
  if (viewport) {
    // La navegación inicial sí restaura al tope: esperamos a que corra y limpiamos para medir solo el cambio siguiente.
    await esperarA(() => viewport.scrollToPosition.mock.calls.length > 0);
    viewport.scrollToPosition.mockClear();
  }
  return { harness, router, raiz, por, refrescar, hasta, marcar, pulsar, puerto, registrar, descargar, falso, viewport };
}

describe('MapaTerritorialComponent', () => {
  it('por defecto: comunas de Medellín, solo reales con su aviso, sin insignias; registra el GeoJSON como objeto', { timeout: 15_000 }, async () => {
    const { por, puerto, registrar, raiz } = await montar();
    expect(puerto.geojson).toHaveBeenCalledWith({ p_ciudad_id: '05001', p_nivel: 2 });
    expect(puerto.agregados).toHaveBeenCalledTimes(1);
    expect(puerto.agregados.mock.calls[0]![0]).toMatchObject({ p_ciudad_id: '05001', p_nivel: 2, p_origenes: ['real'] });
    expect(puerto.agregados.mock.calls[0]![0]).not.toHaveProperty('p_estados');
    expect(registrar).toHaveBeenCalledWith('territorios:05001:2:*', expect.objectContaining({ type: 'FeatureCollection' }));
    expect(typeof registrar.mock.calls[0]![1]).toBe('object');
    expect(por('aviso-solo-reales')).not.toBeNull();
    expect(raiz().querySelector('[data-testid^="insignia-origen-"]')).toBeNull();
    expect(raiz().querySelector('[data-testid^="aviso-mezcla-"]')).toBeNull();
    expect(por<HTMLInputElement>('filtro-origen-real')!.checked).toBe(true);
    expect(por<HTMLInputElement>('filtro-origen-simulado')!.checked).toBe(false);
    expect(por('cifra-origen-real')?.textContent?.trim()).toBe('163');
    expect(por('kpi-total')?.textContent).toContain('163');
    // La tendencia se lee en palabras junto a su flecha, no solo con un glifo.
    expect(por('kpi-total-tendencia')?.textContent?.trim()).toBe('Sube');
    expect(por('miga-actual')?.textContent?.trim()).toBe('Medellín');
    expect(por('leyenda-suprimido')?.textContent).toContain('No publicado');
    // Ningún texto de la pantalla habla de privacidad ni del umbral k (DA-97).
    expect(raiz().textContent).not.toMatch(/privacidad|k = |n < /i);
    // «Sin reportes» va aparte en la leyenda (con su cuenta y la línea que lo separa del calor) y nunca en el ranking.
    expect(por('leyenda-sin-reportes')?.querySelector('.etiqueta')?.textContent?.trim()).toBe('Sin reportes');
    expect(por('leyenda-sin-reportes')?.querySelector('.cuenta')?.textContent?.trim()).toBe('1 territorio');
    expect(por('leyenda-sin-reportes')?.classList.contains('inicio-estados')).toBe(true);
    expect(por('leyenda-suprimido')?.classList.contains('inicio-estados')).toBe(false);
    expect(por('ranking-M05001-C03')).toBeNull();
    expect(por('ranking-territorios')?.querySelectorAll('li')).toHaveLength(5);
    expect(por('atribucion-mapa')?.textContent).toContain('CC BY-SA 4.0');
    expect(por('licencia-conjunto')?.getAttribute('href')).toBe('https://creativecommons.org/licenses/by-sa/4.0/deed.es');
    expect(por('nota-modificaciones')?.textContent).toContain('geometrías simplificadas');
    // Cada fuente lleva su atribución tal como llega de la base y su licencia enlazada (DANE CC BY; GeoMedellín CC BY-SA).
    const dane = GEOJSON_COMUNAS.meta.fuentes.find((f) => f.codigo === 'dane_mgn2024_municipios')!;
    expect(por('fuente-dane_mgn2024_municipios')?.textContent?.trim()).toBe(dane.atribucion);
    expect(por('licencia-fuente-dane_mgn2024_municipios')?.getAttribute('href')).toBe('https://creativecommons.org/licenses/by/4.0/deed.es');
    expect(por('licencia-fuente-geomedellin_barrios_veredas')?.getAttribute('href')).toBe('https://creativecommons.org/licenses/by-sa/4.0/deed.es');
    expect(por('pista-detalle')).not.toBeNull();
  });

  it('marcar Simulados reconsulta con los dos orígenes y muestra la insignia y el aviso de mezcla en mapa, KPIs y tabla', { timeout: 15_000 }, async () => {
    const { por, marcar, hasta, puerto, router } = await montar();
    await marcar('filtro-origen-simulado', true);
    await hasta(() => puerto.agregados.mock.calls.length === 2 && por('insignia-origen-mapa') !== null);
    expect(router.url).toContain('origenes=real,simulado');
    expect(puerto.agregados.mock.calls[1]![0].p_origenes).toEqual(['real', 'simulado']);
    for (const lugar of ['mapa', 'kpis', 'tabla']) {
      expect(por(`insignia-origen-${lugar}`)?.textContent, lugar).toContain('Origen: Reales + Simulados');
      expect(por(`aviso-mezcla-${lugar}`)?.textContent?.trim(), lugar).toBe(AVISO_MEZCLA);
    }
    expect(por('aviso-solo-reales')).toBeNull();
    expect(por('cifra-origen-simulado')?.textContent?.trim()).toBe('38');

    // Desmarcar Reales con Simulados marcado: queda la insignia de origen, sin el aviso de mezcla.
    await marcar('filtro-origen-real', false);
    await hasta(() => puerto.agregados.mock.calls.length === 3 && por('aviso-mezcla-mapa') === null);
    expect(router.url).toContain('origenes=simulado');
    expect(por('insignia-origen-mapa')?.textContent).toContain('Origen: Simulados');
  });

  it('no deja cero orígenes marcados: la casilla vuelve a marcarse, se explica y no se consulta', { timeout: 15_000 }, async () => {
    const { por, marcar, puerto, router } = await montar();
    await marcar('filtro-origen-real', false);
    expect(por<HTMLInputElement>('filtro-origen-real')!.checked).toBe(true);
    expect(por('aviso-ultimo-origen')?.textContent).toContain('al menos un origen');
    expect(puerto.agregados).toHaveBeenCalledTimes(1);
    expect(router.url).not.toContain('origenes');
  });

  it('descarta una respuesta vieja que llega después de una más nueva', { timeout: 15_000 }, async () => {
    let liberarVieja: (valor: MapaTerritorialV1) => void = () => undefined;
    let llamadas = 0;
    const { marcar, hasta, por } = await montar('/mapa', {
      agregados: (a) => {
        llamadas++;
        if (llamadas === 2) return new Promise((resolver) => (liberarVieja = resolver));
        return Promise.resolve(mapaComunas(origenesDe(a)));
      },
    });
    await marcar('filtro-origen-simulado', true);
    await marcar('filtro-origen-sin_origen', true);
    await hasta(() => por('cifra-origen-sin_origen') !== null);
    liberarVieja(mapaComunas(['real', 'simulado']));
    await new Promise((resolver) => setTimeout(resolver, 20));
    expect(por('cifra-origen-sin_origen')?.textContent?.trim()).toBe('5');
    expect(por('kpi-origenes')?.textContent).toContain('Sin origen 5');
  });

  it('clic en una región la selecciona (URL sel), pide su detalle y muestra la composición con el cociente de localización', { timeout: 15_000 }, async () => {
    const { por, hasta, falso, puerto, router, refrescar } = await montar();
    await hasta(() => falso.manejadores.has('click'));
    falso.manejadores.get('click')!({ name: 'M05001-C01', dataIndex: 0, seriesIndex: 0 });
    await hasta(() => por('detalle-n') !== null);
    expect(router.url).toContain('sel=M05001-C01');
    expect(puerto.detalle.mock.calls.at(-1)![0]).toMatchObject({ p_territorio_id: 'M05001-C01', p_origenes: ['real'] });
    expect(por('detalle-n')?.textContent?.trim()).toBe('45');
    expect(por('detalle-codigo-lq-C.02')?.textContent?.trim()).toBe('×1,3 vs ciudad');
    expect(por('rejilla-dia-franja')).not.toBeNull();
    expect(por('celda-1-3')?.textContent?.trim()).toBe('Sin cifra');
    expect(por('ranking-M05001-C01')?.getAttribute('aria-pressed')).toBe('true');
    // Detalle y agregado del mismo corte: el peso en el alcance sí se calcula (45 de 163).
    expect(por('detalle-territorio')?.textContent).toContain('27,6 % del alcance');

    // Un clic fuera de los territorios (el borde de otra capa) no cambia nada; otro clic en la misma la deselecciona.
    falso.manejadores.get('click')!({ name: '', dataIndex: -1 });
    await refrescar();
    expect(router.url).toContain('sel=M05001-C01');
    falso.manejadores.get('click')!({ name: 'M05001-C01', dataIndex: 0, seriesIndex: 0 });
    await hasta(() => por('detalle-territorio') === null);
    expect(router.url).not.toContain('sel=');
  });

  it('un territorio sin cifras publicadas muestra solo su identidad y que no hay desglose, nunca un 0', { timeout: 15_000 }, async () => {
    const { por, hasta } = await montar('/mapa?sel=M05001-C04');
    await hasta(() => por('detalle-oculto') !== null);
    expect(por('detalle-territorio')?.getAttribute('data-suprimido')).toBe('true');
    expect(por('detalle-oculto')?.textContent).toContain('La base no publicó las cifras de este territorio');
    expect(por('detalle-oculto')?.textContent).not.toMatch(/privacidad|menos de/i);
    expect(por('detalle-n')).toBeNull();
    // En el ranking no aparece y en la tabla dice «No publicado».
    expect(por('ranking-M05001-C04')).toBeNull();
    por('tabla-territorios-alternar')!.click();
    await hasta(() => por('tabla-territorios')?.querySelector('table') !== null);
    const fila = Array.from(por('tabla-territorios')!.querySelectorAll('tr')).find((tr) => tr.textContent?.includes('Comuna sintética 4'))!;
    expect(fila.textContent).toContain('No publicado');
    expect(fila.querySelectorAll('td')[1]?.textContent?.trim()).not.toBe('0');
  });

  it('«Ver barrios» profundiza (historial), las migas vuelven al nivel anterior y el selector de nivel cambia el alcance', { timeout: 15_000 }, async () => {
    const { por, hasta, pulsar, puerto, router } = await montar('/mapa?sel=M05001-C01');
    await hasta(() => por('btn-profundizar-detalle') !== null);
    expect(por('btn-profundizar-detalle')?.textContent).toContain('Ver barrios y veredas');
    await pulsar('btn-profundizar-detalle');
    await hasta(() => router.url.includes('nivel=3'));
    expect(router.url).toContain('padre=M05001-C01');
    expect(router.url).not.toContain('sel=');
    await hasta(() => puerto.geojson.mock.calls.some(([a]) => a.p_nivel === 3 && a.p_padre_id === 'M05001-C01'));
    // El nombre de la comuna para las migas sale del nivel 2 ya cargado.
    await hasta(() => por('miga-actual')?.textContent?.trim() === 'Comuna sintética 1');
    await pulsar('miga-2');
    await hasta(() => !router.url.includes('nivel=3'));
    expect(router.url).not.toContain('padre=');

    const selector = por<HTMLSelectElement>('selector-nivel')!;
    selector.value = '1';
    selector.dispatchEvent(new Event('change'));
    await hasta(() => router.url.includes('nivel=1') && por('miga-actual')?.textContent?.trim() === 'Valle de Aburrá');
    await hasta(() => puerto.agregados.mock.calls.some(([a]) => a.p_nivel === 1));
  });

  it('doble clic en un territorio con hijos profundiza; cambiar la métrica no reconsulta', { timeout: 15_000 }, async () => {
    const { por, hasta, falso, puerto, router, marcar } = await montar();
    await marcar('metrica-densidad', true);
    await hasta(() => router.url.includes('metrica=densidad'));
    expect(por('leyenda-mapa')?.textContent).toContain('Reportes por km²');
    expect(puerto.agregados).toHaveBeenCalledTimes(1);
    await hasta(() => falso.manejadores.has('dblclick'));
    falso.manejadores.get('dblclick')!({ name: 'M05001-C06', dataIndex: 5, seriesIndex: 0 });
    await hasta(() => router.url.includes('padre=M05001-C06'));
  });

  it('cambiar la métrica estando desplazado conserva el scroll, sin reconsultar ni recrear el componente', { timeout: 15_000 }, async () => {
    const { por, hasta, puerto, router, marcar, viewport, harness, refrescar } = await montar('/mapa', {}, { scroll: true });
    const instancia = harness.routeDebugElement!.componentInstance;
    viewport!.setScrollPosition([0, 640]);

    await marcar('metrica-densidad', true);
    await hasta(() => router.url.includes('metrica=densidad'));
    // La restauración global se agenda en un macrotask: la esperamos para comprobar que no movió la vista.
    await new Promise((resolver) => setTimeout(resolver, 20));
    await refrescar();

    expect(viewport!.getScrollPosition()).toEqual([0, 640]);
    expect(viewport!.scrollToPosition).not.toHaveBeenCalled();
    expect(puerto.agregados).toHaveBeenCalledTimes(1);
    expect(harness.routeDebugElement!.componentInstance).toBe(instancia);
    expect(por('leyenda-mapa')?.textContent).toContain('Reportes por km²');
  });

  it('navegar a otra pantalla sigue llevando al tope', { timeout: 15_000 }, async () => {
    const { viewport, router } = await montar('/mapa', {}, { scroll: true });
    viewport!.setScrollPosition([0, 900]);
    viewport!.scrollToPosition.mockClear();

    await router.navigateByUrl('/otra');
    await esperarA(() => viewport!.scrollToPosition.mock.calls.length > 0);

    expect(viewport!.getScrollPosition()).toEqual([0, 0]);
  });

  it('el ranking y «Ir a un territorio» seleccionan; el puntero sobre una fila enfatiza la región', { timeout: 15_000 }, async () => {
    const { por, hasta, pulsar, router, falso, refrescar } = await montar();
    const filas = Array.from(por('ranking-territorios')!.querySelectorAll('li'));
    // Solo las cinco comunas con reportes publicados: ni la del 0 ni las ocultas.
    expect(filas).toHaveLength(5);
    expect(filas[0]?.textContent).toContain('Comuna sintética 8');
    por('ranking-M05001-C08')!.dispatchEvent(new Event('mouseenter'));
    await refrescar();
    await hasta(() => falso.instancia.dispatchAction.mock.calls.some(([a]) => a.type === 'highlight' && a.name === 'M05001-C08'));
    await pulsar('ranking-M05001-C08');
    await hasta(() => router.url.includes('sel=M05001-C08'));
    const lista = por<HTMLSelectElement>('selector-territorio')!;
    lista.value = 'M05001-C02';
    lista.dispatchEvent(new Event('change'));
    await hasta(() => router.url.includes('sel=M05001-C02'));
    lista.value = '';
    lista.dispatchEvent(new Event('change'));
    await hasta(() => !router.url.includes('sel='));
  });

  it('CSV con solo agregados publicados, orígenes y el aviso de mezcla cuando aplica', { timeout: 15_000 }, async () => {
    const { por, pulsar, descargar } = await montar('/mapa?origenes=real,simulado');
    await pulsar('btn-descargar-csv');
    expect(descargar).toHaveBeenCalledTimes(1);
    const [nombre, contenido, tipo] = descargar.mock.calls[0]!;
    expect(nombre).toBe('mapa-territorial_05001_n2_2026-08-29_2026-09-27.csv');
    expect(tipo).toBe('text/csv;charset=utf-8');
    expect(contenido).toContain(`# AVISO: ${AVISO_MEZCLA}`);
    expect(contenido).toContain('# Alcance: Las comunas y corregimientos de Medellín');
    expect(contenido).toContain('M05001-C04,Comuna sintética 4,no publicado');
    expect(por('aviso-mezcla-mapa')).not.toBeNull();
  });

  it('periodo: un atajo escribe las fechas en la URL y reconsulta; unas fechas invertidas se quedan con su error sin consultar', { timeout: 15_000 }, async () => {
    const { por, pulsar, hasta, puerto, router, refrescar } = await montar();
    await pulsar('preset-periodo-7');
    const hoy = hoyEnBogota();
    await hasta(() => router.url.includes(`desde=${sumarDias(hoy, -6)}`) && puerto.agregados.mock.calls.length === 2);
    expect(por('preset-periodo-7')?.getAttribute('aria-pressed')).toBe('true');
    expect(puerto.agregados.mock.calls[1]![0]).toMatchObject({ p_desde: sumarDias(hoy, -6), p_hasta: hoy });

    const desde = por<HTMLInputElement>('filtro-t-desde')!;
    desde.value = sumarDias(hoy, 5);
    desde.dispatchEvent(new Event('change'));
    await refrescar();
    expect(por('error-filtros-territoriales')?.textContent).toContain('La fecha inicial debe ser igual o anterior a la final.');
    expect(desde.getAttribute('aria-invalid')).toBe('true');
    expect(puerto.agregados).toHaveBeenCalledTimes(2);

    desde.value = sumarDias(hoy, -3);
    desde.dispatchEvent(new Event('change'));
    await hasta(() => router.url.includes(`desde=${sumarDias(hoy, -3)}`));
    expect(por('error-filtros-territoriales')?.textContent).toBe('');
  });

  it('«Más filtros»: estados, códigos y vehículos viajan a la RPC, cuentan en el botón y se quitan de una vez', { timeout: 15_000 }, async () => {
    const { por, pulsar, marcar, hasta, puerto, router } = await montar();
    expect(por('panel-mas-filtros')?.hidden).toBe(true);
    await pulsar('btn-mas-filtros');
    expect(por('btn-mas-filtros')?.getAttribute('aria-expanded')).toBe('true');
    expect(por('panel-mas-filtros')?.hidden).toBe(false);
    await marcar('filtro-t-estado-aprobado', true);
    await hasta(() => router.url.includes('estados=aprobado'));
    await marcar('filtro-t-codigo-C.02', true);
    await hasta(() => router.url.includes('codigos=C.02'));
    await marcar('filtro-t-vehiculo-moto', true);
    await hasta(() => router.url.includes('vehiculos=moto') && puerto.agregados.mock.calls.at(-1)![0].p_tipos_vehiculo !== undefined);
    expect(puerto.agregados.mock.calls.at(-1)![0]).toMatchObject({ p_estados: ['aprobado'], p_codigos: ['C.02'], p_tipos_vehiculo: ['moto'] });
    expect(por('contador-filtros')?.textContent?.trim()).toBe('3');
    await marcar('filtro-t-codigo-C.02', false);
    await hasta(() => !router.url.includes('codigos='));
    await pulsar('btn-limpiar-filtros');
    await hasta(() => !router.url.includes('estados=') && !router.url.includes('vehiculos='));
    expect(por('contador-filtros')).toBeNull();
  });

  it('el puntero que sale de una fila del ranking suelta el énfasis de la región', { timeout: 15_000 }, async () => {
    const { por, hasta, refrescar, falso } = await montar();
    const fila = por('ranking-M05001-C01')!;
    fila.dispatchEvent(new Event('focus'));
    await refrescar();
    fila.dispatchEvent(new Event('blur'));
    await refrescar();
    await hasta(() => falso.instancia.dispatchAction.mock.calls.some(([a]) => a.type === 'downplay' && a.name === 'M05001-C01'));
    // El puntero sobre una región del mapa marca su fila.
    await hasta(() => falso.manejadores.has('mouseover'));
    falso.manejadores.get('mouseover')!({ name: 'M05001-C06', dataIndex: 5, seriesIndex: 0 });
    await refrescar();
    expect(por('ranking-M05001-C06')?.classList.contains('sobre')).toBe(true);
    falso.manejadores.get('mouseout')!({ name: 'M05001-C06', dataIndex: 5, seriesIndex: 0 });
    await refrescar();
    expect(por('ranking-M05001-C06')?.classList.contains('sobre')).toBe(false);
  });

  it('restablecer vista reaplica las opciones del mapa sin combinar', { timeout: 15_000 }, async () => {
    const { pulsar, falso } = await montar();
    await pulsar('btn-restablecer-vista');
    expect(falso.instancia.setOption).toHaveBeenLastCalledWith(expect.any(Object), { notMerge: true });
  });

  it('parámetros inválidos en la URL: valores por defecto, aviso descartable y URL normalizada', { timeout: 15_000 }, async () => {
    const { por, hasta, router } = await montar('/mapa?origenes=real,real&nivel=9&metrica=score');
    expect(por('aviso-url-corregida')?.textContent).toContain('nivel, métrica y orígenes');
    await hasta(() => !router.url.includes('nivel=9'));
    expect(router.url).not.toContain('origenes=');
    expect(router.url).not.toContain('metrica=');
    const cerrar = por('aviso-url-corregida')?.querySelector('button');
    cerrar?.click();
    await hasta(() => por('aviso-url-corregida') === null);
  });

  it('caso defensivo, nada publicado: sin avisos de privacidad, total «No publicado», ranking y tarjetas vacíos con su razón', { timeout: 15_000 }, async () => {
    const { por, raiz } = await montar('/mapa', { agregados: async () => ({ ...mapaComunasPocosReales(), meta: { ...mapaComunasPocosReales().meta, territorios_suprimidos: 8 }, territorios: mapaComunasPocosReales().territorios.map((t) => ({ ...t, n: null, suprimido: true, densidad_km2: null, variacion: null, tasa_descarte: null })) }) });
    expect(por('aviso-todo-oculto')).toBeNull();
    expect(por('aviso-sin-reportes')).toBeNull();
    expect(por('kpi-total')?.textContent).toContain('No publicado');
    expect(por('ranking-vacio')?.textContent?.trim()).toBe('Ningún territorio tiene reportes con estos filtros.');
    expect(por('vacio-focos')?.textContent).toContain('Ningún territorio tiene más reportes');
    expect(por('vacio-concentracion')).not.toBeNull();
    expect(raiz().textContent).not.toMatch(/privacidad/i);
  });

  it('detalle del ejemplo del contrato: la partición por vehículo sin publicar se lee «No publicado», nunca 0', { timeout: 15_000 }, async () => {
    const { por, hasta } = await montar('/mapa?nivel=3&padre=M05001-C14&sel=M05001-C14-B1403&origenes=real,sin_origen', { detalle: async () => DETALLE_EJEMPLO });
    await hasta(() => por('detalle-n') !== null);
    expect(por('detalle-n')?.textContent?.trim()).toBe('7');
    const filas = Array.from(por('detalle-vehiculo')!.querySelectorAll('tbody tr'));
    expect(filas).toHaveLength(8);
    for (const fila of filas) expect(fila.querySelector('td')?.textContent?.trim()).toBe('No publicado');
    expect(por('detalle-codigo-lq-C.02')?.textContent?.trim()).toBe('×2,3 vs ciudad');
    expect(por('celda-2-1')?.textContent?.trim()).toBe('7');
  });

  it('detalle de otro corte (orígenes viejos): la insignia sale de su meta y no se calcula el % del alcance', { timeout: 15_000 }, async () => {
    const { por, hasta } = await montar('/mapa?origenes=real,simulado&sel=M05001-C01', { detalle: async () => detalleComuna1(['real']) });
    await hasta(() => por('detalle-n') !== null);
    expect(por('aviso-mezcla-mapa')).not.toBeNull();
    // El detalle mostrado es solo de reales: sin insignia de origen ni de mezcla, y sin mezclar su n con el total nuevo.
    expect(por('insignia-origen-detalle')).toBeNull();
    expect(por('aviso-mezcla-detalle')).toBeNull();
    expect(por('detalle-territorio')?.textContent).not.toContain('del alcance');
  });

  it('municipios con la raíz sin publicar: KPIs dicen «No publicado» y el ranking solo trae lo publicado', { timeout: 15_000 }, async () => {
    const { por } = await montar('/mapa?nivel=1&origenes=real,simulado', { agregados: async () => mapaMunicipiosRaizOculta() });
    for (const id of ['kpi-total', 'kpi-concentracion', 'kpi-origenes']) {
      expect(por(id)?.querySelector('.valor')?.textContent?.trim(), id).toBe('No publicado');
    }
    expect(por('kpi-fuera')?.querySelector('.valor')?.textContent?.trim()).toBe('6');
    expect(por('kpi-fuera')?.textContent).not.toContain('%');
    expect(por('kpi-total-tendencia')).toBeNull();
    expect(por('cifra-origen-real')?.textContent?.trim()).toBe('no publicado');
    expect(por('ranking-M05088')).toBeNull();
    expect(por('ranking-M05001')).not.toBeNull();
    expect(por('leyenda-suprimido')?.textContent).toContain('No publicado');
  });

  it('un barrio de una comuna sin publicar: todo el alcance sin cifras y su detalle dice que no hay desglose', { timeout: 15_000 }, async () => {
    const { por, hasta } = await montar('/mapa?nivel=3&padre=M05001-C14&sel=M05001-C14-B1403&origenes=real,sin_origen', {
      agregados: async () => mapaBarriosPadreOculto(),
      detalle: async () => ({ version: 1, territorio: DETALLE_EJEMPLO.territorio, suprimido: true, meta: DETALLE_EJEMPLO.meta }),
    });
    expect(por('ranking-vacio')).not.toBeNull();
    await hasta(() => por('detalle-oculto') !== null);
    expect(por('detalle-oculto')?.textContent).toContain('no hay desglose');
    expect(por('detalle-n')).toBeNull();
    expect(por('insignia-origen-detalle')).not.toBeNull();
  });

  it('sin reportes en el periodo: aviso «Sin reportes» con el alcance', { timeout: 15_000 }, async () => {
    const vacio = (): MapaTerritorialV1 => {
      const base = mapaComunas();
      return { ...base, meta: { ...base.meta, territorios_con_reportes: 0, territorios_suprimidos: 0 }, territorios: base.territorios.map((t) => ({ ...t, n: 0, suprimido: false })) };
    };
    const { por, raiz } = await montar('/mapa', { agregados: async () => vacio() });
    expect(por('aviso-sin-reportes')?.textContent).toContain('las comunas y corregimientos de Medellín');
    // Todo en 0: la leyenda solo trae «Sin reportes» con su cuenta (sin clases de calor) y el ranking queda vacío.
    const entradas = Array.from(por('leyenda-mapa')!.querySelectorAll('li')).map((li) => li.getAttribute('data-testid'));
    expect(entradas).toEqual(['leyenda-sin-reportes']);
    expect(por('leyenda-sin-reportes')?.querySelector('.cuenta')?.textContent?.trim()).toBe('8 territorios');
    expect(por('leyenda-sin-reportes')?.classList.contains('inicio-estados')).toBe(false);
    expect(por('ranking-vacio')).not.toBeNull();
    expect(raiz().querySelector('[data-testid^="ranking-M05001"]')).toBeNull();
  });

  it('errores MAPT-*: rol, forma y geometría se muestran con su código sin texto crudo', { timeout: 15_000 }, async () => {
    const rol = await montarConError({ agregados: async () => Promise.reject({ code: '42501', message: 'mapa_territorial_no_autorizado: detalle interno' }) });
    expect(rol.textContent).toContain('MAPT-AUT');
    expect(rol.textContent).not.toContain('detalle interno');
    TestBed.resetTestingModule();
    const forma = await montarConError({ agregados: async () => Promise.reject(new ErrorFormaTerritorial('mapa_territorial.v1')) });
    expect(forma.textContent).toContain('MAPT-FORMA');
    TestBed.resetTestingModule();
    const geo = await montarConError({ geojson: async () => Promise.reject({ code: 'P0002', message: 'ciudad_inexistente' }) });
    expect(geo.textContent).toContain('MAPT-NOEX');
  });

  it('el catálogo de códigos que falla deja el filtro solo con «Sin clasificar» y lo avisa; el detalle con error muestra su código', { timeout: 15_000 }, async () => {
    const { por, hasta } = await montar('/mapa?sel=M05001-C01', {
      codigos: async () => Promise.reject(new TypeError('Failed to fetch')),
      detalle: async () => Promise.reject({ code: '22023', message: 'rango_fechas_invalido' }),
    });
    await hasta(() => por('error-catalogo-territorial') !== null && por('error-detalle') !== null);
    expect(por('filtro-t-codigo-sin_clasificar')).not.toBeNull();
    expect(por('filtro-t-codigo-C.02')).toBeNull();
    expect(por('error-detalle')?.textContent).toContain('MAPT-FILTRO');
  });
  it('lectura estratégica: diez tarjetas del alcance; el resumen se pide con los argumentos exactos del agregado', { timeout: 15_000 }, async () => {
    const { por, hasta, puerto, raiz } = await montar();
    await hasta(() => por('cifra-infracciones') !== null);
    expect(puerto.resumen).toHaveBeenCalledTimes(1);
    expect(puerto.resumen.mock.calls[0]![0]).toEqual(puerto.agregados.mock.calls[0]![0]);
    const tarjetas = Array.from(por('lectura-estrategica')!.querySelectorAll('.tarjetas > li')).map((li) => li.getAttribute('data-testid'));
    expect(tarjetas).toEqual([
      'tarjeta-focos',
      'tarjeta-mejoran',
      'tarjeta-concentracion',
      'tarjeta-infracciones',
      'tarjeta-cuando',
      'tarjeta-gestion',
      'tarjeta-predominante',
      'tarjeta-vehiculos',
      'tarjeta-sin-reportes',
      'tarjeta-calidad',
    ]);
    // Comunas sintéticas: suben la 1 (30 → 45) y la 8 (50 → 60); baja la 6; 3 de 8 reúnen el 80 %.
    expect(por('cifra-focos')?.textContent?.trim()).toBe('2');
    expect(por('tarjeta-focos-M05001-C01')?.textContent).toContain('+15');
    expect(por('cifra-mejoran')?.textContent?.trim()).toBe('1');
    expect(por('cifra-concentracion')?.textContent?.trim()).toBe('3 de 8');
    expect(por('cifra-infracciones')?.textContent?.trim()).toBe('C.02');
    expect(por('tarjeta-infracciones-C.02')?.textContent).toContain('Estacionar en sitio prohibido (sintético)');
    expect(por('cifra-cuando')?.textContent?.trim()).toBe('18–19 h');
    expect(por('tabla-horas-cuando')?.querySelectorAll('tbody tr')).toHaveLength(24);
    expect(por('cifra-sin-reportes')?.textContent?.trim()).toBe('1 de 8');
    expect(por('cifra-predominante')?.textContent?.trim()).toBe('C.02');
    expect(por('lectura-estrategica')?.textContent).toContain('Por qué importa:');
    expect(raiz().querySelector('[data-testid="insignia-origen-estrategia"]')).toBeNull();
  });

  it('un territorio de una tarjeta se selecciona en el mapa y se enfatiza al pasar por él', { timeout: 15_000 }, async () => {
    const { por, hasta, pulsar, router, falso, refrescar } = await montar();
    await hasta(() => por('tarjeta-focos-M05001-C08') !== null);
    por('tarjeta-focos-M05001-C08')!.dispatchEvent(new Event('mouseenter'));
    await refrescar();
    await hasta(() => falso.instancia.dispatchAction.mock.calls.some(([a]) => a.type === 'highlight' && a.name === 'M05001-C08'));
    await pulsar('tarjeta-focos-M05001-C08');
    await hasta(() => router.url.includes('sel=M05001-C08'));
    expect(por('tarjeta-focos-M05001-C08')?.getAttribute('aria-pressed')).toBe('true');
    // Los códigos no son territorios: no son botones.
    expect(por('tarjeta-infracciones-C.02')?.tagName).toBe('DIV');
  });

  it('el error del resumen solo afecta a sus tarjetas, con su código; el mapa y las demás tarjetas siguen', { timeout: 15_000 }, async () => {
    const { por, hasta } = await montar('/mapa', { resumen: async () => Promise.reject({ code: '42501', message: 'mapa_territorial_no_autorizado' }) });
    await hasta(() => por('error-tarjeta-infracciones') !== null);
    for (const id of ['infracciones', 'cuando', 'gestion', 'vehiculos']) expect(por(`error-tarjeta-${id}`)?.textContent, id).toContain('MAPT-AUT');
    expect(por('error-tarjeta-focos')).toBeNull();
    expect(por('cifra-focos')).not.toBeNull();
    expect(por('error-mapa-territorial')).toBeNull();
    expect(por('mapa-territorial')).not.toBeNull();
  });

  it('un resumen de otro corte no se mezcla con el mapa: sus tarjetas esperan', { timeout: 15_000 }, async () => {
    const { por, hasta } = await montar('/mapa', { resumen: async () => ({ ...resumenDeMapa(mapaComunas()), meta: { ...resumenDeMapa(mapaComunas()).meta, desde: '2020-01-01' } }) });
    await hasta(() => por('cargando-tarjeta-infracciones') !== null);
    expect(por('cifra-infracciones')).toBeNull();
    expect(por('cifra-focos')).not.toBeNull();
  });

  it('un enlace viejo con ?vista=celdas abre el mapa y el parámetro desaparece de la URL sin aviso', { timeout: 15_000 }, async () => {
    const { por, hasta, router } = await montar('/mapa?vista=celdas&origenes=real,simulado');
    await hasta(() => !router.url.includes('vista='));
    expect(router.url).toContain('origenes=real,simulado');
    expect(por('aviso-url-corregida')).toBeNull();
    expect(por('pantalla-mapa-territorial')).not.toBeNull();
  });

  it('el mapa rotula todos los territorios con hideOverlap y el anuncio no habla de privacidad', { timeout: 15_000 }, async () => {
    const { por, hasta, falso } = await montar();
    await hasta(() => falso.instancia.setOption.mock.calls.length > 0);
    const opcion = falso.instancia.setOption.mock.calls.at(-1)![0] as { series: { label: { show: boolean; fontSize: number }; labelLayout: unknown; data: { label: { show?: boolean } }[] }[] };
    expect(opcion.series[0]!.label).toMatchObject({ show: true, fontSize: 10 });
    expect(opcion.series[0]!.labelLayout).toEqual({ hideOverlap: true });
    expect(opcion.series[0]!.data.every((d) => d.label.show !== false)).toBe(true);
    expect(por('anuncio-mapa')?.textContent?.trim()).toBe('Mapa actualizado: 5 de 8 territorios con reportes.');
  });
});

/** Monta con un doble que falla y devuelve el aviso de error del mapa cuando aparece. */
async function montarConError(dobles: Dobles): Promise<HTMLElement> {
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
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'mapa', component: MapaTerritorialComponent }]),
      provideEchartsCore({ echarts: echartsFalso().modulo }),
      {
        provide: PUERTO_MAPA_TERRITORIAL,
        useValue: {
          geojson: dobles.geojson ?? (async () => GEOJSON_COMUNAS),
          agregados: dobles.agregados ?? (async () => mapaComunas()),
          resumen: async () => resumenDeMapa(mapaComunas()),
          detalle: async () => detalleComuna1(),
          codigos: async () => [],
        },
      },
      { provide: REGISTRAR_MAPA, useValue: vi.fn() },
      { provide: DESCARGAR_ARCHIVO, useValue: vi.fn() },
      { provide: RETARDO_FILTROS_MS, useValue: 0 },
    ],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/mapa');
  await esperarA(() => {
    harness.detectChanges();
    return harness.routeNativeElement!.querySelector('[data-testid="error-mapa-territorial"]') !== null;
  });
  return harness.routeNativeElement!.querySelector<HTMLElement>('[data-testid="error-mapa-territorial"]')!;
}
