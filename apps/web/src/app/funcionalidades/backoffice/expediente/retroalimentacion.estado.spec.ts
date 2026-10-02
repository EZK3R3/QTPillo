import { LiveAnnouncer } from '@angular/cdk/a11y';
import { TestBed } from '@angular/core/testing';
import type { Item } from '@contratos/generated/ts/retroalimentacion_expediente.v1';
import type { RetroalimentacionSolicitudV1 } from '@contratos/generated/ts/retroalimentacion_solicitud.v1';
import { vi } from 'vitest';

import { RetroalimentacionService } from '../servicios/retroalimentacion.service';
import { RetroalimentacionEstado } from './retroalimentacion.estado';
import { borradorInicial, type ObjetivoRetro } from './retroalimentacion.logica';

/**
 * Estado de la retroalimentación de un expediente: leer al abrir no escribe; registrar solo por acción explícita, con
 * `reemplaza_id` de la vigente propia, estados guardando/guardado/error con su RET-* y recarga ante RET-DESACTUALIZADA.
 */

const REPORTE = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';
const VEHICULO = '0b6f8e1a-3c2d-4e5f-8a9b-1c2d3e4f5a6b';
const PLACA: ObjetivoRetro = { campo: 'placa', objetivo_tipo: 'vehiculo', objetivo_id: VEHICULO, objetivo_clave: null, objetivo_evidencia_id: null };

const item = (cambio: Partial<Item> = {}): Item => ({
  id: '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
  campo: 'placa',
  objetivo_tipo: 'vehiculo',
  objetivo_id: VEHICULO,
  objetivo_clave: null,
  objetivo_evidencia_id: null,
  fuente: 'ocr',
  veredicto: 'correcto',
  valor_sistema: null,
  valor_corregido: null,
  placa_distancia: null,
  placa_forma_valida: null,
  comentario: null,
  es_propia: true,
  vigente: true,
  reemplaza_id: null,
  creado_en: '2026-10-01T14:00:00Z',
  anonimizada: false,
  ...cambio,
});

function montar(opciones: { disponible?: boolean; items?: Item[]; listar?: () => Promise<unknown>; registrar?: (s: RetroalimentacionSolicitudV1) => Promise<Item> } = {}) {
  const servicio = {
    disponible: opciones.disponible ?? true,
    listar: vi.fn<(reporteId: string) => Promise<unknown>>(opciones.listar ?? (async () => ({ version: 1, reporte_id: REPORTE, generado_en: '2026-10-01T14:05:00Z', items: opciones.items ?? [] }))),
    registrar: vi.fn<(s: RetroalimentacionSolicitudV1) => Promise<Item>>(opciones.registrar ?? (async (s: RetroalimentacionSolicitudV1) => item({ id: 'nuevo', veredicto: s.veredicto, reemplaza_id: s.reemplaza_id }))),
  };
  const anunciador = { announce: vi.fn(async () => undefined) };
  TestBed.configureTestingModule({
    providers: [RetroalimentacionEstado, { provide: RetroalimentacionService, useValue: servicio }, { provide: LiveAnnouncer, useValue: anunciador }],
  });
  return { estado: TestBed.inject(RetroalimentacionEstado), servicio, anunciador };
}

