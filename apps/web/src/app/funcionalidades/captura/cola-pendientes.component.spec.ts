import { Dialog } from '@angular/cdk/dialog';
import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';
import { of } from 'rxjs';
import { vi } from 'vitest';

import fixtureValido from '@contratos/examples/ingesta_reporte.v1.valido.json';
import { SesionService } from '../../compartido/clientes/sesion.service';
import { ColaPendientesComponent } from './cola-pendientes.component';
import { PUERTO_INGESTA, mensajeErrorIngesta } from './ingesta/puerto-ingesta';
import { ALMACEN_COLA, AlmacenColaMemoria, type EntradaCola } from './servicios/almacen-cola';
import { ColaOfflineService, EJECUTOR_EXCLUSIVO, FABRICA_CANAL_COLA, RELOJ_COLA, type EjecutorExclusivo } from './servicios/cola-offline.service';
import { PurgaColaArranqueService } from './servicios/purga-arranque.service';
import { CODIGO_OTRA_SESION } from './servicios/retencion-cola';
import { SubidaEvidenciasService } from './servicios/subida-evidencias.service';

/**
 * `qx-cola-pendientes` (§9.5, A-04, DA-08): nunca dice «Error»; por motivo muestra qué pasa y qué hacer.
 * Cola real con almacén en memoria; ingesta, subida, sesión y diálogo simulados.
 */

const UID = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';
const OTRO = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const AHORA = Date.parse('2026-09-15T12:00:00Z');
const base = fixtureValido.value as IngestaReporteV1;

function entrada(id: string, parcial: Partial<EntradaCola> = {}): EntradaCola {
  return {
    reporte_id: id,
    uid: UID,
    payload: { ...base, reporte_id: id },
    blobs: [{ evidencia_id: `${id}-e`, ruta_storage: `${UID}/${id}/e.jpg`, mime: 'image/jpeg', blob: new Blob([new Uint8Array(4)]), subido: false }],
    estado: 'pendiente',
    intentos: 0,
    ultimo_codigo: null,
    ultimo_tipo: null,
    ultimo_mensaje: null,
    proximo_intento_en: 0,
    creado_en: '2026-09-14T15:00:00Z',
    ...parcial,
  };
}

interface Opciones {
  confirmar?: boolean;
  ejecutor?: EjecutorExclusivo;
  purgadasArranque?: number;
}

async function montar(entradas: EntradaCola[], op: Opciones = {}) {
  const almacen = new AlmacenColaMemoria();
  for (const e of entradas) await almacen.guardar(e);
  const open = vi.fn(() => ({ closed: of(op.confirmar ?? true) }));
  const arranque = { purgadas: signal(op.purgadasArranque ?? 0) };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      ColaOfflineService,
      { provide: ALMACEN_COLA, useValue: almacen },
      { provide: PUERTO_INGESTA, useValue: { ingerir: vi.fn() } },
      { provide: SubidaEvidenciasService, useValue: { subir: vi.fn() } },
      { provide: SesionService, useValue: { uid: signal(UID), listo: async () => undefined } },
      { provide: FABRICA_CANAL_COLA, useValue: null },
      { provide: RELOJ_COLA, useValue: () => AHORA },
      { provide: EJECUTOR_EXCLUSIVO, useValue: op.ejecutor ?? ((async (_n, t) => (await t(), true)) as EjecutorExclusivo) },
      { provide: PurgaColaArranqueService, useValue: arranque },
      { provide: Dialog, useValue: { open } },
    ],
  });
  const cola = TestBed.inject(ColaOfflineService);
  await cola.refrescar();
  const fixture = TestBed.createComponent(ColaPendientesComponent);
  await pintar(fixture);
  return { fixture, cola, almacen, open, arranque };
}

async function pintar(fixture: ComponentFixture<ColaPendientesComponent>): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

