import { Location } from '@angular/common';
import { InjectionToken, afterRenderEffect, inject, linkedSignal, signal, untracked, type ElementRef, type Signal } from '@angular/core';
import { Router } from '@angular/router';

import type { SesionService, TipoEnlaceCorreo } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import {
  RUTA_RECUPERAR_CONTRASENA,
  avisoOtraCuenta,
  estadoProtegerCuenta,
  leerEnlaceCorreo,
  traducirErrorContrasena,
  type ErrorCredencialesHumano,
  type LecturaEnlaceCorreo,
  type UsuarioAbierto,
} from './credenciales.logica';

/*
 * Apoyo de las páginas de credenciales (recuperar, restablecer y confirmar) y de `/crear-cuenta` que toca el navegador,
 * el router o Angular. La lógica que decide sigue en `credenciales.logica.ts`; aquí solo se lee la URL y el estado de
 * navegación, se cuenta, se cierra la sesión, se navega y se mueve el foco.
 */

/**
 * Lee el enlace de un correo de Auth (`#token_hash=…&type=…`, DA-76) y lo borra de la URL antes de que la página se
 * pinte (E17.3): `leerEnlaceCorreo` sobre el fragmento y `history.replaceState` con la ruta sola, sin fragmento ni
 * consulta (un `token_hash` mal puesto en la consulta tampoco se queda en el historial). Desde aquí el token vive solo
 * en la memoria de la página: nunca en la URL, el almacenamiento, los registros ni la medición. No llama a Auth: la
 * página verifica cuando la persona pulsa su botón (E1.3). Se llama en el constructor, antes de la primera pintura.
 */
export function consumirEnlaceCorreo(documento: Document, permitidos: readonly TipoEnlaceCorreo[]): LecturaEnlaceCorreo {
  const ventana = documento.defaultView;
  const hash = ventana?.location.hash ?? '';
  const lectura = leerEnlaceCorreo(hash, permitidos);
  if (ventana && (hash || ventana.location.search)) ventana.history.replaceState(ventana.history.state, '', ventana.location.pathname);
  return lectura;
}

/** Cuántos reportes envió la sesión actual; `null` si no se pudieron leer. */
export type ContarReportesPropios = () => Promise<number | null>;

/**
 * Reportes enviados por la sesión actual, para el aviso de reemplazo de la sesión anónima (AC-04): `v_mis_reportes` con
 * `count: 'exact'` y `head: true` (sin traer filas; la RLS solo deja ver los propios). Las páginas lo piden solo con una
 * sesión anónima ya abierta: nunca crea una. `seguimiento/` no viaja en la superficie `backoffice`, por eso las
 * credenciales tienen su propio conteo. Inyectable para las pruebas.
 */
export const CONTAR_REPORTES_PROPIOS = new InjectionToken<ContarReportesPropios>('ContarReportesPropios', {
  providedIn: 'root',
  factory: () => {
    const supabase = inject(SupabaseService);
    return async () => {
      try {
        const { count, error } = await supabase.cliente.from('v_mis_reportes').select('reporte_id', { count: 'exact', head: true });
        return error ? null : (count ?? 0);
      } catch {
        return null;
      }
    };
  },
});

/** Claves que las páginas de credenciales ponen en el estado de navegación (`EstadoRecuperar`). */
const CLAVES_ESTADO_PROPIAS: readonly string[] = ['motivo', 'correo'];

/**
 * Estado con que otra página abrió esta (router `state`, p. ej. `EstadoRecuperar`). Lo lee de la navegación en curso y
 * lo retira del estado del historial (`Location.replaceState` con la misma URL; las claves del router se conservan): el
 * correo queda solo en la memoria de la página, y una recarga o «Atrás» no lo devuelven. Nunca pasa por la URL. Se llama
 * en el constructor, mientras la navegación sigue en curso. Inyectable para las pruebas.
 */
export const ESTADO_NAVEGACION = new InjectionToken<() => unknown>('EstadoNavegacion', {
  providedIn: 'root',
  factory: () => {
    const router = inject(Router);
    const location = inject(Location);
    return () => {
      const estado = router.currentNavigation()?.extras.state ?? null;
      retirarEstadoPropio(location);
      return estado;
    };
  },
});

function retirarEstadoPropio(location: Location): void {
  const actual = location.getState();
  if (typeof actual !== 'object' || actual === null) return;
  const entradas = Object.entries(actual);
  if (!entradas.some(([clave]) => CLAVES_ESTADO_PROPIAS.includes(clave))) return;
  location.replaceState(location.path(true), '', Object.fromEntries(entradas.filter(([clave]) => !CLAVES_ESTADO_PROPIAS.includes(clave))));
}

