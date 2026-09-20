import { vi } from 'vitest';

import { AdminService, type InfraccionAdmin, type LiteralAdmin, type ReglaAdmin } from '../servicios/admin.service';
import { AdminCatalogosComponent } from './admin-catalogos.component';
import { montarComponente, proveedorDialogo } from './pruebas-admin.fixtures';

const ADMIN_UID = '51000000-0000-4000-8000-000000000001';

const INFRACCIONES: InfraccionAdmin[] = [
  { codigo: 'C.02', descripcion: 'Estacionar en sitios prohibidos', categoria: 'C', vigente: true, verificado: false, fuente_normativa: 'Res. 3027', verificado_por: null, verificado_en: null, verificacion_huella: null },
  {
    codigo: 'C.24',
    descripcion: 'Conducir motocicleta sin casco',
    categoria: 'C',
    vigente: true,
    verificado: true,
    fuente_normativa: 'Ley 769/2002 art. 94',
    verificado_por: ADMIN_UID,
    verificado_en: '2026-09-19T12:00:00Z',
    verificacion_huella: 'a'.repeat(64),
  },
];
const LITERALES: LiteralAdmin[] = [
  {
    codigo_infraccion: 'C.24',
    literal: 'e',
    descripcion: 'Sin casco',
    vigente: true,
    verificado: false,
    fuente_normativa: 'Ley 769/2002 art. 94',
    verificado_por: null,
    verificado_en: null,
    verificacion_huella: null,
  },
  {
    codigo_infraccion: 'C.24',
    literal: 'f',
    descripcion: 'Casco certificado',
    vigente: true,
    verificado: true,
    fuente_normativa: 'Ley 769/2002 art. 94',
    verificado_por: ADMIN_UID,
    verificado_en: '2026-09-19T12:30:00Z',
    verificacion_huella: 'b'.repeat(64),
  },
];
const REGLAS: ReglaAdmin[] = [
  { id: 'r1', ciudad: 'Medellín', tipoVehiculo: 'particular', diaSemana: 1, posicionDigito: 'ultimo', digitos: [6, 9], horaInicio: '05:00:00', horaFin: '20:00:00', vigenteDesde: '2026-01-01', vigenteHasta: null, verificado: true },
];

function servicioFalso(datos = { infracciones: INFRACCIONES, literales: LITERALES, reglas: REGLAS }) {
  return {
    infracciones: vi.fn(async () => datos.infracciones),
    literales: vi.fn(async () => datos.literales),
    reglas: vi.fn(async () => datos.reglas),
    publicarCorpus: vi.fn(async (_cambios: readonly unknown[]) => 'pub-123'),
    actualizarRegla: vi.fn(async () => undefined),
  };
}

async function montar(confirma = true, servicio = servicioFalso()) {
  const montaje = await montarComponente(AdminCatalogosComponent, [proveedorDialogo(confirma), { provide: AdminService, useValue: servicio }]);
  return { ...montaje, servicio };
}

