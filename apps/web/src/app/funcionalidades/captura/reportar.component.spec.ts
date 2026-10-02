import { ChangeDetectionStrategy, Component, computed, input, output, signal, type Type } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import fixtureIngesta from '@contratos/examples/ingesta_reporte.v1.valido.json';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';
import { vi } from 'vitest';

import { PUERTO_CAPTCHA, type PuertoCaptcha } from '../../compartido/captcha/puerto-captcha';
import { SesionService } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { PUERTO_MEDICION, type EventoPantalla } from '../../compartido/medicion/puerto-medicion';
import { CARGAR_GALERIA, CARGAR_TESTIMONIO, MODO_GALERIA } from './galeria/modo-galeria';
import { MEDIR_TESTIMONIO, type MedidaTestimonio } from './galeria/testimonio-galeria.component';
import { ErrorIngesta, PUERTO_INGESTA } from './ingesta/puerto-ingesta';
import { ColaClipsService } from './vigilancia/cola-clips.service';
import type { DatosRevision, DisparoVisor, FotoCapturada } from './modelo';
import { ReportarComponent } from './reportar.component';
import { ALMACEN_COLA, AlmacenColaMemoria, type EntradaCola } from './servicios/almacen-cola';
import { espejoExif } from './servicios/exif-escritura';
import { construirMetadatosGaleria } from './servicios/metadatos-captura';
import { ColaOfflineService, FABRICA_CANAL_COLA } from './servicios/cola-offline.service';
import { SubidaEvidenciasService } from './servicios/subida-evidencias.service';
import { ConsentimientoService, ErrorConsentimiento, type AvisoLegal, type ConsentimientoGuardado } from './servicios/consentimiento.service';
import { GpsService } from './servicios/gps.service';
import { HuellaService } from './servicios/huella.service';
import { ImagenService, LIMITES_RESPALDO } from './servicios/imagen.service';
import { VigilanciaComponent } from './vigilancia/vigilancia.component';
import { VisorCamaraComponent } from './visor-camara.component';

/**
 * E2 — `/reportar` crea la sesión al abrirse, antes de pedir el aviso: sin sesión previa llama a
 * `asegurarSesion()` una sola vez y el envío reutiliza ese `uid`; con sesión previa no crea otra.
 * Sin red para crearla, la pantalla lo dice (SES-INI) y no pide el aviso. E5/E6 — consentimiento,
 * disparos (hash por foto, 1..3), revisión, envío write-first con recibo honesto. E8.2 — token `anonimo`
 * solo sin sesión persistida. Servicios simulados; datos sintéticos. El visor real se usa donde basta
 * (en jsdom queda «no disponible»); las pruebas de disparo lo sustituyen por un doble del mismo selector.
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

const ACEPTADO: ConsentimientoGuardado = { aviso_legal_id: AVISO.id, sha256: AVISO.sha256, version: AVISO.version, aceptado_en: '2026-09-14T14:58:00Z', uid: UID_PREVIO, excluir_fotos_entrenamiento: false };

/** El consentimiento aceptado por la sesión vigente del montaje (el consentimiento es de quien lo aceptó). */
function aceptadoDe(): ConsentimientoGuardado {
  return { ...ACEPTADO, uid: TestBed.inject(SesionService).uid() ?? UID_PREVIO };
}

const FOTO: FotoCapturada = {
  imagen: { blob: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }), ancho: 1280, alto: 960, calidad: 0.85 },
  tap: { x: 0.42, y: 0.61 },
  posicion: { lat: 6.2442, lon: -75.5812, precision_m: 12 },
  capturada_en: '2026-09-14T14:59:00Z',
  evidencia_id: '0e2e0000-0000-4000-8000-0000000000f1',
  sha256: 'a'.repeat(64),
  url: 'blob:foto-sintetica-1',
};

const FOTO_2: FotoCapturada = { ...FOTO, evidencia_id: '0e2e0000-0000-4000-8000-0000000000f2', sha256: 'b'.repeat(64), url: 'blob:foto-sintetica-2' };

const REVISION: DatosRevision = { tipo_vehiculo: null, descripcion: 'e2e sintético', excluir_fotos_entrenamiento: false };

function disparo(n: number): DisparoVisor {
  return {
    imagen: { blob: new Blob([new Uint8Array([0xff, 0xd8, n, 0xd9])], { type: 'image/jpeg' }), ancho: 640, alto: 480, calidad: 0.8 },
    tap: { x: 0.5, y: 0.5 },
    posicion: { lat: 6.2442, lon: -75.5812, precision_m: 9 },
    capturada_en: `2026-09-14T15:0${n}:00Z`,
  };
}

/** Doble del visor: mismo selector, entradas y salidas; no toca cámara ni GPS. */
@Component({
  selector: 'qx-visor-camara',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div data-testid="visor-falso" [attr.data-fotos]="fotosTomadas()" [attr.data-limite]="limite()"></div>`,
})
class VisorFalso {
  readonly fotosTomadas = input(0);
  readonly limite = input(3);
  readonly miniatura = input<string | null>(null);
  readonly disparo = output<DisparoVisor>();
  readonly revisar = output<void>();
}

/** Doble del paso de galería (modo demo): misma entrada y salidas; no abre archivos. */
@Component({
  selector: 'qx-captura-galeria',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div data-testid="galeria-falsa" [attr.data-archivo]="archivo().size"></div>`,
})
class GaleriaFalsa {
  readonly archivo = input.required<File>();
  readonly lista = output<DisparoVisor>();
  readonly cancelar = output<void>();
}

/** Doble de vigilancia: mismo selector; no enciende cámara ni detector. */
@Component({
  selector: 'qx-vigilancia',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div data-testid="vigilancia-falsa" [attr.data-origen]="contexto()?.origen_captura ?? 'sin-contexto'">Vigilancia</div>`,
})
class VigilanciaFalsa {
  readonly contexto = input<{ readonly origen_captura: string } | null>(null);
}

/** Doble del paso de Testimonio: misma entrada y salidas; no mide ni previsualiza. */
@Component({
  selector: 'qx-testimonio-galeria',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div data-testid="testimonio-falso" [attr.data-archivo]="archivo().size" [attr.data-origen]="contexto()?.origen_captura ?? 'sin-contexto'"></div>`,
})
class TestimonioFalso {
  readonly archivo = input.required<File>();
  readonly contexto = input<{ readonly origen_captura: string } | null>(null);
  readonly cancelar = output<void>();
  readonly elegirOtro = output<File>();
  readonly enviado = output<{ readonly reporte_id: string; readonly numero_expediente?: string }>();
}

/** Disparo de galería: vía `galeria` con archivo y sin cámara, como lo arma `qx-captura-galeria`. */
function disparoGaleria(): DisparoVisor {
  return {
    ...disparo(7),
    metadatos: construirMetadatosGaleria({
      dispositivo: { plataforma: 'Android', movil: true },
      archivo: { mime_origen: 'image/png', exif_presente: false, convertido: true },
      exif: espejoExif({ fecha: new Date(Date.UTC(2026, 8, 14, 12, 30)), desfase_min: -300, gps: { lat: 6.2502, lon: -75.5685, precision_m: 8 } }),
      procedencia: { capturado_en: 'generado', ubicacion: 'generado', orientacion: 'generado' },
      escenario_demo: 'mde_centro_habil_pico',
    }),
  };
}

/** Lo que el componente usa por dentro; se alcanza sin pasar por el visor de cámara. */
interface ReportarInterno {
  readonly consentimiento: { set(valor: ConsentimientoGuardado): void };
  readonly fotos: { set(valor: readonly FotoCapturada[]): void; (): readonly FotoCapturada[] };
  readonly paso: { set(valor: string): void };
  readonly anuncio: () => string;
  enviar(revision: DatosRevision): Promise<void>;
  aceptarConsentimiento(excluirFotosEntrenamiento?: boolean): void;
}

interface ErrorColaSimulado {
  readonly tipo: string;
  readonly mensajeHumano: string;
  readonly codigo: string;
}

