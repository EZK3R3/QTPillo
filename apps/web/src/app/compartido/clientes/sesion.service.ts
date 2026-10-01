import { Injectable, computed, inject, signal } from '@angular/core';
import type { AuthChangeEvent, Session, User } from '@supabase/supabase-js';
import type { Database } from '@contratos/generated/database.types';

import { CicloSesionService } from './ciclo-sesion';
import { SupabaseService } from './supabase.service';
import { TraspasoSesionService, type ConflictoTraspaso } from './traspaso-sesion.service';

export type { ConflictoTraspaso } from './traspaso-sesion.service';

/** Rol de aplicación tal como lo define el enum `rol_usuario` de la base. */
export type RolUsuario = Database['public']['Enums']['rol_usuario'];

export const ROLES_BACKOFFICE: readonly RolUsuario[] = ['validador', 'administrador'];

/**
 * Estado del traspaso de sesión desde el portal (DA-40): `aplicando` mientras `/entrar` abre el backoffice;
 * `confirmar` cuando en este navegador ya hay una sesión de otra cuenta y la persona debe elegir (`confirmarTraspaso` o
 * `rechazarTraspaso`) antes de que el fragmento la reemplace.
 */
export type EstadoTraspaso = 'ninguno' | 'aplicando' | 'confirmar' | 'ok' | 'rechazado';

/**
 * Tipos del código de 6 dígitos que verifica la web (DA-18, DA-76): `email` confirma el alta o entra con una cuenta
 * existente, `email_change` confirma el correo de la sesión anónima que se convierte en cuenta y `recovery` abre la
 * sesión de recuperación para fijar una contraseña nueva.
 */
export type TipoCodigoCorreo = 'email' | 'email_change' | 'recovery';

/**
 * Tipos del enlace de los correos de Auth (`<origen>/<página>#token_hash=…&type=…`, DA-76), que la web verifica con
 * `verifyOtp({ token_hash, type })`: confirmación (`email`), cambio de correo (`email_change`), invitación (`invite`)
 * y recuperación (`recovery`).
 */
export type TipoEnlaceCorreo = 'email' | 'email_change' | 'invite' | 'recovery';

/**
 * Correos que Auth reenvía con `resend`: la confirmación del alta (`signup`) o la del cambio de correo de una cuenta que
 * ya tiene uno (`email_change`). Auth busca la cuenta por su correo ACTUAL: a una sesión anónima que se convierte no le
 * reenvía nada; esa conversión reenvía volviendo a pedir el cambio con `convertirAnonima`.
 */
export type TipoReenvioCorreo = 'signup' | 'email_change';

/** Alcance del cierre de sesión (DA-76): `local` cierra solo la de este dispositivo; `global`, las de todos. */
export type AlcanceCierre = 'local' | 'global';

/**
 * Resultado de `comprobarContrasenaPropia` (A-01): `propia` si la contraseña de la cuenta es la que la persona escribió
 * (o quedó fijada con ella); `ajena` si la cuenta guarda otra.
 */
export type ResultadoComprobacionContrasena = 'propia' | 'ajena';

/**
 * Versiones de los Términos y de la Política que la persona acepta al crear la cuenta. Viajan en `user_metadata`
 * al crearla o al convertir la sesión anónima (DA-76); solo estas dos claves llegan a Auth.
 */
export interface AceptacionCuenta {
  readonly terminos_version: string;
  readonly politica_version: string;
}

/**
 * Esperas (ms) antes de volver a leer `perfiles.rol` cuando PostgREST rechaza un token recién emitido: justo después de
 * entrar, el `iat` del JWT puede quedar unas décimas por delante del reloj de PostgREST (401 `PGRST303` «JWT issued at
 * future»; la tolerancia de `iat` está por verificar en docs). Acotado: agotadas las esperas, la lectura se da por fallida.
 */
export const ESPERAS_TOKEN_RECIEN_EMITIDO: readonly number[] = [150, 300, 600];

/** El 401 de un token que PostgREST aún ve «emitido en el futuro»: se reintenta; cualquier otro error, no. */
export function esTokenRecienEmitido(error: { readonly code?: string; readonly message?: string } | null, status?: number): boolean {
  if (!error) return false;
  return error.code === 'PGRST303' || (status === 401 && /issued at future/i.test(error.message ?? ''));
}

/**
 * Opciones de Auth con el token del CAPTCHA: `{ captchaToken }` con token, `{}` sin él. `captcha.logica` se carga con
 * `import()` solo cuando hay token, así no viaja en el bundle inicial.
 */
