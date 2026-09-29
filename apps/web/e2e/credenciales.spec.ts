import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { Validator } from '@cfworker/json-schema';
import { expect as expectBase, test, type Locator, type Page } from '@playwright/test';

import { RUTAS_MEDIDAS } from '../src/app/compartido/medicion/medicion.logica';
import { VERSION_POLITICA_PRIVACIDAD } from '../src/app/compartido/privacidad/privacidad.logica';
import { VERSION_TERMINOS } from '../src/app/funcionalidades/legal/contenido/version-terminos';
import { API_URL, declarada, esperarReposo, leerAlmacenamiento } from './fixtures/asistente-sse';
import {
  MENSAJES_CRUDOS_AUTH,
  interceptarAuthCredenciales,
  inyectarSesion,
  lotesMedidos,
  nuevoTokenHash,
  otroCodigo,
  sembrarEnvioPendiente,
  sesionGuardada,
  type ServidorAuthSimulado,
} from './fixtures/auth-credenciales';
import { aceptarAviso, avisoSintetico, interceptarCaptura, tomarFotoYRevisar } from './fixtures/captura-sintetica';
import {
  CLAVE_SESION,
  CONFIGURADO,
  REPORTE,
  historialSintetico,
  sembrarDecisionPrivacidad,
  violacionesTresModos,
  volcarDom,
} from './fixtures/portal-ciudadano';
import { BACKOFFICE_URL, SUPERFICIE } from './fixtures/superficie';

/**
 * Cuenta con correo y contraseña (reto1-acceso-correo-contrasena, DA-76), grupo B1: Auth y PostgREST simulados por
 * `fixtures/auth-credenciales.ts`, sin inicios de sesión reales ni correos. Cubre del spec:
 * - AC-01 E1.3 y AC-17 E17.3: abrir un enlace de correo no llama a `/auth/v1/verify`; el fragmento se borra antes de
 *   pintar el formulario y el `token_hash` no queda en la URL, el historial, las peticiones ni el almacenamiento; al
 *   pulsar, un solo `verify`.
 * - AC-02 (E2.1–E2.5) `/ingresar`; AC-03 (E3.1–E3.4) puente opcional al backoffice; AC-04 (E4.1–E4.3) reemplazo de sesión.
 * - AC-05 (E5.1–E5.3) alta; AC-06 (E6.1–E6.4) conversión de la sesión anónima conservando el `uid`.
 * - AC-07 (E7.1–E7.4) `/confirmar-correo`; AC-08 (E8.1–E8.5) recuperación por código y por enlace.
 * - AC-09 (E9.1–E9.4) `/mi-cuenta`; AC-10 (E10.1–E10.4) puntos de entrada y cabecera a 320 px.
 * - AC-11 política de contraseña en el cliente; AC-12 mensajes neutros y sin texto crudo de Auth; AC-13 E13.4
 *   (`document.cookie`, almacenamiento declarado, medición `otra` sin token ni correo, sin asistente); AC-14 axe sin
 *   violaciones serias en claro, oscuro y alto contraste, foco al encabezado de cada paso y errores asociados.
 * - Toma previa de la cuenta y sesiones ajenas: al confirmar un alta, la app envía `PUT /user` con la contraseña de
 *   quien confirma como nueva y actual; la sesión abierta por `/verify` no exige la actual, así que la del primer
 *   registro queda reemplazada (`same_password` si ya era la misma). En `/confirmar-correo` la contraseña se escribe
 *   ANTES de confirmar y «Confirmar y guardar» hace `verify` y `PUT /user` en una sola acción; si no se puede guardar,
 *   el intermedio `comprobar` reintenta solo el `PUT`. Salir antes de pulsar no verifica; salir en el intermedio (aquí
 *   y en `/crear-cuenta`) cierra la sesión local; salir con la acción en curso la deja terminar y cierra solo si falla.
 *   Un `#access_token` en la URL nunca abre sesión; «Reenviar código» de la conversión repite `PUT /user`; «¿No es tu
 *   cuenta?» y el aviso de otra cuenta abierta en los enlaces y la recuperación; el enlace mágico de `/entrar` responde
 *   igual exista o no la cuenta; el cierre en todos que falla dice qué quedó abierto.
 * Proyectos: la ciudadanía en `movil`; el personal (puente, `/entrar`) en `escritorio`; las cinco pantallas, en ambos.
 */

const expect = expectBase.configure({ timeout: 15_000 });
test.describe.configure({ timeout: 120_000 });
// Cámara falsa de Chromium para el recibo de `/reportar` (las opciones del navegador solo se fijan por archivo); las
// demás pruebas no piden la cámara.
test.use({ serviceWorkers: 'block', launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });
test.skip(!CONFIGURADO, 'Falta apps/web/.env (la clave de la sesión sintética sale de PUBLIC_SUPABASE_URL)');

// ── data-testid de las pantallas (READMEs de `credenciales/`, `cuenta/` y `compartido/ui/`) ──────────
/** Raíz de cada pantalla (`pantalla-<ruta>`); en las de varios pasos lleva `data-paso`. */
const PANTALLA = {
  ingresar: 'pantalla-ingresar',
  crearCuenta: 'pantalla-crear-cuenta',
  recuperar: 'pantalla-recuperar-contrasena',
  restablecer: 'pantalla-restablecer-contrasena',
  confirmar: 'pantalla-confirmar-correo',
  miCuenta: 'pantalla-mi-cuenta',
  misReportes: 'pantalla-mis-reportes',
} as const;

/** `id` de `qx-campo-contrasena` en cada pantalla: `input-contrasena-<id>`, `btn-mostrar-contrasena-<id>`… */
const ID_CONTRASENA = {
  ingresar: 'ingresar',
  crearCuenta: 'crear-cuenta',
  /** Paso «Crea tu contraseña» de `/crear-cuenta` (conversión reanudada). */
  fijarCuenta: 'fijar-cuenta',
  recuperar: 'recuperar',
  /** `qx-form-contrasena-nueva` de `/restablecer-contrasena` y `/confirmar-correo` (`email_change`, `invite`). */
  enlace: 'enlace',
  /** Contraseña de la cuenta al confirmar el alta en `/confirmar-correo` (paso `enlace` y el intermedio `comprobar`). */
  comprobar: 'comprobar',
} as const;

const TID = {
  inputCorreoCrearCuenta: 'input-correo-crear-cuenta',
  /** `qx-form-codigo` en el paso de código de `/crear-cuenta` y en ACC-CONFIRMAR de `/ingresar`. */
  formCodigo: 'form-codigo-cuenta',
  inputCodigo: 'input-codigo-cuenta',
  btnVerificarCodigo: 'btn-verificar-codigo',
  /** Guardar la contraseña en el paso «Crea tu contraseña» de `/crear-cuenta`. */
  btnGuardarContrasenaCuenta: 'btn-guardar-contrasena',
  /** «Reenviar código» tras ACC-CONFIRMAR en `/ingresar`. */
  btnReenviarConfirmacion: 'btn-reenviar-confirmacion',
  /** «Continuar» del paso `listo` de `/crear-cuenta`. */
  btnContinuarCuenta: 'btn-continuar-cuenta',
  /** Paso `comprobar` de `/confirmar-correo` (tipo `email`): la contraseña que eligió quien confirma. */
  inputContrasenaComprobar: 'input-contrasena-comprobar',
  /** «Cerrar sesión» de `/mi-cuenta`. */
  btnCerrarSesion: 'btn-cerrar-sesion-cuenta',
} as const;

/** Hueco reservado de «Ingresar»/«Mi cuenta» en la cabecera mientras llega su `@defer (on idle)`. */
const SELECTOR_RESERVA_CUENTA = 'header [data-testid="reserva-cuenta"]';

// ── Datos sintéticos ──────────────────────────────────────────────────────────────────────
const CIUDADANA = SUPERFICIE !== 'backoffice';
const CORREO = 'persona.credenciales@example.com';
const CORREO_ALTA = 'persona.alta@example.com';
const CORREO_CONVERSION = 'persona.conversion@example.com';
const CORREO_OTRA = 'otra.cuenta@example.com';
const CORREO_VALIDADOR = 'validador.credenciales@example.com';
const CONTRASENA = 'Brisa-Andina-2026';
const CONTRASENA_NUEVA = 'Cumbre-Nevada-2027';
/** 60 caracteres y 72 bytes UTF-8 (las tildes y las eñes ocupan 2): el máximo que Auth admite. */
const CONTRASENA_72_BYTES = 'Montaña-Ñandú-Piñón-Añejo-Cigüeña-Pingüino-Bogotá-Búho-Río-7';
const RUTAS_CREDENCIALES = ['/ingresar', '/crear-cuenta', '/recuperar-contrasena', '/restablecer-contrasena', '/confirmar-correo'] as const;
/** Medición permitida con la política vigente (la forma exacta que escribe `serializar`). */
const DECISION_MEDICION_VIGENTE = JSON.stringify({
  esquema: 1,
  version_politica: VERSION_POLITICA_PRIVACIDAD,
  decidido_en: '2026-09-29T00:00:00.000Z',
  medicion: true,
});
const ESQUEMA_EVENTOS = JSON.parse(
  readFileSync(resolve(process.cwd(), '..', '..', 'packages/contracts/schemas/eventos_uso.v1.json'), 'utf8'),
) as object;
const validadorEventos = new Validator(ESQUEMA_EVENTOS, '2020-12', false);

// ── Utilidades ────────────────────────────────────────────────────────────────────────────
const campoContrasena = (page: Page, id: string) => page.getByTestId(`input-contrasena-${id}`);
const origenDe = (page: Page) => new URL(page.url()).origin;
const escapar = (texto: string) => texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Elemento con `data-paso` de la pantalla (la raíz o un descendiente). */
function paso(page: Page, pantalla: string): Locator {
  return page.locator(`[data-testid="${pantalla}"][data-paso], [data-testid="${pantalla}"] [data-paso]`).first();
}

async function entrarCon(page: Page, correo: string, clave: string, ruta = '/ingresar'): Promise<void> {
  await page.goto(ruta);
  await page.getByTestId('input-correo-ingresar').fill(correo);
  await campoContrasena(page, ID_CONTRASENA.ingresar).fill(clave);
  await page.getByTestId('btn-ingresar').click();
}

async function llenarAlta(page: Page, correo: string, clave: string, marcar = true): Promise<void> {
  await page.getByTestId(TID.inputCorreoCrearCuenta).fill(correo);
  await campoContrasena(page, ID_CONTRASENA.crearCuenta).fill(clave);
  await page.getByTestId('chk-autorizacion').setChecked(marcar);
  await page.getByTestId('btn-crear-cuenta').click();
}

async function pedirRecuperacion(page: Page, correo: string): Promise<void> {
  await page.getByTestId('input-correo-recuperar').fill(correo);
  await page.getByTestId('btn-enviar-recuperacion').click();
  await expect(page.getByTestId('aviso-recuperacion-neutro')).toBeVisible();
}

/** Texto de los mensajes crudos de GoTrue que aparecen en el DOM (texto y atributos): debe ser `[]` (AC-12). */
async function textoCrudoVisible(page: Page): Promise<string[]> {
  const dom = await volcarDom(page);
  return MENSAJES_CRUDOS_AUTH.filter((mensaje) => dom.includes(mensaje));
}

/** Texto del encabezado enfocado si el foco está en un `<h2 tabindex="-1">` (foco al cambiar de paso, AC-14). */
async function focoEnEncabezado(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const el = document.activeElement;
    return el instanceof HTMLHeadingElement && el.tagName === 'H2' && el.getAttribute('tabindex') === '-1' ? (el.textContent ?? '').trim() : null;
  });
}

/** `aria-invalid` del campo y el texto de lo que referencia su `aria-describedby` (errores asociados, AC-14). */
async function errorDelCampo(campo: Locator): Promise<{ invalido: string | null; descripcion: string }> {
  return campo.evaluate((el) => ({
    invalido: el.getAttribute('aria-invalid'),
    descripcion: (el.getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' '),
  }));
}

/** true si el elemento está en una región viva (`aria-live`, `status` o `alert`), él mismo o un ancestro. */
async function anunciado(elemento: Locator): Promise<boolean> {
  return elemento.evaluate((el) => Boolean(el.closest('[aria-live], [role="status"], [role="alert"]')));
}

/** Lado menor de la caja: objetivo táctil de 44 px (AC-14). */
async function ladoMenor(elemento: Locator): Promise<number> {
  const caja = await elemento.boundingBox();
  return Math.min(caja?.width ?? 0, caja?.height ?? 0);
}

/** Pulsación con Bloq Mayús activo o no: `getModifierState('CapsLock')` no se puede simular con el teclado de CDP. */
async function pulsarConBloqMayus(campo: Locator, activo: boolean): Promise<void> {
  await campo.focus();
  await campo.evaluate((el, encendido) => {
    for (const tipo of ['keydown', 'keyup'] as const) {
      el.dispatchEvent(new KeyboardEvent(tipo, { key: encendido ? 'A' : 'a', code: 'KeyA', bubbles: true, cancelable: true, modifierCapsLock: encendido }));
    }
  }, activo);
}

/** Pegar desde un gestor de contraseñas: true si nadie cancela el evento (WCAG 3.3.8). */
async function pegarPermitido(campo: Locator): Promise<boolean> {
  return campo.evaluate((el) => {
    const datos = new DataTransfer();
    datos.setData('text/plain', 'Pegada-Desde-Gestor-1');
    return el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: datos, bubbles: true, cancelable: true }));
  });
}

interface FotoPaso {
  readonly paso: string | null;
  readonly testids: readonly string[];
  readonly aviso: string;
  readonly texto: string;
}

/**
 * Lo que la persona ve en un paso: `data-paso`, los `data-testid` visibles y los textos (con los números
 * normalizados, porque la cuenta regresiva de «Reenviar» cambia cada segundo). Dos escenarios son indistinguibles si
 * sus fotos son iguales (AC-12).
 */
async function fotoDelPaso(page: Page, pantalla: string, aviso: string): Promise<FotoPaso> {
  return page.evaluate(
    ([idPantalla, idAviso]) => {
      const normalizar = (texto: string) => texto.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
      const raiz = document.querySelector<HTMLElement>(`[data-testid="${idPantalla}"]`);
      const visibles = Array.from(raiz?.querySelectorAll<HTMLElement>('[data-testid]') ?? [])
        .filter((el) => el.checkVisibility())
        .map((el) => el.dataset['testid'] ?? '');
      const conPaso = raiz?.hasAttribute('data-paso') ? raiz : raiz?.querySelector('[data-paso]');
      return {
        paso: conPaso?.getAttribute('data-paso') ?? null,
        testids: [...new Set(visibles)].sort(),
        aviso: normalizar(document.querySelector<HTMLElement>(`[data-testid="${idAviso}"]`)?.innerText ?? ''),
        texto: normalizar(raiz?.innerText ?? ''),
      };
    },
    [pantalla, aviso] as const,
  );
}

/**
 * Avisos y errores de consola. Angular avisa NG0953 si un componente emite un output ya destruido: delata que el
 * cambio de sesión retiró el formulario antes de que la pantalla reaccionara y la navegación o el aviso se perdieron.
 */
function vigilarConsola(page: Page): string[] {
  const avisos: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'warning' || m.type() === 'error') avisos.push(m.text());
  });
  return avisos;
}

const emisionesDestruidas = (avisos: readonly string[]) => avisos.filter((a) => /destroyed|destruid|NG0953/i.test(a));

interface PeticionVista {
  readonly url: string;
  readonly metodo: string;
  readonly cuerpo: string;
  readonly referer: string;
  readonly navegacion: boolean;
}

/** Toda petición de la página (para buscar el `token_hash` fuera del `verify`). */
function vigilarPeticiones(page: Page): PeticionVista[] {
  const vistas: PeticionVista[] = [];
  page.on('request', (r) =>
    vistas.push({ url: r.url(), metodo: r.method(), cuerpo: r.postData() ?? '', referer: r.headers()['referer'] ?? '', navegacion: r.isNavigationRequest() }),
  );
  return vistas;
}

/**
 * Registra, desde antes de que arranque la app, cada escritura del historial y el `location.hash` del momento en que el
 * botón del enlace entra en el DOM (un `MutationObserver` corre antes de que el navegador pinte).
 */
async function vigilarFragmento(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __qxHistorial: { metodo: string; url: string }[]; __qxHashAlPintar: string | null };
    w.__qxHistorial = [];
    w.__qxHashAlPintar = null;
    for (const metodo of ['pushState', 'replaceState'] as const) {
      const original = history[metodo].bind(history);
      history[metodo] = (estado: unknown, titulo: string, url?: string | URL | null) => {
        w.__qxHistorial.push({ metodo, url: String(url ?? '') });
        return original(estado, titulo, url);
      };
    }
    const observador = new MutationObserver(() => {
      if (w.__qxHashAlPintar === null && document.querySelector('[data-testid="btn-continuar-enlace"]')) {
        w.__qxHashAlPintar = location.hash;
        observador.disconnect();
      }
    });
    observador.observe(document, { childList: true, subtree: true });
  });
}

async function fragmentoVigilado(page: Page): Promise<{ historial: { metodo: string; url: string }[]; hashAlPintar: string | null }> {
  return page.evaluate(() => {
    const w = window as unknown as { __qxHistorial: { metodo: string; url: string }[]; __qxHashAlPintar: string | null };
    return { historial: w.__qxHistorial, hashAlPintar: w.__qxHashAlPintar };
  });
}