function sesionSimulada(uidPrevio: string | null, falla = false) {
  const uid = signal<string | null>(uidPrevio);
  const creadas: string[] = [];
  const tokens: (string | null | undefined)[] = [];
  const asegurarSesion = vi.fn(async (token?: string | null) => {
    tokens.push(token);
    const actual = uid();
    if (actual) return actual;
    if (falla) throw new Error('sin red (sintético)');
    creadas.push(UID_NUEVO);
    uid.set(UID_NUEVO);
    return UID_NUEVO;
  });
  // `esAnonimo`: el recibo invita a crear la cuenta solo con la sesión anónima (qx-invitacion-cuenta, DA-76).
  return { uid, asegurarSesion, creadas, tokens, listo: vi.fn(async () => undefined), tieneSesion: computed(() => uid() !== null), esAnonimo: computed(() => true) };
}

function colaSimulada(opciones: { error?: ErrorColaSimulado; fallaEncolar?: boolean; reconsentidas?: number; fallaReconsentir?: boolean } = {}) {
  let ultimo: string | null = null;
  return {
    iniciar: vi.fn(),
    reconsentir: vi.fn(async () => {
      if (opciones.fallaReconsentir) throw new Error('IndexedDB no disponible (sintético)');
      return opciones.reconsentidas ?? 0;
    }),
    encolar: vi.fn(async (entrada: { reporte_id: string }) => {
      if (opciones.fallaEncolar) throw new Error('IndexedDB no disponible (sintético)');
      ultimo = entrada.reporte_id;
    }),
    procesar: vi.fn(async () => ({
      ejecutado: true,
      enviados: ultimo && !opciones.error ? [{ reporte_id: ultimo, estado: 'recibido', recibido_en: '2026-09-14T15:00:00Z', ya_recibido: false }] : [],
      errores: ultimo && opciones.error ? [{ reporte_id: ultimo, error: opciones.error }] : [],
    })),
    pendientes: signal(0),
    conError: signal([]),
    procesando: signal(false),
    purgadas: signal(0),
    entradas: signal([]),
  };
}

function consentimientoSimulado(opciones: { aceptado?: boolean; guardado?: ConsentimientoGuardado | null; falla?: unknown } = {}) {
  return {
    cargarVigente: vi.fn(async () => {
      if (opciones.falla) throw opciones.falla;
      return AVISO;
    }),
    estaAceptado: vi.fn((_aviso: AvisoLegal, _uid: string | null) => opciones.aceptado ?? false),
    guardado: vi.fn((uid: string | null) => (opciones.guardado && uid ? { ...opciones.guardado, uid } : null)),
    aceptar: vi.fn((_aviso: AvisoLegal, uid: string) => ({ ...ACEPTADO, uid })),
  };
}

interface OpcionesMontaje {
  /** `PUBLIC_CAPTURA_GALERIA` (DA-61); por defecto vacía, como en un despliegue real. */
  galeria?: '' | 'demo';
  /** Sustituye la carga del paso de galería (`CARGAR_GALERIA`) por su doble. */
  galeriaFalsa?: boolean;
  sesion?: { provide: unknown; useValue: unknown } | null;
  supabase?: unknown;
  cola?: ReturnType<typeof colaSimulada>;
  consentimientos?: ReturnType<typeof consentimientoSimulado>;
  puerto?: PuertoCaptcha;
  /** Sustituye el visor por el doble (solo las pruebas que emiten disparos; el resto usa el visor real). */
  visorFalso?: boolean;
  /** Sustituye la vigilancia embebida por el doble (no enciende cámara/detector en jsdom). */
  vigilanciaFalsa?: boolean;
  /** Sustituye la carga del paso de Testimonio (`CARGAR_TESTIMONIO`) por su doble. */
  testimonioFalso?: boolean;
  /** Dobla la medición del video de Testimonio (jsdom no decodifica video). */
  medirTestimonio?: MedidaTestimonio;
  /** Usa el `ColaOfflineService` real; la prueba provee su almacén, su ingesta y su subida. */
  colaReal?: boolean;
  /** Sustituye el GPS (por defecto, sin posición: el envío de clips queda sin contexto). */
  gps?: unknown;
}

/** GPS simulado: sin posición por defecto (jsdom no tiene geolocation). */
function gpsSimulado(posicion: { lat: number; lon: number; precision_m: number } | null = null) {
  return { iniciar: vi.fn(), detener: vi.fn(), posicion: signal(posicion), estado: signal(posicion ? 'listo' : 'inactivo') };
}

async function montar(op: OpcionesMontaje = {}) {
  const cola = op.cola ?? colaSimulada();
  const consentimientos = op.consentimientos ?? consentimientoSimulado();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      ...(op.sesion ? [op.sesion] : []),
      ...(op.supabase ? [{ provide: SupabaseService, useValue: op.supabase }] : []),
      ...(op.puerto ? [{ provide: PUERTO_CAPTCHA, useValue: op.puerto }] : []),
      { provide: ConsentimientoService, useValue: consentimientos },
      { provide: ColaClipsService, useValue: { refrescar: vi.fn(async () => undefined), entradas: signal([]), procesar: vi.fn(async () => ({ enviados: [], errores: [] })), reintentar: vi.fn(async () => ({ enviados: [], errores: [] })), descartar: vi.fn(async () => undefined), encolar: vi.fn(async () => ({ ok: true })) } },
      ...(op.colaReal ? [] : [{ provide: ColaOfflineService, useValue: cola }]),
      { provide: ImagenService, useValue: { cargarLimites: vi.fn(async () => LIMITES_RESPALDO), limites: signal(LIMITES_RESPALDO), capturarFotograma: vi.fn() } },
      { provide: HuellaService, useValue: { huella: vi.fn(async () => 'f'.repeat(32)) } },
      { provide: GpsService, useValue: op.gps ?? gpsSimulado() },
      { provide: MODO_GALERIA, useValue: op.galeria ?? '' },
      ...(op.galeriaFalsa ? [{ provide: CARGAR_GALERIA, useValue: async () => GaleriaFalsa }] : []),
      ...(op.testimonioFalso ? [{ provide: CARGAR_TESTIMONIO, useValue: async () => TestimonioFalso }] : []),
      ...(op.medirTestimonio ? [{ provide: MEDIR_TESTIMONIO, useValue: async () => op.medirTestimonio }] : []),
    ],
  });
  const quitar: Type<unknown>[] = [];
  const agregar: Type<unknown>[] = [];
  if (op.visorFalso) {
    quitar.push(VisorCamaraComponent);
    agregar.push(VisorFalso);
  }
  if (op.vigilanciaFalsa) {
    quitar.push(VigilanciaComponent);
    agregar.push(VigilanciaFalsa);
  }
  if (quitar.length) TestBed.overrideComponent(ReportarComponent, { remove: { imports: quitar }, add: { imports: agregar } });
  await TestBed.compileComponents();
  const fixture = TestBed.createComponent(ReportarComponent);
  return { fixture, cola, consentimientos };
}

const raiz = (fixture: ComponentFixture<ReportarComponent>) => fixture.nativeElement as HTMLElement;
const porTestid = (fixture: ComponentFixture<ReportarComponent>, id: string) => raiz(fixture).querySelector<HTMLElement>(`[data-testid="${id}"]`);
const interno = (fixture: ComponentFixture<ReportarComponent>) => fixture.componentInstance as unknown as ReportarInterno;

async function esperarPaso(fixture: ComponentFixture<ReportarComponent>, paso: string): Promise<void> {
  await vi.waitFor(async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    expect(porTestid(fixture, 'pantalla-reportar')?.getAttribute('data-paso')).toBe(paso);
  });
}

async function enviarSinVisor(fixture: ComponentFixture<ReportarComponent>): Promise<void> {
  const i = interno(fixture);
  i.consentimiento.set(aceptadoDe());
  i.fotos.set([FOTO]);
  await i.enviar(REVISION);
  await esperarPaso(fixture, 'recibo');
}

function visorFalso(fixture: ComponentFixture<ReportarComponent>): VisorFalso {
  return fixture.debugElement.query(By.directive(VisorFalso)).componentInstance as VisorFalso;
}

