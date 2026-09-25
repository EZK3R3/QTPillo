import * as noble from '@noble/ed25519';

import { claveVigenteEn, esAlarmaFirma, huellaCorta, resumirFirmas } from './firma.logica';
import {
  bytesAHex,
  decodificarClavePublica,
  decodificarFirma,
  hexABytes,
  mensajeDeHash,
  reiniciarSondaEd25519,
  sha256Hex,
  verificarEd25519,
  verificarFirmaEvento,
  verificarFirmasCadena,
  webCryptoSoportaEd25519,
  type ClavePublicaFirma,
  type EventoFirmable,
  type MotorEd25519,
} from './verificador-firma';

/** RFC 8032 §7.1, TEST 1 (mensaje vacío). */
const RFC_PUBLICA = 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a';
const RFC_FIRMA =
  'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b';

const bytes = (hex: string) => hexABytes(hex) ?? new Uint8Array(0);
const aBase64 = (b: Uint8Array) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join(''));
/** Hash de evento sintético con la forma real: 64 hex en minúsculas. */
const HASH_EVENTO = '4f7a' + '0123456789abcdef'.repeat(3) + 'c01200000000';

interface Par {
  readonly publica: Uint8Array;
  firmar(mensaje: Uint8Array): Promise<Uint8Array>;
}

/** Par Ed25519 efímero generado en la prueba (nunca una clave real). */
async function parEfimero(): Promise<Par> {
  const secreta = noble.utils.randomSecretKey();
  const publica = await noble.getPublicKeyAsync(secreta);
  return { publica, firmar: (m) => noble.signAsync(m, secreta) };
}

async function claveDe(par: Par, id = 'clave-1', nombre = 'api-local-e2e'): Promise<ClavePublicaFirma> {
  return { id, nombre, algoritmo: 'ed25519', clavePublica: aBase64(par.publica), huella: await sha256Hex(par.publica) };
}

/** Evento `decision_registrada` como lo entrega PostgREST: la firma bytea llega como `\x` + hex. */
async function eventoFirmado(par: Par, hash = HASH_EVENTO, claveFirmaId = 'clave-1'): Promise<EventoFirmable> {
  const firma = await par.firmar(mensajeDeHash(hash));
  return { secuencia: 17, hash, firma: `\\x${bytesAHex(firma)}`, claveFirmaId };
}

const MOTORES: readonly (readonly MotorEd25519[])[] = [['webcrypto'], ['noble']];

