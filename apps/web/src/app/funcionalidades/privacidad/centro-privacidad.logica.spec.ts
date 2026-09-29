import type { DecisionPrivacidad } from '../../compartido/privacidad/privacidad.logica';
import {
  DATOS_BORRAR_PREFERENCIAS,
  EXPLICACION_COOKIES,
  MEDIMOS,
  NOTA_MEDICION,
  NUNCA_MEDIMOS,
  TERCEROS,
  TEXTO_COPIA_APLICACION,
  TEXTO_SIN_TERCEROS_AL_MOSTRAR,
  TURNSTILE,
  datosBorrarTodo,
  estadoEleccion,
  fechaLarga,
  terceros,
  textoCola,
  textoCookies,
  textoEleccion,
  textoEspacio,
} from './centro-privacidad.logica';

const PERMITIDA: DecisionPrivacidad = { esquema: 1, version_politica: '1.0', decidido_en: '2026-09-27T20:15:30.000Z', medicion: true };
const RECHAZADA: DecisionPrivacidad = { ...PERMITIDA, medicion: false };

describe('Tu elección', () => {
  it('estado: GPC manda; sin decisión, pendiente; si no, lo elegido', () => {
    expect(estadoEleccion(PERMITIDA, true)).toBe('gpc');
    expect(estadoEleccion(null, false)).toBe('pendiente');
    expect(estadoEleccion(PERMITIDA, false)).toBe('permitida');
    expect(estadoEleccion(RECHAZADA, false)).toBe('solo_necesario');
  });

  it('texto con la fecha en la hora de Colombia y la versión de la política', () => {
    expect(textoEleccion(PERMITIDA, false)).toMatch(/^Permitiste la medición anónima el 27 de septiembre de 2026\b.+, con la versión 1\.0 de la Política de privacidad\.$/);
    expect(textoEleccion(RECHAZADA, false)).toMatch(/^Elegiste solo lo necesario el 27 de septiembre de 2026\b.+: no medimos nada\.$/);
    expect(textoEleccion(null, false)).toBe('Todavía no has decidido. Mientras no decidas, no medimos nada.');
    expect(textoEleccion(PERMITIDA, true)).toContain('Control Global de Privacidad (GPC)');
  });

  it('fecha larga en Bogotá (a medianoche UTC sigue siendo el día anterior en Colombia)', () => {
    expect(fechaLarga('2026-09-28T02:30:00Z')).toMatch(/^27 de septiembre de 2026/);
    expect(fechaLarga('no-es-fecha')).toBe('no-es-fecha');
  });

  it('qué se mide y qué nunca, según la política', () => {
    expect(MEDIMOS.join(' ')).toContain('pantallas');
    expect(MEDIMOS.join(' ')).toContain('accesibilidad');
    expect(NUNCA_MEDIMOS.join(' ')).toContain('Fotos, ubicación ni placas');
    expect(NUNCA_MEDIMOS.join(' ')).toContain('dirección IP');
    expect(NOTA_MEDICION).toContain('90 días');
    expect(NOTA_MEDICION).toContain('300 eventos por visita');
  });
});

describe('lo que guarda el dispositivo', () => {
  it('cola: cuenta en singular y plural, dice cuando no se pudo leer y cuando el navegador no guarda', () => {
    expect(textoCola(0, 'dispositivo')).toBe('No hay reportes sin enviar en este dispositivo.');
    expect(textoCola(1, 'dispositivo')).toContain('Hay 1 reporte sin enviar');
    expect(textoCola(3, 'dispositivo')).toContain('Hay 3 reportes sin enviar');
    expect(textoCola(null, 'dispositivo')).toBe('No pudimos revisar los reportes guardados en este navegador.');
    expect(textoCola(null, 'memoria')).toContain('no permite guardar reportes');
  });

  it('cookies: el conteo real, con cero explícito, seguido de la explicación', () => {
    expect(textoCookies(0)).toBe(`QTPillo no usa cookies. En este navegador no hay ninguna cookie de este sitio. ${EXPLICACION_COOKIES}`);
    expect(textoCookies(1)).toContain('hay 1 cookie de este sitio: QTPillo no las crea ni las usa.');
    expect(textoCookies(2)).toContain('hay 2 cookies de este sitio');
    expect(textoCookies(2).endsWith(EXPLICACION_COOKIES)).toBe(true);
  });

  it('cookies: «cookies y datos de sitios» es el almacenamiento de la lista y __cf_bm es de Cloudflare en el dominio de Supabase (E13.3)', () => {
    expect(EXPLICACION_COOKIES).toContain('«cookies y datos de sitios»');
    expect(EXPLICACION_COOKIES).toContain('lo que ves en la lista de arriba, no cookies');
    expect(EXPLICACION_COOKIES).toContain('Cloudflare');
    expect(EXPLICACION_COOKIES).toContain('__cf_bm');
    expect(EXPLICACION_COOKIES).toContain('en el dominio de Supabase (supabase.co)');
    expect(EXPLICACION_COOKIES).toContain('30 minutos');
    expect(EXPLICACION_COOKIES).toContain('QTPillo no la crea ni la lee.');
    // Honesto: la cookie de Cloudflare es posible, no segura, y nunca es del dominio de QTPillo.
    expect(EXPLICACION_COOKIES).toContain('puede poner');
    expect(EXPLICACION_COOKIES).not.toMatch(/qtpillo\.com/);
  });

  it('espacio usado con y sin cuota', () => {
    expect(textoEspacio(1536, 2 * 1024 ** 3)).toBe('Este sitio ocupa 1,5 kB de 2 GB disponibles en este navegador, incluida la copia de la aplicación.');
    expect(textoEspacio(512, null)).toBe('Este sitio ocupa 512 bytes en este navegador, incluida la copia de la aplicación.');
  });

  it('la copia de la aplicación se explica y no se borra', () => {
    expect(TEXTO_COPIA_APLICACION).toContain('no la quita');
  });
});

