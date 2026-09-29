import { VERSION_POLITICA_PRIVACIDAD } from '../../compartido/privacidad/privacidad.logica';
import * as credenciales from '../credenciales/credenciales.logica';
import { VERSION_TERMINOS } from '../legal/contenido/version-terminos';
import {
  DESCRIPCION_CUENTA,
  MENSAJE_CODIGO_FORMATO,
  MENSAJE_CODIGO_INVALIDO,
  MENSAJE_CORREO_CONFIRMADO,
  MENSAJE_CORREO_INVALIDO,
  MENSAJE_ENLACE_INVALIDO,
  TEXTO_ENLACE_O_CODIGO,
  TEXTO_INVITACION_CUENTA,
  aceptacionActual,
  enmascararCorreo,
  estadoCuenta,
  modoCrearCuenta,
  normalizarCodigo,
  textoCuentaLista,
  textoEsperaReenvio,
  textoInvitacion,
  transicionCuenta,
  validarCorreo,
  type ErrorCuentaHumano,
  type EstadoCuenta,
  type InstanteSesion,
} from './cuenta.logica';

/** DA-18 / DA-76 — lógica pura de la cuenta ciudadana: estados, modos de alta, textos, aceptación y transiciones. */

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

  it('cada estado tiene descripción sin score, señales ni payload, y ninguna habla de enlaces sin contraseña', () => {
    for (const texto of Object.values(DESCRIPCION_CUENTA)) {
      expect(texto.length).toBeGreaterThan(10);
      expect(texto).not.toMatch(/score|señal|payload|umbral|peso|sin contraseña|vincul/i);
    }
    expect(DESCRIPCION_CUENTA.con_correo).toContain('tu correo y tu contraseña');
    expect(DESCRIPCION_CUENTA.sin_sesion).toContain('nunca al abrir esta pantalla');
  });
});

describe('reexportes de credenciales (una sola fuente)', () => {
  it('normalizarCodigo, enmascararCorreo y los mensajes del código y del enlace son los de credenciales.logica', () => {
    expect(normalizarCodigo).toBe(credenciales.normalizarCodigo);
    expect(enmascararCorreo).toBe(credenciales.enmascararCorreo);
    expect(MENSAJE_CODIGO_INVALIDO).toBe(credenciales.MENSAJE_CODIGO_INVALIDO);
    expect(MENSAJE_CODIGO_FORMATO).toBe(credenciales.MENSAJE_CODIGO_FORMATO);
    expect(MENSAJE_ENLACE_INVALIDO).toBe(credenciales.MENSAJE_ENLACE_INVALIDO);
  });

  it('normalizarCodigo sigue aceptando 6 dígitos y rechazando el resto con ACC-CODIGO-FORMATO', () => {
    expect(normalizarCodigo(' 123-456 ')).toEqual({ valido: true, codigo: '123456' });
    const malo = normalizarCodigo('12ab');
    expect(malo.valido).toBe(false);
    if (!malo.valido) expect(malo.error).toEqual({ codigo: 'ACC-CODIGO-FORMATO', mensaje: MENSAJE_CODIGO_FORMATO });
    expect(enmascararCorreo('persona@example.com')).toBe('p***a@example.com');
  });

  it('ErrorCuentaHumano admite los códigos de credenciales (contraseña, sesión y CAPTCHA)', () => {
    const errores: ErrorCuentaHumano[] = [
      credenciales.errorCredenciales('ACC-CONTRASENA-ACTUAL'),
      credenciales.errorCredenciales('ACC-AUTORIZACION'),
      { codigo: 'CAP-FALLO', mensaje: 'x' },
    ];
    expect(errores.map((e) => e.codigo)).toEqual(['ACC-CONTRASENA-ACTUAL', 'ACC-AUTORIZACION', 'CAP-FALLO']);
  });
});

describe('validarCorreo', () => {
  it('acepta nombre@dominio.tld (con espacios alrededor) y rechaza lo demás con ACC-DATOS sin llamar a Auth', () => {
    expect(validarCorreo('persona@example.com')).toBeNull();
    expect(validarCorreo('  persona@example.com  ')).toBeNull();
    for (const malo of ['', 'persona', 'persona@', 'persona@example', 'a b@example.com', null, undefined]) {
      expect(validarCorreo(malo)).toEqual({ codigo: 'ACC-DATOS', mensaje: MENSAJE_CORREO_INVALIDO });
    }
  });
});

