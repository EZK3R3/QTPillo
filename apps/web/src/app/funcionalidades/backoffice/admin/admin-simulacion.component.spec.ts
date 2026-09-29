import { AdminSimulacionComponent } from './admin-simulacion.component';
import {
  ARISTAS_DIAGRAMA,
  FRONTERAS_DIAGRAMA,
  LEYENDA_DIAGRAMA,
  NODOS_DIAGRAMA,
  ordenNodos,
} from './simulacion-diagrama.logica';
import { PASOS_PIPELINE } from './simulacion-pipeline.logica';
import { montarComponente } from './pruebas-admin.fixtures';

/** E6.2 — diagrama general del pipeline: estático, sin red y sin la reserva operativa anterior. */
const montar = () => montarComponente(AdminSimulacionComponent, []);

describe('AdminSimulacionComponent', () => {
  it('pinta el diagrama como representación principal: fronteras, nodos en orden, aristas y leyenda', async () => {
    const { raiz, porTestid, todos } = await montar();
    expect(porTestid('aviso-pipeline-general')?.textContent).toMatch(/no el estado de un expediente ni un análisis en tiempo real/);
    expect(porTestid('diagrama-pipeline')).not.toBeNull();
    expect(todos('frontera-origen')).toHaveLength(1);
    expect(raiz.querySelectorAll('[data-testid^="frontera-"]').length).toBe(FRONTERAS_DIAGRAMA.length);
    const nodos = [...raiz.querySelectorAll<SVGGElement>('[data-testid^="nodo-"]')];
    expect(nodos.map((n) => n.dataset['testid'])).toEqual(ordenNodos().map((id) => `nodo-${id}`));
    expect(raiz.querySelectorAll('[data-testid^="arista-"]').length).toBe(ARISTAS_DIAGRAMA.length);
    expect(porTestid('leyenda-diagrama')?.querySelectorAll('li')).toHaveLength(LEYENDA_DIAGRAMA.length);
  });

  it('deja el diagrama antes que la descripción textual y colapsa la alternativa paso a paso', async () => {
    const { raiz, porTestid } = await montar();
    const diagrama = porTestid('diagrama-pipeline');
    const aviso = porTestid('aviso-pipeline-general');
    const textual = porTestid('descripcion-textual-pipeline');
    expect(aviso && diagrama && aviso.compareDocumentPosition(diagrama) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(diagrama && textual && diagrama.compareDocumentPosition(textual) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(textual?.hasAttribute('open')).toBe(false);
    expect(textual?.querySelector('[data-testid="guia-pipeline"]')).not.toBeNull();
    const pasos = [...(textual?.querySelectorAll<HTMLElement>('[data-testid^="paso-pipeline-"]') ?? [])];
    expect(pasos.map((p) => p.dataset['testid'])).toEqual(PASOS_PIPELINE.map((p) => `paso-pipeline-${p.id}`));
    for (const paso of PASOS_PIPELINE) {
      const ficha = textual?.querySelector(`[data-testid="paso-pipeline-${paso.id}"]`);
      expect(ficha?.textContent, paso.id).toContain(paso.titulo);
      expect(ficha?.textContent, paso.id).toContain(paso.queHace);
      expect(ficha?.textContent, paso.id).toContain(paso.queNoHace);
    }
    expect(raiz).not.toBeNull();
  });

  it('los nodos del SVG son enfocables por teclado y cada uno tiene su nombre accesible', async () => {
    const { raiz } = await montar();
    const nodos = [...raiz.querySelectorAll<SVGGElement>('[data-testid^="nodo-"]')];
    expect(nodos).toHaveLength(NODOS_DIAGRAMA.length);
    for (const nodo of nodos) {
      expect(nodo.getAttribute('tabindex'), nodo.dataset['testid']).toBe('0');
      expect(nodo.querySelector('title')?.textContent?.trim(), nodo.dataset['testid']).not.toBe('');
    }
  });

  it('elimina el simulador operativo: ni tabla de pendientes, ni reserva, ni su aviso', async () => {
    const { raiz } = await montar();
    expect(raiz.querySelector('[data-testid="btn-reservar-simulacion"]')).toBeNull();
    expect(raiz.querySelector('[data-testid="tabla-analisis-pendientes"]')).toBeNull();
    expect(raiz.querySelector('[data-testid="aviso-simulacion"]')).toBeNull();
    expect(raiz.outerHTML).not.toContain('Reservar para simulación');
  });

  it('el SVG inline no trae HEX, scripts, foreignObject ni manejadores en línea (CSP)', async () => {
    const { raiz } = await montar();
    const html = raiz.outerHTML;
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/foreignObject/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
  });

  it('ordena las fases con un h3 por paso bajo el h2 de la sección', async () => {
    const { porTestid } = await montar();
    expect(porTestid('seccion-admin-simulacion')?.querySelectorAll('h3')).toHaveLength(PASOS_PIPELINE.length);
  });

  it('si el diagrama no está disponible, avisa sin romper el resto del Backoffice', async () => {
    // El builder de Angular no admite `vi.mock` sobre imports relativos: se vacía el modelo exportado y se
    // restaura, para ejercitar la rama defensiva del componente sin tocar una dependencia inyectable.
    const original = [...NODOS_DIAGRAMA];
    const mutable = NODOS_DIAGRAMA as unknown as unknown[];
    try {
      mutable.splice(0, mutable.length);
      const { porTestid } = await montar();
      expect(porTestid('aviso-pipeline-no-disponible')?.textContent).toMatch(/resto del Backoffice/);
      expect(porTestid('estado-vacio')?.textContent).toContain('Sin datos');
    } finally {
      mutable.push(...original);
    }
  });
});