describe('verificador Ed25519 de la cadena (carga diferida, sin red)', () => {
  beforeEach(() => reiniciarSondaEd25519());

  it('WebCrypto de este entorno ofrece Ed25519 (el respaldo queda para navegadores sin él)', async () => {
    expect(await webCryptoSoportaEd25519()).toBe(true);
  });

  describe.each(MOTORES)('RFC 8032 test 1 con %s', (motor) => {
    it('acepta la firma del vector oficial', async () => {
      const r = await verificarEd25519(bytes(RFC_PUBLICA), bytes(RFC_FIRMA), new Uint8Array(0), [motor]);
      expect(r).toEqual({ valida: true, motor });
    });

    it('rechaza el vector con un bit de la firma cambiado y con un mensaje distinto', async () => {
      const alterada = bytes(RFC_FIRMA);
      alterada[0] = (alterada[0] ?? 0) ^ 0x01;
      expect((await verificarEd25519(bytes(RFC_PUBLICA), alterada, new Uint8Array(0), [motor])).valida).toBe(false);
      expect((await verificarEd25519(bytes(RFC_PUBLICA), bytes(RFC_FIRMA), new Uint8Array([0x72]), [motor])).valida).toBe(false);
    });
  });

  describe.each(MOTORES)('evento con la forma real de la cadena (%s)', (motor) => {
    it('firma verificada: kid, huella y motor; el mensaje son los 64 hex como texto', async () => {
      const par = await parEfimero();
      const clave = await claveDe(par);
      const r = await verificarFirmaEvento(await eventoFirmado(par), clave, [motor]);
      expect(r).toEqual({ estado: 'valida', kid: 'api-local-e2e', huella: clave.huella, motor });
    });

    it('hash alterado → firma inválida (alarma)', async () => {
      const par = await parEfimero();
      const evento = await eventoFirmado(par);
      const r = await verificarFirmaEvento({ ...evento, hash: HASH_EVENTO.replace(/^4/, '5') }, await claveDe(par), [motor]);
      expect(r.estado).toBe('invalida');
      expect(esAlarmaFirma(r.estado)).toBe(true);
    });

    it('firma alterada → inválida', async () => {
      const par = await parEfimero();
      const evento = await eventoFirmado(par);
      const hex = (evento.firma ?? '').slice(2);
      const ultimo = (parseInt(hex.slice(-2), 16) ^ 0x80).toString(16).padStart(2, '0');
      const r = await verificarFirmaEvento({ ...evento, firma: `\\x${hex.slice(0, -2)}${ultimo}` }, await claveDe(par), [motor]);
      expect(r.estado).toBe('invalida');
    });

    it('clave distinta (con su propia huella correcta) → inválida', async () => {
      const firmante = await parEfimero();
      const otra = await parEfimero();
      const r = await verificarFirmaEvento(await eventoFirmado(firmante), await claveDe(otra), [motor]);
      expect(r.estado).toBe('invalida');
    });

    it('firmar los 32 bytes crudos del hash en vez de su texto hex → inválida', async () => {
      const par = await parEfimero();
      const firma = await par.firmar(bytes(HASH_EVENTO));
      const evento: EventoFirmable = { secuencia: 3, hash: HASH_EVENTO, firma: `\\x${bytesAHex(firma)}`, claveFirmaId: 'clave-1' };
      expect((await verificarFirmaEvento(evento, await claveDe(par), [motor])).estado).toBe('invalida');
    });
  });

  it('R-F4-01: la clave debe estar vigente en el instante del evento (intervalo [desde, hasta))', async () => {
    const par = await parEfimero();
    const clave = { ...(await claveDe(par)), vigenteDesde: '2026-09-01T00:00:00Z', vigenteHasta: '2026-09-20T00:00:00Z' };
    const evento = await eventoFirmado(par);
    const en = (ocurridoEn: string) => verificarFirmaEvento({ ...evento, ocurridoEn }, clave);
    expect((await en('2026-09-10T12:00:00Z')).estado).toBe('valida');
    expect((await en('2026-09-01T00:00:00Z')).estado).toBe('valida');
    const antes = await en('2026-08-31T23:59:59Z');
    expect(antes.estado).toBe('clave_fuera_de_vigencia');
    expect(esAlarmaFirma(antes.estado)).toBe(true);
    expect((await en('2026-09-20T00:00:00Z')).estado).toBe('clave_fuera_de_vigencia');
    // Sin vigente_hasta la clave sigue vigente; sin fechas no se afirma lo contrario.
    expect((await verificarFirmaEvento({ ...evento, ocurridoEn: '2030-01-01T00:00:00Z' }, { ...clave, vigenteHasta: null })).estado).toBe('valida');
    expect((await verificarFirmaEvento(evento, clave)).estado).toBe('valida');
    // Una firma que no corresponde sigue siendo «invalida», aunque además la clave estuviera fuera de vigencia.
    expect((await verificarFirmaEvento({ ...evento, hash: 'f'.repeat(64), ocurridoEn: '2026-08-01T00:00:00Z' }, clave)).estado).toBe('invalida');
  });

  it('claveVigenteEn: semiabierto y tolerante a datos incompletos', () => {
    expect(claveVigenteEn('2026-09-10T00:00:00Z', '2026-09-01T00:00:00Z', null)).toBe(true);
    expect(claveVigenteEn('2026-09-20T00:00:00Z', '2026-09-01T00:00:00Z', '2026-09-20T00:00:00Z')).toBe(false);
    expect(claveVigenteEn(null, '2026-09-01T00:00:00Z', null)).toBe(true);
    expect(claveVigenteEn('no-es-fecha', '2026-09-01T00:00:00Z', null)).toBe(true);
  });

  it('la huella de la clave se comprueba antes que la firma', async () => {
    const par = await parEfimero();
    const clave = await claveDe(par);
    const r = await verificarFirmaEvento(await eventoFirmado(par), { ...clave, huella: 'f'.repeat(64) });
    expect(r.estado).toBe('huella_no_coincide');
    expect(esAlarmaFirma(r.estado)).toBe(true);
  });

  it('formas inválidas: firma de 63 bytes, clave de 31, algoritmo distinto, hash que no son 64 hex', async () => {
    const par = await parEfimero();
    const clave = await claveDe(par);
    const evento = await eventoFirmado(par);
    expect((await verificarFirmaEvento({ ...evento, firma: (evento.firma ?? '').slice(0, -2) }, clave)).estado).toBe('formato_invalido');
    expect((await verificarFirmaEvento(evento, { ...clave, clavePublica: aBase64(par.publica.slice(1)) })).estado).toBe('formato_invalido');
    expect((await verificarFirmaEvento(evento, { ...clave, algoritmo: 'rsa' })).estado).toBe('formato_invalido');
    expect((await verificarFirmaEvento({ ...evento, hash: 'xyz' }, clave)).estado).toBe('formato_invalido');
  });

  it('sin la fila de la clave → clave desconocida (no es una alarma, se pide revisarla)', async () => {
    const par = await parEfimero();
    const r = await verificarFirmaEvento(await eventoFirmado(par), undefined);
    expect(r).toEqual({ estado: 'clave_desconocida', kid: null, huella: null, motor: null });
    expect(esAlarmaFirma(r.estado)).toBe(false);
  });

  it('sin ningún motor disponible → no soportado', async () => {
    const par = await parEfimero();
    expect((await verificarFirmaEvento(await eventoFirmado(par), await claveDe(par), [])).estado).toBe('no_soportado');
  });

  it('la cadena completa: solo los eventos con firma, cada uno con la clave de su clave_firma_id', async () => {
    const a = await parEfimero();
    const b = await parEfimero();
    const eventos: EventoFirmable[] = [
      { secuencia: 1, hash: 'a'.repeat(64), firma: null, claveFirmaId: null },
      { ...(await eventoFirmado(a, 'b'.repeat(64), 'k-a')), secuencia: 5 },
      { ...(await eventoFirmado(b, 'c'.repeat(64), 'k-b')), secuencia: 9 },
      { ...(await eventoFirmado(a, 'd'.repeat(64), 'k-inexistente')), secuencia: 12 },
    ];
    const r = await verificarFirmasCadena(eventos, [await claveDe(a, 'k-a', 'clave-a'), await claveDe(b, 'k-b', 'clave-b')]);
    expect(Object.keys(r).map(Number)).toEqual([5, 9, 12]);
    expect(r[5]?.estado).toBe('valida');
    expect(r[5]?.kid).toBe('clave-a');
    expect(r[9]?.kid).toBe('clave-b');
    expect(r[12]?.estado).toBe('clave_desconocida');
    expect(resumirFirmas([5, 9, 12], r)).toEqual({ firmados: 3, verificadas: 2, alarmas: 0, pendientes: 0, sinVerificar: 1 });
  });

  describe('decodificación', () => {
    it('firma: bytea de PostgREST (\\x + hex), hex suelto y base64; otras longitudes → null', () => {
      const firma = bytes(RFC_FIRMA);
      expect(decodificarFirma(`\\x${RFC_FIRMA}`)).toEqual(firma);
      expect(decodificarFirma(RFC_FIRMA.toUpperCase())).toEqual(firma);
      expect(decodificarFirma(aBase64(firma))).toEqual(firma);
      expect(decodificarFirma(`\\x${RFC_FIRMA.slice(2)}`)).toBeNull();
      expect(decodificarFirma('\\xzz')).toBeNull();
      expect(decodificarFirma(null)).toBeNull();
    });

    it('clave: base64 de 32 bytes crudos o su SPKI de 44; otra cosa → null', () => {
      const cruda = bytes(RFC_PUBLICA);
      const spki = new Uint8Array([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00, ...cruda]);
      expect(decodificarClavePublica(aBase64(cruda))).toEqual(cruda);
      expect(decodificarClavePublica(aBase64(spki))).toEqual(cruda);
      expect(decodificarClavePublica(aBase64(new Uint8Array(33)))).toBeNull();
      expect(decodificarClavePublica('no-es-base64')).toBeNull();
    });

    it('huella corta: 8…4 hex', () => {
      expect(huellaCorta('0123456789abcdef'.repeat(4))).toBe('01234567…cdef');
      expect(huellaCorta(null)).toBe('—');
    });
  });
});
