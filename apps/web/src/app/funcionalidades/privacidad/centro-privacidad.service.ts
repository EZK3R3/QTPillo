import { Dialog } from '@angular/cdk/dialog';
import { DOCUMENT } from '@angular/common';
import { Injectable, InjectionToken, inject, signal } from '@angular/core';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { construirCopia, nombreArchivoCopia, serializarCopia, type TipoSesion } from '../../compartido/privacidad/exportar-copia.logica';
import {
  bytesDeEntrada,
  clavesDePreferencia,
  clavesParaBorrarTodo,
  contarCookies,
  cruzarInventario,
  type ElementoPresente,
  type FilaInventario,
} from '../../compartido/privacidad/inventario.logica';
import { CLAVE_PRIVACIDAD } from '../../compartido/privacidad/privacidad.logica';
import { REGISTRO_ALMACENAMIENTO, type Almacen } from '../../compartido/privacidad/registro-almacenamiento';
import { SUPERFICIE } from '../../compartido/superficie/superficie-activa';
import { abrirConfirmacion } from '../../compartido/ui/dialogo-confirmacion.component';
import { ALMACEN_COLA, NOMBRE_BD_COLA, crearAlmacenCola, type AlmacenCola, type EntradaCola } from '../captura/servicios/almacen-cola';
import { EJECUTOR_EXCLUSIVO, FABRICA_CANAL_COLA, NOMBRE_CERROJO } from '../captura/servicios/cola-offline.service';
import { CLAVE_CONSENTIMIENTO } from '../captura/servicios/consentimiento.service';
import { SalidaSesionService, type ResultadoSalida } from '../captura/servicios/salida-sesion.service';
import { NOMBRE_BD_CLIPS } from '../captura/vigilancia/almacen-clips';
import { DATOS_BORRAR_PREFERENCIAS, datosBorrarTodo, type DondeCola } from './centro-privacidad.logica';

/** Lo que el centro lee y hace en el navegador. Inyectable: las pruebas usan almacenamiento falso. */
export interface EntornoPrivacidad {
  /** `localStorage`, o `null` si el navegador lo bloquea (modo privado estricto, datos de sitios bloqueados). */
  local(): Storage | null;
  sesion(): Storage | null;
  /** Nombres de las bases IndexedDB; `null` si el navegador no deja listarlas. */
  basesDeDatos(): Promise<string[] | null>;
  /** Nombres de Cache Storage; `null` si no hay acceso. */
  nombresCache(): Promise<string[] | null>;
  espacio(): Promise<{ readonly usado: number; readonly cuota: number | null } | null>;
  /** `document.cookie` (solo lectura: QTPillo nunca escribe cookies). */
  cookies(): string;
  hayIndexedDb(): boolean;
  /** Borra una base IndexedDB sin esperar a las conexiones abiertas de otras pestañas. */
  borrarBaseDeDatos(nombre: string): Promise<void>;
  origen(): string;
  ir(url: string): void;
  recargar(): void;
  descargar(nombreArchivo: string, texto: string): void;
}

const ESPERA_BORRADO_MS = 1500;

