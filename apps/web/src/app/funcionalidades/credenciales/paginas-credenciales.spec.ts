import { Location } from '@angular/common';
import { Component, inject, signal, viewChild, type ElementRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthRetryableFetchError } from '@supabase/supabase-js';
import { vi } from 'vitest';

import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { MENSAJES_ERROR, MENSAJE_ENLACE_INCOMPLETO, type UsuarioAbierto } from './credenciales.logica';
import {
  CONTAR_REPORTES_PROPIOS,
  ESTADO_NAVEGACION,
  avisoOtraCuentaAbierta,
  consumirEnlaceCorreo,
  crearCierreCuentaAbierta,
  enfocarTituloDelPaso,
  protegerCuenta,
} from './paginas-credenciales';

/**
 * DA-76 — apoyo de las páginas: el enlace del correo sale de la URL antes de pintar, conteo de reportes, foco por paso,
 * estado de navegación en memoria, protección de una cuenta recién confirmada, cierre de la cuenta abierta por un enlace
 * y aviso de otra cuenta abierta.
 */

const HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c';

describe('consumirEnlaceCorreo (E1.3, E17.3)', () => {
  afterEach(() => history.replaceState(null, '', '/'));

  it('lee el token del fragmento y deja la URL solo con la ruta, conservando el estado del historial', () => {
    history.replaceState({ navigationId: 7 }, '', `/restablecer-contrasena#token_hash=${HASH}&type=recovery`);
    const lectura = consumirEnlaceCorreo(document, ['recovery']);
    expect(lectura).toEqual({ valido: true, tokenHash: HASH, tipo: 'recovery' });
    expect(location.hash).toBe('');
    expect(location.pathname).toBe('/restablecer-contrasena');
    expect(location.href).not.toContain(HASH);
    expect(history.state).toEqual({ navigationId: 7 });
  });

  it('un tipo ajeno a la página es ACC-ENLACE y el fragmento se borra igual', () => {
    history.replaceState(null, '', `/confirmar-correo#token_hash=${HASH}&type=recovery`);
    expect(consumirEnlaceCorreo(document, ['email', 'email_change', 'invite'])).toEqual({
      valido: false,
      error: { codigo: 'ACC-ENLACE', mensaje: MENSAJE_ENLACE_INCOMPLETO },
    });
    expect(location.href).not.toContain(HASH);
  });

  it('un token en la consulta no se acepta y tampoco se queda en el historial', () => {
    history.replaceState(null, '', `/confirmar-correo?token_hash=${HASH}&type=email`);
    expect(consumirEnlaceCorreo(document, ['email']).valido).toBe(false);
    expect(location.search).toBe('');
    expect(location.pathname).toBe('/confirmar-correo');
    expect(location.href).not.toContain(HASH);
  });

  it('sin fragmento ni consulta no escribe en el historial', () => {
    history.replaceState(null, '', '/confirmar-correo');
    const escribir = vi.spyOn(history, 'replaceState');
    expect(consumirEnlaceCorreo(document, ['email']).valido).toBe(false);
    expect(escribir).not.toHaveBeenCalled();
    escribir.mockRestore();
  });

  it('un documento sin ventana no tiene enlace que leer', () => {
    const suelto = document.implementation.createHTMLDocument('sin ventana');
    expect(consumirEnlaceCorreo(suelto, ['recovery']).valido).toBe(false);
  });
});

describe('CONTAR_REPORTES_PROPIOS (AC-04)', () => {
  function contadorCon(respuesta: () => Promise<unknown>) {
    const select = vi.fn(respuesta);
    const from = vi.fn(() => ({ select }));
    TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { cliente: { from } } }] });
    return { contar: TestBed.inject(CONTAR_REPORTES_PROPIOS), from, select };
  }

  it('cuenta los reportes propios de v_mis_reportes sin traer filas', async () => {
    const { contar, from, select } = contadorCon(async () => ({ count: 3, error: null }));
    expect(await contar()).toBe(3);
    expect(from).toHaveBeenCalledWith('v_mis_reportes');
    expect(select).toHaveBeenCalledWith('reporte_id', { count: 'exact', head: true });
  });

  it('sin conteo es 0; un error de PostgREST o una excepción es null (sin cifras en el aviso)', async () => {
    expect(await contadorCon(async () => ({ count: null, error: null })).contar()).toBe(0);
    TestBed.resetTestingModule();
    expect(await contadorCon(async () => ({ count: null, error: { code: 'PGRST301' } })).contar()).toBeNull();
    TestBed.resetTestingModule();
    expect(
      await contadorCon(async () => {
        throw new TypeError('Failed to fetch');
      }).contar(),
    ).toBeNull();
  });
});