/** El token no está en ninguna petición salvo en el cuerpo del `POST /auth/v1/verify`, ni en `Referer`. */
function fugasDelToken(vistas: readonly PeticionVista[], token: string): string[] {
  return vistas
    .filter((v) => {
      const esVerify = v.metodo === 'POST' && /\/auth\/v1\/verify(\?|$)/.test(v.url);
      return (!v.navegacion && v.url.includes(token)) || (!esVerify && v.cuerpo.includes(token)) || v.referer.includes(token);
    })
    .map((v) => `${v.metodo} ${new URL(v.url).pathname}`);
}

/**
 * Llega al destino: automáticamente o por el enlace o el botón de continuar que ofrezca el aviso de éxito (el diseño
 * pide «destino por rol»; si la pantalla espera a la persona, la prueba sigue por ahí).
 */
async function llegaA(page: Page, ruta: string): Promise<void> {
  const destino = new RegExp(`${escapar(ruta)}$`);
  try {
    await expect(page).toHaveURL(destino, { timeout: 5_000 });
  } catch {
    await page.locator(`main a[href="${ruta}"]`).or(page.locator('main').getByRole('button', { name: /continuar|ir a/i })).first().click();
    await expect(page).toHaveURL(destino);
  }
}

/** Retiene los `@defer (on idle)` hasta `liberarReposo`: permite medir la cabecera con los huecos reservados. */
async function retenerReposo(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __qxLiberarReposo: () => void };
    const original = window.requestIdleCallback?.bind(window);
    const pendientes = new Map<number, () => void>();
    let liberado = false;
    let siguiente = 1_000_000;
    const ejecutar = (llamada: IdleRequestCallback, opciones?: IdleRequestOptions) =>
      original ? original(llamada, opciones) : window.setTimeout(() => llamada({ didTimeout: false, timeRemaining: () => 50 }), 1);
    w.__qxLiberarReposo = () => {
      liberado = true;
      for (const pendiente of pendientes.values()) pendiente();
      pendientes.clear();
    };
    window.requestIdleCallback = (llamada: IdleRequestCallback, opciones?: IdleRequestOptions) => {
      if (liberado) return ejecutar(llamada, opciones);
      const id = siguiente++;
      pendientes.set(id, () => ejecutar(llamada, opciones));
      return id;
    };
  });
}

async function liberarReposo(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __qxLiberarReposo: () => void }).__qxLiberarReposo());
}

/** Caja de un elemento redondeada a medio píxel (`[izquierda, arriba, ancho, alto]`), o `null` si no existe. */
async function cajaDe(page: Page, selector: string): Promise<number[] | null> {
  return page.evaluate((sel) => {
    const r = document.querySelector(sel)?.getBoundingClientRect();
    return r ? [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 2) / 2) : null;
  }, selector);
}

/** Cajas de la cabecera y de la marca: no deben moverse cuando el botón diferido ocupa su hueco. */
async function cajasCabecera(page: Page): Promise<Record<string, number[] | null>> {
  return { cabecera: await cajaDe(page, 'header.cabecera'), marca: await cajaDe(page, '[data-testid="marca"]') };
}

/** Suma de los desplazamientos de diseño atribuidos a nodos de la cabecera desde este momento. */
async function empezarAMedirSaltos(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __qxSaltoCabecera: number };
    w.__qxSaltoCabecera = 0;
    new PerformanceObserver((lista) => {
      for (const entrada of lista.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean; sources?: { node?: Node | null }[] })[]) {
        if (entrada.hadRecentInput) continue;
        if ((entrada.sources ?? []).some((s) => s.node instanceof Element && s.node.closest('header'))) w.__qxSaltoCabecera += entrada.value;
      }
    }).observe({ type: 'layout-shift' });
  });
}

async function saltoCabecera(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __qxSaltoCabecera: number }).__qxSaltoCabecera);
}

async function anchoDelDocumento(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth);
}

/** La página pasa a segundo plano: el recolector de la medición vacía su cola. */
async function ocultarPagina(page: Page): Promise<void> {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

async function mostrarPagina(page: Page): Promise<void> {
  await page.evaluate(() => {
    delete (document as unknown as Record<string, unknown>)['visibilityState'];
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

/** Claves de `localStorage`/`sessionStorage` y bases de IndexedDB que no están en el registro declarado (AC-13). */
async function almacenamientoNoDeclarado(page: Page): Promise<string[]> {
  const almacen = await leerAlmacenamiento(page);
  return [
    ...almacen.localStorage.filter((e) => !declarada('localStorage', e.clave)).map((e) => `localStorage ${e.clave}`),
    ...almacen.sessionStorage.filter((e) => !declarada('sessionStorage', e.clave)).map((e) => `sessionStorage ${e.clave}`),
    ...almacen.indexedDB.filter((b) => !declarada('indexedDB', b.nombre)).map((b) => `indexedDB ${b.nombre}`),
  ];
}

async function almacenamientoContiene(page: Page, texto: string): Promise<boolean> {
  return JSON.stringify(await leerAlmacenamiento(page)).includes(texto);
}

const recuperacionCon = (hash: string, tipo = 'recovery') => `/restablecer-contrasena#token_hash=${hash}&type=${tipo}`;
const confirmacionCon = (hash: string, tipo: string) => `/confirmar-correo#token_hash=${hash}&type=${tipo}`;

/** Abre el enlace de confirmación del alta, escribe la contraseña de la cuenta y pulsa «Confirmar y guardar». */
async function confirmarYGuardar(page: Page, tokenHash: string, clave: string): Promise<void> {
  await page.goto(confirmacionCon(tokenHash, 'email'));
  await campoContrasena(page, ID_CONTRASENA.comprobar).fill(clave);
  await page.getByTestId('btn-continuar-enlace').click();
}

/** Escrituras en Auth de una confirmación, en orden: `POST /verify`, `PUT /user` y `POST /logout?scope=…`. */
function escriturasAuth(servidor: ServidorAuthSimulado): string[] {
  return servidor.peticiones
    .filter((p) => (p.metodo === 'POST' && (p.ruta === '/verify' || p.ruta === '/logout')) || (p.metodo === 'PUT' && p.ruta === '/user'))
    .map((p) => `${p.metodo} ${p.ruta}${p.ruta === '/logout' ? `?scope=${p.consulta['scope'] ?? 'global'}` : ''}`);
}

/**
 * Carga el documento de nuevo aunque la URL solo cambie en el fragmento: `page.goto` a la misma ruta con otro `#…`
 * es una navegación dentro del documento y la pantalla no volvería a leer el enlace.
 */
async function abrirDeNuevo(page: Page, ruta: string): Promise<void> {
  await page.goto('about:blank');
  await page.goto(ruta);
}

/**
 * Deja la sesión del servidor simulado en el navegador (si se pide) y la decisión «Solo lo necesario», que vale con
 * cualquier versión de la política: la franja de privacidad no se interpone en los formularios.
 */
async function prepararCiudadano(page: Page, servidor: ServidorAuthSimulado, sesionUid?: string): Promise<void> {
  if (sesionUid) await inyectarSesion(page, servidor.sesionPersistida(sesionUid));
  await sembrarDecisionPrivacidad(page);
}

// ══ /ingresar: ciudadanía ═════════════════════════════════════════════════════════════════
test.describe('B1 /ingresar: entrar con correo y contraseña (AC-02, AC-04, AC-11, AC-12, AC-14)', () => {
  test.skip(() => !CIUDADANA, 'La superficie backoffice no tiene /ingresar');
  test.skip(({ isMobile }) => !isMobile, 'La entrada ciudadana se prueba en el proyecto móvil (PWA)');

  test('AC-02 E2.1, AC-03 E3.2: ciudadano confirmado → /mis-reportes; abrir no llama a Auth; un POST /token sin CAPTCHA; sin tarjeta ni botón del backoffice; axe tres modos', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA }] });
    await prepararCiudadano(page, servidor);
    await page.goto('/ingresar');
    await expect(page.getByTestId(PANTALLA.ingresar)).toBeVisible();
    await expect(page.getByTestId('form-ingresar')).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(servidor.escrituras(), 'abrir /ingresar no llama a Auth').toEqual([]);
    expect(await sesionGuardada(page)).toBeNull();
    await expect(page.getByTestId('input-correo-ingresar')).toHaveAttribute('autocomplete', /^(username|email)$/);
    await expect(campoContrasena(page, ID_CONTRASENA.ingresar)).toHaveAttribute('autocomplete', 'current-password');
    await expect(campoContrasena(page, ID_CONTRASENA.ingresar)).toHaveAttribute('type', 'password');
    await expect(page.getByTestId('lnk-recuperar')).toHaveAttribute('href', /^\/recuperar-contrasena/);
    await expect(page.getByTestId('lnk-crear-cuenta')).toHaveAttribute('href', /^\/crear-cuenta/);
    expect(await violacionesTresModos(page)).toEqual([]);

    await page.getByTestId('input-correo-ingresar').fill(CORREO);
    await campoContrasena(page, ID_CONTRASENA.ingresar).fill(CONTRASENA);
    await page.getByTestId('btn-ingresar').click();
    await expect(page).toHaveURL(/\/mis-reportes$/);

    const entradas = servidor.llamadas('/token').filter((p) => p.consulta['grant_type'] === 'password');
    expect(entradas).toHaveLength(1);
    expect(entradas[0]?.cuerpo?.['email']).toBe(CORREO);
    expect(entradas[0]?.cuerpo?.['password'] === CONTRASENA, 'la contraseña viaja tal cual la escribió la persona').toBe(true);
    expect((entradas[0]?.cuerpo?.['gotrue_meta_security'] as { captcha_token?: string } | undefined)?.captcha_token, 'sin CAPTCHA activo no viaja token').toBeUndefined();
    expect(servidor.altasAnonimas(), 'entrar no crea una sesión anónima').toEqual([]);
    const sesion = await sesionGuardada(page);
    expect(sesion?.user.id).toBe(servidor.porCorreo(CORREO)?.uid);
    expect(sesion?.user.is_anonymous).toBe(false);
    await expect(page.getByTestId('tarjeta-puente')).toHaveCount(0);
    await expect(page.getByTestId('btn-ir-backoffice')).toHaveCount(0);
    expect(await page.evaluate(() => document.cookie)).toBe('');
  });

  test('AC-02 E2.1: un `volver` interno se respeta', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA }] });
    await prepararCiudadano(page, servidor);
    await entrarCon(page, CORREO, CONTRASENA, `/ingresar?volver=${encodeURIComponent('/infracciones/pico-y-placa')}`);
    await expect(page).toHaveURL(/\/infracciones\/pico-y-placa$/);
  });

  for (const volver of ['//evil.com', 'https://x.example', '/entrar', '/ingresar', '/crear-cuenta']) {
    test(`AC-02 E2.4: volver=${volver} → destino por defecto /mis-reportes`, async ({ page, baseURL }) => {
      const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA }] });
      await prepararCiudadano(page, servidor);
      await entrarCon(page, CORREO, CONTRASENA, `/ingresar?volver=${encodeURIComponent(volver)}`);
      await expect(page).toHaveURL(/\/mis-reportes$/);
      expect(new URL(page.url()).host, 'no sale del origen de la app').toBe(new URL(baseURL ?? page.url()).host);
    });
  }

  test('AC-02 E2.2, AC-12: contraseña errónea, correo inexistente, cuenta sin contraseña y baneada → el mismo ACC-CREDENCIALES con «¿Olvidaste tu contraseña?»; sin sesión ni texto crudo', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, {
      cuentas: [
        { email: CORREO, password: CONTRASENA },
        { email: 'sin.contrasena@example.com', password: null },
        { email: 'baneada@example.com', password: CONTRASENA, baneada: true },
      ],
    });
    await prepararCiudadano(page, servidor);
    const intentos: readonly (readonly [string, string])[] = [
      [CORREO, 'Clave-Equivocada-99'],
      ['nadie.registrado@example.com', CONTRASENA],
      ['sin.contrasena@example.com', CONTRASENA],
      ['baneada@example.com', CONTRASENA],
    ];
    const textos: string[] = [];
    for (const [correo, clave] of intentos) {
      await entrarCon(page, correo, clave);
      const error = page.getByTestId('error-ingresar');
      await expect(error, correo).toContainText('ACC-CREDENCIALES');
      expect(await anunciado(error), 'el error se anuncia').toBe(true);
      textos.push((await error.innerText()).trim());
      await expect(page.getByTestId('lnk-recuperar')).toBeVisible();
      await expect(page.getByTestId('lnk-recuperar')).toHaveAttribute('href', /^\/recuperar-contrasena/);
      await expect(page.getByTestId('lnk-recuperar')).toContainText('¿Olvidaste tu contraseña?');
      expect(await textoCrudoVisible(page), correo).toEqual([]);
    }
    expect(new Set(textos).size, 'el mismo mensaje en los cuatro casos').toBe(1);
    expect(servidor.llamadas('/token')).toHaveLength(4);
    expect(await sesionGuardada(page)).toBeNull();
  });

  test('AC-02 E2.3: correo sin confirmar → ACC-CONFIRMAR, reenvío neutro y código `email`; al verificar, sesión y destino', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA, confirmada: false }] });
    await prepararCiudadano(page, servidor);
    await entrarCon(page, CORREO, CONTRASENA);
    await expect(page.getByTestId('error-ingresar')).toContainText('ACC-CONFIRMAR');
    // El reenvío puede salir solo o a pedido: en ambos casos, un único POST /resend del alta.
    const automatico = await expect
      .poll(() => servidor.llamadas('/resend').length, { timeout: 2_000 })
      .toBeGreaterThan(0)
      .then(
        () => true,
        () => false,
      );
    if (!automatico) await page.getByTestId(TID.btnReenviarConfirmacion).click();
    await expect.poll(() => servidor.llamadas('/resend').length).toBe(1);
    const reenvio = servidor.llamadas('/resend')[0];
    expect(reenvio?.cuerpo).toMatchObject({ email: CORREO, type: 'signup' });
    expect(reenvio?.consulta['redirect_to']).toBe(origenDe(page));
    const formulario = page.getByTestId(TID.formCodigo);
    await expect(formulario).toBeVisible();
    await expect(formulario).toHaveAttribute('data-tipo', 'email');
    expect(await textoCrudoVisible(page)).toEqual([]);

    // AC-07 E7.3: un código no numérico no llega a Auth.
    await page.getByTestId(TID.inputCodigo).fill('12ab');
    await page.getByTestId(TID.btnVerificarCodigo).click();
    await expect(page.getByTestId(PANTALLA.ingresar)).toContainText('ACC-CODIGO-FORMATO');
    expect(servidor.llamadas('/verify')).toEqual([]);

    const codigo = servidor.ultimaEmision('signup', CORREO)?.codigo ?? '';
    await page.getByTestId(TID.inputCodigo).fill(codigo);
    await page.getByTestId(TID.btnVerificarCodigo).click();
    await expect(page).toHaveURL(/\/mis-reportes$/);
    expect(servidor.llamadas('/verify')).toHaveLength(1);
    expect(servidor.llamadas('/verify')[0]?.cuerpo).toMatchObject({ email: CORREO, token: codigo, type: 'email' });
    expect((await sesionGuardada(page))?.user.id).toBe(servidor.porCorreo(CORREO)?.uid);
  });

  test('AC-02 E2.5, AC-12: `weak_password` al entrar → la sesión se crea y se sugiere, sin bloquear, cambiarla en Mi cuenta', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA, debil: ['pwned'] }] });
    await prepararCiudadano(page, servidor);
    await entrarCon(page, CORREO, CONTRASENA);
    const aviso = page.getByTestId('aviso-contrasena-debil');
    await expect(aviso).toBeVisible();
    await expect(aviso.locator('a[href^="/mi-cuenta"]')).not.toHaveCount(0);
    expect((await sesionGuardada(page))?.user.id).toBe(servidor.porCorreo(CORREO)?.uid);
    expect(await textoCrudoVisible(page)).toEqual([]);
    await llegaA(page, '/mis-reportes');
  });

  test('AC-04 E4.1: sesión anónima con 3 reportes y 1 envío pendiente → aviso con los conteos, «Entrar» deshabilitado hasta marcar la casilla y «Crear cuenta con estos reportes»; axe tres modos', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA }], filas: historialSintetico().slice(0, 3) });
    const anonimo = servidor.agregarAnonimo();
    await prepararCiudadano(page, servidor, anonimo);
    await page.goto('/verificar');
    await sembrarEnvioPendiente(page, anonimo);
    await page.goto('/ingresar');

    const aviso = page.getByTestId('aviso-reemplazo-sesion');
    await expect(aviso).toBeVisible();
    await expect(aviso).toContainText(/\b3\b/);
    await expect(aviso).toContainText(/\b1\b/);
    const casilla = page.getByTestId('chk-reemplazar-sesion');
    await expect(casilla).not.toBeChecked();
    await expect(page.getByRole('link', { name: /crear cuenta con estos reportes/i })).toHaveAttribute('href', /^\/crear-cuenta/);
    await page.getByTestId('input-correo-ingresar').fill(CORREO);
    await campoContrasena(page, ID_CONTRASENA.ingresar).fill(CONTRASENA);
    await expect(page.getByTestId('btn-ingresar')).toBeDisabled();
    expect(await violacionesTresModos(page)).toEqual([]);

    await casilla.check();
    await expect(page.getByTestId('btn-ingresar')).toBeEnabled();
    await page.getByTestId('btn-ingresar').click();
    await expect(page).toHaveURL(/\/mis-reportes$/);
    expect((await sesionGuardada(page))?.user.id).toBe(servidor.porCorreo(CORREO)?.uid);
  });

  test('AC-04 E4.2: con otra cuenta abierta → aviso informativo sin casilla; «Entrar» sigue habilitado', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, {
      cuentas: [
        { email: CORREO, password: CONTRASENA },
        { email: CORREO_OTRA, password: CONTRASENA_NUEVA },
      ],
    });
    await prepararCiudadano(page, servidor, servidor.porCorreo(CORREO_OTRA)?.uid);
    await page.goto('/ingresar');
    await expect(page.getByTestId('aviso-ya-dentro').or(page.getByTestId('aviso-reemplazo-sesion')).first()).toBeVisible();
    await expect(page.getByTestId('chk-reemplazar-sesion')).toHaveCount(0);
    await page.getByTestId('input-correo-ingresar').fill(CORREO);
    await campoContrasena(page, ID_CONTRASENA.ingresar).fill(CONTRASENA);
    await expect(page.getByTestId('btn-ingresar')).toBeEnabled();
    await page.getByTestId('btn-ingresar').click();
    await expect.poll(async () => (await sesionGuardada(page))?.user.id).toBe(servidor.porCorreo(CORREO)?.uid);
  });

  test('AC-11 E11.3, AC-14: mostrar/ocultar con aria-pressed, Bloq Mayús anunciado, pegar permitido y objetivos de 44 px', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page);
    await prepararCiudadano(page, servidor);
    await page.goto('/ingresar');
    const campo = campoContrasena(page, ID_CONTRASENA.ingresar);
    const mostrar = page.getByTestId(`btn-mostrar-contrasena-${ID_CONTRASENA.ingresar}`);
    await campo.fill('Algo-De-Prueba-1');
    await expect(mostrar).toHaveAttribute('aria-pressed', 'false');
    await expect(mostrar).toHaveAccessibleName(/contraseña/i);
    await mostrar.click();
    await expect(mostrar).toHaveAttribute('aria-pressed', 'true');
    await expect(campo).toHaveAttribute('type', 'text');
    await mostrar.click();
    await expect(mostrar).toHaveAttribute('aria-pressed', 'false');
    await expect(campo).toHaveAttribute('type', 'password');

    const bloqMayus = page.getByTestId(`aviso-bloq-mayus-${ID_CONTRASENA.ingresar}`);
    await pulsarConBloqMayus(campo, true);
    await expect(bloqMayus).toContainText(/bloq may[úu]s/i);
    expect(await anunciado(bloqMayus), 'Bloq Mayús en una región viva').toBe(true);
    await pulsarConBloqMayus(campo, false);
    await expect(bloqMayus.filter({ hasText: /bloq may[úu]s/i })).toHaveCount(0);

    expect(await pegarPermitido(campo), 'pegar desde un gestor de contraseñas está permitido').toBe(true);
    for (const control of [page.getByTestId('btn-ingresar'), mostrar]) {
      expect(await ladoMenor(control), 'objetivo táctil').toBeGreaterThanOrEqual(43.5);
    }
    expect(servidor.escrituras()).toEqual([]);
  });
});

