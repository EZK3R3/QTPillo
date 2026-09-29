/**
 * Textos y datos del Centro de privacidad (R2.6, R2.7). Lógica pura: sin Angular ni `window`. Los textos siguen la
 * Política de tratamiento de datos personales publicada en `/privacidad/politica`.
 */
import type { TipoSesion } from '../../compartido/privacidad/exportar-copia.logica';
import { formatoBytes } from '../../compartido/privacidad/inventario.logica';
import type { DecisionPrivacidad } from '../../compartido/privacidad/privacidad.logica';
import type { DatosConfirmacion } from '../../compartido/ui/dialogo-confirmacion.component';

export type EstadoEleccion = 'pendiente' | 'permitida' | 'solo_necesario' | 'gpc';

export function estadoEleccion(decision: DecisionPrivacidad | null, gpc: boolean): EstadoEleccion {
  if (gpc) return 'gpc';
  if (!decision) return 'pendiente';
  return decision.medicion ? 'permitida' : 'solo_necesario';
}

const FECHA_LARGA = new Intl.DateTimeFormat('es-CO', { dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Bogota' });

/** «27 de septiembre de 2026 a las 3:15 p. m.» en la hora de Colombia; un instante ilegible se devuelve tal cual. */
export function fechaLarga(iso: string): string {
  const fecha = new Date(iso);
  return Number.isNaN(fecha.getTime()) ? iso : FECHA_LARGA.format(fecha);
}

/** Qué dice «Tu elección»: la decisión vigente con su fecha y la versión de la política, o por qué no se pregunta. */
export function textoEleccion(decision: DecisionPrivacidad | null, gpc: boolean): string {
  if (gpc) {
    return 'Tu navegador pide no ser rastreado mediante el Control Global de Privacidad (GPC): la medición está apagada y no te preguntamos.';
  }
  if (!decision) return 'Todavía no has decidido. Mientras no decidas, no medimos nada.';
  const cuando = `el ${fechaLarga(decision.decidido_en)}, con la versión ${decision.version_politica} de la Política de privacidad`;
  return decision.medicion ? `Permitiste la medición anónima ${cuando}.` : `Elegiste solo lo necesario ${cuando}: no medimos nada.`;
}

/** Qué se mide, solo con permiso (Política, «Medición anónima de uso»). */
export const MEDIMOS: readonly string[] = [
  'Qué pantallas visitas y qué pasos del reporte completas.',
  'Errores y tiempos de carga.',
  'Qué ajustes de accesibilidad usas.',
  'El resultado de las verificaciones de expedientes.',
  'El tipo de dispositivo y de pantalla, y si usas QTPillo como aplicación instalada.',
];

/** Qué nunca se mide. */
export const NUNCA_MEDIMOS: readonly string[] = [
  'Fotos, ubicación ni placas.',
  'Tu correo ni lo que escribes.',
  'Identificadores permanentes: cada visita lleva un código al azar que cambia cada vez que abres QTPillo.',
  'Tu dirección IP: no la guardamos con la medición.',
];

export const NOTA_MEDICION =
  'La medición viaja sin tu sesión ni tu cuenta. Registramos como máximo 300 eventos por visita y 3 000 al día, y los guardamos 90 días.';

/** Dónde vive la cola en este navegador. */
export type DondeCola = 'dispositivo' | 'memoria';

export function textoCola(pendientes: number | null, donde: DondeCola): string {
  if (donde === 'memoria') {
    return 'Tu navegador no permite guardar reportes en este dispositivo: si un reporte no se envía, se pierde al cerrar la pestaña.';
  }
  if (pendientes === null) return 'No pudimos revisar los reportes guardados en este navegador.';
  if (pendientes === 0) return 'No hay reportes sin enviar en este dispositivo.';
  return pendientes === 1
    ? 'Hay 1 reporte sin enviar guardado en este dispositivo, con sus fotos y su ubicación.'
    : `Hay ${pendientes} reportes sin enviar guardados en este dispositivo, con sus fotos y su ubicación.`;
}

/**
 * Qué muestra el navegador como «cookies y datos de sitios» y la cookie técnica `__cf_bm` que Cloudflare, delante de
 * Supabase, puede poner en el dominio del proveedor (gestión de bots, 30 minutos). QTPillo no la crea ni la lee
 * (Política, «Cookies y almacenamiento en tu teléfono»).
 */
export const EXPLICACION_COOKIES =
  'Tu navegador muestra las cookies y el almacenamiento de los sitios juntos, con nombres como «cookies y datos de sitios»: lo que aparece ahí de QTPillo es lo que ves en la lista de arriba, no cookies. Aparte, Cloudflare, que protege los servidores de Supabase, nuestro proveedor de base de datos, puede poner en el dominio de Supabase (supabase.co) una cookie técnica llamada __cf_bm, que dura 30 minutos. QTPillo no la crea ni la lee.';

/** «¿Y las cookies?»: el conteo real de `document.cookie` de este sitio, seguido de `EXPLICACION_COOKIES`. */
export function textoCookies(cookies: number): string {
  const conteo =
    cookies === 0
      ? 'QTPillo no usa cookies. En este navegador no hay ninguna cookie de este sitio.'
      : `QTPillo no usa cookies. En este navegador ${cookies === 1 ? 'hay 1 cookie' : `hay ${cookies} cookies`} de este sitio: QTPillo no las crea ni las usa.`;
  return `${conteo} ${EXPLICACION_COOKIES}`;
}

export function textoEspacio(usado: number, cuota: number | null): string {
  const disponible = cuota ? ` de ${formatoBytes(cuota)} disponibles` : '';
  return `Este sitio ocupa ${formatoBytes(usado)}${disponible} en este navegador, incluida la copia de la aplicación.`;
}

export const TEXTO_COPIA_APLICACION =
  'El navegador guarda una copia de la aplicación y del catálogo público de infracciones para abrir rápido y funcionar sin conexión. No contiene datos tuyos, así que «Borrar todo» no la quita: puedes quitarla desde la configuración de datos de sitios de tu navegador.';

export function datosBorrarTodo(pendientes: number | null, sesion: TipoSesion): DatosConfirmacion {
  const reportes =
    pendientes === null
      ? 'No pudimos contarlos: si hay, se perderán'
      : pendientes === 0
        ? 'Ninguno'
        : pendientes === 1
          ? '1 reporte sin enviar se perderá'
          : `${pendientes} reportes sin enviar se perderán`;
  const cuenta =
    sesion === 'anonima'
      ? 'Es anónima: perderás el acceso a tus reportes desde este dispositivo'
      : sesion === 'con_correo'
        ? 'Se cierra en este dispositivo: podrás volver a entrar con tu correo y tu contraseña'
        : 'No hay una sesión abierta';
  return {
    titulo: '¿Borrar todo lo de QTPillo en este dispositivo?',
    descripcion:
      'Se borran tu sesión, la autorización que aceptaste, tus preferencias, tu decisión sobre la medición y los reportes que aún no se han enviado. Los reportes ya enviados siguen en QTPillo.',
    filas: [
      { etiqueta: 'Reportes sin enviar', valor: reportes },
      { etiqueta: 'Tu sesión', valor: cuenta },
      { etiqueta: 'Copia de la aplicación', valor: 'Se conserva: no contiene datos tuyos y permite abrir QTPillo sin conexión' },
    ],
    aviso:
      sesion === 'anonima'
        ? 'No se puede deshacer. Si quieres conservar el acceso a tus reportes, crea tu cuenta antes de borrar.'
        : 'No se puede deshacer.',
    textoConfirmar: 'Borrar todo',
    textoCancelar: 'Cancelar',
    peligro: true,
  };
}

export const DATOS_BORRAR_PREFERENCIAS: DatosConfirmacion = {
  titulo: '¿Borrar tus preferencias?',
  descripcion:
    'Se borran el tema, los ajustes de accesibilidad, el recordatorio de pico y placa y el aviso de instalación. Tu sesión, tus reportes y tu decisión sobre la medición se conservan. La página se recarga para aplicar el cambio.',
  textoConfirmar: 'Borrar preferencias',
  textoCancelar: 'Cancelar',
};

/** Quién más recibe datos (Política, «Con quién compartimos tus datos»). */
export interface Tercero {
  readonly id: string;
  readonly nombre: string;
  readonly paraQue: string;
  readonly datos: string;
  readonly donde: string;
}

const SERVICIO_PUBLICO = 'Servicio público en internet: puede tratar los datos en otro país.';
const UBICACION_Y_FECHA = 'La ubicación y la fecha del reporte, sin fotos ni datos de contacto. La consulta sale de nuestros servidores, no de tu dispositivo.';

export const TERCEROS: readonly Tercero[] = [
  {
    id: 'quipux',
    nombre: 'Quipux S.A.S.',
    paraQue: 'Opera la tecnología del piloto por cuenta del responsable y según sus instrucciones.',
    datos: 'Los datos de los reportes que tratan sus sistemas.',
    donde: 'Colombia.',
  },
  {
    id: 'supabase',
    nombre: 'Supabase, sobre Amazon Web Services',
    paraQue: 'Base de datos, cuentas y almacenamiento de las fotos.',
    datos: 'Los datos y las fotos de los reportes y, si creas una cuenta, tu correo y tu contraseña, guardada de forma que nadie puede leerla.',
    donde: 'Estados Unidos (región us-east-2), país con nivel adecuado de protección según la Superintendencia de Industria y Comercio.',
  },
  {
    id: 'hostinger',
    nombre: 'Hostinger',
    paraQue: 'Aloja los servidores donde funcionan la aplicación, los servicios de consulta y el análisis de las fotos.',
    datos: 'Lo que la aplicación y el análisis procesan, incluidas las fotos.',
    donde: 'Estados Unidos, país con nivel adecuado de protección según la Superintendencia de Industria y Comercio.',
  },
  {
    id: 'resend',
    nombre: 'Resend',
    paraQue:
      'Envía los correos de tu cuenta desde no-reply@qtpillo.com: el código y el enlace para confirmar tu correo o crear una contraseña nueva, y los avisos de seguridad. Los correos no llevan seguimiento: no se registra si los abres ni si haces clic en sus enlaces.',
    datos: 'Tu correo y el contenido de cada correo de tu cuenta.',
    donde: 'Estados Unidos (región us-east-1), país con nivel adecuado de protección según la Superintendencia de Industria y Comercio.',
  },
  {
    id: 'ia-quipux',
    nombre: 'Servicio de inteligencia artificial de Quipux',
    paraQue: 'Ayuda a revisar la evidencia y a proponer el código de la infracción. No sanciona.',
    datos: 'La versión difuminada de la foto, la descripción que escribes y, para revisar si fue generada con inteligencia artificial, la original, que no conserva después de analizarla.',
    donde: 'A través de la pasarela propia de Quipux.',
  },
  { id: 'open-meteo', nombre: 'Open-Meteo', paraQue: 'Da el clima del lugar y la hora del reporte.', datos: UBICACION_Y_FECHA, donde: SERVICIO_PUBLICO },
  { id: 'overpass', nombre: 'Overpass (OpenStreetMap)', paraQue: 'Da el tipo de vía del lugar del reporte.', datos: UBICACION_Y_FECHA, donde: SERVICIO_PUBLICO },
];

export const TURNSTILE: Tercero = {
  id: 'turnstile',
  nombre: 'Cloudflare Turnstile',
  paraQue:
    'Comprueba que es una persona, y no un programa automático, quien usa el acceso. Aparece solo al crear una sesión o una cuenta, al entrar y al pedir o usar un código o un enlace de correo.',
  datos: 'Datos técnicos de tu navegador en ese momento.',
  donde: 'Servicio de Cloudflare en internet.',
};

/** Terceros que reciben datos en este despliegue: Turnstile solo si el CAPTCHA está activo. */
export function terceros(captchaActivo: boolean): readonly Tercero[] {
  return captchaActivo ? [...TERCEROS, TURNSTILE] : TERCEROS;
}

export const TEXTO_SIN_TERCEROS_AL_MOSTRAR =
  'Las fuentes tipográficas y los íconos salen de QTPillo: no usamos Google Fonts ni otros servicios externos para mostrar la aplicación.';
