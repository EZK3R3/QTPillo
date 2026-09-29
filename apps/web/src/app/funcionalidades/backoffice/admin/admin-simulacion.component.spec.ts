import { AdminSimulacionComponent } from './admin-simulacion.component';
import { PASOS_PIPELINE } from './simulacion-pipeline.logica';
import { montarComponente } from './pruebas-admin.fixtures';

/** E6.2 — explicación visual general del pipeline: estática, sin red y sin la reserva operativa anterior. */
const montar = () => montarComponente(AdminSimulacionComponent, []);

describe('AdminSimulacionComponent', () => {
  it('explica el pipeline general y aclara que no es un caso real ni en tiempo real', async () => {
    const { raiz, porTestid } = await montar();
    expect(porTestid('aviso-pipeline-general')?.textContent).toMatch(/no el estado de un expediente ni un análisis en tiempo real/);
    expect(porTestid('guia-pipeline')).not.toBeNull();
    const pasos = [...raiz.querySelectorAll<HTMLElement>('[data-testid^="paso-pipeline-"]')];
    expect(pasos.map((p) => p.dataset['testid'])).toEqual(PASOS_PIPELINE.map((p) => `paso-pipeline-${p.id}`));
  });

  it('cada fase muestra qué hace y qué no hace, y sus comprobaciones solo cuando las tiene', async () => {
    const { porTestid } = await montar();
    for (const paso of PASOS_PIPELINE) {
      const ficha = porTestid(`paso-pipeline-${paso.id}`);
      expect(ficha?.textContent, paso.id).toContain(paso.titulo);
      expect(ficha?.textContent, paso.id).toContain(paso.queHace);
      expect(ficha?.textContent, paso.id).toContain(paso.queNoHace);
      const details = ficha?.querySelector('details');
      if (paso.comprobaciones.length) {
        expect(details, paso.id).not.toBeNull();
        const listado = [...(details?.querySelectorAll('li') ?? [])].map((li) => li.textContent?.trim());
        expect(listado, paso.id).toEqual([...paso.comprobaciones]);
      } else {
        expect(details, paso.id).toBeNull();
      }
    }
  });

  it('elimina el simulador operativo: ni tabla de pendientes, ni reserva, ni su aviso', async () => {
    const { raiz } = await montar();
    expect(raiz.querySelector('[data-testid="btn-reservar-simulacion"]')).toBeNull();
    expect(raiz.querySelector('[data-testid="tabla-analisis-pendientes"]')).toBeNull();
    expect(raiz.querySelector('[data-testid="aviso-simulacion"]')).toBeNull();
    expect(raiz.outerHTML).not.toContain('Reservar para simulación');
  });

  it('ordena las fases con un h3 por paso bajo el h2 de la sección', async () => {
    const { porTestid } = await montar();
    expect(porTestid('seccion-admin-simulacion')?.querySelectorAll('h3')).toHaveLength(PASOS_PIPELINE.length);
  });

  it('si la explicación no está disponible, avisa sin romper el resto del Backoffice', async () => {
    // El builder de Angular no admite `vi.mock` sobre imports relativos: se vacía el contenido exportado
    // y se restaura, para ejercitar la rama defensiva del componente sin tocar una dependencia inyectable.
    const original = [...PASOS_PIPELINE];
    const mutable = PASOS_PIPELINE as unknown as unknown[];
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
