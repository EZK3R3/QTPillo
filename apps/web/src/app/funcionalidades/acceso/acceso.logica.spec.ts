import { ErrorCaptcha } from '../../compartido/captcha/captcha.logica';
import { correoValido, destinoSeguro, traducirErrorAcceso } from './acceso.logica';

describe('destinoSeguro (sin redirección abierta)', () => {
  it('acepta rutas internas con parámetros', () => {
    expect(destinoSeguro('/backoffice/abc?x=1')).toBe('/backoffice/abc?x=1');
    expect(destinoSeguro('/backoffice/admin')).toBe('/backoffice/admin');
  });

  it('rechaza dominios externos, esquemas, barras invertidas, control y bucles a /entrar', () => {
    for (const malo of ['https://malo.example', '//malo.example', '/\\malo.example', 'javascript:alert(1)', '/javascript:x', 'backoffice', '/ok\nmal', '/entrar', '/entrar?volver=/x', '', null, undefined]) {
      expect(destinoSeguro(malo)).toBe('/backoffice');
    }
  });
});

describe('correoValido', () => {
  it('valida la forma mínima', () => {
    expect(correoValido(' validador@qtpillo.dev ')).toBe(true);
    expect(correoValido('sin-arroba')).toBe(false);
    expect(correoValido('a@b')).toBe(false);
  });
});

describe('traducirErrorAcceso', () => {
  it('credenciales inválidas, correo sin confirmar, usuario inexistente y código vencido dan el mismo mensaje', () => {
    const a = traducirErrorAcceso({ message: 'Invalid login credentials', status: 400, code: 'invalid_credentials' });
    const b = traducirErrorAcceso({ message: 'Email not confirmed', status: 400, code: 'email_not_confirmed' });
    const c = traducirErrorAcceso({ message: 'Signups not allowed for otp', status: 422 });
    const d = traducirErrorAcceso({ message: 'Token has expired or is invalid', status: 403, code: 'otp_expired' });
    const e = traducirErrorAcceso({ message: 'A user with this email address has already been registered', code: 'email_exists' });
    expect(a).toEqual(b);
    expect(a).toEqual(c);
    expect(a).toEqual(d);
    expect(a).toEqual(e);
    expect(a.codigo).toBe('ACC-CREDENCIALES');
    expect(a.mensaje).not.toMatch(/existe|registrad/i);
  });

  it('límite de intentos, red y desconocido', () => {
    expect(traducirErrorAcceso({ status: 429, message: 'Too many' }).codigo).toBe('ACC-LIMITE');
    expect(traducirErrorAcceso({ name: 'AuthRetryableFetchError', message: 'Failed to fetch' }).codigo).toBe('ACC-RED');
    expect(traducirErrorAcceso(new TypeError('Failed to fetch')).codigo).toBe('ACC-RED');
    const desconocido = traducirErrorAcceso({ status: 500, message: 'relation "x" does not exist' });
    expect(desconocido.codigo).toBe('ACC-DESC');
    expect(desconocido.mensaje).not.toContain('relation');
  });

  it('los errores del CAPTCHA conservan su código CAP-* y su mensaje humano (DA-19)', () => {
    expect(traducirErrorAcceso(new ErrorCaptcha('CAP-CARGA'))).toEqual({ codigo: 'CAP-CARGA', mensaje: new ErrorCaptcha('CAP-CARGA').mensajeHumano });
    expect(traducirErrorAcceso({ code: 'captcha_failed', message: 'captcha protection: request disallowed', status: 400 }).codigo).toBe('CAP-RECHAZADO');
  });
});
