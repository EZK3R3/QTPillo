import type { EstadoReporte } from '../../../compartido/ui/estados';

/**
 * «Cómo funciona QTPillo»: guía de uso en lectura fácil (pautas de referencia UNE 153101:2018 EX), en datos para pintarlo
 * con pictogramas, los estados de `compartido/ui/estados.ts` y enlaces a las pantallas que nombra. Frases cortas, una
 * idea por frase, sin jerga. La página muestra su versión y su vigencia: cambiar el texto exige una versión nueva.
 */

/** Enlace interno que acompaña un bloque (en lectura fácil, el enlace va en su propia línea). */
export interface EnlaceGuia {
  readonly ruta: string;
  readonly texto: string;
}

export interface PasoGuia {
  readonly numero: number;
  readonly titulo: string;
  /** Pictograma: nombre del ícono registrado en la pantalla (Lucide o sus trazados locales `qx*`). */
  readonly icono: string;
  readonly frases: readonly string[];
  readonly enlace?: EnlaceGuia;
}

export interface EstadoGuia {
  readonly estado: EstadoReporte;
  readonly significa: string;
  readonly puedes: string;
}

export interface TerminoGuia {
  readonly termino: string;
  readonly frases: readonly string[];
}

export interface PreguntaGuia {
  readonly pregunta: string;
  readonly respuesta: string;
  readonly enlace?: EnlaceGuia;
}

export const VERSION_GUIA = '1.1';
export const VIGENCIA_GUIA = '2026-09-29';

export const ESENCIAL_GUIA: readonly string[] = [
  'Con QTPillo reportas una infracción de tránsito.',
  'Tomas una foto en ese momento con tu celular.',
  'Si la foto se puede comprobar, una persona revisa tu reporte.',
  'QTPillo no pone multas.',
  'En una emergencia, llama al 123.',
];

export const EN_UNA_FRASE =
  'QTPillo te ayuda a reportar una infracción de tránsito con una foto segura. Si la foto se puede comprobar, una persona revisa tu reporte.';

export const SEGURIDAD: readonly string[] = [
  'No reportes mientras conduces.',
  'Si vas manejando, pide ayuda a otra persona o detente en un lugar seguro.',
  'No discutas con nadie.',
  'Toma la foto desde la calle o el andén.',
  'No entres a casas ni a parqueaderos privados.',
  'No te pares en la vía.',
  'Si sientes peligro, aléjate.',
  'Si hay una emergencia, llama al 123.',
];

export const PASOS: readonly PasoGuia[] = [
  {
    numero: 1,
    titulo: 'Aceptas el aviso',
    icono: 'lucideFileText',
    frases: [
      'Antes de tu primer reporte, QTPillo te muestra un aviso.',
      'El aviso explica qué datos usamos y para qué.',
      'Si estás de acuerdo, tocas «Acepto y continúo».',
      'Solo te mostramos el aviso otra vez si cambia.',
    ],
  },
  {
    numero: 2,
    titulo: 'Abres la cámara',
    icono: 'lucideCamera',
    frases: [
      'QTPillo te pide permiso para usar la cámara.',
      'También te pide permiso para usar tu ubicación.',
      'La ubicación muestra dónde pasó la infracción.',
      'Espera a que QTPillo encuentre tu ubicación.',
      'Solo sirven las fotos que tomas en ese momento.',
      'No puedes subir fotos guardadas.',
    ],
  },
  {
    numero: 3,
    titulo: 'Tocas el vehículo',
    icono: 'qxTocar',
    frases: [
      'En la pantalla, toca el vehículo de la infracción.',
      'QTPillo lo marca con un recuadro y escribe «Vehículo marcado».',
      'Luego tocas el botón «Tomar foto».',
      'Antes de cada foto, marca el vehículo.',
      'Puedes tomar hasta 3 fotos.',
      'Si usas lector de pantalla o teclado, lee la Declaración de accesibilidad.',
    ],
    enlace: { ruta: '/accesibilidad', texto: 'Declaración de accesibilidad' },
  },
  {
    numero: 4,
    titulo: 'Revisas y envías',
    icono: 'lucideSend',
    frases: [
      'Mira tus fotos.',
      'Si una foto no quedó bien, quítala y toma otra.',
      'Si quieres, elige el tipo de vehículo.',
      'Si quieres, escribe qué pasó.',
      'No escribas nombres, placas, teléfonos ni documentos.',
      'Toca «Enviar reporte».',
    ],
  },
  {
    numero: 5,
    titulo: 'Si no tienes internet, tu teléfono lo guarda',
    icono: 'qxSinInternet',
    frases: [
      'Si no tienes internet, tu teléfono guarda el reporte.',
      'Cuando vuelva el internet, abre QTPillo y tu teléfono lo envía.',
      'Mientras tanto, ves el reporte en «Mis reportes».',
      'Cuando el reporte llega, recibe su número de expediente.',
    ],
  },
  {
    numero: 6,
    titulo: 'La tecnología revisa la foto',
    icono: 'qxRevisar',
    frases: [
      'Un sistema revisa que la foto sea real.',
      'También revisa que nadie la haya cambiado.',
      'La inteligencia artificial propone cuál es la infracción.',
      'La inteligencia artificial no pone multas.',
      'Si el sistema no puede comprobar la foto, el reporte queda «No verificable». Ese reporte no pasa a una persona.',
      'Si la foto es igual a otra que ya llegó, el reporte queda «Ya reportado». Ese reporte tampoco pasa a una persona.',
      'Si quieres saber más, lee «Así cuidamos tu reporte».',
    ],
    enlace: { ruta: '/infracciones/transparencia', texto: 'Así cuidamos tu reporte' },
  },
  {
    numero: 7,
    titulo: 'Una persona decide',
    icono: 'lucideUserCheck',
    frases: [
      'Si la foto se pudo comprobar, una persona revisa tu reporte.',
      'Esa persona ve la foto con las caras y las placas de otras personas borrosas.',
      'La persona decide si el reporte se aprueba.',
      'Si se aprueba, la autoridad de tránsito decide si abre un proceso.',
      'QTPillo no pone multas.',
      'Puedes ver el estado de tu reporte en «Mis reportes».',
    ],
    enlace: { ruta: '/mis-reportes', texto: 'Mis reportes' },
  },
];