// ══ /ingresar: personal ═══════════════════════════════════════════════════════════════════
test.describe('B1 /ingresar del personal: puente opcional al backoffice (AC-03)', () => {
  test.skip(() => !CIUDADANA, 'La superficie backoffice no tiene /ingresar');
  test.skip(({ isMobile }) => isMobile, 'El personal se prueba en escritorio');

  test('AC-03 E3.1: validador → «Tu cuenta tiene acceso al backoffice» con «Ir al backoffice» y «Seguir en el portal»; nunca redirige solo; seguir → /mis-reportes; axe tres modos', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO_VALIDADOR, password: CONTRASENA, rol: 'validador' }] });
    await prepararCiudadano(page, servidor);
    await entrarCon(page, CORREO_VALIDADOR, CONTRASENA);
    const tarjeta = page.getByTestId('tarjeta-puente');
    await expect(tarjeta).toBeVisible();
    await expect(tarjeta).toContainText('Tu cuenta tiene acceso al backoffice');
    await expect(tarjeta.getByTestId('btn-ir-backoffice')).toBeVisible();
    await expect(tarjeta.getByTestId('btn-ir-backoffice')).toHaveAccessibleName(/Ir al backoffice/);
    await expect(tarjeta.getByTestId('btn-seguir-portal')).toContainText('Seguir en el portal');
    await page.waitForTimeout(1_500);
    await expect(page, 'la tarjeta no redirige sola').toHaveURL(/\/ingresar(\?|$)/);
    expect(await violacionesTresModos(page)).toEqual([]);

    await tarjeta.getByTestId('btn-seguir-portal').click();
    await expect(page).toHaveURL(/\/mis-reportes$/);
    expect((await sesionGuardada(page))?.user.id).toBe(servidor.porCorreo(CORREO_VALIDADOR)?.uid);
  });

  test('AC-03 E3.1: «Ir al backoffice» abre el backoffice en la misma pestaña (con PUBLIC_BACKOFFICE_URL, su /entrar con el traspaso)', async ({ page, context, baseURL }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO_VALIDADOR, password: CONTRASENA, rol: 'validador' }] });
    await prepararCiudadano(page, servidor);
    await entrarCon(page, CORREO_VALIDADOR, CONTRASENA);
    const boton = page.getByTestId('tarjeta-puente').getByTestId('btn-ir-backoffice');
    await expect(boton).toBeVisible();
    const origenApp = new URL(baseURL ?? page.url()).origin;
    const externo = BACKOFFICE_URL !== '' && new URL(BACKOFFICE_URL).origin !== origenApp;
    if (externo) {
      await page.route(`${BACKOFFICE_URL}/**`, (route) =>
        route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>Backoffice sintético</title>' }),
      );
      await expect(boton).toHaveAttribute('data-externo', 'true');
      await boton.click();
      await page.waitForURL((url) => url.origin === new URL(BACKOFFICE_URL).origin);
      const destino = new URL(page.url());
      expect(destino.pathname).toBe('/entrar');
      expect(destino.searchParams.get('volver')).toBe('/backoffice');
      expect(new URLSearchParams(destino.hash.slice(1)).get('type')).toBe('traspaso');
    } else {
      if (BACKOFFICE_URL === '') await expect(boton).toHaveAttribute('data-externo', 'false');
      await boton.click();
      await expect(page).toHaveURL(/\/backoffice$/, { timeout: 30_000 });
    }
    expect(context.pages(), 'misma pestaña').toHaveLength(1);
    expect(servidor.cierres(), 'el portal no revoca la sesión que traspasa').toEqual([]);
  });

  test('AC-03 E3.3: /ingresar enlaza «¿Eres del equipo de validación? Entra directo al backoffice»', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page);
    await prepararCiudadano(page, servidor);
    await page.goto('/ingresar');
    const enlace = page.getByTestId('lnk-entrar-personal');
    await expect(enlace).toBeVisible();
    await expect(page.getByTestId(PANTALLA.ingresar)).toContainText('¿Eres del equipo de validación?');
    await expect(enlace).toContainText('Entra directo al backoffice');
    const href = (await enlace.getAttribute('href')) ?? '';
    expect(href).toMatch(/\/entrar(\?|$)/);
    if (BACKOFFICE_URL !== '') expect(href.startsWith(`${BACKOFFICE_URL}/entrar`), 'con PUBLIC_BACKOFFICE_URL sale a su /entrar').toBe(true);
    expect(servidor.escrituras()).toEqual([]);
  });

  test('AC-03 E3.4: rol nulo tras los reintentos → navega como ciudadano sin tarjeta; cuando llega el rol, la cabecera muestra «Ir al backoffice»', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, {
      cuentas: [{ email: CORREO_VALIDADOR, password: CONTRASENA, rol: 'validador' }],
      rolDisponible: false,
    });
    await prepararCiudadano(page, servidor);
    await entrarCon(page, CORREO_VALIDADOR, CONTRASENA);
    await expect(page).toHaveURL(/\/mis-reportes$/);
    await expect(page.getByTestId('tarjeta-puente')).toHaveCount(0);
    await expect(page.locator('header').getByTestId('btn-ir-backoffice')).toHaveCount(0);

    servidor.rolDisponible = true;
    await page.reload();
    await expect(page.locator('header').getByTestId('btn-ir-backoffice')).toBeVisible();
  });
});

