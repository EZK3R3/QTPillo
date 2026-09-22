import { TestBed } from '@angular/core/testing';

import { ALMACEN_RECORDATORIO, RecordatorioPicoPlacaService, type AlmacenRecordatorio } from './recordatorio-pico-placa.service';
import { CLAVE_RECORDATORIO, type RecordatorioDigito } from './recordatorio.logica';

/** S8 (DA-40) — el almacenamiento guarda exactamente 4 claves bajo una sola clave; «Olvidar» la borra; fallo cerrado. */

const VALIDO: RecordatorioDigito = { digito: 7, posicion: 'ultimo', tipo_vehiculo: 'carro', ciudad: '05001' };

function almacenFalso(inicial: Record<string, string> = {}) {
  const datos = new Map(Object.entries(inicial));
  const almacen: AlmacenRecordatorio = {
    getItem: (k) => datos.get(k) ?? null,
    setItem: (k, v) => void datos.set(k, v),
    removeItem: (k) => void datos.delete(k),
  };
  return { almacen, datos };
}

function crear(almacen: AlmacenRecordatorio | null) {
  TestBed.configureTestingModule({ providers: [{ provide: ALMACEN_RECORDATORIO, useValue: almacen }] });
  return TestBed.inject(RecordatorioPicoPlacaService);
}

describe('RecordatorioPicoPlacaService', () => {
  it('sin nada guardado arranca en null; guardar escribe exactamente {digito, posicion, tipo_vehiculo, ciudad}', () => {
    const { almacen, datos } = almacenFalso();
    const servicio = crear(almacen);
    expect(servicio.recordatorio()).toBeNull();
    servicio.guardar({ ...VALIDO, placa: 'ABC127' } as unknown as RecordatorioDigito);
    expect([...datos.keys()]).toEqual([CLAVE_RECORDATORIO]);
    const guardado = JSON.parse(datos.get(CLAVE_RECORDATORIO) ?? '{}') as Record<string, unknown>;
    expect(Object.keys(guardado).sort()).toEqual(['ciudad', 'digito', 'posicion', 'tipo_vehiculo']);
    expect(datos.get(CLAVE_RECORDATORIO)).not.toContain('ABC');
    expect(servicio.recordatorio()).toEqual(VALIDO);
  });

  it('olvidar() borra la clave y el signal', () => {
    const { almacen, datos } = almacenFalso({ [CLAVE_RECORDATORIO]: JSON.stringify(VALIDO) });
    const servicio = crear(almacen);
    expect(servicio.recordatorio()).toEqual(VALIDO);
    servicio.olvidar();
    expect(datos.has(CLAVE_RECORDATORIO)).toBe(false);
    expect(servicio.recordatorio()).toBeNull();
  });

  it('lo guardado inválido (JSON roto o con placa) se descarta y se borra', () => {
    for (const texto of ['{roto', JSON.stringify({ ...VALIDO, placa: 'ABC127' })]) {
      TestBed.resetTestingModule();
      const { almacen, datos } = almacenFalso({ [CLAVE_RECORDATORIO]: texto });
      expect(crear(almacen).recordatorio()).toBeNull();
      expect(datos.has(CLAVE_RECORDATORIO)).toBe(false);
    }
  });

  it('un recordatorio inválido no se guarda', () => {
    const { almacen, datos } = almacenFalso();
    const servicio = crear(almacen);
    servicio.guardar({ ...VALIDO, digito: 12 });
    expect(datos.size).toBe(0);
    expect(servicio.recordatorio()).toBeNull();
  });

  it('sin almacenamiento o con almacenamiento que lanza, funciona en memoria', () => {
    const servicio = crear(null);
    servicio.guardar(VALIDO);
    expect(servicio.recordatorio()).toEqual(VALIDO);
    servicio.olvidar();
    expect(servicio.recordatorio()).toBeNull();

    TestBed.resetTestingModule();
    const lanza: AlmacenRecordatorio = {
      getItem: () => {
        throw new Error('bloqueado');
      },
      setItem: () => {
        throw new Error('cuota');
      },
      removeItem: () => {
        throw new Error('bloqueado');
      },
    };
    const conFallos = crear(lanza);
    expect(conFallos.recordatorio()).toBeNull();
    conFallos.guardar(VALIDO);
    expect(conFallos.recordatorio()).toEqual(VALIDO);
    conFallos.olvidar();
    expect(conFallos.recordatorio()).toBeNull();

    TestBed.resetTestingModule();
    const soloLectura: AlmacenRecordatorio = { getItem: () => '{roto', setItem: () => undefined, removeItem: () => { throw new Error('x'); } };
    expect(crear(soloLectura).recordatorio()).toBeNull();
  });

  it('por defecto usa localStorage del navegador', () => {
    localStorage.removeItem(CLAVE_RECORDATORIO);
    const servicio = TestBed.inject(RecordatorioPicoPlacaService);
    servicio.guardar(VALIDO);
    expect(localStorage.getItem(CLAVE_RECORDATORIO)).toBe('{"digito":7,"posicion":"ultimo","tipo_vehiculo":"carro","ciudad":"05001"}');
    servicio.olvidar();
    expect(localStorage.getItem(CLAVE_RECORDATORIO)).toBeNull();
  });
});
