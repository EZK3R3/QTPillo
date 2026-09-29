import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ClaveApiService } from './clave-api.service';

const CLAVE = `qtp_${'a1b2c3d4'.repeat(8)}`;

function servicio(): ClaveApiService {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [ClaveApiService] });
  return TestBed.inject(ClaveApiService);
}

/** El builder corre Vitest sin aislar: el jsdom (y su almacenamiento) se comparte con las demás specs del worker. */
function vaciarAlmacenamiento(): void {
  localStorage.clear();
  sessionStorage.clear();
}

describe('ClaveApiService', () => {
  beforeEach(vaciarAlmacenamiento);
  afterEach(vaciarAlmacenamiento);

  it('nace vacío, recorta espacios y solo enseña la clave enmascarada', () => {
    const claves = servicio();
    expect(claves.hayClave()).toBe(false);
    expect(claves.enmascarada()).toBe('');
    claves.establecer(`  ${CLAVE}  `);
    expect(claves.valor()).toBe(CLAVE);
    expect(claves.hayClave()).toBe(true);
    expect(claves.valida()).toBe(true);
    expect(claves.enmascarada()).not.toBe(CLAVE);
    expect(claves.enmascarada()).toContain('…');
  });

  it('marca como inválida una clave con otra forma, sin impedir usarla (la barrera es el servidor)', () => {
    const claves = servicio();
    claves.establecer('no-es-una-api-key');
    expect(claves.hayClave()).toBe(true);
    expect(claves.valida()).toBe(false);
  });

  it('guarda aparte la clave restringida y las olvida las dos a la vez', () => {
    const claves = servicio();
    claves.establecer(CLAVE);
    claves.establecerRestringida(`qtp_${'b'.repeat(64)}`);
    expect(claves.valorRestringida()).toContain('qtp_');
    expect(claves.enmascaradaRestringida()).toContain('…');
    claves.limpiar();
    expect(claves.valor()).toBe('');
    expect(claves.valorRestringida()).toBe('');
    expect(claves.hayClave()).toBe(false);
  });

  it('nunca toca el almacenamiento del navegador', () => {
    const claves = servicio();
    claves.establecer(CLAVE);
    expect(Object.keys(localStorage)).toHaveLength(0);
    expect(Object.keys(sessionStorage)).toHaveLength(0);
  });
});