/** Los diez estados, en el orden en que una persona los puede ver; el nombre y el tono salen de `estados.ts`. */
export const ESTADOS_GUIA: readonly EstadoGuia[] = [
  { estado: 'recibido', significa: 'recibimos tu reporte. Ya tiene número de expediente.', puedes: 'esperar. Pronto empieza la revisión.' },
  { estado: 'en_analisis', significa: 'la tecnología está revisando tus fotos.', puedes: 'esperar.' },
  { estado: 'en_revision', significa: 'tu reporte espera la revisión de una persona.', puedes: 'esperar. El resultado aparece en «Mis reportes».' },
  {
    estado: 'aprobado',
    significa: 'una persona aprobó tu reporte.',
    puedes: 'nada más. La autoridad de tránsito decide si abre un proceso. Puedes ver tu comprobante.',
  },
  {
    estado: 'rechazado',
    significa: 'una persona revisó tu reporte y decidió que no sigue adelante. No es una acusación.',
    puedes: 'si crees que hubo un error, escríbenos por los canales de atención.',
  },
  {
    estado: 'descartado',
    significa: 'la tecnología no pudo comprobar tus fotos. Puede pasar por poca luz, una foto movida o un reflejo. No es una acusación.',
    puedes: 'en tu próximo reporte, busca buena luz y mantén quieto el celular. Si no estás de acuerdo, escríbenos.',
  },
  {
    estado: 'duplicado',
    significa: 'el mismo hecho ya estaba reportado. Tu reporte queda unido al primero. Esto lo decide el sistema o una persona.',
    puedes: 'nada. No tienes que reportarlo otra vez.',
  },
  { estado: 'devuelto', significa: 'una persona pidió que la tecnología revise tus fotos otra vez.', puedes: 'esperar.' },
  { estado: 'error_analisis', significa: 'algo falló en nuestro sistema. No es un problema de tu reporte.', puedes: 'esperar. El equipo puede pedir que se analice otra vez.' },
  {
    estado: 'purgado',
    significa: 'terminó el tiempo para guardar el reporte completo. Borramos las fotos originales, la descripción, la placa y el motivo de la decisión.',
    puedes: 'con el número de expediente, todavía puedes comprobar que la evidencia no cambió.',
  },
];