async function opcionesAuth(captchaToken: string | null | undefined): Promise<{ captchaToken: string } | Record<never, never>> {
  if (!captchaToken) return {};
  const { opcionesCaptcha } = await import('../captcha/captcha.logica');
  return opcionesCaptcha(captchaToken);
}

/** `user_metadata` del alta y de la conversión: solo las dos versiones aceptadas, aunque llegue un objeto más ancho. */
function metadatosAceptacion(aceptacion: AceptacionCuenta): AceptacionCuenta {
  return { terminos_version: aceptacion.terminos_version, politica_version: aceptacion.politica_version };
}

/**
 * Sesión del usuario en el navegador.
 * - Anónima por defecto, creada solo cuando una pantalla la necesita (`asegurarSesion`).
 * - El rol se lee SIEMPRE de `perfiles.rol` (nunca de los claims del JWT) con el reintento acotado de `refrescarRol`;
 *   todo flujo que cambia el usuario termina en `aplicarUsuario`, sin lógica de rol propia.
 * - Cuenta con correo y contraseña (DA-76): `registrarse` (alta), `convertirAnonima` (la sesión anónima conserva su
 *   `uid`), `verificarCodigo` y `verificarEnlace` (confirmación y recuperación), `comprobarContrasenaPropia` (tras
 *   confirmar un alta, A-01), `fijarContrasena`, `pedirRecuperacion`, `reenviarCorreo` y `releerSesion`. Los errores de
 *   Auth se propagan sin interpretar: la lógica pura de cada pantalla los traduce sin revelar si una cuenta existe.
 * - `redirigirA` es el origen desnudo que construye quien llama (`redireccionCorreo(location.origin)`); la plantilla
 *   del correo le añade la página.
 * - Los `captchaToken` llegan de `PUERTO_CAPTCHA` (DA-19) y solo viajan cuando hay token; `updateUser` nunca lo lleva
 *   porque la sesión ya existe.
 * - Traspaso desde el portal (DA-40): antes de leer la sesión persistida aplica el fragmento que
 *   `TraspasoSesionService` capturó en el arranque; `traspaso` expone el desenlace a `/entrar`. Si en el navegador ya
 *   hay una sesión de otro uid, el fragmento no se aplica solo (un enlace preparado por otra persona no cambia la cuenta
 *   sin un clic): `traspaso` queda en `confirmar`, `conflictoTraspaso` dice qué cuentas son y la persona elige.
 * - Al cerrarse la sesión o pasar a otro uid avisa por `CicloSesionService`: los servicios raíz con datos de la sesión
 *   (asistente, bandeja, consentimiento) los borran, porque la navegación tras salir no recarga la página.
 */
@Injectable({ providedIn: 'root' })
export class SesionService {
  private readonly supabase = inject(SupabaseService);
  private readonly traspasoSesion = inject(TraspasoSesionService);
  private readonly ciclo = inject(CicloSesionService);

  readonly usuario = signal<User | null>(null);
  readonly rol = signal<RolUsuario | null>(null);
  readonly cargando = signal(true);
  readonly traspaso = signal<EstadoTraspaso>('ninguno');
  /** Cuentas en juego cuando `traspaso` es `confirmar` (correos leídos de Auth); `null` en cualquier otro estado. */
  readonly conflictoTraspaso = signal<ConflictoTraspaso | null>(null);
  /**
   * true cuando Auth avisó al entrar que la contraseña no cumple su política (`weakPassword`): la sesión se crea igual
   * y la pantalla sugiere cambiarla en Mi cuenta. Lo apagan `fijarContrasena` y el cierre de sesión.
   */
  readonly contrasenaDebil = signal(false);

  readonly uid = computed(() => this.usuario()?.id ?? null);
  readonly esAnonimo = computed(() => this.usuario()?.is_anonymous ?? true);
  readonly tieneSesion = computed(() => this.usuario() !== null);
  readonly esBackoffice = computed(() => {
    const rol = this.rol();
    return rol !== null && ROLES_BACKOFFICE.includes(rol);
  });
  /** true cuando la sesión es de una cuenta con correo confirmado (ciudadano con cuenta o personal). */
  readonly correoConfirmado = computed(() => {
    const usuario = this.usuario();
    if (!usuario || usuario.is_anonymous || !usuario.email) return false;
    return Boolean(usuario.email_confirmed_at ?? usuario.confirmed_at);
  });

