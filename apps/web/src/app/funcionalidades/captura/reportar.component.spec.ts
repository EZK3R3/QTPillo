import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import type { DatosRevision, FotoCapturada } from './modelo';
import { ReportarComponent } from './reportar.component';
import { ColaOfflineService } from './servicios/cola-offline.service';
import { ConsentimientoService, type AvisoLegal, type ConsentimientoGuardado } from './servicios/consentimiento.service';
import { HuellaService } from './servicios/huella.service';
import { ImagenService, LIMITES_RESPALDO } from './servicios/imagen.service';

/**
 * E2 — `/reportar` crea la sesión al abrirse, antes de pedir el aviso: sin sesión previa llama a
 * `asegurarSesion()` una sola vez y el envío reutiliza ese `uid`; con sesión previa no crea otra.
 * Sin red para crearla, la pantalla lo dice (SES-INI) y no pide el aviso. Servicios simulados; datos sintéticos.
 */

const UID_PREVIO = '0e2e0000-0000-4000-8000-000000000001';
const UID_NUEVO = '0e2e0000-0000-4000-8000-000000000002';

const AVISO: AvisoLegal = {
  id: '0e2e0000-0000-4000-8000-0000000000a1',
  version: '2026-09',
  titulo: 'Aviso sintético de tratamiento de datos',
  contenido_md: 'Texto sintético del aviso.',
  sha256: 'e'.repeat(64),
};

const ACEPTADO: ConsentimientoGuardado = { aviso_legal_id: AVISO.id, sha256: AVISO.sha256, version: AVISO.version, aceptado_en: '2026-09-14T14:58:00Z' };

const FOTO: FotoCapturada = {
  imagen: { blob: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }), ancho: 1280, alto: 960, calidad: 0.85 },
  tap: { x: 0.42, y: 0.61 },
  posicion: { lat: 6.2442, lon: -75.5812, precision_m: 12 },
  capturada_en: '2026-09-14T14:59:00Z',
  evidencia_id: '0e2e0000-0000-4000-8000-0000000000f1',
  sha256: 'a'.repeat(64),
  url: 'blob:foto-sintetica-1',
};

const REVISION: DatosRevision = { tipo_vehiculo: null, descripcion: 'e2e sintético' };

/** Lo que el componente usa por dentro para enviar; se alcanza sin pasar por el visor de cámara. */
interface ReportarInterno {
  readonly consentimiento: { set(valor: ConsentimientoGuardado): void };
  readonly fotos: { set(valor: readonly FotoCapturada[]): void };
  enviar(revision: DatosRevision): Promise<void>;
}

function sesionSimulada(uidPrevio: string | null, falla = false) {
  const uid = signal<string | null>(uidPrevio);
  const creadas: string[] = [];
  const asegurarSesion = vi.fn(async () => {
    const actual = uid();
    if (actual) return actual;
    if (falla) throw new Error('sin red (sintético)');
    creadas.push(UID_NUEVO);
    uid.set(UID_NUEVO);
    return UID_NUEVO;
  });
  return { uid, asegurarSesion, creadas };
}

function colaSimulada() {
  let ultimo: string | null = null;
  return {
    iniciar: vi.fn(),
    reconsentir: vi.fn(async () => 0),
    encolar: vi.fn(async (entrada: { reporte_id: string }) => {
      ultimo = entrada.reporte_id;
    }),
    procesar: vi.fn(async () => ({
      ejecutado: true,
      enviados: ultimo ? [{ reporte_id: ultimo, estado: 'recibido', recibido_en: '2026-09-14T15:00:00Z', ya_recibido: false }] : [],
      errores: [],
    })),
    pendientes: signal(0),
    conError: signal([]),
    procesando: signal(false),
    purgadas: signal(0),
    entradas: signal([]),
  };
}

function consentimientoSimulado() {
  return {
    cargarVigente: vi.fn(async () => AVISO),
    estaAceptado: vi.fn(() => false),
    guardado: vi.fn(() => null),
    aceptar: vi.fn(() => ACEPTADO),
  };
}

function montar(proveedorSesion: { provide: unknown; useValue: unknown } | null, supabase: unknown = null) {
  const cola = colaSimulada();
  const consentimientos = consentimientoSimulado();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      ...(proveedorSesion ? [proveedorSesion] : []),
      ...(supabase ? [{ provide: SupabaseService, useValue: supabase }] : []),
      { provide: ConsentimientoService, useValue: consentimientos },
      { provide: ColaOfflineService, useValue: cola },
      { provide: ImagenService, useValue: { cargarLimites: vi.fn(async () => LIMITES_RESPALDO), limites: signal(LIMITES_RESPALDO) } },
      { provide: HuellaService, useValue: { huella: vi.fn(async () => 'f'.repeat(32)) } },
    ],
  });
  const fixture = TestBed.createComponent(ReportarComponent);
  return { fixture, cola, consentimientos };
}

const raiz = (fixture: ComponentFixture<ReportarComponent>) => fixture.nativeElement as HTMLElement;
const porTestid = (fixture: ComponentFixture<ReportarComponent>, id: string) => raiz(fixture).querySelector<HTMLElement>(`[data-testid="${id}"]`);

async function esperarPaso(fixture: ComponentFixture<ReportarComponent>, paso: string): Promise<void> {
  await vi.waitFor(async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    expect(porTestid(fixture, 'pantalla-reportar')?.getAttribute('data-paso')).toBe(paso);
  });
}

