import { Dialog } from '@angular/cdk/dialog';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { vi } from 'vitest';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { SUPERFICIE } from '../../compartido/superficie/superficie-activa';
import type { DatosConfirmacion } from '../../compartido/ui/dialogo-confirmacion.component';
import { ALMACEN_COLA, AlmacenColaMemoria, type EntradaCola } from '../captura/servicios/almacen-cola';
import { EJECUTOR_EXCLUSIVO, FABRICA_CANAL_COLA } from '../captura/servicios/cola-offline.service';
import { SalidaSesionService } from '../captura/servicios/salida-sesion.service';
import { CentroPrivacidadService, ENTORNO_PRIVACIDAD, entornoDelNavegador, type EntornoPrivacidad } from './centro-privacidad.service';

/** `Storage` en memoria con el mismo contrato que el del navegador. */
class AlmacenFalso implements Storage {
  private readonly datos = new Map<string, string>();
  constructor(iniciales: Record<string, string> = {}) {
    for (const [clave, valor] of Object.entries(iniciales)) this.datos.set(clave, valor);
  }
  get length(): number {
    return this.datos.size;
  }
  key(indice: number): string | null {
    return [...this.datos.keys()][indice] ?? null;
  }
  getItem(clave: string): string | null {
    return this.datos.get(clave) ?? null;
  }
  setItem(clave: string, valor: string): void {
    this.datos.set(clave, valor);
  }
  removeItem(clave: string): void {
    this.datos.delete(clave);
  }
  clear(): void {
    this.datos.clear();
  }
  claves(): string[] {
    return [...this.datos.keys()];
  }
}

const TOKEN = JSON.stringify({ access_token: 'eyJ.secreto', refresh_token: 'refresco-secreto' });
const entradaCola = (id: string, creado_en: string) =>
  ({ reporte_id: id, uid: 'uid-1', payload: {}, blobs: [], estado: 'pendiente', intentos: 0, ultimo_codigo: null, ultimo_tipo: null, ultimo_mensaje: null, proximo_intento_en: 0, creado_en }) as unknown as EntradaCola;

