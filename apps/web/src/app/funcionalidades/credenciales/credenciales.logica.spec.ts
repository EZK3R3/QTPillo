import {
  AuthApiError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
  AuthUnknownError,
  AuthWeakPasswordError,
} from '@supabase/supabase-js';
import { vi } from 'vitest';

import { ErrorCaptcha } from '../../compartido/captcha/captcha.logica';
import type { RolUsuario } from '../../compartido/clientes/sesion.service';
import type { Superficie } from '../../compartido/superficie/superficie';
import { CONTRASENAS_COMUNES } from './contrasenas-comunes';
import {
  BYTES_MAXIMOS_CONTRASENA,
  DESTINO_CUENTA,
  DESTINO_PERSONAL,
  ESPERA_REENVIO_S,
  ETIQUETAS_ESTADO_COMPROBACION,
  LONGITUD_MINIMA_CONTRASENA,
  MENSAJES_ENVIO_NEUTRO,
  MENSAJES_ERROR,
  MENSAJE_CODIGO_FORMATO,
  MENSAJE_CODIGO_INVALIDO,
  MENSAJE_CONTRASENA_CORREO,
  MENSAJE_CONTRASENA_VACIA,
  MENSAJE_ENLACE_INCOMPLETO,
  MENSAJE_ENLACE_INVALIDO,
  MENSAJE_ENVIO_NEUTRO_ALTA,
  MENSAJE_ENVIO_NEUTRO_CONVERSION,
  MENSAJE_ENVIO_NEUTRO_RECUPERACION,
  MENSAJE_PROTEGER_CUENTA,
  PATRON_TOKEN_HASH,
  RUTAS_DE_CREDENCIALES,
  RUTA_RECUPERAR_CONTRASENA,
  TEXTOS_COMPROBACION,
  avisoOtraCuenta,
  bytesUtf8,
  cargarContrasenasComunes,
  comprobacionesContrasena,
  contarCaracteres,
  crearCargadorComunes,
  destinoCuenta,
  destinoTrasAcceso,
  enmascararCorreo,
  errorCredenciales,
  esErrorDeContrasenaNueva,
  esContrasenaComun,
  esContrasenaDelCorreo,
  esRutaDeCredenciales,
  estadoProtegerCuenta,
  leerEnlaceCorreo,
  leerEstadoRecuperar,
  mismoCorreo,
  normalizarCodigo,
  normalizarParaComparar,
  redireccionCorreo,
  resultadoComprobacionContrasena,
  resultadoEnvioNeutro,
  segundosParaReenviar,
  textoReemplazo,
  traducirErrorContrasena,
  traducirErrorEntrada,
  traducirErrorVerificacion,
  validarContrasenaNueva,
  type CodigoErrorAcc,
  type FlujoEnvio,
} from './credenciales.logica';

/** DA-76 — lógica pura de las credenciales: contraseña, enlaces, redirección, destinos, reemplazo y mapa de errores. */

const COMUNES: ReadonlySet<string> = new Set(CONTRASENAS_COMUNES);
const HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c'; // 56 hex, como el token_hash de Auth
const CORREO = 'persona@example.com';
/** Una contraseña larga y rara (frase de palabras), válida con cualquier correo del spec. */
const BUENA = 'caballo correcto batería grapa';
/** Texto ASCII no repetitivo del largo pedido, para medir los límites en bytes. */
const ascii = (largo: number) => 'Mi bus pasa por la carrera 43A a las 6:15 y llega tarde al trabajo cada lunes de lluvia sin falta'.slice(0, largo);
/** 18 emojis distintos, no consecutivos (4 bytes cada uno): 72 bytes. */
const EMOJIS = String.fromCodePoint(
  0x1f697, 0x1f6a6, 0x1f6d1, 0x1f4f7, 0x1f308, 0x1f511, 0x1f9ed, 0x1f422, 0x1f407, 0x1f34b, 0x1f347, 0x1f388, 0x1f3b2, 0x1fa81, 0x1f9e9, 0x1f6f5,
  0x1f6b2, 0x1f40c,
);
const bytesSegunNavegador = (texto: string) => new TextEncoder().encode(texto).length;
/** Emojis con escapes explícitos: 😀 (1 punto de código) y 👩‍💻 (mujer + ZWJ + computador: 3 puntos). */
const CARITA = '\u{1F600}';
const PROGRAMADORA = String.fromCodePoint(0x1f469, 0x200d, 0x1f4bb);
/** Siete emojis distintos: 7 caracteres y 28 bytes. */
const SIETE_EMOJIS = String.fromCodePoint(0x1f600, 0x1f697, 0x1f4f7, 0x1f308, 0x1f511, 0x1f9ed, 0x1f422);
/** «PASSWORD123» en ancho completo y «123456» en dígitos de ancho completo. */
const ANCHO_COMPLETO = 'ＰＡＳＳＷＯＲＤ１２３';
const DIGITOS_ANCHO_COMPLETO = '１２３４５６';

describe('constantes (DA-76)', () => {
  it('8 caracteres, 72 bytes y 60 s entre envíos', () => {
    expect(LONGITUD_MINIMA_CONTRASENA).toBe(8);
    expect(BYTES_MAXIMOS_CONTRASENA).toBe(72);
    expect(ESPERA_REENVIO_S).toBe(60);
    expect(DESTINO_CUENTA).toBe('/mis-reportes');
    expect(DESTINO_PERSONAL).toBe('/backoffice');
  });

  it('RUTAS_DE_CREDENCIALES son las cinco páginas de credenciales más /entrar', () => {
    expect([...RUTAS_DE_CREDENCIALES].sort()).toEqual(
      ['/confirmar-correo', '/crear-cuenta', '/entrar', '/ingresar', '/recuperar-contrasena', '/restablecer-contrasena'].sort(),
    );
  });
});

describe('bytesUtf8 y contarCaracteres', () => {
  it('cuenta 1 byte por ASCII, 2 por la ñ y las tildes, 3 por el resto del BMP y 4 por un emoji', () => {
    expect(bytesUtf8('')).toBe(0);
    expect(bytesUtf8(null)).toBe(0);
    expect(bytesUtf8(undefined)).toBe(0);
    expect(bytesUtf8('abc')).toBe(3);
    expect(bytesUtf8('\u00F1')).toBe(2); // ñ
    expect(bytesUtf8('\u00C1')).toBe(2); // Á
    expect(bytesUtf8('contrase\u00F1a')).toBe(11);
    expect(bytesUtf8('a\u0301')).toBe(3); // á descompuesta: la letra y la tilde combinante
    expect(bytesUtf8('\u20AC')).toBe(3); // €
    expect(bytesUtf8('\u4E2D')).toBe(3); // 中
    expect(bytesUtf8(CARITA)).toBe(4);
    expect(bytesUtf8(PROGRAMADORA)).toBe(11);
  });

  it('coincide con TextEncoder en todos los casos, también con un sustituto suelto', () => {
    for (const texto of ['', 'abc', '\u00F1and\u00FA', 'a\u0301', '\u20AC\u4E2D', CARITA, PROGRAMADORA, '\ud800', 'x\udfffy', EMOJIS, ascii(72) + '\u00F1']) {
      expect(bytesUtf8(texto)).toBe(bytesSegunNavegador(texto));
    }
  });

  it('contarCaracteres cuenta puntos de código (NIST): un emoji es uno; un emoji compuesto, varios', () => {
    expect(contarCaracteres('')).toBe(0);
    expect(contarCaracteres(null)).toBe(0);
    expect(contarCaracteres('contrase\u00F1a')).toBe(10);
    expect(contarCaracteres(CARITA)).toBe(1);
    expect(contarCaracteres(PROGRAMADORA)).toBe(3);
    expect(contarCaracteres(SIETE_EMOJIS)).toBe(7);
    expect(contarCaracteres(EMOJIS)).toBe(18);
  });

  it('72 bytes exactos y 73: ASCII, con ñ y con emojis', () => {
    expect(bytesUtf8(ascii(72))).toBe(72);
    expect(bytesUtf8(ascii(73))).toBe(73);
    expect(bytesUtf8(ascii(70) + 'ñ')).toBe(72);
    expect(bytesUtf8(ascii(71) + 'ñ')).toBe(73);
    expect(bytesUtf8('ñ'.repeat(36))).toBe(72);
    expect(bytesUtf8(EMOJIS)).toBe(72);
    expect(bytesUtf8(EMOJIS + 'a')).toBe(73);
  });
});

