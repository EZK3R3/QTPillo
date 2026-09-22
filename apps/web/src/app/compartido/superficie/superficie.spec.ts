import { fragmentoTraspaso } from './fragmento-traspaso';
import {
  RUTA_TRASPASO,
  SUPERFICIES,
  VIGENCIA_TRASPASO_S,
  esFragmentoTraspaso,
  esSuperficie,
  leerTraspaso,
  urlBackoffice,
  vigenciaToken,
} from './superficie';

/** DA-38 / DA-39 — superficies, URL del backoffice y fragmento efímero de traspaso (S1, S3). */

const AHORA = Date.UTC(2026, 8, 22, 15, 0, 0);
const AHORA_S = AHORA / 1000;

const b64url = (valor: string) => btoa(valor).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Access token sintético: solo importan `iat` y `exp` del payload; la firma no se verifica en el navegador. */
const jwt = (emitido: number, vence: number) =>
  `${b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64url(JSON.stringify({ sub: 'u-1', role: 'authenticated', iat: emitido, exp: vence }))}.firma-sintetica`;

/** Emitido hace una hora, le quedan 3000 s: la vida normal de un access token en el momento del traspaso. */
const ACCESO = jwt(AHORA_S - 600, AHORA_S + 3000);
const SESION = { access_token: ACCESO, refresh_token: 'refresco-1', expires_at: AHORA_S + 3000 };

function hash(parametros: Record<string, string | number>): string {
  return `#${new URLSearchParams(Object.entries(parametros).map(([k, v]) => [k, String(v)])).toString()}`;
}

const valido = (extra: Record<string, string | number> = {}) =>
  hash({ access_token: ACCESO, refresh_token: 'r1', expires_in: 3000, expires_at: AHORA_S + 3000, token_type: 'bearer', type: 'traspaso', ...extra });

