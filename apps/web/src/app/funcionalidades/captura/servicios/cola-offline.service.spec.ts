import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';
import { vi } from 'vitest';

import fixtureValido from '@contratos/examples/ingesta_reporte.v1.valido.json';
import { SesionService } from '../../../compartido/clientes/sesion.service';
import { ALEATORIO_RED } from '../../../compartido/clientes/sondeo';
import { PUERTO_MEDICION, type EventoPantalla } from '../../../compartido/medicion/puerto-medicion';
import { ESPERA_LIMITE_RESPALDO_MS, ErrorIngesta, PUERTO_INGESTA, mensajeErrorIngesta, type PuertoIngesta } from '../ingesta/puerto-ingesta';
import { ALMACEN_COLA, AlmacenColaMemoria, type EntradaCola } from './almacen-cola';
import {
  CODIGO_OTRA_SESION,
  ColaOfflineService,
  EJECUTOR_EXCLUSIVO,
  FABRICA_CANAL_COLA,
  MENSAJE_OTRA_SESION,
  RELOJ_COLA,
  calcularEspera,
  esperaPorLimite,
  esperaTrasFallo,
  marcarParaResubir,
  type EjecutorExclusivo,
} from './cola-offline.service';
import { SubidaEvidenciasService, clasificarErrorStorage } from './subida-evidencias.service';

const UID = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';
const base = fixtureValido.value as IngestaReporteV1;

function entradaNueva(reporteId = base.reporte_id, uid = UID) {
  const blobs = base.evidencias.map((e, i) => ({
    evidencia_id: `e${i}`,
    ruta_storage: e.ruta_storage.replace(base.reporte_id, reporteId),
    mime: e.mime,
    blob: new Blob([new Uint8Array(8)], { type: e.mime }),
    subido: false,
  }));
  return { reporte_id: reporteId, uid, payload: { ...base, reporte_id: reporteId }, blobs };
}

interface Opciones {
  uid?: string | null;
  ingerir?: PuertoIngesta['ingerir'];
  /** Adaptador que también transporta los originales (`api`): la cola le delega la entrada con `persistir`. */
  enviar?: NonNullable<PuertoIngesta['enviar']>;
  subir?: SubidaEvidenciasService['subir'];
  ejecutor?: EjecutorExclusivo;
}

function configurar(op: Opciones = {}) {
  const almacen = new AlmacenColaMemoria();
  const orden: string[] = [];
  let reloj = 1_000_000;
  const subir = vi.fn(
    op.subir ??
      (async (ruta: string) => {
        orden.push(`subir:${ruta.split('/').pop()}`);
        return 'subido' as const;
      }),
  );
  const ingerir = vi.fn(
    op.ingerir ??
      (async (p: IngestaReporteV1) => {
        orden.push(`ingerir:${p.reporte_id}`);
        return { reporte_id: p.reporte_id, estado: 'recibido' as const, recibido_en: '2026-09-14T13:42:09Z', ya_recibido: false };
      }),
  );
  const uid = signal<string | null>(op.uid === undefined ? UID : op.uid);
  const enviar = op.enviar ? vi.fn(op.enviar) : undefined;
  TestBed.configureTestingModule({
    providers: [
      ColaOfflineService,
      { provide: ALMACEN_COLA, useValue: almacen },
      { provide: PUERTO_INGESTA, useValue: enviar ? { ingerir, enviar } : { ingerir } },
      { provide: SubidaEvidenciasService, useValue: { subir } },
      { provide: SesionService, useValue: { uid, listo: async () => undefined } },
      { provide: FABRICA_CANAL_COLA, useValue: null },
      { provide: RELOJ_COLA, useValue: () => reloj },
      // Azar al máximo: cada espera es exactamente su techo (`calcularEspera`).
      { provide: ALEATORIO_RED, useValue: () => 1 },
      ...(op.ejecutor ? [{ provide: EJECUTOR_EXCLUSIVO, useValue: op.ejecutor }] : [{ provide: EJECUTOR_EXCLUSIVO, useValue: (async (_n, t) => (await t(), true)) as EjecutorExclusivo }]),
    ],
  });
  const cola = TestBed.inject(ColaOfflineService);
  return { cola, almacen, subir, ingerir, enviar, orden, uid, avanzar: (ms: number) => (reloj += ms) };
}

