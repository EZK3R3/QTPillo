import { vi } from 'vitest';

import { AdminService, type InfraccionAdmin, type LiteralAdmin, type ReglaAdmin } from '../servicios/admin.service';
import { AdminCatalogosComponent } from './admin-catalogos.component';
import { dialogoFalso, montarComponente } from './pruebas-admin.fixtures';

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

/** Siete reglas, para ejercitar el máximo visible de 5 y la expansión. */
const REGLAS_SIETE: ReglaAdmin[] = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'].map((_, i) => ({
  id: `r${i + 1}`,
  ciudad: 'Medellín',
  tipoVehiculo: 'particular',
  diaSemana: i + 1,
  posicionDigito: 'ultimo',
  digitos: [i + 1],
  horaInicio: '05:00:00',
  horaFin: '20:00:00',
  vigenteDesde: '2026-01-01',
  vigenteHasta: null,
  verificado: i % 2 === 0,
}));

/** Siete literales del mismo código, para ejercitar el máximo visible de 5 y la expansión. */
const LITERALES_SIETE: LiteralAdmin[] = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((literal) => ({
  codigo_infraccion: 'C.24',
  literal,
  descripcion: `Descripción ${literal}`,
  vigente: true,
  verificado: false,
  fuente_normativa: 'Ley 769/2002 art. 94',
  verificado_por: null,
  verificado_en: null,
  verificacion_huella: null,
}));

function servicioFalso(datos = { infracciones: INFRACCIONES, literales: LITERALES, reglas: REGLAS }) {
  return {
    infracciones: vi.fn(async () => datos.infracciones),
    literales: vi.fn(async () => datos.literales),
    reglas: vi.fn(async () => datos.reglas),
    publicarCorpus: vi.fn(async (_cambios: readonly unknown[]) => 'pub-123'),
    actualizarRegla: vi.fn(async () => undefined),
  };
}