describe('normalizarParaComparar', () => {
  it('quita tildes, mayúsculas, espacios y caracteres de formato; pliega el ancho completo', () => {
    expect(normalizarParaComparar('Contraseña')).toBe('contrasena');
    expect(normalizarParaComparar('  Pass Word  ')).toBe('password');
    expect(normalizarParaComparar('MEDELLÍN')).toBe('medellin');
    expect(normalizarParaComparar(ANCHO_COMPLETO)).toBe('password123');
    expect(normalizarParaComparar('pass\u200bword')).toBe('password');
    expect(normalizarParaComparar('pass\u00a0word\ttab\nfin')).toBe('passwordtabfin');
    expect(normalizarParaComparar('a\u0301rbol')).toBe('arbol');
    expect(normalizarParaComparar(null)).toBe('');
    expect(normalizarParaComparar(undefined)).toBe('');
  });
});

describe('contrasenas-comunes.ts', () => {
  it('tiene como máximo 200 entradas, sin repetir y ya normalizadas', () => {
    expect(CONTRASENAS_COMUNES.length).toBeGreaterThan(100);
    expect(CONTRASENAS_COMUNES.length).toBeLessThanOrEqual(200);
    expect(new Set(CONTRASENAS_COMUNES).size).toBe(CONTRASENAS_COMUNES.length);
    for (const entrada of CONTRASENAS_COMUNES) expect(normalizarParaComparar(entrada)).toBe(entrada);
  });

  it('cada entrada sirve: contraseña completa de 8 o más caracteres, o palabra de 4 o más letras', () => {
    for (const entrada of CONTRASENAS_COMUNES) {
      const util = contarCaracteres(entrada) >= 8 || /^\p{L}{4,}$/u.test(entrada);
      expect(util, entrada).toBe(true);
    }
  });

  it('incluye variantes locales y del servicio, y ninguna tiene forma de clave de almacenamiento', () => {
    for (const entrada of ['colombia123', 'medellin', 'qtpillo', 'quipux', 'contrasena', 'password']) expect(COMUNES.has(entrada)).toBe(true);
    for (const entrada of CONTRASENAS_COMUNES) expect(/^qtpillo[.-]/.test(entrada)).toBe(false);
  });
});

describe('esContrasenaComun', () => {
  it('rechaza las de la lista con mayúsculas, tildes y espacios (E11.1)', () => {
    for (const comun of ['contraseña', 'Contraseña', ' CONTRASEÑA ', 'qtpillo123', 'Qtpillo 123', 'Colombia123', 'p@ssw0rd', 'P@SSW0RD', 'iloveyou']) {
      expect(esContrasenaComun(comun, COMUNES), comun).toBe(true);
    }
  });

  it('rechaza una palabra de la lista con dígitos o símbolos alrededor', () => {
    for (const comun of ['Password1!', 'qtpillo2026', 'Medellín2026', '2026medellin', '!!quipux!!', 'teamo1234', 'juan2026', 'Colombia 2026']) {
      expect(esContrasenaComun(comun, COMUNES), comun).toBe(true);
    }
  });

  it('rechaza secuencias y repeticiones aunque no estén en la lista', () => {
    for (const comun of ['12345678', '87654321', 'abcdefgh', 'hgfedcba', 'aaaaaaaa', '12121212', 'holahola', 'asdfasdf', 'abcd1234', '1234abcd', 'xxxx2026']) {
      expect(esContrasenaComun(comun, new Set()), comun).toBe(true);
    }
  });

  it('una contraseña de solo espacios es común', () => {
    expect(esContrasenaComun('        ', COMUNES)).toBe(true);
    expect(esContrasenaComun('\u200b\u200b\u200b\u200b\u200b\u200b\u200b\u200b', COMUNES)).toBe(true);
  });

  it('acepta frases y contraseñas raras; una palabra común dentro de otra no basta', () => {
    for (const rara of [BUENA, 'MiPerroFirulais2020', 'Tr0ub4dor&3', 'amor!eterno', 'cali2026bonita', 'abcabcab', EMOJIS]) {
      expect(esContrasenaComun(rara, COMUNES), rara).toBe(false);
    }
  });

  it('con menos de 4 caracteres no es secuencia ni repetición: la longitud la juzga su propia comprobación', () => {
    expect(esContrasenaComun('abc', new Set())).toBe(false);
    expect(esContrasenaComun('zz', new Set())).toBe(false);
  });

  it('sin lista solo aplican las reglas', () => {
    expect(esContrasenaComun('contraseña', new Set())).toBe(false);
    expect(esContrasenaComun('12345678', new Set())).toBe(true);
  });
});

describe('esContrasenaDelCorreo', () => {
  it('igual al correo o a su parte local, sin importar mayúsculas ni espacios', () => {
    expect(esContrasenaDelCorreo(CORREO, CORREO)).toBe(true);
    expect(esContrasenaDelCorreo(' Persona@Example.com ', CORREO)).toBe(true);
    expect(esContrasenaDelCorreo('persona', CORREO)).toBe(true);
    expect(esContrasenaDelCorreo('PERSONA', ' Persona@Example.COM ')).toBe(true);
  });

  it('la parte local con dígitos o símbolos alrededor también', () => {
    expect(esContrasenaDelCorreo('juanperez2026', 'juanperez@example.com')).toBe(true);
    expect(esContrasenaDelCorreo('JuanPerez!', 'juanperez@example.com')).toBe(true);
    expect(esContrasenaDelCorreo('juanperez2026', 'juanperez87@example.com')).toBe(true);
    expect(esContrasenaDelCorreo('juan.perez2026', 'juan.perez@example.com')).toBe(true);
  });

  it('no confunde contraseñas distintas, partes locales cortas ni la ausencia de correo', () => {
    expect(esContrasenaDelCorreo('juanperez2026', 'juan.perez@example.com')).toBe(false);
    expect(esContrasenaDelCorreo('ana12345', 'ana@example.com')).toBe(false);
    expect(esContrasenaDelCorreo(BUENA, CORREO)).toBe(false);
    expect(esContrasenaDelCorreo(BUENA, null)).toBe(false);
    expect(esContrasenaDelCorreo(BUENA, '')).toBe(false);
    expect(esContrasenaDelCorreo('', CORREO)).toBe(false);
  });

  it('un correo sin arroba (a medio escribir) se compara entero', () => {
    expect(esContrasenaDelCorreo('juanperez', 'juanperez')).toBe(true);
  });
});

describe('comprobacionesContrasena', () => {
  const estados = (contrasena: string, correo: string | null = CORREO, comunes: ReadonlySet<string> | null = COMUNES) =>
    Object.fromEntries(comprobacionesContrasena(contrasena, correo, comunes).map((c) => [c.id, c.estado]));

  it('en orden longitud, máximo, común y correo, con el texto de cada requisito', () => {
    const lista = comprobacionesContrasena('', CORREO, COMUNES);
    expect(lista.map((c) => c.id)).toEqual(['longitud', 'maximo', 'comun', 'correo']);
    expect(lista.map((c) => c.texto)).toEqual([TEXTOS_COMPROBACION.longitud, TEXTOS_COMPROBACION.maximo, TEXTOS_COMPROBACION.comun, TEXTOS_COMPROBACION.correo]);
  });

  it('vacía (o sin valor desde JavaScript): todas pendientes', () => {
    expect(estados('')).toEqual({ longitud: 'pendiente', maximo: 'pendiente', comun: 'pendiente', correo: 'pendiente' });
    expect(estados(null as unknown as string)).toEqual({ longitud: 'pendiente', maximo: 'pendiente', comun: 'pendiente', correo: 'pendiente' });
  });

  it('una buena contraseña cumple todo', () => {
    expect(estados(BUENA)).toEqual({ longitud: 'cumple', maximo: 'cumple', comun: 'cumple', correo: 'cumple' });
  });

  it('corta, larga, común y el correo fallan cada una la suya', () => {
    expect(estados('1234')).toEqual({ longitud: 'no_cumple', maximo: 'cumple', comun: 'no_cumple', correo: 'cumple' });
    expect(estados(ascii(73))).toMatchObject({ longitud: 'cumple', maximo: 'no_cumple' });
    expect(estados('contraseña')).toMatchObject({ comun: 'no_cumple' });
    expect(estados(CORREO)).toMatchObject({ correo: 'no_cumple' });
  });

  it('sin la lista, «común» queda pendiente salvo que falle por secuencia o repetición', () => {
    expect(estados(BUENA, CORREO, null)).toMatchObject({ comun: 'pendiente' });
    expect(estados('12345678', CORREO, null)).toMatchObject({ comun: 'no_cumple' });
  });

  it('sin correo, «correo» queda pendiente', () => {
    expect(estados(BUENA, null)).toMatchObject({ correo: 'pendiente' });
    expect(estados(BUENA, '   ')).toMatchObject({ correo: 'pendiente' });
  });

  it('las palabras de estado dicen el resultado con texto; pendiente no lleva palabra', () => {
    expect(ETIQUETAS_ESTADO_COMPROBACION).toEqual({ cumple: 'Cumple', no_cumple: 'No cumple', pendiente: '' });
  });
});

