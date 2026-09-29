import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { ESPERAS_TOKEN_RECIEN_EMITIDO, SesionService, esTokenRecienEmitido } from './sesion.service';
import { OPCIONES_AUTH, SupabaseService, claveAlmacenSesion } from './supabase.service';
import { TraspasoSesionService } from './traspaso-sesion.service';

interface UsuarioFalso {
  id: string;
  is_anonymous: boolean;
  email?: string;
  new_email?: string;
  email_confirmed_at?: string;
}

const CODIGO_VALIDO = '123456';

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
    updateUser: vi.fn(async ({ email }: { email: string }) => ({
      data: { user: opciones.usuario ? { ...opciones.usuario, new_email: email } : null },
      error: null,
    })),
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
    verifyOtp: vi.fn(async ({ email, token, type }: { email: string; token: string; type: string }) =>
      token === CODIGO_VALIDO
        ? {
            data: {
              user: { id: type === 'email_change' ? (opciones.usuario?.id ?? 'u-otp') : 'u-otp', is_anonymous: false, email, email_confirmed_at: '2026-09-15T10:00:00Z' },
              session: {},
            },
            error: null,
          }
        : { data: { user: null, session: null }, error: { message: 'Token has expired or is invalid', status: 403, code: 'otp_expired' } },
    ),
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
  it('el cliente declara el flujo implícito y la detección de sesión en la URL (DA-18) salvo el traspaso (DA-40)', () => {
    expect(OPCIONES_AUTH).toMatchObject({ flowType: 'implicit', persistSession: true, autoRefreshToken: true });
    const detectar = OPCIONES_AUTH.detectSessionInUrl;
    const url = new URL('https://qtpillo.test/entrar');
    // Enlace mágico, errores de Auth: se procesan como con `true`.
    expect(detectar(url, { access_token: 'a', refresh_token: 'r', type: 'magiclink' })).toBe(true);
    expect(detectar(url, { access_token: 'a', refresh_token: 'r' })).toBe(true);
    expect(detectar(url, { error: 'access_denied' })).toBe(true);
    expect(detectar(url, { error_description: 'Email link is invalid or has expired' })).toBe(true);
    expect(detectar(url, { error_code: 'otp_expired' })).toBe(true);
    // Traspaso: lo consume TraspasoSesionService, nunca auth-js; sin parámetros de Auth: nada que procesar.
    expect(detectar(url, { access_token: 'a', refresh_token: 'r', type: 'traspaso' })).toBe(false);
    expect(detectar(url, {})).toBe(false);
    expect(claveAlmacenSesion('https://abcdefgh.supabase.co')).toBe('sb-abcdefgh-auth-token');
  });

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

  it('sin sesión no crea nada hasta que una pantalla lo pide; entonces entra anónimo (sin captchaToken si no hay puerto)', async () => {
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
    expect(falso.mocks.auth.signInAnonymously).toHaveBeenCalledWith({ options: {} });
    expect(sesion.esAnonimo()).toBe(true);
    expect(sesion.rol()).toBe('ciudadano');
    expect(sesion.esBackoffice()).toBe(false);

    await sesion.asegurarSesion();
    expect(falso.mocks.auth.signInAnonymously).toHaveBeenCalledTimes(1);
  });

  it('asegurarSesion con token de CAPTCHA lo envía a signInAnonymously (E8.2)', async () => {
    const falso = clienteFalso({ usuario: null, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    await sesion.asegurarSesion('tok-anon');
    expect(falso.mocks.auth.signInAnonymously).toHaveBeenCalledWith({ options: { captchaToken: 'tok-anon' } });
  });

  it('vincularCorreo actualiza el usuario conservando la sesión (mismo uid), con la URL de vuelta y sin CAPTCHA', async () => {
    const falso = clienteFalso({ usuario: { id: 'anon-9', is_anonymous: true }, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    await sesion.vincularCorreo('persona@example.com', 'https://app.example/mi-cuenta');
    expect(falso.mocks.auth.updateUser).toHaveBeenCalledWith({ email: 'persona@example.com' }, { emailRedirectTo: 'https://app.example/mi-cuenta' });
    expect(falso.mocks.auth.signInAnonymously).not.toHaveBeenCalled();
    expect(sesion.uid()).toBe('anon-9');
    // Hasta confirmar sigue siendo anónimo, con el correo pendiente visible para la pantalla de cuenta.
    expect(sesion.esAnonimo()).toBe(true);
    expect(sesion.usuario()?.new_email).toBe('persona@example.com');
    expect(sesion.correoConfirmado()).toBe(false);
  });

  it('vincularCorreo sin URL de vuelta no pasa opciones y propaga el error de Auth', async () => {
    const falso = clienteFalso({ usuario: { id: 'anon-9', is_anonymous: true }, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    await sesion.vincularCorreo('persona@example.com');
    expect(falso.mocks.auth.updateUser).toHaveBeenCalledWith({ email: 'persona@example.com' }, undefined);
    falso.mocks.auth.updateUser.mockResolvedValueOnce({
      data: { user: null },
      error: { message: 'A user with this email address has already been registered', status: 422, code: 'email_exists' } as never,
    });
    await expect(sesion.vincularCorreo('otra@example.com')).rejects.toMatchObject({ code: 'email_exists' });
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
    expect(falso.mocks.auth.signInWithPassword).toHaveBeenCalledWith({ email: 'validador@example.com', password: 'secreto-sintetico', options: {} });
  });

  it('entrarConContrasena con token de CAPTCHA lo envía en options (E8.2)', async () => {
    const falso = clienteFalso({ usuario: null, roles: { 'u-val': 'validador' } });
    const sesion = configurar(falso);
    await sesion.listo();
    await sesion.entrarConContrasena('validador@example.com', 'secreto-sintetico', 'tok-pass');
    expect(falso.mocks.auth.signInWithPassword).toHaveBeenCalledWith({
      email: 'validador@example.com',
      password: 'secreto-sintetico',
      options: { captchaToken: 'tok-pass' },
    });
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

  it('entrarConEnlace con token de CAPTCHA lo añade a options sin perder shouldCreateUser: false (E8.2)', async () => {
    const falso = clienteFalso({ usuario: null, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    await sesion.entrarConEnlace('persona@example.com', 'https://app.example/mi-cuenta', 'tok-otp');
    expect(falso.mocks.auth.signInWithOtp).toHaveBeenCalledWith({
      email: 'persona@example.com',
      options: { shouldCreateUser: false, emailRedirectTo: 'https://app.example/mi-cuenta', captchaToken: 'tok-otp' },
    });
    falso.mocks.auth.signInWithOtp.mockResolvedValueOnce({ data: {}, error: { message: 'Signups not allowed for otp', status: 422, code: 'otp_disabled' } as never });
    await expect(sesion.entrarConEnlace('nadie@example.com', 'https://app.example/mi-cuenta')).rejects.toMatchObject({ status: 422 });
  });

  it('entrarOCrearConCorreo crea la cuenta si no existe (shouldCreateUser: true) y vuelve a la URL indicada (S2, DA-47)', async () => {
    const falso = clienteFalso({ usuario: null, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    await sesion.entrarOCrearConCorreo('persona@example.com', 'https://app.example/mi-cuenta');
    expect(falso.mocks.auth.signInWithOtp).toHaveBeenCalledWith({
      email: 'persona@example.com',
      options: { shouldCreateUser: true, emailRedirectTo: 'https://app.example/mi-cuenta' },
    });
    await sesion.entrarOCrearConCorreo('persona@example.com', 'https://app.example/mi-cuenta', 'tok-otp');
    expect(falso.mocks.auth.signInWithOtp).toHaveBeenLastCalledWith({
      email: 'persona@example.com',
      options: { shouldCreateUser: true, emailRedirectTo: 'https://app.example/mi-cuenta', captchaToken: 'tok-otp' },
    });
    expect(falso.mocks.auth.signInAnonymously).not.toHaveBeenCalled();
    falso.mocks.auth.signInWithOtp.mockResolvedValueOnce({ data: {}, error: { message: 'Email rate limit exceeded', status: 429, code: 'over_email_send_rate_limit' } as never });
    await expect(sesion.entrarOCrearConCorreo('persona@example.com', 'https://app.example/mi-cuenta')).rejects.toMatchObject({ status: 429 });
  });

  it('entrarOCrearConCorreo con una sesión anónima activa se rechaza sin llamar a Auth (la portada vincula el correo)', async () => {
    const falso = clienteFalso({ usuario: { id: 'anon-3', is_anonymous: true }, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    await expect(sesion.entrarOCrearConCorreo('persona@example.com', 'https://app.example/mi-cuenta')).rejects.toThrow('sesion_anonima_activa');
    expect(falso.mocks.auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it('verificarCodigo (email) crea la sesión con verifyOtp, relee el rol y marca el correo confirmado', async () => {
    const falso = clienteFalso({ usuario: null, roles: { 'u-otp': 'ciudadano' } });
    const sesion = configurar(falso);
    await sesion.listo();
    await sesion.verificarCodigo('persona@example.com', CODIGO_VALIDO, 'email', 'tok-ver');
    expect(falso.mocks.auth.verifyOtp).toHaveBeenCalledWith({
      email: 'persona@example.com',
      token: CODIGO_VALIDO,
      type: 'email',
      options: { captchaToken: 'tok-ver' },
    });
    expect(sesion.uid()).toBe('u-otp');
    expect(sesion.esAnonimo()).toBe(false);
    expect(sesion.correoConfirmado()).toBe(true);
    expect(sesion.rol()).toBe('ciudadano');
  });

  it('verificarCodigo (email_change) confirma el correo vinculado conservando el uid; sin token no manda captchaToken', async () => {
    const falso = clienteFalso({ usuario: { id: 'anon-9', is_anonymous: true, new_email: 'persona@example.com' }, roles: { 'anon-9': 'ciudadano' } });
    const sesion = configurar(falso);
    await sesion.listo();
    expect(sesion.correoConfirmado()).toBe(false);
    await sesion.verificarCodigo('persona@example.com', CODIGO_VALIDO, 'email_change');
    expect(falso.mocks.auth.verifyOtp).toHaveBeenCalledWith({ email: 'persona@example.com', token: CODIGO_VALIDO, type: 'email_change', options: {} });
    expect(sesion.uid()).toBe('anon-9');
    expect(sesion.esAnonimo()).toBe(false);
    expect(sesion.correoConfirmado()).toBe(true);
  });

  it('verificarCodigo propaga el error de un código inválido o vencido sin tocar la sesión', async () => {
    const falso = clienteFalso({ usuario: { id: 'anon-9', is_anonymous: true }, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    await expect(sesion.verificarCodigo('persona@example.com', '000000', 'email')).rejects.toMatchObject({ code: 'otp_expired', status: 403 });
    expect(sesion.uid()).toBe('anon-9');
    expect(sesion.esAnonimo()).toBe(true);
  });

  it('correoConfirmado exige cuenta no anónima, correo y fecha de confirmación', async () => {
    const sinFecha = clienteFalso({ usuario: { id: 'u-1', is_anonymous: false, email: 'a@example.com' }, roles: {} });
    const sesionSinFecha = configurar(sinFecha);
    await sesionSinFecha.listo();
    expect(sesionSinFecha.correoConfirmado()).toBe(false);
    TestBed.resetTestingModule();
    const confirmada = clienteFalso({ usuario: { id: 'u-2', is_anonymous: false, email: 'b@example.com', email_confirmed_at: '2026-09-15T10:00:00Z' }, roles: {} });
    const sesionConfirmada = configurar(confirmada);
    await sesionConfirmada.listo();
    expect(sesionConfirmada.correoConfirmado()).toBe(true);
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

describe('SesionService — traspaso desde el portal (DA-40)', () => {
  function montar(pendiente: boolean, resultado: 'ok' | 'rechazado') {
    const falso = clienteFalso({ usuario: { id: 'u-val', is_anonymous: false }, roles: { 'u-val': 'validador' } });
    const orden: string[] = [];
    falso.mocks.auth.getSession.mockImplementation(async () => {
      orden.push('getSession');
      return { data: { session: { user: { id: 'u-val', is_anonymous: false } } }, error: null } as never;
    });
    const traspaso = {
      pendiente: vi.fn(() => pendiente),
      aplicar: vi.fn(async () => {
        orden.push('aplicar');
        return resultado;
      }),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: SupabaseService, useValue: { cliente: falso.cliente, configurado: true } },
        { provide: TraspasoSesionService, useValue: traspaso },
      ],
    });
    return { sesion: TestBed.inject(SesionService), traspaso, orden, falso };
  }

  it('aplica el traspaso ANTES de leer la sesión persistida y expone aplicando → ok', async () => {
    const { sesion, traspaso, orden, falso } = montar(true, 'ok');
    expect(sesion.traspaso()).toBe('aplicando');
    await sesion.listo();
    expect(traspaso.aplicar).toHaveBeenCalledWith(falso.cliente.auth);
    expect(orden).toEqual(['aplicar', 'getSession']);
    expect(sesion.traspaso()).toBe('ok');
    expect(sesion.rol()).toBe('validador');
  });

  it('rechazado queda expuesto para /entrar; sin traspaso pendiente no se llama a aplicar', async () => {
    const a = montar(true, 'rechazado');
    await a.sesion.listo();
    expect(a.sesion.traspaso()).toBe('rechazado');
    TestBed.resetTestingModule();
    const b = montar(false, 'ok');
    await b.sesion.listo();
    expect(b.traspaso.aplicar).not.toHaveBeenCalled();
    expect(b.sesion.traspaso()).toBe('ninguno');
  });
});

describe('SesionService — lectura del rol justo después de entrar (401 PGRST303)', () => {
  interface Respuesta {
    data: { rol: string } | null;
    error: { code: string; message: string } | null;
    status: number;
  }
  const ok = (rol: string): Respuesta => ({ data: { rol }, error: null, status: 200 });
  const futuro: Respuesta = { data: null, error: { code: 'PGRST303', message: 'JWT issued at future' }, status: 401 };
  const caida: Respuesta = { data: null, error: { code: '', message: 'TypeError: Failed to fetch' }, status: 0 };

  /** Respuestas de `perfiles` en cola: cada `maybeSingle` toma la siguiente (valor o promesa diferida). */
  function conCola(falso: ReturnType<typeof clienteFalso>, cola: (Respuesta | Promise<Respuesta>)[]) {
    falso.mocks.eq.mockImplementation(() => ({ maybeSingle: vi.fn(async () => cola.shift() ?? ok('ciudadano')) }) as never);
  }

  function diferida() {
    let resolver!: (r: Respuesta) => void;
    const promesa = new Promise<Respuesta>((r) => (resolver = r));
    return { promesa, resolver };
  }

  /** El manejador que el servicio registró en `onAuthStateChange`. */
  function manejador(falso: ReturnType<typeof clienteFalso>) {
    const llamadas = falso.mocks.auth.onAuthStateChange.mock.calls as unknown as [[(evento: string, sesion: unknown) => void]];
    return llamadas[0][0];
  }

  it('reconoce solo el 401 de un token recién emitido; las esperas son cortas y acotadas', () => {
    expect(esTokenRecienEmitido({ code: 'PGRST303', message: 'JWT issued at future' }, 401)).toBe(true);
    expect(esTokenRecienEmitido({ code: '', message: 'JWT issued at future' }, 401)).toBe(true);
    expect(esTokenRecienEmitido({ code: 'PGRST301', message: 'JWT expired' }, 401)).toBe(false);
    expect(esTokenRecienEmitido({ code: '', message: 'JWT issued at future' }, 500)).toBe(false);
    expect(esTokenRecienEmitido({ code: 'PGRST303' })).toBe(true);
    expect(esTokenRecienEmitido({})).toBe(false);
    expect(esTokenRecienEmitido(null, 401)).toBe(false);
    expect(ESPERAS_TOKEN_RECIEN_EMITIDO.length).toBeLessThanOrEqual(3);
    expect(ESPERAS_TOKEN_RECIEN_EMITIDO.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1500);
  });

  it('SIGNED_IN (camino sin el reintento de la entrada): 401 PGRST303 y luego 200 → el rol queda leído', async () => {
    const falso = clienteFalso({ usuario: null, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    conCola(falso, [futuro, ok('validador')]);
    manejador(falso)('SIGNED_IN', { user: { id: 'u-val', is_anonymous: false } });
    await vi.waitFor(() => expect(sesion.rol()).toBe('validador'), { timeout: 2_000 });
    expect(sesion.esBackoffice()).toBe(true);
    expect(falso.mocks.eq).toHaveBeenCalledTimes(2);
  });

  it('refrescarRol agota las esperas ante un 401 PGRST303 persistente y deja el rol sin leer', async () => {
    const falso = clienteFalso({ usuario: { id: 'u-nuevo', is_anonymous: false }, roles: {} });
    conCola(falso, [futuro, futuro, futuro, futuro]);
    const sesion = configurar(falso);
    await sesion.listo();
    expect(sesion.rol()).toBeNull();
    // Una lectura inicial más las tres esperas: nunca un bucle sin fin.
    expect(falso.mocks.eq).toHaveBeenCalledTimes(1 + ESPERAS_TOKEN_RECIEN_EMITIDO.length);
  });

  it('entrar con contraseña: si la lectura del SIGNED_IN falla y resuelve la última, el rol del validador no queda en null', async () => {
    const falso = clienteFalso({ usuario: null, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    const delSignedIn = diferida();
    conCola(falso, [delSignedIn.promesa, ok('validador')]);
    // Como auth-js: SIGNED_IN se notifica antes de que signInWithPassword resuelva.
    const signIn = falso.mocks.auth.signInWithPassword.getMockImplementation()!;
    falso.mocks.auth.signInWithPassword.mockImplementationOnce(async (credenciales) => {
      manejador(falso)('SIGNED_IN', { user: { id: 'u-val', is_anonymous: false } });
      return signIn(credenciales);
    });
    const rol = await sesion.entrarConContrasena('validador@example.com', 'secreto-sintetico');
    expect(rol).toBe('validador');
    // La lectura del SIGNED_IN termina después con un error que no se reintenta.
    expect(falso.mocks.eq).toHaveBeenCalledTimes(2);
    delSignedIn.resolver(caida);
    await new Promise((r) => setTimeout(r, 0));
    expect(sesion.rol()).toBe('validador');
    expect(sesion.esBackoffice()).toBe(true);
  });

  it('dos lecturas concurrentes del mismo usuario: la fallida que resuelve última no pisa el rol leído', async () => {
    const falso = clienteFalso({ usuario: { id: 'u-adm', is_anonymous: false }, roles: { 'u-adm': 'administrador' } });
    const sesion = configurar(falso);
    await sesion.listo();
    const primera = diferida();
    const segunda = diferida();
    conCola(falso, [primera.promesa, segunda.promesa]);
    const a = sesion.refrescarRol();
    const b = sesion.refrescarRol();
    segunda.resolver(ok('validador'));
    await expect(b).resolves.toBe('validador');
    primera.resolver({ data: null, error: null, status: 200 });
    // Una lectura vacía o con error devuelve el rol ya leído para ese usuario.
    await expect(a).resolves.toBe('validador');
    expect(sesion.rol()).toBe('validador');
  });

  it('una lectura fallida sin rol previo del usuario deja el rol en null; la de un usuario que ya salió no toca nada', async () => {
    const falso = clienteFalso({ usuario: { id: 'anon-7', is_anonymous: true }, roles: { 'anon-7': 'ciudadano' } });
    const sesion = configurar(falso);
    await sesion.listo();
    expect(sesion.rol()).toBe('ciudadano');
    // Otro usuario entra y su lectura falla: el rol del anterior no se hereda.
    conCola(falso, [caida]);
    manejador(falso)('SIGNED_IN', { user: { id: 'u-otro', is_anonymous: false } });
    await vi.waitFor(() => expect(sesion.rol()).toBeNull());
    // La sesión se cierra mientras la lectura sigue en curso: su respuesta llega tarde y no pone un rol.
    const tardia = diferida();
    conCola(falso, [tardia.promesa]);
    const lectura = sesion.refrescarRol();
    manejador(falso)('SIGNED_OUT', null);
    tardia.resolver(ok('validador'));
    await expect(lectura).resolves.toBeNull();
    expect(sesion.rol()).toBeNull();
  });
});