/** El entorno real sobre `document`. */
export function entornoDelNavegador(documento: Document): EntornoPrivacidad {
  const ventana = documento.defaultView;
  const acceso = (obtener: () => Storage | undefined) => (): Storage | null => {
    try {
      const almacen = obtener();
      return almacen && almacen.length >= 0 ? almacen : null;
    } catch {
      return null;
    }
  };
  return {
    local: acceso(() => ventana?.localStorage),
    sesion: acceso(() => ventana?.sessionStorage),
    async basesDeDatos() {
      const fabrica = ventana?.indexedDB;
      if (!fabrica || typeof fabrica.databases !== 'function') return null;
      try {
        return (await fabrica.databases()).flatMap((base) => (base.name ? [base.name] : []));
      } catch {
        return null;
      }
    },
    async nombresCache() {
      try {
        return ventana?.caches ? await ventana.caches.keys() : null;
      } catch {
        return null;
      }
    },
    async espacio() {
      try {
        const estimacion = await ventana?.navigator.storage?.estimate?.();
        return typeof estimacion?.usage === 'number' ? { usado: estimacion.usage, cuota: estimacion.quota ?? null } : null;
      } catch {
        return null;
      }
    },
    cookies() {
      try {
        return documento.cookie;
      } catch {
        return '';
      }
    },
    hayIndexedDb: () => typeof ventana?.indexedDB !== 'undefined',
    borrarBaseDeDatos: (nombre) =>
      new Promise<void>((resolver) => {
        const fabrica = ventana?.indexedDB;
        if (!fabrica) return resolver();
        const terminar = () => resolver();
        try {
          const peticion = fabrica.deleteDatabase(nombre);
          peticion.onsuccess = terminar;
          peticion.onerror = terminar;
          // Una conexión abierta (otra pestaña, la purga del arranque) bloquea el borrado: sus entradas ya se
          // borraron dentro del cerrojo; la base vacía se borra cuando esas conexiones se cierran.
          peticion.onblocked = () => setTimeout(terminar, ESPERA_BORRADO_MS);
        } catch {
          terminar();
        }
      }),
    origen: () => ventana?.location.origin ?? '',
    ir: (url) => ventana?.location.assign(url),
    recargar: () => ventana?.location.reload(),
    descargar(nombreArchivo, texto) {
      const url = URL.createObjectURL(new Blob([texto], { type: 'application/json' }));
      const enlace = documento.createElement('a');
      enlace.href = url;
      enlace.download = nombreArchivo;
      documento.body.appendChild(enlace);
      enlace.click();
      enlace.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    },
  };
}

export const ENTORNO_PRIVACIDAD = new InjectionToken<EntornoPrivacidad>('EntornoPrivacidad', {
  providedIn: 'root',
  factory: () => entornoDelNavegador(inject(DOCUMENT)),
});

export type EstadoCentro = 'cargando' | 'listo' | 'no_disponible';
/**
 * Resultado de «Borrar todo». `ocupada`: otra pestaña enviaba y no se borró nada. `cambio`: mientras la confirmación
 * estaba abierta se guardó otro reporte sin enviar (otra pestaña) y no se borró nada. `incompleto`: los reportes sin
 * enviar ya se borraron, pero la sesión siguió abierta (la persona eligió seguir en ella o un envío tenía el cerrojo),
 * así que lo demás se conserva. `error`: la cola falló y no se borró nada más.
 */
export type ResultadoBorrado = 'borrado' | 'cancelada' | 'ocupada' | 'cambio' | 'incompleto' | 'error';

export interface ResumenCentro {
  readonly filas: readonly FilaInventario[];
  /** Reportes sin enviar en el dispositivo; `null` si no se pudieron leer. */
  readonly pendientes: number | null;
  readonly dondeCola: DondeCola;
  readonly cookies: number;
  readonly espacio: { readonly usado: number; readonly cuota: number | null } | null;
  readonly sesion: TipoSesion;
}

/** Nombres y tamaños (nunca valores) de un `Storage`. */
function elementosDe(almacen: 'localStorage' | 'sessionStorage', storage: Storage | null): ElementoPresente[] {
  if (!storage) return [];
  const elementos: ElementoPresente[] = [];
  for (let i = 0; i < storage.length; i++) {
    const clave = storage.key(i);
    if (clave !== null) elementos.push({ almacen, clave, bytes: bytesDeEntrada(clave, storage.getItem(clave) ?? '') });
  }
  return elementos;
}

function nombresDe(storage: Storage): string[] {
  return Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((clave): clave is string => clave !== null);
}

function quitar(storage: Storage | null, claves: readonly string[]): void {
  for (const clave of claves) {
    try {
      storage?.removeItem(clave);
    } catch {
      // Sin acceso: no hay nada que quitar.
    }
  }
}

function leer(storage: Storage | null, clave: string): string | null {
  try {
    return storage?.getItem(clave) ?? null;
  } catch {
    return null;
  }
}

/**
 * Centro de privacidad (R2.6-R2.8): inventario en vivo de lo que QTPillo guarda en este dispositivo, la copia en JSON y
 * los borrados. Se provee en la pantalla (`/privacidad`).
 *
 * «Borrar todo» (R2.7): confirma primero mostrando los reportes sin enviar y la pérdida de acceso de una sesión anónima;
 * cancelar no borra nada. Después, en orden: los reportes sin enviar dentro del cerrojo de la cola (nunca lo que otra
 * pestaña está subiendo; ocupado = no se borra nada; si apareció uno que la confirmación no contó, tampoco), la sesión
 * con `SalidaSesionService` (con la cola ya vacía no vuelve a preguntar; sin red se cierra la copia local; si no se
 * cierra, se detiene ahí y lo dice), lo propio de `localStorage`, `sessionStorage`, las bases `qtpillo-cola` y `qtpillo-cola-clips` y un
 * arranque limpio en `/`. Las cachés del service worker no se borran: no guardan datos personales y permiten abrir
 * QTPillo sin conexión. Sin IndexedDB los reportes sin enviar no se cuentan: viven en la memoria de `/reportar`.
 */