describe('validarContrasenaNueva (AC-11, E5.3)', () => {
  const error = (contrasena: string, correo: string | null = CORREO, comunes: ReadonlySet<string> | null = COMUNES) => {
    const resultado = validarContrasenaNueva(contrasena, correo, comunes);
    return resultado.valida ? null : resultado.error;
  };

  it('vacía → ACC-DATOS', () => {
    expect(error('')).toEqual({ codigo: 'ACC-DATOS', mensaje: MENSAJE_CONTRASENA_VACIA });
    expect(error(undefined as unknown as string)).toEqual({ codigo: 'ACC-DATOS', mensaje: MENSAJE_CONTRASENA_VACIA });
  });

  it('7 caracteres → ACC-CONTRASENA-CORTA, aunque ocupen más bytes (cuenta caracteres)', () => {
    for (const corta of ['abc1234', 'ñandú12', SIETE_EMOJIS]) expect(error(corta)?.codigo, corta).toBe('ACC-CONTRASENA-CORTA');
    expect(error('abc1234')).toEqual(errorCredenciales('ACC-CONTRASENA-CORTA'));
  });

  it('72 bytes pasan y 73 → ACC-CONTRASENA-LARGA (ASCII, ñ y emojis)', () => {
    expect(error(ascii(72))).toBeNull();
    expect(error(ascii(70) + 'ñ')).toBeNull();
    expect(error(EMOJIS)).toBeNull();
    expect(error(ascii(73))?.codigo).toBe('ACC-CONTRASENA-LARGA');
    expect(error(ascii(71) + 'ñ')?.codigo).toBe('ACC-CONTRASENA-LARGA');
    expect(error(EMOJIS + 'a')).toEqual(errorCredenciales('ACC-CONTRASENA-LARGA'));
  });

  it('el correo o su parte local → ACC-CONTRASENA-COMUN con su propio mensaje', () => {
    expect(error(CORREO)).toEqual({ codigo: 'ACC-CONTRASENA-COMUN', mensaje: MENSAJE_CONTRASENA_CORREO });
    expect(error('Persona2026', CORREO)).toEqual({ codigo: 'ACC-CONTRASENA-COMUN', mensaje: MENSAJE_CONTRASENA_CORREO });
  });

  it('«12345678», «contraseña», «qtpillo123» → ACC-CONTRASENA-COMUN (E11.1)', () => {
    for (const comun of ['12345678', 'contraseña', 'qtpillo123', 'Colombia2026']) expect(error(comun), comun).toEqual(errorCredenciales('ACC-CONTRASENA-COMUN'));
  });

  it('sin lista (no cargó) quedan las reglas de secuencia y repetición', () => {
    expect(error('contraseña', CORREO, null)).toBeNull();
    expect(error('12345678', CORREO, null)?.codigo).toBe('ACC-CONTRASENA-COMUN');
  });

  it('una frase válida pasa, con o sin correo', () => {
    expect(validarContrasenaNueva(BUENA, CORREO, COMUNES)).toEqual({ valida: true });
    expect(validarContrasenaNueva(BUENA, null, COMUNES)).toEqual({ valida: true });
  });
});

describe('normalizarCodigo', () => {
  it('acepta exactamente 6 dígitos, tolerando espacios y guiones al escribir', () => {
    expect(normalizarCodigo('123456')).toEqual({ valido: true, codigo: '123456' });
    expect(normalizarCodigo(' 123 456 ')).toEqual({ valido: true, codigo: '123456' });
    expect(normalizarCodigo('123-456')).toEqual({ valido: true, codigo: '123456' });
  });

  it('rechaza sin llamar a Auth cualquier otra cosa con ACC-CODIGO-FORMATO', () => {
    for (const malo of ['12345', '1234567', 'abcdef', '12345a', '', DIGITOS_ANCHO_COMPLETO]) {
      const resultado = normalizarCodigo(malo);
      expect(resultado.valido).toBe(false);
      if (!resultado.valido) expect(resultado.error).toEqual({ codigo: 'ACC-CODIGO-FORMATO', mensaje: MENSAJE_CODIGO_FORMATO });
    }
    expect(normalizarCodigo(undefined as unknown as string).valido).toBe(false);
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
    for (const vacio of ['sin-arroba', '@dominio.com', '', null, undefined]) expect(enmascararCorreo(vacio)).toBe('***');
  });
});

describe('segundosParaReenviar', () => {
  const enviado = 1_750_000_000_000;

  it('cuenta hacia atrás desde 60 s y llega a 0', () => {
    expect(segundosParaReenviar(enviado, enviado)).toBe(60);
    expect(segundosParaReenviar(enviado, enviado + 1)).toBe(60);
    expect(segundosParaReenviar(enviado, enviado + 30_000)).toBe(30);
    expect(segundosParaReenviar(enviado, enviado + 59_500)).toBe(1);
    expect(segundosParaReenviar(enviado, enviado + 60_000)).toBe(0);
    expect(segundosParaReenviar(enviado, enviado + 3_600_000)).toBe(0);
  });

  it('sin envío previo se puede reenviar; un reloj que retrocede no alarga la espera', () => {
    expect(segundosParaReenviar(null, enviado)).toBe(0);
    expect(segundosParaReenviar(undefined, enviado)).toBe(0);
    expect(segundosParaReenviar(Number.NaN, enviado)).toBe(0);
    expect(segundosParaReenviar(enviado, enviado - 10_000)).toBe(60);
    expect(segundosParaReenviar(enviado, enviado, 30)).toBe(30);
  });
});

describe('leerEnlaceCorreo (E7.1, E17.3)', () => {
  const invalido = { valido: false, error: { codigo: 'ACC-ENLACE', mensaje: MENSAJE_ENLACE_INCOMPLETO } };
  const CONFIRMAR = ['email', 'email_change', 'invite'] as const;

  it('lee un fragmento válido de recuperación, con o sin #', () => {
    expect(leerEnlaceCorreo(`#token_hash=${HASH}&type=recovery`, ['recovery'])).toEqual({ valido: true, tokenHash: HASH, tipo: 'recovery' });
    expect(leerEnlaceCorreo(`type=recovery&token_hash=${HASH}`, ['recovery'])).toEqual({ valido: true, tokenHash: HASH, tipo: 'recovery' });
  });

  it('confirmar admite email, email_change e invite; un token pkce_ también es válido', () => {
    for (const tipo of CONFIRMAR) expect(leerEnlaceCorreo(`#token_hash=${HASH}&type=${tipo}`, CONFIRMAR)).toMatchObject({ valido: true, tipo });
    expect(leerEnlaceCorreo(`#token_hash=pkce_${HASH}&type=email`, CONFIRMAR)).toMatchObject({ valido: true, tokenHash: `pkce_${HASH}` });
  });

  it('parámetros ajenos se ignoran', () => {
    expect(leerEnlaceCorreo(`#token_hash=${HASH}&type=email&utm=x`, CONFIRMAR)).toMatchObject({ valido: true });
  });

  it('sin fragmento, sin token o sin tipo → ACC-ENLACE', () => {
    for (const hash of ['', '#', null, undefined, '#type=recovery', `#token_hash=${HASH}`, '#token_hash=&type=recovery']) {
      expect(leerEnlaceCorreo(hash, ['recovery'])).toEqual(invalido);
    }
  });

  it('tipo no permitido en la página, en mayúsculas o desconocido → ACC-ENLACE', () => {
    expect(leerEnlaceCorreo(`#token_hash=${HASH}&type=recovery`, CONFIRMAR)).toEqual(invalido);
    expect(leerEnlaceCorreo(`#token_hash=${HASH}&type=email`, ['recovery'])).toEqual(invalido);
    expect(leerEnlaceCorreo(`#token_hash=${HASH}&type=RECOVERY`, ['recovery'])).toEqual(invalido);
    expect(leerEnlaceCorreo(`#token_hash=${HASH}&type=magiclink`, CONFIRMAR)).toEqual(invalido);
  });

  it('token de 16 a 256 caracteres [A-Za-z0-9_-]: más corto, más largo o con otros caracteres → ACC-ENLACE', () => {
    expect(leerEnlaceCorreo(`#token_hash=${'a'.repeat(16)}&type=recovery`, ['recovery']).valido).toBe(true);
    expect(leerEnlaceCorreo(`#token_hash=${'a'.repeat(256)}&type=recovery`, ['recovery']).valido).toBe(true);
    for (const token of ['a'.repeat(15), 'a'.repeat(257), `${HASH}$`, `${HASH}.x`, `${HASH}+x`, `${HASH}%20`, `${HASH}%0A`, `${HASH}%3Cscript%3E`, 'ñ'.repeat(20)]) {
      expect(leerEnlaceCorreo(`#token_hash=${token}&type=recovery`, ['recovery']), token).toEqual(invalido);
    }
    expect(PATRON_TOKEN_HASH.test(`${HASH}\n`)).toBe(false);
  });

  it('parámetros repetidos → ACC-ENLACE, aunque repitan el mismo valor', () => {
    expect(leerEnlaceCorreo(`#token_hash=${HASH}&token_hash=${HASH}&type=recovery`, ['recovery'])).toEqual(invalido);
    expect(leerEnlaceCorreo(`#token_hash=${HASH}&type=recovery&type=recovery`, ['recovery'])).toEqual(invalido);
    expect(leerEnlaceCorreo(`#token_hash=${HASH}&type=email&type=recovery`, ['email', 'recovery'])).toEqual(invalido);
  });

  it('el fragmento de error de Auth no es un enlace válido', () => {
    expect(leerEnlaceCorreo('#error=access_denied&error_code=otp_expired&error_description=x', CONFIRMAR)).toEqual(invalido);
  });
});

