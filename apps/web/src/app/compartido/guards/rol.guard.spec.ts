import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, UrlSegment, UrlTree, type PartialMatchRouteSnapshot, type Route } from '@angular/router';
import { vi } from 'vitest';

import { SesionService, type RolUsuario } from '../clientes/sesion.service';
import { rolGuard } from './rol.guard';

interface OpcionesSesion {
  rol: RolUsuario | null;
  conSesion?: boolean;
  anonima?: boolean;
  listo?: () => Promise<void>;
  /** Lo que devuelve `refrescarRol()` (por defecto, el rol actual). */
  rolReleido?: RolUsuario | null;
}

function sesionFalsa({ rol, conSesion = true, anonima = false, listo = () => Promise.resolve(), rolReleido }: OpcionesSesion) {
  const usuario = signal(conSesion ? { anonima } : null);
  const rolSenal = signal(rol);
  const falsa = {
    rol: rolSenal,
    usuario,
    tieneSesion: computed(() => usuario() !== null),
    esAnonimo: computed(() => usuario()?.anonima ?? true),
    listo,
    refrescarRol: vi.fn(async () => {
      if (rolReleido !== undefined) rolSenal.set(rolReleido);
      return rolSenal();
    }),
  };
  TestBed.configureTestingModule({ providers: [{ provide: SesionService, useValue: falsa }] });
  return falsa;
}

async function evaluar(permitidos: RolUsuario[], ruta = 'backoffice'): Promise<boolean | UrlTree> {
  const guard = rolGuard(permitidos);
  const segmentos = ruta.split('/').map((p) => new UrlSegment(p, {}));
  const resultado = await TestBed.runInInjectionContext(() =>
    guard({} as Route, segmentos, {} as PartialMatchRouteSnapshot),
  );
  return resultado as boolean | UrlTree;
}

function esEntrarCon(resultado: boolean | UrlTree, volver: string): void {
  expect(resultado).toBeInstanceOf(UrlTree);
  const arbol = resultado as UrlTree;
  expect(arbol.root.children['primary']?.segments.map((s) => s.path)).toEqual(['entrar']);
  expect(arbol.queryParams['volver']).toBe(volver);
  expect(TestBed.inject(Router).serializeUrl(arbol)).toMatch(/^\/entrar\?volver=/);
}

describe('rolGuard', () => {
  it('deja pasar a validador y administrador con cuenta', async () => {
    sesionFalsa({ rol: 'validador' });
    expect(await evaluar(['validador', 'administrador'])).toBe(true);
  });

  it('sin sesión lleva a /entrar conservando la URL intentada', async () => {
    sesionFalsa({ rol: null, conSesion: false });
    esEntrarCon(await evaluar(['validador', 'administrador'], 'backoffice/abc'), '/backoffice/abc');
  });

  it('una sesión anónima también va a /entrar (aunque tenga rol ciudadano)', async () => {
    sesionFalsa({ rol: 'ciudadano', anonima: true });
    esEntrarCon(await evaluar(['validador', 'administrador']), '/backoffice');
  });

  it('ciudadano con cuenta: no coincide (false) para que la ruta hermana pinte «sin acceso»', async () => {
    sesionFalsa({ rol: 'ciudadano' });
    expect(await evaluar(['validador', 'administrador'])).toBe(false);
  });

  it('cuenta sin rol legible (perfil no leído) tampoco pasa', async () => {
    sesionFalsa({ rol: null });
    expect(await evaluar(['validador'])).toBe(false);
  });

  it('con cuenta real y rol aún nulo, relee perfiles.rol antes de negar (carrera tras entrar)', async () => {
    const falsa = sesionFalsa({ rol: null, rolReleido: 'validador' });
    expect(await evaluar(['validador', 'administrador'])).toBe(true);
    expect(falsa.refrescarRol).toHaveBeenCalledTimes(1);
  });

  it('con rol ya cargado no vuelve a leer perfiles', async () => {
    const falsa = sesionFalsa({ rol: 'administrador' });
    expect(await evaluar(['administrador'])).toBe(true);
    expect(falsa.refrescarRol).not.toHaveBeenCalled();
  });

  it('ruta solo de administrador: el validador no coincide y el administrador sí', async () => {
    sesionFalsa({ rol: 'validador' });
    expect(await evaluar(['administrador'], 'admin')).toBe(false);
    TestBed.resetTestingModule();
    sesionFalsa({ rol: 'administrador' });
    expect(await evaluar(['administrador'], 'admin')).toBe(true);
  });

  it('espera a que la sesión persistida termine de cargar antes de decidir', async () => {
    let resolver!: () => void;
    const falsa = sesionFalsa({ rol: null, listo: () => new Promise<void>((r) => (resolver = r)) });
    const pendiente = evaluar(['administrador']);
    falsa.rol.set('administrador');
    resolver();
    expect(await pendiente).toBe(true);
  });
});