@Injectable()
export class CentroPrivacidadService {
  private readonly entorno = inject(ENTORNO_PRIVACIDAD);
  private readonly superficie = inject(SUPERFICIE);
  private readonly usuario = inject(SesionService);
  private readonly supabase = inject(SupabaseService);
  private readonly salida = inject(SalidaSesionService);
  private readonly dialog = inject(Dialog);
  private readonly ejecutor = inject(EJECUTOR_EXCLUSIVO);
  private readonly fabricaCanal = inject(FABRICA_CANAL_COLA);
  private readonly almacenInyectado = inject(ALMACEN_COLA, { optional: true });
  private almacenPropio: AlmacenCola | null = null;

  readonly estado = signal<EstadoCentro>('cargando');
  readonly resumen = signal<ResumenCentro | null>(null);

  private get almacenCola(): AlmacenCola {
    return this.almacenInyectado ?? (this.almacenPropio ??= crearAlmacenCola());
  }

  /** Relee el dispositivo. Sin `localStorage` el estado es `no_disponible`. */
  async cargar(): Promise<void> {
    const local = this.entorno.local();
    if (!local) {
      this.resumen.set(null);
      this.estado.set('no_disponible');
      return;
    }
    await this.usuario.listo();
    const sesion = this.entorno.sesion();
    const presentes = [...elementosDe('localStorage', local), ...elementosDe('sessionStorage', sesion)];
    const listados = new Set<Almacen>(sesion ? ['localStorage', 'sessionStorage'] : ['localStorage']);
    const [bases, caches, espacio, entradas] = await Promise.all([
      this.entorno.basesDeDatos(),
      this.entorno.nombresCache(),
      this.entorno.espacio(),
      this.leerCola(),
    ]);
    if (bases) {
      listados.add('indexedDB');
      presentes.push(...bases.map((clave): ElementoPresente => ({ almacen: 'indexedDB', clave, bytes: null })));
    } else if (entradas?.length) {
      presentes.push({ almacen: 'indexedDB', clave: NOMBRE_BD_COLA, bytes: null });
    }
    if (caches) {
      listados.add('cacheStorage');
      presentes.push(...caches.map((clave): ElementoPresente => ({ almacen: 'cacheStorage', clave, bytes: null })));
    }
    this.resumen.set({
      filas: cruzarInventario(REGISTRO_ALMACENAMIENTO, presentes, listados, this.superficie),
      pendientes: entradas?.length ?? null,
      dondeCola: this.entorno.hayIndexedDb() ? 'dispositivo' : 'memoria',
      cookies: contarCookies(this.entorno.cookies()),
      espacio,
      sesion: this.tipoSesion(),
    });
    this.estado.set('listo');
  }

  /** Descarga la copia en JSON; devuelve el nombre del archivo o `null` si no hay nada que copiar. */
  async descargarCopia(): Promise<string | null> {
    const resumen = this.resumen();
    if (!resumen) return null;
    const valores = new Map<string, string>();
    for (const fila of resumen.filas) {
      if (!fila.valorVisible || fila.patron || fila.estado !== 'guardado') continue;
      const almacen = fila.almacen === 'localStorage' ? this.entorno.local() : fila.almacen === 'sessionStorage' ? this.entorno.sesion() : null;
      const texto = leer(almacen, fila.clave);
      if (texto !== null) valores.set(fila.clave, texto);
    }
    const ahora = new Date();
    const copia = construirCopia({
      ahora,
      origen: this.entorno.origen(),
      filas: resumen.filas,
      valores,
      cola: await this.leerCola(),
      sesion: resumen.sesion,
      claves: { consentimiento: CLAVE_CONSENTIMIENTO, privacidad: CLAVE_PRIVACIDAD },
    });
    const nombre = nombreArchivoCopia(ahora);
    this.entorno.descargar(nombre, serializarCopia(copia));
    return nombre;
  }