describe('ColaOfflineService', () => {
  it('encolar guarda en el dispositivo, con el nombre estable de cada foto (DA-20), sin tocar la red', async () => {
    const { cola, almacen, subir, ingerir } = configurar();
    await cola.encolar(entradaNueva());
    expect(subir).not.toHaveBeenCalled();
    expect(ingerir).not.toHaveBeenCalled();
    const [entrada] = await almacen.listar();
    expect(entrada).toMatchObject({ reporte_id: base.reporte_id, uid: UID, estado: 'pendiente', intentos: 0 });
    expect(entrada?.nombres_objeto).toEqual(base.evidencias.map((e) => e.ruta_storage.split('/').pop()));
    expect(entrada?.recibos).toBeUndefined();
    expect(cola.pendientes()).toBe(1);
  });

  it('procesar sube cada original, ingiere después y borra la entrada al confirmar', async () => {
    const { cola, almacen, orden } = configurar();
    await cola.encolar(entradaNueva());
    const resumen = await cola.procesar();
    expect(resumen.ejecutado).toBe(true);
    expect(resumen.enviados.map((r) => r.reporte_id)).toEqual([base.reporte_id]);
    expect(orden).toEqual([
      `subir:${base.evidencias[0]?.ruta_storage.split('/').pop()}`,
      `subir:${base.evidencias[1]?.ruta_storage.split('/').pop()}`,
      `ingerir:${base.reporte_id}`,
    ]);
    expect(await almacen.listar()).toEqual([]);
    expect(cola.pendientes()).toBe(0);
  });

  it('con la medición permitida, la confirmación de la base cuenta un paso envio_confirmado; un fallo no cuenta', async () => {
    const eventos: EventoPantalla[] = [];
    TestBed.configureTestingModule({ providers: [{ provide: PUERTO_MEDICION, useValue: { registrar: (e: EventoPantalla) => eventos.push(e) } }] });
    let fallar = true;
    const { cola } = configurar({
      ingerir: async (p: IngestaReporteV1) => {
        if (fallar) throw new ErrorIngesta('red');
        return { reporte_id: p.reporte_id, estado: 'recibido', recibido_en: '2026-09-14T13:42:09Z', ya_recibido: false };
      },
    });
    await cola.encolar(entradaNueva());
    await cola.encolar(entradaNueva('0e2e0000-0000-4000-8000-00000000c0c0'));
    await cola.procesar({ ignorarEspera: true });
    expect(eventos).toEqual([]);
    fallar = false;
    const resumen = await cola.procesar({ ignorarEspera: true });
    expect(resumen.enviados).toHaveLength(2);
    expect(eventos).toEqual([{ tipo: 'captura', paso: 'envio_confirmado' }]);
  });

  it('sin red: queda pendiente con backoff y el reintento no vuelve a subir lo ya subido', async () => {
    let fallar = true;
    const falso = configurar({
      subir: async (ruta: string) => {
        if (ruta.endsWith('.webp') && fallar) throw new ErrorIngesta('red');
        return 'subido';
      },
    });
    await falso.cola.encolar(entradaNueva());

    const primero = await falso.cola.procesar();
    expect(primero.errores[0]?.error.tipo).toBe('red');
    let [entrada] = await falso.almacen.listar();
    expect(entrada).toMatchObject({ estado: 'pendiente', intentos: 1, ultimo_codigo: 'ING-RED' });
    expect(entrada?.blobs.map((b) => b.subido)).toEqual([true, false]);
    expect(entrada?.proximo_intento_en).toBe(1_000_000 + calcularEspera(1));

    // Dentro de la espera no se reintenta (salvo que vuelva la conexión).
    await falso.cola.procesar();
    expect(falso.subir).toHaveBeenCalledTimes(2);

    fallar = false;
    falso.avanzar(calcularEspera(1));
    const segundo = await falso.cola.procesar();
    expect(segundo.enviados).toHaveLength(1);
    expect(falso.subir).toHaveBeenCalledTimes(3); // solo el .webp pendiente
    expect(falso.ingerir).toHaveBeenCalledTimes(1);
    [entrada] = await falso.almacen.listar();
    expect(entrada).toBeUndefined();
  });

  it('un reintento tras un 23505 confirmado no duplica: la ingesta idempotente borra la entrada', async () => {
    const falso = configurar({
      ingerir: async (p) => ({ reporte_id: p.reporte_id, estado: 'en_analisis', recibido_en: null, ya_recibido: true }),
    });
    await falso.cola.encolar(entradaNueva());
    const r = await falso.cola.procesar({ ignorarEspera: true });
    expect(r.enviados[0]).toMatchObject({ ya_recibido: true });
    expect(await falso.almacen.listar()).toEqual([]);
  });

  it('el backoff es exponencial y acotado', () => {
    expect([1, 2, 3, 4].map(calcularEspera)).toEqual([2000, 4000, 8000, 16000]);
    expect(calcularEspera(30)).toBe(5 * 60_000);
  });

  it('la espera tras un fallo es «full jitter»: un azar uniforme entre 0 y el techo del backoff', () => {
    expect(esperaTrasFallo(3, () => 0)).toBe(0);
    expect(esperaTrasFallo(3, () => 0.5)).toBe(4000);
    expect(esperaTrasFallo(3, () => 0.999999)).toBeLessThan(8000);
    expect(esperaTrasFallo(30, () => 1)).toBe(5 * 60_000);
    for (let i = 0; i < 50; i++) {
      const espera = esperaTrasFallo(4);
      expect(espera).toBeGreaterThanOrEqual(0);
      expect(espera).toBeLessThanOrEqual(16_000);
    }
  });

  it('dos procesar() a la vez no suben ni ingieren dos veces (misma instancia)', async () => {
    let liberar: () => void = () => undefined;
    const bloqueo = new Promise<void>((ok) => (liberar = ok));
    const falso = configurar({
      subir: async () => {
        await bloqueo;
        return 'subido';
      },
    });
    await falso.cola.encolar(entradaNueva());
    const a = falso.cola.procesar();
    const b = falso.cola.procesar();
    const c = falso.cola.procesar();
    liberar();
    await Promise.all([a, b, c]);
    expect(falso.subir).toHaveBeenCalledTimes(2);
    expect(falso.ingerir).toHaveBeenCalledTimes(1);
  });

  it('si otra pestaña tiene el cerrojo no se toca la red', async () => {
    const falso = configurar({ ejecutor: async () => false });
    await falso.cola.encolar(entradaNueva());
    const r = await falso.cola.procesar();
    expect(r.ejecutado).toBe(false);
    expect(falso.subir).not.toHaveBeenCalled();
    expect(falso.cola.pendientes()).toBe(1);
  });

  it('una captura de otra sesión se marca con error y no se descarta; vuelve a la cola con su sesión', async () => {
    const falso = configurar({ uid: 'otro-uid' });
    await falso.cola.encolar(entradaNueva());
    await falso.cola.procesar();
    let [entrada] = await falso.almacen.listar();
    expect(entrada).toMatchObject({ estado: 'error', ultimo_codigo: CODIGO_OTRA_SESION, ultimo_mensaje: MENSAJE_OTRA_SESION });
    expect(falso.subir).not.toHaveBeenCalled();
    expect(falso.cola.conError()).toHaveLength(1);

    falso.uid.set(UID);
    await falso.cola.procesar();
    [entrada] = await falso.almacen.listar();
    expect(entrada).toBeUndefined();
    expect(falso.ingerir).toHaveBeenCalledTimes(1);
  });

  it('consentimiento rechazado espera a la persona; reconsentir la devuelve a la cola con el aviso nuevo', async () => {
    let rechazar = true;
    const falso = configurar({
      ingerir: async (p) => {
        if (rechazar) throw new ErrorIngesta('consentimiento', 'HASH');
        return { reporte_id: p.reporte_id, estado: 'recibido', recibido_en: 'x', ya_recibido: false };
      },
    });
    await falso.cola.encolar(entradaNueva());
    await falso.cola.procesar();
    let [entrada]: (EntradaCola | undefined)[] = await falso.almacen.listar();
    expect(entrada).toMatchObject({ estado: 'error', ultimo_tipo: 'consentimiento' });

    await falso.cola.procesar({ ignorarEspera: true });
    expect(falso.ingerir).toHaveBeenCalledTimes(1);

    rechazar = false;
    const nuevoHash = 'a'.repeat(64);
    expect(await falso.cola.reconsentir('aviso-nuevo', nuevoHash)).toBe(1);
    await falso.cola.procesar();
    expect(falso.ingerir).toHaveBeenLastCalledWith(expect.objectContaining({ aviso_legal_id: 'aviso-nuevo', consentimiento_hash: nuevoHash }));
    [entrada] = await falso.almacen.listar();
    expect(entrada).toBeUndefined();
  });
});

