import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { SesionService } from './sesion.service';
import { SupabaseService } from './supabase.service';

interface UsuarioFalso {
  id: string;
  is_anonymous: boolean;
}

/** Cliente Supabase mínimo: auth + `from('perfiles').select('rol').eq('id', uid).maybeSingle()`. */
function clienteFalso(opciones: { usuario: UsuarioFalso | null; roles: Record<string, string> }) {
  const maybeSingle = vi.fn(async () => ({ data: null as { rol: string } | null, error: null }));
  const eq = vi.fn((_col: string, uid: string) => {
    maybeSingle.mockResolvedValueOnce({
      data: opciones.roles[uid] ? { rol: opciones.roles[uid] } : null,
      error: null,
    });
    return { maybeSingle };
  });
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  const auth = {
    getSession: vi.fn(async () => ({
      data: { session: opciones.usuario ? { user: opciones.usuario } : null },
      error: null,
    })),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    signInAnonymously: vi.fn(async () => ({
      data: { user: { id: 'anon-1', is_anonymous: true }, session: null },
      error: null,
    })),
    updateUser: vi.fn(async () => ({ data: { user: null }, error: null })),
    signOut: vi.fn(async () => ({ error: null })),
    signInWithPassword: vi.fn(async ({ email }: { email: string; password: string }) =>
      email === 'validador@example.com'
        ? { data: { user: { id: 'u-val', is_anonymous: false }, session: {} }, error: null }
        : {
            data: { user: null, session: null },
            error: { message: 'Invalid login credentials', status: 400, code: 'invalid_credentials' },
          },
    ),
    signInWithOtp: vi.fn(async () => ({ data: {}, error: null })),
  };
  return { cliente: { auth, from }, configurado: true, mocks: { auth, from, select, eq, maybeSingle } };
}

function configurar(cliente: ReturnType<typeof clienteFalso>): SesionService {
  TestBed.configureTestingModule({
    providers: [{ provide: SupabaseService, useValue: { cliente: cliente.cliente, configurado: cliente.configurado } }],
  });
  return TestBed.inject(SesionService);
}

describe('SesionService', () => {
  it('carga la sesión persistida y lee el rol de perfiles (nunca de los claims)', async () => {
    const falso = clienteFalso({ usuario: { id: 'u-val', is_anonymous: false }, roles: { 'u-val': 'validador' } });
    const sesion = configurar(falso);
    expect(sesion.cargando()).toBe(true);
    await sesion.listo();
    expect(sesion.cargando()).toBe(false);
    expect(sesion.uid()).toBe('u-val');
    expect(sesion.rol()).toBe('validador');
    expect(sesion.esBackoffice()).toBe(true);
    expect(sesion.esAnonimo()).toBe(false);
    expect(falso.mocks.from).toHaveBeenCalledWith('perfiles');
    expect(falso.mocks.select).toHaveBeenCalledWith('rol');
    expect(falso.mocks.eq).toHaveBeenCalledWith('id', 'u-val');
  });

  it('sin sesión no crea nada hasta que una pantalla lo pide; entonces entra anónimo', async () => {
    const falso = clienteFalso({ usuario: null, roles: { 'anon-1': 'ciudadano' } });
    const sesion = configurar(falso);
    await sesion.listo();
    expect(sesion.tieneSesion()).toBe(false);
    expect(sesion.esAnonimo()).toBe(true);
    expect(sesion.rol()).toBeNull();
    expect(falso.mocks.auth.signInAnonymously).not.toHaveBeenCalled();

    const uid = await sesion.asegurarSesion();
    expect(uid).toBe('anon-1');
    expect(falso.mocks.auth.signInAnonymously).toHaveBeenCalledTimes(1);
    expect(sesion.esAnonimo()).toBe(true);
    expect(sesion.rol()).toBe('ciudadano');
    expect(sesion.esBackoffice()).toBe(false);

    await sesion.asegurarSesion();
    expect(falso.mocks.auth.signInAnonymously).toHaveBeenCalledTimes(1);
  });

  it('vincularCorreo actualiza el usuario conservando la sesión (mismo uid)', async () => {
    const falso = clienteFalso({ usuario: { id: 'anon-9', is_anonymous: true }, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    await sesion.vincularCorreo('persona@example.com');
    expect(falso.mocks.auth.updateUser).toHaveBeenCalledWith({ email: 'persona@example.com' });
    expect(falso.mocks.auth.signInAnonymously).not.toHaveBeenCalled();
    expect(sesion.uid()).toBe('anon-9');
  });

  it('cerrarSesion limpia usuario y rol', async () => {
    const falso = clienteFalso({ usuario: { id: 'u-adm', is_anonymous: false }, roles: { 'u-adm': 'administrador' } });
    const sesion = configurar(falso);
    await sesion.listo();
    expect(sesion.esBackoffice()).toBe(true);
    await sesion.cerrarSesion();
    expect(sesion.usuario()).toBeNull();
    expect(sesion.rol()).toBeNull();
    expect(sesion.esBackoffice()).toBe(false);
  });

  it('entrarConContrasena reemplaza la sesión anónima y lee el rol de perfiles', async () => {
    const falso = clienteFalso({ usuario: { id: 'anon-5', is_anonymous: true }, roles: { 'u-val': 'validador' } });
    const sesion = configurar(falso);
    await sesion.listo();
    expect(sesion.esAnonimo()).toBe(true);
    const rol = await sesion.entrarConContrasena('validador@example.com', 'secreto-sintetico');
    expect(rol).toBe('validador');
    expect(sesion.uid()).toBe('u-val');
    expect(sesion.esAnonimo()).toBe(false);
    expect(sesion.esBackoffice()).toBe(true);
    expect(falso.mocks.eq).toHaveBeenLastCalledWith('id', 'u-val');
  });

  it('entrarConContrasena propaga el error de credenciales sin tocar la sesión actual', async () => {
    const falso = clienteFalso({ usuario: { id: 'anon-6', is_anonymous: true }, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    await expect(sesion.entrarConContrasena('otro@example.com', 'mala')).rejects.toMatchObject({ status: 400 });
    expect(sesion.uid()).toBe('anon-6');
  });

  it('entrarConEnlace nunca da de alta cuentas y vuelve a la URL indicada', async () => {
    const falso = clienteFalso({ usuario: null, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    await sesion.entrarConEnlace('validador@example.com', 'https://app.example/backoffice');
    expect(falso.mocks.auth.signInWithOtp).toHaveBeenCalledWith({
      email: 'validador@example.com',
      options: { shouldCreateUser: false, emailRedirectTo: 'https://app.example/backoffice' },
    });
  });

  it('sin Supabase configurado termina de cargar sin tocar la red', async () => {
    const falso = clienteFalso({ usuario: null, roles: {} });
    falso.configurado = false;
    const sesion = configurar(falso);
    await sesion.listo();
    expect(sesion.cargando()).toBe(false);
    expect(falso.mocks.auth.getSession).not.toHaveBeenCalled();
  });
});
