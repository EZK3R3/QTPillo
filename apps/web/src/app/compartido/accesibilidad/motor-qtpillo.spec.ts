import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { SupabaseService } from '../clientes/supabase.service';
import { ESPERA_AUDIO_MS, MotorQtpillo, TOKEN_SESION_VOZ, VIGENCIA_NO_DISPONIBLE_MS, type ObtenerTokenVoz, type VentanaAudio } from './motor-qtpillo';
import { VIGENCIA_ESTADO_VOZ_MS, type OyentesFrase } from './motor-voz.logica';

class FuenteFalsa {
  buffer: unknown = null;
  onended: (() => void) | null = null;
  readonly start = vi.fn();
  readonly stop = vi.fn();
  readonly connect = vi.fn();
  readonly disconnect = vi.fn();
  terminar(): void {
    this.onended?.();
  }
}

class ContextoFalso {
  static creados: ContextoFalso[] = [];
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  readonly sampleRate = 44_100;
  readonly destination = {};
  readonly fuentes: FuenteFalsa[] = [];
  falloDecodificar = false;
  readonly resume = vi.fn(async () => {
    this.state = 'running';
  });
  readonly suspend = vi.fn(async () => {
    this.state = 'suspended';
  });
  readonly createBuffer = vi.fn(() => ({ silencio: true }));
  readonly createBufferSource = vi.fn(() => {
    const fuente = new FuenteFalsa();
    this.fuentes.push(fuente);
    return fuente;
  });
  readonly decodeAudioData = vi.fn(async (datos: ArrayBuffer & { texto?: string }) => {
    if (this.falloDecodificar) throw new Error('wav roto');
    return { decodificado: datos.texto };
  });
  constructor() {
    ContextoFalso.creados.push(this);
  }
}

interface Llamada {
  url: string;
  init: RequestInit;
}

type Guion = (llamada: Llamada) => Promise<unknown> | unknown;

/** Respuesta mínima de `fetch` con cabeceras, JSON y cuerpo binario (lleva el texto pedido para rastrearlo). */
function respuesta(status: number, cuerpo: unknown = null, cabeceras: Record<string, string> = {}, texto = '') {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k: string) => cabeceras[k.toLowerCase()] ?? cabeceras[k] ?? null },
    json: async () => {
      if (cuerpo === null) throw new SyntaxError('sin cuerpo');
      return cuerpo;
    },
    arrayBuffer: async () => Object.assign(new ArrayBuffer(8), { texto }),
  };
}

const ESTADO = { version: 1, disponible: true, voz: 'es_ES-carlfm-x_low', idioma: 'es-ES', max_caracteres: 300, velocidades: [0.75, 1, 1.25] };
const BASE = 'https://api.ejemplo.test/';

function preparar(
  opciones: { guion?: Guion; enLinea?: boolean; sinAudio?: boolean; webkit?: boolean; base?: string; ahora?: () => number; token?: ObtenerTokenVoz } = {},
) {
  const llamadas: Llamada[] = [];
  const guion: Guion =
    opciones.guion ??
    ((l) => (l.url.includes('/v1/voz/audio') ? respuesta(200, null, {}, (JSON.parse(String(l.init.body)) as { texto: string }).texto) : respuesta(200, ESTADO)));
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const llamada = { url, init };
    llamadas.push(llamada);
    return guion(llamada);
  });
  const ventana = {
    fetch,
    setTimeout: (f: () => void, ms: number) => setTimeout(f, ms),
    clearTimeout: (id: number) => clearTimeout(id),
    navigator: { onLine: opciones.enLinea ?? true },
    ...(opciones.sinAudio ? {} : opciones.webkit ? { webkitAudioContext: ContextoFalso } : { AudioContext: ContextoFalso }),
  } as unknown as VentanaAudio;
  const motor = new MotorQtpillo(ventana, opciones.base ?? BASE, { ahora: opciones.ahora, token: opciones.token });
  return { motor, llamadas, fetch, contexto: () => ContextoFalso.creados.at(-1)! };
}