/**
 * Lleva a crear una contraseña nueva cuando la cuenta recién confirmada guarda una contraseña que no es la que la persona
 * escribió, o cuando no la recuerda (DA-76, toma previa de la cuenta): cierra la sesión de este dispositivo (`local`) y
 * abre `/recuperar-contrasena` con `estadoProtegerCuenta(correo)` en el estado de navegación (en memoria, nunca en la
 * URL). Allí el código de recuperación abre la sesión exenta de la contraseña actual y, al guardar la nueva, Auth cierra
 * las demás sesiones de la cuenta. Si el cierre falla se sigue igual: auth-js ya borró la sesión local.
 */
export async function protegerCuenta(sesion: Pick<SesionService, 'cerrarSesion'>, router: Router, correo: string): Promise<boolean> {
  try {
    await sesion.cerrarSesion('local');
  } catch {
    /* auth-js 2.116 borra la sesión local aunque el servidor no responda */
  }
  return router.navigateByUrl(RUTA_RECUPERAR_CONTRASENA, { state: { ...estadoProtegerCuenta(correo) } });
}

/** «¿No es tu cuenta? Cerrar sesión» de las páginas que abren una cuenta por el enlace de un correo. */
export interface CierreCuentaAbierta {
  /** Cerrando la sesión: un solo cierre a la vez. */
  readonly cerrando: Signal<boolean>;
  /** La sesión quedó cerrada en este dispositivo. */
  readonly cerrada: Signal<boolean>;
  /** Error que dejó la sesión abierta; se puede reintentar. */
  readonly error: Signal<ErrorCredencialesHumano | null>;
  cerrar(): Promise<void>;
}

/**
 * Cierre de la cuenta que abrió un enlace si la persona no la reconoce (DA-76): `cerrarSesion('local')`. auth-js borra
 * la sesión local aunque el servidor falle, así que un error con la sesión ya cerrada cuenta como cerrada; si la sesión
 * sigue abierta, el error traducido (con su código) deja reintentar.
 */
export function crearCierreCuentaAbierta(sesion: Pick<SesionService, 'cerrarSesion' | 'tieneSesion'>): CierreCuentaAbierta {
  const cerrando = signal(false);
  const cerrada = signal(false);
  const error = signal<ErrorCredencialesHumano | null>(null);
  return {
    cerrando: cerrando.asReadonly(),
    cerrada: cerrada.asReadonly(),
    error: error.asReadonly(),
    async cerrar() {
      if (cerrando()) return;
      cerrando.set(true);
      error.set(null);
      try {
        await sesion.cerrarSesion('local');
        cerrada.set(true);
      } catch (e) {
        if (sesion.tieneSesion()) error.set(traducirErrorContrasena(e));
        else cerrada.set(true);
      } finally {
        cerrando.set(false);
      }
    },
  };
}

/**
 * Aviso de otra cuenta abierta (`avisoOtraCuenta`) que sigue a la sesión, salvo mientras `congelar()`: al verificar un
 * código o un enlace, la sesión nueva llega antes de que la página cambie de paso y el aviso no debe nombrarla. Con
 * `congelar()` conserva el último texto; al terminar vuelve a seguir a la sesión.
 */
export function avisoOtraCuentaAbierta(usuario: () => UsuarioAbierto | null | undefined, congelar: () => boolean): Signal<string | null> {
  return linkedSignal<{ readonly texto: string | null; readonly congelar: boolean }, string | null>({
    source: () => ({ texto: avisoOtraCuenta(usuario()), congelar: congelar() }),
    computation: (fuente, previo) => (fuente.congelar && previo ? previo.value : fuente.texto),
  });
}

/**
 * Foco al `<h2 tabindex="-1">` de cada paso (AC-14): cuando `paso` cambia, tras pintar el paso nuevo, el foco va a su
 * título (`titulo`, un `viewChild` que en cada paso apunta al `<h2>` visible). El paso inicial no se enfoca: al abrir la
 * página la persona empieza por el principio. Un título que ya salió del documento no cuenta (el paso nuevo aún no se
 * pintó). Se llama en el constructor, después de fijar el paso inicial.
 */
export function enfocarTituloDelPaso<T>(paso: Signal<T>, titulo: Signal<ElementRef<HTMLElement> | undefined>): void {
  let enfocado = untracked(paso);
  afterRenderEffect(() => {
    const actual = paso();
    const elemento = titulo()?.nativeElement;
    if (!elemento?.isConnected || actual === enfocado) return;
    enfocado = actual;
    elemento.focus();
  });
}