describe('redireccionCorreo (origen desnudo, D3)', () => {
  it('https: el origen sin barra final, en minúsculas y sin el puerto por defecto', () => {
    expect(redireccionCorreo('https://app.qtpillo.com')).toBe('https://app.qtpillo.com');
    expect(redireccionCorreo('https://app.qtpillo.com/')).toBe('https://app.qtpillo.com');
    expect(redireccionCorreo('  HTTPS://App.QTPillo.com:443  ')).toBe('https://app.qtpillo.com');
    expect(redireccionCorreo('https://backoffice.qtpillo.com:8443')).toBe('https://backoffice.qtpillo.com:8443');
  });

  it('http solo de loopback (localhost y 127.0.0.1)', () => {
    expect(redireccionCorreo('http://localhost:4200')).toBe('http://localhost:4200');
    expect(redireccionCorreo('http://LOCALHOST:4200/')).toBe('http://localhost:4200');
    expect(redireccionCorreo('http://127.0.0.1:4200')).toBe('http://127.0.0.1:4200');
    expect(redireccionCorreo('http://localhost')).toBe('http://localhost');
  });

  it('http fuera de loopback → null', () => {
    // Esquema partido como en el resto de specs: el gate de URLs sin TLS en src solo admite loopback.
    const http = 'http' + '://';
    for (const host of ['app.qtpillo.com', '192.168.1.10:4200', 'localhost.evil.com', '127.0.0.1.nip.io', '[::1]:4200']) {
      expect(redireccionCorreo(http + host), host).toBeNull();
    }
  });

  it('con ruta, consulta, fragmento o credenciales → null (no es un origen)', () => {
    for (const origen of [
      'https://app.qtpillo.com/mi-cuenta',
      'https://app.qtpillo.com/confirmar-correo',
      'https://app.qtpillo.com?a=1',
      'https://app.qtpillo.com/#token_hash=x',
      'https://usuario:clave@app.qtpillo.com',
      'http://localhost:4200/ingresar',
    ]) {
      expect(redireccionCorreo(origen), origen).toBeNull();
    }
  });

  it('otro esquema, origen opaco o vacío → null', () => {
    for (const origen of ['ftp://app.qtpillo.com', 'javascript:alert(1)', 'data:text/html,x', 'file:///c:/x', 'null', '', '   ', null, undefined, 'app.qtpillo.com']) {
      expect(redireccionCorreo(origen), String(origen)).toBeNull();
    }
  });
});

describe('esRutaDeCredenciales', () => {
  it('reconoce cada página con consulta, fragmento, subruta, barra final, matriz, codificación o mayúsculas', () => {
    for (const ruta of RUTAS_DE_CREDENCIALES) expect(esRutaDeCredenciales(ruta), ruta).toBe(true);
    for (const ruta of ['/ingresar?volver=/x', '/confirmar-correo#token_hash=x', '/crear-cuenta/paso', '/ingresar/', '/ingresar;x=1', '/%69ngresar', '/INGRESAR', ' /entrar ']) {
      expect(esRutaDeCredenciales(ruta), ruta).toBe(true);
    }
  });

  it('no confunde otras rutas', () => {
    for (const ruta of ['/', '/mis-reportes', '/ingresarx', '/mi-cuenta', '', null, undefined, '/%E0%A4%A']) expect(esRutaDeCredenciales(ruta)).toBe(false);
  });
});

describe('destinoCuenta (E2.4)', () => {
  it('sin volver o con uno vacío → /mis-reportes', () => {
    for (const volver of [undefined, null, '', '   ']) expect(destinoCuenta(volver)).toBe('/mis-reportes');
  });

  it('conserva una ruta interna segura', () => {
    expect(destinoCuenta('/mis-reportes/5f0c')).toBe('/mis-reportes/5f0c');
    expect(destinoCuenta('/infracciones?tipo=C.02#tabla')).toBe('/infracciones?tipo=C.02#tabla');
    expect(destinoCuenta(' /mi-cuenta ')).toBe('/mi-cuenta');
    expect(destinoCuenta('/')).toBe('/');
  });

  it('rechaza redirecciones abiertas y esquemas', () => {
    for (const volver of ['//evil.com', '/\\evil.com', 'https://x', 'https://evil.com/mis-reportes', 'javascript:alert(1)', '/javascript:alert(1)', 'mis-reportes', '/a\u0000b', '/a\tb', '/a\nb', '/\u007f']) {
      expect(destinoCuenta(volver), JSON.stringify(volver)).toBe('/mis-reportes');
    }
  });

  it('rechaza las páginas de credenciales (y /entrar) en cualquier forma', () => {
    for (const volver of ['/entrar', '/ingresar', '/crear-cuenta', '/crear-cuenta?volver=/x', '/recuperar-contrasena', '/restablecer-contrasena#token_hash=x', '/confirmar-correo', '/%69ngresar', '/INGRESAR', '/ingresar;a=1']) {
      expect(destinoCuenta(volver), volver).toBe('/mis-reportes');
    }
  });

  it('rechaza las rutas del personal (en el portal saldrían solas al backoffice) y lo que no se puede decodificar', () => {
    for (const volver of ['/backoffice', '/backoffice/expediente/1', '/autorizar-mcp?client_id=x', '/confirmar-decision', '/%E0%A4%A']) {
      expect(destinoCuenta(volver), volver).toBe('/mis-reportes');
    }
  });
});

