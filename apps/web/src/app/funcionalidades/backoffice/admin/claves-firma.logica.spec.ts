import { aBase64, decodificarBase64, huellaSha256, normalizarClavePublica, pareceClavePrivada, validarClaveFirma } from './claves-firma.logica';

const bytes = (n: number, semilla = 7) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + semilla) % 256);
const PUBLICA_CRUDA = aBase64(bytes(32));
const SPKI = aBase64(Uint8Array.from([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00, ...bytes(32)]));
const PKCS8 = aBase64(Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20, ...bytes(32, 3)]));

describe('decodificarBase64 y aBase64', () => {
  it('acepta base64 estándar con espacios y rechaza base64url, longitudes rotas y vacío', () => {
    expect(decodificarBase64(`${PUBLICA_CRUDA.slice(0, 10)}\n${PUBLICA_CRUDA.slice(10)}`)).toEqual(bytes(32));
    expect(decodificarBase64('')).toBeNull();
    expect(decodificarBase64('abc')).toBeNull();
    expect(decodificarBase64('ab-_')).toBeNull();
    expect(aBase64(decodificarBase64(PUBLICA_CRUDA)!)).toBe(PUBLICA_CRUDA);
  });
});

describe('normalizarClavePublica', () => {
  it('devuelve los 32 bytes crudos desde la cruda o desde el SPKI (con o sin PEM PUBLIC KEY)', () => {
    expect(normalizarClavePublica(PUBLICA_CRUDA)).toMatchObject({ origen: 'cruda', base64: PUBLICA_CRUDA });
    expect(normalizarClavePublica(SPKI)).toMatchObject({ origen: 'spki', base64: PUBLICA_CRUDA });
    expect(normalizarClavePublica(`-----BEGIN PUBLIC KEY-----\n${SPKI}\n-----END PUBLIC KEY-----`)).toMatchObject({ origen: 'spki', base64: PUBLICA_CRUDA });
  });

  it('rechaza otras longitudes y DER que no es Ed25519', () => {
    expect(normalizarClavePublica(aBase64(bytes(31)))).toBeNull();
    expect(normalizarClavePublica(aBase64(bytes(44)))).toBeNull();
    expect(normalizarClavePublica('no es base64!')).toBeNull();
  });
});

describe('pareceClavePrivada', () => {
  it('detecta PEM privado, OpenSSH, PKCS #8 Ed25519 y semilla+pública de 64 bytes', () => {
    expect(pareceClavePrivada('-----BEGIN PRIVATE KEY-----\nMC4C…\n-----END PRIVATE KEY-----')).toBe(true);
    expect(pareceClavePrivada('-----BEGIN OPENSSH PRIVATE KEY-----')).toBe(true);
    expect(pareceClavePrivada(PKCS8)).toBe(true);
    expect(pareceClavePrivada(aBase64(bytes(64)))).toBe(true);
    expect(pareceClavePrivada(aBase64(new TextEncoder().encode('openssh-key-v1\0resto del blob')))).toBe(true);
  });

  it('no confunde una pública cruda, un SPKI ni texto que no es base64', () => {
    expect(pareceClavePrivada(PUBLICA_CRUDA)).toBe(false);
    expect(pareceClavePrivada(SPKI)).toBe(false);
    expect(pareceClavePrivada('hola mundo')).toBe(false);
    expect(pareceClavePrivada(aBase64(bytes(48)))).toBe(false);
  });
});

describe('huellaSha256', () => {
  it('coincide con el SHA-256 hexadecimal de los bytes', async () => {
    expect(await huellaSha256(new Uint8Array(0))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(await huellaSha256(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('validarClaveFirma', () => {
  it('acepta nombre y clave pública válidos', () => {
    expect(validarClaveFirma({ nombre: 'firma-2026', clavePublica: PUBLICA_CRUDA, reemplazaId: '' })).toEqual([]);
    expect(validarClaveFirma({ nombre: 'firma-2026', clavePublica: SPKI, reemplazaId: 'x' })).toEqual([]);
  });

  it('rechaza una privada con ADM-CLAVE-PRIVADA, otras longitudes con ADM-CLAVE-INVALIDA y nombres cortos', () => {
    expect(validarClaveFirma({ nombre: 'ab', clavePublica: '', reemplazaId: '' }).map((e) => e.campo)).toEqual(['nombre', 'clavePublica']);
    expect(validarClaveFirma({ nombre: 'firma', clavePublica: PKCS8, reemplazaId: '' })[0]).toMatchObject({ campo: 'clavePublica', codigo: 'ADM-CLAVE-PRIVADA' });
    expect(validarClaveFirma({ nombre: 'firma', clavePublica: aBase64(bytes(16)), reemplazaId: '' })[0]).toMatchObject({ codigo: 'ADM-CLAVE-INVALIDA' });
  });
});