/**
 * DA-20 / DA-21 — con un adaptador que transporta los originales (`api`), la cola le delega la entrada entera con
 * `persistir`: no sube a Storage por su cuenta, cada avance del adaptador queda en el dispositivo como `enviando`
 * antes del siguiente paso de red y el estado de error se escribe sobre el último avance (recibos incluidos).
 */
describe('ColaOfflineService — adaptador con transporte propio (api)', () => {
  const recibo = (ruta: string) => ({
    ruta_storage: ruta,
    sha256_servidor: 'a'.repeat(64),
    tamano_bytes: 8,
    mime: 'image/jpeg' as const,
    recibo: `r-${ruta.split('/').pop()}`,
    expira_en: '2026-09-23T12:00:00Z',
  });

  it('delega en enviar(entrada, persistir): sin subir(), cada avance queda guardado antes de seguir y al confirmar se borra', async () => {
    const vistos: string[] = [];
    const f = configurar({
      enviar: async (entrada, persistir) => {
        vistos.push(`estado:${entrada.estado}`);
        const nombres = entrada.nombres_objeto ?? [];
        const conRecibo = { ...entrada, recibos: [{ orden: 1, nombre: nombres[0] ?? '', recibo: recibo(entrada.blobs[0]?.ruta_storage ?? '') }] };
        await persistir(conRecibo);
        vistos.push(`guardada:${(await f.almacen.obtener(entrada.reporte_id))?.recibos?.length}:${(await f.almacen.obtener(entrada.reporte_id))?.estado}`);
        return { reporte_id: entrada.reporte_id, estado: 'recibido' as const, recibido_en: '2026-09-16T12:00:01Z', ya_recibido: false };
      },
    });
    await f.cola.encolar(entradaNueva());
    const r = await f.cola.procesar();
    expect(r.enviados.map((x) => x.reporte_id)).toEqual([base.reporte_id]);
    expect(f.subir).not.toHaveBeenCalled();
    expect(f.ingerir).not.toHaveBeenCalled();
    expect(f.enviar).toHaveBeenCalledTimes(1);
    expect(vistos).toEqual(['estado:enviando', 'guardada:1:enviando']);
    expect(await f.almacen.listar()).toEqual([]);
  });

  it('un error del adaptador se escribe sobre el último avance persistido: recibos y nombres sobreviven al reintento', async () => {
    let fallar = true;
    const f = configurar({
      enviar: async (entrada, persistir) => {
        const nombres = entrada.nombres_objeto ?? [];
        if (fallar) {
          await persistir({ ...entrada, recibos: [{ orden: 1, nombre: nombres[0] ?? '', recibo: recibo(entrada.blobs[0]?.ruta_storage ?? '') }] });
          throw new ErrorIngesta('servidor', 'STORAGE');
        }
        expect(entrada.recibos).toHaveLength(1);
        return { reporte_id: entrada.reporte_id, estado: 'recibido' as const, recibido_en: '2026-09-16T12:00:02Z', ya_recibido: false };
      },
    });
    await f.cola.encolar(entradaNueva());
    const primero = await f.cola.procesar();
    expect(primero.errores[0]?.error.codigo).toBe('ING-SRV-STORAGE');
    let [entrada] = await f.almacen.listar();
    expect(entrada).toMatchObject({ estado: 'pendiente', intentos: 1, ultimo_codigo: 'ING-SRV-STORAGE', ultimo_tipo: 'servidor' });
    expect(entrada?.recibos).toHaveLength(1);
    expect(entrada?.nombres_objeto).toHaveLength(2);
    expect(entrada?.proximo_intento_en).toBe(1_000_000 + calcularEspera(1));

    fallar = false;
    f.avanzar(calcularEspera(1));
    const segundo = await f.cola.procesar();
    expect(segundo.enviados).toHaveLength(1);
    [entrada] = await f.almacen.listar();
    expect(entrada).toBeUndefined();
  });

  it('una validación definitiva del adaptador (nombre repetido, ruta ajena) deja la entrada en error sin reintento automático', async () => {
    const f = configurar({
      enviar: async () => {
        throw new ErrorIngesta('validacion', 'RUTA-AJENA');
      },
    });
    await f.cola.encolar(entradaNueva());
    await f.cola.procesar();
    const [entrada] = await f.almacen.listar();
    expect(entrada).toMatchObject({ estado: 'error', ultimo_codigo: 'ING-VAL-RUTA-AJENA', ultimo_tipo: 'validacion' });
    await f.cola.procesar({ ignorarEspera: true });
    expect(f.enviar).toHaveBeenCalledTimes(1);
    expect(f.cola.conError()).toHaveLength(1);
  });
});

