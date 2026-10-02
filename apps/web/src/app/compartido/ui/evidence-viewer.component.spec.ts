import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { EvidenceViewerComponent, type VistaEvidencia } from './evidence-viewer.component';
import { construirCajas } from './evidence-viewer.logica';

/**
 * E8 / E9.1 / E10.1 — EvidenceViewer: redactada por defecto; original deshabilitado salvo administración con la
 * API («solo administración con motivo»), y entonces pide el motivo al dueño y muestra el `blob:` que este le
 * entrega; el mapa forense solo se pide la primera vez que se abre su pestaña (N-04); overlays desde
 * detecciones y bbox.
 */

const EV1 = '11111111-1111-4111-8111-111111111111';
const EV2 = '22222222-2222-4222-8222-222222222222';

function vista(parcial: Partial<VistaEvidencia> = {}): VistaEvidencia {
  return {
    id: EV1,
    orden: 1,
    redactadaUrl: 'blob:redactada-1',
    miniaturaUrl: 'blob:redactada-1',
    mapas: [],
    mapaCargando: false,
    mapaError: null,
    cajas: construirCajas(
      [{ clase: 'persona', bbox: [0, 0, 0.1, 0.3], confianza: 0.61 }],
      [{ id: 'v1', bbox: [0.1, 0.1, 0.3, 0.3], esObjetivo: true, tipoVehiculo: 'moto' }],
    ),
    cargando: false,
    error: null,
    ...parcial,
  };
}

interface Entradas {
  determinanteId?: string | null;
  originalDisponible?: boolean;
  originalUrl?: string | null;
  originalCargando?: boolean;
  originalError?: string | null;
  originalMotivo?: string | null;
}

