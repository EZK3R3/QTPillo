import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  MAX_CLIPS_DIA,
  MAX_SESIONES_DIA,
  type AlmacenVigilancia,
  almacenDisponible,
  almacenVigilancia,
  claveClips,
  claveDia,
  claveSesiones,
  leerContadores,
  mensajeLimiteDiario,
  puedeIniciarSesion,
  registrarClips,
  registrarSesion,
} from './limites-vigilancia';

/** Almacén en memoria para probar los contadores sin tocar el navegador. */
function almacenFalso(inicial: Record<string, string> = {}): AlmacenVigilancia {
  const datos = new Map<string, string>(Object.entries(inicial));
  return {
    getItem: (clave) => datos.get(clave) ?? null,
    setItem: (clave, valor) => {
      datos.set(clave, valor);
    },
  };
}

describe('límites diarios de vigilancia', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('usa el día calendario LOCAL, no UTC', () => {
    expect(claveDia(new Date(2026, 9, 1, 23, 59))).toBe('2026-10-01');
    expect(claveDia(new Date(2026, 9, 2, 0, 1))).toBe('2026-10-02');
    expect(claveSesiones('2026-10-01')).toBe('qtpillo.vigilancia.v2.sesiones.2026-10-01');
    expect(claveClips('2026-10-01')).toBe('qtpillo.vigilancia.v2.clips.2026-10-01');
  });

  it('bloquea la cuarta sesión del mismo día y deja la primera del día siguiente', () => {
    const almacen = almacenFalso();
    const dia1 = '2026-10-01';
    expect(puedeIniciarSesion(almacen, dia1)).toBe(true);
    registrarSesion(almacen, dia1);
    registrarSesion(almacen, dia1);
    registrarSesion(almacen, dia1);
    expect(leerContadores(almacen, dia1).sesiones).toBe(MAX_SESIONES_DIA);
    expect(puedeIniciarSesion(almacen, dia1)).toBe(false);
    expect(puedeIniciarSesion(almacen, '2026-10-02')).toBe(true);
  });

  it('acumula los clips del día y registra el tope de 9', () => {
    const almacen = almacenFalso();
    registrarClips(3, almacen, '2026-10-01');
    expect(registrarClips(3, almacen, '2026-10-01')).toBe(6);
    expect(registrarClips(3, almacen, '2026-10-01')).toBe(MAX_CLIPS_DIA);
    expect(leerContadores(almacen, '2026-10-01')).toEqual({ sesiones: 0, clips: 9 });
    // Un día distinto arranca en cero.
    expect(leerContadores(almacen, '2026-10-02')).toEqual({ sesiones: 0, clips: 0 });
  });

  it('tolera valores corruptos como cero', () => {
    const almacen = almacenFalso({ [claveSesiones('2026-10-01')]: 'no-es-un-numero', [claveClips('2026-10-01')]: '-4' });
    expect(leerContadores(almacen, '2026-10-01')).toEqual({ sesiones: 0, clips: 0 });
  });

  it('cae a memoria volátil si el almacenamiento no admite escritura', () => {
    const roto: AlmacenVigilancia = {
      getItem: () => null,
      setItem: () => {
        throw new Error('modo privado');
      },
    };
    expect(almacenDisponible(roto)).toBe(false);
    // `almacenVigilancia` nunca lanza aunque el navegador no dé `localStorage`.
    vi.stubGlobal('localStorage', roto);
    const almacen = almacenVigilancia();
    expect(() => registrarSesion(almacen, '2026-10-01')).not.toThrow();
  });

  it('en el dispositivo queda solo el conteo de hoy: sin sonda y sin contadores de otros días (DA-64)', () => {
    const datos = new Map<string, string>([
      [claveSesiones('2026-09-30'), '3'],
      [claveClips('2026-09-30'), '9'],
      ['qtpillo.vigilancia.sesiones.2026-09-29', '2'],
      ['otra-app.dato', 'x'],
    ]);
    const storage: AlmacenVigilancia = {
      getItem: (clave) => datos.get(clave) ?? null,
      setItem: (clave, valor) => void datos.set(clave, valor),
      removeItem: (clave) => void datos.delete(clave),
      key: (i) => [...datos.keys()][i] ?? null,
      get length() {
        return datos.size;
      },
    };
    expect(almacenDisponible(storage)).toBe(true);
    expect(datos.has('__vigilancia_sonda__')).toBe(false);
    registrarSesion(storage, '2026-10-01');
    expect([...datos.keys()].sort()).toEqual(['otra-app.dato', claveSesiones('2026-10-01')]);
    registrarClips(2, storage, '2026-10-01');
    expect(leerContadores(storage, '2026-10-01')).toEqual({ sesiones: 1, clips: 2 });
    expect(datos.size).toBe(3);
  });

  it('expone el mensaje humano del tope diario', () => {
    expect(mensajeLimiteDiario()).toContain('3 sesiones');
  });

  it('[E1] arma las claves con puntos, sin `:` (DA-64)', () => {
    const fuente = readFileSync('src/app/funcionalidades/captura/vigilancia/limites-vigilancia.ts', 'utf8');
    expect(fuente).not.toMatch(/qtpillo:vigilancia/);
    expect(claveSesiones('2026-10-01')).not.toContain(':');
    expect(claveClips('2026-10-01')).not.toContain(':');
  });

  it('[E1] ignora los contadores legacy con `:` (sin migración)', () => {
    const almacen = almacenFalso({
      'qtpillo:vigilancia:sesiones:2026-10-01': '3',
      'qtpillo:vigilancia:clips:2026-10-01': '9',
    });
    expect(leerContadores(almacen, '2026-10-01')).toEqual({ sesiones: 0, clips: 0 });
    expect(puedeIniciarSesion(almacen, '2026-10-01')).toBe(true);
  });

  it('[E1] desbloquea el cupo ignorando los contadores v1 previos (claves v2)', () => {
    const almacen = almacenFalso({
      'qtpillo.vigilancia.sesiones.2026-10-01': '3',
      'qtpillo.vigilancia.clips.2026-10-01': '9',
    });
    expect(leerContadores(almacen, '2026-10-01')).toEqual({ sesiones: 0, clips: 0 });
    expect(puedeIniciarSesion(almacen, '2026-10-01')).toBe(true);
    // Los contadores nuevos viven en su propia clave.
    registrarSesion(almacen, '2026-10-01');
    expect(almacen.getItem('qtpillo.vigilancia.v2.sesiones.2026-10-01')).toBe('1');
  });
});
