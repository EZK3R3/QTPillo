import { Injectable, computed, inject, signal } from '@angular/core';
import type { AuthChangeEvent, Session, User } from '@supabase/supabase-js';
import type { Database } from '@contratos/generated/database.types';

import { SupabaseService } from './supabase.service';

/** Rol de aplicación tal como lo define el enum `rol_usuario` de la base. */
export type RolUsuario = Database['public']['Enums']['rol_usuario'];

export const ROLES_BACKOFFICE: readonly RolUsuario[] = ['validador', 'administrador'];

/**
 * Sesión del usuario en el navegador.
 * - Anónima por defecto, creada solo cuando una pantalla la necesita (`asegurarSesion`).
 * - El rol se lee SIEMPRE de `perfiles.rol` (nunca de los claims del JWT).
 * - `vincularCorreo` convierte la sesión anónima en permanente conservando el `uid`.
 */
@Injectable({ providedIn: 'root' })
export class SesionService {
  private readonly supabase = inject(SupabaseService);

  readonly usuario = signal<User | null>(null);
  readonly rol = signal<RolUsuario | null>(null);
  readonly cargando = signal(true);

  readonly uid = computed(() => this.usuario()?.id ?? null);
  readonly esAnonimo = computed(() => this.usuario()?.is_anonymous ?? true);
  readonly tieneSesion = computed(() => this.usuario() !== null);
  readonly esBackoffice = computed(() => {
    const rol = this.rol();
    return rol !== null && ROLES_BACKOFFICE.includes(rol);
  });

  private readonly inicial: Promise<void>;

  constructor() {
    this.inicial = this.inicializar();
  }

  /** Resuelve cuando la sesión persistida (si la hay) y su rol ya fueron cargados. */
  listo(): Promise<void> {
    return this.inicial;
  }

  /** Garantiza una sesión (anónima si no existe). Devuelve el uid. */
  async asegurarSesion(): Promise<string> {
    await this.inicial;
    const actual = this.usuario();
    if (actual) return actual.id;
    const { data, error } = await this.supabase.cliente.auth.signInAnonymously();
    if (error || !data.user) throw error ?? new Error('No se pudo iniciar la sesión anónima');
    await this.aplicarUsuario(data.user);
    return data.user.id;
  }

  /**
   * Vincula un correo a la sesión actual (anónima → permanente) conservando el uid.
   * Supabase envía un enlace de confirmación; hasta confirmarlo el usuario sigue siendo anónimo.
   */
  async vincularCorreo(email: string): Promise<void> {
    await this.asegurarSesion();
    const { error } = await this.supabase.cliente.auth.updateUser({ email });
    if (error) throw error;
  }

  /**
   * Entrada del personal con correo y contraseña. Reemplaza la sesión actual (también la anónima)
   * y lee el rol de `perfiles.rol`. Propaga el error de Auth sin interpretarlo: la pantalla lo
   * traduce sin revelar si el correo existe.
   */
  async entrarConContrasena(email: string, password: string): Promise<RolUsuario | null> {
    await this.inicial;
    const { data, error } = await this.supabase.cliente.auth.signInWithPassword({ email, password });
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
   * Enlace mágico solo para cuentas existentes (`shouldCreateUser: false`): nunca da de alta a nadie.
   * `redirigirA` es la URL absoluta de la app a la que vuelve el enlace.
   */
  async entrarConEnlace(email: string, redirigirA: string): Promise<void> {
    await this.inicial;
    const { error } = await this.supabase.cliente.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false, emailRedirectTo: redirigirA },
    });
    if (error) throw error;
  }

  async cerrarSesion(): Promise<void> {
    const { error } = await this.supabase.cliente.auth.signOut();
    if (error) throw error;
    this.usuario.set(null);
    this.rol.set(null);
  }

  /** Vuelve a leer `perfiles.rol` (p. ej. tras un cambio administrativo). */
  async refrescarRol(): Promise<RolUsuario | null> {
    const uid = this.uid();
    if (!uid) {
      this.rol.set(null);
      return null;
    }
    const { data, error } = await this.supabase.cliente
      .from('perfiles')
      .select('rol')
      .eq('id', uid)
      .maybeSingle();
    const rol = error || !data ? null : data.rol;
    this.rol.set(rol);
    return rol;
  }

  private async inicializar(): Promise<void> {
    try {
      if (!this.supabase.configurado) return;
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