/** Cada afirmación tras un clic espera a su condición (diff, confirmación, RPC, aviso, recarga), nunca a un turno de reloj. */
async function montar(confirma = true, servicio = servicioFalso()) {
  const dialogo = dialogoFalso(confirma);
  const montaje = await montarComponente(AdminCatalogosComponent, [dialogo.proveedor, { provide: AdminService, useValue: servicio }]);
  const cambiar = async (id: string, valor: string) => {
    const campo = montaje.porTestid<HTMLInputElement>(id)!;
    campo.value = valor;
    campo.dispatchEvent(new Event('input', { bubbles: true }));
    await montaje.refrescar();
  };
  const alternar = async (etiqueta: string) => {
    const boton = montaje.raiz.querySelector<HTMLButtonElement>(`[aria-label="${etiqueta}"]`);
    if (!boton) throw new Error(`sin conmutador ${etiqueta}`);
    boton.click();
    await montaje.refrescar();
  };
  /** Revisar es síncrono pero el diff se pinta en el siguiente ciclo: se espera a verlo. */
  const revisar = async () => {
    await montaje.pulsar('btn-revisar-corpus');
    await montaje.esperarA(() => montaje.porTestid('diff-corpus') !== null, 'el diff del corpus');
  };
  return { ...montaje, servicio, dialogo, cambiar, alternar, revisar };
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
    const { porTestid, pulsar, esperarA, servicio, dialogo, cambiar, alternar, revisar } = await montar();
    expect(servicio.publicarCorpus).not.toHaveBeenCalled();

    await cambiar('descripcion-infraccion-C.02', 'Estacionar corregido');
    await alternar('Verificado C.02');
    expect(servicio.publicarCorpus).not.toHaveBeenCalled();
    expect(dialogo.aperturas()).toBe(0);

    await revisar();
    expect(porTestid('diff-corpus')?.textContent).toContain('Estacionar corregido');

    await pulsar('btn-publicar-corpus');
    await esperarA(() => servicio.publicarCorpus.mock.calls.length > 0, 'la RPC publicar_corpus_cnt');
    await esperarA(() => porTestid('admin-aviso') !== null && servicio.infracciones.mock.calls.length === 2 && porTestid('tabla-infracciones') !== null, 'el aviso y la recarga');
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
    const { porTestid, pulsar, esperarA, refrescar, servicio, dialogo, cambiar, alternar, revisar } = await montar(false);
    await cambiar('fuente-infraccion-C.02', 'Otra fuente');
    await alternar('Vigente C.02');
    await revisar();
    await pulsar('btn-publicar-corpus');
    // «Cancelar no publica» solo prueba algo si la confirmación llegó a abrirse y se canceló.
    await esperarA(() => dialogo.aperturas() === 1, 'la confirmación');
    await refrescar();
    expect(servicio.publicarCorpus).not.toHaveBeenCalled();
    expect(porTestid('admin-aviso')).toBeNull();
    expect(porTestid<HTMLInputElement>('fuente-infraccion-C.02')?.value).toBe('Otra fuente');
  });

  it('un conflicto 40001 se traduce a ADM-CONFLICTO y conserva el borrador', async () => {
    const servicio = servicioFalso();
    servicio.publicarCorpus.mockRejectedValue({ code: '40001', message: 'corpus_cnt_conflicto_concurrencia: C.02 cambio' });
    const { porTestid, pulsar, esperarA, cambiar, revisar } = await montar(true, servicio);
    await cambiar('descripcion-infraccion-C.02', 'Otra');
    await revisar();
    await pulsar('btn-publicar-corpus');
    await esperarA(() => porTestid('admin-aviso') !== null, 'el aviso del conflicto');
    expect(servicio.publicarCorpus).toHaveBeenCalledTimes(1);
    expect(porTestid('admin-aviso')?.getAttribute('data-tono')).toBe('danger');
    expect(porTestid('admin-aviso')?.textContent).toContain('ADM-CONFLICTO');
    expect(porTestid<HTMLInputElement>('descripcion-infraccion-C.02')?.value).toBe('Otra');
  });

  it('la regla de pico y placa sigue su flujo por fila con actualizarRegla', async () => {
    const { porTestid, esperarA, servicio, alternar } = await montar();
    await alternar('Verificada la regla de Medellín lunes');
    await esperarA(() => servicio.actualizarRegla.mock.calls.length > 0, 'la actualización de la regla');
    await esperarA(() => porTestid('admin-aviso') !== null && servicio.reglas.mock.calls.length === 2 && porTestid('tabla-reglas') !== null, 'el aviso y la recarga');
    expect(servicio.actualizarRegla).toHaveBeenCalledTimes(1);
    expect(servicio.actualizarRegla).toHaveBeenCalledWith('r1', false);
    expect(servicio.publicarCorpus).not.toHaveBeenCalled();
  });

  it('abre con 5 literales y un control que declara el total', async () => {
    const { porTestid } = await montar(true, servicioFalso({ infracciones: INFRACCIONES, literales: LITERALES_SIETE, reglas: REGLAS }));
    expect(porTestid('tabla-literales')?.querySelectorAll('tbody tr')).toHaveLength(5);
    expect(porTestid<HTMLButtonElement>('btn-expandir-literales')?.textContent).toContain('Mostrar todos (7)');
  });

  it('expandir alcanza los 7 y conserva la edición; comprimir vuelve a 5', async () => {
    const { porTestid, pulsar, cambiar } = await montar(true, servicioFalso({ infracciones: INFRACCIONES, literales: LITERALES_SIETE, reglas: REGLAS }));
    await cambiar('descripcion-literal-C.24-a', 'Editado A');
    await pulsar('btn-expandir-literales');
    expect(porTestid('tabla-literales')?.querySelectorAll('tbody tr')).toHaveLength(7);
    expect(porTestid<HTMLInputElement>('descripcion-literal-C.24-a')?.value).toBe('Editado A');
    expect(porTestid<HTMLButtonElement>('btn-expandir-literales')?.textContent).toContain('Mostrar menos');
    await pulsar('btn-expandir-literales');
    expect(porTestid('tabla-literales')?.querySelectorAll('tbody tr')).toHaveLength(5);
    expect(porTestid<HTMLInputElement>('descripcion-literal-C.24-a')?.value).toBe('Editado A');
  });

  it('Revisar incluye la edición de un literal que quedó fuera del bloque visible', async () => {
    const { porTestid, pulsar, cambiar, revisar } = await montar(true, servicioFalso({ infracciones: INFRACCIONES, literales: LITERALES_SIETE, reglas: REGLAS }));
    await pulsar('btn-expandir-literales');
    await cambiar('descripcion-literal-C.24-g', 'Editado G');
    await pulsar('btn-expandir-literales');
    expect(porTestid('tabla-literales')?.querySelectorAll('tbody tr')).toHaveLength(5);
    await revisar();
    expect(porTestid('diff-corpus')?.textContent).toContain('Editado G');
  });

  it('con 5 literales o menos no ofrece el control de expansión', async () => {
    const { porTestid } = await montar();
    expect(porTestid('btn-expandir-literales')).toBeNull();
  });

  it('abre con 5 reglas de pico y placa y un control que declara el total', async () => {
    const { porTestid } = await montar(true, servicioFalso({ infracciones: INFRACCIONES, literales: LITERALES, reglas: REGLAS_SIETE }));
    expect(porTestid('tabla-reglas')?.querySelectorAll('tbody tr')).toHaveLength(5);
    expect(porTestid<HTMLButtonElement>('btn-expandir-reglas')?.textContent).toContain('Mostrar todos (7)');
  });

  it('expandir alcanza las 7 reglas y comprimir vuelve a 5', async () => {
    const { porTestid, pulsar } = await montar(true, servicioFalso({ infracciones: INFRACCIONES, literales: LITERALES, reglas: REGLAS_SIETE }));
    await pulsar('btn-expandir-reglas');
    expect(porTestid('tabla-reglas')?.querySelectorAll('tbody tr')).toHaveLength(7);
    expect(porTestid<HTMLButtonElement>('btn-expandir-reglas')?.textContent).toContain('Mostrar menos');
    await pulsar('btn-expandir-reglas');
    expect(porTestid('tabla-reglas')?.querySelectorAll('tbody tr')).toHaveLength(5);
    expect(porTestid<HTMLButtonElement>('btn-expandir-reglas')?.textContent).toContain('Mostrar todos (7)');
  });

  it('con 5 reglas o menos no ofrece el control de expansión', async () => {
    const { porTestid } = await montar();
    expect(porTestid('btn-expandir-reglas')).toBeNull();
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
