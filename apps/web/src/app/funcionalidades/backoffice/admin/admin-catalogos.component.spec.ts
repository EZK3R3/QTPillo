import { vi } from 'vitest';

import { AdminService, type CiudadOpcion, type InfraccionAdmin, type LiteralAdmin, type ReglaAdmin } from '../servicios/admin.service';
import { AdminCatalogosComponent } from './admin-catalogos.component';
import { dialogoFalso, montarComponente } from './pruebas-admin.fixtures';

const ADMIN_UID = '51000000-0000-4000-8000-000000000001';

const INFRACCIONES: InfraccionAdmin[] = [
  { codigo: 'C.02', descripcion: 'Estacionar en sitios prohibidos', categoria: 'C', vigente: true, verificado: false, aplica: true, fuente_normativa: 'Res. 3027', verificado_por: null, verificado_en: null, verificacion_huella: null },
  {
    codigo: 'C.24',
    descripcion: 'Conducir motocicleta sin casco',
    categoria: 'C',
    vigente: true,
    verificado: true,
    aplica: true,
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
    aplica: true,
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
    aplica: true,
    fuente_normativa: 'Ley 769/2002 art. 94',
    verificado_por: ADMIN_UID,
    verificado_en: '2026-09-19T12:30:00Z',
    verificacion_huella: 'b'.repeat(64),
  },
];
const REGLAS: ReglaAdmin[] = [
  { id: 'r1', ciudadId: '05001', ciudad: 'Medellín', tipoVehiculo: 'particular', diaSemana: 1, posicionDigito: 'ultimo', digitos: [6, 9], horaInicio: '05:00:00', horaFin: '20:00:00', vigenteDesde: '2026-01-01', vigenteHasta: null, verificado: true, aplica: true },
];

/** Siete reglas, para ejercitar el máximo visible de 5 y la expansión. */
const REGLAS_SIETE: ReglaAdmin[] = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'].map((_, i) => ({
  id: `r${i + 1}`,
  ciudadId: '05001',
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
  aplica: true,
}));

/** Siete literales del mismo código, para ejercitar el máximo visible de 5 y la expansión. */
const LITERALES_SIETE: LiteralAdmin[] = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((literal) => ({
  codigo_infraccion: 'C.24',
  literal,
  descripcion: `Descripción ${literal}`,
  vigente: true,
  verificado: false,
  aplica: true,
  fuente_normativa: 'Ley 769/2002 art. 94',
  verificado_por: null,
  verificado_en: null,
  verificacion_huella: null,
}));

const CIUDADES: CiudadOpcion[] = [
  { codigoDane: '05001', nombre: 'Medellín' },
  { codigoDane: '11001', nombre: 'Bogotá' },
];

interface DatosFalsos {
  infracciones: InfraccionAdmin[];
  literales: LiteralAdmin[];
  reglas: ReglaAdmin[];
  ciudades: CiudadOpcion[];
}

