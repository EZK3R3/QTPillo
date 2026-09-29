import { TestBed } from '@angular/core/testing';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { vi } from 'vitest';

import { PreferenciasAccesibilidadService } from '../../../compartido/accesibilidad/preferencias-accesibilidad.service';
import { AdminSimulacionComponent, TEXTO_NOTA_SIGNIFICADO, TEXTO_REGLA_REINICIO } from './admin-simulacion.component';
// @ts-expect-error el script de hosting es .mjs sin declaración de tipos; se usa la función real de producción.
import { cabecerasHosting } from '../../../../../scripts/cabeceras-hosting.mjs';
import { DESCRIPCION_DIAGRAMA, NODOS_DIAGRAMA } from './simulacion-diagrama.logica';
import { montarComponente } from './pruebas-admin.fixtures';

/**
 * E6.2 — diagrama general del pipeline: render auténtico de Archify integrado inline y la interacción de
 * exploración reimplementada en Angular (un toque = vecindad; dos toques = ruta dirigida mínima) con
 * accesibilidad de teclado, selección textual sincronizada, trazo explícito y movimiento reducido.
 */
const montar = () => montarComponente(AdminSimulacionComponent, []);
const RUTA_COMPONENTE = 'src/app/funcionalidades/backoffice/admin/admin-simulacion.component.ts';

/** Los 12 nodos de la cadena principal, en el orden del pipeline. */
const CADENA = [
  'ciudadano-pwa',
  'api-ingesta',
  'cola-base',
  'worker',
  'integridad',
  'contexto',
  'forense',
  'escena',
  'puntaje',
  'validador',
  'decision',
  'retencion',
];

const nodo = (raiz: HTMLElement, id: string) => raiz.querySelector<SVGGElement>(`[data-testid="nodo-${id}"]`);
const zona = (raiz: HTMLElement, id: string) => raiz.querySelector<SVGRectElement>(`[data-testid="zona-tactil-${id}"]`);
const arista = (raiz: HTMLElement, id: string) => raiz.querySelector<SVGPathElement>(`path[data-edge-id="${id}"]`);
const region = (raiz: HTMLElement) => raiz.querySelector<HTMLElement>('[data-testid="resultado-ruta"]');
const selectOrigen = (raiz: HTMLElement) => raiz.querySelector<HTMLSelectElement>('[data-testid="selector-textual-origen"]');
const selectDestino = (raiz: HTMLElement) => raiz.querySelector<HTMLSelectElement>('[data-testid="selector-textual-destino"]');
const tocar = (raiz: HTMLElement, id: string) => nodo(raiz, id)?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const tecla = (destino: EventTarget, key: string) =>
  destino.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