describe('modoCrearCuenta', () => {
  it('sin sesión → alta; anónima o con el correo por confirmar → conversión; con cuenta → ya_tiene', () => {
    const casos: readonly (readonly [EstadoCuenta, string])[] = [
      ['sin_sesion', 'alta'],
      ['anonima', 'conversion'],
      ['pendiente_confirmacion', 'conversion'],
      ['con_correo', 'ya_tiene'],
      ['personal', 'ya_tiene'],
    ];
    for (const [estado, modo] of casos) expect(modoCrearCuenta(estado)).toBe(modo);
  });
});

describe('aceptacionActual', () => {
  it('son las versiones vigentes de los Términos y de la Política, solo esas dos claves', () => {
    expect(aceptacionActual()).toEqual({ terminos_version: VERSION_TERMINOS, politica_version: VERSION_POLITICA_PRIVACIDAD });
    expect(Object.keys(aceptacionActual()).sort()).toEqual(['politica_version', 'terminos_version']);
  });
});

describe('textoCuentaLista', () => {
  it('alta: la cuenta quedó creada y se entra con correo y contraseña', () => {
    expect(textoCuentaLista('alta', null)).toContain('Tu cuenta quedó creada');
    expect(textoCuentaLista('alta', 5)).toBe(textoCuentaLista('alta', null));
  });

  it('conversión: cuántos reportes conserva la cuenta (E6.1), en singular y plural', () => {
    expect(textoCuentaLista('conversion', 2)).toBe('Tus 2 reportes quedaron guardados con tu cuenta.');
    expect(textoCuentaLista('conversion', 1)).toBe('Tu reporte quedó guardado con tu cuenta.');
    expect(textoCuentaLista('conversion', 0)).toContain('Tu cuenta quedó creada');
  });

  it('conversión sin conteo legible: sin cifras', () => {
    for (const desconocido of [null, -1, 1.5, Number.NaN]) {
      expect(textoCuentaLista('conversion', desconocido)).toBe('Tus reportes quedaron guardados con tu cuenta.');
    }
  });
});

describe('textoEsperaReenvio', () => {
  it('con segundos por esperar lo dice; en 0, negativo o no finito, nada', () => {
    expect(textoEsperaReenvio(60)).toBe('Podrás pedir otro código en 60 s.');
    expect(textoEsperaReenvio(1.2)).toBe('Podrás pedir otro código en 2 s.');
    expect(textoEsperaReenvio(0)).toBe('');
    expect(textoEsperaReenvio(-3)).toBe('');
    expect(textoEsperaReenvio(Number.NaN)).toBe('');
  });
});

describe('textoInvitacion (AC-10 E10.2)', () => {
  it('con la cifra de reportes de la sesión anónima', () => {
    expect(textoInvitacion(7)).toBe('Crea tu cuenta para conservar tus 7 reportes');
    expect(textoInvitacion(1)).toBe('Crea tu cuenta para conservar tu reporte');
  });

  it('sin cifra con 0, desconocido o un valor no entero', () => {
    for (const valor of [0, null, undefined, -2, 2.5]) expect(textoInvitacion(valor)).toBe('Crea tu cuenta para conservar tus reportes');
  });

  it('el cuerpo dice que la cuenta es opcional y usa correo y contraseña', () => {
    expect(TEXTO_INVITACION_CUENTA).toContain('opcional');
    expect(TEXTO_INVITACION_CUENTA).toContain('correo y una contraseña');
  });
});

describe('mensajes literales', () => {
  it('son los del contrato y no revelan si la cuenta existe', () => {
    expect(MENSAJE_CODIGO_INVALIDO).toBe('El código no es válido o venció. Pide uno nuevo.');
    expect(TEXTO_ENLACE_O_CODIGO).toBe('Abre el enlace del correo o escribe el código de 6 dígitos');
    expect(MENSAJE_CORREO_CONFIRMADO).toBe('Correo confirmado. Tus reportes ya están guardados con él.');
    for (const texto of [MENSAJE_CODIGO_INVALIDO, MENSAJE_ENLACE_INVALIDO, MENSAJE_CORREO_INVALIDO]) {
      expect(texto).not.toMatch(/no existe|registrad|inexistente/i);
    }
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
