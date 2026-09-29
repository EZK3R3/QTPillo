import { randomBytes, randomInt, randomUUID } from 'node:crypto';

import type { Page, Request, Route } from '@playwright/test';

import { CLAVE_SESION, URL_SUPABASE, type FilaMisReportes } from './portal-ciudadano';

/**
 * Auth de Supabase simulado para las pantallas de correo y contraseña (DA-76), grupo B1: ningún inicio de sesión real,
 * ningún correo enviado y nada escrito en el remoto. Un `ServidorAuthSimulado` por página guarda el estado que GoTrue
 * guardaría (cuentas, contraseñas, confirmaciones, códigos de 6 dígitos y `token_hash` emitidos, sesiones y cambios
 * de correo pendientes) y responde con las formas de auth-js 2.116:
 *
 * - `POST /signup`: alta nueva (usuario sin sesión, `identities` con la identidad `email`), correo con cuenta ya
 *   confirmada (usuario ficticio con `identities: []`, sin correo), correo registrado sin confirmar (solo reenvía la
 *   confirmación: la contraseña y el `user_metadata` quedan los del primer registro), alta anónima (sin `email`, con
 *   sesión) y las fallas de envío (429 `over_email_send_rate_limit`, 5xx, `email_address_not_authorized`).
 * - `POST /token?grant_type=password`: `user_banned` (antes que la contraseña), sesión, `invalid_credentials`
 *   (contraseña errónea, cuenta inexistente o sin contraseña), `email_not_confirmed` y `weak_password` con razones en
 *   una entrada correcta.
 * - `POST /token?grant_type=refresh_token`, `POST /verify` (por código y por `token_hash`, de un solo uso; `otp_expired`
 *   en otro caso), `POST /resend` (`email_change` busca por el correo actual: una sesión anónima no recibe nada),
 *   `POST /recover` (200 siempre; solo emite si la cuenta existe), `POST /otp` (enlace mágico: con `create_user: false`
 *   y un correo sin cuenta, 422 `otp_disabled`; con cuenta, emite `magiclink` o falla con el límite de envío o el
 *   servidor, que GoTrue solo alcanza con una cuenta existente).
 * - `PUT /user`: conversión de la sesión anónima (`new_email` + código `email_change`; `email_exists` si el correo es
 *   de otra cuenta) y contraseña (`weak_password` con razones; `same_password` si la nueva es la guardada; en otro caso
 *   la fija). La actual solo se exige en una sesión abierta con contraseña: toda sesión de `POST /verify` (código o
 *   enlace de alta, cambio de correo, invitación, enlace mágico o recuperación) lleva AMR `otp`, que GoTrue trata como
 *   recuperación (`Session.IsRecovery`); fuera de ella, `current_password_required` sin la actual y
 *   `current_password_invalid` —el valor real de GoTrue— si no coincide.
 * - `POST /logout?scope=local|global|others` (204, o 500 en los alcances de `fallas.cerrarSesion`) y `GET /user`.
 *
 * PostgREST: `perfiles` (rol de cada usuario simulado, o vacío mientras `rolDisponible` sea false), `v_mis_reportes`
 * (conteo con HEAD, `select=estado` y filas), `rpc/limites_captura`, `rpc/registrar_eventos_uso` (la medición se
 * registra y se responde aquí); cualquier otra lectura responde `[]` y toda otra escritura se aborta y se registra.
 * Storage se aborta y Realtime se cierra. Cada petición queda en `peticiones` para afirmar lo que NO se llamó.
 * Los mensajes de error son los literales de GoTrue (`MENSAJE_AUTH`): la interfaz nunca debe mostrarlos (AC-12).
 */

// ── Tipos públicos ────────────────────────────────────────────────────────────────────────
export type RolCuenta = 'ciudadano' | 'validador' | 'administrador';
export type RazonDebil = 'length' | 'characters' | 'pwned';
/** Correos que emite Auth: el alta, la recuperación, el cambio de correo, la invitación y el enlace mágico. */
export type TipoCorreo = 'signup' | 'recovery' | 'email_change' | 'invite' | 'magiclink';
/** Falla al enviar un correo: límite de envío, error del servidor o destinatario no autorizado por el SMTP. */
export type FallaEnvio = 429 | 500 | 'no_autorizado';

export interface CuentaSimulada {
  readonly email: string;
  /** `null`: cuenta sin contraseña (creada por enlace o invitación). */
  readonly password: string | null;
  readonly rol?: RolCuenta;
  /** Por defecto true. */
  readonly confirmada?: boolean;
  readonly baneada?: boolean;
  /** Razones de `weak_password` que Auth devuelve al entrar con la contraseña correcta (política más estricta). */
  readonly debil?: readonly RazonDebil[];
}

export interface FallasAuth {
  signup?: FallaEnvio;
  resend?: FallaEnvio;
  recover?: FallaEnvio;
  /** `POST /otp` (enlace mágico) de una cuenta existente: sin cuenta, GoTrue responde antes `otp_disabled`. */
  otp?: FallaEnvio;
  /** `PUT /user { email }` de la conversión. */
  cambioCorreo?: FallaEnvio | 'email_exists';
  /** 429 `over_request_rate_limit` al entrar con contraseña. */
  entrar?: 429;
  /** 429 `over_request_rate_limit` al verificar un código o un enlace. */
  verificar?: 429;
  /** Respuestas de los próximos `PUT /user { password }`, en orden, antes de la lógica normal (E8.3). */
  fijarContrasena?: ('error' | 'red')[];
  /** Alcances de `POST /logout` que responden 500: Auth no revoca nada en el servidor. */
  cerrarSesion?: readonly AlcanceCierre[];
}

