import { Injectable, InjectionToken, Injector, inject } from '@angular/core';

import { SUPERFICIE } from '../superficie/superficie-activa';
import { leerTraspaso, type ErrorTraspaso, type TokensTraspaso } from '../superficie/superficie';
import { SesionService } from './sesion.service';
import { SupabaseService, type ClienteSupabase } from './supabase.service';
import type { TraspasoSesion } from './traspaso-sesion';

/** Desenlace de aplicar un traspaso en el arranque del backoffice. */
export type ResultadoTraspaso = 'ok' | 'rechazado' | 'ninguno';

/** Por qué se rechazó: la lectura del fragmento o Auth (`setSession` o uno de los dos `refreshSession`: token vencido o reutilizado). */
export type MotivoRechazoTraspaso = ErrorTraspaso | 'auth';

/** Lo que el traspaso usa de `cliente.auth` (auth-js 2.116). */
export type AuthTraspaso = Pick<ClienteSupabase['auth'], 'getSession' | 'getUser' | 'setSession' | 'refreshSession' | 'signOut' | 'stopAutoRefresh'>;

/**
 * Dos cuentas en juego: la de la sesión que ya tiene el navegador (`actual`) y la que trae el traspaso (`entrante`).
 * Son los correos que devuelve Auth (o «otra cuenta» si no tienen); nunca tokens.
 */
export interface ConflictoTraspaso {
  readonly actual: string;
  readonly entrante: string;
}

const SIN_CORREO = 'otra cuenta';

/** Acceso a la URL y al historial del documento. Inyectable para las pruebas. */
export interface UbicacionTraspaso {
  leer(): { readonly hash: string; readonly pathname: string; readonly search: string };
  /** Sustituye la entrada actual del historial (sin fragmento): el token nunca queda en «Atrás» ni en el router. */
  reemplazar(url: string): void;
}

export const UBICACION_TRASPASO = new InjectionToken<UbicacionTraspaso>('UBICACION_TRASPASO', {
  providedIn: 'root',
  factory: () => ({
    leer: () => ({ hash: globalThis.location.hash, pathname: globalThis.location.pathname, search: globalThis.location.search }),
    reemplazar: (url: string) => globalThis.history.replaceState(globalThis.history.state, '', url),
  }),
});

/** Almacenamiento donde supabase-js persiste la sesión. Inyectable para las pruebas. */
export const ALMACEN_SESION = new InjectionToken<Pick<Storage, 'removeItem'>>('ALMACEN_SESION', {
  providedIn: 'root',
  factory: () => globalThis.localStorage,
});

/** Reloj en milisegundos. Inyectable para las pruebas. */
export const RELOJ_TRASPASO = new InjectionToken<() => number>('RELOJ_TRASPASO', {
  providedIn: 'root',
  factory: () => () => Date.now(),
});

/**
 * Traspaso de sesión del portal al backoffice en otro dominio (DA-40), sin cookies compartidas.
 *
 * Portal — `preparar()` (contrato 2↔3, lo llama `NavegacionBackofficeService.irAlBackoffice`): solo con una sesión de
 * validador o administrador (rol de `perfiles.rol`) construye el fragmento efímero y cierra la copia local de la
 * sesión SIN llamar a Auth: detiene el refresco automático y borra la entrada del almacenamiento. `signOut` no sirve
 * aquí: incluso con `scope: 'local'` auth-js llama a `POST /logout?scope=local` y el servidor revoca la sesión que se
 * está traspasando. Cerrar la copia evita que el portal siga refrescando con el refresh token que viaja en el fragmento.
 *
 * Backoffice — `capturar()` corre en el primer `provideAppInitializer`, antes del router: lee el fragmento, lo quita
 * del historial con `history.replaceState` (también si se rechaza) y guarda los tokens en memoria. `aplicar(auth)`
 * lo invoca `SesionService.inicializar` antes de `getSession`: `setSession` y dos `refreshSession()` seguidos, que
 * deben devolver refresh tokens distintos. GoTrue acepta el reuso del padre inmediato del token activo (le devuelve una
 * sesión válida aun fuera de la ventana de reuso); tras el doble refresco el token del fragmento es abuelo del activo y
 * su reuso pasada esa ventana responde 400 y cierra la sesión en el servidor, sin entregar tokens. Cualquier error
 * descarta la sesión con `signOut({ scope: 'local' })`. Solo este servicio procesa el fragmento: auth-js nunca lee la
 * URL (`detectSessionInUrl: false` en `OPCIONES_AUTH` de `supabase.service.ts`).
 *
 * Contra el login CSRF (un enlace preparado con la sesión de otra cuenta), `comprobar(auth)` corre antes de `aplicar`:
 * si el navegador ya tiene una sesión, pregunta a Auth de quién es el access token del fragmento (`getUser(jwt)`, sin
 * tocar la sesión) y, si es de otro uid, devuelve las dos cuentas para que la persona elija; el fragmento solo se aplica
 * cuando confirma, y `descartarPendiente()` lo olvida sin llamar a Auth. Un token que Auth no reconoce se rechaza sin
 * cerrar la sesión que ya estaba.
 */