describe('destinoTrasAcceso (AC-03, E3.4) — rol × superficie × volver', () => {
  const PERSONAL: readonly RolUsuario[] = ['validador', 'administrador'];
  const MALICIOSOS = ['//evil.com', '/\\evil', 'javascript:alert(1)', 'https://evil.com', '/entrar', '/ingresar', '/crear-cuenta?x=1', '/a\u0000b'];

  it.each(['portal', 'todo'] as const)('%s: ciudadano y rol nulo navegan al destino de la cuenta', (superficie) => {
    for (const rol of ['ciudadano', null] as const) {
      expect(destinoTrasAcceso(rol, superficie)).toEqual({ tipo: 'navegar', destino: '/mis-reportes' });
      expect(destinoTrasAcceso(rol, superficie, '/mis-reportes/1')).toEqual({ tipo: 'navegar', destino: '/mis-reportes/1' });
      for (const volver of [...MALICIOSOS, '/backoffice']) expect(destinoTrasAcceso(rol, superficie, volver)).toEqual({ tipo: 'navegar', destino: '/mis-reportes' });
    }
  });

  it.each(['portal', 'todo'] as const)('%s: el personal ve el puente, nunca una redirección', (superficie) => {
    for (const rol of PERSONAL) {
      expect(destinoTrasAcceso(rol, superficie)).toEqual({ tipo: 'puente', destino: '/mis-reportes' });
      expect(destinoTrasAcceso(rol, superficie, '/infracciones')).toEqual({ tipo: 'puente', destino: '/infracciones' });
      for (const volver of [...MALICIOSOS, '/backoffice/metricas']) expect(destinoTrasAcceso(rol, superficie, volver)).toEqual({ tipo: 'puente', destino: '/mis-reportes' });
    }
  });

  it('backoffice: el personal navega a volver seguro o a /backoffice', () => {
    for (const rol of PERSONAL) {
      expect(destinoTrasAcceso(rol, 'backoffice')).toEqual({ tipo: 'navegar', destino: '/backoffice' });
      for (const volver of ['/backoffice/metricas', '/autorizar-mcp?client_id=x', '/verificar/QTP-2026-000001']) {
        expect(destinoTrasAcceso(rol, 'backoffice', volver)).toEqual({ tipo: 'navegar', destino: volver });
      }
      for (const volver of [...MALICIOSOS, '/', '/restablecer-contrasena', '/entrar?volver=/backoffice']) {
        expect(destinoTrasAcceso(rol, 'backoffice', volver)).toEqual({ tipo: 'navegar', destino: '/backoffice' });
      }
    }
  });

  it('backoffice: rol nulo navega (rolGuard relee el rol); ciudadano → sin_acceso', () => {
    expect(destinoTrasAcceso(null, 'backoffice', '/backoffice/metricas')).toEqual({ tipo: 'navegar', destino: '/backoffice/metricas' });
    expect(destinoTrasAcceso(null, 'backoffice')).toEqual({ tipo: 'navegar', destino: '/backoffice' });
    expect(destinoTrasAcceso('ciudadano', 'backoffice', '/backoffice')).toEqual({ tipo: 'sin_acceso' });
  });

  it('ningún destino sale de la app', () => {
    const superficies: readonly Superficie[] = ['portal', 'backoffice', 'todo'];
    for (const superficie of superficies) {
      for (const rol of ['ciudadano', 'validador', 'administrador', null] as const) {
        for (const volver of MALICIOSOS) {
          const resultado = destinoTrasAcceso(rol, superficie, volver);
          if (resultado.tipo !== 'sin_acceso') expect(resultado.destino).toMatch(/^\/(?![/\\])/);
        }
      }
    }
  });
});

describe('textoReemplazo (AC-04)', () => {
  it('sin nada que perder no hay aviso', () => {
    expect(textoReemplazo(0, 0)).toBeNull();
  });

  it('3 reportes y 1 pendiente (E4.1): cuenta los dos', () => {
    const texto = textoReemplazo(1, 3) ?? '';
    expect(texto).toContain('3 reportes y 1 pendiente de envío');
    expect(texto).toContain('el pendiente no podrá enviarse');
    expect(texto).toContain('crea tu cuenta desde esta sesión');
  });

  it('plurales y singulares', () => {
    expect(textoReemplazo(0, 1)).toContain('con 1 reporte. ');
    expect(textoReemplazo(0, 1)).toContain('Para conservarlo,');
    expect(textoReemplazo(0, 3)).toContain('con 3 reportes. ');
    expect(textoReemplazo(0, 3)).toContain('su revisión sigue igual');
    expect(textoReemplazo(1, 0)).toContain('1 reporte pendiente de envío');
    expect(textoReemplazo(1, 0)).toContain('no podrá enviarse');
    expect(textoReemplazo(1, 0)).toContain('se envíe');
    expect(textoReemplazo(2, 0)).toContain('2 reportes pendientes de envío');
    expect(textoReemplazo(2, 0)).toContain('no podrán enviarse');
    expect(textoReemplazo(2, 3)).toContain('3 reportes y 2 pendientes de envío');
    expect(textoReemplazo(2, 3)).toContain('los pendientes no podrán enviarse');
  });

  it('con un conteo desconocido avisa sin cifras', () => {
    for (const [pendientes, reportes] of [
      [null, 3],
      [1, null],
      [null, null],
      [undefined, 0],
      [-1, 2],
      [1.5, 0],
      [Number.NaN, 0],
    ] as const) {
      const texto = textoReemplazo(pendientes, reportes);
      expect(texto).toContain('puede tener reportes o envíos pendientes');
      expect(texto).not.toMatch(/\d/);
    }
  });

  it('no acusa ni usa signos de admiración', () => {
    for (const [p, r] of [
      [1, 3],
      [0, 1],
      [2, 0],
      [null, null],
    ] as const) {
      expect(textoReemplazo(p, r)).toContain('sesión anónima');
      expect(textoReemplazo(p, r)).not.toMatch(/[!¡]/);
    }
  });
});

describe('mensajes (AC-12)', () => {
  it('los movidos desde la cuenta conservan su texto', () => {
    expect(MENSAJE_CODIGO_INVALIDO).toBe('El código no es válido o venció. Pide uno nuevo.');
    expect(MENSAJE_CODIGO_FORMATO).toBe('El código tiene 6 dígitos. Revísalo e inténtalo de nuevo.');
    expect(MENSAJE_ENLACE_INVALIDO).toBe('El enlace no es válido o venció. Pide uno nuevo.');
  });

  it('cada código ACC-* tiene un mensaje humano, sin admiraciones ni pistas sobre la cuenta', () => {
    for (const [codigo, mensaje] of Object.entries(MENSAJES_ERROR)) {
      expect(mensaje.length, codigo).toBeGreaterThan(15);
      expect(mensaje).not.toMatch(/[!¡]/);
      expect(mensaje).not.toMatch(/no existe|registrad|inexistente|ya tienes|ya existe|invalid|token|jwt/i);
      expect(errorCredenciales(codigo as CodigoErrorAcc)).toEqual({ codigo, mensaje });
    }
  });

  it('los neutros de envío son uno por flujo y no revelan la cuenta', () => {
    expect(MENSAJES_ENVIO_NEUTRO).toEqual({
      alta: MENSAJE_ENVIO_NEUTRO_ALTA,
      conversion: MENSAJE_ENVIO_NEUTRO_CONVERSION,
      recuperacion: MENSAJE_ENVIO_NEUTRO_RECUPERACION,
    });
    for (const mensaje of Object.values(MENSAJES_ENVIO_NEUTRO)) {
      expect(mensaje).toContain('6 dígitos');
      expect(mensaje).toMatch(/^Si /);
      expect(mensaje).not.toMatch(/[!¡]|no existe|registrad|inexistente|ya tienes|ya existe|límite/i);
    }
  });
});

/** Errores con la forma exacta de auth-js 2.116 (las clases reales que re-exporta supabase-js). */
const api = (codigo: string, estado: number, mensaje = 'mensaje crudo de Auth') => new AuthApiError(mensaje, estado, codigo);
const sinRed = () => new AuthRetryableFetchError('Failed to fetch', 0);
const servidor = (estado: number) => new AuthRetryableFetchError(`HTTP ${estado}`, estado);
const debil = (razones: ConstructorParameters<typeof AuthWeakPasswordError>[2]) =>
  new AuthWeakPasswordError('Password is known to be weak and easy to guess', 422, razones);
const sinSesion = () => new AuthSessionMissingError();
const crudo = { status: 500, message: 'relation "auth.users" does not exist' };

