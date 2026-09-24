import { Dialog } from '@angular/cdk/dialog';
import { TestBed } from '@angular/core/testing';
import corridaInvalida from '@contratos/examples/evaluacion_corrida.v1.invalido.json';
import corridaValida from '@contratos/examples/evaluacion_corrida.v1.valido.json';
import { of } from 'rxjs';
import { vi } from 'vitest';

import { MENSAJE_FALTAN_OBLIGATORIOS } from '../../../compartido/ui/boton.component';
import { IngresoCorridaComponent } from './ingreso-corrida.component';
import { ErrorMetricas, MetricasService, type CorridaResumen } from './metricas.service';

/**
 * E2 — sección Corridas (solo administrador): el archivo se valida en el navegador (esquema y coherencia)
 * antes de cualquier llamada; un archivo inválido nunca llega a la RPC; el registro hace una sola llamada
 * y distingue «ya existía»; retirar exige motivo y confirmación. Diálogo de confirmación falso; sin red.
 */

const ID = 'c0000000-0000-4000-8000-000000000001';
const RETIRADA = 'c0000000-0000-4000-8000-000000000002';

const LISTA: CorridaResumen[] = [
  {
    id: ID,
    ejecutada_en: '2026-09-15T14:00:00Z',
    origen_dato: 'simulado',
    particion: 'test',
    dataset_version: 'ds-2026-09-v1',
    herramienta: 'pixelguard-benchmark',
    herramienta_version: '0.1.0',
    estado: 'completo',
    mvp: true,
    registrada_via: 'backoffice',
    retirada_en: null,
    motivo_retiro: null,
    creado_en: '2026-09-15T14:05:00Z',
  },
  {
    id: RETIRADA,
    ejecutada_en: '2026-09-14T14:00:00Z',
    origen_dato: 'real',
    particion: 'test',
    dataset_version: 'ds-2026-09-v1',
    herramienta: 'pixelguard-benchmark',
    herramienta_version: '0.1.0',
    estado: 'incompleto',
    mvp: false,
    registrada_via: 'worker',
    retirada_en: '2026-09-14T16:00:00Z',
    motivo_retiro: 'Dataset equivocado.',
    creado_en: '2026-09-14T14:05:00Z',
  },
];

type Servicio = Pick<MetricasService, 'corridas' | 'registrarCorrida' | 'retirarCorrida'>;

async function esperarA(condicion: () => boolean, tick: () => void, ms = 3000): Promise<void> {
  const limite = Date.now() + ms;
  tick();
  while (!condicion()) {
    if (Date.now() > limite) throw new Error('Se agotó la espera');
    await new Promise((resolver) => setTimeout(resolver, 5));
    tick();
  }
}

async function montar(parcial: Partial<Servicio> = {}, confirmar = true) {
  const servicio = {
    corridas: vi.fn(async () => LISTA),
    registrarCorrida: vi.fn(async () => ({ id: ID, yaExistia: false })),
    retirarCorrida: vi.fn(async () => undefined),
    ...parcial,
  };
  const dialog = { open: vi.fn(() => ({ closed: of(confirmar) })) };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: MetricasService, useValue: servicio },
      { provide: Dialog, useValue: dialog },
    ],
  });
  const fixture = TestBed.createComponent(IngresoCorridaComponent);
  const raiz = fixture.nativeElement as HTMLElement;
  const tick = () => fixture.detectChanges();
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const todos = (id: string) => [...raiz.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
  const estable = () => esperarA(() => !raiz.querySelector('[data-testid="esqueleto"]') && !/Validando/.test(raiz.textContent ?? ''), tick);
  const cargarArchivo = async (contenido: string, nombre = 'corrida.json', tamano?: number) => {
    const entrada = porTestid('cargar-corrida') as HTMLInputElement;
    const archivo = new File([contenido], nombre, { type: 'application/json' });
    if (tamano !== undefined) Object.defineProperty(archivo, 'size', { value: tamano });
    Object.defineProperty(entrada, 'files', { value: [archivo], configurable: true });
    entrada.dispatchEvent(new Event('change'));
    await estable();
  };
  const registradas: string[] = [];
  const retiradas: string[] = [];
  fixture.componentInstance.registrada.subscribe((id) => registradas.push(id));
  fixture.componentInstance.retirada.subscribe((id) => retiradas.push(id));
  await estable();
  return { fixture, raiz, servicio, dialog, porTestid, todos, estable, tick, cargarArchivo, registradas, retiradas };
}