describe('AdminCatalogosComponent', () => {
  it('pinta las tres tablas, la procedencia y los borradores precargados', async () => {
    const { porTestid } = await montar();
    expect(porTestid('seccion-admin-catalogos')?.querySelector('h2')?.textContent?.trim()).toBe('Catálogos');
    expect(porTestid('tabla-infracciones')?.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(porTestid('tabla-literales')?.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(porTestid('tabla-reglas')?.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(porTestid('procedencia-infraccion-C.02')?.textContent).toContain('Pendiente de verificación');
    expect(porTestid('procedencia-infraccion-C.24')?.textContent).toContain('2026');
    expect(porTestid('procedencia-infraccion-C.24')?.querySelector('[data-testid="hash-valor"]')?.textContent).toBe('aaaaaaaa…aaaaaa');
    expect(porTestid('procedencia-literal-C.24-e')?.textContent).toContain('Pendiente de verificación');
    expect(porTestid('procedencia-literal-C.24-f')?.textContent).toContain('2026');
    expect(porTestid('procedencia-literal-C.24-f')?.querySelector('[data-testid="hash-valor"]')?.textContent).toBe('bbbbbbbb…bbbbbb');
    expect(porTestid('estado-vacio')).toBeNull();
  });

  it('editar no emite red; revisar y publicar mandan UNA rpc con esperado/nuevo exactos y recargan', async () => {
    const { raiz, porTestid, servicio } = await montar();
    expect(servicio.publicarCorpus).not.toHaveBeenCalled();

    const descripcion = porTestid<HTMLInputElement>('descripcion-infraccion-C.02')!;
    descripcion.value = 'Estacionar corregido';
    descripcion.dispatchEvent(new Event('input', { bubbles: true }));
    raiz.querySelector<HTMLButtonElement>('[aria-label="Verificado C.02"]')?.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(servicio.publicarCorpus).not.toHaveBeenCalled();

    const revisar = porTestid<HTMLButtonElement>('btn-revisar-corpus')!;
    revisar.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(porTestid('diff-corpus')).not.toBeNull();
    expect(porTestid('diff-corpus')?.textContent).toContain('Estacionar corregido');

    porTestid<HTMLButtonElement>('btn-publicar-corpus')!.click();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(servicio.publicarCorpus).toHaveBeenCalledTimes(1);
    const cambios = servicio.publicarCorpus.mock.calls[0]?.[0];
    expect(cambios).toEqual([
      {
        op: 'actualizar',
        objeto: 'infraccion',
        codigo: 'C.02',
        esperado: { descripcion: 'Estacionar en sitios prohibidos', fuente_normativa: 'Res. 3027', vigente: true, verificado: false },
        nuevo: { descripcion: 'Estacionar corregido', fuente_normativa: 'Res. 3027', vigente: true, verificado: true },
      },
    ]);
    // La frontera emite EXACTAMENTE las claves del contrato SQL; nunca el camelCase de la pantalla.
    expect(Object.keys((cambios as { esperado: object }[])[0]!.esperado).sort()).toEqual(['descripcion', 'fuente_normativa', 'verificado', 'vigente']);
    expect(porTestid('admin-aviso')?.getAttribute('data-tono')).toBe('success');
    expect(porTestid('admin-aviso')?.textContent).toContain('pub-123');
    expect(servicio.infracciones).toHaveBeenCalledTimes(2);
  });

  it('cancelar no publica y conserva el borrador', async () => {
    const { raiz, porTestid, servicio } = await montar(false);
    const fuente = porTestid<HTMLInputElement>('fuente-infraccion-C.02')!;
    fuente.value = 'Otra fuente';
    fuente.dispatchEvent(new Event('input', { bubbles: true }));
    raiz.querySelector<HTMLButtonElement>('[aria-label="Vigente C.02"]')?.click();
    await new Promise((r) => setTimeout(r, 0));
    porTestid<HTMLButtonElement>('btn-revisar-corpus')!.click();
    await new Promise((r) => setTimeout(r, 0));
    porTestid<HTMLButtonElement>('btn-publicar-corpus')!.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(servicio.publicarCorpus).not.toHaveBeenCalled();
    expect(porTestid<HTMLInputElement>('fuente-infraccion-C.02')?.value).toBe('Otra fuente');
  });

  it('un conflicto 40001 se traduce a ADM-CONFLICTO y conserva el borrador', async () => {
    const servicio = servicioFalso();
    servicio.publicarCorpus.mockRejectedValue({ code: '40001', message: 'corpus_cnt_conflicto_concurrencia: C.02 cambio' });
    const { porTestid } = await montar(true, servicio);
    const descripcion = porTestid<HTMLInputElement>('descripcion-infraccion-C.02')!;
    descripcion.value = 'Otra';
    descripcion.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
    porTestid<HTMLButtonElement>('btn-revisar-corpus')!.click();
    await new Promise((r) => setTimeout(r, 0));
    porTestid<HTMLButtonElement>('btn-publicar-corpus')!.click();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(porTestid('admin-aviso')?.getAttribute('data-tono')).toBe('danger');
    expect(porTestid('admin-aviso')?.textContent).toContain('ADM-CONFLICTO');
    expect(porTestid<HTMLInputElement>('descripcion-infraccion-C.02')?.value).toBe('Otra');
  });

  it('la regla de pico y placa sigue su flujo por fila con actualizarRegla', async () => {
    const { raiz, servicio } = await montar();
    raiz.querySelector<HTMLButtonElement>('[aria-label="Verificada la regla de Medellín lunes"]')?.click();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(servicio.actualizarRegla).toHaveBeenCalledWith('r1', false);
    expect(servicio.publicarCorpus).not.toHaveBeenCalled();
  });

  it('sin filas muestra el estado vacío y con un fallo de carga, el aviso', async () => {
    const { porTestid } = await montar(true, servicioFalso({ infracciones: [], literales: [], reglas: [] }));
    expect(porTestid('estado-vacio')?.textContent).toContain('Sin datos');
    expect(porTestid('tabla-infracciones')).toBeNull();

    const roto = servicioFalso();
    roto.literales.mockRejectedValue({ message: 'Failed to fetch' });
    const conError = await montar(true, roto);
    expect(conError.porTestid('admin-aviso')?.textContent).toContain('ADM-RED');
  });
});