export const GLOSARIO: readonly TerminoGuia[] = [
  { termino: 'Expediente', frases: ['Es todo lo que tiene tu reporte.', 'Tiene las fotos, los datos y lo que pasó con el reporte.'] },
  {
    termino: 'Número de expediente',
    frases: [
      'Es el número de tu reporte.',
      'Se ve así: QTP-2026-000123.',
      'Con ese número puedes buscar tu reporte.',
      'También puedes comprobar que nadie lo cambió.',
    ],
  },
  {
    termino: 'Huella de la foto',
    frases: ['Es un código que se calcula con la foto.', 'Si alguien cambia la foto, la huella cambia.', 'Así sabemos que la foto es la misma que tomaste.'],
  },
  {
    termino: 'Cadena de custodia',
    frases: [
      'Es la lista de todo lo que pasó con tu reporte.',
      'Cada paso queda anotado con su fecha y su hora.',
      'Nadie puede borrar ni cambiar un paso sin que se note.',
    ],
  },
  {
    termino: 'Verificación pública',
    frases: [
      'Es una página para comprobar que la evidencia no cambió.',
      'Cualquier persona puede usarla con el número de expediente.',
      'No muestra fotos ni datos personales.',
    ],
  },
  {
    termino: 'Sesión anónima',
    frases: [
      'Es una forma de usar QTPillo sin dar tu nombre ni tu correo.',
      'Tu teléfono guarda la sesión.',
      'Si borras la sesión, ya no ves tus reportes.',
      'Para no perderlos, crea una cuenta con tu correo y una contraseña.',
      'Los reportes de tu teléfono pasan a tu cuenta.',
    ],
  },
  {
    termino: 'Cuenta',
    frases: [
      'Es opcional. Puedes reportar sin cuenta.',
      'Entras con tu correo y tu contraseña.',
      'Con tu cuenta ves tus reportes en otro celular.',
      'Nadie de QTPillo te pide tu contraseña.',
    ],
  },
];

export const PREGUNTAS: readonly PreguntaGuia[] = [
  { pregunta: '¿QTPillo pone multas?', respuesta: 'No. La autoridad de tránsito decide si abre un proceso.' },
  {
    pregunta: '¿La inteligencia artificial decide?',
    respuesta:
      'No aprueba reportes ni pone multas. Ayuda a revisar las fotos. Ninguna infracción se aprueba sin que una persona la revise. Si el sistema no puede comprobar la foto, el reporte queda «No verificable».',
  },
  {
    pregunta: '¿Tengo que crear una cuenta?',
    respuesta:
      'No. Puedes reportar sin dar tu nombre ni tu correo. Si quieres ver tus reportes en otro celular, crea una cuenta con tu correo y una contraseña. La creas en «Crear cuenta» o en «Mi cuenta». Los reportes de tu teléfono pasan a tu cuenta.',
    enlace: { ruta: '/crear-cuenta', texto: 'Crear cuenta' },
  },
  {
    pregunta: '¿Qué hago si olvidé mi contraseña?',
    respuesta:
      'En «Ingresar», toca «¿Olvidaste tu contraseña?». Escribe tu correo. Te enviamos un código y un enlace. Con ellos creas una contraseña nueva.',
    enlace: { ruta: '/recuperar-contrasena', texto: '¿Olvidaste tu contraseña?' },
  },
  {
    pregunta: '¿Puedo usar una foto que ya tenía guardada?',
    respuesta: 'No. Solo sirven las fotos que tomas en el momento. Así protegemos la evidencia.',
  },
  {
    pregunta: '¿Quién ve mis fotos?',
    respuesta:
      'Las personas autorizadas que revisan los reportes. Ven las fotos con las caras y las placas de otras personas borrosas. No ven tu nombre ni tu correo. En casos justificados, la administración puede ver la foto original, y ese acceso queda registrado. El sistema de inteligencia artificial también analiza las fotos.',
  },
  { pregunta: '¿Qué pasa si no tengo internet?', respuesta: 'Tu teléfono guarda el reporte. Lo envía cuando vuelva el internet y abras QTPillo.' },
  {
    pregunta: '¿Por qué mi reporte dice «No verificable»?',
    respuesta: 'La tecnología no pudo comprobar la foto. Puede pasar por poca luz, una foto movida o un reflejo. No es una acusación.',
  },
  {
    pregunta: '¿Cómo sé que nadie cambió mi foto?',
    respuesta: 'Entra a «Verificar». Escribe tu número de expediente. La página te dice si la evidencia sigue igual.',
    enlace: { ruta: '/verificar', texto: 'Verificar' },
  },
  {
    pregunta: '¿Puedo borrar mis datos?',
    respuesta:
      'Sí. En el Centro de privacidad borras lo que QTPillo guarda en tu teléfono. Para borrar lo que guardamos en nuestros servidores, escríbenos al canal de protección de datos. Si tienes una cuenta, escríbenos desde su correo.',
    enlace: { ruta: '/privacidad', texto: 'Centro de privacidad' },
  },
  { pregunta: '¿Qué hago en una emergencia?', respuesta: 'Llama al 123. QTPillo no atiende emergencias.' },
];