// ══ /crear-cuenta ═════════════════════════════════════════════════════════════════════════
test.describe('B1 /crear-cuenta: alta y conversión de la sesión anónima (AC-05, AC-06, AC-11, AC-12, AC-14)', () => {
  test.skip(() => !CIUDADANA, 'La superficie backoffice no tiene /crear-cuenta');
  test.skip(({ isMobile }) => !isMobile, 'El alta ciudadana se prueba en el proyecto móvil (PWA)');

  const invalidos: readonly (readonly [string, string, boolean, string])[] = [
    ['sin la casilla de autorización', CONTRASENA, false, 'ACC-AUTORIZACION'],
    ['común «12345678»', '12345678', true, 'ACC-CONTRASENA-COMUN'],
    ['común «contraseña»', 'contraseña', true, 'ACC-CONTRASENA-COMUN'],
    ['común «qtpillo123»', 'qtpillo123', true, 'ACC-CONTRASENA-COMUN'],
    ['el propio correo', CORREO_ALTA, true, 'ACC-CONTRASENA-COMUN'],
    ['7 caracteres', 'Qx7#pLm', true, 'ACC-CONTRASENA-CORTA'],
    ['73 bytes en 61 caracteres', `${CONTRASENA_72_BYTES}x`, true, 'ACC-CONTRASENA-LARGA'],
  ];

  for (const [nombre, clave, marcar, codigo] of invalidos) {
    test(`AC-05 E5.3, AC-11 E11.1–E11.2, AC-14: ${nombre} → ${codigo} asociado al campo, sin llamar a Auth`, async ({ page }) => {
      const servidor = await interceptarAuthCredenciales(page);
      await prepararCiudadano(page, servidor);
      await page.goto('/crear-cuenta');
      await expect(paso(page, PANTALLA.crearCuenta)).toHaveAttribute('data-paso', 'datos');
      await llenarAlta(page, CORREO_ALTA, clave, marcar);
      await expect(page.getByTestId(PANTALLA.crearCuenta)).toContainText(codigo);
      const campo = codigo === 'ACC-AUTORIZACION' ? page.getByTestId('chk-autorizacion') : campoContrasena(page, ID_CONTRASENA.crearCuenta);
      const error = await errorDelCampo(campo);
      expect(error.invalido, 'aria-invalid').toBe('true');
      expect(error.descripcion, 'aria-describedby lleva al error').toContain(codigo);
      expect(servidor.llamadas('/signup'), 'sin llamar a Auth').toEqual([]);
      expect(servidor.escrituras()).toEqual([]);
    });
  }

  test('AC-05, AC-11 E11.2–E11.3, AC-14: la casilla enlaza Términos y Política en pestaña nueva; 72 bytes se aceptan tal cual; comprobaciones con texto; axe tres modos', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page);
    await prepararCiudadano(page, servidor);
    await page.goto('/crear-cuenta');
    const pantalla = page.getByTestId(PANTALLA.crearCuenta);
    await expect(pantalla).toBeVisible();
    for (const ruta of ['/terminos', '/privacidad/politica']) {
      const enlace = pantalla.locator(`a[href="${ruta}"]`).first();
      await expect(enlace, ruta).toHaveAttribute('target', '_blank');
      await expect(enlace, ruta).toHaveAttribute('rel', /noopener/);
    }
    const campo = campoContrasena(page, ID_CONTRASENA.crearCuenta);
    await expect(campo).toHaveAttribute('autocomplete', 'new-password');
    await expect(page.getByTestId(TID.inputCorreoCrearCuenta)).toHaveAttribute('autocomplete', /^(username|email)$/);
    await campo.fill('Brisa');
    const comprobaciones = page.getByTestId(`comprobaciones-contrasena-${ID_CONTRASENA.crearCuenta}`);
    await expect(comprobaciones).toBeVisible();
    expect((await comprobaciones.innerText()).trim().length, 'las comprobaciones se leen como texto').toBeGreaterThan(0);
    expect(await pegarPermitido(campo)).toBe(true);
    expect(await violacionesTresModos(page)).toEqual([]);

    const setentaYDos = CONTRASENA_72_BYTES;
    expect(Buffer.byteLength(setentaYDos, 'utf8'), 'la contraseña de prueba mide 72 bytes').toBe(72);
    await llenarAlta(page, CORREO_ALTA, setentaYDos);
    await expect(paso(page, PANTALLA.crearCuenta)).toHaveAttribute('data-paso', 'codigo');
    const alta = servidor.llamadas('/signup')[0];
    expect(Buffer.byteLength(String(alta?.cuerpo?.['password'] ?? ''), 'utf8'), '72 bytes, sin recortes').toBe(72);
    expect(alta?.cuerpo?.['password'] === setentaYDos, 'la contraseña viaja sin normalizar').toBe(true);
  });

  test('AC-05 E5.1, AC-14: correo nuevo → signUp con las versiones aceptadas y redirect_to = origen; código con el correo visible, «Cambiar correo» y «Reenviar» tras 60 s; código → sesión confirmada y destino; foco al encabezado; axe tres modos', async ({ page }) => {
    await page.clock.install();
    const avisos = vigilarConsola(page);
    const servidor = await interceptarAuthCredenciales(page);
    await prepararCiudadano(page, servidor);
    await page.goto('/crear-cuenta');
    await llenarAlta(page, CORREO_ALTA, CONTRASENA);
    const pantalla = page.getByTestId(PANTALLA.crearCuenta);
    await expect(paso(page, PANTALLA.crearCuenta)).toHaveAttribute('data-paso', 'codigo');
    await expect.poll(() => focoEnEncabezado(page), { message: 'foco al encabezado del paso de código' }).not.toBeNull();

    const altas = servidor.llamadas('/signup');
    expect(altas).toHaveLength(1);
    expect(altas[0]?.cuerpo?.['email']).toBe(CORREO_ALTA);
    expect(altas[0]?.cuerpo?.['password'] === CONTRASENA).toBe(true);
    expect(altas[0]?.cuerpo?.['data']).toEqual({ terminos_version: VERSION_TERMINOS, politica_version: VERSION_POLITICA_PRIVACIDAD });
    expect(altas[0]?.consulta['redirect_to'], 'origen desnudo, sin ruta ni barra final (D3)').toBe(origenDe(page));
    expect((altas[0]?.cuerpo?.['gotrue_meta_security'] as { captcha_token?: string } | undefined)?.captcha_token).toBeUndefined();
    await expect(pantalla).toContainText(CORREO_ALTA);
    await expect(page.getByTestId('aviso-envio-neutro')).toBeVisible();
    await expect(page.getByTestId('btn-cambiar-correo')).toBeVisible();
    const reenviar = page.getByTestId('btn-reenviar-codigo');
    await expect(reenviar).toBeDisabled();
    expect(await violacionesTresModos(page)).toEqual([]);

    await page.clock.runFor(30_000);
    await expect(reenviar, 'a los 30 s todavía no').toBeDisabled();
    await page.clock.runFor(31_000);
    await expect(reenviar).toBeEnabled();
    await reenviar.click();
    await expect.poll(() => servidor.llamadas('/resend').length).toBe(1);
    expect(servidor.llamadas('/resend')[0]?.cuerpo).toMatchObject({ email: CORREO_ALTA, type: 'signup' });
    expect(servidor.llamadas('/resend')[0]?.consulta['redirect_to']).toBe(origenDe(page));
    await expect(reenviar, 'la cuenta regresiva vuelve a empezar').toBeDisabled();

    const codigo = servidor.ultimaEmision('signup', CORREO_ALTA)?.codigo ?? '';
    await page.getByTestId(TID.inputCodigo).fill('12ab');
    await page.getByTestId(TID.btnVerificarCodigo).click();
    await expect(pantalla).toContainText('ACC-CODIGO-FORMATO');
    expect(servidor.llamadas('/verify'), 'AC-07 E7.3: el formato se valida sin Auth').toEqual([]);
    await page.getByTestId(TID.inputCodigo).fill(otroCodigo(codigo));
    await page.getByTestId(TID.btnVerificarCodigo).click();
    await expect(pantalla).toContainText(/ACC-CODIGO(?!-)/);
    expect(await sesionGuardada(page)).toBeNull();

    await page.getByTestId(TID.inputCodigo).fill(codigo);
    await page.getByTestId(TID.btnVerificarCodigo).click();
    await expect(paso(page, PANTALLA.crearCuenta)).toHaveAttribute('data-paso', 'listo');
    await expect(page.getByTestId('aviso-cuenta-lista')).toContainText('Tu cuenta quedó creada');
    await expect.poll(() => focoEnEncabezado(page), { message: 'foco al encabezado del paso final' }).not.toBeNull();
    expect(servidor.llamadas('/verify').at(-1)?.cuerpo).toMatchObject({ email: CORREO_ALTA, token: codigo, type: 'email' });
    const sesion = await sesionGuardada(page);
    expect(sesion?.user.id).toBe(servidor.porCorreo(CORREO_ALTA)?.uid);
    expect(sesion?.user.is_anonymous).toBe(false);
    expect(servidor.porCorreo(CORREO_ALTA)?.confirmado).toBe(true);
    expect(await textoCrudoVisible(page)).toEqual([]);
    await page.getByTestId(TID.btnContinuarCuenta).click();
    await expect(page).toHaveURL(/\/mis-reportes$/);
    expect(emisionesDestruidas(avisos), 'emisión sobre un componente destruido').toEqual([]);
  });

  test('AC-12: un reenvío con 429 o 5xx deja el mismo aviso neutro, sin código de error ni texto crudo', async ({ page }) => {
    await page.clock.install();
    const servidor = await interceptarAuthCredenciales(page);
    await prepararCiudadano(page, servidor);
    await page.goto('/crear-cuenta');
    await llenarAlta(page, CORREO_ALTA, CONTRASENA);
    await expect(page.getByTestId('aviso-envio-neutro')).toBeVisible();
    const antes = await fotoDelPaso(page, PANTALLA.crearCuenta, 'aviso-envio-neutro');
    for (const falla of [429, 500] as const) {
      servidor.fallas.resend = falla;
      await page.clock.runFor(61_000);
      const reenviar = page.getByTestId('btn-reenviar-codigo');
      await expect(reenviar).toBeEnabled();
      const pedidos = servidor.llamadas('/resend').length;
      await reenviar.click();
      await expect.poll(() => servidor.llamadas('/resend').length).toBe(pedidos + 1);
      await expect(reenviar, `${falla}: la cuenta regresiva vuelve a empezar`).toBeDisabled();
      const despues = await fotoDelPaso(page, PANTALLA.crearCuenta, 'aviso-envio-neutro');
      expect(despues.aviso, `${falla}: el mismo aviso`).toBe(antes.aviso);
      expect(despues.texto, `${falla}: sin código de error`).not.toMatch(/ACC-/);
      expect(await textoCrudoVisible(page), String(falla)).toEqual([]);
    }
  });

  test('AC-05: «Cambiar correo» vuelve a los datos sin llamar a Auth', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page);
    await prepararCiudadano(page, servidor);
    await page.goto('/crear-cuenta');
    await llenarAlta(page, CORREO_ALTA, CONTRASENA);
    await expect(paso(page, PANTALLA.crearCuenta)).toHaveAttribute('data-paso', 'codigo');
    await page.getByTestId('btn-cambiar-correo').click();
    await expect(paso(page, PANTALLA.crearCuenta)).toHaveAttribute('data-paso', 'datos');
    await expect(page.getByTestId(TID.inputCorreoCrearCuenta)).toBeEditable();
    expect(servidor.escrituras(), 'solo el alta').toEqual(['POST /signup']);
  });

  test('AC-05 E5.2, AC-12: correo con cuenta confirmada (usuario ficticio), 429, 5xx y `email_address_not_authorized` → exactamente el mismo paso y texto que un correo nuevo', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page);
    await prepararCiudadano(page, servidor);
    const tomar = async (): Promise<FotoPaso> => {
      await page.goto('/crear-cuenta');
      await llenarAlta(page, CORREO_ALTA, CONTRASENA);
      await expect(page.getByTestId('aviso-envio-neutro')).toBeVisible();
      return fotoDelPaso(page, PANTALLA.crearCuenta, 'aviso-envio-neutro');
    };
    const base = await tomar();
    expect(base.paso).toBe('codigo');
    expect(base.texto).not.toMatch(/ACC-/);
    const escenarios: readonly (readonly [string, () => void])[] = [
      [
        'correo con cuenta confirmada',
        () => {
          const cuenta = servidor.porCorreo(CORREO_ALTA);
          if (cuenta) cuenta.confirmado = true;
        },
      ],
      [
        'límite de envío (429)',
        () => {
          servidor.fallas.signup = 429;
        },
      ],
      [
        'falla del servidor (5xx)',
        () => {
          servidor.fallas.signup = 500;
        },
      ],
      [
        'destinatario no autorizado por el SMTP',
        () => {
          servidor.fallas.signup = 'no_autorizado';
        },
      ],
    ];
    for (const [nombre, preparar] of escenarios) {
      preparar();
      expect(await tomar(), nombre).toEqual(base);
      expect(await textoCrudoVisible(page), nombre).toEqual([]);
    }
    expect(servidor.llamadas('/signup')).toHaveLength(5);
  });

  test('AC-06 E6.1: sesión anónima con 2 reportes → PUT /user {email, data} sin contraseña → código `email_change` → la contraseña del paso 1 queda fijada; el mismo uid deja de ser anónimo y «Tus 2 reportes quedaron guardados con tu cuenta»', async ({ page }) => {
    const avisos = vigilarConsola(page);
    const servidor = await interceptarAuthCredenciales(page, { filas: historialSintetico().slice(0, 2) });
    const anonimo = servidor.agregarAnonimo();
    await prepararCiudadano(page, servidor, anonimo);
    await page.goto('/crear-cuenta');
    await llenarAlta(page, CORREO_CONVERSION, CONTRASENA);
    await expect(paso(page, PANTALLA.crearCuenta)).toHaveAttribute('data-paso', 'codigo');
    await expect(page.getByTestId(TID.formCodigo)).toHaveAttribute('data-tipo', 'email_change');

    const cambios = servidor.llamadas('/user', 'PUT');
    expect(cambios).toHaveLength(1);
    expect(cambios[0]?.conSesion, 'con el JWT de la sesión anónima').toBe(true);
    expect(cambios[0]?.cuerpo?.['email']).toBe(CORREO_CONVERSION);
    expect(cambios[0]?.cuerpo?.['data']).toEqual({ terminos_version: VERSION_TERMINOS, politica_version: VERSION_POLITICA_PRIVACIDAD });
    expect(cambios[0]?.cuerpo, 'la contraseña se fija después de confirmar').not.toHaveProperty('password');
    expect(cambios[0]?.consulta['redirect_to']).toBe(origenDe(page));
    expect(servidor.llamadas('/signup'), 'la conversión no da de alta otro usuario').toEqual([]);
    expect(await almacenamientoContiene(page, CONTRASENA), 'la contraseña del paso 1 solo vive en memoria').toBe(false);

    const codigo = servidor.ultimaEmision('email_change', CORREO_CONVERSION)?.codigo ?? '';
    await page.getByTestId(TID.inputCodigo).fill(codigo);
    await page.getByTestId(TID.btnVerificarCodigo).click();
    await expect(page.getByTestId('aviso-cuenta-lista')).toContainText('Tus 2 reportes quedaron guardados con tu cuenta');
    expect(servidor.llamadas('/verify')[0]?.cuerpo).toMatchObject({ email: CORREO_CONVERSION, token: codigo, type: 'email_change' });
    const fijar = servidor.llamadas('/user', 'PUT')[1];
    expect(fijar?.cuerpo?.['password'] === CONTRASENA, 'la contraseña del paso 1').toBe(true);
    expect(fijar?.cuerpo, 'fijar tras confirmar no pide la actual').not.toHaveProperty('current_password');
    const usuario = servidor.usuario(anonimo);
    expect(usuario?.anonimo).toBe(false);
    expect(usuario?.email).toBe(CORREO_CONVERSION);
    expect(usuario?.password === CONTRASENA).toBe(true);
    const sesion = await sesionGuardada(page);
    expect(sesion?.user.id, 'mismo uid: los reportes siguen siendo suyos').toBe(anonimo);
    expect(sesion?.user.is_anonymous).toBe(false);
    expect(servidor.cierres(), 'fijar la contraseña cierra las demás sesiones').toEqual(['others']);
    expect(emisionesDestruidas(avisos), 'emisión sobre un componente destruido').toEqual([]);
  });

  test('AC-06 E6.2, AC-14: al recargar en `pendiente_confirmacion` reanuda en el código y después pide «Crea tu contraseña»', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { filas: historialSintetico().slice(0, 2) });
    const anonimo = servidor.agregarAnonimo();
    await prepararCiudadano(page, servidor, anonimo);
    await page.goto('/crear-cuenta');
    await llenarAlta(page, CORREO_CONVERSION, CONTRASENA);
    await expect(paso(page, PANTALLA.crearCuenta)).toHaveAttribute('data-paso', 'codigo');

    await page.reload();
    await expect(paso(page, PANTALLA.crearCuenta)).toHaveAttribute('data-paso', 'codigo');
    expect(servidor.llamadas('/user', 'PUT'), 'recargar no repite la conversión').toHaveLength(1);
    const codigo = servidor.ultimaEmision('email_change', CORREO_CONVERSION)?.codigo ?? '';
    await page.getByTestId(TID.inputCodigo).fill(codigo);
    await page.getByTestId(TID.btnVerificarCodigo).click();
    await expect(paso(page, PANTALLA.crearCuenta)).toHaveAttribute('data-paso', 'contrasena');
    await expect(page.getByTestId(PANTALLA.crearCuenta)).toContainText('Crea tu contraseña');
    await expect.poll(() => focoEnEncabezado(page)).not.toBeNull();
    expect(await violacionesTresModos(page)).toEqual([]);

    await campoContrasena(page, ID_CONTRASENA.fijarCuenta).fill(CONTRASENA_NUEVA);
    await page.getByTestId(TID.btnGuardarContrasenaCuenta).click();
    await expect(page.getByTestId('aviso-cuenta-lista')).toBeVisible();
    expect(servidor.usuario(anonimo)?.password === CONTRASENA_NUEVA).toBe(true);
    expect((await sesionGuardada(page))?.user.id).toBe(anonimo);
  });

  test('AC-06 E6.3, AC-12: el correo de otra cuenta (422 `email_exists`) recibe exactamente el mismo paso y texto que uno libre', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { filas: historialSintetico().slice(0, 2) });
    const anonimo = servidor.agregarAnonimo();
    const sesionAnonima = servidor.sesionPersistida(anonimo);
    await inyectarSesion(page, sesionAnonima);
    await sembrarDecisionPrivacidad(page);
    await page.goto('/crear-cuenta');
    await llenarAlta(page, CORREO_CONVERSION, CONTRASENA);
    await expect(page.getByTestId('aviso-envio-neutro')).toBeVisible();
    const libre = await fotoDelPaso(page, PANTALLA.crearCuenta, 'aviso-envio-neutro');

    // Mismo punto de partida (la sesión anónima sin cambio pendiente), con el correo en manos de otra cuenta.
    servidor.olvidarCambioCorreo(anonimo);
    servidor.agregarCuenta({ email: CORREO_CONVERSION, password: 'Otra-Clave-Segura-7' });
    await page.evaluate(([clave, valor]) => localStorage.setItem(clave, valor), [CLAVE_SESION, JSON.stringify(sesionAnonima)] as const);
    await page.goto('/crear-cuenta');
    await llenarAlta(page, CORREO_CONVERSION, CONTRASENA);
    await expect(page.getByTestId('aviso-envio-neutro')).toBeVisible();
    expect(await fotoDelPaso(page, PANTALLA.crearCuenta, 'aviso-envio-neutro')).toEqual(libre);
    expect(servidor.llamadas('/user', 'PUT')).toHaveLength(2);
    expect(await textoCrudoVisible(page)).toEqual([]);
  });

  test('AC-06 E6.4: confirmó por enlace en otro navegador → «Ya confirmé» relee la sesión y sigue sin volver a verificar', async ({ page }) => {
    const avisos = vigilarConsola(page);
    const servidor = await interceptarAuthCredenciales(page, { filas: historialSintetico().slice(0, 2) });
    const anonimo = servidor.agregarAnonimo();
    await prepararCiudadano(page, servidor, anonimo);
    await page.goto('/crear-cuenta');
    await llenarAlta(page, CORREO_CONVERSION, CONTRASENA);
    await expect(paso(page, PANTALLA.crearCuenta)).toHaveAttribute('data-paso', 'codigo');

    servidor.confirmarCambioFueraDeBanda(CORREO_CONVERSION);
    await page.getByTestId('btn-ya-confirme').click();
    await expect(page.getByTestId('aviso-cuenta-lista')).toBeVisible();
    expect(servidor.llamadas('/token').filter((p) => p.consulta['grant_type'] === 'refresh_token'), 'relee la sesión').toHaveLength(1);
    expect(servidor.llamadas('/verify'), 'sin volver a verificar').toEqual([]);
    expect(servidor.usuario(anonimo)?.password === CONTRASENA, 'la contraseña del paso 1').toBe(true);
    const sesion = await sesionGuardada(page);
    expect(sesion?.user.id).toBe(anonimo);
    expect(sesion?.user.is_anonymous).toBe(false);
    expect(emisionesDestruidas(avisos), 'emisión sobre un componente destruido').toEqual([]);
  });
});

// ══ /recuperar-contrasena ═════════════════════════════════════════════════════════════════
test.describe('B1 /recuperar-contrasena: respuesta neutra y código + contraseña nueva (AC-08, AC-12, AC-14)', () => {
  test.skip(() => !CIUDADANA, 'En la superficie backoffice la recuperación se prueba desde /entrar (abajo)');
  test.skip(({ isMobile }) => !isMobile, 'La recuperación ciudadana se prueba en el proyecto móvil (PWA)');

  test('AC-08 E8.2, AC-12: cuenta existente, inexistente, 429 y 5xx → el mismo aviso y el mismo paso; redirect_to = origen; axe tres modos', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA }] });
    await prepararCiudadano(page, servidor);
    const tomar = async (): Promise<FotoPaso> => {
      await page.goto('/recuperar-contrasena');
      await pedirRecuperacion(page, CORREO);
      return fotoDelPaso(page, PANTALLA.recuperar, 'aviso-recuperacion-neutro');
    };
    await page.goto('/recuperar-contrasena');
    await expect(page.getByTestId('input-correo-recuperar')).toHaveAttribute('autocomplete', /^(username|email)$/);
    expect(await violacionesTresModos(page)).toEqual([]);
    const base = await tomar();
    expect(servidor.ultimaEmision('recovery', CORREO), 'la cuenta existente recibe el correo').toBeDefined();
    expect(await violacionesTresModos(page)).toEqual([]);
    const escenarios: readonly (readonly [string, () => void])[] = [
      ['correo sin cuenta', () => servidor.eliminarCuenta(CORREO)],
      [
        'límite de envío (429)',
        () => {
          servidor.fallas.recover = 429;
        },
      ],
      [
        'falla del servidor (5xx)',
        () => {
          servidor.fallas.recover = 500;
        },
      ],
    ];
    for (const [nombre, preparar] of escenarios) {
      preparar();
      expect(await tomar(), nombre).toEqual(base);
      expect(await textoCrudoVisible(page), nombre).toEqual([]);
    }
    const pedidos = servidor.llamadas('/recover');
    expect(pedidos).toHaveLength(4);
    for (const pedido of pedidos) expect(pedido.consulta['redirect_to']).toBe(origenDe(page));
  });

  test('AC-08 E8.1, E8.4, AC-07 E7.3, AC-14: código + contraseña nueva → un verify `recovery`, PUT /user sin la actual, cierre de las demás sesiones, aviso y destino', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA }] });
    await prepararCiudadano(page, servidor);
    await page.goto('/recuperar-contrasena');
    await pedirRecuperacion(page, CORREO);
    await expect(page.getByTestId('input-codigo-recuperar')).toBeVisible();
    await expect.poll(() => focoEnEncabezado(page), { message: 'foco al encabezado del paso del código' }).not.toBeNull();
    const nueva = campoContrasena(page, ID_CONTRASENA.recuperar);
    await expect(nueva).toHaveAttribute('autocomplete', 'new-password');

    await page.getByTestId('input-codigo-recuperar').fill('12ab');
    await nueva.fill(CONTRASENA_NUEVA);
    await page.getByTestId('btn-cambiar-contrasena-codigo').click();
    await expect(page.getByTestId(PANTALLA.recuperar)).toContainText('ACC-CODIGO-FORMATO');
    expect(servidor.llamadas('/verify')).toEqual([]);

    const codigo = servidor.ultimaEmision('recovery', CORREO)?.codigo ?? '';
    await page.getByTestId('input-codigo-recuperar').fill(codigo);
    await page.getByTestId('btn-cambiar-contrasena-codigo').click();
    await expect(page.getByTestId('aviso-contrasena-cambiada')).toBeVisible();
    expect(servidor.llamadas('/verify')).toHaveLength(1);
    expect(servidor.llamadas('/verify')[0]?.cuerpo).toMatchObject({ email: CORREO, token: codigo, type: 'recovery' });
    const cambios = servidor.llamadas('/user', 'PUT');
    expect(cambios).toHaveLength(1);
    expect(cambios[0]?.cuerpo?.['password'] === CONTRASENA_NUEVA).toBe(true);
    expect(cambios[0]?.cuerpo, 'la sesión de recuperación no pide la actual').not.toHaveProperty('current_password');
    expect(servidor.cierres(), 'E8.4: las demás sesiones quedan revocadas').toEqual(['others']);
    expect(servidor.porCorreo(CORREO)?.password === CONTRASENA_NUEVA).toBe(true);
    await llegaA(page, '/mis-reportes');
  });

  test('AC-08 E8.3: si guardar la contraseña falla, reintentar no vuelve a verificar el código', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA }] });
    servidor.fallas.fijarContrasena = ['error'];
    await prepararCiudadano(page, servidor);
    await page.goto('/recuperar-contrasena');
    await pedirRecuperacion(page, CORREO);
    await page.getByTestId('input-codigo-recuperar').fill(servidor.ultimaEmision('recovery', CORREO)?.codigo ?? '');
    await campoContrasena(page, ID_CONTRASENA.recuperar).fill(CONTRASENA_NUEVA);
    await page.getByTestId('btn-cambiar-contrasena-codigo').click();
    await expect(page.getByTestId(PANTALLA.recuperar)).toContainText(/ACC-/);
    expect(servidor.llamadas('/user', 'PUT')).toHaveLength(1);
    expect(await textoCrudoVisible(page)).toEqual([]);

    await page.getByTestId('btn-cambiar-contrasena-codigo').click();
    await expect(page.getByTestId('aviso-contrasena-cambiada')).toBeVisible();
    expect(servidor.llamadas('/verify'), 'un solo verify').toHaveLength(1);
    expect(servidor.llamadas('/user', 'PUT')).toHaveLength(2);
    expect(servidor.porCorreo(CORREO)?.password === CONTRASENA_NUEVA).toBe(true);
  });

  test('AC-08 E8.5, AC-12: la contraseña nueva igual a la anterior → ACC-CONTRASENA-IGUAL, sin texto crudo', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA }] });
    await prepararCiudadano(page, servidor);
    await page.goto('/recuperar-contrasena');
    await pedirRecuperacion(page, CORREO);
    await page.getByTestId('input-codigo-recuperar').fill(servidor.ultimaEmision('recovery', CORREO)?.codigo ?? '');
    await campoContrasena(page, ID_CONTRASENA.recuperar).fill(CONTRASENA);
    await page.getByTestId('btn-cambiar-contrasena-codigo').click();
    await expect(page.getByTestId(PANTALLA.recuperar)).toContainText('ACC-CONTRASENA-IGUAL');
    expect(servidor.porCorreo(CORREO)?.password === CONTRASENA).toBe(true);
    expect(await textoCrudoVisible(page)).toEqual([]);
    await expect(page.getByTestId('aviso-contrasena-cambiada')).toHaveCount(0);
  });

  test('AC-08: «Reenviar» de la recuperación espera 60 s y vuelve a pedir el correo con el mismo origen', async ({ page }) => {
    await page.clock.install();
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA }] });
    await prepararCiudadano(page, servidor);
    await page.goto('/recuperar-contrasena');
    await pedirRecuperacion(page, CORREO);
    const reenviar = page.getByTestId('btn-reenviar-recuperacion');
    await expect(reenviar).toBeDisabled();
    await page.clock.runFor(61_000);
    await expect(reenviar).toBeEnabled();
    await reenviar.click();
    await expect.poll(() => servidor.llamadas('/recover').length).toBe(2);
    expect(servidor.llamadas('/recover')[1]?.cuerpo?.['email']).toBe(CORREO);
    expect(servidor.llamadas('/recover')[1]?.consulta['redirect_to']).toBe(origenDe(page));
    await expect(reenviar).toBeDisabled();
  });
});

