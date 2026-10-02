import { TestBed } from '@angular/core/testing';
import { AuthApiError, AuthRetryableFetchError, AuthWeakPasswordError } from '@supabase/supabase-js';
import { vi } from 'vitest';

import { ESPERAS_TOKEN_RECIEN_EMITIDO, SesionService, esTokenRecienEmitido, type AceptacionCuenta, type TipoEnlaceCorreo } from './sesion.service';
import { SupabaseService } from './supabase.service';
import { CicloSesionService } from './ciclo-sesion';
import { TraspasoSesionService, type ConflictoTraspaso } from './traspaso-sesion.service';

interface UsuarioFalso {
  id: string;
  is_anonymous: boolean;
  email?: string;
  new_email?: string;
  email_confirmed_at?: string;
}

interface ErrorAuthFalso {
  message: string;
  status: number;
  code?: string;
}

interface AtributosFalsos {
  email?: string;
  password?: string;
  current_password?: string;
  data?: object;
}

const CODIGO_VALIDO = '123456';
const HASH_VALIDO = 'pbkdf2-hash-sintetico_0123456789abcdef';
const CONFIRMADO_EN = '2026-09-15T10:00:00Z';
const ACEPTACION: AceptacionCuenta = { terminos_version: '1.1', politica_version: '1.2' };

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
    // Con la confirmación de correo activa, Auth responde el usuario sin sesión (también el ficticio de una cuenta existente).
    signUp: vi.fn(async (_credenciales: { email: string; password: string; options?: object }) => ({
      data: { user: { id: 'u-nuevo', is_anonymous: false } as UsuarioFalso | null, session: null as object | null },
      error: null as ErrorAuthFalso | null,
    })),
    updateUser: vi.fn(async (atributos: AtributosFalsos, _opciones?: { emailRedirectTo?: string }) => ({
      data: { user: opciones.usuario ? { ...opciones.usuario, ...(atributos.email ? { new_email: atributos.email } : {}) } : null },
      error: null as ErrorAuthFalso | null,
    })),
    resend: vi.fn(async (_parametros: object) => ({ data: { user: null, session: null }, error: null as ErrorAuthFalso | null })),
    resetPasswordForEmail: vi.fn(async (_email: string, _opciones?: object) => ({ data: {}, error: null as ErrorAuthFalso | null })),
    refreshSession: vi.fn(async () => ({
      data: { user: opciones.usuario as UsuarioFalso | null, session: {} as object | null },
      error: null as ErrorAuthFalso | null,
    })),
    signOut: vi.fn(async (_opciones?: { scope?: string }) => ({ error: null as ErrorAuthFalso | null })),
    signInWithPassword: vi.fn(async ({ email }: { email: string; password: string }) =>
      email === 'validador@example.com'
        ? { data: { user: { id: 'u-val', is_anonymous: false }, session: {} }, error: null }
        : {
            data: { user: null, session: null },
            error: { message: 'Invalid login credentials', status: 400, code: 'invalid_credentials' },
          },
    ),
    signInWithOtp: vi.fn(async () => ({ data: {}, error: null })),
    // Código (`email` + `token`) o enlace (`token_hash`); `email_change` y `recovery` conservan el uid de la sesión.
    verifyOtp: vi.fn(async (p: { email?: string; token?: string; token_hash?: string; type: string; options?: object }) => {
      const valido = p.token_hash !== undefined ? p.token_hash === HASH_VALIDO : p.token === CODIGO_VALIDO;
      if (!valido) {
        return { data: { user: null, session: null }, error: { message: 'Token has expired or is invalid', status: 403, code: 'otp_expired' } };
      }
      const conservaUid = p.type === 'email_change' || p.type === 'recovery';
      return {
        data: {
          user: {
            id: conservaUid ? (opciones.usuario?.id ?? 'u-otp') : 'u-otp',
            is_anonymous: false,
            email: p.email ?? 'persona@example.com',
            email_confirmed_at: CONFIRMADO_EN,
          },
          session: {},
        },
        error: null,
      };
    }),
  };
  return { cliente: { auth, from }, configurado: true, mocks: { auth, from, select, eq, maybeSingle } };
}

function configurar(cliente: ReturnType<typeof clienteFalso>): SesionService {
  TestBed.configureTestingModule({
    providers: [{ provide: SupabaseService, useValue: { cliente: cliente.cliente, configurado: cliente.configurado } }],
  });
  return TestBed.inject(SesionService);
}

