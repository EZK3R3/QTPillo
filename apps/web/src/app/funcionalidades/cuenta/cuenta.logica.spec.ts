import { ErrorCaptcha } from '../../compartido/captcha/captcha.logica';
import {
  DESCRIPCION_CUENTA,
  MENSAJE_ACCESO_CIUDADANO,
  MENSAJE_ACCESO_PORTADA,
  MENSAJE_CORREO_CONFIRMADO,
  MENSAJE_CODIGO_FORMATO,
  MENSAJE_CODIGO_INVALIDO,
  MENSAJE_ENLACE_INVALIDO,
  MENSAJE_VINCULAR,
  TEXTO_ENLACE_O_CODIGO,
  enmascararCorreo,
  errorDeEnlace,
  estadoCuenta,
  normalizarCodigo,
  resultadoAcceso,
  resultadoCodigo,
  traeSesionEnlace,
  transicionCuenta,
  type InstanteSesion,
} from './cuenta.logica';

/** DA-18 / E7 — lógica pura de la cuenta ciudadana: estados, enmascarado, código de 6 dígitos y mensajes neutros. */

describe('estadoCuenta', () => {
  it('sin usuario es sin_sesion', () => {
    expect(estadoCuenta(null, null)).toBe('sin_sesion');
    expect(estadoCuenta(undefined, 'ciudadano')).toBe('sin_sesion');
  });

  it('anónimo sin correo pendiente es anonima; con new_email es pendiente_confirmacion', () => {
    expect(estadoCuenta({ is_anonymous: true }, 'ciudadano')).toBe('anonima');
    expect(estadoCuenta({ is_anonymous: true }, null)).toBe('anonima');
    expect(estadoCuenta({ is_anonymous: true, new_email: 'persona@example.com' }, 'ciudadano')).toBe('pendiente_confirmacion');
    // Sin la bandera se trata como anónimo, igual que SesionService.esAnonimo.
    expect(estadoCuenta({}, null)).toBe('anonima');
  });

  it('cuenta con correo es con_correo; validador o administrador es personal', () => {
    expect(estadoCuenta({ is_anonymous: false, email: 'persona@example.com' }, 'ciudadano')).toBe('con_correo');
    expect(estadoCuenta({ is_anonymous: false, email: 'persona@example.com' }, null)).toBe('con_correo');
    expect(estadoCuenta({ is_anonymous: false, email: 'v@example.com' }, 'validador')).toBe('personal');
    expect(estadoCuenta({ is_anonymous: false, email: 'a@example.com' }, 'administrador')).toBe('personal');
    // Un rol de backoffice sobre una sesión anónima no existe en la base; por seguridad no se muestra como personal.
    expect(estadoCuenta({ is_anonymous: true }, 'validador')).toBe('anonima');
  });

  it('cada estado tiene descripción sin score, señales ni payload', () => {
    for (const texto of Object.values(DESCRIPCION_CUENTA)) {
      expect(texto.length).toBeGreaterThan(10);
      expect(texto).not.toMatch(/score|señal|payload|umbral|peso/i);
    }
  });
});

describe('enmascararCorreo', () => {
  it('conserva la primera y la última letra del usuario y el dominio completo', () => {
    expect(enmascararCorreo('persona@example.com')).toBe('p***a@example.com');
    expect(enmascararCorreo('  Ana.Maria@correo.gov.co ')).toBe('A***a@correo.gov.co');
  });

  it('con usuarios de una o dos letras no repite letras y sin arroba devuelve ***', () => {
    expect(enmascararCorreo('ab@x.co')).toBe('a***@x.co');
    expect(enmascararCorreo('a@x.co')).toBe('a***@x.co');
    expect(enmascararCorreo('sin-arroba')).toBe('***');
    expect(enmascararCorreo('@dominio.com')).toBe('***');
    expect(enmascararCorreo('')).toBe('***');
    expect(enmascararCorreo(null)).toBe('***');
    expect(enmascararCorreo(undefined)).toBe('***');
  });
});

describe('normalizarCodigo', () => {
  it('acepta exactamente 6 dígitos, tolerando espacios y guiones al escribir', () => {
    expect(normalizarCodigo('123456')).toEqual({ valido: true, codigo: '123456' });
    expect(normalizarCodigo(' 123 456 ')).toEqual({ valido: true, codigo: '123456' });
    expect(normalizarCodigo('123-456')).toEqual({ valido: true, codigo: '123456' });
  });

  it('rechaza sin llamar a Auth cualquier otra cosa con ACC-CODIGO-FORMATO', () => {
    for (const malo of ['12345', '1234567', 'abcdef', '12345a', '', '１２３４５６']) {
      const resultado = normalizarCodigo(malo);
      expect(resultado.valido).toBe(false);
      if (!resultado.valido) expect(resultado.error).toEqual({ codigo: 'ACC-CODIGO-FORMATO', mensaje: MENSAJE_CODIGO_FORMATO });
    }
  });
});