@Component({
  template: `
    @switch (paso()) {
      @case ('uno') {
        <h2 #titulo tabindex="-1">Uno</h2>
      }
      @case ('dos') {
        <h2 #titulo tabindex="-1">Dos</h2>
      }
      @default {
        <p>Paso sin título</p>
      }
    }
  `,
})
class PasosComponent {
  readonly paso = signal('uno');
  private readonly titulo = viewChild<ElementRef<HTMLElement>>('titulo');

  constructor() {
    enfocarTituloDelPaso(this.paso, this.titulo);
  }
}

describe('enfocarTituloDelPaso (AC-14)', () => {
  it('el paso inicial no toma el foco; cada cambio lo lleva al título del paso nuevo', async () => {
    const fixture = TestBed.createComponent(PasosComponent);
    const pasar = async (paso: string) => {
      fixture.componentInstance.paso.set(paso);
      fixture.detectChanges();
      await fixture.whenStable();
    };
    // Título enfocado ahora mismo, o null si el foco no está en un <h2>.
    const tituloEnfocado = () => (document.activeElement?.tagName === 'H2' ? document.activeElement.textContent : null);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(tituloEnfocado()).toBeNull();

    await pasar('dos');
    expect(tituloEnfocado()).toBe('Dos');

    await pasar('uno');
    expect(tituloEnfocado()).toBe('Uno');

    // Un paso sin título no enfoca nada; al volver a uno con título, sí.
    await pasar('tres');
    expect(tituloEnfocado()).toBeNull();
    await pasar('dos');
    expect(tituloEnfocado()).toBe('Dos');
  });
});

/** Lee el estado de navegación en su constructor, como `/recuperar-contrasena`. */
@Component({ template: '' })
class SondaEstadoComponent {
  readonly estado = inject(ESTADO_NAVEGACION)();
}

describe('ESTADO_NAVEGACION (estado en memoria, nunca en la URL)', () => {
  const CORREO = 'persona.protege@example.com';

  it('lee el estado de la navegación en curso y lo retira del historial, con la misma URL y las claves del router', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'recuperar-contrasena', component: SondaEstadoComponent }])] });
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);
    const location = TestBed.inject(Location);
    await router.navigateByUrl('/recuperar-contrasena?volver=%2Fmis-reportes', { state: { motivo: 'proteger', correo: CORREO } });
    harness.detectChanges();
    const sonda = harness.routeDebugElement?.componentInstance as SondaEstadoComponent;
    expect(sonda.estado).toEqual({ motivo: 'proteger', correo: CORREO });
    const estado = location.getState() as Record<string, unknown>;
    expect(estado).not.toHaveProperty('correo');
    expect(estado).not.toHaveProperty('motivo');
    expect(estado).toHaveProperty('navigationId');
    expect(location.path(true)).toBe('/recuperar-contrasena?volver=%2Fmis-reportes');
    expect(location.path(true)).not.toContain('persona');
  });

  it('sin navegación en curso ni estado propio: null y el historial no se toca (también con el estado vacío)', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const location = TestBed.inject(Location);
    const reemplazar = vi.spyOn(location, 'replaceState');
    const leerEstado = TestBed.inject(ESTADO_NAVEGACION);
    expect(leerEstado()).toBeNull();
    vi.spyOn(location, 'getState').mockReturnValueOnce(null).mockReturnValueOnce({ navigationId: 4 });
    expect(leerEstado()).toBeNull();
    expect(leerEstado()).toBeNull();
    expect(reemplazar).not.toHaveBeenCalled();
  });
});