/** El manejador que el servicio registró en `onAuthStateChange`. */
function manejador(falso: ReturnType<typeof clienteFalso>) {
  const llamadas = falso.mocks.auth.onAuthStateChange.mock.calls as unknown as [[(evento: string, sesion: unknown) => void]];
  return llamadas[0][0];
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
    expect(sesion.contrasenaDebil()).toBe(false);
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

  it('cerrarSesion es local por defecto (E17.2) y limpia usuario y rol', async () => {
    const falso = clienteFalso({ usuario: { id: 'u-adm', is_anonymous: false }, roles: { 'u-adm': 'administrador' } });
    const sesion = configurar(falso);
    await sesion.listo();
    expect(sesion.esBackoffice()).toBe(true);
    await sesion.cerrarSesion();
    expect(falso.mocks.auth.signOut.mock.calls).toStrictEqual([[{ scope: 'local' }]]);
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
    expect(falso.mocks.auth.verifyOtp.mock.calls).toStrictEqual([
      [{ email: 'persona@example.com', token: CODIGO_VALIDO, type: 'email_change', options: {} }],
    ]);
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
    const confirmada = clienteFalso({ usuario: { id: 'u-2', is_anonymous: false, email: 'b@example.com', email_confirmed_at: CONFIRMADO_EN }, roles: {} });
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

describe('SesionService — cuenta con correo y contraseña (DA-76)', () => {
  it('registrarse: signUp con emailRedirectTo y solo las dos versiones aceptadas; sin token, sin captchaToken; sin sesión no toca la actual', async () => {
    const falso = clienteFalso({ usuario: null, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    // Un objeto más ancho que AceptacionCuenta: a Auth solo llegan las dos versiones.
    const aceptacionAncha = { ...ACEPTACION, correo: 'persona@example.com' };
    await sesion.registrarse('persona@example.com', 'clave-sintetica-larga', 'https://app.example', aceptacionAncha);
    expect(falso.mocks.auth.signUp.mock.calls).toStrictEqual([
      [
        {
          email: 'persona@example.com',
          password: 'clave-sintetica-larga',
          options: { emailRedirectTo: 'https://app.example', data: { terminos_version: '1.1', politica_version: '1.2' } },
        },
      ],
    ]);
    // Auth responde sin sesión (confirmación activa o usuario ficticio): nada que aplicar.
    expect(sesion.tieneSesion()).toBe(false);
    expect(falso.mocks.from).not.toHaveBeenCalled();
    expect(falso.mocks.auth.signInAnonymously).not.toHaveBeenCalled();
  });

  it('registrarse con token de CAPTCHA lo añade a options (acción otp)', async () => {
    const falso = clienteFalso({ usuario: null, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    await sesion.registrarse('persona@example.com', 'clave-sintetica-larga', 'https://app.example', ACEPTACION, 'tok-otp');
    expect(falso.mocks.auth.signUp.mock.calls).toStrictEqual([
      [
        {
          email: 'persona@example.com',
          password: 'clave-sintetica-larga',
          options: { emailRedirectTo: 'https://app.example', data: { terminos_version: '1.1', politica_version: '1.2' }, captchaToken: 'tok-otp' },
        },
      ],
    ]);
  });

  it('registrarse con sesión devuelta (cuenta ya confirmada) aplica el usuario y lee el rol', async () => {
    const falso = clienteFalso({ usuario: null, roles: { 'u-nuevo': 'ciudadano' } });
    const sesion = configurar(falso);
    await sesion.listo();
    falso.mocks.auth.signUp.mockResolvedValueOnce({
      data: { user: { id: 'u-nuevo', is_anonymous: false, email: 'persona@example.com', email_confirmed_at: CONFIRMADO_EN }, session: {} },
      error: null,
    });
    await sesion.registrarse('persona@example.com', 'clave-sintetica-larga', 'https://app.example', ACEPTACION);
    expect(sesion.uid()).toBe('u-nuevo');
    expect(sesion.correoConfirmado()).toBe(true);
    expect(sesion.rol()).toBe('ciudadano');
  });

  it('registrarse propaga el error de Auth sin interpretarlo (weak_password, límite)', async () => {
    const falso = clienteFalso({ usuario: null, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    falso.mocks.auth.signUp.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: { message: 'Password should be at least 8 characters.', status: 422, code: 'weak_password' },
    });
    await expect(sesion.registrarse('persona@example.com', 'corta', 'https://app.example', ACEPTACION)).rejects.toMatchObject({
      code: 'weak_password',
      status: 422,
    });
    falso.mocks.auth.signUp.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: { message: 'Email rate limit exceeded', status: 429, code: 'over_email_send_rate_limit' },
    });
    await expect(sesion.registrarse('persona@example.com', 'clave-sintetica-larga', 'https://app.example', ACEPTACION)).rejects.toMatchObject({
      status: 429,
    });
    expect(sesion.tieneSesion()).toBe(false);
  });

  it('convertirAnonima conserva el uid: updateUser con el correo y las versiones, emailRedirectTo y sin CAPTCHA', async () => {
    const falso = clienteFalso({ usuario: { id: 'anon-9', is_anonymous: true }, roles: { 'anon-9': 'ciudadano' } });
    const sesion = configurar(falso);
    await sesion.listo();
    await sesion.convertirAnonima('persona@example.com', 'https://app.example', { ...ACEPTACION, correo: 'x' } as AceptacionCuenta);
    expect(falso.mocks.auth.updateUser.mock.calls).toStrictEqual([
      [
        { email: 'persona@example.com', data: { terminos_version: '1.1', politica_version: '1.2' } },
        { emailRedirectTo: 'https://app.example' },
      ],
    ]);
    expect(falso.mocks.auth.signInAnonymously).not.toHaveBeenCalled();
    expect(falso.mocks.auth.signUp).not.toHaveBeenCalled();
    // Hasta confirmar el código `email_change` sigue anónima, con el correo pendiente y el mismo uid.
    expect(sesion.uid()).toBe('anon-9');
    expect(sesion.esAnonimo()).toBe(true);
    expect(sesion.usuario()?.new_email).toBe('persona@example.com');
    expect(sesion.rol()).toBe('ciudadano');
  });

  it('convertirAnonima se rechaza sin tocar Auth si la sesión es de una cuenta o si no hay sesión', async () => {
    const conCuenta = clienteFalso({ usuario: { id: 'u-1', is_anonymous: false, email: 'a@example.com' }, roles: {} });
    const sesionConCuenta = configurar(conCuenta);
    await sesionConCuenta.listo();
    await expect(sesionConCuenta.convertirAnonima('persona@example.com', 'https://app.example', ACEPTACION)).rejects.toThrow('sesion_no_anonima');
    expect(conCuenta.mocks.auth.updateUser).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    const sinSesion = clienteFalso({ usuario: null, roles: {} });
    const sesionSinSesion = configurar(sinSesion);
    await sesionSinSesion.listo();
    await expect(sesionSinSesion.convertirAnonima('persona@example.com', 'https://app.example', ACEPTACION)).rejects.toThrow('sesion_no_anonima');
    expect(sinSesion.mocks.auth.updateUser).not.toHaveBeenCalled();
    expect(sinSesion.mocks.auth.signInAnonymously).not.toHaveBeenCalled();
  });

  it('convertirAnonima propaga email_exists sin interpretarlo y la sesión sigue anónima', async () => {
    const falso = clienteFalso({ usuario: { id: 'anon-9', is_anonymous: true }, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    falso.mocks.auth.updateUser.mockResolvedValueOnce({
      data: { user: null },
      error: { message: 'A user with this email address has already been registered', status: 422, code: 'email_exists' },
    });
    await expect(sesion.convertirAnonima('otra@example.com', 'https://app.example', ACEPTACION)).rejects.toMatchObject({ code: 'email_exists' });
    expect(sesion.uid()).toBe('anon-9');
    expect(sesion.esAnonimo()).toBe(true);
  });

  it('reenviarCorreo: resend con el tipo, el correo y emailRedirectTo; captchaToken solo con token (acción otp)', async () => {
    const falso = clienteFalso({ usuario: null, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    await sesion.reenviarCorreo('signup', 'persona@example.com', 'https://app.example');
    await sesion.reenviarCorreo('email_change', 'persona@example.com', 'https://app.example', 'tok-otp');
    expect(falso.mocks.auth.resend.mock.calls).toStrictEqual([
      [{ type: 'signup', email: 'persona@example.com', options: { emailRedirectTo: 'https://app.example' } }],
      [{ type: 'email_change', email: 'persona@example.com', options: { emailRedirectTo: 'https://app.example', captchaToken: 'tok-otp' } }],
    ]);
    falso.mocks.auth.resend.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: { message: 'Email rate limit exceeded', status: 429, code: 'over_email_send_rate_limit' },
    });
    await expect(sesion.reenviarCorreo('signup', 'persona@example.com', 'https://app.example')).rejects.toMatchObject({ status: 429 });
  });

  it('pedirRecuperacion: resetPasswordForEmail con redirectTo; captchaToken solo con token; no toca la sesión y propaga el error', async () => {
    const falso = clienteFalso({ usuario: null, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    await sesion.pedirRecuperacion('persona@example.com', 'https://backoffice.example');
    await sesion.pedirRecuperacion('persona@example.com', 'https://backoffice.example', 'tok-otp');
    expect(falso.mocks.auth.resetPasswordForEmail.mock.calls).toStrictEqual([
      ['persona@example.com', { redirectTo: 'https://backoffice.example' }],
      ['persona@example.com', { redirectTo: 'https://backoffice.example', captchaToken: 'tok-otp' }],
    ]);
    expect(sesion.tieneSesion()).toBe(false);
    falso.mocks.auth.resetPasswordForEmail.mockResolvedValueOnce({
      data: {},
      error: { message: 'Error sending recovery email', status: 500, code: 'unexpected_failure' },
    });
    await expect(sesion.pedirRecuperacion('persona@example.com', 'https://backoffice.example')).rejects.toMatchObject({ status: 500 });
  });

  it('verificarCodigo (recovery) abre la sesión de recuperación, aplica el usuario y lee su rol', async () => {
    const falso = clienteFalso({ usuario: null, roles: { 'u-otp': 'validador' } });
    const sesion = configurar(falso);
    await sesion.listo();
    await sesion.verificarCodigo('persona@example.com', CODIGO_VALIDO, 'recovery', 'tok-ver');
    expect(falso.mocks.auth.verifyOtp.mock.calls).toStrictEqual([
      [{ email: 'persona@example.com', token: CODIGO_VALIDO, type: 'recovery', options: { captchaToken: 'tok-ver' } }],
    ]);
    expect(sesion.uid()).toBe('u-otp');
    expect(sesion.rol()).toBe('validador');
  });

  it('verificarEnlace: verifyOtp con exactamente { token_hash, type } sin token de CAPTCHA; aplica el usuario y lee el rol', async () => {
    const falso = clienteFalso({ usuario: null, roles: { 'u-otp': 'ciudadano' } });
    const sesion = configurar(falso);
    await sesion.listo();
    await sesion.verificarEnlace(HASH_VALIDO, 'email');
    expect(falso.mocks.auth.verifyOtp.mock.calls).toStrictEqual([[{ token_hash: HASH_VALIDO, type: 'email' }]]);
    expect(sesion.uid()).toBe('u-otp');
    expect(sesion.esAnonimo()).toBe(false);
    expect(sesion.correoConfirmado()).toBe(true);
    expect(sesion.rol()).toBe('ciudadano');
  });

  it('verificarEnlace transmite cada tipo y, con token de CAPTCHA, lo manda en options (acción verificar)', async () => {
    const falso = clienteFalso({ usuario: { id: 'anon-8', is_anonymous: true }, roles: { 'anon-8': 'ciudadano' } });
    const sesion = configurar(falso);
    await sesion.listo();
    const tipos: TipoEnlaceCorreo[] = ['email_change', 'invite', 'recovery'];
    for (const tipo of tipos) await sesion.verificarEnlace(HASH_VALIDO, tipo, 'tok-ver');
    expect(falso.mocks.auth.verifyOtp.mock.calls).toStrictEqual(
      tipos.map((tipo) => [{ token_hash: HASH_VALIDO, type: tipo, options: { captchaToken: 'tok-ver' } }]),
    );
  });

  it('verificarEnlace propaga el error de un enlace vencido o usado sin tocar la sesión', async () => {
    const falso = clienteFalso({ usuario: { id: 'anon-2', is_anonymous: true }, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    await expect(sesion.verificarEnlace('hash-vencido-sintetico-0000', 'email')).rejects.toMatchObject({ code: 'otp_expired', status: 403 });
    expect(sesion.uid()).toBe('anon-2');
    expect(sesion.esAnonimo()).toBe(true);
  });

  it('fijarContrasena sin la actual: updateUser({ password }), después signOut({ scope: others }); conserva la sesión y apaga el aviso', async () => {
    const falso = clienteFalso({ usuario: { id: 'u-rec', is_anonymous: false, email: 'persona@example.com' }, roles: { 'u-rec': 'ciudadano' } });
    const sesion = configurar(falso);
    await sesion.listo();
    sesion.contrasenaDebil.set(true);
    await sesion.fijarContrasena('nueva-clave-sintetica');
    expect(falso.mocks.auth.updateUser.mock.calls).toStrictEqual([[{ password: 'nueva-clave-sintetica' }]]);
    expect(falso.mocks.auth.signOut.mock.calls).toStrictEqual([[{ scope: 'others' }]]);
    expect(falso.mocks.auth.updateUser.mock.invocationCallOrder[0]).toBeLessThan(falso.mocks.auth.signOut.mock.invocationCallOrder[0]);
    expect(sesion.contrasenaDebil()).toBe(false);
    expect(sesion.uid()).toBe('u-rec');
    expect(sesion.rol()).toBe('ciudadano');
  });

  it('fijarContrasena con la actual la manda como current_password (Mi cuenta)', async () => {
    const falso = clienteFalso({ usuario: { id: 'u-1', is_anonymous: false, email: 'persona@example.com' }, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    await sesion.fijarContrasena('nueva-clave-sintetica', 'actual-sintetica');
    expect(falso.mocks.auth.updateUser.mock.calls).toStrictEqual([[{ password: 'nueva-clave-sintetica', current_password: 'actual-sintetica' }]]);
    expect(JSON.stringify(falso.mocks.auth.updateUser.mock.calls)).not.toContain('captcha');
  });

  it('fijarContrasena: un fallo al cerrar las demás sesiones no rompe el cambio (error devuelto o excepción)', async () => {
    const falso = clienteFalso({ usuario: { id: 'u-1', is_anonymous: false, email: 'persona@example.com' }, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    falso.mocks.auth.signOut.mockResolvedValueOnce({ error: { message: 'Internal server error', status: 500, code: 'unexpected_failure' } });
    await expect(sesion.fijarContrasena('nueva-clave-sintetica')).resolves.toBeUndefined();
    falso.mocks.auth.signOut.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(sesion.fijarContrasena('otra-clave-sintetica')).resolves.toBeUndefined();
    expect(sesion.tieneSesion()).toBe(true);
    expect(sesion.uid()).toBe('u-1');
  });

  it('fijarContrasena propaga el error de Auth sin cerrar las demás sesiones ni apagar el aviso', async () => {
    const falso = clienteFalso({ usuario: { id: 'u-1', is_anonymous: false, email: 'persona@example.com' }, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    sesion.contrasenaDebil.set(true);
    falso.mocks.auth.updateUser.mockResolvedValueOnce({
      data: { user: null },
      error: { message: 'Current password is incorrect', status: 400, code: 'current_password_mismatch' },
    });
    await expect(sesion.fijarContrasena('nueva-clave-sintetica', 'mala')).rejects.toMatchObject({ code: 'current_password_mismatch', status: 400 });
    expect(falso.mocks.auth.signOut).not.toHaveBeenCalled();
    expect(sesion.contrasenaDebil()).toBe(true);
  });

  describe('comprobarContrasenaPropia tras confirmar un alta (toma previa de la cuenta)', () => {
    const CLAVE = 'Brisa-Andina-2026';
    const confirmada = (): UsuarioFalso => ({ id: 'u-alta', is_anonymous: false, email: 'persona@example.com', email_confirmed_at: CONFIRMADO_EN });

    it('manda exactamente { password: P, current_password: P }, sin CAPTCHA; el éxito (sin contraseña previa) es propia y aplica el usuario', async () => {
      const falso = clienteFalso({ usuario: confirmada(), roles: { 'u-alta': 'ciudadano' } });
      const sesion = configurar(falso);
      await sesion.listo();
      await expect(sesion.comprobarContrasenaPropia(CLAVE)).resolves.toBe('propia');
      expect(falso.mocks.auth.updateUser.mock.calls).toStrictEqual([[{ password: CLAVE, current_password: CLAVE }]]);
      expect(falso.mocks.auth.signOut).not.toHaveBeenCalled();
      expect(sesion.uid()).toBe('u-alta');
      expect(sesion.rol()).toBe('ciudadano');
    });

    it('same_password (la cuenta ya guarda esa contraseña) → propia, sin tocar la sesión', async () => {
      const falso = clienteFalso({ usuario: confirmada(), roles: {} });
      const sesion = configurar(falso);
      await sesion.listo();
      falso.mocks.auth.updateUser.mockResolvedValueOnce({
        data: { user: null },
        error: new AuthApiError('New password should be different from the old password.', 422, 'same_password'),
      });
      await expect(sesion.comprobarContrasenaPropia(CLAVE)).resolves.toBe('propia');
      expect(sesion.uid()).toBe('u-alta');
    });

    it.each(['current_password_invalid', 'current_password_mismatch'])('%s (la cuenta guarda otra contraseña) → ajena, sin cerrar nada', async (codigo) => {
      const falso = clienteFalso({ usuario: confirmada(), roles: {} });
      const sesion = configurar(falso);
      await sesion.listo();
      falso.mocks.auth.updateUser.mockResolvedValueOnce({
        data: { user: null },
        error: new AuthApiError('Current password required when setting new password.', 400, codigo),
      });
      await expect(sesion.comprobarContrasenaPropia(CLAVE)).resolves.toBe('ajena');
      expect(falso.mocks.auth.signOut).not.toHaveBeenCalled();
      expect(sesion.uid()).toBe('u-alta');
    });

    it('cualquier otro error se propaga sin interpretar: red, límite, contraseña rechazada por la política', async () => {
      const falso = clienteFalso({ usuario: confirmada(), roles: {} });
      const sesion = configurar(falso);
      await sesion.listo();
      const errores = [
        new AuthRetryableFetchError('Failed to fetch', 0),
        new AuthApiError('Too many requests', 429, 'over_request_rate_limit'),
        new AuthWeakPasswordError('Password should be at least 8 characters.', 422, ['length']),
      ];
      for (const error of errores) {
        falso.mocks.auth.updateUser.mockResolvedValueOnce({ data: { user: null }, error });
        await expect(sesion.comprobarContrasenaPropia(CLAVE)).rejects.toBe(error);
      }
      expect(sesion.uid()).toBe('u-alta');
    });

    it('una contraseña vacía se rechaza sin llamar a Auth (vacía, Auth no la compararía)', async () => {
      const falso = clienteFalso({ usuario: confirmada(), roles: {} });
      const sesion = configurar(falso);
      await sesion.listo();
      await expect(sesion.comprobarContrasenaPropia('')).rejects.toThrow('contrasena_vacia');
      expect(falso.mocks.auth.updateUser).not.toHaveBeenCalled();
    });
  });

  it('releerSesion: refreshSession sin argumentos y aplica el usuario (conversión confirmada en otro navegador)', async () => {
    const falso = clienteFalso({ usuario: { id: 'anon-4', is_anonymous: true, new_email: 'persona@example.com' }, roles: { 'anon-4': 'ciudadano' } });
    const sesion = configurar(falso);
    await sesion.listo();
    falso.mocks.auth.refreshSession.mockResolvedValueOnce({
      data: { user: { id: 'anon-4', is_anonymous: false, email: 'persona@example.com', email_confirmed_at: CONFIRMADO_EN }, session: {} },
      error: null,
    });
    await sesion.releerSesion();
    expect(falso.mocks.auth.refreshSession.mock.calls).toStrictEqual([[]]);
    expect(sesion.uid()).toBe('anon-4');
    expect(sesion.esAnonimo()).toBe(false);
    expect(sesion.correoConfirmado()).toBe(true);
    expect(sesion.rol()).toBe('ciudadano');
  });

  it('releerSesion propaga el error de Auth sin tocar el usuario', async () => {
    const falso = clienteFalso({ usuario: { id: 'anon-4', is_anonymous: true }, roles: {} });
    const sesion = configurar(falso);
    await sesion.listo();
    falso.mocks.auth.refreshSession.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: { message: 'Invalid Refresh Token: Refresh Token Not Found', status: 400, code: 'refresh_token_not_found' },
    });
    await expect(sesion.releerSesion()).rejects.toMatchObject({ code: 'refresh_token_not_found' });
    expect(sesion.uid()).toBe('anon-4');
    expect(sesion.esAnonimo()).toBe(true);
  });

  it('cerrarSesion global solo cuando se pide; limpia el aviso de contraseña débil y propaga el error de Auth', async () => {
    const falso = clienteFalso({ usuario: { id: 'u-1', is_anonymous: false, email: 'persona@example.com' }, roles: { 'u-1': 'ciudadano' } });
    const sesion = configurar(falso);
    await sesion.listo();
    falso.mocks.auth.signOut.mockResolvedValueOnce({ error: { message: 'Failed to fetch', status: 0 } });
    await expect(sesion.cerrarSesion('global')).rejects.toMatchObject({ message: 'Failed to fetch' });
    sesion.contrasenaDebil.set(true);
    await sesion.cerrarSesion('global');
    expect(falso.mocks.auth.signOut.mock.calls).toStrictEqual([[{ scope: 'global' }], [{ scope: 'global' }]]);
    expect(sesion.usuario()).toBeNull();
    expect(sesion.rol()).toBeNull();
    expect(sesion.contrasenaDebil()).toBe(false);
  });

  it('contrasenaDebil: entrarConContrasena la enciende con weakPassword y una entrada sin aviso la apaga', async () => {
    const falso = clienteFalso({ usuario: null, roles: { 'u-val': 'validador' } });
    const sesion = configurar(falso);
    await sesion.listo();
    falso.mocks.auth.signInWithPassword.mockResolvedValueOnce({
      data: { user: { id: 'u-val', is_anonymous: false }, session: {}, weakPassword: { reasons: ['length'], message: 'Password is too short' } },
      error: null,
    } as never);
    await sesion.entrarConContrasena('validador@example.com', 'debil');
    expect(sesion.contrasenaDebil()).toBe(true);
    // La sesión se crea igual: el aviso no bloquea.
    expect(sesion.uid()).toBe('u-val');
    await sesion.entrarConContrasena('validador@example.com', 'secreto-sintetico');
    expect(sesion.contrasenaDebil()).toBe(false);
  });

  it('PASSWORD_RECOVERY de onAuthStateChange aplica el usuario y lee su rol; SIGNED_OUT apaga el aviso', async () => {
    const falso = clienteFalso({ usuario: null, roles: { 'u-rec': 'administrador' } });
    const sesion = configurar(falso);
    await sesion.listo();
    manejador(falso)('PASSWORD_RECOVERY', { user: { id: 'u-rec', is_anonymous: false } });
    await vi.waitFor(() => expect(sesion.rol()).toBe('administrador'));
    expect(sesion.uid()).toBe('u-rec');
    expect(sesion.esBackoffice()).toBe(true);
    sesion.contrasenaDebil.set(true);
    manejador(falso)('SIGNED_OUT', null);
    expect(sesion.usuario()).toBeNull();
    expect(sesion.rol()).toBeNull();
    expect(sesion.contrasenaDebil()).toBe(false);
  });
});

describe('SesionService — aviso al cerrar la sesión o cambiar de cuenta', () => {
  function conAviso(usuario: UsuarioFalso | null) {
    const falso = clienteFalso({ usuario, roles: { 'u-val': 'validador', 'u-otra': 'validador' } });
    const sesion = configurar(falso);
    const limpiar = vi.fn();
    TestBed.inject(CicloSesionService).alCambiarDeUsuario(limpiar);
    return { falso, sesion, limpiar };
  }

  it('SIGNED_OUT (también el que llega de otra pestaña) avisa una vez a los servicios con datos de la sesión', async () => {
    const { falso, sesion, limpiar } = conAviso({ id: 'u-val', is_anonymous: false });
    await sesion.listo();
    expect(limpiar).not.toHaveBeenCalled();
    manejador(falso)('SIGNED_OUT', null);
    expect(limpiar).toHaveBeenCalledTimes(1);
    manejador(falso)('SIGNED_OUT', null);
    expect(limpiar).toHaveBeenCalledTimes(1);
  });

  it('cerrarSesion avisa; pasar a otro uid avisa; el mismo uid (conversión, refresco) no', async () => {
    const { falso, sesion, limpiar } = conAviso({ id: 'u-val', is_anonymous: false });
    await sesion.listo();
    manejador(falso)('TOKEN_REFRESHED', { user: { id: 'u-val', is_anonymous: false } });
    manejador(falso)('USER_UPDATED', { user: { id: 'u-val', is_anonymous: false, email: 'x@example.com' } });
    await vi.waitFor(() => expect(sesion.usuario()?.email).toBe('x@example.com'));
    expect(limpiar).not.toHaveBeenCalled();
    manejador(falso)('SIGNED_IN', { user: { id: 'u-otra', is_anonymous: false } });
    await vi.waitFor(() => expect(sesion.uid()).toBe('u-otra'));
    expect(limpiar).toHaveBeenCalledTimes(1);
    await sesion.cerrarSesion();
    expect(limpiar).toHaveBeenCalledTimes(2);
  });

  it('crear la primera sesión (anónima al reportar) no avisa', async () => {
    const { sesion, limpiar } = conAviso(null);
    await sesion.asegurarSesion();
    expect(sesion.uid()).toBe('anon-1');
    expect(limpiar).not.toHaveBeenCalled();
  });
});

describe('SesionService — traspaso desde el portal (DA-40)', () => {
  function montar(pendiente: boolean, resultado: 'ok' | 'rechazado', conflicto: ConflictoTraspaso | 'rechazado' | null = null) {
    const falso = clienteFalso({ usuario: { id: 'u-val', is_anonymous: false }, roles: { 'u-val': 'validador' } });
    const orden: string[] = [];
    falso.mocks.auth.getSession.mockImplementation(async () => {
      orden.push('getSession');
      return { data: { session: { user: { id: 'u-val', is_anonymous: false } } }, error: null } as never;
    });
    const traspaso = {
      pendiente: vi.fn(() => pendiente),
      comprobar: vi.fn(async () => {
        orden.push('comprobar');
        return conflicto;
      }),
      descartarPendiente: vi.fn(() => orden.push('descartarPendiente')),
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
    expect(orden).toEqual(['comprobar', 'aplicar', 'getSession']);
    expect(sesion.traspaso()).toBe('ok');
    expect(sesion.rol()).toBe('validador');
  });

  it('con una sesión de otra cuenta no aplica el fragmento: queda en «confirmar» con las dos cuentas', async () => {
    const conflicto = { actual: 'validadora@qtpillo.test', entrante: 'otra@qtpillo.test' };
    const { sesion, traspaso, orden } = montar(true, 'ok', conflicto);
    await sesion.listo();
    expect(traspaso.aplicar).not.toHaveBeenCalled();
    expect(orden).toEqual(['comprobar', 'getSession']);
    expect(sesion.traspaso()).toBe('confirmar');
    expect(sesion.conflictoTraspaso()).toEqual(conflicto);
    expect(sesion.uid()).toBe('u-val');
  });

  it('confirmarTraspaso aplica el fragmento y relee la sesión; rechazarTraspaso lo descarta sin tocar Auth', async () => {
    const conflicto = { actual: 'validadora@qtpillo.test', entrante: 'otra@qtpillo.test' };
    const a = montar(true, 'ok', conflicto);
    await a.sesion.listo();
    await a.sesion.confirmarTraspaso();
    expect(a.traspaso.aplicar).toHaveBeenCalledWith(a.falso.cliente.auth);
    expect(a.orden).toEqual(['comprobar', 'getSession', 'aplicar', 'getSession']);
    expect(a.sesion.traspaso()).toBe('ok');
    expect(a.sesion.conflictoTraspaso()).toBeNull();

    TestBed.resetTestingModule();
    const b = montar(true, 'ok', conflicto);
    await b.sesion.listo();
    b.sesion.rechazarTraspaso();
    expect(b.traspaso.descartarPendiente).toHaveBeenCalledTimes(1);
    expect(b.traspaso.aplicar).not.toHaveBeenCalled();
    expect(b.sesion.traspaso()).toBe('ninguno');
    expect(b.sesion.conflictoTraspaso()).toBeNull();
    expect(b.falso.mocks.auth.signOut).not.toHaveBeenCalled();
    // Fuera de «confirmar» no hacen nada.
    await b.sesion.confirmarTraspaso();
    expect(b.traspaso.aplicar).not.toHaveBeenCalled();
  });

  it('un token que Auth no reconoce con una sesión abierta queda «rechazado» sin aplicar', async () => {
    const { sesion, traspaso } = montar(true, 'ok', 'rechazado');
    await sesion.listo();
    expect(traspaso.aplicar).not.toHaveBeenCalled();
    expect(sesion.traspaso()).toBe('rechazado');
    expect(sesion.uid()).toBe('u-val');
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