describe('mensajes literales (anexo §2.5)', () => {
  it('son los del contrato y no revelan si la cuenta existe', () => {
    expect(MENSAJE_ACCESO_CIUDADANO).toBe('Si ese correo guarda tus reportes, te enviamos un enlace y un código para entrar. Puede tardar unos minutos.');
    expect(MENSAJE_VINCULAR).toBe('Te enviamos un enlace y un código para confirmar el correo. Si no llega, puede que ese correo ya tenga reportes: entra con él.');
    expect(MENSAJE_CODIGO_INVALIDO).toBe('El código no es válido o venció. Pide uno nuevo.');
    expect(TEXTO_ENLACE_O_CODIGO).toBe('Abre el enlace del correo o escribe el código de 6 dígitos');
    expect(MENSAJE_CORREO_CONFIRMADO).toBe('Correo confirmado. Tus reportes ya están guardados con él.');
    for (const texto of [MENSAJE_ACCESO_CIUDADANO, MENSAJE_VINCULAR, MENSAJE_CODIGO_INVALIDO, MENSAJE_ENLACE_INVALIDO]) {
      expect(texto).not.toMatch(/no existe|registrad|inexistente/i);
    }
  });
});

describe('resultadoAcceso (E7.3)', () => {
  const credenciales = { message: 'Invalid login credentials', status: 400, code: 'invalid_credentials' };
  const sinCuenta = { message: 'Signups not allowed for otp', status: 422, code: 'otp_disabled' };
  const correoExistente = { message: 'A user with this email address has already been registered', status: 422, code: 'email_exists' };

  it('sin error, credenciales inválidas, cuenta inexistente o correo existente dan el mismo mensaje neutro', () => {
    const esperado = { tipo: 'enviado', mensaje: MENSAJE_ACCESO_CIUDADANO };
    expect(resultadoAcceso(null)).toEqual(esperado);
    expect(resultadoAcceso(undefined)).toEqual(esperado);
    expect(resultadoAcceso(credenciales)).toEqual(esperado);
    expect(resultadoAcceso(sinCuenta)).toEqual(esperado);
    expect(resultadoAcceso(correoExistente)).toEqual(esperado);
  });

  it('en la portada (DA-47) cuenta nueva, existente, credenciales o límite dan el mismo texto, que no revela la cuenta', () => {
    const limite = { message: 'Email rate limit exceeded', status: 429, code: 'over_email_send_rate_limit' };
    const esperado = { tipo: 'enviado', mensaje: MENSAJE_ACCESO_PORTADA };
    for (const error of [null, credenciales, sinCuenta, correoExistente, limite]) expect(resultadoAcceso(error, MENSAJE_ACCESO_PORTADA)).toEqual(esperado);
    expect(MENSAJE_ACCESO_PORTADA).not.toMatch(/no existe|registrad|inexistente|ya tienes|ya existe/i);
  });

  it('al vincular usa el mensaje neutro de vincular', () => {
    expect(resultadoAcceso(correoExistente, MENSAJE_VINCULAR)).toEqual({ tipo: 'enviado', mensaje: MENSAJE_VINCULAR });
    expect(resultadoAcceso(null, MENSAJE_VINCULAR)).toEqual({ tipo: 'enviado', mensaje: MENSAJE_VINCULAR });
  });

  it('el límite de envío de correos no se distingue de una cuenta inexistente: mismo tipo y mismo mensaje', () => {
    const limite = { message: 'Email rate limit exceeded', status: 429, code: 'over_email_send_rate_limit' };
    expect(resultadoAcceso(limite)).toEqual(resultadoAcceso(sinCuenta));
    expect(resultadoAcceso(limite)).toEqual({ tipo: 'enviado', mensaje: MENSAJE_ACCESO_CIUDADANO });
    expect(resultadoAcceso({ status: 429, message: 'Too many requests' })).toEqual(resultadoAcceso(sinCuenta));
    // Al vincular: el límite del envío no se distingue del correo que ya tiene cuenta.
    expect(resultadoAcceso(limite, MENSAJE_VINCULAR)).toEqual(resultadoAcceso(correoExistente, MENSAJE_VINCULAR));
    expect(resultadoAcceso(limite, MENSAJE_VINCULAR)).toEqual({ tipo: 'enviado', mensaje: MENSAJE_VINCULAR });
  });

  it('red, configuración, CAPTCHA y desconocido conservan su mensaje', () => {
    expect(resultadoAcceso(new TypeError('Failed to fetch'))).toMatchObject({ tipo: 'error', codigo: 'ACC-RED' });
    expect(resultadoAcceso({ codigo: 'ACC-CONFIG', mensaje: 'Sin Supabase configurado.' })).toEqual({ tipo: 'error', codigo: 'ACC-CONFIG', mensaje: 'Sin Supabase configurado.' });
    expect(resultadoAcceso(new ErrorCaptcha('CAP-CARGA'))).toMatchObject({ tipo: 'error', codigo: 'CAP-CARGA' });
    expect(resultadoAcceso({ code: 'captcha_failed', message: 'captcha protection: request disallowed', status: 400 })).toMatchObject({ tipo: 'error', codigo: 'CAP-RECHAZADO' });
    const desconocido = resultadoAcceso({ status: 500, message: 'relation "x" does not exist' });
    expect(desconocido).toMatchObject({ tipo: 'error', codigo: 'ACC-DESC' });
    expect(desconocido.mensaje).not.toContain('relation');
  });
});

