import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, NavigationStart, Router, provideRouter, type Event as EventoRouter } from '@angular/router';
import type { EventosUsoV1 } from '@contratos/generated/ts/eventos_uso.v1';
import { Subject } from 'rxjs';
import { vi } from 'vitest';

import { CLAVE_ACCESIBILIDAD, PREFERENCIAS_POR_DEFECTO, serializarPreferencias } from '../accesibilidad/accesibilidad.logica';
import { PreferenciasPrivacidadService } from '../privacidad/preferencias-privacidad.service';
import type { Superficie } from '../superficie/superficie';
import { SUPERFICIE } from '../superficie/superficie-activa';
import { esLoteValido, type NodoRuta, type PreferenciaMedida } from './medicion.logica';
import { INTERVALO_VACIADO_MS, RecolectorMedicion, crearRecolector, preferenciasGuardadas, type DependenciasRecolector } from './recolector-medicion';
import type { EventoPantalla } from './puerto-medicion';

const VISITA = '3f2b8c1e-5d4a-4b7e-9c2f-1a6d8e0b4c93';
const UUID_REPORTE = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';

function ruta(...caminos: string[]): NodoRuta {
  let hijo: NodoRuta | null = null;
  for (const camino of [...caminos].reverse()) hijo = { routeConfig: { path: camino }, firstChild: hijo };
  return { routeConfig: null, firstChild: hijo };
}

function montar(opciones: { navegado?: boolean; preferencias?: PreferenciaMedida[]; raiz?: NodoRuta; permitido?: () => boolean } = {}) {
  const eventosRouter = new Subject<EventoRouter>();
  const estado = { root: opciones.raiz ?? ruta('') };
  const oyentesDocumento = new Map<string, () => void>();
  const oyentesVentana = new Map<string, () => void>();
  const documento = {
    visibilityState: 'visible' as DocumentVisibilityState,
    addEventListener: vi.fn((tipo: string, oyente: () => void) => oyentesDocumento.set(tipo, oyente)),
    removeEventListener: vi.fn((tipo: string) => oyentesDocumento.delete(tipo)),
  };
  const ventana = {
    addEventListener: vi.fn((tipo: string, oyente: () => void) => oyentesVentana.set(tipo, oyente)),
    removeEventListener: vi.fn((tipo: string) => oyentesVentana.delete(tipo)),
  };
  const lotes: EventosUsoV1[] = [];
  const tareas: (() => void)[] = [];
  let reloj = 100;
  let informarVital: ((evento: EventoPantalla) => void) | null = null;
  const dependencias: DependenciasRecolector = {
    permitido: opciones.permitido ?? (() => true),
    router: {
      events: eventosRouter,
      navigated: opciones.navegado ?? true,
      routerState: { snapshot: estado },
    },
    documento: documento as unknown as DependenciasRecolector['documento'],
    ventana: ventana as unknown as DependenciasRecolector['ventana'],
    visitaId: VISITA,
    clienteVersion: 'qtpillo-pwa/0.0.0',
    contexto: { superficie: 'portal', plataforma: 'android', modo: 'navegador', pantalla: 'movil' },
    enviar: (lote) => lotes.push(lote),
    preferenciasActivas: () => opciones.preferencias ?? [],
    vitales: vi.fn((registrar: (evento: EventoPantalla) => void) => {
      informarVital = registrar;
    }),
    ahora: () => (reloj += 10),
    programar: vi.fn((tarea: () => void) => tareas.push(tarea)),
    cancelar: vi.fn(),
  };
  const recolector = new RecolectorMedicion(dependencias);
  const navegar = (raiz: NodoRuta) => {
    estado.root = raiz;
    eventosRouter.next(new NavigationEnd(1, '/x', '/x'));
  };
  const eventos = () => lotes.flatMap((l) => l.eventos);
  return {
    recolector,
    dependencias,
    documento,
    lotes,
    tareas,
    eventos,
    navegar,
    eventosRouter,
    oyentesDocumento,
    oyentesVentana,
    vital: (evento: EventoPantalla) => informarVital?.(evento),
  };
}