function servicioFalso(datos: Partial<DatosFalsos> = {}) {
  return {
    infracciones: vi.fn(async () => datos.infracciones ?? INFRACCIONES),
    literales: vi.fn(async () => datos.literales ?? LITERALES),
    reglas: vi.fn(async () => datos.reglas ?? REGLAS),
    ciudades: vi.fn(async () => datos.ciudades ?? CIUDADES),
    publicarCorpus: vi.fn(async (_cambios: readonly unknown[]) => 'pub-123'),
    actualizarRegla: vi.fn(async () => undefined),
    crearRegla: vi.fn(async (_input: unknown) => 'regla-nueva'),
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
  const elegir = async (id: string, valor: string) => {
    const campo = montaje.porTestid<HTMLSelectElement>(id)!;
    campo.value = valor;
    campo.dispatchEvent(new Event('change', { bubbles: true }));
    await montaje.refrescar();
  };
  /** Completa el formulario de alta con datos válidos; cada campo se puede sustituir por uno inválido. */
  const completarAlta = async (
    datos: Partial<{ ciudad: string; tipo: string; dia: string; digitos: string; posicion: string; inicio: string; fin: string; desde: string; hasta: string; fuente: string; exenciones: string }> = {},
  ) => {
    await elegir('alta-regla-ciudad', datos.ciudad ?? '05001');
    await elegir('alta-regla-tipo', datos.tipo ?? 'carro');
    await elegir('alta-regla-dia', datos.dia ?? '1');
    await cambiar('alta-regla-digitos', datos.digitos ?? '6, 9');
    await elegir('alta-regla-posicion', datos.posicion ?? 'ultimo');
    await cambiar('alta-regla-hora-inicio', datos.inicio ?? '05:00');
    await cambiar('alta-regla-hora-fin', datos.fin ?? '20:00');
    await cambiar('alta-regla-desde', datos.desde ?? '2027-01-05');
    if (datos.hasta !== undefined) await cambiar('alta-regla-hasta', datos.hasta);
    await cambiar('alta-regla-fuente', datos.fuente ?? 'Decreto 1234 de 2026');
    if (datos.exenciones !== undefined) await cambiar('alta-regla-exenciones', datos.exenciones);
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
  return { ...montaje, servicio, dialogo, cambiar, elegir, completarAlta, alternar, revisar };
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
        esperado: { descripcion: 'Estacionar en sitios prohibidos', fuente_normativa: 'Res. 3027', vigente: true, verificado: false, aplica: true },
        nuevo: { descripcion: 'Estacionar corregido', fuente_normativa: 'Res. 3027', vigente: true, verificado: true, aplica: true },
      },
    ]);
    // La frontera emite EXACTAMENTE las claves del contrato SQL; nunca el camelCase de la pantalla.
    expect(Object.keys((cambios as { esperado: object }[])[0]!.esperado).sort()).toEqual(['aplica', 'descripcion', 'fuente_normativa', 'verificado', 'vigente']);
    expect(porTestid('admin-aviso')?.getAttribute('data-tono')).toBe('success');
    expect(porTestid('admin-aviso')?.textContent).toContain('pub-123');
    expect(servicio.infracciones).toHaveBeenCalledTimes(2);
  });

  it('«Aplica» es independiente: alternarlo en una fila verificada no toca vigencia ni verificación', async () => {
    const { porTestid, pulsar, esperarA, servicio, alternar, revisar } = await montar();
    await alternar('Aplica C.24');
    await revisar();
    expect(porTestid('diff-corpus')?.textContent).toContain('aplica');

    await pulsar('btn-publicar-corpus');
    await esperarA(() => servicio.publicarCorpus.mock.calls.length > 0, 'la RPC publicar_corpus_cnt');
    const cambios = servicio.publicarCorpus.mock.calls[0]?.[0] as { codigo: string; esperado: object; nuevo: object }[];
    expect(cambios).toHaveLength(1);
    expect(cambios[0]!.codigo).toBe('C.24');
    expect(cambios[0]!.esperado).toEqual({ descripcion: 'Conducir motocicleta sin casco', fuente_normativa: 'Ley 769/2002 art. 94', vigente: true, verificado: true, aplica: true });
    expect(cambios[0]!.nuevo).toEqual({ descripcion: 'Conducir motocicleta sin casco', fuente_normativa: 'Ley 769/2002 art. 94', vigente: true, verificado: true, aplica: false });
  });

  it('alternar «Aplica» y deshacerlo deja el corpus sin cambios publicables', async () => {
    const { porTestid, pulsar, esperarA, servicio, alternar } = await montar();
    await alternar('Aplica C.02');
    await alternar('Aplica C.02');
    await pulsar('btn-revisar-corpus');
    await esperarA(() => porTestid('diff-sin-cambios') !== null, 'el aviso sin cambios');
    expect(servicio.publicarCorpus).not.toHaveBeenCalled();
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
    expect(servicio.actualizarRegla).toHaveBeenCalledWith('r1', { verificado: false });
    expect(servicio.publicarCorpus).not.toHaveBeenCalled();
  });

  it('«Aplica» escribe solo su campo y conserva verificado y fechas', async () => {
    const { porTestid, esperarA, servicio, alternar } = await montar();
    const aplica = porTestid<HTMLButtonElement>('aplica-regla-r1');
    expect(aplica?.getAttribute('aria-checked')).toBe('true');
    expect(aplica?.textContent?.trim()).toBe('Sí');

    await alternar('Aplica regla de Medellín lunes');
    await esperarA(() => servicio.actualizarRegla.mock.calls.length > 0, 'la actualización de aplicabilidad');
    await esperarA(() => porTestid('admin-aviso') !== null && servicio.reglas.mock.calls.length === 2, 'el aviso y la recarga');
    expect(servicio.actualizarRegla).toHaveBeenCalledTimes(1);
    expect(servicio.actualizarRegla).toHaveBeenCalledWith('r1', { aplica: false });
    expect(porTestid('admin-aviso')?.getAttribute('data-tono')).toBe('success');
  });

  it('alternar aplicabilidad y verificación son ejes independientes', async () => {
    const { esperarA, servicio, alternar } = await montar();
    await alternar('Aplica regla de Medellín lunes');
    await esperarA(() => servicio.actualizarRegla.mock.calls.length === 1, 'la primera escritura');
    await alternar('Verificada la regla de Medellín lunes');
    await esperarA(() => servicio.actualizarRegla.mock.calls.length === 2, 'la segunda escritura');
    expect(servicio.actualizarRegla.mock.calls).toEqual([
      ['r1', { aplica: false }],
      ['r1', { verificado: false }],
    ]);
  });

  it('un fallo al guardar la aplicabilidad conserva el último estado confirmado, avisa y permite reintentar', async () => {
    const servicio = servicioFalso();
    servicio.actualizarRegla.mockRejectedValueOnce({ code: '42501', message: 'new row violates row-level security policy for table "reglas_pico_placa"' });
    const { porTestid, esperarA, alternar } = await montar(true, servicio);

    await alternar('Aplica regla de Medellín lunes');
    await esperarA(() => porTestid('admin-aviso') !== null, 'el aviso del fallo');
    expect(porTestid('admin-aviso')?.getAttribute('data-tono')).toBe('danger');
    expect(porTestid('admin-aviso')?.textContent).toContain('ADM-ROL');
    // La recarga tras el fallo repinta el último estado confirmado (sigue «Sí»), no el valor no guardado.
    await esperarA(() => porTestid('aplica-regla-r1')?.getAttribute('aria-checked') === 'true', 'el estado confirmado');
    expect(porTestid<HTMLButtonElement>('aplica-regla-r1')?.textContent?.trim()).toBe('Sí');

    // Reintento con éxito: la persona puede volver a intentarlo.
    servicio.actualizarRegla.mockResolvedValue(undefined);
    await alternar('Aplica regla de Medellín lunes');
    await esperarA(() => servicio.actualizarRegla.mock.calls.length === 2, 'el reintento');
    expect(servicio.actualizarRegla).toHaveBeenLastCalledWith('r1', { aplica: false });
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

  describe('alta de reglas', () => {
    it('el formulario de alta inicia con los valores por defecto del CA', async () => {
      const { porTestid } = await montar();
      expect(porTestid<HTMLSelectElement>('alta-regla-ciudad')?.value).toBe('');
      expect(porTestid<HTMLSelectElement>('alta-regla-tipo')?.value).toBe('');
      expect(porTestid<HTMLSelectElement>('alta-regla-dia')?.value).toBe('1');
      expect(porTestid<HTMLInputElement>('alta-regla-digitos')?.value).toBe('');
      expect(porTestid<HTMLInputElement>('alta-regla-hora-inicio')?.value).toBe('05:00');
      expect(porTestid<HTMLInputElement>('alta-regla-hora-fin')?.value).toBe('20:00');
      expect(porTestid<HTMLInputElement>('alta-regla-exenciones')?.value).toBe('');
      expect(porTestid<HTMLInputElement>('alta-regla-no-habiles')?.checked).toBe(false);
    });

    it('registra una regla completa, nace no verificada y la recarga muestra la nueva fila', async () => {
      const servicio = servicioFalso();
      const { porTestid, pulsar, esperarA, dialogo, completarAlta } = await montar(true, servicio);
      // La segunda lectura (tras el alta) ya incluye la regla recién creada, sin verificar.
      servicio.reglas.mockResolvedValueOnce([
        ...REGLAS,
        {
          id: 'r-nueva',
          ciudadId: '05001',
          ciudad: 'Medellín',
          tipoVehiculo: 'carro',
          diaSemana: 1,
          posicionDigito: 'ultimo',
          digitos: [6, 9],
          horaInicio: '05:00:00',
          horaFin: '20:00:00',
          vigenteDesde: '2027-01-05',
          vigenteHasta: null,
          verificado: false,
          aplica: true,
        },
      ]);
      await completarAlta();
      await pulsar('btn-registrar-regla');
      await esperarA(() => servicio.crearRegla.mock.calls.length > 0, 'la creación de la regla');
      await esperarA(
        () => porTestid('admin-aviso') !== null && servicio.reglas.mock.calls.length === 2 && porTestid('tabla-reglas') !== null,
        'el aviso y la recarga',
      );
      expect(dialogo.aperturas()).toBe(1);
      expect(servicio.crearRegla).toHaveBeenCalledTimes(1);
      expect(servicio.crearRegla).toHaveBeenCalledWith(
        expect.objectContaining({
          ciudad_id: '05001',
          tipo_vehiculo: 'carro',
          dia_semana: 1,
          digitos: [6, 9],
          vigente_desde: '2027-01-05',
          vigente_hasta: null,
          aplica_dias_no_habiles: false,
          exenciones: [],
          verificado: false,
          aplica: true,
        }),
      );
      expect(porTestid('admin-aviso')?.getAttribute('data-tono')).toBe('success');
      expect(porTestid('errores-regla')).toBeNull();
      expect(porTestid('tabla-reglas')?.querySelectorAll('tbody tr')).toHaveLength(2);
      const conmutadores = [...(porTestid('tabla-reglas')?.querySelectorAll('button[role="switch"]') ?? [])];
      expect(conmutadores.some((b) => b.getAttribute('aria-checked') === 'false')).toBe(true);
    });

    it('un horario cuyo fin no es posterior al inicio se rechaza, no abre confirmación y conserva los datos', async () => {
      const { porTestid, pulsar, servicio, dialogo, completarAlta } = await montar(true);
      await completarAlta({ inicio: '20:00', fin: '05:00' });
      await pulsar('btn-registrar-regla');
      expect(porTestid('errores-regla')?.textContent).toContain('posterior');
      expect(servicio.crearRegla).not.toHaveBeenCalled();
      expect(dialogo.aperturas()).toBe(0);
      expect(porTestid<HTMLSelectElement>('alta-regla-ciudad')?.value).toBe('05001');
      expect(porTestid<HTMLInputElement>('alta-regla-fuente')?.value).toBe('Decreto 1234 de 2026');
    });

    it('dígitos fuera de 0–9 se rechazan y conservan el texto ingresado', async () => {
      const { porTestid, pulsar, servicio, dialogo, completarAlta } = await montar(true);
      await completarAlta({ digitos: '10, 2' });
      await pulsar('btn-registrar-regla');
      expect(porTestid('errores-regla')?.textContent).toContain('dígito');
      expect(servicio.crearRegla).not.toHaveBeenCalled();
      expect(dialogo.aperturas()).toBe(0);
      expect(porTestid<HTMLInputElement>('alta-regla-digitos')?.value).toBe('10, 2');
    });

    it('la fuente normativa vacía se rechaza y conserva el resto del borrador', async () => {
      const { porTestid, pulsar, servicio, completarAlta } = await montar(true);
      await completarAlta({ fuente: '   ' });
      await pulsar('btn-registrar-regla');
      expect(porTestid('errores-regla')).not.toBeNull();
      expect(servicio.crearRegla).not.toHaveBeenCalled();
      expect(porTestid<HTMLSelectElement>('alta-regla-ciudad')?.value).toBe('05001');
    });

    it('una fecha hasta anterior a la desde se rechaza y conserva los datos', async () => {
      const { porTestid, pulsar, servicio, completarAlta } = await montar(true);
      await completarAlta({ desde: '2027-01-05', hasta: '2026-01-01' });
      await pulsar('btn-registrar-regla');
      expect(porTestid('errores-regla')?.textContent).toContain('posterior');
      expect(servicio.crearRegla).not.toHaveBeenCalled();
      expect(porTestid<HTMLInputElement>('alta-regla-desde')?.value).toBe('2027-01-05');
    });

    it('una regla duplicada de la lista visible se rechaza sin abrir confirmación', async () => {
      const existente: ReglaAdmin = {
        id: 'r-carro',
        ciudadId: '05001',
        ciudad: 'Medellín',
        tipoVehiculo: 'carro',
        diaSemana: 1,
        posicionDigito: 'ultimo',
        digitos: [6],
        horaInicio: '05:00:00',
        horaFin: '20:00:00',
        vigenteDesde: '2027-01-05',
        vigenteHasta: null,
        verificado: true,
        aplica: true,
      };
      const { porTestid, pulsar, servicio, dialogo, completarAlta } = await montar(true, servicioFalso({ reglas: [existente] }));
      await completarAlta({ tipo: 'carro', dia: '1', desde: '2027-01-05' });
      await pulsar('btn-registrar-regla');
      expect(porTestid('errores-regla')?.textContent).toContain('Ya existe');
      expect(servicio.crearRegla).not.toHaveBeenCalled();
      expect(dialogo.aperturas()).toBe(0);
    });

    it('si la base rechaza el duplicado (23505) muestra ADM-NOMBRE y conserva los datos', async () => {
      const servicio = servicioFalso();
      servicio.crearRegla.mockRejectedValue({ code: '23505', message: 'duplicate key value violates unique constraint "reglas_pp_uq"' });
      const { porTestid, pulsar, esperarA, completarAlta } = await montar(true, servicio);
      await completarAlta();
      await pulsar('btn-registrar-regla');
      await esperarA(() => porTestid('admin-aviso') !== null, 'el aviso del rechazo');
      expect(porTestid('admin-aviso')?.getAttribute('data-tono')).toBe('danger');
      expect(porTestid('admin-aviso')?.textContent).toContain('ADM-NOMBRE');
      expect(porTestid<HTMLInputElement>('alta-regla-fuente')?.value).toBe('Decreto 1234 de 2026');
      expect(porTestid<HTMLSelectElement>('alta-regla-ciudad')?.value).toBe('05001');
    });

    it('un fallo de red muestra ADM-RED sin informar éxito, conserva los datos y no recarga', async () => {
      const servicio = servicioFalso();
      servicio.crearRegla.mockRejectedValue({ message: 'Failed to fetch' });
      const { porTestid, pulsar, esperarA, completarAlta } = await montar(true, servicio);
      await completarAlta();
      await pulsar('btn-registrar-regla');
      await esperarA(() => porTestid('admin-aviso') !== null, 'el aviso de red');
      expect(porTestid('admin-aviso')?.getAttribute('data-tono')).toBe('danger');
      expect(porTestid('admin-aviso')?.textContent).toContain('ADM-RED');
      expect(porTestid<HTMLInputElement>('alta-regla-digitos')?.value).toBe('6, 9');
      expect(servicio.reglas.mock.calls.length).toBe(1);
    });

    it('cancelar la confirmación conserva el borrador y no escribe', async () => {
      const { porTestid, pulsar, esperarA, servicio, dialogo, completarAlta } = await montar(false);
      await completarAlta();
      await pulsar('btn-registrar-regla');
      await esperarA(() => dialogo.aperturas() === 1, 'la confirmación del alta');
      expect(servicio.crearRegla).not.toHaveBeenCalled();
      expect(porTestid('admin-aviso')).toBeNull();
      expect(porTestid<HTMLInputElement>('alta-regla-fuente')?.value).toBe('Decreto 1234 de 2026');
      expect(porTestid<HTMLSelectElement>('alta-regla-ciudad')?.value).toBe('05001');
    });
  });
});