describe('confirmaciones', () => {
  it('«Borrar todo» muestra los reportes que se perderán y la pérdida de acceso de la sesión anónima', () => {
    const datos = datosBorrarTodo(2, 'anonima');
    expect(datos.titulo).toBe('¿Borrar todo lo de QTPillo en este dispositivo?');
    expect(datos.filas).toEqual([
      { etiqueta: 'Reportes sin enviar', valor: '2 reportes sin enviar se perderán' },
      { etiqueta: 'Tu sesión', valor: 'Es anónima: perderás el acceso a tus reportes desde este dispositivo' },
      { etiqueta: 'Copia de la aplicación', valor: 'Se conserva: no contiene datos tuyos y permite abrir QTPillo sin conexión' },
    ]);
    expect(datos.aviso).toBe('No se puede deshacer. Si quieres conservar el acceso a tus reportes, crea tu cuenta antes de borrar.');
    expect(datos.peligro).toBe(true);
    expect(datos.textoConfirmar).toBe('Borrar todo');
  });

  it('«Borrar todo» con uno, ninguno o sin conteo, y con otras sesiones', () => {
    expect(datosBorrarTodo(1, 'con_correo').filas?.[0]?.valor).toBe('1 reporte sin enviar se perderá');
    expect(datosBorrarTodo(0, 'ninguna').filas?.[0]?.valor).toBe('Ninguno');
    expect(datosBorrarTodo(null, 'ninguna').filas?.[0]?.valor).toContain('No pudimos contarlos');
    expect(datosBorrarTodo(0, 'con_correo').filas?.[1]?.valor).toBe('Se cierra en este dispositivo: podrás volver a entrar con tu correo y tu contraseña');
    expect(datosBorrarTodo(0, 'ninguna').filas?.[1]?.valor).toBe('No hay una sesión abierta');
    expect(datosBorrarTodo(0, 'con_correo').aviso).toBe('No se puede deshacer.');
  });

  it('«Borrar mis preferencias» dice qué se borra y qué se conserva', () => {
    expect(DATOS_BORRAR_PREFERENCIAS.descripcion).toContain('tema');
    expect(DATOS_BORRAR_PREFERENCIAS.descripcion).toContain('se conservan');
    expect(DATOS_BORRAR_PREFERENCIAS.peligro).toBeUndefined();
  });
});

describe('terceros', () => {
  const tercero = (id: string) => TERCEROS.find((t) => t.id === id);

  it('proveedor de nube, alojamiento, correo de la cuenta, IA de Quipux, clima y mapas; sin Google Fonts', () => {
    expect(TERCEROS.map((t) => t.id)).toEqual(['quipux', 'supabase', 'hostinger', 'resend', 'ia-quipux', 'open-meteo', 'overpass']);
    expect(tercero('supabase')?.donde).toContain('us-east-2');
    expect(tercero('hostinger')?.donde).toContain('Estados Unidos');
    expect(tercero('open-meteo')?.datos).toContain('ubicación y la fecha');
    expect(JSON.stringify(TERCEROS)).not.toMatch(/google fonts/i);
    expect(TEXTO_SIN_TERCEROS_AL_MOSTRAR).toContain('no usamos Google Fonts');
  });

  it('Resend envía los correos de la cuenta desde el dominio propio, en Estados Unidos y sin seguimiento (E13.3)', () => {
    const resend = tercero('resend')!;
    expect(resend.nombre).toBe('Resend');
    expect(resend.paraQue).toContain('Envía los correos de tu cuenta desde no-reply@qtpillo.com');
    expect(resend.paraQue).toContain('no se registra si los abres ni si haces clic en sus enlaces');
    expect(resend.datos).toBe('Tu correo y el contenido de cada correo de tu cuenta.');
    expect(resend.donde).toContain('Estados Unidos (región us-east-1)');
  });

  it('Supabase guarda las cuentas sin que nadie pueda leer la contraseña; los correos los envía Resend', () => {
    expect(tercero('supabase')?.paraQue).not.toMatch(/correo/i);
    expect(tercero('supabase')?.datos).toContain('tu correo y tu contraseña, guardada de forma que nadie puede leerla');
    expect(JSON.stringify(TERCEROS)).not.toMatch(/vincul/i);
  });

  it('la IA de Quipux recibe también la descripción, como dice la Política', () => {
    expect(tercero('ia-quipux')?.datos).toContain('la descripción que escribes');
  });

  it('Turnstile aparece solo con el CAPTCHA activo y dice en qué momentos del acceso', () => {
    expect(terceros(false)).toBe(TERCEROS);
    expect(terceros(true).at(-1)).toBe(TURNSTILE);
    expect(terceros(true)).toHaveLength(TERCEROS.length + 1);
    expect(TURNSTILE.paraQue).toContain('al crear una sesión o una cuenta, al entrar y al pedir o usar un código o un enlace de correo');
  });
});