async function pintar(evidencias: readonly VistaEvidencia[], entradas: Entradas = {}) {
  const fixture = TestBed.createComponent(EvidenceViewerComponent);
  fixture.componentRef.setInput('evidencias', evidencias);
  fixture.componentRef.setInput('determinanteId', entradas.determinanteId ?? null);
  fixture.componentRef.setInput('originalDisponible', entradas.originalDisponible ?? false);
  fixture.componentRef.setInput('originalUrl', entradas.originalUrl ?? null);
  fixture.componentRef.setInput('originalCargando', entradas.originalCargando ?? false);
  fixture.componentRef.setInput('originalError', entradas.originalError ?? null);
  fixture.componentRef.setInput('originalMotivo', entradas.originalMotivo ?? null);
  const salidas = { mapa: vi.fn(), original: vi.fn(), cerrado: vi.fn(), seleccion: vi.fn(), ayuda: vi.fn() };
  fixture.componentInstance.mapaSolicitado.subscribe(salidas.mapa);
  fixture.componentInstance.originalSolicitado.subscribe(salidas.original);
  fixture.componentInstance.originalCerrado.subscribe(salidas.cerrado);
  fixture.componentInstance.seleccionCambio.subscribe(salidas.seleccion);
  fixture.componentInstance.ayudaSolicitada.subscribe(salidas.ayuda);
  const refrescar = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  await refrescar();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const todos = (id: string) => [...raiz.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
  return { fixture, raiz, porTestid, todos, refrescar, salidas };
}

describe('EvidenceViewerComponent', () => {
  beforeEach(() => {
    // jsdom no implementa canvas: el visor ya contempla un contexto nulo.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });
  afterEach(() => vi.restoreAllMocks());

  it('abre en la imagen protegida; la original está deshabilitada y explica que contiene datos personales y que hay que pedirla a administración', async () => {
    const { raiz, porTestid, refrescar, salidas } = await pintar([vista()]);
    expect(porTestid('tab-redactada')?.getAttribute('aria-selected')).toBe('true');
    expect(porTestid('imagen-redactada')?.getAttribute('src')).toBe('blob:redactada-1');

    const original = porTestid('tab-original');
    expect(original?.getAttribute('aria-disabled')).toBe('true');
    expect(original?.getAttribute('aria-selected')).toBe('false');
    expect(original?.getAttribute('tabindex')).toBe('-1');
    // Aviso compacto, nunca solo icono: «Original:» + texto breve; la instrucción completa, a demanda.
    expect(porTestid('aviso-original')?.textContent).toContain('contiene datos personales');
    expect(porTestid('btn-detalle-original')?.getAttribute('aria-expanded')).toBe('false');
    expect(porTestid('instruccion-original')).toBeNull();
    porTestid('btn-detalle-original')?.click();
    await refrescar();
    expect(porTestid('btn-detalle-original')?.getAttribute('aria-expanded')).toBe('true');
    expect(porTestid('instruccion-original')?.textContent).toContain('contactá a administración');
    expect(porTestid('instruccion-original')?.textContent).toContain('indicá el número de expediente');

    original?.click();
    await refrescar();
    expect(porTestid('tab-redactada')?.getAttribute('aria-selected')).toBe('true');
    expect(salidas.original).not.toHaveBeenCalled();
    expect([...raiz.querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual(['blob:redactada-1']);
  });

  it('lista las detecciones (vehículo objetivo primero) y permite ocultar los overlays', async () => {
    const { raiz, porTestid, refrescar } = await pintar([vista()]);
    const detecciones = [...raiz.querySelectorAll<HTMLElement>('[data-testid="deteccion"]')];
    expect(detecciones.map((d) => d.dataset['tipo'])).toEqual(['objetivo', 'deteccion']);
    expect(detecciones[0]?.textContent).toContain('Vehículo objetivo · moto');
    expect(detecciones[1]?.textContent).toContain('0,61');
    expect(raiz.querySelector('canvas.overlay')).not.toBeNull();

    const conmutador = porTestid('toggle-overlays');
    expect(conmutador?.getAttribute('aria-checked')).toBe('true');
    conmutador?.click();
    await refrescar();
    expect(porTestid('toggle-overlays')?.getAttribute('aria-checked')).toBe('false');
  });

  it('capas conmutables (T14): punto del ciudadano, vehículo señalado al capturar, hallazgos del análisis y detecciones, con leyenda', async () => {
    const cajas = construirCajas(
      [{ clase: 'persona', bbox: [0, 0, 0.1, 0.3], confianza: 0.61 }],
      [],
      {
        dispositivo: { bbox: [0.2, 0.2, 0.4, 0.4], clase: 'car', confianza: 0.88 },
        hechos: [{ id: 'h1', etiqueta: 'Posición: andén', bbox: [0.3, 0.5, 0.2, 0.2], confianza: 0.9 }],
      },
    );
    const { porTestid, todos, refrescar } = await pintar([vista({ cajas, punto: { x: 0.5, y: 0.66 } })]);
    const capas = todos('capas-visor')[0];
    expect([...(capas?.querySelectorAll<HTMLElement>('[role="switch"]') ?? [])].map((b) => b.dataset['capa'])).toEqual([
      'punto',
      'dispositivo',
      'hechos',
      'analisis',
    ]);
    expect(capas?.textContent).toContain('Punto marcado por el ciudadano');
    expect(capas?.textContent).toContain('Vehículo señalado al capturar');
    expect(capas?.textContent).toContain('Hallazgos visuales del análisis');
    expect(capas?.textContent).not.toContain('NeuroCNT');
    expect(todos('deteccion').map((d) => d.dataset['tipo'])).toEqual(['dispositivo', 'hecho', 'deteccion']);

    porTestid('toggle-capa-hechos')?.click();
    await refrescar();
    expect(porTestid('toggle-capa-hechos')?.getAttribute('aria-checked')).toBe('false');
    expect(todos('deteccion').map((d) => d.dataset['tipo'])).toEqual(['dispositivo', 'deteccion']);

    porTestid('toggle-overlays')?.click();
    await refrescar();
    expect(porTestid('capas-visor')).toBeNull();
    // Capas apagadas: sin trazos ni interruptores, pero la leyenda de hallazgos permanece y la nota lo dice.
    expect(porTestid('nota-capas')?.textContent).toBe('Trazos ocultos. La lista de hallazgos permanece visible.');
    expect(todos('deteccion').length).toBeGreaterThan(0);
  });

  it('sin imagen protegida avisa y nunca cae al original', async () => {
    const { raiz, porTestid } = await pintar([vista({ redactadaUrl: null, miniaturaUrl: null })]);
    expect(porTestid('sin-redactada')?.textContent).toContain('No está disponible la imagen protegida');
    expect(porTestid('imagen-redactada')).toBeNull();
    expect(raiz.querySelectorAll('img')).toHaveLength(0);
  });

  it('la pestaña de mapa forense solo existe si hay mapas, aunque todavía no estén descargados (N-04)', async () => {
    expect((await pintar([vista()])).porTestid('tab-mapa')).toBeNull();
    TestBed.resetTestingModule();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const conMapa = await pintar([vista({ mapas: [{ id: 'm1', etiqueta: 'Mapa 1', url: null }] })]);
    expect(conMapa.porTestid('tab-mapa')).not.toBeNull();
    expect(conMapa.salidas.mapa).not.toHaveBeenCalled();
  });

  it('N-04: abrir «mapa» pide el mapa una sola vez por evidencia; reabrirlo no vuelve a pedirlo; con url no pide nada', async () => {
    const { fixture, porTestid, refrescar, salidas } = await pintar([vista({ mapas: [{ id: 'm1', etiqueta: 'Mapa 1', url: null }], mapaCargando: false })]);
    porTestid('tab-mapa')?.click();
    await refrescar();
    expect(salidas.mapa).toHaveBeenCalledTimes(1);
    expect(salidas.mapa).toHaveBeenCalledWith(EV1);
    expect(porTestid('tab-mapa')?.getAttribute('aria-selected')).toBe('true');
    expect(porTestid('imagen-mapa')).toBeNull();

    fixture.componentRef.setInput('evidencias', [vista({ mapas: [{ id: 'm1', etiqueta: 'Mapa 1', url: null }], mapaCargando: true })]);
    await refrescar();
    expect(porTestid('mapa-cargando')).not.toBeNull();

    fixture.componentRef.setInput('evidencias', [vista({ mapas: [{ id: 'm1', etiqueta: 'Mapa 1', url: 'blob:mapa-1' }] })]);
    await refrescar();
    expect(porTestid('mapa-cargando')).toBeNull();
    expect(porTestid('imagen-mapa')?.getAttribute('src')).toBe('blob:mapa-1');

    porTestid('tab-redactada')?.click();
    await refrescar();
    porTestid('tab-mapa')?.click();
    await refrescar();
    expect(salidas.mapa).toHaveBeenCalledTimes(1);
  });

  it('N-04: si el mapa falla se muestra el error y «Reintentar» vuelve a pedirlo', async () => {
    const { fixture, porTestid, refrescar, salidas } = await pintar([vista({ mapas: [{ id: 'm1', etiqueta: 'Mapa 1', url: null }] })]);
    porTestid('tab-mapa')?.click();
    await refrescar();
    fixture.componentRef.setInput('evidencias', [vista({ mapas: [{ id: 'm1', etiqueta: 'Mapa 1', url: null }], mapaError: 'No pudimos descargar el mapa forense (EXP-IMG).' })]);
    await refrescar();
    expect(porTestid('mapa-error')?.textContent).toContain('EXP-IMG');
    porTestid('btn-reintentar-mapa')?.click();
    await refrescar();
    expect(salidas.mapa).toHaveBeenCalledTimes(2);
  });

  it('con varias evidencias abre la determinante y la marca', async () => {
    const { porTestid } = await pintar([vista(), vista({ id: EV2, orden: 2, redactadaUrl: 'blob:redactada-2', miniaturaUrl: 'blob:redactada-2' })], { determinanteId: EV2 });
    expect(porTestid('imagen-redactada')?.getAttribute('src')).toBe('blob:redactada-2');
    expect(porTestid('miniatura-2')?.getAttribute('aria-pressed')).toBe('true');
    expect(porTestid('miniatura-2')?.textContent).toContain('Evidencia que define el resultado del análisis');
    expect(porTestid('miniatura-1')?.textContent).not.toContain('define el resultado del análisis');
  });

  describe('original con motivo (administración con la API)', () => {
    it('la pestaña queda habilitada y al activarla pide el original al dueño (una vez) y muestra el estado de carga', async () => {
      const { fixture, porTestid, refrescar, salidas } = await pintar([vista()], { originalDisponible: true });
      const original = porTestid('tab-original');
      expect(original?.getAttribute('aria-disabled')).toBeNull();
      porTestid('btn-detalle-original')?.click();
      await refrescar();
      expect(porTestid('instruccion-original')?.textContent).toContain('Si es indispensable para revisar este caso');

      original?.click();
      await refrescar();
      expect(salidas.original).toHaveBeenCalledTimes(1);
      expect(salidas.original).toHaveBeenCalledWith(EV1);
      expect(porTestid('tab-original')?.getAttribute('aria-selected')).toBe('true');
      expect(porTestid('original-sin-abrir')).not.toBeNull();
      expect(porTestid('imagen-redactada')).toBeNull();

      fixture.componentRef.setInput('originalCargando', true);
      await refrescar();
      expect(porTestid('original-cargando')).not.toBeNull();
      porTestid('tab-original')?.click();
      await refrescar();
      expect(salidas.original).toHaveBeenCalledTimes(1);
    });

    it('muestra el blob del original con su aviso y, al volver a la redactada o cambiar de evidencia, avisa para revocarlo', async () => {
      const { fixture, raiz, porTestid, refrescar, salidas } = await pintar(
        [vista(), vista({ id: EV2, orden: 2, redactadaUrl: 'blob:redactada-2', miniaturaUrl: 'blob:redactada-2' })],
        { originalDisponible: true },
      );
      porTestid('tab-original')?.click();
      await refrescar();
      fixture.componentRef.setInput('originalUrl', 'blob:original-1');
      fixture.componentRef.setInput('originalMotivo', 'Auditoría de custodia');
      await refrescar();
      expect(porTestid('imagen-original')?.getAttribute('src')).toBe('blob:original-1');
      expect(porTestid('aviso-original-abierto')?.textContent).toContain('Auditoría de custodia');
      expect(porTestid('aviso-original-abierto')?.textContent).toContain('datos personales');
      expect([...raiz.querySelectorAll('[data-testid="visor-evidencia"] img')].map((i) => i.getAttribute('src'))).toEqual(['blob:original-1']);

      porTestid('tab-redactada')?.click();
      await refrescar();
      expect(salidas.cerrado).toHaveBeenCalledTimes(1);
      expect(porTestid('imagen-original')).toBeNull();
      expect(porTestid('imagen-redactada')?.getAttribute('src')).toBe('blob:redactada-1');

      porTestid('tab-original')?.click();
      await refrescar();
      expect(porTestid('imagen-original')).not.toBeNull();
      porTestid('miniatura-2')?.click();
      await refrescar();
      expect(salidas.cerrado).toHaveBeenCalledTimes(2);
      expect(porTestid('tab-redactada')?.getAttribute('aria-selected')).toBe('true');
    });

    it('un error del dueño (API-ACCESO, API-SIN-EVIDENCIA, API-MOTIVO) se muestra en la pestaña y se puede volver a pedir', async () => {
      const { fixture, porTestid, refrescar, salidas } = await pintar([vista()], { originalDisponible: true });
      porTestid('tab-original')?.click();
      await refrescar();
      fixture.componentRef.setInput('originalError', 'Solo administración con motivo puede abrir el original. (API-ACCESO)');
      await refrescar();
      expect(porTestid('original-error')?.textContent).toContain('API-ACCESO');
      expect(porTestid('imagen-original')).toBeNull();
      porTestid('btn-reintentar-original')?.click();
      await refrescar();
      expect(salidas.original).toHaveBeenCalledTimes(2);
    });
  });

  describe('ayuda de uso del visor (CA-ayuda-visor-evidencias)', () => {
    it('el botón «¿Cómo usar el visor?» sigue a «Capas», es un botón nativo con ícono decorativo y emite al activarlo', async () => {
      const { porTestid, refrescar, salidas } = await pintar([vista()]);
      const boton = porTestid('btn-ayuda-visor');
      expect(boton).not.toBeNull();
      expect(boton?.tagName).toBe('BUTTON');
      expect((boton as HTMLButtonElement).type).toBe('button');
      expect(boton?.getAttribute('aria-label')).toBe('¿Cómo usar el visor?');
      expect(boton?.textContent).toContain('¿Cómo usar el visor?');
      expect(boton?.querySelector('ng-icon')?.getAttribute('aria-hidden')).toBe('true');

      const herramientas = porTestid('toggle-overlays')?.parentElement;
      expect(herramientas?.classList.contains('herramientas')).toBe(true);
      expect(porTestid('toggle-overlays')?.nextElementSibling).toBe(boton);

      boton?.click();
      await refrescar();
      expect(salidas.ayuda).toHaveBeenCalledTimes(1);
    });

    it('es alcanzable con Tab y responde a Enter y Espacio (activación nativa del botón)', async () => {
      const { porTestid, refrescar, salidas } = await pintar([vista()]);
      const boton = porTestid('btn-ayuda-visor') as HTMLButtonElement;
      boton.focus();
      expect(document.activeElement).toBe(boton);

      // jsdom no sintetiza el click de la activación nativa de <button>; el navegador lo emite desde Enter
      // (keydown) y desde Espacio (keyup). Se replica ese paso de plataforma para medir la emisión observable.
      const activar = (fase: 'keydown' | 'keyup', tecla: string) => {
        boton.dispatchEvent(new KeyboardEvent(fase, { key: tecla, bubbles: true, cancelable: true }));
        boton.click();
      };
      activar('keydown', 'Enter');
      await refrescar();
      activar('keyup', ' ');
      await refrescar();
      expect(salidas.ayuda).toHaveBeenCalledTimes(2);
    });

    it('conserva la descripción accesible del visor sin texto de atajos visible bajo la imagen', async () => {
      const { raiz, porTestid } = await pintar([vista()]);
      expect(porTestid('visor-evidencia')?.getAttribute('aria-describedby')).toBe('ev-ayuda-teclado');

      const descripcion = raiz.querySelector<HTMLElement>('#ev-ayuda-teclado');
      expect(descripcion).not.toBeNull();
      expect(descripcion?.classList.contains('qx-visually-hidden')).toBe(true);
      expect(descripcion?.textContent?.trim()).not.toBe('');
      expect(descripcion?.textContent).toContain('controles');
      expect(descripcion?.textContent?.toLowerCase()).toContain('botón');

      const visibles = [...raiz.querySelectorAll('p')].filter((p) => !p.classList.contains('qx-visually-hidden'));
      expect(visibles.some((p) => /atajos/i.test(p.textContent ?? ''))).toBe(false);
    });

    it('el botón sigue en la barra mientras la imagen protegida carga', async () => {
      const { porTestid } = await pintar([vista({ cargando: true })]);
      const boton = porTestid('btn-ayuda-visor');
      expect(boton).not.toBeNull();
      expect(boton?.parentElement?.classList.contains('herramientas')).toBe(true);
    });

    it('el botón sigue en la barra cuando la imagen protegida no está disponible', async () => {
      const { porTestid } = await pintar([vista({ redactadaUrl: null, miniaturaUrl: null })]);
      expect(porTestid('sin-redactada')).not.toBeNull();
      const boton = porTestid('btn-ayuda-visor');
      expect(boton).not.toBeNull();
      expect(boton?.parentElement?.classList.contains('herramientas')).toBe(true);
    });
  });

  describe('visor acotado y 100 % = imagen completa (CA-evidencia-visor-ayudas)', () => {
    const leerZoom = (raiz: HTMLElement) => raiz.querySelector('.zoom')?.textContent ?? '';

    it('abre con la imagen completa al 100 %, cambia de evidencia en 100 % y «Restablecer» vuelve a 100 %', async () => {
      const { raiz, porTestid, refrescar } = await pintar([
        vista({ redactadaUrl: 'blob:larga' }),
        vista({ id: EV2, orden: 2, redactadaUrl: 'blob:larga-2', miniaturaUrl: 'blob:larga-2' }),
      ]);
      expect(leerZoom(raiz)).toContain('100');

      porTestid('miniatura-2')?.click();
      await refrescar();
      expect(leerZoom(raiz)).toContain('100');

      porTestid('btn-acercar')?.click();
      await refrescar();
      expect(leerZoom(raiz)).not.toContain('100');

      porTestid('btn-restablecer-zoom')?.click();
      await refrescar();
      expect(leerZoom(raiz)).toContain('100');
    });

    it('el contenedor del visor queda acotado de forma adaptable (clamp + dvh), no con un alto fijo', async () => {
      const { porTestid } = await pintar([vista()]);
      const visor = porTestid('visor-evidencia');
      expect(visor).not.toBeNull();
      const cota = getComputedStyle(visor as HTMLElement).maxHeight;
      expect(cota).not.toBe('none');
      expect(cota).toContain('clamp');
      expect(cota).toContain('68vh');
    });

    it('acercar amplía dentro del área, el alto del visor no cambia y el paneo con flechas funciona', async () => {
      const { raiz, porTestid, refrescar } = await pintar([vista()]);
      const visor = porTestid('visor-evidencia') as HTMLElement;
      const cotaAntes = getComputedStyle(visor).maxHeight;

      porTestid('btn-acercar')?.click();
      await refrescar();
      porTestid('btn-acercar')?.click();
      await refrescar();
      expect(leerZoom(raiz)).toContain('150');
      expect(getComputedStyle(visor).maxHeight).toBe(cotaAntes);

      const enviar = (key: string) => visor.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      expect(() => enviar('ArrowLeft')).not.toThrow();
      expect(() => enviar('ArrowDown')).not.toThrow();
      expect(leerZoom(raiz)).toContain('150');
    });

    it('cajas y punto siguen al tamaño renderizado de la imagen al 100 % y con zoom (canvas)', async () => {
      const { raiz, porTestid, refrescar } = await pintar([vista()]);
      const img = porTestid('imagen-redactada') as HTMLImageElement;
      const canvas = raiz.querySelector('canvas.overlay') as HTMLCanvasElement;
      const ratio = globalThis.devicePixelRatio || 1;

      Object.defineProperty(img, 'clientWidth', { value: 300, configurable: true });
      Object.defineProperty(img, 'clientHeight', { value: 200, configurable: true });
      img.dispatchEvent(new Event('load'));
      expect(canvas.width).toBe(Math.round(300 * ratio));
      expect(canvas.height).toBe(Math.round(200 * ratio));
      expect(canvas.style.width).toBe('300px');
      expect(canvas.style.height).toBe('200px');

      porTestid('btn-acercar')?.click();
      await refrescar();
      img.dispatchEvent(new Event('load'));
      expect(canvas.style.width).toBe('300px');
      expect(canvas.style.height).toBe('200px');
    });
  });

  describe('explicación del mapa de análisis (CA-evidencia-visor-ayudas)', () => {
    const conMapa = () => vista({ mapas: [{ id: 'm1', etiqueta: 'Mapa 1', url: null }] });

    it('en la pestaña del mapa muestra la explicación breve y despliega la larga con «¿Cómo leerlo?»', async () => {
      const { porTestid, refrescar } = await pintar([conMapa()]);
      porTestid('tab-mapa')?.click();
      await refrescar();

      expect(porTestid('aviso-mapa')?.textContent).toContain('indicios de manipulación local');
      expect(porTestid('aviso-mapa')?.textContent).toContain('No lee la placa');
      expect(porTestid('btn-detalle-mapa')?.getAttribute('aria-expanded')).toBe('false');
      expect(porTestid('instruccion-mapa')).toBeNull();

      porTestid('btn-detalle-mapa')?.click();
      await refrescar();
      expect(porTestid('btn-detalle-mapa')?.getAttribute('aria-expanded')).toBe('true');
      const larga = porTestid('instruccion-mapa')?.textContent ?? '';
      expect(larga).toContain('archivo original');
      expect(larga).toContain('mapa de intensidad');
      expect(larga).toContain('no reemplaza la imagen protegida');
      expect(larga).toContain('no significa que sea auténtica');

      porTestid('btn-detalle-mapa')?.click();
      await refrescar();
      expect(porTestid('btn-detalle-mapa')?.getAttribute('aria-expanded')).toBe('false');
      expect(porTestid('instruccion-mapa')).toBeNull();
    });

    it('la explicación vive solo en la pestaña del mapa y el aviso del original se conserva en todas', async () => {
      const { porTestid, refrescar } = await pintar([conMapa()]);
      expect(porTestid('aviso-mapa')).toBeNull();
      expect(porTestid('aviso-original')).not.toBeNull();

      porTestid('tab-mapa')?.click();
      await refrescar();
      expect(porTestid('aviso-mapa')).not.toBeNull();

      porTestid('tab-redactada')?.click();
      await refrescar();
      expect(porTestid('aviso-mapa')).toBeNull();
      expect(porTestid('aviso-original')).not.toBeNull();
    });

    it('con el mapa cargando o con error, la explicación sigue visible', async () => {
      const cargando = await pintar([vista({ mapas: [{ id: 'm1', etiqueta: 'Mapa 1', url: null }], mapaCargando: true })]);
      cargando.porTestid('tab-mapa')?.click();
      await cargando.refrescar();
      expect(cargando.porTestid('aviso-mapa')).not.toBeNull();
      expect(cargando.porTestid('mapa-cargando')).not.toBeNull();
      TestBed.resetTestingModule();
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);

      const conError = await pintar([vista({ mapas: [{ id: 'm1', etiqueta: 'Mapa 1', url: null }], mapaError: 'No pudimos descargar el mapa forense (EXP-IMG).' })]);
      conError.porTestid('tab-mapa')?.click();
      await conError.refrescar();
      expect(conError.porTestid('aviso-mapa')).not.toBeNull();
      expect(conError.porTestid('mapa-error')).not.toBeNull();
    });

    it('la nota suelta «mapa-auxiliar» ya no se renderiza en ninguna pestaña', async () => {
      const { raiz, porTestid, refrescar } = await pintar([conMapa()]);
      porTestid('tab-mapa')?.click();
      await refrescar();
      expect(porTestid('mapa-auxiliar')).toBeNull();
      expect(raiz.querySelector('[data-testid="mapa-auxiliar"]')).toBeNull();
    });

    it('«¿Cómo leerlo?» responde a Enter y Espacio (activación nativa del botón)', async () => {
      const { porTestid, refrescar } = await pintar([conMapa()]);
      porTestid('tab-mapa')?.click();
      await refrescar();
      const boton = porTestid('btn-detalle-mapa') as HTMLButtonElement;
      expect(boton).not.toBeNull();
      expect(boton.tagName).toBe('BUTTON');
      boton.focus();
      expect(document.activeElement).toBe(boton);

      const activar = (fase: 'keydown' | 'keyup', tecla: string) => {
        boton.dispatchEvent(new KeyboardEvent(fase, { key: tecla, bubbles: true, cancelable: true }));
        boton.click();
      };
      activar('keydown', 'Enter');
      await refrescar();
      expect(porTestid('instruccion-mapa')).not.toBeNull();
      activar('keyup', ' ');
      await refrescar();
      expect(porTestid('instruccion-mapa')).toBeNull();
    });
  });

  describe('mesa de decisión (DA-87): barra única y capas plegables en móvil', () => {
    it('pestañas y herramientas en una sola barra sobre la imagen; el aviso del original va debajo de la imagen', async () => {
      const { raiz, porTestid } = await pintar([vista()]);
      const barra = raiz.querySelector('.barra');
      expect(barra?.querySelector('[role="tablist"]')).not.toBeNull();
      expect(barra?.querySelector('.herramientas')).not.toBeNull();
      const visor = porTestid('visor-evidencia') as HTMLElement;
      const aviso = porTestid('aviso-original') as HTMLElement;
      expect((visor.compareDocumentPosition(aviso) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
      expect(porTestid('btn-ayuda-visor')?.getAttribute('title')).toBe('¿Cómo usar el visor?');
    });

    it('«Capas y hallazgos» alterna su contenido con aria-expanded y aria-controls', async () => {
      const { raiz, porTestid, refrescar } = await pintar([vista()]);
      const boton = porTestid('btn-capas-hallazgos') as HTMLButtonElement;
      const extras = raiz.querySelector<HTMLElement>(`#${boton.getAttribute('aria-controls') ?? ''}`);
      expect(boton.getAttribute('aria-expanded')).toBe('false');
      expect(boton.textContent).toContain('Capas y hallazgos');
      expect(extras?.classList.contains('abiertos')).toBe(false);
      boton.click();
      await refrescar();
      expect(boton.getAttribute('aria-expanded')).toBe('true');
      expect(extras?.classList.contains('abiertos')).toBe(true);
      expect(boton.textContent).toContain('Ocultar capas y hallazgos');
    });
  });
});
