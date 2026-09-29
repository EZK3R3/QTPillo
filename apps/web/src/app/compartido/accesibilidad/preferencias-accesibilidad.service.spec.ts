import { ApplicationInitStatus } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { PUERTO_MEDICION, type EventoUso } from '../medicion/puerto-medicion';
import { CLAVE_ACCESIBILIDAD, PREFERENCIAS_POR_DEFECTO } from './accesibilidad.logica';
import { PreferenciasAccesibilidadService } from './preferencias-accesibilidad.service';
import { proveedoresAccesibilidad } from './proveedores-accesibilidad';

const ATRIBUTOS = ['data-texto', 'data-contraste', 'data-espaciado', 'data-enlaces', 'data-movimiento', 'data-lectura-facil'];
const raiz = () => document.documentElement;
const guardadas = () => localStorage.getItem(CLAVE_ACCESIBILIDAD);

/** `matchMedia` falso con los dos estilos de oyente (EventTarget y el antiguo de Safari < 14). */
function consultaFalsa(inicial: boolean, legado = false) {
  const oyentes = new Set<(e: { matches: boolean }) => void>();
  const consulta = {
    matches: inicial,
    ...(legado
      ? { addListener: (f: (e: { matches: boolean }) => void) => oyentes.add(f), removeListener: (f: (e: { matches: boolean }) => void) => oyentes.delete(f) }
      : {
          addEventListener: (_t: string, f: (e: { matches: boolean }) => void) => oyentes.add(f),
          removeEventListener: (_t: string, f: (e: { matches: boolean }) => void) => oyentes.delete(f),
        }),
  };
  return { consulta, oyentes, emitir: (matches: boolean) => oyentes.forEach((f) => f({ matches })) };
}