/**
 * DA-08 / E9.5 — un rechazo por límite de ingesta no es un fallo del dispositivo: la entrada queda
 * `pendiente` hasta la hora que fijó el servidor (Retry-After con `api`, ventana con `rpc`), sin backoff
 * exponencial, y ni `online`, ni `focus`, ni «Reintentar» (`ignorarEspera`) la adelantan. La cola sigue
 * con las demás entradas y nunca la trata como bloqueada (no se lista para descartar ni se purga).
 */
describe('ColaOfflineService — límite de ingesta (DA-08)', () => {
  const MIN = 60_000;
  const LIMITADO = '1a2b3c4d-0000-4000-8000-000000000aaa';
  const OTRO_REPORTE = '1a2b3c4d-0000-4000-8000-000000000bbb';

  function conLimite(limite: ErrorIngesta['limite'], detalle = '429') {
    let rechazarLimitado = true;
    const falso = configurar({
      ingerir: async (p) => {
        if (p.reporte_id === LIMITADO && rechazarLimitado) throw new ErrorIngesta('limite', detalle, undefined, limite);
        return { reporte_id: p.reporte_id, estado: 'recibido' as const, recibido_en: '2026-09-15T12:00:01Z', ya_recibido: false };
      },
    });
    return { ...falso, dejarPasar: () => (rechazarLimitado = false) };
  }

  it('api: queda pendiente hasta Retry-After, con el mensaje humano, y la cola sigue con las demás entradas', async () => {
    const f = conLimite({ espera_ms: 15 * MIN });
    await f.cola.encolar(entradaNueva(LIMITADO));
    f.avanzar(1_000);
    await f.cola.encolar(entradaNueva(OTRO_REPORTE));

    const resumen = await f.cola.procesar({ ignorarEspera: true });
    expect(resumen.errores.map((e) => [e.reporte_id, e.error.tipo])).toEqual([[LIMITADO, 'limite']]);
    expect(resumen.enviados.map((r) => r.reporte_id)).toEqual([OTRO_REPORTE]);

    const [entrada] = await f.almacen.listar();
    expect(entrada).toMatchObject({
      reporte_id: LIMITADO,
      estado: 'pendiente',
      intentos: 1,
      ultimo_tipo: 'limite',
      ultimo_codigo: 'ING-LIM-429',
      ultimo_mensaje: mensajeErrorIngesta('limite'),
    });
    expect(entrada?.proximo_intento_en).toBe(1_001_000 + 15 * MIN);
    expect(entrada?.proximo_intento_en).not.toBe(1_001_000 + calcularEspera(1));
    expect(entrada && esperaPorLimite(entrada)).toBe(true);
    expect(f.cola.enEsperaPorLimite().map((e) => e.reporte_id)).toEqual([LIMITADO]);
    expect(f.cola.conError()).toEqual([]);
    expect(f.cola.pendientes()).toBe(1);
  });

  it('ni forzar, ni online, ni focus adelantan la espera; al vencer se envía una sola vez', async () => {
    const f = conLimite({ espera_ms: 15 * MIN });
    await f.cola.encolar(entradaNueva(LIMITADO));
    await f.cola.procesar();
    expect(f.ingerir).toHaveBeenCalledTimes(1);
    f.dejarPasar();

    await f.cola.procesar({ ignorarEspera: true });
    expect(f.ingerir).toHaveBeenCalledTimes(1);

    f.cola.iniciar();
    await vi.waitFor(() => expect(f.cola.procesando()).toBe(false));
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(f.cola.procesando()).toBe(false));
    await new Promise((ok) => setTimeout(ok, 20));
    expect(f.ingerir).toHaveBeenCalledTimes(1);
    expect(f.subir).toHaveBeenCalledTimes(2); // los originales se subieron una vez; el reintento no los repite
    expect(await f.almacen.listar()).toHaveLength(1);

    f.avanzar(15 * MIN);
    const r = await f.cola.procesar();
    expect(r.enviados.map((x) => x.reporte_id)).toEqual([LIMITADO]);
    expect(f.ingerir).toHaveBeenCalledTimes(2);
    expect(f.subir).toHaveBeenCalledTimes(2);
    expect(await f.almacen.listar()).toEqual([]);
  });

  it('rpc: la espera sale de ventana_minutos del P0001; sin dato legible, 60 min; un nuevo límite reprograma sin bucle', async () => {
    const f = conLimite({ ventana_minutos: 30 }, 'P0001');
    await f.cola.encolar(entradaNueva(LIMITADO));
    await f.cola.procesar();
    let [entrada] = await f.almacen.listar();
    expect(entrada).toMatchObject({ estado: 'pendiente', ultimo_codigo: 'ING-LIM-P0001', proximo_intento_en: 1_000_000 + 30 * MIN });

    f.avanzar(30 * MIN);
    await f.cola.procesar();
    [entrada] = await f.almacen.listar();
    expect(f.ingerir).toHaveBeenCalledTimes(2);
    expect(entrada).toMatchObject({ estado: 'pendiente', intentos: 2, proximo_intento_en: 1_000_000 + 60 * MIN });

    TestBed.resetTestingModule();
    const sinDato = conLimite({});
    await sinDato.cola.encolar(entradaNueva(LIMITADO));
    await sinDato.cola.procesar();
    expect((await sinDato.almacen.listar())[0]?.proximo_intento_en).toBe(1_000_000 + ESPERA_LIMITE_RESPALDO_MS);
  });

  it('una entrada en espera por límite no está bloqueada: no se descarta sola ni se purga', async () => {
    const f = conLimite({ espera_ms: 15 * MIN });
    await f.cola.encolar(entradaNueva(LIMITADO));
    await f.cola.procesar();
    f.avanzar(30 * 24 * 60 * MIN);
    expect(await f.cola.purgarVencidas()).toBe(0);
    expect(f.cola.purgadas()).toBe(0);
    expect(await f.almacen.listar()).toHaveLength(1);
  });
});