@Injectable({ providedIn: 'root' })
export class TraspasoSesionService implements TraspasoSesion {
  private readonly injector = inject(Injector);
  private readonly superficie = inject(SUPERFICIE);
  private readonly ubicacion = inject(UBICACION_TRASPASO);
  private readonly almacen = inject(ALMACEN_SESION);
  private readonly ahora = inject(RELOJ_TRASPASO);

  private leido = false;
  private tokens: TokensTraspaso | null = null;
  private rechazo: MotivoRechazoTraspaso | null = null;

  /** Motivo del rechazo visible (`faltan_parametros`, `antiguo` o `auth`); nunca incluye tokens. */
  get motivoRechazo(): MotivoRechazoTraspaso | null {
    return this.rechazo;
  }

  /** true si hay un traspaso capturado (válido o rechazado) que `aplicar` debe resolver. */
  pendiente(): boolean {
    this.capturar();
    return this.tokens !== null || this.rechazo !== null;
  }

  /**
   * Lee el fragmento una sola vez. Un fragmento sin `type=traspaso` queda intacto: los enlaces de los correos de Auth
   * (`#token_hash=…&type=…`) los lee su página, y auth-js no lee la URL. Un traspaso en otra ruta u otra superficie se
   * ignora y se borra; uno incompleto o antiguo se borra y queda como rechazo para que `/entrar` muestre ACC-TRASPASO.
   */
  capturar(): void {
    if (this.leido) return;
    this.leido = true;
    const { hash, pathname, search } = this.ubicacion.leer();
    const lectura = leerTraspaso(hash, pathname, this.superficie, this.ahora());
    if (lectura === null) return;
    this.ubicacion.reemplazar(`${pathname}${search}`);
    if ('tokens' in lectura) this.tokens = lectura.tokens;
    else if (lectura.error === 'faltan_parametros' || lectura.error === 'antiguo') this.rechazo = lectura.error;
  }

  /**
   * `null` si el traspaso puede aplicarse sin preguntar (no hay tokens, no hay sesión en el navegador o es del mismo
   * uid); el conflicto si la sesión abierta es de otra cuenta; `rechazado` si Auth no reconoce el token del fragmento
   * (la sesión abierta sigue intacta).
   */
  async comprobar(auth: AuthTraspaso): Promise<ConflictoTraspaso | 'rechazado' | null> {
    this.capturar();
    const tokens = this.tokens;
    if (tokens === null) return null;
    let actual;
    try {
      actual = (await auth.getSession()).data.session?.user ?? null;
    } catch {
      actual = null;
    }
    if (!actual) return null;
    try {
      const { data, error } = await auth.getUser(tokens.access_token);
      if (error || !data.user) return this.olvidar();
      if (data.user.id === actual.id) return null;
      return { actual: actual.email || SIN_CORREO, entrante: data.user.email || SIN_CORREO };
    } catch {
      return this.olvidar();
    }
  }

  /** La persona sigue con su sesión: los tokens capturados se olvidan sin llamar a Auth. */
  descartarPendiente(): void {
    this.tokens = null;
    this.rechazo = null;
  }

  private olvidar(): 'rechazado' {
    this.tokens = null;
    this.rechazo = 'auth';
    return 'rechazado';
  }

  async aplicar(auth: AuthTraspaso): Promise<ResultadoTraspaso> {
    this.capturar();
    const tokens = this.tokens;
    this.tokens = null;
    if (tokens === null) return this.rechazo !== null ? 'rechazado' : 'ninguno';
    try {
      const fijada = await auth.setSession(tokens);
      if (fijada.error || !fijada.data.session) return await this.descartar(auth);
      const hija = await auth.refreshSession();
      if (hija.error || !hija.data.session) return await this.descartar(auth);
      const nieta = await auth.refreshSession();
      if (nieta.error || !nieta.data.session) return await this.descartar(auth);
      // Dos rotaciones reales: el refresh token del fragmento queda como abuelo del activo.
      if (nieta.data.session.refresh_token === hija.data.session.refresh_token) return await this.descartar(auth);
      return 'ok';
    } catch {
      return await this.descartar(auth);
    }
  }

  async preparar(): Promise<string | null> {
    const sesion = this.injector.get(SesionService);
    await sesion.listo();
    if (!sesion.esBackoffice() || sesion.esAnonimo()) return null;
    const supabase = this.injector.get(SupabaseService);
    // Solo el portal construye fragmentos, y solo al pulsar «Ir al backoffice»: se carga aquí, no en el arranque.
    const { prepararTraspaso } = await import('../superficie/fragmento-traspaso');
    return prepararTraspaso({ auth: supabase.cliente.auth, almacen: this.almacen, clave: supabase.claveSesion, ahora: this.ahora() });
  }

  private async descartar(auth: AuthTraspaso): Promise<'rechazado'> {
    this.rechazo = 'auth';
    try {
      await auth.signOut({ scope: 'local' });
    } catch {
      /* sin sesión que cerrar */
    }
    return 'rechazado';
  }
}