function oyentes() {
  const registro: string[] = [];
  const o: OyentesFrase = {
    alEmpezar: () => registro.push('empezar'),
    alTerminar: () => registro.push('terminar'),
    alFallar: (aviso) => registro.push(`fallar:${aviso}`),
    alAvisar: (aviso) => registro.push(`avisar:${aviso}`),
  };
  return { o, registro };
}

const vaciar = () => new Promise((r) => setTimeout(r, 0));
/** Con relojes falsos: deja correr las cadenas de promesas pendientes. */
const microtareas = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
const audios = (llamadas: Llamada[]) => llamadas.filter((l) => l.url.includes('/v1/voz/audio'));
const cuerpo = (l: Llamada) => JSON.parse(String(l.init.body)) as unknown;

describe('MotorQtpillo (voz de QTPillo, DA-74)', () => {
  beforeEach(() => (ContextoFalso.creados = []));
  afterEach(() => vi.useRealTimers());

  it('sin API configurada la voz no existe: no pide nada y decir falla con qtpillo_no_disponible', async () => {
    const { motor, fetch } = preparar({ base: '  ' });
    expect(motor.configurado).toBe(false);
    motor.preparar();
    expect(await motor.consultarEstado()).toBeNull();
    const { o, registro } = oyentes();
    motor.decir('Hola.', 1, o);
    motor.precargar(['Otra.'], 1);
    expect(registro).toEqual(['fallar:qtpillo_no_disponible']);
    expect(fetch).not.toHaveBeenCalled();
    expect(ContextoFalso.creados).toHaveLength(0);
  });

  it('sin AudioContext no puede sonar; acepta webkitAudioContext', () => {
    const sinAudio = preparar({ sinAudio: true });
    expect(sinAudio.motor.audioSoportado).toBe(false);
    const { o, registro } = oyentes();
    sinAudio.motor.decir('Hola.', 1, o);
    expect(registro).toEqual(['fallar:qtpillo_no_disponible']);
    const webkit = preparar({ webkit: true });
    expect(webkit.motor.audioSoportado).toBe(true);
    webkit.motor.preparar(false);
    expect(ContextoFalso.creados).toHaveLength(1);
  });

  it('preparar crea y reanuda el AudioContext en el gesto, lo desbloquea una vez y consulta el estado sin sesión', async () => {
    const { motor, llamadas, contexto } = preparar();
    motor.preparar();
    const ctx = contexto();
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(ctx.fuentes).toHaveLength(1);
    expect(ctx.fuentes[0]!.start).toHaveBeenCalledWith(0);
    await vaciar();
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]!.url).toBe('https://api.ejemplo.test/v1/voz?ngsw-bypass=1');
    expect(llamadas[0]!.init).toMatchObject({ method: 'GET', credentials: 'omit', cache: 'no-store' });
    expect(JSON.stringify(llamadas[0]!.init.headers)).not.toContain('Authorization');
    expect(motor.disponible()).toBe(true);
    motor.preparar();
    await vaciar();
    expect(ctx.fuentes).toHaveLength(1);
    expect(llamadas).toHaveLength(1);
    expect(ContextoFalso.creados).toHaveLength(1);
  });

  it('el estado se guarda 5 minutos; la consulta en vuelo se comparte; lo inválido o fallido no se guarda', async () => {
    let ahora = 0;
    const { motor, llamadas } = preparar({ ahora: () => ahora });
    const [a, b] = await Promise.all([motor.consultarEstado(), motor.consultarEstado()]);
    expect([a, b]).toEqual([true, true]);
    expect(llamadas).toHaveLength(1);
    ahora = VIGENCIA_ESTADO_VOZ_MS - 1;
    await motor.consultarEstado();
    expect(llamadas).toHaveLength(1);
    ahora = VIGENCIA_ESTADO_VOZ_MS;
    expect(motor.disponible()).toBeNull();
    await motor.consultarEstado();
    expect(llamadas).toHaveLength(2);

    for (const guion of [() => respuesta(200, { ...ESTADO, extra: 1 }), () => respuesta(500, null), () => Promise.reject(new TypeError('red'))]) {
      const otro = preparar({ guion });
      expect(await otro.motor.consultarEstado()).toBeNull();
      expect(otro.motor.disponible()).toBeNull();
    }
    const limitado = preparar({ guion: () => respuesta(200, { ...ESTADO, max_caracteres: 20 }) });
    await limitado.motor.consultarEstado();
    expect(limitado.motor.maximoCaracteres()).toBe(20);
  });

  it('dice la frase: POST voz_solicitud.v1 sin sesión, decodifica, suena y avisa inicio y fin', async () => {
    const { motor, llamadas, contexto } = preparar();
    motor.preparar(false);
    const { o, registro } = oyentes();
    motor.decir('Tu reporte está en revisión.', 0.75, o);
    await vaciar();
    const [pedido] = audios(llamadas);
    expect(pedido!.url).toBe('https://api.ejemplo.test/v1/voz/audio?ngsw-bypass=1');
    expect(pedido!.init).toMatchObject({ method: 'POST', credentials: 'omit', cache: 'no-store' });
    expect(pedido!.init.signal).toBeInstanceOf(AbortSignal);
    expect(cuerpo(pedido!)).toEqual({ version: 1, texto: 'Tu reporte está en revisión.', velocidad: 0.75 });
    expect(JSON.stringify(pedido!.init.headers)).not.toContain('Authorization');
    const fuente = contexto().fuentes.at(-1)!;
    expect(fuente.buffer).toEqual({ decodificado: 'Tu reporte está en revisión.' });
    expect(fuente.start).toHaveBeenCalled();
    expect(registro).toEqual(['empezar']);
    fuente.terminar();
    await vaciar();
    expect(registro).toEqual(['empezar', 'terminar']);
  });

  it('con una sesión no anónima envía su token (una consulta por lectura) solo en el audio; sin sesión, sin cabecera', async () => {
    const token = vi.fn(async () => 'jwt-de-prueba');
    const { motor, llamadas } = preparar({ token });
    motor.preparar();
    const { o } = oyentes();
    motor.decir('Uno.', 1, o);
    motor.precargar(['Dos.', 'Tres.'], 1);
    await vaciar();
    expect(audios(llamadas)).toHaveLength(3);
    for (const l of audios(llamadas)) expect((l.init.headers as Record<string, string>)['Authorization']).toBe('Bearer jwt-de-prueba');
    const [estado] = llamadas.filter((l) => !l.url.includes('/audio'));
    expect(JSON.stringify(estado!.init.headers)).not.toContain('Authorization');
    expect(token).toHaveBeenCalledTimes(1);
    motor.detener();
    motor.decir('Cuatro.', 1, o);
    await vaciar();
    expect(token).toHaveBeenCalledTimes(2);

    for (const sinToken of [async () => null, () => Promise.reject(new Error('sin sesión'))]) {
      const otro = preparar({ token: sinToken });
      otro.motor.decir('Hola.', 1, oyentes().o);
      await vaciar();
      expect(JSON.stringify(audios(otro.llamadas)[0]!.init.headers)).not.toContain('Authorization');
    }
  });

  it('TOKEN_SESION_VOZ da el token solo de una sesión no anónima; sin sesión, anónima, sin configurar o con error, null', async () => {
    const casos: [unknown, boolean, string | null][] = [
      [{ data: { session: { access_token: 'jwt-personal', user: { is_anonymous: false } } } }, true, 'jwt-personal'],
      [{ data: { session: { access_token: 'jwt-anonimo', user: { is_anonymous: true } } } }, true, null],
      [{ data: { session: null } }, true, null],
      [new Error('almacenamiento bloqueado'), true, null],
      [{ data: { session: { access_token: 'jwt', user: { is_anonymous: false } } } }, false, null],
    ];
    for (const [sesion, configurado, esperado] of casos) {
      const getSession = vi.fn(async () => {
        if (sesion instanceof Error) throw sesion;
        return sesion;
      });
      TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { configurado, cliente: { auth: { getSession } } } }] });
      expect(await TestBed.inject(TOKEN_SESION_VOZ)()).toBe(esperado);
      TestBed.resetTestingModule();
    }
  });

  it('precarga las frases siguientes y las usa sin volver a pedirlas', async () => {
    const { motor, llamadas } = preparar();
    const { o } = oyentes();
    motor.decir('Uno.', 1, o);
    motor.precargar(['Dos.', 'Tres.'], 1);
    await vaciar();
    expect(audios(llamadas).map((l) => (cuerpo(l) as { texto: string }).texto)).toEqual(['Uno.', 'Dos.', 'Tres.']);
    motor.decir('Dos.', 1, o);
    await vaciar();
    expect(audios(llamadas)).toHaveLength(3);
    // Otra velocidad es otro audio.
    motor.decir('Tres.', 1.25, o);
    await vaciar();
    expect(audios(llamadas)).toHaveLength(4);
  });

  it('pausa real con suspend/resume; liberar suspende el contexto', async () => {
    const { motor, contexto } = preparar();
    motor.preparar(false);
    const ctx = contexto();
    await vaciar();
    motor.pausar();
    expect(ctx.suspend).toHaveBeenCalledTimes(1);
    motor.preparar(false);
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    motor.continuar();
    expect(ctx.resume).toHaveBeenCalledTimes(2);
    await vaciar();
    motor.liberar();
    expect(ctx.suspend).toHaveBeenCalledTimes(2);
    await vaciar();
    motor.liberar();
    expect(ctx.suspend).toHaveBeenCalledTimes(2);
  });

  it('detener aborta las peticiones en vuelo y nada más se avisa; cortar ignora el fin de la fuente cortada', async () => {
    const senales: AbortSignal[] = [];
    const { motor } = preparar({
      guion: (l) =>
        l.url.includes('/audio')
          ? new Promise((_, rechazar) => {
              senales.push(l.init.signal!);
              l.init.signal!.addEventListener('abort', () => rechazar(new DOMException('abortada', 'AbortError')));
            })
          : respuesta(200, ESTADO),
    });
    const { o, registro } = oyentes();
    motor.decir('Uno.', 1, o);
    motor.precargar(['Dos.'], 1);
    await vaciar();
    motor.detener();
    await vaciar();
    expect(senales.every((s) => s.aborted)).toBe(true);
    expect(registro).toEqual([]);

    const otro = preparar();
    const b = oyentes();
    otro.motor.decir('Tres.', 1, b.o);
    await vaciar();
    const fuente = otro.contexto().fuentes.at(-1)!;
    otro.motor.cortar();
    expect(fuente.stop).toHaveBeenCalled();
    fuente.terminar();
    expect(b.registro).toEqual(['empezar']);
  });

  it('voz_ocupada es una espera: reintenta tras Retry-After hasta 3 veces; si sigue ocupada, qtpillo_ocupada', async () => {
    vi.useFakeTimers();
    let intentos = 0;
    const ocupada = () => respuesta(503, { code: 'voz_ocupada' }, { 'retry-after': '2' });
    const { motor, llamadas } = preparar({ guion: (l) => (l.url.includes('/audio') ? (++intentos === 1 ? ocupada() : respuesta(200)) : respuesta(200, ESTADO)) });
    const a = oyentes();
    motor.decir('Uno.', 1, a.o);
    await microtareas();
    await vi.advanceTimersByTimeAsync(1999);
    await microtareas();
    expect(audios(llamadas)).toHaveLength(1);
    expect(a.registro).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await microtareas();
    expect(audios(llamadas)).toHaveLength(2);
    expect(a.registro).toEqual(['empezar']);

    const siempre = preparar({ guion: (l) => (l.url.includes('/audio') ? ocupada() : respuesta(200, ESTADO)) });
    const b = oyentes();
    siempre.motor.decir('Dos.', 1, b.o);
    for (let i = 0; i < 3; i++) {
      await microtareas();
      expect(b.registro).toEqual([]);
      await vi.advanceTimersByTimeAsync(2000);
    }
    await microtareas();
    expect(audios(siempre.llamadas)).toHaveLength(4);
    expect(b.registro).toEqual(['fallar:qtpillo_ocupada']);

    // Sin Retry-After se espera 2 s.
    let sinCabecera = 0;
    const sinRetry = preparar({
      guion: (l) => (l.url.includes('/audio') ? (++sinCabecera === 1 ? respuesta(503, { code: 'voz_ocupada' }) : respuesta(200)) : respuesta(200, ESTADO)),
    });
    const d = oyentes();
    sinRetry.motor.decir('Cuatro.', 1, d.o);
    await microtareas();
    await vi.advanceTimersByTimeAsync(2000);
    await microtareas();
    expect(d.registro).toEqual(['empezar']);

    const larga = preparar({ guion: () => respuesta(503, { code: 'voz_ocupada' }, { 'Retry-After': '6' }) });
    const c = oyentes();
    larga.motor.decir('Tres.', 1, c.o);
    await vi.advanceTimersByTimeAsync(0);
    await microtareas();
    expect(c.registro).toEqual(['fallar:qtpillo_ocupada']);
  });

  it('detener durante la espera del reintento no avisa nada', async () => {
    vi.useFakeTimers();
    const { motor } = preparar({ guion: () => respuesta(503, { code: 'voz_ocupada' }, { 'retry-after': '2' }) });
    const { o, registro } = oyentes();
    motor.decir('Uno.', 1, o);
    await vi.advanceTimersByTimeAsync(10);
    motor.detener();
    await vi.advanceTimersByTimeAsync(3000);
    await microtareas();
    expect(registro).toEqual([]);
  });

  it('cada problema llega como su aviso: 429 límite, 503 no disponible (y se recuerda 60 s), 5xx, red, sin conexión, audio roto', async () => {
    let ahora = 0;
    const casos: [Guion, string][] = [
      [() => respuesta(429, { code: 'limite_voz' }, { 'retry-after': '60' }), 'fallar:qtpillo_limite'],
      [() => respuesta(502, null), 'fallar:qtpillo_no_disponible'],
      [() => respuesta(400, { code: 'otro' }), 'fallar:fallo_voz'],
      [() => respuesta(422, { code: 'contrato_invalido', errores: [{ ruta: '$/velocidad', mensaje: "no cumple 'enum'" }] }), 'fallar:fallo_voz'],
      [() => Promise.reject(new TypeError('Failed to fetch')), 'fallar:qtpillo_sin_conexion'],
      [() => ({ ...respuesta(200), arrayBuffer: () => Promise.reject(new TypeError('cortada')) }), 'fallar:qtpillo_sin_conexion'],
    ];
    for (const [guion, esperado] of casos) {
      const { motor } = preparar({ guion });
      const { o, registro } = oyentes();
      motor.decir('Hola.', 1, o);
      await vaciar();
      expect(registro, esperado).toEqual([esperado]);
    }

    const caida = preparar({ guion: () => respuesta(503, { code: 'voz_no_disponible' }), ahora: () => ahora });
    const a = oyentes();
    caida.motor.decir('Hola.', 1, a.o);
    await vaciar();
    expect(a.registro).toEqual(['fallar:qtpillo_no_disponible']);
    expect(caida.motor.disponible()).toBe(false);
    ahora = VIGENCIA_NO_DISPONIBLE_MS;
    expect(caida.motor.disponible()).toBeNull();

    const sinRed = preparar({ enLinea: false });
    const b = oyentes();
    sinRed.motor.decir('Hola.', 1, b.o);
    sinRed.motor.precargar(['Otra.'], 1);
    await vaciar();
    expect(b.registro).toEqual(['fallar:qtpillo_sin_conexion']);
    expect(sinRed.fetch).not.toHaveBeenCalled();

    const rota = preparar();
    rota.motor.preparar(false);
    rota.contexto().falloDecodificar = true;
    const c = oyentes();
    rota.motor.decir('Hola.', 1, c.o);
    await vaciar();
    expect(c.registro).toEqual(['fallar:fallo_voz']);
  });

  it('sin respuesta en 15 s: qtpillo_sin_conexion', async () => {
    vi.useFakeTimers();
    const { motor } = preparar({
      guion: (l) => new Promise((_, rechazar) => l.init.signal!.addEventListener('abort', () => rechazar(new DOMException('abortada', 'AbortError')))),
    });
    const { o, registro } = oyentes();
    motor.decir('Hola.', 1, o);
    await vi.advanceTimersByTimeAsync(ESPERA_AUDIO_MS);
    await microtareas();
    expect(registro).toEqual(['fallar:qtpillo_sin_conexion']);
  });

  it('422 sin_texto_pronunciable salta la parte; con max_caracteres menor, la frase suena en partes seguidas', async () => {
    const omitida = preparar({
      guion: (l) =>
        l.url.includes('/audio')
          ? respuesta(422, { code: 'contrato_invalido', errores: [{ ruta: '$/texto', mensaje: 'sin_texto_pronunciable' }] })
          : respuesta(200, ESTADO),
    });
    const a = oyentes();
    omitida.motor.decir('Hola.', 1, a.o);
    await vaciar();
    expect(a.registro).toEqual(['terminar']);

    const { motor, llamadas, contexto } = preparar({
      guion: (l) =>
        l.url.includes('/audio') ? respuesta(200, null, {}, (cuerpo(l) as { texto: string }).texto) : respuesta(200, { ...ESTADO, max_caracteres: 12 }),
    });
    await motor.consultarEstado();
    const b = oyentes();
    motor.decir('Primera parte, segunda parte.', 1, b.o);
    await vaciar();
    expect(audios(llamadas).map((l) => (cuerpo(l) as { texto: string }).texto)).toEqual(['Primera', 'parte,', 'segunda', 'parte.']);
    for (let i = 0; i < 4; i++) {
      contexto().fuentes.at(-1)!.terminar();
      await vaciar();
    }
    expect(b.registro).toEqual(['empezar', 'terminar']);
    expect(contexto().fuentes.map((f) => (f.buffer as { decodificado: string }).decodificado)).toEqual(['Primera', 'parte,', 'segunda', 'parte.']);
  });

  it('cada petición lleva hasta 160 caracteres: una frase de 200 se pide en dos partes seguidas', async () => {
    const { motor, llamadas, contexto } = preparar();
    const frase = `${'Una parte de la frase, '.repeat(8)}fin.`;
    expect(frase.length).toBeGreaterThan(160);
    const { o, registro } = oyentes();
    motor.decir(frase, 1, o);
    await vaciar();
    const textos = audios(llamadas).map((l) => (cuerpo(l) as { texto: string }).texto);
    expect(textos).toHaveLength(2);
    expect(textos.every((t) => t.length <= 160)).toBe(true);
    expect(textos.join(' ')).toBe(frase);
    contexto().fuentes.at(-1)!.terminar();
    await vaciar();
    contexto().fuentes.at(-1)!.terminar();
    await vaciar();
    expect(registro).toEqual(['empezar', 'terminar']);
  });

  it('nunca más de 2 peticiones de audio en vuelo; la frase en curso pasa delante de las precargas', async () => {
    const pendientes: { texto: string; responder: () => void }[] = [];
    const { motor, llamadas } = preparar({
      guion: (l) => {
        if (!l.url.includes('/audio')) return respuesta(200, ESTADO);
        const texto = (cuerpo(l) as { texto: string }).texto;
        return new Promise((resolver) => pendientes.push({ texto, responder: () => resolver(respuesta(200, null, {}, texto)) }));
      },
    });
    motor.precargar(['A1 uno.', 'A2 dos.', 'A3 tres.'], 1);
    await vaciar();
    expect(pendientes.map((p) => p.texto)).toEqual(['A1 uno.', 'A2 dos.']);
    const { o, registro } = oyentes();
    motor.decir('Actual.', 1, o);
    await vaciar();
    expect(audios(llamadas)).toHaveLength(2);
    pendientes.shift()!.responder();
    await vaciar();
    expect(pendientes.map((p) => p.texto)).toEqual(['A2 dos.', 'Actual.']);
    pendientes.find((p) => p.texto === 'Actual.')!.responder();
    await vaciar();
    expect(registro).toEqual(['empezar']);
    expect(pendientes.map((p) => p.texto)).toEqual(['A2 dos.', 'Actual.', 'A3 tres.']);
    // Con 2 en vuelo, otra precarga espera turno; al detener se descarta y no llega a pedirse.
    motor.precargar(['A4 cuatro.'], 1);
    await vaciar();
    expect(audios(llamadas)).toHaveLength(4);
    motor.detener();
    pendientes.find((p) => p.texto === 'A2 dos.')!.responder();
    await vaciar();
    expect(audios(llamadas)).toHaveLength(4);
  });

  it('422 lectura_demasiado_larga: parte la frase por el mejor corte y suena cada mitad en orden', async () => {
    const larga = { code: 'contrato_invalido', errores: [{ ruta: '$/texto', mensaje: 'lectura_demasiado_larga' }] };
    const { motor, llamadas, contexto } = preparar({
      guion: (l) => {
        if (!l.url.includes('/audio')) return respuesta(200, ESTADO);
        const texto = (cuerpo(l) as { texto: string }).texto;
        return texto.length > 50 ? respuesta(422, larga) : respuesta(200, null, {}, texto);
      },
    });
    const { o, registro } = oyentes();
    motor.decir('Pagas un millón doscientos mil pesos de multa, y te inmovilizan el vehículo', 1, o);
    await vaciar();
    expect(audios(llamadas).map((l) => (cuerpo(l) as { texto: string }).texto)).toEqual([
      'Pagas un millón doscientos mil pesos de multa, y te inmovilizan el vehículo',
      'Pagas un millón doscientos mil pesos de multa,',
      'y te inmovilizan el vehículo',
    ]);
    expect(registro).toEqual(['empezar']);
    contexto().fuentes.at(-1)!.terminar();
    await vaciar();
    contexto().fuentes.at(-1)!.terminar();
    await vaciar();
    expect(contexto().fuentes.map((f) => (f.buffer as { decodificado: string }).decodificado)).toEqual([
      'Pagas un millón doscientos mil pesos de multa,',
      'y te inmovilizan el vehículo',
    ]);
    expect(registro).toEqual(['empezar', 'terminar']);
  });

  it('si ni partida se puede decir (por debajo del mínimo), avisa fallo_voz y sigue sin cortar la lectura', async () => {
    const larga = { code: 'contrato_invalido', errores: [{ ruta: '$/texto', mensaje: 'lectura_demasiado_larga' }] };
    const { motor, llamadas } = preparar({ guion: (l) => (l.url.includes('/audio') ? respuesta(422, larga) : respuesta(200, ESTADO)) });
    const { o, registro } = oyentes();
    motor.decir('Pagas un millón doscientos mil pesos de multa, y te inmovilizan el vehículo en los patios', 1, o);
    await vaciar();
    expect(registro).toEqual(['avisar:fallo_voz', 'terminar']);
    const pedidos = audios(llamadas).map((l) => (cuerpo(l) as { texto: string }).texto);
    expect(pedidos.length).toBeGreaterThan(1);
    expect(pedidos.slice(1).every((t) => t.length >= 20)).toBe(true);
  });

  it('si la fuente no arranca, fallo_voz', async () => {
    const { motor, contexto } = preparar();
    motor.preparar(false);
    const ctx = contexto();
    ctx.createBufferSource.mockImplementation(() => {
      const fuente = new FuenteFalsa();
      fuente.start.mockImplementation(() => {
        throw new Error('no');
      });
      ctx.fuentes.push(fuente);
      return fuente;
    });
    const { o, registro } = oyentes();
    motor.decir('Hola.', 1, o);
    await vaciar();
    expect(registro).toEqual(['fallar:fallo_voz']);
  });
});
