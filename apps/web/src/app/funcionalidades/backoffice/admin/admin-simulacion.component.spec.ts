import { AdminSimulacionComponent } from './admin-simulacion.component';
import { DESCRIPCION_DIAGRAMA, NODOS_DIAGRAMA } from './simulacion-diagrama.logica';
import { montarComponente } from './pruebas-admin.fixtures';

/**
 * E6.2 — diagrama general del pipeline: render auténtico de Archify integrado inline, estático, sin la reserva
 * operativa anterior y sin la descripción textual paso a paso.
 */
const montar = () => montarComponente(AdminSimulacionComponent, []);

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

describe('AdminSimulacionComponent', () => {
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
    for (const nodo of nodos) {
      expect(nodo.querySelector('text')?.textContent?.trim(), nodo.dataset['testid']).not.toBe('');
    }
  });

  it('dibuja las cuatro fronteras del proceso y una leyenda', async () => {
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

  it('expone una alternativa accesible no visible con el orden y la semántica de las flechas', async () => {
    const { raiz } = await montar();
    const svg = raiz.querySelector<SVGSVGElement>('[data-testid="diagrama-pipeline"]');
    expect(svg?.getAttribute('role')).toBe('img');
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