describe('AdminSimulacionComponent (render)', () => {
  it('pinta el diagrama auténtico como primer contenido tras el aviso general', async () => {
    const { porTestid, raiz } = await montar();
    const aviso = porTestid('aviso-pipeline-general');
    const diagrama = raiz.querySelector<SVGSVGElement>('[data-testid="diagrama-pipeline"]');
    expect(aviso?.textContent).toMatch(/no el estado de un expediente ni un análisis en tiempo real/);
    expect(diagrama).not.toBeNull();
    expect(aviso && diagrama && aviso.compareDocumentPosition(diagrama) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('dibuja los 12 nodos de la cadena en orden más el aporte de señal, con etiqueta textual cada uno', async () => {
    const { raiz } = await montar();
    const nodos = [...raiz.querySelectorAll<SVGGElement>('[data-testid^="nodo-"]')];
    const ids = nodos.map((n) => (n.dataset['testid'] ?? '').replace('nodo-', ''));
    expect(ids.filter((id) => id !== 'pixelguard-neurocnt')).toEqual(CADENA);
    expect(ids).toContain('pixelguard-neurocnt');
    for (const n of nodos) {
      expect(n.querySelector('text')?.textContent?.trim(), n.dataset['testid']).not.toBe('');
    }
  });

  it('dibuja las cuatro fronteras del proceso y una leyenda única', async () => {
    const { raiz, todos } = await montar();
    expect(raiz.querySelectorAll('[data-testid^="frontera-"]')).toHaveLength(4);
    expect(todos('leyenda-diagrama')).toHaveLength(1);
  });

  it('elimina la descripción textual paso a paso', async () => {
    const { porTestid, raiz } = await montar();
    expect(porTestid('descripcion-textual-pipeline')).toBeNull();
    expect(raiz.querySelector('[data-testid^="paso-pipeline-"]')).toBeNull();
    expect(raiz.textContent).not.toContain('Ver descripción textual paso a paso');
  });

  it('expone la alternativa accesible con el orden y la semántica de las flechas', async () => {
    const { raiz } = await montar();
    const svg = raiz.querySelector<SVGSVGElement>('[data-testid="diagrama-pipeline"]');
    // `group` (no `img`): el SVG contiene nodos operables y debe exponerlos al lector de pantalla.
    expect(svg?.getAttribute('role')).toBe('group');
    expect(svg?.getAttribute('aria-label')).not.toBe('');
    const titulo = svg?.querySelector('title')?.textContent?.trim() ?? '';
    const desc = svg?.querySelector('desc');
    expect(titulo).not.toBe('');
    expect(svg?.getAttribute('aria-describedby')).toBe('qx-diagrama-desc');
    expect(desc?.id).toBe('qx-diagrama-desc');
    const texto = desc?.textContent?.trim() ?? '';
    expect(texto).toBe(DESCRIPCION_DIAGRAMA);
    for (const palabra of ['ciudadano', 'validador', 'retención', 'punteada']) {
      expect(texto, palabra).toContain(palabra);
    }
  });

  it('no trae HEX, scripts, foreignObject, manejadores en línea, fuentes data: ni @font-face (CSP intacta)', async () => {
    const { raiz } = await montar();
    const html = raiz.outerHTML;
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/foreignObject/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/@font-face/i);
    expect(html).not.toMatch(/data:font/i);
  });

  it('elimina el simulador operativo: ni tabla de pendientes, ni reserva, ni su aviso', async () => {
    const { raiz } = await montar();
    expect(raiz.querySelector('[data-testid="btn-reservar-simulacion"]')).toBeNull();
    expect(raiz.querySelector('[data-testid="tabla-analisis-pendientes"]')).toBeNull();
    expect(raiz.querySelector('[data-testid="aviso-simulacion"]')).toBeNull();
    expect(raiz.outerHTML).not.toContain('Reservar para simulación');
  });

  it('si el contenido no está disponible, avisa sin romper el resto del Backoffice', async () => {
    // El builder de Angular no admite `vi.mock` sobre imports relativos: se vacía el modelo exportado y se restaura,
    // para ejercitar la rama defensiva del componente sin tocar una dependencia inyectable.
    const original = [...NODOS_DIAGRAMA];
    const mutable = NODOS_DIAGRAMA as unknown as unknown[];
    try {
      mutable.splice(0, mutable.length);
      const { porTestid } = await montar();
      expect(porTestid('aviso-pipeline-no-disponible')?.textContent).toMatch(/resto del Backoffice/);
      expect(porTestid('estado-vacio')?.textContent).toContain('Sin datos');
      expect(porTestid('diagrama-pipeline')).toBeNull();
    } finally {
      mutable.push(...original);
    }
  });
});

describe('Interacción: un toque (foco, vecindad y trazo explícito)', () => {
  let animarSpy: ReturnType<typeof vi.fn> = vi.fn();
  let resolver: (() => void)[] = [];

  beforeEach(() => {
    resolver = [];
    animarSpy = vi.fn(() => {
      let completar!: () => void;
      const finished = new Promise<void>((res) => {
        completar = res;
      });
      resolver.push(completar);
      return { finished, cancel: vi.fn() } as unknown as Animation;
    });
    Object.defineProperty(Element.prototype, 'animate', { configurable: true, writable: true, value: animarSpy });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (Element.prototype as unknown as Record<string, unknown>)['animate'];
  });

  it('enfoca el objeto, resalta su vecindad y atenúa el resto', async () => {
    const { raiz, refrescar } = await montar();
    tocar(raiz, 'api-ingesta');
    await refrescar();
    expect(nodo(raiz, 'api-ingesta')?.classList.contains('es-foco')).toBe(true);
    expect(nodo(raiz, 'ciudadano-pwa')?.classList.contains('es-vecino')).toBe(true);
    expect(nodo(raiz, 'cola-base')?.classList.contains('es-vecino')).toBe(true);
    expect(nodo(raiz, 'worker')?.classList.contains('es-atenuado')).toBe(true);
    expect(arista(raiz, 'reporta')?.classList.contains('es-conexion-vecindad')).toBe(true);
    expect(arista(raiz, 'encola')?.classList.contains('es-conexion-vecindad')).toBe(true);
    expect(arista(raiz, 'verifica')?.classList.contains('es-atenuado')).toBe(true);
    expect(region(raiz)?.textContent).toContain('Origen API e ingesta. Vecinos: Ciudadano con la PWA, Cola y base de datos.');
  });

  it('Enter y Espacio equivalen al clic', async () => {
    const primero = await montar();
    tecla(nodo(primero.raiz, 'worker') as EventTarget, 'Enter');
    await primero.refrescar();
    expect(nodo(primero.raiz, 'worker')?.classList.contains('es-foco')).toBe(true);

    const segundo = await montar();
    tecla(nodo(segundo.raiz, 'escena') as EventTarget, ' ');
    await segundo.refrescar();
    expect(nodo(segundo.raiz, 'escena')?.classList.contains('es-foco')).toBe(true);
  });

  it('el trazo no es automático ni infinito: una pasada explícita y cancelable', async () => {
    const montaje = await montar();
    tocar(montaje.raiz, 'ciudadano-pwa');
    await montaje.refrescar();
    // Un toque no anima solo: la animación exige pulsar «Reproducir trazo».
    expect(animarSpy).not.toHaveBeenCalled();
    expect(region(montaje.raiz)?.textContent).toContain('Origen Ciudadano con la PWA');

    await montaje.pulsar('btn-reproducir-trazo');
    expect(animarSpy).toHaveBeenCalledTimes(1);
    const [, opciones] = animarSpy.mock.calls[0] as [unknown, KeyframeAnimationOptions];
    expect(opciones).toMatchObject({ duration: 700, iterations: 1, fill: 'none' });
    expect(montaje.porTestid('btn-reproducir-trazo')?.textContent).toContain('Reproduciendo');

    resolver.forEach((completar) => completar());
    await montaje.refrescar();
    expect(montaje.porTestid('btn-reproducir-trazo')?.textContent).toContain('Reproducir trazo');
  });

  it('Limpiar y Escape vuelven a reposo y cancelan el trazo', async () => {
    const { raiz, refrescar, pulsar, porTestid } = await montar();
    tocar(raiz, 'worker');
    await refrescar();
    await pulsar('btn-reproducir-trazo');
    expect(resolver).toHaveLength(2); // worker tiene dos conexiones incidentes
    await pulsar('btn-limpiar-seleccion');
    expect(region(raiz)?.textContent).toContain('Sin selección');
    expect(raiz.querySelector('.es-foco')).toBeNull();

    tocar(raiz, 'worker');
    await refrescar();
    await pulsar('btn-reproducir-trazo');
    tecla(document, 'Escape');
    await refrescar();
    expect(porTestid('btn-reproducir-trazo')?.textContent).toContain('Reproducir trazo');
    expect(region(raiz)?.textContent).toContain('Sin selección');
  });

  it('los selectores textuales sincronizan en ambos sentidos y arrancan deshabilitados', async () => {
    const { raiz, refrescar, escribir } = await montar();
    expect(selectDestino(raiz)?.disabled).toBe(true);
    await escribir('selector-textual-origen', 'forense', 'change');
    expect(nodo(raiz, 'forense')?.classList.contains('es-foco')).toBe(true);
    expect(nodo(raiz, 'contexto')?.classList.contains('es-vecino')).toBe(true);
    expect(selectDestino(raiz)?.disabled).toBe(false);

    tocar(raiz, 'puntaje');
    await refrescar();
    expect(selectDestino(raiz)?.value).toBe('puntaje');
    expect(selectOrigen(raiz)?.value).toBe('forense');
  });
});

describe('Interacción: dos toques (ruta mínima, mismo objeto, reinicio)', () => {
  it('traza la ruta dirigida mínima y distingue extremos, ruta y resto', async () => {
    const { raiz, refrescar } = await montar();
    tocar(raiz, 'ciudadano-pwa');
    await refrescar();
    tocar(raiz, 'decision');
    await refrescar();
    const texto = region(raiz)?.textContent ?? '';
    expect(texto).toContain('Ruta desde Ciudadano con la PWA hasta Decisión');
    expect(texto).toContain('(10 conexiones)');
    expect(texto).toContain('→');
    expect(nodo(raiz, 'ciudadano-pwa')?.classList.contains('es-extremo-origen')).toBe(true);
    expect(nodo(raiz, 'ciudadano-pwa')?.classList.contains('es-foco')).toBe(false);
    expect(nodo(raiz, 'decision')?.classList.contains('es-extremo-destino')).toBe(true);
    expect(nodo(raiz, 'worker')?.classList.contains('es-vecino')).toBe(true);
    expect(arista(raiz, 'reporta')?.classList.contains('es-conexion-ruta')).toBe(true);
    expect(raiz.querySelectorAll('.es-conexion-vecindad')).toHaveLength(0);
  });

  it('sin ruta dirigida muestra el texto exacto y no inventa la inversa', async () => {
    const { raiz, refrescar } = await montar();
    tocar(raiz, 'decision');
    await refrescar();
    tocar(raiz, 'ciudadano-pwa');
    await refrescar();
    expect(region(raiz)?.textContent).toContain('No hay ruta siguiendo las flechas desde Decisión hasta Ciudadano con la PWA.');
    expect(raiz.querySelectorAll('.es-conexion-ruta')).toHaveLength(0);
    expect(nodo(raiz, 'decision')?.classList.contains('es-extremo-origen')).toBe(true);
    expect(nodo(raiz, 'ciudadano-pwa')?.classList.contains('es-extremo-destino')).toBe(true);
  });

  it('el mismo objeto conserva el origen sin calcular ruta', async () => {
    const { raiz, refrescar } = await montar();
    tocar(raiz, 'worker');
    await refrescar();
    tocar(raiz, 'worker');
    await refrescar();
    expect(region(raiz)?.textContent).toContain('Origen Worker de análisis conservado. Elegí un destino distinto.');
    expect(nodo(raiz, 'worker')?.classList.contains('es-foco')).toBe(true);
    expect(raiz.querySelectorAll('.es-conexion-ruta')).toHaveLength(0);
    expect(selectDestino(raiz)?.value).toBe('');
  });

  it('tras un resultado, elegir cualquier objeto inicia una consulta nueva', async () => {
    const { raiz, refrescar } = await montar();
    tocar(raiz, 'ciudadano-pwa');
    await refrescar();
    tocar(raiz, 'puntaje');
    await refrescar();
    expect(raiz.querySelectorAll('.es-conexion-ruta').length).toBeGreaterThan(0);
    tocar(raiz, 'escena');
    await refrescar();
    expect(region(raiz)?.textContent).toContain('Origen Datos protegidos y escena.');
    expect(raiz.querySelectorAll('.es-conexion-ruta')).toHaveLength(0);
    expect(nodo(raiz, 'escena')?.classList.contains('es-foco')).toBe(true);
  });

  it('la ruta que incluye un aporte punteado conserva el trazo discontinuo y la nota anti-causalidad', async () => {
    const { raiz, refrescar } = await montar();
    tocar(raiz, 'pixelguard-neurocnt');
    await refrescar();
    tocar(raiz, 'escena');
    await refrescar();
    const aporte = arista(raiz, 'aporte-escena');
    expect(aporte?.classList.contains('es-conexion-ruta')).toBe(true);
    expect(aporte?.classList.contains('a-dashed')).toBe(true);
    expect(aporte?.classList.contains('es-atenuado')).toBe(false);
    expect(raiz.querySelector('[data-testid="nota-significado"]')?.textContent?.trim()).toBe(TEXTO_NOTA_SIGNIFICADO);
    expect(raiz.querySelector('[data-testid="regla-reinicio"]')?.textContent?.trim()).toBe(TEXTO_REGLA_REINICIO);
  });
});

describe('Accesibilidad, movimiento reducido y táctil', () => {
  it('cada nodo es operable con nombre accesible del candidate y las zonas táctiles superan 44 px', async () => {
    const { raiz } = await montar();
    for (const id of [...CADENA, 'pixelguard-neurocnt']) {
      const n = nodo(raiz, id);
      expect(n?.getAttribute('role'), id).toBe('button');
      expect(n?.getAttribute('tabindex'), id).toBe('0');
      expect(n?.getAttribute('aria-label'), id).toBe(n?.getAttribute('data-node-label'));
      expect(n?.getAttribute('aria-label')?.trim(), id).not.toBe('');
      const alto = Number.parseFloat(zona(raiz, id)?.getAttribute('height') ?? '0');
      expect(alto, id).toBeGreaterThanOrEqual(44);
    }
    expect(raiz.querySelectorAll('[data-testid^="zona-tactil-"]')).toHaveLength(13);
  });

  it('las zonas táctiles no se solapan entre sí: no tapan flechas ni nodos vecinos', async () => {
    const { raiz } = await montar();
    const cajas = [...raiz.querySelectorAll<SVGRectElement>('[data-testid^="zona-tactil-"]')].map((zona) => ({
      id: zona.dataset['testid'] ?? '',
      x: Number(zona.getAttribute('x')),
      y: Number(zona.getAttribute('y')),
      w: Number(zona.getAttribute('width')),
      h: Number(zona.getAttribute('height')),
    }));
    expect(cajas).toHaveLength(13);
    for (let i = 0; i < cajas.length; i++) {
      for (let j = i + 1; j < cajas.length; j++) {
        const a = cajas[i];
        const b = cajas[j];
        const separadas = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
        expect(separadas, `${a.id} vs ${b.id}`).toBe(true);
      }
    }
  });

  it('anuncia el resultado en una región role=status y permite limpiar por teclado', async () => {
    const { raiz, refrescar, pulsar } = await montar();
    const aviso = region(raiz);
    expect(aviso?.getAttribute('role')).toBe('status');
    expect(aviso?.getAttribute('aria-live')).toBe('polite');
    expect(aviso?.textContent).toContain('Sin selección');
    tocar(raiz, 'worker');
    await refrescar();
    await pulsar('btn-limpiar-seleccion');
    expect(region(raiz)?.textContent).toContain('Sin selección');
  });

  it('con movimiento reducido no anima y deshabilita el trazo con motivo', async () => {
    const animar = vi.fn();
    Object.defineProperty(Element.prototype, 'animate', { configurable: true, writable: true, value: animar });
    const { raiz, refrescar, porTestid } = await montar();
    const ajustes = TestBed.inject(PreferenciasAccesibilidadService);
    try {
      ajustes.actualizar({ movimiento: 'reducido' });
      await refrescar();
      tocar(raiz, 'worker');
      await refrescar();
      const boton = porTestid<HTMLButtonElement>('btn-reproducir-trazo');
      expect(boton?.disabled).toBe(true);
      expect(boton?.getAttribute('title')).toMatch(/movimiento reducido/);
      boton?.click();
      await refrescar();
      expect(animar).not.toHaveBeenCalled();
    } finally {
      ajustes.restablecer();
      delete (Element.prototype as unknown as Record<string, unknown>)['animate'];
    }
  });
});

describe('CSP y pureza del componente', () => {
  it('la CSP productiva de backoffice no necesita cambios ni unsafe-inline en scripts', async () => {
    const cabeceras = cabecerasHosting({ superficie: 'backoffice' });
    const directivas = cabeceras['Content-Security-Policy'].split('; ');
    expect(directivas).toContain("script-src 'self'");
    expect(directivas).toContain("font-src 'self'");
    expect(directivas).toContain("frame-ancestors 'none'");
    expect(cabeceras['X-Frame-Options']).toBe('DENY');
    // El componente real se monta con esa política: ni vectores prohibidos ni directivas nuevas.
    const { raiz } = await montar();
    expect(raiz.querySelector('script')).toBeNull();
    expect(raiz.querySelector('foreignObject')).toBeNull();
    expect(raiz.innerHTML).not.toContain('javascript:');
    expect(raiz.innerHTML).not.toContain('data:font');
  });

  it('el fuente del componente no contiene HEX, scripts, manejadores en línea ni innerHTML', () => {
    const fuente = readFileSync(resolve(process.cwd(), RUTA_COMPONENTE), 'utf8');
    expect(fuente).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
    expect(fuente).not.toMatch(/<script|javascript:|foreignObject|data:font|@font-face/i);
    expect(fuente).not.toMatch(/\son[a-z]+\s*=/i);
    expect(fuente).not.toMatch(/innerHTML/);
    for (const clase of ['.es-foco', '.es-vecino', '.es-extremo-origen', '.es-extremo-destino', '.es-conexion-vecindad', '.es-conexion-ruta']) {
      expect(fuente, clase).toContain(clase);
    }
  });
});