describe('resultadoEnvioNeutro (E5.2, E6.3, E8.2, D9)', () => {
  const flujos: readonly FlujoEnvio[] = ['alta', 'conversion', 'recuperacion'];
  const NEUTROS: readonly unknown[] = [
    null,
    undefined,
    api('email_exists', 422, 'A user with this email address has already been registered'),
    api('user_already_exists', 422),
    api('over_email_send_rate_limit', 429, 'email rate limit exceeded'),
    api('over_request_rate_limit', 429),
    { status: 429, message: 'Too many requests' },
    servidor(500),
    servidor(502),
    servidor(503),
    servidor(504),
    servidor(522),
    api('email_address_not_authorized', 400, 'Email address "x@y.co" cannot be used as it is not authorized'),
    api('user_not_found', 404),
    api('invalid_credentials', 400),
    api('user_banned', 400),
    api('codigo_nuevo_de_auth', 400),
    new AuthUnknownError('Unexpected token < in JSON', null),
  ];

  it.each(flujos)('%s: éxito, cuenta existente, límite, 5xx o fallo de envío dan exactamente el mismo resultado', (flujo) => {
    const esperado = { tipo: 'enviado', mensaje: MENSAJES_ENVIO_NEUTRO[flujo] };
    for (const error of NEUTROS) expect(resultadoEnvioNeutro(error, flujo)).toEqual(esperado);
  });

  it('sin respuesta (red) → ACC-RED; un 5xx de la pasarela no es red', () => {
    for (const error of [sinRed(), new TypeError('Failed to fetch'), new TypeError('Load failed'), new TypeError('NetworkError when attempting to fetch resource.')]) {
      expect(resultadoEnvioNeutro(error, 'recuperacion')).toMatchObject({ tipo: 'error', codigo: 'ACC-RED' });
    }
    expect(resultadoEnvioNeutro(servidor(503), 'recuperacion').tipo).toBe('enviado');
  });

  it('CAPTCHA propio o rechazado por Auth conserva su código', () => {
    expect(resultadoEnvioNeutro(new ErrorCaptcha('CAP-CARGA'), 'alta')).toMatchObject({ tipo: 'error', codigo: 'CAP-CARGA' });
    expect(resultadoEnvioNeutro(api('captcha_failed', 400, 'captcha protection: request disallowed'), 'alta')).toMatchObject({ tipo: 'error', codigo: 'CAP-RECHAZADO' });
  });

  it('un error ya traducido pasa tal cual; uno con un código ajeno no', () => {
    expect(resultadoEnvioNeutro({ codigo: 'ACC-AUTORIZACION', mensaje: 'Marca la casilla.' }, 'alta')).toEqual({ tipo: 'error', codigo: 'ACC-AUTORIZACION', mensaje: 'Marca la casilla.' });
    expect(resultadoEnvioNeutro({ codigo: 'ACC-TRASPASO', mensaje: 'x' }, 'alta')).toMatchObject({ tipo: 'error', codigo: 'ACC-DESC' });
  });

  it('datos mal formados, contraseña rechazada por su forma y configuración se dicen (no dependen de la cuenta)', () => {
    expect(resultadoEnvioNeutro(api('validation_failed', 400, 'Unable to validate email address: invalid format'), 'alta')).toMatchObject({ codigo: 'ACC-DATOS' });
    expect(resultadoEnvioNeutro(api('email_address_invalid', 400), 'recuperacion')).toMatchObject({ codigo: 'ACC-DATOS' });
    expect(resultadoEnvioNeutro(debil(['length']), 'alta')).toMatchObject({ codigo: 'ACC-CONTRASENA-CORTA' });
    expect(resultadoEnvioNeutro(debil(['pwned']), 'alta')).toMatchObject({ codigo: 'ACC-CONTRASENA-COMUN' });
    expect(resultadoEnvioNeutro(api('validation_failed', 400, 'Password cannot be longer than 72 characters'), 'alta')).toMatchObject({ codigo: 'ACC-CONTRASENA-LARGA' });
    expect(resultadoEnvioNeutro(api('signup_disabled', 422), 'alta')).toMatchObject({ codigo: 'ACC-CONFIG' });
    expect(resultadoEnvioNeutro(api('email_provider_disabled', 400), 'recuperacion')).toMatchObject({ codigo: 'ACC-CONFIG' });
    expect(resultadoEnvioNeutro({ status: 401, message: 'Invalid API key' }, 'alta')).toMatchObject({ codigo: 'ACC-CONFIG' });
  });

  it('conversión sin sesión anónima o sin sesión → ACC-SESION', () => {
    expect(resultadoEnvioNeutro(new Error('sesion_no_anonima'), 'conversion')).toMatchObject({ tipo: 'error', codigo: 'ACC-SESION' });
    expect(resultadoEnvioNeutro(sinSesion(), 'conversion')).toMatchObject({ tipo: 'error', codigo: 'ACC-SESION' });
  });

  it('un error que no viene de Auth → ACC-DESC sin texto crudo', () => {
    for (const error of [new Error('boom interno'), 'boom interno', {}]) {
      const resultado = resultadoEnvioNeutro(error, 'alta');
      expect(resultado).toMatchObject({ tipo: 'error', codigo: 'ACC-DESC' });
      expect(resultado.mensaje).not.toContain('boom');
    }
  });
});

describe('traducirErrorEntrada (E2.2, E2.3)', () => {
  it('credenciales erróneas, cuenta inexistente, sin contraseña o bloqueada dan el mismo ACC-CREDENCIALES', () => {
    const esperado = errorCredenciales('ACC-CREDENCIALES');
    for (const error of [
      api('invalid_credentials', 400, 'Invalid login credentials'),
      api('user_banned', 400, 'User is banned'),
      api('user_not_found', 404),
      { status: 400, message: 'Invalid login credentials' },
      api('codigo_nuevo', 422),
    ]) {
      expect(traducirErrorEntrada(error)).toEqual(esperado);
    }
  });

  it('correo sin confirmar → ACC-CONFIRMAR', () => {
    expect(traducirErrorEntrada(api('email_not_confirmed', 400, 'Email not confirmed'))).toEqual(errorCredenciales('ACC-CONFIRMAR'));
  });

  it('429 → ACC-LIMITE; red → ACC-RED; 5xx → ACC-DESC', () => {
    expect(traducirErrorEntrada(api('over_request_rate_limit', 429))).toEqual(errorCredenciales('ACC-LIMITE'));
    expect(traducirErrorEntrada({ status: 400, message: 'Request rate limit reached' }).codigo).toBe('ACC-LIMITE');
    expect(traducirErrorEntrada(sinRed())).toEqual(errorCredenciales('ACC-RED'));
    expect(traducirErrorEntrada(servidor(503))).toEqual(errorCredenciales('ACC-DESC'));
  });

  it('datos, configuración, CAPTCHA y errores ya traducidos', () => {
    expect(traducirErrorEntrada(api('validation_failed', 400)).codigo).toBe('ACC-DATOS');
    expect(traducirErrorEntrada(api('email_provider_disabled', 400)).codigo).toBe('ACC-CONFIG');
    expect(traducirErrorEntrada({ status: 401, message: 'Invalid API key' }).codigo).toBe('ACC-CONFIG');
    expect(traducirErrorEntrada(new ErrorCaptcha('CAP-FALLO')).codigo).toBe('CAP-FALLO');
    expect(traducirErrorEntrada({ codigo: 'CAP-RECHAZADO' }).codigo).toBe('CAP-RECHAZADO');
    expect(traducirErrorEntrada({ codigo: 'ACC-DATOS', mensaje: 'Escribe tu correo y tu contraseña.' })).toEqual({ codigo: 'ACC-DATOS', mensaje: 'Escribe tu correo y tu contraseña.' });
  });

  it('desconocido → ACC-DESC sin texto crudo', () => {
    const resultado = traducirErrorEntrada(crudo);
    expect(resultado.codigo).toBe('ACC-DESC');
    expect(resultado.mensaje).not.toContain('relation');
    expect(traducirErrorEntrada(new Error('x')).codigo).toBe('ACC-DESC');
  });
});

describe('traducirErrorVerificacion (E7.2)', () => {
  it('vencido, usado, inválido o de una cuenta inexistente → el mismo ACC-CODIGO', () => {
    const esperado = { codigo: 'ACC-CODIGO', mensaje: MENSAJE_CODIGO_INVALIDO };
    for (const error of [
      api('otp_expired', 403, 'Token has expired or is invalid'),
      api('invalid_credentials', 400),
      api('user_not_found', 404),
      api('otp_disabled', 422, 'Signups not allowed for otp'),
      api('flow_state_expired', 400),
      api('validation_failed', 400),
      { status: 403, message: 'Token has expired or is invalid' },
    ]) {
      expect(traducirErrorVerificacion(error)).toEqual(esperado);
    }
  });

  it('desde un enlace el mismo código lleva el texto del enlace', () => {
    expect(traducirErrorVerificacion(api('otp_expired', 403), 'enlace')).toEqual({ codigo: 'ACC-CODIGO', mensaje: MENSAJE_ENLACE_INVALIDO });
    expect(traducirErrorVerificacion(api('otp_expired', 403), 'codigo')).toEqual({ codigo: 'ACC-CODIGO', mensaje: MENSAJE_CODIGO_INVALIDO });
  });

  it('429, red, configuración, 5xx, CAPTCHA, ya traducido y desconocido', () => {
    expect(traducirErrorVerificacion(api('over_request_rate_limit', 429)).codigo).toBe('ACC-LIMITE');
    expect(traducirErrorVerificacion(sinRed()).codigo).toBe('ACC-RED');
    expect(traducirErrorVerificacion({ status: 401, message: 'Invalid API key' }).codigo).toBe('ACC-CONFIG');
    expect(traducirErrorVerificacion(servidor(500)).codigo).toBe('ACC-DESC');
    expect(traducirErrorVerificacion(api('captcha_failed', 400)).codigo).toBe('CAP-RECHAZADO');
    expect(traducirErrorVerificacion({ codigo: 'ACC-CODIGO-FORMATO', mensaje: MENSAJE_CODIGO_FORMATO }).codigo).toBe('ACC-CODIGO-FORMATO');
    const desconocido = traducirErrorVerificacion(crudo);
    expect(desconocido.codigo).toBe('ACC-DESC');
    expect(desconocido.mensaje).not.toContain('relation');
  });
});