describe('PreferenciasAccesibilidadService', () => {
  let eventos: EventoUso[];

  function crear(): PreferenciasAccesibilidadService {
    TestBed.configureTestingModule({
      providers: [{ provide: PUERTO_MEDICION, useValue: { registrar: (e: EventoUso) => eventos.push(e) } }],
    });
    return TestBed.inject(PreferenciasAccesibilidadService);
  }

  beforeEach(() => {
    eventos = [];
    localStorage.clear();
    for (const a of ATRIBUTOS) raiz().removeAttribute(a);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
    for (const a of ATRIBUTOS) raiz().removeAttribute(a);
  });

  it('sin nada guardado no pone ningún atributo: el DOM es el de siempre', () => {
    const servicio = crear();
    expect(servicio.preferencias()).toEqual(PREFERENCIAS_POR_DEFECTO);
    expect(ATRIBUTOS.some((a) => raiz().hasAttribute(a))).toBe(false);
    expect(servicio.movimientoReducido()).toBe(false);
  });

  it('al crearse aplica lo guardado; lo inválido queda por defecto (fallo cerrado)', () => {
    localStorage.setItem(CLAVE_ACCESIBILIDAD, JSON.stringify({ esquema: 1, texto: 'grande', contraste: 'alto', enlaces: 'rojo' }));
    const servicio = crear();
    expect(servicio.preferencias()).toEqual({ ...PREFERENCIAS_POR_DEFECTO, texto: 'grande', contraste: 'alto' });
    expect(raiz().getAttribute('data-texto')).toBe('grande');
    expect(raiz().getAttribute('data-contraste')).toBe('alto');
    expect(raiz().hasAttribute('data-enlaces')).toBe(false);
  });

  it('actualizar aplica, guarda y mide cada preferencia que se activa; desactivar no se mide', () => {
    const servicio = crear();
    servicio.actualizar({ texto: 'maximo', lectura_facil: true });
    expect(raiz().getAttribute('data-texto')).toBe('maximo');
    expect(raiz().getAttribute('data-lectura-facil')).toBe('si');
    expect(JSON.parse(guardadas()!)).toEqual({ ...PREFERENCIAS_POR_DEFECTO, texto: 'maximo', lectura_facil: true });
    expect(eventos).toEqual([
      { tipo: 'accesibilidad', preferencia: 'texto_maximo' },
      { tipo: 'accesibilidad', preferencia: 'lectura_facil' },
    ]);

    servicio.actualizar({ lectura_facil: false, voz: { velocidad: 0.75 } });
    expect(raiz().hasAttribute('data-lectura-facil')).toBe(false);
    expect(eventos).toHaveLength(2);
    expect(servicio.preferencias().voz).toEqual({ velocidad: 0.75, motor: 'automatica', leer_seleccion: false });

    // La voz parcial se mezcla; activar la lectura de la selección se mide como lector_voz.
    servicio.actualizar({ voz: { leer_seleccion: true } });
    expect(servicio.preferencias().voz).toEqual({ velocidad: 0.75, motor: 'automatica', leer_seleccion: true });
    expect(eventos.at(-1)).toEqual({ tipo: 'accesibilidad', preferencia: 'lector_voz' });
    expect(JSON.parse(guardadas()!).voz).toEqual({ velocidad: 0.75, motor: 'automatica', leer_seleccion: true });
  });

  it('un cambio sin efecto (mismo valor o no admitido) no guarda ni mide', () => {
    const servicio = crear();
    const guardar = vi.spyOn(Storage.prototype, 'setItem');
    servicio.actualizar({ texto: 'normal' });
    servicio.actualizar({ contraste: 'enorme' as never });
    expect(guardar).not.toHaveBeenCalled();
    expect(eventos).toEqual([]);
  });

  it('volver a todo por defecto borra la clave; restablecer también y quita los atributos sin medir', () => {
    const servicio = crear();
    servicio.actualizar({ contraste: 'alto' });
    servicio.actualizar({ contraste: 'normal' });
    expect(guardadas()).toBeNull();

    servicio.actualizar({ espaciado: 'amplio', movimiento: 'reducido', enlaces: 'subrayados' });
    expect(servicio.movimientoReducido()).toBe(true);
    eventos = [];
    servicio.restablecer();
    expect(servicio.preferencias()).toEqual(PREFERENCIAS_POR_DEFECTO);
    expect(guardadas()).toBeNull();
    expect(ATRIBUTOS.some((a) => raiz().hasAttribute(a))).toBe(false);
    expect(eventos).toEqual([]);
  });

  it('un cambio en otra pestaña (evento storage) se aplica sin medirse; otra clave se ignora; clear() restablece', () => {
    const servicio = crear();
    localStorage.setItem(CLAVE_ACCESIBILIDAD, JSON.stringify({ ...PREFERENCIAS_POR_DEFECTO, contraste: 'alto' }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'qtpillo.tema' }));
    expect(raiz().hasAttribute('data-contraste')).toBe(false);

    window.dispatchEvent(new StorageEvent('storage', { key: CLAVE_ACCESIBILIDAD }));
    expect(servicio.preferencias().contraste).toBe('alto');
    expect(raiz().getAttribute('data-contraste')).toBe('alto');
    expect(eventos).toEqual([]);

    // El mismo valor otra vez no cambia nada.
    window.dispatchEvent(new StorageEvent('storage', { key: CLAVE_ACCESIBILIDAD }));
    expect(servicio.preferencias().contraste).toBe('alto');

    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    expect(servicio.preferencias()).toEqual(PREFERENCIAS_POR_DEFECTO);
    expect(raiz().hasAttribute('data-contraste')).toBe(false);

    TestBed.resetTestingModule();
    localStorage.setItem(CLAVE_ACCESIBILIDAD, JSON.stringify({ ...PREFERENCIAS_POR_DEFECTO, texto: 'grande' }));
    window.dispatchEvent(new StorageEvent('storage', { key: CLAVE_ACCESIBILIDAD }));
    expect(raiz().hasAttribute('data-texto')).toBe(false);
  });

  it('sin almacenamiento (modo privado) arranca por defecto y los cambios viven en memoria', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('bloqueado', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('bloqueado', 'SecurityError');
    });
    const servicio = crear();
    expect(servicio.preferencias()).toEqual(PREFERENCIAS_POR_DEFECTO);
    servicio.actualizar({ contraste: 'alto' });
    expect(servicio.preferencias().contraste).toBe('alto');
    expect(raiz().getAttribute('data-contraste')).toBe('alto');
  });

  it('movimientoReducido sigue a prefers-reduced-motion en vivo (EventTarget) y deja de escuchar al destruirse', () => {
    const { consulta, oyentes, emitir } = consultaFalsa(true);
    vi.stubGlobal('matchMedia', vi.fn(() => consulta));
    const servicio = crear();
    expect(servicio.movimientoReducido()).toBe(true);
    emitir(false);
    expect(servicio.movimientoReducido()).toBe(false);
    servicio.actualizar({ movimiento: 'reducido' });
    expect(servicio.movimientoReducido()).toBe(true);
    TestBed.resetTestingModule();
    expect(oyentes.size).toBe(0);
  });

  it('movimientoReducido también escucha con addListener (Safari < 14)', () => {
    const { consulta, oyentes, emitir } = consultaFalsa(false, true);
    vi.stubGlobal('matchMedia', vi.fn(() => consulta));
    const servicio = crear();
    expect(oyentes.size).toBe(1);
    emitir(true);
    expect(servicio.movimientoReducido()).toBe(true);
    TestBed.resetTestingModule();
    expect(oyentes.size).toBe(0);
  });
});

describe('proveedoresAccesibilidad (contrato I3)', () => {
  afterEach(() => {
    localStorage.clear();
    for (const a of ATRIBUTOS) raiz().removeAttribute(a);
  });

  it('el inicializador aplica los data-* guardados antes de que termine el arranque, sin crear el servicio', async () => {
    localStorage.setItem(CLAVE_ACCESIBILIDAD, JSON.stringify({ ...PREFERENCIAS_POR_DEFECTO, contraste: 'alto', texto: 'muy_grande' }));
    TestBed.configureTestingModule({ providers: [...proveedoresAccesibilidad()] });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    expect(raiz().getAttribute('data-contraste')).toBe('alto');
    expect(raiz().getAttribute('data-texto')).toBe('muy_grande');
  });

  it('el inicializador sigue los cambios de otra pestaña y deja de escuchar al destruirse la aplicación', async () => {
    TestBed.configureTestingModule({ providers: [...proveedoresAccesibilidad()] });
    await TestBed.inject(ApplicationInitStatus).donePromise;
    localStorage.setItem(CLAVE_ACCESIBILIDAD, JSON.stringify({ ...PREFERENCIAS_POR_DEFECTO, lectura_facil: true }));
    window.dispatchEvent(new StorageEvent('storage', { key: CLAVE_ACCESIBILIDAD }));
    expect(raiz().getAttribute('data-lectura-facil')).toBe('si');
    TestBed.resetTestingModule();
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    expect(raiz().getAttribute('data-lectura-facil')).toBe('si');
  });
});
