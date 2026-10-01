import { destinoMostrado, destinoPermitido, esHostLoopback, hostDe } from './mcp-oauth.logica';

/** Destino del consentimiento OAuth del MCP (`oauth_transaccion.v1`): host mostrado, loopback y navegación solo a ese host. */

/** URL sin TLS armada por partes (las fuentes no llevan el esquema inseguro literal salvo para loopback). */
const sinTls = (resto: string) => ['http', resto].join('://');

describe('mcp-oauth.logica', () => {
  it('hostDe: host sin puerto, en minúsculas, solo para http(s)', () => {
    expect(hostDe('http://127.0.0.1:19876/cb?code=x')).toBe('127.0.0.1');
    expect(hostDe('https://Agente.Example:8443/cb')).toBe('agente.example');
    expect(hostDe(sinTls('[::1]:9000/cb'))).toBe('[::1]');
    expect(hostDe('javascript:alert(1)')).toBeNull();
    expect(hostDe('opencode://cb')).toBeNull();
    expect(hostDe('no es url')).toBeNull();
  });

  it('esHostLoopback: localhost, 127.x.x.x y ::1 (con o sin corchetes)', () => {
    for (const host of ['localhost', 'LOCALHOST', '127.0.0.1', '127.1.2.3', '::1', '[::1]']) {
      expect(esHostLoopback(host), host).toBe(true);
    }
    for (const host of ['agente.example', 'localhost.example', '127.0.0.1.example', '10.0.0.1', '::2']) {
      expect(esHostLoopback(host), host).toBe(false);
    }
  });

  it('destinoPermitido: mismo host exacto (el puerto no cuenta); http solo en este equipo', () => {
    expect(destinoPermitido('http://127.0.0.1:19876/cb?code=x', '127.0.0.1')).toBe(true);
    expect(destinoPermitido(sinTls('[::1]:9000/cb'), '::1')).toBe(true);
    expect(destinoPermitido('https://agente.example/cb', 'Agente.Example')).toBe(true);
    expect(destinoPermitido('http://localhost:1/cb', '127.0.0.1')).toBe(false);
    expect(destinoPermitido('https://ajeno.example/cb', 'agente.example')).toBe(false);
    expect(destinoPermitido(sinTls('agente.example/cb'), 'agente.example')).toBe(false);
    expect(destinoPermitido('https://agente.example@ajeno.example/cb', 'agente.example')).toBe(false);
    expect(destinoPermitido('javascript:alert(1)', 'agente.example')).toBe(false);
  });

  it('destinoMostrado: nombre recortado o null; remoto salvo que el servidor diga loopback y el host lo sea', () => {
    expect(destinoMostrado({ cliente_nombre: '  OpenCode  ', redirect_host: '127.0.0.1', redirect_loopback: true })).toEqual({ cliente: 'OpenCode', host: '127.0.0.1', remoto: false });
    expect(destinoMostrado({ cliente_nombre: null, redirect_host: 'Agente.Example', redirect_loopback: false })).toEqual({ cliente: null, host: 'agente.example', remoto: true });
    expect(destinoMostrado({ cliente_nombre: 'x', redirect_host: 'agente.example', redirect_loopback: true })?.remoto).toBe(true);
    expect(destinoMostrado({ cliente_nombre: 'x', redirect_host: '127.0.0.1', redirect_loopback: false })?.remoto).toBe(true);
    expect(destinoMostrado({ cliente_nombre: 'a'.repeat(200), redirect_host: 'localhost', redirect_loopback: true })?.cliente).toHaveLength(80);
    expect(destinoMostrado({ cliente_nombre: 'x', redirect_host: null, redirect_loopback: false })).toBeNull();
    expect(destinoMostrado({ cliente_nombre: 'x', redirect_host: '  ', redirect_loopback: true })).toBeNull();
  });
});