test.describe('B1 recuperación desde el acceso del personal (AC-08 en el backoffice)', () => {
  test.skip(({ isMobile }) => isMobile, 'El acceso del personal se prueba en escritorio');
  test.skip(() => SUPERFICIE === 'portal', 'En el portal /entrar sale al origen del backoffice');

  test('/entrar ofrece «¿Olvidaste tu contraseña?» y la vuelta al portal; /recuperar-contrasena existe también ahí; axe tres modos', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO_VALIDADOR, password: CONTRASENA, rol: 'validador' }] });
    await sembrarDecisionPrivacidad(page);
    await page.goto('/entrar');
    await expect(page.getByTestId('pantalla-entrar')).toBeVisible();
    await expect(page.getByTestId('lnk-portal-entrar')).toBeVisible();
    const recuperar = page.getByTestId('lnk-recuperar-entrar');
    await expect(recuperar).toHaveAttribute('href', /^\/recuperar-contrasena/);
    await recuperar.click();
    await expect(page).toHaveURL(/\/recuperar-contrasena(\?|$)/);
    await expect(page.getByTestId(PANTALLA.recuperar)).toBeVisible();
    if (SUPERFICIE === 'backoffice') await expect(page.getByTestId('etiqueta-entorno'), 'maquetación del personal').toBeVisible();
    expect(await violacionesTresModos(page)).toEqual([]);
    await pedirRecuperacion(page, CORREO_VALIDADOR);
    expect(servidor.llamadas('/recover')).toHaveLength(1);
  });

  test('AC-12: «Enviarme un enlace» de /entrar responde igual con cuenta, sin cuenta (422 `otp_disabled`), límite de envío (429) y falla del servidor (5xx); nunca crea cuentas ni muestra texto crudo', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO_VALIDADOR, password: CONTRASENA, rol: 'validador' }] });
    await sembrarDecisionPrivacidad(page);
    const tomar = async (correo: string): Promise<FotoPaso> => {
      await abrirDeNuevo(page, '/entrar');
      await page.getByTestId('input-correo').fill(correo);
      await page.getByTestId('btn-enlace').click();
      await expect(page.getByTestId('aviso-enlace-enviado')).toBeVisible();
      return fotoDelPaso(page, 'pantalla-entrar', 'aviso-enlace-enviado');
    };
    const base = await tomar(CORREO_VALIDADOR);
    expect(servidor.ultimaEmision('magiclink', CORREO_VALIDADOR), 'la cuenta existente recibe el enlace').toBeDefined();
    const escenarios: readonly (readonly [string, string, () => void])[] = [
      ['correo sin cuenta (422 otp_disabled)', CORREO_OTRA, () => undefined],
      [
        'límite de envío (429)',
        CORREO_VALIDADOR,
        () => {
          servidor.fallas.otp = 429;
        },
      ],
      [
        'falla del servidor (5xx)',
        CORREO_VALIDADOR,
        () => {
          servidor.fallas.otp = 500;
        },
      ],
    ];
    for (const [nombre, correo, preparar] of escenarios) {
      preparar();
      expect(await tomar(correo), nombre).toEqual(base);
      await expect(page.getByTestId('error-acceso'), nombre).toHaveText('');
      expect(await textoCrudoVisible(page), nombre).toEqual([]);
    }
    const pedidos = servidor.llamadas('/otp');
    expect(pedidos).toHaveLength(4);
    for (const pedido of pedidos) expect(pedido.cuerpo?.['create_user'], 'el enlace nunca crea cuentas').toBe(false);
    expect(await sesionGuardada(page)).toBeNull();
  });
});

// ══ Enlaces de los correos ════════════════════════════════════════════════════════════════
test.describe('B1 enlaces de los correos: /restablecer-contrasena y /confirmar-correo (AC-01 E1.3, AC-04, AC-07, AC-08, AC-17 E17.3)', () => {
  test.skip(() => !CIUDADANA, 'Los destinos por rol de la ciudadanía no existen en la superficie backoffice');
  test.skip(({ isMobile }) => !isMobile, 'Los enlaces del correo se abren en el teléfono: proyecto móvil');

  test('AC-01 E1.3, AC-17 E17.3, AC-08 E8.1: abrir el enlace no llama a Auth; el fragmento se borra antes de pintar; el token no queda en URL, historial, peticiones ni almacenamiento; al pulsar, un solo verify; correo de solo lectura y contraseña nueva', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA }] });
    const { tokenHash } = servidor.emitir('recovery', CORREO);
    await prepararCiudadano(page, servidor);
    await vigilarFragmento(page);
    const vistas = vigilarPeticiones(page);
    await page.goto(recuperacionCon(tokenHash));
    const continuar = page.getByTestId('btn-continuar-enlace');
    await expect(continuar).toBeVisible();
    await page.waitForLoadState('networkidle');

    expect(servidor.llamadas('/verify'), 'E1.3: abrir el enlace no verifica').toEqual([]);
    expect(servidor.escrituras(), 'abrir no escribe nada en Auth').toEqual([]);
    const fragmento = await fragmentoVigilado(page);
    expect(fragmento.hashAlPintar, 'E17.3: el fragmento se borra antes de pintar el formulario').toBe('');
    expect(await page.evaluate(() => location.hash)).toBe('');
    expect(page.url().includes(tokenHash), 'la URL no conserva el token').toBe(false);
    expect(fragmento.historial.filter((h) => h.metodo === 'pushState' && h.url.includes(tokenHash)), 'ninguna entrada nueva del historial lleva el token').toEqual([]);
    expect(fragmento.historial.at(-1)?.url.includes(tokenHash) ?? false, 'la última escritura del historial no lleva el token').toBe(false);
    expect(await violacionesTresModos(page)).toEqual([]);

    await continuar.click();
    await expect(page.getByTestId('btn-guardar-contrasena')).toBeVisible();
    expect(servidor.llamadas('/verify')).toHaveLength(1);
    expect(servidor.llamadas('/verify')[0]?.cuerpo).toMatchObject({ token_hash: tokenHash, type: 'recovery' });
    expect(servidor.llamadas('/verify')[0]?.cuerpo, 'por token_hash, sin correo').not.toHaveProperty('email');
    await expect.poll(() => focoEnEncabezado(page), { message: 'foco al encabezado del paso 2' }).not.toBeNull();
    const correo = page.getByTestId(PANTALLA.restablecer).locator('input[autocomplete="username"]');
    await expect(correo).toHaveValue(CORREO);
    await expect(correo).not.toBeEditable();
    const nueva = campoContrasena(page, ID_CONTRASENA.enlace);
    await expect(nueva).toHaveAttribute('autocomplete', 'new-password');
    expect(await violacionesTresModos(page)).toEqual([]);

    await nueva.fill(CONTRASENA_NUEVA);
    await page.getByTestId('btn-guardar-contrasena').click();
    await expect(page.getByTestId('aviso-contrasena-cambiada')).toBeVisible();
    const cambios = servidor.llamadas('/user', 'PUT');
    expect(cambios).toHaveLength(1);
    expect(cambios[0]?.cuerpo?.['password'] === CONTRASENA_NUEVA).toBe(true);
    expect(cambios[0]?.cuerpo).not.toHaveProperty('current_password');
    expect(servidor.cierres()).toEqual(['others']);
    expect(fugasDelToken(vistas, tokenHash), 'el token solo viaja en el cuerpo del verify').toEqual([]);
    expect(await almacenamientoContiene(page, tokenHash), 'el token no se guarda en el dispositivo').toBe(false);
    await llegaA(page, '/mis-reportes');
  });

  test('AC-07 E7.4: /confirmar-correo tipo `email` pide la contraseña ANTES de confirmar; «Confirmar y guardar» la valida sin Auth, verifica una vez y la guarda (PUT /user con la misma como actual); correo confirmado, «Vuelve a la app e inicia sesión con tu contraseña», cuenta abierta y destino por rol', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO_ALTA, password: CONTRASENA, confirmada: false }] });
    const { tokenHash } = servidor.emitir('signup', CORREO_ALTA);
    await prepararCiudadano(page, servidor);
    await vigilarFragmento(page);
    const vistas = vigilarPeticiones(page);
    await page.goto(confirmacionCon(tokenHash, 'email'));
    const pantalla = page.getByTestId(PANTALLA.confirmar);
    const confirmar = page.getByTestId('btn-continuar-enlace');
    const clave = campoContrasena(page, ID_CONTRASENA.comprobar);
    await expect(page.getByTestId('form-comprobar-contrasena')).toBeVisible();
    await expect(confirmar).toContainText('Confirmar y guardar');
    await expect(clave).toHaveAttribute('autocomplete', 'new-password');
    await page.waitForLoadState('networkidle');
    expect(servidor.llamadas('/verify'), 'abrir el enlace no verifica').toEqual([]);
    expect((await fragmentoVigilado(page)).hashAlPintar).toBe('');
    expect(await violacionesTresModos(page)).toEqual([]);

    // Una contraseña que no cumple la política no llega a Auth: el error va en su campo y el paso no cambia.
    for (const [valor, codigo] of [['', 'ACC-DATOS'], ['corta1', 'ACC-CONTRASENA-CORTA']] as const) {
      await clave.fill(valor);
      await confirmar.click();
      await expect(page.getByTestId('error-contrasena-comprobar'), valor || 'vacía').toContainText(codigo);
      await expect(pantalla).toHaveAttribute('data-paso', 'enlace');
    }
    expect(escriturasAuth(servidor), 'ni verify ni PUT con una contraseña inválida').toEqual([]);

    await clave.fill(CONTRASENA);
    await confirmar.click();
    await expect(pantalla).toHaveAttribute('data-paso', 'listo');
    const aviso = page.getByTestId('aviso-correo-confirmado');
    await expect(aviso).toBeVisible();
    await expect(aviso.getByTestId('aviso-volver-app'), 'fuera de la app instalada').toContainText('Vuelve a la app e inicia sesión con tu contraseña');
    // Qué cuenta quedó abierta (enmascarada) y la salida si no es la propia.
    await expect(page.getByTestId('correo-cuenta-abierta')).toContainText('p***a@example.com');
    await expect(page.getByTestId('btn-no-es-mi-cuenta')).toBeVisible();
    expect(escriturasAuth(servidor), 'una sola acción: primero confirma, después guarda').toEqual(['POST /verify', 'PUT /user']);
    expect(servidor.llamadas('/verify')[0]?.cuerpo).toMatchObject({ token_hash: tokenHash, type: 'email' });
    const guardado = servidor.llamadas('/user', 'PUT')[0]?.cuerpo;
    expect(guardado?.['password'] === CONTRASENA && guardado?.['current_password'] === CONTRASENA, 'la misma contraseña como nueva y actual').toBe(true);
    expect(servidor.porCorreo(CORREO_ALTA)?.confirmado).toBe(true);
    expect(fugasDelToken(vistas, tokenHash)).toEqual([]);
    await llegaA(page, '/mis-reportes');
  });

  for (const tipo of ['email_change', 'invite'] as const) {
    test(`AC-07: /confirmar-correo tipo \`${tipo}\` → al pulsar, «Crea tu contraseña» y PUT /user con la contraseña`, async ({ page }) => {
      const servidor = await interceptarAuthCredenciales(page, { filas: historialSintetico().slice(0, 2) });
      let uid: string;
      let tokenHash: string;
      if (tipo === 'email_change') {
        uid = servidor.agregarAnonimo();
        tokenHash = servidor.iniciarCambioCorreo(uid, CORREO_CONVERSION).tokenHash;
      } else {
        uid = servidor.agregarCuenta({ email: CORREO_ALTA, password: null, confirmada: false });
        tokenHash = servidor.emitir('invite', CORREO_ALTA).tokenHash;
      }
      await prepararCiudadano(page, servidor);
      await page.goto(confirmacionCon(tokenHash, tipo));
      await page.getByTestId('btn-continuar-enlace').click();
      await expect(page.getByTestId('btn-guardar-contrasena')).toBeVisible();
      await expect(page.getByTestId(PANTALLA.confirmar)).toContainText('Crea tu contraseña');
      expect(servidor.llamadas('/verify')[0]?.cuerpo).toMatchObject({ token_hash: tokenHash, type: tipo });
      await campoContrasena(page, ID_CONTRASENA.enlace).fill(CONTRASENA_NUEVA);
      await page.getByTestId('btn-guardar-contrasena').click();
      await expect.poll(() => servidor.llamadas('/user', 'PUT').length).toBe(1);
      expect(servidor.usuario(uid)?.password === CONTRASENA_NUEVA).toBe(true);
      expect((await sesionGuardada(page))?.user.id).toBe(uid);
    });
  }

  test('AC-07 E7.1: fragmento ausente, en la consulta, tipo ajeno o token malformado → ACC-ENLACE sin llamar a Auth', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA }] });
    const valido = servidor.emitir('recovery', CORREO).tokenHash;
    await prepararCiudadano(page, servidor);
    const casos: readonly (readonly [string, string])[] = [
      ['/confirmar-correo', PANTALLA.confirmar],
      [`/confirmar-correo?token_hash=${valido}&type=email`, PANTALLA.confirmar],
      [confirmacionCon(valido, 'magiclink'), PANTALLA.confirmar],
      [confirmacionCon(valido, 'recovery'), PANTALLA.confirmar],
      [confirmacionCon('corto', 'email'), PANTALLA.confirmar],
      [confirmacionCon(`${'a'.repeat(20)}%22%3E%3Cscript%3E`, 'email'), PANTALLA.confirmar],
      ['/restablecer-contrasena', PANTALLA.restablecer],
      ['/restablecer-contrasena#type=recovery', PANTALLA.restablecer],
      [recuperacionCon(valido, 'email'), PANTALLA.restablecer],
      [recuperacionCon('b'.repeat(300)), PANTALLA.restablecer],
    ];
    for (const [ruta, pantalla] of casos) {
      await abrirDeNuevo(page, ruta);
      await expect(page.getByTestId(pantalla), ruta).toBeVisible();
      await expect(page.getByTestId('error-enlace'), ruta).toContainText('ACC-ENLACE');
      const continuar = page.getByTestId('btn-continuar-enlace');
      if (await continuar.count()) await expect(continuar, `${ruta}: no se puede continuar`).toBeDisabled();
      expect(await page.evaluate(() => location.hash), ruta).toBe('');
    }
    expect(servidor.llamadas('/verify'), 'ningún caso llega a Auth').toEqual([]);
    expect(servidor.escrituras()).toEqual([]);
  });

  test('AC-07 E7.2: enlace vencido o ya usado → ACC-CODIGO con un enlace para pedir otro; sin sesión', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO_ALTA, password: CONTRASENA, confirmada: false }] });
    const usado = servidor.emitir('signup', CORREO_ALTA).tokenHash;
    servidor.consumir(usado);
    await prepararCiudadano(page, servidor);

    await confirmarYGuardar(page, usado, CONTRASENA);
    await expect(page.getByTestId('error-enlace')).toContainText(/ACC-CODIGO(?!-)/);
    await expect(page.getByTestId(PANTALLA.confirmar).locator('a[href^="/ingresar"], a[href^="/crear-cuenta"]').first()).toBeVisible();
    expect(servidor.llamadas('/user', 'PUT'), 'sin confirmar no se guarda nada').toEqual([]);

    await page.goto(recuperacionCon(nuevoTokenHash()));
    await page.getByTestId('btn-continuar-enlace').click();
    await expect(page.getByTestId('error-enlace')).toContainText(/ACC-CODIGO(?!-)/);
    await expect(page.getByTestId(PANTALLA.restablecer).locator('a[href^="/recuperar-contrasena"]').first()).toBeVisible();
    expect(servidor.llamadas('/verify')).toHaveLength(2);
    expect(await sesionGuardada(page)).toBeNull();
    expect(await textoCrudoVisible(page)).toEqual([]);
  });

  test('una doble pulsación de «Continuar» hace un solo verify', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA }] });
    const { tokenHash } = servidor.emitir('recovery', CORREO);
    await prepararCiudadano(page, servidor);
    await page.goto(recuperacionCon(tokenHash));
    await page.getByTestId('btn-continuar-enlace').dblclick();
    await expect(page.getByTestId('btn-guardar-contrasena')).toBeVisible();
    // Deja llegar un segundo verify si la pantalla lo hubiera disparado.
    await page.waitForTimeout(1_000);
    expect(servidor.llamadas('/verify')).toHaveLength(1);
    await expect(page.getByTestId('error-enlace').filter({ hasText: /ACC-/ })).toHaveCount(0);
  });

  test('AC-04 E4.3 y (C5, C6): con una sesión anónima con reportes, `email_change` no avisa (misma persona); `recovery` y `email` avisan y exigen la casilla antes de continuar', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, {
      cuentas: [
        { email: CORREO, password: CONTRASENA },
        { email: CORREO_ALTA, password: CONTRASENA, confirmada: false },
      ],
      filas: historialSintetico().slice(0, 3),
    });
    const anonimo = servidor.agregarAnonimo();
    await prepararCiudadano(page, servidor, anonimo);

    const cambio = servidor.iniciarCambioCorreo(anonimo, CORREO_CONVERSION).tokenHash;
    await page.goto(confirmacionCon(cambio, 'email_change'));
    await expect(page.getByTestId('btn-continuar-enlace')).toBeEnabled();
    await expect(page.getByTestId('aviso-reemplazo-sesion'), 'misma persona: sin aviso').toHaveCount(0);

    for (const ruta of [recuperacionCon(servidor.emitir('recovery', CORREO).tokenHash), confirmacionCon(servidor.emitir('signup', CORREO_ALTA).tokenHash, 'email')]) {
      await abrirDeNuevo(page, ruta);
      await expect(page.getByTestId('aviso-reemplazo-sesion'), 'reemplaza la sesión anónima').toBeVisible();
      await expect(page.getByTestId('aviso-reemplazo-sesion')).toContainText(/\b3\b/);
      await expect(page.getByTestId('btn-continuar-enlace')).toBeDisabled();
      await page.getByTestId('chk-reemplazar-sesion').check();
      await expect(page.getByTestId('btn-continuar-enlace')).toBeEnabled();
    }
    expect(servidor.llamadas('/verify'), 'solo mirar no verifica').toEqual([]);
  });
});