describe('traducirErrorContrasena (E8.3, E8.5, E9.2)', () => {
  it('weak_password según sus reasons', () => {
    expect(traducirErrorContrasena(debil(['length']))).toEqual(errorCredenciales('ACC-CONTRASENA-CORTA'));
    expect(traducirErrorContrasena(debil(['length', 'pwned'])).codigo).toBe('ACC-CONTRASENA-CORTA');
    expect(traducirErrorContrasena(debil(['pwned']))).toEqual(errorCredenciales('ACC-CONTRASENA-COMUN'));
    expect(traducirErrorContrasena(debil(['characters']))).toEqual(errorCredenciales('ACC-CONTRASENA-DEBIL'));
    expect(traducirErrorContrasena(debil([])).codigo).toBe('ACC-CONTRASENA-DEBIL');
    expect(traducirErrorContrasena({ code: 'weak_password', status: 422, reasons: ['pwned', 7] }).codigo).toBe('ACC-CONTRASENA-COMUN');
  });

  it('más de 72 bytes → ACC-CONTRASENA-LARGA; otro validation_failed → ACC-DATOS', () => {
    expect(traducirErrorContrasena(api('validation_failed', 400, 'Password cannot be longer than 72 characters'))).toEqual(errorCredenciales('ACC-CONTRASENA-LARGA'));
    expect(traducirErrorContrasena({ status: 422, message: 'Password is too long' }).codigo).toBe('ACC-CONTRASENA-LARGA');
    expect(traducirErrorContrasena(api('validation_failed', 400, 'Email address too long')).codigo).toBe('ACC-DATOS');
  });

  it('igual a la anterior, actual requerida o errónea, reautenticación', () => {
    expect(traducirErrorContrasena(api('same_password', 422))).toEqual(errorCredenciales('ACC-CONTRASENA-IGUAL'));
    // Códigos reales de Auth (400): errónea → current_password_invalid; ausente → current_password_required.
    expect(traducirErrorContrasena(api('current_password_invalid', 400, 'Current password required when setting new password.'))).toEqual(
      errorCredenciales('ACC-CONTRASENA-ACTUAL'),
    );
    expect(traducirErrorContrasena(api('current_password_required', 400, 'Current password required when setting new password.'))).toEqual(
      errorCredenciales('ACC-CONTRASENA-ACTUAL'),
    );
    // Aceptado por compatibilidad.
    expect(traducirErrorContrasena(api('current_password_mismatch', 400))).toEqual(errorCredenciales('ACC-CONTRASENA-ACTUAL'));
    for (const codigo of ['reauthentication_needed', 'reauthentication_not_valid', 'reauth_nonce_missing']) {
      expect(traducirErrorContrasena(api(codigo, 400))).toEqual(errorCredenciales('ACC-REAUTENTICAR'));
    }
  });

  it('sin sesión al fijar (recuperación vencida o revocada) → ACC-SESION', () => {
    for (const error of [
      sinSesion(),
      new Error('sesion_no_anonima'),
      api('session_expired', 403),
      api('bad_jwt', 401),
      api('user_not_found', 404),
      { status: 401, message: 'JWT expired' },
    ]) {
      expect(traducirErrorContrasena(error)).toEqual(errorCredenciales('ACC-SESION'));
    }
  });

  it('429, red, 5xx, configuración, CAPTCHA, ya traducido y desconocido', () => {
    expect(traducirErrorContrasena(api('over_request_rate_limit', 429)).codigo).toBe('ACC-LIMITE');
    expect(traducirErrorContrasena(sinRed()).codigo).toBe('ACC-RED');
    expect(traducirErrorContrasena(servidor(502)).codigo).toBe('ACC-DESC');
    expect(traducirErrorContrasena({ status: 401, message: 'Invalid API key' }).codigo).toBe('ACC-CONFIG');
    expect(traducirErrorContrasena(new ErrorCaptcha('CAP-CARGA')).codigo).toBe('CAP-CARGA');
    expect(traducirErrorContrasena({ codigo: 'ACC-CONTRASENA-CORTA', mensaje: 'x' })).toEqual({ codigo: 'ACC-CONTRASENA-CORTA', mensaje: 'x' });
    const desconocido = traducirErrorContrasena(crudo);
    expect(desconocido.codigo).toBe('ACC-DESC');
    expect(desconocido.mensaje).not.toContain('relation');
  });
});

describe('esErrorDeContrasenaNueva (campo o mensaje general)', () => {
  it('la forma de la contraseña nueva y la igualdad con la anterior van al campo', () => {
    for (const codigo of ['ACC-DATOS', 'ACC-CONTRASENA-CORTA', 'ACC-CONTRASENA-LARGA', 'ACC-CONTRASENA-COMUN', 'ACC-CONTRASENA-DEBIL', 'ACC-CONTRASENA-IGUAL'] as const) {
      expect(esErrorDeContrasenaNueva(errorCredenciales(codigo)), codigo).toBe(true);
    }
    expect(esErrorDeContrasenaNueva(traducirErrorContrasena(api('same_password', 422)))).toBe(true);
    expect(esErrorDeContrasenaNueva((validarContrasenaNueva('', null, COMUNES) as { error: { codigo: CodigoErrorAcc; mensaje: string } }).error)).toBe(true);
  });

  it('sesión, red, límite, reautenticación, contraseña actual, CAPTCHA y desconocido van al mensaje general', () => {
    for (const codigo of ['ACC-SESION', 'ACC-RED', 'ACC-LIMITE', 'ACC-REAUTENTICAR', 'ACC-CONTRASENA-ACTUAL', 'ACC-CONFIG', 'ACC-DESC'] as const) {
      expect(esErrorDeContrasenaNueva(errorCredenciales(codigo)), codigo).toBe(false);
    }
    expect(esErrorDeContrasenaNueva(traducirErrorContrasena(new ErrorCaptcha('CAP-FALLO')))).toBe(false);
  });
});

describe('mapa de errores del diseño, fila por fila', () => {
  it.each([
    ['vacío / correo mal formado / email_address_invalid / validation_failed → ACC-DATOS', () => traducirErrorEntrada(api('email_address_invalid', 400)).codigo, 'ACC-DATOS'],
    ['invalid_credentials / sin contraseña / inexistente / user_banned → ACC-CREDENCIALES', () => traducirErrorEntrada(api('user_banned', 400)).codigo, 'ACC-CREDENCIALES'],
    ['email_not_confirmed → ACC-CONFIRMAR', () => traducirErrorEntrada(api('email_not_confirmed', 400)).codigo, 'ACC-CONFIRMAR'],
    ['casilla sin marcar → ACC-AUTORIZACION', () => errorCredenciales('ACC-AUTORIZACION').codigo, 'ACC-AUTORIZACION'],
    ['< 8 → ACC-CONTRASENA-CORTA', () => (validarContrasenaNueva('corta', null, COMUNES) as { error: { codigo: string } }).error.codigo, 'ACC-CONTRASENA-CORTA'],
    ['weak_password[length] → ACC-CONTRASENA-CORTA', () => traducirErrorContrasena(debil(['length'])).codigo, 'ACC-CONTRASENA-CORTA'],
    ['> 72 bytes → ACC-CONTRASENA-LARGA', () => (validarContrasenaNueva(ascii(73), null, COMUNES) as { error: { codigo: string } }).error.codigo, 'ACC-CONTRASENA-LARGA'],
    ['común o correo → ACC-CONTRASENA-COMUN', () => (validarContrasenaNueva(CORREO, CORREO, COMUNES) as { error: { codigo: string } }).error.codigo, 'ACC-CONTRASENA-COMUN'],
    ['weak_password[pwned] → ACC-CONTRASENA-COMUN', () => traducirErrorContrasena(debil(['pwned'])).codigo, 'ACC-CONTRASENA-COMUN'],
    ['otra razón → ACC-CONTRASENA-DEBIL', () => traducirErrorContrasena(debil(['characters'])).codigo, 'ACC-CONTRASENA-DEBIL'],
    ['same_password → ACC-CONTRASENA-IGUAL', () => traducirErrorContrasena(api('same_password', 422)).codigo, 'ACC-CONTRASENA-IGUAL'],
    ['current_password_invalid|required (E9.2) → ACC-CONTRASENA-ACTUAL', () => traducirErrorContrasena(api('current_password_invalid', 400)).codigo, 'ACC-CONTRASENA-ACTUAL'],
    ['reauthentication_needed → ACC-REAUTENTICAR', () => traducirErrorContrasena(api('reauthentication_needed', 400)).codigo, 'ACC-REAUTENTICAR'],
    ['alta/conversión/reenvío/recuperación → neutro', () => resultadoEnvioNeutro(api('email_exists', 422), 'conversion').tipo, 'enviado'],
    ['otp_expired / token inválido → ACC-CODIGO', () => traducirErrorVerificacion(api('otp_expired', 403), 'enlace').codigo, 'ACC-CODIGO'],
    ['formato del código → ACC-CODIGO-FORMATO', () => (normalizarCodigo('12a') as { error: { codigo: string } }).error.codigo, 'ACC-CODIGO-FORMATO'],
    ['fragmento malo → ACC-ENLACE', () => (leerEnlaceCorreo('#type=recovery', ['recovery']) as { error: { codigo: string } }).error.codigo, 'ACC-ENLACE'],
    ['sin sesión al fijar → ACC-SESION', () => traducirErrorContrasena(sinSesion()).codigo, 'ACC-SESION'],
    ['429 al entrar o verificar → ACC-LIMITE', () => traducirErrorVerificacion(api('over_request_rate_limit', 429)).codigo, 'ACC-LIMITE'],
    ['red → ACC-RED', () => traducirErrorEntrada(sinRed()).codigo, 'ACC-RED'],
    ['config → ACC-CONFIG', () => traducirErrorEntrada({ status: 401, message: 'Invalid API key' }).codigo, 'ACC-CONFIG'],
    ['CAPTCHA → CAP-*', () => traducirErrorEntrada(api('captcha_failed', 400)).codigo, 'CAP-RECHAZADO'],
    ['otro → ACC-DESC', () => traducirErrorEntrada(crudo).codigo, 'ACC-DESC'],
  ])('%s', (_fila, obtener, esperado) => {
    expect(obtener()).toBe(esperado);
  });
});