  /** Borra las preferencias (tema, accesibilidad, recordatorio, aviso de instalación) y recarga para aplicarlo. */
  async borrarPreferencias(): Promise<'borradas' | 'cancelada'> {
    if (!(await abrirConfirmacion(this.dialog, DATOS_BORRAR_PREFERENCIAS))) return 'cancelada';
    const { local, sesion } = clavesDePreferencia(REGISTRO_ALMACENAMIENTO);
    quitar(this.entorno.local(), local);
    quitar(this.entorno.sesion(), sesion);
    this.entorno.recargar();
    return 'borradas';
  }

  /**
   * «Borrar todo lo de QTPillo en este dispositivo» (R2.7). Dentro del cerrojo se vuelve a leer la cola: solo se borra
   * lo que la confirmación contó (un reporte contado que ya se envió no cuenta); si apareció otro, no se borra nada.
   */
  async borrarTodo(): Promise<ResultadoBorrado> {
    const contadas = await this.leerCola();
    if (!(await abrirConfirmacion(this.dialog, datosBorrarTodo(contadas?.length ?? null, this.tipoSesion())))) return 'cancelada';

    const cola = this.almacenCola;
    const vistas = contadas && new Set(contadas.map((e) => e.reporte_id));
    const recuento = { cambio: false };
    const ejecutado = await this.ejecutor(NOMBRE_CERROJO, async () => {
      const actuales = await cola.listar();
      recuento.cambio = !!vistas && actuales.some((e) => !vistas.has(e.reporte_id));
      if (recuento.cambio) return;
      for (const entrada of actuales) await cola.borrar(entrada.reporte_id);
    }).catch(() => null);
    if (ejecutado === null) return 'error';
    if (!ejecutado) return 'ocupada';
    if (recuento.cambio) return this.releerYResponder('cambio');
    this.avisarOtrasPestanas();

    if (this.usuario.tieneSesion()) {
      let salida: ResultadoSalida | 'error';
      try {
        salida = await this.salida.cerrarSesion();
      } catch {
        salida = 'error';
      }
      // La cola ya se vació: con la sesión abierta, lo demás se conserva y el mensaje lo dice.
      if (salida === 'cancelada' || salida === 'ocupada') return this.releerYResponder('incompleto');
      if (salida === 'error') await this.supabase.cliente.auth.signOut({ scope: 'local' }).catch(() => undefined);
    }

    const local = this.entorno.local();
    if (local) quitar(local, clavesParaBorrarTodo(REGISTRO_ALMACENAMIENTO, nombresDe(local)));
    try {
      this.entorno.sesion()?.clear();
    } catch {
      // Sin acceso a sessionStorage: no hay nada que quitar.
    }
    await this.entorno.borrarBaseDeDatos(NOMBRE_BD_COLA);
    await this.entorno.borrarBaseDeDatos(NOMBRE_BD_CLIPS);
    this.entorno.ir('/');
    return 'borrado';
  }

  private tipoSesion(): TipoSesion {
    if (!this.usuario.tieneSesion()) return 'ninguna';
    return this.usuario.esAnonimo() ? 'anonima' : 'con_correo';
  }

  /**
   * Reportes sin enviar de este dispositivo; `null` si no se pueden contar. Sin IndexedDB la cola vive en la memoria de
   * la pantalla que captura, que el centro no ve: tampoco se cuentan («No pudimos contarlos»), nunca «Ninguno».
   */
  private async leerCola(): Promise<EntradaCola[] | null> {
    if (!this.entorno.hayIndexedDb()) return null;
    try {
      return await this.almacenCola.listar();
    } catch {
      return null;
    }
  }

  /** Relee el inventario (la cola cambió) y devuelve el resultado; si la relectura falla, el resultado vale igual. */
  private async releerYResponder(resultado: ResultadoBorrado): Promise<ResultadoBorrado> {
    await this.cargar().catch(() => undefined);
    return resultado;
  }

  private avisarOtrasPestanas(): void {
    const canal = this.fabricaCanal?.() ?? null;
    if (!canal) return;
    try {
      canal.postMessage('cambio');
    } catch {
      // Canal no disponible: las otras pestañas releen al volver a primer plano.
    } finally {
      canal.close();
    }
  }
}