// ══ Toma previa de la cuenta, fragmentos ajenos y reenvío de la conversión (auditoría T-13) ════════════
test.describe('B1 toma previa de la cuenta, sesión por fragmento y reenvío de la conversión (AC-05, AC-06, AC-07, AC-12, AC-17)', () => {
  test.skip(() => !CIUDADANA, 'Flujos del portal');
  test.skip(({ isMobile }) => !isMobile, 'Proyecto móvil (PWA)');

  const CLAVE_AJENA = 'Clave-De-Otra-Persona-9';

  test('alta legítima: tras el código, la app comprueba la contraseña del paso 1 (PUT /user con la actual) y, como es la de la cuenta, queda lista', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page);
    await prepararCiudadano(page, servidor);
    await page.goto('/crear-cuenta');
    await llenarAlta(page, CORREO_ALTA, CONTRASENA);
    await expect(paso(page, PANTALLA.crearCuenta)).toHaveAttribute('data-paso', 'codigo');
    await page.getByTestId(TID.inputCodigo).fill(servidor.ultimaEmision('signup', CORREO_ALTA)?.codigo ?? '');
    await page.getByTestId(TID.btnVerificarCodigo).click();
    await expect(paso(page, PANTALLA.crearCuenta)).toHaveAttribute('data-paso', 'listo');
    await expect(page.getByTestId('aviso-cuenta-lista')).toBeVisible();
    const comprobacion = servidor.llamadas('/user', 'PUT');
    expect(comprobacion).toHaveLength(1);
    expect(comprobacion[0]?.cuerpo?.['password'] === CONTRASENA && comprobacion[0]?.cuerpo?.['current_password'] === CONTRASENA, 'la contraseña del paso 1 como nueva y actual').toBe(true);
    expect(servidor.cierres(), 'la sesión sigue abierta').toEqual([]);
    expect((await sesionGuardada(page))?.user.id).toBe(servidor.porCorreo(CORREO_ALTA)?.uid);
  });

  test('toma previa por código: la re-alta de un correo registrado sin confirmar con otra contraseña no la cambia; tras el código, la sesión abierta por /verify no exige la actual y la comprobación deja la cuenta con la contraseña del paso 1', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO_ALTA, password: CLAVE_AJENA, confirmada: false }] });
    await prepararCiudadano(page, servidor);
    await page.goto('/crear-cuenta');
    await llenarAlta(page, CORREO_ALTA, CONTRASENA);
    await expect(paso(page, PANTALLA.crearCuenta)).toHaveAttribute('data-paso', 'codigo');
    expect(servidor.porCorreo(CORREO_ALTA)?.password === CLAVE_AJENA, 'la re-alta no cambia la contraseña').toBe(true);

    await page.getByTestId(TID.inputCodigo).fill(servidor.ultimaEmision('signup', CORREO_ALTA)?.codigo ?? '');
    await page.getByTestId(TID.btnVerificarCodigo).click();
    await expect(paso(page, PANTALLA.crearCuenta)).toHaveAttribute('data-paso', 'listo');
    await expect(page.getByTestId('aviso-cuenta-lista')).toBeVisible();
    const comprobacion = servidor.llamadas('/user', 'PUT');
    expect(comprobacion).toHaveLength(1);
    expect(comprobacion[0]?.cuerpo?.['password'] === CONTRASENA && comprobacion[0]?.cuerpo?.['current_password'] === CONTRASENA, 'la contraseña del paso 1 como nueva y actual').toBe(true);
    expect(servidor.porCorreo(CORREO_ALTA)?.password === CONTRASENA, 'la contraseña del primer registro deja de servir').toBe(true);
    expect(servidor.cierres(), 'la sesión sigue abierta').toEqual([]);
    expect(await textoCrudoVisible(page)).toEqual([]);
  });

  test('toma previa por enlace: la contraseña va antes de confirmar y «Confirmar y guardar» verifica y la guarda (la sesión abierta por /verify no exige la actual): la del primer registro deja de servir', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO_ALTA, password: CLAVE_AJENA, confirmada: false }] });
    const { tokenHash } = servidor.emitir('signup', CORREO_ALTA);
    await prepararCiudadano(page, servidor);
    await confirmarYGuardar(page, tokenHash, CONTRASENA);
    await expect(page.getByTestId(PANTALLA.confirmar)).toHaveAttribute('data-paso', 'listo');
    await expect(page.getByTestId('aviso-correo-confirmado')).toBeVisible();
    expect(escriturasAuth(servidor)).toEqual(['POST /verify', 'PUT /user']);
    expect(servidor.llamadas('/user', 'PUT')[0]?.cuerpo?.['current_password'] === CONTRASENA, 'la contraseña escrita como actual').toBe(true);
    expect(servidor.porCorreo(CORREO_ALTA)?.password === CONTRASENA, 'la contraseña del primer registro deja de servir').toBe(true);
    expect(servidor.porCorreo(CORREO_ALTA)?.confirmado).toBe(true);
    expect((await sesionGuardada(page))?.user.id).toBe(servidor.porCorreo(CORREO_ALTA)?.uid);
  });

  test('«¿No es tu cuenta? Cerrar sesión» en `listo` cierra la sesión que abrió el enlace (scope=local)', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO_ALTA, password: CONTRASENA, confirmada: false }] });
    const { tokenHash } = servidor.emitir('signup', CORREO_ALTA);
    await prepararCiudadano(page, servidor);
    await confirmarYGuardar(page, tokenHash, CONTRASENA);
    const pantalla = page.getByTestId(PANTALLA.confirmar);
    await expect(pantalla).toHaveAttribute('data-paso', 'listo');
    await page.getByTestId('btn-no-es-mi-cuenta').click();
    await expect(pantalla).toHaveAttribute('data-paso', 'cerrada');
    await expect(page.getByTestId('aviso-sesion-cerrada')).toBeVisible();
    await expect(page.getByTestId('lnk-entrar-tras-cierre')).toHaveAttribute('href', /^\/ingresar/);
    expect(escriturasAuth(servidor)).toEqual(['POST /verify', 'PUT /user', 'POST /logout?scope=local']);
    await expect.poll(() => sesionGuardada(page)).toBeNull();
    expect(await textoCrudoVisible(page)).toEqual([]);
  });

  test('intermedio `comprobar`: si guardar la contraseña falla, el correo queda confirmado, la cuenta abierta a la vista y «Reintentar» solo repite el PUT', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO_ALTA, password: CLAVE_AJENA, confirmada: false }] });
    servidor.fallas.fijarContrasena = ['error'];
    const { tokenHash } = servidor.emitir('signup', CORREO_ALTA);
    await prepararCiudadano(page, servidor);
    await confirmarYGuardar(page, tokenHash, CONTRASENA);
    const pantalla = page.getByTestId(PANTALLA.confirmar);
    await expect(pantalla).toHaveAttribute('data-paso', 'comprobar');
    await expect(page.getByTestId('form-reintentar-contrasena')).toBeVisible();
    await expect(page.getByTestId('error-comprobar-contrasena')).toContainText(/ACC-[A-Z-]+/);
    await expect(page.getByTestId('correo-cuenta-abierta')).toContainText('p***a@example.com');
    await expect(page.getByTestId('btn-no-es-mi-cuenta')).toBeVisible();
    await expect(campoContrasena(page, ID_CONTRASENA.comprobar), 'la contraseña sigue escrita para reintentar').toHaveValue(CONTRASENA);
    expect(await textoCrudoVisible(page)).toEqual([]);
    expect(servidor.porCorreo(CORREO_ALTA)?.confirmado, 'el correo ya quedó confirmado').toBe(true);
    expect(servidor.porCorreo(CORREO_ALTA)?.password === CLAVE_AJENA, 'la contraseña aún no se guardó').toBe(true);

    await page.getByTestId('btn-reintentar-comprobacion').click();
    await expect(pantalla).toHaveAttribute('data-paso', 'listo');
    expect(escriturasAuth(servidor), 'reintentar no vuelve a verificar').toEqual(['POST /verify', 'PUT /user', 'PUT /user']);
    expect(servidor.porCorreo(CORREO_ALTA)?.password === CONTRASENA).toBe(true);
    expect(servidor.cierres()).toEqual([]);
  });

  test('«¿No es tu cuenta?» en el intermedio cierra la sesión que abrió el enlace (scope=local) sin volver a guardar', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO_ALTA, password: CLAVE_AJENA, confirmada: false }] });
    servidor.fallas.fijarContrasena = ['error'];
    const { tokenHash } = servidor.emitir('signup', CORREO_ALTA);
    await prepararCiudadano(page, servidor);
    await confirmarYGuardar(page, tokenHash, CONTRASENA);
    const pantalla = page.getByTestId(PANTALLA.confirmar);
    await expect(pantalla).toHaveAttribute('data-paso', 'comprobar');
    await page.getByTestId('btn-no-es-mi-cuenta').click();
    await expect(pantalla).toHaveAttribute('data-paso', 'cerrada');
    await expect(page.getByTestId('aviso-sesion-cerrada')).toBeVisible();
    expect(escriturasAuth(servidor)).toEqual(['POST /verify', 'PUT /user', 'POST /logout?scope=local']);
    await expect.poll(() => sesionGuardada(page)).toBeNull();
  });

  test('una contraseña igual al correo (el correo solo se conoce al verificar) confirma sin guardar: intermedio con el error en su campo; otra contraseña y «Reintentar» la guardan', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO_ALTA, password: CLAVE_AJENA, confirmada: false }] });
    const { tokenHash } = servidor.emitir('signup', CORREO_ALTA);
    await prepararCiudadano(page, servidor);
    await confirmarYGuardar(page, tokenHash, CORREO_ALTA);
    const pantalla = page.getByTestId(PANTALLA.confirmar);
    await expect(pantalla).toHaveAttribute('data-paso', 'comprobar');
    await expect(page.getByTestId('error-contrasena-comprobar')).toContainText('ACC-CONTRASENA-COMUN');
    expect(escriturasAuth(servidor), 'confirma, pero esa contraseña no llega a Auth').toEqual(['POST /verify']);

    await campoContrasena(page, ID_CONTRASENA.comprobar).fill(CONTRASENA);
    await page.getByTestId('btn-reintentar-comprobacion').click();
    await expect(pantalla).toHaveAttribute('data-paso', 'listo');
    expect(escriturasAuth(servidor)).toEqual(['POST /verify', 'PUT /user']);
    expect(servidor.porCorreo(CORREO_ALTA)?.password === CONTRASENA).toBe(true);
  });

  test('salir antes de pulsar «Confirmar y guardar» no confirma nada: ni /verify ni /logout y sin sesión', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO_ALTA, password: CLAVE_AJENA, confirmada: false }] });
    const { tokenHash } = servidor.emitir('signup', CORREO_ALTA);
    await prepararCiudadano(page, servidor);
    await page.goto(confirmacionCon(tokenHash, 'email'));
    await campoContrasena(page, ID_CONTRASENA.comprobar).fill(CONTRASENA);
    await page.getByTestId('marca').click();
    await expect(page).toHaveURL(/\/$/);
    await page.waitForLoadState('networkidle');
    expect(escriturasAuth(servidor)).toEqual([]);
    expect(await sesionGuardada(page)).toBeNull();
    expect(servidor.porCorreo(CORREO_ALTA)?.confirmado, 'la cuenta sigue sin confirmar').toBe(false);
  });

  test('salir del intermedio `comprobar` navegando dentro de la app cierra la sesión que abrió el enlace (scope=local)', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO_ALTA, password: CLAVE_AJENA, confirmada: false }] });
    servidor.fallas.fijarContrasena = ['error'];
    const { tokenHash } = servidor.emitir('signup', CORREO_ALTA);
    await prepararCiudadano(page, servidor);
    await confirmarYGuardar(page, tokenHash, CONTRASENA);
    await expect(page.getByTestId(PANTALLA.confirmar)).toHaveAttribute('data-paso', 'comprobar');
    expect((await sesionGuardada(page))?.user.id, 'el enlace abrió la sesión de la cuenta').toBe(servidor.porCorreo(CORREO_ALTA)?.uid);
    await page.getByTestId('marca').click();
    await expect(page).toHaveURL(/\/$/);
    await expect.poll(() => escriturasAuth(servidor)).toEqual(['POST /verify', 'PUT /user', 'POST /logout?scope=local']);
    await expect.poll(() => sesionGuardada(page)).toBeNull();
  });

  test('salir con la acción en curso: la verificación y el guardado terminan en segundo plano y, con la contraseña guardada, la sesión sigue abierta', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO_ALTA, password: CLAVE_AJENA, confirmada: false }] });
    const { tokenHash } = servidor.emitir('signup', CORREO_ALTA);
    let soltar: () => void = () => undefined;
    servidor.retenerVerificar = new Promise<void>((resolver) => {
      soltar = resolver;
    });
    await prepararCiudadano(page, servidor);
    await confirmarYGuardar(page, tokenHash, CONTRASENA);
    await expect.poll(() => servidor.llamadas('/verify').length).toBe(1);
    await page.getByTestId('marca').click();
    await expect(page).toHaveURL(/\/$/);
    soltar();
    await expect.poll(() => servidor.porCorreo(CORREO_ALTA)?.password === CONTRASENA, { message: 'la contraseña quedó guardada' }).toBe(true);
    // Deja llegar un cierre si la página lo hubiera pedido.
    await page.waitForTimeout(1_000);
    expect(escriturasAuth(servidor), 'sin cierre: la contraseña quedó asegurada').toEqual(['POST /verify', 'PUT /user']);
    expect((await sesionGuardada(page))?.user.id).toBe(servidor.porCorreo(CORREO_ALTA)?.uid);
    await expect(page, 'nunca navega por su cuenta').toHaveURL(/\/$/);
  });

  test('salir con la acción en curso y el guardado falla: la sesión que abrió el enlace se cierra (scope=local) sin navegar', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO_ALTA, password: CLAVE_AJENA, confirmada: false }] });
    servidor.fallas.fijarContrasena = ['error'];
    const { tokenHash } = servidor.emitir('signup', CORREO_ALTA);
    let soltar: () => void = () => undefined;
    servidor.retenerVerificar = new Promise<void>((resolver) => {
      soltar = resolver;
    });
    await prepararCiudadano(page, servidor);
    await confirmarYGuardar(page, tokenHash, CONTRASENA);
    await expect.poll(() => servidor.llamadas('/verify').length).toBe(1);
    await page.getByTestId('marca').click();
    await expect(page).toHaveURL(/\/$/);
    soltar();
    await expect.poll(() => escriturasAuth(servidor)).toEqual(['POST /verify', 'PUT /user', 'POST /logout?scope=local']);
    await expect.poll(() => sesionGuardada(page)).toBeNull();
    await expect(page, 'nunca navega por su cuenta').toHaveURL(/\/$/);
  });

  test('/crear-cuenta: si guardar la contraseña falla tras el código, «Crear una contraseña nueva» lleva a protegerla: sesión local cerrada, correo prellenado fuera de la URL y contraseña nueva por código', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO_ALTA, password: CLAVE_AJENA, confirmada: false }] });
    servidor.fallas.fijarContrasena = ['red'];
    await prepararCiudadano(page, servidor);
    await page.goto('/crear-cuenta');
    await llenarAlta(page, CORREO_ALTA, CONTRASENA);
    await expect(paso(page, PANTALLA.crearCuenta)).toHaveAttribute('data-paso', 'codigo');
    await page.getByTestId(TID.inputCodigo).fill(servidor.ultimaEmision('signup', CORREO_ALTA)?.codigo ?? '');
    await page.getByTestId(TID.btnVerificarCodigo).click();
    await expect(paso(page, PANTALLA.crearCuenta)).toHaveAttribute('data-paso', 'comprobar');
    await expect(page.getByTestId('error-comprobar-cuenta')).toContainText('ACC-RED');

    await page.getByTestId('btn-crear-contrasena-nueva').click();
    await expect(page).toHaveURL(/\/recuperar-contrasena$/);
    await expect(page.getByTestId('aviso-proteger-cuenta')).toBeVisible();
    const correo = page.getByTestId('input-correo-recuperar');
    await expect(correo).toHaveValue(CORREO_ALTA);
    await expect(correo).toHaveJSProperty('readOnly', true);
    await expect(page.getByTestId('btn-editar-correo-recuperar')).toBeVisible();
    expect(decodeURIComponent(page.url()).includes(CORREO_ALTA), 'el correo no viaja en la URL').toBe(false);
    expect(servidor.cierres()).toEqual(['local']);
    await expect.poll(() => sesionGuardada(page)).toBeNull();
    expect(servidor.llamadas('/recover'), 'enviar el código lo decide la persona').toEqual([]);

    // El código lo recibe solo quien tiene el buzón: la contraseña nueva reemplaza la del primer registro.
    await page.getByTestId('btn-enviar-recuperacion').click();
    await expect(page.getByTestId('input-codigo-recuperar')).toBeVisible();
    expect(servidor.llamadas('/recover').map((p) => p.cuerpo?.['email'])).toEqual([CORREO_ALTA]);
    await page.getByTestId('input-codigo-recuperar').fill(servidor.ultimaEmision('recovery', CORREO_ALTA)?.codigo ?? '');
    await campoContrasena(page, ID_CONTRASENA.recuperar).fill(CONTRASENA_NUEVA);
    await page.getByTestId('btn-cambiar-contrasena-codigo').click();
    await expect(page.getByTestId('aviso-contrasena-cambiada')).toBeVisible();
    expect(servidor.llamadas('/user', 'PUT').at(-1)?.cuerpo, 'la sesión de recuperación no pide la actual').not.toHaveProperty('current_password');
    expect(servidor.porCorreo(CORREO_ALTA)?.password === CONTRASENA_NUEVA, 'la contraseña del primer registro deja de servir').toBe(true);
    expect(servidor.cierres(), 'y sus demás sesiones quedan revocadas').toEqual(['local', 'others']);
  });

  test('/crear-cuenta: salir en `comprobar` (la contraseña no se pudo guardar) cierra la sesión que abrió el código (scope=local)', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO_ALTA, password: CLAVE_AJENA, confirmada: false }] });
    servidor.fallas.fijarContrasena = ['red'];
    await prepararCiudadano(page, servidor);
    await page.goto('/crear-cuenta');
    await llenarAlta(page, CORREO_ALTA, CONTRASENA);
    await expect(paso(page, PANTALLA.crearCuenta)).toHaveAttribute('data-paso', 'codigo');
    await page.getByTestId(TID.inputCodigo).fill(servidor.ultimaEmision('signup', CORREO_ALTA)?.codigo ?? '');
    await page.getByTestId(TID.btnVerificarCodigo).click();
    await expect(paso(page, PANTALLA.crearCuenta)).toHaveAttribute('data-paso', 'comprobar');
    expect((await sesionGuardada(page))?.user.id, 'el código abrió la sesión de la cuenta').toBe(servidor.porCorreo(CORREO_ALTA)?.uid);
    await page.getByTestId('marca').click();
    await expect(page).toHaveURL(/\/$/);
    await expect.poll(() => servidor.cierres()).toEqual(['local']);
    await expect.poll(() => sesionGuardada(page)).toBeNull();
  });

  test('AC-04 E4.2 en los enlaces y la recuperación: con otra cuenta con correo abierta, aviso informativo que la nombra enmascarada, sin casilla; al continuar queda la cuenta del enlace', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, {
      cuentas: [
        { email: CORREO, password: CONTRASENA },
        { email: CORREO_ALTA, password: CONTRASENA, confirmada: false },
        { email: CORREO_OTRA, password: CONTRASENA_NUEVA },
      ],
    });
    await prepararCiudadano(page, servidor, servidor.porCorreo(CORREO_OTRA)?.uid);
    const avisoOtra = page.getByTestId('aviso-otra-cuenta');
    const confirmar = confirmacionCon(servidor.emitir('signup', CORREO_ALTA).tokenHash, 'email');
    for (const ruta of [confirmar, '/recuperar-contrasena']) {
      await abrirDeNuevo(page, ruta);
      await expect(avisoOtra, ruta).toContainText('o***a@example.com');
      await expect(avisoOtra, ruta).toContainText('se cerrará');
      await expect(page.getByTestId('chk-reemplazar-sesion'), `${ruta}: sin casilla`).toHaveCount(0);
    }
    await expect(page.getByTestId('btn-enviar-recuperacion')).toBeEnabled();

    await abrirDeNuevo(page, recuperacionCon(servidor.emitir('recovery', CORREO).tokenHash));
    await expect(avisoOtra).toContainText('o***a@example.com');
    await expect(page.getByTestId('chk-reemplazar-sesion')).toHaveCount(0);
    await expect(page.getByTestId('btn-continuar-enlace')).toBeEnabled();
    expect(servidor.llamadas('/verify'), 'solo mirar no verifica').toEqual([]);
    await page.getByTestId('btn-continuar-enlace').click();
    await expect(page.getByTestId('btn-guardar-contrasena')).toBeVisible();
    await expect.poll(async () => (await sesionGuardada(page))?.user.id, { message: 'la cuenta del enlace reemplaza a la otra' }).toBe(servidor.porCorreo(CORREO)?.uid);
    expect(servidor.llamadas('/verify')).toHaveLength(1);
  });

  test('un #access_token ajeno en la URL no crea sesión: la app no lo procesa ni pide el usuario de ese token', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO_OTRA, password: CONTRASENA }] });
    const ajena = servidor.sesionPersistida(servidor.porCorreo(CORREO_OTRA)?.uid ?? '');
    await prepararCiudadano(page, servidor);
    const fragmento = new URLSearchParams({
      access_token: ajena.access_token,
      refresh_token: ajena.refresh_token,
      expires_in: '3600',
      expires_at: String(ajena.expires_at),
      token_type: 'bearer',
      type: 'magiclink',
    }).toString();
    for (const ruta of ['/', '/mi-cuenta', '/ingresar']) {
      await abrirDeNuevo(page, `${ruta}#${fragmento}`);
      await expect(page.locator('main [data-testid^="pantalla-"]').first(), ruta).toBeVisible();
      await page.waitForLoadState('networkidle');
      expect(await sesionGuardada(page), `${ruta}: sin sesión`).toBeNull();
    }
    expect(servidor.llamadas('/user', 'GET'), 'nadie pidió el usuario del token ajeno').toEqual([]);
    expect(servidor.escrituras()).toEqual([]);
  });

  test('«Reenviar código» en la conversión vuelve a pedir el cambio de correo (PUT /user), no POST /resend; el código nuevo convierte la sesión', async ({ page }) => {
    await page.clock.install();
    const servidor = await interceptarAuthCredenciales(page, { filas: historialSintetico().slice(0, 2) });
    const anonimo = servidor.agregarAnonimo();
    await prepararCiudadano(page, servidor, anonimo);
    await page.goto('/crear-cuenta');
    await llenarAlta(page, CORREO_CONVERSION, CONTRASENA);
    await expect(paso(page, PANTALLA.crearCuenta)).toHaveAttribute('data-paso', 'codigo');
    expect(servidor.llamadas('/user', 'PUT')).toHaveLength(1);

    await page.clock.runFor(61_000);
    await page.getByTestId('btn-reenviar-codigo').click();
    await expect.poll(() => servidor.llamadas('/user', 'PUT').length).toBe(2);
    expect(servidor.llamadas('/user', 'PUT')[1]?.cuerpo?.['email']).toBe(CORREO_CONVERSION);
    expect(servidor.llamadas('/resend'), 'una sesión anónima no tiene correo actual: /resend no enviaría nada').toEqual([]);

    await page.getByTestId(TID.inputCodigo).fill(servidor.ultimaEmision('email_change', CORREO_CONVERSION)?.codigo ?? '');
    await page.getByTestId(TID.btnVerificarCodigo).click();
    await expect(page.getByTestId('aviso-cuenta-lista')).toContainText('Tus 2 reportes quedaron guardados con tu cuenta');
    expect((await sesionGuardada(page))?.user.id).toBe(anonimo);
  });
});