async function enviarSinVisor(fixture: ComponentFixture<ReportarComponent>): Promise<void> {
  const interno = fixture.componentInstance as unknown as ReportarInterno;
  interno.consentimiento.set(ACEPTADO);
  interno.fotos.set([FOTO]);
  await interno.enviar(REVISION);
  await esperarPaso(fixture, 'recibo');
}

describe('ReportarComponent: sesión al abrir (E2)', () => {
  beforeEach(() => {
    if (typeof URL.revokeObjectURL !== 'function') {
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() });
    }
  });

  it('sin sesión previa: al abrir crea la sesión una sola vez, antes de pedir el aviso, y el envío reutiliza ese uid', async () => {
    const sesion = sesionSimulada(null);
    const { fixture, cola, consentimientos } = montar({ provide: SesionService, useValue: sesion });
    await esperarPaso(fixture, 'consentimiento');

    expect(sesion.asegurarSesion).toHaveBeenCalledTimes(1);
    expect(sesion.creadas).toEqual([UID_NUEVO]);
    expect(consentimientos.cargarVigente).toHaveBeenCalledTimes(1);
    expect(sesion.asegurarSesion.mock.invocationCallOrder[0]).toBeLessThan(consentimientos.cargarVigente.mock.invocationCallOrder[0] ?? 0);
    expect(porTestid(fixture, 'btn-consentir')).not.toBeNull();

    await enviarSinVisor(fixture);
    expect(sesion.asegurarSesion).toHaveBeenCalledTimes(1);
    expect(sesion.creadas).toEqual([UID_NUEVO]);
    const [entrada] = cola.encolar.mock.calls[0] ?? [];
    expect(entrada).toMatchObject({ uid: UID_NUEVO });
    const { payload } = entrada as unknown as { payload: { evidencias: { ruta_storage: string }[] } };
    expect(payload.evidencias[0]?.ruta_storage.startsWith(`${UID_NUEVO}/`)).toBe(true);
    expect(porTestid(fixture, 'recibo-reporte')?.getAttribute('data-envio')).toBe('enviado');
  });

  it('con sesión previa: reutiliza su uid al abrir y al enviar, sin crear otra', async () => {
    const sesion = sesionSimulada(UID_PREVIO);
    const { fixture, cola } = montar({ provide: SesionService, useValue: sesion });
    await esperarPaso(fixture, 'consentimiento');
    expect(sesion.asegurarSesion).toHaveBeenCalledTimes(1);
    expect(await sesion.asegurarSesion.mock.results[0]?.value).toBe(UID_PREVIO);
    expect(sesion.creadas).toEqual([]);

    await enviarSinVisor(fixture);
    expect(sesion.asegurarSesion).toHaveBeenCalledTimes(1);
    expect(sesion.creadas).toEqual([]);
    expect(cola.encolar.mock.calls[0]?.[0]).toMatchObject({ uid: UID_PREVIO });
  });

  it('si no se puede crear la sesión muestra SES-INI, no pide el aviso y lo reintenta al pulsar', async () => {
    const sesion = sesionSimulada(null, true);
    const { fixture, consentimientos } = montar({ provide: SesionService, useValue: sesion });
    await esperarPaso(fixture, 'error');
    expect(porTestid(fixture, 'error-captura')?.textContent).toContain('Código SES-INI');
    expect(consentimientos.cargarVigente).not.toHaveBeenCalled();

    const reintentar = [...raiz(fixture).querySelectorAll('button')].find((b) => b.textContent?.includes('Intentar de nuevo'));
    reintentar?.click();
    await esperarPaso(fixture, 'error');
    expect(sesion.asegurarSesion).toHaveBeenCalledTimes(2);
    expect(sesion.creadas).toEqual([]);
  });

  describe('con el SesionService real sobre Supabase Auth simulado', () => {
    function supabaseSimulado(persistida: { id: string; is_anonymous: boolean } | null) {
      const maybeSingle = vi.fn(async () => ({ data: { rol: 'ciudadano' }, error: null }));
      const auth = {
        getSession: vi.fn(async () => ({ data: { session: persistida ? { user: persistida } : null }, error: null })),
        onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
        signInAnonymously: vi.fn(async () => ({ data: { user: { id: UID_NUEVO, is_anonymous: true }, session: {} }, error: null })),
      };
      return { configurado: true, cliente: { auth, from: vi.fn(() => ({ select: () => ({ eq: () => ({ maybeSingle }) }) })) }, auth };
    }

    it('sin sesión persistida: una sola sesión anónima entre abrir y enviar', async () => {
      const supabase = supabaseSimulado(null);
      const { fixture, cola } = montar(null, supabase);
      await esperarPaso(fixture, 'consentimiento');
      expect(supabase.auth.signInAnonymously).toHaveBeenCalledTimes(1);
      await enviarSinVisor(fixture);
      expect(supabase.auth.signInAnonymously).toHaveBeenCalledTimes(1);
      expect(cola.encolar.mock.calls[0]?.[0]).toMatchObject({ uid: UID_NUEVO });
    });

    it('con sesión persistida: nunca llama a signInAnonymously y envía con el uid persistido', async () => {
      const supabase = supabaseSimulado({ id: UID_PREVIO, is_anonymous: true });
      const { fixture, cola } = montar(null, supabase);
      await esperarPaso(fixture, 'consentimiento');
      await enviarSinVisor(fixture);
      expect(supabase.auth.signInAnonymously).not.toHaveBeenCalled();
      expect(cola.encolar.mock.calls[0]?.[0]).toMatchObject({ uid: UID_PREVIO });
    });
  });
});