describe('superficie', () => {
  it('esSuperficie acepta solo portal, backoffice y todo', () => {
    expect(SUPERFICIES).toEqual(['portal', 'backoffice', 'todo']);
    for (const s of SUPERFICIES) expect(esSuperficie(s)).toBe(true);
    for (const x of ['', 'Portal', 'admin', null, undefined, 1, {}]) expect(esSuperficie(x)).toBe(false);
  });

  it('urlBackoffice recorta la base, normaliza la ruta y codifica volver', () => {
    expect(urlBackoffice(' https://backoffice.qtpillo.test// ', '/entrar', '/backoffice/bandeja?estado=en_revision')).toBe(
      'https://backoffice.qtpillo.test/entrar?volver=%2Fbackoffice%2Fbandeja%3Festado%3Den_revision',
    );
    expect(urlBackoffice('https://b.test', 'entrar')).toBe('https://b.test/entrar');
    expect(urlBackoffice('https://b.test', '/entrar', null)).toBe('https://b.test/entrar');
  });

  describe('fragmentoTraspaso', () => {
    it('lleva los parámetros que auth-js acepta y expires_at − expires_in = instante de construcción', () => {
      const f = fragmentoTraspaso(SESION, AHORA);
      expect(f).not.toBeNull();
      expect(f!.startsWith('#access_token=')).toBe(true);
      const p = new URLSearchParams(f!.slice(1));
      expect([...p.keys()]).toEqual(['access_token', 'refresh_token', 'expires_in', 'expires_at', 'token_type', 'type']);
      expect(p.get('access_token')).toBe(SESION.access_token);
      expect(p.get('refresh_token')).toBe(SESION.refresh_token);
      expect(p.get('token_type')).toBe('bearer');
      expect(p.get('type')).toBe('traspaso');
      expect(Number(p.get('expires_at')) - Number(p.get('expires_in'))).toBe(AHORA_S);
      expect(esFragmentoTraspaso(f)).toBe(true);
    });

    it('trunca a segundos enteros aunque ahora y expires_at traigan decimales', () => {
      const p = new URLSearchParams(fragmentoTraspaso({ ...SESION, expires_at: AHORA_S + 60.9 }, AHORA + 700)!.slice(1));
      expect(p.get('expires_at')).toBe(String(AHORA_S + 60));
      expect(p.get('expires_in')).toBe('60');
    });

    it('sin sesión, sin tokens, sin vencimiento o con el access token vencido → null', () => {
      expect(fragmentoTraspaso(null, AHORA)).toBeNull();
      expect(fragmentoTraspaso(undefined, AHORA)).toBeNull();
      expect(fragmentoTraspaso({ ...SESION, access_token: '' }, AHORA)).toBeNull();
      expect(fragmentoTraspaso({ ...SESION, refresh_token: '' }, AHORA)).toBeNull();
      expect(fragmentoTraspaso({ ...SESION, expires_at: undefined }, AHORA)).toBeNull();
      expect(fragmentoTraspaso({ ...SESION, expires_at: null }, AHORA)).toBeNull();
      expect(fragmentoTraspaso({ ...SESION, expires_at: Number.NaN }, AHORA)).toBeNull();
      expect(fragmentoTraspaso({ ...SESION, expires_at: AHORA_S }, AHORA)).toBeNull();
      expect(fragmentoTraspaso({ ...SESION, expires_at: AHORA_S - 10 }, AHORA)).toBeNull();
    });

    it('ida y vuelta: lo que construye el portal lo acepta el backoffice', () => {
      const f = fragmentoTraspaso(SESION, AHORA);
      expect(leerTraspaso(f, RUTA_TRASPASO, 'backoffice', AHORA + 5_000)).toEqual({
        tokens: { access_token: SESION.access_token, refresh_token: SESION.refresh_token },
      });
    });
  });

  describe('leerTraspaso', () => {
    it('sin fragmento o sin type=traspaso → null (un enlace mágico sigue hacia auth-js)', () => {
      expect(leerTraspaso('', '/entrar', 'backoffice', AHORA)).toBeNull();
      expect(leerTraspaso(null, '/entrar', 'backoffice', AHORA)).toBeNull();
      expect(leerTraspaso(undefined, '/entrar', 'backoffice', AHORA)).toBeNull();
      expect(leerTraspaso('#access_token=a&refresh_token=r&type=magiclink', '/entrar', 'backoffice', AHORA)).toBeNull();
      expect(esFragmentoTraspaso('#type=recovery')).toBe(false);
      expect(esFragmentoTraspaso('type=traspaso')).toBe(true);
    });

    it.each(['backoffice', 'todo'] as const)('en %s acepta /entrar (con o sin barra final)', (superficie) => {
      expect(leerTraspaso(valido(), '/entrar', superficie, AHORA)).toEqual({ tokens: { access_token: ACCESO, refresh_token: 'r1' } });
      expect(leerTraspaso(valido(), '/entrar/', superficie, AHORA)).toEqual({ tokens: { access_token: ACCESO, refresh_token: 'r1' } });
    });

    it('en el portal se rechaza por superficie; en otra ruta, por ruta', () => {
      expect(leerTraspaso(valido(), '/entrar', 'portal', AHORA)).toEqual({ error: 'superficie' });
      expect(leerTraspaso(valido(), '/backoffice', 'backoffice', AHORA)).toEqual({ error: 'ruta' });
      expect(leerTraspaso(valido(), '/', 'todo', AHORA)).toEqual({ error: 'ruta' });
    });

    it.each(['access_token', 'refresh_token', 'expires_in', 'token_type', 'expires_at'])('sin %s → faltan_parametros', (clave) => {
      const p = new URLSearchParams(valido().slice(1));
      p.delete(clave);
      expect(leerTraspaso(`#${p.toString()}`, '/entrar', 'backoffice', AHORA)).toEqual({ error: 'faltan_parametros' });
    });

    it('token_type distinto de bearer o números no enteros → faltan_parametros', () => {
      expect(leerTraspaso(valido({ token_type: 'mac' }), '/entrar', 'backoffice', AHORA)).toEqual({ error: 'faltan_parametros' });
      expect(leerTraspaso(valido({ expires_in: '30.5' }), '/entrar', 'backoffice', AHORA)).toEqual({ error: 'faltan_parametros' });
      expect(leerTraspaso(valido({ expires_at: 'mañana' }), '/entrar', 'backoffice', AHORA)).toEqual({ error: 'faltan_parametros' });
      expect(leerTraspaso(valido({ token_type: 'Bearer' }), '/entrar', 'backoffice', AHORA)).toHaveProperty('tokens');
    });

    it(`rechaza por antigüedad a más de ${VIGENCIA_TRASPASO_S} s, en el pasado o en el futuro`, () => {
      const f = valido();
      expect(leerTraspaso(f, '/entrar', 'backoffice', AHORA + VIGENCIA_TRASPASO_S * 1000)).toHaveProperty('tokens');
      expect(leerTraspaso(f, '/entrar', 'backoffice', AHORA + (VIGENCIA_TRASPASO_S + 1) * 1000)).toEqual({ error: 'antiguo' });
      expect(leerTraspaso(f, '/entrar', 'backoffice', AHORA - (VIGENCIA_TRASPASO_S + 1) * 1000)).toEqual({ error: 'antiguo' });
      // Un access token emitido hace una hora pero reempaquetado ahora es válido: cuenta la construcción del fragmento.
      expect(leerTraspaso(valido({ expires_in: 60, expires_at: AHORA_S + 60 }), '/entrar', 'backoffice', AHORA)).toHaveProperty('tokens');
    });

    it('un access token que no es un JWT con iat y exp legibles → faltan_parametros (fallo cerrado)', () => {
      for (const token of ['a.b.c', 'solo-texto', 'a.b', `${b64url('{}')}.${b64url('{}')}.f`, `x.${b64url('{"iat":"ayer","exp":1}')}.f`]) {
        expect(leerTraspaso(valido({ access_token: token }), '/entrar', 'backoffice', AHORA)).toEqual({ error: 'faltan_parametros' });
      }
      expect(vigenciaToken(ACCESO)).toEqual({ emitido: AHORA_S - 600, vence: AHORA_S + 3000 });
      expect(vigenciaToken(null)).toBeNull();
    });

    it('la antigüedad se mide con el token firmado: reescribir expires_in y expires_at no revive un token vencido', () => {
      const vencido = jwt(AHORA_S - 3600, AHORA_S - 1);
      // El fragmento se declara recién construido (los dos campos son suyos y quien lo obtenga puede reescribirlos)…
      const reescrito = valido({ access_token: vencido, expires_in: 3000, expires_at: AHORA_S + 3000 });
      expect(leerTraspaso(reescrito, '/entrar', 'backoffice', AHORA)).toEqual({ error: 'antiguo' });
      // …y un token que dice emitirse en el futuro tampoco pasa.
      const futuro = valido({ access_token: jwt(AHORA_S + VIGENCIA_TRASPASO_S + 1, AHORA_S + 7200) });
      expect(leerTraspaso(futuro, '/entrar', 'backoffice', AHORA)).toEqual({ error: 'antiguo' });
      // Justo en el límite del reloj y con el token aún vivo, se acepta.
      expect(leerTraspaso(valido({ access_token: jwt(AHORA_S + VIGENCIA_TRASPASO_S, AHORA_S + 7200) }), '/entrar', 'backoffice', AHORA)).toHaveProperty('tokens');
      expect(leerTraspaso(valido({ access_token: jwt(AHORA_S - 3600, AHORA_S + 1) }), '/entrar', 'backoffice', AHORA)).toHaveProperty('tokens');
    });
  });
});