export type AlcanceCierre = 'local' | 'global' | 'others';

export interface PeticionAuth {
  readonly metodo: string;
  /** Ruta bajo `/auth/v1`, sin consulta: `/signup`, `/token`, `/verify`, `/recover`, `/resend`, `/user`, `/logout`… */
  readonly ruta: string;
  readonly consulta: Readonly<Record<string, string>>;
  readonly cuerpo: Readonly<Record<string, unknown>> | null;
  /** true si llevaba el `Authorization` de una sesión que el servidor simulado emitió. */
  readonly conSesion: boolean;
}

export interface EnvioMedicion {
  readonly url: string;
  readonly cuerpo: string;
  readonly cabeceras: Readonly<Record<string, string>>;
}

/** Correo «enviado» por Auth: su código y su `token_hash` valen una sola vez y el siguiente del mismo tipo los anula. */
export interface Emision {
  readonly tipo: TipoCorreo;
  readonly email: string;
  readonly uid: string;
  readonly codigo: string;
  readonly tokenHash: string;
  usada: boolean;
}

/** Sesión con la forma que persiste supabase-js en `localStorage[sb-<ref>-auth-token]`. */
export interface SesionPersistida {
  readonly access_token: string;
  readonly token_type: 'bearer';
  readonly expires_in: number;
  readonly expires_at: number;
  readonly refresh_token: string;
  readonly user: Record<string, unknown>;
}

/** Estado de un usuario en el servidor simulado (mutable: las pruebas lo leen para afirmar lo que cambió). */
export interface UsuarioSimulado {
  readonly uid: string;
  email: string;
  nuevoCorreo: string | null;
  anonimo: boolean;
  confirmado: boolean;
  password: string | null;
  rol: RolCuenta;
  baneado: boolean;
  debil: readonly RazonDebil[];
  metadatos: Record<string, unknown>;
  readonly creadoEn: string;
}

// ── Literales de GoTrue ───────────────────────────────────────────────────────────────────
/** Mensajes con que GoTrue acompaña cada código de error: texto crudo que la interfaz nunca debe mostrar (AC-12). */
export const MENSAJE_AUTH = {
  invalid_credentials: 'Invalid login credentials',
  email_not_confirmed: 'Email not confirmed',
  user_banned: 'User is banned',
  over_email_send_rate_limit: 'email rate limit exceeded',
  over_request_rate_limit: 'Request rate limit reached',
  unexpected_failure: 'Error sending confirmation email',
  otp_expired: 'Token has expired or is invalid',
  otp_disabled: 'Signups not allowed for otp',
  enlace_vencido: 'Email link is invalid or has expired',
  email_exists: 'A user with this email address has already been registered',
  same_password: 'New password should be different from the old password.',
  weak_password_length: 'Password should be at least 8 characters.',
  weak_password_pwned: 'Password is known to be weak and easy to guess, please choose a different one.',
  weak_password_characters: 'Password should contain at least one character of each: abcdefghijklmnopqrstuvwxyz, ABCDEFGHIJKLMNOPQRSTUVWXYZ, 0123456789.',
  current_password: 'Current password required when setting new password.',
  no_autorizado: 'cannot be used as it is not authorized',
  refresh_token_not_found: 'Invalid Refresh Token: Refresh Token Not Found',
  cierre_fallido: 'Error logging out user',
  guardar_usuario_fallido: 'Database error updating user',
} as const;

export const MENSAJES_CRUDOS_AUTH: readonly string[] = Object.values(MENSAJE_AUTH);

// ── Utilidades de respuesta ───────────────────────────────────────────────────────────────
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-expose-headers': 'content-range, x-supabase-api-version',
};

function preflight(route: Route): Promise<void> {
  const pedidas =
    route.request().headers()['access-control-request-headers'] ?? 'apikey, authorization, content-type, x-client-info, x-supabase-api-version';
  return route.fulfill({
    status: 204,
    headers: { ...CORS, 'access-control-allow-headers': pedidas, 'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS' },
  });
}

function json(route: Route, status: number, cuerpo: unknown, cabeceras: Record<string, string> = {}): Promise<void> {
  return route.fulfill({ status, contentType: 'application/json', headers: { ...CORS, ...cabeceras }, body: JSON.stringify(cuerpo) });
}

/** Error con la forma de GoTrue sin la cabecera de versión: auth-js toma el código de `error_code`. */
function errorAuth(route: Route, status: number, codigo: string, mensaje: string, extra: Record<string, unknown> = {}): Promise<void> {
  return json(route, status, { code: status, error_code: codigo, msg: mensaje, ...extra });
}