describe('RetroalimentacionEstado', () => {
  it('cargar solo lee la lista; habilita opinar en un reporte ajeno', async () => {
    const { estado, servicio } = montar({ items: [item()] });
    expect(estado.habilitada()).toBe(false);
    await estado.cargar(REPORTE, false);
    expect(servicio.listar).toHaveBeenCalledWith(REPORTE);
    expect(servicio.registrar).not.toHaveBeenCalled();
    expect(estado.items()).toHaveLength(1);
    expect(estado.habilitada()).toBe(true);
    expect(estado.propio()).toBe(false);
    expect(estado.propiaDe(PLACA)?.veredicto).toBe('correcto');
  });

  it('en un reporte propio lee, pero no habilita opinar ni registra', async () => {
    const { estado, servicio } = montar();
    await estado.cargar(REPORTE, true);
    expect(estado.propio()).toBe(true);
    expect(estado.habilitada()).toBe(false);
    expect(await estado.registrar(PLACA, borradorInicial('correcto'))).toBe(false);
    expect(servicio.registrar).not.toHaveBeenCalled();
  });

  it('sin la función en el entorno no llama a nada', async () => {
    const { estado, servicio } = montar({ disponible: false });
    await estado.cargar(REPORTE, false);
    expect(servicio.listar).not.toHaveBeenCalled();
    expect(estado.habilitada()).toBe(false);
    expect(await estado.registrar(PLACA, borradorInicial('correcto'))).toBe(false);
  });

  it('un error de lectura queda con su código y no habilita opinar', async () => {
    const { estado } = montar({ listar: async () => Promise.reject(new TypeError('Failed to fetch')) });
    await estado.cargar(REPORTE, false);
    expect(estado.errorCarga()?.codigo).toBe('RET-RED');
    expect(estado.habilitada()).toBe(false);
  });

  it('registrar reemplaza la vigente propia, marca la anterior y anuncia «guardada»', async () => {
    const anterior = item({ id: 'anterior' });
    const { estado, servicio, anunciador } = montar({ items: [anterior] });
    await estado.cargar(REPORTE, false);
    const promesa = estado.registrar(PLACA, { ...borradorInicial('incorrecto'), placa: 'abc12d' });
    expect(estado.estadoDe(PLACA)?.estado).toBe('guardando');
    expect(await promesa).toBe(true);
    const solicitud = servicio.registrar.mock.calls[0]?.[0] as RetroalimentacionSolicitudV1;
    expect(solicitud).toMatchObject({ reporte_id: REPORTE, campo: 'placa', reemplaza_id: 'anterior', valor_corregido: { placa: 'ABC12D' } });
    expect(estado.estadoDe(PLACA)).toEqual({ estado: 'guardado', codigo: null, mensaje: 'Guardado' });
    expect(estado.items()?.map((i) => [i.id, i.vigente])).toEqual([
      ['anterior', false],
      ['nuevo', true],
    ]);
    expect(estado.propiaDe(PLACA)?.id).toBe('nuevo');
    expect(anunciador.announce).toHaveBeenCalledWith('Retroalimentación guardada', 'polite');
  });

  it('un error queda en el objetivo con su RET-*; RET-DESACTUALIZADA vuelve a leer la lista', async () => {
    let lecturas = 0;
    const { estado, servicio } = montar({
      listar: async () => ({ version: 1, reporte_id: REPORTE, generado_en: 'x', items: lecturas++ ? [item({ id: 'otra-pestana' })] : [] }),
      registrar: async () => Promise.reject({ code: 'P0001', message: 'retroalimentacion_desactualizada: hay una vigente' }),
    });
    await estado.cargar(REPORTE, false);
    expect(await estado.registrar(PLACA, borradorInicial('correcto'))).toBe(false);
    expect(estado.estadoDe(PLACA)).toMatchObject({ estado: 'error', codigo: 'RET-DESACTUALIZADA' });
    expect(servicio.listar).toHaveBeenCalledTimes(2);
    expect(estado.items()?.map((i) => i.id)).toEqual(['otra-pestana']);

    servicio.registrar.mockImplementationOnce(async () => Promise.reject({ code: 'P0001', message: 'retroalimentacion_limite: 120' }));
    servicio.listar.mockImplementationOnce(async () => Promise.reject(new Error('caída')));
    expect(await estado.registrar(PLACA, borradorInicial('correcto'))).toBe(false);
    expect(estado.estadoDe(PLACA)?.codigo).toBe('RET-LIMITE');
    expect(servicio.listar).toHaveBeenCalledTimes(2);
  });

  it('si la recarga tras RET-DESACTUALIZADA falla, conserva la lista anterior', async () => {
    let lecturas = 0;
    const { estado } = montar({
      listar: async () => (lecturas++ ? Promise.reject(new Error('caída')) : { version: 1, reporte_id: REPORTE, generado_en: 'x', items: [item()] }),
      registrar: async () => Promise.reject({ code: 'P0001', message: 'retroalimentacion_desactualizada: hay una vigente' }),
    });
    await estado.cargar(REPORTE, false);
    await estado.registrar(PLACA, borradorInicial('correcto'));
    expect(estado.items()).toHaveLength(1);
  });

  it('una lectura vieja no pisa la del expediente siguiente', async () => {
    let liberar: (v: unknown) => void = () => undefined;
    const lenta = new Promise((r) => (liberar = r));
    const { estado, servicio } = montar();
    servicio.listar.mockImplementationOnce(() => lenta);
    const primera = estado.cargar('viejo', false);
    await estado.cargar(REPORTE, false);
    liberar({ version: 1, reporte_id: 'viejo', generado_en: 'x', items: [item()] });
    await primera;
    expect(estado.items()).toEqual([]);
    expect(estado.codigoSugerido()).toBeNull();
  });
});
