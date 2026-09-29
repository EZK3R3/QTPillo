import { TestBed } from '@angular/core/testing';
import { createClient } from '@supabase/supabase-js';
import { vi } from 'vitest';

import { OPCIONES_AUTH, SupabaseService, claveAlmacenSesion } from './supabase.service';

/**
 * A-03 (DA-18, DA-76) — el cliente no lee la sesión de la URL: un `#access_token=…&refresh_token=…` de otra cuenta en
 * cualquier ruta no crea sesión, no pide a Auth el usuario de ese token, no escribe en el almacenamiento ni toca la URL.
 * El control con `detectSessionInUrl: true` (la opción anterior) muestra que la misma URL sí abría esa cuenta: la
 * prueba falla si la opción vuelve. Datos sintéticos; `fetch` falso, sin red.
 */

const AHORA_S = Math.floor(Date.now() / 1000);
const FRAGMENTO = `#access_token=cabecera.cuerpo.firma&refresh_token=refresco-ajeno&expires_in=3600&expires_at=${AHORA_S + 3600}&token_type=bearer&type=magiclink`;
const USUARIO_AJENO = {
  id: '0e2e0000-0000-4000-8000-00000000a1e0',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'ajena@example.com',
  is_anonymous: false,
  app_metadata: {},
  user_metadata: {},
  created_at: '2026-09-29T10:00:00Z',
};

describe('SupabaseService — opciones de Auth', () => {
  it('auth-js no detecta la sesión en la URL; flujo implícito, sesión persistida y refresco automático', () => {
    expect(OPCIONES_AUTH).toEqual({ flowType: 'implicit', detectSessionInUrl: false, persistSession: true, autoRefreshToken: true });
  });

  it('la clave del almacenamiento es la de supabase-js por defecto (sb-<ref>-auth-token)', () => {
    expect(claveAlmacenSesion('https://abcdefgh.supabase.co')).toBe('sb-abcdefgh-auth-token');
  });
});

describe('SupabaseService — un #access_token en la URL no crea sesión (A-03)', () => {
  const abiertos: { readonly auth: { dispose(): Promise<void> } }[] = [];
  let fetchFalso: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    // Sin canal entre pestañas: auth-js no deja un BroadcastChannel abierto en la prueba.
    vi.stubGlobal('BroadcastChannel', undefined);
    // Si auth-js intentara leer el token, `GET /auth/v1/user` respondería con la cuenta ajena.
    fetchFalso = vi.fn(async () => new Response(JSON.stringify(USUARIO_AJENO), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchFalso);
    history.replaceState(null, '', `/mis-reportes${FRAGMENTO}`);
  });

  afterEach(async () => {
    for (const cliente of abiertos.splice(0)) await cliente.auth.dispose();
    vi.unstubAllGlobals();
    history.replaceState(null, '', '/');
    localStorage.clear();
  });

  it('con las opciones de la app: sin sesión, sin pedir el usuario del token, sin almacenamiento y con la URL intacta', async () => {
    const servicio = TestBed.inject(SupabaseService);
    abiertos.push(servicio.cliente);
    const { data, error } = await servicio.cliente.auth.getSession();
    expect(error).toBeNull();
    expect(data.session).toBeNull();
    expect(fetchFalso).not.toHaveBeenCalled();
    expect(localStorage.getItem(servicio.claveSesion)).toBeNull();
    expect(location.hash).toBe(FRAGMENTO);
  });

  it('control: la misma URL con detectSessionInUrl: true abría la sesión de la cuenta ajena', async () => {
    const clave = 'sb-control-auth-token';
    const cliente = createClient('https://control.supabase.test', 'clave-anon-sintetica', {
      auth: { ...OPCIONES_AUTH, detectSessionInUrl: true, storageKey: clave },
    });
    abiertos.push(cliente);
    const { data } = await cliente.auth.getSession();
    expect(data.session?.user.email).toBe(USUARIO_AJENO.email);
    expect(fetchFalso).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(clave)).not.toBeNull();
  });
});
