import {
  CLAVE_DESCARTE_INSTALACION,
  DIAS_DESCARTE,
  INTERVALO_COMPROBACION_MS,
  debeComprobarVersion,
  decidirAviso,
  descarteVigente,
  enFlujoDeCaptura,
  esIosSafari,
  estaInstalada,
  valorDescarte,
  type EntradaDecisionAviso,
} from './instalacion.logica';

const UA = {
  iphoneSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  ipadSafari:
    'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  ipadEscritorio:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  iphoneChrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1',
  iphoneFirefox:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/127.0 Mobile/15E148 Safari/605.1.15',
  android:
    'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  escritorio:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
};

describe('esIosSafari', () => {
  it.each([
    ['iPhone con Safari', UA.iphoneSafari, 0, true],
    ['iPad con Safari', UA.ipadSafari, 0, true],
    ['iPad que se presenta como Mac con pantalla táctil', UA.ipadEscritorio, 5, true],
    ['Mac de escritorio con Safari', UA.ipadEscritorio, 0, false],
    ['Chrome sobre iOS', UA.iphoneChrome, 5, false],
    ['Firefox sobre iOS', UA.iphoneFirefox, 5, false],
    ['Chrome en Android', UA.android, 5, false],
    ['Chrome de escritorio', UA.escritorio, 0, false],
    ['UA vacío', '', 0, false],
  ])('%s → %s', (_caso, ua, toques, esperado) => {
    expect(esIosSafari(ua, toques)).toBe(esperado);
  });
});

describe('estaInstalada', () => {
  const media = (matches: boolean) => () => ({ matches });

  it('reconoce display-mode standalone', () => {
    expect(estaInstalada(media(true), {})).toBe(true);
  });
  it('reconoce navigator.standalone de iOS', () => {
    expect(estaInstalada(media(false), { standalone: true })).toBe(true);
  });
  it('en una pestaña del navegador no está instalada', () => {
    expect(estaInstalada(media(false), { standalone: false })).toBe(false);
  });
  it('sin matchMedia ni navigator responde false', () => {
    expect(estaInstalada(undefined, undefined)).toBe(false);
  });
  it('si matchMedia lanza responde false', () => {
    expect(
      estaInstalada(() => {
        throw new Error('sin soporte');
      }, {}),
    ).toBe(false);
  });
  it('pregunta exactamente por display-mode standalone', () => {
    const consultas: string[] = [];
    estaInstalada((q) => (consultas.push(q), { matches: false }), {});
    expect(consultas).toEqual(['(display-mode: standalone)']);
  });
});

describe('descarteVigente y valorDescarte', () => {
  const ahora = Date.parse('2026-09-22T12:00:00.000Z');
  const hace = (dias: number) => valorDescarte(ahora - dias * 24 * 60 * 60 * 1000);

  it('la clave y los días son los del contrato', () => {
    expect(CLAVE_DESCARTE_INSTALACION).toBe('qtpillo.pwa.instalacion');
    expect(DIAS_DESCARTE).toBe(14);
  });
  it('valorDescarte guarda exactamente { descartado_en } en ISO', () => {
    expect(JSON.parse(valorDescarte(ahora))).toEqual({ descartado_en: '2026-09-22T12:00:00.000Z' });
  });
  it.each([
    ['recién descartado', hace(0), true],
    ['hace 13 días', hace(13), true],
    ['hace 14 días exactos (vencido)', hace(14), false],
    ['hace 30 días', hace(30), false],
    ['fecha futura', hace(-1), false],
    ['ausente', null, false],
    ['cadena vacía', '', false],
    ['JSON roto', '{descartado', false],
    ['JSON que no es objeto', '"2026-09-22"', false],
    ['null en JSON', 'null', false],
    ['sin descartado_en', '{"otra":1}', false],
    ['descartado_en no textual', '{"descartado_en":123}', false],
    ['fecha inválida', '{"descartado_en":"ayer"}', false],
  ])('%s → %s', (_caso, valor, esperado) => {
    expect(descarteVigente(valor, ahora)).toBe(esperado);
  });
  it('admite otro plazo en días', () => {
    expect(descarteVigente(hace(3), ahora, 2)).toBe(false);
    expect(descarteVigente(hace(1), ahora, 2)).toBe(true);
  });
});

describe('decidirAviso (matriz de S2–S5)', () => {
  const base: EntradaDecisionAviso = {
    plataforma: 'chromium',
    interactuo: true,
    instalada: false,
    descartado: false,
    eventoCapturado: true,
  };

  it.each<[string, Partial<EntradaDecisionAviso>, ReturnType<typeof decidirAviso>]>([
    ['Chromium con evento tras interactuar', {}, 'chromium'],
    ['Chromium sin interacción todavía', { interactuo: false }, 'ninguno'],
    ['Chromium sin evento (sin soporte o criterios no cumplidos)', { eventoCapturado: false }, 'ninguno'],
    ['Chromium ya instalada', { instalada: true }, 'ninguno'],
    ['Chromium con descarte vigente', { descartado: true }, 'ninguno'],
    ['iOS Safari tras interactuar (sin evento)', { plataforma: 'ios', eventoCapturado: false }, 'ios'],
    ['iOS Safari abierta desde la pantalla de inicio', { plataforma: 'ios', instalada: true }, 'ninguno'],
    ['otro navegador sin evento', { plataforma: 'otra', eventoCapturado: false }, 'ninguno'],
  ])('%s → %s', (_caso, cambios, esperado) => {
    expect(decidirAviso({ ...base, ...cambios })).toBe(esperado);
  });

  it('iOS sin interacción ni descarte vencido no avisa', () => {
    expect(decidirAviso({ ...base, plataforma: 'ios', interactuo: false })).toBe('ninguno');
    expect(decidirAviso({ ...base, plataforma: 'ios', descartado: true })).toBe('ninguno');
  });
});

describe('enFlujoDeCaptura', () => {
  it.each([
    ['/reportar', true],
    ['/reportar/revision', true],
    ['/reportar?paso=2', true],
    ['/reportar#camara', true],
    ['/', false],
    ['/reportar-algo', false],
    ['/mis-reportes', false],
    ['/verificar/QTP-2026-000001', false],
    ['', false],
  ])('%s → %s', (url, esperado) => {
    expect(enFlujoDeCaptura(url)).toBe(esperado);
  });
});

describe('debeComprobarVersion', () => {
  const ahora = 1_000_000_000;
  it('nunca comprobada → comprueba', () => {
    expect(debeComprobarVersion(null, ahora)).toBe(true);
  });
  it('antes de 6 h no comprueba; a las 6 h sí', () => {
    expect(debeComprobarVersion(ahora - INTERVALO_COMPROBACION_MS + 1, ahora)).toBe(false);
    expect(debeComprobarVersion(ahora - INTERVALO_COMPROBACION_MS, ahora)).toBe(true);
  });
  it('el intervalo es de 6 horas', () => {
    expect(INTERVALO_COMPROBACION_MS).toBe(21_600_000);
  });
});