describe('resultadoCodigo', () => {
  it('código inválido, vencido o de una cuenta inexistente dan el mismo mensaje', () => {
    const esperado = { codigo: 'ACC-CODIGO', mensaje: MENSAJE_CODIGO_INVALIDO };
    expect(resultadoCodigo({ message: 'Token has expired or is invalid', status: 403, code: 'otp_expired' })).toEqual(esperado);
    expect(resultadoCodigo({ message: 'Invalid login credentials', status: 400, code: 'invalid_credentials' })).toEqual(esperado);
    expect(resultadoCodigo({ message: 'User not found', status: 404, code: 'user_not_found' })).toEqual(esperado);
    expect(resultadoCodigo({ status: 422, message: 'Signups not allowed for otp' })).toEqual(esperado);
  });

  it('límite, red, configuración, CAPTCHA y desconocido conservan su mensaje', () => {
    expect(resultadoCodigo({ status: 429, message: 'Too many requests' }).codigo).toBe('ACC-LIMITE');
    expect(resultadoCodigo({ name: 'AuthRetryableFetchError', message: 'Failed to fetch' }).codigo).toBe('ACC-RED');
    expect(resultadoCodigo({ codigo: 'ACC-CONFIG', mensaje: 'Sin Supabase.' })).toEqual({ codigo: 'ACC-CONFIG', mensaje: 'Sin Supabase.' });
    expect(resultadoCodigo(new ErrorCaptcha('CAP-FALLO'))).toMatchObject({ codigo: 'CAP-FALLO' });
    expect(resultadoCodigo({ status: 500, message: 'boom' })).toMatchObject({ codigo: 'ACC-DESC' });
  });
});

describe('errorDeEnlace y traeSesionEnlace (vuelta del enlace mágico, flujo implícito)', () => {
  it('sin error en el fragmento devuelve null; con access_token trae sesión', () => {
    expect(errorDeEnlace('')).toBeNull();
    expect(errorDeEnlace('#access_token=abc&refresh_token=def&type=magiclink')).toBeNull();
    expect(traeSesionEnlace('#access_token=abc&refresh_token=def')).toBe(true);
    expect(traeSesionEnlace('#type=magiclink&access_token=abc')).toBe(true);
    expect(traeSesionEnlace('#error=access_denied')).toBe(false);
    expect(traeSesionEnlace('')).toBe(false);
  });

  it('un enlace vencido o ya usado se explica sin jerga y sin decir si la cuenta existe', () => {
    const vencido = errorDeEnlace('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
    expect(vencido).toEqual({ codigo: 'ACC-CODIGO', mensaje: MENSAJE_ENLACE_INVALIDO });
    expect(errorDeEnlace('error=access_denied&error_description=Otra+cosa')).toEqual({ codigo: 'ACC-CODIGO', mensaje: MENSAJE_ENLACE_INVALIDO });
    expect(errorDeEnlace('#error_code=otp_expired')).toEqual({ codigo: 'ACC-CODIGO', mensaje: MENSAJE_ENLACE_INVALIDO });
  });

  it('otro error de Auth en el fragmento es ACC-DESC con mensaje neutro', () => {
    const otro = errorDeEnlace('#error=server_error&error_code=unexpected_failure&error_description=Database+error');
    expect(otro?.codigo).toBe('ACC-DESC');
    expect(otro?.mensaje).not.toContain('Database');
  });
});

describe('transicionCuenta (el padre reacciona a la sesión, E7.2)', () => {
  const sinSesion: InstanteSesion = { conCuenta: false, uid: null };
  const anonima = (uid: string): InstanteSesion => ({ conCuenta: false, uid });
  const cuenta = (uid: string): InstanteSesion => ({ conCuenta: true, uid });

  it('la misma sesión anónima (o pendiente de confirmar) que pasa a cuenta confirmó su correo', () => {
    expect(transicionCuenta(anonima('u-1'), cuenta('u-1'))).toBe('correo_confirmado');
  });

  it('una cuenta con otro uid, o desde sin sesión, es entrar con la cuenta', () => {
    expect(transicionCuenta(sinSesion, cuenta('u-2'))).toBe('entro_con_cuenta');
    expect(transicionCuenta(anonima('u-1'), cuenta('u-2'))).toBe('entro_con_cuenta');
  });

  it('seguir con cuenta, perderla o cambiar entre sesiones sin cuenta no es una transición', () => {
    expect(transicionCuenta(cuenta('u-1'), cuenta('u-1'))).toBeNull();
    expect(transicionCuenta(cuenta('u-1'), cuenta('u-2'))).toBeNull();
    expect(transicionCuenta(cuenta('u-1'), sinSesion)).toBeNull();
    expect(transicionCuenta(sinSesion, anonima('u-1'))).toBeNull();
    expect(transicionCuenta(anonima('u-1'), anonima('u-1'))).toBeNull();
  });
});
