import { computed, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { SesionService, type RolUsuario } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { SUPERFICIE } from '../../compartido/superficie/superficie-activa';
import { CARGADOR_CONTRASENAS_COMUNES } from '../credenciales/campo-contrasena.component';
import { MENSAJE_SALIDA_OCUPADA, SalidaSesionService, type ResultadoSalida } from '../captura/servicios/salida-sesion.service';
import { MENSAJE_CORREO_CONFIRMADO } from './cuenta.logica';
import { MENSAJE_SALIDA_FALLIDA, MENSAJE_SALIDA_GLOBAL_PARCIAL, MiCuentaComponent, avisoSalidaFallida } from './mi-cuenta.component';

/**
 * AC-09 / AC-10 — `/mi-cuenta`: nunca crea sesión ni llama a Auth al abrir; sin formularios de código; sin sesión,
 * enlaces a ingresar y crear cuenta; anónima, invitación; con cuenta, cambiar la contraseña, cerrar la sesión local y
 * en todos los dispositivos (tras confirmar) y cómo eliminar la cuenta; el personal, «Ir al backoffice».
 */

interface UsuarioFalso {
  id: string;
  is_anonymous: boolean;
  email?: string;
  new_email?: string;
}

function sesionFalsa(op: { usuario: UsuarioFalso | null; rol?: RolUsuario | null; cargando?: boolean; debil?: boolean }) {
  const usuario = signal<UsuarioFalso | null>(op.usuario);
  const rol = signal<RolUsuario | null>(op.rol ?? null);
  return {
    usuario,
    rol,
    cargando: signal(op.cargando ?? false),
    contrasenaDebil: signal(op.debil ?? false),
    uid: computed(() => usuario()?.id ?? null),
    tieneSesion: computed(() => usuario() !== null),
    esAnonimo: computed(() => usuario()?.is_anonymous ?? true),
    esBackoffice: computed(() => rol() === 'validador' || rol() === 'administrador'),
    listo: vi.fn(async () => undefined),
    asegurarSesion: vi.fn(async () => 'nunca'),
    fijarContrasena: vi.fn(async (): Promise<void> => undefined),
  };
}

const CUENTA: UsuarioFalso = { id: 'u-1', is_anonymous: false, email: 'persona@example.com' };

async function montar(op: {
  sesion: ReturnType<typeof sesionFalsa>;
  salida?: ResultadoSalida | Error;
  /** Con `salida` = Error: auth-js ya borró la sesión de este dispositivo (SIGNED_OUT) antes de devolver el fallo de Auth. */
  cierraLocalAlFallar?: boolean;
  configurado?: boolean;
}) {
  const salida = {
    cerrarSesion: vi.fn(async (_alcance?: string): Promise<ResultadoSalida> => {
      if (op.salida instanceof Error) {
        if (op.cierraLocalAlFallar) op.sesion.usuario.set(null);
        throw op.salida;
      }
      if ((op.salida ?? 'salio') === 'salio') op.sesion.usuario.set(null);
      return (op.salida as ResultadoSalida | undefined) ?? 'salio';
    }),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: SesionService, useValue: op.sesion },
      { provide: SupabaseService, useValue: { configurado: op.configurado ?? true } },
      { provide: SalidaSesionService, useValue: salida },
      { provide: SUPERFICIE, useValue: 'todo' },
      { provide: CARGADOR_CONTRASENAS_COMUNES, useValue: async () => new Set<string>() },
    ],
  });
  const fixture = TestBed.createComponent(MiCuentaComponent);
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const enDocumento = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  await esperar(fixture, () => porTestid('pantalla-mi-cuenta') !== null);
  return { fixture, raiz, porTestid, enDocumento, salida };
}

async function esperar(fixture: ComponentFixture<MiCuentaComponent>, condicion: () => boolean): Promise<void> {
  await vi.waitFor(async () => {
    await new Promise<void>((resolver) => setTimeout(resolver, 0));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(condicion()).toBe(true);
  });
}