describe('CentroPrivacidadService', () => {
  let local: AlmacenFalso;
  let pestana: AlmacenFalso;
  let entorno: { [K in keyof EntornoPrivacidad]: ReturnType<typeof vi.fn> };
  let cola: AlmacenColaMemoria;
  let dialogo: { open: ReturnType<typeof vi.fn> };
  let salida: { cerrarSesion: ReturnType<typeof vi.fn> };
  let signOut: ReturnType<typeof vi.fn>;
  let ejecutor: ReturnType<typeof vi.fn>;
  let canal: { postMessage: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn>; onmessage: null };
  const tieneSesion = signal(true);
  const esAnonimo = signal(true);

  async function crear(): Promise<CentroPrivacidadService> {
    TestBed.configureTestingModule({
      providers: [
        CentroPrivacidadService,
        { provide: ENTORNO_PRIVACIDAD, useValue: entorno },
        { provide: SUPERFICIE, useValue: 'portal' },
        { provide: SesionService, useValue: { listo: () => Promise.resolve(), tieneSesion, esAnonimo } },
        { provide: SupabaseService, useValue: { cliente: { auth: { signOut } } } },
        { provide: SalidaSesionService, useValue: salida },
        { provide: Dialog, useValue: dialogo },
        { provide: EJECUTOR_EXCLUSIVO, useValue: ejecutor },
        { provide: FABRICA_CANAL_COLA, useValue: () => canal },
        { provide: ALMACEN_COLA, useValue: cola },
      ],
    });
    return TestBed.inject(CentroPrivacidadService);
  }

  const responder = (respuesta: boolean) => dialogo.open.mockReturnValue({ closed: of(respuesta) });
  const datosDialogo = (): DatosConfirmacion => dialogo.open.mock.calls.at(-1)![1].data;

  beforeEach(async () => {
    local = new AlmacenFalso({
      'sb-abcdefgh-auth-token': TOKEN,
      'qtpillo.consentimiento': JSON.stringify({ aviso_legal_id: 'a', sha256: 'b'.repeat(64), version: '2', aceptado_en: '2026-09-27T20:00:00.000Z' }),
      'qtpillo.tema': 'oscuro',
      'otra-app.dato': 'x',
    });
    pestana = new AlmacenFalso({ 'algo.de.la.pestana': '1' });
    entorno = {
      local: vi.fn(() => local),
      sesion: vi.fn(() => pestana),
      basesDeDatos: vi.fn().mockResolvedValue(['qtpillo-cola']),
      nombresCache: vi.fn().mockResolvedValue(['ngsw:/:db:control']),
      espacio: vi.fn().mockResolvedValue({ usado: 2048, cuota: null }),
      cookies: vi.fn(() => ''),
      hayIndexedDb: vi.fn(() => true),
      borrarBaseDeDatos: vi.fn().mockResolvedValue(undefined),
      origen: vi.fn(() => 'https://app.qtpillo.example'),
      ir: vi.fn(),
      recargar: vi.fn(),
      descargar: vi.fn(),
    };
    cola = new AlmacenColaMemoria();
    await cola.guardar(entradaCola('r-1', '2026-09-27T19:00:00.000Z'));
    await cola.guardar(entradaCola('r-2', '2026-09-27T19:30:00.000Z'));
    dialogo = { open: vi.fn() };
    responder(true);
    salida = { cerrarSesion: vi.fn().mockResolvedValue('salio') };
    signOut = vi.fn().mockResolvedValue({ error: null });
    ejecutor = vi.fn(async (_nombre: string, tarea: () => Promise<void>) => {
      await tarea();
      return true;
    });
    canal = { postMessage: vi.fn(), close: vi.fn(), onmessage: null };
    tieneSesion.set(true);
    esAnonimo.set(true);
  });

  describe('cargar', () => {
    it('inventario en vivo: estado, tamaño y categoría de cada entrada, sin valores', async () => {
      const servicio = await crear();
      await servicio.cargar();
      expect(servicio.estado()).toBe('listo');
      const resumen = servicio.resumen()!;
      const estado = (almacen: string, clave: string) => resumen.filas.find((f) => f.almacen === almacen && f.clave === clave)?.estado;
      expect(estado('localStorage', 'sb-<ref>-auth-token')).toBe('guardado');
      expect(estado('localStorage', 'qtpillo.tema')).toBe('guardado');
      expect(estado('localStorage', 'qtpillo.accesibilidad')).toBe('no_guardado');
      expect(estado('indexedDB', 'qtpillo-cola')).toBe('guardado');
      expect(estado('cacheStorage', 'ngsw:*')).toBe('guardado');
      expect(estado('webLocks', 'qtpillo-cola-envios')).toBe('sin_datos');
      expect(resumen.filas.some((f) => f.clave === 'qtpillo.backoffice.vista-expediente')).toBe(false);
      const ajenas = resumen.filas.filter((f) => !f.declarada).map((f) => `${f.almacen} ${f.clave}`);
      expect(ajenas).toEqual(['localStorage otra-app.dato', 'sessionStorage algo.de.la.pestana']);
      expect(resumen).toMatchObject({ pendientes: 2, dondeCola: 'dispositivo', cookies: 0, espacio: { usado: 2048, cuota: null }, sesion: 'anonima' });
      expect(JSON.stringify(resumen)).not.toContain('secreto');
    });

    it('sin localStorage (modo privado estricto) el centro queda no disponible', async () => {
      entorno.local.mockReturnValue(null);
      const servicio = await crear();
      await servicio.cargar();
      expect(servicio.estado()).toBe('no_disponible');
      expect(servicio.resumen()).toBeNull();
    });

    it('sin listar IndexedDB ni cachés: la cola con reportes cuenta como guardada; lo demás, sin comprobar', async () => {
      entorno.basesDeDatos.mockResolvedValue(null);
      entorno.nombresCache.mockResolvedValue(null);
      entorno.sesion.mockReturnValue(null);
      const servicio = await crear();
      await servicio.cargar();
      const filas = servicio.resumen()!.filas;
      expect(filas.find((f) => f.almacen === 'indexedDB')?.estado).toBe('guardado');
      expect(filas.find((f) => f.almacen === 'cacheStorage')?.estado).toBe('desconocido');
      await cola.borrar('r-1');
      await cola.borrar('r-2');
      await servicio.cargar();
      expect(servicio.resumen()!.filas.find((f) => f.almacen === 'indexedDB')?.estado).toBe('desconocido');
    });

    it('cuenta las cookies reales, la sesión con correo y la cola en memoria', async () => {
      entorno.cookies.mockReturnValue('a=1; b=2');
      entorno.hayIndexedDb.mockReturnValue(false);
      esAnonimo.set(false);
      const servicio = await crear();
      await servicio.cargar();
      expect(servicio.resumen()).toMatchObject({ cookies: 2, dondeCola: 'memoria', sesion: 'con_correo' });
      tieneSesion.set(false);
      await servicio.cargar();
      expect(servicio.resumen()?.sesion).toBe('ninguna');
    });

    it('si la cola no se puede leer, los pendientes quedan sin contar', async () => {
      vi.spyOn(cola, 'listar').mockRejectedValue(new Error('IndexedDB bloqueada'));
      const servicio = await crear();
      await servicio.cargar();
      expect(servicio.resumen()?.pendientes).toBeNull();
    });
  });

  describe('descargarCopia', () => {
    it('descarga un JSON sin tokens con el consentimiento, las preferencias y la cola resumida', async () => {
      const servicio = await crear();
      expect(await servicio.descargarCopia()).toBeNull();
      await servicio.cargar();
      const nombre = await servicio.descargarCopia();
      expect(nombre).toMatch(/^copia-qtpillo-\d{4}-\d{2}-\d{2}\.json$/);
      const [archivo, texto] = entorno.descargar.mock.calls[0]!;
      expect(archivo).toBe(nombre);
      const copia = JSON.parse(texto);
      expect(copia.origen).toBe('https://app.qtpillo.example');
      expect(copia.consentimiento).toEqual({ version: '2', aceptado_en: '2026-09-27T20:00:00.000Z', excluir_fotos_entrenamiento: false });
      expect(copia.preferencias).toEqual({ 'qtpillo.tema': 'oscuro' });
      expect(copia.cola.pendientes).toBe(2);
      expect(copia.sesion).toEqual({ tipo: 'anonima' });
      expect(texto).not.toContain('secreto');
      expect(texto).not.toContain('uid-1');
    });
  });

  describe('borrarPreferencias', () => {
    it('cancelar no borra nada; confirmar quita solo las preferencias y recarga', async () => {
      const servicio = await crear();
      responder(false);
      expect(await servicio.borrarPreferencias()).toBe('cancelada');
      expect(local.getItem('qtpillo.tema')).toBe('oscuro');
      expect(entorno.recargar).not.toHaveBeenCalled();

      responder(true);
      local.setItem('qtpillo.backoffice.vista-expediente', '{"esquema":1,"modo":"detallada"}');
      pestana.setItem('algo.de.la.pestana', 'ajeno');
      expect(await servicio.borrarPreferencias()).toBe('borradas');
      expect(local.getItem('qtpillo.tema')).toBeNull();
      expect(local.getItem('qtpillo.backoffice.vista-expediente')).toBeNull();
      expect(pestana.getItem('algo.de.la.pestana')).toBe('ajeno');
      expect(local.getItem('qtpillo.consentimiento')).not.toBeNull();
      expect(local.getItem('sb-abcdefgh-auth-token')).not.toBeNull();
      expect(entorno.recargar).toHaveBeenCalledTimes(1);
    });
  });

  describe('borrarTodo (R2.7)', () => {
    it('confirma mostrando los 2 reportes sin enviar y la sesión anónima; cancelar no borra nada', async () => {
      const servicio = await crear();
      responder(false);
      expect(await servicio.borrarTodo()).toBe('cancelada');
      const datos = datosDialogo();
      expect(datos.filas?.[0]).toEqual({ etiqueta: 'Reportes sin enviar', valor: '2 reportes sin enviar se perderán' });
      expect(datos.filas?.[1]?.valor).toContain('anónima');
      expect(await cola.listar()).toHaveLength(2);
      expect(local.claves()).toHaveLength(4);
      expect(pestana.length).toBe(1);
      expect(ejecutor).not.toHaveBeenCalled();
      expect(salida.cerrarSesion).not.toHaveBeenCalled();
      expect(entorno.borrarBaseDeDatos).not.toHaveBeenCalled();
      expect(entorno.ir).not.toHaveBeenCalled();
    });

    it('confirmado: cola vacía dentro del cerrojo, sesión cerrada, lo propio borrado, lo ajeno intacto y arranque limpio', async () => {
      const servicio = await crear();
      expect(await servicio.borrarTodo()).toBe('borrado');
      expect(ejecutor).toHaveBeenCalledWith('qtpillo-cola-envios', expect.any(Function));
      expect(await cola.listar()).toEqual([]);
      expect(canal.postMessage).toHaveBeenCalledWith('cambio');
      expect(salida.cerrarSesion).toHaveBeenCalledTimes(1);
      expect(signOut).not.toHaveBeenCalled();
      expect(local.claves()).toEqual(['otra-app.dato']);
      expect(pestana.length).toBe(0);
      expect(entorno.borrarBaseDeDatos).toHaveBeenCalledWith('qtpillo-cola');
      expect(entorno.borrarBaseDeDatos).toHaveBeenCalledWith('qtpillo-cola-clips');
      expect(entorno.ir).toHaveBeenCalledWith('/');
    });

    it('si otra pestaña está enviando (cerrojo ocupado) no borra nada', async () => {
      ejecutor.mockResolvedValue(false);
      const servicio = await crear();
      expect(await servicio.borrarTodo()).toBe('ocupada');
      expect(await cola.listar()).toHaveLength(2);
      expect(local.claves()).toHaveLength(4);
      expect(salida.cerrarSesion).not.toHaveBeenCalled();
      expect(entorno.ir).not.toHaveBeenCalled();
    });

    it('si la cola falla, se detiene sin tocar la sesión', async () => {
      ejecutor.mockRejectedValue(new Error('IndexedDB bloqueada'));
      const servicio = await crear();
      expect(await servicio.borrarTodo()).toBe('error');
      expect(salida.cerrarSesion).not.toHaveBeenCalled();
      expect(local.getItem('qtpillo.tema')).toBe('oscuro');
    });

    it('sin red para cerrar la sesión, cierra la copia local y sigue', async () => {
      salida.cerrarSesion.mockRejectedValue(new Error('sin red'));
      const servicio = await crear();
      expect(await servicio.borrarTodo()).toBe('borrado');
      expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
      expect(local.getItem('sb-abcdefgh-auth-token')).toBeNull();
    });

    it('si la sesión no se cierra después de vaciar la cola (sigue en ella u otra pestaña envía), responde «incompleto» y conserva lo demás', async () => {
      for (const resultado of ['cancelada', 'ocupada'] as const) {
        TestBed.resetTestingModule();
        salida.cerrarSesion.mockResolvedValue(resultado);
        const servicio = await crear();
        expect(await servicio.borrarTodo(), resultado).toBe('incompleto');
        expect(await cola.listar()).toEqual([]);
        expect(local.getItem('qtpillo.tema')).toBe('oscuro');
        expect(local.getItem('sb-abcdefgh-auth-token')).not.toBeNull();
        expect(pestana.length).toBe(1);
        expect(entorno.borrarBaseDeDatos).not.toHaveBeenCalled();
        expect(entorno.ir).not.toHaveBeenCalled();
        // El inventario se relee: ya no quedan reportes sin enviar.
        expect(servicio.resumen()?.pendientes).toBe(0);
      }
    });

    it('si otra pestaña guarda un reporte con la confirmación abierta, recuenta dentro del cerrojo y no borra nada («cambio»)', async () => {
      dialogo.open.mockImplementation(() => {
        // Captura hecha en otra pestaña mientras la persona decide.
        void cola.guardar(entradaCola('r-3', '2026-09-27T19:45:00.000Z'));
        return { closed: of(true) };
      });
      const servicio = await crear();
      expect(await servicio.borrarTodo()).toBe('cambio');
      expect(datosDialogo().filas?.[0]?.valor).toBe('2 reportes sin enviar se perderán');
      expect((await cola.listar()).map((e) => e.reporte_id)).toEqual(['r-1', 'r-2', 'r-3']);
      expect(ejecutor).toHaveBeenCalledWith('qtpillo-cola-envios', expect.any(Function));
      expect(salida.cerrarSesion).not.toHaveBeenCalled();
      expect(local.claves()).toHaveLength(4);
      expect(entorno.ir).not.toHaveBeenCalled();
      expect(servicio.resumen()?.pendientes).toBe(3);
    });

    it('un reporte contado que se envió mientras decidía no cambia nada: se borra el resto', async () => {
      dialogo.open.mockImplementation(() => {
        void cola.borrar('r-2');
        return { closed: of(true) };
      });
      const servicio = await crear();
      expect(await servicio.borrarTodo()).toBe('borrado');
      expect(await cola.listar()).toEqual([]);
      expect(entorno.ir).toHaveBeenCalledWith('/');
    });

    it('sin IndexedDB no cuenta los reportes (viven en la memoria de /reportar): «No pudimos contarlos», nunca «Ninguno»', async () => {
      entorno.hayIndexedDb.mockReturnValue(false);
      const servicio = await crear();
      await servicio.cargar();
      expect(servicio.resumen()).toMatchObject({ pendientes: null, dondeCola: 'memoria' });
      responder(false);
      expect(await servicio.borrarTodo()).toBe('cancelada');
      expect(datosDialogo().filas?.[0]).toEqual({ etiqueta: 'Reportes sin enviar', valor: 'No pudimos contarlos: si hay, se perderán' });
      await servicio.descargarCopia();
      const copia = JSON.parse(entorno.descargar.mock.calls[0]![1]);
      expect(copia.cola.pendientes).toBeNull();
    });

    it('sin sesión abierta no intenta cerrarla', async () => {
      tieneSesion.set(false);
      const servicio = await crear();
      expect(await servicio.borrarTodo()).toBe('borrado');
      expect(datosDialogo().filas?.[1]?.valor).toBe('No hay una sesión abierta');
      expect(salida.cerrarSesion).not.toHaveBeenCalled();
    });
  });
});