describe('RecolectorMedicion', () => {
  it('al iniciar registra la vista actual, la instantánea de accesibilidad y engancha los vitales una sola vez', () => {
    const { recolector, dependencias, eventos, tareas } = montar({ preferencias: ['texto_grande', 'contraste_alto'] });
    recolector.iniciar([]);
    expect(tareas).toHaveLength(1);
    tareas[0]?.();
    expect(eventos()).toEqual([
      { tipo: 'vista', ruta: '/', ms_desde_carga: 110 },
      { tipo: 'accesibilidad', ruta: '/', ms_desde_carga: 120, preferencia: 'texto_grande' },
      { tipo: 'accesibilidad', ruta: '/', ms_desde_carga: 130, preferencia: 'contraste_alto' },
    ]);
    recolector.iniciar([]);
    expect(dependencias.vitales).toHaveBeenCalledTimes(1);
  });

  it('una vista por NavigationEnd con el patrón de la ruta: el lote nunca lleva el identificador del reporte', () => {
    const { recolector, navegar, eventosRouter, lotes } = montar({ navegado: false });
    recolector.iniciar([]);
    eventosRouter.next(new NavigationStart(1, `/mis-reportes/${UUID_REPORTE}`));
    navegar(ruta('mis-reportes', '', ':id'));
    recolector.vaciar();
    expect(lotes).toHaveLength(1);
    expect(lotes[0]?.eventos).toEqual([{ tipo: 'vista', ruta: '/mis-reportes/:id', ms_desde_carga: 110 }]);
    expect(JSON.stringify(lotes)).not.toContain(UUID_REPORTE);
    expect(esLoteValido(lotes[0])).toBe(true);
    expect(lotes[0]).toMatchObject({ version: 1, visita_id: VISITA, cliente_version: 'qtpillo-pwa/0.0.0' });
  });

  it('registra lo que llegó mientras se cargaba con su propia ruta e instante, y descarta las rutas del personal', () => {
    const { recolector, eventos } = montar({ navegado: false });
    recolector.iniciar([
      { evento: { tipo: 'captura', paso: 'abrir' }, ms: 5231, raiz: ruta('reportar', '') },
      { evento: { tipo: 'verificacion', resultado: 'integra' }, ms: 61200, raiz: ruta('backoffice', 'verificar', ':expediente') },
      { evento: { tipo: 'vista' }, ms: 10, raiz: null },
    ]);
    recolector.vaciar();
    expect(eventos()).toEqual([{ tipo: 'captura', ruta: '/reportar', ms_desde_carga: 5231, paso: 'abrir' }]);
  });

  it('los pasos de la captura y las preferencias cuentan una vez por visita; los errores y las vistas siempre', () => {
    const { recolector, eventos } = montar({ navegado: false });
    recolector.iniciar([]);
    const raiz = ruta('reportar', '');
    expect(recolector.registrar({ evento: { tipo: 'captura', paso: 'foto_tomada' }, ms: 1, raiz })).toBe(true);
    expect(recolector.registrar({ evento: { tipo: 'captura', paso: 'foto_tomada' }, ms: 2, raiz })).toBe(false);
    expect(recolector.registrar({ evento: { tipo: 'accesibilidad', preferencia: 'lector_voz' }, ms: 3, raiz })).toBe(true);
    expect(recolector.registrar({ evento: { tipo: 'accesibilidad', preferencia: 'lector_voz' }, ms: 4, raiz })).toBe(false);
    expect(recolector.registrar({ evento: { tipo: 'error', codigo: 'CAP-FALLO' }, ms: 5, raiz })).toBe(true);
    expect(recolector.registrar({ evento: { tipo: 'error', codigo: 'CAP-FALLO' }, ms: 6, raiz })).toBe(true);
    recolector.vaciar();
    expect(eventos().map((e) => e.tipo)).toEqual(['captura', 'accesibilidad', 'error', 'error']);
  });

  it('descarta lo que no cumple el contrato: código libre, vital fuera de rango o más de 24 h desde la carga', () => {
    const { recolector, eventos } = montar({ navegado: false });
    recolector.iniciar([]);
    const raiz = ruta('');
    expect(recolector.registrar({ evento: { tipo: 'error', codigo: 'No se pudo' }, ms: 1, raiz })).toBe(false);
    expect(recolector.registrar({ evento: { tipo: 'vital', metrica: 'LCP', valor: 700_000 }, ms: 1, raiz })).toBe(false);
    expect(recolector.registrar({ evento: { tipo: 'vista' }, ms: 86_400_001, raiz })).toBe(false);
    recolector.vaciar();
    expect(eventos()).toEqual([]);
  });

  it('vacía en lotes de 50: al llegar a 50, con el temporizador de 10 s, al ocultarse y al salir de la página', () => {
    const { recolector, lotes, tareas, dependencias, oyentesDocumento, oyentesVentana, documento } = montar({ navegado: false });
    recolector.iniciar([]);
    const raiz = ruta('');
    for (let i = 0; i < 50; i++) recolector.registrar({ evento: { tipo: 'vista' }, ms: i, raiz });
    expect(lotes).toHaveLength(1);
    expect(lotes[0]?.eventos).toHaveLength(50);

    recolector.registrar({ evento: { tipo: 'vista' }, ms: 60, raiz });
    expect(dependencias.programar).toHaveBeenLastCalledWith(expect.any(Function), INTERVALO_VACIADO_MS);
    tareas.at(-1)?.();
    expect(lotes).toHaveLength(2);

    recolector.registrar({ evento: { tipo: 'vista' }, ms: 70, raiz });
    oyentesDocumento.get('visibilitychange')?.();
    expect(lotes).toHaveLength(2);
    documento.visibilityState = 'hidden';
    oyentesDocumento.get('visibilitychange')?.();
    expect(lotes).toHaveLength(3);
    expect(dependencias.cancelar).toHaveBeenCalled();

    // Con la página oculta, lo que llega (un vital al descargarse) sale enseguida.
    recolector.registrar({ evento: { tipo: 'vital', metrica: 'CLS', valor: 0.02 }, ms: 80, raiz });
    expect(lotes).toHaveLength(4);

    documento.visibilityState = 'visible';
    recolector.registrar({ evento: { tipo: 'vista' }, ms: 90, raiz });
    oyentesVentana.get('pagehide')?.();
    expect(lotes).toHaveLength(5);
    recolector.vaciar();
    expect(lotes).toHaveLength(5);
  });

  it('entrega los vitales como eventos con la ruta actual', () => {
    const { recolector, vital, eventos } = montar();
    recolector.iniciar([]);
    vital({ tipo: 'vital', metrica: 'LCP', valor: 1623.4 });
    recolector.vaciar();
    expect(eventos()).toContainEqual({ tipo: 'vital', metrica: 'LCP', valor: 1623.4, ruta: '/', ms_desde_carga: 120 });
  });

  it('no pasa del tope de 300 eventos por visita', () => {
    const { recolector, eventos } = montar({ navegado: false });
    recolector.iniciar([]);
    const raiz = ruta('');
    for (let i = 0; i < 320; i++) recolector.registrar({ evento: { tipo: 'vista' }, ms: i, raiz });
    recolector.vaciar();
    expect(eventos()).toHaveLength(300);
  });

  it('sin el permiso vigente (retirado antes de que el effect lo detenga) no encola, y el temporizador o pagehide descartan la cola sin enviar', () => {
    let permitido = true;
    const { recolector, lotes, tareas, oyentesVentana } = montar({ navegado: false, permitido: () => permitido });
    recolector.iniciar([]);
    const raiz = ruta('');
    expect(recolector.registrar({ evento: { tipo: 'vista' }, ms: 1, raiz })).toBe(true);
    expect(recolector.registrar({ evento: { tipo: 'error', codigo: 'VER-RED' }, ms: 2, raiz })).toBe(true);
    expect(tareas).toHaveLength(1);

    permitido = false;
    expect(recolector.registrar({ evento: { tipo: 'vista' }, ms: 3, raiz })).toBe(false);
    tareas[0]?.();
    oyentesVentana.get('pagehide')?.();
    expect(lotes).toEqual([]);

    // Si el permiso vuelve, lo descartado no reaparece: solo sale lo registrado después.
    permitido = true;
    recolector.vaciar();
    expect(lotes).toEqual([]);
    expect(recolector.registrar({ evento: { tipo: 'vista' }, ms: 4, raiz })).toBe(true);
    recolector.vaciar();
    expect(lotes).toHaveLength(1);
    expect(lotes[0]?.eventos).toEqual([{ tipo: 'vista', ruta: '/', ms_desde_carga: 4 }]);
  });

  it('detener descarta lo pendiente, quita oyentes y deja de escuchar el router; al reanudar sigue la misma visita', () => {
    const { recolector, lotes, navegar, oyentesDocumento, oyentesVentana, documento } = montar({ navegado: false });
    recolector.iniciar([]);
    recolector.registrar({ evento: { tipo: 'error', codigo: 'VER-RED' }, ms: 1, raiz: ruta('verificar', '') });
    recolector.detener();
    expect(oyentesDocumento.size).toBe(0);
    expect(oyentesVentana.size).toBe(0);
    documento.visibilityState = 'hidden';
    recolector.vaciar();
    navegar(ruta('transparencia'));
    expect(recolector.registrar({ evento: { tipo: 'vista' }, ms: 2, raiz: ruta('') })).toBe(false);
    expect(lotes).toEqual([]);

    recolector.iniciar([]);
    navegar(ruta('transparencia'));
    expect(lotes).toHaveLength(1);
    expect(lotes[0]?.visita_id).toBe(VISITA);
    expect(lotes[0]?.eventos).toEqual([{ tipo: 'vista', ruta: '/transparencia', ms_desde_carga: 110 }]);
  });
});