describe('IngresoCorridaComponent — lista', () => {
  it('lista las corridas con origen etiquetado y solo permite retirar las vigentes', async () => {
    const { porTestid, todos, raiz } = await montar();
    expect(raiz.getAttribute('data-testid')).toBe('seccion-corridas');
    expect(porTestid('tabla-corridas')).not.toBeNull();
    const filas = raiz.querySelectorAll('tbody tr');
    expect(filas).toHaveLength(2);
    expect(porTestid(`fila-corrida-${ID}`)?.querySelector('[data-testid="aviso-simulado"]')).not.toBeNull();
    expect(porTestid(`fila-corrida-${RETIRADA}`)?.textContent).toContain('Dataset equivocado.');
    const botones = todos('retirar-corrida') as HTMLButtonElement[];
    expect(botones.map((b) => b.disabled)).toEqual([false, true]);
    expect(porTestid('formulario-retiro')).toBeNull();
  });

  it('sin corridas muestra el texto vacío y un error de lectura muestra su código', async () => {
    const vacia = await montar({ corridas: vi.fn(async () => []) });
    expect(vacia.porTestid('corridas-vacias')).not.toBeNull();
    TestBed.resetTestingModule();
    const conError = await montar({ corridas: vi.fn(async () => Promise.reject(new ErrorMetricas('MET-ROL', 'Sin permiso.'))) });
    expect(conError.porTestid('error-corridas')?.textContent).toContain('MET-ROL');
  });
});