describe('qx-mi-cuenta', () => {
  afterEach(() => {
    // El diálogo del CDK vive en el overlay, fuera del componente.
    document.querySelectorAll('.cdk-overlay-container').forEach((el) => el.remove());
  });

  it('mientras carga la sesión muestra el esqueleto y no llama a Auth', async () => {
    const sesion = sesionFalsa({ usuario: null, cargando: true });
    const { porTestid } = await montar({ sesion });
    expect(porTestid('estado-cuenta')).toBeNull();
    expect(sesion.asegurarSesion).not.toHaveBeenCalled();
  });

  it('AC-10: sin sesión enlaza a /ingresar y /crear-cuenta, sin formularios de código ni de acceso, sin crear sesión', async () => {
    const sesion = sesionFalsa({ usuario: null });
    const { porTestid, raiz } = await montar({ sesion });
    expect(porTestid('estado-cuenta')?.getAttribute('data-estado')).toBe('sin_sesion');
    expect(porTestid('lnk-ingresar-mi-cuenta')?.getAttribute('href')).toBe('/ingresar?volver=%2Fmi-cuenta');
    expect(porTestid('lnk-crear-cuenta-mi-cuenta')?.getAttribute('href')).toBe('/crear-cuenta?volver=%2Fmi-cuenta');
    expect(porTestid('form-codigo-cuenta')).toBeNull();
    expect(porTestid('form-entrar-cuenta')).toBeNull();
    expect(raiz.querySelector('form')).toBeNull();
    expect(raiz.textContent).toContain('Puedes reportar sin cuenta');
    expect(sesion.asegurarSesion).not.toHaveBeenCalled();
  });

  it('anónima: invitación a crear la cuenta que vuelve aquí', async () => {
    const { porTestid } = await montar({ sesion: sesionFalsa({ usuario: { id: 'anon-1', is_anonymous: true } }) });
    expect(porTestid('estado-cuenta')?.getAttribute('data-estado')).toBe('anonima');
    expect(porTestid('invitacion-cuenta')).not.toBeNull();
    expect(porTestid('lnk-crear-cuenta-invitacion')?.getAttribute('href')).toBe('/crear-cuenta?volver=%2Fmi-cuenta');
    expect(porTestid('cambiar-contrasena')).toBeNull();
  });

  it('correo por confirmar: enlace para terminar en /crear-cuenta, sin formulario de código', async () => {
    const sesion = sesionFalsa({ usuario: { id: 'anon-1', is_anonymous: true, new_email: 'persona@example.com' } });
    const { porTestid } = await montar({ sesion });
    expect(porTestid('estado-cuenta')?.getAttribute('data-estado')).toBe('pendiente_confirmacion');
    expect(porTestid('correo-pendiente-cuenta')?.textContent).toContain('p***a@example.com');
    expect(porTestid('lnk-continuar-alta-mi-cuenta')?.getAttribute('href')).toBe('/crear-cuenta?volver=%2Fmi-cuenta');
    expect(porTestid('form-codigo-cuenta')).toBeNull();
  });

  it('con cuenta: correo enmascarado, cambiar contraseña, cerrar sesión (local y en todos) y cómo eliminarla; sin score', async () => {
    const { porTestid, raiz } = await montar({ sesion: sesionFalsa({ usuario: CUENTA, rol: 'ciudadano' }) });
    expect(porTestid('estado-cuenta')?.getAttribute('data-estado')).toBe('con_correo');
    expect(porTestid('correo-cuenta')?.textContent).toBe('p***a@example.com');
    expect(porTestid('input-contrasena-actual')).not.toBeNull();
    expect(porTestid('input-contrasena-nueva')).not.toBeNull();
    expect(porTestid('btn-cerrar-sesion-cuenta')).not.toBeNull();
    expect(porTestid('btn-cerrar-sesion-todos')).not.toBeNull();
    expect(porTestid('eliminar-cuenta')?.textContent).toMatch(/elimina/i);
    expect(porTestid('eliminar-cuenta')?.querySelector('a[href="/contacto"]')).not.toBeNull();
    expect(porTestid('form-codigo-cuenta')).toBeNull();
    expect(porTestid('btn-ir-backoffice')).toBeNull();
    expect(raiz.textContent).not.toMatch(/score|señal|payload|umbral/i);
  });

  it('E9.3: «Cerrar sesión» cierra solo este dispositivo por SalidaSesionService', async () => {
    const { porTestid, salida, fixture } = await montar({ sesion: sesionFalsa({ usuario: CUENTA, rol: 'ciudadano' }) });
    porTestid('btn-cerrar-sesion-cuenta')?.click();
    await esperar(fixture, () => porTestid('estado-cuenta')?.getAttribute('data-estado') === 'sin_sesion');
    expect(salida.cerrarSesion).toHaveBeenCalledExactlyOnceWith('local');
  });

  it('E9.3: «…en todos los dispositivos» pide confirmación; cancelar no cierra nada; confirmar cierra con `global`', async () => {
    const { porTestid, enDocumento, salida, fixture } = await montar({ sesion: sesionFalsa({ usuario: CUENTA, rol: 'ciudadano' }) });
    porTestid('btn-cerrar-sesion-todos')?.click();
    await esperar(fixture, () => enDocumento('dialogo-confirmacion') !== null);
    expect(enDocumento('dialogo-confirmacion')?.textContent).toContain('todos los dispositivos');
    enDocumento('dialogo-cancelar')?.click();
    await esperar(fixture, () => enDocumento('dialogo-confirmacion') === null);
    expect(salida.cerrarSesion).not.toHaveBeenCalled();

    porTestid('btn-cerrar-sesion-todos')?.click();
    await esperar(fixture, () => enDocumento('dialogo-confirmar') !== null);
    enDocumento('dialogo-confirmar')?.click();
    await esperar(fixture, () => salida.cerrarSesion.mock.calls.length === 1);
    expect(salida.cerrarSesion).toHaveBeenCalledWith('global');
  });

  it('si la cola tiene el cerrojo o el cierre falla, lo dice', async () => {
    const ocupada = await montar({ sesion: sesionFalsa({ usuario: CUENTA, rol: 'ciudadano' }), salida: 'ocupada' });
    ocupada.porTestid('btn-cerrar-sesion-cuenta')?.click();
    await esperar(ocupada.fixture, () => ocupada.porTestid('aviso-salida-cuenta')?.textContent === MENSAJE_SALIDA_OCUPADA);
    TestBed.resetTestingModule();
    const falla = await montar({ sesion: sesionFalsa({ usuario: CUENTA, rol: 'ciudadano' }), salida: new Error('sin red (sintético)') });
    falla.porTestid('btn-cerrar-sesion-cuenta')?.click();
    await esperar(falla.fixture, () => falla.porTestid('aviso-salida-cuenta')?.textContent === MENSAJE_SALIDA_FALLIDA);
  });

  /** Cierra «en todos» pasando por el diálogo de confirmación. */
  async function cerrarEnTodos(m: Awaited<ReturnType<typeof montar>>): Promise<void> {
    m.porTestid('btn-cerrar-sesion-todos')?.click();
    await esperar(m.fixture, () => m.enDocumento('dialogo-confirmar') !== null);
    m.enDocumento('dialogo-confirmar')?.click();
    await esperar(m.fixture, () => m.salida.cerrarSesion.mock.calls.length === 1);
  }

  it('A-08: «en todos» falla en Auth después de cerrar la sesión de este dispositivo → lo dice tal cual y cómo cerrarlas todas', async () => {
    const m = await montar({ sesion: sesionFalsa({ usuario: CUENTA, rol: 'ciudadano' }), salida: new Error('500 de Auth (sintético)'), cierraLocalAlFallar: true });
    await cerrarEnTodos(m);
    await esperar(m.fixture, () => m.porTestid('aviso-salida-cuenta') !== null);
    expect(m.salida.cerrarSesion).toHaveBeenCalledExactlyOnceWith('global');
    const aviso = m.porTestid('aviso-salida-cuenta');
    expect(aviso?.textContent).toBe(
      'Cerramos tu sesión en este dispositivo, pero no pudimos cerrarla en los demás. Vuelve a entrar e inténtalo de nuevo, o cambia tu contraseña para cerrarlas todas.',
    );
    expect(aviso?.getAttribute('role')).toBe('status');
    expect(aviso?.textContent).not.toContain(MENSAJE_SALIDA_FALLIDA);
    // La pantalla ya muestra la cuenta cerrada, con la entrada a mano para repetir el cierre.
    expect(m.porTestid('estado-cuenta')?.getAttribute('data-estado')).toBe('sin_sesion');
    expect(m.porTestid('lnk-ingresar-mi-cuenta')?.getAttribute('href')).toBe('/ingresar?volver=%2Fmi-cuenta');
    expect(m.porTestid('btn-cerrar-sesion-todos')).toBeNull();
  });

  it('A-08: «en todos» que falla sin cerrar nada (la sesión sigue abierta) pide repetirlo, con los botones disponibles', async () => {
    const m = await montar({ sesion: sesionFalsa({ usuario: CUENTA, rol: 'ciudadano' }), salida: new Error('sin red (sintético)') });
    await cerrarEnTodos(m);
    await esperar(m.fixture, () => m.porTestid('aviso-salida-cuenta')?.textContent === MENSAJE_SALIDA_FALLIDA);
    expect(m.porTestid('estado-cuenta')?.getAttribute('data-estado')).toBe('con_correo');
    expect((m.porTestid('btn-cerrar-sesion-todos') as HTMLButtonElement | null)?.disabled).toBe(false);
  });

  it('A-08: «Cerrar sesión» (este dispositivo) que falla en Auth tras cerrar la local no dice «No pudimos cerrar»', async () => {
    const m = await montar({ sesion: sesionFalsa({ usuario: CUENTA, rol: 'ciudadano' }), salida: new Error('500 de Auth (sintético)'), cierraLocalAlFallar: true });
    m.porTestid('btn-cerrar-sesion-cuenta')?.click();
    await esperar(m.fixture, () => m.porTestid('estado-cuenta')?.getAttribute('data-estado') === 'sin_sesion');
    expect(m.salida.cerrarSesion).toHaveBeenCalledExactlyOnceWith('local');
    expect(m.porTestid('aviso-salida-cuenta')).toBeNull();
  });

  it('avisoSalidaFallida: el aviso sigue a lo que quedó abierto y al alcance pedido', () => {
    expect(avisoSalidaFallida('global', true)).toBe(MENSAJE_SALIDA_FALLIDA);
    expect(avisoSalidaFallida('local', true)).toBe(MENSAJE_SALIDA_FALLIDA);
    expect(avisoSalidaFallida('global', false)).toBe(MENSAJE_SALIDA_GLOBAL_PARCIAL);
    expect(avisoSalidaFallida('local', false)).toBe('');
  });

  it('E9.4: el personal ve «Ir al backoffice» además de su cuenta', async () => {
    const { porTestid } = await montar({ sesion: sesionFalsa({ usuario: { id: 'u-val', is_anonymous: false, email: 'validador@example.com' }, rol: 'validador' }) });
    expect(porTestid('estado-cuenta')?.getAttribute('data-estado')).toBe('personal');
    expect(porTestid('btn-ir-backoffice')).not.toBeNull();
    expect(porTestid('cambiar-contrasena')).not.toBeNull();
    expect(porTestid('eliminar-cuenta')).not.toBeNull();
  });

  it('E2.5: con la contraseña marcada como débil sugiere cambiarla', async () => {
    const { porTestid } = await montar({ sesion: sesionFalsa({ usuario: CUENTA, rol: 'ciudadano', debil: true }) });
    expect(porTestid('aviso-contrasena-debil-cuenta')).not.toBeNull();
  });

  it('la conversión confirmada en otra pestaña (mismo uid) muestra «Correo confirmado»; abrir con cuenta no', async () => {
    const sesion = sesionFalsa({ usuario: { id: 'anon-1', is_anonymous: true, new_email: 'persona@example.com' } });
    const { porTestid, fixture } = await montar({ sesion });
    expect(porTestid('aviso-correo-confirmado')).toBeNull();
    sesion.usuario.set({ id: 'anon-1', is_anonymous: false, email: 'persona@example.com' });
    await esperar(fixture, () => porTestid('aviso-correo-confirmado') !== null);
    expect(porTestid('aviso-correo-confirmado')?.textContent).toContain(MENSAJE_CORREO_CONFIRMADO);
    TestBed.resetTestingModule();
    const conCuenta = await montar({ sesion: sesionFalsa({ usuario: CUENTA, rol: 'ciudadano' }) });
    expect(conCuenta.porTestid('aviso-correo-confirmado')).toBeNull();
  });

  it('sin Supabase configurado lo avisa (ACC-CONFIG)', async () => {
    const { porTestid } = await montar({ sesion: sesionFalsa({ usuario: null }), configurado: false });
    expect(porTestid('aviso-sin-configurar')?.textContent).toContain('ACC-CONFIG');
  });
});