describe('entornoDelNavegador (jsdom)', () => {
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('lee los almacenes del documento y degrada sin IndexedDB, cachés ni estimación', async () => {
    const entorno = entornoDelNavegador(document);
    localStorage.setItem('qtpillo.tema', 'claro');
    expect(entorno.local()?.getItem('qtpillo.tema')).toBe('claro');
    expect(entorno.sesion()).toBe(sessionStorage);
    expect(entorno.cookies()).toBe(document.cookie);
    expect(entorno.origen()).toBe(location.origin);
    expect(typeof entorno.hayIndexedDb()).toBe('boolean');
    if (typeof indexedDB === 'undefined') {
      expect(await entorno.basesDeDatos()).toBeNull();
      await expect(entorno.borrarBaseDeDatos('qtpillo-cola')).resolves.toBeUndefined();
    }
    if (!('caches' in window)) expect(await entorno.nombresCache()).toBeNull();
    const espacio = await entorno.espacio();
    expect(espacio === null || typeof espacio.usado === 'number').toBe(true);
  });

  it('un almacén bloqueado cuenta como no disponible', () => {
    const documento = { defaultView: { get localStorage(): Storage { throw new DOMException('bloqueado', 'SecurityError'); } } } as unknown as Document;
    expect(entornoDelNavegador(documento).local()).toBeNull();
  });

  it('descargar crea un enlace con el nombre del archivo y libera la URL', async () => {
    const originales = { crear: URL.createObjectURL, liberar: URL.revokeObjectURL };
    const crear = vi.fn(() => 'blob:copia');
    const liberar = vi.fn();
    Object.assign(URL, { createObjectURL: crear, revokeObjectURL: liberar });
    const enlaces: HTMLAnchorElement[] = [];
    const clic = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      enlaces.push(this);
    });
    try {
      entornoDelNavegador(document).descargar('copia-qtpillo-2026-09-27.json', '{}');
      expect(clic).toHaveBeenCalledTimes(1);
      expect(enlaces[0]?.download).toBe('copia-qtpillo-2026-09-27.json');
      expect(enlaces[0]?.getAttribute('href')).toBe('blob:copia');
      expect(crear).toHaveBeenCalledWith(expect.any(Blob));
      await new Promise((resolver) => setTimeout(resolver, 0));
      expect(liberar).toHaveBeenCalledWith('blob:copia');
      expect(document.querySelector('a[download]')).toBeNull();
    } finally {
      Object.assign(URL, { createObjectURL: originales.crear, revokeObjectURL: originales.liberar });
    }
  });
});