const raiz = (fixture: ComponentFixture<ColaPendientesComponent>) => fixture.nativeElement as HTMLElement;
const porTestid = (fixture: ComponentFixture<ColaPendientesComponent>, id: string) => raiz(fixture).querySelector<HTMLElement>(`[data-testid="${id}"]`);
const texto = (fixture: ComponentFixture<ColaPendientesComponent>) => raiz(fixture).textContent ?? '';

describe('ColaPendientesComponent', () => {
  it('sin entradas ni purgas no pinta nada', async () => {
    const f = await montar([]);
    expect(porTestid(f.fixture, 'cola-pendientes')).toBeNull();
    expect(porTestid(f.fixture, 'aviso-purga-cola')).toBeNull();
    expect(porTestid(f.fixture, 'cola-mensaje')).toBeNull();
  });

  it('pendiente por red: contador, texto sin alarma y «Reintentar» que fuerza la cola', async () => {
    const f = await montar([entrada('r1', { ultimo_tipo: 'red', ultimo_codigo: 'ING-RED' })]);
    const indicador = porTestid(f.fixture, 'cola-pendientes');
    expect(indicador?.getAttribute('data-motivo')).toBe('red');
    expect(indicador?.getAttribute('data-cantidad')).toBe('1');
    expect(texto(f.fixture)).toContain(mensajeErrorIngesta('red'));
    expect(texto(f.fixture)).toContain('1 reporte pendiente de envío');
    expect(texto(f.fixture)).not.toMatch(/error/i);
    expect(porTestid(f.fixture, 'cola-bloqueadas')).toBeNull();

    const procesar = vi.spyOn(f.cola, 'procesar').mockResolvedValue({ ejecutado: true, enviados: [], errores: [] });
    porTestid(f.fixture, 'btn-reintentar-cola')?.click();
    expect(procesar).toHaveBeenCalledWith({ ignorarEspera: true });
  });

  it('en espera por límite (DA-08): mensaje humano con su código, sin eje, máximo ni ventana, y sin «Reintentar»', async () => {
    const f = await montar([
      entrada('r1', { ultimo_tipo: 'limite', ultimo_codigo: 'ING-LIM-429', ultimo_mensaje: mensajeErrorIngesta('limite'), proximo_intento_en: AHORA + 900_000, intentos: 1 }),
      entrada('r2', { creado_en: '2026-09-14T15:01:00Z' }),
    ]);
    const indicador = porTestid(f.fixture, 'cola-pendientes');
    expect(indicador?.getAttribute('data-motivo')).toBe('limite');
    expect(indicador?.getAttribute('data-cantidad')).toBe('2');
    expect(texto(f.fixture)).toContain(mensajeErrorIngesta('limite'));
    expect(texto(f.fixture)).toContain('Código ING-LIM-429');
    expect(texto(f.fixture)).toContain('2 reportes pendientes de envío');
    expect(texto(f.fixture)).not.toMatch(/autor|dispositivo|máximo|ventana|minutos|error/i);
    expect(porTestid(f.fixture, 'btn-reintentar-cola')).toBeNull();
    expect(porTestid(f.fixture, 'cola-bloqueadas')).toBeNull();
  });

  it('captura de otra sesión: aviso, lista con «Descartar del dispositivo» y confirmación que borra', async () => {
    const f = await montar([entrada('ajena', { uid: OTRO, estado: 'error', ultimo_codigo: CODIGO_OTRA_SESION, ultimo_mensaje: 'Esta captura pertenece a otra sesión' })]);
    expect(porTestid(f.fixture, 'cola-pendientes')?.getAttribute('data-motivo')).toBe('sesion');
    expect(texto(f.fixture)).toContain('pertenece a otra sesión');
    expect(texto(f.fixture)).not.toContain('Código');
    const item = porTestid(f.fixture, 'captura-bloqueada');
    expect(item?.getAttribute('data-reporte')).toBe('ajena');
    expect(item?.textContent).toContain('1 foto');
    expect(item?.textContent).toContain('de otra sesión');

    porTestid(f.fixture, 'btn-descartar-captura')?.click();
    await vi.waitFor(async () => expect(await f.almacen.listar()).toEqual([]));
    await pintar(f.fixture);
    expect(f.open).toHaveBeenCalledTimes(1);
    expect(porTestid(f.fixture, 'cola-mensaje')?.textContent).toContain('Captura descartada');
    expect(porTestid(f.fixture, 'cola-pendientes')).toBeNull();
  });

  it('si la persona conserva la captura no se borra; si el cerrojo está ocupado lo dice', async () => {
    const conservada = await montar([entrada('ajena', { uid: OTRO })], { confirmar: false });
    porTestid(conservada.fixture, 'btn-descartar-captura')?.click();
    await pintar(conservada.fixture);
    expect(await conservada.almacen.listar()).toHaveLength(1);
    expect(porTestid(conservada.fixture, 'cola-mensaje')).toBeNull();
    TestBed.resetTestingModule();

    const ocupada = await montar([entrada('ajena', { uid: OTRO })], { ejecutor: async () => false });
    porTestid(ocupada.fixture, 'btn-descartar-captura')?.click();
    await vi.waitFor(async () => {
      await pintar(ocupada.fixture);
      expect(porTestid(ocupada.fixture, 'cola-mensaje')?.textContent).toContain('Se está enviando una captura');
    });
    expect(await ocupada.almacen.listar()).toHaveLength(1);
  });

  it('consentimiento pendiente: enlace para revisar el aviso y descripción que dice qué espera', async () => {
    const f = await montar([entrada('c1', { estado: 'error', ultimo_tipo: 'consentimiento', ultimo_codigo: 'ING-CON-HASH', ultimo_mensaje: mensajeErrorIngesta('consentimiento') })]);
    expect(porTestid(f.fixture, 'cola-pendientes')?.getAttribute('data-motivo')).toBe('consentimiento');
    expect(texto(f.fixture)).toContain('El aviso de tratamiento de datos cambió');
    expect(raiz(f.fixture).querySelector('a.enlace')?.textContent).toContain('Revisar el aviso');
    expect(porTestid(f.fixture, 'captura-bloqueada')?.textContent).toContain('espera que aceptes el aviso');
    expect(texto(f.fixture)).toContain('Código ING-CON-HASH');
  });

  it('rechazo definitivo: repite el mensaje humano guardado y describe la captura como no aceptada', async () => {
    const f = await montar([entrada('v1', { estado: 'error', ultimo_tipo: 'validacion', ultimo_codigo: 'ING-VAL-22P02', ultimo_mensaje: mensajeErrorIngesta('validacion') })]);
    expect(porTestid(f.fixture, 'cola-pendientes')?.getAttribute('data-motivo')).toBe('validacion');
    expect(texto(f.fixture)).toContain(mensajeErrorIngesta('validacion'));
    expect(texto(f.fixture)).toContain('Código ING-VAL-22P02');
    expect(porTestid(f.fixture, 'captura-bloqueada')?.textContent).toContain('no fue aceptada');
    expect(porTestid(f.fixture, 'btn-reintentar-cola')).toBeNull();

    TestBed.resetTestingModule();
    const sinMensaje = await montar([entrada('v2', { estado: 'error', ultimo_tipo: 'validacion', ultimo_codigo: 'ING-VAL', ultimo_mensaje: null })]);
    expect(texto(sinMensaje.fixture)).toContain('No pudimos aceptar un reporte guardado.');
  });

  it('avisa cuántas capturas borró la purga, sumando la del arranque (N-05) y la de la cola', async () => {
    const una = await montar([], { purgadasArranque: 1 });
    expect(porTestid(una.fixture, 'aviso-purga-cola')?.textContent).toContain('Borramos de este teléfono 1 captura que llevaba más de 7 días');
    TestBed.resetTestingModule();

    const varias = await montar([], { purgadasArranque: 2 });
    varias.cola.purgadas.set(1);
    await pintar(varias.fixture);
    expect(porTestid(varias.fixture, 'aviso-purga-cola')?.textContent).toContain('Borramos de este teléfono 3 capturas que llevaban más de 7 días');
  });
});