  private readonly inicial: Promise<void>;
  /** Usuario cuyo rol se leyó con éxito por última vez: una lectura fallida posterior de ese usuario no lo pisa. */
  private rolLeidoPara: string | null = null;

  constructor() {
    this.inicial = this.inicializar();
  }

  /** Resuelve cuando la sesión persistida (si la hay) y su rol ya fueron cargados. */
  listo(): Promise<void> {
    return this.inicial;
  }

  /** Garantiza una sesión (anónima si no existe). Devuelve el uid. */
  async asegurarSesion(captchaToken?: string | null): Promise<string> {
    await this.inicial;
    const actual = this.usuario();
    if (actual) return actual.id;
    const { data, error } = await this.supabase.cliente.auth.signInAnonymously({ options: await opcionesAuth(captchaToken) });
    if (error || !data.user) throw error ?? new Error('No se pudo iniciar la sesión anónima');
    await this.aplicarUsuario(data.user);
    return data.user.id;
  }

  /**
   * Alta con correo y contraseña (DA-76): `signUp` con las versiones aceptadas en `user_metadata` y `emailRedirectTo`.
   * Con la confirmación activa Auth no devuelve sesión y el correo se confirma después con el código o el enlace;
   * si la devuelve, la cuenta ya quedó confirmada y se aplica el usuario (la pantalla lo lee en `correoConfirmado`).
   * A un correo con cuenta confirmada Auth responde un usuario ficticio sin sesión, igual que a uno nuevo.
   * CAPTCHA acción `otp`.
   */
  async registrarse(
    email: string,
    password: string,
    redirigirA: string,
    aceptacion: AceptacionCuenta,
    captchaToken?: string | null,
  ): Promise<void> {
    await this.inicial;
    const { data, error } = await this.supabase.cliente.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: redirigirA, data: metadatosAceptacion(aceptacion), ...(await opcionesAuth(captchaToken)) },
    });
    if (error) throw error;
    if (data.session && data.user) await this.aplicarUsuario(data.user);
  }

  /**
   * Convierte la sesión anónima en cuenta conservando su `uid` y sus reportes (DA-18, DA-76): `updateUser` con el correo
   * y las versiones aceptadas. Auth envía el código y el enlace `email_change`; hasta confirmarlo el usuario sigue anónimo
   * con `new_email`, y la contraseña se fija después con `fijarContrasena`. Sin una sesión anónima se rechaza con
   * `sesion_no_anonima` sin tocar Auth. Sin CAPTCHA: la sesión ya existe.
   */
  async convertirAnonima(email: string, redirigirA: string, aceptacion: AceptacionCuenta): Promise<void> {
    await this.inicial;
    if (this.usuario()?.is_anonymous !== true) throw new Error('sesion_no_anonima');
    const { data, error } = await this.supabase.cliente.auth.updateUser(
      { email, data: metadatosAceptacion(aceptacion) },
      { emailRedirectTo: redirigirA },
    );
    if (error) throw error;
    if (data.user) await this.aplicarUsuario(data.user);
  }

  /**
   * Reenvía el correo de confirmación del alta (`signup`) o del cambio de correo de una cuenta que ya tiene uno
   * (`email_change`) con el mismo `emailRedirectTo`. Auth busca la cuenta por el correo actual, así que no sirve a la
   * conversión de una sesión anónima (no tiene correo: responde 200 sin enviar nada); esa pantalla vuelve a llamar a
   * `convertirAnonima`. CAPTCHA acción `otp`. La respuesta de Auth no distingue cuentas: la pantalla muestra el neutro.
   */
  async reenviarCorreo(tipo: TipoReenvioCorreo, email: string, redirigirA: string, captchaToken?: string | null): Promise<void> {
    await this.inicial;
    const { error } = await this.supabase.cliente.auth.resend({
      type: tipo,
      email,
      options: { emailRedirectTo: redirigirA, ...(await opcionesAuth(captchaToken)) },
    });
    if (error) throw error;
  }

  /**
   * Pide el correo de recuperación (`resetPasswordForEmail` con `redirectTo`): trae el código `recovery` y el enlace a
   * `/restablecer-contrasena`. Auth solo envía si la cuenta existe; la pantalla responde siempre igual. CAPTCHA `otp`.
   */
  async pedirRecuperacion(email: string, redirigirA: string, captchaToken?: string | null): Promise<void> {
    await this.inicial;
    const { error } = await this.supabase.cliente.auth.resetPasswordForEmail(email, {
      redirectTo: redirigirA,
      ...(await opcionesAuth(captchaToken)),
    });
    if (error) throw error;
  }

  /**
   * Entrada con correo y contraseña de la ciudadanía y del personal (DA-76). Reemplaza la sesión actual (también la
   * anónima) y lee el rol de `perfiles.rol`. Si Auth avisa que la contraseña no cumple su política (`weakPassword`),
   * la sesión se crea igual y `contrasenaDebil` queda en true. Propaga el error de Auth sin interpretarlo: la pantalla
   * lo traduce sin revelar si el correo existe. CAPTCHA acción `contrasena`.
   */
  async entrarConContrasena(email: string, password: string, captchaToken?: string | null): Promise<RolUsuario | null> {
    await this.inicial;
    const { data, error } = await this.supabase.cliente.auth.signInWithPassword({
      email,
      password,
      options: await opcionesAuth(captchaToken),
    });
    if (error || !data.user) throw error ?? new Error('No se pudo iniciar la sesión');
    this.contrasenaDebil.set(Boolean(data.weakPassword));
    this.fijarUsuario(data.user);
    // La primera lectura de perfiles.rol puede competir con el SIGNED_IN de onAuthStateChange y
    // volver vacía: se reintenta un par de veces antes de dar el rol por ausente.
    for (let intento = 0; intento < 3; intento++) {
      const rol = await this.refrescarRol();
      if (rol !== null) return rol;
      await new Promise<void>((resolver) => setTimeout(resolver, 250 * (intento + 1)));
    }
    return this.rol();
  }

  /**
   * Enlace mágico (y código) solo para cuentas existentes (`shouldCreateUser: false`): nunca da de alta a nadie.
   * `redirigirA` es la URL absoluta de la app a la que vuelve el enlace. CAPTCHA acción `otp`.
   */
  async entrarConEnlace(email: string, redirigirA: string, captchaToken?: string | null): Promise<void> {
    await this.inicial;
    const { error } = await this.supabase.cliente.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false, emailRedirectTo: redirigirA, ...(await opcionesAuth(captchaToken)) },
    });
    if (error) throw error;
  }

  /**
   * Verifica el código de 6 dígitos del correo en la misma pestaña (DA-18): `email` para el alta o para entrar con una
   * cuenta existente, `email_change` para confirmar el correo de la conversión y `recovery` para abrir la sesión de
   * recuperación. Con éxito la sesión queda creada o actualizada y se relee el rol. CAPTCHA acción `verificar`.
   */
  async verificarCodigo(email: string, codigo: string, tipo: TipoCodigoCorreo, captchaToken?: string | null): Promise<void> {
    await this.inicial;
    const { data, error } = await this.supabase.cliente.auth.verifyOtp({
      email,
      token: codigo,
      type: tipo,
      options: await opcionesAuth(captchaToken),
    });
    if (error || !data.user) throw error ?? new Error('No se pudo verificar el código');
    await this.aplicarUsuario(data.user);
  }

  /**
   * Verifica el enlace de un correo de Auth con el `token_hash` que la página leyó del fragmento (DA-76):
   * `verifyOtp({ token_hash, type })` solo cuando la persona pulsa el botón, nunca al cargar. Con éxito aplica el
   * usuario de la sesión nueva (la de `recovery` sirve para fijar la contraseña). CAPTCHA acción `verificar`: con token
   * viaja en `options`, que `VerifyTokenHashParams` no declara pero auth-js 2.116 lee en cualquier variante
   * (`'options' in params`) y envía como `gotrue_meta_security`; sin token la llamada es exactamente `{ token_hash, type }`.
   */
  async verificarEnlace(tokenHash: string, tipo: TipoEnlaceCorreo, captchaToken?: string | null): Promise<void> {
    await this.inicial;
    const { data, error } = await this.supabase.cliente.auth.verifyOtp(
      captchaToken
        ? { token_hash: tokenHash, type: tipo, options: await opcionesAuth(captchaToken) }
        : { token_hash: tokenHash, type: tipo },
    );
    if (error || !data.user) throw error ?? new Error('No se pudo verificar el enlace');
    await this.aplicarUsuario(data.user);
  }

  /**
   * Fija la contraseña de la sesión actual (DA-76): `updateUser({ password })` en la recuperación o en la conversión, y
   * `updateUser({ password, current_password })` cuando se cambia desde Mi cuenta (Auth exige la actual si la cuenta ya
   * tiene contraseña y la sesión no es de recuperación). Con éxito aplica el usuario, apaga `contrasenaDebil` y pide
   * cerrar las demás sesiones (`signOut({ scope: 'others' })`) como refuerzo: Auth ya las revoca al cambiar la
   * contraseña, así que un fallo de ese cierre no rompe el cambio. Sin CAPTCHA.
   */
  async fijarContrasena(nueva: string, actual?: string): Promise<void> {
    await this.inicial;
    const { data, error } = await this.supabase.cliente.auth.updateUser(
      actual ? { password: nueva, current_password: actual } : { password: nueva },
    );
    if (error || !data.user) throw error ?? new Error('No se pudo guardar la contraseña');
    await this.aplicarUsuario(data.user);
    this.contrasenaDebil.set(false);
    try {
      await this.supabase.cliente.auth.signOut({ scope: 'others' });
    } catch {
      /* refuerzo: Auth ya revocó las demás sesiones al cambiar la contraseña */
    }
  }

  /**
   * Asegura, tras confirmar un alta, que la contraseña de la cuenta es la que la persona eligió (DA-76). Auth no cambia
   * la contraseña de un correo que ya estaba registrado sin confirmar (solo reenvía la confirmación), así que la vigente
   * puede ser la de quien lo registró primero. `updateUser({ password: P, current_password: P })`:
   * - `same_password` (la cuenta ya tiene P) o éxito (queda fijada P; Auth cierra entonces las demás sesiones) →
   *   `'propia'`. Toda sesión abierta por un código o un enlace de correo (`/verify`) cambia la contraseña sin la actual:
   *   tras confirmar, si la cuenta guardaba otra, P la reemplaza;
   * - `current_password_invalid` (o `current_password_mismatch`) → `'ajena'`: no llega tras `/verify` y queda como
   *   defensa (la página cierra la sesión y lleva a crear una contraseña nueva con un código).
   * La interpretación es `resultadoComprobacionContrasena` de `credenciales.logica`, cargada con `import()` para no
   * sumarla al bundle inicial. Cualquier otro error (red, límite, sesión perdida) se propaga sin interpretar. Una
   * contraseña vacía se rechaza con `contrasena_vacia` sin llamar a Auth (vacía, Auth no la compara). Sin CAPTCHA.
   */
  async comprobarContrasenaPropia(contrasena: string): Promise<ResultadoComprobacionContrasena> {
    await this.inicial;
    if (!contrasena) throw new Error('contrasena_vacia');
    const { data, error } = await this.supabase.cliente.auth.updateUser({ password: contrasena, current_password: contrasena });
    const { resultadoComprobacionContrasena } = await import('../../funcionalidades/credenciales/credenciales.logica');
    const resultado = resultadoComprobacionContrasena(error);
    if (resultado === null) throw error ?? new Error('No se pudo comprobar la contraseña');
    if (!error && data.user) await this.aplicarUsuario(data.user);
    return resultado;
  }

  /**
   * Relee la sesión del servidor (`refreshSession()`) y aplica el usuario: tras confirmar el correo en otro navegador,
   * «Ya confirmé» ve la cuenta convertida sin volver a pedir el código.
   */
  async releerSesion(): Promise<void> {
    await this.inicial;
    const { data, error } = await this.supabase.cliente.auth.refreshSession();
    if (error || !data.user) throw error ?? new Error('No se pudo releer la sesión');
    await this.aplicarUsuario(data.user);
  }

  /**
   * Cierra la sesión (DA-76): por defecto solo la de este dispositivo (`scope: 'local'`); `global` cierra también las
   * de los demás dispositivos y la pantalla la pide solo tras confirmar. Propaga el error de Auth.
   */
  async cerrarSesion(alcance: AlcanceCierre = 'local'): Promise<void> {
    const { error } = await this.supabase.cliente.auth.signOut({ scope: alcance });
    if (error) throw error;
    this.fijarUsuario(null);
    this.rol.set(null);
    this.contrasenaDebil.set(false);
  }

  /**
   * La persona confirma en `/entrar` que quiere entrar con la cuenta que trae el traspaso aunque el navegador tenga otra
   * sesión abierta: se aplica el fragmento (que la reemplaza) y se lee la sesión resultante. Solo en `confirmar`.
   */
  async confirmarTraspaso(): Promise<void> {
    if (this.traspaso() !== 'confirmar') return;
    this.conflictoTraspaso.set(null);
    this.traspaso.set('aplicando');
    const resultado = await this.traspasoSesion.aplicar(this.supabase.cliente.auth);
    const { data } = await this.supabase.cliente.auth.getSession();
    await this.aplicarUsuario(data.session?.user ?? null);
    this.traspaso.set(resultado);
  }

  /** La persona sigue con la sesión que ya tenía: los tokens del traspaso se descartan sin tocar Auth. */
  rechazarTraspaso(): void {
    if (this.traspaso() !== 'confirmar') return;
    this.traspasoSesion.descartarPendiente();
    this.conflictoTraspaso.set(null);
    this.traspaso.set('ninguno');
  }

  /**
   * Vuelve a leer `perfiles.rol` (p. ej. tras un cambio administrativo). La entrada con contraseña y el `SIGNED_IN` de
   * `onAuthStateChange` la llaman casi a la vez, así que:
   * - un 401 de token recién emitido (`esTokenRecienEmitido`) se reintenta con `ESPERAS_TOKEN_RECIEN_EMITIDO`;
   * - una lectura fallida (error o sin fila) nunca pisa el rol ya leído con éxito para el mismo usuario, y la respuesta
   *   de un usuario que ya no es el de la sesión no toca el rol.
   * Solo protege la interfaz: la autorización sigue en la base (RLS).
   */
  async refrescarRol(): Promise<RolUsuario | null> {
    const uid = this.uid();
    if (!uid) {
      this.rol.set(null);
      return null;
    }
    for (let intento = 0; ; intento++) {
      const { data, error, status } = await this.supabase.cliente
        .from('perfiles')
        .select('rol')
        .eq('id', uid)
        .maybeSingle();
      if (this.uid() !== uid) return null;
      if (!error && data) {
        this.rol.set(data.rol);
        this.rolLeidoPara = uid;
        return data.rol;
      }
      const espera = ESPERAS_TOKEN_RECIEN_EMITIDO[intento];
      if (espera === undefined || !esTokenRecienEmitido(error, status)) break;
      await new Promise<void>((resolver) => setTimeout(resolver, espera));
    }
    if (this.rolLeidoPara !== uid) this.rol.set(null);
    return this.rol();
  }

  private async inicializar(): Promise<void> {
    try {
      if (!this.supabase.configurado) return;
      if (this.traspasoSesion.pendiente()) {
        this.traspaso.set('aplicando');
        const conflicto = await this.traspasoSesion.comprobar(this.supabase.cliente.auth);
        if (conflicto === 'rechazado') {
          this.traspaso.set('rechazado');
        } else if (conflicto) {
          this.conflictoTraspaso.set(conflicto);
          this.traspaso.set('confirmar');
        } else {
          this.traspaso.set(await this.traspasoSesion.aplicar(this.supabase.cliente.auth));
        }
      }
      const { data } = await this.supabase.cliente.auth.getSession();
      await this.aplicarUsuario(data.session?.user ?? null);
      this.supabase.cliente.auth.onAuthStateChange((evento: AuthChangeEvent, sesion: Session | null) => {
        if (evento === 'SIGNED_OUT') {
          this.fijarUsuario(null);
          this.rol.set(null);
          this.contrasenaDebil.set(false);
          return;
        }
        if (evento === 'SIGNED_IN' || evento === 'USER_UPDATED' || evento === 'TOKEN_REFRESHED' || evento === 'PASSWORD_RECOVERY') {
          void this.aplicarUsuario(sesion?.user ?? null);
        }
      });
    } finally {
      this.cargando.set(false);
    }
  }

  /**
   * Única escritura de `usuario`: si había un uid y deja de haberlo o cambia, avisa a `CicloSesionService` después de
   * fijar el nuevo. Crear la primera sesión o actualizar el mismo usuario (conversión de la anónima) no avisa.
   */
  private fijarUsuario(usuario: User | null): void {
    const previo = this.usuario()?.id ?? null;
    this.usuario.set(usuario);
    if (previo !== null && previo !== (usuario?.id ?? null)) this.ciclo.notificarCambioDeUsuario();
  }

  private async aplicarUsuario(usuario: User | null): Promise<void> {
    const cambioDeUsuario = usuario?.id !== this.usuario()?.id;
    this.fijarUsuario(usuario);
    if (!usuario) {
      this.rol.set(null);
      return;
    }
    if (cambioDeUsuario || this.rol() === null) await this.refrescarRol();
  }
}
