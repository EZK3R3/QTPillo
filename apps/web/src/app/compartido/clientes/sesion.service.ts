import { Injectable, computed, inject, signal } from '@angular/core';
import type { AuthChangeEvent, Session, User } from '@supabase/supabase-js';
import type { Database } from '@contratos/generated/database.types';

import { SupabaseService } from './supabase.service';
import { TraspasoSesionService } from './traspaso-sesion.service';

/** Rol de aplicación tal como lo define el enum `rol_usuario` de la base. */
export type RolUsuario = Database['public']['Enums']['rol_usuario'];

export const ROLES_BACKOFFICE: readonly RolUsuario[] = ['validador', 'administrador'];

/** Estado del traspaso de sesión desde el portal (DA-40): `aplicando` mientras `/entrar` abre el backoffice. */
export type EstadoTraspaso = 'ninguno' | 'aplicando' | 'ok' | 'rechazado';

/** Tipos de código de un solo uso que verifica la web (DA-18): entrar con correo o confirmar un correo vinculado. */
export type TipoCodigoCorreo = 'email' | 'email_change';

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

/**
 * Sesión del usuario en el navegador.
 * - Anónima por defecto, creada solo cuando una pantalla la necesita (`asegurarSesion`).
 * - El rol se lee SIEMPRE de `perfiles.rol` (nunca de los claims del JWT).
 * - `vincularCorreo` convierte la sesión anónima en permanente conservando el `uid`; el correo se confirma
 *   con el enlace (`detectSessionInUrl`) o con el código de 6 dígitos (`verificarCodigo`).
 * - Los `captchaToken` llegan de `PUERTO_CAPTCHA` (DA-19); sin token la llamada a Auth sale sin el campo.
 * - Traspaso desde el portal (DA-40): antes de leer la sesión persistida aplica el fragmento que
 *   `TraspasoSesionService` capturó en el arranque; `traspaso` expone el desenlace a `/entrar`.
 */
@Injectable({ providedIn: 'root' })
export class SesionService {
  private readonly supabase = inject(SupabaseService);
  private readonly traspasoSesion = inject(TraspasoSesionService);

  readonly usuario = signal<User | null>(null);
  readonly rol = signal<RolUsuario | null>(null);
  readonly cargando = signal(true);
  readonly traspaso = signal<EstadoTraspaso>('ninguno');

  readonly uid = computed(() => this.usuario()?.id ?? null);
  readonly esAnonimo = computed(() => this.usuario()?.is_anonymous ?? true);
  readonly tieneSesion = computed(() => this.usuario() !== null);
  readonly esBackoffice = computed(() => {
    const rol = this.rol();
    return rol !== null && ROLES_BACKOFFICE.includes(rol);
  });
  /** true cuando la sesión es de una cuenta con correo confirmado (ciudadano vinculado o personal). */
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
   * Vincula un correo a la sesión actual (anónima → permanente) conservando el uid. Supabase envía el enlace
   * (que vuelve a `redirigirA`) y el código; hasta confirmarlo el usuario sigue siendo anónimo con `new_email`.
   * `updateUser` no lleva CAPTCHA: la sesión ya existe.
   */
  async vincularCorreo(email: string, redirigirA?: string): Promise<void> {
    await this.asegurarSesion();
    const { data, error } = await this.supabase.cliente.auth.updateUser(
      { email },
      redirigirA ? { emailRedirectTo: redirigirA } : undefined,
    );
    if (error) throw error;
    if (data?.user) this.usuario.set(data.user);
  }

  /**
   * Entrada del personal con correo y contraseña. Reemplaza la sesión actual (también la anónima)
   * y lee el rol de `perfiles.rol`. Propaga el error de Auth sin interpretarlo: la pantalla lo
   * traduce sin revelar si el correo existe.
   */
  async entrarConContrasena(email: string, password: string, captchaToken?: string | null): Promise<RolUsuario | null> {
    await this.inicial;
    const { data, error } = await this.supabase.cliente.auth.signInWithPassword({
      email,
      password,
      options: await opcionesAuth(captchaToken),
    });
    if (error || !data.user) throw error ?? new Error('No se pudo iniciar la sesión');
    this.usuario.set(data.user);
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
   * `redirigirA` es la URL absoluta de la app a la que vuelve el enlace.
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
   * Acceso ciudadano desde la portada (DA-47): entra con el correo o, si no hay cuenta, la crea
   * (`shouldCreateUser: true`); sin contraseña, con enlace y código de 6 dígitos. Solo sin sesión: con una sesión
   * anónima activa la portada ofrece vincular el correo (conserva el `uid` y sus reportes) y esta llamada se rechaza
   * sin tocar Auth. `captchaToken` (acción `otp`, DA-19) solo viaja si llega. Propaga el error de Auth sin
   * interpretarlo: `resultadoAcceso` lo convierte en el mensaje neutro único.
   */
  async entrarOCrearConCorreo(email: string, redirigirA: string, captchaToken?: string | null): Promise<void> {
    await this.inicial;
    if (this.usuario()?.is_anonymous) throw new Error('sesion_anonima_activa');
    const { error } = await this.supabase.cliente.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: true, emailRedirectTo: redirigirA, ...(await opcionesAuth(captchaToken)) },
    });
    if (error) throw error;
  }

  /**
   * Verifica el código de 6 dígitos del correo en la misma pestaña (DA-18): `email` para entrar con una cuenta
   * existente, `email_change` para confirmar el correo recién vinculado. Con éxito la sesión queda creada o
   * actualizada y se relee el rol.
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

  async cerrarSesion(): Promise<void> {
    const { error } = await this.supabase.cliente.auth.signOut();
    if (error) throw error;
    this.usuario.set(null);
    this.rol.set(null);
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
        this.traspaso.set(await this.traspasoSesion.aplicar(this.supabase.cliente.auth));
      }
      const { data } = await this.supabase.cliente.auth.getSession();
      await this.aplicarUsuario(data.session?.user ?? null);
      this.supabase.cliente.auth.onAuthStateChange((evento: AuthChangeEvent, sesion: Session | null) => {
        if (evento === 'SIGNED_OUT') {
          this.usuario.set(null);
          this.rol.set(null);
          return;
        }
        if (evento === 'SIGNED_IN' || evento === 'USER_UPDATED' || evento === 'TOKEN_REFRESHED') {
          void this.aplicarUsuario(sesion?.user ?? null);
        }
      });
    } finally {
      this.cargando.set(false);
    }
  }

  private async aplicarUsuario(usuario: User | null): Promise<void> {
    const cambioDeUsuario = usuario?.id !== this.usuario()?.id;
    this.usuario.set(usuario);
    if (!usuario) {
      this.rol.set(null);
      return;
    }
    if (cambioDeUsuario || this.rol() === null) await this.refrescarRol();
  }
}