// ══ /mi-cuenta ════════════════════════════════════════════════════════════════════════════
test.describe('B1 /mi-cuenta: contraseña y sesiones (AC-09, AC-10)', () => {
  test.skip(() => !CIUDADANA, 'La superficie backoffice no tiene /mi-cuenta');

  test('AC-09 E9.1: cambiar con la actual correcta → PUT {password, current_password}, «Cerramos tu sesión en los demás dispositivos» y cierre `others`; axe tres modos', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'Proyecto móvil');
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA }] });
    const uid = servidor.porCorreo(CORREO)?.uid ?? '';
    await prepararCiudadano(page, servidor, uid);
    await page.goto('/mi-cuenta');
    await expect(page.getByTestId(PANTALLA.miCuenta)).toBeVisible();
    const actual = page.getByTestId('input-contrasena-actual');
    const nueva = page.getByTestId('input-contrasena-nueva');
    await expect(actual).toHaveAttribute('autocomplete', 'current-password');
    await expect(nueva).toHaveAttribute('autocomplete', 'new-password');
    await expect(page.getByTestId(TID.formCodigo), 'Mi cuenta no tiene formularios de código').toHaveCount(0);
    expect(await violacionesTresModos(page)).toEqual([]);

    await actual.fill(CONTRASENA);
    await nueva.fill(CONTRASENA_NUEVA);
    await page.getByTestId('btn-cambiar-contrasena').click();
    await expect(page.getByTestId(PANTALLA.miCuenta)).toContainText('Cerramos tu sesión en los demás dispositivos');
    const cambios = servidor.llamadas('/user', 'PUT');
    expect(cambios).toHaveLength(1);
    expect(cambios[0]?.cuerpo?.['password'] === CONTRASENA_NUEVA && cambios[0]?.cuerpo?.['current_password'] === CONTRASENA, 'nueva y actual').toBe(true);
    expect(servidor.cierres()).toEqual(['others']);
    expect(servidor.usuario(uid)?.password === CONTRASENA_NUEVA).toBe(true);
    expect((await sesionGuardada(page))?.user.id, 'la sesión de este dispositivo sigue abierta').toBe(uid);
  });

  test('AC-09 E9.2, AC-12: la actual incorrecta (`current_password_invalid`) → ACC-CONTRASENA-ACTUAL con enlace a la recuperación; nada cambia', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'Proyecto móvil');
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA }] });
    const uid = servidor.porCorreo(CORREO)?.uid ?? '';
    await prepararCiudadano(page, servidor, uid);
    await page.goto('/mi-cuenta');
    await page.getByTestId('input-contrasena-actual').fill('No-Es-La-Actual-3');
    await page.getByTestId('input-contrasena-nueva').fill(CONTRASENA_NUEVA);
    await page.getByTestId('btn-cambiar-contrasena').click();
    const pantalla = page.getByTestId(PANTALLA.miCuenta);
    await expect(pantalla).toContainText('ACC-CONTRASENA-ACTUAL');
    await expect(pantalla.locator('a[href^="/recuperar-contrasena"]').first()).toBeVisible();
    const error = await errorDelCampo(page.getByTestId('input-contrasena-actual'));
    expect(error.invalido).toBe('true');
    expect(error.descripcion).toContain('ACC-CONTRASENA-ACTUAL');
    expect(servidor.cierres()).toEqual([]);
    expect(servidor.usuario(uid)?.password === CONTRASENA).toBe(true);
    expect(await textoCrudoVisible(page)).toEqual([]);
  });

  test('AC-09 E9.3: «Cerrar sesión» → POST /logout?scope=local y nada más', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA }] });
    await prepararCiudadano(page, servidor, servidor.porCorreo(CORREO)?.uid);
    await page.goto('/mi-cuenta');
    await page.getByTestId(TID.btnCerrarSesion).click();
    await expect.poll(() => servidor.cierres()).toEqual(['local']);
    await expect.poll(() => sesionGuardada(page)).toBeNull();
    expect(servidor.cierres(), 'nunca global por defecto').toEqual(['local']);
  });

  test('AC-09 E9.3: «Cerrar sesión en todos los dispositivos» pide confirmación; cancelar no llama a Auth; confirmar → scope=global', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA }] });
    await prepararCiudadano(page, servidor, servidor.porCorreo(CORREO)?.uid);
    await page.goto('/mi-cuenta');
    const todos = page.getByTestId('btn-cerrar-sesion-todos');
    await todos.click();
    await expect(page.getByTestId('dialogo-confirmacion')).toBeVisible();
    expect(await violacionesTresModos(page)).toEqual([]);
    await page.getByTestId('dialogo-cancelar').click();
    await expect(page.getByTestId('dialogo-confirmacion')).toHaveCount(0);
    expect(servidor.cierres(), 'cancelar no cierra nada').toEqual([]);

    await todos.click();
    await page.getByTestId('dialogo-confirmar').click();
    await expect.poll(() => servidor.cierres()).toEqual(['global']);
    await expect.poll(() => sesionGuardada(page)).toBeNull();
  });

  test('AC-09 E9.3: si Auth falla al cerrar en todos, este dispositivo queda fuera y el aviso dice que los demás siguen abiertos y cómo cerrarlos, sin texto crudo', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA }] });
    servidor.fallas.cerrarSesion = ['global'];
    await prepararCiudadano(page, servidor, servidor.porCorreo(CORREO)?.uid);
    await page.goto('/mi-cuenta');
    await page.getByTestId('btn-cerrar-sesion-todos').click();
    await page.getByTestId('dialogo-confirmar').click();
    const aviso = page.getByTestId('aviso-salida-cuenta');
    await expect(aviso).toContainText('Cerramos tu sesión en este dispositivo, pero no pudimos cerrarla en los demás');
    await expect(aviso).toContainText('cambia tu contraseña');
    expect(servidor.cierres()).toEqual(['global']);
    expect(await sesionGuardada(page), 'auth-js borra la sesión local aunque Auth falle').toBeNull();
    await expect(page.getByTestId('estado-cuenta')).toHaveAttribute('data-estado', 'sin_sesion');
    expect(await textoCrudoVisible(page)).toEqual([]);
  });

  test('AC-09 E9.4: explica cómo pedir la eliminación de la cuenta; el personal ve «Ir al backoffice»', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO_VALIDADOR, password: CONTRASENA, rol: 'validador' }] });
    await prepararCiudadano(page, servidor, servidor.porCorreo(CORREO_VALIDADOR)?.uid);
    await page.goto('/mi-cuenta');
    const pantalla = page.getByTestId(PANTALLA.miCuenta);
    await expect(pantalla).toContainText(/elimina/i);
    await expect(pantalla.getByTestId('btn-ir-backoffice')).toBeVisible();
  });

  test('AC-10: /mi-cuenta sin sesión no crea sesión, no tiene formularios de código y enlaza a ingresar y crear cuenta', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page);
    await prepararCiudadano(page, servidor);
    await page.goto('/mi-cuenta');
    const pantalla = page.getByTestId(PANTALLA.miCuenta);
    await expect(pantalla).toBeVisible();
    await expect(pantalla.locator('a[href^="/ingresar"]').first()).toBeVisible();
    await expect(pantalla.locator('a[href^="/crear-cuenta"]').first()).toBeVisible();
    await expect(page.getByTestId(TID.formCodigo)).toHaveCount(0);
    await expect(page.getByTestId('form-entrar-cuenta')).toHaveCount(0);
    await page.waitForLoadState('networkidle');
    expect(servidor.escrituras(), 'abrir /mi-cuenta no llama a Auth').toEqual([]);
    expect(await sesionGuardada(page)).toBeNull();
  });
});