describe('ColaOfflineService — cupo de subidas de Storage (403 de la RLS)', () => {
  it('queda pendiente una hora con el mensaje de límite; ni Reintentar ni online la adelantan (sin tormenta de reintentos)', async () => {
    const f = configurar({
      subir: async () => {
        throw clasificarErrorStorage({ status: 403, message: 'new row violates row-level security policy' });
      },
    });
    await f.cola.encolar(entradaNueva());
    await f.cola.procesar();
    const [entrada] = await f.almacen.listar();
    expect(entrada).toMatchObject({ estado: 'pendiente', ultimo_tipo: 'limite', ultimo_codigo: 'ING-LIM-STO403', intentos: 1, proximo_intento_en: 1_000_000 + 60 * 60_000 });
    expect(entrada?.ultimo_mensaje).toContain('Enviaste muchos reportes');
    expect(f.subir).toHaveBeenCalledTimes(1);

    await f.cola.procesar({ ignorarEspera: true });
    await f.cola.procesar({ ignorarEspera: true });
    expect(f.subir).toHaveBeenCalledTimes(1);
    expect(f.ingerir).not.toHaveBeenCalled();
    expect(f.cola.conError()).toEqual([]);
  });
});

describe('ColaOfflineService — evidencia_no_subida (la base no encuentra un original en Storage)', () => {
  const rechazo = () => new ErrorIngesta('validacion', 'EVIDENCIA', { code: 'P0001', message: 'evidencia_no_subida: u/r/e.jpg no esta en Storage' });

  it('marcarParaResubir: todas las fotos sin subir, sin recibos, con los mismos nombres y marcada', () => {
    const entrada = { ...entradaNueva(), nombres_objeto: ['a.jpg'], recibos: [{ orden: 1, nombre: 'a.jpg', recibo: 'r' }] } as unknown as EntradaCola;
    const marcada = marcarParaResubir({ ...entrada, blobs: entrada.blobs.map((b) => ({ ...b, subido: true })) });
    expect(marcada.blobs.every((b) => !b.subido)).toBe(true);
    expect(marcada.recibos).toEqual([]);
    expect(marcada.evidencias_resubidas).toBe(true);
    expect(marcada.reporte_id).toBe(entrada.reporte_id);
  });

  it('vuelve a subir todas las fotos una vez y, si la base las encuentra, confirma el reporte', async () => {
    let rechazos = 1;
    const f = configurar({
      ingerir: async (p) => {
        if (rechazos-- > 0) throw rechazo();
        return { reporte_id: p.reporte_id, estado: 'recibido' as const, recibido_en: '2026-09-14T13:42:09Z', ya_recibido: false };
      },
    });
    const nueva = entradaNueva();
    await f.cola.encolar(nueva);
    const r = await f.cola.procesar();
    expect(r.enviados).toHaveLength(1);
    expect(f.ingerir).toHaveBeenCalledTimes(2);
    expect(f.subir).toHaveBeenCalledTimes(nueva.blobs.length * 2);
    expect(await f.almacen.listar()).toEqual([]);
  });

  it('si después de volver a subir la base sigue sin encontrarla, error visible sin más reintentos', async () => {
    const f = configurar({
      ingerir: async () => {
        throw rechazo();
      },
    });
    const nueva = entradaNueva();
    await f.cola.encolar(nueva);
    await f.cola.procesar();
    const [entrada] = await f.almacen.listar();
    expect(entrada).toMatchObject({ estado: 'error', ultimo_codigo: 'ING-VAL-EVIDENCIA', evidencias_resubidas: true });
    expect(f.cola.conError()).toHaveLength(1);
    expect(f.ingerir).toHaveBeenCalledTimes(2);
    expect(f.subir).toHaveBeenCalledTimes(nueva.blobs.length * 2);

    await f.cola.procesar({ ignorarEspera: true });
    expect(f.ingerir).toHaveBeenCalledTimes(2);
  });
});