describe('carga diferida de la lista de comunes', () => {
  it('importa una sola vez y reutiliza la misma promesa', async () => {
    const importar = vi.fn(async () => ['uno', 'dos'] as readonly string[]);
    const cargar = crearCargadorComunes(importar);
    const primera = cargar();
    expect(cargar()).toBe(primera);
    expect(await primera).toEqual(new Set(['uno', 'dos']));
    await cargar();
    expect(importar).toHaveBeenCalledTimes(1);
  });

  it('si la importación falla resuelve null y la llamada siguiente reintenta', async () => {
    const importar = vi
      .fn<() => Promise<readonly string[]>>()
      .mockRejectedValueOnce(new Error('ChunkLoadError'))
      .mockResolvedValueOnce(['tres']);
    const cargar = crearCargadorComunes(importar);
    expect(await cargar()).toBeNull();
    expect(await cargar()).toEqual(new Set(['tres']));
    expect(importar).toHaveBeenCalledTimes(2);
  });

  it('cargarContrasenasComunes trae la lista real como conjunto', async () => {
    const lista = await cargarContrasenasComunes();
    expect(lista?.size).toBe(CONTRASENAS_COMUNES.length);
    expect(lista?.has('contrasena')).toBe(true);
    expect(await cargarContrasenasComunes()).toBe(lista);
  });
});

describe('resultadoComprobacionContrasena (toma previa de la cuenta, A-01)', () => {
  it('sin error (la cuenta no tenía contraseña, o quedó fijada) o same_password (ya era esa) → propia', () => {
    expect(resultadoComprobacionContrasena(null)).toBe('propia');
    expect(resultadoComprobacionContrasena(undefined)).toBe('propia');
    expect(resultadoComprobacionContrasena(new AuthApiError('New password should be different from the old password.', 422, 'same_password'))).toBe('propia');
  });

  it('current_password_invalid (el código de Auth) o current_password_mismatch → ajena', () => {
    expect(resultadoComprobacionContrasena(new AuthApiError('Current password required when setting new password.', 400, 'current_password_invalid'))).toBe(
      'ajena',
    );
    expect(resultadoComprobacionContrasena({ message: 'x', status: 400, code: 'current_password_mismatch' })).toBe('ajena');
  });

  it('cualquier otro error → null, para propagarlo: falta la actual, política, límite, red, sesión, desconocido o ya traducido', () => {
    const otros: unknown[] = [
      new AuthApiError('Current password required when setting new password.', 400, 'current_password_required'),
      new AuthWeakPasswordError('Password should be at least 8 characters.', 422, ['length']),
      new AuthApiError('Too many requests', 429, 'over_request_rate_limit'),
      new AuthApiError('Password update requires reauthentication', 400, 'reauthentication_needed'),
      new AuthRetryableFetchError('Failed to fetch', 0),
      new AuthSessionMissingError(),
      new TypeError('Failed to fetch'),
      'same_password',
      { codigo: 'ACC-RED', mensaje: MENSAJES_ERROR['ACC-RED'] },
    ];
    for (const error of otros) expect(resultadoComprobacionContrasena(error), String(error)).toBeNull();
  });
});

describe('estado de navegación de /recuperar-contrasena (proteger la cuenta, A-01)', () => {
  it('estadoProtegerCuenta: motivo proteger y el correo sin espacios alrededor; la ruta es la de recuperar', () => {
    expect(estadoProtegerCuenta(`  ${CORREO} `)).toEqual({ motivo: 'proteger', correo: CORREO });
    expect(RUTA_RECUPERAR_CONTRASENA).toBe('/recuperar-contrasena');
    expect(RUTAS_DE_CREDENCIALES).toContain(RUTA_RECUPERAR_CONTRASENA);
  });

  it('leerEstadoRecuperar acepta { motivo: proteger, correo válido }, también con las claves del router alrededor', () => {
    expect(leerEstadoRecuperar({ motivo: 'proteger', correo: CORREO })).toEqual({ motivo: 'proteger', correo: CORREO });
    expect(leerEstadoRecuperar({ motivo: 'proteger', correo: ` ${CORREO} `, navigationId: 3 })).toEqual({ motivo: 'proteger', correo: CORREO });
  });

  it('sin estado, con otro motivo o con el correo ausente, mal formado o de otro tipo → null', () => {
    const invalidos: unknown[] = [
      null,
      undefined,
      'proteger',
      7,
      [],
      {},
      { navigationId: 2 },
      { motivo: 'otro', correo: CORREO },
      { motivo: 'proteger' },
      { motivo: 'proteger', correo: 'persona@' },
      { motivo: 'proteger', correo: 42 },
    ];
    for (const estado of invalidos) expect(leerEstadoRecuperar(estado), JSON.stringify(estado) ?? 'undefined').toBeNull();
  });

  it('el aviso es informativo y neutro: no dice quién registró el correo ni acusa', () => {
    expect(MENSAJE_PROTEGER_CUENTA).toBe('Tu correo quedó confirmado. Por seguridad, crea tu contraseña de nuevo con el código que te enviaremos.');
    expect(MENSAJE_PROTEGER_CUENTA).not.toMatch(/alguien|otra persona|registr|atac|robo|!|¡/i);
  });
});

describe('mismoCorreo', () => {
  it('el mismo correo con espacios alrededor o mayúsculas', () => {
    expect(mismoCorreo(` Persona@Example.com `, CORREO)).toBe(true);
    expect(mismoCorreo(CORREO, CORREO)).toBe(true);
  });

  it('distintos, vacíos o ausentes → false', () => {
    expect(mismoCorreo(CORREO, 'otra@example.com')).toBe(false);
    expect(mismoCorreo(CORREO, null)).toBe(false);
    expect(mismoCorreo('', '')).toBe(false);
    expect(mismoCorreo(null, undefined)).toBe(false);
    expect(mismoCorreo(undefined, CORREO)).toBe(false);
  });
});

describe('avisoOtraCuenta (otra cuenta abierta, A-10)', () => {
  it('con una cuenta con correo abierta lo dice con el correo enmascarado, sin el correo completo', () => {
    const aviso = avisoOtraCuenta({ is_anonymous: false, email: CORREO });
    expect(aviso).toBe('Tienes abierta la cuenta p***a@example.com; al continuar, se cerrará en este dispositivo.');
    expect(aviso).not.toContain(CORREO);
  });

  it('sin sesión, con la anónima (también sin is_anonymous, como SesionService.esAnonimo) o sin correo → null', () => {
    const sinAviso = [
      null,
      undefined,
      { is_anonymous: true, email: CORREO },
      { email: CORREO },
      { is_anonymous: false },
      { is_anonymous: false, email: '' },
      { is_anonymous: false, email: null },
    ];
    for (const usuario of sinAviso) expect(avisoOtraCuenta(usuario), JSON.stringify(usuario) ?? 'undefined').toBeNull();
  });
});
