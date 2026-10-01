import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import {
  CLAVE_VISTA_EXPEDIENTE,
  VistaExpedienteService,
  leerPreferenciaVista,
  serializarPreferenciaVista,
} from './vista-expediente.service';

/** RA-01: Simplificada salvo una preferencia válida `{ esquema: 1, modo }`; la lectura falla cerrada. */

describe('leerPreferenciaVista', () => {
  it('acepta exactamente { esquema: 1, modo } con un modo conocido', () => {
    expect(leerPreferenciaVista('{"esquema":1,"modo":"detallada"}')).toBe('detallada');
    expect(leerPreferenciaVista('{"modo":"simplificada","esquema":1}')).toBe('simplificada');
    expect(leerPreferenciaVista(serializarPreferenciaVista('detallada'))).toBe('detallada');
  });

  it.each([
    ['ausente', null],
    ['texto plano', 'detallada'],
    ['JSON roto', '{"esquema":1,'],
    ['arreglo', '["detallada"]'],
    ['null', 'null'],
    ['otro esquema', '{"esquema":2,"modo":"detallada"}'],
    ['esquema como texto', '{"esquema":"1","modo":"detallada"}'],
    ['modo desconocido', '{"esquema":1,"modo":"completa"}'],
    ['clave de más', '{"esquema":1,"modo":"detallada","x":1}'],
    ['falta el modo', '{"esquema":1}'],
  ])('falla cerrada: %s → null', (_caso, texto) => {
    expect(leerPreferenciaVista(texto)).toBeNull();
  });
});

describe('VistaExpedienteService', () => {
  beforeEach(() => localStorage.removeItem(CLAVE_VISTA_EXPEDIENTE));
  afterEach(() => {
    localStorage.removeItem(CLAVE_VISTA_EXPEDIENTE);
    vi.restoreAllMocks();
  });

  const crear = () => {
    TestBed.resetTestingModule();
    return TestBed.inject(VistaExpedienteService);
  };

  it('sin preferencia abre en Simplificada', () => {
    expect(crear().modo()).toBe('simplificada');
  });

  it('con preferencia válida abre en esa vista', () => {
    localStorage.setItem(CLAVE_VISTA_EXPEDIENTE, '{"esquema":1,"modo":"detallada"}');
    expect(crear().modo()).toBe('detallada');
  });

  it('una preferencia con otra forma se ignora y se borra', () => {
    localStorage.setItem(CLAVE_VISTA_EXPEDIENTE, '{"esquema":1,"modo":"detallada","placa":"ABC123"}');
    expect(crear().modo()).toBe('simplificada');
    expect(localStorage.getItem(CLAVE_VISTA_EXPEDIENTE)).toBeNull();
  });

  it('cambiar y alternar guardan { esquema: 1, modo }', () => {
    const servicio = crear();
    servicio.cambiar('detallada');
    expect(servicio.modo()).toBe('detallada');
    expect(JSON.parse(localStorage.getItem(CLAVE_VISTA_EXPEDIENTE) ?? 'null')).toEqual({ esquema: 1, modo: 'detallada' });
    expect(servicio.alternar()).toBe('simplificada');
    expect(JSON.parse(localStorage.getItem(CLAVE_VISTA_EXPEDIENTE) ?? 'null')).toEqual({ esquema: 1, modo: 'simplificada' });
    servicio.cambiar('otra' as never);
    expect(servicio.modo()).toBe('simplificada');
  });

  it('sin almacenamiento (modo privado) la vista cambia igual y nada falla', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('bloqueado');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('bloqueado');
    });
    const servicio = crear();
    expect(servicio.modo()).toBe('simplificada');
    servicio.cambiar('detallada');
    expect(servicio.modo()).toBe('detallada');
  });
});