function leerCuerpo(peticion: Request): Record<string, unknown> | null {
  try {
    const cuerpo: unknown = peticion.postDataJSON();
    return cuerpo && typeof cuerpo === 'object' ? (cuerpo as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const texto = (valor: unknown): string | null => (typeof valor === 'string' ? valor : null);
const b64url = (valor: string): string => Buffer.from(valor, 'utf8').toString('base64url');

/** Código de 6 dígitos como el de `mailer_otp_length = 6`. */
function nuevoCodigo(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/** `token_hash` con la forma de GoTrue (56 hexadecimales): cumple `^[A-Za-z0-9_-]{16,256}$`. */
export function nuevoTokenHash(): string {
  return randomBytes(28).toString('hex');
}

/** Un código de 6 dígitos distinto de `valido` (para probar un código incorrecto). */
export function otroCodigo(valido: string): string {
  const ultimo = Number(valido.at(-1) ?? '0');
  return `${valido.slice(0, 5)}${(ultimo + 1) % 10}`;
}

/** Mensaje de GoTrue para las razones de `weak_password`. */
function mensajeDebil(razones: readonly RazonDebil[]): string {
  if (razones.includes('length')) return MENSAJE_AUTH.weak_password_length;
  if (razones.includes('pwned')) return MENSAJE_AUTH.weak_password_pwned;
  return MENSAJE_AUTH.weak_password_characters;
}

/** `type` de `verifyOtp` → correos que puede confirmar (GoTrue: `email` sirve para el alta y el enlace mágico). */
const TIPOS_VERIFICABLES: Readonly<Record<string, readonly TipoCorreo[]>> = {
  email: ['signup', 'magiclink'],
  signup: ['signup'],
  magiclink: ['magiclink'],
  recovery: ['recovery'],
  email_change: ['email_change'],
  invite: ['invite'],
};

interface SesionServidor {
  readonly uid: string;
  /** Abierta por `POST /verify` (AMR `otp`): Auth no exige la contraseña actual para cambiarla. */
  readonly recuperacion: boolean;
}

// ── Servidor ──────────────────────────────────────────────────────────────────────────────
export class ServidorAuthSimulado {
  /** Toda petición a `/auth/v1/*` (salvo los preflight), en orden. */
  readonly peticiones: PeticionAuth[] = [];
  /** Lecturas de PostgREST como `MÉTODO /ruta?consulta`. */
  readonly rest: string[] = [];
  /** Escrituras de PostgREST y peticiones a Storage abortadas (ninguna debería ocurrir en estas pantallas). */
  readonly abortadas: string[] = [];
  /** Cada envío a `rpc/registrar_eventos_uso`. */
  readonly medicion: EnvioMedicion[] = [];
  /** Fallas forzadas; las pruebas las cambian entre escenarios. */
  readonly fallas: FallasAuth = {};
  /** `security_update_password_require_current_password` (DA-76: true). */
  exigirContrasenaActual = true;
  /** false: `perfiles` responde vacío (rol nulo tras los reintentos, E3.4). */
  rolDisponible = true;
  /** Filas de `v_mis_reportes` de la sesión (conteos y lista). */
  filas: FilaMisReportes[] = [];
  /** Contraseñas que el servidor rechaza con `weak_password` y esas razones (p. ej. `pwned`) aunque el cliente las acepte. */
  readonly debilesEnServidor = new Map<string, readonly RazonDebil[]>();
  /** Mientras no sea `null`, `POST /verify` responde cuando la promesa se cumple (verificación en curso). */
  retenerVerificar: Promise<void> | null = null;

  private readonly usuarios = new Map<string, UsuarioSimulado>();
  private readonly sesiones = new Map<string, SesionServidor>();
  private readonly refrescos = new Map<string, SesionServidor>();
  private readonly porHash = new Map<string, Emision>();
  private readonly ultimas = new Map<string, Emision>();

  // ── Estado ──
  /** Registra una cuenta (confirmada salvo que se diga otra cosa) y devuelve su uid. */
  agregarCuenta(cuenta: CuentaSimulada): string {
    const uid = randomUUID();
    this.usuarios.set(uid, {
      uid,
      email: cuenta.email,
      nuevoCorreo: null,
      anonimo: false,
      confirmado: cuenta.confirmada ?? true,
      password: cuenta.password,
      rol: cuenta.rol ?? 'ciudadano',
      baneado: cuenta.baneada ?? false,
      debil: cuenta.debil ?? [],
      metadatos: {},
      creadoEn: new Date().toISOString(),
    });
    return uid;
  }

  /** Crea un usuario anónimo (como `signInAnonymously`) y devuelve su uid. */
  agregarAnonimo(): string {
    const uid = randomUUID();
    this.usuarios.set(uid, {
      uid,
      email: '',
      nuevoCorreo: null,
      anonimo: true,
      confirmado: false,
      password: null,
      rol: 'ciudadano',
      baneado: false,
      debil: [],
      metadatos: {},
      creadoEn: new Date().toISOString(),
    });
    return uid;
  }

  eliminarCuenta(email: string): void {
    const u = this.porCorreo(email);
    if (u) this.usuarios.delete(u.uid);
  }

  usuario(uid: string): UsuarioSimulado | undefined {
    return this.usuarios.get(uid);
  }

  porCorreo(email: string): UsuarioSimulado | undefined {
    const buscado = email.trim().toLowerCase();
    return [...this.usuarios.values()].find((u) => !u.anonimo && u.email.toLowerCase() === buscado);
  }

  /** Sesión nueva para un usuario existente, lista para persistir en el navegador (`inyectarSesion`). */
  sesionPersistida(uid: string, recuperacion = false): SesionPersistida {
    const u = this.usuarios.get(uid);
    if (!u) throw new Error(`usuario simulado inexistente: ${uid}`);
    return this.crearSesion(u, recuperacion);
  }

  /** Emite un correo como lo haría Auth (sin petición de la página): invitación, enlace de recuperación, alta… */
  emitir(tipo: TipoCorreo, email: string, uid?: string): Emision {
    const dueno = uid ?? this.porCorreo(email)?.uid ?? [...this.usuarios.values()].find((u) => u.nuevoCorreo === email)?.uid;
    if (!dueno) throw new Error(`sin usuario para emitir ${tipo} a ${email}`);
    const clave = `${tipo}:${email.toLowerCase()}`;
    const anterior = this.ultimas.get(clave);
    if (anterior) anterior.usada = true;
    const emision: Emision = { tipo, email, uid: dueno, codigo: nuevoCodigo(), tokenHash: nuevoTokenHash(), usada: false };
    this.ultimas.set(clave, emision);
    this.porHash.set(emision.tokenHash, emision);
    return emision;
  }

  /** Último correo de ese tipo emitido a `email` (usado o no). */
  ultimaEmision(tipo: TipoCorreo, email: string): Emision | undefined {
    return this.ultimas.get(`${tipo}:${email.toLowerCase()}`);
  }

  /** Deja pendiente el cambio de correo de la sesión anónima `uid` y emite su código `email_change`. */
  iniciarCambioCorreo(uid: string, email: string): Emision {
    const u = this.usuarios.get(uid);
    if (!u) throw new Error(`usuario simulado inexistente: ${uid}`);
    u.nuevoCorreo = email;
    return this.emitir('email_change', email, uid);
  }

  /** Borra el cambio de correo pendiente de `uid` (para repetir la conversión desde el principio). */
  olvidarCambioCorreo(uid: string): void {
    const u = this.usuarios.get(uid);
    if (u) u.nuevoCorreo = null;
  }

  /** Aplica el cambio de correo pendiente como si la persona hubiera abierto el enlace en otro navegador (E6.4). */
  confirmarCambioFueraDeBanda(email: string): void {
    const emision = this.ultimaEmision('email_change', email);
    if (!emision) throw new Error(`sin cambio de correo pendiente para ${email}`);
    emision.usada = true;
    this.aplicarConfirmacion(emision);
  }

  /** Marca un enlace como ya usado (E7.2). */
  consumir(tokenHash: string): void {
    const emision = this.porHash.get(tokenHash);
    if (emision) emision.usada = true;
  }

  // ── Consultas para las afirmaciones ──
  /** Peticiones a `ruta` (prefijo, p. ej. `/verify`) con ese método. */
  llamadas(ruta: string, metodo = 'POST'): PeticionAuth[] {
    return this.peticiones.filter((p) => p.metodo === metodo && p.ruta.startsWith(ruta));
  }

  /** Peticiones que no son de lectura (`MÉTODO /ruta`): lo que abrir una pantalla nunca debe provocar. */
  escrituras(): string[] {
    return this.peticiones.filter((p) => p.metodo !== 'GET').map((p) => `${p.metodo} ${p.ruta}`);
  }

  /** Altas anónimas (`POST /signup` sin correo). */
  altasAnonimas(): PeticionAuth[] {
    return this.llamadas('/signup').filter((p) => texto(p.cuerpo?.['email']) === null);
  }

  /** Cierres de sesión por alcance, en orden (`local`, `global`, `others`). */
  cierres(): string[] {
    return this.llamadas('/logout').map((p) => p.consulta['scope'] ?? 'global');
  }

  // ── Atención de Auth ──
  async atenderAuth(route: Route): Promise<void> {
    const peticion = route.request();
    if (peticion.method() === 'OPTIONS') return preflight(route);
    const url = new URL(peticion.url());
    const ruta = url.pathname.replace(/^.*\/auth\/v1/, '') || '/';
    const consulta = Object.fromEntries(url.searchParams.entries());
    const cuerpo = leerCuerpo(peticion);
    const bearer = (peticion.headers()['authorization'] ?? '').replace(/^Bearer\s+/i, '');
    const sesion = this.sesiones.get(bearer) ?? null;
    this.peticiones.push({ metodo: peticion.method(), ruta, consulta, cuerpo, conSesion: sesion !== null });

    const metodo = peticion.method();
    if (metodo === 'POST' && ruta === '/signup') return this.alta(route, cuerpo);
    if (metodo === 'POST' && ruta === '/token') {
      return consulta['grant_type'] === 'refresh_token' ? this.refrescar(route, cuerpo) : this.entrar(route, cuerpo);
    }
    if (metodo === 'POST' && ruta === '/verify') {
      if (this.retenerVerificar) await this.retenerVerificar;
      return this.verificar(route, cuerpo);
    }
    if (metodo === 'POST' && ruta === '/resend') return this.reenviar(route, cuerpo);
    if (metodo === 'POST' && ruta === '/recover') return this.recuperar(route, cuerpo);
    if (metodo === 'POST' && ruta === '/otp') return this.enlaceMagico(route, cuerpo);
    if (metodo === 'PUT' && ruta === '/user') return this.actualizarUsuario(route, cuerpo, sesion);
    if (metodo === 'GET' && ruta === '/user') {
      const u = sesion ? this.usuarios.get(sesion.uid) : undefined;
      return u ? json(route, 200, this.usuarioJson(u)) : errorAuth(route, 401, 'no_authorization', 'This endpoint requires a valid Bearer token');
    }
    if (metodo === 'POST' && ruta === '/logout') {
      const alcance = (consulta['scope'] ?? 'global') as AlcanceCierre;
      if (this.fallas.cerrarSesion?.includes(alcance)) return errorAuth(route, 500, 'unexpected_failure', MENSAJE_AUTH.cierre_fallido);
      if (bearer && alcance !== 'others') this.sesiones.delete(bearer);
      return route.fulfill({ status: 204, headers: CORS });
    }
    return errorAuth(route, 404, 'not_found', 'Not found');
  }

  private fallaEnvio(route: Route, falla: FallaEnvio | 'email_exists', email: string): Promise<void> {
    if (falla === 429) return errorAuth(route, 429, 'over_email_send_rate_limit', MENSAJE_AUTH.over_email_send_rate_limit);
    if (falla === 500) return errorAuth(route, 500, 'unexpected_failure', MENSAJE_AUTH.unexpected_failure);
    if (falla === 'email_exists') return errorAuth(route, 422, 'email_exists', MENSAJE_AUTH.email_exists);
    return errorAuth(route, 400, 'email_address_not_authorized', `Email address "${email}" ${MENSAJE_AUTH.no_autorizado}`);
  }

  /** Razones de `weak_password` del servidor: menos de 8 caracteres o marcada como filtrada por la prueba. */
  private razonesDebil(password: string): readonly RazonDebil[] {
    if ([...password].length < 8) return ['length'];
    return this.debilesEnServidor.get(password) ?? [];
  }

  private debil(route: Route, razones: readonly RazonDebil[]): Promise<void> {
    return errorAuth(route, 422, 'weak_password', mensajeDebil(razones), { weak_password: { reasons: razones } });
  }

  private alta(route: Route, cuerpo: Record<string, unknown> | null): Promise<void> {
    const email = texto(cuerpo?.['email']);
    if (email === null) {
      // signInAnonymously: sin correo, con sesión.
      const u = this.usuarios.get(this.agregarAnonimo());
      return json(route, 200, this.crearSesion(u as UsuarioSimulado, false));
    }
    if (this.fallas.signup !== undefined) return this.fallaEnvio(route, this.fallas.signup, email);
    const password = texto(cuerpo?.['password']) ?? '';
    const debil = this.razonesDebil(password);
    if (debil.length) return this.debil(route, debil);
    const existente = this.porCorreo(email);
    if (existente?.confirmado) {
      // Anti-enumeración de GoTrue con la confirmación activa: usuario ficticio, sin identidades y sin correo.
      const ahora = new Date().toISOString();
      return json(route, 200, {
        id: randomUUID(),
        aud: 'authenticated',
        role: 'authenticated',
        email,
        phone: '',
        confirmation_sent_at: ahora,
        app_metadata: { provider: 'email', providers: ['email'] },
        user_metadata: {},
        identities: [],
        created_at: ahora,
        updated_at: ahora,
        is_anonymous: false,
      });
    }
    if (existente) {
      // Correo registrado sin confirmar: GoTrue solo reenvía la confirmación; la contraseña y el `user_metadata` quedan
      // los del primer registro (una toma previa de la cuenta conserva la contraseña de quien la registró).
      this.emitir('signup', email, existente.uid);
      return json(route, 200, this.usuarioJson(existente));
    }
    const datos = cuerpo?.['data'] && typeof cuerpo['data'] === 'object' ? (cuerpo['data'] as Record<string, unknown>) : {};
    const u = this.usuarios.get(this.agregarCuenta({ email, password, confirmada: false })) as UsuarioSimulado;
    u.metadatos = { ...datos };
    this.emitir('signup', email, u.uid);
    return json(route, 200, this.usuarioJson(u));
  }

  private entrar(route: Route, cuerpo: Record<string, unknown> | null): Promise<void> {
    if (this.fallas.entrar === 429) return errorAuth(route, 429, 'over_request_rate_limit', MENSAJE_AUTH.over_request_rate_limit);
    const u = this.porCorreo(texto(cuerpo?.['email']) ?? '');
    const password = texto(cuerpo?.['password']);
    // GoTrue revisa el bloqueo antes que la contraseña: una cuenta baneada responde `user_banned` con cualquier clave.
    if (u?.baneado) return errorAuth(route, 400, 'user_banned', MENSAJE_AUTH.user_banned);
    if (!u || u.password === null || password === null || u.password !== password) {
      return errorAuth(route, 400, 'invalid_credentials', MENSAJE_AUTH.invalid_credentials);
    }
    if (!u.confirmado) return errorAuth(route, 400, 'email_not_confirmed', MENSAJE_AUTH.email_not_confirmed);
    const sesion = this.crearSesion(u, false);
    return json(route, 200, u.debil.length ? { ...sesion, weak_password: { reasons: u.debil, message: mensajeDebil(u.debil) } } : sesion);
  }

  /** Rota el refresh token dentro de la misma sesión: conserva su AMR. */
  private refrescar(route: Route, cuerpo: Record<string, unknown> | null): Promise<void> {
    const previa = this.refrescos.get(texto(cuerpo?.['refresh_token']) ?? '');
    const u = previa ? this.usuarios.get(previa.uid) : undefined;
    if (!previa || !u) return errorAuth(route, 400, 'refresh_token_not_found', MENSAJE_AUTH.refresh_token_not_found);
    return json(route, 200, this.crearSesion(u, previa.recuperacion));
  }

  private verificar(route: Route, cuerpo: Record<string, unknown> | null): Promise<void> {
    if (this.fallas.verificar === 429) return errorAuth(route, 429, 'over_request_rate_limit', MENSAJE_AUTH.over_request_rate_limit);
    const permitidos = TIPOS_VERIFICABLES[texto(cuerpo?.['type']) ?? ''] ?? [];
    const tokenHash = texto(cuerpo?.['token_hash']);
    let emision: Emision | undefined;
    if (tokenHash !== null) {
      emision = this.porHash.get(tokenHash);
      if (!emision || emision.usada || !permitidos.includes(emision.tipo)) {
        return errorAuth(route, 403, 'otp_expired', MENSAJE_AUTH.enlace_vencido);
      }
    } else {
      const email = (texto(cuerpo?.['email']) ?? '').toLowerCase();
      const token = texto(cuerpo?.['token']) ?? '';
      emision = permitidos.map((tipo) => this.ultimas.get(`${tipo}:${email}`)).find((e) => e !== undefined && !e.usada && e.codigo === token);
      if (!emision) return errorAuth(route, 403, 'otp_expired', MENSAJE_AUTH.otp_expired);
    }
    emision.usada = true;
    const u = this.aplicarConfirmacion(emision);
    // GoTrue emite toda sesión de `POST /verify` con AMR `otp`, sea cual sea el tipo del correo.
    return json(route, 200, this.crearSesion(u, true));
  }

  private aplicarConfirmacion(emision: Emision): UsuarioSimulado {
    const u = this.usuarios.get(emision.uid);
    if (!u) throw new Error(`usuario simulado inexistente: ${emision.uid}`);
    if (emision.tipo === 'email_change') {
      u.email = emision.email;
      u.nuevoCorreo = null;
      u.anonimo = false;
      u.confirmado = true;
    } else if (emision.tipo !== 'recovery') {
      u.confirmado = true;
    }
    return u;
  }

  private reenviar(route: Route, cuerpo: Record<string, unknown> | null): Promise<void> {
    const email = texto(cuerpo?.['email']) ?? '';
    if (this.fallas.resend !== undefined) return this.fallaEnvio(route, this.fallas.resend, email);
    const tipo = texto(cuerpo?.['type']);
    if (tipo === 'signup') {
      const u = this.porCorreo(email);
      if (u && !u.confirmado) this.emitir('signup', email, u.uid);
    } else if (tipo === 'email_change') {
      // GoTrue busca a la persona por su correo ACTUAL: una sesión anónima no tiene, así que responde 200 sin enviar
      // nada. Solo reenvía el cambio de una cuenta que ya tiene correo y tiene uno nuevo pendiente.
      const u = this.porCorreo(email);
      if (u?.nuevoCorreo) this.emitir('email_change', u.nuevoCorreo, u.uid);
    }
    return json(route, 200, {});
  }

  private recuperar(route: Route, cuerpo: Record<string, unknown> | null): Promise<void> {
    const email = texto(cuerpo?.['email']) ?? '';
    if (this.fallas.recover !== undefined) return this.fallaEnvio(route, this.fallas.recover, email);
    const u = this.porCorreo(email);
    if (u) this.emitir('recovery', email, u.uid);
    return json(route, 200, {});
  }

  /**
   * `signInWithOtp` con `shouldCreateUser: false` envía `create_user: false`: sin cuenta, GoTrue responde 422
   * `otp_disabled` antes de intentar el envío; con cuenta, el envío aplica el límite (429) o falla (5xx).
   */
  private enlaceMagico(route: Route, cuerpo: Record<string, unknown> | null): Promise<void> {
    const email = texto(cuerpo?.['email']) ?? '';
    const u = this.porCorreo(email);
    if (!u && cuerpo?.['create_user'] === false) return errorAuth(route, 422, 'otp_disabled', MENSAJE_AUTH.otp_disabled);
    if (this.fallas.otp !== undefined) return this.fallaEnvio(route, this.fallas.otp, email);
    if (u) this.emitir('magiclink', email, u.uid);
    return json(route, 200, {});
  }

  private async actualizarUsuario(route: Route, cuerpo: Record<string, unknown> | null, sesion: SesionServidor | null): Promise<void> {
    const u = sesion ? this.usuarios.get(sesion.uid) : undefined;
    if (!sesion || !u) return errorAuth(route, 401, 'no_authorization', 'This endpoint requires a valid Bearer token');
    const email = texto(cuerpo?.['email']);
    const password = texto(cuerpo?.['password']);
    const actual = texto(cuerpo?.['current_password']);
    const datos = cuerpo?.['data'] && typeof cuerpo['data'] === 'object' ? (cuerpo['data'] as Record<string, unknown>) : null;

    if (password !== null) {
      const forzada = this.fallas.fijarContrasena?.shift();
      if (forzada === 'red') return route.abort('internetdisconnected');
      if (forzada === 'error') return errorAuth(route, 500, 'unexpected_failure', MENSAJE_AUTH.guardar_usuario_fallido);
      const debil = this.razonesDebil(password);
      if (debil.length) return this.debil(route, debil);
      if (u.password !== null && this.exigirContrasenaActual && !sesion.recuperacion) {
        if (!actual) return errorAuth(route, 400, 'current_password_required', MENSAJE_AUTH.current_password);
        if (actual !== u.password) return errorAuth(route, 400, 'current_password_invalid', MENSAJE_AUTH.current_password);
      }
      if (u.password !== null && password === u.password) return errorAuth(route, 422, 'same_password', MENSAJE_AUTH.same_password);
      u.password = password;
    }
    if (email !== null) {
      if (this.fallas.cambioCorreo !== undefined) return this.fallaEnvio(route, this.fallas.cambioCorreo, email);
      const otro = this.porCorreo(email);
      if (otro && otro.uid !== u.uid) return errorAuth(route, 422, 'email_exists', MENSAJE_AUTH.email_exists);
      u.nuevoCorreo = email;
      this.emitir('email_change', email, u.uid);
    }
    if (datos) u.metadatos = { ...u.metadatos, ...datos };
    return json(route, 200, this.usuarioJson(u));
  }

  // ── Formas de GoTrue ──
  usuarioJson(u: UsuarioSimulado): Record<string, unknown> {
    const ahora = new Date().toISOString();
    const identidades = u.anonimo
      ? []
      : [
          {
            identity_id: `identidad-${u.uid}`,
            id: u.uid,
            user_id: u.uid,
            identity_data: { email: u.email, email_verified: u.confirmado, phone_verified: false, sub: u.uid },
            provider: 'email',
            last_sign_in_at: u.creadoEn,
            created_at: u.creadoEn,
            updated_at: ahora,
            email: u.email,
          },
        ];
    return {
      id: u.uid,
      aud: 'authenticated',
      role: 'authenticated',
      email: u.email,
      phone: '',
      ...(u.confirmado && !u.anonimo ? { email_confirmed_at: u.creadoEn, confirmed_at: u.creadoEn } : {}),
      ...(!u.confirmado && !u.anonimo ? { confirmation_sent_at: ahora } : {}),
      ...(u.nuevoCorreo ? { new_email: u.nuevoCorreo, email_change_sent_at: ahora } : {}),
      app_metadata: u.anonimo ? {} : { provider: 'email', providers: ['email'] },
      user_metadata: u.metadatos,
      identities: identidades,
      is_anonymous: u.anonimo,
      created_at: u.creadoEn,
      updated_at: ahora,
    };
  }

  private crearSesion(u: UsuarioSimulado, recuperacion: boolean): SesionPersistida {
    const iat = Math.floor(Date.now() / 1000);
    const exp = iat + 6 * 3600;
    const reclamos = {
      iss: `${URL_SUPABASE}/auth/v1`,
      sub: u.uid,
      aud: 'authenticated',
      exp,
      iat,
      role: 'authenticated',
      aal: 'aal1',
      amr: [{ method: recuperacion ? 'otp' : u.anonimo ? 'anonymous' : 'password', timestamp: iat }],
      session_id: randomUUID(),
      is_anonymous: u.anonimo,
      ...(u.email ? { email: u.email } : {}),
    };
    // Firma no verificable: supabase-js solo decodifica el JWT y la base nunca lo recibe (todo está interceptado).
    const accessToken = `${b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64url(JSON.stringify(reclamos))}.${b64url('firma-sintetica')}`;
    const refreshToken = `refresh-${randomBytes(9).toString('hex')}`;
    this.sesiones.set(accessToken, { uid: u.uid, recuperacion });
    this.refrescos.set(refreshToken, { uid: u.uid, recuperacion });
    return { access_token: accessToken, token_type: 'bearer', expires_in: 6 * 3600, expires_at: exp, refresh_token: refreshToken, user: this.usuarioJson(u) };
  }

  // ── PostgREST ──
  atenderPerfiles(route: Route): Promise<void> {
    const peticion = route.request();
    if (peticion.method() === 'OPTIONS') return preflight(route);
    const url = new URL(peticion.url());
    this.rest.push(`${peticion.method()} ${url.pathname}${url.search}`);
    const uid = (url.searchParams.get('id') ?? '').replace(/^eq\./, '');
    const u = this.usuarios.get(uid);
    return json(route, 200, this.rolDisponible && u ? [{ rol: u.rol }] : []);
  }

  atenderMisReportes(route: Route): Promise<void> {
    const peticion = route.request();
    if (peticion.method() === 'OPTIONS') return preflight(route);
    const url = new URL(peticion.url());
    this.rest.push(`${peticion.method()} ${url.pathname}${url.search}`);
    const filtro = url.searchParams.get('reporte_id');
    const visibles = filtro?.startsWith('eq.') ? this.filas.filter((f) => f.reporte_id === filtro.slice(3)) : [...this.filas];
    const rango = { 'content-range': visibles.length ? `0-${visibles.length - 1}/${visibles.length}` : '*/0' };
    if (peticion.method() === 'HEAD') return route.fulfill({ status: 200, headers: { ...CORS, ...rango, 'content-type': 'application/json' }, body: '' });
    const select = url.searchParams.get('select') ?? '*';
    return json(route, 200, select === 'estado' ? visibles.map((f) => ({ estado: f.estado })) : visibles, rango);
  }

  async atenderMedicion(route: Route): Promise<void> {
    const peticion = route.request();
    if (peticion.method() === 'OPTIONS') return preflight(route);
    const cuerpo = peticion.postData() ?? '';
    this.medicion.push({ url: peticion.url(), cuerpo, cabeceras: await peticion.allHeaders() });
    let aceptados = 0;
    try {
      aceptados = (JSON.parse(cuerpo) as { p_lote?: { eventos?: unknown[] } }).p_lote?.eventos?.length ?? 0;
    } catch {
      aceptados = 0;
    }
    return json(route, 200, { aceptados, descartados: 0, motivo: null });
  }

  atenderRestoRest(route: Route): Promise<void> {
    const peticion = route.request();
    if (peticion.method() === 'OPTIONS') return preflight(route);
    const url = new URL(peticion.url());
    if (peticion.method() === 'GET' || peticion.method() === 'HEAD') {
      this.rest.push(`${peticion.method()} ${url.pathname}${url.search}`);
      return json(route, 200, [], { 'content-range': '*/0' });
    }
    this.abortadas.push(`${peticion.method()} ${url.pathname}`);
    return route.abort();
  }
}

export interface OpcionesServidorAuth {
  readonly cuentas?: readonly CuentaSimulada[];
  readonly filas?: readonly FilaMisReportes[];
  readonly exigirContrasenaActual?: boolean;
  readonly rolDisponible?: boolean;
}

/**
 * Registra el servidor simulado en la página. Las rutas genéricas van primero: Playwright prueba las rutas en orden
 * inverso al registro, de modo que `perfiles`, `v_mis_reportes`, la medición y Auth tienen prioridad, y un spec que
 * registre después las suyas (p. ej. `interceptarCaptura`) manda sobre estas. Todo patrón termina en `**`: supabase-js
 * añade `?redirect_to=` a varias rutas de Auth.
 */
export async function interceptarAuthCredenciales(page: Page, opciones: OpcionesServidorAuth = {}): Promise<ServidorAuthSimulado> {
  const servidor = new ServidorAuthSimulado();
  for (const cuenta of opciones.cuentas ?? []) servidor.agregarCuenta(cuenta);
  servidor.filas = [...(opciones.filas ?? [])];
  if (opciones.exigirContrasenaActual !== undefined) servidor.exigirContrasenaActual = opciones.exigirContrasenaActual;
  if (opciones.rolDisponible !== undefined) servidor.rolDisponible = opciones.rolDisponible;

  await page.route('**/rest/v1/**', (route) => servidor.atenderRestoRest(route));
  await page.route('**/storage/v1/**', (route) => {
    if (route.request().method() === 'OPTIONS') return preflight(route);
    servidor.abortadas.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    return route.abort();
  });
  await page.route('**/rest/v1/perfiles**', (route) => servidor.atenderPerfiles(route));
  await page.route('**/rest/v1/v_mis_reportes**', (route) => servidor.atenderMisReportes(route));
  await page.route('**/rest/v1/rpc/limites_captura**', (route) =>
    route.request().method() === 'OPTIONS' ? preflight(route) : json(route, 200, null),
  );
  await page.route('**/rest/v1/rpc/registrar_eventos_uso**', (route) => servidor.atenderMedicion(route));
  await page.route('**/auth/v1/**', (route) => servidor.atenderAuth(route));
  // Realtime nunca recibe el JWT sintético: el socket se cierra y las pantallas caen al sondeo.
  await page.routeWebSocket(/\/realtime\/v1\//, (ws) => ws.close());
  return servidor;
}

// ── Sesión en el navegador ────────────────────────────────────────────────────────────────
/**
 * Deja la sesión en `localStorage` antes de cargar la app, solo si no hay otra: un cambio de sesión durante la prueba
 * se respeta en las navegaciones de la app. Una carga nueva del documento (`goto`, `reload`) tras cerrar la sesión la
 * vuelve a sembrar.
 */
export async function inyectarSesion(page: Page, sesion: SesionPersistida): Promise<void> {
  await page.addInitScript(
    ([clave, valor]) => {
      try {
        if (!localStorage.getItem(clave)) localStorage.setItem(clave, valor);
      } catch {
        /* documento sin almacenamiento propio (about:blank entre dos cargas) */
      }
    },
    [CLAVE_SESION, JSON.stringify(sesion)] as const,
  );
}

export interface SesionLeida {
  readonly access_token: string;
  readonly refresh_token: string;
  readonly user: { readonly id: string; readonly email?: string; readonly is_anonymous?: boolean; readonly new_email?: string };
}

/** La sesión que supabase-js persistió en el navegador, o `null`. */
export async function sesionGuardada(page: Page): Promise<SesionLeida | null> {
  const crudo = await page.evaluate((clave) => localStorage.getItem(clave), CLAVE_SESION);
  return crudo ? (JSON.parse(crudo) as SesionLeida) : null;
}

// ── Cola del dispositivo ──────────────────────────────────────────────────────────────────
/**
 * Deja en `qtpillo-cola/entradas` (versión 1, clave `reporte_id`: `captura/servicios/almacen-cola.ts`) un envío
 * pendiente de `uid`, sin fotos, reciente (la purga al arrancar solo borra lo bloqueado de más de 7 días). Se llama con
 * una página ya cargada en el origen de la app; la pantalla que cuenta la cola se abre después.
 */
export async function sembrarEnvioPendiente(page: Page, uid: string): Promise<string> {
  const reporteId = randomUUID();
  await page.evaluate(
    async ([id, dueno]) => {
      const bd = await new Promise<IDBDatabase>((ok, mal) => {
        const apertura = indexedDB.open('qtpillo-cola', 1);
        apertura.onupgradeneeded = () => {
          if (!apertura.result.objectStoreNames.contains('entradas')) apertura.result.createObjectStore('entradas', { keyPath: 'reporte_id' });
        };
        apertura.onsuccess = () => ok(apertura.result);
        apertura.onerror = () => mal(apertura.error);
      });
      await new Promise<void>((ok, mal) => {
        const escritura = bd.transaction('entradas', 'readwrite');
        escritura.objectStore('entradas').put({
          reporte_id: id,
          uid: dueno,
          payload: { reporte_id: id, evidencias: [] },
          blobs: [],
          nombres_objeto: [],
          estado: 'pendiente',
          intentos: 1,
          ultimo_codigo: null,
          ultimo_tipo: null,
          ultimo_mensaje: null,
          proximo_intento_en: Date.now() + 3_600_000,
          creado_en: new Date().toISOString(),
        });
        escritura.oncomplete = () => ok();
        escritura.onerror = () => mal(escritura.error);
      });
      bd.close();
    },
    [reporteId, uid] as const,
  );
  return reporteId;
}

// ── Medición ──────────────────────────────────────────────────────────────────────────────
export interface EventoMedido {
  readonly tipo: string;
  readonly ruta: string;
}

export interface LoteMedido {
  readonly visita_id: string;
  readonly eventos: readonly EventoMedido[];
}

/** Lotes `p_lote` enviados a `rpc/registrar_eventos_uso` (los que no se pueden leer quedan fuera). */
export function lotesMedidos(servidor: ServidorAuthSimulado): LoteMedido[] {
  const lotes: LoteMedido[] = [];
  for (const envio of servidor.medicion) {
    try {
      const lote = (JSON.parse(envio.cuerpo) as { p_lote?: LoteMedido }).p_lote;
      if (lote) lotes.push(lote);
    } catch {
      /* cuerpo ilegible: lo detecta la validación de esquema del spec */
    }
  }
  return lotes;
}