describe('IngresoCorridaComponent — cargar y registrar', () => {
  it('un archivo que no cumple el esquema lista sus errores y no llama a la base', async () => {
    const { servicio, porTestid, cargarArchivo } = await montar();
    await cargarArchivo(JSON.stringify(corridaInvalida.value));
    const errores = porTestid('errores-corrida');
    expect(errores).not.toBeNull();
    expect(errores?.textContent).toContain('/origen_dato');
    expect(errores?.textContent).toContain('/reporte_id');
    expect(porTestid('vista-previa-corrida')).toBeNull();
    expect(porTestid('btn-registrar-corrida')).toBeNull();
    expect(servicio.registrarCorrida).not.toHaveBeenCalled();
  });

  it('un archivo incoherente (F1 que no sale de sus conteos) o que no es JSON tampoco llega a la base', async () => {
    const { servicio, porTestid, cargarArchivo } = await montar();
    const incoherente = JSON.parse(JSON.stringify(corridaValida.value)) as { resultados: { fraude: { f1: number }[] } };
    incoherente.resultados.fraude[1].f1 = 0.1;
    await cargarArchivo(JSON.stringify(incoherente));
    expect(porTestid('errores-corrida')?.textContent).toContain('/resultados/fraude/1/f1');

    await cargarArchivo('{ esto no es json');
    expect(porTestid('errores-corrida')?.textContent).toContain('MET-ARCHIVO');

    await cargarArchivo('{}', 'grande.json', 300 * 1024);
    expect(porTestid('errores-corrida')?.textContent).toContain('KiB');
    expect(servicio.registrarCorrida).not.toHaveBeenCalled();
  });

  it('un archivo válido muestra la vista previa con el origen destacado y registra con UNA llamada tras confirmar', async () => {
    const { servicio, dialog, porTestid, cargarArchivo, tick, registradas } = await montar();
    await cargarArchivo(JSON.stringify(corridaValida.value));
    const previa = porTestid('vista-previa-corrida');
    expect(previa).not.toBeNull();
    expect(previa?.getAttribute('data-origen')).toBe('simulado');
    expect(previa?.querySelector('[data-testid="aviso-simulado"]')).not.toBeNull();
    expect(previa?.textContent).toContain('ds-2026-09-v1');
    expect(porTestid('errores-corrida')).toBeNull();

    porTestid('btn-registrar-corrida')?.click();
    await esperarA(() => porTestid('aviso-corrida') !== null, tick);
    expect(dialog.open).toHaveBeenCalledTimes(1);
    expect(servicio.registrarCorrida).toHaveBeenCalledTimes(1);
    expect(servicio.registrarCorrida).toHaveBeenCalledWith(corridaValida.value);
    expect(porTestid('aviso-corrida')?.textContent).toContain('Corrida registrada');
    expect(porTestid('aviso-corrida')?.getAttribute('data-tono')).toBe('success');
    expect(porTestid('vista-previa-corrida')).toBeNull();
    expect(registradas).toEqual([ID]);
    expect(servicio.corridas).toHaveBeenCalledTimes(2);
  });

  it('si la RPC devuelve un id que ya existía, lo dice sin fingir un registro nuevo; si cancela, no llama', async () => {
    const existente = await montar({ registrarCorrida: vi.fn(async () => ({ id: ID, yaExistia: true })) });
    await existente.cargarArchivo(JSON.stringify(corridaValida.value));
    existente.porTestid('btn-registrar-corrida')?.click();
    await esperarA(() => existente.porTestid('aviso-corrida') !== null, existente.tick);
    expect(existente.porTestid('aviso-corrida')?.textContent).toContain('ya existía');
    expect(existente.porTestid('aviso-corrida')?.getAttribute('data-tono')).toBe('info');
    expect(existente.registradas).toEqual([ID]);

    TestBed.resetTestingModule();
    const cancelada = await montar({}, false);
    await cancelada.cargarArchivo(JSON.stringify(corridaValida.value));
    cancelada.porTestid('btn-registrar-corrida')?.click();
    await cancelada.estable();
    await new Promise((r) => setTimeout(r, 20));
    expect(cancelada.servicio.registrarCorrida).not.toHaveBeenCalled();
    expect(cancelada.porTestid('vista-previa-corrida')).not.toBeNull();
  });

  it('un rechazo de la base se muestra con su código MET-* y la vista previa se conserva', async () => {
    const { porTestid, cargarArchivo, tick, registradas } = await montar({
      registrarCorrida: vi.fn(async () => Promise.reject(new ErrorMetricas('MET-INCOHERENTE', 'La base rechazó el archivo.'))),
    });
    await cargarArchivo(JSON.stringify(corridaValida.value));
    porTestid('btn-registrar-corrida')?.click();
    await esperarA(() => porTestid('aviso-corrida') !== null, tick);
    expect(porTestid('aviso-corrida')?.textContent).toContain('MET-INCOHERENTE');
    expect(porTestid('aviso-corrida')?.getAttribute('data-tono')).toBe('danger');
    expect(porTestid('vista-previa-corrida')).not.toBeNull();
    expect(registradas).toEqual([]);
  });
});

