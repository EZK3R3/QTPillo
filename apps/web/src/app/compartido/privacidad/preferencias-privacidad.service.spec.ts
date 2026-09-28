import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { PreferenciasPrivacidadService } from './preferencias-privacidad.service';
import { CLAVE_PRIVACIDAD, VERSION_POLITICA_PRIVACIDAD } from './privacidad.logica';

const GUARDADA = (cambio: Record<string, unknown> = {}) =>
  JSON.stringify({ esquema: 1, version_politica: VERSION_POLITICA_PRIVACIDAD, decidido_en: '2026-09-27T20:15:30.000Z', medicion: true, ...cambio });

function crear(): PreferenciasPrivacidadService {
  TestBed.configureTestingModule({});
  return TestBed.inject(PreferenciasPrivacidadService);
}

describe('PreferenciasPrivacidadService (I1)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, 'globalPrivacyControl');
  });

  it('sin decisión: pendiente y la medición apagada', () => {
    const servicio = crear();
    expect(servicio.pendiente()).toBe(true);
    expect(servicio.medicionPermitida()).toBe(false);
    expect(servicio.decision()).toBeNull();
    expect(servicio.gpc).toBe(false);
  });

  it('«Permitir medición anónima» guarda el esquema 1 con versión y fecha, y enciende la medición', () => {
    vi.useFakeTimers({ now: new Date('2026-09-27T20:15:30Z'), toFake: ['Date'] });
    try {
      const servicio = crear();
      servicio.decidir(true);
      expect(JSON.parse(localStorage.getItem(CLAVE_PRIVACIDAD)!)).toEqual({
        esquema: 1,
        version_politica: VERSION_POLITICA_PRIVACIDAD,
        decidido_en: '2026-09-27T20:15:30.000Z',
        medicion: true,
      });
      expect(servicio.pendiente()).toBe(false);
      expect(servicio.medicionPermitida()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('«Solo lo necesario» guarda la decisión y deja la medición apagada; se puede revocar un permiso', () => {
    const servicio = crear();
    servicio.decidir(true);
    servicio.decidir(false);
    expect(JSON.parse(localStorage.getItem(CLAVE_PRIVACIDAD)!).medicion).toBe(false);
    expect(servicio.pendiente()).toBe(false);
    expect(servicio.medicionPermitida()).toBe(false);
  });

  it('borrar olvida la decisión y la franja vuelve a preguntar', () => {
    const servicio = crear();
    servicio.decidir(false);
    servicio.borrar();
    expect(localStorage.getItem(CLAVE_PRIVACIDAD)).toBeNull();
    expect(servicio.pendiente()).toBe(true);
  });

  it('lee la decisión guardada al arrancar', () => {
    localStorage.setItem(CLAVE_PRIVACIDAD, GUARDADA());
    const servicio = crear();
    expect(servicio.pendiente()).toBe(false);
    expect(servicio.medicionPermitida()).toBe(true);
    expect(servicio.decision()?.decidido_en).toBe('2026-09-27T20:15:30.000Z');
  });

  it('fallo cerrado: un valor con otra forma se borra y cuenta como sin decidir', () => {
    localStorage.setItem(CLAVE_PRIVACIDAD, JSON.stringify({ medicion: true }));
    const servicio = crear();
    expect(localStorage.getItem(CLAVE_PRIVACIDAD)).toBeNull();
    expect(servicio.pendiente()).toBe(true);
    expect(servicio.medicionPermitida()).toBe(false);
  });

  it('un permiso dado con otra versión de la política vuelve a preguntarse (sin borrarlo)', () => {
    localStorage.setItem(CLAVE_PRIVACIDAD, GUARDADA({ version_politica: '0.9' }));
    const servicio = crear();
    expect(servicio.pendiente()).toBe(true);
    expect(servicio.medicionPermitida()).toBe(false);
    expect(localStorage.getItem(CLAVE_PRIVACIDAD)).not.toBeNull();
  });

  it('con Global Privacy Control no pregunta y la medición queda apagada aunque estuviera permitida', () => {
    Object.defineProperty(navigator, 'globalPrivacyControl', { value: true, configurable: true });
    localStorage.setItem(CLAVE_PRIVACIDAD, GUARDADA());
    const servicio = crear();
    expect(servicio.gpc).toBe(true);
    expect(servicio.pendiente()).toBe(false);
    expect(servicio.medicionPermitida()).toBe(false);
    servicio.decidir(true);
    expect(servicio.medicionPermitida()).toBe(false);
  });

  it('una decisión tomada en otra pestaña se aplica sin recargar; otras claves no la tocan', () => {
    const servicio = crear();
    localStorage.setItem(CLAVE_PRIVACIDAD, GUARDADA({ medicion: false }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'qtpillo.tema', newValue: 'oscuro' }));
    expect(servicio.pendiente()).toBe(true);
    window.dispatchEvent(new StorageEvent('storage', { key: CLAVE_PRIVACIDAD }));
    expect(servicio.pendiente()).toBe(false);
    expect(servicio.medicionPermitida()).toBe(false);
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    expect(servicio.pendiente()).toBe(true);
  });

  it('al destruirse deja de escuchar la otra pestaña', () => {
    const quitar = vi.spyOn(window, 'removeEventListener');
    crear();
    TestBed.resetTestingModule();
    expect(quitar).toHaveBeenCalledWith('storage', expect.any(Function));
  });

  it('sin almacenamiento disponible la decisión vale para esta visita', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('bloqueado', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('bloqueado', 'SecurityError');
    });
    const servicio = crear();
    expect(servicio.pendiente()).toBe(true);
    servicio.decidir(true);
    expect(servicio.pendiente()).toBe(false);
    expect(servicio.medicionPermitida()).toBe(true);
  });
});
