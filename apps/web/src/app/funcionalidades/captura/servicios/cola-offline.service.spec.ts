import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';
import { vi } from 'vitest';

import fixtureValido from '@contratos/examples/ingesta_reporte.v1.valido.json';
import { SesionService } from '../../../compartido/clientes/sesion.service';
import { ErrorIngesta, PUERTO_INGESTA, type PuertoIngesta } from '../ingesta/puerto-ingesta';
import { ALMACEN_COLA, AlmacenColaMemoria, type EntradaCola } from './almacen-cola';
import {
  CODIGO_OTRA_SESION,
  ColaOfflineService,
  EJECUTOR_EXCLUSIVO,
  FABRICA_CANAL_COLA,
  MENSAJE_OTRA_SESION,
  RELOJ_COLA,
  calcularEspera,
  type EjecutorExclusivo,
} from './cola-offline.service';
import { SubidaEvidenciasService } from './subida-evidencias.service';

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
  TestBed.configureTestingModule({
    providers: [
      ColaOfflineService,
      { provide: ALMACEN_COLA, useValue: almacen },
      { provide: PUERTO_INGESTA, useValue: { ingerir } },
      { provide: SubidaEvidenciasService, useValue: { subir } },
      { provide: SesionService, useValue: { uid, listo: async () => undefined } },
      { provide: FABRICA_CANAL_COLA, useValue: null },
      { provide: RELOJ_COLA, useValue: () => reloj },
      ...(op.ejecutor ? [{ provide: EJECUTOR_EXCLUSIVO, useValue: op.ejecutor }] : [{ provide: EJECUTOR_EXCLUSIVO, useValue: (async (_n, t) => (await t(), true)) as EjecutorExclusivo }]),
    ],
  });
  const cola = TestBed.inject(ColaOfflineService);
  return { cola, almacen, subir, ingerir, orden, uid, avanzar: (ms: number) => (reloj += ms) };
}

describe('ColaOfflineService', () => {
  it('encolar guarda en el dispositivo sin tocar la red', async () => {
    const { cola, almacen, subir, ingerir } = configurar();
    await cola.encolar(entradaNueva());
    expect(subir).not.toHaveBeenCalled();
    expect(ingerir).not.toHaveBeenCalled();
    const [entrada] = await almacen.listar();
    expect(entrada).toMatchObject({ reporte_id: base.reporte_id, uid: UID, estado: 'pendiente', intentos: 0 });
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