/** Dispara el `<input type="file">` de la galería secundaria con un archivo dado. */
function elegirDeGaleria(fixture: ComponentFixture<ReportarComponent>, archivo: File): void {
  const entrada = raiz(fixture).querySelector<HTMLInputElement>('[data-testid="input-galeria"]');
  expect(entrada).not.toBeNull();
  Object.defineProperty(entrada, 'files', { configurable: true, value: [archivo] });
  entrada?.dispatchEvent(new Event('change'));
}

describe('ReportarComponent', () => {
  const originales = { crear: URL.createObjectURL, revocar: URL.revokeObjectURL };
  let creadas = 0;

  beforeEach(() => {
    creadas = 0;
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn(() => `blob:sintetica-${++creadas}`) });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() });
  });
  afterEach(() => {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: originales.crear });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: originales.revocar });
  });

  describe('sesión al abrir (E2)', () => {
    it('sin sesión previa: al abrir crea la sesión una sola vez, antes de pedir el aviso, y el envío reutiliza ese uid', async () => {
      const sesion = sesionSimulada(null);
      const { fixture, cola, consentimientos } = await montar({ sesion: { provide: SesionService, useValue: sesion } });
      await esperarPaso(fixture, 'consentimiento');

      expect(sesion.asegurarSesion).toHaveBeenCalledTimes(1);
      expect(sesion.tokens).toEqual([null]);
      expect(sesion.creadas).toEqual([UID_NUEVO]);
      expect(consentimientos.cargarVigente).toHaveBeenCalledTimes(1);
      expect(sesion.asegurarSesion.mock.invocationCallOrder[0]).toBeLessThan(consentimientos.cargarVigente.mock.invocationCallOrder[0] ?? 0);
      expect(porTestid(fixture, 'btn-consentir')).not.toBeNull();
      expect(porTestid(fixture, 'captcha')?.getAttribute('data-activo')).toBe('false');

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
      const { fixture, cola } = await montar({ sesion: { provide: SesionService, useValue: sesion } });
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
      const { fixture, consentimientos } = await montar({ sesion: { provide: SesionService, useValue: sesion } });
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
        const { fixture, cola } = await montar({ supabase });
        await esperarPaso(fixture, 'consentimiento');
        expect(supabase.auth.signInAnonymously).toHaveBeenCalledTimes(1);
        expect(supabase.auth.signInAnonymously).toHaveBeenCalledWith({ options: {} });
        await enviarSinVisor(fixture);
        expect(supabase.auth.signInAnonymously).toHaveBeenCalledTimes(1);
        expect(cola.encolar.mock.calls[0]?.[0]).toMatchObject({ uid: UID_NUEVO });
      });

      it('con sesión persistida: nunca llama a signInAnonymously y envía con el uid persistido', async () => {
        const supabase = supabaseSimulado({ id: UID_PREVIO, is_anonymous: true });
        const { fixture, cola } = await montar({ supabase });
        await esperarPaso(fixture, 'consentimiento');
        await enviarSinVisor(fixture);
        expect(supabase.auth.signInAnonymously).not.toHaveBeenCalled();
        expect(cola.encolar.mock.calls[0]?.[0]).toMatchObject({ uid: UID_PREVIO });
      });
    });
  });

  describe('CAPTCHA (E8.1, E8.2)', () => {
    const puertoActivo = (): PuertoCaptcha => ({ activo: true, obtenerToken: vi.fn(async (accion: string) => `token-${accion}`), reiniciar: vi.fn() });

    it('sin sesión persistida pide el token «anonimo» y lo pasa a asegurarSesion', async () => {
      const puerto = puertoActivo();
      const sesion = sesionSimulada(null);
      const { fixture } = await montar({ sesion: { provide: SesionService, useValue: sesion }, puerto });
      await esperarPaso(fixture, 'consentimiento');
      expect(puerto.obtenerToken).toHaveBeenCalledWith('anonimo', porTestid(fixture, 'captcha'));
      expect(sesion.tokens).toEqual(['token-anonimo']);
      expect(porTestid(fixture, 'captcha')?.getAttribute('data-activo')).toBe('true');
    });

    it('con sesión persistida no pide token aunque el puerto esté activo', async () => {
      const puerto = puertoActivo();
      const sesion = sesionSimulada(UID_PREVIO);
      const { fixture } = await montar({ sesion: { provide: SesionService, useValue: sesion }, puerto });
      await esperarPaso(fixture, 'consentimiento');
      expect(puerto.obtenerToken).not.toHaveBeenCalled();
      expect(sesion.tokens).toEqual([null]);
    });

    it('si el proveedor no carga, la pantalla lo dice con CAP-CARGA y no crea la sesión', async () => {
      const puerto: PuertoCaptcha = { activo: true, obtenerToken: vi.fn(async () => Promise.reject({ codigo: 'CAP-CARGA', mensaje: 'x' })), reiniciar: vi.fn() };
      const sesion = sesionSimulada(null);
      const { fixture, consentimientos } = await montar({ sesion: { provide: SesionService, useValue: sesion }, puerto });
      await esperarPaso(fixture, 'error');
      expect(porTestid(fixture, 'error-captura')?.textContent).toContain('Código CAP-CARGA');
      expect(sesion.asegurarSesion).not.toHaveBeenCalled();
      expect(consentimientos.cargarVigente).not.toHaveBeenCalled();
    });
  });

  describe('consentimiento (E5)', () => {
    it('con el aviso ya aceptado en el dispositivo pasa directo a la captura con el visor real (sin cámara en jsdom: mensaje accionable; sin PUBLIC_CAPTURA_GALERIA, sin selector de archivos)', async () => {
      const sesion = sesionSimulada(UID_PREVIO);
      const consentimientos = consentimientoSimulado({ aceptado: true, guardado: ACEPTADO });
      const { fixture } = await montar({ sesion: { provide: SesionService, useValue: sesion }, consentimientos });
      await esperarPaso(fixture, 'captura');
      expect(porTestid(fixture, 'btn-consentir')).toBeNull();
      expect(porTestid(fixture, 'indicador-pasos')?.getAttribute('data-paso')).toBe('2');
      await vi.waitFor(async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        expect(porTestid(fixture, 'visor-camara')?.getAttribute('data-camara')).toBe('no_disponible');
      });
      expect(porTestid(fixture, 'camara-no-disponible')?.textContent).toContain('Intentar de nuevo');
      expect((porTestid(fixture, 'btn-disparar') as HTMLButtonElement).disabled).toBe(true);
      expect(raiz(fixture).querySelector('input[type="file"]')).toBeNull();
      expect(porTestid(fixture, 'btn-subir-galeria')).toBeNull();
      expect(porTestid(fixture, 'btn-revisar')).toBeNull();
    });

    it('sin red pero con un consentimiento guardado permite capturar; la base lo validará al enviar', async () => {
      const sesion = sesionSimulada(UID_PREVIO);
      const consentimientos = consentimientoSimulado({ falla: new ErrorConsentimiento('CON-RED'), guardado: ACEPTADO });
      const { fixture } = await montar({ sesion: { provide: SesionService, useValue: sesion }, consentimientos });
      await esperarPaso(fixture, 'captura');
    });

    it('sin red y sin consentimiento guardado muestra CON-RED; sin aviso vigente, CON-SIN-AVISO con su mensaje humano', async () => {
      const sesion = sesionSimulada(UID_PREVIO);
      const sinRed = await montar({ sesion: { provide: SesionService, useValue: sesion }, consentimientos: consentimientoSimulado({ falla: new ErrorConsentimiento('CON-RED') }) });
      await esperarPaso(sinRed.fixture, 'error');
      expect(porTestid(sinRed.fixture, 'error-captura')?.textContent).toContain('Código CON-RED');
      TestBed.resetTestingModule();

      const sinAviso = await montar({ sesion: { provide: SesionService, useValue: sesionSimulada(UID_PREVIO) }, consentimientos: consentimientoSimulado({ falla: new ErrorConsentimiento('CON-SIN-AVISO') }) });
      await esperarPaso(sinAviso.fixture, 'error');
      expect(porTestid(sinAviso.fixture, 'error-captura')?.textContent).toContain(new ErrorConsentimiento('CON-SIN-AVISO').mensajeHumano);
      expect(porTestid(sinAviso.fixture, 'error-captura')?.textContent).toContain('Código CON-SIN-AVISO');
      TestBed.resetTestingModule();

      const desconocido = await montar({ sesion: { provide: SesionService, useValue: sesionSimulada(UID_PREVIO) }, consentimientos: consentimientoSimulado({ falla: new TypeError('Failed to fetch') }) });
      await esperarPaso(desconocido.fixture, 'error');
      expect(porTestid(desconocido.fixture, 'error-captura')?.textContent).toContain('Código CON-RED');
    });

    it('aceptar el aviso guarda el consentimiento, pasa a la captura y, si había envíos que reconsentir, reprocesa la cola', async () => {
      const sesion = sesionSimulada(UID_PREVIO);
      const cola = colaSimulada({ reconsentidas: 2 });
      const { fixture, consentimientos } = await montar({ sesion: { provide: SesionService, useValue: sesion }, cola });
      await esperarPaso(fixture, 'consentimiento');
      interno(fixture).aceptarConsentimiento();
      await esperarPaso(fixture, 'captura');
      expect(consentimientos.aceptar).toHaveBeenCalledWith(AVISO, UID_PREVIO, false);
      expect(cola.reconsentir).toHaveBeenCalledWith(ACEPTADO.aviso_legal_id, ACEPTADO.sha256, false);
      await vi.waitFor(() => expect(cola.procesar).toHaveBeenCalledWith({ ignorarEspera: true }));
    });

    it('el consentimiento se consulta con el uid de la sesión: el de otra persona en el dispositivo no cuenta', async () => {
      const sesion = sesionSimulada(UID_NUEVO);
      const consentimientos = consentimientoSimulado({ aceptado: false, guardado: ACEPTADO });
      const { fixture } = await montar({ sesion: { provide: SesionService, useValue: sesion }, consentimientos });
      await esperarPaso(fixture, 'consentimiento');
      expect(consentimientos.estaAceptado).toHaveBeenCalledWith(AVISO, UID_NUEVO);
    });

    it('si la sesión cambió entre la aceptación y el envío, vuelve a pedir el aviso y no encola nada', async () => {
      const sesion = sesionSimulada(UID_PREVIO);
      const cola = colaSimulada();
      const consentimientos = consentimientoSimulado({ aceptado: true, guardado: ACEPTADO });
      const { fixture } = await montar({ sesion: { provide: SesionService, useValue: sesion }, cola, consentimientos });
      await esperarPaso(fixture, 'captura');
      const i = interno(fixture);
      i.fotos.set([FOTO]);
      sesion.uid.set(UID_NUEVO);
      consentimientos.estaAceptado.mockReturnValue(false);
      await i.enviar(REVISION);
      await esperarPaso(fixture, 'consentimiento');
      expect(cola.encolar).not.toHaveBeenCalled();
    });
  });

  /**
   * P-01 — con el aviso vigente cargado del servidor y ya aceptado, abrir la captura reestampa la cola con él (lo
   * guardado con otro aviso se envía con este); sin red no se reestampa, porque sin el aviso vigente no se sabe cuál
   * vale. Si la base rechaza el consentimiento de un envío, «Reportar otra» vuelve a preparar la captura.
   */
  describe('reconsentimiento (P-01)', () => {
    const conSesion = () => ({ provide: SesionService, useValue: sesionSimulada(UID_PREVIO) });
    const pausa = () => new Promise((ok) => setTimeout(ok, 0));

    it('con el aviso vigente ya aceptado, preparar reestampa la cola con él y la envía si cambió alguna entrada', async () => {
      const cola = colaSimulada({ reconsentidas: 2 });
      const consentimientos = consentimientoSimulado({ aceptado: true, guardado: ACEPTADO });
      const { fixture } = await montar({ sesion: conSesion(), consentimientos, cola });
      await esperarPaso(fixture, 'captura');
      expect(cola.reconsentir).toHaveBeenCalledTimes(1);
      expect(cola.reconsentir).toHaveBeenCalledWith(ACEPTADO.aviso_legal_id, ACEPTADO.sha256, false);
      await vi.waitFor(() => expect(cola.procesar).toHaveBeenCalledWith({ ignorarEspera: true }));
    });

    it('si la reestampa no cambió nada no reprocesa; si la cola falla, la captura sigue igual', async () => {
      for (const cola of [colaSimulada(), colaSimulada({ fallaReconsentir: true })]) {
        TestBed.resetTestingModule();
        const consentimientos = consentimientoSimulado({ aceptado: true, guardado: ACEPTADO });
        const { fixture } = await montar({ sesion: conSesion(), consentimientos, cola });
        await esperarPaso(fixture, 'captura');
        await vi.waitFor(() => expect(cola.reconsentir).toHaveBeenCalledTimes(1));
        await pausa();
        expect(cola.procesar).not.toHaveBeenCalled();
        expect(porTestid(fixture, 'pantalla-reportar')?.getAttribute('data-paso')).toBe('captura');
      }
    });

    it('sin red (con un consentimiento guardado) captura sin reestampar; con un aviso aún no aceptado, espera la aceptación', async () => {
      const sinRed = colaSimulada({ reconsentidas: 1 });
      const guardadoSinRed = consentimientoSimulado({ falla: new ErrorConsentimiento('CON-RED'), guardado: ACEPTADO });
      const primero = await montar({ sesion: conSesion(), consentimientos: guardadoSinRed, cola: sinRed });
      await esperarPaso(primero.fixture, 'captura');
      await pausa();
      expect(sinRed.reconsentir).not.toHaveBeenCalled();
      expect(sinRed.procesar).not.toHaveBeenCalled();
      TestBed.resetTestingModule();

      const pendiente = colaSimulada({ reconsentidas: 1 });
      const segundo = await montar({ sesion: conSesion(), cola: pendiente });
      await esperarPaso(segundo.fixture, 'consentimiento');
      await pausa();
      expect(pendiente.reconsentir).not.toHaveBeenCalled();
      interno(segundo.fixture).aceptarConsentimiento();
      await esperarPaso(segundo.fixture, 'captura');
      expect(pendiente.reconsentir).toHaveBeenCalledWith(ACEPTADO.aviso_legal_id, ACEPTADO.sha256, false);
    });

    it('con la cola real: lo guardado con el aviso anterior se envía con el vigente al abrir la captura con él ya aceptado', async () => {
      const base = fixtureIngesta.value as IngestaReporteV1;
      const almacen = new AlmacenColaMemoria();
      const guardada: EntradaCola = {
        reporte_id: base.reporte_id,
        uid: UID_PREVIO,
        payload: { ...base, aviso_legal_id: '0e2e0000-0000-4000-8000-0000000000a0', consentimiento_hash: 'd'.repeat(64) },
        blobs: base.evidencias.map((e, i) => ({ evidencia_id: `e${i}`, ruta_storage: e.ruta_storage, mime: e.mime, blob: new Blob([new Uint8Array(4)]), subido: true })),
        estado: 'pendiente',
        intentos: 1,
        ultimo_codigo: 'ING-RED',
        ultimo_tipo: 'red',
        ultimo_mensaje: 'Sin conexión',
        proximo_intento_en: 0,
        creado_en: '2026-09-14T14:00:00.000Z',
      };
      await almacen.guardar(guardada);
      const ingerir = vi.fn(async (p: IngestaReporteV1) => {
        if (p.aviso_legal_id !== AVISO.id || p.consentimiento_hash !== AVISO.sha256) throw new ErrorIngesta('consentimiento', 'AVISO');
        return { reporte_id: p.reporte_id, estado: 'recibido' as const, recibido_en: '2026-09-14T15:00:00Z', ya_recibido: false };
      });
      TestBed.configureTestingModule({
        providers: [
          ColaOfflineService,
          { provide: ALMACEN_COLA, useValue: almacen },
          { provide: PUERTO_INGESTA, useValue: { ingerir } },
          { provide: SubidaEvidenciasService, useValue: { subir: vi.fn(async () => 'subido' as const) } },
          { provide: FABRICA_CANAL_COLA, useValue: null },
        ],
      });
      const consentimientos = consentimientoSimulado({ aceptado: true, guardado: ACEPTADO });
      const { fixture } = await montar({ sesion: conSesion(), consentimientos, colaReal: true });
      await esperarPaso(fixture, 'captura');
      await vi.waitFor(async () => expect(await almacen.listar()).toEqual([]));
      expect(ingerir).toHaveBeenLastCalledWith(expect.objectContaining({ reporte_id: base.reporte_id, aviso_legal_id: AVISO.id, consentimiento_hash: AVISO.sha256 }));
    });

    it('si la base rechaza el consentimiento del envío, «Reportar otra» vuelve a preparar la captura con el aviso vigente', async () => {
      const cola = colaSimulada({
        error: { tipo: 'consentimiento', mensajeHumano: 'El aviso de tratamiento de datos cambió. Léelo y acéptalo para enviar el reporte.', codigo: 'ING-CON-AVISO' },
      });
      const consentimientos = consentimientoSimulado({ aceptado: true, guardado: ACEPTADO });
      const { fixture } = await montar({ sesion: conSesion(), consentimientos, cola });
      await esperarPaso(fixture, 'captura');
      await enviarSinVisor(fixture);
      expect(porTestid(fixture, 'recibo-reporte')?.textContent).toContain('Código ING-CON-AVISO.');

      // El aviso vigente ya es otro y todavía no se ha aceptado: se muestra para aceptarlo.
      consentimientos.estaAceptado.mockReturnValue(false);
      porTestid(fixture, 'btn-reportar-otra')?.click();
      await esperarPaso(fixture, 'consentimiento');
      expect(consentimientos.cargarVigente).toHaveBeenCalledTimes(2);

      // Un rechazo por otro motivo no vuelve a preparar: «Reportar otra» va directo a la captura.
      interno(fixture).aceptarConsentimiento();
      await esperarPaso(fixture, 'captura');
      TestBed.resetTestingModule();
      const otraCola = colaSimulada({ error: { tipo: 'validacion', mensajeHumano: 'La base rechazó un dato del reporte.', codigo: 'ING-VAL' } });
      const otros = consentimientoSimulado({ aceptado: true, guardado: ACEPTADO });
      const segundo = await montar({ sesion: conSesion(), consentimientos: otros, cola: otraCola });
      await esperarPaso(segundo.fixture, 'captura');
      await enviarSinVisor(segundo.fixture);
      porTestid(segundo.fixture, 'btn-reportar-otra')?.click();
      await esperarPaso(segundo.fixture, 'captura');
      expect(otros.cargarVigente).toHaveBeenCalledTimes(1);
    });
  });

  describe('captura, revisión y envío (E5, E6)', () => {
    async function abrirEnCaptura(cola = colaSimulada(), visor = true) {
      const sesion = sesionSimulada(UID_PREVIO);
      const consentimientos = consentimientoSimulado({ aceptado: true, guardado: ACEPTADO });
      const montado = await montar({ sesion: { provide: SesionService, useValue: sesion }, consentimientos, cola, visorFalso: visor });
      await esperarPaso(montado.fixture, 'captura');
      return { ...montado, sesion };
    }

    it('cada disparo se hashea (SHA-256 real de los bytes), se anuncia y a la tercera foto pasa a revisión', async () => {
      const { fixture } = await abrirEnCaptura();
      const visor = visorFalso(fixture);
      visor.disparo.emit(disparo(1));
      await vi.waitFor(async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        expect(interno(fixture).fotos()).toHaveLength(1);
      });
      const [foto] = interno(fixture).fotos();
      expect(foto?.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(foto?.evidencia_id).toMatch(/^[0-9a-f-]{36}$/);
      expect(foto?.url).toBe('blob:sintetica-1');
      expect(interno(fixture).anuncio()).toBe(`Foto 1 de ${LIMITES_RESPALDO.max_fotos} tomada`);
      expect(porTestid(fixture, 'btn-revisar')?.textContent).toContain('Revisar y enviar (1)');
      expect(porTestid(fixture, 'visor-falso')?.getAttribute('data-fotos')).toBe('1');

      visor.disparo.emit(disparo(2));
      visor.disparo.emit(disparo(3));
      await esperarPaso(fixture, 'revision');
      expect(interno(fixture).fotos()).toHaveLength(3);
      expect(new Set(interno(fixture).fotos().map((f) => f.sha256)).size).toBe(3);
    });

    it('quitar fotos en revisión revoca su URL; sin fotos vuelve a la captura', async () => {
      const { fixture } = await abrirEnCaptura();
      const visor = visorFalso(fixture);
      // Una foto después de la otra, como en la app: la primera de la lista es la de `blob:sintetica-1`.
      visor.disparo.emit(disparo(1));
      await vi.waitFor(() => expect(interno(fixture).fotos()).toHaveLength(1));
      visor.disparo.emit(disparo(2));
      await vi.waitFor(async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        expect(interno(fixture).fotos()).toHaveLength(2);
      });
      porTestid(fixture, 'btn-revisar')?.click();
      await esperarPaso(fixture, 'revision');
      expect(raiz(fixture).querySelectorAll('[data-testid="btn-quitar-foto"]')).toHaveLength(2);

      raiz(fixture).querySelector<HTMLButtonElement>('[data-testid="btn-quitar-foto"]')?.click();
      await esperarPaso(fixture, 'revision');
      expect(interno(fixture).fotos()).toHaveLength(1);
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:sintetica-1');
      expect(interno(fixture).anuncio()).toBe('Foto quitada');

      raiz(fixture).querySelector<HTMLButtonElement>('[data-testid="btn-quitar-foto"]')?.click();
      await esperarPaso(fixture, 'captura');
      expect(interno(fixture).fotos()).toHaveLength(0);
    });

    it('el visor puede pedir volver a revisar y «Tomar otra foto» regresa a la captura', async () => {
      const { fixture } = await abrirEnCaptura();
      visorFalso(fixture).disparo.emit(disparo(1));
      await vi.waitFor(async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        expect(porTestid(fixture, 'btn-revisar')).not.toBeNull();
      });
      visorFalso(fixture).revisar.emit();
      await esperarPaso(fixture, 'revision');
      porTestid(fixture, 'btn-otra-foto')?.click();
      await esperarPaso(fixture, 'captura');
    });

    it('con el visor real: la revisión lista las fotos, quitar una la revoca, «Tomar otra foto» vuelve a la captura con «Revisar y enviar (n)» y este regresa a la revisión', async () => {
      const { fixture } = await abrirEnCaptura(colaSimulada(), false);
      const i = interno(fixture);
      i.fotos.set([FOTO, FOTO_2]);
      i.paso.set('revision');
      await esperarPaso(fixture, 'revision');
      expect(raiz(fixture).querySelectorAll('[data-testid="btn-quitar-foto"]')).toHaveLength(2);
      expect(raiz(fixture).querySelectorAll('[data-testid="miniaturas"] img')).toHaveLength(2);

      raiz(fixture).querySelector<HTMLButtonElement>('[data-testid="btn-quitar-foto"]')?.click();
      await esperarPaso(fixture, 'revision');
      expect(i.fotos().map((f) => f.evidencia_id)).toEqual([FOTO_2.evidencia_id]);
      expect(URL.revokeObjectURL).toHaveBeenCalledWith(FOTO.url);

      porTestid(fixture, 'btn-otra-foto')?.click();
      await esperarPaso(fixture, 'captura');
      expect(porTestid(fixture, 'visor-camara')).not.toBeNull();
      expect(porTestid(fixture, 'contador-fotos')?.textContent).toContain(`1 de ${LIMITES_RESPALDO.max_fotos}`);
      expect(porTestid(fixture, 'btn-revisar')?.textContent).toContain('Revisar y enviar (1)');

      porTestid(fixture, 'btn-revisar')?.click();
      await esperarPaso(fixture, 'revision');
      expect(porTestid(fixture, 'indicador-pasos')?.getAttribute('data-paso')).toBe('3');
    });

    it('un error de la ingesta que no es de red deja el reporte en el dispositivo y el recibo lo dice con su código', async () => {
      const cola = colaSimulada({ error: { tipo: 'validacion', mensajeHumano: 'La base rechazó un dato del reporte.', codigo: 'ING-VAL' } });
      const { fixture } = await abrirEnCaptura(cola, false);
      await enviarSinVisor(fixture);
      const recibo = porTestid(fixture, 'recibo-reporte');
      expect(recibo?.getAttribute('data-envio')).toBe('pendiente');
      expect(recibo?.textContent).toContain('La base rechazó un dato del reporte. Código ING-VAL.');
      expect(interno(fixture).anuncio()).toContain('Guardado en tu dispositivo');
      expect(URL.revokeObjectURL).toHaveBeenCalledWith(FOTO.url);
      expect(interno(fixture).fotos()).toHaveLength(0);
      expect(porTestid(fixture, 'indicador-pasos')?.getAttribute('data-paso')).toBe('4');
    });

    it('sin red el recibo queda pendiente sin aviso técnico: se enviará cuando haya conexión', async () => {
      const cola = colaSimulada({ error: { tipo: 'red', mensajeHumano: 'Sin conexión', codigo: 'ING-RED' } });
      const { fixture } = await abrirEnCaptura(cola, false);
      await enviarSinVisor(fixture);
      const recibo = porTestid(fixture, 'recibo-reporte');
      expect(recibo?.getAttribute('data-envio')).toBe('pendiente');
      expect(recibo?.textContent).not.toContain('ING-RED');
      expect(recibo?.textContent).toContain('Se enviará cuando haya conexión');
    });

    it('si el dispositivo no puede guardar la entrada lo anuncia y no cambia de paso', async () => {
      const cola = colaSimulada({ fallaEncolar: true });
      const { fixture } = await abrirEnCaptura(cola, false);
      const i = interno(fixture);
      i.consentimiento.set(aceptadoDe());
      i.fotos.set([FOTO]);
      await i.enviar(REVISION);
      fixture.detectChanges();
      expect(i.anuncio()).toContain('No pudimos guardar tu reporte en este dispositivo');
      expect(porTestid(fixture, 'pantalla-reportar')?.getAttribute('data-paso')).toBe('captura');
      expect(cola.procesar).not.toHaveBeenCalled();
    });

    it('sin fotos no encola nada', async () => {
      const { fixture, cola } = await abrirEnCaptura(colaSimulada(), false);
      const i = interno(fixture);
      i.consentimiento.set(aceptadoDe());
      i.fotos.set([]);
      await i.enviar(REVISION);
      expect(cola.encolar).not.toHaveBeenCalled();
    });

    it('«Reportar otra» desde el recibo vuelve a la captura', async () => {
      const { fixture } = await abrirEnCaptura(colaSimulada(), false);
      await enviarSinVisor(fixture);
      porTestid(fixture, 'btn-reportar-otra')?.click();
      await esperarPaso(fixture, 'captura');
      expect(porTestid(fixture, 'recibo-reporte')).toBeNull();
    });
  });

  describe('galería en modo demo (DA-61, PUBLIC_CAPTURA_GALERIA)', () => {
    async function abrirConGaleria(galeria: '' | 'demo' = 'demo', cola = colaSimulada()) {
      const sesion = sesionSimulada(UID_PREVIO);
      const consentimientos = consentimientoSimulado({ aceptado: true, guardado: ACEPTADO });
      const montado = await montar({ sesion: { provide: SesionService, useValue: sesion }, consentimientos, cola, visorFalso: true, galeria, galeriaFalsa: true });
      await esperarPaso(montado.fixture, 'captura');
      return montado;
    }

    const archivoPng = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'no-se-envia.png', { type: 'image/png' });

    async function elegirArchivo(fixture: ComponentFixture<ReportarComponent>, archivo = archivoPng()): Promise<void> {
      const entrada = raiz(fixture).querySelector<HTMLInputElement>('[data-testid="input-galeria"]');
      expect(entrada).not.toBeNull();
      Object.defineProperty(entrada, 'files', { configurable: true, value: [archivo] });
      entrada?.dispatchEvent(new Event('change'));
      await esperarPaso(fixture, 'galeria');
    }

    function galeriaFalsa(fixture: ComponentFixture<ReportarComponent>): GaleriaFalsa {
      return fixture.debugElement.query(By.directive(GaleriaFalsa)).componentInstance as GaleriaFalsa;
    }

    it('vacía: ni botón ni <input type="file"> en el DOM', async () => {
      const { fixture } = await abrirConGaleria('');
      expect(porTestid(fixture, 'btn-subir-galeria')).toBeNull();
      expect(raiz(fixture).querySelector('input[type="file"]')).toBeNull();
    });

    it('demo: «Aportar desde galería» sin insignias; el input acepta imágenes del contrato + videos y no lleva capture', async () => {
      const { fixture } = await abrirConGaleria();
      const boton = porTestid(fixture, 'btn-subir-galeria') as HTMLButtonElement;
      expect(boton.textContent).toContain('Aportar desde galería');
      expect(boton.textContent).toContain('Foto o video existente');
      expect(porTestid(fixture, 'insignia-modo-demo')).toBeNull();
      const entradas = raiz(fixture).querySelectorAll<HTMLInputElement>('input[type="file"]');
      expect(entradas).toHaveLength(1);
      expect(entradas[0]?.accept).toBe('image/jpeg,image/png,image/webp,image/heic,image/heif,video/mp4,video/webm,video/quicktime');
      expect(entradas[0]?.hasAttribute('capture')).toBe(false);
      const clic = vi.spyOn(entradas[0]!, 'click').mockImplementation(() => undefined);
      boton.click();
      expect(clic).toHaveBeenCalledTimes(1);
    });

    it('elegir un archivo abre la galería (paso 2); su foto vuelve como disparo de galería, pasa a revisión con la insignia y el recibo la marca', async () => {
      const { fixture, cola } = await abrirConGaleria();
      await elegirArchivo(fixture);
      expect(porTestid(fixture, 'indicador-pasos')?.getAttribute('data-paso')).toBe('2');
      await vi.waitFor(async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        expect(porTestid(fixture, 'galeria-falsa')?.getAttribute('data-archivo')).toBe('8');
      });

      galeriaFalsa(fixture).lista.emit(disparoGaleria());
      await esperarPaso(fixture, 'revision');
      expect(interno(fixture).fotos()).toHaveLength(1);
      expect(interno(fixture).fotos()[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(porTestid(fixture, 'insignia-galeria')?.textContent?.trim()).toBe('Foto de galería');
      expect(interno(fixture).anuncio()).toBe(`Foto de galería añadida. Foto 1 de ${LIMITES_RESPALDO.max_fotos}`);

      await interno(fixture).enviar(REVISION);
      await esperarPaso(fixture, 'recibo');
      const { payload } = (cola.encolar.mock.calls[0]?.[0] ?? {}) as unknown as { payload: { origen_captura: string; metadatos_captura: { via: string; archivo: unknown; escenario_demo: string } } };
      expect(payload.origen_captura).toBe('galeria');
      expect(payload.metadatos_captura).toMatchObject({ via: 'galeria', archivo: { mime_origen: 'image/png', exif_presente: false, convertido: true }, escenario_demo: 'mde_centro_habil_pico' });
      expect(JSON.stringify(payload)).not.toContain('no-se-envia');
      expect(porTestid(fixture, 'recibo-galeria')?.textContent?.trim()).toBe('Foto de galería');
    });

    it('si el chunk de la galería no carga (sin red) lo dice y «Volver a la cámara» regresa a la captura', async () => {
      const sesion = sesionSimulada(UID_PREVIO);
      const consentimientos = consentimientoSimulado({ aceptado: true, guardado: ACEPTADO });
      TestBed.configureTestingModule({ providers: [{ provide: CARGAR_GALERIA, useValue: async () => Promise.reject(new Error('ChunkLoadError')) }] });
      const { fixture } = await montar({ sesion: { provide: SesionService, useValue: sesion }, consentimientos, visorFalso: true, galeria: 'demo' });
      await esperarPaso(fixture, 'captura');
      await elegirArchivo(fixture);
      await vi.waitFor(async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        expect(porTestid(fixture, 'error-galeria-carga')).not.toBeNull();
      });
      [...raiz(fixture).querySelectorAll<HTMLButtonElement>('[data-testid="error-galeria-carga"] button')].find((b) => b.textContent?.includes('Volver a la cámara'))?.click();
      await esperarPaso(fixture, 'captura');
      expect(interno(fixture).fotos()).toHaveLength(0);
    });

    it('«Volver a la cámara» cierra la galería sin añadir fotos', async () => {
      const { fixture } = await abrirConGaleria();
      await elegirArchivo(fixture);
      await vi.waitFor(async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        expect(porTestid(fixture, 'galeria-falsa')).not.toBeNull();
      });
      galeriaFalsa(fixture).cancelar.emit();
      await esperarPaso(fixture, 'captura');
      expect(interno(fixture).fotos()).toHaveLength(0);
      expect(porTestid(fixture, 'btn-subir-galeria')).not.toBeNull();
    });

    it('un reporte con fotos de la cámara no ofrece la galería; si la principal es de galería, sí (hasta el cupo)', async () => {
      const { fixture } = await abrirConGaleria();
      visorFalso(fixture).disparo.emit(disparo(1));
      await vi.waitFor(async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        expect(interno(fixture).fotos()).toHaveLength(1);
      });
      expect(porTestid(fixture, 'btn-subir-galeria')).toBeNull();
      expect(raiz(fixture).querySelector('input[type="file"]')).toBeNull();

      const i = interno(fixture);
      i.fotos.set([{ ...FOTO, metadatos: disparoGaleria().metadatos }]);
      fixture.detectChanges();
      await fixture.whenStable();
      expect(porTestid(fixture, 'btn-subir-galeria')).not.toBeNull();

      i.fotos.set([{ ...FOTO, metadatos: disparoGaleria().metadatos }, FOTO_2, { ...FOTO_2, evidencia_id: '0e2e0000-0000-4000-8000-0000000000f3' }]);
      fixture.detectChanges();
      await fixture.whenStable();
      expect(porTestid(fixture, 'btn-subir-galeria')).toBeNull();
    });
  });

  describe('vista unificada Foto/Vigilancia (CA-captura-unificada-modos)', () => {
    async function abrirUnificada(op: OpcionesMontaje = {}) {
      const sesion = sesionSimulada(UID_PREVIO);
      const consentimientos = consentimientoSimulado({ aceptado: true, guardado: ACEPTADO });
      const montado = await montar({ sesion: { provide: SesionService, useValue: sesion }, consentimientos, visorFalso: true, vigilanciaFalsa: true, ...op });
      await esperarPaso(montado.fixture, 'captura');
      return montado;
    }

    it('un único selector: en Vigilancia el control principal es qx-vigilancia y se ocultan la revisión de fotos y la galería', async () => {
      const { fixture } = await abrirUnificada();
      expect(porTestid(fixture, 'selector-modo')?.getAttribute('data-modo')).toBe('foto');
      expect(porTestid(fixture, 'visor-falso')).not.toBeNull();
      expect(raiz(fixture).querySelector('qx-vigilancia')).toBeNull();

      porTestid(fixture, 'modo-vigilancia')?.click();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(porTestid(fixture, 'selector-modo')?.getAttribute('data-modo')).toBe('vigilancia');
      expect(raiz(fixture).querySelector('qx-vigilancia')).not.toBeNull();
      expect(porTestid(fixture, 'ayuda-vigilancia')).not.toBeNull();
      expect(porTestid(fixture, 'aviso-primer-plano')).toBeNull();
      expect(porTestid(fixture, 'limites-vigilancia-resumen')).toBeNull();
      expect(porTestid(fixture, 'btn-revisar')).toBeNull();
      expect(porTestid(fixture, 'btn-subir-galeria')).toBeNull();

      porTestid(fixture, 'modo-foto')?.click();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(porTestid(fixture, 'selector-modo')?.getAttribute('data-modo')).toBe('foto');
      expect(porTestid(fixture, 'visor-falso')).not.toBeNull();
      expect(interno(fixture).anuncio()).toBe('Modo Foto activo');
    });

    it('cambiar de modo 3 veces preserva las fotos y «Revisar y enviar (N)» solo aparece en modo Foto', async () => {
      const { fixture } = await abrirUnificada();
      const visor = visorFalso(fixture);
      visor.disparo.emit(disparo(1));
      await vi.waitFor(async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        expect(interno(fixture).fotos()).toHaveLength(1);
      });
      visor.disparo.emit(disparo(2));
      await vi.waitFor(async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        expect(interno(fixture).fotos()).toHaveLength(2);
      });
      expect(porTestid(fixture, 'btn-revisar')?.textContent).toContain('Revisar y enviar (2)');

      for (let i = 0; i < 3; i++) {
        porTestid(fixture, 'modo-vigilancia')?.click();
        fixture.detectChanges();
        await fixture.whenStable();
        expect(porTestid(fixture, 'btn-revisar')).toBeNull();
        porTestid(fixture, 'modo-foto')?.click();
        fixture.detectChanges();
        await fixture.whenStable();
        expect(porTestid(fixture, 'btn-revisar')?.textContent).toContain('Revisar y enviar (2)');
      }
      expect(interno(fixture).fotos()).toHaveLength(2);
    });

    it('un error de Testimonio no muta las fotos ni bloquea el disparador', async () => {
      const { fixture } = await abrirUnificada({ galeria: 'demo', medirTestimonio: { duracionS: Number.NaN, reproducible: false } });
      // Una foto de galería mantiene disponible la acción secundaria (el origen lo fija la primera foto).
      interno(fixture).fotos.set([{ ...FOTO, metadatos: disparoGaleria().metadatos }]);
      fixture.detectChanges();
      await fixture.whenStable();
      expect(porTestid(fixture, 'btn-subir-galeria')).not.toBeNull();

      const mp4 = new File([new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0])], 'v.mp4', { type: 'video/mp4' });
      elegirDeGaleria(fixture, mp4);
      await vi.waitFor(async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        expect(porTestid(fixture, 'error-testimonio')).not.toBeNull();
      });
      expect(interno(fixture).fotos()).toHaveLength(1);
      expect(porTestid(fixture, 'error-testimonio')?.textContent).toContain('Código TES-VERIFICAR');

      [...raiz(fixture).querySelectorAll<HTMLButtonElement>('[data-testid="error-testimonio"] button')].find((b) => b.textContent?.includes('Volver a la cámara'))?.click();
      await esperarPaso(fixture, 'captura');
      expect(interno(fixture).fotos()).toHaveLength(1);
      expect(porTestid(fixture, 'visor-falso')).not.toBeNull();
      expect(porTestid(fixture, 'btn-revisar')?.textContent).toContain('Revisar y enviar (1)');
    });
  });

  describe('galería unificada imagen/video (CA-captura-unificada-modos)', () => {
    async function abrirConArchivos(op: OpcionesMontaje = {}) {
      const sesion = sesionSimulada(UID_PREVIO);
      const consentimientos = consentimientoSimulado({ aceptado: true, guardado: ACEPTADO });
      const montado = await montar({ sesion: { provide: SesionService, useValue: sesion }, consentimientos, visorFalso: true, galeria: 'demo', galeriaFalsa: true, testimonioFalso: true, ...op });
      await esperarPaso(montado.fixture, 'captura');
      return montado;
    }

    const png = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'f.png', { type: 'image/png' });
    const mp4 = () => new File([new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0])], 'v.mp4', { type: 'video/mp4' });

    it('una imagen va al flujo de galería de fotos (no a Testimonio)', async () => {
      const { fixture } = await abrirConArchivos();
      elegirDeGaleria(fixture, png());
      await vi.waitFor(async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        expect(porTestid(fixture, 'galeria-falsa')).not.toBeNull();
      });
      expect(porTestid(fixture, 'testimonio-falso')).toBeNull();
    });

    it('un video va a Testimonio y su cancelación no pierde fotos', async () => {
      const { fixture } = await abrirConArchivos();
      elegirDeGaleria(fixture, mp4());
      await vi.waitFor(async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        expect(porTestid(fixture, 'testimonio-falso')).not.toBeNull();
      });
      expect(porTestid(fixture, 'galeria-falsa')).toBeNull();
      expect(porTestid(fixture, 'testimonio-falso')?.getAttribute('data-archivo')).toBe('16');

      const doble = fixture.debugElement.query(By.directive(TestimonioFalso)).componentInstance as TestimonioFalso;
      doble.cancelar.emit();
      await esperarPaso(fixture, 'captura');
      expect(interno(fixture).fotos()).toHaveLength(0);
      expect(porTestid(fixture, 'btn-subir-galeria')).not.toBeNull();
    });

    it('«Elegir otro video» reasigna el archivo del paso Testimonio', async () => {
      const { fixture } = await abrirConArchivos();
      elegirDeGaleria(fixture, mp4());
      await vi.waitFor(async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        expect(porTestid(fixture, 'testimonio-falso')).not.toBeNull();
      });
      const doble = fixture.debugElement.query(By.directive(TestimonioFalso)).componentInstance as TestimonioFalso;
      doble.elegirOtro.emit(new File([new Uint8Array(32)], 'otro.webm', { type: 'video/webm' }));
      fixture.detectChanges();
      await fixture.whenStable();
      expect(porTestid(fixture, 'testimonio-falso')?.getAttribute('data-archivo')).toBe('32');
    });
  });

  describe('medición anónima del embudo (R5.5)', () => {
    /** Puerto de medición falso: lo que la pantalla registra, en orden. */
    function medicionFalsa() {
      const eventos: EventoPantalla[] = [];
      TestBed.configureTestingModule({ providers: [{ provide: PUERTO_MEDICION, useValue: { registrar: (e: EventoPantalla) => eventos.push(e) } }] });
      return eventos;
    }
    const pasos = (eventos: readonly EventoPantalla[]) => eventos.flatMap((e) => (e.tipo === 'captura' ? [e.paso] : []));
    const codigos = (eventos: readonly EventoPantalla[]) => eventos.flatMap((e) => (e.tipo === 'error' ? [e.codigo] : []));

    it('abrir, aceptar el aviso, cada foto con su forma de marcar el vehículo y el envío directo', async () => {
      const eventos = medicionFalsa();
      const { fixture } = await montar({ sesion: { provide: SesionService, useValue: sesionSimulada(UID_PREVIO) }, visorFalso: true });
      await esperarPaso(fixture, 'consentimiento');
      expect(pasos(eventos)).toEqual(['abrir']);
      interno(fixture).aceptarConsentimiento();
      await esperarPaso(fixture, 'captura');
      expect(pasos(eventos)).toEqual(['abrir', 'aviso_aceptado']);

      const objetivo = { clase: 'car', caja: { x: 0.1, y: 0.1, ancho: 0.3, alto: 0.3 }, confianza: 0.9 } as unknown as DisparoVisor['objetivo'];
      // Una foto después de la otra, como en la app (el visor no admite otro disparo mientras procesa uno): cada disparo
      // espera el hash de su foto, así que dos seguidos podrían terminar en otro orden.
      visorFalso(fixture).disparo.emit(disparo(1));
      await vi.waitFor(() => expect(interno(fixture).fotos()).toHaveLength(1));
      visorFalso(fixture).disparo.emit({ ...disparo(2), objetivo });
      await vi.waitFor(() => expect(interno(fixture).fotos()).toHaveLength(2));
      expect(pasos(eventos).slice(2)).toEqual(['foto_tomada', 'vehiculo_manual', 'foto_tomada', 'vehiculo_detector']);

      await interno(fixture).enviar(REVISION);
      await esperarPaso(fixture, 'recibo');
      expect(pasos(eventos).at(-1)).toBe('envio_directo');
      expect(codigos(eventos)).toEqual([]);
      // Nada de lo registrado lleva el uid, el reporte ni la ubicación.
      expect(JSON.stringify(eventos)).not.toMatch(/0e2e0000|6\.24|-75\.58/);
    });

    it('un envío que queda en el dispositivo cuenta como en cola; el error se registra con su código salvo el de red', async () => {
      for (const [error, esperado] of [
        [{ tipo: 'validacion', mensajeHumano: 'La base rechazó un dato del reporte.', codigo: 'ING-VAL' }, ['ING-VAL']],
        [{ tipo: 'red', mensajeHumano: 'Sin conexión', codigo: 'ING-RED' }, []],
      ] as const) {
        TestBed.resetTestingModule();
        const eventos = medicionFalsa();
        const consentimientos = consentimientoSimulado({ aceptado: true, guardado: ACEPTADO });
        const { fixture } = await montar({ sesion: { provide: SesionService, useValue: sesionSimulada(UID_PREVIO) }, consentimientos, cola: colaSimulada({ error }) });
        await esperarPaso(fixture, 'captura');
        await enviarSinVisor(fixture);
        expect(pasos(eventos).at(-1)).toBe('envio_en_cola');
        expect(codigos(eventos)).toEqual(esperado);
      }
    });

    it('un error al preparar la captura se registra con el código que ve la persona', async () => {
      const eventos = medicionFalsa();
      const { fixture } = await montar({ sesion: { provide: SesionService, useValue: sesionSimulada(null, true) } });
      await esperarPaso(fixture, 'error');
      expect(codigos(eventos)).toEqual(['SES-INI']);
    });
  });

  describe('envío de clips y regresión de fotos (CA-vigilancia-envio-clips, T8)', () => {
    it('al entrar en Vigilancia observa el GPS (contexto de envío); sin posición no hay envío', async () => {
      const conGps = gpsSimulado({ lat: 6.24, lon: -75.58, precision_m: 12 });
      const { fixture } = await montar({
        sesion: { provide: SesionService, useValue: sesionSimulada(UID_PREVIO) },
        consentimientos: consentimientoSimulado({ aceptado: true, guardado: ACEPTADO }),
        visorFalso: true,
        vigilanciaFalsa: true,
        gps: conGps,
      });
      await esperarPaso(fixture, 'captura');
      porTestid(fixture, 'modo-vigilancia')?.click();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(conGps.iniciar).toHaveBeenCalled();
      expect(conGps.detener).not.toHaveBeenCalled();
      porTestid(fixture, 'modo-foto')?.click();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(conGps.detener).toHaveBeenCalled();
    });

    it('el contexto del clip estampa la exclusión de fotos del consentimiento (solo true; sin elegirla no va)', async () => {
      const contextoCon = async (excluir: boolean) => {
        const { fixture } = await montar({
          sesion: { provide: SesionService, useValue: sesionSimulada(UID_PREVIO) },
          consentimientos: consentimientoSimulado({ aceptado: true, guardado: { ...ACEPTADO, excluir_fotos_entrenamiento: excluir } }),
          visorFalso: true,
          vigilanciaFalsa: true,
          gps: gpsSimulado({ lat: 6.24, lon: -75.58, precision_m: 12 }),
        });
        await esperarPaso(fixture, 'captura');
        porTestid(fixture, 'modo-vigilancia')?.click();
        fixture.detectChanges();
        await fixture.whenStable();
        const vigilancia = fixture.debugElement.query(By.directive(VigilanciaFalsa)).componentInstance as VigilanciaFalsa;
        const contexto = vigilancia.contexto() as Record<string, unknown> | null;
        TestBed.resetTestingModule();
        return contexto;
      };
      const excluido = await contextoCon(true);
      expect(excluido?.['origen_captura']).toBe('live');
      expect(excluido?.['excluir_fotos_entrenamiento']).toBe(true);
      const incluido = await contextoCon(false);
      expect(incluido?.['origen_captura']).toBe('live');
      expect(incluido && 'excluir_fotos_entrenamiento' in incluido).toBe(false);
    });

    it('las fotos no se mutan ni se reclasifican al cambiar de modo', async () => {
      const { fixture } = await montar({
        sesion: { provide: SesionService, useValue: sesionSimulada(UID_PREVIO) },
        consentimientos: consentimientoSimulado({ aceptado: true, guardado: ACEPTADO }),
        visorFalso: true,
        vigilanciaFalsa: true,
      });
      await esperarPaso(fixture, 'captura');
      visorFalso(fixture).disparo.emit(disparo(1));
      await vi.waitFor(() => expect(interno(fixture).fotos()).toHaveLength(1));
      const antes = interno(fixture).fotos()[0];
      porTestid(fixture, 'modo-vigilancia')?.click();
      fixture.detectChanges();
      await fixture.whenStable();
      porTestid(fixture, 'modo-foto')?.click();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(interno(fixture).fotos()).toHaveLength(1);
      expect(interno(fixture).fotos()[0]).toBe(antes);
    });
  });
});