describe('crearRecolector', () => {
  const PROYECTO = { supabaseUrl: 'https://sintetico.supabase.co', supabaseAnonKey: 'sb_publishable_sintetica' };

  function inyector(superficie: Superficie = 'portal', permitida = signal(true)): Injector {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '', children: [] }]),
        { provide: SUPERFICIE, useValue: superficie },
        { provide: PreferenciasPrivacidadService, useValue: { medicionPermitida: permitida } },
      ],
    });
    return TestBed.inject(Injector);
  }

  beforeEach(() => localStorage.setItem(CLAVE_ACCESIBILIDAD, serializarPreferencias({ ...PREFERENCIAS_POR_DEFECTO, texto: 'maximo' }) ?? ''));
  afterEach(() => localStorage.removeItem(CLAVE_ACCESIBILIDAD));

  const vitalesFalsos = () => {
    const enganchar = vi.fn();
    return { enganchar, cargar: async () => ({ onLCP: enganchar, onINP: enganchar, onCLS: enganchar, onFCP: enganchar, onTTFB: enganchar }) };
  };

  afterEach(() => vi.restoreAllMocks());

  it('sin proyecto configurado o en la superficie backoffice no hay recolector', () => {
    expect(crearRecolector(inyector(), { supabaseUrl: '', supabaseAnonKey: '' })).toBeNull();
    expect(crearRecolector(inyector('backoffice'), PROYECTO)).toBeNull();
  });

  it('la instantánea lee las preferencias guardadas con fallo cerrado; sin almacenamiento, ninguna', () => {
    expect(preferenciasGuardadas(window)).toEqual(['texto_maximo']);
    localStorage.setItem(CLAVE_ACCESIBILIDAD, '{roto');
    expect(preferenciasGuardadas(window)).toEqual([]);
    expect(preferenciasGuardadas(null)).toEqual([]);
    const bloqueado = {
      get localStorage(): Storage {
        throw new DOMException('bloqueado', 'SecurityError');
      },
    };
    expect(preferenciasGuardadas(bloqueado)).toEqual([]);
  });

  it('con proyecto mide con el entorno real: fetch con la clave pública, la instantánea de accesibilidad y ninguna sesión', async () => {
    const pedir = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    const injector = inyector('todo');
    await TestBed.inject(Router).navigateByUrl('/');
    const vitales = vitalesFalsos();
    const recolector = crearRecolector(injector, PROYECTO, vitales.cargar);
    expect(recolector).toBeInstanceOf(RecolectorMedicion);
    recolector?.iniciar([{ evento: { tipo: 'captura', paso: 'abrir' }, ms: 5, raiz: ruta('reportar', '') }]);
    recolector?.vaciar();
    expect(pedir).toHaveBeenCalledTimes(1);
    const [url, init] = pedir.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://sintetico.supabase.co/rest/v1/rpc/registrar_eventos_uso');
    expect(init.headers).toEqual({ apikey: 'sb_publishable_sintetica', 'Content-Type': 'application/json' });
    const lote = (JSON.parse(String(init.body)) as { p_lote: EventosUsoV1 }).p_lote;
    expect(esLoteValido(lote)).toBe(true);
    expect(lote.contexto.superficie).toBe('todo');
    expect(lote.eventos.map((e) => [e.tipo, e.ruta])).toEqual([
      ['vista', '/'],
      ['accesibilidad', '/'],
      ['captura', '/reportar'],
    ]);
    await vi.waitFor(() => expect(vitales.enganchar).toHaveBeenCalledTimes(5));
    recolector?.detener();
  });

  it('el permiso sale de PreferenciasPrivacidadService: retirado, el vaciado descarta la cola y no pide nada', async () => {
    const pedir = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    const permitida = signal(true);
    const injector = inyector('portal', permitida);
    await TestBed.inject(Router).navigateByUrl('/');
    const recolector = crearRecolector(injector, PROYECTO, vitalesFalsos().cargar);
    recolector?.iniciar([{ evento: { tipo: 'captura', paso: 'abrir' }, ms: 5, raiz: ruta('reportar', '') }]);
    permitida.set(false);
    recolector?.vaciar();
    expect(pedir).not.toHaveBeenCalled();
    recolector?.detener();
  });
});