// ══ Puntos de entrada y cabecera ══════════════════════════════════════════════════════════
test.describe('B1 puntos de entrada: portada, historial y cabecera (AC-10)', () => {
  test.skip(() => !CIUDADANA, 'La superficie backoffice no tiene interfaz ciudadana');

  test('AC-10 E10.1: portada sin sesión → «Iniciar sesión» y «Crear cuenta» (enlaces) y ningún POST /auth/v1/* al abrir', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page);
    await prepararCiudadano(page, servidor);
    await page.goto('/', { waitUntil: 'networkidle' });
    const ingresar = page.getByTestId('lnk-ingresar-portada');
    const crear = page.getByTestId('lnk-crear-cuenta-portada');
    await expect(ingresar).toHaveText(/Iniciar sesión/);
    await expect(ingresar).toHaveAttribute('href', /^\/ingresar/);
    await expect(crear).toHaveText(/Crear cuenta/);
    await expect(crear).toHaveAttribute('href', /^\/crear-cuenta/);
    await expect(page.getByTestId('input-correo-portada'), 'la portada no pide el correo: enlaza a las pantallas de acceso').toHaveCount(0);
    await esperarReposo(page);
    expect(servidor.escrituras()).toEqual([]);
    expect(await sesionGuardada(page)).toBeNull();
  });

  test('AC-10 E10.2: sesión anónima en la portada → «Crea tu cuenta para conservar tus 7 reportes» y «Ya tengo cuenta»', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { filas: historialSintetico() });
    await prepararCiudadano(page, servidor, servidor.agregarAnonimo());
    await page.goto('/');
    const panel = page.getByTestId('panel-acceso');
    await expect(panel).toContainText('Crea tu cuenta para conservar tus 7 reportes');
    await expect(panel.getByRole('link', { name: /Ya tengo cuenta/ })).toHaveAttribute('href', /^\/ingresar/);
    await expect(panel.locator('a[href^="/crear-cuenta"]').first()).toBeVisible();
    expect(servidor.escrituras(), 'sin otra sesión').toEqual([]);
  });

  test('AC-10 E10.4: sesión anónima en Mis reportes y en el detalle → invitación a crear cuenta; con cuenta, no', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { filas: historialSintetico(), cuentas: [{ email: CORREO, password: CONTRASENA }] });
    await prepararCiudadano(page, servidor, servidor.agregarAnonimo());
    for (const ruta of ['/mis-reportes', `/mis-reportes/${REPORTE.enRevision}`]) {
      await page.goto(ruta);
      const invitacion = page.getByTestId('invitacion-cuenta');
      await expect(invitacion, ruta).toBeVisible();
      await expect(invitacion.getByTestId('lnk-crear-cuenta-invitacion')).toHaveAttribute('href', /^\/crear-cuenta/);
      await expect(invitacion.getByTestId('lnk-ingresar-invitacion')).toHaveAttribute('href', /^\/ingresar/);
    }
    expect(await violacionesTresModos(page)).toEqual([]);

    await page.evaluate(([clave, valor]) => localStorage.setItem(clave, valor), [
      CLAVE_SESION,
      JSON.stringify(servidor.sesionPersistida(servidor.porCorreo(CORREO)?.uid ?? '')),
    ] as const);
    await page.goto('/mis-reportes');
    await expect(page.getByTestId(PANTALLA.misReportes)).toBeVisible();
    await expect(page.getByTestId('invitacion-cuenta'), 'con cuenta no se invita').toHaveCount(0);
  });

  test('AC-10 E10.4: /reportar sigue creando la sesión anónima sin preguntar', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'La captura es de la PWA móvil');
    const servidor = await interceptarAuthCredenciales(page);
    await sembrarDecisionPrivacidad(page);
    await interceptarCaptura(page, { vigente: avisoSintetico('e2e-v1') });
    await page.goto('/reportar');
    await expect(page.getByTestId('paso-consentimiento')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('aviso-reemplazo-sesion')).toHaveCount(0);
    await expect(page.getByTestId('invitacion-cuenta')).toHaveCount(0);
    await page.getByTestId('btn-consentir').click();
    await expect.poll(() => servidor.altasAnonimas().length).toBe(1);
    expect(servidor.llamadas('/signup').length, 'ninguna alta con correo').toBe(1);
    expect((await sesionGuardada(page))?.user.is_anonymous).toBe(true);
  });

  test('AC-10 E10.3: en escritorio la cabecera dice «Ingresar» sin sesión y «Mi cuenta» con cuenta', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Escritorio');
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA }] });
    await prepararCiudadano(page, servidor);
    await page.goto('/');
    const ingresar = page.locator('header').getByTestId('btn-cabecera-ingresar');
    await expect(ingresar).toBeVisible();
    await expect(ingresar).toContainText('Ingresar');
    await ingresar.click();
    await expect(page).toHaveURL(/\/ingresar(\?|$)/);

    await page.evaluate(([clave, valor]) => localStorage.setItem(clave, valor), [
      CLAVE_SESION,
      JSON.stringify(servidor.sesionPersistida(servidor.porCorreo(CORREO)?.uid ?? '')),
    ] as const);
    await page.goto('/');
    const cuenta = page.locator('header').getByTestId('btn-cabecera-cuenta');
    await expect(cuenta).toContainText('Mi cuenta');
    await expect(page.locator('header').getByTestId('btn-cabecera-ingresar')).toHaveCount(0);
    await cuenta.click();
    await expect(page).toHaveURL(/\/mi-cuenta$/);
  });
});

test.describe('B1 cabecera a 320 px (AC-10 E10.3)', () => {
  test.use({ viewport: { width: 320, height: 720 } });
  test.skip(() => !CIUDADANA, 'La superficie backoffice no tiene interfaz ciudadana');
  test.skip(({ isMobile }) => !isMobile, 'La cabecera de 320 px es la de la PWA móvil');

  for (const perfil of ['sin_sesion', 'anonima', 'con_cuenta'] as const) {
    test(`${perfil}: botón de solo ícono con nombre accesible, en el hueco reservado, sin salto ni desplazamiento horizontal`, async ({ page }) => {
      const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA }] });
      const uid = perfil === 'anonima' ? servidor.agregarAnonimo() : perfil === 'con_cuenta' ? servidor.porCorreo(CORREO)?.uid : undefined;
      await prepararCiudadano(page, servidor, uid);
      await retenerReposo(page);
      await page.goto('/');
      await expect(page.getByTestId('marca')).toBeVisible();
      await expect(page.locator(SELECTOR_RESERVA_CUENTA), 'hueco reservado mientras carga').toBeAttached();
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const antes = await cajasCabecera(page);
      const hueco = await cajaDe(page, SELECTOR_RESERVA_CUENTA);
      await empezarAMedirSaltos(page);
      await liberarReposo(page);

      const testid = perfil === 'con_cuenta' ? 'btn-cabecera-cuenta' : 'btn-cabecera-ingresar';
      const boton = page.locator('header').getByTestId(testid);
      await expect(boton).toBeVisible();
      await expect(boton).toHaveAccessibleName(perfil === 'con_cuenta' ? /Mi cuenta/ : /Ingresar/);
      const caja = await boton.boundingBox();
      expect(caja?.width ?? 0, 'solo el ícono').toBeLessThanOrEqual(56);
      expect(await ladoMenor(boton), 'objetivo táctil').toBeGreaterThanOrEqual(43.5);
      await page.waitForTimeout(500);
      expect(await cajaDe(page, `header [data-testid="${testid}"]`), 'el botón ocupa exactamente su hueco').toEqual(hueco);
      expect(await cajasCabecera(page), 'la cabecera no se mueve al llegar el botón').toEqual(antes);
      expect(await saltoCabecera(page), 'sin desplazamiento de diseño en la cabecera').toBeLessThanOrEqual(0.001);
      expect(await anchoDelDocumento(page), 'sin desplazamiento horizontal a 320 px').toBeLessThanOrEqual(320);
      expect(servidor.escrituras()).toEqual([]);
    });
  }

  test('personal: la cabecera muestra «Ir al backoffice» en lugar de «Ingresar»/«Mi cuenta»', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO_VALIDADOR, password: CONTRASENA, rol: 'validador' }] });
    await prepararCiudadano(page, servidor, servidor.porCorreo(CORREO_VALIDADOR)?.uid);
    await page.goto('/');
    await expect(page.locator('header').getByTestId('btn-ir-backoffice')).toBeVisible();
    await expect(page.locator('header').getByTestId('btn-ir-backoffice')).toHaveAccessibleName(/Ir al backoffice/);
    await expect(page.locator('header').getByTestId('btn-cabecera-ingresar')).toHaveCount(0);
    await expect(page.locator('header').getByTestId('btn-cabecera-cuenta')).toHaveCount(0);
    expect(await anchoDelDocumento(page)).toBeLessThanOrEqual(320);
  });
});

test.describe('B1 recibo de /reportar: invitación a crear cuenta (AC-10 E10.4)', () => {
  test.use({ permissions: ['camera', 'geolocation'], geolocation: { latitude: 6.2442, longitude: -75.5812, accuracy: 12 } });
  test.skip(() => !CIUDADANA, 'La superficie backoffice no tiene captura');
  test.skip(({ browserName }) => browserName !== 'chromium', 'La cámara falsa es de Chromium');
  test.skip(({ isMobile }) => !isMobile, 'La captura es de la PWA móvil');

  test('una captura anónima enviada muestra la invitación a crear cuenta en el recibo', async ({ page }) => {
    const servidor = await interceptarAuthCredenciales(page);
    await prepararCiudadano(page, servidor, servidor.agregarAnonimo());
    const aviso = avisoSintetico('e2e-v1');
    await interceptarCaptura(page, { vigente: aviso });
    await page.goto('/reportar');
    await aceptarAviso(page, aviso);
    await tomarFotoYRevisar(page);
    await page.getByTestId('btn-enviar').click();
    await expect(page.getByTestId('recibo-reporte')).toHaveAttribute('data-envio', 'enviado', { timeout: 30_000 });
    const invitacion = page.getByTestId('invitacion-cuenta');
    await expect(invitacion).toBeVisible();
    await expect(invitacion.getByTestId('lnk-crear-cuenta-invitacion')).toHaveAttribute('href', /^\/crear-cuenta/);
    expect(servidor.altasAnonimas(), 'reutiliza la sesión anónima').toEqual([]);
  });
});

// ══ Transversal: las cinco pantallas ══════════════════════════════════════════════════════
test.describe('B1 las cinco pantallas de credenciales: privacidad y accesibilidad (AC-13 E13.4, AC-14)', () => {
  test.skip(() => !CIUDADANA, 'La superficie backoffice solo tiene la recuperación y los enlaces: se cubren arriba');

  for (const ruta of RUTAS_CREDENCIALES) {
    test(`${ruta}: sin cookies, almacenamiento declarado, sin asistente, sin Auth al abrir y axe tres modos`, async ({ page, context }) => {
      const servidor = await interceptarAuthCredenciales(page, { cuentas: [{ email: CORREO, password: CONTRASENA, confirmada: ruta !== '/confirmar-correo' }] });
      await prepararCiudadano(page, servidor);
      const destino =
        ruta === '/restablecer-contrasena'
          ? recuperacionCon(servidor.emitir('recovery', CORREO).tokenHash)
          : ruta === '/confirmar-correo'
            ? confirmacionCon(servidor.emitir('signup', CORREO).tokenHash, 'email')
            : ruta;
      if (API_URL) {
        // Control: el lanzador existe en la portada de este build.
        await page.goto('/');
        await expect(page.getByTestId('btn-asistente')).toBeVisible();
      } else {
        test.info().annotations.push({ type: 'asistente', description: 'El build no define PUBLIC_API_URL: el lanzador no existe en ninguna ruta' });
      }
      const peticionesAntes = servidor.peticiones.length;
      const abortadasAntes = servidor.abortadas.length;
      await page.goto(destino);
      await expect(page.locator('main')).toBeAttached();
      await expect(page.locator('main [data-testid^="pantalla-"]').first()).toBeVisible();
      await page.waitForLoadState('networkidle');
      await esperarReposo(page);

      await expect(page.getByTestId('btn-asistente'), 'sin asistente en las pantallas de credenciales').toHaveCount(0);
      expect(await page.evaluate(() => document.cookie), 'document.cookie vacío').toBe('');
      expect(await context.cookies(page.url()), 'ninguna cookie del sitio').toEqual([]);
      expect(await almacenamientoNoDeclarado(page), 'todo lo guardado está en el registro').toEqual([]);
      const escrituras = servidor.peticiones.slice(peticionesAntes).filter((p) => p.metodo !== 'GET');
      expect(escrituras, 'abrir la pantalla no escribe en Auth').toEqual([]);
      expect(servidor.abortadas.slice(abortadasAntes), 'ninguna escritura en PostgREST ni Storage').toEqual([]);
      expect(await violacionesTresModos(page)).toEqual([]);
    });
  }

  test('AC-13 E13.4: con la medición permitida, estas rutas viajan como `otra` (o no viajan) y ningún lote lleva el token, el correo ni la contraseña', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'Proyecto móvil');
    const servidor = await interceptarAuthCredenciales(page, {
      cuentas: [
        { email: CORREO, password: CONTRASENA },
        { email: CORREO_ALTA, password: CONTRASENA, confirmada: false },
      ],
    });
    const confirmacion = servidor.emitir('signup', CORREO_ALTA).tokenHash;
    await sembrarDecisionPrivacidad(page, DECISION_MEDICION_VIGENTE);

    const visitar = async (ruta: string, acciones: () => Promise<void> = async () => undefined) => {
      await page.goto(ruta);
      await expect(page.locator('main [data-testid^="pantalla-"]').first()).toBeVisible();
      await acciones();
      await ocultarPagina(page);
      await page.waitForTimeout(800);
      await mostrarPagina(page);
    };
    await visitar('/');
    await visitar('/ingresar', async () => {
      await page.getByTestId('input-correo-ingresar').fill(CORREO);
      await campoContrasena(page, ID_CONTRASENA.ingresar).fill(CONTRASENA);
    });
    await visitar('/crear-cuenta', async () => {
      await page.getByTestId(TID.inputCorreoCrearCuenta).fill(CORREO_ALTA);
    });
    await visitar('/recuperar-contrasena', async () => pedirRecuperacion(page, CORREO));
    // El enlace se emite después: como en Auth, cada correo de recuperación anula el anterior.
    const recuperacion = servidor.emitir('recovery', CORREO).tokenHash;
    await visitar(recuperacionCon(recuperacion), async () => {
      await page.getByTestId('btn-continuar-enlace').click();
      await campoContrasena(page, ID_CONTRASENA.enlace).fill(CONTRASENA_NUEVA);
    });
    await visitar(confirmacionCon(confirmacion, 'email'));

    await expect.poll(() => lotesMedidos(servidor).flatMap((l) => l.eventos.map((e) => e.ruta)), { message: 'control: la medición está activa' }).toContain('/');
    for (const envio of servidor.medicion) {
      const resultado = validadorEventos.validate((JSON.parse(envio.cuerpo) as { p_lote?: unknown }).p_lote);
      expect(resultado.valid, `eventos_uso.v1: ${JSON.stringify(resultado.errors.slice(0, 3))}`).toBe(true);
      expect(envio.url.includes('?'), 'la RPC de medición sin parámetros').toBe(false);
      for (const prohibido of [recuperacion, confirmacion, CORREO, CORREO_ALTA, CONTRASENA, CONTRASENA_NUEVA, 'token_hash', 'example.com']) {
        expect(envio.cuerpo.includes(prohibido), `el lote no lleva «${prohibido.slice(0, 10)}…»`).toBe(false);
      }
    }
    const rutas = new Set(lotesMedidos(servidor).flatMap((l) => l.eventos.map((e) => e.ruta)));
    expect([...rutas].filter((r) => !(RUTAS_MEDIDAS as readonly string[]).includes(r)), 'solo patrones de la lista cerrada').toEqual([]);
    expect([...rutas].filter((r) => (RUTAS_CREDENCIALES as readonly string[]).includes(r)), 'las rutas de credenciales viajan como `otra`').toEqual([]);
    expect(await page.evaluate(() => document.cookie)).toBe('');
  });
});