describe('protegerCuenta (toma previa de la cuenta, A-01)', () => {
  function dobles(cerrar: () => Promise<void>) {
    const orden: string[] = [];
    const sesion = {
      cerrarSesion: vi.fn(async (_alcance?: 'local' | 'global') => {
        orden.push('cerrar');
        await cerrar();
      }),
    };
    const router = {
      navigateByUrl: vi.fn(async (_url: string, _extras?: object) => {
        orden.push('navegar');
        return true;
      }),
    };
    return { orden, sesion, router, enRouter: router as unknown as Router };
  }

  it('cierra la sesión local y abre /recuperar-contrasena con el correo en el estado de navegación, nunca en la URL', async () => {
    const { orden, sesion, router, enRouter } = dobles(async () => undefined);
    await expect(protegerCuenta(sesion, enRouter, ' persona@example.com ')).resolves.toBe(true);
    expect(sesion.cerrarSesion.mock.calls).toEqual([['local']]);
    expect(router.navigateByUrl.mock.calls).toEqual([['/recuperar-contrasena', { state: { motivo: 'proteger', correo: 'persona@example.com' } }]]);
    expect(orden).toEqual(['cerrar', 'navegar']);
    expect(router.navigateByUrl.mock.calls[0][0]).not.toContain('persona');
  });

  it('si cerrar la sesión falla, sigue igual: auth-js ya borró la sesión local', async () => {
    const { orden, router, sesion, enRouter } = dobles(async () => {
      throw new AuthRetryableFetchError('Failed to fetch', 0);
    });
    await protegerCuenta(sesion, enRouter, 'persona@example.com');
    expect(orden).toEqual(['cerrar', 'navegar']);
    expect(router.navigateByUrl).toHaveBeenCalledTimes(1);
  });
});

describe('crearCierreCuentaAbierta («¿No es tu cuenta? Cerrar sesión», A-09)', () => {
  function sesionCon(cerrar: () => Promise<void>, abierta = signal(true)) {
    return { abierta, sesion: { cerrarSesion: vi.fn(async (_alcance?: 'local' | 'global') => cerrar()), tieneSesion: abierta.asReadonly() } };
  }

  it('cierra la sesión de este dispositivo, una sola vez a la vez, y queda cerrada', async () => {
    let soltar!: () => void;
    const { sesion } = sesionCon(() => new Promise<void>((r) => (soltar = r)));
    const cierre = crearCierreCuentaAbierta(sesion);
    expect(cierre.cerrada()).toBe(false);
    const primero = cierre.cerrar();
    expect(cierre.cerrando()).toBe(true);
    await cierre.cerrar();
    expect(sesion.cerrarSesion.mock.calls).toEqual([['local']]);
    soltar();
    await primero;
    expect(cierre.cerrando()).toBe(false);
    expect(cierre.cerrada()).toBe(true);
    expect(cierre.error()).toBeNull();
  });

  it('un error con la sesión ya cerrada cuenta como cerrada (auth-js borra la local aunque el servidor falle)', async () => {
    const abierta = signal(true);
    const { sesion } = sesionCon(async () => {
      abierta.set(false);
      throw new AuthRetryableFetchError('Failed to fetch', 0);
    }, abierta);
    const cierre = crearCierreCuentaAbierta(sesion);
    await cierre.cerrar();
    expect(cierre.cerrada()).toBe(true);
    expect(cierre.error()).toBeNull();
  });

  it('un error con la sesión aún abierta se dice con su código y deja reintentar', async () => {
    const { sesion } = sesionCon(async () => {
      throw new AuthRetryableFetchError('Failed to fetch', 0);
    });
    const cierre = crearCierreCuentaAbierta(sesion);
    await cierre.cerrar();
    expect(cierre.cerrada()).toBe(false);
    expect(cierre.error()).toEqual({ codigo: 'ACC-RED', mensaje: MENSAJES_ERROR['ACC-RED'] });
    sesion.cerrarSesion.mockResolvedValueOnce(undefined);
    await cierre.cerrar();
    expect(cierre.cerrada()).toBe(true);
    expect(cierre.error()).toBeNull();
  });
});

describe('avisoOtraCuentaAbierta (A-10)', () => {
  it('sigue a la sesión; congelado conserva el último texto y, al soltarlo, vuelve a seguirla', () => {
    const usuario = signal<UsuarioAbierto | null>({ is_anonymous: false, email: 'otra@example.com' });
    const congelar = signal(false);
    const aviso = avisoOtraCuentaAbierta(usuario, congelar);
    expect(aviso()).toBe('Tienes abierta la cuenta o***a@example.com; al continuar, se cerrará en este dispositivo.');
    congelar.set(true);
    usuario.set({ is_anonymous: false, email: 'nueva@example.com' });
    expect(aviso()).toContain('o***a@example.com');
    congelar.set(false);
    expect(aviso()).toContain('n***a@example.com');
    usuario.set({ is_anonymous: true });
    expect(aviso()).toBeNull();
  });

  it('congelado desde el principio, sin texto previo, sigue a la sesión', () => {
    const aviso = avisoOtraCuentaAbierta(
      () => ({ is_anonymous: false, email: 'otra@example.com' }),
      () => true,
    );
    expect(aviso()).toContain('o***a@example.com');
  });
});