describe('IngresoCorridaComponent — retirar', () => {
  it('retirar exige motivo: el botón queda deshabilitado hasta escribirlo y la RPC recibe el motivo tras confirmar', async () => {
    const { servicio, dialog, porTestid, todos, estable, tick, retiradas } = await montar();
    (todos('retirar-corrida')[0] as HTMLButtonElement).click();
    await estable();
    expect(porTestid('formulario-retiro')?.textContent).toContain(ID);
    const confirmar = () => porTestid('btn-confirmar-retiro') as HTMLButtonElement;
    expect(confirmar().disabled).toBe(true);
    expect(porTestid('error-motivo')?.textContent).toMatch(/motivo/);

    const motivo = porTestid('motivo-retiro') as HTMLTextAreaElement;
    motivo.value = 'Corrida registrada con el dataset equivocado.';
    motivo.dispatchEvent(new Event('input'));
    await estable();
    expect(confirmar().disabled).toBe(false);
    expect(porTestid('error-motivo')).toBeNull();

    confirmar().click();
    await esperarA(() => porTestid('aviso-corrida') !== null, tick);
    expect(dialog.open).toHaveBeenCalledTimes(1);
    expect(servicio.retirarCorrida).toHaveBeenCalledWith(ID, 'Corrida registrada con el dataset equivocado.');
    expect(porTestid('aviso-corrida')?.textContent).toContain('Corrida retirada');
    expect(porTestid('formulario-retiro')).toBeNull();
    expect(retiradas).toEqual([ID]);
  });

  it('cancelar el retiro cierra el formulario sin llamar; un error de la base se muestra con su código', async () => {
    const { servicio, porTestid, todos, estable, tick } = await montar({ retirarCorrida: vi.fn(async () => Promise.reject(new ErrorMetricas('MET-RETIRADA', 'Ya retirada.'))) });
    (todos('retirar-corrida')[0] as HTMLButtonElement).click();
    await estable();
    porTestid('btn-cancelar-retiro')?.click();
    await estable();
    expect(porTestid('formulario-retiro')).toBeNull();
    expect(servicio.retirarCorrida).not.toHaveBeenCalled();

    (todos('retirar-corrida')[0] as HTMLButtonElement).click();
    await estable();
    const motivo = porTestid('motivo-retiro') as HTMLTextAreaElement;
    motivo.value = 'Motivo válido.';
    motivo.dispatchEvent(new Event('input'));
    await estable();
    (porTestid('btn-confirmar-retiro') as HTMLButtonElement).click();
    await esperarA(() => porTestid('aviso-corrida') !== null, tick);
    expect(porTestid('aviso-corrida')?.textContent).toContain('MET-RETIRADA');
    expect(porTestid('formulario-retiro')).not.toBeNull();
  });

  it('con el panel de retiro recién abierto muestra «Faltan campos obligatorios»', async () => {
    const { porTestid, todos, estable } = await montar();
    (todos('retirar-corrida')[0] as HTMLButtonElement).click();
    await estable();

    expect((porTestid('btn-confirmar-retiro') as HTMLButtonElement).disabled).toBe(true);
    expect(porTestid('btn-confirmar-retiro-motivo')?.textContent).toBe(MENSAJE_FALTAN_OBLIGATORIOS);
  });

  it('un motivo de más de 200 caracteres bloquea sin decir «faltan campos»', async () => {
    const { porTestid, todos, estable } = await montar();
    (todos('retirar-corrida')[0] as HTMLButtonElement).click();
    await estable();
    const motivo = porTestid('motivo-retiro') as HTMLTextAreaElement;
    motivo.value = 'a'.repeat(201);
    motivo.dispatchEvent(new Event('input'));
    await estable();

    expect((porTestid('btn-confirmar-retiro') as HTMLButtonElement).disabled).toBe(true);
    expect(porTestid('error-motivo')?.textContent).toMatch(/200/);
    expect(porTestid('btn-confirmar-retiro-motivo')).toBeNull();
  });

  it('con un motivo válido el botón queda habilitado y sin mensaje', async () => {
    const { porTestid, todos, estable } = await montar();
    (todos('retirar-corrida')[0] as HTMLButtonElement).click();
    await estable();
    const motivo = porTestid('motivo-retiro') as HTMLTextAreaElement;
    motivo.value = 'Motivo de diez';
    motivo.dispatchEvent(new Event('input'));
    await estable();

    expect((porTestid('btn-confirmar-retiro') as HTMLButtonElement).disabled).toBe(false);
    expect(porTestid('btn-confirmar-retiro-motivo')).toBeNull();
  });
});
